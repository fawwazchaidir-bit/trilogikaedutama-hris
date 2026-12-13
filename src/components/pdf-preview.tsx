"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Download, ExternalLink, Loader2 } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { cn } from "@/lib/cn";

/**
 * Pratinjau PDF yang dapat dipakai di ponsel.
 *
 * Masalah: kerangka `<iframe>` ke PDF hanya bekerja di peramban desktop. Chrome Android tidak menampilkannya sama sekali (kosong / memicu unduhan), dan iOS Safari
 * hanya menampilkan halaman pertama — padahal penandatangan harus membaca SELURUH surat sebelum menyetujui.
 *
 * - Desktop (layar ≥ 1024 px dengan penunjuk halus): tetap `<iframe>` bawaan peramban (penampil asli lengkap dengan bilah alatnya), tanpa perubahan.
 * - Ponsel/tablet (layar < 1024 px atau layar sentuh): semua halaman digambar ke `<canvas>` memakai pdf.js, ditumpuk ke bawah, dengan pilihan perbesar (pas layar / 150% / 200%)
 *   dan tautan "Buka di tab baru" / "Unduh" sebagai cadangan. pdf.js baru diunduh saat pratinjau dibuka (impor dinamis), tidak membebani halaman lain.
 */
const QUERY = "(max-width: 1023px), (pointer: coarse)";
const subscribe = (cb: () => void) => { const m = window.matchMedia(QUERY); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };
/** `null` selama render server/hidrasi: jangan memasang iframe dulu (di Chrome Android iframe PDF dapat memicu unduhan). */
const useCanvasMode = (): boolean | null => useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => null);

/** Aset runtime pdf.js yang disalin ke public/ oleh scripts/copy-pdfjs-assets.mjs (dijalankan di awal build/dev). */
const PDFJS_ASSETS = "/pdfjs/";

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfjsPromise: Promise<PdfJs> | null = null;
/** Build "legacy" (tersedia polyfill untuk iOS/Android lama). Worker dibundel sebagai aset sama-origin, sehingga CSP `script-src 'self'` tetap cukup. */
function loadPdfjs(): Promise<PdfJs> {
  return (pdfjsPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
    return m;
  }));
}

/** `toolbarTop`: kelas `top-*` bilah alat yang menempel saat menggulir (bawaan: tepat di bawah bilah atas portal; di dalam dialog pakai `top-0`). */
/**
 * `data`: berkas PDF yang SUDAH ada di memori (Blob). WAJIB bila `src` berupa alamat `blob:` — mode canvas tidak dapat `fetch()` ke `blob:` karena CSP produksi
 * `connect-src 'self'` memblokirnya (CSP sengaja tidak dilonggarkan). Mode iframe (desktop) tetap memakai `src` apa adanya (`frame-src` mengizinkan blob:).
 */
export function PdfPreview({ src, title, className, toolbarTop, data }: { src: string; title: string; className?: string; toolbarTop?: string; data?: Blob }) {
  const canvasMode = useCanvasMode();
  if (canvasMode === null) return <div className={cn("grid min-h-40 place-items-center bg-white text-sm text-muted", className)}><Loader2 className="size-5 animate-spin" aria-hidden /></div>;
  if (!canvasMode) return <iframe title={title} src={src} className={className} />;
  // key = alamat: berkas lain → komponen dimulai dari state bersih (tanpa mereset state di dalam effect).
  return <CanvasPdf key={src.split("#")[0]} src={src} data={data} title={title} toolbarTop={toolbarTop} />;
}

/** Isi berkas PDF: dari Blob di memori bila ada; selain itu diunduh dari alamat sama-origin. Alamat `blob:` tanpa `data` = salah pakai (CSP memblokir fetch ke blob:) → galat yang jelas. */
async function readBytes(url: string, data?: Blob): Promise<Uint8Array> {
  if (data) {
    if (!data.type.includes("pdf")) throw new Error("Berkas yang diterima bukan PDF.");
    return new Uint8Array(await data.arrayBuffer());
  }
  if (url.startsWith("blob:")) {
    const msg = "PdfPreview: alamat blob: wajib disertai prop data (CSP connect-src 'self' memblokir fetch ke blob:).";
    console.error(msg);
    throw new Error(msg);
  }
  const res = await fetch(url, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new Error(`Server menjawab ${res.status}.`);
  if (!(res.headers.get("content-type") ?? "").includes("pdf")) throw new Error("Berkas yang diterima bukan PDF.");
  return new Uint8Array(await res.arrayBuffer());
}

const ZOOMS = [{ v: 1, label: "Pas" }, { v: 1.5, label: "150%" }, { v: 2, label: "200%" }] as const;
const PAD = 8; // px, padding kiri/kanan area halaman
/** Induk terdekat yang menggulir secara vertikal (dialog), atau null bila halaman itu sendiri yang menggulir. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const oy = getComputedStyle(p).overflowY; if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight) return p; }
  return null;
}

function CanvasPdf({ src, title, data, toolbarTop = "top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem)]" }: { src: string; title: string; data?: Blob; toolbarTop?: string }) {
  const url = src.split("#")[0]!;
  const scroller = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<number>(1);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [painted, setPainted] = useState(false); // sudah ada halaman yang tampil

  // Lebar area baca (diamati; ikut berubah saat layar diputar).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const measure = () => setWidth(Math.max(0, Math.floor(el.clientWidth) - PAD * 2));
    measure();
    const ro = new ResizeObserver(() => { clearTimeout(t); t = setTimeout(measure, 150); });
    ro.observe(el);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, []);

  // Muat berkas PDF-nya (sekali per alamat).
  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    (async () => {
      try {
        const [pdfjs, bytes] = await Promise.all([loadPdfjs(), readBytes(url, data)]);
        const loading = pdfjs.getDocument({
          data: bytes,
          wasmUrl: `${PDFJS_ASSETS}wasm/`, // wajib diakhiri "/". Dekoder JBIG2/JPEG2000/ICC: tanpa ini PDF pindaian tergambar putih kosong.
          standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`, // font standar (Helvetica dsb.) agar tampil dengan font aslinya, bukan font pengganti
          useWasm: false, // CSP produksi memblokir kompilasi WebAssembly → langsung pakai fallback JS (tanpa pelanggaran CSP di konsol)
        });
        task = loading;
        const d = await loading.promise;
        if (cancelled) { void loading.destroy(); return; }
        setDoc(d); setPages(d.numPages);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Pratinjau tidak dapat dimuat.");
      }
    })();
    return () => { cancelled = true; void task?.destroy(); };
  }, [url, data]);

  // Gambar semua halaman. Pertama kali: halaman tampil satu per satu begitu siap; saat zoom/lebar berubah: diganti sekaligus agar tidak berkedip.
  useEffect(() => {
    const host = holder.current;
    if (!doc || !host || width < 100) return;
    let cancelled = false;
    const progressive = host.childElementCount === 0;
    (async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = Math.floor(width * zoom);
      const fresh: HTMLCanvasElement[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: (cssW / base.width) * dpr });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
        canvas.style.width = `${cssW}px`; canvas.style.height = `${Math.floor(vp.height / dpr)}px`;
        canvas.className = "block max-w-none bg-white shadow-sm";
        canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", `${title}, halaman ${i} dari ${doc.numPages}`); canvas.dataset.testid = "pdf-page";
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Peramban tidak mendukung canvas.");
        await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
        page.cleanup();
        if (cancelled) return;
        if (progressive) { host.append(canvas); setPainted(true); } else fresh.push(canvas);
      }
      if (!progressive) {
        // Ganti sekaligus, tetapi pertahankan bagian surat yang sedang dibaca (posisi relatif di dalam dokumen) agar tampilan tidak melompat saat zoom berubah.
        const anchor = 140; // px dari tepi atas area gulir ≈ di bawah bilah alat
        const parent = scrollParent(host);
        const edge = parent ? parent.getBoundingClientRect().top : 0;
        const before = host.getBoundingClientRect();
        const ratio = before.height ? (edge + anchor - before.top) / before.height : -1;
        host.replaceChildren(...fresh);
        if (ratio >= 0 && ratio <= 1) {
          const after = host.getBoundingClientRect();
          const delta = after.top + ratio * after.height - (edge + anchor);
          if (parent) parent.scrollTop += delta; else window.scrollBy(0, delta);
        }
        setPainted(true);
      }
    })().catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Halaman tidak dapat digambar."); });
    return () => { cancelled = true; };
  }, [doc, width, zoom, title]);

  const link = "inline-flex h-10 items-center justify-center gap-1.5 rounded-md max-sm:w-10 max-sm:px-0 border border-line bg-white px-3 text-sm font-medium text-ink shadow-sm hover:bg-canvas";
  return (
    <div className="bg-[#ececea]" data-testid="pdf-canvas-preview">
      <div className={cn("sticky z-10 flex flex-wrap items-center gap-2 border-b border-line bg-white/95 px-2 py-1.5 backdrop-blur", toolbarTop)}>
        <div role="group" aria-label="Perbesar halaman" className="inline-flex overflow-hidden rounded-md border border-line">
          {ZOOMS.map((z) => (
            <button key={z.v} type="button" aria-pressed={zoom === z.v} onClick={() => setZoom(z.v)}
              className={cn("h-10 px-3 text-sm font-medium", zoom === z.v ? "bg-brand-600 text-white" : "bg-white text-ink-soft hover:bg-canvas")}>{z.label}</button>
          ))}
        </div>
        {pages > 0 && <span className="text-xs text-muted" aria-live="polite">{pages} halaman</span>}
        <span className="ml-auto inline-flex gap-1.5">
          <a href={url} target="_blank" rel="noopener" className={link}><ExternalLink className="size-4" aria-hidden /><span className="max-sm:sr-only">Buka</span></a>
          <a href={url} download className={link}><Download className="size-4" aria-hidden /><span className="max-sm:sr-only">Unduh</span></a>
        </span>
      </div>
      {error ? (
        <div role="alert" className="m-2 rounded-md border border-brand-200 bg-brand-50 p-3 text-sm text-brand-800">
          <p className="font-medium">Pratinjau tidak dapat ditampilkan di perangkat ini.</p>
          <p className="mt-1 text-xs">{error} Gunakan tombol “Buka” atau “Unduh” di atas untuk membaca suratnya.</p>
        </div>
      ) : !painted ? (
        <p className="flex items-center justify-center gap-2 px-3 py-10 text-sm text-muted" role="status"><Loader2 className="size-4 animate-spin" aria-hidden />Memuat pratinjau…</p>
      ) : null}
      <div ref={scroller} className="overflow-x-auto overscroll-x-contain" style={{ padding: PAD }}>
        <div ref={holder} className="mx-auto flex w-max flex-col gap-2" />
      </div>
    </div>
  );
}

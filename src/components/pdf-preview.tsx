"use client";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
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
 * - Ponsel/tablet (layar < 1024 px atau layar sentuh): halaman ditumpuk ke bawah dan digambar ke `<canvas>` memakai pdf.js, dengan pilihan perbesar (pas layar / 150% / 200%)
 *   dan tautan "Buka di tab baru" / "Unduh" sebagai cadangan. pdf.js baru diunduh saat pratinjau dibuka (impor dinamis), tidak membebani halaman lain.
 *   MEMORI: Safari iOS membatasi memori kanvas total ±384 MB dan ±16,7 juta piksel per kanvas. Karena itu tiap halaman adalah placeholder berukuran pasti, kanvas hanya dibuat untuk halaman yang
 *   mendekati layar (±1 layar) dan DIBEBASKAN bila lebih dari ±2 layar; skala render dibatasi MAX_CANVAS_PIXELS; saat zoom/lebar berubah semua kanvas dibebaskan lebih dulu (tanpa set ganda).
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
  }).catch((e) => { pdfjsPromise = null; throw e; })); // sinyal lemah: gagal sekali tidak boleh merusak pratinjau sampai halaman dimuat ulang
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
/** Batas piksel PER kanvas = setengah batas iOS Safari (±16,7 juta). Bila terlampaui, skala render dipotong (ukuran tampil CSS tetap; gambar sedikit kurang tajam). */
const MAX_CANVAS_PIXELS = 8_000_000;
/** Halaman digambar bila berjarak ≤ 1 tinggi layar dari area baca, dibebaskan bila > 2 tinggi layar (selisih = histeresis agar tidak gambar-bebas bolak-balik). */
const RENDER_MARGIN = "100% 0px";
const FREE_MARGIN = "200% 0px";
/**
 * Induk (DI ATAS `el`) yang menggulir secara vertikal — mis. badan dialog — atau null bila halaman itu sendiri yang menggulir.
 * Mulai dari induk `el`: area geser horizontal milik komponen ini (overflow-x-auto) otomatis ber-overflow-y:auto juga dan tidak boleh terpilih.
 */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) { const oy = getComputedStyle(p).overflowY; if (oy === "auto" || oy === "scroll") return p; }
  return null;
}
const isCancel = (e: unknown) => (e as { name?: string } | null)?.name === "RenderingCancelledException";

/** Keadaan satu halaman: kanvasnya (bila ada) dan render yang sedang berjalan (agar dapat dibatalkan saat dibebaskan). */
interface Slot { canvas: HTMLCanvasElement | null; task: { cancel: () => void } | null; token: number }

function CanvasPdf({ src, title, data, toolbarTop = "top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem)]" }: { src: string; title: string; data?: Blob; toolbarTop?: string }) {
  const url = src.split("#")[0]!;
  const scroller = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<number>(1);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sizes, setSizes] = useState<{ w: number; h: number }[] | null>(null); // ukuran tiap halaman (pt) → ukuran placeholder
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

  // Ukuran asli tiap halaman (dasar ukuran placeholder).
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    (async () => {
      const out: { w: number; h: number }[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const pg = await doc.getPage(i);
        const v = pg.getViewport({ scale: 1 });
        out.push({ w: v.width, h: v.height });
        pg.cleanup();
        if (cancelled) return;
      }
      setSizes(out);
    })().catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Halaman tidak dapat dibaca."); });
    return () => { cancelled = true; };
  }, [doc]);

  // Tata letak + render malas. Dijalankan ulang saat dokumen, lebar, atau zoom berubah: cleanup-nya membebaskan SEMUA kanvas lama sebelum set baru dibuat (tidak pernah dua set hidup bersamaan).
  useLayoutEffect(() => {
    const host = holder.current, box = scroller.current;
    if (!doc || !host || !box || !sizes || width < 100) return;
    const n = sizes.length;
    if (host.childElementCount !== n) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < n; i++) {
        const el = document.createElement("div");
        el.dataset.testid = "pdf-page"; el.dataset.index = String(i);
        el.setAttribute("role", "img"); el.setAttribute("aria-label", `${title}, halaman ${i + 1} dari ${n}`);
        el.className = "relative block shrink-0 max-w-none overflow-hidden bg-white shadow-sm";
        frag.append(el);
      }
      host.replaceChildren(frag);
    }
    const els = Array.from(host.children) as HTMLElement[];
    const slots: Slot[] = els.map(() => ({ canvas: null, task: null, token: 0 }));
    const cssW = Math.floor(width * zoom);
    const parent = scrollParent(box);

    // Ukuran placeholder sesuai zoom; posisi relatif yang sedang dibaca dipertahankan agar tampilan tidak melompat.
    const anchor = 140; // px dari tepi atas area gulir ≈ di bawah bilah alat
    const edge = parent ? parent.getBoundingClientRect().top : 0;
    const before = host.getBoundingClientRect();
    const ratio = before.height ? (edge + anchor - before.top) / before.height : -1;
    els.forEach((el, i) => { el.style.width = `${cssW}px`; el.style.height = `${Math.round((cssW * sizes[i]!.h) / sizes[i]!.w)}px`; el.removeAttribute("data-rendered"); });
    if (ratio >= 0 && ratio <= 1) {
      const after = host.getBoundingClientRect();
      const delta = after.top + ratio * after.height - (edge + anchor);
      if (parent) parent.scrollTop += delta; else window.scrollBy(0, delta);
    }

    let cancelled = false;
    const release = (cv: HTMLCanvasElement) => { cv.width = 0; cv.height = 0; cv.remove(); }; // width=0 → memori piksel dilepas segera (iOS)
    const free = (i: number) => {
      const s = slots[i]!;
      s.token++; // membatalkan render yang sedang menunggu
      if (s.task) { try { s.task.cancel(); } catch { /* sudah selesai */ } s.task = null; }
      if (s.canvas) { release(s.canvas); s.canvas = null; }
      els[i]!.removeAttribute("data-rendered");
    };
    const render = async (i: number) => {
      const s = slots[i]!;
      if (s.canvas || s.task) return; // sudah tergambar / sedang digambar
      const token = ++s.token;
      try {
        const page = await doc.getPage(i + 1);
        if (cancelled || s.token !== token) return;
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const scale = Math.min((cssW / base.width) * dpr, Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(vp.width)); canvas.height = Math.max(1, Math.floor(vp.height));
        canvas.className = "block h-full w-full";
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Peramban tidak mendukung canvas.");
        s.canvas = canvas;
        const task = page.render({ canvasContext: ctx, canvas, viewport: vp });
        s.task = task;
        await task.promise;
        page.cleanup();
        if (cancelled || s.token !== token) return; // dibebaskan selagi menggambar: free() sudah melepas kanvasnya
        s.task = null;
        els[i]!.append(canvas); els[i]!.dataset.rendered = "true";
        setPainted(true);
      } catch (e) {
        if (isCancel(e)) return;
        if (!cancelled) setError(e instanceof Error ? e.message : "Halaman tidak dapat digambar.");
      }
    };
    const idx = (t: Element) => Number((t as HTMLElement).dataset.index);
    // root = induk yang menggulir (dialog) agar margin tidak terpotong oleh area gulirnya; null = jendela.
    const near = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) void render(idx(e.target)); }, { root: parent, rootMargin: RENDER_MARGIN });
    const far = new IntersectionObserver((es) => { for (const e of es) if (!e.isIntersecting) free(idx(e.target)); }, { root: parent, rootMargin: FREE_MARGIN });
    els.forEach((el) => { near.observe(el); far.observe(el); });

    return () => { cancelled = true; near.disconnect(); far.disconnect(); for (let i = 0; i < n; i++) free(i); };
  }, [doc, sizes, width, zoom, title]);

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

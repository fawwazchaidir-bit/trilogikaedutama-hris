"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Minus, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api-client";
import { AVATAR_SIZE, INITIAL_CROP, MAX_ZOOM, MIN_ZOOM, clampCrop, displaySize, pan, sourceRect, withZoom, type CropState } from "@/lib/avatar-crop";
import { uploadFile } from "@/components/upload";

/** Sisi area pemotongan (piksel layar). 256 agar muat di layar ponsel kecil di dalam dialog. */
const VIEW = 256;
const MAX_ORIGINAL_MB = 25;
const MIN_SIDE = 64;

/**
 * Dialog "Atur foto": pilih foto → geser (seret / tombol panah) dan perbesar (penggeser / +/−) sampai wajah berada di dalam lingkaran → simpan.
 * Yang diunggah adalah hasil potongan PERSEGI 512 × 512 (JPEG) sehingga foto proporsional di mana pun tampil sebagai lingkaran (header, obrolan);
 * foto asli tidak pernah meninggalkan peramban. Server tetap menormalisasi ulang (persegi, ≤512 px, tanpa EXIF).
 */
export function PhotoAdjuster({ open, onClose, endpoint, title = "Atur foto profil", onDone }: { open: boolean; onClose: () => void; endpoint: string; title?: string; onDone: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [crop, setCrop] = useState<CropState>(INITIAL_CROP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Komponen hanya dipasang selagi dialog terbuka (lihat PhotoUploadButton) → state selalu bersih pada pembukaan berikutnya; URL objek dibebaskan saat berganti/dilepas.
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);

  function choose(file: File | null) {
    if (!file) return;
    setError(null);
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) { setError("Gunakan foto PNG atau JPG."); return; }
    if (file.size > MAX_ORIGINAL_MB * 1024 * 1024) { setError(`Foto terlalu besar (maksimal ${MAX_ORIGINAL_MB} MB).`); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (Math.min(img.naturalWidth, img.naturalHeight) < MIN_SIDE) { URL.revokeObjectURL(url); setError(`Foto terlalu kecil (minimal ${MIN_SIDE} × ${MIN_SIDE} piksel).`); return; }
      imgRef.current = img;
      setSrc(url);
      setNat({ w: img.naturalWidth, h: img.naturalHeight });
      setCrop(INITIAL_CROP);
    };
    img.onerror = () => { URL.revokeObjectURL(url); setError("Foto tidak dapat dibaca. Coba foto lain."); };
    img.src = url;
  }

  const move = (dx: number, dy: number) => { if (nat) setCrop((c) => pan(c, dx, dy, nat.w, nat.h, VIEW)); };
  const zoomTo = (z: number) => { if (nat) setCrop((c) => withZoom(c, z, nat.w, nat.h, VIEW)); };

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!nat) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    move(e.clientX - d.x, e.clientY - d.y);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => { if (drag.current?.id === e.pointerId) drag.current = null; };
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 40 : 10;
    const k = e.key;
    if (k === "ArrowLeft") move(-step, 0);
    else if (k === "ArrowRight") move(step, 0);
    else if (k === "ArrowUp") move(0, -step);
    else if (k === "ArrowDown") move(0, step);
    else if (k === "+" || k === "=") zoomTo(crop.zoom + 0.2);
    else if (k === "-" || k === "_") zoomTo(crop.zoom - 0.2);
    else return;
    e.preventDefault();
  }

  async function save() {
    const img = imgRef.current;
    if (!img || !nat) return;
    setBusy(true); setError(null);
    try {
      const r = sourceRect(crop, nat.w, nat.h, VIEW);
      const canvas = document.createElement("canvas");
      canvas.width = AVATAR_SIZE; canvas.height = AVATAR_SIZE;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Peramban tidak mendukung pengolah gambar.");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.9));
      if (!blob) throw new Error("Foto gagal diolah.");
      await uploadFile(endpoint, new File([blob], "foto-profil.jpg", { type: "image/jpeg" }));
      toast.success("Foto profil diperbarui.");
      onDone();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }

  const size = nat ? displaySize(crop, nat.w, nat.h, VIEW) : null;
  const k = nat ? clampCrop(crop, nat.w, nat.h, VIEW) : crop;
  return (
    <Dialog open={open} onClose={() => !busy && onClose()} size="sm" title={title} description="Geser dan perbesar foto sampai wajah berada di dalam lingkaran. Hasilnya dipakai sebagai foto bulat di header dan obrolan."
      footer={<><Button onClick={onClose} disabled={busy}>Batal</Button><Button variant="primary" loading={busy} disabled={!src} onClick={() => void save()} data-testid="photo-save">Simpan foto</Button></>}>
      <div className="space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Pilih file foto" data-testid="photo-file"
          onChange={(e) => { choose(e.target.files?.[0] ?? null); e.target.value = ""; }} />
        {!src || !size ? (
          <button type="button" onClick={() => input.current?.click()} className="flex h-48 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line text-sm text-muted hover:bg-canvas">
            <Camera className="size-8" aria-hidden /><span className="font-medium text-ink">Pilih foto</span><span>PNG atau JPG</span>
          </button>
        ) : (
          <>
            <div className="mx-auto" style={{ width: VIEW }}>
              <div
                tabIndex={0} role="group" aria-label="Area pemotongan foto. Geser dengan mouse atau jari, atau pakai tombol panah; tombol plus dan minus untuk memperbesar."
                onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onKeyDown={onKeyDown}
                className="relative cursor-grab touch-none select-none overflow-hidden rounded-lg bg-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-brand-600 active:cursor-grabbing"
                style={{ width: VIEW, height: VIEW }} data-testid="photo-viewport"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt="" draggable={false} className="pointer-events-none absolute max-w-none" data-testid="photo-image"
                  style={{ width: size.width, height: size.height, left: VIEW / 2 + k.x - size.width / 2, top: VIEW / 2 + k.y - size.height / 2 }} />
                <div aria-hidden className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_rgba(255,255,255,0.78)] ring-2 ring-white" />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" aria-label="Perkecil" disabled={busy || crop.zoom <= MIN_ZOOM} onClick={() => zoomTo(crop.zoom - 0.2)}><Minus className="size-4" /></Button>
              <input type="range" min={MIN_ZOOM} max={MAX_ZOOM} step={0.01} value={crop.zoom} aria-label="Perbesar foto" data-testid="photo-zoom" disabled={busy} className="min-w-0 flex-1 accent-brand-600"
                onChange={(e) => zoomTo(Number(e.target.value))} />
              <Button size="sm" aria-label="Perbesar" disabled={busy || crop.zoom >= MAX_ZOOM} onClick={() => zoomTo(crop.zoom + 0.2)}><Plus className="size-4" /></Button>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" disabled={busy} onClick={() => setCrop(INITIAL_CROP)}><RotateCcw className="size-3.5" />Atur ulang</Button>
              <Button size="sm" disabled={busy} onClick={() => input.current?.click()}><Camera className="size-3.5" />Pilih foto lain</Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Tombol "Ganti foto" (+ "Hapus foto" untuk foto sendiri) yang membuka penyesuai. `endpoint` = alamat unggah (POST). */
export function PhotoUploadButton({ endpoint, hasPhoto, removable = false, label, testId }: { endpoint: string; hasPhoto: boolean; removable?: boolean; label?: string; testId?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const done = () => { setOpen(false); router.refresh(); };
  async function remove() {
    if (!window.confirm("Hapus foto profil? Tampilan kembali memakai inisial nama.")) return;
    setBusy(true);
    try { await api(endpoint, { method: "DELETE" }); toast.success("Foto profil dihapus."); router.refresh(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setOpen(true)} data-testid={testId ?? "photo-open"}><Camera className="size-3.5" />{label ?? (hasPhoto ? "Ganti foto" : "Unggah foto")}</Button>
        {removable && hasPhoto && <Button size="sm" disabled={busy} onClick={() => void remove()} data-testid="photo-remove"><Trash2 className="size-3.5" />Hapus foto</Button>}
      </div>
      {open && <PhotoAdjuster open onClose={() => setOpen(false)} endpoint={endpoint} onDone={done} />}
    </>
  );
}

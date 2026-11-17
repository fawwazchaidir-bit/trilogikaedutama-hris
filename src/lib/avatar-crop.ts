/**
 * Geometri penyesuai foto profil (murni, tanpa DOM) — dipakai komponen PhotoAdjuster dan diuji unit.
 *
 * Model: gambar ditampilkan dalam viewport PERSEGI berisi `view` piksel. Skala dasar (`coverScale`) membuat sisi terpendek gambar tepat memenuhi viewport
 * (tidak pernah ada tepi kosong); `zoom` (1–4) memperbesar dari situ. `x`,`y` = posisi PUSAT gambar relatif terhadap pusat viewport (piksel layar):
 * positif = gambar bergeser ke kanan/bawah. Pergeseran dibatasi agar viewport selalu tertutup gambar sepenuhnya.
 * Hasil akhir = persegi di gambar asli (`sourceRect`) yang digambar ke kanvas `AVATAR_SIZE`.
 */
export const AVATAR_SIZE = 512;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

export interface CropState { zoom: number; x: number; y: number }
export interface SourceRect { sx: number; sy: number; sw: number; sh: number }

export const INITIAL_CROP: CropState = { zoom: MIN_ZOOM, x: 0, y: 0 };

export const clampZoom = (z: number): number => (Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : MIN_ZOOM);

/** Piksel layar per piksel gambar asli pada zoom 1: sisi terpendek gambar memenuhi viewport. */
export function coverScale(w: number, h: number, view: number): number {
  return view / Math.min(w, h);
}

/** Pergeseran maksimum (± piksel layar) pada tiap sumbu agar viewport tetap tertutup gambar. */
export function maxOffset(w: number, h: number, view: number, zoom: number): { x: number; y: number } {
  const s = coverScale(w, h, view) * clampZoom(zoom);
  return { x: Math.max(0, (w * s - view) / 2), y: Math.max(0, (h * s - view) / 2) };
}

export function clampCrop(c: CropState, w: number, h: number, view: number): CropState {
  const zoom = clampZoom(c.zoom);
  const m = maxOffset(w, h, view, zoom);
  const lim = (v: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(-max, v)) : 0);
  return { zoom, x: lim(c.x, m.x), y: lim(c.y, m.y) };
}

/** Ganti zoom dengan mempertahankan titik yang sedang berada di tengah viewport (pergeseran ikut diskalakan). */
export function withZoom(c: CropState, zoom: number, w: number, h: number, view: number): CropState {
  const z = clampZoom(zoom);
  const k = z / clampZoom(c.zoom);
  return clampCrop({ zoom: z, x: c.x * k, y: c.y * k }, w, h, view);
}

/** Geser gambar sebesar (dx, dy) piksel layar, tetap di dalam batas. */
export function pan(c: CropState, dx: number, dy: number, w: number, h: number, view: number): CropState {
  return clampCrop({ ...c, x: c.x + dx, y: c.y + dy }, w, h, view);
}

/** Persegi pada gambar asli yang sedang terlihat di viewport. Selalu di dalam [0,w]×[0,h] dan berbentuk persegi. */
export function sourceRect(c: CropState, w: number, h: number, view: number): SourceRect {
  const k = clampCrop(c, w, h, view);
  const s = coverScale(w, h, view) * k.zoom;
  const sw = view / s;
  return { sx: w / 2 - (view / 2 + k.x) / s, sy: h / 2 - (view / 2 + k.y) / s, sw, sh: sw };
}

/** Ukuran gambar yang ditampilkan (piksel layar) pada zoom saat ini. */
export function displaySize(c: CropState, w: number, h: number, view: number): { width: number; height: number } {
  const s = coverScale(w, h, view) * clampZoom(c.zoom);
  return { width: w * s, height: h * s };
}

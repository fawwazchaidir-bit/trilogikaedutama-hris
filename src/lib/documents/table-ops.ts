/**
 * Logika murni penyuntingan tabel & lekukan di editor surat (tanpa DOM/TipTap agar dapat diuji unit):
 *  - lebar kolom tabel dalam PERSEN (`colWidths`, jumlah 100) — satu sumber yang sama dengan PDF (`columnPercents`), sehingga lebar di editor = lebar di PDF;
 *  - perubahan lebar saat kolom disisip/dihapus dan saat batas kolom ditarik;
 *  - langkah lekukan paragraf untuk tombol Tab / Shift+Tab.
 */

/** Skema dokumen membatasi `colWidths` maksimal 12 kolom. Lebih dari itu → lebar kembali rata (null). */
export const MAX_COLS = 12;
/** Lebar minimum satu kolom (persen) saat ditarik. */
export const MIN_COL_PCT = 5;
/** Satu langkah lekukan paragraf (cm) dan batas maksimum (5 langkah). */
export const INDENT_STEP_CM = 1.25;
export const INDENT_MAX_CM = 6.25;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** `widths` dipakai hanya bila cocok dengan jumlah kolom dan semuanya angka positif; selain itu null (= lebar rata). */
export function validWidths(widths: readonly number[] | null | undefined, cols: number): number[] | null {
  if (!Array.isArray(widths) || widths.length !== cols || cols < 1) return null;
  return widths.every((w) => Number.isFinite(w) && w > 0) ? [...widths] : null;
}

/** Skala ke jumlah tepat 100: tiap lebar dibulatkan 0,1; selisih pembulatan masuk kolom terakhir. */
export function normalizeWidths(widths: readonly number[]): number[] {
  const total = widths.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return widths.map(() => round1(100 / widths.length));
  const scaled = widths.map((w) => round1((w / total) * 100));
  scaled[scaled.length - 1] = round1(100 - scaled.slice(0, -1).reduce((a, b) => a + b, 0));
  return scaled;
}

/** Lebar setelah kolom BARU disisip di sebelah kolom `index`: kolom itu dibelah dua sama besar. null bila lebar belum diatur (tetap rata), tak cocok, atau melebihi 12 kolom. */
export function widthsAfterInsert(widths: readonly number[] | null | undefined, cols: number, index: number): number[] | null {
  const w = validWidths(widths, cols);
  if (!w || index < 0 || index >= cols || cols + 1 > MAX_COLS) return null;
  const half = round1(w[index]! / 2);
  return normalizeWidths([...w.slice(0, index), half, w[index]! - half, ...w.slice(index + 1)]);
}

/** Lebar setelah kolom `from..to` (inklusif) dihapus: sisanya diskalakan kembali ke 100. null bila lebar belum diatur / tak cocok / tak ada kolom tersisa. */
export function widthsAfterDelete(widths: readonly number[] | null | undefined, cols: number, from: number, to: number): number[] | null {
  const w = validWidths(widths, cols);
  if (!w || from < 0 || to < from || to >= cols) return null;
  const rest = w.filter((_, i) => i < from || i > to);
  return rest.length ? normalizeWidths(rest) : null;
}

/**
 * Tarik batas antara kolom `boundary-1` dan `boundary` sebesar `deltaPct` (persen lebar tabel; positif = ke kanan). Dua kolom itu bertukar lebar sehingga jumlah tetap;
 * tiap kolom tidak pernah kurang dari `min`. Batas luar tabel (0 dan jumlah kolom) tidak dapat ditarik (lebar tabel selalu 100%).
 */
export function resizeBoundary(widths: readonly number[], boundary: number, deltaPct: number, min: number = MIN_COL_PCT): number[] {
  const out = [...widths];
  if (boundary < 1 || boundary >= widths.length || !Number.isFinite(deltaPct)) return out;
  const l = boundary - 1, r = boundary;
  const pair = widths[l]! + widths[r]!;
  if (pair < min * 2) return out;
  const d = Math.max(-(widths[l]! - min), Math.min(widths[r]! - min, deltaPct));
  const left = round1(widths[l]! + d);
  out[l] = left;
  out[r] = round1(pair - left);
  return out;
}

/** Lekukan paragraf berikutnya (cm) untuk Tab (`dir`=1) atau Shift+Tab (-1); 0 atau kurang = tanpa lekukan (null). */
export function stepIndent(current: number | null | undefined, dir: 1 | -1): number | null {
  const cur = typeof current === "number" && Number.isFinite(current) ? current : 0;
  const next = Math.round(Math.max(0, Math.min(INDENT_MAX_CM, cur + dir * INDENT_STEP_CM)) * 100) / 100;
  return next <= 0 ? null : next;
}

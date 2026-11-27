/** Lebar kolom tabel (persen), tarik batas kolom, dan langkah lekukan Tab di editor surat — logika murni. */
import { describe, expect, it } from "vitest";
import { INDENT_MAX_CM, MAX_COLS, MIN_COL_PCT, normalizeWidths, resizeBoundary, stepIndent, validWidths, widthsAfterDelete, widthsAfterInsert } from "@/lib/documents/table-ops";
import { columnPercents } from "@/lib/documents/table-grid";

const sum = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) * 10) / 10;

describe("validWidths / normalizeWidths", () => {
  it("hanya lebar yang cocok dengan jumlah kolom dan positif yang dipakai", () => {
    expect(validWidths([50, 50], 2)).toEqual([50, 50]);
    expect(validWidths([50, 50], 3)).toBeNull();
    expect(validWidths([50, 0], 2)).toBeNull();
    expect(validWidths([50, Number.NaN], 2)).toBeNull();
    expect(validWidths(null, 2)).toBeNull();
    expect(validWidths(undefined, 2)).toBeNull();
    expect(validWidths([], 0)).toBeNull();
  });
  it("normalisasi menghasilkan jumlah tepat 100 walau ada pembulatan", () => {
    expect(sum(normalizeWidths([1, 1, 1]))).toBe(100);
    expect(sum(normalizeWidths([33.3, 33.3, 33.3]))).toBe(100);
    expect(normalizeWidths([20, 20])).toEqual([50, 50]);
    expect(normalizeWidths([0, 0])).toEqual([50, 50]);
  });
});

describe("kolom disisip / dihapus menjaga lebar kustom", () => {
  it("sisip: kolom acuan dibelah dua; lebar belum diatur tetap null (rata)", () => {
    expect(widthsAfterInsert([20, 60, 20], 3, 1)).toEqual([20, 30, 30, 20]);
    expect(widthsAfterInsert([50, 50], 2, 0)).toEqual([25, 25, 50]);
    expect(widthsAfterInsert(null, 3, 1)).toBeNull();
    expect(widthsAfterInsert([50, 50], 3, 1)).toBeNull();      // tak cocok jumlah kolom
  });
  it("sisip: melebihi 12 kolom → kembali rata (null) agar tetap lolos skema", () => {
    const eleven = Array.from({ length: MAX_COLS - 1 }, () => 100 / (MAX_COLS - 1));
    expect(widthsAfterInsert(eleven, MAX_COLS - 1, 0)).toHaveLength(MAX_COLS);
    const twelve = Array.from({ length: MAX_COLS }, () => 100 / MAX_COLS);
    expect(widthsAfterInsert(twelve, MAX_COLS, 0)).toBeNull();
  });
  it("hapus: sisanya diskalakan ke 100; rentang kolom (sel terpilih) didukung; semua kolom dihapus → null", () => {
    expect(widthsAfterDelete([20, 30, 50], 3, 1, 1)).toEqual([28.6, 71.4]);
    expect(sum(widthsAfterDelete([20, 30, 50], 3, 1, 1)!)).toBe(100);
    expect(widthsAfterDelete([25, 25, 25, 25], 4, 1, 2)).toEqual([50, 50]);
    expect(widthsAfterDelete([40, 60], 2, 0, 1)).toBeNull();
    expect(widthsAfterDelete(null, 3, 0, 0)).toBeNull();
    expect(widthsAfterDelete([50, 50], 2, 1, 5)).toBeNull();
  });
  it("hasil selalu dapat dipakai renderer PDF (columnPercents memakai lebar itu apa adanya, bukan jatuh ke rata)", () => {
    const w = widthsAfterInsert([20, 60, 20], 3, 1)!;
    const p = columnPercents(w.length, w);
    expect(p.map((x) => Math.round(x * 10) / 10)).toEqual(w);
  });
});

describe("tarik batas kolom", () => {
  it("dua kolom bertetangga bertukar lebar; jumlah tetap; kolom lain tidak berubah", () => {
    expect(resizeBoundary([25, 25, 25, 25], 1, 10)).toEqual([35, 15, 25, 25]);
    expect(resizeBoundary([25, 25, 25, 25], 2, -10)).toEqual([25, 15, 35, 25]);
    expect(sum(resizeBoundary([33.3, 33.3, 33.4], 2, 7.7))).toBe(100);
  });
  it("tiap kolom minimal 5%: tarikan berlebih dipotong", () => {
    expect(resizeBoundary([50, 50], 1, 100)).toEqual([95, 5]);
    expect(resizeBoundary([50, 50], 1, -100)).toEqual([5, 95]);
    expect(resizeBoundary([50, 50], 1, 100, 10)).toEqual([90, 10]);
  });
  it("batas luar tabel dan masukan tak sah tidak mengubah apa pun; dua kolom yang sudah mepet minimum tidak berubah", () => {
    expect(resizeBoundary([50, 50], 0, 10)).toEqual([50, 50]);
    expect(resizeBoundary([50, 50], 2, 10)).toEqual([50, 50]);
    expect(resizeBoundary([50, 50], 1, Number.NaN)).toEqual([50, 50]);
    expect(resizeBoundary([4, 4, 92], 1, 3)).toEqual([4, 4, 92]);
    expect(MIN_COL_PCT).toBe(5);
  });
  it("tidak memutasi masukan", () => {
    const w = [40, 60];
    resizeBoundary(w, 1, 10);
    expect(w).toEqual([40, 60]);
  });
});

describe("lekukan Tab / Shift+Tab", () => {
  it("naik 1,25 cm per Tab sampai 6,25 cm lalu berhenti", () => {
    let v: number | null = null;
    const seen: (number | null)[] = [];
    for (let i = 0; i < 7; i++) { v = stepIndent(v, 1); seen.push(v); }
    expect(seen).toEqual([1.25, 2.5, 3.75, 5, 6.25, 6.25, 6.25]);
    expect(INDENT_MAX_CM).toBe(6.25);
  });
  it("turun per Shift+Tab sampai tanpa lekukan (null), tidak pernah negatif", () => {
    expect(stepIndent(2.5, -1)).toBe(1.25);
    expect(stepIndent(1.25, -1)).toBeNull();
    expect(stepIndent(null, -1)).toBeNull();
    expect(stepIndent(undefined, -1)).toBeNull();
  });
  it("nilai lekukan aneh (di luar kelipatan) dirapikan dan dibatasi", () => {
    expect(stepIndent(1.3, 1)).toBe(2.55);
    expect(stepIndent(99, -1)).toBe(6.25);
    expect(stepIndent(Number.NaN, 1)).toBe(1.25);
  });
});

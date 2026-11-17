/** Geometri penyesuai foto profil: gambar selalu menutup viewport, hasil potongan selalu persegi dan di dalam gambar. */
import { describe, expect, it } from "vitest";
import { INITIAL_CROP, MAX_ZOOM, MIN_ZOOM, clampCrop, clampZoom, coverScale, displaySize, maxOffset, pan, sourceRect, withZoom } from "@/lib/avatar-crop";

const VIEW = 288;
const SIZES: [number, number][] = [[1000, 1000], [1600, 900], [900, 1600], [4000, 3000], [300, 120], [64, 4000]];

describe("skala dan batas", () => {
  it("sisi terpendek memenuhi viewport pada zoom 1; zoom dibatasi 1..4; nilai tak sah → 1", () => {
    expect(coverScale(1600, 900, VIEW)).toBeCloseTo(VIEW / 900);
    expect(coverScale(900, 1600, VIEW)).toBeCloseTo(VIEW / 900);
    expect(clampZoom(0.2)).toBe(MIN_ZOOM);
    expect(clampZoom(9)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(MIN_ZOOM);
    expect(clampZoom(2.5)).toBe(2.5);
  });
  it("gambar persegi pada zoom 1 tidak dapat digeser; gambar lebar hanya dapat digeser mendatar", () => {
    expect(maxOffset(1000, 1000, VIEW, 1)).toEqual({ x: 0, y: 0 });
    const wide = maxOffset(1600, 900, VIEW, 1);
    expect(wide.x).toBeGreaterThan(0);
    expect(wide.y).toBeCloseTo(0);
    expect(maxOffset(1000, 1000, VIEW, 2)).toEqual({ x: VIEW / 2, y: VIEW / 2 });
  });
  it("pergeseran melewati batas dipotong ke batas; nilai tak sah → 0", () => {
    const c = clampCrop({ zoom: 2, x: 9999, y: -9999 }, 1000, 1000, VIEW);
    expect(c).toEqual({ zoom: 2, x: VIEW / 2, y: -VIEW / 2 });
    expect(clampCrop({ zoom: 2, x: Number.NaN, y: Number.POSITIVE_INFINITY }, 1000, 1000, VIEW).x).toBe(0);
  });
});

describe("potongan sumber", () => {
  it("awal (zoom 1, tengah): persegi di tengah sisi terpendek", () => {
    expect(sourceRect(INITIAL_CROP, 1600, 900, VIEW)).toMatchObject({ sx: 350, sy: 0, sw: 900, sh: 900 });
    expect(sourceRect(INITIAL_CROP, 900, 1600, VIEW)).toMatchObject({ sx: 0, sy: 350, sw: 900, sh: 900 });
  });
  it("zoom 2 mengambil setengah sisi; digeser ke batas kiri-atas menempel di tepi gambar", () => {
    const r = sourceRect({ zoom: 2, x: 99999, y: 99999 }, 1000, 1000, VIEW);   // gambar digeser ke kanan-bawah → melihat sudut kiri-atas
    expect(r.sw).toBeCloseTo(500);
    expect(r.sx).toBeCloseTo(0);
    expect(r.sy).toBeCloseTo(0);
    const r2 = sourceRect({ zoom: 2, x: -99999, y: -99999 }, 1000, 1000, VIEW);
    expect(r2.sx + r2.sw).toBeCloseTo(1000);
    expect(r2.sy + r2.sh).toBeCloseTo(1000);
  });
  it("sifat: untuk semua ukuran, zoom, dan pergeseran acak — potongan persegi, tidak keluar dari gambar, lebarnya mengecil seiring zoom", () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (const [w, h] of SIZES) {
      for (let i = 0; i < 200; i++) {
        const c = { zoom: 0.5 + rnd() * 5, x: (rnd() - 0.5) * 5000, y: (rnd() - 0.5) * 5000 };
        const r = sourceRect(c, w, h, VIEW);
        expect(r.sw).toBeCloseTo(r.sh, 6);
        expect(r.sx).toBeGreaterThanOrEqual(-1e-6);
        expect(r.sy).toBeGreaterThanOrEqual(-1e-6);
        expect(r.sx + r.sw).toBeLessThanOrEqual(w + 1e-6);
        expect(r.sy + r.sh).toBeLessThanOrEqual(h + 1e-6);
        expect(r.sw).toBeCloseTo(Math.min(w, h) / clampZoom(c.zoom), 6);
      }
    }
  });
});

describe("interaksi", () => {
  it("mengubah zoom mempertahankan titik tengah; menggeser dibatasi; ukuran tampilan mengikuti zoom", () => {
    const start = { zoom: 2, x: 120, y: -60 };
    const before = sourceRect(start, 2000, 1500, VIEW);
    const z = withZoom(start, 3, 2000, 1500, VIEW);
    const after = sourceRect(z, 2000, 1500, VIEW);
    expect(after.sx + after.sw / 2).toBeCloseTo(before.sx + before.sw / 2, 4);
    expect(after.sy + after.sh / 2).toBeCloseTo(before.sy + before.sh / 2, 4);
    expect(pan({ zoom: 1, x: 0, y: 0 }, 50, 50, 1000, 1000, VIEW)).toEqual({ zoom: 1, x: 0, y: 0 });   // persegi zoom 1: tak bergerak
    expect(displaySize({ zoom: 2, x: 0, y: 0 }, 1600, 900, VIEW).height).toBeCloseTo(VIEW * 2);
    expect(withZoom({ zoom: 3, x: 400, y: 0 }, 1, 1000, 1000, VIEW)).toEqual({ zoom: 1, x: 0, y: 0 });   // zoom keluar → kembali di tengah
  });
});

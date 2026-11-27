/**
 * Cap lembaga dicetak DI ATAS tanda tangan (urutan tumpukan), dan cap berlatar putih tidak boleh menutupi tanda tangan. Diuji pada PIKSEL hasil render PDF
 * (pdftoppm 72 dpi → 1 px = 1 pt): gambar uji berupa kotak padat (tanda tangan hitam, cap merah) sehingga warna piksel di area tumpang-tindih menunjukkan yang di atas.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { renderDocumentPdf } from "@/server/pdf/document-render";
import { stampInk } from "@/server/pdf/stamp-ink";
import type { DocFrame, DocImage } from "@/lib/documents/frame";
import { frameSuratNarasumber } from "../fixtures/documents/frames";
import { pdfWords } from "../helpers/pdf-words";

const png = (buf: Buffer): DocImage => ({ data: buf, mimeType: "image/png" });
const solid = async (w: number, h: number, rgb: [number, number, number], alpha = 1): Promise<DocImage> =>
  png(await sharp({ create: { width: w, height: h, channels: 4, background: { r: rgb[0], g: rgb[1], b: rgb[2], alpha } } }).png().toBuffer());
/** Cap uji berlatar PUTIH PEKAT (tanpa transparansi): cincin merah di atas putih — seperti hasil pindai/JPG. */
const opaqueStamp = async (size = 82): Promise<DocImage> =>
  png(await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" fill="#ffffff"/><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 4}" fill="none" stroke="rgb(192,38,45)" stroke-width="4"/></svg>`)).flatten({ background: "#ffffff" }).removeAlpha().png().toBuffer());

const NAME = "Zxqwv";
async function frameWith(signature: DocImage, stamp: DocImage): Promise<DocFrame> {
  const base = await frameSuratNarasumber();
  return { ...base, draft: false, signatories: [{ orgName: "TRILOGIKA EDUTAMA", title: "Direktur", name: NAME, signature, stamp }] };
}

/** Raster halaman 1 pada 72 dpi → piksel RGB + posisi kata nama penandatangan (untuk membatasi area pencarian). */
async function raster(frame: DocFrame) {
  const buf = await renderDocumentPdf(frame);
  const dir = mkdtempSync(join(tmpdir(), "stamp-"));
  const pdf = join(dir, "a.pdf");
  writeFileSync(pdf, buf);
  execFileSync("pdftoppm", ["-r", "72", "-png", "-singlefile", "-f", "1", "-l", "1", pdf, join(dir, "p")]);
  const { data, info } = await sharp(join(dir, "p.png")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const word = pdfWords(buf).words.find((w) => w.page === 1 && w.text === NAME);
  if (!word) throw new Error("nama penandatangan tidak ditemukan di halaman 1");
  const px = (x: number, y: number): [number, number, number] => { const i = (Math.round(y) * info.width + Math.round(x)) * 3; return [data[i]!, data[i + 1]!, data[i + 2]!]; };
  return { px, width: info.width, nameY: word.y0 };
}
const isRed = ([r, g, b]: [number, number, number]) => r > 150 && g < 90 && b < 90 && r - g > 90;
const isBlack = ([r, g, b]: [number, number, number]) => r < 60 && g < 60 && b < 60;
/** Kotak pembatas piksel merah di area di atas nama penandatangan (= kotak cap 82×82 pt). */
function redBox(r: Awaited<ReturnType<typeof raster>>) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = Math.max(0, Math.floor(r.nameY - 120)); y < r.nameY + 4; y++) for (let x = Math.floor(r.width * 0.4); x < r.width; x++) {
    if (isRed(r.px(x, y))) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  return { x0, y0, x1, y1 };
}

describe("urutan tumpukan cap dan tanda tangan", () => {
  it("cap berada DI ATAS tanda tangan: di area tumpang-tindih piksel berwarna cap, di area tanda tangan saja berwarna tanda tangan", async () => {
    const r = await raster(await frameWith(await solid(130, 68, [0, 0, 0]), await solid(82, 82, [255, 0, 0])));
    const b = redBox(r);
    expect(b.x1 - b.x0 + 1, "kotak cap terdeteksi (82 pt)").toBeGreaterThanOrEqual(80);
    const ox = b.x0 - 4, oy = b.y0;                       // titik asal area gambar (cap berada di x=4, y=0)
    // tumpang-tindih cap (x 4..86, y 0..82) dengan tanda tangan (x 38..168, y 6..74) = x 38..86, y 6..74
    expect(isRed(r.px(ox + 62, oy + 40)), "area tumpang-tindih tampak merah (cap di atas)").toBe(true);
    expect(isBlack(r.px(ox + 62, oy + 40)), "area tumpang-tindih bukan hitam (tanda tangan di bawah)").toBe(false);
    expect(isBlack(r.px(ox + 120, oy + 40)), "area tanda tangan saja tetap hitam").toBe(true);
    expect(isRed(r.px(ox + 20, oy + 40)), "area cap saja tetap merah").toBe(true);
  });

  it("cap berlatar putih pekat TIDAK menutupi tanda tangan: bagian dalam cap tembus pandang, tanda tangan tetap terlihat", async () => {
    const r = await raster(await frameWith(await solid(130, 68, [0, 0, 0]), await opaqueStamp()));
    const b = redBox(r);                                  // cincin merah cap
    expect(b.x1 - b.x0 + 1, "cincin cap terdeteksi").toBeGreaterThanOrEqual(70);
    const ox = b.x0 - 4 - 2, oy = b.y0 - 2;               // cincin berjarak ±2 pt dari tepi kotak cap
    // (62,40) berada di dalam cincin (putih) dan di atas tanda tangan hitam: harus tetap hitam
    expect(isBlack(r.px(ox + 62, oy + 40)), "bagian dalam cap berlatar putih tidak menutup tanda tangan").toBe(true);
    // cincin itu sendiri tetap tampak merah
    expect(isRed(r.px(b.x0 + (b.x1 - b.x0) / 2, b.y0 + 1)), "cincin cap tetap terlihat").toBe(true);
  });
});

describe("stampInk (latar putih → transparan)", () => {
  it("cap berlatar putih pekat: sudut menjadi transparan, tinta tetap merah dan tampak sama di atas kertas putih", async () => {
    const out = await stampInk(await opaqueStamp(82));
    expect(out!.mimeType).toBe("image/png");
    const { data, info } = await sharp(out!.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => { const i = (y * info.width + x) * 4; return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]!, a: data[i + 3]! }; };
    expect(at(1, 1).a, "sudut transparan").toBe(0);
    expect(at(41, 41).a, "pusat (putih) transparan").toBe(0);
    const ink = at(41, 3);                                // di cincin atas (stroke 4 px, jari-jari 37)
    expect(ink.a).toBeGreaterThan(150);
    expect(ink.r).toBeGreaterThan(ink.g + 80);
    // dikomposit di atas putih ≈ warna asal (192,38,45)
    const over = (c: number) => Math.round((c * ink.a) / 255 + 255 * (1 - ink.a / 255));
    expect(Math.abs(over(ink.r) - 192)).toBeLessThanOrEqual(6);
    expect(Math.abs(over(ink.g) - 38)).toBeLessThanOrEqual(6);
  });
  it("cap JPG berlatar putih juga diperlakukan sama", async () => {
    const jpg = await sharp((await opaqueStamp(82)).data).jpeg({ quality: 95 }).toBuffer();
    const out = await stampInk({ data: jpg, mimeType: "image/jpeg" });
    expect(out!.mimeType).toBe("image/png");
    const { data, info } = await sharp(out!.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(data[(1 * info.width + 1) * 4 + 3]).toBe(0);
  });
  it("cap yang sudah transparan tidak diubah sama sekali (objek yang sama dikembalikan)", async () => {
    const transparent = png(await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><circle cx="30" cy="30" r="26" fill="none" stroke="#c0262d" stroke-width="4"/></svg>')).png().toBuffer());
    expect(await stampInk(transparent)).toBe(transparent);
  });
  it("tanpa gambar → null; berkas rusak → gambar asli dikembalikan (PDF tidak gagal karena cap)", async () => {
    expect(await stampInk(null)).toBeNull();
    const broken: DocImage = { data: Buffer.from("bukan gambar"), mimeType: "image/png" };
    expect(await stampInk(broken)).toBe(broken);
  });
});

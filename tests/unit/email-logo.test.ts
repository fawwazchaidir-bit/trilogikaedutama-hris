/** Logo email: lingkaran 160px, orientasi EXIF diterapkan, batas piksel; sudut transparan. */
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { circleLogoPng } from "@/lib/email/logo";

const px = async (png: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]!, a: info.channels === 4 ? data[i + 3]! : 255 };
};

describe("circleLogoPng", () => {
  it("menghasilkan PNG 160×160 dengan sudut transparan dan tengah berwarna", async () => {
    const src = await sharp({ create: { width: 253, height: 253, channels: 3, background: "#ff0000" } }).png().toBuffer();
    const out = await circleLogoPng(src);
    const m = await sharp(out).metadata();
    expect([m.format, m.width, m.height]).toEqual(["png", 160, 160]);
    expect((await px(out, 2, 2)).a, "sudut transparan").toBe(0);
    const c = await px(out, 80, 80);
    expect(c.a).toBe(255);
    expect(c.r).toBeGreaterThan(200);
  });

  it("JPEG ber-EXIF orientasi 6 diputar ke tegak (bagian merah di atas, biru di bawah) — logo tidak miring", async () => {
    // 200×100: kiri merah, kanan biru; orientasi 6 = tampil diputar 90° searah jarum jam → merah di ATAS, biru di BAWAH.
    const left = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#ff0000" } }).png().toBuffer();
    const right = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#0000ff" } }).png().toBuffer();
    const jpg = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#000" } }).composite([{ input: left, left: 0, top: 0 }, { input: right, left: 100, top: 0 }]).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer();
    const out = await circleLogoPng(jpg);
    const top = await px(out, 80, 25), bottom = await px(out, 80, 135);
    expect(top.r, "atas merah").toBeGreaterThan(top.b);
    expect(bottom.b, "bawah biru").toBeGreaterThan(bottom.r);
  });

  it("gambar rusak ditolak (pemanggil jatuh ke logo bawaan)", async () => {
    await expect(circleLogoPng(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]))).rejects.toThrow();
  });
});

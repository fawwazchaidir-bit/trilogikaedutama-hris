import "server-only";
import sharp from "sharp";
import type { DocImage } from "@/lib/documents/frame";

/**
 * Cap lembaga dicetak DI ATAS tanda tangan (seperti cap basah yang dibubuhkan sesudah tanda tangan). Cap yang diunggah sebagai JPG atau PNG tanpa latar transparan
 * berlatar putih pekat; bila digambar di atas tanda tangan, kotak putihnya akan MENUTUPI tanda tangan. Karena itu, cap yang belum punya transparansi diubah saat
 * dirender: putih menjadi transparan ("color to alpha"), tinta tetap tampak sama di atas kertas putih. Cap yang sudah transparan tidak diubah sama sekali.
 *
 * Murni render (gambar tersimpan tidak berubah). Gagal membaca/memproses → gambar asli dikembalikan (PDF tidak pernah gagal karena cap).
 */
const MAX_PIXELS = 25_000_000;
/** Alfa di bawah ini dianggap kabut kompresi JPG pada latar putih dan dijadikan transparan penuh. */
const HAZE = 12;

export async function stampInk(img: DocImage | null | undefined): Promise<DocImage | null> {
  if (!img) return null;
  try {
    const { data, info } = await sharp(img.data, { limitInputPixels: MAX_PIXELS, failOn: "error" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let i = 3; i < data.length; i += 4) if (data[i]! < 250) return img; // sudah punya transparansi: biarkan apa adanya
    const out = Buffer.from(data);
    for (let i = 0; i < out.length; i += 4) {
      const r = out[i]!, g = out[i + 1]!, b = out[i + 2]!;
      const a = 255 - Math.min(r, g, b);
      if (a < HAZE) { out[i] = out[i + 1] = out[i + 2] = 0; out[i + 3] = 0; continue; }
      const un = (c: number) => Math.max(0, Math.min(255, Math.round(255 - ((255 - c) * 255) / a)));
      out[i] = un(r); out[i + 1] = un(g); out[i + 2] = un(b); out[i + 3] = a;
    }
    const png = await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
    return { data: png, mimeType: "image/png" };
  } catch { return img; }
}

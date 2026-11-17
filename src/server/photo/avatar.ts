import "server-only";
import sharp, { type Metadata } from "sharp";
import { AVATAR_SIZE } from "@/lib/avatar-crop";
import { Errors } from "../errors";

const MIN_SIDE = 64;

/**
 * Normalisasi foto profil: hanya PNG/JPEG/WebP, jumlah piksel dibatasi (anti bom dekompresi), diputar sesuai EXIF, dipotong PERSEGI dari tengah
 * (penyesuai di peramban sudah memotong persegi; ini jaring pengaman untuk unggahan langsung ke API), dikecilkan maks. 512×512 (tanpa membesarkan),
 * lalu disimpan sebagai JPEG dengan metadata (EXIF/GPS) DIBUANG. Latar transparan diratakan ke putih.
 */
export async function normalizeAvatar(raw: Uint8Array): Promise<Buffer> {
  const opts = { limitInputPixels: 50_000_000, failOn: "error" } as const;
  let meta: Metadata;
  try { meta = await sharp(raw, opts).metadata(); } catch { throw Errors.validation("Foto tidak dapat dibaca. Gunakan file PNG atau JPG yang utuh.", { file: "Gambar tidak valid" }); }
  if (!meta.format || !["png", "jpeg", "webp"].includes(meta.format)) throw Errors.validation("Gunakan foto PNG atau JPG.", { file: "Format tidak didukung" });
  const side = Math.min(meta.width ?? 0, meta.height ?? 0);
  if (side < MIN_SIDE) throw Errors.validation(`Foto terlalu kecil (minimal ${MIN_SIDE} × ${MIN_SIDE} piksel).`, { file: "Resolusi terlalu rendah" });
  const size = Math.min(AVATAR_SIZE, side);
  try {
    return await sharp(raw, opts).rotate().resize(size, size, { fit: "cover", position: "centre" }).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
  } catch { throw Errors.validation("Foto tidak dapat diproses.", { file: "Gambar tidak valid" }); }
}

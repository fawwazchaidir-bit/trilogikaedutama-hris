import "server-only";
import sharp from "sharp";
import { prisma } from "../../db";
import { Errors } from "../../errors";
import type { Actor } from "../../actor";
import { CHAT_LIMITS } from "@/lib/chat/types";
import { getSettings } from "../settings";
import { loadRoom } from "./shared";

/**
 * Gambar di Obrolan. Aturan:
 *  - Pengaturan GLOBAL oleh Direktur (company_settings.chatImagesEnabled, bawaan MATI) + batas ukuran per gambar; semua peran yang boleh menulis di ruang itu (termasuk Magang).
 *  - Hanya JPG, PNG, WebP (diperiksa dari ISI berkas, bukan ekstensi/Content-Type). SVG, GIF, PDF, dan lainnya ditolak.
 *  - SELALU diproses ulang di server menjadi JPEG: EXIF/GPS dibuang, orientasi diterapkan, diperkecil (sisi terpanjang ≤ 1600 px). Berkas berbahaya yang menyamar tidak lolos.
 *  - Dibuka hanya oleh yang berhak MEMBACA ruangnya; gambar pada pesan yang dihapus/disembunyikan atau sudah dibersihkan retensi tidak dapat dibuka siapa pun.
 *  - Batas kirim: 4 lampiran (gambar + berkas) per pesan dan 60 per pengguna per jam. Berkas (PDF/Office/CSV/TXT, maks. 5 MB) memakai sakelar yang sama; lihat lib/chat/file-sniff.ts.
 */
export interface ChatImageSettings { enabled: boolean; maxMb: number }

export async function chatImageSettings(): Promise<ChatImageSettings> {
  const s = await getSettings();
  return { enabled: s.chatImagesEnabled, maxMb: s.chatImageMaxMb };
}

/** JPG / PNG / WebP menurut byte awal (magic bytes). */
export function isChatImageBytes(b: Uint8Array): boolean {
  const jpeg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const png = b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const webp = b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  return jpeg || png || webp;
}

export interface ProcessedImage { jpeg: Buffer; width: number; height: number }

/** Proses ulang satu gambar (lihat aturan di atas). Melempar galat validasi yang jelas bagi pengguna. */
export async function processChatImage(raw: Uint8Array, maxMb: number): Promise<ProcessedImage> {
  if (raw.byteLength === 0) throw Errors.validation("Berkas gambar kosong.", { images: "Gambar kosong" });
  if (raw.byteLength > maxMb * 1024 * 1024) throw Errors.validation(`Ukuran gambar maksimal ${maxMb} MB.`, { images: "Gambar terlalu besar" });
  if (!isChatImageBytes(raw)) throw Errors.validation("Jenis berkas tidak diizinkan. Gunakan gambar JPG, PNG, atau WebP.", { images: "Jenis berkas tidak diizinkan" });
  try {
    const { data, info } = await sharp(raw, { failOn: "error", limitInputPixels: 50_000_000 })
      .rotate()                                                                                        // terapkan orientasi EXIF, lalu metadata dibuang (bawaan sharp)
      .resize({ width: CHAT_LIMITS.imageMaxSide, height: CHAT_LIMITS.imageMaxSide, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })                                                                // PNG/WebP transparan → latar putih (JPEG tidak punya alfa)
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { jpeg: data, width: info.width, height: info.height };
  } catch {
    throw Errors.validation("Gambar tidak dapat dibaca. Pastikan berkasnya gambar JPG, PNG, atau WebP yang utuh.", { images: "Gambar rusak" });
  }
}

/** Pemeriksaan sebelum memproses: fitur menyala, jumlah lampiran (gambar + berkas) per pesan, dan kuota per jam. */
export async function assertCanSendAttachments(actor: Actor, count: number): Promise<ChatImageSettings> {
  const s = await chatImageSettings();
  if (!s.enabled) throw Errors.validation("Pengiriman gambar dan berkas di Obrolan sedang dimatikan oleh Direktur.", { images: "Dimatikan" });
  if (count > CHAT_LIMITS.maxImagesPerMessage) throw Errors.validation(`Maksimal ${CHAT_LIMITS.maxImagesPerMessage} lampiran per pesan.`, { images: "Terlalu banyak lampiran" });
  const sent = await prisma.chatAttachment.count({ where: { senderId: actor.userId, createdAt: { gt: new Date(Date.now() - 3_600_000) } } });
  if (sent + count > CHAT_LIMITS.imagesPerHour) throw Errors.rateLimited(`Batas kirim lampiran ${CHAT_LIMITS.imagesPerHour} per jam tercapai. Coba lagi nanti.`, { retryAfterSeconds: 600 });
  return s;
}

/** Hak membuka gambar/berkas lampiran: pesan masih tampil (tidak dihapus/dibersihkan) dan pelaku berhak membaca ruangnya. Tanpa hak baca → ditolak (bukan 404 ruang). */
export async function canReadChatImage(actor: Actor, fileId: string): Promise<boolean> {
  const a = await prisma.chatAttachment.findUnique({ where: { fileId }, select: { message: { select: { roomId: true, deletedAt: true, purgedAt: true } } } });
  if (!a || a.message.deletedAt || a.message.purgedAt) return false;
  try { await loadRoom(prisma, actor, a.message.roomId, "read"); return true; } catch { return false; }
}

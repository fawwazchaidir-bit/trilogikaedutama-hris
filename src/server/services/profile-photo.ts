import "server-only";
import { prisma, transaction } from "../db";
import { Errors } from "../errors";
import type { Actor } from "../actor";
import { writeAudit } from "../audit";
import { blockedSeconds, recordFailure } from "../auth/rate-limit";
import { normalizeAvatar } from "../photo/avatar";
import { photoUrlOf } from "@/lib/photo-url";
import { storeFile } from "./files";


/** Foto profil akun yang sedang masuk (untuk avatar di header). Akun tanpa data karyawan → null. */
export async function getOwnPhotoUrl(actor: Pick<Actor, "employeeId">): Promise<string | null> {
  if (!actor.employeeId) return null;
  const e = await prisma.employee.findUnique({ where: { id: actor.employeeId }, select: { photoFileId: true } });
  return photoUrlOf(e?.photoFileId);
}

/** 20 unggahan per jam per pengguna: setiap unggahan membuat baris berkas baru (riwayat tidak ditimpa), jadi dibatasi agar tak dipakai membanjiri basis data. */
const UPLOAD_LIMIT = { max: 20, windowMs: 3_600_000, blockMs: 3_600_000 };

/**
 * Ganti foto profil MILIK SENDIRI. Berlaku untuk semua peran (termasuk HR/Direktur: foto bukan data kepegawaian yang memerlukan persetujuan).
 * Foto dinormalisasi server (persegi, ≤512 px, JPEG, tanpa EXIF) lalu menjadi satu-satunya foto aktif; foto lama tidak lagi dapat dibuka rekan.
 */
export async function uploadOwnPhoto(actor: Actor, bytes: Uint8Array): Promise<{ id: string; photoUrl: string }> {
  if (!actor.employeeId) throw Errors.forbidden("Akun ini belum tertaut ke data karyawan, sehingga belum dapat memiliki foto profil.");
  const key = `photo-upload:${actor.userId}`;
  const wait = await blockedSeconds(key);
  if (wait > 0) throw Errors.rateLimited(`Terlalu banyak unggahan foto. Coba lagi dalam ${Math.ceil(wait / 60)} menit.`, { retryAfterSeconds: wait });
  const jpeg = await normalizeAvatar(bytes);
  await recordFailure(key, UPLOAD_LIMIT);
  const employeeId = actor.employeeId;
  return transaction(async (tx) => {
    const file = await storeFile(actor, "EMPLOYEE_PHOTO", { name: "foto-profil.jpg", bytes: jpeg }, tx);
    const e = await tx.employee.findUnique({ where: { id: employeeId }, select: { fullName: true } });
    if (!e) throw Errors.notFound("Karyawan");
    await tx.employee.update({ where: { id: employeeId }, data: { photoFileId: file.id } });
    await writeAudit(tx, actor, { action: "employee.photo_self", entityType: "Employee", entityId: employeeId, summary: `${e.fullName} mengganti foto profilnya sendiri` });
    return { id: file.id, photoUrl: photoUrlOf(file.id)! };
  });
}

/** Hapus foto profil sendiri (kembali ke inisial). Berkas lama tetap tersimpan sebagai riwayat tetapi tidak lagi dapat dibuka rekan. */
export async function removeOwnPhoto(actor: Actor): Promise<{ ok: true }> {
  if (!actor.employeeId) throw Errors.forbidden("Akun ini belum tertaut ke data karyawan.");
  const employeeId = actor.employeeId;
  await transaction(async (tx) => {
    const e = await tx.employee.findUnique({ where: { id: employeeId }, select: { fullName: true, photoFileId: true } });
    if (!e?.photoFileId) return;
    await tx.employee.update({ where: { id: employeeId }, data: { photoFileId: null } });
    await writeAudit(tx, actor, { action: "employee.photo_self", entityType: "Employee", entityId: employeeId, summary: `${e.fullName} menghapus foto profilnya sendiri` });
  });
  return { ok: true };
}

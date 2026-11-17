import { created, route } from "@/server/http";
import { assertCan } from "@/server/actor";
import { readUpload } from "@/server/upload";
import { storeFile } from "@/server/services/files";
import { setEmployeePhoto } from "@/server/services/employees";
import { normalizeAvatar } from "@/server/photo/avatar";
import { transaction } from "@/server/db";

/** Unggah foto profil karyawan (PNG/JPG, diverifikasi dari isi file; dinormalisasi server menjadi JPEG persegi ≤512 px tanpa EXIF). */
export const POST = route<{ id: string }>(async ({ req, actor, params }) => {
  assertCan(actor, "employee:manage"); // izin diperiksa SEBELUM badan unggahan dibaca ke memori
  const { bytes } = await readUpload(req);
  const jpeg = await normalizeAvatar(bytes);
  return created(await transaction(async (tx) => {
    const file = await storeFile(actor, "EMPLOYEE_PHOTO", { name: "foto-profil.jpg", bytes: jpeg }, tx);
    await setEmployeePhoto(actor, params.id, file.id, tx);
    return file;
  }));
});

import { created, route } from "@/server/http";
import { readUpload } from "@/server/upload";
import { removeOwnPhoto, uploadOwnPhoto } from "@/server/services/profile-photo";

/** Ganti foto profil sendiri (PNG/JPG; dinormalisasi server menjadi JPEG persegi ≤512 px tanpa EXIF). */
export const POST = route(async ({ req, actor }) => {
  const { bytes } = await readUpload(req);
  return created(await uploadOwnPhoto(actor, bytes));
});

/** Hapus foto profil sendiri (kembali ke inisial). */
export const DELETE = route(async ({ actor }) => removeOwnPhoto(actor));

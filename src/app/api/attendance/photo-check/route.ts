import { route } from "@/server/http";
import { readPunchRequest } from "@/server/punch-request";
import { checkAttendancePhoto } from "@/server/services/attendance";

/** Pemeriksaan wajah SEBELUM absen (multipart: bidang `photo`). Hanya saran untuk layar karyawan; server memeriksa ulang saat check-in/out. */
export const POST = route(async ({ req, actor }) => {
  const { photo } = await readPunchRequest(req);
  return checkAttendancePhoto(actor, photo);
});

import { queryObject, readBody, route } from "@/server/http";
import { listProfileRequests, submitProfileRequest } from "@/server/services/profile-requests";

/** HR/Direktur: daftar pengajuan perubahan data diri (?status=pending|decided|all). */
export const GET = route(async ({ req, actor }) => listProfileRequests(actor, queryObject(req)));
/** Karyawan: ajukan perubahan data DIRINYA SENDIRI (tidak menerima ID karyawan — selalu dari sesi). */
export const POST = route(async ({ req, actor }) => submitProfileRequest(actor, await readBody(req)));

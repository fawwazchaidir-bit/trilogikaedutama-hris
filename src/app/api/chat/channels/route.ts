import { created, readBody, route } from "@/server/http";
import { createChannel, listChannelsAdmin } from "@/server/services/chat/channels";

/** Kanal yang dapat dikelola pelaku (termasuk yang diarsipkan): Admin/HR & Direktur semua; Manajer hanya buatannya. */
export const GET = route(async ({ actor }) => listChannelsAdmin(actor));
/** Buat kanal terbatas: { name, memberIds? } — Manajer, Admin/HR, Direktur. Pembuat otomatis anggota. */
export const POST = route(async ({ req, actor }) => created(await createChannel(actor, await readBody(req))));

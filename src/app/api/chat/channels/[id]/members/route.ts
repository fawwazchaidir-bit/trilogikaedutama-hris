import { created, readBody, route } from "@/server/http";
import { addChannelMembers, listChannelMembers } from "@/server/services/chat/channels";

/** Anggota kanal terbatas (untuk anggotanya dan pengelola). */
export const GET = route<{ id: string }>(async ({ actor, params }) => listChannelMembers(actor, params.id));
/** Tambah anggota: { userIds: string[] } (pengelola). */
export const POST = route<{ id: string }>(async ({ req, actor, params }) => created(await addChannelMembers(actor, params.id, await readBody(req))));

import { route } from "@/server/http";
import { removeChannelMember } from "@/server/services/chat/channels";

/** Keluarkan anggota dari kanal terbatas (pengelola; pembuat kanal tidak dapat dikeluarkan). */
export const DELETE = route<{ id: string; userId: string }>(async ({ actor, params }) => { await removeChannelMember(actor, params.id, params.userId); return { ok: true }; });

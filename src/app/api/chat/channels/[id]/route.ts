import { readBody, route } from "@/server/http";
import { setChannelArchived } from "@/server/services/chat/channels";

/** Arsipkan / pulihkan kanal: { archived: boolean } — pengelola kanal (Admin/HR, Direktur; Manajer atas kanal buatannya). */
export const PATCH = route<{ id: string }>(async ({ req, actor, params }) => { await setChannelArchived(actor, params.id, await readBody(req)); return { ok: true }; });

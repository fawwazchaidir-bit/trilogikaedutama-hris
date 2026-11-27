import { readBody, route } from "@/server/http";
import { updateChatSettings } from "@/server/services/settings";

export const PUT = route(async ({ req, actor }) => { await updateChatSettings(actor, await readBody(req)); return { ok: true }; });

import { readBody, route } from "@/server/http";
import { setSubjectThreadsArchived } from "@/server/services/chat/subject-admin";

/** Arsipkan / pulihkan utas penugasan: { ids: uuid[], archived: boolean } — hanya Direktur. */
export const PATCH = route(async ({ req, actor }) => setSubjectThreadsArchived(actor, await readBody(req)));

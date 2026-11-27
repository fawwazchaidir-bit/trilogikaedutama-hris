import { route } from "@/server/http";
import { listSubjectThreadsAdmin } from "@/server/services/chat/subject-admin";

/** Daftar utas penugasan untuk dialog "Kelola penugasan" (hanya Direktur), termasuk yang diarsipkan. */
export const GET = route(async ({ actor }) => listSubjectThreadsAdmin(actor));

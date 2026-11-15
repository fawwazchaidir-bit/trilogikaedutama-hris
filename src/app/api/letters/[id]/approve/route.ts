import { readBody, route } from "@/server/http";
import { approveLetter } from "@/server/services/letters/documents";
/** Wajib menyertakan `{ version }` (= `submittedAt` surat yang dilihat penandatangan); tanpa itu → 422. Lihat `lockForReview`. */
export const POST = route<{ id: string }>(async ({ req, actor, params }) => approveLetter(actor, params.id, await readBody(req).catch(() => undefined)));

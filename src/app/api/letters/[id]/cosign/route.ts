import { readBody, route } from "@/server/http";
import { cosignLetter } from "@/server/services/letters/documents";
/** Wajib menyertakan `{ version }` (= `submittedAt` surat yang dilihat penandatangan); tanpa itu → 422. Lihat `lockForReview`. */
export const POST = route<{ id: string }>(async ({ req, actor, params }) => cosignLetter(actor, params.id, await readBody(req).catch(() => undefined)));

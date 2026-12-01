import { z } from "zod";
import { route } from "@/server/http";
import { readFileForActor } from "@/server/services/files";
import { Errors } from "@/server/errors";

export const GET = route<{ id: string }>(async ({ actor, params }) => {
  const id = z.string().uuid().safeParse(params.id);
  if (!id.success) throw Errors.notFound("File");
  const file = await readFileForActor(actor, id.data);
  const isPdf = file.mimeType === "application/pdf";
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(file.size),
      // Lampiran diunduh (bukan dirender inline di origin kita); logo/foto boleh inline.
      "Content-Disposition": `${isPdf || file.kind === "LEAVE_ATTACHMENT" || file.kind === "TRAINING_DOCUMENT" || file.kind === "CHAT_FILE" ? "attachment" : "inline"}; filename="${file.originalName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      // Logo & foto profil boleh disimpan cache pribadi 1 jam; berkas sensitif (foto absensi berwajah, lampiran cuti/sakit) TIDAK PERNAH.
      "Cache-Control": file.kind === "LOGO" || file.kind === "EMPLOYEE_PHOTO" ? "private, max-age=3600, immutable" : "private, no-store",
    },
  });
});

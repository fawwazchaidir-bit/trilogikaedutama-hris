import "server-only";
import { Errors } from "./errors";
import { readBody } from "./http";
import { CHAT_LIMITS, type ChatUpload } from "@/lib/chat/types";
import { CHAT_FILE_MAX_BYTES } from "@/lib/chat/file-sniff";
import { chatImageSettings } from "./services/chat/images";

/**
 * Isi permintaan kirim pesan Obrolan. Dua bentuk:
 *  - JSON biasa (teks), atau
 *  - multipart/form-data: bidang `payload` (JSON string: body, clientMsgId, replyToId, refs) + `image` (gambar) dan/atau `file` (berkas; total lampiran ≤ 4).
 * Ukuran diperiksa sebelum dibaca ke memori; jenis dan proses ulang gambar dilakukan service (sendMessage).
 */
export async function readChatSendRequest(req: Request): Promise<{ body: unknown; images: Uint8Array[]; files: ChatUpload[] }> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.includes("multipart/form-data")) return { body: await readBody(req), images: [], files: [] };
  const { enabled, maxMb } = await chatImageSettings();
  if (!enabled) throw Errors.validation("Pengiriman gambar dan berkas di Obrolan sedang dimatikan oleh Direktur.", { images: "Dimatikan" });
  const maxBytes = maxMb * 1024 * 1024;
  if (Number(req.headers.get("content-length") ?? 0) > Math.max(maxBytes, CHAT_FILE_MAX_BYTES) * CHAT_LIMITS.maxImagesPerMessage + 256 * 1024) throw Errors.validation(`Ukuran gambar maksimal ${maxMb} MB per gambar.`, { images: "Terlalu besar" });
  let form: FormData;
  try { form = await req.formData(); } catch { throw Errors.badRequest("Form pesan tidak valid."); }
  let body: unknown = {};
  const payload = form.get("payload");
  if (typeof payload === "string" && payload.trim() !== "") {
    if (payload.length > 20_000) throw Errors.badRequest("Isi permintaan terlalu besar.");
    try { body = JSON.parse(payload); } catch { throw Errors.badRequest("JSON tidak valid."); }
  }
  const imgs = form.getAll("image").filter((f): f is File => f instanceof File && f.size > 0);
  const docs = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  if (imgs.length + docs.length > CHAT_LIMITS.maxImagesPerMessage) throw Errors.validation(`Maksimal ${CHAT_LIMITS.maxImagesPerMessage} lampiran per pesan.`, { images: "Terlalu banyak lampiran" });
  const images: Uint8Array[] = [];
  for (const f of imgs) {
    if (f.size > maxBytes) throw Errors.validation(`Ukuran gambar maksimal ${maxMb} MB.`, { images: "Gambar terlalu besar" });
    images.push(new Uint8Array(await f.arrayBuffer()));
  }
  const files: ChatUpload[] = [];
  for (const f of docs) {
    if (f.size > CHAT_FILE_MAX_BYTES) throw Errors.validation("Ukuran berkas maksimal 5 MB.", { files: "Berkas terlalu besar" });
    files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  return { body, images, files };
}

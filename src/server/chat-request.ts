import "server-only";
import { Errors } from "./errors";
import { readBody } from "./http";
import { CHAT_LIMITS } from "@/lib/chat/types";
import { chatImageSettings } from "./services/chat/images";

/**
 * Isi permintaan kirim pesan Obrolan. Dua bentuk:
 *  - JSON biasa (teks), atau
 *  - multipart/form-data: bidang `payload` (JSON string: body, clientMsgId, replyToId, refs) + `image` (1–4 berkas gambar).
 * Ukuran diperiksa sebelum dibaca ke memori; jenis dan proses ulang gambar dilakukan service (sendMessage).
 */
export async function readChatSendRequest(req: Request): Promise<{ body: unknown; images: Uint8Array[] }> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.includes("multipart/form-data")) return { body: await readBody(req), images: [] };
  const { enabled, maxMb } = await chatImageSettings();
  if (!enabled) throw Errors.validation("Pengiriman gambar di Obrolan sedang dimatikan oleh Direktur.", { images: "Dimatikan" });
  const maxBytes = maxMb * 1024 * 1024;
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes * CHAT_LIMITS.maxImagesPerMessage + 256 * 1024) throw Errors.validation(`Ukuran gambar maksimal ${maxMb} MB per gambar.`, { images: "Terlalu besar" });
  let form: FormData;
  try { form = await req.formData(); } catch { throw Errors.badRequest("Form pesan tidak valid."); }
  let body: unknown = {};
  const payload = form.get("payload");
  if (typeof payload === "string" && payload.trim() !== "") {
    if (payload.length > 20_000) throw Errors.badRequest("Isi permintaan terlalu besar.");
    try { body = JSON.parse(payload); } catch { throw Errors.badRequest("JSON tidak valid."); }
  }
  const files = form.getAll("image").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > CHAT_LIMITS.maxImagesPerMessage) throw Errors.validation(`Maksimal ${CHAT_LIMITS.maxImagesPerMessage} gambar per pesan.`, { images: "Terlalu banyak gambar" });
  const images: Uint8Array[] = [];
  for (const f of files) {
    if (f.size > maxBytes) throw Errors.validation(`Ukuran gambar maksimal ${maxMb} MB.`, { images: "Gambar terlalu besar" });
    images.push(new Uint8Array(await f.arrayBuffer()));
  }
  return { body, images };
}

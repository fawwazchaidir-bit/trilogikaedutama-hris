import { created, queryObject, route } from "@/server/http";
import { readChatSendRequest } from "@/server/chat-request";
import { listMessages, sendMessage } from "@/server/services/chat/messages";
export const GET = route<{ id: string }>(async ({ req, actor, params }) => listMessages(actor, params.id, queryObject(req)));
/** JSON (teks) atau multipart (`payload` + `image`, maks. 4 gambar). */
export const POST = route<{ id: string }>(async ({ req, actor, params }) => {
  const { body, images } = await readChatSendRequest(req);
  return created(await sendMessage(actor, params.id, body, images));
});

import { created, queryObject, route } from "@/server/http";
import { readChatSendRequest } from "@/server/chat-request";
import { listMessages, sendMessage } from "@/server/services/chat/messages";
export const GET = route<{ id: string }>(async ({ req, actor, params }) => listMessages(actor, params.id, queryObject(req)));
/** JSON (teks) atau multipart (`payload` + `image`/`file`, maks. 4 lampiran). */
export const POST = route<{ id: string }>(async ({ req, actor, params }) => {
  const { body, images, files } = await readChatSendRequest(req);
  return created(await sendMessage(actor, params.id, body, images, files));
});

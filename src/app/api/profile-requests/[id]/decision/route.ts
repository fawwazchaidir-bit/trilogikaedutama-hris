import { readBody, route } from "@/server/http";
import { decideProfileRequest } from "@/server/services/profile-requests";

export const POST = route<{ id: string }>(async ({ req, actor, params }) => decideProfileRequest(actor, params.id, await readBody(req)));

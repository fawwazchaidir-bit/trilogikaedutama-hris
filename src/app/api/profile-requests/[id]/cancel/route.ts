import { route } from "@/server/http";
import { cancelProfileRequest } from "@/server/services/profile-requests";

export const POST = route<{ id: string }>(async ({ actor, params }) => cancelProfileRequest(actor, params.id));

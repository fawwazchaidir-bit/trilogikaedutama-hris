import { route } from "@/server/http";
import { listMyProfileRequests } from "@/server/services/profile-requests";

export const GET = route(async ({ actor }) => listMyProfileRequests(actor));

import { readBody, route } from "@/server/http";
import { getRoleDefaults, resetRoleDefaults, updateRoleDefaults } from "@/server/services/notification-defaults";

/** Bawaan notifikasi per peran (desktop + email) — hanya Direktur (`settings:manage`). */
export const GET = route(async ({ actor }) => getRoleDefaults(actor));
/** Ubah bawaan: { changes: [{ role, type, channel: "DESKTOP" | "EMAIL", enabled }] }. */
export const PUT = route(async ({ req, actor }) => updateRoleDefaults(actor, await readBody(req)));
/** Kembalikan ke bawaan sistem: { role?, channel? } (kosong = semua). */
export const DELETE = route(async ({ req, actor }) => resetRoleDefaults(actor, await readBody(req).catch(() => ({}))));

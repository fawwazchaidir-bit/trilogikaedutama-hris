import { readBody, route } from "@/server/http";
import { getDesktopPrefs, resetDesktopPrefs, updateDesktopPrefs } from "@/server/services/notification-prefs";

/** Pilihan jenis notifikasi desktop milik akun ini (hanya jenis yang relevan bagi perannya). */
export const GET = route(async ({ actor }) => getDesktopPrefs(actor));
/** Ubah pilihan beberapa jenis sekaligus: { changes: [{ type, enabled }] }. */
export const PUT = route(async ({ req, actor }) => updateDesktopPrefs(actor, await readBody(req)));
/** Kembalikan ke bawaan peran: { category? } (kosong = semua). */
export const DELETE = route(async ({ req, actor }) => resetDesktopPrefs(actor, await readBody(req).catch(() => ({}))));

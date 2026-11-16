import { z } from "zod";

/** Satu perubahan pilihan jenis notifikasi desktop. Jenis divalidasi terhadap katalog & peran di service. */
export const desktopPrefChangeSchema = z.object({ type: z.string().trim().min(3).max(80), enabled: z.boolean() });
export const desktopPrefsUpdateSchema = z.object({ changes: z.array(desktopPrefChangeSchema).min(1, "Tidak ada perubahan").max(120) });
export const desktopPrefsResetSchema = z.object({ category: z.string().trim().min(2).max(30).optional() });
export const desktopPrefTestSchema = z.object({ type: z.string().trim().min(3).max(80) });

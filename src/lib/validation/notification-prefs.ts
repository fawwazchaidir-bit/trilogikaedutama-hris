import { z } from "zod";

/** Satu perubahan pilihan jenis notifikasi desktop. Jenis divalidasi terhadap katalog & peran di service. */
export const desktopPrefChangeSchema = z.object({ type: z.string().trim().min(3).max(80), enabled: z.boolean() });
export const desktopPrefsUpdateSchema = z.object({ changes: z.array(desktopPrefChangeSchema).min(1, "Tidak ada perubahan").max(120) });
export const desktopPrefsResetSchema = z.object({ category: z.string().trim().min(2).max(30).optional() });
export const desktopPrefTestSchema = z.object({ type: z.string().trim().min(3).max(80) });

/** Satu perubahan bawaan peran oleh Direktur: peran × jenis × saluran. Jenis/peran/saluran divalidasi terhadap katalog di service. */
export const roleDefaultChangeSchema = z.object({
  role: z.enum(["EMPLOYEE", "HR_ADMIN", "SUPER_ADMIN"]),
  type: z.string().trim().min(3).max(80),
  channel: z.enum(["DESKTOP", "EMAIL"]),
  enabled: z.boolean(),
});
/** 65 jenis × 3 peran × 2 saluran = 390 sel; batas 400 menampung "ubah semua" dalam satu permintaan. */
export const roleDefaultsUpdateSchema = z.object({ changes: z.array(roleDefaultChangeSchema).min(1, "Tidak ada perubahan").max(400) });
/** Kembalikan ke bawaan katalog; filter opsional per peran dan/atau saluran (kosong = semua). */
export const roleDefaultsResetSchema = z.object({ role: z.enum(["EMPLOYEE", "HR_ADMIN", "SUPER_ADMIN"]).optional(), channel: z.enum(["DESKTOP", "EMAIL"]).optional() });

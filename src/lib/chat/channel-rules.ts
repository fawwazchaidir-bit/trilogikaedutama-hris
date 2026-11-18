/**
 * Aturan kanal Obrolan yang murni (dipakai server dan klien).
 *
 *  - "Umum" = satu-satunya kanal untuk SEMUA akun aktif (dibuat otomatis, tidak dapat diarsipkan, keanggotaan tidak diatur).
 *  - Kanal lain = TERBATAS: hanya anggota yang melihat, membaca, menulis, dan menerima notifikasinya. Orang tanpa akses tidak melihat kanalnya sama sekali.
 *  - Yang dapat MEMBUAT kanal dan menentukan anggotanya: Manajer (tingkat jabatan), Admin/HR, dan Direktur.
 *  - Yang dapat MENGELOLA satu kanal (tambah/keluarkan anggota, arsipkan/pulihkan): Admin/HR dan Direktur untuk semua kanal terbatas;
 *    Manajer hanya untuk kanal yang ia buat sendiri (dan hanya selama masih berlevel Manajer).
 */
export const GENERAL_SLUG = "umum";
/** Batas anggota satu kanal terbatas. */
export const CHANNEL_MEMBERS_MAX = 500;

export const isGeneralChannel = (room: { slug: string | null }): boolean => room.slug === GENERAL_SLUG;

/** Apakah akun dengan peran + tingkat jabatan ini boleh membuat kanal. `moderator` = punya izin `chat:moderate` (Admin/HR, Direktur). */
export const canCreateChannelByLevel = (a: { moderator: boolean; jobLevel: string | null | undefined }): boolean => a.moderator || a.jobLevel === "MANAGER";

/** Hak mengelola satu kanal (bukan Umum): moderator atas semua; pembuat (yang masih boleh membuat kanal) atas kanalnya sendiri. */
export function canManageChannelByRule(a: { moderator: boolean; creatorEligible: boolean; isCreator: boolean; general: boolean }): boolean {
  if (a.general) return false;
  return a.moderator || (a.isCreator && a.creatorEligible);
}

/** Keterangan singkat kanal untuk daftar/ header. */
export const channelSubtitle = (a: { general: boolean; members: number }): string =>
  a.general ? "Kanal untuk semua karyawan" : `Kanal terbatas · ${a.members} anggota`;

/**
 * Pengajuan perubahan data diri oleh karyawan — definisi kolom yang boleh diajukan, pembandingan, dan label (murni; dipakai server dan layar).
 *
 * Hanya kolom di daftar ini yang dapat diubah karyawan sendiri, dan SEMUANYA baru berlaku setelah HR atau Direktur menyetujui. Kolom lain
 * (nama, jabatan, status, tanggal mulai, gaji, dst.) tetap hanya dapat diubah HR. Nomor rekening ditangani terpisah (terenkripsi).
 */
export const PROFILE_FIELDS = [
  "phone", "address", "emergencyContactName", "emergencyContactRelation", "emergencyContactPhone",
  "birthPlace", "birthDate", "bankName", "bankAccountHolder",
] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

export const PROFILE_FIELD_LABEL: Record<ProfileField | "bankAccountNo", string> = {
  phone: "Telepon", address: "Alamat",
  emergencyContactName: "Nama kontak darurat", emergencyContactRelation: "Hubungan kontak darurat", emergencyContactPhone: "No. HP kontak darurat",
  birthPlace: "Tempat lahir", birthDate: "Tanggal lahir",
  bankName: "Nama bank", bankAccountHolder: "Nama pemilik rekening", bankAccountNo: "Nomor rekening",
};

/** Kolom yang menyangkut rekening gaji: perubahannya ditandai khusus agar HR memverifikasi ke karyawan sebelum menyetujui. */
export const BANK_FIELDS: readonly (ProfileField | "bankAccountNo")[] = ["bankName", "bankAccountHolder", "bankAccountNo"];
export const isBankField = (k: string): boolean => (BANK_FIELDS as readonly string[]).includes(k);

export type ProfileValues = Record<ProfileField, string | null>;

/** Teks kosong dan spasi saja dianggap "tidak ada" (null) agar "" dan null tidak dianggap perubahan. */
export const normalizeValue = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

/** Hanya kolom yang BERBEDA dari nilai saat ini. Kolom yang tidak dikirim (undefined) dianggap tidak diubah. */
export function diffProfile(current: ProfileValues, proposed: Partial<Record<ProfileField, unknown>>): { changes: Partial<ProfileValues>; before: Partial<ProfileValues> } {
  const changes: Partial<ProfileValues> = {};
  const before: Partial<ProfileValues> = {};
  for (const k of PROFILE_FIELDS) {
    if (!(k in proposed) || proposed[k] === undefined) continue;
    const next = normalizeValue(proposed[k]);
    const cur = normalizeValue(current[k]);
    if (next !== cur) { changes[k] = next; before[k] = cur; }
  }
  return { changes, before };
}

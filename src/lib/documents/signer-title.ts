/**
 * Jabatan penandatangan yang DITAMPILKAN (pilihan penandatangan, blok tanda tangan PDF, penandatangan tambahan, bagan hak tanda tangan).
 *
 * Data karyawan sering hanya mencatat jabatan umum — "Manajer" — sedangkan bidangnya ada pada DIVISI (mis. Marketing & Relations, Operations & Finance).
 * Untuk Manajer/Supervisor yang jabatannya masih umum, divisinya ditambahkan agar jelas: "Manajer Marketing & Relations". Jabatan yang sudah spesifik
 * (mis. "Manajer Pemasaran & Relations"), jabatan staf/HR, dan Direktur TIDAK diubah.
 */
export interface SignerTitleFacts { role: string; jobLevel: string | null; title: string | null; divisionName: string | null }

const GENERIC = /^(manajer|manager|supervisor|penyelia)$/i;

export function signerDisplayTitle(f: SignerTitleFacts): string | null {
  const title = f.title?.trim() || null;
  if (f.role === "SUPER_ADMIN") return title;                       // Direktur: apa adanya (pemanggil menambah "Direktur" bila kosong)
  const level = f.jobLevel === "MANAGER" ? "Manajer" : f.jobLevel === "SUPERVISOR" ? "Supervisor" : null;
  if (!level) return title;                                           // Staf/HR: apa adanya
  const base = title ?? level;
  const division = f.divisionName?.trim();
  if (!division || !GENERIC.test(base)) return base;                  // tanpa divisi, atau jabatan sudah spesifik
  return `${base} ${division}`;
}

/** Apakah divisi sudah tercantum dalam jabatan (agar tidak ditulis dua kali pada label). */
export const titleHasDivision = (title: string | null | undefined, division: string | null | undefined): boolean =>
  !!title && !!division && title.toLowerCase().includes(division.trim().toLowerCase());

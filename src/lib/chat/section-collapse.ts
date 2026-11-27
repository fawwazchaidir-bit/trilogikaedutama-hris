/**
 * Daftar ruang Obrolan dikelompokkan per jenis (Kanal / Penugasan / Japri); tiap kelompok dapat diringkas agar daftar tidak panjang.
 * Logika murni (tanpa React/DOM) agar dapat diuji unit: membaca/menyimpan pilihan, apakah kelompok terbuka, ruang apa yang tetap tampil,
 * dan ringkasan belum-dibaca yang tetap terlihat di judul kelompok yang diringkas.
 */
export type SectionKind = "CHANNEL" | "SUBJECT" | "DIRECT";

export const SECTION_KINDS: readonly SectionKind[] = ["CHANNEL", "SUBJECT", "DIRECT"];
/** Kunci penyimpanan peramban (per perangkat). Bila format berubah, naikkan versinya. */
export const COLLAPSE_STORAGE_KEY = "obrolan.collapsed.v1";

/** Baca pilihan tersimpan. Toleran: kosong/rusak/bukan larik → tidak ada yang diringkas; nilai tak dikenal dibuang. */
export function parseCollapsed(raw: string | null | undefined): ReadonlySet<SectionKind> {
  if (!raw) return new Set();
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return new Set();
    return new Set(v.filter((x): x is SectionKind => SECTION_KINDS.includes(x as SectionKind)));
  } catch { return new Set(); }
}

/** Bentuk simpan yang stabil (urutan tetap) agar dua peramban/tab menghasilkan teks yang sama. */
export function serializeCollapsed(set: ReadonlySet<SectionKind>): string {
  return JSON.stringify(SECTION_KINDS.filter((k) => set.has(k)));
}

/** Balik status satu kelompok; mengembalikan himpunan baru (tidak mengubah yang lama). */
export function toggleCollapsed(set: ReadonlySet<SectionKind>, kind: SectionKind): Set<SectionKind> {
  const next = new Set(set);
  if (next.has(kind)) next.delete(kind); else next.add(kind);
  return next;
}

/** Kelompok tampak terbuka bila tidak diringkas, ATAU sedang mencari (hasil pencarian tidak boleh tersembunyi). */
export const isSectionOpen = (kind: SectionKind, collapsed: ReadonlySet<SectionKind>, searching: boolean): boolean => searching || !collapsed.has(kind);

/** Ruang yang ditampilkan: semua bila terbuka; bila diringkas hanya ruang yang sedang dibuka (agar pengguna tidak kehilangan posisi). */
export function visibleRooms<T extends { id: string }>(items: readonly T[], open: boolean, selectedId: string | null): T[] {
  return open ? [...items] : items.filter((r) => r.id === selectedId);
}

/** Total belum dibaca satu kelompok + apakah ada yang menyebut pengguna (dipakai lencana di judul kelompok yang diringkas). */
export function sectionUnread(items: readonly { unread: number; mentionUnread: number }[]): { unread: number; mention: boolean } {
  let unread = 0, mention = false;
  for (const r of items) { unread += Math.max(0, r.unread); if (r.mentionUnread > 0) mention = true; }
  return { unread, mention };
}

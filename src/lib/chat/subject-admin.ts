/** Logika murni dialog "Kelola penugasan" (Direktur): umur utas dan pencarian. */
import type { ChatSubjectAdminDto } from "./types";

/** Utas dianggap tidak aktif bila tidak ada pesan (atau, bila belum ada pesan, sejak dibuat) selama sekian hari. */
export const INACTIVE_DAYS = 30;

/** Selisih hari penuh antara `iso` dan `now` (tidak negatif). */
export function daysSince(iso: string, now: number = Date.now()): number {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((now - t) / 86_400_000));
}

/** Cocok bila SEMUA kata pencarian muncul pada judul atau keterangan (tanpa membedakan huruf besar/kecil). Kosong = cocok. */
export function matchesQuery(r: Pick<ChatSubjectAdminDto, "title" | "subtitle">, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${r.title} ${r.subtitle ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

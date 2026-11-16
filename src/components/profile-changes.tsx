import { Badge } from "@/components/ui/badge";
import type { ProfileRequestItemDto } from "@/server/services/profile-requests";
import { formatDateLong } from "@/lib/format";

/** Daftar "sebelum → sesudah" untuk satu pengajuan perubahan data diri. Rekening ditandai khusus; nomor rekening selalu tersamar (4 digit terakhir). */
export function ProfileChanges({ items, stale = [], showCurrent = false }: { items: ProfileRequestItemDto[]; /** Label kolom yang sudah berubah sejak diajukan. */ stale?: string[]; /** Tampilkan nilai SAAT INI untuk kolom yang sudah berubah (hanya untuk pemutus). */ showCurrent?: boolean }) {
  const show = (key: string, v: string | null) => (v === null || v === "" ? "—" : key === "birthDate" ? formatDateLong(v) : v);
  return (
    <ul className="divide-y divide-line rounded-md border border-line text-sm" data-testid="profile-changes">
      {items.map((i) => (
        <li key={i.key} className="grid gap-1 px-3 py-2 sm:grid-cols-[11rem_1fr_1fr] sm:items-baseline sm:gap-3">
          <span className="font-medium text-ink-soft">{i.label}{i.bank && <Badge tone="amber" className="ml-2">Rekening</Badge>}</span>
          <span className="text-muted"><span className="sr-only">Sebelum: </span>{show(i.key, i.before)}</span>
          <span className="font-medium"><span aria-hidden className="mr-1 text-muted">→</span><span className="sr-only">Sesudah: </span>{show(i.key, i.after)}</span>
          {showCurrent && stale.includes(i.label) && (
            <span className="text-xs text-amber-800 sm:col-span-3" data-testid="profile-current">Saat ini di data karyawan: <strong>{show(i.key, i.current)}</strong> — sudah berubah sejak diajukan.</span>
          )}
        </li>
      ))}
    </ul>
  );
}

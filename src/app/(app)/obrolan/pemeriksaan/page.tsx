import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/server/auth/current";
import { chatEnabled } from "@/server/env";
import { can } from "@/lib/permissions";
import { listDirectRoomsForAudit, listRestrictedChannelsForAudit } from "@/server/services/chat/admin";
import { Card, EmptyState, Notice, PageHeader } from "@/components/ui/card";

export const metadata: Metadata = { title: "Pemeriksaan Obrolan" };
export const dynamic = "force-dynamic";

export default async function AuditRoomsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requirePageUser();
  if (!chatEnabled() || !can(user.role, "chat:audit_access")) notFound();
  const { q } = await searchParams;
  const [rooms, channels] = await Promise.all([listDirectRoomsForAudit(user, { q }), listRestrictedChannelsForAudit(user, { q })]);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }) : "—");
  return (
    <div className="space-y-4">
      <PageHeader title="Pemeriksaan Obrolan" description="Khusus Direktur. Japri dan kanal terbatas dapat dibaca tanpa Anda ditambahkan sebagai anggota dan tanpa pemberitahuan kepada siapa pun. Setiap pembukaan dicatat di Audit Log (tanpa isi pesan), paling banyak sekali per ruang per 24 jam." />
      <Notice tone="warn">Gunakan hanya bila ada alasan kerja yang sah (mis. dugaan pelanggaran). Isi pesan tidak masuk Audit Log; yang tercatat adalah siapa yang membuka ruang apa, dan kapan.</Notice>
      <form className="flex gap-2" role="search"><input name="q" defaultValue={q ?? ""} placeholder="Cari nama peserta japri atau nama kanal" aria-label="Cari nama" className="h-10 w-full max-w-sm rounded-md border border-line bg-white px-3 text-sm" /><button className="h-10 rounded-md border border-line bg-white px-4 text-sm font-medium">Cari</button></form>
      <h2 className="text-sm font-semibold text-ink">Kanal terbatas</h2>
      <Card>
        {channels.length === 0 ? <EmptyState title="Tidak ada kanal terbatas" description="Belum ada kanal terbatas milik orang lain." /> : (
          <ul className="divide-y divide-line">{channels.map((c) => (
            <li key={c.id}><Link href={`/obrolan?room=${c.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-canvas"><span className="text-sm font-medium text-ink"># {c.name}{c.archived && <span className="ml-2 text-xs font-normal text-muted">(diarsipkan)</span>}</span><span className="text-xs text-muted">{c.members} anggota · {c.messages} pesan · {when(c.lastMessageAt)}</span></Link></li>
          ))}</ul>
        )}
      </Card>
      <h2 className="text-sm font-semibold text-ink">Japri</h2>
      <Card>
        {rooms.length === 0 ? <EmptyState title="Tidak ada japri" description="Belum ada percakapan japri yang berisi pesan." /> : (
          <ul className="divide-y divide-line">{rooms.map((r) => (
            <li key={r.id}><Link href={`/obrolan?room=${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-canvas"><span className="text-sm font-medium text-ink">{r.participants.join(" ↔ ")}</span><span className="text-xs text-muted">{r.messages} pesan · {r.lastMessageAt ? new Date(r.lastMessageAt).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }) : "—"}</span></Link></li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}

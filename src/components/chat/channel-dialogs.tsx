"use client";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, Lock, UserMinus, Users, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { Notice } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api-client";
import type { ChatChannelAdminDto, ChatChannelMembersDto, ChatDirectoryEntry } from "@/lib/chat/types";

const sub = (p: { position: string | null; division: string | null }) => [p.position, p.division].filter(Boolean).join(" · ") || "—";

/** Pemilih orang: cari di direktori (nama, jabatan, divisi) → klik untuk memilih; yang terpilih tampil sebagai chip yang dapat dilepas. */
export function MemberPicker({ selected, onChange, excludeIds = [] }: { selected: ChatDirectoryEntry[]; onChange: (next: ChatDirectoryEntry[]) => void; excludeIds?: string[] }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [list, setList] = useState<ChatDirectoryEntry[]>([]);
  useEffect(() => {
    let off = false;
    const t = setTimeout(() => { void api<ChatDirectoryEntry[]>(`/api/chat/directory?q=${encodeURIComponent(q)}`).then((r) => { if (!off) setList(r); }).catch((e) => toast.error(errorMessage(e))); }, 150);
    return () => { off = true; clearTimeout(t); };
  }, [q, toast]);
  const taken = new Set([...selected.map((s) => s.userId), ...excludeIds]);
  const shown = list.filter((p) => !taken.has(p.userId));
  return (
    <div className="space-y-2">
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Orang yang dipilih" data-testid="picked-members">
          {selected.map((p) => (
            <li key={p.userId} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas py-0.5 pl-1 pr-2 text-xs">
              <Avatar name={p.name} photoUrl={p.photoUrl} size="sm" className="!size-5 !text-[9px]" />{p.name}
              <button type="button" aria-label={`Batalkan ${p.name}`} onClick={() => onChange(selected.filter((s) => s.userId !== p.userId))} className="text-muted hover:text-ink"><X className="size-3" /></button>
            </li>
          ))}
        </ul>
      )}
      <TextField label="Cari orang" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ketik nama…" data-testid="member-search" />
      <ul className="max-h-48 divide-y divide-line overflow-auto rounded-md border border-line" aria-label="Hasil pencarian orang">
        {shown.length === 0 ? <li className="px-3 py-2.5 text-sm text-muted">Tidak ada hasil.</li> : shown.map((p) => (
          <li key={p.userId}>
            <button type="button" aria-label={`Pilih ${p.name}`} onClick={() => onChange([...selected, p])} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-canvas">
              <Avatar name={p.name} photoUrl={p.photoUrl} size="sm" />
              <span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{p.name}</span><span className="block truncate text-xs text-muted">{sub(p)}</span></span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Kanal baru: nama + anggota awal. Kanal bersifat TERBATAS — hanya anggota yang melihatnya. Pembuat otomatis menjadi anggota. */
export function NewChannelDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (roomId: string) => void }) {
  return open ? <NewChannelBody onClose={onClose} onCreated={onCreated} /> : null;
}
function NewChannelBody({ onClose, onCreated }: { onClose: () => void; onCreated: (roomId: string) => void }) {
  const [name, setName] = useState("");
  const [members, setMembers] = useState<ChatDirectoryEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true); setErr(null);
    try { const r = await api<{ id: string }>("/api/chat/channels", { body: { name, memberIds: members.map((m) => m.userId) } }); onCreated(r.id); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Dialog open onClose={() => !busy && onClose()} size="md" title="Kanal baru" description="Kanal ini hanya terlihat oleh anggotanya. Anda otomatis menjadi anggota; pilih siapa saja yang boleh masuk (dapat diubah kapan saja)."
      footer={<><Button onClick={onClose} disabled={busy}>Batal</Button><Button variant="primary" loading={busy} disabled={name.trim().length < 3} onClick={() => void create()} data-testid="channel-create">Buat kanal</Button></>}>
      <div className="space-y-4">
        {err && <Notice tone="danger">{err}</Notice>}
        <TextField label="Nama kanal" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} hint="Mis. Tim Pelatihan" autoFocus data-testid="channel-name" />
        <div><p className="mb-1 text-sm font-medium text-ink">Anggota <span className="font-normal text-muted">({members.length + 1} termasuk Anda)</span></p><MemberPicker selected={members} onChange={setMembers} /></div>
      </div>
    </Dialog>
  );
}

/** Anggota satu kanal terbatas: semua anggota dapat melihat daftar; pengelola dapat menambah dan mengeluarkan (pembuat tidak dapat dikeluarkan). */
export function ChannelMembersDialog({ channelId, onClose, onChanged }: { channelId: string | null; onClose: () => void; onChanged: () => void }) {
  return channelId ? <MembersBody channelId={channelId} onClose={onClose} onChanged={onChanged} /> : null;
}
function MembersBody({ channelId, onClose, onChanged }: { channelId: string; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<ChatChannelMembersDto | null>(null);
  const [adding, setAdding] = useState<ChatDirectoryEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const reload = () => setRev((n) => n + 1);
  useEffect(() => {
    let off = false;
    void api<ChatChannelMembersDto>(`/api/chat/channels/${channelId}/members`).then((r) => { if (!off) setData(r); }).catch((e) => { if (!off) setErr(errorMessage(e)); });
    return () => { off = true; };
  }, [channelId, rev]);
  async function add() {
    setBusy("add"); setErr(null);
    try { const r = await api<{ added: number }>(`/api/chat/channels/${channelId}/members`, { body: { userIds: adding.map((a) => a.userId) } }); setAdding([]); toast.success(`${r.added} anggota ditambahkan.`); reload(); onChanged(); }
    catch (e) { setErr(errorMessage(e)); } finally { setBusy(null); }
  }
  async function remove(userId: string, name: string) {
    if (!window.confirm(`Keluarkan ${name} dari kanal ini? Ia tidak akan melihat kanal ini lagi.`)) return;
    setBusy(userId); setErr(null);
    try { await api(`/api/chat/channels/${channelId}/members/${userId}`, { method: "DELETE" }); toast.success(`${name} dikeluarkan.`); reload(); onChanged(); }
    catch (e) { setErr(errorMessage(e)); } finally { setBusy(null); }
  }
  return (
    <Dialog open onClose={onClose} size="md" title={data ? `Anggota kanal #${data.name}` : "Anggota kanal"} description={data?.canManage ? "Tambahkan atau keluarkan anggota. Anggota baru dapat membaca riwayat kanal." : "Daftar anggota kanal ini."}
      footer={<Button onClick={onClose}>Tutup</Button>}>
      <div className="space-y-4">
        {err && <Notice tone="danger">{err}</Notice>}
        {data?.archived && <Notice>Kanal ini diarsipkan. Pulihkan dahulu lewat <em>Kelola kanal</em> untuk menambah anggota.</Notice>}
        {!data ? <p className="text-sm text-muted">Memuat anggota…</p> : (
          <>
            <ul className="max-h-64 divide-y divide-line overflow-auto rounded-md border border-line" aria-label="Anggota kanal" data-testid="channel-members">
              {data.members.map((m) => (
                <li key={m.userId} className="flex items-center gap-3 px-3 py-2" data-testid={`member-${m.userId}`}>
                  <Avatar name={m.name} photoUrl={m.photoUrl} size="sm" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{m.name}{!m.isActive && <span className="ml-1.5 text-xs font-normal text-muted">(nonaktif)</span>}</span><span className="block truncate text-xs text-muted">{sub(m)}</span></span>
                  {m.isCreator ? <Badge tone="blue">Pembuat</Badge> : data.canManage && !data.archived && (
                    <Button size="sm" disabled={busy !== null} aria-label={`Keluarkan ${m.name}`} onClick={() => void remove(m.userId, m.name)}><UserMinus className="size-3.5" />Keluarkan</Button>
                  )}
                </li>
              ))}
            </ul>
            {data.canManage && !data.archived && (
              <div className="space-y-2 rounded-md border border-line p-3">
                <p className="text-sm font-medium text-ink">Tambah anggota</p>
                <MemberPicker selected={adding} onChange={setAdding} excludeIds={data.members.map((m) => m.userId)} />
                <Button variant="primary" size="sm" disabled={adding.length === 0 || busy !== null} loading={busy === "add"} onClick={() => void add()} data-testid="members-add">Tambahkan {adding.length > 0 ? `${adding.length} orang` : ""}</Button>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Kelola kanal: semua kanal yang dapat dikelola pelaku (Admin/HR & Direktur: semua; Manajer: buatannya), termasuk yang diarsipkan → Arsipkan / Pulihkan / Anggota. */
export function ManageChannelsDialog({ open, onClose, onChanged, onMembers }: { open: boolean; onClose: () => void; onChanged: () => void; onMembers: (channelId: string) => void }) {
  return open ? <ManageBody onClose={onClose} onChanged={onChanged} onMembers={onMembers} /> : null;
}
function ManageBody({ onClose, onChanged, onMembers }: { onClose: () => void; onChanged: () => void; onMembers: (channelId: string) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<ChatChannelAdminDto[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let off = false;
    void api<ChatChannelAdminDto[]>("/api/chat/channels").then((r) => { if (!off) setRows(r); }).catch((e) => { if (!off) setErr(errorMessage(e)); });
    return () => { off = true; };
  }, [rev]);
  async function setArchived(c: ChatChannelAdminDto, archived: boolean) {
    if (archived && !window.confirm(`Arsipkan kanal #${c.name}? Kanal hilang dari daftar semua anggota dan tidak dapat ditulisi. Kanal dapat dipulihkan kapan saja.`)) return;
    setBusy(c.id); setErr(null);
    try { await api(`/api/chat/channels/${c.id}`, { method: "PATCH", body: { archived } }); toast.success(archived ? `Kanal #${c.name} diarsipkan.` : `Kanal #${c.name} dipulihkan.`); setRev((n) => n + 1); onChanged(); }
    catch (e) { setErr(errorMessage(e)); } finally { setBusy(null); }
  }
  const active = rows?.filter((r) => !r.archived) ?? [];
  const archived = rows?.filter((r) => r.archived) ?? [];
  const row = (c: ChatChannelAdminDto) => (
    <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5" data-testid={`manage-${c.slug}`}>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink"><Lock className={c.general ? "hidden" : "size-3.5 text-muted"} aria-hidden />#{c.name}{c.archived && <Badge tone="gray">Diarsipkan</Badge>}</span>
        <span className="block truncate text-xs text-muted">{c.general ? "Untuk semua karyawan (tidak dapat diarsipkan)" : `${c.members} anggota${c.createdByName ? ` · dibuat ${c.createdByName}` : ""}`}</span>
      </span>
      {c.canManage && (
        <span className="flex gap-1.5">
          {!c.archived && <Button size="sm" disabled={busy !== null} onClick={() => onMembers(c.id)} aria-label={`Anggota kanal ${c.name}`}><Users className="size-3.5" />Anggota</Button>}
          {c.archived
            ? <Button size="sm" disabled={busy !== null} loading={busy === c.id} onClick={() => void setArchived(c, false)} aria-label={`Pulihkan kanal ${c.name}`}><ArchiveRestore className="size-3.5" />Pulihkan</Button>
            : <Button size="sm" variant="danger" disabled={busy !== null} loading={busy === c.id} onClick={() => void setArchived(c, true)} aria-label={`Arsipkan kanal ${c.name}`}><Archive className="size-3.5" />Arsipkan</Button>}
        </span>
      )}
    </li>
  );
  return (
    <Dialog open onClose={onClose} size="md" title="Kelola kanal" description="Kanal yang dapat Anda kelola. Arsipkan kanal yang tidak dipakai; kanal terarsip dapat dipulihkan." footer={<Button onClick={onClose}>Tutup</Button>}>
      <div className="space-y-4">
        {err && <Notice tone="danger">{err}</Notice>}
        {!rows ? <p className="text-sm text-muted">Memuat kanal…</p> : (
          <>
            <section aria-label="Kanal aktif"><h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Aktif ({active.length})</h3>
              <ul className="divide-y divide-line rounded-md border border-line">{active.length ? active.map(row) : <li className="px-3 py-3 text-sm text-muted">Belum ada kanal.</li>}</ul></section>
            <section aria-label="Kanal diarsipkan"><h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Diarsipkan ({archived.length})</h3>
              <ul className="divide-y divide-line rounded-md border border-line" data-testid="archived-channels">{archived.length ? archived.map(row) : <li className="px-3 py-3 text-sm text-muted">Tidak ada kanal yang diarsipkan.</li>}</ul></section>
          </>
        )}
      </div>
    </Dialog>
  );
}

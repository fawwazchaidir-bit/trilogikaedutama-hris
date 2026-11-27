"use client";
import { useEffect, useMemo, useState } from "react";
import { Archive, ArchiveRestore } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { Notice } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api-client";
import type { ChatSubjectAdminDto } from "@/lib/chat/types";
import { daysSince, INACTIVE_DAYS, matchesQuery } from "@/lib/chat/subject-admin";

const dateOf = (iso: string) => new Date(iso).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });

/**
 * "Kelola penugasan" (Direktur): arsipkan / pulihkan utas penugasan, satu per satu atau banyak sekaligus. Utas yang sudah berlalu menumpuk di daftar Obrolan semua peserta;
 * arsip menyembunyikannya dari semua peserta (isi tetap tersimpan, dapat dipulihkan). Tidak ada hapus permanen.
 */
export function ManageSubjectsDialog({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  return open ? <Body onClose={onClose} onChanged={onChanged} /> : null;
}

function Body({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<ChatSubjectAdminDto[] | null>(null);
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let off = false;
    void api<ChatSubjectAdminDto[]>("/api/chat/subjects/manage").then((r) => { if (!off) setRows(r); }).catch((e) => { if (!off) setErr(errorMessage(e)); });
    return () => { off = true; };
  }, [rev]);

  const active = useMemo(() => rows?.filter((r) => !r.archived) ?? [], [rows]);
  const archived = useMemo(() => rows?.filter((r) => r.archived) ?? [], [rows]);
  const shown = useMemo(() => (tab === "active" ? active : archived).filter((r) => matchesQuery(r, q)), [tab, active, archived, q]);
  const chosen = shown.filter((r) => picked.has(r.id));
  const stale = shown.filter((r) => daysSince(r.lastMessageAt ?? r.createdAt) >= INACTIVE_DAYS);

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const switchTab = (t: "active" | "archived") => { setTab(t); setPicked(new Set()); };

  async function apply(toArchive: boolean) {
    const ids = chosen.map((r) => r.id);
    if (!ids.length) return;
    if (toArchive && !window.confirm(`Arsipkan ${ids.length} utas penugasan? Utas hilang dari daftar Obrolan semua peserta dan tidak dapat ditulisi. Dapat dipulihkan kapan saja dari dialog ini.`)) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ changed: number }>("/api/chat/subjects/archive", { method: "PATCH", body: { ids, archived: toArchive } });
      toast.success(toArchive ? `${r.changed} utas penugasan diarsipkan.` : `${r.changed} utas penugasan dipulihkan.`);
      setPicked(new Set()); setRev((n) => n + 1); onChanged();
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  }

  const tabBtn = (t: "active" | "archived", label: string, n: number) => (
    <button type="button" role="tab" aria-selected={tab === t} onClick={() => switchTab(t)} data-testid={`subjects-tab-${t}`}
      className={`rounded-md px-3 py-1 text-sm font-medium ${tab === t ? "bg-brand-100 text-brand-700" : "text-ink-soft hover:bg-canvas"}`}>{label} ({n})</button>
  );

  return (
    <Dialog open onClose={onClose} size="md" title="Kelola penugasan" description="Arsipkan utas penugasan yang sudah berlalu agar daftar Obrolan semua peserta tidak menumpuk. Utas terarsip tetap tersimpan dan dapat dipulihkan."
      footer={<Button onClick={onClose}>Tutup</Button>}>
      <div className="space-y-3">
        {err && <Notice tone="danger">{err}</Notice>}
        {!rows ? <p className="text-sm text-muted">Memuat utas penugasan…</p> : (
          <>
            <div role="tablist" aria-label="Status utas" className="flex gap-1">{tabBtn("active", "Aktif", active.length)}{tabBtn("archived", "Diarsipkan", archived.length)}</div>
            <TextField label="Cari penugasan" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nomor surat, proyek, atau tujuan…" data-testid="subjects-search" />
            <div className="flex flex-wrap items-center gap-2">
              {tab === "active" && (
                <Button size="sm" disabled={busy || stale.length === 0} onClick={() => setPicked(new Set(stale.map((r) => r.id)))} data-testid="subjects-pick-stale">
                  Pilih yang tidak aktif ≥ {INACTIVE_DAYS} hari ({stale.length})
                </Button>
              )}
              <Button size="sm" disabled={busy || shown.length === 0} onClick={() => setPicked(new Set(shown.map((r) => r.id)))}>Pilih semua ({shown.length})</Button>
              <Button size="sm" disabled={busy || picked.size === 0} onClick={() => setPicked(new Set())}>Kosongkan</Button>
              <span className="ml-auto">
                {tab === "active"
                  ? <Button size="sm" variant="danger" disabled={busy || chosen.length === 0} loading={busy} onClick={() => void apply(true)} data-testid="subjects-archive"><Archive className="size-3.5" />Arsipkan terpilih ({chosen.length})</Button>
                  : <Button size="sm" disabled={busy || chosen.length === 0} loading={busy} onClick={() => void apply(false)} data-testid="subjects-restore"><ArchiveRestore className="size-3.5" />Pulihkan terpilih ({chosen.length})</Button>}
              </span>
            </div>
            <ul className="max-h-80 divide-y divide-line overflow-auto rounded-md border border-line" aria-label={tab === "active" ? "Utas penugasan aktif" : "Utas penugasan diarsipkan"}>
              {shown.length === 0 ? <li className="px-3 py-3 text-sm text-muted">{q.trim() ? "Tidak ada yang cocok." : tab === "active" ? "Belum ada utas penugasan aktif." : "Belum ada utas yang diarsipkan."}</li> : shown.map((r) => {
                const idle = daysSince(r.lastMessageAt ?? r.createdAt);
                return (
                  <li key={r.id} data-testid={`subject-row-${r.id}`}>
                    <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-canvas">
                      <input type="checkbox" className="mt-1 size-4" checked={picked.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Pilih ${r.title}`} disabled={busy} />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-ink"><span className="truncate">{r.title}</span>{r.archived && <Badge tone="gray">Diarsipkan</Badge>}</span>
                        <span className="block truncate text-xs text-muted">{[r.subtitle, `${r.members} peserta`, `${r.messages} pesan`].filter(Boolean).join(" · ")}</span>
                        <span className="block text-xs text-muted">{r.lastMessageAt ? `Pesan terakhir ${dateOf(r.lastMessageAt)} (${idle} hari lalu)` : `Belum ada pesan · dibuat ${dateOf(r.createdAt)}`}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}

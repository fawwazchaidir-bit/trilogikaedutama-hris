"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Archive, ChevronDown, Hash, Link2, Lock, MessageSquarePlus, Plus, Search, Settings2, UserRound } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { EmptyState } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import type { ChatDirectoryEntry, ChatRoomDto } from "@/lib/chat/types";
import { isSectionOpen, sectionUnread, visibleRooms } from "@/lib/chat/section-collapse";
import { ChatThread } from "./chat-thread";
import { ChannelMembersDialog, ManageChannelsDialog, NewChannelDialog } from "./channel-dialogs";
import { ManageSubjectsDialog } from "./subject-dialogs";
import { useChat } from "./chat-provider";
import { useCollapsedSections } from "./use-collapsed-sections";

interface Me { userId: string; name: string; photoUrl?: string | null; canModerate: boolean; canAudit: boolean; /** Manajer, Admin/HR, atau Direktur: boleh membuat dan mengelola kanal. */ canCreateChannel: boolean; /** Pengiriman gambar (pengaturan global Direktur). */ images?: { enabled: boolean; maxMb: number } }

const SECTIONS: { kind: ChatRoomDto["kind"]; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { kind: "CHANNEL", label: "Kanal", icon: Hash }, { kind: "SUBJECT", label: "Penugasan", icon: Link2 }, { kind: "DIRECT", label: "Japri", icon: UserRound },
];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }) : "");

export function ChatApp({ me, initialRoomId }: { me: Me; initialRoomId: string | null }) {
  const router = useRouter();
  const sp = useSearchParams();
  const box = useRef<HTMLDivElement>(null);
  // Desktop: tinggi kotak = sisa layar di bawah posisinya SAAT INI, bukan "layar − konstanta". Konstanta tetap meleset begitu elemen di atasnya berubah tinggi (banner akun demonstrasi,
  // judul/deskripsi yang membungkus) sehingga kotak melewati dasar layar dan halaman dapat ditarik ke bawah dengan area kosong. Ponsel/tablet: kotak `fixed` (tidak memakai ini).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const fit = () => {
      if (!wide.matches) { el.style.height = ""; return; }
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.height = `${Math.max(288, Math.floor(window.innerHeight - top - 32))}px`;   // 32px = padding bawah halaman (lg:pb-8); 288px = lg:min-h-[18rem]
    };
    fit();
    const ro = new ResizeObserver(fit);
    const main = el.closest("main");
    if (main) ro.observe(main);
    window.addEventListener("resize", fit);
    wide.addEventListener("change", fit);
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); wide.removeEventListener("change", fit); };
  }, []);
  const toast = useToast();
  const { rooms, ready, connected, refresh } = useChat();
  const [q, setQ] = useState("");
  const { collapsed, toggle } = useCollapsedSections();
  const searching = q.trim().length > 0;
  const [newDirect, setNewDirect] = useState(false);
  const [newChannel, setNewChannel] = useState(false);
  const [manage, setManage] = useState(false);
  const [manageSubjects, setManageSubjects] = useState(false);
  const [membersOf, setMembersOf] = useState<string | null>(null);
  const [extra, setExtra] = useState<ChatRoomDto | null>(null); // ruang yang dibuka lewat tautan tetapi belum ada di daftar (mis. pemeriksaan Direktur)
  const selectedId = sp.get("room") ?? initialRoomId;
  const selected = rooms.find((r) => r.id === selectedId) ?? (extra?.id === selectedId ? extra : null);

  useEffect(() => {
    if (!selectedId || !ready || rooms.some((r) => r.id === selectedId) || extra?.id === selectedId) return;
    let off = false;
    void api<ChatRoomDto>(`/api/chat/rooms/${selectedId}`).then((r) => { if (!off) setExtra(r); }).catch(() => { if (!off) { toast.error("Ruang obrolan tidak ditemukan atau Anda tidak lagi menjadi anggotanya."); router.replace("/obrolan", { scroll: false }); } });
    return () => { off = true; };
  }, [selectedId, ready, rooms, extra, toast, router]);

  const open = (id: string | null) => router.replace(id ? `/obrolan?room=${id}` : "/obrolan", { scroll: false });
  const filtered = useMemo(() => rooms.filter((r) => !q.trim() || `${r.title} ${r.subtitle ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())), [rooms, q]);

  return (
    // Ponsel/tablet (< lg): obrolan mengisi TEPAT ruang di antara bilah atas dan bilah bawah (seperti aplikasi chat) sehingga kotak tulis selalu terlihat, berapa pun tinggi judul/banner di atasnya;
    // halaman di belakangnya dikunci (data-scroll-lock). Desktop: kotak setinggi layar dikurangi header seperti semula.
    <div ref={box} data-scroll-lock className="flex overflow-hidden border-line bg-white max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[var(--bottom-nav-h)] max-lg:top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem)] max-lg:z-20 max-lg:border-y lg:h-[calc(100dvh-14rem)] lg:min-h-[18rem] lg:rounded-xl lg:border lg:shadow-sm">
      <aside className={cn("w-full shrink-0 flex-col border-r border-line md:flex md:w-80", selected ? "hidden" : "flex")} aria-label="Daftar ruang obrolan">
        <div className="space-y-2 border-b border-line p-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari ruang" aria-label="Cari ruang" className="h-9 w-full rounded-md border border-line bg-white pl-8 pr-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200" />
            </div>
            <Button size="sm" variant="primary" onClick={() => setNewDirect(true)} aria-label="Japri baru"><MessageSquarePlus className="size-4" />Japri</Button>
          </div>
          {(me.canCreateChannel || me.canAudit) && (
            <div className="flex flex-wrap gap-2">
              {me.canCreateChannel && <Button size="sm" onClick={() => setNewChannel(true)} data-testid="channel-new"><Plus className="size-4" />Kanal baru</Button>}
              {me.canCreateChannel && <Button size="sm" onClick={() => setManage(true)} data-testid="channel-manage"><Settings2 className="size-4" />Kelola kanal</Button>}
              {me.canAudit && <Button size="sm" onClick={() => setManageSubjects(true)} data-testid="subjects-manage"><Archive className="size-3.5" />Kelola penugasan</Button>}
              {me.canAudit && <a href="/obrolan/pemeriksaan" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-brand-200 bg-white px-3 text-sm font-medium text-brand-700 hover:bg-brand-50">Pemeriksaan obrolan</a>}
            </div>
          )}
          <p className="text-xs text-muted" aria-live="polite">{connected ? "Terhubung langsung" : ready ? "Memuat ulang berkala (8 dtk)" : "Memuat…"}</p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!ready ? <p className="p-4 text-sm text-muted">Memuat ruang…</p> : SECTIONS.map(({ kind, label, icon: Icon }) => {
            const items = filtered.filter((r) => r.kind === kind);
            if (!items.length && kind !== "DIRECT") return null;
            // Kelompok dapat diringkas; saat mencari semuanya terbuka. Yang diringkas tetap menampilkan ruang yang sedang dibuka dan total belum dibaca.
            const isOpen = isSectionOpen(kind, collapsed, searching);
            const shown = visibleRooms(items, isOpen, selectedId);
            const sum = sectionUnread(items);
            const listId = `obrolan-section-${kind.toLowerCase()}`;
            return (
              <div key={kind} className="py-1">
                <h3>
                  <button type="button" onClick={() => toggle(kind)} disabled={searching} aria-expanded={isOpen} aria-controls={listId} data-testid={`section-toggle-${kind}`}
                    title={searching ? "Pencarian aktif: semua kelompok ditampilkan" : isOpen ? `Ringkas ${label}` : `Buka ${label}`}
                    className="flex w-full items-center gap-1.5 px-4 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-muted hover:bg-canvas enabled:cursor-pointer disabled:cursor-default">
                    <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", !isOpen && "-rotate-90")} aria-hidden />
                    <span>{label}</span>
                    <span className="font-normal normal-case tracking-normal" aria-label={`${items.length} ruang`}>({items.length})</span>
                    {!isOpen && sum.unread > 0 && (
                      <span className={cn("ml-auto rounded-full px-1.5 text-[11px] font-semibold normal-case tracking-normal text-white", sum.mention ? "bg-amber-600" : "bg-brand-600")}
                        aria-label={`${sum.unread} belum dibaca${sum.mention ? ", ada sebutan" : ""}`} data-testid={`section-unread-${kind}`}>{sum.unread}</span>
                    )}
                  </button>
                </h3>
                {isOpen && items.length === 0 && <p className="px-4 pb-2 text-sm text-muted">Belum ada japri. Mulai dengan tombol “Japri”.</p>}
                <ul id={listId}>{shown.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => open(r.id)} aria-current={r.id === selectedId ? "true" : undefined}
                      className={cn("flex w-full items-start gap-2.5 px-4 py-2.5 text-left hover:bg-canvas", r.id === selectedId && "bg-brand-50")}>
                      {r.restricted ? <Lock className="mt-0.5 size-4 shrink-0 text-ink-soft" aria-label="Kanal terbatas" /> : <Icon className="mt-0.5 size-4 shrink-0 text-ink-soft" />}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2"><span className={cn("truncate text-sm", r.unread ? "font-semibold text-ink" : "font-medium text-ink-soft")}>{r.title}</span><span className="shrink-0 text-[11px] text-muted">{when(r.lastMessageAt)}</span></span>
                        <span className="block truncate text-xs text-muted">{r.preview ? `${r.preview.senderName}: ${r.preview.text}` : r.subtitle ?? "Belum ada pesan"}</span>
                      </span>
                      {r.unread > 0 && <span className={cn("mt-0.5 shrink-0 rounded-full px-1.5 text-[11px] font-semibold text-white", r.mentionUnread ? "bg-amber-600" : "bg-brand-600")} aria-label={`${r.unread} belum dibaca${r.mentionUnread ? `, ${r.mentionUnread} sebutan` : ""}`}>{r.unread}</span>}
                    </button>
                  </li>
                ))}</ul>
              </div>
            );
          })}
        </div>
      </aside>
      <div className={cn("min-w-0 flex-1", selected ? "block" : "hidden md:block")}>
        {selected ? <ChatThread key={selected.id} room={selected} me={me} onBack={() => open(null)} /> : (
          <div className="flex h-full items-center justify-center p-6"><EmptyState title="Pilih percakapan" description="Pilih ruang di sebelah kiri, atau mulai japri baru. Untuk koordinasi penugasan, buka tombol “Diskusi” pada Surat Tugas atau tugas Training." /></div>
        )}
      </div>

      <NewDirectDialog open={newDirect} onClose={() => setNewDirect(false)} onPicked={async (id) => { setNewDirect(false); await refresh(); open(id); }} />
      <NewChannelDialog open={newChannel} onClose={() => setNewChannel(false)} onCreated={async (id) => { setNewChannel(false); await refresh(); open(id); }} />
      <ManageChannelsDialog open={manage} onClose={() => setManage(false)} onChanged={() => void refresh()} onMembers={(id) => setMembersOf(id)} />
      <ManageSubjectsDialog open={manageSubjects} onClose={() => setManageSubjects(false)} onChanged={() => void refresh()} />
      <ChannelMembersDialog channelId={membersOf} onClose={() => setMembersOf(null)} onChanged={() => void refresh()} />
    </div>
  );
}

function NewDirectDialog({ open, onClose, onPicked }: { open: boolean; onClose: () => void; onPicked: (roomId: string) => void }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [list, setList] = useState<ChatDirectoryEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let off = false;
    const t = setTimeout(() => { void api<ChatDirectoryEntry[]>(`/api/chat/directory?q=${encodeURIComponent(q)}`).then((r) => { if (!off) setList(r); }).catch((e) => toast.error(errorMessage(e))); }, 150);
    return () => { off = true; clearTimeout(t); };
  }, [open, q, toast]);
  async function pick(p: ChatDirectoryEntry) {
    setBusy(p.userId);
    try { const r = await api<{ id: string }>("/api/chat/direct", { body: { userId: p.userId } }); onPicked(r.id); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  }
  return (
    <Dialog open={open} onClose={onClose} size="sm" title="Japri baru" description="Pilih rekan kerja. Nama, jabatan, dan divisi saja yang ditampilkan.">
      <div className="space-y-3">
        <TextField label="Cari nama" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <ul className="max-h-72 divide-y divide-line overflow-auto rounded-md border border-line" aria-label="Hasil pencarian">
          {list.length === 0 ? <li className="px-3 py-3 text-sm text-muted">Tidak ada hasil.</li> : list.map((p) => (
            <li key={p.userId}><button type="button" disabled={busy !== null} onClick={() => void pick(p)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-canvas disabled:opacity-60"><Avatar name={p.name} photoUrl={p.photoUrl} size="sm" /><span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{p.name}</span><span className="block truncate text-xs text-muted">{[p.position, p.division].filter(Boolean).join(" · ") || "—"}</span></span></button></li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

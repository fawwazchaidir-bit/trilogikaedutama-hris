"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCheck, Download, FileText, Link2, Paperclip, Send, X, ImagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/card";
import { Menu } from "@/components/ui/menu";
import { TextAreaField } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { canEditMessage } from "@/lib/chat/logic";
import { Avatar } from "@/components/ui/avatar";
import { CHAT_LIMITS, type ChatDirectoryEntry, type ChatFileDto, type ChatImageDto, type ChatMessageDto, type ChatRefCardDto, type ChatRoomDto } from "@/lib/chat/types";
import { MessageText } from "./message-text";
import { useChat } from "./chat-provider";
import { ChannelMembersDialog } from "./channel-dialogs";

const TZ = "Asia/Jakarta";
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TZ });
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });

interface Pending { clientMsgId: string; body: string; files: File[]; refs: ChatRefCardDto[]; replyToId: string | null; status: "sending" | "failed"; error?: string }
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const FILE_EXTS = ["pdf", "docx", "xlsx", "pptx", "csv", "txt"];
const FILE_MAX = 5 * 1024 * 1024;
const isImageFile = (f: File) => IMAGE_TYPES.includes(f.type);
const fileExt = (n: string) => (/\.([A-Za-z0-9]{1,8})$/.exec(n)?.[1] ?? "").toLowerCase();
const humanSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

interface Me { userId: string; name: string; photoUrl?: string | null; canModerate: boolean; /** Direktur: boleh mengarsipkan utas penugasan. */ canAudit?: boolean; /** Pengiriman gambar (pengaturan global Direktur). */ images?: { enabled: boolean; maxMb: number } }
interface Page { items: ChatMessageDto[]; hasMore: boolean; lastSeq: number }

/** Gabungkan pesan server berdasarkan id (yang baru menimpa yang lama) dan urutkan menurut nomor urut. */
function merge(cur: ChatMessageDto[], incoming: ChatMessageDto[]): ChatMessageDto[] {
  const byId = new Map(cur.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

export function RefCard({ r, small }: { r: ChatRefCardDto; small?: boolean }) {
  if (!r.accessible) return <span className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-line px-2 py-1 text-xs text-muted"><Link2 className="size-3.5" aria-hidden />Penugasan (Anda tidak memiliki akses)</span>;
  const inner = <><Link2 className="size-3.5 shrink-0 text-brand-700" aria-hidden /><span className="min-w-0"><span className="block truncate font-medium text-ink">{r.title}</span>{r.subtitle && <span className="block truncate text-xs text-muted">{r.subtitle}</span>}</span></>;
  const cls = cn("inline-flex max-w-full items-center gap-2 rounded-md border border-line bg-white px-2 py-1 text-left", small ? "text-xs" : "text-sm");
  return r.href ? <Link href={r.href} className={cn(cls, "hover:bg-canvas")}>{inner}</Link> : <span className={cls}>{inner}</span>;
}

/** Centang gaya WhatsApp pada pesan sendiri: dua centang abu-abu = terkirim, dua centang biru = dibaca (di kanal/utas: dibaca SEMUA anggota lain; rincian jumlah pada tooltip, tanpa nama). */
function Ticks({ r }: { r: NonNullable<ChatMessageDto["receipt"]> }) {
  const read = r.total > 0 && r.read >= r.total;
  const label = read ? (r.total > 1 ? `Dibaca semua (${r.read} dari ${r.total})` : "Dibaca") : r.total > 1 && r.read > 0 ? `Terkirim · dibaca ${r.read} dari ${r.total}` : "Terkirim";
  return (
    <span role="img" aria-label={label} title={label} data-testid="receipt" data-state={read ? "read" : "sent"} className="inline-flex">
      <CheckCheck className={cn("size-3.5", read ? "text-sky-600" : "text-muted")} aria-hidden />
    </span>
  );
}

export function ChatThread({ room, me, onBack }: { room: ChatRoomDto; me: Me; onBack: () => void }) {
  const toast = useToast();
  const { refresh } = useChat();
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [outbox, setOutbox] = useState<Pending[]>([]);
  const [text, setText] = useState("");
  const [refs, setRefs] = useState<ChatRefCardDto[]>([]);
  const [replyTo, setReplyTo] = useState<ChatMessageDto | null>(null);
  const [editing, setEditing] = useState<ChatMessageDto | null>(null);
  const [mentionMap, setMentionMap] = useState<Record<string, string>>({});
  const [suggest, setSuggest] = useState<ChatDirectoryEntry[]>([]);
  const [refOptions, setRefOptions] = useState<ChatRefCardDto[] | null>(null);
  const [refOpen, setRefOpen] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "report" | "moderate" | "delete"; msg: ChatMessageDto } | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [lightbox, setLightbox] = useState<{ img: ChatImageDto; by: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previews = useMemo(() => files.map((f) => (isImageFile(f) ? URL.createObjectURL(f) : "")), [files]);
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews]);
  const scroller = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const messagesRef = useRef<ChatMessageDto[]>([]);
  const seen = useRef({ lastSeq: 0, rev: -1 });
  const markedSeq = useRef(0);
  const dividerSeq = useRef<number | null>(null);
  messagesRef.current = messages;

  const maxSeq = (ms: ChatMessageDto[]) => ms.reduce((m, x) => Math.max(m, x.seq), 0);
  const base = `/api/chat/rooms/${room.id}/messages`;

  // Ganti ruang → muat pesan terbaru.
  useEffect(() => {
    let off = false;
    setMessages([]); setLoaded(false); setHasMore(false); setOutbox([]); setText(""); setRefs([]); setReplyTo(null); setEditing(null); setMentionMap({});
    markedSeq.current = 0; seen.current = { lastSeq: 0, rev: -1 }; stick.current = true;
    dividerSeq.current = room.unread > 0 ? room.lastSeq - room.unread + 1 : null;
    void api<Page>(base).then((p) => { if (off) return; setMessages(p.items); setHasMore(p.hasMore); setLoaded(true); seen.current = { lastSeq: p.lastSeq, rev: room.rev }; })
      .catch((e) => { if (!off) { toast.error(errorMessage(e)); setLoaded(true); } });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id]);

  // Bel berbunyi (nomor urut/revisi berubah) → ambil delta; sunting/hapus → segarkan halaman terbaru.
  useEffect(() => {
    if (!loaded) return;
    let off = false;
    void (async () => {
      let known = maxSeq(messagesRef.current);
      let guard = 0;
      while (!off && room.lastSeq > known && guard++ < 10) {
        const p = await api<Page>(`${base}?afterSeq=${known}`);
        if (off) return;
        setMessages((cur) => merge(cur, p.items));
        known = Math.max(known, maxSeq(p.items));
        if (!p.hasMore || !p.items.length) break;
      }
      // Revisi naik lebih banyak daripada pesan baru (tiap pesan menaikkan rev 1×) = ada perubahan lain: sunting/hapus/moderasi atau pembacaan (centang biru) → segarkan halaman terbaru.
      if (!off && room.rev - seen.current.rev > room.lastSeq - seen.current.lastSeq) {
        const p = await api<Page>(base);
        if (!off) setMessages((cur) => merge(cur, p.items));
      }
      seen.current = { lastSeq: room.lastSeq, rev: room.rev };
    })().catch(() => undefined);
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.lastSeq, room.rev, loaded]);

  // Tab kembali terlihat/fokus: pesan yang masuk saat tab tersembunyi kini terlihat → jalankan ulang penandaan dibaca (tanpa ini centang pengirim tetap abu-abu).
  const [vis, setVis] = useState(0);
  useEffect(() => {
    const on = () => { if (document.visibilityState === "visible") setVis((v) => v + 1); };
    document.addEventListener("visibilitychange", on);
    window.addEventListener("focus", on);
    return () => { document.removeEventListener("visibilitychange", on); window.removeEventListener("focus", on); };
  }, []);

  // Tandai dibaca saat pesan terlihat (tab aktif), lalu segarkan lencana.
  useEffect(() => {
    if (!loaded || room.auditView) return;
    const top = maxSeq(messages);
    if (top === 0 || top <= markedSeq.current || document.visibilityState !== "visible") return;
    const t = setTimeout(() => {
      markedSeq.current = top;
      void api<{ bumped?: boolean; rev?: number | null }>(`/api/chat/rooms/${room.id}/read`, { body: { seq: top } })
        // Bel akibat pembacaan SAYA sendiri tidak perlu mengambil ulang halaman pesan — hanya bila itu satu-satunya kenaikan sejak yang terakhir dilihat (bila ada perubahan lain, tetap ambil ulang).
        .then((r) => { if (r?.bumped && r.rev === seen.current.rev + 1) seen.current.rev = r.rev; refresh(); })
        .catch(() => undefined);
    }, 400);
    return () => clearTimeout(t);
  }, [messages, loaded, room.id, room.auditView, refresh, vis]);

  // Gulir ke bawah bila pembaca berada di dasar atau pesan baru milik sendiri.
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, outbox, loaded]);

  const onScroll = () => { const el = scroller.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };

  async function loadOlder() {
    const first = messagesRef.current[0]; const el = scroller.current;
    if (!first || !el) return;
    const before = el.scrollHeight;
    try {
      const p = await api<Page>(`${base}?beforeSeq=${first.seq}`);
      setMessages((cur) => merge(cur, p.items)); setHasMore(p.hasMore);
      requestAnimationFrame(() => { if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight - before; });
    } catch (e) { toast.error(errorMessage(e)); }
  }

  // Sebutan: "@kata" sebelum kursor → saran dari direktori; "@all" (seluruh anggota) bila pengirim boleh memakainya (lihat assertCanMentionAll di server).
  const [mentionQ, setMentionQ] = useState<string | null>(null);
  const canMentionAll = !editing && (room.kind === "SUBJECT" || (room.kind === "CHANNEL" && (me.canModerate || room.canManage)));
  const showAll = canMentionAll && mentionQ !== null && ("all".startsWith(mentionQ.toLowerCase()) || "semua".startsWith(mentionQ.toLowerCase()));
  useEffect(() => {
    const m = /(^|\s)@([^\s@[\]]{0,30})$/.exec(text.slice(0, textRef.current?.selectionStart ?? text.length));
    setMentionQ(m ? (m[2] ?? "") : null);
    if (!m) { setSuggest([]); return; }
    let off = false;
    const t = setTimeout(() => { void api<ChatDirectoryEntry[]>(`/api/chat/directory?q=${encodeURIComponent(m[2] ?? "")}`).then((r) => { if (!off) setSuggest(r.slice(0, 6)); }).catch(() => undefined); }, 150);
    return () => { off = true; clearTimeout(t); };
  }, [text]);

  function pickAll() {
    const pos = textRef.current?.selectionStart ?? text.length;
    const head = text.slice(0, pos).replace(/@([^\s@[\]]{0,30})$/, "@all ");
    setText(head + text.slice(pos)); setSuggest([]); setMentionQ(null);
    requestAnimationFrame(() => textRef.current?.focus());
  }

  function pickMention(p: ChatDirectoryEntry) {
    const pos = textRef.current?.selectionStart ?? text.length;
    const head = text.slice(0, pos).replace(/@([^\s@[\]]{0,30})$/, `@${p.name} `);
    setText(head + text.slice(pos)); setMentionMap((m) => ({ ...m, [p.name]: p.userId })); setSuggest([]);
    requestAnimationFrame(() => textRef.current?.focus());
  }

  /** "@Nama" yang dipilih dari saran → token `@[Nama](uuid)` yang dipahami server. */
  const withTokens = useCallback((s: string) => Object.keys(mentionMap).sort((a, b) => b.length - a.length).reduce((acc, name) => acc.split(`@${name}`).join(`@[${name}](${mentionMap[name]})`), s), [mentionMap]);

  /** Tambah lampiran dari tombol, tempel (Ctrl+V), atau seret-lepas. Gambar JPG/PNG/WebP (≤ batas ukuran gambar) atau berkas PDF/Word/Excel/PowerPoint/CSV/TXT (≤ 5 MB); ≤ 4 per pesan. Server memeriksa ulang isinya. */
  function addFiles(list: FileList | File[] | null | undefined) {
    const cfg = me.images;
    if (!cfg?.enabled || !list || editing) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      const img = isImageFile(f);
      if (!img && !FILE_EXTS.includes(fileExt(f.name))) { toast.error(`“${f.name}” tidak didukung. Gunakan gambar JPG/PNG/WebP, atau berkas PDF, Word, Excel, PowerPoint, CSV, TXT.`); continue; }
      if (img && f.size > cfg.maxMb * 1024 * 1024) { toast.error(`“${f.name}” lebih dari ${cfg.maxMb} MB.`); continue; }
      if (!img && f.size > FILE_MAX) { toast.error(`“${f.name}” lebih dari 5 MB.`); continue; }
      if (next.length >= CHAT_LIMITS.maxImagesPerMessage) { toast.error(`Maksimal ${CHAT_LIMITS.maxImagesPerMessage} lampiran per pesan.`); break; }
      next.push(f);
    }
    setFiles(next);
  }

  async function send() {
    const body = text.trim();
    if ((!body && files.length === 0) || !room.canPost) return;
    if (editing) {
      if (!body) return;
      setBusy(true);
      try { const u = await api<ChatMessageDto>(`/api/chat/messages/${editing.id}`, { method: "PATCH", body: { body: withTokens(body) } }); setMessages((cur) => merge(cur, [u])); setEditing(null); setText(""); void refresh(); }
      catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
      return;
    }
    const clientMsgId = crypto.randomUUID();
    const p: Pending = { clientMsgId, body, files, refs, replyToId: replyTo?.id ?? null, status: "sending" };
    stick.current = true;
    setOutbox((o) => [...o, p]); setText(""); setRefs([]); setReplyTo(null); setFiles([]);
    await deliver(p, withTokens(body));
  }

  async function deliver(p: Pending, wire: string) {
    try {
      const payload = { body: wire, clientMsgId: p.clientMsgId, ...(p.replyToId ? { replyToId: p.replyToId } : {}), ...(p.refs.length ? { refs: p.refs.map((r) => ({ type: r.type, id: r.id })) } : {}) };
      const dto = p.files.length
        ? await api<ChatMessageDto>(base, { form: (() => { const f = new FormData(); f.set("payload", JSON.stringify(payload)); p.files.forEach((x) => f.append(isImageFile(x) ? "image" : "file", x, x.name)); return f; })() })
        : await api<ChatMessageDto>(base, { body: payload });
      setMessages((cur) => merge(cur, [dto])); setOutbox((o) => o.filter((x) => x.clientMsgId !== p.clientMsgId)); void refresh();
    } catch (e) { setOutbox((o) => o.map((x) => (x.clientMsgId === p.clientMsgId ? { ...x, status: "failed", error: errorMessage(e) } : x))); }
  }
  const retry = (p: Pending) => { setOutbox((o) => o.map((x) => (x.clientMsgId === p.clientMsgId ? { ...x, status: "sending", error: undefined } : x))); void deliver(p, withTokens(p.body)); };

  function startEdit(m: ChatMessageDto) {
    const map: Record<string, string> = {};
    const plain = (m.body ?? "").replace(/@\[([^\]\n]{1,80})\]\(([0-9a-fA-F-]{36})\)/g, (_x, name: string, id: string) => { map[name] = id; return `@${name}`; });
    setEditing(m); setReplyTo(null); setText(plain); setMentionMap(map); requestAnimationFrame(() => textRef.current?.focus());
  }

  async function confirmDialog() {
    if (!dialog) return;
    setBusy(true);
    try {
      if (dialog.kind === "delete") await api(`/api/chat/messages/${dialog.msg.id}`, { method: "DELETE" });
      if (dialog.kind === "report") { await api(`/api/chat/messages/${dialog.msg.id}/report`, { body: { reason } }); toast.success("Laporan dikirim ke HR dan Direktur."); }
      if (dialog.kind === "moderate") { await api(`/api/chat/messages/${dialog.msg.id}/moderate`, { body: { reason } }); toast.success("Pesan disembunyikan."); }
      setDialog(null); setReason(""); const p = await api<Page>(base); setMessages((cur) => merge(cur, p.items)); void refresh();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  }

  async function setPrefs(body: { notifyMode?: "ALL" | "MENTIONS" | "NONE"; mutedUntil?: string | null }) {
    try { await api(`/api/chat/rooms/${room.id}/prefs`, { method: "PATCH", body }); await refresh(); toast.success("Preferensi notifikasi disimpan."); } catch (e) { toast.error(errorMessage(e)); }
  }
  const muteFor = (h: number) => setPrefs({ mutedUntil: new Date(Date.now() + h * 3_600_000).toISOString() });
  async function archiveChannel() {
    if (!window.confirm(`Arsipkan kanal #${room.title}? Kanal hilang dari daftar semua anggota dan tidak dapat ditulisi. Kanal dapat dipulihkan lewat "Kelola kanal".`)) return;
    try { await api(`/api/chat/channels/${room.id}`, { method: "PATCH", body: { archived: true } }); toast.success(`Kanal #${room.title} diarsipkan.`); await refresh(); onBack(); }
    catch (e) { toast.error(errorMessage(e)); }
  }
  async function archiveSubject() {
    if (!window.confirm(`Arsipkan utas "${room.title}"? Utas hilang dari daftar Obrolan semua peserta dan tidak dapat ditulisi. Dapat dipulihkan lewat "Kelola penugasan".`)) return;
    try { await api("/api/chat/subjects/archive", { method: "PATCH", body: { ids: [room.id], archived: true } }); toast.success("Utas penugasan diarsipkan."); await refresh(); onBack(); }
    catch (e) { toast.error(errorMessage(e)); }
  }
  const muted = !!room.mutedUntil && new Date(room.mutedUntil).getTime() > Date.now();

  async function openRefs() {
    setRefOpen((o) => !o);
    if (refOptions === null) { try { setRefOptions(await api<ChatRefCardDto[]>("/api/chat/refs")); } catch (e) { toast.error(errorMessage(e)); setRefOptions([]); } }
  }

  const rows = useMemo(() => {
    const out: { key: string; node: "day" | "divider" | "msg"; m?: ChatMessageDto; label?: string; head?: boolean }[] = [];
    let lastDay = ""; let prev: ChatMessageDto | null = null;
    for (const m of messages) {
      const d = dayKey(m.createdAt);
      if (d !== lastDay) { out.push({ key: `d-${d}`, node: "day", label: dayOf(m.createdAt) }); lastDay = d; prev = null; }
      if (dividerSeq.current !== null && m.seq === dividerSeq.current && !m.mine) out.push({ key: "divider", node: "divider" });
      const head = !prev || prev.senderId !== m.senderId || new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() > 5 * 60_000;
      out.push({ key: m.id, node: "msg", m, head }); prev = m;
    }
    return out;
  }, [messages]);

  // Japri tidak menampilkan catatan di dalam ruang (dihapus atas keputusan Direktur, 26 Nov 2026); aturan akses tetap berlaku dan dijelaskan di Panduan Pengguna.
  const note = room.auditView || room.kind === "DIRECT" ? null
    : room.kind === "CHANNEL" ? (room.restricted ? "Kanal ini hanya dapat dibaca anggotanya. Jangan menempel data pribadi peserta atau data gaji." : "Kanal ini dapat dibaca semua karyawan. Jangan menempel data pribadi peserta atau data gaji.")
    : "Utas ini hanya dapat dibaca oleh yang terlibat dalam penugasan.";

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={`Percakapan ${room.title}`}>
      <header className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <button type="button" onClick={onBack} aria-label="Kembali ke daftar" className="rounded-md p-1.5 text-ink-soft hover:bg-canvas md:hidden"><ArrowLeft className="size-5" /></button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-ink">{room.kind === "CHANNEL" ? `# ${room.title}` : room.title}</h2>
          <p className="truncate text-xs text-muted">{room.subtitle ?? (room.kind === "DIRECT" ? "Japri" : room.kind === "CHANNEL" ? "Kanal" : "Utas penugasan")}{muted && " · dibisukan"}</p>
        </div>
        {room.subject?.href && <Link href={room.subject.href} className="hidden rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-ink-soft hover:bg-canvas sm:inline-block">Buka penugasan</Link>}
        {room.kind === "CHANNEL" && room.restricted && (
          <Menu label={room.canManage ? "Kelola kanal" : "Info kanal"} items={[
            { label: room.canManage ? "Kelola anggota" : "Lihat anggota", onSelect: () => setMembersOpen(true) },
            { label: "Arsipkan kanal", danger: true, hidden: !room.canManage || room.archived, onSelect: () => void archiveChannel() },
          ]} />
        )}
        {room.kind === "SUBJECT" && me.canAudit && !room.archived && (
          <Menu label="Kelola utas" items={[{ label: "Arsipkan utas", danger: true, onSelect: () => void archiveSubject() }]} />
        )}
        {!room.auditView && (
          <Menu label="Pengaturan notifikasi" items={[
            { label: "Bisukan 1 jam", onSelect: () => void muteFor(1) }, { label: "Bisukan 8 jam", onSelect: () => void muteFor(8) }, { label: "Bisukan 24 jam", onSelect: () => void muteFor(24) },
            { label: "Aktifkan kembali", hidden: !muted, onSelect: () => void setPrefs({ mutedUntil: null }) }, "sep",
            { label: "Notifikasi: semua pesan", onSelect: () => void setPrefs({ notifyMode: "ALL" }) },
            { label: "Notifikasi: hanya bila disebut", onSelect: () => void setPrefs({ notifyMode: "MENTIONS" }) },
            { label: "Notifikasi: mati", onSelect: () => void setPrefs({ notifyMode: "NONE" }) },
          ]} />
        )}
      </header>
      {room.auditView && <div className="px-3 pt-2"><Notice tone="warn">{room.kind === "CHANNEL" ? "Anda membuka kanal terbatas ini sebagai Direktur untuk pemeriksaan; Anda bukan anggotanya." : "Anda membuka japri karyawan sebagai Direktur untuk pemeriksaan."} Tampilan ini baca-saja dan pembukaannya tercatat di Audit Log.</Notice></div>}
      {room.archived && <div className="px-3 pt-2"><Notice>Ruang ini diarsipkan: dapat dibaca tetapi tidak dapat ditulisi.</Notice></div>}

      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto px-3 py-3" data-menu-boundary role="log" aria-live="polite" aria-label="Pesan">
        {note && <p className="mb-3 rounded-md bg-canvas px-3 py-2 text-xs text-muted">{note}</p>}
        {hasMore && <div className="mb-2 text-center"><Button size="sm" onClick={() => void loadOlder()}>Muat pesan lebih lama</Button></div>}
        {!loaded ? <p className="py-8 text-center text-sm text-muted">Memuat percakapan…</p> : messages.length === 0 && outbox.length === 0 ? <p className="py-8 text-center text-sm text-muted">Belum ada pesan. Mulai percakapan di bawah.</p> : null}
        {rows.map((r) => {
          if (r.node === "day") return <div key={r.key} className="my-3 flex items-center gap-3 text-xs text-muted"><hr className="flex-1 border-line" /><span>{r.label}</span><hr className="flex-1 border-line" /></div>;
          if (r.node === "divider") return <div key={r.key} className="my-2 flex items-center gap-3 text-xs font-medium text-brand-700"><hr className="flex-1 border-brand-200" /><span>Belum dibaca</span><hr className="flex-1 border-brand-200" /></div>;
          const m = r.m!;
          const canEdit = canEditMessage({ senderId: m.senderId, createdAt: new Date(m.createdAt), deletedAt: m.deleted ? new Date() : null, purgedAt: m.purged ? new Date() : null, kind: m.kind }, me.userId);
          const mine = m.mine;
          // Gaya WhatsApp: pesan sendiri di kanan (gelembung berwarna), pesan orang lain di kiri (dengan foto & nama). Nama pengirim hanya perlu di kanal/utas atau saat Direktur memeriksa japri (tidak ada "saya").
          const showName = r.head && !mine && (room.kind !== "DIRECT" || room.auditView);
          const actions = !m.deleted && !m.purged && !room.auditView && (
            <div className="shrink-0 self-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
              <Menu compact align={mine ? "left" : "right"} label={`Aksi pesan dari ${m.senderName}`} items={[
                { label: "Balas", hidden: !room.canPost, onSelect: () => { setReplyTo(m); setEditing(null); textRef.current?.focus(); } },
                { label: "Sunting", hidden: !canEdit || !room.canPost, onSelect: () => startEdit(m) },
                { label: "Hapus", hidden: !m.mine, danger: true, onSelect: () => setDialog({ kind: "delete", msg: m }) },
                { label: "Laporkan", hidden: m.mine || room.kind === "DIRECT", onSelect: () => { setReason(""); setDialog({ kind: "report", msg: m }); } },
                { label: "Sembunyikan (moderator)", hidden: !(me.canModerate && room.kind === "CHANNEL"), danger: true, onSelect: () => { setReason(""); setDialog({ kind: "moderate", msg: m }); } },
              ]} />
            </div>
          );
          // Foto di tepi luar: kiri untuk pesan orang lain, kanan untuk pesan sendiri (simetris); hanya pada pesan pertama kelompok, selebihnya ruang kosong selebar foto.
          const avatar = <div className="w-8 shrink-0 self-start">{r.head && <Avatar name={m.senderName} photoUrl={m.senderPhotoUrl} size="sm" />}</div>;
          return (
            <article key={r.key} id={`m-${m.seq}`} data-mine={mine ? "true" : "false"} className={cn("group flex gap-2", mine && "justify-end", r.head ? "mt-3" : "mt-1")}>
              {mine ? actions : avatar}
              <div className={cn("min-w-0 max-w-[85%] rounded-2xl px-3 py-1.5 shadow-sm sm:max-w-[75%]", mine ? "bg-brand-100" : "border border-line bg-white", r.head && (mine ? "rounded-tr-md" : "rounded-tl-md"))}>
                {showName && <p className="truncate text-xs font-semibold text-brand-700">{m.senderName}</p>}
                {m.replyTo && <p className="mb-0.5 truncate rounded border-l-2 border-brand-500 bg-black/5 px-2 py-0.5 text-xs text-muted">↪ {m.replyTo.senderName}: {m.replyTo.snippet}</p>}
                {m.deleted || m.purged ? (
                  <p className="text-sm italic text-muted">{m.purged ? "Isi pesan telah dibersihkan sesuai masa simpan." : m.hiddenByModerator ? "Pesan disembunyikan oleh moderator." : "Pesan dihapus."}</p>
                ) : (
                  <p hidden={!(m.body ?? "") && !m.edited} className={cn("whitespace-pre-wrap break-words text-sm text-ink", m.mentionedMe && "rounded bg-amber-50 px-1 ring-1 ring-amber-200")}><MessageText body={m.body ?? ""} meId={me.userId} />{m.edited && <span className="ml-1 text-xs text-muted">(diedit)</span>}</p>
                )}
                {m.images.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1.5" data-testid="chat-images">
                    {m.images.map((img) => (
                      <button key={img.id} type="button" onClick={() => setLightbox({ img, by: m.senderName })} aria-label={`Perbesar gambar dari ${m.senderName}`} className="overflow-hidden rounded-md border border-line focus:outline-none focus:ring-2 focus:ring-brand-200">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={img.url} alt={`Gambar dari ${m.senderName}`} width={img.width} height={img.height} loading="lazy" draggable={false} className="max-h-56 w-auto max-w-full object-cover" />
                      </button>
                    ))}
                  </div>
                )}
                {m.imagesPurged && <p className="mt-1 text-xs italic text-muted">Gambar telah dibersihkan sesuai masa simpan.</p>}
                {m.files.length > 0 && (
                  <ul className="mt-1 space-y-1" data-testid="chat-files">
                    {m.files.map((f: ChatFileDto) => (
                      <li key={f.id}>
                        <a href={f.url} download={f.name} aria-label={`Unduh ${f.name}`} className="inline-flex max-w-full items-center gap-2 rounded-md border border-line bg-white px-2.5 py-1.5 text-sm hover:bg-canvas focus:outline-none focus:ring-2 focus:ring-brand-200">
                          <FileText className="size-4 shrink-0 text-brand-700" />
                          <span className="min-w-0 truncate font-medium text-ink">{f.name}</span>
                          <span className="shrink-0 text-xs text-muted">{humanSize(f.size)}</span>
                          <Download className="size-3.5 shrink-0 text-muted" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                {m.filesPurged && <p className="mt-1 text-xs italic text-muted">Berkas telah dibersihkan sesuai masa simpan.</p>}
                {m.refs.length > 0 && <div className="mt-1 flex flex-wrap gap-1.5">{m.refs.map((c) => <RefCard key={`${c.type}${c.id}`} r={c} small />)}</div>}
                <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] leading-none text-muted"><span className="sr-only">{mine ? "Anda, " : `${m.senderName}, `}</span>{timeOf(m.createdAt)}{m.receipt && <Ticks r={m.receipt} />}</p>
              </div>
              {mine ? avatar : actions}
            </article>
          );
        })}
        {outbox.map((p) => (
          <article key={p.clientMsgId} data-mine="true" className="mt-3 flex justify-end gap-2 opacity-80">
            <div className="min-w-0 max-w-[85%] rounded-2xl rounded-tr-md bg-brand-100 px-3 py-1.5 shadow-sm sm:max-w-[75%]">
              {p.body && <p className="whitespace-pre-wrap break-words text-sm text-ink">{p.body}</p>}
              {p.files.length > 0 && <p className="text-xs text-muted">📷 {p.files.length} gambar</p>}
              {p.refs.length > 0 && <div className="mt-1 flex flex-wrap gap-1.5">{p.refs.map((c) => <RefCard key={c.id} r={c} small />)}</div>}
              {p.status === "sending" ? <p className="mt-0.5 text-right text-xs text-muted">Mengirim…</p> : <p className="mt-0.5 text-xs text-brand-700" role="alert">Gagal terkirim: {p.error} <button type="button" className="font-medium underline" onClick={() => retry(p)}>Coba lagi</button></p>}
            </div>
            <div className="w-8 shrink-0 self-start"><Avatar name={me.name} photoUrl={me.photoUrl} size="sm" /></div>
          </article>
        ))}
      </div>

      {room.canPost && !room.auditView ? (
        <footer className="border-t border-line p-3" onDragOver={(e) => { if (me.images?.enabled && e.dataTransfer.types.includes("Files")) e.preventDefault(); }} onDrop={(e) => { if (me.images?.enabled && e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } }}>
          {(replyTo || editing) && (
            <div className="mb-2 flex items-center gap-2 rounded-md bg-canvas px-3 py-1.5 text-xs text-ink-soft">
              <span className="min-w-0 flex-1 truncate">{editing ? "Menyunting pesan" : `Membalas ${replyTo!.senderName}: ${(replyTo!.body ?? "").slice(0, 80)}`}</span>
              <button type="button" aria-label="Batalkan" onClick={() => { setReplyTo(null); setEditing(null); if (editing) setText(""); }}><X className="size-4" /></button>
            </div>
          )}
          {refs.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5">{refs.map((r) => <span key={r.id} className="inline-flex items-center gap-1"><RefCard r={r} small /><button type="button" aria-label="Lepas rujukan" onClick={() => setRefs((c) => c.filter((x) => x.id !== r.id))}><X className="size-3.5 text-muted" /></button></span>)}</div>}
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2" data-testid="chat-image-previews">
              {files.map((f, i) => (
                <span key={`${f.name}${i}`} className="relative inline-block">
                  {isImageFile(f) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previews[i]} alt={`Pratinjau ${f.name}`} className="size-16 rounded-md border border-line object-cover" />
                  ) : (
                    <span className="flex h-16 w-40 flex-col justify-center rounded-md border border-line bg-canvas px-2 text-xs" data-testid="chat-file-chip"><FileText className="mb-0.5 size-4 text-brand-700" /><span className="truncate font-medium text-ink">{f.name}</span><span className="text-muted">{humanSize(f.size)}</span></span>
                  )}
                  <button type="button" aria-label={`Lepas lampiran ${f.name}`} onClick={() => setFiles((c) => c.filter((_, j) => j !== i))} className="absolute -right-1.5 -top-1.5 rounded-full bg-ink p-0.5 text-white"><X className="size-3" /></button>
                </span>
              ))}
            </div>
          )}
          <div className="relative flex items-end gap-2">
            {(suggest.length > 0 || showAll) && (
              <ul role="listbox" aria-label="Sebut karyawan" className="absolute bottom-full left-0 z-20 mb-1 max-h-56 w-72 overflow-auto rounded-md border border-line bg-white py-1 shadow-lg">
                {showAll && <li role="option" aria-selected="false"><button type="button" data-testid="mention-all-option" className="block w-full px-3 py-1.5 text-left text-sm hover:bg-canvas" onMouseDown={(e) => { e.preventDefault(); pickAll(); }}>@all<span className="block text-xs text-muted">Semua anggota {room.kind === "CHANNEL" ? "kanal ini" : "utas ini"}{room.memberCount ? ` (${room.memberCount})` : ""} — mereka diberi tanda &ldquo;disebut&rdquo;</span></button></li>}
                {suggest.map((s) => <li key={s.userId} role="option" aria-selected="false"><button type="button" className="block w-full px-3 py-1.5 text-left text-sm hover:bg-canvas" onMouseDown={(e) => { e.preventDefault(); pickMention(s); }}>{s.name}<span className="block text-xs text-muted">{[s.position, s.division].filter(Boolean).join(" · ")}</span></button></li>)}
              </ul>
            )}
            {refOpen && (
              <div role="menu" aria-label="Sisipkan penugasan" className="absolute bottom-full left-0 z-20 mb-1 max-h-64 w-80 overflow-auto rounded-md border border-line bg-white py-1 shadow-lg">
                {refOptions === null ? <p className="px-3 py-2 text-sm text-muted">Memuat…</p> : refOptions.length === 0 ? <p className="px-3 py-2 text-sm text-muted">Tidak ada penugasan aktif milik Anda.</p> : refOptions.map((o) => (
                  <button key={`${o.type}${o.id}`} type="button" role="menuitem" disabled={refs.length >= CHAT_LIMITS.maxRefs || refs.some((r) => r.id === o.id)} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-canvas disabled:opacity-50"
                    onClick={() => { setRefs((c) => [...c, o]); setRefOpen(false); }}>{o.title}<span className="block text-xs text-muted">{o.subtitle}</span></button>
                ))}
              </div>
            )}
            <Button size="sm" aria-label="Sisipkan penugasan" aria-expanded={refOpen} onClick={() => void openRefs()} disabled={!!editing}><Paperclip className="size-4" /><span className="max-sm:hidden">Penugasan</span></Button>
            {me.images?.enabled && (
              <>
                <Button size="sm" aria-label="Lampirkan gambar atau berkas" onClick={() => fileInput.current?.click()} disabled={!!editing || files.length >= CHAT_LIMITS.maxImagesPerMessage}><ImagePlus className="size-4" /><span className="max-sm:hidden">Gambar/berkas</span></Button>
                <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,.pdf,.docx,.xlsx,.pptx,.csv,.txt" multiple className="sr-only" data-testid="chat-image-input" aria-label="Pilih gambar atau berkas" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
              </>
            )}
            <textarea
              ref={textRef} value={text} rows={1} maxLength={CHAT_LIMITS.maxBody} placeholder={editing ? "Sunting pesan…" : "Tulis pesan… (Enter kirim, Shift+Enter baris baru, @ untuk menyebut)"} aria-label="Tulis pesan"
              onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`; }}
              onPaste={(e) => { const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/")); if (imgs.length && me.images?.enabled) { e.preventDefault(); addFiles(imgs); } }}
              onKeyDown={(e) => {
                if (e.key === "Escape") { setSuggest([]); setMentionQ(null); setRefOpen(false); if (editing) { setEditing(null); setText(""); } }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
              }}
              className="max-h-40 min-h-10 flex-1 resize-none rounded-md border border-line bg-white px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
            <Button variant="primary" onClick={() => void send()} loading={busy} disabled={!text.trim() && (files.length === 0 || !!editing)} aria-label={editing ? "Simpan sunting" : "Kirim pesan"}><Send className="size-4" /><span className="max-sm:hidden">{editing ? "Simpan" : "Kirim"}</span></Button>
          </div>
        </footer>
      ) : (
        <footer className="border-t border-line px-3 py-3 text-center text-sm text-muted">{room.auditView ? "Baca-saja (pemeriksaan Direktur)." : room.archived ? "Ruang ini diarsipkan." : "Anda tidak dapat menulis di ruang ini."}</footer>
      )}

      <ConfirmDialog open={dialog?.kind === "delete"} onClose={() => setDialog(null)} onConfirm={() => void confirmDialog()} title="Hapus pesan ini?" description="Pesan akan disembunyikan dari semua peserta." confirmLabel="Hapus" tone="danger" loading={busy} />
      <Dialog open={dialog?.kind === "report" || dialog?.kind === "moderate"} onClose={() => !busy && setDialog(null)} size="sm" title={dialog?.kind === "moderate" ? "Sembunyikan pesan" : "Laporkan pesan"}
        description={dialog?.kind === "moderate" ? "Pesan disembunyikan dari semua pembaca. Pelaku dan alasan tercatat di Audit Log." : "HR dan Direktur akan menerima laporan ini."}
        footer={<><Button onClick={() => setDialog(null)} disabled={busy}>Batal</Button><Button variant="primary" loading={busy} disabled={dialog?.kind === "moderate" && reason.trim().length < 3} onClick={() => void confirmDialog()}>{dialog?.kind === "moderate" ? "Sembunyikan" : "Kirim laporan"}</Button></>}>
        <TextAreaField label={dialog?.kind === "moderate" ? "Alasan (wajib)" : "Alasan (opsional)"} rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Dialog>
      <Dialog open={!!lightbox} onClose={() => setLightbox(null)} size="xl" title={lightbox ? `Gambar dari ${lightbox.by}` : ""}>
        {lightbox && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={lightbox.img.url} alt={`Gambar dari ${lightbox.by}`} data-testid="chat-lightbox-image" className="mx-auto max-h-[75vh] w-auto max-w-full rounded-md" />
        )}
      </Dialog>
      <ChannelMembersDialog channelId={membersOpen ? room.id : null} onClose={() => setMembersOpen(false)} onChanged={() => void refresh()} />
    </section>
  );
}


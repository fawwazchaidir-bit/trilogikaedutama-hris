import "server-only";
import { z } from "zod";
import { Prisma, type ChatMessage, type ChatRoom } from "@prisma/client";
import { prisma, transaction, type Tx } from "../../db";
import { Errors } from "../../errors";
import { parseInput } from "../../validate";
import type { Actor } from "../../actor";
import { writeAudit } from "../../audit";
import { blockedSeconds, recordFailure } from "../../auth/rate-limit";
import { can } from "@/lib/permissions";
import { uuid } from "@/lib/validation/common";
import { formatDateRange, formatDateShort } from "@/lib/format";
import {
  CHAT_LIMITS, CHAT_SUBJECT_TYPES, type ChatMessageDto, type ChatRef, type ChatRefCardDto,
} from "@/lib/chat/types";
import { canEditMessage, dedupeRefs, isUuid, normalizeBody, parseMentions, snippet } from "@/lib/chat/logic";
import { assertChatEnabled, assertUuidOr404, canManageChannel, ensureMember, loadPeople, loadRoom, resolveAccess, subjectAccess, type Db, type Who } from "./shared";
import { enqueueChatPush } from "./push";
import { subjectParticipants } from "./rooms";
import { getSettings } from "../settings";
import { assertCanSendAttachments, processChatImage, type ProcessedImage } from "./images";
import type { ChatUpload } from "@/lib/chat/types";
import { storeFile } from "../files";
import { CHAT_FILE_MAX_BYTES, displayFileName, sniffChatFile } from "@/lib/chat/file-sniff";
import { processDeliveries } from "../../notify/deliveries";
import { liveTaskWhere } from "../training/shared";

/** Pesan obrolan: kirim (idempoten, berurutan), baca delta/riwayat, tandai dibaca, sunting, hapus. Rancangan: docs/OBROLAN.md §7. */

const refSchema = z.object({ type: z.enum(CHAT_SUBJECT_TYPES, { error: "Jenis rujukan tidak valid" }), id: uuid });
export const sendSchema = z.object({
  body: z.string({ error: "Isi pesan wajib diisi" }).max(CHAT_LIMITS.maxBody * 2, `Pesan maksimal ${CHAT_LIMITS.maxBody} karakter`),
  clientMsgId: uuid,
  replyToId: uuid.optional(),
  refs: z.array(refSchema).max(CHAT_LIMITS.maxRefs, `Maksimal ${CHAT_LIMITS.maxRefs} rujukan penugasan`).optional(),
});
export const editSchema = z.object({ body: z.string({ error: "Isi pesan wajib diisi" }).max(CHAT_LIMITS.maxBody * 2, `Pesan maksimal ${CHAT_LIMITS.maxBody} karakter`) });
export const messagesQuery = z.object({
  afterSeq: z.coerce.number().int().min(0).optional(),
  beforeSeq: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(CHAT_LIMITS.pageSize).optional(),
});

function cleanBody(raw: string, allowEmpty = false): string {
  const body = normalizeBody(raw);
  if (!body && !allowEmpty) throw Errors.validation("Isi pesan wajib diisi.", { body: "Wajib diisi" });
  if (body.length > CHAT_LIMITS.maxBody) throw Errors.validation(`Pesan maksimal ${CHAT_LIMITS.maxBody} karakter.`, { body: "Terlalu panjang" });
  return body;
}

async function takeSendToken(userId: string): Promise<void> {
  const key = `chat:send:${userId}`;
  const wait = await blockedSeconds(key);
  if (wait > 0) throw Errors.rateLimited(`Terlalu banyak pesan. Tunggu ${wait} detik lagi.`);
  await recordFailure(key, { max: CHAT_LIMITS.sendPerMinute, windowMs: 60_000, blockMs: 30_000 });
}

// ─────────────────────────── Rujukan penugasan (diselesaikan per pembaca) ───────────────────────────

/** Pengirim hanya boleh merujuk penugasan yang ia sendiri berhak lihat. */
async function assertRefsVisible(db: Db, who: Who, refs: ChatRef[]): Promise<void> {
  for (const r of refs) {
    const a = await subjectAccess(db, who, r.type, r.id);
    if (!a.canView) throw Errors.validation("Rujukan penugasan tidak ditemukan atau Anda tidak berhak melihatnya.", { refs: "Tidak valid" });
  }
}

const dateId = (d: Date) => d.toISOString().slice(0, 10);

/** Ubah rujukan menjadi kartu untuk SATU pembaca; yang tidak berhak hanya melihat penanda "tidak ada akses". */
export async function resolveRefCards(db: Db, who: Who, refs: ChatRef[]): Promise<ChatRefCardDto[]> {
  const out: ChatRefCardDto[] = [];
  for (const r of refs) {
    const hidden: ChatRefCardDto = { type: r.type, id: r.id, accessible: false, title: null, subtitle: null, href: null };
    const a = await subjectAccess(db, who, r.type, r.id);
    if (!a.canView) { out.push(hidden); continue; }
    if (r.type === "ASSIGNMENT_LETTER") {
      const l = await db.assignmentLetter.findUnique({ where: { id: r.id }, select: { number: true, destination: true, startDate: true, endDate: true, status: true } });
      out.push(l ? { type: r.type, id: r.id, accessible: true, title: `Surat Tugas ${l.number}`, subtitle: `${l.destination} · ${formatDateRange(dateId(l.startDate), dateId(l.endDate))}${l.status === "CANCELLED" ? " · dibatalkan" : ""}`, href: "/persuratan/surat-tugas" } : hidden);
    } else if (r.type === "TRAINING_PROJECT") {
      const p = await db.trainingProject.findUnique({ where: { id: r.id }, select: { id: true, code: true, name: true } });
      out.push(p ? { type: r.type, id: r.id, accessible: true, title: `${p.code} · ${p.name}`, subtitle: "Proyek Training", href: `/training/proyek/${p.id}` } : hidden);
    } else {
      const t = await db.trainingTask.findUnique({ where: { id: r.id }, select: { title: true, dueDate: true, project: { select: { id: true, code: true } } } });
      out.push(t ? { type: r.type, id: r.id, accessible: true, title: t.title, subtitle: `Tugas · ${t.project.code}${t.dueDate ? ` · tenggat ${formatDateShort(dateId(t.dueDate))}` : ""}`, href: `/training/proyek/${t.project.id}` } : hidden);
    }
  }
  return out;
}

/** Penugasan milik pelaku sendiri yang dapat disisipkan sebagai kartu (Surat Tugas yang menugaskannya + tugas Training miliknya). */
export async function listRefOptions(actor: Actor): Promise<ChatRefCardDto[]> {
  assertChatEnabled();
  const out: ChatRefCardDto[] = [];
  if (actor.employeeId) {
    const letters = await prisma.assignmentLetter.findMany({ where: { status: "ISSUED", assignees: { some: { employeeId: actor.employeeId } } }, orderBy: { startDate: "desc" }, take: 20, select: { id: true } });
    out.push(...(await resolveRefCards(prisma, actor, letters.map((l) => ({ type: "ASSIGNMENT_LETTER" as const, id: l.id })))));
    const tasks = await prisma.trainingTask.findMany({ where: { assigneeId: actor.employeeId, status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] }, ...liveTaskWhere }, orderBy: { updatedAt: "desc" }, take: 20, select: { id: true } }).catch(() => []);
    out.push(...(await resolveRefCards(prisma, actor, tasks.map((t) => ({ type: "TRAINING_TASK" as const, id: t.id })))));
  }
  return out.filter((c) => c.accessible);
}

// ─────────────────────────── DTO ───────────────────────────

/**
 * Penanda baca (lastReadSeq) calon pembaca pesan sendiri di sebuah ruang: anggota LAIN yang akunnya aktif.
 * Utas penugasan: baris anggota bukan sumber izin (tidak dihapus saat akses dicabut, dan peserta baru belum punya baris sebelum membuka ruang) →
 * audiens = peserta saat ini + pemilik baris yang MASIH berhak membaca (dihitung ulang); yang belum punya baris dianggap belum membaca (-1).
 */
async function receiptPointers(db: Db, actor: Actor, roomId: string): Promise<number[]> {
  const found = await db.$queryRaw<{ userId: string; lastReadSeq: bigint }[]>`
    SELECT m."userId", m."lastReadSeq" FROM chat_members m JOIN users u ON u.id = m."userId"
    WHERE m."roomId" = ${roomId}::uuid AND m."userId" <> ${actor.userId}::uuid AND u."isActive"`;
  const room = await db.chatRoom.findUnique({ where: { id: roomId } });
  if (!room || room.kind !== "SUBJECT") return found.map((f) => Number(f.lastReadSeq));
  const rowOf = new Map(found.map((f) => [f.userId, Number(f.lastReadSeq)]));
  const participants = room.subjectType && room.subjectId ? await subjectParticipants(db, room.subjectType, room.subjectId) : [];
  const ids = [...new Set([...rowOf.keys(), ...participants])].filter((id) => id !== actor.userId);
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, role: true, employee: { select: { id: true } } } }) : [];
  const out: number[] = [];
  for (const u of users) {
    if (!(await resolveAccess(db, { userId: u.id, role: u.role, employeeId: u.employee?.id ?? null }, room)).canRead) continue;
    out.push(rowOf.get(u.id) ?? -1);
  }
  return out;
}

async function toDtos(db: Db, actor: Actor, rows: ChatMessage[]): Promise<ChatMessageDto[]> {
  if (!rows.length) return [];
  const replyIds = [...new Set(rows.map((r) => r.replyToId).filter((x): x is string => !!x))];
  const replies = replyIds.length ? await db.chatMessage.findMany({ where: { id: { in: replyIds } }, select: { id: true, senderId: true, body: true, deletedAt: true, purgedAt: true } }) : [];
  const people = await loadPeople(db, [...rows.map((r) => r.senderId), ...replies.map((r) => r.senderId)]);
  const mine = await db.chatMention.findMany({ where: { userId: actor.userId, messageId: { in: rows.map((r) => r.id) } }, select: { messageId: true } });
  const mentioned = new Set(mine.map((m) => m.messageId));
  const replyBy = new Map(replies.map((r) => [r.id, r]));
  const atts = await db.chatAttachment.findMany({ where: { messageId: { in: rows.map((r) => r.id) } }, orderBy: { position: "asc" }, select: { id: true, messageId: true, fileId: true, kind: true, width: true, height: true, fileName: true, mimeType: true, size: true } });
  // Tanda terkirim/dibaca untuk pesan sendiri: penanda baca anggota LAIN yang aktif (satu kueri per panggilan; semua pesan berasal dari satu ruang).
  const ownIntact = rows.filter((r) => r.senderId === actor.userId && !r.deletedAt && !r.purgedAt && r.kind === "TEXT");
  let pointers: number[] = [];
  // Sakelar global Direktur: mati → hanya "terkirim" (receipt {0,0}); tidak ada info pembaca yang keluar dari server.
  if (ownIntact.length && (await getSettings()).chatReadReceiptsEnabled) pointers = await receiptPointers(db, actor, rows[0]!.roomId);
  const out: ChatMessageDto[] = [];
  for (const r of rows) {
    const deleted = !!r.deletedAt;
    const purged = !!r.purgedAt;
    const reply = r.replyToId ? replyBy.get(r.replyToId) : undefined;
    const refs = !deleted && !purged && Array.isArray(r.refs) ? await resolveRefCards(db, actor, r.refs as unknown as ChatRef[]) : [];
    out.push({
      id: r.id, seq: Number(r.seq), senderId: r.senderId, senderName: people.get(r.senderId)?.name ?? "—", senderPhotoUrl: people.get(r.senderId)?.photoUrl ?? null, kind: r.kind,
      body: deleted || purged ? null : r.body, deleted, purged, hiddenByModerator: deleted && !!r.deletedById && r.deletedById !== r.senderId,
      mine: r.senderId === actor.userId, edited: !!r.editedAt, createdAt: r.createdAt.toISOString(),
      receipt: r.senderId === actor.userId && !deleted && !purged && r.kind === "TEXT" ? { read: pointers.filter((p) => p >= Number(r.seq)).length, total: pointers.length } : null,
      replyTo: reply ? { id: reply.id, senderName: people.get(reply.senderId)?.name ?? "—", snippet: reply.deletedAt ? "Pesan dihapus" : reply.body ? snippet(reply.body, 60) : "—" } : null,
      refs, mentionedMe: mentioned.has(r.id),
      images: deleted || purged ? [] : atts.filter((a) => a.messageId === r.id && a.kind === "IMAGE" && a.fileId && a.width && a.height).map((a) => ({ id: a.id, url: `/api/files/${a.fileId}`, width: a.width!, height: a.height! })),
      imagesPurged: !deleted && atts.some((a) => a.messageId === r.id && a.kind === "IMAGE" && !a.fileId),
      files: deleted || purged ? [] : atts.filter((a) => a.messageId === r.id && a.kind === "FILE" && a.fileId).map((a) => ({ id: a.id, url: `/api/files/${a.fileId}`, name: a.fileName ?? "berkas", mimeType: a.mimeType ?? "application/octet-stream", size: a.size })),
      filesPurged: !deleted && atts.some((a) => a.messageId === r.id && a.kind === "FILE" && !a.fileId),
    });
  }
  return out;
}

/** Direktur membuka japri orang lain ATAU kanal terbatas yang bukan miliknya: dicatat di Audit Log (tanpa isi pesan), paling banyak sekali per ruang per 24 jam. Tidak ada pemberitahuan ke siapa pun. */
async function auditDirectorRead(actor: Actor, room: ChatRoom): Promise<void> {
  const action = room.kind === "CHANNEL" ? "chat.channel_audit_read" : "chat.direct_audit_read";
  const since = new Date(Date.now() - 24 * 3_600_000);
  const recent = await prisma.auditLog.findFirst({ where: { actorId: actor.userId, action, entityId: room.id, createdAt: { gt: since } }, select: { id: true } });
  if (recent) return;
  if (room.kind === "CHANNEL") {
    await writeAudit(prisma, actor, { action, entityType: "ChatRoom", entityId: room.id, summary: `Direktur membuka kanal terbatas "${room.name}" untuk pemeriksaan (baca-saja; isi pesan tidak dicatat)` });
    return;
  }
  const members = await prisma.chatMember.findMany({ where: { roomId: room.id }, select: { userId: true } });
  const people = await loadPeople(prisma, members.map((m) => m.userId));
  await writeAudit(prisma, actor, { action: "chat.direct_audit_read", entityType: "ChatRoom", entityId: room.id, summary: `Direktur membuka japri ${members.map((m) => people.get(m.userId)?.name ?? "—").join(" ↔ ")} untuk pemeriksaan` });
}

export interface MessagePage { items: ChatMessageDto[]; hasMore: boolean; lastSeq: number }

/** Delta (`afterSeq`) atau riwayat ke belakang (`beforeSeq`); tanpa kursor = pesan terbaru. Otorisasi penuh pada setiap pemanggilan. */
export async function listMessages(actor: Actor, roomId: string, raw: unknown = {}): Promise<MessagePage> {
  const q = parseInput(messagesQuery, raw);
  const limit = q.limit ?? CHAT_LIMITS.pageSize;
  const { room, access } = await loadRoom(prisma, actor, roomId);
  if (access.auditView) await auditDirectorRead(actor, room);
  else await ensureMember(prisma, room, actor.userId);
  let rows: ChatMessage[];
  let hasMore = false;
  if (q.afterSeq !== undefined) {
    rows = await prisma.chatMessage.findMany({ where: { roomId, seq: { gt: BigInt(q.afterSeq) } }, orderBy: { seq: "asc" }, take: limit + 1 });
    if (rows.length > limit) { hasMore = true; rows = rows.slice(0, limit); }
  } else {
    rows = await prisma.chatMessage.findMany({ where: { roomId, ...(q.beforeSeq !== undefined ? { seq: { lt: BigInt(q.beforeSeq) } } : {}) }, orderBy: { seq: "desc" }, take: limit + 1 });
    if (rows.length > limit) { hasMore = true; rows = rows.slice(0, limit); }
    rows.reverse();
  }
  return { items: await toDtos(prisma, actor, rows), hasMore, lastSeq: Number(room.lastSeq) };
}

// ─────────────────────────── Kirim ───────────────────────────

/** Pengirim boleh memakai @all? Kanal: moderator (HR/Direktur) atau pengelola kanalnya (mis. Manajer pembuat kanal) — agar tidak menjadi alat spam; utas penugasan: peserta mana pun; japri: tidak berlaku. */
async function assertCanMentionAll(tx: Tx, room: ChatRoom, actor: Actor): Promise<void> {
  if (room.kind === "CHANNEL" && !can(actor.role, "chat:moderate") && !(await canManageChannel(tx, actor, room))) {
    throw Errors.forbidden("@all hanya dapat dipakai Admin/HR, Direktur, atau pengelola kanal ini.");
  }
}

/** Penerima sebutan @all = SELURUH anggota ruang selain pengirim (akun aktif; utas penugasan: yang masih berhak membaca). Japri: tidak ada. */
async function allMentionIds(tx: Tx, room: ChatRoom, sender: Actor): Promise<string[]> {
  if (room.kind === "DIRECT") return [];
  const ids = (await tx.chatMember.findMany({ where: { roomId: room.id, userId: { not: sender.userId } }, select: { userId: true } })).map((r) => r.userId);
  if (!ids.length) return [];
  if (room.kind === "CHANNEL") { const people = await loadPeople(tx, ids); return ids.filter((id) => people.get(id)?.isActive); }   // baris anggota kanal adalah sumber kebenaran
  return eligibleMentionIds(tx, room, sender, ids);
}

async function eligibleMentionIds(tx: Tx, room: ChatRoom, sender: Actor, ids: string[]): Promise<string[]> {
  const cand = ids.filter((id) => id !== sender.userId);
  if (!cand.length) return [];
  const people = [...(await loadPeople(tx, cand)).values()].filter((p) => p.isActive);
  const ok: string[] = [];
  for (const p of people) {
    if (room.kind === "CHANNEL") { if ((await resolveAccess(tx, p, room)).canRead) ok.push(p.userId); }   // "Umum": semua; kanal terbatas: hanya anggota
    else if (room.kind === "DIRECT") { if (await tx.chatMember.findUnique({ where: { roomId_userId: { roomId: room.id, userId: p.userId } }, select: { userId: true } })) ok.push(p.userId); }
    else if ((await resolveAccess(tx, p, room)).canRead) ok.push(p.userId);
  }
  return ok;
}

/** Kirim pesan. `images` = byte mentah gambar (opsional; maks. 4): diperiksa, diproses ulang jadi JPEG, dan disimpan satu transaksi dengan pesannya. Pesan boleh berisi gambar saja. */
export async function sendMessage(actor: Actor, roomId: string, raw: unknown, images: Uint8Array[] = [], files: ChatUpload[] = []): Promise<ChatMessageDto> {
  assertChatEnabled();
  const input = parseInput(sendSchema, raw);
  const body = cleanBody(input.body, images.length + files.length > 0);
  const refs = dedupeRefs((input.refs ?? []) as ChatRef[]);
  const parsed = parseMentions(body);
  if (parsed.userIds.length > CHAT_LIMITS.maxMentions) throw Errors.validation(`Maksimal ${CHAT_LIMITS.maxMentions} sebutan per pesan.`, { body: "Terlalu banyak sebutan" });
  await takeSendToken(actor.userId);
  // Gambar diproses dan berkas diperiksa SEBELUM transaksi (pengolahan tidak boleh menahan transaksi basis data).
  const processed: ProcessedImage[] = [];
  const checkedFiles: { name: string; bytes: Uint8Array }[] = [];
  if (images.length + files.length > 0) {
    const s = await assertCanSendAttachments(actor, images.length + files.length);
    for (const img of images) processed.push(await processChatImage(img, s.maxMb));
    for (const f of files) {
      const t = sniffChatFile(f.bytes, f.name);
      if (f.bytes.byteLength > CHAT_FILE_MAX_BYTES) throw Errors.validation("Ukuran berkas maksimal 5 MB.", { files: "Berkas terlalu besar" });
      if (!t) throw Errors.validation(`Jenis berkas "${displayFileName(f.name, "").replace(/\.$/, "")}" tidak diizinkan. Gunakan PDF, Word, Excel, PowerPoint (tanpa makro), CSV, atau TXT.`, { files: "Jenis berkas tidak diizinkan" });
      checkedFiles.push(f);
    }
  }

  let pushed = 0;
  const msg = await transaction(async (tx) => {
    const { room } = await loadRoom(tx, actor, roomId, "post");
    if (parsed.all) await assertCanMentionAll(tx, room, actor);
    const dup = await tx.chatMessage.findUnique({ where: { roomId_senderId_clientMsgId: { roomId, senderId: actor.userId, clientMsgId: input.clientMsgId } } });
    if (dup) return dup; // kirim ulang setelah jaringan putus → tidak ganda
    if (input.replyToId) {
      const target = await tx.chatMessage.findFirst({ where: { id: input.replyToId, roomId }, select: { id: true } });
      if (!target) throw Errors.validation("Pesan yang dibalas tidak ditemukan.", { replyToId: "Tidak valid" });
    }
    await assertRefsVisible(tx, actor, refs);
    await ensureMember(tx, room, actor.userId);
    // Nomor urut per ruang: baris ruang terkunci sampai commit → tanpa celah dan terlihat berurutan (kursor klien tidak melewatkan pesan).
    const rows = await tx.$queryRaw<{ seq: bigint }[]>`UPDATE chat_rooms SET "lastSeq" = "lastSeq" + 1, "rev" = "rev" + 1, "lastMessageAt" = now() WHERE id = ${roomId}::uuid RETURNING "lastSeq" AS seq`;
    const seq = rows[0]!.seq;
    const created = await tx.chatMessage.create({
      data: { roomId, seq, senderId: actor.userId, body, clientMsgId: input.clientMsgId, replyToId: input.replyToId ?? null, refs: refs.length ? (refs as unknown as Prisma.InputJsonValue) : Prisma.JsonNull },
    });
    for (const [i, p] of processed.entries()) {
      const f = await storeFile(actor, "CHAT_IMAGE", { name: `obrolan-${seq}-${i + 1}.jpg`, bytes: p.jpeg }, tx);
      await tx.chatAttachment.create({ data: { messageId: created.id, roomId, senderId: actor.userId, fileId: f.id, width: p.width, height: p.height, size: p.jpeg.byteLength, position: i } });
    }
    for (const [j, up] of checkedFiles.entries()) {
      const f = await storeFile(actor, "CHAT_FILE", { name: up.name, bytes: up.bytes }, tx);
      const row = await tx.storedFile.findUniqueOrThrow({ where: { id: f.id }, select: { originalName: true } });
      await tx.chatAttachment.create({ data: { messageId: created.id, roomId, senderId: actor.userId, kind: "FILE", fileId: f.id, fileName: row.originalName, mimeType: f.mimeType, size: f.size, position: processed.length + j } });
    }
    const mentionIds = [...new Set([...(await eligibleMentionIds(tx, room, actor, parsed.userIds)), ...(parsed.all ? await allMentionIds(tx, room, actor) : [])])];
    if (mentionIds.length) await tx.chatMention.createMany({ data: mentionIds.map((userId) => ({ messageId: created.id, userId, roomId, seq })), skipDuplicates: true });
    await tx.chatMember.update({ where: { roomId_userId: { roomId, userId: actor.userId } }, data: { lastReadSeq: seq, lastActiveAt: new Date() } });
    pushed = await enqueueChatPush(tx, { ...room, lastSeq: seq }, actor, created, { mentionIds, mentionAll: parsed.all });
    return created;
  });
  // Antrean push diproses segera (best-effort); pekerja pengiriman tetap menjadi jaring pengaman.
  if (pushed > 0) void processDeliveries({ limit: 25 }).catch(() => undefined);
  return (await toDtos(prisma, actor, [msg]))[0]!;
}

// ─────────────────────────── Tandai dibaca ───────────────────────────

/** `bumped`/`rev` = revisi ruang dinaikkan karena pembacaan ini dan nilai barunya (klien pembaca menyesuaikan agar tidak mengambil ulang gara-gara bel miliknya sendiri). */
export async function markRead(actor: Actor, roomId: string, raw: unknown): Promise<{ bumped: boolean; rev: number | null }> {
  const { seq } = parseInput(z.object({ seq: z.coerce.number().int().min(0) }), raw);
  const { room, access } = await loadRoom(prisma, actor, roomId);
  if (access.auditView) return { bumped: false, rev: null }; // pembukaan untuk pemeriksaan tidak punya status baca
  await ensureMember(prisma, room, actor.userId);
  const before = await prisma.chatMember.findUnique({ where: { roomId_userId: { roomId, userId: actor.userId } }, select: { lastReadSeq: true } });
  // Monoton, dan tidak melebihi nomor urut terakhir ruang.
  await prisma.$executeRaw`UPDATE chat_members SET "lastReadSeq" = GREATEST("lastReadSeq", LEAST(${BigInt(seq)}, ${room.lastSeq})), "lastActiveAt" = now() WHERE "roomId" = ${roomId}::uuid AND "userId" = ${actor.userId}::uuid`;
  // Penanda baca maju → pengirim pesan itu perlu tahu (centang biru). Ruang kecil: bangunkan lewat bel SSE (naikkan rev); kanal besar tidak (lihat CHAT_LIMITS.receiptLiveMaxMembers).
  const advanced = Math.min(seq, Number(room.lastSeq)) > Number(before?.lastReadSeq ?? 0n);
  if (advanced && (await getSettings()).chatReadReceiptsEnabled && (await prisma.chatMember.count({ where: { roomId } })) <= CHAT_LIMITS.receiptLiveMaxMembers) { return { bumped: true, rev: await bumpRev(prisma, roomId) }; }
  return { bumped: false, rev: null };
}

// ─────────────────────────── Sunting & hapus ───────────────────────────

/** Naikkan revisi ruang: bel SSE membangunkan klien walau nomor urut tidak berubah (sunting/hapus/moderasi). */
export async function bumpRev(db: Db, roomId: string): Promise<number> {
  const r = await db.$queryRaw<{ rev: bigint }[]>`UPDATE chat_rooms SET "rev" = "rev" + 1 WHERE id = ${roomId}::uuid RETURNING "rev"`;
  return Number(r[0]?.rev ?? 0);
}

async function loadOwnMessage(db: Db, actor: Actor, messageId: string): Promise<{ msg: ChatMessage; room: ChatRoom }> {
  assertChatEnabled();
  assertUuidOr404(messageId, "Pesan");
  const msg = await db.chatMessage.findUnique({ where: { id: messageId } });
  if (!msg) throw Errors.notFound("Pesan");
  const { room } = await loadRoom(db, actor, msg.roomId, "read"); // tanpa hak baca → 404
  return { msg, room };
}

export async function editMessage(actor: Actor, messageId: string, raw: unknown): Promise<ChatMessageDto> {
  const input = parseInput(editSchema, raw);
  const body = cleanBody(input.body);
  const parsed = parseMentions(body);
  if (parsed.userIds.length > CHAT_LIMITS.maxMentions) throw Errors.validation(`Maksimal ${CHAT_LIMITS.maxMentions} sebutan per pesan.`, { body: "Terlalu banyak sebutan" });
  const updated = await transaction(async (tx) => {
    const { msg, room } = await loadOwnMessage(tx, actor, messageId);
    await loadRoom(tx, actor, room.id, "post"); // masih berhak menulis
    if (msg.senderId !== actor.userId) throw Errors.forbidden("Hanya pengirim yang dapat menyunting pesan.");
    if (!canEditMessage(msg, actor.userId)) throw Errors.conflict(`Pesan hanya dapat disunting ${CHAT_LIMITS.editWindowMinutes} menit setelah dikirim dan sebelum dihapus.`);
    if (msg.body === body) throw Errors.validation("Tidak ada perubahan pada pesan.", { body: "Sama dengan sebelumnya" });
    await tx.chatMessageRevision.create({ data: { messageId, body: msg.body ?? "" } });
    const u = await tx.chatMessage.update({ where: { id: messageId }, data: { body, editedAt: new Date() } });
    if (parsed.all) await assertCanMentionAll(tx, room, actor);
    await tx.chatMention.deleteMany({ where: { messageId } });
    await bumpRev(tx, room.id);
    const ids = [...new Set([...(await eligibleMentionIds(tx, room, actor, parsed.userIds)), ...(parsed.all ? await allMentionIds(tx, room, actor) : [])])];
    if (ids.length) await tx.chatMention.createMany({ data: ids.map((userId) => ({ messageId, userId, roomId: room.id, seq: msg.seq })), skipDuplicates: true });
    return u;
  });
  return (await toDtos(prisma, actor, [updated]))[0]!;
}

/** Hapus pesan sendiri: disembunyikan dari semua pembaca; isi tetap tersimpan sampai retensi (bukti bila ada perselisihan). */
export async function deleteMessage(actor: Actor, messageId: string): Promise<void> {
  await transaction(async (tx) => {
    const { msg } = await loadOwnMessage(tx, actor, messageId);
    if (msg.senderId !== actor.userId) throw Errors.forbidden("Hanya pengirim yang dapat menghapus pesannya. Moderator memakai tindakan moderasi di kanal.");
    if (msg.deletedAt) return;
    await tx.chatMessage.update({ where: { id: messageId }, data: { deletedAt: new Date(), deletedById: actor.userId } });
    await bumpRev(tx, msg.roomId);
  });
}

export const isChatId = isUuid;

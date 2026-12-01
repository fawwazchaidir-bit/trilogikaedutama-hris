import "server-only";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma, transaction } from "../../db";
import { Errors } from "../../errors";
import { parseInput } from "../../validate";
import { assertCan, type Actor } from "../../actor";
import { writeAudit } from "../../audit";
import { optionalText, requiredText } from "@/lib/validation/common";
import { notifyUsers, reviewerUserIds } from "../notifications";
import { assertChatEnabled, assertUuidOr404, loadPeople, loadRoom } from "./shared";
import { bumpRev } from "./messages";
import { GENERAL_SLUG } from "@/lib/chat/channel-rules";

/** Moderasi kanal, laporan, dan pemeriksaan japri oleh Direktur. Rancangan: docs/OBROLAN.md §7.5–§7.6. */

// Pembuatan, daftar, anggota, dan arsip kanal: lihat ./channels (kanal terbatas).
export { createChannel, listChannelsAdmin, setChannelArchived } from "./channels";

/** Sembunyikan pesan di kanal (moderator). Isi tetap tersimpan sampai retensi; Audit Log mencatat pelaku & alasan, TANPA isi pesan. */
export async function moderateMessage(actor: Actor, messageId: string, raw: unknown): Promise<void> {
  assertChatEnabled(); assertCan(actor, "chat:moderate");
  assertUuidOr404(messageId, "Pesan");
  const input = parseInput(z.object({ reason: requiredText(3, 200, "Alasan") }), raw);
  await transaction(async (tx) => {
    const msg = await tx.chatMessage.findUnique({ where: { id: messageId }, include: { room: true } });
    if (!msg || msg.room.kind !== "CHANNEL") throw Errors.notFound("Pesan"); // japri & utas tidak dapat dimoderasi HR
    if (msg.deletedAt) throw Errors.conflict("Pesan ini sudah disembunyikan.");
    await tx.chatMessage.update({ where: { id: messageId }, data: { deletedAt: new Date(), deletedById: actor.userId, deleteReason: input.reason } });
    await bumpRev(tx, msg.roomId);
    await writeAudit(tx, actor, { action: "chat.message_moderate", entityType: "ChatMessage", entityId: messageId, summary: `Pesan di kanal "${msg.room.name}" disembunyikan oleh moderator`, reason: input.reason, after: { roomId: msg.roomId, senderId: msg.senderId } });
  });
}

/** Laporkan pesan di kanal / utas penugasan ke HR & Direktur. Japri tidak dapat dilaporkan ke HR (hanya Direktur yang dapat memeriksa). */
export async function reportMessage(actor: Actor, messageId: string, raw: unknown): Promise<void> {
  assertChatEnabled();
  assertUuidOr404(messageId, "Pesan");
  const input = parseInput(z.object({ reason: optionalText(200, "Alasan") }), raw);
  await transaction(async (tx) => {
    const msg = await tx.chatMessage.findUnique({ where: { id: messageId }, select: { id: true, roomId: true, senderId: true } });
    if (!msg) throw Errors.notFound("Pesan");
    const { room, access } = await loadRoom(tx, actor, msg.roomId, "read");
    if (access.auditView) throw Errors.forbidden("Pembukaan untuk pemeriksaan bersifat baca-saja.");
    if (room.kind === "DIRECT") throw Errors.validation("Pesan japri tidak dapat dilaporkan ke HR.", { messageId: "Tidak berlaku" });
    if (msg.senderId === actor.userId) throw Errors.validation("Anda tidak dapat melaporkan pesan sendiri.", { messageId: "Tidak berlaku" });
    const people = await loadPeople(tx, [msg.senderId]);
    const to = await reviewerUserIds(tx, actor.userId);
    await notifyUsers(tx, to, {
      type: "chat.report", title: "Pesan obrolan dilaporkan",
      body: `${actor.name} melaporkan pesan dari ${people.get(msg.senderId)?.name ?? "—"} di ${room.kind === "CHANNEL" ? `kanal ${room.name}` : "utas penugasan"}${input.reason ? `: ${input.reason}` : ""}`,
      href: `/obrolan?room=${room.id}`,
    });
    await writeAudit(tx, actor, { action: "chat.message_report", entityType: "ChatMessage", entityId: messageId, summary: "Pesan obrolan dilaporkan", reason: input.reason });
  });
}

export interface AuditRoomDto { id: string; participants: string[]; lastMessageAt: string | null; messages: number }

/** Daftar japri milik orang lain untuk pemeriksaan Direktur (`chat:audit_access`). Membuka isi percakapan dicatat di Audit Log oleh `listMessages`. */
export async function listDirectRoomsForAudit(actor: Actor, raw: unknown = {}): Promise<AuditRoomDto[]> {
  assertChatEnabled(); assertCan(actor, "chat:audit_access");
  const { q } = parseInput(z.object({ q: z.string().trim().max(60).optional() }), raw);
  const rooms = await prisma.chatRoom.findMany({ where: { kind: "DIRECT", members: { none: { userId: actor.userId } } }, include: { members: { select: { userId: true } } }, orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }], take: 200 });
  const people = await loadPeople(prisma, rooms.flatMap((r) => r.members.map((m) => m.userId)));
  const out = rooms.filter((r) => r.lastSeq > BigInt(0)).map((r) => ({ id: r.id, participants: r.members.map((m) => people.get(m.userId)?.name ?? "—"), lastMessageAt: r.lastMessageAt?.toISOString() ?? null, messages: Number(r.lastSeq) }));
  const needle = q?.toLowerCase();
  return needle ? out.filter((r) => r.participants.some((n) => n.toLowerCase().includes(needle))) : out;
}

export interface AuditChannelDto { id: string; name: string; archived: boolean; members: number; lastMessageAt: string | null; messages: number }

/** Kanal terbatas yang BUKAN milik Direktur untuk diperiksa (`chat:audit_access`). Tidak menambah siapa pun sebagai anggota; pembukaan isi dicatat di Audit Log oleh `listMessages`. */
export async function listRestrictedChannelsForAudit(actor: Actor, raw: unknown = {}): Promise<AuditChannelDto[]> {
  assertChatEnabled(); assertCan(actor, "chat:audit_access");
  const { q } = parseInput(z.object({ q: z.string().trim().max(60).optional() }), raw);
  const rooms = await prisma.chatRoom.findMany({
    where: { kind: "CHANNEL", slug: { not: GENERAL_SLUG }, members: { none: { userId: actor.userId } }, ...(q ? { name: { contains: q, mode: "insensitive" as const } } : {}) },
    include: { _count: { select: { members: true } } },
    orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { name: "asc" }], take: 200,
  });
  return rooms.map((r) => ({ id: r.id, name: r.name ?? "", archived: !!r.archivedAt, members: r._count.members, lastMessageAt: r.lastMessageAt?.toISOString() ?? null, messages: Number(r.lastSeq) }));
}

/** Jaring pengaman: setiap akun aktif menjadi anggota kanal "Umum" (idempoten; dipakai pekerja). Kanal terbatas TIDAK pernah ditambah otomatis. */
export async function healChannelMembers(): Promise<number> {
  const n = await prisma.$executeRaw(Prisma.sql`
    INSERT INTO chat_members ("roomId", "userId", "lastReadSeq", "notifyMode")
    SELECT r.id, u.id, r."lastSeq", 'MENTIONS'::"ChatNotifyMode" FROM chat_rooms r CROSS JOIN users u
    WHERE r.kind = 'CHANNEL' AND r.slug = ${GENERAL_SLUG} AND r."archivedAt" IS NULL AND u."isActive"
    ON CONFLICT ("roomId", "userId") DO NOTHING`);
  return Number(n);
}

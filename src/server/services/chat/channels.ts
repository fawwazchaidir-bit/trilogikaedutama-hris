import "server-only";
import { z } from "zod";
import { prisma, transaction } from "../../db";
import { Errors } from "../../errors";
import { parseInput } from "../../validate";
import type { Actor } from "../../actor";
import { can } from "@/lib/permissions";
import { writeAudit } from "../../audit";
import { requiredText, uuid } from "@/lib/validation/common";
import { photoUrlOf } from "@/lib/photo-url";
import { slugify, defaultNotifyMode } from "@/lib/chat/logic";
import { GENERAL_SLUG, isGeneralChannel } from "@/lib/chat/channel-rules";
import { CHAT_LIMITS, type ChatChannelAdminDto, type ChatChannelMembersDto } from "@/lib/chat/types";
import { assertChatEnabled, assertUuidOr404, canCreateChannels, canManageChannel, loadPeople } from "./shared";
import { bumpRev } from "./messages";

/**
 * Kanal terbatas: pembuatan dengan anggota awal, kelola anggota, arsip/pulihkan. Aturan murni: lib/chat/channel-rules.ts.
 *  - Membuat: Manajer, Admin/HR, Direktur.
 *  - Mengelola: Admin/HR & Direktur (semua kanal terbatas); Manajer atas kanal buatannya sendiri.
 *  - "Umum" tidak dikelola (semua akun aktif; tidak dapat diarsipkan).
 * Semua perubahan tercatat di Audit Log (tanpa isi pesan).
 */

const MANAGE_DENIED = "Hanya Admin/HR, Direktur, atau Manajer pembuat kanal yang dapat mengelola kanal ini.";

async function activeUsers(ids: string[]): Promise<{ id: string; name: string }[]> {
  if (!ids.length) return [];
  return prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, name: true } });
}

/** Buat kanal terbatas. Pembuat otomatis menjadi anggota; anggota lain dipilih pembuat (hanya akun aktif). */
export async function createChannel(actor: Actor, raw: unknown): Promise<{ id: string; slug: string; members: number }> {
  assertChatEnabled();
  if (!(await canCreateChannels(prisma, actor))) throw Errors.forbidden("Hanya Manajer, Admin/HR, atau Direktur yang dapat membuat kanal.");
  const input = parseInput(z.object({ name: requiredText(3, 40, "Nama kanal"), memberIds: z.array(uuid).max(CHAT_LIMITS.channelMembersMax).optional() }), raw);
  const slug = slugify(input.name);
  if (slug.length < 3) throw Errors.validation("Nama kanal harus memuat huruf atau angka.", { name: "Tidak valid" });
  const wanted = [...new Set((input.memberIds ?? []).filter((id) => id !== actor.userId))];
  const found = await activeUsers(wanted);
  if (found.length !== wanted.length) throw Errors.validation("Ada anggota yang tidak ditemukan atau akunnya nonaktif.", { memberIds: "Tidak valid" });
  return transaction(async (tx) => {
    if (await tx.chatRoom.findUnique({ where: { slug }, select: { id: true } })) throw Errors.validation("Nama kanal sudah dipakai.", { name: "Sudah dipakai" });
    const room = await tx.chatRoom.create({ data: { kind: "CHANNEL", name: input.name, slug, createdById: actor.userId } });
    const ids = [actor.userId, ...wanted];
    await tx.chatMember.createMany({ data: ids.map((userId) => ({ roomId: room.id, userId, notifyMode: defaultNotifyMode("CHANNEL") })), skipDuplicates: true });
    await writeAudit(tx, actor, { action: "chat.channel_create", entityType: "ChatRoom", entityId: room.id, summary: `Kanal terbatas "${input.name}" dibuat dengan ${ids.length} anggota`, after: { name: input.name, slug, members: ids.length } });
    return { id: room.id, slug, members: ids.length };
  });
}

/** Kanal yang dapat dikelola pelaku (termasuk yang diarsipkan): Admin/HR & Direktur melihat semua; Manajer hanya buatannya. */
export async function listChannelsAdmin(actor: Actor): Promise<ChatChannelAdminDto[]> {
  assertChatEnabled();
  if (!(await canCreateChannels(prisma, actor))) throw Errors.forbidden();
  const moderator = can(actor.role, "chat:moderate");
  const rows = await prisma.chatRoom.findMany({
    where: { kind: "CHANNEL", ...(moderator ? {} : { createdById: actor.userId }) },
    include: { _count: { select: { members: true } } }, orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
  });
  const people = await loadPeople(prisma, rows.map((r) => r.createdById).filter((x): x is string => !!x));
  return Promise.all(rows.map(async (r) => ({
    id: r.id, name: r.name ?? "", slug: r.slug ?? "", archived: !!r.archivedAt, general: isGeneralChannel(r), members: r._count.members,
    lastMessageAt: r.lastMessageAt?.toISOString() ?? null, createdByName: r.createdById ? people.get(r.createdById)?.name ?? null : null,
    canManage: await canManageChannel(prisma, actor, r, true),
  })));
}

/** Arsipkan / pulihkan kanal terbatas. Arsip menyembunyikan kanal dari daftar semua anggota dan menutup penulisan; dapat dipulihkan. */
export async function setChannelArchived(actor: Actor, roomId: string, raw: unknown): Promise<void> {
  assertChatEnabled();
  assertUuidOr404(roomId, "Kanal");
  const { archived } = parseInput(z.object({ archived: z.boolean() }), raw);
  await transaction(async (tx) => {
    const room = await tx.chatRoom.findUnique({ where: { id: roomId } });
    if (!room || room.kind !== "CHANNEL") throw Errors.notFound("Kanal");
    if (room.slug === GENERAL_SLUG) throw Errors.conflict('Kanal bawaan "Umum" tidak dapat diarsipkan.');
    if (!(await canManageChannel(tx, actor, room))) throw Errors.forbidden(MANAGE_DENIED);
    if (!!room.archivedAt === archived) return;
    await tx.chatRoom.update({ where: { id: roomId }, data: { archivedAt: archived ? new Date() : null } });
    await bumpRev(tx, roomId);
    await writeAudit(tx, actor, { action: archived ? "chat.channel_archive" : "chat.channel_restore", entityType: "ChatRoom", entityId: roomId, summary: `Kanal "${room.name}" ${archived ? "diarsipkan" : "dipulihkan"}` });
  });
}

/** Daftar anggota kanal terbatas: untuk anggotanya sendiri dan pengelola. Bukan anggota/pengelola → 404 (keberadaan kanal tidak bocor). */
export async function listChannelMembers(actor: Actor, roomId: string): Promise<ChatChannelMembersDto> {
  assertChatEnabled();
  assertUuidOr404(roomId, "Kanal");
  const room = await prisma.chatRoom.findUnique({ where: { id: roomId } });
  if (!room || room.kind !== "CHANNEL") throw Errors.notFound("Kanal");
  if (isGeneralChannel(room)) throw Errors.validation('Kanal "Umum" berisi seluruh akun aktif; keanggotaannya tidak diatur.');
  const manage = await canManageChannel(prisma, actor, room);
  const rows = await prisma.chatMember.findMany({ where: { roomId }, select: { userId: true } });
  if (!manage && !rows.some((r) => r.userId === actor.userId)) throw Errors.notFound("Kanal");
  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((r) => r.userId) } },
    select: { id: true, name: true, isActive: true, role: true, employee: { select: { position: true, photoFileId: true, division: { select: { name: true } } } } },
  });
  const members = users.map((u) => ({
    userId: u.id, name: u.name, isActive: u.isActive, isCreator: u.id === room.createdById,
    position: u.employee?.position ?? (u.role === "SUPER_ADMIN" ? "Direktur" : u.role === "HR_ADMIN" ? "Admin / HR" : null),
    division: u.employee?.division?.name ?? null, photoUrl: photoUrlOf(u.employee?.photoFileId),
  })).sort((a, b) => Number(b.isCreator) - Number(a.isCreator) || a.name.localeCompare(b.name));
  return { channelId: room.id, name: room.name ?? "", archived: !!room.archivedAt, canManage: manage, members };
}

/** Tambah anggota kanal terbatas (pengelola). Hanya akun aktif; yang sudah anggota dilewati. Anggota baru dapat membaca riwayat kanal. */
export async function addChannelMembers(actor: Actor, roomId: string, raw: unknown): Promise<{ added: number }> {
  assertChatEnabled();
  assertUuidOr404(roomId, "Kanal");
  const { userIds } = parseInput(z.object({ userIds: z.array(uuid).min(1, "Pilih minimal satu orang").max(100) }), raw);
  const wanted = [...new Set(userIds)];
  const found = await activeUsers(wanted);
  if (found.length !== wanted.length) throw Errors.validation("Ada anggota yang tidak ditemukan atau akunnya nonaktif.", { userIds: "Tidak valid" });
  return transaction(async (tx) => {
    const room = await tx.chatRoom.findUnique({ where: { id: roomId } });
    if (!room || room.kind !== "CHANNEL") throw Errors.notFound("Kanal");
    if (!(await canManageChannel(tx, actor, room))) {
      if (isGeneralChannel(room)) throw Errors.validation('Kanal "Umum" berisi seluruh akun aktif; keanggotaannya tidak diatur.');
      throw Errors.forbidden(MANAGE_DENIED);
    }
    if (room.archivedAt) throw Errors.conflict("Kanal ini diarsipkan. Pulihkan kanal dahulu sebelum menambah anggota.");
    const existing = new Set((await tx.chatMember.findMany({ where: { roomId }, select: { userId: true } })).map((m) => m.userId));
    const toAdd = found.filter((u) => !existing.has(u.id));
    if (existing.size + toAdd.length > CHAT_LIMITS.channelMembersMax) throw Errors.validation(`Anggota kanal maksimal ${CHAT_LIMITS.channelMembersMax} orang.`, { userIds: "Terlalu banyak" });
    if (!toAdd.length) return { added: 0 };
    await tx.chatMember.createMany({ data: toAdd.map((u) => ({ roomId, userId: u.id, lastReadSeq: room.lastSeq, notifyMode: defaultNotifyMode("CHANNEL") })), skipDuplicates: true });
    await bumpRev(tx, roomId);
    await writeAudit(tx, actor, {
      action: "chat.channel_member_add", entityType: "ChatRoom", entityId: roomId,
      summary: `${toAdd.length} anggota ditambahkan ke kanal "${room.name}": ${toAdd.slice(0, 20).map((u) => u.name).join(", ")}${toAdd.length > 20 ? ", …" : ""}`,
      after: { userIds: toAdd.map((u) => u.id) },
    });
    return { added: toAdd.length };
  });
}

/** Keluarkan anggota dari kanal terbatas (pengelola). Pembuat kanal tidak dapat dikeluarkan — arsipkan kanal bila tidak diperlukan. */
export async function removeChannelMember(actor: Actor, roomId: string, userId: string): Promise<void> {
  assertChatEnabled();
  assertUuidOr404(roomId, "Kanal");
  assertUuidOr404(userId, "Anggota");
  await transaction(async (tx) => {
    const room = await tx.chatRoom.findUnique({ where: { id: roomId } });
    if (!room || room.kind !== "CHANNEL") throw Errors.notFound("Kanal");
    if (!(await canManageChannel(tx, actor, room))) {
      if (isGeneralChannel(room)) throw Errors.validation('Kanal "Umum" berisi seluruh akun aktif; keanggotaannya tidak diatur.');
      throw Errors.forbidden(MANAGE_DENIED);
    }
    if (userId === room.createdById) throw Errors.conflict("Pembuat kanal tidak dapat dikeluarkan. Arsipkan kanal bila tidak diperlukan lagi.");
    const member = await tx.chatMember.findUnique({ where: { roomId_userId: { roomId, userId } }, select: { userId: true } });
    if (!member) throw Errors.notFound("Anggota");
    const who = await tx.user.findUnique({ where: { id: userId }, select: { name: true } });
    await tx.chatMember.delete({ where: { roomId_userId: { roomId, userId } } });
    await bumpRev(tx, roomId);
    await writeAudit(tx, actor, { action: "chat.channel_member_remove", entityType: "ChatRoom", entityId: roomId, summary: `${who?.name ?? "Anggota"} dikeluarkan dari kanal "${room.name}"`, after: { userId } });
  });
}

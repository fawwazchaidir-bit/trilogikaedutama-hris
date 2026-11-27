import "server-only";
import { z } from "zod";
import { prisma, transaction } from "../../db";
import { Errors } from "../../errors";
import { parseInput } from "../../validate";
import type { Actor } from "../../actor";
import { can } from "@/lib/permissions";
import { writeAudit } from "../../audit";
import { uuid } from "@/lib/validation/common";
import type { ChatSubjectAdminDto } from "@/lib/chat/types";
import { assertChatEnabled, subjectTitles } from "./shared";
import { bumpRev } from "./messages";

/**
 * Pengelolaan utas penugasan oleh Direktur: arsipkan / pulihkan (satu atau banyak sekaligus). Utas penugasan yang sudah berlalu menumpuk di daftar Obrolan semua peserta;
 * arsip menyembunyikannya dari daftar, lencana, dan push SEMUA peserta serta menutup penulisan, tetapi isinya tetap tersimpan dan dapat dipulihkan.
 * Tidak ada penghapusan permanen: riwayat pesan dijaga basis data (append-only) agar jejak koordinasi penugasan tidak hilang.
 * Hanya Direktur (hak `chat:audit_access`); setiap perubahan tercatat di Audit Log tanpa isi pesan.
 */
const DENIED = "Hanya Direktur yang dapat mengarsipkan atau memulihkan utas penugasan.";
const MAX_BULK = 200;

function assertDirector(actor: Actor): void {
  if (!can(actor.role, "chat:audit_access")) throw Errors.forbidden(DENIED);
}

/** Semua utas penugasan (aktif dulu, terbaru di atas) beserta judul penugasannya, jumlah peserta, dan jumlah pesan. */
export async function listSubjectThreadsAdmin(actor: Actor): Promise<ChatSubjectAdminDto[]> {
  assertChatEnabled();
  assertDirector(actor);
  const rows = await prisma.chatRoom.findMany({
    where: { kind: "SUBJECT" },
    include: { _count: { select: { members: true } } },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { lastMessageAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
  });
  const titles = await subjectTitles(prisma, rows);
  return rows.map((r) => {
    const t = titles.get(r.id);
    return {
      id: r.id, title: t?.title ?? "Utas penugasan", subtitle: t?.subtitle ?? null, subjectType: r.subjectType, href: t?.href ?? null,
      archived: !!r.archivedAt, members: r._count.members, messages: Number(r.lastSeq), lastMessageAt: r.lastMessageAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
    };
  });
}

const bulkSchema = z.object({ ids: z.array(uuid).min(1, "Pilih minimal satu utas").max(MAX_BULK, `Maksimal ${MAX_BULK} utas sekali proses`), archived: z.boolean() });

/** Arsipkan atau pulihkan utas penugasan (daftar `ids`). Utas yang sudah berstatus sama dilewati; id bukan utas penugasan ditolak seluruhnya. */
export async function setSubjectThreadsArchived(actor: Actor, raw: unknown): Promise<{ changed: number; skipped: number }> {
  assertChatEnabled();
  assertDirector(actor);
  const { ids: rawIds, archived } = parseInput(bulkSchema, raw);
  const ids = [...new Set(rawIds)].sort();
  return transaction(async (tx) => {
    const rooms = await tx.chatRoom.findMany({ where: { id: { in: ids } }, select: { id: true, kind: true, archivedAt: true } });
    if (rooms.length !== ids.length || rooms.some((r) => r.kind !== "SUBJECT")) throw Errors.notFound("Utas penugasan");
    const todo = rooms.filter((r) => !!r.archivedAt !== archived);
    if (todo.length) {
      await tx.chatRoom.updateMany({ where: { id: { in: todo.map((r) => r.id) } }, data: { archivedAt: archived ? new Date() : null } });
      for (const r of todo) await bumpRev(tx, r.id); // memicu sinkronisasi klien: ruang hilang dari / kembali ke daftar
      await writeAudit(tx, actor, {
        action: archived ? "chat.subject_archive" : "chat.subject_restore", entityType: "ChatRoom", entityId: todo[0]!.id,
        summary: `${todo.length} utas penugasan ${archived ? "diarsipkan" : "dipulihkan"}`, after: { roomIds: todo.map((r) => r.id) },
      });
    }
    return { changed: todo.length, skipped: ids.length - todo.length };
  });
}

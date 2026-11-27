/**
 * Arsip utas penugasan (Direktur): menyembunyikan utas dari daftar/lencana/sinkronisasi SEMUA peserta dan menutup penulisan, dapat dipulihkan, tanpa penghapusan permanen.
 * Hanya Direktur; bulk; tercatat di Audit Log; "Diskusi" pada utas terarsip memberi pesan yang jelas.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { addDays, todayIso } from "@/lib/time";
import { resetDb } from "../helpers/db";
import { seedTraining, type TrainingFixtures } from "../helpers/training";
import { createAssignment } from "@/server/services/assignments";
import { getOrCreateSubjectRoom, getSync, listRooms } from "@/server/services/chat/rooms";
import { listMessages, sendMessage } from "@/server/services/chat/messages";
import { listSubjectThreadsAdmin, setSubjectThreadsArchived } from "@/server/services/chat/subject-admin";
import { daysSince, matchesQuery } from "@/lib/chat/subject-admin";

let fx: TrainingFixtures;
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const FORBIDDEN = { code: "FORBIDDEN" }, NOT_FOUND = { code: "NOT_FOUND" }, CONFLICT = { code: "CONFLICT" }, VALIDATION = { code: "VALIDATION" };
const say = (a: Actor, roomId: string, body: string) => sendMessage(a, roomId, { body, clientMsgId: randomUUID() });
const D = () => addDays(todayIso("Asia/Jakarta"), 3);
async function thread(who: number[], purpose = "Pendampingan uji"): Promise<{ letterId: string; roomId: string }> {
  const letterId = (await createAssignment(fx.hr, { purpose, destination: "Surakarta", startDate: D(), endDate: D(), assignees: who.map((i) => ({ employeeId: fx.empIds[i]!, dailyRate: 300_000 })) })).id;
  return { letterId, roomId: (await getOrCreateSubjectRoom(fx.hr, { type: "ASSIGNMENT_LETTER", id: letterId })).id }; // HR berhak membuka; penerima tugas otomatis menjadi peserta
}
const audit = (action: string) => prisma.auditLog.count({ where: { action } });
const has = async (a: Actor, roomId: string) => (await listRooms(a)).some((r) => r.id === roomId);

beforeEach(async () => { await resetDb(); fx = await seedTraining(); });

describe("arsip utas penugasan", () => {
  it("hanya Direktur: HR, Manajer program, dan karyawan ditolak (daftar kelola dan arsip)", async () => {
    const { roomId } = await thread([0, 1]);
    for (const who of [fx.hr, fx.mgr, fx.emp1, fx.emp3]) {
      expect(await fail(listSubjectThreadsAdmin(who))).toMatchObject(FORBIDDEN);
      expect(await fail(setSubjectThreadsArchived(who, { ids: [roomId], archived: true }))).toMatchObject(FORBIDDEN);
    }
    expect(await has(fx.emp1, roomId)).toBe(true);                                             // tidak berubah
  });

  it("arsip menyembunyikan utas dari daftar dan sinkronisasi SEMUA peserta (juga HR), menutup penulisan, dan dapat dipulihkan", async () => {
    const { letterId, roomId } = await thread([0, 1]);
    await getOrCreateSubjectRoom(fx.hr, { type: "ASSIGNMENT_LETTER", id: letterId });          // HR menjadi peserta utas setelah membukanya
    await say(fx.emp1, roomId, "Berangkat jam berapa?");
    expect(await has(fx.emp1, roomId) && await has(fx.emp2, roomId) && await has(fx.hr, roomId)).toBe(true);
    const before = (await getSync(fx.emp2)).totalUnread;
    expect(before).toBeGreaterThan(0);

    expect(await setSubjectThreadsArchived(fx.superAdmin, { ids: [roomId], archived: true })).toEqual({ changed: 1, skipped: 0 });
    for (const who of [fx.emp1, fx.emp2, fx.hr]) expect(await has(who, roomId), "hilang dari daftar").toBe(false);
    expect((await getSync(fx.emp2)).totalUnread, "lencana tidak lagi menghitung utas terarsip").toBe(0);
    expect((await getSync(fx.emp2)).rooms.some((r) => r.id === roomId)).toBe(false);
    expect(await fail(say(fx.emp1, roomId, "masih bisa?"))).toBeTruthy();                       // penulisan tertutup
    expect(await audit("chat.subject_archive")).toBe(1);

    expect(await setSubjectThreadsArchived(fx.superAdmin, { ids: [roomId], archived: false })).toEqual({ changed: 1, skipped: 0 });
    for (const who of [fx.emp1, fx.emp2, fx.hr]) expect(await has(who, roomId), "kembali ke daftar").toBe(true);
    expect((await listMessages(fx.emp2, roomId)).items).toHaveLength(1);                      // isi tetap utuh
    await say(fx.emp1, roomId, "Sudah bisa lagi");
    expect(await audit("chat.subject_restore")).toBe(1);
  });

  it("bulk: banyak utas sekaligus; yang sudah berstatus sama dilewati; id duplikat dilebur; satu id bukan utas penugasan menolak seluruhnya", async () => {
    const a = await thread([0], "Pendampingan A"), b = await thread([0, 1], "Pendampingan B"), c = await thread([1], "Pendampingan C");
    const r1 = await setSubjectThreadsArchived(fx.superAdmin, { ids: [a.roomId, b.roomId, a.roomId], archived: true });
    expect(r1).toEqual({ changed: 2, skipped: 0 });
    expect(await has(fx.emp2, c.roomId)).toBe(true);                                           // yang tidak dipilih tidak berubah
    expect(await setSubjectThreadsArchived(fx.superAdmin, { ids: [a.roomId, c.roomId], archived: true })).toEqual({ changed: 1, skipped: 1 });
    const general = await prisma.chatRoom.findFirstOrThrow({ where: { kind: "CHANNEL", slug: "umum" } });
    expect(await fail(setSubjectThreadsArchived(fx.superAdmin, { ids: [b.roomId, general.id], archived: false }))).toMatchObject(NOT_FOUND);
    expect(await prisma.chatRoom.findUniqueOrThrow({ where: { id: b.roomId } }).then((r) => !!r.archivedAt), "kegagalan membatalkan seluruh perubahan").toBe(true);
    expect(await fail(setSubjectThreadsArchived(fx.superAdmin, { ids: [randomUUID()], archived: true }))).toMatchObject(NOT_FOUND);
    expect(await fail(setSubjectThreadsArchived(fx.superAdmin, { ids: [], archived: true }))).toMatchObject(VALIDATION);
    expect(await fail(setSubjectThreadsArchived(fx.superAdmin, { ids: ["bukan-uuid"], archived: true }))).toMatchObject(VALIDATION);
    expect(await fail(setSubjectThreadsArchived(fx.superAdmin, { ids: Array.from({ length: 201 }, () => randomUUID()), archived: true }))).toMatchObject(VALIDATION);
  });

  it("daftar kelola memuat aktif dan terarsip dengan judul penugasan, jumlah peserta dan pesan; aktif lebih dulu", async () => {
    const a = await thread([0, 1], "Pendampingan A"), b = await thread([0], "Pendampingan B");
    await say(fx.emp1, a.roomId, "halo"); await say(fx.emp1, a.roomId, "halo lagi");
    await setSubjectThreadsArchived(fx.superAdmin, { ids: [b.roomId], archived: true });
    const rows = await listSubjectThreadsAdmin(fx.superAdmin);
    expect(rows.map((r) => [r.id, r.archived])).toEqual([[a.roomId, false], [b.roomId, true]]);
    expect(rows[0]).toMatchObject({ messages: 2, subjectType: "ASSIGNMENT_LETTER" });
    expect(rows[0]!.title).toMatch(/^Surat Tugas /);
    expect(rows[0]!.members).toBeGreaterThanOrEqual(2);
  });

  it('"Diskusi" pada utas terarsip memberi pesan jelas (bukan galat samar); setelah dipulihkan berfungsi lagi', async () => {
    const { letterId, roomId } = await thread([0, 1]);
    await setSubjectThreadsArchived(fx.superAdmin, { ids: [roomId], archived: true });
    const e = await fail(getOrCreateSubjectRoom(fx.emp2, { type: "ASSIGNMENT_LETTER", id: letterId }));
    expect(e).toMatchObject(CONFLICT);
    expect(e!.message).toMatch(/diarsipkan oleh Direktur/);
    await setSubjectThreadsArchived(fx.superAdmin, { ids: [roomId], archived: false });
    expect((await getOrCreateSubjectRoom(fx.emp2, { type: "ASSIGNMENT_LETTER", id: letterId })).id).toBe(roomId);
  });

  it("tidak ada hapus permanen: ruang dan pesan tetap ada di basis data setelah diarsipkan", async () => {
    const { roomId } = await thread([0, 1]);
    await say(fx.emp1, roomId, "catatan penting");
    await setSubjectThreadsArchived(fx.superAdmin, { ids: [roomId], archived: true });
    expect(await prisma.chatRoom.count({ where: { id: roomId } })).toBe(1);
    expect(await prisma.chatMessage.count({ where: { roomId } })).toBe(1);
  });
});

describe("logika murni dialog Kelola penugasan", () => {
  it("daysSince: hari penuh, tidak negatif, tanggal rusak = 0", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    expect(daysSince("2026-11-27T11:00:00Z", now)).toBe(0);
    expect(daysSince("2026-11-26T11:00:00Z", now)).toBe(1);
    expect(daysSince("2026-10-28T12:00:00Z", now)).toBe(30);
    expect(daysSince("2027-01-01T00:00:00Z", now)).toBe(0);
    expect(daysSince("bukan tanggal", now)).toBe(0);
  });
  it("matchesQuery: semua kata harus muncul pada judul/keterangan, tanpa membedakan huruf besar-kecil; kosong = cocok", () => {
    const r = { title: "Surat Tugas 004/TE-INT/002/XI/2026", subtitle: "Surakarta" };
    expect(matchesQuery(r, "")).toBe(true);
    expect(matchesQuery(r, "  ")).toBe(true);
    expect(matchesQuery(r, "surat solo")).toBe(false);
    expect(matchesQuery(r, "SURAKARTA 004")).toBe(true);
    expect(matchesQuery({ title: "X", subtitle: null }, "x")).toBe(true);
  });
});

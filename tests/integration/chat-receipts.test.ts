/**
 * Centang gaya WhatsApp pada pesan SENDIRI: `receipt = { read, total }` (jumlah saja, tanpa identitas). Japri: total 1, read 1 setelah lawan bicara membaca.
 * Kanal/utas: "dibaca" bila semua anggota lain yang AKTIF sudah membaca. Pesan orang lain / dihapus tidak punya receipt. Pembacaan membangunkan pengirim (rev naik)
 * hanya bila penanda baca benar-benar maju dan ruangnya kecil.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db";
import type { Actor } from "@/server/actor";
import { resetDb } from "../helpers/db";
import { seedTraining, type TrainingFixtures } from "../helpers/training";
import { getOrCreateDirect } from "@/server/services/chat/rooms";
import { deleteMessage, listMessages, markRead, sendMessage } from "@/server/services/chat/messages";
import { createChannel } from "@/server/services/chat/channels";
import { createAssignment } from "@/server/services/assignments";
import { getOrCreateSubjectRoom } from "@/server/services/chat/rooms";
import { addDays, todayIso } from "@/lib/time";
import { CHAT_LIMITS } from "@/lib/chat/types";
import { getSettingsDto, updateChatSettings } from "@/server/services/settings";

let fx: TrainingFixtures;
const send = (a: Actor, roomId: string, body: string) => sendMessage(a, roomId, { body, clientMsgId: randomUUID() }, []);
const dm = async (a: Actor, b: Actor) => (await getOrCreateDirect(a, { userId: b.userId })).id;
const receiptOf = async (viewer: Actor, roomId: string, id: string) => (await listMessages(viewer, roomId)).items.find((m) => m.id === id)!.receipt;
const rev = async (roomId: string) => Number((await prisma.chatRoom.findUniqueOrThrow({ where: { id: roomId } })).rev);

beforeEach(async () => { await resetDb(); fx = await seedTraining(); });

describe("japri", () => {
  it("terkirim (read 0 dari 1) → lawan bicara membaca → dibaca (1 dari 1); hanya pada pesan sendiri", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const m1 = await send(fx.emp1, room, "Halo"), m2 = await send(fx.emp1, room, "Dua");
    expect(m1.receipt).toEqual({ read: 0, total: 1 });                 // balasan dari sendMessage
    expect(await receiptOf(fx.emp2, room, m1.id), "pesan orang lain tidak punya receipt bagi penerima").toBeNull();
    await markRead(fx.emp2, room, { seq: Number(m1.seq) });            // baru membaca pesan pertama
    expect(await receiptOf(fx.emp1, room, m1.id)).toEqual({ read: 1, total: 1 });
    expect(await receiptOf(fx.emp1, room, m2.id)).toEqual({ read: 0, total: 1 });
    await markRead(fx.emp2, room, { seq: Number(m2.seq) });
    expect(await receiptOf(fx.emp1, room, m2.id)).toEqual({ read: 1, total: 1 });
  });

  it("pesan dihapus tidak punya receipt; lawan bicara nonaktif → total 0 (hanya terkirim)", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const gone = await send(fx.emp1, room, "Salah kirim");
    await deleteMessage(fx.emp1, gone.id);
    expect(await receiptOf(fx.emp1, room, gone.id)).toBeNull();
    const ok = await send(fx.emp1, room, "Masih ada");
    await prisma.user.update({ where: { id: fx.emp2.userId }, data: { isActive: false } });
    expect(await receiptOf(fx.emp1, room, ok.id)).toEqual({ read: 0, total: 0 });
  });

  it("pembacaan yang memajukan penanda menaikkan rev (membangunkan pengirim); pembacaan ulang tidak", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const m = await send(fx.emp1, room, "Halo");
    const r0 = await rev(room);
    await markRead(fx.emp2, room, { seq: Number(m.seq) });
    const r1 = await rev(room);
    expect(r1).toBeGreaterThan(r0);
    await markRead(fx.emp2, room, { seq: Number(m.seq) });             // tidak maju
    expect(await rev(room)).toBe(r1);
    await markRead(fx.emp2, room, { seq: 0 });                         // mundur diabaikan
    expect(await rev(room)).toBe(r1);
  });
});

describe("kanal", () => {
  it("dibaca hanya bila SEMUA anggota lain aktif sudah membaca; jumlah tanpa identitas; anggota nonaktif tidak dihitung", async () => {
    const ch = await createChannel(fx.hr, { name: "Tim Centang", memberIds: [fx.emp1.userId, fx.emp2.userId, fx.emp3.userId] } as never);
    const roomId = (ch as { id: string }).id;
    const m = await send(fx.hr, roomId, "Pengumuman tim");
    expect(await receiptOf(fx.hr, roomId, m.id)).toEqual({ read: 0, total: 3 });
    await markRead(fx.emp1, roomId, { seq: Number(m.seq) });
    expect(await receiptOf(fx.hr, roomId, m.id)).toEqual({ read: 1, total: 3 });
    await markRead(fx.emp2, roomId, { seq: Number(m.seq) });
    await prisma.user.update({ where: { id: fx.emp3.userId }, data: { isActive: false } });   // yang belum membaca dinonaktifkan → tidak menahan centang biru
    expect(await receiptOf(fx.hr, roomId, m.id)).toEqual({ read: 2, total: 2 });
    expect(JSON.stringify(await receiptOf(fx.hr, roomId, m.id))).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);   // bukan id/nama siapa pun
  });

  it("kanal besar: pembacaan tidak menaikkan rev (menghindari bangun massal); kanal kecil ya", async () => {
    const limits = CHAT_LIMITS as { receiptLiveMaxMembers: number };
    const original = limits.receiptLiveMaxMembers;
    expect(original).toBe(12);
    limits.receiptLiveMaxMembers = 2;                                   // ambang diturunkan sementara agar kanal besar cukup 3 anggota
    try {
      const small = await createChannel(fx.hr, { name: "Kecil", memberIds: [fx.emp1.userId] } as never);   // 2 anggota (HR + Ani) ≤ ambang
      const sid = (small as { id: string }).id;
      const m = await send(fx.hr, sid, "Halo");
      const r0 = await rev(sid);
      await markRead(fx.emp1, sid, { seq: Number(m.seq) });
      expect(await rev(sid), "kanal kecil: bangunkan pengirim").toBeGreaterThan(r0);

      const big = await createChannel(fx.hr, { name: "Besar", memberIds: [fx.emp1.userId, fx.emp2.userId] } as never);   // 3 anggota > ambang
      const bid = (big as { id: string }).id;
      const bm = await send(fx.hr, bid, "Pengumuman besar");
      const b0 = await rev(bid);
      await markRead(fx.emp1, bid, { seq: Number(bm.seq) });
      expect(await rev(bid), "kanal besar: tidak membangunkan").toBe(b0);
      expect(await receiptOf(fx.hr, bid, bm.id), "centang tetap benar saat daftar pesan diambil").toEqual({ read: 1, total: 2 });
    } finally { limits.receiptLiveMaxMembers = original; }
  });
});

describe("utas penugasan", () => {
  async function thread(who: number[]) {
    const D = addDays(todayIso("Asia/Jakarta"), 3);
    const letterId = (await createAssignment(fx.hr, { purpose: "Pendampingan uji centang", destination: "Surakarta", startDate: D, endDate: D, assignees: who.map((i) => ({ employeeId: fx.empIds[i]!, dailyRate: 300_000 })) })).id;
    return { letterId, roomId: (await getOrCreateSubjectRoom(fx.hr, { type: "ASSIGNMENT_LETTER", id: letterId })).id };
  }

  it("audiens = peserta saat ini: peserta yang belum membuka ruang dihitung (belum membaca), jadi biru hanya setelah semuanya membaca", async () => {
    const { roomId } = await thread([0, 1]);                          // emp1 & emp2 ditugaskan; HR yang membuka ruang
    const m = await send(fx.emp1, roomId, "Berangkat jam berapa?");
    const r0 = (await receiptOf(fx.emp1, roomId, m.id))!;
    expect(r0.read).toBe(0);
    expect(r0.total, "emp2 (belum membuka) + HR (sudah punya baris)").toBeGreaterThanOrEqual(2);
    await markRead(fx.emp2, roomId, { seq: Number(m.seq) });
    await markRead(fx.hr, roomId, { seq: Number(m.seq) });
    const r1 = (await receiptOf(fx.emp1, roomId, m.id))!;
    expect(r1.read).toBe(r1.total);                                    // semua pembaca saat ini sudah membaca → biru
  });

  it("anggota yang kehilangan akses (baris tersisa) tidak menahan centang biru selamanya", async () => {
    const { roomId } = await thread([0, 1]);                           // emp1, emp2 penerima tugas; HR (assignment:view_all) membuka ruang → punya baris
    const m = await send(fx.emp1, roomId, "Halo tim");
    await markRead(fx.emp2, roomId, { seq: Number(m.seq) });
    await markRead(fx.hr, roomId, { seq: Number(m.seq) });
    // HR kehilangan hak membaca semua penugasan (diturunkan jadi karyawan): barisnya di chat_members tetap ada, tetapi aksesnya hilang
    await prisma.user.update({ where: { id: fx.hr.userId }, data: { role: "EMPLOYEE" } });
    const m2 = await send(fx.emp1, roomId, "Pesan setelah akses HR dicabut");
    await markRead(fx.emp2, roomId, { seq: Number(m2.seq) });          // satu-satunya pembaca yang tersisa
    const r = (await receiptOf(fx.emp1, roomId, m2.id))!;
    expect(r, "HR tidak dihitung lagi sehingga pesan terbaca penuh").toEqual({ read: 1, total: 1 });
  });
});

describe("sakelar tanda dibaca (global, Direktur)", () => {
  const base = { chatImagesEnabled: false, chatImageMaxMb: 5 };
  const FORBIDDEN = { code: "FORBIDDEN" };
  const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as { code: string }; } };

  it("bawaan NYALA; hanya Direktur yang mengubah; tercatat di Audit Log; field tidak diisi = tidak diubah", async () => {
    expect((await getSettingsDto(fx.superAdmin)).chat.readReceiptsEnabled).toBe(true);
    expect(await fail(updateChatSettings(fx.hr, { ...base, chatReadReceiptsEnabled: false }))).toMatchObject(FORBIDDEN);
    expect(await fail(updateChatSettings(fx.emp1, { ...base, chatReadReceiptsEnabled: false }))).toMatchObject(FORBIDDEN);   // bukan pengaturan per orang
    expect((await getSettingsDto(fx.superAdmin)).chat.readReceiptsEnabled).toBe(true);
    await updateChatSettings(fx.superAdmin, { ...base, chatReadReceiptsEnabled: false });
    expect((await getSettingsDto(fx.superAdmin)).chat.readReceiptsEnabled).toBe(false);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "settings.chat_update" }, orderBy: { createdAt: "desc" } });
    expect(log.summary).toMatch(/tanda dibaca dimatikan/);
    await updateChatSettings(fx.superAdmin, base);                        // pemanggil lama tanpa field itu
    expect((await getSettingsDto(fx.superAdmin)).chat.readReceiptsEnabled, "tidak diubah").toBe(false);
    await updateChatSettings(fx.superAdmin, { ...base, chatReadReceiptsEnabled: true });
    expect((await getSettingsDto(fx.superAdmin)).chat.readReceiptsEnabled).toBe(true);
  });

  it("dimatikan: pesan hanya 'terkirim' ({0,0}) walau sudah dibaca — tidak ada info pembaca dari server — dan pembacaan tidak membangunkan pengirim; dinyalakan lagi → centang benar kembali", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const m = await send(fx.emp1, room, "Halo");
    await updateChatSettings(fx.superAdmin, { ...base, chatReadReceiptsEnabled: false });
    expect((await send(fx.emp1, room, "Dua")).receipt, "balasan kirim pun tanpa info baca").toEqual({ read: 0, total: 0 });
    const r0 = await rev(room);
    await markRead(fx.emp2, room, { seq: Number(m.seq) });
    expect(await receiptOf(fx.emp1, room, m.id)).toEqual({ read: 0, total: 0 });
    expect(await rev(room), "tidak membangunkan pengirim").toBe(r0);
    await updateChatSettings(fx.superAdmin, { ...base, chatReadReceiptsEnabled: true });
    expect(await receiptOf(fx.emp1, room, m.id), "penanda baca tetap tersimpan → benar lagi").toEqual({ read: 1, total: 1 });
  });
});

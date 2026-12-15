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
import { CHAT_LIMITS } from "@/lib/chat/types";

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

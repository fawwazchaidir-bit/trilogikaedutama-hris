/**
 * @all (alias @semua): menyebut SELURUH anggota ruang. Penerima = anggota lain yang aktif (kanal: baris anggota; utas penugasan: yang masih berhak),
 * mendapat tanda "disebut" (mentionedMe + hitungan sebutan belum dibaca + push). Kanal: hanya Admin/HR, Direktur, atau pengelola kanal. Japri: tidak berlaku.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db";
import type { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { addDays, todayIso } from "@/lib/time";
import { resetDb } from "../helpers/db";
import { seedTraining, type TrainingFixtures } from "../helpers/training";
import { createAssignment } from "@/server/services/assignments";
import { getOrCreateDirect, getOrCreateSubjectRoom, listRooms } from "@/server/services/chat/rooms";
import { editMessage, listMessages, sendMessage } from "@/server/services/chat/messages";
import { createChannel } from "@/server/services/chat/channels";

let fx: TrainingFixtures;
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const FORBIDDEN = { code: "FORBIDDEN" };
const say = (a: Actor, roomId: string, body: string) => sendMessage(a, roomId, { body, clientMsgId: randomUUID() });
const mentionedUsers = async (messageId: string) => (await prisma.chatMention.findMany({ where: { messageId }, select: { userId: true } })).map((m) => m.userId).sort();
const mentionUnread = async (a: Actor, roomId: string) => (await listRooms(a)).find((r) => r.id === roomId)?.mentionUnread ?? 0;
async function channel(members: Actor[], name = "Tim Sebut") { return ((await createChannel(fx.hr, { name, memberIds: members.map((m) => m.userId) } as never)) as { id: string }).id; }

beforeEach(async () => { await resetDb(); fx = await seedTraining(); });

describe("@all di kanal", () => {
  it("menyebut seluruh anggota kanal selain pengirim (bukan non-anggota): baris sebutan, tanda 'disebut', hitungan sebutan belum dibaca", async () => {
    const room = await channel([fx.emp1, fx.emp2]);
    const m = await say(fx.hr, room, "@all rapat jam 9");
    expect(await mentionedUsers(m.id)).toEqual([fx.emp1.userId, fx.emp2.userId].sort());     // bukan pengirim (HR), bukan non-anggota (emp3)
    expect(await mentionUnread(fx.emp1, room)).toBe(1);
    expect(await mentionUnread(fx.emp2, room)).toBe(1);
    expect((await listMessages(fx.emp1, room)).items.find((x) => x.id === m.id)!.mentionedMe).toBe(true);
    expect((await listMessages(fx.hr, room)).items.find((x) => x.id === m.id)!.mentionedMe).toBe(false);
    expect((await listRooms(fx.emp3)).some((r) => r.id === room), "non-anggota tidak melihat kanalnya").toBe(false);
  });

  it("@semua sama dengan @all; huruf besar/kecil tidak berpengaruh; tanpa @all tidak ada sebutan", async () => {
    const room = await channel([fx.emp1]);
    const a = await say(fx.hr, room, "Halo @SEMUA, rapat.");
    expect(await mentionedUsers(a.id)).toEqual([fx.emp1.userId]);
    const b = await say(fx.hr, room, "rapat biasa tanpa sebutan");
    expect(await mentionedUsers(b.id)).toEqual([]);
  });

  it("anggota nonaktif tidak disebut; sebutan @nama tidak ganda dengan @all", async () => {
    const room = await channel([fx.emp1, fx.emp2]);
    await prisma.user.update({ where: { id: fx.emp2.userId }, data: { isActive: false } });
    const m = await say(fx.hr, room, `@all dan @[Ani](${fx.emp1.userId}) tolong cek`);
    expect(await mentionedUsers(m.id)).toEqual([fx.emp1.userId]);
  });

  it("izin: karyawan biasa ditolak; Admin/HR dan Direktur boleh; menyunting pesan untuk menambah @all juga dicek", async () => {
    const room = await channel([fx.emp1, fx.emp2, fx.superAdmin]);       // Direktur menjadi anggota agar dapat menulis di kanal terbatas
    expect(await fail(say(fx.emp1, room, "@all tes"))).toMatchObject(FORBIDDEN);
    expect(await fail(say(fx.emp1, room, "@semua tes"))).toMatchObject(FORBIDDEN);
    await say(fx.superAdmin, room, "@all dari Direktur");
    const plain = await say(fx.emp1, room, "pesan biasa");
    expect(await fail(editMessage(fx.emp1, plain.id, { body: "pesan biasa @all" }))).toMatchObject(FORBIDDEN);
    expect(await mentionedUsers(plain.id)).toEqual([]);
  });

  it("menyunting: menambah @all (moderator) membuat sebutan; membuangnya menghapus sebutan", async () => {
    const room = await channel([fx.emp1]);
    const m = await say(fx.hr, room, "rapat");
    expect(await mentionedUsers(m.id)).toEqual([]);
    await editMessage(fx.hr, m.id, { body: "@all rapat" });
    expect(await mentionedUsers(m.id)).toEqual([fx.emp1.userId]);
    await editMessage(fx.hr, m.id, { body: "rapat lagi" });
    expect(await mentionedUsers(m.id)).toEqual([]);
  });
});

describe("@all di ruang lain", () => {
  it("japri: tidak berlaku (tidak ada sebutan), pesan tetap terkirim", async () => {
    const room = (await getOrCreateDirect(fx.emp1, { userId: fx.emp2.userId })).id;
    const m = await say(fx.emp1, room, "@all halo");
    expect(await mentionedUsers(m.id)).toEqual([]);
  });

  it("utas penugasan: peserta mana pun dapat menyebut semua peserta lain", async () => {
    const D = addDays(todayIso("Asia/Jakarta"), 3);
    const letterId = (await createAssignment(fx.hr, { purpose: "Pendampingan sebut", destination: "Surakarta", startDate: D, endDate: D, assignees: [0, 1].map((i) => ({ employeeId: fx.empIds[i]!, dailyRate: 300_000 })) })).id;
    const room = (await getOrCreateSubjectRoom(fx.hr, { type: "ASSIGNMENT_LETTER", id: letterId })).id;
    await listRooms(fx.emp2);                                         // emp2 membuka Obrolan → barisnya ada
    await getOrCreateSubjectRoom(fx.emp1, { type: "ASSIGNMENT_LETTER", id: letterId });
    await getOrCreateSubjectRoom(fx.emp2, { type: "ASSIGNMENT_LETTER", id: letterId });
    const m = await say(fx.emp1, room, "@all berangkat jam berapa?");
    const ids = await mentionedUsers(m.id);
    expect(ids).toContain(fx.emp2.userId);
    expect(ids).not.toContain(fx.emp1.userId);
  });
});

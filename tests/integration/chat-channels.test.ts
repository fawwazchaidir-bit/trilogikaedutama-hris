/**
 * Kanal terbatas: hanya anggota yang melihat/membaca/menulis/mendapat notifikasi; "Umum" tetap untuk semua; Manajer, Admin/HR, dan Direktur membuat kanal dan
 * menentukan anggotanya; pengelola dapat menambah/mengeluarkan anggota serta mengarsipkan/memulihkan.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { b64u, generateVapidKeys } from "@/lib/webpush";
import { resetDb } from "../helpers/db";
import { seedTraining, type TrainingFixtures } from "../helpers/training";
import { setTransportsForTest } from "@/server/notify/transports";
import { chatUnreadTotal, getRoom, getSync, listRooms } from "@/server/services/chat/rooms";
import { listMessages, sendMessage } from "@/server/services/chat/messages";
import { healChannelMembers, listRestrictedChannelsForAudit, reportMessage } from "@/server/services/chat/admin";
import { addChannelMembers, createChannel, listChannelMembers, listChannelsAdmin, removeChannelMember, setChannelArchived } from "@/server/services/chat/channels";
import { makeEmployee, makeUser } from "../helpers/db";

const vapid = generateVapidKeys();
process.env.WEB_PUSH_PUBLIC_KEY = vapid.publicKey;
process.env.WEB_PUSH_PRIVATE_KEY = vapid.privateKey;
process.env.WEB_PUSH_SUBJECT = "mailto:admin@trilogika.test";

let fx: TrainingFixtures;
const pushes: { endpoint: string; title: string }[] = [];
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const NOT_FOUND = { code: "NOT_FOUND" }, FORBIDDEN = { code: "FORBIDDEN" }, VALIDATION = { code: "VALIDATION" }, CONFLICT = { code: "CONFLICT" };
const say = (a: Actor, roomId: string, body: string, extra: Record<string, unknown> = {}) => sendMessage(a, roomId, { body, clientMsgId: randomUUID(), ...extra });
const titles = async (a: Actor) => (await listRooms(a)).filter((r) => r.kind === "CHANNEL").map((r) => r.title).sort();
const subscribe = (a: Actor) => {
  const k = generateVapidKeys();
  return prisma.pushSubscription.create({ data: { userId: a.userId, endpoint: `https://fcm.googleapis.com/fcm/send/dev-${a.userId}-${"x".repeat(20)}`, p256dh: k.publicKey, auth: b64u.enc(Buffer.alloc(16, 5)) } });
};
const asManager = async (a: Actor, empId: string, level: "MANAGER" | "SUPERVISOR" | "STAFF" = "MANAGER") => { await prisma.employee.update({ where: { id: empId }, data: { jobLevel: level } }); return a; };
const audit = (action: string) => prisma.auditLog.count({ where: { action } });

beforeEach(async () => {
  await resetDb();
  fx = await seedTraining();
  pushes.length = 0;
  setTransportsForTest({ push: async (t, m) => { pushes.push({ endpoint: t.endpoint, title: m.title }); } });
});
afterEach(() => setTransportsForTest(null));

describe("siapa boleh membuat kanal", () => {
  it("Manajer, Admin/HR, dan Direktur boleh; Staf dan Supervisor tidak", async () => {
    expect(await fail(createChannel(fx.emp1, { name: "Tim A" }))).toMatchObject(FORBIDDEN);
    expect(await fail(createChannel(fx.mgr, { name: "Tim A" }))).toMatchObject(FORBIDDEN);            // Maya masih berlevel Staf
    await asManager(fx.mgr, fx.mgrEmp, "SUPERVISOR");
    expect(await fail(createChannel(fx.mgr, { name: "Tim A" }))).toMatchObject(FORBIDDEN);            // Supervisor belum cukup
    await asManager(fx.mgr, fx.mgrEmp, "MANAGER");
    expect((await createChannel(fx.mgr, { name: "Tim A" })).members).toBe(1);
    await createChannel(fx.hr, { name: "Tim HR" });
    await createChannel(fx.superAdmin, { name: "Tim Direksi" });
    expect(await audit("chat.channel_create")).toBe(3);
  });
  it("anggota awal: hanya akun aktif yang ada; pembuat otomatis anggota; duplikat dan pembuat sendiri diabaikan; nama ganda ditolak", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const bad = (memberIds: string[]) => fail(createChannel(fx.mgr, { name: "Tim B", memberIds }));
    expect(await bad([randomUUID()])).toMatchObject(VALIDATION);
    await prisma.user.update({ where: { id: fx.loner.userId }, data: { isActive: false } });
    expect(await bad([fx.loner.userId])).toMatchObject(VALIDATION);
    const c = await createChannel(fx.mgr, { name: "Tim B", memberIds: [fx.emp1.userId, fx.emp1.userId, fx.mgr.userId] });
    expect(c.members).toBe(2);
    expect((await prisma.chatMember.findMany({ where: { roomId: c.id } })).map((m) => m.userId).sort()).toEqual([fx.mgr.userId, fx.emp1.userId].sort());
    expect(await fail(createChannel(fx.hr, { name: "Tim B" }))).toMatchObject(VALIDATION);
  });
});

describe("kanal terbatas: orang tanpa akses tidak melihatnya sama sekali", () => {
  it("anggota melihat, membaca, dan menulis; non-anggota (termasuk HR) tidak melihat dalam daftar/sinkron/lencana dan mendapat 404 di mana pun; Direktur tidak melihatnya di daftar tetapi dapat memeriksanya (lihat blok pemeriksaan)", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const c = await createChannel(fx.mgr, { name: "Rahasia Tim", memberIds: [fx.emp1.userId] });
    await say(fx.mgr, c.id, "rencana internal");
    expect(await titles(fx.emp1)).toContain("Rahasia Tim");
    expect((await listMessages(fx.emp1, c.id)).items).toHaveLength(1);
    await say(fx.emp1, c.id, "siap");
    const mine = (await listRooms(fx.emp1)).find((r) => r.id === c.id)!;
    expect(mine).toMatchObject({ restricted: true, memberCount: 2, canManage: false, subtitle: "Kanal terbatas · 2 anggota" });
    expect((await listRooms(fx.mgr)).find((r) => r.id === c.id)).toMatchObject({ canManage: true });
    for (const outsider of [fx.emp2, fx.emp3, fx.loner, fx.hr]) {
      expect(await titles(outsider), outsider.name).not.toContain("Rahasia Tim");
      expect((await getSync(outsider)).rooms.some((r) => r.id === c.id)).toBe(false);
      expect(await fail(listMessages(outsider, c.id))).toMatchObject(NOT_FOUND);
      expect(await fail(say(outsider, c.id, "ikut ya"))).toMatchObject(NOT_FOUND);
      expect(await fail(getRoom(outsider, c.id))).toMatchObject(NOT_FOUND);
    }
    expect(await chatUnreadTotal(fx.emp2)).toBe(0);
  });
  it("lencana belum-dibaca dan push hanya untuk anggota; sebutan dan @semua tidak menjangkau non-anggota", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const c = await createChannel(fx.hr, { name: "Proyek Rahasia", memberIds: [fx.emp1.userId] });
    await subscribe(fx.emp1); await subscribe(fx.emp2);
    // Transport lambat (150 ms) membuat balapan pengiriman-latar terjadi SELALU, bukan hanya di CI yang lambat.
    setTransportsForTest({ push: async (t, m) => { await new Promise((r) => setTimeout(r, 150)); pushes.push({ endpoint: t.endpoint, title: m.title }); } });
    await say(fx.hr, c.id, "@semua rapat jam 9");
    expect(await chatUnreadTotal(fx.emp1)).toBeGreaterThanOrEqual(1);
    expect(await chatUnreadTotal(fx.emp2)).toBe(0);
    // Siapa yang diantrekan untuk push ditentukan DI DALAM transaksi kirim (pasti, tanpa menunggu): hanya emp1, bukan non-anggota emp2.
    expect((await prisma.notificationDelivery.findMany({ where: { channel: "PUSH" }, select: { userId: true } })).map((r) => r.userId)).toEqual([fx.emp1.userId]);
    // Pengirimannya sendiri berjalan di latar setelah commit (best-effort) → tunggu, jangan menegaskan langsung (gagal di CI yang lambat: push masih kosong).
    await vi.waitFor(() => expect(pushes.map((p) => p.endpoint.includes(fx.emp1.userId))).toEqual([true]));   // hanya emp1
    const m = await say(fx.hr, c.id, `halo @[Dua](${fx.emp2.userId}) dan @[Satu](${fx.emp1.userId})`);
    expect(await prisma.chatMention.findMany({ where: { messageId: m.id }, select: { userId: true } })).toEqual([{ userId: fx.emp1.userId }]);   // non-anggota tidak ikut disebut
  });
  it("Umum tetap untuk semua akun aktif; akun baru hanya masuk Umum, tidak ke kanal terbatas yang sudah ada", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    await createChannel(fx.mgr, { name: "Tim C", memberIds: [fx.emp1.userId] });
    const late = await makeUser("baru2@uji.test", "Karyawan Baru Dua", "EMPLOYEE", (await makeEmployee({ employeeNo: "TE-901", fullName: "Karyawan Baru Dua" })).id);
    expect(await titles(late)).toEqual(["Umum"]);
    expect(await titles(fx.emp2)).toEqual(["Umum"]);
    // pemulih keanggotaan hanya menambah ke Umum
    await prisma.chatMember.deleteMany({ where: { userId: fx.emp3.userId } });
    expect(await healChannelMembers()).toBeGreaterThanOrEqual(1);
    expect(await titles(fx.emp3)).toEqual(["Umum"]);
  });
});

describe("mengelola anggota", () => {
  it("pembuat (Manajer) menambah dan mengeluarkan anggota; anggota baru melihat riwayat tanpa tumpukan lencana; yang dikeluarkan langsung kehilangan akses", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const c = await createChannel(fx.mgr, { name: "Tim D", memberIds: [fx.emp1.userId] });
    await say(fx.mgr, c.id, "riwayat 1");
    expect(await titles(fx.emp2)).not.toContain("Tim D");
    expect(await addChannelMembers(fx.mgr, c.id, { userIds: [fx.emp2.userId, fx.emp1.userId] })).toEqual({ added: 1 });   // emp1 sudah anggota → dilewati
    expect(await addChannelMembers(fx.mgr, c.id, { userIds: [fx.emp2.userId] })).toEqual({ added: 0 });
    expect(await titles(fx.emp2)).toContain("Tim D");
    expect((await listMessages(fx.emp2, c.id)).items).toHaveLength(1);
    expect((await listRooms(fx.emp2)).find((r) => r.id === c.id)!.unread).toBe(0);
    expect((await listRooms(fx.mgr)).find((r) => r.id === c.id)!.memberCount).toBe(3);
    await removeChannelMember(fx.mgr, c.id, fx.emp2.userId);
    expect(await titles(fx.emp2)).not.toContain("Tim D");
    expect(await fail(listMessages(fx.emp2, c.id))).toMatchObject(NOT_FOUND);
    expect(await fail(say(fx.emp2, c.id, "masih bisa?"))).toMatchObject(NOT_FOUND);
    expect(await audit("chat.channel_member_add")).toBe(1);
    expect(await audit("chat.channel_member_remove")).toBe(1);
  });
  it("pembuat tidak dapat dikeluarkan; anggota yang tidak ada → 404; akun nonaktif/tak dikenal tidak dapat ditambahkan; kanal diarsipkan tidak dapat ditambah anggota", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const c = await createChannel(fx.mgr, { name: "Tim E" });
    expect(await fail(removeChannelMember(fx.hr, c.id, fx.mgr.userId))).toMatchObject(CONFLICT);
    expect(await fail(removeChannelMember(fx.mgr, c.id, fx.emp3.userId))).toMatchObject(NOT_FOUND);
    await prisma.user.update({ where: { id: fx.loner.userId }, data: { isActive: false } });
    expect(await fail(addChannelMembers(fx.mgr, c.id, { userIds: [fx.loner.userId] }))).toMatchObject(VALIDATION);
    expect(await fail(addChannelMembers(fx.mgr, c.id, { userIds: [randomUUID()] }))).toMatchObject(VALIDATION);
    expect(await fail(addChannelMembers(fx.mgr, c.id, { userIds: [] }))).toMatchObject(VALIDATION);
    await setChannelArchived(fx.mgr, c.id, { archived: true });
    expect(await fail(addChannelMembers(fx.mgr, c.id, { userIds: [fx.emp1.userId] }))).toMatchObject(CONFLICT);
  });
  it("hanya pengelola: Staf anggota, Manajer lain, dan non-anggota tidak dapat mengelola; HR/Direktur dapat mengelola semua kanal terbatas; Manajer yang diturunkan kehilangan hak", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const c = await createChannel(fx.mgr, { name: "Tim F", memberIds: [fx.emp1.userId] });
    for (const who of [fx.emp1, fx.emp2]) {
      expect(await fail(addChannelMembers(who, c.id, { userIds: [fx.emp3.userId] }))).toMatchObject(FORBIDDEN);
      expect(await fail(removeChannelMember(who, c.id, fx.emp1.userId))).toMatchObject(FORBIDDEN);
      expect(await fail(setChannelArchived(who, c.id, { archived: true }))).toMatchObject(FORBIDDEN);
    }
    await addChannelMembers(fx.hr, c.id, { userIds: [fx.emp3.userId] });                       // HR mengelola kanal Manajer
    await addChannelMembers(fx.superAdmin, c.id, { userIds: [fx.emp2.userId] });               // Direktur juga
    await removeChannelMember(fx.superAdmin, c.id, fx.emp2.userId);
    // kanal buatan HR tidak dapat dikelola Manajer
    const hrChannel = await createChannel(fx.hr, { name: "Tim HR Saja", memberIds: [fx.mgr.userId] });
    expect(await fail(addChannelMembers(fx.mgr, hrChannel.id, { userIds: [fx.emp1.userId] }))).toMatchObject(FORBIDDEN);
    expect(await fail(setChannelArchived(fx.mgr, hrChannel.id, { archived: true }))).toMatchObject(FORBIDDEN);
    // Manajer diturunkan menjadi Staf → tidak lagi mengelola kanal buatannya; HR tetap
    await asManager(fx.mgr, fx.mgrEmp, "STAFF");
    expect(await fail(addChannelMembers(fx.mgr, c.id, { userIds: [fx.emp2.userId] }))).toMatchObject(FORBIDDEN);
    await addChannelMembers(fx.hr, c.id, { userIds: [fx.emp2.userId] });
  });
  it("Umum tidak dapat dikelola: anggota tidak diatur, tidak dapat diarsipkan", async () => {
    const umum = (await listRooms(fx.emp1)).find((r) => r.title === "Umum")!;
    expect(umum).toMatchObject({ restricted: false, memberCount: null, canManage: false, subtitle: "Kanal untuk semua karyawan" });
    expect(await fail(addChannelMembers(fx.hr, umum.id, { userIds: [fx.emp1.userId] }))).toMatchObject(VALIDATION);
    expect(await fail(removeChannelMember(fx.hr, umum.id, fx.emp1.userId))).toMatchObject(VALIDATION);
    expect(await fail(listChannelMembers(fx.hr, umum.id))).toMatchObject(VALIDATION);
    expect(await fail(setChannelArchived(fx.hr, umum.id, { archived: true }))).toMatchObject(CONFLICT);
  });
});

describe("daftar anggota", () => {
  it("anggota dan pengelola dapat melihat; non-anggota 404; pembuat ditandai dan tampil pertama", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const c = await createChannel(fx.mgr, { name: "Tim G", memberIds: [fx.emp1.userId, fx.emp3.userId] });
    const asMember = await listChannelMembers(fx.emp1, c.id);
    expect(asMember).toMatchObject({ canManage: false, archived: false });
    expect(asMember.members.map((m) => [m.name, m.isCreator]).slice(0, 1)).toEqual([["Maya Manajer", true]]);
    expect(asMember.members).toHaveLength(3);
    expect((await listChannelMembers(fx.mgr, c.id)).canManage).toBe(true);
    expect((await listChannelMembers(fx.hr, c.id)).canManage).toBe(true);                     // HR dapat melihat karena mengelola
    expect(await fail(listChannelMembers(fx.emp2, c.id))).toMatchObject(NOT_FOUND);
    expect(await fail(listChannelMembers(fx.emp2, randomUUID()))).toMatchObject(NOT_FOUND);
  });
});

describe("arsip dan pulihkan", () => {
  it("diarsipkan: hilang dari daftar semua anggota; dipulihkan: kembali; hanya pengelola; tercatat di audit", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const c = await createChannel(fx.mgr, { name: "Tim H", memberIds: [fx.emp1.userId] });
    await setChannelArchived(fx.mgr, c.id, { archived: true });
    expect(await titles(fx.emp1)).not.toContain("Tim H");
    expect(await titles(fx.mgr)).not.toContain("Tim H");
    expect((await listChannelsAdmin(fx.mgr)).find((x) => x.id === c.id)).toMatchObject({ archived: true, canManage: true });   // tetap ada di "Kelola kanal" untuk dipulihkan
    expect(await fail(setChannelArchived(fx.emp1, c.id, { archived: false }))).toMatchObject(FORBIDDEN);
    await setChannelArchived(fx.hr, c.id, { archived: false });                                // HR memulihkan kanal Manajer
    expect(await titles(fx.emp1)).toContain("Tim H");
    expect(await audit("chat.channel_archive")).toBe(1);
    expect(await audit("chat.channel_restore")).toBe(1);
  });
  it("daftar 'Kelola kanal': Staf ditolak; Manajer hanya kanal buatannya; HR/Direktur semua termasuk Umum (tidak dapat dikelola) dan yang diarsipkan", async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const mine = await createChannel(fx.mgr, { name: "Tim I" });
    const theirs = await createChannel(fx.hr, { name: "Tim HR I" });
    await setChannelArchived(fx.hr, theirs.id, { archived: true });
    await listRooms(fx.emp1);   // memastikan Umum ada
    expect(await fail(listChannelsAdmin(fx.emp1))).toMatchObject(FORBIDDEN);
    expect((await listChannelsAdmin(fx.mgr)).map((c) => c.name)).toEqual(["Tim I"]);
    const all = await listChannelsAdmin(fx.hr);
    expect(all.map((c) => c.name).sort()).toEqual(["Tim HR I", "Tim I", "Umum"].sort());
    expect(all.find((c) => c.name === "Umum")).toMatchObject({ general: true, canManage: false });
    expect(all.find((c) => c.id === theirs.id)).toMatchObject({ archived: true, canManage: true, createdByName: fx.hr.name });
    expect(all.find((c) => c.id === mine.id)).toMatchObject({ archived: false, members: 1 });
    expect((await listChannelsAdmin(fx.superAdmin)).length).toBe(3);
  });
});

describe("pemeriksaan kanal terbatas oleh Direktur", () => {
  const setup = async () => {
    await asManager(fx.mgr, fx.mgrEmp);
    const c = await createChannel(fx.mgr, { name: "Rahasia Tim", memberIds: [fx.emp1.userId] });
    await say(fx.mgr, c.id, "Isi kanal yang tidak boleh masuk audit");
    return c;
  };
  it("Direktur membaca isi kanal tanpa menjadi anggota, baca-saja; tidak masuk daftar/lencana/sinkron dirinya", async () => {
    const c = await setup();
    const before = { members: await prisma.chatMember.count({ where: { roomId: c.id } }), notifs: await prisma.notification.count(), deliveries: await prisma.notificationDelivery.count() };
    const page = await listMessages(fx.superAdmin, c.id);
    expect(page.items.map((m) => m.body)).toEqual(["Isi kanal yang tidak boleh masuk audit"]);
    expect(await getRoom(fx.superAdmin, c.id)).toMatchObject({ auditView: true, kind: "CHANNEL", title: "Rahasia Tim", canPost: false, canManage: false, restricted: true, memberCount: 2 });
    expect(await fail(say(fx.superAdmin, c.id, "Direktur menulis"))).toMatchObject(FORBIDDEN);
    expect(await fail(reportMessage(fx.superAdmin, page.items[0]!.id, {}))).toMatchObject(FORBIDDEN);
    // Tidak ditambahkan sebagai anggota, tidak mengubah anggota lain, dan TIDAK ada pemberitahuan/push ke siapa pun.
    expect(await prisma.chatMember.count({ where: { roomId: c.id } })).toBe(before.members);
    expect(await prisma.chatMember.count({ where: { roomId: c.id, userId: fx.superAdmin.userId } })).toBe(0);
    expect(await prisma.notification.count()).toBe(before.notifs);
    expect(await prisma.notificationDelivery.count()).toBe(before.deliveries);
    expect(pushes).toHaveLength(0);
    expect(await titles(fx.superAdmin)).not.toContain("Rahasia Tim");
    expect((await getSync(fx.superAdmin)).rooms.some((r) => r.id === c.id)).toBe(false);
    expect(await chatUnreadTotal(fx.superAdmin)).toBe(0);
  });
  it("Audit Log: satu catatan per kanal per 24 jam, tanpa isi pesan; membuka sebagai anggota tidak dicatat", async () => {
    const c = await setup();
    await listMessages(fx.superAdmin, c.id); await listMessages(fx.superAdmin, c.id);
    const rows = await prisma.auditLog.findMany({ where: { action: "chat.channel_audit_read" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: fx.superAdmin.userId, entityId: c.id });
    expect(JSON.stringify(rows, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain("tidak boleh masuk audit");
    expect(rows[0]!.summary).toContain("Rahasia Tim");
    await listMessages(fx.emp1, c.id);                                  // anggota biasa: bukan pemeriksaan
    expect(await audit("chat.channel_audit_read")).toBe(1);
    // Direktur yang MENJADI anggota (mis. pembuat) membaca seperti biasa — tidak dicatat sebagai pemeriksaan.
    const own = await createChannel(fx.superAdmin, { name: "Kanal Direksi" });
    await listMessages(fx.superAdmin, own.id);
    expect(await audit("chat.channel_audit_read")).toBe(1);
  });
  it("hanya Direktur: HR, Manajer pembuat lain, dan karyawan non-anggota tetap 404; kanal Umum tidak termasuk pemeriksaan", async () => {
    const c = await setup();
    for (const who of [fx.hr, fx.emp2, fx.emp3, fx.loner]) {
      expect(await fail(listMessages(who, c.id)), who.name).toMatchObject(NOT_FOUND);
      expect(await fail(getRoom(who, c.id)), who.name).toMatchObject(NOT_FOUND);
      expect(await fail(listRestrictedChannelsForAudit(who)), who.name).toMatchObject(FORBIDDEN);
    }
    const audited = await listRestrictedChannelsForAudit(fx.superAdmin);
    expect(audited.map((a) => a.name)).toEqual(["Rahasia Tim"]);
    expect(audited[0]).toMatchObject({ archived: false, members: 2, messages: 1 });
    expect((await listRestrictedChannelsForAudit(fx.superAdmin, { q: "rahasia" })).length).toBe(1);
    expect((await listRestrictedChannelsForAudit(fx.superAdmin, { q: "tidak-ada" })).length).toBe(0);
  });
  it("kanal diarsipkan tetap dapat diperiksa (baca-saja); kanal milik Direktur sendiri tidak muncul di daftar pemeriksaan", async () => {
    const c = await setup();
    await setChannelArchived(fx.mgr, c.id, { archived: true });
    expect((await listMessages(fx.superAdmin, c.id)).items).toHaveLength(1);
    expect((await listRestrictedChannelsForAudit(fx.superAdmin)).find((a) => a.id === c.id)).toMatchObject({ archived: true });
    await createChannel(fx.superAdmin, { name: "Kanal Direksi" });
    expect((await listRestrictedChannelsForAudit(fx.superAdmin)).map((a) => a.name)).not.toContain("Kanal Direksi");
  });
});

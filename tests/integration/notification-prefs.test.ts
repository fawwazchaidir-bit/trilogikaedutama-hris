/**
 * Pilihan jenis notifikasi desktop per pengguna & per peran: daftar yang relevan bagi peran, bawaan menurut peran, simpan hanya selisih, jenis terkunci,
 * gerbang saat antre dan saat kirim, obrolan, dan contoh notifikasi per jenis.
 */
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { b64u, generateVapidKeys } from "@/lib/webpush";
import { resetDb } from "../helpers/db";
import { seedTraining, type TrainingFixtures } from "../helpers/training";
import { setTransportsForTest } from "@/server/notify/transports";
import { processDeliveries } from "@/server/notify/deliveries";
import { notifyUsers } from "@/server/services/notifications";
import { getDesktopPrefs, resetDesktopPrefs, updateDesktopPrefs } from "@/server/services/notification-prefs";
import { subscribePush } from "@/server/services/push";
import { sendTestNotification } from "@/server/services/account";
import { getOrCreateDirect } from "@/server/services/chat/rooms";
import { sendMessage } from "@/server/services/chat/messages";
import { randomUUID } from "node:crypto";

const vapid = generateVapidKeys();
process.env.WEB_PUSH_PUBLIC_KEY = vapid.publicKey;
process.env.WEB_PUSH_PRIVATE_KEY = vapid.privateKey;
process.env.WEB_PUSH_SUBJECT = "mailto:admin@trilogika.test";

const sent: { endpoint: string; title: string; body: string; href: string; tag?: string; urgent?: boolean }[] = [];
let fx: TrainingFixtures;
beforeEach(async () => {
  await resetDb();
  fx = await seedTraining();
  sent.length = 0;
  setTransportsForTest({ push: async (t, m) => { sent.push({ endpoint: t.endpoint, ...m }); } });
});
afterEach(() => setTransportsForTest(null));

const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const keys = () => { const k = generateVapidKeys(); return { p256dh: k.publicKey, auth: b64u.enc(Buffer.alloc(16, 5)) }; };
const sub = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}-${"x".repeat(30)}`, keys: keys() });
const notify = (a: Actor, type: string, title = "Judul") => prisma.$transaction(async (tx) => { await notifyUsers(tx, [a.userId], { type, title, body: "Isi", href: "/x" }); });
const pushRows = (a: Actor) => prisma.notificationDelivery.findMany({ where: { userId: a.userId, channel: "PUSH" }, orderBy: { id: "asc" } });
const types = (d: Awaited<ReturnType<typeof getDesktopPrefs>>) => new Set(d.groups.flatMap((g) => g.items.map((i) => i.type)));

describe("daftar dipisah menurut peran", () => {
  it("Staf, Admin/HR, dan Direktur melihat jenis yang berbeda; angka ringkasan konsisten", async () => {
    const [emp, hr, dir] = await Promise.all([getDesktopPrefs(fx.emp1), getDesktopPrefs(fx.hr), getDesktopPrefs(fx.superAdmin)]);
    expect([emp.role, hr.role, dir.role]).toEqual(["EMPLOYEE", "HR_ADMIN", "SUPER_ADMIN"]);
    expect(types(emp).has("payslip.issued")).toBe(true);
    expect(types(emp).has("payroll.submitted")).toBe(false);
    expect(types(emp).has("profile.request")).toBe(false);
    expect(types(hr).has("profile.request")).toBe(true);
    expect(types(hr).has("payroll.submitted")).toBe(false);
    expect(types(dir).has("payroll.submitted")).toBe(true);
    expect(types(dir).has("settlement.submitted")).toBe(true);
    for (const d of [emp, hr, dir]) {
      expect(d.enabled).toBe(d.groups.reduce((n, g) => n + g.enabled, 0));
      expect(d.total).toBe(d.groups.reduce((n, g) => n + g.total, 0));
    }
    expect(hr.groups.flatMap((g) => g.items).find((i) => i.type === "employee.birthday")).toMatchObject({ enabled: true, defaultEnabled: true });
    expect(dir.groups.flatMap((g) => g.items).find((i) => i.type === "employee.birthday")).toMatchObject({ enabled: false, defaultEnabled: false });
  });
});

describe("menyimpan pilihan", () => {
  it("hanya selisih dari bawaan yang disimpan; kembali ke bawaan menghapus baris; ada jejak audit", async () => {
    const d = await updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: false }, { type: "payslip.issued", enabled: true }] });
    const item = (t: string) => d.groups.flatMap((g) => g.items).find((i) => i.type === t)!;
    expect(item("leave.reviewed")).toMatchObject({ enabled: false, isDefault: false });
    expect(item("payslip.issued")).toMatchObject({ enabled: true, isDefault: true });   // sama dengan bawaan → tidak disimpan
    expect(await prisma.notificationPreference.count({ where: { userId: fx.emp1.userId } })).toBe(1);
    expect(d.customized).toBe(1);
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: true }] });
    expect(await prisma.notificationPreference.count({ where: { userId: fx.emp1.userId } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "account.notify_prefs.update" } })).toBe(2);
  });
  it("pilihan tiap pengguna terpisah (tidak bocor ke pengguna lain)", async () => {
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: false }] });
    const other = (await getDesktopPrefs(fx.emp2)).groups.flatMap((g) => g.items).find((i) => i.type === "leave.reviewed")!;
    expect(other.enabled).toBe(true);
  });
  it("menolak jenis tak dikenal, jenis yang bukan untuk peran, duplikat, mematikan jenis keamanan, dan permintaan kosong", async () => {
    expect((await fail(updateDesktopPrefs(fx.emp1, { changes: [{ type: "jenis.ngawur", enabled: false }] })))?.status).toBe(422);
    expect((await fail(updateDesktopPrefs(fx.emp1, { changes: [{ type: "payroll.submitted", enabled: false }] })))?.status).toBe(422);   // khusus Direktur
    expect((await fail(updateDesktopPrefs(fx.hr, { changes: [{ type: "payroll.submitted", enabled: false }] })))?.status).toBe(422);
    expect((await fail(updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: false }, { type: "leave.reviewed", enabled: true }] })))?.status).toBe(422);
    expect((await fail(updateDesktopPrefs(fx.emp1, { changes: [{ type: "auth.password_changed", enabled: false }] })))?.message).toContain("tidak dapat dimatikan");
    expect((await fail(updateDesktopPrefs(fx.emp1, { changes: [] })))?.status).toBe(422);
    expect(await prisma.notificationPreference.count()).toBe(0);
    expect((await updateDesktopPrefs(fx.superAdmin, { changes: [{ type: "payroll.submitted", enabled: false }] })).customized).toBe(1);   // Direktur boleh
  });
  it("kembalikan ke bawaan: per kategori atau semua", async () => {
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: false }, { type: "payslip.issued", enabled: false }] });
    expect((await resetDesktopPrefs(fx.emp1, { category: "pengajuan" })).customized).toBe(1);   // slip (gaji) tetap diubah
    expect((await fail(resetDesktopPrefs(fx.emp1, { category: "ngawur" })))?.status).toBe(422);
    expect((await resetDesktopPrefs(fx.emp1, {})).customized).toBe(0);
    expect(await prisma.notificationPreference.count()).toBe(0);
  });
});

describe("gerbang saat antre", () => {
  it("jenis yang dimatikan tidak diantrekan ke perangkat; jenis lain tetap; notifikasi dalam aplikasi tetap dibuat", async () => {
    await subscribePush(fx.emp1, sub(1));
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: false }] });
    await notify(fx.emp1, "leave.reviewed");
    await notify(fx.emp1, "payslip.issued");
    const rows = await pushRows(fx.emp1);
    expect(rows).toHaveLength(1);
    expect(await prisma.notification.count({ where: { userId: fx.emp1.userId } })).toBe(2);   // lonceng tidak terpengaruh
    await processDeliveries();
    expect(sent.map((s) => s.title)).toEqual(["Judul"]);
  });
  it("bawaan menurut peran: ulang tahun terkirim ke Admin/HR tetapi tidak ke Direktur, kecuali Direktur menghidupkannya", async () => {
    await subscribePush(fx.hr, sub(2)); await subscribePush(fx.superAdmin, sub(3));
    await notify(fx.hr, "employee.birthday"); await notify(fx.superAdmin, "employee.birthday");
    expect(await pushRows(fx.hr)).toHaveLength(1);
    expect(await pushRows(fx.superAdmin)).toHaveLength(0);
    await updateDesktopPrefs(fx.superAdmin, { changes: [{ type: "employee.birthday", enabled: true }] });
    await notify(fx.superAdmin, "employee.birthday");
    expect(await pushRows(fx.superAdmin)).toHaveLength(1);
  });
  it("jenis keamanan terkunci tetap terkirim walau ada baris pilihan mati; jenis tak dikenal tetap terkirim", async () => {
    await subscribePush(fx.emp1, sub(4));
    await prisma.notificationPreference.create({ data: { userId: fx.emp1.userId, type: "auth.password_changed", desktop: false } });
    await notify(fx.emp1, "auth.password_changed");
    await notify(fx.emp1, "jenis.baru.belum.terdaftar");
    expect(await pushRows(fx.emp1)).toHaveLength(2);
  });
  it("tanpa perangkat tidak ada antrean push; pilihan satu pengguna tidak memengaruhi penerima lain pada pemanggilan yang sama", async () => {
    await subscribePush(fx.emp1, sub(5)); await subscribePush(fx.emp2, sub(6));
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "payslip.issued", enabled: false }] });
    await prisma.$transaction(async (tx) => { await notifyUsers(tx, [fx.emp1.userId, fx.emp2.userId, fx.emp3.userId], { type: "payslip.issued", title: "Slip", body: "x", href: "/slip-saya" }); });
    expect(await pushRows(fx.emp1)).toHaveLength(0);
    expect(await pushRows(fx.emp2)).toHaveLength(1);
    expect(await pushRows(fx.emp3)).toHaveLength(0);   // tanpa perangkat
  });
});

describe("gerbang saat kirim & muatan", () => {
  it("dimatikan SETELAH antrean dibuat → dilewati (tidak terkirim) dengan alasan jelas", async () => {
    await subscribePush(fx.emp1, sub(7));
    await notify(fx.emp1, "leave.reviewed");
    expect(await pushRows(fx.emp1)).toHaveLength(1);
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: false }] });
    expect(await processDeliveries()).toMatchObject({ skipped: 1, sent: 0 });
    expect(sent).toHaveLength(0);
    expect((await pushRows(fx.emp1))[0]).toMatchObject({ status: "SKIPPED", lastError: "Jenis notifikasi dimatikan pengguna" });
  });
  it("jenis mendesak membawa penanda `urgent`; jenis biasa tidak", async () => {
    await subscribePush(fx.hr, sub(8));
    await notify(fx.hr, "document.contract_expiring", "Kontrak berakhir");
    await notify(fx.hr, "payslip.issued", "Slip");
    await processDeliveries();
    expect(sent.find((s) => s.title === "Kontrak berakhir")?.urgent).toBe(true);
    expect(sent.find((s) => s.title === "Slip")?.urgent).toBeUndefined();
  });
});

describe("obrolan", () => {
  it("push obrolan mengikuti pilihan: 'pesan baru' dimatikan tidak diberi push, tetapi disebut (@) tetap bila 'disebut' hidup", async () => {
    await subscribePush(fx.emp2, sub(9));
    const room = (await getOrCreateDirect(fx.emp1, { userId: fx.emp2.userId })).id;
    await updateDesktopPrefs(fx.emp2, { changes: [{ type: "chat.message", enabled: false }] });
    await sendMessage(fx.emp1, room, { body: "halo biasa", clientMsgId: randomUUID() });
    expect(await pushRows(fx.emp2)).toHaveLength(0);
    await sendMessage(fx.emp1, room, { body: `@[Budi](${fx.emp2.userId}) penting`, clientMsgId: randomUUID() });
    expect(await pushRows(fx.emp2)).toHaveLength(1);
    await updateDesktopPrefs(fx.emp2, { changes: [{ type: "chat.mention", enabled: false }] });
    await prisma.chatMember.updateMany({ where: { userId: fx.emp2.userId }, data: { lastPushAt: null } });
    await sendMessage(fx.emp1, room, { body: `@[Budi](${fx.emp2.userId}) lagi`, clientMsgId: randomUUID() });
    expect(await pushRows(fx.emp2)).toHaveLength(1);   // sebutan dimatikan → tidak bertambah
  });
});

describe("contoh notifikasi per jenis", () => {
  it("mengirim contoh jenis tertentu (judul memuat nama jenis, tanpa memandang pilihan); jenis bukan untuk peran → 422", async () => {
    await subscribePush(fx.emp1, sub(10));
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: false }] });
    await sendTestNotification(fx.emp1, { channel: "PUSH", type: "leave.reviewed" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.title).toContain("Contoh: Keputusan pengajuan cuti/izin/sakit Anda");
    expect(sent[0]!.body).toContain("bukan peristiwa nyata");
    expect((await fail(sendTestNotification(fx.emp1, { channel: "PUSH", type: "payroll.submitted" })))?.status).toBe(422);
    expect((await fail(sendTestNotification(fx.emp1, { channel: "EMAIL", type: "leave.reviewed" })))?.status).toBe(422);
  });
});

/**
 * Bawaan notifikasi per peran yang disetel Direktur (desktop + email): izin, validasi, hanya-selisih, audit, pengaruh ke antrean dan pengiriman
 * (email difilter per jenis; desktop mengikuti bawaan Direktur kecuali pengguna menyimpang), jenis terkunci, dan kartu pengguna.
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
import { getDesktopPrefs, updateDesktopPrefs } from "@/server/services/notification-prefs";
import { getRoleDefaults, resetRoleDefaults, updateRoleDefaults } from "@/server/services/notification-defaults";
import { subscribePush } from "@/server/services/push";

const vapid = generateVapidKeys();
process.env.WEB_PUSH_PUBLIC_KEY = vapid.publicKey;
process.env.WEB_PUSH_PRIVATE_KEY = vapid.privateKey;
process.env.WEB_PUSH_SUBJECT = "mailto:admin@trilogika.test";

const pushed: { title: string }[] = [];
const mailed: { to: string; subject: string }[] = [];
let fx: TrainingFixtures;
beforeEach(async () => {
  await resetDb();
  fx = await seedTraining();
  pushed.length = 0; mailed.length = 0;
  setTransportsForTest({ push: async (_t, m) => { pushed.push({ title: m.title }); }, email: async (m) => { mailed.push({ to: m.to, subject: m.subject }); } });
});
afterEach(() => setTransportsForTest(null));

const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const keys = () => { const k = generateVapidKeys(); return { p256dh: k.publicKey, auth: b64u.enc(Buffer.alloc(16, 5)) }; };
const sub = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}-${"y".repeat(30)}`, keys: keys() });
const notify = (a: Actor, type: string, title = "Judul") => prisma.$transaction(async (tx) => { await notifyUsers(tx, [a.userId], { type, title, body: "Isi", href: "/x" }); });
const emailRows = (a: Actor) => prisma.notificationDelivery.findMany({ where: { userId: a.userId, channel: "EMAIL" }, orderBy: { id: "asc" } });
const pushRows = (a: Actor) => prisma.notificationDelivery.findMany({ where: { userId: a.userId, channel: "PUSH" }, orderBy: { id: "asc" } });
const cell = (d: Awaited<ReturnType<typeof getRoleDefaults>>, role: string, type: string) => d.roles.find((r) => r.role === role)!.groups.flatMap((g) => g.items).find((i) => i.type === type)!;
const email = (role: "EMPLOYEE" | "HR_ADMIN" | "SUPER_ADMIN", type: string, enabled: boolean) => ({ role, type, channel: "EMAIL" as const, enabled });
const desktop = (role: "EMPLOYEE" | "HR_ADMIN" | "SUPER_ADMIN", type: string, enabled: boolean) => ({ role, type, channel: "DESKTOP" as const, enabled });

describe("izin: hanya Direktur", () => {
  it("HR, Staf ditolak 403 untuk baca, ubah, dan kembalikan; Direktur boleh; tidak ada efek samping", async () => {
    for (const who of [fx.hr, fx.emp1]) {
      expect((await fail(getRoleDefaults(who)))?.status).toBe(403);
      expect((await fail(updateRoleDefaults(who, { changes: [email("EMPLOYEE", "payslip.issued", false)] })))?.status).toBe(403);
      expect((await fail(resetRoleDefaults(who, {})))?.status).toBe(403);
    }
    expect(await prisma.notificationRoleDefault.count()).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "settings.notification_defaults" } } })).toBe(0);
    expect((await getRoleDefaults(fx.superAdmin)).roles.map((r) => r.role)).toEqual(["SUPER_ADMIN", "HR_ADMIN", "EMPLOYEE"]);
  });
});

describe("matriks & penyimpanan", () => {
  it("matriks memuat hanya jenis yang relevan per peran, bawaan email katalog, dan jenis obrolan tak berlaku untuk email", async () => {
    const d = await getRoleDefaults(fx.superAdmin);
    expect(cell(d, "SUPER_ADMIN", "payroll.submitted")).toBeDefined();
    expect(d.roles.find((r) => r.role === "EMPLOYEE")!.groups.flatMap((g) => g.items).some((i) => i.type === "payroll.submitted")).toBe(false);
    expect(cell(d, "EMPLOYEE", "training.task.comment").email).toMatchObject({ enabled: false, catalogDefault: false, isCustom: false, applicable: true });
    expect(cell(d, "EMPLOYEE", "payslip.issued").email).toMatchObject({ enabled: true, applicable: true });
    expect(cell(d, "EMPLOYEE", "chat.message").email).toMatchObject({ applicable: false, enabled: false });
    expect(cell(d, "EMPLOYEE", "chat.message").desktop).toMatchObject({ applicable: true, enabled: true });
    expect(cell(d, "EMPLOYEE", "auth.password_changed").email).toMatchObject({ enabled: true, locked: true });
    expect(d.roles.find((r) => r.role === "EMPLOYEE")!.accountCount).toBeGreaterThan(1);
    expect(typeof d.emailAvailable).toBe("boolean");
  });
  it("hanya selisih dari katalog yang disimpan; kembali ke nilai katalog menghapus baris; ringkasan 'diubah' konsisten; satu audit per simpan", async () => {
    const d = await updateRoleDefaults(fx.superAdmin, { changes: [email("EMPLOYEE", "payslip.issued", false), email("EMPLOYEE", "leave.reviewed", true), desktop("EMPLOYEE", "leave.reviewed", false)] });
    expect(await prisma.notificationRoleDefault.count()).toBe(2);   // leave.reviewed email=true sama dengan katalog → tidak disimpan
    expect(cell(d, "EMPLOYEE", "payslip.issued").email).toMatchObject({ enabled: false, isCustom: true, catalogDefault: true });
    expect(cell(d, "EMPLOYEE", "leave.reviewed").desktop).toMatchObject({ enabled: false, isCustom: true });
    expect(d.roles.find((r) => r.role === "EMPLOYEE")!.customized).toBe(2);
    expect(d.roles.find((r) => r.role === "HR_ADMIN")!.customized).toBe(0);
    const audit = await prisma.auditLog.findMany({ where: { action: "settings.notification_defaults_update" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actorId).toBe(fx.superAdmin.userId);
    await updateRoleDefaults(fx.superAdmin, { changes: [email("EMPLOYEE", "payslip.issued", true)] });   // kembali ke katalog
    expect(await prisma.notificationRoleDefault.count()).toBe(1);
    expect(await prisma.notificationRoleDefault.findFirst({ where: { type: "payslip.issued" } })).toBeNull();
    // perubahan yang tidak mengubah apa pun tidak menambah audit
    const before = await prisma.auditLog.count({ where: { action: "settings.notification_defaults_update" } });
    await updateRoleDefaults(fx.superAdmin, { changes: [email("EMPLOYEE", "payslip.issued", true)] });
    expect(await prisma.auditLog.count({ where: { action: "settings.notification_defaults_update" } })).toBe(before);
  });
  it("menolak: jenis tak dikenal, jenis bukan untuk peran itu, email untuk obrolan, mematikan jenis keamanan, duplikat, kosong, dan peran/saluran ngawur", async () => {
    const bad = (c: unknown) => fail(updateRoleDefaults(fx.superAdmin, { changes: [c] }));
    expect((await bad(desktop("EMPLOYEE", "jenis.ngawur", false)))?.status).toBe(422);
    expect((await bad(desktop("EMPLOYEE", "payroll.submitted", false)))?.status).toBe(422);        // khusus Direktur
    expect((await bad(email("EMPLOYEE", "chat.message", true)))?.message).toContain("tidak dikirim lewat email");
    expect((await bad(email("EMPLOYEE", "auth.password_changed", false)))?.message).toContain("tidak dapat dimatikan");
    expect((await bad(desktop("HR_ADMIN", "employee.bank_changed", false)))?.message).toContain("tidak dapat dimatikan");
    expect((await bad({ role: "MAGANG", type: "leave.reviewed", channel: "EMAIL", enabled: false }))?.status).toBe(422);
    expect((await bad({ role: "EMPLOYEE", type: "leave.reviewed", channel: "WHATSAPP", enabled: false }))?.status).toBe(422);
    expect((await fail(updateRoleDefaults(fx.superAdmin, { changes: [email("EMPLOYEE", "leave.reviewed", false), email("EMPLOYEE", "leave.reviewed", true)] })))?.status).toBe(422);
    expect((await fail(updateRoleDefaults(fx.superAdmin, { changes: [] })))?.status).toBe(422);
    expect(await prisma.notificationRoleDefault.count()).toBe(0);
    expect((await updateRoleDefaults(fx.superAdmin, { changes: [email("EMPLOYEE", "auth.password_changed", true)] })).roles.find((r) => r.role === "EMPLOYEE")!.customized).toBe(0);   // menghidupkan terkunci = tak berubah
  });
  it("kembalikan ke bawaan sistem: per peran, per saluran, atau semua; audit hanya bila ada yang dihapus", async () => {
    await updateRoleDefaults(fx.superAdmin, { changes: [email("EMPLOYEE", "payslip.issued", false), desktop("EMPLOYEE", "leave.reviewed", false), email("HR_ADMIN", "payslip.issued", false)] });
    expect((await resetRoleDefaults(fx.superAdmin, { role: "EMPLOYEE", channel: "EMAIL" })).roles.map((r) => [r.role, r.customized])).toEqual([["SUPER_ADMIN", 0], ["HR_ADMIN", 1], ["EMPLOYEE", 1]]);
    expect((await resetRoleDefaults(fx.superAdmin, { role: "HR_ADMIN" })).roles.find((r) => r.role === "HR_ADMIN")!.customized).toBe(0);
    expect(await prisma.notificationRoleDefault.count()).toBe(1);
    await resetRoleDefaults(fx.superAdmin, {});
    expect(await prisma.notificationRoleDefault.count()).toBe(0);
    const n = await prisma.auditLog.count({ where: { action: "settings.notification_defaults_reset" } });
    await resetRoleDefaults(fx.superAdmin, {});
    expect(await prisma.auditLog.count({ where: { action: "settings.notification_defaults_reset" } })).toBe(n);
    expect((await fail(resetRoleDefaults(fx.superAdmin, { role: "MAGANG" })))?.status).toBe(422);
  });
});

describe("email: hanya jenis yang dipilih yang diantrekan dan dikirim", () => {
  it("bawaan katalog: jenis penting diemail, jenis informatif tidak; lonceng tetap dibuat untuk keduanya", async () => {
    await notify(fx.emp1, "payslip.issued", "Slip");
    await notify(fx.emp1, "training.task.comment", "Komentar");
    expect((await emailRows(fx.emp1)).map((r) => r.subject)).toEqual([expect.stringContaining("Slip")]);
    expect(await prisma.notification.count({ where: { userId: fx.emp1.userId } })).toBe(2);
    await processDeliveries();
    expect(mailed).toHaveLength(1);
    expect(mailed[0]!.subject).toContain("Slip");
  });
  it("Direktur mematikan satu jenis email untuk satu peran: peran itu tidak diemail, peran lain tetap; menghidupkan jenis yang mati membuatnya diemail", async () => {
    await updateRoleDefaults(fx.superAdmin, { changes: [email("EMPLOYEE", "payslip.issued", false), email("EMPLOYEE", "training.task.comment", true)] });
    await notify(fx.emp1, "payslip.issued"); await notify(fx.emp1, "training.task.comment"); await notify(fx.hr, "payslip.issued");
    expect((await emailRows(fx.emp1)).map((r) => r.subject).length).toBe(1);
    expect((await emailRows(fx.emp1))[0]!.subject).toContain("Judul");
    expect(await emailRows(fx.hr)).toHaveLength(1);
    const comment = await prisma.notification.findFirstOrThrow({ where: { userId: fx.emp1.userId, type: "training.task.comment" } });
    expect(await prisma.notificationDelivery.count({ where: { notificationId: comment.id, channel: "EMAIL" } })).toBe(1);
    const slip = await prisma.notification.findFirstOrThrow({ where: { userId: fx.emp1.userId, type: "payslip.issued" } });
    expect(await prisma.notificationDelivery.count({ where: { notificationId: slip.id, channel: "EMAIL" } })).toBe(0);
  });
  it("sakelar email pribadi tetap berlaku (dimatikan → tak ada email walau jenisnya dipilih)", async () => {
    await prisma.user.update({ where: { id: fx.emp1.userId }, data: { notifyEmail: false } });
    await notify(fx.emp1, "payslip.issued");
    expect(await emailRows(fx.emp1)).toHaveLength(0);
  });
  it("jenis keamanan selalu diemail walau ada baris setelan mati (mis. data lama/manipulasi langsung)", async () => {
    await prisma.notificationRoleDefault.create({ data: { role: "EMPLOYEE", type: "auth.password_changed", channel: "EMAIL", enabled: false } });
    await notify(fx.emp1, "auth.password_changed", "Password diubah");
    expect(await emailRows(fx.emp1)).toHaveLength(1);
  });
  it("dimatikan SETELAH antrean dibuat → dilewati dengan alasan jelas; email tanpa baris notifikasi (uji) tidak terpengaruh", async () => {
    await notify(fx.emp1, "payslip.issued", "Slip");
    expect(await emailRows(fx.emp1)).toHaveLength(1);
    await updateRoleDefaults(fx.superAdmin, { changes: [email("EMPLOYEE", "payslip.issued", false)] });
    expect(await processDeliveries()).toMatchObject({ skipped: 1, sent: 0 });
    expect(mailed).toHaveLength(0);
    expect((await emailRows(fx.emp1))[0]).toMatchObject({ status: "SKIPPED", lastError: "Jenis notifikasi tidak dikirim lewat email (kebijakan lembaga)" });
    // baris tanpa notificationId (mis. email uji) tidak diperiksa terhadap kebijakan jenis
    await prisma.notificationDelivery.create({ data: { userId: fx.emp1.userId, channel: "EMAIL", toAddress: "budi@example.test", subject: "Uji", body: "isi" } });
    expect(await processDeliveries()).toMatchObject({ sent: 1 });
    expect(mailed.map((m) => m.subject)).toEqual(["Uji"]);
  });
  it("pesan obrolan tidak pernah diantrekan ke email", async () => {
    await notify(fx.emp1, "chat.message", "Pesan");
    expect(await emailRows(fx.emp1)).toHaveLength(0);
  });
});

describe("desktop: bawaan Direktur memengaruhi, pilihan pengguna tetap menang", () => {
  it("Direktur mematikan satu jenis desktop untuk satu peran: yang belum menyimpang tak lagi menerima; yang sudah memilih sendiri tetap; peran lain tak terpengaruh", async () => {
    await subscribePush(fx.emp1, sub(1)); await subscribePush(fx.emp2, sub(2)); await subscribePush(fx.hr, sub(3));
    await updateDesktopPrefs(fx.emp2, { changes: [{ type: "payslip.issued", enabled: true }] });   // sama dengan bawaan katalog → tersimpan sebagai "ikut bawaan"
    await updateRoleDefaults(fx.superAdmin, { changes: [desktop("EMPLOYEE", "payslip.issued", false)] });
    await notify(fx.emp1, "payslip.issued"); await notify(fx.emp2, "payslip.issued"); await notify(fx.hr, "payslip.issued");
    expect(await pushRows(fx.emp1)).toHaveLength(0);   // mengikuti bawaan baru
    expect(await pushRows(fx.emp2)).toHaveLength(0);   // tidak pernah menyimpang (barisnya dihapus) → ikut bawaan baru
    expect(await pushRows(fx.hr)).toHaveLength(1);
    // menyimpang dari bawaan Direktur: hidupkan sendiri → menang
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "payslip.issued", enabled: true }] });
    expect(await prisma.notificationPreference.count({ where: { userId: fx.emp1.userId, type: "payslip.issued", desktop: true } })).toBe(1);
    await notify(fx.emp1, "payslip.issued");
    expect(await pushRows(fx.emp1)).toHaveLength(1);
    // Direktur mengubah lagi: pilihan eksplisit pengguna tetap
    await updateRoleDefaults(fx.superAdmin, { changes: [desktop("EMPLOYEE", "payslip.issued", true)] });
    await updateRoleDefaults(fx.superAdmin, { changes: [desktop("EMPLOYEE", "payslip.issued", false)] });
    await notify(fx.emp1, "payslip.issued");
    expect(await pushRows(fx.emp1)).toHaveLength(2);
  });
  it("Direktur menghidupkan jenis yang mati di katalog (ulang tahun untuk Direktur sendiri)", async () => {
    await subscribePush(fx.superAdmin, sub(4));
    await notify(fx.superAdmin, "employee.birthday");
    expect(await pushRows(fx.superAdmin)).toHaveLength(0);
    await updateRoleDefaults(fx.superAdmin, { changes: [desktop("SUPER_ADMIN", "employee.birthday", true)] });
    await notify(fx.superAdmin, "employee.birthday");
    expect(await pushRows(fx.superAdmin)).toHaveLength(1);
  });
  it("dimatikan Direktur setelah antrean dibuat → dilewati saat kirim", async () => {
    await subscribePush(fx.emp1, sub(5));
    await notify(fx.emp1, "leave.reviewed");
    await updateRoleDefaults(fx.superAdmin, { changes: [desktop("EMPLOYEE", "leave.reviewed", false)] });
    expect(await processDeliveries()).toMatchObject({ skipped: 1, sent: 1 });   // desktop dilewati; email keputusan cuti tetap terkirim (bawaan hidup)
    expect(pushed).toHaveLength(0);
    expect(mailed).toHaveLength(1);
    expect((await pushRows(fx.emp1))[0]).toMatchObject({ status: "SKIPPED", lastError: "Jenis notifikasi dimatikan pengguna" });
  });
});

describe("kartu pengguna mencerminkan bawaan Direktur dan kebijakan email", () => {
  it("bawaan peran, penanda 'diubah', dan keterangan email mengikuti setelan Direktur; pilihan yang sama dengan bawaan baru dianggap mengikuti bawaan", async () => {
    await updateDesktopPrefs(fx.emp1, { changes: [{ type: "leave.reviewed", enabled: false }] });
    await updateRoleDefaults(fx.superAdmin, { changes: [desktop("EMPLOYEE", "leave.reviewed", false), email("EMPLOYEE", "payslip.issued", false), email("EMPLOYEE", "training.task.comment", true)] });
    const item = (d: Awaited<ReturnType<typeof getDesktopPrefs>>, t: string) => d.groups.flatMap((g) => g.items).find((i) => i.type === t)!;
    const mine = await getDesktopPrefs(fx.emp1);
    expect(item(mine, "leave.reviewed")).toMatchObject({ enabled: false, defaultEnabled: false, isDefault: true });   // pilihan sama dengan bawaan baru
    expect(item(mine, "payslip.issued")).toMatchObject({ email: false, enabled: true });
    expect(item(mine, "training.task.comment").email).toBe(true);
    expect(item(mine, "chat.message").email).toBeNull();
    expect(mine.customized).toBe(0);
    const hr = await getDesktopPrefs(fx.hr);
    expect(item(hr, "leave.reviewed")).toMatchObject({ enabled: true, defaultEnabled: true });
    expect(item(hr, "payslip.issued").email).toBe(true);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { runBirthdayReminders } from "@/server/services/hr-reminders";
import { listNotifications } from "@/server/services/notifications";
import { isoToDate } from "@/server/json";
import { makeEmployee, makeUser, resetDb, seedFixtures, type Fixtures } from "../helpers/db";

/** Pengingat ulang tahun H-7 ke HR dan Direktur. Tanggal-tanggal di bawah memakai zona Asia/Jakarta (APP_TIMEZONE tes). */
let fx: Fixtures;
const at = (iso: string) => new Date(`${iso}T09:00:00+07:00`);
const setBirth = (id: string, iso: string | null) => prisma.employee.update({ where: { id }, data: { birthDate: iso ? isoToDate(iso) : null, birthPlace: iso ? "Sleman" : null } });
const types = async (a: Parameters<typeof listNotifications>[0]) => (await listNotifications(a, 50)).items.filter((n) => n.type === "employee.birthday");

beforeEach(async () => { await resetDb(); fx = await seedFixtures(); });

describe("pengingat ulang tahun H-7", () => {
  it("tepat 7 hari sebelumnya: HR dan Direktur diberi tahu (dengan umur), karyawan lain tidak", async () => {
    await setBirth(fx.empIds[0]!, "1995-11-22");                                  // ulang tahun 22 Nov
    expect((await runBirthdayReminders(at("2026-11-14"))).sent).toBe(0);          // 8 hari lagi
    const r = await runBirthdayReminders(at("2026-11-15"));                       // 7 hari lagi
    expect(r).toMatchObject({ sent: 1, today: "2026-11-15" });
    for (const who of [fx.hr, fx.superAdmin]) {
      const n = await types(who);
      expect(n).toHaveLength(1);
      expect(n[0]!.title).toBe("Ayu Lestari berulang tahun 7 hari lagi");
      expect(n[0]!.body).toMatch(/genap 31 tahun/);
      expect(n[0]!.href).toBe(`/karyawan/${fx.empIds[0]}`);
    }
    expect(await types(fx.emp2)).toHaveLength(0);
    expect(await types(fx.emp3)).toHaveLength(0);
    expect((await runBirthdayReminders(at("2026-11-16"))).sent).toBe(0);          // 6 hari lagi: tidak lagi
  });

  it("idempoten: dijalankan berulang atau serentak tetap satu pengingat per karyawan per tahun", async () => {
    await setBirth(fx.empIds[0]!, "1995-11-22");
    await Promise.all(Array.from({ length: 5 }, () => runBirthdayReminders(at("2026-11-15"))));
    await runBirthdayReminders(at("2026-11-15"));
    expect(await types(fx.hr)).toHaveLength(1);
    expect(await types(fx.superAdmin)).toHaveLength(1);
    expect(await prisma.hrReminderLog.count({ where: { kind: "BIRTHDAY", subjectId: fx.empIds[0]!, periodKey: "2026" } })).toBe(1);
  });

  it("tahun berikutnya dikirim lagi (kunci per tahun)", async () => {
    await setBirth(fx.empIds[0]!, "1995-11-22");
    await runBirthdayReminders(at("2026-11-15"));
    expect((await runBirthdayReminders(at("2027-11-15"))).sent).toBe(1);
    expect(await types(fx.hr)).toHaveLength(2);
  });

  it("pergantian tahun: 28 Des mengingatkan ulang tahun 4 Jan tahun depan", async () => {
    await setBirth(fx.empIds[1]!, "1990-01-04");
    expect((await runBirthdayReminders(at("2026-12-28"))).sent).toBe(1);
    expect((await types(fx.hr))[0]!.body).toMatch(/4 Januari 2027.*genap 37 tahun/);
    expect(await prisma.hrReminderLog.count({ where: { periodKey: "2027" } })).toBe(1);
  });

  it("lahir 29 Februari: dirayakan 28 Feb pada tahun bukan kabisat (pengingat 21 Feb)", async () => {
    await setBirth(fx.empIds[2]!, "1996-02-29");
    expect((await runBirthdayReminders(at("2027-02-20"))).sent).toBe(0);
    expect((await runBirthdayReminders(at("2027-02-21"))).sent).toBe(1);
  });

  it("karyawan nonaktif, tanpa tanggal lahir, atau tidak berulang tahun minggu itu → tidak ada pengingat", async () => {
    await setBirth(fx.empIds[0]!, "1995-11-22");
    await prisma.employee.update({ where: { id: fx.empIds[0]! }, data: { isActive: false } });
    await setBirth(fx.empIds[1]!, null);
    await setBirth(fx.empIds[2]!, "1995-12-30");
    expect((await runBirthdayReminders(at("2026-11-15"))).sent).toBe(0);
    expect(await types(fx.hr)).toHaveLength(0);
  });

  it("orang yang berulang tahun tidak diberi tahu tentang ulang tahunnya sendiri (HR yang juga karyawan)", async () => {
    const e = await makeEmployee({ employeeNo: "TE-HR", fullName: "Maya Anggraini" });
    await prisma.employee.update({ where: { id: e.id }, data: { userId: fx.hr.userId, birthDate: isoToDate("1988-11-22") } });
    const hr2 = await makeUser("hr2@uji.test", "HR Dua", "HR_ADMIN");
    await runBirthdayReminders(at("2026-11-15"));
    expect(await types(fx.hr)).toHaveLength(0);       // dia sendiri tidak diberi tahu
    expect(await types(hr2)).toHaveLength(1);         // HR lain dan Direktur tetap
    expect(await types(fx.superAdmin)).toHaveLength(1);
  });

  it("tercatat di audit tanpa pelaku (tindakan sistem)", async () => {
    await setBirth(fx.empIds[0]!, "1995-11-22");
    await runBirthdayReminders(at("2026-11-15"));
    const a = await prisma.auditLog.findFirstOrThrow({ where: { action: "hr.birthday_reminder" } });
    expect(a.actorId).toBeNull();
    expect(a.entityId).toBe(fx.empIds[0]);
  });
});

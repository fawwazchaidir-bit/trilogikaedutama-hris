import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { createComponent, setComponentActive, updateComponent } from "@/server/services/components";
import { correctAttendance } from "@/server/services/attendance";
import { getBalance, grantAnnualQuota, setBalance, setLeavePolicy } from "@/server/services/leave";
import { isoToDate } from "@/server/json";
import { selfModificationBlocked } from "@/lib/permissions";
import { addAttendance, addComponent, resetDb, seedFixtures, type Fixtures } from "../helpers/db";
import { pinNow } from "../helpers/pin-now";

/**
 * M1 — pemisahan tugas: HR (Admin/HR) tidak boleh mengubah data penggajian/kehadiran/cuti DIRINYA SENDIRI; hanya Direktur (Super Admin) yang menyetelnya.
 * Sebelum perbaikan: HR yang juga karyawan dapat menambah komponen gaji Rp5.000.000, mengoreksi absensi, dan mengatur saldo cuti 40 hari untuk dirinya sendiri.
 * Tolok ukur keberhasilan tiap kasus: DITOLAK (FORBIDDEN) dan data TIDAK berubah (tidak ada baris baru, tidak ada audit "sukses").
 */
pinNow();

let fx: Fixtures;
let hrSelf: Actor;          // akun HR yang tertaut ke data karyawan (empIds[0])
let hrEmpId: string;
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const DATE = "2026-03-03";

beforeEach(async () => {
  await resetDb();
  fx = await seedFixtures();
  hrEmpId = fx.empIds[0];
  hrSelf = { ...fx.hr, employeeId: hrEmpId };
});

const comp = (employeeId: string, over: Record<string, unknown> = {}) => ({
  employeeId, category: "BASE_SALARY", name: "Gaji pokok", calc: "FIXED", amount: 5_000_000, recurrence: "RECURRING", effectiveFrom: "2026-01-01", effectiveTo: null, ...over,
});

describe("aturan murni selfModificationBlocked", () => {
  it("hanya memblokir non-Direktur yang menyasar karyawan dirinya sendiri", () => {
    expect(selfModificationBlocked("HR_ADMIN", "e1", "e1")).toBe(true);
    expect(selfModificationBlocked("EMPLOYEE", "e1", "e1")).toBe(true);
    expect(selfModificationBlocked("SUPER_ADMIN", "e1", "e1")).toBe(false);   // Direktur boleh
    expect(selfModificationBlocked("HR_ADMIN", "e1", "e2")).toBe(false);      // orang lain: urusan izin biasa
    expect(selfModificationBlocked("HR_ADMIN", null, "e1")).toBe(false);      // akun tanpa data karyawan tidak punya "diri sendiri"
  });
});

describe("komponen gaji", () => {
  it("HR tidak dapat menambah, mengubah, atau menonaktifkan komponen gajinya sendiri — dan tak ada baris/audit yang tercipta", async () => {
    const own = await addComponent(hrEmpId, fx.superAdmin.userId, { category: "BASE_SALARY", name: "Gaji pokok", amount: 3_000_000 });
    const before = await prisma.salaryComponent.count();
    const e1 = await fail(createComponent(hrSelf, comp(hrEmpId, { category: "INCENTIVE", name: "Bonus sendiri" })));
    expect(e1?.code).toBe("FORBIDDEN"); expect(e1?.message).toMatch(/Direktur/);
    const e2 = await fail(updateComponent(hrSelf, own.id, comp(hrEmpId, { amount: 50_000_000 })));
    expect(e2?.code).toBe("FORBIDDEN");
    const e3 = await fail(setComponentActive(hrSelf, own.id, false));
    expect(e3?.code).toBe("FORBIDDEN");
    expect(await prisma.salaryComponent.count()).toBe(before);
    const after = await prisma.salaryComponent.findUniqueOrThrow({ where: { id: own.id } });
    expect(Number(after.amount)).toBe(3_000_000); expect(after.isActive).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "component." } } })).toBe(0);
  });

  it("tidak bisa dilewati dengan memalsukan employeeId pada isian pembaruan (pemilik dibaca dari basis data)", async () => {
    const own = await addComponent(hrEmpId, fx.superAdmin.userId, { category: "BASE_SALARY", name: "Gaji pokok", amount: 3_000_000 });
    // isian menyebut karyawan LAIN, tetapi komponen yang diubah milik HR → tetap ditolak
    const e = await fail(updateComponent(hrSelf, own.id, comp(fx.empIds[1], { amount: 50_000_000 })));
    expect(e?.code).toBe("FORBIDDEN");
    expect(Number((await prisma.salaryComponent.findUniqueOrThrow({ where: { id: own.id } })).amount)).toBe(3_000_000);
  });

  it("HR tetap dapat mengelola komponen karyawan LAIN; Direktur dapat mengelola komponen HR", async () => {
    expect(await fail(createComponent(hrSelf, comp(fx.empIds[1])))).toBeNull();
    const c = await createComponent(fx.superAdmin, comp(hrEmpId, { amount: 7_000_000 }));
    expect(c.amount).toBe(7_000_000);
    expect(await fail(updateComponent({ ...fx.superAdmin, employeeId: hrEmpId }, c.id, comp(hrEmpId, { amount: 8_000_000 })))).toBeNull();   // Direktur yang juga karyawan: boleh atas dirinya
    expect(await fail(setComponentActive(fx.superAdmin, c.id, false))).toBeNull();
  });
});

describe("koreksi absensi", () => {
  it("HR tidak dapat mengoreksi atau menghapus absensinya sendiri (data & riwayat koreksi tidak berubah)", async () => {
    await addAttendance(hrEmpId, DATE, "09:30", "16:00");
    const body = { employeeId: hrEmpId, date: DATE, action: "set", checkIn: "08:00", checkOut: "16:00", reason: "Merasa tidak terlambat" };
    const e1 = await fail(correctAttendance(hrSelf, body));
    expect(e1?.code).toBe("FORBIDDEN"); expect(e1?.message).toMatch(/Direktur/);
    const e2 = await fail(correctAttendance(hrSelf, { employeeId: hrEmpId, date: DATE, action: "remove", reason: "Hapus catatan sendiri" }));
    expect(e2?.code).toBe("FORBIDDEN");
    const row = await prisma.attendance.findFirstOrThrow({ where: { employeeId: hrEmpId } });
    expect(row.checkInAt.toISOString()).toBe(new Date(`${DATE}T09:30:00+07:00`).toISOString());
    expect(await prisma.attendanceCorrection.count()).toBe(0);
  });

  it("HR tetap dapat mengoreksi absensi karyawan lain; Direktur dapat mengoreksi absensi HR", async () => {
    await addAttendance(fx.empIds[1], DATE, "09:30", "16:00");
    expect(await fail(correctAttendance(hrSelf, { employeeId: fx.empIds[1], date: DATE, action: "set", checkIn: "08:00", checkOut: "16:00", reason: "Lupa absen, terverifikasi atasan" }))).toBeNull();
    await addAttendance(hrEmpId, DATE, "09:30", "16:00");
    expect(await fail(correctAttendance(fx.superAdmin, { employeeId: hrEmpId, date: DATE, action: "set", checkIn: "08:05", checkOut: "16:00", reason: "Koreksi oleh Direktur" }))).toBeNull();
    expect(await prisma.attendanceCorrection.count({ where: { employeeId: hrEmpId } })).toBe(1);
  });
});

describe("saldo cuti & kebijakan cuti", () => {
  it("HR tidak dapat mengatur saldo cutinya sendiri (mis. 40 hari) maupun memberi kuota ke dirinya", async () => {
    const e1 = await fail(setBalance(hrSelf, { employeeId: hrEmpId, year: 2026, targetDays: 40, note: "Tambahan untuk saya" }));
    expect(e1?.code).toBe("FORBIDDEN"); expect(e1?.message).toMatch(/Direktur/);
    const e2 = await fail(grantAnnualQuota(hrSelf, { year: 2026, employeeId: hrEmpId }));
    expect(e2?.code).toBe("FORBIDDEN");
    const e3 = await fail(setLeavePolicy(hrSelf, hrEmpId, { quotaDays: 40, eligibleFrom: null, allowNegative: null, note: "Kuota khusus saya" }));
    expect(e3?.code).toBe("FORBIDDEN");
    expect(await prisma.leaveBalanceEntry.count({ where: { employeeId: hrEmpId } })).toBe(0);
    expect((await getBalance(fx.superAdmin, hrEmpId, 2026)).balance).toBe(0);
  });

  it("HR tetap dapat mengatur saldo karyawan lain; Direktur menyetel saldo HR", async () => {
    expect(await fail(setBalance(hrSelf, { employeeId: fx.empIds[1], year: 2026, targetDays: 12, note: "Saldo awal" }))).toBeNull();
    const b = await setBalance(fx.superAdmin, { employeeId: hrEmpId, year: 2026, targetDays: 12, note: "Saldo awal HR oleh Direktur" });
    expect(b.balance).toBe(12);
  });

  it("pemberian kuota MASSAL oleh HR tetap berjalan (hanya menerapkan kebijakan, tanpa nilai pilihan HR) dan mencakup HR menurut kebijakannya", async () => {
    await prisma.employee.update({ where: { id: hrEmpId }, data: { joinDate: isoToDate("2024-01-01") } });
    const r = await grantAnnualQuota(hrSelf, { year: 2026 });
    expect(r.granted).toBeGreaterThan(0);
    const mine = await prisma.leaveBalanceEntry.findMany({ where: { employeeId: hrEmpId, year: 2026 } });
    expect(mine).toHaveLength(1);
    expect(mine[0]!.kind).toBe("GRANT");
    expect(mine[0]!.days).toBe(r.quota);          // sama persis dengan kuota kebijakan (bukan angka pilihan HR)
  });
});

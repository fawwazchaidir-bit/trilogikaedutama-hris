import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { employeeDataBlock } from "@/lib/permissions";
import { isoToDate } from "@/server/json";
import { deactivateEmployee, reactivateEmployee, setEmployeePhoto, updateEmployee } from "@/server/services/employees";
import { previewEmployeeImport, commitEmployeeImport } from "@/server/services/employee-import";
import { changeOrg } from "@/server/services/org";
import { createComponent } from "@/server/services/components";
import { correctAttendance } from "@/server/services/attendance";
import { grantAnnualQuota, setBalance, setLeavePolicy } from "@/server/services/leave";
import { createAssignment as assignSchedule, deleteAssignment as unassignSchedule } from "@/server/services/schedules";
import { addAdjustment, createRun, getRun } from "@/server/services/payroll";
import { updatePayrollRules } from "@/server/services/settings";
import { addLine, createSettlement, deleteLine, recomputeSettlement, updateLine, updateSettlement } from "@/server/services/final-settlements";
import { createAssignment as createTrip, issueReceipt } from "@/server/services/assignments";
import { addComponent, makeEmployee, makeUser, resetDb, seedFixtures, type Fixtures } from "../helpers/db";
import { pinNow } from "../helpers/pin-now";

/**
 * Kustodi data akun HR/Direktur — data karyawan yang memiliki akun berperan Admin/HR atau Direktur HANYA disetel Direktur, di SEMUA jalur: bukan oleh dirinya sendiri dan bukan oleh HR lain.
 * Sebelum perbaikan penjagaan hanya melarang mengubah data SENDIRI: HR lain dapat langsung mengubah rekening, gaji, jabatan, absensi, cuti, dll. seorang HR.
 */
pinNow();

let fx: Fixtures;
let hrB: { actor: Actor; empId: string };       // HR lain (target)
let boss: { actor: Actor; empId: string };      // Direktur kedua yang juga karyawan (target)
let staff: string;                               // karyawan biasa (kontrol)
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const enc = (s: string) => new TextEncoder().encode(s);
const TODAY = () => new Date().toISOString().slice(0, 10);
const DATE = "2026-03-03";
const CUSTODY = /Admin\/HR atau Direktur/;

async function formOf(empId: string, over: Record<string, unknown> = {}) {
  const e = await prisma.employee.findUniqueOrThrow({ where: { id: empId } });
  return { employeeNo: e.employeeNo, fullName: e.fullName, position: e.position, employmentStatus: e.employmentStatus, joinDate: e.joinDate.toISOString().slice(0, 10), ...over };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedFixtures();
  staff = fx.empIds[1];
  const eb = await makeEmployee({ employeeNo: "HR-B", fullName: "HR Kedua", position: "Staf SDM" });
  hrB = { empId: eb.id, actor: await makeUser("hr2@uji.test", "HR Kedua", "HR_ADMIN", eb.id) };
  const ed = await makeEmployee({ employeeNo: "DIR-2", fullName: "Direktur Kedua", position: "Direktur" });
  boss = { empId: ed.id, actor: await makeUser("dir2@uji.test", "Direktur Kedua", "SUPER_ADMIN", ed.id) };
});

describe("aturan murni employeeDataBlock", () => {
  it("Direktur tak pernah dilarang; non-Direktur dilarang atas dirinya dan atas karyawan ber-akun HR/Direktur; karyawan biasa urusan izin biasa", () => {
    expect(employeeDataBlock("SUPER_ADMIN", "a", { employeeId: "a", accountRole: "SUPER_ADMIN" })).toBeNull();
    expect(employeeDataBlock("SUPER_ADMIN", "a", { employeeId: "b", accountRole: "HR_ADMIN" })).toBeNull();
    expect(employeeDataBlock("HR_ADMIN", "a", { employeeId: "a", accountRole: "HR_ADMIN" })).toBe("SELF");
    expect(employeeDataBlock("HR_ADMIN", "a", { employeeId: "b", accountRole: "HR_ADMIN" })).toBe("PRIVILEGED_ACCOUNT");
    expect(employeeDataBlock("HR_ADMIN", null, { employeeId: "b", accountRole: "SUPER_ADMIN" })).toBe("PRIVILEGED_ACCOUNT");
    expect(employeeDataBlock("HR_ADMIN", "a", { employeeId: "b", accountRole: "EMPLOYEE" })).toBeNull();
    expect(employeeDataBlock("HR_ADMIN", "a", { employeeId: "b", accountRole: null })).toBeNull();
  });
});

/** Satu operasi per jalur penulisan data per-karyawan. Tiap operasi menerima pelaku dan karyawan sasaran. */
const OPS: Record<string, (a: Actor, empId: string) => Promise<unknown>> = {
  "formulir karyawan (rekening, PTKP, dll.)": async (a, id) => updateEmployee(a, id, await formOf(id, { bankName: "Bank Baru", bankAccountNo: "9998887776", taxStatus: "K3" })),
  "struktur organisasi": (a, id) => changeOrg(a, id, { position: "Jabatan Baru", effectiveFrom: TODAY() }),
  "komponen gaji": (a, id) => createComponent(a, { employeeId: id, category: "INCENTIVE", name: "Bonus", calc: "FIXED", amount: 2_500_000, recurrence: "RECURRING", effectiveFrom: "2026-01-01", effectiveTo: null }),
  "koreksi absensi": (a, id) => correctAttendance(a, { employeeId: id, date: DATE, action: "set", checkIn: "08:00", checkOut: "16:00", reason: "Koreksi uji" }),
  "saldo cuti": (a, id) => setBalance(a, { employeeId: id, year: 2026, targetDays: 40, note: "Saldo uji" }),
  "kebijakan cuti": (a, id) => setLeavePolicy(a, id, { quotaDays: 40, eligibleFrom: null, allowNegative: null, note: "Kuota uji" }),
  "pemberian kuota cuti (satu karyawan)": (a, id) => grantAnnualQuota(a, { year: 2026, employeeId: id }),
  "jadwal kerja per karyawan": (a, id) => assignSchedule(a, { scheduleId: fx.scheduleId, scope: "EMPLOYEE", employeeId: id, startDate: "2026-06-01", endDate: "2026-06-30", note: "uji" }),
  "penyelesaian akhir": (a, id) => createSettlement(a, { employeeId: id, lastWorkDate: TODAY() }),
  "surat tugas / uang harian": (a, id) => createTrip(a, { purpose: "Pendampingan uji", destination: "Surakarta", startDate: "2026-07-01", endDate: "2026-07-02", assignees: [{ employeeId: id, dailyRate: 300_000 }] }),
  "nonaktifkan karyawan": (a, id) => deactivateEmployee(a, id, { reason: "uji" }),
};

describe("setiap jalur penulisan: HR tidak dapat menyetel data akun HR lain maupun akun Direktur; Direktur dapat; karyawan biasa tetap dikelola HR", () => {
  for (const [name, op] of Object.entries(OPS)) {
    it(name, async () => {
      const hr = fx.hr;                                                         // HR lain (bukan pemilik data)
      for (const [label, target] of [["HR lain", hrB.empId], ["Direktur", boss.empId]] as const) {
        const e = await fail(op(hr, target));
        expect(e, `${name} → ${label}`).toMatchObject({ code: "FORBIDDEN" });
        expect(e!.message).toMatch(CUSTODY);
      }
      // pemilik data (HR) pun ditolak atas dirinya sendiri
      const own = await fail(op(hrB.actor, hrB.empId));
      expect(["FORBIDDEN", "VALIDATION"], `${name} → diri sendiri`).toContain(own?.code);      // nonaktifkan diri sendiri: galat validasi lama, tetap ditolak
      // kontrol: karyawan biasa tidak terblokir oleh kustodi (galat lain, bila ada, bukan penolakan kustodi)
      const control = await fail(op(hr, staff));
      expect(control?.message ?? "").not.toMatch(CUSTODY);
      // Direktur tidak terblokir atas data HR
      const dir = await fail(op(fx.superAdmin, hrB.empId));
      expect(dir?.message ?? "").not.toMatch(CUSTODY);
      expect(dir?.code).not.toBe("FORBIDDEN");
    });
  }

  it("tidak ada efek samping saat ditolak: data HR lain tidak berubah dan tidak ada audit sukses", async () => {
    const before = await prisma.employee.findUniqueOrThrow({ where: { id: hrB.empId } });
    await fail(OPS["formulir karyawan (rekening, PTKP, dll.)"]!(fx.hr, hrB.empId));
    await fail(OPS["struktur organisasi"]!(fx.hr, hrB.empId));
    await fail(OPS["komponen gaji"]!(fx.hr, hrB.empId));
    await fail(OPS["nonaktifkan karyawan"]!(fx.hr, hrB.empId));
    expect(await prisma.employee.findUniqueOrThrow({ where: { id: hrB.empId } })).toEqual(before);
    expect(await prisma.salaryComponent.count({ where: { employeeId: hrB.empId } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { entityId: hrB.empId, action: { in: ["employee.update", "employee.deactivate", "employee.org_change"] } } })).toBe(0);
  });

  it("reaktivasi data karyawan akun HR yang sudah nonaktif juga hanya Direktur", async () => {
    await prisma.employee.update({ where: { id: hrB.empId }, data: { isActive: false, endDate: isoToDate("2026-02-01") } });
    expect(await fail(reactivateEmployee(fx.hr, hrB.empId))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fail(reactivateEmployee(fx.superAdmin, hrB.empId))).toBeNull();
  });
});

describe("aturan mengikuti peran akun SAAT INI (bukan label di data karyawan)", () => {
  it("HR yang diturunkan menjadi Karyawan kembali dikelola HR; Karyawan yang dinaikkan menjadi HR hanya Direktur", async () => {
    await prisma.user.update({ where: { id: hrB.actor.userId }, data: { role: "EMPLOYEE" } });
    expect(await fail(changeOrg(fx.hr, hrB.empId, { position: "Staf Biasa", effectiveFrom: TODAY() }))).toBeNull();
    const staffUser = await makeUser("naik@uji.test", "Akan Naik", "EMPLOYEE", staff);
    expect(await fail(changeOrg(fx.hr, staff, { position: "Staf A", effectiveFrom: TODAY() }))).toBeNull();
    await prisma.user.update({ where: { id: staffUser.userId }, data: { role: "HR_ADMIN" } });
    expect(await fail(changeOrg(fx.hr, staff, { position: "Staf B", effectiveFrom: TODAY() }))).toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("impor karyawan", () => {
  it("baris yang menimpa karyawan ber-akun HR/Direktur ditolak (pratinjau dan komit); Direktur dan mode lewati tidak", async () => {
    const csv = ["No. Induk,Nama Lengkap,Jabatan,Status,Mulai Bekerja,Nomor Rekening", "HR-B,HR Kedua,Direktur SDM,Tetap,2025-01-01,9998887776", "EMP-OK,Karyawan Biasa,Staf,Tetap,2025-01-01,"].join("\n");
    await makeEmployee({ employeeNo: "EMP-OK", fullName: "Karyawan Biasa" });
    const p = await previewEmployeeImport(fx.hr, enc(csv), "x.csv", "update");
    expect(p.counts.error).toBe(1);
    expect(p.rows[0]!.errors.join(" ")).toMatch(/Admin\/HR atau Direktur/);
    expect((await fail(commitEmployeeImport(fx.hr, enc(csv), "x.csv", "update")))?.code).toBe("VALIDATION");
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: hrB.empId } })).position).toBe("Staf SDM");
    expect((await previewEmployeeImport(fx.hr, enc(csv), "x.csv", "skip")).counts.error).toBe(0);
    expect((await previewEmployeeImport(fx.superAdmin, enc(csv), "x.csv", "update")).counts.error).toBe(0);
  });
});

describe("penggajian: item gaji akun HR", () => {
  it("HR lain tidak dapat menambah penyesuaian pada item gaji HR; Direktur dapat", async () => {
    await updatePayrollRules(fx.superAdmin, {
      lateMode: "NONE", lateAmount: 0, absenceMode: "NONE", absenceAmount: 0, absenceDivisor: null, izinDeductsPay: false, sakitDeductsPay: false, cutiDeductsPay: false,
      overtimeMode: "MANUAL", overtimeRatePerHour: 0, overtimeMinMinutes: 60, overtimeMaxMinutesPerDay: 240,
    });
    await addComponent(hrB.empId, fx.superAdmin.userId, { category: "BASE_SALARY", name: "Gaji pokok", amount: 6_000_000 });
    const { id } = await createRun(fx.hr, { label: "Gaji Januari 2026", periodStart: "2026-01-01", periodEnd: "2026-01-31" });
    const item = (await getRun(fx.hr, id)).items.find((i) => i.employeeNo === "HR-B")!;
    const bonus = { kind: "EARNING", name: "Bonus", amount: 2_500_000, reason: "Apresiasi" };
    const e = await fail(addAdjustment(fx.hr, item.id, bonus));
    expect(e).toMatchObject({ code: "FORBIDDEN" }); expect(e!.message).toMatch(CUSTODY);
    expect(await fail(addAdjustment(fx.superAdmin, item.id, bonus))).toBeNull();
  });
});

describe("bukti penerimaan uang harian", () => {
  it("HR tidak dapat menerbitkan bukti uang harian untuk HR lain; Direktur dapat", async () => {
    const letter = await createTrip(fx.superAdmin, { purpose: "Pendampingan uji", destination: "Surakarta", startDate: "2026-07-01", endDate: "2026-07-02", assignees: [{ employeeId: hrB.empId, dailyRate: 300_000 }] });
    const a = await prisma.assignmentAssignee.findFirstOrThrow({ where: { letterId: letter.id } });
    await prisma.assignmentLetter.update({ where: { id: letter.id }, data: { issueDate: isoToDate("2026-06-01") } }).catch(() => undefined);
    const e = await fail(issueReceipt(fx.hr, { assigneeId: a.id, method: "CASH" }));
    expect(e).toMatchObject({ code: "FORBIDDEN" }); expect(e!.message).toMatch(CUSTODY);
  });
});

describe("hapus penugasan jadwal per karyawan", () => {
  it("HR tidak dapat menghapus penugasan jadwal milik HR lain; Direktur dapat", async () => {
    await assignSchedule(fx.superAdmin, { scheduleId: fx.scheduleId, scope: "EMPLOYEE", employeeId: hrB.empId, startDate: "2026-06-01", endDate: "2026-06-30", note: "uji" });
    const row = await prisma.scheduleAssignment.findFirstOrThrow({ where: { employeeId: hrB.empId } });
    expect(await fail(unassignSchedule(fx.hr, row.id))).toMatchObject({ code: "FORBIDDEN" });
    expect(await prisma.scheduleAssignment.count({ where: { id: row.id } })).toBe(1);
    expect(await fail(unassignSchedule(fx.superAdmin, row.id))).toBeNull();
  });
});

describe("penyelesaian akhir akun HR (ubah, hitung ulang, baris)", () => {
  it("HR tidak dapat mengubah, menghitung ulang, atau mengedit baris penyelesaian akhir HR lain; Direktur dapat", async () => {
    const st = await createSettlement(fx.superAdmin, { employeeId: hrB.empId, lastWorkDate: TODAY() });
    const line = await addLine(fx.superAdmin, st.id, { category: "OTHER_EARNING", name: "Uang pisah", amount: 1_000_000 });
    const lineId = line.lines[0]?.id as string;
    expect(lineId).toBeTruthy();
    const denied = async (p: Promise<unknown>) => { const e = await fail(p); expect(e).toMatchObject({ code: "FORBIDDEN" }); expect(e!.message).toMatch(CUSTODY); };
    await denied(updateSettlement(fx.hr, st.id, { note: "Diubah HR lain" }));
    await denied(recomputeSettlement(fx.hr, st.id));
    await denied(addLine(fx.hr, st.id, { category: "OTHER_EARNING", name: "Bonus pisah", amount: 5_000_000 }));
    await denied(updateLine(fx.hr, lineId, { category: "OTHER_EARNING", name: "Uang pisah", amount: 50_000_000 }));
    await denied(deleteLine(fx.hr, lineId));
    expect(await prisma.finalSettlementLine.count({ where: { settlementId: st.id } })).toBe(1);
    expect(Number((await prisma.finalSettlementLine.findUniqueOrThrow({ where: { id: lineId } })).amount)).toBe(1_000_000);
    expect(await fail(updateSettlement(fx.superAdmin, st.id, { note: "Dicatat Direktur" }))).toBeNull();
  });
});

describe("foto profil", () => {
  it("HR tidak dapat mengganti foto profil HR lain; Direktur dapat", async () => {
    const f = await prisma.storedFile.create({ data: { kind: "EMPLOYEE_PHOTO", originalName: "f.png", mimeType: "image/png", size: 3, sha256: "a".repeat(64), data: new Uint8Array([1, 2, 3]), uploadedById: fx.hr.userId } });
    expect(await fail(setEmployeePhoto(fx.hr, hrB.empId, f.id))).toMatchObject({ code: "FORBIDDEN" });
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: hrB.empId } })).photoFileId).toBeNull();
    expect(await fail(setEmployeePhoto(fx.superAdmin, hrB.empId, f.id))).toBeNull();
  });
});

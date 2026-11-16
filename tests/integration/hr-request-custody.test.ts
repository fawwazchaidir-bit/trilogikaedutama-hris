/**
 * Pengajuan akun HR (cuti/izin/sakit, lembur, absensi lokasi) HANYA diputuskan Direktur.
 * Sebelumnya HR lain, atasan langsung (mis. Manajer), pengganti, atau eskalasi non-Direktur dapat menyetujui pengajuan seorang HR — sehingga pemisahan tugas
 * "data akun HR disetel Direktur" bocor lewat alur persetujuan.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { isoToDate } from "@/server/json";
import { requestDecisionBlocked } from "@/lib/permissions";
import { addDays, isoWeekday, todayIso } from "@/lib/time";
import { requestLockedEmployeeIds } from "@/server/employee-guard";
import { cancelLeave, listTeamLeaves, pendingLeaveCount, reviewLeave, submitLeave } from "@/server/services/leave";
import { cancelOvertime, listTeamOvertime, pendingOvertimeCount, reviewOvertime, submitOvertime } from "@/server/services/overtime";
import { openLocationReviewCount, reviewLocationCheck } from "@/server/services/location";
import { changeOrg, reviewableMap, teamPendingCount } from "@/server/services/org";
import { updateAttendancePolicy } from "@/server/services/settings";
import { makeEmployee, makeUser, resetDb, seedFixtures, type Fixtures } from "../helpers/db";
import { pinNow } from "../helpers/pin-now";

pinNow();

let fx: Fixtures;
let hrA: { actor: Actor; empId: string };       // HR pengaju (target aturan)
let hrB: { actor: Actor; empId: string };       // HR lain (tidak berwenang)
let boss: { actor: Actor; empId: string };      // Direktur kedua yang juga karyawan (berwenang)
let manager: Actor, managerId: string;          // atasan langsung hrA (bukan Direktur)
let staffId: string;
const TODAY = () => todayIso("Asia/Jakarta");
const workday = (plus: number) => { let d = addDays(TODAY(), plus); while (isoWeekday(d) > 5) d = addDays(d, 1); return d; };
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const DIREKTUR_SAJA = /hanya dapat diputuskan oleh Direktur/;
const notes = (a: Actor, type: string) => prisma.notification.findMany({ where: { userId: a.userId, type } });
const leave = (who: Actor, over: Record<string, unknown> = {}) => submitLeave(who, { type: "IZIN", startDate: workday(3), endDate: workday(3), reason: "Urusan keluarga", ...over });
const overtime = (who: Actor, over: Record<string, unknown> = {}) => submitOvertime(who, { date: workday(-1), startTime: "16:00", minutes: 120, reason: "Menyelesaikan laporan akhir bulan", ...over });

beforeEach(async () => {
  await resetDb();
  fx = await seedFixtures();
  await updateAttendancePolicy(fx.superAdmin, {
    lateMinutesAfterTolerance: false, locationEnabled: false, locationName: null, locationLat: null, locationLng: null, locationRadiusMeters: 100,
    locationMaxAccuracyMeters: 150, requestBackdateDays: 365, annualLeaveQuota: 12, allowNegativeLeaveBalance: false,
  });
  const ea = await makeEmployee({ employeeNo: "HR-A", fullName: "HR Pertama", position: "Staf SDM", divisionId: fx.divisionA });
  const eb = await makeEmployee({ employeeNo: "HR-B", fullName: "HR Kedua", position: "Staf SDM", divisionId: fx.divisionA });
  const ed = await makeEmployee({ employeeNo: "DIR-2", fullName: "Direktur Kedua", position: "Direktur" });
  hrA = { empId: ea.id, actor: await makeUser("hr1@uji.test", "HR Pertama", "HR_ADMIN", ea.id) };
  hrB = { empId: eb.id, actor: await makeUser("hr2@uji.test", "HR Kedua", "HR_ADMIN", eb.id) };
  boss = { empId: ed.id, actor: await makeUser("dir2@uji.test", "Direktur Kedua", "SUPER_ADMIN", ed.id) };
  manager = fx.emp1; managerId = fx.empIds[0];
  staffId = fx.empIds[1];
  // hrA di bawah Manajer (Ayu): tanpa aturan baru, Ayu otomatis menjadi peninjau pengajuan HR pertama.
  await changeOrg(fx.superAdmin, hrA.empId, { supervisorId: managerId, effectiveFrom: TODAY() });
  await changeOrg(fx.superAdmin, staffId, { supervisorId: managerId, effectiveFrom: TODAY() });
});

describe("aturan murni requestDecisionBlocked", () => {
  it("hanya melarang non-Direktur atas karyawan ber-akun HR; Direktur tak pernah dilarang; akun lain tidak terkena", () => {
    expect(requestDecisionBlocked("HR_ADMIN", "HR_ADMIN")).toBe(true);
    expect(requestDecisionBlocked("EMPLOYEE", "HR_ADMIN")).toBe(true);
    expect(requestDecisionBlocked("SUPER_ADMIN", "HR_ADMIN")).toBe(false);
    expect(requestDecisionBlocked("HR_ADMIN", "EMPLOYEE")).toBe(false);
    expect(requestDecisionBlocked("HR_ADMIN", "SUPER_ADMIN")).toBe(false);   // pengajuan Direktur tidak berubah oleh aturan ini
    expect(requestDecisionBlocked("HR_ADMIN", null)).toBe(false);
  });
});

describe("cuti/izin/sakit akun HR", () => {
  it("hanya Direktur yang diberi tahu (bukan HR lain, bukan atasan langsung)", async () => {
    await leave(hrA.actor);
    expect(await notes(fx.superAdmin, "leave.submitted")).toHaveLength(1);
    expect(await notes(boss.actor, "leave.submitted")).toHaveLength(1);
    expect(await notes(hrB.actor, "leave.submitted")).toHaveLength(0);
    expect(await notes(fx.hr, "leave.submitted")).toHaveLength(0);
    expect(await notes(manager, "leave.submitted")).toHaveLength(0);
  });

  it("HR lain, atasan langsung (Manajer), dan HR pengaju sendiri ditolak; Direktur berhasil", async () => {
    const l = await leave(hrA.actor);
    expect((await fail(reviewLeave(hrB.actor, l.id, { decision: "APPROVE" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await fail(reviewLeave(fx.hr, l.id, { decision: "APPROVE" })))?.code).toBe("FORBIDDEN");   // HR tanpa data karyawan pun
    expect((await fail(reviewLeave(manager, l.id, { decision: "APPROVE" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await fail(reviewLeave(hrA.actor, l.id, { decision: "APPROVE" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("PENDING");   // tak ada efek samping
    const done = await reviewLeave(fx.superAdmin, l.id, { decision: "APPROVE", note: "Silakan" });
    expect(done.status).toBe("APPROVED");
    const done2 = await leave(hrA.actor, { startDate: workday(10), endDate: workday(10) });
    expect((await reviewLeave(boss.actor, done2.id, { decision: "REJECT", note: "Bentrok jadwal" })).status).toBe("REJECTED");
  });

  it("pihak yang tak terkait tetap ditolak tanpa membocorkan keberadaan: bukan atasan siapa pun → 403 di gerbang awal; atasan orang lain → 404", async () => {
    const l = await leave(hrA.actor);
    expect((await fail(reviewLeave(fx.emp3, l.id, { decision: "APPROVE" })))?.code).toBe("FORBIDDEN");   // gerbang awal: bukan atasan siapa pun
    const z = await makeEmployee({ employeeNo: "TE-009", fullName: "Zaki Uji", divisionId: fx.divisionB });
    await changeOrg(fx.superAdmin, z.id, { supervisorId: fx.empIds[2], effectiveFrom: TODAY() });          // Citra kini atasan Zaki → lolos gerbang awal
    expect((await fail(reviewLeave(fx.emp3, l.id, { decision: "APPROVE" })))?.code).toBe("NOT_FOUND");
  });

  it("pembatalan pengajuan HR yang sudah disetujui oleh HR lain ditolak; pemilik membatalkan miliknya yang menunggu; Direktur boleh", async () => {
    const l = await leave(hrA.actor);
    await reviewLeave(fx.superAdmin, l.id, { decision: "APPROVE" });
    expect((await fail(cancelLeave(hrB.actor, l.id, { reason: "Salah input" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("APPROVED");
    expect((await cancelLeave(fx.superAdmin, l.id, { reason: "Dibatalkan pimpinan" })).status).toBe("CANCELLED");
    const own = await leave(hrA.actor, { startDate: workday(12), endDate: workday(12) });
    expect((await cancelLeave(hrA.actor, own.id, {})).status).toBe("CANCELLED");   // pemilik membatalkan miliknya yang masih menunggu
  });

  it("daftar tim atasan tidak memuat bawahan ber-akun HR; lencana HR tidak menghitungnya; lencana Direktur menghitungnya", async () => {
    const l = await leave(hrA.actor);
    const s = await leave(fx.emp2);   // bawahan biasa (Budi) pada atasan yang sama
    expect([...(await reviewableMap(manager)).keys()]).toEqual([staffId]);
    expect((await listTeamLeaves(manager)).items.map((x) => x.id)).toEqual([s.id]);
    expect(await teamPendingCount(manager)).toBe(1);
    expect(await pendingLeaveCount(hrB.actor)).toBe(1);                // hanya milik Budi
    expect(await pendingLeaveCount(fx.superAdmin)).toBe(2);
    expect([...(await requestLockedEmployeeIds(prisma, hrB.actor, [hrA.empId, staffId]))]).toEqual([hrA.empId]);
    expect((await requestLockedEmployeeIds(prisma, fx.superAdmin, [hrA.empId, staffId])).size).toBe(0);
    expect((await reviewLeave(fx.hr, s.id, { decision: "APPROVE" })).status).toBe("APPROVED");   // regresi: HR tetap meninjau karyawan biasa
    expect(l.status).toBe("PENDING");
  });
});

describe("lembur akun HR", () => {
  it("hanya Direktur yang diberi tahu dan hanya Direktur yang dapat menyetujui/menolak/membatalkan", async () => {
    const o = await overtime(hrA.actor);
    expect(await notes(boss.actor, "overtime.submitted")).toHaveLength(1);
    expect(await notes(hrB.actor, "overtime.submitted")).toHaveLength(0);
    expect(await notes(manager, "overtime.submitted")).toHaveLength(0);
    expect((await fail(reviewOvertime(hrB.actor, o.id, { decision: "APPROVE" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await fail(reviewOvertime(manager, o.id, { decision: "APPROVE" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await fail(reviewOvertime(hrA.actor, o.id, { decision: "APPROVE" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await listTeamOvertime(manager).catch(() => ({ items: [] }))).items).toHaveLength(0);
    expect(await pendingOvertimeCount(hrB.actor)).toBe(0);
    expect(await pendingOvertimeCount(fx.superAdmin)).toBe(1);
    const r = await reviewOvertime(fx.superAdmin, o.id, { decision: "APPROVE", approvedMinutes: 90 });
    expect(r.overtime.status).toBe("APPROVED");
    expect((await fail(cancelOvertime(hrB.actor, o.id, { reason: "Salah" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await cancelOvertime(boss.actor, o.id, { reason: "Dibatalkan pimpinan" })).overtime.status).toBe("CANCELLED");
  });

  it("regresi: lembur karyawan biasa tetap dapat diputuskan HR", async () => {
    const o = await overtime(fx.emp2);
    expect((await reviewOvertime(hrB.actor, o.id, { decision: "APPROVE" })).overtime.status).toBe("APPROVED");
  });
});

describe("tinjauan lokasi absensi akun HR", () => {
  const mkCheck = (employeeId: string) => prisma.locationCheck.create({
    data: { employeeId, kind: "CHECK_IN", date: isoToDate(workday(-1)), decision: "FLAGGED", riskScore: 80, flags: ["MOCK_APP"], reviewStatus: "OPEN" },
  });

  it("HR lain ditolak dan lencananya tidak menghitung; Direktur menghitung dan dapat meninjau", async () => {
    const hrCheck = await mkCheck(hrA.empId);
    const staffCheck = await mkCheck(staffId);
    expect(await openLocationReviewCount(hrB.actor)).toBe(1);
    expect(await openLocationReviewCount(fx.superAdmin)).toBe(2);
    expect((await fail(reviewLocationCheck(hrB.actor, String(hrCheck.id), { decision: "CLEARED", note: "Wajar saja" })))?.message).toMatch(DIREKTUR_SAJA);
    expect((await prisma.locationCheck.findUniqueOrThrow({ where: { id: hrCheck.id } })).reviewStatus).toBe("OPEN");
    await reviewLocationCheck(fx.superAdmin, String(hrCheck.id), { decision: "CLEARED", note: "Wajar saja" });
    expect((await prisma.locationCheck.findUniqueOrThrow({ where: { id: hrCheck.id } })).reviewStatus).toBe("CLEARED");
    await reviewLocationCheck(hrB.actor, String(staffCheck.id), { decision: "CONFIRMED", note: "Perlu tindak lanjut" });   // regresi: karyawan biasa tetap
    expect((await prisma.locationCheck.findUniqueOrThrow({ where: { id: staffCheck.id } })).reviewStatus).toBe("CONFIRMED");
  });
});

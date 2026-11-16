import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { encryptField } from "@/server/crypto";
import { updateEmployee } from "@/server/services/employees";
import { commitEmployeeImport, previewEmployeeImport } from "@/server/services/employee-import";
import { changeOrg } from "@/server/services/org";
import { addAdjustment, createRun, getRun, removeAdjustment, setSlipNote } from "@/server/services/payroll";
import { updatePayrollRules } from "@/server/services/settings";
import { listNotifications } from "@/server/services/notifications";
import { addComponent, makeEmployee, resetDb, seedFixtures, type Fixtures } from "../helpers/db";
import { pinNow } from "../helpers/pin-now";

/**
 * N-02 — pemisahan tugas atas data diri HR. Sebelum perbaikan HR dapat mengubah rekening gaji, nama pemilik rekening, status PTKP, kepesertaan BPJS, jabatan, dan status
 * dirinya sendiri, menambah bonus pada item gajinya sendiri di periode Draf, dan mengubah rekening karyawan lain tanpa sepengetahuan pemiliknya.
 */
pinNow();

let fx: Fixtures;
let hrSelf: Actor;
let hrEmpId: string;
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const enc = (s: string) => new TextEncoder().encode(s);
const TODAY = () => new Date().toISOString().slice(0, 10);

/** Isian formulir karyawan lengkap (updateEmployee menerima seluruh formulir). */
const form = (over: Record<string, unknown> = {}) => ({
  employeeNo: "TE-HR", fullName: "Maya Anggraini", position: "Staf SDM", employmentStatus: "PERMANENT", joinDate: "2025-01-01",
  bankName: "Bank Contoh", bankAccountHolder: "Maya Anggraini", taxStatus: "TK0", hasNpwp: true, bpjsHealthEnrolled: true, bpjsEmploymentEnrolled: true, ...over,
});
const bankNotices = async (a: Actor) => (await listNotifications(a, 50)).items.filter((n) => n.type === "employee.bank_changed");

beforeEach(async () => {
  await resetDb();
  fx = await seedFixtures();
  const e = await makeEmployee({ employeeNo: "TE-HR", fullName: "Maya Anggraini", position: "Staf SDM" });
  await prisma.employee.update({ where: { id: e.id }, data: { userId: fx.hr.userId, bankName: "Bank Contoh", bankAccountHolder: "Maya Anggraini", bankAccountEnc: encryptField("1112223334"), bankAccountLast4: "3334" } });
  hrEmpId = e.id;
  hrSelf = { ...fx.hr, employeeId: hrEmpId };
});

describe("formulir karyawan: HR tidak mengubah data kepegawaian dirinya sendiri", () => {
  it.each([
    ["rekening gaji", { bankAccountNo: "9998887776" }],
    ["nama pemilik rekening", { bankAccountHolder: "Nama Lain" }],
    ["status PTKP", { taxStatus: "K3" }],
    ["kepesertaan BPJS", { bpjsHealthEnrolled: false, bpjsEmploymentEnrolled: false }],
    ["jabatan", { position: "Direktur SDM" }],
    ["status karyawan", { employmentStatus: "CONTRACT" }],
  ])("%s: ditolak (FORBIDDEN) dan data tidak berubah", async (_label, over) => {
    const before = await prisma.employee.findUniqueOrThrow({ where: { id: hrEmpId } });
    const e = await fail(updateEmployee(hrSelf, hrEmpId, form(over)));
    expect(e?.code).toBe("FORBIDDEN");
    expect(e?.message).toMatch(/Direktur/);
    const after = await prisma.employee.findUniqueOrThrow({ where: { id: hrEmpId } });
    expect(after).toEqual(before);
    expect(await prisma.auditLog.count({ where: { action: "employee.update", entityId: hrEmpId } })).toBe(0);
  });

  it("Direktur dapat mengubah data HR; HR tetap dapat mengubah data karyawan LAIN", async () => {
    expect(await fail(updateEmployee(fx.superAdmin, hrEmpId, form({ position: "Kepala SDM", taxStatus: "K1" })))).toBeNull();
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: hrEmpId } })).taxStatus).toBe("K1");
    const emp1 = fx.empIds[0]!;
    expect(await fail(updateEmployee(hrSelf, emp1, form({ employeeNo: "TE-001", fullName: "Ayu Lestari", position: "Staf", divisionId: fx.divisionA, taxStatus: "K1" })))).toBeNull();
  });
});

describe("struktur organisasi sendiri", () => {
  it("HR tidak dapat mengubah jabatan/status/tingkat/atasan dirinya sendiri; Direktur dapat", async () => {
    const e = await fail(changeOrg(hrSelf, hrEmpId, { position: "Manajer SDM", jobLevel: "MANAGER", effectiveFrom: TODAY() }));
    expect(e?.code).toBe("FORBIDDEN");
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: hrEmpId } })).position).toBe("Staf SDM");
    expect(await fail(changeOrg(fx.superAdmin, hrEmpId, { position: "Manajer SDM", jobLevel: "MANAGER", effectiveFrom: TODAY() }))).toBeNull();
    expect(await fail(changeOrg(hrSelf, fx.empIds[0]!, { position: "Staf Senior", effectiveFrom: TODAY() }))).toBeNull();      // orang lain tetap boleh
  });
});

describe("impor karyawan", () => {
  const HEAD = "No. Induk,Nama Lengkap,Divisi,Jabatan,Status,Mulai Bekerja,Nomor Rekening";
  it("baris yang menimpa data HR sendiri ditolak (pratinjau dan komit); Direktur dan mode lewati tidak", async () => {
    const csv = [HEAD, "TE-HR,Maya Anggraini,,Direktur SDM,Tetap,2025-01-01,9998887776", "TE-001,Ayu Lestari,,Staf Senior,Tetap,2025-01-01,"].join("\n");
    const p = await previewEmployeeImport(hrSelf, enc(csv), "x.csv", "update");
    expect(p.counts).toMatchObject({ error: 1, update: 1 });
    expect(p.rows[0]!.errors.join(" ")).toMatch(/data Anda sendiri/);
    expect((await fail(commitEmployeeImport(hrSelf, enc(csv), "x.csv", "update")))?.code).toBe("VALIDATION");
    const e = await prisma.employee.findUniqueOrThrow({ where: { id: hrEmpId } });
    expect(e).toMatchObject({ position: "Staf SDM", bankAccountLast4: "3334" });
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: fx.empIds[0]! } })).position).toBe("Staf");       // atomik: tidak ada yang tersimpan
    expect((await previewEmployeeImport(hrSelf, enc(csv), "x.csv", "skip")).counts.error).toBe(0);                     // dilewati = tidak menimpa
    expect((await previewEmployeeImport(fx.superAdmin, enc(csv), "x.csv", "update")).counts.error).toBe(0);
  });
});

describe("penggajian: item gaji sendiri", () => {
  async function runWithOwnItem() {
    await updatePayrollRules(fx.superAdmin, {
      lateMode: "NONE", lateAmount: 0, absenceMode: "NONE", absenceAmount: 0, absenceDivisor: null, izinDeductsPay: false, sakitDeductsPay: false, cutiDeductsPay: false,
      overtimeMode: "MANUAL", overtimeRatePerHour: 0, overtimeMinMinutes: 60, overtimeMaxMinutesPerDay: 240,
    });
    await addComponent(hrEmpId, fx.superAdmin.userId, { category: "BASE_SALARY", name: "Gaji pokok", amount: 6_000_000 });
    await addComponent(fx.empIds[0]!, fx.superAdmin.userId, { category: "BASE_SALARY", name: "Gaji pokok", amount: 4_000_000 });
    const { id } = await createRun(fx.hr, { label: "Gaji Januari 2026", periodStart: "2026-01-01", periodEnd: "2026-01-31" });
    const items = (await getRun(fx.hr, id)).items;
    return { runId: id, own: items.find((i) => i.employeeNo === "TE-HR")!, other: items.find((i) => i.employeeNo === "TE-001")! };
  }
  const bonus = { kind: "EARNING", name: "Bonus", amount: 2_500_000, reason: "Apresiasi proyek" };

  it("HR tidak dapat menambah bonus Rp2,5 juta pada item gajinya SENDIRI (periode Draf)", async () => {
    const { runId, own } = await runWithOwnItem();
    expect((await fail(addAdjustment(hrSelf, own.id, bonus)))?.code).toBe("FORBIDDEN");
    expect((await getRun(fx.hr, runId)).items.find((i) => i.id === own.id)!.netPay).toBe(own.netPay);
    expect(await prisma.payrollItemLine.count({ where: { itemId: own.id, source: "ADJUSTMENT" } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "payroll.adjust", actorId: hrSelf.userId } })).toBe(0);
  });

  it("HR tidak dapat menghapus penyesuaian pada item gajinya SENDIRI (mis. potongan yang ditetapkan Direktur)", async () => {
    const { own } = await runWithOwnItem();
    await addAdjustment(fx.superAdmin, own.id, { kind: "DEDUCTION", name: "Potongan kasbon", amount: 100_000, reason: "Ditetapkan Direktur" });
    const line = await prisma.payrollItemLine.findFirstOrThrow({ where: { itemId: own.id, source: "ADJUSTMENT" } });
    expect((await fail(removeAdjustment(hrSelf, line.id)))?.code).toBe("FORBIDDEN");
    expect(await prisma.payrollItemLine.count({ where: { id: line.id } })).toBe(1);
  });

  it("HR tidak dapat mengubah catatan slip pada item gajinya SENDIRI", async () => {
    const { own } = await runWithOwnItem();
    expect((await fail(setSlipNote(hrSelf, own.id, { note: "Catatan sendiri" })))?.code).toBe("FORBIDDEN");
    expect((await prisma.payrollItem.findUniqueOrThrow({ where: { id: own.id } })).slipNote).toBeNull();
  });

  it("kontrol: HR tetap dapat menyesuaikan item karyawan LAIN; Direktur dapat menyesuaikan item HR", async () => {
    const { runId, own, other } = await runWithOwnItem();
    expect(await fail(addAdjustment(hrSelf, other.id, bonus))).toBeNull();
    expect((await getRun(fx.hr, runId)).items.find((i) => i.id === other.id)!.netPay).toBe(other.netPay + 2_500_000);
    expect(await fail(addAdjustment(fx.superAdmin, own.id, bonus))).toBeNull();
    expect(await fail(setSlipNote(fx.superAdmin, own.id, { note: "Dicatat Direktur" }))).toBeNull();
  });
});

describe("rekening karyawan diubah orang lain → pemiliknya diberi tahu", () => {
  const emp1Form = (over: Record<string, unknown> = {}) => form({ employeeNo: "TE-001", fullName: "Ayu Lestari", position: "Staf", divisionId: fx.divisionA, bankName: null, bankAccountHolder: null, ...over });

  it("nomor rekening, nama bank, atau nama pemilik berubah → notifikasi (hanya 4 digit terakhir); perubahan lain atau nomor sama → tidak", async () => {
    await updateEmployee(fx.hr, fx.empIds[0]!, emp1Form({ bankName: "Bank Awal", bankAccountHolder: "Ayu Lestari", bankAccountNo: "1234567890" }));
    expect(await bankNotices(fx.emp1)).toHaveLength(1);                       // pertama kali diisi pun diberi tahu
    await updateEmployee(fx.hr, fx.empIds[0]!, emp1Form({ bankName: "Bank Awal", bankAccountHolder: "Ayu Lestari", bankAccountNo: "1234567890", phone: "0812-3333-4444" }));
    expect(await bankNotices(fx.emp1)).toHaveLength(1);                       // telepon berubah, rekening sama (nomor yang sama diisi ulang) → tidak
    await updateEmployee(fx.hr, fx.empIds[0]!, emp1Form({ bankName: "Bank Baru", bankAccountHolder: "Ayu Lestari", bankAccountNo: "5556667778" }));
    const n = await bankNotices(fx.emp1);
    expect(n).toHaveLength(2);
    expect(n[0]!.title).toMatch(/rekening gaji Anda diubah/);
    expect(n[0]!.body).toMatch(/nama bank, nomor rekening/);
    expect(n[0]!.body).toContain("7778");
    expect(JSON.stringify(n)).not.toContain("5556667778");
    await updateEmployee(fx.hr, fx.empIds[0]!, emp1Form({ bankName: "Bank Baru", bankAccountHolder: "A. Lestari" }));
    expect((await bankNotices(fx.emp1))[0]!.body).toMatch(/nama pemilik rekening/);
    expect(await bankNotices(fx.emp2)).toHaveLength(0);                       // karyawan lain tidak terkena
  });

  it("lewat impor (mode perbarui) juga memberi tahu pemilik; tidak ada perubahan rekening → tidak", async () => {
    await prisma.employee.update({ where: { id: fx.empIds[1]! }, data: { bankName: "Bank Lama", bankAccountEnc: encryptField("1000000001"), bankAccountLast4: "0001" } });
    const HEAD = "No. Induk,Nama Lengkap,Divisi,Jabatan,Status,Mulai Bekerja,Bank,Nomor Rekening";
    const same = [HEAD, "TE-002,Budi Santoso,,Staf,Tetap,2025-01-01,Bank Lama,1000000001"].join("\n");
    await commitEmployeeImport(fx.hr, enc(same), "a.csv", "update");
    expect(await bankNotices(fx.emp2)).toHaveLength(0);
    const changed = [HEAD, "TE-002,Budi Santoso,,Staf,Tetap,2025-01-01,Bank Baru,2000000002"].join("\n");
    await commitEmployeeImport(fx.hr, enc(changed), "b.csv", "update");
    const n = await bankNotices(fx.emp2);
    expect(n).toHaveLength(1);
    expect(n[0]!.body).toContain("0002");
    expect(JSON.stringify(n)).not.toContain("2000000002");
  });

  it("Direktur yang mengubah rekening dirinya sendiri tidak memberi notifikasi ke dirinya (tidak ada kejutan palsu)", async () => {
    const e = await makeEmployee({ employeeNo: "TE-DIR", fullName: "Pimpinan Uji" });
    await prisma.employee.update({ where: { id: e.id }, data: { userId: fx.superAdmin.userId } });
    const dir = { ...fx.superAdmin, employeeId: e.id };
    await updateEmployee(dir, e.id, form({ employeeNo: "TE-DIR", fullName: "Pimpinan Uji", bankName: "Bank X", bankAccountNo: "7000000007" }));
    expect(await bankNotices(fx.superAdmin)).toHaveLength(0);
  });
});

describe("status PTKP/NPWP & BPJS diubah orang lain → pemiliknya diberi tahu", () => {
  const taxNotices = async (a: Actor) => (await listNotifications(a, 50)).items.filter((n) => n.type === "employee.tax_bpjs_changed");
  const ayu = (over: Record<string, unknown> = {}) => form({ employeeNo: "TE-001", fullName: "Ayu Lestari", position: "Staf", divisionId: fx.divisionA, bankName: null, bankAccountHolder: null, ...over });
  beforeEach(async () => {
    await prisma.employee.update({ where: { id: fx.empIds[0]! }, data: { taxStatus: "TK0", hasNpwp: true, bpjsHealthEnrolled: true, bpjsEmploymentEnrolled: true } });
  });

  it("tiap bagian yang berubah disebut (sebelum → sesudah); nilai sama atau perubahan lain tidak memicu; karyawan lain tidak terkena", async () => {
    await updateEmployee(fx.hr, fx.empIds[0]!, ayu({ taxStatus: "TK0", hasNpwp: true, bpjsHealthEnrolled: true, bpjsEmploymentEnrolled: true, phone: "0812-0000-1111" }));
    expect(await taxNotices(fx.emp1)).toHaveLength(0);                                 // diisi ulang dengan nilai sama + telepon berubah → tidak ada
    await updateEmployee(fx.hr, fx.empIds[0]!, ayu({ taxStatus: "K1", bpjsHealthEnrolled: false }));
    const n = await taxNotices(fx.emp1);
    expect(n).toHaveLength(1);
    expect(n[0]!.title).toMatch(/pajak\/BPJS Anda diubah/);
    expect(n[0]!.body).toContain("status PTKP (TK0 → K1)");
    expect(n[0]!.body).toContain("BPJS Kesehatan (ikut → tidak ikut)");
    expect(n[0]!.body).not.toContain("NPWP");                                           // yang tidak berubah tidak disebut
    expect(n[0]!.body).not.toContain("Ketenagakerjaan");
    await updateEmployee(fx.hr, fx.empIds[0]!, ayu({ hasNpwp: false, bpjsEmploymentEnrolled: false }));
    const n2 = (await taxNotices(fx.emp1))[0]!;
    expect(n2.body).toContain("NPWP (ada → tidak ada)");
    expect(n2.body).toContain("BPJS Ketenagakerjaan (ikut → tidak ikut)");
    expect(await taxNotices(fx.emp2)).toHaveLength(0);
  });

  it("Direktur yang mengubah data pajak/BPJS dirinya sendiri tidak memberi notifikasi ke dirinya", async () => {
    const e = await makeEmployee({ employeeNo: "TE-DIR2", fullName: "Pimpinan Dua" });
    await prisma.employee.update({ where: { id: e.id }, data: { userId: fx.superAdmin.userId } });
    await updateEmployee({ ...fx.superAdmin, employeeId: e.id }, e.id, form({ employeeNo: "TE-DIR2", fullName: "Pimpinan Dua", taxStatus: "K2", bpjsHealthEnrolled: false }));
    expect(await taxNotices(fx.superAdmin)).toHaveLength(0);
  });
});

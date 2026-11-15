import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { decryptField, encryptField } from "@/server/crypto";
import { createEmployee, employeesTable, getEmployee, updateEmployee } from "@/server/services/employees";
import { cancelProfileRequest, decideProfileRequest, listMyProfileRequests, listProfileRequests, pendingProfileRequestCount, submitProfileRequest } from "@/server/services/profile-requests";
import { listNotifications } from "@/server/services/notifications";
import { isoToDate } from "@/server/json";
import { makeEmployee, makeUser, resetDb, seedFixtures, type Fixtures } from "../helpers/db";
import { pinNow } from "../helpers/pin-now";

/**
 * Pengajuan perubahan data diri: karyawan mengisi sendiri, data BARU baru berlaku setelah HR atau Direktur menyetujui.
 */
pinNow();

let fx: Fixtures;
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const A = 0, B = 1;
const employeeOf = (i: number) => fx.empIds[i]!;
/** JSON.stringify yang tahan BigInt (ID audit/notifikasi bertipe BigInt). */
const dump = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

/** HR yang JUGA karyawan (akunnya tertaut ke data karyawannya sendiri). */
async function hrWhoIsEmployee(): Promise<{ actor: Actor; employeeId: string }> {
  const e = await makeEmployee({ employeeNo: "TE-HR", fullName: "Maya Anggraini" });
  await prisma.employee.update({ where: { id: e.id }, data: { userId: fx.hr.userId } });
  return { actor: { ...fx.hr, employeeId: e.id }, employeeId: e.id };
}

beforeEach(async () => {
  await resetDb();
  fx = await seedFixtures();
  await prisma.employee.update({ where: { id: employeeOf(A) }, data: { phone: "0812-0000-1001", address: "Jl. Mawar 1", bankName: "Bank Contoh", bankAccountHolder: "Ayu Lestari", bankAccountEnc: encryptField("1234567890"), bankAccountLast4: "7890" } });
});

describe("mengajukan", () => {
  it("hanya kolom yang berbeda yang tersimpan; data karyawan TIDAK berubah sebelum disetujui", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222", address: "Jl. Mawar 1", birthPlace: "Sleman", birthDate: "1995-03-04", note: "Pindah rumah" });
    expect(r.status).toBe("PENDING");
    expect(r.items.map((i) => i.key).sort()).toEqual(["birthDate", "birthPlace", "phone"]);   // alamat sama → tidak ikut
    const e = await prisma.employee.findUniqueOrThrow({ where: { id: employeeOf(A) } });
    expect(e.phone).toBe("0812-0000-1001");   // belum berlaku
    expect(e.birthPlace).toBeNull();
    expect(e.birthDate).toBeNull();
  });

  it("tanpa perubahan atau tanpa isian → ditolak", async () => {
    expect((await fail(submitProfileRequest(fx.emp1, { phone: "0812-0000-1001" })))?.code).toBe("VALIDATION");
    expect((await fail(submitProfileRequest(fx.emp1, {})))?.code).toBe("VALIDATION");
  });

  it("kolom di luar daftar (jabatan, divisi, status, gaji, ID karyawan) dibuang — tidak pernah dapat diajukan", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0899-0000-0000", position: "Direktur", employmentStatus: "PERMANENT", employeeId: employeeOf(B), salary: 99_000_000 });
    expect(r.items.map((i) => i.key)).toEqual(["phone"]);
    expect(r.employeeId).toBe(employeeOf(A));     // selalu dari sesi, bukan dari isian
    await decideProfileRequest(fx.hr, r.id, { decision: "APPROVE" });
    const e = await prisma.employee.findUniqueOrThrow({ where: { id: employeeOf(A) } });
    expect(e.position).toBe("Staf");
    expect(e.phone).toBe("0899-0000-0000");
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: employeeOf(B) } })).phone).not.toBe("0899-0000-0000");
  });

  it("akun tanpa data karyawan (mis. Direktur tanpa profil) tidak dapat mengajukan", async () => {
    expect((await fail(submitProfileRequest(fx.superAdmin, { phone: "0812-9999-9999" })))?.code).toBe("FORBIDDEN");
  });

  it("validasi: telepon salah, tanggal lahir di masa depan, rekening bukan angka", async () => {
    expect((await fail(submitProfileRequest(fx.emp1, { phone: "abc" })))?.code).toBe("VALIDATION");
    expect((await fail(submitProfileRequest(fx.emp1, { birthDate: "2999-01-01" })))?.code).toBe("VALIDATION");
    expect((await fail(submitProfileRequest(fx.emp1, { bankAccountNo: "12ab" })))?.code).toBe("VALIDATION");
  });

  it("satu pengajuan menunggu per karyawan: ajukan lagi → CONFLICT; setelah dibatalkan boleh; dijaga juga oleh basis data", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    expect((await fail(submitProfileRequest(fx.emp1, { address: "Jl. Baru 2" })))?.code).toBe("CONFLICT");
    // basis data sendiri menolak baris PENDING kedua
    await expect(prisma.employeeProfileRequest.create({ data: { employeeId: employeeOf(A), requestedById: fx.emp1.userId, changes: { phone: "1" }, before: { phone: null } } })).rejects.toThrow();
    await cancelProfileRequest(fx.emp1, r.id);
    expect((await submitProfileRequest(fx.emp1, { address: "Jl. Baru 2" })).status).toBe("PENDING");
  });

  it("karyawan nonaktif tidak dapat mengajukan", async () => {
    await prisma.employee.update({ where: { id: employeeOf(A) }, data: { isActive: false } });
    expect((await fail(submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" })))?.code).toBe("FORBIDDEN");
  });
});

describe("rekening gaji", () => {
  it("nomor rekening yang diajukan terenkripsi; di mana pun hanya 4 digit terakhir yang terbaca", async () => {
    const r = await submitProfileRequest(fx.emp1, { bankName: "Bank Baru", bankAccountNo: "9876 5432 10" });
    expect(r.hasBankChange).toBe(true);
    const row = await prisma.employeeProfileRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.bankAccountEnc).toBeTruthy();
    expect(row.bankAccountEnc).not.toContain("9876543210");
    expect(decryptField(row.bankAccountEnc!)).toBe("9876543210");
    expect(row.bankAccountLast4).toBe("3210");
    // tidak ada nomor lengkap di kolom JSON, audit, maupun notifikasi
    const blob = dump([row.changes, row.before, await prisma.auditLog.findMany(), await prisma.notification.findMany()]);
    expect(blob).not.toContain("9876543210");
    expect(blob).not.toContain("9876 5432 10");
    expect(r.items.find((i) => i.key === "bankAccountNo")).toMatchObject({ before: "•••• •••• 7890", after: "•••• •••• 3210", bank: true });
  });

  it("nomor yang sama dengan yang tersimpan bukan perubahan", async () => {
    expect((await fail(submitProfileRequest(fx.emp1, { bankAccountNo: "1234567890" })))?.code).toBe("VALIDATION");
  });

  it("disetujui → rekening karyawan berganti (terenkripsi) dan nomor lama tidak tersisa", async () => {
    const r = await submitProfileRequest(fx.emp1, { bankAccountNo: "9876543210" });
    await decideProfileRequest(fx.hr, r.id, { decision: "APPROVE" });
    const e = await prisma.employee.findUniqueOrThrow({ where: { id: employeeOf(A) } });
    expect(decryptField(e.bankAccountEnc!)).toBe("9876543210");
    expect(e.bankAccountLast4).toBe("3210");
    expect(dump(await prisma.auditLog.findMany())).not.toContain("9876543210");
  });
});

describe("memutuskan", () => {
  it("HR menyetujui → data berlaku, karyawan diberi tahu, tercatat di audit", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222", birthPlace: "Sleman", birthDate: "1995-03-04" });
    const d = await decideProfileRequest(fx.hr, r.id, { decision: "APPROVE", note: "OK" });
    expect(d.status).toBe("APPROVED");
    const dto = await getEmployee(fx.hr, employeeOf(A));
    expect(dto).toMatchObject({ phone: "0813-1111-2222", birthPlace: "Sleman", birthDate: "1995-03-04" });
    const n = await listNotifications(fx.emp1);
    expect(n.items.some((x) => x.type === "profile.decision" && /disetujui/.test(x.title))).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "profile_request.approve", entityId: r.id } })).toBe(1);
  });

  it("menolak wajib beralasan (≥5 karakter); data tidak berubah; karyawan diberi tahu alasannya", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    expect((await fail(decideProfileRequest(fx.hr, r.id, { decision: "REJECT" })))?.code).toBe("VALIDATION");
    expect((await fail(decideProfileRequest(fx.hr, r.id, { decision: "REJECT", note: "no" })))?.code).toBe("VALIDATION");
    await decideProfileRequest(fx.hr, r.id, { decision: "REJECT", note: "Nomor tidak aktif" });
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: employeeOf(A) } })).phone).toBe("0812-0000-1001");
    const n = await listNotifications(fx.emp1);
    expect(n.items.find((x) => x.type === "profile.decision")?.body).toContain("Nomor tidak aktif");
  });

  it("Direktur dapat mengambil alih memutuskan pengajuan karyawan biasa", async () => {
    const r = await submitProfileRequest(fx.emp1, { address: "Jl. Baru 2" });
    expect((await decideProfileRequest(fx.superAdmin, r.id, { decision: "APPROVE" })).status).toBe("APPROVED");
  });

  it("karyawan biasa tidak dapat melihat daftar maupun memutuskan", async () => {
    const r = await submitProfileRequest(fx.emp1, { address: "Jl. Baru 2" });
    expect((await fail(listProfileRequests(fx.emp2)))?.code).toBe("FORBIDDEN");
    expect((await fail(decideProfileRequest(fx.emp2, r.id, { decision: "APPROVE" })))?.code).toBe("FORBIDDEN");
    expect((await fail(decideProfileRequest(fx.emp1, r.id, { decision: "APPROVE" })))?.code).toBe("FORBIDDEN");   // bukan juga oleh dirinya sendiri
    expect((await prisma.employeeProfileRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("PENDING");
  });

  it("ID yang bukan UUID → tidak ditemukan (bukan galat 500)", async () => {
    expect((await fail(decideProfileRequest(fx.hr, "bukan-uuid", { decision: "APPROVE" })))?.code).toBe("NOT_FOUND");
    expect((await fail(cancelProfileRequest(fx.emp1, "bukan-uuid")))?.code).toBe("NOT_FOUND");
  });

  it("dua keputusan serentak: tepat satu yang menang, data diterapkan sekali", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    const res = await Promise.allSettled([
      decideProfileRequest(fx.hr, r.id, { decision: "APPROVE" }),
      decideProfileRequest(fx.superAdmin, r.id, { decision: "APPROVE" }),
      decideProfileRequest(fx.hr, r.id, { decision: "REJECT", note: "Ditolak serentak" }),
    ]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(res.filter((x) => x.status === "rejected").every((x) => (x as PromiseRejectedResult).reason?.code === "CONFLICT")).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: { in: ["profile_request.approve", "profile_request.reject"] } } })).toBe(1);
  });

  it("menyetujui karyawan yang sudah nonaktif ditolak", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    await prisma.employee.update({ where: { id: employeeOf(A) }, data: { isActive: false } });
    expect((await fail(decideProfileRequest(fx.hr, r.id, { decision: "APPROVE" })))?.code).toBe("VALIDATION");
  });

  it("data diubah pihak lain sejak diajukan → ditandai 'stale' (tetap dapat diputuskan)", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    await prisma.employee.update({ where: { id: employeeOf(A) }, data: { phone: "0877-7777-7777" } });
    const list = await listProfileRequests(fx.hr);
    expect(list.items.find((i) => i.id === r.id)?.stale).toEqual(["Telepon"]);
  });
});

describe("pemisahan tugas: HR dan data dirinya sendiri", () => {
  it("HR tidak dapat memutuskan pengajuannya SENDIRI; Direktur dapat", async () => {
    const { actor, employeeId } = await hrWhoIsEmployee();
    const r = await submitProfileRequest(actor, { bankAccountNo: "5555666677" });
    expect((await fail(decideProfileRequest(actor, r.id, { decision: "APPROVE" })))?.code).toBe("FORBIDDEN");
    expect((await prisma.employeeProfileRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("PENDING");
    expect((await listProfileRequests(actor)).items.find((i) => i.id === r.id)).toMatchObject({ own: true, canDecide: false });
    expect((await listProfileRequests(fx.superAdmin)).items.find((i) => i.id === r.id)).toMatchObject({ own: false, canDecide: true });
    await decideProfileRequest(fx.superAdmin, r.id, { decision: "APPROVE" });
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: employeeId } })).bankAccountLast4).toBe("6677");
  });

  it("pengajuan dari akun HR: HR LAIN pun tidak dapat memutuskan (data HR disetel Direktur); HR lain tidak dihitung di lencana", async () => {
    const { actor } = await hrWhoIsEmployee();
    const hr2 = await makeUser("hr2@uji.test", "HR Dua", "HR_ADMIN");
    const r = await submitProfileRequest(actor, { bankAccountNo: "5555666677" });
    const e = await fail(decideProfileRequest(hr2, r.id, { decision: "APPROVE" }));
    expect(e?.code).toBe("FORBIDDEN");
    expect(e?.message).toMatch(/akun HR hanya dapat diputuskan oleh Direktur/);
    expect((await fail(decideProfileRequest(hr2, r.id, { decision: "REJECT", note: "Tidak sah" })))?.code).toBe("FORBIDDEN");
    expect((await prisma.employeeProfileRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("PENDING");
    const seen = (await listProfileRequests(hr2)).items.find((i) => i.id === r.id);
    expect(seen).toMatchObject({ own: false, requesterIsHr: true, canDecide: false });
    expect(await pendingProfileRequestCount(hr2)).toBe(0);
    expect((await listProfileRequests(fx.superAdmin)).items.find((i) => i.id === r.id)).toMatchObject({ requesterIsHr: true, canDecide: true });
    expect(await pendingProfileRequestCount(fx.superAdmin)).toBe(1);
  });

  it("basis data juga menolak persetujuan oleh non-Direktur atas pengajuan HR (diri sendiri maupun HR lain) — jaring pengaman bila lapisan layanan terlewati", async () => {
    const { actor, employeeId } = await hrWhoIsEmployee();
    const hr2 = await makeUser("hr2@uji.test", "HR Dua", "HR_ADMIN");
    const r = await submitProfileRequest(actor, { address: "Jl. HR 9" });
    await expect(prisma.$executeRaw`UPDATE employee_profile_requests SET status='APPROVED', "decidedById"=${actor.userId}::uuid, "decidedAt"=now() WHERE id=${r.id}::uuid`).rejects.toThrow(/hanya dapat disetujui oleh Direktur/);
    await expect(prisma.$executeRaw`UPDATE employee_profile_requests SET status='APPROVED', "decidedById"=${hr2.userId}::uuid, "decidedAt"=now() WHERE id=${r.id}::uuid`).rejects.toThrow(/hanya dapat disetujui oleh Direktur/);
    // Direktur boleh (lewat SQL langsung pun)
    await expect(prisma.$executeRaw`UPDATE employee_profile_requests SET status='APPROVED', "decidedById"=${fx.superAdmin.userId}::uuid, "decidedAt"=now() WHERE id=${r.id}::uuid`).resolves.toBeDefined();
    expect(employeeId).toBeTruthy();
  });

  it("pengajuan akun HR hanya memberi tahu Direktur (HR lain tidak, karena tidak dapat memutuskan); pengajuan karyawan biasa memberi tahu HR dan Direktur", async () => {
    const { actor } = await hrWhoIsEmployee();
    const hr2 = await makeUser("hr2@uji.test", "HR Dua", "HR_ADMIN");
    await submitProfileRequest(actor, { address: "Jl. HR 9" });
    expect((await listNotifications(fx.superAdmin)).items.some((n) => n.type === "profile.request")).toBe(true);
    expect((await listNotifications(hr2)).items.some((n) => n.type === "profile.request")).toBe(false);
    expect((await listNotifications(fx.hr)).items.some((n) => n.type === "profile.request")).toBe(false);
    await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    expect((await listNotifications(fx.hr)).items.some((n) => n.type === "profile.request" && /Ayu/.test(n.title))).toBe(true);
    expect((await listNotifications(fx.emp1)).items.some((n) => n.type === "profile.request")).toBe(false);   // pengaju tidak diberi tahu soal dirinya
  });

  it("lencana: HR tidak menghitung pengajuannya sendiri; Direktur menghitung semuanya", async () => {
    const { actor } = await hrWhoIsEmployee();
    await submitProfileRequest(actor, { address: "Jl. HR 9" });
    await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    expect(await pendingProfileRequestCount(actor)).toBe(1);
    expect(await pendingProfileRequestCount(fx.superAdmin)).toBe(2);
  });
});

describe("membatalkan & riwayat", () => {
  it("pemilik dapat membatalkan selama menunggu; milik orang lain = tidak ditemukan; sesudah diputuskan = CONFLICT", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    expect((await fail(cancelProfileRequest(fx.emp2, r.id)))?.code).toBe("NOT_FOUND");
    expect((await cancelProfileRequest(fx.emp1, r.id)).status).toBe("CANCELLED");
    expect((await fail(cancelProfileRequest(fx.emp1, r.id)))?.code).toBe("CONFLICT");
    expect((await fail(decideProfileRequest(fx.hr, r.id, { decision: "APPROVE" })))?.code).toBe("CONFLICT");
  });

  it("riwayat saya hanya memuat pengajuan sendiri", async () => {
    await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    await submitProfileRequest(fx.emp2, { phone: "0814-2222-3333" });
    const mine = await listMyProfileRequests(fx.emp1);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.employeeId).toBe(employeeOf(A));
  });

  it("yang sudah diputuskan terkunci di basis data: tidak dapat diubah atau dihapus", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    await decideProfileRequest(fx.hr, r.id, { decision: "APPROVE" });
    await expect(prisma.$executeRaw`UPDATE employee_profile_requests SET "decisionNote"='diubah' WHERE id=${r.id}::uuid`).rejects.toThrow(/terkunci/);
    await expect(prisma.$executeRaw`DELETE FROM employee_profile_requests WHERE id=${r.id}::uuid`).rejects.toThrow(/tidak boleh dihapus/);
  });

  it("isi pengajuan yang masih menunggu pun tidak dapat diubah diam-diam", async () => {
    const r = await submitProfileRequest(fx.emp1, { phone: "0813-1111-2222" });
    await expect(prisma.$executeRaw`UPDATE employee_profile_requests SET changes='{"phone":"0800"}'::jsonb WHERE id=${r.id}::uuid`).rejects.toThrow(/tidak dapat diubah/);
  });
});

describe("tempat & tanggal lahir pada formulir HR", () => {
  const base = { employeeNo: "TE-777", fullName: "Dewi Lestari", position: "Staf", employmentStatus: "PERMANENT", joinDate: "2025-01-01" };
  it("tersimpan, tampil di DTO dan di ekspor", async () => {
    const e = await createEmployee(fx.hr, { ...base, birthPlace: "Yogyakarta", birthDate: "1992-05-17" });
    expect(e).toMatchObject({ birthPlace: "Yogyakarta", birthDate: "1992-05-17" });
    const t = await employeesTable(fx.hr, {});
    expect(t.columns.map((c) => c.key)).toEqual(expect.arrayContaining(["birthPlace", "birthDate"]));
    expect(t.rows.find((r) => r.employeeNo === "TE-777")).toMatchObject({ birthPlace: "Yogyakarta", birthDate: "1992-05-17" });
  });
  it("tidak dikirim = tidak diubah (pemanggil lama tidak menghapus); kosong = hapus", async () => {
    const e = await createEmployee(fx.hr, { ...base, birthPlace: "Yogyakarta", birthDate: "1992-05-17" });
    const kept = await updateEmployee(fx.hr, e.id, { ...base, position: "Staf Senior" });
    expect(kept).toMatchObject({ position: "Staf Senior", birthPlace: "Yogyakarta", birthDate: "1992-05-17" });
    const cleared = await updateEmployee(fx.hr, e.id, { ...base, birthPlace: "", birthDate: "" });
    expect(cleared).toMatchObject({ birthPlace: null, birthDate: null });
  });
  it("tanggal lahir di masa depan atau sebelum 1900 ditolak", async () => {
    expect((await fail(createEmployee(fx.hr, { ...base, birthDate: "2999-01-01" })))?.code).toBe("VALIDATION");
    await expect(prisma.employee.update({ where: { id: employeeOf(A) }, data: { birthDate: isoToDate("1800-01-01") } })).rejects.toThrow();
  });
});

/**
 * Persuratan tahap 4: Surat Tugas (INT-002) diterbitkan lewat mesin dokumen. Data penugasan terstruktur → isi surat dibangkitkan → saat disetujui
 * terbit nomor master + AssignmentLetter (uang harian, jadwal, ketersediaan) dalam satu transaksi; PDF resmi = PDF dokumen; pembatalan berantai.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { isoToDate } from "@/server/json";
import type { Actor } from "@/server/actor";
import { addDays, todayIso } from "@/lib/time";
import { resetDb, makeUser } from "../helpers/db";
import { reviewVersion } from "../helpers/letter-version";
import { createLetter, updateLetter, submitLetter, approveLetter, cancelLetter, getLetter } from "@/server/services/letters/documents";
import { listTypes } from "@/server/services/letters/types";
import { assignmentPdfFile, cancelAssignment, getAssignmentForPdf, issueReceipt, listAssignments, listMyAssignments, voidReceipt } from "@/server/services/assignments";
import { PDFDocument } from "pdf-lib";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildFrame } from "@/server/services/letters/frame";

let direktur: Actor, hr: Actor, manajer: Actor, staf: Actor;
let stafEmp = "", hrEmp = "";
const fail = async (pr: Promise<unknown>) => { try { await pr; return null; } catch (e) { return e as AppError; } };
const FORBIDDEN = { code: "FORBIDDEN" }, VALIDATION = { code: "VALIDATION" }, CONFLICT = { code: "CONFLICT" };
const day = () => addDays(todayIso("Asia/Jakarta"), 3);
async function emp(no: string, name: string, extra: Record<string, unknown> = {}) {
  return prisma.employee.create({ data: { employeeNo: no, fullName: name, position: name, joinDate: isoToDate("2026-01-05"), employmentStatus: "PERMANENT", ...extra } as never });
}
const payload = (over: Record<string, unknown> = {}) => ({ purpose: "Pendampingan pelatihan di klien", destination: "Bandung", startDate: day(), endDate: addDays(day(), 2), details: "Mendampingi instruktur", assignees: [{ employeeId: stafEmp, dailyRate: 300_000 }], ...over });
async function tugasType() { await listTypes(direktur); return prisma.letterType.findFirstOrThrow({ where: { series: "INT", code: 2 } }); }
async function issued(creator: Actor = hr, signer: Actor = manajer) {
  const d = await createLetter(creator, { typeId: (await tugasType()).id });
  await updateLetter(creator, d.id, { assignment: payload(), signerId: signer.userId });
  await submitLetter(creator, d.id);
  return approveLetter(signer, d.id, { version: await reviewVersion(d.id) });
}

beforeEach(async () => {
  await resetDb();
  direktur = await makeUser("dir@uji.test", "Direktur", "SUPER_ADMIN", (await emp("D-1", "Direktur Utama")).id);
  hrEmp = (await emp("H-1", "HR Uji")).id;
  hr = await makeUser("hr@uji.test", "HR Uji", "HR_ADMIN", hrEmp);
  manajer = await makeUser("mgr@uji.test", "Manajer Operasional", "EMPLOYEE", (await emp("M-1", "Manajer Operasional", { jobLevel: "MANAGER" })).id);
  stafEmp = (await emp("S-1", "Staf Admisi")).id;
  staf = await makeUser("staf@uji.test", "Staf Admisi", "EMPLOYEE", stafEmp);
});

describe("Surat Tugas via Persuratan (INT-002)", () => {
  it("kustodi data akun HR/Direktur: HR tidak dapat menyusun surat tugas (uang harian) untuk HR lain sejak draf; Direktur dapat", async () => {
    const hr2Emp = (await emp("H-2", "HR Kedua")).id;
    await makeUser("hr2@uji.test", "HR Kedua", "HR_ADMIN", hr2Emp);
    const forHr2 = payload({ assignees: [{ employeeId: hr2Emp, dailyRate: 300_000 }] });
    const d = await createLetter(hr, { typeId: (await tugasType()).id });
    const e = await fail(updateLetter(hr, d.id, { assignment: forHr2 }));
    expect(e).toMatchObject(FORBIDDEN);
    expect(e!.message).toMatch(/Admin\/HR atau Direktur/);
    const dd = await createLetter(direktur, { typeId: (await tugasType()).id });
    expect(await fail(updateLetter(direktur, dd.id, { assignment: forHr2 }))).toBeNull();
  });

  it("hanya HR/Direktur yang dapat membuat; jenis tersembunyi bagi staf", async () => {
    const t = await tugasType();
    expect((await listTypes(hr)).some((x) => x.id === t.id)).toBe(true);
    expect((await listTypes(staf)).some((x) => x.id === t.id)).toBe(false);
    expect(await fail(createLetter(staf, { typeId: t.id }))).toMatchObject(FORBIDDEN);
    expect(await fail(createLetter(manajer, { typeId: t.id }))).toMatchObject(FORBIDDEN);
    expect((await createLetter(direktur, { typeId: t.id })).kind).toBe("TUGAS");
  });

  it("isi dibangkitkan dari data penugasan; isi tidak dapat diketik; HR tidak boleh menugaskan diri sendiri; karyawan nonaktif ditolak", async () => {
    const d = await createLetter(hr, { typeId: (await tugasType()).id });
    const u = await updateLetter(hr, d.id, { assignment: payload() });
    expect(u.subject).toBe("Surat Tugas"); // perihal cukup "Surat Tugas": maksud penugasan sudah tertera pada badan surat
    expect(JSON.stringify(u.body)).toContain("Staf Admisi"); expect(JSON.stringify(u.body)).not.toContain("300"); // uang harian tidak dicetak di surat
    expect(await fail(updateLetter(hr, d.id, { body: { type: "doc", content: [{ type: "paragraph" }] } }))).toMatchObject(VALIDATION);
    expect(await fail(updateLetter(hr, d.id, { assignment: payload({ assignees: [{ employeeId: hrEmp, dailyRate: 1 }] }) }))).toMatchObject(VALIDATION);
    await prisma.employee.update({ where: { id: stafEmp }, data: { isActive: false } });
    expect(await fail(updateLetter(hr, d.id, { assignment: payload() }))).toMatchObject(VALIDATION);
    await prisma.employee.update({ where: { id: stafEmp }, data: { isActive: true } });
    expect(await fail(submitLetter(hr, (await createLetter(hr, { typeId: (await tugasType()).id })).id))).toMatchObject(VALIDATION); // belum ada data penugasan
    // Direktur boleh menugaskan dirinya
    const dd = await createLetter(direktur, { typeId: (await tugasType()).id });
    expect((await updateLetter(direktur, dd.id, { assignment: payload({ assignees: [{ employeeId: (await prisma.employee.findFirstOrThrow({ where: { userId: direktur.userId } })).id, dailyRate: 0 }] }) })).assignment).toBeTruthy();
  });

  it("disetujui → nomor master TE-INT/002, surat tugas terbit dengan nomor sama (tanpa penomoran lama), penerima diberi tahu, PDF = PDF dokumen", async () => {
    const out = await issued();
    expect(out.number).toMatch(/^001\/TE-INT\/002\//);
    const a = await prisma.assignmentLetter.findUniqueOrThrow({ where: { letterDocumentId: out.id }, include: { assignees: true } });
    expect(a).toMatchObject({ number: out.number, status: "ISSUED", seqNo: null, seqYear: null });
    expect(a.number).not.toContain("/ST/");
    expect(a.assignees).toHaveLength(1); expect(Number(a.assignees[0]!.total)).toBe(900_000); // 3 hari × 300.000
    expect(a.issuedById).toBe(hr.userId);
    expect(await prisma.notification.count({ where: { userId: staf.userId, type: "assignment.issued" } })).toBe(1);
    const my = await listMyAssignments(staf);
    expect(my.map((m) => m.number)).toEqual([out.number]);
    const pdf = await getAssignmentForPdf(staf, a.id);
    const row = await prisma.letterDocument.findUniqueOrThrow({ where: { id: out.id } });
    expect(pdf.engineFileId).toBe(row.pdfFileId);
    expect((await listAssignments(hr)).items.map((x) => x.number)).toContain(out.number);
    // data penugasan terkunci setelah terbit
    await expect(prisma.$executeRaw`UPDATE letter_documents SET assignment = '{}'::jsonb WHERE id = ${out.id}::uuid`).rejects.toThrow(/HRIS-GUARD/);
    // dokumen penugasan memuat rujukan surat tugas
    expect((await getLetter(hr, out.id)).assignmentId).toBe(a.id);
  });

  it("uang harian oleh HR/Direktur; pembatalan dokumen diblok selama bukti aktif; lalu berantai membatalkan surat tugas", async () => {
    const out = await issued();
    const a = await prisma.assignmentLetter.findUniqueOrThrow({ where: { letterDocumentId: out.id }, include: { assignees: true } });
    const r = await issueReceipt(hr, { assigneeId: a.assignees[0]!.id, method: "CASH" });
    expect(await fail(issueReceipt(staf, { assigneeId: a.assignees[0]!.id, method: "CASH" }))).toMatchObject(FORBIDDEN);
    expect(await fail(cancelLetter(direktur, out.id, { note: "Batal tugas" }))).toMatchObject(CONFLICT);
    expect((await getLetter(direktur, out.id)).status).toBe("ISSUED"); // rollback utuh
    await voidReceipt(direktur, r.id, { reason: "Salah nominal" });
    expect(await fail(cancelAssignment(hr, a.id, { reason: "Lewat jalur lama" }))).toMatchObject(CONFLICT); // harus dari Persuratan
    await cancelLetter(direktur, out.id, { note: "Penugasan dibatalkan" });
    expect((await prisma.assignmentLetter.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("CANCELLED");
    expect(await prisma.notification.count({ where: { userId: staf.userId, type: "assignment.cancelled" } })).toBe(1);
  });

  it("gagal membuat surat tugas (mis. penugas kehilangan wewenang) → nomor dokumen tidak terpakai", async () => {
    const d = await createLetter(hr, { typeId: (await tugasType()).id });
    await updateLetter(hr, d.id, { assignment: payload(), signerId: manajer.userId });
    await submitLetter(hr, d.id);
    await prisma.user.update({ where: { id: hr.userId }, data: { role: "EMPLOYEE" } });
    expect(await fail(approveLetter(manajer, d.id, { version: await reviewVersion(d.id) }))).toBeTruthy();
    await prisma.user.update({ where: { id: hr.userId }, data: { role: "HR_ADMIN" } });
    expect((await approveLetter(manajer, d.id, { version: await reviewVersion(d.id) })).number).toMatch(/^001\//);
    expect(await prisma.assignmentLetter.count()).toBe(1);
  });
});

describe("PDF Surat Tugas dibatalkan: salinan status bertanda DIBATALKAN", () => {
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  it("sebelum dibatalkan = PDF resmi apa adanya; sesudah dibatalkan (lewat Persuratan) unduhan penerima & HR = salinan bertanda, arsip asli utuh, penerima diberi tahu untuk menghentikan pemakaian salinan lama", async () => {
    const out = await issued();
    const a = await prisma.assignmentLetter.findUniqueOrThrow({ where: { letterDocumentId: out.id } });
    const row = await prisma.letterDocument.findUniqueOrThrow({ where: { id: out.id } });
    const live = await assignmentPdfFile(staf, a.id);
    expect(live.cancelled).toBe(false);
    expect(live.fileName).toBe(`Surat_Tugas_${a.number}`.replace(/[^0-9A-Za-z]+/g, "_") + ".pdf");
    expect(sha(live.bytes)).toBe(row.pdfSha256);

    await cancelLetter(direktur, out.id, { note: "Penugasan dibatalkan klien" });
    for (const who of [staf, hr]) {
      const f = await assignmentPdfFile(who, a.id);
      expect(f.cancelled).toBe(true);
      expect(f.fileName).toMatch(/_DIBATALKAN\.pdf$/);
      expect(sha(f.bytes)).not.toBe(row.pdfSha256);                                   // BUKAN PDF asli tanpa tanda
      const meta = await PDFDocument.load(f.bytes);
      expect(meta.getSubject()).toContain("DIBATALKAN");
      expect(meta.getPageCount()).toBe((await PDFDocument.load(live.bytes)).getPageCount());
    }
    // arsip asli tidak berubah
    const stored = Buffer.from((await prisma.storedFile.findUniqueOrThrow({ where: { id: row.pdfFileId! } })).data);
    expect(sha(stored)).toBe(row.pdfSha256);
    // tercatat & hak akses tetap: hanya penerima/pengelola
    expect((await prisma.auditLog.findMany({ where: { action: "assignment.download", entityId: a.id }, orderBy: { id: "desc" }, take: 1 }))[0]!.summary).toContain("salinan status DIBATALKAN");
    const other = await makeUser("lain@uji.test", "Staf Lain", "EMPLOYEE", (await emp("S-9", "Staf Lain")).id);
    expect(await fail(assignmentPdfFile(other, a.id))).toMatchObject({ code: "NOT_FOUND" });
    // penerima diberi tahu, termasuk agar menghentikan pemakaian salinan PDF yang sudah dimiliki
    const n = await prisma.notification.findFirstOrThrow({ where: { userId: staf.userId, type: "assignment.cancelled" } });
    expect(n.body).toContain("Penugasan dibatalkan klien");
    expect(n.body).toContain("Hentikan penggunaan salinan PDF");
  });
});

describe("Perihal Surat Tugas = \"Surat Tugas\" (detail ada di badan surat)", () => {
  const LONG = "Surat Tugas: Pendampingan Sertifikasi + Penutupan Global Skill Training TA. 2026 di Kantor Pusat dan Lokasi Mitra Kerja Sama";
  const migration = () => {
    const sql = readFileSync(join(process.cwd(), "prisma/migrations/20261118120000_surat_tugas_perihal/migration.sql"), "utf8");
    return sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").split(";").map((x) => x.trim()).filter(Boolean);
  };

  it("perihal tetap \"Surat Tugas\" walau tujuan panjang atau klien mengirim perihal sendiri; badan surat tetap memuat tujuan", async () => {
    const d = await createLetter(hr, { typeId: (await tugasType()).id });
    const u = await updateLetter(hr, d.id, { assignment: payload({ purpose: "Pendampingan Sertifikasi + Penutupan Global Skill Training TA. 2026 di Kantor Pusat dan Lokasi Mitra Kerja Sama" }), subject: "Perihal buatan klien" });
    expect(u.subject).toBe("Surat Tugas");
    expect(JSON.stringify(u.body)).toContain("Pendampingan Sertifikasi + Penutupan Global Skill Training");
  });

  it("draf lama berperihal panjang: bingkai PDF memakai \"Surat Tugas\", dan sunting apa pun menormalkan perihal tersimpan", async () => {
    const t = await tugasType();
    const d = await createLetter(hr, { typeId: t.id });
    await updateLetter(hr, d.id, { assignment: payload(), signerId: manajer.userId });
    await prisma.letterDocument.update({ where: { id: d.id }, data: { subject: LONG } });          // keadaan sebelum perbaikan
    const row = await prisma.letterDocument.findUniqueOrThrow({ where: { id: d.id }, include: { type: true } });
    expect((await buildFrame(row, { number: null, date: "2026-02-10", signerUserId: manajer.userId, draft: true })).frame.subject).toBe("Surat Tugas");
    expect((await updateLetter(hr, d.id, { cc: [] })).subject).toBe("Surat Tugas");
    expect((await prisma.letterDocument.findUniqueOrThrow({ where: { id: d.id } })).subject).toBe("Surat Tugas");
  });

  it("surat tugas arsip-saja tetap memakai perihal yang diketik (register surat pindaian)", async () => {
    const d = await createLetter(hr, { typeId: (await tugasType()).id, archiveOnly: true });
    expect((await updateLetter(hr, d.id, { subject: "Surat Tugas: Arsip lama Bandung" })).subject).toBe("Surat Tugas: Arsip lama Bandung");
  });

  it("migrasi data: hanya draf Surat Tugas non-final yang diseragamkan; terbit/dibatalkan, arsip-saja, dan jenis lain tidak disentuh", async () => {
    const t = await tugasType();
    const stmts = migration();
    expect(stmts).toHaveLength(1);
    const setSubject = (id: string, subject: string) => prisma.letterDocument.update({ where: { id }, data: { subject } });
    const mk = async () => (await createLetter(hr, { typeId: t.id })).id;
    const draft = await mk(); await setSubject(draft, LONG);
    const inReview = await mk(); await setSubject(inReview, LONG);
    const returned = await mk(); await setSubject(returned, LONG);
    await prisma.$executeRawUnsafe(`UPDATE letter_documents SET status = 'IN_REVIEW' WHERE id IN ('${inReview}','${returned}')`);
    await prisma.$executeRawUnsafe(`UPDATE letter_documents SET status = 'RETURNED' WHERE id = '${returned}'`);
    const archive = (await createLetter(hr, { typeId: t.id, archiveOnly: true })).id; await setSubject(archive, LONG);
    await listTypes(direktur);
    const other = await prisma.letterType.findFirstOrThrow({ where: { series: "INT", code: 5 } });
    const otherDoc = (await createLetter(hr, { typeId: other.id })).id; await setSubject(otherDoc, "Surat Tugas: bukan jenis penugasan");
    const live = await issued(); const dead = await issued();
    await cancelLetter(direktur, dead.id, { note: "Penugasan dibatalkan" });
    await prisma.$executeRawUnsafe(`ALTER TABLE letter_documents DISABLE TRIGGER letter_documents_guard`);        // meniru surat terbit/dibatalkan lama yang berperihal panjang
    try { await prisma.$executeRawUnsafe(`UPDATE letter_documents SET subject = '${LONG}' WHERE id IN ('${live.id}','${dead.id}')`); }
    finally { await prisma.$executeRawUnsafe(`ALTER TABLE letter_documents ENABLE TRIGGER letter_documents_guard`); }

    expect(await prisma.$executeRawUnsafe(stmts[0]!)).toBe(3);                                                      // draf, dalam tinjauan, dikembalikan
    const sub = async (id: string) => (await prisma.letterDocument.findUniqueOrThrow({ where: { id } })).subject;
    for (const id of [draft, inReview, returned]) expect(await sub(id)).toBe("Surat Tugas");
    expect(await sub(archive)).toBe(LONG);
    expect(await sub(otherDoc)).toBe("Surat Tugas: bukan jenis penugasan");
    expect(await sub(live.id)).toBe(LONG);
    expect(await sub(dead.id)).toBe(LONG);
    expect(await prisma.$executeRawUnsafe(stmts[0]!)).toBe(0);                                                      // idempoten
  });
});

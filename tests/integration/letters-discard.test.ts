/**
 * Buang draf surat (soft delete): pembuat (atau Direktur/HR, dengan notifikasi ke pembuat), hanya status Draf yang belum bernomor. Baris tetap ada (jejak), hilang dari daftar, tidak dapat dibuka/diubah/diajukan/dipulihkan,
 * lampirannya tidak dapat dibuka, dan semuanya dikunci pula oleh trigger/CHECK basis data. Surat yang diajukan harus ditarik dulu; yang sudah terbit tidak dapat dibuang.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { isoToDate } from "@/server/json";
import type { Actor } from "@/server/actor";
import { resetDb, makeUser } from "../helpers/db";
import { reviewVersion } from "../helpers/letter-version";
import { approveLetter, createLetter, discardLetter, getLetter, listLetters, submitLetter, updateLetter, withdrawLetter, letterPdf } from "@/server/services/letters/documents";
import { listTypes } from "@/server/services/letters/types";
import { uploadAttachment } from "@/server/services/letters/attachments";
import { PDFDocument } from "pdf-lib";
import { canReadLetterPdf } from "@/server/services/letters/access";
import { verifyByToken } from "@/server/services/letters/public";
import { doc, p } from "@/lib/documents/builders";

let direktur: Actor, manajer: Actor, staf: Actor, staf2: Actor, hr: Actor;
const fail = async (pr: Promise<unknown>) => { try { await pr; return null; } catch (e) { return e as AppError; } };
const FORBIDDEN = { code: "FORBIDDEN" }, NOT_FOUND = { code: "NOT_FOUND" }, CONFLICT = { code: "CONFLICT" };

async function emp(no: string, name: string, position: string, extra: Record<string, unknown> = {}) {
  return prisma.employee.create({ data: { employeeNo: no, fullName: name, position, joinDate: isoToDate("2026-01-05"), employmentStatus: "PERMANENT", ...extra } as never });
}
const complete = { subject: "Permohonan uji buang", recipientLines: ["Bapak Penerima Uji", "PT Contoh"], body: doc(p("Isi surat uji yang lengkap.", { textAlign: "justify" })) };
async function newDraft(creator: Actor = staf, ready = false) {
  await listTypes(direktur);
  const t = await prisma.letterType.findFirstOrThrow({ where: { series: "EKS", code: 3 } });
  const d = await createLetter(creator, { typeId: t.id });
  return ready ? updateLetter(creator, d.id, { ...complete, signerId: direktur.userId }) : d;
}
const row = (id: string) => prisma.letterDocument.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDb();
  direktur = await makeUser("dir@uji.test", "Direktur Uji", "SUPER_ADMIN", (await emp("D-1", "Direktur Uji", "Direktur Utama")).id);
  manajer = await makeUser("mgr@uji.test", "Manajer Uji", "EMPLOYEE", (await emp("M-1", "Manajer Uji", "Manajer Pemasaran", { jobLevel: "MANAGER" })).id);
  staf = await makeUser("staf@uji.test", "Staf Uji", "EMPLOYEE", (await emp("S-1", "Staf Uji", "Staf Admisi")).id);
  staf2 = await makeUser("staf2@uji.test", "Staf Dua", "EMPLOYEE", (await emp("S-2", "Staf Dua", "Staf Sosmed")).id);
  hr = await makeUser("hr@uji.test", "HR Uji", "HR_ADMIN", (await emp("H-1", "HR Uji", "HR Officer")).id);
});

describe("membuang draf", () => {
  it("pembuat membuang draf: hilang dari daftar (semua cakupan), tidak dapat dibuka, tercatat di Audit Log dan riwayat surat; barisnya tetap ada", async () => {
    const d = await newDraft(staf, true);
    const keep = await newDraft(staf);
    expect((await getLetter(staf, d.id)).can.discard).toBe(true);
    const r = await discardLetter(staf, d.id);
    expect(r.id).toBe(d.id);
    expect((await listLetters(staf, { scope: "mine" })).items.map((x) => x.id)).toEqual([keep.id]);
    expect((await listLetters(direktur, { scope: "all" })).items.map((x) => x.id)).toEqual([keep.id]);
    expect((await listLetters(staf, { scope: "mine", status: "DRAFT" })).total).toBe(1);
    for (const who of [staf, direktur, hr]) expect(await fail(getLetter(who, d.id)), who.userId).toMatchObject(NOT_FOUND);
    const kept = await row(d.id);
    expect([kept.status, kept.discardedById, kept.discardedAt !== null, kept.number]).toEqual(["DRAFT", staf.userId, true, null]);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "letter.discard", entityId: d.id } });
    expect(audit.summary).toMatch(/Draf surat .* dibuang/);
    expect(await prisma.letterEvent.count({ where: { documentId: d.id, action: "DISCARDED" } })).toBe(1);
  });

  it("draf orang lain: Direktur dan HR boleh membuang, pembuat diberi notifikasi; karyawan lain/penandatangan non-HR tidak (404/403)", async () => {
    const d = await newDraft(staf, true);
    expect(await fail(discardLetter(staf2, d.id))).toMatchObject(NOT_FOUND);            // tidak terlihat → 404 (anti-IDOR)
    expect((await row(d.id)).discardedAt).toBeNull();
    expect((await getLetter(direktur, d.id)).can.discard).toBe(true);
    expect((await getLetter(staf, d.id)).can.discard).toBe(true);
    await discardLetter(direktur, d.id);
    expect((await row(d.id)).discardedById).toBe(direktur.userId);
    const n = await prisma.notification.findMany({ where: { type: "letter.discarded" } });
    expect(n).toHaveLength(1);
    expect(n[0]!.userId).toBe(staf.userId);
    expect(n[0]!.title).toMatch(/dihapus oleh Direktur/);
    expect(n[0]!.body).toContain("Direktur Uji");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "letter.discard", entityId: d.id } });
    expect(audit.summary).toMatch(/oleh Direktur \(bukan pembuatnya\)/);
    const ev = await prisma.letterEvent.findFirstOrThrow({ where: { documentId: d.id, action: "DISCARDED" } });
    expect(ev.note).toMatch(/Direktur/);
  });

  it("HR membuang draf karyawan: pembuat diberi notifikasi 'dihapus oleh Admin/HR'; draf buatan sendiri tidak memicu notifikasi", async () => {
    const d = await newDraft(staf, true);
    expect(await fail(discardLetter(hr, d.id))).toMatchObject(NOT_FOUND);              // jenis tanpa hak lihat HR: HR tidak melihat → tidak dapat membuang
    await prisma.letterType.updateMany({ data: { hrCanView: true } });                   // dengan hak lihat HR (hrCanView)
    expect((await getLetter(hr, d.id)).can.discard).toBe(true);
    await discardLetter(hr, d.id);
    const n = await prisma.notification.findMany({ where: { type: "letter.discarded" } });
    expect(n).toHaveLength(1);
    expect(n[0]!.userId).toBe(staf.userId);
    expect(n[0]!.title).toMatch(/Admin\/HR/);
    const own = await newDraft(staf, true);
    await discardLetter(staf, own.id);
    expect(await prisma.notification.count({ where: { type: "letter.discarded" } })).toBe(1);   // buang sendiri: tidak ada notifikasi baru
  });

  it("HR tidak boleh membuang draf buatan Direktur atau HR lain (kustodi data akun HR/Direktur ada pada Direktur); Direktur boleh membuang draf HR", async () => {
    const dirDraft = await newDraft(direktur);
    const e = await fail(discardLetter(hr, dirDraft.id));
    expect(["FORBIDDEN", "NOT_FOUND"]).toContain(e?.code);                              // HR tidak melihat / tidak berwenang atas draf Direktur
    expect((await row(dirDraft.id)).discardedAt).toBeNull();
    const hrDraft = await newDraft(hr);
    await discardLetter(direktur, hrDraft.id);
    expect((await row(hrDraft.id)).discardedById).toBe(direktur.userId);
    expect((await prisma.notification.findFirstOrThrow({ where: { type: "letter.discarded" } })).userId).toBe(hr.userId);
  });

  it("sekali saja: membuang lagi = tidak ditemukan; tidak dapat disunting, diajukan, ditarik, atau dibuka PDF-nya", async () => {
    const d = await newDraft(staf, true);
    await discardLetter(staf, d.id);
    for (const op of [() => discardLetter(staf, d.id), () => updateLetter(staf, d.id, { subject: "ubah" }), () => submitLetter(staf, d.id), () => withdrawLetter(staf, d.id), () => letterPdf(staf, d.id)]) {
      expect(await fail(op())).toMatchObject(NOT_FOUND);
    }
  });

  it("surat yang menunggu penandatangan harus ditarik dulu; setelah ditarik (kembali Draf, tetap tanpa nomor) boleh dibuang", async () => {
    const d = await newDraft(staf, true);
    await submitLetter(staf, d.id);
    const e = await fail(discardLetter(staf, d.id));
    expect(e).toMatchObject(CONFLICT);
    expect(e!.message).toMatch(/Tarik kembali/);
    await withdrawLetter(staf, d.id);
    expect((await getLetter(staf, d.id)).can.discard).toBe(true);
    await discardLetter(staf, d.id);
    expect((await row(d.id)).discardedAt).not.toBeNull();
  });

  it("surat terbit tidak dapat dibuang (tombol tidak ada, server menolak, nomor tetap)", async () => {
    const d = await newDraft(staf, true);
    await submitLetter(staf, d.id);
    const issued = await approveLetter(direktur, d.id, { version: await reviewVersion(d.id) });
    expect(issued.number).toBeTruthy();
    expect(issued.can.discard).toBe(false);
    expect(await fail(discardLetter(staf, d.id))).toMatchObject(CONFLICT);
    const after = await row(d.id);
    expect([after.status, after.discardedAt, after.number]).toEqual(["ISSUED", null, issued.number]);
  });

  it("tidak ada nomor yang terbuang: nomor berikutnya tetap berurutan setelah draf dibuang", async () => {
    const dropped = await newDraft(staf, true);
    await discardLetter(staf, dropped.id);
    const d = await newDraft(staf, true);
    await submitLetter(staf, d.id);
    expect((await approveLetter(direktur, d.id, { version: await reviewVersion(d.id) })).number).toMatch(/^001\//);
  });

  it("lampiran draf yang dibuang tidak dapat dibuka siapa pun dan token verifikasinya tidak dikenal publik", async () => {
    const d = await newDraft(staf, true);
    const pdf = await PDFDocument.create(); pdf.addPage();
    await uploadAttachment(staf, d.id, { title: "Proposal Lengkap", mode: "SEPARATE", name: "proposal.pdf", bytes: await pdf.save() });
    const att = await prisma.letterAttachment.findFirstOrThrow({ where: { documentId: d.id } });
    expect(att.fileId).toBeTruthy();
    expect(await canReadLetterPdf(staf, att.fileId!)).toBe(true);                       // sebelum dibuang: pembuat dapat membuka
    await discardLetter(staf, d.id);
    for (const who of [staf, direktur, hr]) expect(await canReadLetterPdf(who, att.fileId!), who.userId).toBe(false);
    expect(await verifyByToken((await row(d.id)).verifyToken)).toBeNull();
  });
});

describe("penjaga basis data", () => {
  const raw = (sql: string) => prisma.$executeRawUnsafe(sql);
  it("draf yang dibuang terkunci: tidak dapat dipulihkan, diajukan, atau diubah lewat SQL; baris tetap tidak boleh dihapus", async () => {
    const d = await newDraft(staf, true);
    await discardLetter(staf, d.id);
    await expect(raw(`UPDATE letter_documents SET "discardedAt" = NULL WHERE id = '${d.id}'`)).rejects.toThrow(/terkunci/);
    await expect(raw(`UPDATE letter_documents SET status = 'IN_REVIEW' WHERE id = '${d.id}'`)).rejects.toThrow(/terkunci/);
    await expect(raw(`UPDATE letter_documents SET subject = 'x' WHERE id = '${d.id}'`)).rejects.toThrow(/terkunci/);
    await expect(raw(`DELETE FROM letter_documents WHERE id = '${d.id}'`)).rejects.toThrow(/tidak boleh dihapus/);
  });

  it("hanya draf tanpa nomor yang dapat ditandai dibuang, dan pembuang wajib tercatat (trigger + CHECK)", async () => {
    const d = await newDraft(staf, true);
    await expect(raw(`UPDATE letter_documents SET "discardedAt" = now() WHERE id = '${d.id}'`)).rejects.toThrow();   // pembuang wajib tercatat
    await submitLetter(staf, d.id);
    const issued = await approveLetter(direktur, d.id, { version: await reviewVersion(d.id) });
    expect(issued.number).toBeTruthy();
    await expect(raw(`UPDATE letter_documents SET "discardedAt" = now(), "discardedById" = '${staf.userId}' WHERE id = '${d.id}'`)).rejects.toThrow();
    expect((await row(d.id)).discardedAt).toBeNull();
  });
});

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma, transaction, type Db, type Tx } from "../../db";
import { env } from "../../env";
import { Errors } from "../../errors";
import { actorCan, type Actor } from "../../actor";
import { assertMayManageEmployeesData } from "../../employee-guard";
import { can } from "@/lib/permissions";
import { parseInput } from "../../validate";
import { writeAudit } from "../../audit";
import { notifyUsers } from "../notifications";
import { hasPlaceholder, normalizeDoc, validateDoc, type PmDoc } from "@/lib/documents/content";
import { canSignOwn, canTakeOver, hasRecipientBlock, isEditable, isEligibleSigner, LETTER_STATUS_LABEL, letterKind, type LetterKind, type LetterStatus } from "@/lib/documents/policy";
import { formatDocNumber } from "@/lib/documents/text";
import { stampCancelledCopy } from "@/lib/documents/cancelled-stamp";
import { requiredText, uuid } from "@/lib/validation/common";
import { doc, p } from "@/lib/documents/builders";
import type { Paged } from "@/lib/types";
import { ensureDefaultTypes } from "./types";
import { inspectPdf, toAttachmentDto, type AttachmentDto } from "./attachments";
import { assignmentIdForLetterDoc, assignmentSchema, cancelAssignmentIn, createAssignmentIn } from "../assignments";
import { buildAssignmentBody, TUGAS_SUBJECT, type AssignmentPayload } from "@/lib/documents/assignment-body";
import { storeFile } from "../files";
import { isDirector, loadVisible, personFacts, requireLetters, LETTER_INCLUDE } from "./access";
import { getLetterSettings, buildFrame, renderLetterPdf } from "./frame";

export interface LetterEventDto { id: string; action: string; note: string | null; at: string; actorName: string }
export interface LetterDto {
  id: string; status: LetterStatus; statusLabel: string; typeId: string; typeName: string; series: "EKS" | "INT"; kind: LetterKind;
  number: string | null; subject: string; issueDate: string | null; createdAt: string; updatedAt: string; submittedAt: string | null;
  creatorId: string; creatorName: string; signerId: string | null; signerName: string | null; verifyToken: string; hasPdf: boolean; archiveOnly: boolean;
}
export interface SignatoryDto { id: string; position: number; kind: "INTERNAL" | "EXTERNAL"; userId: string | null; name: string; title: string | null; org: string | null; signedAt: string | null; isMe: boolean }
export interface LetterDetailDto extends LetterDto {
  confidential: boolean; multiSigner: boolean; funnel: boolean; signatories: SignatoryDto[]; attachments: AttachmentDto[];
  /** Jenis TUGAS: data penugasan terstruktur + rujukan surat tugas yang terbit (uang harian dikelola di halaman Surat Tugas & Uang Harian). */
  assignment: AssignmentPayload | null; assignmentId: string | null; assignees: { employeeId: string; name: string; position: string }[];
  recipientLines: string[]; recipientPlace: string | null; attachmentCount: number | null; attachmentUnit: string | null; salutation: string | null; closing: string | null;
  cc: string[]; body: PmDoc; variables: Record<string, string>; returnNote: string | null; rejectNote: string | null; cancelNote: string | null;
  events: LetterEventDto[];
  can: { edit: boolean; submit: boolean; withdraw: boolean; discard: boolean; review: boolean; takeOver: boolean; cancel: boolean; cosign: boolean; uploadArchive: boolean };
}

const include = LETTER_INCLUDE;
type Row = Prisma.LetterDocumentGetPayload<{ include: typeof include }>;

async function names(ids: (string | null)[]): Promise<Map<string, string>> {
  const set = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = await prisma.user.findMany({ where: { id: { in: set } }, select: { id: true, name: true, employee: { select: { fullName: true } } } });
  return new Map(rows.map((r) => [r.id, r.employee?.fullName ?? r.name]));
}
const toDto = (r: Row, n: Map<string, string>): LetterDto => ({
  id: r.id, status: r.status, statusLabel: LETTER_STATUS_LABEL[r.status], typeId: r.typeId, typeName: r.type.name, series: r.type.series, kind: letterKind(r.type.kind),
  number: r.number, subject: r.subject, issueDate: r.issueDate ? r.issueDate.toISOString().slice(0, 10) : null, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
  submittedAt: r.submittedAt?.toISOString() ?? null, creatorId: r.creatorId, creatorName: n.get(r.creatorId) ?? "—", signerId: r.signerId, signerName: r.signerId ? n.get(r.signerId) ?? "—" : null,
  verifyToken: r.verifyToken, hasPdf: !!r.pdfFileId, archiveOnly: r.archiveOnly,
});

async function detail(actor: Actor, r: Row): Promise<LetterDetailDto> {
  const ev = await prisma.letterEvent.findMany({ where: { documentId: r.id }, orderBy: { at: "asc" } });
  const n = await names([r.creatorId, r.signerId, ...ev.map((e) => e.actorId)]);
  const ls = await getLetterSettings();
  const mine = r.creatorId === actor.userId;
  const isSigner = r.signerId === actor.userId;
  const sigRows = await prisma.letterSignatory.findMany({ where: { documentId: r.id }, orderBy: { position: "asc" } });
  const sigFacts = new Map<string, { name: string; title: string | null }>();
  for (const sg of sigRows) if (sg.userId) { const f = await personFacts(sg.userId); if (f) sigFacts.set(sg.userId, { name: f.name, title: f.title }); }
  const signatories: SignatoryDto[] = sigRows.map((sg) => ({
    id: sg.id, position: sg.position, kind: sg.kind, userId: sg.userId, name: sg.userId ? sigFacts.get(sg.userId)?.name ?? "—" : sg.name ?? "", title: sg.userId ? sigFacts.get(sg.userId)?.title ?? null : sg.title,
    org: sg.org, signedAt: sg.signedAt?.toISOString() ?? null, isMe: !!sg.userId && sg.userId === actor.userId,
  }));
  const attRows = await prisma.letterAttachment.findMany({ where: { documentId: r.id }, orderBy: { position: "asc" } });
  const assignment = (r.assignment as AssignmentPayload | null) ?? null;
  const linked = assignment ? await prisma.assignmentLetter.findUnique({ where: { letterDocumentId: r.id }, select: { id: true } }) : null;
  const assigneeRows = assignment ? await prisma.employee.findMany({ where: { id: { in: assignment.assignees.map((x) => x.employeeId) } }, select: { id: true, fullName: true, position: true } }) : [];
  const takeOver = isDirector(actor) && !isSigner && r.status === "IN_REVIEW" && canTakeOver(r.submittedAt, new Date(), ls.escalationDays, env().APP_TIMEZONE);
  return {
    ...toDto(r, n), confidential: r.type.confidential, multiSigner: r.type.multiSigner, funnel: r.type.funnel, signatories, attachments: attRows.map(toAttachmentDto), assignment, assignmentId: linked?.id ?? null, assignees: assigneeRows.map((e) => ({ employeeId: e.id, name: e.fullName, position: e.position })), recipientLines: r.recipientLines, recipientPlace: r.recipientPlace, attachmentCount: r.attachmentCount, attachmentUnit: r.attachmentUnit,
    salutation: r.salutation, closing: r.closing, cc: r.cc, body: r.body as unknown as PmDoc, variables: (r.variables as Record<string, string> | null) ?? {},
    returnNote: r.returnNote, rejectNote: r.rejectNote, cancelNote: r.cancelNote,
    events: ev.map((e) => ({ id: e.id, action: e.action, note: e.note, at: e.at.toISOString(), actorName: n.get(e.actorId) ?? "—" })),
    can: {
      edit: mine && isEditable(r.status), submit: mine && isEditable(r.status), withdraw: mine && r.status === "IN_REVIEW", discard: r.status === "DRAFT" && !r.number && !r.discardedAt && (await discardMode(actor, r)) !== null,
      review: r.status === "IN_REVIEW" && (isSigner || takeOver), takeOver,
      cancel: r.status === "ISSUED" && (isDirector(actor) || isSigner),
      uploadArchive: r.archiveOnly && r.status === "ISSUED" && !r.pdfFileId && (mine || isSigner || isDirector(actor)),
      cosign: r.status === "IN_REVIEW" && signatories.some((x) => x.isMe && x.kind === "INTERNAL" && !x.signedAt),
    },
  };
}

/** Catatan peristiwa ambil alih: menyebut penandatangan semula agar jejaknya jelas. */
async function takeoverNote(d: { signerId: string | null }, extra: string, db: Db = prisma): Promise<string> {
  const orig = d.signerId ? (await personFacts(d.signerId, db))?.name : null;
  return `${extra}${orig ? ` (semula diajukan ke ${orig})` : ""}`;
}
const noteFor = (d: { type: { confidential: boolean; name: string }; subject: string }) => (d.type.confidential ? d.type.name : d.subject ? `${d.type.name} — ${d.subject}` : d.type.name);
const event = (tx: Prisma.TransactionClient, documentId: string, actor: Actor, action: string, note?: string | null) =>
  tx.letterEvent.create({ data: { documentId, actorId: actor.userId, action, note: note ?? null } });

// ───────────────────────── Buat & sunting ─────────────────────────

export async function createLetter(actor: Actor, raw: unknown): Promise<LetterDetailDto> {
  requireLetters(actor);
  const { typeId, archiveOnly } = parseInput(z.object({ typeId: uuid, archiveOnly: z.boolean().optional() }), raw);
  await ensureDefaultTypes();
  const facts = await personFacts(actor.userId);
  if (!facts || (!facts.employeeId && !isDirector(actor))) throw Errors.forbidden("Akun Anda belum tertaut ke data karyawan.");
  const t = await prisma.letterType.findUnique({ where: { id: typeId } });
  if (!t || !t.isActive) throw Errors.notFound("Jenis surat");
  if (archiveOnly && facts.isIntern) throw Errors.forbidden("Peserta magang tidak dapat mencatat surat arsip.");
  if (t.adminCreateOnly && !actorCan(actor, "assignment:manage")) throw Errors.forbidden("Surat Tugas hanya dapat dibuat oleh HR atau Direktur.");
  if (facts.isIntern && !(t.internAllowed && t.series === "EKS")) throw Errors.forbidden("Peserta magang tidak dapat membuat jenis surat ini.");
  const row = await transaction(async (tx) => {
    const d = await tx.letterDocument.create({
      data: {
        typeId, series: t.series, creatorId: actor.userId, subject: t.kind === "SK" && !archiveOnly ? t.name : "", archiveOnly: !!archiveOnly,
        body: (archiveOnly ? doc(p("")) : t.templateBody) as object,
        salutation: archiveOnly ? null : t.defaultSalutation, closing: archiveOnly ? null : t.defaultClosing, verifyToken: randomBytes(16).toString("hex"),
      },
      include,
    });
    await event(tx, d.id, actor, "CREATED");
    await writeAudit(tx, actor, { action: "letter.create", entityType: "LetterDocument", entityId: d.id, summary: `Draf surat dibuat (${t.name})${archiveOnly ? " — mode arsip-saja" : ""}` });
    return d;
  });
  return detail(actor, row);
}

const editSchema = z.object({
  subject: requiredText(0, 300, "Perihal").optional(),
  recipientLines: z.array(z.string().trim().max(200)).max(6).optional(),
  recipientPlace: z.string().trim().max(100).nullable().optional(),
  attachmentCount: z.number().int().min(0).max(99).nullable().optional(),
  attachmentUnit: z.enum(["halaman", "berkas", "lembar"]).nullable().optional(),
  salutation: z.string().trim().max(120).nullable().optional(),
  closing: z.string().trim().max(120).nullable().optional(),
  cc: z.array(z.string().trim().min(1).max(160)).max(10).optional(),
  signerId: uuid.nullable().optional(),
  signatories: z.array(z.object({
    kind: z.enum(["INTERNAL", "EXTERNAL"]), userId: uuid.nullish(), name: z.string().trim().max(120).nullish(), title: z.string().trim().max(120).nullish(), org: z.string().trim().max(160).nullish(),
  })).max(6).optional(),
  variables: z.record(z.string().regex(/^[a-z][a-zA-Z0-9_.]{0,59}$/), z.string().max(500)).optional(),
  body: z.unknown().optional(),
  assignment: z.unknown().optional(),
}).strict();

async function assertSignerOk(actor: Actor, typeId: string, signerId: string, creatorId: string): Promise<void> {
  const [t, f, cf] = await Promise.all([prisma.letterType.findUnique({ where: { id: typeId } }), personFacts(signerId), personFacts(creatorId)]);
  if (!t || !f || !isEligibleSigner({ directorOnly: t.directorOnly, signerJobLevels: t.signerJobLevels, hrCanSign: t.hrCanSign, signerDivisionIds: t.signerDivisionIds }, f)) throw Errors.validation("Penandatangan tidak berwenang untuk jenis surat ini.", { signerId: "Pilih penandatangan yang berwenang" });
  if (signerId === creatorId && !(cf && canSignOwn(cf))) throw Errors.validation("Anda tidak dapat menandatangani surat yang Anda buat sendiri.", { signerId: "Pilih penandatangan lain" });
}

/** Validasi data penugasan (aturan sama dengan surat tugas lama), lalu bangkitkan isi surat & perihal. */
async function normalizeAssignment(creator: Actor, raw: unknown): Promise<{ payload: AssignmentPayload; body: PmDoc; subject: string }> {
  if (!actorCan(creator, "assignment:manage")) throw Errors.forbidden();
  const v = parseInput(assignmentSchema, raw);
  if (creator.role !== "SUPER_ADMIN" && creator.employeeId && v.assignees.some((a) => a.employeeId === creator.employeeId)) {
    throw Errors.validation("Anda tidak dapat menugaskan diri sendiri. Minta Direktur membuatnya.", { assignment: "Pilih penerima lain" });
  }
  // Kustodi data akun HR/Direktur: surat tugas (uang harian) untuk HR/Direktur diterbitkan Direktur — ditolak sejak draf, bukan baru gagal saat disetujui.
  await assertMayManageEmployeesData(prisma, creator, v.assignees.map((x) => x.employeeId), "surat tugas", "diterbitkan");
  const emps = await prisma.employee.findMany({ where: { id: { in: v.assignees.map((a) => a.employeeId) } }, select: { id: true, employeeNo: true, fullName: true, position: true, isActive: true, division: { select: { name: true } } } });
  const byId = new Map(emps.map((e) => [e.id, e]));
  v.assignees.forEach((a, i) => {
    const e = byId.get(a.employeeId);
    if (!e) throw Errors.validation("Karyawan tidak ditemukan.", { [`assignees.${i}.employeeId`]: "Karyawan tidak ditemukan" });
    if (!e.isActive) throw Errors.validation(`${e.fullName} sudah nonaktif dan tidak dapat ditugaskan.`, { [`assignees.${i}.employeeId`]: "Karyawan nonaktif" });
  });
  const payload: AssignmentPayload = { purpose: v.purpose, destination: v.destination, startDate: v.startDate, endDate: v.endDate, details: v.details, assignees: v.assignees.map((a) => ({ employeeId: a.employeeId, dailyRate: a.dailyRate, days: a.days ?? null })) };
  const body = buildAssignmentBody(payload, emps.map((e) => ({ employeeId: e.id, name: e.fullName, employeeNo: e.employeeNo, position: e.position, division: e.division?.name ?? null })));
  // Perihal cukup "Surat Tugas": maksud, lokasi, dan waktu sudah tertera di badan surat (perihal panjang membuat blok Nomor/Perihal padat dan menabrak tempat/tanggal).
  return { payload, body, subject: TUGAS_SUBJECT };
}

export async function updateLetter(actor: Actor, id: string, raw: unknown): Promise<LetterDetailDto> {
  const d = await loadVisible(actor, id);
  if (d.creatorId !== actor.userId) throw Errors.forbidden("Hanya pembuat surat yang dapat menyuntingnya.");
  if (!isEditable(d.status)) throw Errors.conflict("Surat hanya dapat disunting saat berstatus Draf atau Dikembalikan.");
  const input = parseInput(editSchema, raw);
  const data: Prisma.LetterDocumentUncheckedUpdateInput = {};
  if (input.assignment !== undefined) {
    if (d.type.kind !== "TUGAS") throw Errors.validation("Jenis surat ini tidak memiliki data penugasan.", { assignment: "Tidak didukung" });
    const a = await normalizeAssignment(actor, input.assignment);
    data.assignment = a.payload as unknown as object; data.body = a.body as object; data.subject = a.subject;
  }
  if (input.body !== undefined && d.type.kind === "TUGAS") throw Errors.validation("Isi Surat Tugas dibangkitkan otomatis dari data penugasan.", { body: "Ubah data penugasan, bukan isi surat" });
  if (input.body !== undefined) {
    const e = validateDoc(input.body);
    if (e) throw Errors.validation(e, { body: e });
    data.body = normalizeDoc(input.body as PmDoc) as object;
  }
  if (input.signerId) await assertSignerOk(actor, d.typeId, input.signerId, d.creatorId);
  for (const k of ["subject", "recipientLines", "recipientPlace", "attachmentCount", "attachmentUnit", "salutation", "closing", "cc", "signerId"] as const) {
    if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
  }
  // Perihal Surat Tugas (bukan arsip-saja) selalu "Surat Tugas", juga bagi draf lama yang masih memuat perihal panjang.
  if (d.type.kind === "TUGAS" && !d.archiveOnly) data.subject = TUGAS_SUBJECT;
  if (input.variables !== undefined) data.variables = input.variables;
  if (input.signatories !== undefined) {
    if (!d.type.multiSigner) throw Errors.validation("Jenis surat ini hanya memiliki satu penandatangan.", { signatories: "Tidak didukung" });
    const seen = new Set<string>();
    for (const [i, sg] of input.signatories.entries()) {
      if (sg.kind === "INTERNAL") {
        if (!sg.userId) throw Errors.validation("Pilih akun penandatangan internal.", { signatories: `Baris ${i + 1}: pilih akun` });
        if (sg.userId === d.signerId || seen.has(sg.userId)) throw Errors.validation("Penandatangan yang sama dipilih dua kali.", { signatories: `Baris ${i + 1}: duplikat` });
        seen.add(sg.userId);
        const f = await personFacts(sg.userId);
        if (!f || !f.isActive || f.isIntern) throw Errors.validation("Penandatangan internal harus karyawan aktif (bukan magang).", { signatories: `Baris ${i + 1}: tidak valid` });
      } else if (!sg.name?.trim()) throw Errors.validation("Isi nama penandatangan mitra.", { signatories: `Baris ${i + 1}: nama wajib` });
    }
    const sigs = input.signatories;
    const row = await transaction(async (tx) => {
      await tx.letterSignatory.deleteMany({ where: { documentId: id } });
      await tx.letterSignatory.createMany({ data: sigs.map((sg, i) => ({ documentId: id, position: i, kind: sg.kind, userId: sg.kind === "INTERNAL" ? sg.userId! : null, name: sg.kind === "EXTERNAL" ? sg.name!.trim() : null, title: sg.title?.trim() || null, org: sg.org?.trim() || null })) });
      return tx.letterDocument.update({ where: { id }, data, include });
    });
    return detail(actor, row);
  }
  const row = await prisma.letterDocument.update({ where: { id }, data, include });
  return detail(actor, row);
}

// ───────────────────────── Daftar & baca ─────────────────────────

export async function listLetters(actor: Actor, q: { scope?: "mine" | "review" | "all"; status?: string; q?: string; page?: number; pageSize?: number }): Promise<Paged<LetterDto>> {
  requireLetters(actor);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 100); const page = Math.max(q.page ?? 1, 1);
  const scope = q.scope === "all" && (isDirector(actor) || actor.role === "HR_ADMIN") ? "all" : q.scope === "review" ? "review" : "mine";
  const where: Prisma.LetterDocumentWhereInput = {
    discardedAt: null,
    ...(scope === "mine" ? { creatorId: actor.userId }
      : scope === "review" ? { OR: [{ signerId: actor.userId, status: { not: "DRAFT" as const } }, { status: "IN_REVIEW" as const, signatories: { some: { userId: actor.userId } } }] }
      : isDirector(actor) ? {} : { type: { hrCanView: true } }),
    ...(q.status && ["DRAFT", "IN_REVIEW", "RETURNED", "ISSUED", "REJECTED", "CANCELLED"].includes(q.status) ? { status: q.status as LetterStatus } : {}),
    ...(q.q?.trim() ? { AND: [{ OR: [{ subject: { contains: q.q.trim(), mode: "insensitive" } }, { number: { contains: q.q.trim(), mode: "insensitive" } }] }] } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.letterDocument.count({ where }),
    prisma.letterDocument.findMany({ where, include, orderBy: { updatedAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  const n = await names(rows.flatMap((r) => [r.creatorId, r.signerId]));
  return { items: rows.map((r) => toDto(r, n)), total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function getLetter(actor: Actor, id: string): Promise<LetterDetailDto> {
  const d = await loadVisible(actor, id);
  // Surat Rahasia: pembukaan oleh pihak di luar pembuat/penandatangan (Direktur, HR) dicatat di Audit Log.
  if (d.type.confidential && d.creatorId !== actor.userId && d.signerId !== actor.userId && !d.signatories.some((s) => s.userId === actor.userId)) {
    await writeAudit(prisma, actor, { action: "letter.view_confidential", entityType: "LetterDocument", entityId: id, summary: `Surat Rahasia (${d.type.name}) dibuka` });
  }
  return detail(actor, d as Row);
}

/** Jumlah surat yang menunggu tinjauan pelaku sebagai penandatangan (lencana menu). */
export async function pendingReviewCount(actor: Actor): Promise<number> {
  return prisma.letterDocument.count({ where: { status: "IN_REVIEW", OR: [{ signerId: actor.userId }, { signatories: { some: { userId: actor.userId, signedAt: null } } }] } });
}

/** PDF pratinjau (draf berwatermark) atau PDF terbit tersimpan. */
export interface LetterPdfFile { bytes: Buffer; name: string; /** Surat sudah dibatalkan: berkas ini SALINAN STATUS bertanda DIBATALKAN (kecuali `original`). */ cancelled: boolean; /** Berkas ASLI arsip (hanya diminta eksplisit; tercatat). */ original: boolean }

/**
 * PDF surat: pratinjau draf (watermark) atau berkas terbit. Surat yang DIBATALKAN secara bawaan diberikan sebagai SALINAN STATUS bertanda DIBATALKAN supaya PDF asli
 * tanpa tanda tidak beredar lewat unduhan/pratinjau; PDF asli tetap tersimpan sebagai arsip dan hanya diberikan bila diminta eksplisit (`opts.original`) oleh yang berhak
 * melihat surat — pengambilannya tercatat di audit. PDF yang sudah terlanjur dikirim tidak berubah; pembatalan tetap perlu diberitahukan kepada penerima.
 */
export async function letterPdf(actor: Actor, id: string, opts: { original?: boolean } = {}): Promise<LetterPdfFile> {
  const d = await loadVisible(actor, id);
  if (d.status === "ISSUED" || d.status === "CANCELLED") {
    if (d.pdfFileId) {
      const f = await prisma.storedFile.findUnique({ where: { id: d.pdfFileId }, select: { data: true } });
      if (f) {
        const base = (d.number ?? "surat").replace(/\//g, "-");
        const bytes = Buffer.from(f.data);
        if (d.status === "ISSUED") return { bytes, name: `${base}.pdf`, cancelled: false, original: false };
        if (opts.original) {
          await writeAudit(prisma, actor, { action: "letter.pdf_original_cancelled", entityType: "LetterDocument", entityId: id, summary: `PDF asli surat dibatalkan ${d.number ?? ""} diambil sebagai arsip` });
          return { bytes, name: `${base}-ASLI-ARSIP.pdf`, cancelled: true, original: true };
        }
        return { bytes: await stampCancelledCopy(bytes, { number: d.number }), name: `${base}-DIBATALKAN.pdf`, cancelled: true, original: false };
      }
    }
  }
  const signerUserId = d.signerId ?? actor.userId;
  const today = new Date().toISOString().slice(0, 10);
  if (d.archiveOnly) throw Errors.conflict("Surat arsip-saja tidak memiliki pratinjau; unggah PDF pindaian setelah terbit.");
  const { bytes } = await renderLetterPdf(d, { number: null, date: today, signerUserId, draft: true });
  return { bytes, name: "pratinjau-draf.pdf", cancelled: false, original: false };
}

// ───────────────────────── Siklus ─────────────────────────

const noteSchema = z.object({ note: requiredText(3, 500, "Catatan") });

/**
 * PENANDA VERSI peninjauan (N-01). Penandatangan hanya boleh menyetujui / menandatangani / mengembalikan / menolak ISI yang ia lihat. Setiap pengajuan (termasuk pengajuan ulang
 * setelah ditarik atau dikembalikan lalu diedit) menghasilkan `submittedAt` baru, jadi `submittedAt` yang dibaca klien saat membuka surat adalah penanda versinya. Server menolak (409)
 * bila penanda tidak cocok dengan versi yang sedang ditinjau, sehingga halaman lama tidak dapat menyetujui isi baru yang belum dilihatnya. Wajib di keempat aksi; tanpa penanda = ditolak.
 */
const versionField = z.string({ error: "Versi surat wajib disertakan. Muat ulang halaman surat lalu coba lagi." }).datetime({ error: "Versi surat tidak valid. Muat ulang halaman surat lalu coba lagi." });
const reviewSchema = z.object({ version: versionField });
const reviewNoteSchema = noteSchema.extend({ version: versionField });

export const STALE_LETTER_MESSAGE = "Isi surat berubah sejak Anda membukanya (pembuat menarik atau mengajukan ulang surat ini). Muat ulang halaman dan baca versi terbaru sebelum menyetujui atau menandatangani.";

/**
 * Di DALAM transaksi: kunci baris surat (`FOR UPDATE`) lalu baca ulang — penarikan / pengajuan ulang / keputusan lain yang berjalan bersamaan menunggu atau terlihat di sini, sehingga
 * status dan versi yang diperiksa adalah yang akan benar-benar ditulis. Mengembalikan baris terbaru.
 */
async function lockForReview(tx: Tx, id: string, version: string): Promise<Row> {
  await tx.$executeRaw`SELECT 1 FROM letter_documents WHERE id = ${id}::uuid FOR UPDATE`;
  const cur = await tx.letterDocument.findUniqueOrThrow({ where: { id }, include });
  if (cur.status !== "IN_REVIEW") throw Errors.conflict("Surat sudah diproses pihak lain.", { reason: "NOT_IN_REVIEW" });
  if (!cur.submittedAt || cur.submittedAt.getTime() !== new Date(version).getTime()) throw Errors.conflict(STALE_LETTER_MESSAGE, { reason: "STALE_VERSION" });
  return cur;
}

/**
 * Tanda tangan penandatangan tambahan hanya berlaku untuk ISI yang mereka lihat saat menandatangani. Begitu surat keluar dari antrean tanda tangan (ditarik / dikembalikan) isinya
 * boleh diubah, maka SEMUA tanda tangan tambahan dihanguskan dan wajib diulang setelah diajukan ulang. Trigger basis data hanya mengizinkan perubahan ini saat induk berstatus
 * Draf/Dikembalikan, jadi dipanggil SESUDAH status induk diubah (dan SEBELUM status IN_REVIEW pada pengajuan). Mengembalikan jumlah tanda tangan yang dihanguskan.
 */
async function resetCosignatures(tx: Tx, actor: Actor, id: string, why: string): Promise<number> {
  const r = await tx.letterSignatory.updateMany({ where: { documentId: id, signedAt: { not: null } }, data: { signedAt: null } });
  if (r.count > 0) await writeAudit(tx, actor, { action: "letter.signatures_reset", entityType: "LetterDocument", entityId: id, summary: `${r.count} tanda tangan penandatangan tambahan dihanguskan (${why}); wajib menandatangani ulang setelah diajukan kembali` });
  return r.count;
}

export async function submitLetter(actor: Actor, id: string): Promise<LetterDetailDto> {
  const d = await loadVisible(actor, id);
  if (d.creatorId !== actor.userId) throw Errors.forbidden();
  if (!isEditable(d.status)) throw Errors.conflict("Surat sudah diajukan.");
  const fe: Record<string, string> = {};
  if (d.type.kind === "TUGAS" && !d.archiveOnly) {
    if (!d.assignment) fe.assignment = "Isi data penugasan (maksud, lokasi, tanggal, penerima)";
    else await normalizeAssignment(actor, d.assignment).catch((e) => { fe.assignment = e.message; });
  }
  if ((d.type.kind !== "SK" || d.archiveOnly) && d.subject.trim().length < 3) fe.subject = "Perihal wajib diisi";
  if (hasRecipientBlock(letterKind(d.type.kind)) && !d.archiveOnly && d.recipientLines.filter((l) => l.trim()).length === 0) fe.recipientLines = "Penerima wajib diisi";
  if (!d.signerId) fe.signerId = "Pilih penandatangan";
  else await assertSignerOk(actor, d.typeId, d.signerId, d.creatorId).catch((e) => { fe.signerId = e.message; });
  const { missing } = d.archiveOnly ? { missing: [] as string[] } : await buildFrame(d, { number: null, date: new Date().toISOString().slice(0, 10), signerUserId: d.signerId ?? actor.userId, draft: true });
  if (missing.length) fe.body = `Data belum terisi: ${missing.join(", ")}`;
  if (!d.archiveOnly && d.type.kind !== "TUGAS" && hasPlaceholder(d.body as unknown as PmDoc)) fe.body ??= "Masih ada teks panduan dalam [kurung siku] yang belum diganti";
  if (Object.keys(fe).length) throw Errors.validation("Surat belum lengkap: " + Object.values(fe).join("; "), fe);
  const row = await transaction(async (tx) => {
    await resetCosignatures(tx, actor, id, "pengajuan ulang: sisa tanda tangan lama dibersihkan");
    const u = await tx.letterDocument.update({ where: { id }, data: { status: "IN_REVIEW", submittedAt: new Date(), returnNote: null }, include });
    await event(tx, id, actor, "SUBMITTED");
    await writeAudit(tx, actor, { action: "letter.submit", entityType: "LetterDocument", entityId: id, summary: `Surat (${d.type.name}) diajukan ke penandatangan` });
    await notifyUsers(tx, [d.signerId!, ...d.signatories.map((s) => s.userId).filter((x): x is string => !!x)], { type: "letter.review", title: "Surat menunggu tanda tangan Anda", body: noteFor(d), href: `/persuratan/${id}` });
    return u;
  });
  return detail(actor, row);
}

/**
 * Siapa boleh membuang draf: PEMBUATNYA; Direktur (draf siapa pun yang terlihat olehnya); HR (draf yang terlihat baginya — jenis dengan hak lihat HR — kecuali draf buatan akun Direktur/HR:
 * kustodi data akun HR/Direktur ada pada Direktur). Null = tidak boleh. "ADMIN" = dibuang orang lain → pembuat WAJIB diberi tahu.
 */
async function discardMode(actor: Actor, d: { creatorId: string }): Promise<"SELF" | "ADMIN" | null> {
  if (d.creatorId === actor.userId) return "SELF";
  if (isDirector(actor)) return "ADMIN";
  if (actor.role !== "HR_ADMIN") return null;
  const creator = await prisma.user.findUnique({ where: { id: d.creatorId }, select: { role: true } });
  return creator && creator.role === "EMPLOYEE" ? "ADMIN" : null;
}

/**
 * Buang draf (soft delete). Hanya surat berstatus Draf yang belum pernah bernomor (lihat `discardMode` untuk siapa yang boleh). Baris tetap tersimpan sebagai jejak (Audit Log + riwayat surat),
 * tetapi hilang dari daftar, tidak dapat dibuka/diubah/dipulihkan, dan lampirannya tidak dapat dibuka. Dibuang oleh Direktur/HR → pembuat diberi notifikasi. Dikunci juga oleh trigger/CHECK
 * basis data. Surat yang sudah diajukan harus ditarik lebih dulu.
 */
export async function discardLetter(actor: Actor, id: string): Promise<{ id: string; discardedAt: string }> {
  const d = await loadVisible(actor, id);
  const mode = await discardMode(actor, d);
  if (!mode) throw Errors.forbidden(actor.role === "HR_ADMIN" ? "Draf buatan akun Admin/HR atau Direktur hanya dapat dibuang pembuatnya atau Direktur." : "Hanya pembuat surat, Admin/HR, atau Direktur yang dapat membuang draf.");
  if (d.status !== "DRAFT") throw Errors.conflict(d.status === "IN_REVIEW" ? "Surat sedang menunggu penandatangan. Pembuat perlu menekan “Tarik kembali” dulu bila ingin membuangnya." : "Hanya surat berstatus Draf yang dapat dibuang.");
  if (d.number) throw Errors.conflict("Surat yang sudah bernomor tidak dapat dibuang.");
  const at = new Date();
  const who = mode === "ADMIN" ? (await names([actor.userId])).get(actor.userId) ?? (isDirector(actor) ? "Direktur" : "Admin/HR") : null;
  await transaction(async (tx) => {
    // Kunci baris lalu baca ulang: pengajuan / penarikan yang berjalan bersamaan tidak boleh lolos.
    await tx.$executeRaw`SELECT 1 FROM letter_documents WHERE id = ${id}::uuid FOR UPDATE`;
    const cur = await tx.letterDocument.findUniqueOrThrow({ where: { id }, select: { status: true, number: true, discardedAt: true } });
    if (cur.discardedAt) throw Errors.notFound("Surat");
    if (cur.status !== "DRAFT" || cur.number) throw Errors.conflict("Surat sudah berubah status (mis. baru diajukan). Muat ulang halaman.", { reason: "NOT_DRAFT" });
    await tx.letterDocument.update({ where: { id }, data: { discardedAt: at, discardedById: actor.userId } });
    await event(tx, id, actor, "DISCARDED", mode === "ADMIN" ? `Dibuang oleh ${isDirector(actor) ? "Direktur" : "Admin/HR"}` : undefined);
    await writeAudit(tx, actor, { action: "letter.discard", entityType: "LetterDocument", entityId: id, summary: `Draf surat (${d.type.name}${d.subject.trim() ? `: ${d.subject.trim().slice(0, 80)}` : ""}) dibuang${mode === "ADMIN" ? ` oleh ${isDirector(actor) ? "Direktur" : "Admin/HR"} (bukan pembuatnya)` : ""}` });
    if (mode === "ADMIN") {
      const role = isDirector(actor) ? "Direktur" : "Admin/HR";
      await notifyUsers(tx, [d.creatorId], { type: "letter.discarded", title: `Draf surat Anda dihapus oleh ${role}`, body: `${noteFor(d)} — dihapus oleh ${who}. Hubungi ${role} bila ini tidak sesuai.`, href: "/persuratan" });
    }
  });
  return { id, discardedAt: at.toISOString() };
}

export async function withdrawLetter(actor: Actor, id: string): Promise<LetterDetailDto> {
  const d = await loadVisible(actor, id);
  if (d.creatorId !== actor.userId) throw Errors.forbidden();
  if (d.status !== "IN_REVIEW") throw Errors.conflict("Hanya surat yang menunggu penandatangan yang dapat ditarik.");
  const row = await transaction(async (tx) => {
    const u = await tx.letterDocument.update({ where: { id }, data: { status: "DRAFT", submittedAt: null }, include });
    await resetCosignatures(tx, actor, id, "surat ditarik");
    await event(tx, id, actor, "WITHDRAWN");
    return u;
  });
  return detail(actor, row);
}

async function assertReviewer(actor: Actor, d: Awaited<ReturnType<typeof loadVisible>>): Promise<boolean> {
  if (d.status !== "IN_REVIEW") throw Errors.conflict("Surat tidak sedang menunggu penandatangan.");
  if (d.signerId === actor.userId) return false;
  if (isDirector(actor)) {
    const ls = await getLetterSettings();
    if (canTakeOver(d.submittedAt, new Date(), ls.escalationDays, env().APP_TIMEZONE)) return true;
    throw Errors.forbidden(`Direktur dapat mengambil alih setelah ${ls.escalationDays} hari kerja sejak diajukan.`);
  }
  throw Errors.forbidden();
}

export async function returnLetter(actor: Actor, id: string, raw: unknown): Promise<LetterDetailDto> {
  const { note, version } = parseInput(reviewNoteSchema, raw ?? {});
  const d = await loadVisible(actor, id);
  const takeover = await assertReviewer(actor, d);
  const row = await transaction(async (tx) => {
    await lockForReview(tx, id, version);
    const u = await tx.letterDocument.update({ where: { id }, data: { status: "RETURNED", returnNote: note }, include });
    await resetCosignatures(tx, actor, id, "surat dikembalikan untuk revisi");
    await event(tx, id, actor, takeover ? "TAKEOVER_RETURNED" : "RETURNED", takeover ? await takeoverNote(d, note) : note);
    if (takeover && d.signerId) await notifyUsers(tx, [d.signerId], { type: "letter.takeover", title: "Surat yang diajukan ke Anda diambil alih Direktur", body: noteFor(d), href: `/persuratan/${id}` });
    await writeAudit(tx, actor, { action: "letter.return", entityType: "LetterDocument", entityId: id, summary: `Surat dikembalikan untuk revisi`, reason: note });
    await notifyUsers(tx, [d.creatorId], { type: "letter.returned", title: "Surat dikembalikan untuk revisi", body: note, href: `/persuratan/${id}` });
    return u;
  });
  return detail(actor, row);
}

export async function rejectLetter(actor: Actor, id: string, raw: unknown): Promise<LetterDetailDto> {
  const { note, version } = parseInput(reviewNoteSchema, raw ?? {});
  const d = await loadVisible(actor, id);
  const takeover = await assertReviewer(actor, d);
  const row = await transaction(async (tx) => {
    await lockForReview(tx, id, version);
    const u = await tx.letterDocument.update({ where: { id }, data: { status: "REJECTED", rejectNote: note }, include });
    await event(tx, id, actor, takeover ? "TAKEOVER_REJECTED" : "REJECTED", takeover ? await takeoverNote(d, note) : note);
    if (takeover && d.signerId) await notifyUsers(tx, [d.signerId], { type: "letter.takeover", title: "Surat yang diajukan ke Anda diambil alih Direktur", body: noteFor(d), href: `/persuratan/${id}` });
    await writeAudit(tx, actor, { action: "letter.reject", entityType: "LetterDocument", entityId: id, summary: `Surat ditolak`, reason: note });
    await notifyUsers(tx, [d.creatorId], { type: "letter.rejected", title: "Surat ditolak penandatangan", body: note, href: `/persuratan/${id}` });
    return u;
  });
  return detail(actor, row);
}

export async function cancelLetter(actor: Actor, id: string, raw: unknown): Promise<LetterDetailDto> {
  const { note } = parseInput(noteSchema, raw);
  const d = await loadVisible(actor, id);
  if (d.status !== "ISSUED") throw Errors.conflict("Hanya surat terbit yang dapat dibatalkan.");
  if (!(isDirector(actor) || d.signerId === actor.userId)) throw Errors.forbidden();
  const row = await transaction(async (tx) => {
    if (d.type.kind === "TUGAS") {
      const linked = await assignmentIdForLetterDoc(tx, id);
      if (linked) await cancelAssignmentIn(tx, actor, linked.id, note); // gagal bila masih ada Bukti Penerimaan Uang Harian aktif → seluruh pembatalan dibatalkan
    }
    const u = await tx.letterDocument.update({ where: { id }, data: { status: "CANCELLED", cancelNote: note }, include });
    await event(tx, id, actor, "CANCELLED", note);
    await writeAudit(tx, actor, { action: "letter.cancel", entityType: "LetterDocument", entityId: id, summary: `Surat ${d.number} dibatalkan`, reason: note });
    await notifyUsers(tx, [d.creatorId], { type: "letter.cancelled", title: `Surat ${d.number} dibatalkan`, body: note, href: `/persuratan/${id}` });
    return u;
  });
  return detail(actor, row);
}

/** Penandatangan tambahan internal menandatangani bagiannya; penandatangan utama baru dapat menerbitkan setelah semuanya selesai. */
export async function cosignLetter(actor: Actor, id: string, raw: unknown): Promise<LetterDetailDto> {
  const { version } = parseInput(reviewSchema, raw ?? {});
  const d = await loadVisible(actor, id);
  if (d.status !== "IN_REVIEW") throw Errors.conflict("Surat tidak sedang menunggu tanda tangan.");
  const mine = d.signatories.find((s) => s.userId === actor.userId);
  if (!mine) throw Errors.forbidden();
  const row = await transaction(async (tx) => {
    await lockForReview(tx, id, version);
    const r = await tx.letterSignatory.updateMany({ where: { id: mine.id, signedAt: null }, data: { signedAt: new Date() } });
    if (r.count === 0) throw Errors.conflict("Anda sudah menandatangani surat ini.");
    await event(tx, id, actor, "COSIGNED");
    await writeAudit(tx, actor, { action: "letter.cosign", entityType: "LetterDocument", entityId: id, summary: `Penandatangan tambahan menandatangani (${d.type.name})` });
    const left = await tx.letterSignatory.count({ where: { documentId: id, kind: "INTERNAL", signedAt: null } });
    await notifyUsers(tx, [d.creatorId, ...(left === 0 && d.signerId ? [d.signerId] : [])], { type: "letter.cosigned", title: left === 0 ? "Semua penandatangan tambahan sudah menandatangani" : "Penandatangan tambahan menandatangani", body: noteFor(d), href: `/persuratan/${id}` });
    return tx.letterDocument.findUniqueOrThrow({ where: { id }, include });
  });
  return detail(actor, row);
}

// ───────────────────────── Persetujuan = penomoran + PDF terkunci ─────────────────────────

/**
 * Penandatangan menyetujui: dalam SATU transaksi — kunci penghitung (advisory lock) → nomor urut berikutnya → render PDF ber-QR →
 * simpan berkas + hash → status Terbit. Bila apa pun gagal, seluruhnya dibatalkan dan nomor TIDAK terpakai (tanpa lubang nomor).
 */
export async function approveLetter(actor: Actor, id: string, raw: unknown): Promise<LetterDetailDto> {
  const { version } = parseInput(reviewSchema, raw ?? {});
  const pre = await loadVisible(actor, id);
  const takeover = await assertReviewer(actor, pre);
  const typeFacts = await prisma.letterType.findUniqueOrThrow({ where: { id: pre.typeId } });
  const me = await personFacts(actor.userId);
  if (!me || !isEligibleSigner({ directorOnly: typeFacts.directorOnly, signerJobLevels: typeFacts.signerJobLevels, hrCanSign: typeFacts.hrCanSign, signerDivisionIds: typeFacts.signerDivisionIds }, me)) throw Errors.forbidden("Anda tidak lagi berwenang menandatangani jenis surat ini.");
  if (pre.creatorId === actor.userId && !isDirector(actor)) throw Errors.forbidden("Tidak dapat menyetujui surat yang Anda buat sendiri.");
  const issueDate = new Date().toLocaleDateString("en-CA", { timeZone: env().APP_TIMEZONE });
  const year = Number(issueDate.slice(0, 4));
  const row = await transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`letters:${pre.series}:${year}`}))`;
    const cur = await lockForReview(tx, id, version);
    const unsigned = await tx.letterSignatory.count({ where: { documentId: id, kind: "INTERNAL", signedAt: null } });
    if (unsigned > 0) throw Errors.conflict(`Masih ada ${unsigned} penandatangan internal yang belum menandatangani.`);
    const counter = await tx.letterCounter.upsert({ where: { series_year: { series: pre.series, year } }, create: { series: pre.series, year, lastSeq: 1 }, update: { lastSeq: { increment: 1 } } });
    const seq = counter.lastSeq;
    const number = formatDocNumber({ seq, series: pre.series, typeCode: String(typeFacts.code).padStart(3, "0"), date: issueDate });
    if (cur.type.kind === "TUGAS" && !cur.archiveOnly) {
      // Surat Tugas: penerbitan dokumen = penerbitan penugasan (uang harian, jadwal, ketersediaan tim) dalam transaksi yang sama; nomor resmi dari mesin dokumen.
      const cf = await personFacts(cur.creatorId, tx); // klien transaksi: tidak membuka koneksi kedua dari pool di dalam transaksi penerbitan
      if (!cf || !can(cf.role, "assignment:manage")) throw Errors.validation("Pembuat surat tidak lagi berwenang menerbitkan surat tugas.");
      if (!cur.assignment) throw Errors.validation("Data penugasan belum diisi.");
      const creatorActor: Actor = { userId: cur.creatorId, email: "", name: cf.name, role: cf.role, employeeId: cf.employeeId };
      await createAssignmentIn(tx, actor, { ...(cur.assignment as object), issueDate }, { number, issueDate, letterDocumentId: id, issuedById: cur.creatorId }, creatorActor);
    }
    const atts = await tx.letterAttachment.findMany({ where: { documentId: id }, orderBy: { position: "asc" } });
    const attMeta = atts.map((a) => ({ title: a.title, kind: a.kind, fileName: a.fileName, sha256: a.sha256, size: a.size, pages: a.pages }));
    let pdfData: { fileId: string; sha: string } | null = null;
    let snapshot: Record<string, unknown>;
    if (cur.archiveOnly) {
      // Surat dibuat di luar portal: mesin hanya memberi nomor. PDF pindaian diunggah setelah ditandatangani basah.
      snapshot = { version: 1, number, issueDate, subject: cur.subject, signer: { name: me.name, title: me.title ?? "" }, recipientLines: cur.recipientLines, typeName: cur.type.name, archiveOnly: true };
    } else {
      // Seluruh pembacaan untuk PDF memakai klien transaksi (tx): transaksi yang menunggu kunci penasihat sudah memegang satu koneksi; membuka koneksi kedua dari pool
      // dari dalam transaksi membuat beberapa persetujuan serentak saling menunggu koneksi (pool kecil, mis. 3) sampai timeout.
      const r = await renderLetterPdf(cur, { number, date: issueDate, signerUserId: actor.userId, draft: false }, tx);
      if (r.missing.length) throw Errors.validation(`Data belum terisi: ${r.missing.join(", ")}`);
      const sha = createHash("sha256").update(r.bytes).digest("hex");
      const file = await tx.storedFile.create({ data: { kind: "LETTER_PDF", originalName: `${number.replace(/\//g, "-")}.pdf`, mimeType: "application/pdf", size: r.bytes.byteLength, sha256: sha, data: new Uint8Array(r.bytes), uploadedById: actor.userId }, select: { id: true } });
      pdfData = { fileId: file.id, sha };
      snapshot = { version: 1, number, issueDate, subject: cur.subject, ...(takeover && pre.signerId ? { takeoverFromUserId: pre.signerId } : {}), signer: r.signer, recipientLines: cur.recipientLines, cc: cur.cc, typeName: cur.type.name, body: r.body, attachments: attMeta };
    }
    const u = await tx.letterDocument.update({
      where: { id },
      data: {
        status: "ISSUED", signerId: actor.userId, issuedById: actor.userId, issuedAt: new Date(), issueDate: new Date(`${issueDate}T00:00:00Z`), seqYear: year, seqNo: seq, number,
        pdfFileId: pdfData?.fileId ?? null, pdfSha256: pdfData?.sha ?? null, snapshot: snapshot as unknown as object,
      },
      include,
    });
    const sha = pdfData?.sha ?? null;
    await event(tx, id, actor, takeover ? "TAKEOVER_ISSUED" : "ISSUED", takeover ? await takeoverNote(pre, number, tx) : number);
    if (takeover && pre.signerId) await notifyUsers(tx, [pre.signerId], { type: "letter.takeover", title: `Surat ${number} diambil alih dan ditandatangani Direktur`, body: noteFor(cur), href: `/persuratan/${id}` });
    await writeAudit(tx, actor, { action: "letter.issue", entityType: "LetterDocument", entityId: id, summary: `Surat ${number} diterbitkan (${cur.type.name})`, after: { number, sha256: sha, takeover, archiveOnly: cur.archiveOnly } });
    await notifyUsers(tx, [cur.creatorId], { type: "letter.issued", title: `Surat terbit: ${number}`, body: cur.type.confidential ? cur.type.name : cur.subject || cur.type.name, href: `/persuratan/${id}` });
    return u;
  });
  return detail(actor, row);
}

// ───────────────────────── Mode arsip-saja: unggah PDF pindaian setelah terbit ─────────────────────────

/** Pasang PDF pindaian (tanda tangan basah) pada surat arsip-saja yang sudah bernomor. Hanya sekali; koreksi = batalkan dan daftarkan ulang. */
export async function uploadArchiveFile(actor: Actor, id: string, input: { name: string; bytes: Uint8Array }): Promise<LetterDetailDto> {
  const d = await loadVisible(actor, id);
  if (!d.archiveOnly) throw Errors.validation("Hanya surat arsip-saja yang menerima unggahan PDF pindaian.");
  if (d.status !== "ISSUED") throw Errors.conflict("PDF pindaian dapat diunggah setelah surat bernomor (Terbit).");
  if (d.pdfFileId) throw Errors.conflict("PDF pindaian sudah terpasang dan terkunci.");
  if (!(d.creatorId === actor.userId || d.signerId === actor.userId || isDirector(actor))) throw Errors.forbidden();
  await inspectPdf(input.bytes);
  const row = await transaction(async (tx) => {
    const file = await storeFile(actor, "LETTER_PDF", { name: `${(d.number ?? "arsip").replace(/\//g, "-")}.pdf`, bytes: input.bytes }, tx);
    const full = await tx.storedFile.findUniqueOrThrow({ where: { id: file.id }, select: { sha256: true } });
    const u = await tx.letterDocument.update({ where: { id }, data: { pdfFileId: file.id, pdfSha256: full.sha256 }, include });
    await event(tx, id, actor, "ARCHIVE_UPLOADED", full.sha256);
    await writeAudit(tx, actor, { action: "letter.archive_upload", entityType: "LetterDocument", entityId: id, summary: `PDF pindaian surat arsip ${d.number} dipasang`, after: { sha256: full.sha256 } });
    return u;
  });
  return detail(actor, row);
}

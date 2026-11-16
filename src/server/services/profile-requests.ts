import "server-only";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma, transaction } from "../db";
import { Errors } from "../errors";
import { parseInput } from "../validate";
import { assertCan, requireSelf, type Actor } from "../actor";
import { writeAudit } from "../audit";
import { dateToIso, isoToDate } from "../json";
import { decryptField, encryptField, fingerprintField } from "../crypto";
import { env } from "../env";
import { selfModificationBlocked, type Role } from "@/lib/permissions";
import { maskAccount } from "@/lib/payroll";
import { todayIso } from "@/lib/time";
import { optionalIsoDateKeep, optionalPhoneKeep, optionalText, optionalTextKeep, uuid } from "@/lib/validation/common";
import { PROFILE_FIELDS, PROFILE_FIELD_LABEL, diffProfile, isBankField, type ProfileField, type ProfileValues } from "@/lib/profile-request";
import { notifyUsers, reviewerUserIds, superAdminUserIds } from "./notifications";

/**
 * PENGAJUAN PERUBAHAN DATA DIRI oleh karyawan (alamat, telepon, kontak darurat, rekening, tempat/tanggal lahir).
 *
 * Aturan:
 *  - Karyawan hanya dapat mengajukan untuk dirinya sendiri; data BARU berlaku hanya setelah HR atau Direktur menyetujui (Direktur dapat mengambil alih).
 *  - Pemisahan tugas: pengajuan dari AKUN HR (milik sendiri maupun HR lain) hanya dapat diputuskan Direktur — data HR disetel Direktur (lihat `canDecide`; diulang oleh trigger basis data).
 *  - Satu pengajuan menunggu per karyawan (indeks unik parsial). Setelah diputuskan, baris terkunci oleh trigger.
 *  - Nomor rekening yang diajukan SELALU terenkripsi; di mana pun hanya 4 digit terakhir yang terbaca (termasuk audit dan notifikasi).
 */

const ACCOUNT_RE = /^[0-9][0-9 .\-]{3,38}[0-9]$/;
const accountNoKeep = z.preprocess(
  (v) => (v === undefined || v === null ? undefined : typeof v === "string" ? (v.trim() === "" ? undefined : v.trim()) : v),
  z.string().regex(ACCOUNT_RE, "Nomor rekening hanya boleh berisi angka (4–40 karakter)").optional(),
);

/** Kolom yang tidak dikirim = tidak diubah. Kolom di luar daftar (jabatan, gaji, dst.) dibuang oleh skema — tidak pernah dapat diajukan. */
export const profileRequestSchema = z.object({
  phone: optionalPhoneKeep,
  address: optionalTextKeep(400, "Alamat"),
  emergencyContactName: optionalTextKeep(100, "Nama kontak darurat"),
  emergencyContactRelation: optionalTextKeep(50, "Hubungan kontak darurat"),
  emergencyContactPhone: optionalPhoneKeep,
  birthPlace: optionalTextKeep(100, "Tempat lahir"),
  birthDate: optionalIsoDateKeep,
  bankName: optionalTextKeep(60, "Nama bank"),
  bankAccountHolder: optionalTextKeep(120, "Nama pemilik rekening"),
  /** Nomor rekening BARU. Kosong/tidak dikirim = rekening tidak diubah (menghapus rekening hanya oleh HR). */
  bankAccountNo: accountNoKeep,
  note: optionalText(300, "Catatan"),
});

export const decisionSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"], { error: "Keputusan wajib dipilih" }),
  note: optionalText(300, "Catatan"),
  /** Token tinjauan (`reviewToken` pada DTO): keadaan data karyawan yang DILIHAT pemutus. Wajib untuk APPROVE; diperiksa ulang di dalam transaksi. */
  seen: z.string({ error: "Token tinjauan wajib disertakan. Muat ulang halaman lalu coba lagi." }).min(10, "Token tinjauan tidak valid. Muat ulang halaman lalu coba lagi.").max(200).optional(),
});

// ─────────────────────────── DTO ───────────────────────────

export interface ProfileRequestItemDto {
  key: ProfileField | "bankAccountNo"; label: string; before: string | null; after: string | null; bank: boolean;
  /** Nilai SAAT INI di data karyawan (hanya untuk pengajuan yang menunggu; rekening: disamarkan). Beda dari `before` = data berubah sejak diajukan. */
  current: string | null;
}
export interface ProfileRequestDto {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeNo: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  items: ProfileRequestItemDto[];
  /** Mengandung perubahan rekening gaji → HR diminta memverifikasi ke karyawan sebelum menyetujui. */
  hasBankChange: boolean;
  /** Label kolom yang nilainya SAAT INI sudah berbeda dari yang tercatat saat diajukan (data diubah pihak lain sejak itu). Hanya untuk yang masih menunggu. */
  stale: string[];
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  /** Pengajuan milik pemanggil sendiri. */
  own: boolean;
  /** Pengaju adalah akun HR → hanya Direktur yang dapat memutuskan (untuk teks penjelasan di layar). */
  requesterIsHr: boolean;
  /** Pemanggil boleh memutuskan pengajuan ini sekarang. */
  canDecide: boolean;
  /** Token keadaan data karyawan saat daftar dimuat; dikirim kembali saat menyetujui. Hanya untuk pengajuan menunggu yang boleh diputuskan pemanggil. */
  reviewToken: string | null;
}

const include = { employee: { include: { user: { select: { role: true } } } } } satisfies Prisma.EmployeeProfileRequestInclude;
type Row = Prisma.EmployeeProfileRequestGetPayload<{ include: typeof include }>;

/**
 * Siapa yang boleh memutuskan: Direktur (mengambil alih) selalu; HR hanya untuk pengajuan karyawan BIASA. Pengajuan dari akun HR — milik sendiri maupun HR lain —
 * hanya dapat diputuskan Direktur, karena data HR disetel Direktur (mencegah HR menyetujui perubahan rekening/identitas sesamanya).
 */
function canDecide(actor: Actor, r: { employeeId: string; employee: { user: { role: Role } | null } }): boolean {
  if (actor.role === "SUPER_ADMIN") return true;
  if (r.employee.user?.role === "HR_ADMIN") return false;
  return !selfModificationBlocked(actor.role, actor.employeeId, r.employeeId);
}

const valuesOf = (e: Prisma.EmployeeGetPayload<object>): ProfileValues => ({
  phone: e.phone, address: e.address, emergencyContactName: e.emergencyContactName, emergencyContactRelation: e.emergencyContactRelation,
  emergencyContactPhone: e.emergencyContactPhone, birthPlace: e.birthPlace, birthDate: e.birthDate ? dateToIso(e.birthDate) : null,
  bankName: e.bankName, bankAccountHolder: e.bankAccountHolder,
});

const asRecord = (j: Prisma.JsonValue): Record<string, string | null> => (j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, string | null>) : {});

/**
 * Identitas nomor rekening tersimpan, untuk dibandingkan di server: sidik jari HMAC dari nomor LENGKAP hasil dekripsi (bukan 4 digit terakhir — dua nomor berbeda dapat berakhiran sama).
 * Nomor lengkap tidak keluar dari fungsi ini; hanya sidik jari yang dibandingkan/disimpan.
 */
const accountFp = (enc: string | null): string | null => (enc ? fingerprintField(decryptField(enc), "bank-account") : null);

/**
 * Label kolom yang nilainya SEKARANG berbeda dari yang tercatat saat diajukan. Rekening dibandingkan lewat sidik jari nomor lengkap (pengajuan lama tanpa sidik jari: 4 digit terakhir).
 */
function staleKeys(emp: Prisma.EmployeeGetPayload<object>, changes: Record<string, string | null>, before: Record<string, string | null>, hasBank: boolean): (ProfileField | "bankAccountNo")[] {
  const current = valuesOf(emp);
  const out: (ProfileField | "bankAccountNo")[] = [];
  for (const k of PROFILE_FIELDS) if (k in changes && (current[k] ?? null) !== (before[k] ?? null)) out.push(k);
  if (hasBank) {
    const changed = "bankAccountFp" in before ? accountFp(emp.bankAccountEnc) !== (before.bankAccountFp ?? null) : (emp.bankAccountLast4 ?? null) !== (before.bankAccountNo ?? null);
    if (changed) out.push("bankAccountNo");
  }
  return out;
}

/** Token keadaan data yang relevan bagi pengajuan ini (nilai terkini kolom yang diajukan + identitas nomor rekening). Berubah bila salah satunya berubah. */
function reviewTokenOf(requestId: string, emp: Prisma.EmployeeGetPayload<object>, changes: Record<string, string | null>, hasBank: boolean): string {
  const current = valuesOf(emp);
  const state = [requestId, ...PROFILE_FIELDS.filter((k) => k in changes).map((k) => [k, current[k] ?? null] as const), ...(hasBank ? [["bankAccountNo", accountFp(emp.bankAccountEnc)] as const] : [])];
  return fingerprintField(JSON.stringify(state), "profile-review");
}

async function toDto(rows: Row[], actor: Actor): Promise<ProfileRequestDto[]> {
  const deciderIds = [...new Set(rows.map((r) => r.decidedById).filter((x): x is string => !!x))];
  const deciders = deciderIds.length ? await prisma.user.findMany({ where: { id: { in: deciderIds } }, select: { id: true, name: true } }) : [];
  const name = new Map(deciders.map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const changes = asRecord(r.changes), before = asRecord(r.before);
    const current = valuesOf(r.employee);
    const pending = r.status === "PENDING";
    const items: ProfileRequestItemDto[] = [];
    for (const k of PROFILE_FIELDS) {
      if (!(k in changes)) continue;
      items.push({ key: k, label: PROFILE_FIELD_LABEL[k], before: before[k] ?? null, after: changes[k] ?? null, bank: isBankField(k), current: pending ? current[k] ?? null : null });
    }
    if (r.bankAccountEnc) {
      items.push({ key: "bankAccountNo", label: PROFILE_FIELD_LABEL.bankAccountNo, before: maskAccount(before.bankAccountNo ?? null), after: maskAccount(r.bankAccountLast4), bank: true, current: pending ? maskAccount(r.employee.bankAccountLast4) : null });
    }
    const stale = pending ? staleKeys(r.employee, changes, before, !!r.bankAccountEnc).map((k) => PROFILE_FIELD_LABEL[k]) : [];
    const own = actor.employeeId === r.employeeId;
    return {
      id: r.id, employeeId: r.employeeId, employeeName: r.employee.fullName, employeeNo: r.employee.employeeNo, status: r.status, items,
      hasBankChange: items.some((i) => i.bank), stale, note: r.note, createdAt: r.createdAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null, decidedBy: r.decidedById ? name.get(r.decidedById) ?? "—" : null, decisionNote: r.decisionNote,
      own, requesterIsHr: r.employee.user?.role === "HR_ADMIN", canDecide: r.status === "PENDING" && canDecide(actor, r),
      reviewToken: pending && canDecide(actor, r) ? reviewTokenOf(r.id, r.employee, changes, !!r.bankAccountEnc) : null,
    };
  });
}

// ─────────────────────────── Karyawan: ajukan, lihat, batalkan ───────────────────────────

function assertBirthDate(birthDate: string | null | undefined) {
  if (birthDate && birthDate > todayIso(env().APP_TIMEZONE)) throw Errors.validation("Tanggal lahir tidak boleh di masa depan.", { birthDate: "Di masa depan" });
}

export async function submitProfileRequest(actor: Actor, raw: unknown): Promise<ProfileRequestDto> {
  const employeeId = requireSelf(actor);
  const input = parseInput(profileRequestSchema, raw);
  assertBirthDate(input.birthDate);
  const row = await transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"profile-request:" + employeeId}))`;
    const emp = await tx.employee.findUnique({ where: { id: employeeId } });
    if (!emp) throw Errors.notFound("Karyawan");
    if (!emp.isActive) throw Errors.forbidden("Karyawan nonaktif tidak dapat mengajukan perubahan data.");
    if (await tx.employeeProfileRequest.findFirst({ where: { employeeId, status: "PENDING" }, select: { id: true } })) {
      throw Errors.conflict("Masih ada pengajuan perubahan data yang menunggu persetujuan. Batalkan pengajuan itu lebih dulu bila ingin mengajukan ulang.");
    }

    const current = valuesOf(emp);
    const { changes, before } = diffProfile(current, input);

    // Nomor rekening: dianggap berubah hanya bila BERBEDA dari yang tersimpan (dibandingkan setelah dekripsi — hasil enkripsi selalu acak).
    let bankAccountEnc: string | null = null, bankAccountLast4: string | null = null;
    const beforeJson: Record<string, string | null> = { ...before };
    if (input.bankAccountNo) {
      const digits = input.bankAccountNo.replace(/\D/g, "");
      const same = emp.bankAccountEnc ? decryptField(emp.bankAccountEnc) === digits : false;
      if (!same) { bankAccountEnc = encryptField(digits); bankAccountLast4 = digits.slice(-4); beforeJson.bankAccountNo = emp.bankAccountLast4 ?? null; beforeJson.bankAccountFp = accountFp(emp.bankAccountEnc); }
    }
    if (Object.keys(changes).length === 0 && !bankAccountEnc) {
      throw Errors.validation("Tidak ada perubahan dibanding data Anda saat ini.");
    }

    const created = await tx.employeeProfileRequest.create({
      data: { employeeId, requestedById: actor.userId, changes: changes as Prisma.InputJsonValue, before: beforeJson as Prisma.InputJsonValue, bankAccountEnc, bankAccountLast4, note: input.note },
      include,
    });
    const labels = [...Object.keys(changes).map((k) => PROFILE_FIELD_LABEL[k as ProfileField]), ...(bankAccountEnc ? [PROFILE_FIELD_LABEL.bankAccountNo] : [])];
    await writeAudit(tx, actor, {
      action: "profile_request.submit", entityType: "EmployeeProfileRequest", entityId: created.id,
      summary: `${emp.fullName} mengajukan perubahan data diri: ${labels.join(", ")}`,
      after: { fields: labels, ...(bankAccountEnc ? { bankAccount: `diubah (${maskAccount(bankAccountLast4)})` } : {}) }, reason: input.note,
    });
    // Pengajuan HR sendiri hanya dapat diputuskan Direktur → hanya Direktur yang diberi tahu.
    const approvers = actor.role === "HR_ADMIN" ? await superAdminUserIds(tx, actor.userId) : await reviewerUserIds(tx, actor.userId);
    await notifyUsers(tx, approvers, {
      type: "profile.request", title: `${emp.fullName} mengajukan perubahan data diri`, body: `${labels.join(", ")}${bankAccountEnc ? " — termasuk REKENING (verifikasi ke karyawan sebelum menyetujui)" : ""}`, href: "/perubahan-data",
    });
    return created;
  });
  return (await toDto([row], actor))[0]!;
}

/** Pengajuan milik pemanggil sendiri (terbaru dulu). */
export async function listMyProfileRequests(actor: Actor, limit = 10): Promise<ProfileRequestDto[]> {
  const employeeId = requireSelf(actor);
  const rows = await prisma.employeeProfileRequest.findMany({ where: { employeeId }, include, orderBy: { createdAt: "desc" }, take: limit });
  return toDto(rows, actor);
}

/** ID yang bukan UUID dijawab "tidak ditemukan" (bukan galat basis data 500). */
const assertId = (id: string) => { if (!uuid.safeParse(id).success) throw Errors.notFound("Pengajuan"); };

export async function cancelProfileRequest(actor: Actor, id: string): Promise<ProfileRequestDto> {
  const employeeId = requireSelf(actor);
  assertId(id);
  const row = await transaction(async (tx) => {
    const found = await tx.employeeProfileRequest.findUnique({ where: { id }, include });
    // Milik orang lain diperlakukan sebagai "tidak ada" (tidak membocorkan keberadaannya).
    if (!found || found.employeeId !== employeeId) throw Errors.notFound("Pengajuan");
    const upd = await tx.employeeProfileRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELLED", decidedById: actor.userId, decidedAt: new Date() } });
    if (upd.count === 0) throw Errors.conflict("Pengajuan ini sudah diputuskan atau dibatalkan.");
    await writeAudit(tx, actor, { action: "profile_request.cancel", entityType: "EmployeeProfileRequest", entityId: id, summary: `${found.employee.fullName} membatalkan pengajuan perubahan data diri` });
    return tx.employeeProfileRequest.findUniqueOrThrow({ where: { id }, include });
  });
  return (await toDto([row], actor))[0]!;
}

// ─────────────────────────── HR / Direktur: lihat dan putuskan ───────────────────────────

export async function listProfileRequests(actor: Actor, raw: { status?: string } = {}): Promise<{ items: ProfileRequestDto[]; pending: number }> {
  assertCan(actor, "profile_request:review");
  const status = raw.status === "decided" ? { not: "PENDING" as const } : raw.status === "all" ? undefined : ("PENDING" as const);
  const rows = await prisma.employeeProfileRequest.findMany({ where: { status }, include, orderBy: { createdAt: status === "PENDING" ? "asc" : "desc" }, take: 200 });
  return { items: await toDto(rows, actor), pending: await pendingProfileRequestCount(actor) };
}

/** Lencana menu: yang menunggu dan BISA diputuskan pemanggil (HR tidak menghitung pengajuan akun HR — hanya Direktur yang dapat memutuskannya). */
export async function pendingProfileRequestCount(actor: Actor): Promise<number> {
  return prisma.employeeProfileRequest.count({
    where: { status: "PENDING", ...(actor.role !== "SUPER_ADMIN" ? { NOT: { employee: { user: { role: "HR_ADMIN" as const } } } } : {}) },
  });
}

export async function decideProfileRequest(actor: Actor, id: string, raw: unknown): Promise<ProfileRequestDto> {
  assertCan(actor, "profile_request:review");
  assertId(id);
  const input = parseInput(decisionSchema, raw);
  if (input.decision === "REJECT" && (input.note ?? "").length < 5) {
    throw Errors.validation("Alasan penolakan wajib diisi (minimal 5 karakter).", { note: "Wajib diisi" });
  }
  const approve = input.decision === "APPROVE";
  if (approve && !input.seen) throw Errors.validation("Token tinjauan wajib disertakan. Muat ulang halaman lalu coba lagi.", { seen: "Wajib diisi" });
  const row = await transaction(async (tx) => {
    const found = await tx.employeeProfileRequest.findUnique({ where: { id }, include });
    if (!found) throw Errors.notFound("Pengajuan");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"profile-request:" + found.employeeId}))`;
    // KUNCI baris karyawan lalu BACA ULANG: perubahan data (formulir HR, impor, Direktur) dan penonaktifan yang berjalan bersamaan menunggu di sini atau sudah terlihat. Semua pemeriksaan di bawah
    // memakai keadaan SEGAR ini — bukan `found.employee` yang dibaca sebelum kunci dan dapat sudah basi.
    await tx.$executeRaw`SELECT 1 FROM employees WHERE id = ${found.employeeId}::uuid FOR UPDATE`;
    const emp = await tx.employee.findUniqueOrThrow({ where: { id: found.employeeId }, include: { user: { select: { role: true } } } });
    if (!canDecide(actor, { employeeId: found.employeeId, employee: emp })) {
      throw Errors.forbidden(found.employeeId === actor.employeeId
        ? "Pengajuan perubahan data Anda sendiri hanya dapat diputuskan oleh Direktur (Super Admin)."
        : "Perubahan data akun HR hanya dapat diputuskan oleh Direktur (Super Admin).");
    }
    if (approve && !emp.isActive) throw Errors.validation("Karyawan sudah tidak aktif; pengajuan tidak dapat disetujui. Tolak atau abaikan.");

    // Klaim atomik: hanya satu keputusan yang menang walau dua orang menekan tombol bersamaan.
    const upd = await tx.employeeProfileRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: approve ? "APPROVED" : "REJECTED", decidedById: actor.userId, decidedAt: new Date(), decisionNote: input.note },
    });
    if (upd.count === 0) throw Errors.conflict("Pengajuan ini sudah diputuskan atau dibatalkan oleh pihak lain.");

    const changes = asRecord(found.changes), before = asRecord(found.before);
    const hasBank = !!found.bankAccountEnc;
    // Menyetujui hanya sah atas keadaan data yang SAMA dengan yang dilihat pemutus. Berubah sejak layar dibuka → hentikan, muat ulang, periksa nilai terbaru (tidak menimpa perubahan terbaru diam-diam).
    if (approve && input.seen !== reviewTokenOf(id, emp, changes, hasBank)) {
      const stale = staleKeys(emp, changes, before, hasBank).map((k) => PROFILE_FIELD_LABEL[k]);
      throw Errors.conflict(`Data karyawan berubah sejak layar ini dibuka${stale.length ? ` (${stale.join(", ")})` : ""}. Muat ulang halaman, periksa nilai terbaru, lalu setujui kembali.`, { reason: "CHANGED_SINCE_REVIEW" });
    }
    // Nilai SEBENARNYA tepat sebelum diterapkan (untuk audit) dan kolom yang sudah berbeda dari saat diajukan (dilihat dan disadari pemutus lewat peringatan).
    const current = valuesOf(emp);
    const actualBefore: Record<string, string | null> = {};
    for (const k of PROFILE_FIELDS) if (k in changes) actualBefore[k] = current[k] ?? null;
    if (hasBank) actualBefore.bankAccountNo = maskAccount(emp.bankAccountLast4);
    const staleSinceSubmission = staleKeys(emp, changes, before, hasBank);
    const submittedBefore: Record<string, string | null> = {};
    for (const k of staleSinceSubmission) submittedBefore[k] = k === "bankAccountNo" ? maskAccount(before.bankAccountNo ?? null) : before[k] ?? null;

    if (approve) {
      const data: Prisma.EmployeeUncheckedUpdateInput = {};
      for (const k of PROFILE_FIELDS) {
        if (!(k in changes)) continue;
        const v = changes[k] ?? null;
        if (k === "birthDate") data.birthDate = v ? isoToDate(v) : null;
        else (data as Record<string, unknown>)[k] = v;
      }
      if (found.bankAccountEnc) { data.bankAccountEnc = found.bankAccountEnc; data.bankAccountLast4 = found.bankAccountLast4; }
      await tx.employee.update({ where: { id: found.employeeId }, data });
    }
    const labels = [...PROFILE_FIELDS.filter((k) => k in changes).map((k) => PROFILE_FIELD_LABEL[k]), ...(hasBank ? [PROFILE_FIELD_LABEL.bankAccountNo] : [])];
    await writeAudit(tx, actor, {
      action: approve ? "profile_request.approve" : "profile_request.reject", entityType: "EmployeeProfileRequest", entityId: id,
      summary: `Pengajuan perubahan data ${found.employee.fullName} ${approve ? "disetujui" : "ditolak"} (${labels.join(", ")})${approve && staleSinceSubmission.length ? ` — data sudah berubah sejak diajukan: ${staleSinceSubmission.map((k) => PROFILE_FIELD_LABEL[k]).join(", ")}` : ""}`,
      // `before` = nilai SEBENARNYA sebelum diterapkan (bukan nilai saat diajukan); rekening: hanya 4 digit terakhir (nomor lengkap tidak pernah masuk audit).
      before: approve ? actualBefore : undefined,
      after: approve ? { ...changes, ...(hasBank ? { bankAccountNo: maskAccount(found.bankAccountLast4) } : {}), ...(staleSinceSubmission.length ? { staleSinceSubmission: staleSinceSubmission.map((k) => PROFILE_FIELD_LABEL[k]), submittedBefore } : {}) } : undefined,
      reason: input.note,
    });
    if (found.employee.userId) {
      await notifyUsers(tx, [found.employee.userId], {
        type: "profile.decision",
        title: approve ? "Perubahan data diri Anda disetujui" : "Perubahan data diri Anda ditolak",
        body: `${labels.join(", ")}${input.note ? ` — ${input.note}` : ""}`, href: "/profil",
      });
    }
    return tx.employeeProfileRequest.findUniqueOrThrow({ where: { id }, include });
  });
  return (await toDto([row], actor))[0]!;
}

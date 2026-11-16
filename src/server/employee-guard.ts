import "server-only";
import type { Prisma } from "@prisma/client";
import type { Actor } from "./actor";
import { prisma } from "./db";
import { Errors, type AppError } from "./errors";
import { employeeDataBlock, HR_REQUEST_DIRECTOR_ONLY, requestDecisionBlocked, type DataBlockReason, type Role } from "@/lib/permissions";

/** Klien basis data (global atau transaksi) — cukup yang memiliki delegasi karyawan & pengguna. */
type Db = Pick<Prisma.TransactionClient, "employee" | "user">;

/** Peran akun login yang tertaut ke tiap karyawan (null = tanpa akun). Dua kueri tetap, berapa pun jumlah karyawan. */
export async function accountRolesOf(db: Db, employeeIds: readonly string[]): Promise<Map<string, Role | null>> {
  const out = new Map<string, Role | null>(employeeIds.map((id) => [id, null]));
  const ids = [...new Set(employeeIds)];
  if (ids.length === 0) return out;
  const rows = await db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, userId: true } });
  const userIds = rows.map((r) => r.userId).filter((x): x is string => !!x);
  const users = userIds.length ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, role: true } }) : [];
  const roleOf = new Map(users.map((u) => [u.id, u.role as Role]));
  for (const r of rows) out.set(r.id, r.userId ? roleOf.get(r.userId) ?? null : null);
  return out;
}

/** Alasan pelaku dilarang menyetel data karyawan ini (null = boleh). Direktur tidak pernah dilarang dan tidak memerlukan kueri. */
export async function employeeDataBlockOf(db: Db, actor: Actor, employeeId: string): Promise<DataBlockReason | null> {
  if (actor.role === "SUPER_ADMIN") return null;
  const roles = await accountRolesOf(db, [employeeId]);
  return employeeDataBlock(actor.role, actor.employeeId, { employeeId, accountRole: roles.get(employeeId) ?? null });
}

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Galat penolakan. `what` = objek yang diubah, mis. "komponen gaji" atau "data kepegawaian". */
export function dataBlockError(reason: DataBlockReason, what: string, verb = "diubah"): AppError {
  return reason === "SELF"
    ? Errors.forbidden(`Anda tidak dapat mengubah ${what} Anda sendiri. Minta Direktur (Super Admin) untuk melakukannya.`)
    : Errors.forbidden(`${upperFirst(what)} karyawan yang memiliki akun Admin/HR atau Direktur hanya dapat ${verb} oleh Direktur (Super Admin).`);
}

/**
 * Tolak bila pelaku (bukan Direktur) menyetel data dirinya sendiri ATAU data karyawan ber-akun HR/Direktur. Panggil SEBELUM membaca/menulis apa pun agar tanpa efek samping;
 * di dalam transaksi berikan `tx` supaya peran akun dibaca dari keadaan yang sama dengan tulisannya.
 */
export async function assertMayManageEmployeeData(db: Db, actor: Actor, employeeId: string, what: string, verb = "diubah"): Promise<void> {
  const reason = await employeeDataBlockOf(db, actor, employeeId);
  if (reason) throw dataBlockError(reason, what, verb);
}

/** Versi massal (impor, dll.): gagal pada karyawan pertama yang dilarang. */
export async function assertMayManageEmployeesData(db: Db, actor: Actor, employeeIds: readonly string[], what: string, verb = "diubah"): Promise<void> {
  if (actor.role === "SUPER_ADMIN") return;
  const roles = await accountRolesOf(db, employeeIds);
  for (const id of new Set(employeeIds)) {
    const reason = employeeDataBlock(actor.role, actor.employeeId, { employeeId: id, accountRole: roles.get(id) ?? null });
    if (reason) throw dataBlockError(reason, what, verb);
  }
}

/** Untuk halaman: alasan pelaku dilarang atas karyawan ini (null = boleh), memakai klien global. */
export const dataBlockForPage = (actor: Actor, employeeId: string): Promise<DataBlockReason | null> => employeeDataBlockOf(prisma, actor, employeeId);

/** Untuk halaman: himpunan karyawan (dari `employeeIds`) yang datanya TERKUNCI bagi pelaku — dirinya sendiri atau ber-akun HR/Direktur. Direktur: selalu kosong (tanpa kueri). */
export async function lockedEmployeeIds(actor: Actor, employeeIds: readonly string[]): Promise<Set<string>> {
  if (actor.role === "SUPER_ADMIN") return new Set();
  const roles = await accountRolesOf(prisma, employeeIds);
  return new Set([...new Set(employeeIds)].filter((id) => employeeDataBlock(actor.role, actor.employeeId, { employeeId: id, accountRole: roles.get(id) ?? null }) !== null));
}

// ─────────────────────────── Pengajuan akun HR: hanya Direktur yang memutuskan ───────────────────────────

/**
 * Himpunan karyawan (dari `employeeIds`) yang pengajuannya TIDAK boleh diputuskan pelaku: ber-akun Admin/HR sedangkan pelaku bukan Direktur.
 * Direktur: selalu kosong, tanpa kueri. Dipakai halaman (tombol disembunyikan) dan penghitung (lencana).
 */
export async function requestLockedEmployeeIds(db: Db, actor: Actor, employeeIds: readonly string[]): Promise<Set<string>> {
  if (actor.role === "SUPER_ADMIN") return new Set();
  const roles = await accountRolesOf(db, employeeIds);
  return new Set([...new Set(employeeIds)].filter((id) => requestDecisionBlocked(actor.role, roles.get(id) ?? null)));
}

/** Tolak bila pelaku (bukan Direktur) memutuskan pengajuan karyawan ber-akun HR. Panggil sebelum menulis apa pun. */
export async function assertMayDecideRequestOf(db: Db, actor: Actor, employeeId: string): Promise<void> {
  if ((await requestLockedEmployeeIds(db, actor, [employeeId])).size) throw Errors.forbidden(HR_REQUEST_DIRECTOR_ONLY);
}

/** Fragmen `where` untuk penghitung/daftar: pelaku non-Direktur tidak menghitung pengajuan akun HR (hanya Direktur yang dapat memutuskannya). */
export const excludeHrAccountRequests = (actor: Actor): { NOT?: { employee: { user: { role: "HR_ADMIN" } } } } =>
  actor.role === "SUPER_ADMIN" ? {} : { NOT: { employee: { user: { role: "HR_ADMIN" as const } } } };

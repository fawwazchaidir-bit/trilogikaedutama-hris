import "server-only";
import type { Prisma } from "@prisma/client";
import type { Actor } from "../actor";
import { decryptField } from "../crypto";
import { maskAccount } from "@/lib/payroll";
import { notifyUsers } from "./notifications";

/**
 * Pemberitahuan ke KARYAWAN bila data rekening gajinya diubah ORANG LAIN (HR/Direktur — lewat formulir atau impor). Tanpa ini perubahan rekening bisa terjadi tanpa
 * sepengetahuan pemiliknya (jalur pengalihan gaji). Nomor lengkap tidak pernah dikirim — hanya 4 digit terakhir. Perubahan oleh karyawan itu sendiri (lewat pengajuan) tidak
 * diberi tahu ulang. Pemanggil harus sudah memeriksa bahwa ada perubahan.
 */
export async function notifyBankChange(
  tx: Prisma.TransactionClient, actor: Actor,
  employee: { userId: string | null }, changed: { bankName?: boolean; holder?: boolean; account?: boolean }, last4: string | null,
): Promise<void> {
  if (!employee.userId || employee.userId === actor.userId) return;
  const parts = [changed.bankName && "nama bank", changed.account && "nomor rekening", changed.holder && "nama pemilik rekening"].filter(Boolean) as string[];
  if (parts.length === 0) return;
  await notifyUsers(tx, [employee.userId], {
    type: "employee.bank_changed",
    title: "Data rekening gaji Anda diubah oleh HR",
    body: `${parts.join(", ")} diubah${last4 ? ` (rekening ${maskAccount(last4)})` : ""}. Bila Anda tidak mengetahui perubahan ini, segera hubungi HR atau Direktur.`,
    href: "/profil",
  });
}

/** Nomor rekening berubah? `next`: undefined = tidak diubah; null = dihapus; string = nomor baru. Dibandingkan setelah dekripsi (hasil enkripsi selalu acak). */
export function accountNumberChanged(currentEnc: string | null, next: string | null | undefined): boolean {
  if (next === undefined) return false;
  if (next === null) return currentEnc !== null;
  const digits = next.replace(/\D/g, "");
  return !currentEnc || decryptField(currentEnc) !== digits;
}

/** Atribut pajak/BPJS yang memengaruhi potongan gaji. */
export interface TaxBpjsFields { taxStatus: string; hasNpwp: boolean; bpjsHealthEnrolled: boolean; bpjsEmploymentEnrolled: boolean }

/** Bagian pajak/BPJS yang berubah, sebagai kalimat pendek "nama (sebelum → sesudah)". Nilainya bukan rahasia bagi pemilik datanya sendiri. */
export function taxBpjsChanges(before: TaxBpjsFields, after: TaxBpjsFields): string[] {
  const yn = (v: boolean, yes: string, no: string) => (v ? yes : no);
  const out: string[] = [];
  if (before.taxStatus !== after.taxStatus) out.push(`status PTKP (${before.taxStatus} → ${after.taxStatus})`);
  if (before.hasNpwp !== after.hasNpwp) out.push(`NPWP (${yn(before.hasNpwp, "ada", "tidak ada")} → ${yn(after.hasNpwp, "ada", "tidak ada")})`);
  if (before.bpjsHealthEnrolled !== after.bpjsHealthEnrolled) out.push(`BPJS Kesehatan (${yn(before.bpjsHealthEnrolled, "ikut", "tidak ikut")} → ${yn(after.bpjsHealthEnrolled, "ikut", "tidak ikut")})`);
  if (before.bpjsEmploymentEnrolled !== after.bpjsEmploymentEnrolled) out.push(`BPJS Ketenagakerjaan (${yn(before.bpjsEmploymentEnrolled, "ikut", "tidak ikut")} → ${yn(after.bpjsEmploymentEnrolled, "ikut", "tidak ikut")})`);
  return out;
}

/**
 * Pemberitahuan ke KARYAWAN bila status PTKP/NPWP atau kepesertaan BPJS-nya diubah ORANG LAIN: perubahan itu langsung mengubah potongan pajak/iuran di gajinya, jadi tidak boleh terjadi
 * tanpa sepengetahuannya. Perubahan oleh pemilik sendiri tidak diberi tahu. `parts` dari `taxBpjsChanges`; kosong = tidak ada pemberitahuan.
 */
export async function notifyTaxBpjsChange(tx: Prisma.TransactionClient, actor: Actor, employee: { userId: string | null }, parts: string[]): Promise<void> {
  if (!employee.userId || employee.userId === actor.userId || parts.length === 0) return;
  await notifyUsers(tx, [employee.userId], {
    type: "employee.tax_bpjs_changed",
    title: "Data pajak/BPJS Anda diubah oleh HR",
    body: `${parts.join("; ")}. Perubahan ini memengaruhi potongan pajak/iuran di gaji Anda. Bila Anda tidak mengetahui perubahan ini, segera hubungi HR atau Direktur.`,
    href: "/profil",
  });
}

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

import { prisma } from "@/server/db";

/**
 * Penanda versi peninjauan surat yang dikirim klien (= `submittedAt` surat yang sedang ditinjau, format ISO). Meniru halaman yang baru dibuka: membaca versi terkini dari basis data.
 * Tes yang menguji versi BASI mengambilnya SEBELUM surat diajukan ulang, lalu memakainya sesudahnya.
 */
export async function reviewVersion(id: string): Promise<string> {
  const row = await prisma.letterDocument.findUniqueOrThrow({ where: { id }, select: { submittedAt: true } });
  if (!row.submittedAt) throw new Error("Surat belum diajukan: belum ada versi peninjauan.");
  return row.submittedAt.toISOString();
}

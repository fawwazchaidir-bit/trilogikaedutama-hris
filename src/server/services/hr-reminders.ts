import "server-only";
import { prisma, transaction } from "../db";
import { writeAudit } from "../audit";
import { dateToIso } from "../json";
import { env } from "../env";
import { BIRTHDAY_LEAD_DAYS, birthdayDueIn } from "@/lib/birthday";
import { formatDateLong } from "@/lib/format";
import { todayIso } from "@/lib/time";
import { notifyUsers, reviewerUserIds } from "./notifications";

/**
 * Pengingat SDM harian ke HR dan Direktur.
 *
 * ULANG TAHUN: H-7 sebelum ulang tahun karyawan AKTIF (aturan di `@/lib/birthday`: pergantian tahun dan lahir 29 Feb ditangani). Satu pengingat per karyawan per tahun,
 * dijaga tabel `hr_reminder_log` (kunci unik) sehingga pekerja yang berjalan di banyak instance / berulang tidak mengirim ganda. Orang yang berulang tahun tidak diberi tahu
 * tentang ulang tahunnya sendiri (kejutan), walau ia HR/Direktur. Hanya HR dan Direktur yang menerima — tanggal lahir adalah data pribadi.
 *
 * Pengingat kontrak berakhir (H-3 bulan, H-1 bulan, H-14 hari) ada di `documents.ts` (`runContractReminders`).
 */
export interface BirthdayRunResult { checked: number; sent: number; today: string }

export async function runBirthdayReminders(nowDate: Date = new Date()): Promise<BirthdayRunResult> {
  const today = todayIso(env().APP_TIMEZONE, nowDate);
  const people = await prisma.employee.findMany({
    where: { isActive: true, birthDate: { not: null } },
    select: { id: true, fullName: true, userId: true, birthDate: true },
  });
  let sent = 0;
  for (const p of people) {
    const due = birthdayDueIn(dateToIso(p.birthDate!), today);
    if (!due) continue;
    const did = await transaction(async (tx) => {
      // Klaim atomik: hanya satu pekerja yang berhasil menyisipkan kunci (kind, subjek, tahun ulang tahun) → hanya ia yang mengirim.
      const claim = await tx.hrReminderLog.createMany({ data: [{ kind: "BIRTHDAY", subjectId: p.id, periodKey: due.date.slice(0, 4) }], skipDuplicates: true });
      if (claim.count === 0) return false;
      await notifyUsers(tx, await reviewerUserIds(tx, p.userId ?? undefined), {
        type: "employee.birthday",
        title: `${p.fullName} berulang tahun ${BIRTHDAY_LEAD_DAYS} hari lagi`,
        body: `${formatDateLong(due.date)} — genap ${due.turning} tahun.`,
        href: `/karyawan/${p.id}`,
      });
      await writeAudit(tx, null, { action: "hr.birthday_reminder", entityType: "Employee", entityId: p.id, summary: `Pengingat ulang tahun ${p.fullName} (${due.date}) dikirim ke HR dan Direktur`, after: { date: due.date } });
      return true;
    });
    if (did) sent++;
  }
  return { checked: people.length, sent, today };
}

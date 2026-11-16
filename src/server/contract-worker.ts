import "server-only";
import { env } from "./env";
import { runContractReminders } from "./services/documents";
import { runBirthdayReminders } from "./services/hr-reminders";

const INTERVAL_MS = 6 * 3_600_000;
const g = globalThis as unknown as { __contractWorker?: NodeJS.Timeout };

/**
 * Pekerja pengingat SDM di dalam proses aplikasi: memeriksa kontrak yang mendekati berakhir dan ulang tahun karyawan (H-7) tiap 6 jam (dan 3 menit setelah mulai)
 * lalu mengirim pengingat yang jatuh tempo ke Direktur dan HR. Idempoten & aman di banyak instance. Matikan dengan CONTRACT_REMINDER_WORKER=false
 * bila memakai pemicu eksternal /api/internal/contract-reminders.
 */
export function startContractWorker(): void {
  if (g.__contractWorker || !env().CONTRACT_REMINDER_WORKER) return;
  const tick = () => {
    void runContractReminders()
      .then((r) => { if (r.sent > 0) console.log(`[kontrak] ${r.sent} pengingat kontrak berakhir dikirim ke pimpinan (${r.checked} kontrak diperiksa).`); })
      .catch((e) => console.error("[kontrak] gagal memeriksa pengingat kontrak:", e instanceof Error ? e.message : e));
    // Pengingat ulang tahun H-7 (HR + Direktur) berjalan di pekerja yang sama; kegagalannya tidak boleh mengganggu pengingat kontrak.
    void runBirthdayReminders()
      .then((r) => { if (r.sent > 0) console.log(`[sdm] ${r.sent} pengingat ulang tahun H-7 dikirim ke HR dan Direktur.`); })
      .catch((e) => console.error("[sdm] gagal memeriksa pengingat ulang tahun:", e instanceof Error ? e.message : e));
  };
  g.__contractWorker = setInterval(tick, INTERVAL_MS);
  g.__contractWorker.unref?.();
  setTimeout(tick, 180_000).unref?.();
}

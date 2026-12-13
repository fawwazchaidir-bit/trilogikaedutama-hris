/**
 * Seed demo di AKHIR TAHUN: pengajuan cuti demo terjauh jatuh ±21 hari kerja ke depan (sudah bulan Januari tahun berikutnya), jadi seed harus memberi kuota cuti
 * untuk tahun itu juga. Sebelumnya hanya tahun mulai rentang & tahun berjalan → pada akhir November–31 Desember seed (dan globalSetup E2E) berhenti dengan
 * "Saldo cuti <tahun depan> tidak cukup".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { resetDb } from "../helpers/db";
import { pinNow } from "../helpers/pin-now";
import { seedDemo } from "../../prisma/seed-demo";

const NOW_ISO = "2026-12-20T03:00:00Z"; // Minggu 20 Des 2026 pukul 10.00 WIB

describe("seedDemo pada akhir tahun", () => {
  beforeAll(async () => {
    pinNow(NOW_ISO);
    await resetDb();
  });

  it("tidak melempar galat dan memberi kuota cuti GRANT untuk tahun berikutnya (2027)", async () => {
    await expect(seedDemo(prisma, { password: "Demo-Akhir-Tahun-2026!", now: new Date(NOW_ISO) })).resolves.toBeDefined();

    const g2027 = await prisma.leaveBalanceEntry.count({ where: { kind: "GRANT", year: 2027 } });
    expect(g2027, "ada GRANT kuota untuk 2027").toBeGreaterThan(0);

    // Pengajuan cuti demo Budi yang jatuh di Januari 2027 tercatat disetujui dan memakai saldo 2027.
    const future = await prisma.leaveRequest.findFirst({ where: { reason: { contains: "Liburan (demo" } } });
    expect(future?.status).toBe("APPROVED");
    expect(future!.startDate.toISOString().slice(0, 4)).toBe("2027");
    const usage = await prisma.leaveBalanceEntry.count({ where: { kind: "USAGE", year: 2027, requestId: future!.id } });
    expect(usage).toBe(1);
  });
});

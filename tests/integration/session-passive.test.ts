/**
 * Pemeriksaan sesi PASIF (`touch: false`) — dipakai penyegaran lencana tiap 45 dtk: tidak menggeser jendela idle, sehingga tab yang dibiarkan terbuka
 * tetap kedaluwarsa menurut SESSION_IDLE_HOURS. Pemeriksaan biasa menggeser (tindakan pengguna).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { isoToDate } from "@/server/json";
import { resetDb, makeUser } from "../helpers/db";
import { createSession, validateSession } from "@/server/auth/session";

let userId = "";
beforeEach(async () => {
  await resetDb();
  const e = await prisma.employee.create({ data: { employeeNo: "S-1", fullName: "Staf Uji", position: "Staf", joinDate: isoToDate("2026-01-05"), employmentStatus: "PERMANENT" } as never });
  userId = (await makeUser("staf@uji.test", "Staf Uji", "EMPLOYEE", e.id)).userId;
});
const lastSeen = async (_token: string) => (await prisma.session.findFirstOrThrow({ where: { userId } })).lastSeenAt.getTime();
async function ageSession(minutes: number) {
  await prisma.session.updateMany({ where: { userId }, data: { lastSeenAt: new Date(Date.now() - minutes * 60_000) } });
}

describe("validateSession: pasif vs biasa", () => {
  it("biasa menggeser lastSeenAt (bila > 1 menit); pasif tidak", async () => {
    const { token } = await createSession(userId, null, null);
    await ageSession(10);
    const old = await lastSeen(token);
    expect(await validateSession(token, { touch: false })).not.toBeNull();
    expect(await lastSeen(token), "pasif tidak menulis").toBe(old);
    expect(await validateSession(token)).not.toBeNull();
    expect(await lastSeen(token), "biasa menggeser").toBeGreaterThan(old);
  });

  it("sesi yang sudah melewati batas idle tetap ditolak oleh pemeriksaan pasif (tidak diperpanjang diam-diam)", async () => {
    const { token } = await createSession(userId, null, null);
    await ageSession(60 * 24);                          // 24 jam tanpa aktivitas (> SESSION_IDLE_HOURS bawaan 8)
    expect(await validateSession(token, { touch: false })).toBeNull();
    expect(await validateSession(token)).toBeNull();
  });
});

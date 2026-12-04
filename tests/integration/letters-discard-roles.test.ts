/**
 * Buang draf berlaku untuk SEMUA peran yang dapat membuat surat — Direktur, HR, Manajer, Staf, dan Magang (hanya jenis yang diizinkan) — draf buatan sendiri; draf orang lain hanya oleh Direktur/HR.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { isoToDate } from "@/server/json";
import type { Actor } from "@/server/actor";
import { resetDb, makeUser } from "../helpers/db";
import { createLetter, discardLetter, getLetter, listLetters } from "@/server/services/letters/documents";
import { listTypes } from "@/server/services/letters/types";

let direktur: Actor, hr: Actor, manajer: Actor, staf: Actor, magang: Actor;
const fail = async (pr: Promise<unknown>) => { try { await pr; return null; } catch (e) { return e as AppError; } };

async function emp(no: string, name: string, position: string, extra: Record<string, unknown> = {}) {
  return prisma.employee.create({ data: { employeeNo: no, fullName: name, position, joinDate: isoToDate("2026-01-05"), employmentStatus: "PERMANENT", ...extra } as never });
}
const typeId = async (series: "EKS" | "INT", code: number) => (await prisma.letterType.findFirstOrThrow({ where: { series, code } })).id;

beforeEach(async () => {
  await resetDb();
  direktur = await makeUser("dir@uji.test", "Direktur Uji", "SUPER_ADMIN", (await emp("D-1", "Direktur Uji", "Direktur Utama")).id);
  hr = await makeUser("hr@uji.test", "HR Uji", "HR_ADMIN", (await emp("H-1", "HR Uji", "HR Officer")).id);
  manajer = await makeUser("mgr@uji.test", "Manajer Uji", "EMPLOYEE", (await emp("M-1", "Manajer Uji", "Manajer Pemasaran", { jobLevel: "MANAGER" })).id);
  staf = await makeUser("staf@uji.test", "Staf Uji", "EMPLOYEE", (await emp("S-1", "Staf Uji", "Staf Admisi")).id);
  magang = await makeUser("mag@uji.test", "Magang Uji", "EMPLOYEE", (await emp("I-1", "Magang Uji", "Magang", { employmentStatus: "INTERN" })).id);
  await listTypes(direktur);
});

describe("buang draf untuk setiap peran", () => {
  for (const [label, who, series, code] of [
    ["Direktur", () => direktur, "EKS", 3], ["Admin/HR", () => hr, "EKS", 3], ["Manajer", () => manajer, "EKS", 3], ["Staf", () => staf, "EKS", 3], ["Magang (jenis yang diizinkan)", () => magang, "EKS", 11],
  ] as const) {
    it(`${label}: dapat membuang draf buatannya sendiri; tombol tersedia; draf hilang dari daftarnya`, async () => {
      const actor = who();
      const d = await createLetter(actor, { typeId: await typeId(series, code) });
      expect((await getLetter(actor, d.id)).can.discard).toBe(true);
      await discardLetter(actor, d.id);
      expect((await listLetters(actor, { scope: "mine" })).total).toBe(0);
      expect(await fail(getLetter(actor, d.id))).toMatchObject({ code: "NOT_FOUND" });
      expect((await prisma.letterDocument.findUniqueOrThrow({ where: { id: d.id } })).discardedById).toBe(actor.userId);
    });
  }

  it("Direktur dan HR juga dapat membuang draf Surat Tugas (INT-002) buatannya", async () => {
    for (const actor of [direktur, hr]) {
      const d = await createLetter(actor, { typeId: await typeId("INT", 2) });
      expect((await getLetter(actor, d.id)).can.discard).toBe(true);
      await discardLetter(actor, d.id);
      expect((await prisma.letterDocument.findUniqueOrThrow({ where: { id: d.id } })).discardedAt).not.toBeNull();
    }
  });

  it("draf orang lain: Direktur dan HR boleh (pembuat diberi notifikasi); Manajer dan Magang tidak", async () => {
    const mine = await createLetter(staf, { typeId: await typeId("EKS", 3) });
    for (const other of [manajer, magang]) {
      const e = await fail(discardLetter(other, mine.id));
      expect(e?.code === "FORBIDDEN" || e?.code === "NOT_FOUND", `${other.userId}: ${e?.code}`).toBe(true);
    }
    expect((await prisma.letterDocument.findUniqueOrThrow({ where: { id: mine.id } })).discardedAt).toBeNull();
    await discardLetter(direktur, mine.id);
    expect((await prisma.letterDocument.findUniqueOrThrow({ where: { id: mine.id } })).discardedById).toBe(direktur.userId);
    expect((await prisma.notification.findFirstOrThrow({ where: { type: "letter.discarded" } })).userId).toBe(staf.userId);
  });
});

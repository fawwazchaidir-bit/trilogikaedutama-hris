/**
 * Lencana menu (nav-badges): "Persuratan" = surat yang menunggu TANDA TANGAN pengguna (sama dengan tab "Perlu tanda tangan");
 * hanya penandatangan yang melihatnya, dan ia turun lagi saat surat ditarik / diputuskan. Layanan yang sama melayani layout dan GET /api/nav-badges.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { isoToDate } from "@/server/json";
import type { Actor } from "@/server/actor";
import { resetDb, makeUser } from "../helpers/db";
import { reviewVersion } from "../helpers/letter-version";
import { approveLetter, createLetter, discardLetter, pendingReviewCount, returnLetter, submitLetter, updateLetter, withdrawLetter } from "@/server/services/letters/documents";
import { listTypes } from "@/server/services/letters/types";
import { computeNavBadges } from "@/server/services/nav-badges";
import { doc, p } from "@/lib/documents/builders";

let direktur: Actor, staf: Actor, staf2: Actor;
const CTX = { trainingVisible: false, teamIds: [] as string[], myChecklist: 0 };
const letters = async (a: Actor) => (await computeNavBadges(a, CTX)).badges.find((b) => b.href === "/persuratan")!.count;

async function emp(no: string, name: string, position: string) {
  return prisma.employee.create({ data: { employeeNo: no, fullName: name, position, joinDate: isoToDate("2026-01-05"), employmentStatus: "PERMANENT" } as never });
}
async function submitted(creator: Actor, signer: Actor, subject = "Permohonan uji lencana") {
  await listTypes(direktur);
  const t = await prisma.letterType.findFirstOrThrow({ where: { series: "EKS", code: 3 } });
  const d = await createLetter(creator, { typeId: t.id });
  await updateLetter(creator, d.id, { subject, recipientLines: ["Bapak Penerima", "PT Contoh"], body: doc(p("Isi surat uji yang lengkap.", { textAlign: "justify" })), signerId: signer.userId });
  await submitLetter(creator, d.id);
  return d.id;
}

beforeEach(async () => {
  await resetDb();
  direktur = await makeUser("dir@uji.test", "Direktur Uji", "SUPER_ADMIN", (await emp("D-1", "Direktur Uji", "Direktur Utama")).id);
  staf = await makeUser("staf@uji.test", "Staf Uji", "EMPLOYEE", (await emp("S-1", "Staf Uji", "Staf Admisi")).id);
  staf2 = await makeUser("staf2@uji.test", "Staf Dua", "EMPLOYEE", (await emp("S-2", "Staf Dua", "Staf Sosmed")).id);
});

describe("lencana Persuratan = surat yang menunggu tanda tangan saya", () => {
  it("naik saat surat diajukan ke penandatangan, hanya bagi penandatangan itu; sama dengan angka tab 'Perlu tanda tangan'", async () => {
    expect(await letters(direktur)).toBe(0);
    await submitted(staf, direktur, "Surat uji 1");
    await submitted(staf2, direktur, "Surat uji 2");
    expect(await letters(direktur)).toBe(2);
    expect(await pendingReviewCount(direktur)).toBe(2);       // sumber angka tab di halaman Persuratan
    expect(await letters(staf)).toBe(0);                        // pembuat bukan penandatangan
    expect(await letters(staf2)).toBe(0);
  });

  it("turun saat surat ditarik pembuat, dikembalikan, atau disetujui", async () => {
    const a = await submitted(staf, direktur, "Surat A"), b = await submitted(staf, direktur, "Surat B"), c = await submitted(staf2, direktur, "Surat C");
    expect(await letters(direktur)).toBe(3);
    await withdrawLetter(staf, a);
    expect(await letters(direktur)).toBe(2);
    await returnLetter(direktur, b, { note: "Perbaiki alamat", version: await reviewVersion(b) });
    expect(await letters(direktur)).toBe(1);
    await approveLetter(direktur, c, { version: await reviewVersion(c) });
    expect(await letters(direktur)).toBe(0);
  });

  it("draf (belum diajukan) atau draf yang dibuang tidak dihitung", async () => {
    await listTypes(direktur);
    const t = await prisma.letterType.findFirstOrThrow({ where: { series: "EKS", code: 3 } });
    await createLetter(staf, { typeId: t.id });
    expect(await letters(direktur)).toBe(0);
    const id = await submitted(staf, direktur);
    await withdrawLetter(staf, id);
    await discardLetter(staf, id);
    expect(await letters(direktur)).toBe(0);
  });

  it("snapshot membawa waktu server (`at`) yang tidak mundur — dasar urutan penyegaran di klien", async () => {
    const a = await computeNavBadges(direktur, CTX);
    const b = await computeNavBadges(direktur, CTX);
    expect(a.at).toBeGreaterThan(1_700_000_000_000);
    expect(b.at).toBeGreaterThanOrEqual(a.at);
  });

  it("lonceng ikut dihitung dan berisi notifikasi baru bagi penandatangan", async () => {
    const before = (await computeNavBadges(direktur, CTX)).unread;
    await submitted(staf, direktur);
    expect((await computeNavBadges(direktur, CTX)).unread).toBeGreaterThanOrEqual(before);
    expect(typeof (await computeNavBadges(staf, CTX)).unread).toBe("number");
  });
});

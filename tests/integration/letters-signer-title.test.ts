/**
 * Jabatan penandatangan Manajer: jabatan umum ("Manajer") ditampilkan beserta divisinya ("Manajer Marketing & Relations") pada pilihan penandatangan,
 * blok tanda tangan/arsip surat terbit, penandatangan tambahan, dan bagan hak tanda tangan — Direktur & jabatan spesifik tidak berubah.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { isoToDate } from "@/server/json";
import type { Actor } from "@/server/actor";
import { resetDb, makeUser } from "../helpers/db";
import { reviewVersion } from "../helpers/letter-version";
import { createLetter, updateLetter, submitLetter, approveLetter } from "@/server/services/letters/documents";
import { listCoSignerCandidates, listSigners, listTypes, signerMatrix } from "@/server/services/letters/types";
import { listSignatureHolders } from "@/server/services/letters/admin";
import { verifyByToken } from "@/server/services/letters/public";
import { doc, p } from "@/lib/documents/builders";

let direktur: Actor, mktg: Actor, ops: Actor, spesifik: Actor, staf: Actor;

async function emp(no: string, name: string, position: string, extra: Record<string, unknown> = {}) {
  return prisma.employee.create({ data: { employeeNo: no, fullName: name, position, joinDate: isoToDate("2026-01-05"), employmentStatus: "PERMANENT", ...extra } as never });
}
async function typeOf(series: "EKS" | "INT", code: number) { await listTypes(direktur); return prisma.letterType.findFirstOrThrow({ where: { series, code } }); }

beforeEach(async () => {
  await resetDb();
  const dM = await prisma.division.create({ data: { name: "Marketing & Relations" } });
  const dO = await prisma.division.create({ data: { name: "Operations & Finance" } });
  direktur = await makeUser("dir@uji.test", "Direktur Uji", "SUPER_ADMIN", (await emp("D-1", "Direktur Uji", "Pimpinan", { divisionId: dM.id })).id);
  mktg = await makeUser("mk@uji.test", "Zulaeka Ritasari, S.Mat.", "EMPLOYEE", (await emp("M-1", "Zulaeka Ritasari, S.Mat.", "Manajer", { jobLevel: "MANAGER", divisionId: dM.id })).id);
  ops = await makeUser("op@uji.test", "Dimas Operasional", "EMPLOYEE", (await emp("M-2", "Dimas Operasional", "Manajer", { jobLevel: "MANAGER", divisionId: dO.id })).id);
  spesifik = await makeUser("sp@uji.test", "Sari Spesifik", "EMPLOYEE", (await emp("M-3", "Sari Spesifik", "Manajer Pemasaran & Relations", { jobLevel: "MANAGER", divisionId: dM.id })).id);
  staf = await makeUser("staf@uji.test", "Staf Uji", "EMPLOYEE", (await emp("S-1", "Staf Uji", "Staf Admisi", { divisionId: dM.id })).id);
});

describe("jabatan penandatangan", () => {
  it("pilihan penandatangan: Manajer berjabatan umum diberi divisinya; yang spesifik dan Direktur apa adanya", async () => {
    const eks = await typeOf("EKS", 3);
    const list = await listSigners(staf, eks.id);
    const by = (a: Actor) => list.find((s) => s.userId === a.userId)!;
    expect(by(mktg).title).toBe("Manajer Marketing & Relations");
    expect(by(ops).title).toBe("Manajer Operations & Finance");
    expect(by(spesifik).title).toBe("Manajer Pemasaran & Relations");
    expect(by(direktur).title).toBe("Pimpinan");
  });
  it("surat terbit: jabatan di arsip verifikasi memuat divisi Manajer (blok tanda tangan PDF memakai jabatan yang sama)", async () => {
    const eks = await typeOf("EKS", 3);
    const d = await createLetter(staf, { typeId: eks.id });
    await updateLetter(staf, d.id, { subject: "Permohonan uji", recipientLines: ["Bapak Penerima", "PT Contoh"], body: doc(p("Isi final tanpa kurung siku.")), signerId: ops.userId });
    await submitLetter(staf, d.id);
    const out = await approveLetter(ops, d.id, { version: await reviewVersion(d.id) });
    expect(out.status).toBe("ISSUED");
    const token = (await prisma.letterDocument.findUniqueOrThrow({ where: { id: d.id } })).verifyToken;
    const v = await verifyByToken(token);
    expect(v && "signerTitle" in v ? v.signerTitle : null).toBe("Manajer Operations & Finance");
  });
  it("kandidat penandatangan tambahan, pemegang tanda tangan, dan bagan hak tanda tangan memakai jabatan yang sama", async () => {
    expect((await listCoSignerCandidates(staf)).find((c) => c.userId === mktg.userId)!.title).toBe("Manajer Marketing & Relations");
    expect((await listSignatureHolders(direktur)).find((h) => h.userId === ops.userId)!.title).toBe("Manajer Operations & Finance");
    const m = await signerMatrix(direktur);
    expect(m.people.find((x) => x.userId === mktg.userId)!.title).toBe("Manajer Marketing & Relations");
    expect(m.rows.flatMap((r) => r.holders).find((h) => h.userId === ops.userId)!.title).toBe("Manajer Operations & Finance");
    expect(m.people.find((x) => x.userId === direktur.userId)!.title).toBe("Pimpinan");
  });
});

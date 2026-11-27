/**
 * Penerbitan surat TIDAK boleh membutuhkan koneksi kedua dari pool basis data saat transaksinya sudah memegang satu.
 *
 * Pola kegagalan (ditemukan di CI pada runner ber-pool 3 koneksi): persetujuan surat dalam satu seri/tahun diserialkan oleh kunci penasihat. Transaksi yang menunggu kunci tetap
 * memegang satu koneksi; transaksi yang aktif memanggil pembacaan lewat klien global (`prisma`) untuk merender PDF sehingga butuh koneksi tambahan. Pada pool kecil dengan beberapa
 * persetujuan serentak, semua koneksi terpegang oleh transaksi yang saling menunggu → "Timed out fetching a new connection from the connection pool" (P2024).
 *
 * Berkas ini memaksa pool 3 koneksi (dan batas tunggu pendek) SEBELUM klien Prisma dibuat, sehingga kegagalan terlihat di mesin mana pun — tidak bergantung jumlah CPU.
 */
import { vi } from "vitest";

vi.hoisted(() => {
  const base = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
  const sep = base.includes("?") ? "&" : "?";
  process.env.DATABASE_URL = `${base}${sep}connection_limit=3&pool_timeout=5`;
});

import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { isoToDate } from "@/server/json";
import type { Actor } from "@/server/actor";
import { resetDb, makeUser } from "../helpers/db";
import { reviewVersion } from "../helpers/letter-version";
import { approveLetter, createLetter, submitLetter, updateLetter } from "@/server/services/letters/documents";
import { listTypes } from "@/server/services/letters/types";
import { doc, p } from "@/lib/documents/builders";

let direktur: Actor, manajer: Actor, staf: Actor;
async function emp(no: string, name: string, position: string, extra: Record<string, unknown> = {}) {
  return prisma.employee.create({ data: { employeeNo: no, fullName: name, position, joinDate: isoToDate("2026-01-05"), employmentStatus: "PERMANENT", ...extra } as never });
}
async function submitted(i: number): Promise<string> {
  await listTypes(direktur);
  const type = await prisma.letterType.findFirstOrThrow({ where: { series: "EKS", code: 3 } });
  const d = await createLetter(staf, { typeId: type.id });
  await updateLetter(staf, d.id, { subject: `Permohonan uji ${i}`, recipientLines: ["Bapak Penerima Uji", "PT Contoh"], body: doc(p(`Isi surat uji ${i}.`)), signerId: manajer.userId });
  await submitLetter(staf, d.id);
  return d.id;
}

beforeEach(async () => {
  await resetDb();
  direktur = await makeUser("dir@uji.test", "Direktur Uji", "SUPER_ADMIN", (await emp("D-1", "Direktur Uji", "Direktur Utama")).id);
  manajer = await makeUser("mgr@uji.test", "Manajer Uji", "EMPLOYEE", (await emp("M-1", "Manajer Uji", "Manajer Pemasaran", { jobLevel: "MANAGER" })).id);
  staf = await makeUser("staf@uji.test", "Staf Uji", "EMPLOYEE", (await emp("S-1", "Staf Uji", "Staf Admisi")).id);
});

describe("penerbitan surat pada pool koneksi kecil", () => {
  it("prasyarat: pool benar-benar dibatasi 3 koneksi (agar tes tidak lolos diam-diam pada pool besar)", () => {
    expect(process.env.DATABASE_URL).toMatch(/connection_limit=3(&|$)/);
  });

  it("empat persetujuan serentak pada pool 3 koneksi tidak saling menunggu koneksi: semua terbit dengan nomor 1..4 tanpa ganda", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await submitted(i));
    const t0 = Date.now();
    const res = await Promise.all(ids.map(async (id) => approveLetter(manajer, id, { version: await reviewVersion(id) })));
    expect(Date.now() - t0, "tidak menunggu timeout pool").toBeLessThan(4_500);
    expect(res.map((r) => Number(r.number!.split("/")[0])).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    expect(res.every((r) => r.status === "ISSUED" && r.hasPdf)).toBe(true);
  });
});

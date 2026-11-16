/**
 * N-01 — penanda versi peninjauan surat. Sebelum perbaikan, penandatangan yang masih membuka versi LAMA surat dapat menyetujui / ikut menandatangani versi BARU
 * (surat ditarik atau dikembalikan, isinya diubah, diajukan ulang) yang belum pernah dilihatnya: server menerima dan UI tidak mengirim penanda versi.
 * Sekarang approve / cosign / return / reject WAJIB membawa `version` (= submittedAt yang dilihat) dan server memeriksanya di dalam transaksi setelah baris surat dikunci.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { isoToDate } from "@/server/json";
import type { Actor } from "@/server/actor";
import { resetDb, makeUser } from "../helpers/db";
import { reviewVersion } from "../helpers/letter-version";
import { createLetter, updateLetter, submitLetter, approveLetter, returnLetter, rejectLetter, withdrawLetter, cosignLetter, getLetter } from "@/server/services/letters/documents";
import { listTypes } from "@/server/services/letters/types";
import { doc, p } from "@/lib/documents/builders";

let direktur: Actor, manajer: Actor, staf: Actor, staf2: Actor, penyusup: Actor;
const fail = async (pr: Promise<unknown>) => { try { await pr; return null; } catch (e) { return e as AppError; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CONFLICT = { code: "CONFLICT" }, VALIDATION = { code: "VALIDATION" };

async function emp(no: string, name: string, position: string, extra: Record<string, unknown> = {}) {
  return prisma.employee.create({ data: { employeeNo: no, fullName: name, position, joinDate: isoToDate("2026-01-05"), employmentStatus: "PERMANENT", ...extra } as never });
}
const complete = { subject: "Permohonan uji", recipientLines: ["Bapak Penerima Uji", "PT Contoh"], body: doc(p("Isi AWAL surat uji.")) };

async function typeOf(code: number) { await listTypes(direktur); return prisma.letterType.findFirstOrThrow({ where: { series: "EKS", code } }); }
/** Surat biasa (EKS-003) yang sudah diajukan ke Manajer. */
async function submitted() {
  const d = await createLetter(staf, { typeId: (await typeOf(3)).id });
  await updateLetter(staf, d.id, { ...complete, signerId: manajer.userId });
  await submitLetter(staf, d.id);
  return d.id;
}
/** Berita acara (EKS-013) dengan staf2 sebagai penandatangan tambahan, sudah diajukan. */
async function submittedBA() {
  const d = await createLetter(staf, { typeId: (await typeOf(13)).id });
  await updateLetter(staf, d.id, { ...complete, signerId: manajer.userId, signatories: [{ kind: "INTERNAL", userId: staf2.userId }, { kind: "EXTERNAL", name: "Ibu Mitra", title: "Kepala SPPG", org: "SPPG Contoh" }] });
  await submitLetter(staf, d.id);
  return d.id;
}
/** Pembuat menarik surat, mengubah isinya, lalu mengajukan ulang → versi peninjauan BARU. */
async function resubmitWithEdit(id: string) {
  await withdrawLetter(staf, id);
  await updateLetter(staf, id, { body: doc(p("Isi BARU yang belum pernah dilihat penandatangan.")) });
  await submitLetter(staf, id);
}
const untouched = async (id: string) => {
  const r = await prisma.letterDocument.findUniqueOrThrow({ where: { id } });
  expect(r).toMatchObject({ status: "IN_REVIEW", number: null, seqNo: null, pdfFileId: null, returnNote: null, rejectNote: null });
  expect(await prisma.letterCounter.count()).toBe(0);                       // tidak ada nomor yang terpakai
};

type Kind = "approve" | "cosign" | "return" | "reject";
const run = (kind: Kind, who: Actor, id: string, version?: string, extra: Record<string, unknown> = {}) => {
  const raw = version === undefined ? extra : { ...extra, version };
  return { approve: () => approveLetter(who, id, raw), cosign: () => cosignLetter(who, id, raw), return: () => returnLetter(who, id, { note: "Catatan uji", ...raw }), reject: () => rejectLetter(who, id, { note: "Catatan uji", ...raw }) }[kind]();
};
/** Surat yang sedang menunggu `kind` dan aktor yang berwenang melakukannya. */
const setup = async (kind: Kind): Promise<{ id: string; who: Actor }> => (kind === "cosign" ? { id: await submittedBA(), who: staf2 } : { id: await submitted(), who: manajer });
const KINDS: Kind[] = ["approve", "cosign", "return", "reject"];

beforeEach(async () => {
  await resetDb();
  direktur = await makeUser("dir@uji.test", "Direktur Uji", "SUPER_ADMIN", (await emp("D-1", "Direktur Uji", "Direktur Utama")).id);
  manajer = await makeUser("mgr@uji.test", "Manajer Uji", "EMPLOYEE", (await emp("M-1", "Manajer Uji", "Manajer Pemasaran", { jobLevel: "MANAGER" })).id);
  staf = await makeUser("staf@uji.test", "Staf Uji", "EMPLOYEE", (await emp("S-1", "Staf Uji", "Staf Admisi")).id);
  staf2 = await makeUser("staf2@uji.test", "Staf Dua", "EMPLOYEE", (await emp("S-2", "Staf Dua", "Staf Sosmed")).id);
  penyusup = await makeUser("lain@uji.test", "Staf Lain", "EMPLOYEE", (await emp("S-3", "Staf Lain", "Staf Umum")).id);
});

describe("penanda versi wajib di keempat aksi peninjau", () => {
  it.each(KINDS)("%s tanpa penanda versi (tanpa isi / isi kosong / null) → 422 dan surat tidak berubah", async (kind) => {
    const { id, who } = await setup(kind);
    for (const raw of [undefined, {}, { version: null }, { version: "" }]) {
      const e = await fail(kind === "approve" ? approveLetter(who, id, raw) : kind === "cosign" ? cosignLetter(who, id, raw) : kind === "return" ? returnLetter(who, id, { note: "Catatan uji", ...(raw as object | undefined) }) : rejectLetter(who, id, { note: "Catatan uji", ...(raw as object | undefined) }));
      expect(e, `${kind} dengan ${JSON.stringify(raw)}`).toMatchObject(VALIDATION);
      expect(e!.message).toMatch(/Versi surat/);
    }
    await untouched(id);
  });

  it.each(KINDS)("%s dengan penanda versi berformat salah → 422", async (kind) => {
    const { id, who } = await setup(kind);
    expect(await fail(run(kind, who, id, "kemarin sore"))).toMatchObject(VALIDATION);
    expect(await fail(run(kind, who, id, "2026-11-15"))).toMatchObject(VALIDATION);
    await untouched(id);
  });

  it.each(KINDS)("%s dengan versi yang benar tetap berjalan (kontrol)", async (kind) => {
    const { id, who } = await setup(kind);
    const out = await run(kind, who, id, await reviewVersion(id));
    expect(out.status).toBe({ approve: "ISSUED", cosign: "IN_REVIEW", return: "RETURNED", reject: "REJECTED" }[kind]);
  });

  it("penanda versi bukan tiket masuk: aktor yang tidak berwenang tetap ditolak (surat disembunyikan / FORBIDDEN)", async () => {
    const id = await submitted();
    const v = await reviewVersion(id);
    const denied = (e: AppError | null) => expect(["FORBIDDEN", "NOT_FOUND"]).toContain(e?.code);
    denied(await fail(approveLetter(penyusup, id, { version: v })));
    denied(await fail(returnLetter(penyusup, id, { note: "Catatan uji", version: v })));
    denied(await fail(rejectLetter(penyusup, id, { note: "Catatan uji", version: v })));
    denied(await fail(cosignLetter(penyusup, id, { version: v })));
    await untouched(id);
  });
});

describe("versi basi ditolak setelah surat diajukan ulang", () => {
  it.each(KINDS)("%s dengan versi LAMA setelah ditarik → diubah → diajukan ulang: 409 STALE_VERSION, tidak ada efek, lalu berhasil dengan versi baru", async (kind) => {
    const { id, who } = await setup(kind);
    const lama = await reviewVersion(id);                                     // yang dilihat penandatangan saat membuka halaman
    await resubmitWithEdit(id);
    const baru = await reviewVersion(id);
    expect(baru).not.toBe(lama);

    const e = await fail(run(kind, who, id, lama));
    expect(e).toMatchObject(CONFLICT);
    expect(e!.extra).toMatchObject({ reason: "STALE_VERSION" });
    expect(e!.message).toMatch(/Isi surat berubah/);
    await untouched(id);
    if (kind === "cosign") expect(await prisma.letterSignatory.count({ where: { documentId: id, signedAt: { not: null } } })).toBe(0);

    // setelah memuat ulang (versi baru) aksi berjalan, dan yang disetujui memang isi BARU
    const out = await run(kind, who, id, baru);
    expect(out.status).toBe({ approve: "ISSUED", cosign: "IN_REVIEW", return: "RETURNED", reject: "REJECTED" }[kind]);
    if (kind === "approve") {
      const snap = (await prisma.letterDocument.findUniqueOrThrow({ where: { id } })).snapshot as { body?: unknown };
      expect(JSON.stringify(snap.body)).toContain("Isi BARU");
      expect(JSON.stringify(snap.body)).not.toContain("Isi AWAL");
    }
  });

  it.each(KINDS)("%s dengan versi lama setelah dikembalikan → diubah → diajukan ulang ditolak", async (kind) => {
    const { id, who } = await setup(kind);
    const lama = await reviewVersion(id);
    await returnLetter(kind === "cosign" ? manajer : who, id, { note: "Revisi isi", version: lama });
    await updateLetter(staf, id, { body: doc(p("Isi hasil revisi.")) });
    await submitLetter(staf, id);
    expect(await fail(run(kind, who, id, lama))).toMatchObject({ code: "CONFLICT", extra: { reason: "STALE_VERSION" } });
  });

  it("diajukan ulang TANPA perubahan isi pun menghasilkan versi baru: penanda lama ditolak (server tidak menebak isi sama)", async () => {
    const id = await submitted();
    const lama = await reviewVersion(id);
    await withdrawLetter(staf, id);
    await new Promise((r) => setTimeout(r, 15));                              // submittedAt berbeda minimal satu milidetik
    await submitLetter(staf, id);
    expect(await fail(approveLetter(manajer, id, { version: lama }))).toMatchObject({ code: "CONFLICT", extra: { reason: "STALE_VERSION" } });
    await untouched(id);
  });

  it("surat sudah tidak menunggu (ditarik) → ditolak apa pun versinya", async () => {
    const id = await submitted();
    const v = await reviewVersion(id);
    await withdrawLetter(staf, id);
    for (const kind of ["approve", "return", "reject"] as const) expect(await fail(run(kind, manajer, id, v))).toMatchObject(CONFLICT);
    expect((await prisma.letterDocument.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
  });

  it("pengambilalihan Direktur pun memakai penanda versi (versi lama ditolak)", async () => {
    const id = await submitted();
    const lama = await reviewVersion(id);
    await resubmitWithEdit(id);
    // mundurkan waktu pengajuan agar batas eskalasi terlewati — Direktur sah mengambil alih, tetapi hanya untuk versi yang ia lihat
    await prisma.letterDocument.update({ where: { id }, data: { submittedAt: new Date(Date.now() - 10 * 86_400_000) } });
    expect(await fail(approveLetter(direktur, id, { version: lama }))).toMatchObject({ code: "CONFLICT", extra: { reason: "STALE_VERSION" } });
    const out = await approveLetter(direktur, id, { version: await reviewVersion(id) });
    expect(out.status).toBe("ISSUED");
  });
});

describe("pemeriksaan versi terjadi di dalam kunci baris (tidak ada celah balapan)", () => {
  /**
   * Meniru penarikan + pengajuan ulang yang SEDANG berjalan: transaksi lain memegang kunci baris surat dan belum commit. Aksi peninjau dengan penanda versi LAMA (yang valid
   * sebelum transaksi itu) harus MENUNGGU kunci, lalu — setelah commit — dinilai terhadap keadaan BARU dan ditolak. Tanpa kunci baris, aksi lolos mendahului commit.
   */
  it.each(KINDS)("%s menunggu penarikan yang sedang berjalan, lalu ditolak", async (kind) => {
    const { id, who } = await setup(kind);
    const lama = await reviewVersion(id);
    let pending!: Promise<AppError | null>;
    let settledEarly = false;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM letter_documents WHERE id = ${id}::uuid FOR UPDATE`;
      pending = fail(run(kind, who, id, lama));
      void pending.then(() => { settledEarly = true; });
      await sleep(700);                                                       // beri waktu aksi sampai ke titik kunci
      expect(settledEarly, `${kind} tidak boleh selesai selagi kunci baris dipegang transaksi lain`).toBe(false);
      await tx.letterDocument.update({ where: { id }, data: { status: "DRAFT", submittedAt: null } });   // penarikan (belum commit saat aksi mulai)
    });
    const e = await pending;
    expect(e).toMatchObject(CONFLICT);
    const row = await prisma.letterDocument.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: "DRAFT", number: null, seqNo: null, pdfFileId: null, returnNote: null, rejectNote: null });
    expect(await prisma.letterCounter.count()).toBe(0);
    expect(await prisma.letterSignatory.count({ where: { documentId: id, signedAt: { not: null } } })).toBe(0);
  }, 30_000);
});

describe("DTO", () => {
  it("detail surat memuat submittedAt (penanda versi yang dibawa klien)", async () => {
    const id = await submitted();
    const d = await getLetter(manajer, id);
    expect(d.submittedAt).toBe(await reviewVersion(id));
  });
});

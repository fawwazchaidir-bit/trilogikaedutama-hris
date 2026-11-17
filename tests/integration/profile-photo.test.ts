/**
 * Foto profil (avatar): normalisasi server (persegi, ≤512 px, JPEG, tanpa EXIF), unggah/hapus foto sendiri, akses baca (rekan hanya melihat foto yang SEDANG DIPAKAI),
 * batas laju, audit, dan pemakaian di obrolan (pengirim + direktori).
 */
import { beforeEach, describe, expect, it } from "vitest";
import sharp, { type Sharp } from "sharp";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { makeEmployee, resetDb } from "../helpers/db";
import { seedTraining, type TrainingFixtures } from "../helpers/training";
import { normalizeAvatar } from "@/server/photo/avatar";
import { getOwnPhotoUrl, removeOwnPhoto, uploadOwnPhoto } from "@/server/services/profile-photo";
import { readFileForActor, storeFile } from "@/server/services/files";
import { setEmployeePhoto } from "@/server/services/employees";
import { getOrCreateDirect } from "@/server/services/chat/rooms";
import { listDirectory } from "@/server/services/chat/rooms";
import { sendMessage } from "@/server/services/chat/messages";
import { randomUUID } from "node:crypto";

let fx: TrainingFixtures;
beforeEach(async () => { await resetDb(); fx = await seedTraining(); });

const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const jpeg = (w: number, h: number, extra?: (s: Sharp) => Sharp) => (extra ?? ((s) => s))(sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 40 } } })).jpeg().toBuffer();
const meta = (b: Uint8Array) => sharp(b).metadata();
const photoRow = (employeeId: string) => prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { photoFileId: true } });

describe("normalisasi foto", () => {
  it("foto lebar dipotong persegi dari tengah dan hasilnya JPEG; foto besar dikecilkan ke 512; foto kecil tidak dibesarkan", async () => {
    const a = await meta(await normalizeAvatar(await jpeg(800, 400)));
    expect([a.format, a.width, a.height]).toEqual(["jpeg", 400, 400]);
    const b = await meta(await normalizeAvatar(await jpeg(2000, 1000)));
    expect([b.width, b.height]).toEqual([512, 512]);
    const c = await meta(await normalizeAvatar(await sharp({ create: { width: 300, height: 700, channels: 3, background: "#336699" } }).png().toBuffer()));
    expect([c.format, c.width, c.height]).toEqual(["jpeg", 300, 300]);
  });
  it("metadata (EXIF/GPS) dibuang; orientasi EXIF diterapkan; latar transparan menjadi putih", async () => {
    const withExif = await jpeg(600, 600, (s) => s.withExif({ IFD0: { Copyright: "Rahasia GPS" } }));
    expect((await meta(withExif)).exif).toBeDefined();
    const out = await meta(await normalizeAvatar(withExif));
    expect(out.exif).toBeUndefined();
    // foto 600x300 berorientasi 6 (putar 90°) → setelah diputar menjadi 300x600 → persegi 300
    const rotated = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#00aa00" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const o = await meta(await normalizeAvatar(rotated));
    expect([o.width, o.height]).toEqual([300, 300]);
    const transparent = await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const px = await sharp(await normalizeAvatar(transparent)).raw().toBuffer({ resolveWithObject: true });
    expect([px.data[0], px.data[1], px.data[2]].every((v) => v! >= 250)).toBe(true);
  });
  it("menolak: bukan gambar, SVG, GIF, rusak, terlalu kecil, dan piksel berlebihan (anti bom dekompresi)", async () => {
    const bad = (b: Uint8Array) => fail(normalizeAvatar(b));
    expect((await bad(new TextEncoder().encode("bukan gambar sama sekali")))?.status).toBe(422);
    expect((await bad(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200"/></svg>')))?.status).toBe(422);
    expect((await bad(await sharp({ create: { width: 200, height: 200, channels: 3, background: "#fff" } }).gif().toBuffer()))?.message).toContain("PNG atau JPG");
    expect((await bad((await jpeg(400, 400)).subarray(0, 300)))?.status).toBe(422);              // terpotong → rusak
    expect((await bad(await jpeg(40, 40)))?.message).toContain("terlalu kecil");
    expect((await bad(await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "#123456" } }).png({ compressionLevel: 9 }).toBuffer()))?.status).toBe(422);   // 81 juta piksel
  });
});

describe("foto sendiri", () => {
  it("mengunggah: tersimpan sebagai JPEG persegi tertaut ke karyawan, alamat foto muncul untuk header, ada audit; mengganti membuat berkas baru", async () => {
    expect(await getOwnPhotoUrl(fx.emp1)).toBeNull();
    const r1 = await uploadOwnPhoto(fx.emp1, await jpeg(1200, 800));
    expect(r1.photoUrl).toBe(`/api/files/${r1.id}`);
    expect(await getOwnPhotoUrl(fx.emp1)).toBe(r1.photoUrl);
    const f = await prisma.storedFile.findUniqueOrThrow({ where: { id: r1.id } });
    expect([f.kind, f.mimeType, f.uploadedById]).toEqual(["EMPLOYEE_PHOTO", "image/jpeg", fx.emp1.userId]);
    const m = await meta(f.data);
    expect([m.width, m.height]).toEqual([512, 512]);
    expect(await prisma.auditLog.count({ where: { action: "employee.photo_self", actorId: fx.emp1.userId } })).toBe(1);
    const r2 = await uploadOwnPhoto(fx.emp1, await jpeg(700, 700));
    expect(r2.id).not.toBe(r1.id);
    expect(await getOwnPhotoUrl(fx.emp1)).toBe(r2.photoUrl);
    expect(await prisma.storedFile.count({ where: { id: r1.id } })).toBe(1);   // riwayat tidak ditimpa
  });
  it("hanya fotonya sendiri: foto karyawan lain tidak berubah; akun tanpa data karyawan ditolak; berkas mentah tidak diterima", async () => {
    await uploadOwnPhoto(fx.emp1, await jpeg(500, 500));
    expect((await photoRow(fx.emp2.employeeId!)).photoFileId).toBeNull();
    const noEmployee = { ...fx.emp1, employeeId: null };
    const noEmp = await fail(uploadOwnPhoto(noEmployee, await jpeg(500, 500)));
    expect([noEmp?.status, noEmp?.message]).toEqual([403, expect.stringContaining("belum tertaut ke data karyawan")]);   // pesan jelas dari layanan (bukan hanya penolakan generik penyimpanan)
    expect((await fail(removeOwnPhoto(noEmployee)))?.status).toBe(403);
    expect((await fail(uploadOwnPhoto(fx.emp1, new TextEncoder().encode("bukan foto"))))?.status).toBe(422);
    expect(await getOwnPhotoUrl(noEmployee)).toBeNull();
  });
  it("berlaku untuk semua peran, termasuk HR dan Direktur (foto bukan data kepegawaian yang memerlukan persetujuan)", async () => {
    for (const [base, no] of [[fx.hr, "H-001"], [fx.superAdmin, "D-001"]] as const) {   // fixture HR/Direktur belum punya data karyawan (akun sebenarnya punya)
      const e = await makeEmployee({ employeeNo: no, fullName: base.name });
      await prisma.employee.update({ where: { id: e.id }, data: { userId: base.userId } });
      const a = { ...base, employeeId: e.id };
      const r = await uploadOwnPhoto(a, await jpeg(400, 400));
      expect(await getOwnPhotoUrl(a)).toBe(r.photoUrl);
    }
  });
  it("menghapus: kembali ke inisial, berkas lama tetap sebagai riwayat, audit hanya bila ada foto", async () => {
    const r = await uploadOwnPhoto(fx.emp1, await jpeg(400, 400));
    await removeOwnPhoto(fx.emp1);
    expect(await getOwnPhotoUrl(fx.emp1)).toBeNull();
    expect(await prisma.storedFile.count({ where: { id: r.id } })).toBe(1);
    const n = await prisma.auditLog.count({ where: { action: "employee.photo_self" } });
    await removeOwnPhoto(fx.emp1);
    expect(await prisma.auditLog.count({ where: { action: "employee.photo_self" } })).toBe(n);
  });
  it("dibatasi 20 unggahan per jam per pengguna; pengguna lain tidak terpengaruh", async () => {
    const small = await jpeg(100, 100);
    for (let i = 0; i < 20; i++) await uploadOwnPhoto(fx.emp1, small);
    const e = await fail(uploadOwnPhoto(fx.emp1, small));
    expect([e?.status, e?.code]).toEqual([429, "RATE_LIMITED"]);
    await uploadOwnPhoto(fx.emp2, small);
  }, 60_000);
});

describe("akses baca foto", () => {
  it("rekan melihat foto yang sedang dipakai; foto yang sudah diganti/dihapus tidak lagi dapat dibuka rekan, tetap dapat dibuka pengunggah dan admin", async () => {
    const old = await uploadOwnPhoto(fx.emp1, await jpeg(400, 400));
    expect((await readFileForActor(fx.emp2, old.id)).kind).toBe("EMPLOYEE_PHOTO");     // rekan biasa melihat avatar
    expect((await readFileForActor(fx.hr, old.id)).kind).toBe("EMPLOYEE_PHOTO");
    const now = await uploadOwnPhoto(fx.emp1, await jpeg(400, 400));
    expect((await readFileForActor(fx.emp2, now.id)).id).toBe(now.id);
    expect((await fail(readFileForActor(fx.emp2, old.id)))?.status).toBe(403);         // sudah diganti → tersembunyi bagi rekan
    expect((await readFileForActor(fx.emp1, old.id)).id).toBe(old.id);                  // pengunggah
    expect((await readFileForActor(fx.hr, old.id)).id).toBe(old.id);                    // admin kepegawaian
    await removeOwnPhoto(fx.emp1);
    expect((await fail(readFileForActor(fx.emp2, now.id)))?.status).toBe(403);
  });
  it("jenis berkas lain tidak ikut terbuka (foto absensi tetap hanya pemilik/peninjau)", async () => {
    const f = await prisma.storedFile.create({ data: { kind: "ATTENDANCE_PHOTO", originalName: "a.jpg", mimeType: "image/jpeg", size: 3, sha256: "x".repeat(64), data: Buffer.from("abc"), uploadedById: fx.emp1.userId } });
    expect((await fail(readFileForActor(fx.emp2, f.id)))?.status).toBe(403);
  });
});

describe("unggah oleh HR untuk karyawan lain tetap dibatasi izin", () => {
  it("HR dapat menautkan foto karyawan; Staf tidak dapat menautkan foto orang lain", async () => {
    const file = await storeFile(fx.hr, "EMPLOYEE_PHOTO", { name: "x.jpg", bytes: await normalizeAvatar(await jpeg(400, 400)) });
    await setEmployeePhoto(fx.hr, fx.emp2.employeeId!, file.id);
    expect((await photoRow(fx.emp2.employeeId!)).photoFileId).toBe(file.id);
    expect((await fail(setEmployeePhoto(fx.emp1, fx.emp2.employeeId!, file.id)))?.status).toBe(403);
  });
});

describe("obrolan memakai foto yang sama", () => {
  it("pesan membawa foto pengirim (null bila belum punya); direktori menampilkan foto", async () => {
    const room = (await getOrCreateDirect(fx.emp1, { userId: fx.emp2.userId })).id;
    const before = await sendMessage(fx.emp1, room, { body: "halo", clientMsgId: randomUUID() });
    expect(before.senderPhotoUrl).toBeNull();
    const up = await uploadOwnPhoto(fx.emp1, await jpeg(400, 400));
    const after = await sendMessage(fx.emp1, room, { body: "halo lagi", clientMsgId: randomUUID() });
    expect(after.senderPhotoUrl).toBe(up.photoUrl);
    const dir = await listDirectory(fx.emp2);
    expect(dir.find((p) => p.userId === fx.emp1.userId)?.photoUrl).toBe(up.photoUrl);
    expect(dir.find((p) => p.userId === fx.hr.userId)?.photoUrl).toBeNull();
  });
});

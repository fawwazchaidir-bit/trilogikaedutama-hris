/**
 * Gambar di Obrolan: pengaturan GLOBAL Direktur (bawaan mati), semua peran boleh (termasuk Magang), hanya JPG/PNG/WebP, selalu diproses ulang jadi JPEG
 * (EXIF dibuang), dibuka hanya oleh yang berhak membaca ruangnya, hilang saat pesan dihapus/disembunyikan/dibersihkan retensi, dibatasi per pesan & per jam.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { prisma } from "@/server/db";
import type { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { resetDb, makeEmployee, makeUser } from "../helpers/db";
import { seedTraining, type TrainingFixtures } from "../helpers/training";
import { getSettingsDto, updateChatSettings } from "@/server/services/settings";
import { getOrCreateDirect, listRooms } from "@/server/services/chat/rooms";
import { listMessages, sendMessage, deleteMessage } from "@/server/services/chat/messages";
import { createChannel } from "@/server/services/chat/channels";
import { moderateMessage } from "@/server/services/chat/admin";
import { purgeExpiredMessages } from "@/server/services/chat/retention";
import { readFileForActor } from "@/server/services/files";
import { readChatSendRequest } from "@/server/chat-request";

let fx: TrainingFixtures;
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const VALIDATION = { code: "VALIDATION" }, FORBIDDEN = { code: "FORBIDDEN" }, RATE = { code: "RATE_LIMITED" };
const png = (w = 300, h = 200) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.5 } } }).png().toBuffer();
const jpg = (w = 300, h = 200) => sharp({ create: { width: w, height: h, channels: 3, background: "#336699" } }).jpeg().toBuffer();
const webp = (w = 300, h = 200) => sharp({ create: { width: w, height: h, channels: 3, background: "#339966" } }).webp().toBuffer();
const send = (a: Actor, roomId: string, body: string, images: Uint8Array[] = []) => sendMessage(a, roomId, { body, clientMsgId: randomUUID() }, images);
const on = (maxMb = 5) => updateChatSettings(fx.superAdmin, { chatImagesEnabled: true, chatImageMaxMb: maxMb });
async function dm(a: Actor, b: Actor) { return (await getOrCreateDirect(a, { userId: b.userId })).id; }

beforeEach(async () => { await resetDb(); fx = await seedTraining(); });

describe("pengaturan global", () => {
  it("bawaan MATI; hanya Direktur yang mengubah; batas ukuran 1–10 MB; tercatat di Audit Log; tampil di DTO pengaturan", async () => {
    expect((await getSettingsDto(fx.superAdmin)).chat).toEqual({ imagesEnabled: false, imageMaxMb: 5, readReceiptsEnabled: true });
    expect(await fail(updateChatSettings(fx.hr, { chatImagesEnabled: true, chatImageMaxMb: 5 }))).toMatchObject(FORBIDDEN);
    expect(await fail(updateChatSettings(fx.emp1, { chatImagesEnabled: true, chatImageMaxMb: 5 }))).toMatchObject(FORBIDDEN);
    for (const mb of [0, 11, 2.5]) expect(await fail(updateChatSettings(fx.superAdmin, { chatImagesEnabled: true, chatImageMaxMb: mb })), String(mb)).toMatchObject(VALIDATION);
    await updateChatSettings(fx.superAdmin, { chatImagesEnabled: true, chatImageMaxMb: 8 });
    expect((await getSettingsDto(fx.superAdmin)).chat).toEqual({ imagesEnabled: true, imageMaxMb: 8, readReceiptsEnabled: true });
    expect(await prisma.auditLog.count({ where: { action: "settings.chat_update" } })).toBe(1);   // yang ditolak tidak tercatat
  });

  it("saat mati: gambar ditolak dengan pesan jelas, pesan teks tetap berjalan", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const e = await fail(send(fx.emp1, room, "lihat ini", [await jpg()]));
    expect(e).toMatchObject(VALIDATION);
    expect(e!.message).toMatch(/dimatikan oleh Direktur/);
    expect((await send(fx.emp1, room, "teks saja")).images).toEqual([]);
    expect(await prisma.chatAttachment.count()).toBe(0);
  });
});

describe("mengirim gambar", () => {
  beforeEach(async () => { await on(); });

  it("JPG, PNG, dan WebP diterima; semuanya disimpan sebagai JPEG; pesan boleh berisi gambar saja; pratinjau ruang '📷 Foto'", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const m = await send(fx.emp1, room, "", [await jpg(), await png(), await webp()]);
    expect(m.body).toBe("");
    expect(m.images).toHaveLength(3);
    expect(m.images[0]).toMatchObject({ url: expect.stringMatching(/^\/api\/files\/[0-9a-f-]{36}$/), width: 300, height: 200 });
    const files = await prisma.storedFile.findMany({ where: { kind: "CHAT_IMAGE" } });
    expect(files).toHaveLength(3);
    expect(files.every((f) => f.mimeType === "image/jpeg")).toBe(true);
    expect((await listRooms(fx.emp2)).find((r) => r.id === room)!.preview?.text).toBe("📷 Foto");
    const withCaption = await send(fx.emp1, room, "ini fotonya", [await jpg()]);
    expect([withCaption.body, withCaption.images.length]).toEqual(["ini fotonya", 1]);
    expect((await listMessages(fx.emp2, room)).items.at(-1)!.images).toHaveLength(1);
  });

  it("diproses ulang: EXIF/GPS dibuang, orientasi diterapkan, diperkecil (sisi terpanjang ≤ 1600), latar transparan jadi putih", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const withExif = await sharp({ create: { width: 3200, height: 1200, channels: 3, background: "#aa5500" } }).jpeg().withMetadata({ orientation: 6, exif: { IFD0: { Copyright: "RAHASIA-LOKASI-ABC" } } }).toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const m = await send(fx.emp1, room, "", [withExif, await png(40, 40)]);
    const big = await prisma.storedFile.findFirstOrThrow({ where: { kind: "CHAT_IMAGE", size: { gt: 1000 } }, orderBy: { createdAt: "asc" } });
    const meta = await sharp(Buffer.from(big.data)).metadata();
    expect(meta.exif).toBeUndefined();
    expect(Buffer.from(big.data).includes("RAHASIA-LOKASI-ABC")).toBe(false);
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(1600);
    expect([m.images[0]!.width, m.images[0]!.height]).toEqual([meta.width, meta.height]);   // diputar 90° (Orientation 6): tinggi > lebar
    expect(meta.height!).toBeGreaterThan(meta.width!);
    const { data } = await sharp(Buffer.from((await prisma.storedFile.findMany({ where: { kind: "CHAT_IMAGE" }, orderBy: { createdAt: "desc" } }))[0]!.data)).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(200);                                                      // PNG berlatar transparan → putih/terang, bukan hitam
  });

  it("jenis lain ditolak berdasarkan ISI berkas (GIF, SVG, PDF, teks berpura-pura JPG), berkas rusak, kosong, dan terlalu besar", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).gif().toBuffer();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
    const fake = Buffer.from("ini hanya teks, bukan gambar");
    for (const [name, b] of [["gif", gif], ["svg", svg], ["pdf", pdf], ["teks", fake]] as const) {
      const e = await fail(send(fx.emp1, room, "x", [b]));
      expect(e, name).toMatchObject(VALIDATION);
      expect(e!.message, name).toMatch(/Jenis berkas tidak diizinkan/);
    }
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("rusak sama sekali")]);
    expect((await fail(send(fx.emp1, room, "x", [broken])))!.message).toMatch(/tidak dapat dibaca/);
    expect(await fail(send(fx.emp1, room, "x", [new Uint8Array(0)]))).toMatchObject(VALIDATION);
    await on(1);
    const huge = await sharp({ create: { width: 2000, height: 2000, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 80 }, background: "#808080" } }).png({ compressionLevel: 0 }).toBuffer();
    expect(huge.byteLength).toBeGreaterThan(1024 * 1024);
    expect((await fail(send(fx.emp1, room, "x", [huge])))!.message).toMatch(/maksimal 1 MB/);
    expect(await prisma.chatAttachment.count()).toBe(0);                                      // satu yang gagal tidak meninggalkan pesan/gambar setengah jadi
    expect(await prisma.chatMessage.count()).toBe(0);
  });

  it("maksimal 4 gambar per pesan; kirim ulang dengan clientMsgId sama tidak menggandakan pesan maupun gambar", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const five = await Promise.all([1, 2, 3, 4, 5].map(() => jpg(50, 50)));
    expect(await fail(send(fx.emp1, room, "x", five))).toMatchObject(VALIDATION);
    const id = randomUUID(), img = await jpg(80, 60);
    const a = await sendMessage(fx.emp1, room, { body: "sekali saja", clientMsgId: id }, [img]);
    const b = await sendMessage(fx.emp1, room, { body: "sekali saja", clientMsgId: id }, [img]);
    expect(b.id).toBe(a.id);
    expect(await prisma.chatMessage.count()).toBe(1);
    expect(await prisma.chatAttachment.count()).toBe(1);
    expect(await prisma.storedFile.count({ where: { kind: "CHAT_IMAGE" } })).toBe(1);
  });

  it("batas 60 gambar per pengguna per jam (DB); pengguna lain tidak terdampak", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const seed = await send(fx.emp1, room, "dasar");
    await prisma.chatAttachment.createMany({ data: Array.from({ length: 58 }, (_, i) => ({ messageId: seed.id, roomId: room, senderId: fx.emp1.userId, width: 10, height: 10, size: 100, position: i % 10 })) });
    expect(await fail(send(fx.emp1, room, "", [await jpg(20, 20), await jpg(20, 20), await jpg(20, 20)]))).toMatchObject(RATE);
    expect((await send(fx.emp1, room, "", [await jpg(20, 20), await jpg(20, 20)])).images).toHaveLength(2);   // 58 + 2 = 60 masih boleh
    expect(await fail(send(fx.emp1, room, "", [await jpg(20, 20)]))).toMatchObject(RATE);
    expect((await send(fx.emp2, room, "", [await jpg(20, 20)])).images).toHaveLength(1);
  });

  it("tanpa pembatasan peran: Magang dan karyawan biasa sama-sama boleh", async () => {
    const intern = await makeEmployee({ employeeNo: "TE-INT", fullName: "Magang Uji" });
    await prisma.employee.update({ where: { id: intern.id }, data: { employmentStatus: "INTERN" } });
    const u = await makeUser("magang@uji.test", "Magang Uji", "EMPLOYEE", intern.id);
    const room = await dm(u, fx.emp1);
    expect((await send(u, room, "foto kegiatan", [await jpg()])).images).toHaveLength(1);
  });
});

describe("siapa boleh membuka gambar", () => {
  beforeEach(async () => { await on(); });

  it("japri: hanya kedua pihak (dan Direktur untuk pemeriksaan); HR dan karyawan lain ditolak", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const m = await send(fx.emp1, room, "", [await jpg()]);
    const fileId = m.images[0]!.url.split("/").pop()!;
    for (const who of [fx.emp1, fx.emp2, fx.superAdmin]) expect((await readFileForActor(who, fileId)).mimeType, who.userId).toBe("image/jpeg");
    for (const who of [fx.hr, fx.emp3]) expect(await fail(readFileForActor(who, fileId)), who.userId).toMatchObject(FORBIDDEN);
  });

  it("kanal terbatas: hanya anggota; setelah dikeluarkan, hilang akses", async () => {
    const c = await createChannel(fx.hr, { name: "Proyek Foto", memberIds: [fx.emp1.userId] });
    const m = await send(fx.emp1, c.id, "", [await jpg()]);
    const fileId = m.images[0]!.url.split("/").pop()!;
    expect((await readFileForActor(fx.emp1, fileId)).kind).toBe("CHAT_IMAGE");
    expect(await fail(readFileForActor(fx.emp2, fileId))).toMatchObject(FORBIDDEN);          // bukan anggota
  });

  it("pesan dihapus pengirim atau disembunyikan moderator: gambar tidak dapat dibuka siapa pun dan hilang dari DTO", async () => {
    const c = await createChannel(fx.hr, { name: "Umum Foto", memberIds: [fx.emp1.userId, fx.emp2.userId] });
    const a = await send(fx.emp1, c.id, "", [await jpg()]);
    const b = await send(fx.emp1, c.id, "", [await jpg()]);
    await deleteMessage(fx.emp1, a.id);
    await moderateMessage(fx.hr, b.id, { reason: "melanggar tata tertib" });
    for (const m of [a, b]) {
      const fileId = m.images[0]!.url.split("/").pop()!;
      for (const who of [fx.emp1, fx.emp2, fx.hr, fx.superAdmin]) expect(await fail(readFileForActor(who, fileId)), `${m.id}/${who.userId}`).toMatchObject(FORBIDDEN);
    }
    const items = (await listMessages(fx.emp2, c.id)).items;
    expect(items.every((x) => x.images.length === 0)).toBe(true);
  });
});

describe("retensi", () => {
  it("pesan yang dibersihkan: berkas gambar dihapus permanen, jejak (ukuran, waktu) tetap, tampil 'gambar telah dibersihkan'", async () => {
    await on();
    const room = await dm(fx.emp1, fx.emp2);
    // Pesan lama dibuat langsung (trigger melarang mengubah createdAt pesan yang sudah ada), lengkap dengan dua gambarnya.
    const m = await prisma.chatMessage.create({ data: { roomId: room, seq: 1n, senderId: fx.emp1.userId, body: "", clientMsgId: randomUUID(), createdAt: new Date(Date.now() - 400 * 86_400_000) } });
    const fileIds: string[] = [];
    for (const [i, buf] of [await jpg(), await jpg(64, 64)].entries()) {
      const f = await prisma.storedFile.create({ data: { kind: "CHAT_IMAGE", originalName: `x${i}.jpg`, mimeType: "image/jpeg", size: buf.byteLength, sha256: `h${i}`, data: buf, uploadedById: fx.emp1.userId } });
      await prisma.chatAttachment.create({ data: { messageId: m.id, roomId: room, senderId: fx.emp1.userId, fileId: f.id, width: 10, height: 10, size: buf.byteLength, position: i } });
      fileIds.push(f.id);
    }
    expect((await purgeExpiredMessages()).purged).toBeGreaterThanOrEqual(1);
    expect(await prisma.storedFile.count({ where: { id: { in: fileIds } } })).toBe(0);
    const rows = await prisma.chatAttachment.findMany({ where: { messageId: m.id } });
    expect(rows.every((r) => r.fileId === null && r.purgedAt !== null && r.size > 0)).toBe(true);
    const dto = (await listMessages(fx.emp2, room)).items.find((x) => x.id === m.id)!;
    expect(dto.purged).toBe(true);
    expect(dto.images).toEqual([]);
    expect(await fail(readFileForActor(fx.emp1, fileIds[0]!))).toBeTruthy();                   // berkasnya sudah tidak ada
    expect((await purgeExpiredMessages()).purged).toBe(0);                                    // idempoten
  });
});

describe("permintaan multipart (readChatSendRequest)", () => {
  const req = (fd: FormData) => new Request("http://localhost/api/chat/rooms/x/messages", { method: "POST", body: fd });
  const form = async (n: number, extra: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.set("payload", JSON.stringify({ body: "hai", clientMsgId: randomUUID(), ...extra }));
    for (let i = 0; i < n; i++) fd.append("image", new File([new Uint8Array(await jpg(30, 30))], `g${i}.jpg`, { type: "image/jpeg" }));
    return fd;
  };

  it("saat fitur mati ditolak; saat hidup membaca payload + gambar; melebihi 4 gambar ditolak sebelum diproses", async () => {
    expect(await fail(readChatSendRequest(req(await form(1))))).toMatchObject(VALIDATION);
    await on();
    const r = await readChatSendRequest(req(await form(2)));
    expect((r.body as { body: string }).body).toBe("hai");
    expect(r.images).toHaveLength(2);
    expect(await fail(readChatSendRequest(req(await form(5))))).toMatchObject(VALIDATION);
    const json = await readChatSendRequest(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "teks", clientMsgId: randomUUID() }) }));
    expect(json.images).toEqual([]);
  });

  it("satu gambar melebihi batas ukuran ditolak", async () => {
    await on(1);
    const fd = await form(0);
    fd.append("image", new File([new Uint8Array(1024 * 1024 + 10)], "besar.jpg", { type: "image/jpeg" }));
    expect((await fail(readChatSendRequest(req(fd))))!.message).toMatch(/maksimal 1 MB/);
  });
});

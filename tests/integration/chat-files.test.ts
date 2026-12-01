/**
 * Berkas di Obrolan: sakelar global yang sama dengan gambar (bawaan mati), jenis dari ISI berkas (PDF/Word/Excel/PowerPoint tanpa makro, CSV, TXT),
 * maks. 5 MB per berkas, 4 lampiran per pesan (gambar + berkas), dibuka hanya oleh yang berhak membaca ruangnya, ikut hilang saat pesan dihapus/dibersihkan.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { strToU8, zipSync } from "fflate";
import { prisma } from "@/server/db";
import type { AppError } from "@/server/errors";
import type { Actor } from "@/server/actor";
import { resetDb } from "../helpers/db";
import { seedTraining, type TrainingFixtures } from "../helpers/training";
import { updateChatSettings } from "@/server/services/settings";
import { getOrCreateDirect } from "@/server/services/chat/rooms";
import { deleteMessage, listMessages, sendMessage } from "@/server/services/chat/messages";
import { createChannel } from "@/server/services/chat/channels";
import { moderateMessage } from "@/server/services/chat/admin";
import { purgeExpiredMessages } from "@/server/services/chat/retention";
import { readFileForActor } from "@/server/services/files";
import { readChatSendRequest } from "@/server/chat-request";
import type { ChatUpload } from "@/lib/chat/types";

let fx: TrainingFixtures;
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const VALIDATION = { code: "VALIDATION" }, FORBIDDEN = { code: "FORBIDDEN" }, RATE = { code: "RATE_LIMITED" };

const ct = (kind: string, macro = false) => `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/x" ContentType="application/vnd.openxmlformats-officedocument.${kind}.${macro ? "macroEnabled.12" : "main+xml"}"/></Types>`;
const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
const docx = () => zip({ "[Content_Types].xml": ct("wordprocessingml"), "word/document.xml": "<w:document/>" });
const xlsx = () => zip({ "[Content_Types].xml": ct("spreadsheetml"), "xl/workbook.xml": "<workbook/>" });
const pptx = () => zip({ "[Content_Types].xml": ct("presentationml"), "ppt/presentation.xml": "<p:presentation/>" });
const docm = () => zip({ "[Content_Types].xml": ct("wordprocessingml", true), "word/document.xml": "<w:document/>", "word/vbaProject.bin": "VBA" });
const pdf = () => strToU8("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");
const txt = (s: string) => strToU8(s);
const jpg = () => sharp({ create: { width: 60, height: 40, channels: 3, background: "#336699" } }).jpeg().toBuffer();
const up = (name: string, bytes: Uint8Array): ChatUpload => ({ name, bytes });

const send = (a: Actor, roomId: string, body: string, images: Uint8Array[] = [], files: ChatUpload[] = []) => sendMessage(a, roomId, { body, clientMsgId: randomUUID() }, images, files);
const on = () => updateChatSettings(fx.superAdmin, { chatImagesEnabled: true, chatImageMaxMb: 5 });
async function dm(a: Actor, b: Actor) { return (await getOrCreateDirect(a, { userId: b.userId })).id; }
const idOf = (url: string) => url.split("/").pop()!;

beforeEach(async () => { await resetDb(); fx = await seedTraining(); });

describe("sakelar global", () => {
  it("saat mati: berkas ditolak dengan pesan jelas dan tidak ada yang tersimpan; teks tetap jalan", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const e = await fail(send(fx.emp1, room, "lihat", [], [up("a.pdf", pdf())]));
    expect(e).toMatchObject(VALIDATION);
    expect(e!.message).toMatch(/dimatikan oleh Direktur/);
    expect(await prisma.chatAttachment.count()).toBe(0);
    expect(await prisma.storedFile.count({ where: { kind: "CHAT_FILE" } })).toBe(0);
    expect((await send(fx.emp1, room, "teks saja")).files).toEqual([]);
  });
});

describe("mengirim berkas", () => {
  beforeEach(async () => { await on(); });

  it("PDF, Word, Excel, PowerPoint, CSV, TXT diterima; tersimpan sebagai CHAT_FILE dengan jenis dari isi; pesan boleh hanya berkas", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const m = await send(fx.emp1, room, "", [], [up("Laporan Q3.pdf", pdf()), up("notulen.docx", docx()), up("anggaran.xlsx", xlsx()), up("paparan.pptx", pptx())]);
    expect(m.body).toBe("");
    expect(m.files.map((f) => f.name)).toEqual(["Laporan Q3.pdf", "notulen.docx", "anggaran.xlsx", "paparan.pptx"]);
    expect(m.files[0]).toMatchObject({ mimeType: "application/pdf", size: pdf().byteLength, url: expect.stringMatching(/^\/api\/files\/[0-9a-f-]{36}$/) });
    const m2 = await send(fx.emp1, room, "data", [], [up("data.csv", txt("a,b\n1,2\n")), up("catatan.txt", txt("rapat — selesai\n"))]);
    expect(m2.files.map((f) => f.mimeType)).toEqual(["text/csv", "text/plain"]);
    expect(await prisma.storedFile.count({ where: { kind: "CHAT_FILE" } })).toBe(6);
    expect((await listMessages(fx.emp2, room)).items.at(-1)!.files).toHaveLength(2);
    expect((await listMessages(fx.emp2, room)).items.at(-1)!.images).toEqual([]);
  });

  it("jenis ditentukan dari ISI, bukan nama: exe/zip/svg/HTML/Office lama/berformat makro/biner bernama .txt ditolak; nama menyesatkan dirapikan", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0, 0, 0]);
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    const plainZip = zip({ "a.txt": "x", "b/c.txt": "y" });
    const svg = txt('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const bad: [string, string, Uint8Array][] = [
      ["exe samaran PDF", "laporan.pdf", exe], ["arsip ZIP", "berkas.zip", plainZip], ["zip samaran docx", "laporan.docx", plainZip],
      ["SVG", "gambar.svg", svg], ["SVG samaran txt dengan kontrol", "x.txt", new Uint8Array([0x3c, 0x00, 0x73])],
      ["Word lama (OLE)", "lama.doc", ole], ["docm bermakro", "makro.docx", docm()], ["tanpa ekstensi", "catatan", txt("halo")],
    ];
    for (const [label, name, bytes] of bad) {
      const e = await fail(send(fx.emp1, room, "x", [], [up(name, bytes)]));
      expect(e, label).toMatchObject(VALIDATION);
      expect(e!.message, label).toMatch(/tidak diizinkan/);
    }
    expect(await fail(send(fx.emp1, room, "x", [], [up("kosong.pdf", new Uint8Array(0))]))).toMatchObject(VALIDATION);
    expect(await prisma.chatMessage.count()).toBe(0);                         // yang ditolak tidak meninggalkan pesan / berkas setengah jadi
    expect(await prisma.storedFile.count({ where: { kind: "CHAT_FILE" } })).toBe(0);
    const ok = await send(fx.emp1, room, "x", [], [up("..\\..\\Windows\\fatura‮gpj.exe", pdf())]);
    expect(ok.files[0]!.name).toBe("faturagpj.pdf");                           // jalur folder, pembalik arah teks, dan ekstensi palsu tidak lolos
  });

  it("batas 5 MB per berkas (tepat 5 MB boleh)", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const big = (n: number) => { const b = new Uint8Array(n); b.set(pdf()); return b; };
    const e = await fail(send(fx.emp1, room, "x", [], [up("besar.pdf", big(5 * 1024 * 1024 + 1))]));
    expect(e).toMatchObject(VALIDATION);
    expect(e!.message).toMatch(/maksimal 5 MB/);
    expect((await send(fx.emp1, room, "x", [], [up("pas.pdf", big(5 * 1024 * 1024))])).files).toHaveLength(1);
  });

  it("maksimal 4 lampiran per pesan GABUNGAN gambar + berkas; batas 60 per jam juga gabungan", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const img = await jpg();
    expect(await fail(send(fx.emp1, room, "x", [img, img], [up("a.pdf", pdf()), up("b.pdf", pdf()), up("c.pdf", pdf())]))).toMatchObject(VALIDATION);
    const m = await send(fx.emp1, room, "campur", [img, img], [up("a.pdf", pdf()), up("b.csv", txt("1,2"))]);
    expect([m.images.length, m.files.length]).toEqual([2, 2]);
    const seed = await send(fx.emp2, room, "dasar");
    await prisma.chatAttachment.createMany({ data: Array.from({ length: 57 }, (_, i) => ({ messageId: seed.id, roomId: room, senderId: fx.emp1.userId, kind: "FILE" as const, fileName: "x.pdf", mimeType: "application/pdf", size: 10, position: i % 10 })) });
    expect(await fail(send(fx.emp1, room, "", [img], [up("a.pdf", pdf())]))).toMatchObject(RATE);   // 4 (tadi) + 57 + 2 > 60
  });

  it("kirim ulang dengan clientMsgId sama tidak menggandakan pesan maupun berkas", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const id = randomUUID();
    const a = await sendMessage(fx.emp1, room, { body: "sekali", clientMsgId: id }, [], [up("a.pdf", pdf())]);
    const b = await sendMessage(fx.emp1, room, { body: "sekali", clientMsgId: id }, [], [up("a.pdf", pdf())]);
    expect(b.id).toBe(a.id);
    expect(await prisma.chatAttachment.count()).toBe(1);
    expect(await prisma.storedFile.count({ where: { kind: "CHAT_FILE" } })).toBe(1);
  });
});

describe("siapa boleh mengunduh", () => {
  beforeEach(async () => { await on(); });

  it("japri: kedua pihak dan Direktur (pemeriksaan); HR dan karyawan lain ditolak; unduhan tetap bernama dan bertipe benar", async () => {
    const room = await dm(fx.emp1, fx.emp2);
    const m = await send(fx.emp1, room, "", [], [up("kontrak.pdf", pdf())]);
    const id = idOf(m.files[0]!.url);
    for (const who of [fx.emp1, fx.emp2, fx.superAdmin]) expect(await readFileForActor(who, id), who.userId).toMatchObject({ kind: "CHAT_FILE", mimeType: "application/pdf", originalName: "kontrak.pdf" });
    for (const who of [fx.hr, fx.emp3]) expect(await fail(readFileForActor(who, id)), who.userId).toMatchObject(FORBIDDEN);
  });

  it("kanal terbatas: hanya anggota; pesan dihapus / disembunyikan moderator: tak dapat dibuka siapa pun dan hilang dari DTO", async () => {
    const c = await createChannel(fx.hr, { name: "Berkas Proyek", memberIds: [fx.emp1.userId, fx.emp2.userId] });
    const a = await send(fx.emp1, c.id, "", [], [up("a.pdf", pdf())]);
    const b = await send(fx.emp1, c.id, "", [], [up("b.pdf", pdf())]);
    const keep = await send(fx.emp1, c.id, "", [], [up("c.pdf", pdf())]);
    const keepId = idOf(keep.files[0]!.url);
    expect((await readFileForActor(fx.emp2, keepId)).kind).toBe("CHAT_FILE");
    expect(await fail(readFileForActor(fx.emp3, keepId))).toMatchObject(FORBIDDEN);              // bukan anggota
    await deleteMessage(fx.emp1, a.id);
    await moderateMessage(fx.hr, b.id, { reason: "melanggar tata tertib" });
    for (const m of [a, b]) for (const who of [fx.emp1, fx.emp2, fx.hr, fx.superAdmin]) expect(await fail(readFileForActor(who, idOf(m.files[0]!.url))), `${m.id}/${who.userId}`).toMatchObject(FORBIDDEN);
    const items = (await listMessages(fx.emp2, c.id)).items;
    expect(items.filter((x) => x.files.length > 0).map((x) => x.id)).toEqual([keep.id]);
  });
});

describe("retensi", () => {
  it("pesan yang dibersihkan: berkas dihapus permanen, jejak (nama, ukuran) tetap, tampil 'berkas telah dibersihkan'", async () => {
    await on();
    const room = await dm(fx.emp1, fx.emp2);
    const m = await prisma.chatMessage.create({ data: { roomId: room, seq: 1n, senderId: fx.emp1.userId, body: "", clientMsgId: randomUUID(), createdAt: new Date(Date.now() - 400 * 86_400_000) } });
    const f = await prisma.storedFile.create({ data: { kind: "CHAT_FILE", originalName: "lama.pdf", mimeType: "application/pdf", size: 40, sha256: "h", data: Buffer.from(pdf()), uploadedById: fx.emp1.userId } });
    await prisma.chatAttachment.create({ data: { messageId: m.id, roomId: room, senderId: fx.emp1.userId, kind: "FILE", fileId: f.id, fileName: "lama.pdf", mimeType: "application/pdf", size: 40, position: 0 } });
    expect((await purgeExpiredMessages()).purged).toBeGreaterThanOrEqual(1);
    expect(await prisma.storedFile.count({ where: { id: f.id } })).toBe(0);
    const row = await prisma.chatAttachment.findFirstOrThrow({ where: { messageId: m.id } });
    expect([row.fileId, row.size, row.purgedAt !== null]).toEqual([null, 40, true]);
    const dto = (await listMessages(fx.emp2, room)).items.find((x) => x.id === m.id)!;
    expect([dto.purged, dto.files]).toEqual([true, []]);
  });
});

describe("permintaan multipart (readChatSendRequest)", () => {
  const req = (fd: FormData) => new Request("http://localhost/api/chat/rooms/x/messages", { method: "POST", body: fd });
  const form = async (files: number, images = 0) => {
    const fd = new FormData();
    fd.set("payload", JSON.stringify({ body: "hai", clientMsgId: randomUUID() }));
    for (let i = 0; i < files; i++) fd.append("file", new File([new Uint8Array(pdf())], `d${i}.pdf`, { type: "application/pdf" }));
    for (let i = 0; i < images; i++) fd.append("image", new File([new Uint8Array(await jpg())], `g${i}.jpg`, { type: "image/jpeg" }));
    return fd;
  };

  it("mati → ditolak; hidup → membaca berkas + gambar; total > 4 ditolak; berkas > 5 MB ditolak sebelum diproses", async () => {
    expect(await fail(readChatSendRequest(req(await form(1))))).toMatchObject(VALIDATION);
    await on();
    const r = await readChatSendRequest(req(await form(2, 1)));
    expect([r.files.map((f) => f.name), r.images.length]).toEqual([["d0.pdf", "d1.pdf"], 1]);
    expect(await fail(readChatSendRequest(req(await form(3, 2))))).toMatchObject(VALIDATION);
    const fd = await form(0);
    fd.append("file", new File([new Uint8Array(5 * 1024 * 1024 + 10)], "besar.pdf", { type: "application/pdf" }));
    expect((await fail(readChatSendRequest(req(fd))))!.message).toMatch(/maksimal 5 MB/);
  });
});

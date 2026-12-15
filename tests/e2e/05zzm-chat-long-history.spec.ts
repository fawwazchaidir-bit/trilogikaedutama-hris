/**
 * Riwayat obrolan PANJANG (kanal ramai dan japri) tidak boleh membuat HALAMAN ikut memanjang: elemen `sr-only` (position:absolute) pada tiap gelembung
 * dulu tidak ter-clip kotak obrolan (tanpa leluhur ber-`position`), sehingga tinggi dokumen bertambah mengikuti seluruh riwayat (ribuan px area kosong
 * yang dapat digulir). Tes lain memakai beberapa pesan saja sehingga tidak pernah melihatnya — di sini dipakai ratusan pesan.
 */
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { USERS, login } from "./helpers";

test.describe.configure({ mode: "serial" });

const DB = process.env.TEST_DATABASE_URL ?? "postgresql://hris:ci_password@localhost:5432/trilogika_hris_test?schema=public";
const LONG = "Ini pesan panjang untuk menguji tinggi kolom obrolan pada ruang yang ramai. ".repeat(6);
let dmRoomId = "";

/** Tambah `n` pesan bergantian dua pengirim langsung ke basis data uji (cara tercepat membuat riwayat panjang). */
async function seedHistory(roomId: string, a: string, b: string, n = 300) {
  const prisma = new PrismaClient({ datasourceUrl: DB });
  try {
    const room = await prisma.chatRoom.findUniqueOrThrow({ where: { id: roomId } });
    const start = Number(room.lastSeq);
    await prisma.chatMessage.createMany({ data: Array.from({ length: n }, (_, i) => ({ roomId, seq: BigInt(start + i + 1), senderId: i % 2 ? a : b, body: i % 7 === 0 ? LONG : `Pesan riwayat ke-${i + 1}`, clientMsgId: randomUUID() })) });
    await prisma.chatRoom.update({ where: { id: roomId }, data: { lastSeq: BigInt(start + n), rev: { increment: n }, lastMessageAt: new Date() } });
  } finally { await prisma.$disconnect(); }
}
const ids = async () => {
  const prisma = new PrismaClient({ datasourceUrl: DB });
  try {
    const budi = await prisma.user.findFirstOrThrow({ where: { email: USERS.budi } }), citra = await prisma.user.findFirstOrThrow({ where: { email: USERS.citra } });
    const umum = await prisma.chatRoom.findFirstOrThrow({ where: { kind: "CHANNEL", slug: "umum" } }).catch(() => prisma.chatRoom.findFirstOrThrow({ where: { kind: "CHANNEL" } }));
    return { budi: budi.id, citra: citra.id, umum: umum.id };
  } finally { await prisma.$disconnect(); }
};
const docOverflow = (p: Page) => p.evaluate(() => document.scrollingElement!.scrollHeight - innerHeight);

test("kanal ramai (300 pesan): halaman tidak memanjang mengikuti riwayat; pesan terbaru tetap terjangkau di dalam kolom", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.budi);
  await page.goto("/obrolan");
  await page.getByRole("button", { name: /Umum/ }).click();                         // membuat/menyiapkan kanal dan keanggotaan
  await expect(page.getByLabel("Tulis pesan")).toBeVisible();
  const id = await ids();
  await seedHistory(id.umum, id.budi, id.citra);
  await page.reload();
  await page.getByRole("button", { name: /Umum/ }).click();
  const log = page.getByRole("log", { name: "Pesan" });
  await expect(log.locator("article").first()).toBeVisible();
  const m = await log.evaluate((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }));
  expect(m.scroll, "prasyarat: riwayat jauh lebih tinggi dari kolom").toBeGreaterThan(m.client * 3);
  await expect.poll(() => docOverflow(page), { message: "halaman tidak ikut memanjang", timeout: 10_000 }).toBeLessThanOrEqual(0);
  await page.mouse.move(700, 80); await page.mouse.wheel(0, 4000);
  expect(await page.evaluate(() => scrollY), "halaman tidak dapat ditarik ke bawah").toBe(0);
  await log.evaluate((el) => { el.scrollTop = el.scrollHeight; });                  // gulir KOLOM sampai dasar
  await expect(log.getByText(/Pesan riwayat ke-\d+/).last()).toBeInViewport();
  expect(await docOverflow(page)).toBeLessThanOrEqual(0);
  await ctx.close();
});

test("japri ramai (300 pesan): halaman tidak memanjang", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.budi);
  await page.goto("/obrolan");
  await page.getByRole("button", { name: "Japri baru" }).click();
  await page.getByRole("dialog").getByLabel("Cari nama").fill("Citra");
  await page.getByRole("dialog").getByRole("button", { name: /Citra Dewi/ }).click();
  await expect(page.getByRole("heading", { name: "Citra Dewi" })).toBeVisible();
  dmRoomId = new URL(page.url()).searchParams.get("room")!;
  const id = await ids();
  await seedHistory(dmRoomId, id.budi, id.citra);
  await page.goto(`/obrolan?room=${dmRoomId}`);
  const log = page.getByRole("log", { name: "Pesan" });
  await expect(log.locator("article").first()).toBeVisible();
  expect((await log.evaluate((el) => el.scrollHeight - el.clientHeight)), "prasyarat: riwayat panjang").toBeGreaterThan(1500);
  await expect.poll(() => docOverflow(page), { timeout: 10_000 }).toBeLessThanOrEqual(0);
  await ctx.close();
});

test("ponsel 390px: kanal ramai tetap tanpa halaman yang dapat digulir", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page, USERS.budi);
  await page.goto(`/obrolan?room=${dmRoomId}`);
  await expect(page.getByRole("log", { name: "Pesan" }).locator("article").first()).toBeVisible();
  await expect.poll(() => docOverflow(page), { timeout: 10_000 }).toBeLessThanOrEqual(0);
  await ctx.close();
});

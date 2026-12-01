/**
 * Gambar di Obrolan, dari pengaturan Direktur sampai tampil di layar lawan bicara: bawaan MATI (tombol Gambar tidak ada), Direktur menyalakan, karyawan mengirim gambar
 * (+ keterangan), lawan bicara melihat thumbnail dan dapat memperbesarnya, orang lain tidak dapat membuka berkasnya (403), lalu dimatikan lagi.
 * Berkas (PDF dll., maks. 5 MB) memakai sakelar yang sama: dikirim, diunduh sebagai lampiran oleh lawan bicara, ditolak bagi orang lain, dan jenis palsu ditolak server.
 * Berjalan setelah 05r-obrolan dan sebelum 06-stage2.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";
import { E2E_PASSWORD, USERS, login } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
let room = "";
let imageUrl = "";
let fileUrl = "";
const log = (p: Page) => p.getByRole("log", { name: "Pesan" });

async function session(email: string): Promise<APIRequestContext> {
  const c = await pwRequest.newContext({ baseURL: base });
  expect((await c.post("/api/auth/login", { data: { email, password: E2E_PASSWORD }, headers: { origin: base } })).status(), email).toBe(200);
  return c;
}
async function as(browser: Browser, email: string) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
async function director(browser: Browser, on: boolean) {
  const d = await as(browser, USERS.pimpinan);
  await d.page.goto("/pengaturan");
  const form = d.page.getByRole("form", { name: "Form lampiran obrolan" });
  const box = form.getByRole("checkbox", { name: /Izinkan mengirim gambar dan berkas di Obrolan/ });
  if ((await box.isChecked()) !== on) await box.setChecked(on);
  await form.getByRole("button", { name: "Simpan" }).click();
  await expect(d.page.getByText("Pengaturan lampiran obrolan disimpan.")).toBeVisible();
  await d.close();
}
test.beforeAll(({ baseURL }) => { base = new URL(baseURL!).origin; });

test("bawaan mati: Budi membuka japri dengan Citra dan tidak melihat tombol Gambar", async ({ browser }) => {
  const b = await as(browser, USERS.budi);
  await b.page.goto("/obrolan");
  await b.page.getByRole("button", { name: "Japri baru" }).click();
  const dlg = b.page.getByRole("dialog");
  await dlg.getByLabel("Cari nama").fill("Citra");
  await dlg.getByRole("button", { name: /Citra Dewi/ }).click();
  await expect(b.page.getByRole("heading", { name: "Citra Dewi" })).toBeVisible();
  room = new URL(b.page.url()).searchParams.get("room")!;
  expect(room).toBeTruthy();
  await expect(b.page.getByLabel("Tulis pesan")).toBeVisible();
  await expect(b.page.getByRole("button", { name: "Lampirkan gambar" })).toHaveCount(0);
  await b.close();
});

test("Direktur menyalakan; Budi mengirim gambar dengan keterangan; Citra melihat thumbnail dan memperbesarnya", async ({ browser }) => {
  await director(browser, true);
  const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 30, g: 120, b: 200 } } }).png().toBuffer();
  const b = await as(browser, USERS.budi);
  await b.page.goto(`/obrolan?room=${room}`);
  await expect(b.page.getByRole("button", { name: "Lampirkan gambar" })).toBeVisible();
  await b.page.getByTestId("chat-image-input").setInputFiles([{ name: "lokasi.png", mimeType: "image/png", buffer: png }]);
  await expect(b.page.getByTestId("chat-image-previews").getByRole("img")).toHaveCount(1);
  await b.page.getByLabel("Tulis pesan").fill("Foto lokasi kegiatan");
  await b.page.getByRole("button", { name: "Kirim pesan" }).click();
  const mine = log(b.page).getByTestId("chat-images").getByRole("img");
  await expect(mine).toHaveCount(1);
  await expect(log(b.page).getByText("Foto lokasi kegiatan")).toBeVisible();
  expect(await mine.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  imageUrl = (await mine.getAttribute("src"))!;
  expect(imageUrl).toMatch(/^\/api\/files\//);
  await b.close();

  const c = await as(browser, USERS.citra);
  await c.page.goto(`/obrolan?room=${room}`);
  const theirs = log(c.page).getByTestId("chat-images").getByRole("img");
  await expect(theirs).toHaveCount(1);
  expect(await theirs.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await theirs.click();
  const big = c.page.getByTestId("chat-lightbox-image");
  await expect(big).toBeVisible();
  await expect(big).toHaveAttribute("src", imageUrl);
  await c.page.keyboard.press("Escape");
  await expect(big).toHaveCount(0);
  await c.close();
});

test("Budi mengirim PDF; Citra melihat kartu berkas dan mengunduhnya sebagai lampiran; jenis palsu ditolak server", async ({ browser }) => {
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
  const b = await as(browser, USERS.budi);
  await b.page.goto(`/obrolan?room=${room}`);
  await b.page.getByTestId("chat-image-input").setInputFiles([{ name: "Laporan Kegiatan.pdf", mimeType: "application/pdf", buffer: pdf }]);
  await expect(b.page.getByTestId("chat-file-chip")).toContainText("Laporan Kegiatan.pdf");
  await b.page.getByLabel("Tulis pesan").fill("Laporan terlampir");
  await b.page.getByRole("button", { name: "Kirim pesan" }).click();
  const mine = log(b.page).getByTestId("chat-files").getByRole("link", { name: "Unduh Laporan Kegiatan.pdf" });
  await expect(mine).toBeVisible();
  fileUrl = (await mine.getAttribute("href"))!;
  expect(fileUrl).toMatch(/^\/api\/files\//);
  // Jenis palsu (exe bernama .pdf) lolos pemeriksaan ekstensi di peramban tetapi ditolak server karena ISInya.
  const fake = await b.page.request.post(`/api/chat/rooms/${room}/messages`, {
    headers: { origin: base },
    multipart: { payload: JSON.stringify({ body: "x", clientMsgId: crypto.randomUUID() }), file: { name: "laporan.pdf", mimeType: "application/pdf", buffer: Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]) } },
  });
  expect(fake.status()).toBe(422);
  expect((await fake.json()).error.message).toMatch(/tidak diizinkan/);
  await b.close();

  const c = await as(browser, USERS.citra);
  await c.page.goto(`/obrolan?room=${room}`);
  const link = log(c.page).getByTestId("chat-files").getByRole("link", { name: "Unduh Laporan Kegiatan.pdf" });
  await expect(link).toBeVisible();
  expect(await link.getAttribute("href")).toBe(fileUrl);
  const [dl] = await Promise.all([c.page.waitForEvent("download"), link.click()]);
  expect(dl.suggestedFilename()).toBe("Laporan Kegiatan.pdf");
  await c.close();
});

test("berkas selalu diunduh (bukan dibuka di portal) tanpa cache; karyawan lain dan HR ditolak (403), Direktur (pemeriksa) boleh", async () => {
  const outsider = await session(USERS.ayu), hr = await session(USERS.hr), dir = await session(USERS.pimpinan), citra = await session(USERS.citra);
  const ok = await citra.get(fileUrl);
  expect(ok.status()).toBe(200);
  const h = ok.headers();
  expect(h["content-type"]).toBe("application/pdf");
  expect(h["content-disposition"]).toMatch(/^attachment;/);
  expect(h["content-disposition"]).toContain('filename="Laporan Kegiatan.pdf"');
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["cache-control"]).toBe("private, no-store");
  expect((await ok.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await outsider.get(fileUrl)).status()).toBe(403);
  expect((await hr.get(fileUrl)).status()).toBe(403);
  expect((await dir.get(fileUrl)).status()).toBe(200);
  for (const c of [outsider, hr, dir, citra]) await c.dispose();
});

test("gambar disimpan sebagai JPEG tanpa data lokasi; karyawan lain dan HR tidak dapat membukanya, Direktur (pemeriksa) dapat", async ({ browser }) => {
  const outsider = await session(USERS.ayu), hr = await session(USERS.hr), dir = await session(USERS.pimpinan), citra = await session(USERS.citra);
  const ok = await citra.get(imageUrl);
  expect(ok.status()).toBe(200);
  expect(ok.headers()["content-type"]).toBe("image/jpeg");
  expect(ok.headers()["cache-control"]).toBe("private, no-store");
  expect([...(await ok.body()).subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  expect((await outsider.get(imageUrl)).status()).toBe(403);
  expect((await hr.get(imageUrl)).status()).toBe(403);
  expect((await dir.get(imageUrl)).status()).toBe(200);
  for (const c of [outsider, hr, dir, citra]) await c.dispose();
  void browser;
});

test("Direktur mematikan lagi: tombol Gambar hilang dan server menolak unggahan gambar dan berkas (422)", async ({ browser }) => {
  await director(browser, false);
  const b = await as(browser, USERS.budi);
  await b.page.goto(`/obrolan?room=${room}`);
  await expect(b.page.getByLabel("Tulis pesan")).toBeVisible();
  await expect(b.page.getByRole("button", { name: "Lampirkan gambar" })).toHaveCount(0);
  const r = await b.page.request.post(`/api/chat/rooms/${room}/messages`, {
    headers: { origin: base },
    multipart: { payload: JSON.stringify({ body: "x", clientMsgId: crypto.randomUUID() }), image: { name: "a.png", mimeType: "image/png", buffer: await sharp({ create: { width: 20, height: 20, channels: 3, background: "#fff" } }).png().toBuffer() } },
  });
  expect(r.status()).toBe(422);
  expect((await r.json()).error.message).toMatch(/dimatikan oleh Direktur/);
  await b.close();
});

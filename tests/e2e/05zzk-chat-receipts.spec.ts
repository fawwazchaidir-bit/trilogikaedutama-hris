/**
 * Centang gaya WhatsApp pada pesan sendiri: dua centang abu-abu = terkirim, dua centang biru = dibaca — berubah LANGSUNG (tanpa muat ulang) saat lawan bicara membuka japri.
 * Kanal: biru hanya bila semua anggota lain sudah membaca (tooltip memuat jumlah). Pesan orang lain tidak bercentang. Desktop dan ponsel.
 */
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { USERS, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

const composer = (p: Page) => p.getByLabel("Tulis pesan");
const log = (p: Page) => p.getByRole("log", { name: "Pesan" });
const send = async (p: Page, text: string) => { await composer(p).fill(text); await composer(p).press("Enter"); };
const ticks = (p: Page, text: string, mine = true): Locator => log(p).locator(`article[data-mine="${mine}"]`, { hasText: text }).getByTestId("receipt");
async function as(browser: Browser, email: string, mobile = false) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
let roomId = "";

test("japri: terkirim (abu-abu) → lawan bicara membuka japri → dibaca (biru) langsung di layar pengirim; pesan orang lain tanpa centang", async ({ browser }) => {
  const b = await as(browser, USERS.budi);
  const c = await as(browser, USERS.citra);
  await menuLink(b.page, /Obrolan/).click();
  await b.page.getByRole("button", { name: "Japri baru" }).click();
  await b.page.getByRole("dialog").getByLabel("Cari nama").fill("Citra");
  await b.page.getByRole("dialog").getByRole("button", { name: /Citra Dewi/ }).click();
  await expect(b.page.getByRole("heading", { name: "Citra Dewi" })).toBeVisible();
  roomId = new URL(b.page.url()).searchParams.get("room")!;

  await send(b.page, "Centang uji satu");
  const t1 = ticks(b.page, "Centang uji satu");
  await expect(t1).toBeVisible();
  await expect(t1, "belum dibaca = terkirim").toHaveAttribute("data-state", "sent");
  await expect(t1).toHaveAccessibleName("Terkirim");

  await c.page.goto(`/obrolan?room=${roomId}`);                                    // Citra membuka japri → penanda baca maju
  await expect(log(c.page).getByText("Centang uji satu")).toBeVisible();
  await expect(ticks(c.page, "Centang uji satu", false), "pesan orang lain tidak bercentang").toHaveCount(0);
  await expect(t1, "centang berubah biru tanpa muat ulang").toHaveAttribute("data-state", "read", { timeout: 20_000 });
  await expect(t1).toHaveAccessibleName("Dibaca");

  await send(b.page, "Centang uji dua");                                           // Citra masih membuka japri → pesan baru ikut terbaca otomatis
  await expect(ticks(b.page, "Centang uji dua")).toHaveAttribute("data-state", "read", { timeout: 20_000 });
  await b.close(); await c.close();
});

test("pembaca tidak mengambil ulang halaman pesan gara-gara bel pembacaannya sendiri (hanya pengirim yang perlu)", async ({ browser }) => {
  const b = await as(browser, USERS.budi);
  const c = await as(browser, USERS.citra);
  await b.page.goto(`/obrolan?room=${roomId}`);
  await c.page.goto(`/obrolan?room=${roomId}`);
  await expect(composer(c.page)).toBeVisible();
  const refetches: string[] = [];
  c.page.on("request", (r) => { const u = r.url(); if (u.includes(`/api/chat/rooms/${roomId}/messages`) && !u.includes("afterSeq")) refetches.push(u); });
  await send(b.page, "Centang uji tanpa refetch pembaca");
  await expect(log(c.page).getByText("Centang uji tanpa refetch pembaca")).toBeVisible({ timeout: 15_000 });       // Citra menerima (delta) lalu menandai dibaca
  await expect(ticks(b.page, "Centang uji tanpa refetch pembaca")).toHaveAttribute("data-state", "read", { timeout: 20_000 });
  await c.page.waitForTimeout(5_000);                                                                              // beri waktu bel pembacaan Citra sendiri tiba
  expect(refetches, "pembaca tidak mengambil ulang halaman terbaru").toEqual([]);
  await b.close(); await c.close();
});

test("ponsel 390px: centang tampil di gelembung sendiri (tidak terpotong), biru untuk yang sudah dibaca", async ({ browser }) => {
  const b = await as(browser, USERS.budi, true);
  await b.page.goto(`/obrolan?room=${roomId}`);
  const t = ticks(b.page, "Centang uji satu");
  await expect(t).toBeVisible();
  await expect(t).toHaveAttribute("data-state", "read");
  const bubble = log(b.page).locator('article[data-mine="true"]', { hasText: "Centang uji satu" }).locator(".rounded-2xl").first();
  const tb = (await t.boundingBox())!, bb = (await bubble.boundingBox())!;
  expect(tb.x + tb.width, "centang di dalam gelembung").toBeLessThanOrEqual(bb.x + bb.width + 1);
  expect(await b.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "tidak ada geser mendatar").toBeLessThanOrEqual(0);
  await b.page.screenshot({ path: "tests/e2e/.artifacts/chat-receipts-mobile.png" });
  await b.close();
});

test("kanal Umum: pesan terkirim abu-abu (belum dibaca semua anggota lain); tooltip memuat jumlah tanpa nama", async ({ browser }) => {
  const b = await as(browser, USERS.budi);
  await menuLink(b.page, /Obrolan/).click();
  await b.page.getByRole("button", { name: /Umum/ }).click();
  await send(b.page, "Centang uji kanal Umum");
  const t = ticks(b.page, "Centang uji kanal Umum");
  await expect(t).toBeVisible();
  await expect(t).toHaveAttribute("data-state", "sent");                          // karyawan lain (mis. Ayu, Direktur) belum membuka Umum
  const label = await t.getAttribute("aria-label");
  expect(label).toMatch(/^Terkirim( · dibaca \d+ dari \d+)?$/);
  expect(label).not.toMatch(/Citra|Ayu|Rudi|Hartono|Dewi/);                       // jumlah saja, bukan nama
  await b.close();
});

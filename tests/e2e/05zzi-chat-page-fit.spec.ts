/**
 * Obrolan di desktop: kotak obrolan pas mengisi sisa layar — halaman TIDAK dapat digulir/ditarik ke bawah melewatinya (area kosong).
 * Dulu tingginya "layar − 12rem" (konstanta) sehingga meluap begitu elemen di atasnya berubah tinggi (banner akun demonstrasi, judul membungkus).
 * Akun e2e adalah akun demonstrasi (ada banner), jadi kasus terburuk ikut teruji.
 */
import { expect, test, type Page } from "@playwright/test";
import { USERS, login } from "./helpers";

const overflow = (p: Page) => p.evaluate(() => ({
  doc: document.scrollingElement!.scrollHeight - innerHeight,
  boxBottom: Math.round((document.querySelector("[data-scroll-lock]") as HTMLElement).getBoundingClientRect().bottom),
  vh: innerHeight,
}));

// Termasuk layar laptop pendek yang umum (viewport ±657px; zoom peramban 125–150% memperkecil tinggi efektif) — di sini dulu halaman masih dapat digulir (tinggi minimum kotak memaksa meluap).
for (const v of [{ w: 1360, h: 900 }, { w: 1280, h: 720 }, { w: 1920, h: 1080 }, { w: 1366, h: 657 }, { w: 1280, h: 600 }, { w: 1280, h: 560 }]) {
  test(`desktop ${v.w}x${v.h}: kanal terbuka, halaman tidak dapat digulir melewati kotak obrolan`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: v.w, height: v.h } });
    const page = await ctx.newPage();
    await login(page, USERS.budi);
    await page.goto("/obrolan");
    await page.getByRole("button", { name: /Umum/ }).click();
    await expect(page.getByLabel("Tulis pesan")).toBeVisible();
    await expect.poll(async () => (await overflow(page)).doc, { message: "halaman lebih tinggi dari layar" }).toBeLessThanOrEqual(0);
    const boxH = await page.evaluate(() => Math.round((document.querySelector("[data-scroll-lock]") as HTMLElement).getBoundingClientRect().height));
    expect(boxH, "kotak obrolan tetap cukup tinggi untuk dipakai").toBeGreaterThanOrEqual(288);
    const o = await overflow(page);
    expect(o.boxBottom, "kotak tidak melewati dasar layar").toBeLessThanOrEqual(o.vh);
    await page.mouse.wheel(0, 800);
    expect(await page.evaluate(() => scrollY), "tidak dapat ditarik ke bawah").toBe(0);
    await ctx.close();
  });
}

test("mengubah ukuran jendela: kotak menyesuaikan lagi (tinggi → rendah → tinggi) tanpa meluap", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.budi);
  await page.goto("/obrolan");
  await page.getByRole("button", { name: /Umum/ }).click();
  for (const h of [760, 1000, 820]) {
    await page.setViewportSize({ width: 1360, height: h });
    await expect.poll(async () => (await overflow(page)).doc).toBeLessThanOrEqual(0);
  }
  await ctx.close();
});

test("ponsel 390px: halaman terkunci, kotak obrolan tidak membuat halaman dapat digulir", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page, USERS.budi);
  await page.goto("/obrolan");
  await page.getByRole("button", { name: /Umum/ }).click();
  await expect(page.getByLabel("Tulis pesan")).toBeVisible();
  expect((await overflow(page)).doc).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => [getComputedStyle(document.documentElement).overscrollBehaviorY, getComputedStyle(document.body).overscrollBehaviorY]), "tanpa lenting/tarik-ke-bawah di ponsel").toEqual(["none", "none"]);
  await ctx.close();
});

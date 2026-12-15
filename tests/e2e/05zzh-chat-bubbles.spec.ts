/**
 * Tampilan pesan Obrolan gaya WhatsApp: pesan sendiri di KANAN (gelembung berwarna), pesan orang lain di KIRI (dengan foto);
 * nama pengirim hanya di kanal/utas (japri tidak perlu). Diperiksa di desktop dan ponsel (tanpa geser mendatar, gelembung tidak melebihi lebar layar).
 */
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { USERS, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

const composer = (p: Page) => p.getByLabel("Tulis pesan");
const log = (p: Page) => p.getByRole("log", { name: "Pesan" });
const send = async (p: Page, text: string) => { await composer(p).fill(text); await composer(p).press("Enter"); };
const bubble = (p: Page, mine: boolean, text: string): Locator => log(p).locator(`article[data-mine="${mine}"]`, { hasText: text }).locator(".rounded-2xl").first();
async function as(browser: Browser, email: string, mobile = false): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
async function side(p: Page, b: Locator): Promise<{ centre: number; mid: number; w: number }> {
  const lb = (await log(p).boundingBox())!, bb = (await b.boundingBox())!;
  return { centre: bb.x + bb.width / 2, mid: lb.x + lb.width / 2, w: bb.width / lb.width };
}

let roomId = "";
const MINE = "Gelembung milik saya (Budi) — uji tata letak";
const THEIRS = "Balasan Citra di sisi kiri — uji tata letak";
// Pesan pendek: gelembung sempit, tombol aksi jauh dari tepi layar — daftar menu (208px) tetap harus muat di area pesan.
const SHORT_MINE = "Ok-7";
const SHORT_THEIRS = "Sip-7";

test("japri (desktop): pesan sendiri di kanan, pesan lawan bicara di kiri tanpa nama (japri)", async ({ browser }) => {
  const b = await as(browser, USERS.budi);
  const c = await as(browser, USERS.citra);
  await menuLink(b.page, /Obrolan/).click();
  await b.page.getByRole("button", { name: "Japri baru" }).click();
  await b.page.getByRole("dialog").getByLabel("Cari nama").fill("Citra");
  await b.page.getByRole("dialog").getByRole("button", { name: /Citra Dewi/ }).click();
  await expect(b.page.getByRole("heading", { name: "Citra Dewi" })).toBeVisible();
  roomId = new URL(b.page.url()).searchParams.get("room")!;
  // Citra membuka lebih dulu: pesan Budi berikutnya pasti menjadi pesan PERTAMA kelompoknya (foto hanya tampil pada pesan pertama kelompok;
  // japri ini dipakai ulang spesifikasi lain sehingga pengirim terakhirnya bisa saja Budi dalam 5 menit terakhir).
  await c.page.goto(`/obrolan?room=${roomId}`);                 // langsung ke japri ini (daftar ruang dapat memuat beberapa "Budi Santoso")
  await send(c.page, "Pembuka dari Citra — uji tata letak");
  await expect(log(b.page).getByText("Pembuka dari Citra — uji tata letak")).toBeVisible({ timeout: 15_000 });
  await send(b.page, MINE);
  await expect(bubble(b.page, true, MINE)).toBeVisible();
  await send(c.page, THEIRS);
  await expect(bubble(b.page, false, THEIRS)).toBeVisible({ timeout: 15_000 });

  const mine = await side(b.page, bubble(b.page, true, MINE)), theirs = await side(b.page, bubble(b.page, false, THEIRS));
  expect(mine.centre, "pesan saya berada di sisi kanan").toBeGreaterThan(mine.mid);
  expect(theirs.centre, "pesan lawan bicara berada di sisi kiri").toBeLessThan(theirs.mid);
  expect(mine.w, "gelembung tidak melebar penuh").toBeLessThan(0.8);
  // Foto profil di tepi luar gelembung: pesan lawan bicara di KIRI gelembungnya, pesan sendiri di KANAN gelembungnya (simetris).
  for (const [isMine, text] of [[true, MINE], [false, THEIRS]] as const) {
    const row = log(b.page).locator(`article[data-mine="${isMine}"]`, { hasText: text });
    await expect(row.locator('[data-testid="avatar"]'), "foto tampil pada pesan pertama kelompok").toBeVisible();
    const av = (await row.locator('[data-testid="avatar"]').boundingBox())!, bb = (await bubble(b.page, isMine, text).boundingBox())!;
    if (isMine) expect(av.x, "avatar pesan sendiri berada di kanan gelembung").toBeGreaterThanOrEqual(bb.x + bb.width - 1);
    else expect(av.x + av.width, "avatar lawan bicara berada di kiri gelembung").toBeLessThanOrEqual(bb.x + 1);
  }
  // Di japri tidak ada label nama pengirim pada gelembung lawan bicara.
  await expect(bubble(b.page, false, THEIRS).locator("p.font-semibold")).toHaveCount(0);
  await send(b.page, SHORT_MINE);
  await expect(bubble(c.page, false, SHORT_MINE)).toBeVisible({ timeout: 15_000 });
  await send(c.page, SHORT_THEIRS);
  await expect(bubble(b.page, false, SHORT_THEIRS)).toBeVisible({ timeout: 15_000 });
  await c.page.reload();                                          // sisi Citra dimuat penuh (tidak bergantung pada pembaruan langsung yang waktunya bervariasi)
  await expect(c.page.getByLabel("Tulis pesan")).toBeVisible();
  // Dari sisi Citra, urutannya terbalik: THEIRS miliknya (kanan), MINE milik Budi (kiri).
  await expect(bubble(c.page, false, MINE)).toBeVisible();
  expect((await side(c.page, bubble(c.page, true, THEIRS))).centre).toBeGreaterThan((await side(c.page, bubble(c.page, true, THEIRS))).mid);
  expect((await side(c.page, bubble(c.page, false, MINE))).centre).toBeLessThan((await side(c.page, bubble(c.page, false, MINE))).mid);
  await b.close(); await c.close();
});

test("japri (ponsel 390px): tetap kanan/kiri, tanpa geser mendatar, gelembung tidak melebihi layar", async ({ browser }) => {
  const b = await as(browser, USERS.budi, true);
  await b.page.goto(`/obrolan?room=${roomId}`);
  await expect(bubble(b.page, true, MINE)).toBeVisible();
  await expect(bubble(b.page, false, THEIRS)).toBeVisible();
  const mine = await side(b.page, bubble(b.page, true, MINE)), theirs = await side(b.page, bubble(b.page, false, THEIRS));
  expect(mine.centre).toBeGreaterThan(mine.mid);
  expect(theirs.centre).toBeLessThan(theirs.mid);
  expect(await b.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "tidak ada geser mendatar halaman").toBeLessThanOrEqual(0);
  const lb = (await log(b.page).boundingBox())!, mb = (await bubble(b.page, true, MINE).boundingBox())!;
  expect(mb.x + mb.width, "gelembung di dalam area pesan").toBeLessThanOrEqual(lb.x + lb.width + 1);
  // Tombol aksi pesan terjangkau di layar sentuh (tanpa hover).
  await expect(log(b.page).locator('article[data-mine="true"]', { hasText: MINE }).getByRole("button", { name: /Aksi pesan/ })).toBeVisible();
  // Daftar aksi tidak keluar dari layar, baik untuk pesan sendiri (tombol di tepi kiri) maupun pesan lawan (tepi kanan).
  for (const [isMine, text] of [[true, MINE], [false, THEIRS], [true, SHORT_MINE], [false, SHORT_THEIRS]] as const) {
    const trigger = log(b.page).locator(`article[data-mine="${isMine}"]`, { hasText: text }).getByRole("button", { name: /Aksi pesan/ });
    await expect(trigger.locator("xpath=../.."), "tombol aksi tampak (bukan hanya ada) di layar sentuh").toHaveCSS("opacity", "1");
    await trigger.click();
    const menu = b.page.getByRole("menu");
    await expect(menu).toBeVisible();
    const mb2 = (await menu.boundingBox())!;
    expect(mb2.x, `menu ${isMine ? "pesan sendiri" : "pesan lawan"} tidak terpotong di kiri`).toBeGreaterThanOrEqual(0);
    expect(mb2.x + mb2.width, `menu ${isMine ? "pesan sendiri" : "pesan lawan"} tidak terpotong di kanan`).toBeLessThanOrEqual(390);
    const area = (await log(b.page).boundingBox())!;
    expect(mb2.x, "menu tidak terpotong di tepi kiri area pesan").toBeGreaterThanOrEqual(area.x - 1);
    expect(mb2.x + mb2.width, "menu tidak terpotong di tepi kanan area pesan").toBeLessThanOrEqual(area.x + area.width + 1);
    expect(mb2.y, `menu ${isMine ? "pesan sendiri" : "pesan lawan"} tidak terpotong di atas area pesan`).toBeGreaterThanOrEqual(area.y - 1);
    expect(mb2.y + mb2.height, "tidak terpotong di bawah area pesan").toBeLessThanOrEqual(area.y + area.height + 1);
    await expect(menu.getByRole("menuitem").first(), "semua butir menu terlihat").toBeInViewport({ ratio: 1 });
    expect(await log(b.page).evaluate((el) => el.scrollWidth - el.clientWidth), "membuka menu tidak menimbulkan geser mendatar di area pesan").toBeLessThanOrEqual(0);
    if (isMine) await b.page.screenshot({ path: "tests/e2e/.artifacts/chat-bubbles-mobile-menu.png" });
    await b.page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }
  await b.page.screenshot({ path: "tests/e2e/.artifacts/chat-bubbles-mobile.png" });
  await b.close();
});

test("kanal Umum: nama pengirim tampil pada gelembung orang lain, tidak pada gelembung sendiri", async ({ browser }) => {
  const c = await as(browser, USERS.citra);
  const b = await as(browser, USERS.budi);
  const text = "Pengumuman uji gelembung kanal Umum";
  // Budi membuka dulu: pesan Citra berikutnya menjadi pesan pertama dalam kelompoknya (nama tampil pada pesan pertama kelompok, seperti WhatsApp).
  await menuLink(b.page, /Obrolan/).click();
  await b.page.getByRole("button", { name: /Umum/ }).click();
  await send(b.page, "Pembuka uji gelembung kanal Umum");
  await expect(bubble(b.page, true, "Pembuka uji gelembung kanal Umum")).toBeVisible();

  await menuLink(c.page, /Obrolan/).click();
  await c.page.getByRole("button", { name: /Umum/ }).click();
  await send(c.page, text);
  await expect(bubble(c.page, true, text)).toBeVisible();
  await expect(bubble(c.page, true, text).locator("p.font-semibold")).toHaveCount(0);

  const theirs = bubble(b.page, false, text);
  await expect(theirs).toBeVisible({ timeout: 15_000 });
  await expect(theirs.locator("p.font-semibold")).toHaveText("Citra Dewi");
  await b.close(); await c.close();
});

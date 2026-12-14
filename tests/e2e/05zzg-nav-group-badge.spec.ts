/**
 * Lencana "menunggu" juga tampil pada JUDUL GRUP menu (Layanan Saya, Kepegawaian, Penggajian, Training & Operations), bukan hanya pada butirnya:
 * jumlah grup = jumlah lencana butir di dalamnya, tetap terlihat saat grup dilipat, dan juga ada di menu geser ponsel.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_PASSWORD, USERS, login, workdayPlus } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
let citra: APIRequestContext;
let leaveId = "";

test.beforeAll(async ({ baseURL }) => {
  base = new URL(baseURL!).origin;
  citra = await pwRequest.newContext({ baseURL: base });
  const res = await citra.post("/api/auth/login", { data: { email: USERS.citra, password: E2E_PASSWORD }, headers: { origin: base } });
  expect(res.status(), "login").toBe(200);
  const day = workdayPlus(93);
  const sub = await citra.post("/api/leaves", { data: { type: "IZIN", startDate: day, endDate: day, dayPart: "FULL", reason: "Uji lencana grup menu (E2E)" }, headers: { origin: base }, failOnStatusCode: false });
  expect(sub.status(), await sub.text()).toBe(201);
  leaveId = (await sub.json()).data.id as string;
});
test.afterAll(async () => {
  // Batalkan agar jumlah "menunggu" spesifikasi lain tidak terpengaruh.
  if (leaveId) await citra.post(`/api/leaves/${leaveId}/cancel`, { data: {}, headers: { origin: base }, failOnStatusCode: false });
  await citra.dispose();
});

const nav = (page: Page) => page.getByRole("navigation", { name: "Menu utama" });
const groupBtn = (page: Page) => nav(page).getByRole("button", { name: /^Kepegawaian/ });
/** Jumlah semua lencana butir (aria-label "N menunggu" di dalam tautan) pada grup Kepegawaian. */
async function itemSum(page: Page): Promise<number> {
  const group = nav(page).locator("#nav-group-sdm");
  const labels = await group.locator("a [aria-label$='menunggu']").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  return labels.reduce((n, l) => n + Number(l.split(" ")[0]), 0);
}

test("desktop: judul grup Kepegawaian memuat lencana = jumlah lencana butirnya, dan tetap tampak saat grup dilipat", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.hr);
  const badge = page.getByTestId("nav-group-badge-sdm");
  await expect(badge, "lencana pada judul grup").toBeVisible();
  const sum = await itemSum(page);
  expect(sum, "prasyarat: ada butir bertanda menunggu di grup").toBeGreaterThan(0);
  await expect(badge).toHaveText(sum > 99 ? "99+" : String(sum));
  await expect(groupBtn(page)).toHaveAccessibleName(new RegExp(`${sum} menunggu`));

  await groupBtn(page).click();                                        // lipat
  await expect(groupBtn(page)).toHaveAttribute("aria-expanded", "false");
  await expect(badge, "lencana grup tetap terlihat saat dilipat").toBeVisible();
  await expect(badge).toHaveText(sum > 99 ? "99+" : String(sum));
  await ctx.close();
});

test("grup yang tidak punya sumber hitungan (Penggajian) tidak menampilkan lencana", async ({ browser }) => {
  // Bukan "Layanan Saya": grup itu memuat Obrolan, yang lencananya (belum dibaca) bergantung pada spesifikasi sebelumnya.
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.hr);
  await expect(nav(page).getByRole("button", { name: /^Penggajian/ })).toBeVisible();
  await expect(page.getByTestId("nav-group-badge-gaji")).toHaveCount(0);
  await ctx.close();
});

test("ponsel: menu geser memuat lencana pada judul grup (tidak terpotong, tidak melebihi layar)", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, USERS.hr);
  await page.getByRole("button", { name: "Buka menu" }).click();
  const drawer = page.getByRole("dialog", { name: "Menu" });          // sidebar yang sama juga ada (tersembunyi) di DOM desktop
  const badge = drawer.getByTestId("nav-group-badge-sdm");
  await expect(badge).toBeVisible();
  await expect(badge).toBeInViewport({ ratio: 1 });
  const b = (await badge.boundingBox())!, g = (await drawer.getByRole("button", { name: /^Kepegawaian/ }).boundingBox())!;
  expect(b.x + b.width, "lencana di dalam tombol grup").toBeLessThanOrEqual(g.x + g.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "tidak ada geser mendatar halaman").toBeLessThanOrEqual(0);
  await page.screenshot({ path: "tests/e2e/.artifacts/nav-group-badge-mobile.png" });
  await ctx.close();
});

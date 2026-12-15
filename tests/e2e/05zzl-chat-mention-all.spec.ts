/**
 * @all di Obrolan: pengirim yang berhak (Direktur/HR/pengelola kanal) memilih "@all" dari saran saat mengetik "@"; seluruh anggota kanal diberi tanda "disebut"
 * (lencana sebutan di daftar ruang + sorotan pada pesan) dan pesan menampilkan "@all" sebagai lencana. Karyawan biasa tidak ditawari @all di kanal.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { USERS, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

const composer = (p: Page) => p.getByLabel("Tulis pesan");
const log = (p: Page) => p.getByRole("log", { name: "Pesan" });
async function as(browser: Browser, email: string, mobile = false) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
async function openUmum(p: Page) {
  await p.goto("/obrolan");
  await p.getByRole("button", { name: /Umum/ }).click();
  await expect(composer(p)).toBeVisible();
}

test("Direktur memilih @all dari saran → anggota kanal (Budi) diberi tanda disebut, pesan menampilkan @all sebagai lencana", async ({ browser }) => {
  const b = await as(browser, USERS.budi);
  const d = await as(browser, USERS.pimpinan);
  await b.page.goto("/obrolan");                                                   // Budi membuka Obrolan (menjadi anggota "Umum"), lalu berpindah ke halaman lain
  await expect(b.page.getByRole("button", { name: /Umum/ })).toBeVisible();
  await b.page.goto("/dashboard");

  await openUmum(d.page);
  await composer(d.page).fill("@al");
  const opt = d.page.getByTestId("mention-all-option");
  await expect(opt, "saran @all muncul bagi yang berhak").toBeVisible();
  await expect(opt).toContainText("Semua anggota kanal ini");
  await opt.click();
  await expect(composer(d.page)).toHaveValue("@all ");
  await composer(d.page).pressSequentially("rapat koordinasi jam 9 (uji e2e @all)");
  await composer(d.page).press("Enter");
  await expect(log(d.page).getByTestId("mention-all").last(), "tampil sebagai lencana").toHaveText("@all");
  await expect(log(d.page).getByText("rapat koordinasi jam 9 (uji e2e @all)")).toBeVisible();

  // Budi: lencana menu Obrolan + hitungan sebutan belum dibaca (amber) pada baris Umum, lalu pesan tersorot "disebut".
  await expect(menuLink(b.page, /Obrolan/).getByLabel(/menunggu/)).toBeVisible({ timeout: 20_000 });
  await menuLink(b.page, /Obrolan/).click();
  const row = b.page.getByRole("button", { name: /Umum/ });
  await expect(row.locator(".bg-amber-600"), "hitungan sebutan (amber)").toBeVisible({ timeout: 15_000 });
  await row.click();
  const msg = log(b.page).locator("article", { hasText: "uji e2e @all" });
  await expect(msg.getByTestId("mention-all"), "kedua '@all' pada pesan tampil sebagai lencana").toHaveText(["@all", "@all"]);
  await expect(msg.locator("p.ring-amber-200, p[class*='ring-amber']"), "pesan tersorot karena Budi disebut").toBeVisible();
  await d.close(); await b.close();
});

test("karyawan biasa tidak ditawari @all di kanal; @semua tetap dikenali sebagai lencana yang sama", async ({ browser }) => {
  const b = await as(browser, USERS.budi);
  await openUmum(b.page);
  await composer(b.page).fill("@al");
  await expect(b.page.getByTestId("mention-all-option")).toHaveCount(0);
  await b.close();
  const d = await as(browser, USERS.pimpinan);
  await openUmum(d.page);
  await composer(d.page).fill("Halo @semua, terima kasih");
  await composer(d.page).press("Enter");
  await expect(log(d.page).getByTestId("mention-all").last()).toHaveText("@semua");
  await d.close();
});

test("ponsel 390px: saran @all tampil penuh di dalam layar", async ({ browser }) => {
  const d = await as(browser, USERS.pimpinan, true);
  await openUmum(d.page);
  await composer(d.page).fill("@a");
  const opt = d.page.getByTestId("mention-all-option");
  await expect(opt).toBeVisible();
  const box = (await opt.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(opt).toBeInViewport({ ratio: 1 });
  await d.page.screenshot({ path: "tests/e2e/.artifacts/mention-all-mobile.png" });
  await composer(d.page).press("Escape");                                          // Esc menutup saran (termasuk @all)
  await expect(opt).toHaveCount(0);
  await d.close();
});

/**
 * Lencana "perlu tanda tangan" pada menu Persuratan (dan lonceng) tampil TANPA muat ulang: layout tidak dirender ulang saat berpindah halaman, jadi AppShell
 * menyegarkannya (GET /api/nav-badges) saat pindah halaman, saat fokus kembali, dan berkala. Juga: tab "Perlu tanda tangan" berupa gelembung angka,
 * dan judul grup "Layanan Saya" ikut menjumlahkannya. Desktop dan ponsel.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_PASSWORD, USERS, login } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
let budi: APIRequestContext;
let signerId = "";
const made: string[] = [];
const H = () => ({ origin: base });

async function submitLetter(subject: string): Promise<string> {
  const types = (await (await budi.get("/api/letters/types")).json()).data as { id: string; series: string; code: number }[];
  const t = types.find((x) => x.series === "EKS" && x.code === 3)!.id;
  const id = (await (await budi.post("/api/letters", { data: { typeId: t }, headers: H() })).json()).data.id as string;
  const body = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Isi surat uji yang lengkap." }] }] };
  const up = await budi.patch(`/api/letters/${id}`, { data: { subject, recipientLines: ["Bapak Penerima", "PT Contoh"], body, signerId }, headers: H() });
  expect(up.status(), await up.text()).toBe(200);
  expect((await budi.post(`/api/letters/${id}/submit`, { headers: H() })).status()).toBe(200);
  made.push(id);
  return id;
}

test.beforeAll(async ({ baseURL }) => {
  base = new URL(baseURL!).origin;
  budi = await pwRequest.newContext({ baseURL: base });
  expect((await budi.post("/api/auth/login", { data: { email: USERS.budi, password: E2E_PASSWORD }, headers: H() })).status()).toBe(200);
  const types = (await (await budi.get("/api/letters/types")).json()).data as { id: string; series: string; code: number }[];
  const t = types.find((x) => x.series === "EKS" && x.code === 3)!.id;
  signerId = ((await (await budi.get(`/api/letters/signers?typeId=${t}`)).json()).data as { userId: string }[])[0]!.userId;   // Direktur
});
test.afterAll(async () => {
  for (const id of made) await budi.post(`/api/letters/${id}/withdraw`, { headers: H(), failOnStatusCode: false });   // jangan meninggalkan antrean bagi spesifikasi lain
  await budi.dispose();
});

const nav = (p: Page) => p.getByRole("navigation", { name: "Menu utama" });
const letterLink = (p: Page) => nav(p).getByRole("link", { name: /^Persuratan/ });
const goto = (p: Page, name: RegExp) => nav(p).getByRole("link", { name }).click();

test("desktop: surat masuk saat Direktur membuka halaman lain → lencana Persuratan muncul saat pindah halaman (tanpa muat ulang), naik, lalu turun saat ditarik", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.pimpinan);
  await expect(letterLink(page)).toHaveAccessibleName("Persuratan");                 // belum ada yang menunggu
  await expect(page.getByTestId("nav-group-badge-saya")).toHaveCount(0);

  const first = await submitLetter("Surat uji lencana 1");                          // masuk selagi halaman terbuka
  await goto(page, /^Absensi Saya/);                                                 // pindah halaman (navigasi klien)
  await expect(letterLink(page), "lencana muncul tanpa muat ulang penuh").toHaveAccessibleName("Persuratan 1 menunggu", { timeout: 15_000 });
  await expect(page.getByTestId("nav-group-badge-saya"), "judul grup ikut menjumlahkan").toHaveText("1");

  await submitLetter("Surat uji lencana 2");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));              // tab kembali difokuskan
  await expect(letterLink(page)).toHaveAccessibleName("Persuratan 2 menunggu", { timeout: 15_000 });

  await goto(page, /^Persuratan/);                                                   // tab "Perlu tanda tangan" berupa gelembung = angka lencana
  await expect(page.getByTestId("tab-badge-review")).toHaveText("2");
  await expect(page.getByRole("link", { name: /^Perlu tanda tangan/ })).toHaveAccessibleName("Perlu tanda tangan 2 menunggu");

  await budi.post(`/api/letters/${first}/withdraw`, { headers: H() });               // ditarik → turun
  await goto(page, /^Absensi Saya/);
  await expect(letterLink(page)).toHaveAccessibleName("Persuratan 1 menunggu", { timeout: 15_000 });
  await ctx.close();
});

test("ponsel 390px: lencana Persuratan di menu geser dan pada judul grup setelah tab kembali aktif", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page, USERS.pimpinan);
  await submitLetter("Surat uji lencana ponsel");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("button", { name: "Buka menu" }).click();                      // laci menu
  const drawer = page.getByRole("dialog", { name: "Menu" });
  await expect(drawer.getByRole("link", { name: /^Persuratan/ })).toHaveAccessibleName(/^Persuratan \d+ menunggu$/, { timeout: 15_000 });
  await expect(drawer.getByTestId("nav-group-badge-saya")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "tidak ada geser mendatar").toBeLessThanOrEqual(0);
  await page.screenshot({ path: "tests/e2e/.artifacts/nav-badge-persuratan-mobile.png" });
  await ctx.close();
});

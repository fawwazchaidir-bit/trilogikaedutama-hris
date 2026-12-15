/**
 * Lencana "perlu tanda tangan" pada menu Persuratan (dan lonceng) tampil TANPA muat ulang: layout tidak dirender ulang saat berpindah halaman, jadi AppShell
 * menyegarkannya (GET /api/nav-badges) saat pindah halaman, saat fokus kembali, dan berkala. Juga: tab "Perlu tanda tangan" berupa gelembung angka,
 * dan judul grup "Layanan Saya" ikut menjumlahkannya. Desktop dan ponsel.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { E2E_PASSWORD, USERS, login } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
let budi: APIRequestContext, dirApi: APIRequestContext;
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
  dirApi = await pwRequest.newContext({ baseURL: base });
  expect((await dirApi.post("/api/auth/login", { data: { email: USERS.pimpinan, password: E2E_PASSWORD }, headers: H() })).status()).toBe(200);
  const types = (await (await budi.get("/api/letters/types")).json()).data as { id: string; series: string; code: number }[];
  const t = types.find((x) => x.series === "EKS" && x.code === 3)!.id;
  signerId = ((await (await budi.get(`/api/letters/signers?typeId=${t}`)).json()).data as { userId: string }[])[0]!.userId;   // Direktur
});
test.afterAll(async () => {
  for (const id of made) await budi.post(`/api/letters/${id}/withdraw`, { headers: H(), failOnStatusCode: false });   // jangan meninggalkan antrean bagi spesifikasi lain
  await budi.dispose(); await dirApi.dispose();
});

const nav = (p: Page) => p.getByRole("navigation", { name: "Menu utama" });
const letterLink = (p: Page) => nav(p).getByRole("link", { name: /^Persuratan/ });
const goto = (p: Page, name: RegExp) => nav(p).getByRole("link", { name }).click();

/** Angka lencana pada tautan menu (0 bila tanpa lencana). Antrean Direktur dipakai bersama spesifikasi sebelumnya, jadi semua asersi RELATIF terhadap angka awal. */
const count = async (l: Locator) => Number(((await l.innerText()).match(/\d+/) ?? ["0"])[0]);
const tabBadge = async (p: Page) => ((await p.getByTestId("tab-badge-review").count()) ? Number(await p.getByTestId("tab-badge-review").innerText()) : 0);

test("desktop: surat masuk saat Direktur membuka halaman lain → lencana Persuratan muncul saat pindah halaman (tanpa muat ulang), naik, lalu turun saat ditarik", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.pimpinan);
  const base = await count(letterLink(page));
  await goto(page, /^Persuratan/);
  await expect(page.getByRole("link", { name: /^Perlu tanda tangan/ })).toBeVisible();   // halaman sudah tampil sebelum angka dibaca
  const tab0 = await tabBadge(page);                                                 // angka awal pada tab "Perlu tanda tangan"
  await goto(page, /^Absensi Saya/);

  const first = await submitLetter("Surat uji lencana 1");                          // masuk selagi halaman terbuka
  await goto(page, /^Absensi Saya/).catch(() => undefined);
  await goto(page, /^Pengajuan Saya/);                                               // pindah halaman (navigasi klien)
  await expect.poll(() => count(letterLink(page)), { message: "lencana muncul tanpa muat ulang penuh", timeout: 15_000 }).toBe(base + 1);
  await expect(letterLink(page)).toHaveAccessibleName(`Persuratan ${base + 1} menunggu`);
  expect(Number(await page.getByTestId("nav-group-badge-saya").innerText()), "judul grup ikut menjumlahkan").toBeGreaterThanOrEqual(base + 1);

  await submitLetter("Surat uji lencana 2");
  await page.waitForTimeout(4_500);                                                  // lewati jeda penyegaran 4 dtk
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));              // tab kembali difokuskan
  await expect.poll(() => count(letterLink(page)), { timeout: 15_000 }).toBe(base + 2);

  await goto(page, /^Persuratan/);                                                   // tab "Perlu tanda tangan" berupa gelembung = angka antrean tanda tangan
  await expect(page.getByTestId("tab-badge-review")).toHaveText(String(tab0 + 2));
  await expect(page.getByRole("link", { name: /^Perlu tanda tangan/ })).toHaveAccessibleName(`Perlu tanda tangan ${tab0 + 2} menunggu`);

  await budi.post(`/api/letters/${first}/withdraw`, { headers: H() });               // ditarik → turun
  await goto(page, /^Pengajuan Saya/);
  await expect.poll(() => count(letterLink(page)), { timeout: 15_000 }).toBe(base + 1);
  await ctx.close();
});

test("router.refresh() setelah tindakan memakai angka server walau sama dengan snapshot render pertama (tidak basi)", async ({ browser }) => {
  // Dulu snapshot server dibandingkan menurut ISI: bila angka sesudah router.refresh() kebetulan sama dengan angka render pertama, hasil penyegaran yang lebih baru
  // tidak ditimpa dan lencana/lonceng basi sampai penyegaran berikutnya (45 dtk). Di sini angka awal = (lonceng 0, Persuratan N); setelah surat masuk dan ditarik
  // lalu "Tandai semua dibaca" (router.refresh), server kembali ke (0, N) — persis sama dengan render pertama.
  await dirApi.post("/api/notifications/read", { data: {}, headers: H() });         // lonceng awal = 0
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.pimpinan);
  const base = await count(letterLink(page));
  const id = await submitLetter("Surat uji lencana refresh");
  await page.getByRole("link", { name: /^Notifikasi/ }).click();                     // pindah halaman → penyegaran: Persuratan N+1, lonceng 1
  await expect.poll(() => count(letterLink(page)), { timeout: 15_000 }).toBe(base + 1);
  await expect(page.getByText(/[1-9]\d* belum dibaca/)).toBeVisible();
  await budi.post(`/api/letters/${id}/withdraw`, { headers: H() });                  // server kini (lonceng 0 setelah dibaca, Persuratan N)
  await page.getByRole("button", { name: "Tandai semua dibaca" }).click();           // router.refresh() tanpa pindah halaman
  await expect.poll(() => count(letterLink(page)), { message: "Persuratan kembali ke angka server", timeout: 10_000 }).toBe(base);
  await expect(page.getByRole("link", { name: /^Notifikasi$/ }), "lonceng tanpa angka").toBeVisible();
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

/**
 * Daftar surat Persuratan di layar yang lebih sempit dari tabelnya:
 *  1. batang geser horizontal harus terjangkau walau daftar panjang (menempel di tepi bawah layar, bukan hanya di dasar tabel) dan tersinkron dengan tabel;
 *  2. kolom Perihal membungkus (tidak melebarkan tabel tanpa batas);
 *  3. baris tab ("Surat saya", "Perlu tanda tangan", "Semua surat") dapat digeser sendiri di layar sempit tanpa melebarkan halaman.
 */
import { expect, request as pwRequest, test, type APIRequestContext } from "@playwright/test";
import { E2E_PASSWORD, USERS, login } from "./helpers";


const LONG = "Permohonan kerja sama penyelenggaraan pelatihan dan sertifikasi kompetensi tenaga pemasaran untuk seluruh cabang";
let api: APIRequestContext;

test.beforeAll(async ({ baseURL }) => {
  const base = new URL(baseURL!).origin;
  const h = { origin: base };
  api = await pwRequest.newContext({ baseURL: base });
  const res = await api.post("/api/auth/login", { data: { email: USERS.ayu, password: E2E_PASSWORD }, headers: h });
  expect(res.status(), "login").toBe(200);
  const types = (await (await api.get("/api/letters/types")).json()).data as { id: string; series: string; code: number }[];
  const typeId = types.find((t) => t.series === "EKS" && t.code === 3)!.id;
  for (let i = 1; i <= 14; i++) {
    const created = await api.post("/api/letters", { data: { typeId }, headers: h });
    expect(created.status()).toBe(201);
    const id = (await created.json()).data.id as string;
    expect((await api.patch(`/api/letters/${id}`, { data: { subject: `${LONG} (${i})` }, headers: h })).status()).toBe(200);
  }
});
test.afterAll(async () => { await api.dispose(); });

test("tabel yang lebih lebar dari layar: batang geser menempel di tepi bawah layar dan tersinkron dengan tabel", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 600 } });
  const page = await ctx.newPage();
  await login(page, USERS.ayu);
  await page.goto("/persuratan");
  const box = page.locator("table").first().locator("xpath=ancestor::div[contains(@class,'overflow-x-auto')][1]");
  await expect(box).toBeVisible();
  await expect(page.getByRole("cell", { name: /Permohonan kerja sama.*\(14\)$/ }), "baris data sudah tampil sebelum diukur").toBeVisible();
  await expect.poll(() => box.evaluate((el) => el.scrollWidth - el.clientWidth), { message: "tabel lebih lebar dari areanya" }).toBeGreaterThan(40);
  const m = await box.evaluate((el) => ({ over: el.scrollWidth - el.clientWidth, bottom: el.getBoundingClientRect().bottom, vh: innerHeight }));
  expect(m.over, "prasyarat: tabel lebih lebar dari areanya").toBeGreaterThan(40);
  expect(m.bottom, "prasyarat: dasar tabel (tempat batang geser asli) berada di luar layar").toBeGreaterThan(m.vh);

  const bar = page.getByTestId("hscroll-bar");
  await expect(bar, "batang geser tersedia di dalam layar tanpa menggulir ke dasar daftar").toBeInViewport({ ratio: 1 });
  // batang bawaan disembunyikan (tidak ada dua batang). Diperiksa lewat gaya komputasi: Chromium tanpa tampilan memakai batang overlay setebal 0, sehingga selisih tinggi tak informatif.
  expect(await box.evaluate((el) => getComputedStyle(el).scrollbarWidth), "batang geser asli disembunyikan").toBe("none");

  // batang → tabel
  await bar.evaluate((el) => { el.scrollLeft = 300; });
  await expect.poll(() => box.evaluate((el) => Math.round(el.scrollLeft))).toBeGreaterThanOrEqual(290);
  // tabel → batang (roda mendatar di atas tabel)
  await box.hover({ position: { x: 200, y: 80 } }); // di atas baris tabel (bukan tombol di atasnya)
  await page.mouse.wheel(-2000, 0);
  await expect.poll(() => bar.evaluate((el) => Math.round(el.scrollLeft))).toBe(0);
  await page.mouse.wheel(2000, 0);
  await expect.poll(() => bar.evaluate((el) => Math.round(el.scrollLeft))).toBeGreaterThan(50);

  // tetap di dalam layar setelah halaman digulir ke bawah, dan kembali ke posisi aslinya di dasar tabel
  await page.mouse.wheel(0, 4000);
  await expect(bar).toBeInViewport({ ratio: 1 });
  await ctx.close();
});

test("kolom Perihal membungkus ke baris berikutnya (lebar terbatas) alih-alih melebarkan tabel", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.ayu);
  await page.goto("/persuratan");
  const cell = page.getByRole("cell", { name: /Permohonan kerja sama.*\(1\)$/ });
  await expect(cell).toBeVisible();
  const b = (await cell.boundingBox())!;
  expect(b.width, "lebar sel Perihal terbatas").toBeLessThanOrEqual(520);
  expect(b.height, "teks panjang membungkus menjadi lebih dari satu baris").toBeGreaterThan(55);
  await ctx.close();
});

test("baris tab di layar sempit: satu baris, dapat digeser sendiri, tidak melebarkan halaman, semua tab terjangkau", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 700 } });
  const page = await ctx.newPage();
  await login(page, USERS.pimpinan);
  await page.goto("/persuratan");
  const nav = page.getByRole("navigation", { name: "Daftar surat" });
  await expect(nav).toBeVisible();
  const m = await nav.evaluate((el) => ({ ox: getComputedStyle(el).overflowX, sw: el.scrollWidth, cw: el.clientWidth, page: document.documentElement.scrollWidth, vw: innerWidth }));
  expect(m.ox).toBe("auto");
  expect(m.sw, "tab tidak membungkus: baris tab lebih lebar dari layar dan digeser sendiri").toBeGreaterThan(m.cw);
  expect(m.page, "halaman tidak ikut melebar").toBeLessThanOrEqual(m.vw);
  for (const name of ["Surat saya", /Perlu tanda tangan/, "Semua surat"]) {
    const h = (await nav.getByRole("link", { name }).boundingBox())!.height;
    expect(h, `tab ${String(name)} satu baris`).toBeLessThan(44);
  }
  const last = nav.getByRole("link", { name: "Semua surat" });
  await last.scrollIntoViewIfNeeded();
  // Toleransi 1 px: lebar tab pecahan (mis. angka pada label "Perlu tanda tangan (n)") bisa menyisakan selisih sub-piksel; `toBeInViewport({ ratio: 1 })` terlalu ketat (ratio 0,996 pada gerbang penuh).
  const lb = (await last.boundingBox())!;
  expect(lb.x, "tab terakhir tidak terpotong di kiri").toBeGreaterThanOrEqual(-1);
  expect(lb.x + lb.width, "tab terakhir tidak terpotong di kanan").toBeLessThanOrEqual(m.vw + 1);
  await last.click();
  await expect(page).toHaveURL(/scope=all/);
  await ctx.close();
});

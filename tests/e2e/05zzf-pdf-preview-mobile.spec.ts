/**
 * Penampil PDF canvas di PONSEL (pdf.js; desktop tetap iframe) — kasus yang tidak tertangkap 05zze:
 *  1. PDF PINDAIAN hitam-putih (CCITT G4; format bawaan scanner kantor) harus tergambar isinya (dekoder dimuat dari /pdfjs/wasm/), bukan halaman putih kosong;
 *  2. pratinjau kop & kaki halaman (alamat blob:) harus tergambar — CSP `connect-src 'self'` memblokir fetch() ke blob:;
 *  3. dokumen panjang tidak boleh menghabiskan memori kanvas (batas iOS Safari ±384 MB total / ±16,7 juta piksel per kanvas): render malas + kanvas dibebaskan.
 * Semua di viewport 390×844 dengan layar sentuh.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { E2E_PASSWORD, USERS, login } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } as const;
const SCAN_G4 = readFileSync(path.join(__dirname, "../fixtures/documents/scan-g4.pdf"));

async function session(email: string): Promise<APIRequestContext> {
  const c = await pwRequest.newContext({ baseURL: base });
  const res = await c.post("/api/auth/login", { data: { email, password: E2E_PASSWORD }, headers: { origin: base } });
  expect(res.status(), `login ${email}`).toBe(200);
  return c;
}
async function phone(browser: Browser, who: keyof typeof USERS): Promise<{ page: Page; close: () => Promise<void>; problems: string[] }> {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  // Peringatan/galat konsol yang menandakan aset pdf.js tidak termuat atau CSP dilanggar.
  const problems: string[] = [];
  page.on("console", (m) => { if (/wasmUrl|standardFontDataUrl|Content Security Policy|violates|JBig2 failed/i.test(m.text())) problems.push(m.text().slice(0, 200)); });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message.slice(0, 200)}`));
  await login(page, USERS[who]);
  return { page, close: () => ctx.close(), problems };
}
/** Jumlah piksel gelap (R < 110) pada kanvas satu halaman (0 bila belum tergambar). */
const darkPixels = (page: Page, index: number) => page.getByTestId("pdf-page").nth(index).evaluate((el) => {
  const cv = el instanceof HTMLCanvasElement ? el : el.querySelector("canvas");
  if (!cv || !cv.width || !cv.height) return 0;
  const px = cv.getContext("2d")!.getImageData(0, 0, cv.width, cv.height).data;
  let n = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i]! < 110) n++;
  return n;
});
/** Kanvas yang MASIH menahan memori di dalam penampil: jumlah dan total pikselnya. */
const canvasStats = (page: Page) => page.evaluate(() => {
  let count = 0, pixels = 0;
  for (const cv of document.querySelectorAll("[data-testid='pdf-canvas-preview'] canvas")) { const c = cv as HTMLCanvasElement; if (c.width > 0 && c.height > 0) { count++; pixels += c.width * c.height; } }
  return { count, pixels };
});
// Nilai tertinggi yang teramati (dicatat di laporan tes): bukti bahwa pengukuran nyata (> 0) dan seberapa dekat dengan batas.
const peak = { count: 0, pixels: 0 };
async function expectMemoryBounded(page: Page, label: string) {
  const st = await canvasStats(page);
  peak.count = Math.max(peak.count, st.count); peak.pixels = Math.max(peak.pixels, st.pixels);
  expect(st.count, `${label}: kanvas aktif ≤ 6 (ada ${st.count})`).toBeLessThanOrEqual(6);
  expect(st.pixels, `${label}: total piksel kanvas ≤ 40 juta (ada ${st.pixels})`).toBeLessThanOrEqual(40_000_000);
}

test.beforeAll(async ({ baseURL }) => { base = new URL(baseURL!).origin; });

test("PDF pindaian (CCITT G4) di Dokumen Saya tergambar isinya di ponsel; aset pdf.js tersaji; tanpa peringatan wasmUrl/font", async ({ browser }) => {
  // HR mengunggah kontrak pindaian untuk Citra (berakhir jauh ke depan agar tidak memicu pengingat/lencana pada spesifikasi lain).
  const hr = await session(USERS.hr);
  const emps = (await (await hr.get("/api/employees?q=DEMO-003")).json()).data as { items?: { id: string; employeeNo: string }[] } | { id: string; employeeNo: string }[];
  const list = Array.isArray(emps) ? emps : emps.items!;
  const citra = list.find((e) => e.employeeNo === "DEMO-003")!;
  const up = await hr.post("/api/documents", {
    headers: { origin: base },
    multipart: { file: { name: "kontrak-pindaian.pdf", mimeType: "application/pdf", buffer: SCAN_G4 }, employeeId: citra.id, kind: "CONTRACT", title: "Kontrak Kerja Pindaian (uji ponsel)", startDate: "2026-01-01", endDate: "2028-12-31" },
  });
  expect(up.status(), await up.text()).toBe(201);
  await hr.dispose();

  const { page, close, problems } = await phone(browser, "citra");
  await page.goto("/dokumen-saya");
  await page.getByRole("button", { name: /Lihat PDF Kontrak Kerja Pindaian/ }).click();
  const first = page.getByTestId("pdf-page").first();
  await expect(first).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => darkPixels(page, 0), { message: "tulisan & garis pada halaman pindaian tergambar (bukan putih kosong)", timeout: 15_000 }).toBeGreaterThan(500);
  expect(problems, "konsol tanpa peringatan wasmUrl/standardFontDataUrl/CSP").toEqual([]);

  // Aset dekoder & font standar tersaji dari /pdfjs/ pada build produksi.
  for (const p of ["/pdfjs/wasm/jbig2_nowasm_fallback.js", "/pdfjs/wasm/openjpeg_nowasm_fallback.js", "/pdfjs/standard_fonts/LiberationSans-Regular.ttf", "/pdfjs/standard_fonts/FoxitSerif.pfb"]) {
    expect((await page.request.get(p)).status(), p).toBe(200);
  }
  await close();
});

test("Pratinjau kop & kaki halaman (alamat blob:) tergambar di ponsel tanpa pelanggaran CSP", async ({ browser }) => {
  const dir = await session(USERS.pimpinan);
  await dir.patch("/api/letters/settings", { data: { place: "Sleman", idLine: "Vocational Identity Number: 0000000000", footerText: "Trilogika Edutama Training Institute", escalationDays: 2 }, headers: { origin: base } });
  await dir.dispose();

  const { page, close, problems } = await phone(browser, "pimpinan");
  await page.goto("/persuratan/pengaturan");
  const previews = page.getByTestId("pdf-canvas-preview");

  // Kartu Kop surat (tombol pertama), lalu kartu Kaki halaman (tombol terakhir): tiap pratinjau memuat >= 1 halaman dan tidak menampilkan galat.
  await page.getByRole("button", { name: "Pratinjau PDF" }).first().click();
  await expect(previews.first().getByTestId("pdf-page").first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => darkPixels(page, 0), { message: "kop surat tergambar (ada tulisan)", timeout: 15_000 }).toBeGreaterThan(200);
  await expect(previews.first().getByRole("alert")).toHaveCount(0);

  await page.getByRole("button", { name: "Pratinjau PDF" }).last().click();
  await expect(previews).toHaveCount(2);
  await expect(previews.nth(1).getByTestId("pdf-page").first()).toBeVisible({ timeout: 30_000 });
  await expect(previews.nth(1).getByRole("alert")).toHaveCount(0);
  expect(problems, "tanpa pelanggaran CSP (connect-src) / peringatan pdf.js").toEqual([]);
  await close();
});

test("Dokumen 20 halaman pada zoom 200%: memori kanvas dibatasi (render malas), halaman terakhir terbaca, ganti zoom berulang tetap aman", async ({ browser }) => {
  // PDF 20 halaman, tiap halaman bertuliskan nomornya (dibuat dengan pdf-lib).
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= 20; i++) { const pg = doc.addPage([595, 842]); pg.drawText(`HALAMAN ${i}`, { x: 60, y: 700, size: 56, font, color: rgb(0, 0, 0) }); }
  const bytes = Buffer.from(await doc.save());

  const hr = await session(USERS.hr);
  const emps = (await (await hr.get("/api/employees?q=DEMO-003")).json()).data as { items?: { id: string; employeeNo: string }[] } | { id: string; employeeNo: string }[];
  const citra = (Array.isArray(emps) ? emps : emps.items!).find((e) => e.employeeNo === "DEMO-003")!;
  const up = await hr.post("/api/documents", {
    headers: { origin: base },
    multipart: { file: { name: "kontrak-20-halaman.pdf", mimeType: "application/pdf", buffer: bytes }, employeeId: citra.id, kind: "CONTRACT", title: "Kontrak 20 Halaman (uji memori)", startDate: "2026-01-01", endDate: "2028-12-31" },
  });
  expect(up.status(), await up.text()).toBe(201);
  await hr.dispose();

  const { page, close, problems } = await phone(browser, "citra");
  await page.goto("/dokumen-saya");
  await page.getByRole("button", { name: /Lihat PDF Kontrak 20 Halaman/ }).click();
  const pages = page.getByTestId("pdf-page");
  await expect(pages.first()).toBeVisible({ timeout: 30_000 });
  await expect(pages).toHaveCount(20);
  const preview = page.getByTestId("pdf-canvas-preview");
  const scroller = preview.locator("xpath=ancestor::div[contains(@class,'overflow-y-auto')][1]");
  const rendered = () => page.locator("[data-testid='pdf-page'][data-rendered='true']").count();

  await page.getByRole("button", { name: "200%", exact: true }).click();
  await expect.poll(rendered, { timeout: 20_000 }).toBeGreaterThan(0);
  await expectMemoryBounded(page, "awal 200%");

  // Gulir sampai habis: di SETIAP langkah memori tetap dibatasi.
  for (let step = 0; step < 40; step++) {
    const done = await scroller.evaluate((el) => { const before = el.scrollTop; el.scrollTop += 700; return el.scrollTop === before; });
    await page.waitForTimeout(120);
    await expectMemoryBounded(page, `gulir langkah ${step}`);
    if (done) break;
  }
  // Halaman terakhir tergambar dan memuat tulisan.
  await expect.poll(async () => (await pages.nth(19).getAttribute("data-rendered")) ?? "", { message: "halaman 20 tergambar", timeout: 20_000 }).toBe("true");
  await expect.poll(() => darkPixels(page, 19), { timeout: 10_000 }).toBeGreaterThan(300);

  // Ganti zoom berulang (Pas → 200% → 150% → Pas): batas memori terpenuhi setelah tiap pergantian.
  for (const label of ["Pas", "200%", "150%", "Pas"]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect.poll(rendered, { timeout: 20_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await expectMemoryBounded(page, `zoom ${label}`);
  }
  test.info().annotations.push({ type: "puncak kanvas aktif", description: `${peak.count} kanvas, ${(peak.pixels / 1e6).toFixed(1)} juta piksel (batas: 6 kanvas, 40 juta)` });
  expect(peak.count, "pengukuran nyata: ada kanvas terukur").toBeGreaterThan(0);
  expect(problems, "tanpa galat/peringatan di konsol").toEqual([]);
  await close();
});

// ───────────────────────── Perbaikan minor (M1–M4) ─────────────────────────

test("M1: layar sentuh LEBAR (≥ 1024 px, mis. iPad lanskap) tidak mendapat target 44 px; layar sempit tetap", async ({ browser }) => {
  // isMobile + hasTouch menghasilkan `pointer: coarse` (emulasi CDP setEmulatedMedia tidak mendukung fitur `pointer`); lebar 1280 px = tata letak desktop (≥ lg).
  const wide = await browser.newContext({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true });
  const wp = await wide.newPage();
  await login(wp, USERS.hr);
  await wp.goto("/karyawan");
  expect(await wp.evaluate(() => matchMedia("(pointer: coarse)").matches), "prasyarat: penunjuk kasar teremulasi").toBe(true);
  const filterSelect = (p: Page) => p.locator("form[method='get'] select").first().evaluate((el) => el.getBoundingClientRect().height);
  expect(await filterSelect(wp), "tata letak desktop tetap (h-9 = 36 px)").toBeLessThan(40);
  await wide.close();

  const { page, close } = await phone(browser, "hr");
  await page.goto("/karyawan");
  expect(await filterSelect(page), "ponsel: target sentuh ≥ 44 px").toBeGreaterThanOrEqual(43);
  await close();
});

test("M2: fokus yang tertinggal di <select> tidak menyembunyikan menu bawah; kotak teks tetap menyembunyikannya", async ({ browser }) => {
  const { page, close } = await phone(browser, "citra");
  await page.goto("/pengajuan-saya");
  const nav = page.getByRole("navigation", { name: "Navigasi cepat" });
  await expect(nav).toBeVisible();
  await page.getByLabel("Jenis pengajuan").focus();
  await page.waitForTimeout(150);
  await expect(nav, "select terfokus: menu bawah tetap tampil").toBeVisible();
  await page.getByLabel(/^Alasan/).focus();
  await expect(nav, "textarea terfokus (papan ketik): menu bawah disembunyikan").toBeHidden();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(nav).toBeVisible();
  await close();
});

test("M3: gagal sekali mengunduh pdf.js (sinyal lemah) tidak merusak pratinjau — membuka ulang berhasil tanpa muat ulang halaman", async ({ browser }) => {
  const { page, close } = await phone(browser, "citra");
  await page.goto("/dokumen-saya");
  // "Sinyal lemah": semua chunk JS yang BARU diminta setelah tombol Lihat ditekan (termasuk chunk pdf.js yang dimuat malas) ditolak sampai pulih.
  const seen = new Set<string>();
  page.on("requestfinished", (r) => seen.add(r.url()));
  let weak = true; let blocked = 0;
  await page.route(/\/_next\/static\/chunks\/.*\.js/, (route) => {
    if (weak && !seen.has(route.request().url())) { blocked++; return route.abort(); }
    return route.continue();
  });
  const open = page.getByRole("button", { name: /Lihat PDF Kontrak Kerja Pindaian/ });
  await open.click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("alert"), "unduhan pdf.js gagal → pesan galat").toBeVisible({ timeout: 20_000 });
  expect(blocked, "chunk pdf.js diblokir").toBeGreaterThan(0);
  weak = false; // jaringan pulih
  await dlg.getByRole("button", { name: "Tutup" }).first().click();
  await expect(dlg).toBeHidden();
  await open.click(); // percobaan kedua (jaringan pulih)
  await expect(page.getByRole("dialog").getByTestId("pdf-page").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
  await close();
});

test("M4: semua baris tabel <Table stack> (termasuk baris judul kolom) ber-role=row", async ({ browser }) => {
  let tables = 0;
  for (const [who, paths] of [["hr", ["/karyawan", "/absensi", "/pengajuan", "/lembur", "/persuratan?scope=all"]], ["ayu", ["/slip-saya", "/profil", "/pengajuan-saya"]]] as const) {
    const { page, close } = await phone(browser, who);
    for (const path of paths) {
      await page.goto(path);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      tables += await page.locator("table[data-stack]").count();
      expect(await page.locator("table[data-stack] tr:not([role='row'])").count(), `${path}: ada <tr> tanpa role=row`).toBe(0);
    }
    await close();
  }
  expect(tables, "pemeriksaan tidak kosong: ada tabel stack yang diperiksa").toBeGreaterThanOrEqual(3);
});

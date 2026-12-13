/**
 * Penampil PDF canvas di PONSEL (pdf.js; desktop tetap iframe) — kasus yang tidak tertangkap 05zze:
 *  1. PDF PINDAIAN hitam-putih (CCITT G4; format bawaan scanner kantor) harus tergambar isinya (dekoder dimuat dari /pdfjs/wasm/), bukan halaman putih kosong;
 *  2. pratinjau kop & kaki halaman (alamat blob:) harus tergambar — CSP `connect-src 'self'` memblokir fetch() ke blob:;
 * Semua di viewport 390×844 dengan layar sentuh.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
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

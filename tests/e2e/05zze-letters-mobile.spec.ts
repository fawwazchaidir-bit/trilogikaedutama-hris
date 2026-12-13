/**
 * Persetujuan surat oleh Direktur di PONSEL.
 * Sebelumnya pratinjau PDF memakai <iframe>, yang tidak tampil di Chrome Android (kosong) dan hanya halaman pertama di iOS Safari — penandatangan tidak dapat memeriksa surat.
 * Kini ponsel/tablet menggambar SEMUA halaman ke <canvas> (pdf.js); desktop tetap memakai iframe bawaan. Keputusan (Setujui/Kembalikan/Tolak) menempel di dasar layar.
 * Dijalankan sendiri-sendiri: data disiapkan lewat API (Staf mengajukan, Direktur menyetujui di browser berukuran ponsel).
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { E2E_PASSWORD, USERS, login } from "./helpers";
import { demoLogo, demoSignature, demoStamp } from "../fixtures/documents/assets";

test.describe.configure({ mode: "serial" });

// Bila LETTER_SHOTS diisi (folder), tangkapan layar tiap langkah disimpan di sana (konvensi sama dengan 05s-letters).
const SHOTS = process.env.LETTER_SHOTS;
const shot = async (page: Page, name: string, full = false) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); } };

let base = "";
let dir: APIRequestContext;
let letterId = "";

async function session(email: string): Promise<APIRequestContext> {
  const c = await pwRequest.newContext({ baseURL: base });
  const res = await c.post("/api/auth/login", { data: { email, password: E2E_PASSWORD }, headers: { origin: base } });
  expect(res.status(), `login ${email}`).toBe(200);
  return c;
}
const upload = (c: APIRequestContext, url: string, img: { data: Buffer }) =>
  c.post(url, { headers: { origin: base }, multipart: { file: { name: "g.png", mimeType: "image/png", buffer: img.data } } });

test.beforeAll(async ({ baseURL }) => {
  base = new URL(baseURL!).origin;
  const h = { origin: base };
  dir = await session(USERS.pimpinan);
  await dir.patch("/api/letters/settings", { data: { place: "Sleman", idLine: "Vocational Identity Number: 0000000000", footerText: "Trilogika Edutama Training Institute", escalationDays: 2 }, headers: h });
  expect((await upload(dir, "/api/settings/logo", await demoLogo())).status()).toBe(201);
  expect((await upload(dir, "/api/letters/settings/stamp", await demoStamp())).status()).toBe(201);
  const me = (await (await dir.get("/api/me")).json()).data as { id?: string; userId?: string };
  expect((await upload(dir, `/api/letters/signers/${me.userId ?? me.id}/signature`, await demoSignature())).status()).toBe(201);

  // Staf menyusun dan mengajukan surat ke Direktur.
  const staff = await session(USERS.ayu);
  const types = (await (await staff.get("/api/letters/types")).json()).data as { id: string; series: string; code: number }[];
  const typeId = types.find((t) => t.series === "EKS" && t.code === 3)!.id;
  const created = await staff.post("/api/letters", { data: { typeId }, headers: h });
  expect(created.status()).toBe(201);
  letterId = (await created.json()).data.id as string;
  const signers = (await (await staff.get(`/api/letters/signers?typeId=${typeId}`)).json()).data as { userId: string }[];
  // Isi surat panjang (> 1 halaman) agar "semua halaman tampil" benar-benar teruji.
  const para = (n: number) => ({ type: "paragraph", content: [{ type: "text", text: `Paragraf ${n}. Dalam rangka pelaksanaan pelatihan berbasis kompetensi, kami memohon kesediaan Bapak untuk menjadi narasumber pada kegiatan yang akan diselenggarakan bulan depan. Atas perhatian dan kerja samanya diucapkan terima kasih.` }] });
  const body = { type: "doc", content: Array.from({ length: 22 }, (_, i) => para(i + 1)) };
  const patched = await staff.patch(`/api/letters/${letterId}`, { data: { subject: "Permohonan Narasumber Pelatihan (uji ponsel)", recipientLines: ["Bapak Contoh Narasumber", "PT Contoh Fiktif"], signerId: signers[0]!.userId, body }, headers: h });
  expect(patched.status(), await patched.text()).toBe(200);
  const submitted = await staff.post(`/api/letters/${letterId}/submit`, { headers: h });
  expect(submitted.status(), await submitted.text()).toBe(200);
  await staff.dispose();
});
test.afterAll(async () => { await dir.dispose(); });

test("Direktur di ponsel: pratinjau memuat SEMUA halaman (canvas, bukan iframe), lalu menyetujui lewat bilah keputusan dengan konfirmasi", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page, USERS.pimpinan);
  // Jalur nyata: antrean "Perlu tanda tangan" (kartu) → ketuk surat.
  await page.goto("/persuratan?scope=review");
  // Berdasarkan alamat surat ini (spesifikasi lain dapat meninggalkan surat sejenis di antrean Direktur).
  const row = page.locator(`a[href="/persuratan/${letterId}"]`);
  await expect(row).toBeVisible();
  await shot(page, "m0-antrean-direktur");
  await row.click();
  await page.waitForURL(new RegExp(`/persuratan/${letterId}$`));

  // Penandatangan membaca pratinjau lebih dulu; panel data surat di bawahnya.
  const preview = page.getByRole("region", { name: "Isi surat" });
  const data = page.getByRole("complementary", { name: "Data surat" });
  await expect(preview).toBeVisible();
  const pb = (await preview.boundingBox())!;
  const db = (await data.boundingBox())!;
  expect(pb.y, "pratinjau di atas panel data").toBeLessThan(db.y);

  // Bukan iframe; halaman digambar ke canvas dan jumlahnya sama dengan jumlah halaman PDF.
  await expect(page.locator("iframe[title='Pratinjau PDF surat']")).toHaveCount(0);
  const pages = page.getByTestId("pdf-page");
  await expect(pages.first()).toBeVisible({ timeout: 30_000 });
  const pdf = await PDFDocument.load(await (await page.request.get(`/api/letters/${letterId}/pdf`)).body());
  await expect(pages).toHaveCount(pdf.getPageCount());
  expect(pdf.getPageCount(), "surat uji lebih dari satu halaman").toBeGreaterThan(1);
  test.info().annotations.push({ type: "halaman PDF", description: String(pdf.getPageCount()) });
  await shot(page, "m1-pratinjau-atas");

  // Canvas benar-benar terisi tulisan (bukan kertas putih kosong) dan memenuhi lebar layar tanpa melebarkan halaman.
  await expect(pages.first(), "halaman pertama tergambar (render malas)").toHaveAttribute("data-rendered", "true", { timeout: 20_000 });
  const ink = await pages.first().evaluate((el) => {
    const cv = el.querySelector("canvas")!; const px = cv.getContext("2d")!.getImageData(0, 0, cv.width, cv.height).data; let dark = 0;
    for (let i = 0; i < px.length; i += 4 * 37) if (px[i]! < 110) dark++;
    return dark;
  });
  expect(ink, "tulisan surat tergambar di canvas").toBeGreaterThan(80);
  const fit = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: innerWidth, page: (document.querySelector("[data-testid='pdf-page']") as HTMLElement).getBoundingClientRect().width }));
  expect(fit.doc, "halaman tidak melebar").toBeLessThanOrEqual(fit.vw);
  expect(fit.page, "halaman mengisi lebar layar").toBeGreaterThan(fit.vw * 0.85);

  // Perbesar 200%: halaman melebar (dapat digeser ke samping di dalam area pratinjau), halaman web tidak.
  await page.getByRole("button", { name: "200%" }).click();
  await expect.poll(() => pages.first().evaluate((c) => Math.round(c.getBoundingClientRect().width))).toBeGreaterThan(fit.vw * 1.6);
  await shot(page, "m2-zoom-200");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Pas", exact: true }).click();
  await expect.poll(() => pages.first().evaluate((c) => Math.round(c.getBoundingClientRect().width))).toBeLessThan(fit.vw);

  await pages.last().scrollIntoViewIfNeeded();
  await shot(page, "m3-halaman-terakhir-bilah-keputusan");
  // Bilah keputusan menempel di dasar layar, tepat di atas menu bawah, dan terjangkau tanpa menggulir ke atas.
  const bar = page.getByTestId("decision-bar");
  await expect(bar).toBeInViewport({ ratio: 1 });
  const bb = (await bar.boundingBox())!;
  const nb = (await page.getByRole("navigation", { name: "Navigasi cepat" }).boundingBox())!;
  expect(bb.y + bb.height, "bilah keputusan di atas menu bawah").toBeLessThanOrEqual(nb.y + 1);
  for (const name of ["Setujui & terbitkan", "Kembalikan", "Tolak"]) await expect(bar.getByRole("button", { name })).toBeVisible();

  // Setujui → konfirmasi (lembar dari bawah) → terbit dengan nomor resmi.
  await bar.getByRole("button", { name: "Setujui & terbitkan" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("Terbitkan surat ini?");
  await shot(page, "m4-konfirmasi");
  await dlg.getByRole("button", { name: "Setujui & terbitkan" }).click();
  await expect(page.getByText(/^Surat terbit dengan nomor/)).toBeVisible();
  await shot(page, "m5-terbit");
  const d = (await (await dir.get(`/api/letters/${letterId}`)).json()).data as { status: string; number: string };
  expect(d.status).toBe("ISSUED");
  expect(d.number).toMatch(/^\d{3}\/TE-EKS\/003\//);
  await expect(bar).toHaveCount(0); // setelah terbit tidak ada lagi keputusan yang menunggu
  await ctx.close();
});

test("Desktop tidak berubah: pratinjau tetap iframe bawaan peramban (tanpa canvas)", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.pimpinan);
  await page.goto(`/persuratan/${letterId}`);
  await expect(page.locator("iframe[title='Pratinjau PDF surat']")).toBeVisible();
  await expect(page.getByTestId("pdf-page")).toHaveCount(0);
  await ctx.close();
});

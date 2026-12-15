/**
 * Favikon Trilogika Edutama + foto profil: penyesuai (geser/zoom) → avatar bulat di header dan di Obrolan; HR dapat mengunggah foto karyawan dengan
 * penyesuai yang sama; hapus foto → kembali ke inisial. Berjalan SEBELUM 06-stage2 (2FA pada akun HR/Direktur) — karena itu berawalan 05zv.
 */
import { expect, request as pwRequest, test, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";
import { E2E_PASSWORD, USERS, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
/** Gambar 900×450: separuh kiri merah, separuh kanan biru — memudahkan memeriksa hasil potongan. */
async function twoToneImage(): Promise<Buffer> {
  const w = 900, h = 450;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; if (x < w / 2) { raw[i] = 220; raw[i + 1] = 30; raw[i + 2] = 30; } else { raw[i] = 30; raw[i + 1] = 30; raw[i + 2] = 220; } }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}
async function as(browser: Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
const headerAvatar = (p: Page) => p.getByRole("button", { name: "Menu pengguna" }).getByTestId("avatar");
const log = (p: Page) => p.getByRole("log", { name: "Pesan" });

/** Hapus foto Budi (spesifikasi lain, mis. 03b, dapat meninggalkan foto): spesifikasi ini mengandaikan awal tanpa foto dan tidak meninggalkan sisa. */
async function clearBudiPhoto() {
  const c = await pwRequest.newContext({ baseURL: base });
  const res = await c.post("/api/auth/login", { data: { email: USERS.budi, password: E2E_PASSWORD }, headers: { origin: base } });
  if (res.ok()) await c.delete("/api/me/photo", { headers: { origin: base } });
  await c.dispose();
}
test.beforeAll(async ({ baseURL }) => { base = new URL(baseURL!).origin; await clearBudiPhoto(); });
test.afterAll(clearBudiPhoto);

test("favikon: tersedia tanpa login (ico + png + apple) dan terpasang di halaman masuk", async ({ request, page }) => {
  for (const [path, type] of [["/favicon.ico", /image\/(x-icon|vnd\.microsoft\.icon)/], ["/icon.png", /image\/png/], ["/apple-icon.png", /image\/png/]] as const) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expect(res.headers()["content-type"], path).toMatch(type);
    expect((await res.body()).byteLength, path).toBeGreaterThan(500);
  }
  const png = await sharp(await (await request.get("/icon.png")).body()).metadata();
  expect([png.width, png.height, png.hasAlpha]).toEqual([256, 256, true]);   // persegi, sudut transparan (lingkaran logo)
  await page.goto("/login");
  const hrefs = await page.locator('head link[rel="icon"], head link[rel="shortcut icon"]').evaluateAll((els) => els.map((e) => (e as HTMLLinkElement).getAttribute("href")));
  expect(hrefs.length).toBeGreaterThanOrEqual(1);
  expect(hrefs.some((h) => /icon/.test(h ?? ""))).toBe(true);
  await expect(page.locator('head link[rel="apple-touch-icon"]')).toHaveCount(1);
});

test("Staf mengunggah foto lewat penyesuai: avatar header berganti dari inisial ke foto bulat; hasil persegi 512 dan terpotong dari tengah", async ({ browser }) => {
  const { page, close } = await as(browser, USERS.budi);
  await page.goto("/profil");
  await expect(headerAvatar(page)).toHaveAttribute("data-has-photo", "false");
  await page.getByTestId("photo-open").click();
  await expect(page.getByRole("heading", { name: "Atur foto profil" })).toBeVisible();
  await expect(page.getByTestId("photo-save")).toBeDisabled();
  await page.getByTestId("photo-file").setInputFiles({ name: "budi.png", mimeType: "image/png", buffer: await twoToneImage() });
  await expect(page.getByTestId("photo-viewport")).toBeVisible();
  await expect(page.getByTestId("photo-save")).toBeEnabled();
  await page.getByTestId("photo-save").click();
  await expect(page.getByText("Foto profil diperbarui.")).toBeVisible();
  await expect(headerAvatar(page)).toHaveAttribute("data-has-photo", "true");
  const img = headerAvatar(page).locator("img");
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0))).toBeGreaterThan(0);

  const src = (await img.getAttribute("src"))!;
  const res = await page.request.get(src);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/jpeg");
  const out = sharp(await res.body());
  const m = await out.metadata();
  expect([m.width, m.height]).toEqual([512, 512]);
  const { data, info } = await out.raw().toBuffer({ resolveWithObject: true });
  const px = (x: number, y: number) => { const i = (y * info.width + x) * info.channels; return [data[i]!, data[i + 1]!, data[i + 2]!]; };
  expect(px(40, 256)[0]).toBeGreaterThan(150);        // kiri: merah
  expect(px(40, 256)[2]).toBeLessThan(100);
  expect(px(470, 256)[2]).toBeGreaterThan(150);       // kanan: biru
  expect(px(470, 256)[0]).toBeLessThan(100);
  await close();
});

test("penyesuai: memperbesar dan menggeser mengubah posisi gambar, dibatasi agar lingkaran selalu terisi; foto bukan gambar/terlalu kecil ditolak dengan pesan jelas", async ({ browser }) => {
  const { page, close } = await as(browser, USERS.budi);
  await page.goto("/profil");
  await page.getByTestId("photo-open").click();
  await page.getByTestId("photo-file").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from("ini bukan gambar") });
  await expect(page.getByText("Foto tidak dapat dibaca. Coba foto lain.")).toBeVisible();
  const tiny = await sharp({ create: { width: 30, height: 30, channels: 3, background: "#888" } }).png().toBuffer();
  await page.getByTestId("photo-file").setInputFiles({ name: "kecil.png", mimeType: "image/png", buffer: tiny });
  await expect(page.getByText(/terlalu kecil/)).toBeVisible();
  await expect(page.getByTestId("photo-save")).toBeDisabled();

  await page.getByTestId("photo-file").setInputFiles({ name: "budi.png", mimeType: "image/png", buffer: await twoToneImage() });
  const image = page.getByTestId("photo-image");
  const style = async () => image.evaluate((el: HTMLElement) => ({ left: parseFloat(el.style.left), top: parseFloat(el.style.top), width: parseFloat(el.style.width) }));
  const s0 = await style();
  expect(s0.width).toBeCloseTo(512, 0);                         // 900×450 pada zoom 1: sisi pendek memenuhi 256 px → lebar 512
  await page.getByTestId("photo-zoom").fill("2");
  const s1 = await style();
  expect(s1.width).toBeCloseTo(1024, 0);
  const vp = (await page.getByTestId("photo-viewport").boundingBox())!;
  await page.mouse.move(vp.x + 128, vp.y + 128);
  await page.mouse.down();
  await page.mouse.move(vp.x + 128 + 70, vp.y + 128 + 40, { steps: 6 });
  await page.mouse.up();
  const s2 = await style();
  expect(s2.left).toBeGreaterThan(s1.left + 50);               // bergeser ke kanan
  expect(s2.top).toBeGreaterThan(s1.top + 25);                 // dan ke bawah (zoom 2 memberi ruang vertikal)
  await page.mouse.move(vp.x + 128, vp.y + 128);
  await page.mouse.down();
  await page.mouse.move(vp.x + 128 + 900, vp.y + 128, { steps: 4 });   // seret jauh melewati batas
  await page.mouse.up();
  const s3 = await style();
  expect(s3.left).toBeLessThanOrEqual(0.5);                    // tepi kiri gambar tidak pernah melewati tepi kiri viewport (tidak ada ruang kosong)
  await page.getByRole("button", { name: "Atur ulang" }).click();
  expect((await style()).left).toBeCloseTo(s0.left, 0);
  await page.keyboard.press("Escape");
  await close();
});

test("Obrolan memakai foto yang sama: pengirim tampil dengan foto bulat bagi dirinya dan rekan; hapus foto → kembali ke inisial", async ({ browser }) => {
  const budi = await as(browser, USERS.budi);
  await budi.page.goto("/profil");
  await budi.page.getByTestId("photo-open").click();
  await budi.page.getByTestId("photo-file").setInputFiles({ name: "budi.png", mimeType: "image/png", buffer: await twoToneImage() });
  await budi.page.getByTestId("photo-save").click();
  await expect(headerAvatar(budi.page)).toHaveAttribute("data-has-photo", "true");

  await menuLink(budi.page, /Obrolan/).click();
  await budi.page.getByRole("button", { name: /Umum/ }).click();
  const composer = budi.page.getByLabel("Tulis pesan");
  await composer.fill("Halo semuanya, ini foto baru saya");
  await composer.press("Enter");
  await expect(log(budi.page).getByText("Halo semuanya, ini foto baru saya")).toBeVisible();
  await expect(log(budi.page).locator('[data-testid="avatar"][data-has-photo="true"]').first()).toBeVisible();

  const citra = await as(browser, USERS.citra);
  await menuLink(citra.page, /Obrolan/).click();
  await citra.page.getByRole("button", { name: /Umum/ }).click();
  await expect(log(citra.page).getByText("Halo semuanya, ini foto baru saya")).toBeVisible();
  await expect(log(citra.page).locator('[data-testid="avatar"][data-has-photo="true"]').first()).toBeVisible();   // rekan melihat foto Budi
  await citra.close();

  await budi.page.goto("/profil");
  budi.page.once("dialog", (d) => void d.accept());
  await budi.page.getByTestId("photo-remove").click();
  await expect(headerAvatar(budi.page)).toHaveAttribute("data-has-photo", "false");
  await expect(budi.page.getByTestId("photo-remove")).toHaveCount(0);
  await budi.close();
});

test("HR mengunggah foto karyawan dengan penyesuai yang sama; avatar tampil di detail karyawan dan di header karyawan itu", async ({ browser }) => {
  const hr = await as(browser, USERS.hr);
  const opts = (await (await hr.page.request.get("/api/employees/options")).json()).data as { id: string; fullName: string }[];
  const budiId = opts.find((o) => o.fullName.startsWith("Budi"))!.id;
  await hr.page.goto(`/karyawan/${budiId}`);
  await hr.page.getByTestId("employee-photo-open").click();
  await expect(hr.page.getByRole("heading", { name: "Atur foto profil" })).toBeVisible();
  await hr.page.getByTestId("photo-file").setInputFiles({ name: "budi.png", mimeType: "image/png", buffer: await twoToneImage() });
  await hr.page.getByTestId("photo-zoom").fill("1.5");
  await hr.page.getByTestId("photo-save").click();
  await expect(hr.page.getByText("Foto profil diperbarui.")).toBeVisible();
  await expect(hr.page.getByRole("main").getByTestId("avatar").first()).toHaveAttribute("data-has-photo", "true");   // avatar di kartu detail (bukan avatar header HR sendiri)
  await hr.close();

  const budi = await as(browser, USERS.budi);
  await expect(headerAvatar(budi.page)).toHaveAttribute("data-has-photo", "true");   // foto yang diunggah HR langsung jadi avatar Budi
  await budi.close();
});

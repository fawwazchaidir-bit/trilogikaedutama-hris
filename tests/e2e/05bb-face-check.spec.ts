/**
 * Pemeriksaan WAJAH pada foto absensi, dari layar karyawan sampai antrean Tinjauan. Foto lewat input berkas (deterministik; kamera palsu Chromium tidak berisi wajah).
 * Foto wajah uji = astronaut NASA (domain publik). Berjalan setelah 05b-photo (yang mengembalikan foto ke MATI) dan sebelum 06-stage2.
 * Karyawan penguji = Admin HR (Maya Anggraini): Ayu, Budi, dan Citra sudah check-in/out di spesifikasi sebelumnya (02, 05, 05b) sehingga panel absensi hari ini terkunci,
 * sedangkan akun HR belum pernah absen. Tinjauan Lokasi akun HR diputuskan Direktur, jadi pemeriksanya Direktur (bukan HR).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";
import { USERS, login } from "./helpers";

test.describe.configure({ mode: "serial" });

const SURABAYA = { latitude: -7.2575, longitude: 112.7521, accuracy: 15 };
const FACE = readFileSync(path.resolve(__dirname, "../fixtures/photos/wajah-astronaut.jpg"));
const EMP = USERS.hr, EMP_NAME = "Maya Anggraini";
const panelOf = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: "Absensi hari ini" }) });
let noFace: Buffer;

async function employee(browser: Browser) {
  const ctx = await browser.newContext({ geolocation: SURABAYA, permissions: ["geolocation", "camera"] });
  return { ctx, page: await ctx.newPage() };
}
async function setPolicy(browser: Browser, photo: "OFF" | "REQUIRED", face: "OFF" | "FLAG" | "BLOCK") {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await login(p, USERS.pimpinan);
  await p.goto("/pengaturan");
  const form = p.getByRole("form", { name: "Form kebijakan" });
  await form.locator('select:has(option[value="OPTIONAL"])').selectOption(photo);
  if (photo !== "OFF") await form.getByLabel("Pemeriksaan wajah pada foto").selectOption(face);
  await form.getByRole("button", { name: "Simpan & konfirmasi" }).click();
  await expect(p.getByText("Kebijakan disimpan dan dikonfirmasi.")).toBeVisible();
  await ctx.close();
}
async function openAttendance(page: Page) {
  await login(page, EMP);
  await page.goto("/absensi-saya");
  await expect(page.getByRole("heading", { name: "Absensi hari ini" })).toBeVisible();
}
/** Pilih foto lewat "Pakai kamera ponsel" (input berkas). Bila sudah ada pratinjau, ulangi dulu (tutup kamera yang terbuka). */
async function pick(page: Page, buf: Buffer) {
  const panel = panelOf(page);
  const retake = panel.getByRole("button", { name: "Ulangi foto" });
  if (await retake.isVisible().catch(() => false)) {
    await retake.click();
    await panel.getByRole("button", { name: "Tutup" }).click();
  }
  await panel.getByLabel("Ambil foto dengan aplikasi kamera ponsel").setInputFiles({ name: "foto.jpg", mimeType: "image/jpeg", buffer: buf });
  await expect(panel.getByTestId("photo-preview")).toBeVisible();
}

test.beforeAll(async () => {
  noFace = await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 110, g: 150, b: 105 } } }).jpeg().toBuffer();
});

test("mode Tolak: Direktur menyalakan; foto tanpa wajah tidak dapat dikirim, foto berwajah lolos dan check-in tercatat", async ({ browser }) => {
  await setPolicy(browser, "REQUIRED", "BLOCK");
  const { ctx, page } = await employee(browser);
  await openAttendance(page);
  const panel = panelOf(page);

  await pick(page, noFace);
  await expect(panel.getByTestId("face-status")).toContainText("Wajah tidak terdeteksi");
  await expect(panel.getByTestId("face-status")).toContainText("tidak dapat dikirim");
  await expect(panel.getByRole("button", { name: "Check-in" })).toBeDisabled();
  await expect(panel.getByLabel("Alasan wajah tidak terlihat")).toHaveCount(0);   // mode Tolak: tidak ada jalan "kirim dengan alasan"

  await pick(page, FACE);
  await expect(panel.getByTestId("face-status")).toContainText("Wajah terdeteksi");
  await expect(panel.getByRole("button", { name: "Check-in" })).toBeEnabled();
  await panel.getByRole("button", { name: "Check-in" }).click();
  await expect(page.getByText(/Check-in tercatat pukul/)).toBeVisible();
  await ctx.close();
});

test("server tetap menolak (API langsung) foto tanpa wajah pada mode Tolak: 422, tidak tercatat", async ({ browser }) => {
  const { ctx, page } = await employee(browser);
  await openAttendance(page);
  const headers = { origin: new URL(page.url()).origin };
  const r = await page.request.post("/api/attendance/check-out", {
    headers, multipart: { payload: JSON.stringify({ location: { lat: -7.2575, lng: 112.7521, accuracy: 15, timestamp: Date.now() - 500, clientNow: Date.now() } }), photo: { name: "a.jpg", mimeType: "image/jpeg", buffer: noFace } },
  });
  expect(r.status()).toBe(422);
  expect((await r.json()).error.message).toMatch(/Wajah tidak terdeteksi/);
  await ctx.close();
});

test("mode Tandai: foto tanpa wajah dapat dikirim dengan alasan; Direktur melihatnya di Tinjauan Lokasi lengkap dengan catatan karyawan", async ({ browser }) => {
  await setPolicy(browser, "REQUIRED", "FLAG");
  const { ctx, page } = await employee(browser);
  await openAttendance(page);
  const panel = panelOf(page);
  await pick(page, noFace);
  await expect(panel.getByTestId("face-status")).toContainText("akan ditandai");
  await panel.getByLabel("Alasan wajah tidak terlihat").fill("Dinas luar: memotret lokasi kegiatan");
  await expect(panel.getByRole("button", { name: "Check-out" })).toBeEnabled();
  await panel.getByRole("button", { name: "Check-out" }).click();
  await expect(page.getByText(/Check-out tercatat pukul/)).toBeVisible();
  await ctx.close();

  const dirCtx = await browser.newContext();
  const hr = await dirCtx.newPage();
  await login(hr, USERS.pimpinan);
  await hr.goto("/lokasi");
  const row = hr.getByRole("row", { name: new RegExp(EMP_NAME) }).filter({ hasText: "Wajah tidak terdeteksi pada foto absensi" });
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("employee-note")).toContainText("Dinas luar: memotret lokasi kegiatan");
  await expect(row.getByRole("link", { name: "Lihat foto absensi" })).toBeVisible();
  await dirCtx.close();
});

test("mengembalikan foto absensi ke MATI agar spesifikasi berikutnya tidak terpengaruh", async ({ browser }) => {
  await setPolicy(browser, "OFF", "OFF");
});

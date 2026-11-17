/**
 * Pilihan jenis notifikasi desktop di Keamanan & Notifikasi: daftar dipisah menurut peran (Staf, Admin/HR, Direktur), bawaan berbeda menurut peran,
 * perubahan tersimpan & bertahan setelah muat ulang, kembali ke bawaan, serta penolakan API untuk jenis yang bukan untuk peran / jenis keamanan.
 * Berjalan SEBELUM 06-stage2 (2FA pada akun HR/Direktur) — karena itu berawalan 05zx.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { USERS, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

async function as(browser: Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await login(page, email);
  await menuLink(page, /Keamanan & Notifikasi/).click();
  await expect(page.getByRole("heading", { name: "Jenis notifikasi desktop" })).toBeVisible();
  return { page, close: () => ctx.close() };
}
const box = (page: Page, type: string) => page.getByTestId(`desktop-pref-${type}`);
const origin = (page: Page) => new URL(page.url()).origin;

test("daftar dipisah menurut peran: Staf tanpa persetujuan gaji; Admin/HR dengan pengajuan data diri; Direktur dengan persetujuan gaji", async ({ browser }) => {
  const staf = await as(browser, USERS.citra);
  await expect(box(staf.page, "payslip.issued")).toBeChecked();
  await expect(box(staf.page, "payroll.submitted")).toHaveCount(0);
  await expect(box(staf.page, "profile.request")).toHaveCount(0);
  await expect(staf.page.getByText(/khusus peran Karyawan/)).toBeVisible();
  await staf.close();

  const hr = await as(browser, USERS.hr);
  await expect(box(hr.page, "profile.request")).toBeChecked();
  await expect(box(hr.page, "payroll.submitted")).toHaveCount(0);
  await expect(box(hr.page, "employee.birthday")).toBeChecked();            // bawaan hidup untuk Admin/HR
  await hr.close();

  const dir = await as(browser, USERS.pimpinan);
  await expect(box(dir.page, "payroll.submitted")).toBeChecked();
  await expect(box(dir.page, "settlement.submitted")).toBeChecked();
  await expect(box(dir.page, "employee.birthday")).not.toBeChecked();       // bawaan mati untuk Direktur
  await dir.close();
});

test("mengubah satu jenis tersimpan langsung, bertahan setelah muat ulang, ditandai 'Diubah', dan dapat dikembalikan ke bawaan peran", async ({ browser }) => {
  const { page, close } = await as(browser, USERS.citra);
  const before = await page.getByTestId("desktop-pref-summary").textContent();
  expect(before).toContain("mengikuti bawaan peran");
  await box(page, "leave.reviewed").uncheck();
  await expect(page.getByTestId("desktop-pref-summary")).toContainText("1 diubah dari bawaan");
  await page.reload();
  await expect(box(page, "leave.reviewed")).not.toBeChecked();
  await expect(page.getByTestId("desktop-pref-group-pengajuan").getByText("Diubah")).toBeVisible();
  await page.getByRole("button", { name: "Bawaan peran", exact: true }).click();
  await expect(box(page, "leave.reviewed")).toBeChecked();
  await expect(page.getByTestId("desktop-pref-summary")).toContainText("mengikuti bawaan peran");
  await close();
});

test("matikan/hidupkan satu kategori sekaligus; jenis keamanan tetap terkunci hidup", async ({ browser }) => {
  const { page, close } = await as(browser, USERS.ayu);
  await expect(box(page, "auth.password_changed")).toBeDisabled();
  await expect(box(page, "auth.password_changed")).toBeChecked();
  await page.getByRole("button", { name: /Matikan semua: Cuti, izin & lembur/ }).click();
  await expect(box(page, "leave.submitted")).not.toBeChecked();
  await expect(box(page, "overtime.reviewed")).not.toBeChecked();
  await expect(box(page, "payslip.issued")).toBeChecked();                  // kategori lain tidak tersentuh
  await page.getByRole("button", { name: /Bawaan peran: Cuti, izin & lembur/ }).click();
  await expect(box(page, "leave.submitted")).toBeChecked();
  await close();
});

test("API: jenis untuk peran lain & jenis keamanan ditolak 422; wajib masuk; pilihan satu pengguna tidak terlihat pengguna lain", async ({ browser, request }) => {
  expect((await request.get("/api/push/preferences")).status()).toBe(401);
  const { page, close } = await as(browser, USERS.budi);
  const o = origin(page);
  const put = (changes: unknown) => page.request.put("/api/push/preferences", { data: { changes }, headers: { origin: o } });
  expect((await put([{ type: "payroll.submitted", enabled: false }])).status()).toBe(422);
  const locked = await put([{ type: "auth.password_changed", enabled: false }]);
  expect(locked.status()).toBe(422);
  expect((await locked.json()).error.message).toMatch(/tidak dapat dimatikan/);
  expect((await put([{ type: "leave.reviewed", enabled: false }])).status()).toBe(200);
  expect((await page.request.delete("/api/push/preferences", { data: {}, headers: { origin: o } })).status()).toBe(200);   // bersihkan agar tes lain tak terpengaruh
  await close();

  const other = await as(browser, USERS.citra);
  const j = await (await other.page.request.get("/api/push/preferences")).json();
  const item = (j.data.groups as { items: { type: string; enabled: boolean }[] }[]).flatMap((g) => g.items).find((i) => i.type === "leave.reviewed")!;
  expect(item.enabled).toBe(true);
  await other.close();
});

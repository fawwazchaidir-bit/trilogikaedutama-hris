/**
 * Bawaan notifikasi per peran oleh Direktur (desktop + email) di Pengaturan → Notifikasi per peran: hanya Direktur yang dapat membuka dan mengubah,
 * perubahan ditampung sebagai draf lalu disimpan sekaligus, bertahan setelah muat ulang, dan langsung terlihat pada kartu pengguna (Akun) —
 * termasuk keterangan email per jenis. Berjalan SEBELUM 06-stage2 (2FA pada akun HR/Direktur) — karena itu berawalan 05zw.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { USERS, login } from "./helpers";

test.describe.configure({ mode: "serial" });

async function as(browser: Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
const origin = (page: Page) => new URL(page.url()).origin;
const emailBox = (page: Page, type: string) => page.getByTestId(`nd-EMAIL-${type}`);
const deskBox = (page: Page, type: string) => page.getByTestId(`nd-DESKTOP-${type}`);

async function openDefaults(page: Page) {
  await page.goto("/pengaturan");
  await page.getByTestId("link-notifikasi-per-peran").click();
  await expect(page.getByRole("heading", { name: "Notifikasi per peran" })).toBeVisible();
}

test.afterAll(async ({ browser }) => {   // pastikan tidak ada setelan tersisa untuk spesifikasi lain
  const { page, close } = await as(browser, USERS.pimpinan);
  await page.request.delete("/api/settings/notifications", { data: {}, headers: { origin: origin(page) } });
  await close();
});

test("hanya Direktur: HR dan Staf mendapat 404 pada halaman dan 403 pada API; tautan hanya tampil bagi Direktur", async ({ browser }) => {
  for (const who of [USERS.hr, USERS.citra]) {
    const { page, close } = await as(browser, who);
    const res = await page.goto("/pengaturan/notifikasi");
    expect(res?.status()).toBe(404);
    expect((await page.request.get("/api/settings/notifications")).status()).toBe(403);
    expect((await page.request.put("/api/settings/notifications", { data: { changes: [{ role: "EMPLOYEE", type: "payslip.issued", channel: "EMAIL", enabled: false }] }, headers: { origin: origin(page) } })).status()).toBe(403);
    await page.goto("/pengaturan");
    await expect(page.getByTestId("link-notifikasi-per-peran")).toHaveCount(0);
    await close();
  }
});

test("Direktur: draf perubahan → batalkan → ubah lagi → simpan; bertahan setelah muat ulang; peran lain tidak berubah; jenis obrolan tak punya email, jenis keamanan terkunci", async ({ browser }) => {
  const { page, close } = await as(browser, USERS.pimpinan);
  await openDefaults(page);
  await page.getByTestId("nd-role-EMPLOYEE").click();
  await expect(emailBox(page, "payslip.issued")).toBeChecked();
  await expect(emailBox(page, "training.task.comment")).not.toBeChecked();   // bawaan: tidak semua notifikasi diemail
  await expect(deskBox(page, "leave.reviewed")).toBeChecked();
  await expect(page.getByTestId("nd-na-EMAIL-chat.message")).toBeVisible();
  await expect(emailBox(page, "chat.message")).toHaveCount(0);
  await expect(emailBox(page, "auth.password_changed")).toBeDisabled();
  await expect(emailBox(page, "auth.password_changed")).toBeChecked();
  await expect(page.getByTestId("nd-dirty")).toContainText("Tidak ada perubahan");
  await expect(page.getByTestId("nd-save")).toBeDisabled();

  await emailBox(page, "payslip.issued").uncheck();
  await deskBox(page, "leave.reviewed").uncheck();
  await expect(page.getByTestId("nd-dirty")).toContainText("2 perubahan belum disimpan");
  await page.getByTestId("nd-cancel").click();
  await expect(emailBox(page, "payslip.issued")).toBeChecked();
  await expect(page.getByTestId("nd-dirty")).toContainText("Tidak ada perubahan");

  await emailBox(page, "payslip.issued").uncheck();
  await emailBox(page, "training.task.comment").check();
  await deskBox(page, "leave.reviewed").uncheck();
  await emailBox(page, "payslip.issued").check();   // kembali ke nilai semula → keluar dari draf
  await expect(page.getByTestId("nd-dirty")).toContainText("2 perubahan belum disimpan");
  await page.getByTestId("nd-save").click();
  await expect(page.getByTestId("nd-dirty")).toContainText("Tidak ada perubahan");
  await expect(page.getByText("2 perubahan disimpan.")).toBeVisible();

  await page.reload();
  await page.getByTestId("nd-role-EMPLOYEE").click();
  await expect(emailBox(page, "training.task.comment")).toBeChecked();
  await expect(deskBox(page, "leave.reviewed")).not.toBeChecked();
  await expect(emailBox(page, "payslip.issued")).toBeChecked();
  await page.getByTestId("nd-role-HR_ADMIN").click();
  await expect(deskBox(page, "leave.reviewed")).toBeChecked();               // peran lain tak ikut berubah
  await expect(emailBox(page, "training.task.comment")).not.toBeChecked();
  await close();
});

test("kartu pengguna (Staf) langsung mengikuti: bawaan desktop mati + keterangan email berubah; peran lain (HR) tidak", async ({ browser }) => {
  const staf = await as(browser, USERS.citra);
  await staf.page.goto("/akun");
  await expect(staf.page.getByTestId("desktop-pref-leave.reviewed")).not.toBeChecked();
  await expect(staf.page.getByTestId("desktop-pref-group-pengajuan").getByText("Bawaan peran ini: mati.")).toBeVisible();
  await expect(staf.page.getByTestId("desktop-pref-summary")).toContainText("mengikuti bawaan peran");   // bukan "diubah": ini bawaan peran
  await expect(staf.page.getByTestId("desktop-pref-email-training.task.comment")).toContainText("Email: dikirim");
  await expect(staf.page.getByTestId("desktop-pref-email-payslip.issued")).toContainText("Email: dikirim");
  await expect(staf.page.getByTestId("desktop-pref-email-chat.message")).toHaveCount(0);
  await staf.close();
  const hr = await as(browser, USERS.hr);
  await hr.page.goto("/akun");
  await expect(hr.page.getByTestId("desktop-pref-leave.reviewed")).toBeChecked();
  await expect(hr.page.getByTestId("desktop-pref-email-training.task.comment")).toContainText("Email: tidak dikirim");
  await hr.close();
});

test("kembalikan bawaan sistem (per peran dan semua) dengan konfirmasi; API menolak jenis ngawur dan mematikan jenis keamanan", async ({ browser }) => {
  const { page, close } = await as(browser, USERS.pimpinan);
  await openDefaults(page);
  await page.getByTestId("nd-role-EMPLOYEE").click();
  await expect(page.getByText("2 diubah dari bawaan sistem")).toBeVisible();
  page.once("dialog", (d) => void d.dismiss());
  await page.getByTestId("nd-reset-role").click();
  await expect(page.getByText("2 diubah dari bawaan sistem")).toBeVisible();   // dibatalkan → tetap
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("nd-reset-role").click();
  await expect(page.getByText(/diubah dari bawaan sistem/)).toHaveCount(0);
  await expect(deskBox(page, "leave.reviewed")).toBeChecked();
  await expect(emailBox(page, "training.task.comment")).not.toBeChecked();

  const put = (c: unknown) => page.request.put("/api/settings/notifications", { data: { changes: [c] }, headers: { origin: origin(page) } });
  expect((await put({ role: "EMPLOYEE", type: "jenis.ngawur", channel: "EMAIL", enabled: false })).status()).toBe(422);
  expect((await put({ role: "EMPLOYEE", type: "auth.password_changed", channel: "EMAIL", enabled: false })).status()).toBe(422);
  expect((await put({ role: "EMPLOYEE", type: "chat.message", channel: "EMAIL", enabled: true })).status()).toBe(422);
  expect((await put({ role: "EMPLOYEE", type: "payroll.submitted", channel: "DESKTOP", enabled: false })).status()).toBe(422);
  await close();
});

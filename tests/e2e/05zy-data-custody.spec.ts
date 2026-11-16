/**
 * Kustodi data akun HR/Direktur di browser: data karyawan ber-akun Admin/HR atau Direktur hanya disetel Direktur. HR melihat keterangan menggantikan tombol ubah
 * (untuk HR lain, Direktur, maupun dirinya sendiri), tetapi tetap mengelola karyawan biasa; Direktur mengelola semuanya.
 * Berjalan SEBELUM 06-stage2 (yang mengaktifkan 2FA pada akun HR/Direktur) — karena itu berawalan 05zy.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { USERS, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

async function as(browser: Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
const openEmployee = async (page: Page, name: RegExp) => {
  await menuLink(page, /^Karyawan$/).click();
  await page.getByRole("link", { name }).first().click();
  await page.waitForURL(/\/karyawan\/[0-9a-f-]{36}$/);
};

test("HR: data Direktur dan HR (dirinya sendiri) dikunci dengan keterangan; karyawan biasa tetap dapat diubah", async ({ browser }) => {
  const hr = await as(browser, USERS.hr);
  await openEmployee(hr.page, /Rudi Hartono/);                                                     // akun Direktur
  await expect(hr.page.getByTestId("data-custody-notice")).toContainText("hanya dapat disetel oleh Direktur");
  await expect(hr.page.getByRole("button", { name: /Ubah data/ })).toHaveCount(0);

  await openEmployee(hr.page, /Maya Anggraini/);                                                   // dirinya sendiri
  await expect(hr.page.getByTestId("data-custody-notice")).toContainText("Ini data Anda sendiri");
  await expect(hr.page.getByRole("button", { name: /Ubah data/ })).toHaveCount(0);

  await openEmployee(hr.page, /Budi Santoso/);                                                     // karyawan biasa (kontrol)
  await expect(hr.page.getByTestId("data-custody-notice")).toHaveCount(0);
  await expect(hr.page.getByRole("button", { name: /Ubah data/ })).toBeVisible();
  await hr.close();
});

test("server menolak walau tombol dilewati: HR memanggil API ubah data Direktur → 403", async ({ browser }) => {
  const hr = await as(browser, USERS.hr);
  await openEmployee(hr.page, /Rudi Hartono/);
  const id = hr.page.url().split("/").pop()!;
  const cur = (await (await hr.page.request.get(`/api/employees/${id}`)).json()).data as Record<string, unknown>;
  const res = await hr.page.request.put(`/api/employees/${id}`, { data: { ...cur, position: "Diubah HR" }, headers: { origin: new URL(hr.page.url()).origin } });
  expect(res.status()).toBe(403);
  expect((await res.json()).error.message).toMatch(/Admin\/HR atau Direktur/);
  await hr.close();
});

test("Direktur dapat mengubah data HR: tombol tersedia dan tanpa keterangan kunci", async ({ browser }) => {
  const dir = await as(browser, USERS.pimpinan);
  await openEmployee(dir.page, /Maya Anggraini/);
  await expect(dir.page.getByTestId("data-custody-notice")).toHaveCount(0);
  await expect(dir.page.getByRole("button", { name: /Ubah data/ })).toBeVisible();
  await dir.close();
});

test("halaman Dokumen: kontrak karyawan ber-akun HR menampilkan 'Hanya Direktur' bagi HR, tombol kelola bagi Direktur", async ({ browser }) => {
  const dir = await as(browser, USERS.pimpinan);
  const found = await (await dir.page.request.get("/api/employees?q=Maya")).json();
  const mayaId = ((found.data.items ?? found.data) as { id: string }[])[0]!.id;
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
  const up = await dir.page.request.post("/api/documents", {
    headers: { origin: new URL(dir.page.url()).origin },
    multipart: { employeeId: mayaId, kind: "CONTRACT", title: "PKWT — Maya (uji kustodi)", startDate: "2026-01-01", endDate: "2027-12-31", file: { name: "k.pdf", mimeType: "application/pdf", buffer: pdf } },
  });
  expect(up.status(), await up.text()).toBe(201);
  await dir.page.goto("/dokumen");
  const row = dir.page.locator("tbody tr", { hasText: "PKWT — Maya (uji kustodi)" });
  await expect(row.getByRole("button", { name: /Arsipkan/ })).toBeVisible();
  await dir.close();

  const hr = await as(browser, USERS.hr);
  await hr.page.goto("/dokumen");
  const hrRow = hr.page.locator("tbody tr", { hasText: "PKWT — Maya (uji kustodi)" });
  await expect(hrRow.getByTestId("document-locked")).toContainText("Hanya Direktur");
  await expect(hrRow.getByRole("button", { name: /Arsipkan/ })).toHaveCount(0);
  await hr.close();
});

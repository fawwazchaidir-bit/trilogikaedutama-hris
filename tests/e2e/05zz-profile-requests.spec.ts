/**
 * Pengajuan perubahan data diri di browser: karyawan mengisi sendiri → data BARU berlaku hanya setelah HR/Direktur menyetujui.
 * Mencakup: setuju, tolak (wajib beralasan), rekening tidak pernah tampil lengkap, pengajuan HR sendiri hanya dapat diputuskan Direktur,
 * formulir HR dengan tempat/tanggal lahir, dan baris "Akhir kontrak" pada detail karyawan.
 * Berjalan SEBELUM 06-stage2 (yang mengaktifkan 2FA pada akun HR/Direktur) — karena itu berawalan 05zz.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { USERS, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

const NEW_PHONE = "0813-5555-0001";
const NEW_ACCOUNT = "9988776655";

async function as(browser: Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
const openProfile = async (page: Page) => {
  await menuLink(page, "Profil & Jadwal").click();
  await expect(page.getByRole("heading", { name: "Profil & Jadwal" })).toBeVisible();
};
const openInbox = async (page: Page) => {
  await menuLink(page, /Perubahan Data/).click();
  await expect(page.getByRole("heading", { name: "Perubahan Data", exact: true })).toBeVisible();
};

test("Ayu mengajukan telepon + tempat/tanggal lahir: data lama tetap berlaku, pengajuan tampil sebagai menunggu", async ({ browser }) => {
  const { page, close } = await as(browser, USERS.ayu);
  await openProfile(page);
  await expect(page.locator("dl").getByText("0812-0000-1001")).toBeVisible();
  await page.getByRole("button", { name: "Ajukan perubahan", exact: true }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Telepon").fill(NEW_PHONE);
  await dlg.getByLabel("Tempat lahir").fill("Sleman");
  await dlg.getByLabel("Tanggal lahir").fill("1995-03-04");
  await dlg.getByRole("button", { name: "Kirim pengajuan" }).click();
  await expect(page.getByText("Pengajuan terkirim dan menunggu persetujuan HR atau Direktur.")).toBeVisible();
  const pending = page.getByTestId("profile-request-pending");
  await expect(pending).toBeVisible();
  await expect(pending).toContainText(NEW_PHONE);
  await expect(pending).toContainText("Sleman");
  // belum berlaku: kartu profil masih memuat nomor lama dan belum ada tempat lahir
  await expect(page.locator("dl").getByText("0812-0000-1001")).toBeVisible();
  await expect(page.locator("dl").getByText(NEW_PHONE)).toHaveCount(0);
  // selama menunggu tidak dapat mengajukan lagi (tombol hilang) tetapi dapat membatalkan
  await expect(page.getByRole("button", { name: "Ajukan perubahan", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Batalkan pengajuan" })).toBeVisible();
  await close();
});

test("HR melihat lencana + pengajuan dengan 'sebelum → sesudah', lalu menyetujui; data langsung berlaku di profil Ayu", async ({ browser }) => {
  const hr = await as(browser, USERS.hr);
  await expect(menuLink(hr.page, /Perubahan Data/)).toContainText("1");           // lencana menunggu
  await openInbox(hr.page);
  const card = hr.page.getByTestId("profile-request").filter({ hasText: "Ayu Lestari" });
  await expect(card).toContainText("Telepon");
  await expect(card).toContainText("0812-0000-1001");                             // sebelum
  await expect(card).toContainText(NEW_PHONE);                                     // sesudah
  await expect(card).toContainText("4 Maret 1995");
  await card.getByRole("button", { name: "Setujui" }).click();
  await hr.page.getByRole("dialog").getByRole("button", { name: "Ya, setujui" }).click();
  await expect(hr.page.getByText("Perubahan disetujui dan sudah berlaku.")).toBeVisible();
  await expect(hr.page.getByTestId("profile-request")).toHaveCount(0);
  await hr.close();

  const ayu = await as(browser, USERS.ayu);
  await openProfile(ayu.page);
  const dl = ayu.page.locator("dl");
  await expect(dl.getByText(NEW_PHONE)).toBeVisible();
  await expect(dl.getByText("Sleman")).toBeVisible();
  await expect(dl.getByText("4 Maret 1995")).toBeVisible();
  await expect(ayu.page.getByTestId("profile-request-history")).toContainText("Disetujui");
  await ayu.close();
});

test("rekening: HR melihat peringatan dan hanya 4 digit terakhir (nomor lengkap tidak pernah tampil); penolakan wajib beralasan", async ({ browser }) => {
  const ayu = await as(browser, USERS.ayu);
  await openProfile(ayu.page);
  await ayu.page.getByRole("button", { name: "Ajukan perubahan", exact: true }).click();
  const dlg = ayu.page.getByRole("dialog");
  await dlg.getByLabel("Alamat").fill("Jl. Melati 5, Yogyakarta");
  await dlg.getByLabel("Nama bank").fill("Bank Baru");
  await dlg.getByLabel("Nomor rekening baru").fill(NEW_ACCOUNT);
  await dlg.getByLabel("Catatan untuk HR (opsional)").fill("Pindah bank karena gaji dipindah");
  await dlg.getByRole("button", { name: "Kirim pengajuan" }).click();
  await expect(ayu.page.getByTestId("profile-request-pending")).toBeVisible();
  await expect(ayu.page.locator("body")).not.toContainText(NEW_ACCOUNT);           // karyawan sendiri pun hanya melihat nomor tersamar
  await ayu.close();

  const hr = await as(browser, USERS.hr);
  await openInbox(hr.page);
  const card = hr.page.getByTestId("profile-request").filter({ hasText: "Ayu Lestari" });
  await expect(card).toContainText("rekening gaji");                               // peringatan verifikasi
  await expect(card).toContainText("•••• •••• 6655");
  expect(await hr.page.content()).not.toContain(NEW_ACCOUNT);
  await expect(card).toContainText("Pindah bank karena gaji dipindah");
  await card.getByRole("button", { name: "Tolak" }).click();
  const reject = hr.page.getByRole("dialog");
  await reject.getByRole("button", { name: "Tolak pengajuan" }).click();           // tanpa alasan
  await expect(reject.getByRole("alert")).toContainText(/Alasan penolakan wajib/);
  await reject.getByLabel("Alasan penolakan").fill("Mohon lampirkan bukti buku tabungan baru");
  await reject.getByRole("button", { name: "Tolak pengajuan" }).click();
  await expect(hr.page.getByText("Pengajuan ditolak.")).toBeVisible();
  await hr.close();

  const again = await as(browser, USERS.ayu);
  await openProfile(again.page);
  const hist = again.page.getByTestId("profile-request-history");
  await expect(hist).toContainText("Ditolak");
  await expect(hist).toContainText("Mohon lampirkan bukti buku tabungan baru");
  await expect(again.page.locator("dl").getByText("Bank Contoh")).toBeVisible();   // rekening lama tetap
  await again.close();
});

test("HR mengajukan perubahan dirinya sendiri: tidak dapat memutuskan (hanya Direktur) — Direktur menyetujui", async ({ browser }) => {
  const hr = await as(browser, USERS.hr);
  await openProfile(hr.page);
  await hr.page.getByRole("button", { name: "Ajukan perubahan", exact: true }).click();
  await hr.page.getByRole("dialog").getByLabel("Alamat").fill("Jl. HR Uji 9, Surakarta");
  await hr.page.getByRole("dialog").getByRole("button", { name: "Kirim pengajuan" }).click();
  await expect(hr.page.getByTestId("profile-request-pending")).toBeVisible();
  await openInbox(hr.page);
  const own = hr.page.getByTestId("profile-request").filter({ hasText: "Jl. HR Uji 9" });
  await expect(own).toBeVisible();
  await expect(own.getByTestId("own-request-note")).toContainText("hanya dapat diputuskan oleh Direktur");
  await expect(own.getByRole("button", { name: "Setujui" })).toHaveCount(0);
  await expect(own.getByRole("button", { name: "Tolak" })).toHaveCount(0);
  await expect(menuLink(hr.page, /Perubahan Data/)).not.toContainText(/\d/);       // tidak dihitung di lencana HR (tidak dapat diputuskan olehnya)
  await hr.close();

  const dir = await as(browser, USERS.pimpinan);
  await expect(menuLink(dir.page, /Perubahan Data/)).toContainText("1");
  await openInbox(dir.page);
  const card = dir.page.getByTestId("profile-request").filter({ hasText: "Jl. HR Uji 9" });
  await card.getByRole("button", { name: "Setujui" }).click();
  await dir.page.getByRole("dialog").getByRole("button", { name: "Ya, setujui" }).click();
  await expect(dir.page.getByText("Perubahan disetujui dan sudah berlaku.")).toBeVisible();
  await dir.page.getByRole("link", { name: "Riwayat" }).click();
  await expect(dir.page.getByTestId("profile-request").filter({ hasText: "Jl. HR Uji 9" })).toContainText("Disetujui");
  await dir.close();
});

test("HR mengisi tempat & tanggal lahir lewat formulir; detail karyawan menampilkan baris Akhir kontrak", async ({ browser }) => {
  const hr = await as(browser, USERS.hr);
  await menuLink(hr.page, /^Karyawan$/).click();
  await hr.page.getByRole("link", { name: /Budi Santoso/ }).first().click();
  await hr.page.getByRole("button", { name: /Ubah data/ }).click();
  const dlg = hr.page.getByRole("dialog");
  await dlg.getByLabel("Tempat lahir").fill("Magelang");
  await dlg.getByLabel("Tanggal lahir").fill("1992-11-22");
  await dlg.getByRole("button", { name: "Simpan" }).click();
  await expect(hr.page.getByText("Data karyawan diperbarui.")).toBeVisible();
  await expect(hr.page.locator("dl").getByText("Magelang")).toBeVisible();
  await expect(hr.page.locator("dl").getByText("22 November 1992")).toBeVisible();

  // karyawan berstatus Kontrak: baris Akhir kontrak selalu ada (tanggal akhir, atau peringatan bahwa kontrak belum tercatat)
  await menuLink(hr.page, /^Karyawan$/).click();
  await hr.page.getByRole("link", { name: /Citra Dewi/ }).first().click();
  await expect(hr.page.getByTestId("contract-end").or(hr.page.getByTestId("contract-missing"))).toBeVisible();
  await hr.close();
});

test("karyawan biasa tidak melihat menu Perubahan Data dan halamannya tidak ditemukan", async ({ browser }) => {
  const ayu = await as(browser, USERS.ayu);
  await expect(menuLink(ayu.page, /Perubahan Data/)).toHaveCount(0);
  const res = await ayu.page.goto("/perubahan-data");
  expect(res?.status()).toBe(404);
  await expect(ayu.page.getByText("Halaman tidak ditemukan")).toBeVisible();
  await ayu.close();
});

test("data diubah pihak lain SETELAH HR membuka daftar: Setujui ditolak, daftar dimuat ulang dengan nilai terbaru, lalu disetujui dengan sadar", async ({ browser }) => {
  const citra = await as(browser, USERS.citra);
  await openProfile(citra.page);
  await citra.page.getByRole("button", { name: "Ajukan perubahan", exact: true }).click();
  await citra.page.getByRole("dialog").getByLabel("Telepon").fill("0813-4444-0001");
  await citra.page.getByRole("dialog").getByRole("button", { name: "Kirim pengajuan" }).click();
  await expect(citra.page.getByTestId("profile-request-pending")).toBeVisible();
  await citra.close();

  const hr = await as(browser, USERS.hr);
  await openInbox(hr.page);                                                                    // HR membuka daftar (layar memegang token tinjauan)
  const card = hr.page.getByTestId("profile-request").filter({ hasText: "Citra Dewi" });
  await expect(card).toContainText("0813-4444-0001");
  const href = (await card.getByRole("link", { name: /Citra Dewi/ }).getAttribute("href"))!;

  // Direktur mengubah data yang sama (telepon) SEBELUM HR menekan Setujui
  const dir = await as(browser, USERS.pimpinan);
  const origin = new URL(dir.page.url()).origin;
  const cur = (await (await dir.page.request.get(`/api/employees/${href.split("/").pop()}`)).json()).data as Record<string, unknown>;
  const put = await dir.page.request.put(`/api/employees/${href.split("/").pop()}`, { data: { ...cur, phone: "0811-7777-8888" }, headers: { origin } });
  expect(put.status(), await put.text()).toBe(200);
  await dir.close();

  await card.getByRole("button", { name: "Setujui" }).click();
  await hr.page.getByRole("dialog").getByRole("button", { name: "Ya, setujui" }).click();
  await expect(hr.page.getByText(/Data karyawan berubah sejak layar ini dibuka/).first()).toBeVisible();
  // dimuat ulang: nilai terbaru tampil dan ditandai berubah; pengajuan masih menunggu
  const reloaded = hr.page.getByTestId("profile-request").filter({ hasText: "Citra Dewi" });
  await expect(reloaded.getByTestId("profile-current")).toContainText("0811-7777-8888");
  await expect(reloaded).toHaveAttribute("data-status", "PENDING");

  // setelah memeriksa nilai terbaru, HR menyetujui dengan sadar → berlaku
  await reloaded.getByRole("button", { name: "Setujui" }).click();
  await hr.page.getByRole("dialog").getByRole("button", { name: "Ya, setujui" }).click();
  await expect(hr.page.getByText("Perubahan disetujui dan sudah berlaku.")).toBeVisible();
  await hr.close();
});

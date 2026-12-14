/**
 * Persuratan — buang draf (soft delete) di browser: tombol "Hapus draf" hanya untuk pembuat pada Draf; ada konfirmasi; setelah dibuang draf hilang dari daftar,
 * alamatnya 404, dan penandatangan/Direktur tidak melihatnya. Surat yang sudah diajukan tidak punya tombol itu (harus ditarik dulu).
 */
import { expect, request as pwRequest, test, type APIRequestContext } from "@playwright/test";
import { E2E_PASSWORD, USERS, login } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
let budi: APIRequestContext, dir: APIRequestContext;
let draftId = "", submittedId = "";
const H = () => ({ origin: base });

async function session(email: string): Promise<APIRequestContext> {
  const c = await pwRequest.newContext({ baseURL: base });
  expect((await c.post("/api/auth/login", { data: { email, password: E2E_PASSWORD }, headers: H() })).status(), email).toBe(200);
  return c;
}

test.beforeAll(async ({ baseURL }) => {
  base = new URL(baseURL!).origin;
  budi = await session(USERS.budi);
  dir = await session(USERS.pimpinan);
  const types = (await (await budi.get("/api/letters/types")).json()).data as { id: string; series: string; code: number }[];
  const eks3 = types.find((t) => t.series === "EKS" && t.code === 3)!.id;
  draftId = (await (await budi.post("/api/letters", { data: { typeId: eks3 }, headers: H() })).json()).data.id as string;
  await budi.patch(`/api/letters/${draftId}`, { data: { subject: "Draf uji buang (E2E)" }, headers: H() });
  // Surat kedua diajukan (menunggu penandatangan) → tidak boleh punya tombol Hapus draf.
  const signers = (await (await budi.get(`/api/letters/signers?typeId=${eks3}`)).json()).data as { userId: string }[];
  submittedId = (await (await budi.post("/api/letters", { data: { typeId: eks3 }, headers: H() })).json()).data.id as string;
  const body = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Isi surat uji yang lengkap untuk diajukan." }] }] };
  const up = await budi.patch(`/api/letters/${submittedId}`, { data: { subject: "Surat uji diajukan (E2E)", recipientLines: ["Bapak Penerima", "PT Contoh"], body, signerId: signers[0]!.userId }, headers: H() });
  expect(up.status()).toBe(200);
  expect((await budi.post(`/api/letters/${submittedId}/submit`, { headers: H() })).status()).toBe(200);
});
test.afterAll(async () => { await budi.dispose(); await dir.dispose(); });

test("Budi membuang draf lewat konfirmasi; draf hilang dari daftar dan alamatnya tidak ditemukan", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.budi);
  await page.goto(`/persuratan/${draftId}`);
  await page.getByRole("button", { name: "Hapus draf" }).click();
  const dlg = page.getByRole("dialog", { name: "Hapus draf surat?" });
  await expect(dlg).toContainText("belum bernomor");
  await dlg.getByRole("button", { name: "Batal" }).click();
  await expect(dlg).toHaveCount(0);
  expect((await budi.get(`/api/letters/${draftId}`)).status()).toBe(200);          // dibatalkan = tidak ada yang berubah
  await page.getByRole("button", { name: "Hapus draf" }).click();
  await page.getByRole("dialog", { name: "Hapus draf surat?" }).getByRole("button", { name: "Ya, hapus draf" }).click();
  await page.waitForURL(/\/persuratan$/);
  await expect(page.getByText("Draf surat dibuang.")).toBeVisible();
  await expect(page.getByText("Draf uji buang (E2E)")).toHaveCount(0);
  expect((await budi.get(`/api/letters/${draftId}`)).status()).toBe(404);
  expect((await dir.get(`/api/letters/${draftId}`)).status()).toBe(404);
  expect((await budi.delete(`/api/letters/${draftId}`, { headers: H() })).status()).toBe(404);   // tidak dapat dibuang dua kali
  await ctx.close();
});

test("surat yang sudah diajukan tidak punya tombol Hapus draf dan ditolak server (409); Direktur pun tetap ditolak selama masih menunggu penandatangan", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, USERS.budi);
  await page.goto(`/persuratan/${submittedId}`);
  await expect(page.getByRole("button", { name: "Tarik kembali" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hapus draf" })).toHaveCount(0);
  expect((await budi.delete(`/api/letters/${submittedId}`, { headers: H() })).status()).toBe(409);
  expect((await dir.delete(`/api/letters/${submittedId}`, { headers: H() })).status()).toBe(409);
  await ctx.close();
});

/** Draf baru milik Budi (untuk uji yang membuangnya). */
async function newBudiDraft(subject: string): Promise<string> {
  const types = (await (await budi.get("/api/letters/types")).json()).data as { id: string; series: string; code: number }[];
  const id = (await (await budi.post("/api/letters", { data: { typeId: types.find((t) => t.series === "EKS" && t.code === 3)!.id }, headers: H() })).json()).data.id as string;
  expect((await budi.patch(`/api/letters/${id}`, { data: { subject }, headers: H() })).status()).toBe(200);
  return id;
}
const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } as const;

test("ponsel (390px): Budi membuang drafnya sendiri — tombol dan dialog terjangkau, tanpa geser mendatar", async ({ browser }) => {
  const id = await newBudiDraft("Draf ponsel uji buang (E2E)");
  const ctx = await browser.newContext(MOBILE);
  const page = await ctx.newPage();
  await login(page, USERS.budi);
  await page.goto(`/persuratan/${id}`);
  const btn = page.getByRole("button", { name: "Hapus draf" });
  await expect(btn).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "tidak ada geser mendatar halaman").toBeLessThanOrEqual(0);
  await btn.click();
  const dlg = page.getByRole("dialog", { name: "Hapus draf surat?" });
  await expect(dlg).toBeVisible();
  const confirm = dlg.getByRole("button", { name: "Ya, hapus draf" });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect(dlg.getByRole("button", { name: "Batal" })).toBeInViewport({ ratio: 1 });
  await expect(dlg).not.toContainText("Pembuat akan menerima notifikasi");            // drafnya sendiri: tidak ada peringatan notifikasi
  await page.screenshot({ path: "tests/e2e/.artifacts/discard-dialog-mobile.png" });
  await confirm.click();
  await page.waitForURL(/\/persuratan$/);
  await expect(page.getByText("Draf surat dibuang.")).toBeVisible();
  expect((await budi.get(`/api/letters/${id}`)).status()).toBe(404);
  await ctx.close();
});

test("ponsel: Direktur membuang draf Budi — dialog memberi tahu pembuat akan dinotifikasi; Budi menerima notifikasinya", async ({ browser }) => {
  const id = await newBudiDraft("Draf Budi dibuang Direktur (E2E)");
  const ctx = await browser.newContext(MOBILE);
  const page = await ctx.newPage();
  await login(page, USERS.pimpinan);
  await page.goto(`/persuratan/${id}`);
  await page.getByRole("button", { name: "Hapus draf" }).click();
  const dlg = page.getByRole("dialog", { name: "Hapus draf surat?" });
  await expect(dlg).toContainText("Pembuat akan menerima notifikasi");
  await expect(dlg.getByRole("button", { name: "Ya, hapus draf" })).toBeInViewport({ ratio: 1 });
  await dlg.getByRole("button", { name: "Ya, hapus draf" }).click();
  await page.waitForURL(/\/persuratan$/);
  expect((await budi.get(`/api/letters/${id}`)).status()).toBe(404);
  await ctx.close();

  const bctx = await browser.newContext(MOBILE);
  const bp = await bctx.newPage();
  await login(bp, USERS.budi);
  await bp.goto("/notifikasi");
  await expect(bp.getByText("Draf surat Anda dihapus oleh Direktur")).toBeVisible();
  expect(await bp.evaluate(() => document.documentElement.scrollWidth - innerWidth), "tidak ada geser mendatar halaman").toBeLessThanOrEqual(0);
  await bp.screenshot({ path: "tests/e2e/.artifacts/discard-notification-mobile.png" });
  await bctx.close();
});

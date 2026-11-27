/**
 * Editor surat (browser): tombol tabel baru (sisip atas/kiri, hapus baris/kolom, gabung/pisah sel), Tab / Shift+Tab menjorokkan paragraf (Esc lalu Tab keluar),
 * tarik batas kolom (lebar disimpan dalam persen dan sama dengan PDF), dan lebar kustom bertahan saat kolom ditambah/dihapus.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_PASSWORD, USERS, login } from "./helpers";
import { pdfWords } from "../helpers/pdf-words";

test.describe.configure({ mode: "serial" });

let base = "";
let api: APIRequestContext;
let letterId = "";
const editor = (p: Page) => p.getByRole("textbox", { name: "Isi surat", exact: true });
const btn = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const cells = (p: Page, row = 0) => editor(p).locator("table tr").nth(row).locator("th,td");
const dims = async (p: Page) => ({ rows: await editor(p).locator("table tr").count(), cols: await cells(p, 0).count() });

async function tableJson(): Promise<{ colWidths: number[] | null } | null> {
  const d = (await (await api.get(`/api/letters/${letterId}`)).json()).data as { body: { content: { type: string; attrs?: { colWidths?: number[] | null } }[] } };
  const t = d.body.content.find((n) => n.type === "table");
  return t ? { colWidths: t.attrs?.colWidths ?? null } : null;
}
/** Menunggu simpan otomatis selesai ("Perubahan belum tersimpan" → "Tersimpan otomatis"). Dipanggil SETELAH perubahan, saat status sudah "belum tersimpan". */
async function saved(p: Page) { await expect(p.getByText("Tersimpan otomatis")).toBeVisible({ timeout: 15_000 }); }

test.beforeAll(async ({ baseURL }) => {
  base = new URL(baseURL!).origin;
  api = await pwRequest.newContext({ baseURL: base });
  const res = await api.post("/api/auth/login", { data: { email: USERS.ayu, password: E2E_PASSWORD }, headers: { origin: base } });
  expect(res.status()).toBe(200);
});
test.afterAll(async () => { await api.dispose(); });

test("tombol tabel: sisip atas/kiri, hapus baris/kolom, gabung dan pisah sel", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
  const page = await ctx.newPage();
  await login(page, USERS.ayu);
  await page.goto("/persuratan");
  await page.getByRole("button", { name: "Buat surat" }).click();
  await page.getByRole("button", { name: /Penawaran B2B/ }).click();
  await page.waitForURL(/\/persuratan\/[0-9a-f-]{36}$/);
  letterId = page.url().split("/").pop()!;
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  // di luar tabel semua tombol operasi tabel nonaktif
  for (const n of ["Sisip baris di atas", "Tambah baris", "Hapus baris", "Sisip kolom di kiri", "Tambah kolom", "Hapus kolom", "Pisah sel", "Hapus tabel"]) await expect(btn(page, n), n).toBeDisabled();

  await btn(page, "Sisipkan tabel").click();
  await page.keyboard.type("A1");
  expect(await dims(page)).toEqual({ rows: 3, cols: 3 });

  await btn(page, "Sisip baris di atas").click();
  expect((await dims(page)).rows).toBe(4);
  await btn(page, "Tambah baris").click();
  expect((await dims(page)).rows).toBe(5);
  await btn(page, "Hapus baris").click();
  expect((await dims(page)).rows).toBe(4);

  await btn(page, "Sisip kolom di kiri").click();
  expect((await dims(page)).cols).toBe(4);
  await btn(page, "Tambah kolom").click();
  expect((await dims(page)).cols).toBe(5);
  await btn(page, "Hapus kolom").click();
  await btn(page, "Hapus kolom").click();
  expect((await dims(page)).cols).toBe(3);

  // gabung sel: seret dari sel pertama ke sel kedua pada satu baris → Gabung sel → satu sel ber-colspan 2; Pisah sel memulihkan
  await expect(btn(page, "Gabung sel (pilih beberapa sel dengan menyeret)")).toBeDisabled();
  const row = cells(page, 1);
  const a = (await row.nth(0).boundingBox())!, b = (await row.nth(1).boundingBox())!;
  await page.mouse.move(a.x + 20, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await btn(page, "Gabung sel (pilih beberapa sel dengan menyeret)").click();
  await expect(cells(page, 1)).toHaveCount(2);
  await expect(cells(page, 1).first()).toHaveAttribute("colspan", "2");
  await btn(page, "Pisah sel").click();
  await expect(cells(page, 1)).toHaveCount(3);

  await saved(page);                                                              // tabel tersimpan agar dipakai spesifikasi berikutnya
  await ctx.close();
});

test("Tab / Shift+Tab menjorokkan paragraf di mana pun kursor berada; Esc lalu Tab keluar dari editor; di tabel Tab tetap pindah sel", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
  const page = await ctx.newPage();
  await login(page, USERS.ayu);
  await page.goto(`/persuratan/${letterId}`);
  const ed = editor(page);
  await expect(ed).toBeVisible();
  // paragraf biasa di luar tabel (anak langsung editor); akhir dokumen berada di dalam sel tabel, jadi tidak dipakai
  const para = ed.locator(":scope > p").first();
  await para.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" uji lekukan");
  const margin = () => para.evaluate((el) => (el as HTMLElement).style.marginLeft);
  expect(await margin()).toBe("");
  await page.keyboard.press("Tab");
  expect(await margin()).toBe("1.25cm");
  await page.keyboard.press("Tab");
  expect(await margin()).toBe("2.5cm");
  await page.keyboard.press("Shift+Tab");
  expect(await margin()).toBe("1.25cm");
  await page.keyboard.press("Shift+Tab");
  expect(await margin()).toBe("");
  // kursor di tengah kalimat juga bekerja, dan fokus tidak lari ke luar editor
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Tab");
  expect(await margin()).toBe("1.25cm");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".ProseMirror"))).toBe(true);
  // batas atas 6,25 cm
  for (let i = 0; i < 8; i++) await page.keyboard.press("Tab");
  expect(await margin()).toBe("6.25cm");
  // Esc lalu Tab = keluar dari editor (tanpa jebakan keyboard)
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".ProseMirror"))).toBe(false);
  // di dalam tabel Tab tetap memindahkan sel (tidak menjorokkan)
  await ed.locator("table td").first().click();
  await page.keyboard.type("X");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Y");
  await expect(cells(page, 0).nth(0)).toContainText("X");
  await expect(cells(page, 0).nth(1)).toContainText("Y");
  await ctx.close();
});

test("tarik batas kolom: lebar disimpan dalam persen, sama dengan PDF, dan bertahan saat kolom ditambah/dihapus", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
  const page = await ctx.newPage();
  await login(page, USERS.ayu);
  await page.goto(`/persuratan/${letterId}`);
  const ed = editor(page);
  await expect(ed).toBeVisible();
  // isi teks sebagai penanda posisi kolom di PDF
  await cells(page, 0).nth(0).click(); await page.keyboard.press("End"); await page.keyboard.type(" KOLSATU");
  await cells(page, 0).nth(1).click(); await page.keyboard.press("End"); await page.keyboard.type(" KOLDUA");
  await cells(page, 0).nth(2).click(); await page.keyboard.press("End"); await page.keyboard.type(" KOLTIGA");

  expect((await tableJson())?.colWidths ?? null).toBeNull();                       // belum diatur: rata
  const first = (await cells(page, 0).nth(0).boundingBox())!;
  const table = (await ed.locator("table").first().boundingBox())!;
  // gerakkan penunjuk ke batas kolom 1|2: kursor berubah menjadi col-resize
  await page.mouse.move(first.x + first.width - 2, first.y + first.height / 2);
  await expect(ed).toHaveClass(/col-resize-hover/);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width + 60, first.y + first.height / 2, { steps: 8 });
  await page.mouse.up();
  const expectPct = ((first.width + 62) / table.width) * 100;                      // ±: gerak 62 px dari titik awal -2
  const after = (await cells(page, 0).nth(0).boundingBox())!;
  expect(Math.abs(after.width - (first.width + 62))).toBeLessThan(6);
  await saved(page);
  await expect.poll(async () => (await tableJson())?.colWidths?.length ?? 0, { timeout: 10_000 }).toBe(3);
  const w = (await tableJson())!.colWidths!;
  expect(Math.round(w.reduce((a, b) => a + b, 0) * 10) / 10).toBe(100);
  expect(Math.abs(w[0]! - expectPct)).toBeLessThan(2.5);
  expect(w[0]!).toBeGreaterThan(w[1]!);
  expect(Math.abs(w[2]! - 33.3)).toBeLessThan(0.3);                                // kolom ketiga (bukan tetangga batas yang ditarik) tidak berubah

  // PDF: posisi kolom 2 sesuai lebar baru (jarak KOLSATU→KOLDUA lebih besar dari kolom rata ≈ 1/3 lebar isi)
  const pdf = await api.get(`/api/letters/${letterId}/pdf`);
  expect(pdf.status()).toBe(200);
  const words = pdfWords(Buffer.from(await pdf.body())).words;
  const x = (t: string) => words.find((q) => q.text === t)!.x0;
  const gap12 = x("KOLDUA") - x("KOLSATU"), gap23 = x("KOLTIGA") - x("KOLDUA");
  expect(gap12).toBeGreaterThan(gap23 * 1.3);
  const contentW = gap12 / (w[0]! / 100);
  expect(Math.abs(gap23 - contentW * (w[1]! / 100))).toBeLessThan(3);              // editor = PDF

  // tambah kolom: lebar kustom dijaga (kolom acuan dibelah dua), lalu hapus kolom: diskalakan kembali ke 100
  await cells(page, 0).nth(1).click();
  await btn(page, "Tambah kolom").click();
  await saved(page);
  await expect.poll(async () => (await tableJson())?.colWidths?.length ?? 0, { timeout: 10_000 }).toBe(4);
  const w4 = (await tableJson())!.colWidths!;
  expect(Math.round(w4.reduce((a, b) => a + b, 0) * 10) / 10).toBe(100);
  expect(w4[0]).toBeCloseTo(w[0]!, 0);
  await btn(page, "Hapus kolom").click();
  await saved(page);
  await expect.poll(async () => (await tableJson())?.colWidths?.length ?? 0, { timeout: 10_000 }).toBe(3);
  await ctx.close();
});

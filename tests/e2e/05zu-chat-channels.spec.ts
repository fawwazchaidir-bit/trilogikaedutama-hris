/**
 * Kanal terbatas di Obrolan (browser): Manajer membuat kanal dengan memilih anggota; yang bukan anggota tidak melihatnya sama sekali; pengelola menambah/mengeluarkan
 * anggota; arsip dan pulihkan lewat tombol; HR mengelola kanal Manajer tanpa menjadi anggota; Staf tidak punya tombol dan API-nya ditolak.
 * Berjalan SEBELUM 06-stage2 (2FA pada akun HR/Direktur) — karena itu berawalan 05zu. Pemulihan di akhir: tingkat Citra kembali Staf.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { E2E_PASSWORD, USERS, isoDatePlus, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
let hr: APIRequestContext;
let citraEmpId = "";
let roomId = "";
const NAME = "Tim Pelatihan E2E";

async function session(email: string): Promise<APIRequestContext> {
  const c = await pwRequest.newContext({ baseURL: base });
  const res = await c.post("/api/auth/login", { data: { email, password: E2E_PASSWORD }, headers: { origin: base } });
  expect(res.status(), `login ${email}`).toBe(200);
  return c;
}
const send = (c: APIRequestContext, method: "post" | "patch" | "delete", url: string, data?: unknown) =>
  c[method](url, { data, headers: { origin: base }, failOnStatusCode: false });
async function as(browser: Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await login(page, email);
  await menuLink(page, /Obrolan/).click();
  await expect(page.getByRole("heading", { name: "Obrolan" })).toBeVisible();
  return { page, close: () => ctx.close() };
}
const sidebar = (p: Page) => p.getByRole("complementary", { name: "Daftar ruang obrolan" });
/** Tombol "Tutup" di kaki dialog Kelola kanal (bukan ikon X di kepala dialog atau tombol tutup toast). */
const closeManage = (p: Page) => p.getByRole("dialog", { name: "Kelola kanal" }).getByText("Tutup", { exact: true }).click();
const thread = (p: Page) => p.getByRole("region", { name: new RegExp(`Percakapan ${NAME}`) });

test.beforeAll(async ({ baseURL }) => {
  base = new URL(baseURL!).origin;
  hr = await session(USERS.hr);
  const opts = (await (await hr.get("/api/employees/options")).json()).data as { id: string; fullName: string }[];
  citraEmpId = opts.find((o) => o.fullName.startsWith("Citra"))!.id;
  const res = await send(hr, "post", `/api/employees/${citraEmpId}/org`, { jobLevel: "MANAGER", effectiveFrom: isoDatePlus(0), note: "Uji kanal terbatas E2E" });
  expect(res.status(), await res.text()).toBeLessThan(300);
});
test.afterAll(async () => {
  await send(hr, "post", `/api/employees/${citraEmpId}/org`, { jobLevel: "STAFF", effectiveFrom: isoDatePlus(0), note: "Pemulihan setelah uji kanal terbatas E2E" });
  await hr.dispose();
});

test("Staf tidak memiliki tombol Kanal baru / Kelola kanal dan API pengelolaan kanal menolaknya", async ({ browser }) => {
  const { page, close } = await as(browser, USERS.budi);
  await expect(page.getByTestId("channel-new")).toHaveCount(0);
  await expect(page.getByTestId("channel-manage")).toHaveCount(0);
  expect((await page.request.get("/api/chat/channels")).status()).toBe(403);
  expect((await send(page.request, "post", "/api/chat/channels", { name: "Coba Staf" })).status()).toBe(403);
  await close();
});

test("Manajer membuat kanal dengan memilih anggota: kanal terbatas muncul bagi pembuat dan anggota terpilih saja", async ({ browser }) => {
  const citra = await as(browser, USERS.citra);
  await citra.page.getByTestId("channel-new").click();
  await expect(citra.page.getByRole("heading", { name: "Kanal baru" })).toBeVisible();
  await expect(citra.page.getByText("Kanal ini hanya terlihat oleh anggotanya")).toBeVisible();
  await citra.page.getByTestId("channel-name").fill(NAME);
  await citra.page.getByTestId("member-search").fill("Ayu");
  await citra.page.getByRole("button", { name: /^Pilih Ayu/ }).click();
  await expect(citra.page.getByTestId("picked-members")).toContainText("Ayu");
  await citra.page.getByTestId("channel-create").click();
  await expect(thread(citra.page)).toBeVisible();
  await expect(thread(citra.page).getByText("Kanal terbatas · 2 anggota")).toBeVisible();
  await expect(thread(citra.page).getByText(/hanya dapat dibaca anggotanya/)).toBeVisible();
  roomId = new URL(citra.page.url()).searchParams.get("room")!;
  expect(roomId).toMatch(/[0-9a-f-]{36}/);
  await expect(sidebar(citra.page).getByRole("img", { name: "Kanal terbatas" })).toBeVisible();
  const composer = citra.page.getByLabel("Tulis pesan");
  await composer.fill("Rapat tim jam 10 di ruang A");
  await composer.press("Enter");
  await expect(thread(citra.page).getByText("Rapat tim jam 10 di ruang A")).toBeVisible();
  await citra.close();

  const ayu = await as(browser, USERS.ayu);
  await expect(sidebar(ayu.page).getByRole("button", { name: new RegExp(NAME) })).toBeVisible();
  await sidebar(ayu.page).getByRole("button", { name: new RegExp(NAME) }).click();
  await expect(thread(ayu.page).getByText("Rapat tim jam 10 di ruang A")).toBeVisible();
  await expect(ayu.page.getByTestId("channel-new")).toHaveCount(0);      // Ayu anggota biasa: hanya melihat, tidak mengelola
  await ayu.close();

  const budi = await as(browser, USERS.budi);                           // bukan anggota
  await expect(sidebar(budi.page).getByRole("button", { name: new RegExp(NAME) })).toHaveCount(0);
  expect((await budi.page.request.get(`/api/chat/rooms/${roomId}`)).status()).toBe(404);
  expect((await budi.page.request.get(`/api/chat/rooms/${roomId}/messages`)).status()).toBe(404);
  expect((await send(budi.page.request, "post", `/api/chat/rooms/${roomId}/messages`, { body: "ikut ya", clientMsgId: crypto.randomUUID() })).status()).toBe(404);
  await budi.page.goto(`/obrolan?room=${roomId}`);
  await expect(budi.page.getByText(/tidak ditemukan atau Anda tidak lagi menjadi anggotanya/)).toBeVisible();
  await budi.close();
});

test("pengelola menambah dan mengeluarkan anggota: anggota baru melihat kanal dan riwayatnya; yang dikeluarkan kehilangan kanal", async ({ browser }) => {
  const citra = await as(browser, USERS.citra);
  await sidebar(citra.page).getByRole("button", { name: new RegExp(NAME) }).click();
  await thread(citra.page).getByRole("button", { name: "Kelola kanal" }).click();
  await citra.page.getByRole("menuitem", { name: "Kelola anggota" }).click();
  await expect(citra.page.getByRole("heading", { name: `Anggota kanal #${NAME}` })).toBeVisible();
  const members = citra.page.getByTestId("channel-members");
  await expect(members.getByText("Pembuat")).toBeVisible();
  await citra.page.getByTestId("member-search").fill("Budi");
  await citra.page.getByRole("button", { name: /^Pilih Budi/ }).click();
  await citra.page.getByTestId("members-add").click();
  await expect(members.getByText(/Budi/)).toBeVisible();
  await expect(thread(citra.page).getByText("Kanal terbatas · 3 anggota")).toBeVisible();

  const budi = await as(browser, USERS.budi);
  await expect(sidebar(budi.page).getByRole("button", { name: new RegExp(NAME) })).toBeVisible();
  await sidebar(budi.page).getByRole("button", { name: new RegExp(NAME) }).click();
  await expect(thread(budi.page).getByText("Rapat tim jam 10 di ruang A")).toBeVisible();    // riwayat terbaca

  citra.page.once("dialog", (d) => void d.accept());
  await citra.page.getByRole("button", { name: /^Keluarkan Budi/ }).click();
  await expect(members.getByText(/Budi/)).toHaveCount(0);
  await expect(citra.page.getByRole("button", { name: /^Keluarkan Citra/ })).toHaveCount(0);   // pembuat tidak dapat dikeluarkan
  await budi.page.reload();
  await expect(sidebar(budi.page).getByRole("button", { name: new RegExp(NAME) })).toHaveCount(0);
  await budi.close();
  await citra.close();
});

test("Arsipkan dan Pulihkan lewat tombol: kanal hilang dari daftar anggota saat diarsipkan dan kembali saat dipulihkan", async ({ browser }) => {
  const citra = await as(browser, USERS.citra);
  const ayu = await as(browser, USERS.ayu);
  await expect(sidebar(ayu.page).getByRole("button", { name: new RegExp(NAME) })).toBeVisible();

  await citra.page.getByTestId("channel-manage").click();
  const row = citra.page.getByTestId("manage-tim-pelatihan-e2e");
  await expect(row).toContainText("2 anggota");
  citra.page.once("dialog", (d) => void d.accept());
  await row.getByRole("button", { name: `Arsipkan kanal ${NAME}` }).click();
  await expect(citra.page.getByTestId("archived-channels").getByText(`#${NAME}`)).toBeVisible();
  await expect(citra.page.getByTestId("archived-channels").getByRole("button", { name: `Pulihkan kanal ${NAME}` })).toBeVisible();
  await closeManage(citra.page);
  await expect(sidebar(citra.page).getByRole("button", { name: new RegExp(NAME) })).toHaveCount(0);
  await ayu.page.reload();
  await expect(sidebar(ayu.page).getByRole("button", { name: new RegExp(NAME) })).toHaveCount(0);   // anggota tidak melihat kanal terarsip

  await citra.page.getByTestId("channel-manage").click();
  await citra.page.getByRole("button", { name: `Pulihkan kanal ${NAME}` }).click();
  await expect(citra.page.getByTestId("archived-channels").getByText("Tidak ada kanal yang diarsipkan.")).toBeVisible();
  await closeManage(citra.page);
  await expect(sidebar(citra.page).getByRole("button", { name: new RegExp(NAME) })).toBeVisible();
  await ayu.page.reload();
  await expect(sidebar(ayu.page).getByRole("button", { name: new RegExp(NAME) })).toBeVisible();
  await ayu.close();
  await citra.close();
});

test("HR mengelola kanal Manajer tanpa menjadi anggota: tidak ada di daftar ruangnya, tetapi ada di Kelola kanal dan dapat diarsipkan; kanal Umum tidak dapat dikelola", async ({ browser }) => {
  const h = await as(browser, USERS.hr);
  await expect(sidebar(h.page).getByRole("button", { name: new RegExp(NAME) })).toHaveCount(0);
  expect((await h.page.request.get(`/api/chat/rooms/${roomId}`)).status()).toBe(404);   // tidak membaca isi tanpa menjadi anggota
  await h.page.getByTestId("channel-manage").click();
  const row = h.page.getByTestId("manage-tim-pelatihan-e2e");
  await expect(row).toBeVisible();
  await expect(h.page.getByTestId("manage-umum")).toContainText("tidak dapat diarsipkan");
  await expect(h.page.getByTestId("manage-umum").getByRole("button")).toHaveCount(0);
  h.page.once("dialog", (d) => void d.accept());
  await row.getByRole("button", { name: `Arsipkan kanal ${NAME}` }).click();
  await expect(h.page.getByTestId("archived-channels").getByText(`#${NAME}`)).toBeVisible();   // dibiarkan diarsipkan: tidak mengganggu spesifikasi lain
  await h.close();
});

test("Direktur memeriksa kanal terbatas tanpa ditambahkan sebagai anggota: baca-saja, tidak ada pemberitahuan, tercatat di Audit Log", async ({ browser }) => {
  const d = await as(browser, USERS.pimpinan);
  await expect(sidebar(d.page).getByRole("button", { name: new RegExp(NAME) })).toHaveCount(0);     // bukan anggota → tidak ada di daftar ruangnya
  await d.page.goto("/obrolan/pemeriksaan");
  await expect(d.page.getByRole("heading", { name: "Pemeriksaan Obrolan" })).toBeVisible();
  await d.page.getByRole("link", { name: new RegExp(`# ${NAME}`) }).click();
  await expect(d.page.getByText(/Anda membuka kanal terbatas ini sebagai Direktur untuk pemeriksaan/)).toBeVisible();
  await expect(d.page.getByRole("log", { name: "Pesan" }).getByText("Rapat tim jam 10 di ruang A")).toBeVisible();
  await expect(d.page.getByLabel("Tulis pesan")).toHaveCount(0);                                  // baca-saja
  const post = await d.page.request.post(`/api/chat/rooms/${roomId}/messages`, { data: { body: "Direktur menulis", clientMsgId: crypto.randomUUID() }, headers: { origin: base } });
  expect(post.status()).toBe(403);
  await d.page.goto("/audit-log");
  await expect(d.page.getByText(new RegExp(`Direktur membuka kanal terbatas "${NAME}" untuk pemeriksaan`)).first()).toBeVisible();
  await d.close();
  // Tidak ditambahkan sebagai anggota: pengelola (HR) tetap melihat jumlah anggota yang sama dan Direktur tidak ada di dalamnya.
  const members = await (await hr.get(`/api/chat/channels/${roomId}/members`)).json();
  expect(JSON.stringify(members)).not.toContain("Rudi Hartono");
});

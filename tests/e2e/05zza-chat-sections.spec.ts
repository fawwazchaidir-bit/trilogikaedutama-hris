/**
 * Daftar ruang Obrolan dapat diringkas per kelompok (Kanal / Penugasan / Japri): tombol judul kelompok, lencana belum-dibaca tetap terlihat saat diringkas,
 * pilihan diingat setelah muat ulang, pencarian membuka semua kelompok, dan ruang yang sedang dibuka tetap tampil walau kelompoknya diringkas.
 * Pemakai uji: Budi mengirim pesan ke Citra lewat API (japri), lalu Citra membuka Obrolan di peramban.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { E2E_PASSWORD, USERS, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
let budi: APIRequestContext;
let citra: APIRequestContext;
let dmRoomId = "";
let budiName = "";

async function session(email: string): Promise<APIRequestContext> {
  const c = await pwRequest.newContext({ baseURL: base });
  const res = await c.post("/api/auth/login", { data: { email, password: E2E_PASSWORD }, headers: { origin: base } });
  expect(res.status(), `login ${email}`).toBe(200);
  return c;
}
const post = (c: APIRequestContext, url: string, data: unknown) => c.post(url, { data, headers: { origin: base }, failOnStatusCode: false });
const sidebar = (p: Page) => p.getByRole("complementary", { name: "Daftar ruang obrolan" });
const toggle = (p: Page, kind: "CHANNEL" | "SUBJECT" | "DIRECT") => p.getByTestId(`section-toggle-${kind}`);
/** Baris japri dengan Budi — dibatasi pada daftar Japri karena nama Budi juga muncul di pratinjau baris kanal (mis. "Umum"). */
const dmRow = (p: Page) => p.locator("#obrolan-section-direct").getByRole("button", { name: new RegExp(`^${budiName}`) });
async function openChat(browser: Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await login(page, USERS.citra);
  await menuLink(page, /Obrolan/).click();
  await expect(page.getByRole("heading", { name: "Obrolan" })).toBeVisible();
  return { page, close: () => ctx.close() };
}

test.beforeAll(async ({ baseURL }) => {
  base = new URL(baseURL!).origin;
  budi = await session(USERS.budi);
  citra = await session(USERS.citra);
  const dir = (await (await budi.get("/api/chat/directory?q=Citra")).json()).data as { userId: string; name: string }[];
  const citraUserId = dir.find((d) => d.name.startsWith("Citra"))!.userId;
  const room = (await (await post(budi, "/api/chat/direct", { userId: citraUserId })).json()).data as { id: string };
  dmRoomId = room.id;
  const res = await post(budi, `/api/chat/rooms/${dmRoomId}/messages`, { body: "Uji ringkas daftar ruang", clientMsgId: crypto.randomUUID() });
  expect(res.status(), await res.text()).toBeLessThan(300);
  const mine = (await (await citra.get("/api/chat/rooms")).json()).data as { id: string; title: string }[];
  budiName = mine.find((r) => r.id === dmRoomId)!.title;
  expect(budiName).toBeTruthy();
});
test.afterAll(async () => { await budi.dispose(); await citra.dispose(); });

test("setiap kelompok punya tombol judul dan bawaannya terbuka", async ({ browser }) => {
  const { page, close } = await openChat(browser);
  const sb = sidebar(page);
  await expect(toggle(page, "CHANNEL")).toHaveAttribute("aria-expanded", "true");
  await expect(toggle(page, "DIRECT")).toHaveAttribute("aria-expanded", "true");
  await expect(sb.getByRole("button", { name: /Umum/ })).toBeVisible();
  await expect(dmRow(page)).toBeVisible();
  await close();
});

test("meringkas Japri menyembunyikan baris tetapi lencana belum dibaca tetap tampil; kelompok lain tidak terpengaruh; pilihan diingat setelah muat ulang", async ({ browser }) => {
  const { page, close } = await openChat(browser);
  const sb = sidebar(page);
  const rooms = (await (await citra.get("/api/chat/rooms")).json()).data as { kind: string; unread: number }[];
  const expectedUnread = rooms.filter((r) => r.kind === "DIRECT").reduce((a, r) => a + r.unread, 0);
  expect(expectedUnread, "Budi baru mengirim pesan, jadi ada japri belum dibaca").toBeGreaterThan(0);

  await toggle(page, "DIRECT").click();
  await expect(toggle(page, "DIRECT")).toHaveAttribute("aria-expanded", "false");
  await expect(dmRow(page)).toHaveCount(0);
  await expect(page.getByTestId("section-unread-DIRECT")).toHaveText(String(expectedUnread));
  await expect(toggle(page, "CHANNEL")).toHaveAttribute("aria-expanded", "true");
  await expect(sb.getByRole("button", { name: /Umum/ })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Obrolan" })).toBeVisible();
  await expect(toggle(page, "DIRECT")).toHaveAttribute("aria-expanded", "false");
  await expect(dmRow(page)).toHaveCount(0);
  await expect(page.getByTestId("section-unread-DIRECT")).toHaveText(String(expectedUnread));

  await toggle(page, "DIRECT").click(); // buka kembali
  await expect(toggle(page, "DIRECT")).toHaveAttribute("aria-expanded", "true");
  await expect(dmRow(page)).toBeVisible();
  await expect(page.getByTestId("section-unread-DIRECT")).toHaveCount(0); // terbuka → lencana kelompok tidak dipakai (lencana ada di baris)
  await close();
});

test("saat mencari semua kelompok terbuka walau diringkas; setelah pencarian dihapus kembali ringkas", async ({ browser }) => {
  const { page, close } = await openChat(browser);
  await toggle(page, "DIRECT").click();
  await expect(dmRow(page)).toHaveCount(0);

  const search = page.getByLabel("Cari ruang");
  await search.fill(budiName.slice(0, 4));
  await expect(dmRow(page)).toBeVisible();
  await expect(toggle(page, "DIRECT")).toHaveAttribute("aria-expanded", "true");
  await expect(toggle(page, "DIRECT")).toBeDisabled();

  await search.fill("");
  await expect(toggle(page, "DIRECT")).toBeEnabled();
  await expect(toggle(page, "DIRECT")).toHaveAttribute("aria-expanded", "false");
  await expect(dmRow(page)).toHaveCount(0);
  await close();
});

test("ruang yang sedang dibuka tetap tampil walau kelompoknya diringkas, dan tombol judul memakai teks yang jelas untuk pembaca layar", async ({ browser }) => {
  const { page, close } = await openChat(browser);
  await dmRow(page).click();
  await expect(page.getByRole("heading", { name: budiName })).toBeVisible();

  await toggle(page, "DIRECT").click();
  await expect(toggle(page, "DIRECT")).toHaveAttribute("aria-expanded", "false");
  const row = dmRow(page);
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(toggle(page, "DIRECT")).toHaveAttribute("aria-controls", "obrolan-section-direct");
  await expect(toggle(page, "DIRECT")).toHaveAccessibleName(/Japri/);
  await close();
});

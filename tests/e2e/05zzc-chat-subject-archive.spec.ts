/**
 * Arsip utas penugasan (browser): Direktur mengarsipkan lewat dialog "Kelola penugasan" (banyak sekaligus) dan lewat menu header utas; utas hilang dari daftar semua peserta,
 * "Diskusi" memberi pesan jelas; Direktur memulihkan; karyawan dan HR tidak melihat tombol dan API-nya menolak.
 */
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { E2E_PASSWORD, USERS, isoDatePlus, issueAssignmentViaLetters, login, menuLink } from "./helpers";

test.describe.configure({ mode: "serial" });

let base = "";
let hr: APIRequestContext, dir: APIRequestContext, budi: APIRequestContext;
let number = "", roomId = "", letterAssignmentId = "";

async function session(email: string): Promise<APIRequestContext> {
  const c = await pwRequest.newContext({ baseURL: base });
  const res = await c.post("/api/auth/login", { data: { email, password: E2E_PASSWORD }, headers: { origin: base } });
  expect(res.status(), `login ${email}`).toBe(200);
  return c;
}
const post = (c: APIRequestContext, url: string, data?: unknown) => c.post(url, { data, headers: { origin: base }, failOnStatusCode: false });
const patch = (c: APIRequestContext, url: string, data?: unknown) => c.patch(url, { data, headers: { origin: base }, failOnStatusCode: false });
const roomsOf = async (c: APIRequestContext) => ((await (await c.get("/api/chat/rooms")).json()).data as { id: string }[]).map((r) => r.id);
async function openChat(browser: Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  page.on("dialog", (d) => void d.accept());                                   // konfirmasi window.confirm
  await login(page, email);
  await menuLink(page, /Obrolan/).click();
  await expect(page.getByRole("heading", { name: "Obrolan" })).toBeVisible();
  return { page, close: () => ctx.close() };
}

test.beforeAll(async ({ baseURL }) => {
  base = new URL(baseURL!).origin;
  hr = await session(USERS.hr); dir = await session(USERS.pimpinan); budi = await session(USERS.budi);
  const opts = (await (await hr.get("/api/employees/options")).json()).data as { id: string; fullName: string }[];
  const budiEmp = opts.find((o) => o.fullName.startsWith("Budi"))!.id;
  const day = isoDatePlus(6);
  const l = await issueAssignmentViaLetters(hr, dir, base, { purpose: "Pendampingan uji arsip utas (E2E)", destination: "Surakarta", startDate: day, endDate: day, assignees: [{ employeeId: budiEmp, dailyRate: 300000 }] });
  number = l.number; letterAssignmentId = l.id;
  const r = await post(budi, "/api/chat/subjects", { type: "ASSIGNMENT_LETTER", id: letterAssignmentId });
  expect(r.status(), await r.text()).toBeLessThan(300);
  roomId = ((await r.json()).data as { id: string }).id;
  expect(await roomsOf(budi)).toContain(roomId);
});
test.afterAll(async () => { await hr.dispose(); await dir.dispose(); await budi.dispose(); });

test("karyawan dan HR tidak melihat tombol Kelola penugasan, dan API arsip menolak mereka", async ({ browser }) => {
  for (const email of [USERS.budi, USERS.hr]) {
    const { page, close } = await openChat(browser, email);
    await expect(page.getByTestId("subjects-manage")).toHaveCount(0);
    await close();
  }
  expect((await patch(budi, "/api/chat/subjects/archive", { ids: [roomId], archived: true })).status()).toBe(403);
  expect((await patch(hr, "/api/chat/subjects/archive", { ids: [roomId], archived: true })).status()).toBe(403);
  expect((await budi.get("/api/chat/subjects/manage")).status()).toBe(403);
});

test("Direktur mengarsipkan lewat dialog Kelola penugasan: utas hilang dari daftar peserta; Diskusi memberi pesan jelas; pemulihan mengembalikannya", async ({ browser }) => {
  const d = await openChat(browser, USERS.pimpinan);
  await d.page.getByTestId("subjects-manage").click();
  const dlg = d.page.getByRole("dialog", { name: "Kelola penugasan" });
  await expect(dlg).toBeVisible();
  await dlg.getByTestId("subjects-search").fill(number.split("/")[0]!);
  const row = dlg.getByTestId(`subject-row-${roomId}`);
  await expect(row).toBeVisible();
  await row.getByRole("checkbox").check();
  await dlg.getByTestId("subjects-archive").click();
  await expect(dlg.getByTestId("subjects-tab-archived")).toContainText("(1)", { timeout: 10_000 });
  expect(await roomsOf(budi)).not.toContain(roomId);                                   // hilang dari daftar peserta
  const diskusi = await post(budi, "/api/chat/subjects", { type: "ASSIGNMENT_LETTER", id: letterAssignmentId });
  expect(diskusi.status()).toBe(409);
  expect(await diskusi.text()).toMatch(/diarsipkan oleh Direktur/);

  await dlg.getByTestId("subjects-tab-archived").click();
  await dlg.getByTestId("subjects-search").fill(number.split("/")[0]!);
  await dlg.getByTestId(`subject-row-${roomId}`).getByRole("checkbox").check();
  await dlg.getByTestId("subjects-restore").click();
  await expect(dlg.getByTestId("subjects-tab-active")).toContainText("(", { timeout: 10_000 });
  await expect.poll(async () => (await roomsOf(budi)).includes(roomId), { timeout: 10_000 }).toBe(true);
  await d.close();
});

test("menu header utas: Direktur mengarsipkan dari dalam utas; utas ditutup dan hilang dari daftar", async ({ browser }) => {
  const dr = await post(dir, "/api/chat/subjects", { type: "ASSIGNMENT_LETTER", id: letterAssignmentId });   // Direktur menjadi peserta utas
  expect(dr.status()).toBeLessThan(300);
  const d = await openChat(browser, USERS.pimpinan);
  await d.page.goto(`/obrolan?room=${roomId}`);
  await expect(d.page.getByRole("heading", { name: new RegExp(`Surat Tugas ${number.replace(/\//g, "\\/")}`) })).toBeVisible();
  await d.page.getByRole("button", { name: "Kelola utas" }).click();
  await d.page.getByRole("menuitem", { name: "Arsipkan utas" }).click();
  await expect.poll(async () => (await roomsOf(budi)).includes(roomId), { timeout: 10_000 }).toBe(false);
  await expect(d.page.getByRole("heading", { name: new RegExp(`Surat Tugas ${number.replace(/\//g, "\\/")}`) })).toHaveCount(0);
  // pulihkan agar tidak mengganggu spesifikasi lain
  expect((await patch(dir, "/api/chat/subjects/archive", { ids: [roomId], archived: false })).status()).toBe(200);
  await d.close();
});

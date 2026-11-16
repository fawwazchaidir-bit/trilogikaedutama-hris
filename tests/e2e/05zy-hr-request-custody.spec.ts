/**
 * Pengajuan akun HR hanya diputuskan Direktur — di browser dan API. HR melihat "Hanya Direktur" pada baris pengajuan HR (cuti, lembur) tanpa tombol; API menolak 403;
 * Direktur dapat menyetujui. Pengajuan karyawan biasa tetap dapat diproses HR. Berjalan SEBELUM 06-stage2 (2FA pada akun HR/Direktur) — karena itu berawalan 05zy.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { USERS, login, menuLink, workdayPlus } from "./helpers";

test.describe.configure({ mode: "serial" });

async function as(browser: Browser, email: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, email);
  return { page, close: () => ctx.close() };
}
const post = (page: Page, path: string, data: unknown) => page.request.post(path, { data, headers: { origin: new URL(page.url()).origin } });

let leaveId = "";
let overtimeId = "";

test("HR mengajukan cuti & lembur: di halaman HR barisnya hanya berisi 'Hanya Direktur' (tanpa Setujui/Tolak); API menolak HR 403", async ({ browser }) => {
  const hr = await as(browser, USERS.hr);
  const day = workdayPlus(90);
  const l = await post(hr.page, "/api/leaves", { type: "IZIN", startDate: day, endDate: day, dayPart: "FULL", reason: "Urusan keluarga HR (uji E2E)" });
  expect(l.status(), await l.text()).toBe(201);
  leaveId = (await l.json()).data.id as string;
  const o = await post(hr.page, "/api/overtime", { date: workdayPlus(-1), startTime: "16:00", minutes: 90, reason: "Menutup laporan bulanan HR (uji E2E)" });
  expect(o.status(), await o.text()).toBe(201);
  overtimeId = (await o.json()).data.id as string;

  await menuLink(hr.page, /Pengajuan & Cuti/).click();
  await expect(hr.page.getByRole("button", { name: /Setujui pengajuan Maya Anggraini/ })).toHaveCount(0);
  await expect(hr.page.getByText("Hanya Direktur").first()).toBeVisible();
  await menuLink(hr.page, /Pengajuan Lembur/).click();
  await expect(hr.page.getByRole("button", { name: /Setujui lembur Maya Anggraini/ })).toHaveCount(0);
  await expect(hr.page.getByText("Hanya Direktur").first()).toBeVisible();

  const r1 = await post(hr.page, `/api/leaves/${leaveId}/review`, { decision: "APPROVE" });
  expect(r1.status()).toBe(403);
  expect((await r1.json()).error.message).toMatch(/hanya dapat diputuskan oleh Direktur/);
  const r2 = await post(hr.page, `/api/overtime/${overtimeId}/review`, { decision: "APPROVE" });
  expect(r2.status()).toBe(403);
  await hr.close();
});

test("Direktur menyetujui pengajuan cuti HR di browser dan lembur HR lewat API; status berubah", async ({ browser }) => {
  const dir = await as(browser, USERS.pimpinan);
  await menuLink(dir.page, /Pengajuan & Cuti/).click();
  await dir.page.getByRole("button", { name: /Setujui pengajuan Maya Anggraini/ }).first().click();
  await dir.page.getByRole("button", { name: "Setujui", exact: true }).click();
  await expect(dir.page.getByText("Pengajuan disetujui.")).toBeVisible();
  const o = await post(dir.page, `/api/overtime/${overtimeId}/review`, { decision: "APPROVE", approvedMinutes: 60 });
  expect(o.status(), await o.text()).toBe(200);
  await dir.close();

  const hr = await as(browser, USERS.hr);
  const mine = (await (await hr.page.request.get("/api/leaves/mine")).json()).data as { id: string; status: string }[];
  expect(mine.find((x) => x.id === leaveId)?.status).toBe("APPROVED");
  await hr.close();
});

test("regresi: HR tetap dapat menyetujui pengajuan cuti karyawan biasa", async ({ browser }) => {
  const budi = await as(browser, USERS.budi);
  const day = workdayPlus(95);
  const s = await post(budi.page, "/api/leaves", { type: "IZIN", startDate: day, endDate: day, dayPart: "FULL", reason: "Urusan keluarga (uji E2E)" });
  expect(s.status(), await s.text()).toBe(201);
  const id = (await s.json()).data.id as string;
  await budi.close();
  const hr = await as(browser, USERS.hr);
  const r = await post(hr.page, `/api/leaves/${id}/review`, { decision: "APPROVE" });
  expect(r.status(), await r.text()).toBe(200);
  await hr.close();
});

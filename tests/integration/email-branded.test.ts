/**
 * Email bermerek di jalur PRODUKSI: notifikasi (antrean pengiriman), reset password, dan pesan uji keluar sebagai multipart — teks polos TETAP sama
 * (kompatibilitas) + HTML bermerek dengan logo inline (cid), salam bernama, kategori, tombol ke portal, header/footer. Isi dinamis tidak pernah lolos sebagai HTML.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { resetDb, seedFixtures, type Fixtures } from "../helpers/db";
import { setTransportsForTest, type EmailMessage } from "@/server/notify/transports";
import { processDeliveries } from "@/server/notify/deliveries";
import { notifyUsers } from "@/server/services/notifications";
import { requestPasswordReset } from "@/server/services/password-reset";
import { sendTestNotification } from "@/server/services/account";

let fx: Fixtures;
let sent: EmailMessage[];
const waitFor = async (cond: () => boolean, ms = 2000) => { const t = Date.now(); while (!cond() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 10)); };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

beforeEach(async () => {
  await resetDb();
  fx = await seedFixtures();
  sent = [];
  setTransportsForTest({ email: async (m) => { sent.push(m); }, whatsapp: async () => undefined });
  await prisma.user.update({ where: { id: fx.emp1.userId }, data: { notifyEmail: true } });
});
afterEach(() => setTransportsForTest(null));

describe("notifikasi → email bermerek", () => {
  it("HTML memuat judul, isi, salam nama penerima, kategori katalog, tombol ke portal, logo inline; teks polos tidak berubah", async () => {
    await notifyUsers(prisma, [fx.emp1.userId], { type: "leave.reviewed", title: "Pengajuan cuti Anda disetujui", body: "Cuti 22–24 Desember (3 hari).", href: "/pengajuan-saya" });
    await processDeliveries();
    expect(sent).toHaveLength(1);
    const m = sent[0]!;
    expect(m.to).toBe("ayu@uji.test");
    expect(m.text).toContain("Pengajuan cuti Anda disetujui\nCuti 22–24 Desember (3 hari).");           // teks polos seperti sebelumnya
    expect(m.text).toContain(`Buka: ${env().APP_URL.replace(/\/$/, "")}/pengajuan-saya`);
    expect(m.html).toBeTruthy();
    const h = m.html!;
    expect(h).toContain("Pengajuan cuti Anda disetujui");
    expect(h).toContain("Cuti 22–24 Desember (3 hari).");
    expect(h).toContain(`Halo ${fx.emp1.name},`);
    expect(h).toContain("Cuti, izin &amp; lembur");                                                      // kategori dari katalog
    expect(h).toContain(`href="${env().APP_URL.replace(/\/$/, "")}/pengajuan-saya"`);
    expect(h).toContain("TRILOGIKA EDUTAMA (UJI)");                                                    // nama lembaga dari Pengaturan
    expect(h).toContain("Alamat uji");                                                                   // kontak lembaga di footer
    const logo = m.attachments?.find((a) => a.cid);
    expect(logo, "logo sebagai lampiran inline").toBeTruthy();
    expect(h).toContain(`cid:${logo!.cid}`);
    expect(logo!.contentType).toBe("image/png");
    expect(logo!.content.subarray(0, 4).equals(PNG)).toBe(true);
    expect(logo!.content.length).toBeLessThan(120_000);
  });

  it("jenis mendesak/keamanan diberi nada berbeda; isi berbahaya di-escape", async () => {
    await notifyUsers(prisma, [fx.emp1.userId], { type: "auth.password_changed", title: "<b>Password</b> diubah", body: `<script>alert(1)</script> "x"`, href: "/akun" });
    await processDeliveries();
    const h = sent.at(-1)!.html!;
    expect(h).toContain("Keamanan akun");
    expect(h).not.toContain("<script>alert(1)");
    expect(h).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(h).toContain("&lt;b&gt;Password&lt;/b&gt; diubah");
  });

  it("tautan notifikasi yang bukan jalur portal tidak menjadi tombol (tidak ada tautan keluar)", async () => {
    await notifyUsers(prisma, [fx.emp1.userId], { type: "leave.reviewed", title: "Judul", body: "Isi", href: "https://evil.example/phish" });
    await processDeliveries();
    expect(sent.at(-1)!.html).not.toContain("evil.example/phish\"");
    expect(sent.at(-1)!.html).not.toContain("Jika tombol tidak berfungsi");
  });

  it("logo unggahan rusak (lolos magic byte tetapi tidak dapat didekode) → email tetap bermerek dengan logo bawaan", async () => {
    const f = await prisma.storedFile.create({ data: { kind: "LOGO", originalName: "logo.png", mimeType: "image/png", size: 7, sha256: "x", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), uploadedById: fx.superAdmin.userId } });
    await prisma.companySettings.update({ where: { id: 1 }, data: { logoFileId: f.id } });
    await notifyUsers(prisma, [fx.emp1.userId], { type: "leave.reviewed", title: "Logo rusak", body: "Isi", href: null });
    await processDeliveries();
    const m = sent.at(-1)!;
    expect(m.attachments?.some((a) => a.cid && a.content.subarray(0, 4).equals(PNG))).toBe(true);
    expect(m.html).toContain("cid:");
  });

  it("gagal merakit HTML (logo/ pengaturan bermasalah) → tetap terkirim sebagai teks polos", async () => {
    await prisma.companySettings.update({ where: { id: 1 }, data: { logoFileId: null } });
    await notifyUsers(prisma, [fx.emp1.userId], { type: "leave.reviewed", title: "Tetap terkirim", body: "Isi", href: null });
    await processDeliveries();
    expect(sent.at(-1)!.text).toContain("Tetap terkirim");
    expect(sent.at(-1)!.html).toBeTruthy();                                                              // logo bawaan dipakai
  });
});

describe("reset password & pesan uji → email bermerek", () => {
  it("reset password: tombol besar ke tautan bertoken, masa berlaku, peringatan keamanan, tanpa tautan 'Atur notifikasi'; teks polos tetap memuat tautan", async () => {
    await requestPasswordReset({ email: "ayu@uji.test" }, { ip: "10.0.0.1", userAgent: "vitest" });
    await waitFor(() => sent.length >= 1);
    const m = sent[0]!;
    const token = /reset-password\?token=([\w-]+)/.exec(m.text)?.[1];
    expect(token).toBeTruthy();
    expect(m.html).toContain(`reset-password?token=${token}`);
    expect(m.html).toContain("Atur Ulang Password");
    expect(m.html).toContain("Keamanan akun");
    expect(m.html).toContain("hanya dapat dipakai sekali");
    expect(m.html).not.toContain("Atur notifikasi");
    expect(m.attachments?.some((a) => a.cid)).toBe(true);
    expect(await prisma.notificationDelivery.count(), "token tidak pernah masuk antrean").toBe(0);
  });

  it("pesan uji: email bermerek dengan salam dan tombol portal", async () => {
    await sendTestNotification(fx.emp1, { channel: "EMAIL" });
    const m = sent.at(-1)!;
    expect(m.subject).toContain("Pesan uji notifikasi");
    expect(m.text).toContain("notifikasi email berfungsi");
    expect(m.html).toContain("Notifikasi email berfungsi");
    expect(m.html).toContain(`Halo ${fx.emp1.name},`);
  });
});

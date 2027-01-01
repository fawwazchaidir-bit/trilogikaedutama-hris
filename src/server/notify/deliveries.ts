import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { PushGoneError } from "@/lib/webpush";
import { emailAvailable, pushAvailable, sendEmail, sendPush, sendWhatsapp, whatsappAvailable } from "./transports";
import { buildNotificationEmail } from "./email-builder";
import { desktopGate, emailGate } from "../services/notification-prefs";
import { typeDef } from "@/lib/notification-catalog";

type Db = Prisma.TransactionClient | typeof prisma;

export const MAX_ATTEMPTS = 5;
/** Masa sewa baris yang sedang diproses: bila pekerja mati, baris dicoba lagi setelah ini. */
const LEASE_SECONDS = 300;

export interface QueuedNotification { id: bigint; userId: string; type: string; title: string; body: string | null; href: string | null }

/** Isi pesan teks untuk email/WhatsApp — sengaja ringkas dan tanpa data sensitif (angka gaji tidak pernah dikirim). */
export function composeMessage(brand: string, n: { title: string; body: string | null; href: string | null }): { subject: string; text: string } {
  const link = n.href ? `\n\nBuka: ${env().APP_URL.replace(/\/$/, "")}${n.href}` : "";
  return { subject: `[${brand}] ${n.title}`, text: `${n.title}${n.body ? `\n${n.body}` : ""}${link}\n\n— ${brand} HRIS` };
}

/**
 * Antrekan pengiriman email/WhatsApp untuk notifikasi yang baru dibuat. Dipanggil DI DALAM transaksi yang sama dengan
 * peristiwanya (transactional outbox): bila transaksi gagal, tidak ada pesan terkirim; bila berhasil, pesan pasti masuk antrean.
 * Hanya saluran yang dikonfigurasi DAN dipilih pengguna (dan punya alamat/nomor) yang diantrekan. Email juga hanya untuk JENIS yang dipilih kebijakan lembaga
 * (bawaan per peran yang disetel Direktur); notifikasi desktop mengikuti pilihan jenis pengguna.
 */
export async function queueDeliveries(db: Db, rows: QueuedNotification[]): Promise<number> {
  if (rows.length === 0 || (!emailAvailable() && !whatsappAvailable() && !pushAvailable())) return 0;
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.userId))] }, isActive: true },
    select: { id: true, email: true, role: true, notifyEmail: true, notifyWhatsapp: true, whatsappNumber: true },
  });
  if (users.length === 0) return 0;
  const byId = new Map(users.map((u) => [u.id, u]));
  // Notifikasi desktop: satu pengiriman per perangkat yang SENGAJA diaktifkan pengguna (langganan push).
  const subs = pushAvailable() ? await db.pushSubscription.findMany({ where: { userId: { in: users.map((u) => u.id) } }, select: { userId: true, endpoint: true } }) : [];
  // Pilihan JENIS notifikasi desktop per pengguna (bawaan menurut peran + pilihan sendiri): jenis yang dimatikan tidak diantrekan sama sekali.
  const desktopOk = subs.length ? await desktopGate(db, users, rows.map((r) => r.type)) : () => true;
  // Kebijakan jenis EMAIL per peran (Direktur): jenis yang tidak dipilih tidak diantrekan ke email (tetap tampil di lonceng aplikasi).
  const emailOk = emailAvailable() && users.some((u) => u.notifyEmail && u.email) ? await emailGate(db, users, rows.map((r) => r.type)) : () => true;
  const brand = (await db.companySettings.findUnique({ where: { id: 1 }, select: { name: true } }))?.name ?? "Trilogika Edutama";
  const data: Prisma.NotificationDeliveryCreateManyInput[] = [];
  for (const r of rows) {
    const u = byId.get(r.userId);
    if (!u) continue;
    const msg = composeMessage(brand, r);
    if (emailAvailable() && u.notifyEmail && u.email && emailOk(u.id, r.type)) data.push({ notificationId: r.id, userId: u.id, channel: "EMAIL", toAddress: u.email, subject: msg.subject, body: msg.text });
    if (whatsappAvailable() && u.notifyWhatsapp && u.whatsappNumber) data.push({ notificationId: r.id, userId: u.id, channel: "WHATSAPP", toAddress: u.whatsappNumber, subject: null, body: msg.text });
    if (desktopOk(u.id, r.type)) for (const s of subs) if (s.userId === u.id) data.push({ notificationId: r.id, userId: u.id, channel: "PUSH", toAddress: s.endpoint, subject: r.title, body: r.body ?? "" });
  }
  if (data.length) await db.notificationDelivery.createMany({ data });
  return data.length;
}

export interface ProcessResult { claimed: number; sent: number; failed: number; retried: number; skipped: number }

/** Jeda percobaan ulang: 1, 2, 4, 8 menit… maksimal 1 jam. */
export function backoffSeconds(attempts: number): number {
  return Math.min(60 * 2 ** Math.max(0, attempts - 1), 3600);
}

interface Claimed { id: bigint; notificationId: bigint | null; userId: string | null; channel: "EMAIL" | "WHATSAPP" | "PUSH"; toAddress: string; subject: string | null; body: string; attempts: number; href: string | null; tag: string | null }

/**
 * Proses antrean: klaim baris atomik (FOR UPDATE SKIP LOCKED → aman untuk beberapa instance/pekerja), kirim, lalu tandai.
 * Gagal → dicoba lagi dengan jeda bertahap sampai MAX_ATTEMPTS, kemudian FAILED (terlihat di Pengaturan).
 */
export async function processDeliveries(opts: { limit?: number } = {}): Promise<ProcessResult> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const claimed = await prisma.$queryRaw<Claimed[]>`
    UPDATE notification_deliveries SET "attempts" = "attempts" + 1, "nextAttemptAt" = now() + make_interval(secs => ${LEASE_SECONDS})
    WHERE id IN (
      SELECT id FROM notification_deliveries WHERE "status" = 'PENDING' AND "nextAttemptAt" <= now()
      ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id, "notificationId", "userId", channel::text AS channel, "toAddress", subject, body, attempts, href, tag`;
  const result: ProcessResult = { claimed: claimed.length, sent: 0, failed: 0, retried: 0, skipped: 0 };
  for (const d of claimed) {
    // Pengguna dinonaktifkan / mematikan saluran setelah antrean dibuat → lewati.
    const u = d.userId ? await prisma.user.findUnique({ where: { id: d.userId }, select: { isActive: true, role: true, notifyEmail: true, notifyWhatsapp: true } }) : null;
    // Push tidak punya sakelar per pengguna: langganan perangkat itu sendiri adalah persetujuannya (dicek di bawah).
    if (d.userId && (!u || !u.isActive || (d.channel === "EMAIL" ? !u.notifyEmail : d.channel === "WHATSAPP" ? !u.notifyWhatsapp : false))) {
      await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastError: "Pengguna nonaktif / saluran dimatikan" } });
      result.skipped++;
      continue;
    }
    // Kebijakan jenis email diubah Direktur setelah antrean dibuat → lewati (email tanpa baris Notification, mis. uji, tidak dipengaruhi).
    if (d.channel === "EMAIL" && d.userId && u && d.notificationId) {
      const n = await prisma.notification.findFirst({ where: { id: d.notificationId }, select: { type: true } });
      if (n && !(await emailGate(prisma, [{ id: d.userId, role: u.role }], [n.type]))(d.userId, n.type)) {
        await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastError: "Jenis notifikasi tidak dikirim lewat email (kebijakan lembaga)" } });
        result.skipped++;
        continue;
      }
    }
    try {
      if (d.channel === "EMAIL") {
        // Tampilan bermerek (HTML + logo + header/footer); bila perakitan gagal (mis. logo rusak) tetap kirim teks polos agar notifikasi tidak hilang.
        const rich = await buildNotificationEmail(d).catch((e) => { console.error("[email] gagal merakit HTML, kirim teks polos:", e instanceof Error ? e.message : e); return null; });
        await sendEmail({ to: d.toAddress, subject: d.subject ?? "Notifikasi", text: d.body, ...(rich ? { html: rich.html, attachments: rich.attachments } : {}) });
      }
      else if (d.channel === "WHATSAPP") await sendWhatsapp({ to: d.toAddress, text: d.body });
      else {
        const sub = await prisma.pushSubscription.findUnique({ where: { endpoint: d.toAddress } });
        if (!sub || sub.userId !== d.userId) { // dicabut / berpindah ke pengguna lain di peramban yang sama → jangan kirim
          await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastError: "Langganan perangkat sudah dicabut" } });
          result.skipped++;
          continue;
        }
        const n = await prisma.notification.findFirst({ where: { id: d.notificationId ?? BigInt(-1) }, select: { id: true, href: true, type: true } });
        // Pengguna mematikan jenis ini setelah antrean dibuat → lewati (obrolan tidak punya baris Notification; gerbangnya di antrean).
        if (n && u && !(await desktopGate(prisma, [{ id: d.userId!, role: u.role }], [n.type]))(d.userId!, n.type)) {
          await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastError: "Jenis notifikasi dimatikan pengguna" } });
          result.skipped++;
          continue;
        }
        await sendPush({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, { title: d.subject ?? "Notifikasi baru", body: d.body, href: d.href ?? n?.href ?? "/notifikasi", ...(d.tag ? { tag: d.tag } : n ? { tag: `n-${n.id}` } : {}), ...(n && typeDef(n.type)?.urgent ? { urgent: true } : {}) });
        await prisma.pushSubscription.update({ where: { id: sub.id }, data: { lastSuccessAt: new Date() } });
      }
      await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "SENT", sentAt: new Date(), lastError: null } });
      result.sent++;
    } catch (e) {
      if (e instanceof PushGoneError) { // push service: langganan sudah tidak ada → hapus agar tidak dicoba terus
        await prisma.pushSubscription.deleteMany({ where: { endpoint: d.toAddress } });
        await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", lastError: e.message } });
        result.skipped++;
        continue;
      }
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      if (d.attempts >= MAX_ATTEMPTS) {
        await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "FAILED", lastError: msg } });
        result.failed++;
      } else {
        await prisma.$executeRaw`UPDATE notification_deliveries SET "lastError" = ${msg}, "nextAttemptAt" = now() + make_interval(secs => ${backoffSeconds(d.attempts)}) WHERE id = ${d.id}`;
        result.retried++;
      }
    }
  }
  return result;
}

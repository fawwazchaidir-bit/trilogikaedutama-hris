import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../db";
import { env } from "../env";
import { getSettings } from "../services/settings";
import { readFileBytes } from "../services/files";
import { NOTIF_CATEGORIES, typeDef, type NotifCategoryKey } from "@/lib/notification-catalog";
import { renderEmail, type EmailBrand, type EmailContent, type EmailTone } from "@/lib/email/template";
import { circleLogoPng } from "@/lib/email/logo";
import type { EmailAttachment } from "./transports";

/**
 * Perakit email bermerek: memuat identitas lembaga (nama, logo, kontak) dari Pengaturan dan merender template HTML.
 * Logo dikirim sebagai lampiran inline (cid) — dijadikan lingkaran 160px sekali lalu disimpan di memori.
 */
const LOGO_CID = "logo-lembaga@portal";
const ICON: Record<NotifCategoryKey, string> = { pengajuan: "📝", kepegawaian: "👥", gaji: "💼", dokumen: "📄", surat: "✉️", training: "🎓", obrolan: "💬", sistem: "🔔" };

let logoCache: { key: string; png: Buffer } | null = null;

/** Logo lembaga (unggahan Pengaturan, atau bawaan) → PNG lingkaran 160px berlatar transparan di luar lingkaran. null bila tidak dapat diproses. */
async function logoPng(logoFileId: string | null): Promise<Buffer | null> {
  const key = logoFileId ?? "default";
  if (logoCache?.key === key) return logoCache.png;
  try {
    const raw = logoFileId ? (await readFileBytes(logoFileId))?.data ?? null : null;
    const bytes = raw ?? await readFile(path.join(process.cwd(), "public", "brand", "logo.png"));
    const png = await circleLogoPng(bytes);
    logoCache = { key, png };
    return png;
  } catch {
    if (logoFileId) {                              // logo unggahan rusak → logo bawaan, dan ingat hasilnya agar tidak didekode ulang untuk setiap email
      const fallback = await logoPng(null);
      if (fallback) logoCache = { key, png: fallback };
      return fallback;
    }
    return null;                                   // tanpa logo: header berisi teks saja
  }
}

export async function loadEmailBrand(): Promise<{ brand: EmailBrand; attachments: EmailAttachment[] }> {
  const s = await getSettings();
  const png = await logoPng(s.logoFileId);
  return {
    brand: { name: s.name, legalName: s.legalName, tagline: s.tagline ?? undefined, address: s.address, phone: s.phone, email: s.email, website: s.website, logoCid: png ? LOGO_CID : null, appUrl: env().APP_URL },
    attachments: png ? [{ filename: "logo.png", content: png, cid: LOGO_CID, contentType: "image/png" }] : [],
  };
}

export interface BuiltEmail { subject?: string; html: string; text: string; attachments: EmailAttachment[] }

/** Pil kategori + nada warna untuk sebuah jenis notifikasi (katalog): keamanan terkunci = merah, mendesak = kuning, selain itu netral. */
export function categoryOf(type: string | undefined): EmailContent["category"] {
  const def = type ? typeDef(type) : undefined;
  if (!def) return null;
  if (def.type === "announcement") return { label: "Pengumuman", icon: "📣", tone: "info" };
  const tone: EmailTone = def.locked ? "security" : def.urgent ? "urgent" : "info";
  const cat = NOTIF_CATEGORIES.find((c) => c.key === def.category);
  return { label: def.locked ? "Keamanan akun" : def.urgent ? `Penting · ${cat?.label ?? ""}`.replace(/ · $/, "") : cat?.label ?? "Informasi", icon: def.locked ? "🔒" : ICON[def.category], tone };
}

/** Email untuk satu notifikasi (antrean pengiriman). `text` = versi teks polos yang sudah tersimpan di antrean (tidak diubah). */
export async function buildNotificationEmail(d: { notificationId: bigint | null; userId: string | null; subject: string | null; body: string }): Promise<BuiltEmail> {
  const { brand, attachments } = await loadEmailBrand();
  const [n, u] = await Promise.all([
    d.notificationId ? prisma.notification.findFirst({ where: { id: d.notificationId }, select: { title: true, body: true, href: true, type: true } }) : null,
    d.userId ? prisma.user.findUnique({ where: { id: d.userId }, select: { name: true } }) : null,
  ]);
  const def = n ? typeDef(n.type) : undefined;
  const content: EmailContent = n
    ? { title: n.title, body: n.body, greetingName: u?.name ?? null, category: categoryOf(n.type), cta: n.href ? { label: def?.type === "announcement" ? "Baca di Portal" : "Buka di Portal", href: n.href } : null }
    // Tanpa baris Notification (mis. pesan uji lama): pakai subjek & isi teks yang tersimpan.
    : { title: (d.subject ?? "Notifikasi").replace(/^\[[^\]]*\]\s*/, ""), body: d.body, greetingName: u?.name ?? null, category: null };
  const { html } = renderEmail(brand, content);
  return { html, text: d.body, attachments };
}

/** Email reset password: tombol besar + masa berlaku + peringatan keamanan. */
export async function buildPasswordResetEmail(p: { name: string; link: string; minutes: number }): Promise<BuiltEmail> {
  const { brand, attachments } = await loadEmailBrand();
  const { html, text } = renderEmail(brand, {
    title: "Atur ulang password Anda",
    greetingName: p.name,
    category: { label: "Keamanan akun", icon: "🔒", tone: "security" },
    body: "Kami menerima permintaan untuk mengatur ulang password akun Anda.\n\nTekan tombol di bawah untuk membuat password baru.",
    cta: { label: "Atur Ulang Password", href: p.link },
    note: `Tautan berlaku ${p.minutes} menit dan hanya dapat dipakai sekali. Jika bukan Anda yang meminta, abaikan email ini — password Anda tidak berubah. Jangan bagikan tautan ini kepada siapa pun.`,
    preheader: `Tautan atur ulang password berlaku ${p.minutes} menit.`,
    preferencesLink: false,
    reason: "Anda menerima email ini karena ada permintaan atur ulang password untuk akun Anda.",
  });
  return { html, text, attachments };
}

/** Email uji dari halaman Keamanan & Notifikasi. */
export async function buildTestEmail(p: { name: string }): Promise<BuiltEmail> {
  const { brand, attachments } = await loadEmailBrand();
  const { html, text } = renderEmail(brand, {
    title: "Notifikasi email berfungsi",
    greetingName: p.name,
    category: { label: "Pesan uji", icon: "✅", tone: "success" },
    body: "Ini pesan uji dari portal. Bila Anda menerimanya, notifikasi email ke alamat ini sudah berfungsi.",
    cta: { label: "Buka Portal", href: "/" },
  });
  return { html, text, attachments };
}

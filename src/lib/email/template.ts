/**
 * Template EMAIL bermerek (HTML + teks polos) untuk SEMUA email yang dikirim portal ke karyawan: notifikasi, pengumuman Direktur, pengingat, reset password, pesan uji.
 * Murni (tanpa basis data/jaringan) agar dapat diuji dan dipratinjau.
 *
 * Rancangan (sengaja konservatif agar tampil konsisten di Gmail/Outlook/Apple Mail/ponsel):
 *  - Tata letak tabel + gaya inline, lebar maks. 600px dan cair di ponsel; tombol "bulletproof" (VML untuk Outlook desktop); tanpa gambar jarak jauh.
 *  - Logo disisipkan sebagai lampiran inline (`cid:`), bukan URL: tampil tanpa "muat gambar" dan tidak membutuhkan alamat publik.
 *  - Mode gelap (`prefers-color-scheme`) + teks pratinjau (preheader) + versi teks polos (multipart/alternative).
 *  - SEMUA isi dinamis di-escape; tautan hanya ke alamat portal sendiri (relatif atau satu origin) — selain itu tombol dihilangkan.
 */

export type EmailTone = "info" | "urgent" | "security" | "success";

export interface EmailBrand {
  /** Nama lembaga (header & footer). */
  name: string;
  /** Content-ID lampiran logo (tanpa "cid:"); null = header tanpa logo. */
  logoCid: string | null;
  /** Alamat dasar portal (APP_URL). */
  appUrl: string;
  /** Baris di bawah nama lembaga pada header (bawaan: nama portal). */
  tagline?: string;
  /** Nama portal pada keterangan footer. */
  portalName?: string;
  /** Identitas lembaga pada footer (semua opsional; yang kosong tidak ditampilkan). */
  legalName?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
}

export interface EmailContent {
  title: string;
  /** Teks polos: baris kosong = paragraf baru, baris baru = pindah baris. */
  body?: string | null;
  /** Nama penerima untuk salam "Halo …,". */
  greetingName?: string | null;
  /** Label + emoji kategori (pil di atas judul) dan nada warnanya. */
  category?: { label: string; icon?: string; tone?: EmailTone } | null;
  /** Tombol aksi. `href` relatif ("/persuratan") atau alamat portal; selain itu diabaikan. */
  cta?: { label: string; href: string } | null;
  /** Catatan kecil di bawah tombol (mis. masa berlaku tautan). */
  note?: string | null;
  /** Teks pratinjau di daftar kotak masuk; bawaan: potongan isi. */
  preheader?: string;
  /** Tampilkan tautan "Atur notifikasi" di footer (bawaan ya). */
  preferencesLink?: boolean;
  /** Keterangan mengapa email ini diterima (footer). */
  reason?: string;
}

const C = {
  brand900: "#4a0d18", brand800: "#5b101e", brand700: "#721626", brand600: "#8c1d2d", brand200: "#f1c3c8", brand100: "#fae4e6", brand50: "#fdf3f4",
  ink: "#1f1a1b", soft: "#4a4142", muted: "#7b7072", line: "#ece6e7", canvas: "#f4f0f0", white: "#ffffff", panel: "#faf7f7",
};
const TONES: Record<EmailTone, { bg: string; fg: string; border: string; bar: string }> = {
  info: { bg: C.brand50, fg: C.brand700, border: C.brand100, bar: C.brand600 },
  urgent: { bg: "#fff4e0", fg: "#8a5200", border: "#f3d29b", bar: "#d98a00" },
  security: { bg: "#fde8ea", fg: "#9b1c2c", border: "#f5c2c8", bar: "#b3261e" },
  success: { bg: "#e8f5ec", fg: "#1c6b3a", border: "#bfe3cc", bar: "#2e8b57" },
};
const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif`;
/** Kata tanpa spasi yang panjang (tautan, nama berkas) harus dipatahkan, bukan melebarkan kartu melewati layar. */
const WRAP = "word-break:break-word;overflow-wrap:anywhere;";

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Alamat tujuan tombol: hanya jalur relatif portal ("/x") atau alamat di origin portal; selain itu null (tombol tidak ditampilkan). */
export function resolveHref(appUrl: string, href: string | null | undefined): string | null {
  if (!href) return null;
  const base = appUrl.replace(/\/+$/, "");
  const h = href.trim();
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\s\\]/.test(h)) return null;
  if (h.startsWith("/") && !h.startsWith("//")) return `${base}${h}`;
  try {
    const u = new URL(h), b = new URL(base);
    if ((u.protocol === "http:" || u.protocol === "https:") && u.origin === b.origin) return u.toString();
  } catch { /* bukan URL */ }
  return null;
}

/** Paragraf (baris kosong memisahkan; baris baru = <br>); paragraf terakhir tanpa jarak bawah. */
function paragraphsHtml(text: string, style: (last: boolean) => string): string {
  const parts = text.replace(/\r\n?/g, "\n").trim().split(/\n{2,}/);
  return parts.map((p, i) => `<p class="t-soft" style="${style(i === parts.length - 1)}">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
}

function excerpt(s: string, n: number): string {
  const chars = Array.from(s.replace(/\s+/g, " ").trim());   // per titik-kode: emoji tidak terpotong jadi karakter rusak
  return chars.length > n ? `${chars.slice(0, n - 1).join("")}…` : chars.join("");
}

/** Tombol "bulletproof": VML untuk Outlook desktop, tautan bergaya untuk yang lain. */
function button(label: string, href: string): string {
  const l = esc(label), h = esc(href);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn-wrap" style="margin:26px 0 6px 0;"><tr><td align="center" bgcolor="${C.brand600}" class="btn" style="border-radius:12px;background:${C.brand600};background-image:linear-gradient(135deg,${C.brand700},${C.brand600});box-shadow:0 6px 16px rgba(140,29,45,.28);">`
    + `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${h}" style="height:50px;v-text-anchor:middle;width:260px;" arcsize="24%" stroke="f" fillcolor="${C.brand600}"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${l}</center></v:roundrect><![endif]-->`
    + `<!--[if !mso]><!--><a href="${h}" target="_blank" rel="noopener" style="display:inline-block;padding:15px 34px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;letter-spacing:.2px;">${l}&nbsp;&rarr;</a><!--<![endif]-->`
    + `</td></tr></table>`;
}

const DARK_CSS = `
@media (prefers-color-scheme: dark) {
  .bg-canvas { background:#120d0e !important; }
  .bg-card { background:#1e1718 !important; }
  .bg-panel { background:#171112 !important; border-color:#33282a !important; }
  .t-ink { color:#f6eeef !important; }
  .t-soft { color:#d9cdcf !important; }
  .t-muted { color:#a99c9e !important; }
  .line, .card-b { border-color:#33282a !important; }
  .tone-info.info-box { background:#2a1b1e !important; border-color:#4a2a31 !important; }
  .tone-info.pill { background:#3a1f25 !important; color:#f1c3c8 !important; border-color:#5a2d37 !important; }
  .tone-urgent.info-box { background:#2b2213 !important; border-color:#5a4520 !important; }
  .tone-urgent.pill { background:#3a2c12 !important; color:#f5cf8a !important; border-color:#6b5022 !important; }
  .tone-security.info-box { background:#2e1719 !important; border-color:#5e2a2f !important; }
  .tone-security.pill { background:#421d21 !important; color:#f7b4ba !important; border-color:#6f2f36 !important; }
  .tone-success.info-box { background:#14251b !important; border-color:#27503a !important; }
  .tone-success.pill { background:#16301f !important; color:#a6dfbd !important; border-color:#2b5c40 !important; }
  .lnk { color:#f1a7b0 !important; }
}
@media only screen and (max-width: 520px) {
  .px { padding-left:22px !important; padding-right:22px !important; }
  .h1 { font-size:21px !important; line-height:28px !important; }
  .btn-wrap, .btn-wrap td { width:100% !important; }
  .btn a { display:block !important; text-align:center !important; }
  .hdr-name { font-size:14px !important; }
}`;

export function renderEmail(brand: EmailBrand, c: EmailContent, now: Date = new Date()): { html: string; text: string } {
  const name = esc(brand.name);
  const portalName = brand.portalName ?? "Trilogika Internal Portal";
  const tagline = esc(brand.tagline?.trim() || portalName);
  const tone = TONES[c.category?.tone ?? "info"];
  const href = c.cta ? resolveHref(brand.appUrl, c.cta.href) : null;
  const portal = brand.appUrl.replace(/\/+$/, "");
  const prefsHref = `${portal}/akun`;
  const year = now.getUTCFullYear();
  const pre = esc(excerpt(c.preheader ?? c.body ?? c.title, 110));
  const bodyText = (c.body ?? "").trim();

  const logo = brand.logoCid
    ? `<td width="78" valign="middle" style="width:78px;padding-right:16px;"><img src="cid:${esc(brand.logoCid)}" width="62" height="62" alt="${name}" style="display:block;width:62px;height:62px;border-radius:50%;border:0;"></td>`
    : "";

  const pill = c.category
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px 0;"><tr><td class="pill tone-${c.category.tone ?? "info"}" style="background:${tone.bg};color:${tone.fg};border:1px solid ${tone.border};border-radius:999px;padding:5px 12px;font-family:${FONT};font-size:11px;line-height:14px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;">${c.category.icon ? `${esc(c.category.icon)}&nbsp;&nbsp;` : ""}${esc(c.category.label)}</td></tr></table>`
    : "";

  const greeting = c.greetingName
    ? `<p class="t-muted" style="margin:0 0 6px 0;font-family:${FONT};font-size:14px;line-height:22px;color:${C.muted};${WRAP}">Halo ${esc(c.greetingName)},</p>`
    : "";

  const bodyHtml = bodyText
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0 0;"><tr>`
      + `<td width="4" class="bar" style="width:4px;background:${tone.bar};border-radius:10px 0 0 10px;font-size:0;line-height:0;">&nbsp;</td>`
      + `<td class="info-box tone-${c.category?.tone ?? "info"}" style="background:${tone.bg};border:1px solid ${tone.border};border-left:0;border-radius:0 10px 10px 0;padding:16px 18px;">${paragraphsHtml(bodyText, (last) => `margin:0 0 ${last ? 0 : 10}px 0;font-family:${FONT};font-size:15px;line-height:24px;color:${C.soft};${WRAP}`)}</td>`
      + `</tr></table>`
    : "";

  const cta = c.cta && href ? button(c.cta.label, href) : "";
  const fallback = c.cta && href
    ? `<p class="t-muted" style="margin:14px 0 0 0;font-family:${FONT};font-size:12px;line-height:19px;color:${C.muted};">Jika tombol tidak berfungsi, salin tautan ini ke peramban:<br><a class="lnk" href="${esc(href)}" target="_blank" rel="noopener" style="color:${C.brand600};word-break:break-all;">${esc(href)}</a></p>`
    : "";
  const note = c.note ? `<p class="t-muted" style="margin:16px 0 0 0;font-family:${FONT};font-size:13px;line-height:20px;color:${C.muted};${WRAP}">${esc(c.note).replace(/\n/g, "<br>")}</p>` : "";

  const contactLines = [brand.address, [brand.phone, brand.email].filter(Boolean).join(" · "), brand.website].map((x) => x?.trim()).filter((x): x is string => !!x);
  const contact = contactLines.length
    ? `<p class="t-muted" style="margin:0 0 12px 0;font-family:${FONT};font-size:12px;line-height:19px;color:${C.muted};">${contactLines.map(esc).join("<br>")}</p>`
    : "";
  const reason = esc(c.reason ?? "Anda menerima email ini karena akun Anda terdaftar di portal dan notifikasi email diaktifkan.");
  const links = [`<a class="lnk" href="${esc(portal)}" target="_blank" rel="noopener" style="color:${C.brand600};text-decoration:none;font-weight:600;">Buka Portal</a>`]
    .concat(c.preferencesLink === false ? [] : [`<a class="lnk" href="${esc(prefsHref)}" target="_blank" rel="noopener" style="color:${C.brand600};text-decoration:none;font-weight:600;">Atur notifikasi</a>`])
    .join(`<span style="color:${C.line};">&nbsp;&nbsp;|&nbsp;&nbsp;</span>`);

  const html = `<!doctype html>
<html lang="id" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(c.title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
html,body{margin:0!important;padding:0!important;width:100%!important;}
body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;}
img{-ms-interpolation-mode:bicubic;border:0;outline:none;text-decoration:none;}
a{word-break:break-word;}
${DARK_CSS}
</style>
</head>
<body class="bg-canvas" style="margin:0;padding:0;background:${C.canvas};">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${pre}${"&nbsp;&zwnj;".repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-canvas" style="background:${C.canvas};">
<tr><td align="center" style="padding:28px 12px 36px 12px;">
  <!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
    <tr><td style="height:5px;line-height:5px;font-size:0;background:${C.brand600};background-image:linear-gradient(90deg,${C.brand800},${C.brand600},#c0434f);border-radius:14px 14px 0 0;">&nbsp;</td></tr>
    <tr><td bgcolor="${C.brand700}" class="px" style="background:${C.brand700};background-image:linear-gradient(135deg,${C.brand900},${C.brand700} 55%,${C.brand600});padding:26px 32px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${logo}
        <td valign="middle"><div class="hdr-name" style="font-family:${FONT};font-size:16px;line-height:21px;font-weight:800;letter-spacing:1.4px;color:#ffffff;text-transform:uppercase;">${name}</div>
        <div style="font-family:${FONT};font-size:12px;line-height:18px;color:${C.brand200};letter-spacing:.3px;padding-top:2px;">${tagline}</div></td>
      </tr></table>
    </td></tr>
    <tr><td class="bg-card px card-b" bgcolor="${C.white}" style="background:${C.white};padding:34px 32px 30px 32px;border-left:1px solid ${C.line};border-right:1px solid ${C.line};">
      ${pill}
      <h1 class="h1 t-ink" style="margin:0 0 ${c.greetingName ? "10" : "4"}px 0;font-family:${FONT};font-size:24px;line-height:32px;font-weight:800;letter-spacing:-.2px;color:${C.ink};${WRAP}">${esc(c.title)}</h1>
      ${greeting}
      ${bodyHtml}
      ${cta}
      ${fallback}
      ${note}
    </td></tr>
    <tr><td class="bg-panel px line" bgcolor="${C.panel}" style="background:${C.panel};padding:24px 32px 26px 32px;border:1px solid ${C.line};border-top:1px solid ${C.line};border-radius:0 0 14px 14px;">
      <p class="t-ink" style="margin:0 0 4px 0;font-family:${FONT};font-size:13px;line-height:20px;font-weight:700;color:${C.ink};">${esc(brand.legalName?.trim() || brand.name)}</p>
      ${contact}
      <p class="t-muted" style="margin:0 0 12px 0;font-family:${FONT};font-size:12px;line-height:19px;color:${C.muted};">${reason}</p>
      <p style="margin:0 0 14px 0;font-family:${FONT};font-size:12px;line-height:19px;">${links}</p>
      <p class="t-muted" style="margin:0;font-family:${FONT};font-size:11px;line-height:17px;color:${C.muted};">Email ini dikirim otomatis oleh ${esc(portalName)} — mohon tidak membalas. Pesan ini dapat memuat informasi internal dan hanya untuk penerima yang dituju; bila Anda menerimanya karena keliru, mohon hapus.<br>&copy; ${year} ${name}</p>
    </td></tr>
  </table>
  <!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;

  const text = [
    c.greetingName ? `Halo ${c.greetingName},` : "",
    c.title,
    bodyText,
    c.cta && href ? `${c.cta.label}: ${href}` : "",
    c.note ?? "",
    `— ${brand.name} · ${brand.tagline?.trim() || portalName}`,
  ].filter(Boolean).join("\n\n");

  return { html, text };
}

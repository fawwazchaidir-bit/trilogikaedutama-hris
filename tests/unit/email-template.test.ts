/** Template email bermerek: keamanan (escape, tautan), kelengkapan (logo, header, footer, tombol, preheader, mode gelap), dan versi teks. */
import { describe, expect, it } from "vitest";
import { renderEmail, resolveHref, esc, type EmailBrand } from "@/lib/email/template";

const BRAND: EmailBrand = {
  name: "Trilogika Edutama", legalName: "PT Trilogika Edutama Indonesia", logoCid: "logo@x", appUrl: "https://hris.trilogika.example/",
  address: "Jl. Contoh No. 1, Surakarta", phone: "(0271) 555", email: "hr@trilogika.example", website: "www.trilogika.example",
};
const NOW = new Date("2027-03-05T03:00:00Z");

describe("resolveHref: tombol hanya ke portal sendiri", () => {
  it("jalur relatif → alamat portal; alamat satu origin diterima", () => {
    expect(resolveHref("https://p.example/", "/persuratan/abc?x=1")).toBe("https://p.example/persuratan/abc?x=1");
    expect(resolveHref("https://p.example", "https://p.example/dokumen")).toBe("https://p.example/dokumen");
  });
  it("menolak skema berbahaya, origin lain, protocol-relative, spasi/kontrol, dan kosong", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,<script>1</script>", "https://evil.example/x", "//evil.example/x", "http://p.example.evil.com/", "/ok path", "/a\\b", "/a\nb", "  ", "", null, undefined, "ftp://p.example/x", "mailto:a@b.c"]) {
      expect(resolveHref("https://p.example", bad as string | null | undefined), String(bad)).toBeNull();
    }
  });
});

describe("renderEmail", () => {
  const base = { title: "Pengajuan cuti Anda disetujui", body: "Cuti 22–24 Desember (3 hari).\n\nSisa kuota: 7 hari.", greetingName: "Budi Santoso", category: { label: "Cuti, izin & lembur", icon: "📝", tone: "info" as const }, cta: { label: "Buka di Portal", href: "/pengajuan-saya" } };

  it("memuat logo (cid), nama lembaga, judul, salam, isi per paragraf, tombol ke portal, dan tautan cadangan", () => {
    const { html } = renderEmail(BRAND, base, NOW);
    expect(html).toContain('<img src="cid:logo@x"');
    expect(html).toContain("Trilogika Edutama");
    expect(html).toContain("Pengajuan cuti Anda disetujui");
    expect(html).toContain("Halo Budi Santoso,");
    expect(html.match(/<p class="t-soft"/g)).toHaveLength(2);                       // dua paragraf
    expect(html).toContain('href="https://hris.trilogika.example/pengajuan-saya"');
    expect(html).toContain("Buka di Portal");
    expect(html).toContain("Jika tombol tidak berfungsi");
    expect(html).toContain("Cuti, izin &amp; lembur");                                 // label kategori di-escape
  });

  it("footer: identitas lembaga, kontak, alasan menerima, tautan Buka Portal & Atur notifikasi (/akun), hak cipta tahun berjalan, jangan dibalas", () => {
    const { html } = renderEmail(BRAND, base, NOW);
    for (const t of ["PT Trilogika Edutama Indonesia", "Jl. Contoh No. 1, Surakarta", "(0271) 555 · hr@trilogika.example", "www.trilogika.example", "Anda menerima email ini karena", "mohon tidak membalas"]) expect(html, t).toContain(t);
    expect(html).toContain('href="https://hris.trilogika.example/akun"');
    expect(html).toContain("&copy; 2027 Trilogika Edutama");
    expect(renderEmail(BRAND, { ...base, preferencesLink: false }, NOW).html).not.toContain("/akun");
  });

  it("ramah klien email: tabel + gaya inline, lebar maks. 600, mode gelap, preheader, meta warna, VML untuk Outlook, bahasa Indonesia", () => {
    const { html } = renderEmail(BRAND, base, NOW);
    expect(html).toContain('lang="id"');
    expect(html).toContain("max-width:600px");
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain('name="color-scheme" content="light dark"');
    expect(html).toContain("v:roundrect");
    expect(html).toMatch(/display:none[^>]*>Cuti 22–24 Desember \(3 hari\)\./);      // preheader = awal isi
    expect(html).not.toMatch(/<(script|iframe|object|form|link)\b/i);
    expect(html).not.toMatch(/src="https?:/i);                                       // tanpa gambar jarak jauh (pelacak/diblokir)
  });

  it("semua isi dinamis di-escape (judul, isi, nama, kategori, catatan, alasan, nama lembaga) — tidak ada HTML mentah yang lolos", () => {
    const evil = `<img src=x onerror=alert(1)> "q" 'a' & <script>alert(2)</script>`;
    const { html } = renderEmail({ ...BRAND, name: evil, legalName: evil, address: evil }, { title: evil, body: evil, greetingName: evil, category: { label: evil, icon: evil }, note: evil, reason: evil, cta: { label: evil, href: "/x" } }, NOW);
    expect(html).not.toContain("<script>alert");
    expect(html).not.toMatch(/<img src=x/i);
    expect(html).not.toContain("onerror=alert(1)>");
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    expect(esc(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  });

  it("tanpa tombol bila href tidak sah (tidak ada tautan keluar); tanpa logo bila logoCid null; tanpa salam/isi/kategori bila kosong", () => {
    const bad = renderEmail(BRAND, { ...base, cta: { label: "Klik", href: "https://evil.example/phish" } }, NOW).html;
    expect(bad).not.toContain("evil.example");
    expect(bad).not.toContain("Jika tombol tidak berfungsi");
    const bare = renderEmail({ ...BRAND, logoCid: null }, { title: "Saja judul" }, NOW).html;
    expect(bare).not.toContain("cid:");
    expect(bare).not.toContain("Halo ");
    expect(bare).not.toContain('class="info-box"');
    expect(bare).toContain("Saja judul");
  });

  it("nada warna: mendesak (kuning), keamanan (merah), sukses (hijau) berbeda dari info", () => {
    const tones = (["info", "urgent", "security", "success"] as const).map((tone) => renderEmail(BRAND, { ...base, category: { label: "X", tone } }, NOW).html.match(/border-left:0/)?.[0] && renderEmail(BRAND, { ...base, category: { label: "X", tone } }, NOW).html.match(/class="bar" style="width:4px;background:(#[0-9a-f]{6})/i)?.[1]);
    expect(new Set(tones).size).toBe(4);
  });

  it("versi teks: salam, judul, isi, tombol+tautan, catatan, tanda tangan lembaga — tanpa HTML", () => {
    const { text } = renderEmail(BRAND, { ...base, note: "Berlaku 30 menit." }, NOW);
    expect(text).toContain("Halo Budi Santoso,");
    expect(text).toContain("Pengajuan cuti Anda disetujui");
    expect(text).toContain("Sisa kuota: 7 hari.");
    expect(text).toContain("Buka di Portal: https://hris.trilogika.example/pengajuan-saya");
    expect(text).toContain("Berlaku 30 menit.");
    expect(text).toContain("— Trilogika Edutama");
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it("baris baru tunggal menjadi <br>; isi sangat panjang tidak merusak struktur", () => {
    const { html } = renderEmail(BRAND, { title: "T", body: `a\nb\n\n${"panjang ".repeat(400)}` }, NOW);
    expect(html).toContain("a<br>b");
    expect(html.match(/<html/g)).toHaveLength(1);
    expect(html.trimEnd().endsWith("</html>")).toBe(true);
  });

  it("kata tanpa spasi yang panjang (tautan/nama berkas) dipatahkan: judul, isi, salam, catatan memakai overflow-wrap", () => {
    const long = "https://drive.example/" + "a".repeat(120);
    const { html } = renderEmail(BRAND, { title: long, body: long, greetingName: long, note: long }, NOW);
    expect((html.match(/overflow-wrap:anywhere/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it("mode gelap: tiap nada punya warna sendiri (kelas tone-*), bukan diratakan menjadi satu", () => {
    const { html } = renderEmail(BRAND, { ...base, category: { label: "X", tone: "security" } }, NOW);
    expect(html).toContain('class="pill tone-security"');
    expect(html).toContain('class="info-box tone-security"');
    for (const t of ["info", "urgent", "security", "success"]) expect(html).toContain(`.tone-${t}.info-box`);
  });

  it("preheader dipotong per titik-kode: emoji di batas tidak menjadi karakter rusak", () => {
    const { html } = renderEmail(BRAND, { title: "T", body: "x".repeat(108) + "📣📣📣 akhir" }, NOW);
    const pre = /display:none[^>]*>([^<]*)</.exec(html)![1]!;
    expect(pre).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);   // tidak ada surrogat yatim
    expect(pre).toContain("…");
  });
});

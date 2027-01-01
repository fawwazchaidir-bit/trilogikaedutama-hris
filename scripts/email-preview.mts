/**
 * Pratinjau email bermerek: menulis contoh tiap jenis email ke folder (HTML mandiri; logo disisipkan sebagai data URI).
 *   npx tsx scripts/email-preview.mts [folder-keluar]      lalu buka berkas .html di peramban (atau layar ponsel/mode gelap lewat DevTools).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { renderEmail, type EmailBrand, type EmailContent } from "../src/lib/email/template";
import { circleLogoPng } from "../src/lib/email/logo";

const out = path.resolve(process.argv[2] ?? "tmp/email-preview");
const brand: EmailBrand = {
  name: "Trilogika Edutama", legalName: "PT Trilogika Edutama Indonesia", tagline: "Trilogika Internal Portal", logoCid: "logo", appUrl: "https://hris.trilogika.example",
  address: "Jl. Contoh Raya No. 12, Surakarta, Jawa Tengah 57100", phone: "(0271) 555-0123", email: "hr@trilogika.example", website: "www.trilogika.example",
};
const SAMPLES: Record<string, EmailContent> = {
  "1-persetujuan": { title: "Pengajuan cuti Anda disetujui", greetingName: "Budi Santoso", category: { label: "Cuti, izin & lembur", icon: "📝", tone: "info" }, body: "Cuti tahunan 22–24 Desember 2026 (3 hari) disetujui oleh Ayu Lestari.\n\nSisa kuota cuti Anda: 7 hari.", cta: { label: "Buka di Portal", href: "/pengajuan-saya" } },
  "2-mendesak": { title: "Kontrak Anda berakhir dalam 14 hari", greetingName: "Citra Dewi", category: { label: "Penting · Dokumen & kontrak", icon: "📄", tone: "urgent" }, body: "Kontrak kerja Anda berakhir pada 15 Januari 2027. HR akan menghubungi Anda untuk proses perpanjangan atau serah terima.", cta: { label: "Buka di Portal", href: "/dokumen-saya" } },
  "3-pengumuman": { title: "Libur bersama & jam kerja akhir tahun", greetingName: "Budi Santoso", category: { label: "Pengumuman", icon: "📣", tone: "info" }, body: "Yth. seluruh keluarga besar Trilogika,\n\nKantor libur pada 24–26 Desember 2026 dan 31 Desember 2026–1 Januari 2027. Layanan admisi tetap dapat dihubungi lewat WhatsApp.\n\nTerima kasih atas kerja keras Anda sepanjang tahun ini. Mari kita sambut 2027 dengan target dan semangat baru.\n\n— Fawwaz Chaidir, S.Psi.\nDirektur", cta: { label: "Baca di Portal", href: "/dashboard" } },
  "4-reset-password": { title: "Atur ulang password Anda", greetingName: "Budi Santoso", category: { label: "Keamanan akun", icon: "🔒", tone: "security" }, body: "Kami menerima permintaan untuk mengatur ulang password akun Anda.\n\nTekan tombol di bawah untuk membuat password baru.", cta: { label: "Atur Ulang Password", href: "/reset-password?token=contoh-token-panjang-1234567890abcdef" }, note: "Tautan berlaku 30 menit dan hanya dapat dipakai sekali. Jika bukan Anda yang meminta, abaikan email ini — password Anda tidak berubah. Jangan bagikan tautan ini kepada siapa pun.", preferencesLink: false, reason: "Anda menerima email ini karena ada permintaan atur ulang password untuk akun Anda." },
  "5-uji": { title: "Notifikasi email berfungsi", greetingName: "Budi Santoso", category: { label: "Pesan uji", icon: "✅", tone: "success" }, body: "Ini pesan uji dari portal. Bila Anda menerimanya, notifikasi email ke alamat ini sudah berfungsi.", cta: { label: "Buka Portal", href: "/" } },
  "6-surat-tanda-tangan": { title: "Surat menunggu tanda tangan Anda", greetingName: "Fawwaz Chaidir, S.Psi.", category: { label: "Penting · Persuratan & Surat Tugas", icon: "✉️", tone: "urgent" }, body: "Perjanjian Kerja Sama dengan PT Mitra Pendidikan Nusantara diajukan oleh Siti Rahma dan menunggu persetujuan Anda.", cta: { label: "Buka di Portal", href: "/persuratan/abc" } },
  "7-tanpa-tombol-panjang": { title: "Ringkasan mingguan", category: null, body: "Baris pertama.\nBaris kedua tanpa paragraf baru.\n\n" + "Isi yang cukup panjang untuk menguji pembungkusan teks pada layar sempit dan lebar. ".repeat(6) + "\n\n<script>alert('xss')</script> & \"tanda kutip\" diperlakukan sebagai teks biasa." },
};
const logo = `data:image/png;base64,${(await circleLogoPng(await readFile("public/brand/logo.png"))).toString("base64")}`;
await mkdir(out, { recursive: true });
for (const [k, c] of Object.entries(SAMPLES)) {
  const { html } = renderEmail(brand, c, new Date("2027-01-01T03:00:00Z"));
  await writeFile(path.join(out, `${k}.html`), html.replaceAll("cid:logo", logo));
}
console.log(`Pratinjau ditulis ke ${out} (${Object.keys(SAMPLES).length} berkas)`);

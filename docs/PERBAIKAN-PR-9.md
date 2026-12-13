# Instruksi perbaikan PR #9 — Tampilan ponsel & pratinjau PDF

Disusun 13 Desember 2026 dari hasil review PR #9 (commit `477f0e1`). Versi dokumen bersama (dapat dikomentari setelah dibagikan pemiliknya): https://claude.ai/artifact/BRYZ3Hg6dD5oqgrzE9PKNi

## Konteks

PR #9 belum boleh di-merge: ada 4 perbaikan wajib, semuanya di pratinjau PDF ponsel dan data demo E2E. Bagian lain PR (menu bawah, tabel jadi kartu, dialog lembar bawah, bilah keputusan surat) sudah lulus uji dan tidak perlu diubah.

| Item | Nilai |
| --- | --- |
| PR | [fawwazchaidir-bit/trilogikaedutama-hris#9](https://github.com/fawwazchaidir-bit/trilogikaedutama-hris/pull/9) |
| Cabang kerja | `claude/awesome-brahmagupta-bv7pvq` (commit di atasnya, jangan force-push) |
| Commit yang diuji | `477f0e1` |
| Lint + typecheck | Bersih |
| Unit + integrasi | 2.038 lulus, 0 gagal |
| E2E (build produksi) | 244 lulus, 7 dilewati, 0 gagal (setelah tambalan seed lokal, lihat Perbaikan 4) |

Aturan kerja:

- **CI GitHub tidak berjalan** (job ditolak karena billing akun). Jalankan seluruh pemeriksaan di lokal sesuai bagian Pengujian, lalu tempel hasilnya di deskripsi PR.
- **Aplikasi sudah dipakai di produksi.** Jangan longgarkan CSP di `next.config.ts` kecuali disebut eksplisit di instruksi ini.
- Urutan pengerjaan: Perbaikan 4 dulu (agar E2E bisa jalan), lalu 1, 2, 3, kemudian yang minor.
- Satu commit per perbaikan, pesan berbahasa Indonesia mengikuti gaya repo, mis. `fix(pratinjau): …`.

## Perbaikan 1 — PDF pindaian tampil kosong (wajib)

Di ponsel, PDF hasil pindai hitam-putih (CCITT G4, JBIG2, JPEG2000; format bawaan scanner kantor) tergambar sebagai halaman putih tanpa pesan galat. Penyebabnya, `getDocument()` di `src/components/pdf-preview.tsx` tidak diberi `wasmUrl`, padahal pdf.js 6 memuat semua dekoder itu dari sana. Dampak terbesar ada di **Dokumen Saya**, karena kontrak kerja yang diunggah adalah PDF pindaian.

Bukti (diuji dengan pdfjs-dist versi PR dan CSP aplikasi): tanpa `wasmUrl` halaman berisi 0 piksel gelap, dengan konsol `Ensure that the wasmUrl API parameter is provided` dan `JBig2 failed to initialize`. Dengan `wasmUrl` halaman tergambar (1.719 piksel gelap). WebAssembly sendiri tetap diblokir CSP (`script-src` tanpa `'wasm-unsafe-eval'`), tetapi fallback JS pdf.js berjalan normal.

Langkah:

1. Buat `scripts/copy-pdfjs-assets.mjs` yang menyalin `node_modules/pdfjs-dist/wasm/` ke `public/pdfjs/wasm/` dan `node_modules/pdfjs-dist/standard_fonts/` ke `public/pdfjs/standard_fonts/` (`fs.cpSync(src, dst, { recursive: true })`; hapus folder tujuan dulu agar versi lama tidak tertinggal).
2. Jalankan skrip itu di awal `build` dan `dev` di `package.json`: `"build": "node scripts/copy-pdfjs-assets.mjs && prisma generate && next build"`, begitu juga `dev`. Jangan memakai `postinstall`: Dockerfile menjalankan `npm ci` sebelum folder `scripts/` disalin, sehingga `postinstall` akan gagal di build image. Dockerfile sudah menyalin `public/` dari tahap build, jadi asetnya ikut ke image tanpa perubahan lain.
3. Tambahkan `public/pdfjs/` ke `.gitignore` (aset hasil salinan, mengikuti versi paket).
4. Di `CanvasPdf`, ubah pemanggilan menjadi:

```ts
const PDFJS_ASSETS = "/pdfjs/";
const loading = pdfjs.getDocument({
  data,
  wasmUrl: `${PDFJS_ASSETS}wasm/`,               // wajib diakhiri "/"
  standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`,
  useWasm: false, // CSP memblokir kompilasi WASM; langsung pakai fallback JS agar tidak ada pelanggaran CSP di konsol
});
```

5. `standardFontDataUrl` sekaligus menutup catatan minor: surat react-pdf yang memakai Helvetica (font standar, tidak disematkan) kini tergambar dengan font aslinya, bukan font pengganti.
6. **Jangan** menambahkan `'wasm-unsafe-eval'` ke CSP di PR ini. Kalau nanti performa fallback JS terasa lambat pada dokumen besar, itu keputusan terpisah yang perlu persetujuan Direktur.

Tes yang wajib ditambahkan:

- Fixture `tests/fixtures/documents/scan-g4.pdf` (±3 KB), dibuat dengan: `convert -size 1240x1754 xc:white -fill black -pointsize 60 -annotate +100+200 "KONTRAK KERJA (PINDAIAN)" -draw "rectangle 100,300 1100,320" -monochrome -density 150 -compress Group4 scan-g4.pdf`. Pastikan `strings scan-g4.pdf | grep CCITTFaxDecode` ada.
- E2E di viewport 390×844 dengan `hasTouch: true`: HR mengunggah fixture itu sebagai dokumen kontrak karyawan, karyawan membuka **Dokumen Saya → Lihat**, tunggu `[data-testid=pdf-page]`, lalu hitung piksel gelap kanvas lewat `getImageData`. Syarat lulus: lebih dari 500 piksel gelap.
- Pemeriksaan bahwa `GET /pdfjs/wasm/jbig2_nowasm_fallback.js` dan `/pdfjs/standard_fonts/FoxitSans.pfb` menjawab 200 pada build produksi.

Selesai bila kontrak pindaian terlihat isinya di ponsel, konsol tanpa peringatan `wasmUrl` atau `standardFontDataUrl`, dan tampilan desktop (iframe) tidak berubah.

## Perbaikan 2 — Pratinjau kop & kaki surat gagal di ponsel (wajib)

Di ponsel, tombol **Pratinjau PDF** pada pengaturan kop surat dan kaki halaman selalu berakhir dengan kotak "Pratinjau tidak dapat ditampilkan". Kedua komponen membuat alamat `blob:` (`URL.createObjectURL`), lalu `CanvasPdf` mengambilnya dengan `fetch()`. CSP `connect-src 'self'` memblokir fetch ke `blob:`. Sudah diverifikasi di Chromium: `Connecting to 'blob:…' violates … connect-src 'self'` → `TypeError: Failed to fetch`.

Langkah (tanpa mengubah CSP):

1. Tambahkan prop opsional `data?: Blob` pada `PdfPreview` dan teruskan ke `CanvasPdf`.
2. Di effect pemuatan `CanvasPdf`: bila `data` ada, pakai `new Uint8Array(await data.arrayBuffer())` dan lewati `fetch()`. Periksa `data.type` mengandung `pdf`, sama seperti pemeriksaan `content-type` sekarang.
3. Tambahkan pengaman: bila `url` diawali `blob:` dan `data` tidak diberikan, tampilkan galat yang jelas (mis. `PdfPreview: alamat blob: wajib disertai prop data`), agar pemanggil berikutnya tidak mengulang kesalahan ini.
4. Di `src/components/letters/kop-settings.tsx` dan `footer-settings.tsx`, simpan Blob-nya di state di samping `pdfUrl`: `const blob = await res.blob(); setPdfBlob(blob);` lalu buat URL dari blob yang sama. Render `<PdfPreview src={pdfUrl} data={pdfBlob ?? undefined} … />`.
5. Biarkan tautan **Buka** dan **Unduh** tetap memakai alamat `blob:`. Itu navigasi, bukan fetch, sehingga tidak terkena `connect-src`.
6. Alternatif yang **tidak** dipilih: menambahkan `blob:` ke `connect-src`. Lebih singkat, tetapi melonggarkan CSP produksi untuk masalah yang bisa diselesaikan di kode.

Tes yang wajib ditambahkan (E2E, 390×844, `hasTouch: true`, akun Direktur):

- Buka pengaturan Persuratan → kop surat → **Pratinjau PDF**. Syarat lulus: `[data-testid=pdf-page]` muncul minimal satu, dan tidak ada `role=alert` di dalam `[data-testid=pdf-canvas-preview]`.
- Ulangi untuk kaki halaman.
- Tes desktop yang sudah ada untuk kedua pratinjau tetap memakai iframe dan tetap lulus.

Selesai bila kedua pratinjau tergambar di ponsel dan tidak ada pelanggaran CSP di konsol.

## Perbaikan 3 — Memori kanvas di iPhone/iPad (wajib)

`CanvasPdf` menggambar **semua** halaman sekaligus pada resolusi penuh (lebar × zoom sampai 200% × DPR 2). Saat zoom diganti, set kanvas baru dibuat selagi set lama masih hidup, dan kanvas lama tidak pernah dibebaskan. Safari iOS membatasi memori kanvas total ±384 MB dan luas satu kanvas ±16,7 juta piksel. Melewati batas itu membuat halaman tampil putih atau tab dimuat ulang.

| Skenario | Perkiraan memori |
| --- | --- |
| iPhone 390 px, 200%, kontrak 15 halaman | ±12–13 MB per halaman × 15, ditambah salinan sementara saat ganti zoom → di atas 384 MB |
| iPad potret 820 px (mode kanvas), 200% | ±3.100 × 4.400 px ≈ 55 MB per halaman |

Langkah:

1. **Batasi luas per kanvas.** Konstanta `MAX_CANVAS_PIXELS = 8_000_000` (setengah batas iOS). Skala render = `min(skala yang diinginkan, sqrt(MAX_CANVAS_PIXELS / (lebar dasar × tinggi dasar)))`. Ukuran CSS tetap `cssW`; bila skala dipotong, gambar hanya sedikit kurang tajam.
2. **Render malas.** Setelah dokumen termuat, buat satu placeholder `<div data-testid="pdf-page">` per halaman dengan ukuran CSS dari viewport halaman pada zoom saat itu. Pakai `IntersectionObserver` (root = induk yang menggulir, atau `null` untuk jendela; `rootMargin: "100% 0px"`) untuk menggambar halaman yang mendekati layar.
3. **Bebaskan kanvas.** Halaman yang lebih dari ±2 layar dari posisi baca dibebaskan: `canvas.width = canvas.height = 0; canvas.remove()`, dan render yang sedang berjalan dibatalkan lewat `renderTask.cancel()`. Hal yang sama berlaku untuk semua kanvas saat zoom/lebar berubah dan saat komponen dilepas (unmount), ditambah `doc.destroy()` saat unmount.
4. **Ganti zoom tanpa set ganda.** Saat zoom berubah: perbarui ukuran placeholder lebih dulu (posisi baca dipertahankan dengan logika jangkar yang sudah ada, kini memakai placeholder), bebaskan kanvas lama, lalu gambar ulang hanya halaman yang terlihat.
5. Tandai placeholder yang sudah tergambar dengan `data-rendered="true"`. Atribut `data-testid="pdf-page"` tetap di placeholder, sehingga tes yang ada ("jumlah pdf-page = jumlah halaman") tetap berlaku; tes yang memeriksa isi kanvas cukup menunggu halaman pertama `data-rendered`.

Tes yang wajib ditambahkan (E2E, 390×844, `hasTouch: true`):

- Fixture 20 halaman, dibuat di dalam tes dengan `pdf-lib` (sudah menjadi dependensi), tiap halaman bertuliskan nomornya.
- Pada zoom 200%: di setiap saat, jumlah kanvas ber-`width > 0` paling banyak 6 dan total piksel kanvas tidak lebih dari 40 juta (hitung lewat `page.evaluate`).
- Gulir ke halaman terakhir: halaman 20 menjadi `data-rendered` dan kanvasnya memuat piksel gelap.
- Ganti zoom Pas → 200% → 150% → Pas: batas di atas tetap terpenuhi setelah tiap pergantian.

Selesai bila kontrak 20 halaman dapat dibaca sampai habis di iPhone pada 200%, berganti zoom 5 kali tanpa tab dimuat ulang (uji perangkat fisik, lihat bagian Pengujian).

## Perbaikan 4 — Data demo E2E gagal di akhir tahun (wajib, kerjakan pertama)

E2E gagal di semua cabang, termasuk `main`, sejak ±akhir November sampai 31 Desember tiap tahun. Seed demo hanya memberi kuota cuti untuk tahun berjalan, padahal pengajuan cuti demo Budi jatuh 20–21 hari kerja ke depan (sudah Januari). Akibatnya `globalSetup` E2E berhenti dengan `Saldo cuti 2027 tidak cukup: tersedia 0 hari … diminta 2 hari kerja`. Kesalahan ini bukan buatan PR #9, tetapi menghalangi verifikasinya.

Langkah, di `prisma/seed-demo.ts` (baris `const grantYears`):

```ts
// Pengajuan demo terjauh = 21 hari kerja ke depan (±30 hari kalender + libur); 45 hari memberi ruang.
const lastDemoLeave = addDays(today, 45);
const grantYears = new Set([rangeStart, today, lastDemoLeave].map((d) => Number(d.slice(0, 4))));
```

Tes yang wajib ditambahkan: tes integrasi baru (mis. `tests/integration/seed-demo-year-end.test.ts`) yang mengosongkan database uji dengan helper yang ada, lalu memanggil `seedDemo(prisma, { password, now: new Date("2026-12-20T03:00:00Z") })`. Syarat lulus: tidak melempar galat, dan ada `leaveBalanceEntry` berjenis `GRANT` untuk tahun 2027.

Selesai bila `npm run test:e2e` berjalan tanpa tambalan apa pun pada tanggal hari ini (Desember).

## Perbaikan minor (sebaiknya ikut di PR ini)

| # | Masalah | File | Perbaikan |
| --- | --- | --- | --- |
| M1 | Tombol setinggi 44 px juga di laptop layar sentuh dan iPad lanskap; tata letak desktop ikut berubah | `src/app/globals.css` (`@media (pointer: coarse)` di `@layer base`) | Ganti menjadi `@media (pointer: coarse) and (max-width: 1023px)` |
| M2 | Menu bawah hilang setelah memilih dropdown karena fokus tertinggal di `select` | `src/app/globals.css` (dua aturan `body:has(…:focus)`) | Hapus `select:focus` dari kedua selektor |
| M3 | Bila sekali gagal mengunduh pdf.js (sinyal lemah), pratinjau rusak sampai halaman dimuat ulang | `src/components/pdf-preview.tsx` (`loadPdfjs`) | Tambahkan `.catch((e) => { pdfjsPromise = null; throw e; })` pada promise impor |
| M4 | Baris judul kolom di tabel `stack` tanpa `role="row"`, membingungkan pembaca layar | Semua tabel `<Table stack>` (contoh `src/app/(app)/karyawan/page.tsx:50`) | Pakai `<Tr>` juga di `<thead>` |

Catatan font standar (Helvetica) sudah selesai lewat `standardFontDataUrl` di Perbaikan 1.

## Pengujian & definisi selesai

Karena CI GitHub mati, jalankan semuanya di lokal terhadap PostgreSQL 16 uji (isinya dikosongkan):

```bash
export DATABASE_URL="postgresql://hris:<pass>@localhost:5432/hris_test?schema=public"
export TEST_DATABASE_URL="$DATABASE_URL" DATA_ENCRYPTION_KEY="<kunci uji base64 32 byte>" APP_URL=http://127.0.0.1:3100 CI=true
npm ci && npx prisma migrate deploy
npm run lint && npm run typecheck
npm test                                   # unit + integrasi, ±23 menit
E2E_PORT=3100 npx playwright test --trace off   # build produksi + seluruh E2E
```

Uji di perangkat fisik (wajib sebelum merge, catat hasilnya di PR):

- [ ] iPhone Safari: Direktur membuka surat 2 halaman dari antrean **Perlu tanda tangan**, membaca semua halaman, lalu **Setujui → konfirmasi → terbit**
- [ ] iPhone Safari: kontrak pindaian (hitam-putih) di **Dokumen Saya** terlihat isinya
- [ ] iPhone Safari: dokumen 20 halaman pada 200%, ganti zoom 5 kali, tab tidak dimuat ulang
- [ ] Chrome Android: tiga skenario yang sama
- [ ] Android/iPhone: pratinjau kop surat dan kaki halaman tergambar
- [ ] Papan ketik: form panjang (Pengajuan) dan kotak tulis Obrolan tidak tertutup

Definisi selesai:

- [ ] Perbaikan 1–4 selesai beserta tesnya; M1–M4 selesai atau alasan ditunda ditulis di PR
- [ ] Lint dan typecheck bersih; unit + integrasi dan E2E lulus tanpa tambalan lokal
- [ ] CSP di `next.config.ts` tidak berubah
- [ ] Tampilan desktop (≥ 1024 px, mouse) tidak berubah: pratinjau tetap iframe
- [ ] Uji perangkat fisik di atas lulus

## Penyerahan

1. Push commit ke cabang PR (`claude/awesome-brahmagupta-bv7pvq`), satu commit per perbaikan. Contoh pesan: `fix(pratinjau): PDF pindaian tergambar di ponsel (wasmUrl + font standar)`.
2. Perbarui deskripsi PR: tambahkan bagian **Perbaikan setelah review** (daftar 1–4 dan M1–M4), hasil perintah uji lokal (angka lulus/gagal), dan hasil uji perangkat fisik.
3. Tambahkan satu baris asumsi di `docs/KEPUTUSAN-BISNIS.md` (lanjutan #69/#70): pratinjau ponsel memakai fallback JS pdf.js karena CSP tidak mengizinkan WebAssembly; dokumen pindaian besar dapat sedikit lebih lambat dimuat.
4. Laporkan balik ke Direktur dalam satu pesan: apa yang diperbaiki, hasil uji, dan hal yang belum bisa diuji (bila ada).

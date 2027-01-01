# Deployment & operasional

> **Status produksi (dicatat 7 Des 2026):** aplikasi **sudah go-live di produksi sejak ±pertengahan November 2026** (±3 minggu per 7 Des 2026, konfirmasi Direktur). Setiap pembaruan kini menyentuh data nyata: ikuti urutan [Menerapkan pembaruan yang berisi migrasi](#menerapkan-pembaruan-yang-berisi-migrasi--memeriksa-data-lama) (backup → migrasi → verifikasi). Status bendera modul (Training, Persuratan, Obrolan) di produksi belum tercatat di repo.

## Variabel lingkungan (`.env`)

| Variabel | Wajib | Keterangan |
|---|---|---|
| `DATABASE_URL` | ya | `postgresql://user:pass@host:5432/db?schema=public` |
| `DATA_ENCRYPTION_KEY` | ya | 32 byte base64 untuk enkripsi nomor rekening: `openssl rand -base64 32`. **Simpan terpisah dari database & cadangan.** Hilang = nomor rekening tak terbaca; **mengganti nilainya** membuat data lama gagal didekripsi (belum ada rotasi otomatis). |
| `APP_URL` | ya | URL publik. Produksi wajib `https://` (cookie `Secure`/`__Host-`, pemeriksaan Origin). |
| `APP_TIMEZONE` | tidak | Default `Asia/Jakarta`. Semua "hari ini", jam masuk/pulang, dan batas tidak hadir mengacu ke sini. |
| `TRUST_PROXY` | tidak | `true` **hanya** bila di belakang reverse proxy tepercaya (agar rate limit per-IP memakai alamat klien dari `X-Forwarded-For`). |
| `TRUST_PROXY_HOPS` | tidak | Jumlah proxy tepercaya di depan aplikasi (default `1`; Cloudflare → Nginx = `2`). Alamat klien diambil dari `X-Forwarded-For` sebanyak ini dari **kanan** — entri paling kiri dapat dikirim klien sendiri sehingga tidak pernah dipercaya. |
| `LOGIN_MAX_ATTEMPTS` `LOGIN_WINDOW_MINUTES` `LOGIN_LOCKOUT_MINUTES` | tidak | Default 5 / 15 / 15. |
| `SESSION_IDLE_HOURS` `SESSION_ABSOLUTE_DAYS` | tidak | Default 8 jam tak aktif / 7 hari. |
| `MAX_UPLOAD_MB` | tidak | Default 3 (logo, foto, lampiran). |
| `MAX_DOCUMENT_UPLOAD_MB` | tidak | Default 10 (1–50): batas PDF **dokumen/kontrak**. Samakan dengan batas body reverse proxy — Nginx: `client_max_body_size 12m;` (lebih besar sedikit dari nilai ini) — kalau tidak, unggahan besar gagal di proxy sebelum sampai aplikasi. |
| `SMTP_HOST` `SMTP_PORT` `SMTP_SECURE` `SMTP_USER` `SMTP_PASS` `MAIL_FROM` | tidak | Email (notifikasi & **lupa password mandiri**). Tanpa `SMTP_HOST`+`MAIL_FROM` fitur email nonaktif (notifikasi dalam aplikasi tetap jalan; reset oleh Admin/HR tetap ada). `SMTP_SECURE=true` untuk port 465; selain itu STARTTLS. |
| `WHATSAPP_PROVIDER` `WHATSAPP_TOKEN` `WHATSAPP_API_URL` `WHATSAPP_PHONE_NUMBER_ID` `WHATSAPP_TEMPLATE_NAME` `WHATSAPP_TEMPLATE_LANG` | tidak | WhatsApp: `fonnte` (token), `cloud_api` (token + phone number id; template untuk pesan di luar jendela 24 jam), atau `webhook` (POST JSON `{channel,to,text,app}` ke URL Anda). Kosong = nonaktif. |
| `WEB_PUSH_PUBLIC_KEY` `WEB_PUSH_PRIVATE_KEY` `WEB_PUSH_SUBJECT` | tidak | Notifikasi push **desktop** (Web Push/VAPID). Buat pasangan kunci dengan `npm run push:keys`, tempel ke `.env`; `WEB_PUSH_SUBJECT` berbentuk `mailto:admin@perusahaan.id`. Kosong = fitur nonaktif (kartu "Notifikasi desktop" di Akun menampilkan pesan). **Wajib HTTPS** di produksi (kecuali `localhost`). Private key = rahasia, jangan di-commit; mengganti kunci membuat semua langganan lama tidak valid (karyawan mengaktifkan ulang). Lihat [NOTIFIKASI-DESKTOP.md](NOTIFIKASI-DESKTOP.md). |
| `TRAINING_WORKER` | tidak | `true` (default): pekerja otomasi Training (status harian, pengingat H-1/D-day, eskalasi, catatan pemulihan) tiap jam di dalam aplikasi; idempoten & aman di banyak instance. `false` bila memakai `POST /api/internal/training-daily` (Bearer `CRON_SECRET`). Hanya aktif bila `TRAINING_MODULE_ENABLED=true`. |
| `RETENTION_WORKER` | tidak | `true` (default): pekerja retensi foto absensi di dalam aplikasi (2 menit setelah start lalu tiap 6 jam). `false` bila memakai `/api/internal/retention`. Aman di banyak instance. |
| `CHECKLIST_REMINDER_WORKER` | tidak | `true` (default): pekerja pengingat butir checklist masuk/berhenti (H-1, hari-H, terlambat) tiap jam di dalam aplikasi; idempoten & aman di banyak instance. `false` bila memakai `POST /api/internal/checklist-reminders` (Bearer `CRON_SECRET`). |
| `CONTRACT_REMINDER_WORKER` | tidak | `true` (default): pekerja pengingat SDM di dalam aplikasi — kontrak kerja berakhir (H-3 bulan/H-1 bulan/H-14 hari → Direktur dan HR) **dan ulang tahun karyawan (H-7 → HR dan Direktur)** (3 menit setelah start lalu tiap 6 jam; idempoten & aman di banyak instance; pengingat ulang tahun dijaga tabel `hr_reminder_log`). `false` bila memakai `POST /api/internal/contract-reminders` (Bearer `CRON_SECRET`), mis. cron harian: `0 7 * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://hris.example.com/api/internal/contract-reminders`. |
| `DELIVERY_WORKER` | tidak | `true` (default): pekerja pengiriman antrean di dalam aplikasi, tiap 30 detik. `false` bila memakai pemicu eksternal. |
| `CRON_SECRET` | tidak | ≥ 16 karakter; mengaktifkan `POST /api/internal/deliveries` (Bearer) untuk cron/systemd timer. |
| `PASSWORD_RESET_MINUTES` | tidak | Masa berlaku tautan lupa password; default 30. |
| `TRAINING_MODULE_ENABLED` | tidak | **Bawaan `false`.** `true` menyalakan modul Training & Operations (menu, halaman, API). Di Docker diteruskan lewat `docker-compose.yml`. Aktifkan bertahap setelah migration; lihat [TRAINING-OPS.md](TRAINING-OPS.md) §7 & §10. |
| `CHAT_MODULE_ENABLED` `CHAT_WORKER` `CHAT_RETENTION_MONTHS` | tidak | Obrolan internal. **Bawaan `CHAT_MODULE_ENABLED=false`**; `true` menyalakan menu, halaman, dan API. Pekerja (`CHAT_WORKER`, bawaan `true`) menjalankan retensi isi pesan (bawaan 6 bulan) dan pemulih keanggotaan kanal. **Proxy harus tidak menimbun aliran SSE** (Nginx: `proxy_buffering off`, `proxy_read_timeout` ≥ 600s). Lihat [OBROLAN.md](OBROLAN.md). |
| `ADMIN_EMAIL` `ADMIN_NAME` `ADMIN_PASSWORD` | seed produksi | Super Admin pertama. Tanpa password default; seed gagal bila lemah. |

**Tampilan email (1 Jan 2027):** semua email memakai template HTML bermerek (`src/lib/email/template.ts`; perakit server `src/server/notify/email-builder.ts`) + teks polos cadangan. Identitas (nama, logo, alamat, telepon, email, situs, tagline) dibaca dari **Pengaturan → Perusahaan**; logo disisipkan inline (`cid`), tanpa gambar jarak jauh. Pratinjau semua jenis email: `npx tsx scripts/email-preview.mts <folder>` lalu buka berkas `.html` (uji juga mode gelap & ponsel lewat DevTools). Perakitan HTML yang gagal tidak menghalangi pengiriman: jatuh ke teks polos. Uji: `tests/unit/email-template.test.ts`, `tests/integration/email-branded.test.ts`.

Rahasia hanya dari environment — tidak ada kredensial di kode. `.env` tidak di-commit (`.gitignore`).

## Prasyarat peluncuran: Persuratan & surat tugas

Pembuatan **surat tugas baru hanya lewat Persuratan** (jalur lama dihapus). Karena bawaan `LETTERS_MODULE_ENABLED=false`, instalasi yang diperbarui **tidak dapat membuat surat tugas baru**
sampai modul diaktifkan *dan* disiapkan. Jalankan sebelum deploy (hanya membaca; kode keluar 1 bila ada masalah yang menghalangi, `--strict` juga menggagalkan peringatan):

```bash
npm run check:config -- --strict
```

Yang diperiksa: bendera modul · jenis Surat Tugas (INT-002) aktif · ada akun HR/Direktur yang dapat membuat (HR harus **tertaut ke data karyawan**) · ada penandatangan yang berhak ·
kop surat (alamat/telepon/email) · cap lembaga · tanda tangan Direktur · penanda tangan Bukti Penerimaan Uang Harian (sama dengan slip gaji) · `APP_URL` publik `https://` (dipakai QR) ·
pekerja pengingat · **uji mesin PDF & QR**. Hasil yang sama tampil di **Pengaturan → Kesiapan Persuratan** (Super Admin) dan peringatannya dicatat di log saat aplikasi mulai.
Saat modul MATI: halaman *Surat Tugas & Uang Harian* menjelaskan situasinya (tanpa tombol yang gagal) dan tetap terjangkau dari menu; HR/Direktur yang mencoba membuat mendapat pesan yang
menunjuk ke pemeriksaan ini, bukan "tidak ditemukan". Menguji kedua keadaan bendera: `npm run test:letters-flags`.

## Langkah pertama (server tanpa Docker)

```bash
npm ci
cp .env.example .env     # isi nilai produksi
npm run db:migrate       # prisma migrate deploy
npm run db:seed          # jadwal default + 1 Super Admin (bukan db:seed:dev!)
npm run build && npm start   # port 3000; pasang reverse proxy HTTPS di depannya
```
Health check (tanpa autentikasi): `GET /api/health`.

## Docker (satu server)

Image **dibangun di GitHub Actions, bukan di server** (sejak 1 Jan 2027). `next build` butuh ±2 GB RAM: di VPS produksi (2 core / 3,8 GB, dipakai bersama aplikasi lain) tahap build menghabiskan RAM + swap sampai server tak dapat diakses dan harus di-reboot dari panel. Job `image` di `.github/workflows/ci.yml` berjalan **hanya untuk `main` dan hanya setelah job `test` hijau** (lint, typecheck, unit/integrasi, build, E2E), lalu mendorong dua image ke GitHub Container Registry. **Visibilitas paket mengikuti repo:** selama repo publik, image juga dapat ditarik siapa pun — isinya hanya kode yang sama dengan repo (`.env`, backup, dan data tidak ikut; dijaga `.dockerignore`), tetapi bila repo dijadikan privat, paket ikut privat dan server wajib `docker login` (di bawah).

| Image | Dipakai layanan | Tag |
|---|---|---|
| `ghcr.io/fawwazchaidir-bit/trilogikaedutama-hris` | `app` | `latest`, `sha-<7 karakter commit>` |
| `ghcr.io/fawwazchaidir-bit/trilogikaedutama-hris-tools` | `migrate` (migrasi, seed, backup) | `latest`, `sha-<7 karakter commit>` |

15 versi terakhir tiap image disimpan (cukup untuk rollback); yang lebih lama dihapus otomatis. `docker-compose.yml` sengaja **tanpa `build:`** sehingga server tidak mungkin membangun sendiri.

### Sekali di server: izin menarik image (wajib bila repo/paket privat)

1. GitHub → **Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token (classic)**. Nama mis. `vps-hris-pull`, centang **hanya `read:packages`**, masa berlaku sesuai kebijakan (catat tanggal kedaluwarsanya — setelah lewat, `pull` gagal dan token harus dibuat ulang).
2. Di server: `docker login ghcr.io -u fawwazchaidir-bit` lalu tempel token sebagai password. Kredensial tersimpan di `/root/.docker/config.json` (root saja). Token ini hanya dapat **membaca** paket; ia tidak dapat mengubah kode atau image.

### Pembaruan (deploy)

Tunggu sampai run CI untuk commit di `main` hijau **termasuk job `image`** (Actions → CI → ringkasan run menampilkan tag image). Lalu di server:

```bash
cd /opt/trilogika-hris
/usr/local/bin/hris-backup.sh >> /var/log/trilogika-hris-backup.log 2>&1 && tail -2 /var/log/trilogika-hris-backup.log   # wajib: backup dulu
git pull origin main                   # compose file & skrip terbaru
docker compose pull migrate app        # ±1 menit, tanpa beban build
docker compose up -d                   # migrate (migrasi+seed) → app; aplikasi putus ±30 detik
docker compose ps && docker image prune -f
```
`pull` hanya untuk `migrate app` agar `db` (postgres) tidak ikut diperbarui/di-restart tanpa rencana. Image `migrate` dan `app` berasal dari commit yang sama; `git pull` menjaga `docker-compose.yml` dan `scripts/` di server tetap sejalan dengan image.

### Rollback aplikasi

Isi `HRIS_TAG=sha-<7 karakter commit sebelumnya>` (atau `rollback-<7 karakter>`) di `.env`, lalu `docker compose pull migrate app && docker compose up -d`. Kembalikan ke terbaru dengan menghapus baris itu. **Basis data tidak ikut mundur** (migrasi maju-saja): aman bila migrasi versi baru hanya menambah kolom/tabel (aditif); bila tidak, pulihkan dari backup sebelum deploy (lihat *Cadangan & pemulihan*).

**Titik rollback dari commit lama** (mis. image rollback yang terhapus dari server): Actions → **Image rollback** → *Run workflow* → isi commit. Workflow `.github/workflows/rollback-image.yml` membangunnya di GitHub dengan tag `rollback-<7 karakter>`; tag ini **tidak pernah dihapus** oleh pembersihan otomatis (15 versi). Image versi lama hanya aman dijalankan bersama **backup basis data sezaman**.

### Instalasi baru

```bash
# .env: POSTGRES_PASSWORD, APP_URL, DATA_ENCRYPTION_KEY, ADMIN_EMAIL, ADMIN_PASSWORD
docker login ghcr.io -u fawwazchaidir-bit    # token classic read:packages
docker compose pull migrate app && docker compose up -d     # db → migrate+seed (sekali) → app (127.0.0.1:3000)
```
Aplikasi hanya mendengarkan loopback; pasang Caddy/Nginx dengan TLS. Contoh Caddy: `hris.contoh.id { reverse_proxy 127.0.0.1:3000 }`. Port lain di server (mis. 3001 karena 3000 dipakai aplikasi lain) diatur di `docker-compose.override.yml` server (tidak di-commit).

**Membangun sendiri** (mesin dengan RAM bebas ≥ 4 GB, atau bila registry tidak tersedia): `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`. **Jangan di VPS produksi.** Bila terpaksa, pantau `vmstat 10` di jendela lain dan hentikan (Ctrl+C) saat `si`/`so` terus ribuan; aplikasi lama tetap jalan selama build belum selesai.

## Notifikasi email & WhatsApp

1. Isi variabel SMTP/WhatsApp di `.env`, restart aplikasi.
2. Masuk → **Keamanan & Notifikasi → Kirim email/WhatsApp uji** untuk membuktikan konfigurasi bekerja (dibatasi 5/jam).
3. **Pengaturan → Pengiriman email & WhatsApp** menampilkan antrean (menunggu/terkirim/gagal), alasan kegagalan terakhir, serta tombol *Proses sekarang* dan *Antre ulang yang gagal* (Super Admin).
4. Pengguna memilih saluran & nomor WhatsApp sendiri di *Keamanan & Notifikasi* (format 08…/+62… dinormalisasi).
5. Pemicu eksternal (opsional): `DELIVERY_WORKER=false`, `CRON_SECRET=…`, lalu cron tiap menit: `curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://hris.contoh.id/api/internal/deliveries`.

Catatan: **WhatsApp Cloud API** hanya mengirim teks bebas dalam jendela 24 jam sejak pesan terakhir pengguna; untuk notifikasi proaktif buat template (satu variabel isi `{{1}}`) di Meta, tunggu disetujui, lalu isi `WHATSAPP_TEMPLATE_NAME`. **Fonnte**: sambungkan perangkat WhatsApp di dashboard Fonnte dan isi tokennya. Integrasi dengan penyedia sungguhan belum diuji di lingkungan pengembangan.

## Jam server
Aplikasi dan PostgreSQL **harus tersinkron NTP** (selisih ≤ beberapa detik). Waktu absensi, masa berlaku sesi/tautan reset, batas laju, dan jendela deteksi lokasi memakai jam aplikasi, sedangkan kolom `createdAt` memakai jam basis data; selisih besar membuat perbandingan keduanya keliru (ditemukan pada uji silang waktu — lihat docs/AUDIT.md).

## Foto absensi (bukti dinas luar)
Tidak butuh konfigurasi jaringan. Aplikasi memakai **sharp** (pengolah gambar native; ikut terpasang lewat `npm ci`, memerlukan Linux glibc seperti image `node:22-bookworm-slim`, bukan Alpine) dan font cap di `public/fonts/` (DejaVu Sans Mono Bold, lisensi bebas — ikut disalin ke image oleh `COPY public`). Cap digambar sebagai path vektor, jadi **tidak perlu menginstal font di server**. Kamera & lokasi di browser hanya bekerja lewat **HTTPS**. Foto disimpan di basis data (tabel `stored_files`, ±100–400 KB per foto): perhitungkan pertumbuhan penyimpanan & cadangan (±2 foto/karyawan/hari) dan tentukan masa simpan di Pengaturan (bawaan 6 bulan; foto lebih tua dihapus otomatis tiap 6 jam, ukuran basis data lalu stabil — ruang yang dibebaskan dipakai ulang oleh PostgreSQL). Foto yang dihapus **masih ada di cadangan** sampai `BACKUP_KEEP_DAYS` lewat. Pemicu eksternal (opsional): `RETENTION_WORKER=false` + `CRON_SECRET`, lalu cron harian `curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://hris.contoh.id/api/internal/retention`.

## Cadangan & pemulihan

> **Klien PostgreSQL harus bermajor SAMA PERSIS dengan server.** Klien **lebih lama** ditolak `pg_dump` ("server version mismatch") — paket `postgresql-client` bawaan Debian bookworm adalah **v15**, sedangkan `docker-compose.yml` memakai `postgres:16`. Klien **lebih baru** juga tidak aman: arsipnya memuat perintah yang tidak dikenal server lama (mis. `pg_dump` 17 menulis `SET transaction_timeout`, server 16 menolaknya) sehingga **arsip tidak dapat dipulihkan** — ini terbukti di CI (runner memakai `pg_dump` yang lebih baru). Karena itu `Dockerfile` memasang `postgresql-client-${PG_MAJOR}` dari repositori resmi **PGDG** (`ARG PG_MAJOR=16`) dan **gagal membangun** bila `pg_dump`/`pg_restore` tidak bermajor itu; CI memasang `postgresql-client-16`. Bila Anda menaikkan versi server di compose, naikkan `PG_MAJOR` dan klien di CI bersamaan (tes `tests/unit/backup-scripts.test.ts` menjaga ketiganya tetap sama). `backup.sh` memeriksa versi di awal dan berhenti dengan pesan jelas untuk klien lebih lama maupun lebih baru (kode keluar 1 — **periksa log cron: kode keluar ≠ 0 berarti tidak ada backup**). Di mesin yang memiliki beberapa versi, letakkan `/usr/lib/postgresql/<versi-server>/bin` paling depan di `PATH`.
> Build image di CI/sandbox pengembangan **tidak dapat diuji otomatis** (tidak ada daemon Docker); yang diuji otomatis: kecocokan versi Dockerfile↔compose dan perilaku `backup.sh`/`restore.sh` terhadap PostgreSQL 16 nyata. Setelah membangun image di server, jalankan sekali: `docker compose run --rm migrate pg_dump --version` (harus `16.x`) lalu satu kali `npm run db:backup` + latihan pemulihan di bawah.

```bash
# Cadangan (format custom + verifikasi arsip + checksum + retensi)
DATABASE_URL=… BACKUP_DIR=/var/backups/trilogika-hris BACKUP_KEEP_DAYS=30 npm run db:backup
# DIENKRIPSI (disarankan — arsip berisi data pribadi & gaji): simpan frasa sandi di berkas terpisah (izin 600), lalu
#   BACKUP_PASSPHRASE_FILE=/etc/trilogika/backup.pass npm run db:backup     → hris_*.dump.enc (AES-256-CBC, PBKDF2 600.000 iterasi)
# Pemulihan arsip terenkripsi: BACKUP_PASSPHRASE_FILE=… yang sama saat menjalankan db:restore. Frasa sandi hilang = arsip TIDAK dapat dipulihkan.
# cron harian 01.30:
# 30 1 * * *  cd /opt/trilogika-hris && npm run -s db:backup >> /var/log/trilogika-hris-backup.log 2>&1

# LATIHAN pemulihan (disarankan rutin) — ke database kosong:
createdb hris_restore_check
TARGET_URL=postgresql://…/hris_restore_check npm run db:restore -- backups/hris_YYYYMMDD_HHMMSS.dump
DATABASE_URL=postgresql://…/hris_restore_check npm run db:verify     # jumlah baris + integritas (slip vs item, trigger terpasang)

# Pemulihan nyata ke database berisi — hentikan aplikasi dulu:
CONFIRM_RESTORE=yes TARGET_URL=… npm run db:restore -- backups/hris_….dump
```
- Skrip menolak menimpa database berisi tanpa `CONFIRM_RESTORE=yes` dan memeriksa checksum (berkas `.sha256` menyimpan **nama berkas**, sehingga arsip yang dipindah/disalin ke server lain tetap dapat diperiksa; versi lama menyimpan path dan membuat restore dari `./backups` selalu gagal di langkah ini).
- Verifikasi backup membandingkan jumlah tabel data dalam arsip dengan **jumlah tabel di server** (bukan angka tetap), dan untuk arsip terenkripsi mendekripsi ulang lalu membaca daftar isinya sebelum berkas polos dihapus.
- **Salin arsip ke penyimpanan di luar server.** Tanpa `BACKUP_PASSPHRASE_FILE` arsip **tidak terenkripsi** (backup tetap jadi, dengan peringatan di keluaran): enkripsi sendiri sebelum disalin keluar, atau aktifkan opsi di atas.
- Cadangkan `DATA_ENCRYPTION_KEY` **secara terpisah** dari arsip.
- Pemulihan ke versi aplikasi yang lebih lama tidak didukung: jalankan versi aplikasi yang sama atau lebih baru, lalu `npm run db:migrate`.
- Latihan pemulihan diverifikasi di lingkungan pengembangan: dump 22 tabel (versi Tahap 1; Tahap 2 menambah tabel: pengajuan lembur, catatan lokasi, antrean pengiriman, pemulihan 2FA, tantangan login, token reset) → pulih ke DB kosong → `db:verify` lulus → penimpaan tanpa konfirmasi ditolak.

### Pemeriksaan wajah foto absensi (dependensi & memori)

Fitur ini memakai **`@techstark/opencv-js`** (WebAssembly, Apache-2.0, ±14 MB di `node_modules`) dan model YuNet `public/models/face_detection_yunet_2023mar.onnx` (230 KB, MIT; SHA-256 dan lisensi di `public/models/LICENSE-yunet.txt`). **Tanpa biner native dan tanpa jaringan keluar** saat berjalan. Dimuat malas pada foto pertama yang diperiksa (≈0,3 dtk) lalu dipakai ulang: **tambahkan sekitar 100–300 MB memori** pada server; pemeriksaan diserialkan (satu per satu, ±0,1–0,25 dtk per foto). Di server sangat kecil, biarkan mode **Mati**. Build Docker/standalone memuatnya lewat `outputFileTracingIncludes` di `next.config.ts` (diuji: paket & model ikut tersalin dan engine termuat dari folder standalone). Bila pendeteksi gagal dimuat, absensi **tetap berjalan** (status `UNCHECKED`, peringatan satu kali di log: `[face] pemeriksaan wajah gagal…`).

### Salinan backup di luar server (cron di host)

`npm run db:backup` hanya membuat arsip **di server itu sendiri** — bila disk/server hilang, arsipnya ikut hilang. `scripts/backup-offsite.sh` (`npm run db:backup:offsite`) menyalin arsip **terbaru** ke penyimpanan di luar server, dijalankan **cron di host** (bukan di dalam kontainer; hanya butuh `bash` dan `sha256sum`, plus `rclone`/`rsync` bila dipakai). Semua berkas unggahan (foto, dokumen, gambar obrolan) tersimpan di basis data, jadi satu arsip sudah mencakup semuanya.

```bash
# host: backup 01.30 (di kontainer tools / npm), salin ke luar 02.00 — keduanya dipantau lewat log
30 1 * * *  cd /opt/trilogika-hris && BACKUP_PASSPHRASE_FILE=/etc/trilogika/backup.pass npm run -s db:backup >> /var/log/trilogika-hris-backup.log 2>&1
 0 2 * * *  cd /opt/trilogika-hris && OFFSITE_TOOL=rclone OFFSITE_DEST=remote:trilogika-backup BACKUP_DIR=/var/backups/trilogika-hris npm run -s db:backup:offsite >> /var/log/trilogika-hris-offsite.log 2>&1
```

- **Tujuan** (`OFFSITE_TOOL` wajib, tidak ditebak): `rclone` (object storage S3/B2/Drive/SFTP — `rclone config` sekali di host), `rsync` (server lain lewat SSH, kunci tanpa kata sandi), atau `copy` (folder NAS/disk eksternal yang di-mount).
- **Aturan keras** (kode keluar ≠ 0 = salinan luar TIDAK aman → pantau log/cron): arsip terbaru harus **ada, segar** (`OFFSITE_MAX_AGE_HOURS`, bawaan 36 jam — backup harian yang berhenti terdeteksi, bukan menyalin arsip basi), dan **lolos checksum**; arsip **tidak terenkripsi tidak dikirim keluar** kecuali `OFFSITE_ALLOW_PLAINTEXT=yes` (arsip berisi data pribadi dan gaji — gunakan `BACKUP_PASSPHRASE_FILE`); sesudah disalin, **salinan luar diverifikasi** (rclone `check`, rsync `--checksum`, atau sha256 untuk `copy`).
- **Retensi di tujuan** `OFFSITE_KEEP_DAYS` (bawaan 90 hari; `0` = jangan hapus; tidak berlaku untuk `rsync`, atur di server tujuan). `OFFSITE_DRY_RUN=yes` hanya memeriksa dan menampilkan rencana.
- **Frasa sandi dan `DATA_ENCRYPTION_KEY` jangan disalin ke tempat yang sama dengan arsip.** Frasa sandi dipegang Direktur (bagian berikut); tanpa frasa itu arsip luar tidak dapat dipulihkan.
- **Latih pemulihan dari salinan luar** (bukan dari server) sedikitnya tiap kuartal: unduh arsip + `.sha256`, jalankan `db:restore` ke database kosong lalu `db:verify` (langkah di atas). Salinan yang belum pernah dipulihkan belum terbukti.
- Diuji otomatis (`tests/unit/backup-offsite.test.ts`): mode `copy` dengan folder sungguhan, dan `rclone`/`rsync` dengan pengganti di PATH; tujuh aturan di atas masing-masing punya mutasi yang tertangkap. Penyedia penyimpanan sungguhan (rclone ke bucket Bapak) **belum** dicoba — jalankan `OFFSITE_DRY_RUN=yes` lalu satu kali nyata saat deploy dan cek berkas di tujuan.

### Pemegang frasa sandi cadangan: Direktur

Keputusan (15 November 2026): **Direktur (Super Admin) adalah pemegang frasa sandi cadangan.** Saat keputusan ini dibuat aplikasi belum dideploy; aplikasi go-live ±pertengahan November 2026 — pastikan langkah di bawah benar-benar sudah dijalankan di server produksi.

1. **Pembuatan — saat Direktur hadir** (atau dijalankan Direktur sendiri) di server tujuan:
   ```bash
   npm run backup:passphrase -- /etc/trilogika/backup.pass --show
   ```
   Skrip membuat frasa acak (64 karakter), berkas berizin 600, dan menampilkannya **sekali**. Direktur menyimpannya di **pengelola kata sandi miliknya** *dan* satu **salinan kertas tersegel** di tempat aman terpisah dari server, lalu `clear` layar. Direktur boleh mencatat **sidik jari** (12 karakter heksadesimal; `npm run backup:passphrase -- --fingerprint /etc/trilogika/backup.pass`) untuk memastikan salinannya sama dengan berkas di server. Skrip **tidak pernah menimpa** berkas yang sudah ada.
2. **Pemakaian harian:** `BACKUP_PASSPHRASE_FILE=/etc/trilogika/backup.pass npm run db:backup` (otomatis oleh jadwal; Direktur tidak perlu hadir).
3. **Pemulihan:** hanya dapat dilakukan bersama Direktur — frasa sandi diambil dari pengelola kata sandi / salinan tersegel, ditaruh sementara di berkas berizin 600, dipakai untuk `db:restore`, lalu berkas sementara dihapus. **Latihan pemulihan** berkala (minimal tiap kuartal) dilakukan dengan Direktur sebagai pemegang frasa, ke database kosong.
4. **Jangan** menyimpan frasa di repositori, di tiket/obrolan, di email, atau di folder yang sama dengan arsip. **Pisahkan** dari `DATA_ENCRYPTION_KEY`: dua rahasia itu disimpan di tempat berbeda agar satu kebocoran tidak membuka semuanya.
5. **Mengganti frasa:** buat berkas baru (nama baru); arsip lama tetap dipulihkan dengan frasa lamanya. Catat tiap frasa beserta rentang tanggal arsipnya. Frasa hilang = arsip yang terenkripsi dengannya **tidak dapat dipulihkan**.
6. **Batas yang perlu dipahami:** karena enkripsi simetris dan jadwal harus berjalan tanpa Direktur, **berkas frasa tetap ada di server** (izin 600) dan dapat dibaca siapa pun yang berhak `root` di server itu. "Direktur memegang" berarti Direktur memegang salinan induk dan menjadi syarat pemulihan, bukan bahwa server tidak mampu mendekripsi. Bila diinginkan server **tidak** mampu mendekripsi arsipnya sendiri, opsi lanjutan adalah enkripsi kunci publik (server hanya menyimpan kunci publik; kunci privat hanya Direktur) — belum diimplementasikan.
7. **Jadwal:** belum tercatat di repo walau aplikasi sudah produksi (±pertengahan Nov 2026) — pastikan cron backup sudah aktif di server. Rekomendasi: cron di host (contoh `30 1 * * *` di atas) — paling sederhana dan tidak menambah layanan; layanan terjadwal di compose baru layak bila server tidak punya cron yang dikelola.

## Menerapkan pembaruan yang berisi migrasi & memeriksa data lama

Urutan untuk basis data yang **sudah berisi transaksi nyata** (cadangkan lebih dulu):
1. `npm run db:backup` → `npm run db:backup:offsite` (salin arsip ke luar server).
2. `git pull` → `npm ci` → `npm run db:migrate` (maju-saja). Migrasi terbaru yang relevan: `20261110170000` & `20261113120000` (pengaman uang harian), `20261114130000` (garis kop, aditif, bawaan *ada*), `20261114140000` (**menyalakan kewajiban 2FA untuk Direktur & HR** pada instalasi yang sudah ada — pastikan setiap Super Admin/HR siap mengaktifkan 2FA saat masuk berikutnya).
3. **Audit uang harian (baca-saja):** `DATABASE_URL=… npm run audit:allowance` — tindak lanjuti temuan sebelum penyelesaian akhir berikutnya disetujui/dibayar (lihat [PENYELESAIAN-AKHIR.md](PENYELESAIAN-AKHIR.md)). Baris lama yang tidak dapat dikenali otomatis muncul sebagai `UNLINKED`/`UNLINKED_MATCH` dan perlu pemeriksaan manual; skrip **tidak mengubah apa pun**.
4. `npm run db:verify`, `npm run check:config`, lalu `npm run build` dan restart.

## Pemeliharaan
- **Pembaruan:** Docker — lihat [Pembaruan (deploy)](#pembaruan-deploy) (image dari GitHub, tanpa build di server). Tanpa Docker: `git pull` → `npm ci` → `npm run db:migrate` → `npm run build` → restart. Migrasi bersifat maju-saja; cadangkan sebelum migrasi.
- **Pemulihan akses:** `NEW_USER_PASSWORD='…' npm run user:create -- --email … --name "…" --role SUPER_ADMIN`.
- **Sesi & rate-limit** dibersihkan otomatis (sesi kedaluwarsa > 30 hari dihapus saat login).
- **Audit dependensi:** CI menjalankan `npm audit --omit=dev` (informasi). Peringatan `prisma`/`deepmerge-ts` saat ini hanya menyangkut CLI Prisma (alat build), bukan kode yang melayani permintaan — penilaian dampak dan pilihan pembaruan ada di [SECURITY.md](SECURITY.md#peringatan-npm-audit-deepmerge-ts-pada-rantai-prisma-penilaian-dampak).

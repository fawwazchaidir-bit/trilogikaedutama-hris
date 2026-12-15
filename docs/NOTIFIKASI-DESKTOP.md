# Notifikasi desktop (Web Push) — cara kerja, pengaktifan, dan batasan

Notifikasi yang muncul sebagai **notifikasi sistem di komputer** (pojok layar Windows/macOS/Linux), bahkan saat tab portal tidak sedang dibuka — selama
**peramban berjalan**. Tanpa biaya per pesan, tanpa nomor telepon, tanpa penyedia pihak ketiga yang perlu dikontrak. Fitur ini **khusus desktop**
(perangkat seluler tidak ditawari; di ponsel tetap ada notifikasi di dalam aplikasi/lonceng).

Semua pesan otomatis portal memakai jalur yang sama dengan email/WhatsApp: pengingat tenggat H-1/hari-H, eskalasi, broadcast Direktur, persetujuan, dll. — kini dengan **pilihan jenis per pengguna dan per peran** (bagian 5).

## 1. Alur

```
Peristiwa ──▶ notifyUsers (satu transaksi) ──▶ lonceng dalam aplikasi        (selalu)
                                           ├─▶ antrean `notification_deliveries` saluran PUSH — SATU per perangkat yang diaktifkan pengguna
                                           └─▶ (email / WhatsApp bila dikonfigurasi & dipilih)
Pekerja pengiriman (tiap 30 dtk) ─▶ mengenkripsi pesan untuk peramban itu ─▶ POST ke push service peramban ─▶ peramban menampilkan notifikasi
```

- Pengguna **mengaktifkan sendiri** per peramban: **Keamanan & Notifikasi → Notifikasi desktop → Aktifkan di browser ini** (peramban meminta izin). Tidak ada yang diaktifkan otomatis.
- Pesan **dienkripsi untuk peramban penerima** (RFC 8291, `aes128gcm`) dan ditandatangani dengan kunci VAPID server (RFC 8292). Push service milik peramban
  (Google untuk Chrome/Edge/Opera, Mozilla untuk Firefox, Apple untuk Safari, Microsoft untuk Windows) hanya meneruskan data terenkripsi.
- Klik notifikasi membuka/memfokuskan portal pada halaman terkait (hanya tautan di dalam situs yang dipakai).
- **Keluar dari portal** menghentikan penerimaan di peramban itu (komputer bisa dipakai orang lain); **masuk lagi** mendaftarkannya otomatis bila izin masih diberikan.
  Bila peramban yang sama dipakai pengguna lain, langganan berpindah ke pengguna yang sedang masuk — pemilik lama tidak lagi menerima notifikasi di layar orang lain.
- Langganan yang sudah tidak berlaku (peramban dihapus, izin dicabut) dibersihkan otomatis saat push service menjawab 404/410.
- Maksimal 10 perangkat per pengguna; semuanya terlihat dan dapat dimatikan dari kartu yang sama. Pesan uji dibatasi 5/jam (bersama pesan uji email/WhatsApp).

## 2. Pengaktifan di server (admin sistem)

1. Buat kunci sekali: `npm run push:keys` (hanya mencetak ke layar; tidak menulis berkas dan tidak menghubungi layanan apa pun).
2. Salin ke `.env`: `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` (**rahasia**, jangan di-commit) dan `WEB_PUSH_SUBJECT` (`mailto:admin@domain` atau URL https situs).
   Di Docker, tiga variabel itu diteruskan lewat `docker-compose.yml`.
3. Mulai ulang aplikasi. Situs harus diakses lewat **https** di production (peramban hanya mengizinkan service worker/push pada https; `localhost` boleh saat pengembangan).
4. Setiap karyawan mengaktifkan sendiri di kartu Notifikasi desktop, lalu klik **Kirim notifikasi uji**.

Mengganti kunci VAPID memutus semua langganan lama: karyawan perlu mengaktifkan ulang. Kunci kosong/tidak sepasang = fitur nonaktif (kartu menampilkan "belum diaktifkan oleh admin").

## 3. Keamanan

- **Anti-SSRF**: alamat langganan datang dari peramban pengguna, jadi server hanya mau mengirim ke host push service resmi
  (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`; https, tanpa kredensial/port khusus). Alamat lain ditolak saat mendaftar **dan** saat mengirim; pengalihan (redirect) tidak diikuti.
- Alamat langganan adalah URL rahasia: tidak ditulis ke audit log dan hanya dikembalikan kepada pemiliknya.
- Notifikasi dapat terbaca orang di dekat layar — judul + ringkasan sama dengan lonceng (kode proyek, judul tugas); angka gaji tidak pernah dikirim. Aktifkan hanya di komputer pribadi.
- Service worker (`/sw.js`) hanya menangani push & klik (tanpa cache/offline) dan mengabaikan tautan di luar situs.

## 4. Batasan jujur

- **Belum diuji ke push service sungguhan** (tidak ada akses jaringan keluar di lingkungan pengembangan). Yang teruji: enkripsi **cocok persis dengan vektor uji RFC 8291**, tanda tangan VAPID diverifikasi, alur antrean/pengiriman/pembersihan, service worker (di sandbox), dan antarmuka. Lakukan uji di staging dengan Chrome/Edge/Firefox sebelum diumumkan.
- Penerima harus punya **peramban yang berjalan** (peramban modern umumnya tetap berjalan di latar belakang; bila ditutup total, pesan menunggu di push service sampai peramban dibuka — TTL 24 jam, setelah itu hilang; notifikasi di lonceng tetap ada).
- Safari (macOS 13+) mendukung Web Push, tetapi perilakunya paling ketat; uji secara khusus bila ada pengguna Safari.
- Tidak ada jam tenang, dan satu peristiwa = satu notifikasi per perangkat (sama seperti saluran lain). Pilihan **per jenis** kini ada (bagian 5); pilihan per perangkat belum.
- Hanya desktop. Dukungan ponsel (Android/PWA, iOS) sengaja tidak dibuka.

## 5. Pilihan jenis notifikasi desktop per peran

Notifikasi desktop tidak lagi mengirim *semua* jenis begitu saja: tiap pengguna memilih jenis mana yang tampil di desktopnya, dengan daftar dan bawaan yang dipisah menurut peran akun (Karyawan, Admin/HR, Direktur). Perangkat tetap diaktifkan per peramban (bagian 1–3); bagian ini mengatur **jenis**-nya.

### 5.1 Prinsip

- **Semua notifikasi dalam aplikasi (ikon lonceng) selalu dibuat.** Pilihan di bagian ini hanya mengatur **notifikasi desktop**; jenis yang dikirim ke **email** diatur Direktur (bagian 6); WhatsApp memakai sakelar pribadi tanpa pilihan per jenis.
- **Daftar dipisah menurut peran akun.** Karyawan (Staf/Manajer), Admin/HR, dan Direktur masing-masing hanya melihat jenis yang relevan bagi perannya
  (mis. *Penggajian menunggu persetujuan Anda* hanya untuk Direktur; *Pengajuan perubahan data diri menunggu Anda* hanya untuk Admin/HR dan Direktur).
- **Bawaan berbeda per peran** (mis. pengingat ulang tahun karyawan hidup untuk Admin/HR, mati untuk Direktur). Bawaan katalog dapat **ditimpa Direktur per peran** dari Pengaturan (bagian 6); pengguna tetap menimpa bawaan untuk dirinya sendiri.
- **Hanya selisih yang disimpan** (`notification_preferences`): memilih nilai yang sama dengan bawaan efektif (bawaan katalog atau setelan Direktur) menghapus barisnya, sehingga perubahan bawaan di masa depan ikut berlaku bagi yang belum pernah menyimpang.
- **Jenis keamanan terkunci hidup** (`auth.password_changed`, `employee.bank_changed`) — tidak dapat dimatikan, baik lewat layar maupun API (422).
- **Jenis mendesak** (persetujuan menunggu, kontrak berakhir, eskalasi Merah, keamanan, dll.): notifikasi tetap tampil sampai ditutup (`requireInteraction`) dan dikirim berprioritas tinggi.
- **Jenis yang tidak terdaftar di katalog dianggap hidup**, agar jenis baru yang lupa didaftarkan tidak hilang diam-diam. Tes statis (`tests/unit/notification-catalog.test.ts`) memindai kode sumber dan **gagal** bila ada jenis yang dikirim tetapi tidak terdaftar, atau terdaftar tetapi tidak pernah dikirim.

### 5.2 Cara kerja

1. **Katalog** (`src/lib/notification-catalog.ts`, murni): daftar 65 jenis dengan kategori, label, deskripsi, peran penerima, bawaan per peran, penanda *mendesak* dan *terkunci*.
2. **Penyimpanan**: tabel `notification_preferences` (`userId`, `type`, `desktop`) — hanya selisih dari bawaan.
3. **Gerbang saat antre**: `queueDeliveries` (dipanggil `notifyUsers` dalam transaksi yang sama dengan peristiwanya) hanya membuat pengiriman PUSH untuk jenis yang hidup bagi pengguna itu (pilihan pengguna → bawaan Direktur → bawaan katalog).
4. **Gerbang saat kirim**: `processDeliveries` memeriksa ulang; bila pengguna mematikan jenis setelah antrean dibuat, pengiriman dilewati (`SKIPPED`, "Jenis notifikasi dimatikan pengguna").
5. **Obrolan** punya jalur push sendiri (tanpa baris Notification): `chat.message` (pesan baru) dan `chat.mention` (disebut) mengikuti pilihan yang sama; aturan jeda/bisu per ruang tetap berlaku.
6. **Contoh per jenis**: tombol *Coba* mengirim contoh notifikasi jenis itu ke semua perangkat pengguna (memakai pembatas 5 pesan uji per jam yang sama dengan pesan uji lain).

### 5.3 Layar

*Keamanan & Notifikasi → Jenis notifikasi desktop*: ringkasan ("N dari M jenis aktif · K diubah dari bawaan"), tombol *Hidupkan semua*, *Matikan semua*, *Bawaan peran*;
per kategori: *Hidupkan*, *Matikan*, *Bawaan*; per jenis: kotak centang (tersimpan langsung), penanda *Penting* / *Keamanan · selalu aktif* / *Diubah*, dan tombol *Coba*.

### 5.4 API

| Metode | Alamat | Fungsi |
|---|---|---|
| GET | `/api/push/preferences` | Pilihan akun ini: kelompok & jenis **untuk perannya**, status hidup, bawaan, `isDefault`, `urgent`, `locked`. |
| PUT | `/api/push/preferences` | `{ changes: [{ type, enabled }] }` (maks. 120). Jenis tak dikenal / bukan untuk peran / duplikat / mematikan jenis terkunci → 422. |
| DELETE | `/api/push/preferences` | `{ category? }` — kembalikan ke bawaan peran (satu kategori atau semua). |
| POST | `/api/account/notifications/test` | `{ channel: "PUSH", type? }` — `type` mengirim contoh jenis itu (harus relevan bagi peran). |

Semua aksi tercatat di Audit Log: `account.notify_prefs.update`, `account.notify_prefs.reset`.

### 5.5 Matriks jenis × peran (bawaan)

✓ = hidup bawaan · mati = jenis relevan tetapi bawaannya mati · — = peran itu tidak menerima jenis ini. Matriks ini dibangkitkan dari katalog.

#### Cuti, izin & lembur

Pengajuan, keputusan, dan tinjauan lokasi absensi.

| Jenis | Isi | Karyawan | Admin/HR | Direktur | Sifat |
|---|---|:--:|:--:|:--:|---|
| `leave.submitted` — Pengajuan cuti/izin/sakit menunggu Anda | Seseorang mengajukan cuti, izin, atau sakit yang perlu Anda tinjau. | ✓ | ✓ | ✓ | Bagi atasan/pengganti, HR, dan Direktur |
| `leave.reviewed` — Keputusan pengajuan cuti/izin/sakit Anda | Pengajuan Anda disetujui atau ditolak. | ✓ | ✓ | ✓ |  |
| `leave.cancelled` — Pengajuan cuti/izin/sakit Anda dibatalkan | Pengajuan yang sudah disetujui dibatalkan oleh HR/Direktur. | ✓ | ✓ | ✓ |  |
| `leave.policy` — Kebijakan cuti Anda diperbarui | Kuota, masa berhak, atau aturan saldo negatif Anda berubah. | ✓ | ✓ | ✓ |  |
| `overtime.submitted` — Pengajuan lembur menunggu Anda | Seseorang mengajukan lembur yang perlu Anda tinjau. | ✓ | ✓ | ✓ | Bagi atasan/pengganti, HR, dan Direktur |
| `overtime.reviewed` — Keputusan pengajuan lembur Anda | Lembur Anda disetujui (mungkin dengan menit dikurangi) atau ditolak. | ✓ | ✓ | ✓ |  |
| `overtime.cancelled` — Pengajuan lembur Anda dibatalkan | Lembur yang sudah disetujui dibatalkan. | ✓ | ✓ | ✓ |  |
| `location.flagged` — Absensi lokasi perlu ditinjau | Absensi berbasis lokasi ditandai atau ditolak karena sinyal risiko. | — | ✓ | ✓ |  |

#### Data diri, organisasi & checklist

Perubahan data Anda, struktur atasan, pengajuan perubahan data, dan checklist masuk/berhenti.

| Jenis | Isi | Karyawan | Admin/HR | Direktur | Sifat |
|---|---|:--:|:--:|:--:|---|
| `employee.bank_changed` — Rekening gaji Anda diubah | Rekening gaji Anda diubah oleh orang lain. Segera periksa bila bukan Anda yang meminta. | ✓ | ✓ | ✓ | penting; keamanan (terkunci) |
| `employee.tax_bpjs_changed` — Data pajak/BPJS Anda diubah | Status PTKP/NPWP atau kepesertaan BPJS Anda diubah oleh orang lain. | ✓ | ✓ | ✓ |  |
| `org.changed` — Data organisasi Anda diperbarui | Divisi, jabatan, status, tingkat, atau atasan langsung Anda berubah. | ✓ | ✓ | ✓ |  |
| `org.delegation` — Ditunjuk sebagai pengganti peninjau | Seorang atasan menunjuk Anda meninjau pengajuan timnya selama ia tidak ada. | ✓ | ✓ | ✓ |  |
| `org.report_added` — Bawahan langsung baru | Seseorang kini menjadi bawahan langsung Anda. | ✓ | ✓ | ✓ |  |
| `profile.request` — Pengajuan perubahan data diri menunggu Anda | Karyawan mengajukan perubahan alamat, telepon, rekening, atau data lain. | — | ✓ | ✓ |  |
| `profile.decision` — Keputusan pengajuan perubahan data diri Anda | Pengajuan perubahan data diri Anda disetujui atau ditolak. | ✓ | ✓ | ✓ |  |
| `employee.birthday` — Ulang tahun karyawan (H-7) | Pengingat seminggu sebelum karyawan berulang tahun. | — | ✓ | mati |  |
| `checklist.assigned` — Ditunjuk pada butir checklist | Anda ditunjuk menyelesaikan butir checklist masuk/berhenti karyawan. | ✓ | ✓ | ✓ |  |
| `checklist.reminder` — Pengingat butir checklist | Butir checklist yang menjadi tanggung jawab Anda mendekati atau melewati tenggat. | ✓ | ✓ | ✓ |  |

#### Gaji, slip & penyelesaian akhir

Persetujuan gaji, slip gaji, penyelesaian akhir, dan uang harian.

| Jenis | Isi | Karyawan | Admin/HR | Direktur | Sifat |
|---|---|:--:|:--:|:--:|---|
| `payroll.submitted` — Penggajian menunggu persetujuan Anda | HR mengajukan periode gaji untuk Anda setujui. | — | — | ✓ | penting |
| `payroll.approved` — Penggajian disetujui | Periode gaji yang Anda ajukan disetujui Direktur. | — | ✓ | ✓ |  |
| `payroll.returned` — Penggajian dikembalikan ke Draf | Direktur mengembalikan periode gaji untuk diperbaiki. | — | ✓ | ✓ |  |
| `payslip.issued` — Slip gaji baru tersedia | Slip gaji Anda sudah diterbitkan. | ✓ | ✓ | ✓ |  |
| `payslip.voided` — Slip gaji dibatalkan | Slip gaji Anda dibatalkan dan akan diterbitkan ulang melalui revisi. | ✓ | ✓ | ✓ |  |
| `settlement.submitted` — Penyelesaian akhir menunggu persetujuan Anda | HR mengajukan penyelesaian akhir karyawan yang berhenti. | — | — | ✓ | penting |
| `settlement.approved` — Penyelesaian akhir disetujui | Penyelesaian akhir yang Anda siapkan disetujui. | — | ✓ | ✓ |  |
| `settlement.returned` — Penyelesaian akhir dikembalikan | Penyelesaian akhir dikembalikan ke Draf untuk diperbaiki. | — | ✓ | ✓ |  |
| `allowance.issued` — Bukti Penerimaan Uang Harian terbit | Bukti penerimaan uang harian penugasan Anda sudah diterbitkan. | ✓ | ✓ | ✓ |  |
| `allowance.voided` — Bukti Penerimaan Uang Harian dibatalkan | Bukti penerimaan uang harian Anda dibatalkan. | ✓ | ✓ | ✓ |  |

#### Dokumen & kontrak

Dokumen baru, kontrak yang segera berakhir, dan keputusan lanjut/tidak.

| Jenis | Isi | Karyawan | Admin/HR | Direktur | Sifat |
|---|---|:--:|:--:|:--:|---|
| `document.added` — Dokumen baru untuk Anda | HR mengunggah dokumen kepegawaian milik Anda. | ✓ | ✓ | ✓ |  |
| `document.contract_expiring` — Kontrak segera berakhir | Pengingat H-3 bulan, H-1 bulan, dan H-14 hari sebelum kontrak berakhir. | — | ✓ | ✓ | penting |
| `document.decision` — Keputusan lanjut/tidak kontrak | Direktur memutuskan kontrak dilanjutkan atau tidak (HR menindaklanjuti). | — | ✓ | ✓ |  |

#### Persuratan & Surat Tugas

Surat menunggu tanda tangan, surat terbit/dikembalikan, penawaran, dan Surat Tugas.

| Jenis | Isi | Karyawan | Admin/HR | Direktur | Sifat |
|---|---|:--:|:--:|:--:|---|
| `letter.review` — Surat menunggu tanda tangan Anda | Sebuah surat diajukan kepada Anda untuk disetujui atau ditandatangani. | ✓ | ✓ | ✓ | penting; Bagi yang ditunjuk sebagai penandatangan |
| `letter.cosigned` — Penandatangan tambahan menandatangani | Seorang penandatangan tambahan menyelesaikan bagiannya pada surat Anda. | ✓ | ✓ | ✓ |  |
| `letter.issued` — Surat Anda terbit | Surat disetujui dan sudah bernomor resmi. | ✓ | ✓ | ✓ |  |
| `letter.returned` — Surat dikembalikan untuk revisi | Penandatangan meminta perbaikan pada surat Anda. | ✓ | ✓ | ✓ |  |
| `letter.rejected` — Surat ditolak penandatangan | Penandatangan menolak surat Anda. | ✓ | ✓ | ✓ |  |
| `letter.cancelled` — Surat dibatalkan | Surat terbit Anda dibatalkan; hentikan pemakaian salinan lama. | ✓ | ✓ | ✓ |  |
| `letter.discarded` — Draf surat Anda dihapus | Direktur atau Admin/HR membuang draf surat buatan Anda (draf yang Anda buang sendiri tidak dinotifikasi). | ✓ | ✓ | ✓ |  |
| `letter.takeover` — Surat Anda diambil alih Direktur | Direktur mengambil alih surat yang diajukan kepada Anda. | ✓ | ✓ | ✓ | Bagi penandatangan semula |
| `letter.deal` — Penawaran berstatus Deal | Penawaran yang Anda buat dinyatakan Deal. | ✓ | ✓ | ✓ |  |
| `letter.followup` — Pengingat follow-up penawaran | Jadwal follow-up penawaran jatuh tempo atau terlambat. | ✓ | ✓ | ✓ |  |
| `assignment.issued` — Surat Tugas baru untuk Anda | Anda ditugaskan lewat Surat Tugas yang baru terbit. | ✓ | ✓ | ✓ |  |
| `assignment.cancelled` — Surat Tugas dibatalkan | Surat Tugas Anda dibatalkan; hentikan pemakaian salinan lama. | ✓ | ✓ | ✓ |  |

#### Training & Operations

Penugasan proyek, tugas, pengingat tenggat, serah terima, dan eskalasi pemantauan.

| Jenis | Isi | Karyawan | Admin/HR | Direktur | Sifat |
|---|---|:--:|:--:|:--:|---|
| `training.access` — Akses Training diperbarui | Level akses modul Training & Operations Anda berubah. | ✓ | ✓ | ✓ |  |
| `training.member.added` — Ditambahkan ke proyek pelatihan | Anda menjadi anggota sebuah proyek pelatihan. | ✓ | ✓ | ✓ |  |
| `training.task.assigned` — Tugas baru atau dialihkan kepada Anda | Sebuah tugas proyek ditugaskan kepada Anda. | ✓ | ✓ | ✓ |  |
| `training.task.review` — Tugas menunggu pemeriksaan | Sebuah tugas selesai dikerjakan dan menunggu Anda periksa. | ✓ | ✓ | ✓ |  |
| `training.task.comment` — Komentar pada tugas Anda | Seseorang berkomentar pada tugas Anda. | ✓ | ✓ | ✓ |  |
| `training.task.followup` — Tugas tindak lanjut untuk Anda | Tugas tindak lanjut dibuat saat penutupan proyek. | ✓ | ✓ | ✓ |  |
| `training.task.cancelled` — Tugas dibatalkan saat penutupan proyek | Tugas Anda dibatalkan ketika proyek ditutup. | ✓ | ✓ | ✓ |  |
| `training.handover.needed` — Serah terima pekerjaan diperlukan | Seorang karyawan berhenti dan pekerjaannya di Training perlu dialihkan. | ✓ | ✓ | ✓ | penting; Bagi PIC/Koordinator |
| `training.reminder.due_tomorrow` — Tenggat besok (H-1) | Tugas, milestone, atau item kesiapan Anda jatuh tempo besok. | ✓ | ✓ | ✓ |  |
| `training.reminder.due_today` — Tenggat hari ini | Tugas, milestone, atau item kesiapan Anda jatuh tempo hari ini. | ✓ | ✓ | ✓ |  |
| `training.reminder.start_tomorrow` — Proyek mulai besok | Pelaksanaan sebuah proyek yang Anda ikuti dimulai besok. | ✓ | ✓ | ✓ |  |
| `training.reminder.start_today` — Proyek mulai hari ini | Pelaksanaan sebuah proyek yang Anda ikuti dimulai hari ini. | ✓ | ✓ | ✓ |  |
| `training.escalation.yellow` — Eskalasi: status Kuning | Pemantauan proyek berstatus Kuning. | ✓ | ✓ | ✓ | Bagi pihak yang dieskalasi |
| `training.escalation.yellow_streak` — Eskalasi: Kuning berturut-turut | Status Kuning bertahan 2 hari kerja berturut-turut. | ✓ | ✓ | ✓ | Bagi pihak yang dieskalasi |
| `training.escalation.red` — Eskalasi: status Merah | Pemantauan proyek berstatus Merah dan butuh tindakan. | ✓ | ✓ | ✓ | penting; Bagi pihak yang dieskalasi |
| `training.escalation.red_late` — Eskalasi: Merah berlanjut | Status Merah belum pulih setelah batas waktu. | ✓ | ✓ | ✓ | penting; Bagi pihak yang dieskalasi |
| `training.escalation.overdue` — Eskalasi: milestone kritikal terlambat | Milestone kritikal melewati tenggat. | ✓ | ✓ | ✓ | penting; Bagi pihak yang dieskalasi |
| `training.escalation.overload` — Eskalasi: beban tim berlebih | Beban kerja seorang staf melampaui kapasitas. | ✓ | ✓ | ✓ | Bagi pihak yang dieskalasi |

#### Obrolan

Pesan baru dan sebutan. Isi pesan tidak pernah ditampilkan di notifikasi.

| Jenis | Isi | Karyawan | Admin/HR | Direktur | Sifat |
|---|---|:--:|:--:|:--:|---|
| `chat.message` — Pesan baru di japri, utas, dan kanal | Pesan baru pada ruang yang tidak Anda bisukan (kanal publik hanya bila Anda mengaturnya demikian). Isi pesan tidak ditampilkan. | ✓ | ✓ | ✓ |  |
| `chat.mention` — Anda disebut (@nama) | Seseorang menyebut Anda — tetap dikirim walau ruangnya dibisukan. Isi pesan tidak ditampilkan. | ✓ | ✓ | ✓ |  |
| `chat.report` — Pesan obrolan dilaporkan | Karyawan melaporkan pesan di kanal atau utas. | — | ✓ | ✓ |  |

#### Akun & pengumuman

Keamanan akun dan pesan dari Direktur.

| Jenis | Isi | Karyawan | Admin/HR | Direktur | Sifat |
|---|---|:--:|:--:|:--:|---|
| `auth.password_changed` — Password akun Anda diubah | Password diubah atau di-reset. Segera hubungi admin bila bukan Anda. | ✓ | ✓ | ✓ | penting; keamanan (terkunci) |
| `announcement` — Pesan dari Direktur | Pesan banner/pengumuman yang dikirim sebagai notifikasi. | ✓ | ✓ | ✓ |  |


### 5.6 Tes

Unit `tests/unit/notification-catalog.test.ts` (struktur, pemisahan peran, bawaan, terkunci, penjaga statis terhadap kode sumber); integrasi `tests/integration/notification-prefs.test.ts`
(daftar per peran, simpan hanya selisih, validasi, gerbang antre & kirim, jenis terkunci/tak dikenal, obrolan, contoh per jenis, muatan mendesak — masing-masing penjaga dibuktikan lewat mutasi);
e2e `tests/e2e/05zx-desktop-notification-prefs.spec.ts` (daftar per peran di browser, simpan & muat ulang, kategori, API).

### 5.7 Yang sengaja belum ada

- **Pilihan per perangkat** — pilihan berlaku untuk semua perangkat milik pengguna.
- **Jam tenang** (tidak mengganggu di luar jam kerja).
- **Pilihan email pribadi per jenis** dan **pilihan WhatsApp per jenis** — lihat bagian 6.6.

## 6. Bawaan per peran oleh Direktur, dan jenis notifikasi yang dikirim ke email

Direktur menentukan, **per peran akun** (Karyawan, Admin/HR, Direktur) dan **per saluran** (Desktop, Email), jenis notifikasi mana yang hidup. Tidak semua notifikasi dikirim ke email: bawaan katalog sengaja mematikan jenis yang informatif atau sering muncul.

### 6.1 Prinsip

- **Lapisan penentu** (dari yang terkuat): (1) jenis **keamanan terkunci** selalu hidup, di desktop maupun email; (2) **pilihan pribadi pengguna** (hanya desktop); (3) **bawaan peran yang disetel Direktur**; (4) **bawaan katalog**.
- **Desktop**: setelan Direktur adalah *bawaan* peran. Pengguna yang belum pernah menyimpang langsung mengikutinya; yang sudah memilih sendiri **tidak ikut berubah**. Tombol *Bawaan peran* milik pengguna kembali ke bawaan Direktur.
- **Email**: setelan Direktur adalah *kebijakan lembaga*. Hanya jenis yang dihidupkan yang diantrekan ke email; pengguna tidak memilih per jenis, tetapi sakelar *Kirim ke email* di halaman Akun tetap dapat mematikan email seluruhnya.
- **Pesan obrolan** (`chat.message`, `chat.mention`) tidak pernah dikirim lewat email (hanya notifikasi desktop). Jenis keamanan (`auth.password_changed`, `employee.bank_changed`) selalu diemail.
- **Hanya selisih dari bawaan katalog yang disimpan** (`notification_role_defaults`: `role`, `type`, `channel`, `enabled`, `updatedById`). Memilih nilai yang sama dengan katalog menghapus barisnya; **Bawaan sistem** menghapus semua setelan.
- **Notifikasi di lonceng aplikasi tidak terpengaruh** oleh setelan mana pun.
- **Hanya Direktur** (`settings:manage`): HR dan Staf mendapat 403 pada API dan 404 pada halaman.

### 6.2 Layar

*Pengaturan → Notifikasi per peran* (`/pengaturan/notifikasi`, tautan di halaman Pengaturan):

- Tab per peran (menampilkan jumlah akun aktif dan jumlah perubahan yang belum disimpan); ringkasan "Desktop X/Y · Email X/Y".
- Per kategori dan jenis: kotak centang **Desktop** dan **Email**; email bertanda "—" untuk jenis yang tidak dikirim lewat email; jenis keamanan terkunci (tercentang, tidak dapat diubah). Aksi massal per saluran dan per kategori.
- **Draf, lalu simpan sekaligus**: perubahan ditampung (penanda *Draf*), bar bawah menampilkan "N perubahan belum disimpan" dengan *Simpan perubahan* / *Batalkan*; mengembalikan sel ke nilai semula mengeluarkannya dari draf. Satu penyimpanan = satu catatan audit.
- *Bawaan sistem* per peran atau semua peran (dengan konfirmasi).
- Peringatan bila SMTP (email) atau kunci VAPID (desktop) belum dikonfigurasi: setelan tetap tersimpan.
- Kartu *Jenis notifikasi desktop* milik pengguna (Akun) menampilkan bawaan peran yang berlaku dan keterangan **Email: dikirim / tidak dikirim** per jenis.

### 6.3 API (hanya Direktur)

| Metode | Alamat | Fungsi |
|---|---|---|
| GET | `/api/settings/notifications` | Matriks semua peran × jenis × saluran: `enabled`, `catalogDefault`, `isCustom`, `applicable`, `locked`; jumlah akun per peran; status SMTP/VAPID. |
| PUT | `/api/settings/notifications` | `{ changes: [{ role, type, channel: "DESKTOP"\|"EMAIL", enabled }] }` (maks. 400). Jenis tak dikenal / bukan untuk peran itu / email untuk obrolan / mematikan jenis keamanan / duplikat → 422. |
| DELETE | `/api/settings/notifications` | `{ role?, channel? }` — kembali ke bawaan sistem (kosong = semua). |

Audit: `settings.notification_defaults_update` (memuat daftar perubahan dari→ke) dan `settings.notification_defaults_reset`.

### 6.4 Bawaan email katalog

Dari 65 jenis, **63** dapat dikirim lewat email; bawaannya **hidup** untuk keputusan atas pengajuan, persetujuan menunggu, dokumen resmi (slip gaji, surat, kontrak, uang harian), perubahan data pribadi, eskalasi Merah/milestone terlambat, dan keamanan. Bawaan **mati** (informatif/berfrekuensi tinggi; Direktur dapat menghidupkannya per peran):

| Jenis | Karyawan | Admin/HR | Direktur |
|---|:--:|:--:|:--:|
| `org.report_added` — Bawahan langsung baru | mati | mati | mati |
| `employee.birthday` — Ulang tahun karyawan (H-7) | — | mati | mati |
| `checklist.reminder` — Pengingat butir checklist | mati | mati | mati |
| `letter.cosigned` — Penandatangan tambahan menandatangani | mati | mati | mati |
| `training.access` — Akses Training diperbarui | mati | mati | mati |
| `training.member.added` — Ditambahkan ke proyek pelatihan | mati | mati | mati |
| `training.task.comment` — Komentar pada tugas Anda | mati | mati | mati |
| `training.task.cancelled` — Tugas dibatalkan saat penutupan proyek | mati | mati | mati |
| `training.reminder.due_tomorrow` / `due_today` / `start_tomorrow` / `start_today` — pengingat tenggat & mulai proyek | mati | mati | mati |
| `training.escalation.yellow` / `yellow_streak` / `overload` — eskalasi Kuning & beban | mati | mati | mati |
| `chat.message`, `chat.mention` — pesan obrolan | tidak berlaku | tidak berlaku | tidak berlaku |

Jumlah jenis yang diemail secara bawaan: Karyawan 37 dari 51, Admin/HR 46 dari 61, Direktur 48 dari 63. Matriks desktop lengkap ada di bagian 5.5.

### 6.5 Cara kerja & tes

1. **Penyimpanan**: tabel `notification_role_defaults` (unik `role`+`type`+`channel`; CHECK saluran `DESKTOP`/`EMAIL`), hanya selisih dari katalog.
2. **Logika murni** (`src/lib/notification-catalog.ts`): `catalogDefault`, `effectiveDefault`, `resolveDesktop`, `resolveEmail`, `appliesToChannel`.
3. **Gerbang antre**: `queueDeliveries` memakai `desktopGate` (pilihan pengguna → bawaan Direktur → katalog) untuk PUSH dan `emailGate` (bawaan Direktur → katalog) untuk EMAIL, selain syarat lama (email terkonfigurasi, `notifyEmail` pengguna, alamat ada).
4. **Gerbang kirim**: `processDeliveries` memeriksa ulang EMAIL dan PUSH; bila Direktur mengubah setelan setelah antrean dibuat, pengiriman dilewati (`SKIPPED`, "Jenis notifikasi tidak dikirim lewat email (kebijakan lembaga)" / "Jenis notifikasi dimatikan pengguna"). Email tanpa baris notifikasi (mis. email uji) tidak dipengaruhi.
5. **Tes**: unit `tests/unit/notification-role-defaults.test.ts` (lapisan penentu, saluran, bawaan email katalog); integrasi `tests/integration/notification-role-defaults.test.ts` (izin Direktur, hanya-selisih, validasi, audit, reset, gerbang email antre & kirim, desktop mengikuti bawaan Direktur dengan pilihan pengguna tetap menang, kartu pengguna); e2e `tests/e2e/05zw-notification-role-defaults.spec.ts` (halaman Direktur, draf/simpan/muat ulang, 404/403 untuk HR & Staf, kartu Akun mengikuti). 13 mutasi pada gerbang dan logika semuanya tertangkap.

### 6.6 Yang sengaja belum ada

- **Pilihan email pribadi per jenis** (kini kebijakan lembaga; pengguna hanya punya sakelar email keseluruhan). Dapat ditambahkan: pengguna hanya boleh mematikan jenis yang diizinkan Direktur.
- **WhatsApp per jenis** — WhatsApp tetap mengirim semua jenis bagi pengguna yang mengaktifkannya.
- **Penguncian bawaan desktop oleh Direktur** (memaksa pengguna tidak dapat menyimpang) — kini bawaan saja.
- **Pilihan per perangkat** dan **jam tenang**.

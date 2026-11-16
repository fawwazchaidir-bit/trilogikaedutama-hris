# Hal yang perlu Anda tentukan sebelum operasional

Aplikasi sengaja **tidak mengunci** kebijakan perusahaan. Semua di bawah ini adalah *pengaturan yang dapat diubah* dengan nilai awal yang
**perlu dikonfirmasi**. Tanda ⚠ = berdampak pada uang karyawan.

## 1. Absensi & jadwal
| # | Keputusan | Nilai awal di aplikasi | Dimana diatur |
|---|---|---|---|
| 1 | Hari & jam kerja, toleransi keterlambatan | Sen–Jum 08.00–16.00, toleransi 15 mnt | Jadwal & Libur |
| 2 | Batas jam "tidak hadir" (hari berjalan) | 12.00 | Jadwal & Libur |
| 3 | ⚠ Menit terlambat dihitung dari **jam masuk** atau **setelah toleransi** | Dari jam masuk (masuk 08.21 = 21 mnt) | Pengaturan → Kebijakan |
| 4 | **Hari libur nasional & cuti bersama** tahun berjalan | Kosong (demo hanya memuat 5 tanggal tetap sebagai *contoh*) | Jadwal & Libur — input manual dari SKB resmi |
| 5 | Jadwal khusus (Ramadan, shift) & siapa yang berlaku | Tidak ada | Jadwal & Libur → Penugasan |
| 6 | **Shift lintas tengah malam** (mis. 22.00–06.00): jam pulang lebih awal dari jam masuk = berakhir esok harinya. Shift milik **tanggal ia dimulai**; masa tenggang check-out **6 jam** setelah jam pulang; batas "tidak hadir" boleh dini hari berikutnya; durasi maks. 16 jam | Tidak ada | Jadwal & Libur |
| 7 | Absensi berbasis lokasi: perlu atau tidak, titik, radius, WFH/lapangan | Nonaktif | Pengaturan → Kebijakan |
| 8 | **Pencegahan lokasi palsu**: *tandai saja* (disarankan awal) / *tolak yang berisiko sangat tinggi* / mati. Tidak ada syarat Wi-Fi/jaringan kantor | Tandai saja | Pengaturan → Kebijakan |
| 8a | **Foto absensi bercap lokasi & waktu server** (bukti utama, termasuk **dinas luar**): *mati* / *opsional* / ***wajib pada check-in & check-out*** (disarankan bila ada dinas luar); foto wajib disertai lokasi (izin GPS). Bila ada dinas luar, **matikan radius lokasi** (poin 7) — radius menolak absen di luar kantor | Mati (aktifkan setelah karyawan diberi tahu) | Pengaturan → Kebijakan → Foto absensi |
| 8b | **Masa simpan foto absensi** (bulan). Foto lebih tua dari ini **dihapus otomatis & permanen** (dicek tiap 6 jam); jejak teks cap (waktu server, koordinat, nama, ID) tetap disimpan. Foto yang sedang ditinjau (OPEN) atau terkonfirmasi manipulasi di antrean Tinjauan Lokasi **tidak dihapus**. `0` = selamanya (tidak disarankan). Menurunkan angka menghapus foto lama pada pengecekan berikutnya — tidak dapat dibatalkan | 6 bulan | Pengaturan → Kebijakan → Foto absensi |
| 9 | Berapa hari ke belakang izin/sakit/lembur boleh diajukan | 7 hari | Pengaturan → Kebijakan |

## 2. Cuti
| # | Keputusan | Nilai awal |
|---|---|---|
| 10 | ⚠ **Kuota cuti tahunan BAWAAN** (karyawan tanpa kebijakan khusus) | 12 hari (contoh) — sesuaikan dengan kebijakan & ketentuan berlaku |
| 10b | ⚠ **Masa kerja minimum sebelum berhak cuti** (bawaan lembaga) | 12 bulan. Dapat dikecualikan per karyawan. Selama belum berhak, **pengajuan cuti ditolak** sistem (izin/sakit tetap boleh) |
| 10c | **Kebijakan cuti PER KARYAWAN** (berhak sejak, kuota/tahun, saldo negatif) — dikhususkan oleh HR/pimpinan di halaman karyawan, **alasan wajib**, diaudit, karyawan diberi tahu. HR tidak dapat mengubah kebijakan cutinya sendiri | Ikut bawaan |
| 10d | ⚠ **Aturan tahun pertama:** karyawan yang berhak di tahun Y (mis. berhak 1 Sep 2027) mendapat **kuota penuh tahun Y**, tetapi cuti baru **boleh dipakai sejak tanggal berhaknya**; yang belum berhak sampai akhir tahun Y tidak mendapat kuota tahun Y. **Tidak ada prorata** otomatis — bila kebijakan Anda prorata, gunakan *kuota khusus* atau *Atur saldo*. Cocokkan dengan perjanjian kerja/peraturan perusahaan Anda | Penuh, bukan prorata |
| 10e | **Migrasi data lama:** karyawan yang sudah punya saldo awal cuti sebelum fitur ini diberi kebijakan khusus "berhak sejak tanggal mulai bekerja" (catatan: *dipertahankan dari kebijakan sebelumnya*) agar hak yang sudah ada tidak hilang mendadak. **Tinjau & rapikan** per karyawan | — |
| 11 | Sisa cuti tahun lalu (carry-over), cuti khusus (menikah, melahirkan, dll.) | **Tidak otomatis** — atur saldo per karyawan (Atur saldo, boleh kelipatan 0,5). Tidak ada carry-over otomatis. Pemberian kuota tahunan **tidak otomatis**: jalankan *Terapkan kuota* tiap tahun dan saat ada karyawan yang baru berhak |
| 12 | Saldo boleh minus? | Tidak (bawaan; dapat dikhususkan per karyawan) |
| 13 | Izin & sakit memotong saldo cuti? | Tidak (hanya cuti yang memotong) |
| 14 | **Setengah hari** (izin/sakit/cuti, pagi atau siang): batas pagi/siang = **titik tengah jam kerja** (08.00–16.00 → 12.00). Dihitung 0,5 hari pengajuan + 0,5 hari kerja; bila separuh lainnya tanpa check-in → 0,5 tidak hadir. Satu pengajuan terbuka per tanggal (tidak bisa pagi + siang terpisah — ajukan sehari penuh) | Tersedia |

## 3. Penggajian ⚠
| # | Keputusan | Nilai awal |
|---|---|---|
| 15 | Potongan keterlambatan (per kali / per menit) | **Nonaktif** |
| 16 | Potongan ketidakhadiran (nominal/hari atau gaji ÷ pembagi) | **Nonaktif** |
| 17 | Izin / sakit / cuti ikut memotong gaji? | Izin ya, sakit & cuti tidak (hanya berlaku bila poin 16 aktif) |
| 18 | **Lembur**: *Manual* / ***Hanya yang disetujui & terbukti di absensi*** (disarankan) / *Otomatis dari jam pulang* (tanpa persetujuan); tarif tetap per jam **atau** gaji pokok ÷ pembagi (mis. 173); pengali jam pertama/berikutnya per hari (mis. 1,5× / 2×); minimal/maksimal menit per hari; apakah dibayar hanya sebesar yang terbukti di absensi | **Manual** |
| 19 | **BPJS & PPh 21 otomatis**: nonaktif. Bila diaktifkan: tarif iuran, batas upah, PTKP, tabel TER, lapisan Pasal 17, pengali tanpa NPWP — **semua dapat diubah dan WAJIB Anda verifikasi** (lihat §5) | **Nonaktif** |
| 20 | Komponen potongan kategori BPJS/Pajak yang diisi **manual** per karyawan *menggantikan* perhitungan otomatis untuk karyawan itu | Berlaku |
| 21 | Atribut per karyawan: status PTKP (TK/0…K/3), punya NPWP, peserta BPJS Kesehatan/Ketenagakerjaan. Karyawan baru berstatus magang otomatis bukan peserta BPJS | TK/0, punya NPWP, peserta (magang: bukan) |
| 22 | Komponen pendapatan mana yang masuk **dasar upah BPJS** dan **penghasilan kena pajak** (per komponen) | Gaji pokok + tunjangan jabatan masuk dasar BPJS; semua pendapatan kena pajak |
| 23 | Gaji prorata untuk karyawan masuk/berhenti di tengah periode | **Tidak otomatis** — gunakan *penyesuaian* beralasan |
| 24 | Periode gaji & cut-off absensi, tanggal pembayaran | Dibuat per periode |
| 25 | Siapa yang menyetujui gaji | Super Admin (satu-satunya yang dapat menyetujui/membatalkan) |
| 26 | Format nomor slip | `SG-YYYYMM-Rnn-nnn` (awalan dapat diubah) |
| 26a | **Penanda tangan slip** (nama, jabatan, kota, gambar tanda tangan opsional) — siapa yang menandatangani slip atas nama perusahaan. Dibekukan pada slip saat terbit. **Ini gambar tanda tangan + nama tercetak, BUKAN tanda tangan elektronik tersertifikasi** (yang memerlukan penyelenggara sertifikasi elektronik); bila perlu kekuatan pembuktian lebih, minta pendapat hukum | Kosong (tanpa blok tanda tangan) | Pengaturan → Profil lembaga & slip |
| 26b | **Catatan slip** per karyawan (motivasi / peringatan, maks. 400 karakter), diisi HR sebelum periode diajukan. Isi catatan tercetak pada slip dan dilihat karyawan — jaga nada dan hindari data sensitif | Kosong ("-") | Penggajian → rincian karyawan |

## 3b. Surat Tugas & Uang Harian (di luar slip gaji)
| # | Keputusan | Nilai awal |
|---|---|---|
| 34 | **Tarif uang harian** — tidak ada tarif baku; diisi per orang pada tiap surat tugas oleh HR/pimpinan. Tentukan pedoman (per golongan/jabatan/kota tujuan) dan siapa yang berwenang menetapkan | Diisi manual |
| 35 | Hari yang dibayar = **hari kalender** lama penugasan (boleh dikurangi per orang). Aturan setengah hari/hari perjalanan/akhir pekan ditentukan sendiri lewat kolom *Hari* | Seluruh lama penugasan |
| 36 | ⚠ **Perlakuan pajak/BPJS uang harian** — karena berdiri sendiri **di luar slip gaji, aplikasi TIDAK memasukkannya ke perhitungan PPh 21/BPJS**. Tentukan dengan konsultan pajak apakah/bagaimana uang harian diperhitungkan | Tidak dihitung |
| 37 | ⚠ **Bea meterai** — PDF menampilkan kotak *Meterai Rp 10.000* bila nilai penerimaan **> Rp 5.000.000** (konstanta `MATERAI_THRESHOLD`). Itu hanya penanda; verifikasi ketentuan bea meterai yang berlaku. Tidak ada e-meterai | > Rp 5 juta |
| 38 | **Pemisahan tugas:** HR tidak dapat menugaskan dirinya sendiri atau menerbitkan bukti untuk dirinya (Super Admin). Pembatalan **bukti** hanya Super Admin. Surat tugas & bukti tidak dapat diubah setelah terbit (koreksi = batalkan + terbitkan baru; nomor tidak dipakai ulang) | Aktif |
| 39 | Blok tanda tangan resmi = **penanda tangan slip gaji** (Pengaturan). Bila belum diatur, PDF memuat ruang kosong `( ............ )` untuk tanda tangan basah | Pengaturan slip |
| 40 | Yang tercantum pada Surat Tugas (PDF) termasuk **uang harian rekan setugas** — karyawan yang ditugaskan bersama dapat melihatnya. Pisahkan surat tugas bila tarif tidak boleh saling diketahui | Terlihat |

## 3c. Dokumen & kontrak kerja
| # | Keputusan | Nilai awal |
|---|---|---|
| 41 | **Siapa menerima pengingat** — hanya **Super Admin/pimpinan** (notifikasi dalam aplikasi + email/WhatsApp sesuai preferensi masing-masing). HR melihat status & lencana menu | Pimpinan |
| 42 | **Tonggak pengingat:** H-3 bulan (utama), ditegaskan H-1 bulan dan H-14 hari **selama belum diputuskan**. Tidak diingatkan lagi setelah diputuskan, diperpanjang, atau berakhir. Kontrak yang diunggah saat sudah di dalam jendela langsung memicu satu pengingat terbaru | Aktif |
| 43 | **Keputusan** lanjut/tidak hanya Super Admin; tidak lanjut **wajib alasan**. Keputusan **tidak** menonaktifkan karyawan otomatis dan karyawan **tidak** diberi tahu otomatis — HR menindaklanjuti (surat, penonaktifan pada tanggal berhenti) | Manual |
| 44 | ⚠ Aplikasi menyimpan & menampilkan **hasil pindai**; ia **tidak dapat memverifikasi** keaslian tanda tangan basah atau meterai. Simpan dokumen asli sesuai kebijakan arsip Anda | — |
| 45 | **Batas unggah** `MAX_DOCUMENT_UPLOAD_MB` (bawaan 10 MB) dan batas body reverse proxy (Nginx `client_max_body_size`) harus cukup; hanya PDF diterima. Berkas disimpan di database (ikut cadangan) | 10 MB |
| 46 | **Retensi dokumen** (kontrak = data pribadi): dokumen **tidak pernah dihapus** aplikasi (hanya diarsipkan beralasan) dan ikut cadangan. Tentukan masa simpan setelah karyawan berhenti dan prosedur penghapusan sesuai kewajiban pelindungan data pribadi | Tanpa batas |

## 4. Akses, privasi, notifikasi & operasional
| # | Keputusan |
|---|---|
| 27 | Kebijakan **password** (min. 12 karakter, bukan yang umum). **Lupa password mandiri** (email, tautan 30 menit sekali pakai) aktif bila SMTP dikonfigurasi; reset oleh Admin/HR tetap tersedia. |
| 28 | **2FA (TOTP)**: opsional untuk semua; Super Admin dapat **mewajibkannya untuk Admin/HR & Super Admin**. Tentukan siapa yang menyimpan kode pemulihan Super Admin — kehilangan semua Super Admin ber-2FA tanpa kode pemulihan memerlukan pemulihan lewat terminal (`npm run user:create`). |
| 29 | **Notifikasi email/WhatsApp**: pilih penyedia WhatsApp (Fonnte / Meta Cloud API / webhook sendiri), akun, biaya, dan persetujuan penerima (pelindungan data pribadi). Pesan hanya ringkasan + tautan; angka gaji tidak pernah dikirim. |
| 30 | **Retensi data** — foto absensi sudah otomatis (poin 8b); **belum otomatis**: data absensi, slip, audit log, dan catatan lokasi (`location_checks`, memuat koordinat) disimpan tanpa batas. Tentukan berapa lama masing-masing disimpan dan dasar persetujuan karyawan atas data pribadi & lokasi — konsultasikan kewajiban pelindungan data pribadi yang berlaku. |
| 31 | **Cadangan:** lokasi penyimpanan di luar server, jadwal (harian disarankan; **rekomendasi cron host**, putuskan saat deploy), target pemulihan, dan penyimpanan terpisah **`DATA_ENCRYPTION_KEY`** (hilang = nomor rekening & rahasia 2FA tak terbaca). **Diputuskan 15 Nov 2026: Direktur adalah pemegang frasa sandi cadangan** (dibuat dengan `npm run backup:passphrase`, disimpan di pengelola kata sandi + salinan kertas tersegel; pemulihan melibatkan Direktur; lihat DEPLOYMENT.md). Berkas frasa tetap ada di server karena jadwal berjalan tanpa Direktur; enkripsi kunci publik (server tidak mampu mendekripsi) tersedia sebagai opsi lanjutan bila diminta. | Aktif — lokasi luar server & jadwal menunggu deploy |
| 32 | Hapus akun/data demo: produksi memakai `db:seed` (tanpa data demo). Jangan jalankan seed demo di server produksi. |
| 33 | Hosting, HTTPS, domain, monitoring, dan siapa yang mengelola server/database. |
| 47 | **Pemisahan tugas atas data sendiri (diputuskan 15 Nov 2026):** HR tidak dapat mengubah komponen gaji, absensi, saldo cuti, atau kebijakan cutinya sendiri; Direktur yang menyetel. Cadangan sekarang **dapat dienkripsi** (`BACKUP_PASSPHRASE_FILE`) — keputusan 31 tinggal menetapkan lokasi di luar server & siapa memegang frasa sandi (simpan terpisah dari arsip, seperti `DATA_ENCRYPTION_KEY`). | Aktif |
| 48 | **Perubahan data diri oleh karyawan (diputuskan 15 Nov 2026):** karyawan mengisi sendiri alamat, telepon, kontak darurat, rekening, tempat/tanggal lahir lewat pengajuan; berlaku setelah **HR atau Direktur menyetujui** (Direktur dapat mengambil alih; pengajuan dari akun HR hanya oleh Direktur — HR tidak menyetujui sesamanya). **Pengingat SDM:** kontrak berakhir H-3 bulan / H-1 bulan / H-14 hari ke **Direktur dan HR** (sebelumnya hanya Direktur); ulang tahun karyawan H-7 ke HR dan Direktur. Tinjau: apakah karyawan boleh mengubah **nama bank/rekening** tanpa verifikasi tatap muka (saat ini HR diperingatkan memverifikasi, tidak dipaksa) | Aktif |
| 49 | **Pemisahan tugas diperluas ke data kepegawaian & rincian gaji sendiri (N-02, diputuskan 15 Nov 2026):** HR tidak dapat mengubah rekening/pemilik rekening/PTKP/BPJS/jabatan/status/atasan dirinya (formulir, impor, struktur organisasi) maupun menambah/menghapus penyesuaian dan catatan slip pada item gajinya sendiri di periode Draf; Direktur yang menyetel. Perubahan **rekening** karyawan lain oleh HR memberi notifikasi ke pemilik rekening. **Terbuka:** penjagaan saat ini hanya melarang mengubah data **sendiri**; HR lain masih dapat mengubah data seorang HR secara langsung (pengajuan perubahan data dari akun HR sudah khusus Direktur). Bila ingin lebih ketat (data akun HR hanya disetel Direktur di semua jalur) atau notifikasi juga untuk PTKP/BPJS, putuskan di sini. | Aktif — ada pertanyaan terbuka |
| 50 | **Penanda versi peninjauan surat (N-01, diputuskan 15 Nov 2026):** persetujuan/tanda tangan/pengembalian/penolakan surat wajib membawa versi yang dilihat penandatangan; versi usang ditolak dan halaman memuat ulang. Klien API selain UI wajib membaca `submittedAt` lebih dulu. | Aktif |
| 51 | **Data akun HR/Direktur hanya disetel Direktur di semua jalur (diputuskan 15 Nov 2026):** karyawan yang memiliki akun Admin/HR atau Direktur datanya (kepegawaian, organisasi, gaji, absensi, cuti, jadwal, penyelesaian akhir, surat tugas/uang harian, **dokumen dan kontrak**) hanya disetel Direktur; HR tidak lagi saling mengurus data. Perubahan PTKP/NPWP/BPJS karyawan oleh orang lain juga memberi notifikasi ke pemiliknya. Pengingat akhir kontrak akun HR/Direktur hanya ke Direktur, yang memproses perpanjangan atau **One Month Notice** sendiri. **Konsekuensi:** Direktur menjadi satu-satunya pengelola data HR (termasuk saat HR baru masuk atau berhenti) — pastikan Direktur punya waktu/delegasi lewat akun Direktur kedua bila perlu. Alur tinjauan (persetujuan cuti/lembur/lokasi oleh atasan/HR) tidak diubah. | Aktif |
| 52 | **Pengajuan akun HR hanya diputuskan Direktur (diputuskan 16 Nov 2026):** persetujuan, penolakan, dan pembatalan **cuti/izin/sakit, lembur, dan tinjauan lokasi** untuk karyawan ber-akun Admin/HR hanya oleh Direktur — melengkapi keputusan 51 (data akun HR disetel Direktur) dan aturan pengajuan perubahan data diri. HR lain dan atasan langsung tidak lagi dapat memutuskannya; hanya Direktur yang diberi tahu. **Konsekuensi:** seluruh antrean pengajuan HR menumpuk di Direktur — bila ada lebih dari satu Direktur, siapa pun dapat memutuskan. |
| 53 | **Pilihan notifikasi desktop per jenis dan per peran (16 Nov 2026):** setiap jenis notifikasi (65 jenis, dikelompokkan 8 kategori) dapat dihidupkan/dimatikan pengguna untuk notifikasi **desktop**; daftar dan bawaannya dipisah menurut peran akun (Karyawan, Admin/HR, Direktur). Notifikasi lonceng tetap selalu ada; jenis keamanan terkunci hidup; jenis mendesak tetap tampil sampai ditutup. **Belum ada:** bawaan per peran yang dapat diubah Direktur dari layar (kini ditetapkan di katalog/kode), pilihan per perangkat, jam tenang. |

## 5. ⚠ Wajib diverifikasi sebelum BPJS/PPh 21 otomatis dipakai

Nilai bawaan ditulis berdasarkan ketentuan yang diketahui saat pengembangan dan **bukan nasihat pajak/BPJS**. Anda (atau konsultan) perlu mencocokkan:

- **Tabel TER (PMK 168/2023)** — kategori A (TK/0, TK/1, K/0), B (TK/2, TK/3, K/1, K/2), C (K/3). Pemetaan kategori dan jumlah lapisan (44/40/41) cocok dengan sumber publik, tetapi **ambang & tarif per lapisan harus Anda cocokkan** dengan lampiran peraturan.
- **PTKP** (54 juta + 4,5 juta per status/tanggungan), **biaya jabatan** (5%, maks. 500 ribu/bulan), **lapisan Pasal 17** (5/15/25/30/35%), **pengali tanpa NPWP** (120%).
- **Tarif & batas upah BPJS**: Kesehatan 1%/4% (batas upah 12 juta), JHT 2%/3,7%, JP 1%/2% (**batas upah JP berubah tiap tahun** — nilai bawaan 10.547.400 adalah contoh, perbarui), JKK 0,24% (kelas risiko I; ubah sesuai kelas Anda), JKM 0,3%.
- **Aturan perhitungan** yang diambil aplikasi: bruto = pendapatan kena pajak − potongan absensi/keterlambatan + premi Kesehatan/JKK/JKM yang dibayar perusahaan; Januari–November memakai TER; **masa pajak terakhir** (Desember atau karyawan berhenti pada periode itu) dihitung setahun dan dikurangi PPh yang sudah dipotong (butuh periode gaji sebelumnya berstatus Disetujui/Diterbitkan di sistem; bila tidak lengkap ada peringatan). PTKP & biaya jabatan diprorata untuk karyawan yang bekerja kurang dari setahun. Hasil negatif (lebih potong) dibulatkan ke 0 dengan peringatan — tidak dikembalikan otomatis.
- Pembulatan: half-up pada tiap komponen (belum tentu sama dengan kebiasaan konsultan/aplikasi pajak Anda — cocokkan pada beberapa sampel).

Mengubah konfigurasi **mencabut konfirmasi aturan penggajian**; gaji tidak dapat disetujui sampai Super Admin mengonfirmasi ulang.

## Keterbatasan saat ini (jujur)

- **Lokasi palsu tidak dapat dicegah 100%** oleh aplikasi web. Pencegahan bersifat berlapis: kesegaran pembacaan, akurasi/presisi tidak wajar, titik persis di pusat kantor, koordinat identik berulang/antar karyawan, perpindahan mustahil, dan perangkat baru/dipakai bergantian. Skor adalah **indikator untuk ditinjau HR**, bukan bukti. Seseorang yang mengendalikan permintaan (mis. memanggil API langsung) tetap dapat mengirim koordinat buatan — karena itu bukti utamanya adalah **foto bercap** yang ditinjau manusia (HR melihat tempat, wajah, waktu server, dan koordinat). Penanda "mock location" sungguhan hanya tersedia bila nanti dibuat aplikasi pembungkus (Android/iOS) yang mengirim `mocked`.
- Posisi dari Wi-Fi/jaringan (laptop) sering identik tiap hari; karena itu sinyal "koordinat identik" hanya berlaku untuk akurasi setara-GPS (< 25 m).
- **Penghapusan foto tidak menghapus cadangan.** Foto yang sudah dihapus aplikasi masih ada di berkas cadangan basis data sampai cadangan itu kedaluwarsa (`BACKUP_KEEP_DAYS`, bawaan 30 hari) — masa simpan efektif = masa simpan foto + masa simpan cadangan. Jejak teks cap (koordinat lokasi) juga tetap tersimpan setelah foto dihapus; ia tetap data pribadi, dan dapat dihapus lewat permintaan terpisah bila kebijakan Anda mengharuskan. Retensi hanya berjalan bila pekerja latar aktif (`RETENTION_WORKER`) atau dipicu `POST /api/internal/retention`; periksa audit log `attendance_photo.purge` secara berkala.
- **Foto absensi = bukti untuk ditinjau manusia, bukan jaminan keaslian.** Server mencetak waktu server & koordinat pada foto dan membuang EXIF, tetapi tidak dapat tahu apakah kamera diarahkan ke orang/tempat yang sebenarnya (mis. memotret layar atau foto lain, kamera virtual) maupun apakah koordinat dari perangkat itu benar. Foto memuat wajah karyawan (data pribadi): beri tahu karyawan, tentukan retensi (poin 30), dan batasi peninjau ke HR/Super Admin (pembukaan foto oleh peninjau tercatat di audit).
- **Notifikasi WhatsApp/email belum diuji terhadap penyedia sungguhan** di lingkungan pengembangan (tidak ada kredensial): pembentukan permintaan, antrean, percobaan ulang, dan pencatatan galat diuji dengan pengirim tiruan. Uji dengan "Kirim email/WhatsApp uji" di *Keamanan & Notifikasi* sebelum diandalkan. WhatsApp Cloud API memerlukan template yang disetujui Meta untuk pesan di luar jendela 24 jam.
- Pekerja pengiriman berjalan di dalam proses aplikasi (tiap 30 detik); untuk beberapa instance aman (SKIP LOCKED). Lonjakan besar notifikasi (ratusan karyawan sekaligus saat slip terbit) terkirim bertahap.
- **Penampil PDF dalam aplikasi** memakai penampil bawaan peramban. Sebagian peramban ponsel (mis. Chrome Android, iOS Safari) tidak menampilkan PDF di dalam bingkai atau hanya halaman pertama — gunakan *Buka di tab baru* / *Unduh PDF* (selalu tersedia). Diuji: respons PDF `inline` + header yang benar; tampilan di dalam bingkai tidak dapat diuji otomatis di peramban tanpa kepala.
- **Belum ada:** SSO, edit profil oleh karyawan, multi-lokasi kantor, pengenalan wajah/pencocokan wajah otomatis pada foto absensi (foto hanya ditinjau manusia), pelacakan sisa pinjaman (kasbon hanya potongan berjangka), carry-over cuti otomatis, prorata gaji otomatis, PPh 21 untuk penghasilan tidak teratur/pesangon/THR dengan tarif khusus (gunakan komponen sekali + verifikasi manual), PPh 21 ditanggung perusahaan (gross-up), K/I (penghasilan istri digabung), kategori TER harian.
- **Lembur:** satu pengajuan terbuka per karyawan per tanggal; pengali jam per hari (bukan per hari libur/kerja berbeda seperti ketentuan lembur hari libur) — untuk lembur hari libur dengan tarif berbeda, gunakan komponen/penyesuaian manual.
- **Penyesuaian pendapatan manual** tidak ikut dasar PPh 21/BPJS otomatis (peringatan ditampilkan); catat bonus sebagai komponen sekali (ONE_TIME) agar ikut terhitung.
- **Satu rentang jam per hari** per jadwal; satu penugasan aktif per target pada satu waktu.
- **Docker:** `Dockerfile` & `docker-compose.yml` disediakan dan mode `standalone` yang dipakainya sudah diuji berjalan, tetapi image **belum dibuild** di lingkungan pengembangan ini (tanpa daemon Docker). Uji `docker compose up --build` di server Anda.
- Angka dan tarif pada **data demo** (termasuk "BPJS 1%") hanya contoh.

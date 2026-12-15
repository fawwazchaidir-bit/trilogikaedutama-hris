# Obrolan Internal (live chat)

Fitur obrolan antar karyawan untuk **berkoordinasi mengenai penugasan**: japri (1 lawan 1), kanal (**"Umum" untuk semua karyawan; kanal lain terbatas pada anggota yang dipilih**), dan utas yang terikat pada satu penugasan (Surat Tugas atau proyek/tugas Training). **Default mati** (`CHAT_MODULE_ENABLED=false`): menu tidak tampil, `/obrolan` dan `/api/chat/*` menjawab 404, data tidak dihapus.

Rancangan dan pertimbangannya ada di dokumen rancangan teknis (PDF) yang disetujui pemilik sistem; dokumen ini adalah rujukan **apa yang sekarang dibangun**.

## Keputusan pemilik sistem (9 Nov 2026)

| Hal | Keputusan |
|---|---|
| Arti "penugasan" | **Keduanya**: Surat Tugas dan tugas/proyek Training |
| Japri | Tertutup bagi HR; **Direktur boleh membaca** (baca-saja). Setiap pembukaan dicatat di Audit Log **tanpa isi pesan**, paling banyak sekali per percakapan per 24 jam. Sejak 26 Nov 2026 **tidak ada lagi catatan di dalam ruang japri**; pemberitahuan kepada karyawan lewat Panduan Pengguna dan kebijakan tertulis (lihat Privasi dan kepatuhan) |
| Masa simpan | **6 bulan** (`CHAT_RETENTION_MONTHS`); isi dikosongkan, baris tetap |
| Notifikasi | **Push desktop + lencana** saja. Tanpa email/WhatsApp; isi pesan tidak ikut di notifikasi |

## Jenis ruang dan siapa yang boleh apa

| Jenis | Membaca | Menulis | Catatan |
|---|---|---|---|
| **Japri** | dua orang itu; Direktur (baca-saja, tercatat) | keduanya, selama keduanya aktif | satu japri per pasangan (kunci unik; pembuatan diserialkan, lihat bawah) |
| **Kanal "Umum"** | semua akun aktif | semua akun aktif | dibuat otomatis; tidak dapat diarsipkan; keanggotaan tidak diatur |
| **Kanal terbatas** | **hanya anggota** (pembuat + yang ditambahkan); Direktur dapat memeriksa (baca-saja, tercatat; tidak menjadi anggota) | anggota (kecuali kanal diarsipkan) | dibuat Manajer/HR/Direktur; orang tanpa akses **tidak melihat kanalnya sama sekali** (tidak di daftar, sinkron, lencana, push, atau pencarian; 404 bila dibuka lewat tautan) |
| **Utas penugasan** | siapa pun yang lolos gerbang subjek | penerima tugas / anggota proyek / pemegang kelola; Pemantau baca-saja; surat dibatalkan atau proyek final = baca-saja | dibuka dari tombol **Diskusi** |

### Kanal terbatas (17 Nov 2026)

- **Membuat:** karyawan berlevel **Manajer**, **Admin/HR**, dan **Direktur** (Supervisor dan Staf tidak). Pembuat memilih **anggota awal** dari direktori dan otomatis menjadi anggota.
- **Mengelola** (tambah/keluarkan anggota, arsipkan/pulihkan): **Admin/HR dan Direktur** atas semua kanal terbatas; **Manajer atas kanal yang ia buat sendiri** (dan hanya selama masih berlevel Manajer). Pembuat tidak dapat dikeluarkan. Anggota biasa hanya dapat melihat daftar anggota.
- **Admin/HR yang bukan anggota** mengelola kanal lewat **Kelola kanal** tetapi **tidak membaca isinya**; bila perlu membaca (mis. menindaklanjuti laporan), HR menambahkan diri sendiri — tindakan itu tercatat di Audit Log (`chat.channel_member_add`) dan terlihat sebagai anggota.
- **Pemeriksaan oleh Direktur (1 Des 2026):** Direktur (`chat:audit_access`) dapat **membaca kanal terbatas mana pun tanpa ditambahkan sebagai anggota** — dari **Pemeriksaan Obrolan** (bagian *Kanal terbatas*; kanal diarsipkan juga). Tampilannya **baca-saja** (tanpa kotak tulis, tanpa lapor/moderasi), **tidak mengubah daftar anggota, status baca, lencana, atau push siapa pun, dan tidak ada pemberitahuan kepada anggota maupun pembuat kanal**. Yang tercatat hanya di **Audit Log**: `chat.channel_audit_read` (siapa, kanal apa, kapan; **tanpa isi pesan**), paling banyak sekali per kanal per 24 jam. Kanal "Umum" tidak termasuk (sudah terbuka untuk semua). Direktur yang sudah menjadi anggota membaca seperti biasa (tidak dicatat sebagai pemeriksaan). Gambar pada kanal itu ikut dapat dibuka (aturan yang sama dengan pemeriksaan japri).
- **Anggota baru** dapat membaca riwayat kanal tanpa tumpukan lencana lama. **Anggota yang dikeluarkan** langsung kehilangan akses (daftar, baca, tulis, push). Sebutan (`@nama`) hanya menjangkau anggota. **`@all` (alias `@semua`, 15 Des 2026)** menyebut **seluruh anggota ruang** selain pengirim (akun aktif): setiap penerima mendapat baris sebutan → pesan tersorot "disebut", hitungan sebutan belum dibaca (amber) pada daftar ruang, dan push "Anda disebut" (tetap mengikuti pilihan notifikasi/bisu masing-masing). Pengirim yang berhak: di **kanal** — Admin/HR, Direktur, atau **pengelola kanal** itu (mis. Manajer pembuatnya); di **utas penugasan** — peserta mana pun; **japri** — tidak berlaku. Dikenali bila berdiri sendiri sebagai kata (awal teks, spasi, "(" atau kutip di depan; spasi/tanda baca/penutup kurung di belakang) — bukan `ani@all.com` atau `@allison`; tidak dihitung dalam batas 10 sebutan per pesan. Di komposer, mengetik `@` menawarkan "@all" kepada yang berhak; pesan menampilkannya sebagai lencana. Menyunting pesan untuk menambah/membuang `@all` memperbarui sebutan (penambahan dicek izinnya; tidak mengirim push ulang). Penerima kanal = baris anggota (kanal "Umum": semua akun yang pernah membuka Obrolan); utas penugasan: yang masih berhak membaca. Diuji: `tests/integration/chat-mention-all.test.ts`, `tests/e2e/05zzl-chat-mention-all.spec.ts`.
- **Arsip**: kanal hilang dari daftar semua anggota dan tidak dapat ditulisi; dapat **dipulihkan** dari *Kelola kanal* (bagian "Diarsipkan"). Tidak ada hapus permanen (pesan tidak pernah dihapus).
- **Kanal lama** (dibuat sebelum aturan ini) tetap berisi anggota yang sudah ada; akun baru tidak otomatis masuk ke kanal selain "Umum", dan pengelola dapat menyesuaikan anggotanya.
- **Tampilan**: tombol **Kanal baru** (nama + pemilih anggota) dan **Kelola kanal** (daftar kanal yang dapat dikelola, tombol *Anggota*, *Arsipkan*, *Pulihkan*) di atas daftar ruang bagi Manajer/HR/Direktur; menu di header kanal (*Kelola anggota* / *Lihat anggota*, *Arsipkan kanal*); kanal terbatas bertanda gembok.

### Gambar di Obrolan (27 Nov 2026)

- **Pengaturan global oleh Direktur** (Pengaturan → *Obrolan: gambar dan berkas*): sakelar Aktif/Mati untuk **semua peran, termasuk Magang**, dan batas ukuran per gambar (1–10 MB, bawaan 5). **Bawaan MATI** (privasi); perubahan tercatat di Audit Log (`settings.chat_update`). Tidak ada pengaturan per kanal.
- **Jenis berkas:** hanya **JPG, PNG, WebP**, dicek dari **isi berkas** (bukan ekstensi). SVG, GIF, PDF, dan lainnya ditolak. Gambar **selalu diproses ulang di server menjadi JPEG**: EXIF/GPS dibuang, orientasi diterapkan, diperkecil (sisi terpanjang ≤ 1600 px), latar transparan menjadi putih. Berkas berbahaya yang menyamar tidak lolos; gambar rusak ditolak dengan pesan jelas.
- **Cara kirim:** tombol **Gambar**, tempel dari papan klip (**Ctrl+V**), atau seret-lepas ke kotak tulis. Maks. **4 gambar per pesan** (dengan atau tanpa keterangan teks; pesan boleh berisi gambar saja) dan **60 gambar per pengguna per jam**. Satu permintaan multipart (`payload` + `image`); gambar dan pesan disimpan **satu transaksi**, kirim ulang (`clientMsgId` sama) tidak menggandakan.
- **Tampilan:** thumbnail di pesan, klik untuk memperbesar. Pratinjau daftar ruang "📷 Foto". Push desktop tidak menampilkan gambar (tetap tanpa isi pesan).
- **Akses:** gambar dibuka lewat `/api/files/:id` (kind `CHAT_IMAGE`, `private, no-store`) **hanya oleh yang berhak membaca ruangnya** (anggota; Direktur untuk pemeriksaan japri/kanal terbatas, tercatat). HR tidak dapat membuka gambar japri; non-anggota kanal terbatas ditolak. **Pesan yang dihapus pengirim atau disembunyikan moderator → gambarnya tidak dapat dibuka siapa pun.**
- **Retensi:** gambar ikut masa simpan pesan (bawaan 6 bulan): saat pesan dibersihkan, **berkas dihapus permanen** dan baris `chat_attachments` menyisakan jejak (ukuran, waktu, `purgedAt`); tampil "Gambar telah dibersihkan sesuai masa simpan". Ruang `legalHold` ditahan.
- **Privasi:** gambar tersimpan di basis data sehingga **ikut cadangan** selama masa simpan, sama seperti catatan foto absensi. Ingatkan karyawan agar tidak mengirim gambar dokumen pribadi atau slip gaji di kanal.

### Berkas di Obrolan (1 Des 2026)

Berkas (PDF, dokumen kantor, CSV, teks) dikirim lewat tombol **Gambar/berkas** yang sama dengan gambar dan **memakai sakelar global yang sama** (Pengaturan → *Obrolan: gambar dan berkas*; bawaan **mati**; semua peran termasuk Magang).

- **Jenis diizinkan** — ditentukan dari **isi berkas**, bukan ekstensi atau Content-Type: **PDF**, **Word (.docx)**, **Excel (.xlsx)**, **PowerPoint (.pptx)** berformat OOXML **tanpa makro**, serta **CSV** dan **TXT** (UTF-8 bersih; ekstensinya `.csv`/`.txt`).
- **Ditolak:** program/skrip yang dapat dijalankan, arsip (ZIP/RAR/7z), SVG/HTML, Office lama (.doc/.xls/.ppt), format bermakro (.docm/.xlsm/.pptm; juga `vbaProject.bin` / `macroEnabled` di dalam .docx dll.), berkas rusak atau kosong, dan teks biner bernama `.txt`. Pemeriksa hanya **mendaftar isi paket OOXML** (tanpa mengekstrak; menolak > 5.000 entri atau > 200 MB terurai).
- **Batas:** **5 MB per berkas** (tetap; batas 1–10 MB pada pengaturan hanya untuk gambar); **4 lampiran per pesan, gambar + berkas digabung**; 60 lampiran per pengguna per jam (digabung).
- **Nama:** nama tampil dirapikan (jalur folder, karakter kontrol, dan pembalik arah teks dibuang; ekstensi dipaksa sesuai hasil deteksi sehingga `fatura‮gpj.exe` tidak menyamar).
- **Akses & unduhan:** `/api/files/:id` (kind `CHAT_FILE`), aturan sama dengan gambar (hanya yang berhak membaca ruangnya; pesan dihapus/disembunyikan/dibersihkan → tak dapat dibuka). **Selalu `Content-Disposition: attachment`** + `nosniff` + CSP sandbox + `private, no-store`: tidak pernah dirender di dalam portal.
- **Retensi:** ikut pesan (bawaan 6 bulan) — berkas dihapus permanen, jejak (nama, ukuran, waktu) tetap; ikut cadangan basis data selama masa simpan.
- **Batas yang diakui:** **tidak ada pemindai virus**. Hanya jenis berkas yang diperiksa; isi PDF/Office yang sah tetap bisa memuat tautan atau konten menipu, dan sel CSV berawalan `=`/`+`/`-`/`@` dapat dieksekusi sebagai rumus bila dibuka di Excel. Ingatkan karyawan untuk memperlakukannya seperti berkas dari pihak luar.

- Diuji: `tests/integration/chat-images.test.ts` (14: pengaturan, jenis berkas, EXIF/orientasi/ukuran, batas per pesan & per jam, idempotensi, Magang, akses japri/kanal, dihapus/disembunyikan, retensi, parser multipart) dan e2e `05rr-chat-images`; 7 mutasi tertangkap.

### Arsip utas penugasan (27 Nov 2026)

Penugasan yang sudah lewat meninggalkan tumpukan utas di daftar **Penugasan**. **Hanya Direktur** (izin `chat:audit_access`) yang dapat merapikannya:

- **Arsipkan / Pulihkan.** Utas terarsip **hilang dari daftar, sinkronisasi, lencana belum-dibaca, dan push SEMUA peserta** (termasuk HR) dan tidak dapat ditulisi; isi pesan **tetap utuh** dan kembali penuh saat dipulihkan. Tombol **Diskusi** pada Surat Tugas yang utasnya terarsip menjawab "diarsipkan oleh Direktur" (bukan galat samar) — utas **tidak dibuat ulang** diam-diam.
- **Tidak ada hapus permanen.** "Dihapus" pada permintaan ini diwujudkan sebagai arsip, konsisten dengan seluruh obrolan (pesan tidak pernah di-`DELETE`; dijaga trigger basis data dan retensi 6 bulan).
- **Tampilan.** Tombol **Kelola penugasan** (Direktur) di atas daftar ruang membuka dialog: daftar semua utas penugasan (aktif lebih dulu) dengan judul penugasan, jumlah peserta/pesan, dan waktu pesan terakhir; filter *Aktif / Terarsip / Semua*, pencarian, tombol **Pilih yang tidak aktif > 30 hari**, dan **Arsipkan / Pulihkan terpilih** (banyak sekaligus, maks. 200). Di dalam utas, menu **Kelola utas → Arsipkan utas**.
- **Aturan.** Satu permintaan bersifat atomik: bila satu ID bukan utas penugasan, seluruh perubahan dibatalkan (404). Utas yang sudah berstatus tujuan dilewati (`skipped`). Tiap perubahan tercatat di Audit Log (`chat.subject_archive` / `chat.subject_restore`).
- **API:** `GET /chat/subjects/manage` (daftar kelola) · `PATCH /chat/subjects/archive {ids, archived}`. Uji: `tests/integration/chat-subject-archive.test.ts`, e2e `05zzc-chat-subject-archive`.

Gerbang subjek **meminjam aturan modul asal**: Surat Tugas → penerima tugas atau `assignment:view_all`; proyek/tugas Training → `loadProjectAccess` (hak lihat proyek, sudah memangkas Magang). Keanggotaan tersimpan (`chat_members`) **untuk japri dan kanal terbatas adalah sumber izin**; untuk utas penugasan dan "Umum" hanya untuk belum-dibaca dan preferensi (izinnya dihitung): anggota yang dikeluarkan dari proyek kehilangan akses seketika. Tanpa hak baca → **404** (keberadaan ruang tidak bocor); hak baca tanpa hak tulis → 403. Akses ruang berpusat di `src/server/services/chat/shared.ts` (`resolveAccess`).

## Cara kerja realtime

SSE hanya sebagai **bel**: `GET /api/chat/stream` memeriksa tiap 2 detik (satu kueri) apakah nomor urut/revisi ruang milik pengguna berubah, lalu mengirim `sync {id, lastSeq, rev}`. **Isi pesan tidak pernah lewat aliran**; klien mengambilnya lewat REST yang otorisasinya lengkap (`GET /rooms/:id/messages?afterSeq=`). Tanpa dependensi baru, aman di banyak instance, tanpa lengket-sesi.

- Aliran: maks. 3 per pengguna (yang tertua ditutup), umur 10 menit (klien menyambung ulang otomatis), sesi diperiksa tiap ±60 detik **tanpa menggeser jendela idle**, header `no-transform` + `X-Accel-Buffering: no`.
- Klien (`ChatProvider`): satu aliran per tab dipakai bersama oleh lencana menu dan halaman; aliran putus/terblokir → **polling cadangan tiap 8 detik**; tab tersembunyi > 5 menit → aliran ditutup.
- **Status klien disimpan di store eksternal (`useSyncExternalStore`), bukan React Context.** Nilai context yang berubah menjalar ke seluruh pohon dan memaksa batas Suspense yang masih mengalir dihidrasi lebih awal sehingga konten halaman terduplikasi di DOM (terlihat saat uji E2E). Context hanya membawa referensi store yang tidak pernah berubah.
- Nomor urut per ruang tanpa celah (baris ruang terkunci saat kirim) sehingga kursor `afterSeq` tidak pernah melewatkan pesan. Kirim idempoten lewat `clientMsgId`.

## Fitur

Kirim/baca (muat ke atas), belum-dibaca + penanda "Belum dibaca", **sebut @nama** (token `@[Nama](uuid)`; `@semua` hanya moderator di kanal), balas, **sunting 15 menit** (isi lama disimpan di riwayat), hapus (disembunyikan; isi tersimpan sampai retensi), **kartu rujukan penugasan** (diselesaikan per pembaca: yang tidak berhak hanya melihat "tidak memiliki akses"), moderasi kanal oleh HR/Direktur (alasan wajib, tercatat tanpa isi), **laporkan** pesan (kanal/utas → HR & Direktur; japri tidak), bisukan / mode notifikasi per ruang, **Pemeriksaan Japri** untuk Direktur (`/obrolan/pemeriksaan`).

**Tampilan pesan gaya WhatsApp (15 Des 2026).** Pesan **sendiri di kanan** (gelembung berwarna, **foto profil di sisi kanan gelembung**), pesan **orang lain di kiri** (gelembung putih, foto di sisi kiri); foto hanya pada pesan pertama tiap kelompok. Nama pengirim tampil pada pesan pertama tiap kelompok di **kanal dan utas penugasan** (juga saat Direktur memeriksa japri, karena tidak ada "pesan sendiri"); di japri tidak perlu. Jam tampil di tiap gelembung. Ponsel: gelembung maks. 85% lebar layar, tombol aksi pesan (Balas/Sunting/Hapus/Laporkan) selalu tampak di layar sentuh, dan daftar aksi memilih sisi serta arah buka otomatis agar tidak terpotong (juga untuk pesan pendek). Kotak obrolan di desktop mengisi tepat sisa tinggi layar (diukur dari posisinya, ikut berubah saat jendela diubah ukurannya) sehingga halaman tidak dapat ditarik ke bawah melewatinya; tinggi minimum 24rem.

**Catatan teknis (jebakan):** kolom pesan (`role="log"`) wajib `relative`. Elemen `sr-only` pada tiap gelembung (`position:absolute`) tanpa leluhur ber-`position` mengacu ke dokumen dan lolos dari `overflow` kotak obrolan, sehingga **tinggi halaman bertambah mengikuti seluruh riwayat** (ribuan px area kosong yang dapat digulir — terukur 3.600 px pada kanal 300 pesan). Diuji dengan riwayat panjang: `tests/e2e/05zzm-chat-long-history.spec.ts`.

**Centang terkirim/dibaca (15 Des 2026).** Pada pesan **sendiri** yang masih utuh: ✓✓ abu-abu = terkirim, ✓✓ **biru** = dibaca. DTO pesan memuat `receipt: { read, total }` (jumlah saja, tanpa identitas; `null` untuk pesan orang lain/dihapus/sistem): `total` = anggota lain yang akunnya **aktif**, `read` = yang penanda baca (`lastReadSeq`) sudah ≥ nomor urut pesan. Japri: biru bila lawan bicara sudah membaca. Kanal: biru bila **semua** anggota lain aktif sudah membaca; tooltip "Terkirim · dibaca X dari Y". **Utas penugasan:** baris anggota bukan sumber izin, jadi audiens dihitung ulang = peserta saat ini + pemilik baris yang masih berhak membaca (peserta yang belum membuka utas dihitung belum membaca; yang aksesnya dicabut tidak menahan centang biru). Lawan bicara nonaktif (`total` = 0) → tampil terkirim saja. **Langsung:** `POST rooms/:id/read` yang benar-benar memajukan penanda menaikkan `rev` ruang (bel SSE) sehingga layar pengirim mengambil ulang halaman terbaru; hanya untuk ruang ≤ `CHAT_LIMITS.receiptLiveMaxMembers` (12) agar kanal besar tidak membangunkan ratusan klien (di kanal besar centang menyusul saat daftar pesan diambil). Klien menyegarkan halaman terbaru bila `rev` naik lebih banyak daripada jumlah pesan baru (sunting/hapus/moderasi/pembacaan); `POST rooms/:id/read` mengembalikan `{ bumped, rev }` agar klien pembaca tidak mengambil ulang gara-gara bel pembacaannya sendiri. Penandaan dibaca dijalankan ulang saat tab kembali terlihat/fokus. **Batas yang diketahui:** penyegaran hanya mengambil 50 pesan terbaru, jadi centang pesan sendiri yang lebih lama dari itu baru benar setelah daftar dimuat ulang. Pembukaan oleh Direktur (baca-saja) tidak punya status baca. **Sakelar global (Direktur, bukan per orang):** Pengaturan → "Obrolan: lampiran dan tanda dibaca" → "Tampilkan tanda dibaca" (`company_settings.chatReadReceiptsEnabled`, bawaan nyala; diubah lewat `PUT /settings/chat`, tercatat di Audit Log `settings.chat_update`). Dimatikan: server mengirim `receipt {0,0}` (hanya ✓✓ abu-abu "Terkirim"), tidak ada info pembaca yang keluar, dan pembacaan tidak lagi membangunkan pengirim; penanda baca tetap tersimpan sehingga menyalakan lagi langsung benar. Diuji: `tests/integration/chat-receipts.test.ts`, `tests/e2e/05zzk-chat-receipts.spec.ts`.

**Daftar ruang dapat diringkas (26 Nov 2026).** Judul **Kanal / Penugasan / Japri** adalah tombol: klik untuk meringkas atau membuka kelompok itu (panah + jumlah ruang). Bawaan **terbuka semua**. Aturan: (1) kelompok yang diringkas **tetap menampilkan total belum dibaca** pada judulnya (kuning bila ada yang menyebut Anda), sehingga pesan penting tidak tertutup; (2) ruang yang **sedang dibuka tetap tampil** di kelompoknya; (3) **saat mencari**, semua kelompok terbuka dan tombolnya dinonaktifkan sementara; (4) pilihan **diingat per peramban** (`localStorage` kunci `obrolan.collapsed.v1`; bila penyimpanan diblokir, berlaku selama halaman terbuka) — murni kenyamanan tampilan, tidak tersimpan di server dan tidak memengaruhi akses, lencana, atau push. Logika murni: `src/lib/chat/section-collapse.ts`; penyimpanan: `src/components/chat/use-collapsed-sections.ts`.

Isi pesan ditampilkan sebagai **teks biasa** (tanpa HTML/markdown); hanya sebutan dan tautan http(s) yang dibuat berupa elemen, dengan `rel="noopener noreferrer nofollow"`.

## Push desktop

Hanya langganan perangkat yang sengaja diaktifkan. Aturan (`shouldPush`): japri/utas = semua pesan; kanal = hanya bila disebut (atau mode "semua"); tidak dikirim bila penerima baru saja melihat ruang (≤ 20 dtk), dibisukan (kecuali disebut), atau dalam jeda 60 detik per ruang (kecuali disebut). Antrean memakai outbox yang sudah ada (`notification_deliveries`, kini dengan kolom `href` dan `tag`); tidak ada baris `Notification` per pesan dan **tidak ada email/WhatsApp**.

## API (`/api/chat/…`, semua memakai pembungkus `route()`)

`GET rooms` · `GET rooms/:id` · `GET|POST rooms/:id/messages` · `POST rooms/:id/read` · `PATCH rooms/:id/prefs` · `POST direct` · `GET directory?q=` · `POST subjects {type,id}` · `GET sync` · `GET refs` · `PATCH|DELETE messages/:id` · `POST messages/:id/report` · `POST messages/:id/moderate` (`chat:moderate`) · `GET|POST channels` (daftar kanal yang dapat dikelola / buat kanal `{name, memberIds?}`) · `PUT /api/settings/chat` (Direktur: sakelar & batas ukuran gambar) · `POST rooms/:id/messages` menerima multipart (`payload` + `image` ≤ 4) · `GET subjects/manage` · `PATCH subjects/archive {ids, archived}` (Direktur: arsip/pulihkan utas penugasan) · `PATCH channels/:id {archived}` · `GET|POST channels/:id/members` · `DELETE channels/:id/members/:userId` · `GET audit/rooms` (`chat:audit_access`) · `GET stream` (SSE).

Izin: `chat:moderate` (HR, Direktur: moderasi pesan, kelola semua kanal terbatas) dan `chat:audit_access` (hanya Direktur). Menulis/membaca obrolan biasa tidak memerlukan izin khusus.

## Data dan penjaga basis data

Tabel `chat_rooms`, `chat_members`, `chat_messages`, `chat_mentions`, `chat_message_revisions` (migrasi `20261109130000_obrolan_internal`, `20261109130100_obrolan_rev_retensi`; aditif). Penjaga (`HRIS-GUARD`): bentuk ruang (japri ⇔ `directKey`, kanal ⇔ slug+nama, utas ⇔ jenis+ID subjek), panjang pesan ≤ 4000; **pesan tidak pernah di-`DELETE`**, identitas terkunci, isi hanya berubah lewat sunting atau retensi, pesan yang sudah dibersihkan tak dapat dipulihkan; riwayat sunting tambah-saja (boleh dihapus hanya setelah induknya dibersihkan retensi). `npm run db:verify` ikut memeriksa trigger, japri tepat dua anggota, dan konsistensi nomor urut.

**Membuka japri/utas bersamaan.** Pembuatan ruang + baris anggotanya (`getOrCreateDirect`, `getOrCreateSubjectRoom`) berjalan dalam satu transaksi di bawah kunci penasihat per pasangan/penugasan (`pg_advisory_xact_lock(hashtext('chat:direct:<kunci>'))`), dan baris anggota disisipkan dalam urutan `userId` menaik. Tanpa itu, dua orang yang saling memulai japri pada saat yang sama menyisipkan baris `(ruang, A)` dan `(ruang, B)` dalam urutan berlawanan lalu saling menunggu → deadlock Postgres 40P01 (jarang, tetapi terlihat sebagai galat 500 bagi salah satu pihak). Sekarang pihak kedua menunggu yang pertama selesai, lalu memakai ruang yang sama (`created=false`). Batas "percakapan baru per menit" hanya dipakai bila ruangnya belum ada. Dicakup `tests/integration/chat-direct-concurrency.test.ts` (penyisipan anggota sengaja diperlambat dengan trigger uji agar deadlock muncul setiap kali bila perbaikan dilepas).

## Konfigurasi

| Variabel | Bawaan | Keterangan |
|---|---|---|
| `CHAT_MODULE_ENABLED` | `false` | Menyalakan fitur (menu, halaman, API) |
| `CHAT_WORKER` | `true` | Pekerja retensi + pemulih keanggotaan kanal, tiap 6 jam; idempoten, aman di banyak instance |
| `CHAT_RETENTION_MONTHS` | `6` | 1–60 |

**Proxy:** aliran SSE tidak boleh ditimbun. Nginx: `proxy_buffering off;` (aplikasi sudah mengirim `X-Accel-Buffering: no`) dan `proxy_read_timeout` ≥ 600s; Caddy umumnya meneruskan `text/event-stream` tanpa buffering. **Perilaku di proxy produksi Anda belum teruji** — bila aliran tertahan, klien otomatis memakai polling 8 detik (pesan tetap sampai, hanya tidak serealtime).

## Yang sengaja belum ada

Pemindai virus untuk berkas, pencarian pesan, grup privat > 2 orang, ekspor percakapan, pembisuan per-orang oleh moderator (moderasi = menyembunyikan pesan), panggilan suara/video, reaksi emoji, indikator mengetik. Push di iOS hanya bekerja bila portal dipasang ke layar utama (batasan platform, sama dengan notifikasi desktop yang ada).

## Privasi dan kepatuhan

**Catatan di dalam japri dihapus (26 Nov 2026, keputusan Direktur):** kalimat "Percakapan pribadi. Direktur dapat memeriksa percakapan bila diperlukan; setiap pembukaan tercatat di Audit Log." tidak lagi tampil di ruang japri. Kemampuan Direktur membaca japri (baca-saja) dan pencatatan setiap pembukaan di Audit Log **tidak berubah**. Karena karyawan tidak lagi diingatkan di layar, pastikan pemberitahuannya tetap sampai lewat kebijakan tertulis dan pengumuman (Panduan Pengguna sudah memuatnya).

Isi obrolan karyawan adalah data pribadi. Siapkan **kebijakan tertulis** (tujuan, siapa yang dapat mengakses dan kapan, masa simpan 6 bulan) dan umumkan kepada karyawan; sebaiknya ditinjau penasihat hukum. Sistem menyediakan kontrolnya: japri tertutup bagi HR, akses Direktur tercatat, retensi otomatis, `legalHold` per ruang (belum ada layar; saat ini diset lewat basis data bila diperlukan).

## Tes

Unit `tests/unit/chat-logic.test.ts`; integrasi `tests/integration/chat.test.ts` (akses/anti-IDOR, urutan di bawah kiriman paralel, idempotensi, belum-dibaca, sebutan, sunting/hapus, moderasi, utas Surat Tugas & Training termasuk kehilangan akses setelah dikeluarkan, kartu rujukan per pembaca, push tidak membanjiri, retensi, penjaga DB) dan `chat-stream.test.ts` (bel SSE, batas aliran, sesi); integrasi `tests/integration/chat-subject-archive.test.ts` (hanya Direktur, hilang dari semua peserta + lencana, pulih, bulk atomik, pesan jelas pada "Diskusi", tanpa hapus permanen); Unit `tests/unit/chat-section-collapse.test.ts` (ringkas/buka, pencarian, ruang terbuka, belum dibaca); E2E `tests/e2e/05zza-chat-sections.spec.ts` (tombol judul, lencana saat diringkas, diingat setelah muat ulang, pencarian); E2E `tests/e2e/05r-obrolan.spec.ts` (dua peramban saling berkirim + lencana langsung, kanal, pemeriksaan Direktur, tombol Diskusi, polling cadangan saat SSE diblokir).

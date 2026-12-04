/**
 * KATALOG jenis notifikasi — satu sumber untuk: jenis apa yang relevan bagi tiap PERAN akun, bawaan hidup/mati per SALURAN (desktop dan email) per peran,
 * jenis yang mendesak (notifikasi tetap tampil sampai dibaca) dan jenis yang selalu hidup (keamanan). Murni (tanpa basis data) agar dipakai
 * server (gerbang antrean pengiriman), layar pengaturan, dan tes.
 *
 * Tiga lapis penentu (dari paling kuat): (1) jenis TERKUNCI selalu hidup; (2) pilihan pribadi pengguna (hanya desktop); (3) bawaan peran yang disetel Direktur
 * di Pengaturan (tabel notification_role_defaults); (4) bawaan KATALOG di bawah ini. Email hanya mengenal lapis 1, 3, dan 4 (kebijakan lembaga).
 *
 * Aturan: setiap `type` yang dikirim lewat `notifyUsers` HARUS ada di sini (dijaga tes statis `notification-catalog.test.ts`). Jenis yang tidak dikenal
 * (mis. jenis baru yang lupa didaftarkan) diperlakukan HIDUP agar tidak ada notifikasi yang hilang diam-diam.
 */
export type NotifRole = "EMPLOYEE" | "HR_ADMIN" | "SUPER_ADMIN";

export const NOTIF_ROLE_LABEL: Record<NotifRole, string> = { EMPLOYEE: "Karyawan (Staf/Manajer)", HR_ADMIN: "Admin/HR", SUPER_ADMIN: "Direktur" };

/** Saluran yang dapat diatur per jenis: notifikasi desktop (Web Push) dan email. (WhatsApp tidak diatur per jenis.) */
export type NotifChannel = "DESKTOP" | "EMAIL";
export const NOTIF_CHANNELS: readonly NotifChannel[] = ["DESKTOP", "EMAIL"];
export const NOTIF_CHANNEL_LABEL: Record<NotifChannel, string> = { DESKTOP: "Desktop", EMAIL: "Email" };
export const isNotifChannel = (v: unknown): v is NotifChannel => v === "DESKTOP" || v === "EMAIL";

export type NotifCategoryKey = "pengajuan" | "kepegawaian" | "gaji" | "dokumen" | "surat" | "training" | "obrolan" | "sistem";

export const NOTIF_CATEGORIES: readonly { key: NotifCategoryKey; label: string; description: string }[] = [
  { key: "pengajuan", label: "Cuti, izin & lembur", description: "Pengajuan, keputusan, dan tinjauan lokasi absensi." },
  { key: "kepegawaian", label: "Data diri, organisasi & checklist", description: "Perubahan data Anda, struktur atasan, pengajuan perubahan data, dan checklist masuk/berhenti." },
  { key: "gaji", label: "Gaji, slip & penyelesaian akhir", description: "Persetujuan gaji, slip gaji, penyelesaian akhir, dan uang harian." },
  { key: "dokumen", label: "Dokumen & kontrak", description: "Dokumen baru, kontrak yang segera berakhir, dan keputusan lanjut/tidak." },
  { key: "surat", label: "Persuratan & Surat Tugas", description: "Surat menunggu tanda tangan, surat terbit/dikembalikan, penawaran, dan Surat Tugas." },
  { key: "training", label: "Training & Operations", description: "Penugasan proyek, tugas, pengingat tenggat, serah terima, dan eskalasi pemantauan." },
  { key: "obrolan", label: "Obrolan", description: "Pesan baru dan sebutan. Isi pesan tidak pernah ditampilkan di notifikasi." },
  { key: "sistem", label: "Akun & pengumuman", description: "Keamanan akun dan pesan dari Direktur." },
];

export interface NotifTypeDef {
  type: string;
  category: NotifCategoryKey;
  label: string;
  description: string;
  /** Peran akun yang dapat menerima jenis ini (menentukan apa yang tampil di layar pengaturan peran tsb.). */
  roles: readonly NotifRole[];
  /** Peran yang bawaan notifikasi DESKTOP-nya MATI untuk jenis ini (selebihnya hidup). */
  defaultOff?: readonly NotifRole[];
  /** Peran yang bawaan EMAIL-nya MATI untuk jenis ini (selebihnya hidup). Jenis informatif/berfrekuensi tinggi sebaiknya tidak membanjiri email. */
  emailOff?: readonly NotifRole[];
  /** Jenis ini tidak pernah dikirim lewat email (mis. pesan obrolan hanya lewat notifikasi desktop). */
  noEmail?: boolean;
  /** Mendesak: notifikasi desktop tetap tampil sampai Anda menutupnya, dan dikirim berprioritas tinggi. */
  urgent?: boolean;
  /** Selalu hidup (keamanan) — tidak dapat dimatikan. */
  locked?: boolean;
  /** Keterangan tambahan tentang siapa yang menerima (mis. hanya atasan/pengganti). */
  note?: string;
}

const E = "EMPLOYEE", H = "HR_ADMIN", S = "SUPER_ADMIN";
const ALL: readonly NotifRole[] = [E, H, S];
const ADMINS: readonly NotifRole[] = [H, S];

const d = (type: string, category: NotifCategoryKey, label: string, description: string, roles: readonly NotifRole[] = ALL, extra: Partial<NotifTypeDef> = {}): NotifTypeDef =>
  ({ type, category, label, description, roles, ...extra });

export const NOTIF_TYPES: readonly NotifTypeDef[] = [
  // ── Cuti, izin & lembur ──
  d("leave.submitted", "pengajuan", "Pengajuan cuti/izin/sakit menunggu Anda", "Seseorang mengajukan cuti, izin, atau sakit yang perlu Anda tinjau.", ALL, { note: "Bagi atasan/pengganti, HR, dan Direktur" }),
  d("leave.reviewed", "pengajuan", "Keputusan pengajuan cuti/izin/sakit Anda", "Pengajuan Anda disetujui atau ditolak."),
  d("leave.cancelled", "pengajuan", "Pengajuan cuti/izin/sakit Anda dibatalkan", "Pengajuan yang sudah disetujui dibatalkan oleh HR/Direktur."),
  d("leave.policy", "pengajuan", "Kebijakan cuti Anda diperbarui", "Kuota, masa berhak, atau aturan saldo negatif Anda berubah."),
  d("overtime.submitted", "pengajuan", "Pengajuan lembur menunggu Anda", "Seseorang mengajukan lembur yang perlu Anda tinjau.", ALL, { note: "Bagi atasan/pengganti, HR, dan Direktur" }),
  d("overtime.reviewed", "pengajuan", "Keputusan pengajuan lembur Anda", "Lembur Anda disetujui (mungkin dengan menit dikurangi) atau ditolak."),
  d("overtime.cancelled", "pengajuan", "Pengajuan lembur Anda dibatalkan", "Lembur yang sudah disetujui dibatalkan."),
  d("location.flagged", "pengajuan", "Absensi lokasi perlu ditinjau", "Absensi berbasis lokasi ditandai atau ditolak karena sinyal risiko.", ADMINS),

  // ── Data diri, organisasi & checklist ──
  d("employee.bank_changed", "kepegawaian", "Rekening gaji Anda diubah", "Rekening gaji Anda diubah oleh orang lain. Segera periksa bila bukan Anda yang meminta.", ALL, { locked: true, urgent: true }),
  d("employee.tax_bpjs_changed", "kepegawaian", "Data pajak/BPJS Anda diubah", "Status PTKP/NPWP atau kepesertaan BPJS Anda diubah oleh orang lain."),
  d("org.changed", "kepegawaian", "Data organisasi Anda diperbarui", "Divisi, jabatan, status, tingkat, atau atasan langsung Anda berubah."),
  d("org.delegation", "kepegawaian", "Ditunjuk sebagai pengganti peninjau", "Seorang atasan menunjuk Anda meninjau pengajuan timnya selama ia tidak ada."),
  d("org.report_added", "kepegawaian", "Bawahan langsung baru", "Seseorang kini menjadi bawahan langsung Anda.", ALL, { emailOff: ALL }),
  d("profile.request", "kepegawaian", "Pengajuan perubahan data diri menunggu Anda", "Karyawan mengajukan perubahan alamat, telepon, rekening, atau data lain.", ADMINS),
  d("profile.decision", "kepegawaian", "Keputusan pengajuan perubahan data diri Anda", "Pengajuan perubahan data diri Anda disetujui atau ditolak."),
  d("employee.birthday", "kepegawaian", "Ulang tahun karyawan (H-7)", "Pengingat seminggu sebelum karyawan berulang tahun.", ADMINS, { defaultOff: [S], emailOff: ADMINS }),
  d("checklist.assigned", "kepegawaian", "Ditunjuk pada butir checklist", "Anda ditunjuk menyelesaikan butir checklist masuk/berhenti karyawan."),
  d("checklist.reminder", "kepegawaian", "Pengingat butir checklist", "Butir checklist yang menjadi tanggung jawab Anda mendekati atau melewati tenggat.", ALL, { emailOff: ALL }),

  // ── Gaji, slip & penyelesaian akhir ──
  d("payroll.submitted", "gaji", "Penggajian menunggu persetujuan Anda", "HR mengajukan periode gaji untuk Anda setujui.", [S], { urgent: true }),
  d("payroll.approved", "gaji", "Penggajian disetujui", "Periode gaji yang Anda ajukan disetujui Direktur.", ADMINS),
  d("payroll.returned", "gaji", "Penggajian dikembalikan ke Draf", "Direktur mengembalikan periode gaji untuk diperbaiki.", ADMINS),
  d("payslip.issued", "gaji", "Slip gaji baru tersedia", "Slip gaji Anda sudah diterbitkan."),
  d("payslip.voided", "gaji", "Slip gaji dibatalkan", "Slip gaji Anda dibatalkan dan akan diterbitkan ulang melalui revisi."),
  d("settlement.submitted", "gaji", "Penyelesaian akhir menunggu persetujuan Anda", "HR mengajukan penyelesaian akhir karyawan yang berhenti.", [S], { urgent: true }),
  d("settlement.approved", "gaji", "Penyelesaian akhir disetujui", "Penyelesaian akhir yang Anda siapkan disetujui.", ADMINS),
  d("settlement.returned", "gaji", "Penyelesaian akhir dikembalikan", "Penyelesaian akhir dikembalikan ke Draf untuk diperbaiki.", ADMINS),
  d("allowance.issued", "gaji", "Bukti Penerimaan Uang Harian terbit", "Bukti penerimaan uang harian penugasan Anda sudah diterbitkan."),
  d("allowance.voided", "gaji", "Bukti Penerimaan Uang Harian dibatalkan", "Bukti penerimaan uang harian Anda dibatalkan."),

  // ── Dokumen & kontrak ──
  d("document.added", "dokumen", "Dokumen baru untuk Anda", "HR mengunggah dokumen kepegawaian milik Anda."),
  d("document.contract_expiring", "dokumen", "Kontrak segera berakhir", "Pengingat H-3 bulan, H-1 bulan, dan H-14 hari sebelum kontrak berakhir.", ADMINS, { urgent: true }),
  d("document.decision", "dokumen", "Keputusan lanjut/tidak kontrak", "Direktur memutuskan kontrak dilanjutkan atau tidak (HR menindaklanjuti).", ADMINS),

  // ── Persuratan & Surat Tugas ──
  d("letter.review", "surat", "Surat menunggu tanda tangan Anda", "Sebuah surat diajukan kepada Anda untuk disetujui atau ditandatangani.", ALL, { urgent: true, note: "Bagi yang ditunjuk sebagai penandatangan" }),
  d("letter.cosigned", "surat", "Penandatangan tambahan menandatangani", "Seorang penandatangan tambahan menyelesaikan bagiannya pada surat Anda.", ALL, { emailOff: ALL }),
  d("letter.issued", "surat", "Surat Anda terbit", "Surat disetujui dan sudah bernomor resmi."),
  d("letter.returned", "surat", "Surat dikembalikan untuk revisi", "Penandatangan meminta perbaikan pada surat Anda."),
  d("letter.rejected", "surat", "Surat ditolak penandatangan", "Penandatangan menolak surat Anda."),
  d("letter.cancelled", "surat", "Surat dibatalkan", "Surat terbit Anda dibatalkan; hentikan pemakaian salinan lama."),
  d("letter.discarded", "surat", "Draf surat Anda dihapus", "Direktur atau Admin/HR membuang draf surat buatan Anda (draf yang Anda buang sendiri tidak dinotifikasi)."),
  d("letter.takeover", "surat", "Surat Anda diambil alih Direktur", "Direktur mengambil alih surat yang diajukan kepada Anda.", ALL, { note: "Bagi penandatangan semula" }),
  d("letter.deal", "surat", "Penawaran berstatus Deal", "Penawaran yang Anda buat dinyatakan Deal."),
  d("letter.followup", "surat", "Pengingat follow-up penawaran", "Jadwal follow-up penawaran jatuh tempo atau terlambat."),
  d("assignment.issued", "surat", "Surat Tugas baru untuk Anda", "Anda ditugaskan lewat Surat Tugas yang baru terbit."),
  d("assignment.cancelled", "surat", "Surat Tugas dibatalkan", "Surat Tugas Anda dibatalkan; hentikan pemakaian salinan lama."),

  // ── Training & Operations ──
  d("training.access", "training", "Akses Training diperbarui", "Level akses modul Training & Operations Anda berubah.", ALL, { emailOff: ALL }),
  d("training.member.added", "training", "Ditambahkan ke proyek pelatihan", "Anda menjadi anggota sebuah proyek pelatihan.", ALL, { emailOff: ALL }),
  d("training.task.assigned", "training", "Tugas baru atau dialihkan kepada Anda", "Sebuah tugas proyek ditugaskan kepada Anda."),
  d("training.task.review", "training", "Tugas menunggu pemeriksaan", "Sebuah tugas selesai dikerjakan dan menunggu Anda periksa."),
  d("training.task.comment", "training", "Komentar pada tugas Anda", "Seseorang berkomentar pada tugas Anda.", ALL, { emailOff: ALL }),
  d("training.task.followup", "training", "Tugas tindak lanjut untuk Anda", "Tugas tindak lanjut dibuat saat penutupan proyek."),
  d("training.task.cancelled", "training", "Tugas dibatalkan saat penutupan proyek", "Tugas Anda dibatalkan ketika proyek ditutup.", ALL, { emailOff: ALL }),
  d("training.handover.needed", "training", "Serah terima pekerjaan diperlukan", "Seorang karyawan berhenti dan pekerjaannya di Training perlu dialihkan.", ALL, { urgent: true, note: "Bagi PIC/Koordinator" }),
  d("training.reminder.due_tomorrow", "training", "Tenggat besok (H-1)", "Tugas, milestone, atau item kesiapan Anda jatuh tempo besok.", ALL, { emailOff: ALL }),
  d("training.reminder.due_today", "training", "Tenggat hari ini", "Tugas, milestone, atau item kesiapan Anda jatuh tempo hari ini.", ALL, { emailOff: ALL }),
  d("training.reminder.start_tomorrow", "training", "Proyek mulai besok", "Pelaksanaan sebuah proyek yang Anda ikuti dimulai besok.", ALL, { emailOff: ALL }),
  d("training.reminder.start_today", "training", "Proyek mulai hari ini", "Pelaksanaan sebuah proyek yang Anda ikuti dimulai hari ini.", ALL, { emailOff: ALL }),
  d("training.escalation.yellow", "training", "Eskalasi: status Kuning", "Pemantauan proyek berstatus Kuning.", ALL, { note: "Bagi pihak yang dieskalasi", emailOff: ALL }),
  d("training.escalation.yellow_streak", "training", "Eskalasi: Kuning berturut-turut", "Status Kuning bertahan 2 hari kerja berturut-turut.", ALL, { note: "Bagi pihak yang dieskalasi", emailOff: ALL }),
  d("training.escalation.red", "training", "Eskalasi: status Merah", "Pemantauan proyek berstatus Merah dan butuh tindakan.", ALL, { urgent: true, note: "Bagi pihak yang dieskalasi" }),
  d("training.escalation.red_late", "training", "Eskalasi: Merah berlanjut", "Status Merah belum pulih setelah batas waktu.", ALL, { urgent: true, note: "Bagi pihak yang dieskalasi" }),
  d("training.escalation.overdue", "training", "Eskalasi: milestone kritikal terlambat", "Milestone kritikal melewati tenggat.", ALL, { urgent: true, note: "Bagi pihak yang dieskalasi" }),
  d("training.escalation.overload", "training", "Eskalasi: beban tim berlebih", "Beban kerja seorang staf melampaui kapasitas.", ALL, { note: "Bagi pihak yang dieskalasi", emailOff: ALL }),

  // ── Obrolan ──
  d("chat.message", "obrolan", "Pesan baru di japri, utas, dan kanal", "Pesan baru pada ruang yang tidak Anda bisukan (kanal publik hanya bila Anda mengaturnya demikian). Isi pesan tidak ditampilkan.", ALL, { noEmail: true }),
  d("chat.mention", "obrolan", "Anda disebut (@nama)", "Seseorang menyebut Anda — tetap dikirim walau ruangnya dibisukan. Isi pesan tidak ditampilkan.", ALL, { noEmail: true }),
  d("chat.report", "obrolan", "Pesan obrolan dilaporkan", "Karyawan melaporkan pesan di kanal atau utas.", ADMINS),

  // ── Akun & pengumuman ──
  d("auth.password_changed", "sistem", "Password akun Anda diubah", "Password diubah atau di-reset. Segera hubungi admin bila bukan Anda.", ALL, { locked: true, urgent: true }),
  d("announcement", "sistem", "Pesan dari Direktur", "Pesan banner/pengumuman yang dikirim sebagai notifikasi."),
];

const BY_TYPE = new Map(NOTIF_TYPES.map((t) => [t.type, t]));
export const typeDef = (type: string): NotifTypeDef | undefined => BY_TYPE.get(type);

export const isNotifRole = (v: unknown): v is NotifRole => v === "EMPLOYEE" || v === "HR_ADMIN" || v === "SUPER_ADMIN";

/** Apakah `role` dapat menerima jenis ini. Jenis tak dikenal dianggap dapat diterima semua. */
export function typeAppliesTo(type: string, role: NotifRole): boolean {
  const t = typeDef(type);
  return !t || t.roles.includes(role);
}

/** Apakah jenis ini dapat dikirim lewat saluran tsb. (pesan obrolan tidak pernah lewat email). Jenis tak dikenal → ya. */
export function appliesToChannel(type: string, channel: NotifChannel): boolean {
  const t = typeDef(type);
  return !t || channel === "DESKTOP" || !t.noEmail;
}

/** Bawaan KATALOG per saluran (sebelum disetel Direktur). Jenis tak dikenal → hidup. */
export function catalogDefault(type: string, role: NotifRole, channel: NotifChannel): boolean {
  const t = typeDef(type);
  if (!t) return true;
  if (channel === "EMAIL") return !t.noEmail && !t.emailOff?.includes(role);
  return !t.defaultOff?.includes(role);
}

/** Bawaan notifikasi desktop menurut KATALOG untuk peran ini. Jenis tak dikenal → hidup. */
export const defaultDesktop = (type: string, role: NotifRole): boolean => catalogDefault(type, role, "DESKTOP");

/** Bawaan peran yang disetel Direktur (selisih dari katalog): kunci `peran:jenis:saluran` → hidup/mati. */
export type RoleDefaults = ReadonlyMap<string, boolean>;
export const roleDefaultKey = (role: NotifRole, type: string, channel: NotifChannel): string => `${role}:${type}:${channel}`;

/**
 * Bawaan EFEKTIF peran untuk satu saluran: jenis terkunci selalu hidup (kecuali saluran tidak berlaku), selain itu setelan Direktur menimpa bawaan katalog.
 * `roleDefaults` hanya memuat selisih yang disimpan.
 */
export function effectiveDefault(type: string, role: NotifRole, channel: NotifChannel, roleDefaults?: RoleDefaults): boolean {
  const t = typeDef(type);
  if (t && !appliesToChannel(type, channel)) return false;
  if (t?.locked) return true;
  const o = roleDefaults?.get(roleDefaultKey(role, type, channel));
  return o === undefined ? catalogDefault(type, role, channel) : o;
}

/**
 * Hasil akhir notifikasi DESKTOP: jenis terkunci selalu hidup; selain itu pilihan pengguna (override) menimpa bawaan efektif peran
 * (bawaan katalog atau setelan Direktur). `overrides` hanya memuat selisih yang disimpan.
 */
export function resolveDesktop(type: string, role: NotifRole, overrides: ReadonlyMap<string, boolean>, roleDefaults?: RoleDefaults): boolean {
  if (typeDef(type)?.locked) return true;
  const o = overrides.get(type);
  return o === undefined ? effectiveDefault(type, role, "DESKTOP", roleDefaults) : o;
}

/** Hasil akhir EMAIL: kebijakan lembaga per peran (tanpa pilihan pribadi per jenis; sakelar email pengguna tetap berlaku di antrean pengiriman). */
export const resolveEmail = (type: string, role: NotifRole, roleDefaults?: RoleDefaults): boolean => effectiveDefault(type, role, "EMAIL", roleDefaults);

/** Jenis yang tampil bagi peran ini, dikelompokkan menurut kategori (kategori kosong dibuang). */
export function catalogForRole(role: NotifRole): { category: (typeof NOTIF_CATEGORIES)[number]; types: NotifTypeDef[] }[] {
  return NOTIF_CATEGORIES.map((category) => ({ category, types: NOTIF_TYPES.filter((t) => t.category === category.key && t.roles.includes(role)) })).filter((g) => g.types.length > 0);
}

export const typesOfCategory = (key: string): NotifTypeDef[] => NOTIF_TYPES.filter((t) => t.category === key);

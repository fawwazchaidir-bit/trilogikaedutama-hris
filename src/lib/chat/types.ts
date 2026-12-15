/** Konstanta & tipe Obrolan internal (dipakai server dan klien). Rancangan: docs/OBROLAN.md. */

export const CHAT_ROOM_KINDS = ["DIRECT", "CHANNEL", "SUBJECT"] as const;
export type ChatRoomKindValue = (typeof CHAT_ROOM_KINDS)[number];
export const CHAT_SUBJECT_TYPES = ["ASSIGNMENT_LETTER", "TRAINING_PROJECT", "TRAINING_TASK"] as const;
export type ChatSubjectTypeValue = (typeof CHAT_SUBJECT_TYPES)[number];
export const CHAT_NOTIFY_MODES = ["ALL", "MENTIONS", "NONE"] as const;
export type ChatNotifyModeValue = (typeof CHAT_NOTIFY_MODES)[number];

export const CHAT_SUBJECT_LABEL: Record<ChatSubjectTypeValue, string> = {
  ASSIGNMENT_LETTER: "Surat Tugas", TRAINING_PROJECT: "Proyek Training", TRAINING_TASK: "Tugas Training",
};

export const CHAT_LIMITS = {
  /** Ruang dengan anggota sebanyak ini atau lebih sedikit: pembacaan membangunkan pengirim (bel SSE) agar centang biru muncul langsung. Kanal besar (mis. "Umum") tidak — agar satu pembacaan tidak membangunkan ratusan klien; centangnya mengikuti saat daftar pesan diambil. */
  receiptLiveMaxMembers: 12,
  /** Panjang isi pesan (karakter, setelah dirapikan). */
  maxBody: 4000,
  /** Sunting hanya dalam jendela ini sejak dikirim. */
  editWindowMinutes: 15,
  maxMentions: 10,
  maxRefs: 3,
  /** Batas kirim per pengguna per menit (pembatas laju). */
  sendPerMinute: 30,
  /** Membuat japri baru (per pengguna per menit). */
  newDirectPerMinute: 10,
  pageSize: 50,
  /** Gambar per pesan, batas kirim gambar per pengguna per jam, dan sisi terpanjang gambar tersimpan (px). */
  /** Lampiran (gambar + berkas digabung) per pesan dan per pengguna per jam. */
  maxImagesPerMessage: 4,
  imagesPerHour: 60,
  imageMaxSide: 1600,
  /** Jeda minimum antar push untuk ruang yang sama ke penerima yang sama (kecuali disebut). */
  pushGapSeconds: 60,
  /** Penerima yang baru saja melihat ruang tidak diberi push. */
  presenceSeconds: 20,
  /** Aliran SSE: batas per pengguna, umur, detak, periode periksa sesi. */
  streamsPerUser: 3,
  streamMaxSeconds: 600,
  streamTickMs: 2000,
  streamHeartbeatTicks: 12,
  streamSessionCheckTicks: 30,
  streamAccessRefreshTicks: 15,
  /** Anggota satu kanal terbatas. */
  channelMembersMax: 500,
} as const;

/** Rujukan penugasan pada pesan. */
export interface ChatRef { type: ChatSubjectTypeValue; id: string }

/** Rujukan setelah diselesaikan untuk SATU pembaca: yang tidak berhak hanya melihat penanda "tidak ada akses". */
export interface ChatRefCardDto {
  type: ChatSubjectTypeValue; id: string; accessible: boolean;
  /** Mis. nomor surat / judul tugas / nama proyek. Kosong bila tidak berhak. */
  title: string | null; subtitle: string | null; href: string | null;
}

export interface ChatMessageDto {
  id: string; seq: number; senderId: string; senderName: string; /** Foto profil pengirim (avatar); null = inisial. */ senderPhotoUrl: string | null; kind: "TEXT" | "SYSTEM";
  /** null = dihapus / dibersihkan retensi (lihat `deleted` / `purged`). */
  body: string | null; deleted: boolean; purged: boolean; hiddenByModerator: boolean;
  mine: boolean; edited: boolean; createdAt: string;
  /**
   * Tanda terkirim/dibaca — hanya pada pesan SENDIRI yang masih utuh (selain itu null). `total` = anggota lain yang akunnya aktif, `read` = yang penanda bacanya sudah ≥ nomor urut pesan ini.
   * Hanya jumlah (tanpa identitas): di japri `total` = 1 sehingga read = 1 berarti lawan bicara sudah membaca; di kanal/utas "dibaca" (centang biru) bila SEMUA anggota lain sudah membaca.
   * `total` = 0 (mis. lawan bicara nonaktif) → tidak ada yang dapat membaca: tampil sebagai terkirim saja.
   */
  receipt: { read: number; total: number } | null;
  replyTo: { id: string; senderName: string; snippet: string } | null;
  refs: ChatRefCardDto[];
  mentionedMe: boolean;
  /** Gambar pada pesan (url hanya dapat dibuka oleh yang berhak membaca ruangnya). `imagesPurged`: ada gambar yang sudah dihapus retensi. */
  images: ChatImageDto[];
  imagesPurged: boolean;
  /** Berkas (PDF/Office/CSV/TXT) pada pesan; selalu diunduh, tidak dibuka inline. `filesPurged`: ada berkas yang sudah dihapus retensi. */
  files: ChatFileDto[];
  filesPurged: boolean;
}

export interface ChatImageDto { id: string; url: string; width: number; height: number }
/** Berkas mentah dari klien (diperiksa isinya oleh server). */
export interface ChatUpload { name: string; bytes: Uint8Array }
export interface ChatFileDto { id: string; url: string; name: string; mimeType: string; size: number }

export interface ChatRoomDto {
  id: string; kind: ChatRoomKindValue; title: string; subtitle: string | null;
  subject: { type: ChatSubjectTypeValue; id: string; href: string | null } | null;
  lastSeq: number; rev: number; lastMessageAt: string | null;
  preview: { senderName: string; text: string } | null;
  unread: number; mentionUnread: number;
  notifyMode: ChatNotifyModeValue; mutedUntil: string | null;
  canPost: boolean; archived: boolean;
  /** Direktur membuka japri milik orang lain (baca-saja, tercatat di Audit Log). */
  auditView: boolean;
  /** Kanal terbatas (bukan "Umum"): hanya anggota yang melihatnya. */
  restricted: boolean;
  /** Jumlah anggota (kanal terbatas saja; null untuk ruang lain dan kanal Umum). */
  memberCount: number | null;
  /** Pelaku boleh mengelola kanal ini (tambah/keluarkan anggota, arsipkan). */
  canManage: boolean;
}

/** Satu kanal pada daftar "Kelola kanal" (yang dapat dikelola pelaku, termasuk yang diarsipkan). */
export interface ChatChannelAdminDto {
  id: string; name: string; slug: string; archived: boolean; general: boolean;
  members: number; lastMessageAt: string | null; createdByName: string | null;
  /** Pelaku boleh mengelola (anggota & arsip). Kanal Umum selalu false. */
  canManage: boolean;
}
export interface ChatChannelMemberDto { userId: string; name: string; position: string | null; division: string | null; photoUrl: string | null; isCreator: boolean; isActive: boolean }
/** Satu utas penugasan pada dialog "Kelola penugasan" (Direktur): termasuk yang sudah diarsipkan. */
export interface ChatSubjectAdminDto {
  id: string; title: string; subtitle: string | null; subjectType: ChatSubjectTypeValue | null; href: string | null;
  archived: boolean; members: number; messages: number; lastMessageAt: string | null; createdAt: string;
}
export interface ChatChannelMembersDto { channelId: string; name: string; archived: boolean; canManage: boolean; members: ChatChannelMemberDto[] }

export interface ChatDirectoryEntry { userId: string; name: string; position: string | null; division: string | null; photoUrl: string | null }
export interface ChatSyncDto { rooms: { id: string; lastSeq: number; rev: number; unread: number }[]; totalUnread: number }

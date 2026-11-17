/** Alamat foto profil (avatar) dari id berkas; null = belum ada foto → tampilan memakai inisial. Murni agar ringan diimpor di mana pun. */
export const photoUrlOf = (fileId: string | null | undefined): string | null => (fileId ? `/api/files/${fileId}` : null);

#!/usr/bin/env bash
# Membuat frasa sandi cadangan (BACKUP_PASSPHRASE_FILE) — DIPEGANG DIREKTUR.
#
#   Pemakaian:  bash scripts/backup-passphrase.sh /etc/trilogika/backup.pass [--show]
#               bash scripts/backup-passphrase.sh --fingerprint /etc/trilogika/backup.pass
#
#   · Dijalankan SAAT DIREKTUR HADIR (atau oleh Direktur sendiri): dengan --show frasa sandi ditampilkan SEKALI agar Direktur menyimpannya
#     (pengelola kata sandi + salinan kertas tersegel di tempat aman), lalu bersihkan layar. Tanpa --show hanya berkas yang dibuat.
#   · TIDAK PERNAH menimpa berkas yang sudah ada: frasa lama diperlukan untuk memulihkan arsip lama. Mengganti frasa = berkas baru, arsip lama tetap
#     dipulihkan dengan frasa lamanya (simpan semua frasa beserta rentang tanggal arsipnya).
#   · "Sidik jari" (12 heksadesimal pertama SHA-256) boleh dicatat Direktur untuk memastikan salinannya sama dengan berkas di server; sidik jari tidak
#     membocorkan frasa.
set -euo pipefail

usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
fingerprint() { sha256sum "$1" | cut -c1-12; }

if [ "${1:-}" = "--fingerprint" ]; then
  [ -n "${2:-}" ] && [ -s "$2" ] || { echo "[frasa] berkas tidak ada/kosong: ${2:-}" >&2; exit 1; }
  fingerprint "$2"; exit 0
fi

TARGET="${1:-}"; SHOW="${2:-}"
[ -n "$TARGET" ] || usage
[ -z "$SHOW" ] || [ "$SHOW" = "--show" ] || usage
if [ -e "$TARGET" ]; then
  echo "[frasa] GAGAL: $TARGET sudah ada dan TIDAK ditimpa (frasa lama diperlukan untuk memulihkan arsip lama). Bila ingin mengganti, pakai nama berkas baru." >&2
  exit 1
fi
command -v openssl >/dev/null || { echo "[frasa] GAGAL: openssl tidak ditemukan." >&2; exit 1; }

umask 077
mkdir -p "$(dirname "$TARGET")"
# 48 byte acak → 64 karakter base64 (≈ 384 bit). Ditulis tanpa baris baru di akhir agar openssl `file:` membaca persis frasa ini.
openssl rand -base64 48 | tr -d '\n' > "$TARGET"
chmod 600 "$TARGET"
[ -s "$TARGET" ] || { echo "[frasa] GAGAL: berkas kosong setelah ditulis." >&2; rm -f "$TARGET"; exit 1; }

echo "[frasa] OK — $TARGET dibuat (izin 600). Sidik jari: $(fingerprint "$TARGET")" >&2
if [ "$SHOW" = "--show" ]; then
  echo "[frasa] FRASA SANDI (tampil SEKALI — Direktur menyimpannya sekarang, lalu bersihkan layar: clear):" >&2
  cat "$TARGET"; echo
fi
echo "[frasa] Berikutnya: BACKUP_PASSPHRASE_FILE=$TARGET npm run db:backup — lihat docs/DEPLOYMENT.md (bagian 'Pemegang frasa sandi cadangan')." >&2

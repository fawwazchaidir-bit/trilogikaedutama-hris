#!/usr/bin/env bash
# Pemulihan dari arsip backup. AMAN SECARA DEFAULT: menolak menimpa database yang berisi data.
#   Latihan pemulihan (disarankan rutin): pulihkan ke database KOSONG/baru
#     createdb hris_restore_check
#     TARGET_URL=postgresql://…/hris_restore_check npm run db:restore -- backups/hris_X.dump
#   Pemulihan sebenarnya ke database produksi (berisi data) — HANYA setelah aplikasi dihentikan:
#     CONFIRM_RESTORE=yes TARGET_URL=… npm run db:restore -- backups/hris_X.dump
set -euo pipefail

# Arsip terenkripsi (hris_*.dump.enc): set BACKUP_PASSPHRASE_FILE ke berkas frasa sandi yang dipakai saat backup.
FILE="${1:?Gunakan: npm run db:restore -- <arsip.dump | arsip.dump.enc>}"
: "${TARGET_URL:?TARGET_URL (database tujuan) wajib diisi}"
URL="${TARGET_URL%%\?*}"
[ -f "$FILE" ] || { echo "Arsip tidak ditemukan: $FILE" >&2; exit 1; }

if [ -f "$FILE.sha256" ]; then
  (cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256") || { echo "Checksum arsip TIDAK cocok — dibatalkan." >&2; exit 1; }
fi

EXISTING="$(psql "$URL" -Atc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public'" 2>/dev/null || echo 0)"
if [ "$EXISTING" -gt 0 ] && [ "${CONFIRM_RESTORE:-}" != "yes" ]; then
  echo "Database tujuan sudah berisi $EXISTING tabel. Untuk MENIMPA set CONFIRM_RESTORE=yes (pastikan aplikasi berhenti & Anda punya backup terbaru)." >&2
  exit 1
fi

SRC="$FILE"
case "$FILE" in
  *.enc)
    : "${BACKUP_PASSPHRASE_FILE:?arsip terenkripsi: BACKUP_PASSPHRASE_FILE wajib diisi}"
    [ -s "$BACKUP_PASSPHRASE_FILE" ] || { echo "BACKUP_PASSPHRASE_FILE tidak ada/kosong." >&2; exit 1; }
    umask 077
    SRC="$(mktemp --suffix=.dump)"
    trap 'rm -f "$SRC"' EXIT
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$BACKUP_PASSPHRASE_FILE" -in "$FILE" -out "$SRC" || { echo "Dekripsi gagal (frasa sandi salah atau arsip rusak)." >&2; exit 1; }
    ;;
esac

echo "[restore] memulihkan $FILE → ${URL##*/}"
pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction -d "$URL" "$SRC"
echo "[restore] selesai. Verifikasi: DATABASE_URL='$TARGET_URL' npm run db:verify (jumlah baris + integritas)."

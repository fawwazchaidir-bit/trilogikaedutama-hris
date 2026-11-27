#!/usr/bin/env bash
# Salin arsip backup TERBARU ke penyimpanan DI LUAR server (dijalankan cron di HOST, sesudah `npm run db:backup`).
#
#   OFFSITE_TOOL=rclone OFFSITE_DEST=remote:trilogika-backup  bash scripts/backup-offsite.sh      # object storage / Drive / B2 / S3 / SFTP lewat rclone
#   OFFSITE_TOOL=rsync  OFFSITE_DEST=backup@host:/srv/trilogika bash scripts/backup-offsite.sh     # server lain lewat SSH
#   OFFSITE_TOOL=copy   OFFSITE_DEST=/mnt/nas/trilogika          bash scripts/backup-offsite.sh     # folder lokal (NAS/disk eksternal yang di-mount)
#
# Variabel: BACKUP_DIR (bawaan ./backups) · OFFSITE_DEST (wajib) · OFFSITE_TOOL (rclone|rsync|copy, wajib — tidak ditebak: "a:b" bisa remote rclone atau host rsync)
#           OFFSITE_MAX_AGE_HOURS (bawaan 36: arsip terbaru lebih tua dari ini = backup harian BERHENTI → gagal & berbunyi di log)
#           OFFSITE_KEEP_DAYS (bawaan 90: hapus salinan luar yang lebih tua; 0 = jangan hapus) · OFFSITE_ALLOW_PLAINTEXT=yes (izinkan arsip TIDAK terenkripsi — tidak disarankan)
#           OFFSITE_DRY_RUN=yes (hanya periksa & tampilkan rencana)
#
# Aturan keras (kode keluar ≠ 0 = salinan luar TIDAK aman; cron harus dipantau):
#   1. arsip terbaru harus ada, segar, dan lolos checksum sebelum disalin;
#   2. arsip TIDAK terenkripsi (data pribadi & gaji) tidak dikirim keluar server kecuali OFFSITE_ALLOW_PLAINTEXT=yes;
#   3. sesudah disalin, salinan luar DIVERIFIKASI (checksum) — salinan yang tidak cocok = gagal.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
DEST="${OFFSITE_DEST:-}"
TOOL="${OFFSITE_TOOL:-}"
MAX_AGE_H="${OFFSITE_MAX_AGE_HOURS:-36}"
KEEP_DAYS="${OFFSITE_KEEP_DAYS:-90}"
fail() { echo "[offsite] GAGAL: $*" >&2; exit 1; }

[ -n "$DEST" ] || fail "OFFSITE_DEST wajib diisi (tujuan di luar server)."
case "$TOOL" in rclone|rsync|copy) ;; "") fail "OFFSITE_TOOL wajib diisi: rclone | rsync | copy." ;; *) fail "OFFSITE_TOOL '$TOOL' tidak dikenal (rclone | rsync | copy)." ;; esac
[[ "$MAX_AGE_H" =~ ^[0-9]+$ ]] || fail "OFFSITE_MAX_AGE_HOURS harus angka."
[[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] || fail "OFFSITE_KEEP_DAYS harus angka."
[ -d "$BACKUP_DIR" ] || fail "BACKUP_DIR ($BACKUP_DIR) tidak ada."
command -v sha256sum >/dev/null || fail "sha256sum tidak tersedia."
if [ "$TOOL" != "copy" ]; then command -v "$TOOL" >/dev/null || fail "$TOOL tidak terpasang di host ini."; fi

# Arsip terbaru (nama bertanda waktu hris_YYYYMMDD_HHMMSS.dump[.enc] → urutan nama = urutan waktu). Berkas .sha256 bukan arsip.
LATEST="$(find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'hris_*.dump' -o -name 'hris_*.dump.enc' \) -printf '%f\n' | sort | tail -1)"
[ -n "$LATEST" ] || fail "tidak ada arsip hris_*.dump[.enc] di $BACKUP_DIR (backup harian tidak berjalan?)."
FILE="$BACKUP_DIR/$LATEST"
[ -f "$FILE.sha256" ] || fail "checksum $LATEST.sha256 tidak ada — arsip dianggap tidak lengkap."

# 1. Kesegaran: backup harian yang berhenti harus terdeteksi, bukan menyalin arsip basi dengan tenang.
AGE_H=$(( ( $(date +%s) - $(stat -c %Y "$FILE") ) / 3600 ))
[ "$AGE_H" -le "$MAX_AGE_H" ] || fail "arsip terbaru ($LATEST) berumur ${AGE_H} jam > ${MAX_AGE_H} jam: backup harian BERHENTI. Periksa log backup."

# 2. Enkripsi: arsip polos berisi data pribadi & gaji.
case "$LATEST" in
  *.enc) ENC="terenkripsi" ;;
  *) [ "${OFFSITE_ALLOW_PLAINTEXT:-}" = "yes" ] || fail "$LATEST TIDAK terenkripsi — tidak dikirim keluar server. Set BACKUP_PASSPHRASE_FILE pada backup (disarankan), atau OFFSITE_ALLOW_PLAINTEXT=yes bila tujuan memang tepercaya."
     ENC="TIDAK terenkripsi (OFFSITE_ALLOW_PLAINTEXT=yes)" ;;
esac

# 3. Checksum lokal sebelum disalin (berkas .sha256 menyimpan nama berkas, diperiksa dari foldernya).
(cd "$BACKUP_DIR" && sha256sum --check --status "$LATEST.sha256") || fail "checksum lokal $LATEST tidak cocok — arsip rusak, tidak disalin."

SIZE="$(du -h "$FILE" | cut -f1)"
echo "[offsite] arsip terbaru: $LATEST ($SIZE, ${AGE_H} jam lalu, $ENC) → $TOOL:$DEST"
if [ "${OFFSITE_DRY_RUN:-}" = "yes" ]; then echo "[offsite] DRY RUN — tidak ada yang disalin."; exit 0; fi

case "$TOOL" in
  rclone)
    rclone copyto "$FILE" "${DEST%/}/$LATEST"
    rclone copyto "$FILE.sha256" "${DEST%/}/$LATEST.sha256"
    # Verifikasi: bandingkan salinan luar dengan berkas lokal (hash bila backend mendukung, jika tidak ukuran).
    rclone check "$BACKUP_DIR" "$DEST" --one-way --include "$LATEST" --include "$LATEST.sha256" >/dev/null || fail "verifikasi salinan luar ($DEST) GAGAL."
    if [ "$KEEP_DAYS" -gt 0 ]; then rclone delete "$DEST" --min-age "${KEEP_DAYS}d" --include 'hris_*' || echo "[offsite] peringatan: pembersihan salinan lama gagal (tidak fatal)." >&2; fi
    ;;
  rsync)
    rsync -t --checksum "$FILE" "$FILE.sha256" "${DEST%/}/"
    # Verifikasi: rsync --checksum dalam mode uji tidak boleh menemukan perbedaan.
    DIFF="$(rsync -rc --dry-run --itemize-changes "$FILE" "$FILE.sha256" "${DEST%/}/")"
    [ -z "$DIFF" ] || fail "verifikasi salinan luar ($DEST) GAGAL: $DIFF"
    echo "[offsite] catatan: rsync tidak menghapus salinan lama otomatis; atur retensi di server tujuan." >&2
    ;;
  copy)
    [ -d "$DEST" ] || fail "tujuan $DEST bukan folder (NAS/disk belum di-mount?)."
    cp -f "$FILE" "$FILE.sha256" "$DEST/"
    (cd "$DEST" && sha256sum --check --status "$LATEST.sha256") || fail "verifikasi salinan luar ($DEST) GAGAL: checksum tidak cocok."
    if [ "$KEEP_DAYS" -gt 0 ]; then find "$DEST" -maxdepth 1 -name 'hris_*' -type f -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/[offsite] hapus lama: /' || true; fi
    ;;
esac
echo "[offsite] OK — $LATEST tersalin ke luar server dan terverifikasi."

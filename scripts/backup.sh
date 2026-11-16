#!/usr/bin/env bash
# Backup PostgreSQL (format custom, terkompresi) + verifikasi arsip + retensi + (opsional) enkripsi.
#   DATABASE_URL=postgresql://… BACKUP_DIR=/var/backups/trilogika-hris BACKUP_KEEP_DAYS=30 npm run db:backup
# Enkripsi (disarankan; arsip berisi data pribadi & gaji): BACKUP_PASSPHRASE_FILE=/etc/trilogika/backup.pass (berkas berisi frasa sandi, izin 600).
#   Arsip menjadi hris_*.dump.enc (AES-256, PBKDF2); frasa sandi disimpan TERPISAH dari arsip. Pemulihan: BACKUP_PASSPHRASE_FILE yang sama.
# Jadwalkan lewat cron, mis. setiap hari 01:30 (PERIKSA log: kode keluar ≠ 0 berarti TIDAK ada backup):
#   30 1 * * *  cd /opt/trilogika-hris && npm run -s db:backup >> /var/log/trilogika-hris-backup.log 2>&1
set -euo pipefail

# Fallback: baca DATABASE_URL dari .env bila belum ada di environment (skrip bash tidak memuat .env otomatis).
if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
fi
: "${DATABASE_URL:?DATABASE_URL wajib diisi}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
URL="${DATABASE_URL%%\?*}"   # buang parameter Prisma (?schema=public) — tidak dikenali pg_dump

# Klien harus bermajor SAMA PERSIS dengan server. Klien LEBIH LAMA ditolak pg_dump ("server version mismatch"); klien LEBIH BARU membuat arsip yang tidak dapat dipulihkan ke server ini
# (mis. pg_dump 17 menulis `SET transaction_timeout`, tidak dikenal server 16 → restore berhenti). Diperiksa di awal agar galatnya jelas, bukan gagal di tengah jalan atau baru ketahuan saat pemulihan.
CLIENT_MAJOR="$(pg_dump --version | sed -E 's/^[^0-9]*([0-9]+).*/\1/')"
SERVER_MAJOR="$(psql "$URL" -Atc 'SHOW server_version_num' | cut -c1-2)"
if [ -z "$SERVER_MAJOR" ]; then
  echo "[backup] GAGAL: server PostgreSQL tidak terjangkau / versinya tidak terbaca." >&2
  exit 1
elif [ "$CLIENT_MAJOR" -lt "$SERVER_MAJOR" ]; then
  echo "[backup] GAGAL: pg_dump v${CLIENT_MAJOR} lebih lama dari server PostgreSQL v${SERVER_MAJOR}. Pasang postgresql-client-${SERVER_MAJOR} (lihat Dockerfile: ARG PG_MAJOR)." >&2
  exit 1
elif [ "$CLIENT_MAJOR" -gt "$SERVER_MAJOR" ]; then
  echo "[backup] GAGAL: pg_dump v${CLIENT_MAJOR} lebih baru dari server PostgreSQL v${SERVER_MAJOR}; arsipnya dapat memuat perintah yang tidak dikenal server (mis. SET transaction_timeout) sehingga TIDAK dapat dipulihkan. Pakai postgresql-client-${SERVER_MAJOR} (mis. /usr/lib/postgresql/${SERVER_MAJOR}/bin di PATH)." >&2
  exit 1
fi
PASS_FILE="${BACKUP_PASSPHRASE_FILE:-}"
if [ -n "$PASS_FILE" ] && [ ! -s "$PASS_FILE" ]; then echo "[backup] GAGAL: BACKUP_PASSPHRASE_FILE ($PASS_FILE) tidak ada/kosong." >&2; exit 1; fi

umask 077
mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d_%H%M%S)"
OUT="$BACKUP_DIR/hris_${STAMP}.dump"

echo "[backup] mulai → $OUT"
pg_dump --format=custom --no-owner --no-privileges --file="$OUT" "$URL"

# Verifikasi: arsip harus dapat dibaca dan memuat SEMUA tabel basis data (dibandingkan dengan jumlah tabel di server — bukan angka tetap yang cepat usang saat skema bertambah).
# Pisahkan status pg_restore dari penghitungan: error pembaca arsip harus menghentikan backup.
if ! TOC="$(pg_restore --list "$OUT")"; then
  echo "[backup] GAGAL verifikasi: daftar isi arsip tidak dapat dibaca." >&2
  rm -f "$OUT"; exit 1
fi
TABLES="$(printf '%s\n' "$TOC" | awk 'index($0, "TABLE DATA") { n++ } END { print n+0 }')"
SERVER_TABLES="$(psql "$URL" -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")"
if [ "$TABLES" -lt 1 ] || [ "$TABLES" -lt "$SERVER_TABLES" ]; then
  echo "[backup] GAGAL verifikasi: arsip memuat $TABLES tabel data, server memiliki $SERVER_TABLES tabel" >&2
  rm -f "$OUT"; exit 1
fi

if [ -n "$PASS_FILE" ]; then
  if ! openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass "file:$PASS_FILE" -in "$OUT" -out "$OUT.enc"; then
    echo "[backup] GAGAL enkripsi arsip." >&2
    rm -f "$OUT" "$OUT.enc"; exit 1
  fi
  # sha256sum mengonsumsi SELURUH aliran dekripsi; pg_restore --list dapat berhenti setelah TOC
  # dan menutup pipe lebih awal. pipefail wajib menangkap kegagalan OpenSSL maupun sha256sum.
  if ! PLAIN_HASH="$(sha256sum "$OUT")"; then
    echo "[backup] GAGAL menghitung checksum arsip asli." >&2
    rm -f "$OUT" "$OUT.enc"; exit 1
  fi
  if ! DECRYPTED_HASH="$(openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$PASS_FILE" -in "$OUT.enc" | sha256sum)"; then
    echo "[backup] GAGAL verifikasi enkripsi (dekripsi tidak selesai)." >&2
    rm -f "$OUT" "$OUT.enc"; exit 1
  fi
  if [ "${PLAIN_HASH%% *}" != "${DECRYPTED_HASH%% *}" ]; then
    echo "[backup] GAGAL verifikasi enkripsi (isi dekripsi tidak cocok)." >&2
    rm -f "$OUT" "$OUT.enc"; exit 1
  fi
  rm -f "$OUT"; OUT="$OUT.enc"
fi
# Simpan NAMA BERKAS saja (bukan path): restore.sh memeriksa dari folder arsip, sehingga checksum tetap berlaku bila arsip dipindah/disalin ke server lain.
(cd "$(dirname "$OUT")" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256")
echo "[backup] OK — $(du -h "$OUT" | cut -f1), $TABLES tabel data (server: $SERVER_TABLES)$( [ -n "$PASS_FILE" ] && echo ", terenkripsi" || echo ", TIDAK terenkripsi (set BACKUP_PASSPHRASE_FILE)" ), sha256 tersimpan."

# Retensi
find "$BACKUP_DIR" -name 'hris_*.dump*' -type f -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/[backup] hapus lama: /' || true
echo "[backup] SELESAI. Salin arsip ke penyimpanan LUAR server (mis. object storage terenkripsi)."


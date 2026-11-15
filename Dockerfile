# syntax=docker/dockerfile:1
# Image produksi Trilogika HRIS. Target:
#   runner (default) — aplikasi saja (Next.js standalone, tanpa devDependencies)
#   tools            — migrasi / seed / backup (memuat Prisma CLI & tsx)
# Dasar Debian (bukan Alpine) agar engine Prisma (openssl-3.0.x) kompatibel.
# Font PDF memakai Helvetica bawaan @react-pdf (tanpa unduhan font), jadi tidak butuh koneksi keluar saat runtime.

FROM node:22-bookworm-slim AS base
# Klien PostgreSQL HARUS bermajor sama dengan (atau lebih baru dari) server: pg_dump menolak server yang lebih baru ("server version mismatch"), sehingga backup tidak pernah
# jadi. Paket `postgresql-client` Debian bookworm = v15, sedangkan docker-compose.yml memakai postgres:16 → klien dipasang dari repositori resmi PGDG.
# Samakan PG_MAJOR dengan image `postgres:<major>` di docker-compose.yml (dijaga tes tests/unit/backup-scripts.test.ts).
ARG PG_MAJOR=16
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates curl \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends "postgresql-client-${PG_MAJOR}" \
 && apt-get purge -y --auto-remove curl \
 && rm -rf /var/lib/apt/lists/* \
 && pg_dump --version | grep -q "(PostgreSQL) ${PG_MAJOR}\." && pg_restore --version | grep -q "(PostgreSQL) ${PG_MAJOR}\."
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
COPY . .
ENV NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
# Build tidak menyentuh database; DATA_ENCRYPTION_KEY/DATABASE_URL diisi saat runtime.
RUN npm run build

# ── Alat operasional ──
FROM build AS tools
ENV NODE_ENV=production
CMD ["npm", "run", "db:migrate"]

# ── Aplikasi ──
FROM base AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN useradd --system --uid 1001 --gid root app
COPY --from=build --chown=app:root /app/.next/standalone ./
COPY --from=build --chown=app:root /app/.next/static ./.next/static
COPY --from=build --chown=app:root /app/public ./public
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

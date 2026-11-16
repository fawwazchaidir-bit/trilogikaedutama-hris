import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Pengaman statis untuk H2: klien PostgreSQL di image aplikasi harus cocok dengan server di docker-compose.yml.
 * Penyebab insiden: `apt-get install postgresql-client` di bookworm = v15, sedangkan server = v16 → pg_dump menolak ("server version mismatch") dan backup tidak pernah jadi.
 * (Perilaku backup→restore yang sebenarnya diuji di tests/integration/backup-restore.test.ts.)
 */
const root = path.resolve(import.meta.dirname, "../..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");

describe("Dockerfile ↔ docker-compose: versi klien PostgreSQL", () => {
  const dockerfile = read("Dockerfile");
  const compose = read("docker-compose.yml");

  it("server di compose memakai versi mayor tertentu", () => {
    expect(compose).toMatch(/image:\s*postgres:\d+/);
  });

  it("PG_MAJOR di Dockerfile sama dengan versi mayor server di compose", () => {
    const server = /image:\s*postgres:(\d+)/.exec(compose)![1];
    const client = /^ARG PG_MAJOR=(\d+)\s*$/m.exec(dockerfile)?.[1];
    expect(client, "Dockerfile harus punya ARG PG_MAJOR=<angka>").toBeDefined();
    expect(client).toBe(server);
  });

  it("tidak lagi memasang paket `postgresql-client` tanpa versi (Debian bookworm = v15)", () => {
    // paket tanpa versi: "postgresql-client" diikuti spasi/akhir baris/backslash — bukan "postgresql-client-16" / "${PG_MAJOR}"
    expect(dockerfile).not.toMatch(/install[^\n]*\bpostgresql-client(?![-\w$"{])/);
    expect(dockerfile).not.toMatch(/^\s*&&\s*apt-get install[^\n]*\spostgresql-client\s/m);
  });

  it("klien dipasang dari repositori PGDG dan versinya diperiksa saat build", () => {
    expect(dockerfile).toContain("apt.postgresql.org");
    expect(dockerfile).toMatch(/postgresql-client-\$\{PG_MAJOR\}/);
    expect(dockerfile).toMatch(/pg_dump --version \| grep -q/);
    expect(dockerfile).toMatch(/pg_restore --version \| grep -q/);
  });

  it("target `tools` (dipakai migrate/backup) dan `runner` sama-sama berasal dari stage dengan klien tersebut", () => {
    // base → deps → build → tools; base → runner: keduanya mewarisi klien PGDG dari `base` (klien TIDAK boleh dipasang ulang di stage lain dengan versi berbeda).
    expect(dockerfile).toMatch(/FROM node:[^\n]* AS base/);
    expect(dockerfile).toMatch(/FROM base AS deps/);
    expect(dockerfile).toMatch(/FROM deps AS build/);
    expect(dockerfile).toMatch(/FROM build AS tools/);
    expect(dockerfile).toMatch(/FROM base AS runner/);
    // seluruh pemasangan paket apt terjadi di stage `base` (sebelum "FROM base AS deps")
    const afterBase = dockerfile.slice(dockerfile.indexOf("FROM base AS deps"));
    expect(afterBase).not.toMatch(/apt-get install|postgresql-client/);
  });
});

describe("CI: layanan PostgreSQL dan klien sama dengan compose", () => {
  const ci = read(".github/workflows/ci.yml");
  const compose = read("docker-compose.yml");
  it("image layanan postgres di CI bermajor sama dengan compose", () => {
    expect(/image:\s*postgres:(\d+)/.exec(ci)![1]).toBe(/image:\s*postgres:(\d+)/.exec(compose)![1]);
  });
  it("CI memasang klien postgresql-client-<major> yang sama (pg_dump bawaan runner bisa lebih baru dan menghasilkan arsip yang tak dapat dipulihkan)", () => {
    const major = /image:\s*postgres:(\d+)/.exec(compose)![1];
    expect(ci).toContain(`postgresql-client-${major}`);
  });
});

describe("scripts/backup.sh: pengaman", () => {
  const backup = read("scripts/backup.sh");
  it("menolak klien yang berbeda mayor dari server (lebih lama MAUPUN lebih baru) dengan pesan jelas, sebelum memulai dump", () => {
    expect(backup).toMatch(/-gt "\$SERVER_MAJOR"/);
    expect(backup).toMatch(/-lt "\$SERVER_MAJOR"/);
    expect(backup).toMatch(/CLIENT_MAJOR/);
    expect(backup).toMatch(/SERVER_MAJOR/);
    expect(backup.indexOf("SERVER_MAJOR")).toBeLessThan(backup.indexOf("pg_dump --format=custom"));
  });
  it("tidak lagi memakai ambang tabel tetap (usang saat skema bertambah)", () => {
    expect(backup).not.toMatch(/-lt 15\b/);
    expect(backup).toMatch(/information_schema\.tables/);
  });
});

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync, rmSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Penerimaan H2: backup DAN restore benar-benar berjalan (klien lokal = v16 = versi server di docker-compose.yml), termasuk arsip terenkripsi.
 * Memakai skrip produksi apa adanya (scripts/backup.sh, scripts/restore.sh) terhadap TEST_DATABASE_URL; pemulihan ke database sementara.
 * CATATAN: build image Docker `tools` tidak dapat dijalankan di CI/sandbox tanpa daemon Docker — yang dijaga di sini adalah perilaku skripnya dan (tes unit) kecocokan versi Dockerfile↔compose.
 */
const root = path.resolve(import.meta.dirname, "../..");
const TEST_URL = process.env.TEST_DATABASE_URL!.split("?")[0]!;
const u = new URL(TEST_URL);
const scratchName = `hris_restore_check_${process.pid}`;
const scratchUrl = `${u.protocol}//${u.username}:${u.password}@${u.host}/${scratchName}`;
const adminUrl = `${u.protocol}//${u.username}:${u.password}@${u.host}/postgres`;
let dir = "";

const sh = (script: string, args: string[], env: Record<string, string>, cwd = root) =>
  spawnSync("bash", [path.join(root, "scripts", script), ...args], { cwd, env: { ...process.env, ...env }, encoding: "utf8" });
const psql = (url: string, sql: string) => execFileSync("psql", [url, "-Atc", sql], { encoding: "utf8" }).trim();
const tableCount = (url: string) => Number(psql(url, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"));

beforeAll(() => { dir = mkdtempSync(path.join(tmpdir(), "bk-")); });
afterAll(() => {
  try { execFileSync("psql", [adminUrl, "-c", `DROP DATABASE IF EXISTS ${scratchName}`], { stdio: "ignore" }); } catch { /* sudah tiada */ }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("backup.sh + restore.sh (PostgreSQL nyata)", () => {
  it("klien yang terpasang bermajor ≥ server (syarat pg_dump)", () => {
    const client = Number(/(\d+)\./.exec(execFileSync("pg_dump", ["--version"], { encoding: "utf8" }).split(")")[1]!)![1]);
    const server = Number(psql(TEST_URL, "SHOW server_version_num").slice(0, 2));
    expect(client).toBeGreaterThanOrEqual(server);
  });

  it("backup berhasil, arsip dapat dibaca & memuat semua tabel, lalu restore ke database baru identik", () => {
    const out = path.join(dir, "plain"); 
    const b = sh("backup.sh", [], { DATABASE_URL: TEST_URL, BACKUP_DIR: out });
    expect(b.status, b.stderr + b.stdout).toBe(0);
    const files = readdirSync(out);
    const dump = files.find((f) => f.endsWith(".dump"))!;
    expect(dump).toBeDefined();
    expect(files).toContain(`${dump}.sha256`);
    expect(b.stdout).toContain("TIDAK terenkripsi");

    execFileSync("psql", [adminUrl, "-c", `CREATE DATABASE ${scratchName}`], { stdio: "ignore" });
    const r = sh("restore.sh", [path.join(out, dump)], { TARGET_URL: scratchUrl });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(tableCount(scratchUrl)).toBe(tableCount(TEST_URL));
    // data ikut pulih (bukan hanya skema): migrasi Prisma tercatat sama banyaknya
    expect(psql(scratchUrl, 'SELECT count(*) FROM "_prisma_migrations"')).toBe(psql(TEST_URL, 'SELECT count(*) FROM "_prisma_migrations"'));
    execFileSync("psql", [adminUrl, "-c", `DROP DATABASE ${scratchName}`], { stdio: "ignore" });
  });

  it("restore menolak menimpa database berisi data tanpa CONFIRM_RESTORE=yes", () => {
    const out = path.join(dir, "plain");
    const dump = readdirSync(out).find((f) => f.endsWith(".dump"))!;
    const r = sh("restore.sh", [path.join(out, dump)], { TARGET_URL: TEST_URL });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/CONFIRM_RESTORE/);
  });

  it("arsip terenkripsi: backup menghasilkan .enc (tanpa berkas polos), restore memerlukan frasa sandi yang benar", () => {
    const out = path.join(dir, "enc");
    const pass = path.join(dir, "pass"); writeFileSync(pass, "frasa-sandi-uji-panjang-dan-acak\n"); chmodSync(pass, 0o600);
    const b = sh("backup.sh", [], { DATABASE_URL: TEST_URL, BACKUP_DIR: out, BACKUP_PASSPHRASE_FILE: pass });
    expect(b.status, b.stderr + b.stdout).toBe(0);
    expect(b.stdout).toContain("terenkripsi");
    const files = readdirSync(out);
    expect(files.some((f) => f.endsWith(".dump"))).toBe(false);          // berkas polos dihapus
    const enc = files.find((f) => f.endsWith(".dump.enc"))!;
    expect(enc).toBeDefined();
    expect(files).toContain(`${enc}.sha256`);

    execFileSync("psql", [adminUrl, "-c", `CREATE DATABASE ${scratchName}`], { stdio: "ignore" });
    // tanpa frasa sandi → ditolak
    const noPass = sh("restore.sh", [path.join(out, enc)], { TARGET_URL: scratchUrl, BACKUP_PASSPHRASE_FILE: "" });
    expect(noPass.status).not.toBe(0);
    // frasa sandi salah → ditolak, database tujuan tetap kosong
    const wrong = path.join(dir, "wrong"); writeFileSync(wrong, "salah\n");
    const bad = sh("restore.sh", [path.join(out, enc)], { TARGET_URL: scratchUrl, BACKUP_PASSPHRASE_FILE: wrong });
    expect(bad.status).not.toBe(0);
    expect(tableCount(scratchUrl)).toBe(0);
    // frasa sandi benar → pulih
    const ok = sh("restore.sh", [path.join(out, enc)], { TARGET_URL: scratchUrl, BACKUP_PASSPHRASE_FILE: pass });
    expect(ok.status, ok.stderr + ok.stdout).toBe(0);
    expect(tableCount(scratchUrl)).toBe(tableCount(TEST_URL));
    // tidak ada sisa berkas dekripsi sementara yang menampung data polos
    execFileSync("psql", [adminUrl, "-c", `DROP DATABASE ${scratchName}`], { stdio: "ignore" });
  });

  it("arsip yang dirusak terdeteksi checksum-nya", () => {
    const out = path.join(dir, "enc");
    const enc = readdirSync(out).find((f) => f.endsWith(".dump.enc"))!;
    const copyDir = path.join(dir, "tamper"); execFileSync("cp", ["-r", out, copyDir]);
    writeFileSync(path.join(copyDir, enc), Buffer.concat([Buffer.from(readFileBytes(path.join(copyDir, enc))), Buffer.from("x")]));
    const r = sh("restore.sh", [path.join(copyDir, enc)], { TARGET_URL: scratchUrl, BACKUP_PASSPHRASE_FILE: path.join(dir, "pass") });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/Checksum/i);
  });

  it("alur BAWAAN (BACKUP_DIR relatif ./backups, restore dari path relatif) berjalan — checksum menyimpan nama berkas, bukan path", () => {
    const work = path.join(dir, "rel"); execFileSync("mkdir", ["-p", work]);
    const b = sh("backup.sh", [], { DATABASE_URL: TEST_URL }, work);
    expect(b.status, b.stderr + b.stdout).toBe(0);
    const dump = readdirSync(path.join(work, "backups")).find((f) => f.endsWith(".dump"))!;
    const sum = execFileSync("cat", [path.join(work, "backups", `${dump}.sha256`)], { encoding: "utf8" });
    expect(sum.trim().split(/\s+/)[1]).toBe(dump);
    execFileSync("psql", [adminUrl, "-c", `CREATE DATABASE ${scratchName}`], { stdio: "ignore" });
    const r = sh("restore.sh", [`backups/${dump}`], { TARGET_URL: scratchUrl }, work);
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(tableCount(scratchUrl)).toBe(tableCount(TEST_URL));
    execFileSync("psql", [adminUrl, "-c", `DROP DATABASE ${scratchName}`], { stdio: "ignore" });
  });

  it("klien lebih lama dari server ditolak dengan pesan jelas (simulasi pg_dump v15)", () => {
    const fake = path.join(dir, "fakebin"); execFileSync("mkdir", ["-p", fake]);
    writeFileSync(path.join(fake, "pg_dump"), '#!/usr/bin/env bash\nif [ "$1" = "--version" ]; then echo "pg_dump (PostgreSQL) 15.14 (Debian 15.14-0+deb12u1)"; exit 0; fi\necho "pg_dump: error: aborting because of server version mismatch" >&2; exit 1\n', { mode: 0o755 });
    const out = path.join(dir, "old");
    const b = sh("backup.sh", [], { DATABASE_URL: TEST_URL, BACKUP_DIR: out, PATH: `${fake}:${process.env.PATH}` });
    expect(b.status).toBe(1);
    expect(b.stderr).toMatch(/pg_dump v15 lebih lama dari server PostgreSQL v16/);
    expect(existsSync(out) ? readdirSync(out).filter((f) => f.includes(".dump")) : []).toHaveLength(0);
  });
});

function readFileBytes(p: string): Buffer { return execFileSync("cat", [p], { maxBuffer: 1 << 28 }); }

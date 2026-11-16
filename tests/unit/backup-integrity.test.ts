import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
let dir: string;
let bin: string;
let out: string;
let pass: string;
let payload: string;

function executable(name: string, contents: string) {
  writeFileSync(path.join(bin, name), contents, { mode: 0o755 });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "backup-integrity-"));
  bin = path.join(dir, "bin");
  out = path.join(dir, "out");
  pass = path.join(dir, "pass");
  payload = path.join(dir, "payload");
  // mkdir -p tidak dibutuhkan di aplikasi; direktori ini khusus stub terisolasi.
  const mkdir = spawnSync("mkdir", ["-p", bin], { encoding: "utf8" });
  if (mkdir.status !== 0) throw new Error(mkdir.stderr);
  writeFileSync(pass, "frasa-sandi-khusus-tes\n", { mode: 0o600 });
  writeFileSync(payload, randomBytes(2_000_000));
  executable("pg_dump", `#!/bin/sh
if [ "$1" = "--version" ]; then echo 'pg_dump (PostgreSQL) 16.1'; exit 0; fi
for a in "$@"; do case "$a" in --file=*) cp "$TEST_PAYLOAD" "\${a#--file=}";; esac; done
`);
  executable("psql", `#!/bin/sh
case "$*" in *server_version_num*) echo 160000;; *) echo 2;; esac
`);
  executable("pg_restore", `#!/bin/sh
echo '1; 0 0 TABLE DATA public a'
echo '2; 0 0 TABLE DATA public b'
if [ "\${FAIL_LIST:-0}" = 1 ]; then exit 42; fi
`);
  executable("openssl", `#!/bin/sh
/usr/bin/openssl "$@"
result=$?
case " $* " in *' -d '*) if [ "\${FAIL_DECRYPT:-0}" = 1 ] && [ "$result" = 0 ]; then exit 42; fi;; esac
exit "$result"
`);
});

afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

function backup(extra: Record<string, string> = {}) {
  return spawnSync("bash", [path.join(root, "scripts/backup.sh")], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      DATABASE_URL: "postgresql://hris:dummy@db:5432/test",
      BACKUP_DIR: out,
      BACKUP_PASSPHRASE_FILE: pass,
      TEST_PAYLOAD: payload,
      ...extra,
    },
  });
}

describe("backup terenkripsi: verifikasi aliran dan kesalahan", () => {
  it("memverifikasi arsip besar sampai selesai tanpa broken pipe", () => {
    const result = backup();
    expect(result.status, result.stderr + result.stdout).toBe(0);
    expect(result.stderr).not.toContain("error writing output file");
    expect(result.stdout).toContain("terenkripsi");
    const files = readdirSync(out);
    expect(files.filter((file) => file.endsWith(".dump.enc"))).toHaveLength(1);
    expect(files.some((file) => file.endsWith(".dump"))).toBe(false);
    const archive = files.find((file) => file.endsWith(".dump.enc"))!;
    const check = spawnSync("sha256sum", ["-c", `${archive}.sha256`], { cwd: out, encoding: "utf8" });
    expect(check.status, check.stderr).toBe(0);
  }, 30_000);

  it("menolak kegagalan dekripsi walaupun menghasilkan seluruh isi", () => {
    const result = backup({ FAIL_DECRYPT: "1" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("GAGAL verifikasi enkripsi");
    expect(result.stdout).not.toContain("[backup] OK");
    expect(existsSync(out) ? readdirSync(out).filter((file) => file.includes(".dump")) : []).toHaveLength(0);
  }, 30_000);

  it("menolak pg_restore yang gagal meskipun sudah mencetak daftar tabel", () => {
    const result = backup({ FAIL_LIST: "1" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("GAGAL verifikasi");
    expect(result.stdout).not.toContain("[backup] OK");
    expect(existsSync(out) ? readdirSync(out).filter((file) => file.includes(".dump")) : []).toHaveLength(0);
  }, 30_000);
});


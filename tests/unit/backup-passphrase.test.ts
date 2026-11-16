import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** Frasa sandi cadangan dipegang Direktur: skrip pembuat harus aman (izin 600, tidak menimpa, acak, tanpa baris baru) dan frasanya dapat dipakai openssl seperti di backup.sh. */
const SCRIPT = join(process.cwd(), "scripts", "backup-passphrase.sh");
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "bp-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const run = (...args: string[]) => spawnSync("bash", [SCRIPT, ...args], { encoding: "utf8" });

describe("scripts/backup-passphrase.sh", () => {
  it("membuat berkas berizin 600 berisi frasa acak ≥ 48 karakter tanpa baris baru; tanpa --show frasa tidak tercetak", () => {
    const f = join(dir, "x.pass");
    const r = run(f);
    expect(r.status).toBe(0);
    const pass = readFileSync(f, "utf8");
    expect(pass.length).toBeGreaterThanOrEqual(48);
    expect(pass).not.toMatch(/\s/);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(r.stdout + r.stderr).not.toContain(pass);           // frasa tidak bocor ke keluaran tanpa --show
    expect(r.stderr).toMatch(/Sidik jari: [0-9a-f]{12}/);
  });

  it("--show menampilkan frasa SEKALI; dua pembuatan menghasilkan frasa berbeda", () => {
    const a = join(dir, "a.pass"), b = join(dir, "b.pass");
    const ra = run(a, "--show"); run(b);
    expect(ra.stdout.trim()).toBe(readFileSync(a, "utf8"));
    expect(readFileSync(a, "utf8")).not.toBe(readFileSync(b, "utf8"));
  });

  it("TIDAK pernah menimpa berkas yang sudah ada (frasa lama diperlukan untuk arsip lama)", () => {
    const f = join(dir, "x.pass");
    writeFileSync(f, "frasa-lama-yang-penting", { mode: 0o600 });
    const r = run(f);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/TIDAK ditimpa/);
    expect(readFileSync(f, "utf8")).toBe("frasa-lama-yang-penting");
  });

  it("--fingerprint stabil untuk berkas yang sama, berbeda antar frasa, dan menolak berkas kosong", () => {
    const a = join(dir, "a.pass"), b = join(dir, "b.pass"), e = join(dir, "empty.pass");
    run(a); run(b); writeFileSync(e, "");
    const fa = run("--fingerprint", a).stdout.trim();
    expect(fa).toMatch(/^[0-9a-f]{12}$/);
    expect(run("--fingerprint", a).stdout.trim()).toBe(fa);
    expect(run("--fingerprint", b).stdout.trim()).not.toBe(fa);
    expect(run("--fingerprint", e).status).not.toBe(0);
  });

  it("frasa yang dibuat dapat dipakai openssl persis seperti backup.sh (enkripsi lalu dekripsi bolak-balik)", () => {
    const f = join(dir, "x.pass"), plain = join(dir, "p.txt"), enc = join(dir, "p.enc");
    run(f); writeFileSync(plain, "isi cadangan rahasia");
    execFileSync("openssl", ["enc", "-aes-256-cbc", "-pbkdf2", "-iter", "600000", "-salt", "-pass", `file:${f}`, "-in", plain, "-out", enc]);
    const out = execFileSync("openssl", ["enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "600000", "-pass", `file:${f}`, "-in", enc]).toString();
    expect(out).toBe("isi cadangan rahasia");
  });
});

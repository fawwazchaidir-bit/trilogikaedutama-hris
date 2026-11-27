/**
 * Salinan backup ke luar server (scripts/backup-offsite.sh): menyalin arsip TERBARU, menolak yang basi/polos/rusak, dan memverifikasi salinan luar.
 * Mode `copy` diuji dengan folder sungguhan; `rclone` dan `rsync` dengan pengganti (stub) di PATH yang mencatat argumennya.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT = path.resolve(import.meta.dirname, "../../scripts/backup-offsite.sh");
let root: string, src: string, dst: string, bin: string, log: string;

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** Buat arsip + .sha256 (nama berkas saja, seperti backup.sh). `ageHours` mengatur mtime. */
function archive(name: string, ageHours = 1, body = Buffer.from(`isi ${name} ${Math.random()}`)) {
  const f = path.join(src, name);
  writeFileSync(f, body);
  writeFileSync(`${f}.sha256`, `${sha(body)}  ${name}\n`);
  const t = new Date(Date.now() - ageHours * 3600_000);
  utimesSync(f, t, t); utimesSync(`${f}.sha256`, t, t);
  return f;
}
function run(env: Record<string, string> = {}) {
  const r = spawnSync("bash", [SCRIPT], { env: { PATH: `${bin}:${process.env.PATH}`, BACKUP_DIR: src, ...env } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
/** Stub perintah: mencatat argumen ke `log`; gagal bila argumen pertama termasuk STUB_FAIL (dipisah spasi). */
function stub(name: string, extra = "") {
  const f = path.join(bin, name);
  writeFileSync(f, `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\ncase " \${STUB_FAIL:-} " in *" $1 "*) echo "stub gagal: $1" >&2; exit 9;; esac\n${extra}\n`);
  chmodSync(f, 0o755);
}
const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "offsite-"));
  src = path.join(root, "src"); dst = path.join(root, "dst"); bin = path.join(root, "bin"); log = path.join(root, "calls.log");
  mkdirSync(src); mkdirSync(dst); mkdirSync(bin);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("mode copy (folder di luar server, mis. NAS)", () => {
  it("menyalin HANYA arsip terbaru beserta checksum-nya, lalu memverifikasi", () => {
    archive("hris_20261125_013000.dump.enc", 49); archive("hris_20261126_013000.dump.enc", 25); const latest = archive("hris_20261127_013000.dump.enc", 2);
    const r = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst });
    expect(r.code, r.out).toBe(0);
    expect(readdirSync(dst).sort()).toEqual(["hris_20261127_013000.dump.enc", "hris_20261127_013000.dump.enc.sha256"]);
    expect(readFileSync(path.join(dst, "hris_20261127_013000.dump.enc"))).toEqual(readFileSync(latest));
    expect(r.out).toMatch(/OK — hris_20261127_013000\.dump\.enc tersalin/);
  });

  it("arsip TIDAK terenkripsi tidak dikirim keluar server (kecuali dengan izin eksplisit)", () => {
    archive("hris_20261127_013000.dump", 2);
    const refused = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst });
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/TIDAK terenkripsi/);
    expect(readdirSync(dst)).toEqual([]);
    const allowed = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst, OFFSITE_ALLOW_PLAINTEXT: "yes" });
    expect(allowed.code, allowed.out).toBe(0);
    expect(readdirSync(dst)).toContain("hris_20261127_013000.dump");
  });

  it("backup harian yang BERHENTI terdeteksi: arsip terbaru lebih tua dari batas → gagal, tidak menyalin arsip basi", () => {
    archive("hris_20261125_013000.dump.enc", 60);
    const r = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/BERHENTI/);
    expect(readdirSync(dst)).toEqual([]);
    expect(run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst, OFFSITE_MAX_AGE_HOURS: "72" }).code).toBe(0);   // batas dapat diatur
  });

  it("tanpa arsip, tanpa checksum, atau checksum tidak cocok → gagal dan tidak ada yang disalin", () => {
    expect(run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst }).out).toMatch(/tidak ada arsip/);
    const f = archive("hris_20261127_013000.dump.enc", 2);
    rmSync(`${f}.sha256`);
    expect(run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst }).out).toMatch(/checksum .* tidak ada/);
    writeFileSync(f, "RUSAK"); writeFileSync(`${f}.sha256`, `${sha(Buffer.from("asli"))}  hris_20261127_013000.dump.enc\n`);
    const bad = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst });
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/checksum lokal .* tidak cocok/);
    expect(readdirSync(dst)).toEqual([]);
  });

  it("salinan luar yang rusak saat disalin terdeteksi (verifikasi gagal)", () => {
    archive("hris_20261127_013000.dump.enc", 2);
    // pengganti `cp` yang merusak berkas arsip di tujuan
    writeFileSync(path.join(bin, "cp"), `#!/usr/bin/env bash\n/bin/cp "$@"\nfor f in "$@"; do :; done\nd="\${@: -1}"; echo X >> "$d/hris_20261127_013000.dump.enc"\n`);
    chmodSync(path.join(bin, "cp"), 0o755);
    const r = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/verifikasi salinan luar .* GAGAL/);
  });

  it("retensi tujuan: salinan lebih tua dari OFFSITE_KEEP_DAYS dihapus; 0 = tidak menghapus", () => {
    archive("hris_20261127_013000.dump.enc", 2);
    const old = path.join(dst, "hris_20260101_013000.dump.enc"); writeFileSync(old, "lama");
    const t = new Date(Date.now() - 200 * 86400_000); utimesSync(old, t, t);
    const recent = path.join(dst, "hris_20261120_013000.dump.enc"); writeFileSync(recent, "baru");
    const keep0 = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst, OFFSITE_KEEP_DAYS: "0" });
    expect(keep0.code, keep0.out).toBe(0);
    expect(existsSync(old)).toBe(true);
    const r = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst, OFFSITE_KEEP_DAYS: "90" });
    expect(r.code, r.out).toBe(0);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
  });

  it("DRY RUN tidak menyalin apa pun; tujuan yang bukan folder (NAS belum di-mount) ditolak", () => {
    archive("hris_20261127_013000.dump.enc", 2);
    const dry = run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: dst, OFFSITE_DRY_RUN: "yes" });
    expect(dry.code).toBe(0);
    expect(dry.out).toMatch(/DRY RUN/);
    expect(readdirSync(dst)).toEqual([]);
    expect(run({ OFFSITE_TOOL: "copy", OFFSITE_DEST: path.join(root, "belum-ada") }).out).toMatch(/bukan folder/);
  });
});

describe("konfigurasi wajib eksplisit", () => {
  it("OFFSITE_DEST dan OFFSITE_TOOL wajib; alat tak dikenal atau tak terpasang ditolak; angka harus angka", () => {
    archive("hris_20261127_013000.dump.enc", 2);
    expect(run({ OFFSITE_TOOL: "copy" }).out).toMatch(/OFFSITE_DEST wajib/);
    expect(run({ OFFSITE_DEST: dst }).out).toMatch(/OFFSITE_TOOL wajib/);
    expect(run({ OFFSITE_DEST: dst, OFFSITE_TOOL: "ftp" }).out).toMatch(/tidak dikenal/);
    expect(run({ OFFSITE_DEST: dst, OFFSITE_TOOL: "rclone", PATH: "/usr/bin:/bin" }).out).toMatch(/rclone tidak terpasang/);
    expect(run({ OFFSITE_DEST: dst, OFFSITE_TOOL: "copy", OFFSITE_MAX_AGE_HOURS: "banyak" }).out).toMatch(/harus angka/);
  });
});

describe("rclone dan rsync (pengganti di PATH)", () => {
  it("rclone: menyalin arsip + checksum, memverifikasi dengan `check --one-way`, lalu membersihkan yang lama", () => {
    archive("hris_20261127_013000.dump.enc", 2);
    stub("rclone");
    const r = run({ OFFSITE_TOOL: "rclone", OFFSITE_DEST: "remote:trilogika" });
    expect(r.code, r.out).toBe(0);
    const c = calls();
    expect(c.some((l) => l.startsWith("rclone copyto") && l.endsWith("remote:trilogika/hris_20261127_013000.dump.enc"))).toBe(true);
    expect(c.some((l) => l.startsWith("rclone copyto") && l.endsWith("hris_20261127_013000.dump.enc.sha256"))).toBe(true);
    expect(c.some((l) => l.includes("rclone check") && l.includes("--one-way"))).toBe(true);
    expect(c.some((l) => l.includes("rclone delete") && l.includes("--min-age 90d"))).toBe(true);
  });

  it("rclone: verifikasi gagal → kode keluar ≠ 0", () => {
    archive("hris_20261127_013000.dump.enc", 2);
    stub("rclone");
    const r = run({ OFFSITE_TOOL: "rclone", OFFSITE_DEST: "remote:trilogika", STUB_FAIL: "check" });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/verifikasi salinan luar .* GAGAL/);
  });

  it("rclone: gagal mengunggah → berhenti (tidak melapor OK)", () => {
    archive("hris_20261127_013000.dump.enc", 2);
    stub("rclone");
    const r = run({ OFFSITE_TOOL: "rclone", OFFSITE_DEST: "remote:trilogika", STUB_FAIL: "copyto" });
    expect(r.code).not.toBe(0);
    expect(r.out).not.toMatch(/OK —/);
  });

  it("rsync: diverifikasi dengan uji kering --checksum; ada selisih → gagal", () => {
    archive("hris_20261127_013000.dump.enc", 2);
    stub("rsync", `case "$*" in *--dry-run*) printf '%s' "\${STUB_DIFF:-}";; esac`);
    const ok = run({ OFFSITE_TOOL: "rsync", OFFSITE_DEST: "backup@host:/srv/trilogika" });
    expect(ok.code, ok.out).toBe(0);
    expect(calls().some((l) => l.includes("--checksum") && l.includes("backup@host:/srv/trilogika/"))).toBe(true);
    const bad = run({ OFFSITE_TOOL: "rsync", OFFSITE_DEST: "backup@host:/srv/trilogika", STUB_DIFF: ">fc.t...... hris_20261127_013000.dump.enc" });
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/verifikasi salinan luar .* GAGAL/);
  });
});

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Pengaman statis pemicu CI (hemat menit GitHub Actions). Dulu setiap push ke branch PR menjalankan CI penuh dua kali (`push` + `pull_request`).
 * Aturan: branch PR diuji lewat `pull_request` saja; `push` hanya `main` (job `image` bergantung padanya); run PR yang usang dibatalkan,
 * tetapi run di `main` tidak pernah dibatalkan.
 */
const ci = readFileSync(path.join(process.cwd(), ".github/workflows/ci.yml"), "utf8");
const on = ci.slice(ci.indexOf("\non:"), ci.indexOf("\njobs:"));

describe("pemicu CI", () => {
  it("push hanya untuk main (bukan semua branch)", () => {
    expect(on).toMatch(/push:\s*\n\s+branches:\s*\[main\]/);
    expect(ci).not.toMatch(/branches:\s*\["\*\*"\]/);
  });

  it("branch PR tetap diuji lewat pull_request, dan CI dapat dijalankan manual", () => {
    expect(on).toMatch(/^\s+pull_request:\s*$/m);
    expect(on).toMatch(/^\s+workflow_dispatch:\s*$/m);
  });

  it("run PR usang dibatalkan; run selain PR memakai grup unik per run (main tidak pernah dibatalkan)", () => {
    expect(ci).toMatch(/concurrency:\s*\n\s+group:\s*ci-\$\{\{ github\.event_name == 'pull_request' && format\('pr-\{0\}', github\.event\.pull_request\.number\) \|\| github\.run_id \}\}/);
    expect(ci).toMatch(/cancel-in-progress:\s*true/);
  });

  it("job test punya batas waktu yang cukup untuk suite penuh (run terpotong = kuota terbuang + image tertahan)", () => {
    const test = ci.slice(ci.indexOf("\n  test:"), ci.indexOf("\n  image:"));
    const m = /timeout-minutes:\s*(\d+)/.exec(test);
    expect(m, "job test wajib punya timeout-minutes").not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(60);
  });

  it("job image tetap hanya dari push/dispatch di main", () => {
    expect(ci).toMatch(/if:\s*github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)/);
  });
});

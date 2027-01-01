import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Pengaman statis: image produksi dibangun di GitHub Actions, bukan di VPS (build butuh ±2 GB RAM; VPS produksi macet 1 Jan 2027).
 * Dijaga: compose produksi tidak bisa membangun sendiri, nama image di compose = nama yang didorong CI, dan image hanya didorong dari `main` setelah tes hijau.
 */
const root = path.resolve(import.meta.dirname, "../..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");

describe("deploy: image dari GitHub Container Registry", () => {
  const compose = read("docker-compose.yml");
  const buildCompose = read("docker-compose.build.yml");
  const ci = read(".github/workflows/ci.yml");

  it("docker-compose.yml tidak punya `build:` (VPS tidak pernah membangun sendiri)", () => {
    expect(compose).not.toMatch(/^\s+build:/m);
  });

  it("migrate & app memakai image GHCR dengan tag yang dapat diganti (rollback lewat HRIS_TAG)", () => {
    expect(compose).toContain("image: ghcr.io/fawwazchaidir-bit/trilogikaedutama-hris-tools:${HRIS_TAG:-latest}");
    expect(compose).toContain("image: ghcr.io/fawwazchaidir-bit/trilogikaedutama-hris:${HRIS_TAG:-latest}");
  });

  it("nama image yang didorong CI sama dengan yang ditarik compose", () => {
    expect(ci).toMatch(/APP_IMAGE:\s*ghcr\.io\/fawwazchaidir-bit\/trilogikaedutama-hris\s*$/m);
    expect(ci).toMatch(/TOOLS_IMAGE:\s*ghcr\.io\/fawwazchaidir-bit\/trilogikaedutama-hris-tools\s*$/m);
  });

  it("job image hanya untuk main, hanya setelah job test hijau", () => {
    const job = ci.slice(ci.indexOf("\n  image:"));
    expect(job).toMatch(/needs:\s*test/);
    expect(job).toMatch(/if:\s*github\.ref == 'refs\/heads\/main'/);
    expect(job).toMatch(/target:\s*tools/);
    expect(job).toMatch(/target:\s*runner/);
  });

  it("tag rollback-* tidak ikut dihapus pembersihan versi lama", () => {
    const ignores = ci.match(/ignore-versions:\s*'\^rollback-'/g) ?? [];
    expect(ignores.length).toBe(2);
    const rollback = read(".github/workflows/rollback-image.yml");
    expect(rollback).toMatch(/workflow_dispatch:/);
    expect(rollback).toMatch(/rollback-\$\(git rev-parse --short=7 HEAD\)/);
  });

  it("file build lokal tetap tersedia dan memakai target yang sama", () => {
    expect(buildCompose).toMatch(/migrate:\s*\n\s+build:\s*\{\s*context:\s*\.,\s*target:\s*tools\s*\}/);
    expect(buildCompose).toMatch(/app:\s*\n\s+build:\s*\{\s*context:\s*\.,\s*target:\s*runner\s*\}/);
  });
});

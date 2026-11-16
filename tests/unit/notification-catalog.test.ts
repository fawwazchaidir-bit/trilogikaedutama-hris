/**
 * Katalog jenis notifikasi: jenis yang relevan per peran, bawaan per peran, jenis terkunci — dan PENJAGA STATIS agar tidak ada jenis notifikasi
 * yang dikirim tanpa terdaftar di katalog (atau terdaftar tetapi tak pernah dikirim).
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  NOTIF_CATEGORIES, NOTIF_TYPES, catalogForRole, defaultDesktop, resolveDesktop, typeAppliesTo, typeDef, type NotifRole,
} from "@/lib/notification-catalog";

const ROLES: NotifRole[] = ["EMPLOYEE", "HR_ADMIN", "SUPER_ADMIN"];
const none = new Map<string, boolean>();

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) sourceFiles(p, out); else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

describe("struktur katalog", () => {
  it("jenis unik, kategori dikenal, setiap jenis punya peran penerima, dan peran apa pun melihat daftar tak kosong", () => {
    const types = NOTIF_TYPES.map((t) => t.type);
    expect(new Set(types).size).toBe(types.length);
    const cats = new Set(NOTIF_CATEGORIES.map((c) => c.key));
    for (const t of NOTIF_TYPES) {
      expect(cats.has(t.category), t.type).toBe(true);
      expect(t.roles.length, t.type).toBeGreaterThan(0);
      expect(t.label.length, t.type).toBeGreaterThan(5);
      expect(t.description.length, t.type).toBeGreaterThan(10);
      expect(t.type).toMatch(/^[a-z]+(\.[a-z_]+)*$/);
    }
    for (const r of ROLES) expect(catalogForRole(r).flatMap((g) => g.types).length).toBeGreaterThan(20);
  });
  it("daftar dipisah menurut peran: jenis persetujuan gaji hanya untuk Direktur, hasilnya untuk Admin/HR, slip untuk semua; jenis keamanan terkunci", () => {
    const ids = (r: NotifRole) => new Set(catalogForRole(r).flatMap((g) => g.types.map((t) => t.type)));
    expect(ids("SUPER_ADMIN").has("payroll.submitted")).toBe(true);
    expect(ids("HR_ADMIN").has("payroll.submitted")).toBe(false);
    expect(ids("EMPLOYEE").has("payroll.submitted")).toBe(false);
    expect(ids("HR_ADMIN").has("payroll.approved")).toBe(true);
    expect(ids("EMPLOYEE").has("payroll.approved")).toBe(false);
    for (const r of ROLES) expect(ids(r).has("payslip.issued")).toBe(true);
    expect(ids("EMPLOYEE").has("location.flagged")).toBe(false);
    expect(ids("HR_ADMIN").has("profile.request")).toBe(true);
    expect(ids("EMPLOYEE").has("profile.request")).toBe(false);
    expect(typeDef("auth.password_changed")?.locked).toBe(true);
    expect(typeDef("employee.bank_changed")?.locked).toBe(true);
    expect(typeAppliesTo("payroll.submitted", "HR_ADMIN")).toBe(false);
    expect(typeAppliesTo("jenis.baru.lupa.didaftar", "HR_ADMIN")).toBe(true);
  });
});

describe("bawaan & hasil akhir", () => {
  it("bawaan berbeda menurut peran (ulang tahun hanya hidup bagi Admin/HR); jenis tak dikenal hidup agar tidak hilang diam-diam", () => {
    expect(defaultDesktop("employee.birthday", "HR_ADMIN")).toBe(true);
    expect(defaultDesktop("employee.birthday", "SUPER_ADMIN")).toBe(false);
    expect(defaultDesktop("leave.reviewed", "EMPLOYEE")).toBe(true);
    expect(defaultDesktop("jenis.baru.lupa.didaftar", "EMPLOYEE")).toBe(true);
  });
  it("pilihan pengguna menimpa bawaan; jenis terkunci selalu hidup walau ada pilihan mati", () => {
    expect(resolveDesktop("leave.reviewed", "EMPLOYEE", new Map([["leave.reviewed", false]]))).toBe(false);
    expect(resolveDesktop("employee.birthday", "SUPER_ADMIN", new Map([["employee.birthday", true]]))).toBe(true);
    expect(resolveDesktop("employee.birthday", "SUPER_ADMIN", none)).toBe(false);
    expect(resolveDesktop("auth.password_changed", "EMPLOYEE", new Map([["auth.password_changed", false]]))).toBe(true);
  });
});

describe("penjaga statis terhadap kode sumber", () => {
  const files = sourceFiles(join(process.cwd(), "src/server"));
  const text = files.map((f) => readFileSync(f, "utf8")).join("\n");
  it("setiap jenis yang tertulis literal pada `type:` di pemanggilan notifikasi terdaftar di katalog", () => {
    const used = new Set<string>();
    for (const m of text.matchAll(/\btype:\s*(["`])([a-z]+(?:\.[a-z_]+)+)\1/g)) used.add(m[2]!);
    for (const m of text.matchAll(/\btype:\s*when === "H" \? "([a-z.]+_[a-z]+)" : "([a-z.]+_[a-z]+)"/g)) { used.add(m[1]!); used.add(m[2]!); }
    // `type:` juga dipakai di luar notifikasi (mis. jenis surat/dokumen); hanya periksa awalan yang memang jenis notifikasi.
    const prefixes = /^(leave|overtime|location|employee|org|profile|checklist|payroll|payslip|settlement|allowance|document|letter|assignment|training|chat|auth|announcement)\./;
    const missing = [...used].filter((t) => prefixes.test(t) && !typeDef(t) && !t.startsWith("training.escalation.") && !/^training\.(participant|task\.status)/.test(t));
    expect(missing).toEqual([]);
  });
  it("setiap jenis di katalog benar-benar dikirim dari suatu tempat di kode (tidak ada jenis yatim)", () => {
    const dynamic = new Set(["training.escalation.yellow", "training.escalation.yellow_streak", "training.escalation.red", "training.escalation.red_late", "training.escalation.overdue"]);
    const orphan = NOTIF_TYPES.map((t) => t.type).filter((t) => !dynamic.has(t) && !text.includes(`"${t}"`) && !text.includes(`\`${t}\``));
    expect(orphan).toEqual([]);
  });
  it("jenis eskalasi dinamis (`training.escalation.<kind>`) cocok dengan daftar kind di kode", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/training/indicators/escalation.ts"), "utf8");
    const kinds = [...(/export type EscalationKind = ([^;]+);/.exec(src)?.[1] ?? "").matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]!);
    expect(kinds.length).toBeGreaterThan(0);
    for (const k of kinds) expect(typeDef(`training.escalation.${k.toLowerCase()}`), k).toBeDefined();
  });
});

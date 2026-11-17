/**
 * Logika murni bawaan per peran yang disetel Direktur: lapisan penentu (terkunci > pilihan pengguna > setelan Direktur > katalog), saluran email,
 * dan keselarasan bawaan email katalog ("tidak semua notifikasi dikirim ke email").
 */
import { describe, expect, it } from "vitest";
import {
  NOTIF_TYPES, appliesToChannel, catalogDefault, defaultDesktop, effectiveDefault, resolveDesktop, resolveEmail, roleDefaultKey, typeDef, type NotifRole, type RoleDefaults,
} from "@/lib/notification-catalog";

const ROLES: NotifRole[] = ["EMPLOYEE", "HR_ADMIN", "SUPER_ADMIN"];
const rd = (...e: [NotifRole, string, "DESKTOP" | "EMAIL", boolean][]): RoleDefaults => new Map(e.map(([r, t, c, v]) => [roleDefaultKey(r, t, c), v]));
const none = new Map<string, boolean>();

describe("saluran & bawaan katalog", () => {
  it("pesan obrolan hanya lewat desktop; jenis lain berlaku di kedua saluran; jenis tak dikenal berlaku", () => {
    expect(appliesToChannel("chat.message", "EMAIL")).toBe(false);
    expect(appliesToChannel("chat.mention", "EMAIL")).toBe(false);
    expect(appliesToChannel("chat.message", "DESKTOP")).toBe(true);
    expect(appliesToChannel("chat.report", "EMAIL")).toBe(true);   // laporan pesan = notifikasi biasa bagi admin
    expect(appliesToChannel("leave.reviewed", "EMAIL")).toBe(true);
    expect(appliesToChannel("jenis.baru.lupa.didaftar", "EMAIL")).toBe(true);
  });
  it("bawaan email katalog: sebagian jenis informatif mati ('tidak semua dikirim'), jenis penting hidup; bawaan desktop tidak berubah", () => {
    for (const r of ROLES) {
      const applicable = NOTIF_TYPES.filter((t) => t.roles.includes(r) && !t.noEmail);
      const on = applicable.filter((t) => catalogDefault(t.type, r, "EMAIL"));
      expect(on.length, r).toBeGreaterThan(0);
      expect(on.length, r).toBeLessThan(applicable.length);
    }
    expect(catalogDefault("training.task.comment", "EMPLOYEE", "EMAIL")).toBe(false);
    expect(catalogDefault("training.reminder.due_today", "EMPLOYEE", "EMAIL")).toBe(false);
    expect(catalogDefault("payslip.issued", "EMPLOYEE", "EMAIL")).toBe(true);
    expect(catalogDefault("leave.submitted", "HR_ADMIN", "EMAIL")).toBe(true);
    expect(catalogDefault("chat.message", "EMPLOYEE", "EMAIL")).toBe(false);
    expect(defaultDesktop("employee.birthday", "SUPER_ADMIN")).toBe(false);
    expect(catalogDefault("training.task.comment", "EMPLOYEE", "DESKTOP")).toBe(true);   // email mati tidak mematikan desktop
  });
  it("setiap jenis mendesak, terkunci, atau keputusan atas pengajuan/slip bawaan emailnya HIDUP (tidak boleh terlewat oleh penyaringan)", () => {
    for (const t of NOTIF_TYPES) {
      if (t.noEmail) continue;
      if (t.urgent || t.locked || /\.(reviewed|issued|returned|approved|submitted)$/.test(t.type)) for (const r of t.roles) expect(catalogDefault(t.type, r, "EMAIL"), `${t.type}/${r}`).toBe(true);
    }
  });
  it("emailOff dan defaultOff hanya menyebut peran yang memang menerima jenis itu", () => {
    for (const t of NOTIF_TYPES) for (const r of [...(t.emailOff ?? []), ...(t.defaultOff ?? [])]) expect(t.roles, `${t.type}/${r}`).toContain(r);
  });
});

describe("bawaan efektif (setelan Direktur menimpa katalog)", () => {
  it("setelan Direktur menimpa bawaan katalog per peran dan per saluran, tanpa memengaruhi peran/saluran lain", () => {
    const d = rd(["EMPLOYEE", "payslip.issued", "EMAIL", false], ["HR_ADMIN", "training.task.comment", "EMAIL", true]);
    expect(effectiveDefault("payslip.issued", "EMPLOYEE", "EMAIL", d)).toBe(false);
    expect(effectiveDefault("payslip.issued", "EMPLOYEE", "DESKTOP", d)).toBe(true);
    expect(effectiveDefault("payslip.issued", "HR_ADMIN", "EMAIL", d)).toBe(true);
    expect(effectiveDefault("training.task.comment", "HR_ADMIN", "EMAIL", d)).toBe(true);
    expect(effectiveDefault("training.task.comment", "EMPLOYEE", "EMAIL", d)).toBe(false);
    expect(resolveEmail("payslip.issued", "EMPLOYEE", d)).toBe(false);
    expect(resolveEmail("payslip.issued", "EMPLOYEE")).toBe(true);
  });
  it("jenis terkunci selalu hidup di kedua saluran walau ada baris setelan mati; pesan obrolan tidak pernah lewat email walau ada baris setelan hidup", () => {
    const d = rd(["EMPLOYEE", "auth.password_changed", "EMAIL", false], ["EMPLOYEE", "auth.password_changed", "DESKTOP", false], ["EMPLOYEE", "chat.message", "EMAIL", true]);
    expect(resolveEmail("auth.password_changed", "EMPLOYEE", d)).toBe(true);
    expect(resolveDesktop("auth.password_changed", "EMPLOYEE", none, d)).toBe(true);
    expect(resolveEmail("chat.message", "EMPLOYEE", d)).toBe(false);
  });
});

describe("desktop: pilihan pengguna > setelan Direktur > katalog", () => {
  it("tanpa pilihan pengguna → mengikuti setelan Direktur; pilihan pengguna menimpa setelan Direktur", () => {
    const d = rd(["EMPLOYEE", "leave.reviewed", "DESKTOP", false], ["SUPER_ADMIN", "employee.birthday", "DESKTOP", true]);
    expect(resolveDesktop("leave.reviewed", "EMPLOYEE", none, d)).toBe(false);
    expect(resolveDesktop("leave.reviewed", "EMPLOYEE", new Map([["leave.reviewed", true]]), d)).toBe(true);
    expect(resolveDesktop("leave.reviewed", "HR_ADMIN", none, d)).toBe(true);          // peran lain tidak ikut
    expect(resolveDesktop("employee.birthday", "SUPER_ADMIN", none, d)).toBe(true);    // Direktur menghidupkan bawaan yang mati di katalog
    expect(resolveDesktop("employee.birthday", "SUPER_ADMIN", new Map([["employee.birthday", false]]), d)).toBe(false);
    expect(typeDef("leave.reviewed")).toBeDefined();
  });
});

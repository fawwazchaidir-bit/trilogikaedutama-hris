import { describe, expect, it } from "vitest";
import { PROFILE_FIELDS, diffProfile, isBankField, normalizeValue, type ProfileValues } from "@/lib/profile-request";

const cur: ProfileValues = {
  phone: "0812-0000-1001", address: "Jl. Mawar 1", emergencyContactName: null, emergencyContactRelation: null, emergencyContactPhone: null,
  birthPlace: null, birthDate: null, bankName: "Bank Contoh", bankAccountHolder: "Ayu Lestari",
};

describe("diffProfile", () => {
  it("hanya kolom yang berbeda yang masuk; nilai lama dicatat", () => {
    const d = diffProfile(cur, { phone: "0813-1111-2222", address: "Jl. Mawar 1", birthPlace: "Sleman" });
    expect(d.changes).toEqual({ phone: "0813-1111-2222", birthPlace: "Sleman" });
    expect(d.before).toEqual({ phone: "0812-0000-1001", birthPlace: null });
  });
  it("kolom yang tidak dikirim dianggap tidak diubah (bukan dikosongkan)", () => {
    expect(diffProfile(cur, { phone: undefined }).changes).toEqual({});
    expect(diffProfile(cur, {}).changes).toEqual({});
  });
  it("kosong/spasi saja = null; '' vs null bukan perubahan; menghapus nilai yang ada adalah perubahan", () => {
    expect(diffProfile(cur, { emergencyContactName: "   " }).changes).toEqual({});
    expect(diffProfile(cur, { address: "  " }).changes).toEqual({ address: null });
  });
  it("spasi di tepi diabaikan saat membandingkan", () => {
    expect(diffProfile(cur, { phone: "  0812-0000-1001 " }).changes).toEqual({});
  });
  it("kolom di luar daftar tidak pernah ikut (mis. gaji, jabatan)", () => {
    const d = diffProfile(cur, { position: "Direktur", salary: 99, phone: "0899" } as never);
    expect(Object.keys(d.changes)).toEqual(["phone"]);
    expect((PROFILE_FIELDS as readonly string[]).includes("position")).toBe(false);
  });
  it("normalizeValue", () => { expect(normalizeValue(null)).toBeNull(); expect(normalizeValue(" a ")).toBe("a"); expect(normalizeValue(12)).toBe("12"); });
  it("kolom rekening dikenali", () => {
    expect(["bankName", "bankAccountHolder", "bankAccountNo"].every(isBankField)).toBe(true);
    expect(isBankField("phone")).toBe(false);
  });
});

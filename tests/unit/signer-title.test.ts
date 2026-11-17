import { describe, expect, it } from "vitest";
import { signerDisplayTitle, titleHasDivision } from "@/lib/documents/signer-title";

const f = (over: Partial<Parameters<typeof signerDisplayTitle>[0]> = {}) => ({ role: "EMPLOYEE", jobLevel: "MANAGER", title: "Manajer", divisionName: "Marketing & Relations", ...over });

describe("jabatan penandatangan yang ditampilkan", () => {
  it("Manajer dengan jabatan umum mendapat divisinya (Marketing & Relations / Operations & Finance)", () => {
    expect(signerDisplayTitle(f())).toBe("Manajer Marketing & Relations");
    expect(signerDisplayTitle(f({ divisionName: "Operations & Finance" }))).toBe("Manajer Operations & Finance");
    expect(signerDisplayTitle(f({ title: "manager" }))).toBe("manager Marketing & Relations");
    expect(signerDisplayTitle(f({ title: "  Manajer  " }))).toBe("Manajer Marketing & Relations");
  });
  it("Supervisor berjabatan umum juga; jabatan kosong memakai tingkatnya", () => {
    expect(signerDisplayTitle(f({ jobLevel: "SUPERVISOR", title: "Supervisor", divisionName: "Akademik" }))).toBe("Supervisor Akademik");
    expect(signerDisplayTitle(f({ title: null }))).toBe("Manajer Marketing & Relations");
    expect(signerDisplayTitle(f({ jobLevel: "SUPERVISOR", title: null, divisionName: null }))).toBe("Supervisor");
  });
  it("jabatan yang sudah spesifik tidak diubah; tanpa divisi tetap apa adanya", () => {
    expect(signerDisplayTitle(f({ title: "Manajer Pemasaran & Relations" }))).toBe("Manajer Pemasaran & Relations");
    expect(signerDisplayTitle(f({ title: "Kepala Operasional" }))).toBe("Kepala Operasional");
    expect(signerDisplayTitle(f({ divisionName: null }))).toBe("Manajer");
    expect(signerDisplayTitle(f({ divisionName: "  " }))).toBe("Manajer");
  });
  it("Direktur, HR, dan staf tidak diubah", () => {
    expect(signerDisplayTitle(f({ role: "SUPER_ADMIN", jobLevel: null, title: "Pimpinan", divisionName: "Marketing & Relations" }))).toBe("Pimpinan");
    expect(signerDisplayTitle(f({ role: "SUPER_ADMIN", jobLevel: null, title: null }))).toBeNull();
    expect(signerDisplayTitle(f({ role: "SUPER_ADMIN", jobLevel: "MANAGER", title: "Manajer" }))).toBe("Manajer");   // Direktur yang tercatat bertingkat Manajer tetap apa adanya
    expect(signerDisplayTitle(f({ role: "HR_ADMIN", jobLevel: null, title: "Admin HR", divisionName: "Keuangan & Admin" }))).toBe("Admin HR");
    expect(signerDisplayTitle(f({ jobLevel: "STAFF", title: "Staf Pemasaran" }))).toBe("Staf Pemasaran");
    expect(signerDisplayTitle(f({ jobLevel: null, title: null }))).toBeNull();
  });
  it("titleHasDivision tidak peka huruf besar-kecil dan tahan nilai kosong", () => {
    expect(titleHasDivision("Manajer Marketing & Relations", "marketing & relations")).toBe(true);
    expect(titleHasDivision("Manajer", "Marketing & Relations")).toBe(false);
    expect(titleHasDivision(null, "X")).toBe(false);
    expect(titleHasDivision("Manajer", null)).toBe(false);
  });
});

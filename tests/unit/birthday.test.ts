import { describe, expect, it } from "vitest";
import { BIRTHDAY_LEAD_DAYS, birthdayDueIn, birthdayInYear, isLeapYear, nextBirthday } from "@/lib/birthday";

describe("ulang tahun: tanggal pada tahun tertentu", () => {
  it("tahun kabisat", () => {
    expect([2024, 2000, 2028].every(isLeapYear)).toBe(true);
    expect([2026, 2100, 2025].some(isLeapYear)).toBe(false);   // 2100 bukan kabisat (kelipatan 100)
  });
  it("lahir 29 Feb dirayakan 28 Feb pada tahun bukan kabisat, 29 Feb pada tahun kabisat", () => {
    expect(birthdayInYear("1996-02-29", 2027)).toBe("2027-02-28");
    expect(birthdayInYear("1996-02-29", 2028)).toBe("2028-02-29");
    expect(birthdayInYear("1996-02-29", 2100)).toBe("2100-02-28");
  });
  it("tanggal lain tidak berubah", () => {
    expect(birthdayInYear("1990-11-22", 2026)).toBe("2026-11-22");
  });
});

describe("pengingat H-7", () => {
  it("tepat 7 hari lagi → ya, beserta umur yang akan dicapai", () => {
    expect(BIRTHDAY_LEAD_DAYS).toBe(7);
    expect(birthdayDueIn("1990-11-22", "2026-11-15")).toEqual({ date: "2026-11-22", turning: 36 });
  });
  it("6 atau 8 hari lagi, atau sudah lewat → tidak", () => {
    expect(birthdayDueIn("1990-11-22", "2026-11-16")).toBeNull();
    expect(birthdayDueIn("1990-11-22", "2026-11-14")).toBeNull();
    expect(birthdayDueIn("1990-11-22", "2026-11-22")).toBeNull();
  });
  it("pergantian tahun: 28 Des → ulang tahun 4 Jan TAHUN BERIKUTNYA (umur dihitung pada tahun itu)", () => {
    expect(birthdayDueIn("1990-01-04", "2026-12-28")).toEqual({ date: "2027-01-04", turning: 37 });
  });
  it("lahir 29 Feb: pengingat jatuh 21 Feb pada tahun bukan kabisat dan 22 Feb pada tahun kabisat", () => {
    expect(birthdayDueIn("1996-02-29", "2027-02-21")).toEqual({ date: "2027-02-28", turning: 31 });
    expect(birthdayDueIn("1996-02-29", "2027-02-22")).toBeNull();
    expect(birthdayDueIn("1996-02-29", "2028-02-22")).toEqual({ date: "2028-02-29", turning: 32 });
  });
  it("tahun lahir = tahun ini (umur 0) tidak dianggap ulang tahun", () => {
    expect(birthdayDueIn("2026-11-22", "2026-11-15")).toBeNull();
  });
  it("jendela lain dapat dipakai (mis. 1 hari)", () => {
    expect(birthdayDueIn("1990-11-22", "2026-11-21", 1)?.date).toBe("2026-11-22");
  });
});

describe("ulang tahun berikutnya (tampilan)", () => {
  it("hari ini = ulang tahun → 0 hari", () => { expect(nextBirthday("1990-11-15", "2026-11-15")).toMatchObject({ date: "2026-11-15", inDays: 0, turning: 36 }); });
  it("sudah lewat tahun ini → tahun depan", () => { expect(nextBirthday("1990-01-04", "2026-11-15")).toMatchObject({ date: "2027-01-04", turning: 37 }); });
  it("belum lewat → tahun ini", () => { expect(nextBirthday("1990-12-25", "2026-11-15")).toMatchObject({ date: "2026-12-25", inDays: 40 }); });
});

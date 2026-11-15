/**
 * Aturan ulang tahun (murni, tanpa database — mudah diuji).
 *
 * Pengingat ke HR dan Direktur dikirim H-7 sebelum ulang tahun karyawan. Dua hal yang sering salah ditangani di sini:
 *  - Pergantian tahun: pada 28 Des, "7 hari lagi" jatuh pada 4 Jan TAHUN BERIKUTNYA — ulang tahun dihitung pada tahun tanggal yang dituju, bukan tahun hari ini.
 *  - Lahir 29 Februari: pada tahun bukan kabisat dirayakan 28 Februari (bukan dilewati dan bukan 1 Maret).
 */
import { addDays } from "./time";

/** Berapa hari sebelum ulang tahun pengingat dikirim. */
export const BIRTHDAY_LEAD_DAYS = 7;

export const isLeapYear = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Tanggal ulang tahun pada `year` (YYYY-MM-DD). Lahir 29 Feb pada tahun bukan kabisat → 28 Feb. */
export function birthdayInYear(birthDate: string, year: number): string {
  const month = birthDate.slice(5, 7);
  let day = birthDate.slice(8, 10);
  if (month === "02" && day === "29" && !isLeapYear(year)) day = "28";
  return `${String(year).padStart(4, "0")}-${month}-${day}`;
}

/** Apakah ulang tahun jatuh tepat `days` hari lagi dari `today`? Mengembalikan tanggal yang dituju + umur yang akan dicapai, atau null. */
export function birthdayDueIn(birthDate: string, today: string, days = BIRTHDAY_LEAD_DAYS): { date: string; turning: number } | null {
  const target = addDays(today, days);
  const year = Number(target.slice(0, 4));
  if (birthdayInYear(birthDate, year) !== target) return null;
  const turning = year - Number(birthDate.slice(0, 4));
  return turning > 0 ? { date: target, turning } : null;
}

/** Ulang tahun berikutnya (hari ini termasuk) beserta sisa hari — untuk tampilan. */
export function nextBirthday(birthDate: string, today: string): { date: string; inDays: number; turning: number } {
  const y = Number(today.slice(0, 4));
  let date = birthdayInYear(birthDate, y);
  if (date < today) date = birthdayInYear(birthDate, y + 1);
  const ms = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return { date, inDays: Math.round(ms / 86_400_000), turning: Number(date.slice(0, 4)) - Number(birthDate.slice(0, 4)) };
}

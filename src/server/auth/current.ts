import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { can, type Permission } from "@/lib/permissions";
import { Errors } from "../errors";
import { requestMeta } from "../request-context";
import { SESSION_COOKIE_NAME, validateSession, type SessionUser } from "./session";

async function loadCurrentUser(touch: boolean): Promise<SessionUser | null> {
  const store = await cookies();
  const user = await validateSession(store.get(SESSION_COOKIE_NAME())?.value, { touch });
  if (!user) return null;
  const meta = requestMeta(await headers());
  return { ...user, ...meta };
}

/** Pengguna login saat ini (di-cache per request). Null bila tidak login. Menggeser jendela idle sesi (tindakan pengguna). */
export const getCurrentUser = cache(() => loadCurrentUser(true));
/** Seperti `getCurrentUser` tetapi PASIF: tidak menggeser jendela idle (untuk permintaan latar belakang). */
export const getCurrentUserPassive = cache(() => loadCurrentUser(false));

/** Untuk halaman server: arahkan ke /login bila belum masuk. */
export async function requirePageUser(opts: { allowSetup?: boolean } = {}): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  // 2FA wajib tetapi belum aktif: semua halaman mengarahkan ke pengaturan 2FA (kecuali halaman itu sendiri & layout).
  if (user.mustSetupTwoFactor && !opts.allowSetup) redirect("/akun");
  return user;
}

/** Untuk route handler: lempar 401 bila belum masuk. */
export async function requireApiUser(opts: { allowMustChange?: boolean; /** Tidak menggeser jendela idle sesi (permintaan latar belakang). */ passive?: boolean } = {}): Promise<SessionUser> {
  const user = await (opts.passive ? getCurrentUserPassive() : getCurrentUser());
  if (!user) throw Errors.unauthenticated();
  if (user.mustChangePassword && !opts.allowMustChange) {
    throw Errors.forbidden("Anda harus mengganti password terlebih dahulu.");
  }
  if (user.mustSetupTwoFactor && !opts.allowMustChange) {
    throw Errors.forbidden("Kebijakan perusahaan mewajibkan autentikasi dua langkah (2FA). Aktifkan dulu di menu Keamanan & Notifikasi.");
  }
  return user;
}

/**
 * Untuk halaman server: pengguna harus memiliki izin tertentu, jika tidak → 404 (bukan 403/500).
 * Halaman yang dilarang tidak membocorkan keberadaannya. Service tetap memeriksa izin sendiri (lapis kedua).
 */
export async function requirePagePermission(permission: Permission | Permission[]): Promise<SessionUser> {
  const user = await requirePageUser();
  const needed = Array.isArray(permission) ? permission : [permission];
  if (!needed.some((p) => can(user.role, p))) notFound();
  return user;
}

/** Halaman layanan mandiri: akun harus tertaut ke data karyawan, jika tidak → 404. */
export async function requirePageSelf(): Promise<SessionUser & { employeeId: string }> {
  const user = await requirePageUser();
  if (!user.employeeId) notFound();
  return user as SessionUser & { employeeId: string };
}

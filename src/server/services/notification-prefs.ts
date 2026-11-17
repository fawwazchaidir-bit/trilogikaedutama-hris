import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma, transaction } from "../db";
import { Errors } from "../errors";
import { parseInput } from "../validate";
import type { Actor } from "../actor";
import { writeAudit } from "../audit";
import {
  NOTIF_CATEGORIES, NOTIF_ROLE_LABEL, appliesToChannel, catalogForRole, effectiveDefault, resolveDesktop, resolveEmail, typeDef, typesOfCategory, typeAppliesTo, isNotifRole,
  type NotifRole, type RoleDefaults,
} from "@/lib/notification-catalog";
import { loadRoleDefaults } from "./notification-defaults";
import { desktopPrefsResetSchema, desktopPrefsUpdateSchema } from "@/lib/validation/notification-prefs";

type Db = Prisma.TransactionClient | typeof prisma;

export interface DesktopPrefItem {
  type: string; label: string; description: string; note: string | null;
  /** Hidup untuk akun ini (sudah memperhitungkan bawaan peran dan pilihan sendiri). */
  enabled: boolean;
  /** Bawaan peran ini (bawaan sistem, atau setelan Direktur bila ada). */
  defaultEnabled: boolean;
  /** true = mengikuti bawaan peran (belum diubah pengguna, atau pilihannya sama dengan bawaan). */
  isDefault: boolean;
  /** Apakah jenis ini juga dikirim ke email Anda menurut kebijakan lembaga (null = tidak berlaku, mis. obrolan). Hanya informasi. */
  email: boolean | null;
  urgent: boolean;
  locked: boolean;
}
export interface DesktopPrefGroup { key: string; label: string; description: string; items: DesktopPrefItem[]; enabled: number; total: number }
export interface DesktopPrefsDto { role: NotifRole; roleLabel: string; groups: DesktopPrefGroup[]; enabled: number; total: number; customized: number }

const roleOf = (actor: Actor): NotifRole => {
  if (!isNotifRole(actor.role)) throw Errors.forbidden();
  return actor.role;
};

async function overridesOf(db: Db, userId: string): Promise<Map<string, boolean>> {
  const rows = await db.notificationPreference.findMany({ where: { userId }, select: { type: true, desktop: true } });
  return new Map(rows.map((r) => [r.type, r.desktop]));
}

/** Pilihan jenis notifikasi desktop untuk akun ini: HANYA jenis yang relevan bagi perannya, dikelompokkan per kategori. */
export async function getDesktopPrefs(actor: Actor): Promise<DesktopPrefsDto> {
  const role = roleOf(actor);
  const [overrides, rd] = await Promise.all([overridesOf(prisma, actor.userId), loadRoleDefaults(prisma, [role])]);
  const groups: DesktopPrefGroup[] = catalogForRole(role).map(({ category, types }) => {
    const items: DesktopPrefItem[] = types.map((t) => ({
      type: t.type, label: t.label, description: t.description, note: t.note ?? null,
      enabled: resolveDesktop(t.type, role, overrides, rd), defaultEnabled: effectiveDefault(t.type, role, "DESKTOP", rd),
      isDefault: t.locked === true || !overrides.has(t.type) || overrides.get(t.type) === effectiveDefault(t.type, role, "DESKTOP", rd),
      email: appliesToChannel(t.type, "EMAIL") ? resolveEmail(t.type, role, rd) : null,
      urgent: t.urgent === true, locked: t.locked === true,
    }));
    return { key: category.key, label: category.label, description: category.description, items, enabled: items.filter((i) => i.enabled).length, total: items.length };
  });
  const all = groups.flatMap((g) => g.items);
  return { role, roleLabel: NOTIF_ROLE_LABEL[role], groups, enabled: all.filter((i) => i.enabled).length, total: all.length, customized: all.filter((i) => !i.isDefault).length };
}

/**
 * Ubah pilihan beberapa jenis sekaligus. Jenis harus dikenal DAN relevan bagi peran akun (selain itu 422); jenis terkunci (keamanan) tidak dapat dimatikan.
 * Hanya selisih dari bawaan peran yang disimpan: memilih nilai yang sama dengan bawaan efektif (bawaan sistem atau setelan Direktur) menghapus baris pilihan,
 * sehingga perubahan bawaan di masa depan ikut berlaku bagi yang belum menyimpang.
 */
export async function updateDesktopPrefs(actor: Actor, raw: unknown): Promise<DesktopPrefsDto> {
  const role = roleOf(actor);
  const { changes } = parseInput(desktopPrefsUpdateSchema, raw);
  const seen = new Set<string>();
  for (const c of changes) {
    const def = typeDef(c.type);
    if (!def || !typeAppliesTo(c.type, role)) throw Errors.validation(`Jenis notifikasi tidak dikenal untuk peran Anda: ${c.type.slice(0, 60)}`, { type: "Tidak dikenal" });
    if (def.locked && !c.enabled) throw Errors.validation(`"${def.label}" adalah notifikasi keamanan dan tidak dapat dimatikan.`, { type: "Tidak dapat dimatikan" });
    if (seen.has(c.type)) throw Errors.validation(`Jenis ${c.type} muncul dua kali.`, { type: "Duplikat" });
    seen.add(c.type);
  }
  await transaction(async (tx) => {
    let on = 0, off = 0;
    const rd = await loadRoleDefaults(tx, [role], changes.map((c) => c.type));
    for (const c of changes) {
      if (c.enabled === effectiveDefault(c.type, role, "DESKTOP", rd)) await tx.notificationPreference.deleteMany({ where: { userId: actor.userId, type: c.type } });
      else await tx.notificationPreference.upsert({ where: { userId_type: { userId: actor.userId, type: c.type } }, create: { userId: actor.userId, type: c.type, desktop: c.enabled }, update: { desktop: c.enabled } });
      if (c.enabled) on++; else off++;
    }
    await writeAudit(tx, actor, {
      action: "account.notify_prefs.update", entityType: "User", entityId: actor.userId,
      summary: `Pilihan notifikasi desktop diubah: ${on} dihidupkan, ${off} dimatikan`, after: { changes: changes.map((c) => ({ type: c.type, enabled: c.enabled })) },
    });
  });
  return getDesktopPrefs(actor);
}

/** Kembalikan ke bawaan peran: semua jenis, atau hanya satu kategori. */
export async function resetDesktopPrefs(actor: Actor, raw: unknown): Promise<DesktopPrefsDto> {
  const role = roleOf(actor);
  const { category } = parseInput(desktopPrefsResetSchema, raw ?? {});
  if (category && !NOTIF_CATEGORIES.some((c) => c.key === category)) throw Errors.validation("Kategori tidak dikenal.", { category: "Tidak dikenal" });
  const types = category ? typesOfCategory(category).filter((t) => t.roles.includes(role)).map((t) => t.type) : null;
  const r = await prisma.notificationPreference.deleteMany({ where: { userId: actor.userId, ...(types ? { type: { in: types } } : {}) } });
  if (r.count) await writeAudit(prisma, actor, { action: "account.notify_prefs.reset", entityType: "User", entityId: actor.userId, summary: `Pilihan notifikasi desktop dikembalikan ke bawaan peran${category ? ` (kategori ${category})` : ""}: ${r.count} pilihan` });
  return getDesktopPrefs(actor);
}

/**
 * Untuk antrean pengiriman: apakah notifikasi desktop jenis `type` boleh dikirim ke tiap pengguna (pilihan pengguna → bawaan peran yang disetel Direktur →
 * bawaan katalog). Dua kueri kecil untuk banyak (pengguna, jenis). Mengembalikan fungsi penentu agar pemanggil tidak perlu tahu bentuk penyimpanan.
 */
export async function desktopGate(db: Db, users: readonly { id: string; role: string }[], types: readonly string[]): Promise<(userId: string, type: string) => boolean> {
  const roleById = new Map(users.map((u) => [u.id, u.role]));
  const known = [...new Set(users.map((u) => u.role))].filter(isNotifRole);
  const [rows, rd] = users.length && types.length
    ? await Promise.all([
      db.notificationPreference.findMany({ where: { userId: { in: [...roleById.keys()] }, type: { in: [...new Set(types)] } }, select: { userId: true, type: true, desktop: true } }),
      loadRoleDefaults(db, known, types),
    ])
    : [[], new Map() as RoleDefaults];
  const byUser = new Map<string, Map<string, boolean>>();
  for (const r of rows) { const m = byUser.get(r.userId) ?? new Map<string, boolean>(); m.set(r.type, r.desktop); byUser.set(r.userId, m); }
  const none = new Map<string, boolean>();
  return (userId, type) => {
    const role = roleById.get(userId);
    if (!isNotifRole(role)) return true;   // peran tak dikenal: jangan menahan notifikasi
    return resolveDesktop(type, role, byUser.get(userId) ?? none, rd);
  };
}

/**
 * Untuk antrean pengiriman: apakah jenis `type` boleh dikirim lewat EMAIL ke tiap pengguna menurut kebijakan lembaga (bawaan peran yang disetel Direktur →
 * bawaan katalog; jenis keamanan selalu; pesan obrolan tidak pernah). Sakelar email pribadi pengguna (`notifyEmail`) diperiksa terpisah oleh pemanggil.
 */
export async function emailGate(db: Db, users: readonly { id: string; role: string }[], types: readonly string[]): Promise<(userId: string, type: string) => boolean> {
  const roleById = new Map(users.map((u) => [u.id, u.role]));
  const known = [...new Set(users.map((u) => u.role))].filter(isNotifRole);
  const rd = users.length && types.length ? await loadRoleDefaults(db, known, types) : (new Map() as RoleDefaults);
  return (userId, type) => {
    const role = roleById.get(userId);
    if (!isNotifRole(role)) return true;   // peran tak dikenal: jangan menahan notifikasi
    return resolveEmail(type, role, rd);
  };
}

import "server-only";
import type { Prisma, Role } from "@prisma/client";
import { prisma, transaction } from "../db";
import { Errors } from "../errors";
import { parseInput } from "../validate";
import { assertCan, type Actor } from "../actor";
import { writeAudit } from "../audit";
import { emailAvailable, pushAvailable } from "../notify/transports";
import {
  NOTIF_ROLE_LABEL, appliesToChannel, catalogDefault, catalogForRole, effectiveDefault, roleDefaultKey, typeDef, typeAppliesTo,
  type NotifChannel, type NotifRole, type RoleDefaults,
} from "@/lib/notification-catalog";
import { roleDefaultsResetSchema, roleDefaultsUpdateSchema } from "@/lib/validation/notification-prefs";

type Db = Prisma.TransactionClient | typeof prisma;

const ROLES: readonly NotifRole[] = ["SUPER_ADMIN", "HR_ADMIN", "EMPLOYEE"];

/**
 * Bawaan peran yang disetel Direktur (hanya selisih dari bawaan katalog). Satu kueri kecil (maksimal ratusan baris); dipakai gerbang antrean pengiriman,
 * layar pengaturan pengguna, dan layar Direktur. Filter opsional agar kueri antrean tetap sempit.
 */
export async function loadRoleDefaults(db: Db, roles?: readonly string[], types?: readonly string[]): Promise<RoleDefaults> {
  const rows = await db.notificationRoleDefault.findMany({
    where: { ...(roles ? { role: { in: [...new Set(roles)] as Role[] } } : {}), ...(types ? { type: { in: [...new Set(types)] } } : {}) },
    select: { role: true, type: true, channel: true, enabled: true },
  });
  return new Map(rows.map((r) => [roleDefaultKey(r.role as NotifRole, r.type, r.channel as NotifChannel), r.enabled]));
}

export interface RoleDefaultCell {
  /** Hidup menurut bawaan peran saat ini (setelan Direktur atau katalog; jenis terkunci selalu hidup). */
  enabled: boolean;
  /** Bawaan katalog (patokan "kembalikan bawaan"). */
  catalogDefault: boolean;
  /** true = Direktur telah mengubahnya dari bawaan katalog. */
  isCustom: boolean;
  /** false = saluran ini tidak berlaku untuk jenis ini (mis. pesan obrolan tidak lewat email). */
  applicable: boolean;
  /** Terkunci hidup (keamanan): tidak dapat dimatikan. */
  locked: boolean;
}
export interface RoleDefaultItem {
  type: string; label: string; description: string; note: string | null; urgent: boolean; locked: boolean;
  desktop: RoleDefaultCell; email: RoleDefaultCell;
}
export interface RoleDefaultGroup { key: string; label: string; description: string; items: RoleDefaultItem[] }
export interface RoleDefaultsRoleDto {
  role: NotifRole; roleLabel: string; groups: RoleDefaultGroup[];
  /** Jumlah akun aktif berperan ini (yang terkena setelan). */
  accountCount: number;
  total: number; desktopOn: number; emailOn: number; emailApplicable: number; customized: number;
}
export interface RoleDefaultsDto { roles: RoleDefaultsRoleDto[]; emailAvailable: boolean; pushAvailable: boolean }

function cell(type: string, role: NotifRole, channel: NotifChannel, rd: RoleDefaults): RoleDefaultCell {
  const def = typeDef(type)!;
  const applicable = appliesToChannel(type, channel);
  const cat = applicable && catalogDefault(type, role, channel);
  const enabled = effectiveDefault(type, role, channel, rd);
  return { enabled, catalogDefault: cat, isCustom: applicable && !def.locked && rd.has(roleDefaultKey(role, type, channel)) && enabled !== cat, applicable, locked: def.locked === true && applicable };
}

/** Matriks bawaan semua peran × jenis × saluran untuk layar Direktur (hanya jenis yang relevan bagi tiap peran). */
export async function getRoleDefaults(actor: Actor): Promise<RoleDefaultsDto> {
  assertCan(actor, "settings:manage");
  const [rd, counts] = await Promise.all([loadRoleDefaults(prisma), prisma.user.groupBy({ by: ["role"], where: { isActive: true }, _count: { _all: true } })]);
  const countOf = new Map(counts.map((c) => [c.role as string, c._count._all]));
  const roles: RoleDefaultsRoleDto[] = ROLES.map((role) => {
    const groups: RoleDefaultGroup[] = catalogForRole(role).map(({ category, types }) => ({
      key: category.key, label: category.label, description: category.description,
      items: types.map((t) => ({
        type: t.type, label: t.label, description: t.description, note: t.note ?? null, urgent: t.urgent === true, locked: t.locked === true,
        desktop: cell(t.type, role, "DESKTOP", rd), email: cell(t.type, role, "EMAIL", rd),
      })),
    }));
    const items = groups.flatMap((g) => g.items);
    return {
      role, roleLabel: NOTIF_ROLE_LABEL[role], groups, accountCount: countOf.get(role) ?? 0, total: items.length,
      desktopOn: items.filter((i) => i.desktop.enabled).length,
      emailOn: items.filter((i) => i.email.applicable && i.email.enabled).length,
      emailApplicable: items.filter((i) => i.email.applicable).length,
      customized: items.reduce((n, i) => n + (i.desktop.isCustom ? 1 : 0) + (i.email.isCustom ? 1 : 0), 0),
    };
  });
  return { roles, emailAvailable: emailAvailable(), pushAvailable: pushAvailable() };
}

/**
 * Ubah bawaan beberapa (peran, jenis, saluran) sekaligus — HANYA Direktur (`settings:manage`). Jenis harus dikenal, relevan bagi peran itu, dan saluran harus
 * berlaku (obrolan tidak lewat email); jenis terkunci (keamanan) tidak dapat dimatikan. Hanya selisih dari bawaan katalog yang disimpan (nilai sama dengan
 * katalog menghapus barisnya). Satu catatan audit memuat seluruh perubahan.
 */
export async function updateRoleDefaults(actor: Actor, raw: unknown): Promise<RoleDefaultsDto> {
  assertCan(actor, "settings:manage");
  const { changes } = parseInput(roleDefaultsUpdateSchema, raw);
  const seen = new Set<string>();
  for (const c of changes) {
    const def = typeDef(c.type);
    if (!def || !typeAppliesTo(c.type, c.role)) throw Errors.validation(`Jenis notifikasi tidak dikenal untuk peran ${NOTIF_ROLE_LABEL[c.role]}: ${c.type.slice(0, 60)}`, { type: "Tidak dikenal" });
    if (!appliesToChannel(c.type, c.channel)) throw Errors.validation(`"${def.label}" tidak dikirim lewat email.`, { channel: "Tidak berlaku" });
    if (def.locked && !c.enabled) throw Errors.validation(`"${def.label}" adalah notifikasi keamanan dan tidak dapat dimatikan.`, { type: "Tidak dapat dimatikan" });
    const key = roleDefaultKey(c.role, c.type, c.channel);
    if (seen.has(key)) throw Errors.validation(`Perubahan ${c.type} (${c.channel}) untuk ${NOTIF_ROLE_LABEL[c.role]} muncul dua kali.`, { type: "Duplikat" });
    seen.add(key);
  }
  await transaction(async (tx) => {
    const before = await loadRoleDefaults(tx, changes.map((c) => c.role), changes.map((c) => c.type));
    const log: { role: NotifRole; type: string; channel: NotifChannel; from: boolean; to: boolean }[] = [];
    for (const c of changes) {
      const from = effectiveDefault(c.type, c.role, c.channel, before);
      if (c.enabled === catalogDefault(c.type, c.role, c.channel)) await tx.notificationRoleDefault.deleteMany({ where: { role: c.role, type: c.type, channel: c.channel } });
      else await tx.notificationRoleDefault.upsert({
        where: { role_type_channel: { role: c.role, type: c.type, channel: c.channel } },
        create: { role: c.role, type: c.type, channel: c.channel, enabled: c.enabled, updatedById: actor.userId },
        update: { enabled: c.enabled, updatedById: actor.userId },
      });
      if (from !== c.enabled) log.push({ role: c.role, type: c.type, channel: c.channel, from, to: c.enabled });
    }
    if (log.length) {
      await writeAudit(tx, actor, {
        action: "settings.notification_defaults_update", entityType: "CompanySettings", entityId: "1",
        summary: `Bawaan notifikasi per peran diubah: ${log.filter((l) => l.to).length} dihidupkan, ${log.filter((l) => !l.to).length} dimatikan (${[...new Set(log.map((l) => NOTIF_ROLE_LABEL[l.role]))].join(", ")})`,
        after: { changes: log },
      });
    }
  });
  return getRoleDefaults(actor);
}

/** Kembalikan ke bawaan katalog: semua, atau hanya peran dan/atau saluran tertentu. */
export async function resetRoleDefaults(actor: Actor, raw: unknown): Promise<RoleDefaultsDto> {
  assertCan(actor, "settings:manage");
  const { role, channel } = parseInput(roleDefaultsResetSchema, raw ?? {});
  const r = await prisma.notificationRoleDefault.deleteMany({ where: { ...(role ? { role } : {}), ...(channel ? { channel } : {}) } });
  if (r.count) await writeAudit(prisma, actor, {
    action: "settings.notification_defaults_reset", entityType: "CompanySettings", entityId: "1",
    summary: `Bawaan notifikasi dikembalikan ke bawaan sistem: ${r.count} setelan${role ? ` (${NOTIF_ROLE_LABEL[role]})` : ""}${channel ? ` (${channel === "EMAIL" ? "email" : "desktop"})` : ""}`,
  });
  return getRoleDefaults(actor);
}

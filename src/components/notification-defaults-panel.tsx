"use client";
import { useEffect, useMemo, useState } from "react";
import { Lock, Mail, Monitor, RotateCcw, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, Notice } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { roleDefaultKey, type NotifChannel, type NotifRole } from "@/lib/notification-catalog";
import type { RoleDefaultCell, RoleDefaultItem, RoleDefaultsDto, RoleDefaultsRoleDto } from "@/server/services/notification-defaults";

const CHANNELS: { key: NotifChannel; label: string; icon: typeof Monitor }[] = [{ key: "DESKTOP", label: "Desktop", icon: Monitor }, { key: "EMAIL", label: "Email", icon: Mail }];

/**
 * Layar Direktur: bawaan notifikasi PER PERAN dan PER SALURAN (desktop + email). Perubahan ditampung sebagai draf lalu disimpan sekaligus (kebijakan lembaga,
 * berdampak ke banyak akun, satu catatan audit). Desktop: pengguna tetap dapat menyimpang lewat kartu di halaman Akun; email: kebijakan lembaga, pengguna
 * hanya punya sakelar email keseluruhan.
 */
export function NotificationDefaultsPanel({ initial }: { initial: RoleDefaultsDto }) {
  const toast = useToast();
  const [data, setData] = useState(initial);
  const [roleKey, setRoleKey] = useState<NotifRole>(initial.roles.find((r) => r.role === "EMPLOYEE")?.role ?? initial.roles[0]!.role);
  const [draft, setDraft] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const role = data.roles.find((r) => r.role === roleKey)!;
  const cellOf = (r: NotifRole, item: RoleDefaultItem, ch: NotifChannel): RoleDefaultCell => (ch === "DESKTOP" ? item.desktop : item.email);
  const value = (r: NotifRole, item: RoleDefaultItem, ch: NotifChannel): boolean => draft.get(roleDefaultKey(r, item.type, ch)) ?? cellOf(r, item, ch).enabled;

  /** Draf hanya menyimpan sel yang BERBEDA dari keadaan tersimpan; mengembalikan sel ke nilai semula menghapusnya dari draf. */
  const setCells = (r: NotifRole, cells: { item: RoleDefaultItem; ch: NotifChannel }[], v: boolean) => {
    const next = new Map(draft);
    for (const { item, ch } of cells) {
      const c = cellOf(r, item, ch);
      if (!c.applicable || c.locked) continue;
      const key = roleDefaultKey(r, item.type, ch);
      if (c.enabled === v) next.delete(key); else next.set(key, v);
    }
    setDraft(next);
  };

  const dirty = draft.size;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = async () => {
    const changes = [...draft].map(([key, enabled]) => { const [r, type, channel] = key.split(":") as [NotifRole, string, NotifChannel]; return { role: r, type, channel, enabled }; });
    setBusy(true); setError(null);
    try { setData(await api<RoleDefaultsDto>("/api/settings/notifications", { method: "PUT", body: { changes } })); setDraft(new Map()); toast.success(`${changes.length} perubahan disimpan.`); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const reset = async (scope: { role?: NotifRole; channel?: NotifChannel }, label: string) => {
    if (!window.confirm(`Kembalikan ${label} ke bawaan sistem? Perubahan yang Anda simpan sebelumnya untuk cakupan ini dihapus.${dirty ? " Draf yang belum disimpan juga dibuang." : ""}`)) return;
    setBusy(true); setError(null);
    try { setData(await api<RoleDefaultsDto>("/api/settings/notifications", { method: "DELETE", body: scope })); setDraft(new Map()); toast.success("Dikembalikan ke bawaan sistem."); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  const items = role.groups.flatMap((g) => g.items);
  const live = useMemo(() => {
    const on = (ch: NotifChannel) => items.filter((i) => cellOf(role.role, i, ch).applicable && value(role.role, i, ch)).length;
    return { desktop: on("DESKTOP"), email: on("EMAIL") };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, draft, role.role]);
  const emailApplicable = items.filter((i) => i.email.applicable).length;
  const customized = role.customized;

  return (
    <div className="space-y-4">
      {error && <Notice tone="danger">{error}</Notice>}
      {!data.emailAvailable && <Notice tone="warn">Email belum dikonfigurasi di server (SMTP), jadi belum ada email yang terkirim. Pilihan di bawah tetap tersimpan dan berlaku begitu SMTP aktif.</Notice>}
      {!data.pushAvailable && <Notice tone="info">Notifikasi desktop belum diaktifkan di server (kunci VAPID). Pilihan di bawah tetap tersimpan.</Notice>}
      <Notice tone="info">
        <strong>Cara kerja.</strong> <em>Desktop</em>: ini bawaan untuk peran tsb.; setiap pengguna masih dapat menyimpang untuk dirinya lewat halaman Akun, dan yang sudah menyimpang tidak ikut berubah.
        {" "}<em>Email</em>: kebijakan lembaga. Hanya jenis yang dicentang yang dikirim ke email, pengguna tidak memilih per jenis (ia tetap bisa mematikan email sepenuhnya). Notifikasi di lonceng aplikasi selalu ada.
        {" "}Notifikasi keamanan <Lock className="mb-0.5 inline size-3" aria-hidden /> selalu hidup.
      </Notice>

      <Card>
        <CardHeader title="Bawaan per peran" description="Pilih peran, lalu tentukan jenis notifikasi mana yang tampil di desktop dan mana yang dikirim ke email." />
        <div className="space-y-4 p-5 text-sm">
          <div role="tablist" aria-label="Peran akun" className="flex flex-wrap gap-2">
            {data.roles.map((r) => {
              const pending = [...draft.keys()].filter((k) => k.startsWith(`${r.role}:`)).length;
              return (
                <button key={r.role} role="tab" aria-selected={r.role === roleKey} data-testid={`nd-role-${r.role}`} onClick={() => setRoleKey(r.role)}
                  className={cn("rounded-md border px-3 py-1.5 text-sm font-medium transition-colors", r.role === roleKey ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-surface text-ink hover:bg-canvas")}>
                  {r.roleLabel} <span className="ml-1 text-xs font-normal text-muted">{r.accountCount} akun</span>{pending > 0 && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{pending}</span>}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue"><span data-testid="nd-summary">Desktop {live.desktop}/{role.total} · Email {live.email}/{emailApplicable}</span></Badge>
            {customized > 0 && <Badge tone="amber">{customized} diubah dari bawaan sistem</Badge>}
            <Button size="sm" disabled={busy || customized === 0} onClick={() => void reset({ role: role.role }, `peran ${role.roleLabel}`)} data-testid="nd-reset-role"><RotateCcw className="size-3.5" />Bawaan sistem: {role.roleLabel}</Button>
            <Button size="sm" disabled={busy || data.roles.every((r) => r.customized === 0)} onClick={() => void reset({}, "SEMUA peran")} data-testid="nd-reset-all">Bawaan sistem: semua peran</Button>
          </div>

          <div className="flex flex-wrap gap-2">
            {CHANNELS.map(({ key, label, icon: Icon }) => (
              <span key={key} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs">
                <Icon className="size-3.5" aria-hidden /><strong>{label}</strong> seluruh peran ini:
                <Button size="sm" className="h-6 px-2 text-xs" disabled={busy} onClick={() => setCells(role.role, items.map((item) => ({ item, ch: key })), true)} aria-label={`Hidupkan semua ${label}`}>Hidupkan</Button>
                <Button size="sm" className="h-6 px-2 text-xs" disabled={busy} onClick={() => setCells(role.role, items.map((item) => ({ item, ch: key })), false)} aria-label={`Matikan semua ${label}`}>Matikan</Button>
              </span>
            ))}
          </div>

          {role.groups.map((g) => (
            <section key={g.key} className="rounded-lg border border-line" data-testid={`nd-group-${g.key}`}>
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas px-3 py-2">
                <div>
                  <h3 className="font-semibold text-ink">{g.label}</h3>
                  <p className="text-xs text-muted">{g.description}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {CHANNELS.map(({ key, label }) => (
                    <span key={key} className="inline-flex items-center gap-1 text-xs text-muted">{label}:
                      <Button size="sm" className="h-6 px-2 text-xs" disabled={busy} onClick={() => setCells(role.role, g.items.map((item) => ({ item, ch: key })), true)} aria-label={`Hidupkan ${label}: ${g.label}`}>Hidupkan</Button>
                      <Button size="sm" className="h-6 px-2 text-xs" disabled={busy} onClick={() => setCells(role.role, g.items.map((item) => ({ item, ch: key })), false)} aria-label={`Matikan ${label}: ${g.label}`}>Matikan</Button>
                    </span>
                  ))}
                </div>
              </header>
              <ul className="divide-y divide-line">
                <li className="grid grid-cols-[1fr_4.5rem_4.5rem] items-end gap-2 px-3 py-1.5 text-xs font-medium text-muted" aria-hidden>
                  <span>Jenis notifikasi</span><span className="text-center">Desktop</span><span className="text-center">Email</span>
                </li>
                {g.items.map((i) => (
                  <li key={i.type} className="grid grid-cols-[1fr_4.5rem_4.5rem] items-start gap-2 px-3 py-2.5">
                    <div className="min-w-0">
                      <span className="font-medium text-ink">{i.label}</span>
                      {i.urgent && <span className="ml-2 inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 align-middle text-[11px] font-medium text-amber-800"><Zap className="size-3" aria-hidden />Penting</span>}
                      {i.locked && <span className="ml-2 inline-flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 align-middle text-[11px] font-medium text-slate-700"><Lock className="size-3" aria-hidden />Keamanan · selalu aktif</span>}
                      <span className="block text-xs text-muted">{i.description}{i.note ? ` — ${i.note}.` : ""}</span>
                    </div>
                    {CHANNELS.map(({ key, label }) => {
                      const c = cellOf(role.role, i, key);
                      const k = roleDefaultKey(role.role, i.type, key);
                      const changed = draft.has(k);
                      if (!c.applicable) return <span key={key} className="pt-1 text-center text-muted" title="Tidak dikirim lewat email (hanya notifikasi desktop)" data-testid={`nd-na-${key}-${i.type}`}>—</span>;
                      return (
                        <label key={key} className="flex flex-col items-center gap-0.5">
                          <input type="checkbox" data-testid={`nd-${key}-${i.type}`} checked={value(role.role, i, key)} disabled={c.locked || busy}
                            onChange={(e) => setCells(role.role, [{ item: i, ch: key }], e.target.checked)} aria-label={`${label}: ${i.label}`} />
                          {(c.isCustom || changed) && <span className={cn("rounded px-1 text-[10px] font-medium", changed ? "bg-amber-100 text-amber-800" : "bg-brand-50 text-brand-700")}>{changed ? "Draf" : "Diubah"}</span>}
                        </label>
                      );
                    })}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Card>

      <div className={cn("sticky bottom-[calc(var(--bottom-nav-h)+0.75rem)] z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3 shadow-md", dirty ? "border-amber-300" : "border-line")}>
        <p className="text-sm" data-testid="nd-dirty">{dirty ? <><strong>{dirty}</strong> perubahan belum disimpan.</> : "Tidak ada perubahan yang belum disimpan."}</p>
        <div className="flex gap-2">
          <Button disabled={!dirty || busy} onClick={() => setDraft(new Map())} data-testid="nd-cancel">Batalkan</Button>
          <Button variant="primary" disabled={!dirty} loading={busy} onClick={() => void save()} data-testid="nd-save">Simpan perubahan</Button>
        </div>
      </div>
    </div>
  );
}

export type { RoleDefaultsRoleDto };

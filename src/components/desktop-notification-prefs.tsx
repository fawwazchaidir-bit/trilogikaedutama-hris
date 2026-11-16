"use client";
import { useState } from "react";
import { Lock, RotateCcw, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, Notice } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api-client";
import type { DesktopPrefGroup, DesktopPrefItem, DesktopPrefsDto } from "@/server/services/notification-prefs";

/**
 * Kartu "Jenis notifikasi desktop": pilih jenis notifikasi mana yang tampil sebagai notifikasi desktop. Daftar HANYA memuat jenis yang relevan bagi peran akun ini
 * (Staf/Manajer, Admin/HR, Direktur memiliki daftar dan bawaan berbeda). Perubahan tersimpan langsung dan berlaku di semua perangkat yang Anda aktifkan.
 * Notifikasi di dalam aplikasi (ikon lonceng) tidak terpengaruh.
 */
export function DesktopPrefsCard({ initial, pushReady }: { initial: DesktopPrefsDto; pushReady: boolean }) {
  const toast = useToast();
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** `optimistic`: tampilan langsung berubah (terasa seketika) lalu diganti dengan jawaban server; bila server menolak, tampilan dikembalikan. */
  async function call(key: string, fn: () => Promise<DesktopPrefsDto>, ok?: string, optimistic?: (d: DesktopPrefsDto) => DesktopPrefsDto) {
    const before = data;
    setBusy(key); setError(null);
    if (optimistic) setData(optimistic(before));
    try { setData(await fn()); if (ok) toast.success(ok); } catch (e) { setData(before); setError(errorMessage(e)); } finally { setBusy(null); }
  }
  const change = (items: DesktopPrefItem[], enabled: boolean, key: string, ok?: string) => {
    const changes = items.filter((i) => !i.locked && i.enabled !== enabled).map((i) => ({ type: i.type, enabled }));
    if (changes.length === 0) return Promise.resolve();
    return call(key, () => api<DesktopPrefsDto>("/api/push/preferences", { method: "PUT", body: { changes } }), ok, (d) => applyLocal(d, changes));
  };
  const reset = (category?: string) => call(category ?? "all", () => api<DesktopPrefsDto>("/api/push/preferences", { method: "DELETE", body: category ? { category } : {} }), category ? "Kategori dikembalikan ke bawaan peran." : "Semua pilihan dikembalikan ke bawaan peran.");
  const sample = async (item: DesktopPrefItem) => {
    setBusy(`t:${item.type}`); setError(null);
    try { await api("/api/account/notifications/test", { body: { channel: "PUSH", type: item.type } }); toast.success("Contoh notifikasi dikirim. Lihat pojok layar komputer Anda."); } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };

  const all = data.groups.flatMap((g) => g.items);
  return (
    <Card>
      <CardHeader title="Jenis notifikasi desktop" description={`Pilih notifikasi mana yang muncul di desktop. Daftar ini khusus peran ${data.roleLabel}; notifikasi di dalam aplikasi (ikon lonceng) tetap selalu ada.`} />
      <div className="space-y-4 p-5 text-sm">
        {error && <Notice tone="danger">{error}</Notice>}
        {!pushReady && <Notice tone="info">Pilihan ini berlaku setelah notifikasi desktop diaktifkan di salah satu perangkat (kartu di atas). Anda boleh mengaturnya lebih dulu.</Notice>}
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700" data-testid="desktop-pref-summary">{data.enabled} dari {data.total} jenis aktif{data.customized > 0 ? ` · ${data.customized} diubah dari bawaan` : " · mengikuti bawaan peran"}</span>
          <Button size="sm" disabled={busy !== null} onClick={() => void change(all, true, "on-all", "Semua jenis dihidupkan.")}>Hidupkan semua</Button>
          <Button size="sm" disabled={busy !== null} onClick={() => void change(all, false, "off-all", "Semua jenis dimatikan (kecuali notifikasi keamanan).")}>Matikan semua</Button>
          <Button size="sm" disabled={busy !== null || data.customized === 0} onClick={() => void reset()}><RotateCcw className="size-3.5" />Bawaan peran</Button>
        </div>
        {data.groups.map((g) => <Group key={g.key} g={g} busy={busy} pushReady={pushReady} onToggle={(i, v) => void change([i], v, `c:${i.type}`)} onBulk={(v) => void change(g.items, v, `g:${g.key}`)} onReset={() => void reset(g.key)} onSample={(i) => void sample(i)} />)}
        <p className="text-xs text-muted">Bawaan setiap peran berbeda dan diatur Direktur (mis. pengingat ulang tahun hanya hidup untuk Admin/HR). Keterangan &quot;Email&quot; menunjukkan jenis yang dikirim ke email Anda menurut kebijakan lembaga (bila email Anda aktif di kartu di atas); jenis itu tidak dapat dipilih per orang. <Zap className="mb-0.5 inline size-3" aria-hidden /> <strong>Penting</strong> = notifikasi tetap tampil sampai Anda menutupnya. <Lock className="mb-0.5 inline size-3" aria-hidden /> <strong>Keamanan</strong> = selalu hidup dan tidak dapat dimatikan.</p>
      </div>
    </Card>
  );
}

function Group({ g, busy, pushReady, onToggle, onBulk, onReset, onSample }: {
  g: DesktopPrefGroup; busy: string | null; pushReady: boolean;
  onToggle: (i: DesktopPrefItem, v: boolean) => void; onBulk: (v: boolean) => void; onReset: () => void; onSample: (i: DesktopPrefItem) => void;
}) {
  const changed = g.items.some((i) => !i.isDefault);
  return (
    <section className="rounded-lg border border-line" data-testid={`desktop-pref-group-${g.key}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas px-3 py-2">
        <div>
          <h3 className="font-semibold text-ink">{g.label} <span className="ml-1 text-xs font-normal text-muted">{g.enabled}/{g.total} aktif</span></h3>
          <p className="text-xs text-muted">{g.description}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" disabled={busy !== null} onClick={() => onBulk(true)} aria-label={`Hidupkan semua: ${g.label}`}>Hidupkan</Button>
          <Button size="sm" disabled={busy !== null} onClick={() => onBulk(false)} aria-label={`Matikan semua: ${g.label}`}>Matikan</Button>
          {changed && <Button size="sm" disabled={busy !== null} onClick={onReset} aria-label={`Bawaan peran: ${g.label}`}>Bawaan</Button>}
        </div>
      </header>
      <ul className="divide-y divide-line">
        {g.items.map((i) => (
          <li key={i.type} className="flex items-start justify-between gap-3 px-3 py-2.5">
            <label className="flex min-w-0 flex-1 items-start gap-2.5">
              <input type="checkbox" className="mt-1" data-testid={`desktop-pref-${i.type}`} checked={i.enabled} disabled={i.locked || busy !== null} onChange={(e) => onToggle(i, e.target.checked)} aria-label={i.label} />
              <span className="min-w-0">
                <span className="font-medium text-ink">{i.label}</span>
                {i.urgent && <span className="ml-2 inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 align-middle text-[11px] font-medium text-amber-800"><Zap className="size-3" aria-hidden />Penting</span>}
                {i.locked && <span className="ml-2 inline-flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 align-middle text-[11px] font-medium text-slate-700"><Lock className="size-3" aria-hidden />Keamanan · selalu aktif</span>}
                {!i.isDefault && <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 align-middle text-[11px] font-medium text-brand-700">Diubah</span>}
                <span className="block text-xs text-muted">{i.description}{i.note ? ` — ${i.note}.` : ""}{!i.locked && !i.defaultEnabled ? " Bawaan peran ini: mati." : ""}{i.email !== null && <span className="ml-1 whitespace-nowrap" data-testid={`desktop-pref-email-${i.type}`}>· Email: {i.email ? "dikirim" : "tidak dikirim"}</span>}</span>
              </span>
            </label>
            <Button size="sm" disabled={busy !== null || !pushReady} onClick={() => onSample(i)} aria-label={`Kirim contoh: ${i.label}`} title={pushReady ? "Kirim contoh notifikasi ini ke desktop Anda" : "Aktifkan notifikasi desktop di perangkat ini dulu"}>Coba</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Terapkan perubahan ke salinan lokal (sebelum jawaban server): status hidup, penanda "Diubah", dan hitungan ringkasan. */
function applyLocal(d: DesktopPrefsDto, changes: { type: string; enabled: boolean }[]): DesktopPrefsDto {
  const to = new Map(changes.map((c) => [c.type, c.enabled]));
  const groups = d.groups.map((g) => {
    const items = g.items.map((i) => (to.has(i.type) ? { ...i, enabled: to.get(i.type)!, isDefault: to.get(i.type) === i.defaultEnabled } : i));
    return { ...g, items, enabled: items.filter((i) => i.enabled).length };
  });
  const all = groups.flatMap((g) => g.items);
  return { ...d, groups, enabled: all.filter((i) => i.enabled).length, customized: all.filter((i) => !i.isDefault).length };
}

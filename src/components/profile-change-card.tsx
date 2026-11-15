"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, Notice } from "@/components/ui/card";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { RequestStatusBadge } from "@/components/ui/badge";
import { TextAreaField, TextField } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api, ApiClientError, errorMessage } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { ProfileChanges } from "@/components/profile-changes";
import type { EmployeeDto } from "@/server/services/employees";
import type { ProfileRequestDto } from "@/server/services/profile-requests";

type Form = {
  phone: string; address: string; emergencyContactName: string; emergencyContactRelation: string; emergencyContactPhone: string;
  birthPlace: string; birthDate: string; bankName: string; bankAccountNo: string; bankAccountHolder: string; note: string;
};
const fromEmployee = (e: EmployeeDto): Form => ({
  phone: e.phone ?? "", address: e.address ?? "", emergencyContactName: e.emergencyContactName ?? "", emergencyContactRelation: e.emergencyContactRelation ?? "",
  emergencyContactPhone: e.emergencyContactPhone ?? "", birthPlace: e.birthPlace ?? "", birthDate: e.birthDate ?? "", bankName: e.bankName ?? "",
  bankAccountNo: "", bankAccountHolder: e.bankAccountHolder ?? "", note: "",
});

/**
 * Karyawan mengisi/mengubah data dirinya sendiri: dikirim sebagai PENGAJUAN dan baru berlaku setelah HR atau Direktur menyetujui.
 * Hanya kolom yang berbeda dari data saat ini yang diajukan (server yang menghitung selisihnya).
 */
export function ProfileChangeCard({ employee, requests, today }: { employee: EmployeeDto; requests: ProfileRequestDto[]; today: string }) {
  const router = useRouter();
  const toast = useToast();
  const pending = requests.find((r) => r.status === "PENDING") ?? null;
  const history = requests.filter((r) => r.status !== "PENDING").slice(0, 5);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(() => fromEmployee(employee));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fe, setFe] = useState<Record<string, string>>({});
  const [confirmCancel, setConfirmCancel] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  function openForm() { setForm(fromEmployee(employee)); setError(null); setFe({}); setOpen(true); }

  async function submit() {
    setBusy(true); setError(null); setFe({});
    try {
      await api("/api/profile-requests", { body: form });
      toast.success("Pengajuan terkirim dan menunggu persetujuan HR atau Direktur.");
      setOpen(false); router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      if (e instanceof ApiClientError) setFe(e.fieldErrors);
    } finally { setBusy(false); }
  }
  async function cancel() {
    if (!pending) return;
    setBusy(true);
    try { await api(`/api/profile-requests/${pending.id}/cancel`, { body: {} }); toast.success("Pengajuan dibatalkan."); setConfirmCancel(false); router.refresh(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader title="Ajukan perubahan data diri"
        description="Alamat, telepon, kontak darurat, rekening gaji, serta tempat dan tanggal lahir dapat Anda isi sendiri. Perubahan baru berlaku setelah disetujui HR atau Direktur."
        actions={pending ? undefined : <Button variant="primary" onClick={openForm}><Pencil className="size-4" />Ajukan perubahan</Button>} />
      <div className="space-y-4 p-5">
        {pending && (
          <div className="space-y-3" data-testid="profile-request-pending">
            <div className="flex flex-wrap items-center gap-2">
              <RequestStatusBadge status="PENDING" />
              <span className="text-sm text-muted">Dikirim {formatDateTime(pending.createdAt)} — menunggu persetujuan. Data lama tetap berlaku sampai disetujui.</span>
            </div>
            <ProfileChanges items={pending.items} />
            {pending.note && <p className="text-sm text-muted">Catatan Anda: {pending.note}</p>}
            <Button onClick={() => setConfirmCancel(true)}>Batalkan pengajuan</Button>
          </div>
        )}
        {!pending && history.length === 0 && <p className="text-sm text-muted">Belum ada pengajuan. Klik <strong>Ajukan perubahan</strong> untuk melengkapi atau memperbaiki data Anda.</p>}
        {history.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-semibold text-ink-soft">Riwayat pengajuan</p>
            <ul className="divide-y divide-line rounded-md border border-line" data-testid="profile-request-history">
              {history.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <RequestStatusBadge status={r.status} />
                  <span className="font-medium">{r.items.map((i) => i.label).join(", ")}</span>
                  <span className="text-muted">{formatDateTime(r.decidedAt ?? r.createdAt)}{r.decidedBy && r.status !== "CANCELLED" ? ` · ${r.decidedBy}` : ""}</span>
                  {r.decisionNote && <span className="basis-full text-muted">Catatan: {r.decisionNote}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <Dialog open={open} onClose={() => !busy && setOpen(false)} size="lg" title="Ajukan perubahan data diri"
        description="Isi hanya yang ingin Anda ubah atau lengkapi. Data baru berlaku setelah disetujui HR atau Direktur."
        footer={<><Button onClick={() => setOpen(false)} disabled={busy}>Batal</Button><Button variant="primary" loading={busy} onClick={submit}>Kirim pengajuan</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          {error && <div className="sm:col-span-2"><Notice tone="danger">{error}</Notice></div>}
          <TextField label="Telepon" inputMode="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} error={fe.phone} />
          <div className="hidden sm:block" />
          <TextField label="Tempat lahir" value={form.birthPlace} onChange={(e) => set("birthPlace", e.target.value)} error={fe.birthPlace} />
          <TextField label="Tanggal lahir" type="date" max={today} value={form.birthDate} onChange={(e) => set("birthDate", e.target.value)} error={fe.birthDate} />
          <div className="sm:col-span-2"><TextAreaField label="Alamat" rows={2} value={form.address} onChange={(e) => set("address", e.target.value)} error={fe.address} /></div>
          <fieldset className="grid gap-4 rounded-md border border-line p-4 sm:col-span-2 sm:grid-cols-3">
            <legend className="px-1 text-sm font-medium text-ink-soft">Kontak darurat</legend>
            <TextField label="Nama kontak darurat" value={form.emergencyContactName} onChange={(e) => set("emergencyContactName", e.target.value)} error={fe.emergencyContactName} />
            <TextField label="Hubungan kontak darurat" placeholder="Mis. istri, orang tua" value={form.emergencyContactRelation} onChange={(e) => set("emergencyContactRelation", e.target.value)} error={fe.emergencyContactRelation} />
            <TextField label="No. HP kontak darurat" inputMode="tel" value={form.emergencyContactPhone} onChange={(e) => set("emergencyContactPhone", e.target.value)} error={fe.emergencyContactPhone} />
          </fieldset>
          <fieldset className="grid gap-4 rounded-md border border-line p-4 sm:col-span-2 sm:grid-cols-3">
            <legend className="px-1 text-sm font-medium text-ink-soft">Rekening pembayaran gaji</legend>
            <TextField label="Nama bank" value={form.bankName} onChange={(e) => set("bankName", e.target.value)} error={fe.bankName} />
            <TextField label="Nomor rekening baru" inputMode="numeric" autoComplete="off" placeholder="Kosongkan bila tidak diubah" value={form.bankAccountNo} onChange={(e) => set("bankAccountNo", e.target.value)} error={fe.bankAccountNo}
              hint={employee.bankAccountMasked ? `Saat ini: ${employee.bankAccountMasked}` : "Belum ada rekening tersimpan"} />
            <TextField label="Nama pemilik rekening" value={form.bankAccountHolder} onChange={(e) => set("bankAccountHolder", e.target.value)} error={fe.bankAccountHolder} />
            <p className="text-xs text-muted sm:col-span-3">Perubahan rekening diperiksa HR (dapat menghubungi Anda) sebelum disetujui. Nomor rekening disimpan terenkripsi.</p>
          </fieldset>
          <div className="sm:col-span-2"><TextAreaField label="Catatan untuk HR (opsional)" rows={2} value={form.note} onChange={(e) => set("note", e.target.value)} error={fe.note} /></div>
        </div>
      </Dialog>
      <ConfirmDialog open={confirmCancel} onClose={() => setConfirmCancel(false)} onConfirm={cancel} loading={busy} title="Batalkan pengajuan?" confirmLabel="Ya, batalkan" tone="danger"
        description="Pengajuan dibatalkan dan data Anda tidak berubah. Anda dapat mengajukan lagi kapan saja." />
    </Card>
  );
}

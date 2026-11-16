"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, Notice } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { RequestStatusBadge } from "@/components/ui/badge";
import { TextAreaField } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api, ApiClientError, errorMessage } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { ProfileChanges } from "@/components/profile-changes";
import type { ProfileRequestDto } from "@/server/services/profile-requests";

/** Kotak persetujuan perubahan data diri (HR; Direktur dapat mengambil alih). HR tidak dapat memutuskan pengajuannya sendiri — tombolnya diganti keterangan. */
export function ProfileRequestInbox({ items, pendingTab }: { items: ProfileRequestDto[]; pendingTab: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [target, setTarget] = useState<{ req: ProfileRequestDto; decision: "APPROVE" | "REJECT" } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = (req: ProfileRequestDto, decision: "APPROVE" | "REJECT") => { setTarget({ req, decision }); setNote(""); setError(null); };

  async function submit() {
    if (!target) return;
    setBusy(true); setError(null);
    try {
      // `seen` = keadaan data yang DILIHAT saat daftar dimuat; server menolak bila data berubah sesudahnya (tidak menimpa perubahan terbaru).
      await api(`/api/profile-requests/${target.req.id}/decision`, { body: { decision: target.decision, note, ...(target.decision === "APPROVE" ? { seen: target.req.reviewToken } : {}) } });
      toast.success(target.decision === "APPROVE" ? "Perubahan disetujui dan sudah berlaku." : "Pengajuan ditolak.");
      setTarget(null); router.refresh();
    } catch (e) {
      if (e instanceof ApiClientError && e.code === "CONFLICT" && e.details.reason === "CHANGED_SINCE_REVIEW") {
        // Data karyawan berubah sejak layar dibuka: muat ulang agar nilai terbaru tampil, lalu pemutus memeriksa dan menyetujui kembali dengan sadar.
        setTarget(null); toast.error(errorMessage(e)); router.refresh();
      } else setError(errorMessage(e));
    } finally { setBusy(false); }
  }

  if (items.length === 0) {
    return <Card><EmptyState title={pendingTab ? "Tidak ada pengajuan yang menunggu" : "Belum ada riwayat"} description={pendingTab ? "Pengajuan perubahan data diri dari karyawan akan muncul di sini." : "Pengajuan yang sudah diputuskan atau dibatalkan akan tercatat di sini."} /></Card>;
  }

  return (
    <div className="space-y-4">
      {items.map((r) => (
        <Card key={r.id}>
          <div className="space-y-3 p-5" data-testid="profile-request" data-status={r.status}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Link href={`/karyawan/${r.employeeId}`} className="text-base font-semibold hover:underline">{r.employeeName}</Link>
                <span className="ml-2 font-mono text-xs text-muted">{r.employeeNo}</span>
                <p className="text-sm text-muted">Dikirim {formatDateTime(r.createdAt)}{r.own ? " · pengajuan Anda sendiri" : ""}</p>
              </div>
              <RequestStatusBadge status={r.status} />
            </div>
            <ProfileChanges items={r.items} stale={r.stale} showCurrent={r.status === "PENDING"} />
            {r.note && <p className="text-sm"><span className="text-muted">Catatan karyawan:</span> {r.note}</p>}
            {r.status === "PENDING" && r.hasBankChange && (
              <Notice tone="warn">Pengajuan ini mengubah <strong>rekening gaji</strong>. Verifikasi ke karyawan (mis. telepon atau tatap muka) sebelum menyetujui — nomor lengkap hanya terbaca 4 digit terakhir di sini.</Notice>
            )}
            {r.status === "PENDING" && r.stale.length > 0 && (
              <Notice tone="warn">Data berikut sudah berubah sejak pengajuan dikirim: <strong>{r.stale.join(", ")}</strong>. Periksa nilai <em>Saat ini</em> di atas — menyetujui akan menimpanya dengan nilai pengajuan.</Notice>
            )}
            {r.status !== "PENDING" && (
              <p className="text-sm text-muted">
                {r.status === "CANCELLED" ? "Dibatalkan karyawan" : r.status === "APPROVED" ? "Disetujui" : "Ditolak"} {r.decidedAt ? formatDateTime(r.decidedAt) : ""}{r.decidedBy && r.status !== "CANCELLED" ? ` oleh ${r.decidedBy}` : ""}
                {r.decisionNote ? ` — ${r.decisionNote}` : ""}
              </p>
            )}
            {r.status === "PENDING" && (r.canDecide ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => open(r, "APPROVE")}><Check className="size-4" />Setujui</Button>
                <Button onClick={() => open(r, "REJECT")}><X className="size-4" />Tolak</Button>
              </div>
            ) : (
              <p className="text-sm text-muted" data-testid="own-request-note">{r.own ? "Pengajuan perubahan data Anda sendiri hanya dapat diputuskan oleh Direktur." : "Perubahan data akun HR hanya dapat diputuskan oleh Direktur."}</p>
            ))}
          </div>
        </Card>
      ))}

      <Dialog open={!!target} onClose={() => !busy && setTarget(null)} size="md"
        title={target?.decision === "APPROVE" ? `Setujui perubahan data ${target.req.employeeName}?` : `Tolak pengajuan ${target?.req.employeeName ?? ""}?`}
        description={target?.decision === "APPROVE" ? "Data karyawan langsung berubah sesuai pengajuan dan karyawan diberi tahu." : "Data karyawan tidak berubah. Alasan penolakan dikirim ke karyawan."}
        footer={<><Button onClick={() => setTarget(null)} disabled={busy}>Batal</Button><Button variant={target?.decision === "REJECT" ? "danger" : "primary"} loading={busy} onClick={submit}>{target?.decision === "APPROVE" ? "Ya, setujui" : "Tolak pengajuan"}</Button></>}>
        <div className="space-y-3">
          {error && <Notice tone="danger">{error}</Notice>}
          <TextAreaField label={target?.decision === "REJECT" ? "Alasan penolakan" : "Catatan (opsional)"} required={target?.decision === "REJECT"} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </Dialog>
    </div>
  );
}

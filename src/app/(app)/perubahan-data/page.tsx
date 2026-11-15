import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/server/auth/current";
import { listProfileRequests } from "@/server/services/profile-requests";
import { PageHeader } from "@/components/ui/card";
import { ProfileRequestInbox } from "@/components/profile-request-inbox";
import { flattenSearchParams, type SearchParams } from "@/lib/query-string";

export const metadata: Metadata = { title: "Perubahan Data" };
export const dynamic = "force-dynamic";

export default async function ProfileRequestsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePagePermission("profile_request:review");
  const sp = await flattenSearchParams(searchParams);
  const tab = sp.status === "decided" ? "decided" : "pending";
  const { items, pending } = await listProfileRequests(user, { status: tab });
  const pill = (active: boolean) => `rounded-full border px-3 py-1 text-sm ${active ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-line bg-white hover:bg-canvas"}`;
  return (
    <div>
      <PageHeader title="Perubahan Data" description="Karyawan mengajukan perubahan alamat, telepon, kontak darurat, rekening gaji, serta tempat dan tanggal lahir. Data baru berlaku setelah Anda setujui. Pengajuan dari akun HR (termasuk milik Anda sendiri) hanya dapat diputuskan Direktur." />
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <Link href="/perubahan-data" className={pill(tab === "pending")} aria-current={tab === "pending" ? "page" : undefined}>Menunggu{pending > 0 ? ` (${pending})` : ""}</Link>
        <Link href="/perubahan-data?status=decided" className={pill(tab === "decided")} aria-current={tab === "decided" ? "page" : undefined}>Riwayat</Link>
      </div>
      <ProfileRequestInbox items={items} pendingTab={tab === "pending"} />
    </div>
  );
}

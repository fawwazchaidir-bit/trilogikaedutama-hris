import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/server/auth/current";
import { getRoleDefaults } from "@/server/services/notification-defaults";
import { PageHeader } from "@/components/ui/card";
import { NotificationDefaultsPanel } from "@/components/notification-defaults-panel";

export const metadata: Metadata = { title: "Notifikasi per peran" };
export const dynamic = "force-dynamic";

export default async function NotificationDefaultsPage() {
  const user = await requirePagePermission("settings:manage");
  const data = await getRoleDefaults(user);
  return (
    <div className="space-y-4">
      <PageHeader title="Notifikasi per peran" description="Atur jenis notifikasi apa yang tampil di desktop dan apa yang dikirim ke email untuk tiap peran akun." actions={<Link href="/pengaturan" className="text-sm text-brand-700 hover:underline">← Kembali ke Pengaturan</Link>} />
      <NotificationDefaultsPanel initial={data} />
    </div>
  );
}

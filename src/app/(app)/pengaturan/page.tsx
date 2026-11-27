import type { Metadata } from "next";
import { requirePagePermission } from "@/server/auth/current";
import { actorCan } from "@/server/actor";
import { getSettingsDto } from "@/server/services/settings";
import Link from "next/link";
import { Card, CardHeader, Notice, PageHeader } from "@/components/ui/card";
import { getDeliveryStats } from "@/server/services/delivery-admin";
import { checkLettersReadiness } from "@/server/services/letters/readiness";
import { LettersReadinessCard } from "@/components/letters-readiness-card";
import { ChatSettingsForm, CompanyForm, DeliveriesCard, LogoCard, PayrollRulesForm, PolicyForm, SecurityForm, SignatureCard, StatutoryForm } from "@/components/settings-forms";
import { chatEnabled } from "@/server/env";

export const metadata: Metadata = { title: "Pengaturan" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await requirePagePermission("settings:view");
  const s = await getSettingsDto(user);
  const sa = actorCan(user, "settings:manage");
  const deliveries = sa ? await getDeliveryStats(user) : null;
  const lettersReadiness = sa ? await checkLettersReadiness() : null;
  return (
    <div className="space-y-4">
      <PageHeader title="Pengaturan" description="Identitas lembaga, kebijakan absensi & cuti, dan aturan penggajian. Nilai yang ditandai perlu dikonfirmasi masih memakai pengaturan awal." />
      {!sa && <Notice tone="info">Anda dapat melihat pengaturan. Perubahan hanya dapat dilakukan Super Admin/Pimpinan.</Notice>}
      {lettersReadiness && <LettersReadinessCard report={lettersReadiness} />}
      <CompanyForm s={s} canEdit={sa} />
      <LogoCard logoUrl={s.company.logoUrl} canEdit={sa} />
      <SignatureCard signatureUrl={s.slip.signer.signatureUrl} signerName={s.slip.signer.name} canEdit={sa} />
      <PolicyForm s={s} canEdit={sa} />
      <SecurityForm s={s} canEdit={sa} />
      {chatEnabled() && <ChatSettingsForm s={s} canEdit={sa} />}
      {sa && (
        <Card>
          <CardHeader title="Notifikasi per peran" description="Tentukan jenis notifikasi apa yang tampil di desktop dan jenis apa yang dikirim ke email untuk Karyawan, Admin/HR, dan Direktur." actions={<Link href="/pengaturan/notifikasi" data-testid="link-notifikasi-per-peran" className="inline-flex h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium text-ink shadow-sm hover:bg-canvas">Atur notifikasi per peran</Link>} />
        </Card>
      )}
      {deliveries && <DeliveriesCard stats={deliveries} />}
      <PayrollRulesForm s={s} canEdit={actorCan(user, "payroll:rules")} />
      <StatutoryForm s={s} canEdit={actorCan(user, "payroll:rules")} />
    </div>
  );
}

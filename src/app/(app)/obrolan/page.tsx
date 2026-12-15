import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/server/auth/current";
import { chatEnabled } from "@/server/env";
import { can } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/card";
import { ChatApp } from "@/components/chat/chat-app";
import { isUuid } from "@/lib/chat/logic";
import { getOwnPhotoUrl } from "@/server/services/profile-photo";
import { canCreateChannels } from "@/server/services/chat/shared";
import { prisma } from "@/server/db";
import { chatImageSettings } from "@/server/services/chat/images";

export const metadata: Metadata = { title: "Obrolan" };
export const dynamic = "force-dynamic";

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ room?: string }> }) {
  const user = await requirePageUser();
  if (!chatEnabled()) notFound();
  const { room } = await searchParams;
  const [photoUrl, canCreateChannel, images] = await Promise.all([getOwnPhotoUrl(user), canCreateChannels(prisma, user), chatImageSettings()]);
  return (
    <div className="space-y-4">
      <PageHeader title="Obrolan" hideDescriptionWhenShort description="Japri dan kanal untuk berkoordinasi. Utas penugasan dibuka dari tombol “Diskusi” pada Surat Tugas dan tugas Training." />
      <ChatApp me={{ userId: user.userId, name: user.name, photoUrl, canModerate: can(user.role, "chat:moderate"), canAudit: can(user.role, "chat:audit_access"), canCreateChannel, images }} initialRoomId={room && isUuid(room) ? room : null} />
    </div>
  );
}

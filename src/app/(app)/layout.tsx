import { requirePageUser } from "@/server/auth/current";
import { getBrand } from "@/server/services/settings";
import { loadNav } from "@/server/nav";
import { computeNavBadges } from "@/server/services/nav-badges";
import { AppShell } from "@/components/app-shell";
import { cookies } from "next/headers";
import { NAV_PREF_COOKIE, parseNavPref } from "@/lib/nav-pref";
import { chatEnabled } from "@/server/env";
import { chatUnreadTotal } from "@/server/services/chat/rooms";
import { ChatProvider } from "@/components/chat/chat-provider";
import { getOwnPhotoUrl } from "@/server/services/profile-photo";
import pkg from "../../../package.json";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser({ allowSetup: true });
  const brandP = getBrand(), photoP = getOwnPhotoUrl(user);
  // Preferensi sidebar (disembunyikan / grup dilipat) dari cookie; nilai divalidasi ulang oleh parseNavPref.
  const navPref = parseNavPref((await cookies()).get(NAV_PREF_COOKIE)?.value);
  const { nav, trainingVisible, teamIds, myChecklist } = await loadNav(user);
  // Lencana menu & lonceng (nilai awal; AppShell menyegarkannya lewat GET /api/nav-badges karena layout tidak dirender ulang saat berpindah halaman).
  const [brand, photoUrl, { at, unread, badges }] = await Promise.all([brandP, photoP, computeNavBadges(user, { trainingVisible, teamIds, myChecklist })]);
  const chatOn = chatEnabled();
  const chatUnread = chatOn ? await chatUnreadTotal(user) : 0;
  return (
    <ChatProvider enabled={chatOn} initialUnread={chatUnread}>
    <AppShell
      initialNav={navPref} hasEmployee={!!user.employeeId} canSearchProjects={trainingVisible} version={pkg.version}
      user={{ name: user.name, email: user.email, role: user.role, isDemo: user.isDemo, photoUrl }}
      nav={nav} company={brand} unread={unread} pendingBadges={badges} badgesAt={at}
    >
      {children}
    </AppShell>
    </ChatProvider>
  );
}

"use client";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell, CalendarDays, CircleUserRound, ClipboardCheck, ClipboardList, FileText, LayoutDashboard, Menu, Search,
  ScrollText, Settings, ShieldCheck, TableProperties, Users, UserCog, Wallet, X, Clock, FilePlus2, Timer, BarChart3, ShieldEllipsis, MapPinned, FolderOpen, Plane, GraduationCap, FolderKanban, ListChecks, CalendarRange, UsersRound, Presentation, FileStack, FileBarChart2, ChevronDown, PanelLeftClose, PanelLeftOpen, Gauge, SlidersHorizontal, UserRound, Briefcase,
  MessagesSquare,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { api } from "@/lib/api-client";
import { useChat } from "@/components/chat/chat-provider";
import { NAV_GROUP_LABEL, type NavItem, type Role } from "@/lib/permissions";
import { CommandPalette } from "@/components/command-palette";
import { UserMenu } from "@/components/user-menu";
import { PushAutoRegister } from "@/components/push-auto-register";
import { ToastProvider } from "@/components/ui/toast";
import { DEFAULT_NAV_PREF, NAV_GROUP_IDS, writeNavPrefCookie, type NavGroupId, type NavPref } from "@/lib/nav-pref";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  "/dashboard": LayoutDashboard,
  "/absensi-saya": Clock,
  "/pengajuan-saya": FilePlus2,
  "/slip-saya": FileText,
  "/lembur-saya": Timer,
  "/lembur": Timer,
  "/dokumen": FolderOpen,
  "/dokumen-saya": FolderOpen,
  "/surat-tugas": Plane,
  "/surat-tugas-saya": Plane,
  "/lokasi": MapPinned,
  "/obrolan": MessagesSquare,
  "/laporan": BarChart3,
  "/akun": ShieldEllipsis,
  "/profil": CircleUserRound,
  "/karyawan": Users,
  "/jadwal": CalendarDays,
  "/absensi": ClipboardCheck,
  "/pengajuan": ClipboardList,
  "/rekap": TableProperties,
  "/penggajian": Wallet,
  "/audit-log": ScrollText,
  "/pengaturan": Settings,
  "/pengguna": UserCog,
  "/training": LayoutDashboard,
  "/training/program": GraduationCap,
  "/training/proyek": FolderKanban,
  "/training/tugas-saya": ListChecks,
  "/training/checklist": ClipboardCheck,
  "/training/kalender": CalendarRange,
  "/training/peserta": UsersRound,
  "/training/instruktur": Presentation,
  "/training/dokumen": FileStack,
  "/training/laporan": FileBarChart2,
  "/training/akses": ShieldCheck,
  "/training/pemantauan": Gauge,
  "/training/indikator": SlidersHorizontal,
};

const GROUP_ICONS: Record<NavGroupId, React.ComponentType<{ className?: string }>> = {
  umum: LayoutDashboard, saya: UserRound, sdm: Briefcase, gaji: Wallet, training: GraduationCap, sistem: Settings,
};

/**
 * Bilah menu bawah (ponsel/tablet < lg): 4 pintasan + "Menu". Dipilih dari daftar menu yang SUDAH disaring izin (urut prioritas, 4 pertama yang tersedia), sehingga tiap peran
 * mendapat pintasannya sendiri: karyawan → Beranda/Absen/Pengajuan/Obrolan; HR tanpa data karyawan → Beranda/Obrolan/Persetujuan/Kehadiran. Sisanya lewat "Menu".
 */
const BOTTOM_PRIORITY = ["/dashboard", "/absensi-saya", "/pengajuan-saya", "/obrolan", "/pengajuan", "/absensi", "/karyawan"] as const;
const BOTTOM_LABEL: Record<string, string> = {
  "/dashboard": "Beranda", "/absensi-saya": "Absen", "/pengajuan-saya": "Pengajuan", "/obrolan": "Obrolan", "/pengajuan": "Persetujuan", "/absensi": "Kehadiran", "/karyawan": "Karyawan",
};

export interface ShellProps {
  user: { name: string; email: string; role: Role; isDemo: boolean; /** Foto profil (avatar header); null = inisial. */ photoUrl?: string | null };
  nav: Pick<NavItem, "href" | "label" | "group">[];
  company: { name: string; logoUrl: string };
  unread: number;
  pendingBadges: { href: string; count: number }[];
  /** Waktu server (ms) snapshot lencana di atas; berubah pada setiap render server (termasuk router.refresh), dipakai untuk mengurutkan snapshot. */
  badgesAt: number;
  /** Preferensi sidebar dari cookie (dibaca server → tanpa kedip). Bawaan: terbuka. */
  initialNav?: NavPref;
  hasEmployee?: boolean;
  /** Pengguna boleh memakai modul pelatihan (pencarian proyek di Ctrl+K). */
  canSearchProjects?: boolean;
  version?: string;
  children: React.ReactNode;
}

export function AppShell({ user, nav, company, unread: initialUnread, pendingBadges: initialBadges, badgesAt, initialNav = DEFAULT_NAV_PREF, hasEmployee = false, canSearchProjects = false, version = "", children }: ShellProps) {
  const pathname = usePathname();
  const chat = useChat();
  // Lencana menu & lonceng. Nilai awal dari server; layout TIDAK dirender ulang saat berpindah halaman, jadi disegarkan di sini lewat GET /api/nav-badges:
  // saat pindah halaman, saat tab kembali aktif/fokus, dan tiap 45 detik selama tab terlihat. Bila server mengirim nilai baru (router.refresh), nilai itu dipakai.
  const [live, setLive] = useState({ unread: initialUnread, badges: initialBadges, at: badgesAt });
  // Render server baru (login, router.refresh setelah suatu tindakan) membawa `badgesAt` baru → dipakai, kecuali kita sudah memegang snapshot yang lebih baru.
  // (Dikunci pada waktu render, bukan pada isi angka: angka yang kebetulan sama dengan render sebelumnya tetap harus menimpa hasil penyegaran.)
  const [seenAt, setSeenAt] = useState(badgesAt);
  if (seenAt !== badgesAt) { setSeenAt(badgesAt); setLive((p) => (badgesAt >= p.at ? { unread: initialUnread, badges: initialBadges, at: badgesAt } : p)); }
  const unread = live.unread, pendingBadges = live.badges;
  const lastFetch = useRef(0);
  const trailing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchBadges = useCallback(async () => {
    try {
      const d = await api<{ at: number; unread: number; badges: { href: string; count: number }[] }>("/api/nav-badges");
      setLive((p) => (d.at >= p.at ? { unread: d.unread, badges: d.badges, at: d.at } : p));   // respons yang datang terlambat tidak menimpa snapshot yang lebih baru
    } catch { /* sesi habis / jaringan putus: pertahankan angka terakhir */ }
  }, []);
  /** `trailing`: bila terkena jeda, tunda satu permintaan (untuk pindah halaman). Fokus/visibilitas yang berdekatan cukup dibuang (yang pertama sudah mengambil data baru). */
  const refreshBadges = useCallback((trailingFetch = false) => {
    const wait = 4_000 - (Date.now() - lastFetch.current);
    if (wait > 0) {
      if (trailingFetch && !trailing.current) trailing.current = setTimeout(() => { trailing.current = null; lastFetch.current = Date.now(); void fetchBadges(); }, wait);
      return;
    }
    lastFetch.current = Date.now();
    void fetchBadges();
  }, [fetchBadges]);
  const firstPath = useRef(true);
  useEffect(() => { if (firstPath.current) { firstPath.current = false; return; } refreshBadges(true); }, [pathname, refreshBadges]);
  useEffect(() => {
    const visible = () => { if (document.visibilityState === "visible") refreshBadges(); };
    const timer = setInterval(visible, 45_000);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    return () => { clearInterval(timer); if (trailing.current) { clearTimeout(trailing.current); trailing.current = null; } document.removeEventListener("visibilitychange", visible); window.removeEventListener("focus", visible); };
  }, [refreshBadges]);
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const drawerClose = useRef<HTMLButtonElement>(null);
  // Sidebar desktop disembunyikan? & grup menu mana yang dilipat? (bawaan: semuanya terbuka). Disimpan di cookie.
  const [collapsed, setCollapsed] = useState(initialNav.collapsed);
  const [closed, setClosed] = useState<NavGroupId[]>(initialNav.closedGroups);

  const persist = (c: boolean, g: NavGroupId[]) => writeNavPrefCookie({ collapsed: c, closedGroups: g });
  // Halaman tempat pengguna sengaja melipat sebuah grup (tidak disimpan): di halaman lain dalam grup itu, grup terbuka lagi agar butir aktif terlihat.
  const [pinnedAt, setPinnedAt] = useState<Partial<Record<NavGroupId, string>>>({});
  const toggleSidebar = () => { const c = !collapsed; setCollapsed(c); persist(c, closed); };

  // Ctrl/⌘+K membuka pencarian cepat dari halaman mana pun.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearchOpen(true); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Menu geser (ponsel): Esc menutup, dan fokus pindah ke tombol Tutup saat terbuka (pembaca layar/keyboard eksternal).
  useEffect(() => {
    if (!open) return;
    drawerClose.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const badgeOf = (href: string) => (href === "/obrolan" ? chat.totalUnread : pendingBadges.find((b) => b.href === href && b.count > 0)?.count ?? 0);

  const groups = NAV_GROUP_IDS
    .map((g) => ({ g, items: nav.filter((n) => n.group === g) }))
    .filter((x) => x.items.length > 0);
  const isActive = (href: string) => pathname === href || (href !== "/training" && pathname.startsWith(`${href}/`));

  const groupOpen = (g: NavGroupId, items: { href: string }[]) =>
    !NAV_GROUP_LABEL[g] || !closed.includes(g) || (items.some((i) => isActive(i.href)) && pinnedAt[g] !== pathname);
  function toggleGroup(g: NavGroupId, items: { href: string }[]) {
    if (groupOpen(g, items)) {
      const next = [...new Set([...closed, g])];
      setClosed(next); setPinnedAt({ ...pinnedAt, [g]: pathname }); persist(collapsed, next);
    } else {
      const next = closed.filter((x) => x !== g);
      setClosed(next); persist(collapsed, next);
    }
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-gradient-to-b from-maroon-900 to-maroon-950 text-white/80">
      <div className="flex items-center gap-3 px-5 py-5 max-lg:pt-[max(1.25rem,env(safe-area-inset-top))]">
        <Image src={company.logoUrl} alt="" width={40} height={40} unoptimized className="size-10 shrink-0 rounded-full bg-white object-contain p-0.5" />
        <div className="min-w-0 flex-1">
          <p title={company.name} className="break-words text-[13px] font-bold uppercase leading-tight text-white">{company.name}</p>
          <p className="mt-0.5 text-[11px] leading-snug text-white/65">Trilogika Internal Portal</p>
        </div>
        <button type="button" onClick={toggleSidebar} aria-label="Sembunyikan menu samping" title="Sembunyikan menu samping" className="hidden size-8 shrink-0 place-items-center rounded-md text-white/60 hover:bg-white/10 hover:text-white lg:grid">
          <PanelLeftClose className="size-[18px]" aria-hidden />
        </button>
      </div>
      <nav aria-label="Menu utama" className="nav-scroll flex-1 space-y-1.5 px-3 pb-6 pt-3">
        {groups.map(({ g, items }) => {
          const label = NAV_GROUP_LABEL[g];
          const open = groupOpen(g, items);
          const GroupIcon = GROUP_ICONS[g];
          // Jumlah yang menunggu pada seluruh butir di grup ini: tetap terlihat walau grup dilipat (lencana per butir hanya tampak saat grup terbuka).
          const groupBadge = items.reduce((n, i) => n + badgeOf(i.href), 0);
          return (
          <div key={g}>
            {label && (
              <button
                type="button" onClick={() => toggleGroup(g, items)} aria-expanded={open} aria-controls={`nav-group-${g}`}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/10 lg:py-2"
              >
                <GroupIcon className="size-[18px] shrink-0 text-white/80" aria-hidden />
                <span className="flex-1 text-left">{label}</span>
                {groupBadge > 0 && <span data-testid={`nav-group-badge-${g}`} className="rounded-full bg-white px-1.5 text-[11px] font-semibold leading-[18px] text-brand-700" aria-label={`${groupBadge} menunggu`}>{groupBadge > 99 ? "99+" : groupBadge}</span>}
                <ChevronDown className={cn("size-4 text-white/60 transition-transform duration-200 motion-reduce:transition-none", !open && "-rotate-90")} aria-hidden />
              </button>
            )}
            <div id={`nav-group-${g}`} inert={!open} className={cn("grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
            <div className={cn("min-h-0 space-y-0.5 overflow-hidden transition-[visibility] duration-0 motion-reduce:transition-none", open ? "visible" : "invisible delay-200", label && "ml-4 mt-0.5 border-l border-white/15 pl-2")}>
              {items.map((item) => {
                const Icon = ICONS[item.href] ?? FileText;
                // "/training" (Dashboard Training) hanya aktif pada halamannya sendiri, bukan pada seluruh anak rutenya.
                const active = isActive(item.href);
                const badge = badgeOf(item.href);
                return (
                  <Link
                    key={item.href} href={item.href} onClick={() => setOpen(false)} aria-current={active ? "page" : undefined}
                    className={cn("flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2", active ? "bg-white text-brand-700 shadow-sm" : "text-white/80 hover:bg-white/10 hover:text-white")}
                  >
                    <Icon className="size-[18px] shrink-0" />
                    <span className="flex-1">{item.label}</span>
                    {badge > 0 && <span className={cn("rounded-full px-1.5 text-[11px] font-semibold", active ? "bg-brand-600 text-white" : "bg-white text-brand-700")} aria-label={`${badge} menunggu`}>{badge}</span>}
                  </Link>
                );
              })}
            </div>
            </div>
          </div>
          );
        })}
      </nav>
      <div className="border-t border-white/10 px-5 py-4 text-xs text-white/60 max-lg:pb-[max(1rem,env(safe-area-inset-bottom))]">
        <p className="font-medium text-white/80">{company.name}</p>
        {version && <p>v{version}</p>}
      </div>
    </div>
  );

  const bell = (tone: "light" | "dark") => (
    <Link href="/notifikasi" aria-label={unread ? `Notifikasi, ${unread} belum dibaca` : "Notifikasi"} className={cn("relative grid size-11 place-items-center rounded-full lg:size-10", tone === "dark" ? "text-white hover:bg-white/10" : "text-ink-soft hover:bg-black/5")}>
      <Bell className="size-5" />
      {unread > 0 && <span className="absolute right-0.5 top-0.5 grid min-w-4 place-items-center rounded-full bg-brand-600 px-1 text-[10px] font-semibold leading-4 text-white ring-2 ring-white">{unread > 99 ? "99+" : unread}</span>}
    </Link>
  );

  const barItems = BOTTOM_PRIORITY.flatMap((h) => { const n = nav.find((x) => x.href === h); return n ? [n] : []; }).slice(0, 4);
  // Titik di "Menu" bila ada yang menunggu pada butir yang tidak tampil di bilah (mis. HR: lembur/lokasi/dokumen menunggu).
  const menuAttention = pendingBadges.some((b) => b.count > 0 && nav.some((n) => n.href === b.href) && !barItems.some((i) => i.href === b.href));

  return (
    <ToastProvider>
      <div className={cn("min-h-dvh lg:grid lg:transition-[grid-template-columns] lg:duration-200 motion-reduce:lg:transition-none", collapsed ? "lg:grid-cols-[0rem_1fr]" : "lg:grid-cols-[16rem_1fr]")}>
        <aside aria-hidden={collapsed || undefined} inert={collapsed} className="no-print sticky top-0 hidden h-screen overflow-hidden lg:block">{sidebar}</aside>

        <div className="min-w-0 lg:flex lg:flex-col">
        <div className="no-print sticky top-0 z-30 flex items-center gap-1 bg-maroon-900 pb-2 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.5rem,env(safe-area-inset-top))] text-white lg:hidden">
          <button type="button" aria-label="Buka menu" onClick={() => setOpen(true)} className="grid size-11 place-items-center rounded-full hover:bg-white/10"><Menu className="size-5" /></button>
          <span title={company.name} className="min-w-0 flex-1 break-words px-1 text-[13px] font-semibold leading-tight">{company.name}</span>
          <button type="button" aria-label="Cari" onClick={() => setSearchOpen(true)} className="grid size-11 place-items-center rounded-full hover:bg-white/10"><Search className="size-5" /></button>
          {bell("dark")}
          <UserMenu user={user} hasEmployee={hasEmployee} tone="dark" />
        </div>
        {open && (
          <div data-scroll-lock className="no-print fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
            <button type="button" aria-label="Tutup menu" className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
            <div className="relative h-full w-80 max-w-[88%] overscroll-contain shadow-2xl">
              <button ref={drawerClose} type="button" aria-label="Tutup" onClick={() => setOpen(false)} className="absolute right-2 top-[max(0.5rem,env(safe-area-inset-top))] z-10 grid size-11 place-items-center rounded-md text-white hover:bg-white/10"><X className="size-5" /></button>
              {sidebar}
            </div>
          </div>
        )}

        <header className="no-print sticky top-0 z-30 hidden h-16 items-center gap-3 border-b border-line bg-white/95 px-6 backdrop-blur lg:flex xl:px-8">
          {collapsed && (
            <button type="button" onClick={toggleSidebar} aria-label="Tampilkan menu samping" title="Tampilkan menu samping" className="grid size-9 shrink-0 place-items-center rounded-md border border-line bg-white text-ink-soft shadow-sm hover:bg-canvas">
              <PanelLeftOpen className="size-[18px]" aria-hidden />
            </button>
          )}
          <button type="button" onClick={() => setSearchOpen(true)} aria-label="Cari program, proyek, atau menu" className="flex h-10 w-full max-w-xl items-center gap-3 rounded-full border border-line bg-canvas px-4 text-left text-sm text-muted hover:border-brand-200 hover:bg-white">
            <Search className="size-[18px] shrink-0" aria-hidden />
            <span className="flex-1 truncate">Cari program, proyek, atau menu…</span>
            <kbd className="hidden rounded border border-line bg-white px-1.5 py-0.5 text-[11px] text-muted xl:block">Ctrl K</kbd>
          </button>
          <div className="flex-1" />
          {bell("light")}
          <UserMenu user={user} hasEmployee={hasEmployee} />
        </header>

        <main className="min-w-0 pb-[calc(var(--bottom-nav-h)+1.5rem)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-5 sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] lg:px-8 lg:pb-8 lg:pt-8">
          {user.isDemo && (
            <div role="note" className="no-print mb-5 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              <p><strong>Akun demonstrasi — hanya untuk pengujian.</strong> Data di sini fiktif dan tidak boleh dipakai untuk operasional.</p>
            </div>
          )}
          {children}
        </main>
        </div>
        <nav aria-label="Navigasi cepat" className="bottom-nav no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] shadow-[0_-1px_8px_rgb(0_0_0/0.06)] backdrop-blur lg:hidden">
          <ul className="grid" style={{ gridTemplateColumns: `repeat(${barItems.length + 1}, minmax(0, 1fr))` }}>
            {barItems.map((item) => {
              const Icon = ICONS[item.href] ?? FileText;
              const active = isActive(item.href);
              const badge = badgeOf(item.href);
              return (
                <li key={item.href}>
                  <Link href={item.href} aria-current={active ? "page" : undefined} aria-label={badge ? `${item.label}, ${badge} menunggu` : item.label}
                    className={cn("relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium leading-none transition-colors", active ? "text-brand-700" : "text-muted active:bg-black/5")}>
                    {active && <span aria-hidden className="absolute inset-x-5 top-0 h-0.5 rounded-b bg-brand-600" />}
                    <span className="relative">
                      <Icon className="size-[22px]" />
                      {badge > 0 && <span aria-hidden className="absolute -right-2.5 -top-1.5 grid min-w-4 place-items-center rounded-full bg-brand-600 px-1 text-[10px] font-semibold leading-4 text-white ring-2 ring-white">{badge > 99 ? "99+" : badge}</span>}
                    </span>
                    <span>{BOTTOM_LABEL[item.href] ?? item.label}</span>
                  </Link>
                </li>
              );
            })}
            <li>
              <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={menuAttention ? "Menu, ada yang menunggu" : "Menu"}
                className="relative flex h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium leading-none text-muted active:bg-black/5">
                <span className="relative">
                  <Menu className="size-[22px]" />
                  {menuAttention && <span aria-hidden className="absolute -right-1.5 -top-1 size-2.5 rounded-full bg-brand-600 ring-2 ring-white" />}
                </span>
                <span>Menu</span>
              </button>
            </li>
          </ul>
        </nav>
        <PushAutoRegister email={user.email} />
        <CommandPalette open={searchOpen} onClose={() => setSearchOpen(false)} nav={nav} canSearchProjects={canSearchProjects} />
      </div>
    </ToastProvider>
  );
}


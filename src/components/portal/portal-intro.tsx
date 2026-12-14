import { CalendarDays } from "lucide-react";
import { formatDateShort, formatDateWithDay } from "@/lib/format";
import type { BannerDto } from "@/server/services/announcement";
import { HeroBanner } from "./hero-banner";

/** Sapaan + tanggal (WIB) + banner (pesan Direktur atau bawaan). `action` = tombol ubah pesan (hanya Direktur). */
export function PortalIntro({ name, today, subtitle, logoUrl, banner, brandName, action }: { name: string; today: string; subtitle: string; logoUrl: string; banner: BannerDto; brandName: string; action?: React.ReactNode }) {
  const first = name.trim().split(/\s+/)[0] ?? name;
  const caption = banner.isDefault ? brandName : `Pesan dari ${banner.postedByName ?? "Direktur"}${banner.postedAt ? ` · ${formatDateShort(banner.postedAt.slice(0, 10))}` : ""}${banner.expiresAt ? ` · tampil sampai ${formatDateShort(banner.expiresAt)}` : ""}`;
  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-[28px]">Selamat datang, {first}!</h1>
          <p className="mt-1 hidden text-sm text-muted sm:block">{subtitle}</p>
        </div>
        <p className="hidden items-center gap-3 rounded-xl border border-line bg-white px-3 py-2 text-sm shadow-sm sm:inline-flex sm:px-4 sm:py-2.5">
          <span aria-hidden className="grid size-9 place-items-center rounded-lg bg-brand-50 text-brand-600"><CalendarDays className="size-5" /></span>
          <span className="font-medium text-ink-soft">{formatDateWithDay(today)}</span>
        </p>
      </div>
      <HeroBanner title={banner.title} body={banner.body} caption={caption} logoUrl={logoUrl} action={action} />
    </div>
  );
}

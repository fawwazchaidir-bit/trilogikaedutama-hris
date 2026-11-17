"use client";
import { useState } from "react";
import { cn } from "@/lib/cn";

/** Inisial untuk avatar tanpa foto: huruf pertama nama depan + huruf pertama nama belakang ("Budi Santoso" → "BS"). */
export const initialsOf = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1]![0]! : "")).toUpperCase();
};

const SIZES = { sm: "size-8 text-xs", md: "size-9 text-sm", lg: "size-16 text-xl", xl: "size-24 text-3xl" } as const;

/**
 * Avatar bulat: foto profil bila ada, selain itu inisial. Foto yang gagal dimuat (berkas dihapus/jaringan) otomatis kembali ke inisial.
 * Dekoratif (aria-hidden): nama orangnya selalu tertulis di dekatnya.
 */
export function Avatar({ name, photoUrl, size = "md", className }: { name: string; photoUrl?: string | null; size?: keyof typeof SIZES; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const show = !!photoUrl && failed !== photoUrl;
  return (
    <span aria-hidden data-testid="avatar" data-has-photo={show ? "true" : "false"} className={cn("relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-brand-600 font-semibold text-white", SIZES[size], className)}>
      {show
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photoUrl!} alt="" loading="lazy" draggable={false} onError={() => setFailed(photoUrl!)} className="size-full object-cover" />
        : initialsOf(name)}
    </span>
  );
}

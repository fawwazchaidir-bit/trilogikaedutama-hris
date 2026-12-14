"use client";
import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/cn";

const MENU_WIDTH = 208; // = w-52

/** Menu aksi sederhana (klik di luar / Esc menutup). Item `danger` bernada merah. */
export function Menu({ items, label = "Aksi", up = false, align = "right", compact = false }: {
  label?: string;
  /** Sisi pilihan tempat daftar menu menempel pada tombolnya: "right" = daftar melebar ke kiri (bawaan); "left" = melebar ke kanan. Saat dibuka, sisi dibalik otomatis bila ruangnya tidak cukup (tombol tidak harus di tepi layar: mis. di samping gelembung pendek). */
  align?: "left" | "right";
  /** Tombol ringkas tanpa bingkai (mis. aksi pesan obrolan). */
  compact?: boolean;
  /** Paksa buka ke atas. Tanpa ini arah dipilih otomatis saat dibuka: ke bawah, kecuali ruang di bawah tidak cukup dan di atas lebih lega (batas = elemen leluhur `data-menu-boundary`, bila ada; jika tidak, layar). */
  up?: boolean;
  items: ({ label: string; onSelect?: () => void; href?: string; danger?: boolean; download?: boolean; hidden?: boolean } | "sep")[];
}) {
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const [side, setSide] = useState<"left" | "right">(align);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const visible = items.filter((i) => i === "sep" || !i.hidden);
  function toggle() {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const box = btnRef.current.closest("[data-menu-boundary]")?.getBoundingClientRect();
      const below = (box?.bottom ?? window.innerHeight) - r.bottom, above = r.top - (box?.top ?? 0);
      setFlip(below < visible.length * 44 + 16 && above > below);
      // Daftar selebar w-52 (208px): tempelkan ke sisi yang muat dalam batas; bila keduanya tidak muat, pilih yang lebih lega.
      const left = box?.left ?? 0, right = box?.right ?? window.innerWidth;
      const roomLeftward = r.right - left, roomRightward = right - r.left;   // ruang bila daftar melebar ke kiri / ke kanan
      const fits = (room: number) => room >= MENU_WIDTH;
      setSide(align === "right" ? (fits(roomLeftward) || !(fits(roomRightward) || roomRightward > roomLeftward) ? "right" : "left")
        : (fits(roomRightward) || !(fits(roomLeftward) || roomLeftward > roomRightward) ? "left" : "right"));
    }
    setOpen((o) => !o);
  }
  const cls = "block w-full px-3 py-2 text-left text-sm hover:bg-canvas max-sm:py-3";
  return (
    <div ref={ref} className="relative inline-block">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={toggle} ref={btnRef}
        className={cn("inline-flex items-center justify-center rounded-md text-ink-soft hover:bg-canvas", compact ? "size-8 max-sm:size-9" : "size-8 border border-line bg-white max-sm:size-11")}>
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <div role="menu" className={cn("absolute z-30 w-52 overflow-hidden rounded-md border border-line bg-white py-1 shadow-lg", side === "left" ? "left-0" : "right-0", up || flip ? "bottom-full mb-1" : "mt-1")}>
          {visible.map((it, i) =>
            it === "sep" ? <hr key={i} className="my-1 border-line" /> : it.href ? (
              <a key={i} role="menuitem" href={it.href} {...(it.download ? { download: true } : {})} className={cn(cls, it.danger && "text-brand-700")} onClick={() => setOpen(false)}>{it.label}</a>
            ) : (
              <button key={i} type="button" role="menuitem" className={cn(cls, it.danger && "text-brand-700")} onClick={() => { setOpen(false); it.onSelect?.(); }}>{it.label}</button>
            ))}
        </div>
      )}
    </div>
  );
}

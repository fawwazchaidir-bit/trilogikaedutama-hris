"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/**
 * Pembungkus tabel dengan geser horizontal yang selalu terjangkau.
 *
 * Masalah: pada daftar panjang yang lebih lebar dari layar, batang geser horizontal bawaan berada di DASAR tabel — pengguna harus menggulir sampai ke bawah daftar
 * hanya untuk dapat menggeser ke kiri/kanan. Di sini batang geser kedua (proxy) ditempelkan di tepi bawah layar selama tabelnya masih terlihat (`position: sticky`),
 * tersinkron dua arah dengan tabel; batang geser bawaan disembunyikan saat proxy aktif sehingga tidak ada dua batang. Bila tabel muat, proxy tersembunyi dan
 * perilaku tidak berubah. Tanpa JavaScript, tabel tetap dapat digeser dengan batang bawaannya.
 *
 * Murni DOM (tanpa state React): ukuran diamati dengan ResizeObserver pada kotak dan tabelnya.
 */
export function HScroll({ children, className, bar = true }: { children: React.ReactNode; className?: string; bar?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const proxy = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current, p = proxy.current, sp = spacer.current;
    if (!bar || !el || !p || !sp) return;
    const measure = () => {
      const over = el.scrollWidth - el.clientWidth > 1;
      p.hidden = !over;
      if (over) el.setAttribute("data-hscroll", "proxy"); else el.removeAttribute("data-hscroll");
      sp.style.width = `${el.scrollWidth}px`;
      if (over && Math.abs(p.scrollLeft - el.scrollLeft) > 0.5) p.scrollLeft = el.scrollLeft;
    };
    // Menyetel scrollLeft hanya bila berbeda (> 0,5 px) sehingga dua penyimak tidak saling memantul.
    const fromBox = () => { if (Math.abs(p.scrollLeft - el.scrollLeft) > 0.5) p.scrollLeft = el.scrollLeft; };
    const fromProxy = () => { if (Math.abs(p.scrollLeft - el.scrollLeft) > 0.5) el.scrollLeft = p.scrollLeft; };
    el.addEventListener("scroll", fromBox, { passive: true });
    p.addEventListener("scroll", fromProxy, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    measure();
    return () => {
      el.removeEventListener("scroll", fromBox);
      p.removeEventListener("scroll", fromProxy);
      ro?.disconnect();
      el.removeAttribute("data-hscroll");
    };
  }, [bar]);

  return (
    <div className="relative min-w-0">
      <div ref={box} className={cn("overflow-x-auto", className)}>{children}</div>
      {bar && (
        <div ref={proxy} hidden aria-hidden="true" data-testid="hscroll-bar" className="no-print sticky bottom-[var(--bottom-nav-h)] z-10 overflow-x-auto overflow-y-hidden bg-white/95">
          <div ref={spacer} className="h-px" />
        </div>
      )}
    </div>
  );
}

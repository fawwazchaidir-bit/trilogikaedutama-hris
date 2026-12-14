import { cn } from "@/lib/cn";
import { HScroll } from "./table-scroll";

/**
 * Pembungkus tabel responsif: scroll horizontal di layar sempit tanpa memecah layout halaman. Batang geser horizontalnya menempel di tepi bawah layar selama
 * tabel masih terlihat (tidak hanya di dasar tabel), lihat `HScroll`. `bar={false}` untuk tabel yang sudah dibatasi tingginya sendiri.
 */
export function TableWrap({ children, className, bar = true }: { children: React.ReactNode; className?: string; bar?: boolean }) {
  return <HScroll className={className} bar={bar}>{children}</HScroll>;
}

/**
 * `stack`: di ponsel (< sm) tiap baris tampil sebagai KARTU (judul penuh, lalu isian pendek berpasangan 2 kolom dengan label kecil di atas nilai) alih-alih tabel yang harus digeser ke samping; kolom di kanan layar tidak lagi tersembunyi.
 * Pakai bersama `<Tr>` dan `<Td label="Judul kolom">` (sel judul kartu: `primary`, teks panjang: `long`, sel tombol: `actions`). Di ≥ sm tabel tampil seperti biasa. Pakai untuk daftar yang dibaca per baris;
 * matriks lebar (rekap per tanggal, dst.) tetap tabel biasa. Aturan CSS-nya di globals.css.
 */
export function Table({ children, className, stack = false }: { children: React.ReactNode; className?: string; stack?: boolean }) {
  return <table {...(stack ? { "data-stack": "", role: "table" } : {})} className={cn("w-full min-w-max border-collapse text-sm", stack && "max-sm:min-w-0", className)}>{children}</table>;
}

/** Baris tabel. Peran ARIA eksplisit agar baris tetap dikenali pembaca layar saat tabel ditampilkan sebagai kartu (display ≠ table). */
export function Tr({ children, className }: { children: React.ReactNode; className?: string }) {
  return <tr role="row" className={className}>{children}</tr>;
}

export function Th({ children, className, align = "left" }: { children?: React.ReactNode; className?: string; align?: "left" | "right" | "center" }) {
  return (
    <th scope="col" role="columnheader" className={cn(
      "whitespace-nowrap border-b border-line bg-canvas/70 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted",
      align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left", className,
    )}>
      {children}
    </th>
  );
}

export function Td({ children, className, align = "left", mono, label, primary, actions, long }: {
  children?: React.ReactNode; className?: string; align?: "left" | "right" | "center"; mono?: boolean;
  /** Judul kolom yang tampil di atas nilai ketika tabel `stack` ditampilkan sebagai kartu (ponsel). */
  label?: string;
  /** Sel judul kartu (mis. nama) pada tabel `stack`: tampil di atas kartu tanpa label. */
  primary?: boolean;
  /** Sel tombol aksi pada tabel `stack`: dirata-kiri di dasar kartu tanpa label. */
  actions?: boolean;
  /** Teks panjang (alasan, perihal, keterangan): pada kartu tampil selebar penuh di bawah labelnya. */
  long?: boolean;
}) {
  const stacked = label !== undefined || primary || actions;
  return (
    <td
      {...(stacked ? { role: "cell" } : {})}
      {...(label !== undefined ? { "data-label": label } : actions || primary ? { "data-label": "" } : {})}
      {...(primary ? { "data-primary": "" } : {})}
      {...(actions ? { "data-actions": "" } : {})}
      {...(long ? { "data-long": "" } : {})}
      className={cn(
        "border-b border-line/70 px-4 py-3 align-top",
        align === "right" ? "text-right tabular" : align === "center" ? "text-center" : "text-left",
        mono && "font-mono text-[13px]", className,
      )}
    >
      {children}
    </td>
  );
}

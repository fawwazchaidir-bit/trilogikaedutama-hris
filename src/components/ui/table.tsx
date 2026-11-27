import { cn } from "@/lib/cn";
import { HScroll } from "./table-scroll";

/**
 * Pembungkus tabel responsif: scroll horizontal di layar sempit tanpa memecah layout halaman. Batang geser horizontalnya menempel di tepi bawah layar selama
 * tabel masih terlihat (tidak hanya di dasar tabel), lihat `HScroll`. `bar={false}` untuk tabel yang sudah dibatasi tingginya sendiri.
 */
export function TableWrap({ children, className, bar = true }: { children: React.ReactNode; className?: string; bar?: boolean }) {
  return <HScroll className={className} bar={bar}>{children}</HScroll>;
}

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return <table className={cn("w-full min-w-max border-collapse text-sm", className)}>{children}</table>;
}

export function Th({ children, className, align = "left" }: { children?: React.ReactNode; className?: string; align?: "left" | "right" | "center" }) {
  return (
    <th scope="col" className={cn(
      "whitespace-nowrap border-b border-line bg-canvas/70 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted",
      align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left", className,
    )}>
      {children}
    </th>
  );
}

export function Td({ children, className, align = "left", mono }: { children?: React.ReactNode; className?: string; align?: "left" | "right" | "center"; mono?: boolean }) {
  return (
    <td className={cn(
      "border-b border-line/70 px-4 py-3 align-top",
      align === "right" ? "text-right tabular" : align === "center" ? "text-center" : "text-left",
      mono && "font-mono text-[13px]", className,
    )}>
      {children}
    </td>
  );
}

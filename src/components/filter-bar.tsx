import Link from "next/link";
import { Button } from "@/components/ui/button";
import { controlClass } from "@/components/ui/styles";

/**
 * Bilah filter berbasis URL (form GET): hasil dapat di-bookmark/dibagikan, dan halaman tetap server-rendered.
 * Satu baris di atas konten yang dicakupnya. Di ponsel: grid 2 kolom (isian pertama selebar penuh), tiap kontrol selebar kolomnya, tombol selebar layar.
 */
export function FilterBar({ action, children, resetHref }: { action: string; children: React.ReactNode; resetHref: string }) {
  return (
    <form method="get" action={action} className="mb-5 grid grid-cols-2 gap-3 rounded-lg border border-line bg-surface p-3 shadow-sm sm:flex sm:flex-wrap sm:items-end sm:p-4">
      {children}
      <div className="col-span-2 flex gap-2 sm:col-span-1">
        <Button type="submit" variant="primary" size="sm" className="h-9 max-sm:flex-1">Terapkan</Button>
        <Link href={resetHref} className="inline-flex h-9 items-center justify-center rounded-md border border-line bg-white px-3 text-sm hover:bg-canvas max-sm:min-h-10 max-sm:flex-1">Reset</Link>
      </div>
    </form>
  );
}

export function FilterField({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 text-xs font-medium text-muted max-sm:min-w-0 max-sm:first:col-span-2 max-sm:*:w-full ${className ?? ""}`}>
      {label}
      {children}
    </label>
  );
}

export const filterInput = controlClass;

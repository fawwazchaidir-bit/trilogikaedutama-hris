import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Trilogika Internal Portal", template: "%s · Trilogika Internal Portal" },
  description: "Trilogika Internal Portal — HRIS (karyawan, absensi, penggajian, surat tugas, dokumen) dan Training & Operations (proyek, tugas, jadwal) Trilogika Edutama",
  robots: { index: false, follow: false },
};

/**
 * `viewportFit: "cover"` membuat `env(safe-area-inset-*)` bernilai di perangkat berponi (landscape/PWA); bilah atas, bilah bawah, dan konten sudah memakainya.
 * Zoom cubit sengaja TIDAK dikunci (aksesibilitas). Warna tema = maroon bilah atas, sehingga bilah alamat Chrome Android menyatu dengan portal.
 */
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#4d0c17" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="min-h-full">{children}</body>
    </html>
  );
}

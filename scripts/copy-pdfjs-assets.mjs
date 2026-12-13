#!/usr/bin/env node
/**
 * Menyalin aset runtime pdf.js ke public/pdfjs/ agar tersaji sama-origin (CSP `connect-src 'self'` tetap cukup):
 *  - wasm/            dekoder gambar (JBIG2, JPEG2000, ICC) beserta fallback JS-nya. Tanpa ini PDF PINDAIAN hitam-putih (CCITT G4/JBIG2/JPX) tergambar putih kosong
 *                     tanpa pesan galat ("Ensure that the wasmUrl API parameter is provided").
 *  - standard_fonts/  14 font standar PDF (Helvetica, Times, Courier, ...) untuk PDF yang tidak menyematkan fontnya.
 * Dijalankan di awal `npm run build` dan `npm run dev` (BUKAN `postinstall`: Dockerfile menjalankan `npm ci` sebelum folder scripts/ disalin).
 * Hasil salinan diabaikan git (mengikuti versi paket pdfjs-dist).
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = join(root, "node_modules", "pdfjs-dist");
const out = join(root, "public", "pdfjs");

if (!existsSync(pkg)) {
  console.error("copy-pdfjs-assets: node_modules/pdfjs-dist tidak ditemukan — jalankan `npm ci` dulu.");
  process.exit(1);
}
rmSync(out, { recursive: true, force: true }); // buang salinan versi lama
mkdirSync(out, { recursive: true });
for (const dir of ["wasm", "standard_fonts"]) {
  const src = join(pkg, dir);
  if (!existsSync(src)) { console.error(`copy-pdfjs-assets: ${src} tidak ada (versi pdfjs-dist berubah?).`); process.exit(1); }
  cpSync(src, join(out, dir), { recursive: true });
}
console.log("copy-pdfjs-assets: public/pdfjs/{wasm,standard_fonts} siap.");

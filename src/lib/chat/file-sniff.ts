/**
 * Pemeriksa lampiran BERKAS di Obrolan (murni, tanpa basis data). Jenis ditentukan dari ISI berkas — bukan ekstensi atau Content-Type kiriman klien.
 * Diizinkan: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx) berformat OOXML TANPA makro, serta CSV dan TXT (teks UTF-8).
 * Ditolak: yang bisa dieksekusi, arsip (ZIP/RAR/7z), SVG/HTML/skrip, Office lama (.doc/.xls/.ppt) dan berformat makro (.docm/.xlsm/.pptm), serta yang rusak.
 */
import { unzipSync } from "fflate";

export const CHAT_FILE_MAX_BYTES = 5 * 1024 * 1024;

export interface ChatFileType { mime: string; ext: "pdf" | "docx" | "xlsx" | "pptx" | "csv" | "txt" }

export const CHAT_FILE_MIMES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/csv",
  "text/plain",
] as const;

const OOXML: { ext: "docx" | "xlsx" | "pptx"; mime: string; part: string }[] = [
  { ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", part: "word/document.xml" },
  { ext: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", part: "xl/workbook.xml" },
  { ext: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", part: "ppt/presentation.xml" },
];

const MAX_ZIP_ENTRIES = 5_000;
const MAX_ZIP_UNPACKED = 200 * 1024 * 1024;   // jumlah ukuran asli menurut daftar isi (hanya untuk menolak bom arsip; isi lain tidak pernah diekstrak)
const MAX_CONTENT_TYPES = 1024 * 1024;

const isPdf = (b: Uint8Array) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d;
const isZip = (b: Uint8Array) => b.length > 30 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

function sniffOoxml(bytes: Uint8Array): ChatFileType | null {
  const names: string[] = [];
  let unpacked = 0;
  try {
    // filter → false: hanya mendaftar isi (tanpa mengekstrak apa pun).
    unzipSync(bytes, { filter: (f) => { names.push(f.name); unpacked += f.originalSize; return false; } });
    if (names.length === 0 || names.length > MAX_ZIP_ENTRIES || unpacked > MAX_ZIP_UNPACKED) return null;
    if (names.some((n) => /(^|\/)vbaProject\.bin$/i.test(n) || /\.(exe|dll|bat|cmd|com|scr|js|vbs|ps1|sh|html?|svg)$/i.test(n))) return null;
    if (!names.includes("[Content_Types].xml")) return null;
    const hit = OOXML.find((o) => names.includes(o.part));
    if (!hit) return null;
    // Daftar tipe konten hanya satu berkas kecil: dibaca untuk memastikan BUKAN format makro (macroEnabled).
    const out = unzipSync(bytes, { filter: (f) => f.name === "[Content_Types].xml" && f.originalSize <= MAX_CONTENT_TYPES });
    const ct = out["[Content_Types].xml"];
    if (!ct) return null;
    const xml = new TextDecoder("utf-8").decode(ct);
    if (/macroEnabled|vbaProject/i.test(xml)) return null;
    if (!xml.includes(hit.part.startsWith("word/") ? "wordprocessingml" : hit.part.startsWith("xl/") ? "spreadsheetml" : "presentationml")) return null;
    return { mime: hit.mime, ext: hit.ext };
  } catch {
    return null;
  }
}

/** Teks polos UTF-8 sah: tanpa byte NUL / karakter kontrol selain tab, CR, LF. */
function isCleanUtf8(bytes: Uint8Array): boolean {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return false; }
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text);
}

const extOf = (name: string): string => (/\.([A-Za-z0-9]{1,8})$/.exec(name.trim())?.[1] ?? "").toLowerCase();

/** Jenis berkas dari isinya; null = tidak diizinkan. `fileName` hanya dipakai untuk membedakan CSV/TXT (teks tidak punya tanda byte). */
export function sniffChatFile(bytes: Uint8Array, fileName: string): ChatFileType | null {
  if (bytes.byteLength === 0) return null;
  if (isPdf(bytes)) return { mime: "application/pdf", ext: "pdf" };
  if (isZip(bytes)) return sniffOoxml(bytes);
  const ext = extOf(fileName);
  if ((ext === "csv" || ext === "txt") && isCleanUtf8(bytes)) return ext === "csv" ? { mime: "text/csv", ext: "csv" } : { mime: "text/plain", ext: "txt" };
  return null;
}

/** Nama tampil yang aman: tanpa jalur folder dan karakter kontrol/pemisah, maks. 100 karakter, ekstensi dipertahankan. */
export function displayFileName(name: string, ext: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "").normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, "")   // karakter kontrol dan pembalik arah teks (spoofing "…gpj.exe")
    .replace(/["<>:|?*]+/g, " ")                                            // tak lazim di nama berkas
    .replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  const stem = base.replace(/\.[A-Za-z0-9]{1,8}$/, "").trim().slice(0, 90) || "berkas";
  return `${stem}.${ext}`;
}

export const CHAT_FILE_LABEL: Record<ChatFileType["ext"], string> = { pdf: "PDF", docx: "Word", xlsx: "Excel", pptx: "PowerPoint", csv: "CSV", txt: "Teks" };

import "server-only";
import { Font, renderToBuffer } from "@react-pdf/renderer";
import QRCode from "qrcode";
import type { DocFrame } from "@/lib/documents/frame";
import { FOOTER_FONTS } from "@/lib/documents/footer";
import { DocumentPdf } from "./DocumentPdf";
import { stampInk } from "./stamp-ink";

/** Render PDF dokumen dari bingkai + isi. QR dibuat dari `frame.verify.url` (tautan verifikasi publik). */
export async function renderDocumentPdf(frame: DocFrame): Promise<Buffer> {
  // Teks kaki halaman dibuat saat pemenggalan halaman (prop `render`), setelah fase pemuatan font: tanpa pramuat, font terdaftar diabaikan dan teksnya jatuh ke Helvetica bawaan.
  const ft = frame.footer;
  await Font.load({ fontFamily: FOOTER_FONTS[ft.fontKey].family, fontWeight: ft.bold ? 700 : 400, fontStyle: ft.italic ? "italic" : "normal" });
  const qr = frame.verify ? await QRCode.toDataURL(frame.verify.url, { margin: 0, width: 300, errorCorrectionLevel: "M" }) : null;
  // Cap dicetak di atas tanda tangan: cap berlatar putih diubah agar transparan supaya tidak menutupi tanda tangan (draf/penandatangan eksternal tidak memakai gambar).
  const signatories = frame.draft ? frame.signatories : await Promise.all(frame.signatories.map(async (sg) => (sg.stamp && !sg.external ? { ...sg, stamp: await stampInk(sg.stamp) } : sg)));
  return renderToBuffer(<DocumentPdf frame={{ ...frame, signatories }} qrDataUrl={qr} />);
}

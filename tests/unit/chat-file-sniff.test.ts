import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { displayFileName, sniffChatFile } from "@/lib/chat/file-sniff";

const ct = (kind: "wordprocessingml" | "spreadsheetml" | "presentationml", macro = false) =>
  `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/x" ContentType="application/vnd.openxmlformats-officedocument.${kind}.document.main+xml${macro ? "" : ""}"/>${macro ? '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Override PartName="/y" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/>' : ""}</Types>`;
const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
const docx = () => zip({ "[Content_Types].xml": ct("wordprocessingml"), "word/document.xml": "<w:document/>" });
const xlsx = () => zip({ "[Content_Types].xml": ct("spreadsheetml"), "xl/workbook.xml": "<workbook/>" });
const pptx = () => zip({ "[Content_Types].xml": ct("presentationml"), "ppt/presentation.xml": "<p:presentation/>" });
const pdf = () => new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");
const txt = (s: string) => new TextEncoder().encode(s);

describe("sniffChatFile", () => {
  it("menerima PDF, docx, xlsx, pptx dari ISI (nama berkas tidak menentukan)", () => {
    expect(sniffChatFile(pdf(), "apa-saja.bin")).toMatchObject({ ext: "pdf", mime: "application/pdf" });
    expect(sniffChatFile(docx(), "x.pdf")).toMatchObject({ ext: "docx" });
    expect(sniffChatFile(xlsx(), "x")).toMatchObject({ ext: "xlsx" });
    expect(sniffChatFile(pptx(), "x.txt")).toMatchObject({ ext: "pptx" });
  });
  it("menerima CSV dan TXT UTF-8 bersih hanya bila ekstensinya csv/txt", () => {
    expect(sniffChatFile(txt("nama,nilai\nAyu,10\n"), "data.CSV")).toMatchObject({ ext: "csv", mime: "text/csv" });
    expect(sniffChatFile(txt("catatan rapat — éü\n"), "catatan.txt")).toMatchObject({ ext: "txt" });
    expect(sniffChatFile(txt("nama,nilai"), "data.exe")).toBeNull();
    expect(sniffChatFile(txt("halo"), "tanpa-ekstensi")).toBeNull();
  });
  it("menolak biner yang menyamar sebagai teks (NUL / kontrol / UTF-8 tidak sah)", () => {
    expect(sniffChatFile(new Uint8Array([0x61, 0x00, 0x62]), "a.txt")).toBeNull();
    expect(sniffChatFile(new Uint8Array([0x61, 0x1b, 0x62]), "a.csv")).toBeNull();
    expect(sniffChatFile(new Uint8Array([0xff, 0xfe, 0xfd]), "a.txt")).toBeNull();
  });
  it("menolak Office berformat makro, ZIP biasa, dan paket tanpa bagian utama", () => {
    expect(sniffChatFile(zip({ "[Content_Types].xml": ct("spreadsheetml", true), "xl/workbook.xml": "<workbook/>" }), "m.xlsx")).toBeNull();
    expect(sniffChatFile(zip({ "[Content_Types].xml": ct("wordprocessingml"), "word/document.xml": "<d/>", "word/vbaProject.bin": "MZ" }), "m.docx")).toBeNull();
    expect(sniffChatFile(zip({ "a.txt": "isi" }), "arsip.zip")).toBeNull();
    expect(sniffChatFile(zip({ "[Content_Types].xml": ct("wordprocessingml") }), "kosong.docx")).toBeNull();
    expect(sniffChatFile(zip({ "[Content_Types].xml": ct("wordprocessingml"), "word/document.xml": "<d/>", "evil.html": "<script/>" }), "x.docx")).toBeNull();
  });
  it("menolak yang dapat dieksekusi, SVG/HTML, Office lama, kosong, dan rusak", () => {
    expect(sniffChatFile(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]), "a.exe")).toBeNull();                 // MZ
    expect(sniffChatFile(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02]), "a.txt")).toBeNull();                 // ELF + NUL-ish
    expect(sniffChatFile(txt('<svg xmlns="http://www.w3.org/2000/svg"/>'), "a.svg")).toBeNull();
    expect(sniffChatFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), "lama.doc")).toBeNull();
    expect(sniffChatFile(new Uint8Array(0), "kosong.pdf")).toBeNull();
    const broken = docx().slice(0, 40);
    expect(sniffChatFile(broken, "rusak.docx")).toBeNull();
  });
});

describe("displayFileName", () => {
  it("membuang jalur folder, karakter kontrol, pembalik arah teks; memaksa ekstensi hasil deteksi", () => {
    expect(displayFileName("C:\\Users\\a\\Laporan Q3.docx", "docx")).toBe("Laporan Q3.docx");
    expect(displayFileName("../../etc/passwd", "txt")).toBe("passwd.txt");
    expect(displayFileName("fatura\u202Egpj.exe", "pdf")).toBe("faturagpj.pdf");
    expect(displayFileName("   ", "pdf")).toBe("berkas.pdf");
    expect(displayFileName(`${"a".repeat(300)}.pdf`, "pdf").length).toBeLessThanOrEqual(100);
    expect(displayFileName('a"b<c>.xlsx', "xlsx")).toBe("a b c.xlsx");
  });
});

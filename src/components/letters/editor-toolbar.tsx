"use client";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, BetweenHorizontalStart, BetweenVerticalStart, Bold, Indent, Italic, List, ListOrdered, Minus, Redo2, Rows3, SeparatorHorizontal, Table2, TableCellsMerge, TableCellsSplit, Underline, Undo2, Columns3, Trash2, ListTree } from "lucide-react";
import { selectedRect } from "@tiptap/pm/tables";
import { widthsAfterDelete, widthsAfterInsert } from "@/lib/documents/table-ops";
import { cn } from "@/lib/cn";

function Btn({ on, active, disabled, label, children }: { on: () => void; active?: boolean; disabled?: boolean; label: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={on} disabled={disabled} aria-label={label} title={label} aria-pressed={active}
      className={cn("inline-flex size-8 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-black/5 disabled:opacity-35", active && "bg-brand-100 text-brand-700")}>
      {children}
    </button>
  );
}
const Sep = () => <span className="mx-1 h-5 w-px bg-line" aria-hidden />;
/** Ikon baris/kolom dengan tanda minus kecil (hapus). */
const Minused = ({ children }: { children: React.ReactNode }) => <span className="relative inline-flex">{children}<Minus className="absolute -bottom-1 -right-1.5 size-3 rounded-full bg-white text-red-600" strokeWidth={3} aria-hidden /></span>;

/** Letak kursor/seleksi dalam tabel: jumlah kolom, rentang kolom terpilih (`right` eksklusif), dan lebar kolom kustom (persen) bila ada. */
function tableInfo(editor: Editor): { cols: number; left: number; right: number; widths: number[] | null } | null {
  if (!editor.isActive("table")) return null;
  try { const r = selectedRect(editor.state); return { cols: r.map.width, left: r.left, right: r.right, widths: (editor.getAttributes("table").colWidths as number[] | null) ?? null }; }
  catch { return null; }
}
/** Sisip kolom lalu jaga lebar kustom (kolom acuan dibelah dua); tabel berlebar rata tetap rata. */
function insertColumn(editor: Editor, side: "before" | "after") {
  const info = tableInfo(editor);
  const ok = side === "after" ? editor.chain().focus().addColumnAfter().run() : editor.chain().focus().addColumnBefore().run();
  if (!ok || !info?.widths) return;
  editor.chain().updateAttributes("table", { colWidths: widthsAfterInsert(info.widths, info.cols, side === "after" ? info.right - 1 : info.left) }).run();
}
/** Hapus kolom terpilih lalu skala ulang lebar kustom sisanya ke 100%. */
function deleteColumn(editor: Editor) {
  const info = tableInfo(editor);
  const ok = editor.chain().focus().deleteColumn().run();
  if (!ok || !info?.widths) return;
  editor.chain().updateAttributes("table", { colWidths: widthsAfterDelete(info.widths, info.cols, info.left, info.right - 1) }).run();
}

/** Bilah alat editor. Hanya perintah yang dipahami skema dokumen (lihat lib/documents/editor-extensions). */
export function EditorToolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"), italic: e.isActive("italic"), underline: e.isActive("underline"),
      left: e.isActive({ textAlign: "left" }), center: e.isActive({ textAlign: "center" }), right: e.isActive({ textAlign: "right" }), justify: e.isActive({ textAlign: "justify" }),
      ul: e.isActive("bulletList"), ol: e.isActive("orderedList"), inTable: e.isActive("table"), firstLine: !!e.getAttributes("paragraph").firstLine,
      canUndo: e.can().undo(), canRedo: e.can().redo(), inLabel: e.isActive("labelRow"),
      canDelRow: e.can().deleteRow(), canDelCol: e.can().deleteColumn(), canMerge: e.can().mergeCells(), canSplit: e.can().splitCell(),
    }),
  });
  const c = () => editor.chain().focus();
  return (
    <div role="toolbar" aria-label="Pemformatan teks" className="flex flex-wrap items-center gap-0.5 border-b border-line bg-white px-2 py-1.5">
      <Btn label="Urungkan" on={() => c().undo().run()} disabled={!s.canUndo}><Undo2 className="size-4" /></Btn>
      <Btn label="Ulangi" on={() => c().redo().run()} disabled={!s.canRedo}><Redo2 className="size-4" /></Btn>
      <Sep />
      <Btn label="Tebal" active={s.bold} on={() => c().toggleBold().run()}><Bold className="size-4" /></Btn>
      <Btn label="Miring" active={s.italic} on={() => c().toggleItalic().run()}><Italic className="size-4" /></Btn>
      <Btn label="Garis bawah" active={s.underline} on={() => c().toggleUnderline().run()}><Underline className="size-4" /></Btn>
      <Sep />
      <Btn label="Rata kiri" active={s.left} on={() => c().setTextAlign("left").run()}><AlignLeft className="size-4" /></Btn>
      <Btn label="Rata tengah" active={s.center} on={() => c().setTextAlign("center").run()}><AlignCenter className="size-4" /></Btn>
      <Btn label="Rata kanan" active={s.right} on={() => c().setTextAlign("right").run()}><AlignRight className="size-4" /></Btn>
      <Btn label="Rata kiri-kanan" active={s.justify} on={() => c().setTextAlign("justify").run()}><AlignJustify className="size-4" /></Btn>
      <Btn label="Baris pertama menjorok" active={s.firstLine} on={() => c().updateAttributes("paragraph", { firstLine: !s.firstLine }).run()}><Indent className="size-4" /></Btn>
      <Sep />
      <Btn label="Daftar butir" active={s.ul} on={() => c().toggleBulletList().run()}><List className="size-4" /></Btn>
      <Btn label="Daftar bernomor" active={s.ol} on={() => c().toggleOrderedList().run()}><ListOrdered className="size-4" /></Btn>
      <Btn label="Blok rincian (Hari, tanggal / Waktu / Tempat)" on={() => c().insertContent({ type: "labelBlock", attrs: { indent: 1.25 }, content: [{ type: "labelRow", attrs: { label: "Hari, tanggal" } }, { type: "labelRow", attrs: { label: "Waktu" } }, { type: "labelRow", attrs: { label: "Tempat" } }] }).run()}><ListTree className="size-4" /></Btn>
      <Sep />
      <Btn label="Sisipkan tabel" on={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table2 className="size-4" /></Btn>
      <Btn label="Sisip baris di atas" disabled={!s.inTable} on={() => c().addRowBefore().run()}><BetweenHorizontalStart className="size-4" /></Btn>
      <Btn label="Tambah baris" disabled={!s.inTable} on={() => c().addRowAfter().run()}><Rows3 className="size-4" /></Btn>
      <Btn label="Hapus baris" disabled={!s.inTable || !s.canDelRow} on={() => c().deleteRow().run()}><Minused><Rows3 className="size-4" /></Minused></Btn>
      <Btn label="Sisip kolom di kiri" disabled={!s.inTable} on={() => insertColumn(editor, "before")}><BetweenVerticalStart className="size-4" /></Btn>
      <Btn label="Tambah kolom" disabled={!s.inTable} on={() => insertColumn(editor, "after")}><Columns3 className="size-4" /></Btn>
      <Btn label="Hapus kolom" disabled={!s.inTable || !s.canDelCol} on={() => deleteColumn(editor)}><Minused><Columns3 className="size-4" /></Minused></Btn>
      <Btn label="Gabung sel (pilih beberapa sel dengan menyeret)" disabled={!s.canMerge} on={() => c().mergeCells().run()}><TableCellsMerge className="size-4" /></Btn>
      <Btn label="Pisah sel" disabled={!s.canSplit} on={() => c().splitCell().run()}><TableCellsSplit className="size-4" /></Btn>
      <Btn label="Hapus tabel" disabled={!s.inTable} on={() => c().deleteTable().run()}><Trash2 className="size-4" /></Btn>
      <Sep />
      <Btn label="Pemisah halaman" on={() => c().insertContent({ type: "pageBreak" }).run()}><SeparatorHorizontal className="size-4" /></Btn>
      <span className="ml-auto hidden text-[11px] text-muted xl:inline">Tab / Shift+Tab: lekukan paragraf · Esc lalu Tab: keluar dari editor · tarik batas kolom tabel untuk mengubah lebar</span>
    </div>
  );
}

import { Extension, mergeAttributes } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node as PmNodeType } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { TableMap, cellAround } from "@tiptap/pm/tables";
import { columnPercents } from "./table-grid";
import { normalizeWidths, resizeBoundary, stepIndent } from "./table-ops";

/**
 * Perilaku penyuntingan di editor surat yang bukan bagian skema dokumen (tidak memengaruhi JSON yang divalidasi):
 *  1. `TabIndent` — Tab / Shift+Tab menjorokkan / menarik paragraf (lekukan kiri, kelipatan 1,25 cm). Esc lalu Tab = keluar dari editor (agar pengguna keyboard tidak terjebak).
 *  2. `ColumnResize` — tarik batas kolom tabel; lebar disimpan dalam PERSEN pada atribut `colWidths` (sama dengan yang dipakai PDF), jadi editor = PDF.
 *  3. `tableRender` — penyaji tabel yang menulis `<colgroup>` berlebar persen dari `colWidths` (tanpa itu editor selalu menampilkan kolom sama lebar).
 */

/** Penyaji HTML tabel dengan `<colgroup>`: lebar tiap kolom = persen dari `colWidths` (rata bila belum diatur). */
export function tableRender(this: { options: { HTMLAttributes: Record<string, unknown> } }, { node, HTMLAttributes }: { node: PmNodeType; HTMLAttributes: Record<string, unknown> }) {
  let cols: unknown[] = [];
  try {
    const n = TableMap.get(node).width;
    const pct = columnPercents(n, (node.attrs.colWidths ?? undefined) as number[] | undefined);
    cols = pct.map((w) => ["col", { style: `width:${Math.round(w * 100) / 100}%` }]);
  } catch { /* tabel rusak: tanpa colgroup (lebar rata oleh CSS) */ }
  return ["table", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), ["colgroup", {}, ...cols], ["tbody", 0]] as const;
}

/** Konteks yang punya penanganan Tab sendiri (daftar, sel tabel, baris rincian) — Tab tidak diambil alih di sana. */
const OWN_TAB = new Set(["listItem", "tableCell", "tableHeader", "labelRow", "diktumItem"]);
const NON_RESET_KEYS = new Set(["Escape", "Tab", "Shift", "Control", "Alt", "Meta"]);

export const TabIndent = Extension.create<Record<string, never>, { leave: boolean }>({
  name: "tabIndent",
  // Prioritas RENDAH: pengendali Tab milik tabel (pindah sel / tambah baris) dan daftar (turun tingkat) dijalankan lebih dulu; ini hanya untuk paragraf biasa.
  priority: 10,
  addStorage() { return { leave: false }; },
  addKeyboardShortcuts() {
    const run = (dir: 1 | -1) => () => {
      // Setelah Esc, Tab dibiarkan memindahkan fokus keluar editor.
      if (this.storage.leave) { this.storage.leave = false; return false; }
      const { state, view } = this.editor;
      const { $from, from, to } = state.selection;
      for (let d = $from.depth; d > 0; d--) if (OWN_TAB.has($from.node(d).type.name)) return false;
      let tr = state.tr;
      let seen = false, changed = false;
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (node.type.name !== "paragraph") return true;
        seen = true;
        const cur = (node.attrs.indent ?? null) as number | null;
        const next = stepIndent(cur, dir);
        if (next !== cur) { tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next }); changed = true; }
        return false;
      });
      if (!seen) return false;                       // judul / blok lain: perilaku bawaan (fokus pindah)
      if (changed) view.dispatch(tr.scrollIntoView());
      // Tab menangkap tombol walau lekukan sudah mentok; Shift+Tab yang tak punya lekukan untuk ditarik membiarkan fokus mundur (navigasi keyboard).
      return dir === 1 ? true : changed;
    };
    return { Tab: run(1), "Shift-Tab": run(-1), Escape: () => { this.storage.leave = true; return false; } };
  },
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [new Plugin({
      key: new PluginKey("tabIndentReset"),
      props: {
        handleKeyDown(_view, event) { if (!NON_RESET_KEYS.has(event.key)) storage.leave = false; return false; },
        handleDOMEvents: { blur() { storage.leave = false; return false; } },
      },
    })];
  },
});

const EDGE_PX = 5;
interface Hit { boundary: number; cols: number; tablePos: number; table: PmNodeType; tableEl: HTMLTableElement }

/** Batas kolom di bawah penunjuk: tepi kiri/kanan sebuah sel, bukan tepi luar tabel. */
function hitBoundary(view: EditorView, e: MouseEvent): Hit | null {
  const cellEl = (e.target as HTMLElement | null)?.closest?.("td,th") as HTMLElement | null;
  if (!cellEl || !view.dom.contains(cellEl)) return null;
  const r = cellEl.getBoundingClientRect();
  const nearRight = r.right - e.clientX <= EDGE_PX, nearLeft = e.clientX - r.left <= EDGE_PX;
  if (!nearRight && !nearLeft) return null;
  try {
    const $cell = cellAround(view.state.doc.resolve(view.posAtDOM(cellEl, 0)));
    if (!$cell) return null;
    const table = $cell.node(-1);
    const map = TableMap.get(table);
    const rect = map.findCell($cell.pos - $cell.start(-1));
    const boundary = nearRight ? rect.right : rect.left;
    const tableEl = cellEl.closest("table") as HTMLTableElement | null;
    if (!tableEl || boundary <= 0 || boundary >= map.width) return null;
    return { boundary, cols: map.width, tablePos: $cell.before(-1), table, tableEl };
  } catch { return null; }
}

function startDrag(view: EditorView, h: Hit, e: MouseEvent) {
  const widths = normalizeWidths(columnPercents(h.cols, (h.table.attrs.colWidths ?? undefined) as number[] | undefined));   // jumlah tepat 100
  const cols = Array.from(h.tableEl.querySelectorAll<HTMLElement>(":scope > colgroup > col"));
  const tableW = h.tableEl.getBoundingClientRect().width || 1;
  const startX = e.clientX;
  let next = widths;
  const move = (ev: MouseEvent) => {
    next = resizeBoundary(widths, h.boundary, ((ev.clientX - startX) / tableW) * 100);
    cols.forEach((c, i) => { if (next[i] !== undefined) c.style.width = `${next[i]}%`; });
  };
  const up = () => {
    document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up);
    document.body.style.removeProperty("cursor");
    if (next.every((v, i) => v === widths[i])) return;
    const node = view.state.doc.nodeAt(h.tablePos);
    if (node?.type.name === "table") view.dispatch(view.state.tr.setNodeMarkup(h.tablePos, undefined, { ...node.attrs, colWidths: normalizeWidths(next) }));
  };
  document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  document.body.style.cursor = "col-resize";
}

export const ColumnResize = Extension.create({
  name: "columnResize",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey("columnResize"),
      props: {
        handleDOMEvents: {
          mousemove(view, e) { if (view.editable) view.dom.classList.toggle("col-resize-hover", !!hitBoundary(view, e as MouseEvent)); return false; },
          mouseleave(view) { view.dom.classList.remove("col-resize-hover"); return false; },
          mousedown(view, e) {
            if (!view.editable || (e as MouseEvent).button !== 0) return false;
            const h = hitBoundary(view, e as MouseEvent);
            if (!h) return false;
            e.preventDefault();
            startDrag(view, h, e as MouseEvent);
            return true;
          },
        },
      },
    })];
  },
});

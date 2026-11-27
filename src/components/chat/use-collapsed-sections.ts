"use client";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { COLLAPSE_STORAGE_KEY, parseCollapsed, serializeCollapsed, toggleCollapsed, type SectionKind } from "@/lib/chat/section-collapse";

/**
 * Pilihan kelompok yang diringkas disimpan per peramban (localStorage) — kenyamanan per pemakai, bukan data penting. Dibaca lewat useSyncExternalStore
 * sehingga render server/hidrasi aman (cuplikan server selalu kosong = semua terbuka) dan tab lain ikut tersinkron lewat event "storage".
 * Bila penyimpanan diblokir (mode privat, dsb.), pilihan tetap berlaku selama halaman terbuka lewat cadangan di memori.
 */
const listeners = new Set<() => void>();
let memory = "";
let storageBroken = false;

function read(): string {
  if (storageBroken) return memory;
  try { return window.localStorage.getItem(COLLAPSE_STORAGE_KEY) ?? ""; } catch { storageBroken = true; return memory; }
}
function write(value: string) {
  memory = value;
  if (!storageBroken) { try { window.localStorage.setItem(COLLAPSE_STORAGE_KEY, value); } catch { storageBroken = true; } }
  for (const l of listeners) l();
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === COLLAPSE_STORAGE_KEY || e.key === null) cb(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
}

export function useCollapsedSections() {
  const raw = useSyncExternalStore(subscribe, read, () => "");
  const collapsed = useMemo(() => parseCollapsed(raw), [raw]);
  const toggle = useCallback((kind: SectionKind) => write(serializeCollapsed(toggleCollapsed(parseCollapsed(read()), kind))), []);
  return { collapsed, toggle };
}

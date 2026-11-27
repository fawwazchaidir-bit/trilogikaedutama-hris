/**
 * Ringkas/buka kelompok daftar ruang Obrolan (Kanal / Penugasan / Japri): pembacaan pilihan tersimpan yang tahan data rusak, toggle tanpa mengubah himpunan lama,
 * pencarian membuka semua kelompok, ruang yang sedang dibuka tetap tampil saat diringkas, dan total belum-dibaca tetap terlihat di judul kelompok.
 */
import { describe, expect, it } from "vitest";
import { SECTION_KINDS, isSectionOpen, parseCollapsed, sectionUnread, serializeCollapsed, toggleCollapsed, visibleRooms, type SectionKind } from "@/lib/chat/section-collapse";

describe("pilihan tersimpan", () => {
  it("bentuk simpan stabil (urutan tetap) dan dapat dibaca kembali", () => {
    const s = new Set<SectionKind>(["DIRECT", "CHANNEL"]);
    expect(serializeCollapsed(s)).toBe('["CHANNEL","DIRECT"]');
    expect([...parseCollapsed(serializeCollapsed(s))].sort()).toEqual(["CHANNEL", "DIRECT"]);
    expect(serializeCollapsed(new Set())).toBe("[]");
  });
  it("kosong, rusak, atau bukan larik → tidak ada yang diringkas (semua terbuka)", () => {
    for (const raw of [null, undefined, "", "bukan json", "{", "123", "null", '{"CHANNEL":true}', '"CHANNEL"']) expect(parseCollapsed(raw).size, String(raw)).toBe(0);
  });
  it("nilai tak dikenal dibuang, nilai sah dipertahankan, duplikat dilebur", () => {
    expect([...parseCollapsed('["DIRECT","XYZ",42,null,"DIRECT","SUBJECT"]')].sort()).toEqual(["DIRECT", "SUBJECT"]);
  });
});

describe("toggle", () => {
  it("meringkas lalu membuka kembali, tanpa mengubah himpunan asal", () => {
    const a: ReadonlySet<SectionKind> = new Set();
    const b = toggleCollapsed(a, "DIRECT");
    expect(a.size).toBe(0);
    expect(b.has("DIRECT")).toBe(true);
    const c = toggleCollapsed(b, "DIRECT");
    expect(b.has("DIRECT")).toBe(true);
    expect(c.size).toBe(0);
  });
  it("kelompok lain tidak ikut berubah", () => {
    const b = toggleCollapsed(toggleCollapsed(new Set(), "CHANNEL"), "DIRECT");
    expect([...b].sort()).toEqual(["CHANNEL", "DIRECT"]);
    expect(toggleCollapsed(b, "CHANNEL").has("DIRECT")).toBe(true);
  });
});

describe("terbuka atau diringkas", () => {
  it("bawaan terbuka; diringkas bila ada di himpunan", () => {
    for (const k of SECTION_KINDS) expect(isSectionOpen(k, new Set(), false)).toBe(true);
    expect(isSectionOpen("DIRECT", new Set<SectionKind>(["DIRECT"]), false)).toBe(false);
    expect(isSectionOpen("CHANNEL", new Set<SectionKind>(["DIRECT"]), false)).toBe(true);
  });
  it("saat mencari semua kelompok terbuka (hasil pencarian tidak boleh tersembunyi)", () => {
    for (const k of SECTION_KINDS) expect(isSectionOpen(k, new Set<SectionKind>(SECTION_KINDS), true)).toBe(true);
  });
});

describe("ruang yang ditampilkan", () => {
  const rooms = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("terbuka → semua ruang", () => expect(visibleRooms(rooms, true, "b").map((r) => r.id)).toEqual(["a", "b", "c"]));
  it("diringkas → hanya ruang yang sedang dibuka (tidak kehilangan posisi)", () => expect(visibleRooms(rooms, false, "b").map((r) => r.id)).toEqual(["b"]));
  it("diringkas dan tidak ada yang dibuka (atau ruang terbuka di kelompok lain) → kosong", () => {
    expect(visibleRooms(rooms, false, null)).toEqual([]);
    expect(visibleRooms(rooms, false, "zzz")).toEqual([]);
  });
  it("tidak memutasi daftar asal", () => {
    const copy = [...rooms];
    visibleRooms(rooms, false, "a"); visibleRooms(rooms, true, "a");
    expect(rooms).toEqual(copy);
  });
});

describe("belum dibaca pada judul kelompok", () => {
  it("menjumlahkan semua ruang dan menandai bila ada sebutan", () => {
    expect(sectionUnread([{ unread: 2, mentionUnread: 0 }, { unread: 3, mentionUnread: 1 }, { unread: 0, mentionUnread: 0 }])).toEqual({ unread: 5, mention: true });
    expect(sectionUnread([{ unread: 4, mentionUnread: 0 }])).toEqual({ unread: 4, mention: false });
  });
  it("kosong atau semua terbaca → 0; nilai negatif tak merusak jumlah", () => {
    expect(sectionUnread([])).toEqual({ unread: 0, mention: false });
    expect(sectionUnread([{ unread: 0, mentionUnread: 0 }])).toEqual({ unread: 0, mention: false });
    expect(sectionUnread([{ unread: -3, mentionUnread: 0 }, { unread: 2, mentionUnread: 0 }]).unread).toBe(2);
  });
});

/**
 * Pemeriksaan WAJAH pada foto absensi (mode Mati / Tandai / Tolak). Hanya ada/tidaknya wajah — bukan pengenalan identitas.
 * Foto wajah uji = astronaut NASA (domain publik). Pendeteksi nyata (YuNet via opencv.js), bukan tiruan.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "@/server/db";
import type { AppError } from "@/server/errors";
import { checkAttendancePhoto, checkIn, checkOut, getTodayState } from "@/server/services/attendance";
import { listLocationChecks, reviewLocationCheck } from "@/server/services/location";
import { photosForRange } from "@/server/services/attendance-photo";
import { getSettingsDto, updateAttendancePolicy } from "@/server/services/settings";
import * as detect from "@/server/face/detect";
import { resetDb, seedFixtures, type Fixtures } from "../helpers/db";

let fx: Fixtures;
const fail = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as AppError; } };
const FACE = readFileSync(path.resolve(import.meta.dirname, "../fixtures/photos/wajah-astronaut.jpg"));
const noFace = () => sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 120, g: 140, b: 110 } } }).jpeg().toBuffer();

const policy = (over: Record<string, unknown> = {}) => ({
  lateMinutesAfterTolerance: false, locationEnabled: false, locationName: null, locationLat: null, locationLng: null, locationRadiusMeters: 100,
  locationMaxAccuracyMeters: 150, requestBackdateDays: 365, annualLeaveQuota: 12, allowNegativeLeaveBalance: false,
  attendancePhotoMode: "REQUIRED", attendancePhotoRequireLocation: false, attendanceFaceMode: "FLAG", ...over,
});
const at = (hhmm: string, date = "2026-03-02") => new Date(`${date}T${hhmm}:00+07:00`);   // Senin 2 Maret 2026, WIB
const ctx = (p: Uint8Array | null) => ({ ip: null, deviceToken: null, photo: p });
const flagged = () => prisma.locationCheck.findMany({ orderBy: { id: "asc" } });
const notes = () => prisma.notification.findMany({ where: { type: "location.flagged" } });

beforeEach(async () => {
  await resetDb();
  fx = await seedFixtures();
  await updateAttendancePolicy(fx.superAdmin, policy());
  detect.resetFaceDetectorForTest();
});

describe("pengaturan", () => {
  it("mode wajah tersimpan, tampil di pengaturan dan status hari ini, mode tak dikenal ditolak, hanya Direktur yang mengubah", async () => {
    expect((await getSettingsDto(fx.superAdmin)).attendance.faceMode).toBe("FLAG");
    expect((await getTodayState(fx.emp1, at("07:00"))).photo).toEqual({ mode: "REQUIRED", requireLocation: false, face: "FLAG" });
    expect((await fail(updateAttendancePolicy(fx.superAdmin, policy({ attendanceFaceMode: "WAJIB" }))))?.code).toBe("VALIDATION");
    expect((await fail(updateAttendancePolicy(fx.hr, policy({ attendanceFaceMode: "BLOCK" }))))?.code).toBe("FORBIDDEN");
    await updateAttendancePolicy(fx.superAdmin, policy({ attendanceFaceMode: "BLOCK" }));
    expect((await getSettingsDto(fx.superAdmin)).attendance.faceMode).toBe("BLOCK");
  });

  it("bawaan basis data baru: pemeriksaan wajah MATI (perilaku lama tidak berubah)", async () => {
    await resetDb();
    await seedFixtures();
    expect((await prisma.companySettings.findUniqueOrThrow({ where: { id: 1 } })).attendanceFaceMode).toBe("OFF");
  });
});

describe("mode Tandai (FLAG)", () => {
  it("foto berisi wajah: diterima, status FACE, tidak ada tanda", async () => {
    await checkIn(fx.emp1, { location: null }, at("07:55"), ctx(FACE));
    const [p] = await prisma.attendancePhoto.findMany();
    expect(p).toMatchObject({ faceStatus: "FACE", faceCount: 1, faceNote: null });
    expect(p!.faceScore!).toBeGreaterThan(0.8);
    expect(await flagged()).toHaveLength(0);
    expect(await notes()).toHaveLength(0);
  });

  it("foto TANPA wajah: tetap diterima, ditandai di antrean Tinjauan (OPEN) dengan catatan karyawan, dan HR/Direktur diberi tahu", async () => {
    await checkIn(fx.emp1, { location: null, faceNote: "Dinas luar, memotret lokasi kegiatan" }, at("07:55"), ctx(await noFace()));
    expect(await prisma.attendance.count()).toBe(1);                              // absen tercatat
    const [p] = await prisma.attendancePhoto.findMany();
    expect(p).toMatchObject({ faceStatus: "NO_FACE", faceCount: 0, faceNote: "Dinas luar, memotret lokasi kegiatan" });
    const rows = await flagged();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ decision: "FLAGGED", flags: ["NO_FACE"], reviewStatus: "OPEN", riskScore: 0, lat: null });
    const n = await notes();
    expect(n.length).toBeGreaterThanOrEqual(1);
    expect(n[0]!.title).toMatch(/tanpa wajah/i);
    const q = await listLocationChecks(fx.superAdmin);
    expect(q.items[0]).toMatchObject({ employeeNote: "Dinas luar, memotret lokasi kegiatan", flags: [{ code: "NO_FACE", label: expect.stringMatching(/Wajah tidak terdeteksi/) }] });
    expect(q.items[0]!.photoUrl).toMatch(/^\/api\/files\//);
    expect(await prisma.auditLog.count({ where: { action: "attendance.check_in", summary: { contains: "wajah tidak terdeteksi" } } })).toBe(1);
  });

  it("catatan karyawan diabaikan bila wajah terdeteksi; catatan kosong/spasi tidak disimpan", async () => {
    await checkIn(fx.emp1, { location: null, faceNote: "tidak perlu" }, at("07:55"), ctx(FACE));
    expect((await prisma.attendancePhoto.findFirstOrThrow()).faceNote).toBeNull();
    await checkOut(fx.emp1, { location: null, faceNote: "   " }, at("17:05"), ctx(await noFace()));
    expect((await prisma.attendancePhoto.findFirstOrThrow({ where: { kind: "CHECK_OUT" } })).faceNote).toBeNull();
  });

  it("tanda wajah digabung ke catatan lokasi yang sama (satu baris, dua tanda), bukan dua baris", async () => {
    await updateAttendancePolicy(fx.superAdmin, policy({ locationEnabled: true, locationName: "Kantor", locationLat: -7.7956, locationLng: 110.3695, locationSpoofMode: "FLAG", attendancePhotoRequireLocation: true }));
    const mocked = { lat: -7.7956, lng: 110.3695, accuracy: 12, timestamp: Date.now() - 1000, clientNow: Date.now(), mocked: true };
    await checkIn(fx.emp1, { location: mocked }, at("07:55"), ctx(await noFace()));
    const rows = await flagged();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.flags).toEqual(expect.arrayContaining(["MOCK_REPORTED", "NO_FACE"]));
    expect(rows[0]).toMatchObject({ decision: "FLAGGED", reviewStatus: "OPEN" });
    expect(rows[0]!.riskScore).toBeGreaterThan(0);                                // skor lokasi tidak diubah oleh tanda wajah
    expect(await notes()).toHaveLength(2);                                        // satu notifikasi per peninjau (HR + Direktur), bukan dua kali
  });

  it("check-out juga diperiksa; peninjau dapat menyatakan wajar (CLEARED) lewat antrean yang sama", async () => {
    await checkIn(fx.emp1, { location: null }, at("07:55"), ctx(FACE));
    await checkOut(fx.emp1, { location: null, faceNote: "Rapat di luar kantor" }, at("17:05"), ctx(await noFace()));
    const [row] = await flagged();
    expect(row).toMatchObject({ kind: "CHECK_OUT", flags: ["NO_FACE"] });
    await reviewLocationCheck(fx.superAdmin, row!.id.toString(), { decision: "CLEARED", note: "Sesuai surat tugas hari itu" });
    expect((await prisma.locationCheck.findUniqueOrThrow({ where: { id: row!.id } })).reviewStatus).toBe("CLEARED");
  });

  it("rekap foto memuat status wajah dan catatan karyawan", async () => {
    await checkIn(fx.emp1, { location: null, faceNote: "Kegiatan lapangan" }, at("07:55"), ctx(await noFace()));
    const map = await photosForRange(fx.empIds[0]!, "2026-03-02", "2026-03-02");
    expect(map["2026-03-02"]![0]).toMatchObject({ faceStatus: "NO_FACE", faceNote: "Kegiatan lapangan" });
  });
});

describe("mode Tolak (BLOCK)", () => {
  beforeEach(async () => { await updateAttendancePolicy(fx.superAdmin, policy({ attendanceFaceMode: "BLOCK" })); });

  it("foto tanpa wajah ditolak: tidak ada absensi/foto tersimpan, penolakan dicatat tanpa antrean tinjauan; ambil ulang berhasil", async () => {
    const e = await fail(checkIn(fx.emp1, { location: null }, at("07:55"), ctx(await noFace())));
    expect(e?.code).toBe("VALIDATION");
    expect(e?.message).toMatch(/Wajah tidak terdeteksi/);
    expect(await prisma.attendance.count()).toBe(0);
    expect(await prisma.attendancePhoto.count()).toBe(0);
    const rows = await flagged();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ decision: "BLOCKED", flags: ["NO_FACE"], reviewStatus: null });
    expect(await notes()).toHaveLength(0);
    await checkIn(fx.emp1, { location: null }, at("07:56"), ctx(FACE));            // ambil ulang → berhasil
    expect(await prisma.attendance.count()).toBe(1);
  });

  it("pendeteksi tidak tersedia (UNCHECKED) tidak mengunci absensi: foto diterima tanpa tanda", async () => {
    vi.spyOn(detect, "detectFaces").mockResolvedValueOnce({ status: "UNCHECKED", count: 0, score: null, reason: "uji: WASM gagal" });
    await checkIn(fx.emp1, { location: null }, at("07:55"), ctx(await noFace()));
    expect(await prisma.attendance.count()).toBe(1);
    expect((await prisma.attendancePhoto.findFirstOrThrow()).faceStatus).toBe("UNCHECKED");
    expect(await flagged()).toHaveLength(0);
    vi.restoreAllMocks();
  });
});

describe("mode Mati (OFF)", () => {
  it("foto apa pun diterima tanpa pemeriksaan: UNCHECKED, tanpa tanda, pendeteksi tidak dipanggil", async () => {
    await updateAttendancePolicy(fx.superAdmin, policy({ attendanceFaceMode: "OFF" }));
    const spy = vi.spyOn(detect, "detectFaces");
    await checkIn(fx.emp1, { location: null }, at("07:55"), ctx(await noFace()));
    expect(spy).not.toHaveBeenCalled();
    expect((await prisma.attendancePhoto.findFirstOrThrow()).faceStatus).toBe("UNCHECKED");
    expect(await flagged()).toHaveLength(0);
    vi.restoreAllMocks();
  });
});

describe("pemeriksaan awal (saran di layar)", () => {
  it("mengembalikan status dan mode; mode Mati / foto Mati tidak memproses gambar", async () => {
    expect(await checkAttendancePhoto(fx.emp1, FACE)).toEqual({ status: "FACE", mode: "FLAG" });
    expect(await checkAttendancePhoto(fx.emp1, await noFace())).toEqual({ status: "NO_FACE", mode: "FLAG" });
    await updateAttendancePolicy(fx.superAdmin, policy({ attendanceFaceMode: "OFF" }));
    expect(await checkAttendancePhoto(fx.emp1, FACE)).toEqual({ status: "UNCHECKED", mode: "OFF" });
    await updateAttendancePolicy(fx.superAdmin, policy({ attendanceFaceMode: "BLOCK", attendancePhotoMode: "OFF" }));
    expect(await checkAttendancePhoto(fx.emp1, FACE)).toEqual({ status: "UNCHECKED", mode: "BLOCK" });
  });

  it("tanpa data karyawan ditolak; foto kosong ditolak; dibatasi 20 pemeriksaan per menit per pengguna", async () => {
    expect(await fail(checkAttendancePhoto(fx.superAdmin, FACE))).toBeTruthy();            // akun Direktur tanpa data karyawan
    expect((await fail(checkAttendancePhoto(fx.emp1, null)))?.code).toBe("VALIDATION");
    const tiny = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#777" } }).jpeg().toBuffer();
    for (let i = 0; i < 20; i++) await checkAttendancePhoto(fx.emp2, tiny);
    expect((await fail(checkAttendancePhoto(fx.emp2, tiny)))?.code).toBe("RATE_LIMITED");
    expect(await checkAttendancePhoto(fx.emp1, tiny)).toMatchObject({ status: "NO_FACE" });   // pengguna lain tidak terdampak
  });
});

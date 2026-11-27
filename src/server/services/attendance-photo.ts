import "server-only";
import { randomUUID } from "node:crypto";
import type { CompanySettings, Prisma } from "@prisma/client";
import { prisma } from "../db";
import { env } from "../env";
import { Errors } from "../errors";
import type { Actor } from "../actor";
import { dateToIso, isoToDate } from "../json";
import { stampPhoto } from "../photo/stamp";
import { detectFaces, type FaceStatus } from "../face/detect";
import { storeFile } from "./files";
import { stampLines } from "@/lib/photo-stamp";
import type { ParsedLocation } from "./location";

/**
 * Foto absensi bercap lokasi & waktu SERVER.
 * Kebijakan: OFF (tanpa foto) · OPTIONAL (boleh) · REQUIRED (wajib pada check-in & check-out). Tidak ada syarat jaringan/Wi-Fi:
 * karyawan dinas luar cukup memotret di tempat tugas; cap pada foto memuat waktu server dan koordinat perangkat.
 */
export type PhotoMode = "OFF" | "OPTIONAL" | "REQUIRED";
/** Pemeriksaan wajah pada foto: OFF = tidak diperiksa · FLAG = tanpa wajah tetap diterima tetapi ditandai untuk tinjauan · BLOCK = ditolak. Hanya ada/tidaknya wajah, bukan identitas. */
export type FaceMode = "OFF" | "FLAG" | "BLOCK";
export interface PhotoPolicy { mode: PhotoMode; requireLocation: boolean; face: FaceMode }

export const photoPolicyOf = (s: Pick<CompanySettings, "attendancePhotoMode" | "attendancePhotoRequireLocation" | "attendanceFaceMode">): PhotoPolicy => ({
  mode: s.attendancePhotoMode, requireLocation: s.attendancePhotoRequireLocation, face: s.attendanceFaceMode,
});

export interface FaceInfo { status: FaceStatus; count: number | null; score: number | null; note: string | null }

export interface PreparedPhoto {
  id: string; jpeg: Buffer; stamp: string; capturedAt: Date; kind: "CHECK_IN" | "CHECK_OUT";
  lat: number | null; lng: number | null; accuracy: number | null;
  face: FaceInfo;
}

/**
 * Validasi + cap foto SEBELUM transaksi punch (pemrosesan gambar tidak boleh menahan transaksi basis data).
 * null = tidak ada foto (mode mati, atau opsional dan tidak dilampirkan).
 */
export async function preparePunchPhoto(args: {
  policy: PhotoPolicy; raw: Uint8Array | null | undefined; kind: "CHECK_IN" | "CHECK_OUT"; at: Date; location: ParsedLocation;
  employee: { fullName: string; employeeNo: string };
  /** Catatan alasan dari karyawan (hanya disimpan bila wajah tidak terdeteksi). */
  faceNote?: string | null;
}): Promise<PreparedPhoto | null> {
  const { policy, raw, kind, at, employee } = args;
  if (policy.mode === "OFF") return null;
  if (!raw || raw.byteLength === 0) {
    if (policy.mode === "REQUIRED") throw Errors.validation("Foto absensi wajib. Ambil foto langsung dengan kamera lalu coba lagi.", { photo: "Foto wajib diambil" });
    return null;
  }
  const maxBytes = env().MAX_UPLOAD_MB * 1024 * 1024;
  if (raw.byteLength > maxBytes) throw Errors.validation(`Ukuran foto maksimal ${env().MAX_UPLOAD_MB} MB.`, { photo: "Foto terlalu besar" });
  const loc = args.location ?? null;
  if (policy.requireLocation && !loc) {
    throw Errors.validation("Foto absensi harus disertai lokasi. Izinkan akses lokasi untuk situs ini lalu coba lagi.", { photo: "Lokasi diperlukan untuk cap foto" });
  }
  const id = randomUUID();
  const location = loc ? { lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy ?? null } : null;
  const lines = stampLines({ at, timeZone: env().APP_TIMEZONE, kind, employeeName: employee.fullName, employeeNo: employee.employeeNo, photoId: id, location });
  const { jpeg } = await stampPhoto(raw, lines);   // memvalidasi gambar; yang rusak ditolak di sini, sebelum pemeriksaan wajah
  // Wajah diperiksa pada foto ASLI (sebelum cap tercetak di atasnya). Pendeteksi gagal → UNCHECKED (foto tetap diterima).
  let face: FaceInfo = { status: "UNCHECKED", count: null, score: null, note: null };
  if (policy.face !== "OFF") {
    const r = await detectFaces(raw);
    face = { status: r.status, count: r.status === "UNCHECKED" ? null : r.count, score: r.score, note: r.status === "NO_FACE" ? (args.faceNote?.trim() || null) : null };
  }
  return { id, jpeg, stamp: lines.join("\n"), capturedAt: at, kind, lat: location?.lat ?? null, lng: location?.lng ?? null, accuracy: location?.accuracy ?? null, face };
}

/** Simpan foto bercap bersama baris absensinya (satu transaksi). */
export async function persistPunchPhoto(tx: Prisma.TransactionClient, actor: Actor, p: PreparedPhoto, at: { attendanceId: string; employeeId: string }): Promise<void> {
  const file = await storeFile(actor, "ATTENDANCE_PHOTO", { name: `absensi-${p.kind === "CHECK_IN" ? "masuk" : "pulang"}-${p.id.slice(0, 8)}.jpg`, bytes: p.jpeg }, tx);
  await tx.attendancePhoto.create({
    data: {
      id: p.id, attendanceId: at.attendanceId, employeeId: at.employeeId, kind: p.kind, fileId: file.id, capturedAt: p.capturedAt, lat: p.lat, lng: p.lng, accuracy: p.accuracy, stamp: p.stamp,
      faceStatus: p.face.status, faceCount: p.face.count, faceScore: p.face.score, faceNote: p.face.note,
    },
  });
}

// ─────────────────────────── Tampilan untuk peninjau / pemilik ───────────────────────────

export interface PunchPhotoDto {
  kind: "CHECK_IN" | "CHECK_OUT";
  /** null = fotonya sudah dihapus oleh retensi (jejak teks cap & koordinat tetap ada). */
  url: string | null;
  purgedAt: string | null;
  /** Teks cap yang tercetak pada foto (waktu server, koordinat, nama, ID). */
  stamp: string;
  capturedAt: string;
  lat: number | null; lng: number | null; accuracy: number | null;
  mapUrl: string | null;
  /** Hasil pemeriksaan wajah saat diterima (UNCHECKED = tidak diperiksa/foto lama) dan catatan alasan dari karyawan bila wajah tidak terdeteksi. */
  faceStatus: FaceStatus;
  faceNote: string | null;
}

export const mapUrlOf = (lat: number | null, lng: number | null): string | null =>
  lat !== null && lng !== null ? `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}` : null;

/** Foto absensi satu karyawan per tanggal kerja. PEMANGGIL wajib sudah memeriksa hak akses (admin atau pemilik). */
export async function photosForRange(employeeId: string, from: string, to: string): Promise<Record<string, PunchPhotoDto[]>> {
  const rows = await prisma.attendancePhoto.findMany({
    where: { employeeId, attendance: { date: { gte: isoToDate(from), lte: isoToDate(to) } } },
    include: { attendance: { select: { date: true } } },
    orderBy: [{ capturedAt: "asc" }],
  });
  const out: Record<string, PunchPhotoDto[]> = {};
  for (const r of rows) {
    if (!r.attendance) continue;
    (out[dateToIso(r.attendance.date)] ??= []).push({
      kind: r.kind, url: r.fileId ? `/api/files/${r.fileId}` : null, purgedAt: r.purgedAt?.toISOString() ?? null, stamp: r.stamp,
      capturedAt: r.capturedAt.toISOString(), lat: r.lat, lng: r.lng, accuracy: r.accuracy, mapUrl: mapUrlOf(r.lat, r.lng), faceStatus: r.faceStatus, faceNote: r.faceNote,
    });
  }
  return out;
}

/** Foto (tautan) dan catatan wajah menurut (attendanceId, kind) — untuk antrean tinjauan. Kunci: `${attendanceId}:${kind}`. */
export async function photoInfoFor(pairs: { attendanceId: string | null; kind: "CHECK_IN" | "CHECK_OUT" }[]): Promise<Map<string, { url: string | null; faceNote: string | null; faceStatus: FaceStatus }>> {
  const ids = [...new Set(pairs.map((p) => p.attendanceId).filter((x): x is string => !!x))];
  if (ids.length === 0) return new Map();
  const rows = await prisma.attendancePhoto.findMany({ where: { attendanceId: { in: ids } }, select: { attendanceId: true, kind: true, fileId: true, faceNote: true, faceStatus: true } });
  return new Map(rows.map((r) => [`${r.attendanceId}:${r.kind}`, { url: r.fileId ? `/api/files/${r.fileId}` : null, faceNote: r.faceNote, faceStatus: r.faceStatus }] as const));
}

/** Pembatas sederhana (di memori, per proses): pemeriksaan awal memakai CPU server, jadi satu pengguna dibatasi 20 pemeriksaan per menit. */
const faceChecks = new Map<string, number[]>();
const FACE_CHECKS_PER_MINUTE = 20;
function throttleFaceChecks(userId: string, now = Date.now()): void {
  const recent = (faceChecks.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= FACE_CHECKS_PER_MINUTE) throw Errors.rateLimited("Terlalu banyak pemeriksaan foto. Tunggu sebentar lalu coba lagi.", { retryAfterSeconds: 30 });
  recent.push(now);
  faceChecks.set(userId, recent);
  if (faceChecks.size > 5000) for (const [k, v] of faceChecks) if (v.every((t) => now - t >= 60_000)) faceChecks.delete(k);
}

/**
 * Pemeriksaan wajah SEBELUM mengirim (saran untuk karyawan di layar): hasil tidak mengikat — server memeriksa ulang saat absen. Foto yang dikirim sudah diperkecil di perangkat.
 * Mode OFF → UNCHECKED tanpa memproses gambar.
 */
export async function checkPhotoFace(policy: PhotoPolicy, raw: Uint8Array | null | undefined, userId: string): Promise<{ status: FaceStatus; mode: FaceMode }> {
  if (policy.mode === "OFF" || policy.face === "OFF") return { status: "UNCHECKED", mode: policy.face };
  throttleFaceChecks(userId);
  if (!raw || raw.byteLength === 0) throw Errors.validation("Foto tidak terbaca.", { photo: "Foto wajib dikirim" });
  if (raw.byteLength > env().MAX_UPLOAD_MB * 1024 * 1024) throw Errors.validation(`Ukuran foto maksimal ${env().MAX_UPLOAD_MB} MB.`, { photo: "Foto terlalu besar" });
  return { status: (await detectFaces(raw)).status, mode: policy.face };
}

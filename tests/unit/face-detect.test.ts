/**
 * Pendeteksi wajah foto absensi (YuNet via opencv.js, di dalam proses). Foto wajah uji = astronaut NASA (domain publik) — bukan data karyawan.
 * Yang diuji: wajah terdeteksi (juga gelap), gambar tanpa wajah ditolak, wajah terlalu kecil tidak dihitung, kegagalan = UNCHECKED (fail-open) lalu pulih.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { detectFaces, faceDetectorReady, resetFaceDetectorForTest } from "@/server/face/detect";

const face = readFileSync(path.resolve(import.meta.dirname, "../fixtures/photos/wajah-astronaut.jpg"));
const noise = () => sharp({ create: { width: 600, height: 800, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 60 } } }).jpeg().toBuffer();
const shapes = () => sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><defs><linearGradient id="g"><stop offset="0" stop-color="#335"/><stop offset="1" stop-color="#ddc"/></linearGradient></defs><rect width="600" height="800" fill="url(#g)"/><circle cx="300" cy="400" r="120" fill="#a33"/><rect x="80" y="500" width="300" height="200" fill="#363"/></svg>')).jpeg().toBuffer();

beforeAll(async () => { const r = await faceDetectorReady(); expect(r, `pendeteksi gagal dimuat: ${r.reason}`).toMatchObject({ ok: true }); }, 60_000);
afterEach(() => { vi.restoreAllMocks(); });

describe("detectFaces", () => {
  it("foto wajah → FACE (satu wajah, skor tinggi)", async () => {
    const r = await detectFaces(face);
    expect(r).toMatchObject({ status: "FACE", count: 1 });
    expect(r.score!).toBeGreaterThan(0.8);
  });

  it("wajah dalam cahaya redup (25 %) tetap terdeteksi", async () => {
    const dark = await sharp(face).modulate({ brightness: 0.25 }).jpeg().toBuffer();
    expect((await detectFaces(dark)).status).toBe("FACE");
  });

  it("gambar TANPA wajah → NO_FACE: derau, bentuk/gradien, dan bagian badan saja", async () => {
    const body = await sharp(face).extract({ left: 0, top: 260, width: 512, height: 252 }).jpeg().toBuffer();   // badan & latar, tanpa kepala
    for (const [name, img] of [["derau", await noise()], ["bentuk", await shapes()], ["badan", body]] as const) {
      expect((await detectFaces(img)).status, name).toBe("NO_FACE");
    }
  });

  it("wajah sangat kecil di kejauhan (< 5 % lebar bingkai) tidak dihitung sebagai foto wajah karyawan", async () => {
    const tiny = await sharp(face).resize(120).extend({ top: 300, bottom: 300, left: 300, right: 300, background: "#888" }).jpeg().toBuffer();
    expect((await detectFaces(tiny)).status).toBe("NO_FACE");
  });

  it("berkas rusak tidak melempar galat: UNCHECKED dengan alasan", async () => {
    const r = await detectFaces(Buffer.from("bukan gambar sama sekali"));
    expect(r.status).toBe("UNCHECKED");
    expect(r.reason).toBeTruthy();
  });

  it("banyak permintaan serentak diserialkan dan hasilnya konsisten", async () => {
    const none = await noise();
    const rs = await Promise.all([face, none, face, none, face, none].map((b) => detectFaces(b)));
    expect(rs.map((r) => r.status)).toEqual(["FACE", "NO_FACE", "FACE", "NO_FACE", "FACE", "NO_FACE"]);
  });
});

describe("kegagalan memuat mesin (fail-open) dan pemulihan", () => {
  it("model tidak ditemukan → UNCHECKED (tidak melempar); tidak mencoba ulang tiap foto; pulih setelah reset", async () => {
    resetFaceDetectorForTest();
    vi.spyOn(process, "cwd").mockReturnValue("/tmp/tidak-ada-folder-model");
    const first = await detectFaces(face);
    expect(first.status).toBe("UNCHECKED");
    expect(first.reason).toMatch(/ENOENT|no such file|Cannot find module/i);
    const second = await detectFaces(face);               // dalam masa tunggu: tidak memuat ulang
    expect(second.status).toBe("UNCHECKED");
    expect(second.reason).toMatch(/gagal dimuat baru-baru ini/);
    expect((await faceDetectorReady()).ok).toBe(false);
    vi.restoreAllMocks();
    resetFaceDetectorForTest();
    expect((await detectFaces(face)).status).toBe("FACE");
  }, 60_000);
});

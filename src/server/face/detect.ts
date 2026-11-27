import "server-only";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import sharp from "sharp";

/**
 * Deteksi WAJAH pada foto absensi (ada/tidaknya wajah) — BUKAN pengenalan/pencocokan identitas (itu data biometrik; lihat docs/SECURITY.md).
 *
 * Mesin: YuNet (model ONNX 230 KB, lisensi MIT, OpenCV Zoo) dijalankan lewat opencv.js (WebAssembly, Apache-2.0) di dalam proses server — tanpa biner native,
 * tanpa jaringan keluar saat berjalan. Dimuat malas pada pemakaian pertama (≈0,3 dtk, memori WASM ≈ beberapa ratus MB selama proses hidup), lalu dipakai ulang.
 *
 * Perilaku: pemeriksaan DISERIALKAN (satu per satu) dan memberi kesempatan event-loop bernapas; gagal apa pun → "UNCHECKED" (fail-open: kerusakan pendeteksi tidak boleh
 * mengunci absensi), dicatat ke log, dan percobaan muat ulang ditunda 60 detik agar tidak mengulang kegagalan mahal pada tiap foto.
 */
export type FaceStatus = "FACE" | "NO_FACE" | "UNCHECKED";
export interface FaceResult { status: FaceStatus; count: number; score: number | null; reason?: string }

/** Berkas model ada di `public/models` (ikut tersalin ke image Docker bersama `public/`). */
const MODEL_FILE = "face_detection_yunet_2023mar.onnx";
const MODEL_PATH = () => path.join(process.cwd(), "public", "models", MODEL_FILE);
/** Sisi terpanjang gambar yang diperiksa (foto 12 MP diperkecil dulu: cepat, dan wajah selfie tetap besar). */
const MAX_SIDE = 640;
/** Keyakinan minimum YuNet agar sebuah deteksi dihitung wajah. */
export const SCORE_MIN = 0.6;
/** Lebar wajah minimum relatif terhadap sisi terpanjang: wajah "titik kecil" di kejauhan tidak dihitung sebagai foto wajah karyawan. */
export const MIN_FACE_RATIO = 0.05;
const RETRY_AFTER_MS = 60_000;

interface CvMat { rows: number; delete(): void; floatPtr(row: number): Float32Array }
interface YuNet { detect(img: CvMat, out: CvMat): unknown; setInputSize(s: unknown): void; delete(): void }
interface Cv {
  Mat: new () => CvMat;
  Size: new (w: number, h: number) => unknown;
  CV_8UC3: number; COLOR_RGB2BGR: number;
  matFromArray(rows: number, cols: number, type: number, data: Uint8Array): CvMat;
  cvtColor(src: CvMat, dst: CvMat, code: number): void;
  FS: { unlink(path: string): void };
  FS_createDataFile(parent: string, name: string, data: Uint8Array, canRead: boolean, canWrite: boolean, canOwn: boolean): void;
  FaceDetectorYN: new (model: string, config: string, inputSize: unknown, score: number, nms: number, topK: number) => YuNet;
}

let engine: Promise<{ cv: Cv; net: YuNet }> | null = null;
let failedAt = 0;
let chain: Promise<unknown> = Promise.resolve();
let warned = false;

async function load(): Promise<{ cv: Cv; net: YuNet }> {
  // opencv.js (CJS) mengekspor objek "thenable" yang selesai saat runtime WASM siap. Dimuat lewat createRequire — bukan `import()` — karena namespace ESM dari objek thenable
  // gagal pada antarmuka modul bundler/vitest ("Promise.prototype.then called on incompatible receiver"). Jejak berkas untuk Docker standalone: next.config (outputFileTracingIncludes).
  const cv = (await createRequire(path.join(process.cwd(), "package.json"))("@techstark/opencv-js")) as Cv;
  if (typeof cv.FaceDetectorYN !== "function") throw new Error("opencv.js tanpa FaceDetectorYN");
  const bytes = new Uint8Array(readFileSync(MODEL_PATH()));
  try { cv.FS.unlink(`/${MODEL_FILE}`); } catch { /* belum ada */ }                 // idempoten: percobaan ulang setelah galat tidak boleh gagal karena berkas sudah tertulis
  cv.FS_createDataFile("/", MODEL_FILE, bytes, true, false, false);
  const net = new cv.FaceDetectorYN(`/${MODEL_FILE}`, "", new cv.Size(MAX_SIDE, MAX_SIDE), SCORE_MIN, 0.3, 5000);
  return { cv, net };
}

function getEngine(): Promise<{ cv: Cv; net: YuNet }> {
  if (!engine) {
    if (failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return Promise.reject(new Error("pendeteksi wajah gagal dimuat baru-baru ini"));
    engine = load().catch((e) => { engine = null; failedAt = Date.now(); throw e; });
  }
  return engine;
}

const tick = () => new Promise<void>((r) => setImmediate(r));

async function run(bytes: Uint8Array): Promise<FaceResult> {
  const { cv, net } = await getEngine();
  const { data, info } = await sharp(bytes, { failOn: "error", limitInputPixels: 80_000_000 })
    .rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  await tick();
  const rgb = cv.matFromArray(info.height, info.width, cv.CV_8UC3, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  const bgr = new cv.Mat(); const out = new cv.Mat();
  try {
    cv.cvtColor(rgb, bgr, cv.COLOR_RGB2BGR);
    net.setInputSize(new cv.Size(info.width, info.height));
    net.detect(bgr, out);
    const minW = MIN_FACE_RATIO * Math.max(info.width, info.height);
    let count = 0, best = 0;
    for (let i = 0; i < out.rows; i++) {
      const r = out.floatPtr(i);                       // [x, y, w, h, 10 titik wajah…, skor]
      const w = r[2]!, score = r[14]!;
      if (score >= SCORE_MIN && w >= minW) { count++; best = Math.max(best, score); }
    }
    return count > 0 ? { status: "FACE", count, score: Math.round(best * 1000) / 1000 } : { status: "NO_FACE", count: 0, score: null };
  } finally { rgb.delete(); bgr.delete(); out.delete(); }
}

/** Periksa apakah foto memuat wajah. Tidak pernah melempar: kegagalan → status "UNCHECKED". */
export async function detectFaces(bytes: Uint8Array): Promise<FaceResult> {
  const job = chain.then(async () => {
    try { return await run(bytes); }
    catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      if (!warned) { warned = true; console.warn(`[face] pemeriksaan wajah gagal (foto diterima tanpa pemeriksaan): ${reason}`); }
      return { status: "UNCHECKED", count: 0, score: null, reason } satisfies FaceResult;
    }
  });
  chain = job.catch(() => undefined);
  return job;
}

/** Kesiapan pendeteksi (untuk halaman Pengaturan): memuat mesin bila belum. */
export async function faceDetectorReady(): Promise<{ ok: boolean; reason?: string }> {
  try { await getEngine(); return { ok: true }; }
  catch (e) { return { ok: false, reason: e instanceof Error ? e.message : String(e) }; }
}

/** Hanya untuk tes: lupakan mesin & status gagal. */
export function resetFaceDetectorForTest(): void { engine = null; failedAt = 0; warned = false; chain = Promise.resolve(); }

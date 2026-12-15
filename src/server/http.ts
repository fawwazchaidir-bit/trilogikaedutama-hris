import "server-only";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z, ZodError, type ZodType } from "zod";
import { AppError, Errors } from "./errors";
import { env } from "./env";
import { zodFieldErrors } from "./validate";
import { requestMeta, type RequestMeta } from "./request-context";
import { requireApiUser } from "./auth/current";
import type { SessionUser } from "./auth/session";

const MAX_BODY_BYTES = 1_000_000;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Respons sukses dengan status khusus (mis. 201). */
export class ApiResult {
  constructor(readonly data: unknown, readonly status = 200, readonly headers?: HeadersInit) {}
}
export const created = (data: unknown) => new ApiResult(data, 201);

/**
 * Perlindungan CSRF untuk request yang mengubah data. Cookie sesi sudah SameSite=Lax; ini lapis kedua:
 * header Origin harus sama dengan Host yang dituju (browser selalu mengirim Origin pada request lintas-situs
 * dan tidak bisa dipalsukan oleh halaman web lain).
 */
export function assertSameOrigin(req: Request): void {
  if (SAFE_METHODS.has(req.method)) return;
  // X-Forwarded-Host hanya dipercaya bila aplikasi memang berada di belakang proxy tepercaya.
  const host = (env().TRUST_PROXY ? req.headers.get("x-forwarded-host") : null) ?? req.headers.get("host");
  const origin = req.headers.get("origin");
  if (origin) {
    let originHost: string | null = null;
    try { originHost = new URL(origin).host; } catch { /* fallthrough */ }
    if (originHost && host && originHost === host) return;
    throw Errors.forbidden("Permintaan ditolak (asal tidak sesuai).");
  }
  const site = req.headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "none") return;
  throw Errors.forbidden("Permintaan ditolak (asal tidak diketahui).");
}

export async function readJson<T>(req: Request, schema: ZodType<T>, maxBytes = MAX_BODY_BYTES): Promise<T> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) throw Errors.badRequest("Content-Type harus application/json.");
  const text = await req.text();
  if (text.length > maxBytes) throw Errors.badRequest("Isi permintaan terlalu besar.");
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw Errors.badRequest("JSON tidak valid."); }
  return schema.parse(body);
}

/** Ubah galat apa pun menjadi respons JSON yang aman (pesan guard database kita ditulis untuk pengguna; sisanya disamarkan). */
/** JSON API tidak boleh disimpan cache (browser/proxy/CDN): isinya data pribadi (gaji, absensi, rekening tersamar). */
const NO_STORE = { "Cache-Control": "no-store" } as const;
const json = (body: unknown, init: { status?: number; headers?: HeadersInit } = {}): NextResponse => {
  const h = new Headers(init.headers);
  if (!h.has("cache-control")) h.set("cache-control", NO_STORE["Cache-Control"]);
  return NextResponse.json(body, { status: init.status, headers: h });
};

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return json(
      { error: { code: err.code, message: err.message, fieldErrors: err.fieldErrors, ...err.extra } },
      { status: err.status },
    );
  }
  if (err instanceof ZodError) {
    const fieldErrors = zodFieldErrors(err);
    const first = Object.values(fieldErrors)[0] ?? "Data tidak valid.";
    return json({ error: { code: "VALIDATION", message: first, fieldErrors } }, { status: 422 });
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return json({ error: { code: "CONFLICT", message: "Data dengan nilai yang sama sudah ada." } }, { status: 409 });
    }
    // P2023: nilai kolom tidak sesuai tipenya — di sini hampir selalu id ngawur pada URL (bukan UUID) → sama dengan "tidak ada".
    if (err.code === "P2025" || err.code === "P2023") {
      return json({ error: { code: "NOT_FOUND", message: "Data tidak ditemukan." } }, { status: 404 });
    }
    if (err.code === "P2003") {
      return json({ error: { code: "CONFLICT", message: "Data masih dipakai oleh data lain." } }, { status: 409 });
    }
  }
  // Guard database (trigger) — pesan trigger kita memang ditulis untuk pengguna dan diawali "HRIS-GUARD:".
  const msg = err instanceof Error ? err.message : "";
  const guard = /HRIS-GUARD: ([^\n"]+)/.exec(msg)?.[1];
  if (guard) return json({ error: { code: "CONFLICT", message: guard.trim() } }, { status: 409 });
  if (/violates check constraint/i.test(msg)) {
    return json({ error: { code: "VALIDATION", message: "Data ditolak oleh aturan integritas database. Periksa kembali isian." } }, { status: 422 });
  }
  // Jangan bocorkan detail internal ke pengguna.
  console.error("[api] unhandled error:", err);
  return json({ error: { code: "INTERNAL", message: "Terjadi kesalahan pada server. Coba lagi." } }, { status: 500 });
}

interface HandlerArgs<P> {
  req: Request;
  actor: SessionUser;
  params: P;
  meta: RequestMeta;
}

interface PublicHandlerArgs<P> {
  req: Request;
  params: P;
  meta: RequestMeta;
}

type RouteContext<P> = { params: Promise<P> };

/** Route handler terautentikasi: cek Origin → sesi → jalankan → serialisasi hasil/error. */
export function route<P = Record<string, never>>(
  handler: (args: HandlerArgs<P>) => Promise<unknown>,
  opts: { allowMustChange?: boolean; /** Permintaan latar belakang (bukan tindakan pengguna): tidak menggeser jendela idle sesi. */ passiveSession?: boolean } = {},
) {
  return async (req: Request, ctx?: RouteContext<P>): Promise<Response> => {
    try {
      assertSameOrigin(req);
      const actor = await requireApiUser({ allowMustChange: opts.allowMustChange, passive: opts.passiveSession });
      const params = (ctx?.params ? await ctx.params : {}) as P;
      return toResponse(await handler({ req, actor, params, meta: requestMeta(req.headers) }));
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Route handler publik (hanya login). Tetap memeriksa Origin. */
export function publicRoute<P = Record<string, never>>(handler: (args: PublicHandlerArgs<P>) => Promise<unknown>) {
  return async (req: Request, ctx?: RouteContext<P>): Promise<Response> => {
    try {
      assertSameOrigin(req);
      const params = (ctx?.params ? await ctx.params : {}) as P;
      return toResponse(await handler({ req, params, meta: requestMeta(req.headers) }));
    } catch (err) {
      return errorResponse(err);
    }
  };
}

function toResponse(result: unknown): Response {
  if (result instanceof Response) return result;
  if (result instanceof ApiResult) return json({ data: result.data }, { status: result.status, headers: result.headers });
  return json({ data: result ?? null });
}

/** Isi JSON permintaan apa adanya; validasi dilakukan oleh service (`parseInput`) agar aturan sama di semua jalur. */
export async function readBody(req: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  return readJson(req, z.unknown(), maxBytes);
}

/** Query string → objek (nilai kosong diabaikan). Divalidasi oleh service. */
export function queryObject(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URL(req.url).searchParams) if (v !== "") out[k] = v;
  return out;
}

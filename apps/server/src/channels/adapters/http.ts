/** What every adapter shares: calls to the provider (through the server's guarded fetch) and constant-time checks. */
import { createHash, createHmac } from "node:crypto";
import { safeEqual } from "../../lib/crypto.js";
import { outboundProblem } from "../../lib/outbound.js";
import { safeFetch } from "../../knowledge/safeFetch.js";
import type { Connection, SendResult } from "../adapter.js";
import { hostAllowed } from "../hosts.js";

export const PROVIDER_TIMEOUT_MS = 15_000;

/**
 * True when the two strings are equal, compared in constant time (a missing value never matches). Both are hashed
 * first, so the time does not depend on where they differ nor on the expected value's length.
 */
export function sameSecret(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected) return false;
  const digest = (x: string) => createHash("sha256").update(x, "utf8").digest();
  return safeEqual(digest(given), digest(expected));
}

/** `sha256=<hex>` of the body, signed with `secret`. */
export const hmacSha256Hex = (secret: string, body: Uint8Array) => createHmac("sha256", secret).update(body).digest("hex");

export interface ProviderAnswer {
  status: number;
  json: unknown;
  text: string;
  headers: Record<string, string>;
}

/** A provider address this server does not call (production: not https://, or another host than the provider's own). */
export class ProviderAddressRefused extends Error {
  constructor() {
    super("the provider address is not one this server calls: https:// to the provider's own host, or one listed in CHANNEL_PROVIDER_HOSTS");
  }
}

/**
 * A provider answered with a redirect. Not followed: the token would go with the call to an address nobody checked, so
 * the address saved must be the one that answers.
 */
export class ProviderRedirected extends Error {
  constructor(status: number) {
    super(`the provider address answered with a redirect (HTTP ${status}), which is not followed: save the address that answers itself`);
  }
}

/** One call to the provider. Throws on a network failure (the caller turns it into a retry) and on a redirect. */
export async function callProvider(
  conn: Pick<Connection, "allowPrivate" | "hosts">,
  url: string,
  init: { method: "GET" | "POST"; headers?: Record<string, string>; json?: unknown },
  signal?: AbortSignal,
): Promise<ProviderAnswer> {
  // Checked again at each call: the server's settings may have changed since the address was saved.
  if (!hostAllowed(url, conn.hosts ?? null)) throw new ProviderAddressRefused();
  const res = await safeFetch(url, {
    allowPrivate: conn.allowPrivate,
    method: init.method,
    timeoutMs: PROVIDER_TIMEOUT_MS,
    maxRedirects: 0,
    maxBytes: 256 * 1024,
    accept: "application/json",
    userAgent: "m-ai-a-channels/1.0",
    headers: { ...(init.json !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    ...(signal ? { signal } : {}),
  });
  if (res.status >= 300 && res.status < 400) throw new ProviderRedirected(res.status);
  let json: unknown = null;
  try {
    json = res.body ? JSON.parse(res.body) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text: res.body, headers: res.headers };
}

/**
 * Fetch a file the person sent from the provider (a photo, a document), through the same guard as every call: the
 * provider's own hosts (`hosts`, added to the connection's for a provider whose files are on another host of its own),
 * no redirect followed, at most `maxBytes`. Null when the provider has it no more (404, 410). Throws otherwise.
 */
export async function downloadFromProvider(
  conn: Pick<Connection, "allowPrivate" | "hosts">,
  url: string,
  opts: { headers?: Record<string, string>; maxBytes: number; hosts?: readonly string[] },
  signal?: AbortSignal,
): Promise<{ data: Uint8Array; mime: string | null } | null> {
  const allowed = conn.hosts && opts.hosts ? [...conn.hosts, ...opts.hosts] : (conn.hosts ?? null);
  if (!hostAllowed(url, allowed)) throw new ProviderAddressRefused();
  const res = await safeFetch(url, {
    allowPrivate: conn.allowPrivate,
    method: "GET",
    timeoutMs: PROVIDER_TIMEOUT_MS * 2,
    maxRedirects: 0,
    maxBytes: opts.maxBytes,
    accept: "*/*",
    userAgent: "m-ai-a-channels/1.0",
    ...(opts.headers ? { headers: opts.headers } : {}),
    ...(signal ? { signal } : {}),
  });
  if (res.status >= 300 && res.status < 400) throw new ProviderRedirected(res.status);
  if (res.status === 404 || res.status === 410) return null;
  if (res.status < 200 || res.status >= 300) throw new Error(`the provider answered HTTP ${res.status} for the file`);
  return { data: new Uint8Array(res.bytes), mime: res.contentType ? res.contentType.split(";")[0]!.trim().toLowerCase() || null : null };
}

/** A network failure as a send result: worth trying again; the message names the kind of failure, never a secret. */
export function networkFailure(err: unknown, allowPrivate: boolean): SendResult {
  if (err instanceof ProviderAddressRefused || err instanceof ProviderRedirected) return { ok: false, retry: false, error: err.message };
  const p = outboundProblem(err, allowPrivate);
  return { ok: false, retry: p.code !== "blocked_address", unanswered: true, error: p.message };
}

/** Seconds from a Retry-After header, in ms. */
export function retryAfterMs(headers: Record<string, string>): number | undefined {
  const v = headers["retry-after"];
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n * 1000 : undefined;
}

/** A provider's own error text for the console: one line, bounded, with anything looking like a token masked. */
export const providerText = (s: unknown) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .replace(/\b(?:bot)?\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "[token]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[token]")
    .slice(0, 300);

export const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : v === null || v === undefined ? fallback : String(v));
export const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

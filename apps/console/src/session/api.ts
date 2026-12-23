/**
 * Every call of the console goes through here: one place for how a request is made and proven.
 *
 * Target (design note "Sessione della console nel browser" §2.3): an HttpOnly cookie the page cannot read, a fixed
 * console header on every request, and a header with the session's public id.
 *
 * DEVELOPMENT BRIDGE until this console signs in through the server's cookie session: today's sign-in answers a
 * bearer token, which is kept in this module's memory only (never in storage, the address or the DOM) and lost on
 * reload. The server has the cookie session (#172); moving this console onto it and removing `bridge*` below is
 * lane C's follow-up. Until then CONSOLE_PREVIEW=true stays off in every release (§5, docs/configuration.md); with
 * `platform` only the provider's staff sign in here, on this bridge.
 */

/** Fixed console header (§2.3 check 1). Its name is a placeholder until the server reads it. */
export const CONSOLE_HEADER = "X-M-AI-A-Console";

/** One sign-in's credential. A new sign-in is a new object, even with the same text (a typed admin key). */
let bridge: { credential: string } | null = null;

/** Development bridge: the credential today's sign-in returned, in memory. */
export function bridgeSignIn(credential: string): void {
  bridge = { credential };
}

export function bridgeSignOut(): void {
  bridge = null;
}

export function bridgeSignedIn(): boolean {
  return bridge !== null;
}

/** An error the server answered, with its stable code and reason (AGENTS.md: errors carry a code). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly reason: string | undefined,
    readonly details: Record<string, unknown> | undefined,
    message: string,
  ) {
    super(message);
  }
}

/** A 401 that refuses a mistyped or already used code (My account's authenticator app), not the session. */
const CODE_REFUSED = ["code_wrong", "code_used"];

/** Called once when a signed-in request is refused as unauthenticated: the session ended. */
let onEnded: (() => void) | null = null;
export function onSessionEnded(fn: (() => void) | null): void {
  onEnded = fn;
}

export interface CallOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  /** Development bridge: a credential to check before it is signed in (its refusal ends no session). */
  credential?: string;
  /** Headers of this call only (a confirmation code); never Authorization or the console's own. */
  headers?: Readonly<Record<string, string>>;
}

/**
 * CONSOLE_PREVIEW=platform: this console is for the provider's staff (and the support sessions they open). Anyone else
 * is refused on their first call; the sign-in made here is ended and the page goes to the classic console.
 */
export const CLASSIC_CONSOLE = "/admin/";
export const CONSOLE_PLATFORM_ONLY = "console_platform_only";
/** Where the page goes; replaced in tests. */
export const leave = { to: (path: string): void => window.location.replace(path) };

/** One request, refused or not: the response when the server agreed, else an ApiError with its code. */
async function request(path: string, opts: CallOptions, accept: string): Promise<Response> {
  const headers: Record<string, string> = { ...opts.headers, Accept: accept, [CONSOLE_HEADER]: "1" };
  // A FormData body (files) goes as is: the browser writes its multipart Content-Type with the boundary.
  const form = opts.body instanceof FormData;
  if (opts.body !== undefined && !form) headers["Content-Type"] = "application/json";
  // The sign-in this request is sent for: a refusal ends that sign-in only, never one made since.
  const sentFor = opts.credential !== undefined ? { credential: opts.credential } : path.startsWith("/v1/") ? bridge : null;
  if (sentFor) headers.Authorization = `Bearer ${sentFor.credential}`;
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : form ? (opts.body as FormData) : JSON.stringify(opts.body),
      credentials: "same-origin",
      cache: "no-store",
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "unreachable", undefined, undefined, "network");
  }
  if (res.ok) return res;
  const body: unknown = await res.json().catch(() => null);
  const e = (body as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null)?.error;
  // A proxy or gateway in front of the server answers without the server's error: its status says what happened. 503 and
  // 508 (a shared host's limit of requests at once) are a busy server's, as in the classic console.
  const gateway = res.status === 504 ? "timeout" : res.status === 502 ? "unreachable" : res.status === 503 || res.status === 508 ? "busy" : "unknown";
  const err = new ApiError(res.status, e?.code ?? gateway, e?.details?.reason as string | undefined, e?.details, e?.message ?? res.statusText);
  if (res.status === 401 && !CODE_REFUSED.includes(err.reason ?? "") && sentFor !== null && sentFor === bridge) {
    bridge = null;
    onEnded?.();
  }
  if (res.status === 403 && err.reason === CONSOLE_PLATFORM_ONLY && sentFor !== null) {
    if (sentFor === bridge) bridge = null;
    // Ends the sign-in made here (the server lets this call through), even as the page leaves.
    void fetch("/v1/admin/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${sentFor.credential}`, [CONSOLE_HEADER]: "1" },
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
    leave.to(CLASSIC_CONSOLE);
    // The page is leaving: the call stays pending, so nothing is drawn for a person this console is not for.
    return new Promise<never>(() => undefined);
  }
  throw err;
}

export async function api<T>(path: string, opts: CallOptions = {}): Promise<T> {
  const res = await request(path, opts, "application/json");
  // 202 answers carry what was started (a sync's source, an eval run): only 204 has no body.
  if (res.status === 204) return undefined as T;
  return (await res.json().catch(() => null)) as T;
}

/** The pictures a page may show from a blob: raster images only. Anything else, SVG included, is offered as a download. */
export const isPicture = (contentType: string | null): boolean => ["image/png", "image/jpeg", "image/gif", "image/webp"].includes((contentType ?? "").split(";")[0]!.trim().toLowerCase());

/**
 * A picture behind the sign-in (a visitor's attached image), for a thumbnail: null when the server answers anything but
 * a raster image. Once the new console moves onto #172's cookie session, a plain <img src> works and this helper can go.
 */
export async function blob(path: string, opts: Pick<CallOptions, "signal"> = {}): Promise<Blob | null> {
  const res = await request(path, opts, "image/png, image/jpeg, image/gif, image/webp");
  if (!isPicture(res.headers.get("content-type"))) {
    await res.body?.cancel();
    return null;
  }
  return res.blob();
}

/** Files still on their way; `abortDownloads` stops them when the person changes. */
const downloads = new Set<AbortController>();

/** Between two people: a file the last one asked for is never saved once they are gone. */
export function abortDownloads(): void {
  for (const c of downloads) c.abort();
  downloads.clear();
}

/**
 * A file the server makes (a CSV export), saved by the browser under the server's name for it, else `fallbackName`.
 * It is stopped only when the person changes (`abortDownloads`).
 */
export async function download(path: string, fallbackName: string, opts: Omit<CallOptions, "signal"> = {}): Promise<void> {
  const own = new AbortController();
  downloads.add(own);
  const { signal } = own;
  try {
    const res = await request(path, { ...opts, signal }, "*/*");
    const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
    const blob = await res.blob();
    // The answer can be whole before the abort reaches it: check again before anything is saved.
    signal.throwIfAborted();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } finally {
    downloads.delete(own);
  }
}

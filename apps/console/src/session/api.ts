/**
 * Every call of the console goes through here: one place for how a request is made and proven.
 *
 * Target (design note "Sessione della console nel browser" §2.3): an HttpOnly cookie the page cannot read, a fixed
 * console header on every request, and a header with the session's public id.
 *
 * DEVELOPMENT BRIDGE until the server's cookie session lands: today's sign-in answers a bearer token, which is
 * kept in this module's memory only (never in storage, the address or the DOM) and lost on reload. The cookie PR
 * removes `bridge*` below; until then the server's CONSOLE_PREVIEW stays off in every release (§5).
 */

/** Fixed console header (§2.3 check 1). Its name is a placeholder until the server reads it. */
export const CONSOLE_HEADER = "X-M-AI-A-Console";

let bridgeCredential: string | null = null;

/** Development bridge: the credential today's sign-in returned, in memory. */
export function bridgeSignIn(credential: string): void {
  bridgeCredential = credential;
}

export function bridgeSignOut(): void {
  bridgeCredential = null;
}

export function bridgeSignedIn(): boolean {
  return bridgeCredential !== null;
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

/** Called once when a signed-in request is refused as unauthenticated: the session ended. */
let onEnded: (() => void) | null = null;
export function onSessionEnded(fn: (() => void) | null): void {
  onEnded = fn;
}

export interface CallOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

/** One request, refused or not: the response when the server agreed, else an ApiError with its code. */
async function request(path: string, opts: CallOptions, accept: string): Promise<Response> {
  const headers: Record<string, string> = { Accept: accept, [CONSOLE_HEADER]: "1" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const signedIn = bridgeCredential !== null && path.startsWith("/v1/");
  if (signedIn) headers.Authorization = `Bearer ${bridgeCredential}`;
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: "same-origin",
      cache: "no-store",
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "network", undefined, undefined, "network");
  }
  if (res.ok) return res;
  const body: unknown = await res.json().catch(() => null);
  const e = (body as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null)?.error;
  const err = new ApiError(res.status, e?.code ?? "unknown", e?.details?.reason as string | undefined, e?.details, e?.message ?? res.statusText);
  if (res.status === 401 && signedIn) {
    bridgeCredential = null;
    onEnded?.();
  }
  throw err;
}

export async function api<T>(path: string, opts: CallOptions = {}): Promise<T> {
  const res = await request(path, opts, "application/json");
  if (res.status === 204 || res.status === 202) return undefined as T;
  return (await res.json().catch(() => null)) as T;
}

/** A file the server makes (a CSV export), saved by the browser under the server's name for it, else `fallbackName`. */
export async function download(path: string, fallbackName: string, opts: CallOptions = {}): Promise<void> {
  const res = await request(path, opts, "*/*");
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Every call of the console goes through here: one place for how a request is made and whose it is.
 *
 * Whoever is signed in is in the browser's cookie (ADR 0008), which this page cannot read: it holds no credential, in
 * memory or storage. Every request carries the console header, which no page of another site can send, and those to /v1
 * name the session this tab is on by its public id, which opens nothing by itself. So a reload and a new tab find the
 * session again, and a tab left on one person never writes into another's.
 */
import type { ConsoleSessionInfo, Me } from "@m-ai-a/protocol";

/** The console's own header (protocol CONSOLE_HEADER; written here so the page does not load every schema for it). */
export const CONSOLE_HEADER = "X-M-AI-A-Console";
/** The public id of the session this tab is on (protocol CONSOLE_SESSION_HEADER). */
export const SESSION_HEADER = "X-M-AI-A-Session";
/** A sign-out whose answer leaves the browser's cookie alone (protocol CONSOLE_KEEP_COOKIE_HEADER). */
export const KEEP_COOKIE_HEADER = "X-M-AI-A-Keep-Cookie";

/** One sign-in as this tab knows it. A new sign-in is a new object; the same person's session replaced in another tab changes its id. */
let current: { id: string } | null = null;

/** From now on this tab's requests are made on this session (null: on none). */
export function runOn(id: string | null): void {
  current = id === null ? null : { id };
}

/** The session this tab is on, by its public id. */
export const sessionId = (): string | null => current?.id ?? null;

/** An operator's tab inside a customer's console: it names the support session, never the operator's own. */
const SUPPORT_ID = /^sps_[0-9A-Z]{26}$/;
export const isSupportId = (id: unknown): id is string => typeof id === "string" && SUPPORT_ID.test(id);

/** An error the server answered, with its stable code and reason (AGENTS.md: errors carry a code). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly reason: string | undefined,
    readonly details: Record<string, unknown> | undefined,
    message: string,
    /** Seconds to wait before trying again, when the server says so (Retry-After). */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

/** The code of an answer that names no error of the server's: it came from something in front of it. */
const UNNAMED = "unknown";

/**
 * Of a 401, 403 or 404, by its error: the server's own refusal, which names its code, and not a page in the place of its answer (a proxy's, a firewall's),
 * nor `busy`, which refuses nothing: with a 404 it is said for a server that is off (deploy/unavailable). Nothing else ends a session.
 */
export const saidByServer = (error: { code?: string } | null | undefined): boolean => !!error?.code && error.code !== UNNAMED && error.code !== "busy";
/** A page with 200 in the place of the answer. */
const notAnAnswer = (status: number) => new ApiError(status, UNNAMED, undefined, undefined, "not an answer");

/** What the session module does when a request learns that this tab's session is over, or that the browser is on another one. */
export interface SessionWatch {
  /**
   * Refused as unauthenticated: the session ended. Called once. `between`: a support session's request came without a live
   * operator's session; the operator may be signing in again, and the browser not have the new cookie yet.
   */
  ended: (between: boolean) => void;
  /**
   * Signed in again in another tab: true when it is the same person, who goes on with that session here; false when it is
   * someone else, and this tab starts over with them; "kept" when it is someone else and something is typed here: the
   * session of this tab ended, and its pages stay under a sign-in.
   */
  changed: (now: ConsoleSessionInfo) => boolean | "kept";
}
let watch: SessionWatch | null = null;
export function watchSession(w: SessionWatch | null): void {
  watch = w;
}

export interface CallOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  /** Another session than this tab's, by its public id: one just made and not taken yet, or one to end. Its refusal ends nothing here. */
  session?: string;
  /** Headers of this call only (a confirmation code); never the console's own. */
  headers?: Readonly<Record<string, string>>;
}

/**
 * CONSOLE_PREVIEW=platform: this console is for the provider's staff (and the support sessions they open). Anyone else
 * is refused, at the sign-in or on their first call; a session of theirs is ended and the page goes to the classic console.
 */
export const CLASSIC_CONSOLE = "/admin/";
/** Its sign-in page, which says there where one is (SENT_HERE in its lib/auth.js): a fixed word, the same for everyone refused. */
export const CLASSIC_SIGN_IN = "/admin/#/sign-in-here";
export const CONSOLE_PLATFORM_ONLY = "console_platform_only";
/** Where the page goes; replaced in tests. */
export const leave = { to: (path: string): void => window.location.replace(path) };

/** The reasons of a 401 that is about a code just typed, not about the session. */
const MISTYPED = new Set(["code_wrong", "code_used"]);

/** What a request hears that the server refused because the browser is on someone else's session: this page's own is over. */
const sessionOver = () => new ApiError(401, "session_ended", "session_ended", undefined, "the session of this page is over");

/** The answer of a call whose page is going away: it never comes, so nothing is drawn after it. */
const never = () => new Promise<never>(() => undefined);

/** One request, refused or not: the response when the server agreed, else an ApiError with its code. `again`: sent a second time. */
async function request(path: string, opts: CallOptions, accept: string, again = false): Promise<Response> {
  // The sign-in this request is sent for: a refusal ends that sign-in only, never one made since.
  const sentFor = opts.session !== undefined ? { id: opts.session } : path.startsWith("/v1/") ? current : null;
  const named = sentFor?.id;
  const headers: Record<string, string> = { ...opts.headers, Accept: accept, [CONSOLE_HEADER]: "1" };
  if (named !== undefined) headers[SESSION_HEADER] = named;
  // A FormData body (files) goes as is: the browser writes its multipart Content-Type with the boundary.
  const form = opts.body instanceof FormData;
  if (opts.body !== undefined && !form) headers["Content-Type"] = "application/json";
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
  // A 404 that the server did not write (a host whose application is switched off) says nothing of what was asked for,
  // which may well be there: a 502, the server is away.
  const status = res.status === 404 && !saidByServer(e) ? 502 : res.status;
  // A proxy or gateway in front of the server answers without the server's error: its status says what happened. 503 and
  // 508 (a shared host's limit of requests at once) are a busy server's, as in the classic console.
  const gateway = status === 504 ? "timeout" : status === 502 ? "unreachable" : status === 503 || status === 508 ? "busy" : UNNAMED;
  const err = new ApiError(status, e?.code ?? gateway, e?.details?.reason as string | undefined, e?.details, e?.message ?? res.statusText, Number(res.headers.get("retry-after")) || undefined);
  if (sentFor !== null && sentFor === current) {
    const replaced = res.status === 409 && err.reason === "session_changed" && !isSupportId(named);
    // A mistyped code (setting up the authenticator app in My account) is a 401 too, and the session is still there.
    const over = res.status === 401 && saidByServer(err) && !MISTYPED.has(err.reason ?? "");
    if (over || replaced) {
      // Refused before the server did anything. For the session this tab has since moved from: once more, on the one it is on.
      if (named !== current.id) return request(path, opts, accept);
      const now = replaced ? (err.details?.session as ConsoleSessionInfo | undefined) : undefined;
      if (now && now.id !== named) {
        const goesOn = watch?.changed(now);
        if (goesOn === "kept") throw sessionOver();
        if (!goesOn) return never();
        current.id = now.id;
        return request(path, opts, accept);
      }
      if (!replaced) {
        const between = isSupportId(named) && err.reason === "session_ended";
        // Refused before the server did anything: once more, on the cookie the browser may have by now.
        if (between && !again) return request(path, opts, accept, true);
        current = null;
        watch?.ended(between);
      }
    }
  } else if (sentFor !== null && opts.session === undefined && err.reason === "session_changed") throw sessionOver(); // another request found it first
  if (res.status === 403 && err.reason === CONSOLE_PLATFORM_ONLY) {
    if (sentFor !== null) {
      if (sentFor === current) current = null;
      endSession(sentFor.id);
    }
    leave.to(CLASSIC_SIGN_IN);
    // Nothing is drawn for a person this console is not for.
    return never();
  }
  throw err;
}

/**
 * The sessions of this browser that somebody left and the server has not confirmed as ended, by public id: kept for the
 * pages opened next too, so that none of them opens the console on one (session.tsx, `find`).
 */
const LEFT_KEY = "m-ai-a-console-left";
function leftIds(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(LEFT_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
function keepLeft(ids: string[]): void {
  try {
    if (ids.length) localStorage.setItem(LEFT_KEY, JSON.stringify(ids.slice(-5)));
    else localStorage.removeItem(LEFT_KEY);
  } catch {
    // Storage refused: this page goes on trying, the next one does not know.
  }
}
/** Somebody left this session: it is to be ended, by this page or by the next one opened. */
export const leaveSession = (id: string): void => keepLeft([...leftIds().filter((other) => other !== id), id]);
/**
 * Whether somebody left the browser's session of now ("now"; `id`, null: it has none), or one that is over since ("over":
 * the server ended it, and its answer never came). Every one left but that of now is gone from this browser, and forgotten.
 */
export function wasLeft(id: string | null): "now" | "over" | false {
  const left = leftIds();
  if (!left.length) return false;
  if (id !== null && left.includes(id)) return "now";
  keepLeft([]);
  return id === null && "over";
}
/**
 * Asks the server to end it: "ended" (204, or over already: 401), "gone" when it names another one, in this browser by
 * now (409), or false: everything else says nothing of the session, whatever its status, and it is asked again.
 * The cookie stays as it is (it opens nothing any more): a late answer that cleared it would take the session of whoever
 * signed in meanwhile.
 */
export async function endLeft(id: string): Promise<"ended" | "gone" | false> {
  const headers = { [CONSOLE_HEADER]: "1", [SESSION_HEADER]: id, [KEEP_COOKIE_HEADER]: "1" };
  const res = await fetch("/v1/admin/logout", { method: "POST", headers, credentials: "same-origin", keepalive: true }).catch(() => null);
  const body: unknown = res && res.status !== 204 ? await res.json().catch(() => null) : null;
  const error = (body as { error?: { code?: string; details?: { session?: ConsoleSessionInfo } } } | null)?.error;
  const now = error?.details?.session?.id;
  const ended = res?.status === 204 || (res?.status === 401 && saidByServer(error));
  if (!ended && !(res?.status === 409 && now !== undefined && now !== id)) return false;
  keepLeft(leftIds().filter((other) => other !== id));
  return ended ? "ended" : "gone";
}
/** Ends the session this tab is on. Anything but the server's 204 is an error, a page answered in its place (200) included. */
export async function endThis(): Promise<void> {
  const res = await request("/v1/admin/logout", { method: "POST" }, "application/json");
  if (res.status !== 204) throw notAnAnswer(res.status);
}

/** Ends the browser's session of this public id, even as the page leaves (the server lets this call through for whoever it does not serve); asked again until the server answers. */
export function endSession(id: string): void {
  leaveSession(id);
  let wait = 2_000;
  const ask = async () => {
    if (await endLeft(id)) return;
    const again = () => {
      clearTimeout(timer);
      removeEventListener("online", again);
      void ask();
    };
    const timer = setTimeout(again, wait);
    wait = Math.min(wait * 2, 60_000);
    addEventListener("online", again);
  };
  void ask();
}

export async function api<T>(path: string, opts: CallOptions = {}): Promise<T> {
  const res = await request(path, opts, "application/json");
  // 202 answers carry what was started (a sync's source, an eval run): only 204 has no body.
  if (res.status === 204) return undefined as T;
  return (await res.json().catch((err: Error) => {
    if (err.name === "AbortError") throw err;
    // What was asked for did not come (a page in its place, an answer cut off): a failure like any other. What was sent may have been done.
    if ((opts.method ?? "GET") === "GET") throw notAnAnswer(res.status);
    return null;
  })) as T;
}

/** The answer of a stream (Server-Sent Events), open: whoever asks reads it, and ends it with `signal`. */
export const openStream = (path: string, opts: Pick<CallOptions, "signal" | "headers">): Promise<Response> => request(path, opts, "text/event-stream");

/** Who is signed in: on this tab's session, or on another one (`session`). A page in the place of the answer is nobody. */
export async function whoIs(session?: string): Promise<Me> {
  const me = await api<Me | null>("/v1/admin/me", { session });
  if (!me?.id) throw notAnAnswer(200);
  return me;
}

/**
 * A call of a sign-in the person may leave (`left`). Until the server's answer is here it is stopped, and the browser
 * takes no cookie from it. Once here, its cookie is set: the answer is read to its end, for its session to be ended.
 */
export async function signInCall<T>(path: string, body: unknown, left: AbortSignal): Promise<T> {
  left.throwIfAborted();
  const own = new AbortController();
  const stop = () => own.abort();
  left.addEventListener("abort", stop, { once: true });
  const res = await request(path, { method: "POST", body, signal: own.signal }, "application/json").finally(() => left.removeEventListener("abort", stop));
  return (await res.json().catch(() => null)) as T;
}

/** The pictures a page may show from a blob: raster images only. Anything else, SVG included, is offered as a download. */
export const isPicture = (contentType: string | null): boolean => ["image/png", "image/jpeg", "image/gif", "image/webp"].includes((contentType ?? "").split(";")[0]!.trim().toLowerCase());

/**
 * A picture behind the sign-in (a visitor's attached image), for a thumbnail: null when the server answers anything but
 * a raster image. A plain <img src> does not carry the console's headers, without which the server reads no cookie.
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

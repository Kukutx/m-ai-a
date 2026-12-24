import type {
  HelpArticle,
  HelpArticleList,
  HelpCollectionList,
  Attachment,
  ClientToolDef,
  ClosedIdentity,
  Conversation,
  HandoffResult,
  ConversationEvent,
  ConversationList,
  CreateRunResponse,
  Message,
  MemoryList,
  MessageList,
  PageContext,
  PrivacyAckResult,
  PublicWidgetConfig,
  RunEvent,
  SearchResponse,
  Session,
} from "@m-ai-a/protocol";
import type { UserTokenProvider } from "./shared.js";

/** Waits `ms`, or less if `signal` aborts. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((r) => {
    if (signal.aborted) return r();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      r();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** A stream that opened and then says nothing for this long (not even a keepalive, which the server sends every 15 s) is taken as broken and reopened. */
export const STREAM_SILENCE_MS = 45_000;
/** The same as the page is shown again (a phone's timers stand still while it sleeps): one keepalive missed is enough. */
export const SHOWN_SILENCE_MS = 20_000;
/** An answer's stream without a sign for this long is given up: the longest an answer is written (6 minutes). */
export const RUN_MS = 6 * 60_000;

/**
 * The longest a request waits for its answer to begin. A living server says something before: it refuses as busy after
 * 10 s without a database connection and at 60 s on one statement (its defaults), the time a reverse proxy commonly
 * waits too. One slower still is heard all the same (see Client.open).
 */
export const ANSWER_MS = 70_000;
/**
 * A request that is safe to send twice (a read, a session, a question by its key, a stop) goes once more after this long,
 * beside the first, which may be lost on a dead connection or only slow: the first answer counts. Longer than the start
 * of a server or its short stop at an update.
 */
export const AGAIN_MS = 30_000;
/**
 * How long past ANSWER_MS a request stays open, in case its answer comes all the same (browsers commonly give up at 5
 * minutes); a file sent waits as long before it is given up: the server reads one at a time.
 */
const OPEN_MS = 4 * 60_000;
/** How long what a conversation's stream does not bring may take to be read: two requests, one after the other. */
const READ_MS = 2 * ANSWER_MS;
/** How long an answer that came late waits for who asks for it again. */
const LATE_KEPT_MS = 5000;
/** Bytes a file moves per ms at least, on a slow line (16 KB/s): what it needs besides. */
const SLOWEST = 16;

/** An end of its own (`stop`), besides that of `outer`; `on`: what the page says is heard until then. */
function endOf(outer: AbortSignal) {
  const abort = new AbortController();
  const { signal } = abort;
  const stop = () => abort.abort();
  const on = (target: EventTarget, type: string, hear: () => unknown) => target.addEventListener(type, hear, { signal });
  if (outer.aborted) stop();
  on(outer, "abort", stop);
  return { signal, stop, on };
}
const visible = () => document.visibilityState === "visible";

/**
 * One attempt at a stream: ended also when it stays silent (`late` then says so; `ms`: the time it has to begin), when the
 * page is shown again after a silence, or when the browser goes offline (a stalled connection may never fail by itself);
 * the caller opens it again.
 */
function watchedStream(outer: AbortSignal, ms: number) {
  const { signal, stop, on } = endOf(outer);
  let timer = 0;
  let heard = Date.now();
  const w = {
    signal,
    late: false,
    alive(next = STREAM_SILENCE_MS) {
      heard = Date.now();
      clearTimeout(timer);
      timer = setTimeout(() => {
        w.late = true;
        stop();
      }, next);
    },
    /** Over: also one still open, whose reading failed. */
    end() {
      stop();
      clearTimeout(timer);
    },
  };
  on(window, "offline", stop);
  on(document, "visibilitychange", () => visible() && Date.now() - heard > SHOWN_SILENCE_MS && stop());
  w.alive(ms);
  return w;
}

/** A refusal for now only (too many requests, a busy server) or no answer at all: it says nothing of another sending of the same request. */
const passing = (err: unknown) => !(err instanceof ApiError) || err.status < 400 || err.status === 429 || err.status >= 500;

interface Bounds<T> {
  signal?: AbortSignal | undefined;
  /** Whether it may go a second time now. */
  again?: (() => boolean) | undefined;
  /** What it sends, in bytes. */
  bytes?: number;
  /** The time it has besides ANSWER_MS, as things stand. */
  more?: () => number;
  /** The same request, sent before and still open: its answer counts too. */
  open?: Promise<T> | undefined;
  /** Takes the first sending, still open at the limit; the value it gives goes with the error (ApiError.late). */
  keep?: ((answer: Promise<T>, stop: () => void) => Promise<unknown>) | undefined;
}

/**
 * The one place where a request gets its end: `send` (the request and the reading of its answer) with a signal that aborts
 * it, once more beside itself after AGAIN_MS if `again` says it may go twice; the first answer counts, and ends the other.
 * `alive`: something came, with `bytes` still to move: the time counts anew. Past the limit an ApiError "timeout" (status
 * 0): whether the server did it is not known.
 */
function bounded<T>(send: (signal: AbortSignal, alive: (bytes?: number) => void) => Promise<T>, o: Bounds<T> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const going = new Map<AbortController, Promise<T>>();
    let over = false;
    let twice = false;
    let failed: unknown;
    let limit = 0;
    let repeat = 0;
    const end = (kept?: AbortController) => {
      over = true;
      clearTimeout(limit);
      clearTimeout(repeat);
      o.signal?.removeEventListener("abort", stop);
      for (const a of going.keys()) if (a !== kept) a.abort();
    };
    const stop = () => {
      end();
      reject(new ApiError(0, "network", "stopped"));
    };
    const done = (v: T) => {
      if (over) return;
      end();
      resolve(v);
    };
    const within = (ms: number) => {
      clearTimeout(limit);
      limit = setTimeout(() => {
        const [first] = going;
        const err = new ApiError(0, "timeout", "no answer in time");
        if (first && o.keep) err.late = o.keep(first[1], () => first[0].abort());
        end(o.keep && first?.[0]);
        reject(err);
      }, ms);
    };
    const alive = (bytes = 0) => {
      if (over) return;
      const ms = bytes / SLOWEST;
      within(ANSWER_MS + ms + (o.more?.() ?? 0));
      clearTimeout(repeat);
      if (twice) return;
      repeat = setTimeout(() => {
        // Not now (stopped meanwhile, or offline): the first one waits on alone.
        if (!o.again?.() || offline()) return;
        twice = true;
        // Its whole time, also on a phone that slept until past the limit.
        within(ANSWER_MS - AGAIN_MS);
        go();
      }, AGAIN_MS + ms);
    };
    const go = () => {
      const a = new AbortController();
      const p = send(a.signal, alive);
      going.set(a, p);
      p.then(done, (err: unknown) => {
        going.delete(a);
        if (over) return;
        if (passing(err)) {
          // The other one may still be answered; of two that failed, the one whose outcome is not known is told.
          if (!refused(failed)) err = failed ?? err;
          failed = err;
          if (going.size) return;
        } else if (twice && err instanceof ApiError) err.unsure = true;
        end();
        reject(err);
      });
    };
    if (o.signal?.aborted) return stop();
    o.signal?.addEventListener("abort", stop, { once: true });
    o.open?.then(done, () => {});
    alive(o.bytes);
    go();
  });
}

/** The browser says it has no network. */
const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/**
 * An error in reading what an opened stream sent, not the network's (a lost or stopped connection is a TypeError or an
 * AbortError; a refusal an ApiError): opening the stream again cannot mend it.
 */
const readFault = (err: unknown) => !(err instanceof ApiError) && !(err instanceof TypeError) && !(err instanceof DOMException);
/** Read faults in a row after which a stream is given up, as an error the visitor sees. */
const READ_FAULTS = 3;
const unreadable = () => new ApiError(500, "stream_unreadable", "the stream could not be read");

/** How long the browser is waited for to be back online, in case it never says so. */
const OFFLINE_MS = 30_000;

/**
 * Waits `ms`, less when `outer` aborts or `done` settles; and, true then, when the browser is back online or the page is
 * shown again: what was waited for on the connection of before may never come.
 */
async function rest(ms: number, outer: AbortSignal, done?: Promise<unknown>): Promise<boolean> {
  const { signal, stop, on } = endOf(outer);
  let back = false;
  const now = () => {
    back = true;
    stop();
  };
  on(window, "online", now);
  on(document, "visibilitychange", () => visible() && now());
  void done?.then(stop, stop);
  await pause(ms, signal);
  stop();
  return back;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter: number | null = null,
    /** Server request id (`x-request-id`), for support and log correlation. */
    readonly requestId: string | null = null,
    readonly details: unknown = null,
  ) {
    super(message);
  }
  /** Refused, but the same request had gone before without an answer: what became of that one is not known. */
  unsure = false;
  /** With "timeout": what the server answers after all, if it does (else undefined); the same request then gets it at once. */
  late?: Promise<unknown>;
}

/** A failure of the API with this status or code. */
export const errIs = (err: unknown, is: number | string): err is ApiError => err instanceof ApiError && (err.status === is || err.code === is);

/** The server refused: it did nothing of what was asked. Any other failure leaves that unknown. */
export const refused = (err: unknown): boolean => err instanceof ApiError && err.status >= 400 && err.status < 500 && !err.unsure;

/** The server (or the client, without a user token) refused because the visitor is not signed in. */
export const needsSignIn = (err: unknown): boolean => errIs(err, "sign_in_required");

/** A question refused until the privacy notice is acknowledged (428 privacy_ack_required): the version to acknowledge, else null. */
export function privacyAckVersion(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.code !== "privacy_ack_required") return null;
  const v = (err.details as { version?: unknown } | null)?.version;
  return typeof v === "string" ? v : "";
}

/** The server says the conversation is gone or not this visitor's (not a sign-in, an origin or a network matter). */
export const notTheirs = (err: unknown): boolean => err instanceof ApiError && (err.status === 404 || err.code === "forbidden");

/** The group chosen on a card is no longer offered (1.0.55, 409 `team_not_offered`): nothing was recorded, the visitor chooses again. */
export const teamGone = (err: unknown): boolean => errIs(err, 409) && reasonOf(err) === "team_not_offered";

/** Why the server refused the page's user token (`error.details.reason`), for the site's developer. */
const TOKEN_REASONS: Record<string, string> = {
  token_expired: "it has expired: return a fresh token from identify()",
  token_invalid: "it is not signed with this widget's identity secret, or it is malformed",
  token_lifetime: "its exp is too far ahead (at most 1 hour)",
};

/** A refused user token: the reason goes to the console (the visitor only sees the sign-in screen, or stays anonymous). */
function warnToken(err: ApiError) {
  const reason = reasonOf(err);
  const why = reason === null ? err.message : (TOKEN_REASONS[reason] ?? reason);
  console.warn(`[m-ai-a] the user token was refused: ${why}`);
}

const TERMINAL = new Set(["run.completed", "run.failed", "run.cancelled"]);

export type StorageKind = "local" | "session";

/** localStorage or sessionStorage, or null where the browser blocks it (then state lives in memory only). */
function storage(kind: StorageKind): Storage | null {
  try {
    const s = kind === "session" ? window.sessionStorage : window.localStorage;
    s.getItem("x");
    return s;
  } catch {
    return null;
  }
}

function randomId(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Kept for one identity (the one `who` names): dropped when another one uses this browser. "lang": the language chosen in
 * the menu; "asked": the conversations asked about keeping at a close (see Client.keepAsk); "previous": in this tab only
 * (see Client.previous); "aside": the conversations used in this tab, with the id of each (see Client.held); "helped":
 * the id and conversation a request for a person was followed under in this tab (see Client.ownsOne). "shown": written
 * before 1.0.56 only (see Client.restoreKept).
 */
const OWN = ["conversation", "handoff", "notices", "offers", "privacyAck", "lang", "shown", "active", "hidden", "asked", "previous", "aside", "helped"];
/** Kept in this tab only, whatever the storage setting. */
const TAB_ONLY = ["previous", "helped"];

const DAY = 86_400_000;
/** Days a kept conversation stays when the config does not say (the server's KEEP_DAYS_DEFAULT), and at most. */
const KEEP_DAYS = 7;
const KEEP_DAYS_MAX = 30;
/** Conversations remembered as asked about keeping at most (the oldest goes). */
const KEPT_MAX = 20;
/** Conversations used in this tab that History finds under ids of their own at most (the oldest goes). */
const ASIDE_MAX = 6;

/** `ms` plus `days` calendar days on this device's clock: the same time of day, also across a daylight saving change. */
const addDays = (ms: number, days: number) => {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
};

/**
 * A conversation the visitor chose to keep on this device (1.0.49, with session storage), in localStorage: its id, the
 * anonymous id and identity tag (`who`) that read it again, when it was kept and until when (ms). The end is the one
 * shown when it was kept: fewer days set later bring it forward, more days do not move it.
 */
interface Kept extends Held {
  t: number;
  u: number;
  /** 2: the server closed the anonymous id to conversation `c` (close-identity); absent: an earlier version's record (restoreKept). */
  v?: number;
}

/**
 * A conversation this tab reaches under another anonymous id than its own (Client.held): the id, its identity tag, the
 * conversation, and the id's session as the tab last had it.
 */
interface Held {
  a: string;
  w: string;
  c: string;
  s?: Session | null;
}

const isHeld = (h: Partial<Kept> | null): h is Partial<Kept> & Held => !!h && typeof h.a === "string" && typeof h.w === "string" && typeof h.c === "string";

/** A stored request for a person (`c`: its conversation; `a`: the id it was followed under). */
interface Note {
  c?: string;
  a?: string | null;
}

/** What a stored record holds; null where there is none or it is damaged. */
const parsed = (v: string | null): unknown => {
  try {
    return JSON.parse(v ?? "null");
  } catch {
    return null;
  }
};

/** Why the server refused, where it says (`details.reason`). */
export const reasonOf = (err: unknown): string | null => {
  const reason = err instanceof ApiError && (err.details as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" ? reason : null;
};

/** Where the API has what is `id`, and what is under it. */
const pathOf = (kind: string, id: string, rest = "") => `/v1/${kind}/${encodeURIComponent(id)}${rest}`;
const ofConv = (id: string, rest?: string) => pathOf("conversations", id, rest);
/** Where the server closes an anonymous id to conversation `id`, the only one it owns. */
const CLOSE = (id: string) => ofConv(id, "/close-identity");

/** A short, stable tag for an id (the id itself is not kept). */
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7).toString(36);

/** A refused token's user, read without checking it (only to keep refused visitors apart here); else the token. */
const subOf = (t: string): string => {
  try {
    return String(JSON.parse(atob(t.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))).sub ?? t);
  } catch {
    return t;
  }
};

/** The waits before telling the server again that an id given up on the device ends (insist), in ms. */
export const END_RETRY_MS = [500, 2000];

/** Tells the server something, again after a failure (no network, a busy server); the last answer's status, 0 for none. */
async function insist(tell: () => Promise<number>): Promise<number> {
  let status = 0;
  for (const wait of [0, ...END_RETRY_MS]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    status = await tell().catch((err: Partial<ApiError>) => err.status ?? 0);
    if (status && status !== 429 && status < 500) break;
  }
  return status;
}

/** How long a page that kept a signed-in user's state waits for identify() before it goes on without it. */
export const IDENTIFY_GRACE_MS = 3000;

/** How an upload reports its progress (0 to 1) and is stopped. */
export interface Transfer {
  onProgress?: (share: number) => void;
  signal?: AbortSignal;
  /** The request may go a second time when nothing answers the first (see bounded). */
  again?: () => boolean;
  /** The question's key: the same request, whatever else it carries. */
  key?: string;
}

/** The conversation a question was asked in, and the session it was asked with. */
interface Asked {
  path: string;
  s: Session;
}

/**
 * A request sent with XMLHttpRequest, the only way a browser reports how much of a body is sent, read back as a Response
 * so its answer is handled like any other.
 */
function withProgress(url: string, method: string, headers: Record<string, string>, body: BodyInit | undefined, progress: (share: number) => void, signal?: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.responseType = "blob";
    x.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) progress(Math.min(1, e.loaded / e.total));
    };
    // Also where the browser does not tell the size.
    x.upload.onload = () => progress(1);
    x.onload = () => {
      const h = new Headers();
      for (const line of x.getAllResponseHeaders().trim().split(/[\r\n]+/)) {
        const i = line.indexOf(":");
        if (i > 0) h.append(line.slice(0, i).trim(), line.slice(i + 1).trim());
      }
      const empty = x.status === 204 || x.status === 205 || x.status === 304;
      resolve(new Response(empty ? null : (x.response as Blob), { status: x.status, statusText: x.statusText, headers: h }));
    };
    x.onerror = x.ontimeout = () => reject(new TypeError("network error"));
    x.onabort = () => reject(new DOMException("aborted", "AbortError"));
    signal?.addEventListener("abort", () => x.abort(), { once: true });
    x.send((body as XMLHttpRequestBodyInit | undefined) ?? null);
  });
}

/** Typed client for the public /v1 API, with session management and resumable SSE. */
export class Client {
  private session: Session | null = null;
  private sessionPromise: Promise<Session> | null = null;
  private tokenProvider: UserTokenProvider | null = null;
  private kind: StorageKind = "local";
  private store = storage("local");
  /** The widget is for signed-in users only (from the config): no anonymous session is ever asked for. */
  private signedInOnly = false;
  /** Resolves when identify() comes, or after IDENTIFY_GRACE_MS (see startSession). */
  private grace: Promise<void> | null = null;
  private identified = () => {};
  /** Counts identify() calls: a session started for an earlier identity is dropped. */
  private gen = 0;
  /** The identity of this page's session (see own): it writes kept records only while the browser's is the same. */
  private me: string | null = null;
  /** Called when the server refuses any request or stream because the visitor must sign in. */
  onSignInRequired: (() => void) | null = null;
  /** Called when a session's identity is not the one the browser kept state for: that state was dropped (`first`: this page had no session before). */
  onIdentity: ((first: boolean) => void) | null = null;
  /** How far the server's clock is ahead of this device's (ms), from the latest answer that said its time. */
  private skew = 0;
  /** Days a conversation may be kept on this device (features.keep, with session storage); 0: not offered. */
  private keepFor = 0;
  /** Asked at the first close whether to keep the conversation (features.keepAsk, 1.0.55). */
  private askKeep = false;
  private readonly askedHere = new Set<string>();
  private readonly sole = new Set<string>();
  /** Gone from this device in this page (forget), also where the browser did not take the record of it. */
  private readonly hiddenHere = new Set<string>();
  /** The session of the id this tab last moved on from (newVisitor): the next id's start names it (previousSession). */
  private prior?: Session;
  /** Sessions of the other ids this tab reaches conversations under (held), apart from its own, by id. */
  private readonly heldSessions = new Map<string, Session>();
  /** The questions sent, by their key until answered, then by their run: only who asked can stop them, also once another visitor or id uses the page. */
  private readonly questions = new Map<string, Asked>();
  /**
   * The requests past their limit that are still open (OPEN_MS), the last two (a browser opens few connections to one
   * server): asked again, a request takes the answer of the one before too. `got`: it came, and waits a moment.
   */
  private readonly open = new Map<string, { answer: Promise<unknown>; stop: () => void; got?: { value: unknown } | null }>();
  /** The visitor id of a new conversation that got no answer: asked for again under it. */
  private newId: string | null = null;

  /**
   * `storage`: where the anonymous id, the session and the conversation are kept, when the page chose it
   * (data-storage). Without it the widget setting applies once config() has loaded it; until then, local.
   */
  constructor(
    readonly base: string,
    readonly widgetId: string,
    private locale: string | undefined,
    private readonly storageOption?: StorageKind,
    /** The design the page asks for (data-preset), which the server resolves too (the mascot's pictures, 1.0.55). */
    private readonly preset?: string,
  ) {
    if (storageOption) this.setStorage(storageOption);
  }

  /** Now by the server's clock (ms), as far as its latest answer tells (to the second): waits are measured on it (1.0.47). */
  now(): number {
    return Date.now() + this.skew;
  }

  /** The server's time from an answer of its own (its Date header, whole seconds: the middle of that second). */
  private clock(res: Response) {
    const d = Date.parse(res.headers.get("date") ?? "");
    if (d) this.skew = d + 500 - Date.now();
  }

  /** The language sent when a session starts (sessions started in another language are not reused). */
  setLocale(locale: string | undefined) {
    if (locale === this.locale) return;
    this.locale = locale;
    // One being started in the previous language is dropped when it comes (see startSession).
    this.session = null;
    this.sessionPromise = null;
  }

  /**
   * Keep state in local or session storage (sessionStorage: forgotten when the tab closes, for shared PCs).
   * Moving to session storage deletes what this widget kept in localStorage, so the next person on the
   * same browser does not continue that conversation. Returns true when the storage changed: read it again.
   */
  setStorage(kind: StorageKind): boolean {
    if (kind === this.kind) return false;
    if (kind === "session") {
      try {
        const local = window.localStorage;
        const prefix = this.key("");
        for (let i = local.length - 1; i >= 0; i--) {
          const k = local.key(i);
          // Marks of page tools started stay (short-lived ids only, see the controller), and the conversations the
          // visitor chose to keep (see keep).
          if (k?.startsWith(prefix) && !k.startsWith(prefix + "mark:") && k !== prefix + "kept") local.removeItem(k);
        }
      } catch {
        /* storage blocked: nothing to delete */
      }
    }
    this.kind = kind;
    this.store = storage(kind);
    if (!this.tokenProvider) this.session = null;
    return true;
  }

  /** Per-browser key namespace for this widget. */
  key(name: string): string {
    return `m-ai-a:${this.widgetId}:${name}`;
  }
  /** `where`: that storage, whatever the widget's setting ("session": this tab only). */
  get(name: string, where?: StorageKind): string | null {
    where ??= TAB_ONLY.includes(name) ? "session" : undefined;
    try {
      return (where ? storage(where) : this.store)?.getItem(this.key(name)) ?? null;
    } catch {
      return null;
    }
  }
  set(name: string, value: string | null, where?: StorageKind): void {
    // Someone else uses this browser now (signed out or in from another tab): nothing more is kept for this page.
    if (value !== null && this.me && OWN.includes(name) && this.get("who") !== this.me) return;
    where ??= TAB_ONLY.includes(name) ? "session" : undefined;
    const s = where ? storage(where) : this.store;
    try {
      if (value === null) s?.removeItem(this.key(name));
      else s?.setItem(this.key(name), value);
    } catch {
      /* storage full or blocked: degrade to in-memory */
    }
    // A conversation in use here: the one an open left is offered no more (see previous), nor is it the new one looked for.
    if (name === "conversation" && value) this.set("previous", (this.newId = null));
    // A request for a person followed under this id: the id stays for the next conversation (ownPerConversation).
    if (name === "handoff" && value) this.set("helped", JSON.stringify({ ...(parsed(value) as Note | null), a: this.get("anon") }));
    // Each under an id of its own: noted, so History still finds it once the tab is on another (see held).
    const [a, w] = [this.get("anon"), this.get("who")];
    if (name === "conversation" && value && a && w && this.isolated) this.putAside([{ a, w, c: value, s: this.session }, ...this.aside().filter((x) => x.c !== value)]);
  }

  // ---------------------------------------------------------------- conversations kept on this device (1.0.49)

  /** Days the visitor may keep a conversation here: the setting with session storage, for an anonymous visitor; else 0. */
  get keepDays(): number {
    return this.keepFor && !this.tokenProvider && !this.signedInOnly && (this.get("who") ?? "a")[0] === "a" && storage("local") ? this.keepFor : 0;
  }

  /**
   * Whether to ask about keeping conversation `id` at a close or New conversation (1.0.55): only where keeping is
   * offered (so never a signed-in user, whose conversations follow the account), not kept yet, and once per
   * conversation in this storage. True also marks it asked.
   */
  keepAsk(id: string): boolean {
    if (!this.mayAskKeep(id)) return false;
    this.asked(id);
    return true;
  }

  /** Whether conversation `id` may still be asked about keeping (as keepAsk, without marking it asked). */
  mayAskKeep(id: string): boolean {
    return this.askKeep && this.keepDays > 0 && this.keptUntil(id) === null && !this.askedHere.has(id) && !this.askedIds().includes(id);
  }

  /**
   * Each conversation has an anonymous id of its own, and is kept with it: the settings keep conversations (since 1.0.56
   * whether or not the chat asks at the close), and this tab's visitor is anonymous, whatever a page's sign-in provider
   * gave (none, null, an error, or a token the server refused).
   */
  get isolated(): boolean {
    // A refused token's visitor ("r…") is anonymous too: only a signed-in user's state ("u…") is not.
    return this.keepFor > 0 && !this.signedInOnly && this.get("who")?.[0] !== "u";
  }

  /**
   * A conversation is kept only while this tab's id owns it alone, as the server counts: what the device keeps then
   * reaches that conversation and no other. False also when the server cannot tell now. Remembered for the menu (isSole).
   */
  async soleConversation(id: string): Promise<boolean> {
    let one = false;
    try {
      const page = await this.request<ConversationList>("GET", "/v1/conversations?limit=2");
      one = page.items.length === 1 && page.items[0]!.id === id && !page.nextCursor;
    } catch {
      /* unknown: not kept */
    }
    if (one) this.sole.add(id);
    else this.sole.delete(id);
    return one;
  }

  /** The server last said this tab's id owns conversation `id` alone (soleConversation). */
  isSole(id: string): boolean {
    return this.sole.has(id);
  }

  /** Keeping conversation `id` replaces another kept on this device (one at a time). */
  replacesKept(id: string): boolean {
    return this.kept().some((k) => k.c !== id);
  }

  /**
   * Conversation `id` is asked about keeping no more (keepAsk; nothing written while the question is off): the last
   * KEPT_MAX conversations, each once, and in memory too, where the storage is full or blocked.
   */
  asked(id: string) {
    if (!this.askKeep) return;
    this.askedHere.add(id);
    this.set("asked", JSON.stringify([...this.askedIds().filter((c) => c !== id), id].slice(-KEPT_MAX)));
  }

  /** The conversations the stored record says were asked about (a damaged one: none, asked afresh). */
  private askedIds() {
    return this.list<string>("asked");
  }

  /** A stored list (what each item is, its reader checks); none where there is no record or it is damaged. */
  private list<T>(name: string, where?: StorageKind): T[] {
    const v = parsed(this.get(name, where));
    return Array.isArray(v) ? v : [];
  }

  /**
   * The conversation an open left for a new one (theme.resumeConversation `new`), which the start screen leads back to:
   * in this tab, also on its next pages (1.0.55), until a conversation is in use here or the visitor starts a new one.
   */
  get previous(): string | null {
    // Kept with the visitor it was left by, where known: someone else using the widget in this browser now (signed in
    // or out in another tab) has no way back to it.
    const [who, id] = (this.get("previous") ?? "").split(" ");
    return id && (!who || who === this.get("who")) ? id : null;
  }
  set previous(id: string | null) {
    this.set("previous", id && `${this.get("who") ?? ""} ${id}`);
  }

  /** The visitor left `previous` themselves while a person was asked for or answered there (1.0.58): kept as "<id> p". */
  get previousAsked(): boolean {
    return !!this.get("previous")?.endsWith(" p");
  }

  /** Until when (ms) this device keeps conversation `id`; null: it does not. */
  keptUntil(id: string): number | null {
    const k = this.kept().find((k) => k.c === id);
    return k ? this.until(k) : null;
  }

  /**
   * Keeps conversation `id` on this device, for the widget's days from now; until when, or null where it cannot. Only
   * after the server closed this tab's visitor id to it (close-identity): the id then starts and reads no other
   * conversation, also a copy of it, so what the device keeps reaches that one alone; one kept at a time. `current`:
   * whether the visitor's choice still stands when the server answers (not No, Delete, a close, another conversation
   * meanwhile); nothing is written otherwise, nor when this tab's identity changed meanwhile: the id ends all the same.
   */
  async keep(id: string, current: () => boolean = () => true): Promise<number | null> {
    const a = this.get("anon");
    const w = this.get("who");
    const gen = this.gen;
    if (!this.keepDays || !a || !w) return null;
    let end: number;
    try {
      const r = await this.request<ClosedIdentity>("POST", CLOSE(id));
      if (r.conversationId !== id) return null;
      end = Date.parse(r.until);
      this.shut = a;
    } catch {
      return null; // owned with another conversation, or unknown now: not kept
    }
    if (!current() || gen !== this.gen || this.get("anon") !== a || this.get("who") !== w) return null;
    const t = Date.now();
    this.saveKept([{ c: id, a, w, t, u: Math.min(end, addDays(t, this.keepFor)), v: 2 }]);
    return this.keptUntil(id);
  }

  /** The end of a kept conversation: as shown when it was kept, or sooner where the widget's days are fewer now. */
  private until(k: Kept): number {
    return Math.min(k.u, addDays(k.t, this.keepFor));
  }

  /** History here lists conversation `id` no more (1.0.50, Delete conversation in the menu); the last 50 are kept. */
  hide(id: string) {
    this.set("hidden", JSON.stringify([...this.hiddenIds().filter((c) => c !== id), id].slice(-50)));
  }

  private hiddenIds() {
    return this.list<string>("hidden");
  }

  /** The record that keeps conversation `id` on this device goes. */
  unkeep(id: string) {
    const all = this.kept();
    if (all.some((k) => k.c === id)) this.saveKept(all.filter((k) => k.c !== id));
  }

  /**
   * This device keeps conversation `id`, on screen in this tab, no more (1.0.56): the server ends the id it was kept
   * with, so no copy of it reads anything, and the conversation goes on here under a new one, until the tab closes. What
   * this tab asks the server meanwhile waits. Where the server cannot be told now, or a person is asked for (the reply
   * comes to that id, also in another tab), the id goes on here, and ends with the days it was kept for.
   */
  async stopKeeping(id: string): Promise<void> {
    const a = this.get("anon");
    const { gen } = this;
    this.unkeep(id);
    if (!a) return;
    const next = randomId();
    const move = async (starting: Promise<unknown> | null) => {
      await starting?.catch(() => {}); // a session being started for the id
      if (!(await this.endIdentity(id, a, next))) return;
      // Another conversation in this tab meanwhile: History finds this one under its new id (the tag comes with its session).
      if (gen !== this.gen) return this.putAside(this.aside().map((h) => (h.a === a ? { a: next, w: "", c: h.c } : h)));
      this.session = this.me = null;
      this.set("session", null);
      this.set("who", null);
      this.set("anon", next);
    };
    const moved = move(this.sessionPromise);
    this.session = this.sessionPromise = null;
    await this.ensureSession(moved);
    // Noted under the new id (see set).
    if (gen === this.gen && this.get("conversation") === id) this.set("conversation", id);
  }

  /**
   * Conversation `id` goes from this device (Delete conversation, No at the close question): kept no more and not listed
   * in History here, from now on in this page. When the browser does not take those records (storage full or blocked),
   * no record keeps it and the visitor id that reaches it goes (the next conversation starts under a new one), so no
   * later page lists it either. `gone` false only when even that could not be checked.
   * Where conversations are kept on their own (isolated), its id goes from this tab at once, and the server ends it
   * (`ended`: true once it says so, false when it did not, see endIdentity): a copy of the id or its session, another
   * tab's too, reads nothing more. An id that also reaches a conversation a person was asked for in stays here for that
   * one, and this one is hidden: told too, the server ends the id later.
   */
  forget(id: string): { gone: boolean; ended: Promise<boolean> | null } {
    this.hiddenHere.add(id);
    const a = this.isolated && this.get("anon");
    const alone = a && this.ownsOne(id);
    const ended = a ? this.endIdentity(id, a) : null;
    this.gone(id);
    if (!alone) this.hide(id);
    if (!alone && this.hiddenIds().includes(id) && !this.keptIds().includes(id)) return { gone: true, ended: null };
    if (this.keptIds().includes(id)) this.set("kept", null, "local");
    this.newVisitor();
    // The next id's start names no session of the one given up (see prior).
    this.prior = undefined;
    const gone = !this.keptIds().includes(id) && this.get("anon") === null && this.get("session") === null && this.get("who") === null;
    return { gone, ended };
  }

  /**
   * This tab's id reaches conversation `id` only (none: a new one): not when a request for a person was followed under
   * the id in this tab, also after a page load or New conversation, for another conversation (that one stays reachable
   * and the next shares the id), unless the id is closed to its conversation (kept, or No with a request left).
   */
  private ownsOne(id?: string): boolean {
    const h = parsed(this.get("helped") ?? this.get("handoff")) as Note | null;
    return !(h && (h.a ?? this.get("anon")) === this.get("anon") && h.c !== id) || this.holdsKept() || this.shut === this.get("anon");
  }

  /** The anonymous id this page had the server close to its conversation (keep, endLater), kept or not. */
  private shut: string | null = null;

  /**
   * Conversation `id` is not kept, and stays in this tab for the reply of the person asked for: the server closes its id
   * to it as for a kept one, so it ends after the same days (ended now, a request on its way would be refused). Told
   * again after a failure (insist), also once the tab went on to another conversation, which gets a new id.
   */
  endLater(id: string) {
    const a = this.get("anon");
    if (!a || !this.keepDays) return;
    this.shut = a;
    const h: Held = { a, w: "", c: id, s: this.session };
    void insist(() => this.asHeld(h, "POST", CLOSE(id)).then(() => 200));
  }

  /**
   * The server ends anonymous id `a`, the one of conversation `id` (POST /v1/sessions/end, 1.0.55): its sessions, copies
   * too, read nothing more and it gets no new one. A plain-text body without a session, kept alive: no preflight, so a
   * page being left still sends it. Told again after a failure (insist). True once the server says it is ended
   * (now or before) or that the id has nothing to end there; false when it could not be told, or ends it later as a
   * person is asked for (whichever tab asked). `next`: the new id the conversation goes on under (stopKeeping).
   */
  private async endIdentity(id: string, a: string, next?: string): Promise<boolean> {
    const body = JSON.stringify({ widgetId: this.widgetId, anonymousId: a, conversationId: id, nextAnonymousId: next });
    const status = await insist(() => bounded((signal) => fetch(this.base + "/v1/sessions/end", { method: "POST", body, keepalive: true, credentials: "omit", signal }).then(async (r) => (r.ok ? r.status : (await this.failure(r)).status))));
    return status === 204 || status === 404;
  }

  /** A session for another anonymous id than this tab's own (to end it, or to read a conversation held under it). */
  private startAs(anonymousId: string) {
    return this.sendWith<Session>("POST", "/v1/sessions", null, { widgetId: this.widgetId, anonymousId, locale: this.locale || undefined });
  }

  /** A request with session token `token` as it is, or none: nothing of this tab's own session starts, renews or changes (see request). */
  private sendWith<T>(method: string, path: string, token: string | null, body?: unknown, again = method === "GET"): Promise<T> {
    return bounded(
      async (signal, alive) => {
        let res: Response;
        try {
          res = await fetch(this.base + path, {
            method,
            headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
            body: body === undefined ? undefined : JSON.stringify(body),
            credentials: "omit",
            cache: "no-store",
            signal,
          });
        } catch {
          throw new ApiError(0, "network", "network error");
        }
        alive();
        if (!res.ok) throw await this.failure(res);
        return (res.status === 204 ? undefined : await res.json()) as T;
      },
      { again: () => again },
    );
  }

  /** A request as the visitor of session `s`, also once another visitor or id uses the page (none: as this page's). It may go twice. */
  private asAsker<T>(s: Session | undefined, method: string, path: string, body?: unknown): Promise<T> {
    return s && s.subject.id !== this.session?.subject.id
      ? this.sendWith<T>(method, path, s.token, body, true)
      : this.request<T>(method, path, body, true, false, "json", undefined, { again: () => true });
  }

  /**
   * The conversations this tab reaches under another anonymous id than its own (isolated): the one kept on this device
   * (also after New conversation, or a request for a person in it, started the next under a new id), and those used in
   * this tab before (aside, in its storage). History lists them besides the tab's own; each is read with a session of its
   * own id, so the tab's id never reaches it, nor its id the tab's.
   */
  private held(): Held[] {
    if (!this.isolated) return [];
    const a = this.get("anon");
    const all: Held[] = [...this.kept(), ...this.aside()];
    return all.filter((h, i) => h.a !== a && !this.hiddenHere.has(h.c) && all.findIndex((x) => x.c === h.c) === i);
  }

  private aside(): Held[] {
    return this.list<Partial<Held> | null>("aside").filter(isHeld);
  }

  /** The earlier record goes first: where the storage takes no new one, none is left. */
  private putAside(list: Held[]) {
    this.set("aside", null);
    if (list.length) this.set("aside", JSON.stringify(list.slice(0, ASIDE_MAX)));
  }

  /** Conversation `id` is reached under another id than this tab's (held). */
  isHeld(id: string): boolean {
    return this.held().some((h) => h.c === id);
  }

  /** The conversations reached under another id than this tab's (held), as the server has them now; one it no longer gives is left out, its id gone if ended. */
  async heldConversations(): Promise<Conversation[]> {
    // Gone, ended or unknown now: not listed.
    const all = await Promise.all(this.held().map((h) => this.asHeld<Conversation>(h, "GET", ofConv(h.c)).catch(() => null)));
    return all.filter((c) => c !== null);
  }

  /** A request about conversation `h.c` with a session of its own id `h.a`; an id the server ended goes from this device. */
  private async asHeld<T>(h: Held, method: string, path: string): Promise<T> {
    try {
      let s = this.heldSessions.get(h.a) ?? h.s;
      if (!this.fresh(s)) {
        s = await this.startAs(h.a);
        this.heldSessions.set(h.a, s);
      }
      return await this.sendWith<T>(method, path, s!.token);
    } catch (err) {
      if (reasonOf(err) === "identity_ended") {
        this.heldSessions.delete(h.a);
        this.dropKeptOf(h.a);
      }
      throw err;
    }
  }

  /**
   * Conversation `id`, reached under another id (held), becomes this tab's (opened from History): its id and identity tag,
   * a session started for it; the tab's own conversation stays in History (see held). False when it is not one of them.
   */
  takeUp(id: string): boolean {
    const h = this.held().find((x) => x.c === id);
    if (!h) return false;
    this.taken++;
    this.prior = undefined;
    this.reread();
    this.set("anon", h.a);
    this.set("session", null);
    this.set("who", h.w);
    this.set("conversation", id);
    return true;
  }

  /** Counts the conversations taken up: one being made for the id before is not made under theirs. */
  private taken = 0;

  /** This tab's anonymous id is the one of a conversation kept on this device. */
  holdsKept(): boolean {
    const a = this.get("anon");
    return !!a && this.kept().some((k) => k.a === a);
  }

  /** Another tab took this tab's identity away (its kept conversation deleted there): this tab starts afresh. */
  dropIdentity() {
    this.dropKeptOf(this.get("anon"));
    this.newVisitor();
  }

  /**
   * The tab's identity changed in its storage while this page was away (the back/forward cache, 1.0.55): the session and
   * identity this page holds in memory go, nothing stored changes; the next request reads them again.
   */
  reread() {
    this.gen++;
    this.session = null;
    this.sessionPromise = null;
    this.me = null;
  }

  /** Nothing here leads to anonymous id `a` any more: its kept record goes, and what this tab noted of it (aside). */
  private dropKeptOf(a: string | null) {
    const all = this.kept();
    if (a && all.some((k) => k.a === a)) this.saveKept(all.filter((k) => k.a !== a));
    this.putAside(this.aside().filter((x) => x.a !== a));
  }

  /** The conversations of the kept record, whatever their days. */
  private keptIds() {
    return this.list<Partial<Kept> | null>("kept", "local").map((k) => k?.c);
  }

  /** Conversation `id` is gone (on the server: deleted in History, or past its retention; or from this device): nothing here leads to it. */
  gone(id: string) {
    this.unkeep(id);
    this.putAside(this.aside().filter((h) => h.c !== id));
    if (this.get("previous")?.split(" ")[1] === id) this.set("previous", null);
  }

  /** History lists conversation `id` here. */
  listed(id: string): boolean {
    return !this.hiddenHere.has(id) && !this.hiddenIds().includes(id);
  }

  /**
   * The conversations kept on this device still in their days (none while keeping is off), the last one kept at the end.
   * Only those whose id the server closed to them; `every`: also a record written before that (see restoreKept).
   */
  private kept(every = false): Kept[] {
    const now = Date.now();
    return this.list<Partial<Kept> | null>("kept", "local").filter(
      (k): k is Kept => isHeld(k) && typeof k.t === "number" && typeof k.u === "number" && k.t <= now + DAY && (every || k.v === 2) && this.until(k as Kept) > now,
    );
  }

  private saveKept(list: Kept[]) {
    this.set("kept", list.length ? JSON.stringify(list) : null, "local");
  }

  /**
   * After the config: the kept conversation past its days goes, as does any while keeping is off (the setting, or another
   * storage). A tab with nothing of its own yet takes it up: its anonymous id and identity, so the session reads it again.
   * An earlier version's record, without the server's closure: the one kept last is closed now, and stays for the days it
   * was kept for, where its id owns that conversation alone; the others go (one is kept at a time). When the server cannot
   * tell now, it is looked at again on the next page.
   */
  private async restoreKept() {
    const last = this.kept(true).pop();
    let told = true;
    if (last && last.v !== 2 && !this.signedInOnly) {
      try {
        const { until } = await this.sendWith<ClosedIdentity>("POST", CLOSE(last.c), (await this.startAs(last.a)).token);
        last.u = Math.min(last.u, Date.parse(until));
        last.v = 2;
      } catch (err) {
        const { status } = err as ApiError;
        told = status >= 400 && status < 500 && status !== 429;
      }
      // Kept anew, or gone, in another tab meanwhile: as it is there.
      told &&= this.kept(true).pop()?.a === last.a;
    }
    if (told) this.saveKept(last?.v === 2 ? [last] : []);
    // A tab of before 1.0.56 that took up a conversation of an id with others ("shown": those it could list) starts afresh.
    if (this.get("shown") && !this.holdsKept()) this.newVisitor();
    if (!told || last?.v !== 2 || this.tokenProvider || this.signedInOnly || this.get("who") || this.get("anon")) return;
    this.set("anon", last.a);
    this.set("who", last.w);
    this.set("conversation", last.c);
  }

  /** Drops the records named `prefix…` older than `ms` (their value ends with ",<time in ms>"), in both storages. */
  sweep(prefix: string, ms: number) {
    for (const s of [storage("local"), storage("session")])
      try {
        for (let i = (s?.length ?? 0) - 1; i >= 0; i--) {
          const k = s!.key(i);
          if (k?.startsWith(this.key(prefix)) && !(Date.now() - Number(s!.getItem(k)?.split(",")[1]) < ms)) s!.removeItem(k);
        }
      } catch {
        /* storage blocked */
      }
  }

  /**
   * Where conversations are kept on their own (isolated), a new one starts under a new anonymous id and session, so what
   * this device keeps of one conversation reaches no other. The tab's own records stay (the id is new, the visitor is not).
   */
  private ownPerConversation() {
    // Not under an id that reaches another conversation still (ownsOne): it then owns two, and neither is kept (see
    // soleConversation). The conversation kept under an id closed to it stays in History (see held).
    if (this.isolated && this.ownsOne()) this.newVisitor();
  }

  /**
   * A new anonymous visitor id from the next session on, without reporting a new visitor (onIdentity). The visitor's own
   * choices (language, privacy acknowledgement) and this tab's other conversations (aside), with those History lists no
   * more (hidden: opened again, one brings its id back), stay; what belonged to the earlier id's conversation goes.
   */
  private newVisitor() {
    if (this.fresh(this.session)) this.prior = this.session;
    this.reread();
    for (const k of [...OWN.filter((k) => !["lang", "privacyAck", "aside", "hidden"].includes(k)), "anon", "session", "who"]) this.set(k, null);
  }

  private anonymousId(): string {
    let id = this.get("anon");
    if (!id || !/^[A-Za-z0-9_-]{22,64}$/.test(id)) {
      id = randomId();
      this.set("anon", id);
    }
    return id;
  }

  /**
   * Who the page says the visitor is (null: nobody). True when this changes the identity of what the page shows
   * (signing out after a provider or a signed-in or refused visitor's state; a first provider after a session in
   * use): the caller clears the screen. Signing out drops everything that identity kept ("x": nobody's, so what
   * another tab still writes is dropped too). Otherwise the session decides (see own): the same user, identified a
   * moment after the page loaded or again with a new token function, keeps it all; for one in use, it starts now.
   */
  setTokenProvider(p: UserTokenProvider | null): boolean {
    const again = !!p && !!this.tokenProvider && !!this.session;
    const changed = p ? !this.tokenProvider && !!this.session : !!this.tokenProvider || this.signedOrRefused();
    if (changed) for (const k of p ? ["session"] : [...OWN, "anon", "session"]) this.set(k, null);
    if (changed && !p) this.set("who", "x");
    if (changed) this.prior = undefined;
    this.gen++;
    this.identified();
    this.tokenProvider = p;
    this.session = null;
    this.sessionPromise = null;
    if (again) void this.canStart().catch(() => {});
    return changed;
  }

  /** The state kept in the browser is a signed-in user's ("u…") or a refused visitor's ("r…"); see own. */
  private signedOrRefused(): boolean {
    return /^[ur]/.test(this.get("who") ?? "");
  }

  /** No identity yet where one is needed: signed-in users only, or what is kept is a signed-in user's (identify() may come later). */
  get awaitsIdentity(): boolean {
    return !this.tokenProvider && (this.signedInOnly || this.get("who")?.[0] === "u");
  }

  /**
   * The browser's state now belongs to this session's subject (`who`: "u" signed in, "a" anonymous, then a hash of
   * its id; `refused`: the tag of a refused token's user). Another identity's state is dropped first; a signed-in
   * user leaves no anonymous id behind, so the next anonymous visitor starts afresh.
   */
  private own(s: Session, refused?: string) {
    const who = refused ?? (s.subject.kind === "user" ? "u" : "a") + hash(s.subject.id);
    const was = this.get("who");
    if (s.subject.kind === "user") this.set("anon", null);
    if (was && was !== who) {
      for (const k of OWN) this.set(k, null);
      this.onIdentity?.(!this.me);
    }
    this.set("who", (this.me = who));
  }

  get subjectKind(): "anonymous" | "user" | null {
    return this.session?.subject.kind ?? null;
  }

  /**
   * The widget's public settings; also applies its storage setting unless the page chose one (see setStorage).
   * `fresh`: from the server, not a copy the browser keeps (they may be cached for a minute).
   */
  async config(fresh = false): Promise<PublicWidgetConfig> {
    const path = `/v1/widgets/${encodeURIComponent(this.widgetId)}/config${this.preset ? `?preset=${encodeURIComponent(this.preset)}` : ""}`;
    const cfg = await this.request<PublicWidgetConfig>("GET", path, undefined, false, false, "json", fresh ? "no-cache" : undefined);
    if (!this.storageOption) this.setStorage(cfg.features?.storage === "session" ? "session" : "local");
    this.signedInOnly = cfg.access === "signed-in";
    // A stored anonymous session would be refused.
    if (this.signedInOnly) this.set("session", null);
    // Keeping a conversation on this device: only where the rest is forgotten with the tab.
    const days = cfg.features?.keep === true && this.kind === "session" ? Math.floor(cfg.features.keepDays ?? KEEP_DAYS) : 0;
    this.keepFor = days > 0 ? Math.min(days, KEEP_DAYS_MAX) : 0;
    this.askKeep = cfg.features?.keepAsk === true;
    await this.restoreKept();
    return cfg;
  }

  /** The widget is for signed-in users only (its config says so, or the server refused an anonymous session). */
  get signInOnly(): boolean {
    return this.signedInOnly;
  }

  /** Starts the session, so the identity is settled (see own); false where the visitor must sign in first. */
  async canStart(): Promise<boolean> {
    try {
      await this.ensureSession();
      return true;
    } catch (err) {
      if (errIs(err, "sign_in_required")) return false;
      throw err;
    }
  }

  private fresh(s?: Session | null): s is Session {
    return !!s && Date.parse(s.expiresAt) - Date.now() > 60_000;
  }

  /** The session; one start at a time, so its identity and anonymous id are decided once. It starts after `first`, if any. */
  private ensureSession(first?: Promise<void>): Promise<Session> {
    if (this.fresh(this.session)) return Promise.resolve(this.session);
    const p: Promise<Session> = (this.sessionPromise ??= (first ? first.then(() => this.startSession()) : this.startSession()).finally(() => {
      if (this.sessionPromise === p) this.sessionPromise = null;
    }));
    return p;
  }

  private async startSession(): Promise<Session> {
    // identify() or setLocale() called meanwhile: what was started for the earlier identity or language is dropped,
    // the new one starts.
    const gen = this.gen;
    const locale = this.locale;
    const stale = () => gen !== this.gen || locale !== this.locale;
    // Signed in on an earlier page: identify() may come a moment after this page loaded.
    if (!this.tokenProvider && this.get("who")?.[0] === "u")
      await (this.grace ??= new Promise<void>((r) => setTimeout((this.identified = r), IDENTIFY_GRACE_MS)));
    if (stale()) return this.ensureSession();
    // After a signed-in or refused visitor, nobody identified is a new anonymous visitor (shared computers).
    const leave = () => this.signedOrRefused() && ["anon", "session"].forEach((k) => this.set(k, null));
    // Anonymous sessions are reused across page loads (fewer requests, kinder to shared IPs).
    if (!this.tokenProvider && !this.signedInOnly) {
      leave();
      try {
        const cached = JSON.parse(this.get("session") ?? "null") as (Session & { locale?: string | null }) | null;
        // Started in the same language: the session's language is the one the server writes in.
        if (this.fresh(cached) && cached.subject.kind === "anonymous" && (cached.locale ?? null) === (locale ?? null)) {
          this.own(cached);
          return (this.session = cached);
        }
      } catch {
        /* ignore corrupt cache */
      }
    }
    let userToken: string | undefined;
    if (this.tokenProvider) {
      try {
        userToken = (await this.tokenProvider()) ?? undefined;
      } catch {
        // A fixed text only: the error may carry the visitor's data.
        console.warn("[m-ai-a] identify_failed: continuing anonymously");
      }
      if (stale()) return this.ensureSession();
    }
    // Signed-in users only: without a user token the server would refuse the session anyway.
    if (!userToken && this.signedInOnly) throw new ApiError(403, "sign_in_required", "sign in first");
    const start = (token: string | undefined) =>
      this.request<Session>(
        "POST",
        "/v1/sessions",
        // A new id of the same tab names the one before it, so the server counts the visitor once (while that one holds).
        { widgetId: this.widgetId, ...(token ? { userToken: token } : { anonymousId: this.anonymousId(), previousSession: this.fresh(this.prior) ? this.prior.token : undefined }), ...(locale ? { locale } : {}) },
        false,
      );
    let s: Session;
    let refused: string | undefined;
    try {
      if (!userToken) leave();
      s = await start(userToken);
    } catch (err) {
      if (stale()) return this.ensureSession();
      // A kept id past its days, or deleted from the device: it goes with its record, and the visitor starts afresh.
      if (!userToken && reasonOf(err) === "identity_ended") {
        this.dropKeptOf(this.get("anon"));
        this.newVisitor();
        return this.ensureSession();
      }
      // A user token the server refused (expired, wrong secret, lifetime too long): 403 sign_in_required on
      // widgets for signed-in users, 401 on open widgets (and on servers before 1.0.42 for both).
      if (!userToken || !(err instanceof ApiError) || (err.status !== 401 && !needsSignIn(err))) throw err;
      warnToken(err);
      if (needsSignIn(err)) throw err;
      if (this.signedInOnly) {
        this.onSignInRequired?.();
        throw new ApiError(403, "sign_in_required", "user token refused", null, err.requestId, err.details);
      }
      // Open widgets: the visitor goes on anonymously, apart from anyone else here (another refused user too).
      refused = "r" + hash(subOf(userToken));
      if (this.get("who") !== refused) ["anon", "session"].forEach((k) => this.set(k, null));
      s = await start(undefined);
    }
    if (stale()) return this.ensureSession();
    // A kept id must be closed to its conversation on the server, else it is not kept.
    const a = this.get("anon");
    const mine = s.subject.kind === "anonymous" ? this.kept().find((k) => k.a === a) : undefined;
    if (mine && s.closedTo !== mine.c) {
      this.dropKeptOf(a);
      this.newVisitor();
      return this.ensureSession();
    }
    this.own(s, refused);
    this.prior = undefined;
    this.session = s;
    this.set("session", s.subject.kind === "anonymous" ? JSON.stringify({ ...s, locale: locale ?? null }) : null);
    return s;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    auth = true,
    retried = false,
    as: "json" | "blob" = "json",
    cache?: RequestCache,
    o?: Transfer,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    const raw = typeof Blob !== "undefined" && body instanceof Blob;
    if (body !== undefined) headers["content-type"] = raw ? (body as Blob).type || "application/octet-stream" : "application/json";
    if (auth) headers.authorization = `Bearer ${(await this.ensureSession()).token}`;
    const payload = body === undefined ? undefined : raw ? (body as Blob) : JSON.stringify(body);
    // The same request again takes the answer of one still open. Not a file, nor a message to a person (the same words may be meant twice).
    const same = raw || /\/messages$/.test(path) ? "" : [method, path, o?.key ?? payload, headers.authorization].join(" ");
    // A file's bytes are all gone (told so, where they are followed): only then does it wait for those of others.
    let gone = !o?.onProgress;
    const open = this.open.get(same) as { answer: Promise<{ value: T } | null>; stop: () => void; got?: { value: T } | null } | undefined;
    if (open?.got) {
      this.closed(same);
      return open.got.value;
    }
    const done = await bounded<{ value: T } | null>(
      async (signal, alive) => {
        let res: Response;
        try {
          res =
            o?.onProgress && typeof XMLHttpRequest !== "undefined"
              ? await withProgress(this.base + path, method, headers, payload, (f) => ((gone = f === 1), alive(), o.onProgress!(f)), signal)
              : // A visitor's own conversations, files included, are never kept in the browser's cache.
                await fetch(this.base + path, { method, headers, body: payload, credentials: "omit", cache: cache ?? (auth ? "no-store" : undefined), signal });
        } catch {
          throw new ApiError(0, "network", "network error");
        }
        if (res.status === 401 && auth && !retried) return null;
        // A visitor's own answers only: no cache keeps them, so their time is now.
        if (auth) this.clock(res);
        if (!res.ok) throw await this.failure(res);
        if (res.status === 204) return { value: undefined as T };
        alive(Number(res.headers.get("content-length")) || 0);
        return { value: (await (as === "json" ? res.json() : res.blob())) as T };
      },
      {
        signal: o?.signal,
        again: () => method === "GET" || path === "/v1/sessions" || !!o?.again?.(),
        bytes: raw ? (body as Blob).size : 0,
        more: () => (raw && gone ? OPEN_MS : 0),
        open: open?.answer,
        keep: same ? (answer, stop) => this.keepOpen(same, answer, stop) : undefined,
      },
    );
    this.closed(same);
    if (done) return done.value;
    this.session = null;
    this.set("session", null);
    return this.request<T>(method, path, body, auth, true, as, cache, o);
  }

  /** A request past its limit stays open a while (see open). What it brings, if it does. */
  private keepOpen<T>(same: string, answer: Promise<{ value: T } | null>, stop: () => void): Promise<T | undefined> {
    this.closed(same);
    const [oldest] = this.open.keys();
    if (this.open.size > 1) this.closed(oldest!);
    const entry: { answer: Promise<unknown>; stop: () => void; got?: { value: T } | null } = { answer, stop };
    this.open.set(same, entry);
    const drop = () => this.open.get(same) === entry && this.closed(same);
    const timer = setTimeout(drop, OPEN_MS);
    return answer.then(
      (got) => {
        clearTimeout(timer);
        entry.got = got;
        setTimeout(drop, got ? LATE_KEPT_MS : 0);
        return got?.value;
      },
      () => (clearTimeout(timer), drop(), undefined),
    );
  }

  /** That request is open no more: answered, or asked again. */
  private closed(same: string) {
    this.open.get(same)?.stop();
    this.open.delete(same);
  }

  /** The error of a refused request or stream, read from its body. */
  private async failure(res: Response): Promise<ApiError> {
    let code = "internal_error";
    let message = res.statusText;
    let details: unknown = null;
    try {
      const j = (await res.json()) as { error?: { code?: string; message?: string; details?: unknown } };
      code = j.error?.code ?? code;
      message = j.error?.message ?? message;
      details = j.error?.details ?? null;
    } catch {
      /* non-JSON error */
    }
    if (code === "sign_in_required") {
      // The widget became for signed-in users only after its config was read.
      this.signedInOnly = true;
      this.session = null;
      this.set("session", null);
      this.onSignInRequired?.();
    }
    const ra = Number(res.headers.get("retry-after"));
    // A 404 without the application's own code is a proxy's, while the service behind it restarts: not there now, as a 502 says.
    return new ApiError(res.status === 404 && code !== "not_found" ? 502 : res.status, code, message, Number.isFinite(ra) && ra > 0 ? ra : null, res.headers.get("x-request-id"), details);
  }

  /** The visitor read the privacy notice of this version: recorded on the conversation (see PrivacyAck). */
  privacyAck(conversationId: string, version: string): Promise<PrivacyAckResult> {
    return this.request("POST", ofConv(conversationId, "/privacy-ack"), { version });
  }
  /** `ack`: the version of the privacy notice the visitor acknowledged, recorded on the new conversation (and needed where the widget asks for it first). */
  async createConversation(ack?: string | null): Promise<Conversation> {
    // Asked for again after no answer: made all the same, it is the only one of its id, and that one is taken (an id with
    // two can keep neither).
    let made: Conversation | undefined;
    const { taken } = this;
    /** Not once another conversation was taken up: nothing is made under its id. */
    const still = () => {
      if (taken !== this.taken) throw new ApiError(0, "network", "left");
    };
    if (this.newId && this.newId === this.get("anon")) made = (await this.listConversations()).items[0];
    else this.ownPerConversation();
    still();
    this.newId = null;
    if (made) return made;
    const make = async () => {
      await this.ensureSession();
      still();
      return this.request<Conversation>("POST", "/v1/conversations", ack ? { privacyAckVersion: ack } : {});
    };
    // Not an id that reaches another conversation, where a person was asked for: the next question would go there.
    const a = this.isolated && this.ownsOne() && this.anonymousId();
    try {
      return await make();
    } catch (err) {
      // Nor the id of one opened meanwhile.
      if (a && errIs(err, "timeout") && a === this.get("anon")) this.newId = a;
      // This visitor id is closed to the conversation kept with it (close-identity): the new one under a new id.
      if (reasonOf(err) !== "identity_closed") throw err;
      still();
      this.newVisitor();
      return make();
    }
  }
  listConversations(cursor?: string): Promise<ConversationList> {
    return this.request("GET", `/v1/conversations?limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
  }
  /** A request about conversation `id` from History: one reached under another id (held) with that id's own session. */
  private about<T>(method: string, id: string, rest = ""): Promise<T> {
    const path = ofConv(id, rest);
    const h = this.held().find((x) => x.c === id);
    return h ? this.asHeld<T>(h, method, path) : this.request<T>(method, path);
  }
  deleteConversation(id: string): Promise<void> {
    return this.about("DELETE", id);
  }
  listMessages(conversationId: string, cursor?: string): Promise<MessageList> {
    return this.about("GET", conversationId, `/messages?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
  }
  /**
   * Asks. The same `idempotencyKey` again brings the run the server has for it, also while the first request is still
   * handled (one at a time per conversation), so it goes twice when nothing answers, unless `stopped` meanwhile.
   */
  async createRun(
    conversationId: string,
    content: string,
    context: PageContext | undefined,
    idempotencyKey: string,
    clientTools?: ClientToolDef[],
    attachmentIds?: string[],
    stopped?: AbortSignal,
  ): Promise<CreateRunResponse> {
    const body = {
      content,
      ...(context ? { context } : {}),
      ...(clientTools?.length ? { clientTools } : {}),
      ...(attachmentIds?.length ? { attachmentIds } : {}),
      idempotencyKey,
    };
    const q: Asked = { path: ofConv(conversationId, "/runs"), s: await this.ensureSession() };
    this.questions.set(idempotencyKey, q);
    const taken = (r?: CreateRunResponse) => {
      if (!r) return;
      this.questions.delete(idempotencyKey);
      this.questions.set(r.run.id, q);
    };
    try {
      const r = await this.request<CreateRunResponse>("POST", q.path, body, true, false, "json", undefined, { again: () => !stopped?.aborted, key: idempotencyKey });
      taken(r);
      return r;
    } catch (err) {
      if (refused(err)) this.questions.delete(idempotencyKey);
      else void (err as ApiError).late?.then((r) => taken(r as CreateRunResponse | undefined));
      throw err;
    }
  }
  /** Stops the answer to a question whose sending (with `key`) got none: true once told, false while the server has no such question. */
  async stopAsked(key: string): Promise<boolean> {
    const q = this.questions.get(key);
    if (!q) return false;
    try {
      await this.asAsker(q.s, "POST", `${q.path}/cancel`, { idempotencyKey: key });
    } catch (err) {
      if (errIs(err, 404)) return false;
      throw err;
    }
    return this.questions.delete(key);
  }
  /** `ack`: as for createConversation, needed where the widget asks for it before a search. */
  search(query: string, limit = 5, ack?: string | null): Promise<SearchResponse> {
    return this.request("POST", "/v1/search", { query: query.slice(0, 500), limit: Math.min(10, Math.max(1, Math.round(limit))), ...(ack ? { privacyAckVersion: ack } : {}) });
  }
  helpCollections(): Promise<HelpCollectionList> {
    return this.request("GET", "/v1/help/collections");
  }
  helpArticles(p: { collection?: string | undefined; q?: string | undefined; cursor?: string | null | undefined; ack?: string | null | undefined }): Promise<HelpArticleList> {
    const q = new URLSearchParams();
    if (p.collection) q.set("collection", p.collection);
    if (p.q) q.set("q", p.q.slice(0, 500));
    if (p.q && p.ack) q.set("privacyAckVersion", p.ack);
    if (p.cursor) q.set("cursor", p.cursor);
    const qs = q.toString();
    return this.request("GET", `/v1/help/articles${qs ? `?${qs}` : ""}`);
  }
  helpArticle(id: string): Promise<HelpArticle> {
    return this.request("GET", pathOf("help/articles", id));
  }
  /** `o.onProgress`: the share sent so far (0 to 1), where the browser tells it; `o.signal` stops the upload. */
  uploadAttachment(conversationId: string, file: Blob, name?: string, o?: Transfer): Promise<Attachment> {
    const q = name ? `?name=${encodeURIComponent(name.slice(0, 200))}` : "";
    return this.request("POST", ofConv(conversationId, `/attachments${q}`), file, true, false, "json", undefined, o);
  }
  /** An upload not sent yet, removed. */
  deleteAttachment(conversationId: string, id: string): Promise<void> {
    return this.request("DELETE", ofConv(conversationId, `/attachments/${encodeURIComponent(id)}`));
  }
  /** The image or file bytes (sent with the session token, so they cannot be loaded with a plain <img src> or link). */
  attachmentBlob(conversationId: string, id: string): Promise<Blob> {
    return this.request("GET", ofConv(conversationId, `/attachments/${encodeURIComponent(id)}`), undefined, true, false, "blob");
  }
  toolResult(runId: string, body: { callId: string; approved?: boolean; output?: unknown; isError?: boolean }): Promise<void> {
    return this.request("POST", pathOf("runs", runId, "/tool-results"), body);
  }
  /**
   * A request for a person; `proposalId`: the assistant's offer the visitor accepts (1.0.47), none for the person button;
   * `teamId`: the group chosen on a card with groups (1.0.55; null: none), left out otherwise. `ask`: the server's card first, where requests
   * find their group by themselves (1.0.56). `change`: only the request that waits, never a new one. `again`: it may go
   * twice when nothing answers (an open request keeps its place and its time).
   */
  handoff(conversationId: string, proposalId?: string, teamId?: string | null, ask?: boolean, change?: boolean, again = () => false): Promise<HandoffResult> {
    return this.request("POST", ofConv(conversationId, "/handoff"), { proposalId, teamId, ask, change }, true, false, "json", undefined, { again });
  }
  /**
   * A contact left with the leave-a-contact form (1.0.49): an e-mail or a phone and an optional message; `teamId`: the
   * group chosen on the card whose answer offered the form (1.0.55; null: none), left out otherwise.
   */
  handoffContact(conversationId: string, body: { email?: string; phone?: string; message?: string; teamId?: string | null }): Promise<HandoffResult> {
    return this.request("POST", ofConv(conversationId, "/handoff/contact"), body);
  }
  /** The visitor cancels their waiting request (1.0.47): the conversation as it is now (unchanged when nothing waits). */
  cancelHandoff(conversationId: string): Promise<Conversation> {
    return this.request("POST", ofConv(conversationId, "/handoff/cancel"));
  }
  getConversation(id: string): Promise<Conversation> {
    return this.request("GET", ofConv(id));
  }
  /** A message to the person handling the conversation (human mode). */
  /** A message to the person handling the conversation, with files uploaded for it (1.0.50). */
  sendMessage(conversationId: string, content: string, attachmentIds?: string[]): Promise<Message> {
    return this.request("POST", ofConv(conversationId, "/messages"), { content, ...(attachmentIds?.length ? { attachmentIds } : {}) });
  }
  cancelRun(runId: string): Promise<unknown> {
    return this.asAsker(this.questions.get(runId)?.s, "POST", pathOf("runs", runId, "/cancel"));
  }
  /** What the assistant remembers about the signed-in user (empty for anonymous visitors). */
  listMemories(): Promise<MemoryList> {
    return this.request("GET", "/v1/memories");
  }
  deleteMemory(id: string): Promise<void> {
    return this.request("DELETE", pathOf("memories", id));
  }
  deleteAllMemories(): Promise<void> {
    return this.request("DELETE", "/v1/memories");
  }
  feedback(messageId: string, rating: "up" | "down"): Promise<void> {
    return this.request("POST", pathOf("messages", messageId, "/feedback"), { rating });
  }

  newIdempotencyKey(): string {
    return randomId();
  }

  /**
   * Stream run events. Reconnects with Last-Event-ID after network drops, so
   * no event is lost or duplicated. Resolves after a terminal event.
   * `onConnection(true)` while the stream is down (the browser is offline, or reconnects keep failing), false once it is back.
   */
  async streamRun(runId: string, onEvent: (e: RunEvent) => void, signal: AbortSignal, onConnection?: (lost: boolean) => void): Promise<void> {
    let lastSeq = 0;
    let attempt = 0;
    // Not reset as the stream opens, only by an event read: a stream that opens and fails as it is read every time
    // would otherwise be asked for again forever (1.0.55).
    let faults = 0;
    // The last stream opened and said nothing: opening again proves nothing then, only something read does (so one that
    // stays silent every time ends too).
    let silent = false;
    /** The latest sign of it; and how many attempts in a row had none: each waits longer, for a network that hands over only a whole stream. */
    let heard = Date.now();
    let mute = 0;
    const patience = (ms: number) => Math.min(ms * 2 ** mute, Math.max(STREAM_SILENCE_MS, RUN_MS - (Date.now() - heard)));
    /** Streams in a row that ended with nothing new (-1: this one brought something). */
    let idle = 0;
    let lost = false;
    const setLost = (v: boolean) => {
      if (v !== lost) onConnection?.((lost = v));
    };
    while (!signal.aborted) {
      let w: ReturnType<typeof watchedStream> | undefined;
      let read = false;
      const alive = () => {
        w!.alive();
        read = true;
        silent = false;
        attempt = mute = 0;
        heard = Date.now();
        setLost(false);
      };
      try {
        const session = await this.ensureSession();
        // One found on load too: stopped as who followed it here, once another visitor uses the page.
        if (!this.questions.has(runId)) this.questions.set(runId, { path: "", s: session });
        w = watchedStream(signal, patience(ANSWER_MS));
        const res = await fetch(this.base + pathOf("runs", runId, "/events"), {
          headers: { authorization: `Bearer ${session.token}`, accept: "text/event-stream", ...(lastSeq ? { "last-event-id": String(lastSeq) } : {}) },
          credentials: "omit",
          signal: w.signal,
        });
        if (res.status === 401) {
          this.session = null;
          this.set("session", null);
          throw new ApiError(401, "unauthorized", "session expired");
        }
        // A refusal such as sign_in_required keeps its code, so the widget can show why.
        if (!res.ok) throw await this.failure(res);
        if (!res.body) throw new ApiError(res.status, "stream_failed", `stream failed (${res.status})`);
        if (!silent) {
          attempt = 0;
          setLost(false);
        }
        w.alive(patience(STREAM_SILENCE_MS));
        for await (const e of parseSse(res.body, alive)) {
          if (!e.data) continue;
          const event = JSON.parse(e.data) as RunEvent;
          faults = 0;
          if (event.seq <= lastSeq) continue;
          lastSeq = event.seq;
          idle = -1;
          onEvent(event);
          if (TERMINAL.has(event.type)) return;
        }
        // Stream ended without a terminal event (server limit or proxy timeout): resume; one with nothing in it failed.
        if (!read) {
          silent = true;
          throw new TypeError("empty stream");
        }
        // One with nothing new in it (a keepalive, events read before) is opened again after a pause, longer each time
        // (1.0.59): a proxy that cuts streams would make the page ask in a loop. One that brought something, at once.
        if (++idle) await pause(Math.min(8000, 200 * 2 ** idle), signal);
      } catch (err) {
        if (signal.aborted) return;
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 429) throw err;
        if (readFault(err) && ++faults >= READ_FAULTS) throw unreadable();
        silent ||= !!w?.late;
        if (offline()) {
          // Offline: attempts do not count; the stream resumes when the browser is back online.
          setLost(true);
          await rest(OFFLINE_MS, signal);
          heard = Date.now();
          continue;
        }
        if (w?.late && !read) mute++;
        if (++attempt > 6 || (silent && Date.now() - heard >= RUN_MS)) throw err instanceof ApiError ? err : new ApiError(0, silent ? "timeout" : "network", "network error");
        if (attempt > 1 || w?.late) setLost(true);
        await pause(Math.min(8000, 400 * 2 ** attempt), signal);
      } finally {
        w?.end();
      }
    }
  }

  /**
   * Follow a conversation's events (a person joining, their replies) until
   * `signal` aborts. Reconnects with Last-Event-ID, so nothing is missed.
   * Rejects when the visitor must sign in (`sign_in_required`) or the conversation cannot be followed (403, 404).
   * `from`: a position from an earlier stream (e.g. on the previous page); `onPosition` hears each one, also where a stream starts.
   * `onMissed`: what the stream does not bring is to be read, before it goes on: it opened without a position to go on from,
   * so it starts from now, or it ended without a single byte, as behind a network that hands over only a whole one. The
   * stream is opened again once that has ended, so a server that answers nothing gets one request at a time.
   */
  async followConversation(
    conversationId: string,
    onEvent: (e: ConversationEvent) => void,
    signal: AbortSignal,
    from: string | null = null,
    onPosition?: (id: string) => void,
    onMissed: () => Promise<void> = async () => {},
  ): Promise<void> {
    // A position the server sent (opaque since 1.0.55, a number before), only in a shape safe to send back as a header.
    let lastId: string | null = from && /^[\w-]{1,64}$/.test(from) ? from : null;
    let attempt = 0;
    // As in streamRun: reset only by an event read, so a stream that cannot be read ends as an error (1.0.55).
    let faults = 0;
    while (!signal.aborted) {
      // Opened again from the last position, so what a person wrote on a dead connection comes too.
      let w: ReturnType<typeof watchedStream> | undefined;
      let read = false;
      let empty = false;
      let back = false;
      const since = performance.now();
      /** Waits for the reading of what was missed; rejects when it failed, or the wait was cut short. */
      const caughtUp = async (within: AbortSignal) => {
        let failed: unknown = new TypeError("not read");
        back = await rest(
          READ_MS,
          within,
          onMissed().then(
            () => (failed = null),
            (err) => (failed = err),
          ),
        );
        if (failed) throw failed;
      };
      try {
        const session = await this.ensureSession();
        w = watchedStream(signal, ANSWER_MS);
        const res = await fetch(this.base + ofConv(conversationId, "/events"), {
          headers: { authorization: `Bearer ${session.token}`, accept: "text/event-stream", ...(lastId ? { "last-event-id": lastId } : {}) },
          credentials: "omit",
          signal: w.signal,
        });
        if (res.status === 401) {
          this.session = null;
          this.set("session", null);
        }
        if (!res.ok) throw await this.failure(res);
        empty = !res.body;
        if (!res.body) throw new ApiError(res.status, "stream_failed", `stream failed (${res.status})`);
        this.clock(res);
        w.alive();
        const alive = () => {
          w!.alive();
          read = true;
        };
        for await (const e of parseSse(res.body, alive)) {
          // No position until what came before it is read: failed, it is read again at the next opening.
          if (e.id && !lastId) {
            w.alive(READ_MS);
            await caughtUp(w.signal);
            w.alive();
          }
          if (e.id) lastId = e.id;
          if (e.data) onEvent(JSON.parse(e.data) as ConversationEvent);
          faults = attempt = 0;
          // Also the position the stream starts from (its session is this visitor's).
          if (e.id) onPosition?.(e.id);
        }
        empty = !read;
        if (empty) throw new TypeError("empty stream");
      } catch (err) {
        if (signal.aborted) return;
        // Retrying cannot help: the caller shows the sign-in screen.
        if (needsSignIn(err)) throw err;
        if (err instanceof ApiError && (err.status === 403 || err.status === 404)) throw err;
        if (readFault(err) && ++faults >= READ_FAULTS) throw unreadable();
        attempt++;
        if (offline()) {
          // As streamRun: opened again as soon as the browser is back online.
          back = await rest(OFFLINE_MS, signal);
          attempt = 0;
        } else if (empty || (w?.late && !read)) await caughtUp(signal).catch(() => {});
      } finally {
        w?.end();
      }
      // The server ends streams after a few minutes; reconnect (with backoff after errors, not once the visitor is back).
      // One that ends as soon as it opened, as behind a proxy that cuts every stream, is opened every 2.5 s at most (1.0.59).
      const pause = attempt ? Math.min(30_000, 500 * 2 ** attempt) : Math.max(100, 2500 - (performance.now() - since));
      if (back || (await rest(pause, signal))) attempt = 0;
    }
  }
}

/** Minimal SSE parser over a fetch body (works where EventSource cannot send headers); `onRead` hears every chunk, keepalives too. */
export async function* parseSse(body: ReadableStream<Uint8Array>, onRead?: () => void): AsyncGenerator<{ event: string; data: string; id: string | null }> {
  // TextDecoder over the bytes, not TextDecoderStream: Firefox has that only from 105, and the widget supports 90.
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let event = "message";
  let data: string[] = [];
  let id: string | null = null;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      onRead?.();
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.search(/\r?\n/)) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + (buf[nl] === "\r" ? 2 : 1));
        if (line === "") {
          // An id-only block still moves the resume position (SSE spec).
          if (data.length || id !== null) yield { event, data: data.join("\n"), id };
          event = "message";
          data = [];
          continue;
        }
        if (line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "data") data.push(value);
        else if (field === "event") event = value;
        else if (field === "id") id = value;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

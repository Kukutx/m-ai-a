/**
 * The inbox's stream (GET /v1/admin/conversations/events, Server-Sent Events), followed for as long as it is wanted: read
 * to its end, opened again where it was, and trusted only while it is heard. The rules of the classic console's
 * lib/follow.js; the request is this console's (session/api.ts), so a session that ended is said there, once.
 */
import { ApiError, openStream, saidByServer } from "../session/api";

/** What the stream says: ids, never a word of the conversation. */
export interface InboxEvent {
  id?: string;
  conversationId: string;
  widgetId?: string;
  kind?: "update" | "message";
  /** False: only a message, the request is as it was. */
  request?: boolean;
  messageId?: string | null;
}

/** Where a stream was left, to go on from there. */
export interface Place {
  /** The last position read, and when. */
  last: string | null;
  at: number;
  /** What the person sees with it (their role, their sites), as the server's opaque mark. */
  rights: string | null;
  /** The events read lately, by their own id: one written earlier but seen later comes after newer ones, and is read once. */
  read: Set<string>;
}
export const newPlace = (): Place => ({ last: null, at: 0, rights: null, read: new Set() });

const PATH = "/v1/admin/conversations/events";
/** The server writes at least every 20 s: a stream silent for longer (a lost network, the computer asleep) is opened again. */
export const SILENT_MS = 40_000;
/** How long the server goes on from an old position (5 minutes, less a margin): past it, what is shown is to be read again. */
const RESUMED_MS = 4 * 60_000;
/** One that ended sooner than this did not end by itself: a wait before the next, so a server that closes at once is not asked in a loop. */
const LEAST_MS = 1_000;
const RIGHTS = "x-stream-rights";
/** A position, only in a shape that is safe to send back as a header. */
const POSITION = /^[\w-]{1,64}$/;

/** Waits after a failure: 1 s, 2 s, 4 s … up to 30 s, a little apart for each browser, so they do not come back all at once. */
const backoff = (failures: number): number => Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)) * (0.7 + Math.random() * 0.6);

/** One frame: its `id` (the position the stream is at), `event` and `data` (JSON). A comment (": ready") gives at most a position. */
export function parseFrame(text: string): { id: string | null; event: string | null; data: unknown } {
  const frame = { id: null as string | null, event: null as string | null, data: null as unknown };
  const data: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue;
    const at = line.indexOf(":");
    const field = at < 0 ? line : line.slice(0, at);
    const value = at < 0 ? "" : line.slice(at + 1).replace(/^ /, "");
    if (field === "id" && POSITION.test(value)) frame.id = value;
    else if (field === "event") frame.event = value;
    else if (field === "data") data.push(value);
  }
  if (data.length) {
    try {
      frame.data = JSON.parse(data.join("\n"));
    } catch {
      frame.data = null;
    }
  }
  return frame;
}

const isEvent = (data: unknown): data is InboxEvent => typeof (data as InboxEvent | null)?.conversationId === "string";

export interface Heard {
  /** Open. `resumed`: gone on from its place for the same role and sites, and what came meanwhile comes now; else anything may have been missed. */
  onOpen: (resumed: boolean) => void;
  onEvent: (event: InboxEvent) => void;
  /** Dropped or refused for now: opened again after a wait. */
  onDown: () => void;
  /** Opened, for another role or other sites than before. */
  onRights: () => void;
}

const waited = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
    addEventListener("online", done);
    if (signal.aborted) done();
  });

/**
 * Follows it until `signal` ends it, or until the server refuses the person (its own 401, 403 or 404: a page in its place
 * is a failure like any other), whose status it returns; null when it was ended.
 */
export async function followInbox(place: Place, heard: Heard, signal: AbortSignal): Promise<number | null> {
  let failures = 0;
  while (!signal.aborted) {
    const own = new AbortController();
    const end = () => own.abort();
    signal.addEventListener("abort", end, { once: true });
    const began = Date.now();
    let refusal: number | null = null;
    let retryAfter = 0;
    let opened = false;
    let bytes = Date.now();
    // Also while it opens: a server that says nothing is not waited for longer.
    const silence = setInterval(() => Date.now() - bytes > SILENT_MS && end(), 5_000);
    let closed = false;
    // Given up, it is over at once, whatever the request does: one found on somebody else's session never answers (session/api.ts).
    const given = new Promise<never>((_, reject) => own.signal.addEventListener("abort", () => reject(new DOMException("", "AbortError")), { once: true }));
    try {
      const resumes = place.last !== null && began - place.at < RESUMED_MS;
      const res = await Promise.race([openStream(PATH, { signal: own.signal, headers: resumes ? { "Last-Event-ID": place.last! } : {} }), given]);
      if (!res.body || !(res.headers.get("content-type") ?? "").startsWith("text/event-stream")) throw new Error("not the stream");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      own.signal.addEventListener("abort", () => void reader.cancel().catch(() => undefined), { once: true });
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done || own.signal.aborted) break;
        bytes = Date.now();
        if (!opened) {
          opened = true;
          const rights = res.headers.get(RIGHTS);
          const same = rights === place.rights;
          const first = place.rights === null;
          place.rights = rights;
          heard.onOpen(resumes && same);
          if (!same && !first) heard.onRights();
        }
        buffer += value;
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop()!;
        for (const text of frames) {
          const { id, event, data } = parseFrame(text);
          if (id === null) continue;
          place.last = id;
          if (!event || !isEvent(data)) continue;
          const key = data.id ?? `@${id}`;
          if (place.read.has(key)) continue;
          place.read.add(key);
          if (place.read.size > 2000) place.read.delete(place.read.values().next().value!);
          if (signal.aborted) break;
          heard.onEvent(data);
        }
        place.at = Date.now();
      }
      closed = !own.signal.aborted;
    } catch (err) {
      if (err instanceof ApiError && [401, 403, 404].includes(err.status) && saidByServer(err)) refusal = err.status;
      retryAfter = (err instanceof ApiError && err.retryAfter) || 0;
    } finally {
      clearInterval(silence);
      signal.removeEventListener("abort", end);
      own.abort();
    }
    if (signal.aborted) return null;
    if (refusal !== null) return refusal;
    const lasted = opened && Date.now() - began >= LEAST_MS;
    if (lasted) failures = 0;
    // Closed by the server after its minute: opened again at once.
    if (closed && lasted) continue;
    heard.onDown();
    await waited(Math.max(backoff(failures++), retryAfter * 1000), signal);
  }
  return null;
}

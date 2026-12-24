// Following a stream of the admin API (Server-Sent Events) for whoever is signed in: the inbox's open conversation.
import { authHeaders, signedInHere } from "./ui.js";
import { identitySignal, saidByServer } from "./session.js";

/** How often a stream whose sign-in ended looks whether this tab is signed in again (nothing is asked of the server). */
const SIGNED_IN_CHECK_MS = 1000;
const credential = () => JSON.stringify(authHeaders());
/** Resolves once this tab is signed in again after the credential `refused`, or when `signal` aborts. */
export const signedInAgain = (refused, signal) =>
  new Promise((resolve) => {
    let out = false;
    const done = () => {
      clearInterval(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const look = () => {
      if (!signedInHere()) out = true;
      else if (out || credential() !== refused) done();
    };
    const timer = setInterval(look, SIGNED_IN_CHECK_MS);
    signal.addEventListener("abort", done, { once: true });
  });

/** Waits after a failed or refused opening: 1 s, 2 s, 4 s … up to 30 s, a little apart for each tab. */
const backoff = (failures) => Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)) * (0.8 + Math.random() * 0.4);

/** The server writes at least every 20 s: a stream silent for longer (a lost network, the computer asleep) is opened again. */
const SILENT_MS = 40_000;
/** Looked at again or connected again: silent for this long, it is opened again at once. */
const QUIET_MS = 25_000;
/** How long the server goes on from an old position (5 minutes): past it, what changed meanwhile is to be read again. */
const RESUMED_MS = 4 * 60_000;
/** What the person sees with this stream (their role, their sites), as an opaque mark: with another one, what the page shows is read again. */
const RIGHTS = "x-stream-rights";

/** A position the server sent (an opaque string), only in a shape that is safe to send back as a header. */
const POSITION = /^[\w-]{1,64}$/;

/**
 * One frame of the stream: its `id` (the position the stream is at), `event` and `data` (JSON, joined lines); comments
 * (": ready") give nothing but a position on the same frame.
 */
function parseFrame(text) {
  const frame = { id: null, event: null, data: null };
  const data = [];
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

/**
 * Follows `/v1/admin<path>`: `onOpen({ resumed })` each time the stream opens (what came before it is read then; `resumed`:
 * it goes on from the last position for the same role and sites, and what came meanwhile comes now), `onDown()` when it drops, `onEvent(event)`
 * for each event once (by its own `id`), as the server sends them (in order, but for one written earlier and seen
 * later). After a drop or the server's close it opens again from the last position read (Last-Event-ID), at once after
 * a close and after a growing wait after a failure. When the sign-in ended (401) it asks nothing more until the same
 * person signed in again («Sign in again»), then goes on; with `onRefused(status, credential)` it ends there instead, as
 * on 403 or 404 (not this person's, or a server without the stream), and says so. Only the server's own refusal counts: a
 * page in its place (a proxy's, a firewall's) is a failure like any other. It stops for good on stop(), and on
 * signing out or in as someone else. `live()`: open now, and heard of lately (behind a proxy that holds the stream back
 * it is not).
 */
export function followEvents(path, { onOpen = () => {}, onEvent = () => {}, onDown = () => {}, onRefused = null } = {}) {
  const stopper = new AbortController();
  const identity = identitySignal();
  const stop = () => stopper.abort();
  identity.addEventListener("abort", stop, { once: true });
  let last = null;
  /** The events read lately, by their own id: one written earlier but seen later comes after newer ones, and is read once. */
  const read = new Set();
  /** Open, and the server has said so in it (its first bytes). */
  let open = false;
  /** When the server was last heard, when what it sent was last read, and when it was last asked. */
  let heard = 0;
  let gotAt = 0;
  let asked = 0;
  let failures = 0;
  /** Ends the wait before the next opening. */
  let wakeUp = null;
  /** Ends this opening: another follows. */
  let hangUp = null;
  /** The mark (RIGHTS) of the last one that opened. */
  let rights = null;
  // Looked at again, or connected again: no wait, and no trust in a stream that has been silent.
  const back = () => {
    if (document.visibilityState === "hidden") return;
    if (wakeUp) wakeUp();
    else if (Date.now() - Math.max(heard, asked) > QUIET_MS) hangUp?.();
  };
  document.addEventListener("visibilitychange", back, { signal: stopper.signal });
  window.addEventListener("online", back, { signal: stopper.signal });
  const readAll = async (res, resumed) => {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    const cancel = () => reader.cancel().catch(() => {});
    stopper.signal.addEventListener("abort", cancel, { once: true });
    hangUp = cancel;
    const silence = setInterval(() => Date.now() - heard > SILENT_MS && cancel(), 5000);
    try {
      await frames(reader, res.headers?.get(RIGHTS) ?? null, resumed);
    } finally {
      clearInterval(silence);
      hangUp = null;
      stopper.signal.removeEventListener("abort", cancel);
    }
  };
  const frames = async (reader, mark, resumed) => {
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done || stopper.signal.aborted) return;
      heard = gotAt = Date.now();
      if (!open) {
        open = true;
        const same = mark === rights;
        rights = mark;
        onOpen({ resumed: resumed && same });
      }
      buf += value;
      for (let end = buf.search(/\r?\n\r?\n/); end >= 0; end = buf.search(/\r?\n\r?\n/)) {
        const text = buf.slice(0, end);
        buf = buf.slice(end).replace(/^\r?\n\r?\n/, "");
        const frame = parseFrame(text);
        if (frame.id === null) continue;
        // The server says where it is: a reconnect goes on from there.
        last = frame.id;
        if (!frame.event || !frame.data) continue;
        // Each event once, in the order it comes: one read again after a reconnect is left out.
        const key = typeof frame.data.id === "string" || typeof frame.data.id === "number" ? String(frame.data.id) : `@${frame.id}`;
        if (read.has(key)) continue;
        read.add(key);
        if (read.size > 2000) read.delete(read.values().next().value);
        if (!stopper.signal.aborted) onEvent(frame.data);
      }
    }
  };
  (async () => {
    while (!stopper.signal.aborted) {
      let res;
      let refused = false;
      const sentWith = credential();
      const opening = new AbortController();
      const giveUp = () => opening.abort();
      const late = setTimeout(giveUp, SILENT_MS);
      stopper.signal.addEventListener("abort", giveUp, { once: true });
      hangUp = giveUp;
      asked = Date.now();
      try {
        res = await fetch(`/v1/admin${path}`, {
          headers: { ...authHeaders(), accept: "text/event-stream", ...(last !== null ? { "last-event-id": last } : {}) },
          cache: "no-store",
          signal: opening.signal,
        });
        refused = [401, 403, 404].includes(res.status) && saidByServer((await res.json().catch(() => null))?.error);
      } catch {
        res = null;
      }
      clearTimeout(late);
      hangUp = null;
      if (stopper.signal.aborted) break;
      if (refused && res.status !== 401) {
        onRefused?.(res.status, sentWith);
        break;
      }
      if (refused) {
        onDown();
        if (onRefused) {
          onRefused(401, sentWith);
          break;
        }
        await signedInAgain(sentWith, stopper.signal);
        failures = 0;
        continue;
      }
      // Closed by the server after a while (its minute): opened again at once. Closed at once, or dropped: after a wait.
      let closedByServer = false;
      if (res?.ok && res.body) {
        const since = Date.now();
        const resumed = last !== null && since - gotAt < RESUMED_MS;
        heard = since;
        try {
          await readAll(res, resumed);
          closedByServer = !stopper.signal.aborted && Date.now() - since >= 1000;
        } catch {
          // Dropped: opened again below.
        }
        // Open for a while: the waits start again from the shortest.
        if (Date.now() - since >= 1000) failures = 0;
      }
      open = false;
      if (stopper.signal.aborted) break;
      if (!closedByServer) {
        failures++;
        onDown();
      }
      await new Promise((resolve) => {
        const t = setTimeout(resolve, closedByServer ? 0 : backoff(failures - 1));
        wakeUp = () => (clearTimeout(t), resolve());
        stopper.signal.addEventListener("abort", wakeUp, { once: true });
      });
      wakeUp = null;
    }
    open = false;
    identity.removeEventListener("abort", stop);
  })();
  return { stop, live: () => open && Date.now() - heard < SILENT_MS };
}

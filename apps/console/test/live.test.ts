// @vitest-environment happy-dom
// What keeps a page up by itself: one stream for all the tabs of a person, the classic console's included, let go by a tab
// nobody sees and ended with the person; opened again where it was, after waits that grow; and the rounds a page reads: one
// at a time, none while nobody looks, fewer in quiet times, waited for after a refusal.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../src/session/api";

const openStream = vi.hoisted(() => vi.fn());
vi.mock("../src/session/api", async (original) => ({ ...(await original<typeof import("../src/session/api")>()), openStream }));

const { inboxLive, onInboxChange, openInbox, sharedName } = await import("../src/live/inbox");
const { keepCurrent } = await import("../src/live/keep");
const { forgetPace } = await import("../src/live/pace");
const { parseFrame } = await import("../src/live/stream");
const { holdLine } = await import("../src/live/hand");

/** The streams asked for, each with what the test writes in it. */
interface Opened {
  headers: Record<string, string>;
  signal: AbortSignal;
  write: (text: string) => void;
  end: () => void;
}
let streams: Opened[] = [];
let answers: (() => Error | null)[] = [];
let rights = "one";

/** A browser's tabs: the channel and the locks they share. */
class Channel {
  static all: Channel[] = [];
  said: unknown[] = [];
  listeners: ((e: { data: unknown }) => void)[] = [];
  constructor(readonly name: string) {
    Channel.all.push(this);
  }
  addEventListener(_: string, fn: (e: { data: unknown }) => void) {
    this.listeners.push(fn);
  }
  postMessage(data: unknown) {
    this.said.push(data);
    for (const c of Channel.all) if (c !== this && c.name === this.name) c.listeners.forEach((fn) => fn({ data }));
  }
  close() {
    Channel.all = Channel.all.filter((c) => c !== this);
  }
}
let queue: { name: string; run: () => void }[] = [];
const holders = new Map<string, boolean>();
const next = (name: string) => {
  const at = queue.findIndex((x) => x.name === name);
  if (at >= 0) queue.splice(at, 1)[0]!.run();
};
const locks = {
  query: async () => ({ held: [...holders].map(([name]) => ({ name })) }),
  request: (name: string, { signal }: { signal: AbortSignal }, fn: () => Promise<unknown>) =>
    new Promise((resolve, reject) => {
      const entry = {
        name,
        run: () => {
          holders.set(name, true);
          void fn().then(resolve, reject).finally(() => {
            holders.delete(name);
            next(name);
          });
        },
      };
      signal.addEventListener("abort", () => {
        queue = queue.filter((x) => x !== entry);
        reject(new DOMException("", "AbortError"));
      });
      if (holders.has(name)) queue.push(entry);
      else entry.run();
    }),
};

let visibility = "visible";
const look = (seen: boolean) => {
  visibility = seen ? "visible" : "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
};
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const frame = (n: number, conversationId = `c${n}`, more = {}) => `id: p${n}\nevent: changed\ndata: ${JSON.stringify({ id: `e${n}`, conversationId, ...more })}\n\n`;
const READY = ": ready\nid: p0\n\n";

const PERSON = { tenantId: "t1", id: "u1", onRights: vi.fn() };
const NAME = sharedName(PERSON);
let ends: (() => void)[] = [];
const ended = <T extends () => void>(end: T): T => {
  ends.push(end);
  return end;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  streams = [];
  answers = [];
  rights = "one";
  visibility = "visible";
  Channel.all = [];
  queue = [];
  holders.clear();
  forgetPace();
  PERSON.onRights.mockReset();
  vi.stubGlobal("BroadcastChannel", Channel);
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  Object.defineProperty(document, "visibilityState", { get: () => visibility, configurable: true });
  openStream.mockReset().mockImplementation(async (_path: string, { signal, headers }: { signal: AbortSignal; headers: Record<string, string> }) => {
    const refusal = answers.shift()?.();
    let to!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (to = c) });
    streams.push({ headers, signal, write: (text) => to.enqueue(new TextEncoder().encode(text)), end: () => to.close() });
    if (refusal) throw refusal;
    return new Response(body, { headers: { "content-type": "text/event-stream", "x-stream-rights": rights } });
  });
});
afterEach(() => {
  for (const end of ends.reverse()) end();
  ends = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Signed in, with a page that listens, and the stream open. */
async function followed() {
  const heard: unknown[] = [];
  const leave = ended(openInbox(PERSON));
  const quit = ended(onInboxChange((e) => heard.push(e && e.conversationId)));
  await later(0);
  streams[0]?.write(READY);
  await later(0);
  return { heard, leave, quit };
}

it("reads a frame: its position, its event, and nothing of a comment", () => {
  expect(parseFrame(": ready\nid: abc")).toEqual({ id: "abc", event: null, data: null });
  expect(parseFrame('id: a\r\nevent: changed\r\ndata: {"conversationId":"c"}')).toEqual({ id: "a", event: "changed", data: { conversationId: "c" } });
  // Not a position that could be sent back as a header, nor words that are not JSON.
  expect(parseFrame("id: a b\ndata: {")).toEqual({ id: null, event: null, data: null });
});

it("is followed while a page listens, tells each change once, and is kept from one page to the next", async () => {
  ended(openInbox(PERSON));
  await later(5_000);
  expect(streams).toHaveLength(0);
  const heard: unknown[] = [];
  const quit = onInboxChange((e) => heard.push(e && e.conversationId));
  await later(0);
  expect(streams).toHaveLength(1);
  expect(inboxLive()).toBe(false);
  streams[0]!.write(READY + frame(1));
  streams[0]!.write(frame(1) + frame(2).slice(0, 20));
  await later(0);
  streams[0]!.write(frame(2).slice(20));
  await later(0);
  expect(inboxLive()).toBe(true);
  // Anything may have changed before it opened; then each once.
  expect(heard).toEqual([null, "c1", "c2"]);
  quit();
  await later(500);
  const quitNext = onInboxChange(() => undefined);
  await later(10_000);
  expect(streams).toHaveLength(1);
  expect(streams[0]!.signal.aborted).toBe(false);
  quitNext();
  await later(3_000);
  expect(streams[0]!.signal.aborted).toBe(true);
});

it("two tabs share one stream, whichever console holds it, and the words between them are the classic console's", async () => {
  // A classic tab follows it.
  let free!: () => void;
  void locks.request(NAME, { signal: new AbortController().signal }, () => new Promise<void>((r) => (free = r)));
  const classic = new Channel(NAME);
  const told: unknown[] = [];
  classic.addEventListener("message", ({ data }) => told.push(data));
  const { heard } = await followed();
  expect(streams).toHaveLength(0);
  expect(inboxLive()).toBe(true);
  classic.postMessage({ id: "e1", conversationId: "c1", request: true });
  classic.postMessage({ live: true });
  classic.postMessage(null);
  expect(heard).toEqual(["c1", null]);
  classic.postMessage({ live: false });
  expect(inboxLive()).toBe(false);
  // That tab closes: this one follows, and tells the others.
  free();
  await later(0);
  expect(streams).toHaveLength(1);
  streams[0]!.write(READY + frame(7));
  await later(1_500);
  expect(told).toEqual([null, { id: "e7", conversationId: "c7" }]);
  // Closed after its minute: it goes on from where it was, and says so.
  streams[0]!.end();
  await later(0);
  expect(streams).toHaveLength(2);
  expect(streams[1]!.headers).toEqual({ "Last-Event-ID": "p7" });
  streams[1]!.write(READY);
  await later(0);
  expect(told.at(-1)).toEqual({ live: true });
  expect(heard).toEqual(["c1", null, null, "c7"]);
});

it("a tab nobody sees lets the stream go to another; seen again, it goes on from where it was", async () => {
  const { heard } = await followed();
  streams[0]!.write(frame(3));
  await later(0);
  let taken = false;
  void locks.request(NAME, { signal: new AbortController().signal }, async () => void (taken = true));
  look(false);
  await later(0);
  expect(streams[0]!.signal.aborted).toBe(true);
  expect(taken).toBe(true);
  await later(120_000);
  expect(streams).toHaveLength(1);
  look(true);
  await later(0);
  expect(streams[1]!.headers).toEqual({ "Last-Event-ID": "p3" });
  streams[1]!.write(READY + frame(4));
  await later(0);
  expect(heard).toEqual([null, "c3", "c4"]);
});

it("ends at once with the person: nothing of theirs comes after, and the next one starts afresh", async () => {
  const { heard, leave } = await followed();
  const old = Channel.all[0]!;
  leave();
  expect(streams[0]!.signal.aborted).toBe(true);
  expect(Channel.all).toHaveLength(0);
  old.listeners.forEach((fn) => fn({ data: { conversationId: "c9" } }));
  expect(heard).toEqual([null]);
  ended(openInbox({ ...PERSON, id: "u2" }));
  await later(0);
  expect(streams[1]!.headers).toEqual({});
  expect(Channel.all.map((c) => c.name)).toEqual(["m-ai-a-admin-inbox:t1:u2"]);
});

it("a server that is down is asked after waits that grow, and at its return goes on without a reading", async () => {
  const { heard } = await followed();
  await later(2_000);
  const down = () => new ApiError(0, "unreachable", undefined, undefined, "network");
  answers = [down, down, down, down];
  streams[0]!.end();
  // At once after a close, then about 1, 2, 4 and 8 s (this test's chance is in the middle).
  await later(900);
  expect(streams).toHaveLength(2);
  await later(200);
  expect(streams).toHaveLength(3);
  await later(2_000);
  expect(streams).toHaveLength(4);
  await later(3_800);
  expect(streams).toHaveLength(4);
  await later(300);
  expect(streams).toHaveLength(5);
  await later(8_000);
  expect(streams).toHaveLength(6);
  streams[5]!.write(READY + frame(1));
  await later(0);
  expect(heard).toEqual([null, "c1"]);
});

it("silent for longer than the server ever is, it is opened again", async () => {
  await followed();
  await later(44_000);
  streams[0]!.write(": keepalive\n\n");
  await later(30_000);
  expect(streams).toHaveLength(1);
  await later(20_000);
  expect(streams[0]!.signal.aborted).toBe(true);
  expect(streams).toHaveLength(2);
});

it("other rights: everything is read again and who they are is asked; refused, it is asked no more", async () => {
  const { heard } = await followed();
  await later(1_500);
  rights = "two";
  streams[0]!.end();
  await later(0);
  streams[1]!.write(READY);
  await later(1_500);
  expect(heard).toEqual([null, null]);
  expect(PERSON.onRights).toHaveBeenCalledTimes(1);
  answers = [() => new ApiError(403, "forbidden", undefined, undefined, "no")];
  streams[1]!.end();
  await later(120_000);
  expect(streams).toHaveLength(3);
  expect(PERSON.onRights).toHaveBeenCalledTimes(2);
  expect(inboxLive()).toBe(false);
});

it("a request that never ends: once the person is gone the lock is let go, and theirs is followed again", async () => {
  // As one that found somebody else's session (session/api.ts).
  openStream.mockImplementationOnce(() => new Promise(() => undefined));
  const leave = ended(openInbox(PERSON));
  ended(onInboxChange(() => undefined));
  await later(100);
  expect([...holders.keys()]).toEqual([NAME]);
  leave();
  await later(0);
  expect([...holders.keys()]).toEqual([]);
  ended(openInbox(PERSON));
  await later(0);
  expect(streams).toHaveLength(1);
});

it("a tab that does not follow asks who the person is when the one that does may have missed something, and when it takes over from it", async () => {
  let free!: () => void;
  void locks.request(NAME, { signal: new AbortController().signal }, () => new Promise<void>((r) => (free = r)));
  const other = new Channel(NAME);
  await followed();
  other.postMessage({ live: true });
  other.postMessage({ id: "e1", conversationId: "c1" });
  expect(PERSON.onRights).not.toHaveBeenCalled();
  other.postMessage(null);
  expect(PERSON.onRights).toHaveBeenCalledTimes(1);
  other.postMessage({ live: false });
  free();
  await later(0);
  streams[0]!.write(READY);
  await later(0);
  expect(PERSON.onRights).toHaveBeenCalledTimes(2);
});

it("alone from the start, it does not ask again who has just signed in", async () => {
  await followed();
  expect(PERSON.onRights).not.toHaveBeenCalled();
});

// ---- the rounds a page reads
const EVENT = { conversationId: "c1", request: true };
/** A page that reads: when each round began, and what it answers. */
function page({ answer = async () => false as boolean, busy = () => false as boolean, moving = false } = {}) {
  const rounds: { at: number; all: boolean; request: boolean; signal: AbortSignal }[] = [];
  const zero = Date.now();
  const stop = ended(
    keepCurrent(() => ({
      read: (why, signal) => {
        rounds.push({ at: Date.now() - zero, ...why, signal });
        return answer();
      },
      concerns: (e) => e.conversationId === "c1",
      every: [5_000, 30_000],
      moving,
      gap: [1_000, 5_000],
      busy,
    })),
  );
  return { rounds, stop };
}
/** What another tab hears, told to this one. */
const says = (data: unknown) => Channel.all.at(-1)!.postMessage(data);
async function told() {
  void locks.request(NAME, { signal: new AbortController().signal }, () => new Promise(() => undefined));
  ended(openInbox(PERSON));
  await later(10_000);
  new Channel(NAME);
}

it("a change is read a moment later, a burst of them in one round, and what is not on the page not at all", async () => {
  await told();
  const { rounds } = page();
  await later(0);
  new Channel(NAME);
  await later(3_000);
  says({ ...EVENT, conversationId: "c2" });
  await later(2_000);
  expect(rounds).toHaveLength(0);
  for (let i = 0; i < 5; i++) says(EVENT);
  await later(700);
  expect(rounds).toMatchObject([{ all: false, request: true }]);
  // Messages alone, sooner after: not before their own time.
  says({ ...EVENT, request: false });
  await later(4_000);
  expect(rounds).toHaveLength(1);
  await later(1_000);
  expect(rounds).toHaveLength(2);
  expect(rounds[1]).toMatchObject({ all: false, request: false });
});

it("one round at a time: a change heard meanwhile is read after it", async () => {
  await told();
  let done!: (v: boolean) => void;
  const { rounds } = page({ answer: () => new Promise((r) => (done = r)) });
  await later(0);
  new Channel(NAME);
  await later(3_000);
  says(EVENT);
  await later(1_500);
  says(EVENT);
  await later(5_000);
  expect(rounds).toHaveLength(1);
  done(false);
  await later(1_000);
  expect(rounds).toHaveLength(2);
});

it("at rest the slow check comes twice a minute at most, sooner while something is under way", async () => {
  let moving = false;
  const { rounds } = page({ answer: async () => moving });
  await later(95_000);
  expect(rounds.map((r) => Math.round(r.at / 1000))).toEqual([30, 60, 90]);
  moving = true;
  await later(40_000);
  // After the next one, each 5 s.
  expect(rounds.length).toBeGreaterThanOrEqual(6);
});

it("opened while an answer is written, the first check comes soon", async () => {
  const { rounds } = page({ moving: true });
  await later(5_100);
  expect(rounds).toHaveLength(1);
});

it("a tab nobody sees asks for nothing; seen again it reads once, whatever tells it so", async () => {
  const { rounds } = page();
  await later(1_000);
  look(false);
  await later(300_000);
  expect(rounds).toHaveLength(0);
  look(true);
  window.dispatchEvent(new Event("focus"));
  await later(2_500);
  expect(rounds).toHaveLength(1);
  expect(rounds[0]).toMatchObject({ all: true });
});

it("refused, it waits longer and longer whatever changes, and not as long for the person", async () => {
  await told();
  let up = false;
  const { rounds } = page({ answer: () => (up ? Promise.resolve(false) : Promise.reject(new ApiError(503, "busy", undefined, undefined, "busy"))) });
  await later(0);
  new Channel(NAME);
  await later(3_000);
  says(EVENT);
  for (let i = 0; i < 60; i++) {
    await later(1_000);
    says(EVENT);
  }
  const gaps = rounds.slice(1).map((r, i) => Math.round((r.at - rounds[i]!.at) / 1000));
  expect(gaps.slice(0, 3)).toEqual([8, 12, 20]);
  expect(rounds.length).toBeLessThanOrEqual(4);
  up = true;
  const before = rounds.length;
  await later(6_000);
  window.dispatchEvent(new Event("focus"));
  await later(500);
  expect(rounds.length).toBe(before + 1);
});

it("the server's own time to wait is kept", async () => {
  const { rounds } = page({ answer: () => Promise.reject(new ApiError(429, "rate_limited", undefined, undefined, "slow down", 60)) });
  await later(30_000);
  expect(rounds).toHaveLength(1);
  await later(59_000);
  expect(rounds).toHaveLength(1);
  await later(2_000);
  expect(rounds).toHaveLength(2);
});

it("waits while something is open over the page, then reads at once", async () => {
  let open = true;
  const { rounds } = page({ busy: () => open });
  await later(120_000);
  expect(rounds).toHaveLength(0);
  open = false;
  await later(500);
  expect(rounds).toHaveLength(1);
});

it("ended, or refused for good, it asks for nothing more and gives up what is on its way", async () => {
  const one = page({ answer: () => new Promise(() => undefined) });
  await later(31_000);
  expect(one.rounds).toHaveLength(1);
  one.stop();
  expect(one.rounds[0]!.signal.aborted).toBe(true);
  const two = page({ answer: () => Promise.reject(new ApiError(404, "not_found", undefined, undefined, "gone")) });
  await later(300_000);
  window.dispatchEvent(new Event("focus"));
  await later(5_000);
  expect(two.rounds).toHaveLength(1);
  expect(one.rounds).toHaveLength(1);
});

it("a page in the place of the answer, whatever its status, is a failure like any other; the server's own word ends it, and is said", async () => {
  for (const status of [401, 403, 404]) {
    forgetPace();
    const { rounds, stop } = page({ answer: () => Promise.reject(new ApiError(status, "unknown", undefined, undefined, "a firewall's page")) });
    await later(65_000);
    expect([status, rounds.length]).toEqual([status, 3]);
    stop();
  }
  const gone = vi.fn();
  for (const [status, said] of [[401, 0], [403, 1], [404, 1]] as const) {
    forgetPace();
    gone.mockReset();
    let asked = 0;
    ended(keepCurrent(() => ({ read: () => (asked++, Promise.reject(new ApiError(status, "x", undefined, undefined, "no"))), concerns: () => true, every: [5_000, 5_000], gap: [1_000, 1_000], gone })));
    await later(120_000);
    expect([status, asked, gone.mock.calls.length]).toEqual([status, 1, said]);
  }
});

it("what could not be read as the page opened is asked again by itself, after waits that grow, until it is there", async () => {
  const zero = Date.now();
  const asked: number[] = [];
  let up = false;
  ended(
    keepCurrent(() => ({ read: async () => (asked.push(Math.round((Date.now() - zero) / 1000)), up ? false : Promise.reject(new ApiError(503, "busy", undefined, undefined, "busy"))), concerns: () => false, every: [60_000, 60_000], gap: [1_000, 1_000] }), { failed: true }),
  );
  await later(45_000);
  expect(asked).toEqual([8, 20, 40]);
  up = true;
  await later(41_000);
  expect(asked).toEqual([8, 20, 40, 80]);
});

it("between the answer and the drawing it waits while something is pressed or a hand is on its way, and draws nothing for whoever has left", async () => {
  let hand = false;
  let here = true;
  const drawn: number[] = [];
  const zero = Date.now();
  ended(
    keepCurrent(
      () => ({
        read: async (_why, _signal, still) => {
          await new Promise((r) => setTimeout(r, 500));
          await still();
          drawn.push(Date.now() - zero);
          return false;
        },
        concerns: () => true,
        every: [5_000, 5_000],
        gap: [1_000, 1_000],
        hand: () => hand,
      }),
      { theirs: () => here },
    ),
  );
  const point = (type: string) => document.dispatchEvent(Object.assign(new Event(type), { pointerType: "mouse", buttons: 1 }));
  await later(5_200);
  point("pointerdown");
  await later(1_000);
  expect(drawn).toEqual([]);
  point("pointerup");
  await later(150);
  expect(drawn).toHaveLength(1);
  // On its way to a link.
  await later(3_900);
  hand = true;
  await later(2_000);
  expect(drawn).toHaveLength(1);
  hand = false;
  await later(150);
  expect(drawn).toHaveLength(2);
  await later(2_800);
  here = false;
  await later(60_000);
  expect(drawn).toHaveLength(2);
});

it("the browser's own holding of the line is given back after two at once, and after one that is never drawn", async () => {
  const box = document.createElement("div");
  const line = box.appendChild(document.createElement("p"));
  document.body.append(box);
  Object.defineProperty(box, "scrollTop", { value: 100, writable: true });
  line.getBoundingClientRect = () => ({ top: 10, bottom: 30, height: 20 }) as DOMRect;
  box.style.overflowAnchor = "auto";
  const one = holdLine(box, [line]);
  expect(box.style.overflowAnchor).toBe("none");
  one();
  const two = holdLine(box, [line]);
  await later(500);
  expect(box.style.overflowAnchor).toBe("none");
  two();
  await later(500);
  expect(box.style.overflowAnchor).toBe("auto");
  holdLine(box, [line]);
  await later(1_500);
  expect(box.style.overflowAnchor).toBe("auto");
  box.remove();
});

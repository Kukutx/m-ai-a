/**
 * The console's pages that keep up by themselves (static/admin/lib/live.js, 1.0.58): when a page reads again and when it
 * does not. The inbox's stream (waiting.js) and the sign-in (ui.js) are stand-ins, and the clock is the test's own.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Change = { conversationId: string; request?: boolean } | null;
type Why = { at: number; all: boolean; request: boolean; ids: Set<string>; signal: AbortSignal; current: () => boolean };
type Options = Record<string, unknown>;

const state = {
  listeners: new Set<(event: Change, again?: boolean) => boolean>(),
  last: 0,
  live: true,
  signedIn: true,
  dialog: false,
  /** Another page on its way takes this one's place. */
  leaving: false,
  visibility: "visible",
  on: new Map<string, Set<(e: unknown) => void>>(),
  /** The page's address, as in the browser's bar. */
  hash: "#/inbox?c=A",
  chose: (_: { oldURL: string; newURL: string }) => {},
  /** The number of requests waiting asked without the page: for a change at which moment. */
  counted: [] as number[],
};

vi.mock("../static/admin/lib/waiting.js", () => ({
  onInboxChange: (fn: () => boolean) => (state.listeners.add(fn), () => void state.listeners.delete(fn)),
  lastInboxChange: () => state.last,
  inboxLive: () => state.live,
  countSince: async (at: number) => void state.counted.push(at),
}));
vi.mock("../static/admin/lib/ui.js", () => ({ signedInHere: () => state.signedIn }));

class Dialog {}
let keepCurrent: (root: unknown, read: (why: Why) => unknown, options?: Options) => { drop: () => void };
let handAt: (box: unknown) => boolean;
let pause: { pausedUntil: () => number; answerWithin: () => number; askedFor: () => void; forgetPause: () => void; refused: (at: number, how?: object) => void; answered: (at: number, how?: object) => void };

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.HTMLDialogElement = Dialog;
  g.window = { addEventListener: (type: string, fn: typeof state.chose) => void (type === "hashchange" && (state.chose = fn)) };
  g.location = {
    get hash() {
      return state.hash;
    },
  };
  g.document = {
    get visibilityState() {
      return state.visibility;
    },
    querySelector: () => (state.dialog ? {} : null),
    querySelectorAll: () => (state.leaving ? [{ contains: () => false }] : []),
    addEventListener: (type: string, fn: (e: unknown) => void) => void (state.on.get(type) ?? state.on.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: (e: unknown) => void) => void state.on.get(type)?.delete(fn),
  };
  // @ts-expect-error plain browser module without types
  ({ keepCurrent, handAt } = await import("../static/admin/lib/live.js"));
  // @ts-expect-error plain browser module without types
  pause = await import("../static/admin/lib/pause.js");
});

const T0 = Date.UTC(2026, 11, 23, 9);
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  Object.assign(state, { last: 0, live: true, signedIn: true, dialog: false, leaving: false, visibility: "visible", hash: "#/inbox?c=A", counted: [] });
  state.listeners.clear();
  state.on.get("close")?.clear();
  pause.forgetPause();
});
afterEach(() => vi.useRealTimers());

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const event = (conversationId: string, request = true) => {
  state.last = Date.now();
  return [...state.listeners].map((fn) => fn({ conversationId, request }));
};
/** Looked at again, or connected again (waiting.js). */
const again = () => (pause.askedFor(), [...state.listeners].map((fn) => fn(null, true)));
const type = (name: string, e: object = {}) => {
  for (const fn of state.on.get(name) ?? []) fn(e);
};
/** Another address: chosen by the person (a link, Back), which asks to leave the page, or set by the page itself. */
const goTo = (hash: string) => {
  const url = (h: string) => `https://console.example/admin/${h}`;
  const oldURL = url(state.hash);
  state.hash = hash;
  state.chose({ oldURL, newURL: url(hash) });
};
const closeDialog = () => {
  state.dialog = false;
  for (const fn of state.on.get("close") ?? []) fn({ target: new Dialog() });
};

/** A page: each round takes `takes` ms and draws the server's `now`; `rounds`: when each began, `drawn`: what was drawn. */
function page({ takes = 50, ...options }: Options & { takes?: number } = {}) {
  const p = {
    root: { isConnected: true },
    now: 0 as unknown,
    takes,
    fails: false,
    rounds: [] as number[],
    whys: [] as Why[],
    drawn: [] as unknown[],
    kept: null as unknown as { drop: () => void },
  };
  p.kept = keepCurrent(
    p.root,
    async (why) => {
      p.rounds.push(Date.now() - T0);
      p.whys.push(why);
      const { now, fails } = p;
      await new Promise((r) => setTimeout(r, p.takes));
      if (fails) throw new Error("no answer");
      if (!why.current()) return false;
      p.drawn.push(now);
      return true;
    },
    options,
  );
  return p;
}

describe("a page that keeps up by itself", () => {
  it("reads at once after a change, and once for a burst; then at most once a second", async () => {
    const p = page();
    await pass(10_000);
    for (let i = 0; i < 20; i++) event(`conv_${i}`);
    await pass(700);
    expect(p.rounds).toHaveLength(1);
    expect(p.rounds[0]! - 10_000).toBeLessThanOrEqual(600);
    expect(p.whys[0]!.ids.size).toBe(20);
    // One change every 100 ms for five seconds: a round a second, and one after the last.
    for (let i = 0; i < 50; i++) {
      event("conv_x");
      await pass(100);
    }
    await pass(2000);
    const gaps = p.rounds.slice(1).map((at, i) => at - p.rounds[i]!);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1000);
    expect(p.rounds.length).toBeGreaterThanOrEqual(5);
    expect(p.rounds.length).toBeLessThanOrEqual(7);
  });

  it("reads once more after a change that came during a round, and never leaves it out", async () => {
    const p = page({ takes: 3000 });
    await pass(5000);
    event("conv_1");
    await pass(1000);
    expect(p.rounds).toHaveLength(1);
    // Asked before this change: its answer does not have it.
    p.now = "with the second";
    event("conv_2");
    await pass(1500);
    expect(p.rounds).toHaveLength(1);
    await pass(5000);
    expect(p.rounds).toHaveLength(2);
    expect([...p.whys[1]!.ids]).toEqual(["conv_2"]);
    expect(p.drawn).toEqual([0, "with the second"]);
  });

  it("reads again a change heard while the page itself was read", async () => {
    const from = Date.now();
    await pass(500);
    state.last = Date.now();
    await pass(500);
    const p = page({ from });
    await pass(100);
    expect(p.rounds).toHaveLength(1);
    // Nothing changed since: only the slow check.
    state.listeners.clear();
    const q = page({ from: Date.now() });
    await pass(30_000);
    expect(q.rounds).toHaveLength(0);
  });

  it("checks once a minute with the stream, every 8 s without it, and not in a tab nobody sees", async () => {
    const p = page();
    await pass(10 * 60_000);
    expect(p.rounds.length).toBeGreaterThanOrEqual(9);
    expect(p.rounds.length).toBeLessThanOrEqual(10);
    state.live = false;
    p.rounds.length = 0;
    await pass(80_000);
    expect(p.rounds.length).toBeGreaterThanOrEqual(8);
    expect(p.rounds.length).toBeLessThanOrEqual(11);
    state.visibility = "hidden";
    await pass(1000);
    p.rounds.length = 0;
    await pass(10 * 60_000);
    expect(p.rounds).toHaveLength(0);
  });

  it("hidden, reads nothing whatever changes; looked at again, at once, unless it was read in the last 2 s", async () => {
    const p = page();
    state.visibility = "hidden";
    await pass(60_000);
    for (let i = 0; i < 30; i++) {
      event("conv_1");
      await pass(1000);
    }
    await pass(20_000);
    expect(p.rounds).toHaveLength(0);
    const before = 0;
    state.visibility = "visible";
    again();
    await pass(20);
    expect(p.rounds).toHaveLength(before + 1);
    await pass(500);
    // The focus right after, and a second one: the answer is of a moment ago.
    again();
    again();
    await pass(1000);
    expect(p.rounds).toHaveLength(before + 1);
    // A change heard while it was hidden, a moment after it was read: read now.
    state.visibility = "hidden";
    event("conv_2");
    await pass(1000);
    expect(p.rounds).toHaveLength(before + 1);
    state.visibility = "visible";
    again();
    await pass(400);
    expect(p.rounds).toHaveLength(before + 2);
  });

  it("waits while a dialog is open, asking nothing, and reads as soon as it closes", async () => {
    const p = page();
    await pass(10_000);
    state.dialog = true;
    event("conv_1");
    await pass(5 * 60_000);
    expect(p.rounds).toHaveLength(0);
    closeDialog();
    await pass(20);
    expect(p.rounds).toHaveLength(1);
    // Opened during a round: its answer is not drawn under the dialog, and is asked again once it closes.
    p.takes = 900;
    await pass(5000);
    event("conv_2");
    await pass(700);
    expect(p.rounds).toHaveLength(2);
    state.dialog = true;
    await pass(3000);
    expect(p.drawn).toHaveLength(1);
    closeDialog();
    await pass(1500);
    expect(p.rounds).toHaveLength(3);
    expect(p.drawn).toHaveLength(2);
  });

  it("does nothing while the address names a place the page is not on: asked whether to leave, and until it is settled", async () => {
    const redraw = vi.fn();
    const p = page({ redraw });
    // Another conversation is chosen while something is written: the address names it already, and the question opens.
    await pass(3000);
    goTo("#/inbox?c=B");
    event("conv_A");
    await pass(2000);
    state.dialog = true;
    await pass(20_000);
    expect(p.rounds).toEqual([]);
    expect(redraw).not.toHaveBeenCalled();
    // The question closed, and the address not put back yet: still nothing.
    closeDialog();
    await pass(400);
    expect(p.rounds).toEqual([]);
    // They stay: read at once, for the page they are on.
    state.hash = "#/inbox?c=A";
    await pass(500);
    expect(p.rounds).toHaveLength(1);

    // An answer that comes while the address names another place draws nothing.
    p.takes = 900;
    p.now = "late";
    await pass(3000);
    event("conv_A");
    await pass(700);
    expect(p.rounds).toHaveLength(2);
    goTo("#/overview");
    await pass(5000);
    expect(p.drawn).not.toContain("late");
    state.hash = "#/inbox?c=A";
    await pass(1500);
    expect(p.drawn).toContain("late");
    p.takes = 50;

    // Asked and answered within the 2 s after a round: read again all the same.
    await pass(3000);
    event("conv_A");
    await pass(700);
    expect(p.rounds).toHaveLength(4);
    goTo("#/overview");
    state.dialog = true;
    await pass(300);
    closeDialog();
    state.hash = "#/inbox?c=A";
    await pass(1000);
    expect(p.rounds).toHaveLength(5);

    // An address the page sets itself (a filter) holds nothing back.
    state.hash = "#/inbox?c=A&team=x";
    await pass(3000);
    event("conv_A");
    await pass(1000);
    expect(p.rounds).toHaveLength(6);

    // Left for another page: once drawn, that one follows.
    goTo("#/conversations");
    p.root.isConnected = false;
    const next = page();
    await pass(3000);
    event("conv_A");
    await pass(700);
    expect(next.rounds).toHaveLength(1);
    expect(p.rounds).toHaveLength(6);
  });

  it("asks nothing once the sign-in ended, and goes on after it", async () => {
    const p = page();
    await pass(1000);
    state.signedIn = false;
    event("conv_1");
    again();
    await pass(10 * 60_000);
    expect(p.rounds).toHaveLength(0);
    state.signedIn = true;
    await pass(1000);
    expect(p.rounds).toHaveLength(1);
  });

  it("stops for good once its page is gone, and reads nothing for a page another one replaces", async () => {
    const p = page();
    await pass(5000);
    state.leaving = true;
    event("conv_1");
    await pass(1000);
    expect(p.rounds).toHaveLength(0);
    p.root.isConnected = false;
    state.leaving = false;
    event("conv_2");
    again();
    await pass(10 * 60_000);
    expect(p.rounds).toHaveLength(0);
    expect(state.listeners.size).toBe(0);
    expect(state.on.get("close")!.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never draws an answer older than what the page shows", async () => {
    const p = page({ takes: 28_000 });
    await pass(5000);
    p.now = "old";
    event("conv_1");
    // No answer in 15 s: given up, its requests too, and asked again after the pause; the first one comes later and is
    // not drawn.
    await pass(14_000);
    expect(p.whys[0]!.signal.aborted).toBe(false);
    await pass(2000);
    expect(p.whys[0]!.signal.aborted).toBe(true);
    expect(p.rounds).toHaveLength(1);
    await pass(10_000);
    expect(p.rounds).toHaveLength(2);
    p.takes = 50;
    await pass(4500);
    expect(p.drawn).toEqual([]);
    // What the page changed by itself meanwhile (its next page of the list) drops the round on its way too: it is read
    // again, with what is true by then, and the answer of the one dropped (still "old", 15 s later) is not drawn over it.
    p.kept.drop();
    expect(p.whys[1]!.signal.aborted).toBe(true);
    p.now = "new";
    await pass(1200);
    expect(p.drawn).toEqual(["new"]);
    await pass(30_000);
    expect(p.drawn).toEqual(["new"]);
  });

  it("keeps the newer of two answers that come in reversed order", async () => {
    const p = page({ takes: 10_000 });
    await pass(5000);
    p.now = "old";
    event("conv_1");
    await pass(700);
    expect(p.rounds).toHaveLength(1);
    // The page changes its list by itself: the round on its way is read again, and that answer comes first.
    p.now = "new";
    p.takes = 50;
    p.kept.drop();
    await pass(1500);
    expect(p.drawn).toEqual(["new"]);
    // The first one comes now, with what was true before.
    await pass(20_000);
    expect(p.drawn).toEqual(["new"]);
  });

  it("asks a server that refuses after waits that grow, whatever changes meanwhile, and then goes on as before", async () => {
    const p = page();
    await pass(5000);
    p.fails = true;
    // A change every second for four minutes.
    for (let i = 0; i < 240; i++) {
      event(`conv_${i % 3}`);
      await pass(1000);
    }
    const waits = p.rounds.slice(1).map((at, i) => (at - p.rounds[i]!) / 1000);
    for (const [i, wait] of waits.entries()) {
      const about = [8, 12][i] ?? 20;
      expect(wait).toBeGreaterThanOrEqual(about * 0.8);
      expect(wait).toBeLessThanOrEqual(about * 1.2 + 0.2);
    }
    expect(waits.length).toBeGreaterThanOrEqual(8);
    // Every change of the pause is in the round after it; once answered, a change is read at once again.
    p.fails = false;
    for (let i = 0; i < 25 && !p.drawn.length; i++) await pass(1000);
    expect(p.drawn).toHaveLength(1);
    expect([...p.whys.at(-1)!.ids].sort()).toEqual(["conv_0", "conv_1", "conv_2"]);
    await pass(1000);
    const before = p.rounds.length;
    event("conv_1");
    await pass(700);
    expect(p.rounds).toHaveLength(before + 1);
    p.fails = true;
    await pass(5000);
    event("conv_1");
    await pass(700);
    const failed = p.rounds.at(-1)!;
    await pass(12_000);
    expect(p.rounds.at(-1)! - failed).toBeLessThanOrEqual(9700);
  });

  it("asks sooner for a person who comes back to the page, though not at each look", async () => {
    const p = page();
    await pass(5000);
    p.fails = true;
    event("conv_1");
    for (let i = 0; i < 600 && p.rounds.length < 3; i++) await pass(100);
    // The third wait is 16 s at least.
    await pass(6000);
    expect(p.rounds).toHaveLength(3);
    p.fails = false;
    again();
    await pass(100);
    expect(p.drawn).toHaveLength(1);
    p.fails = true;
    event("conv_1");
    await pass(1100);
    const failed = p.rounds.length;
    for (let i = 0; i < 4; i++) {
      again();
      await pass(1000);
    }
    expect(p.rounds).toHaveLength(failed);
    await pass(1500);
    expect(p.rounds).toHaveLength(failed + 1);
  });

  it("draws the answer of a server that takes longer than it waits at first", async () => {
    const p = page({ takes: 25_000 });
    await pass(5000);
    p.now = "slow";
    event("conv_1");
    await pass(55_000);
    expect(p.rounds).toHaveLength(2);
    expect(p.drawn).toEqual(["slow"]);
    // It waits as long the next time.
    event("conv_1");
    await pass(27_000);
    expect(p.drawn).toEqual(["slow", "slow"]);
  });

  it("waits as long for the page when the number alone is answered meanwhile", async () => {
    const p = page({ takes: 25_000 });
    await pass(5000);
    event("conv_1");
    await pass(16_000);
    expect(p.rounds).toHaveLength(1);
    pause.answered(Date.now(), {});
    expect(pause.pausedUntil()).toBeGreaterThan(Date.now());
    expect(pause.answerWithin()).toBe(30_000);
    await pass(40_000);
    expect(p.drawn).toHaveLength(1);
    // The number's own refusal ends with its answer.
    pause.refused(Date.now());
    await pass(100);
    pause.answered(Date.now());
    expect(pause.pausedUntil()).toBe(0);
  });

  it("takes what was refused together, for the page and for the number, as one refusal", async () => {
    const at = Date.now();
    pause.refused(at, { page: true });
    const until = pause.pausedUntil();
    pause.refused(at);
    expect(pause.pausedUntil()).toBe(until);
    await pass(1000);
    pause.refused(Date.now());
    const wait = pause.pausedUntil() - Date.now();
    expect(wait).toBeGreaterThanOrEqual(12_000 * 0.8);
    expect(wait).toBeLessThanOrEqual(12_000 * 1.2);
  });

  it("asks once more, after a pause, for a page that had not everything when it was drawn", async () => {
    const p = page({ owed: true });
    await pass(6000);
    expect(p.rounds).toHaveLength(0);
    await pass(4000);
    expect(p.rounds).toHaveLength(1);
    expect(p.whys[0]!.request).toBe(true);
    await pass(30_000);
    expect(p.rounds).toHaveLength(1);
  });

  it("reads for a message alone only where one changes the page, and less often", async () => {
    const p = page();
    const q = page({ messages: (id: string) => id === "conv_1" });
    await pass(10_000);
    for (let i = 0; i < 20; i++) {
      event("conv_1", false);
      await pass(500);
    }
    expect(p.rounds).toHaveLength(0);
    expect(q.rounds.length).toBeGreaterThanOrEqual(2);
    expect(q.rounds.length).toBeLessThanOrEqual(3);
    expect(q.whys[0]!.request).toBe(false);
    await pass(10_000);
    const before = q.rounds.length;
    event("conv_other", false);
    await pass(6000);
    expect(q.rounds).toHaveLength(before);
    // A request that changes meanwhile does not wait for them.
    event("conv_2");
    await pass(1100);
    expect(p.rounds).toHaveLength(1);
    expect(q.whys.at(-1)!.request).toBe(true);
  });

  it("takes an event of an older server, which does not say, as a change of the request", async () => {
    const p = page();
    await pass(5000);
    for (const fn of state.listeners) fn({ conversationId: "conv_1" });
    await pass(700);
    expect(p.rounds).toHaveLength(1);
    expect(p.whys[0]!.request).toBe(true);
  });

  it("looks every 8 s for what the stream does not tell, as for a message, and besides that as always", async () => {
    let some = true;
    const p = page({ light: () => some });
    await pass(58_000);
    expect(p.rounds.length).toBeGreaterThanOrEqual(5);
    expect(p.rounds.length).toBeLessThanOrEqual(7);
    expect(p.whys.some((why) => why.request || why.all)).toBe(false);
    // The slow check does not wait for it to end.
    await pass(12_000);
    expect(p.whys.filter((why) => why.all)).toHaveLength(1);
    some = false;
    p.rounds.length = 0;
    await pass(50_000);
    expect(p.rounds).toHaveLength(0);
  });

  it("says that it reads the number waiting itself only when it can", async () => {
    page({ number: true });
    expect(event("conv_1")).toEqual([true]);
    expect(again()).toEqual([true]);
    state.dialog = true;
    expect(event("conv_1")).toEqual([false]);
    state.dialog = false;
    state.visibility = "hidden";
    expect(event("conv_1")).toEqual([false]);
    state.visibility = "visible";
    state.listeners.clear();
    page();
    expect(event("conv_1")).toEqual([false]);
  });

  it("has the number read without it once it cannot, or is gone", async () => {
    const p = page({ number: true });
    await pass(5000);
    const at = Date.now();
    expect(event("conv_1")).toEqual([true]);
    p.root.isConnected = false;
    await pass(1000);
    expect(state.counted).toEqual([at]);
    expect(p.rounds).toHaveLength(0);
    // A dialog opened in between.
    state.counted = [];
    const q = page({ number: true });
    await pass(3000);
    event("conv_1");
    state.dialog = true;
    await pass(5000);
    expect(state.counted).toHaveLength(1);
    // Read with the page, it is not asked again.
    state.counted = [];
    closeDialog();
    await pass(3000);
    event("conv_1");
    await pass(3000);
    expect(q.rounds.length).toBeGreaterThanOrEqual(2);
    // Behind a dialog it says from the first that it cannot: the number is asked for already.
    state.dialog = true;
    expect(event("conv_1")).toEqual([false]);
    await pass(5000);
    expect(state.counted).toEqual([]);
    q.root.isConnected = false;
    await pass(10_000);
    expect(state.counted).toEqual([]);
  });

  it("waits while the page is at something of its own", async () => {
    let busy = true;
    const p = page({ held: () => busy });
    await pass(3000);
    event("conv_1");
    await pass(5000);
    expect(p.rounds).toHaveLength(0);
    busy = false;
    await pass(600);
    expect(p.rounds).toHaveLength(1);
  });
});

describe("a hand at the rows", () => {
  const box = (over: boolean, focus = false) => ({ matches: (s: string) => s === ":hover" && over, contains: () => focus });

  it("is the pointer over them or the focus in them, however long, and not in a tab nobody sees", async () => {
    type("pointermove", { pointerType: "mouse" });
    expect(handAt(box(false))).toBe(false);
    expect(handAt(box(true))).toBe(true);
    expect(handAt(box(false, true))).toBe(true);
    await pass(10 * 60_000);
    expect(handAt(box(true))).toBe(true);
    state.visibility = "hidden";
    expect(handAt(box(true))).toBe(false);
  });

  it("is a finger only while it is there and a moment after, not what it leaves behind", async () => {
    type("pointerdown", { pointerType: "touch" });
    await pass(5000);
    expect(handAt(box(false))).toBe(true);
    type("pointerup", { pointerType: "touch" });
    await pass(300);
    expect(handAt(box(true, true))).toBe(true);
    await pass(400);
    expect(handAt(box(true, true))).toBe(false);
    // The keyboard, or the mouse, taken up again.
    type("keydown");
    expect(handAt(box(false, true))).toBe(true);
    type("pointerdown", { pointerType: "touch" });
    type("pointercancel", { pointerType: "touch" });
    await pass(1000);
    expect(handAt(box(true))).toBe(false);
    type("pointermove", { pointerType: "touch" });
    expect(handAt(box(true))).toBe(false);
    type("pointermove", { pointerType: "mouse" });
    expect(handAt(box(true))).toBe(true);
  });
});

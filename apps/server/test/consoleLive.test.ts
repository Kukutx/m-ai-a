/**
 * The console's pages that keep up by themselves (static/admin/lib/live.js, 1.0.57): when a page reads again and when it
 * does not. The inbox's stream (waiting.js) and the sign-in (ui.js) are stand-ins, and the clock is the test's own.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Change = { conversationId: string; request?: boolean } | null;
type Why = { at: number; all: boolean; request: boolean; ids: Set<string>; current: () => boolean };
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
};

vi.mock("../static/admin/lib/waiting.js", () => ({
  onInboxChange: (fn: () => boolean) => (state.listeners.add(fn), () => void state.listeners.delete(fn)),
  lastInboxChange: () => state.last,
  inboxLive: () => state.live,
}));
vi.mock("../static/admin/lib/ui.js", () => ({ signedInHere: () => state.signedIn }));

class Dialog {}
let keepCurrent: (root: unknown, read: (why: Why) => unknown, options?: Options) => { drop: () => void };

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.HTMLDialogElement = Dialog;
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
  ({ keepCurrent } = await import("../static/admin/lib/live.js"));
});

const T0 = Date.UTC(2026, 11, 23, 9);
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  Object.assign(state, { last: 0, live: true, signedIn: true, dialog: false, leaving: false, visibility: "visible" });
  state.listeners.clear();
  state.on.clear();
});
afterEach(() => vi.useRealTimers());

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const event = (conversationId: string, request = true) => {
  state.last = Date.now();
  return [...state.listeners].map((fn) => fn({ conversationId, request }));
};
/** Looked at again, or connected again (waiting.js). */
const again = () => [...state.listeners].map((fn) => fn(null, true));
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
    await pass(400);
    expect(p.rounds).toHaveLength(1);
    expect(p.rounds[0]! - 10_000).toBeLessThanOrEqual(300);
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

  it("hidden, reads at most every 10 s; looked at again, at once, unless it was read in the last 2 s", async () => {
    const p = page();
    state.visibility = "hidden";
    await pass(60_000);
    for (let i = 0; i < 30; i++) {
      event("conv_1");
      await pass(1000);
    }
    expect(p.rounds.length).toBeGreaterThanOrEqual(3);
    expect(p.rounds.length).toBeLessThanOrEqual(4);
    await pass(20_000);
    const before = p.rounds.length;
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
    // A change heard while it was hidden and not read yet: read now, not at the end of the 10 s.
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
    p.takes = 500;
    await pass(5000);
    event("conv_2");
    await pass(400);
    expect(p.rounds).toHaveLength(2);
    state.dialog = true;
    await pass(3000);
    expect(p.drawn).toHaveLength(1);
    closeDialog();
    await pass(1000);
    expect(p.rounds).toHaveLength(3);
    expect(p.drawn).toHaveLength(2);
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
    const p = page({ takes: 20_000 });
    await pass(5000);
    p.now = "old";
    event("conv_1");
    // No answer in 15 s: given up and asked again; the first one comes later and is not drawn.
    await pass(16_000);
    expect(p.rounds).toHaveLength(2);
    p.takes = 50;
    await pass(4500);
    expect(p.drawn).toEqual([]);
    // What the page changed by itself meanwhile (its next page of the list) drops the round on its way too.
    p.kept.drop();
    p.now = "new";
    await pass(1200);
    expect(p.drawn).toEqual(["old"]);
    await pass(30_000);
    expect(p.drawn.length).toBeLessThanOrEqual(2);
  });

  it("asks again some seconds after an answer that failed, or at the next change", async () => {
    const p = page();
    await pass(5000);
    p.fails = true;
    event("conv_1");
    await pass(1000);
    expect(p.rounds).toHaveLength(1);
    p.fails = false;
    await pass(6000);
    expect(p.rounds).toHaveLength(1);
    await pass(2500);
    expect(p.rounds).toHaveLength(2);
    expect([...p.whys[1]!.ids]).toEqual(["conv_1"]);
    expect(p.drawn).toHaveLength(1);
    p.fails = true;
    event("conv_2");
    await pass(1500);
    p.fails = false;
    event("conv_3");
    await pass(1200);
    expect([...p.whys.at(-1)!.ids].sort()).toEqual(["conv_2", "conv_3"]);
    expect(p.drawn).toHaveLength(2);
  });

  it("reads for a message alone only where one changes the page, and less often", async () => {
    const p = page();
    const q = page({ messages: true });
    await pass(10_000);
    for (let i = 0; i < 20; i++) {
      event("conv_1", false);
      await pass(500);
    }
    expect(p.rounds).toHaveLength(0);
    expect(q.rounds.length).toBeGreaterThanOrEqual(2);
    expect(q.rounds.length).toBeLessThanOrEqual(3);
    expect(q.whys[0]!.request).toBe(false);
    // A request that changes meanwhile does not wait for them.
    event("conv_2");
    await pass(1000);
    expect(p.rounds).toHaveLength(1);
    expect(q.whys.at(-1)!.request).toBe(true);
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

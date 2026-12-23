/**
 * The console's number of requests waiting (static/admin/lib/waiting.js) and the change it tells the page on screen
 * (1.0.57), in one tab and in two of the same person: the stream (follow.js), the server and the browser are stand-ins, and
 * the clock is the test's own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Stream = { onOpen: (x: { resumed: boolean }) => void; onEvent: (e: unknown) => void; onDown: () => void; live: boolean; stopped: boolean };
type Tab = {
  watchWaiting: () => void;
  stopWaiting: () => void;
  checkWaitingNow: () => unknown;
  onInboxChange: (fn: (e: unknown, again?: boolean) => boolean) => () => void;
  inboxLive: () => boolean;
  showWith: (reading: Promise<unknown>, ms: number) => void;
  countSince: (since: number, lent?: { at: number; items: Promise<unknown[] | null> } | null) => Promise<void>;
};

const world = {
  /** The requests waiting, as the server has them, how long it takes to say so and how often it was asked. */
  waiting: [] as string[],
  takes: 50,
  asked: 0,
  signedIn: true,
  identity: new AbortController(),
  streams: [] as Stream[],
  /** The number each tab shows (its title), by tab. */
  shown: [] as string[],
  tab: 0,
};
/** A tab's own page: whether it is in view, and what its browser tells it. */
type Page = { visibility: string; on: Map<string, Set<(e: unknown) => void>> };
let pages: Page[] = [];

vi.mock("../static/admin/lib/auth.js", () => ({ me: { id: "user_1", tenantId: "org_1", type: "user" }, allowed: () => true }));
vi.mock("../static/admin/lib/alerts.js", () => ({ alertsOn: () => false, answers: () => true, onScreen: async () => false, openAlert() {}, requestHash: () => "", showAlert: async () => {}, whose: () => "mine" }));
vi.mock("../static/admin/lib/saving.js", () => ({ toast() {} }));
vi.mock("../static/admin/lib/i18n.js", () => ({ tx: (t: string) => t, plural: (_n: number, one: string) => one }));
vi.mock("../static/admin/lib/session.js", () => ({ identitySignal: () => world.identity.signal, onIdentityChange() {} }));
vi.mock("../static/admin/lib/ui.js", () => ({
  announce() {},
  h: () => null,
  srOnly: () => null,
  fmtNumber: String,
  signedInHere: () => world.signedIn,
  api: async () => {
    world.asked++;
    // As the server has them when it is asked, not when the answer comes.
    const items = world.waiting.map((id) => ({ id }));
    await new Promise((r) => setTimeout(r, world.takes));
    return { items, nextCursor: null };
  },
}));
vi.mock("../static/admin/lib/follow.js", () => ({
  followEvents: (_path: string, on: Omit<Stream, "live" | "stopped">) => {
    const s = { ...on, live: true, stopped: false };
    world.streams.push(s);
    return { live: () => s.live, stop: () => void (s.stopped = true) };
  },
}));

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 9) });
  Object.assign(world, { waiting: [], takes: 50, asked: 0, signedIn: true, identity: new AbortController(), streams: [], shown: [], tab: 0 });
  pages = [];
  const g = globalThis as Record<string, unknown>;
  const kept = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const said = kept.get(k) !== v;
      kept.set(k, v);
      // The browser tells the other tabs only.
      const from = world.tab;
      if (said) queueMicrotask(() => pages.forEach((p, i) => i !== from && p.on.get("storage")?.forEach((fn) => fn({ key: k }))));
    },
  };
  g.location = { hash: "#/overview" };
  // Tabs that talk to each other, and take turns (Web Locks).
  const channels: { name: string; tab: number; on: Set<(m: { data: unknown }) => void> }[] = [];
  g.BroadcastChannel = class {
    own: (typeof channels)[number];
    constructor(name: string) {
      channels.push((this.own = { name, tab: world.tab, on: new Set() }));
    }
    addEventListener(_type: string, fn: (m: { data: unknown }) => void) {
      this.own.on.add(fn);
    }
    removeEventListener(_type: string, fn: (m: { data: unknown }) => void) {
      this.own.on.delete(fn);
    }
    postMessage(data: unknown) {
      for (const c of channels) if (c !== this.own && c.name === this.own.name) queueMicrotask(() => c.on.forEach((fn) => fn({ data })));
    }
    close() {
      this.own.on.clear();
    }
  };
  const turns = new Map<string, Promise<unknown>>();
  const locks = {
    request: (name: string, options: { signal?: AbortSignal }, run: () => unknown) => {
      const before = turns.get(name) ?? Promise.resolve();
      const mine = before.then(() => (options.signal?.aborted ? Promise.reject(new Error("aborted")) : run()));
      turns.set(name, mine.catch(() => {}));
      return mine;
    },
  };
  Object.defineProperty(globalThis, "navigator", { value: { locks, languages: ["en"], language: "en" }, configurable: true });
});
afterEach(() => vi.useRealTimers());

/** Opens a tab: its own copy of the module, on its own page. */
async function open({ hidden = false } = {}) {
  const page: Page = { visibility: hidden ? "hidden" : "visible", on: new Map() };
  const n = pages.push(page) - 1;
  world.tab = n;
  const listen = (type: string, fn: (e: unknown) => void) => void (page.on.get(type) ?? page.on.set(type, new Set()).get(type)!).add(fn);
  const g = globalThis as Record<string, unknown>;
  g.document = {
    get visibilityState() {
      return page.visibility;
    },
    hasFocus: () => false,
    querySelector: () => null,
    addEventListener: listen,
  };
  g.window = { addEventListener: listen, BroadcastChannel: g.BroadcastChannel };
  vi.resetModules();
  vi.doMock("../static/admin/lib/brand.js", () => ({ titleCount: (text: string) => void (world.shown[n] = text) }));
  // @ts-expect-error plain browser module without types
  const tab = (await import("../static/admin/lib/waiting.js")) as Tab;
  tab.watchWaiting();
  await pass(10);
  return { ...tab, page, tell: (type: string) => page.on.get(type)?.forEach((fn) => fn({})) };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let seq = 0;
const change = (conversationId = "conv_1", more: Record<string, unknown> = { request: true }) => world.streams[0]!.onEvent({ id: `ev_${++seq}`, conversationId, kind: "update", ...more });

describe("the number of requests waiting", () => {
  it("follows a change at once, and one that comes while it is being read too", async () => {
    await open();
    await pass(5000);
    world.takes = 2000;
    world.waiting = ["conv_1"];
    change();
    await pass(1000);
    // Asked already, before this one.
    world.waiting = ["conv_1", "conv_2"];
    change("conv_2");
    await pass(1500);
    expect(world.shown[0]).toBe("1");
    await pass(2500);
    expect(world.shown[0]).toBe("2");
  });

  it("keeps the newer of two answers that come in reversed order, also from another tab", async () => {
    // Two tabs that cannot take turns: the first asks and waits long, the second asks later and hears first.
    Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
    const [first, second] = [await open(), await open()];
    await pass(5000);
    world.takes = 5000;
    world.waiting = ["conv_1"];
    void first.countSince(Date.now());
    await pass(1000);
    world.takes = 50;
    world.waiting = ["conv_1", "conv_2"];
    void second.countSince(Date.now());
    await pass(500);
    expect(world.shown).toEqual(["2", "2"]);
    await pass(8000);
    expect(world.shown).toEqual(["2", "2"]);
  });

  it("is not held back by changes that keep coming", async () => {
    await open();
    await pass(5000);
    world.asked = 0;
    for (let i = 1; i <= 30; i++) {
      world.waiting = [...world.waiting, `conv_${i}`];
      change(`conv_${i}`);
      await pass(200);
      if (i === 10) expect(Number(world.shown[0])).toBeGreaterThanOrEqual(5);
    }
    await pass(1000);
    expect(world.shown[0]).toBe("30");
    // A read for a few of them, not one for each.
    expect(world.asked).toBeLessThanOrEqual(15);
  });

  it("asks nothing for a message alone, and asks for an event of an older server, which does not say", async () => {
    await open();
    await pass(5000);
    world.asked = 0;
    change("conv_1", { request: false });
    await pass(3000);
    expect(world.asked).toBe(0);
    change("conv_1", {});
    await pass(1000);
    expect(world.asked).toBe(1);
  });

  it("asks nothing once this tab is signed out under the page", async () => {
    const tab = await open();
    await pass(5000);
    world.asked = 0;
    world.signedIn = false;
    change();
    tab.tell("focus");
    tab.tell("online");
    await pass(5 * 60_000);
    expect(world.asked).toBe(0);
  });

  it("is asked for by the page that shows it with its own numbers, and changes with them, not before", async () => {
    const tab = await open();
    const heard: unknown[] = [];
    tab.onInboxChange((e) => (heard.push(e), true));
    await pass(5000);
    world.asked = 0;
    world.waiting = ["conv_1"];
    change();
    await pass(3000);
    expect(heard).toHaveLength(1);
    expect(world.asked).toBe(0);
    // Its round: the list it reads anyway is lent, so nothing more is asked; shown when the round ends.
    let drawn = () => {};
    tab.showWith(new Promise<void>((done) => (drawn = done)), 1500);
    await tab.countSince(Date.now(), { at: Date.now(), items: Promise.resolve([{ id: "conv_1" }]) });
    expect(world.asked).toBe(0);
    expect(world.shown[0]).toBe("");
    drawn();
    await pass(1);
    expect(world.shown[0]).toBe("1");
  });
});

describe("two tabs of one person", () => {
  it("follow one stream; both know a change at once, and ask for the number once between them", async () => {
    const first = await open();
    const second = await open();
    expect(world.streams).toHaveLength(1);
    const heard: string[] = [];
    first.onInboxChange((e) => (heard.push(`first ${(e as { conversationId: string }).conversationId}`), false));
    second.onInboxChange((e) => (heard.push(`second ${(e as { conversationId: string }).conversationId}`), false));
    await pass(5000);
    world.asked = 0;
    world.waiting = ["conv_1"];
    change();
    await pass(1);
    expect(heard).toEqual(["first conv_1", "second conv_1"]);
    await pass(3000);
    expect(world.shown).toEqual(["1", "1"]);
    expect(world.asked).toBe(1);
  });

  it("whose pages both read it at the same moment ask for it once", async () => {
    const tabs = [await open(), await open()];
    await pass(5000);
    world.asked = 0;
    world.waiting = ["conv_1"];
    const since = Date.now();
    void Promise.all(tabs.map((t) => t.countSince(since)));
    await pass(200);
    expect(world.asked).toBe(1);
    expect(world.shown).toEqual(["1", "1"]);
  });

  it("the number is right in the one in view also while the one that follows the stream is not", async () => {
    const first = await open({ hidden: true });
    await open();
    await pass(5000);
    expect(first.page.visibility).toBe("hidden");
    world.waiting = ["conv_1"];
    change();
    await pass(2500);
    expect(world.shown[1]).toBe("1");
  });

  it("the other one knows whether the stream goes on: told when it drops, and not heard of for 75 s", async () => {
    await open();
    const second = await open();
    world.streams[0]!.onOpen({ resumed: true });
    await pass(10);
    expect(second.inboxLive()).toBe(true);
    world.streams[0]!.onDown();
    await pass(10);
    expect(second.inboxLive()).toBe(false);
    world.streams[0]!.onOpen({ resumed: true });
    await pass(60_000);
    expect(second.inboxLive()).toBe(true);
    await pass(20_000);
    expect(second.inboxLive()).toBe(false);
  });

  it("opened again after more than the server goes on from, both read everything again; gone on, neither", async () => {
    const heard: string[] = [];
    (await open()).onInboxChange((e) => (heard.push(`first ${e}`), true));
    (await open()).onInboxChange((e) => (heard.push(`second ${e}`), true));
    await pass(5000);
    world.streams[0]!.onOpen({ resumed: true });
    await pass(10);
    expect(heard).toEqual([]);
    world.streams[0]!.onOpen({ resumed: false });
    await pass(10);
    expect(heard).toEqual(["first null", "second null"]);
  });
});

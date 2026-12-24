/**
 * The console's number of requests waiting (static/admin/lib/waiting.js) and the change it tells the page on screen
 * (1.0.58), in one tab and in two of the same person: the stream (follow.js), the server and the browser are stand-ins, and
 * the clock is the test's own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Stream = { onOpen: (x: { resumed: boolean }) => void; onEvent: (e: unknown) => void; onDown: () => void; onRefused: (status: number, credential: string) => void; live: boolean; stopped: boolean; tab: number };
type Lent = { at: number; items: Promise<unknown[] | null>; signal: AbortSignal };
type Tab = {
  watchWaiting: () => void;
  stopWaiting: () => void;
  checkWaitingNow: () => unknown;
  onInboxChange: (fn: (e: unknown, again?: boolean) => boolean) => () => void;
  inboxLive: () => boolean;
  showWith: (reading: Promise<unknown>, ms: number) => void;
  countSince: (since: number, lent?: Lent | null, byPage?: boolean) => Promise<void>;
};

const world = {
  /** The requests waiting, as the server has them, how long it takes to say so and how often it was asked. */
  waiting: [] as string[],
  takes: 50,
  asked: 0,
  /** The server refuses; and what gives each request up. */
  refuses: false,
  signals: [] as AbortSignal[],
  signedIn: true,
  /** Signs in again, for those that wait for it (follow.js signedInAgain). */
  signIn: () => {},
  identity: new AbortController(),
  /** What each tab does when someone else signs in. */
  changed: [] as (() => void)[],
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
vi.mock("../static/admin/lib/session.js", () => ({ identitySignal: () => world.identity.signal, onIdentityChange: (fn: () => void) => void world.changed.push(fn) }));
vi.mock("../static/admin/lib/ui.js", () => ({
  announce() {},
  h: () => null,
  srOnly: () => null,
  fmtNumber: String,
  signedInHere: () => world.signedIn,
  api: async (_method: string, _path: string, _body: unknown, { background }: { background: { signal: AbortSignal } }) => {
    world.asked++;
    world.signals.push(background.signal);
    // As the server has them when it is asked, not when the answer comes.
    const items = world.waiting.map((id) => ({ id }));
    const refused = world.refuses;
    await new Promise((r) => setTimeout(r, world.takes));
    if (refused) throw new Error("508");
    return { items, nextCursor: null };
  },
}));
vi.mock("../static/admin/lib/follow.js", () => ({
  signedInAgain: (_credential: string, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      world.signIn = resolve;
      signal.addEventListener("abort", () => resolve());
    }),
  followEvents: (_path: string, on: Omit<Stream, "live" | "stopped" | "tab">) => {
    const s = { ...on, live: true, stopped: false, tab: world.tab };
    world.streams.push(s);
    return { live: () => s.live, stop: () => void (s.stopped = true) };
  },
}));

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 9) });
  Object.assign(world, { waiting: [], takes: 50, asked: 0, refuses: false, signals: [], signedIn: true, signIn: () => {}, identity: new AbortController(), changed: [], streams: [], shown: [], tab: 0 });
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
  // @ts-expect-error plain browser module without types
  const pause = (await import("../static/admin/lib/pause.js")) as { pausedUntil: () => number };
  return { ...tab, page, pause, tell: (type: string) => page.on.get(type)?.forEach((fn) => fn({ type })) };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const signedInAs = async () => (await import("../static/admin/lib/auth.js" as string)).me as { id: string };
/** Another tab of this person asks for the number, until the answer is called. */
const asksElsewhere = (id: string) => {
  let free = () => {};
  const { locks } = navigator as unknown as { locks: { request: (name: string, o: object, run: () => unknown) => unknown } };
  void locks.request(`m-ai-a-admin-waiting:org_1:${id}:asking`, {}, () => new Promise<void>((r) => (free = r)));
  return () => free();
};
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
    await pass(1700);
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
    // Closer together than the least it ever waits.
    for (let i = 1; i <= 100; i++) {
      world.waiting = [...world.waiting, `conv_${i}`];
      change(`conv_${i}`);
      await pass(60);
      if (i === 33) expect(Number(world.shown[0])).toBeGreaterThanOrEqual(10);
    }
    await pass(1200);
    expect(world.shown[0]).toBe("100");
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
    await tab.countSince(Date.now(), { at: Date.now(), items: Promise.resolve([{ id: "conv_1" }]), signal: new AbortController().signal }, true);
    expect(world.asked).toBe(0);
    expect(world.shown[0]).toBe("");
    drawn();
    await pass(1);
    expect(world.shown[0]).toBe("1");
  });
});

describe("a server that refuses, or takes its time", () => {
  it("is asked after waits that grow, whatever changes; then the number is right, and changes count at once again", async () => {
    const tab = await open();
    await pass(5000);
    world.asked = 0;
    world.refuses = true;
    // A change every 3 s for two minutes.
    for (let i = 1; i <= 40; i++) {
      world.waiting = [...world.waiting, `conv_${i}`];
      change(`conv_${i}`);
      await pass(3000);
    }
    expect(world.asked).toBeGreaterThanOrEqual(5);
    expect(world.asked).toBeLessThanOrEqual(9);
    expect(world.shown[0]).toBe("");
    // No more changes: asked again all the same, not at the next routine check.
    world.refuses = false;
    await pass(27_000);
    expect(world.shown[0]).toBe("40");
    expect(tab.pause.pausedUntil()).toBe(0);
    world.waiting = [];
    change();
    await pass(1000);
    expect(world.shown[0]).toBe("");
  });

  it("is asked sooner when the person comes back to the page or acts", async () => {
    const tab = await open();
    await pass(5000);
    /** Refused three times, the last one 6 s ago: the next one is 16 s after it at least. */
    const refusedThrice = async () => {
      world.refuses = true;
      world.asked = 0;
      change();
      for (let i = 0; i < 600 && world.asked < 3; i++) await pass(100);
      await pass(6000);
      expect(world.asked).toBe(3);
      world.asked = 0;
    };
    world.waiting = ["conv_1"];
    await refusedThrice();
    world.refuses = false;
    tab.tell("focus");
    await pass(100);
    expect(world.asked).toBe(1);
    expect(world.shown[0]).toBe("1");
    await refusedThrice();
    void tab.checkWaitingNow();
    await pass(100);
    expect(world.asked).toBe(1);
    // Refused a moment ago: a look does not ask again; a connection that is back does.
    world.waiting = [];
    world.refuses = false;
    tab.tell("focus");
    await pass(100);
    expect(world.asked).toBe(1);
    tab.tell("online");
    await pass(100);
    expect(world.asked).toBe(2);
    expect(world.shown[0]).toBe("");
  });

  it("is waited for longer the second time; the first request is given up", async () => {
    await open();
    await pass(5000);
    world.takes = 20_000;
    world.signals = [];
    world.waiting = ["conv_1"];
    change();
    await pass(15_000);
    expect(world.signals.map((s) => s.aborted)).toEqual([false]);
    await pass(1000);
    expect(world.signals.map((s) => s.aborted)).toEqual([true]);
    await pass(33_000);
    expect(world.signals).toHaveLength(2);
    expect(world.shown[0]).toBe("1");
  });

  it("a page's own round is asked with it, and has the number asked again when it had none", async () => {
    const tab = await open();
    tab.onInboxChange(() => true);
    await pass(5000);
    world.refuses = true;
    world.asked = 0;
    world.waiting = ["conv_1"];
    void tab.countSince(Date.now(), null, true);
    await pass(100);
    // The page knows when to ask (lib/live.js): not held back here.
    void tab.countSince(Date.now(), null, true);
    await pass(100);
    expect(world.asked).toBe(2);
    // Then it is gone: asked again without it.
    world.refuses = false;
    await pass(22_000);
    expect(world.asked).toBe(3);
    expect(world.shown[0]).toBe("1");
  });

  it("a check of whoever was signed in before does not hold back the number of the next one", async () => {
    const tab = await open();
    await pass(5000);
    world.takes = 3000;
    change();
    await pass(1000);
    expect(world.signals.at(-1)!.aborted).toBe(false);
    // Someone else signs in, as session.js says it.
    // @ts-expect-error plain browser module without types
    ((await import("../static/admin/lib/auth.js")) as { me: { id: string } }).me.id = "user_2";
    world.identity.abort();
    world.identity = new AbortController();
    world.changed.forEach((fn) => fn());
    world.waiting = ["conv_1", "conv_2"];
    world.takes = 50;
    world.asked = 0;
    tab.watchWaiting();
    await pass(100);
    expect(world.signals.at(-2)!.aborted).toBe(true);
    expect(tab.pause.pausedUntil()).toBe(0);
    expect(world.asked).toBe(1);
    expect(world.shown[0]).toBe("2");
    // The routine checks go on.
    world.asked = 0;
    await pass(4 * 60_000);
    expect(world.asked).toBeGreaterThanOrEqual(3);
  });

  it("what was read for whoever was signed in before is neither shown to the next one nor kept for them", async () => {
    // Read already, and waiting for its turn (another tab asks) or for the check before it; or read at that very moment.
    for (const waits of ["turn", "check", "nothing"]) {
      world.waiting = [];
      const tab = await open();
      const n = world.tab;
      await pass(5000);
      const me = await signedInAs();
      let free = () => {};
      if (waits === "turn") free = asksElsewhere(me.id);
      else if (waits === "check") {
        world.takes = 3000;
        void tab.countSince(Date.now());
      }
      await pass(1);
      const items = new Promise<unknown[]>((r) => setTimeout(r, waits === "nothing" ? 1000 : 0, [{ id: "A1" }, { id: "A2" }, { id: "A3" }]));
      void tab.countSince(Date.now(), { at: Date.now(), items, signal: new AbortController().signal }, true);
      const next = () => {
        me.id = `next_${waits}`;
        world.identity.abort();
        world.identity = new AbortController();
        world.changed.forEach((fn) => fn());
      };
      await pass(1);
      if (waits === "nothing") void items.then(next);
      await pass(1000);
      if (waits !== "nothing") next();
      world.takes = 300;
      await pass(1);
      tab.watchWaiting();
      await pass(100);
      free();
      const said: string[] = [];
      for (let i = 0; i < 60; i++) {
        await pass(100);
        said.push(world.shown[n]!, localStorage.getItem(`m-ai-a-admin-waiting:org_1:next_${waits}`) ?? "");
      }
      expect(said.filter((x) => x === "3" || x.includes("A1")), waits).toEqual([]);
      expect(said.at(-1), waits).toContain('"ids":[]');
    }
  });

  it("asks nothing in the place of whoever was signed in before, once its turn has come", async () => {
    const tab = await open();
    await pass(5000);
    const free = asksElsewhere((await signedInAs()).id);
    void tab.countSince(Date.now());
    await pass(1000);
    world.asked = 0;
    world.identity.abort();
    world.identity = new AbortController();
    free();
    // Nor later: whoever is signed in now has checks of their own.
    await pass(3 * 60_000);
    expect(world.asked).toBe(0);
  });

  it("a round the page dropped is not taken for a refusal", async () => {
    const tab = await open();
    await pass(5000);
    world.asked = 0;
    world.waiting = ["conv_1"];
    const over = new AbortController();
    const items = new Promise<null>((_, reject) => over.signal.addEventListener("abort", () => reject(new Error("dropped"))));
    void tab.countSince(Date.now(), { at: Date.now(), items, signal: over.signal }, true);
    await pass(500);
    over.abort();
    await pass(1);
    expect(tab.pause.pausedUntil()).toBe(0);
    await pass(2500);
    expect(world.asked).toBe(1);
    expect(world.shown[0]).toBe("1");
  });
});

describe("a tab nobody looks at", () => {
  it("shows the number in its title at once, as the one that follows the stream for the others", async () => {
    await open({ hidden: true });
    await pass(5000);
    world.asked = 0;
    world.waiting = ["conv_1"];
    change();
    await pass(700);
    expect(world.asked).toBe(1);
    expect(world.shown[0]).toBe("1");
  });
});

describe("two tabs of one person", () => {
  it("another one follows the stream when the sign-in of the one that did has ended, until it signs in again", async () => {
    const first = await open();
    const second = await open();
    const heard: string[] = [];
    second.onInboxChange((e) => (heard.push((e as { conversationId: string } | null)?.conversationId ?? "all"), false));
    await pass(5000);
    expect(world.streams).toHaveLength(1);
    world.streams[0]!.onDown();
    world.streams[0]!.onRefused(401, "old");
    await pass(10);
    expect(world.streams).toHaveLength(2);
    world.streams[1]!.onOpen({ resumed: false });
    world.streams[1]!.onEvent({ id: "ev_a", conversationId: "conv_a", kind: "update", request: true });
    await pass(10);
    expect(heard).toEqual(["all", "conv_a"]);
    expect(second.inboxLive()).toBe(true);
    // Signed in again, it hears of the changes from the other, and takes its turn after it.
    world.signIn();
    await pass(10);
    expect(world.streams).toHaveLength(2);
    world.streams[1]!.onOpen({ resumed: true });
    await pass(10);
    expect(first.inboxLive()).toBe(true);
    second.stopWaiting();
    await pass(10);
    expect(world.streams).toHaveLength(3);
  });

  it("one that may not follow the stream does not keep it from the other, and does not ask again", async () => {
    const first = await open();
    await open();
    await pass(5000);
    world.streams[0]!.onRefused(403, "old");
    await pass(10);
    expect(world.streams).toHaveLength(2);
    expect(first.inboxLive()).toBe(false);
    world.streams[1]!.onRefused(404, "old");
    await pass(5 * 60_000);
    world.signIn();
    await pass(10);
    expect(world.streams).toHaveLength(2);
  });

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

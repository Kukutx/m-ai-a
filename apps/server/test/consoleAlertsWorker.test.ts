/**
 * A click on a notification (static/admin/alerts/sw.js, 1.0.56): the open console tab of the person the alert is for
 * comes to the front, on the request; only without one a new tab opens. And a push: left only to its person's own tab
 * in front, which is handed the alert to say, and without a second sound while the same alert is on screen. The worker runs on a small stand-in for the
 * browser's (a real one brings a tab forward only for a click by hand); e2e/operator-alerts.spec.js asks real tabs whose
 * they are.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

const WORKER = readFileSync(join(import.meta.dirname, "..", "static", "admin", "alerts", "sw.js"), "utf8");
const ORIGIN = "https://console.example.com";

interface Tab {
  name: string;
  /** What the page answers when asked whose it is; undefined: nothing (asleep, or opened before 1.0.56). */
  says?: "mine" | "out" | "other";
  url?: string;
  focused?: boolean;
  visibilityState?: "visible" | "hidden";
  /** The browser refuses to bring it forward. */
  stuck?: boolean;
}

/** What the browser did, in order. */
let did: string[] = [];
let asked: unknown[] = [];
beforeEach(() => {
  did = [];
  asked = [];
});

/** Clicks on a notification with these tabs open, in the browser's order; resolves once the worker is done. */
async function click(tabs: Tab[], data: Record<string, unknown> = { conversationId: "cnv_1", view: "mine", kind: "message", who: "ten_1:usr_anna" }, { mayOpen = true } = {}) {
  const handlers = new Map<string, (e: unknown) => void>();
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => handlers.set(type, fn),
    skipWaiting: () => {},
    clients: {
      matchAll: async () =>
        tabs.map((t) => ({
          url: t.url ?? `${ORIGIN}/admin/#/overview`,
          focused: t.focused ?? false,
          visibilityState: t.visibilityState ?? "hidden",
          focus: async () => {
            if (t.stuck) throw new Error("not allowed");
            did.push(`front ${t.name}`);
          },
          postMessage: (m: { type: string; hash?: string; who?: unknown }, ports?: MessagePort[]) => {
            if (m.type === "m-ai-a-open") return void did.push(`${t.name} goes to ${m.hash}`);
            asked.push(m.who);
            if (t.says) ports![0]!.postMessage({ tab: t.says });
          },
        })),
      openWindow: async (url: string) => {
        if (!mayOpen) throw new Error("not allowed");
        did.push(`new ${url.slice(ORIGIN.length)}`);
      },
    },
  };
  runInContext(WORKER, createContext({ self, URL, MessageChannel, setTimeout, clearTimeout, encodeURIComponent }));
  let done: Promise<unknown> = Promise.resolve();
  let closed = false;
  handlers.get("notificationclick")!({ notification: { data, close: () => (closed = true) }, waitUntil: (p: Promise<unknown>) => (done = p) });
  await done;
  expect(closed).toBe(true);
}

const REQUEST = "#/inbox?tab=mine&c=cnv_1";

describe("a click on a notification", () => {
  it("brings the open console tab to the front, on the request, and opens no other", async () => {
    await click([{ name: "a", says: "mine" }]);
    expect(did).toEqual(["front a", `a goes to ${REQUEST}`]);
    expect(asked).toEqual(["ten_1:usr_anna"]);
  });

  it("with several open, the one in front, then one in view in its window, then the last looked at", async () => {
    await click([{ name: "a", says: "mine" }, { name: "b", says: "mine", visibilityState: "visible" }, { name: "c", says: "mine", visibilityState: "visible", focused: true }]);
    expect(did[0]).toBe("front c");
    did = [];
    await click([{ name: "a", says: "mine" }, { name: "b", says: "mine", visibilityState: "visible" }, { name: "c", says: "mine" }]);
    expect(did[0]).toBe("front b");
    did = [];
    await click([{ name: "a", says: "mine" }, { name: "b", says: "mine" }]);
    expect(did[0]).toBe("front a");
  });

  it("passes over a tab where someone else is signed in, even in front: a request goes only to its person's", async () => {
    await click([{ name: "other", says: "other", focused: true, visibilityState: "visible" }, { name: "anna", says: "mine" }]);
    expect(did).toEqual(["front anna", `anna goes to ${REQUEST}`]);
    did = [];
    await click([{ name: "other", says: "other", focused: true }]);
    expect(did).toEqual([`new /admin/${REQUEST}`]);
  });

  it("uses a tab that does not say whose it is before one signed out, and either before a new one", async () => {
    await click([{ name: "out", says: "out", focused: true }, { name: "asleep" }]);
    expect(did).toEqual(["front asleep", `asleep goes to ${REQUEST}`]);
    did = [];
    await click([{ name: "other", says: "other" }, { name: "out", says: "out" }]);
    expect(did).toEqual(["front out", `out goes to ${REQUEST}`]);
  });

  it("opens a new tab with none open, with only other pages of the site open, and when the browser will not bring one forward", async () => {
    await click([]);
    expect(did).toEqual([`new /admin/${REQUEST}`]);
    did = [];
    await click([{ name: "site", url: `${ORIGIN}/demo`, says: "mine", focused: true }]);
    expect(did).toEqual([`new /admin/${REQUEST}`]);
    did = [];
    await click([{ name: "a", says: "mine", stuck: true }]);
    expect(did).toEqual([`new /admin/${REQUEST}`]);
    did = [];
    // Neither allowed: the open tab still goes to the request, for when the person looks at it.
    await click([{ name: "a", says: "mine", stuck: true }], undefined, { mayOpen: false });
    expect(did).toEqual([`a goes to ${REQUEST}`]);
  });

  it("asks for whoever this browser's subscription carries when a push showed it, and a test opens the Inbox", async () => {
    await click([{ name: "a", says: "mine" }], { conversationId: "cnv/2&x", view: "waiting", kind: "request" });
    expect(asked).toEqual([null]);
    expect(did[1]).toBe("a goes to #/inbox?tab=waiting&c=cnv%2F2%26x");
    did = [];
    await click([], { conversationId: "", view: "waiting", kind: "test" });
    expect(did).toEqual(["new /admin/#/inbox"]);
  });
});

// ------------------------------------------------------------------ what a push shows
interface Shown {
  title: string;
  tag: string;
  silent: boolean;
  renotify?: boolean;
  data?: { kind?: string; view?: string; at?: number; event?: string; who?: string };
}
/** What the worker handed to a tab to say. */
let handed: { tab: string; alert: unknown }[] = [];
beforeEach(() => {
  handed = [];
});
const ANNA = "ten_1:usr_anna";
const BEA = "ten_1:usr_bea";

/** Anna's computer: her pushes, the notifications on screen and the console's open tabs. */
function computer({ chromium = true } = {}) {
  let now = Date.parse("2026-12-22T09:00:00Z");
  const onScreen: Shown[] = [];
  const shown: Shown[] = [];
  const tabs: Tab[] = [];
  const handlers = new Map<string, (e: unknown) => void>();
  class Clock extends Date {
    static override now = () => now;
  }
  const self = {
    location: { origin: ORIGIN },
    navigator: chromium ? { userAgentData: {} } : {},
    addEventListener: (type: string, fn: (e: unknown) => void) => handlers.set(type, fn),
    skipWaiting: () => {},
    clients: {
      matchAll: async () =>
        tabs.map((t) => ({
          url: `${ORIGIN}/admin/#/overview`,
          focused: t.focused ?? false,
          visibilityState: t.visibilityState ?? "hidden",
          postMessage: (m: { type: string; who?: unknown; alert?: unknown }, ports: MessagePort[]) => {
            if (m.type === "m-ai-a-say") return void handed.push({ tab: t.name, alert: m.alert });
            asked.push(m.who);
            if (t.says) ports[0]!.postMessage({ tab: t.says });
          },
        })),
    },
    registration: {
      getNotifications: async ({ tag }: { tag: string }) => onScreen.filter((n) => n.tag === tag).map((n) => ({ ...n, close: () => onScreen.splice(onScreen.findIndex((x) => x.tag === n.tag), 1) })),
      showNotification: async (title: string, options: Omit<Shown, "title">) => {
        const n = { title, ...options };
        const same = onScreen.findIndex((x) => x.tag === n.tag);
        if (same >= 0) onScreen.splice(same, 1);
        onScreen.push(n);
        shown.push(n);
      },
    },
  };
  runInContext(WORKER, createContext({ self, URL, MessageChannel, setTimeout, clearTimeout, encodeURIComponent, Date: Clock }));
  return {
    onScreen,
    shown,
    tabs,
    rings: () => shown.filter((n) => !n.silent).length,
    pass: (seconds: number) => (now += seconds * 1000),
    push: async (p: Record<string, unknown>) => {
      let done: Promise<unknown> = Promise.resolve();
      const data = { json: () => ({ v: 1, kind: "request", title: "New request", body: "Site", conversationId: "cnv_1", view: "waiting", who: ANNA, ...p }) };
      handlers.get("push")!({ data, waitUntil: (x: Promise<unknown>) => (done = x) });
      await done;
    },
    /** A tab in the background shows an alert itself (alerts.js). */
    tabShows: (event: string, who: string | undefined = ANNA, kind = "request") => void onScreen.push({ title: "New request", tag: "m-ai-a-cnv_1", silent: false, data: { kind, at: now, event, who } }),
  };
}

const A = "request:cnv_1::a1:2026-12-22T09:00:00.000Z";

describe("a push of an alert that is on screen", () => {
  it.each([2, 30, 290])("%i s after the person's tab showed it: the notification stays, without a second sound", async (seconds) => {
    const c = computer();
    c.tabShows(A);
    c.pass(seconds);
    await c.push({ event: A });
    expect(c.shown).toMatchObject([{ silent: true, renotify: false, tag: "m-ai-a-cnv_1", data: { event: A, who: ANNA } }]);
    expect(c.onScreen).toHaveLength(1);
    await c.push({ event: A });
    expect(c.rings()).toBe(0);
  });

  it("no longer on screen, or shown to someone else on the same computer: it is told", async () => {
    const c = computer();
    c.tabShows(A);
    c.onScreen.length = 0;
    await c.push({ event: A });
    expect(c.rings()).toBe(1);
    const shared = computer();
    shared.tabShows(A, BEA);
    await shared.push({ event: A });
    expect(shared.rings()).toBe(1);
  });

  it("another alert of the same request sounds, also right after: moved to a group, asked again, or a message once it is taken", async () => {
    const c = computer();
    c.tabShows(A);
    c.pass(5);
    await c.push({ event: "request:cnv_1:team_2:a1:2026-12-22T09:00:05.000Z" });
    await c.push({ event: "request:cnv_1:team_2:a1:2026-12-22T09:00:06.000Z" });
    await c.push({ kind: "message", title: "New message in a request", event: "message:msg_1" });
    expect(c.rings()).toBe(3);
    // Several messages in a row: once in 20 s, as before.
    c.pass(10);
    await c.push({ kind: "message", title: "New message in a request", event: "message:msg_2" });
    expect(c.rings()).toBe(3);
    c.pass(20);
    await c.push({ kind: "message", title: "New message in a request", event: "message:msg_3" });
    expect(c.rings()).toBe(4);
  });

  it("a message to someone else on the same computer sounds, also within 20 s of the last one's", async () => {
    const message = (event: string, who?: string) => ({ kind: "message", title: "New message in a request", event, who });
    const c = computer();
    c.tabShows("message:msg_1", ANNA, "message");
    c.pass(5);
    await c.push(message("message:msg_2", ANNA));
    expect(c.rings()).toBe(0);
    c.pass(5);
    await c.push(message("message:msg_3", BEA));
    expect(c.shown.at(-1)).toMatchObject({ silent: false, renotify: true, data: { who: BEA } });
    c.pass(5);
    await c.push(message("message:msg_4", BEA));
    expect(c.rings()).toBe(1);
    // One that does not say whose it is (a tab or a server before 1.0.56): once in 20 s, as before.
    c.pass(5);
    await c.push(message("message:msg_5", undefined));
    expect(c.rings()).toBe(1);
  });

  it("a server before 1.0.56 does not say what it is about: once in 20 s", async () => {
    const c = computer();
    await c.push({ who: undefined });
    c.pass(10);
    await c.push({ who: undefined });
    expect(c.rings()).toBe(1);
    c.pass(25);
    await c.push({ who: undefined });
    expect(c.rings()).toBe(2);
  });
});

describe("a push with a console tab in front", () => {
  it("is silent only when the tab is its person's: that one is handed the alert, to say it unless it has", async () => {
    const c = computer();
    c.tabs.push({ name: "anna, behind", says: "mine" }, { name: "anna", says: "mine", focused: true });
    await c.push({ event: A, title: "Request still waiting" });
    expect([c.shown, asked]).toEqual([[], [ANNA]]);
    expect(handed).toEqual([{ tab: "anna", alert: { kind: "request", conversationId: "cnv_1", event: A, who: ANNA, title: "Request still waiting", body: "Site", view: "waiting" } }]);
    // An alert queued before 1.0.56 has no name: the tab could not tell whether it said it.
    handed = [];
    await c.push({});
    expect([c.shown, handed]).toEqual([[], []]);
    // Other browsers want a notification for every push: one that goes at once, without a sound.
    const other = computer({ chromium: false });
    other.tabs.push({ name: "anna", says: "mine", focused: true });
    await other.push({ event: A });
    expect([other.shown.length, other.rings(), other.onScreen]).toEqual([1, 0, []]);
    // A test always sounds.
    await c.push({ kind: "test", title: "Test notification", conversationId: "" });
    expect(c.rings()).toBe(1);
    expect(handed).toHaveLength(1);
  });

  it("an alert among colleagues keeps its kind and the list it opens in; one of a later version is a request", async () => {
    const c = computer();
    for (const [kind, view] of [["passed", "mine"], ["taken", "active"], ["mention", "waiting"]] as const) {
      await c.push({ kind, view, event: `${kind}:cnv_1:a2`, conversationId: `cnv_${kind}` });
      expect(c.shown.at(-1)).toMatchObject({ silent: false, tag: `m-ai-a-cnv_${kind}`, data: { kind, view } });
    }
    await c.push({ kind: "later", view: "elsewhere", conversationId: "cnv_later" });
    expect(c.shown.at(-1)).toMatchObject({ data: { kind: "request", view: "waiting" } });
    await click([{ name: "a", says: "mine" }], { conversationId: "cnv_1", view: "active", kind: "taken", who: ANNA });
    expect(did[1]).toBe("a goes to #/inbox?tab=active&c=cnv_1");
  });

  it.each<[string, Tab["says"]]>([["someone else is signed in there", "other"], ["it shows the sign-in page", "out"], ["it does not answer in time", undefined]])("is told when %s, also with the person's own tab behind it", async (_, says) => {
    const c = computer();
    c.tabs.push({ name: "front", says, focused: true, visibilityState: "visible" }, { name: "anna", says: "mine" });
    await c.push({ event: A });
    expect(c.shown).toMatchObject([{ silent: false, renotify: true }]);
    expect(handed).toEqual([]);
  });

  it("is silent with any tab in front when it does not say whose it is (a server before 1.0.56)", async () => {
    const c = computer();
    c.tabs.push({ name: "front", says: "other", focused: true });
    await c.push({ who: undefined, event: A });
    expect([c.shown, asked, handed]).toEqual([[], [], []]);
  });
});

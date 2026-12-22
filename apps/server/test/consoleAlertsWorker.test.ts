/**
 * A click on a notification (static/admin/alerts/sw.js, 1.0.56): the open console tab of the person the alert is for
 * comes to the front, on the request; only without one a new tab opens. And a push of what this browser said already,
 * in a tab or by an earlier push, makes no second sound, however late it comes. The worker runs on a small stand-in for the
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
  data?: { kind?: string; at?: number; event?: string; conversationId?: string };
}

/** The little of IndexedDB the worker uses: one store, kept by the browser while the worker comes and goes; null: refused. */
function memory(kept: Map<string, number> | null) {
  return {
    open: () => {
      const open: Record<string, unknown> = {};
      queueMicrotask(() => {
        if (!kept) return (open.onerror as () => void)();
        open.result = {
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {};
            const later = (result: () => unknown) => {
              const r: { onsuccess?: (e: unknown) => void } = {};
              queueMicrotask(() => r.onsuccess?.({ target: { result: result() } }));
              return r;
            };
            tx.objectStore = () => ({
              get: (k: string) => later(() => kept.get(k)),
              put: (v: number, k: string) => kept.set(k, v),
              openCursor: () => {
                const keys = [...kept.keys()];
                const r: { onsuccess?: (e: unknown) => void } = {};
                const step = (i: number): void =>
                  queueMicrotask(() => {
                    r.onsuccess?.({ target: { result: i < keys.length ? { value: kept.get(keys[i]!), delete: () => kept.delete(keys[i]!), continue: () => step(i + 1) } : null } });
                    if (i >= keys.length) queueMicrotask(() => (tx.oncomplete as () => void)());
                  });
                step(0);
                return r;
              },
            });
            return tx;
          },
        };
        (open.onupgradeneeded as () => void)();
        (open.onsuccess as () => void)();
      });
      return open;
    },
  };
}

/** A computer: its notifications on screen, and its memory. Each event starts the worker anew, as the browser does after a while. */
function computer({ remembers = true, chromium = true } = {}) {
  let now = Date.parse("2026-12-22T09:00:00Z");
  const kept = new Map<string, number>();
  const onScreen: Shown[] = [];
  const shown: Shown[] = [];
  const tabs: Tab[] = [{ name: "console", visibilityState: "hidden" }];
  class Clock extends Date {
    static override now = () => now;
  }
  const start = () => {
    const handlers = new Map<string, (e: unknown) => void>();
    const self = {
      location: { origin: ORIGIN },
      navigator: chromium ? { userAgentData: {} } : {},
      addEventListener: (type: string, fn: (e: unknown) => void) => handlers.set(type, fn),
      skipWaiting: () => {},
      clients: { matchAll: async () => tabs.map((t) => ({ url: `${ORIGIN}/admin/#/overview`, focused: t.focused ?? false, visibilityState: t.visibilityState ?? "hidden" })) },
      registration: {
        getNotifications: async ({ tag }: { tag: string }) => onScreen.filter((n) => n.tag === tag).map((n) => ({ ...n, close: () => onScreen.splice(onScreen.indexOf(n), 1) })),
        showNotification: async (title: string, options: Omit<Shown, "title">) => {
          const n = { title, ...options };
          const same = onScreen.findIndex((x) => x.tag === n.tag);
          if (same >= 0) onScreen.splice(same, 1);
          onScreen.push(n);
          shown.push(n);
        },
      },
    };
    runInContext(WORKER, createContext({ self, URL, MessageChannel, setTimeout, clearTimeout, encodeURIComponent, Date: Clock, indexedDB: memory(remembers ? kept : null) }));
    return async (type: string, event: Record<string, unknown>) => {
      let done: Promise<unknown> = Promise.resolve();
      handlers.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
    };
  };
  const rings = () => shown.filter((n) => !n.silent).length;
  return {
    onScreen,
    shown,
    tabs,
    kept,
    rings,
    pass: (seconds: number) => (now += seconds * 1000),
    push: (p: Record<string, unknown>) => start()("push", { data: { json: () => ({ v: 1, kind: "request", title: "New request", body: "Site", conversationId: "cnv_1", view: "waiting", ...p }) } }),
    /** A console tab says an event itself (alerts.js): what the worker answers, and the notification it then shows. */
    tab: async (event: string, kind = "request", { shows = true } = {}) => {
      const answers: unknown[] = [];
      await start()("message", { data: { type: "m-ai-a-said", event }, ports: [{ postMessage: (m: unknown) => answers.push(m) }] });
      if (shows) onScreen.push({ title: "New request", tag: "m-ai-a-cnv_1", silent: false, data: { kind, at: now, event } });
      return (answers[0] as { ago: number | null }).ago;
    },
  };
}

describe("a push of what this browser said already", () => {
  const A = "request:cnv_1::a1";

  it.each([2, 30, 90, 290])("%i s after its tab said it: the notification stays, without a second sound", async (seconds) => {
    const c = computer();
    expect(await c.tab(A)).toBeNull();
    c.pass(seconds);
    await c.push({ event: A });
    expect(c.shown).toMatchObject([{ silent: true, renotify: false, tag: "m-ai-a-cnv_1" }]);
    expect(c.onScreen).toHaveLength(1);
  });

  it("closed by the person, or said by a tab then in front with no notification: nothing comes back", async () => {
    const c = computer();
    await c.tab(A);
    c.onScreen.length = 0;
    c.pass(30);
    await c.push({ event: A });
    expect([c.rings(), c.onScreen]).toEqual([0, []]);
    const front = computer();
    await front.tab(A, "request", { shows: false });
    front.pass(60);
    await front.push({ event: A });
    expect([front.rings(), front.onScreen]).toEqual([0, []]);
  });

  it("the same push twice sounds once, and a tab that comes after it is told how long ago it was", async () => {
    const c = computer();
    await c.push({ event: A });
    c.pass(45);
    await c.push({ event: A });
    expect(c.rings()).toBe(1);
    c.pass(15);
    expect(await c.tab(A)).toBe(60_000);
    // Two at once: one of them is the first.
    const both = computer();
    expect((await Promise.all([both.tab(A), both.tab(A)])).filter((ago) => ago === null)).toHaveLength(1);
  });

  it("another event of the same request sounds, also right after: handed to another group, or a message once it is taken", async () => {
    const c = computer();
    await c.tab(A);
    c.pass(5);
    await c.push({ event: "request:cnv_1:team_2:a1" });
    await c.push({ kind: "message", title: "New message in a request", event: "message:msg_1" });
    expect(c.rings()).toBe(2);
    // Several messages in a row: once in 20 s, as before.
    c.pass(10);
    await c.push({ kind: "message", title: "New message in a request", event: "message:msg_2" });
    expect(c.rings()).toBe(2);
    c.pass(20);
    await c.push({ kind: "message", title: "New message in a request", event: "message:msg_3" });
    expect(c.rings()).toBe(3);
  });

  it("a push that does not say what it is about (a server before 1.0.56), or a browser that keeps no memory: once in 20 s", async () => {
    for (const [c, event] of [[computer(), undefined], [computer({ remembers: false }), A]] as const) {
      await c.push({ event });
      c.pass(10);
      await c.push({});
      expect(c.rings()).toBe(1);
      c.pass(25);
      await c.push({});
      expect(c.rings()).toBe(2);
    }
  });

  it("a tab in front says it itself, and a test always sounds; what was said is forgotten after an hour", async () => {
    const c = computer();
    c.tabs[0]!.focused = true;
    await c.push({ event: A });
    expect([c.shown, c.kept.size]).toEqual([[], 0]);
    await c.push({ kind: "test", title: "Test notification", conversationId: "" });
    await c.push({ kind: "test", title: "Test notification", conversationId: "" });
    expect(c.rings()).toBe(2);
    await c.tab(A);
    c.pass(3601);
    await c.tab("request:cnv_2::a1");
    expect([...c.kept.keys()]).toEqual(["request:cnv_2::a1"]);
  });
});

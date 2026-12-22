/**
 * A click on a notification (static/admin/alerts/sw.js, 1.0.56): the open console tab of the person the alert is for
 * comes to the front, on the request; only without one a new tab opens. The worker runs on a small stand-in for the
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

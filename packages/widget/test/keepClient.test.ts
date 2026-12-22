// @vitest-environment happy-dom
// Conversations kept on this device (1.0.49): with session storage, only the conversations the visitor chose stay
// after the browser closes, for the widget's days from when they chose; nothing else of the widget does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "../src/client.js";

/** A Storage in memory: under Node, the test window has no usable localStorage / sessionStorage of its own. */
class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.items.set(k, String(v));
  }
  removeItem(k: string) {
    this.items.delete(k);
  }
  clear() {
    this.items.clear();
  }
  keys() {
    return [...this.items.keys()];
  }
}

const DAY = 86_400_000;
const ANON = "a".repeat(24);
const WHO = "a1x2y3";
const KEY = (name: string) => `m-ai-a:wgt_1:${name}`;
let local: MemoryStorage;

beforeEach(() => {
  local = new MemoryStorage();
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", new MemoryStorage());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const configWith = (features: object, extra: object = {}) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ widgetId: "wgt_1", theme: {}, features, ...extra }), { status: 200, headers: { "content-type": "application/json" } })),
  );
const KEEP = { storage: "session", keep: true, keepDays: 7 };

/** The browser is closed and opened again: the tabs' sessionStorage is gone, localStorage stays. */
const reopen = () => vi.stubGlobal("sessionStorage", new MemoryStorage());

/** A tab where an anonymous visitor has conversation `id` on screen (as after their first question). */
async function tab(features: object = KEEP, id: string | null = "conv_1", storage?: "local" | "session") {
  configWith(features);
  const c = new Client("https://a.example", "wgt_1", "it", storage);
  await c.config();
  if (id && !c.get("who")) {
    c.set("anon", ANON);
    c.set("who", WHO);
    c.set("conversation", id);
  }
  return c;
}

const kept = () => JSON.parse(local.getItem(KEY("kept")) ?? "null") as { c: string; a: string; w: string; t: number; u: number }[] | null;
/** A kept record as the widget writes it, kept at `t` for 7 days. */
const record = (c: string, t = Date.now()) => ({ c, a: ANON, w: WHO, t, u: t + 7 * DAY });

describe("conversations kept on this device", () => {
  it("session + kept: after the browser is closed, the kept conversation comes back, with the identity that reads it", async () => {
    const c = await tab();
    expect(c.keepDays).toBe(7);
    expect(c.keptUntil("conv_1")).toBeNull();
    const before = Date.now();
    const until = (await c.keep("conv_1"))!;
    expect(until).toBeGreaterThanOrEqual(before + 7 * DAY);
    expect(until).toBeLessThanOrEqual(Date.now() + 7 * DAY);
    expect(c.keptUntil("conv_1")).toBe(until);
    expect(kept()).toEqual([{ c: "conv_1", a: ANON, w: WHO, t: expect.any(Number), u: until }]);
    // The rest stays in the tab only.
    expect(local.keys()).toEqual([KEY("kept")]);

    reopen();
    const again = await tab(KEEP, null);
    expect(again.get("conversation")).toBe("conv_1");
    expect(again.get("anon")).toBe(ANON);
    expect(again.get("who")).toBe(WHO);
    expect(again.keptUntil("conv_1")).toBe(until);
  });

  it("session without keeping: nothing of the conversation is left after the browser is closed", async () => {
    await tab();
    expect(local.keys()).toEqual([]);
    reopen();
    const again = await tab(KEEP, null);
    expect(again.get("conversation")).toBeNull();
    expect(again.get("anon")).toBeNull();
  });

  it("expired: kept for the widget's days from when it was kept, then dropped on the next load", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const c = await tab();
    expect(await c.keep("conv_1")).toBe(Date.parse("2026-12-21T10:00:00Z"));

    // A minute before the end: it comes back.
    vi.setSystemTime(new Date("2026-12-21T09:59:00Z"));
    reopen();
    expect((await tab(KEEP, null)).get("conversation")).toBe("conv_1");

    // Past the end: gone from the device, and nothing comes back.
    vi.setSystemTime(new Date("2026-12-21T10:00:01Z"));
    reopen();
    const late = await tab(KEEP, null);
    expect(late.get("conversation")).toBeNull();
    expect(late.keptUntil("conv_1")).toBeNull();
    expect(local.getItem(KEY("kept"))).toBeNull();
  });

  it("calendar days in the visitor's time zone: the same time of day across a daylight saving change", async () => {
    const tz = process.env.TZ;
    process.env.TZ = "Europe/Rome";
    try {
      vi.useFakeTimers({ toFake: ["Date"] });
      // Thursday 25 March 2027, 23:30 in Rome (CET); summer time starts on Sunday 28 March.
      vi.setSystemTime(new Date("2027-03-25T22:30:00Z"));
      const spring = await tab();
      const until = (await spring.keep("conv_1"))!;
      // Thursday 1 April, 23:30 in Rome (CEST): not 7 × 24 hours later (that is Friday 2 April, 00:30).
      expect(until).toBe(Date.parse("2027-04-01T21:30:00Z"));
      expect(new Date(until).toLocaleDateString("it", { day: "numeric", month: "long" })).toBe("1 aprile");

      // Tuesday 20 October 2026, 23:30 in Rome (CEST); winter time starts on Sunday 25 October.
      local.clear();
      reopen();
      vi.setSystemTime(new Date("2026-10-20T21:30:00Z"));
      const autumn = await tab();
      expect(await autumn.keep("conv_1")).toBe(Date.parse("2026-10-27T22:30:00Z"));
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  it("the end shown when kept stays: fewer days set later bring it forward, more days do not move it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const c = await tab();
    const until = (await c.keep("conv_1"))!;
    reopen();
    expect((await tab({ ...KEEP, keepDays: 30 }, null)).keptUntil("conv_1")).toBe(until);
    reopen();
    expect((await tab({ ...KEEP, keepDays: 2 }, null)).keptUntil("conv_1")).toBe(Date.parse("2026-12-16T10:00:00Z"));
    vi.setSystemTime(new Date("2026-12-16T10:00:01Z"));
    reopen();
    const late = await tab({ ...KEEP, keepDays: 2 }, null);
    expect(late.get("conversation")).toBeNull();
    expect(local.getItem(KEY("kept"))).toBeNull();
  });

  it("the days follow the setting (here 1)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const c = await tab({ ...KEEP, keepDays: 1 });
    expect(c.keepDays).toBe(1);
    expect(await c.keep("conv_1")).toBe(Date.parse("2026-12-15T10:00:00Z"));
  });

  it("cleared: stopping keeps nothing on the device; the open tab still shows it until it closes", async () => {
    const c = await tab();
    await c.keep("conv_1");
    c.unkeep("conv_1");
    expect(c.keptUntil("conv_1")).toBeNull();
    expect(local.getItem(KEY("kept"))).toBeNull();
    expect(c.get("conversation")).toBe("conv_1");
    reopen();
    expect((await tab(KEEP, null)).get("conversation")).toBeNull();
  });

  it("local: keeping is not offered (everything already stays), and a record left from before goes", async () => {
    local.setItem(KEY("kept"), JSON.stringify([record("conv_0")]));
    const c = await tab({ keep: true, keepDays: 7 });
    expect(c.keepDays).toBe(0);
    expect(await c.keep("conv_1")).toBeNull();
    expect(local.getItem(KEY("kept"))).toBeNull();
    // As before 1.0.49: the conversation is in localStorage.
    expect(local.getItem(KEY("conversation"))).toBe("conv_1");
  });

  it("the page's data-storage=local wins over the widget's session setting: nothing is offered", async () => {
    const c = await tab(KEEP, "conv_1", "local");
    expect(c.keepDays).toBe(0);
  });

  it("the setting turned off: what visitors kept goes on their next load", async () => {
    const c = await tab();
    await c.keep("conv_1");
    reopen();
    const off = await tab({ storage: "session" }, null);
    expect(off.keepDays).toBe(0);
    expect(off.get("conversation")).toBeNull();
    expect(local.getItem(KEY("kept"))).toBeNull();
  });

  it("only the kept conversations: History in the tab that took one up lists those and the ones used there", async () => {
    const c = await tab();
    c.set("conversation", "conv_2");
    await c.keep("conv_2");
    // In the tab that kept it, every conversation of the tab is listed, as before.
    expect(c.listed("conv_1")).toBe(true);
    reopen();
    const again = await tab(KEEP, null);
    expect(again.get("conversation")).toBe("conv_2");
    expect(again.listed("conv_2")).toBe(true);
    expect(again.listed("conv_1")).toBe(false); // same anonymous id, not chosen
    again.set("conversation", "conv_3"); // a new one, in this tab
    expect(again.listed("conv_3")).toBe(true);
    expect(again.listed("conv_1")).toBe(false);
  });

  it("several kept: the latest comes back, the others are listed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const c = await tab();
    await c.keep("conv_1");
    vi.setSystemTime(new Date("2026-12-14T11:00:00Z"));
    c.set("conversation", "conv_2");
    await c.keep("conv_2");
    reopen();
    const again = await tab(KEEP, null);
    expect(again.get("conversation")).toBe("conv_2");
    expect(again.listed("conv_1")).toBe(true);
    // Kept again: from now.
    vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
    expect(await again.keep("conv_1")).toBe(Date.parse("2026-12-22T10:00:00Z"));
    expect(kept()!.map((k) => k.c)).toEqual(["conv_2", "conv_1"]);
  });

  it("a tab with its own conversation keeps it; a kept one does not replace it", async () => {
    const c = await tab();
    await c.keep("conv_1");
    // Another tab, opened while the browser runs, already has its own visitor state.
    reopen();
    sessionStorage.setItem(KEY("anon"), "b".repeat(24));
    sessionStorage.setItem(KEY("who"), "a9");
    sessionStorage.setItem(KEY("conversation"), "conv_9");
    const other = await tab(KEEP, null);
    expect(other.get("conversation")).toBe("conv_9");
    expect(other.get("anon")).toBe("b".repeat(24));
    expect(other.listed("conv_9")).toBe(true);
  });

  it("moving to session storage leaves the kept conversations (they are the visitor's choice)", async () => {
    local.setItem(KEY("kept"), JSON.stringify([record("conv_0")]));
    local.setItem(KEY("conversation"), "conv_previous_visitor");
    const c = new Client("https://a.example", "wgt_1", "it", "session");
    expect(local.getItem(KEY("conversation"))).toBeNull();
    configWith(KEEP);
    await c.config();
    expect(c.get("conversation")).toBe("conv_0");
  });

  it("not offered to signed-in visitors, nor on widgets for signed-in users; a kept record waits for an anonymous tab", async () => {
    const c = await tab();
    await c.keep("conv_1");
    reopen();
    configWith(KEEP);
    const user = new Client("https://a.example", "wgt_1", "it");
    user.setTokenProvider(async () => "token");
    await user.config();
    expect(user.keepDays).toBe(0);
    expect(user.get("conversation")).toBeNull();
    expect(kept()).not.toBeNull();

    reopen();
    configWith(KEEP, { access: "signed-in" });
    const only = new Client("https://a.example", "wgt_1", "it");
    await only.config();
    expect(only.keepDays).toBe(0);
    expect(only.get("conversation")).toBeNull();
  });

  it("a record that is not ours is ignored (no exception, nothing restored)", async () => {
    const { u: _u, ...noEnd } = record("conv_1");
    for (const bad of ["{", "{}", JSON.stringify([{ c: 1 }]), JSON.stringify([record("conv_1", Date.now() + 10 * DAY)]), JSON.stringify([noEnd])]) {
      local.setItem(KEY("kept"), bad);
      reopen();
      const c = await tab(KEEP, null);
      expect(c.get("conversation"), bad).toBeNull();
    }
  });

  it("storage blocked: nothing is offered", async () => {
    configWith(KEEP);
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    const c = new Client("https://a.example", "wgt_1", "it");
    await c.config();
    expect(c.keepDays).toBe(0);
    expect(await c.keep("conv_1")).toBeNull();
  });
});

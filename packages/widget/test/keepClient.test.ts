// @vitest-environment happy-dom
// Conversations kept on this device (1.0.49): with session storage, only the conversation the visitor chose stays after
// the browser closes, for the widget's days from when they chose; nothing else of the widget does. Since 1.0.56 it holds
// one conversation's id whether or not the chat asks at the close: the server closes the id to it before the device
// writes it, and ends it when the visitor stops keeping it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, END_RETRY_MS } from "../src/client.js";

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
/** The identity tag the client gives an anonymous id. */
const whoOf = (anon: string) => `a${[...`anon:${anon}`].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7).toString(36)}`;
const WHO = whoOf(ANON);
const KEY = (name: string) => `m-ai-a:wgt_1:${name}`;
let local: MemoryStorage;
/** The server: who owns each conversation (its anonymous id), the ids closed to one, those ended, what each request was. */
let owners: Record<string, string>;
let closed: Record<string, string>;
let ended: string[];
/** The conversations with a request for a person waiting: their id ends later, closed to its one conversation. */
let asked: string[];
let sent: { method: string; path: string; anon: string; body: Record<string, string | undefined> }[];
/** The status every request but the config gets while set (0: no network). */
let failing: number | null;

beforeEach(() => {
  local = new MemoryStorage();
  owners = { conv_0: ANON, conv_1: ANON };
  closed = {};
  ended = [];
  asked = [];
  sent = [];
  failing = null;
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", new MemoryStorage());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const refused = (status: number, code: string, reason?: string) => json({ error: { code, message: code, ...(reason ? { details: { reason } } : {}) } }, status);
const owned = (anon: string) => Object.keys(owners).filter((c) => owners[c] === anon);

const configWith = (features: object, extra: object = {}) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const { pathname: path } = new URL(url);
      if (path.endsWith("/config")) return json({ widgetId: "wgt_1", theme: {}, features, ...extra });
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string | undefined>) : {};
      const anon = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "").replace("Bearer tok_", "");
      sent.push({ method, path, anon, body });
      if (failing === 0) throw new TypeError("offline");
      if (failing) return refused(failing, "internal_error");
      if (path === "/v1/sessions") {
        if (body.userToken) return json({ token: "tok_user", expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: "user:42", kind: "user", name: null } });
        const id = body.anonymousId!;
        if (ended.includes(id)) return refused(409, "conflict", "identity_ended");
        return json({ token: `tok_${id}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: `anon:${id}`, kind: "anonymous", name: null }, closedTo: closed[id] ?? null });
      }
      if (path === "/v1/sessions/end") {
        const { anonymousId: a, conversationId: c, nextAnonymousId: next } = body;
        if (owners[c!] !== a) return refused(404, "not_found");
        if (owned(a!).some((x) => asked.includes(x))) {
          closed[a!] ??= c!;
          return refused(409, "conflict", "request_waiting");
        }
        if (next) {
          owners[c!] = next;
          // The closure goes with it.
          if (closed[a!]) closed[next] = closed[a!]!;
        }
        ended.push(a!);
        return new Response(null, { status: 204 });
      }
      if (ended.includes(anon)) return refused(401, "unauthorized", "identity_ended");
      const close = /^\/v1\/conversations\/([^/]+)\/close-identity$/.exec(path)?.[1];
      if (close) {
        if (owners[close] !== anon) return refused(404, "not_found");
        if (owned(anon).length !== 1) return refused(409, "conflict", "other_conversations");
        closed[anon] = close;
        return json({ conversationId: close, until: new Date(Date.now() + 30 * DAY).toISOString() });
      }
      const one = /^\/v1\/conversations\/([^/]+)(\/messages)?$/.exec(path);
      if (one) return owners[one[1]!] === anon ? json(one[2] ? { items: [], nextCursor: null } : { id: one[1], title: null, createdAt: "2026-12-14T10:00:00Z", updatedAt: "2026-12-14T10:00:00Z" }) : refused(404, "not_found");
      if (path === "/v1/conversations" && method === "POST") {
        if (closed[anon]) return refused(409, "conflict", "identity_closed");
        const id = `conv_${Object.keys(owners).length + 10}`;
        owners[id] = anon;
        return json({ id, title: null, createdAt: "2026-12-14T10:00:00Z", updatedAt: "2026-12-14T10:00:00Z" });
      }
      return refused(404, "not_found");
    }),
  );
const KEEP = { storage: "session", keep: true, keepDays: 7 };

/** The browser is closed and opened again: the tabs' sessionStorage is gone, localStorage stays. */
const reopen = () => vi.stubGlobal("sessionStorage", new MemoryStorage());

/** A tab where an anonymous visitor has conversation `id` on screen (as after their first question), its id's only one. */
async function tab(features: object = KEEP, id: string | null = "conv_1", storage?: "local" | "session") {
  configWith(features);
  const c = new Client("https://a.example", "wgt_1", "it", storage);
  await c.config();
  if (id && !c.get("who")) {
    owners = { [id]: ANON };
    c.set("anon", ANON);
    c.set("who", WHO);
    c.set("conversation", id);
  }
  return c;
}

const kept = () => JSON.parse(local.getItem(KEY("kept")) ?? "null") as { c: string; a: string; w: string; t: number; u: number; v?: number }[] | null;
/** A kept record as the widget writes it, kept at `t` for 7 days; `v` undefined: an earlier version's, without the closure. */
const record = (c: string, t = Date.now(), a = ANON, v?: number) => ({ c, a, w: whoOf(a), t, u: t + 7 * DAY, ...(v ? { v } : {}) });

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
    expect(kept()).toEqual([{ c: "conv_1", a: ANON, w: WHO, t: expect.any(Number), u: until, v: 2 }]);
    // Written once the server closed the id to it.
    expect(closed).toEqual({ [ANON]: "conv_1" });
    // The rest stays in the tab only.
    expect(local.keys()).toEqual([KEY("kept")]);

    reopen();
    const again = await tab(KEEP, null);
    expect(again.get("conversation")).toBe("conv_1");
    expect(again.get("anon")).toBe(ANON);
    expect(again.get("who")).toBe(WHO);
    expect(again.keptUntil("conv_1")).toBe(until);
  });

  it("the id owns another conversation too, or the server cannot tell: nothing is written", async () => {
    const c = await tab();
    owners.conv_0 = ANON;
    expect(await c.keep("conv_1")).toBeNull();
    delete owners.conv_0;
    for (failing of [0, 500]) expect(await c.keep("conv_1"), String(failing)).toBeNull();
    expect(local.keys()).toEqual([]);
    failing = null;
    expect(await c.keep("conv_1")).not.toBeNull();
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

  it("stopping: nothing is kept on the device and the server ends the id it was kept with; the open tab goes on under a new one until it closes", async () => {
    const c = await tab();
    await c.keep("conv_1");
    // A copy of the device's record, and of the session the tab had.
    const copy = local.getItem(KEY("kept"))!;
    const session = JSON.parse(c.get("session")!) as { token: string };
    const stop = c.stopKeeping("conv_1");
    expect(c.keptUntil("conv_1")).toBeNull();
    expect(local.getItem(KEY("kept"))).toBeNull();
    // What the chat asks meanwhile waits, then goes under the new id.
    const messages = c.listMessages("conv_1");
    await stop;
    await messages;
    expect(ended).toEqual([ANON]);
    const next = c.get("anon")!;
    expect(next).toMatch(/^[\w-]{24}$/);
    expect(next).not.toBe(ANON);
    expect(owners).toEqual({ conv_1: next });
    expect(c.get("conversation")).toBe("conv_1");
    expect(c.get("who")).toBe(whoOf(next));
    expect(sent.filter((r) => r.path.endsWith("/messages")).map((r) => r.anon)).toEqual([next]);
    // Kept again from here: closed again, under the new id.
    expect(await c.keep("conv_1")).not.toBeNull();
    expect(kept()).toMatchObject([{ c: "conv_1", a: next, v: 2 }]);
    await c.stopKeeping("conv_1");

    // The browser closed: nothing comes back, and the copy opens nothing.
    reopen();
    expect((await tab(KEEP, null)).get("conversation")).toBeNull();
    reopen();
    local.setItem(KEY("kept"), copy);
    const other = await tab(KEEP, null);
    await other.canStart();
    expect(other.get("anon")).not.toBe(ANON);
    expect(other.get("conversation")).toBeNull();
    expect(local.getItem(KEY("kept"))).toBeNull();
    expect((await fetch("https://a.example/v1/conversations/conv_1", { headers: { authorization: `Bearer ${session.token}` } })).status).toBe(401);
  });

  it("stopping or deleting while a person was asked for in it, in another tab: the server ends nothing now, and that tab still reads the reply", async () => {
    const c = await tab();
    await c.keep("conv_1");
    // The other tab took the kept one up, and asked for a person: this one does not know.
    const here = sessionStorage;
    reopen();
    const other = await tab(KEEP, null);
    const there = sessionStorage;
    expect(other.get("anon")).toBe(ANON);
    asked = ["conv_1"];

    vi.stubGlobal("sessionStorage", here);
    await c.stopKeeping("conv_1");
    // Kept on the device no more; the id it has goes on, told once.
    expect(local.getItem(KEY("kept"))).toBeNull();
    expect(sent.filter((r) => r.path === "/v1/sessions/end")).toHaveLength(1);
    expect([c.get("anon"), c.get("conversation"), owners.conv_1]).toEqual([ANON, "conv_1", ANON]);
    await c.listMessages("conv_1");
    // Deleted here: said that another tab may still show it.
    expect(await c.forget("conv_1").ended).toBe(false);
    expect(c.get("anon")).toBeNull();
    expect(ended).toEqual([]);

    vi.stubGlobal("sessionStorage", there);
    await other.listMessages("conv_1");
    expect(sent.at(-1)).toMatchObject({ path: "/v1/conversations/conv_1/messages", anon: ANON });
    expect(other.get("anon")).toBe(ANON);
  });

  it("stopping, and New conversation before the server answers: History finds the one kept no more under its new id, and opens it", async () => {
    const c = await tab();
    await c.keep("conv_1");
    const stop = c.stopKeeping("conv_1");
    c.set("conversation", (await c.createConversation()).id);
    await stop;
    const next = owners.conv_1!;
    expect(ended).toEqual([ANON]);
    expect(next).not.toBe(c.get("anon"));
    expect((await c.heldConversations()).map((x) => x.id)).toEqual(["conv_1"]);
    expect(c.takeUp("conv_1")).toBe(true);
    await c.listMessages("conv_1");
    expect([c.get("anon"), c.get("who"), c.get("conversation")]).toEqual([next, whoOf(next), "conv_1"]);
    expect(local.getItem(KEY("kept"))).toBeNull();
  });

  it("stopping when the server cannot be told: gone from the device all the same, the tab goes on under the id it has", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const c = await tab();
    await c.keep("conv_1");
    failing = 503;
    const stop = c.stopKeeping("conv_1").catch(() => {});
    expect(local.getItem(KEY("kept"))).toBeNull();
    for (const ms of END_RETRY_MS) await vi.advanceTimersByTimeAsync(ms + 1);
    failing = null;
    await vi.advanceTimersByTimeAsync(1);
    await stop;
    expect(ended).toEqual([]);
    expect(c.get("anon")).toBe(ANON);
    await c.getConversation("conv_1");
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

  it("what the device keeps reaches the conversation kept and no other of that tab; in the tab, History finds them all", async () => {
    const c = await tab();
    const second = await c.createConversation();
    c.set("conversation", second.id);
    await c.keep(second.id);
    const [k] = kept()!;
    expect(k!.a).not.toBe(ANON);
    expect(owned(k!.a)).toEqual([second.id]);
    expect((await c.heldConversations()).map((x) => x.id)).toEqual(["conv_1"]);
    // Read and downloaded with its own id.
    sent = [];
    await c.listMessages("conv_1");
    expect(sent.map((r) => [r.path, r.anon])).toEqual([["/v1/conversations/conv_1/messages", ANON]]);
    reopen();
    const again = await tab(KEEP, null);
    expect(again.get("conversation")).toBe(second.id);
    expect(await again.heldConversations()).toEqual([]);
    await expect(again.getConversation("conv_1")).rejects.toMatchObject({ status: 404 });
  });

  it("History in the tab: the last 6 conversations used there, the one on screen included; one deleted or gone leaves it", async () => {
    const c = await tab();
    const ids = ["conv_1"];
    for (let i = 0; i < 7; i++) {
      const { id } = await c.createConversation();
      c.set("conversation", id);
      ids.unshift(id);
    }
    // The one on screen is the tab's own; the oldest two are past the count.
    expect((await c.heldConversations()).map((x) => x.id)).toEqual(ids.slice(1, 6));
    const [, a, b] = ids as [string, string, string];
    await c.deleteConversation(a);
    expect(sent.at(-1)).toMatchObject({ method: "DELETE", path: `/v1/conversations/${a}`, anon: owners[a] });
    c.gone(a);
    expect(c.isHeld(a)).toBe(false);
    // Opened: its id is the tab's, and the one left for it is still found.
    expect(c.takeUp(b)).toBe(true);
    expect(c.get("anon")).toBe(owners[b]);
    expect(c.isHeld(ids[0]!)).toBe(true);
    // Deleted from this device: only that one goes from the list, and the server ends its id.
    const id = c.get("anon")!;
    expect(await c.forget(b).ended).toBe(true);
    expect(ended).toEqual([id]);
    expect((await c.heldConversations()).map((x) => x.id)).toEqual([ids[0], ids[3], ids[4], ids[5]]);
  });

  it("one kept at a time: keeping another replaces it, and says so", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const c = await tab();
    expect(c.replacesKept("conv_1")).toBe(false);
    await c.keep("conv_1");
    vi.setSystemTime(new Date("2026-12-14T11:00:00Z"));
    const { id } = await c.createConversation();
    c.set("conversation", id);
    expect(c.replacesKept(id)).toBe(true);
    await c.keep(id);
    expect(kept()!.map((k) => k.c)).toEqual([id]);
    // Kept again: from now.
    vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
    expect(await c.keep(id)).toBe(Date.parse("2026-12-22T10:00:00Z"));
    expect(kept()!.map((k) => k.c)).toEqual([id]);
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
    local.setItem(KEY("kept"), JSON.stringify([record("conv_0", Date.now(), ANON, 2)]));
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
    user.setTokenProvider(async () => "token"); // nothing asked of the server for it either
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

  describe("an earlier version's record, without the server's closure", () => {
    const old = (...list: object[]) => local.setItem(KEY("kept"), JSON.stringify(list));

    it("its id has that conversation only: closed now, and kept until the day it said", async () => {
      const t = Date.now() - 2 * DAY;
      owners = { conv_1: ANON };
      old(record("conv_1", t));
      const c = await tab(KEEP, null);
      expect(closed).toEqual({ [ANON]: "conv_1" });
      expect(kept()).toEqual([{ ...record("conv_1", t), v: 2 }]);
      expect(c.get("conversation")).toBe("conv_1");
      expect(c.keptUntil("conv_1")).toBe(t + 7 * DAY);
      await c.getConversation("conv_1");
      // Once: the next page asks nothing.
      sent = [];
      reopen();
      await tab(KEEP, null);
      expect(sent).toEqual([]);
    });

    it("its id has others too, is ended or unknown to the server: it goes, and the visitor starts afresh", async () => {
      for (const why of ["others", "ended", "unknown"]) {
        owners = why === "unknown" ? {} : { conv_1: ANON, ...(why === "others" ? { conv_0: ANON } : {}) };
        ended = why === "ended" ? [ANON] : [];
        old(record("conv_1"));
        reopen();
        const c = await tab(KEEP, null);
        expect(local.getItem(KEY("kept")), why).toBeNull();
        expect(c.get("conversation"), why).toBeNull();
        expect(c.get("anon"), why).toBeNull();
        expect(closed, why).toEqual({});
      }
    });

    it("several: the last one kept stays, the others go", async () => {
      const b = "b".repeat(24);
      owners = { conv_1: ANON, conv_2: b };
      old(record("conv_1", Date.now() - DAY), record("conv_2", Date.now() - 1000, b));
      const c = await tab(KEEP, null);
      expect(kept()!.map((k) => [k.c, k.v])).toEqual([["conv_2", 2]]);
      expect(c.get("conversation")).toBe("conv_2");
      expect(closed).toEqual({ [b]: "conv_2" });
    });

    it("the server cannot tell now: nothing is taken up nor listed, and the next page asks again", async () => {
      owners = { conv_1: ANON };
      for (failing of [0, 429, 503]) {
        old(record("conv_1"));
        reopen();
        const c = await tab(KEEP, null);
        expect(c.get("conversation"), String(failing)).toBeNull();
        expect(c.keptUntil("conv_1")).toBeNull();
        expect(c.isHeld("conv_1")).toBe(false);
        expect(kept(), String(failing)).toHaveLength(1);
      }
      failing = null;
      reopen();
      expect((await tab(KEEP, null)).get("conversation")).toBe("conv_1");
    });

    it("a tab with a conversation of its own: closed the same, and listed in its History", async () => {
      const b = "b".repeat(24);
      owners = { conv_1: ANON, conv_9: b };
      old(record("conv_1"));
      sessionStorage.setItem(KEY("anon"), b);
      sessionStorage.setItem(KEY("who"), whoOf(b));
      sessionStorage.setItem(KEY("conversation"), "conv_9");
      const c = await tab(KEEP, null);
      expect(c.get("conversation")).toBe("conv_9");
      expect(closed).toEqual({ [ANON]: "conv_1" });
      expect((await c.heldConversations()).map((x) => x.id)).toEqual(["conv_1"]);
    });

    it("another conversation kept in another tab while the server was asked: that one stays", async () => {
      owners = { conv_1: ANON };
      old(record("conv_1"));
      const b = record("conv_2", Date.now(), "b".repeat(24), 2);
      configWith(KEEP);
      const c = new Client("https://a.example", "wgt_1", "it");
      const real = fetch;
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (url.endsWith("/close-identity")) old(b);
        return real(url, init);
      });
      await c.config();
      expect(kept()).toEqual([b]);
      expect(c.get("conversation")).toBeNull();
    });

    it("keeping turned off, or signed-in users only, meanwhile: it goes without asking the server", async () => {
      for (const [features, extra] of [[{ storage: "session" }, {}], [KEEP, { access: "signed-in" }]] as const) {
        old(record("conv_1"));
        reopen();
        configWith(features, extra);
        await new Client("https://a.example", "wgt_1", "it").config();
        expect(local.getItem(KEY("kept"))).toBeNull();
        expect(sent).toEqual([]);
      }
    });

    it("a tab open through the update that had taken one up, its id with others: it starts afresh, and lists none of them", async () => {
      old(record("conv_1"));
      sessionStorage.setItem(KEY("anon"), ANON);
      sessionStorage.setItem(KEY("who"), WHO);
      sessionStorage.setItem(KEY("conversation"), "conv_1");
      sessionStorage.setItem(KEY("shown"), JSON.stringify(["conv_1"]));
      sessionStorage.setItem(KEY("lang"), "it");
      const c = await tab(KEEP, null);
      for (const k of ["anon", "who", "conversation", "shown"]) expect(c.get(k), k).toBeNull();
      expect(c.get("lang")).toBe("it");
      await c.canStart();
      expect(sent.at(-1)!.body.anonymousId).not.toBe(ANON);
      expect(await c.heldConversations()).toEqual([]);
    });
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

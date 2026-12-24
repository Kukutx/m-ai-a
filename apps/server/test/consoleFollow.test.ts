/**
 * The console's stream reader (static/admin/lib/follow.js, 1.0.55): an event written earlier but seen later comes from
 * the server after newer ones, and is handed on once, as is every other (by its own id); one read again after a
 * reconnect is left out, and a reconnect goes on from the last position the server sent. Both are opaque strings. When
 * the sign-in ends (401) it waits, asking nothing, until this tab is signed in again (1.0.56). A stream that went silent
 * is opened again, at once when the tab is looked at or the network is back (1.0.58). The browser module runs on a small
 * stand-in for the browser.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** The browser module (plain JavaScript, no types). */
let follow: any;
let frames: string[] = [];
const asked: (string | null)[] = [];
/** The credentials the stream was asked with, and the one the server takes (null: any). */
const keys: (string | undefined)[] = [];
let accepted: string | null = null;
/** The next openings: a stream that stays open, where the test writes (`open`), or no network (`down`). */
let net: "closes" | "open" | "down" = "closes";
/** The next openings are answered with this status: by the server (with its error code), or by a page in its place (a proxy's). */
let refusal: { status: number; by: "server" | "page" } | null = null;
/** The mark of the role and the sites the server sees this person with (X-Stream-Rights); null: an older server. */
let rights: string | null = null;
const streams: { write: (text: string) => void; end: () => void; closed: boolean }[] = [];
/** What the browser tells the page. */
const heard = new Map<string, Set<() => void>>();
const listen = {
  addEventListener: (type: string, fn: () => void, { signal }: { signal?: AbortSignal } = {}) => {
    const all = heard.get(type) ?? heard.set(type, new Set()).get(type)!;
    all.add(fn);
    signal?.addEventListener("abort", () => all.delete(fn));
  },
  removeEventListener: (type: string, fn: () => void) => void heard.get(type)?.delete(fn),
};
const tell = (type: string) => [...(heard.get(type) ?? [])].forEach((fn) => fn());

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) };
  };
  g.localStorage = storage();
  g.sessionStorage = storage();
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  g.document = { documentElement: {}, visibilityState: "visible", getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], ...listen };
  g.window = { ...listen };
  g.location = { hash: "", pathname: "/admin/", reload() {} };
  // Each opening answers with the frames the test set, then closes.
  g.fetch = async (_url: string, init: { headers?: Record<string, string> } = {}) => {
    asked.push(init.headers?.["last-event-id"] ?? null);
    keys.push(init.headers?.authorization);
    if (accepted && init.headers?.authorization !== `Bearer ${accepted}`) return Response.json({ error: { code: "unauthorized", message: "" } }, { status: 401 });
    if (refusal) {
      return refusal.by === "server"
        ? Response.json({ error: { code: "refused", message: "" } }, { status: refusal.status })
        : new Response("<h1>Try again later</h1>", { status: refusal.status, headers: { "content-type": "text/html" } });
    }
    if (net === "down") throw new TypeError("Failed to fetch");
    if (net === "open") {
      const stream = { write: (_text: string) => {}, end: () => {}, closed: false };
      streams.push(stream);
      const body = new ReadableStream({
        start: (c) => {
          stream.write = (text) => c.enqueue(new TextEncoder().encode(text));
          stream.end = () => c.close();
        },
        cancel: () => void (stream.closed = true),
      });
      if (frames.length) stream.write(frames.join(""));
      return { ok: true, status: 200, headers: new Headers(rights ? { "x-stream-rights": rights } : {}), body };
    }
    const body = frames.join("");
    return { ok: true, status: 200, body: new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(body)), c.close()) }) };
  };
  // @ts-expect-error plain browser module without types
  follow = await import("../static/admin/lib/follow.js");
});

/** A frame at a position (as the server writes them: a new one each time) of the event with its own id. */
const frame = (position: string, id: string) => `id: ${position}\nevent: changed\ndata: ${JSON.stringify({ id })}\n\n`;

describe("the console's stream reader", () => {
  it("hands on an event that comes after newer ones, each event once, and goes on from the last position", async () => {
    frames = [": ready\nid: p4-a\n\n", frame("p5-b", "ev5"), frame("p7-c", "ev7"), frame("p7-d", "ev6"), frame("p7-e", "ev7")];
    const got: string[] = [];
    const f = follow.followEvents("/conversations/events", { onEvent: (e: { id: string }) => got.push(e.id) });
    await new Promise((r) => setTimeout(r, 1500));
    f.stop();
    expect(got.slice(0, 3)).toEqual(["ev5", "ev7", "ev6"]);
    expect(new Set(got).size).toBe(got.length);
    // Opened again from the last position the server sent.
    expect(asked[0]).toBeNull();
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.slice(1).every((h) => h === "p7-e")).toBe(true);
  });

  it("sends back no id that could break a header", async () => {
    asked.length = 0;
    frames = [": ready\nid: p1\n\n", "id: bad id\r\nevent: changed\ndata: {\"id\":\"ev1\"}\n\n"];
    const f = follow.followEvents("/conversations/events");
    await new Promise((r) => setTimeout(r, 2000));
    f.stop();
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.slice(1).every((h) => h === "p1")).toBe(true);
  });

  it("stops asking when the sign-in ends, and goes on from where it was once signed in again", async () => {
    const KEY = "m-ai-a-admin-key";
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const again = async (signIn: () => void) => {
      sessionStorage.setItem(KEY, "ga_cs_first");
      accepted = null;
      asked.length = keys.length = 0;
      frames = [": ready\nid: p4-a\n\n", frame("p5-b", "ev5")];
      const got: string[] = [];
      let opened = 0;
      const f = follow.followEvents("/conversations/events", { onOpen: () => opened++, onEvent: (e: { id: string }) => got.push(e.id) });
      await wait(100);
      expect(got).toEqual(["ev5"]);
      // The session ends: refused once, then nothing is asked while signed out, however long.
      accepted = "ga_cs_second";
      await wait(2000);
      const refused = keys.length;
      expect(f.live()).toBe(false);
      await wait(2500);
      expect(keys.length).toBe(refused);
      // Signed in again: open at once, from the last position, without a reload.
      frames = [": ready\nid: p5-c\n\n", frame("p6-d", "ev6")];
      const before = opened;
      signIn();
      await wait(1500);
      f.stop();
      expect(keys[refused]).toBe("Bearer ga_cs_second");
      expect(asked[refused]).toBe("p5-b");
      expect(opened).toBeGreaterThan(before);
      expect(got).toEqual(["ev5", "ev6"]);
      const stopped = keys.length;
      await wait(1500);
      expect(keys.length).toBe(stopped);
    };
    await again(() => sessionStorage.setItem(KEY, "ga_cs_second"));
    accepted = null;
    sessionStorage.removeItem(KEY);
  }, 20_000);

  it("a stream stopped while signed out never asks again", async () => {
    sessionStorage.setItem("m-ai-a-admin-key", "ga_cs_first");
    accepted = "ga_cs_second";
    keys.length = 0;
    const f = follow.followEvents("/conversations/events");
    await new Promise((r) => setTimeout(r, 100));
    expect(keys).toEqual(["Bearer ga_cs_first"]);
    f.stop();
    sessionStorage.setItem("m-ai-a-admin-key", "ga_cs_second");
    await new Promise((r) => setTimeout(r, 1500));
    expect(keys).toHaveLength(1);
    accepted = null;
    sessionStorage.removeItem("m-ai-a-admin-key");
  });

  it("refused, it ends there for who asked to be told, and says how and with which sign-in", async () => {
    sessionStorage.setItem("m-ai-a-admin-key", "ga_cs_first");
    accepted = "ga_cs_second";
    keys.length = 0;
    const told: unknown[] = [];
    const f = follow.followEvents("/conversations/events", { onRefused: (status: number, credential: string) => told.push(status, credential.includes("ga_cs_first")) });
    await new Promise((r) => setTimeout(r, 100));
    sessionStorage.setItem("m-ai-a-admin-key", "ga_cs_second");
    await new Promise((r) => setTimeout(r, 1500));
    f.stop();
    expect(told).toEqual([401, true]);
    expect(keys).toHaveLength(1);
    accepted = null;
    sessionStorage.removeItem("m-ai-a-admin-key");
  });

  describe("a stream that goes silent or drops", () => {
    let followed: { stop: () => void; live: () => boolean };
    afterEach(() => {
      followed.stop();
      vi.useRealTimers();
      net = "closes";
      rights = null;
      refusal = null;
      (document as unknown as { visibilityState: string }).visibilityState = "visible";
    });
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const start = async (first = [": ready\nid: p1\n\n"]) => {
      vi.useFakeTimers();
      net = "open";
      asked.length = streams.length = 0;
      frames = first;
      const told: string[] = [];
      const f = (followed = follow.followEvents("/conversations/events", {
        onOpen: ({ resumed }: { resumed: boolean }) => told.push(resumed ? "resumed" : "open"),
        onDown: () => told.push("down"),
        onEvent: (e: { id: string }) => told.push(e.id),
      }));
      await pass(10);
      expect(f.live()).toBe(first.length > 0);
      return { f, told };
    };

    it("goes on when a page stands in the server's place for a while, whatever its status", async () => {
      for (const status of [401, 403, 404]) {
        const { f } = await start();
        const refused: number[] = [];
        f.stop();
        const own = (followed = follow.followEvents("/conversations/events", { onRefused: (s: number) => refused.push(s) }));
        await pass(10);
        refusal = { status, by: "page" };
        const n = streams.length;
        streams[n - 1]!.end();
        await pass(10_000);
        expect(own.live()).toBe(false);
        refusal = null;
        await pass(30_000);
        expect(refused, `${status}`).toEqual([]);
        expect(streams.length, `${status}`).toBeGreaterThan(n);
        expect(own.live(), `${status}`).toBe(true);
        own.stop();
        vi.useRealTimers();
      }
    });

    it("ends at once when the server itself refuses it", async () => {
      for (const status of [403, 404]) {
        vi.useFakeTimers();
        asked.length = 0;
        refusal = { status, by: "server" };
        const refused: number[] = [];
        const own = (followed = follow.followEvents("/conversations/events", { onRefused: (s: number) => refused.push(s) }));
        await pass(60_000);
        expect(refused).toEqual([status]);
        expect(asked).toHaveLength(1);
        own.stop();
        vi.useRealTimers();
      }
    });

    it("goes on for the same role and sites; with others anything may have changed, however the last one ended", async () => {
      rights = "a";
      const { told } = await start();
      /** The server closes it after `ms`, its whole minute or not, and it is opened again. */
      const ends = async (ms: number) => {
        const n = streams.length;
        for (let at = 0; at < ms; at += 10_000) {
          streams[n - 1]!.write(": keepalive\n\n");
          await pass(Math.min(10_000, ms - at));
        }
        streams[n - 1]!.end();
        await pass(1500);
        expect(streams).toHaveLength(n + 1);
        return told.at(-1);
      };
      expect(await ends(60_000)).toBe("resumed");
      expect(await ends(20_000)).toBe("resumed");
      // Changed in the last seconds of the minute, after the server looked last: the stream ends as always.
      rights = "b";
      expect(await ends(60_000)).toBe("open");
      expect(await ends(60_000)).toBe("resumed");
      // Changed, and the next one ends before a word of the server: the one after it says so.
      rights = "c";
      frames = [];
      streams.at(-1)!.end();
      await pass(1500);
      expect(told.at(-1)).toBe("resumed");
      frames = [": ready\nid: p1\n\n"];
      await pass(5000);
      streams.at(-1)!.end();
      await pass(1500);
      expect(told.at(-1)).toBe("open");
      // Closed by this side (silent), it goes on from where it was.
      await pass(47_000);
      expect(told.at(-1)).toBe("resumed");
      expect(told.filter((x) => x === "open")).toHaveLength(3);
    });

    it("opened without a word from the server, it is not taken for one that goes on", async () => {
      const { told } = await start([]);
      expect(told).toEqual([]);
      frames = [": ready\nid: p1\n\n"];
      await pass(47_000);
      expect(streams).toHaveLength(2);
      expect(told).toEqual(["open"]);
    });

    it("silent past the server's keep-alives, it is open no more, and is opened again from where it was", async () => {
      const { f, told } = await start();
      // The server's word every 15 s to 20 s keeps it.
      for (let i = 0; i < 6; i++) {
        await pass(20_000);
        streams[0]!.write(": keepalive\n\n");
      }
      await pass(10);
      expect(f.live()).toBe(true);
      expect(streams).toHaveLength(1);
      // Then nothing more, as with the computer asleep or another network.
      await pass(39_000);
      expect(streams).toHaveLength(1);
      await pass(8000);
      expect(streams).toHaveLength(2);
      expect(streams[0]!.closed).toBe(true);
      expect(asked.at(-1)).toBe("p1");
      expect(told).toEqual(["open", "resumed"]);
    });

    it("looked at again or connected again, one silent for 25 s is opened again at once; one heard lately stays", async () => {
      await start();
      await pass(10_000);
      tell("visibilitychange");
      tell("online");
      await pass(10);
      expect(streams).toHaveLength(1);
      await pass(20_000);
      (document as unknown as { visibilityState: string }).visibilityState = "hidden";
      tell("visibilitychange");
      await pass(10);
      expect(streams).toHaveLength(1);
      (document as unknown as { visibilityState: string }).visibilityState = "visible";
      tell("visibilitychange");
      await pass(10);
      expect(streams).toHaveLength(2);
    });

    it("without a network it says so, and opens at once when the network is back, not at the end of its wait", async () => {
      const { f, told } = await start();
      net = "down";
      await pass(47_000);
      expect(told.slice(0, 2)).toEqual(["open", "down"]);
      expect(told).not.toContain("resumed");
      expect(f.live()).toBe(false);
      // The waits grow to half a minute.
      await pass(60_000);
      const tries = asked.length;
      net = "open";
      tell("online");
      await pass(10);
      expect(asked).toHaveLength(tries + 1);
      expect(f.live()).toBe(true);
    });

    it("away for longer than the server goes on from, it says that anything may have been missed", async () => {
      const { f, told } = await start();
      net = "down";
      await pass(5 * 60_000);
      net = "open";
      tell("online");
      await pass(10);
      expect(told.at(-1)).toBe("open");
      f.stop();
      // Stopped: nothing asks again, whatever the browser says.
      const tries = asked.length;
      tell("online");
      tell("visibilitychange");
      await pass(120_000);
      expect(asked).toHaveLength(tries);
      expect(f.live()).toBe(false);
    });

    it("answered without a word for longer than that, it says so too", async () => {
      const { told } = await start();
      frames = [];
      await pass(5 * 60_000);
      expect(streams.length).toBeGreaterThanOrEqual(5);
      expect(told).toEqual(["open"]);
      frames = [": ready\nid: p9\n\n"];
      await pass(47_000);
      expect(told).toEqual(["open", "open"]);
    });
  });
});

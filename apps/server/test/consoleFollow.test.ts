/**
 * The console's stream reader (static/admin/lib/follow.js, 1.0.55): an event written earlier but seen later comes from
 * the server after newer ones, and is handed on once, as is every other (by its own id); one read again after a
 * reconnect is left out, and a reconnect goes on from the last position the server sent. Both are opaque strings. When
 * the sign-in ends (401) it waits, asking nothing, until this tab is signed in again (1.0.56). The browser module runs on
 * a small stand-in for the browser.
 */
import { beforeAll, describe, expect, it } from "vitest";

/** The browser module (plain JavaScript, no types). */
let follow: any;
let frames: string[] = [];
const asked: (string | null)[] = [];
/** The credentials the stream was asked with, and the one the server takes (null: any). */
const keys: (string | undefined)[] = [];
let accepted: string | null = null;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) };
  };
  g.localStorage = storage();
  g.sessionStorage = storage();
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  g.document = { documentElement: {}, visibilityState: "visible", getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  g.window = { addEventListener() {} };
  g.location = { hash: "", pathname: "/admin/", reload() {} };
  // Each opening answers with the frames the test set, then closes.
  g.fetch = async (_url: string, init: { headers?: Record<string, string> } = {}) => {
    asked.push(init.headers?.["last-event-id"] ?? null);
    keys.push(init.headers?.authorization);
    if (accepted && init.headers?.authorization !== `Bearer ${accepted}`) return { ok: false, status: 401, body: null };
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
});

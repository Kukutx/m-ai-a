/**
 * The console's stream reader (static/admin/lib/follow.js, 1.0.55): an event written earlier but seen later comes from
 * the server after newer ones, and is handed on once, as is every other (by its own id); one read again after a
 * reconnect is left out, and a reconnect goes on from the last position the server sent. Both are opaque strings. The
 * browser module runs on a small stand-in for the browser.
 */
import { beforeAll, describe, expect, it } from "vitest";

/** The browser module (plain JavaScript, no types). */
let follow: any;
let frames: string[] = [];
const asked: (string | null)[] = [];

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
});

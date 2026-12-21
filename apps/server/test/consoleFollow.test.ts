/**
 * The console's stream reader (static/admin/lib/follow.js, 1.0.55): an event written earlier but seen later comes from
 * the server after newer ones, and is handed on once, as is every other; one read again after a reconnect is left
 * out. The browser module runs on a small stand-in for the browser.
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

const frame = (id: number) => `id: ${id}\nevent: changed\ndata: ${JSON.stringify({ id })}\n\n`;

describe("the console's stream reader", () => {
  it("hands on an event that comes after newer ones, and each event once", async () => {
    frames = [": ready\nid: 4\n\n", frame(5), frame(7), frame(6), frame(7)];
    const got: number[] = [];
    const f = follow.followEvents("/conversations/events", { onEvent: (e: { id: number }) => got.push(e.id) });
    await new Promise((r) => setTimeout(r, 1500));
    f.stop();
    expect(got.slice(0, 3)).toEqual([5, 7, 6]);
    expect(new Set(got).size).toBe(got.length);
    // Opened again from the newest id read.
    expect(asked.slice(1).every((h) => h === "7")).toBe(true);
  });
});

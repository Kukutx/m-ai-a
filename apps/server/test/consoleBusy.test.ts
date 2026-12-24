/**
 * How often a page of the classic console that waits for a busy server asks it (static/admin/lib/busy.js): one question at
 * a time, further and further apart, at different moments in different tabs, seldom where nobody looks, at once for whoever
 * looks again, and never before the server's own Retry-After. The module runs on a small stand-in for the browser;
 * e2e/console-cookie.spec.js and e2e/sign-in-left.spec.js see the pages that wait in a real one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let busy: any;
let page: EventTarget & { visibilityState: string };

beforeEach(async () => {
  vi.useFakeTimers();
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", new EventTarget());
  busy = await import(new URL("../static/admin/lib/busy.js", import.meta.url).href);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** How long the wait before question `i` takes, in ms; `meanwhile` happens `at` ms into it. */
async function wait(i: number, after: number | null = null, at = 0, meanwhile = () => {}) {
  const from = Date.now();
  let over = 0;
  void busy.nextAsk(i, after).then(() => (over = Date.now() - from));
  if (at) await vi.advanceTimersByTimeAsync(at);
  meanwhile();
  await vi.advanceTimersByTimeAsync(200_000);
  return over;
}
const look = () => void window.dispatchEvent(new Event("focus"));

describe("a page that waits for a busy server", () => {
  it("asks soon at first, then every 15 seconds or so, and not at the same moment as another", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    expect([await wait(0), await wait(1), await wait(2), await wait(3), await wait(4), await wait(5), await wait(50)]).toEqual([600, 1500, 3000, 5000, 10_000, 15_000, 15_000]);
    vi.mocked(Math.random).mockReturnValue(0);
    expect(await wait(9)).toBe(11_250);
    vi.mocked(Math.random).mockReturnValue(0.99);
    expect(await wait(9)).toBeGreaterThan(18_000);
  });

  it("asks once a minute while nobody can see it, and at once when it is looked at", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    page.visibilityState = "hidden";
    expect(await wait(9)).toBe(60_000);
    const seen = () => {
      page.visibilityState = "visible";
      page.dispatchEvent(new Event("visibilitychange"));
    };
    expect(await wait(9, null, 30_000, seen)).toBe(30_000);
  });

  it("looked at again and again, asks no more often than every two seconds", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    expect(await wait(9, null, 500, look)).toBe(2000);
    expect(await wait(9, null, 7000, look)).toBe(7000);
  });

  it("never asks before the server said it may, up to a minute, also when it is looked at", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    expect(await wait(0, 30)).toBe(30_000);
    expect(await wait(0, 30, 5000, look)).toBe(30_000);
    expect(await wait(0, 3600)).toBe(60_000);
  });

  it("asks as soon as before when the computer's clock is set back while it waits", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const from = performance.now();
    let over = 0;
    void busy.nextAsk(9).then(() => (over = performance.now() - from));
    await vi.advanceTimersByTimeAsync(5000);
    vi.setSystemTime(Date.now() - 3_600_000);
    look();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(over).toBe(5000);
  });

  it("asks a read again after a page with 503 and after any 508, never after a 503 in JSON, which is an answer", async () => {
    const asked = async (status: number, type: string) => {
      const fetch = vi.fn(async () => new Response("{}", { status, headers: { "content-type": type } }));
      vi.stubGlobal("fetch", fetch);
      const answer = busy.fetchRead("/x");
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await answer).status).toBe(status);
      return fetch.mock.calls.length;
    };
    expect([await asked(503, "text/html"), await asked(508, "text/html"), await asked(508, "application/json"), await asked(503, "application/json"), await asked(404, "text/html")]).toEqual([4, 4, 4, 1, 1]);
  });

  it("reads Retry-After in seconds or as a date", () => {
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const said = (value: string | null) => busy.retryAfter({ headers: { get: () => value } });
    expect([said("20"), said("Thu, 01 Jan 2026 00:00:40 GMT"), said("Thu, 01 Jan 2025 00:00:40 GMT"), said("soon"), said(null), busy.retryAfter(null)]).toEqual([20, 40, null, null, null, null]);
  });
});

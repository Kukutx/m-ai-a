// @vitest-environment happy-dom
/**
 * The number of requests waiting on the menu's Inbox entry (static/admin/lib/waiting.js): it changes in its place, so a
 * press that began on it still opens the Inbox. The browser gives a press to what was pressed only while it is there.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = { waiting: 3 };
vi.mock("../static/admin/lib/auth.js", () => ({ me: { id: "user_1", tenantId: "org_1", type: "user" }, allowed: () => true }));
vi.mock("../static/admin/lib/alerts.js", () => ({ alertsOn: () => false, answers: () => true, onScreen: async () => false, openAlert() {}, requestHash: () => "", showAlert: async () => {}, whose: () => "mine" }));
vi.mock("../static/admin/lib/follow.js", () => ({ signedInAgain: () => new Promise(() => {}), followEvents: () => ({ live: () => true, stop() {} }) }));
vi.mock("../static/admin/lib/ui.js", async (original) => ({
  ...(await original<object>()),
  signedInHere: () => true,
  api: async () => ({ items: Array.from({ length: world.waiting }, (_, i) => ({ id: `conv_${i}` })), nextCursor: null }),
}));

let tab: { watchWaiting: () => void; stopWaiting: () => void; checkWaitingNow: () => unknown };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 9) });
  localStorage.clear();
  localStorage.setItem("m-ai-a-admin-lang", "en");
  document.body.innerHTML = '<nav class="nav"><a class="nav-item" data-view="inbox" href="#/inbox"><span>Inbox</span></a></nav>';
  // @ts-expect-error plain browser module without types
  tab = await import("../static/admin/lib/waiting.js");
});
afterEach(() => {
  tab.stopWaiting();
  vi.useRealTimers();
});

const number = () => document.querySelector<HTMLElement>(".nav-count");
const shows = async (n: number) => {
  world.waiting = n;
  await pass(3000);
  void tab.checkWaitingNow();
  await pass(100);
};

it("changes in its place, with nobody waiting too, and what was pressed stays", async () => {
  world.waiting = 0;
  tab.watchWaiting();
  await pass(100);
  expect(number()).toBeNull();
  await shows(3);
  const [badge, pressed] = [number()!, number()!.firstElementChild!];
  expect([badge.hidden, badge.textContent]).toEqual([false, "33 requests waiting"]);
  for (const [n, short, whole] of [[4, "4", "4 requests waiting"], [1, "1", "1 request waiting"], [0, "", ""], [120, "99+", "120 requests waiting"]] as const) {
    await shows(n);
    expect(document.querySelectorAll(".nav-count")).toHaveLength(1);
    expect(number()).toBe(badge);
    expect(badge.contains(pressed)).toBe(true);
    expect(badge.hidden).toBe(n === 0);
    expect([...badge.children].map((x) => x.textContent)).toEqual([short, whole]);
  }
});

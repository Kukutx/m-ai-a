/**
 * The e-mail reminder's console side (static/admin/lib/reminders.js, 1.0.55): what a person has seen of a conversation
 * is told to the server only while the page is in front of them (the tab shown and the window focused), when it moves
 * forward, and not once the page is gone; the switch is off until the person turns it on, disabled and saying why
 * without the server's e-mail, and not shown where an administrator turned reminders off. The browser modules run on a
 * small stand-in for the browser, in English.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Just enough of a DOM element for the console's h() helper. */
class El {
  tagName: string;
  children: (El | string)[] = [];
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} };
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  className = "";
  hidden = false;
  value = "";
  isConnected = true;
  private own: string | null = null;
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  get textContent(): string {
    return this.own ?? this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
  }
  set textContent(v: string) {
    this.own = String(v);
    this.children = [];
  }
  append(...c: (El | string)[]) {
    this.children.push(...c);
  }
  prepend(...c: (El | string)[]) {
    this.children.unshift(...c);
  }
  replaceChildren(...c: (El | string)[]) {
    this.children = c;
  }
  remove() {}
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  hasAttribute(k: string) {
    return k in this.attrs;
  }
  removeAttribute(k: string) {
    delete this.attrs[k];
  }
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() {
    return true;
  }
  showModal() {}
  close() {}
  contains() {
    return false;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  focus() {}
}


type Sent = { method: string; url: string; body: any };
let sent: Sent[] = [];
let reminders: Record<string, unknown> = {};
let focused = true;
const listeners: Record<string, (() => void)[]> = {};
const fire = (type: string) => (listeners[type] ?? []).forEach((f) => f());
const tick = () => new Promise((r) => setTimeout(r, 0));
let mod: any;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  const on = (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn);
  const off = (type: string, fn: () => void) => void (listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn));
  g.HTMLElement = El;
  g.Event = class {};
  g.document = {
    documentElement: new El("html"),
    body: new El("body"),
    head: new El("head"),
    visibilityState: "visible",
    hasFocus: () => focused,
    createElement: (tag: string) => new El(tag),
    createElementNS: (_ns: string, tag: string) => new El(tag),
    createTextNode: (t: string) => t,
    getElementById: () => new El("div"),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: on,
    removeEventListener: off,
    dispatchEvent: () => true,
  };
  g.window = { addEventListener: (t: string, f: () => void) => on(`window:${t}`, f), removeEventListener: (t: string, f: () => void) => off(`window:${t}`, f), matchMedia: () => ({ matches: false, addEventListener() {} }) };
  g.localStorage = storage();
  g.sessionStorage = storage();
  g.location = { hash: "#/inbox", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  (g.sessionStorage as { setItem: (k: string, v: string) => void }).setItem("m-ai-a-admin-key", "ga_cs_test");
  g.fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    const path = String(url).split("?")[0];
    const method = init.method ?? "GET";
    if (path !== "/v1/admin/me") sent.push({ method, url: path, body: init.body ? JSON.parse(init.body) : null });
    const body =
      path === "/v1/admin/me"
        ? { type: "user", id: "usr_1", name: "Anna", role: "agent", permissions: ["conversations:read", "conversations:reply"], tenantId: "ten_1", brand: {} }
        : path === "/v1/admin/me/reminders"
          ? method === "PUT"
            ? { ...reminders, on: JSON.parse(init.body ?? "{}").on }
            : reminders
          : path === "/v1/admin/me/reads"
            ? { read: true }
            : { items: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: new Map() };
  };
  // @ts-expect-error plain browser module without types
  const auth = await import("../static/admin/lib/auth.js");
  await auth.signedIn();
  // @ts-expect-error plain browser module without types
  mod = await import("../static/admin/lib/reminders.js");
});

beforeEach(() => {
  sent = [];
  focused = true;
  (globalThis as any).document.visibilityState = "visible";
});

const reads = () => sent.filter((s) => s.url === "/v1/admin/me/reads").map((s) => s.body);

describe("console: what a person has seen of a conversation", () => {
  it("is the newest thing the page shows: a message, or the request or its hand-back when later", () => {
    const conv = { handoffRequestedAt: "2026-12-21T10:00:00.000Z", handoffReleasedAt: null };
    expect(mod.readPosition(conv, [{ createdAt: "2026-12-21T09:58:00.000Z" }])).toBe("2026-12-21T10:00:00.000Z");
    expect(mod.readPosition(conv, [{ createdAt: "2026-12-21T09:58:00.000Z" }, { createdAt: "2026-12-21T10:03:00.123Z" }])).toBe("2026-12-21T10:03:00.123Z");
    expect(mod.readPosition({ ...conv, handoffReleasedAt: "2026-12-21T10:05:00.000Z" }, [{ createdAt: "2026-12-21T10:03:00.000Z" }])).toBe("2026-12-21T10:05:00.000Z");
    // Passed to this person after the last message, and a note of a colleague after that (1.0.58).
    expect(mod.readPosition({ ...conv, passed: { at: "2026-12-21T10:06:00.000Z" } }, [{ createdAt: "2026-12-21T10:03:00.000Z" }])).toBe("2026-12-21T10:06:00.000Z");
    expect(mod.readPosition({ ...conv, passed: { at: "2026-12-21T10:06:00.000Z" } }, [], [{ createdAt: "2026-12-21T10:07:00.000Z" }])).toBe("2026-12-21T10:07:00.000Z");
    expect(mod.readPosition({}, [])).toBeNull();
  });

  it("is sent only while the page is in front of the person, once they come back to it, and only forward", async () => {
    const marker = mod.readMarker("conv_1");
    // The tab in the background: kept.
    (globalThis as any).document.visibilityState = "hidden";
    marker.mark("2026-12-21T10:00:00.000Z");
    // Shown, but another window has the focus: still kept.
    (globalThis as any).document.visibilityState = "visible";
    focused = false;
    fire("visibilitychange");
    await tick();
    expect(reads()).toEqual([]);
    // Back to it: sent.
    focused = true;
    fire("window:focus");
    await tick();
    expect(reads()).toEqual([{ conversationId: "conv_1", at: "2026-12-21T10:00:00.000Z" }]);
    // The same again, or older: not sent; newer: sent.
    marker.mark("2026-12-21T10:00:00.000Z");
    marker.mark("2026-12-21T09:00:00.000Z");
    marker.mark("2026-12-21T10:01:00.000Z");
    await tick();
    expect(reads().map((r) => r.at)).toEqual(["2026-12-21T10:00:00.000Z", "2026-12-21T10:01:00.000Z"]);
  });

  it("is not sent once the page is gone", async () => {
    let open = true;
    const marker = mod.readMarker("conv_2", () => open);
    (globalThis as any).document.visibilityState = "hidden";
    marker.mark("2026-12-21T11:00:00.000Z");
    open = false;
    (globalThis as any).document.visibilityState = "visible";
    fire("visibilitychange");
    marker.mark("2026-12-21T11:01:00.000Z");
    await tick();
    expect(reads()).toEqual([]);
  });
});

describe("console: the e-mail reminder's switch", () => {
  const input = (box: El) => {
    const find = (e: El | string): El | null => (typeof e === "string" ? null : e.tagName === "INPUT" ? e : e.children.map(find).find(Boolean) ?? null);
    return find(box)! as El & { checked: boolean; disabled: boolean; onchange: () => Promise<void> };
  };

  it("is off until the person turns it on, with the console's language", async () => {
    reminders = { available: true, reason: null, on: false, minutes: 5, answers: true };
    const box = mod.reminderSwitch();
    await tick();
    await tick();
    expect(box.hidden).toBe(false);
    expect(input(box).checked).toBe(false);
    expect(input(box).disabled).toBe(false);
    expect(box.textContent).toContain("has waited 5 minutes");
    input(box).checked = true;
    await input(box).onchange();
    expect(sent.find((s) => s.method === "PUT")).toMatchObject({ url: "/v1/admin/me/reminders", body: { on: true, language: "en" } });
    expect(input(box).checked).toBe(true);
    expect(box.textContent).toContain("E-mail reminder on.");
  });

  it("is disabled, saying why, where the server sends no e-mail; not shown where an administrator turned reminders off", async () => {
    reminders = { available: false, reason: "mail_off", on: true, minutes: 5, answers: true };
    const box = mod.reminderSwitch({ card: true });
    await tick();
    await tick();
    expect(box.hidden).toBe(false);
    expect(input(box).disabled).toBe(true);
    expect(input(box).checked).toBe(false);
    expect(box.textContent).toContain("this server sends no e-mail");

    reminders = { available: false, reason: "reminders_off", on: false, minutes: 0, answers: true };
    const gone = mod.reminderSwitch();
    await tick();
    await tick();
    expect(gone.hidden).toBe(true);

    reminders = { available: true, reason: null, on: false, minutes: 5, answers: false };
    const notMine = mod.reminderSwitch();
    await tick();
    await tick();
    expect(notMine.hidden).toBe(true);
  });
});

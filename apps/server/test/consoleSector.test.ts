/**
 * Console (1.0.55): the organization's sector in Settings (saved alone with PATCH /settings), the ready-made quick
 * replies described by it, the phone examples in the console's language, and the zone a new schedule of operator hours
 * starts in when the browser says UTC. The console modules run on a small stand-in for the browser's DOM.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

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
  listeners: Record<string, (e: unknown) => unknown> = {};
  addEventListener(type: string, fn: (e: unknown) => unknown) {
    this.listeners[type] = fn;
  }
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


const sent: { method: string; path: string; body: unknown }[] = [];
const answers: Record<string, unknown> = {};
type Mod = Record<string, (...a: never[]) => unknown>;
let settings: Mod;
let replies: Mod;
let hours: Mod;
let ui: Mod;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  g.HTMLElement = El;
  g.Event = class {};
  g.document = {
    documentElement: new El("html"),
    body: new El("body"),
    head: new El("head"),
    visibilityState: "visible",
    createElement: (tag: string) => new El(tag),
    createElementNS: (_ns: string, tag: string) => new El(tag),
    createTextNode: (t: string) => t,
    getElementById: () => new El("div"),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    dispatchEvent: () => true,
  };
  g.window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  g.localStorage = storage();
  g.sessionStorage = storage();
  g.location = { hash: "#/account", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  (g.sessionStorage as { setItem: (k: string, v: string) => void }).setItem("m-ai-a-admin-key", "ga_cs_test");
  g.fetch = async (url: string, init?: { method?: string; body?: string }) => {
    const path = String(url).split("?")[0];
    if (path !== "/v1/admin/me") sent.push({ method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(init.body) : null });
    const body = path === "/v1/admin/me" ? { type: "user", id: "usr_1", name: "Anna", role: "owner", permissions: ["security:manage", "config:write"], tenantId: "ten_1", brand: {} } : (answers[path] ?? {});
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  // @ts-expect-error plain browser module without types
  const auth = await import("../static/admin/lib/auth.js");
  await auth.signedIn();
  // @ts-expect-error plain browser module without types
  settings = await import("../static/admin/views/settings.js");
  // @ts-expect-error plain browser module without types
  replies = await import("../static/admin/views/replies.js");
  // @ts-expect-error plain browser module without types
  hours = await import("../static/admin/views/hours.js");
  // @ts-expect-error plain browser module without types
  ui = await import("../static/admin/lib/ui.js");
});

const find = (el: El, tag: string): El | null => {
  if (el.tagName === tag.toUpperCase()) return el;
  for (const c of el.children) if (typeof c !== "string") { const f = find(c, tag); if (f) return f; }
  return null;
};

describe("organization sector in Settings", () => {
  it("shows the saved sector and sends only it", async () => {
    const card = (settings.sectorCard as (st: unknown) => El)({ sector: "public" });
    expect(card.textContent).toContain("Type of organization");
    const select = find(card, "select")!;
    expect(select.value).toBe("public");
    expect(select.children.map((o) => (o as El).attrs.value ?? (o as unknown as { value: string }).value)).toHaveLength(2);
    select.value = "general";
    const form = find(card, "form")!;
    sent.length = 0;
    answers["/v1/admin/settings"] = { sector: "general" };
    await form.listeners.submit!({ preventDefault() {}, currentTarget: form, submitter: null });
    expect(sent).toEqual([{ method: "PATCH", path: "/v1/admin/settings", body: { sector: "general" } }]);
  });

  it("starts a new organization (or an older server's answer) on the general wording", () => {
    expect(find((settings.sectorCard as (st: unknown) => El)({}), "select")!.value).toBe("general");
    expect(Object.keys((settings.SECTORS as () => Record<string, string>)())).toEqual(["general", "public"]);
  });
});

describe("ready-made quick replies by sector", () => {
  const text = (s: string | null | undefined) => (replies.examplesText as (s: unknown) => string)(s);
  it("says «for a public office» only to a public administration, as before 1.0.55", () => {
    expect(text("public")).toBe("Seven short replies for a public office: greeting, checking, an appointment, no personal data in chat, closing. Change them as you like.");
    expect(text("general")).toBe("Seven short replies: greeting, checking, an appointment, no personal data in chat, closing. Change them as you like.");
    // The sector could not be read (an older server): the neutral words.
    expect(text(undefined)).not.toContain("public office");
  });
});

describe("phone examples in the console's language", () => {
  const catalog = (lang: string) => JSON.parse(readFileSync(join(import.meta.dirname, "..", "static", "admin", "i18n", `${lang}.json`), "utf8")) as Record<string, string>;
  it("is each catalog's own number, never one country's for everyone", () => {
    // The stand-in runs in English: the example is the catalog key; the other languages give their own.
    const example = ui.phoneExample as (prefix?: boolean) => string;
    expect([example(), example(true)]).toEqual(["+1 202 555 0100", "+1…"]);
    expect(catalog("it")[example()]).toBe("+39 06 1234 5678");
    expect(catalog("zh")[example()]).toBe("+86 10 1234 5678");
  });
  it("is what the phone fields show, not a number written in the page", () => {
    const views = join(import.meta.dirname, "..", "static", "admin", "views");
    for (const f of ["assistants.js", "channels.js"]) {
      const src = readFileSync(join(views, f), "utf8");
      expect(src, f).not.toMatch(/placeholder:[^\n]*"\+\d/);
      expect(src, f).toContain("phoneExample(");
    }
  });
});

describe("operator hours: the zone a new schedule starts in", () => {
  const start = (viewer: string, org: string | null) => (hours.startZone as (v: string, o: string | null) => string)(viewer, org);
  const team = (list: unknown) => (hours.teamZone as (l: unknown) => string | null)(list);
  it("is the browser's, else the organization's own, Europe/Rome only without one", () => {
    expect(start("Asia/Tokyo", "America/New_York")).toBe("Asia/Tokyo");
    expect(start("UTC", "America/New_York")).toBe("America/New_York");
    expect(start("UTC", null)).toBe("Europe/Rome");
  });
  it("takes the organization's zone from most of its assistants, the first by name on a tie", () => {
    const a = (timeZone: string | null) => ({ style: { timeZone } });
    expect(team([a("America/New_York"), a("Europe/Madrid"), a("Europe/Madrid"), a(null), a("  ")])).toBe("Europe/Madrid");
    expect(team([a("Europe/Madrid"), a("Europe/Berlin")])).toBe("Europe/Berlin");
    expect(team([a(null), {}])).toBeNull();
    expect(team(null)).toBeNull();
  });
  it("keeps a saved schedule's zone whatever the browser says", () => {
    const state = (hours.stateOf as (h: unknown, o: string | null) => { timeZone: string })({ timeZone: "Asia/Tokyo", weekly: {}, exceptions: [] }, "America/New_York");
    expect(state.timeZone).toBe("Asia/Tokyo");
  });
});

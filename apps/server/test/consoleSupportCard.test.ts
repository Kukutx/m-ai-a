/**
 * Console: the Settings card «What the provider can see and when» (support access). Without the provider's legal name
 * each sentence keeps its own wording («Managed by the provider», never «Managed by The provider»); a part left out is
 * never printed as "null"; on a phone its tables become cards, each value with its label; and an answer the card cannot
 * read shows as an error on the card, never as an unhandled rejection. The console modules run on a small stand-in for
 * the browser's DOM, in English.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";

/** Just enough of a DOM element for the console's h() helper and this card. */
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
  disabled = false;
  id = "";
  isConnected = true;
  removed = false;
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
  /** As the browser does: what is not a node is added as its text, null as "null". */
  private nodes(c: unknown[]) {
    return c.map((x) => (x instanceof El || typeof x === "string" ? x : String(x)));
  }
  append(...c: unknown[]) {
    this.children.push(...this.nodes(c));
  }
  prepend(...c: unknown[]) {
    this.children.unshift(...this.nodes(c));
  }
  replaceChildren(...c: unknown[]) {
    this.own = null;
    this.children = this.nodes(c);
  }
  remove() {
    this.removed = true;
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
    if (k === "hidden") this.hidden = true;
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

/** Every element under `el` (itself included) that `pick` accepts. */
const all = (el: El, pick: (e: El) => boolean): El[] => [...(pick(el) ? [el] : []), ...el.children.flatMap((c) => (c instanceof El ? all(c, pick) : []))];

const SET_AT = "2026-12-19T21:25:00.000Z";
const grant = (over: Record<string, unknown> = {}) => ({
  id: "sgr_1",
  operator: { id: "usr_op", name: "Operator One" },
  scope: "write",
  sites: null,
  hours: 24,
  reason: "Update the knowledge sources",
  ticket: null,
  status: "active",
  approvedBy: "management",
  management: { setBy: "Operator Two", setAt: SET_AT },
  decidedBy: null,
  requestedAt: "2026-12-21T21:25:00.000Z",
  expiresAt: "2026-12-22T21:25:00.000Z",
  openSessions: 0,
  extension: null,
  ...over,
});
const overview = (over: Record<string, unknown> = {}) => ({
  available: true,
  provider: { legalName: null, hostingProvider: null, hostingCountry: null, privacyContact: null, securityContact: null },
  policy: { mode: "owner_approves", standingUntil: null },
  pending: [],
  active: [grant()],
  operators: [],
  management: { mode: "managed", setBy: "Operator Two", setAt: SET_AT, paused: null },
  ...over,
});

let answers: Record<string, () => unknown> = {};
let supportCard: () => El;
const rejections: unknown[] = [];
const onRejection = (r: unknown) => void rejections.push(r);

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
  g.location = { hash: "#/settings", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  (g.sessionStorage as { setItem: (k: string, v: string) => void }).setItem("m-ai-a-admin-key", "ga_cs_test");
  g.fetch = async (url: string) => {
    const path = String(url).split("?")[0]!;
    const body = path === "/v1/admin/me" ? { type: "user", id: "usr_1", name: "Anna", role: "owner", permissions: ["config:read", "config:write"], tenantId: "ten_1", brand: {} } : (answers[path]?.() ?? {});
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  // @ts-expect-error plain browser module without types
  const auth = await import("../static/admin/lib/auth.js");
  await auth.signedIn();
  // @ts-expect-error plain browser module without types
  ({ supportCard } = await import("../static/admin/views/supportAccess.js"));
  process.on("unhandledRejection", onRejection);
});
afterEach(() => {
  answers = {};
});

/** The card once its two answers are in. */
async function shown(view: unknown, items: unknown[]): Promise<El> {
  answers = { "/v1/admin/support": () => view, "/v1/admin/support/grants": () => ({ items }) };
  const card = supportCard();
  for (let i = 0; i < 50 && !card.children.length && !card.removed; i++) await new Promise((r) => setTimeout(r, 0));
  return card;
}

describe("the support access card on Settings", () => {
  it("names the provider in words that fit when its legal name is not set, and prints no left-out part", async () => {
    const card = await shown(overview({ management: { mode: "managed", setBy: "Operator Two", setAt: SET_AT, paused: { at: SET_AT, by: "owner@example.org" } } }), [grant({ status: "revoked" })]);
    const text = card.textContent;
    expect(text).toContain("Without asking, the provider sees only this organization's name, status, sites and figures.");
    expect(text).toContain("Managed by the provider");
    expect(text).toContain("The provider manages this organization: its operators enter this console without asking each time.");
    expect(text).not.toMatch(/(by|asking,|of) The provider/);
    expect(card.children.filter((c) => !(c instanceof El))).toEqual([]);
    expect(text).not.toMatch(/\b(null|undefined)\b/);
  });

  it("uses the provider's legal name where it is set", async () => {
    const card = await shown(overview({ provider: { legalName: "Provider Example", hostingProvider: null, hostingCountry: null, privacyContact: null, securityContact: null } }), []);
    const text = card.textContent;
    expect(text).toContain("Without asking, Provider Example sees only");
    expect(text).toContain("Managed by Provider Example");
    expect(text).toContain("Provider Example manages this organization");
  });

  it("lays its tables out as cards on a phone, each value with its label", async () => {
    const card = await shown(overview(), [grant(), grant({ id: "sgr_2", status: "ended", approvedBy: "owner", management: null, decidedBy: { id: "usr_1", name: "Anna" } })]);
    const tables = all(card, (e) => e.tagName === "TABLE");
    expect(tables).toHaveLength(2);
    for (const t of tables) {
      expect(t.className.split(" ")).toContain("stacked");
      const cells = all(t, (e) => e.tagName === "TD");
      expect(cells.length).toBeGreaterThan(0);
      // Every value names its column; the action cell is the console's row of buttons.
      for (const td of cells) expect(td.attrs["data-label"] || td.className.split(" ").includes("row")).toBeTruthy();
    }
  });

  it("shows an answer it cannot read as an error on the card, never as an unhandled rejection", async () => {
    const before = rejections.length;
    const card = await shown({}, []);
    await new Promise((r) => setTimeout(r, 10));
    expect(card.hidden).toBe(false);
    expect(all(card, (e) => e.attrs.role === "alert")).toHaveLength(1);
    expect(rejections.length).toBe(before);
  });
});

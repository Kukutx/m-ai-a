/**
 * Console, Channels (1.0.52): the connection form's settings, drawn from an adapter's real field list. A required
 * setting shows "*" after its name, and an error about it names the field without the marker («Provider address: …»,
 * not «Provider address *: …»); a field folded under «Advanced settings» is opened and focused. The console modules run
 * on a small stand-in for the browser's DOM, in English.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { adapterInfo, adapterOf } from "../src/channels/adapters/index.js";

/** Just enough of a DOM element for the console's h() helper, its error marks and folds. */
class El {
  tagName: string;
  children: (El | string)[] = [];
  parentElement: El | null = null;
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} };
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  className = "";
  hidden = false;
  open = false;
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
  private adopt(c: (El | string)[]) {
    for (const x of c) if (x instanceof El) x.parentElement = this;
    return c;
  }
  append(...c: (El | string)[]) {
    this.children.push(...this.adopt(c));
  }
  prepend(...c: (El | string)[]) {
    this.children.unshift(...this.adopt(c));
  }
  replaceChildren(...c: (El | string)[]) {
    this.children = this.adopt(c);
  }
  after() {}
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
  /** Every element under this one. */
  all(): El[] {
    return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all()] : []));
  }
  contains(el: El) {
    for (let p: El | null = el; p; p = p.parentElement) if (p === this) return true;
    return false;
  }
  /** Tag names only (`details`). */
  closest(tag: string) {
    for (let p: El | null = this; p; p = p.parentElement) if (p.tagName === tag.toUpperCase()) return p;
    return null;
  }
  querySelector() {
    return null;
  }
  /** `[name]` and `[data-error-id]` only. */
  querySelectorAll(q: string) {
    if (q === "[name]") return this.all().filter((e) => "name" in e.attrs);
    if (q === "[data-error-id]") return this.all().filter((e) => e.dataset.errorId);
    return [];
  }
  focus() {
    (globalThis as { document: { activeElement: unknown } }).document.activeElement = this;
  }
}

type Rows = { rows: (El | null)[]; inputs: Map<{ name: string }, El> };
let settingRows: (adapter: unknown, c: unknown, write: boolean) => Rows;
let deliveryLine: (items: unknown[], opts?: { retry?: (o: unknown) => El; stopped?: boolean }) => El | null;
let errorNotice: (err: unknown, form: unknown) => El;
let ApiError: new (status: number, body: unknown) => Error;
const doc = { activeElement: null as unknown };

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  g.HTMLElement = El;
  g.Event = class {};
  g.document = Object.assign(doc, {
    documentElement: new El("html"),
    body: new El("body"),
    head: new El("head"),
    visibilityState: "visible",
    createElement: (tag: string) => new El(tag),
    createElementNS: (_ns: string, tag: string) => new El(tag),
    createTextNode: (t: string) => t,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  });
  g.window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  g.localStorage = storage();
  g.sessionStorage = storage();
  g.location = { hash: "#/channels", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  // @ts-expect-error plain browser module without types
  ({ settingRows, deliveryLine } = await import("../static/admin/views/channels.js"));
  // @ts-expect-error plain browser module without types
  ({ errorNotice, ApiError } = await import("../static/admin/lib/ui.js"));
});

describe("console: channel settings", () => {
  it("offers «Try again» for a text the provider did not take, and not while the person asks for no more messages", () => {
    const failed = [{ id: "out_1", state: "failed", error: "HTTP 403: Forbidden: bot was blocked by the user", expiresAt: null }];
    const button = new El("button");
    const retry = () => button;
    const offered = (line: El | null) => !!line && line.all().includes(button);
    expect(offered(deliveryLine(failed, { retry }))).toBe(true);
    const stopped = deliveryLine(failed, { retry, stopped: true })!;
    expect(offered(stopped)).toBe(false);
    expect(stopped.textContent).toContain("asked for no more messages");
    // The provider's own words stay under the technical details.
    expect(stopped.textContent).toContain("bot was blocked by the user");
  });

  it("marks a required setting with * and names it without the mark in an error, opening the fold it is in", () => {
    // The Telegram form as the console draws it from GET /channels/adapters, for someone who may change it.
    const telegram = JSON.parse(JSON.stringify(adapterInfo(adapterOf("telegram")!)));
    const { rows, inputs } = settingRows(telegram, null, true);
    const form = new El("form");
    form.append(...rows.filter((r): r is El => r !== null));
    const input = (name: string) => [...inputs].find(([f]) => f.name === name)![1];
    // Each control's name for error texts has no marker; the label people see has it where the field is required.
    const named = form.all().filter((e) => e.dataset.label);
    expect(named.map((e) => e.dataset.label)).toEqual(expect.arrayContaining(["Bot token", "Provider address", "Answer in groups"]));
    for (const e of named) expect(e.dataset.label, e.attrs.name).not.toMatch(/\*\s*$/);
    expect(input("apiBaseUrl").parentElement!.textContent).toMatch(/^Provider address \*/);
    expect(input("botToken").parentElement!.textContent).toMatch(/^Bot token \*/);
    const fold = input("apiBaseUrl").closest("details")!;
    expect(fold.open).toBe(false);
    const err = new ApiError(400, {
      error: { code: "bad_request", message: "invalid settings", details: [{ path: "settings.apiBaseUrl", code: "custom", reason: "channel_credentials", message: "an address without a user name or password" }] },
    });
    const text = errorNotice(err, form).textContent;
    expect(text).toContain("Provider address: write the address without a user name or password.");
    expect(text).not.toContain("*");
    // The field the error names is under «Advanced settings»: opened, and the focus is on it.
    expect(fold.open).toBe(true);
    expect(doc.activeElement).toBe(input("apiBaseUrl"));
    expect(input("apiBaseUrl").getAttribute("aria-invalid")).toBe("true");
  });
});

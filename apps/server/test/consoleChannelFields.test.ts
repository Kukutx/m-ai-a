/**
 * Console, Channels (1.0.51): a required setting shows "*" after its name, and an error about it names the field
 * without the marker («Provider address: …», not «Provider address *: …»). The console modules run on a small
 * stand-in for the browser's DOM, in English.
 */
import { beforeAll, describe, expect, it } from "vitest";

/** Just enough of a DOM element for the console's h() helper and its error marks. */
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

let settingField: (label: string, input: El, hint: unknown, required: boolean) => El;
let errorNotice: (err: unknown, form: unknown) => El;
let ApiError: new (status: number, body: unknown) => Error;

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
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  g.window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  g.localStorage = storage();
  g.sessionStorage = storage();
  g.location = { hash: "#/channels", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  // @ts-expect-error plain browser module without types
  ({ settingField } = await import("../static/admin/views/channels.js"));
  // @ts-expect-error plain browser module without types
  ({ errorNotice, ApiError } = await import("../static/admin/lib/ui.js"));
});

describe("console: channel settings", () => {
  it("marks a required setting with * and names it without the mark in an error about it", () => {
    const input = new El("input");
    input.setAttribute("name", "settings.apiBaseUrl");
    const label = settingField("Provider address", input, null, true);
    expect(label.textContent).toBe("Provider address *");
    expect(settingField("Bot token", new El("input"), null, false).textContent).toBe("Bot token");
    const form = { querySelectorAll: (q: string) => (q === "[name]" ? [input] : []), contains: () => false };
    const err = new ApiError(400, {
      error: { code: "bad_request", message: "invalid settings", details: [{ path: "settings.apiBaseUrl", code: "custom", reason: "channel_credentials", message: "an address without a user name or password" }] },
    });
    const text = errorNotice(err, form).textContent;
    expect(text).toContain("Provider address: write the address without a user name or password.");
    expect(text).not.toContain("*");
  });
});

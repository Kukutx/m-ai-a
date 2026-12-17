/**
 * Console, Channels (1.0.52): the connection form's settings, drawn from an adapter's real field list. A required
 * setting says so on its control (1.0.55: no "*" in its label, as in every console form), and an error about it names
 * the field by its name («Provider address: …»); a field folded under «Advanced settings» is opened and focused. The console modules run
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

type Rows = { rows: (El | null)[]; inputs: Map<{ name: string }, El>; markSaved: (c: unknown) => void };
let settingRows: (adapter: unknown, c: unknown, write: boolean) => Rows;
let deliveryLine: (items: unknown[], opts?: { retry?: (o: unknown) => El; stopped?: boolean; sent?: boolean }) => El | null;
let lastErrorLine: (c: unknown) => El | null;
let windowBar: (provider: string, w: unknown, counts: { kept: number; failed: number }) => El | null;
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
  ({ settingRows, deliveryLine, lastErrorLine, windowBar } = await import("../static/admin/views/channels.js"));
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

  it("keeps the «Where to find it» link under a saved secret, and says «Saved» again after a save", () => {
    const telegram = JSON.parse(JSON.stringify(adapterInfo(adapterOf("telegram")!)));
    const hintOf = (input: El) => input.parentElement!.children.find((x): x is El => x instanceof El && x.className === "hint")!;
    const saved = settingRows(telegram, { provider: "telegram", settings: {}, secrets: { botToken: true }, missing: [] }, true);
    const token = [...saved.inputs].find(([f]) => f.name === "botToken")![1];
    const hint = hintOf(token);
    // Texts and elements only: a list among them would be printed as text, a link as its address.
    expect(hint.children.every((x) => typeof x === "string" || x instanceof El)).toBe(true);
    expect(hint.textContent).toMatch(/^Saved: leave empty to keep it\. From @BotFather/);
    expect(hint.all().find((e) => e.tagName === "A")!.attrs.href).toMatch(/^https:\/\/core\.telegram\.org\//);
    expect(token.attrs.placeholder).toBe("••••••••");
    // Nothing saved yet; once a save stored the token, its emptied box says it is saved.
    const fresh = settingRows(telegram, null, true);
    const box = [...fresh.inputs].find(([f]) => f.name === "botToken")![1];
    const mark = hintOf(box).children[0] as El;
    expect(mark.hidden).toBe(true);
    fresh.markSaved({ secrets: { botToken: true } });
    expect(mark.hidden).toBe(false);
    expect(box.attrs.placeholder).toBe("••••••••");
  });

  it("shows a value the server made only when asked (its own call), then with «Copy»; hidden again after a save", async () => {
    const whatsapp = JSON.parse(JSON.stringify(adapterInfo(adapterOf("whatsapp")!)));
    const conn = { widgetId: "wgt_1", provider: "whatsapp", settings: {}, secrets: { accessToken: true }, missing: [] };
    const box = () => {
      const r = settingRows(whatsapp, conn, true);
      const el = r.rows.find((x): x is El => x instanceof El && x.tagName === "FIELDSET" && x.children[0] instanceof El && x.children[0].textContent === "Verify token")!;
      return { r, el, code: () => el.all().find((e) => e.tagName === "CODE")!, button: () => el.all().find((e) => e.tagName === "BUTTON")! };
    };
    const { r, el, code, button } = box();
    expect(code().textContent).toBe("••••••••");
    expect(button().textContent).toBe("Show");
    const calls: [string, string][] = [];
    const g = globalThis as Record<string, unknown>;
    const fetchWas = g.fetch;
    g.fetch = async (url: string, init: { method: string }) => {
      calls.push([init.method, url]);
      return { ok: true, status: 200, json: async () => ({ generated: { verifyToken: "made-by-the-server" } }) };
    };
    try {
      await (button() as unknown as { onclick: () => Promise<void> }).onclick();
    } finally {
      g.fetch = fetchWas;
    }
    expect(calls).toEqual([["POST", "/v1/admin/widgets/wgt_1/channel/reveal"]]);
    expect(code().textContent).toBe("made-by-the-server");
    expect(button().textContent).toBe("Copy");
    expect(doc.activeElement).toBe(button());
    // A save may make it anew: it is hidden again, to be asked for again.
    r.markSaved(conn);
    expect(code().textContent).toBe("••••••••");
    expect(button().textContent).toBe("Show");
    expect(el.all().some((e) => e.textContent.includes("made-by-the-server"))).toBe(false);
    // Those who only read get no box for it; a channel not saved yet has nothing to ask for.
    const legends = (rows: (El | null)[]) => rows.flatMap((x) => (x instanceof El ? [x, ...x.all()] : [])).filter((e) => e.tagName === "LEGEND").map((e) => e.textContent);
    expect(legends(r.rows)).toContain("Verify token");
    expect(legends(settingRows(whatsapp, conn, false).rows)).not.toContain("Verify token");
  });

  it("says what a channel's last error was about, with the provider's words under technical details", () => {
    const line = (lastError: string, lastErrorAbout: string) => lastErrorLine({ provider: "telegram", status: { lastError, lastErrorAt: "2026-12-16T02:56:00Z", lastErrorAbout } })!.textContent;
    expect(line("HTTP 400: Bad Request: chat not found", "send")).toMatch(/^Last error, .+: One text to one person was not delivered\.Technical detailsHTTP 400/);
    expect(line("register: refused: Bad Request: bad webhook", "register")).toContain("Telegram did not take this server's address: messages may not arrive.");
    expect(line("check: refused: Unauthorized", "check")).toContain("Test connection: The provider refused the request");
    expect(lastErrorLine({ provider: "telegram", status: { lastError: null, lastErrorAt: null, lastErrorAbout: null } })).toBeNull();
  });

  it("says a closed window holds replies only when one waits, counting replies; a sent reply says so", () => {
    const closed = { closesAt: "2026-01-01T00:00:00Z", hours: 24 };
    const none = windowBar("whatsapp", closed, { kept: 0, failed: 0 })!.textContent;
    expect(none).toContain("Window closed · replies go when the person writes again");
    expect(none).not.toMatch(/a reply waits|Replies waiting/);
    expect(windowBar("whatsapp", closed, { kept: 1, failed: 0 })!.textContent).toContain("Replies waiting: 1");
    const sent = [{ id: "out_1", state: "sent" }, { id: "out_2", state: "sent" }];
    expect(deliveryLine(sent)).toBeNull();
    const line = deliveryLine(sent, { sent: true })!;
    expect(line.textContent).toBe("Sent");
    // Each line names its texts, for the focus to find it after «Try again».
    expect(line.attrs["data-out"]).toBe("out_1 out_2");
  });

  it("says a required setting on its control, not with * in its label, and names it in an error, opening the fold it is in", () => {
    // The Telegram form as the console draws it from GET /channels/adapters, for someone who may change it.
    const telegram = JSON.parse(JSON.stringify(adapterInfo(adapterOf("telegram")!)));
    const { rows, inputs } = settingRows(telegram, null, true);
    const form = new El("form");
    form.append(...rows.filter((r): r is El => r !== null));
    const input = (name: string) => [...inputs].find(([f]) => f.name === name)![1];
    // Each control's name for error texts is the name alone; as in every console form (GOV.UK) a required setting has no
    // mark in its label (its control says it) and only one that may be left empty says «(optional)».
    const named = form.all().filter((e) => e.dataset.label);
    expect(named.map((e) => e.dataset.label)).toEqual(expect.arrayContaining(["Bot token", "Provider address", "Answer in groups"]));
    for (const e of named) expect(e.dataset.label, e.attrs.name).not.toMatch(/\*\s*$/);
    for (const name of ["apiBaseUrl", "botToken"]) {
      expect(input(name).parentElement!.textContent, name).not.toMatch(/\*|\(optional\)/);
      expect(input(name).getAttribute("aria-required"), name).toBe("true");
    }
    // Nothing saved yet: the browser asks for the token on saving.
    expect((input("botToken") as unknown as { required: boolean }).required).toBe(true);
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

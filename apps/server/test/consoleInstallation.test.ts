/**
 * Console: the installation's language and the organization's name (1.0.55). A new installation's overview asks them
 * once, for people who manage settings; Settings shows them afterwards, read-only where the operator sets them. The
 * console modules run on a small stand-in for the browser's DOM, in English.
 */
import { beforeAll, describe, expect, it } from "vitest";

/** Just enough of a DOM element for the console's h() helper and the settings page. */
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
  checked = false;
  disabled = false;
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
  /** The last listener added per event, so a test can submit a form. */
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
  /** Tag names, classes (`.dlg-body`) and one inside another (`.top h2`): all the console code here asks for. */
  querySelector(sel: string) {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): El[] {
    const steps = sel.trim().split(/\s+/);
    if (!steps.every((s) => /^(\.[\w-]+|[a-z][a-z0-9]*)$/.test(s))) return [];
    const fits = (el: El, s: string) => (s.startsWith(".") ? el.className.split(/\s+/).includes(s.slice(1)) : el.tagName === s.toUpperCase());
    let found: El[] = [this];
    for (const s of steps) found = [...new Set(found.flatMap((el) => el.below().filter((c) => fits(c, s))))];
    return found;
  }
  /** Every element below this one. */
  below(): El[] {
    return this.children.flatMap((c) => (typeof c === "string" ? [] : [c, ...c.below()]));
  }
  focus() {}
  select() {}
  /** Every element below this one with this tag. */
  all(tag: string): El[] {
    return this.children.flatMap((c) => (typeof c === "string" ? [] : [...(c.tagName === tag.toUpperCase() ? [c] : []), ...c.all(tag)]));
  }
}

type View = { firstRun: boolean; language: string; languages: { code: string; name: string }[]; organization: string; editable: boolean };
let card: (view: View, opts?: { firstRun?: boolean }) => El;
let firstRunCard: () => Promise<El | null>;
let signedIn: () => Promise<void>;
let permissions: string[] = [];
let view: View;
const sent: { method: string; path: string; body: unknown }[] = [];
let reloads = 0;
const VIEW: View = {
  firstRun: true,
  language: "en",
  languages: [
    { code: "en", name: "English" },
    { code: "it", name: "Italiano" },
    { code: "de", name: "Deutsch" },
  ],
  organization: "My organization",
  editable: true,
};

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  g.HTMLElement = El;
  g.HTMLButtonElement = El;
  g.Event = class {};
  g.document = {
    documentElement: new El("html"),
    body: new El("body"),
    head: new El("head"),
    visibilityState: "visible",
    activeElement: null,
    createElement: (tag: string) => new El(tag),
    createElementNS: (_ns: string, tag: string) => new El(tag),
    createTextNode: (t: string) => t,
    getElementById: () => new El("div"),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    dispatchEvent: () => true,
  };
  g.window = { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  g.localStorage = storage();
  g.sessionStorage = storage();
  g.location = { hash: "#/overview", pathname: "/admin/", search: "", reload: () => void reloads++ };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  (g.sessionStorage as { setItem: (k: string, v: string) => void }).setItem("m-ai-a-admin-key", "ga_cs_test");
  g.fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    const path = String(url).split("?")[0]!;
    const method = init.method ?? "GET";
    let body: unknown = {};
    if (path === "/v1/admin/me") body = { type: "user", id: "usr_1", name: "Anna", role: "admin", permissions, tenantId: "ten_1", brand: {} };
    else if (path === "/v1/admin/settings/installation") {
      if (method === "PUT") {
        const given = JSON.parse(init.body ?? "{}") as { language: string; organization: string };
        sent.push({ method, path, body: given });
        view = { ...view, ...given, firstRun: false };
      }
      body = view;
    }
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  // @ts-expect-error plain browser module without types
  ({ signedIn } = await import("../static/admin/lib/auth.js"));
  // @ts-expect-error plain browser module without types
  ({ installationCard: card, firstRunCard } = await import("../static/admin/views/installationSettings.js"));
});

const select = (c: El) => c.all("select")[0]!;
const input = (c: El, name: string) => c.all("input").find((i) => i.attrs.name === name)!;
const button = (c: El) => c.all("button").find((b) => b.attrs.type === "submit");

describe("console: the installation's language and the organization's name", () => {
  it("shows the server's languages with the installation's chosen, and the organization's name", () => {
    const c = card({ ...VIEW, firstRun: false, language: "it" });
    expect(c.className).toContain("set-installation");
    expect(c.all("h2")[0]!.textContent).toBe("Language and organization");
    const options = select(c).all("option");
    expect(options.map((o) => [o.value, o.textContent, o.attrs.lang])).toEqual([
      ["en", "English", "en"],
      ["it", "Italiano", "it"],
      ["de", "Deutsch", "de"],
    ]);
    expect(options.filter((o) => "selected" in o.attrs).map((o) => o.value)).toEqual(["it"]);
    expect(input(c, "organization").value).toBe("My organization");
    expect(input(c, "organization").attrs.maxlength).toBe("120");
    expect(button(c)!.textContent).toBe("Save");
    expect(c.textContent).not.toContain("Set by the operator of this server.");
  });

  it("shows the two values as text where the operator of the server sets them (1.0.56)", () => {
    const c = card({ ...VIEW, firstRun: false, editable: false, language: "it" });
    expect(c.all("select")).toEqual([]);
    expect(c.all("input")).toEqual([]);
    expect(c.all("dt").map((d) => d.textContent)).toEqual(["Installation language", "Organization name"]);
    expect(c.all("dd").map((d) => d.textContent)).toEqual(["Italiano", "My organization"]);
    expect(c.textContent).toContain("Set by the operator of this server.");
    expect(button(c)).toBeUndefined();
  });

  it("asks a new installation on the overview, only people who manage settings, and only while it may be set", async () => {
    view = { ...VIEW };
    permissions = ["config:read"];
    await signedIn();
    expect(await firstRunCard()).toBeNull();
    permissions = ["config:read", "security:manage"];
    await signedIn();
    const c = (await firstRunCard())!;
    expect(c.className).toContain("first-run");
    expect(c.all("h2")[0]!.textContent).toBe("Set up this installation");
    expect(c.textContent).toContain("You can change them later in Settings.");
    expect(button(c)!.textContent).toBe("Save and start");
    // Set up already, or shared with other organizations: nothing asked.
    view = { ...VIEW, firstRun: false };
    expect(await firstRunCard()).toBeNull();
    view = { ...VIEW, editable: false };
    expect(await firstRunCard()).toBeNull();
  });

  it("proposes the language the console is read in, unless the server's own is one the console has not", () => {
    const proposed = (language: string, firstRun = true) => select(card({ ...VIEW, language }, { firstRun })).all("option").filter((o) => "selected" in o.attrs).map((o) => o.value);
    // This console is in English.
    expect(proposed("it")).toEqual(["en"]);
    expect(proposed("de")).toEqual(["de"]);
    expect(proposed("it", false)).toEqual(["it"]);
  });

  it("sends the choice, then opens the console in the language chosen when it has it", async () => {
    view = { ...VIEW };
    const c = card(view, { firstRun: true });
    // The first setup's name says nothing of the organization: asked, not proposed.
    expect(input(c, "organization").value).toBe("");
    expect("required" in input(c, "organization").attrs).toBe(true);
    select(c).value = "it";
    input(c, "organization").value = "  Ente di esempio  ";
    const form = c.all("form")[0]!;
    await form.listeners.submit!({ preventDefault() {}, currentTarget: form, submitter: button(c) });
    expect(sent.at(-1)).toEqual({ method: "PUT", path: "/v1/admin/settings/installation", body: { language: "it", organization: "Ente di esempio" } });
    expect(localStorage.getItem("m-ai-a-admin-lang")).toBe("it");
    expect(reloads).toBe(1);
    // A language the console has no texts for: the installation's still, and the console as it was.
    localStorage.removeItem("m-ai-a-admin-lang");
    view = { ...VIEW };
    const d = card(view, { firstRun: true });
    select(d).value = "de";
    const dform = d.all("form")[0]!;
    await dform.listeners.submit!({ preventDefault() {}, currentTarget: dform, submitter: button(d) });
    expect(sent.at(-1)!.body).toMatchObject({ language: "de" });
    expect(localStorage.getItem("m-ai-a-admin-lang")).toBeNull();
    expect(reloads).toBe(2);
  });
});

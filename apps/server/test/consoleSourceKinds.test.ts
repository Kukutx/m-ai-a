/**
 * Console, Knowledge (1.0.55): the settings of a kind of source the console has no form of its own for, drawn from the
 * JSON Schema the server gives (GET /v1/admin/source-kinds). The console modules run on a small stand-in for the
 * browser's DOM, in English.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { sourceKinds as serverKinds } from "../src/knowledge/connectors/registry.js";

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
  checked = false;
  required = false;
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

type Box = { el: El; value: () => Record<string, unknown>; show: (on: boolean) => void };
let schemaSettings: (kind: unknown, s: unknown) => Box;
let loadKinds: () => Promise<unknown[]>;
let canEditSource: (s: { type: string }, may?: (perm: string) => boolean) => boolean;
let BUILT_IN_KINDS: { type: string; config: { required: boolean } | null }[];
/** What GET /v1/admin/source-kinds answers next: the kinds, or a status the server failed with. */
let kindsAnswer: unknown[] | number = [];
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
  g.location = { hash: "#/knowledge", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  (g.sessionStorage as { setItem: (k: string, v: string) => void }).setItem("m-ai-a-admin-key", "ga_cs_test");
  g.fetch = async (url: string) => {
    const path = String(url).split("?")[0]!;
    const failed = path === "/v1/admin/source-kinds" && typeof kindsAnswer === "number";
    const body = path === "/v1/admin/source-kinds" && !failed ? kindsAnswer : failed ? { error: { code: "internal", message: "down" } } : {};
    const status = failed ? (kindsAnswer as number) : 200;
    return { ok: status < 300, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  // @ts-expect-error plain browser module without types
  ({ schemaSettings, loadKinds, canEditSource, BUILT_IN_KINDS } = await import("../static/admin/views/knowledge.js"));
});

/** A kind as GET /v1/admin/source-kinds gives it, its settings from a zod schema as the server draws them. */
const kindWith = (schema: z.ZodType) => ({
  type: "csv",
  title: "CSV file",
  description: "A CSV file at an address: each row a document.",
  intake: "read",
  unit: "items",
  address: true,
  credentials: true,
  list: false,
  schedule: { defaultHours: null, maxHours: null },
  config: { required: true, schema: z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) },
});
const settings = z.object({
  titleColumn: z.string().min(1).max(100),
  textColumns: z.array(z.string()).min(1).meta({ title: "Text columns", description: "One column a line." }),
  delimiter: z.enum([",", ";"]).default(","),
  maxRows: z.number().int().min(1).max(5000).optional(),
  header: z.boolean().default(true),
  token: z.string().optional().meta({ writeOnly: true }),
  paging: z.object({ param: z.string().optional(), size: z.number().int().optional() }).optional(),
});
const inputs = (box: Box) => new Map(box.el.all().filter((e) => "name" in e.attrs).map((e) => [e.attrs.name!, e]));
const labels = (box: Box) => box.el.all().filter((e) => e.tagName === "LABEL").map((e) => e.children.find((c) => typeof c === "string") ?? (e.children[0] as El)?.textContent);

describe("console: a kind's settings drawn from its schema", () => {
  it("draws a field for each setting, named as the server names it in a 400, with its title or its name in words", () => {
    const box = schemaSettings(kindWith(settings), null);
    expect([...inputs(box).keys()]).toEqual(["config.titleColumn", "config.textColumns", "config.delimiter", "config.maxRows", "config.header", "config.token", "config.paging.param", "config.paging.size"]);
    expect(labels(box)).toEqual(["Title column", "Text columns", "Delimiter", "Max rows", "Header", "Token", "Param", "Size"]);
    const f = inputs(box);
    expect(f.get("config.textColumns")!.tagName).toBe("TEXTAREA");
    expect(f.get("config.delimiter")!.tagName).toBe("SELECT");
    expect(f.get("config.delimiter")!.value).toBe(",");
    expect(f.get("config.maxRows")!.attrs).toMatchObject({ type: "number", min: "1", max: "5000" });
    expect(f.get("config.header")!.attrs.type).toBe("checkbox");
    expect(f.get("config.token")!.attrs.type).toBe("password");
    // Its required fields are required only while it shows.
    box.show(true);
    // A setting with a default is not required (the server fills it in).
    expect([...f].filter(([, e]) => e.required).map(([k]) => k)).toEqual(["config.titleColumn", "config.textColumns"]);
    box.show(false);
    expect(box.el.hidden).toBe(true);
    expect([...f].filter(([, e]) => e.required)).toEqual([]);
  });

  it("gives the settings as the kind takes them, leaving out what is empty", () => {
    const box = schemaSettings(kindWith(settings), null);
    const f = inputs(box);
    f.get("config.titleColumn")!.value = " name ";
    f.get("config.textColumns")!.value = "text\n\n summary \n";
    f.get("config.delimiter")!.value = ";";
    f.get("config.maxRows")!.value = "200";
    f.get("config.header")!.checked = false;
    f.get("config.paging.size")!.value = "50";
    const value = box.value();
    expect(value).toEqual({ titleColumn: "name", textColumns: ["text", "summary"], delimiter: ";", maxRows: 200, header: false, paging: { size: 50 } });
    expect(settings.parse(value)).toMatchObject({ titleColumn: "name", delimiter: ";" });
  });

  it("shows a saved source's settings, never a write-only one, which empty keeps what is stored", () => {
    // The server never gives a credential back; were one there, the form would still not show it.
    const saved = { config: { titleColumn: "name", textColumns: ["text", "summary"], delimiter: ";", header: false, token: "stored-token" } };
    const box = schemaSettings(kindWith(settings), saved);
    const f = inputs(box);
    expect(f.get("config.titleColumn")!.value).toBe("name");
    expect(f.get("config.textColumns")!.value).toBe("text\nsummary");
    expect(f.get("config.delimiter")!.value).toBe(";");
    expect(f.get("config.header")!.checked).toBe(false);
    expect(f.get("config.token")!.value).toBe("");
    expect(f.get("config.token")!.attrs.placeholder).toBe("Leave empty to keep what is stored.");
    expect(box.el.all().filter((e) => e.value === "stored-token" || Object.values(e.attrs).includes("stored-token") || e.textContent.includes("stored-token"))).toEqual([]);
    expect(box.value()).not.toHaveProperty("token");
    f.get("config.token")!.value = "new-token";
    expect(box.value()).toMatchObject({ token: "new-token" });
  });
  it("never shows back what holds a write-only part: in a list, a choice or a group marked whole", () => {
    const schema = z.object({
      name: z.string(),
      keys: z.array(z.string().meta({ writeOnly: true })).optional(),
      either: z.union([z.string().meta({ writeOnly: true }), z.number()]).optional(),
      login: z.object({ user: z.string(), password: z.string() }).optional().meta({ writeOnly: true }),
      group: z.object({ user: z.string(), password: z.string().meta({ writeOnly: true }) }).optional(),
    });
    const saved = { config: { name: "n", keys: ["k-secret"], either: "e-secret", login: { user: "u", password: "l-secret" }, group: { user: "g", password: "g-secret" } } };
    const box = schemaSettings(kindWith(schema), saved);
    const f = inputs(box);
    const shown = box.el.all().filter((e) => /secret/.test(`${e.value} ${Object.values(e.attrs).join(" ")} ${e.textContent}`));
    expect(shown).toEqual([]);
    // A group's own fields show, but for the write-only one.
    expect(f.get("config.group.user")!.value).toBe("g");
    expect(f.get("config.name")!.value).toBe("n");
    for (const name of ["config.keys", "config.either", "config.login", "config.group.password"]) expect(f.get(name)!.attrs.placeholder, name).toBe("Leave empty to keep what is stored.");
    // Left empty, none of them is sent: the stored ones stay.
    expect(box.value()).toEqual({ name: "n", group: { user: "g" } });
  });

  it("goes by the kinds it knows when the server does not say, and asks again on the next page", async () => {
    // The first request of the page fails: the built-in kinds, and the next one asks again.
    kindsAnswer = 500;
    expect(await loadKinds()).toEqual(BUILT_IN_KINDS);
    expect(canEditSource({ type: "api" }, (p) => p === "knowledge:write")).toBe(false);
    kindsAnswer = JSON.parse(JSON.stringify(serverKinds()));
    expect(await loadKinds()).toEqual(kindsAnswer);
  });

  it("offers Edit of a source that keeps credentials only to who may change configuration", async () => {
    kindsAnswer = JSON.parse(JSON.stringify(serverKinds()));
    await loadKinds();
    const editor = (perm: string) => perm === "knowledge:write";
    const admin = (perm: string) => perm === "knowledge:write" || perm === "config:write";
    const viewer = () => false;
    for (const type of ["website", "sitemap", "url", "manual", "answers"]) expect([canEditSource({ type }, editor), canEditSource({ type }, viewer)], type).toEqual([true, false]);
    for (const type of ["api", "suggestions"]) expect([canEditSource({ type }, editor), canEditSource({ type }, admin)], type).toEqual([false, true]);
    // A kind this page does not know may keep some.
    expect([canEditSource({ type: "csv" }, editor), canEditSource({ type: "csv" }, admin)]).toEqual([false, true]);
  });

  it("knows the kinds the server describes, as it describes them", () => {
    const outline = (k: { config: { required: boolean } | null; description?: string }) => ({ ...k, description: undefined, config: k.config && { required: k.config.required } });
    expect(BUILT_IN_KINDS.map(outline)).toEqual(serverKinds().map(outline));
  });
});

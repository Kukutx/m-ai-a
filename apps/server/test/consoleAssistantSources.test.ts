/**
 * Console, assistant form (1.0.55): national laws (lawSources) and official websites (officialSources) in the Knowledge
 * category. Its lists and defaults are the protocol's; what a saved assistant holds shows in the form and is sent back
 * unchanged; the starter lists, a pasted Normattiva link and a removed row give what the API takes. The console modules
 * run on a small stand-in for the browser's DOM, in English.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  AssistantPatch,
  DEFAULT_LAW_SOURCES,
  DEFAULT_OFFICIAL_SOURCES,
  LawArticleRef,
  LawSources,
  MUNICIPAL_LAW_ARTICLES,
  OfficialSources,
  PUBLIC_ADMINISTRATION_DOMAINS,
} from "@m-ai-a/protocol";

/** Just enough of a DOM element for the console's h() helper, events and the browser's own checks. */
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
  disabled = false;
  checked = false;
  value = "";
  name = "";
  id = "";
  type = "";
  validationMessage = "";
  isConnected = true;
  listeners: Record<string, ((e: unknown) => void)[]> = {};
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
  before() {}
  after() {}
  remove() {
    const p = this.parentElement;
    if (p) p.children = p.children.filter((c) => c !== this);
    this.parentElement = null;
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
    if (k === "name" || k === "id" || k === "type") this[k] = String(v);
    if (k === "disabled") this.disabled = true;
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
  addEventListener(type: string, fn: (e: unknown) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  removeEventListener() {}
  dispatchEvent(e: { type?: string; bubbles?: boolean }) {
    for (let n: El | null = this; n; n = e.bubbles ? n.parentElement : null) for (const fn of n.listeners[e.type ?? ""] ?? []) fn({ ...e, target: this, currentTarget: n });
    return true;
  }
  setCustomValidity(text: string) {
    this.validationMessage = text;
  }
  focus() {
    focused = this;
  }
  /** Every element under this one. */
  all(): El[] {
    return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all()] : []));
  }
  contains(el: El) {
    for (let p: El | null = el; p; p = p.parentElement) if (p === this) return true;
    return false;
  }
  closest() {
    return null;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  matches() {
    return false;
  }
}
let focused: El | null = null;

type Body = { lawSources: LawSources; officialSources: OfficialSources };
type Section = { groups: El[]; body: () => Body };
let sourcesSection: (a: unknown) => Section;
let src: Record<string, unknown> & {
  articleRef: (t: string) => string;
  withStarter: <T>(have: T[], starter: readonly T[], key: (x: T) => string, max: number) => T[];
  sitesOf: (t: string) => string[];
};

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  g.HTMLElement = El;
  g.Event = class {
    type: string;
    bubbles: boolean;
    constructor(type: string, o: { bubbles?: boolean } = {}) {
      this.type = type;
      this.bubbles = !!o.bubbles;
    }
  };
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
  g.location = { hash: "#/assistants", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ items: [] }), text: async () => "{}" });
  // @ts-expect-error plain browser module without types
  src = await import("../static/admin/views/assistantSources.js");
  sourcesSection = src.sourcesSection as typeof sourcesSection;
});

/** The section's elements: a control by its name, the rows' fields, a button by its text. */
const parts = (s: Section) => {
  const all = s.groups.flatMap((g) => [g, ...g.all()]);
  const named = (name: string) => all.find((e) => e.name === name)!;
  const button = (text: RegExp) => all.find((e) => e.tagName === "BUTTON" && text.test(e.textContent))!;
  const click = (b: El) => b.dispatchEvent({ type: "click" });
  const rows = () => all.filter((e) => e.className === "fm-pair" && e.parentElement).filter((r) => s.groups.some((g) => g.contains(r)));
  return { all, named, button, click, rows };
};

const SAVED = {
  lawSources: {
    enabled: true,
    provider: "normattiva" as const,
    perConversation: 4,
    perDay: 120,
    articles: [
      { topic: "Accesso agli atti", ref: "urn:nir:stato:legge:1990-08-07;241~art22" },
      { topic: "Ricorso al prefetto", ref: "urn:nir:stato:decreto.legislativo:1992-04-30;285~art203" },
    ],
  },
  officialSources: { enabled: true, domains: ["inps.it", "interno.gov.it"], perConversation: 2, perDay: 40 },
};

describe("console: the lists and limits are the protocol's", () => {
  it("has the protocol's defaults, starter lists and limits", () => {
    expect(src.LAW_DEFAULTS).toEqual(DEFAULT_LAW_SOURCES);
    expect(src.OFFICIAL_DEFAULTS).toEqual(DEFAULT_OFFICIAL_SOURCES);
    expect(src.STARTER_ARTICLES).toEqual(MUNICIPAL_LAW_ARTICLES);
    expect(src.STARTER_DOMAINS).toEqual(PUBLIC_ADMINISTRATION_DOMAINS);
    const limits = src.LIMITS as { law: Record<string, [number, number] | number>; official: Record<string, [number, number] | number> };
    for (const [schema, part, list] of [[LawSources, limits.law, "articles"], [OfficialSources, limits.official, "domains"]] as const) {
      for (const k of ["perConversation", "perDay"] as const) {
        const [min, max] = part[k] as [number, number];
        expect(schema.safeParse({ [k]: min }).success && schema.safeParse({ [k]: max }).success, k).toBe(true);
        expect(schema.safeParse({ [k]: min - 1 }).success || schema.safeParse({ [k]: max + 1 }).success, k).toBe(false);
      }
      const max = part[list] as number;
      const item = list === "articles" ? MUNICIPAL_LAW_ARTICLES[0] : "inps.it";
      expect(schema.safeParse({ [list]: Array(max).fill(item) }).success).toBe(true);
      expect(schema.safeParse({ [list]: Array(max + 1).fill(item) }).success).toBe(false);
    }
  });

  it("tells an article's identifier as the API does", () => {
    const re = src.ARTICLE_REF as RegExp;
    for (const ref of [...MUNICIPAL_LAW_ARTICLES.map((a) => a.ref), "urn:nir:stato:legge:1990-08-07;241~art10bis", "URN:NIR:STATO:LEGGE:1990-08-07;241~ART3"])
      expect(re.test(ref), ref).toBe(LawArticleRef.safeParse({ topic: "Tema", ref }).success);
    for (const ref of ["urn:nir:stato:legge:1990-08-07;241", "legge 241/1990 art. 22", "urn:nir:stato:legge:1990-08-07;241~art22-com3"])
      expect([re.test(ref), LawArticleRef.safeParse({ topic: "Tema", ref }).success], ref).toEqual([false, false]);
  });
});

describe("console: what is pasted and the starter lists", () => {
  it("takes the article's identifier out of a link to it on Normattiva", () => {
    const urn = "urn:nir:stato:legge:1990-08-07;241~art22";
    expect(src.articleRef(` https://www.normattiva.it/uri-res/N2Ls?${urn}!vig=2026-12-21 `)).toBe(urn);
    expect(src.articleRef(`https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07%3B241~art22`)).toBe(urn);
    expect(src.articleRef("URN:NIR:STATO:LEGGE:1990-08-07;241~ART22")).toBe(urn);
    // An annex's article, and one with a suffix.
    expect(src.articleRef("https://www.normattiva.it/uri-res/N2Ls?urn:nir:presidente.repubblica:decreto:1989-05-30;223:1~art13")).toBe("urn:nir:presidente.repubblica:decreto:1989-05-30;223:1~art13");
    expect(src.articleRef("urn:nir:stato:decreto.legislativo:1992-04-30;285~art204bis")).toBe("urn:nir:stato:decreto.legislativo:1992-04-30;285~art204bis");
    // Not an article: as typed, so the server's answer names the field.
    expect(src.articleRef(" legge 241/1990 ")).toBe("legge 241/1990");
    expect(src.articleRef("https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241")).toBe("https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241");
    expect(src.articleRef("100%")).toBe("100%");
  });

  it("adds what the starter list lacks after what is there, up to the most allowed", () => {
    const key = (x: string) => x;
    expect(src.withStarter(["b", "x"], ["a", "b", "c"], key, 10)).toEqual(["b", "x", "a", "c"]);
    expect(src.withStarter(["b", "x"], ["a", "b", "c"], key, 3)).toEqual(["b", "x", "a"]);
    expect(src.withStarter(["a", "b", "c"], ["a", "b", "c"], key, 10)).toEqual(["a", "b", "c"]);
  });

  it("reads the websites one per line, each once however it is written", () => {
    expect(src.sitesOf(" inps.it\n\nhttps://www.INPS.it/servizi\ninterno.gov.it\n")).toEqual(["inps.it", "interno.gov.it"]);
  });
});

describe("console: the form shows what is saved and sends what the API takes", () => {
  it("shows a saved assistant's settings and sends them back unchanged", () => {
    const s = sourcesSection({ id: "ast_1", ...SAVED });
    const { named, rows } = parts(s);
    expect(named("lawSources.enabled").checked).toBe(true);
    expect(named("lawSources.perConversation").value).toBe("4");
    expect(named("lawSources.perDay").value).toBe("120");
    expect(rows().map((r) => (r.children as El[]).slice(0, 2).map((i) => i.value))).toEqual(SAVED.lawSources.articles.map((a) => [a.topic, a.ref]));
    expect(named("lawSources.articles.1.ref").value).toBe(SAVED.lawSources.articles[1]!.ref);
    expect(named("officialSources.enabled").checked).toBe(true);
    expect(named("officialSources.domains").value).toBe("inps.it\ninterno.gov.it");
    expect(named("officialSources.perConversation").value).toBe("2");
    expect(named("officialSources.perDay").value).toBe("40");
    expect(s.body()).toEqual(SAVED);
  });

  it("starts a new assistant with both off and the defaults, which the API takes", () => {
    const s = sourcesSection(null);
    const { named } = parts(s);
    expect(named("lawSources.enabled").checked).toBe(false);
    expect(s.body()).toEqual({ lawSources: DEFAULT_LAW_SOURCES, officialSources: DEFAULT_OFFICIAL_SOURCES });
    expect(AssistantPatch.safeParse(s.body()).success).toBe(true);
  });

  it("shows what a part needs only while it is on, and keeps it when turned off", () => {
    const s = sourcesSection({ id: "ast_1", ...SAVED, officialSources: { ...SAVED.officialSources, enabled: false } });
    const { named, all } = parts(s);
    const more = (name: string) => all.find((e) => e.className === "fm-when" && e.contains(named(name)))!;
    expect([more("lawSources.perDay").hidden, more("lawSources.perDay").disabled]).toEqual([false, false]);
    expect([more("officialSources.perDay").hidden, more("officialSources.perDay").disabled]).toEqual([true, true]);
    const on = named("officialSources.enabled");
    on.checked = true;
    on.dispatchEvent({ type: "change" });
    expect([more("officialSources.perDay").hidden, more("officialSources.perDay").disabled]).toEqual([false, false]);
    const law = named("lawSources.enabled");
    law.checked = false;
    law.dispatchEvent({ type: "change" });
    expect(more("lawSources.perDay").hidden).toBe(true);
    expect(s.body().lawSources).toEqual({ ...SAVED.lawSources, enabled: false });
  });

  it("adds the starter lists in one click, an article pasted as its link, without a row removed", () => {
    const s = sourcesSection({ id: "ast_1", ...SAVED });
    const p = parts(s);
    const starter = p.button(/starter list for a Comune/);
    expect(starter.textContent).toBe("Add the starter list for a Comune (16 articles)");
    p.click(starter);
    // The one already there is not added twice; the rest come after the saved ones, in the list's order.
    const refs = s.body().lawSources.articles.map((a) => a.ref);
    expect(refs).toEqual([...new Set([...SAVED.lawSources.articles.map((a) => a.ref), ...MUNICIPAL_LAW_ARTICLES.map((a) => a.ref)])]);
    expect(starter.disabled).toBe(true);
    // A row added: what people ask, and the article's link as copied from normattiva.it.
    p.click(p.button(/^Add an article$/));
    const added = parts(s).rows().at(-1)!;
    const [topic, ref] = added.children as El[];
    expect(focused).toBe(topic);
    topic!.value = "Partecipazione al procedimento";
    ref!.value = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art7!vig=";
    ref!.dispatchEvent({ type: "input" });
    expect(ref!.validationMessage).toBe("");
    ref!.dispatchEvent({ type: "change" });
    expect(ref!.value).toBe("urn:nir:stato:legge:1990-08-07;241~art7");
    // Something that is no link to an article is refused by the browser, in words.
    const wrong = (parts(s).rows()[0]!.children as El[])[1]!;
    wrong.value = "legge 241";
    wrong.dispatchEvent({ type: "input" });
    expect(wrong.validationMessage).toMatch(/^Paste the link to the article from normattiva\.it/);
    wrong.value = SAVED.lawSources.articles[0]!.ref;
    wrong.dispatchEvent({ type: "input" });
    expect(wrong.validationMessage).toBe("");
    // The first saved row removed: the names follow the places, so the server's errors land on the right row.
    const first = parts(s).rows()[0]!;
    p.click((first.children as El[])[2]!);
    expect(starter.disabled).toBe(false);
    const after = parts(s);
    expect(after.named("lawSources.articles.0.ref").value).toBe(SAVED.lawSources.articles[1]!.ref);
    expect(after.named(`lawSources.articles.${after.rows().length - 1}.ref`).value).toBe("urn:nir:stato:legge:1990-08-07;241~art7");
    // Official websites: the starter list after the saved ones, each once.
    p.click(p.button(/starter list for public administration in Italy/));
    const body = s.body();
    expect(body.officialSources.domains).toEqual([...new Set(["inps.it", "interno.gov.it", ...PUBLIC_ADMINISTRATION_DOMAINS])]);
    // The saved two are both on the starter list: 16, one added, one removed.
    expect(body.lawSources.articles).toHaveLength(MUNICIPAL_LAW_ARTICLES.length);
    expect(body.lawSources.articles).not.toContainEqual(SAVED.lawSources.articles[0]);
    expect(body.lawSources.articles.at(-1)).toEqual({ topic: "Partecipazione al procedimento", ref: "urn:nir:stato:legge:1990-08-07;241~art7" });
    // All of it is what the API takes on a PATCH.
    const parsed = AssistantPatch.safeParse(body);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it("sends a limit cleared in a part that is off as it was saved", () => {
    const s = sourcesSection({ id: "ast_1", ...SAVED, lawSources: { ...SAVED.lawSources, enabled: false } });
    const { named } = parts(s);
    named("lawSources.perDay").value = "";
    named("lawSources.perConversation").value = "99";
    expect(s.body().lawSources).toEqual({ ...SAVED.lawSources, enabled: false });
  });
});

describe("console: the assistant form holds the section", () => {
  // The form itself runs in the browser tests (e2e/assistant-sources.spec.js): here, that it is mounted and saved.
  const form = readFileSync(join(import.meta.dirname, "..", "static", "admin", "views", "assistants.js"), "utf8");
  it("shows the groups in Knowledge and sends their values with the rest", () => {
    expect(form).toMatch(/import \{ sourcesSection \} from "\.\/assistantSources\.js";/);
    expect(form).toMatch(/const outside = sourcesSection\(a\);[\s\S]*const collect = \(\) => \(\{[\s\S]*\.\.\.outside\.body\(\),\n {2}\}\);/);
    expect(form).toMatch(/key: "knowledge",[\s\S]*?\.\.\.outside\.groups,[\s\S]*?key: "answers"/);
  });
});

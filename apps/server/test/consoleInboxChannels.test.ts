/**
 * Console: where the Inbox's requests come from (1.0.54). A website's widget and a messaging channel are both a
 * «channel» in the Inbox: its column of views lists them with those waiting first, shows eight and counts the others
 * behind «More channels»; the channel chosen is always among those shown. Its texts name no website. The
 * console modules run on a small stand-in for the browser's DOM, in English.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/** Just enough of a DOM element for the console's h() helper. */
class El {
  tagName: string;
  children: (El | string)[] = [];
  attrs: Record<string, string> = {};
  style: Record<string, unknown> = {};
  className = "";
  value = "";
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
  setAttribute(k: string, v: string) {
    this.attrs[k] = String(v);
  }
  getAttribute(k: string) {
    return this.attrs[k] ?? null;
  }
  addEventListener() {}
}

type Widget = { id: string; name: string };
let channelRail: (widgets: Widget[], waitingBy?: Record<string, number>, current?: string, shown?: number) => { shown: Widget[]; hidden: Widget[] };
let sourceSelects: (src: unknown, current: { site: string; assistant: string }, onChange: () => void, opts?: { channels?: boolean }) => El[];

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
  g.location = { hash: "#/inbox", pathname: "/admin/", search: "" };
  g.history = { replaceState() {} };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  // @ts-expect-error plain browser module without types
  ({ channelRail, sourceSelects } = await import("../static/admin/lib/sites.js"));
});

/** Channels named «Channel 01» … in their name order, with ids that sort the other way round. */
const channels = (n: number): Widget[] => Array.from({ length: n }, (_, i) => ({ id: `wgt_${String(99 - i).padStart(2, "0")}`, name: `Channel ${String(i + 1).padStart(2, "0")}` }));
const names = (list: Widget[]) => list.map((w) => w.name);

describe("console: the Inbox's channels", () => {
  it("lists those with requests waiting first, the most waiting first, then the rest by name", () => {
    const all = channels(5);
    const [c1, c2, c3, c4, c5] = all;
    const rail = channelRail([c5!, c3!, c1!, c4!, c2!], { [c4!.id]: 2, [c2!.id]: 7, [c5!.id]: 2 });
    // Seven waiting before two; two and two by name; none waiting by name.
    expect(names(rail.shown)).toEqual(["Channel 02", "Channel 04", "Channel 05", "Channel 01", "Channel 03"]);
    expect(rail.hidden).toEqual([]);
    // Nothing waiting anywhere, or no counts at all: by name, whatever order the server gave.
    expect(names(channelRail([c3!, c1!, c2!]).shown)).toEqual(["Channel 01", "Channel 02", "Channel 03"]);
    expect(names(channelRail([c3!, c1!, c2!], {}).shown)).toEqual(["Channel 01", "Channel 02", "Channel 03"]);
  });

  it("shows eight and puts only the others behind «More channels», counted", () => {
    const all = channels(17);
    const rail = channelRail([...all].reverse(), { [all[16]!.id]: 1 });
    expect(rail.shown).toHaveLength(8);
    // The one waiting came first, so the last by name is in sight and the eighth by name is not.
    expect(names(rail.shown)).toEqual(["Channel 17", ...names(all.slice(0, 7))]);
    expect(rail.hidden).toHaveLength(9);
    expect(names(rail.hidden)).toEqual(names(all.slice(7, 16)));
    // Each channel exactly once, in sight or behind the expander.
    expect(new Set([...rail.shown, ...rail.hidden].map((w) => w.id)).size).toBe(17);
    // Eight or fewer: nothing to expand.
    expect(channelRail(channels(8)).hidden).toEqual([]);
    expect(channelRail(channels(9)).hidden).toHaveLength(1);
  });

  it("keeps the channel chosen in sight, after the first eight, also when nothing waits there", () => {
    const all = channels(12);
    const rail = channelRail(all, {}, all[10]!.id);
    expect(names(rail.shown)).toEqual([...names(all.slice(0, 8)), "Channel 11"]);
    expect(names(rail.hidden)).toEqual(["Channel 09", "Channel 10", "Channel 12"]);
    // One of the first eight keeps its place.
    expect(names(channelRail(all, {}, all[2]!.id).shown)).toEqual(names(all.slice(0, 8)));
    // A channel that is not in the list (another organization's, deleted) changes nothing.
    expect(names(channelRail(all, {}, "wgt_gone").shown)).toEqual(names(all.slice(0, 8)));
  });

  it("names the filter by channel, on the Inbox, Conversations and Insights alike", () => {
    const src = { widgets: channels(2), assistants: [] };
    const [inbox] = sourceSelects(src, { site: "", assistant: "" }, () => {}, { channels: true });
    // The filter's name, seen on a phone, and its list, named by it.
    const [name, list] = inbox!.children as El[];
    expect(name!.textContent).toBe("Channel");
    expect(list!.getAttribute("aria-label")).toBe("Channel");
    expect((list!.children[0] as El).textContent).toBe("All channels");
    // Every page with the filter asks for the channel's words.
    const dir = join(import.meta.dirname, "..", "static", "admin", "views");
    for (const page of ["inbox.js", "conversations.js", "insights.js"]) {
      const calls = readFileSync(join(dir, page), "utf8").match(/^.*\bsourceSelects\(.*$/gm) ?? [];
      expect(calls.length, page).toBeGreaterThan(0);
      for (const call of calls) expect(call, page).toContain("{ channels: true })");
    }
  });
});

describe("console: the Inbox's words fit every channel", () => {
  const dir = join(import.meta.dirname, "..", "static", "admin");
  const catalog = (lang: string) => JSON.parse(readFileSync(join(dir, "i18n", `${lang}.json`), "utf8")) as Record<string, string>;
  // Conversations' CSV export keeps the columns and values of 1.0.53 («Visitor»): a file other programs read, not words
  // the Inbox shows (consoleChannelWords.test.ts pins it).
  const withoutCsv = (source: string) => {
    const from = source.indexOf("async function exportCsv(");
    const to = from < 0 ? -1 : source.indexOf("\n}\n", from);
    return to < 0 ? source : source.slice(0, from) + source.slice(to + 3);
  };
  const texts = (file: string) => [...withoutCsv(readFileSync(join(dir, file), "utf8")).matchAll(/\btx\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string);

  it("says channel and person, in English, Italian and Chinese", () => {
    const it = catalog("it");
    const zh = catalog("zh");
    const want: [string, string, string][] = [
      ["Channels", "Canali", "渠道"],
      ["More channels ({0})", "Altri canali ({0})", "更多渠道（{0}）"],
      ["Show every channel", "Mostra tutti i canali", "显示所有渠道"],
      ["All channels", "Tutti i canali", "所有渠道"],
      ["Anonymous person", "Persona anonima", "匿名用户"],
      ["The person sees you as {0}", "Ti presenti come {0}", "对方看到你的名字：{0}"],
      ["Write a reply…  Type / for quick replies", "Scrivi una risposta…  Digita / per le risposte rapide", "写下回复……  输入 / 使用快捷回复"],
    ];
    const inbox = new Set([...texts("views/inbox.js"), ...texts("lib/sites.js")]);
    for (const [en, itText, zhText] of want) {
      expect(inbox.has(en), en).toBe(true);
      expect(it[en], en).toBe(itText);
      expect(zh[en], en).toBe(zhText);
    }
    // The website-only words are gone from the catalogs, not left beside the new ones.
    for (const old of ["Sites", "All sites ({0})", "Show every site", "Anonymous visitor ({0})", "Visitors see you as {0}"]) {
      expect(it[old], old).toBeUndefined();
      expect(zh[old], old).toBeUndefined();
    }
  });

  it("names no website or visitor in the Inbox, except the browser's own site settings", () => {
    const allowed = new Set(["The browser blocks notifications for this site: allow them in the browser's site settings, then turn this on again."]);
    // With what the Inbox draws from Conversations (the transcript, the wait) and Verified answers («Correct this answer»).
    for (const file of ["views/inbox.js", "views/conversations.js", "views/answers.js"]) {
      const website = texts(file).filter((t) => /\b(visitors?|sites?)\b/i.test(t) && !allowed.has(t));
      expect(website, file).toEqual([]);
    }
  });
});

/**
 * Console: words for every channel outside the Inbox (1.0.54). Quick replies, Conversations and Insights say «person»
 * and «channel», not «visitor» and «site»; a person on a messaging channel without a name is «Person on Telegram»,
 * never a chat id, which stays for a tip. The console modules run on a small stand-in for the browser's DOM, in English.
 * Conversations' CSV export keeps the columns and values of 1.0.53 («Visitor»): a file other programs read, not words
 * the page shows (1.0.55).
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

type Person = { provider: string; name?: string | null; address?: string | null };
let personLabel: (p: Person) => string;
let personText: (p: Person, next?: string) => string;
let personAddress: (p: Person) => string;
let asker: (c: { channel?: Person; subjectKind: string; subjectId: string }) => string;
let inboxBack: () => string;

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
  ({ personLabel, personText, personAddress } = await import("../static/admin/views/channels.js"));
  // @ts-expect-error plain browser module without types
  ({ asker } = await import("../static/admin/views/conversations.js"));
  // @ts-expect-error plain browser module without types
  ({ inboxBack } = await import("../static/admin/views/replies.js"));
});

const dir = join(import.meta.dirname, "..", "static", "admin");
const catalog = (lang: string) => JSON.parse(readFileSync(join(dir, "i18n", `${lang}.json`), "utf8")) as Record<string, string>;
const txTexts = (source: string) => [...source.matchAll(/\btx\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string);
/** Where a page's CSV export is in its source, or null. */
const csvExport = (source: string) => {
  const from = source.indexOf("async function exportCsv(");
  const to = from < 0 ? -1 : source.indexOf("\n}\n", from);
  return to < 0 ? null : { from, to: to + 3 };
};
/** The words a page shows: its tx() texts, without those of its CSV export. */
const texts = (file: string) => {
  const source = readFileSync(join(dir, file), "utf8");
  const csv = csvExport(source);
  return txTexts(csv ? source.slice(0, csv.from) + source.slice(csv.to) : source);
};

describe("console: words for every channel, outside the Inbox", () => {
  const pages = ["views/replies.js", "views/conversations.js", "views/insights.js"];

  it("names no visitor or site on Quick replies, Conversations and Insights", () => {
    for (const page of pages) {
      const said = texts(page).filter((t) => /\b(visitors?|sites?)\b/i.test(t));
      expect(said, page).toEqual([]);
    }
  });

  it("leaves Conversations' CSV export the columns and values of 1.0.53, «Visitor» included", () => {
    const source = readFileSync(join(dir, "views", "conversations.js"), "utf8");
    const csv = csvExport(source);
    expect(csv).not.toBeNull();
    expect(txTexts(source.slice(csv!.from, csv!.to))).toContain("Visitor");
  });

  it("says person and channel in Italian and Chinese too", () => {
    const it = catalog("it");
    const zh = catalog("zh");
    const used = new Set(pages.flatMap(texts));
    // A sentence about a website's chat may name the website.
    for (const key of [...used].filter((k) => !/\bwebsite\b/.test(k))) {
      if (it[key]) expect(it[key], key).not.toMatch(/visitator|\bsit[oi]\b/i);
      if (zh[key]) expect(zh[key], key).not.toMatch(/访客|站点/);
    }
    expect(it["Greet the person when someone takes a request over"]).toBe("Saluta la persona quando qualcuno prende in carico una richiesta");
    expect(it["Search titles and people"]).toBe("Cerca per titolo o persona");
    expect(it["Signed-in person"]).toBe("Persona autenticata");
    expect(zh["Search titles and people"]).toBe("搜索标题和用户");
  });

  it("names who wrote a question in a transcript without an id: anonymous, signed in, or the person on a channel", () => {
    expect(asker({ subjectKind: "anonymous", subjectId: "anon:7CT_GH" })).toBe("Anonymous person");
    expect(asker({ subjectKind: "user", subjectId: "user:SPID-RSSMRA80A01H501U" })).toBe("Signed-in person");
    expect(asker({ subjectKind: "anonymous", subjectId: "channel:th_1", channel: { provider: "telegram", name: "Marco" } })).toBe("Marco");
  });
});

describe("console: an assistant's hand-over settings, which apply to every channel", () => {
  const source = readFileSync(join(dir, "views", "assistants.js"), "utf8");
  // The section of the form and the lines of its summary (Changes and History).
  const form = source.slice(source.indexOf('key: "handoff"'), source.indexOf("key: ", source.indexOf('key: "handoff"') + 10));
  const from = source.indexOf("\n  handoff: {");
  const summary = source.slice(from, source.indexOf("\n  },", from));
  const said = (part: string) => [...part.matchAll(/\btx\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string);

  it("name no visitor, in English, Italian and Chinese", () => {
    const keys = [...said(form), ...said(summary)];
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((t) => /\bvisitors?\b/i.test(t))).toEqual([]);
    const it = catalog("it");
    const zh = catalog("zh");
    for (const key of keys) {
      if (it[key]) expect(it[key], key).not.toMatch(/visitator/i);
      if (zh[key]) expect(zh[key], key).not.toMatch(/访客/);
    }
    expect(it["When and how people reach a person of the team."]).toBe("Quando e come chi scrive arriva a una persona del team.");
  });
});

describe("console: a person on a messaging channel without a name", () => {
  it("is «Person on Telegram», never the chat id, which stays for the tip", () => {
    const chat = { provider: "telegram", name: null, address: "584930211" };
    expect(personLabel(chat)).toBe("Person on Telegram");
    expect(personText(chat)).toBe("Person on Telegram");
    expect(personAddress(chat)).toBe("584930211");
    // With a name, the name.
    expect(personLabel({ ...chat, name: "Marco Esposito" })).toBe("Marco Esposito");
    expect(personText({ ...chat, name: "Marco Esposito" })).toBe("Marco Esposito · Telegram");
  });

  it("keeps a phone number, which people can read and call, and drops any other id", () => {
    const wa = { provider: "whatsapp", name: null, address: "393339876543" };
    expect(personLabel(wa)).toBe("+39 333 987 6543");
    expect(personText(wa)).toBe("+39 333 987 6543 · WhatsApp");
    expect(personLabel({ ...wa, name: "Maria Grazia" })).toBe("Maria Grazia");
    expect(personText({ ...wa, name: "Maria Grazia" })).toBe("Maria Grazia · +39 333 987 6543 · WhatsApp");
    // An id that is no phone number (a username, the simulator's own) is no label either.
    expect(personLabel({ provider: "whatsapp", address: "wa_user_7f3a" })).toBe("Person on WhatsApp");
    expect(personLabel({ provider: "simulator", address: "sim_42" })).toBe("Person in the simulator");
    expect(personAddress({ provider: "simulator", address: null })).toBe("");
  });
});

describe("console: «← Inbox» on Quick replies", () => {
  const store = () => (globalThis as unknown as { sessionStorage: { setItem: (k: string, v: string) => void; removeItem: (k: string) => void } }).sessionStorage;

  it("goes back to the Inbox's last address in this tab, with its view, channel and open request", () => {
    store().removeItem("m-ai-a-admin-inbox-last");
    expect(inboxBack()).toBe("#/inbox");
    store().setItem("m-ai-a-admin-inbox-last", "#/inbox?tab=resolved&site=wgt_1&c=cnv_2");
    expect(inboxBack()).toBe("#/inbox?tab=resolved&site=wgt_1&c=cnv_2");
    store().setItem("m-ai-a-admin-inbox-last", "#/inbox");
    expect(inboxBack()).toBe("#/inbox");
  });

  it("is the page's link back", () => {
    const page = readFileSync(join(dir, "views", "replies.js"), "utf8");
    expect(page.match(/^.*\brp-back\b.*$/m)?.[0]).toContain("href: inboxBack()");
  });

  it("follows only an Inbox address", () => {
    for (const other of ["#/settings", "javascript:alert(1)", "https://example.com/#/inbox", "#/inboxes", "#/inbox?tab=x#/settings", ""]) {
      store().setItem("m-ai-a-admin-inbox-last", other);
      expect(inboxBack(), other).toBe("#/inbox");
    }
    store().removeItem("m-ai-a-admin-inbox-last");
  });
});

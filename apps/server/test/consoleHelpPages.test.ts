/**
 * The help's own list of the console's pages: the only places an answer can link to. Held against the console's list, the
 * roles and the shipped guide, so a page added, renamed or moved to another permission is not left behind.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Role } from "@m-ai-a/protocol";
import { catalog } from "../src/help/dictionary.js";
import { loadGuide, resolveGuideDir, type GuideSection } from "../src/help/guide.js";
import { HELP_PAGES, helpPage, linkTo, mayRead, namesOf, pagesNamed, pageTitles, type Asker } from "../src/help/pages.js";
import { rowsFolded } from "../src/help/rows.js";
import { findParts } from "../src/help/search.js";
import { HOW_TO, partOfTask, TASKS } from "../src/help/tasks.js";
import { RENAMED } from "../src/help/words.js";

const guide = loadGuide(resolveGuideDir(undefined));
const who = (role: Role, provider = false): Asker => ({ can: (p) => ROLE_PERMISSIONS[role].includes(p), provider });
const console_ = readFileSync(new URL("../static/admin/lib/pages.js", import.meta.url), "utf8");
/** What the console's pages and windows are written in. */
const views = Object.fromEntries(
  ["views", "lib"].flatMap((dir) => readdirSync(new URL(`../static/admin/${dir}/`, import.meta.url)).filter((f) => f.endsWith(".js")).map((f) => [`${dir}/${f}`, readFileSync(new URL(`../static/admin/${dir}/${f}`, import.meta.url), "utf8")])),
);
const newMenu = readFileSync(new URL("../../console/src/shell/nav.ts", import.meta.url), "utf8");
/** A name of the console in the guide's two languages. */
const said = (lang: "it" | "en", name: string) => (lang === "en" ? name : catalog("it")[name]!);

describe("the console's pages as the help knows them", () => {
  it("are the console's own, each with the permission it opens with", () => {
    const list = console_.slice(console_.indexOf("export const VIEWS = {"), console_.indexOf("\n};", console_.indexOf("export const VIEWS = {")));
    const views = [...list.matchAll(/^ {2}(\w+): \{.*?perm: (?:"([\w:]+)"|null)/gm)].map((m) => [m[1], m[2] ?? null]);
    expect(views.length).toBeGreaterThan(15);
    expect(HELP_PAGES.map((p) => [p.id, p.open]).sort()).toEqual(views.sort());
    for (const m of list.matchAll(/^ {2}(\w+): \{ title: tx\("([^"]+)"\)/gm)) expect(helpPage(m[1])!.title).toBe(m[2]);
  });

  it("have the names of the new console's menu too", () => {
    const menu = [...newMenu.matchAll(/\{ id: "(\w+)", title: msg\("([^"]+)"\), icon: menuIcon\(/g)].filter((m) => helpPage(m[1]));
    expect(menu.length).toBeGreaterThan(15);
    for (const m of menu) expect(helpPage(m[1])!.title).toBe(m[2]);
  });

  it("are called in the guides as the menu calls them now", () => {
    for (const lang of ["it", "en"] as const) {
      const before = new Set(HELP_PAGES.flatMap((p) => namesOf(p, lang).filter((name) => name !== said(lang, p.title))));
      expect(before.size).toBeGreaterThan(0);
      // (The Inbox's list of where requests come from keeps the name.)
      for (const s of guide.sections[lang]) for (const [, bold] of s.content.replace(/\*\*(?:Canali\*\* elenca|Channels\*\* lists)/, "").matchAll(/\*\*([^*\n]+)\*\*/g)) for (const name of bold!.split(/\s*(?:→|,)\s*/)) expect(before.has(name), `${s.id}: ${name}`).toBe(false);
    }
  });

  it("stand in the first guide in the menu's groups and order", () => {
    const groups = [...console_.matchAll(/^ {2}\[tx\("([^"]+)"\), \[([^\]]+)\]\]/gm)].map((m) => ({ name: m[1]!, pages: [...m[2]!.matchAll(/"(\w+)"/g)].map((p) => helpPage(p[1])!.title) }));
    expect(groups).toHaveLength(4);
    for (const [lang, or] of [["it", " o "], ["en", " or "]] as const) {
      const page = (title: string) => (title === "Groups" ? `${said(lang, title)}${or}${said(lang, "Offices")}` : said(lang, title));
      const menu = [`**${said(lang, "Overview")}**`, ...groups.map((g) => `**${said(lang, g.name)}** (${g.pages.map(page).join(", ")})`)].join("; ");
      expect(guide.sections[lang].filter((s) => s.content.includes(menu)), menu).toHaveLength(1);
    }
  });

  it("each have a part of the guide saying what they are for, in both languages", () => {
    for (const lang of ["it", "en"] as const) {
      const places = new Set(guide.sections[lang].flatMap((s) => [s.id.split("/")[1]!, s.id.split("/")[1]!.split("#")[0]!, ...s.under]));
      for (const p of HELP_PAGES) {
        expect(p.guide[lang].length, p.id).toBeGreaterThan(0);
        for (const ref of p.guide[lang]) expect(places, `${p.id} ${ref}`).toContain(ref);
      }
    }
  });

  it("are links for who opens them, and say who else does what this person's role does not", () => {
    expect(linkTo(helpPage("widgets")!, who("admin"))).toEqual({ page: "widgets", open: true, roles: [] });
    // Opens, without changing: the roles that change something there.
    expect(linkTo(helpPage("inbox")!, who("editor"))).toEqual({ page: "inbox", open: true, roles: ["owner", "admin", "agent"] });
    // Does not open.
    expect(linkTo(helpPage("settings")!, who("agent"))).toEqual({ page: "settings", open: false, roles: ["owner", "admin"] });
    expect(linkTo(helpPage("account")!, who("viewer"))).toEqual({ page: "account", open: true, roles: [] });
  });

  it("are recognised by the names an answer gives them, never by an address or a name that is not a page's", () => {
    const it_ = pageTitles("it");
    const named = (text: string) => pagesNamed(text, it_).map((p) => p.id);
    expect(named("Apri **Widget → Modifica** e poi **Impostazioni**.")).toEqual(["widgets", "settings"]);
    expect(named("Apri **Uffici** o **Utenti e accesso**; torna in **Widget**, ancora **Widget**.")).toEqual(["teams", "team", "widgets"]);
    expect(named("Premi **Salva** in Widget, oppure **https://example.com/admin/widgets** o **../settings**.")).toEqual([]);
  });

  it("keep from a person the parts about pages they do not open, and the guides written for others", () => {
    const part = (id: string) => [...guide.sections.it, ...guide.sections.en].find((s) => s.id === id)!;
    expect(mayRead("it", part("it/guida-amministratori#invitare-una-persona"), who("agent"))).toBe(false);
    expect(mayRead("it", part("it/guida-amministratori#invitare-una-persona"), who("admin"))).toBe(true);
    expect(mayRead("it", part("it/guida-operatori#4-rispondi"), who("agent"))).toBe(true);
    expect(mayRead("it", part("it/guida-operatori#4-rispondi"), who("viewer"))).toBe(false);
    expect(mayRead("it", part("it/per-iniziare#ruoli"), who("viewer"))).toBe(true);
    const provider = guide.sections.it.find((s) => s.id.startsWith("it/console-del-fornitore"))!;
    expect(mayRead("it", provider, who("owner"))).toBe(false);
    expect(mayRead("it", provider, who("owner", true))).toBe(true);
    // The ready-made texts for an incident are for who manages security.
    const incident = guide.sections.it.find((s) => s.id.startsWith("it/modelli-notifica-incidenti"))!;
    for (const role of ["owner", "admin"] as const) expect(mayRead("it", incident, who(role)), role).toBe(true);
    for (const role of ["editor", "analyst", "agent", "viewer"] as const) expect(mayRead("it", incident, who(role)), role).toBe(false);
  });
});

describe("names the console changed", () => {
  const swap = (s: GuideSection, from: string, to: string): GuideSection => {
    const said = (text: string) => text.replaceAll(from, to);
    return { ...s, path: s.path.map(said), content: said(s.content) };
  };
  /** The guide with one of each pair's names everywhere: 0 the one before, 1 the one now. */
  const written = (side: 0 | 1) => {
    const sections = (lang: "it" | "en") => guide.sections[lang].map((s) => RENAMED[lang].reduce((x, pair) => swap(x, pair[1 - side]!, pair[side]!), s));
    return { ...guide, sections: { it: sections("it"), en: sections("en") } };
  };
  const first = (g: typeof guide, question: string, lang: "it" | "en", page: string) => findParts(g, question, lang, { page, who: who("admin") }).hits[0]?.section.id;

  it("are found by the one before and the one now, whichever the guide has", () => {
    for (const g of [guide, written(0), written(1)]) {
      for (const name of ["canali", "messaggistica"]) {
        expect(first(g, `A cosa serve la pagina ${name}?`, "it", "overview"), name).toBe("it/guida-amministratori#messaggistica");
        expect(first(g, `come collego ${name}?`, "it", "channels"), name).toBe(partOfTask("channel", "it"));
      }
      for (const name of ["channels", "messaging"]) expect(first(g, `What is the page ${name} for?`, "en", "overview"), name).toBe("en/admin-guide#messaging");
      for (const name of ["soddisfazione", "valutazioni positive"]) expect(["insights-numbers", "overview-numbers", "figures"].map((key) => partOfTask(key, "it")), name).toContain(first(g, `Che cosa indica ${name}?`, "it", "insights"));
    }
  });

  it("are both the page's in an answer", () => {
    for (const [lang, name] of [["it", "Canali"], ["it", "Messaggistica"], ["en", "Channels"], ["en", "Messaging"]] as const) expect(pagesNamed(`Apri **${name}**.`, pageTitles(lang)).map((p) => p.id), name).toEqual(["channels"]);
  });
});

describe("«How to», as the help knows it", () => {
  const catalog = JSON.parse(readFileSync(new URL("../static/admin/i18n/it.json", import.meta.url), "utf8")) as Record<string, string>;
  // The console's words: its catalog's keys in English and their Italian.
  const words = (list: string[]) => new Set(list.map((w) => w.replace(/:$| · \{0\}.*$/, "")));
  const WORDS = { it: words(Object.values(catalog)), en: words(Object.keys(catalog)) };

  it("has a row for each entry of the guide, on a page of the console, with the chapter that says more", () => {
    for (const lang of ["it", "en"] as const) {
      const entries = guide.sections[lang].filter((s) => s.id.startsWith(`${lang}/${HOW_TO[lang]}#`) && s.path.length > 1).map((s) => s.id);
      expect(TASKS.map((t) => partOfTask(t.key, lang)).sort()).toEqual(entries.sort());
      const ids = new Set(guide.sections[lang].map((s) => s.id));
      for (const t of TASKS) {
        expect(ids, t.key).toContain(`${lang}/${t.chapter[lang]}`);
        expect(helpPage(t.page), t.key).not.toBeNull();
      }
    }
  });

  it("is a sentence, then two to four short steps, with the console's own words in bold; its first chapter says an order or what things mean, a line each", () => {
    for (const lang of ["it", "en"] as const) {
      const explains = guide.sections[lang].find((s) => s.id === partOfTask("first-steps", lang))!.path[0];
      for (const t of TASKS) {
        const { content, path } = guide.sections[lang].find((s) => s.id === partOfTask(t.key, lang))!;
        const [most, chars] = path[0] === explains ? [7, 1_100] : [4, 700];
        const [first, steps] = content.split("\n\n");
        expect(first!.length, t.key).toBeLessThanOrEqual(160);
        // Causes to choose among are no steps to follow one after the other.
        expect(steps!.split("\n").filter((l) => (path[0] === explains || t.key === "signin" ? /^(?:\d\.|-) / : /^\d\. /).test(l)).length, `${lang} ${t.key}`).toBeGreaterThanOrEqual(2);
        expect(steps!.split("\n").length, `${lang} ${t.key}`).toBeLessThanOrEqual(most);
        for (const line of steps!.split("\n")) expect(line.length, `${lang} ${t.key}: ${line}`).toBeLessThanOrEqual(200);
        expect(content.length, t.key).toBeLessThanOrEqual(chars);
        for (const [, name] of content.matchAll(/\*\*([^*]+)\*\*/g)) for (const word of name!.split(" → ")) if (word !== "CSV") expect(WORDS[lang].has(word), `${lang} ${t.key}: ${word}`).toBe(true);
      }
    }
  });

  const howTo = (lang: "it" | "en") => TASKS.map((t) => ({ key: t.key, content: guide.sections[lang].find((s) => s.id === partOfTask(t.key, lang))!.content }));
  /** The console's texts in a piece of its code, in the guide's language. */
  const texts = (code: string, lang: "it" | "en") => [...code.matchAll(/tx\("([^"]+)"/g)].map((m) => (lang === "en" ? m[1]! : (catalog[m[1]!] ?? m[1]!)));

  it("names a type of source as the window where it is chosen does, not as the list of sources", () => {
    const knowledge = views["views/knowledge.js"]!;
    const block = (from: string, to: string) => knowledge.slice(knowledge.indexOf(from), knowledge.indexOf(to, knowledge.indexOf(from)));
    for (const lang of ["it", "en"] as const) {
      const offered = texts(block("const TYPE_NAMES = () => ({", "\n});"), lang);
      const listed = texts(block("const SOURCE_TYPES = {", "\n};"), lang).filter((name) => !offered.includes(name));
      expect(offered.length).toBeGreaterThan(5);
      expect(listed.length).toBeGreaterThan(1);
      for (const s of guide.sections[lang]) for (const name of listed) expect(s.content.includes(`**${name}**`), `${s.id}: ${name}`).toBe(false);
      // Where a source is added, the type to choose is one of those.
      for (const key of ["website", "file"]) expect(offered.some((name) => howTo(lang).find((x) => x.key === key)!.content.includes(`**${name}**`)), `${lang} ${key}`).toBe(true);
    }
  });

  it("says what the button of a row looks like, where it says to press it: there it is a picture without its name", () => {
    const code = Object.values(views).join("\n");
    const drawn = [/\browAction\([^,]+, (.*?), \{/g, /\bglyph: .*?,\s*label: (.*?),\s*run:/g, /\bbutton\("[a-z]+", (tx\("[^"]+"\)), \{/g].flatMap((shape) => [...code.matchAll(shape)].map((m) => m[1]!)).join();
    const press = { it: /[Pp]rem[ie] \*\*([^*]+)\*\*( \()?/g, en: /[Pp]ress(?:es)? \*\*([^*]+)\*\*( \()?/g };
    for (const lang of ["it", "en"] as const) {
      const own = (key: string) => (lang === "en" ? key : catalog[key]!);
      const names = new Set(texts(drawn, lang));
      // Written on a button somewhere else, or on the row's own.
      for (const key of ["Send a test", "Unlock"]) names.delete(own(key));
      for (const key of ["Edit", "Embed", "Pause", "Resume", "History", "Open", "Sync", "Upload files", "Send set-password link"]) expect(names, key).toContain(own(key));
      for (const { key, content } of howTo(lang)) for (const [, name, says] of content.matchAll(press[lang])) expect(names.has(name!) && !says, `${lang} ${key}: ${name}`).toBe(false);
    }
  });

  it("says to press a row's name first on a narrow screen, where the lists show a row by its name (foldRows.js)", () => {
    // What the guide says of a row, in the shapes it uses: none is left behind, and nothing else changes.
    const row = { it: /\b(?:sulla|nella|della|dalla) (?:sua )?riga\b|\bla riga d(?:i |el)/i, en: /\b(?:on|in|of|at) (?:its|their|the)\b[^.,;:*]*\brow\b/i };
    const name = { it: /[Tt]occa il (?:suo )?nome|le righe/, en: /[Tt]aps? (?:its|their|the) (?:[^.,;:*]+['’]s )?name/ };
    let changed = 0;
    for (const lang of ["it", "en"] as const)
      for (const { key, content } of howTo(lang)) {
        // Before the first picture of a row's button its name is pressed; the quick replies stand each on a card, with its buttons.
        const [before, picture] = rowsFolded(content).split(/(\((?:la matita|il cestino|la busta|l'orologio|the pencil|the bin|the envelope|the clock)\))/);
        if (picture && key !== "quick") expect(before, `${lang} ${key}`).toMatch(name[lang]);
        for (const line of content.split("\n")) {
          const folded = rowsFolded(line);
          if (folded !== line) {
            changed++;
            expect(folded, `${lang} ${key}`).toMatch(name[lang]);
            // The same names in bold, in the same order.
            expect([...folded.matchAll(/\*\*[^*]+\*\*/g)].map(String)).toEqual([...line.matchAll(/\*\*[^*]+\*\*/g)].map(String));
          }
          expect(row[lang].test(folded), `${lang} ${key}: ${folded}`).toBe(false);
        }
      }
    expect(changed).toBeGreaterThan(40);
    expect(rowsFolded("In **Widget** premi **Modifica** (la matita) sulla riga della chat.")).toBe("In **Widget** tocca il nome della chat, poi **Modifica** (la matita).");
    expect(rowsFolded("In **Knowledge**, an admin presses **Edit** on the source's row and ticks it.")).toBe("In **Knowledge**, an admin taps the source's name, then **Edit** and ticks it.");
  });

  it("names the pages and the button that are called otherwise with offices or groups where the console puts the name they have (namesNow)", () => {
    const now = console_.slice(console_.indexOf("export const namesNow"));
    expect(now).toContain('tx("Operator hours")');
    const has = (lang: "it" | "en", text: string) => expect(howTo(lang).some(({ content }) => content.includes(text)), text).toBe(true);
    has("it", "**Uffici** (o **Gruppi**)");
    has("en", "**Offices** (or **Groups**)");
    for (const lang of ["it", "en"] as const) {
      const own = (key: string) => said(lang, key);
      has(lang, `**${own("Operator hours")}**`);
      has(lang, `**${own("New office")}**`);
      for (const { key, content } of howTo(lang)) for (const name of [own("Groups"), own("New group"), own("General hours")]) expect(content.replaceAll(/\*\*[^*]+\*\* \([^*()]+ \*\*[^*]+\*\*\)/g, "").includes(`**${name}**`), `${lang} ${key}: ${name}`).toBe(false);
    }
  });
});

/**
 * The help's own list of the console's pages: the only places an answer can link to. Held against the console's list, the
 * roles and the shipped guide, so a page added, renamed or moved to another permission is not left behind.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Role } from "@m-ai-a/protocol";
import { loadGuide, resolveGuideDir } from "../src/help/guide.js";
import { HELP_PAGES, helpPage, linkTo, mayRead, pagesNamed, pageTitles, type Asker } from "../src/help/pages.js";
import { HOW_TO, partOfTask, TASKS } from "../src/help/tasks.js";

const guide = loadGuide(resolveGuideDir(undefined));
const who = (role: Role, provider = false): Asker => ({ can: (p) => ROLE_PERMISSIONS[role].includes(p), provider });
const console_ = readFileSync(new URL("../static/admin/lib/pages.js", import.meta.url), "utf8");

describe("the console's pages as the help knows them", () => {
  it("are the console's own, each with the permission it opens with", () => {
    const list = console_.slice(console_.indexOf("export const VIEWS = {"), console_.indexOf("\n};", console_.indexOf("export const VIEWS = {")));
    const views = [...list.matchAll(/^ {2}(\w+): \{.*?perm: (?:"([\w:]+)"|null)/gm)].map((m) => [m[1], m[2] ?? null]);
    expect(views.length).toBeGreaterThan(15);
    expect(HELP_PAGES.map((p) => [p.id, p.open]).sort()).toEqual(views.sort());
    for (const m of list.matchAll(/^ {2}(\w+): \{ title: tx\("([^"]+)"\)/gm)) expect(helpPage(m[1])!.title).toBe(m[2]);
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
  });
});

describe("«How to», as the help knows it", () => {
  const catalog = JSON.parse(readFileSync(new URL("../static/admin/i18n/it.json", import.meta.url), "utf8")) as Record<string, string>;
  // The console's words: its catalog's keys in English and their Italian.
  const words = (list: string[]) => new Set(list.map((w) => w.replace(/:$/, "")));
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

  it("is a sentence, then two to four short steps, with the console's own words in bold", () => {
    for (const lang of ["it", "en"] as const) {
      for (const t of TASKS) {
        const { content } = guide.sections[lang].find((s) => s.id === partOfTask(t.key, lang))!;
        const [first, steps] = content.split("\n\n");
        expect(first!.length, t.key).toBeLessThanOrEqual(160);
        expect(steps!.split("\n").filter((l) => /^\d\. /.test(l)).length, `${lang} ${t.key}`).toBeGreaterThanOrEqual(2);
        expect(steps!.split("\n").length, `${lang} ${t.key}`).toBeLessThanOrEqual(4);
        expect(content.length, t.key).toBeLessThanOrEqual(700);
        for (const [, name] of content.matchAll(/\*\*([^*]+)\*\*/g)) for (const word of name!.split(" → ")) if (word !== "CSV") expect(WORDS[lang].has(word), `${lang} ${t.key}: ${word}`).toBe(true);
      }
    }
  });
});

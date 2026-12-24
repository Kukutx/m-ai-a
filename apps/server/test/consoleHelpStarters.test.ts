/** The questions the help offers on each page: in every console language, for who can do what they ask, each with an answer in the guide. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, Role } from "@m-ai-a/protocol";
import { answerHelp } from "../src/help/answer.js";
import { catalog } from "../src/help/dictionary.js";
import { loadGuide, resolveGuideDir } from "../src/help/guide.js";
import { HELP_PAGES, mayRead, type Asker } from "../src/help/pages.js";
import { findParts } from "../src/help/search.js";
import { PROVIDER, STARTERS, starterPart, startersFor } from "../src/help/starters.js";
import { topicsFor } from "../src/help/topics.js";
import type { ModelRegistry } from "../src/models/registry.js";

const guide = loadGuide(resolveGuideDir(undefined));
const who = (role: Role): Asker => ({ can: (p) => ROLE_PERMISSIONS[role].includes(p) });
const LANGS = ["it", "en", "zh"] as const;

describe("the questions offered before anything is asked", () => {
  it("are written in every language, once each on a page", () => {
    for (const s of STARTERS) for (const l of LANGS) expect(s.text[l]?.trim(), `${s.page} ${s.text.en} ${l}`).toBeTruthy();
    for (const page of new Set(STARTERS.map((s) => s.page))) {
      const texts = STARTERS.filter((s) => s.page === page).map((s) => s.text.it);
      expect(new Set(texts).size, page).toBe(texts.length);
    }
  });

  it("are three on every page a role opens, and each finds the part of the guide that answers it first, one the role may read", () => {
    for (const role of Role.options) {
      for (const page of HELP_PAGES.filter((p) => !p.open || who(role).can(p.open))) {
        for (const lang of LANGS) {
          const offered = startersFor(page.id, lang, who(role));
          expect(offered, `${role} ${page.id} ${lang}`).toHaveLength(offered.length > 2 ? 3 : 2);
          const language = lang === "it" ? "it" : "en";
          for (const q of offered) {
            const part = starterPart(q, page.id, language);
            const section = guide.sections[language].find((s) => s.id === part);
            expect(section, `${q} → ${part}`).toBeDefined();
            expect(mayRead(language, section!, who(role)), `${role}: ${q}`).toBe(true);
            expect(findParts(guide, q, language, { page: page.id, who: who(role), part }).hits[0]!.section.id).toBe(part);
          }
        }
      }
    }
  });

  it("have the part the search finds by itself too, but for the few whose words say something else", () => {
    const apart = new Set<string>();
    // Nor the provider's staff's: how they ask is in no list.
    for (const s of STARTERS.filter((x) => x.page !== "*" && x.page !== PROVIDER))
      for (const lang of ["it", "en"] as const) {
        const found = findParts(guide, s.text[lang]!, lang, { page: s.page }).hits.slice(0, 3).map((h) => h.section.id);
        if (!found.includes(s.part[lang])) apart.add(s.text[lang]!);
      }
    // Asked on two pages, of the numbers of each.
    expect([...apart].sort()).toEqual(["Che cosa mostrano questi numeri?", "What do these numbers show?"]);
  });

  it("are the provider's own guide's for its staff, on every page", () => {
    const staff: Asker = { can: (p) => p === "security:manage", provider: true };
    for (const page of ["team", "audit", "settings", "account", undefined]) {
      for (const lang of LANGS) {
        const offered = startersFor(page, lang, staff);
        expect(offered).toHaveLength(3);
        for (const q of offered) {
          const language = lang === "it" ? "it" : "en";
          const part = starterPart(q, PROVIDER, language);
          expect(findParts(guide, q, language, { page, who: staff, part }).hits[0]!.section.id).toBe(part);
          expect(part).toMatch(/#/);
        }
      }
    }
    for (const role of Role.options) expect(startersFor("team", "it", who(role)), role).not.toContain("Come sospendo un cliente?");
  });

  it("ask only for what the role can do, and speak English to a console in a language they are not written in", () => {
    expect(startersFor("inbox", "it", who("agent"))).toEqual(["Come rispondo a una richiesta?", "Come ricevo un avviso quando arriva una richiesta?", "Come passo una richiesta a un altro ufficio?"]);
    expect(startersFor("inbox", "it", who("editor"))[0]).toBe("Perché non posso rispondere?");
    expect(startersFor("widgets", "fr", who("admin"))[0]).toBe("How do I change the chat's colors?");
    expect(starterPart("come cambio i colori della chat", "widgets", "it")).toBe("it/come-si-fa#cambiare-i-colori-della-chat");
    expect(starterPart("Come cambio i colori della chat? E il logo?", "widgets", "it")).toBeNull();
    // A page the console does not have: what the help can do, nothing about «this page».
    expect(startersFor("nowhere", "en", who("admin"))).toEqual(["What can I ask you?"]);
  });
});

describe("the answer to a question the help offers", () => {
  /** Asking a model is a failure: the guide has the answer. */
  const models = { hasLanguageModel: () => expect.unreachable("no model is asked") } as unknown as ModelRegistry;
  const answer = (question: string, lang: string, pageId: string | null, role: Role, provider = false) =>
    answerHelp(guide, models, { question, lang, page: null, pageId, who: { ...who(role), role, provider } }, { timeoutMs: 1000 });
  const POINTS_ELSEWHERE = /[Qq]ui sotto|[Dd]i seguito|seguent[ei]\b|quest'ordine|\bvedi (?:anche |sotto|sopra|[«\p{Lu}])|\bbelow[.:]|(?:see|listed|shown) below|\bfollowing\b|(?:this|these in) order\b|\b[Ss]ee (?:also |above|[“"\p{Lu}])/u;
  /** What is missing from an answer that has to stand by itself; empty: nothing. */
  const missing = (lead: string, content: string): string => {
    if (lead.length < 90) return `short: ${lead}`;
    if (/:\s*$/.test(lead)) return `opens something: ${lead}`;
    if (POINTS_ELSEWHERE.test(lead)) return `points elsewhere: ${lead}`;
    // The list or the table right after what is shown is what it speaks of.
    const rest = content.slice(content.indexOf(lead) + lead.length).trimStart();
    return content.includes(lead) && /^(?:\d+\. |[-*] |\| )/.test(rest) ? `without its list: ${lead}` : "";
  };

  it("is complete in itself, on every page, for every role and in every language, without a model", async () => {
    let checked = 0;
    for (const role of Role.options) {
      for (const page of HELP_PAGES.filter((p) => !p.open || who(role).can(p.open))) {
        for (const lang of LANGS) {
          for (const q of STARTERS.filter((s) => (s.page === page.id || s.page === "*") && (!s.need || who(role).can(s.need))).map((s) => s.text[lang]!)) {
            const r = await answer(q, lang, page.id, role);
            const name = `${role} ${page.id} ${lang} ${q}`;
            expect(r.found, name).toBe("answer");
            expect(missing(r.more[0]!.lead, r.more[0]!.content), name).toBe("");
            checked++;
          }
        }
      }
    }
    for (const lang of LANGS) {
      for (const q of startersFor("team", lang, { can: () => false, provider: true })) {
        const r = await answer(q, lang, "team", "owner", true);
        expect(r.found, q).toBe("answer");
        expect(missing(r.more[0]!.lead, r.more[0]!.content), q).toBe("");
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it("is complete for every topic of the list too", async () => {
    for (const role of Role.options) {
      for (const lang of ["it", "en"] as const) {
        for (const topic of topicsFor(guide, lang, who(role)).flatMap((t) => t.topics)) {
          const r = await answer(topic, lang, "account", role);
          expect(r.found, topic).toBe("answer");
          expect(missing(r.more[0]!.lead, r.more[0]!.content), topic).toBe("");
        }
      }
    }
  });

  it("says the order to begin in, what each role can do and what each number is, by the names on the screen", async () => {
    const view = (name: string) => readFileSync(new URL(`../static/admin/views/${name}.js`, import.meta.url), "utf8");
    const names = (source: string, call: string) => [...source.matchAll(new RegExp(`\\b${call}\\(\\s*tx\\("([^"]+)"\\)`, "g"))].map((m) => m[1]!);
    const kpis = names(view("overview"), "kpi");
    const figures = view("insights");
    const stats = names(figures.slice(figures.indexOf('tx("Conversations")') - 20, figures.indexOf('tx("Positive / negative ratings")') + 40), "stat");
    expect([kpis.length, stats.length]).toEqual([5, 7]);
    for (const lang of ["it", "en"] as const) {
      const own = (name: string) => `**${lang === "en" ? name : catalog("it")[name]}**`;
      const lead = async (en: string, page: string) => (await answer(STARTERS.find((s) => s.page === page && s.text.en === en)!.text[lang]!, lang, page, "admin")).more[0]!.lead;
      const order = await lead("Where do I start?", "overview");
      // The order of the Overview's own first steps, whole in one sentence; what is done, that box says: no second list to follow.
      const things = { it: ["modello di IA", "fonti", "assistente", "sito", "colleghi", "domande"], en: ["AI model", "sources", "assistant", "website", "colleagues", "questions"] }[lang];
      const at = things.map((x) => order.split("\n")[0]!.indexOf(x));
      expect(at[0]).toBeGreaterThan(-1);
      expect(at).toEqual([...at].sort((x, y) => x - y));
      expect(new Set(at).size).toBe(things.length);
      const box = own("Getting started · {0} of {1} done").replace(/ · .*/, "**");
      for (const name of [own("Overview"), box, own("Quick setup"), own("Needs attention")]) expect(order).toContain(name);
      const roles = await lead("What can each role do?", "team");
      for (const role of Role.options) expect(roles).toMatch(new RegExp(`^- ${own(role[0]!.toUpperCase() + role.slice(1)).replaceAll("*", "\\*")}: .{20,}`, "m"));
      const shown = await lead("What do these numbers show?", "overview");
      for (const name of kpis) expect(shown).toMatch(new RegExp(`^- ${own(name).replaceAll("*", "\\*")}: .{20,}`, "m"));
      const insights = await lead("What do these numbers show?", "insights");
      for (const name of stats) expect(insights).toContain(own(name));
    }
  });
});

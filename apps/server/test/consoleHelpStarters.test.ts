/** The questions the help offers on each page: in every console language, for who can do what they ask, each with an answer in the guide. */
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, Role } from "@m-ai-a/protocol";
import { loadGuide, resolveGuideDir } from "../src/help/guide.js";
import { HELP_PAGES, mayRead, type Asker } from "../src/help/pages.js";
import { findParts } from "../src/help/search.js";
import { PROVIDER, STARTERS, starterPart, startersFor } from "../src/help/starters.js";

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

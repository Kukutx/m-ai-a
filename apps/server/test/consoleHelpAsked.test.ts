/**
 * What the help shows without a model, for questions as people ask them (consoleHelpAsked.ts). A question the console's
 * guide has no answer to, or about something the person's role does not do, never gets a part of the guide as its answer.
 * The first time each list was asked: 37 of 48 answered, 4 «not sure», 7 wrong, and 2 of 9 without an answer in the guide
 * were given one; the second 10 of 12, and 2 of 14; the third 9 of 18, 2 «not sure», 7 wrong, and none of 12; the fourth
 * 17 of 28, 5 among a few, 5 «not sure», 1 wrong, and 1 of 15 (of what a role does not do: 7 of 12, 3 «not sure», 2 wrong).
 */
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Role } from "@m-ai-a/protocol";
import { guideLanguage, loadGuide, resolveGuideDir } from "../src/help/guide.js";
import type { Asker } from "../src/help/pages.js";
import { findParts } from "../src/help/search.js";
import { starterPart } from "../src/help/starters.js";
import { partOfTask, taskOf } from "../src/help/tasks.js";
import { ASKED, ASKED_LATER, type Asked } from "./consoleHelpAsked.js";

const guide = loadGuide(resolveGuideDir(undefined));
const who = (role: Role): Asker => ({ can: (p) => ROLE_PERMISSIONS[role].includes(p) });
const ask = ([question, page, role, , lang = "it"]: Asked) => {
  const language = guideLanguage(lang);
  return findParts(guide, question, lang, language, { page, who: who(role), part: starterPart(question, page, language) });
};
const said = (row: Asked) => `${row[0]} (${row[1]}, ${row[2]})`;
const ALL = [...ASKED, ...ASKED_LATER];
const NONE = ALL.filter((r) => r[3] === "none");
const NOT = ALL.filter((r) => r[3].startsWith("not:"));
const DONE = ALL.filter((r) => !NONE.includes(r) && !NOT.includes(r));

describe("questions as people ask them, without a model", () => {
  it("of what the guide has no answer to, say so and show no part", () => {
    expect(NONE.length).toBeGreaterThanOrEqual(50);
    // Whatever page is open and whoever asks: neither turns a question the guide has no answer to into one it has.
    const everywhere = NONE.flatMap(([q, page, role, gives, lang]): Asked[] => [[q, page, role, gives, lang], [q, "widgets", "owner", gives, lang], [q, "inbox", "agent", gives, lang], [q, "team", "viewer", gives, lang]]);
    expect(everywhere.filter((r) => ask(r).fit !== "none" || ask(r).others).map(said)).toEqual([]);
  });

  it("of what the person's role does not do, name what it is and who does it", () => {
    expect(NOT.length).toBeGreaterThanOrEqual(37);
    for (const row of NOT) {
      const language = guideLanguage(row[4] ?? "it");
      const key = row[3].slice("not:".length);
      const { others } = ask(row);
      expect(others, said(row)).not.toBeNull();
      // The entry of «How to», or the chapter that explains the same.
      expect([partOfTask(key, language), `${language}/${taskOf(partOfTask(key, language))!.chapter[language]}`], said(row)).toContain(others!.id);
    }
  });

  it("of what they can do, give the steps, or the entry among a few when not sure, never a wrong one as the answer", () => {
    const seen = { steps: 0, near: 0, unsure: 0, wrong: [] as string[] };
    for (const row of DONE) {
      const { hits, fit, others } = ask(row);
      const wanted = partOfTask(row[3], guideLanguage(row[4] ?? "it"));
      const chapter = `${wanted.slice(0, 2)}/${taskOf(wanted)!.chapter[wanted.slice(0, 2) as "it" | "en"]}`;
      const place = hits.slice(0, 3).findIndex((h) => h.section.id === wanted || h.section.id === chapter);
      if (others || (fit === "clear" && place !== 0)) seen.wrong.push(said(row));
      else if (fit === "clear") seen.steps++;
      else if (fit === "near" && place >= 0) seen.near++;
      else seen.unsure++;
    }
    expect(seen.wrong).toEqual([]);
    expect(seen.steps).toBeGreaterThanOrEqual(93);
    expect(seen.unsure).toBeLessThanOrEqual(2);
  });

  it("takes a word in any of its forms, and not for another that starts like it", () => {
    const gives = (question: string, page: string) => ask([question, page, "admin", ""]).hits[0]?.section.id;
    // «sospendo» is not «sospeso», nor «invito» «invia».
    for (const q of ["Come sospendo la chat?", "sospendere la chat", "la chat va sospesa per un mese"]) expect(gives(q, "widgets"), q).toBe(partOfTask("pause", "it"));
    for (const q of ["Come invito una persona?", "invitare una persona", "vorrei invitare delle persone"]) expect(gives(q, "overview"), q).toBe(partOfTask("colleague", "it"));
    for (const q of ["chi ha modificato l'assistente?", "chi modifica l'assistente?"]) expect(gives(q, "audit"), q).toBe(partOfTask("who", "it"));
  });
});

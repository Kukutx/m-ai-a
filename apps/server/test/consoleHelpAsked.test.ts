/**
 * What the help shows without a model, for questions as people ask them (consoleHelpAsked.ts). A question the console's
 * guide has no answer to, or about something the person's role does not do, never gets a part of the guide as its answer.
 * The first time each list was asked: 37 of 48 answered, 4 «not sure», 7 wrong, and 2 of 9 without an answer in the guide
 * were given one; the second 10 of 12, and 2 of 14; the third 9 of 18, 2 «not sure», 7 wrong, and none of 12.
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
    expect(NONE.length).toBeGreaterThanOrEqual(35);
    expect(NONE.filter((r) => ask(r).fit !== "none" || ask(r).others).map(said)).toEqual([]);
  });

  it("of what the person's role does not do, name what it is and who does it", () => {
    expect(NOT.length).toBeGreaterThanOrEqual(25);
    for (const row of NOT) {
      const language = guideLanguage(row[4] ?? "it");
      const key = row[3].slice("not:".length);
      const { others } = ask(row);
      expect(others, said(row)).not.toBeNull();
      // The entry of «How to», or the chapter that explains the same.
      expect([partOfTask(key, language), `${language}/${taskOf(partOfTask(key, language))!.chapter[language]}`], said(row)).toContain(others!.id);
    }
  });

  it("of what they can do, give the steps, or the entry among a few when not sure; a wrong one is the rare exception", () => {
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
    expect(seen.wrong).toEqual(["dove vedo i messaggi arrivati (inbox, agent)"]);
    expect(seen.steps).toBeGreaterThanOrEqual(66);
    expect(seen.unsure).toBeLessThanOrEqual(3);
  });
});

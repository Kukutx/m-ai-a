/**
 * What the help shows without a model, for questions as people ask them: how people ask is in data/help (src/help/asked.ts),
 * these lists measure it and never go into it. The first time each of our own was asked, by the words of the guide only:
 * 37 of 48 answered, 7 wrong, and 2 of 9 without an answer in the guide were given one; the second 10 of 12, and 2 of 14; the
 * third 9 of 18, 7 wrong, and none of 12; the fourth 17 of 28, 5 among a few, 1 wrong, and 1 of 15; the fifth 14 of 30, 1 among a few,
 * 4 wrong. Then two of another writer, still by the guide's words: 59 of 120 right and 14 wrong, 28 of 60 and 5 wrong: whence
 * the ways of asking. The first time with them, three lists of 60 by others: 53 right and 2 wrong, 46 and 3, 53 and 1.
 */
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Role } from "@m-ai-a/protocol";
import { askedFor, measuresOf, NOT_ABOUT, phrasesOf } from "../src/help/asked.js";
import { guideLanguage, loadGuide, resolveGuideDir } from "../src/help/guide.js";
import type { Asker } from "../src/help/pages.js";
import { PARTS } from "../src/help/parts.js";
import { findParts } from "../src/help/search.js";
import { starterPart } from "../src/help/starters.js";
import { partOfTask, taskOf } from "../src/help/tasks.js";
import { ASKED, ASKED_LATER, type Asked } from "./consoleHelpAsked.js";
import { ASKED_BY_ANOTHER, ASKED_BY_ANOTHER_LATER, ASKED_BY_OTHERS } from "./consoleHelpAskedByOthers.js";

const guide = loadGuide(resolveGuideDir(undefined));
const who = (role: Role): Asker => ({ can: (p) => ROLE_PERMISSIONS[role].includes(p) });
const ask = ([question, page, role, , lang = "it"]: Asked) => {
  const language = guideLanguage(lang);
  return findParts(guide, question, language, { page, who: who(role), part: starterPart(question, page, language) });
};
const said = (row: Asked) => `${row[0]} (${row[1]}, ${row[2]})`;

/** The parts that give what a row asks for: the entry of «How to», the chapter that explains the same, or the part. */
function wanted([, , , gives, lang = "it"]: Asked): string[] {
  const language = guideLanguage(lang);
  return gives.replace("not:", "").split("/").flatMap((key) => {
    const part = PARTS[language].get(key);
    if (!part) throw new Error(`no part ${key}`);
    const task = taskOf(part);
    return task ? [part, `${language}/${task.chapter[language]}`] : [part];
  });
}

/** «near»: among the few offered when it is not sure; «beside»: others are; «unsure»: «not found»; «wrong»: another is given as the answer. */
type Verdict = "right" | "near" | "unsure" | "beside" | "wrong";
function verdict(row: Asked): Verdict {
  const { hits, others, fit, offered } = ask(row);
  if (row[3] === "none") return others || fit === "clear" ? "wrong" : fit === "none" ? "right" : "beside";
  const parts = wanted(row);
  if (row[3].startsWith("not:")) {
    if (others) return parts.includes(others.id) ? "right" : "wrong";
    return fit === "clear" ? "wrong" : fit === "none" ? "unsure" : "beside";
  }
  if (others) return "wrong";
  if (fit === "none") return "unsure";
  const place = hits.slice(0, offered).findIndex((h) => parts.includes(h.section.id));
  return fit === "clear" ? (place === 0 ? "right" : "wrong") : place >= 0 ? "near" : "beside";
}
const the = (rows: readonly Asked[], ...v: Verdict[]) => rows.filter((r) => v.includes(verdict(r))).map(said);

const OURS = [...ASKED, ...ASKED_LATER];
const BY_OTHERS = [ASKED_BY_ANOTHER, ASKED_BY_ANOTHER_LATER, ...ASKED_BY_OTHERS];
const NONE = OURS.filter((r) => r[3] === "none");

describe("questions as people ask them, without a model", () => {
  it("of what the guide has no answer to, say so and show no part", () => {
    expect(NONE.length).toBeGreaterThanOrEqual(50);
    // Whatever page is open and whoever asks: neither turns a question the guide has no answer to into one it has.
    const everywhere = NONE.flatMap(([q, page, role, gives, lang]): Asked[] => [[q, page, role, gives, lang], [q, "widgets", "owner", gives, lang], [q, "inbox", "agent", gives, lang], [q, "team", "viewer", gives, lang]]);
    expect(the(everywhere, "wrong")).toEqual([]);
    expect(the(everywhere, "beside").length / everywhere.length).toBeLessThanOrEqual(0.02);
  });

  it("of what the person's role does not do, name what it is and who does it", () => {
    const rows = OURS.filter((r) => r[3].startsWith("not:"));
    expect(rows.length).toBeGreaterThanOrEqual(37);
    expect(the(rows, "wrong")).toEqual([]);
    expect(the(rows, "right").length).toBeGreaterThanOrEqual(rows.length - 1);
  });

  it("of what they can do, give the steps, or the entry among a few when not sure, never a wrong one as the answer", () => {
    const rows = OURS.filter((r) => r[3] !== "none" && !r[3].startsWith("not:"));
    expect(the(rows, "wrong")).toEqual([]);
    expect(the(rows, "right").length / rows.length).toBeGreaterThanOrEqual(0.88);
    expect(the(rows, "unsure", "beside").length).toBeLessThanOrEqual(2);
  });

  it("asked by someone else, are answered or found among a few, and hardly ever answered wrong", () => {
    for (const rows of BY_OTHERS) {
      const answered = rows.filter((r) => r[3] !== "none");
      expect(the(rows, "wrong").length).toBeLessThanOrEqual(rows.length / 60);
      expect(the(answered, "unsure").length).toBeLessThanOrEqual(rows.length / 30);
      expect(the(answered, "right", "near").length / answered.length).toBeGreaterThanOrEqual(0.93);
      expect(the(rows, "right").length / rows.length).toBeGreaterThanOrEqual(0.85);
    }
  });

  it("takes a word in any of its forms, and not for another that starts like it", () => {
    const gives = (question: string, page: string) => ask([question, page, "admin", ""]).hits[0]?.section.id;
    // «sospendo» is not «sospeso», nor «invito» «invia».
    for (const q of ["Come sospendo la chat?", "sospendere la chat", "la chat va sospesa per un mese"]) expect(gives(q, "widgets"), q).toBe(partOfTask("pause", "it"));
    for (const q of ["Come invito una persona?", "invitare una persona", "vorrei invitare delle persone"]) expect(gives(q, "overview"), q).toBe(partOfTask("colleague", "it"));
    for (const q of ["chi ha modificato l'assistente?", "chi modifica l'assistente?"]) expect(gives(q, "audit"), q).toBe(partOfTask("who", "it"));
  });
});

describe("the ways of asking (data/help)", () => {
  const LANGS = ["it", "en", "zh"] as const;
  const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

  it("are written for each thing the help explains, in every language of the console, and for nothing else", () => {
    for (const lang of LANGS) {
      const phrases = phrasesOf(lang);
      const known = PARTS[guideLanguage(lang)];
      expect([...phrases.keys()].filter((k) => k !== NOT_ABOUT && !known.has(k)), lang).toEqual([]);
      for (const [key, part] of known) expect(phrases.get(key)?.length ?? 0, `${lang} ${key} ${part}`).toBeGreaterThanOrEqual(taskOf(part) ? 15 : 4);
      expect(phrases.get(NOT_ABOUT)!.length, lang).toBeGreaterThanOrEqual(100);
      const all = [...phrases.values()].flat().map(plain);
      expect(all.filter((q, i) => !q || all.indexOf(q) !== i), lang).toEqual([]);
    }
  });

  it("name parts that the guide has", () => {
    for (const lang of ["it", "en"] as const) {
      const ids = new Set(guide.sections[lang].map((s) => s.id));
      expect([...PARTS[lang].values()].filter((id) => !ids.has(id))).toEqual([]);
    }
  });

  it("have none of the questions they are measured with", () => {
    const asked = new Set([...OURS, ...BY_OTHERS.flat()].filter((r) => plain(r[0]).split(" ").length > 3).map((r) => plain(r[0])));
    for (const lang of LANGS) expect([...phrasesOf(lang).values()].flat().filter((q) => asked.has(plain(q))), lang).toEqual([]);
  });

  it("say nothing of a question most of whose words are in none of them", () => {
    expect(measuresOf("xyzzy qwrtz plugh", "en")).toEqual([]);
    expect(askedFor("xyzzy qwrtz plugh", "en", "en")).toEqual([]);
    expect(askedFor("how xyzzy qwrtz plugh vrumf", "en", "en")).toEqual([]);
    expect(askedFor("", "it", "it")).toEqual([]);
  });

  it("make together how likely each thing is, and what else speaks for one breaks a tie", () => {
    const likely = askedFor("cambiare i colori", "it", "it");
    expect(likely.reduce((x, y) => x + y.p, 0)).toBeCloseTo(1, 6);
    expect(likely.map((x) => x.p)).toEqual(likely.map((x) => x.p).sort((x, y) => y - x));
    const colors = partOfTask("colors", "it");
    const logo = partOfTask("logo", "it");
    const p = (part: string, more: (part: string) => number) => askedFor("cambiare i colori", "it", "it", more).find((x) => x.part === part)!.p;
    expect(p(logo, (x) => (x === logo ? 1 : 0))).toBeGreaterThan(p(logo, () => 0));
    expect(p(colors, (x) => (x === logo ? 1 : 0))).toBeLessThan(p(colors, () => 0));
  });
});

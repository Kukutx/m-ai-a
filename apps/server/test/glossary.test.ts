/**
 * The organization's search glossary (1.0.55): which question terms match a group and what they search for, the
 * glossary's own search and which of its hits cover the question, how a saved glossary is cleaned, and, with
 * TEST_DATABASE_URL, the admin API (revision, refusals, a failed read) and searches against real passages: a save
 * applies to the next search, the question's own passages stay as they are (none pushed out or moved, at any rank) and
 * the glossary's come after them, accents, abbreviations.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { routePermission } from "../src/auth/permissions.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, getAssistant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import {
  alternativesQuery,
  cleanGlossary,
  crowdedTerms,
  glossaryCredit,
  glossaryExpansion,
  loadGlossary,
  MAX_GLOSSARY_ALTERNATIVES,
  readGlossary,
  readyGlossary,
  storedGlossary,
} from "../src/knowledge/glossary.js";
import { indexedText, questionLines } from "../src/knowledge/answerText.js";
import { quotablePassages } from "../src/knowledge/relevance.js";
import { GLOSSARY_EXTRA, GLOSSARY_TIME, glossaryHits, retrieve, withGlossaryPassages, withinTime } from "../src/knowledge/retrieve.js";
import { ExtractiveChat, quotedPassages } from "../src/models/extractive.js";
import type { ChatRequest } from "../src/models/types.js";
import type { SourcePassage } from "../src/models/types.js";
import { checkText } from "../src/suggestions/check.js";
import { searchTokens, stem } from "../src/knowledge/tokenize.js";
import { auditAction } from "../src/lib/audit.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example.com";
const group = (terms: string[], language: string | null = null) => ({ terms, language });
const expand = (question: string, groups: ReturnType<typeof group>[], language: string | null = null) => glossaryExpansion(question, readyGlossary(groups), language);
const alternatives = (question: string, groups: ReturnType<typeof group>[], language: string | null = null) =>
  expand(question, groups, language).alternatives.map((a) => ({ words: a.words.join(" "), stands: [...a.stands].sort() }));

describe("glossaryExpansion", () => {
  const groups = [group(["waste collection", "refuse collection", "bin day"]), group(["città", "town"], "it")];

  it("finds a term as whole words in any case and with or without accents, a phrase only in its order", () => {
    expect(alternatives("When is WASTE collection?", groups)).toEqual([
      { words: "refuse collection", stands: ["collection", "waste"] },
      { words: "bin day", stands: ["collection", "waste"] },
    ]);
    // The question holds «citta»: the group's other spelling is searched too.
    expect(alternatives("la citta di notte", groups)).toEqual([
      { words: "città", stands: ["citta"] },
      { words: "town", stands: ["citta"] },
    ]);
    expect(alternatives("collection of waste", groups)).toEqual([]);
    expect(alternatives("wastewater collection", groups)).toEqual([]);
    expect(alternatives("anything", [])).toEqual([]);
  });

  it("works both ways: any term of a group finds the others", () => {
    expect(alternatives("refuse collection times", groups).map((a) => a.words)).toEqual(["waste collection", "bin day"]);
    expect(alternatives("bin day", groups).map((a) => a.words)).toEqual(["waste collection", "refuse collection"]);
  });

  it("applies a group with a language to questions in it and to those whose language is unclear", () => {
    expect(alternatives("città", groups, "it")).toHaveLength(1);
    expect(alternatives("città", groups, null)).toHaveLength(1);
    expect(alternatives("città", groups, "en")).toEqual([]);
  });

  it("lets an alternative stand for every word it replaces, whatever the order of the groups", () => {
    const a = [group(["alpha", "omega"]), group(["beta gamma", "omega"])];
    const b = [group(["beta gamma", "omega"]), group(["alpha", "omega"])];
    expect(alternatives("alpha beta gamma", a)).toEqual([{ words: "omega", stands: ["alpha", "beta", "gamma"] }]);
    expect(alternatives("alpha beta gamma", b)).toEqual([{ words: "omega", stands: ["alpha", "beta", "gamma"] }]);
    // Two terms of one group in the question: the alternative stands for both.
    expect(alternatives("alpha beta", [group(["alpha", "beta", "omega"])])).toEqual([{ words: "omega", stands: ["alpha", "beta"] }]);
  });

  it("searches every spelling saved, whatever their order, but the one the question holds as written", () => {
    const words = (q: string, groups: ReturnType<typeof group>[]) => alternatives(q, groups).map((a) => a.words);
    expect(words("town", [group(["town", "citta", "città"])])).toEqual(["citta", "città"]);
    expect(words("town", [group(["town", "città", "citta"])])).toEqual(["città", "citta"]);
    // A group of two spellings: each finds the other.
    expect(words("citta", [group(["citta", "città"])])).toEqual(["città"]);
    expect(words("città", [group(["città", "citta"])])).toEqual(["citta"]);
    expect(words("Città", [group(["citta", "città"])])).toEqual(["citta"]);
    // The same across groups, in either order, each spelling once, standing for what each group matched.
    const across = [group(["town", "città"]), group(["town", "citta"])];
    expect(alternatives("town", across)).toEqual([
      { words: "città", stands: ["town"] },
      { words: "citta", stands: ["town"] },
    ]);
    expect(alternatives("town", [...across].reverse())).toEqual([
      { words: "citta", stands: ["town"] },
      { words: "città", stands: ["town"] },
    ]);
    expect(alternativesQuery(expand("town", across).alternatives)).toBe("città | citta");
  });

  it("recognises an abbreviation made of a common word in questions but never searches pages for one", () => {
    const it_ = [group(["IT", "informatica"])];
    expect(alternatives("IT", it_)).toEqual([{ words: "informatica", stands: ["it"] }]);
    expect(expand("IT", it_).matched).toEqual(["it"]);
    expect(alternatives("informatica", it_)).toEqual([]);
    // Only as written, capitals included: "it" in an ordinary question is not the abbreviation.
    expect(alternatives("is it open", it_)).toEqual([]);
    expect(alternatives("It is open", it_)).toEqual([]);
    expect(alternatives("is the IT office open", it_)).toEqual([{ words: "informatica", stands: ["it"] }]);
  });

  it("reads a word as the stored pages do, and accents typed apart as the letters they are", () => {
    const g = [group(["città vecchia", "old town"])];
    // The pages were indexed with this reading (a capital dotted I included): a question reads the same.
    expect(searchTokens("İstanbul")).toEqual(searchTokens("İSTANBUL"));
    expect(searchTokens("İstanbul")).toEqual(["i\u0307stanbul"]);
    expect(alternatives("citta\u0300 vecchia", g)).toEqual([{ words: "old town", stands: ["città", "vecchia"] }]);
  });

  it("counts a matched term as one part of the question, with only the words the search keeps", () => {
    const cie = [group(["CIE", "carta d'identità elettronica"])];
    // «d'» is no word of the question: never a word a passage with «CIE» is credited.
    expect(expand("ho perso il pin della carta d'identità elettronica", cie).alternatives).toMatchObject([
      { words: ["cie"], stands: ["carta", "identità", "elettronica"], units: [["carta", "identità", "elettronica"]] },
    ]);
    // Overlapping terms of two groups are one part; a term made only of common words keeps its words.
    const two = [group(["ufficio anagrafe", "registry office"]), group(["anagrafe", "servizi demografici"])];
    expect(expand("orari ufficio anagrafe", two).units).toEqual([["ufficio", "anagrafe"]]);
    expect(expand("is the IT office open", [group(["IT", "informatica"])]).units).toEqual([["it"]]);
  });

  it("shares the budget among groups with the same term, whatever their order, and names the term when saved", () => {
    const four = Array.from({ length: 4 }, (_, g) => group(["door", ...Array.from({ length: 9 }, (_, i) => `d${g}${i}x`)]));
    const got = alternatives("door", four).map((a) => a.words);
    expect(got).toHaveLength(MAX_GLOSSARY_ALTERNATIVES);
    // Each group's first eight: none left out only because its group comes later.
    for (let g = 0; g < 4; g++) expect(got.filter((w) => w.startsWith(`d${g}`))).toEqual(Array.from({ length: 8 }, (_, i) => `d${g}${i}x`));
    expect(new Set(alternatives("door", [...four].reverse()).map((a) => a.words))).toEqual(new Set(got));
    expect(crowdedTerms(four)).toEqual([{ term: "door", alternatives: 36 }]);
    expect(crowdedTerms(four.slice(0, 3))).toEqual([]);
  });

  it("matches a question against many terms that start alike without going through each of them", () => {
    const groups = Array.from({ length: 200 }, (_, g) => group(Array.from({ length: 10 }, (_, t) => `trigger w${g}x${t}`)));
    const ready = readyGlossary(groups);
    const question = Array.from({ length: 200 }, () => "trigger").join(" ");
    glossaryExpansion(question, ready, null);
    const started = performance.now();
    for (let i = 0; i < 10; i++) expect(glossaryExpansion(question, ready, null).alternatives).toEqual([]);
    // Each of 2,000 terms compared at each of 200 words took tens of milliseconds a question.
    expect((performance.now() - started) / 10).toBeLessThan(8);
    expect(glossaryExpansion(`trigger w7x3 ${question}`, ready, null).alternatives).toHaveLength(9);
  });

  it("keeps a budget of alternatives, those of longer matched terms first, the same for the same glossary", () => {
    const many = [
      group(["start", ...Array.from({ length: 9 }, (_, i) => `a${i}x`)]),
      ...Array.from({ length: 4 }, (_, g) => group([`long phrase ${g}`, ...Array.from({ length: 9 }, (_, i) => `b${g}${i}x`)])),
    ];
    const question = ["start", ...Array.from({ length: 4 }, (_, g) => `long phrase ${g}`)].join(" ");
    const got = alternatives(question, many).map((a) => a.words);
    expect(got).toHaveLength(MAX_GLOSSARY_ALTERNATIVES);
    // The phrases' alternatives (36) come before the single word's, so these 32 are all theirs.
    expect(got.every((w) => w.startsWith("b"))).toBe(true);
    expect(alternatives(question, many).map((a) => a.words)).toEqual(got);
    // At most 64 words: eight-word alternatives fill it with eight.
    const wordy = [group(["x", ...Array.from({ length: 9 }, (_, i) => Array.from({ length: 8 }, (_, j) => `w${i}${j}`).join(" "))])];
    expect(alternatives("x", wordy)).toHaveLength(8);
  });
});

describe("alternativesQuery and glossaryCredit", () => {
  it("searches whole words, as written and without accents, a phrase as its words in order", () => {
    const a = expand("old town", [group(["old town", "Città vecchia", "bins"])]).alternatives;
    expect(alternativesQuery(a)).toBe("((città | citta) <-> vecchia) | bins");
    expect(alternativesQuery([])).toBeNull();
  });

  it("does not search again the spelling the question holds, nor a common word an accent hides", () => {
    // The question's own search looks for «citta»: the glossary's looks only for «città».
    expect(alternativesQuery(expand("citta", [group(["citta", "città", "town"])]).alternatives)).toBe("città | town");
    expect(alternativesQuery(expand("town", [group(["citta", "città", "town"])]).alternatives)).toBe("citta | città");
    expect(alternativesQuery(expand("old town", [group(["old town", "città"])]).alternatives)).toBe("(città | citta)");
    // «ít» without its accent is «it», which would find any page.
    expect(alternativesQuery(expand("help desk", [group(["help desk", "ít"])]).alternatives)).toBe("ít");
  });

  it("credits the question's words to a passage holding an alternative, as whole words, with or without accents", () => {
    const a = expand("old town hours", [group(["old town", "città vecchia"]), group(["oracle", "art"])]).alternatives;
    const credit = glossaryCredit(a, (w) => stem(w));
    // The term the question holds, as one part.
    expect([...credit(searchTokens("Visite alla citta vecchia"))]).toEqual(["old town"]);
    expect([...credit(searchTokens("Visite alla Città Vecchia"))]).toEqual(["old town"]);
    const b = expand("oracle", [group(["oracle", "art"])]).alternatives;
    expect([...glossaryCredit(b, (w) => stem(w))(searchTokens("An article"))]).toEqual([]);
    expect([...glossaryCredit(b, (w) => stem(w))(searchTokens("Modern art"))]).toEqual(["oracle"]);
  });
});

describe("glossaryHits", () => {
  const p = (id: string, content: string) => ({ id, title: id, heading: null, content });
  const a = expand("rubbish timetable", [group(["rubbish", "refuse collection"])]).alternatives;
  const credit = glossaryCredit(a, (w) => stem(w));
  const terms = new Set(["rubbish", "timetable"]);

  it("keeps the glossary search's hits that cover the question, through it or with its own words, in their order", () => {
    const found = [p("g1", "refuse collection"), p("g2", "refuse collection timetable"), p("g3", "nothing"), p("g4", "the timetable"), p("g5", "refuse")];
    expect(glossaryHits(found, terms, credit).map((c) => c.id)).toEqual(["g1", "g2", "g4"]);
  });
});

describe("withGlossaryPassages", () => {
  const held: Record<string, number> = { o1: 1, o2: 1, o3: 2, g1: 2, g2: 1, m1: 2, m2: 3 };
  const merge = (own: string[], extra: string[], moving: string[], holding: string[] = []) =>
    withGlossaryPassages(own, extra, (x) => held[x]!, (x) => moving.includes(x), (x) => holding.includes(x));

  it("puts a passage that moves before the first of the question's own that does not and holds fewer, and the others after", () => {
    expect(merge(["o1", "o2"], ["g1", "g2"], ["g1", "g2"])).toEqual(["g1", "o1", "o2", "g2"]);
    // One that does not move goes after the question's own, whatever it holds.
    expect(merge(["o1", "o2"], ["g1"], [])).toEqual(["o1", "o2", "g1"]);
    // Ties: the question's own first.
    expect(merge(["o3", "o1"], ["g1"], ["g1"])).toEqual(["o3", "g1", "o1"]);
  });

  it("moves one of the question's own only up, so its place is the same whoever found it", () => {
    expect(merge(["o1", "o2", "m1"], [], ["m1"])).toEqual(["m1", "o1", "o2"]);
    // Never down: above one that holds more it stays where it was.
    expect(merge(["o1", "m1", "o3"], [], ["m1"])).toEqual(["m1", "o1", "o3"]);
    expect(merge(["o3", "m1", "o1"], [], ["m1"])).toEqual(["o3", "m1", "o1"]);
    expect(merge(["o3", "o1", "m2"], ["g1"], ["m2", "g1"])).toEqual(["m2", "o3", "g1", "o1"]);
  });

  it("never puts a passage that moves above one that holds the question's glossary term itself", () => {
    // o1 holds fewer of the question's terms, but holds the glossary's term as the question writes it.
    expect(merge(["o1", "o2"], ["g1"], ["g1"], ["o1"])).toEqual(["o1", "g1", "o2"]);
    expect(merge(["o1", "o2", "m1"], [], ["m1"], ["o2"])).toEqual(["o1", "o2", "m1"]);
    expect(merge(["o1", "o2", "o3", "m2"], [], ["m2"], ["o1"])).toEqual(["o1", "m2", "o2", "o3"]);
  });
});

describe("quotes and the glossary", () => {
  const passage = (title: string, content: string, more: Partial<SourcePassage> = {}): SourcePassage => ({
    index: 1, chunkId: title, documentId: title, sourceId: "s", title, url: null, heading: title, content, published: null, modified: null, ...more,
  });
  const municipality = [{ words: ["municipality"], stands: ["registry"] }];

  it("counts a glossary term in the title or heading as the question's word it stands for, only for a word the passage lacks", () => {
    const office = passage("Municipality office", "Certificates, Monday to Friday.");
    // Without the glossary's term, the passage has none of the question's words: not quoted.
    expect(quotablePassages([office], { query: "registry", floor: 0.25 })).toEqual([]);
    const held = { ...office, equivalents: municipality };
    expect(quotablePassages([held], { query: "registry", floor: 0.25 })).toEqual([held]);
    // In the text only it counts for nothing ("con SPID o CIE" in an answer about signing in).
    const inText = passage("Certificates", "The municipality issues certificates.", { equivalents: municipality });
    expect(quotablePassages([inText], { query: "registry certificates", floor: 0.75 })).toEqual([]);
    // It never moves a word the passage has in its text up to its title.
    expect(quotablePassages([passage("Municipality office", "The registry is here.", { equivalents: municipality })], { query: "registry", floor: 0.25 })).toEqual([]);
    // A term for another word does not count.
    expect(quotablePassages([{ ...office, equivalents: [{ words: ["municipality"], stands: ["town"] }] }], { query: "registry", floor: 0.25 })).toEqual([]);
  });

  it("helps only an answer that would quote nothing without it, and quotes a glossary passage only with its term in the title or heading", () => {
    const own = passage("Registry", "Certificates, Monday to Friday.");
    const found = passage("Municipality office", "Certificates.", { glossary: true, equivalents: municipality });
    // The question's own give something to quote: as without a glossary.
    expect(quotablePassages([own, found], { query: "registry", floor: 0.25 }).map((p) => p.title)).toEqual(["Registry"]);
    expect(quotablePassages([found, own], { query: "registry", floor: 0.25 }).map((p) => p.title)).toEqual(["Registry"]);
    // They give nothing: the glossary's passage with its term in its heading is quoted, not one with it in its text only.
    const elsewhere = passage("Certificates", "Ask the municipality.", { glossary: true, equivalents: municipality });
    expect(quotablePassages([elsewhere, found], { query: "registry", floor: 0.25 }).map((p) => p.title)).toEqual(["Municipality office"]);
    // Nor one quotable by the question's other words alone: without its term in its title or heading it may be another service's page.
    const another = passage("Certificate cost", "Pay at the municipality.", { glossary: true, equivalents: municipality });
    expect(quotablePassages([another], { query: "certificate cost registry", floor: 0.25 })).toEqual([]);
    expect(quotablePassages([{ ...another, title: "Municipality certificate cost", heading: "Municipality certificate cost" }], { query: "certificate cost registry", floor: 0.25 })).toHaveLength(1);
  });

  it("never quotes a verified answer only the glossary found alone", async () => {
    const va = passage("Municipality office hours?", "Municipality office hours?\n\nMonday to Friday.", { verified: true, glossary: true, equivalents: municipality });
    const page = passage("Municipality office", "Certificates, Monday to Friday.", { index: 2, equivalents: municipality });
    const cited = async (sources: SourcePassage[]) => {
      const req = { sources, question: "registry", quotesFloor: 0.25, language: "en", signal: new AbortController().signal, messages: [] } as unknown as ChatRequest;
      for await (const c of new ExtractiveChat().stream(req)) if (c.type === "sources") return c.sources.map((s) => s.title);
      return [];
    };
    expect(await cited([va, page])).toEqual(["Municipality office hours?", "Municipality office"]);
    // The same answer found by the question's own words is the team's answer: quoted alone.
    expect(await cited([{ ...va, glossary: undefined }, page])).toEqual(["Municipality office hours?"]);
  });

  it("judges a verified answer by every way its question is asked, glossary terms included", () => {
    const q = "Where do I get certificates?\nCertificates from the municipality";
    const va = passage("Where do I get certificates?", indexedText(questionLines(q), "At the desk on the ground floor."), { verified: true, equivalents: municipality });
    expect(quotablePassages([va], { query: "registry", floor: 0.5 })).toEqual([va]);
    expect(quotablePassages([{ ...va, verified: false }], { query: "registry", floor: 0.25 })).toEqual([]);
  });
});

describe("withinTime", () => {
  const later = <T>(ms: number, value: T, fail = false) => new Promise<T>((resolve, reject) => setTimeout(() => (fail ? reject(new Error("late failure")) : resolve(value)), ms));
  const warnings = () => {
    const seen: string[] = [];
    return { seen, log: { warn: (_: unknown, msg: string) => void seen.push(msg) } };
  };

  it("gives the work's result when it comes in time, and nothing when it fails, with a warning", async () => {
    const w = warnings();
    expect(await withinTime(500, w.log, "glossary", later(5, "found"))).toBe("found");
    expect(await withinTime(500, w.log, "glossary", later(5, "x", true))).toBeNull();
    expect(w.seen).toEqual(["glossary failed; searching without it"]);
  });

  it("goes on without work that is too slow, ignores its later result and handles its later failure", async () => {
    const unhandled: unknown[] = [];
    const spy = (reason: unknown) => void unhandled.push(reason);
    process.on("unhandledRejection", spy);
    try {
      const w = warnings();
      const slowOk = later(600, "late");
      const slowFail = later(600, "late", true);
      const started = Date.now();
      expect(await withinTime(10, w.log, "glossary", slowOk)).toBeNull();
      expect(await withinTime(10, w.log, "glossary", slowFail)).toBeNull();
      expect(Date.now() - started).toBeLessThan(500);
      await expect(slowOk).resolves.toBe("late");
      await new Promise((r) => setTimeout(r, 200));
      expect(unhandled).toEqual([]);
      expect(w.seen).toEqual(["glossary too slow; searching without it", "glossary too slow; searching without it", "glossary failed; searching without it"]);
    } finally {
      process.off("unhandledRejection", spy);
    }
  });
});

describe("cleanGlossary and storedGlossary", () => {
  it("trims terms, collapses spaces, keeps a term once in any case and both spellings with and without accents", () => {
    expect(cleanGlossary([group(["  Città  vecchia ", "città vecchia", "citta vecchia", "old  town"], "it")])).toEqual([group(["Città vecchia", "citta vecchia", "old town"], "it")]);
  });

  it("refuses what the search could not use, with the reason and the group", () => {
    const reason = (groups: ReturnType<typeof group>[]) => {
      try {
        cleanGlossary(groups);
        return null;
      } catch (err) {
        return (err as { details: unknown }).details;
      }
    };
    expect(reason([group(["ok", "—"])])).toEqual({ reason: "glossary_term_empty", group: 0 });
    expect(reason([group(["ok", "terms"]), group(["Same", "same"])])).toEqual({ reason: "glossary_group_short", group: 1 });
    expect(reason([group(["ok", "one two three four five six seven eight nine"])])).toEqual({ reason: "glossary_term_words", group: 0 });
    expect(reason([group(["IT", "a"])])).toEqual({ reason: "glossary_group_unsearchable", group: 0 });
    expect(reason([group(["ok", "terms"], "zz")])).toEqual({ reason: "glossary_language_unknown", group: 0 });
    expect(reason([group(["IT", "informatica"], "it")])).toBeNull();
  });

  it("reads stored groups defensively", () => {
    expect(storedGlossary(null)).toEqual([]);
    expect(storedGlossary([{ terms: ["a", "b"] }, { terms: ["only"] }, "x", { terms: "a,b" }, { terms: ["c", 3, "d"], language: "it" }])).toEqual([group(["a", "b"]), group(["c", "d"], "it")]);
  });

  it("is written by those who write the knowledge and recorded with its own name", () => {
    expect(routePermission("PUT", "/v1/admin/search-glossary")).toBe("knowledge:write");
    expect(routePermission("GET", "/v1/admin/search-glossary")).toBe("config:read");
    expect(auditAction("PUT", "/v1/admin/search-glossary")?.action).toBe("search-glossary.upsert");
  });

  it("fails the admin's read when the database does, while a search reads none and goes on", async () => {
    const failing = (() => Promise.reject(new Error("connection lost"))) as unknown as Sql;
    await expect(loadGlossary(failing, "ten_x")).rejects.toThrow("connection lost");
    await expect(readGlossary(failing, createLogger("silent"), "ten_x")).resolves.toEqual([]);
  });
});

describe.skipIf(!DB)("search glossary (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
  });

  afterAll(async () => {
    if (!sql) return;
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  /** A tenant with a manual source holding `docs`, an assistant on it, and its admin API. */
  const tenant = async (docs: { title: string; content: string }[]) => {
    const tenantId = await createTenant(sql, `Glossary ${Math.random()}`);
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${k.key}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    };
    const src = await call("POST", "/sources", { name: "Town pages", type: "manual" });
    for (const d of docs) expect((await call("PUT", `/sources/${src.body.id as string}/documents`, d)).status).toBe(200);
    const assistant = await call("POST", "/assistants", { name: "Help", sourceIds: [src.body.id] });
    /** The admin's test search: titles, a glossary passage marked with «+». */
    const titles = async (q: string, limit = 20) => {
      const r = await call("GET", `/assistants/${assistant.body.id as string}/search?q=${encodeURIComponent(q)}&limit=${limit}`);
      expect(r.status).toBe(200);
      return (r.body.results as { title: string; glossary?: boolean }[]).map((x) => (x.glossary ? `+${x.title}` : x.title));
    };
    /** The API's search, as a visitor's page calls it: its titles. */
    const widget = await call("POST", "/widgets", { assistantId: assistant.body.id, name: "Site", allowedOrigins: [ORIGIN] });
    const visitor = async () => {
      const r = await app.request("/v1/sessions", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ widgetId: (widget.body.widget as { id: string }).id, anonymousId: "anon-glossary-abcdefghijklmnop" }) });
      expect(r.status).toBe(201);
      return ((await r.json()) as { token: string }).token;
    };
    const search = async (q: string, limit: number) => {
      const r = await app.request("/v1/search", { method: "POST", headers: { origin: ORIGIN, authorization: `Bearer ${await visitor()}`, "content-type": "application/json" }, body: JSON.stringify({ query: q, limit }) });
      expect(r.status).toBe(200);
      return ((await r.json()) as { results: { title: string }[] }).results.map((x) => x.title);
    };
    const save = async (groups: ReturnType<typeof group>[] | { terms: string[] }[]) => {
      const now = await call("GET", "/search-glossary");
      return call("PUT", "/search-glossary", { groups, revision: now.body.revision });
    };
    return { tenantId, call, titles, search, save };
  };

  it("applies a saved glossary to the next search and its removal to the one after, and refuses a stale save", async () => {
    const t = await tenant([
      { title: "Refuse collection", content: "Bins are emptied every Tuesday morning." },
      { title: "Library", content: "The library opens at nine." },
    ]);
    expect(await t.call("GET", "/search-glossary")).toEqual({ status: 200, body: { groups: [], revision: 0 } });
    expect(await t.titles("rubbish timetable")).toEqual([]);

    const saved = await t.call("PUT", "/search-glossary", { groups: [{ terms: ["rubbish", " Refuse   collection "] }], revision: 0 });
    expect(saved).toEqual({ status: 200, body: { groups: [group(["rubbish", "Refuse collection"])], revision: 1, crowded: [] } });
    expect(await t.titles("rubbish timetable")).toEqual(["+Refuse collection"]);

    // A save from the revision before is refused, names the revision now, and changes nothing.
    const stale = await t.call("PUT", "/search-glossary", { groups: [], revision: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatchObject({ details: { reason: "changed", revision: 1 } });
    expect(await t.titles("rubbish timetable")).toEqual(["+Refuse collection"]);

    const short = await t.call("PUT", "/search-glossary", { groups: [{ terms: ["Same", "same"] }], revision: 1 });
    expect(short.status).toBe(400);
    expect(short.body.error).toMatchObject({ details: { reason: "glossary_group_short", group: 0 } });

    expect(await t.call("PUT", "/search-glossary", { groups: [], revision: 1 })).toEqual({ status: 200, body: { groups: [], revision: 2, crowded: [] } });
    expect(await t.titles("rubbish timetable")).toEqual([]);
    const [row] = await sql<{ search_glossary: unknown }[]>`SELECT search_glossary FROM tenants WHERE id = ${t.tenantId}`;
    expect(row!.search_glossary).toBeNull();
  });

  it("answers a failed read of the glossary with an error, never with an empty glossary", async () => {
    const t = await tenant([]);
    await sql`ALTER TABLE tenants RENAME COLUMN search_glossary TO search_glossary_away`;
    try {
      expect((await t.call("GET", "/search-glossary")).status).toBe(500);
      expect((await t.call("PUT", "/search-glossary", { groups: [], revision: 0 })).status).toBe(500);
    } finally {
      await sql`ALTER TABLE tenants RENAME COLUMN search_glossary_away TO search_glossary`;
    }
  });

  it("never pushes an exact match out of the results, however many pages use the other term", async () => {
    const t = await tenant([
      { title: "Rubbish", content: "What goes in the rubbish bin." },
      ...Array.from({ length: 26 }, (_, i) => ({ title: `Refuse collection area ${i}`, content: "Refuse collection: refuse collection days and refuse collection points." })),
    ]);
    expect((await t.save([group(["rubbish", "refuse collection"])])).status).toBe(200);
    const found = await t.titles("rubbish");
    expect(found[0]).toBe("Rubbish");
    expect(found.length).toBeGreaterThan(1);
    // Its 27 pages are written one by one through the API.
  }, 60_000);

  it("keeps the question's own passages as they are, at every rank, and gives the glossary's after them", async () => {
    const t = await tenant([
      ...[1, 2, 3].map((i) => ({ title: `General ${i}`, content: `Anagrafe anagrafe anagrafe: general notes ${i}.` })),
      ...[4, 5, 6, 7].map((i) => ({ title: `Office ${i}`, content: `The anagrafe desk, room ${i}.` })),
      // Holds the question's word twice and the other term often: the question's own fourth, and the glossary's first.
      { title: "Both", content: "Anagrafe, anagrafe. Servizi demografici, servizi demografici, servizi demografici." },
      ...["A", "B", "C", "D"].map((x) => ({ title: `Servizi demografici ${x}`, content: `Servizi demografici, sportello ${x}.` })),
    ]);
    const before6 = await t.titles("anagrafe", 6);
    const before5 = await t.titles("anagrafe", 5);
    const before3 = await t.titles("anagrafe", 3);
    expect(before6).toHaveLength(6);
    expect(before6.slice(3)).toEqual(["Both", expect.stringMatching(/^Office/), expect.stringMatching(/^Office/)]);
    expect((await t.save([group(["anagrafe", "servizi demografici"])])).status).toBe(200);
    for (const [limit, before] of [[6, before6], [5, before5], [3, before3]] as const) {
      const after = await t.titles("anagrafe", limit);
      // The same passages in the same order, then the glossary's, marked, each page once.
      expect(after.slice(0, limit)).toEqual(before);
      expect(after.slice(limit)).toHaveLength(GLOSSARY_EXTRA);
      expect(after.slice(limit).every((x) => !before.includes(x.slice(1)) && (x.startsWith("+Servizi demografici") || x === "+Both"))).toBe(true);
      expect(new Set(after).size).toBe(after.length);
    }
    // The API's search never gives more than its limit: here the query's own, as they were.
    expect(await t.search("anagrafe", 5)).toEqual(before5);
    expect(await t.search("anagrafe", 3)).toEqual(before3);
    // With room left, the glossary's fill it, in the API's search too.
    expect(await t.titles("servizi demografici", 20)).toEqual(expect.arrayContaining(["+General 1", "+Office 7", "Servizi demografici D"]));
    // The API's results are citations: unmarked, the query's own first.
    const room = await t.search("servizi demografici", 10);
    expect(room).toHaveLength(10);
    expect(room.slice(0, 5).sort()).toEqual(["Both", "Servizi demografici A", "Servizi demografici B", "Servizi demografici C", "Servizi demografici D"]);
    expect(room.slice(5).every((x) => /^(General|Office) /.test(x))).toBe(true);
    // One place left free: an answer gets one of the glossary's there, and none past it.
    const one = await t.titles("servizi demografici", 6);
    expect(one).toHaveLength(6);
    expect(one.filter((x) => x.startsWith("+"))).toHaveLength(1);
  });

  it("gives an answer a page the glossary finds before the question's own that hold fewer of its words", async () => {
    const t = await tenant([
      ...[1, 2, 3, 4, 5, 6].map((i) => ({ title: `Library ${i}`, content: `Opening hours of reading room ${i}.` })),
      { title: "Registry notes", content: "The anagrafe keeps the population register." },
      { title: "Servizi demografici", content: "Servizi demografici: opening hours Monday to Friday, 9 to 12." },
    ]);
    const before = await t.titles("anagrafe opening hours", 6);
    expect(before.filter((x) => x.startsWith("Library"))).toHaveLength(before.length);
    expect((await t.save([group(["anagrafe", "servizi demografici"])])).status).toBe(200);
    const after = await t.titles("anagrafe opening hours", 6);
    // The office's page first, then every one of the question's own, in their order.
    expect(after[0]).toBe("+Servizi demografici");
    expect(after.slice(1)).toEqual(before);
    // The API's search keeps its limit and the query's own first.
    expect(await t.search("anagrafe opening hours", 6)).toEqual(before);
  });

  it("finds pages with and without accents, and pages for an abbreviation, never pages for a common word", async () => {
    const t = await tenant([
      { title: "Città vecchia", content: "Visite guidate nel centro storico." },
      { title: "Citta alta", content: "Visite guidate senza accenti." },
      { title: "Ufficio informatica", content: "Assistenza ai computer degli uffici." },
      { title: "Contatti", content: "Scrivi a info@example.it per tutto." },
    ]);
    expect((await t.save([group(["old town", "Città vecchia"]), group(["upper town", "Città alta"]), group(["IT", "informatica"])])).status).toBe(200);
    expect(await t.titles("old town")).toEqual(["+Città vecchia"]);
    // The alternative written with accents also finds the page that has none.
    expect(await t.titles("upper town")).toEqual(["+Citta alta"]);
    expect(await t.titles("IT")).toEqual(["+Ufficio informatica"]);
    expect(await t.titles("informatica")).toEqual(["Ufficio informatica"]);
  });

  it("never adds a passage with the same words as one given, however short, and names crowded terms and question languages", async () => {
    const t = await tenant([
      { title: "town", content: "open daily" },
      { title: "citta", content: "open daily" },
      { title: "Borgo", content: "Market on Mondays." },
    ]);
    const saved = await t.save([group(["town", "citta", "borgo"])]);
    expect(saved.body.crowded).toEqual([]);
    expect(await t.titles("town")).toEqual(["town", "+Borgo"]);
    const four = Array.from({ length: 4 }, (_, g) => group(["door", ...Array.from({ length: 9 }, (_, i) => `d${g}${i}x`)]));
    expect((await t.save(four)).body.crowded).toEqual([{ term: "door", alternatives: 36 }]);
    // A group can be for any language a question is recognised in, as the console offers.
    const defaults = await t.call("GET", "/defaults");
    expect(defaults.body.detectable).toEqual(expect.arrayContaining(["it", "en", "ko", "zh"]));
  });

  it("lets an answer that only quotes passages quote a page only the glossary finds, and the check of a suggestion count it", async () => {
    const t = await tenant([{ title: "Municipality office", content: "Municipality office: certificates, Monday to Friday." }]);
    // Keyword search only, the default floor of quotes.
    const quotesOn = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] }, quotesMinRelevance: 0.25 });
    const [row] = await sql<{ id: string }[]>`SELECT id FROM assistants WHERE tenant_id = ${t.tenantId}`;
    const assistant = (await getAssistant(sql, t.tenantId, row!.id))!;
    const log = createLogger("silent");
    const quoted = async () => {
      const sources = await retrieve(sql, quotesOn.forTenant(t.tenantId).searchFor(assistant.model_alias), log, { tenantId: t.tenantId, sourceIds: assistant.source_ids, access: ["public"], query: "registry" });
      return quotedPassages({ sources, question: "registry", quotesFloor: 0.25 }).map((p) => p.title);
    };
    const checked = async () => (await checkText({ sql, models: quotesOn, log }, assistant, "registry")).answered;
    expect(await quoted()).toEqual([]);
    expect(await checked()).toBe(false);
    expect((await t.save([group(["registry", "municipality"])])).status).toBe(200);
    expect(await quoted()).toEqual(["Municipality office"]);
    expect(await checked()).toBe(true);
  });

  /** Every source of a test organization, and a keyword search over them with the given access (no models). */
  const allSources = async (tenantId: string) => (await sql<{ id: string }[]>`SELECT id FROM knowledge_sources WHERE tenant_id = ${tenantId} ORDER BY id`).map((r) => r.id);
  const keywordOnlyModels = { embeddings: null, reranker: null };
  const silent = createLogger("silent");
  const find = async (tenantId: string, query: string, more: { access?: string[]; exclude?: string[]; reranker?: unknown } = {}) =>
    retrieve(sql, { embeddings: null, reranker: (more.reranker ?? null) as null }, silent, {
      tenantId, sourceIds: await allSources(tenantId), access: more.access ?? ["public"], query, ...(more.exclude ? { exclude: more.exclude } : {}),
    });
  const marked = (list: SourcePassage[]) => list.map((x) => (x.glossary ? `+${x.title}` : x.title));

  it("never lets a glossary term quote another service's page or put it first: one «CIE» is one term, not four", async () => {
    const t = await tenant([{ title: "Ristampa PIN della carta d'identità elettronica", content: "Per la ristampa del PIN della carta d'identità elettronica si va allo sportello con un documento." }]);
    const answers = await t.call("POST", "/sources", { name: "Risposte", type: "answers" });
    const va = { question: "Come entro nei servizi online con SPID o CIE?", answer: "Dall'area personale, con SPID o CIE." };
    expect((await t.call("PUT", `/sources/${answers.body.id as string}/answers`, va)).status).toBe(200);
    expect((await t.save([group(["CIE", "carta d'identità elettronica", "carta di identità"])])).status).toBe(200);
    const q = "ho perso il pin della carta d'identità elettronica";
    const found = await find(t.tenantId, q);
    expect(found[0]!.title).toBe("Ristampa PIN della carta d'identità elettronica");
    expect(quotedPassages({ sources: found, question: q, quotesFloor: 0.25 }).map((x) => x.title)).toEqual(["Ristampa PIN della carta d'identità elettronica"]);
    // The check of a suggested question names no verified answer for it.
    const both = await t.call("POST", "/assistants", { name: "Both", sourceIds: await allSources(t.tenantId) });
    const assistant = (await getAssistant(sql, t.tenantId, both.body.id as string))!;
    const quotesOn = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] }, quotesMinRelevance: 0.25 });
    expect(await checkText({ sql, models: quotesOn, log: silent }, assistant, q)).toMatchObject({ answered: true, verifiedAnswerId: null });
  });

  it("never names a verified answer only the glossary found as the answer to a suggested question, even when it comes first", async () => {
    const t = await tenant([]);
    const answers = await t.call("POST", "/sources", { name: "Answers", type: "answers" });
    expect((await t.call("PUT", `/sources/${answers.body.id as string}/answers`, { question: "Municipality office hours?", answer: "Monday to Friday." })).status).toBe(200);
    const assistant = (await getAssistant(sql, t.tenantId, (await t.call("POST", "/assistants", { name: "Answers", sourceIds: [answers.body.id] })).body.id as string))!;
    const quotesOn = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] }, quotesMinRelevance: 0.25 });
    const check = () => checkText({ sql, models: quotesOn, log: silent }, assistant, "registry");
    expect((await check()).answered).toBe(false);
    expect((await t.save([group(["registry", "municipality office"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, "registry"))).toEqual(["+Municipality office hours?"]);
    expect(await check()).toMatchObject({ answered: true, verifiedAnswerId: null });
    // Found by the question's own words it is the team's answer.
    expect((await checkText({ sql, models: quotesOn, log: silent }, assistant, "municipality office hours")).verifiedAnswerId).not.toBeNull();
  });

  it("gives a page only the glossary finds only when it covers the question, and none of a source the caller may not read or of chunks already given", async () => {
    const t = await tenant([
      { title: "Refuse collection", content: "Bins are emptied every Tuesday morning." },
      { title: "Reading room and refuse collection", content: "The reading room has a refuse collection point, open during opening hours." },
    ]);
    const staff = await t.call("POST", "/sources", { name: "Crews", type: "manual", access: ["staff"] });
    expect((await t.call("PUT", `/sources/${staff.body.id as string}/documents`, { title: "Crew rota", content: "Refuse collection rota for the crews." })).status).toBe(200);
    expect((await t.save([group(["rubbish", "refuse collection"]), group(["library", "reading room"])])).status).toBe(200);
    // Three terms: a page with one of them through the glossary does not cover the question; one with two does.
    expect(marked(await find(t.tenantId, "rubbish library hours"))).toEqual(["+Reading room and refuse collection"]);
    // The staff's source only for those who may read it.
    expect(marked(await find(t.tenantId, "rubbish"))).not.toContain("+Crew rota");
    expect(marked(await find(t.tenantId, "rubbish", { access: ["staff"] }))).toContain("+Crew rota");
    // A follow-up's search leaves out the chunks the answer already gave, the glossary's too.
    const first = await find(t.tenantId, "rubbish");
    const given = first.filter((x) => x.glossary).map((x) => x.chunkId);
    expect(given.length).toBeGreaterThan(0);
    const again = await find(t.tenantId, "rubbish", { exclude: given });
    expect(again.map((x) => x.chunkId).filter((id) => given.includes(id))).toEqual([]);
  });

  it("adds no page that lacks the question's other words when its own passages already hold every term", async () => {
    const t = await tenant([
      { title: "Civil records", content: "Civil records telephone 0123 45 67." },
      { title: "Registry office listing", content: "Registry office: every service in a list." },
      { title: "Registry office contacts", content: "Registry office telephone 0123 45 68." },
    ]);
    expect((await t.save([group(["civil records", "registry office"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, "civil records telephone"))).toEqual(["Civil records", "+Registry office contacts"]);
  });

  it("adds no page that holds none of the question's other words, even when its own passages do not hold every term", async () => {
    const t = await tenant([
      { title: "Address book", content: "The address of every office." },
      { title: "Municipality office listing", content: "Municipality office: every service in a list." },
      { title: "Municipality office contacts", content: "Municipality office address: Main Street 1." },
    ]);
    expect((await t.save([group(["registry", "municipality office"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, "registry address"))).toEqual(["Municipality office contacts", "Address book"]);
  });

  it("counts the question's other words as whole words: «perso» is not in «personale»", async () => {
    const t = await tenant([
      { title: "Documento perso", content: "Se hai perso un documento, fai denuncia." },
      { title: "Ufficio servizi demografici", content: "Sportello per il personale interno." },
    ]);
    expect((await t.save([group(["anagrafe", "ufficio servizi demografici"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, "anagrafe perso documento"))).toEqual(["Documento perso"]);
  });

  it("gives a passage the glossary's terms for its quotes only when it holds every other word of the question", async () => {
    const t = await tenant([{ title: "Museo della città", content: "Le ultime mostre del museo egizio." }]);
    expect((await t.save([group(["comune", "città"])])).status).toBe(200);
    const q = "ultime notizie dal comune";
    const found = await find(t.tenantId, q);
    expect(marked(found)).toEqual(["+Museo della città"]);
    expect(found[0]!.equivalents).toBeUndefined();
    expect(quotedPassages({ sources: found, question: q, quotesFloor: 0.25 })).toEqual([]);
  });

  it("never puts a passage above the page that holds the question's glossary term itself", async () => {
    const t = await tenant([
      { title: "Rilascio carta d'identità elettronica", content: "Quando posso fissare l'appuntamento per il rilascio della carta d'identità elettronica? Entro sei mesi dalla scadenza." },
      { title: "Ristampa PIN della CIE", content: "Clicca qui per prenotare un appuntamento allo sportello." },
    ]);
    const q = "prenotare appuntamento carta d'identità elettronica";
    const before = marked(await find(t.tenantId, q));
    expect(before[0]).toBe("Rilascio carta d'identità elettronica");
    expect((await t.save([group(["CIE", "carta d'identità elettronica", "carta di identità"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, q))[0]).toBe("Rilascio carta d'identità elettronica");
  });

  it("keeps a page holding the glossary's term first when it says the question's other word otherwise, in another form or another word", async () => {
    const cie = group(["CIE", "carta d'identità elettronica", "carta di identità"]);
    const firstAfter = async (docs: { title: string; content: string }[], q: string) => {
      const t = await tenant(docs);
      expect(marked(await find(t.tenantId, q))[0]).toBe(docs[0]!.title);
      expect((await t.save([cie])).status).toBe(200);
      return marked(await find(t.tenantId, q))[0];
    };
    // Another word: the other service's page names the term by another name and something else («Ristampa PIN»).
    expect(
      await firstAfter(
        [
          { title: "Rilascio carta d'identità elettronica", content: "Quando posso fissare l'appuntamento per il rilascio della carta d'identità elettronica? Entro sei mesi dalla scadenza." },
          { title: "Ristampa PIN della CIE", content: "Clicca qui per prenotare un appuntamento allo sportello." },
        ],
        "prenotare carta d'identità elettronica",
      ),
    ).toBe("Rilascio carta d'identità elettronica");
    // Another form: «appuntamenti» for «appuntamento».
    expect(
      await firstAfter(
        [
          { title: "Rilascio carta d'identità elettronica", content: "Gli appuntamenti per il rilascio della carta d'identità elettronica si fissano online." },
          { title: "Ristampa PIN della CIE", content: "Per la ristampa del PIN serve un appuntamento allo sportello." },
        ],
        "appuntamento carta d'identità elettronica",
      ),
    ).toBe("Rilascio carta d'identità elettronica");
  });

  it("keeps a page holding the glossary's term above an office's page named only by the alternative, which still comes below it", async () => {
    const office = "Ufficio servizi demografici";
    const after = async (docs: { title: string; content: string }[], q: string) => {
      const t = await tenant(docs);
      expect(marked(await find(t.tenantId, q))[0]).toBe("Anagrafe");
      expect((await t.save([group(["anagrafe", "ufficio servizi demografici"])])).status).toBe(200);
      const list = marked(await find(t.tenantId, q)).map((x) => x.replace(/^\+/, ""));
      expect(list[0]).toBe("Anagrafe");
      expect(list.some((x) => x.includes(office))).toBe(true);
    };
    // The question's other word in another form («appuntamenti»), also when its language is too unclear to read it.
    await after(
      [
        { title: "Anagrafe", content: "All'anagrafe gli appuntamenti si fissano online: anagrafe, anagrafe." },
        { title: office, content: "Per prendere un appuntamento allo sportello." },
      ],
      "come prendere un appuntamento all'anagrafe",
    );
    await after(
      [
        { title: "Anagrafe", content: "All'anagrafe l'appuntamento si fissa online: anagrafe, anagrafe." },
        { title: office, content: "Per prendere appuntamenti allo sportello." },
      ],
      "appuntamenti anagrafe",
    );
    // A listing that only names the term, against the office's page named by the alternative and the question's word.
    await after(
      [
        { title: "Anagrafe", content: "Anagrafe: elenco dei servizi, anagrafe, anagrafe." },
        { title: `Orari ${office}`, content: "Orari: dal lunedì al venerdì." },
      ],
      "orari anagrafe",
    );
  });

  it("keeps a page that holds the glossary's term in its other number above a page named only by the alternative", async () => {
    const t = await tenant([
      { title: "Mensa", content: "Il modulo di iscrizione alla mensa si consegna a scuola." },
      { title: "Ufficio refezione scolastica", content: "Il modulo di iscrizione si invia online." },
    ]);
    const q = "modulo iscrizione online mense";
    expect((await t.save([group(["mense", "refezione scolastica"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, q)).map((x) => x.replace(/^\+/, ""))).toEqual(["Mensa", "Ufficio refezione scolastica"]);
  });

  it("never lets a page named only by a broader term of the group go above the page holding the term asked, whatever words they share", async () => {
    const t = await tenant([
      {
        title: "Rilascio carta d'identità elettronica",
        content:
          "Carta d'identità elettronica: quando posso fissare l'appuntamento per il rilascio della carta d'identità elettronica? La carta d'identità elettronica si richiede entro sei mesi dalla scadenza.",
      },
      { title: "Carta di identità", content: "Carta di identità cartacea: si può prenotare solo per urgenze documentate." },
    ]);
    // «carta di identità» is the paper card too: it says less than «carta d'identità elettronica».
    const q = "come prenotare la carta d'identità elettronica?";
    expect(marked(await find(t.tenantId, q))[0]).toBe("Rilascio carta d'identità elettronica");
    expect((await t.save([group(["CIE", "carta d'identità elettronica", "carta di identità"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, q))[0]).toBe("Rilascio carta d'identità elettronica");
    // Also when the term asked shares no word with the broader one («CIE»): words alone cannot tell it from an office's name.
    const u = await tenant([
      { title: "Rilascio CIE", content: "CIE: quando posso fissare l'appuntamento per il rilascio della CIE? La CIE si richiede entro sei mesi dalla scadenza." },
      { title: "Carta di identità", content: "Carta di identità cartacea: si può prenotare solo per urgenze documentate." },
    ]);
    expect(marked(await find(u.tenantId, "come prenotare la CIE?"))[0]).toBe("Rilascio CIE");
    expect((await u.save([group(["CIE", "carta d'identità elettronica", "carta di identità"])])).status).toBe(200);
    expect(marked(await find(u.tenantId, "come prenotare la CIE?"))[0]).toBe("Rilascio CIE");
  });

  it("keeps a listing that names the question's glossary term above an office's page named only by the alternative, which still comes", async () => {
    const t = await tenant([
      { title: "Library", content: "Hours: nine to twelve. Hours in summer: nine to eleven. Hours on Saturday: closed." },
      { title: "Registry services", content: "Registry: every service of the registry, registry certificates, registry records." },
      { title: "Municipality office", content: "Hours: Monday to Friday." },
    ]);
    const before = marked(await find(t.tenantId, "registry hours"));
    expect(before.indexOf("Registry services")).toBeLessThan(before.indexOf("Municipality office"));
    expect((await t.save([group(["registry", "municipality office"])])).status).toBe(200);
    const after = marked(await find(t.tenantId, "registry hours"));
    expect(after.indexOf("Registry services")).toBeLessThan(after.indexOf("Municipality office"));
    expect(after[0]).toBe("Registry services");
  });

  it("judges a page given whole or by two passages by the text given: a section holding the glossary's term keeps it above", async () => {
    const office = "Ufficio servizi demografici";
    // The office's page holds the question's other word; a short page holds it, and the term, in sections apart.
    const page = (title: string, sections: string[]) => ({ title, content: `# ${title}\n\n${sections.join("\n\n")}` });
    const t = await tenant([
      page("Anagrafe", ["## Chi siamo\n\nL'anagrafe tiene i registri della popolazione: anagrafe, anagrafe.", "## Appuntamenti\n\nUn appuntamento si fissa online.", "## Dove\n\nPiazza del municipio 1."]),
      { title: office, content: "Per prendere un appuntamento allo sportello." },
    ]);
    const q = "appuntamento anagrafe";
    expect(marked(await find(t.tenantId, q))[0]).toBe("Anagrafe");
    expect((await t.save([group(["anagrafe", "ufficio servizi demografici"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, q))[0]).toBe("Anagrafe");
    // The section matched first lacks the term; another section given with it holds it.
    const u = await tenant([
      page("Sportello al cittadino", ["## Orari\n\nOrari e telefono: orari del lunedì, orari del giovedì, orari estivi, orari festivi.", "## Anagrafe\n\nCertificati e residenza.", "## Dove\n\nPiazza del municipio 1."]),
      { title: office, content: "Orari: dal lunedì al venerdì, la mattina, nei giorni feriali scritti alla porta dell'ufficio e sul sito del comune. Telefono 0123 456." },
    ]);
    const before = await find(u.tenantId, "orari telefono anagrafe");
    expect(before[0]).toMatchObject({ title: "Sportello al cittadino", matched: { heading: "Sportello al cittadino › Orari" } });
    expect((await u.save([group(["anagrafe", "ufficio servizi demografici"])])).status).toBe(200);
    expect(marked(await find(u.tenantId, "orari telefono anagrafe"))[0]).toBe("Sportello al cittadino");
    const r = "orari anagrafe";
    // Another section given with it names the office as the mover does: as many of the question's terms, it stays above.
    const v = await tenant([
      page("Sportello al cittadino", ["## Orari\n\nOrari: lunedì e giovedì. Orari estivi: solo il lunedì. Orari festivi: chiuso.", `## ${office}\n\nCertificati e residenza.`, "## Dove\n\nPiazza del municipio 1."]),
      { title: office, content: "Orari: dal lunedì al venerdì, la mattina, nei giorni feriali scritti alla porta dell'ufficio." },
    ]);
    expect((await find(v.tenantId, r))[0]).toMatchObject({ title: "Sportello al cittadino", matched: { heading: "Sportello al cittadino › Orari" } });
    expect((await v.save([group(["anagrafe", "ufficio servizi demografici"])])).status).toBe(200);
    expect(marked(await find(v.tenantId, r))[0]).toBe("Sportello al cittadino");
    // The page given whole holds the term in another section and fewer of the question's words than the office's page:
    // the term keeps it above, and the office comes second.
    const w = await tenant([
      page("Permessi comunali", ["## Sosta\n\nSosta riservata ai disabili: sosta per disabili in centro, sosta per disabili alla stazione.", "## Anagrafe\n\nCertificati e residenza.", "## Dove\n\nPiazza del municipio 1."]),
      { title: office, content: "Permessi di sosta per disabili: si ritirano allo sportello, la mattina, nei giorni feriali scritti alla porta dell'ufficio. Telefono 0123 456." },
    ]);
    const e = "permessi sosta disabili telefono anagrafe";
    expect((await find(w.tenantId, e))[0]).toMatchObject({ title: "Permessi comunali", matched: { heading: "Permessi comunali › Sosta" } });
    expect((await w.save([group(["anagrafe", "ufficio servizi demografici"])])).status).toBe(200);
    expect(marked(await find(w.tenantId, e)).slice(0, 2)).toEqual(["Permessi comunali", office]);
  });

  it("moves nothing above a page that holds the glossary's term itself when the question has no other words", async () => {
    const t = await tenant([
      { title: "Registry", content: "Registry, registry, registry." },
      { title: "Municipality office and reading room", content: "Desk on the ground floor." },
    ]);
    expect((await t.save([group(["registry", "municipality office"]), group(["library", "reading room"])])).status).toBe(200);
    expect(marked(await find(t.tenantId, "registry library"))).toEqual(["Registry", "+Municipality office and reading room"]);
  });

  it("never quotes alone, or names for a suggested question, a verified answer the glossary placed first", async () => {
    const t = await tenant([{ title: "Orari di apertura degli uffici", content: "Orari degli uffici: dal lunedì al venerdì, dalle 9 alle 12. Orari estivi: dalle 9 alle 11. Orari del sabato: chiuso." }]);
    const answers = await t.call("POST", "/sources", { name: "Risposte", type: "answers" });
    expect((await t.call("PUT", `/sources/${answers.body.id as string}/answers`, { question: "Quali sono gli orari dei musei della città?", answer: "I musei sono aperti dal martedì alla domenica, dalle 10 alle 18." })).status).toBe(200);
    const q = "orari del comune";
    const cited = async () => {
      const req = { sources: await find(t.tenantId, q), question: q, quotesFloor: 0.25, language: "it", signal: new AbortController().signal, messages: [] } as unknown as ChatRequest;
      for await (const c of new ExtractiveChat().stream(req)) if (c.type === "sources") return c.sources.map((s) => s.title);
      return [];
    };
    expect(await cited()).toEqual(["Orari di apertura degli uffici", "Quali sono gli orari dei musei della città?"]);
    expect((await t.save([group(["citta", "città", "comune"])])).status).toBe(200);
    const found = await find(t.tenantId, q);
    expect(found.map((x) => [x.title, !!x.glossaryRaised])).toEqual([["Quali sono gli orari dei musei della città?", true], ["Orari di apertura degli uffici", false]]);
    expect(await cited()).toHaveLength(2);
    const all = await t.call("POST", "/assistants", { name: "All", sourceIds: await allSources(t.tenantId) });
    const assistant = (await getAssistant(sql, t.tenantId, all.body.id as string))!;
    const quotesOn = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] }, quotesMinRelevance: 0.25 });
    expect(await checkText({ sql, models: quotesOn, log: silent }, assistant, q)).toMatchObject({ answered: true, verifiedAnswerId: null });
  });

  it("adds no page that holds fewer than half the question's other words, even with places free", async () => {
    const t = await tenant([
      { title: "Passport renewal", content: "Passport renewal: the fee and the deadline are on the national portal." },
      { title: "Municipality office parking", content: "Municipality office: the parking fee at the town hall." },
    ]);
    expect((await t.save([group(["registry", "municipality office"])])).status).toBe(200);
    // Through the glossary the parking page covers the question (the office and «fee»), but holds one of its four other words.
    expect(marked(await find(t.tenantId, "registry passport renewal fee deadline"))).toEqual(["Passport renewal"]);
  });

  it("moves a page up by its terms only without a ranking by meaning: after a reranker's it stays where the reranker put it", async () => {
    const t = await tenant([
      { title: "Library", content: "Opening hours, opening hours: nine to twelve. Opening hours in summer: nine to eleven." },
      { title: "Municipality office", content: "Opening hours: Monday to Friday." },
    ]);
    expect(marked(await find(t.tenantId, "registry opening hours"))).toEqual(["Library", "Municipality office"]);
    expect((await t.save([group(["registry", "municipality office"])])).status).toBe(200);
    // The office's page holds every term through the glossary: it goes first.
    expect(marked(await find(t.tenantId, "registry opening hours"))).toEqual(["Municipality office", "Library"]);
    const asListed = { id: "rerank", model: "same", rerank: async (_q: string, docs: string[], top: number) => docs.map((_, i) => i).slice(0, top) };
    expect(marked(await find(t.tenantId, "registry opening hours", { reranker: asListed }))).toEqual(["Library", "Municipality office"]);
  });

  it("moves a page up only when its title or heading names a term by another word and it holds every other word, whoever found it", async () => {
    const t = await tenant([
      { title: "Library", content: "Opening hours, opening hours: nine to twelve. Opening hours in summer: nine to eleven." },
      { title: "Municipality office", content: "Opening hours: Monday to Friday." },
      // The other word in its text only.
      { title: "Front desk", content: "Municipality office opening hours: Tuesday." },
    ]);
    const before = marked(await find(t.tenantId, "registry opening hours"));
    expect((await t.save([group(["registry", "municipality office"])])).status).toBe(200);
    const after = marked(await find(t.tenantId, "registry opening hours"));
    expect(after[0]).toBe("Municipality office");
    // The others keep the order the search gave them.
    expect(after.slice(1)).toEqual(before.filter((x) => x !== "Municipality office"));
    // The question's own word in a title: that page's place is the search's, and none goes above it by the glossary.
    const r = await tenant([
      { title: "Passport photo size", content: "The photo is recent and has a light background." },
      { title: "Registry at the municipality office", content: "Bring your old passport to the desk on the ground floor, and a recent photo of the right size." },
      { title: "Municipality office", content: "Appointments are on Monday morning. We check the size of the photo before we send the passport on." },
    ]);
    const listed = marked(await find(r.tenantId, "registry passport photo size"));
    expect(listed).toEqual(["Passport photo size", "Registry at the municipality office", "Municipality office"]);
    expect((await r.save([group(["registry", "municipality office"])])).status).toBe(200);
    expect(marked(await find(r.tenantId, "registry passport photo size"))).toEqual(listed);
    // One that lacks a word of the question («summer») stays where the search put it.
    const u = await tenant([
      { title: "Opening hours", content: "Opening hours, opening hours: nine to twelve." },
      { title: "Municipality office", content: "Opening hours: Monday to Friday." },
    ]);
    const was = marked(await find(u.tenantId, "registry opening hours summer"));
    expect((await u.save([group(["registry", "municipality office"])])).status).toBe(200);
    expect(marked(await find(u.tenantId, "registry opening hours summer"))).toEqual(was);
  });

  it("answers with the question's own passages when the glossary's search is ended by the database or waited for too long", async () => {
    const t = await tenant([
      { title: "Città vecchia", content: "Visite guidate nel centro storico." },
      { title: "Old town walks", content: "Old town tours every Sunday." },
    ]);
    expect((await t.save([group(["old town", "Città vecchia"])])).status).toBe(200);
    expect(await t.titles("old town")).toEqual(["Old town walks", "+Città vecchia"]);
    const saved = { ...GLOSSARY_TIME };
    /** The search while another connection keeps the passages locked for `ms`: both searches wait for it. */
    const whileLocked = async (q: string, ms: number) => {
      let locked!: () => void;
      const taken = new Promise<void>((r) => (locked = r));
      const lock = sql.begin(async (tx) => {
        await tx`LOCK TABLE chunks IN ACCESS EXCLUSIVE MODE`;
        locked();
        await new Promise((r) => setTimeout(r, ms));
      });
      await taken;
      const found = await t.titles(q);
      await lock;
      return found;
    };
    try {
      // The database ends the glossary's statement; the question's own search waits for the lock and answers.
      Object.assign(GLOSSARY_TIME, { statementMs: 300, waitMs: 10_000 });
      expect(await whileLocked("old town", 2000)).toEqual(["Old town walks"]);
      // The search stops waiting for the glossary; its result, which comes once the lock is gone, is not used.
      Object.assign(GLOSSARY_TIME, { statementMs: 10_000, waitMs: 300 });
      expect(await whileLocked("old town", 2000)).toEqual(["Old town walks"]);
    } finally {
      Object.assign(GLOSSARY_TIME, saved);
    }
    // Nothing is left behind: the next search uses the glossary again.
    expect(await t.titles("old town")).toEqual(["Old town walks", "+Città vecchia"]);
  });
});

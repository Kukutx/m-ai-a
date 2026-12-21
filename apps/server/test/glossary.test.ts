/**
 * The organization's search glossary (1.0.55): which question terms match a group, the keyword query and coverage
 * with the group's other terms, how a saved glossary is cleaned, and, with TEST_DATABASE_URL, that a save applies
 * to the next search and removing it to the one after.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { routePermission } from "../src/auth/permissions.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { cleanGlossary, glossaryCredit, glossaryMatches, MAX_GLOSSARY_EXPANSIONS, storedGlossary, withGlossary } from "../src/knowledge/glossary.js";
import { withWordForms } from "../src/knowledge/retrieve.js";
import { searchTokens, toTsQuery } from "../src/knowledge/tokenize.js";
import { auditAction } from "../src/lib/audit.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const group = (terms: string[], language: string | null = null) => ({ terms, language });

describe("glossaryMatches", () => {
  const groups = [group(["waste collection", "refuse collection", "bin day"]), group(["città", "town"], "it")];

  it("finds a term as whole words in any case and with or without accents, a phrase only in its order", () => {
    expect(glossaryMatches("When is WASTE collection?", groups, null)).toEqual([{ words: ["waste", "collection"], others: [["refuse", "collection"], ["bin", "day"]] }]);
    expect(glossaryMatches("la citta di notte", groups, null)).toEqual([{ words: ["citta"], others: [["town"]] }]);
    expect(glossaryMatches("collection of waste", groups, null)).toEqual([]);
    // Whole words only: a longer word that starts with the term is not it.
    expect(glossaryMatches("wastewater collection", groups, null)).toEqual([]);
    expect(glossaryMatches("anything", [], null)).toEqual([]);
  });

  it("applies a group with a language to questions in it and to those whose language is unclear", () => {
    expect(glossaryMatches("città", groups, "it")).toHaveLength(1);
    expect(glossaryMatches("città", groups, null)).toHaveLength(1);
    expect(glossaryMatches("città", groups, "en")).toEqual([]);
  });

  it("searches each other term once, and at most MAX_GLOSSARY_EXPANSIONS of them", () => {
    const twice = [group(["alpha", "omega"]), group(["beta", "omega"])];
    expect(glossaryMatches("alpha beta", twice, null).flatMap((m) => m.others)).toEqual([["omega"]]);
    const many = [group(["start", ...Array.from({ length: 9 }, (_, i) => `a${i}x`)]), ...Array.from({ length: 5 }, (_, g) => group([`start${g}`, ...Array.from({ length: 9 }, (_, i) => `b${g}${i}x`)]))];
    const question = ["start", ...Array.from({ length: 5 }, (_, g) => `start${g}`)].join(" ");
    expect(glossaryMatches(question, many, null).flatMap((m) => m.others)).toHaveLength(MAX_GLOSSARY_EXPANSIONS);
  });
});

describe("withGlossary and glossaryCredit", () => {
  const matches = glossaryMatches("waste collection days", [group(["waste collection", "refuse collection", "bins"])], null);

  it("adds the other terms to the keyword query, a phrase as its words in order", () => {
    expect(withGlossary(toTsQuery(["waste", "collection", "days"]), matches)).toBe("waste:* | collection:* | days:* | (refuse:* <-> collection:*) | bins:*");
    expect(withGlossary(null, matches)).toBe("(refuse:* <-> collection:*) | bins:*");
    expect(withGlossary("a:*", [])).toBe("a:*");
    expect(withGlossary(null, [])).toBeNull();
  });

  it("credits the question's words of a match to a passage that holds another term of its group", () => {
    const credit = glossaryCredit(matches, null);
    // Folded as the search's terms are ("collection" searches as "collect…").
    expect([...credit(searchTokens("Refuse collections are on Tuesday"))].sort()).toEqual(["collect", "waste"]);
    expect([...credit(searchTokens("collection refuse"))]).toEqual([]);
    expect([...glossaryCredit([], null)(searchTokens("refuse collection"))]).toEqual([]);
  });

  it("lets withWordForms keep a passage that covers the question only through the glossary", () => {
    const m = glossaryMatches("rubbish timetable", [group(["rubbish", "refuse collection"])], null);
    const passage = { id: "p1", title: "Refuse collection", heading: null, content: "Bins are emptied on Tuesday." };
    const terms = ["rubbish", "timetable"];
    expect(withWordForms([passage], terms, [], terms)).toEqual([]);
    const credit = { terms: glossaryCredit(m, null), forms: glossaryCredit(m, null) };
    // One of two words found through the glossary: more than a third.
    expect(withWordForms([passage], terms, [], terms, credit)).toEqual([passage]);
  });
});

describe("cleanGlossary and storedGlossary", () => {
  it("trims terms, collapses spaces and keeps each term once in any case and with or without accents", () => {
    expect(cleanGlossary([group(["  Città  vecchia ", "citta vecchia", "old  town"], "it")])).toEqual([group(["Città vecchia", "old town"], "it")]);
  });

  it("refuses a term with no letter or digit and a group left with fewer than two terms", () => {
    expect(() => cleanGlossary([group(["ok", "—"])])).toThrow(/no letter or digit/);
    expect(() => cleanGlossary([group(["ok", "terms"]), group(["Same", "same"])])).toThrow(/group 2 needs at least two/);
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

  it("applies a saved glossary to the next search, and its removal to the one after", async () => {
    const tenantId = await createTenant(sql, "Glossary test");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${k.key}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    };
    const src = await call("POST", "/sources", { name: "Town pages", type: "manual" });
    expect(src.status).toBe(201);
    const sourceId = src.body.id as string;
    expect((await call("PUT", `/sources/${sourceId}/documents`, { title: "Refuse collection", content: "Bins are emptied every Tuesday morning." })).status).toBe(200);
    expect((await call("PUT", `/sources/${sourceId}/documents`, { title: "Library", content: "The library opens at nine." })).status).toBe(200);
    const assistant = await call("POST", "/assistants", { name: "Help", sourceIds: [sourceId] });
    const titles = async (q: string) => {
      const r = await call("GET", `/assistants/${assistant.body.id as string}/search?q=${encodeURIComponent(q)}`);
      expect(r.status).toBe(200);
      return (r.body.results as { title: string }[]).map((x) => x.title);
    };

    expect(await call("GET", "/search-glossary")).toEqual({ status: 200, body: { groups: [] } });
    expect(await titles("rubbish timetable")).toEqual([]);

    const saved = await call("PUT", "/search-glossary", { groups: [{ terms: ["rubbish", " Refuse   collection "] }] });
    expect(saved).toEqual({ status: 200, body: { groups: [{ terms: ["rubbish", "Refuse collection"], language: null }] } });
    expect(await titles("rubbish timetable")).toEqual(["Refuse collection"]);
    // Both ways: the other term finds what the first one names (here the same page, by its own words).
    expect(await titles("refuse collection")).toEqual(["Refuse collection"]);

    const short = await call("PUT", "/search-glossary", { groups: [{ terms: ["Same", "same"] }] });
    expect(short.status).toBe(400);
    expect(short.body.error).toMatchObject({ details: { reason: "glossary_group_short", group: 0 } });
    // A refused save leaves the glossary as it was.
    expect(await titles("rubbish timetable")).toEqual(["Refuse collection"]);

    expect(await call("PUT", "/search-glossary", { groups: [] })).toEqual({ status: 200, body: { groups: [] } });
    expect(await titles("rubbish timetable")).toEqual([]);
    const [row] = await sql<{ search_glossary: unknown }[]>`SELECT search_glossary FROM tenants WHERE id = ${tenantId}`;
    expect(row!.search_glossary).toBeNull();
  });
});

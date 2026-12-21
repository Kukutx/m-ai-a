/**
 * robots.txt rules: matched in linear time with the results of the RegExp matcher before (RFC 9309 and common
 * examples, and random rules against it), with limits on a rule's length and the number of rules that skip and log
 * the rest instead of freezing the server. The sync part needs TEST_DATABASE_URL (the schema is dropped and
 * recreated); it is skipped otherwise.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import type { Services } from "../src/http/env.js";
import { parseRobots, ROBOTS_MAX_RULES, ROBOTS_RULE_MAX_CHARS, robotsAllows, robotsRuleMatches, type Robots } from "../src/knowledge/crawl.js";
import { ingestSource } from "../src/knowledge/ingest.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

/** The matcher of 1.0.54 and before (a RegExp per rule), as the reference, on inputs small enough for it. */
function regexMatches(rule: string, path: string): boolean {
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${body.join(".*")}${anchored ? "$" : ""}`).test(path);
}
function regexAllows(robots: Robots, path: string): boolean {
  let best = -1;
  let allowed = true;
  for (const r of robots.disallow) if (regexMatches(r, path) && r.length > best) [best, allowed] = [r.length, false];
  for (const r of robots.allow) if (regexMatches(r, path) && r.length >= best) [best, allowed] = [r.length, true];
  return allowed;
}

/** The same numbers on every run (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const textOf = (next: () => number, alphabet: string, max: number) => Array.from({ length: Math.floor(next() * (max + 1)) }, () => alphabet[Math.floor(next() * alphabet.length)]).join("");

const robots = (disallow: string[], allow: string[] = []): Robots => ({ allow, disallow, sitemaps: [] });
/** A rule with `k` stars that matches no path without a `b`: the RegExp matcher backtracked through every split. */
const stars = (k: number) => `/${"*a".repeat(k - 1)}*b`;
const PATH_40 = `/${"a".repeat(39)}`;
const elapsed = (fn: () => void) => {
  const at = performance.now();
  fn();
  return performance.now() - at;
};

describe("robots.txt rules", () => {
  it("match as RFC 9309 and the common examples say", () => {
    const cases: [rule: string, path: string, matches: boolean][] = [
      // RFC 9309 2.2.3: `$` ends the pattern, `*` is any run of characters; other characters, `$` elsewhere too, are themselves.
      ["/this/path/exactly$", "/this/path/exactly", true],
      ["/this/path/exactly$", "/this/path/exactly/more", false],
      ["/this/*/exactly", "/this/any/thing/exactly", true],
      ["/this/*/exactly", "/this/exactly", false],
      ["/path/file-with-a-%2A.html", "/path/file-with-a-%2A.html", true],
      ["/path/foo-%24", "/path/foo-%24", true],
      ["/a$b", "/a$b", true],
      ["/a$b", "/ab", false],
      // RFC 9309 5.1: a pattern that starts with `*`.
      ["*.gif$", "/example/a.gif", true],
      ["*.gif$", "/example/a.gif?x", false],
      // Matched from the path's start, as a prefix.
      ["/fish", "/fish.html", true],
      ["/fish", "/Fish.asp", false],
      ["/fish", "/catfish", false],
      ["/fish*", "/fishheads/yummy.html", true],
      ["/fish/", "/fish/?id=anything", true],
      ["/fish/", "/fish", false],
      ["/*.php", "/folder/any.php.file.html", true],
      ["/*.php", "/windows.PHP", false],
      ["/*.php$", "/folder/filename.php", true],
      ["/*.php$", "/filename.php?parameters", false],
      ["/*.php$", "/filename.php/", false],
      ["/fish*.php", "/fishheads/catfish.php?parameters", true],
      ["/fish*.php", "/Fish.PHP", false],
      ["/$", "/", true],
      ["/$", "/page", false],
      ["/*?q=", "/search?q=x", true],
      ["/a**b$", "/ab", true],
      ["/a*b*$", "/a/b", true],
      ["/a*b*c$", "/abc", true],
      ["/a*bc$", "/abcbc", true],
      ["/a*bab$", "/abab", true],
      ["/a*ba*ba$", "/abababa", true],
      ["/a*ba*ba$", "/ababa", true],
      ["/a*aa$", "/aa", false],
    ];
    for (const [rule, path, matches] of cases) {
      expect(robotsRuleMatches(rule, path), `${rule} on ${path}`).toBe(matches);
      expect(regexMatches(rule, path), `the RegExp matcher: ${rule} on ${path}`).toBe(matches);
    }
  });

  it("apply the longest rule, Allow on a tie (RFC 9309 5.1 and 5.2)", () => {
    const r = parseRobots(
      "User-Agent: *\nDisallow: *.gif$\nDisallow: /example/\nAllow: /publications/\n\nUser-Agent: foobot\nDisallow:/\nAllow:/example/page.html\n",
    );
    expect(["/example/page.html", "/publications/a.gif", "/a.gif", "/a.gifs", "/other"].map((p) => robotsAllows(r, p))).toEqual([false, true, false, true, true]);
    const longest = robots(["/example/page/disallowed.gif"], ["/example/page/"]);
    expect(robotsAllows(longest, "/example/page/disallowed.gif")).toBe(false);
    expect(robotsAllows(longest, "/example/page/allowed.gif")).toBe(true);
    expect(robotsAllows(robots(["/page"], ["/page"]), "/page")).toBe(true);
    expect(robotsAllows(robots(["/page$"], ["/page"]), "/page")).toBe(false);
  });

  it("give the RegExp matcher's results on random rules and paths", () => {
    const next = random(1055);
    for (let i = 0; i < 50_000; i++) {
      const rule = textOf(next, "/ab*$.?=", 9);
      const path = textOf(next, "/ab$.?=*", 12);
      if (robotsRuleMatches(rule, path) !== regexMatches(rule, path)) expect.fail(`${JSON.stringify(rule)} on ${JSON.stringify(path)}`);
    }
    for (let i = 0; i < 5_000; i++) {
      const list = () => Array.from({ length: Math.floor(next() * 4) }, () => `/${textOf(next, "ab*$", 6)}`);
      const r = robots(list(), list());
      const path = `/${textOf(next, "ab$", 10)}`;
      if (robotsAllows(r, path) !== regexAllows(r, path)) expect.fail(`${JSON.stringify(r)} on ${JSON.stringify(path)}`);
    }
  });

  it("answer at once for a rule with 8 stars, which took seconds with the RegExp matcher", () => {
    expect(elapsed(() => expect(robotsAllows(robots([stars(8)]), PATH_40)).toBe(true))).toBeLessThan(50);
  });

  it("answer at once for rules with 12 and 30 stars, and within a bound for the most rules of the longest length", () => {
    for (const k of [12, 30]) expect(elapsed(() => expect(robotsAllows(robots([stars(k)]), PATH_40)).toBe(true))).toBeLessThan(50);
    // The worst a site can send within the limits: every rule as long as read, each a star apart, against a long path.
    const worst = `/${"*a".repeat((ROBOTS_RULE_MAX_CHARS - 2) / 2)}b`;
    expect(worst).toHaveLength(ROBOTS_RULE_MAX_CHARS);
    const many = robots(Array.from({ length: ROBOTS_MAX_RULES }, () => worst));
    expect(elapsed(() => expect(robotsAllows(many, `/${"a".repeat(8000)}`)).toBe(true))).toBeLessThan(2000);
  });

  it("skip a rule longer than the limit and the rules past the most read, and count them", () => {
    const long = `/${"x".repeat(ROBOTS_RULE_MAX_CHARS)}`;
    const atLimit = `/${"x".repeat(ROBOTS_RULE_MAX_CHARS - 1)}`;
    expect(parseRobots(`User-agent: *\nDisallow: ${long}\nDisallow: /private\n`)).toEqual({ allow: [], disallow: ["/private"], sitemaps: [], skipped: { tooLong: 1, overLimit: 0 } });
    expect(parseRobots(`User-agent: *\nAllow: ${atLimit}\n`)).toEqual({ allow: [atLimit], disallow: [], sitemaps: [] });
    // In the file's order, Allow and Disallow together.
    const lines = Array.from({ length: ROBOTS_MAX_RULES + 5 }, (_, i) => (i % 2 ? `Allow: /a${i}` : `Disallow: /d${i}`));
    const r = parseRobots(`User-agent: *\n${lines.join("\n")}\n`);
    expect(r.allow.length + r.disallow.length).toBe(ROBOTS_MAX_RULES);
    expect([r.allow.at(-1), r.disallow.at(-1)]).toEqual([`/a${ROBOTS_MAX_RULES - 1}`, `/d${ROBOTS_MAX_RULES - 2}`]);
    expect(r.skipped).toEqual({ tooLong: 0, overLimit: 5 });
    // An ordinary file has nothing skipped, and says nothing about it.
    expect(parseRobots("User-agent: *\nDisallow: /admin\n")).toEqual({ allow: [], disallow: ["/admin"], sitemaps: [] });
  });
});

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("robots.txt rules in a sync (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let site: Server;
  let base: string;
  const long = `/docs/${"x".repeat(ROBOTS_RULE_MAX_CHARS)}`;

  beforeAll(async () => {
    site = createServer((rq, rs) => {
      if (rq.url === "/robots.txt") return void rs.writeHead(200, { "content-type": "text/plain" }).end(`User-agent: *\nDisallow: ${long}\nDisallow: /docs/private\n`);
      if (rq.url === "/docs/") return void rs.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><title>Documenti</title></head><body><main><h1>Documenti</h1><p>Gli orari dello sportello sono indicati in questa pagina.</p><a href="/docs/private">Riservato</a></main></body></html>`);
      rs.writeHead(404).end();
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", INGEST_ALLOW_PRIVATE_NETWORKS: "true" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
  });

  afterAll(async () => {
    site?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("logs the rules it skipped, and reads the site by the others", async () => {
    const lines: Record<string, unknown>[] = [];
    const out = new Writable({
      write(chunk, _enc, done) {
        lines.push(JSON.parse(String(chunk)) as Record<string, unknown>);
        done();
      },
    });
    const tenantId = await createTenant(sql, "Comune di esempio");
    const src = await createSource(sql, tenantId, { name: "Sito", type: "website", url: `${base}/docs/`, access: ["public"], maxPages: 10 });
    await ingestSource({ ...s.ingest, log: createLogger("warn", out) }, tenantId, src.id);
    expect(lines).toContainEqual(expect.objectContaining({ msg: "robots.txt has rules past the limits read; those were skipped", sourceId: src.id, origin: base, tooLong: 1, overLimit: 0, maxChars: ROBOTS_RULE_MAX_CHARS, maxRules: ROBOTS_MAX_RULES }));
    const docs = await sql<{ url: string }[]>`SELECT url FROM documents WHERE source_id = ${src.id}`;
    expect(docs.map((d) => d.url)).toEqual([`${base}/docs/`]);
  });
});

/**
 * robots.txt rules: matched in linear time with the results of the RegExp matcher before (RFC 9309 and common
 * examples, and random rules against it), with limits on the length and number of Allow rules that skip and log the
 * rest, while every Disallow rule applies. The sync part needs TEST_DATABASE_URL (the schema is dropped and
 * recreated); it is skipped otherwise.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createSource, createTenant } from "../src/db/store.js";
import type { Services } from "../src/http/env.js";
import { crawl, parseRobots, ROBOTS_MATCH_MAX, ROBOTS_MAX_RULES, ROBOTS_RULE_MAX_CHARS, robotsAllows, robotsRuleMatches, type Robots } from "../src/knowledge/crawl.js";
import { collectSitemapUrls, ingestSource } from "../src/knowledge/ingest.js";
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

  it("answer at once for rules with 12 and 30 stars, and within a bound for the largest file read", () => {
    for (const k of [12, 30]) expect(elapsed(() => expect(robotsAllows(robots([stars(k)]), PATH_40)).toBe(true))).toBeLessThan(50);
    const path = `/${"a".repeat(8000)}`;
    // Long rules, each a star apart, as many as the limits read.
    const worst = `/${"*a".repeat((ROBOTS_RULE_MAX_CHARS - 2) / 2)}b`;
    expect(worst).toHaveLength(ROBOTS_RULE_MAX_CHARS);
    const many = robots(Array.from({ length: ROBOTS_MAX_RULES }, () => worst));
    expect(elapsed(() => expect(robotsAllows(many, path)).toBe(true))).toBeLessThan(2000);
    // Every Disallow rule is read: a file of the most fetchRobots reads (512 KiB), all short rules that search the path.
    const line = "Disallow: /*ab\n";
    const full = parseRobots(`User-agent: *\n${line.repeat(Math.floor((512 * 1024) / line.length))}`);
    expect(full.disallow.length).toBeGreaterThan(30_000);
    expect(elapsed(() => expect(robotsAllows(full, path)).toBe(true))).toBeLessThan(5000);
  });

  it("compare at most a set number of characters for one address, whatever the file and the address hold", () => {
    // As many different rules with a star as a file of 512 KiB holds, and an address that has the start of each.
    const rules = Array.from({ length: 29_000 }, (_, i) => `/*z${i.toString(36).padStart(4, "0")}z`);
    const many = robots(rules);
    // The limits of time leave room for a slower machine.
    expect(elapsed(() => expect(robotsAllows(many, `/${"za".repeat(100_000)}`)).toBe(false))).toBeLessThan(2000);
    // One rule alone, long, that nearly matches at each place of the address.
    const half = "a".repeat(50_000);
    expect(elapsed(() => expect(robotsAllows(robots([`/*${half}b${half}`]), `/${"a".repeat(800_000)}`)).toBe(false))).toBeLessThan(2000);
    // An address of a common length is matched with every rule.
    expect(robotsAllows(many, `/${"za".repeat(340)}`)).toBe(true);
    expect(robotsAllows(many, "/orari?p=z00rsz")).toBe(false);
    // Rules without a star, or few with one, leave room for a very long address.
    const long = `/${"za".repeat(100_000)}`;
    expect(robotsAllows(robots(Array.from({ length: 29_000 }, (_, i) => `/chiusa/${i}`)), long)).toBe(true);
    expect(robotsAllows(robots(rules.slice(0, 200)), long)).toBe(true);
    // At the limit it is still matched; a character more and the address counts as closed.
    const thousand = robots(rules.slice(0, 1000));
    const room = ROBOTS_MATCH_MAX / (1000 * rules[0]!.length);
    expect(robotsAllows(thousand, `/${"a".repeat(room - 1)}`)).toBe(true);
    expect(robotsAllows(thousand, `/${"a".repeat(room)}`)).toBe(false);
  });

  it("are read in linear time from lines with long runs of spaces", () => {
    // About a millisecond here: the limit leaves room for a slower machine.
    const spaces = " ".repeat(128 * 1024);
    let read: Robots | undefined;
    expect(
      elapsed(() => {
        read = parseRobots(`User-agent: *\nDisallow:${spaces}/a\u2028b\nDisallow${spaces}:${spaces}/private\nAllow:${spaces}/private/aperta${spaces}\n`);
      }),
    ).toBeLessThan(2000);
    // A line with a line separator inside is no rule.
    expect(read).toEqual({ allow: ["/private/aperta"], disallow: ["/private"], sitemaps: [] });
  });

  it("answer quickly for many pages", () => {
    const r = parseRobots(`User-agent: *\n${Array.from({ length: 30_000 }, (_, i) => `Disallow: /*${i}x\n`).join("")}Allow: /notizie/tutte\n`);
    const t = process.cpuUsage();
    let open = 0;
    for (let i = 0; i < 2000; i++) if (robotsAllows(r, `/notizie/tutte/${i}`)) open++;
    const used = process.cpuUsage(t);
    expect(open).toBe(2000);
    expect((used.user + used.system) / 1000).toBeLessThan(1000);
  });

  it("give the event loop its turn between many pages", { timeout: 60_000 }, async () => {
    // Each list holds the loop for over 3 seconds when it is read without a pause: the limit leaves room for a busy machine.
    const most = 2000;
    /** The longest wait of the event loop while `run` works. */
    const held = async (run: () => Promise<unknown>) => {
      const delay = monitorEventLoopDelay({ resolution: 5 });
      const turn = () => new Promise((ok) => setTimeout(ok, 30));
      delay.enable();
      await turn();
      await run();
      await turn();
      delay.disable();
      return delay.max / 1e6;
    };
    const slowly = () => {
      for (const at = performance.now(); performance.now() - at < 5; );
      return true;
    };
    const start = "https://example.org/";
    const pages = Array.from({ length: 700 }, (_, i) => `${start}p/${i}`);
    expect(await held(() => crawl([start], { maxPages: 701, accept: slowly }, async (u) => (u === start ? pages : [])))).toBeLessThan(most);
    const long = Array.from({ length: 300 }, () => `${start}?${"ref=1&".repeat(16_000)}id=1`);
    expect(await held(() => crawl([start], { maxPages: 9, accept: () => true }, async (u) => (u === start ? long : [])))).toBeLessThan(most);
    const site = createServer((_rq, rs) => void rs.writeHead(200, { "content-type": "text/xml" }).end(`<urlset>${pages.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`));
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    try {
      const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/s.xml`;
      let listed: string[] = [];
      expect(await held(async () => ({ urls: listed } = await collectSitemapUrls(url, 5000, { allowPrivate: true }, { accept: slowly })))).toBeLessThan(most);
      expect(listed).toEqual(pages);
    } finally {
      site.close();
    }
  });

  it("keep every Disallow rule, whatever its length and number, and skip only Allow rules past the limits", () => {
    const long = `/${"x".repeat(ROBOTS_RULE_MAX_CHARS)}`;
    const atLimit = `/${"x".repeat(ROBOTS_RULE_MAX_CHARS - 1)}`;
    // A Disallow rule longer than the limit is read, and applies.
    const longRule = `/docs/${"x".repeat(3000)}`;
    const withLong = parseRobots(`User-agent: *\nDisallow: ${longRule}\nDisallow: /private\n`);
    expect(withLong).toEqual({ allow: [], disallow: [longRule, "/private"], sitemaps: [] });
    expect(robotsAllows(withLong, `${longRule}/pagina`)).toBe(false);
    expect(robotsAllows(withLong, "/docs/altro")).toBe(true);
    // An Allow rule longer than the limit is skipped and counted: what it would allow stays forbidden.
    const longAllow = parseRobots(`User-agent: *\nAllow: ${long}\nDisallow: /x\n`);
    expect(longAllow).toEqual({ allow: [], disallow: ["/x"], sitemaps: [], skipped: { tooLong: 1, overLimit: 0 } });
    expect(robotsAllows(longAllow, long)).toBe(false);
    expect(parseRobots(`User-agent: *\nAllow: ${atLimit}\n`)).toEqual({ allow: [atLimit], disallow: [], sitemaps: [] });
    // Allow rules past the most read are skipped and counted; the Disallow rules before and after them all apply.
    const allows = (n: number) => Array.from({ length: n }, (_, i) => `Allow: /notizie/${i}\n`).join("");
    const r = parseRobots(`User-agent: *\nDisallow: /bozze/\n${allows(ROBOTS_MAX_RULES + 5)}Disallow: /riservato/\n`);
    expect(r.allow).toHaveLength(ROBOTS_MAX_RULES);
    expect(r.allow.at(-1)).toBe(`/notizie/${ROBOTS_MAX_RULES - 1}`);
    expect(r.disallow).toEqual(["/bozze/", "/riservato/"]);
    expect(r.skipped).toEqual({ tooLong: 0, overLimit: 5 });
    expect([robotsAllows(r, "/riservato/doc"), robotsAllows(r, "/bozze/1"), robotsAllows(r, "/notizie/1")]).toEqual([false, false, true]);
    // A page forbidden after as many rules as the limit, of either kind, stays forbidden.
    expect(robotsAllows(parseRobots(`User-agent: *\n${allows(ROBOTS_MAX_RULES)}Disallow: /riservato/\n`), "/riservato/doc")).toBe(false);
    const disallows = Array.from({ length: ROBOTS_MAX_RULES }, (_, i) => `Disallow: /old/${i}\n`).join("");
    const all = parseRobots(`User-agent: *\n${disallows}Disallow: /\n`);
    expect(all.disallow).toHaveLength(ROBOTS_MAX_RULES + 1);
    expect(robotsAllows(all, "/notizie/1")).toBe(false);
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
  const requested: string[] = [];
  const longDisallow = `/docs/${"y".repeat(3000)}`;
  // An Allow rule too long and one past the most read (both skipped), then the Disallow rules, one of them long.
  const robotsTxt =
    `User-agent: *\nAllow: /docs/private/${"x".repeat(ROBOTS_RULE_MAX_CHARS)}\n` +
    Array.from({ length: ROBOTS_MAX_RULES + 1 }, (_, i) => `Allow: /docs/n${i}\n`).join("") +
    `Disallow: /docs/private\nDisallow: ${longDisallow}\n`;
  const page = (title: string, body: string) =>
    `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;

  beforeAll(async () => {
    site = createServer((rq, rs) => {
      requested.push(rq.url!);
      const html = { "content-type": "text/html" };
      if (rq.url === "/robots.txt") return void rs.writeHead(200, { "content-type": "text/plain" }).end(robotsTxt);
      if (rq.url === "/docs/")
        return void rs.writeHead(200, html).end(page("Documenti", `Gli orari dello sportello sono indicati in questa pagina. <a href="/docs/private">Riservato</a> <a href="${longDisallow}">Archivio</a> <a href="/docs/aperta">Avvisi</a>`));
      if (rq.url === "/docs/aperta") return void rs.writeHead(200, html).end(page("Avvisi", "Gli avvisi del Comune di esempio sono pubblicati in questa pagina ogni settimana."));
      if (rq.url?.startsWith("/docs/")) return void rs.writeHead(200, html).end(page("Riservato", "Questa pagina non deve essere letta da nessun programma."));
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

  it("logs the Allow rules it skipped, and never reads a page a Disallow rule forbids", async () => {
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
    expect(lines).toContainEqual(expect.objectContaining({ msg: "robots.txt has Allow rules past the limits read; those were skipped, every Disallow rule is kept", sourceId: src.id, origin: base, tooLong: 1, overLimit: 1, maxChars: ROBOTS_RULE_MAX_CHARS, maxRules: ROBOTS_MAX_RULES }));
    expect(requested).not.toContain("/docs/private");
    expect(requested).not.toContain(longDisallow);
    expect(requested).toContain("/docs/aperta");
    const docs = await sql<{ url: string }[]>`SELECT url FROM documents WHERE source_id = ${src.id} ORDER BY url`;
    expect(docs.map((d) => d.url)).toEqual([`${base}/docs/`, `${base}/docs/aperta`]);
  });
});

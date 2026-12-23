/**
 * What a site says to a crawler, read as RFC 9309 asks (1.0.59): robots.txt groups named exactly, a robots.txt longer
 * than 512 KiB read up to there, and the signs of a page that shows its content only with JavaScript. No database: a
 * site on this machine.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crawlScope, fetchRobots, parseRobots, ROBOTS_MAX_BYTES, robotsAllows } from "../src/knowledge/crawl.js";
import { needsJavaScript } from "../src/knowledge/pageSignals.js";
import { FetchBlockedError, safeFetch } from "../src/knowledge/safeFetch.js";

const listen = (s: Server) => new Promise<string>((ok) => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

describe("robots.txt groups", () => {
  const allows = (txt: string, path: string) => robotsAllows(parseRobots(txt), path);

  it("apply to this crawler only when a User-agent line names it exactly, case aside", () => {
    // A name that only starts ours, an empty line or a longer name is another crawler's: the * group stays ours.
    for (const other of ["m", "m-ai", "", "m-ai-a-other", "embed", "embed-assistant-x"]) {
      expect(allows(`User-agent: *\nDisallow: /private\n\nUser-agent: ${other}\nDisallow: /\n`, "/public"), other).toBe(true);
      expect(allows(`User-agent: *\nDisallow: /private\n\nUser-agent: ${other}\nDisallow: /\n`, "/private/a"), other).toBe(false);
    }
    // Our name in any case, with a version after it, is ours.
    for (const ours of ["m-ai-a", "M-AI-A", "m-ai-a/1.0", " m-ai-a "]) {
      expect(allows(`User-agent: *\nDisallow: /\n\nUser-agent: ${ours}\nDisallow: /private\n`, "/public"), ours).toBe(true);
      expect(allows(`User-agent: *\nDisallow: /\n\nUser-agent: ${ours}\nDisallow: /private\n`, "/private/a"), ours).toBe(false);
    }
  });
});

describe("a robots.txt longer than the part read", () => {
  let site: Server;
  let origin = "";
  /** The file the site answers, and whether it says its length. */
  let body = "";
  let declared = true;
  beforeAll(async () => {
    site = createServer((_, res) => {
      res.writeHead(200, { "content-type": "text/plain", connection: "close", ...(declared ? { "content-length": Buffer.byteLength(body) } : {}) });
      res.end(body);
    });
    origin = await listen(site);
  });
  afterAll(() => site.close());

  it("is read up to 512 KiB, its cut last line left out, rather than taken for no rules", async () => {
    const filler = `# ${"x".repeat(78)}\n`.repeat(Math.ceil((ROBOTS_MAX_BYTES + 4096) / 81));
    // The rule cut at the limit would read "Disallow: /a" out of "/admin", which closes more than the site asked.
    const before = "User-agent: *\nDisallow: /private\n";
    const pad = ROBOTS_MAX_BYTES - before.length - "Disallow: /a".length - 1;
    body = `${before}${"#".repeat(pad)}\nDisallow: /admin\n${filler}Disallow: /late\n`;
    for (const d of [true, false]) {
      declared = d;
      const robots = await fetchRobots(origin, { allowPrivate: true });
      expect(robots.disallow, `content-length ${d}`).toEqual(["/private"]);
    }
  });

  it("is still refused whole where the caller did not ask for its beginning", async () => {
    body = "x".repeat(2048);
    await expect(safeFetch(`${origin}/robots.txt`, { allowPrivate: true, maxBytes: 1024 })).rejects.toBeInstanceOf(FetchBlockedError);
    declared = false;
    await expect(safeFetch(`${origin}/robots.txt`, { allowPrivate: true, maxBytes: 1024 })).rejects.toBeInstanceOf(FetchBlockedError);
    const cut = await safeFetch(`${origin}/robots.txt`, { allowPrivate: true, maxBytes: 1024, keepBeginning: true });
    expect([cut.bytes.length, cut.truncated]).toEqual([1024, true]);
    declared = true;
  });
});

describe("a page that shows its content only with JavaScript", () => {
  const shell = (body: string, head = '<script src="/assets/app.js"></script>') => `<!doctype html><html><head><title>Comune di esempio</title>${head}</head><body>${body}</body></html>`;

  it("is told by a <noscript> that asks for JavaScript, in any language, or by the empty element its scripts fill", () => {
    expect(needsJavaScript(shell('<noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div>'))).toBe(true);
    expect(needsJavaScript(shell("<noscript>Per visualizzare il sito abilita Javascript nel browser.</noscript>"))).toBe(true);
    for (const mount of ['<div id="root"></div>', "<div id=app>\n</div>", '<div class="x" id="__next" data-a="1"></div>', "<app-root></app-root>", '<main id="___gatsby"> </main>']) {
      expect(needsJavaScript(shell(mount)), mount).toBe(true);
    }
  });

  it("is not guessed without a script, or without such a sign", () => {
    expect(needsJavaScript(shell('<div id="root"></div>', ""))).toBe(false);
    expect(needsJavaScript(shell("<p></p>"))).toBe(false);
    expect(needsJavaScript(shell('<div id="root-menu"></div><div id="application"></div><div data-id="root"></div>'))).toBe(false);
    expect(needsJavaScript(shell("<noscript><img src=/pixel.gif></noscript>"))).toBe(false);
    // The element holds something: not empty.
    expect(needsJavaScript(shell('<div id="root"><p>Orari</p></div>'))).toBe(false);
    // A long <noscript> is the page itself for who has no scripts; one that never ends says nothing.
    expect(needsJavaScript(shell(`<noscript>${"Orari e uffici. ".repeat(200)}JavaScript</noscript>`))).toBe(false);
    expect(needsJavaScript(shell("<noscript>JavaScript"))).toBe(false);
  });

  it("is told in linear time, whatever the page holds", () => {
    const size = 256 * 1024;
    const units = ["<div ", "<div id=x ", '<div id="root" ', '<div id="root">', "<div id=root> ", "<app-root ", "<noscript ", "<noscript>", "</noscript ", " id=root ", " id", " ", "java ", "<"];
    for (const start of ["", "<div", '<div id="root">', "<noscript>java"]) {
      for (const unit of units) {
        const html = shell(start + unit.repeat(size / unit.length));
        const since = performance.now();
        needsJavaScript(html);
        // A few milliseconds; reading a character again for each tag before it takes seconds.
        expect(performance.now() - since, `${start}, then ${unit}`).toBeLessThan(1000);
      }
    }
  });
});

describe("the addresses of a crawl", () => {
  it("stay in the folder of the start page, told in linear time", () => {
    expect(crawlScope("https://x.example/it/guida/pagina.html").prefix).toBe("/it/guida/");
    expect(crawlScope("https://x.example/it/guida/").prefix).toBe("/it/guida/");
    expect(crawlScope("https://x.example").prefix).toBe("/");
    const long = "a".repeat(200_000);
    const since = performance.now();
    expect(crawlScope(`https://x.example/${long}/x`).prefix).toBe(`/${long}/`);
    expect(performance.now() - since).toBeLessThan(1000);
  });

  it("are matched with the rules of robots.txt in a bounded time, a long one too", () => {
    const rules = (n: number) => parseRobots(`User-agent: *\n${Array.from({ length: n }, (_, i) => `Disallow: /*z${i}z`).join("\n")}`);
    const long = `/cerca?${"filtro=a&".repeat(10_000)}`;
    // The rules of an ordinary site: each address is read whole, whatever its length.
    expect(robotsAllows(rules(200), long)).toBe(true);
    expect(robotsAllows(rules(200), `${long}z7z`)).toBe(false);
    expect(robotsAllows(rules(24_000), "/uffici")).toBe(true);
    // As many rules as are read of a file, and an address no page has: closed, without reading it once for each.
    const many = rules(24_000);
    robotsAllows(many, "/");
    const since = performance.now();
    expect(robotsAllows(many, `/${"a".repeat(500_000)}`)).toBe(false);
    expect(performance.now() - since).toBeLessThan(1000);
  });
});

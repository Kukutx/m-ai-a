/**
 * The look at an address before it is saved (1.0.59) keeps its time on a large site: it answers with what it knows, and
 * the server goes on with its other work meanwhile. No database: a site on this machine.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { checkAddress, CHECK_MS } from "../src/knowledge/addressCheck.js";

/** While true, a page is read without end, until whoever asked for it gives up. */
let endless = false;
vi.mock("../src/knowledge/extract.js", async (original) => {
  const real = await original<typeof import("../src/knowledge/extract.js")>();
  return {
    ...real,
    extractDocument: ((bytes, o) =>
      endless
        ? new Promise((_, reject) => o.signal?.addEventListener("abort", () => reject(new real.DocumentReadError("the upload was cancelled", true)), { once: true }))
        : real.extractDocument(bytes, o)) as typeof real.extractDocument,
  };
});

const web = new Map<string, string>();
let server: Server;
let S = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    const body = web.get(req.url!);
    res.writeHead(body === undefined ? 404 : 200, { "content-type": req.url!.endsWith(".txt") ? "text/plain" : "text/html" }).end(body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  S = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((ok) => server.close(ok)));
beforeEach(() => {
  web.clear();
  endless = false;
});

const page = (links: string[]) => `<html><head><title>Uffici</title></head><body><main><p>Gli uffici sono aperti il lunedì mattina.</p>${links.map((l) => `<a href="${l}">x</a>`).join(" ")}</main></body></html>`;
const ms = { ...CHECK_MS, sitemaps: 500, pages: 1000, all: 1500 };

it("leaves the server its turn while it counts many addresses against long rules, and stops in time", async () => {
  // As many rules as are read of a robots.txt, none of which is about these pages.
  web.set("/robots.txt", `User-agent: *\n${Array.from({ length: 24_000 }, (_, i) => `Disallow: /*z${i}z`).join("\n")}`);
  const links = Array.from({ length: 3000 }, (_, i) => `/${"uffici-e-servizi-".repeat(20)}${i}`);
  web.set("/", page(links));
  // Long enough that all of them counted in one go would show as one long wait.
  const longer = { ...ms, all: 4000 };
  let last = performance.now();
  let longest = 0;
  const waited = () => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  };
  const beat = setInterval(waited, 20);
  const since = performance.now();
  try {
    const r = await checkAddress("website", `${S}/`, { allowPrivate: true, ms: longer });
    expect(r).toMatchObject({ problems: [], more: true });
    expect(r.pages).toBeGreaterThan(0);
  } finally {
    clearInterval(beat);
    // The wait under way: a timer that had no turn has not counted it.
    waited();
  }
  expect(performance.now() - since).toBeLessThan(12_000);
  expect(longest).toBeLessThan(1500);
}, 120_000);

it("does not wait for a page still being read when its time is over", async () => {
  web.set("/", page([]));
  endless = true;
  const late = new Promise((ok) => setTimeout(() => ok("still waiting"), 10_000));
  for (const type of ["website", "url"] as const) {
    expect(await Promise.race([checkAddress(type, `${S}/`, { allowPrivate: true, ms }), late])).toMatchObject({ problems: [{ code: "no_pages", params: { failed: 1 } }] });
  }
}, 30_000);

/**
 * The web search engines of the official-sites search besides the model's own (knowledge/searchEngines.ts): the order
 * set at start-up and SearXNG's JSON API. No real engine is asked: a fake fetch answers.
 */
import { afterEach, describe, expect, it } from "vitest";
import { configureSearchEngines, hasSearchEngine, searchOrder, searxngEngine, useSearchEngines } from "../src/knowledge/searchEngines.js";
import { WebSearchFailed, type WebSearchRequest } from "../src/models/types.js";

const request = (o: Partial<WebSearchRequest> = {}): WebSearchRequest => ({
  query: "costo carta d'identità elettronica",
  domains: ["interno.gov.it"],
  maxResults: 5,
  signal: new AbortController().signal,
  ...o,
});

/** A fetch that answers `body` (as JSON) with `status`, and records the addresses asked. */
function fakeFetch(body: unknown, status = 200) {
  const asked: URL[] = [];
  const get = (async (u: URL | string) => {
    asked.push(new URL(String(u)));
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { get, asked };
}

afterEach(() => useSearchEngines(null));

describe("the order of the search engines", () => {
  it("is the model's own search alone when unset", () => {
    configureSearchEngines({});
    expect(searchOrder()).toEqual(["model"]);
    expect(hasSearchEngine()).toBe(false);
    configureSearchEngines({ order: [] });
    expect(searchOrder()).toEqual(["model"]);
  });

  it("follows the operator's order, each engine once, whatever the case", () => {
    configureSearchEngines({ order: [" SearXNG", "model", "searxng"], searxngUrl: "http://searxng.internal:8080/" });
    expect(searchOrder().map((s) => (s === "model" ? s : s.id))).toEqual(["searxng", "model"]);
    expect(hasSearchEngine()).toBe(true);
    configureSearchEngines({ order: ["searxng"], searxngUrl: "http://searxng.internal:8080" });
    expect(searchOrder().map((s) => (s === "model" ? s : s.id))).toEqual(["searxng"]);
  });

  it("refuses a name it does not know, or SearXNG without its address, and keeps the order it had", () => {
    expect(() => configureSearchEngines({ order: ["model", "bing"] })).toThrow(/unknown search engine «bing»/);
    expect(() => configureSearchEngines({ order: ["searxng"] })).toThrow(/no SearXNG address/);
    expect(searchOrder()).toEqual(["model"]);
  });
});

describe("SearXNG", () => {
  it("asks once, with the websites as site: terms, in JSON", async () => {
    const one = fakeFetch({ results: [] });
    await searxngEngine({ baseUrl: "http://searxng.internal:8080/", fetch: one.get }).search(request());
    expect(one.asked).toHaveLength(1);
    expect(`${one.asked[0]!.origin}${one.asked[0]!.pathname}`).toBe("http://searxng.internal:8080/search");
    expect(one.asked[0]!.searchParams.get("q")).toBe("costo carta d'identità elettronica site:interno.gov.it");
    expect(one.asked[0]!.searchParams.get("format")).toBe("json");
    const two = fakeFetch({ results: [] });
    await searxngEngine({ baseUrl: "http://searxng.internal:8080", fetch: two.get }).search(request({ domains: ["interno.gov.it", "inps.it"] }));
    expect(two.asked[0]!.searchParams.get("q")).toBe("costo carta d'identità elettronica (site:interno.gov.it OR site:inps.it)");
  });

  it("keeps the results on the websites only, at most as many as asked, with the date an engine gave", async () => {
    const { get } = fakeFetch({
      results: [
        { url: "https://www.interno.gov.it/it/cie", title: "CIE", publishedDate: "2026-03-02T00:00:00" },
        { url: "https://evil.example/interno.gov.it", title: "Not official" },
        { url: "https://notinterno.gov.it/cie", title: "Look-alike" },
        { url: "https://interno.gov.it/a", title: 7 },
        { url: "not an address", title: "Broken" },
        { title: "No address" },
        { url: "https://interno.gov.it/b", title: "B" },
        { url: "https://interno.gov.it/c", title: "C" },
      ],
    });
    const found = await searxngEngine({ baseUrl: "http://searxng.internal:8080", fetch: get }).search(request({ maxResults: 3 }));
    expect(found).toEqual([
      { url: "https://www.interno.gov.it/it/cie", title: "CIE", age: "2026-03-02T00:00:00" },
      { url: "https://interno.gov.it/a", title: "", age: null },
      { url: "https://interno.gov.it/b", title: "B", age: null },
    ]);
  });

  it("fails as a search that failed: an error status, no results list, no answer", async () => {
    const engine = (body: unknown, status?: number) => searxngEngine({ baseUrl: "http://searxng.internal:8080", fetch: fakeFetch(body, status).get });
    await expect(engine({ error: "busy" }, 503).search(request())).rejects.toThrow(WebSearchFailed);
    await expect(engine({ error: "busy" }, 503).search(request())).rejects.toThrow(/searxng 503/);
    await expect(engine({ answers: [] }).search(request())).rejects.toThrow(/no results list/);
    await expect(engine("<html>").search(request())).rejects.toThrow(WebSearchFailed);
    const down = searxngEngine({ baseUrl: "http://searxng.internal:8080", fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    await expect(down.search(request())).rejects.toThrow(WebSearchFailed);
  });

  it("gives up after its time, and stops when the answer is cancelled", async () => {
    const hangs = (async (_u: URL | string, init?: RequestInit) =>
      new Promise<Response>((_ok, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason)))) as typeof fetch;
    await expect(searxngEngine({ baseUrl: "http://searxng.internal:8080", timeoutMs: 20, fetch: hangs }).search(request())).rejects.toThrow(/searxng timed out/);
    const cancel = new AbortController();
    const pending = searxngEngine({ baseUrl: "http://searxng.internal:8080", timeoutMs: 10_000, fetch: hangs }).search(request({ signal: cancel.signal }));
    cancel.abort(new Error("cancelled"));
    const err = await pending.catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(WebSearchFailed);
    expect((err as Error).message).toBe("cancelled");
  });
});

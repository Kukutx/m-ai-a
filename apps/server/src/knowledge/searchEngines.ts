/**
 * Where the official-sites search (runs/officialSearch.ts) finds its pages: web search engines, in the order the
 * operator sets. `model` is the language model's own search (today Claude's, through the assistant's models, so none
 * with Bedrock or a model without one); `searxng` is a SearXNG server the operator runs (open source, it asks the
 * engines it is set to use, and can run in the operator's own network). An engine that fails, or cannot search now,
 * gives way to the next. The search words leave the server for the engine: the data-protection review covers it.
 *
 * One list per process, set at start-up (configureSearchEngines); unset, only the model's own search, as before.
 */
import { WebSearchFailed, type WebResult, type WebSearchRequest } from "../models/types.js";

/** An engine that searches the web outside the language models. */
export interface SearchEngine {
  /** Its kind, as configured («searxng»). */
  readonly id: string;
  /** Results on the request's domains only, at most `maxResults`; throws WebSearchFailed when the search fails. */
  search(req: WebSearchRequest): Promise<WebResult[]>;
}

/** An engine in the order, or the language model's own search («model»). */
export type SearchStep = SearchEngine | "model";

let order: SearchStep[] = ["model"];

/** The engines and their settings, as start-up reads them (config.ts). */
export interface SearchEngineSettings {
  /** Names in the order they are tried: «model», «searxng». Unset or empty: «model». */
  order?: readonly string[] | undefined;
  /** The SearXNG server's address (its JSON API must be on: `search.formats` with `json`). */
  searxngUrl?: string | undefined;
  timeoutMs?: number | undefined;
}

/** Names an operator may put in the order. */
export const SEARCH_ENGINE_NAMES = ["model", "searxng"] as const;

/** Set at start-up. Throws on a name it does not know, or an engine without its address, so a typo never passes. */
export function configureSearchEngines(s: SearchEngineSettings): void {
  const names = s.order?.length ? s.order : ["model"];
  const steps: SearchStep[] = [];
  for (const name of new Set(names.map((n) => n.trim().toLowerCase()))) {
    if (name === "model") steps.push("model");
    else if (name === "searxng") {
      if (!s.searxngUrl) throw new Error("the search engine order names searxng, but no SearXNG address is set");
      steps.push(searxngEngine({ baseUrl: s.searxngUrl, timeoutMs: s.timeoutMs }));
    } else throw new Error(`unknown search engine «${name}»: use ${SEARCH_ENGINE_NAMES.join(" or ")}`);
  }
  order = steps;
}

/** The order of the search, as configured. */
export const searchOrder = (): readonly SearchStep[] => order;

/** Tests: search with these instead (null restores the model's own search alone). */
export function useSearchEngines(steps: SearchStep[] | null): void {
  order = steps ?? ["model"];
}

/** True when an engine besides the model's own search is in the order. */
export const hasSearchEngine = (): boolean => order.some((s) => s !== "model");

/** `host` is `domain` or under it. */
const onDomain = (host: string, domain: string) => {
  const h = host.toLowerCase().replace(/\.$/, "");
  const d = domain.toLowerCase();
  return h === d || h.endsWith(`.${d}`);
};

/**
 * SearXNG's JSON API: one request, the query with the domains as `site:` terms (one search, as the model's search
 * makes), results kept on the domains only. Its `publishedDate`, when an engine gave one, is the result's age.
 */
export function searxngEngine(o: { baseUrl: string; timeoutMs?: number | undefined; fetch?: typeof fetch }): SearchEngine {
  const base = o.baseUrl.replace(/\/+$/, "");
  const get = o.fetch ?? fetch;
  return {
    id: "searxng",
    async search(req) {
      const sites = req.domains.map((d) => `site:${d}`).join(" OR ");
      const u = new URL(`${base}/search`);
      u.searchParams.set("q", req.domains.length > 1 ? `${req.query} (${sites})` : `${req.query} ${sites}`);
      u.searchParams.set("format", "json");
      let body: { results?: { url?: unknown; title?: unknown; publishedDate?: unknown }[] };
      try {
        const res = await get(u, { headers: { accept: "application/json" }, signal: AbortSignal.any([req.signal, AbortSignal.timeout(o.timeoutMs ?? 10_000)]) });
        if (!res.ok) throw new WebSearchFailed(`searxng ${res.status}`);
        body = (await res.json()) as typeof body;
      } catch (err) {
        if (req.signal.aborted) throw err;
        if (err instanceof WebSearchFailed) throw err;
        throw Object.assign(new WebSearchFailed(`searxng ${(err as Error)?.name === "TimeoutError" ? "timed out" : String((err as Error)?.message ?? err)}`), { cause: err });
      }
      if (!Array.isArray(body?.results)) throw new WebSearchFailed("searxng gave no results list (is its JSON format on?)");
      const out: WebResult[] = [];
      for (const r of body.results) {
        if (typeof r?.url !== "string") continue;
        let host: string;
        try {
          host = new URL(r.url).hostname;
        } catch {
          continue;
        }
        if (!req.domains.some((d) => onDomain(host, d))) continue;
        out.push({ url: r.url, title: typeof r.title === "string" ? r.title : "", age: typeof r.publishedDate === "string" ? r.publishedDate : null });
        if (out.length >= req.maxResults) break;
      }
      return out;
    },
  };
}

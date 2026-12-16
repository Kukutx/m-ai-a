/**
 * The period of the pages with figures (Usage, Overview, Insights), in the address as `?days=`, so a period can be
 * bookmarked and Back returns to the one before (as the classic console's `#/overview?days=30`); and the filters of a
 * list, so a filtered list can be shared and reloaded (`#/conversations?site=…&q=…`).
 */
export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];
export const DEFAULT_PERIOD: Period = 30;

const isPeriod = (v: unknown): v is Period => PERIODS.includes(Number(v) as Period);

/** A page's address after its path: its period, and the list filters of Conversations (site, assistant, words). */
export interface PageSearch {
  days?: Period;
  site?: string;
  assistant?: string;
  q?: string;
}

/** The search of a page's address: a known period, and filters that are words (the router reads `q=123` as a number). */
export function pageSearch(search: Record<string, unknown>): PageSearch {
  const out: PageSearch = isPeriod(search.days) ? { days: Number(search.days) as Period } : {};
  for (const k of ["site", "assistant", "q"] as const) {
    const v = search[k];
    const text = typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
    if (text && text.length <= 200) out[k] = text;
  }
  return out;
}

/** A page's search without empty filters, for the address. */
export function cleanSearch(s: PageSearch): PageSearch {
  return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== "")) as PageSearch;
}

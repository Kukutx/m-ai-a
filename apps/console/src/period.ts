/**
 * The period of the pages with figures (Usage; later Overview and Insights), in the address as `?days=`, so a
 * period can be bookmarked and Back returns to the one before (as the classic console's `#/overview?days=30`).
 */
export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];
export const DEFAULT_PERIOD: Period = 30;

const isPeriod = (v: unknown): v is Period => PERIODS.includes(Number(v) as Period);

/** The search of a page's address: only a known period is kept. */
export function pageSearch(search: Record<string, unknown>): { days?: Period } {
  return isPeriod(search.days) ? { days: Number(search.days) as Period } : {};
}

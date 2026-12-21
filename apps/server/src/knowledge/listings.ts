/**
 * How many items each list of the site holds («quanti servizi ci sono?», «how many events are there?»), counted at answer
 * time from the assistant's structured sources: an API source holds one document per item the site publishes, so its
 * documents are the list, current as of its last sync. A search hands over a few passages of a list, never its length:
 * a count the model makes from them is wrong, and so is "the site states no total". The count covers only the
 * documents the caller may read (access), as the search does; a list read only in part (more items than the source's
 * limit) is "at least" its count; an event list also says how many of its events are on now or later.
 */
import type { Sql } from "../db/pool.js";
import type { Messages } from "../i18n/languages/types.js";
import type { SourcePassage } from "../models/types.js";
import { syncNotes } from "./apiSyncState.js";
import type { SourceRow } from "../db/store.js";

/** The document id of the totals passage: not in the index (it is counted when asked), like a law article's `law:…`. */
export const LIST_TOTALS_ID = "lists:totals";

/** Characters of a list's description given with its name: enough to tell what it lists. */
const DESCRIPTION_MAX = 160;

/**
 * Words that ask how many there are, in the languages the server speaks. Loose on purpose: a question taken for one only
 * gets one more short passage. «Quanto costa», «combien coûte», «how much» ask a price, not a count, and do not match.
 */
const HOW_MANY = new RegExp(
  [
    // Italian, Portuguese, Spanish (with and without the accent)
    String.raw`\bquant[ie]\b`,
    String.raw`\bquant[oa]s\b`,
    String.raw`\bcu[aá]nt[oa]s\b`,
    String.raw`\bn[uú]mero\s+(?:d[eio]|dei|degli|delle|dos|das|del|de\s+los|de\s+las)\b`,
    // English, French, German, Romanian, Slovenian, Albanian
    String.raw`\bhow\s+many\b`,
    String.raw`\bnumber\s+of\b`,
    String.raw`\bcombien\s+(?:de|d['’])`,
    String.raw`\bnombre\s+(?:de|d['’])`,
    String.raw`\bwie\s*viele?\b`,
    String.raw`\banzahl\b`,
    String.raw`(?<![\p{L}])c[âa]t[ei](?![\p{L}])`,
    String.raw`(?<![\p{L}])c[âa]ți(?![\p{L}])`,
    String.raw`\bnum[ăa]rul\b`,
    String.raw`\bkoliko\b`,
    String.raw`(?<![\p{L}])število(?![\p{L}])`,
    String.raw`\bnumri\s+i\b`,
    String.raw`(?<![\p{L}])sa\s+(?:shum[eë]\s+)?\p{L}+\s+(?:ka|ke|kemi|keni|kan[eë]|jan[eë]|ekzistojn[eë])(?![\p{L}])`,
    // Ukrainian, Arabic, Japanese, Chinese
    String.raw`(?<![\p{L}])скільки(?![\p{L}])`,
    String.raw`(?<![\p{L}])кількість(?![\p{L}])`,
    String.raw`كم\s+(?:عدد|من)?`,
    String.raw`عدد`,
    String.raw`いくつ|何件|何個|何種類|件数`,
    String.raw`多少|几个|幾個|几项|幾項|几场|幾場|数量|數量|总数|總數`,
  ].join("|"),
  "iu",
);

/** Whether the text asks how many there are of something. */
export function asksHowMany(text: string | null | undefined): boolean {
  return !!text && HOW_MANY.test(text.normalize("NFC"));
}

/** One list of the site: what it is called and holds, and how many items it has now. */
export interface ListTotal {
  sourceId: string;
  name: string;
  description: string;
  items: number;
  /** Of its items, the events on now or later (last day today or after); null for a list without event days. */
  current: number | null;
  /** More items than the source reads (its limit): the list has at least `items`. */
  atLeast: boolean;
}

/**
 * The lists among these sources (API sources with at least one item the caller may read), by name. `today` is the
 * answer's day (YYYY-MM-DD, in its time zone), for the events on now or later.
 */
export async function listTotals(
  sql: Sql,
  p: { tenantId: string; sourceIds: string[]; access: string[] },
  today: string,
): Promise<ListTotal[]> {
  if (!p.sourceIds.length || !p.access.length) return [];
  const rows = await sql<(Pick<SourceRow, "status" | "url" | "config" | "max_pages" | "sync_state"> & { id: string; name: string; description: string | null; items: number; dated: number; current: number })[]>`
    SELECT s.id, s.name, s.description, s.status, s.url, s.config, s.max_pages, s.sync_state,
      count(d.id)::int AS items,
      count(d.id) FILTER (WHERE d.event_start IS NOT NULL)::int AS dated,
      count(d.id) FILTER (WHERE d.event_start IS NOT NULL AND coalesce(d.event_end, d.event_start) >= ${today})::int AS current
    FROM knowledge_sources s
    JOIN documents d ON d.source_id = s.id AND d.tenant_id = s.tenant_id
    WHERE s.tenant_id = ${p.tenantId} AND s.id = ANY(${p.sourceIds}) AND s.type = 'api'
      AND EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = d.id AND c.access && ${p.access})
    GROUP BY s.id
    ORDER BY lower(s.name), s.id`;
  return rows
    .filter((r) => r.items > 0)
    .map((r) => ({
      sourceId: r.id,
      name: r.name.trim(),
      description: (r.description ?? "").replace(/\s+/g, " ").trim(),
      items: r.items,
      current: r.dated > 0 ? r.current : null,
      atLeast: syncNotes(r).some((n) => n.code === "page_limit"),
    }));
}

/** A description cut at a word, with "…" when cut. */
function clipped(s: string): string {
  if (s.length <= DESCRIPTION_MAX) return s;
  const cut = s.slice(0, DESCRIPTION_MAX);
  const at = cut.lastIndexOf(" ");
  return `${(at > DESCRIPTION_MAX / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/u, "")}…`;
}

/**
 * The lists' totals as one passage, in the site's language (`words`): its index is set by the caller. Null without lists.
 * "- Servizi (Servizi comunali: a chi sono rivolti…): 129" and, for events, "…: 51, di cui 12 in corso o in programma da oggi".
 */
export function totalsPassage(totals: ListTotal[], words: Messages["listTotals"]): Omit<SourcePassage, "index"> | null {
  if (!totals.length) return null;
  const lines = totals.map((t) => {
    const count = t.atLeast ? words.atLeast.replace("{count}", String(t.items)) : String(t.items);
    const current = t.current !== null ? ` ${words.current.replace("{count}", String(t.current))}` : "";
    const about = t.description && t.description.toLowerCase() !== t.name.toLowerCase() ? ` (${clipped(t.description)})` : "";
    return `- ${t.name}${about}: ${count}${current ? `,${current}` : ""}`;
  });
  return {
    documentId: LIST_TOTALS_ID,
    title: words.title,
    url: null,
    heading: null,
    content: `${words.intro}\n${lines.join("\n")}`,
  };
}

/**
 * Adds the lists' totals to an answer's sources once, numbered after them, when `asked` asks how many there are (any of
 * the texts: the question, and the search's own words). The new passage, or null when none was added.
 */
export async function addListTotals(
  sources: SourcePassage[],
  asked: (string | null | undefined)[],
  load: () => Promise<Omit<SourcePassage, "index"> | null>,
): Promise<SourcePassage | null> {
  if (!asked.some(asksHowMany) || sources.some((s) => s.documentId === LIST_TOTALS_ID)) return null;
  const passage = await load();
  if (!passage || sources.some((s) => s.documentId === LIST_TOTALS_ID)) return null;
  const added = { ...passage, index: sources.length + 1 };
  sources.push(added);
  return added;
}

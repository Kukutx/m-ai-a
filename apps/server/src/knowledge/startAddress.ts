/**
 * The pages a website source holds against the address its crawl starts from (1.0.59): a person who corrects that address
 * may leave some outside it. The save says how many (sources.ts), and the sync removes them only once somebody confirms
 * (ingest.ts).
 */
import type { Sql } from "../db/pool.js";
import { crawlScope, inScope } from "./crawl.js";
import { pageAddress } from "./leftOut.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** A document a website holds, with the addresses its page was read at. */
export interface HeldPage {
  external_id: string;
  url: string | null;
  read_at: string[];
  left_out: string | null;
}

/** The documents a source holds, without those of the folders left out. */
export async function heldPages(sql: Tx, sourceId: string): Promise<HeldPage[]> {
  return sql<HeldPage[]>`
    SELECT d.external_id, d.url, d.left_out, coalesce(v.urls, '{}') AS read_at
    FROM documents d
    LEFT JOIN (SELECT external_id, array_agg(url) AS urls FROM page_validators WHERE source_id = ${sourceId} GROUP BY 1) v USING (external_id)
    WHERE d.source_id = ${sourceId} AND d.left_out IS DISTINCT FROM 'folder'`;
}

const addressesOf = (d: HeldPage): string[] => [d.external_id, ...d.read_at].filter((u) => URL.canParse(u));

/**
 * The documents outside a start address: read at no address in its folder, whether the site is written with `www.` or
 * `https` or without. Those left out of the answers are not among them: nobody misses them.
 */
export function outsideStart(pages: readonly HeldPage[], start: string): HeldPage[] {
  const to = new URL(start);
  const scope = crawlScope(start);
  const site = (host: string) => host.toLowerCase().replace(/^www\./, "");
  const inside = (address: string) => {
    const u = new URL(address);
    return site(u.host) === site(to.host) && u.pathname.startsWith(scope.prefix);
  };
  return pages.filter((d) => d.left_out === null && !addressesOf(d).some(inside));
}

/** What a website may lose with a read: what its pages are measured against, and those of a corrected address that somebody has to confirm. */
export interface MayLose {
  held: number;
  outside: number;
}

/**
 * What a website's pages are measured against (the shorter-list guard): the documents it held before the read (after a
 * site was made again at new addresses, the new ones are no loss), without those that may go unasked: on the same site
 * outside the start address, and, of the ones not found again, those left out of the answers and those the site itself
 * says are gone. A page the site names at another address counts where it was read. Those of another site do count, and
 * all of them when the start page led nowhere (`alone`).
 *
 * `corrected`: a person changed the start address and documents were outside the new one. All count then, and `outside`
 * says how many of them go with this read, when somebody has to confirm it: when some were not found again, not even
 * their path on another site it leads to (a site that changed its name keeps its pages).
 */
export function pagesToLose(before: readonly HeldPage[], start: string, found: ReadonlySet<string>, gone: ReadonlySet<string>, o: { alone: boolean; corrected: boolean }): MayLose {
  const scope = crawlScope(start);
  const stays = (d: HeldPage) => found.has(d.external_id) || (d.left_out === null && !(d.url && gone.has(d.url)));
  const counts = (d: HeldPage) => {
    if (o.corrected) return true;
    const at = addressesOf(d);
    if (at.some((u) => inScope(u, scope))) return true;
    return at.length > 0 && (o.alone || !(d.read_at.length ? d.read_at : at).some((u) => URL.canParse(u) && new URL(u).origin === scope.origin));
  };
  const held = before.filter((d) => counts(d) && stays(d)).length;
  if (!o.corrected) return { held, outside: 0 };
  const pathOf = (address: string) => pageAddress(address)?.replace(/^[^/?]*/, "").toLowerCase();
  const paths = new Set([...found].filter((u) => URL.canParse(u)).map(pathOf));
  const outside = outsideStart(before, start).filter((d) => stays(d) && !found.has(d.external_id));
  const lost = outside.some((d) => !addressesOf(d).some((u) => new URL(u).origin !== scope.origin && paths.has(pathOf(u))));
  return { held, outside: lost ? outside.length : 0 };
}

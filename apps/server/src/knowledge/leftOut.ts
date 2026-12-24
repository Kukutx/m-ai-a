/**
 * Pages and folders of a source left out of the answers (1.0.59), for good: a mark on a page holds through every sync,
 * also when the page goes and comes back, moves to a new address or is found by another source, and a folder is no longer read.
 *
 * The passages of a document left out carry an empty access list. Every search asks for passages whose list shares a tag
 * with the caller's (`access && …`), so none returns them, whoever asks: one rule for the search by words and by meaning,
 * lists, whole pages, the help center, MCP and suggested questions. Two ways do not go through that list and ask here:
 * the search of official websites (leftOutAddresses) and the earlier answers given back to the model (answersCitingLeftOut).
 *
 * Whatever writes access lists settles them here or skips the documents left out (updateSource). Locks are taken in one
 * order everywhere: the turn of the organization's marks (marksInTurn), the source's row (all of them by id when there
 * are several), then documents, then passages.
 */
import { type Actor, can } from "../auth/permissions.js";
import { liftStatementLimit, type Sql } from "../db/pool.js";
import { recordAudit, redactAddresses } from "../lib/audit.js";
import { sha256Hex } from "../lib/crypto.js";
import type { Logger } from "../lib/log.js";
import { dropParams, normalizeUrl } from "./crawl.js";
import { addressForms } from "./pages.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** Why a document is out: its own mark, or a folder it is in. The folder comes first: it is the one to put back. */
export type LeftOutBy = "page" | "folder";

/** Folders one source can leave out, and how long each may be. */
export const LEFT_OUT_FOLDERS_MAX = 100;
export const FOLDER_MAX_CHARS = 500;

/** Sources whose pages have folders: those read page by page from a website. */
export const hasFolders = (type: string): boolean => type === "website" || type === "sitemap";
/** Sources whose documents are pages that can be left out: verified answers and feeds are managed one by one elsewhere. */
export const hasPages = (type: string): boolean => type !== "answers" && type !== "suggestions";

const decoded = (path: string): string => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** A path as folders are compared: decoded, in lower case, without doubled slashes, always ending with one. */
const pathKey = (path: string): string => `${decoded(path).normalize("NFC").toLowerCase()}/`.replace(/\/{2,}/g, "/");

/** An address or a path without the slashes it ends with. */
export function withoutEndSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === "/") end--;
  return text.slice(0, end);
}

const pathOf = (address: string): string | null => {
  try {
    const u = new URL(address);
    return u.protocol === "http:" || u.protocol === "https:" ? u.pathname : null;
  } catch {
    return null;
  }
};

/** A host as sites are compared: without `www.`. */
export const hostKey = (host: string): string => host.toLowerCase().replace(/^www\./, "");

/** File names that stand for their folder: the page at `/fees/index.html` is the one at `/fees/`. */
const FOLDER_PAGES = ["index.html", "index.htm", "index.php", "index.asp", "index.aspx", "index.jsp", "default.html", "default.htm", "default.asp", "default.aspx"];
const FOLDER_PAGE = new RegExp(`/(?:${FOLDER_PAGES.map((n) => n.replace(".", "\\.")).join("|")})$`, "i");

/** The part of its page an address names (`#rates`), without a browser's own mark for a found text; "" for the whole page. */
const partOf = (address: string): string => decoded(new URL(address).hash).replace(/:~:.*$/s, "").replace(/^#$/, "");

/**
 * An address as pages are compared, however it is written: no scheme, `www.`, tracking, folder page or last slash; its
 * path decoded. Its letter case is kept, for whoever compares it. Another query is another page (`?id=55` on many
 * portals, `?lang=en`), and so is another part of a page (`/faq#rates`): an API may give each of its items one, while
 * the pages a crawl reads never have it. Null for what is no address of a page.
 */
export function pageAddress(address: string | null): string | null {
  const plain = address === null ? null : normalizeUrl(address);
  if (!plain) return null;
  const u = new URL(plain);
  dropParams(u, /^utm_/i);
  return `${hostKey(u.host)}${withoutEndSlashes(decoded(u.pathname).normalize("NFC").replace(FOLDER_PAGE, "/"))}${u.search}${partOf(address!)}`;
}

/** The ways an address can be stored, in lower case, to find the documents it may be; pageAddress says which it is. */
function spellings(url: string): string[] {
  const out = new Set([url.toLowerCase()]);
  const forms = addressForms(url) ?? [];
  const parts = forms.length && partOf(url) ? [new URL(url).hash.toLowerCase(), partOf(url).toLowerCase()] : [""];
  for (const form of forms) {
    const read = /^https?:\/\/(?:www\.)?([^?]*)(\?.*)?$/.exec(form.toLowerCase());
    if (!read) continue;
    const path = withoutEndSlashes(read[1]!.replace(FOLDER_PAGE, "/"));
    for (const site of ["https://", "https://www.", "http://", "http://www."])
      for (const end of ["", "/", ...FOLDER_PAGES.map((n) => `/${n}`)])
        for (const part of parts) out.add(`${site}${path}${end}${read[2] ?? ""}${part}`);
  }
  return [...out];
}

/** The folder of `folders` an address is in, as stored, or null. `/news/` holds `/news` and `/news/a`, never `/newsletter`. */
export function inFolder(folders: readonly string[]): (address: string | null) => string | null {
  if (!folders.length) return () => null;
  const keys = folders.map((f) => ({ folder: f, key: pathKey(f) }));
  return (address) => {
    const path = address === null ? null : pathOf(address);
    if (path === null) return null;
    const key = pathKey(path);
    return keys.find((f) => key.startsWith(f.key))?.folder ?? null;
  };
}

/** How many of these addresses each of the folders holds. */
export function countInFolders(folders: readonly string[], addresses: readonly string[]): number[] {
  const paths = addresses.map(pathOf).filter((p) => p !== null).map(pathKey);
  return folders.map((f) => {
    const key = pathKey(f);
    return paths.filter((p) => p.startsWith(key)).length;
  });
}

/** Why a folder typed in cannot be left out, as a code for clients to word. */
export type FolderProblem = "not_a_folder" | "is_a_page" | "other_site" | "whole_site" | "holds_start" | "too_long";

/**
 * A folder as an editor writes or pastes it (`archivio`, `/archivio/*`, `https://www.example.org/archivio/`) as it is
 * stored: its decoded path between slashes. An address with a query is one page of a portal (`/page.php?id=5`), whose
 * path all its pages share, so it is refused. `hosts`: the sites the source reads.
 */
export function parseFolder(raw: string, hosts: readonly string[]): { folder: string } | { problem: FolderProblem } {
  let text = raw.trim();
  if (!text) return { problem: "not_a_folder" };
  const own = hosts.map(hostKey);
  // Without its scheme, as browsers show it: only for the source's own sites (a first folder may have a dot in it).
  const bare = /^([^/\s?#]+)(\/.*)?$/.exec(text);
  if (bare && own.includes(hostKey(bare[1]!))) text = `https://${text}`;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    let u: URL;
    try {
      u = new URL(text);
    } catch {
      return { problem: "not_a_folder" };
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return { problem: "not_a_folder" };
    if (!own.includes(hostKey(u.host))) return { problem: "other_site" };
    if (u.search) return { problem: "is_a_page" };
    text = u.pathname;
  }
  if (/[?#]/.test(text)) return { problem: "is_a_page" };
  const folder = `/${decoded(text).normalize("NFC").replace(/\*+$/, "")}/`.replace(/\/{2,}/g, "/");
  // A `*` elsewhere is a pattern, which folders are not; a control character is no path.
  if (/[*\u0000-\u001f\u007f\\]/.test(folder) || /\/\.{1,2}\//.test(folder)) return { problem: "not_a_folder" };
  if (folder === "/") return { problem: "whole_site" };
  return folder.length > FOLDER_MAX_CHARS ? { problem: "too_long" } : { folder };
}

/** Whether a folder holds the page a website's crawl starts from: the crawl cannot do without it. */
export const holdsStart = (folder: string, source: { type: string; url: string | null }): boolean => source.type === "website" && inFolder([folder])(source.url) !== null;

/**
 * What a page says, in one value: its title, its event days and its passages without spaces (so a passage cut elsewhere
 * gives the same value). Two pages of a source with the same value are one page at two addresses.
 */
export function pageFingerprint(page: { title: string; eventStart: string | null; eventEnd: string | null }, passages: readonly { content: string }[]): string {
  const text = passages.map((p) => p.content).join("").replace(/\s+/g, "");
  return sha256Hex([page.title.trim(), page.eventStart ?? "", page.eventEnd ?? "", text].join("\n"));
}

/** A source as its marks are settled with, its row locked against other writers of its passages. */
interface HeldSource {
  id: string;
  tenant_id: string;
  type: string;
  url: string | null;
  access: string[];
  left_out_folders: string[];
}

/** Locks the sources of the organization among `ids`, always by id, and reads them. Syncs' writes (FOR SHARE) wait for it. */
async function holdSources(tx: Tx, tenantId: string, ids: readonly string[]): Promise<HeldSource[]> {
  return tx<HeldSource[]>`
    SELECT id, tenant_id, type, url, access, left_out_folders FROM knowledge_sources
    WHERE tenant_id = ${tenantId} AND id = ANY(${[...ids]}) ORDER BY id FOR NO KEY UPDATE`;
}

/**
 * Makes the documents of a source, or `only` those named, what the marks and folders say: a document left out has
 * passages nobody's search returns, any other has the source's access as it is now. Safe to run again; the caller holds
 * the source's row. Returns how many documents changed.
 */
async function settle(tx: Tx, source: HeldSource, only?: readonly string[]): Promise<number> {
  const docs = await tx<{ id: string; external_id: string; url: string | null; left_out: LeftOutBy | null; marked: boolean }[]>`
    SELECT d.id, d.external_id, d.url, d.left_out, m.external_id IS NOT NULL AS marked
    FROM documents d LEFT JOIN left_out_pages m ON m.source_id = d.source_id AND m.external_id = d.external_id
    WHERE d.source_id = ${source.id} ${only ? tx`AND d.external_id = ANY(${[...only]})` : tx``}`;
  const folderOf = inFolder(source.left_out_folders);
  const now: Record<LeftOutBy | "in", string[]> = { page: [], folder: [], in: [] };
  let changed = 0;
  for (const d of docs) {
    const by = folderOf(d.url ?? d.external_id) !== null ? "folder" : d.marked ? "page" : null;
    if (by !== d.left_out) changed++;
    if (by) now[by].push(d.id);
    else if (d.left_out) now.in.push(d.id);
  }
  await liftStatementLimit(tx);
  for (const by of ["page", "folder"] as const) {
    if (!now[by].length) continue;
    await tx`UPDATE documents SET left_out = ${by} WHERE id = ANY(${now[by]}) AND left_out IS DISTINCT FROM ${by}`;
    // Also passages an older version gave their access back.
    await tx`UPDATE chunks SET access = '{}' WHERE document_id = ANY(${now[by]}) AND access <> '{}'`;
  }
  if (now.in.length) {
    await tx`UPDATE documents SET left_out = NULL WHERE id = ANY(${now.in})`;
    await tx`UPDATE chunks SET access = ${source.access} WHERE document_id = ANY(${now.in})`;
  }
  return changed;
}

/** Settles a source as a sync starts (see settle), when anything of it is left out; nothing is locked otherwise. */
export async function settleSource(sql: Sql, tenantId: string, sourceId: string): Promise<void> {
  const [any] = await sql<{ some: boolean }[]>`
    SELECT s.left_out_folders <> '{}' OR EXISTS (SELECT 1 FROM left_out_pages m WHERE m.source_id = s.id)
      OR EXISTS (SELECT 1 FROM documents d WHERE d.source_id = s.id AND d.left_out IS NOT NULL) AS some
    FROM knowledge_sources s WHERE s.tenant_id = ${tenantId} AND s.id = ${sourceId}`;
  if (!any?.some) return;
  await sql.begin(async (tx) => {
    const [source] = await holdSources(tx, tenantId, [sourceId]);
    if (source) await settle(tx, source);
  });
}

/**
 * When the server starts: takes out again what an older version, run in between, gave its access back (it does not know
 * the marks). Costs one small query when nothing is left out. Returns how many passages were closed again.
 */
export async function repairLeftOut(sql: Sql, log?: Logger): Promise<number> {
  const sources = await sql<{ id: string; tenant_id: string }[]>`
    SELECT id, tenant_id FROM knowledge_sources s
    WHERE left_out_folders <> '{}' OR EXISTS (SELECT 1 FROM left_out_pages m WHERE m.source_id = s.id)`;
  let open = 0;
  for (const s of sources) {
    const [n] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM documents d JOIN chunks c ON c.document_id = d.id
      WHERE d.source_id = ${s.id} AND c.access <> '{}'
        AND (d.left_out IS NOT NULL OR EXISTS (SELECT 1 FROM left_out_pages m WHERE m.source_id = d.source_id AND m.external_id = d.external_id))`;
    await settleSource(sql, s.tenant_id, s.id);
    open += n?.n ?? 0;
  }
  if (open) log?.warn({ passages: open }, "passages of pages left out had their access back (an older version ran meanwhile): taken out of the answers again");
  return open;
}

/** What a sync's write of one document asks (upsertDocument): in its transaction, the source's row held (FOR SHARE). */
export async function leftOutNow(tx: Tx, source: { id: string; left_out_folders: string[] }, doc: { externalId: string; url: string | null }): Promise<LeftOutBy | null> {
  if (inFolder(source.left_out_folders)(doc.url ?? doc.externalId) !== null) return "folder";
  const marked = await tx`SELECT 1 FROM left_out_pages WHERE source_id = ${source.id} AND external_id = ${doc.externalId}`;
  return marked.length ? "page" : null;
}

/** Keeps what a page left out says now, so it is still recognised when it moves later. */
export async function refreshMark(tx: Tx, sourceId: string, externalId: string, page: { title: string; url: string | null; fingerprint: string }): Promise<void> {
  await tx`
    UPDATE left_out_pages SET title = ${page.title}, url = ${page.url}, address = ${pageAddress(page.url)}, fingerprint = ${page.fingerprint}
    WHERE source_id = ${sourceId} AND external_id = ${externalId}`;
}

/** Sources read page by page: an address of theirs is one page. An API or a person may give many documents one address. */
const readsPages = (type: string): boolean => type === "website" || type === "sitemap" || type === "url";

/**
 * Has whoever stores a document for the first time and whoever leaves a page out (`alone`) take turns within the
 * organization: the one that comes second sees what the first wrote, whatever their sources. Taken before any row.
 */
export async function marksInTurn(tx: Tx, tenantId: string, alone: boolean): Promise<void> {
  const key = `left-out:${tenantId}`;
  await (alone ? tx`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))` : tx`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`);
}

/** A document stored for the first time, as it is compared with the pages left out. */
interface NewDocument {
  externalId: string;
  title: string;
  url: string | null;
  fingerprint: string | null;
}

/** What a stored document says (pageFingerprint); null for one without a text. */
async function storedPrint(tx: Tx, doc: { id: string; title: string; event_start: string | null; event_end: string | null }): Promise<string | null> {
  const passages = await tx<{ content: string }[]>`SELECT content FROM chunks WHERE document_id = ${doc.id} ORDER BY ord`;
  return passages.length ? pageFingerprint({ title: doc.title, eventStart: doc.event_start, eventEnd: doc.event_end }, passages) : null;
}

/**
 * The page left out of this source that a document read from it for the first time is, now at another address: at that
 * address written otherwise (pageAddress; in another letter case under the same title), saying the same under the same
 * title, or where the address `visited` of the page left out leads, the title being the same. A copy that was already
 * there when the page was left out is no new document, and stays in use; so does the page a removed one is sent to (the
 * home page: another title).
 */
async function movedPage(tx: Tx, sourceId: string, doc: NewDocument, visited: string): Promise<(MarkReach & { external_id: string; created_by: string | null }) | null> {
  const address = pageAddress(doc.url);
  const title = doc.title.trim();
  const [from] = await tx<(MarkReach & { external_id: string; created_by: string | null })[]>`
    SELECT external_id, created_by, reach_sites, reach_open FROM left_out_pages
    WHERE source_id = ${sourceId} AND external_id <> ${doc.externalId}
      AND (fingerprint = ${doc.fingerprint}
        OR (md5(lower(address)) = md5(lower(${address}::text)) AND (address = ${address}::text OR btrim(title) = ${title}))
        OR (btrim(title) = ${title} AND external_id IN (
          SELECT ${visited}::text UNION ALL SELECT v.external_id FROM page_validators v WHERE v.source_id = ${sourceId} AND v.url = ${visited})))
    ORDER BY (lower(address) = lower(${address}::text)) DESC NULLS LAST, created_at, external_id LIMIT 1`;
  return from ?? null;
}

/** Whether other documents or marks of a source have this address too: it is then no page's of its own (an API may give all its items one). */
async function sharedAddress(tx: Tx, sourceId: string, page: { external_id: string; url: string | null }): Promise<boolean> {
  const address = pageAddress(page.url);
  const rows = await tx<{ url: string | null }[]>`
    SELECT url FROM documents WHERE source_id = ${sourceId} AND external_id <> ${page.external_id} AND lower(url) = ANY(${spellings(page.url!)})
    UNION ALL SELECT url FROM left_out_pages WHERE source_id = ${sourceId} AND external_id <> ${page.external_id} AND address = ${address}`;
  return rows.some((r) => pageAddress(r.url) === address);
}

/**
 * How far the mark of another source that leaves out the page at this address reaches, when it reaches this source: as
 * far as the person who made it could, and no further. Null: none does. Only where the address is one document's, there and here.
 */
async function outElsewhere(tx: Tx, source: { id: string; tenant_id: string; type: string }, doc: NewDocument): Promise<MarkReach | null> {
  const address = pageAddress(doc.url);
  if (address === null || !hasPages(source.type)) return null;
  const marks = await tx<(MarkReach & { source_id: string; external_id: string; url: string | null; type: string })[]>`
    SELECT m.source_id, m.external_id, m.url, m.reach_sites, m.reach_open, s.type FROM left_out_pages m JOIN knowledge_sources s ON s.id = m.source_id
    WHERE m.tenant_id = ${source.tenant_id} AND m.source_id <> ${source.id}
      AND md5(lower(m.address)) = md5(lower(${address}::text)) AND (m.address = ${address}::text OR btrim(m.title) = ${doc.title.trim()})
    ORDER BY m.reach_sites IS NOT NULL OR m.reach_open, m.created_at, m.source_id, m.external_id`;
  if (!marks.length || (!readsPages(source.type) && (await sharedAddress(tx, source.id, { external_id: doc.externalId, url: doc.url })))) return null;
  for (const m of marks) {
    const may = (await rightsWithin(tx, source.tenant_id, [source.id], { sites: m.reach_sites, openOnly: m.reach_open })).get(source.id);
    if (may?.edit && may.theirs && (readsPages(m.type) || !(await sharedAddress(tx, m.source_id, m)))) return m;
  }
  return null;
}

/**
 * A document stored for the first time that is a page left out: of this source, now at another address (`visited`: the
 * address a crawl asked for), or of another source of the organization (`shared`: the list it comes from gives its address
 * to other documents too, so it names none). It gets a mark of its own, which reaches as far as the one it follows, with
 * an entry in the audit log; nothing tells of the other source, for not everybody may open it. The caller has taken its
 * turn (marksInTurn).
 */
export async function followMark(tx: Tx, source: { id: string; tenant_id: string; type: string }, doc: NewDocument, how: { visited?: string | undefined; shared?: boolean | undefined }): Promise<boolean> {
  const from = how.visited === undefined ? null : await movedPage(tx, source.id, doc, how.visited);
  const reach = from ?? (how.shared ? null : await outElsewhere(tx, source, doc));
  if (!reach) return false;
  const added = await tx`
    INSERT INTO left_out_pages (source_id, external_id, tenant_id, title, url, address, fingerprint, moved_from, by_address, reach_sites, reach_open, created_by)
    VALUES (${source.id}, ${doc.externalId}, ${source.tenant_id}, ${doc.title}, ${doc.url}, ${pageAddress(doc.url)}, ${doc.fingerprint}, ${from?.external_id ?? null}, ${!from}, ${reach.reach_sites}, ${reach.reach_open}, ${from?.created_by ?? null})
    ON CONFLICT (source_id, external_id) DO NOTHING RETURNING external_id`;
  if (added.length) {
    await recordAudit(tx, {
      tenant_id: source.tenant_id,
      actor_type: "system",
      actor_id: null,
      actor_name: null,
      action: from ? "sources.leave-out-moved" : "sources.leave-out-by-address",
      method: "POST",
      route: "/v1/admin/sources/{id}/left-out",
      target_type: "sources",
      target_id: source.id,
      status: 200,
      ip: null,
      user_agent: null,
      request_id: null,
      trace_id: null,
      changes: { title: doc.title.slice(0, 200), page: shown(doc.externalId), ...(from ? { movedFrom: shown(from.external_id) } : {}) },
    });
  }
  return true;
}

/**
 * Once an assistant answers from more sources than it `had`, or on another site: the documents already stored there are out
 * too where the mark of somebody limited to some sites reaches now. A source is mostly read first and given to an
 * assistant later, and until then it is no site's. Marks without that limit were followed as each document was stored.
 */
export async function followSites(sql: Sql, tenantId: string, assistantId: string, had: readonly string[] = []): Promise<void> {
  const gained = await sql<{ id: string }[]>`
    SELECT s.id FROM knowledge_sources s JOIN assistants a ON a.tenant_id = s.tenant_id AND s.id = ANY(a.source_ids)
    WHERE a.tenant_id = ${tenantId} AND a.id = ${assistantId} AND NOT (s.id = ANY(${[...had]}))
      AND EXISTS (SELECT 1 FROM left_out_pages m WHERE m.tenant_id = a.tenant_id AND m.reach_sites IS NOT NULL)`;
  if (!gained.length) return;
  await sql.begin(async (tx) => {
    await marksInTurn(tx, tenantId, true);
    const marks = await tx<{ address: string }[]>`
      SELECT DISTINCT lower(address) AS address FROM left_out_pages WHERE tenant_id = ${tenantId} AND reach_sites IS NOT NULL AND address IS NOT NULL`;
    const out = new Set(marks.map((m) => m.address));
    for (const source of await holdSources(tx, tenantId, gained.map((s) => s.id))) {
      const docs = await tx<{ id: string; external_id: string; title: string; url: string; event_start: string | null; event_end: string | null }[]>`
        SELECT id, external_id, title, url, event_start::text AS event_start, event_end::text AS event_end FROM documents d
        WHERE source_id = ${source.id} AND url IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM left_out_pages m WHERE m.source_id = d.source_id AND m.external_id = d.external_id)`;
      const followed: string[] = [];
      for (const d of docs) {
        if (!out.has(pageAddress(d.url)?.toLowerCase() ?? "")) continue;
        if (await followMark(tx, source, { externalId: d.external_id, title: d.title, url: d.url, fingerprint: await storedPrint(tx, d) }, {})) followed.push(d.external_id);
      }
      if (followed.length) await settle(tx, source, followed);
    }
  });
}

/** A page as the audit log names it: its address without what may hold a secret. */
export const shown = (externalId: string): string => redactAddresses(externalId.slice(0, 500));

/** Another source of the organization that left the same page out, or took it back, with the one asked for. */
export interface AlsoIn {
  id: string;
  name: string;
}

export interface PageLeftOut {
  externalId: string;
  title: string;
  /** Why the page is still out of the answers: always after leaving it out; after putting it back only for a folder. */
  leftOut: LeftOutBy | null;
  /** The folder it is in, when that one is left out too. */
  folder: string | null;
  /** The other sources where the same address changed with it: only sources the caller may edit. */
  alsoIn: AlsoIn[];
  /** Something changed: false when it already was so. */
  changed: boolean;
}

/** Who asks, as far as sources go: support, whether they may change sources, and the sites a person is limited to (their widgets). */
export type SourceCaller = Pick<Actor, "type" | "widgetScope" | "permissions">;

/** How far somebody may work with sources: on these sites (null: every one), and only with what every visitor may read. */
interface Reach {
  sites: string[] | null;
  openOnly: boolean;
}

/** How far whoever left a page out could, kept with the mark. */
interface MarkReach {
  reach_sites: string[] | null;
  reach_open: boolean;
}

const reachOf = (who: SourceCaller): Reach => ({ sites: who.widgetScope ?? null, openOnly: who.type === "support" || !can(who, "knowledge:write") });
const everywhere = (r: Reach): boolean => r.sites === null && !r.openOnly;

/** What a caller may do with one source. */
export interface SourceRights {
  /** Read its pages. For a person limited to some sites: an assistant of one of them answers from it, or no assistant does and it is public. */
  read: boolean;
  /** Change what it answers with. For a person limited to some sites: only assistants of them use it, or none does. */
  edit: boolean;
  /** It is among those a change made elsewhere may reach. For a person limited to some sites: an assistant of them uses it. */
  theirs: boolean;
}

/**
 * The rights of a caller on these sources of the organization: every one for who changes knowledge on every site. Support
 * works on the sources every visitor may read, never on one kept for some (as its search test is closed to it), and who
 * may only look reads the pages of those too: whole texts are for who works on the source. For a person
 * limited to some sites, an assistant is of their sites when they work on every site it is on: one that is on another
 * site too, or on none (reached by MCP or the API), answers people outside them. Whatever touches or names a source
 * beside the one asked for asks here too.
 */
export const sourceRights = (sql: Tx, tenantId: string, ids: readonly string[], who: SourceCaller): Promise<Map<string, SourceRights>> => rightsWithin(sql, tenantId, ids, reachOf(who));

/** The rights of whoever works this far (see sourceRights). */
async function rightsWithin(sql: Tx, tenantId: string, ids: readonly string[], within: Reach): Promise<Map<string, SourceRights>> {
  if (everywhere(within)) return new Map(ids.map((id) => [id, { read: true, edit: true, theirs: true }]));
  const scope = within.sites ?? [];
  const rows = await sql<{ id: string; open: boolean; mine: number; other: number }[]>`
    SELECT s.id, 'public' = ANY(s.access) AS open,
      count(a.id) FILTER (WHERE a.on_mine)::int AS mine, count(a.id) FILTER (WHERE NOT a.on_mine OR a.on_other)::int AS other
    FROM knowledge_sources s LEFT JOIN LATERAL (
      SELECT x.id,
        EXISTS (SELECT 1 FROM widgets w WHERE w.assistant_id = x.id AND w.id = ANY(${[...scope]})) AS on_mine,
        EXISTS (SELECT 1 FROM widgets w WHERE w.assistant_id = x.id AND NOT (w.id = ANY(${[...scope]}))) AS on_other
      FROM assistants x WHERE x.tenant_id = s.tenant_id AND s.id = ANY(x.source_ids)) a ON true
    WHERE s.tenant_id = ${tenantId} AND s.id = ANY(${[...ids]})
    GROUP BY s.id, s.access`;
  return new Map(
    rows.map((r) => {
      const shown = r.open || !within.openOnly;
      if (!within.sites) return [r.id, { read: shown, edit: shown, theirs: shown }];
      return [r.id, { read: shown && (r.mine > 0 || (r.other === 0 && r.open)), edit: shown && r.other === 0, theirs: shown && r.mine > 0 }];
    }),
  );
}

/** One page of a source: by its document, or by its external id. */
export type PageRef = { documentId: string } | { externalId: string };

/** The document or the mark `ref` names: its external id, title and address. */
async function pageOf(tx: Tx, tenantId: string, sourceId: string, ref: PageRef, marks: boolean): Promise<{ external_id: string; title: string; url: string | null } | null> {
  const [doc] = await tx<{ external_id: string; title: string; url: string | null }[]>`
    SELECT external_id, title, url FROM documents
    WHERE tenant_id = ${tenantId} AND source_id = ${sourceId} AND ${"documentId" in ref ? tx`id = ${ref.documentId}` : tx`external_id = ${ref.externalId}`}`;
  if (doc || !marks || !("externalId" in ref)) return doc ?? null;
  const [mark] = await tx<{ external_id: string; title: string; url: string | null }[]>`
    SELECT external_id, title, url FROM left_out_pages WHERE tenant_id = ${tenantId} AND source_id = ${sourceId} AND external_id = ${ref.externalId}`;
  return mark ?? null;
}

/**
 * The same page in the organization's other sources, among those the caller may edit (`who`): the documents and marks at
 * the same address, however it is written (pageAddress; in another letter case under the same title), where that address
 * is one document's (an API may give all its items the address of one page).
 */
async function sameAddress(tx: Tx, tenantId: string, sourceId: string, page: { title: string; url: string | null }, who: SourceCaller): Promise<{ source_id: string; external_id: string }[]> {
  const address = pageAddress(page.url);
  if (address === null) return [];
  const rows = await tx<{ source_id: string; external_id: string; title: string; url: string | null; type: string }[]>`
    SELECT x.*, s.type FROM (
      SELECT source_id, external_id, title, url FROM documents WHERE tenant_id = ${tenantId} AND lower(url) = ANY(${spellings(page.url!)})
      UNION ALL SELECT source_id, external_id, title, url FROM left_out_pages WHERE tenant_id = ${tenantId} AND md5(lower(address)) = md5(lower(${address}::text))) x
    JOIN knowledge_sources s ON s.id = x.source_id
    WHERE s.type NOT IN ('answers', 'suggestions') ORDER BY 1, 2`;
  const found = new Map<string, { type: string; ids: Set<string> }>();
  for (const r of rows) {
    const other = pageAddress(r.url);
    if (other !== address && (other?.toLowerCase() !== address.toLowerCase() || r.title.trim() !== page.title.trim())) continue;
    const at = found.get(r.source_id) ?? { type: r.type, ids: new Set() };
    found.set(r.source_id, { type: r.type, ids: at.ids.add(r.external_id) });
  }
  const names = (at: { type: string; ids: Set<string> } | undefined) => !!at && (readsPages(at.type) || at.ids.size === 1);
  // Its own source gives the address to other documents too: it is not this page's.
  if (found.has(sourceId) && !names(found.get(sourceId))) return [];
  const others = [...found.keys()].filter((id) => id !== sourceId && names(found.get(id)));
  if (!others.length) return [];
  const rights = await sourceRights(tx, tenantId, others, who);
  return others.filter((id) => rights.get(id)?.edit && rights.get(id)!.theirs).flatMap((id) => [...found.get(id)!.ids].map((external_id) => ({ source_id: id, external_id })));
}

interface PageChange {
  tenantId: string;
  sourceId: string;
  page: PageRef;
  /** The same address changes only in the sources this caller may change, and no other is named. */
  who: SourceCaller;
}

/** The sources a page changes in, held, each with the page's ids there; the one asked for is among them unless it is gone. */
async function holdPage(tx: Tx, c: PageChange, marks: boolean): Promise<{ page: { external_id: string; title: string; url: string | null }; at: { source: HeldSource; externalId: string }[] } | null> {
  await marksInTurn(tx, c.tenantId, true);
  const page = await pageOf(tx, c.tenantId, c.sourceId, c.page, marks);
  if (!page) return null;
  const all = [{ source_id: c.sourceId, external_id: page.external_id }, ...(await sameAddress(tx, c.tenantId, c.sourceId, page, c.who))];
  const held = await holdSources(tx, c.tenantId, [...new Set(all.map((x) => x.source_id))]);
  const at = held.flatMap((source) => all.filter((x) => x.source_id === source.id).map((x) => ({ source, externalId: x.external_id })));
  return at.some((x) => x.source.id === c.sourceId) ? { page, at } : null;
}

const named = async (tx: Tx, ids: string[]): Promise<AlsoIn[]> => (ids.length ? tx<AlsoIn[]>`SELECT id, name FROM knowledge_sources WHERE id = ANY(${ids}) ORDER BY name, id` : []);

/** Leaves a page out of the answers, here and in the caller's other sources with the same address. Null: no such page. */
export async function leaveOutPage(sql: Sql, c: PageChange & { by: string | null }): Promise<PageLeftOut | null> {
  return sql.begin(async (tx) => {
    const held = await holdPage(tx, c, false);
    if (!held) return null;
    const reach = reachOf(c.who);
    const changed: string[] = [];
    let folder: string | null = null;
    for (const { source, externalId } of held.at) {
      // Read again under the lock: a sync may have changed or removed it meanwhile.
      const [doc] = await tx<{ id: string; title: string; url: string | null; event_start: string | null; event_end: string | null }[]>`
        SELECT id, title, url, event_start::text AS event_start, event_end::text AS event_end FROM documents WHERE source_id = ${source.id} AND external_id = ${externalId}`;
      const print = doc ? await storedPrint(tx, doc) : null;
      const added = await tx`
        INSERT INTO left_out_pages (source_id, external_id, tenant_id, title, url, address, fingerprint, reach_sites, reach_open, created_by)
        VALUES (${source.id}, ${externalId}, ${c.tenantId}, ${doc?.title ?? held.page.title}, ${doc?.url ?? held.page.url}, ${pageAddress(doc?.url ?? held.page.url)}, ${print}, ${reach.sites}, ${reach.openOnly}, ${c.by})
        ON CONFLICT (source_id, external_id) DO NOTHING RETURNING external_id`;
      await settle(tx, source, [externalId]);
      if (added.length) changed.push(source.id);
      // Left out before by somebody who reaches less far.
      else if (everywhere(reach)) await tx`UPDATE left_out_pages SET reach_sites = NULL, reach_open = false WHERE source_id = ${source.id} AND external_id = ${externalId}`;
      if (source.id === c.sourceId) folder = inFolder(source.left_out_folders)(held.page.url ?? held.page.external_id);
    }
    const others = held.at.map((x) => x.source.id).filter((id) => id !== c.sourceId);
    return {
      externalId: held.page.external_id,
      title: held.page.title,
      leftOut: folder === null ? ("page" as const) : ("folder" as const),
      folder,
      alsoIn: await named(tx, others),
      changed: changed.length > 0,
    };
  }) as Promise<PageLeftOut | null>;
}

/**
 * Uses a page again, with the access its source has now, here and in the caller's other sources with the same address.
 * A page in a folder left out stays out with its folder. Null: neither a page nor a mark of that name.
 */
export async function putBackPage(sql: Sql, c: PageChange): Promise<PageLeftOut | null> {
  return sql.begin(async (tx) => {
    const held = await holdPage(tx, c, true);
    if (!held) return null;
    const changed: string[] = [];
    let folder: string | null = null;
    for (const { source, externalId } of held.at) {
      // With the marks it moved from whose page is gone: left there, they would take the page out again when it is stored anew.
      const gone = await tx<{ external_id: string }[]>`
        WITH RECURSIVE trail AS (
          SELECT external_id, moved_from FROM left_out_pages WHERE source_id = ${source.id} AND external_id = ${externalId}
          UNION SELECT m.external_id, m.moved_from FROM left_out_pages m JOIN trail t ON m.external_id = t.moved_from WHERE m.source_id = ${source.id})
        DELETE FROM left_out_pages m USING trail t
        WHERE m.source_id = ${source.id} AND m.external_id = t.external_id
          AND (m.external_id = ${externalId} OR NOT EXISTS (SELECT 1 FROM documents d WHERE d.source_id = m.source_id AND d.external_id = m.external_id))
        RETURNING m.external_id`;
      await settle(tx, source, [externalId]);
      if (gone.length) changed.push(source.id);
      if (source.id === c.sourceId) folder = inFolder(source.left_out_folders)(held.page.url ?? held.page.external_id);
    }
    return {
      externalId: held.page.external_id,
      title: held.page.title,
      leftOut: folder === null ? null : ("folder" as const),
      folder,
      alsoIn: await named(tx, changed.filter((id) => id !== c.sourceId)),
      changed: changed.length > 0,
    };
  }) as Promise<PageLeftOut | null>;
}

export interface FolderLeftOut {
  folder: string;
  /** Pages the source holds in the folder. */
  pages: number;
  /** Of those, the ones also left out one by one: they stay out when the folder is put back. */
  oneByOne: number;
  changed: boolean;
}

/** Why a folder was not left out: how it is written, or what the source would be without it. */
export type FolderRefusal = { problem: FolderProblem | "too_many" | "nothing_left" };

/** The sites a source reads: its own address, those of the pages it holds, and those it held when a folder was left out (its pages are gone since). */
async function sitesOf(tx: Tx, source: { id: string; url: string | null }): Promise<string[]> {
  const rows = await tx<{ host: string | null }[]>`
    SELECT DISTINCT substring(url FROM '^https?://([^/?#]+)') AS host FROM documents WHERE source_id = ${source.id} AND url IS NOT NULL
    UNION SELECT unnest(left_out_hosts) FROM knowledge_sources WHERE id = ${source.id} LIMIT 100`;
  const own = source.url ? [new URL(source.url).host] : [];
  return [...new Set([...own, ...rows.map((r) => r.host).filter((host) => host !== null)])];
}

/** The pages of a source in one folder, and how many are out by their own mark. */
async function countIn(tx: Tx, sourceId: string, folder: string): Promise<{ pages: number; oneByOne: number }> {
  const inIt = inFolder([folder]);
  const docs = await tx<{ url: string | null; external_id: string }[]>`SELECT url, external_id FROM documents WHERE source_id = ${sourceId}`;
  const marks = await tx<{ url: string | null; external_id: string }[]>`SELECT url, external_id FROM left_out_pages WHERE source_id = ${sourceId}`;
  const count = (rows: { url: string | null; external_id: string }[]) => rows.filter((r) => inIt(r.url ?? r.external_id) !== null).length;
  return { pages: count(docs), oneByOne: count(marks) };
}

/** Leaves a folder out: its pages are out of the answers at once, and syncs no longer read it. Null: no such source. */
export async function leaveOutFolder(sql: Sql, tenantId: string, sourceId: string, raw: string): Promise<FolderLeftOut | FolderRefusal | null> {
  return sql.begin(async (tx) => {
    const [source] = await holdSources(tx, tenantId, [sourceId]);
    if (!source) return null;
    const sites = await sitesOf(tx, source);
    const read = parseFolder(raw, sites);
    if ("problem" in read) return read;
    if (holdsStart(read.folder, source)) return { problem: "holds_start" as const };
    const stored = source.left_out_folders.find((f) => pathKey(f) === pathKey(read.folder));
    if (stored === undefined) {
      if (source.left_out_folders.length >= LEFT_OUT_FOLDERS_MAX) return { problem: "too_many" as const };
      const folders = [...source.left_out_folders, read.folder];
      const out = inFolder(folders);
      const docs = await tx<{ url: string | null; external_id: string }[]>`SELECT url, external_id FROM documents WHERE source_id = ${sourceId}`;
      if (docs.length && docs.every((d) => out(d.url ?? d.external_id) !== null)) return { problem: "nothing_left" as const };
      await tx`UPDATE knowledge_sources SET left_out_folders = ${folders}, left_out_hosts = ${sites} WHERE id = ${sourceId}`;
      source.left_out_folders = folders;
    }
    await settle(tx, source);
    const folder = stored ?? read.folder;
    return { folder, ...(await countIn(tx, sourceId, folder)), changed: stored === undefined };
  }) as Promise<FolderLeftOut | FolderRefusal | null>;
}

/**
 * Reads a folder again: the pages the source still holds are used at once, the others with the next sync (the caller
 * queues it). Pages left out one by one stay out, and so does what another folder left out holds. Null: no such source.
 */
export async function putBackFolder(sql: Sql, tenantId: string, sourceId: string, raw: string): Promise<FolderLeftOut | null> {
  return sql.begin(async (tx) => {
    const [source] = await holdSources(tx, tenantId, [sourceId]);
    if (!source) return null;
    const stored = source.left_out_folders.find((f) => pathKey(f) === pathKey(raw));
    const folder = stored ?? raw;
    if (stored !== undefined) {
      source.left_out_folders = source.left_out_folders.filter((f) => f !== stored);
      await tx`UPDATE knowledge_sources SET left_out_folders = ${source.left_out_folders} WHERE id = ${sourceId}`;
    }
    await settle(tx, source);
    return { folder, ...(await countIn(tx, sourceId, folder)), changed: stored !== undefined };
  }) as Promise<FolderLeftOut | null>;
}

// ------------------------------------------------------------------ syncs

/** Holds the source's row at the start of a sync's last write (its documents go before the row otherwise), and says what is left out now. */
export async function holdForSync(tx: Tx, tenantId: string, sourceId: string): Promise<string[]> {
  const [source] = await holdSources(tx, tenantId, [sourceId]);
  return source?.left_out_folders ?? [];
}

/** Removes the documents of the folders left out, with their page records: they were left out on purpose, not lost. */
export async function dropFolderDocuments(tx: Tx, sourceId: string): Promise<number> {
  await tx`DELETE FROM page_validators WHERE source_id = ${sourceId} AND external_id IN (SELECT external_id FROM documents WHERE source_id = ${sourceId} AND left_out = 'folder')`;
  return (await tx`DELETE FROM documents WHERE source_id = ${sourceId} AND left_out = 'folder'`).count;
}

/** The documents in folders this sync skipped that are not left out any more (put back meanwhile): not read, not gone. */
export async function putBackMeanwhile(tx: Tx, sourceId: string, skipped: readonly string[], now: readonly string[]): Promise<string[]> {
  if (skipped.every((f) => now.includes(f))) return [];
  const was = inFolder(skipped);
  const is = inFolder(now);
  const docs = await tx<{ external_id: string; url: string | null }[]>`SELECT external_id, url FROM documents WHERE source_id = ${sourceId}`;
  return docs.filter((d) => was(d.url ?? d.external_id) !== null && is(d.url ?? d.external_id) === null).map((d) => d.external_id);
}

// ------------------------------------------------------------------ the ways to an answer without an access list

/**
 * Whether an address is a page, or in a folder, that one of these sources leaves out; null when they leave nothing out.
 * For addresses that come without a document: pages found on official websites, and pages cited whose document is gone.
 */
export async function leftOutAddresses(sql: Tx, tenantId: string, sourceIds: readonly string[]): Promise<((address: string) => boolean) | null> {
  if (!sourceIds.length) return null;
  const pages = await sql<{ external_id: string; url: string | null }[]>`SELECT external_id, url FROM left_out_pages WHERE tenant_id = ${tenantId} AND source_id = ANY(${[...sourceIds]})`;
  const sources = await sql<{ id: string; url: string | null; left_out_folders: string[] }[]>`
    SELECT id, url, left_out_folders FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ANY(${[...sourceIds]}) AND left_out_folders <> '{}'`;
  if (!pages.length && !sources.length) return null;
  // No title to tell two pages by here: an address in another letter case is the same page.
  const keyOf = (address: string | null) => pageAddress(address)?.toLowerCase() ?? null;
  const out = new Set(pages.flatMap((p) => [p.external_id, p.url].map(keyOf).filter((k) => k !== null)));
  const folders: { hosts: Set<string>; in: (address: string) => string | null }[] = [];
  for (const s of sources) folders.push({ hosts: new Set((await sitesOf(sql, s)).map(hostKey)), in: inFolder(s.left_out_folders) });
  return (address) => {
    const key = keyOf(address);
    if (key === null) return false;
    // A part of a page left out whole is out with it.
    return out.has(key) || out.has(keyOf(address.split("#")[0]!)!) || folders.some((f) => f.hosts.has(key.split(/[/?#]/)[0]!) && f.in(address) !== null);
  };
}

/**
 * Which of these answers cite a page that is out of the answers now: by the document cited, or by its address among what
 * the assistant's sources leave out once that document is gone. Their words are not given back to the model.
 */
export async function answersCitingLeftOut(sql: Tx, tenantId: string, sourceIds: readonly string[], messageIds: readonly string[]): Promise<Set<string>> {
  if (!messageIds.length || !sourceIds.length) return new Set();
  // Most organizations leave nothing out: then nothing else is read.
  const [any] = await sql<{ some: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM left_out_pages WHERE tenant_id = ${tenantId})
      OR EXISTS (SELECT 1 FROM knowledge_sources WHERE tenant_id = ${tenantId} AND left_out_folders <> '{}') AS some`;
  if (!any?.some) return new Set();
  const cited = await sql<{ id: string; url: string | null; held: boolean; left_out: LeftOutBy | null }[]>`
    SELECT m.id, c->>'url' AS url, d.id IS NOT NULL AS held, d.left_out
    FROM messages m CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.citations) = 'array' THEN m.citations ELSE '[]'::jsonb END) c
      LEFT JOIN documents d ON d.id = c->>'documentId' AND d.tenant_id = m.tenant_id
    WHERE m.tenant_id = ${tenantId} AND m.id = ANY(${[...messageIds]}) AND m.role = 'assistant'`;
  const out = new Set(cited.filter((c) => c.left_out !== null).map((c) => c.id));
  const gone = cited.filter((c) => !c.held && c.url && !out.has(c.id));
  if (gone.length) {
    const isOut = await leftOutAddresses(sql, tenantId, sourceIds);
    if (isOut) for (const c of gone) if (isOut(c.url!)) out.add(c.id);
  }
  return out;
}

/** What the model reads in the place of an earlier answer that cites a page left out since (the visitor's chat keeps it). */
export const LEFT_OUT_ANSWER = "[An earlier answer is not repeated here: it used a page that is no longer among the sources. Answer only from the sources given now, and do not mention this note.]";

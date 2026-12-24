/**
 * The rules of creating and changing a knowledge source, in one place: the admin routes call them, and so will the
 * import of a configuration. They write with the handle they are given: in a transaction, inside it. What follows a
 * save (queueing the first read, embedding the description, checking suggested questions again) stays with the
 * caller, who does it at the right moment: after commit, or inside its own transaction. Only the new read that changed
 * settings ask for is queued here, with them: a read that ends meanwhile sees both or neither.
 */
import { SuggestionFeedConfig, type KnowledgeSourceInput, type KnowledgeSourcePatch } from "@m-ai-a/protocol";
import { can, type Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import {
  createSource,
  feedSettingsOf,
  getSource,
  inTransaction,
  isPushedSource,
  originOf,
  queueReread,
  readSettings,
  readsWithHeaders,
  updateSource,
  type SourceRow,
  type StoredFeedSettings,
} from "../db/store.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { FEED_KEEP_DAYS, FEED_MAX_SYNC_HOURS, FEED_SYNC_HOURS } from "../suggestions/feed.js";
import { openHeaders, sealHeaders, storedSettings } from "./connectors/jsonApi.js";
import { hasFolders, holdsStart, parseFolder } from "./leftOut.js";
import { heldPages, outsideStart } from "./startAddress.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/**
 * api and suggestions sources store credentials (request headers) and make the server call an API with them, like
 * actions, MCP servers and webhooks: creating and changing them needs config:write.
 */
function assertHeadersWrite(actor: Actor): void {
  if (!can(actor, "config:write")) throw forbidden(`your role (${actor.role}) does not allow this (api and suggestions sources need config:write)`);
}

/** A feed read less often would lose its items between two good reads; read only by hand (null) it is allowed. */
function assertFeedInterval(hours: number | null | undefined): void {
  if (hours != null && hours > FEED_MAX_SYNC_HOURS) {
    throw badRequest(`a suggestions source is read at least every ${FEED_MAX_SYNC_HOURS} hours (its items show for ${FEED_KEEP_DAYS} days after a read), or only by hand (null)`, {
      reason: "feed_interval_too_long",
      maxHours: FEED_MAX_SYNC_HOURS,
    });
  }
}

/** A feed's settings as stored and returned: header values left out, their names kept. */
function storedFeed(feed: SuggestionFeedConfig, headerNames: string[]): StoredFeedSettings {
  return { itemsPath: feed.itemsPath, fields: feed.fields, ...(feed.language ? { language: feed.language } : {}), pagination: feed.pagination, headerNames };
}

/** Who saves, and the key that seals request headers. */
export interface SourceWriter {
  tenantId: string;
  actor: Actor;
  secretsKey: Buffer;
}

/** The folders a new source leaves out from its first sync, as stored; one that cannot be is refused. */
function foldersToLeaveOut(body: KnowledgeSourceInput): string[] {
  if (!body.leftOutFolders?.length) return [];
  if (!hasFolders(body.type) || !body.url) throw badRequest("only website and sitemap sources have folders to leave out", { reason: "no_folders" });
  const hosts = [new URL(body.url).host];
  const folders = body.leftOutFolders.map((raw) => {
    const read = parseFolder(raw, hosts);
    const reason = "problem" in read ? read.problem : holdsStart(read.folder, body) ? "holds_start" : null;
    if (reason || "problem" in read) throw badRequest(`this folder cannot be left out: ${raw.slice(0, 200)}`, { reason, folder: raw.slice(0, 200) });
    return read.folder;
  });
  return [...new Set(folders)];
}

/** Creates a source from the admin API's input, with its rules. */
export async function createSourceChecked(sql: Tx, w: SourceWriter, body: KnowledgeSourceInput): Promise<SourceRow> {
  if (readsWithHeaders(body.type)) assertHeadersWrite(w.actor);
  const { config, feed: feedInput, leftOutFolders: _raw, ...input } = body;
  const leftOutFolders = foldersToLeaveOut(body);
  const feed = body.type === "suggestions" ? (feedInput ?? SuggestionFeedConfig.parse({})) : null;
  if (feed) assertFeedInterval(input.syncIntervalHours);
  const api = body.type === "api" && config ? { config: storedSettings(config, Object.keys(config.headers ?? {})), secretHeadersEnc: sealHeaders(w.secretsKey, config.headers ?? {}) } : {};
  const fed = feed ? { config: storedFeed(feed, Object.keys(feed.headers ?? {})), secretHeadersEnc: sealHeaders(w.secretsKey, feed.headers ?? {}), syncIntervalHours: input.syncIntervalHours === undefined ? FEED_SYNC_HOURS : input.syncIntervalHours } : {};
  return createSource(sql, w.tenantId, { ...input, ...api, ...fed, leftOutFolders });
}

/** Whether these are the headers a source has: sealed again they would look like others. Unreadable ones are not. */
function sameHeaders(w: SourceWriter, before: SourceRow, headers: Record<string, string>): boolean {
  const text = (h: Record<string, string>) => JSON.stringify(Object.entries(h).sort(([a], [b]) => (a < b ? -1 : 1)));
  try {
    return text(openHeaders(w.secretsKey, before.secret_headers_enc, { kind: "source", id: before.id, tenantId: w.tenantId })) === text(headers);
  } catch {
    return false;
  }
}

/**
 * Changes a source with the admin API's patch, with its rules, and has it read again when what a sync reads it with
 * changed (`reread`: at once, or after the read running now). `outside`: how many documents of a website are outside its
 * new address; a sync removes them only once somebody confirms. Null when there is no such source; `before` is as it was.
 */
export async function updateSourceChecked(
  sql: Tx,
  w: SourceWriter,
  id: string,
  body: KnowledgeSourcePatch,
): Promise<{ before: SourceRow; source: SourceRow; reread: "queued" | "after_current" | null; outside: number } | null> {
  return inTransaction(sql, async (tx) => {
    // Held from here: what changed is told against the row as this save finds it, and no read ends in between.
    await tx`SELECT 1 FROM knowledge_sources WHERE tenant_id = ${w.tenantId} AND id = ${id} FOR UPDATE`;
    const before = await getSource(tx, w.tenantId, id);
    if (!before) return null;
    const saved = await updateSource(tx, w.tenantId, id, checkedPatch(w, before, body));
    if (!saved) return null;
    if (isPushedSource(saved.type) || readSettings(saved) === readSettings(before)) return { before, source: saved, reread: null, outside: 0 };
    const outside = saved.type === "website" && saved.url !== before.url ? await leftOutside(tx, saved, before.url) : 0;
    const reread = await queueReread(tx, saved);
    return { before, source: (await getSource(tx, w.tenantId, id)) ?? saved, reread, outside };
  });
}

/** Counts a website's documents outside the address just saved, and has the syncs ask before they remove them (ApiSyncState.outside). */
async function leftOutside(tx: Tx, source: SourceRow, oldUrl: string | null): Promise<number> {
  const pages = outsideStart(await heldPages(tx, source.id), source.url!);
  // Corrected once more before anybody confirmed: the documents are still those of the first address, unless it is that one again.
  if (pages.length)
    await tx`
      UPDATE knowledge_sources SET sync_state = jsonb_build_object('oldUrl', ${oldUrl}::text) || CASE WHEN sync_state ? 'outside' AND sync_state->>'oldUrl' <> url THEN sync_state ELSE coalesce(sync_state, '{}'::jsonb) - 'oldUrl' END || '{"outside": true}'::jsonb
      WHERE id = ${source.id}`;
  // Those left out of the answers go with the others, but nobody is asked for them alone, unless one is used again before the read ends.
  return pages.some((d) => d.left_out === null) ? pages.length : 0;
}

/** The patch as stored, once its rules hold. */
function checkedPatch(w: SourceWriter, before: SourceRow, body: KnowledgeSourcePatch): Parameters<typeof updateSource>[3] {
  const { config, feed, ...rest } = body;
  if (readsWithHeaders(before.type)) assertHeadersWrite(w.actor);
  if (before.type === "suggestions") assertFeedInterval(rest.syncIntervalHours);
  // A start address in a folder left out would leave a website without a page to read.
  const closed = rest.url !== undefined && rest.url !== before.url ? (before.left_out_folders ?? []).find((f) => holdsStart(f, { type: before.type, url: rest.url! })) : undefined;
  if (closed !== undefined) {
    const message = "this address is in a folder left out of this source: use the folder again first";
    throw badRequest(message, [{ path: "url", message, code: "custom", reason: "start_left_out", folder: closed }]);
  }
  const patch: Parameters<typeof updateSource>[3] = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  /** The headers to store: none when they are not sent, or are the ones there (for another origin they are always stored anew: updateSource drops the kept ones). */
  const newHeaders = (headers: Record<string, string> | undefined) => {
    const sameOrigin = rest.url === undefined || originOf(rest.url) === originOf(before.url ?? "");
    return headers === undefined || (sameOrigin && sameHeaders(w, before, headers)) ? undefined : headers;
  };
  // Without new headers, the stored ones (and their names) stay.
  if (feed && before.type === "suggestions") {
    const headers = newHeaders(feed.headers);
    patch.config = storedFeed(feed, headers ? Object.keys(headers) : (feedSettingsOf(before)?.headerNames ?? []));
    if (headers) patch.secretHeadersEnc = sealHeaders(w.secretsKey, headers);
  }
  if (config && before.type === "api") {
    const headers = newHeaders(config.headers);
    patch.config = storedSettings(config, headers ? Object.keys(headers) : (before.config?.headerNames ?? []));
    if (headers) patch.secretHeadersEnc = sealHeaders(w.secretsKey, headers);
  }
  return patch;
}

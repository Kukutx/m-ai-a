/**
 * The rules of creating and changing a knowledge source, in one place: the admin routes call them, and so will the
 * import of a configuration. They write with the handle they are given: in a transaction, inside it. What follows a
 * save (queueing the first read, embedding the description, checking suggested questions again) stays with the
 * caller, who does it at the right moment: after commit, or inside its own transaction.
 */
import { SuggestionFeedConfig, type KnowledgeSourceInput, type KnowledgeSourcePatch, type Role } from "@m-ai-a/protocol";
import { can } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { createSource, feedSettingsOf, getSource, updateSource, type SourceRow, type StoredFeedSettings } from "../db/store.js";
import { issueDetail } from "../http/define.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { FEED_KEEP_DAYS, FEED_MAX_SYNC_HOURS } from "../suggestions/feed.js";
import type { SourceConnector } from "./connectors/connector.js";
import { sealHeaders } from "./connectors/jsonApi.js";
import { connectorOf } from "./connectors/registry.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/**
 * api and suggestions sources store credentials (request headers) and make the server call an API with them, like
 * actions, MCP servers and webhooks: creating and changing them needs config:write.
 */
function assertHeadersWrite(role: Role): void {
  if (!can(role, "config:write")) throw forbidden(`your role (${role}) does not allow this (api and suggestions sources need config:write)`);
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

/** A 400 for one field of the body, as the body's own checks give it. */
const invalid = (path: string, message: string) => badRequest("invalid body", [{ path, message, code: "custom" }]);

/** The settings sent for a kind, checked against its schema: a 400 names the fields under `config`. */
function settingsOf(kind: SourceConnector, config: Record<string, unknown>): unknown {
  const r = kind.config!.schema.safeParse(config);
  if (!r.success) throw badRequest("invalid body", r.error.issues.map((i) => issueDetail({ ...i, path: ["config", ...i.path] })));
  return r.data;
}

/** Who saves, and the key that seals request headers. */
export interface SourceWriter {
  tenantId: string;
  role: Role;
  secretsKey: Buffer;
}

/** Creates a source from the admin API's input, with its rules. */
export async function createSourceChecked(sql: Tx, w: SourceWriter, body: KnowledgeSourceInput): Promise<SourceRow> {
  const kind = connectorOf(body.type);
  if (kind.credentials) assertHeadersWrite(w.role);
  if (kind.config?.required && body.config === undefined) throw invalid("config", `config is required for ${body.type} sources`);
  const { config, feed: feedInput, ...input } = body;
  const feed = body.type === "suggestions" ? (feedInput ?? SuggestionFeedConfig.parse({})) : null;
  if (feed) assertFeedInterval(input.syncIntervalHours);
  const api = kind.config && config ? kind.config.store(settingsOf(kind, config), { secretsKey: w.secretsKey, before: null }) : {};
  const fed = feed ? { config: storedFeed(feed, Object.keys(feed.headers ?? {})), secretHeadersEnc: sealHeaders(w.secretsKey, feed.headers ?? {}) } : {};
  // Left out: the kind's own schedule (a suggestions feed daily, others only by hand).
  const syncIntervalHours = input.syncIntervalHours === undefined ? kind.schedule.defaultHours : input.syncIntervalHours;
  return createSource(sql, w.tenantId, { ...input, syncIntervalHours, ...api, ...fed });
}

/** Changes a source with the admin API's patch, with its rules. Null when there is no such source; `before` is as it was. */
export async function updateSourceChecked(sql: Tx, w: SourceWriter, id: string, body: KnowledgeSourcePatch): Promise<{ before: SourceRow; source: SourceRow } | null> {
  const { config, feed, ...rest } = body;
  const before = await getSource(sql, w.tenantId, id);
  if (!before) return null;
  const kind = connectorOf(before.type);
  if (kind.credentials) assertHeadersWrite(w.role);
  if (before.type === "suggestions") assertFeedInterval(rest.syncIntervalHours);
  const patch: Parameters<typeof updateSource>[3] = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  if (feed && before.type === "suggestions") {
    // Without headers in the new settings, the stored ones (and their names) stay.
    patch.config = storedFeed(feed, feed.headers !== undefined ? Object.keys(feed.headers) : (feedSettingsOf(before)?.headerNames ?? []));
    if (feed.headers !== undefined) patch.secretHeadersEnc = sealHeaders(w.secretsKey, feed.headers);
  }
  if (config && kind.config) {
    const stored = kind.config.store(settingsOf(kind, config), { secretsKey: w.secretsKey, before });
    patch.config = stored.config as never;
    if (stored.secretHeadersEnc !== undefined) patch.secretHeadersEnc = stored.secretHeadersEnc;
  }
  const source = await updateSource(sql, w.tenantId, id, patch);
  return source ? { before, source } : null;
}

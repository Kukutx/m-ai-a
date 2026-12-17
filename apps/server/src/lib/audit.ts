/**
 * Audit log: an append-only record of every successful change made through
 * the admin API, plus sensitive reads (conversation exports).
 *
 * A change is recorded in the transaction that makes it (`withAudit`, `auditIn`): both are kept or neither, so a
 * failed change leaves no entry and a change made always has one. One middleware records the rest after the
 * handler: routes that store nothing (tests, previews: the call itself is the action), reads (written before the
 * answer leaves; an export whose entry cannot be written is refused), and the routes still listed in
 * AFTER_THE_CHANGE. The request body is stored as the "changes", with secret values redacted and long text
 * shortened, unless the route sets its own (`auditChanges`, stored as given). Entries can be listed via
 * `GET /v1/admin/audit-log` and streamed to a SIEM with the `audit.recorded` webhook event. There is no API to edit
 * or delete them; the retention job removes entries older than AUDIT_RETENTION_DAYS. Each organization's entries
 * form a chain that shows any change to them (lib/auditChain.ts, `audit-verify`).
 */
import type { Context, MiddlewareHandler } from "hono";
import type { TransactionSql } from "postgres";
import { ErrorCode, type AuditEvent } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { routeRegistry } from "../http/define.js";
import type { AppEnv, Services } from "../http/env.js";
import { handlerParam, handlerRoute } from "../http/handlerRoute.js";
import { emitWebhook } from "../webhooks/webhooks.js";
import { advanceHead, entryHash, inTransaction, isTransaction, lockChain, nextAt, nextLink, REMOVAL_ACTION } from "./auditChain.js";
import { newId } from "./ids.js";
import { activeTraceIds } from "./telemetry.js";

type Tx = Sql | TransactionSql<{}>;

const VERBS: Record<string, string> = { POST: "create", PUT: "upsert", PATCH: "update", DELETE: "delete", GET: "read" };

/**
 * Names for routes whose generic name would be unclear. Keys are `METHOD route` below /v1/admin;
 * values are a name, or [name, path parameter that identifies the target].
 */
const NAMED: Record<string, string | [string, string]> = {
  "POST /sources/:id/files": "documents.upload",
  "DELETE /subjects/:subjectId": "subjects.erase",
  "DELETE /keys/:id": "keys.revoke",
  "GET /conversations/export": "conversations.export",
  "POST /logout": "auth.logout",
  "POST /evals/:id/runs": "evals.run",
  "POST /insights/topics": "insights.analyze-topics",
  "POST /evals/:id/cases": "eval-cases.create",
  "PATCH /evals/:id/cases/:caseId": "eval-cases.update",
  "DELETE /evals/:id/cases/:caseId": "eval-cases.delete",
  "POST /assistants/:id/versions/:version/restore": ["assistants.restore-version", "id"],
  "DELETE /subjects/:subjectId/memories": ["memories.erase", "subjectId"],
  "POST /assistants/preview": "assistants.preview",
  // Checks and imports under a collection, not new resources (else "test.create", "import.create").
  "POST /model-connections/test": "model-connections.test",
  "POST /model-connections/models": "model-connections.list-models",
  "POST /sources/test-api": "sources.test",
  "POST /sources/test-feed": "sources.test",
  "PATCH /assistants/:id/suggestions/:itemId": ["assistants.hide-suggestion", "id"],
  "POST /sources/:id/answers/import": ["answers.import", "id"],
  // A person confirms a readiness item of the widget, or withdraws it (the check is in the body).
  "POST /widgets/:id/readiness/confirm": ["readiness.confirm", "id"],
  "POST /widgets/:id/readiness/withdraw": ["readiness.withdraw", "id"],
  // A channel widget's connection (1.0.52); secrets in the body are redacted as everywhere.
  "PUT /widgets/:id/channel": ["channels.connect", "id"],
  "POST /widgets/:id/channel/register": ["channels.register", "id"],
  "POST /widgets/:id/channel/check": ["channels.check", "id"],
  "POST /widgets/:id/channel/test": ["channels.test", "id"],
  "POST /widgets/:id/channel/simulate": ["channels.simulate", "id"],
  // Shows the values to copy at the provider: recorded with the channel, never with the values.
  "POST /widgets/:id/channel/reveal": ["channels.reveal", "id"],
  // Console accounts: the target is the person.
  "POST /users/:id/unlock": ["users.unlocked", "id"],
  "DELETE /users/:id/second-factors": ["users.second-factor-reset", "id"],
  "PUT /me/password": "auth.password-changed",
  "POST /me/totp": "auth.second-factor-setup",
  "POST /me/totp/confirm": "auth.second-factor-added",
  "DELETE /me/totp": "auth.second-factor-removed",
  "POST /me/recovery-codes": "auth.recovery-codes-generated",
  "DELETE /me/sessions": "auth.sessions-ended",
  "POST /me/passkeys/options": "auth.second-factor-setup",
  "POST /me/passkeys": "auth.second-factor-added",
  "PATCH /me/passkeys/:id": "auth.passkey-renamed",
  "DELETE /me/passkeys/:id": "auth.second-factor-removed",
  // An assistant pack brought in, and taken back (its dry run changes nothing and writes no entry: auditDryRun).
  "POST /imports": "assistants.import",
  "POST /imports/:id/undo": ["assistants.import-undo", "id"],
};

/**
 * Requests that change nothing but are recorded because they run a model: who ran them and when is
 * kept, not the request body, which holds questions the route itself never stores.
 */
const BODY_NOT_RECORDED = new Set([
  "POST /assistants/preview",
  // A person's own sign-in: passwords and codes.
  "PUT /me/password",
  "POST /me/totp",
  "POST /me/totp/confirm",
  "DELETE /me/totp",
  "POST /me/recovery-codes",
  "POST /me/passkeys/options",
  "POST /me/passkeys",
  "DELETE /me/passkeys/:id",
]);

/** Sensitive reads that are audited like changes. */
const AUDITED_READS = new Set(["GET /conversations/export"]);

/** Reads sent as POST (so the values shown are not in an address): like an export, not shown unless recorded. */
export const READS_BY_POST = new Set(["POST /widgets/:id/channel/reveal"]);

/**
 * Requests not recorded here: the keep-alive of the browser's console session (every few minutes, changes nothing),
 * and confirming again, which records its own `auth.step-up` without the proof it carries.
 */
const NOT_AUDITED = new Set(["POST /session/keep-alive", "POST /session/confirm"]);

export interface AuditAction {
  action: string;
  targetType: string;
  /** Name of the path parameter that identifies the target, if any. */
  targetParam: string | null;
}

/**
 * Derive a stable dotted action name from a route:
 * `PATCH /v1/admin/widgets/:id` -> `widgets.update`,
 * `POST /v1/admin/widgets/:id/rotate-secret` -> `widgets.rotate-secret`,
 * `PUT /v1/admin/sources/:id/documents` -> `documents.upsert`.
 */
export function auditAction(method: string, routePath: string): AuditAction | null {
  if (!routePath.startsWith("/v1/admin/")) return null;
  const rel = routePath.slice("/v1/admin".length);
  const key = `${method} ${rel}`;
  if (method === "GET" && !AUDITED_READS.has(key)) return null;
  if (NOT_AUDITED.has(key)) return null;
  const segs = rel.split("/").filter(Boolean);
  const params = segs.filter((x) => x.startsWith(":"));
  const lastParam = params.length ? params[params.length - 1]!.slice(1) : null;
  const named = NAMED[key];
  if (named) {
    const [action, target] = typeof named === "string" ? [named, lastParam] : named;
    return { action, targetType: action.split(".")[0]!, targetParam: target };
  }
  const last = segs[segs.length - 1]!;
  const prev = segs[segs.length - 2];
  // An operation on one resource: POST /things/:id/<operation>.
  if (method === "POST" && !last.startsWith(":") && prev?.startsWith(":")) {
    const resource = segs[segs.length - 3]!;
    return { action: `${resource}.${last}`, targetType: resource, targetParam: lastParam };
  }
  const resource = [...segs].reverse().find((x) => !x.startsWith(":"))!;
  const verb = VERBS[method] ?? method.toLowerCase();
  // Only a trailing parameter names the target; `PUT /sources/:id/documents` targets a new document.
  return { action: `${resource}.${verb}`, targetType: resource, targetParam: last.startsWith(":") ? last.slice(1) : null };
}

/**
 * Names of fields that hold a secret. A token only as the name's last word (`token`, `userToken`, `api_token`,
 * `X-Auth-Token`): `inputTokens`, `firstTokenMs` or `dailyTokenBudget` count or limit tokens and stay readable.
 * `current` is the password sent to change it.
 */
const SECRET_KEY = /secret|token$|password|passwd|authorization|api[-_]?key|credential|cookie|private[-_]?key|^current$/i;
const MAX_STRING = 500;
const MAX_ITEMS = 50;
const MAX_JSON = 16 * 1024;

/**
 * An address in a text: a scheme and `//`, up to a space, a quote or an angle bracket. The scheme has at most 32
 * characters, so the search stays linear on any text; it may start inside a word (`1https://`, a longer run of
 * letters before `https://`), and the address is redacted all the same.
 */
const ADDRESS = /[a-z][a-z0-9+.-]{0,31}:\/\/[^\s"'<>]+/gi;
/** A value that is one address as a whole (a `url` field): read to its end, quotes and angle brackets included. */
const WHOLE_ADDRESS = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;
/** A placeholder of a template (`{{field}}` in API sources, `{name}` in actions), not a value. */
const PLACEHOLDER = /^(?:\{\{[^{}]*\}\}|\{\w+\})$/;
const PLACEHOLDERS = /\{\{[^{}]*\}\}|\{\w+\}/g;
const REDACTED = "[redacted]";
/** How many addresses inside addresses are followed; an address nested deeper keeps only its scheme. */
const MAX_NESTING = 4;

/** The address as the URL parser reads it, placeholders aside; null when it refuses it. */
function parseAddress(address: string): URL | null {
  try {
    return new URL(address.replace(PLACEHOLDERS, "x"));
  } catch {
    return null;
  }
}

/**
 * Services whose addresses carry their secret in the path: an incoming webhook's address is its key (chat and
 * automation services), a bot's token is part of its API's path. Host, and the path where the secret starts.
 */
const SECRET_IN_PATH: [host: RegExp, path: RegExp][] = [
  [/^hooks\.slack\.com$/, /^\//],
  [/\.webhook\.office\.com$/, /^\//],
  [/^outlook\.office(?:365)?\.com$/, /^\/webhook/i],
  [/^(?:canary\.|ptb\.)?discord(?:app)?\.com$/, /^\/api\/(?:v\d+\/)?webhooks\//i],
  [/^hook\.[a-z0-9-]+\.make\.com$/, /^\//],
  [/^hooks\.zapier\.com$/, /^\//],
  [/^maker\.ifttt\.com$/, /^\/trigger\//i],
  [/^api\.telegram\.org$/, /^\/(?:file\/)?bot/i],
];

const secretInPath = (u: URL): boolean => SECRET_IN_PATH.some(([host, path]) => host.test(u.hostname) && path.test(u.pathname) && u.pathname !== "/");

/**
 * Only where an address points: its scheme and host (and port), `/[redacted]` for anything after them. For webhook
 * addresses, where the path itself may be the secret. An address the URL parser refuses keeps only its scheme.
 */
function keepOrigin(address: string): string {
  const scheme = address.slice(0, address.indexOf("://") + 3);
  const hidden = `${scheme}${REDACTED}`;
  if (!parseAddress(address)) return hidden;
  // As the URL parser reads a special scheme: slashes after "://" skipped, the host up to the next / \ ? or #.
  const after = address.slice(scheme.length).replace(/^[/\\]+/, "");
  const end = after.search(/[/\\?#]/);
  const authority = end < 0 ? after : after.slice(0, end);
  // An empty port (`host:`) reads as none.
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:$/, "");
  const more = end >= 0 && !/^[/\\]*$/.test(after.slice(end));
  const safe = `${scheme}${host}${more ? `/${REDACTED}` : ""}`;
  const check = parseAddress(safe);
  return host && check && !check.username && !check.password ? safe : hidden;
}

/** The addresses in a text as keepOrigin leaves them. */
function hookAddresses(text: string): string {
  if (!text.includes("://")) return text;
  return WHOLE_ADDRESS.test(text) ? keepOrigin(text) : text.replace(ADDRESS, keepOrigin);
}

/** One address without its user-info, query values and fragment (see redactAddresses). */
function redactAddress(address: string, nesting: number): string {
  const scheme = address.slice(0, address.indexOf("://") + 3);
  const hidden = `${scheme}${REDACTED}`;
  const parsed = parseAddress(address);
  if (!parsed) return hidden;
  if (secretInPath(parsed)) return keepOrigin(address);
  const hash = address.indexOf("#");
  const beforeHash = hash < 0 ? address : address.slice(0, hash);
  const fragment = hash < 0 ? "" : address.slice(hash + 1) ? `#${REDACTED}` : "#";
  const q = beforeHash.indexOf("?");
  const base = q < 0 ? beforeHash : beforeHash.slice(0, q);
  // Special schemes skip every slash and backslash after "://" (`https:///user:pass@host`): the authority starts
  // after them and ends at the next one.
  const rest = base.slice(scheme.length);
  const start = rest.length - rest.replace(/^[/\\]+/, "").length;
  const after = rest.slice(start);
  const end = after.search(/[/\\]/);
  const authority = end < 0 ? after : after.slice(0, end);
  const host = authority.slice(authority.lastIndexOf("@") + 1);
  const query =
    q < 0
      ? ""
      : `?${beforeHash
          .slice(q + 1)
          .split("&")
          .map((p) => {
            const eq = p.indexOf("=");
            // A name that holds an address (`?https://user:pass@host/x?y=1` behind a proxy) goes as a whole.
            if (eq < 0 || p.slice(0, eq).includes("://")) return p && !PLACEHOLDER.test(p) ? REDACTED : p;
            const v = p.slice(eq + 1);
            return v && !PLACEHOLDER.test(v) ? `${p.slice(0, eq)}=${REDACTED}` : p;
          })
          .join("&")}`;
  // An address inside the host part or the path (a scheme pasted twice, a list of addresses, a proxy's target)
  // loses its user-info too.
  const tail = `${host}${end < 0 ? "" : after.slice(end)}`;
  if (tail.includes("://") && nesting >= MAX_NESTING) return hidden;
  const safeTail = tail.includes("://") ? redactNested(tail, nesting + 1) : tail;
  const safe = `${scheme}${rest.slice(0, start)}${safeTail}${query}${fragment}`;
  // A scheme the parser reads otherwise (a backslash inside the user-info of `postgres://`): keep only the scheme.
  const check = parseAddress(safe);
  return check && !check.username && !check.password ? safe : hidden;
}

/**
 * The addresses in a text without the credentials they may carry: the user-info part (`user:password@`) goes, and
 * so does the value of every query parameter (a parameter without `=` as a whole) and the fragment. Every value,
 * not only those whose names look secret: keys travel under any name (`key`, `k`, `sig`, `code`, `X-Amz-Signature`),
 * and who changed which address needs only the names. A template's placeholders stay. An address the URL parser
 * refuses, placeholders aside, keeps only its scheme: where its parts end is unsure. A value that is one address is
 * read to its end; in a longer text an address ends at a space, a quote or an angle bracket. Addresses inside an
 * address's host part or path are redacted the same way; a parameter name holding one goes whole. An address of a
 * service that carries its secret in the path (SECRET_IN_PATH) keeps only its scheme and host, as does every webhook
 * address (redactForAudit).
 */
export function redactAddresses(text: string): string {
  return redactNested(text, 0);
}

function redactNested(text: string, nesting: number): string {
  if (!text.includes("://")) return text;
  if (WHOLE_ADDRESS.test(text)) return redactAddress(text, nesting);
  return text.replace(ADDRESS, (address) => redactAddress(address, nesting));
}

/**
 * The first MAX_STRING characters of a longer value, so redaction never reads more. Never half a character: a
 * lone surrogate makes the whole entry unstorable (jsonb refuses it), and the change would go unrecorded. An
 * address cut inside its authority goes from its `://` on: the first characters of a credential (`https://user:12`)
 * would read as a host.
 */
function cutBeforeRedacting(text: string): string {
  let cut = text.slice(0, MAX_STRING);
  const lastUnit = cut.charCodeAt(cut.length - 1);
  if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) cut = cut.slice(0, -1);
  const last = cut.lastIndexOf("://");
  return last >= 0 && /^[/\\]*[^/\\?#\s]*$/.test(cut.slice(last + 3)) ? cut.slice(0, last) : cut;
}

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * Text Postgres can store: an unpaired surrogate or a NUL becomes U+FFFD. jsonb refuses both, and routes without a
 * body schema do not refuse them, so an entry holding one would not be written.
 */
function storable(text: string): string {
  return text.replace(LONE_SURROGATE, "\ufffd").replaceAll("\u0000", "\ufffd");
}

/** A field that holds a webhook's address (`webhookUrl`, `hooks`): only where it points is kept. */
const HOOK_FIELD = /hook/i;

/**
 * Copy of a request body that is safe to keep: secrets redacted, also inside addresses, long values shortened.
 * `hooks`: the body configures a webhook, so its `url` is the webhook's address (only its scheme and host are kept, as
 * for every field whose name says hook).
 */
export function redactForAudit(value: unknown, depth = 0, parentKey = "", hooks = false): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "string") {
    const redact = HOOK_FIELD.test(parentKey) || (hooks && /^url$/i.test(parentKey)) ? hookAddresses : redactAddresses;
    if (value.length <= MAX_STRING) return storable(redact(value));
    return storable(`${redact(cutBeforeRedacting(value))}… (${value.length} chars)`);
  }
  if (typeof value !== "object") return value;
  if (depth >= 6) return "[…]";
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((v) => redactForAudit(v, depth + 1, parentKey, hooks));
    return value.length > MAX_ITEMS ? [...items, `… (${value.length} items)`] : items;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    // Header maps (actions, MCP servers) carry credentials under arbitrary names.
    // A yes or no is never a secret (`localPasswords`, `keepPasswords`).
    const hidden = (SECRET_KEY.test(k) || /^headers$/i.test(parentKey)) && typeof v !== "boolean";
    out[storable(k)] = hidden && v !== null && v !== "" ? "[redacted]" : redactForAudit(v, depth + 1, k, hooks);
  }
  return out;
}

/**
 * A value as the log stores it and reads it back: JSON (no undefined, no dates, no methods), with every text
 * storable. Its hash is taken over this, so the check reads the same value. Stored as given otherwise.
 */
function storableJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return storable(v);
    if (!v || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(walk);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [storable(k), walk(x)]));
  };
  return walk(JSON.parse(JSON.stringify(value)) as unknown);
}

export interface AuditRow {
  id: string;
  tenant_id: string;
  at: Date;
  actor_type: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  method: string;
  route: string;
  target_type: string;
  target_id: string | null;
  status: number;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  trace_id: string | null;
  changes: unknown;
  /** The entry's place in its organization's chain, the hash of the entry before it, and its own (lib/auditChain.ts). */
  chain_seq?: string | number | null;
  prev_hash?: string | null;
  hash?: string | null;
}

export const toAuditEvent = (r: AuditRow): AuditEvent => ({
  id: r.id,
  at: r.at.toISOString(),
  actor: { type: r.actor_type as "api_key" | "user" | "system", id: r.actor_id, name: r.actor_name },
  action: r.action,
  method: r.method,
  route: r.route,
  target: { type: r.target_type, id: r.target_id },
  status: r.status,
  ip: r.ip,
  userAgent: r.user_agent,
  requestId: r.request_id,
  traceId: r.trace_id,
  changes: r.changes ?? null,
});

export type AuditInput = Omit<AuditRow, "id" | "at" | "chain_seq" | "prev_hash" | "hash">;

/**
 * Writes an entry and queues its `audit.recorded` event: both in the caller's transaction when `sql` is one; else the
 * entry is kept even when the event cannot be queued (the error is the caller's).
 */
export async function recordAudit(sql: Tx, e: AuditInput): Promise<AuditRow> {
  const row = await insertAudit(sql, e);
  await emitWebhook(sql, e.tenant_id, "audit.recorded", toAuditEvent(row));
  return row;
}

/**
 * Writes an entry at the end of its organization's chain, in the caller's transaction when `sql` is one (the chain
 * stays locked until it ends), in its own otherwise. Every column given is stored and hashed; texts Postgres cannot
 * store become U+FFFD first.
 */
export async function insertAudit(sql: Tx, e: AuditInput): Promise<AuditRow> {
  return inTransaction(sql, async (tx) => {
    const chain = await lockChain(tx, e.tenant_id);
    const values: Record<string, unknown> = { id: newId("aud"), at: nextAt(), ...nextLink(chain) };
    for (const [k, v] of Object.entries(e)) {
      if (v !== undefined) values[k] = k === "changes" ? storableJson(v) : typeof v === "string" ? storable(v) : v;
    }
    const hash = entryHash(values);
    const columns = { ...values, changes: values.changes === null || values.changes === undefined ? null : tx.json(values.changes as never), hash };
    const [row] = await tx<AuditRow[]>`INSERT INTO audit_log ${tx(columns as Record<string, unknown>)} RETURNING *`;
    await advanceHead(tx, e.tenant_id, values.chain_seq as number, hash);
    return row!;
  });
}

export interface AuditQuery {
  limit: number;
  cursor?: string | undefined;
  action?: string | undefined;
  targetId?: string | undefined;
  actorId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

/** Newest first. `action` matches exactly or by prefix (`widgets.` or `widgets`). */
export async function listAudit(sql: Sql, tenantId: string, q: AuditQuery): Promise<{ items: AuditRow[]; nextCursor: string | null }> {
  const action = q.action ? (q.action.endsWith(".") ? q.action : q.action.includes(".") ? q.action : `${q.action}.`) : null;
  const rows = await sql<AuditRow[]>`
    SELECT * FROM audit_log
    WHERE tenant_id = ${tenantId}
      ${q.cursor ? sql`AND id < ${q.cursor}` : sql``}
      ${action ? (action.endsWith(".") ? sql`AND action LIKE ${`${action.replace(/[%_\\]/g, "\\$&")}%`}` : sql`AND action = ${action}`) : sql``}
      ${q.targetId ? sql`AND target_id = ${q.targetId}` : sql``}
      ${q.actorId ? sql`AND actor_id = ${q.actorId}` : sql``}
      ${q.from ? sql`AND at >= ${q.from}::timestamptz` : sql``}
      ${q.to ? sql`AND at < ${q.to}::timestamptz` : sql``}
    ORDER BY id DESC
    LIMIT ${q.limit + 1}`;
  const more = rows.length > q.limit;
  const items = more ? rows.slice(0, q.limit) : rows;
  return { items, nextCursor: more ? items[items.length - 1]!.id : null };
}

/**
 * Removes entries older than `days` days, one organization at a time under its chain's lock, and records each removal
 * in the chain (`audit.purge`): the check then tells retention from entries removed by hand. Linked entries go from the
 * oldest up to the first one still inside the period, so the chain is cut in one place. Returns how many were removed.
 */
export async function purgeAudit(sql: Sql, days: number): Promise<number> {
  if (days <= 0) return 0;
  const [limit] = await sql<{ cutoff: Date }[]>`SELECT now() - make_interval(days => ${days}) AS cutoff`;
  const cutoff = limit!.cutoff;
  const tenants = await sql<{ tenant_id: string }[]>`SELECT DISTINCT tenant_id FROM audit_log WHERE at < ${cutoff}`;
  let removed = 0;
  for (const { tenant_id } of tenants) removed += (await sql.begin((tx) => purgeTenant(tx, tenant_id, cutoff, days))) as unknown as number;
  return removed;
}

async function purgeTenant(tx: TransactionSql<{}>, tenantId: string, cutoff: Date, days: number): Promise<number> {
  const chain = await lockChain(tx, tenantId);
  const before = (await tx`DELETE FROM audit_log WHERE tenant_id = ${tenantId} AND chain_seq IS NULL AND at < ${cutoff} RETURNING 1`).length;
  const [kept] = await tx<{ seq: string | null }[]>`
    SELECT min(chain_seq) AS seq FROM audit_log WHERE tenant_id = ${tenantId} AND chain_seq IS NOT NULL AND at >= ${cutoff}`;
  const cut = kept?.seq != null ? Number(kept.seq) : Number(chain.head_seq) + 1;
  const linked = await tx<{ chain_seq: string; hash: string }[]>`
    DELETE FROM audit_log WHERE tenant_id = ${tenantId} AND chain_seq IS NOT NULL AND chain_seq < ${cut} RETURNING chain_seq, hash`;
  if (!before && !linked.length) return 0;
  let throughSeq = Number(chain.purged_seq);
  let throughHash = chain.purged_hash;
  for (const r of linked) {
    if (Number(r.chain_seq) > throughSeq) {
      throughSeq = Number(r.chain_seq);
      throughHash = r.hash;
    }
  }
  const beforeChainRemoved = Number(chain.legacy_purged) + before;
  await tx`
    UPDATE audit_chains SET purged_seq = ${throughSeq}, purged_hash = ${throughHash}, legacy_purged = ${beforeChainRemoved}
    WHERE tenant_id = ${tenantId}`;
  await recordAudit(tx, {
    tenant_id: tenantId, actor_type: "system", actor_id: null, actor_name: "retention", action: REMOVAL_ACTION, method: "JOB", route: "",
    target_type: "audit", target_id: null, status: 200, ip: null, user_agent: null, request_id: null, trace_id: null,
    changes: { removed: before + linked.length, olderThanDays: days, throughSeq, throughHash, beforeChainRemoved },
  });
  return before + linked.length;
}

/** Id of a resource created by a request, read from its JSON response. */
async function createdId(res: Response): Promise<string | null> {
  if (res.status !== 201 || !res.headers.get("content-type")?.includes("application/json")) return null;
  try {
    return createdIdOf(await res.clone().json());
  } catch {
    return null; // not JSON
  }
}

/** Id of a resource a change made, from what it returned (the resource, or an answer that holds it). */
function createdIdOf(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const j = value as Record<string, unknown>;
  for (const v of [j, j.widget, j.apiKey, j.webhook, j.action, j.source]) {
    const id = (v as { id?: unknown } | undefined)?.id;
    if (typeof id === "string") return id;
  }
  return null;
}

/**
 * Routes whose entry is still written after the change, by the middleware, until they record it in their
 * transaction (withAudit). Each file is converted once the line editing it has merged.
 */
export const AFTER_THE_CHANGE = new Set<string>([
  // accounts.ts
  "POST /users/:id/password-link", "POST /users/:id/unlock",
  // admin.ts
  "POST /assistants", "PATCH /assistants/:id", "POST /assistants/:id/sources", "POST /assistants/:id/suggestions",
  "PATCH /assistants/:id/suggestions/:itemId", "POST /assistants/:id/versions/:version/restore",
  "DELETE /assistants/:id", "POST /widgets", "PATCH /widgets/:id", "POST /widgets/:id/rotate-secret",
  "POST /widgets/:id/pause", "POST /widgets/:id/resume", "DELETE /widgets/:id", "POST /sources",
  "POST /sources/:id/sync", "PATCH /sources/:id", "POST /sources/:id/files", "DELETE /sources/:id",
  "PUT /sources/:id/documents", "DELETE /sources/:id/documents", "DELETE /sources/:id/documents/:docId",
  "PUT /sources/:id/answers", "POST /sources/:id/answers/import", "POST /sources/:id/answers/import-file",
  "DELETE /sources/:id/answers/:answerId",
  // adminAgent.ts
  "POST /actions", "PATCH /actions/:id", "DELETE /actions/:id", "POST /webhooks", "PATCH /webhooks/:id",
  "POST /webhooks/:id/rotate-secret", "DELETE /webhooks/:id", "POST /keys", "PATCH /keys/:id", "DELETE /keys/:id",
  "PATCH /settings", "PATCH /settings/vendor", "PATCH /settings/sign-in-page", "PATCH /settings/console-theme",
  "DELETE /conversations/:id", "DELETE /subjects/:subjectId", "POST /insights/topics",
  // adminMcp.ts
  "POST /mcp-servers", "PATCH /mcp-servers/:id", "DELETE /mcp-servers/:id", "POST /mcp-servers/:id/refresh",
  "POST /mcp-servers/:id/approve",
  // adminModels.ts
  "POST /model-connections", "PATCH /model-connections/:id", "DELETE /model-connections/:id",
  "PUT /model-orders/:alias", "DELETE /model-orders/:alias",
  // auth.ts
  "PUT /me/public-name", "POST /logout", "POST /users", "PATCH /users/:id", "DELETE /users/:id", "PUT /sso",
  "DELETE /sso",
  // channels.ts
  "PUT /widgets/:id/channel", "POST /widgets/:id/channel/register", "POST /widgets/:id/channel/check",
  "POST /widgets/:id/channel/test", "POST /widgets/:id/channel/simulate",
  "POST /conversations/:id/channel/outgoing/:outId/cancel", "POST /conversations/:id/channel/outgoing/:outId/retry",
  // evals.ts
  "POST /evals", "PATCH /evals/:id", "DELETE /evals/:id", "POST /evals/:id/cases", "PATCH /evals/:id/cases/:caseId",
  "DELETE /evals/:id/cases/:caseId", "POST /evals/:id/runs", "POST /eval-runs/:id/cancel",
  // inbox.ts
  "POST /conversations/:id/assign", "POST /conversations/:id/reply", "POST /conversations/:id/draft",
  "POST /conversations/:id/release",
  // operatorHours.ts
  "PUT /operator-hours",
  // savedReplies.ts
  "POST /saved-replies", "PUT /saved-replies/greeting", "POST /saved-replies/examples", "PUT /saved-replies/order",
  "PATCH /saved-replies/:id", "DELETE /saved-replies/:id",
  // secondFactor.ts
  "PUT /me/password", "POST /me/totp", "POST /me/totp/confirm", "DELETE /me/totp", "POST /me/recovery-codes",
  "POST /me/passkeys/options", "POST /me/passkeys", "PATCH /me/passkeys/:id", "DELETE /me/passkeys/:id",
  "DELETE /me/sessions", "DELETE /users/:id/second-factors",
]);

/**
 * Routes that store nothing: the call itself is the action (a model run, a test call, a message sent out), so there
 * is no transaction to share; the middleware records it once the call answered.
 */
export const STORES_NOTHING = new Set<string>([
  "POST /assistants/preview", "POST /sources/test-api", "POST /sources/test-feed", "POST /actions/:id/test", "POST /webhooks/:id/test",
  "POST /mcp-servers/:id/test", "POST /model-connections/test", "POST /model-connections/models",
]);

/** Contexts whose entry was written in the transaction of their change. */
const recorded = new WeakSet<object>();
/** Contexts that ran their work in a transaction that was rolled back: nothing changed, nothing to record. */
const dryRuns = new WeakSet<object>();

/** The status a route answers when it works, as it declares it (the entry is written before the answer exists). */
function declaredStatus(method: string, route: string): number {
  const path = route.replace(/:(\w+)/g, "{$1}");
  return routeRegistry().find((r) => r.method === method.toLowerCase() && r.path === path)?.response.status ?? 200;
}

/** The request's audit entry; null when the route is not audited or nobody is signed in. */
async function requestEntry(c: Context<AppEnv>, status: number, target: (a: AuditAction) => Promise<string | null> | string | null, given?: unknown): Promise<AuditInput | null> {
  const route = handlerRoute(c);
  const a = auditAction(c.req.method, route);
  const actor = c.get("actor");
  if (!a || !actor) return null;
  let changes: unknown = given !== undefined ? given : (c.get("auditChanges") ?? null);
  const type = c.req.header("content-type") ?? "";
  if (changes === null && type.includes("application/json") && !BODY_NOT_RECORDED.has(`${c.req.method} ${route.slice("/v1/admin".length)}`)) {
    // The route already parsed the body; Hono caches it, so this does not read the stream again.
    changes = redactForAudit(await c.req.json().catch(() => null), 0, "", a.targetType === "webhooks");
    if (JSON.stringify(changes ?? null).length > MAX_JSON) changes = { truncated: true };
  }
  const ids = activeTraceIds();
  return {
    tenant_id: actor.tenantId,
    actor_type: actor.type,
    actor_id: actor.id,
    actor_name: actor.type === "user" ? (actor.email ?? actor.name) : actor.name,
    action: a.action,
    method: c.req.method,
    route: route.replace(/:(\w+)/g, "{$1}"),
    target_type: a.targetType,
    target_id: (await target(a)) ?? null,
    status,
    ip: c.get("clientAddress") ?? null,
    user_agent: c.req.header("user-agent")?.slice(0, 300) ?? null,
    request_id: c.get("requestId") ?? null,
    trace_id: "trace_id" in ids ? ids.trace_id : null,
    changes,
  };
}

export interface AuditInOptions {
  /** The target, when the path does not name it (a resource the change made). */
  targetId?: string | null;
  /** What changed, in place of the request body (as `auditChanges`; stored as given, so no secrets in it). */
  changes?: unknown;
}

/**
 * Writes this request's entry in `tx`, the transaction that makes its change, with its `audit.recorded` event: the
 * change and its entry are kept together or not at all. Call it after the change, last in the transaction (the
 * organization's chain stays locked until the transaction ends). Does nothing for a route that is not audited.
 */
export async function auditIn(c: Context<AppEnv>, tx: TransactionSql<{}>, opts: AuditInOptions = {}): Promise<AuditRow | null> {
  if (!isTransaction(tx)) throw new Error("auditIn needs the transaction of the change");
  const status = declaredStatus(c.req.method, handlerRoute(c));
  const entry = await requestEntry(c, status, (a) => (opts.targetId !== undefined ? opts.targetId : a.targetParam ? (handlerParam(c, a.targetParam) ?? null) : null), opts.changes);
  if (!entry) return null;
  const row = await insertAudit(tx, entry);
  await emitWebhook(tx, row.tenant_id, "audit.recorded", toAuditEvent(row));
  recorded.add(c);
  return row;
}

export interface WithAuditOptions<T> extends Omit<AuditInOptions, "targetId"> {
  /** The target, or how to read it from what `work` returned. By default the path's, else the id of what it returned. */
  targetId?: string | null | ((result: T) => string | null);
  /** Whether `work` made its change, from what it returned; by default unless it returned null or false. */
  done?: (result: T) => boolean;
}

/** Carries what `work` returned out of the transaction it rolls back. */
class NotDone {
  constructor(readonly result: unknown) {}
}

/**
 * Runs `work` in a transaction (a savepoint of the caller's, when `sql` is one) and writes the request's entry in it
 * after `work`: the change is kept with its entry, or neither when `work` or the entry fails. For a change it did not
 * make (not found, changed since), `work` throws, or returns null or false (or what `done` refuses): what it wrote is
 * rolled back, no entry is written, and withAudit returns what `work` returned.
 */
export async function withAudit<T>(c: Context<AppEnv>, sql: Tx, work: (tx: TransactionSql<{}>) => Promise<T>, opts: WithAuditOptions<T> = {}): Promise<T> {
  const change = async (tx: TransactionSql<{}>) => {
    const result = await work(tx);
    if (!(opts.done ? opts.done(result) : result !== null && result !== false)) throw new NotDone(result);
    const given = typeof opts.targetId === "function" ? opts.targetId(result) : opts.targetId;
    const a = auditAction(c.req.method, handlerRoute(c));
    const targetId = given !== undefined ? given : a?.targetParam ? (handlerParam(c, a.targetParam) ?? null) : createdIdOf(result);
    await auditIn(c, tx, { targetId, ...(opts.changes !== undefined ? { changes: opts.changes } : {}) });
    return result;
  };
  try {
    return (await (isTransaction(sql) ? sql.savepoint(change) : sql.begin(change))) as unknown as T;
  } catch (err) {
    if (err instanceof NotDone) return err.result as T;
    throw err;
  }
}

const ROLLED_BACK = Symbol("audit dry run");

/**
 * Runs `work` in a transaction that is always rolled back, for a dry run that answers what a change would do: nothing
 * it wrote stays, so the request writes no entry. A request that recorded a change (withAudit) keeps its entry. Only a
 * route that records its changes in their transaction skips the entry this way: for a route the middleware still
 * records (AFTER_THE_CHANGE, STORES_NOTHING), a dry run is recorded like any other call.
 */
export async function auditDryRun<T>(c: Context<AppEnv>, sql: Sql, work: (tx: TransactionSql<{}>) => Promise<T>): Promise<T> {
  if (isTransaction(sql)) throw new Error("auditDryRun opens its own transaction, to roll it back");
  let result: T | undefined;
  try {
    await sql.begin(async (tx) => {
      result = await work(tx);
      throw ROLLED_BACK;
    });
  } catch (err) {
    if (err !== ROLLED_BACK) throw err;
  }
  dryRuns.add(c);
  return result as T;
}

const routeKey = (method: string, route: string) => `${method} ${route.slice("/v1/admin".length)}`;

/**
 * Records what the routes did not record in their transaction. Mount after admin authentication. A read is recorded
 * before its answer leaves, and refused (500) when its entry cannot be written. A change still listed in
 * AFTER_THE_CHANGE, or a call that stores nothing, is recorded after it answered; a failure is logged.
 */
export function auditTrail(s: Services): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (recorded.has(c)) return;
    const status = c.res.status;
    if (status < 200 || status >= 300) return;
    const route = handlerRoute(c);
    if (!auditAction(c.req.method, route)) return;
    const key = routeKey(c.req.method, route);
    const listed = AFTER_THE_CHANGE.has(key) || STORES_NOTHING.has(key);
    // A dry run writes no entry only where every change is recorded in its transaction: a route whose writes the
    // middleware records cannot skip them by running a dry run too.
    if (dryRuns.has(c) && !listed) return;
    const read = c.req.method === "GET" || READS_BY_POST.has(key);
    let entry: AuditInput | null = null;
    try {
      entry = await requestEntry(c, status, async (a) => (a.targetParam ? (handlerParam(c, a.targetParam) ?? null) : null) ?? (await createdId(c.res)));
      if (!entry) return;
      if (!read && !listed) {
        s.log.warn({ route, requestId: c.get("requestId") }, "audit log: a change recorded after it was made (the route did not record it in its transaction)");
      }
      let row: AuditRow;
      try {
        row = await insertAudit(s.sql, entry);
      } catch (err) {
        // Postgres refused the body (a data error): the entry is written without it, so the change is still recorded.
        // Only the insert is retried; a failure after it would write the entry twice.
        if (entry.changes === null || !String((err as { code?: unknown }).code ?? "").startsWith("22")) throw err;
        s.log.error({ err, requestId: c.get("requestId") }, "audit log: request body not storable, recorded without it");
        row = await insertAudit(s.sql, { ...entry, changes: { unrecordable: true } });
      }
      await emitWebhook(s.sql, row.tenant_id, "audit.recorded", toAuditEvent(row)).catch((err: unknown) => {
        s.log.error({ err, requestId: c.get("requestId") }, "audit log: the audit.recorded event could not be queued");
      });
    } catch (err) {
      s.log.error({ err, requestId: c.get("requestId") }, "audit log write failed");
      // A read not recorded does not leave: what it would send stays here.
      if (read) {
        await c.res.body?.cancel().catch(() => {});
        // Without the export's own headers (its file name): an error, not a file.
        c.res = undefined;
        c.res = c.json({ error: { code: ErrorCode.Internal, message: "the audit log could not record this read: try again" } }, 500);
      }
    }
  };
}

/**
 * Channel connections: an adapter's settings on a channel widget, its secrets (one JSON object encrypted with
 * SECRET_KEY, write-only in the API, never logged), and what the console shows about it. The switch is the widget's
 * pause: a connection is on while its widget is not paused.
 */
import { createHash, randomBytes } from "node:crypto";
import type { ChannelConnection, ChannelConnectionInput, ChannelField } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Config } from "../config.js";
import { liftStatementLimit, type Sql } from "../db/pool.js";
import type { WidgetRow } from "../db/store.js";
import { encrypt } from "../lib/crypto.js";
import { badRequest, conflictBecause } from "../lib/errors.js";
import { isUnreadable, readSecret, secretMoves } from "../lib/storedSecrets.js";
import { iso, isoOrNull } from "../lib/time.js";
import { requiredFor, type ActionResult, type ChannelAdapter, type Connection } from "./adapter.js";
import { adapterOf } from "./adapters/index.js";
import { hostAllowed, providerHosts, providerPolicyOf, type ProviderPolicy } from "./hosts.js";

export { hostAllowed, providerHosts, providerPolicyOf, type ProviderPolicy } from "./hosts.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
/** One connection taken out of the pool, outside a transaction. */
type Conn = import("postgres").ReservedSql<{}>;

export interface ConnectionRow {
  widget_id: string;
  tenant_id: string;
  provider: string;
  settings: Record<string, string | number | boolean | null>;
  secrets_enc: string | null;
  last_in_at: Date | null;
  last_out_at: Date | null;
  last_error: string | null;
  last_error_at: Date | null;
  /** The fingerprint of what this server last set at the provider (reachFingerprint); null: nothing yet. */
  registered: string | null;
  created_at: Date;
  updated_at: Date;
}

/** The address a provider calls for a channel widget. */
export const webhookUrlOf = (publicBaseUrl: string, widgetId: string) => `${publicBaseUrl.replace(/\/+$/, "")}/v1/channels/${encodeURIComponent(widgetId)}/webhook`;

/** Fields kept with the secrets: typed in once (secret) or made by the server and possibly replaced (generated). */
const isSecretField = (f: ChannelField) => f.kind === "secret" || f.kind === "generated";

/** Whether a secret or generated field's value is sent to the address of the url field `url` (absent `sentTo`: to every one). */
export const sentTo = (f: ChannelField, url: string) => (f.sentTo ? f.sentTo.includes(url) : true);

/** What reading and saving connections needs from the server's settings. */
export type ConnectionDeps = { key: Buffer; publicBaseUrl: string; allowPrivate: boolean; policy: ProviderPolicy; log?: Logger | undefined };
export const connectionDeps = (s: { secretsKey: Buffer; cfg: Config; log?: Logger }) => ({
  key: s.secretsKey,
  publicBaseUrl: s.cfg.PUBLIC_BASE_URL,
  allowPrivate: s.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS,
  policy: providerPolicyOf(s.cfg),
  ...(s.log ? { log: s.log } : {}),
});

export async function getConnection(sql: Tx | Conn, tenantId: string, widgetId: string): Promise<ConnectionRow | null> {
  const [row] = await sql<ConnectionRow[]>`SELECT * FROM channel_connections WHERE tenant_id = ${tenantId} AND widget_id = ${widgetId}`;
  return row ?? null;
}

/** A channel widget and its connection, by the widget id in the provider's call (an active tenant's only). */
export async function connectionForCall(sql: Tx, widgetId: string): Promise<{ widget: WidgetRow; conn: ConnectionRow } | null> {
  const [row] = await sql<(WidgetRow & { c: ConnectionRow })[]>`
    SELECT w.*, row_to_json(cc.*) AS c FROM widgets w
      JOIN tenants t ON t.id = w.tenant_id
      JOIN channel_connections cc ON cc.widget_id = w.id
    WHERE w.id = ${widgetId} AND w.kind = 'channel' AND t.status = 'active'`;
  if (!row) return null;
  const { c, ...widget } = row;
  return { widget: widget as WidgetRow, conn: reviveDates(c) };
}

/** row_to_json gives dates as strings. */
export function reviveDates(c: ConnectionRow): ConnectionRow {
  const d = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string));
  return { ...c, settings: c.settings ?? {}, last_in_at: d(c.last_in_at), last_out_at: d(c.last_out_at), last_error_at: d(c.last_error_at), created_at: d(c.created_at)!, updated_at: d(c.updated_at)! };
}

/** The saved secret fields, decrypted; null when they were saved under another SECRET_KEY. */
export function secretsOf(key: Buffer, row: Pick<ConnectionRow, "secrets_enc" | "widget_id" | "tenant_id" | "provider">, log?: Logger): Record<string, string> | null {
  if (!row.secrets_enc) return {};
  const text = readSecret(key, row.secrets_enc, { kind: "channel_connection", id: row.widget_id, tenantId: row.tenant_id, name: row.provider }, log);
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  } catch {
    return null;
  }
}

/** The settings with the adapter's defaults for fields not saved. */
export function settingsOf(adapter: ChannelAdapter, saved: ConnectionRow["settings"]): Connection["settings"] {
  const out: Connection["settings"] = {};
  for (const f of adapter.fields) {
    if (isSecretField(f)) continue;
    const v = saved[f.name];
    out[f.name] = v === undefined ? f.default : v;
  }
  return out;
}

/** The connection as an adapter uses it; null when its secrets cannot be read. */
export function resolveConnection(
  adapter: ChannelAdapter,
  row: ConnectionRow,
  deps: ConnectionDeps,
): Connection | null {
  const secrets = secretsOf(deps.key, row, deps.log);
  if (secrets === null) return null;
  return {
    widgetId: row.widget_id,
    tenantId: row.tenant_id,
    settings: settingsOf(adapter, row.settings ?? {}),
    secrets,
    webhookUrl: webhookUrlOf(deps.publicBaseUrl, row.widget_id),
    allowPrivate: deps.allowPrivate,
    hosts: providerHosts(adapter, deps.policy),
  };
}

/** Required fields without a value. */
export function missingFields(adapter: ChannelAdapter, settings: Connection["settings"], secrets: Record<string, string> | null): string[] {
  const also = new Set(requiredFor(adapter, settings));
  return adapter.fields
    .filter((f) => f.required || also.has(f.name))
    .filter((f) => {
      if (isSecretField(f)) return !secrets?.[f.name];
      if (f.kind === "readonly") return false;
      const v = settings[f.name];
      return v === null || v === undefined || v === "";
    })
    .map((f) => f.name);
}

/** Whether an address carries a user name or password (`https://user:pass@host`). */
function hasUserInfo(url: string): boolean {
  try {
    const u = new URL(url);
    return Boolean(u.username || u.password);
  } catch {
    return false;
  }
}

function checkValue(f: ChannelField, v: string | number | boolean | null, hosts: readonly string[] | null): string | number | boolean | null {
  if (v === null) return null;
  const bad = (why: string, reason = "channel_setting") => badRequest("invalid settings", [{ path: `settings.${f.name}`, message: why, code: "custom", reason }]);
  switch (f.kind) {
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw bad("a number of 0 or more");
      return v;
    case "boolean":
      if (typeof v !== "boolean") throw bad("true or false");
      return v;
    case "choice":
      if (typeof v !== "string" || !f.options?.includes(v)) throw bad(`one of ${f.options?.join(", ")}`);
      return v;
    case "url":
      if (typeof v !== "string" || !/^https?:\/\/[^\s/]+\S*$/.test(v)) throw bad("an http:// or https:// address");
      // A user name or password in the address: no call could be made with it (fetch refuses one), and a secret has
      // a field of its own, sent only where it was saved for.
      if (hasUserInfo(v)) throw bad("an address without a user name or password: a secret goes in its own field", "channel_credentials");
      // In production: https:// to the provider's own host, or one the server's operator listed (CHANNEL_PROVIDER_HOSTS).
      if (!hostAllowed(v, hosts)) {
        throw bad(
          `an https:// address of ${[...new Set([...(f.hosts ?? []), ...(hosts ?? [])])].join(", ") || "a host listed in CHANNEL_PROVIDER_HOSTS"} on the default port; another host or port needs the server's CHANNEL_PROVIDER_HOSTS`,
          "channel_host",
        );
      }
      return v.replace(/\/+$/, "");
    default:
      if (typeof v !== "string") throw bad("text");
      return v.trim();
  }
}

/**
 * Create or change a widget's connection. A secret sent replaces the saved one (null or "" clears it); one left out is
 * kept. Generated fields are made when missing (or when the provider changes, or a secret in their `renewWith` does) and
 * may be replaced with a value of the person's (a verify token already typed at the provider). A saved secret is only sent where it was saved for: an
 * address field moved to another origin clears every secret sent to it (the field's `sentTo`) that this change does not
 * send again, each on its own (a generated one is made again). In production an address must be https:// to the
 * provider's own host or one of CHANNEL_PROVIDER_HOSTS (400 `channel_host`). Run it in a transaction: the saved row is
 * read under its lock, so two saves of one channel follow each other; `before` is that row.
 */
export async function saveConnection(
  sql: Tx,
  key: Buffer,
  widget: Pick<WidgetRow, "id" | "tenant_id">,
  adapter: ChannelAdapter,
  input: ChannelConnectionInput,
  policy: ProviderPolicy,
  log?: Logger,
): Promise<{ row: ConnectionRow; before: ConnectionRow | null }> {
  const [before = null] = await sql<ConnectionRow[]>`SELECT * FROM channel_connections WHERE tenant_id = ${widget.tenant_id} AND widget_id = ${widget.id} FOR UPDATE`;
  const { settings, secrets } = await mergeConnection(before, key, adapter, input, policy, log);
  const sealed = Object.keys(secrets).length ? encrypt(key, JSON.stringify(secrets)) : null;
  // Another provider starts with nothing set at it.
  const [row] = await sql<ConnectionRow[]>`
    INSERT INTO channel_connections (widget_id, tenant_id, provider, settings, secrets_enc)
    VALUES (${widget.id}, ${widget.tenant_id}, ${input.provider}, ${sql.json(settings as never)}, ${sealed})
    ON CONFLICT (widget_id) DO UPDATE SET provider = EXCLUDED.provider, settings = EXCLUDED.settings,
      secrets_enc = EXCLUDED.secrets_enc, updated_at = now(),
      last_error = CASE WHEN channel_connections.provider = EXCLUDED.provider THEN channel_connections.last_error END,
      last_error_at = CASE WHEN channel_connections.provider = EXCLUDED.provider THEN channel_connections.last_error_at END,
      registered = CASE WHEN channel_connections.provider = EXCLUDED.provider THEN channel_connections.registered END
    RETURNING *`;
  // Another provider (1.0.55): the people of the old one are not this one's. An address there (a phone number) can be
  // another person's address here (a Telegram id with the same digits), so their threads go (their conversations stay,
  // in the Inbox): someone who writes on the new provider starts a thread of their own and never gets an earlier
  // person's conversations or copy.
  if (before && before.provider !== input.provider) {
    await liftStatementLimit(sql);
    await sql`DELETE FROM channel_threads WHERE tenant_id = ${widget.tenant_id} AND widget_id = ${widget.id}`;
  }
  return { row: row!, before };
}

/**
 * The connection a save would make (saveConnection's rules: checked values, secrets kept, cleared when their address
 * moves, generated ones made), without storing it: what «Test connection» and a test message try before a save.
 */
export async function previewConnection(
  sql: Tx,
  widget: Pick<WidgetRow, "id" | "tenant_id">,
  adapter: ChannelAdapter,
  input: Pick<ChannelConnectionInput, "settings" | "secrets">,
  deps: Parameters<typeof resolveConnection>[2],
): Promise<Connection> {
  const before = await getConnection(sql, widget.tenant_id, widget.id);
  const { settings, secrets } = await mergeConnection(before, deps.key, adapter, { provider: adapter.id, settings: input.settings, secrets: input.secrets }, deps.policy, deps.log);
  return {
    widgetId: widget.id,
    tenantId: widget.tenant_id,
    settings: settingsOf(adapter, settings),
    secrets,
    webhookUrl: webhookUrlOf(deps.publicBaseUrl, widget.id),
    allowPrivate: deps.allowPrivate,
    hosts: providerHosts(adapter, deps.policy),
  };
}

/** The settings and secrets `input` makes of the saved row `before` (saveConnection's rules). */
async function mergeConnection(
  before: ConnectionRow | null,
  key: Buffer,
  adapter: ChannelAdapter,
  input: ChannelConnectionInput,
  policy: ProviderPolicy,
  log?: Logger,
): Promise<{ settings: ConnectionRow["settings"]; secrets: Record<string, string> }> {
  const hosts = providerHosts(adapter, policy);
  const sameProvider = before?.provider === input.provider;
  const savedSettings = sameProvider ? (before?.settings ?? {}) : {};
  // Secrets saved under another key: those sent now replace them; the rest must be entered again.
  const secrets = (sameProvider && before ? secretsOf(key, before, log) : {}) ?? {};
  for (const name of Object.keys(input.settings)) {
    const f = adapter.fields.find((x) => x.name === name);
    if (!f || isSecretField(f) || f.kind === "readonly") throw badRequest("invalid settings", [{ path: `settings.${name}`, message: "not a setting of this channel", code: "custom", reason: "channel_setting" }]);
  }
  const settings: ConnectionRow["settings"] = {};
  for (const f of adapter.fields) {
    if (isSecretField(f)) continue;
    if (f.kind === "readonly") {
      // Learned at the provider (a bot's name): kept while the secrets that reach it stay.
      if (savedSettings[f.name] !== undefined) settings[f.name] = savedSettings[f.name]!;
      continue;
    }
    const sent = input.settings[f.name];
    if (sent !== undefined) settings[f.name] = checkValue(f, sent, hosts);
    else if (savedSettings[f.name] !== undefined) settings[f.name] = savedSettings[f.name]!;
  }
  const savedSecrets = { ...secrets };
  for (const [name, value] of Object.entries(input.secrets)) {
    const f = adapter.fields.find((x) => x.name === name);
    if (!f || !isSecretField(f)) throw badRequest("invalid secrets", [{ path: `secrets.${name}`, message: "not a secret of this channel", code: "custom", reason: "channel_secret" }]);
    if (value === null || value === "") delete secrets[name];
    else secrets[name] = value;
  }
  // A saved secret goes only where it was saved for. Each secret on its own: one sent to an address moved to another
  // origin is cleared unless this change sends it again (sending another secret, say the app secret, does not keep it).
  if (sameProvider) {
    const sentNow = new Set(Object.entries(input.secrets).filter(([, v]) => v).map(([n]) => n));
    for (const u of adapter.fields) {
      if (u.kind !== "url") continue;
      const was = (savedSettings[u.name] ?? u.default) as string | null;
      const now = (settings[u.name] ?? u.default) as string | null;
      if (!secretMoves(was, now)) continue;
      for (const f of adapter.fields) if (isSecretField(f) && sentTo(f, u.name) && !sentNow.has(f.name)) delete secrets[f.name];
    }
  }
  // A value that goes with a secret is made again with a new one (another bot: its old webhook secret no longer passes).
  for (const f of adapter.fields) {
    if (f.kind === "generated" && !input.secrets[f.name] && f.renewWith?.some((n) => secrets[n] !== savedSecrets[n])) delete secrets[f.name];
  }
  for (const f of adapter.fields) if (f.kind === "generated" && !secrets[f.name]) secrets[f.name] = randomBytes(24).toString("base64url");
  return { settings, secrets };
}

/**
 * Before a channel is switched on (its widget resumed): connected, with secrets this server reads and every required
 * field. 409 `not_connected`, `secret_unreadable` or `missing_fields` (with `fields`) otherwise.
 */
export async function assertChannelReady(sql: Tx, key: Buffer, widget: Pick<WidgetRow, "id" | "tenant_id">): Promise<void> {
  const row = await getConnection(sql, widget.tenant_id, widget.id);
  const adapter = row ? adapterOf(row.provider) : null;
  if (!row || !adapter) throw conflictBecause("connect the channel before switching it on: PUT /v1/admin/widgets/{id}/channel", "not_connected");
  const secrets = secretsOf(key, row);
  if (secrets === null) throw conflictBecause("the connection's secrets were saved under another SECRET_KEY: enter them again", "secret_unreadable");
  const missing = missingFields(adapter, settingsOf(adapter, row.settings ?? {}), secrets);
  if (missing.length) throw conflictBecause(`fill in ${missing.join(", ")} before switching the channel on`, "missing_fields", { fields: missing });
}

/**
 * Before channel widgets are deleted (one widget, or an assistant's): their connections whose adapter can take this
 * server's address off the provider, to do so once they are gone.
 */
export async function connectionsToUnregister(
  sql: Tx,
  tenantId: string,
  where: { widgetId: string } | { assistantId: string },
  deps: Parameters<typeof resolveConnection>[2],
): Promise<{ adapter: ChannelAdapter; conn: Connection }[]> {
  const rows = await sql<ConnectionRow[]>`
    SELECT cc.* FROM channel_connections cc JOIN widgets w ON w.id = cc.widget_id
    WHERE cc.tenant_id = ${tenantId} AND ${"widgetId" in where ? sql`w.id = ${where.widgetId}` : sql`w.assistant_id = ${where.assistantId}`}`;
  return rows.flatMap((row) => {
    const adapter = adapterOf(row.provider);
    const conn = adapter?.unregister ? resolveConnection(adapter, row, deps) : null;
    return adapter && conn ? [{ adapter, conn }] : [];
  });
}

/**
 * Take this server's address off providers a channel no longer uses (deleted, or moved to another provider): Telegram's
 * deleteWebhook. Best effort: failures are logged only.
 */
export async function unregisterAll(list: { adapter: ChannelAdapter; conn: Connection }[], log?: Logger): Promise<void> {
  await Promise.all(
    list.map(async ({ adapter, conn }) => {
      const r = await adapter.unregister!(conn, AbortSignal.timeout(15_000)).catch(() => null);
      if (!r?.ok) log?.warn({ widgetId: conn.widgetId, provider: adapter.id, code: r?.code ?? "failed" }, "a channel's address could not be removed at a provider it no longer uses");
    }),
  );
}

/** Read-only settings an adapter learned at the provider (a bot's user name), saved with the connection. */
export async function saveLearned(sql: Tx | Conn, widgetId: string, learned: Record<string, string | number | boolean | null>): Promise<void> {
  await sql`UPDATE channel_connections SET settings = settings || ${sql.json(learned as never)}, updated_at = now() WHERE widget_id = ${widgetId}`;
}

/** The kind of a line that never goes (1.0.59): that nothing is said of an unfinished answer was decided (cutLine, core.ts). Not among the outgoing texts. */
export const SILENT = "silent";

/**
 * For a `joined:` line `j` («X is answering you»): no reply of X's (kept or waiting) follows it before the next such line.
 * A line kept for the person's next message goes out only with a reply: one left without is withdrawn too. `besides`:
 * replies withdrawn in the same statement, which it still sees as kept.
 */
export const noReplyAfterJoined = (sql: Tx, besides?: ReturnType<Tx>) => sql`NOT EXISTS (
  SELECT 1 FROM channel_outbound r
  WHERE r.thread_id = j.thread_id AND r.kind = 'reply' AND r.state IN ('kept', 'waiting') AND r.seq > j.seq ${besides ? sql`AND r.id NOT IN (${besides})` : sql``}
    AND NOT EXISTS (SELECT 1 FROM channel_outbound n WHERE n.thread_id = j.thread_id AND n.source LIKE 'joined:%' AND n.seq > j.seq AND n.seq < r.seq))`;

/** A connection's last error that came from setting this server's address at the provider. */
const REGISTER_ERROR = "register: ";
/** A «Test connection» that failed, as the last error. */
export const CHECK_ERROR = "check: ";
/** What a last error was about: a register, a check, or a text to one person (every other writer). */
const errorAbout = (e: string | null) => (e === null ? null : e.startsWith(REGISTER_ERROR) ? "register" : e.startsWith(CHECK_ERROR) ? "check" : "send");

/**
 * What a provider's call, a check, a test or a send found. An error replaces the last one; a success (`error: null`)
 * clears it, except a register's: that one stays until a register works.
 */
export async function noteConnection(sql: Tx | Conn, widgetId: string, what: { in?: true; out?: true; error?: string | null }): Promise<void> {
  const keepRegister = sql`starts_with(coalesce(last_error, ''), ${REGISTER_ERROR})`;
  await sql`
    UPDATE channel_connections SET
      last_in_at = ${what.in ? sql`now()` : sql`last_in_at`},
      last_out_at = ${what.out ? sql`now()` : sql`last_out_at`},
      last_error = ${what.error ? what.error : what.error === null ? sql`CASE WHEN ${keepRegister} THEN last_error END` : sql`last_error`},
      last_error_at = ${what.error ? sql`now()` : what.error === null ? sql`CASE WHEN ${keepRegister} THEN last_error_at END` : sql`last_error_at`}
    WHERE widget_id = ${widgetId}`;
}

/**
 * A fingerprint of what the provider holds and calls with once this server's address is set there: the connection's
 * secrets and addresses (a token, the webhook secret, the API address) and this server's webhook address. A SHA-256
 * digest: the values cannot be read back from it. It changes when any of them does, PUBLIC_BASE_URL included.
 */
export function reachFingerprint(adapter: ChannelAdapter, conn: Pick<Connection, "settings" | "secrets" | "webhookUrl">): string {
  const parts = adapter.fields.filter((f) => isSecretField(f) || f.kind === "url").map((f) => [f.name, (isSecretField(f) ? conn.secrets[f.name] : conn.settings[f.name]) ?? null]);
  return createHash("sha256").update(JSON.stringify(["channel-register/1", conn.webhookUrl, parts])).digest("base64url");
}

/** Whether the provider holds this server's address for the connection as saved; null for an adapter that sets none. */
export const isRegistered = (adapter: ChannelAdapter, row: Pick<ConnectionRow, "registered">, conn: Pick<Connection, "settings" | "secrets" | "webhookUrl"> | null): boolean | null =>
  adapter.register ? !!conn && row.registered === reachFingerprint(adapter, conn) : null;

/**
 * Keeps what setting this server's address at the provider found. A success records the fingerprint of what the provider
 * now holds (`fp`, of the connection that was set) and clears the last error, as a check that works does. A failure is
 * the last error, and what the provider holds is no longer taken as known (a call that timed out may have landed).
 * Returns the connection as saved now, after a success: one that moved on meanwhile (a later save) is not what the
 * provider holds.
 */
export async function noteRegister(sql: Tx | Conn, widgetId: string, provider: string, r: { ok: boolean; code: string | null; detail: string | null }, fp: string): Promise<ConnectionRow | null> {
  if (!r.ok) {
    await sql`UPDATE channel_connections SET registered = NULL WHERE widget_id = ${widgetId} AND provider = ${provider}`;
    await noteConnection(sql, widgetId, { error: `${REGISTER_ERROR}${r.code ?? "refused"}: ${r.detail ?? ""}`.slice(0, 300) });
    return null;
  }
  const [row] = await sql<ConnectionRow[]>`
    UPDATE channel_connections SET registered = ${fp}, last_error = NULL, last_error_at = NULL
    WHERE widget_id = ${widgetId} AND provider = ${provider}
    RETURNING *`;
  return row ?? null;
}

/**
 * One register of a channel at a time, in every process (1.0.55): a lock of the channel's own, held while the provider
 * is called. `fn` reads and writes on the connection that holds it, and on no other; there is no transaction, so its
 * writes are seen at once. A process that stops in the middle lets the lock go with its connection.
 */
async function oneRegisterAtATime<T>(sql: Sql, widgetId: string, fn: (conn: Conn) => Promise<T>): Promise<T> {
  const conn = await sql.reserve();
  try {
    await conn`SELECT pg_advisory_lock(hashtextextended(${`channel-register:${widgetId}`}, 0))`;
    return await fn(conn);
  } finally {
    // Also when the lock's own statement failed: the time limit may stop it just as the lock is given, and a session keeps it.
    await conn`SELECT pg_advisory_unlock_all()`.catch(() => {});
    conn.release();
  }
}

/**
 * Sets this server's address at the provider with the connection as saved when the call's turn comes, and keeps what it
 * found. Registers of one channel follow each other (oneRegisterAtATime): each reads the saved connection only once the
 * one before has finished, so the provider applies them in the order the fingerprints are written. When the saved
 * connection moved on during the call, it is set again with the newer one (at most twice more). Left over: a call that
 * timed out here and still lands at the provider later (Telegram's getWebhookInfo does not return the secret, so this
 * cannot be seen); BotFather's /revoke makes the older token useless anyway.
 */
export async function registerConnection(sql: Sql, deps: ConnectionDeps, widget: Pick<WidgetRow, "id" | "tenant_id">, adapter: ChannelAdapter, signal: AbortSignal): Promise<ActionResult> {
  return oneRegisterAtATime(sql, widget.id, async (conn) => (await registerSaved(conn, deps, widget, adapter, signal, false)) ?? { ok: false, code: "not_connected", detail: null });
}

/**
 * Sets this server's address at the provider when the provider does not hold the saved connection's (never set, a token,
 * secret or address changed, a register failed, PUBLIC_BASE_URL moved), judged once the registers before it have
 * finished. Null when nothing was needed or possible.
 */
export async function registerIfStale(sql: Sql, deps: ConnectionDeps, widget: Pick<WidgetRow, "id" | "tenant_id">, signal: AbortSignal): Promise<ActionResult | null> {
  const row = await getConnection(sql, widget.tenant_id, widget.id);
  const adapter = row ? adapterOf(row.provider) : null;
  if (!row || !adapter?.register) return null;
  return oneRegisterAtATime(sql, widget.id, (conn) => registerSaved(conn, deps, widget, adapter, signal, true));
}

/** Under the channel's register lock: the saved connection now, registered (only when stale, with `onlyStale`). */
async function registerSaved(sql: Conn, deps: ConnectionDeps, widget: Pick<WidgetRow, "id" | "tenant_id">, adapter: ChannelAdapter, signal: AbortSignal, onlyStale: boolean): Promise<ActionResult | null> {
  const row = await getConnection(sql, widget.tenant_id, widget.id);
  // Deleted, or moved to another provider meanwhile: nothing of this adapter to set.
  if (!row || row.provider !== adapter.id) return onlyStale ? null : { ok: false, code: "not_connected", detail: "the channel's connection changed meanwhile" };
  let conn = resolveConnection(adapter, row, deps);
  if (!conn) return onlyStale ? null : { ok: false, code: "secret_unreadable", detail: "the connection's secrets were saved under another SECRET_KEY" };
  if (onlyStale && isRegistered(adapter, row, conn)) return null;
  for (let again = 0; ; again++) {
    const fp = reachFingerprint(adapter, conn);
    const r = await adapter.register!(conn, signal);
    if (r.ok && r.settings) await saveLearned(sql, widget.id, r.settings);
    const now = await noteRegister(sql, widget.id, adapter.id, r, fp);
    const next = now ? resolveConnection(adapter, now, deps) : null;
    if (!next || reachFingerprint(adapter, next) === fp || again === 2) return r;
    conn = next;
  }
}

/** Whether two connections hold the same settings and secrets. */
export function sameConnection(a: Pick<Connection, "settings" | "secrets">, b: Pick<Connection, "settings" | "secrets">): boolean {
  const sorted = (o: Record<string, unknown>) => JSON.stringify(Object.entries(o).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)));
  return sorted(a.settings) === sorted(b.settings) && sorted(a.secrets) === sorted(b.secrets);
}

/**
 * The connection for the admin API: secrets as set or not, and no generated value. A verify token can be what checks a
 * gateway's calls, and the simulator's signing secret plays incoming messages: they come only from generatedOf, behind a
 * call that asks again (POST …/channel/reveal).
 */
/** The generated values copied into the provider's console (`shown`), by field name. */
export const generatedOf = (adapter: ChannelAdapter, conn: Connection): Record<string, string> =>
  Object.fromEntries(adapter.fields.filter((f) => f.kind === "generated" && f.shown && conn.secrets[f.name]).map((f) => [f.name, conn.secrets[f.name]!]));

export async function toChannelConnection(
  sql: Tx,
  row: ConnectionRow,
  adapter: ChannelAdapter,
  widget: Pick<WidgetRow, "paused_at">,
  deps: { key: Buffer; publicBaseUrl: string },
): Promise<ChannelConnection> {
  const secrets = secretsOf(deps.key, row);
  const settings = settingsOf(adapter, row.settings ?? {});
  for (const f of adapter.fields) if (f.kind === "readonly") settings[f.name] = row.settings?.[f.name] ?? null;
  const [counts] = await sql<{ sent: string; kept: string; failed: string }[]>`
    SELECT count(*) FILTER (WHERE state = 'sent' AND sent_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS sent,
      count(*) FILTER (WHERE state = 'kept') AS kept, count(*) FILTER (WHERE state = 'failed') AS failed
    FROM channel_outbound WHERE widget_id = ${row.widget_id} AND tenant_id = ${row.tenant_id}`;
  return {
    widgetId: row.widget_id,
    provider: row.provider,
    enabled: !widget.paused_at,
    settings,
    secrets: Object.fromEntries(adapter.fields.filter((f) => f.kind === "secret").map((f) => [f.name, Boolean(secrets?.[f.name])])),
    secretsUnreadable: isUnreadable(deps.key, row.secrets_enc),
    webhookUrl: webhookUrlOf(deps.publicBaseUrl, row.widget_id),
    missing: missingFields(adapter, settings, secrets),
    status: {
      lastInAt: isoOrNull(row.last_in_at),
      lastOutAt: isoOrNull(row.last_out_at),
      lastError: row.last_error,
      lastErrorAt: isoOrNull(row.last_error_at),
      lastErrorAbout: errorAbout(row.last_error),
      sentThisMonth: Number(counts?.sent ?? 0),
      kept: Number(counts?.kept ?? 0),
      failed: Number(counts?.failed ?? 0),
    },
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

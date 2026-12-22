/**
 * A person erased on a channel (by chat command, or by the admin API and the console) stays erased (1.0.55): what stays
 * is a keyed hash of their address and the time, no content (channel_erasures, 8 days), and one writer at a time per
 * address, so nothing the provider delivers again, nor a press arriving while the erasure runs, brings them back.
 */
import { createHmac } from "node:crypto";
import type { Sql } from "postgres";
import type { Config } from "../config.js";
import { deriveKey } from "../lib/crypto.js";
import { DEDUPE_DAYS } from "./timing.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
type Keys = Pick<Config, "SECRET_KEY" | "SECRET_KEY_PREVIOUS">;

const KEYS = new WeakMap<object, Buffer[]>();
/** The keys: the current SECRET_KEY's first (it writes), then those of SECRET_KEY_PREVIOUS (they still match). */
const keysOf = (cfg: Keys): Buffer[] => {
  let keys = KEYS.get(cfg);
  if (!keys) KEYS.set(cfg, (keys = [cfg.SECRET_KEY, ...cfg.SECRET_KEY_PREVIOUS].map((secret) => deriveKey(secret, "channel-erasure"))));
  return keys;
};
const hashesOf = (cfg: Keys, widgetId: string, address: string): string[] =>
  keysOf(cfg).map((key) => createHmac("sha256", key).update(`${widgetId}\n${address.slice(0, 200)}`).digest("hex"));

/** One writer at a time for a person's address on a channel, until the transaction ends. */
export async function lockAddress(tx: Tx, widgetId: string, address: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`channel:${widgetId}\n${address.slice(0, 200)}`}, 0))`;
}

/** Record that the address was erased (or moved) now, with the current key. */
export async function keepErasure(tx: Tx, cfg: Keys, widget: { id: string; tenant_id: string }, address: string): Promise<void> {
  await tx`
    INSERT INTO channel_erasures (tenant_id, widget_id, address_hash) VALUES (${widget.tenant_id}, ${widget.id}, ${hashesOf(cfg, widget.id, address)[0]!})
    ON CONFLICT (widget_id, address_hash) DO UPDATE SET erased_at = now()`;
}

/** Whether the address was erased at or after `sentAt`: what it sent then is not taken again. */
export async function erasedSince(tx: Tx, cfg: Keys, widgetId: string, address: string, sentAt: Date): Promise<boolean> {
  const [row] = await tx`SELECT 1 FROM channel_erasures WHERE widget_id = ${widgetId} AND address_hash = ANY(${hashesOf(cfg, widgetId, address)}) AND erased_at >= ${sentAt}`;
  return !!row;
}

/**
 * The erasure records still kept, and when the newest of them ends: each matches only while the key that wrote it is
 * SECRET_KEY or listed in SECRET_KEY_PREVIOUS, so after a rotation the former key stays until then (rotate-secrets).
 */
export async function erasuresKept(sql: Sql): Promise<{ count: number; until: Date | null }> {
  const [table] = await sql<{ ok: boolean }[]>`SELECT to_regclass('channel_erasures') IS NOT NULL AS ok`;
  if (!table?.ok) return { count: 0, until: null };
  const [r] = await sql<{ count: number; newest: Date | null }[]>`
    SELECT count(*)::int AS count, max(erased_at) AS newest FROM channel_erasures WHERE erased_at > now() - make_interval(days => ${DEDUPE_DAYS})`;
  return { count: r?.count ?? 0, until: r?.newest ? new Date(r.newest.getTime() + DEDUPE_DAYS * 86_400_000) : null };
}

/**
 * Stored secrets: re-encrypting them with the current SECRET_KEY (rotation), moving every value once to the
 * format bound to its place, the way back for an older version, and the secrets no configured key reads.
 *
 * Rotation: run it after moving the old key to SECRET_KEY_PREVIOUS; once it reports nothing left under an
 * old key, SECRET_KEY_PREVIOUS can be removed.
 */
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { isCurrent, isOldSalt, isUnbound, oldSaltKey, readUnbound, refuseUnbound, seal, sealUnbound, SecretOpenError, unboundReadable, unseal, type SecretPlace, type SecretProblem } from "../lib/crypto.js";
import { withMaintenanceLock } from "../lib/maintenance.js";
import { ENCRYPTED_COLUMNS, warnUnreadable, type SecretKind } from "../lib/storedSecrets.js";

export type { SecretKind };

type Column = (typeof ENCRYPTED_COLUMNS)[number];
const placeIn = (c: Column, id: string): SecretPlace => ({ slot: c.slot, id });
/** The columns whose unreadable values are listed (not an authenticator being set up). */
const LISTED = ENCRYPTED_COLUMNS.filter((c) => !("listed" in c) || c.listed !== false);

/** Why the value does not open at its place, or null when it does. */
function problemAt(key: Buffer, c: Column, id: string, value: string): SecretProblem | null {
  try {
    unseal(key, placeIn(c, id), value);
    return null;
  } catch (err) {
    if (err instanceof SecretOpenError) return err.problem;
    throw err;
  }
}

/** A stored secret no configured key reads: saved under another SECRET_KEY. */
export interface UnreadableSecret {
  kind: SecretKind;
  id: string;
  tenantId: string;
  /** What the console calls it (a webhook: its description, else its host). */
  name: string;
}

const hostOf = (address: string | null) => {
  try {
    return address ? new URL(address).host : "";
  } catch {
    return "";
  }
};

async function scan(sql: Sql, key: Buffer, tenantId?: string): Promise<(UnreadableSecret & { value: string; problem: SecretProblem })[]> {
  const parts = LISTED.map(
    (c) => sql`
      SELECT ${c.table}::text AS tbl, ${c.column}::text AS col, ${sql(c.id)}::text AS id, tenant_id, ${sql(c.name)}::text AS name,
        ${"host" in c ? sql`${sql(c.host)}::text` : sql`NULL::text`} AS address, ${sql(c.column)} AS value
      FROM ${sql(c.table)} WHERE ${sql(c.column)} IS NOT NULL ${tenantId ? sql`AND tenant_id = ${tenantId}` : sql``}`,
  );
  const rows = await sql<{ tbl: string; col: string; id: string; tenant_id: string; name: string | null; address: string | null; value: string }[]>`${parts.reduce((a, b) => sql`${a} UNION ALL ${b}`)}`;
  const out: (UnreadableSecret & { value: string; problem: SecretProblem })[] = [];
  for (const r of rows) {
    const c = LISTED.find((x) => x.table === r.tbl && x.column === r.col)!;
    const problem = problemAt(key, c, r.id, r.value);
    if (problem) out.push({ kind: c.kind, id: r.id, tenantId: r.tenant_id, name: r.name?.trim() || hostOf(r.address), value: r.value, problem });
  }
  return out;
}

/** The stored secrets of a tenant (or of every tenant) that do not open with a configured key at their place. */
export async function unreadableSecrets(sql: Sql, key: Buffer, tenantId?: string): Promise<UnreadableSecret[]> {
  return (await scan(sql, key, tenantId)).map((x) => ({ kind: x.kind, id: x.id, tenantId: x.tenantId, name: x.name }));
}

/** Logs every stored secret that does not open here, once each (at start, after a restore under another key). */
export async function logUnreadableSecrets(sql: Sql, key: Buffer, log: Pick<Logger, "warn">): Promise<number> {
  const found = await scan(sql, key);
  for (const x of found) warnUnreadable(x.value, { kind: x.kind, id: x.id, tenantId: x.tenantId, name: x.name }, log, x.problem);
  return found.length;
}

// ---------------------------------------------------------------------------
// Rewriting stored values
// ---------------------------------------------------------------------------

/** Rows per transaction when stored values are rewritten. */
const BATCH = 200;

/**
 * Goes through a column's stored values in id order, a transaction per batch of rows locked in that order (as other
 * changes of many rows do: no deadlock with them), and writes what `next` returns for a value (undefined: unchanged).
 * A stop part way keeps the batches done, and a run again goes on from what is left. `unbound`: only values in the
 * format before binding. Returns how many values it read and changed.
 */
async function rewriteColumn(
  sql: Sql,
  c: Column,
  next: (id: string, value: string) => string | undefined,
  opts: { unbound?: boolean; dryRun?: boolean } = {},
): Promise<{ total: number; changed: number }> {
  let total = 0;
  let changed = 0;
  let after: string | null = null;
  for (;;) {
    const from: string | null = after;
    const batch = await sql.begin(async (tx) => {
      const rows = await tx<{ id: string; value: string }[]>`
        SELECT ${tx(c.id)}::text AS id, ${tx(c.column)} AS value FROM ${tx(c.table)}
        WHERE ${tx(c.column)} IS NOT NULL ${opts.unbound ? tx`AND ${tx(c.column)} LIKE 'v1.%'` : tx``} ${from === null ? tx`` : tx`AND ${tx(c.id)} > ${from}`}
        ORDER BY ${tx(c.id)} LIMIT ${BATCH} ${opts.dryRun ? tx`` : tx`FOR UPDATE`}`;
      for (const r of rows) {
        const value = next(r.id, r.value);
        if (value === undefined) continue;
        changed++;
        if (!opts.dryRun) await tx`UPDATE ${tx(c.table)} SET ${tx(c.column)} = ${value} WHERE ${tx(c.id)} = ${r.id}`;
      }
      return rows;
    });
    total += batch.length;
    if (batch.length < BATCH) return { total, changed };
    after = batch.at(-1)!.id;
  }
}

/** The text of a stored value at its place in any format, for moving it; null when no configured key opens it there. */
function openToMove(key: Buffer, c: Column, id: string, value: string): string | null {
  try {
    return unseal(key, placeIn(c, id), value, { unbound: "allow" });
  } catch (err) {
    if (err instanceof SecretOpenError) return null;
    throw err;
  }
}

export interface RotationReport {
  table: string;
  column: string;
  total: number;
  rotated: number;
  /** Values no configured key can decrypt (left unchanged). */
  unreadable: number;
}

/**
 * Re-encrypts every stored secret that is not bound and under the current SECRET_KEY: a value of an older key, of
 * the old salt or of the format before binding is written again with the current key, bound to its place.
 */
export async function rotateSecrets(sql: Sql, key: Buffer, opts: { dryRun?: boolean } = {}): Promise<RotationReport[]> {
  const out: RotationReport[] = [];
  for (const c of ENCRYPTED_COLUMNS) {
    let unreadable = 0;
    const { total, changed } = await rewriteColumn(
      sql,
      c,
      (id, value) => {
        if (isCurrent(key, value)) return undefined;
        const plain = openToMove(key, c, id, value);
        if (plain === null) {
          unreadable++;
          return undefined;
        }
        return seal(key, placeIn(c, id), plain);
      },
      opts,
    );
    out.push({ table: c.table, column: c.column, total, rotated: changed, unreadable });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The move to the format bound to each value's place, and back
// ---------------------------------------------------------------------------

/**
 * Stored secrets written by versions before this one (format v1: not bound to their place) move to the bound
 * format once, by every server, 10 minutes after it starts and every minute after that until none is left, once
 * no server of an earlier version can still read the database:
 * - such a server cannot read a moved value, so nothing moves while one is connected (a rolling update, or a
 *   rollout that is stuck): servers before 1.0.45 name their connections "postgres.js", later ones before this
 *   version "m-ai-a", this version APP_NAME (db/pool.ts);
 * - the 10 minutes outlast upgrade.sh's automatic rollback (3 minutes at most) and Helm's --atomic (5 minutes by
 *   default), so a failed upgrade goes back with nothing moved.
 * Once every value that a configured key reads is bound, the database records it (instance_settings
 * 'stored-secrets') and the servers read the earlier format no more. Going back to an earlier version:
 * `rotateSecrets.js --unbind` first (unbindStoredSecrets).
 */
export const SECRETS_MOVE_AFTER_MS = 10 * 60_000;
/** How often each server looks whether the move is due or done. */
export const SECRETS_STEP_MS = 60_000;

/** The connection names of servers before this version: before 1.0.45 the driver's default, then "m-ai-a". */
const OLDER_SERVER_APP_NAMES = ["postgres.js", "m-ai-a"];

/** Connections to this database of servers before this version. */
export async function olderServers(sql: Sql): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname = current_database() AND application_name = ANY(${OLDER_SERVER_APP_NAMES}) AND pid <> pg_backend_pid()`;
  return row?.n ?? 0;
}

/** The instance_settings key that records the move. */
const MOVED_KEY = "stored-secrets";

/** Whether this database's stored secrets have all been moved to the bound format. */
export async function storedSecretsBound(sql: Sql): Promise<boolean> {
  const [row] = await sql<{ bound: boolean }[]>`SELECT (value ? 'boundAt') AS bound FROM instance_settings WHERE key = ${MOVED_KEY}`;
  return row?.bound === true;
}

export interface SecretMove {
  table: string;
  column: string;
  moved: number;
  /** Values no configured key opens (left as they are). */
  unreadable: number;
}

/**
 * Re-encrypts every stored secret in the format before binding with the current key, bound to its place, in
 * batches of their own transactions (a stop part way keeps what moved; a run again goes on). Values no configured
 * key reads stay as they are. Then, when no value a configured key reads is left in that format, records that the
 * database's stored secrets are bound. Returns what moved, and whether it recorded the move.
 */
export async function bindStoredSecrets(sql: Sql, key: Buffer): Promise<{ moves: SecretMove[]; bound: boolean }> {
  const moves: SecretMove[] = [];
  for (const c of ENCRYPTED_COLUMNS) {
    let unreadable = 0;
    const { changed } = await rewriteColumn(
      sql,
      c,
      (id, value) => {
        const plain = openToMove(key, c, id, value);
        if (plain === null) {
          unreadable++;
          return undefined;
        }
        return seal(key, placeIn(c, id), plain);
      },
      { unbound: true },
    );
    moves.push({ table: c.table, column: c.column, moved: changed, unreadable });
  }
  if ((await unboundLeft(sql, key)).readable) return { moves, bound: false };
  await sql`
    INSERT INTO instance_settings (key, value, updated_at) VALUES (${MOVED_KEY}, jsonb_build_object('boundAt', now()), now())
    ON CONFLICT (key) DO UPDATE SET value = instance_settings.value || jsonb_build_object('boundAt', now()), updated_at = now()`;
  return { moves, bound: true };
}

/** Stored values still in the format before binding: how many a configured key reads, and of those how many use the key of servers before 1.0.45. */
export async function unboundLeft(sql: Sql, key: Buffer): Promise<{ readable: number; oldSalt: number; unreadable: number }> {
  const left = { readable: 0, oldSalt: 0, unreadable: 0 };
  for (const c of ENCRYPTED_COLUMNS) {
    const rows = await sql<{ id: string; value: string }[]>`
      SELECT ${sql(c.id)}::text AS id, ${sql(c.column)} AS value FROM ${sql(c.table)} WHERE ${sql(c.column)} LIKE 'v1.%'`;
    for (const r of rows) {
      if (openToMove(key, c, r.id, r.value) === null) left.unreadable++;
      else {
        left.readable++;
        if (isOldSalt(key, r.value)) left.oldSalt++;
      }
    }
  }
  return left;
}

/**
 * The way back to a version before this one: in one transaction, every stored secret a configured key opens is
 * written again in the format before binding with the current key (`oldSalt`: under the salt of servers before
 * 1.0.45, for going back to one of those), and the record of the move is removed. Run it with no server of this
 * version running: a running one reads the earlier format no more. Values that do not open stay as they are.
 */
export async function unbindStoredSecrets(sql: Sql, key: Buffer, opts: { oldSalt?: boolean } = {}): Promise<SecretMove[]> {
  const target = opts.oldSalt ? oldSaltKey(key) : key;
  if (!target) throw new Error("this key has no old-salt key: derive it with deriveKey");
  const moves = await sql.begin(async (tx) => {
    const out: SecretMove[] = [];
    for (const c of ENCRYPTED_COLUMNS) {
      // In id order, as in rewriteColumn: no deadlock with a change that takes many rows.
      const rows = await tx<{ id: string; value: string }[]>`
        SELECT ${tx(c.id)}::text AS id, ${tx(c.column)} AS value FROM ${tx(c.table)} WHERE ${tx(c.column)} IS NOT NULL ORDER BY ${tx(c.id)} FOR UPDATE`;
      let moved = 0;
      let unreadable = 0;
      for (const r of rows) {
        // Already readable by the target version: unbound, and under the old salt when that is the target.
        if (isUnbound(r.value) && (!opts.oldSalt || isOldSalt(key, r.value))) continue;
        const plain = openToMove(key, c, r.id, r.value);
        if (plain === null) {
          unreadable++;
          continue;
        }
        await tx`UPDATE ${tx(c.table)} SET ${tx(c.column)} = ${sealUnbound(target, plain)} WHERE ${tx(c.id)} = ${r.id}`;
        moved++;
      }
      out.push({ table: c.table, column: c.column, moved, unreadable });
    }
    await tx`DELETE FROM instance_settings WHERE key = ${MOVED_KEY}`;
    return out;
  });
  readUnbound(key);
  return moves;
}

/**
 * At start, on every server: a database whose stored secrets are all bound is read only in the bound format from
 * now on. Otherwise the values still in the earlier format are reported, those of servers before 1.0.45 apart:
 * they stay readable, the key of the old salt included, until they move (storedSecretsStep). Then every stored
 * secret that does not open is logged (logUnreadableSecrets).
 */
export async function checkStoredSecrets(sql: Sql, key: Buffer, log: Pick<Logger, "info" | "warn">): Promise<void> {
  if (await storedSecretsBound(sql)) refuseUnbound(key);
  else {
    const left = await unboundLeft(sql, key);
    if (left.readable) {
      log.info(
        { stored: left.readable, ...(left.oldSalt ? { oldSalt: left.oldSalt } : {}) },
        left.oldSalt
          ? "stored secrets of an earlier version, some under the key of servers before 1.0.45: both stay readable until they move to the current format, 10 minutes after start once no earlier server uses the database"
          : "stored secrets of an earlier version: they stay readable until they move to the current format, 10 minutes after start once no earlier server uses the database",
      );
    }
  }
  await logUnreadableSecrets(sql, key, log);
}

/**
 * The periodic step (see SECRETS_MOVE_AFTER_MS), on every server: reads the earlier format no more once the
 * database records the move; else, once the move is due and no earlier server is connected, moves the values (one
 * server at a time), says once why it waits, and does nothing more once the move is recorded.
 */
export function storedSecretsStep(sql: Sql, key: Buffer, log: Pick<Logger, "info" | "warn">, opts: { moveAfterMs?: number } = {}): () => Promise<void> {
  const due = Date.now() + (opts.moveAfterMs ?? SECRETS_MOVE_AFTER_MS);
  let told = false;
  return async () => {
    if (!unboundReadable(key)) return;
    if (await storedSecretsBound(sql)) {
      refuseUnbound(key);
      return;
    }
    if (Date.now() < due) return;
    const older = await olderServers(sql);
    if (older) {
      if (!told) log.info({ connections: older }, "stored secrets keep the format of earlier versions while a server of an earlier version uses the database");
      told = true;
      return;
    }
    const done = await withMaintenanceLock(sql, "stored-secrets", (db) => bindStoredSecrets(db, key));
    if (!done) return;
    const moved = done.moves.reduce((n, m) => n + m.moved, 0);
    if (moved) {
      log.warn(
        { moved },
        "stored secrets moved to the current format, which earlier versions cannot read: to go back to one, stop this server, then run node dist/cli/rotateSecrets.js --unbind with this version (upgrade.sh does both)",
      );
    }
    if (done.bound) refuseUnbound(key);
  };
}

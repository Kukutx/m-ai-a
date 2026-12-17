/**
 * The audit log's chain (1.0.55): each organization's entries are linked in the order they were written, so a change
 * to any of them shows. An entry carries its place (`chain_seq`), the hash of the entry before it (`prev_hash`) and its
 * own `hash`, SHA-256 over every value it stores (entryHash). `audit_chains` holds one row per organization: where its
 * chain starts (the anchor), its newest entry (the head: an entry is added under this row's lock, so entries written
 * at the same moment still form one line) and how far retention has removed its oldest entries.
 *
 * Entries written before the chain began are left as they are: the anchor records how many there were, the newest
 * one's id and a digest of them, and the check compares them as long as retention has removed none of them.
 *
 * What the chain shows: a changed entry, an entry removed (from the middle, the start or the end) other than by
 * retention, which records what it removed in the chain itself, and an entry written outside it. Whoever can write the
 * database can also rewrite the chain from some entry on; the head the check prints, kept somewhere else, shows that.
 */
import { createHash } from "node:crypto";
import type { TransactionSql } from "postgres";
import type { Sql } from "../db/pool.js";

type Tx = Sql | TransactionSql<{}>;

/** Starts every hashed text: a later format gets another name, and entries keep the one they were written with. */
const FORMAT = "m-ai-a audit chain 1";

export const isTransaction = (sql: Tx): sql is TransactionSql<{}> => typeof (sql as { savepoint?: unknown }).savepoint === "function";

/** Runs `work` in the caller's transaction, or in a new one. */
export const inTransaction = <T>(sql: Tx, work: (tx: TransactionSql<{}>) => Promise<T>): Promise<T> =>
  isTransaction(sql) ? work(sql) : (sql.begin(work) as unknown as Promise<T>);

/** JSON with every object's keys in order, at every depth: the same value always gives the same text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const o = value as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

/** A timestamp as the chain writes it: milliseconds from the clock, microseconds always 000. */
const microsText = (d: Date): string => `${d.toISOString().slice(0, -1)}000Z`;

function fieldText(name: string, v: unknown): string {
  if (v instanceof Date) return microsText(v);
  if (typeof v === "object") return canonicalJson(v);
  if (typeof v === "string" || typeof v === "number" || typeof v === "bigint" || typeof v === "boolean") return String(v);
  throw new Error(`audit chain: the column ${name} holds a ${typeof v}`);
}

/**
 * An entry's stored values as one text: every column but `hash`, those without a value left out (a column added later
 * changes no earlier entry), in name order. Timestamps with microseconds, numbers as digits (a bigint column reads
 * back as text), JSON with its keys in order. The same text whether built from the values written or read back.
 */
export function entryText(row: Record<string, unknown>): string {
  const fields: [string, string][] = [];
  for (const name of Object.keys(row).sort()) {
    const v = row[name];
    if (name === "hash" || v === null || v === undefined) continue;
    fields.push([name, fieldText(name, v)]);
  }
  return JSON.stringify(fields);
}

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** The hash an entry carries: over its values, `chain_seq` and `prev_hash` (the entry before it) included. */
export const entryHash = (row: Record<string, unknown>): string => sha256(`${FORMAT}\n${entryText(row)}`);

export interface ChainRow {
  tenant_id: string;
  started_at: Date | string;
  legacy_count: string | number;
  legacy_last_id: string | null;
  legacy_digest: string | null;
  legacy_purged: string | number;
  anchor_hash: string;
  head_seq: string | number;
  head_hash: string;
  purged_seq: string | number;
  purged_hash: string | null;
}

/** What the anchor records, as hashed: the organization, when its chain began, and the entries from before. */
const anchorHash = (a: Pick<ChainRow, "tenant_id" | "started_at" | "legacy_count" | "legacy_last_id" | "legacy_digest">): string =>
  sha256(
    `${FORMAT} anchor\n${entryText({ tenant_id: a.tenant_id, started_at: a.started_at, legacy_count: a.legacy_count, legacy_last_id: a.legacy_last_id, legacy_digest: a.legacy_digest })}`,
  );

let lastAt = 0;
/** The time of a new entry: the clock's millisecond, never the same twice in this process (entries sort as written). */
export function nextAt(): Date {
  const now = Date.now();
  lastAt = now > lastAt ? now : lastAt + 1;
  return new Date(lastAt);
}

/**
 * Entries of one organization, oldest first, with `at` as Postgres keeps it, in microseconds (`2026-12-17T15:04:05.123456Z`),
 * whatever the driver makes of dates.
 */
async function* entries(sql: Tx, tenantId: string, which: "chained" | "before", upTo?: number): AsyncGenerator<Record<string, unknown>> {
  let after: string | number | null = null;
  for (;;) {
    const rows: Record<string, unknown>[] =
      which === "chained"
        ? await sql`
            SELECT a.*, to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_text FROM audit_log a
            WHERE a.tenant_id = ${tenantId} AND a.chain_seq IS NOT NULL
              ${after === null ? sql`` : sql`AND a.chain_seq > ${Number(after)}`} ${upTo === undefined ? sql`` : sql`AND a.chain_seq <= ${upTo}`}
            ORDER BY a.chain_seq LIMIT 500`
        : await sql`
            SELECT a.*, to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_text FROM audit_log a
            WHERE a.tenant_id = ${tenantId} AND a.chain_seq IS NULL ${after === null ? sql`` : sql`AND a.id > ${after as string}`}
            ORDER BY a.id LIMIT 500`;
    for (const r of rows) {
      const { at_text, ...row } = r;
      yield { ...row, at: at_text };
    }
    if (rows.length < 500) return;
    const last = rows[rows.length - 1]!;
    after = (which === "chained" ? last.chain_seq : last.id) as string | number;
  }
}

/** How many entries of an organization were written before its chain began, the newest one's id, and their digest. */
async function before(sql: Tx, tenantId: string, upToId?: string | null): Promise<{ count: number; lastId: string | null; digest: string | null; ids: string[] }> {
  const h = createHash("sha256").update(`${FORMAT} before\n`, "utf8");
  let count = 0;
  let lastId: string | null = null;
  const ids: string[] = [];
  for await (const row of entries(sql, tenantId, "before")) {
    const id = row.id as string;
    if (upToId !== undefined && (upToId === null || id > upToId)) {
      ids.push(id);
      continue;
    }
    h.update(`${entryText(row)}\n`, "utf8");
    count++;
    lastId = id;
  }
  return { count, lastId, digest: count ? h.digest("hex") : null, ids };
}

/**
 * The organization's chain, locked until the transaction ends: entries are added one at a time. The first entry since
 * the chain began records the anchor (the entries written before it are read once, for their digest).
 */
export async function lockChain(tx: TransactionSql<{}>, tenantId: string): Promise<ChainRow> {
  const [found] = await tx<ChainRow[]>`SELECT * FROM audit_chains WHERE tenant_id = ${tenantId} FOR UPDATE`;
  if (found) return found;
  const b = await before(tx, tenantId);
  const anchor = { tenant_id: tenantId, started_at: nextAt(), legacy_count: b.count, legacy_last_id: b.lastId, legacy_digest: b.digest };
  const hash = anchorHash(anchor);
  // Two first entries at once: the second waits for the first's row, and uses it.
  await tx`
    INSERT INTO audit_chains (tenant_id, started_at, legacy_count, legacy_last_id, legacy_digest, anchor_hash, head_seq, head_hash)
    VALUES (${tenantId}, ${anchor.started_at}, ${b.count}, ${b.lastId}, ${b.digest}, ${hash}, 0, ${hash})
    ON CONFLICT (tenant_id) DO NOTHING`;
  const [row] = await tx<ChainRow[]>`SELECT * FROM audit_chains WHERE tenant_id = ${tenantId} FOR UPDATE`;
  return row!;
}

/** The place and the link of the next entry; `advance` moves the head once it is written. */
export const nextLink = (chain: ChainRow) => ({ chain_seq: Number(chain.head_seq) + 1, prev_hash: chain.head_hash });

export async function advanceHead(tx: TransactionSql<{}>, tenantId: string, seq: number, hash: string): Promise<void> {
  await tx`UPDATE audit_chains SET head_seq = ${seq}, head_hash = ${hash} WHERE tenant_id = ${tenantId}`;
}

/** Why a chain does not hold, at its first problem, oldest first. */
export type ChainProblemCode =
  | "anchor_missing"
  | "anchor_changed"
  | "before_missing"
  | "before_changed"
  | "outside_chain"
  | "entry_missing"
  | "link_broken"
  | "entry_changed"
  | "newest_missing"
  | "removal_unrecorded";

export interface ChainProblem {
  code: ChainProblemCode;
  /** The entry where the chain breaks; null when the problem is not one entry (the anchor, the entries before it). */
  entryId: string | null;
  seq: number | null;
  message: string;
}

export interface ChainReport {
  tenantId: string;
  /** Entries in the chain that were checked. */
  entries: number;
  /** Entries kept from before the chain began (not linked). */
  before: number;
  /** The newest entry, to keep elsewhere: a chain rewritten later no longer ends there. */
  head: { seq: number; hash: string } | null;
  problem: ChainProblem | null;
}

/** The action retention records in the chain when it removes entries; the check reads the newest one. */
export const REMOVAL_ACTION = "audit.purge";

/**
 * Checks one organization's chain in a snapshot (entries written meanwhile wait for the next check) and names the
 * first problem: the anchor, the entries from before it, entries written outside it, then each entry in order (its
 * place, its link to the one before, its own values), the newest entry, and what retention said it removed.
 */
export async function verifyChain(sql: Sql, tenantId: string): Promise<ChainReport> {
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    const [chain] = await tx<(ChainRow & { started_text: string })[]>`
      SELECT *, to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_text FROM audit_chains WHERE tenant_id = ${tenantId}`;
    const report: ChainReport = { tenantId, entries: 0, before: 0, head: null, problem: null };
    const fail = (code: ChainProblemCode, message: string, row?: Record<string, unknown>): ChainReport => {
      report.problem = { code, entryId: row ? (row.id as string) : null, seq: row?.chain_seq != null ? Number(row.chain_seq) : null, message };
      return report;
    };
    if (!chain) {
      const [first] = await tx<{ id: string; chain_seq: string }[]>`
        SELECT id, chain_seq FROM audit_log WHERE tenant_id = ${tenantId} AND chain_seq IS NOT NULL ORDER BY chain_seq LIMIT 1`;
      const [count] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${tenantId} AND chain_seq IS NULL`;
      report.before = count!.n;
      if (first) return fail("anchor_missing", "entries are linked but the record of where the chain starts is missing", first);
      return report;
    }
    if (anchorHash({ ...chain, started_at: chain.started_text }) !== chain.anchor_hash) {
      return fail("anchor_changed", "the record of where the chain starts was changed");
    }

    // Entries from before the chain: as many as the anchor says, less those retention removed; unchanged while none was.
    const b = await before(tx, tenantId, chain.legacy_last_id);
    report.before = b.count;
    const expected = Number(chain.legacy_count) - Number(chain.legacy_purged);
    if (b.count !== expected) {
      return fail("before_missing", `${expected} entries from before the chain should be kept, ${b.count} are`);
    }
    if (Number(chain.legacy_purged) === 0 && b.digest !== chain.legacy_digest) {
      return fail("before_changed", "an entry from before the chain was changed");
    }
    if (b.ids.length) {
      const [row] = await tx<Record<string, unknown>[]>`SELECT id, chain_seq FROM audit_log WHERE id = ${b.ids[0]!}`;
      return fail("outside_chain", "an entry was written outside the chain (by hand, or by an older version after a rollback)", row);
    }

    // The chain, from where retention stopped (or the anchor) to the head as it was when the check began.
    const purgedSeq = Number(chain.purged_seq);
    let wantSeq = purgedSeq + 1;
    let wantPrev = purgedSeq > 0 ? chain.purged_hash : chain.anchor_hash;
    let newestRemoval: Record<string, unknown> | null = null;
    for await (const row of entries(tx, tenantId, "chained", Number(chain.head_seq))) {
      const seq = Number(row.chain_seq);
      if (seq < wantSeq) return fail("removal_unrecorded", "an entry retention says it removed is still there", row);
      if (seq > wantSeq) {
        const what = seq - wantSeq === 1 ? `entry #${wantSeq} is` : `entries #${wantSeq}–#${seq - 1} are`;
        return fail("entry_missing", `${what} missing before this one`, row);
      }
      if (row.prev_hash !== wantPrev) return fail("link_broken", "this entry does not follow the one before it: one of them was changed", row);
      if (entryHash(row) !== row.hash) return fail("entry_changed", "this entry was changed after it was written", row);
      if (row.action === REMOVAL_ACTION && row.actor_type === "system") newestRemoval = row;
      report.entries++;
      wantSeq = seq + 1;
      wantPrev = row.hash as string;
    }
    if (wantSeq - 1 !== Number(chain.head_seq) || wantPrev !== chain.head_hash) {
      const lost = Number(chain.head_seq) - (wantSeq - 1);
      return fail("newest_missing", lost > 0 ? `the newest ${lost === 1 ? "entry is" : `${lost} entries are`} missing` : "the newest entry does not match the chain's head");
    }
    report.head = Number(chain.head_seq) > 0 ? { seq: Number(chain.head_seq), hash: chain.head_hash } : null;

    // What retention removed, as its own newest entry in the chain says.
    if (purgedSeq > 0 || Number(chain.legacy_purged) > 0) {
      const said = (newestRemoval?.changes ?? null) as { throughSeq?: unknown; throughHash?: unknown; beforeChainRemoved?: unknown } | null;
      if (!said || Number(said.throughSeq ?? 0) !== purgedSeq || (said.throughHash ?? null) !== chain.purged_hash || Number(said.beforeChainRemoved ?? 0) !== Number(chain.legacy_purged)) {
        return fail("removal_unrecorded", "entries were removed that no retention entry in the chain accounts for", newestRemoval ?? undefined);
      }
    }
    return report;
  }) as unknown as Promise<ChainReport>;
}

/** One line for people: what holds, or where it breaks. */
export function describeReport(r: ChainReport, name: string | null): string {
  const who = name ? `${name} (${r.tenantId})` : r.tenantId;
  const before = r.before ? `; ${r.before} ${r.before === 1 ? "entry" : "entries"} from before the chain, not linked` : "";
  if (r.problem) {
    const where = r.problem.entryId ? ` at entry ${r.problem.entryId}${r.problem.seq !== null ? ` (#${r.problem.seq})` : ""}` : "";
    return `${who}: BROKEN${where}: ${r.problem.message} [${r.problem.code}]`;
  }
  const head = r.head ? `, newest #${r.head.seq} ${r.head.hash}` : "";
  return `${who}: intact, ${r.entries} ${r.entries === 1 ? "entry" : "entries"} checked${head}${before}`;
}

/** Organizations that have audit entries or a chain. */
export async function chainTenants(sql: Sql): Promise<{ id: string; name: string | null }[]> {
  return sql<{ id: string; name: string | null }[]>`
    SELECT t.id, t.name FROM tenants t
    WHERE EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = t.id) OR EXISTS (SELECT 1 FROM audit_chains c WHERE c.tenant_id = t.id)
    ORDER BY t.created_at, t.id`;
}

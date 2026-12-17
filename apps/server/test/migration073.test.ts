/**
 * Migration 073: a row cannot point to a row of another organization. Each link between two tables that both have
 * tenant_id gets a key on (tenant_id, column); the tests below are generated from the schema's own keys, so each key
 * is tried on its own, by an update and by an insert. A database that already holds such a row stops the update with
 * nothing changed and a line that names deploy/check-tenant-links.sql. And a final state never turns back into a
 * waiting or running one, tried for each state of each table with one. Needs TEST_DATABASE_URL (the schema is dropped
 * and recreated); skipped otherwise.
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { DatabaseStartupError, prepareDatabase } from "../src/db/startup.js";
import { seedTenant } from "./fixtures/tenantRows.js";
import { checkedLinks, plant, runCheck, tenantLinks } from "./fixtures/tenantLinks.js";

const DB = process.env.TEST_DATABASE_URL;
const ADDED = "073_tenant_links.sql";

/**
 * The tables whose state has final values, with the seeded row of organization A (fixtures/tenantRows.ts). `open`:
 * the other values, which may follow each other and become final (a channel text that failed may be sent again).
 */
const FINAL: Record<string, { col: string; row: string; final: string[]; open: string[] }> = {
  runs: { col: "status", row: "ten_a_run", final: ["completed", "failed", "cancelled"], open: ["queued", "running"] },
  messages: { col: "status", row: "ten_a_answer", final: ["complete", "failed", "cancelled"], open: ["streaming"] },
  eval_runs: { col: "status", row: "ten_a_evrun", final: ["completed", "failed", "cancelled"], open: ["queued", "running"] },
  jobs: { col: "status", row: "ten_a_job", final: ["succeeded", "failed"], open: ["queued", "running"] },
  topic_reports: { col: "status", row: "ten_a_topics", final: ["completed", "failed"], open: ["queued", "running"] },
  channel_outbound: { col: "state", row: "ten_a_out", final: ["sent", "cancelled"], open: ["waiting", "failed", "kept"] },
  channel_inbound: { col: "state", row: "ten_a_in", final: ["asked", "posted", "late", "told", "paused", "dropped"], open: ["waiting", "held"] },
};
/** State columns with no final value: a source syncs again. */
const NO_FINAL = ["knowledge_sources.status"];

type Key = { name: string; child: string; col: string; parent: string; del: string; validated: boolean; nullCols: string[] | null };

/** The keys 073 adds, from the catalogue. */
async function tenantKeys(sql: Sql): Promise<Key[]> {
  return sql<Key[]>`
    SELECT c.conname AS name, c.conrelid::regclass::text AS child, a.attname AS col, c.confrelid::regclass::text AS parent,
      c.confdeltype AS del, c.convalidated AS validated,
      (SELECT array_agg(x.attname::text) FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attnum = ANY(c.confdelsetcols)) AS "nullCols"
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[2]
    WHERE c.contype = 'f' AND c.conname LIKE '%\\_tenant\\_fkey'
    ORDER BY 2, 3`;
}

const refused = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (err) {
    return err as { code?: string; constraint_name?: string };
  }
};

describe.skipIf(!DB)("migration 073: rows of one organization point only to rows of the same organization (postgres)", () => {
  let sql: Sql;
  let other: Sql;
  let before: string;

  beforeAll(async () => {
    sql = createSql(DB!, 1);
    other = createSql(DB!, 1);
    before = mkdtempSync(join(tmpdir(), "m-ai-a-073-"));
    for (const f of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f < ADDED)) copyFileSync(join(MIGRATIONS_DIR, f), join(before, f));
  });

  afterAll(async () => {
    await other?.end({ timeout: 5 });
    await sql?.end({ timeout: 5 });
    if (before) rmSync(before, { recursive: true, force: true });
  });

  /** The schema before 073 with organization A's rows everywhere and B's parents, then (unless `stop`) every migration. */
  const fresh = async (stop = false) => {
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql, before);
    await seedTenant(sql, "ten_a", true);
    await seedTenant(sql, "ten_b", false);
    if (!stop) await migrate(sql);
  };

  it("adds a validated key for every link the check script lists, with the link's own ON DELETE", { timeout: 120_000 }, async () => {
    await fresh(true);
    const links = await tenantLinks(sql);
    const old = await sql<{ link: string; del: string }[]>`
      SELECT c.conrelid::regclass::text || '.' || a.attname || ' -> ' || c.confrelid::regclass::text AS link, c.confdeltype AS del
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND cardinality(c.conkey) = 1`;
    const oldDel = new Map(old.map((o) => [o.link, o.del]));
    await migrate(sql);
    const keys = await tenantKeys(sql);
    expect(keys.map((k) => `${k.child}.${k.col} -> ${k.parent}`)).toEqual(links);
    expect([...checkedLinks()].sort()).toEqual(links);
    for (const k of keys) {
      const link = `${k.child}.${k.col} -> ${k.parent}`;
      expect(k.name, link).toBe(`${k.child}_${k.col}_tenant_fkey`);
      expect(k.validated, link).toBe(true);
      expect(k.del, link).toBe(oldDel.get(link));
      // SET NULL empties the link's column only, never tenant_id (NOT NULL).
      expect(k.nullCols, link).toEqual(k.del === "n" ? [k.col] : null);
    }
    expect(keys.filter((k) => k.del === "n").map((k) => k.name)).toEqual(["channel_threads_conversation_id_tenant_fkey", "conversations_assignee_id_tenant_fkey"]);
    // The one-column keys stay; each parent has its unique (tenant_id, id).
    expect((await tenantLinks(sql)).length).toBe(35);
    const unique = await sql<{ t: string }[]>`
      SELECT DISTINCT c.confrelid::regclass::text AS t FROM pg_constraint c WHERE c.conname LIKE '%\\_tenant\\_fkey'
      EXCEPT SELECT i.indrelid::regclass::text FROM pg_index i
      WHERE i.indisunique AND i.indpred IS NULL AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)) = '{id,tenant_id}'`;
    expect(unique).toEqual([]);
  });

  it("refuses, key by key, an update that points a row to another organization's row", async () => {
    await fresh();
    const keys = await tenantKeys(sql);
    expect(keys).toHaveLength(35);
    for (const k of keys) {
      const err = await refused(plant(sql, `${k.child}.${k.col} -> ${k.parent}`, "ten_a", "ten_b"));
      expect(err, k.name).toMatchObject({ code: "23503", constraint_name: k.name });
    }
    // Nothing moved: the check finds no row to fix.
    expect((await runCheck(sql)).at(-1)?.what_to_do).toBe("ready: no row to fix in the 35 links 073 keys");
  });

  it("refuses, key by key, an insert that points to another organization's row, and takes it with its own", { timeout: 180_000 }, async () => {
    await fresh();
    for (const k of await tenantKeys(sql)) {
      const cols = (
        await sql<{ c: string }[]>`
          SELECT attname AS c FROM pg_attribute WHERE attrelid = ${k.child}::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = '' ORDER BY attnum`
      ).map((r) => `"${r.c}"`);
      const list = cols.join(", ");
      await sql
        .begin(async (tx) => {
          const [row] = await tx.unsafe(`SELECT to_jsonb(c) AS j, c.ctid::text AS ctid FROM ${k.child} c WHERE tenant_id = 'ten_a' AND ${k.col} IS NOT NULL LIMIT 1`);
          expect(row, k.name).toBeTruthy();
          const insert = (j: unknown) => tx.unsafe(`INSERT INTO ${k.child} (${list}) SELECT ${list} FROM jsonb_populate_record(NULL::${k.child}, $1::jsonb)`, [j as string]);
          await tx.unsafe(`DELETE FROM ${k.child} WHERE ctid = $1::tid`, [row!.ctid]);
          // The same row again, with its own organization's parent: taken.
          await insert(row!.j);
          await tx.unsafe(`DELETE FROM ${k.child} WHERE tenant_id = 'ten_a' AND ${k.col} = $1`, [(row!.j as Record<string, string>)[k.col]!]);
          const [b] = await tx.unsafe(`SELECT id FROM ${k.parent} WHERE tenant_id = 'ten_b'`);
          const err = await refused(tx.savepoint(() => insert({ ...(row!.j as object), [k.col]: b!.id })));
          expect(err, k.name).toMatchObject({ code: "23503", constraint_name: k.name });
          throw new RolledBack();
        })
        .catch((e: unknown) => {
          if (!(e instanceof RolledBack)) throw e;
        });
    }
  });

  it("keeps each link's ON DELETE: a person's conversations lose their assignee, a thread its conversation, an organization goes whole", async () => {
    await fresh();
    await sql`DELETE FROM console_users WHERE id = 'ten_a_user'`;
    expect(await sql`SELECT assignee_id FROM conversations WHERE id = 'ten_a_conv'`).toEqual([{ assignee_id: null }]);
    await sql`DELETE FROM conversations WHERE id = 'ten_a_conv'`;
    expect(await sql`SELECT conversation_id, tenant_id FROM channel_threads WHERE id = 'ten_a_thr'`).toEqual([{ conversation_id: null, tenant_id: "ten_a" }]);
    expect(await sql`SELECT count(*)::int AS n FROM messages WHERE tenant_id = 'ten_a'`).toEqual([{ n: 0 }]);
    const linked = [...new Set((await tenantKeys(sql)).flatMap((k) => [k.child, k.parent]))];
    await sql`DELETE FROM tenants WHERE id = 'ten_a'`;
    for (const t of linked) expect(await sql.unsafe(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id = 'ten_a'`), t).toEqual([{ n: 0 }]);
  });

  it("stops on a row already linked to another organization: nothing changed, and the line names the check script", async () => {
    await fresh(true);
    await plant(sql, "chunks.document_id -> documents", "ten_a", "ten_b");
    const url = DB!;
    const failed = await prepareDatabase(sql, url, () => {}).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(DatabaseStartupError);
    expect((failed as DatabaseStartupError).message).toMatch(
      /^The database holds rows that point to a row of another organization, which this version refuses: nothing was changed\. List them with deploy\/check-tenant-links\.sql/,
    );
    expect((failed as DatabaseStartupError).detail).toContain('"chunks_document_id_tenant_fkey"');
    expect(await tenantKeys(sql)).toEqual([]);
    expect(await sql`SELECT version FROM schema_migrations WHERE version = ${ADDED}`).toEqual([]);
    expect(await sql`SELECT count(*)::int AS n FROM pg_indexes WHERE indexname LIKE '%\\_tenant\\_key'`).toEqual([{ n: 0 }]);
    // The script lists that row; once fixed, the update goes through.
    expect((await runCheck(sql)).map((l) => [l.link, l.row])).toEqual([
      ["chunks.document_id -> documents", "ten_a_chunk"],
      ["result", null],
    ]);
    await sql`UPDATE chunks SET document_id = 'ten_a_doc' WHERE id = 'ten_a_chunk'`;
    expect(await prepareDatabase(sql, url, () => {})).toContain(ADDED);
    expect(await tenantKeys(sql)).toHaveLength(35);
  });

  it("runs twice with the same result", async () => {
    await fresh();
    const once = await tenantKeys(sql);
    await sql.begin((tx) => tx.unsafe(readFileSync(join(MIGRATIONS_DIR, ADDED), "utf8")));
    expect(await tenantKeys(sql)).toEqual(once);
  });

  it("lets reads go on while it runs; writes wait for its commit", async () => {
    await fresh(true);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let applied!: () => void;
    const isApplied = new Promise<void>((r) => (applied = r));
    const run = sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(join(MIGRATIONS_DIR, ADDED), "utf8"));
      applied();
      await held;
    });
    await isApplied;
    // No lock that stops a read (ACCESS EXCLUSIVE), and a read of each table answers at once.
    const modes = await other<{ mode: string }[]>`
      SELECT DISTINCT l.mode FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.locktype = 'relation' AND l.granted AND l.pid <> pg_backend_pid() AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace`;
    expect(modes.map((m) => m.mode)).toContain("ShareRowExclusiveLock");
    expect(modes.map((m) => m.mode)).not.toContain("AccessExclusiveLock");
    await other.begin(async (t) => {
      await t`SET LOCAL statement_timeout = '2s'`;
      for (const table of ["messages", "runs", "conversations", "chunks", "documents"]) await t.unsafe(`SELECT count(*) FROM ${table}`);
    });
    // A write waits.
    const write = await other
      .begin(async (t) => {
        await t`SET LOCAL lock_timeout = '300ms'`;
        await t`UPDATE messages SET content = 'x' WHERE id = 'ten_a_msg'`;
      })
      .catch((e: { code?: string }) => e.code);
    expect(write).toBe("55P03");
    release();
    await run;
  });

  it("lets a question of a server still running finish (its message, then its run, its files and its conversation) while it waits", async () => {
    await fresh(true);
    const watch = createSql(DB!, 1);
    try {
      let wrote!: () => void;
      const written = new Promise<void>((r) => (wrote = r));
      let goOn!: () => void;
      const going = new Promise<void>((r) => (goOn = r));
      // The question's transaction (src/runs/ask.ts): its message first, then what follows once 073 waits for it.
      const question = other
        .begin(async (tx) => {
          await tx`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status) VALUES ('ten_a_q2', 'ten_a', 'ten_a_conv', 'user', 'Q', 'complete')`;
          wrote();
          await going;
          await tx`UPDATE attachments SET message_id = 'ten_a_q2' WHERE id = 'ten_a_file'`;
          await tx`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version)
                   VALUES ('ten_a_run2', 'ten_a', 'ten_a_conv', 'ten_a_wid', 'ten_a_q2', 'queued', 'default', 1)`;
          await tx`UPDATE conversations SET updated_at = now() WHERE id = 'ten_a_conv'`;
        })
        .then(
          () => "committed",
          (e: { code?: string }) => e.code,
        );
      await written;
      const update = migrate(sql).catch((e: { code?: string }) => e.code);
      for (let i = 0; i < 100 && !(await watch`SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND NOT granted`).length; i++) await new Promise((r) => setTimeout(r, 50));
      expect(await watch`SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND NOT granted`).toHaveLength(1);
      goOn();
      expect(await question).toBe("committed");
      expect(await update).toEqual([ADDED]);
      expect(await tenantKeys(sql)).toHaveLength(35);
      expect(await sql`SELECT user_message_id FROM runs WHERE id = 'ten_a_run2'`).toEqual([{ user_message_id: "ten_a_q2" }]);
    } finally {
      await watch.end({ timeout: 5 });
    }
  });
});

describe.skipIf(!DB)("migration 073: a final state never goes back (postgres)", () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = createSql(DB!, 1);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    await seedTenant(sql, "ten_a", true);
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("guards every state column of an organization's table that has final values, and only those", async () => {
    const columns = await sql<{ c: string }[]>`
      SELECT c.table_name || '.' || c.column_name AS c FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.column_name IN ('status', 'state') AND c.data_type = 'text'
        AND EXISTS (SELECT 1 FROM information_schema.columns t WHERE t.table_schema = 'public' AND t.table_name = c.table_name AND t.column_name = 'tenant_id')
      ORDER BY 1`;
    expect(columns.map((r) => r.c)).toEqual([...Object.entries(FINAL).map(([t, f]) => `${t}.${f.col}`), ...NO_FINAL].sort());
    const triggers = await sql<{ t: string; def: string }[]>`
      SELECT tgrelid::regclass::text AS t, pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE '%\\_final' ORDER BY 1`;
    expect(triggers.map((r) => r.t)).toEqual(Object.keys(FINAL).sort());
    // Each state a CHECK allows is in the lists, final or open.
    for (const [table, f] of Object.entries(FINAL)) {
      const [check] = await sql<{ d: string | null }[]>`
        SELECT string_agg(pg_get_constraintdef(oid), ' ') AS d FROM pg_constraint WHERE conrelid = ${table}::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE ${`%(${f.col} = ANY%`}`;
      const allowed = [...(check?.d ?? "").matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]);
      if (allowed.length) expect([...f.final, ...f.open].sort(), table).toEqual([...allowed].sort());
    }
  });

  for (const [table, f] of Object.entries(FINAL)) {
    it(`${table}: a final ${f.col} never turns back into an open one; final to final, open to anything and other columns stay free`, { timeout: 120_000 }, async () => {
      const set = (value: string) => sql.unsafe(`UPDATE ${table} SET ${f.col} = $1 WHERE id = $2 RETURNING ${f.col} AS v`, [value, f.row]);
      const now = async () => (await sql.unsafe(`SELECT ${f.col} AS v FROM ${table} WHERE id = $1`, [f.row]))[0]!.v as string;
      // Puts the row in a state with its triggers off, as a test's own starting point.
      const start = (value: string) =>
        sql.begin(async (tx) => {
          await tx`SET LOCAL session_replication_role = replica`;
          await tx.unsafe(`UPDATE ${table} SET ${f.col} = $1 WHERE id = $2`, [value, f.row]);
        });
      for (const from of f.open) {
        for (const to of [...f.open, ...f.final]) {
          await start(from);
          expect(await set(to), `${from} -> ${to}`).toEqual([{ v: to }]);
        }
      }
      for (const from of f.final) {
        await start(from);
        for (const to of f.open) {
          const err = await refused(set(to));
          expect(err, `${from} -> ${to}`).toMatchObject({ code: "23514", constraint_name: `${table}_${f.col}_final` });
          expect(await now(), `${from} -> ${to}`).toBe(from);
        }
        for (const to of f.final) {
          await start(from);
          expect(await set(to), `${from} -> ${to}`).toEqual([{ v: to }]);
        }
        await start(from);
        // The same value written again, and any other column, as an update that names the state does.
        await sql.unsafe(`UPDATE ${table} SET ${f.col} = ${f.col}, tenant_id = tenant_id WHERE id = $1`, [f.row]);
      }
    });
  }

  it("says which row and states, as an error the server can read", async () => {
    await sql`UPDATE runs SET status = 'completed' WHERE id = 'ten_a_run'`;
    const err = await refused(sql`UPDATE runs SET status = 'running' WHERE id = 'ten_a_run'`);
    expect(err).toMatchObject({
      code: "23514",
      table_name: "runs",
      column_name: "status",
      constraint_name: "runs_status_final",
      message: "runs ten_a_run: status completed is final and cannot become running",
    });
  });
});

class RolledBack extends Error {}

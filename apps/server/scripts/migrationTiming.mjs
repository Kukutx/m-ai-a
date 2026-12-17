#!/usr/bin/env node
/**
 * Times pending migrations on a database filled with invented data of a chosen size, while a reader and a writer
 * keep using it, as a server of the previous version would during an update. For measuring a migration that changes
 * big tables before it ships (its numbers go in the CHANGELOG). Needs `pnpm --filter @m-ai-a/server build` first.
 *
 *   node apps/server/scripts/migrationTiming.mjs --before 073 [--conversations 100000] [--messages 1000000] [--runs 200000]
 *
 * DATABASE_URL names a throwaway database: its schema is dropped and recreated. It is filled at the schema before
 * migration `--before`, then the pending migrations run twice: statement by statement in a transaction that is rolled
 * back (each statement's time), then as the server runs them, all in one transaction. Meanwhile a reader reads a
 * conversation's messages and a writer adds a message, each every 20 ms; the longest wait of each is reported, and
 * the lock modes the migration held. Prints JSON.
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import postgres from "postgres";
import { MIGRATIONS_DIR, migrate } from "../dist/db/migrate.js";

const { values: a } = parseArgs({
  options: {
    before: { type: "string" },
    tenants: { type: "string", default: "5" },
    conversations: { type: "string", default: "100000" },
    messages: { type: "string", default: "1000000" },
    runs: { type: "string", default: "200000" },
    documents: { type: "string", default: "5000" },
    chunks: { type: "string", default: "40000" },
  },
});
const url = process.env.DATABASE_URL;
if (!url || !a.before) {
  console.error("usage: DATABASE_URL=<throwaway database> node migrationTiming.mjs --before NNN [--messages N ...]");
  process.exit(2);
}
const n = Object.fromEntries(Object.entries(a).filter(([k]) => k !== "before").map(([k, v]) => [k, Number(v)]));
const sql = postgres(url, { max: 1, onnotice: () => {} });
const probe = postgres(url, { max: 2, onnotice: () => {} });
const watcher = postgres(url, { max: 1, onnotice: () => {} });
const ms = (t0) => Math.round(performance.now() - t0);
let probeWrites = 0;

/** Statements of a migration file, split at top-level semicolons (not inside quotes, comments or $$ bodies). */
function split(text) {
  const out = [];
  let cur = "";
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i);
    const dollar = /^\$([A-Za-z_]*)\$/.exec(rest);
    if (rest.startsWith("--")) {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end;
    } else if (text[i] === "'") {
      let j = i + 1;
      while (j < text.length && !(text[j] === "'" && text[j + 1] !== "'")) j += text[j] === "'" ? 2 : 1;
      cur += text.slice(i, j + 1);
      i = j + 1;
    } else if (dollar) {
      const end = text.indexOf(dollar[0], i + dollar[0].length);
      cur += text.slice(i, end + dollar[0].length);
      i = end + dollar[0].length;
    } else if (text[i] === ";") {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      i++;
    } else cur += text[i++];
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

async function fill() {
  const t0 = performance.now();
  await sql`INSERT INTO tenants (id, name) SELECT 'ten_' || t, 'Organization ' || t FROM generate_series(1, ${n.tenants}) t`;
  await sql`INSERT INTO assistants (id, tenant_id, name, greeting) SELECT 'asst_' || t, 'ten_' || t, 'Assistant', 'Hello' FROM generate_series(1, ${n.tenants}) t`;
  await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, theme, features, identity_secret)
            SELECT 'wid_' || t, 'ten_' || t, 'asst_' || t, 'Site', '{}', '{}', 'secret-0123456789abcdef-' || t FROM generate_series(1, ${n.tenants}) t`;
  await sql`INSERT INTO console_users (id, tenant_id, email, role) SELECT 'user_' || t, 'ten_' || t, 'p' || t || '@example.com', 'admin' FROM generate_series(1, ${n.tenants}) t`;
  await sql`INSERT INTO knowledge_sources (id, tenant_id, name, type) SELECT 'src_' || t, 'ten_' || t, 'Pages', 'manual' FROM generate_series(1, ${n.tenants}) t`;
  await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, content_hash)
            SELECT 'doc_' || d, 'ten_' || (d % ${n.tenants} + 1), 'src_' || (d % ${n.tenants} + 1), 'ext-' || d, 'Page ' || d, md5(d::text)
            FROM generate_series(1, ${n.documents}) d`;
  await sql`INSERT INTO chunks (id, tenant_id, source_id, document_id, ord, content, search_text, access)
            SELECT 'chunk_' || c, 'ten_' || (d % ${n.tenants} + 1), 'src_' || (d % ${n.tenants} + 1), 'doc_' || d, c, repeat('Testo di prova. ', 60), 'testo di prova', '{public}'
            FROM generate_series(1, ${n.chunks}) c, LATERAL (SELECT (c % ${n.documents}) + 1 AS d) x`;
  await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, assignee_id)
            SELECT 'conv_' || v, 'ten_' || (v % ${n.tenants} + 1), 'asst_' || (v % ${n.tenants} + 1), 'wid_' || (v % ${n.tenants} + 1), 'visitor-' || v, 'anonymous',
              CASE WHEN v % 10 = 0 THEN 'user_' || (v % ${n.tenants} + 1) END
            FROM generate_series(1, ${n.conversations}) v`;
  await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status)
            SELECT 'msg_' || m, 'ten_' || (v % ${n.tenants} + 1), 'conv_' || v, CASE WHEN m % 2 = 0 THEN 'user' ELSE 'assistant' END,
              repeat('Una domanda o una risposta di prova. ', 8), 'complete'
            FROM generate_series(1, ${n.messages}) m, LATERAL (SELECT (m % ${n.conversations}) + 1 AS v) x`;
  await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, finished_at)
            SELECT 'run_' || r, 'ten_' || (v % ${n.tenants} + 1), 'conv_' || v, 'wid_' || (v % ${n.tenants} + 1), 'msg_' || r, 'completed', 'default', 1, now()
            FROM generate_series(1, ${n.runs}) r, LATERAL (SELECT (r % ${n.conversations}) + 1 AS v) x`;
  await sql`INSERT INTO attachments (id, tenant_id, conversation_id, message_id, media_type, size, data)
            SELECT 'file_' || m, 'ten_' || (v % ${n.tenants} + 1), 'conv_' || v, 'msg_' || m, 'text/plain', 1, '\\x41'
            FROM generate_series(1, ${n.messages}, 1000) m, LATERAL (SELECT (m % ${n.conversations}) + 1 AS v) x`;
  await sql`ANALYZE`;
  const rows = {};
  for (const t of ["messages", "runs", "chunks", "conversations", "documents", "attachments"]) rows[t] = (await sql.unsafe(`SELECT count(*)::int AS n FROM ${t}`))[0].n;
  const [size] = await sql`SELECT pg_size_pretty(pg_database_size(current_database())) AS size`;
  return { ms: ms(t0), size: size.size, rows };
}

/** A reader and a writer every 20 ms, and the migration's lock modes, until stopped. */
function probes(pid) {
  let stop = false;
  const out = { readMaxMs: 0, reads: 0, writeMaxMs: 0, writes: 0, writeErrors: 0, locks: new Set() };
  const reader = (async () => {
    while (!stop) {
      const t0 = performance.now();
      await probe`SELECT id, content FROM messages WHERE conversation_id = 'conv_7' ORDER BY created_at, id LIMIT 20`;
      out.readMaxMs = Math.max(out.readMaxMs, ms(t0));
      out.reads++;
      await new Promise((r) => setTimeout(r, 20));
    }
  })();
  const writer = (async () => {
    while (!stop) {
      const t0 = performance.now();
      await probe`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status) VALUES (${`probe_${probeWrites++}`}, 'ten_3', 'conv_2', 'user', 'probe', 'complete')`.catch(() => out.writeErrors++);
      out.writeMaxMs = Math.max(out.writeMaxMs, ms(t0));
      out.writes++;
      await new Promise((r) => setTimeout(r, 20));
    }
  })();
  const locks = (async () => {
    while (!stop) {
      const rows = await watcher`SELECT DISTINCT l.mode FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
        WHERE l.pid = ${pid} AND l.granted AND c.relkind = 'r'`;
      for (const r of rows) out.locks.add(r.mode);
      await new Promise((r) => setTimeout(r, 50));
    }
  })();
  return async () => {
    stop = true;
    await Promise.all([reader, writer, locks]);
    return { ...out, locks: [...out.locks].sort() };
  };
}

const dir = mkdtempSync(join(tmpdir(), "migration-timing-"));
try {
  const all = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of all.filter((f) => f < a.before)) copyFileSync(join(MIGRATIONS_DIR, f), join(dir, f));
  await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await migrate(sql, dir);
  const filled = await fill();
  const [{ version }] = await sql`SELECT current_setting('server_version') AS version`;
  const [{ pid }] = await sql`SELECT pg_backend_pid() AS pid`;
  const pending = all.filter((f) => f >= a.before);

  // 1. Each statement's time, in one transaction, rolled back.
  const statements = [];
  const stop1 = probes(pid);
  const t1 = performance.now();
  await sql
    .begin(async (tx) => {
      for (const f of pending) {
        for (const s of split(readFileSync(join(MIGRATIONS_DIR, f), "utf8"))) {
          const t0 = performance.now();
          await tx.unsafe(s);
          statements.push({ file: f, ms: ms(t0), statement: s.replace(/\s+/g, " ").slice(0, 110) });
        }
      }
      throw Object.assign(new Error("rolled back"), { rolledBack: true });
    })
    .catch((e) => {
      if (!e.rolledBack) throw e;
    });
  const byStatement = { ms: ms(t1), probes: await stop1() };

  // 2. As the server runs them.
  const stop2 = probes(pid);
  const t2 = performance.now();
  const applied = await migrate(sql);
  const asServer = { ms: ms(t2), applied, probes: await stop2() };

  const slowest = [...statements].sort((x, y) => y.ms - x.ms).slice(0, 12);
  console.log(JSON.stringify({ postgres: version, filled, byStatement: { ...byStatement, slowest }, asServer }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
  await Promise.all([sql.end({ timeout: 5 }), probe.end({ timeout: 5 }), watcher.end({ timeout: 5 })]);
}

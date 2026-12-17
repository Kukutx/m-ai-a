/**
 * The audit log (1.0.55): a change and its entry are kept together or not at all, and each organization's entries form
 * a chain that names the first entry changed, removed or added outside it. Webhook addresses keep only where they
 * point. Postgres parts need TEST_DATABASE_URL.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TransactionSql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { route, routeRegistry } from "../src/http/define.js";
import type { Services } from "../src/http/env.js";
import {
  AFTER_THE_CHANGE,
  auditAction,
  auditDryRun,
  type AuditInput,
  purgeAudit,
  recordAudit,
  redactAddresses,
  redactForAudit,
  READS_BY_POST,
  STORES_NOTHING,
  withAudit,
} from "../src/lib/audit.js";
import { canonicalJson, entryHash, entryText, verifyChain } from "../src/lib/auditChain.js";
import { badRequest, notFound } from "../src/lib/errors.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const server = fileURLToPath(new URL("..", import.meta.url));
const tsx = createRequire(import.meta.url).resolve("tsx/cli");

describe("the chain's text of an entry", () => {
  it("is the same for the values written and the values read back", () => {
    // A bigint column reads back as text, JSON with its keys in another order, a date as text with microseconds.
    const written = { id: "aud_1", at: new Date("2026-12-17T15:04:05.123Z"), chain_seq: 7, status: 200, changes: { b: [1, { y: 2, x: 1 }], a: "é" }, actor_id: null };
    const read = { actor_id: null, changes: { a: "é", b: [1, { x: 1, y: 2 }] }, status: 200, chain_seq: "7", at: "2026-12-17T15:04:05.123000Z", id: "aud_1", hash: "ignored" };
    expect(entryText(written)).toBe(entryText(read));
    expect(entryHash(written)).toBe(entryHash(read));
    expect(canonicalJson({ b: 1, a: { d: undefined, c: [null] } })).toBe('{"a":{"c":[null]},"b":1}');
  });

  it("changes with any value, and not with a column that has none", () => {
    const base = { id: "aud_1", at: new Date(0), action: "widgets.update", status: 200, changes: { name: "Sito" }, prev_hash: "ab" };
    const hash = entryHash(base);
    for (const changed of [{ action: "widgets.delete" }, { status: 201 }, { changes: { name: "Sito." } }, { prev_hash: "ac" }, { at: new Date(1) }, { extra: "x" }]) {
      expect(entryHash({ ...base, ...changed })).not.toBe(hash);
    }
    // A column added later, empty on earlier entries, leaves them as they were.
    expect(entryHash({ ...base, support_grant_id: null })).toBe(hash);
  });
});

describe("webhook addresses in the audit log", () => {
  it("keep only where they point: the secret may be the path, the user-info or the query", () => {
    const hook = (url: string) => (redactForAudit({ url }, 0, "", true) as { url: string }).url;
    expect(hook("https://hooks.slack.com/services/T000/B000/mkslack")).toBe("https://hooks.slack.com/[redacted]");
    expect(hook("https://mkuser:mkpass@siem.example.org:8443/in?token=mkq#mkf")).toBe("https://siem.example.org:8443/[redacted]");
    expect(hook("https://siem.example.org")).toBe("https://siem.example.org");
    expect(hook("https://siem.example.org/")).toBe("https://siem.example.org");
    // Where the URL parser cannot tell the parts apart: only the scheme.
    expect(hook("https://user:mk?pa#ss@host.example.com/x")).toBe("https://[redacted]");
    expect(hook("https://https://user:mkdbl@b.example.org/x")).toBe("https://https/[redacted]");
    // Any field whose name says hook, in any body.
    expect(redactForAudit({ alert: { webhookUrl: "https://alerts.example.org/T/mkalert" } })).toEqual({ alert: { webhookUrl: "https://alerts.example.org/[redacted]" } });
    // Without the webhook mark a `url` keeps its path.
    expect(redactForAudit({ url: "https://www.example.org/servizi/anagrafe" })).toEqual({ url: "https://www.example.org/servizi/anagrafe" });
  });

  it("keep only where they point for services that carry the secret in the path, in any field", () => {
    expect(redactAddresses("https://hook.eu1.make.com/mkmake")).toBe("https://hook.eu1.make.com/[redacted]");
    expect(redactAddresses("https://hooks.zapier.com/hooks/catch/123/mkzap/")).toBe("https://hooks.zapier.com/[redacted]");
    expect(redactAddresses("https://discord.com/api/webhooks/1/mkdisc")).toBe("https://discord.com/[redacted]");
    expect(redactAddresses("https://contoso.webhook.office.com/webhookb2/a@b/IncomingWebhook/mkteams/c")).toBe("https://contoso.webhook.office.com/[redacted]");
    expect(redactAddresses("see https://api.telegram.org/bot123:mktg/getMe now")).toBe("see https://api.telegram.org/[redacted] now");
    // The same hosts' other pages keep their path.
    expect(redactAddresses("https://discord.com/channels/1/2")).toBe("https://discord.com/channels/1/2");
  });
});

describe.skipIf(!DB)("audit chain (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;

  const admin = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : null, headers: r.headers };
  };
  const entry = (tenant: string, action: string, changes: unknown = null): AuditInput => ({
    tenant_id: tenant, actor_type: "system", actor_id: null, actor_name: "test", action, method: "JOB", route: "", target_type: "test", target_id: null,
    status: 200, ip: null, user_agent: null, request_id: null, trace_id: null, changes,
  });
  /** A new organization with `n` entries. */
  const organization = async (n: number) => {
    const t = await createTenant(sql, `Chain ${Math.random()}`);
    for (let i = 1; i <= n; i++) await recordAudit(sql, entry(t, `test.step-${i}`, { step: i }));
    return t;
  };
  const entryAt = async (t: string, seq: number) => (await sql<{ id: string }[]>`SELECT id FROM audit_log WHERE tenant_id = ${t} AND chain_seq = ${seq}`)[0]!.id;
  const probes = async () => (await sql<{ name: string }[]>`SELECT name FROM audit_probes ORDER BY name`).map((r) => r.name);
  const probeEntries = async () =>
    (await sql<{ action: string; target_id: string | null; status: number }[]>`SELECT action, target_id, status FROM audit_log WHERE tenant_id = ${tenantId} AND action LIKE 'audit-probes.%' ORDER BY chain_seq`);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    await sql`CREATE TABLE audit_probes (id text PRIMARY KEY, name text NOT NULL)`;
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    // Probe routes: how a route records its change.
    const Probe = z.object({ name: z.string(), mode: z.string(), refuse: z.boolean().optional() });
    const insert = (db: Sql | TransactionSql<{}>, name: string) =>
      db`INSERT INTO audit_probes (id, name) VALUES (${`prb_${name}`}, ${name}) RETURNING id, name`.then((r) => r[0] as { id: string; name: string });
    route(app, { method: "post", path: "/v1/admin/audit-probes", tag: "t", summary: "probe", auth: "admin", body: Probe, response: { status: 201 } }, async (c, { body }) => {
      switch (body.mode) {
        case "with": // the change and its entry in one transaction
          return c.json(await withAudit(c, s.sql, (tx) => insert(tx, body.name)), 201);
        case "nested": // in the caller's transaction: the entry is kept with the caller's changes
          return c.json(
            await s.sql.begin(async (tx) => {
              await insert(tx, `${body.name}-before`);
              await withAudit(c, tx, async (inner) => {
                await insert(inner, `${body.name}-not-made`);
                return null;
              });
              return withAudit(c, tx, (inner) => insert(inner, body.name));
            }),
            201,
          );
        case "fails": // the change fails after writing: nothing stays, no entry
          await withAudit(c, s.sql, async (tx) => {
            await insert(tx, body.name);
            throw badRequest("refused after writing");
          });
          return c.json({}, 201);
        case "after": // not converted: the middleware records it after the change
          return c.json(await insert(s.sql, body.name), 201);
        case "dry": // a dry run: nothing stays, no entry
          return c.json(await auditDryRun(c, s.sql, (tx) => insert(tx, body.name)), 201);
        case "dry-then-change": // a dry run, then the change: recorded
          await auditDryRun(c, s.sql, (tx) => insert(tx, `${body.name}-dry`));
          return c.json(await withAudit(c, s.sql, (tx) => insert(tx, body.name)), 201);
        case "not-done": // the change was not made (as a store function returning null): rolled back, no entry
          await withAudit(c, s.sql, async (tx) => {
            await insert(tx, body.name);
            return null;
          });
          throw notFound("probe");
        case "dry-then-write": // a dry run, then a write the middleware records (a route not yet converted)
          await auditDryRun(c, s.sql, (tx) => insert(tx, `${body.name}-dry`));
          return c.json(await insert(s.sql, body.name), 201);
        case "change-then-dry": // the change, then a dry run: recorded
          await withAudit(c, s.sql, (tx) => insert(tx, body.name));
          return c.json(await auditDryRun(c, s.sql, (tx) => insert(tx, `${body.name}-dry`)), 201);
        default:
          throw badRequest("mode");
      }
    });
    tenantId = await createTenant(sql, "Audit chain");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci-bot", k.hash, k.prefix);
    adminKey = k.key;
    // Refuses an entry whose body asks for it, and an export's while refuse_reads holds a row: the log itself failing.
    await sql.unsafe(`
      CREATE TABLE refuse_reads (refuse boolean);
      CREATE FUNCTION refuse_asked() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.changes ? 'refuse' OR (NEW.action = 'conversations.export' AND EXISTS (SELECT 1 FROM refuse_reads)) THEN
          RAISE EXCEPTION 'refused';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER refuse_asked BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION refuse_asked();`);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("keeps a change with its entry: written in its transaction, once, with the created target", async () => {
    const r = await admin("POST", "/audit-probes", { name: "a", mode: "with" });
    expect(r.status).toBe(201);
    expect(await probeEntries()).toEqual([{ action: "audit-probes.create", target_id: "prb_a", status: 201 }]);
    // The entry cannot be written: the change is not kept either.
    const refused = await admin("POST", "/audit-probes", { name: "b", mode: "with", refuse: true });
    expect(refused.status).toBe(500);
    expect(await probes()).toEqual(["a"]);
    // A change that fails leaves no entry.
    expect((await admin("POST", "/audit-probes", { name: "c", mode: "fails" })).status).toBe(400);
    expect(await probes()).toEqual(["a"]);
    expect(await probeEntries()).toHaveLength(1);
  });

  it("keeps the entry with the caller's transaction, and rolls back only what a change not made wrote", async () => {
    expect((await admin("POST", "/audit-probes", { name: "n", mode: "nested" })).status).toBe(201);
    expect(await probes()).toEqual(["a", "n", "n-before"]);
    expect((await probeEntries()).map((e) => e.target_id)).toEqual(["prb_a", "prb_n"]);
    await sql`DELETE FROM audit_probes WHERE name LIKE 'n%'`;
  });

  it("records a route not yet converted after its change, as before", async () => {
    expect((await admin("POST", "/audit-probes", { name: "d", mode: "after" })).status).toBe(201);
    expect((await probeEntries()).map((e) => e.target_id)).toEqual(["prb_a", "prb_n", "prb_d"]);
    expect(await probes()).toEqual(["a", "d"]);
  });

  it("writes no entry for a dry run, which keeps nothing, and never skips a change's entry", async () => {
    expect((await admin("POST", "/audit-probes", { name: "f", mode: "dry" })).status).toBe(201);
    expect(await probes()).toEqual(["a", "d"]);
    expect(await probeEntries()).toHaveLength(3);
    expect((await admin("POST", "/audit-probes", { name: "g", mode: "dry-then-change" })).status).toBe(201);
    expect((await admin("POST", "/audit-probes", { name: "h", mode: "change-then-dry" })).status).toBe(201);
    expect(await probes()).toEqual(["a", "d", "g", "h"]);
    expect((await probeEntries()).map((e) => e.target_id)).toEqual(["prb_a", "prb_n", "prb_d", "prb_g", "prb_h"]);
  });

  it("rolls back a change its route did not make, without an entry", async () => {
    expect((await admin("POST", "/audit-probes", { name: "i", mode: "not-done" })).status).toBe(404);
    expect(await probes()).toEqual(["a", "d", "g", "h"]);
    expect(await probeEntries()).toHaveLength(5);
  });

  it("skips no entry of a write the middleware records, dry run or not", async () => {
    AFTER_THE_CHANGE.add("POST /audit-probes");
    try {
      expect((await admin("POST", "/audit-probes", { name: "j", mode: "dry-then-write" })).status).toBe(201);
    } finally {
      AFTER_THE_CHANGE.delete("POST /audit-probes");
    }
    expect(await probes()).toEqual(["a", "d", "g", "h", "j"]);
    expect((await probeEntries()).map((e) => e.target_id)).toEqual(["prb_a", "prb_n", "prb_d", "prb_g", "prb_h", "prb_j"]);
  });

  it("refuses an export whose entry cannot be written: nothing leaves unrecorded", async () => {
    await sql`INSERT INTO refuse_reads VALUES (true)`;
    try {
      const res = await app.request("/v1/admin/conversations/export", { headers: { authorization: `Bearer ${adminKey}` } });
      expect(res.status).toBe(500);
      expect(res.headers.get("content-disposition")).toBeNull();
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("internal_error");
    } finally {
      await sql`DELETE FROM refuse_reads`;
    }
    const ok = await app.request("/v1/admin/conversations/export", { headers: { authorization: `Bearer ${adminKey}` } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toContain("attachment");
    await ok.text();
  });

  it("links each organization's entries in the order written, apart from the others'", async () => {
    const a = await organization(3);
    const b = await organization(2);
    await recordAudit(sql, entry(a, "test.step-4"));
    const rows = await sql<{ tenant_id: string; chain_seq: string; prev_hash: string; hash: string }[]>`
      SELECT tenant_id, chain_seq, prev_hash, hash FROM audit_log WHERE tenant_id IN (${a}, ${b}) ORDER BY tenant_id = ${b}, chain_seq`;
    expect(rows.map((r) => [r.tenant_id === a ? "a" : "b", Number(r.chain_seq)])).toEqual([["a", 1], ["a", 2], ["a", 3], ["a", 4], ["b", 1], ["b", 2]]);
    for (let i = 1; i < 4; i++) expect(rows[i]!.prev_hash).toBe(rows[i - 1]!.hash);
    const report = await verifyChain(sql, a);
    expect(report).toMatchObject({ entries: 4, before: 0, problem: null, head: { seq: 4, hash: rows[3]!.hash } });
    expect((await verifyChain(sql, b)).problem).toBeNull();
    // The probes' organization too, its entries written by requests.
    expect((await verifyChain(sql, tenantId)).problem).toBeNull();
  });

  it("keeps one line when entries are written at once", async () => {
    const t = await organization(0);
    await Promise.all(Array.from({ length: 25 }, (_, i) => recordAudit(sql, entry(t, `test.at-once-${i}`))));
    const seqs = (await sql<{ chain_seq: string }[]>`SELECT chain_seq FROM audit_log WHERE tenant_id = ${t} ORDER BY chain_seq`).map((r) => Number(r.chain_seq));
    expect(seqs).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect((await verifyChain(sql, t)).problem).toBeNull();
  });

  it("names the entry whose value changed, whatever the column", async () => {
    const other = await createTenant(sql, "Elsewhere");
    const columns = (await sql<{ column_name: string; data_type: string }[]>`
      SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'audit_log' AND table_schema = current_schema() ORDER BY ordinal_position`);
    expect(columns.length).toBeGreaterThan(18);
    for (const { column_name: col, data_type: type } of columns) {
      const t = await organization(3);
      const id = await entryAt(t, 2);
      const set =
        col === "tenant_id" ? `'${other}'`
        : type === "text" ? `coalesce("${col}", '') || 'x'`
        : type === "integer" || type === "bigint" ? `coalesce("${col}", 0) + 1000`
        : type.startsWith("timestamp") ? `"${col}" + interval '1 second'`
        : type === "jsonb" ? `coalesce("${col}", '{}'::jsonb) || '{"x": 1}'::jsonb`
        : null;
      expect(set, `${col} (${type}) has no change in this test`).not.toBeNull();
      await sql.unsafe(`UPDATE audit_log SET "${col}" = ${set} WHERE id = $1`, [id]);
      const { problem } = await verifyChain(sql, t);
      expect(problem, col).not.toBeNull();
      if (!["chain_seq", "tenant_id", "prev_hash", "id"].includes(col)) expect(problem, col).toMatchObject({ code: "entry_changed", entryId: id, seq: 2 });
    }
  }, 120_000);

  it("names an entry whose hash was made again, at the next one's link", async () => {
    const t = await organization(3);
    const [row] = await sql<Record<string, unknown>[]>`
      SELECT a.*, to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_text FROM audit_log a WHERE tenant_id = ${t} AND chain_seq = 2`;
    const { at_text, ...values } = row!;
    const forged = { ...values, at: at_text, action: "test.forged" };
    await sql`UPDATE audit_log SET action = 'test.forged', hash = ${entryHash(forged)} WHERE id = ${row!.id as string}`;
    expect((await verifyChain(sql, t)).problem).toMatchObject({ code: "link_broken", entryId: await entryAt(t, 3), seq: 3 });
  });

  it("names a removed entry: in the middle, the oldest, the newest", async () => {
    const middle = await organization(4);
    await sql`DELETE FROM audit_log WHERE tenant_id = ${middle} AND chain_seq = 2`;
    expect((await verifyChain(sql, middle)).problem).toMatchObject({ code: "entry_missing", entryId: await entryAt(middle, 3), seq: 3 });
    const oldest = await organization(3);
    await sql`DELETE FROM audit_log WHERE tenant_id = ${oldest} AND chain_seq = 1`;
    expect((await verifyChain(sql, oldest)).problem).toMatchObject({ code: "entry_missing", seq: 2 });
    const newest = await organization(3);
    await sql`DELETE FROM audit_log WHERE tenant_id = ${newest} AND chain_seq = 3`;
    expect((await verifyChain(sql, newest)).problem).toMatchObject({ code: "newest_missing", entryId: null });
  });

  it("names an entry written outside the chain, and a changed anchor", async () => {
    const t = await organization(2);
    await sql`
      INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, status)
      VALUES ('aud_zz_outside', ${t}, 'system', 'test.outside', 'JOB', '', 'test', 200)`;
    expect((await verifyChain(sql, t)).problem).toMatchObject({ code: "outside_chain", entryId: "aud_zz_outside" });
    const u = await organization(2);
    await sql`UPDATE audit_chains SET legacy_count = legacy_count + 1 WHERE tenant_id = ${u}`;
    expect((await verifyChain(sql, u)).problem).toMatchObject({ code: "anchor_changed" });
  });

  it("starts the chain after the entries written before it, leaves them as they were, and names a change to them", async () => {
    const t = await createTenant(sql, "Before the chain");
    for (const [id, action] of [["aud_00_old_a", "widgets.update"], ["aud_00_old_b", "widgets.delete"]]) {
      await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, status, changes) VALUES (${id!}, ${t}, 'api_key', ${action!}, 'PATCH', '/v1/admin/widgets/{id}', 'widgets', 200, ${sql.json({ name: "Sito" })})`;
    }
    const before = await sql<{ id: string; at: Date; hash: string | null }[]>`SELECT id, at, hash FROM audit_log WHERE tenant_id = ${t} ORDER BY id`;
    await recordAudit(sql, entry(t, "test.first-linked"));
    // Not rewritten: the same rows, unlinked.
    expect(await sql`SELECT id, at, hash FROM audit_log WHERE tenant_id = ${t} AND chain_seq IS NULL ORDER BY id`).toEqual(before);
    expect(await verifyChain(sql, t)).toMatchObject({ entries: 1, before: 2, problem: null });
    expect((await sql<{ legacy_count: string; legacy_last_id: string }[]>`SELECT legacy_count, legacy_last_id FROM audit_chains WHERE tenant_id = ${t}`)[0]).toMatchObject({ legacy_count: "2", legacy_last_id: "aud_00_old_b" });
    await sql`UPDATE audit_log SET action = 'widgets.create' WHERE id = 'aud_00_old_a'`;
    expect((await verifyChain(sql, t)).problem).toMatchObject({ code: "before_changed" });
    await sql`UPDATE audit_log SET action = 'widgets.update' WHERE id = 'aud_00_old_a'`;
    expect((await verifyChain(sql, t)).problem).toBeNull();
    await sql`DELETE FROM audit_log WHERE id = 'aud_00_old_a'`;
    expect((await verifyChain(sql, t)).problem).toMatchObject({ code: "before_missing" });
  });

  it("tells retention's removals from others", async () => {
    const t = await createTenant(sql, "Retention");
    await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, status, at) VALUES ('aud_00_ret', ${t}, 'system', 'test.old', 'JOB', '', 'test', 200, now() - interval '500 days')`;
    for (let i = 1; i <= 5; i++) await recordAudit(sql, entry(t, `test.step-${i}`));
    // The two oldest linked entries are past the period (their time changed: they go anyway).
    await sql`UPDATE audit_log SET at = now() - interval '450 days' WHERE tenant_id = ${t} AND chain_seq <= 2`;
    expect(await purgeAudit(sql, 400)).toBeGreaterThanOrEqual(3);
    const [newest] = await sql<{ action: string; changes: Record<string, unknown> }[]>`
      SELECT action, changes FROM audit_log WHERE tenant_id = ${t} ORDER BY chain_seq DESC LIMIT 1`;
    expect(newest).toMatchObject({ action: "audit.purge", changes: { removed: 3, throughSeq: 2, beforeChainRemoved: 1 } });
    expect(await verifyChain(sql, t)).toMatchObject({ entries: 4, before: 0, problem: null });
    // Every linked entry past the period: the removal's own entry still follows the last one removed.
    await sql`UPDATE audit_log SET at = now() - interval '450 days' WHERE tenant_id = ${t}`;
    await purgeAudit(sql, 400);
    expect(await verifyChain(sql, t)).toMatchObject({ entries: 1, problem: null });
    // Removing the oldest entry by hand and moving where the chain starts: no retention entry says so.
    for (let i = 1; i <= 2; i++) await recordAudit(sql, entry(t, `test.more-${i}`));
    const [first] = await sql<{ chain_seq: string; hash: string }[]>`SELECT chain_seq, hash FROM audit_log WHERE tenant_id = ${t} ORDER BY chain_seq LIMIT 1`;
    await sql`DELETE FROM audit_log WHERE tenant_id = ${t} AND chain_seq = ${Number(first!.chain_seq)}`;
    await sql`UPDATE audit_chains SET purged_seq = ${Number(first!.chain_seq)}, purged_hash = ${first!.hash} WHERE tenant_id = ${t}`;
    expect((await verifyChain(sql, t)).problem).toMatchObject({ code: "removal_unrecorded" });
  });

  it("audit-verify names the first broken entry and exits 1; 0 when the chain holds", async () => {
    const good = await organization(2);
    const bad = await organization(3);
    const id = await entryAt(bad, 2);
    await sql`UPDATE audit_log SET changes = '{"step": 20}' WHERE id = ${id}`;
    const run = (tenant: string) =>
      spawnSync(process.execPath, [tsx, "src/cli/auditVerify.ts", "--tenant", tenant], {
        cwd: server,
        encoding: "utf8",
        env: { ...process.env, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", NODE_ENV: "test", LOG_LEVEL: "silent" },
      });
    const broken = run(bad);
    expect(broken.status, broken.stderr).toBe(1);
    expect(broken.stdout).toContain(`BROKEN at entry ${id} (#2): this entry was changed after it was written [entry_changed]`);
    const intact = run(good);
    expect(intact.status, intact.stderr).toBe(0);
    expect(intact.stdout).toMatch(/intact, 2 entries checked, newest #2 [0-9a-f]{64}/);
  }, 60_000);

  it("leaves no audit_log column out of the hash (a column with a default would change earlier entries)", async () => {
    const cols = await sql<{ column_name: string; is_nullable: string; column_default: string | null }[]>`
      SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'audit_log' AND table_schema = current_schema()`;
    // A new column must be nullable and have no default: entries written before it then hash as they did.
    const required = new Set(["id", "tenant_id", "at", "actor_type", "action", "method", "route", "target_type", "status"]);
    for (const c of cols) {
      if (required.has(c.column_name)) continue;
      expect({ column: c.column_name, nullable: c.is_nullable, default: c.column_default }).toEqual({ column: c.column_name, nullable: "YES", default: null });
    }
  });
});

describe.skipIf(!DB)("which routes record their change in its transaction", () => {
  /** Each route() call in the server's source, with the text of its handler. */
  function handlers(): Map<string, string> {
    const out = new Map<string, string>();
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
    for (const file of walk(join(server, "src"))) {
      const text = readFileSync(file, "utf8");
      const starts = [...text.matchAll(/\broute\(\s*app\s*,\s*\{/g)].map((m) => m.index!);
      starts.forEach((start, i) => {
        const block = text.slice(start, starts[i + 1] ?? text.length);
        const method = /method:\s*"(\w+)"/.exec(block)?.[1];
        const path = /path:\s*"([^"]+)"/.exec(block)?.[1];
        if (method && path) out.set(`${method.toUpperCase()} ${path}`, block);
      });
    }
    return out;
  }

  it("every audited route records in its transaction, or is listed as not yet converted or as storing nothing", () => {
    const cfg = loadConfig({ SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", DATABASE_URL: DB });
    const s = createServices(cfg, { log: createLogger("silent"), models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    createApp(s);
    const source = handlers();
    const audited = routeRegistry()
      .filter((r) => r.path !== "/v1/admin/audit-probes")
      .map((r) => ({ key: `${r.method.toUpperCase()} ${r.path}`, hono: r.path.replace(/\{(\w+)\}/g, ":$1"), method: r.method.toUpperCase() }))
      .filter((r) => auditAction(r.method, r.hono));
    const listed = (r: { method: string; hono: string }) => `${r.method} ${r.hono.slice("/v1/admin".length)}`;
    const problems: string[] = [];
    for (const r of audited) {
      const block = source.get(r.key);
      // A dry run alone does not count: the route's change is recorded in its transaction, or the route is listed.
      const inTransaction = !!block && /\b(?:withAudit|auditIn)\(/.test(block);
      const late = AFTER_THE_CHANGE.has(listed(r));
      const nothing = STORES_NOTHING.has(listed(r));
      if (r.method === "GET" || READS_BY_POST.has(listed(r))) {
        // Reads are recorded before they answer, and refused when they cannot be.
        if (late || nothing) problems.push(`${r.key}: a read, recorded before it answers: take it off the list`);
        continue;
      }
      if (late && nothing) problems.push(`${r.key}: listed twice`);
      if (inTransaction && (late || nothing)) problems.push(`${r.key}: records in its transaction, so take it off the list`);
      if (!inTransaction && !late && !nothing) problems.push(`${r.key}: records after the change, unlisted`);
    }
    const keys = new Set(audited.map(listed));
    for (const k of [...AFTER_THE_CHANGE, ...STORES_NOTHING, ...READS_BY_POST]) if (!keys.has(k)) problems.push(`${k}: listed, but no such audited route`);
    expect(problems).toEqual([]);
    void s.executor.shutdown(100);
  });
});

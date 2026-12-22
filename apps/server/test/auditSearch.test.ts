/** The audit log searched by name (1.0.55): as named now or as sent with the change, or by ID; one organization; a bounded read per request. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { AUDIT_SEARCH_WINDOW, listAudit } from "../src/lib/audit.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const SECRET = "test-secret-key-0123456789abcdefghijkl";
const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("audit log search by name (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  const keys: Record<string, string> = {};
  const tenants: Record<string, string> = {};

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${keys[who]}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, text).toBeLessThan(300);
    return text ? JSON.parse(text) : null;
  };
  const search = async (who: string, q: string, more = "") =>
    (await call(who, "GET", `/audit-log?q=${encodeURIComponent(q)}${more}`)) as { items: { action: string; target: { id: string | null }; changes: Record<string, unknown> | null }[]; nextCursor: string | null };
  const playbook = (title: string, name: string) => ({ name, title, description: "When someone asks to book an appointment.", instructions: "1. Give the link to book." });

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    for (const who of ["a", "b"]) {
      tenants[who] = await createTenant(sql, `Comune ${who}`);
      const k = generateAdminKey();
      await insertAdminKey(sql, tenants[who]!, `key ${who}`, k.hash, k.prefix);
      keys[who] = k.key;
    }
  });

  afterAll(async () => {
    if (!sql) return;
    await s?.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("finds what changed by its name now, by the name sent with the change, or by its ID; never another organization's", async () => {
    const made = await call("a", "POST", "/playbooks", playbook("Prenotazioni anagrafe", "prenotazioni"));
    await call("a", "PATCH", `/playbooks/${made.id}`, { title: "Appuntamenti anagrafe", revision: made.revision });
    // Another organization with the same words.
    await call("b", "POST", "/playbooks", playbook("Appuntamenti anagrafe", "appuntamenti"));

    // As it is named now: every entry about it, the one that gave it its first title too.
    const now = await search("a", "appuntamenti ANAGRAFE");
    expect(now.items.map((e) => e.action).sort()).toEqual(["playbooks.create", "playbooks.update"]);
    expect(now.items.every((e) => e.target.id === made.id)).toBe(true);
    // As sent with the change: the old title finds the entry that sent it.
    expect((await search("a", "Prenotazioni anagrafe")).items.map((e) => e.action)).toEqual(["playbooks.create"]);
    // By its ID.
    expect((await search("a", made.id)).items).toHaveLength(2);
    // Deleted, it is still found by the names its entries sent.
    await call("a", "DELETE", `/playbooks/${made.id}`);
    expect((await search("a", "Appuntamenti")).items.map((e) => e.action)).toEqual(["playbooks.update"]);
    // The other organization sees only its own.
    const theirs = await search("b", "Appuntamenti anagrafe");
    expect(theirs.items.map((e) => e.action)).toEqual(["playbooks.create"]);
    expect(theirs.items[0]!.target.id).not.toBe(made.id);
    // Words that name nothing: nothing.
    expect((await search("a", "nothing is called this")).items).toEqual([]);
  });

  it("reads the like-wildcards as text", async () => {
    const t = tenants.a!;
    await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, target_id, status, changes) VALUES
      ('aud_wild_1', ${t}, 'api_key', 'widgets.update', 'PATCH', '/v1/admin/widgets/:id', 'widgets', 'wgt_gone_1', 200, ${sql.json({ name: "Sito al 100% pronto" })}),
      ('aud_wild_2', ${t}, 'api_key', 'widgets.update', 'PATCH', '/v1/admin/widgets/:id', 'widgets', 'wgt_gone_2', 200, ${sql.json({ name: "Sito_vecchio" })}),
      ('aud_wild_3', ${t}, 'api_key', 'widgets.update', 'PATCH', '/v1/admin/widgets/:id', 'widgets', 'wgt_gone_3', 200, ${sql.json({ name: "Sito 1000 visite" })})`;
    // Read as a wildcard, «100%» would find «1000» too, and «%» everything.
    expect((await search("a", "100%")).items.map((e) => e.changes?.name)).toEqual(["Sito al 100% pronto"]);
    expect((await search("a", "%")).items.map((e) => e.changes?.name)).toEqual(["Sito al 100% pronto"]);
    expect((await search("a", "_")).items.map((e) => e.changes?.name)).toEqual(["Sito_vecchio"]);
  });

  it("reads a bounded part of the log per request, and the next page goes on from there", async () => {
    const t = tenants.b!;
    // One old entry that matches, then more entries than a search reads at once (ids order the log).
    await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, target_id, status, changes)
      VALUES ('aud_0000000000', ${t}, 'api_key', 'webhooks.create', 'POST', '/v1/admin/webhooks', 'webhooks', 'whk_old', 201, ${sql.json({ name: "Ago nel pagliaio" })})`;
    await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, target_id, status, changes)
      SELECT 'aud_' || lpad(n::text, 10, '0'), ${t}, 'api_key', 'widgets.update', 'PATCH', '/v1/admin/widgets/:id', 'widgets', 'wgt_hay', 200, '{"name":"Fieno"}'::jsonb
      FROM generate_series(1, ${AUDIT_SEARCH_WINDOW + 10}) n`;
    const first = await search("b", "pagliaio", "&limit=50");
    expect(first.items).toEqual([]);
    expect(first.nextCursor).toBeTruthy();
    const next = await search("b", "pagliaio", `&limit=50&cursor=${first.nextCursor}`);
    expect(next.items.map((e) => e.target.id)).toEqual(["whk_old"]);
    expect(next.nextCursor).toBeNull();
    // Without a search, pages are as before.
    const plain = (await call("b", "GET", "/audit-log?limit=50")) as { items: unknown[]; nextCursor: string | null };
    expect(plain.items).toHaveLength(50);
    expect(plain.nextCursor).toBeTruthy();
  });

  it("takes the matches and where the read stopped from the same entries: an entry written meanwhile repeats nothing", async () => {
    const t = await createTenant(sql, "Comune c");
    // More entries than one read; the match is old, but inside the first read even after a few newer ones.
    await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, target_id, status, changes)
      SELECT 'aud_r' || lpad(n::text, 8, '0'), ${t}, 'api_key', 'widgets.update', 'PATCH', '/v1/admin/widgets/:id', 'widgets', 'wgt_r', 200,
             jsonb_build_object('name', CASE WHEN n = 20 THEN 'Ago' ELSE 'Fieno' END)
      FROM generate_series(1, ${AUDIT_SEARCH_WINDOW + 5}) n`;
    // Each statement the first page runs is followed by ten new entries, as on a busy organization.
    let batch = 0;
    const busy = new Proxy(sql, {
      apply(target, self, args) {
        const query = Reflect.apply(target, self, args) as PromiseLike<unknown> & { then: PromiseLike<unknown>["then"] };
        const then = query.then.bind(query);
        query.then = ((ok, ko) =>
          then(async (rows) => {
            const b = ++batch;
            await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, target_id, status, changes)
              SELECT 'aud_r9' || lpad((${b} * 100 + n)::text, 7, '0'), ${t}, 'api_key', 'widgets.update', 'PATCH', '/v1/admin/widgets/:id', 'widgets', 'wgt_r', 200, '{"name":"Fieno"}'::jsonb
              FROM generate_series(1, 10) n`;
            return rows;
          }).then(ok, ko)) as typeof query.then;
        return query;
      },
    }) as Sql;
    const ids: string[] = [];
    let page = await listAudit(busy, t, { limit: 50, q: "Ago" });
    for (;;) {
      ids.push(...page.items.map((e) => e.id));
      if (!page.nextCursor) break;
      page = await listAudit(sql, t, { limit: 50, q: "Ago", cursor: page.nextCursor });
    }
    expect(ids).toEqual(["aud_r00000020"]);
  });

  it("finds a group's entries by its name now (1.0.55), never another organization's group of the same name", async () => {
    const t = await createTenant(sql, "Comune g");
    const other = await createTenant(sql, "Comune h");
    await sql`INSERT INTO teams (id, tenant_id, name) VALUES ('team_srch_a', ${t}, 'Ufficio tributi'), ('team_srch_b', ${other}, 'Ufficio tributi')`;
    // Entries that name nothing themselves (a change of members, of the order).
    await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, target_id, status) VALUES
      ('aud_team_a', ${t}, 'api_key', 'teams.update', 'PUT', '/v1/admin/teams/:id', 'teams', 'team_srch_a', 200),
      ('aud_team_b', ${other}, 'api_key', 'teams.update', 'PUT', '/v1/admin/teams/:id', 'teams', 'team_srch_b', 200)`;
    expect((await listAudit(sql, t, { limit: 50, q: "tributi" })).items.map((e) => e.id)).toEqual(["aud_team_a"]);
  });

  it("finds every entry about what is named so now, however many things are", async () => {
    const t = await createTenant(sql, "Comune d");
    const n = 1005;
    await sql`INSERT INTO admin_keys (id, tenant_id, name, key_hash, prefix)
      SELECT 'key_many_' || lpad(i::text, 5, '0'), ${t}, 'Chiave sportello ' || i, decode(md5('many' || i), 'hex'), 'mai_'
      FROM generate_series(1, ${n}) i`;
    // Entries that name nothing themselves: only the keys' names now lead to them.
    await sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, method, route, target_type, target_id, status)
      SELECT 'aud_many_' || lpad(i::text, 5, '0'), ${t}, 'api_key', 'keys.update', 'PATCH', '/v1/admin/keys/:id', 'keys', 'key_many_' || lpad(i::text, 5, '0'), 200
      FROM generate_series(1, ${n}) i`;
    const found = new Set<string>();
    let page = await listAudit(sql, t, { limit: 200, q: "sportello" });
    for (;;) {
      for (const e of page.items) found.add(e.id);
      if (!page.nextCursor) break;
      page = await listAudit(sql, t, { limit: 200, q: "sportello", cursor: page.nextCursor });
    }
    expect(found.size).toBe(n);
  });
});

/** Independent probes of the examples and the first steps: each prints what happened (lines «REVA»). */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { createSql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { markEarlierExamples } from "../src/examples/earlier.js";
import { examplesOf } from "../src/examples/marks.js";
import { purgeExpired } from "../src/lib/retention.js";
import { healthDeps, tenantHealth } from "../src/platform/health.js";
import { consoleApp, lockWaiters, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const server = fileURLToPath(new URL("..", import.meta.url));
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const shell = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("SEED_")));
const say = (what: string, x: unknown) => console.log(`REVA ${what}: ${typeof x === "string" ? x : JSON.stringify(x)}`);
type App = ConsoleApp & { owner: string; tenant: string };

async function installed(o: { args?: string[]; env?: Record<string, string>; base?: string } = {}): Promise<App> {
  const base = o.base ?? "https://assistant.example.org";
  const sql = createSql(DB!, 1);
  await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await migrate(sql);
  await sql.end({ timeout: 5 });
  const r = spawnSync(process.execPath, [tsx, "src/cli/seed.ts", ...(o.args ?? [])], {
    cwd: server, encoding: "utf8",
    env: { ...shell, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", NODE_ENV: "test", PUBLIC_BASE_URL: base, DEFAULT_LANGUAGE: "it", ...o.env },
  });
  expect(r.status, r.stderr).toBe(0);
  const owner = /ga_admin_\S+/.exec(r.stdout)![0];
  const a = await consoleApp(DB!, { PUBLIC_BASE_URL: base, DEFAULT_LANGUAGE: "it" }, { keepSchema: true });
  await a.sql`DELETE FROM tenants WHERE id = ${a.tenantId}`;
  const [t] = await a.sql<{ id: string }[]>`SELECT id FROM tenants WHERE kind = 'customer'`;
  return { ...a, owner, tenant: t!.id, admin: (m, p, b) => a.call(owner, m, p, b) };
}

describe.skipIf(!DB)("probes", () => {
  let a: App;
  afterEach(async () => a?.close());
  const list = async (path: string) => { const { body } = await a.admin("GET", path); return (Array.isArray(body) ? body : body.items) as any[]; };
  const setup = async (token = a.owner) => (await a.call(token, "GET", "/setup")).body;
  const done = (s: any) => s.steps.filter((x: any) => x.done).map((x: any) => x.id).join(",");
  const remove = (rev: string, token = a.owner) => a.call(token, "DELETE", `/examples?revision=${rev}`);
  const forget = () => a.sql`DELETE FROM instance_settings WHERE key = 'examples'`;
  const items = async () => (await examplesOf(a.sql, a.tenant)).items.map((x) => `${x.kind}:${x.name}`).sort();
  const pub = async (method: string, path: string, body?: unknown, token?: string, origin?: string) => {
    const r = await a.app.request(path, { method, headers: { "x-forwarded-for": "198.51.100.7", ...(origin ? { origin } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let j: any = null; try { j = JSON.parse(text); } catch { j = text.slice(0, 300); }
    return { status: r.status, body: j };
  };
  const visit = async (widgetId: string, n: number, origin?: string, question = "Come si inserisce?") => {
    const s = await pub("POST", "/v1/sessions", { widgetId, anonymousId: `visitor-${String(n).padStart(20, "0")}` }, undefined, origin);
    if (s.status !== 201) return s;
    const c = await pub("POST", "/v1/conversations", {}, s.body.token, origin);
    const r = c.status === 201 ? await pub("POST", `/v1/conversations/${c.body.id}/runs`, { content: question }, s.body.token, origin) : c;
    return { status: r.status, body: r.body, token: s.body.token, conversation: c.body.id };
  };
  const settle = async () => { for (let i = 0; i < 100; i++) { const [x] = await a.sql<{ n: number }[]>`SELECT count(*)::int n FROM runs WHERE status IN ('queued','running')`; if (!x!.n) return; await new Promise((r) => setTimeout(r, 100)); } };


  const day = (n: number) => new Date(Date.now() - n * 86_400_000);
  const offered = async () => { const s = await setup(); return s.examples ? { n: s.examples.remove.length, conversations: s.examples.conversations, since: s.examples.since?.slice(0, 10), stay: s.examples.stay.map((x: any) => `${x.kind} ${x.reason} ${x.by}`) } : null; };

  it("50 an installation at work for a year, of which one visit is still kept", async () => {
    a = await installed({ base: "https://www.example.org/assistente" });
    const [w] = await list("/widgets");
    for (const t of ["widgets", "assistants", "knowledge_sources", "tenants"]) await a.sql.unsafe(`UPDATE ${t} SET created_at = created_at - interval '1 year', updated_at = updated_at - interval '1 year'`);
    await a.sql`UPDATE assistant_versions SET created_at = created_at - interval '1 year'`; await a.sql`UPDATE documents SET created_at = created_at - interval '1 year', updated_at = updated_at - interval '1 year'`;
    say("50 visitor", (await visit(w.id, 1, "https://www.example.org")).status); await settle();
    await forget(); await markEarlierExamples(a.sql);
    say("50 recognised after the upgrade", [await items(), await offered()]);
  }, 60_000);

  it("40 visitors further apart than the conversations are kept", async () => {
    a = await installed({ base: "https://www.example.org/assistente" });
    const [w] = await list("/widgets");
    for (const [n, ago] of [[1, 100], [2, 0]] as const) {
      const v = await visit(w.id, n, "https://www.example.org"); await settle();
      await a.sql`UPDATE conversations SET created_at = ${day(ago)}, updated_at = ${day(ago)} WHERE id = ${v.conversation as string}`;
      await a.sql`DELETE FROM usage_ledger`; await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) VALUES (${a.tenant}, ${w.id}, ${day(ago)}::date, 1)`;
      if (ago) await purgeExpired(a.sql, 30);
    }
    say("40 after two visits, 100 days apart", await offered());
  }, 60_000);

  it("51 why the lists are slower", async () => {
    a = await installed();
    const [w] = await list("/widgets"); const [as] = await list("/assistants");
    await a.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, created_at) SELECT 'cnv_x' || i, ${a.tenant}, ${as.id}, ${w.id}, 'visitor-' || i, 'anonymous', now() - (i % 300) * interval '1 day' FROM generate_series(1, 200000) i`;
    await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) SELECT ${a.tenant}, ${w.id}, (now() AT TIME ZONE 'UTC')::date - i, 600 FROM generate_series(0, 299) i`;
    await a.sql`ANALYZE`;
    const time = async (p: string) => { const out: number[] = []; for (let i = 0; i < 5; i++) { const t = performance.now(); await a.admin("GET", p); out.push(Math.round(performance.now() - t)); } return out; };
    say("51 used for 300 days: /widgets ms", await time("/widgets"));
    await a.sql.unsafe(`ALTER DATABASE ${new URL(DB!).pathname.slice(1)} SET jit = off`);
    const s2 = createSql(DB!, 1); const t0: number[] = []; for (let i = 0; i < 4; i++) { const t = performance.now(); await examplesOf(s2, a.tenant); t0.push(Math.round(performance.now() - t)); }
    await a.sql.unsafe(`ALTER DATABASE ${new URL(DB!).pathname.slice(1)} RESET jit`); const s3 = createSql(DB!, 1); const t1: number[] = []; for (let i = 0; i < 4; i++) { const t = performance.now(); await examplesOf(s3, a.tenant); t1.push(Math.round(performance.now() - t)); }
    say("51 the marks alone, jit off / as it is", [t0, t1]); await s2.end(); await s3.end();
    await a.sql`UPDATE instance_settings SET value = jsonb_set(value, '{items}', '{}'::jsonb) WHERE key = 'examples'`; say("51 with no marks: /widgets ms", await time("/widgets"));
  }, 120_000);
});

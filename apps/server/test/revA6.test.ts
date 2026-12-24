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
import { deleteTenant } from "../src/platform/tenants.js";
import { getAssistant } from "../src/db/store.js";
import { requestHandoff } from "../src/runs/handoff.js";
import { keepingExamples, noteUse } from "../src/examples/marks.js";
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

  const uday = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  /** `n` days go by: everything dated moves back. */
  const pass = async (n: number) => {
    await a.sql`UPDATE conversations SET created_at = created_at - make_interval(days => ${n}), updated_at = updated_at - make_interval(days => ${n}), handoff_at = handoff_at - make_interval(days => ${n})`;
    const rows = await a.sql<{ tenant_id: string; widget_id: string; day: string; runs: number }[]>`DELETE FROM usage_ledger RETURNING tenant_id, widget_id, (day - ${n}::int)::text AS day, runs::int AS runs`;
    for (const r of rows) await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) VALUES (${r.tenant_id}, ${r.widget_id}, ${r.day}::date, ${r.runs})`;
    const [s] = await a.sql<{ value: any }[]>`SELECT value FROM instance_settings WHERE key = 'examples'`;
    const used = Object.fromEntries(Object.entries(s!.value.used ?? {}).map(([k, v]) => [k, typeof v === "string" ? new Date(Date.parse(v) - n * 86_400_000).toISOString().slice(0, 10) : v]));
    if (s!.value.used) await a.sql`UPDATE instance_settings SET value = value || ${a.sql.json({ used } as never)} WHERE key = 'examples'`;
  };

  it("70 visits, clean-ups, deletions, erasures and changes of language in any order", async () => {
    let rnd = 7; const r = (n: number) => (rnd = (rnd * 48271) % 2147483647) % n;
    const bad: string[] = []; let used = 0, notUsed = 0, checks = 0;
    a = await installed({ args: ["--demo-gallery"] });
    const ws = await list("/widgets"); const op = await a.user("owner", "op@example.org", a.tenant);
    const [clean] = await a.sql<{ value: any }[]>`SELECT value FROM instance_settings WHERE key = 'examples'`;
    for (let round = 0; round < 60; round++) {
      await a.sql`DELETE FROM conversations`; await a.sql`DELETE FROM usage_ledger`; await a.sql`UPDATE instance_settings SET value = ${a.sql.json(clean!.value)} WHERE key = 'examples'`;
      const w = ws[round % ws.length]; const days = new Set<number>(); let now = 0, handed = false, n = 0; const log: string[] = [];
      for (let step = 0; step < 9; step++) {
        const e = r(100);
        if (e < 32) { const [x] = await a.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES (${`cnv_r${round}_${n++}`}, ${a.tenant}, ${w.assistantId}, ${w.id}, ${`visitor-${round}-${n}-000000000000`}, 'anonymous') RETURNING id`; void x; await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) VALUES (${a.tenant}, ${w.id}, ${uday(0)}::date, 1) ON CONFLICT DO NOTHING`; days.add(now); log.push(`visit@${now}`); }
        else if (e < 55) { const d = 1 + r(50); now += d; await pass(d); log.push(`+${d}d`); }
        else if (e < 72) { await purgeExpired(a.sql, 30); log.push("clean-up"); }
        else if (e < 82) { const [c] = await a.sql`SELECT id FROM conversations ORDER BY random() LIMIT 1`; if (c) { await a.admin("DELETE", `/conversations/${c.id}`); log.push("deleted"); } }
        else if (e < 90) { const [c] = await a.sql`SELECT subject_id FROM conversations ORDER BY random() LIMIT 1`; if (c) { await a.admin("DELETE", `/subjects/${c.subject_id}`); log.push("erased"); } }
        else if (e < 94) { const [c] = await a.sql`SELECT id FROM conversations ORDER BY random() LIMIT 1`; if (c) { const x = await a.call(op.token, "POST", `/conversations/${c.id}/assign`, {}); if (x.status === 200) handed = true; log.push(`taken ${x.status}`); } }
        else { await a.sql.begin((tx) => keepingExamples(tx as never, a.tenant, async () => undefined)); log.push("rewritten"); }
        const truth = handed || days.size > 1; const is = (await examplesOf(a.sql, a.tenant)).ids.has(w.id); checks++;
        if (truth === is) { bad.push(`${round}: ${truth ? "USED BUT AN EXAMPLE" : "untouched but theirs"}: ${log.join(", ")}`); break; }
        if (step === 8) truth ? used++ : notUsed++;
      }
    }
    say("70 checks, ended used, ended not used, wrong", [checks, used, notUsed, bad.length]); for (const x of bad.slice(0, 6)) say("70", x);
  }, 300_000);

  it("71 clean-ups, take-overs, notes and the change of language at once", async () => {
    a = await installed({ args: ["--demo-gallery"] }); const ws = await list("/widgets"); const op = await a.user("owner", "op@example.org", a.tenant);
    let lost = 0; const st: Record<string, number> = {};
    const [clean] = await a.sql<{ value: any }[]>`SELECT value FROM instance_settings WHERE key = 'examples'`;
    for (let round = 0; round < 25; round++) {
      await a.sql`DELETE FROM conversations`; await a.sql`DELETE FROM usage_ledger`; await a.sql`UPDATE instance_settings SET value = ${a.sql.json(clean!.value)} WHERE key = 'examples'`;
      for (const [i, w] of ws.entries()) await a.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, created_at, updated_at) VALUES (${`cnv_q${round}_${i}`}, ${a.tenant}, ${w.assistantId}, ${w.id}, ${`visitor-${round}-${i}-000000000000`}, 'anonymous', now() - interval '29 days', now())`;
      const take = (i: number) => a.call(op.token, "POST", `/conversations/cnv_q${round}_${i}/assign`, {}).then((x) => { st[x.status] = (st[x.status] ?? 0) + 1; });
      await Promise.all([take(0), noteUse(a.sql), take(1), a.sql.begin((tx) => keepingExamples(tx as never, a.tenant, async () => { await new Promise((x) => setTimeout(x, round % 4 * 5)); })), take(2), purgeExpired(a.sql, 30), take(3), noteUse(a.sql), take(4), a.admin("POST", "/examples/keep")]);
      await a.sql`DELETE FROM conversations`; await a.sql`DELETE FROM usage_ledger`;
      const ids = (await examplesOf(a.sql, a.tenant)).ids; const wrong = ws.slice(0, 5).filter((w) => ids.has(w.id)).length; lost += wrong;
      if (ws.slice(5).some((w) => !ids.has(w.id))) say("71 an untouched one became theirs", round);
    }
    say("71 take-overs, notes lost", [st, lost]);
  }, 300_000);

  it("72 the upgrade of an installation nobody touched, where conversations are kept 90 days", async () => {
    for (const days of [0, 90]) {
      a = await installed({ args: ["--demo-gallery"] });
      const y = a.sql`interval '200 days'`;
      for (const t of ["tenants", "assistants", "assistant_versions", "documents", "knowledge_sources", "widgets", "eval_suites", "eval_cases"]) await a.sql`UPDATE ${a.sql(t)} SET created_at = created_at - ${y}`;
      for (const t of ["knowledge_sources", "widgets", "documents", "eval_suites", "eval_cases"]) await a.sql`UPDATE ${a.sql(t)} SET updated_at = updated_at - ${y}`;
      await forget(); await markEarlierExamples(a.sql, days);
      const s = await setup();
      say(`72 kept ${days || "for ever"}`, [(await items()).length, "steps done:", done(s), "offered:", await offered(), "marked in the lists:", (await Promise.all(["/widgets", "/assistants", "/sources", "/evals"].map(list))).map((l) => l.filter((x) => x.example).length), "to check:", (await a.admin("GET", "/readiness")).body.items.filter((x: any) => !x.example && !x.ready).length]);
      if (!days) await a.close();
    }
  }, 120_000);

  it("73 how long the lists take", async () => {
    a = await installed(); const [w] = await list("/widgets"); const [as] = await list("/assistants");
    const time = async (p: string) => { const out: number[] = []; for (let i = 0; i < 5; i++) { const t = performance.now(); await a.admin("GET", p); out.push(Math.round(performance.now() - t)); } return out; };
    const all = async (what: string) => say(`73 ${what}: /widgets /assistants /setup ms`, [await time("/widgets"), await time("/assistants"), await time("/setup")]);
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    for (let i = 0; i < 60; i++) await a.admin("POST", "/widgets", { assistantId: own.id, name: `Sito ${i}`, allowedOrigins: [`https://s${i}.example.org`] });
    await a.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, created_at) SELECT 'cnv_y' || i, ${a.tenant}, ${own.id}, (ARRAY(SELECT id FROM widgets WHERE assistant_id = ${own.id}))[1 + i % 60], 'visitor-' || i, 'anonymous', now() - (i % 300) * interval '1 day' FROM generate_series(1, 200000) i`;
    await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) SELECT ${a.tenant}, w.id, (now() AT TIME ZONE 'UTC')::date - i, 5 FROM widgets w, generate_series(0, 299) i WHERE w.assistant_id = ${own.id}`;
    await a.sql`ANALYZE`; await all("60 sites of theirs, 200k conversations, the example not used");
    await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) SELECT ${a.tenant}, ${w.id}, (now() AT TIME ZONE 'UTC')::date - i, 5 FROM generate_series(0, 299) i`;
    await a.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, created_at) SELECT 'cnv_z' || i, ${a.tenant}, ${as.id}, ${w.id}, 'visitor-' || i, 'anonymous', now() - (i % 300) * interval '1 day' FROM generate_series(1, 200000) i`;
    await a.sql`ANALYZE`; await all("and the first widget used, 200k conversations");
    await noteUse(a.sql); await all("and noted as used");
  }, 300_000);

  it("74 the ways to a person, then the conversation deleted", async () => {
    a = await installed(); const [w] = await list("/widgets"); const [as] = await list("/assistants"); const op = await a.user("owner", "op@example.org", a.tenant);
    const [clean] = await a.sql<{ value: any }[]>`SELECT value FROM instance_settings WHERE key = 'examples'`; let n = 0;
    const ways: [string, (id: string, v: any) => Promise<any>][] = [
      ["taken", (id) => a.call(op.token, "POST", `/conversations/${id}/assign`, {})],
      ["answered", (id) => a.call(op.token, "POST", `/conversations/${id}/reply`, { content: "Rispondo io." })],
      ["asked by the visitor", (id, v) => pub("POST", `/v1/conversations/${id}/handoff`, {}, v.token)],
    ];
    for (const [what, go] of ways) {
      await a.sql`DELETE FROM usage_ledger`; await a.sql`UPDATE instance_settings SET value = ${a.sql.json(clean!.value)} WHERE key = 'examples'`;
      const v = await visit(w.id, ++n); await settle(); const x = await go(v.conversation as string, v); await a.admin("DELETE", `/conversations/${v.conversation}`);
      say(`74 ${what}`, [x.status, "still an example:", (await examplesOf(a.sql, a.tenant)).ids.has(w.id)]);
    }
    void as; void getAssistant; void requestHandoff; void deleteTenant;
  }, 60_000);
});

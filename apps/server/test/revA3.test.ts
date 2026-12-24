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

  it("40 visitors further apart than the conversations are kept", async () => {
    a = await installed({ base: "https://www.example.org/assistente" });
    const [w] = await list("/widgets");
    for (const [n, ago] of [[1, 100], [2, 0]] as const) {
      const v = await visit(w.id, n, "https://www.example.org"); await settle();
      await a.sql`UPDATE conversations SET created_at = ${day(ago)}, updated_at = ${day(ago)} WHERE id = ${v.conversation as string}`;
      await a.sql`DELETE FROM usage_ledger`; await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) VALUES (${a.tenant}, ${w.id}, ${day(ago)}::date, 1)`;
      say(`40 visit ${ago} days ago, before the hourly purge`, [(await items()).length, await offered()]);
      if (ago) say("40 purged (30 days)", [await purgeExpired(a.sql, 30), (await items()).length]);
    }
  }, 60_000);

  it("41 visitors writing while the examples go", async () => {
    const seen: Record<string, number> = {}; const count = (k: string) => (seen[k] = (seen[k] ?? 0) + 1);
    for (let round = 0; round < 6; round++) {
      a = await installed({ args: ["--demo-gallery"] });
      const ws = (await list("/widgets")).slice(0, 5);
      const open: any[] = []; for (let i = 0; i < 10; i++) open.push(await visit(ws[i % 5].id, i));
      await settle();
      let go = true;
      const writers = open.map(async (v, i) => { let n = 0; while (go && n++ < 60) { const r = await pub("POST", `/v1/conversations/${v.conversation}/runs`, { content: `Ancora ${n}` }, v.token); count(`message ${r.status}`); if (r.status === 404 || r.status === 401) break; await new Promise((x) => setTimeout(x, 3 + i)); } });
      const s = await setup(); await new Promise((r) => setTimeout(r, 40));
      const t0 = performance.now(); const [r1, r2] = await Promise.all([remove(s.examples.revision), remove(s.examples.revision)]);
      count(`removals ${[r1.status, r2.status].sort()} (${r1.body?.error?.code ?? ""}${r2.body?.error?.code ?? ""})`); const ms = Math.round(performance.now() - t0);
      go = false; await Promise.all(writers); await settle();
      const [left] = await a.sql`SELECT (SELECT count(*)::int FROM widgets) w, (SELECT count(*)::int FROM conversations) c, (SELECT count(*)::int FROM runs) r, (SELECT count(*)::int FROM messages) m`;
      say(`41 round ${round}`, [ms, left]); if (round < 5) await a.close();
    }
    say("41 all", seen);
  }, 300_000);

  it("42 somebody edits one at the moment of the click", async () => {
    const out: Record<string, number> = {};
    const edits: [string, (x: any) => Promise<any>, (x: any) => any][] = [
      ["widget", (x) => a.admin("PATCH", `/widgets/${x.w.id}`, { name: "Nostro" }), (x) => a.sql`SELECT count(*)::int n FROM widgets WHERE id = ${x.w.id}`],
      ["assistant", (x) => a.admin("PATCH", `/assistants/${x.as.id}`, { greeting: "Nostro" }), (x) => a.sql`SELECT count(*)::int n FROM assistants WHERE id = ${x.as.id}`],
      ["source", (x) => a.admin("PATCH", `/sources/${x.src.id}`, { description: "Nostro" }), (x) => a.sql`SELECT count(*)::int n FROM knowledge_sources WHERE id = ${x.src.id}`],
      ["page", (x) => a.admin("PUT", `/sources/${x.src.id}/documents`, { externalId: "nostra", title: "Nostra", content: "Aperto il lunedi." }), () => a.sql`SELECT count(*)::int n FROM documents WHERE external_id = 'nostra'`],
      ["question", (x) => a.admin("POST", `/evals/${x.ev.id}/cases`, { cases: [{ question: "Nostra?" }] }), () => a.sql`SELECT count(*)::int n FROM eval_cases WHERE question = 'Nostra?'`],
      ["new widget on it", (x) => a.admin("POST", "/widgets", { assistantId: x.as.id, name: "Nostro", allowedOrigins: ["https://www.example.org"] }), () => a.sql`SELECT count(*)::int n FROM widgets WHERE name = 'Nostro'`],
      ["their assistant takes its source", (x) => a.admin("POST", "/assistants", { name: "Nostro", sourceIds: [x.src.id] }), (x) => a.sql`SELECT count(*)::int n FROM knowledge_sources WHERE id = ${x.src.id}`],
    ];
    for (const [what, edit, there] of edits) for (const wait of [0, 4, 10, 25]) {
      a = await installed({ args: ["--demo-gallery"] });
      const [w, as, src, ev] = (await Promise.all(["/widgets", "/assistants", "/sources", "/evals"].map(list))).map((l) => l[1]); const x = { w, as, src, ev };
      const s = await setup();
      const removing = remove(s.examples.revision); await new Promise((r) => setTimeout(r, wait));
      const e = await edit(x); const r = await removing; const [n] = await there(x);
      const k = `${what}: edit ${e.status}, removal ${r.status}, there ${n.n}`; out[k] = (out[k] ?? 0) + 1;
      await a.close();
    }
    say("42", out); a = await installed();
  }, 600_000);

  it("43 an owner or administrator limited to some sites", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    const sites: any[] = []; for (const n of ["uno", "due"]) sites.push((await a.admin("POST", "/widgets", { assistantId: own.id, name: n, allowedOrigins: [`https://${n}.example.org`] })).body.widget);
    for (const role of ["owner", "admin", "editor"] as const) {
      const u = await a.user(role, `${role}@example.org`, a.tenant);
      await a.sql`UPDATE console_users SET widget_scope = ARRAY[${sites[1].id}]::text[] WHERE id = ${u.id}`.catch((e: Error) => say(`43 ${role} cannot be limited`, e.message));
      const g = await a.call(u.token, "GET", "/setup"); const s = await setup();
      say(`43 ${role}`, [g.status, g.body.steps?.filter((x: any) => x.widgetId).map((x: any) => [x.id, x.widgetId === sites[1].id ? "theirs" : "ANOTHER'S"]), "examples", !!g.body.examples, (await remove(s.examples?.revision, u.token)).status, (await a.call(u.token, "POST", "/examples/keep")).status, "figures", (await a.call(u.token, "GET", "/overview?days=7")).status]);
    }
  }, 120_000);

  it("44 the first run while the embedding model is down", async () => {
    for (const [what, embed] of [["refuses", async () => { throw new Error("down"); }], ["answers late", (_t: string[], sig?: AbortSignal) => new Promise<number[][]>((_, no) => { sig?.addEventListener("abort", () => no(new Error("late"))); setTimeout(() => no(new Error("late")), 20000); })]] as const) {
      a = await installed({ env: { DEFAULT_LANGUAGE: "en" } });
      (a.s.ingest as any).embeddings = { model: "m", batchSize: 8, embed };
      const t = performance.now(); const r = await a.admin("PUT", "/settings/installation", { language: "it", organization: "Ente" });
      say(`44 ${what}`, [r.status, Math.round(performance.now() - t), await items(), (await a.sql`SELECT title FROM documents ORDER BY external_id`).map((x) => x.title)]);
      if (what === "refuses") await a.close();
    }
  }, 120_000);

  it("45 one day of many conversations on the example, and a hundred sites", async () => {
    a = await installed();
    const [w] = await list("/widgets"); const [as] = await list("/assistants");
    await a.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) SELECT 'cnv_x' || i, ${a.tenant}, ${as.id}, ${w.id}, 'visitor-' || i, 'anonymous' FROM generate_series(1, 200000) i`;
    await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) VALUES (${a.tenant}, ${w.id}, (now() AT TIME ZONE 'UTC')::date, 200000)`;
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    for (let i = 0; i < 100; i++) await a.admin("POST", "/widgets", { assistantId: own.id, name: `Sito ${i}`, allowedOrigins: [`https://s${i}.example.org`] });
    await a.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) SELECT 'cnv_y' || w.id || i, ${a.tenant}, ${own.id}, w.id, 'visitor-' || i, 'anonymous' FROM widgets w, generate_series(1, 3000) i WHERE w.assistant_id = ${own.id}`;
    await a.sql`ANALYZE`;
    for (const p of ["/setup", "/widgets", "/assistants", "/sources", "/overview?days=7", "/readiness"]) { const out: number[] = []; for (let i = 0; i < 4; i++) { const t = performance.now(); await a.admin("GET", p); out.push(Math.round(performance.now() - t)); } say(`45 ${p} ms`, out); }
    const s = await setup(); say("45 offered", [s.examples?.remove.length, s.examples?.conversations]);
    const t = performance.now(); const r = await remove(s.examples.revision); say("45 removal", [r.status, Math.round(performance.now() - t)]);
  }, 300_000);
});

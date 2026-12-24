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
import { healthDeps, tenantHealth } from "../src/platform/health.js";
import { pushKeys } from "../src/inbox/alerts.js";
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
  await pushKeys({ sql: a.sql, cfg: a.s.cfg, key: a.s.secretsKey, log: a.s.log }, { make: true });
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

  it("20 a model that is there but does not answer", async () => {
    a = await installed();
    const st = async (id: string) => (await setup()).steps.find((x: any) => x.id === id);
    const P = { name: "M", provider: "openai-compatible", baseUrl: "https://nothing.example.org/v1", model: "m", apiKey: "sk-not-a-key" };
    for (const [what, body] of [["a server that does not answer", P], ["an address this server may not call", { ...P, baseUrl: "http://10.9.8.7:11434/v1" }], ["past its last day", { ...P, availableUntil: "2020-01-01" }], ["switched off", { ...P, enabled: false }], ["for another model type only", { ...P, aliases: ["fast"] }]] as [string, any][]) {
      const r = await a.admin("POST", "/model-connections", body);
      if (r.status > 299) { say(`20 ${what}`, [r.status, r.body]); continue; }
      const { body: ready } = await a.admin("GET", "/readiness");
      say(`20 ${what}`, [(await st("model")).done, "the site's check:", ready.items[0].items.filter((i: any) => /model|quotes/.test(i.id + (i.code ?? ""))).map((i: any) => [i.id, i.state, i.code])]);
      await a.admin("DELETE", `/model-connections/${r.body.id}`);
    }
  }, 60_000);

  it("21 is it said that a request would be heard by nobody, on the first widget in use", async () => {
    a = await installed({ base: "https://www.example.org/assistente" });
    const [w] = await list("/widgets");
    const nobody = async () => (await a.admin("GET", "/overview?days=7")).body.attention.nobodyAlerted;
    say("21 recorded", await nobody()); await forget(); say("21 not known as an example (as in 1.0.58)", await nobody());
    await visit(w.id, 1, "https://www.example.org"); await settle(); await markEarlierExamples(a.sql); say("21 recognised, with a visitor of the real site", await nobody());
  }, 60_000);

  it("22 one widget deleted by hand while a visitor starts, for comparison", async () => {
    a = await installed(); const [w] = await list("/widgets");
    let go!: () => void; const wait = new Promise<void>((r) => (go = r));
    const holding = a.sql.begin(async (tx) => { await tx`SELECT 1 FROM widgets WHERE id = ${w.id} FOR UPDATE`; await tx`DELETE FROM widgets WHERE id = ${w.id}`; await wait; });
    const v = visit(w.id, 1); await lockWaiters(a.sql, 1); go(); await holding; const r = await v; say("22 the visitor", [r.status, r.body]);
  }, 60_000);

  it("23 a conversation handed to a person, with their reply", async () => {
    a = await installed(); const [w] = await list("/widgets");
    const v = await visit(w.id, 1); await settle(); const op = await a.user("agent", "op@example.org", a.tenant);
    const h1 = await pub("POST", `/v1/conversations/${v.conversation}/handoff`, { email: "persona@example.org" }, v.token as string);
    const r = await a.call(op.token, "POST", `/conversations/${v.conversation}/reply`, { content: "Le rispondo io." });
    say("23 handed, replied", [h1.status, r.status, r.status > 299 ? r.body : ""]);
    const s = await setup(); say("23 offered", [s.examples?.remove.map((x: any) => x.kind), s.examples?.conversations, s.examples?.stay]);
    say("23 waiting for a person now", (await a.sql`SELECT count(*)::int n FROM conversations WHERE handoff_at IS NOT NULL`)[0]);
    say("23 removal", (await remove(s.examples.revision)).status); say("23 left", (await a.sql`SELECT count(*)::int n FROM conversations`)[0]);
  }, 60_000);

  it("24 two servers start at once on an installation of before", async () => {
    a = await installed({ args: ["--demo-gallery"] }); await forget();
    const r = await Promise.allSettled([markEarlierExamples(a.sql), markEarlierExamples(a.sql), markEarlierExamples(a.sql)]);
    say("24", [r.map((x) => (x.status === "rejected" ? String(x.reason).slice(0, 80) : "ok")), (await items()).length]);
  }, 60_000);
});

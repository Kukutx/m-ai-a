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

  it("1 text rewritten soon after the first setup, then an upgrade", async () => {
    a = await installed();
    const [src] = await list("/sources");
    const { body: docs } = await a.admin("GET", `/sources/${src.id}/documents`);
    const d = docs[0];
    const put = await a.admin("PUT", `/sources/${src.id}/documents`, { externalId: d.externalId, title: "Orari dello sportello", content: "Lo sportello è aperto il lunedì dalle 9 alle 12. Testo scritto dall'ente, senza altra copia." });
    say("1 put", [put.status, put.body, d.externalId]);
    say("1 before forget (recorded by this version)", await items());
    await forget();
    await markEarlierExamples(a.sql);
    say("1 recognised after upgrade", await items());
    const s = await setup();
    say("1 offered", s.examples);
    const r = await remove(s.examples.revision);
    say("1 removal", r);
    say("1 own text left", (await a.sql`SELECT count(*)::int n FROM chunks WHERE content LIKE '%scritto dall%'`)[0]);
  }, 60_000);

  it("2 a question added soon to an example's test set, then an upgrade", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    const [e, e2] = await list("/evals");
    await a.admin("POST", `/evals/${e.id}/cases`, { cases: [{ question: "Domanda dell'ente: a che ora aprite?" }] });
    const { body: cases } = await a.admin("GET", `/evals/${e2.id}/cases`);
    await a.admin("DELETE", `/evals/${e2.id}/cases/${cases.items[0].id}`);
    await forget(); await markEarlierExamples(a.sql);
    say("2 suites still examples", (await items()).filter((x) => x.includes(e.name) || x.includes(e2.name)));
  }, 120_000);

  it("3 their pages in the first setup's source, the assistant and the widget as they were, used by a server without Origin", async () => {
    a = await installed();
    const [src] = await list("/sources"); const [w] = await list("/widgets");
    for (let i = 0; i < 5; i++) await a.admin("PUT", `/sources/${src.id}/documents`, { externalId: `ente-${i}`, title: `Servizio ${i}`, content: `Il servizio ${i} dell'ente si chiede allo sportello numero ${i}.` });
    for (let i = 0; i < 6; i++) { const v = await visit(w.id, i, undefined, `Dove si chiede il servizio ${i}?`); if (i === 0) say("3 visitor", [v.status]); }
    await settle();
    await a.sql`UPDATE conversations SET created_at = created_at - (random() * interval '120 days')`;
    for (const how of ["recorded", "recognised"]) {
      if (how === "recognised") { await forget(); await markEarlierExamples(a.sql); }
      const s = await setup();
      say(`3 ${how}: steps done`, done(s)); say(`3 ${how}: offered`, s.examples);
    }
    say("3 health for the provider", (await tenantHealth(healthDeps(a.s), [a.tenant], { sites: true })).get(a.tenant)!.sites);
    say("3 nobodyAlerted", (await a.admin("GET", "/overview?days=30")).body.attention.nobodyAlerted);
    const s = await setup(); const r = await remove(s.examples.revision);
    say("3 removal", [r.status, r.body.removed?.length]);
    say("3 left", (await a.sql`SELECT (SELECT count(*)::int FROM conversations) c, (SELECT count(*)::int FROM messages) m, (SELECT count(*)::int FROM widgets) w, (SELECT count(*)::int FROM assistants) a, (SELECT count(*)::int FROM documents) d`)[0]);
    say("3 the visitor afterwards", [(await visit(w.id, 50)).status]);
  }, 60_000);

  it("4 the server behind a path of the organization's own site: its page works with the first widget as it is", async () => {
    a = await installed({ base: "https://www.example.org/assistente" });
    const [w] = await list("/widgets");
    say("4 allowed", w.allowedOrigins);
    for (let i = 0; i < 4; i++) say("4 visitor from the site", [(await visit(w.id, i, "https://www.example.org")).status]);
    await settle();
    await forget(); await markEarlierExamples(a.sql);
    const s = await setup();
    say("4 steps done", done(s)); say("4 offered", s.examples); say("4 quickSetup", s.quickSetup);
  }, 60_000);

  it("5 what a person makes under the same names", async () => {
    a = await installed();
    const [src] = await list("/sources"); const [as] = await list("/assistants"); const [w] = await list("/widgets");
    const { body: docs } = await a.admin("GET", `/sources/${src.id}/documents`);
    // Their own assistant and site within the first minutes, the site called as the first one.
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    const { body: site } = await a.admin("POST", "/widgets", { assistantId: own.id, name: w.name, allowedOrigins: ["https://www.example.org"] });
    // An assistant made by the API with the same texts.
    const { body: same } = await a.admin("POST", "/assistants", { name: as.name, greeting: as.greeting, suggestions: as.suggestions, disclaimer: as.disclaimer, instructions: "Istruzioni dell'ente, scritte a mano." });
    // A source of the same name filled later with one of the pages.
    const { body: s2 } = await a.admin("POST", "/sources", { name: src.name, type: "manual" });
    await a.admin("PUT", `/sources/${s2.id}/documents`, { externalId: docs[0].externalId, title: "Titolo dell'ente", content: "Testo dell'ente." });
    await a.sql`UPDATE knowledge_sources SET created_at = created_at + interval '60 days' WHERE id = ${s2.id}`;
    await a.sql`UPDATE documents SET created_at = created_at + interval '60 days', updated_at = updated_at + interval '60 days' WHERE source_id = ${s2.id}`;
    await forget(); await markEarlierExamples(a.sql);
    const ids = (await examplesOf(a.sql, a.tenant)).ids;
    say("5 their site taken", ids.has(site.widget.id)); say("5 their assistant taken", ids.has(same.id)); say("5 their source taken", ids.has(s2.id));
    const s = await setup(); say("5 steps", s.steps); say("5 offered", s.examples);
    await a.admin("DELETE", `/widgets/${site.widget.id}`);
    const n = (await setup()).examples; const r = await remove(n.revision);
    say("5 removal", r.body); say("5 their assistant left", (await a.sql`SELECT count(*)::int n FROM assistants WHERE id = ${same.id}`)[0]); say("5 their source left", (await a.sql`SELECT count(*)::int n FROM knowledge_sources WHERE id = ${s2.id}`)[0]);
  }, 60_000);

  it("6 a verified answer, a draft and what else hangs from an example without changing it", async () => {
    a = await installed();
    const [src] = await list("/sources"); const [w] = await list("/widgets"); const [as] = await list("/assistants");
    const v = await visit(w.id, 1); await settle();
    const conv = v.conversation as string;
    const user = await a.user("agent", "op@example.org", a.tenant);
    const rep = await a.call(user.token, "POST", `/conversations/${conv}/messages`, { content: "Le rispondo io." });
    say("6 a colleague's reply", [rep.status, rep.status > 299 ? rep.body : ""]);
    say("6 answer into the first source", [(await a.admin("PUT", `/sources/${src.id}/answers`, { question: "Orari?", answer: "9-12" })).status]);
    const team = await a.admin("POST", "/teams", { name: "Anagrafe" }); say("6 team", team.status);
    say("6 still examples", await items());
    const s = await setup(); say("6 offered", s.examples);
    // A message more in a conversation already there, between the question and the click.
    const more = await pub("POST", `/v1/conversations/${conv}/runs`, { content: "Una domanda in più, dopo l'elenco" }, v.token as string);
    say("6 message meanwhile", more.status);
    const r = await remove(s.examples.revision); say("6 removal after another message", [r.status, r.body?.error?.details ?? ""]);
    await settle();
    say("6 rows that stay behind", (await a.sql`SELECT (SELECT count(*)::int FROM runs) runs, (SELECT count(*)::int FROM usage_ledger) ledger, (SELECT count(*)::int FROM searches) searches, (SELECT count(*)::int FROM readiness_confirmations) conf`.catch((e: Error) => [e.message]))[0]);
    void as;
  }, 60_000);

  it("7 two owners at once, a server stopped half way, a visitor arriving meanwhile", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    const [w] = await list("/widgets");
    const count = async () => (await a.sql`SELECT (SELECT count(*)::int FROM widgets) w, (SELECT count(*)::int FROM assistants) a, (SELECT count(*)::int FROM knowledge_sources) s, (SELECT count(*)::int FROM eval_suites) e, (SELECT count(*)::int FROM conversations) c`)[0];
    say("7 before", await count());
    let s = await setup();
    // Stopped half way: held by a lock on the last source, its connection ended.
    let release!: () => void; const held = new Promise<void>((r) => (release = r));
    const [last] = await a.sql<{ id: string }[]>`SELECT d.id FROM documents d ORDER BY d.id DESC LIMIT 1`;
    const holding = a.sql.begin(async (tx) => { await tx`SELECT 1 FROM documents WHERE id = ${last!.id} FOR UPDATE`; await held; });
    const cut = remove(s.examples.revision);
    await lockWaiters(a.sql, 1);
    // A visitor who comes while the deletion is under way.
    const late = visit(w.id, 77); await lockWaiters(a.sql, 2).catch(() => say("7 the visitor", "did not wait"));
    await a.sql`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%documents%'`;
    say("7 stopped half way", [(await cut).status]); say("7 the visitor meanwhile", (await late).status);
    release(); await holding; await settle();
    say("7 after the stop", await count());
    // Now to the end, a visitor waiting on it.
    s = await setup();
    let go!: () => void; const wait = new Promise<void>((r) => (go = r));
    const again = a.sql.begin(async (tx) => { await tx`SELECT 1 FROM documents WHERE id = ${last!.id} FOR UPDATE`; await wait; });
    const one = remove(s.examples.revision); const two = remove(s.examples.revision);
    await lockWaiters(a.sql, 2);
    const v = visit(w.id, 78); await lockWaiters(a.sql, 3).catch(() => say("7 the second visitor", "did not wait"));
    go(); await again;
    const [x, y] = await Promise.all([one, two]);
    say("7 two owners", [x.status, x.body?.error ?? "", y.status, y.body?.error ?? ""]);
    const vr = await v; say("7 the visitor on a widget going", [vr.status, vr.body]);
    say("7 after", await count());
  }, 120_000);

  it("8 used by their assistant, or by a person, in a save not committed yet", async () => {
    a = await installed();
    const [src] = await list("/sources"); const [w] = await list("/widgets");
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    const s = await setup();
    let release!: () => void; const held = new Promise<void>((r) => (release = r));
    const saving = a.sql.begin(async (tx) => { await tx`UPDATE assistants SET source_ids = ARRAY[${src.id}]::text[], version = version + 1 WHERE id = ${own.id}`; await held; });
    const removing = remove(s.examples.revision);
    await new Promise((r) => setTimeout(r, 700)); release(); await saving;
    say("8 removal beside a save that takes the source", [(await removing).status]);
    say("8 their assistant's sources", (await a.sql`SELECT source_ids, version FROM assistants WHERE id = ${own.id}`)[0]);
    a.close; await a.close();
    a = await installed();
    const [w2] = await list("/widgets"); void w;
    const u = await a.user("agent", "op@example.org", a.tenant);
    const s2 = await setup();
    let rel2!: () => void; const held2 = new Promise<void>((r) => (rel2 = r));
    const limiting = a.sql.begin(async (tx) => { await tx`UPDATE console_users SET widget_scope = ARRAY[${w2.id}]::text[] WHERE id = ${u.id}`; await held2; });
    const rem2 = remove(s2.examples.revision); await new Promise((r) => setTimeout(r, 700)); rel2(); await limiting;
    say("8 removal beside a person being limited", [(await rem2).status, (await a.sql`SELECT count(*)::int n FROM widgets`)[0]]);
  }, 90_000);

  it("9 who may", async () => {
    a = await installed();
    const s = await setup();
    for (const role of ["admin", "editor", "agent", "analyst", "viewer", "operator", "supervisor"] as any[]) {
      let u; try { u = await a.user(role, `${role}@example.org`, a.tenant); } catch { continue; }
      const g = await a.call(u.token, "GET", "/setup"); const d = await remove(s.examples.revision, u.token); const k = await a.call(u.token, "POST", "/examples/keep");
      say(`9 ${role}`, [g.status, g.body?.examples ?? g.body?.error?.details, d.status, k.status]);
    }
    // Another organization with an owner's key.
    const other = await createTenant(a.sql, "Altra"); const k = generateAdminKey(); await insertAdminKey(a.sql, other, "x", k.hash, k.prefix);
    const o = await setup(k.key); say("9 other org sees", [o.examples, done(o)]);
    say("9 other org deletes with the first one's revision", [(await remove(s.examples.revision, k.key)).status]);
    say("9 other org keeps", [(await a.call(k.key, "POST", "/examples/keep")).status, (await setup()).examples.offered]);
    say("9 no revision", [(await a.admin("DELETE", "/examples")).status]);
    say("9 no credentials", [(await a.app.request("/v1/admin/setup")).status, (await a.app.request("/v1/admin/examples?revision=x", { method: "DELETE" })).status]);
    for (const scope of ["read", "knowledge", "write", "analytics"]) { const r = await a.admin("POST", "/keys", { name: scope, scopes: [scope] }); if (r.status < 300) { const key = r.body.key ?? r.body.secret; say(`9 key ${scope}`, [(await a.call(key, "GET", "/setup")).status, (await remove(s.examples.revision, key)).status, (await a.call(key, "POST", "/examples/keep")).status]); } else if (scope === "read") say("9 key", r.body); }
    say("9 still there", await items());
  }, 60_000);

  it("10 the steps", async () => {
    a = await installed();
    const st = async (id: string) => (await setup()).steps.find((x: any) => x.id === id);
    for (const [what, body] of [
      ["a server that does not answer", { name: "M", provider: "openai", baseUrl: "https://nothing.example.org/v1", model: "m", apiKey: "sk-not-a-key" }],
      ["an address this server may not call", { name: "M", provider: "openai", baseUrl: "http://10.9.8.7:11434/v1", model: "m", apiKey: "x" }],
      ["past its last day", { name: "M", provider: "openai", baseUrl: "https://nothing.example.org/v1", model: "m", apiKey: "x", availableUntil: "2020-01-01" }],
      ["switched off", { name: "M", provider: "openai", baseUrl: "https://nothing.example.org/v1", model: "m", apiKey: "x", enabled: false }],
      ["for another model type only", { name: "M", provider: "openai", baseUrl: "https://nothing.example.org/v1", model: "m", apiKey: "x", aliases: ["fast"] }],
    ] as [string, any][]) {
      const r = await a.admin("POST", "/model-connections", body);
      if (r.status > 299) { say(`10 model, ${what}`, [r.status, r.body]); continue; }
      const { body: ready } = await a.admin("GET", "/readiness");
      say(`10 model, ${what}`, [await st("model"), "check:", ready.items[0].items.find((i: any) => /model/.test(i.id))]);
      await a.admin("DELETE", `/model-connections/${r.body.id}`);
    }
    const { body: src } = await a.admin("POST", "/sources", { name: "Mie pagine", type: "manual" });
    await a.admin("PUT", `/sources/${src.id}/documents`, { externalId: "x", title: "X", content: "Pagina." });
    say("10 knowledge read by no assistant", await st("knowledge"));
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    for (const origins of [["*"], ["http://192.168.1.20"], ["http://127.0.0.2:3000"], ["http://app.localhost:3000"], ["http://localhost:8080"], ["http://intranet"], ["https://*.example.net"], []]) {
      const r = await a.admin("POST", "/widgets", { assistantId: own.id, name: "S", allowedOrigins: origins });
      if (r.status > 299) { say(`10 website ${origins}`, r.status); continue; }
      say(`10 website ${origins}`, [(await st("website")).done]); await a.admin("DELETE", `/widgets/${r.body.widget.id}`);
    }
    const p = await a.admin("POST", "/widgets", { assistantId: own.id, name: "S", allowedOrigins: ["https://www.example.net"] });
    await a.admin("POST", `/widgets/${p.body.widget.id}/pause`, { mode: "hide" }); say("10 website paused", await st("website"));
    await a.admin("DELETE", `/widgets/${p.body.widget.id}`);
    // Their site on the untouched first assistant.
    const [ex] = (await list("/assistants")).filter((x) => x.example); await a.admin("DELETE", `/assistants/${own.id}`);
    await a.admin("POST", "/widgets", { assistantId: ex.id, name: "Sito", allowedOrigins: ["https://www.example.net"] });
    const s = await setup(); say("10 their site on the first assistant", [done(s), "quickSetup", s.quickSetup, s.examples]);
    // A channel only.
  }, 60_000);

  it("11 rows half deleted by hand", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    await a.sql`DELETE FROM knowledge_sources WHERE id IN (SELECT id FROM knowledge_sources ORDER BY id LIMIT 5)`;
    await a.sql`DELETE FROM assistants WHERE id IN (SELECT id FROM assistants ORDER BY id LIMIT 4)`;
    await a.sql`DELETE FROM eval_suites WHERE id IN (SELECT id FROM eval_suites ORDER BY id LIMIT 3)`;
    const s = await setup(); say("11 offered", [s.examples.remove.length, s.examples.stay]);
    const r = await remove(s.examples.revision); say("11 removal", [r.status, r.body.removed?.length, r.body.error]);
    say("11 left", (await a.sql`SELECT (SELECT count(*)::int FROM widgets) w, (SELECT count(*)::int FROM assistants) a, (SELECT count(*)::int FROM knowledge_sources) s, (SELECT count(*)::int FROM eval_suites) e`)[0]);
    await a.sql`UPDATE instance_settings SET value = '{"tenantId": 5, "items": [1]}' WHERE key = 'examples'`;
    say("11 a value of another shape", [(await a.admin("GET", "/setup")).status, (await a.admin("GET", "/widgets")).status]);
  }, 120_000);

  it("12 how long on a large database", async () => {
    a = await installed();
    const [src] = await list("/sources"); const [w] = await list("/widgets"); const [as] = await list("/assistants");
    const time = async (path: string, n = 5) => { const out: number[] = []; for (let i = 0; i < n; i++) { const t = performance.now(); await a.admin("GET", path); out.push(Math.round(performance.now() - t)); } return out; };
    const all = async (when: string) => { for (const p of ["/setup", "/widgets", "/assistants", "/sources", "/overview?days=7", "/readiness"]) say(`12 ${when} ${p} ms`, await time(p)); };
    await all("empty");
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    for (let i = 0; i < 60; i++) await a.admin("POST", "/widgets", { assistantId: own.id, name: `Sito ${i}`, allowedOrigins: [`https://s${i}.example.org`] });
    await a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) SELECT ${a.tenant}, w.id, d::date, 5 FROM widgets w, generate_series('2025-01-01'::date, '2026-12-01'::date, '1 day') d`;
    await a.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) SELECT 'cnv_x' || i, ${a.tenant}, ${as.id}, ${w.id}, 'visitor-' || i, 'anonymous' FROM generate_series(1, 200000) i`;
    await a.sql`ANALYZE`; await all("60 sites, 200k conversations on the example");
    await a.sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, content_hash) SELECT 'doc_x' || i, ${a.tenant}, ${src.id}, 'pagina-' || i, 'Pagina ' || i, md5(i::text) || md5(i::text) FROM generate_series(1, 100000) i`;
    await a.sql`ANALYZE`; await all("and 100k pages pushed into the first source");
  }, 300_000);
});

/**
 * What the installation makes by itself to try the product, as `install.sh` leaves it (the real seed command), and an
 * organization's first steps: an example is nobody's work, whoever changes one makes it theirs, and all of them go in
 * one go or none does. Against Postgres (TEST_DATABASE_URL; the schema is dropped and recreated).
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { SETUP_STEPS, type SetupState } from "@m-ai-a/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { createSql } from "../src/db/pool.js";
import { createConversation } from "../src/db/store.js";
import { markEarlierExamples } from "../src/examples/earlier.js";
import { examplesOf, markExamples } from "../src/examples/marks.js";
import { healthDeps, tenantHealth } from "../src/platform/health.js";
import { pushKeys } from "../src/inbox/alerts.js";
import { installDemoGallery } from "../src/templates/gallery.js";
import { consoleApp, lockWaiters, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const server = fileURLToPath(new URL("..", import.meta.url));
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const HOST = "https://assistant.example.org";
const shell = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("SEED_")));

/** The first setup as install.sh runs it, then a server on that database. */
async function installed(o: { args?: string[]; env?: Record<string, string> } = {}): Promise<ConsoleApp & { owner: string; tenant: string }> {
  const sql = createSql(DB!, 1);
  await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await migrate(sql);
  await sql.end({ timeout: 5 });
  const r = spawnSync(process.execPath, [tsx, "src/cli/seed.ts", ...(o.args ?? [])], {
    cwd: server,
    encoding: "utf8",
    env: { ...shell, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", NODE_ENV: "test", PUBLIC_BASE_URL: HOST, DEFAULT_LANGUAGE: "it", ...o.env },
  });
  expect(r.status, r.stderr).toBe(0);
  const owner = /ga_admin_\S+/.exec(r.stdout)![0];
  const a = await consoleApp(DB!, { PUBLIC_BASE_URL: HOST, DEFAULT_LANGUAGE: "it" }, { keepSchema: true });
  // As the server does at start-up (main.ts).
  await pushKeys({ sql: a.sql, cfg: a.s.cfg, key: a.s.secretsKey, log: a.s.log }, { make: true });
  // consoleApp makes an organization of its own: only the installed one stays.
  await a.sql`DELETE FROM tenants WHERE id = ${a.tenantId}`;
  const [t] = await a.sql<{ id: string }[]>`SELECT id FROM tenants WHERE kind = 'customer'`;
  return { ...a, owner, tenant: t!.id, admin: (method, path, body) => a.call(owner, method, path, body) };
}

describe.skipIf(!DB)("the installation's examples and the first steps (postgres)", () => {
  let a: ConsoleApp & { owner: string; tenant: string };
  afterEach(async () => a?.close());

  const setup = async (token = a.owner): Promise<SetupState> => {
    const r = await a.call(token, "GET", "/setup");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body;
  };
  const done = (s: SetupState) => s.steps.filter((x) => x.done).map((x) => x.id);
  const list = async (path: string) => {
    const { body } = await a.admin("GET", path);
    return (Array.isArray(body) ? body : body.items) as { id: string; name: string; example?: true }[];
  };
  const gallery = () => installDemoGallery({ ...a.s.ingest }, a.tenant, { allowedOrigins: [HOST], secretKey: "test-secret-key-0123456789abcdefghijkl", dailyTokenBudget: 300_000 });
  const items = async () => (await examplesOf(a.sql, a.tenant)).items.map((x) => `${x.kind} ${x.name}`).sort();
  const chat = (widgetId: string, assistantId: string, subjectId = "visitor-000000000001") =>
    createConversation(a.sql, { tenantId: a.tenant, widgetId, assistantId, subjectId, subjectKind: "anonymous" }, null);
  const remove = (revision: string, token = a.owner) => a.call(token, "DELETE", `/examples?revision=${encodeURIComponent(revision)}`);

  it("a new installation: nothing is done, the lists say what is an example, and nothing is left to do about it", async () => {
    a = await installed();
    const s = await setup();
    expect(s.steps.map((x) => x.id)).toEqual([...SETUP_STEPS]);
    expect(done(s)).toEqual([]);
    expect(s.quickSetup).toBe(true);
    expect(s.examples).toMatchObject({
      remove: [
        { kind: "widget", name: "Widget di prova" },
        { kind: "assistant" },
        { kind: "source", name: "Guida introduttiva (prova)" },
      ],
      conversations: 0,
      stay: [],
      offered: true,
    });
    for (const path of ["/sources", "/assistants", "/widgets"]) {
      const all = await list(path);
      expect(all.map((x) => x.example), path).toEqual([true]);
      expect((await a.admin("GET", `${path}/${all[0]!.id}`)).body.example, path).toBe(true);
    }
    // The widget's readiness is open (no privacy notice), but it is nobody's site.
    const { body: ready } = await a.admin("GET", "/readiness");
    expect(ready.items.map((x: any) => [x.ready, x.example])).toEqual([[false, true]]);
    const { body: ov } = await a.admin("GET", "/overview?days=7");
    expect(ov.attention.nobodyAlerted).toBe(false);
    const { body: cap } = await a.admin("GET", "/capacity?days=7");
    expect(cap.storage).toMatchObject({ sources: 0, documents: 0, chunks: 0 });
    // Nor is it a site of the organization's for the provider.
    expect((await tenantHealth(healthDeps(a.s), [a.tenant], { sites: true })).get(a.tenant)!.sites).toMatchObject({ total: 0, notReady: 0 });
    // Only owners are shown what they may remove; whoever reads the configuration sees the steps.
    const viewer = await a.user("admin", "admin@example.org", a.tenant);
    expect((await setup(viewer.token)).examples).toBeNull();
    expect((await remove(s.examples!.revision, viewer.token)).body.error?.details ?? {}).toMatchObject({ reason: "owner_only" });
  }, 60_000);

  it("an assistant with the texts the installer gave is the organization's own; its trial source and widget are not", async () => {
    a = await installed({ args: ["--greeting", "Buongiorno, come posso aiutarla?"] });
    expect((await items()).map((x) => x.split(" ")[0])).toEqual(["source", "widget"]);
    const s = await setup();
    expect(done(s)).toEqual(["assistant"]);
    // The widget serves that assistant, and the source feeds it: in use, so nothing can go.
    expect(s.examples).toBeNull();
  }, 60_000);

  it("whoever changes an example makes it theirs; pausing a widget, trying it or running its tests does not", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    expect((await items()).length).toBe(3 + 14 * 4);
    const [widgets, assistants, sources, suites] = await Promise.all([list("/widgets"), list("/assistants"), list("/sources"), list("/evals")]);
    await a.admin("POST", `/widgets/${widgets[1]!.id}/pause`, { mode: "hide" });
    await a.sql`UPDATE documents SET updated_at = now()`;
    expect((await items()).length).toBe(3 + 14 * 4);
    const { body: ov } = await a.admin("GET", "/overview?days=7");
    expect(ov.attention.pausedWidgets).toEqual([]);
    // Requests to an example would be heard by nobody, and that is nothing to check.
    const [offering] = await a.sql<{ id: string }[]>`
      SELECT w.id FROM widgets w JOIN assistants s ON s.id = w.assistant_id
      WHERE (s.handoff->>'enabled')::boolean AND w.id <> ALL(${widgets.slice(0, 4).map((w) => w.id)}::text[]) ORDER BY w.id LIMIT 1`;
    expect(ov.attention.nobodyAlerted).toBe(false);

    const change = async (what: string, method: string, path: string, body: unknown) => {
      const before = (await items()).length;
      const r = await a.admin(method, path, body);
      expect(r.status, `${what}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
      expect((await items()).length, what).toBe(before - 1);
    };
    await change("widget", "PATCH", `/widgets/${widgets[2]!.id}`, { allowedOrigins: [HOST, "https://www.example.org"] });
    await change("widget secret", "POST", `/widgets/${widgets[3]!.id}/rotate-secret`, undefined);
    await change("assistant", "PATCH", `/assistants/${assistants[2]!.id}`, { greeting: "Buongiorno" });
    await change("source", "PATCH", `/sources/${sources[2]!.id}`, { name: "Orari" });
    await change("a document", "PUT", `/sources/${sources[3]!.id}/documents`, { externalId: "orari", title: "Orari", content: "Aperto il lunedì." });
    await change("suite", "PATCH", `/evals/${suites[2]!.id}`, { name: "Le nostre domande" });
    await change("a question added", "POST", `/evals/${suites[3]!.id}/cases`, { cases: [{ question: "A che ora aprite?" }] });
    const { body: cases } = await a.admin("GET", `/evals/${suites[4]!.id}/cases`);
    await change("a question changed", "PATCH", `/evals/${suites[4]!.id}/cases/${cases.items[0].id}`, { question: "A che ora chiudete?" });
    // A source renamed still holds the installation's pages: no knowledge of the organization's yet; the document is.
    const s = await setup();
    expect(done(s)).toEqual(["knowledge", "assistant", "website"]);
    await change("a site whose assistant offers a person", "PATCH", `/widgets/${offering!.id}`, { name: "Il nostro sito" });
    expect((await a.admin("GET", "/overview?days=7")).body.attention.nobodyAlerted).toBe(true);
  }, 120_000);

  it("the example sites added or refreshed again stay examples, and what a person changed among them stays theirs", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    const before = await items();
    const [, , renamed, added, older] = await list("/sources");
    await a.admin("PATCH", `/sources/${renamed!.id}`, { description: "Le nostre pagine" });
    await a.admin("PUT", `/sources/${added!.id}/documents`, { externalId: "orari", title: "Orari", content: "Aperto il lunedì." });
    // Pages an older version of the command wrote, with other words, and recorded: written again now, still its own.
    await a.sql`UPDATE documents SET content_hash = 'older' WHERE source_id = ${older!.id}`;
    await markExamples(a.sql, a.tenant, [older!.id]);
    const theirs = [`source ${renamed!.name}`, `source ${added!.name}`];
    expect(await items()).toEqual(before.filter((x) => !theirs.includes(x)));
    await gallery();
    expect((await a.sql`SELECT 1 FROM documents WHERE source_id = ${older!.id} AND content_hash = 'older'`).length).toBe(0);
    expect(await items()).toEqual(before.filter((x) => !theirs.includes(x)));
  }, 120_000);

  it("the first run's language is the installation's own writing: they stay examples", async () => {
    a = await installed();
    const r = await a.admin("PUT", "/settings/installation", { language: "de", organization: "Ente di esempio" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await items()).toEqual(["assistant Assistent", "source Erste Schritte (Demo)", "widget Demo-Widget"]);
    expect(done(await setup())).toEqual([]);
  }, 60_000);

  it("removes what was shown, with its trial conversations, and nothing else", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    const [w] = await list("/widgets");
    const [as] = await list("/assistants");
    await chat(w!.id, as!.id);
    // The organization's own things beside them.
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    const { body: site } = await a.admin("POST", "/widgets", { assistantId: own.id, name: "Sito", allowedOrigins: ["https://www.example.org"] });
    const s = await setup();
    expect(s.examples!.conversations).toBe(1);
    expect(s.examples!.remove).toHaveLength(3 + 14 * 4);
    const r = await remove(s.examples!.revision);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.removed).toEqual(s.examples!.remove);
    expect((await list("/widgets")).map((x) => x.id)).toEqual([site.widget.id]);
    expect((await list("/assistants")).map((x) => x.id)).toEqual([own.id]);
    expect(await list("/sources")).toEqual([]);
    expect(await list("/evals")).toEqual([]);
    expect((await setup()).examples).toBeNull();
    // The audit log says what went.
    const { body: log } = await a.admin("GET", "/audit-log?limit=20");
    const entry = log.items.find((x: any) => x.action === "examples.delete");
    expect(JSON.stringify(entry)).toContain("Widget di prova");
    // Nothing left to remove with the same list.
    expect((await remove(s.examples!.revision)).status).toBe(409);
  }, 120_000);

  it("refuses, and removes nothing, when anything of the list changed since it was shown", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    const count = async () => (await a.sql<{ n: number }[]>`SELECT ((SELECT count(*) FROM widgets) + (SELECT count(*) FROM assistants) + (SELECT count(*) FROM knowledge_sources) + (SELECT count(*) FROM eval_suites) + (SELECT count(*) FROM conversations))::int AS n`)[0]!.n;
    const [widgets, assistants, sources, suites] = await Promise.all([list("/widgets"), list("/assistants"), list("/sources"), list("/evals")]);
    let first: { id: string } | undefined;
    const changes: [string, () => Promise<unknown>][] = [
      ["a widget saved", () => a.admin("PATCH", `/widgets/${widgets[1]!.id}`, { name: "Il nostro" })],
      ["an assistant saved", () => a.admin("PATCH", `/assistants/${assistants[2]!.id}`, { greeting: "Buongiorno" })],
      ["a page added", () => a.admin("PUT", `/sources/${sources[3]!.id}/documents`, { externalId: "orari", title: "Orari", content: "Aperto il lunedì." })],
      ["a question changed", () => a.admin("POST", `/evals/${suites[4]!.id}/cases`, { cases: [{ question: "A che ora aprite?" }] })],
      ["a conversation", async () => (first = await chat(widgets[0]!.id, assistants[0]!.id))],
      [
        "a conversation in the place of another",
        async () => {
          await a.sql`DELETE FROM conversations WHERE id = ${first!.id}`;
          await chat(widgets[0]!.id, assistants[0]!.id, "visitor-000000000002");
        },
      ],
      ["an assistant of theirs that reads an example's source", () => a.admin("POST", "/assistants", { name: "Sportello", sourceIds: [sources[0]!.id] })],
      ["a person limited to an example's widget", async () => a.admin("POST", "/users", { email: "op@example.org", role: "agent", widgetScope: [widgets[5]!.id] })],
      ["one removed by hand", () => a.admin("DELETE", `/widgets/${widgets[6]!.id}`)],
    ];
    for (const [what, change] of changes) {
      const { revision } = (await setup()).examples!;
      await change();
      const now = (await setup()).examples!.revision;
      expect(now, what).not.toBe(revision);
      const n = await count();
      const r = await remove(revision);
      expect([r.status, r.body.error?.details?.reason ?? r.body.details?.reason], what).toEqual([409, "changed"]);
      expect(await count(), what).toBe(n);
    }
    // What is in use stays, with why, and what it needs with it.
    const { examples } = await setup();
    const stay = examples!.stay.map((x) => `${x.reason} ${x.kind} ${x.id}`);
    expect(stay).toContain(`person widget ${widgets[5]!.id}`);
    expect(stay).toContain(`used widget ${widgets[2]!.id}`);
    expect(stay).toContain(`used assistant ${assistants[5]!.id}`);
    expect(stay).toContain(`used source ${sources[5]!.id}`);
    expect(stay).toContain(`used source ${sources[0]!.id}`);
    expect((await remove(examples!.revision)).status).toBe(200);
    // Theirs, the one a person works on, and the one of an assistant that became theirs.
    expect((await list("/widgets")).map((x) => x.id).sort()).toEqual([widgets[1]!.id, widgets[5]!.id, widgets[2]!.id].sort());
    expect((await list("/sources")).map((x) => x.id)).toEqual(expect.arrayContaining([sources[0]!.id, sources[3]!.id, sources[5]!.id]));
  }, 180_000);

  it("a save that waits for the removal, or that it waits for, is never lost under it", async () => {
    a = await installed();
    const [w] = await list("/widgets");
    const { revision } = (await setup()).examples!;
    // A person's save in progress, not committed yet: the removal waits for it, then refuses.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const saving = a.sql.begin(async (tx) => {
      await tx`UPDATE widgets SET name = 'Il nostro', revision = revision + 1, updated_at = now() WHERE id = ${w!.id}`;
      await held;
    });
    const removing = remove(revision);
    await lockWaiters(a.sql, 1);
    release();
    await saving;
    expect((await removing).status).toBe(409);
    expect((await list("/widgets")).map((x) => x.name)).toEqual(["Il nostro"]);
  }, 60_000);

  it("a confirmed item keeps a widget; an organization that keeps its examples is not asked again", async () => {
    a = await installed();
    const [w] = await list("/widgets");
    await a.sql`INSERT INTO readiness_confirmations (tenant_id, widget_id, check_id, confirmed_by, note, fingerprint) VALUES (${a.tenant}, ${w!.id}, 'dpo_review', 'Ada', '', 'x')`;
    expect((await setup()).examples).toBeNull();
    await a.sql`DELETE FROM readiness_confirmations`;
    expect((await setup()).examples!.offered).toBe(true);
    expect((await a.admin("POST", "/examples/keep")).status).toBe(204);
    const s = await setup();
    expect(s.examples!.offered).toBe(false);
    expect((await list("/widgets"))[0]!.example).toBe(true);
    expect(done(s)).toEqual([]);
  }, 60_000);

  it("a source removed by hand leaves the assistant that listed it an example", async () => {
    a = await installed();
    const [source] = await list("/sources");
    expect((await a.admin("DELETE", `/sources/${source!.id}`)).status).toBe(204);
    expect((await items()).map((x) => x.split(" ")[0])).toEqual(["assistant", "widget"]);
    // One a person had changed is theirs, and stays so.
    const [as] = await list("/assistants");
    await a.admin("PATCH", `/assistants/${as!.id}`, { greeting: "Buongiorno" });
    const { body: src } = await a.admin("POST", "/sources", { name: "Orari", type: "manual" });
    await a.admin("POST", `/assistants/${as!.id}/sources`, { sourceId: src.id });
    await a.admin("DELETE", `/sources/${src.id}`);
    expect((await items()).map((x) => x.split(" ")[0])).toEqual(["widget"]);
  }, 60_000);

  it("each step is done by what is there", async () => {
    a = await installed();
    const steps = async () => done(await setup());
    const owner = await a.user("owner", "titolare@example.org", a.tenant);
    // Invited is not in yet; a colleague who only answers is not whoever runs the console.
    expect(await steps()).toEqual([]);
    const agent = await a.user("agent", "primo@example.org", a.tenant);
    await a.sql`UPDATE console_users SET last_login_at = now() WHERE id = ${agent.id}`;
    expect(await steps()).not.toContain("account");
    await a.admin("DELETE", `/users/${agent.id}`);
    await a.sql`UPDATE console_users SET last_login_at = now() WHERE id = ${owner.id}`;
    expect(await steps()).toEqual(["account"]);
    // Pages of one's own.
    const { body: src } = await a.admin("POST", "/sources", { name: "Orari", type: "manual" });
    expect(await steps()).toEqual(["account"]);
    await a.admin("PUT", `/sources/${src.id}/documents`, { externalId: "orari", title: "Orari", content: "Aperto il lunedì." });
    expect(await steps()).toEqual(["account", "knowledge"]);
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello", sourceIds: [src.id], handoff: { enabled: true, message: "Le rispondiamo appena possibile.", url: null, label: null } });
    expect(await steps()).toEqual(["account", "knowledge", "assistant"]);
    // A widget nobody can open yet: this computer, every site, or this server's own address.
    const { body: site } = await a.admin("POST", "/widgets", { assistantId: own.id, name: "Sito", allowedOrigins: [HOST, "http://localhost:3000"] });
    expect((await setup()).quickSetup).toBe(true);
    expect(await steps()).toEqual(["account", "knowledge", "assistant"]);
    await a.admin("PATCH", `/widgets/${site.widget.id}`, { allowedOrigins: [HOST, "https://www.example.org"] });
    const s = await setup();
    expect(done(s)).toEqual(["account", "knowledge", "assistant", "website"]);
    expect(s.quickSetup).toBe(false);
    expect(s.steps.find((x) => x.id === "privacy")).toEqual({ id: "privacy", done: false, widgetId: site.widget.id });
    // Allowed is not ready: the step says how many items the site's own check has open.
    const check = async () => (await a.admin("GET", `/widgets/${site.widget.id}/readiness`)).body;
    const website = async () => (await setup()).steps.find((x) => x.id === "website");
    const { open, items: rows } = await check();
    expect(open.blocking).toBeGreaterThan(1);
    expect(await website()).toEqual({ id: "website", done: true, widgetId: site.widget.id, left: open.blocking });
    // As many as the rows that must be done before publishing: not what is only advised, nor what is for later.
    const todo = (sort: (i: any) => boolean) => rows.filter((i: any) => i.state === "todo" && sort(i)).length;
    expect(open.blocking).toBe(todo((i) => i.severity === "blocking" && !i.later));
    expect(todo((i) => i.severity === "advice" && !i.later)).toBeGreaterThan(0);
    expect(todo((i) => i.later)).toBeGreaterThan(0);
    await a.admin("PATCH", `/widgets/${site.widget.id}`, { theme: { privacyUrl: "https://www.example.org/privacy" } });
    expect(await steps()).toEqual(["account", "knowledge", "assistant", "website", "privacy"]);
    // A second site without one opens it again.
    const { body: two } = await a.admin("POST", "/widgets", { assistantId: own.id, name: "Eventi", allowedOrigins: ["https://eventi.example.org"] });
    expect(await steps()).not.toContain("privacy");
    await a.admin("DELETE", `/widgets/${two.widget.id}`);
    // Questions: not those to an example, not even once it is gone; one that became theirs counts.
    const [example] = (await list("/widgets")).filter((x) => x.example);
    const asked = (id: string) => a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) VALUES (${a.tenant}, ${id}, '2026-01-02', 1)`;
    await asked(example!.id);
    expect(await steps()).not.toContain("questions");
    await a.admin("PATCH", `/widgets/${example!.id}`, { name: "Il nostro" });
    expect(await steps()).toContain("questions");
    await a.admin("DELETE", `/widgets/${example!.id}`);
    expect(await steps()).not.toContain("questions");
    await asked(site.widget.id);
    expect(await steps()).toEqual(["account", "knowledge", "assistant", "website", "privacy", "questions"]);
    // Who answers: a second person, or no assistant that offers one, or an office address.
    await a.admin("PATCH", `/assistants/${own.id}`, { handoff: { enabled: false, message: "Le rispondiamo appena possibile.", url: null, label: null } });
    expect(await steps()).toContain("team");
    await a.admin("PATCH", `/assistants/${own.id}`, { handoff: { enabled: true, message: "Le rispondiamo appena possibile.", url: null, label: null } });
    expect(await steps()).not.toContain("team");
    expect((await a.admin("PUT", "/handoff-mail", { addresses: ["ufficio@example.org"] })).status).toBe(200);
    expect(await steps()).toContain("team");
    await a.admin("PUT", "/handoff-mail", { addresses: [] });
    expect(await steps()).not.toContain("team");
    const colleague = await a.user("agent", "collega@example.org", a.tenant);
    expect(await steps()).toContain("team");
    await a.admin("PATCH", `/users/${colleague.id}`, { disabled: true });
    expect(await steps()).not.toContain("team");
    // Nothing blocking open in its check any more: what is left is the code in the pages.
    await a.sql`UPDATE tenants SET retention_days = 30 WHERE id = ${a.tenant}`;
    for (const item of (await check()).items.filter((i: any) => i.state === "todo" && i.severity === "blocking" && i.confirmable))
      expect((await a.admin("POST", `/widgets/${site.widget.id}/readiness/confirm`, { check: item.id, note: null, fingerprint: item.fingerprint, revision: item.revision })).status).toBeLessThan(300);
    expect((await check()).items.filter((i: any) => i.state === "todo" && i.severity === "blocking").map((i: any) => i.id)).toEqual([]);
    expect(await website()).toEqual({ id: "website", done: true });
    // Read by everyone who reads the configuration, the examples only by who may remove them.
    expect((await setup(owner.token)).examples?.remove.map((x) => x.kind) ?? []).toEqual((await setup()).examples?.remove.map((x) => x.kind) ?? []);
  }, 60_000);

  it("a public body's first assistant sets the organization's wording, the trial assistant beside it or not", async () => {
    a = await installed();
    const sector = async () => (await a.sql<{ sector: string | null }[]>`SELECT sector FROM tenants WHERE id = ${a.tenant}`)[0]!.sector;
    expect(await sector()).not.toBe("public");
    const r = await a.admin("POST", "/assistants", { name: "Sportello", templateId: "public-services" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await sector()).toBe("public");
  }, 60_000);

  describe("an installation made by an earlier version", () => {
    /** As that version left it: the same items, and no record of them. */
    const earlier = async (args: string[] = [], env: Record<string, string> = {}) => {
      a = await installed({ args, env });
      const recorded = await items();
      const forget = () => a.sql`DELETE FROM instance_settings WHERE key = 'examples'`;
      await forget();
      return { recorded, forget };
    };

    it("is recognised once, everything untouched", async () => {
      const { recorded } = await earlier(["--demo-gallery"]);
      expect(await items()).toEqual([]);
      await markEarlierExamples(a.sql);
      expect(recorded).toHaveLength(3 + 14 * 4);
      expect(await items()).toEqual(recorded);
      // Once: what a person changes afterwards is theirs, also with its first words given back.
      const [suite] = await list("/evals");
      for (const name of ["Le nostre domande", suite!.name]) expect((await a.admin("PATCH", `/evals/${suite!.id}`, { name })).status).toBe(200);
      expect(await items()).toHaveLength(recorded.length - 1);
      await markEarlierExamples(a.sql);
      expect(await items()).toHaveLength(recorded.length - 1);
    }, 120_000);

    it("also in another language, chosen on its first run or by the seed", async () => {
      for (const [seeded, chosen] of [["it", "it"], ["en", "it"], ["de", "fr"]] as const) {
        await a?.close();
        const { forget } = await earlier([], { DEFAULT_LANGUAGE: seeded });
        if (seeded !== chosen) {
          expect((await a.admin("PUT", "/settings/installation", { language: chosen, organization: "Ente di esempio" })).status).toBe(200);
          await forget();
        }
        await markEarlierExamples(a.sql);
        expect((await items()).map((x) => x.split(" ")[0]), `${seeded} ${chosen}`).toEqual(["assistant", "source", "widget"]);
      }
    }, 120_000);

    it("leaves alone whatever somebody touched", async () => {
      const { recorded } = await earlier(["--demo-gallery"]);
      const [widgets, assistants, sources, suites] = await Promise.all([list("/widgets"), list("/assistants"), list("/sources"), list("/evals")]);
      // The first setup's own three: instructions given to the assistant (its texts are still the seed's), the widget on a site, a page added.
      await a.admin("PATCH", `/assistants/${assistants[0]!.id}`, { instructions: "Rispondi in modo breve." });
      await a.admin("PATCH", `/widgets/${widgets[0]!.id}`, { allowedOrigins: ["https://www.example.org"] });
      await a.admin("PUT", `/sources/${sources[0]!.id}/documents`, { externalId: "orari", title: "Orari", content: "Aperto il lunedì." });
      // Of the example sites: one part of each kind.
      await a.admin("PATCH", `/widgets/${widgets[1]!.id}`, { name: widgets[1]!.name, dailyTokenBudget: 5000 });
      await a.admin("PATCH", `/assistants/${assistants[1]!.id}`, { instructions: "Rispondi in modo breve." });
      await a.admin("PATCH", `/sources/${sources[1]!.id}`, { access: ["users"] });
      await a.sql`UPDATE documents SET content_hash = 'rewritten', updated_at = now() + interval '1 day' WHERE id = (SELECT id FROM documents WHERE source_id = ${sources[2]!.id} LIMIT 1)`;
      const { body: cases } = await a.admin("GET", `/evals/${suites[0]!.id}/cases`);
      await a.admin("PATCH", `/evals/${suites[0]!.id}/cases/${cases.items[0].id}`, { question: "A che ora chiudete?" });
      await a.sql`UPDATE eval_suites SET updated_at = now() + interval '1 day' WHERE id = ${suites[1]!.id}`;
      // One a person made, under the seed's names, long after the first setup.
      const { body: mine } = await a.admin("POST", "/assistants", { name: "Copia" });
      await a.sql`UPDATE assistants m SET name = s.name, greeting = s.greeting, suggestions = s.suggestions, disclaimer = s.disclaimer, created_at = now() + interval '1 day' FROM assistants s WHERE m.id = ${mine.id} AND s.id = ${assistants[0]!.id}`;
      await markEarlierExamples(a.sql);
      const touched = [`assistant ${assistants[0]!.name}`, `widget ${widgets[0]!.name}`, `source ${sources[0]!.name}`, `widget ${widgets[1]!.name}`, `assistant ${assistants[1]!.name}`, `source ${sources[1]!.name}`, `source ${sources[2]!.name}`, `suite ${suites[0]!.name}`, `suite ${suites[1]!.name}`];
      expect(await items()).toEqual(recorded.filter((x) => !touched.includes(x)));
    }, 120_000);

    it("without a first setup has none, and is not looked at again", async () => {
      a = { ...(await consoleApp(DB!, { PUBLIC_BASE_URL: HOST })), owner: "", tenant: "" };
      await markEarlierExamples(a.sql);
      expect((await a.sql<{ value: unknown }[]>`SELECT value FROM instance_settings WHERE key = 'examples'`)[0]!.value).toEqual({ tenantId: a.tenantId, items: {} });
      const { body } = await a.admin("GET", "/setup");
      expect(body.examples).toBeNull();
    }, 60_000);
  });
});

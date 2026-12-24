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
import { demoDocs } from "../src/cli/demoDocs.js";
import { migrate } from "../src/db/migrate.js";
import { createSql } from "../src/db/pool.js";
import { createConversation, getAssistant } from "../src/db/store.js";
import { markEarlierExamples } from "../src/examples/earlier.js";
import { examplesOf, markExamples, noteUse } from "../src/examples/marks.js";
import { setupState } from "../src/examples/setup.js";
import { purgeExpired } from "../src/lib/retention.js";
import { healthDeps, tenantHealth } from "../src/platform/health.js";
import { deleteTenant } from "../src/platform/tenants.js";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { pushKeys } from "../src/inbox/alerts.js";
import type { JobRow } from "../src/knowledge/jobs.js";
import { answerOnce } from "../src/runs/answer.js";
import { requestHandoff } from "../src/runs/handoff.js";
import { checkSuggestionsJob } from "../src/suggestions/check.js";
import { installDemoGallery } from "../src/templates/gallery.js";
import { consoleApp, lockWaiters, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const server = fileURLToPath(new URL("..", import.meta.url));
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const HOST = "https://assistant.example.org";
const shell = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("SEED_")));

/** The first setup as install.sh runs it, then a server on that database. */
async function installed(o: { args?: string[]; env?: Record<string, string>; url?: string } = {}): Promise<ConsoleApp & { owner: string; tenant: string }> {
  const sql = createSql(DB!, 1);
  await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await migrate(sql);
  await sql.end({ timeout: 5 });
  const r = spawnSync(process.execPath, [tsx, "src/cli/seed.ts", ...(o.args ?? [])], {
    cwd: server,
    encoding: "utf8",
    env: { ...shell, DATABASE_URL: DB, SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", NODE_ENV: "test", PUBLIC_BASE_URL: o.url ?? HOST, DEFAULT_LANGUAGE: "it", ...o.env },
  });
  expect(r.status, r.stderr).toBe(0);
  const owner = /ga_admin_\S+/.exec(r.stdout)![0];
  const a = await consoleApp(DB!, { PUBLIC_BASE_URL: o.url ?? HOST, DEFAULT_LANGUAGE: "it" }, { keepSchema: true });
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
    return (Array.isArray(body) ? body : body.items) as { id: string; name: string; example?: true; assistantId?: string }[];
  };
  const gallery = () => installDemoGallery({ ...a.s.ingest }, a.tenant, { allowedOrigins: [HOST], secretKey: "test-secret-key-0123456789abcdefghijkl", dailyTokenBudget: 300_000 });
  const items = async () => (await examplesOf(a.sql, a.tenant)).items.map((x) => `${x.kind} ${x.name}`).sort();
  const chat = (widgetId: string, assistantId: string, subjectId = "visitor-000000000001") =>
    createConversation(a.sql, { tenantId: a.tenant, widgetId, assistantId, subjectId, subjectKind: "anonymous" }, null);
  /** The first widget and its assistant, and what a visitor's question there leaves: a conversation and its day's count. */
  const first = async () => ({ widget: (await list("/widgets"))[0]!, assistant: (await list("/assistants"))[0]! });
  const ledger = (widgetId: string, day: string) => a.sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, runs) VALUES (${a.tenant}, ${widgetId}, ${day}, 1) ON CONFLICT DO NOTHING`;
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const today = () => day(0);
  /** What was asked on a widget that many days ago leaves: a conversation and its day's count. */
  const visit = async (widgetId: string, assistantId: string, ago: number, subjectId?: string) => {
    const { id } = await chat(widgetId, assistantId, subjectId);
    await a.sql`UPDATE conversations SET created_at = now() - make_interval(days => ${ago}), updated_at = now() - make_interval(days => ${ago}) WHERE id = ${id}`;
    await ledger(widgetId, day(ago));
    return id;
  };
  const testRun = (suiteId: string, assistantId: string) =>
    a.sql`INSERT INTO eval_runs (id, tenant_id, suite_id, assistant_id, assistant_version, status) VALUES (${`evr_${suiteId}`}, ${a.tenant}, ${suiteId}, ${assistantId}, 1, 'completed')`;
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
      since: null,
      testRuns: 0,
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

  it("a try of an example is in none of the Overview's figures; the same question on a site of theirs is", async () => {
    a = await installed();
    const { widget, assistant } = await first();
    const site = (await a.admin("POST", "/widgets", { name: "Sito", assistantId: assistant.id, allowedOrigins: ["https://www.example.org"] })).body.widget;
    /** A question nobody could answer, marked as wrong, and one that failed. */
    const asked = async (widgetId: string) => {
      const conversation = await chat(widgetId, assistant.id);
      for (const [i, status] of ["completed", "failed"].entries()) {
        const [q, r, m] = ["q", "r", "m"].map((x) => `${x}_${widgetId.slice(-8)}_${i}`);
        await a.sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status) VALUES (${q!}, ${a.tenant}, ${conversation.id}, 'user', ${`Domanda ${i}?`}, 'complete')`;
        await a.sql`INSERT INTO runs (id, tenant_id, widget_id, conversation_id, model_alias, assistant_version, user_message_id, status, unanswered)
          VALUES (${r!}, ${a.tenant}, ${widgetId}, ${conversation.id}, 'standard', 1, ${q!}, ${status}, ${status === "completed"})`;
        await a.sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, feedback) VALUES (${m!}, ${a.tenant}, ${conversation.id}, 'assistant', 'Non lo so.', 'complete', 'down')`;
      }
    };
    const figures = async (token = a.owner) => {
      const { body } = await a.call(token, "GET", "/overview?days=7");
      const { conversations, questions, unanswered, feedbackDown } = body.current;
      const { knowledgeGaps, downvoted, failedAnswers, failedSources } = body.attention;
      return { conversations, questions, unanswered, feedbackDown, days: body.daily.reduce((n: number, d: any) => n + d.conversations, 0), knowledgeGaps, downvoted, failedAnswers, failedSources: failedSources.length };
    };
    const none = { conversations: 0, questions: 0, unanswered: 0, feedbackDown: 0, days: 0, knowledgeGaps: 0, downvoted: 0, failedAnswers: 0, failedSources: 0 };
    await asked(widget.id);
    await a.sql`UPDATE knowledge_sources SET status = 'failed', last_error = 'x' WHERE tenant_id = ${a.tenant}`;
    expect(await figures()).toEqual(none);
    // Nor for somebody who works on that site and on theirs.
    const limited = await a.user("editor", "editor@example.org", a.tenant);
    await a.sql`UPDATE console_users SET widget_scope = ${[widget.id, site.id]} WHERE email = 'editor@example.org'`;
    expect(await figures(limited.token)).toEqual(none);
    await asked(site.id);
    const one = await figures();
    expect(one).toMatchObject({ conversations: 1, days: 1, questions: 2, unanswered: 1, feedbackDown: 2, knowledgeGaps: 1, downvoted: 2, failedAnswers: 1, failedSources: 0 });
    expect(await figures(limited.token)).toEqual(one);
  }, 60_000);

  it("an assistant with the texts the installer gave is the organization's own; its trial source and widget are not", async () => {
    a = await installed({ args: ["--greeting", "Buongiorno, come posso aiutarla?"] });
    expect((await items()).map((x) => x.split(" ")[0])).toEqual(["source", "widget"]);
    const s = await setup();
    expect(done(s)).toEqual(["assistant"]);
    // The widget serves that assistant, and the source feeds it: in use, so nothing can go.
    expect(s.examples).toBeNull();
  }, 60_000);

  it("whoever changes an example makes it theirs, and the assistant that reads it; pausing a widget, trying it or running its tests does not", async () => {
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

    const change = async (what: string, method: string, path: string, body: unknown, theirs = 1) => {
      const before = (await items()).length;
      const r = await a.admin(method, path, body);
      expect(r.status, `${what}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
      expect((await items()).length, what).toBe(before - theirs);
    };
    await change("widget", "PATCH", `/widgets/${widgets[2]!.id}`, { allowedOrigins: [HOST, "https://www.example.org"] });
    await change("widget secret", "POST", `/widgets/${widgets[3]!.id}/rotate-secret`, undefined);
    await change("assistant", "PATCH", `/assistants/${assistants[2]!.id}`, { greeting: "Buongiorno" });
    await change("source", "PATCH", `/sources/${sources[2]!.id}`, { name: "Orari" });
    await change("a document", "PUT", `/sources/${sources[3]!.id}/documents`, { externalId: "orari", title: "Orari", content: "Aperto il lunedì." }, 2);
    expect((await list("/assistants")).find((x) => x.id === assistants[3]!.id)!.example).toBeUndefined();
    // A page left out of the answers, and theirs also once it is used again.
    const pages = `/sources/${sources[4]!.id}/left-out`;
    const [page] = await a.sql<{ external_id: string }[]>`SELECT external_id FROM documents WHERE source_id = ${sources[4]!.id} ORDER BY external_id LIMIT 1`;
    await change("a page left out", "POST", pages, { externalId: page!.external_id }, 2);
    expect(await a.sql`SELECT 1 FROM documents WHERE source_id = ${sources[4]!.id} AND left_out IS NOT NULL`).toHaveLength(1);
    await change("a page used again", "DELETE", `${pages}?externalId=${encodeURIComponent(page!.external_id)}`, undefined, 0);
    expect(await a.sql`SELECT 1 FROM documents WHERE source_id = ${sources[4]!.id} AND left_out IS NOT NULL`).toHaveLength(0);
    expect((await list("/sources")).find((x) => x.id === sources[4]!.id)!.example).toBeUndefined();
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
    // With the assistants that read them.
    const readers = (await list("/assistants")).filter((x) => !x.example).map((x) => `assistant ${x.name}`);
    expect(readers).toHaveLength(2);
    const theirs = [`source ${renamed!.name}`, `source ${added!.name}`, ...readers];
    expect(await items()).toEqual(before.filter((x) => !theirs.includes(x)));
    await gallery();
    expect((await a.sql`SELECT 1 FROM documents WHERE source_id = ${older!.id} AND content_hash = 'older'`).length).toBe(0);
    expect(await items()).toEqual(before.filter((x) => !theirs.includes(x)));
  }, 120_000);

  it("example sites that could not all be added are examples as far as they came, and the next run adds the rest", async () => {
    a = await installed();
    await a.sql.unsafe("CREATE FUNCTION no_widgets() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''full''; END'; CREATE TRIGGER no_widgets BEFORE INSERT ON widgets FOR EACH ROW EXECUTE FUNCTION no_widgets()");
    await expect(gallery()).rejects.toThrow("full");
    const kinds = async () => (await items()).map((x) => x.split(" ")[0]);
    expect(await kinds()).toEqual(["assistant", "assistant", "source", "source", "widget"]);
    await a.sql.unsafe("DROP TRIGGER no_widgets ON widgets");
    await gallery();
    expect(await kinds()).toHaveLength(3 + 14 * 4);
  }, 120_000);

  it("the first run's language is the installation's own writing: they stay examples", async () => {
    a = await installed();
    const r = await a.admin("PUT", "/settings/installation", { language: "de", organization: "Ente di esempio" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await items()).toEqual(["assistant Assistent", "source Erste Schritte (Demo)", "widget Demo-Widget"]);
    expect(done(await setup())).toEqual([]);
  }, 60_000);

  describe("the first assistant answers its own questions in the console's languages, with a source and without a model", () => {
    /** What a visitor is offered once the waiting checks ran (the worker's job), and the page each question's answer cites first. */
    const offered = async () => {
      const { widget, assistant } = await first();
      for (const j of await a.sql<JobRow[]>`SELECT * FROM jobs WHERE type = 'check_suggestions' AND status = 'queued'`) {
        await checkSuggestionsJob({ sql: a.sql, models: a.s.models, log: a.s.log }, j);
        await a.sql`UPDATE jobs SET status = 'succeeded' WHERE id = ${j.id}`;
      }
      const config: any = await (await a.app.request(`/v1/widgets/${widget.id}/config`, { headers: { origin: HOST } })).json();
      const row = (await getAssistant(a.sql, a.tenant, assistant.id))!;
      const answers: [string, string | undefined][] = [];
      for (const question of config.assistant.suggestions as string[]) {
        const r = await answerOnce({ sql: a.sql, models: a.s.models, log: a.s.log }, { tenantId: a.tenant, assistant: row, question, access: [] });
        answers.push([question, r.citations[0]?.title]);
      }
      return answers;
    };
    const expected = (lang: "en" | "it" | "zh") => {
      const page = (slug: string) => demoDocs(lang).find((d) => d.slug === slug)!.title;
      const [embed, users, models] = LANGUAGE_FILES[lang].seed.suggestions;
      return [[embed, page("embedding")], [users, page("identity")], [models, page("models")]];
    };

    it.each(["it", "en", "zh"] as const)("%s", async (lang) => {
      a = await installed({ env: { DEFAULT_LANGUAGE: lang } });
      expect(await offered()).toEqual(expected(lang));
      // One chat, as whoever tries it presses them: after another question too, in the order they stand and backwards.
      const row = (await getAssistant(a.sql, a.tenant, (await first()).assistant.id))!;
      for (const asked of [expected(lang), expected(lang).reverse()]) {
        const history: { role: "user" | "assistant"; content: string }[] = [];
        const answers: [string, string | undefined][] = [];
        for (const [question] of asked) {
          const r = await answerOnce({ sql: a.sql, models: a.s.models, log: a.s.log }, { tenantId: a.tenant, assistant: row, question: question!, access: [], history: [...history], locale: lang });
          answers.push([question!, r.citations[0]?.title]);
          history.push({ role: "user", content: question! }, { role: "assistant", content: r.answer });
        }
        expect(answers).toEqual(asked);
      }
    }, 60_000);

    it("also in the language chosen on the first run, unless somebody wrote in its source", async () => {
      a = await installed({ env: { DEFAULT_LANGUAGE: "en" } });
      const choose = async (language: string) => expect((await a.admin("PUT", "/settings/installation", { language, organization: "Ente di esempio" })).status).toBe(200);
      await choose("it");
      expect(await offered()).toEqual(expected("it"));
      expect(await items()).toHaveLength(3);
      // Only the first run writes there: another language later leaves the pages as they are.
      await choose("zh");
      expect((await a.sql<{ title: string }[]>`SELECT title FROM documents ORDER BY title`).map((x) => x.title)).toEqual(demoDocs("it").map((d) => d.title).sort());
      await a.close();
      a = await installed({ env: { DEFAULT_LANGUAGE: "en" } });
      const [source] = await list("/sources");
      await a.admin("PUT", `/sources/${source!.id}/documents`, { externalId: "models", title: "Orari", content: "Aperto il lunedì." });
      await choose("it");
      expect((await a.sql<{ title: string }[]>`SELECT title FROM documents ORDER BY title`).map((x) => x.title)).toEqual([...demoDocs("en").filter((d) => d.slug !== "models").map((d) => d.title), "Orari"].sort());
    }, 60_000);

    it("without waiting on the first screen for an embedding model that does not answer: its vectors come later", async () => {
      a = await installed({ env: { DEFAULT_LANGUAGE: "en" } });
      const stuck = (signal?: AbortSignal) => new Promise<number[][]>((_, refuse) => signal?.addEventListener("abort", () => refuse(signal.reason)));
      a.s.ingest.embeddings = { id: "fake", model: "stuck", embed: (_texts, signal) => stuck(signal) };
      const from = Date.now();
      expect((await a.admin("PUT", "/settings/installation", { language: "it", organization: "Ente di esempio" })).status).toBe(200);
      expect(Date.now() - from).toBeLessThan(15_000);
      expect(await offered()).toEqual(expected("it"));
      // Left to the backfill, which takes the passages of no model.
      expect(await a.sql`SELECT DISTINCT embedding_model AS model FROM chunks`).toEqual([{ model: null }]);
    }, 60_000);
  });

  it("removes what was shown, with its conversations and past test runs, and nothing else", async () => {
    a = await installed({ args: ["--demo-gallery"] });
    const [w] = await list("/widgets");
    const [as] = await list("/assistants");
    const { created_at: began } = await chat(w!.id, as!.id);
    await a.sql`UPDATE conversations SET created_at = created_at + interval '1 millisecond' WHERE id = ${(await chat(w!.id, as!.id, "visitor-000000000002")).id}`;
    const [suite] = await list("/evals");
    await testRun(suite!.id, as!.id);
    // The organization's own things beside them.
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    const { body: site } = await a.admin("POST", "/widgets", { assistantId: own.id, name: "Sito", allowedOrigins: ["https://www.example.org"] });
    const s = await setup();
    // How many, and since when: whoever reads the question knows whether these are tries.
    expect(s.examples).toMatchObject({ conversations: 2, since: began.toISOString(), testRuns: 1 });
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
    let second: { id: string } | undefined;
    let handed: { id: string } | undefined;
    const changes: [string, () => Promise<unknown>][] = [
      ["a widget saved", () => a.admin("PATCH", `/widgets/${widgets[1]!.id}`, { name: "Il nostro" })],
      ["an assistant saved", () => a.admin("PATCH", `/assistants/${assistants[2]!.id}`, { greeting: "Buongiorno" })],
      ["a page added", () => a.admin("PUT", `/sources/${sources[3]!.id}/documents`, { externalId: "orari", title: "Orari", content: "Aperto il lunedì." })],
      ["a page left out of the answers", async () => {
        const [page] = await a.sql<{ external_id: string }[]>`SELECT external_id FROM documents WHERE source_id = ${sources[10]!.id} ORDER BY external_id LIMIT 1`;
        expect((await a.admin("POST", `/sources/${sources[10]!.id}/left-out`, { externalId: page!.external_id })).status).toBe(200);
      }],
      ["a question changed", () => a.admin("POST", `/evals/${suites[4]!.id}/cases`, { cases: [{ question: "A che ora aprite?" }] })],
      ["a conversation", () => chat(widgets[0]!.id, assistants[0]!.id)],
      ["a second one", async () => (second = await chat(widgets[0]!.id, assistants[0]!.id, "visitor-000000000002"))],
      [
        "a conversation in the place of the second",
        async () => {
          await a.sql`DELETE FROM conversations WHERE id = ${second!.id}`;
          await chat(widgets[0]!.id, assistants[0]!.id, "visitor-000000000003");
        },
      ],
      ["a conversation on another example", async () => (handed = await chat(widgets[7]!.id, assistants[7]!.id))],
      ["that conversation handed to a person", () => a.sql`UPDATE conversations SET handoff_at = now() WHERE id = ${handed!.id}`],
      ["a run of an example's tests", () => testRun(suites[8]!.id, assistants[9]!.id)],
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
    // Each says what it is tied to, by name: a site its assistant, an assistant the site, a source its assistant.
    const by = (id: string) => examples!.stay.find((x) => x.id === id)!.by;
    expect([by(widgets[2]!.id), by(assistants[5]!.id), by(sources[5]!.id)]).toEqual([assistants[2]!.name, widgets[5]!.name, assistants[5]!.name]);
    expect(by(widgets[5]!.id)).toBeUndefined();
    expect((await remove(examples!.revision)).status).toBe(200);
    // Theirs, the one a person works on, those of an assistant that became theirs or reads their page, the one visitors use.
    expect((await list("/widgets")).map((x) => x.id).sort()).toEqual([1, 5, 2, 3, 7, 10].map((i) => widgets[i]!.id).sort());
    expect((await a.sql`SELECT 1 FROM conversations WHERE id = ${handed!.id}`).length).toBe(1);
    expect((await list("/sources")).map((x) => x.id)).toEqual(expect.arrayContaining([sources[0]!.id, sources[3]!.id, sources[5]!.id, sources[10]!.id]));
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

  it("a conversation being handed to a person is not deleted under whoever takes it", async () => {
    a = await installed();
    const { widget, assistant } = await first();
    const { id } = await chat(widget.id, assistant.id);
    const { revision } = (await setup()).examples!;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const handing = a.sql.begin(async (tx) => {
      await tx`UPDATE conversations SET handoff_at = now() WHERE id = ${id}`;
      await held;
    });
    const removing = remove(revision);
    await lockWaiters(a.sql, 1);
    release();
    await handing;
    expect((await removing).status).toBe(409);
    expect((await a.sql`SELECT 1 FROM conversations WHERE id = ${id}`).length).toBe(1);
    expect((await setup()).examples).toBeNull();
  }, 60_000);

  describe("an example strangers use is the organization's", () => {
    const kinds = async () => (await items()).map((x) => x.split(" ")[0]);
    /** What the lists, the steps, the checks and the provider's figures say of the first widget. */
    const seen = async () => {
      const s = await setup();
      return {
        examples: (await kinds()).length,
        offered: s.examples?.remove.length ?? 0,
        done: done(s),
        quickSetup: s.quickSetup,
        nobodyAlerted: (await a.admin("GET", "/overview?days=7")).body.attention.nobodyAlerted,
        sites: (await tenantHealth(healthDeps(a.s), [a.tenant], { sites: true })).get(a.tenant)!.sites!.total,
        ready: (await a.admin("GET", "/readiness")).body.items[0].example ?? false,
      };
    };
    const TRIED = { examples: 3, offered: 3, done: [], quickSetup: true, nobodyAlerted: false, sites: 0, ready: true };
    const USED = { examples: 0, offered: 0, nobodyAlerted: true, sites: 1, ready: false };

    it("once a conversation goes to a person: steps, checks and figures count it, and nothing of it is offered for deletion", async () => {
      // Behind a path of the organization's own site, which is thus allowed as it is.
      a = await installed({ url: `${HOST}/assistente` });
      const { widget, assistant } = await first();
      const { id } = await chat(widget.id, assistant.id);
      await ledger(widget.id, today());
      expect(await seen()).toEqual(TRIED);
      const { revision } = (await setup()).examples!;
      await a.sql`UPDATE conversations SET handoff_at = now() WHERE id = ${id}`;
      const used = { ...USED, done: ["assistant", "website", "questions"], quickSetup: false };
      expect(await seen()).toEqual(used);
      await a.sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${id}`;
      expect(await seen(), "closed since").toEqual(used);
      expect((await remove(revision)).status).toBe(409);
      expect((await a.admin("GET", `/widgets/${widget.id}`)).body.example).toBeUndefined();
    }, 60_000);

    it("once somebody writes on a later day, whether the conversations or their count say so", async () => {
      const cases: [string, (w: string, as: string) => Promise<unknown>][] = [
        ["two conversations", async (w, as) => {
          await a.sql`UPDATE conversations SET created_at = now() - interval '1 day' WHERE id = ${(await chat(w, as)).id}`;
          expect((await kinds()).length, "one day").toBe(3);
          await chat(w, as, "visitor-000000000002");
        }],
        // One conversation can go on for days.
        ["two days of questions", async (w) => {
          await ledger(w, day(1));
          expect((await kinds()).length, "one day").toBe(3);
          await ledger(w, day(0));
        }],
        // The first day's conversation was deleted by its visitor.
        ["a day of questions and a conversation after it", async (w, as) => {
          await ledger(w, day(3));
          await chat(w, as);
        }],
      ];
      a = await installed();
      const { widget, assistant } = await first();
      for (const [what, use] of cases) {
        await use(widget.id, assistant.id);
        // Allowed only on this server's own address: strangers reach it from an app, and still no site is allowed.
        const now = await seen();
        expect(now, what).toMatchObject(USED);
        expect(now.done, what).not.toContain("website");
        await a.sql`DELETE FROM conversations`;
        await a.sql`DELETE FROM usage_ledger`;
        expect((await kinds()).length, `${what}, undone`).toBe(3);
      }
    }, 60_000);

    it("and stays so when its old conversations go with their time", async () => {
      a = await installed({ args: ["--demo-gallery"] });
      const { widget, assistant } = await first();
      const { id } = await chat(widget.id, assistant.id);
      await a.sql`UPDATE conversations SET handoff_at = now(), created_at = now() - interval '40 days', updated_at = now() - interval '40 days' WHERE id = ${id}`;
      const before = await items();
      expect(before).toHaveLength(14 * 4);
      expect(await purgeExpired(a.sql, 30)).toBe(1);
      expect(await items()).toEqual(before);
      // The example sites added again, or the first run's language, make nothing of it an example.
      await gallery();
      expect((await a.admin("PUT", "/settings/installation", { language: "de", organization: "Ente di esempio" })).status).toBe(200);
      expect(await items()).toEqual(before);
    }, 120_000);

    it("also where each visit is deleted before the next one comes", async () => {
      a = await installed();
      const { widget, assistant } = await first();
      // Days of its own are still a try.
      await visit(widget.id, assistant.id, 100);
      expect(await purgeExpired(a.sql, 30)).toBe(1);
      expect(await a.sql`SELECT 1 FROM usage_ledger`).toHaveLength(0);
      expect((await kinds()).length).toBe(3);
      await visit(widget.id, assistant.id, 0);
      expect(await kinds()).toEqual([]);
      expect((await setup()).examples).toBeNull();
      // Also once that one is gone too, and through a change the installation makes to its examples.
      await purgeExpired(a.sql, 30);
      await a.sql`DELETE FROM conversations`;
      await a.sql`DELETE FROM usage_ledger`;
      expect((await a.admin("PUT", "/settings/installation", { language: "de", organization: "Ente di esempio" })).status).toBe(200);
      expect(await kinds()).toEqual([]);
    }, 60_000);

    it("and once a person answered there, whoever deletes that conversation, and at once", async () => {
      a = await installed();
      const { widget, assistant } = await first();
      const colleague = await a.user("owner", "collega@example.org", a.tenant);
      const row = (await getAssistant(a.sql, a.tenant, assistant.id))!;
      const taken = (id: string) => a.call(colleague.token, "POST", `/conversations/${id}/assign`, {}).then((r) => expect(r.status, JSON.stringify(r.body)).toBe(200));
      const asked = (id: string, subject: string) =>
        requestHandoff(a.s, { tenantId: a.tenant, conversationId: id, assistant: row, reason: null, trigger: "visitor", subject: { id: subject, kind: "anonymous", name: null }, locales: ["it"] });
      const byHand = (id: string) => a.admin("DELETE", `/conversations/${id}`).then((r) => expect(r.status).toBe(204));
      const erased = (_id: string, subject: string) => a.admin("DELETE", `/subjects/${subject}`).then((r) => expect(r.body).toMatchObject({ deletedConversations: 1 }));
      for (const [what, person, gone] of [["taken over, deleted by hand", taken, byHand], ["asked for, erased", asked, erased]] as const) {
        const subject = `visitor-${what.length.toString().padStart(12, "0")}`;
        const id = await visit(widget.id, assistant.id, 0, subject);
        expect((await kinds()).length, what).toBe(3);
        await person(id, subject);
        await gone(id, subject);
        expect(await a.sql`SELECT 1 FROM conversations`, what).toHaveLength(0);
        expect(await kinds(), what).toEqual([]);
        await a.sql`UPDATE instance_settings SET value = value - 'used' WHERE key = 'examples'`;
      }
    }, 60_000);

    it("two servers that write it down at once lose nothing of it", async () => {
      a = await installed();
      const { widget, assistant } = await first();
      await visit(widget.id, assistant.id, 0);
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const other = a.sql.begin(async (tx) => {
        await tx`UPDATE instance_settings SET value = value || ${tx.json({ used: { [widget.id]: true } })} WHERE key = 'examples'`;
        await held;
      });
      const noting = noteUse(a.sql);
      await lockWaiters(a.sql, 1);
      release();
      await Promise.all([other, noting]);
      expect(await kinds()).toEqual([]);
      // Written of the widget alone, it holds for what answers there, also once nothing else shows it.
      await a.sql`DELETE FROM conversations`;
      await a.sql`DELETE FROM usage_ledger`;
      expect(await kinds()).toEqual([]);
    }, 60_000);

    it("a list written by hand, or by no version of this server, is no reason to fail or to delete", async () => {
      a = await installed();
      const { widget, assistant } = await first();
      for (const list of [[], { [widget.id]: null }, { [widget.id]: "x" }, { [widget.id]: {} }, "x", null]) {
        await a.sql`UPDATE instance_settings SET value = ${a.sql.json({ tenantId: a.tenant, items: list } as never)} WHERE key = 'examples'`;
        expect((await setup()).examples, JSON.stringify(list)).toBeNull();
        await purgeExpired(a.sql, 30);
      }
      await visit(widget.id, assistant.id, 0);
      await a.sql`DELETE FROM instance_settings WHERE key = 'examples'`;
      await markExamples(a.sql, a.tenant, [widget.id]);
      for (const used of [[], "x", null, 1, { [widget.id]: {} }]) {
        await a.sql`UPDATE instance_settings SET value = value || ${a.sql.json({ used } as never)} WHERE key = 'examples'`;
        await setup();
        await noteUse(a.sql);
      }
    }, 60_000);

    it("the first steps ended for an organization do not come back when its visitors' conversations go", async () => {
      a = await installed();
      const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
      const { body: site } = await a.admin("POST", "/widgets", { assistantId: own.id, name: "Sito", allowedOrigins: ["https://www.example.org"] });
      const [other] = await a.sql<{ id: string }[]>`INSERT INTO tenants (id, name) VALUES ('ten_other', 'Altro ente') RETURNING id`;
      const theirs = await a.user("owner", "altro@example.org", other!.id);
      await visit(site.widget.id, own.id, 50);
      expect((await setup()).inUse).toBe(false);
      await visit(site.widget.id, own.id, 40, "visitor-000000000002");
      expect((await setup()).inUse).toBe(true);
      expect(await purgeExpired(a.sql, 30)).toBe(2);
      expect((await setup()).inUse).toBe(true);
      expect((await setup(theirs.token)).inUse).toBe(false);
      // Nothing is kept of an organization that is deleted.
      const kept = () => a.sql<{ value: unknown }[]>`SELECT value FROM instance_settings WHERE key = 'first-steps'`;
      expect((await kept())[0]!.value).toEqual({ [a.tenant]: true });
      await a.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${a.tenant}`;
      expect(await deleteTenant(a.sql, a.tenant)).toBe("deleted");
      expect((await kept())[0]!.value).toEqual({});
    }, 60_000);
  });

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

  it("the examples are one organization's: another keeps, deletes and is told nothing of them, and its own list takes the place of theirs", async () => {
    a = await installed();
    const { revision } = (await setup()).examples!;
    const [other] = await a.sql<{ id: string }[]>`INSERT INTO tenants (id, name) VALUES ('ten_other', 'Altro ente') RETURNING id`;
    const theirs = await a.user("owner", "altro@example.org", other!.id);
    expect((await setup(theirs.token)).examples).toBeNull();
    expect((await a.call(theirs.token, "POST", "/examples/keep")).status).toBe(204);
    expect((await remove(revision, theirs.token)).status).toBe(409);
    expect((await setup()).examples).toMatchObject({ revision, offered: true });
    // The first organization was deleted, say, and the example sites were added to the next one.
    await markExamples(a.sql, other!.id, []);
    expect((await a.sql<{ value: unknown }[]>`SELECT value FROM instance_settings WHERE key = 'examples'`)[0]!.value).toEqual({ tenantId: other!.id, items: {} });
    expect(await items()).toEqual([]);
  }, 60_000);

  it("a site deleted with the examples answers nobody from that moment", async () => {
    a = await installed();
    const { widget } = await first();
    const config = async (origin: string) => (await a.app.request(`/v1/widgets/${widget.id}/config`, { headers: { origin } })).status;
    const elsewhere = "https://altrove.example.org";
    const { revision } = (await setup()).examples!;
    // Read a moment ago, and kept in memory: a site it did not allow would still be told so.
    expect([await config(HOST), await config(elsewhere)]).toEqual([200, 403]);
    expect((await remove(revision)).status).toBe(200);
    expect([await config(HOST), await config(elsewhere)]).toEqual([404, 404]);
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
    await a.sql`UPDATE console_users SET last_login_at = now(), disabled = true WHERE id = ${owner.id}`;
    expect(await steps()).toEqual([]);
    await a.sql`UPDATE console_users SET disabled = false WHERE id = ${owner.id}`;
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
    const team = async () => (await setup()).steps.find((x) => x.id === "team");
    expect(await team()).toEqual({ id: "team", done: true, notNeeded: true });
    await a.admin("PATCH", `/assistants/${own.id}`, { handoff: { enabled: true, message: "Le rispondiamo appena possibile.", url: null, label: null } });
    expect(await team()).toEqual({ id: "team", done: false });
    expect((await a.admin("PUT", "/handoff-mail", { addresses: ["ufficio@example.org"] })).status).toBe(200);
    expect(await steps()).toContain("team");
    // The address alone, on a server that sends no mail, tells nobody; nor does a webhook switched off.
    expect(done(await setupState({ sql: a.sql, publicBaseUrl: HOST, languageModel: () => true, mail: false, readiness: healthDeps(a.s).readiness }, a.tenant, { mayRemove: true, sites: null }))).not.toContain("team");
    await a.admin("PUT", "/handoff-mail", { addresses: [] });
    await a.sql`INSERT INTO webhooks (id, tenant_id, url, events, secret, enabled) VALUES ('wh_1', ${a.tenant}, 'https://help.example.org/hook', '{handoff.requested}', 'x', false)`;
    expect(await steps()).not.toContain("team");
    await a.sql`UPDATE webhooks SET enabled = true`;
    expect(await steps()).toContain("team");
    await a.sql`DELETE FROM webhooks`;
    expect(await steps()).not.toContain("team");
    const colleague = await a.user("agent", "collega@example.org", a.tenant);
    expect(await team()).toEqual({ id: "team", done: true });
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

  it("a model counts when it answers the organization's assistant", async () => {
    a = await installed();
    const model = async (answers: string) =>
      done(await setupState({ sql: a.sql, publicBaseUrl: HOST, languageModel: (alias) => alias === answers, mail: false, readiness: healthDeps(a.s).readiness }, a.tenant, { mayRemove: true, sites: null })).includes("model");
    expect([await model("standard"), await model("fast")]).toEqual([true, false]);
    // One of its own on another alias: the trial assistant's no longer counts.
    await a.admin("POST", "/assistants", { name: "Sportello" });
    await a.sql`UPDATE assistants SET model_alias = 'fast' WHERE name = 'Sportello'`;
    expect([await model("standard"), await model("fast")]).toEqual([false, true]);
    await a.sql`DELETE FROM assistants`;
    expect([await model("standard"), await model("fast")]).toEqual([true, false]);
  }, 60_000);

  it("a person limited to some sites is sent only to one of theirs", async () => {
    a = await installed();
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    const site = async (name: string, theme = {}) => (await a.admin("POST", "/widgets", { assistantId: own.id, name, allowedOrigins: [`https://${name.toLowerCase()}.example.org`], theme })).body.widget.id as string;
    const [one, two, linked] = [await site("Uno"), await site("Due"), await site("Tre", { privacyUrl: "https://www.example.org/privacy" })];
    const limited = await a.user("editor", "editor@example.org", a.tenant);
    const sent = async (...scope: string[]) => {
      await a.sql`UPDATE console_users SET widget_scope = ${scope} WHERE id = ${limited.id}`;
      return Object.fromEntries((await setup(limited.token)).steps.filter((x) => ["website", "privacy"].includes(x.id)).map((x) => [x.id, x.widgetId]));
    };
    expect((await setup()).steps.find((x) => x.id === "privacy")!.widgetId).toBe(one);
    expect(await sent(two, linked)).toEqual({ website: two, privacy: two });
    // Another's site lacks it: the step is still to do, and names none.
    expect(await sent(linked)).toEqual({ website: linked, privacy: undefined });
    expect((await setup(limited.token)).steps.find((x) => x.id === "privacy")!.done).toBe(false);
  }, 60_000);

  it("a widget for every site counts once visitors use it, a channel once it is on, and the privacy notice is asked there", async () => {
    a = await installed();
    const some = async (...ids: string[]) => (await setup()).steps.filter((x) => ids.includes(x.id));
    const { body: own } = await a.admin("POST", "/assistants", { name: "Sportello" });
    const { body: any } = await a.admin("POST", "/widgets", { assistantId: own.id, name: "Ovunque", allowedOrigins: ["*"] });
    expect(await some("website", "privacy")).toEqual([{ id: "website", done: false }, { id: "privacy", done: false }]);
    await chat(any.widget.id, own.id);
    expect((await some("website"))[0]!.done).toBe(false);
    await a.sql`UPDATE conversations SET handoff_at = now()`;
    expect(await some("website", "privacy")).toEqual([
      { id: "website", done: true, widgetId: any.widget.id, left: expect.any(Number) },
      { id: "privacy", done: false, widgetId: any.widget.id },
    ]);
    // An organization that answers only on a channel: off, then on.
    const { body: site } = await a.admin("POST", "/widgets", { assistantId: own.id, name: "Messaggi", allowedOrigins: [HOST] });
    await a.sql`UPDATE widgets SET kind = 'channel', allowed_origins = '{}', paused_at = now() WHERE id = ${site.widget.id}`;
    await a.sql`INSERT INTO channel_connections (widget_id, tenant_id, provider) VALUES (${site.widget.id}, ${a.tenant}, 'telegram')`;
    await a.admin("DELETE", `/widgets/${any.widget.id}`);
    await a.sql`DELETE FROM instance_settings WHERE key = 'first-steps'`;
    expect(await some("website", "privacy")).toEqual([{ id: "website", done: false }, { id: "privacy", done: false }]);
    await a.sql`UPDATE widgets SET paused_at = NULL WHERE id = ${site.widget.id}`;
    expect(await some("website", "privacy")).toEqual([{ id: "website", done: true, channel: true }, { id: "privacy", done: false, channel: true, widgetId: site.widget.id }]);
    await a.sql`UPDATE widgets SET theme = theme || '{"privacyUrl": "https://www.example.org/privacy"}' WHERE id = ${site.widget.id}`;
    expect(await some("website", "privacy")).toEqual([{ id: "website", done: true, channel: true }, { id: "privacy", done: true, channel: true }]);
    // Whoever writes there ends the first steps, as on a site.
    expect((await setup()).inUse).toBe(false);
    await chat(site.widget.id, own.id);
    await a.sql`UPDATE conversations SET handoff_at = now()`;
    expect((await setup()).inUse).toBe(true);
    // With a site too, the site is what the steps are about.
    const { body: two } = await a.admin("POST", "/widgets", { assistantId: own.id, name: "Sito", allowedOrigins: ["https://www.example.org"] });
    expect(await some("privacy")).toEqual([{ id: "privacy", done: false, widgetId: two.widget.id }]);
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

    it.each(["it", "en"] as const)("also with its questions as an earlier version worded them, which the first run's language still replaces (%s)", async (lang) => {
      const { recorded } = await earlier([], { DEFAULT_LANGUAGE: lang });
      const [before] = LANGUAGE_FILES[lang].earlierSeedSuggestions;
      expect(before).not.toEqual(LANGUAGE_FILES[lang].seed.suggestions);
      await a.sql`UPDATE assistants SET suggestions = ${a.sql.json(before!)}`;
      await markEarlierExamples(a.sql);
      expect(await items()).toEqual(recorded);
      expect((await a.admin("PUT", "/settings/installation", { language: "de", organization: "Ente di esempio" })).status).toBe(200);
      expect((await a.sql<{ suggestions: string[] }[]>`SELECT suggestions FROM assistants`)[0]!.suggestions).toEqual(LANGUAGE_FILES.de.seed.suggestions);
      expect(await items()).toHaveLength(3);
    }, 60_000);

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
      await a.admin("PATCH", `/sources/${sources[4]!.id}`, { description: "Le nostre pagine" });
      await a.sql`UPDATE documents SET content_hash = 'rewritten', updated_at = now() + interval '1 day' WHERE id = (SELECT id FROM documents WHERE source_id = ${sources[2]!.id} LIMIT 1)`;
      const { body: cases } = await a.admin("GET", `/evals/${suites[0]!.id}/cases`);
      await a.admin("PATCH", `/evals/${suites[0]!.id}/cases/${cases.items[0].id}`, { question: "A che ora chiudete?" });
      await a.sql`UPDATE eval_suites SET updated_at = now() + interval '1 day' WHERE id = ${suites[1]!.id}`;
      // One a person made, under the seed's names, long after the first setup.
      const { body: mine } = await a.admin("POST", "/assistants", { name: "Copia" });
      await a.sql`UPDATE assistants m SET name = s.name, greeting = s.greeting, suggestions = s.suggestions, disclaimer = s.disclaimer, created_at = now() + interval '1 day' FROM assistants s WHERE m.id = ${mine.id} AND s.id = ${assistants[0]!.id}`;
      await markEarlierExamples(a.sql);
      // The third site's assistant reads a page of theirs.
      const touched = [`assistant ${assistants[0]!.name}`, `widget ${widgets[0]!.name}`, `source ${sources[0]!.name}`, `widget ${widgets[1]!.name}`, `assistant ${assistants[1]!.name}`, `source ${sources[1]!.name}`, `source ${sources[2]!.name}`, `assistant ${assistants[2]!.name}`, `source ${sources[4]!.name}`, `assistant ${assistants[4]!.name}`, `suite ${suites[0]!.name}`, `suite ${suites[1]!.name}`];
      expect(await items()).toEqual(recorded.filter((x) => !touched.includes(x)));
    }, 120_000);

    it("a person's own words are theirs also when written in the installation's first minutes", async () => {
      const { recorded } = await earlier(["--demo-gallery"]);
      const [assistants, sources, suites] = await Promise.all([list("/assistants"), list("/sources"), list("/evals")]);
      const at = (i: number) => `/sources/${sources[i]!.id}/documents`;
      const pages = (i: number) => a.sql<{ external_id: string; title: string }[]>`SELECT external_id, title FROM documents WHERE source_id = ${sources[i]!.id} ORDER BY external_id`;
      const ok = async (what: string, call: Promise<{ status: number; body: any }>) => {
        const r = await call;
        expect(r.status, `${what}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
        return r.body;
      };
      const own = "Aperto il lunedì.";
      // Written over a page of the first source and of a site; one page more; a page deleted and written again.
      for (const i of [0, 1]) await ok("over", a.admin("PUT", at(i), { externalId: (await pages(i))[0]!.external_id, title: "Orari", content: own }));
      await ok("more", a.admin("PUT", at(2), { externalId: "orari", title: "Orari", content: own }));
      const [page] = await pages(3);
      await a.sql`DELETE FROM documents WHERE source_id = ${sources[3]!.id} AND external_id = ${page!.external_id}`;
      await ok("again", a.admin("PUT", at(3), { externalId: page!.external_id, title: "Orari", content: own }));
      // Renamed and named again as it was: somebody saved it.
      for (const name of ["Orari", sources[4]!.name]) await ok("name", a.admin("PATCH", `/sources/${sources[4]!.id}`, { name }));
      // The words an earlier version wrote, never touched since: the installation's still.
      await a.sql`UPDATE documents SET content_hash = 'older' WHERE source_id = ${sources[5]!.id}`;
      // A question added, one deleted, one deleted and one of theirs in its place, one written again word for word.
      const add = (i: number, question: string) => ok("question", a.admin("POST", `/evals/${suites[i]!.id}/cases`, { cases: [{ question }] }));
      const drop = async (i: number): Promise<string> => {
        const { items: [c] } = await ok("questions", a.admin("GET", `/evals/${suites[i]!.id}/cases`));
        await ok("question", a.admin("DELETE", `/evals/${suites[i]!.id}/cases/${c.id}`));
        return c.question;
      };
      await add(5, "A che ora aprite?");
      await drop(6);
      await drop(7);
      await add(7, "A che ora aprite?");
      await add(8, await drop(8));
      // One in words of theirs that no save tells: whoever restored it wrote its times too.
      await a.sql`UPDATE eval_cases SET question = 'A che ora aprite?' WHERE id = (SELECT min(id) FROM eval_cases WHERE suite_id = ${suites[9]!.id})`;

      const touched = [0, 1, 2, 3, 4].flatMap((i) => [`source ${sources[i]!.name}`, `assistant ${assistants[i]!.name}`]).concat([5, 6, 7, 8, 9].map((i) => `suite ${suites[i]!.name}`));
      await markEarlierExamples(a.sql);
      expect(await items()).toEqual(recorded.filter((x) => !touched.includes(x)));
      // Nothing of theirs goes with what does.
      expect((await remove((await setup()).examples!.revision)).status).toBe(200);
      expect((await a.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM documents WHERE title = 'Orari'`)[0]!.n).toBe(4);
      expect((await list("/evals")).map((x) => x.id)).toEqual(expect.arrayContaining([5, 6, 7, 8, 9].map((i) => suites[i]!.id)));
    }, 180_000);

    it("what a person made under the first setup's names is theirs, on its first day or later", async () => {
      const { recorded, forget } = await earlier();
      const { assistant } = await first();
      const [source] = await list("/sources");
      const { body: mine } = await a.admin("POST", "/assistants", { name: "Copia", instructions: "Rispondi in modo breve." });
      const { body: src } = await a.admin("POST", "/sources", { name: source!.name, type: "manual" });
      expect((await a.admin("PUT", `/sources/${src.id}/documents`, { externalId: "embedding", title: "Orari", content: "Aperto il lunedì." })).status).toBeLessThan(300);
      const { body: site } = await a.admin("POST", "/widgets", { assistantId: assistant.id, name: "Widget di prova", allowedOrigins: [HOST] });
      await a.sql`UPDATE assistants m SET name = s.name, greeting = s.greeting, suggestions = s.suggestions, disclaimer = s.disclaimer FROM assistants s WHERE m.id = ${mine.id} AND s.id = ${assistant.id}`;
      const theirs = async () => (await examplesOf(a.sql, a.tenant)).items.map((x) => x.id).filter((id) => [mine.id, src.id, site.widget.id].includes(id));
      for (const [days, instructions] of [[0, "Rispondi in modo breve."], [0, ""], [60, ""]] as const) {
        await forget();
        await a.sql`UPDATE assistants SET instructions = ${instructions}, created_at = now() + make_interval(days => ${days}) WHERE id = ${mine.id}`;
        await a.sql`UPDATE knowledge_sources SET created_at = now() + make_interval(days => ${days}) WHERE id = ${src.id}`;
        await a.sql`UPDATE widgets SET created_at = updated_at + interval '2 minutes', updated_at = updated_at + interval '2 minutes' WHERE id = ${site.widget.id}`;
        await markEarlierExamples(a.sql);
        expect(await theirs(), `${days} ${instructions}`).toEqual([]);
        expect(await items()).toEqual(recorded);
      }
      // The first assistant itself, with instructions that no save tells: the installer gives none.
      await forget();
      await a.sql`UPDATE assistants SET instructions = 'Rispondi in modo breve.' WHERE id = ${assistant.id}`;
      await markEarlierExamples(a.sql);
      expect(await items()).toEqual(recorded.filter((x) => !x.startsWith("assistant ")));
    }, 60_000);

    it("what strangers may have used is not one, nor what answers there; old and untouched, it is", async () => {
      const { recorded, forget } = await earlier(["--demo-gallery"]);
      const { widget, assistant } = await first();
      const sites = await list("/widgets");
      // Made a year ago, all of it.
      const year = a.sql`interval '365 days'`;
      for (const table of ["tenants", "assistants", "assistant_versions", "documents"]) await a.sql`UPDATE ${a.sql(table)} SET created_at = created_at - ${year}`;
      for (const table of ["knowledge_sources", "widgets", "documents", "eval_suites", "eval_cases"]) await a.sql`UPDATE ${a.sql(table)} SET updated_at = updated_at - ${year}`;
      for (const table of ["knowledge_sources", "widgets", "eval_suites", "eval_cases"]) await a.sql`UPDATE ${a.sql(table)} SET created_at = created_at - ${year}`;
      const found = async (defaultDays?: number) => {
        await forget();
        await markEarlierExamples(a.sql, defaultDays);
        return items();
      };
      expect(await found()).toEqual(recorded);
      // Tried on the day it was made, and never again.
      const id = await visit(widget.id, assistant.id, 365);
      expect(await found()).toEqual(recorded);
      // Of all its visits, only one day's are still kept: a later one.
      await a.sql`UPDATE conversations SET created_at = now() - interval '3 days' WHERE id = ${id}`;
      await a.sql`DELETE FROM usage_ledger`;
      const others = recorded.filter((x) => !["widget Widget di prova", `assistant ${assistant.name}`, "source Guida introduttiva (prova)"].includes(x));
      expect(others).toHaveLength(recorded.length - 3);
      expect(await found()).toEqual(others);
      await a.sql`DELETE FROM conversations`;
      await ledger(widget.id, day(3));
      expect(await found()).toEqual(others);
      await a.sql`DELETE FROM usage_ledger`;
      expect(await found()).toEqual(recorded);
      // Where conversations are deleted by days, its first ones may be gone: whether it was used cannot be told. The
      // example sites speak for organizations that do not exist: nobody's visitors were there.
      expect(sites).toHaveLength(15);
      expect(await found(30)).toEqual(others);
      expect(await found(400)).toEqual(recorded);
      await a.sql`UPDATE tenants SET retention_days = 90 WHERE id = ${a.tenant}`;
      expect(await found(400)).toEqual(others);
      await a.sql`UPDATE tenants SET retention_days = 0 WHERE id = ${a.tenant}`;
      expect(await found(30)).toEqual(recorded);
      // One of them asked something on a later day still kept, one given a name of theirs, one answering on a widget of theirs.
      await a.sql`UPDATE tenants SET retention_days = 90 WHERE id = ${a.tenant}`;
      const [asked, named, answers] = sites.slice(1, 4);
      await ledger(asked!.id, day(3));
      await a.sql`UPDATE widgets SET name = 'Il nostro sito', updated_at = updated_at + interval '1 hour' WHERE id = ${named!.id}`;
      const { body: own } = await a.admin("POST", "/widgets", { assistantId: answers!.assistantId, name: "Sito", allowedOrigins: ["https://www.example.org"] });
      await a.sql`UPDATE widgets SET created_at = created_at - ${year}, updated_at = updated_at - ${year} WHERE id = ${own.widget.id}`;
      await found();
      const { ids } = await examplesOf(a.sql, a.tenant);
      const marked = async ({ id }: { id: string }) => {
        const [w] = await a.sql<{ ids: string[] }[]>`SELECT ARRAY[w.id, a.id] || a.source_ids AS ids FROM widgets w JOIN assistants a ON a.id = w.assistant_id WHERE w.id = ${id}`;
        return w!.ids.map((x) => ids.has(x));
      };
      expect(await marked(asked!)).toEqual([false, false, false]);
      expect(await marked(named!)).toEqual([false, false, false]);
      expect(await marked(answers!)).toEqual([true, false, false]);
      expect(await marked(sites[5]!)).toEqual([true, true, true]);
    }, 180_000);

    it("a description somebody gave to the first source makes it theirs", async () => {
      const { recorded } = await earlier();
      const [source] = await list("/sources");
      expect((await a.admin("PATCH", `/sources/${source!.id}`, { description: "Le nostre pagine" })).status).toBe(200);
      await markEarlierExamples(a.sql);
      // With the assistant that reads it.
      expect(await items()).toEqual(recorded.filter((x) => x.startsWith("widget ")));
      expect((await list("/sources"))[0]!.example).toBeUndefined();
    }, 60_000);

    it("is looked for among the customers, not in the provider's own organization", async () => {
      const { recorded } = await earlier();
      await a.sql`INSERT INTO tenants (id, name, kind, created_at) VALUES ('ten_provider', 'Fornitore', 'platform', now() - interval '1 year')`;
      await markEarlierExamples(a.sql);
      expect(await items()).toEqual(recorded);
    }, 60_000);

    it("without a first setup has none, and is not looked at again", async () => {
      a = { ...(await consoleApp(DB!, { PUBLIC_BASE_URL: HOST })), owner: "", tenant: "" };
      await markEarlierExamples(a.sql);
      expect((await a.sql<{ value: unknown }[]>`SELECT value FROM instance_settings WHERE key = 'examples'`)[0]!.value).toEqual({ tenantId: a.tenantId, items: {} });
      const { body } = await a.admin("GET", "/setup");
      expect(body.examples).toBeNull();
    }, 60_000);
  });
});

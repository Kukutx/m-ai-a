/**
 * Questions without an answer: the rule decided as an answer is stored (unit), and one set of runs counted the same way
 * by the Overview, Insights, topics and the resolved rule (against Postgres, TEST_DATABASE_URL; the schema is dropped
 * and recreated), next to how 1.0.45 counted them.
 */
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { overview } from "../src/insights/overview.js";
import { analyzeTopicsJob, collectQuestions } from "../src/insights/topics.js";
import { onlyCourtesy, unansweredAnswer, type AnswerFacts } from "../src/insights/unanswered.js";
import { toolFacts } from "../src/runs/tools.js";
import { JobWorker } from "../src/knowledge/jobs.js";
import { addMemory } from "../src/memory/memories.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example";

describe("questions without an answer (unit)", () => {
  const facts = (f: Partial<AnswerFacts> = {}): AnswerFacts => ({
    passages: 4, cited: 0, guardrail: false, refused: false, grounded: true, searched: true, otherMaterial: false, ...f,
  });
  it("counts a search that found nothing, and an answer that searched again and cites nothing", () => {
    expect(unansweredAnswer(facts({ passages: 0, searched: false }))).toBe(true);
    // As before 1.0.46: a refusal with nothing found counts too.
    expect(unansweredAnswer(facts({ passages: 0, refused: true }))).toBe(true);
    expect(unansweredAnswer(facts())).toBe(true);
  });
  it("never counts only because nothing is cited", () => {
    // A thank-you or a greeting: passages were found, the model did not search again.
    expect(unansweredAnswer(facts({ searched: false }))).toBe(false);
    expect(unansweredAnswer(facts({ cited: 1 }))).toBe(false);
    // Answers that may come from elsewhere: general knowledge, a tool, a file, an image, a remembered fact.
    expect(unansweredAnswer(facts({ grounded: false }))).toBe(false);
    expect(unansweredAnswer(facts({ otherMaterial: true }))).toBe(false);
    expect(unansweredAnswer(facts({ refused: true }))).toBe(false);
  });
  it("never counts a message that is only a greeting, a thank-you or a goodbye, whatever the search found", () => {
    for (const text of [
      "ciao", "Ciao!", "grazie mille", "Buongiorno", "buon pomeriggio", "ok, grazie", "A presto!", "Tutto chiaro", "Thank you very much!", "hello", "Good afternoon",
      "Merci beaucoup", "Au revoir", "¡Hola!", "Buenas tardes", "Danke schön", "Guten Morgen", "Muito obrigado", "Bom dia", "Boa tarde", "Mulțumesc", "Bună ziua",
      "La revedere", "Hvala lepa", "Dober dan", "Faleminderit", "Mirëdita", "Tung", "Дякую", "Добрий день", "شكرا", "السلام عليكم", "ありがとうございます", "谢谢",
    ])
      expect(onlyCourtesy(text), text).toBe(true);
    // A word that is courtesy only beside a greeting or a thank-you asks something on its own.
    for (const text of ["ciao, come si rinnova la carta d'identità?", "grazie, e gli orari dell'anagrafe?", "casd", "chi è batman", "orari", "", "   ", "Morgen?", "Tarde?", "afternoon?", "presto?", "dan?", "giorno?", "Noite?", "Вечір?"])
      expect(onlyCourtesy(text), text).toBe(false);
    expect(unansweredAnswer(facts({ passages: 0, searched: false, courtesy: true }))).toBe(false);
    expect(unansweredAnswer(facts({ courtesy: true }))).toBe(false);
    expect(unansweredAnswer(facts({ passages: 0, searched: false, courtesy: false }))).toBe(true);
  });
  it("counts a short follow-up that got only the earlier topic's passages and cites none of them", () => {
    expect(unansweredAnswer(facts({ passages: 3, earlier: 3, searched: false }))).toBe(true);
    // Cited: answered from the earlier topic. One passage of its own: as any answer.
    expect(unansweredAnswer(facts({ passages: 3, earlier: 3, cited: 1, searched: false }))).toBe(false);
    expect(unansweredAnswer(facts({ passages: 3, earlier: 2, searched: false }))).toBe(false);
    expect(unansweredAnswer(facts({ passages: 3, earlier: 3, guardrail: true }))).toBe(false);
  });
  it("counts opening a page as searching, so a not found after it is still counted", () => {
    const opened = toolFacts(["read_source_page"]);
    expect(opened).toEqual({ searched: true, otherMaterial: false });
    expect(unansweredAnswer(facts(opened))).toBe(true);
    expect(toolFacts(["search_knowledge", "read_source_page", "handoff_to_human"])).toEqual({ searched: true, otherMaterial: false });
    // Any other tool is material beside the sources, as before; so is an integration's tool that took a built-in's name.
    expect(toolFacts(["open_playbook"])).toEqual({ searched: false, otherMaterial: true });
    expect(toolFacts(["external:read_source_page"])).toEqual({ searched: false, otherMaterial: true });
  });
  it("leaves questions a guardrail stopped to the guardrail counts", () => {
    expect(unansweredAnswer(facts({ guardrail: true }))).toBe(false);
    expect(unansweredAnswer(facts({ guardrail: true, passages: 0 }))).toBe(false);
  });
});

/**
 * A model that answers by the question's code word: it cites, says it does not know (after searching again or not),
 * cites while saying the sources lack it, follows a playbook, hands over to a person, writes its numbers loosely, or
 * thanks.
 */
class Scripted implements ChatModel {
  readonly id = "scripted";
  readonly provider = "test";
  readonly model = "scripted";
  /** Can see images, so a visitor may attach one. */
  readonly vision = true;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const q = req.question;
    const tools = req.messages.filter((m) => m.role === "tool").length;
    const can = (n: string) => req.tools?.some((t) => t.name === n);
    const call = (name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, call: { id: `tu_${name}_${tools}`, name, input } });
    if (/searchless/.test(q)) yield { type: "text", text: "The sources do not say when the results come out." };
    else if (/opened/.test(q) && !tools && can("read_source_page")) yield call("read_source_page", { url: `${ORIGIN}/registry-results` });
    else if (/opened/.test(q)) yield { type: "text", text: "The page does not say when the results come out. Ask the office." };
    else if (/(lacking|playbook|handed|searchcite|commalist|spaced)/.test(q) && !tools && can("search_knowledge")) yield call("search_knowledge", { query: "results registry" });
    else if (/playbook/.test(q) && tools === 1 && can("open_playbook")) yield call("open_playbook", { name: "results_request" });
    else if (/handed/.test(q) && tools === 1 && can("handoff_to_human")) yield call("handoff_to_human", { reason: "results" });
    else if (/searchcite/.test(q)) yield { type: "text", text: "The registry office opens on Tuesday at 8 [1]." };
    else if (/commalist/.test(q)) yield { type: "text", text: "The registry office opens on Tuesday at 8 [1, 2]." };
    else if (/spaced/.test(q)) yield { type: "text", text: "The registry office opens on Tuesday at 8 [ 1 ]." };
    else if (/(lacking|playbook|handed)/.test(q)) yield { type: "text", text: "The sources do not say when the results come out. Ask the office." };
    else if (/thanks/.test(q)) yield { type: "text", text: "You are welcome!" };
    else if (/admits/.test(q)) yield { type: "text", text: "The registry page does not describe the steps [1]." };
    else yield { type: "text", text: "The registry office opens on Tuesday at 8 [1]." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("questions without an answer (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let worker: JobWorker;
  let tenantId: string;
  let adminKey: string;
  const widgets: Record<"grounded" | "general" | "extras", string> = { grounded: "", general: "", extras: "" };
  /** The identity secret of the extras widget, to sign visitors in. */
  let secret: string;

  const req = (method: string, path: string, o: { token?: string; body?: unknown; raw?: Uint8Array; type?: string } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(o.raw ? { "content-type": o.type ?? "application/octet-stream" } : {}),
      },
      body: o.raw ? o.raw : o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  const anonymous = async (widget: string) =>
    (await json(req("POST", "/v1/sessions", { body: { widgetId: widget, anonymousId: `unanswered-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token as string;
  const conversation = async (token: string) => (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
  /** One question in a conversation, its answer awaited. */
  const ask = async (token: string, conv: string, body: { content: string; attachmentIds?: string[] }) => {
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body }), 202);
    // Up to a minute: a loaded machine can be slow.
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 20));
    }
  };
  /** One conversation: each question in turn, each answer awaited. */
  const converse = async (widget: string, ...questions: string[]) => {
    const token = await anonymous(widget);
    const conv = await conversation(token);
    for (const content of questions) await ask(token, conv, { content });
    return conv;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new Scripted(), ["scripted"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    worker = new JobWorker(sql, s.log, { analyze_topics: (job) => analyzeTopicsJob({ sql, models, log: s.log, publicBaseUrl: "https://assist.example" }, job) });
    tenantId = await createTenant(sql, "Unanswered");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const src = await admin("POST", "/sources", { name: "Offices", type: "manual" }, 201);
    await admin("PUT", `/sources/${src.id}/documents`, { title: "Registry office", content: "The registry office opens on Tuesday at 8. Results of the registry are posted at the office." }, 200);
    const pb = await admin("POST", "/playbooks", { name: "results_request", title: "Results", description: "When someone asks about the results of a request.", instructions: "Say when results come out." }, 201);
    const own = { modelAlias: "scripted", sourceIds: [src.id], followUps: false, queryRewrite: false, playbookIds: [pb.id], guardrails: { blockedTerms: ["forbidden"] } };
    for (const [kind, groundedOnly] of [["grounded", true], ["general", false]] as const) {
      const a = await admin("POST", "/assistants", { name: kind, groundedOnly, ...own }, 201);
      widgets[kind] = (await admin("POST", "/widgets", { assistantId: a.id, name: kind, allowedOrigins: [ORIGIN] }, 201)).widget.id;
    }
    // Answers only from its sources, with files, remembered facts and handoff to a person.
    const extras = await admin("POST", "/assistants", { name: "extras", groundedOnly: true, memory: true, handoff: { enabled: true, message: "A person will write to you.", url: null, label: null }, ...own }, 201);
    const w = await admin("POST", "/widgets", { assistantId: extras.id, name: "extras", allowedOrigins: [ORIGIN], features: { attachments: true } }, 201);
    widgets.extras = w.widget.id;
    secret = w.identitySecret;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("counts the same runs the same way everywhere, adding answers that searched again and cite nothing, or say the sources lack it", async () => {
    const g = widgets.grounded;
    await converse(g, "When does the registry office open?");
    // Nothing found: counted before and now.
    await converse(g, "zqxj wvut?");
    // Passages found, the model searched again and cites nothing (it says it does not know): counted from 1.0.46.
    const lacking = await converse(g, "When do the registry results come out, lacking?");
    // A thank-you cites nothing, and the conversation stays resolved.
    await converse(g, "When does the registry office open?", "thanks registry office");
    // It opens by saying that the sources lack it, without searching again or while citing a passage: counted from 1.0.59.
    await converse(g, "When are the registry results out, searchless?");
    await converse(g, "How do I ask the registry office, admits?");
    // So it is for an assistant that may answer from general knowledge.
    await converse(widgets.general, "When do the registry results come out, lacking?");
    // Not counted: a playbook followed, a guardrail.
    await converse(g, "Registry results, playbook?");
    await converse(g, "Is this forbidden at the registry?");

    const runs = await sql<{ conversation_id: string; question: string; status: string; source_count: number; unanswered: boolean | null; guardrail: string | null }[]>`
      SELECT r.conversation_id, m.content AS question, r.status, r.source_count, r.unanswered, r.guardrail
      FROM runs r JOIN messages m ON m.id = r.user_message_id ORDER BY r.created_at`;
    expect(runs.map((r) => r.status)).toEqual(runs.map(() => "completed"));
    expect(runs.filter((r) => r.unanswered).map((r) => r.question)).toEqual([
      "zqxj wvut?",
      "When do the registry results come out, lacking?",
      "When are the registry results out, searchless?",
      "How do I ask the registry office, admits?",
      "When do the registry results come out, lacking?",
    ]);
    expect(runs.filter((r) => r.unanswered).map((r) => r.conversation_id)[1]).toBe(lacking);
    expect(runs.find((r) => r.question === "Is this forbidden at the registry?")).toMatchObject({ guardrail: "term", unanswered: false });

    // 1.0.45's rule over the same runs: only the search that found nothing.
    const [before] = await sql<{ questions: number; unanswered: number }[]>`
      SELECT count(*)::int AS questions, count(*) FILTER (WHERE source_count = 0 AND guardrail IS NULL)::int AS unanswered FROM runs`;
    expect(before).toEqual({ questions: 10, unanswered: 1 });

    const o = await overview(sql, tenantId, 7, "UTC");
    expect(o.current).toMatchObject({ conversations: 9, engaged: 9, resolved: 4, questions: 10, unanswered: 5 });
    // One question was asked of both assistants: it is one gap.
    expect(o.attention.knowledgeGaps).toBe(4);
    expect(o.daily.reduce((n, d) => n + d.resolved, 0)).toBe(4);

    const ins = await admin("GET", "/insights?days=7", undefined, 200);
    expect(ins).toMatchObject({ questions: 10, unanswered: 5, resolution: { engaged: 9, resolved: 4, noKnowledge: 5 } });
    expect(ins.knowledgeGaps.map((x: { question: string }) => x.question).sort()).toEqual(["How do I ask the registry office, admits?", "When are the registry results out, searchless?", "When do the registry results come out, lacking?", "zqxj wvut?"]);

    const report = await admin("POST", "/insights/topics", { days: 7 }, 202);
    for (let i = 0; i < 20 && (await worker.tick()); i++);
    const done = await admin("GET", `/insights/topics/${report.id}`, undefined, 200);
    expect(done.status).toBe("completed");
    expect(done.topics.reduce((n: number, t: { unanswered: number }) => n + t.unanswered, 0)).toBe(5);
    expect(done.summary).toMatchObject({ conversations: 9, questions: 10, resolutionRate: 4 / 9 });
    const [row] = await sql`SELECT * FROM topic_reports WHERE id = ${report.id}`;
    const { questions } = await collectQuestions(sql, row as never, s.models);
    expect(questions.filter((x) => x.unanswered).map((x) => x.text).sort()).toEqual(["How do I ask the registry office, admits?", "When are the registry results out, searchless?", "When do the registry results come out, lacking?", "zqxj wvut?"]);
  }, 300_000);

  it("counts runs of earlier versions, and runs that did not complete, as before", async () => {
    // A run stored before 1.0.46 has no decision: nothing found counts, passages found do not.
    await sql`UPDATE runs SET unanswered = NULL`;
    const o = await overview(sql, tenantId, 7, "UTC");
    expect(o.current).toMatchObject({ questions: 10, unanswered: 1, resolved: 8 });
    const ins = await admin("GET", "/insights?days=7", undefined, 200);
    expect(ins).toMatchObject({ unanswered: 1, resolution: { resolved: 8, noKnowledge: 1 } });
  }, 60_000);

  it("does not count an answer that may come from a file, an image or a remembered fact, counts one handed to a person, and reads loose numbers", async () => {
    const w = widgets.extras;
    // A file shared in the conversation.
    const visitor = await anonymous(w);
    const filed = await conversation(visitor);
    const csv = Uint8Array.from(Buffer.from("request,status\nR-17,waiting\n"));
    const file = await json(req("POST", `/v1/conversations/${filed}/attachments?name=requests.csv`, { token: visitor, raw: csv, type: "text/csv" }), 201);
    await ask(visitor, filed, { content: "When do the registry results come out, lacking, filed?", attachmentIds: [file.id] });
    // An image attached to the question, in another conversation.
    const pictured = await conversation(visitor);
    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));
    const image = await json(req("POST", `/v1/conversations/${pictured}/attachments?name=shot.png`, { token: visitor, raw: png, type: "image/png" }), 201);
    await ask(visitor, pictured, { content: "When do the registry results come out, lacking, pictured?", attachmentIds: [image.id] });
    // A signed-in visitor with a remembered fact.
    const userToken = await new SignJWT({ name: "ana" }).setProtectedHeader({ alg: "HS256" }).setSubject("ana").setIssuedAt().setExpirationTime("5m").sign(new TextEncoder().encode(secret));
    const ana = (await json(req("POST", "/v1/sessions", { body: { widgetId: w, userToken } }), 201)).token as string;
    const remembered = await conversation(ana);
    const [cv] = await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${remembered}`;
    await addMemory(sql, { tenantId, subjectId: cv!.subject_id, content: "Waits for the results of request R-17", conversationId: null });
    await ask(ana, remembered, { content: "When do the registry results come out, lacking, remembered?" });
    // Searched again, then handed to a person, citing nothing: counted, as the knowledge lacked it.
    await converse(w, "When do the registry results come out, handed?");
    // Searched again, then cited a passage, also written loosely ("[ 1 ]"): not counted.
    await converse(w, "When does the registry office open, searchcite?");
    const spaced = await converse(w, "When does the registry office open, spaced?");
    // Numbers written loosely of which only 1 is a source ("[1, 2]"): kept as written, as text, so it cites nothing.
    const loose = await converse(w, "When does the registry office open, commalist?");

    const runs = await sql<{ question: string; status: string; source_count: number; unanswered: boolean | null }[]>`
      SELECT m.content AS question, r.status, r.source_count, r.unanswered
      FROM runs r JOIN messages m ON m.id = r.user_message_id JOIN conversations cv ON cv.id = r.conversation_id
      WHERE cv.widget_id = ${w} ORDER BY r.created_at`;
    expect(runs.map((r) => [r.question, r.status, r.source_count > 0, r.unanswered])).toEqual([
      ["When do the registry results come out, lacking, filed?", "completed", true, false],
      ["When do the registry results come out, lacking, pictured?", "completed", true, false],
      ["When do the registry results come out, lacking, remembered?", "completed", true, false],
      ["When do the registry results come out, handed?", "completed", true, true],
      ["When does the registry office open, searchcite?", "completed", true, false],
      ["When does the registry office open, spaced?", "completed", true, false],
      ["When does the registry office open, commalist?", "completed", true, true],
    ]);
    const answer = (conv: string) => sql<{ content: string; citations: { index: number }[] }[]>`
      SELECT content, citations FROM messages WHERE conversation_id = ${conv} AND role = 'assistant'`;
    expect((await answer(spaced))[0]).toMatchObject({ content: "The registry office opens on Tuesday at 8 [1].", citations: [{ index: 1 }] });
    expect((await answer(loose))[0]).toMatchObject({ content: "The registry office opens on Tuesday at 8 [1, 2].", citations: [] });
  }, 300_000);
  it("counts a not found after the model opened a page, as after a search", async () => {
    const [src] = await sql<{ id: string }[]>`SELECT id FROM knowledge_sources WHERE tenant_id = ${tenantId} ORDER BY created_at LIMIT 1`;
    await admin("PUT", `/sources/${src!.id}/documents`, { title: "Registry results", url: `${ORIGIN}/registry-results`, content: "Results of the registry are posted at the office. The registry office opens on Tuesday at 8." }, 200);
    const conv = await converse(widgets.grounded, "When do the registry results come out, opened?");
    const [run] = await sql<{ unanswered: boolean | null; tool_calls: { name: string }[] | null }[]>`
      SELECT r.unanswered, m.tool_calls FROM runs r JOIN messages m ON m.id = r.assistant_message_id WHERE r.conversation_id = ${conv}`;
    expect(run!.tool_calls?.map((c) => c.name)).toEqual(["read_source_page"]);
    expect(run!.unanswered).toBe(true);
  }, 120_000);

  it("titles the search, page and playbook steps in the question's language", async () => {
    // In English for every language before 1.0.55.
    const convs = [await converse(widgets.grounded, "Quando escono i risultati dell'anagrafe? playbook"), await converse(widgets.grounded, "Quando escono i risultati dell'anagrafe? opened")];
    const steps = await sql<{ name: string; title: string }[]>`
      SELECT e.data->>'name' AS name, e.data->>'title' AS title FROM run_events e JOIN runs r ON r.id = e.run_id
      WHERE r.conversation_id IN ${sql(convs)} AND e.type = 'tool.started' ORDER BY r.created_at, e.seq`;
    expect(steps.map((x) => [x.name, x.title])).toEqual([
      ["search_knowledge", "Ricerca nelle informazioni del sito"],
      ["open_playbook", "Consultazione della procedura"],
      ["read_source_page", "Lettura della pagina"],
    ]);
  }, 120_000);
});

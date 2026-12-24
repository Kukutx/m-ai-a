/**
 * What a verified answer was written for (1.0.55, migration 090), against Postgres (TEST_DATABASE_URL; the schema is
 * dropped and recreated): a gap written from Insights moves to «answered» and a corrected reply is marked, also for
 * answers saved before the links existed (found by their question). A question is never marked by a guess: two answers
 * with the same question, or an answer that not every assistant the question was asked in reads, leave it unmarked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { answeredGaps, correctedReplies, linkAnswer, questionHash } from "../src/knowledge/answerLinks.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://site.example";

/** A model that finds nothing to say: every question it gets is a knowledge gap. */
class Unknowing implements ChatModel {
  readonly id = "unknowing";
  readonly provider = "test";
  readonly model = "unknowing";
  available() {
    return true;
  }
  async *stream(): AsyncIterable<ChatChunk> {
    yield { type: "text", text: "The sources do not say." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("verified answers written for a gap or a reply (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  /** Two assistants: `one` reads the documents and answers A and C, `two` the documents and answers B and C. */
  const ids = { one: "", two: "", widget: "", docs: "", a: "", b: "", c: "" };

  const req = (method: string, path: string, o: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  const answer = (source: string, question: string, extra: Record<string, unknown> = {}) =>
    admin("PUT", `/sources/${source}/answers`, { question, answer: `Answer to ${question}`, ...extra }, 200) as Promise<{ id: string; question: string; updatedAt: string }>;
  /** A visitor's question in a new conversation, its reply awaited; returns the conversation. */
  const ask = async (content: string) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: ids.widget, anonymousId: `links-${Math.random().toString(36).slice(2)}-abcdefghijklmnop` } }), 201)).token;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    return conv;
  };
  const before = new Date(Date.now() - 86400_000);
  const later = () => new Date(Date.now() + 60_000);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new Unknowing(), ["unknowing"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Links");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    ids.docs = (await admin("POST", "/sources", { name: "Offices", type: "manual" }, 201)).id;
    await admin("PUT", `/sources/${ids.docs}/documents`, { title: "Registry office", content: "The registry office opens on Tuesday at 8." }, 200);
    for (const n of ["a", "b", "c"] as const) ids[n] = (await admin("POST", "/sources", { name: `Answers ${n}`, type: "answers" }, 201)).id;
    const own = { modelAlias: "unknowing", followUps: false, queryRewrite: false };
    ids.one = (await admin("POST", "/assistants", { name: "One", sourceIds: [ids.docs, ids.a, ids.c], ...own }, 201)).id;
    ids.two = (await admin("POST", "/assistants", { name: "Two", sourceIds: [ids.docs, ids.b, ids.c], ...own }, 201)).id;
    ids.widget = (await admin("POST", "/widgets", { assistantId: ids.one, name: "One", allowedOrigins: [ORIGIN] }, 201)).widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("moves a gap written from Insights to answered and marks the corrected reply, in Insights, the conversation and the overview", async () => {
    const conv = await ask("Who signs the zqxj wvut permit?");
    const gapsOf = async () => (await admin("GET", `/insights?days=30&assistantId=${ids.one}`, undefined, 200)).knowledgeGaps as { question: string; key?: string; assistantIds?: string[]; answer?: { answerId: string } }[];
    const gap = (await gapsOf()).find((g) => g.question === "Who signs the zqxj wvut permit?")!;
    expect(gap.gapKey).toBe(questionHash("Who signs the zqxj wvut permit?"));
    expect(gap.assistantIds).toEqual([ids.one]);
    expect(gap.answer).toBeUndefined();
    const gapsBefore = (await admin("GET", "/overview?days=7&tz=UTC", undefined, 200)).attention.knowledgeGaps as number;

    const page = await admin("GET", `/conversations/${conv}/messages`, undefined, 200);
    const reply = page.items.find((m: { role: string }) => m.role === "assistant");
    expect(page.corrections).toBeUndefined(); // absent when there are none

    // Written from the reply with the question rewritten: only the link can tell it is for this gap and this reply.
    const saved = await answer(ids.a, "Who signs permits?", { origin: { messageId: reply.id, gapKey: gap.gapKey } });
    const after = (await gapsOf()).find((g) => g.question === gap.question)!;
    expect(after.answer).toMatchObject({ sourceId: ids.a, answerId: saved.id });
    expect((await admin("GET", "/overview?days=7&tz=UTC", undefined, 200)).attention.knowledgeGaps).toBe(gapsBefore - 1);
    const marked = await admin("GET", `/conversations/${conv}/messages`, undefined, 200);
    expect(marked.corrections).toEqual([expect.objectContaining({ messageId: reply.id, sourceId: ids.a, answerId: saved.id })]);

    // One link: the reply with its question's hash, which is the gap's key. Saving again links nothing twice; a
    // malformed gap key is refused before anything is saved.
    const links = () => sql`SELECT message_id, question_key FROM verified_answer_links WHERE answer_id = ${saved.id}`;
    expect(await links()).toEqual([{ message_id: reply.id, question_key: gap.gapKey }]);
    await answer(ids.a, "Who signs permits?", { id: saved.id, origin: { messageId: reply.id, gapKey: gap.gapKey } });
    expect((await links()).length).toBe(1);
    await admin("PUT", `/sources/${ids.a}/answers`, { question: "x", answer: "y", origin: { gapKey: "not hex!" } }, 400);
    // Only a hash of the question is kept.
    const kept = await sql`SELECT question_key FROM verified_answer_links WHERE answer_id = ${saved.id}`;
    expect(kept.map((r) => r.question_key)).not.toContain("Who signs the zqxj wvut permit?");
  });

  describe("a colleague's reply as a verified answer (1.0.60)", () => {
    /** A conversation with these messages, a second apart: the visitor's, the assistant's («ai:») and a colleague's («team:»). */
    const talk = async (...lines: string[]) => {
      const conv = await ask("How do I qqwx zzpt?");
      const made: string[] = [];
      for (const [i, line] of lines.entries()) {
        const [, who, content] = /^(ai|team|):?(.*)$/s.exec(line.replace(/^(?!ai:|team:)/, ":"))!;
        const mid = `msg_reuse_${conv.slice(-8)}_${i}`;
        await sql`INSERT INTO messages ${sql({ id: mid, tenant_id: tenantId, conversation_id: conv, role: who ? "assistant" : "user", content: content!, status: "complete", author_name: who === "team" ? "Anna" : null, created_at: new Date(Date.now() + (i + 1) * 1000) })}`;
        made.push(mid);
      }
      return { conv, made };
    };
    const reuse = (conv: string, mid: string, status = 200, token = adminKey) => json(req("GET", `/v1/admin/conversations/${conv}/messages/${mid}/answer`, { token }), status);

    it("gives the question it answers, not the request for a person before it, and hides what can be recognized", async () => {
      const { conv, made } = await talk("Where do I hand in the yyrt form? Write to me at mario.rossi@example.com", "ai:I do not know.", "I would like to talk to an operator", "team:Hello, at counter 4. I will call you on +39 333 123 4567.");
      expect(await reuse(conv, made[3]!)).toEqual({ question: "Where do I hand in the yyrt form? Write to me at [email]", answer: "Hello, at counter 4. I will call you on [phone].", hidden: true });
      const plain = await talk("Is the yyrt form free?", "team:Yes, it is free.");
      expect(await reuse(plain.conv, plain.made[1]!)).toEqual({ question: "Is the yyrt form free?", answer: "Yes, it is free.", hidden: false });
    });

    it("only for a colleague's reply of that conversation, and for who may change the knowledge", async () => {
      const { conv, made } = await talk("Is there a fee for vvkk?", "ai:No.", "team:Yes, 5 euros.");
      await reuse(conv, made[0]!, 404);
      await reuse(conv, made[1]!, 404);
      await reuse((await talk("x")).conv, made[2]!, 404);
      const operator = await admin("POST", "/users", { email: "operator@example.com", name: "Operator", role: "agent" }, 201);
      const { token } = await redeemLoginCode(sql, await createLoginCode(sql, operator.id), 1, { ip: null, userAgent: "test" });
      await json(req("GET", `/v1/admin/conversations/${conv}/messages`, { token }), 200);
      await reuse(conv, made[2]!, 403, token);
    });

    it("marks that reply, and no other, once its answer is saved; the request for a person counts as no question", async () => {
      const { conv, made } = await talk("When does the ppmm desk close?", "ai:I do not know.", "I would like to talk to an operator", "team:At noon.", "Thank you", "team:You are welcome.");
      const saved = await answer(ids.a, "When does the ppmm desk close at the town hall?", { fromVisitor: true, origin: { messageId: made[3]! } });
      const page = await admin("GET", `/conversations/${conv}/messages`, undefined, 200);
      const marked = page.corrections.map((x: { messageId: string }) => x.messageId);
      // The assistant's reply to the same question counts as answered too, as for a correction.
      expect(marked).toContain(made[3]);
      expect(marked).toContain(made[1]);
      expect(marked).not.toContain(made[5]);
      const keys = (await sql`SELECT question_key FROM verified_answer_links WHERE answer_id = ${saved.id}`).map((r) => r.question_key);
      expect(keys).toEqual([questionHash("When does the ppmm desk close?")]);
    });

    it("has no question when the person only asked for someone", async () => {
      const conv = (await talk()).conv;
      await sql`DELETE FROM messages WHERE conversation_id = ${conv}`;
      const at = (n: number) => new Date(Date.now() + n * 1000);
      await sql`INSERT INTO messages ${sql([
        { id: `msg_only_${conv.slice(-8)}`, tenant_id: tenantId, conversation_id: conv, role: "user", content: "I would like to talk to an operator", status: "complete", author_name: null, created_at: at(1) },
        { id: `msg_team_${conv.slice(-8)}`, tenant_id: tenantId, conversation_id: conv, role: "assistant", content: "Tell me.", status: "complete", author_name: "Anna", created_at: at(2) },
      ])}`;
      expect((await reuse(conv, `msg_team_${conv.slice(-8)}`)).question).toBe("");
    });
  });

  it("finds an answer saved before the links by its question, in any case and spacing, and on any of its lines", async () => {
    const saved = await answer(ids.a, "How do I renew an ID card?\n  chi è   PING ?");
    const [byFirst, byOther, other] = await answeredGaps(sql, tenantId, [
      { question: "how do i renew an  id card?", lastAskedAt: before, assistantIds: [ids.one] },
      { question: "Chi è ping ?", lastAskedAt: before, assistantIds: [ids.one] },
      { question: "Chi è pong ?", lastAskedAt: before, assistantIds: [ids.one] },
    ]);
    expect(byFirst).toMatchObject({ sourceId: ids.a, answerId: saved.id });
    expect(byOther).toMatchObject({ answerId: saved.id });
    expect(other).toBeUndefined();
  });

  it("opens a gap again when it was asked again without an answer after the answer was saved", async () => {
    await answer(ids.a, "Where is the town hall?");
    const [asked] = await answeredGaps(sql, tenantId, [{ question: "Where is the town hall?", lastAskedAt: later(), assistantIds: [ids.one] }]);
    expect(asked).toBeUndefined();
  });

  it("leaves a question two answers match unmarked instead of guessing", async () => {
    // Both read by assistant one: the same question in its answers A and C.
    await answer(ids.a, "When is the market?");
    await answer(ids.c, "when is the market?");
    const [gap] = await answeredGaps(sql, tenantId, [{ question: "When is the market?", lastAskedAt: before, assistantIds: [ids.one] }]);
    expect(gap).toBeUndefined();
    const [reply] = await correctedReplies(sql, tenantId, [{ id: "msg_none", question: "When is the market?", createdAt: before, assistantId: ids.one }]);
    expect(reply).toBeUndefined();
  });

  it("counts an answer for a question only where every assistant it was asked in reads it", async () => {
    // The same question in each assistant's own answers.
    const forOne = await answer(ids.a, "Who collects the waste?");
    const forTwo = await answer(ids.b, "Who collects the waste?");
    const [inOne, inTwo, inBoth] = await answeredGaps(sql, tenantId, [
      { question: "Who collects the waste?", lastAskedAt: before, assistantIds: [ids.one] },
      { question: "Who collects the waste?", lastAskedAt: before, assistantIds: [ids.two] },
      { question: "Who collects the waste?", lastAskedAt: before, assistantIds: [ids.one, ids.two] },
    ]);
    expect(inOne).toMatchObject({ answerId: forOne.id });
    expect(inTwo).toMatchObject({ answerId: forTwo.id });
    // Neither answer reaches both: open, not marked with one of them.
    expect(inBoth).toBeUndefined();

    // Only assistant one reads it: a gap of both stays open, a reply of assistant two is not corrected.
    await answer(ids.a, "Where do I park?");
    const [both] = await answeredGaps(sql, tenantId, [{ question: "Where do I park?", lastAskedAt: before, assistantIds: [ids.one, ids.two] }]);
    expect(both).toBeUndefined();
    const replies = await correctedReplies(sql, tenantId, [
      { id: "msg_in_two", question: "Where do I park?", createdAt: before, assistantId: ids.two },
      { id: "msg_in_one", question: "Where do I park?", createdAt: before, assistantId: ids.one },
    ]);
    expect(replies.map((r) => r.messageId)).toEqual(["msg_in_one"]);
  });

  it("follows a question edited after saving: the old text no longer matches, a link still holds", async () => {
    const plain = await answer(ids.a, "Chi è superman?");
    const linked = await answer(ids.a, "Chi è batman?", { origin: { gapKey: questionHash("Chi è batman?")! } });
    const gaps = (q: string[]) => answeredGaps(sql, tenantId, q.map((question) => ({ question, lastAskedAt: before, assistantIds: [ids.one] })));
    expect((await gaps(["Chi è superman?", "Chi è batman?"])).map((g) => g?.answerId)).toEqual([plain.id, linked.id]);
    await answer(ids.a, "Chi è Clark Kent?", { id: plain.id });
    await answer(ids.a, "Chi è Bruce Wayne?", { id: linked.id });
    expect((await gaps(["Chi è superman?", "Chi è batman?"])).map((g) => g?.answerId)).toEqual([undefined, linked.id]);
  });

  it("marks a reply by its question only for an answer saved after it; one saved from the reply always", async () => {
    const saved = await answer(ids.a, "How much is the parking permit?");
    const replies = await correctedReplies(sql, tenantId, [
      { id: "msg_before", question: "How much is the parking permit?", createdAt: before, assistantId: ids.one },
      { id: "msg_after", question: "How much is the parking permit?", createdAt: later(), assistantId: ids.one },
      { id: "msg_unknown", question: null, createdAt: before, assistantId: ids.one },
    ]);
    expect(replies).toEqual([expect.objectContaining({ messageId: "msg_before", answerId: saved.id })]);
  });

  it("keeps two questions of several lines apart when they share their first line", async () => {
    const renew = "Good morning\nHow do I renew my permit?";
    const cancel = "Good morning\nHow do I cancel my appointment?";
    expect(questionHash(renew)).not.toBe(questionHash(cancel));
    // An answer to the greeting alone answers neither; one written for the first gap answers only it.
    await answer(ids.a, "Good morning");
    const linked = await answer(ids.a, "Permit renewal", { origin: { gapKey: questionHash(renew)! } });
    const [r, c] = await answeredGaps(sql, tenantId, [renew, cancel].map((question) => ({ question, lastAskedAt: before, assistantIds: [ids.one] })));
    expect(r).toMatchObject({ answerId: linked.id });
    expect(c).toBeUndefined();
    const replies = await correctedReplies(sql, tenantId, [{ id: "msg_cancel", question: cancel, createdAt: before, assistantId: ids.one }]);
    expect(replies).toEqual([]);
  });

  it("marks a reply corrected only while its assistant reads the answer, also one saved from the reply; a rated reply names its assistant", async () => {
    const conv = await ask("Who opens the zkvw library?");
    const reply = (await admin("GET", `/conversations/${conv}/messages`, undefined, 200)).items.find((m: { role: string }) => m.role === "assistant");
    await sql`UPDATE messages SET feedback = 'down' WHERE id = ${reply.id}`;
    const rated = async () => ((await admin("GET", "/insights?days=30", undefined, 200)).downvoted as { messageId: string; assistantId?: string; corrected?: unknown }[]).find((d) => d.messageId === reply.id)!;
    expect((await rated()).assistantId).toBe(ids.one);
    // Saved in answers B, which assistant one (the one that replied) does not read: nothing is corrected.
    const saved = await admin("PUT", `/sources/${ids.b}/answers`, { question: "Who opens the library?", answer: "The librarian, at 9.", origin: { messageId: reply.id } }, 200);
    expect(saved.origin).toEqual({ linked: true, corrected: false });
    expect((await admin("GET", `/conversations/${conv}/messages`, undefined, 200)).corrections).toBeUndefined();
    expect((await rated()).corrected).toBeUndefined();
    // Once assistant one reads answers B the reply is corrected; taken away again, it is not.
    await sql`UPDATE assistants SET source_ids = array_append(source_ids, ${ids.b}) WHERE id = ${ids.one}`;
    try {
      expect((await admin("GET", `/conversations/${conv}/messages`, undefined, 200)).corrections).toEqual([expect.objectContaining({ messageId: reply.id, answerId: saved.id })]);
      expect((await rated()).corrected).toMatchObject({ answerId: saved.id });
    } finally {
      await sql`UPDATE assistants SET source_ids = array_remove(source_ids, ${ids.b}) WHERE id = ${ids.one}`;
    }
    expect((await admin("GET", `/conversations/${conv}/messages`, undefined, 200)).corrections).toBeUndefined();
  });

  it("says when an answer was saved but its link was not, and saving it again links it", async () => {
    const conv = await ask("Where is the zqpw pool?");
    const reply = (await admin("GET", `/conversations/${conv}/messages`, undefined, 200)).items.find((m: { role: string }) => m.role === "assistant");
    const body = { question: "Where is the pool?", answer: "By the park.", origin: { messageId: reply.id } };
    // The links cannot be written (their table is away for a moment): the answer is saved, the link is said to have failed.
    await sql`ALTER TABLE verified_answer_links RENAME TO verified_answer_links_away`;
    let saved: { id: string; origin?: unknown };
    try {
      saved = await admin("PUT", `/sources/${ids.a}/answers`, body, 200);
    } finally {
      await sql`ALTER TABLE verified_answer_links_away RENAME TO verified_answer_links`;
    }
    expect(saved.origin).toEqual({ linked: false, corrected: false });
    expect((await admin("GET", `/conversations/${conv}/messages`, undefined, 200)).corrections).toBeUndefined();
    const again = await admin("PUT", `/sources/${ids.a}/answers`, { ...body, id: saved.id }, 200);
    expect(again.origin).toEqual({ linked: true, corrected: true });
    // Without an origin the answer is as before.
    expect((await answer(ids.a, "Where is the gym?")).origin).toBeUndefined();
  });

  it("counts the open gaps of the period, listed or not, as the overview does", async () => {
    const ins = await admin("GET", "/insights?days=30", undefined, 200);
    const overview = await admin("GET", "/overview?days=30&tz=UTC", undefined, 200);
    expect(ins.knowledgeGapsOpen).toBe(overview.attention.knowledgeGaps);
    expect(ins.knowledgeGapsOpen).toBeGreaterThanOrEqual((ins.knowledgeGaps as { answer?: unknown }[]).filter((g) => !g.answer).length);
  });

  it("links nothing across organisations", async () => {
    const otherTenant = await createTenant(sql, "Other");
    const [src] = await sql<{ id: string }[]>`SELECT id FROM knowledge_sources WHERE id = ${ids.a}`;
    const saved = await answer(src!.id, "Who is the mayor?");
    const [reply] = await sql<{ id: string }[]>`SELECT id FROM messages WHERE tenant_id = ${tenantId} AND role = 'assistant' LIMIT 1`;
    const count = async () => (await sql`SELECT count(*)::int AS n FROM verified_answer_links WHERE tenant_id = ${otherTenant}`)[0]!.n;
    // Another organisation's reply, or another organisation's answer: no link.
    await linkAnswer(sql, otherTenant, saved.id, { messageId: reply!.id, gapKey: questionHash("Who is the mayor?")! });
    expect(await count()).toBe(0);
    expect(await answeredGaps(sql, otherTenant, [{ question: "Who is the mayor?", lastAskedAt: before, assistantIds: [ids.one] }])).toEqual([undefined]);
  });

  it("answers 200 with the link when checking the corrected reply afterwards fails: the answer and its link are stored", async () => {
    const conv = await ask("Who cleans the zqvx square?");
    const reply = (await admin("GET", `/conversations/${conv}/messages`, undefined, 200)).items.find((m: { role: string }) => m.role === "assistant");
    const body = { question: "Who cleans the square?", answer: "The city crew, at dawn.", origin: { messageId: reply.id } };
    // Only the check after the link reads the conversations (away for a moment): the save and its link do not.
    await sql`ALTER TABLE conversations RENAME TO conversations_away`;
    let res: Response;
    try {
      res = await req("PUT", `/v1/admin/sources/${ids.a}/answers`, { token: adminKey, body });
    } finally {
      await sql`ALTER TABLE conversations_away RENAME TO conversations`;
    }
    const saved = await json(res, 200);
    // Linked, and nothing said of the reply: the console reads it again.
    expect(saved.origin).toEqual({ linked: true });
    expect(await sql`SELECT message_id FROM verified_answer_links WHERE answer_id = ${saved.id}`).toEqual([{ message_id: reply.id }]);
    expect((await admin("GET", `/conversations/${conv}/messages`, undefined, 200)).corrections).toEqual([expect.objectContaining({ messageId: reply.id, answerId: saved.id })]);
  });
});

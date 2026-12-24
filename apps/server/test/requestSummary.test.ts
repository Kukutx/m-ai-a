/**
 * The summary the model writes for the team, kept with the request for a person (1.0.60): in the console's language, by
 * the same call that writes the webhook's in the visitor's; replaced by a new request; read where one conversation is and
 * in the export of a person's data, and gone with the conversation.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createTenant, getAssistant, insertAdminKey, type AssistantRow } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { setDefaultLanguage } from "../src/i18n/messages.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { summaryPoints } from "../src/runs/assist.js";
import { requestHandoff } from "../src/runs/handoff.js";
import { createServices } from "../src/services.js";

describe("a summary as lines", () => {
  it("leaves out the marks of a list, and a line that only announces it", () => {
    expect(summaryPoints("- Chiede il passaporto\n* Ha **due** foto\n• Manca l'orario\n\n4. Da richiamare")).toEqual(["Chiede il passaporto", "Ha due foto", "Manca l'orario", "Da richiamare"]);
    expect(summaryPoints("Ecco il riassunto:\n- Chiede il passaporto")).toEqual(["Chiede il passaporto"]);
    // The only line stays, whatever it ends with; a number that is no list mark too.
    expect(summaryPoints("Chiede:")).toEqual(["Chiede:"]);
    expect(summaryPoints("- 2026 è l'anno di scadenza")).toEqual(["2026 è l'anno di scadenza"]);
    expect(summaryPoints("  \n\n")).toEqual([]);
    expect(summaryPoints(Array.from({ length: 30 }, (_, i) => `- ${i} ${"x".repeat(900)}`).join("\n"))).toHaveLength(8);
  });
});

const DB = process.env.TEST_DATABASE_URL;
const HANDOFF = { enabled: true, message: "Un operatore ti risponderà al più presto.", url: null, label: null, confirm: false };

/** Writes each language it is asked for, as a model told how to does. */
class SummaryModel implements ChatModel {
  readonly id = "summary";
  readonly provider = "test";
  readonly model = "summary";
  readonly calls: ChatRequest[] = [];
  /** What it writes in place of that. */
  text: string | null = null;
  during: (() => Promise<unknown>) | null = null;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls.push(req);
    await this.during?.();
    const said: Record<string, string> = { Italian: "- Chiede come avere il passaporto", English: "- Asks how to get a passport" };
    const asked = [...req.system.matchAll(/\bin (Italian|English)\b/g)].map((m) => said[m[1]!]!);
    yield { type: "text", text: this.text ?? asked.join("\n=====\n") };
    yield { type: "usage", inputTokens: 40, outputTokens: 8 };
  }
}

describe.skipIf(!DB)("the summary kept with a request (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let assistant: AssistantRow;
  let widgetId: string;
  const log = createLogger("silent");
  const model = new SummaryModel();

  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${adminKey}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text;
  };
  const read = async (id: string) => JSON.parse(await admin("GET", `/conversations/${id}`));
  const kept = async (id: string) => (await sql`SELECT 1 FROM request_summaries WHERE conversation_id = ${id}`).length;
  const webhook = async (on: boolean) => void (await sql`UPDATE webhooks SET enabled = ${on} WHERE tenant_id = ${tenantId}`);
  const conversation = async (question: string, subject = "anon:x") => {
    const id = newId("cnv");
    await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES (${id}, ${tenantId}, ${assistant.id}, ${widgetId}, ${subject}, 'anonymous')`;
    await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status) VALUES (${newId("msg")}, ${tenantId}, ${id}, 'user', ${question}, 'complete')`;
    return id;
  };
  /** Asks for a person; the calls made and the summary its webhook had. */
  const request = async (id: string, { withModel = true, budget = 0 } = {}) => {
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }, { dailyTokenBudget: budget });
    if (withModel) models.register(model, ["fast"]);
    const before = model.calls.length;
    const sent = async () => (await sql<{ body: string }[]>`SELECT payload->>'body' AS body FROM jobs WHERE type = 'deliver_webhook' ORDER BY created_at, id`).map((x) => JSON.parse(x.body)).filter((b) => b.type === "handoff.requested" && b.data.conversation.id === id);
    const n = (await sent()).length;
    await requestHandoff({ sql, models, log }, { tenantId, conversationId: id, assistant, reason: null, trigger: "visitor", subject: { id: "anon:x", kind: "anonymous", name: null }, locales: ["it"] });
    return { calls: model.calls.slice(before), webhook: (await sent())[n]?.data.summary as string | null | undefined };
  };
  const IT = "Come si ottiene il passaporto? Vorrei saperlo prima di partire per le vacanze.";
  const EN = "How do I get a passport? I would like to know before I leave for my holidays.";

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_DAILY_TOKEN_BUDGET: "0", DEFAULT_LANGUAGE: "it" });
    s = createServices(c, { sql, log, models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    app = createApp(s);
    tenantId = await createTenant(sql, "Ente");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    await admin("POST", "/webhooks", { url: "https://hooks.example.com/m-ai-a", events: ["handoff.requested"] }, 201);
    const src = JSON.parse(await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201));
    const a = JSON.parse(await admin("POST", "/assistants", { name: "Assistente", sourceIds: [src.id], mainLanguage: "it", modelAlias: "standard", redactPii: true, handoff: HANDOFF }, 201));
    widgetId = JSON.parse(await admin("POST", "/widgets", { assistantId: a.id, name: "Sito", allowedOrigins: ["https://www.example.com"] }, 201)).widget.id;
    assistant = (await getAssistant(sql, tenantId, a.id))!;
  });
  afterEach(async () => {
    model.text = null;
    model.during = null;
    await webhook(true);
  });
  afterAll(async () => {
    setDefaultLanguage("en");
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("is in the console's language, and the webhook's in the visitor's, with one call", async () => {
    const id = await conversation(EN);
    const r = await request(id);
    expect(r.calls).toHaveLength(1);
    expect(r.webhook).toBe("- Asks how to get a passport");
    const { handoffSummary } = await read(id);
    expect(handoffSummary).toEqual({ points: ["Chiede come avere il passaporto"], lang: "it", at: expect.any(String) });
    expect(Math.abs(Date.now() - Date.parse(handoffSummary.at))).toBeLessThan(60_000);
  });

  it("is the webhook's own text where both speak one language, asked for as before", async () => {
    const id = await conversation(IT);
    const r = await request(id);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]!.system).not.toContain("=====");
    expect(r.calls[0]!.maxOutputTokens).toBe(300);
    expect(r.webhook).toBe("- Chiede come avere il passaporto");
    expect((await read(id)).handoffSummary.points).toEqual(["Chiede come avere il passaporto"]);
  });

  it("is asked for in the console's language alone where no webhook takes it", async () => {
    await webhook(false);
    const id = await conversation(EN);
    const r = await request(id);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]!.system).toContain("in Italian");
    expect(r.calls[0]!.system).not.toContain("English");
    expect(r.webhook).toBeUndefined();
    expect((await read(id)).handoffSummary.points).toEqual(["Chiede come avere il passaporto"]);
  });

  it("is not there without a model, with none left today, or when the model gives nothing usable", async () => {
    const nothing = async (id: string) => {
      expect(await read(id)).not.toHaveProperty("handoffSummary");
      expect(await kept(id)).toBe(0);
    };
    const without = await conversation(IT);
    expect((await request(without, { withModel: false })).webhook).toBeNull();
    await nothing(without);

    await sql`INSERT INTO usage_ledger (tenant_id, widget_id, day, input_tokens, output_tokens, runs) VALUES (${tenantId}, ${widgetId}, (now() AT TIME ZONE 'UTC')::date, 100, 50, 1)`;
    const spent = await conversation(IT);
    expect((await request(spent, { budget: 150 })).calls).toEqual([]);
    await nothing(spent);

    // One language of the two: the webhook has its own, the console shows none in a language not its own.
    model.text = "- Asks how to get a passport";
    const one = await conversation(EN);
    expect((await request(one)).webhook).toBe("- Asks how to get a passport");
    await nothing(one);
    model.text = "=====";
    const empty = await conversation(EN);
    expect((await request(empty)).webhook).toBeNull();
    await nothing(empty);
  });

  it("is masked as everything a model is given for the team", async () => {
    const id = await conversation(`${IT} Il mio numero è 333 123 4567, mario.rossi@example.com`);
    const { calls } = await request(id);
    expect(JSON.stringify(calls[0])).toContain("[email]");
    expect(JSON.stringify(calls[0])).not.toMatch(/333 123 4567|mario\.rossi/);
  });

  it("is replaced by a new request's, and gone at once when that one has none", async () => {
    const id = await conversation(IT);
    await request(id);
    const close = () => sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${id}`;
    await close();
    // Closed, it is still that request's.
    expect((await read(id)).handoffSummary.points).toEqual(["Chiede come avere il passaporto"]);
    model.text = "- Chiede ancora";
    await request(id);
    expect((await read(id)).handoffSummary.points).toEqual(["Chiede ancora"]);
    await close();
    await request(id, { withModel: false });
    expect(await read(id)).not.toHaveProperty("handoffSummary");
    expect(await kept(id)).toBe(0);

    // Handed back and asked for again: it waits from the hand-back, as another request.
    model.text = null;
    await close();
    await request(id);
    await sql`UPDATE conversations SET handoff_released_at = now() WHERE id = ${id}`;
    await request(id, { withModel: false });
    expect(await read(id)).not.toHaveProperty("handoffSummary");
  });

  it("is not shown for a request a server of the version before started", async () => {
    const id = await conversation(IT);
    await request(id);
    await sql`UPDATE conversations SET handoff_at = now(), handoff_resolved_at = NULL WHERE id = ${id}`;
    expect(await read(id)).not.toHaveProperty("handoffSummary");
    expect(await admin("GET", "/conversations/export?subjectId=anon:x")).toContain(`"id":"${id}"`);
    const line = (await admin("GET", "/conversations/export?subjectId=anon:x")).trim().split("\n").map((l) => JSON.parse(l)).find((l) => l.id === id);
    expect(line.handoffSummary).toBeNull();
  });

  it("is not kept when, while it is written, the request is another or the conversation is deleted", async () => {
    const id = await conversation(IT);
    model.during = () => sql`UPDATE conversations SET handoff_at = now() + interval '1 second' WHERE id = ${id}`;
    await request(id);
    expect(await kept(id)).toBe(0);
    const gone = await conversation(IT);
    model.during = () => sql`DELETE FROM conversations WHERE id = ${gone}`;
    await request(gone);
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${gone}`).toHaveLength(0);
  });

  it("is in the export of a person's data and in no list, and an erasure deletes it", async () => {
    const id = await conversation(IT, "anon:person-1");
    await request(id);
    const [line] = (await admin("GET", "/conversations/export?subjectId=anon:person-1")).trim().split("\n").map((l) => JSON.parse(l));
    expect(line.handoffSummary).toMatchObject({ points: ["Chiede come avere il passaporto"], lang: "it" });
    const list = JSON.parse(await admin("GET", "/conversations?handoff=waiting")).items as { id: string }[];
    expect(list.map((c) => c.id)).toContain(id);
    expect(list.find((c) => c.id === id)).not.toHaveProperty("handoffSummary");
    await admin("DELETE", "/subjects/anon:person-1");
    expect(await sql`SELECT 1 FROM conversations WHERE id = ${id}`).toHaveLength(0);
    expect(await kept(id)).toBe(0);
  });

  it("leaves the statements a server of the version before has prepared on conversations as they are", async () => {
    const old = createSql(DB!, 1);
    try {
      const id = await conversation(IT);
      // As a take-over writes it: inside a transaction, where the driver cannot prepare a statement again.
      const takeOver = () => old.begin((tx) => tx`UPDATE conversations SET mode = 'human' WHERE id = ${id} RETURNING *`);
      await sql`DROP TABLE request_summaries`;
      await takeOver();
      await sql.begin((tx) => tx.unsafe(readFileSync(join(MIGRATIONS_DIR, "114_request_summary.sql"), "utf8")));
      expect(await takeOver()).toHaveLength(1);
    } finally {
      await old.end({ timeout: 5 });
    }
  });
});

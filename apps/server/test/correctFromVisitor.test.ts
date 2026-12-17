/**
 * "Correct this answer" from a visitor's conversation (1.0.53): Insights' rated replies carry the facts the rules of a
 * conversation's replies need, and what the visitor wrote about themselves stays out of a verified answer or a test
 * case saved from it (masked on saving, and shown first through without-visitor-data); the office's own contacts stay.
 * Made-up details nobody can have: "+39 000…" numbers (no Italian number starts with 00), a tax code born on day 00.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

const ASKED = "When is the registry office open? Write to luca.verdi@example.com or call +39 000 000 0000. Tax code RSSMRA80A00H501U.";
const REPLY = "We will write to Luca.Verdi@example.com and call 0039 000-000-0000 (RSSMRA80A00H501U). The office: +39 000 111 2222, anagrafe@comune.example [1].";
const MASKED = "We will write to [email] and call [phone] ([tax id]). The office: +39 000 111 2222, anagrafe@comune.example [1].";

describe.skipIf(!DB)("correcting a rated reply from a visitor's conversation (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  let assistantId: string;
  let siteId: string;
  let otherSite: string;
  const tokens: Record<string, string> = {};
  /** Each rated reply's conversation and message, by what it is. */
  const rated: Record<string, { conv: string; msg: string }> = {};

  const call = async (token: string, method: string, path: string, body?: unknown, status = 200) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200) => call(adminKey, method, path, body, status);
  const session = async (userId: string) => (await redeemLoginCode(sql, await createLoginCode(sql, userId), 1, { ip: null, userAgent: "test" }))!.token;

  /** A conversation with the visitor's question and a reply rated down, and what else the reply is. */
  const conversation = async (
    name: string,
    o: { reply?: string; cited?: boolean; author?: string; status?: string; handoff?: boolean; offer?: boolean; contact?: { email: string; phone: string } } = {},
  ) => {
    const conv = newId("conv");
    const at = new Date(Date.now() - 60_000);
    await sql`INSERT INTO conversations ${sql({
      id: conv, tenant_id: tenantId, assistant_id: assistantId, widget_id: siteId, subject_id: `anon:${conv}`, subject_kind: "anonymous",
      handoff_contact: o.contact ? sql.json({ ...o.contact, message: null, at: at.toISOString() }) : null, created_at: at, updated_at: at,
    })}`;
    const question = newId("msg");
    await sql`INSERT INTO messages ${sql({ id: question, tenant_id: tenantId, conversation_id: conv, role: "user", content: ASKED, status: "complete", created_at: at })}`;
    const msg = newId("msg");
    const later = new Date(at.getTime() + 1000);
    await sql`INSERT INTO messages ${sql({
      id: msg, tenant_id: tenantId, conversation_id: conv, role: "assistant", content: o.reply ?? REPLY, status: o.status ?? "complete", feedback: "down",
      citations: sql.json(o.cited === false ? [] : [{ index: 1, documentId: "doc_1", title: "Orari", url: null }]), author_name: o.author ?? null, created_at: later,
    })}`;
    const run = newId("run");
    await sql`INSERT INTO runs ${sql({
      id: run, tenant_id: tenantId, conversation_id: conv, widget_id: siteId, user_message_id: question, assistant_message_id: msg,
      status: "completed", model_alias: "standard", assistant_version: 1, input_tokens: 1, output_tokens: 1, finished_at: later, created_at: at,
    })}`;
    if (o.handoff) await sql`INSERT INTO run_events ${sql({ run_id: run, seq: 1, type: "handoff.requested", data: sql.json({ message: "A person will answer." }) })}`;
    if (o.offer) await sql`INSERT INTO handoff_proposals ${sql({ message_id: msg, conversation_id: conv, tenant_id: tenantId, reason: null, offer_only: true })}`;
    rated[name] = { conv, msg };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Correcting rated replies");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    assistantId = (await admin("POST", "/assistants", { name: "Anagrafe" }, 201)).id;
    siteId = (await admin("POST", "/widgets", { assistantId, name: "Servizi demografici" }, 201)).widget.id;
    otherSite = (await admin("POST", "/widgets", { assistantId, name: "Tributi" }, 201)).widget.id;
    for (const role of ["editor", "analyst", "viewer"] as const) {
      tokens[role] = await session((await createUser(sql, tenantId, { email: `${role}@comune.example`, name: role, role }))!.id);
    }
    tokens.elsewhere = await session((await createUser(sql, tenantId, { email: "other@comune.example", name: "Other", role: "editor", widgetScope: [otherSite] }))!.id);
    await conversation("cited");
    await conversation("uncited", { cited: false, reply: "I found nothing about that." });
    await conversation("person", { author: "Maria Rossi", reply: "I will check, Luca." });
    await conversation("handoff", { reply: "", cited: false, handoff: true });
    await conversation("offer", { reply: "Do you want to talk to a person?", cited: false, offer: true });
    await conversation("failed", { status: "failed", reply: "Partial", cited: false });
    await conversation("contact", { reply: "We will call you on +39 000 999 0000 or write to l.verdi@example.org.", contact: { email: "l.verdi@example.org", phone: "+39 000 999 0000" } });
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("gives each rated reply its conversation's assistant and the facts of the rules", async () => {
    const ins = await admin("GET", "/insights?days=7");
    const facts = (name: string) => {
      const d = ins.downvoted.find((x: { messageId: string }) => x.messageId === rated[name]!.msg);
      return { assistantId: d.assistantId, complete: d.complete, byPerson: d.byPerson, cited: d.cited, handoff: d.handoff, handoffProposed: d.handoffProposed };
    };
    const plain = { assistantId, complete: true, byPerson: false, cited: false, handoff: false, handoffProposed: false };
    expect(facts("cited")).toEqual({ ...plain, cited: true });
    expect(facts("uncited")).toEqual(plain);
    expect(facts("person")).toEqual({ ...plain, cited: true, byPerson: true });
    expect(facts("handoff")).toEqual({ ...plain, handoff: true });
    expect(facts("offer")).toEqual({ ...plain, handoffProposed: true });
    expect(facts("failed")).toEqual({ ...plain, complete: false });
  });

  it("shows first what saving masks: the visitor's details, however written, and not the office's", async () => {
    const r = await call(tokens.editor!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [ASKED, REPLY] });
    expect(r.texts).toEqual(["When is the registry office open? Write to [email] or call [phone]. Tax code [tax id].", MASKED]);
    expect(r.masked.sort()).toEqual(["email", "phone", "taxId"]);
    // The contact the visitor left for a person counts as theirs.
    const left = await call(tokens.editor!, "POST", `/conversations/${rated.contact!.conv}/without-visitor-data`, { texts: ["Call 0039 000 9990000 or L.Verdi@example.org."] });
    expect(left.texts).toEqual(["Call [phone] or [email]."]);
    // Who may read the conversation: an analyst yes, a viewer no; someone of another site does not find it.
    await call(tokens.analyst!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [REPLY] });
    await call(tokens.viewer!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [REPLY] }, 403);
    await call(tokens.elsewhere!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [REPLY] }, 404);
  });

  it("saves a verified answer and a test case without the visitor's details", async () => {
    const source = (await admin("POST", "/sources", { name: "Verified answers", type: "answers" }, 201)).id;
    const saved = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: ASKED, answer: REPLY, fromVisitor: true, conversationId: rated.cited!.conv });
    expect(saved.answer).toBe(MASKED);
    expect(saved.question).not.toContain("luca.verdi");
    const [stored] = await sql<{ answer: string; question: string }[]>`SELECT answer, question FROM verified_answers WHERE id = ${saved.id}`;
    expect(stored).toEqual({ answer: MASKED, question: saved.question });
    // Without the conversation the server cannot know whose details they are: the answer is saved as written.
    const plain = await admin("PUT", `/sources/${source}/answers`, { question: "Office hours", answer: REPLY });
    expect(plain.answer).toBe(REPLY);
    await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: "x", answer: REPLY, conversationId: "conv_missing" }, 404);
    // Someone limited to another site does not find the conversation (no masking that tells what its visitor wrote).
    await call(tokens.elsewhere!, "PUT", `/sources/${source}/answers`, { question: "y", answer: REPLY, conversationId: rated.cited!.conv }, 404);
    // Typed by the team (not a visitor's words), the question is still masked for this visitor's details.
    const typed = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: "Reply to luca.verdi@example.com about opening hours", answer: "From 9.", conversationId: rated.cited!.conv });
    expect(typed.question).toBe("Reply to [email] about opening hours");

    const suite = (await admin("POST", "/evals", { name: "Frequent", assistantId }, 201)).id;
    // Test sets are configuration (config:write).
    const cases = await admin("POST", `/evals/${suite}/cases`, {
      cases: [{ question: ASKED, expectedAnswer: REPLY, mustInclude: ["+39 000 000 0000", "+39 000 111 2222"], history: [{ role: "user", content: ASKED }], fromVisitor: true, conversationId: rated.cited!.conv }],
    }, 201);
    const k = cases.items[0];
    expect(k.expectedAnswer).toBe(MASKED);
    expect(k.mustInclude).toEqual(["[phone]", "+39 000 111 2222"]);
    expect(JSON.stringify(k)).not.toMatch(/luca\.verdi|000.?000.?0000|RSSMRA80A00H501U/i);
  });
});

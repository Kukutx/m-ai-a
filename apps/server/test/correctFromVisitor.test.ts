/**
 * "Correct this answer" from a visitor's conversation (1.0.59): Insights' rated replies carry the facts the rules of a
 * conversation's replies need, and what the visitor wrote about themselves stays out of a verified answer or a test
 * case saved from it (masked on saving, and shown first through without-visitor-data); the office's own contacts stay.
 * Made-up details nobody can have: "+39 000…" numbers (no Italian number starts with 00), a tax code born on day 00,
 * addresses at example domains. The audit log keeps the texts as saved, masked, never as sent (it outlives the
 * conversation and is not cleared when a visitor's data is erased).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
import { correctedReplies } from "../src/knowledge/answerLinks.js";
import { toSearchText } from "../src/knowledge/tokenize.js";
import { VISITOR_DATA_CHECKS_PER_MINUTE } from "../src/knowledge/visitorData.js";

const DB = process.env.TEST_DATABASE_URL;

const ASKED = "When is the registry office open? Write to luca.verdi@example.com or call +39 000 000 0000. Tax code RSSMRA80A00H501U.";
const REPLY = "We will write to Luca.Verdi@example.com and call 0039 000-000-0000 (RSSMRA80A00H501U). The office: +39 000 111 2222, anagrafe@comune.example [1].";
const MASKED = "We will write to [email] and call [phone] ([tax id]). The office: +39 000 111 2222, anagrafe@comune.example [1].";
/** Any of the visitors' made-up details, however written; the office's own (+39 000 111 2222, anagrafe@) are not among them. */
const VISITOR_DATA = /luca\.verdi|l\.verdi|RSSMRA80A00H501U|000\W{0,2}000\W{0,2}0000|000\W{0,2}999\W{0,2}0000|000\W{0,2}000\W{0,2}[12]{4}|\w+\.(?:sender|page|title|tool|left|memo)@example\.net/i;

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
    await sql`UPDATE messages SET run_id = ${run} WHERE id = ${msg}`;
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

  // Each test starts with every person's checks of the minute unused (see the tests of the limit).
  beforeEach(async () => {
    await sql`DELETE FROM rate_limits`;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("says which rated replies answered, and which cite the knowledge, as a conversation's replies are judged", async () => {
    await conversation("fixed", { reply: "Your request was passed on.", cited: false });
    await sql`UPDATE messages SET run_id = NULL WHERE id = ${rated.fixed!.msg}`;
    const ins = await admin("GET", "/insights?days=7");
    const facts = (name: string) => {
      const d = ins.downvoted.find((x: { messageId: string }) => x.messageId === rated[name]!.msg);
      return { conversationId: d.conversationId === rated[name]!.conv, answered: d.answered, cited: d.cited };
    };
    expect(facts("cited")).toEqual({ conversationId: true, answered: true, cited: true });
    expect(facts("uncited")).toEqual({ conversationId: true, answered: true, cited: false });
    // Written by a person, only handed over, an offer of a person, failed, a line no run wrote: none is an answer to correct.
    expect(facts("person")).toEqual({ conversationId: true, answered: false, cited: true });
    for (const name of ["handoff", "offer", "failed", "fixed"]) expect(facts(name), name).toEqual({ conversationId: true, answered: false, cited: false });
  });

  it("shows first what saving masks: the visitor's details, however written, and not the office's", async () => {
    const r = await call(tokens.editor!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [ASKED, REPLY] });
    expect(r.texts).toEqual(["When is the registry office open? Write to [email] or call [phone]. Tax code [tax id].", MASKED]);
    expect(r.masked.sort()).toEqual(["email", "phone", "taxId"]);
    // The contact the visitor left for a person counts as theirs.
    const left = await call(tokens.editor!, "POST", `/conversations/${rated.contact!.conv}/without-visitor-data`, { texts: ["Call 0039 000 9990000 or L.Verdi@example.org."] });
    expect(left.texts).toEqual(["Call [phone] or [email]."]);
    // Who may save a verified answer: an editor yes; an analyst, who reads conversations, or a viewer no; someone of
    // another site does not find it. The question and the answer only.
    await call(tokens.analyst!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [REPLY] }, 403);
    await call(tokens.viewer!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [REPLY] }, 403);
    await call(tokens.elsewhere!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [REPLY] }, 404);
    await call(tokens.editor!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: [ASKED, REPLY, REPLY] }, 400);
  });

  it("checks at most so many times a minute per person, before looking anything up", async () => {
    const busy = await session((await createUser(sql, tenantId, { email: "busy@comune.example", name: "Busy", role: "editor" }))!.id);
    for (let i = 0; i < VISITOR_DATA_CHECKS_PER_MINUTE; i++) await call(busy, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: ["Hello"] });
    const refused = await call(busy, "POST", "/conversations/conv_missing/without-visitor-data", { texts: ["Hello"] }, 429);
    expect(refused.error.code).toBe("rate_limited");
    // Someone else is not slowed down.
    await call(tokens.editor!, "POST", `/conversations/${rated.cited!.conv}/without-visitor-data`, { texts: ["Hello"] });
  });

  it("counts each save, and each conversation of an import, with the checks, per person, before reading anything", async () => {
    const source = (await admin("POST", "/sources", { name: "Counted answers", type: "answers" }, 201)).id;
    const suite = (await admin("POST", "/evals", { name: "Counted cases", assistantId }, 201)).id;
    const conv = rated.cited!.conv;
    await admin("POST", `/conversations/${conv}/without-visitor-data`, { texts: ["Hello"] });
    await admin("PUT", `/sources/${source}/answers`, { question: "Counted?", answer: REPLY, conversationId: conv });
    // A long import from one conversation is one check while its cases hold few details.
    const plainCases = Array.from({ length: 60 }, (_, i) => ({ question: `Plain case ${i}`, expectedAnswer: i ? "From 9.00 to 12.30, L. 241/1990." : REPLY, conversationId: conv }));
    const { items } = await admin("POST", `/evals/${suite}/cases`, { cases: plainCases }, 201);
    expect([items.length, items[0].expectedAnswer]).toEqual([60, MASKED]);
    const count = async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM eval_cases WHERE suite_id = ${suite}`)[0]!.n;
    // More than the minute has left: refused whole, nothing saved. More than any minute has: said.
    const cases = (n: number) => Array.from({ length: n }, (_, i) => ({ question: `Case ${i}`, expectedAnswer: `${REPLY} +39 000 111 ${3000 + i}`, conversationId: conv }));
    const never = await admin("POST", `/evals/${suite}/cases`, { cases: cases(80) }, 400);
    expect(never.error.details).toMatchObject({ reason: "too_many_checks", max: VISITOR_DATA_CHECKS_PER_MINUTE });
    const conversations = Array.from({ length: VISITOR_DATA_CHECKS_PER_MINUTE + 1 }, (_, i) => ({ question: `Case ${i}`, conversationId: `conv_missing${i}` }));
    expect((await admin("POST", `/evals/${suite}/cases`, { cases: conversations }, 400)).error.details.reason).toBe("too_many_checks");
    expect((await admin("POST", `/evals/${suite}/cases`, { cases: cases(64) }, 429)).error.code).toBe("rate_limited");
    expect(await count()).toBe(60);
    await admin("PUT", `/sources/${source}/answers`, { question: "Counted again?", answer: REPLY, conversationId: "conv_missing" }, 429);
    // Without a conversation nothing is compared, nothing counted.
    await admin("PUT", `/sources/${source}/answers`, { question: "Typed", answer: "From 9." });
    await admin("POST", `/evals/${suite}/cases`, { cases: [{ question: "Typed", expectedAnswer: "From 9." }] }, 201);
  });

  it("compares nothing past MAX_COMPARED: guesses at what another visitor wrote tell nothing", async () => {
    const known = await signedIn({ subject: `user:${newId("sub")}`, said: ["Il mio numero è +39 000 000 4321", "Il mio numero: 0000004321"] });
    const unknown = await signedIn({ subject: `user:${newId("sub")}`, said: ["Nessun numero"] });
    const guesses = (from: number, as: (i: number) => string) => Array.from({ length: 950 }, (_, i) => as(from + i)).join(", ");
    for (const as of [(i: number) => `+39 000 000 ${i}`, (i: number) => `pratica 000000${i}`]) {
      const texts = [guesses(4000, as), guesses(4950, as)];
      const r = await call(tokens.editor!, "POST", `/conversations/${known}/without-visitor-data`, { texts });
      expect(r).toEqual(await call(tokens.editor!, "POST", `/conversations/${unknown}/without-visitor-data`, { texts }));
      // What the masking finds is masked, the other numbers stay as written.
      if (as(0).startsWith("pratica")) expect(r.texts).toEqual(texts);
      else expect(r.texts.join()).not.toMatch(/\d{4}/);
      expect(r.everyDetail).toBe(true);
    }
    // Fewer, and the visitor's are told apart (written where the masking takes them for references, too).
    const few = { texts: ["pratica 0000004320, pratica 0000004321", "+39 000 000 4321"] };
    expect(await call(tokens.editor!, "POST", `/conversations/${known}/without-visitor-data`, few)).toMatchObject({ texts: ["pratica 0000004320, pratica [phone]", "[phone]"], everyDetail: false });
    // The question and the answer count together.
    const split = { texts: [Array.from({ length: 11 }, (_, i) => `pratica 000000${4315 + i}`).join(", "), "pratica 0000004300, ".repeat(10)] };
    expect(await call(tokens.editor!, "POST", `/conversations/${known}/without-visitor-data`, split)).toEqual(
      await call(tokens.editor!, "POST", `/conversations/${unknown}/without-visitor-data`, split),
    );
    // Saved the same way: the question and the answer are one check.
    const source = (await admin("POST", "/sources", { name: "Guessed answers", type: "answers" }, 201)).id;
    const many = guesses(4300, (i) => `+39 000 000 ${i}`);
    const saved = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: "Numbers?", answer: many.slice(0, 19_000), conversationId: known });
    expect(saved.answer).not.toMatch(/\d{4}/);
  });

  it("reads a visitor's digits in their own script and an address with invisible characters, in the question and the answer", async () => {
    const said = "رقمي +٣٩ ٠٠٠ ٠٠٠ ٥٥٥٥ e la mia mail anna.ver\u00ADdi.rv@example.org";
    const conv = await signedIn({ subject: `user:${newId("sub")}`, said: [said, "Carta ٤١١١ ١١١١ ١١١١ ١١١١"] });
    const reply = "La richiameremo al +39 000 000 5555 e scriveremo a anna.verdi.rv@example.org. Orari: 9–12 [1].";
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: [said, reply] });
    expect(r.texts).toEqual(["رقمي [phone] e la mia mail [email]", "La richiameremo al [phone] e scriveremo a [email]. Orari: 9–12 [1]."]);
    expect(r.masked.sort()).toEqual(["email", "phone"]);
    const source = (await admin("POST", "/sources", { name: "Answers in other scripts", type: "answers" }, 201)).id;
    const saved = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: said, answer: reply, fromVisitor: true, conversationId: conv });
    expect([saved.question, saved.answer]).toEqual(r.texts);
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

  it("masks what the visitor wrote in any message, sent in a file, had on the page or from a page tool, left for a person or is remembered", async () => {
    const conv = newId("conv");
    const subject = `user:${newId("sub")}`;
    const at = new Date(Date.now() - 60_000);
    await sql`INSERT INTO conversations ${sql({
      id: conv, tenant_id: tenantId, assistant_id: assistantId, widget_id: siteId, subject_id: subject, subject_kind: "user",
      handoff_contact: sql.json({ email: null, phone: null, message: "Or call me on +39 000 000 2222.", at: at.toISOString() }), created_at: at, updated_at: at,
    })}`;
    const first = newId("msg");
    await sql`INSERT INTO messages ${sql({ id: first, tenant_id: tenantId, conversation_id: conv, role: "user", content: "Hello, when is the office open?", status: "complete", created_at: at })}`;
    const second = newId("msg");
    const later = new Date(at.getTime() + 1000);
    await sql`INSERT INTO messages ${sql({ id: second, tenant_id: tenantId, conversation_id: conv, role: "user", content: "My number is +39 000 000 1111.", status: "complete", created_at: later })}`;
    await sql`INSERT INTO attachments ${sql({
      id: newId("att"), tenant_id: tenantId, conversation_id: conv, message_id: second, media_type: "application/pdf", name: "request.pdf", size: 1,
      data: Buffer.from("x"), text: "Sender: anna.sender@example.net",
    })}`;
    const run = newId("run");
    await sql`INSERT INTO runs ${sql({
      id: run, tenant_id: tenantId, conversation_id: conv, widget_id: siteId, user_message_id: second, status: "completed", model_alias: "standard",
      assistant_version: 1, input_tokens: 1, output_tokens: 1, finished_at: later, created_at: later,
      context: sql.json({ url: "https://comune.example/servizi", title: "Area personale di anna.title@example.net", attributes: { email: "anna.page@example.net", plan: "residente" } }),
    })}`;
    // What a tool of the host page returned about the visitor: the assistant read it too.
    await sql`INSERT INTO run_inputs ${sql({ run_id: run, call_id: "call_1", data: sql.json({ approved: null, output: { profile: { mobile: "+39 000 000 3333", mail: "anna.tool@example.net" } }, isError: false }) })}`;
    await sql`INSERT INTO memories ${sql({ id: newId("mem"), tenant_id: tenantId, subject_id: subject, content: "Prefers e-mail at anna.memo@example.net", conversation_id: null })}`;
    const texts = [
      "We will call +39 000 000 1111, +39 000 000 2222 and +39 000 000 3333. We wrote to anna.sender@example.net, anna.page@example.net, anna.title@example.net, anna.tool@example.net and anna.memo@example.net.",
      "The office: +39 000 111 2222, anagrafe@comune.example.",
    ];
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts });
    expect(r.texts).toEqual(["We will call [phone], [phone] and [phone]. We wrote to [email], [email], [email], [email] and [email].", texts[1]]);
    expect(r.partial).toBe(false);
  });

  it("does not find a conversation of another organisation: nothing masked by it tells what its visitor wrote", async () => {
    const other = await createTenant(sql, "Another organisation");
    const k = generateAdminKey();
    await insertAdminKey(sql, other, "test", k.hash, k.prefix);
    const otherAssistant = (await call(k.key, "POST", "/assistants", { name: "Other" }, 201)).id;
    const otherSiteId = (await call(k.key, "POST", "/widgets", { assistantId: otherAssistant, name: "Other site" }, 201)).widget.id;
    const conv = newId("conv");
    await sql`INSERT INTO conversations ${sql({ id: conv, tenant_id: other, assistant_id: otherAssistant, widget_id: otherSiteId, subject_id: `anon:${conv}`, subject_kind: "anonymous" })}`;
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: other, conversation_id: conv, role: "user", content: ASKED, status: "complete" })}`;
    expect((await call(k.key, "POST", `/conversations/${conv}/without-visitor-data`, { texts: [REPLY] })).texts).toEqual([MASKED]);
    await admin("POST", `/conversations/${conv}/without-visitor-data`, { texts: [REPLY] }, 404);
    const source = (await admin("POST", "/sources", { name: "Answers of the other test", type: "answers" }, 201)).id;
    await admin("PUT", `/sources/${source}/answers`, { question: "Opening hours", answer: REPLY, conversationId: conv }, 404);
    const suite = (await admin("POST", "/evals", { name: "Other organisation", assistantId }, 201)).id;
    await admin("POST", `/evals/${suite}/cases`, { cases: [{ question: "Opening hours", expectedAnswer: REPLY, conversationId: conv }] }, 404);
  });

  it("masks every text of a test case, and saving the same case again does not add it twice", async () => {
    const suite = (await admin("POST", "/evals", { name: "Saved twice", assistantId }, 201)).id;
    const one = { question: "When is the office open?", expectedAnswer: REPLY, mustNotInclude: ["luca.verdi@example.com", "RSSMRA80A00H501U"], conversationId: rated.cited!.conv };
    const first = (await admin("POST", `/evals/${suite}/cases`, { cases: [one] }, 201)).items[0];
    expect(first.mustNotInclude).toEqual(["[email]", "[tax id]"]);
    // The answer to the first save was lost and the person saves again: the case is there once.
    const again = (await admin("POST", `/evals/${suite}/cases`, { cases: [one] }, 201)).items[0];
    expect(again.id).toBe(first.id);
    // With other phrases it is another case.
    const [other] = (await admin("POST", `/evals/${suite}/cases`, { cases: [{ ...one, mustInclude: ["9.00"] }] }, 201)).items;
    expect(other).toMatchObject({ mustInclude: ["9.00"] });
    expect(other.id).not.toBe(first.id);
    // Typed by the team (not from a conversation), the same case twice is two cases, as before.
    const typed = { question: "Opening hours", expectedAnswer: "From 9." };
    await admin("POST", `/evals/${suite}/cases`, { cases: [typed, typed] }, 201);
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM eval_cases WHERE suite_id = ${suite}`;
    expect(n).toBe(4);
  });

  it("keeps out of the audit log what the visitor wrote: the texts as saved, masked, and nothing of a preview", async () => {
    const conv = rated.cited!.conv;
    await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: [ASKED, REPLY] });
    const source = (await admin("POST", "/sources", { name: "Audited answers", type: "answers" }, 201)).id;
    await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: ASKED, answer: REPLY, fromVisitor: true, conversationId: conv });
    // Copied from a visitor's question in Insights, without the conversation: the question is masked as saved.
    await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: ASKED, answer: "From 9 to 12.", fromVisitor: true });
    const suite = (await admin("POST", "/evals", { name: "Audited cases", assistantId }, 201)).id;
    await admin("POST", `/evals/${suite}/cases`, {
      cases: [
        { question: ASKED, expectedAnswer: REPLY, mustInclude: ["+39 000 000 0000"], mustNotInclude: ["luca.verdi@example.com"], history: [{ role: "user", content: ASKED }], conversationId: conv },
        { question: ASKED, expectedAnswer: "From 9 to 12.", fromVisitor: true },
      ],
    }, 201);
    await admin("POST", `/assistants/${assistantId}/suggestions`, { text: "Office hours? luca.verdi@example.com, +39 000 000 0000", fromVisitor: true });

    const rows = await sql<{ action: string; changes: string | null }[]>`
      SELECT action, changes::text AS changes FROM audit_log
      WHERE action = 'conversations.without-visitor-data' OR changes::text ~ '"(conversationId|fromVisitor)"' ORDER BY id`;
    const actions = rows.map((r) => r.action);
    for (const a of ["conversations.without-visitor-data", "answers.upsert", "eval-cases.create", "assistants.suggestions"]) expect(actions).toContain(a);
    for (const r of rows) expect(r.changes ?? "", r.action).not.toMatch(VISITOR_DATA);
    // What was saved is still told: the masked texts and where they came from.
    expect(rows.filter((r) => r.action === "conversations.without-visitor-data").every((r) => r.changes === null)).toBe(true);
    expect(rows.find((r) => r.action === "answers.upsert" && r.changes?.includes("conversationId"))!.changes).toContain("[email]");
  });

  /** A signed-in visitor's conversation on `site` with these messages, and what is remembered about them. */
  const signedIn = async (o: { subject: string; site?: string; tenant?: string; assistant?: string; said?: string[]; files?: string[] }) => {
    const conv = newId("conv");
    const t = o.tenant ?? tenantId;
    await sql`INSERT INTO conversations ${sql({
      id: conv, tenant_id: t, assistant_id: o.assistant ?? assistantId, widget_id: o.site ?? siteId, subject_id: o.subject, subject_kind: "user",
    })}`;
    for (const content of o.said ?? []) {
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: t, conversation_id: conv, role: "user", content, status: "complete" })}`;
    }
    for (const text of o.files ?? []) {
      await sql`INSERT INTO attachments ${sql({ id: newId("att"), tenant_id: t, conversation_id: conv, media_type: "application/pdf", name: "modulo.pdf", size: 1, data: Buffer.from("x"), text })}`;
    }
    return conv;
  };
  const remember = (subject: string, content: string, conversation: string | null, tenant = tenantId) =>
    sql`INSERT INTO memories ${sql({ id: newId("mem"), tenant_id: tenant, subject_id: subject, content, conversation_id: conversation })}`;

  it("reads every memory the assistant can use about the visitor, whoever asks, and none of another organisation", async () => {
    const subject = `user:${newId("sub")}`;
    const here = await signedIn({ subject, said: ["Hello"] });
    const there = await signedIn({ subject, site: otherSite, said: ["Hi"] });
    // The assistant reads all of a user's memories in the organisation on every site: learned on this site, on
    // another one, without a conversation, or in a conversation deleted since.
    await remember(subject, "E-mail: here.memo@example.net", here);
    await remember(subject, "E-mail: there.memo@example.net", there);
    await remember(subject, "E-mail: none.memo@example.net", null);
    await remember(subject, "E-mail: gone.memo@example.net", "conv_deleted_since");
    // The same user id in another organisation (ids come from each host site): none of its memories is read.
    const other = await createTenant(sql, "Same user elsewhere");
    await remember(subject, "E-mail: other.org.memo@example.net", null, other);
    const texts = ["We wrote to here.memo@example.net, there.memo@example.net, none.memo@example.net, gone.memo@example.net and other.org.memo@example.net."];
    const masked = ["We wrote to [email], [email], [email], [email] and other.org.memo@example.net."];
    expect((await call(tokens.editor!, "POST", `/conversations/${here}/without-visitor-data`, { texts })).texts).toEqual(masked);
    // Someone limited to this conversation's site: masked all the same. What limits them is what they may open,
    // never what is masked: a detail the assistant repeated from another site's memory would otherwise be saved.
    tokens.siteOnly ??= await session((await createUser(sql, tenantId, { email: "site.only@comune.example", name: "Site only", role: "editor", widgetScope: [siteId] }))!.id);
    expect((await call(tokens.siteOnly!, "POST", `/conversations/${here}/without-visitor-data`, { texts })).texts).toEqual(masked);
    const source = (await admin("POST", "/sources", { name: "Answers of a limited editor", type: "answers" }, 201)).id;
    const saved = await call(tokens.siteOnly!, "PUT", `/sources/${source}/answers`, { question: "My e-mail?", answer: "We wrote to there.memo@example.net and gone.memo@example.net.", conversationId: here });
    expect(saved.answer).toBe("We wrote to [email] and [email].");
  });

  it("never takes the organisation's own contacts for the visitor's: in its knowledge or in an assistant's hand-off settings", async () => {
    const docs = (await admin("POST", "/sources", { name: "Comune pages", type: "manual" }, 201)).id;
    // Each in a page of its own: each is found by its own search (the phone written in groups).
    await admin("PUT", `/sources/${docs}/documents`, { title: "Ufficio tributi", content: "Ufficio tributi: tel. +39 000 222 3333. Aperto dal lunedì al venerdì." });
    await admin("PUT", `/sources/${docs}/documents`, { title: "Scrivere all'ufficio", content: "Le richieste si inviano a tributi@comune.example." });
    await admin("POST", `/assistants/${assistantId}/sources`, { sourceId: docs });
    await sql`UPDATE assistants SET handoff = handoff || ${sql.json({ phone: "+39 000 666 7777", email: "urp@comune.example" })} WHERE id = ${assistantId}`;
    // A town's form the visitor attached prints the office's contacts beside their own phone; they also write the
    // number of the office's hand-off settings themselves.
    const conv = await signedIn({
      subject: `user:${newId("sub")}`,
      said: ["Is 0039 000 666 7777 the right number? Or urp@comune.example?"],
      files: ["COMUNE DI ESEMPIO - Ufficio tributi, tel. +39 000 2223333, tributi@comune.example. Richiedente: tel. +39 000 444 5555."],
    });
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, {
      texts: ["Call the office on +39 000 222 3333 or write to tributi@comune.example; the desk is +39 000 666 7777, urp@comune.example. We will call you on +39 000 444 5555."],
    });
    expect(r.texts).toEqual(["Call the office on +39 000 222 3333 or write to tributi@comune.example; the desk is +39 000 666 7777, urp@comune.example. We will call you on [phone]."]);
    expect(r.masked).toEqual(["phone"]);
    // Saved the same way: the answer can carry the office's number.
    const source = (await admin("POST", "/sources", { name: "Office answers", type: "answers" }, 201)).id;
    const saved = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: "Office phone?", answer: "Call +39 000 222 3333.", conversationId: conv });
    expect(saved.answer).toBe("Call +39 000 222 3333.");
  });

  it("counts no public detail of the organisation's: a list of its offices keeps its contacts, and only the visitor's is masked", async () => {
    const offices = Array.from({ length: 12 }, (_, i) => `Ufficio ${i}: tel. +39 000 ${720 + i} 1000, fax +39 000 ${740 + i} 1000, ufficio${i}@comune.example`);
    const docs = (await admin("POST", "/sources", { name: "Office list", type: "manual" }, 201)).id;
    for (const [i, content] of offices.entries()) await admin("PUT", `/sources/${docs}/documents`, { title: `Ufficio ${i}`, content });
    const list = (await admin("POST", "/assistants", { name: "Office list" }, 201)).id;
    await admin("POST", `/assistants/${list}/sources`, { sourceId: docs });
    const conv = await signedIn({ subject: `user:${newId("sub")}`, assistant: list, said: ["Call me on +39 000 444 7777, or is it +39 000 723 1000?"] });
    const check = async (text: string) => call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: [text] });
    expect(await check(`${offices.join("\n")}\nWe call +39 000 444 7777.`)).toMatchObject({ texts: [`${offices.join("\n")}\nWe call [phone].`], masked: ["phone"], everyDetail: false });
    // With more than MAX_COMPARED others, nothing is compared: the organisation's own stay all the same.
    const others = Array.from({ length: 21 }, (_, i) => `+39 000 888 ${2000 + i}`).join(", ");
    expect(await check(`${offices[0]}\n${others}`)).toMatchObject({ texts: [`${offices[0]}\n${others.replace(/\+39 000 888 \d{4}/g, "[phone]")}`], everyDetail: true });
  });

  it("finds each public contact of the organisation's, also beside one that is on every page", async () => {
    const pages = (await admin("POST", "/sources", { name: "Service pages", type: "manual" }, 201)).id;
    // One page with the office, and many with the switchboard and a number the masking takes for a reference.
    await admin("PUT", `/sources/${pages}/documents`, { title: "Tributi", content: "Ufficio tributi: tel. +39 000 616 2000, tributi.elenco@comune.example." });
    const [like] = await sql<{ id: string }[]>`SELECT id FROM chunks WHERE tenant_id = ${tenantId} AND source_id = ${pages}`;
    const switchboard = "Centralino: tel. +39 000 515 1000, centralino@comune.example. Pratica 0007173000. Pagina ";
    await sql`
      INSERT INTO chunks (id, tenant_id, source_id, document_id, ord, content, search_text, access)
      SELECT c.id || '_' || i, c.tenant_id, c.source_id, c.document_id, c.ord + i, ${switchboard} || i, ${`${toSearchText(switchboard)} `} || i, c.access
      FROM chunks c, generate_series(1, 2500) i WHERE c.id = ${like!.id}`;
    // The office's page after all the others, as a page read again is.
    await sql`UPDATE chunks SET ord = 5000 WHERE id = ${like!.id}`;
    const services = (await admin("POST", "/assistants", { name: "Services" }, 201)).id;
    await admin("POST", `/assistants/${services}/sources`, { sourceId: pages });
    const text = "Centralino +39 000 515 1000, pratica 0007173000, centralino@comune.example; tributi +39 000 616 2000, tributi.elenco@comune.example.";
    const conv = await signedIn({ subject: `user:${newId("sub")}`, assistant: services, said: [text, "Il mio telefono è 0007173000"] });
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: [text] });
    expect(r.texts[0]).toMatch(/^Centralino \+39 000 515 1000, pratica \[phone\], centralino@comune\.example; tributi \+39 000 616 2000, tributi\.elenco@comune\.example\.$/);
  });

  it("masks what the team wrote to the visitor, which the assistant reads too, but not the organisation's own contacts", async () => {
    const conv = await signedIn({ subject: `user:${newId("sub")}`, said: ["Can someone call me?"] });
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "assistant", author_name: "Maria Rossi", content: "We call you on +39 000 444 8888; our desk is +39 000 666 7777.", status: "complete" })}`;
    await sql`UPDATE assistants SET handoff = handoff || ${sql.json({ phone: "+39 000 666 7777" })} WHERE id = ${assistantId}`;
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: ["A colleague calls +39 000 444 8888. Desk: +39 000 666 7777."] });
    expect(r.texts).toEqual(["A colleague calls [phone]. Desk: +39 000 666 7777."]);
  });

  it("takes for the organisation's own only an office's kind of detail, in a passage anyone may read of the conversation's assistant", async () => {
    // A staff-only page of this assistant holds a resident's phone and e-mail; a public page of another assistant only
    // holds an office's; a public page of this assistant holds a person's tax code. None of them is public and the
    // organisation's own here: a visitor who writes them has them masked.
    const staff = (await admin("POST", "/sources", { name: "Pratiche interne", type: "manual", access: ["staff"] }, 201)).id;
    await admin("PUT", `/sources/${staff}/documents`, { title: "Pratica 12", content: "Residente: tel. +39 000 777 8888, residente.privato@example.net." });
    const elsewhere = (await admin("POST", "/sources", { name: "Pagine di un altro ufficio", type: "manual" }, 201)).id;
    await admin("PUT", `/sources/${elsewhere}/documents`, { title: "Polizia locale", content: "Polizia locale: tel. +39 000 888 9999, polizia@comune.example." });
    const people = (await admin("POST", "/sources", { name: "Albo", type: "manual" }, 201)).id;
    await admin("PUT", `/sources/${people}/documents`, { title: "Avviso", content: "Notifica al contribuente con codice fiscale BNCGPP80A00H501V." });
    const own = (await admin("POST", "/assistants", { name: "Pratiche" }, 201)).id;
    await admin("POST", `/assistants/${own}/sources`, { sourceId: staff });
    await admin("POST", `/assistants/${own}/sources`, { sourceId: people });
    const other = (await admin("POST", "/assistants", { name: "Polizia locale" }, 201)).id;
    await admin("POST", `/assistants/${other}/sources`, { sourceId: elsewhere });
    const conv = await signedIn({
      subject: `user:${newId("sub")}`,
      assistant: own,
      said: ["I am at +39 000 777 8888 and residente.privato@example.net; also +39 000 888 9999, polizia@comune.example. My tax code is BNCGPP80A00H501V."],
    });
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, {
      texts: ["We will call +39 000 777 8888, write to residente.privato@example.net, +39 000 888 9999, polizia@comune.example, about BNCGPP80A00H501V."],
    });
    expect(r.texts).toEqual(["We will call [phone], write to [email], [phone], [email], about [tax id]."]);
    const source = (await admin("POST", "/sources", { name: "Public answers", type: "answers" }, 201)).id;
    const saved = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: "Contact?", answer: "Call +39 000 777 8888 or write to residente.privato@example.net.", conversationId: conv });
    expect(saved.answer).toBe("Call [phone] or write to [email].");
  });

  it("never takes another organisation's contacts or knowledge for this one's", async () => {
    const other = await createTenant(sql, "Another town");
    const k = generateAdminKey();
    await insertAdminKey(sql, other, "test", k.hash, k.prefix);
    const theirs = (await call(k.key, "POST", "/assistants", { name: "Their desk" }, 201)).id;
    await sql`UPDATE assistants SET handoff = handoff || ${sql.json({ phone: "+39 000 555 6666", email: "their.desk@example.net" })} WHERE id = ${theirs}`;
    const pages = (await call(k.key, "POST", "/sources", { name: "Their pages", type: "manual" }, 201)).id;
    await call(k.key, "PUT", `/sources/${pages}/documents`, { title: "Contatti", content: "Sportello: tel. +39 000 555 7777." });
    // An assistant of this organisation that names their source (never through the API, which refuses it): the
    // passage is still not this organisation's, nor are their hand-off contacts.
    const mine = (await admin("POST", "/assistants", { name: "Mine" }, 201)).id;
    await sql`UPDATE assistants SET source_ids = ${[pages]} WHERE id = ${mine}`;
    const conv = await signedIn({ subject: `user:${newId("sub")}`, assistant: mine, said: ["Call me on +39 000 555 6666 or +39 000 555 7777, or their.desk@example.net."] });
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: ["We call +39 000 555 6666, +39 000 555 7777 and write to their.desk@example.net."] });
    expect(r.texts).toEqual(["We call [phone], [phone] and write to [email]."]);
  });

  it("compares a conversation full of details with the organisation's own quickly, in one search", async () => {
    const emails = Array.from({ length: 150 }, (_, i) => `visitor${i}@example.net`);
    const phones = Array.from({ length: 80 }, (_, i) => `+39 000 3${String(i).padStart(2, "0")} ${String(1000 + i)}`);
    const conv = await signedIn({ subject: `user:${newId("sub")}`, said: [`Contacts: ${emails.join(", ")}`, `Phones: ${phones.join(", ")}`, "Tax code RSSMRA80A00H501U, IBAN IT60X0542811101000000123456"] });
    const texts = [`${emails[0]} ${phones[79]} RSSMRA80A00H501U`];
    const few = await signedIn({ subject: `user:${newId("sub")}`, said: ["Contacts: none"] });
    const time = async (id: string) => {
      const started = performance.now();
      const r = await call(tokens.editor!, "POST", `/conversations/${id}/without-visitor-data`, { texts });
      return { r, ms: performance.now() - started };
    };
    const [base, { r, ms }] = [await time(few), await time(conv)];
    // Compared with a short conversation, not with a clock.
    expect(ms / Math.max(base.ms, 50)).toBeLessThan(20);
    expect(r.texts).toEqual(["[email] [phone] [tax id]"]);
  });

  it("reads each file as far as the model reads it", async () => {
    // 24,000 characters in: past what an earlier limit read, well within what the model reads of a file.
    const big = `${"Modulo. ".repeat(3000)} far.in.file@example.net`;
    const conv = await signedIn({ subject: `user:${newId("sub")}`, files: ["First: near.in.file@example.net", big] });
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: ["near.in.file@example.net, far.in.file@example.net"] });
    expect(r).toEqual({ texts: ["[email], [email]"], masked: ["email"], partial: false, unchecked: [], everyDetail: false });
  });

  it("reads what the assistant knows of the visitor before their files, and says when a long conversation was not read in full", async () => {
    const subject = `user:${newId("sub")}`;
    // Nine files of 60,000 characters each: more than is read in all. The last one's detail is past the limit.
    const files = Array.from({ length: 9 }, (_, i) => `File ${i}. ${"Modulo di richiesta. ".repeat(2857)}`.slice(0, 60_000 - 40) + (i === 8 ? " late.in.file@example.net" : ""));
    const conv = await signedIn({ subject, said: ["My number: +39 000 000 4444"], files });
    await remember(subject, "E-mail: long.memo@example.net", null);
    await sql`UPDATE conversations SET handoff_contact = ${sql.json({ email: null, phone: null, message: "Or write to long.left@example.net", at: new Date().toISOString() })} WHERE id = ${conv}`;
    await sql`INSERT INTO runs ${sql({
      id: newId("run"), tenant_id: tenantId, conversation_id: conv, widget_id: siteId, user_message_id: newId("msg"), status: "completed", model_alias: "standard",
      assistant_version: 1, input_tokens: 1, output_tokens: 1, context: sql.json({ attributes: { email: "long.page@example.net" } }),
    })}`;
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, {
      texts: ["We call +39 000 000 4444 and write to long.memo@example.net, long.left@example.net, long.page@example.net, late.in.file@example.net."],
    });
    expect(r.texts).toEqual(["We call [phone] and write to [email], [email], [email], late.in.file@example.net."]);
    expect(r.partial).toBe(true);
  });

  it("says a conversation was not read in full when whole files are left out", async () => {
    // Ten files that fill what is read in all exactly, and an eleventh: never fetched, but counted.
    const conv = await signedIn({ subject: `anon:${newId("sub")}` });
    await sql`UPDATE conversations SET subject_kind = 'anonymous' WHERE id = ${conv}`;
    for (let i = 0; i < 11; i++) {
      const text = `${i} ${"x".repeat(50_000)}`.slice(0, 50_000);
      await sql`INSERT INTO attachments ${sql({ id: newId("att"), tenant_id: tenantId, conversation_id: conv, media_type: "text/plain", name: null, size: 1, data: Buffer.from("x"), text, created_at: new Date(Date.now() - 60_000 + i * 1000) })}`;
    }
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: ["Nothing to hide."] });
    expect(r).toEqual({ texts: ["Nothing to hide."], masked: [], partial: true, unchecked: [], everyDetail: false });
  });

  it("masks a tax code or a card number read from a picture, and says the assistant read pictures or results of actions", async () => {
    // A photo of a health card: kept without its text, the model reads the pixels; the reply quotes what it read.
    const pictured = await signedIn({ subject: `user:${newId("sub")}`, said: ["Here is my card."] });
    await sql`INSERT INTO attachments ${sql({ id: newId("att"), tenant_id: tenantId, conversation_id: pictured, media_type: "image/png", name: "tessera.png", size: 1, data: Buffer.from("x"), text: null })}`;
    const reply = "Il suo codice fiscale è RSSMRA80A00H501U; la carta 4111 1111 1111 1111.";
    const r = await call(tokens.editor!, "POST", `/conversations/${pictured}/without-visitor-data`, { texts: ["Il mio codice fiscale?", reply] });
    expect(r).toEqual({ texts: ["Il mio codice fiscale?", "Il suo codice fiscale è [tax id]; la carta [card]."], masked: ["taxId", "card"], partial: false, unchecked: ["images"], everyDetail: false });
    const source = (await admin("POST", "/sources", { name: "Answers from pictures", type: "answers" }, 201)).id;
    const saved = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: "Il mio codice fiscale?", answer: reply, conversationId: pictured });
    expect(saved.answer).toBe("Il suo codice fiscale è [tax id]; la carta [card].");

    // An action or an MCP tool returned something about the visitor: never kept, so the check is not complete.
    const tools = async (calls: { name: string; isError: boolean; declined?: true; outcome?: string }[], pageTools: string[] = []) => {
      const conv = await signedIn({ subject: `user:${newId("sub")}`, said: ["Where is my request?"] });
      const msg = newId("msg");
      await sql`INSERT INTO messages ${sql({ id: msg, tenant_id: tenantId, conversation_id: conv, role: "assistant", content: "It is open.", status: "complete", tool_calls: sql.json(calls) })}`;
      const run = newId("run");
      await sql`INSERT INTO runs ${sql({
        id: run, tenant_id: tenantId, conversation_id: conv, widget_id: siteId, user_message_id: newId("msg"), assistant_message_id: msg, status: "completed",
        model_alias: "standard", assistant_version: 1, input_tokens: 1, output_tokens: 1,
      })}`;
      for (const [i, name] of pageTools.entries()) {
        await sql`INSERT INTO run_events ${sql({ run_id: run, seq: i + 1, type: "tool.input_required", data: sql.json({ callId: `call_${i}`, name, kind: "client" }) })}`;
      }
      return (await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: ["It is open."] })).unchecked;
    };
    expect(await tools([{ name: "stato_pratica", isError: false }])).toEqual(["actions"]);
    expect(await tools([{ name: "mcp_protocollo__cerca", isError: true }])).toEqual(["actions"]);
    expect(await tools([{ name: "prenota", isError: true, outcome: "not_done" }])).toEqual(["actions"]);
    // Built-in tools read the knowledge, the team's settings or public official sites; a page tool's result is read; an
    // action declined or not done returned nothing.
    expect(
      await tools(
        [
          { name: "search_knowledge", isError: false }, { name: "handoff_to_human", isError: false }, { name: "search_official_sources", isError: false },
          { name: "read_law_article", isError: false }, { name: "compila_modulo", isError: false }, { name: "invia_pec", isError: false, declined: true },
          { name: "prenota", isError: false, outcome: "not_done" },
        ],
        ["compila_modulo"],
      ),
    ).toEqual([]);
    // A tool of the page in one run does not hide an action of the same name called in another.
    const twice = await signedIn({ subject: `user:${newId("sub")}`, said: ["Where is my request?"] });
    for (const page of [true, false]) {
      const msg = newId("msg");
      await sql`INSERT INTO messages ${sql({ id: msg, tenant_id: tenantId, conversation_id: twice, role: "assistant", content: "It is open.", status: "complete", tool_calls: sql.json([{ name: "stato_pratica", isError: false }]) })}`;
      const run = newId("run");
      await sql`INSERT INTO runs ${sql({
        id: run, tenant_id: tenantId, conversation_id: twice, widget_id: siteId, user_message_id: newId("msg"), assistant_message_id: msg, status: "completed",
        model_alias: "standard", assistant_version: 1, input_tokens: 1, output_tokens: 1,
      })}`;
      if (page) await sql`INSERT INTO run_events ${sql({ run_id: run, seq: 1, type: "tool.input_required", data: sql.json({ callId: "call_page", name: "stato_pratica", kind: "client" }) })}`;
    }
    expect((await call(tokens.editor!, "POST", `/conversations/${twice}/without-visitor-data`, { texts: ["It is open."] })).unchecked).toEqual(["actions"]);
  });

  it("takes full-width characters for the plain ones in what the visitor wrote and in the texts saved", async () => {
    const conv = await signedIn({ subject: `user:${newId("sub")}`, said: ["Numero +39 ０００ ０００ ５５５５, e-mail luca．verdi＠example.com", "Or +39 000 000 6666, anna.wide@example.net"] });
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, {
      texts: ["We call +39 000 000 5555 and write to luca.verdi@example.com.", "Or +39 ０００ ０００ ６６６６, anna．wide＠example.net."],
    });
    expect(r.texts).toEqual(["We call [phone] and write to [email].", "Or [phone], [email]."]);
  });

  it("takes no detail for the organisation's own from its verified answers or suggested questions", async () => {
    // A verified answer saved before 1.0.59, or without its conversation, may hold a visitor's phone: it is no office's.
    const answers = (await admin("POST", "/sources", { name: "Old verified answers", type: "answers" }, 201)).id;
    await admin("PUT", `/sources/${answers}/answers`, { question: "Callback?", answer: "We called the resident on +39 000 123 4567." });
    const own = (await admin("POST", "/assistants", { name: "With answers" }, 201)).id;
    await admin("POST", `/assistants/${own}/sources`, { sourceId: answers });
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM chunks WHERE source_id = ${answers} AND content LIKE '%000 123 4567%' AND 'public' = ANY(access)`;
    expect(n).toBeGreaterThan(0);
    const conv = await signedIn({ subject: `user:${newId("sub")}`, assistant: own, said: ["Call me back on +39 000 123 4567."] });
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: ["We will call +39 000 123 4567."] });
    expect(r.texts).toEqual(["We will call [phone]."]);
  });

  it("reads a number a page tool returned as a number", async () => {
    const conv = await signedIn({ subject: `user:${newId("sub")}`, said: ["My profile?"] });
    const run = newId("run");
    await sql`INSERT INTO runs ${sql({
      id: run, tenant_id: tenantId, conversation_id: conv, widget_id: siteId, user_message_id: newId("msg"), status: "completed", model_alias: "standard",
      assistant_version: 1, input_tokens: 1, output_tokens: 1,
    })}`;
    await sql`INSERT INTO run_inputs ${sql({ run_id: run, call_id: "call_n", data: sql.json({ approved: null, output: { phone: 390000008888 }, isError: false }) })}`;
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: ["Your phone: +39 000 000 8888."] });
    expect(r.texts).toEqual(["Your phone: [phone]."]);
  });

  it("knows what the visitor gave on a messaging channel, to sign in, or beside a rating, in this organisation only", async () => {
    const other = await createTenant(sql, "Another organisation's channel");
    const thread = newId("thr");
    await sql`INSERT INTO channel_threads (id, tenant_id, widget_id, address, display_name) VALUES (${thread}, ${tenantId}, ${siteId}, '+390000001212', 'Anna anna.name@example.net')`;
    const chat = await signedIn({ subject: `channel:${thread}`, said: ["Hello"] });
    const texts = ["We call +39 000 000 1212 and write to anna.name@example.net."];
    expect((await call(tokens.editor!, "POST", `/conversations/${chat}/without-visitor-data`, { texts })).texts).toEqual(["We call [phone] and write to [email]."]);
    // The thread of another organisation is not read, whatever a conversation names.
    await sql`UPDATE channel_threads SET tenant_id = ${other} WHERE id = ${thread}`;
    expect((await call(tokens.editor!, "POST", `/conversations/${chat}/without-visitor-data`, { texts })).texts).toEqual(texts);

    // The host site's id of a signed-in user may be their address; a rating may say how to reach them.
    const user = await signedIn({ subject: "user:anna.login@example.net", said: ["Hello"] });
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: user, role: "assistant", content: "Hi.", status: "complete", feedback: "down", feedback_comment: "Wrong: write to anna.rating@example.net" })}`;
    expect((await call(tokens.editor!, "POST", `/conversations/${user}/without-visitor-data`, { texts: ["We write to anna.login@example.net or anna.rating@example.net."] })).texts).toEqual(["We write to [email] or [email]."]);
  });

  it("keeps the contacts of the organisation's groups, and none of another organisation's", async () => {
    const other = await createTenant(sql, "Another organisation's groups");
    await sql`INSERT INTO teams ${sql({ id: newId("team"), tenant_id: tenantId, name: "Tributi", contacts: sql.json({ phone: "+39 000 121 2121", email: "gruppo@comune.example" }) })}`;
    await sql`INSERT INTO teams ${sql({ id: newId("team"), tenant_id: other, name: "Tributi", contacts: sql.json({ phone: "+39 000 343 4343" }) })}`;
    const conv = await signedIn({ subject: `user:${newId("sub")}`, said: ["Is it +39 000 121 2121, gruppo@comune.example or +39 000 343 4343?"] });
    const r = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: ["Call +39 000 121 2121, gruppo@comune.example, not +39 000 343 4343."] });
    expect(r.texts).toEqual(["Call +39 000 121 2121, gruppo@comune.example, not [phone]."]);
  });

  it("shows a question in the visitor's words as it is saved, every detail masked", async () => {
    const question = "Is +39 000 111 2222 the registry office?";
    const conv = rated.cited!.conv;
    const shown = await call(tokens.editor!, "POST", `/conversations/${conv}/without-visitor-data`, { texts: [question, REPLY], fromVisitor: true });
    const source = (await admin("POST", "/sources", { name: "Shown as saved", type: "answers" }, 201)).id;
    const saved = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question, answer: REPLY, fromVisitor: true, conversationId: conv });
    expect([saved.question, saved.answer]).toEqual(shown.texts);
    expect(shown.texts[0]).toBe("Is [phone] the registry office?");
  });

  it("masks for a client that names only the reply it corrects, and only of this organisation", async () => {
    const source = (await admin("POST", "/sources", { name: "Answers of older clients", type: "answers" }, 201)).id;
    const saved = await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: "Older client", answer: REPLY, origin: { messageId: rated.cited!.msg } });
    expect(saved.answer).toBe(MASKED);
    const other = await createTenant(sql, "Another organisation's reply");
    const k = generateAdminKey();
    await insertAdminKey(sql, other, "test", k.hash, k.prefix);
    const theirs = (await call(k.key, "POST", "/sources", { name: "Theirs", type: "answers" }, 201)).id;
    // Their own save, naming a reply that is not theirs: nothing of its visitor is told.
    const plain = await call(k.key, "PUT", `/sources/${theirs}/answers`, { question: "Older client", answer: "Call +39 000 000 0000.", origin: { messageId: rated.cited!.msg } });
    expect(plain.answer).toBe("Call +39 000 000 0000.");
  });

  it("keeps the conversation an answer was written from, also when no reply is named, and marks no reply corrected", async () => {
    const { conv, msg } = rated.uncited!;
    const [asked] = await sql<{ id: string }[]>`SELECT id FROM messages WHERE conversation_id = ${conv} AND role = 'user' ORDER BY created_at, id LIMIT 1`;
    const source = (await admin("POST", "/sources", { name: "Written from a conversation", type: "answers" }, 201)).id;
    await admin("POST", `/assistants/${assistantId}/sources`, { sourceId: source });
    const linksOf = (id: string) => sql`SELECT message_id AS message, question_key IS NOT NULL AS question FROM verified_answer_links WHERE answer_id = ${id} ORDER BY question_key NULLS LAST, message_id`;
    const write = (body: object) => admin("PUT", `/sources/${source}/answers`, { answer: "From 9 to 12.", ...body });

    const alone = await write({ question: "Named by its conversation only", conversationId: conv });
    expect(alone.origin).toBeUndefined();
    expect(await linksOf(alone.id)).toEqual([{ message: asked!.id, question: false }]);
    // Saved again: no second link.
    await write({ id: alone.id, question: "Named by its conversation only, again", conversationId: conv });
    expect(await linksOf(alone.id)).toHaveLength(1);
    const replies = await correctedReplies(sql, tenantId, [{ id: msg, question: ASKED, createdAt: new Date(0), assistantId }]);
    expect(replies.map((r) => r.answerId)).not.toContain(alone.id);

    // A link that failed is said; saving again links it.
    await sql`ALTER TABLE verified_answer_links RENAME TO verified_answer_links_away`;
    let left: { id: string; origin?: unknown };
    try {
      left = await write({ question: "Its link failed", conversationId: conv });
    } finally {
      await sql`ALTER TABLE verified_answer_links_away RENAME TO verified_answer_links`;
    }
    expect(left.origin).toEqual({ linked: false });
    expect((await write({ id: left.id, question: "Its link failed", conversationId: conv })).origin).toBeUndefined();
    expect(await linksOf(left.id)).toEqual([{ message: asked!.id, question: false }]);

    // The reply it corrects stands for its conversation; one of another conversation does not.
    const named = await write({ question: "Named by its reply too", conversationId: conv, origin: { messageId: msg } });
    expect(await linksOf(named.id)).toEqual([{ message: msg, question: true }]);
    const two = await write({ question: "Named by another reply", conversationId: conv, origin: { messageId: rated.cited!.msg } });
    expect(await linksOf(two.id)).toEqual([{ message: rated.cited!.msg, question: true }, { message: asked!.id, question: false }]);
    // Written from no conversation: nothing to keep.
    expect(await linksOf((await write({ question: "Written by the team" })).id)).toEqual([]);
  });

  it("records an import of verified answers by its source and rows, without its words, in the log and its webhook", async () => {
    const hook = await admin("POST", "/webhooks", { url: "https://siem.example/imports", events: ["audit.recorded"] }, 201);
    const source = (await admin("POST", "/sources", { name: "Imported answers", type: "answers" }, 201)).id;
    const items = [{ question: "Asked by Quintilia?", answer: "Write to Quintilia Prova." }, { question: "", answer: "Quintilia" }];
    expect(await admin("POST", `/sources/${source}/answers/import`, { items, firstLine: 2 })).toMatchObject({ created: 1, skipped: 1 });
    const rows = await sql`SELECT target_id, changes FROM audit_log WHERE action = 'answers.import'`;
    expect(rows).toEqual([{ target_id: source, changes: { items: 2, firstLine: 2 } }]);
    const sent = () => sql<{ body: string }[]>`SELECT payload->>'body' AS body FROM jobs WHERE payload->>'event' = 'audit.recorded' AND payload->>'body' LIKE '%answers.import%'`;
    await expect.poll(async () => (await sent()).length).toBeGreaterThan(0);
    expect(JSON.stringify(await sent())).not.toContain("Quintilia");
    await admin("DELETE", `/webhooks/${hook.webhook?.id ?? hook.id}`, undefined, 204);
  });

  it("records nothing of an import that is refused or fails half-way", async () => {
    const source = (await admin("POST", "/sources", { name: "Imports that fail", type: "answers" }, 201)).id;
    const pairs = [{ question: "Asked by Quintilia again?", answer: "Quintilia Prova" }, { question: "Quintilia stops?", answer: "Quintilia Prova" }];
    await admin("POST", `/sources/${source}/answers/import`, { items: [...pairs, { question: "Quintilia\u0000", answer: "x" }] }, 400);
    await sql.unsafe(`CREATE FUNCTION stop_import() RETURNS trigger AS $$ BEGIN IF NEW.question = 'Quintilia stops?' THEN RAISE EXCEPTION 'stopped'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER stop_import BEFORE INSERT ON verified_answers FOR EACH ROW EXECUTE FUNCTION stop_import();`);
    try {
      await admin("POST", `/sources/${source}/answers/import`, { items: pairs }, 500);
    } finally {
      await sql.unsafe("DROP TRIGGER stop_import ON verified_answers; DROP FUNCTION stop_import();");
    }
    expect(await admin("GET", `/sources/${source}/answers`)).toEqual([]);
    expect(await sql`SELECT 1 FROM audit_log WHERE target_id = ${source} AND action = 'answers.import'`).toHaveLength(0);
    const [{ said }] = await sql<{ said: string }[]>`SELECT coalesce(string_agg(changes::text, ' '), '') AS said FROM audit_log`;
    expect(said).not.toContain("Quintilia");
  });

  it("sends the texts as saved to the webhooks that follow the audit log", async () => {
    await admin("POST", "/webhooks", { url: "https://siem.example/hook", events: ["audit.recorded"] }, 201);
    const source = (await admin("POST", "/sources", { name: "Streamed answers", type: "answers" }, 201)).id;
    await call(tokens.editor!, "PUT", `/sources/${source}/answers`, { question: ASKED, answer: REPLY, fromVisitor: true, conversationId: rated.cited!.conv });
    let sent: { action: string }[] = [];
    await expect.poll(async () => {
      const jobs = await sql<{ payload: { event: string; body: string } }[]>`SELECT payload FROM jobs WHERE payload->>'event' = 'audit.recorded'`;
      sent = jobs.map((j) => JSON.parse(j.payload.body).data);
      return sent.map((e) => e.action);
    }).toContain("answers.upsert");
    expect(JSON.stringify(sent)).toContain("[email]");
    expect(JSON.stringify(sent)).not.toMatch(VISITOR_DATA);
  });

  it("records a reply to the visitor without its text: the reply stays in the conversation", async () => {
    const conv = rated.uncited!.conv;
    const content = "Dear visitor, we will write to luca.verdi@example.com and call +39 000 000 0000 tomorrow.";
    const sent = await admin("POST", `/conversations/${conv}/reply`, { content, displayName: "Front office" }, 201);
    const [kept] = await sql<{ content: string }[]>`SELECT content FROM messages WHERE id = ${sent.id}`;
    expect(kept!.content).toBe(content);
    const rows = await sql<{ target_id: string; status: number; changes: unknown }[]>`SELECT target_id, status, changes FROM audit_log WHERE action = 'conversations.reply'`;
    expect(rows).toEqual([{ target_id: conv, status: 201, changes: { characters: content.length } }]);
    const [{ all }] = await sql<{ all: string }[]>`SELECT coalesce(string_agg(row_to_json(a)::text, ' '), '') AS all FROM audit_log a`;
    expect(all).not.toMatch(/Dear visitor/);
  });
});

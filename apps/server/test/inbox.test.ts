/** Live agent inbox: take over a handed-off chat, reply in real time, hand back. */
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, insertMessage } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";

class RecordingModel implements ChatModel {
  readonly id = "rec";
  readonly provider = "test";
  readonly model = "rec";
  requests: ChatRequest[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    yield { type: "text", text: `AI: ${req.question}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** Read SSE frames from a streaming response until `until` matches or the time runs out. */
async function readEvents(res: Response, until: (events: { id: string | null; event: string; data: unknown }[]) => boolean, ms = 5000) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  const events: { id: string | null; event: string; data: unknown }[] = [];
  let buf = "";
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline && !until(events)) {
      const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(() => ok(null), deadline - Date.now()))]);
      if (!r || r.done) break;
      buf += r.value;
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const get = (f: string) => block.split("\n").find((l) => l.startsWith(`${f}:`))?.slice(f.length + 1).trim() ?? null;
        const data = get("data");
        events.push({ id: get("id"), event: get("event") ?? "", data: data ? JSON.parse(data) : null });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return events;
}

describe.skipIf(!DB)("agent inbox (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let widgetId: string;
  let token: string;
  let conv: string;
  let tenantId: string;
  let assistantId: string;
  const model = new RecordingModel();

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }));
  const waitRun = async (runId: string) => {
    for (let i = 0; i < 100; i++) {
      const r = await json(req("GET", `/v1/runs/${runId}`, { token }));
      if (r.status !== "queued" && r.status !== "running") return r;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error("run did not finish");
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    tenantId = await createTenant(sql, "Inbox");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "helpdesk-bridge", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Help", handoff: { enabled: true, message: "A person will join.", url: null, label: null }, followUps: false, queryRewrite: false });
    assistantId = a.id;
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Shop", allowedOrigins: [ORIGIN] });
    widgetId = w.widget.id;
    // These tests follow the messages people write; the greeting sent on taking over (1.0.51) has its own tests (inbox-sites).
    await admin("PUT", "/saved-replies/greeting", { enabled: false });
    token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: "inbox-test-abcdefghijklmnop" } }), 201)).token;
    conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("queues handed-off conversations and lets a person take over", async () => {
    const first = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Where is my parcel?" } }), 202);
    await waitRun(first.run.id);
    expect((await admin("GET", "/conversations?handoff=waiting")).items).toEqual([]);
    await json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: { reason: "late parcel" } }), 200);
    const waiting = (await admin("GET", "/conversations?handoff=waiting")).items;
    expect(waiting.map((x: { id: string }) => x.id)).toEqual([conv]);
    expect(waiting[0]).toMatchObject({ mode: "assistant", assignee: null, handoffReason: "late parcel" });

    // Visitor is not in human mode yet: /messages is refused.
    await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "hello?" } }), 409);

    // The widget listens for conversation events while it waits.
    const stream = await req("GET", `/v1/conversations/${conv}/events`, { token });
    expect(stream.headers.get("content-type")).toMatch(/text\/event-stream/);
    const assigned = await admin("POST", `/conversations/${conv}/assign`, { displayName: "Maria" });
    expect(assigned).toMatchObject({ mode: "human", assignee: { id: null, name: "Maria" } });
    const reply = await json(req("POST", `/v1/admin/conversations/${conv}/reply`, { token: adminKey, body: { content: "Hi, I'm Maria. Let me check." } }), 201);
    expect(reply).toMatchObject({ role: "assistant", author: { type: "human", name: "Maria" }, content: "Hi, I'm Maria. Let me check." });

    const events = await readEvents(stream, (e) => e.filter((x) => x.event).length >= 2);
    const typed = events.filter((x) => x.event);
    expect(typed.map((e) => e.event)).toEqual(["conversation.updated", "message.created"]);
    expect((typed[0]!.data as { data: { conversation: unknown } }).data.conversation).toMatchObject({ id: conv, mode: "human", agentName: "Maria" });
    expect((typed[1]!.data as { data: { message: unknown } }).data.message).toMatchObject({ id: reply.id, author: { name: "Maria" } });

    // Resume from the position of an event: only later events.
    const later = req("GET", `/v1/conversations/${conv}/events`, { token, headers: { "last-event-id": typed[0]!.id! } });
    const resumed = await readEvents(await later, (e) => e.some((x) => x.event === "message.created"));
    expect(resumed.filter((x) => x.event).map((e) => e.event)).toEqual(["message.created"]);

    expect((await admin("GET", "/conversations?handoff=active")).items.map((x: { id: string }) => x.id)).toEqual([conv]);
    expect(await admin("GET", `/conversations/${conv}`)).toMatchObject({ id: conv, mode: "human", assignee: { name: "Maria" }, messageCount: 3 });
    expect((await json(req("GET", `/v1/conversations/${conv}`, { token }))).mode).toBe("human");
  });

  it("routes visitor messages to the person, not the AI", async () => {
    const before = model.requests.length;
    const refused = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Any news?" } }), 409);
    expect(refused.error.details).toEqual({ reason: "human_mode", mode: "human" });
    await admin("POST", "/webhooks", { url: "https://helpdesk.example/hook", events: ["message.received"] });
    const sent = await json(req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "Any news?" } }), 201);
    expect(sent).toMatchObject({ role: "user", content: "Any news?" });
    expect(model.requests.length).toBe(before);
    let job: { payload: { event: string; body: string } } | undefined;
    for (let i = 0; i < 50 && !job; i++) {
      [job] = await sql<{ payload: { event: string; body: string } }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook' AND payload->>'event' = 'message.received'`;
      if (!job) await new Promise((ok) => setTimeout(ok, 20));
    }
    const hook = JSON.parse(job!.payload.body);
    expect(hook.data).toMatchObject({ conversationId: conv, message: { content: "Any news?" }, assignee: { name: "Maria" } });

    // Someone else (another key) cannot silently take over.
    const other = generateAdminKey();
    await insertAdminKey(sql, tenantId, "other-desk", other.hash, other.prefix);
    await json(req("POST", `/v1/admin/conversations/${conv}/assign`, { token: other.key, body: { displayName: "Bob" } }), 409);
    const msgs = await json(req("GET", `/v1/admin/conversations/${conv}/messages`, { token: adminKey }));
    expect(msgs.items.map((m: { content: string }) => m.content)).toEqual(["Where is my parcel?", "AI: Where is my parcel?", "Hi, I'm Maria. Let me check.", "Any news?"]);
  });

  it("hands back to the assistant, which sees what the person said", async () => {
    const released = await admin("POST", `/conversations/${conv}/release`, {});
    expect(released).toMatchObject({ mode: "assistant", assignee: null });
    expect(released.handoffResolvedAt).not.toBeNull();
    expect((await admin("GET", "/conversations?handoff=resolved")).items).toHaveLength(1);
    expect((await admin("GET", "/conversations?handoff=waiting")).items).toHaveLength(0);
    const run = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Thanks, one more question" } }), 202);
    await waitRun(run.run.id);
    const history = JSON.stringify(model.requests.at(-1)!.messages);
    expect(history).toContain("[Maria, a person on the support team, wrote:] Hi, I'm Maria. Let me check.");
    // A new handoff puts it back in the queue.
    await json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: {} }), 200);
    expect((await admin("GET", "/conversations?handoff=waiting")).items).toHaveLength(1);
  });

  it("drafts a reply for the person to edit, without sending it or taking over", async () => {
    const count = async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM messages WHERE conversation_id = ${conv}`)[0]!.n;
    const before = await count();
    const d = await json(req("POST", `/v1/admin/conversations/${conv}/draft`, { token: adminKey }), 200);
    expect(d.draft).toMatch(/^AI: /);
    expect(d.sources).toEqual([]);
    const r = model.requests.at(-1)!;
    expect(r.system).toContain("draft a reply that a person on a support team will review");
    expect(r.question).toContain("Team (Maria): Hi, I'm Maria. Let me check.");
    expect(r.question).toContain("Visitor: Thanks, one more question");
    expect(await count()).toBe(before);
    expect((await admin("GET", `/conversations/${conv}`)).mode).toBe("assistant");
    await json(req("POST", "/v1/admin/conversations/conv_missing/draft", { token: adminKey }), 404);
  });

  /** A new conversation in which the visitor asked `question`. */
  const fresh = async (question: string) => {
    const id = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    await insertMessage(sql, { tenantId, conversationId: id, role: "user", content: question, status: "complete" });
    return id;
  };
  const handoff = (extra: object = {}) => ({ handoff: { enabled: true, message: "A person will join.", url: null, label: null, ...extra } });

  it("drafts in the visitor's newest language, although they wrote more in another", async () => {
    const c = await fresh("Buongiorno, vorrei sapere quando arriva il pacco che ho ordinato la settimana scorsa.");
    await insertMessage(sql, { tenantId, conversationId: c, role: "assistant", content: "Ecco cosa so.", status: "complete" });
    await insertMessage(sql, { tenantId, conversationId: c, role: "user", content: "我看不懂意大利语，可以用中文回答吗？", status: "complete" });
    await json(req("POST", `/v1/admin/conversations/${c}/draft`, { token: adminKey }), 200);
    expect(model.requests.at(-1)!.system).toContain(messages("zh").draftPlaceholder);
  });

  describe("an answer cut short after it did something (1.0.59)", () => {
    const BOOKED = "Already done: Book an appointment. To have it done again, ask in other words.";
    const NOTE = "[This answer was cut short before it was finished. Already done: lookup, book.]";
    /** A question whose answer booked and was cut, then one cut with nothing done. */
    const booked = async (outcome = "done") => {
      const c = await fresh("Book me an appointment for the identity card, please.");
      const cut = async (content: string, calls: object[]) => {
        const m = await insertMessage(sql, { tenantId, conversationId: c, role: "assistant", content, status: "failed" });
        await sql`UPDATE messages SET tool_calls = ${sql.json(calls as never)} WHERE id = ${m.id}`;
        return m.id;
      };
      const id = await cut(`I have found a free\n\n${BOOKED}`, [{ name: "lookup", isError: false, outcome: "done" }, { name: "book", isError: outcome !== "done", outcome, title: "Book an appointment", args: "0".repeat(64) }]);
      await cut("The office is", [{ name: "lookup", isError: false, outcome: "done" }, { name: "cancel", isError: true, outcome: "not_done", title: "Cancel an appointment" }]);
      return { c, id };
    };

    it("is in the draft of a reply as what it did, not as an answer", async () => {
      const { c } = await booked();
      await json(req("POST", `/v1/admin/conversations/${c}/draft`, { token: adminKey }), 200);
      const { question } = model.requests.at(-1)!;
      expect(question).toContain(`Assistant (AI): ${NOTE}`);
      expect(question).not.toContain("I have found a free");
      expect(question).not.toContain("The office is");
      expect(question.split("Assistant (AI):")).toHaveLength(2);
    });

    it("also when it is not known whether that was done (1.0.59)", async () => {
      const { c } = await booked("unknown");
      await json(req("POST", `/v1/admin/conversations/${c}/draft`, { token: adminKey }), 200);
      expect(model.requests.at(-1)!.question).toContain("Assistant (AI): [This answer was cut short before it was finished. Already done: lookup. Outcome unknown, so not to be repeated by itself: book.]");
    });

    it("is in the webhook of a request for a person as the line the visitor got, and the summary's model is told that it was cut", async () => {
      await json(req("POST", "/v1/admin/webhooks", { token: adminKey, body: { url: "https://hooks.example.com/handoff", events: ["handoff.requested"] } }), 201);
      const { c, id } = await booked();
      const asked = model.requests.length;
      await json(req("POST", `/v1/conversations/${c}/handoff`, { token, body: {} }), 200);
      const [job] = await sql<{ payload: { body: string } }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook' AND payload->>'event' = 'handoff.requested' AND payload->>'body' LIKE ${`%${c}%`}`;
      const { data } = JSON.parse(job!.payload.body) as { data: { transcript: Record<string, unknown>[] } };
      expect(data.transcript).toEqual([
        { id: expect.any(String), role: "user", content: "Book me an appointment for the identity card, please.", sources: [], createdAt: expect.any(String) },
        { id, role: "assistant", content: BOOKED, sources: [], createdAt: expect.any(String) },
      ]);
      const summary = model.requests.slice(asked).find((r) => /Summarize a support conversation/.test(r.system))!;
      expect(summary.question).toContain(`Assistant: ${NOTE}`);
      expect(summary.question).not.toContain("I have found a free");
      expect(summary.question.split("Assistant:")).toHaveLength(2);
    });
  });

  it("lists the parts of a draft still to fill in, and after the team's reply drafts only a follow-up", async () => {
    // The test model writes back its prompt, so the draft holds what the visitor wrote.
    const c = await fresh("Il pacco arriva [da verificare: data]? Scrivete a [email] o a [email]. Vedi [la pagina](https://example.com/p) e la nota [1].");
    const d = await json(req("POST", `/v1/admin/conversations/${c}/draft`, { token: adminKey }), 200);
    expect(d.toFill).toEqual(["[da verificare: data]", "[email]"]);
    // The assistant answered last: still a normal draft.
    await insertMessage(sql, { tenantId, conversationId: c, role: "assistant", content: "Ecco cosa so.", status: "complete" });
    await json(req("POST", `/v1/admin/conversations/${c}/draft`, { token: adminKey }), 200);
    expect(model.requests.at(-1)!.system).not.toContain("The team wrote last");

    // The team wrote last: refused without asking the model, unless a follow-up is asked for.
    await json(req("POST", `/v1/admin/conversations/${c}/reply`, { token: adminKey, body: { content: "Un attimo, verifico." } }), 201);
    const asked = model.requests.length;
    const refused = await json(req("POST", `/v1/admin/conversations/${c}/draft`, { token: adminKey }), 409);
    expect(refused.error.details).toEqual({ reason: "no_new_visitor_message" });
    expect(model.requests.length).toBe(asked);
    const follow = await json(req("POST", `/v1/admin/conversations/${c}/draft?followUp=true`, { token: adminKey }), 200);
    expect(follow.draft).toContain("Un attimo, verifico.");
    expect(model.requests.at(-1)!.system).toContain("The team wrote last");
    await json(req("POST", `/v1/admin/conversations/${c}/draft?followUp=maybe`, { token: adminKey }), 400);

    // The visitor wrote again: a normal draft.
    await insertMessage(sql, { tenantId, conversationId: c, role: "user", content: "Grazie, aspetto.", status: "complete" });
    await json(req("POST", `/v1/admin/conversations/${c}/draft`, { token: adminKey }), 200);
    expect(model.requests.at(-1)!.system).not.toContain("The team wrote last");
  });

  it("never shows visitors an API key's label: default team name in the visitor's language, or the assistant's", async () => {
    const en = await fresh("Where is my parcel? It has not arrived yet.");
    const taken = await admin("POST", `/conversations/${en}/assign`, {});
    expect(taken.assignee).toEqual({ id: null, name: "Operator" });
    expect((await json(req("GET", `/v1/conversations/${en}`, { token }))).agentName).toBe("Operator");

    const italian = await fresh("Dove si trova il mio pacco? Non è ancora arrivato.");
    const reply = await json(req("POST", `/v1/admin/conversations/${italian}/reply`, { token: adminKey, body: { content: "Buongiorno, controllo subito." } }), 201);
    expect(reply.author).toEqual({ type: "human", name: "Operatore" });
    expect((await admin("GET", `/conversations/${italian}`)).assignee.name).toBe("Operatore");

    // Messages that show no language: the widget's default locale.
    await admin("PATCH", `/widgets/${widgetId}`, { defaultLocale: "de-CH" });
    const german = await fresh("ok?");
    expect((await admin("POST", `/conversations/${german}/assign`, {})).assignee.name).toBe("Ansprechperson");
    await admin("PATCH", `/widgets/${widgetId}`, { defaultLocale: null });

    // The assistant's team name; an update without it keeps it.
    await admin("PATCH", `/assistants/${assistantId}`, handoff({ agentName: "  Ufficio Relazioni\ncon il Pubblico " }));
    await admin("PATCH", `/assistants/${assistantId}`, handoff());
    expect((await admin("GET", `/assistants/${assistantId}`)).handoff.agentName).toBe("Ufficio Relazioni con il Pubblico");
    const team = await fresh("Dove si trova il mio pacco?");
    expect((await admin("POST", `/conversations/${team}/assign`, {})).assignee.name).toBe("Ufficio Relazioni con il Pubblico");

    // A name sent with the request wins.
    const named = await fresh("Where is my parcel?");
    expect((await admin("POST", `/conversations/${named}/assign`, { displayName: "Giulia" })).assignee.name).toBe("Giulia");

    // A key label stored by an older release is replaced on the next reply.
    const old = await fresh("Where is my parcel?");
    await sql`UPDATE conversations SET mode = 'human', assignee_name = 'helpdesk-bridge', handoff_at = now() WHERE id = ${old}`;
    const fixed = await json(req("POST", `/v1/admin/conversations/${old}/reply`, { token: adminKey, body: { content: "Hello again." } }), 201);
    expect(fixed.author.name).toBe("Ufficio Relazioni con il Pubblico");
    expect((await admin("GET", `/conversations/${old}`)).assignee.name).toBe("Ufficio Relazioni con il Pubblico");

    const stored = await sql<{ name: string | null }[]>`SELECT assignee_name AS name FROM conversations UNION ALL SELECT author_name FROM messages`;
    expect(stored.map((r) => r.name)).not.toContain("helpdesk-bridge");
    await admin("PATCH", `/assistants/${assistantId}`, handoff({ agentName: null }));
  });

  it("shows a console user's name for visitors (1.0.51: their first name unless they chose one), never their e-mail address", async () => {
    const signIn = async (email: string, name: string | null) => {
      const user = await createUser(sql, tenantId, { email, name, role: "agent" });
      const session = await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null });
      return { id: user!.id, token: session!.token };
    };
    const giulia = await signIn("giulia.bianchi@shop.example", "Giulia Bianchi");
    const a = await fresh("Where is my parcel?");
    expect((await json(req("POST", `/v1/admin/conversations/${a}/assign`, { token: giulia.token, body: {} }), 200)).assignee).toEqual({ id: giulia.id, name: "Giulia" });
    // An account without a name: the team name (here the default), not part of the e-mail address.
    const luca = await signIn("luca@shop.example", null);
    const b = await fresh("Where is my parcel?");
    const reply = await json(req("POST", `/v1/admin/conversations/${b}/reply`, { token: luca.token, body: { content: "On its way." } }), 201);
    expect(reply.author.name).toBe("Operator");
    await admin("PATCH", `/assistants/${assistantId}`, handoff({ agentName: "Customer service" }));
    const d = await fresh("Where is my parcel?");
    expect((await json(req("POST", `/v1/admin/conversations/${d}/assign`, { token: luca.token, body: {} }), 200)).assignee).toEqual({ id: luca.id, name: "Customer service" });
    await admin("PATCH", `/assistants/${assistantId}`, handoff({ agentName: null }));
    // A name sent with the request wins over the account's.
    const c = await fresh("Where is my parcel?");
    expect((await json(req("POST", `/v1/admin/conversations/${c}/assign`, { token: giulia.token, body: { displayName: "Giulia B." } }), 200)).assignee.name).toBe("Giulia B.");
    // Another person, in plain words.
    const busy = await json(req("POST", `/v1/admin/conversations/${c}/assign`, { token: luca.token, body: {} }), 409);
    expect(busy.error.message).toBe("Giulia B. is already handling this conversation");
  });

  it("drafts an answer to the visitor's question right after a take-over: the greeting it sends answers nothing", async () => {
    const signIn = async (email: string, name: string) => {
      const user = await createUser(sql, tenantId, { email, name, role: "agent" });
      return (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    };
    const elena = await signIn("elena@shop.example", "Elena");
    const marco = await signIn("marco@shop.example", "Marco");
    const c = await fresh("Where is my parcel?");
    const at = `/v1/admin/conversations/${c}`;
    const last = async () => (await sql<{ author_name: string | null; content: string }[]>`SELECT author_name, content FROM messages WHERE conversation_id = ${c} ORDER BY created_at DESC, id DESC LIMIT 1`)[0]!;
    const draft = (query = "", status = 200) => json(req("POST", `${at}/draft${query}`, { token: elena }), status);
    const asked = () => model.requests.findLast((r) => r.system.includes("You draft a reply"))!;

    await admin("PUT", "/saved-replies/greeting", { enabled: true });
    onTestFinished(async () => void (await admin("PUT", "/saved-replies/greeting", { enabled: false })));
    await json(req("POST", `/v1/conversations/${c}/handoff`, { token, body: {} }), 200);
    await json(req("POST", `${at}/assign`, { token: elena, body: {} }), 200);
    const hello = await last();
    expect(hello.author_name, "the take-over said hello").toBe("Elena");
    await draft();
    expect(asked().system).not.toContain("The team wrote last");
    expect(asked().question).toContain(`Team (Elena): ${hello.content}`);
    // Insisting changes nothing: the model answers the question, it does not go on from the greeting.
    await draft("?followUp=true");
    expect(asked().system).not.toContain("The team wrote last");

    // A message the person wrote is an answer.
    await json(req("POST", `${at}/reply`, { token: elena, body: { content: "One moment, I am checking." } }), 201);
    expect((await draft("", 409)).error.details).toEqual({ reason: "no_new_visitor_message" });
    // Also when a colleague takes over after it and says hello.
    await json(req("POST", `${at}/assign`, { token: marco, body: { force: true } }), 200);
    expect((await last()).author_name).toBe("Marco");
    expect((await draft("", 409)).error.details).toEqual({ reason: "no_new_visitor_message" });
    await draft("?followUp=true");
    expect(asked().system).toContain("The team wrote last");
  });

  it("tells the model that sums up a request which messages a person of the team wrote", async () => {
    const c = await fresh("Where is parcel 4711?");
    await insertMessage(sql, { tenantId, conversationId: c, role: "assistant", content: "It left on Monday.", status: "complete" });
    await json(req("POST", `/v1/admin/conversations/${c}/reply`, { token: adminKey, body: { content: "I will ask the carrier." } }), 201);
    await admin("POST", `/conversations/${c}/release`, {});
    await json(req("POST", `/v1/conversations/${c}/handoff`, { token, body: {} }), 200);
    const summary = await vi.waitFor(() => {
      const r = model.requests.findLast((x) => x.system.includes("Summarize a support conversation") && x.question.includes("4711"));
      expect(r, "a summary was asked for").toBeDefined();
      return r!;
    }, 10_000);
    expect(summary.question).toContain("Visitor: Where is parcel 4711?\nAssistant: It left on Monday.\nTeam: I will ask the carrier.");
    await admin("POST", `/conversations/${c}/release`, {});
  });

  it("tells API keys apart by key, not by the name visitors see", async () => {
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "second-bridge", k.hash, k.prefix);
    const second = k.key;
    const assign = (key: string, id: string, body: object, status: number) => json(req("POST", `/v1/admin/conversations/${id}/assign`, { token: key, body }), status);

    // Two bridges without a display name: visitors would see the same name, yet they are two people.
    const a = await fresh("Where is my parcel?");
    expect((await assign(adminKey, a, {}, 200)).assignee).toEqual({ id: null, name: "Operator" });
    await assign(adminKey, a, {}, 200); // the same key again: still its own
    expect((await assign(second, a, {}, 409)).error.message).toBe("Operator is already handling this conversation");
    await assign(second, a, { force: true }, 200);
    await assign(adminKey, a, {}, 409);
    // "Mine" for a key: what it took over.
    const mine = await json(req("GET", "/v1/admin/conversations?handoff=active&assignee=me", { token: second }));
    expect(mine.items.map((x: { id: string }) => x.id)).toEqual([a]);

    // One key is one handler: another name only changes what visitors see.
    const b = await fresh("Where is my parcel?");
    await assign(adminKey, b, { displayName: "Maria" }, 200);
    expect((await assign(adminKey, b, {}, 200)).assignee.name).toBe("Maria");
    expect((await assign(adminKey, b, { displayName: "Bob" }, 200)).assignee.name).toBe("Bob");
    await assign(second, b, { displayName: "Bob" }, 409);

    // Taken over by a key in 1.0.41 (its label stored as the name, no key id): that key may take it again.
    const old = await fresh("Where is my parcel?");
    await sql`UPDATE conversations SET mode = 'human', assignee_name = 'second-bridge', handoff_at = now() WHERE id = ${old}`;
    await assign(adminKey, old, {}, 409);
    expect((await assign(second, old, {}, 200)).assignee).toEqual({ id: null, name: "Operator" });
    await assign(adminKey, old, {}, 409);
    for (const id of [a, b, old]) await admin("POST", `/conversations/${id}/release`, {});
  });

  it("tells the visitor when a request ends before anyone wrote, resolved or handed back", async () => {
    const pub = async (id: string) => json(req("GET", `/v1/conversations/${id}`, { token }), 200);
    const updated = async (id: string, act: () => Promise<unknown>, ms = 3000) => {
      const stream = await req("GET", `/v1/conversations/${id}/events`, { token });
      await act();
      const events = await readEvents(stream, (e) => e.some((x) => x.event === "conversation.updated"), ms);
      return (events.find((x) => x.event === "conversation.updated")?.data as { data: { conversation: Record<string, unknown> } } | undefined)?.data.conversation ?? null;
    };
    const c = await fresh("Where is my parcel?");
    await json(req("POST", `/v1/conversations/${c}/handoff`, { token, body: {} }), 200);
    expect(await pub(c)).toMatchObject({ mode: "assistant", handoffEnded: null });

    // Resolved while nobody had joined: the widget is told all the same.
    expect(await updated(c, () => admin("POST", `/conversations/${c}/release`, { resolve: true }))).toMatchObject({ mode: "assistant", handoffEnded: "resolved" });
    expect(await pub(c)).toMatchObject({ handoffEnded: "resolved" });

    // A new request: waiting again.
    await json(req("POST", `/v1/conversations/${c}/handoff`, { token, body: {} }), 200);
    expect(await pub(c)).toMatchObject({ handoffEnded: null });

    // Taken over and handed back without a reply: the assistant answers, the request waits in the queue.
    await admin("POST", `/conversations/${c}/assign`, {});
    expect(await updated(c, () => admin("POST", `/conversations/${c}/release`, { resolve: false }))).toMatchObject({ mode: "assistant", handoffEnded: "released" });
    expect((await admin("GET", "/conversations?handoff=waiting")).items.map((x: { id: string }) => x.id)).toContain(c);
    expect(await pub(c)).toMatchObject({ handoffEnded: "released" });

    // Handed back (over the API) while nobody had joined: told too.
    const d = await fresh("Where is my parcel?");
    await json(req("POST", `/v1/conversations/${d}/handoff`, { token, body: {} }), 200);
    expect(await updated(d, () => admin("POST", `/conversations/${d}/release`, { resolve: false }))).toMatchObject({ handoffEnded: "released" });
    // Nothing changed for the visitor: no event.
    expect(await updated(d, () => admin("POST", `/conversations/${d}/release`, { resolve: false }), 1000)).toBeNull();
    await admin("POST", `/conversations/${d}/release`, {});
  });

  it("lets the inbox follow a conversation (1.0.55): a change and a visitor's message at once, again from the last one read, only in its organization", async () => {
    const t = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: "inbox-follow-abcdefghijklmnop" } }), 201)).token;
    const c = (await json(req("POST", "/v1/conversations", { token: t, body: {} }), 201)).id;
    const follow = (key: string, headers: Record<string, string> = {}) => req("GET", `/v1/admin/conversations/${c}/events`, { token: key, headers });
    const stream = await follow(adminKey);
    expect(stream.status).toBe(200);
    expect(stream.headers.get("content-type")).toMatch(/text\/event-stream/);
    await admin("POST", `/conversations/${c}/assign`, { displayName: "Maria" });
    const sent = await json(req("POST", `/v1/conversations/${c}/messages`, { token: t, body: { content: "Il pacco è arrivato?" } }), 201);
    const events = await readEvents(stream, (e) => e.filter((x) => x.event).length >= 2);
    // First the line that says where it starts, then the events in order.
    expect(events[0]).toMatchObject({ event: "", data: null });
    const typed = events.filter((x) => x.event);
    expect(typed.map((e) => e.event)).toEqual(["conversation.updated", "message.created"]);
    expect((typed[0]!.data as { data: { conversation: unknown } }).data.conversation).toMatchObject({ id: c, mode: "human", agentName: "Maria" });
    expect((typed[1]!.data as { data: { message: unknown } }).data.message).toMatchObject({ id: sent.id, role: "user", content: "Il pacco è arrivato?" });
    // Each event its own id; the frames' ids are positions, no numbers (streamIds.test.ts).
    const own = (e: { data: unknown }) => (e.data as { id: string }).id;
    expect(own(typed[1]!)).not.toBe(own(typed[0]!));

    // Opened again from the first: only what came after it.
    const resumed = await readEvents(await follow(adminKey, { "last-event-id": typed[0]!.id! }), (e) => e.some((x) => x.event === "message.created"));
    expect(resumed.filter((x) => x.event).map(own)).toEqual([own(typed[1]!)]);

    // Another organization's key: no such conversation.
    const other = await createTenant(sql, "Inbox elsewhere");
    const k = generateAdminKey();
    await insertAdminKey(sql, other, "elsewhere", k.hash, k.prefix);
    const refused = await follow(k.key);
    expect(refused.status).toBe(404);
    await refused.body?.cancel();
    await admin("POST", `/conversations/${c}/release`, {});
  });
});

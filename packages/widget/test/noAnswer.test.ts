// @vitest-environment happy-dom
// A server that does not answer (1.0.58): every request of the widget ends by itself, Stop works at once whatever is on its
// way, and a question is stored once and answered once. The real client and chat, against a small server in memory whose
// answers can be held back.
import type { Conversation, Message, RunEvent } from "@m-ai-a/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatController, SLOW_MS, type ChatDeps, type ChatView } from "../src/chat/controller.js";
import { ARRIVED_MS } from "../src/chat/human.js";
import { AGAIN_MS, ANSWER_MS, Client, SHOWN_SILENCE_MS } from "../src/client.js";
import { STRINGS } from "../src/i18n/index.js";

const T = STRINGS.en;
const BASE = "https://a.example";
const NOW = "2026-12-23T10:00:00.000Z";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refusal = (status: number, code: string, details?: unknown) => json({ error: { code, message: code, details } }, status);

interface Seen {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  token: string | null;
}
/** What becomes of a request: "lost" on its way; "mute": the server handles it and its answer never comes; a promise: answered once it settles. */
type Fate = "lost" | "mute" | Promise<unknown> | undefined;

/** The server's rules that matter here: a run per key, one at a time per conversation, a question stored with its run. */
class Server {
  seen: Seen[] = [];
  fate: (r: Seen) => Fate = () => undefined;
  /** Answers stay open until `finish`. */
  hold = false;
  questions: { conv: string; key: string; run: string; content: string; status: string }[] = [];
  said: { conv: string; id: string; content: string }[] = [];
  private streams = new Map<string, (e: RunEvent | null) => void>();
  private n = 0;

  fetch = (url: string, init: RequestInit = {}): Promise<Response> => {
    const signal = init.signal;
    const r: Seen = {
      method: init.method ?? "GET",
      path: new URL(url).pathname,
      body: typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      token: new Headers(init.headers).get("authorization"),
    };
    this.seen.push(r);
    const fate = this.fate(r);
    return new Promise((resolve, reject) => {
      const stop = () => reject(new DOMException("aborted", "AbortError"));
      if (signal?.aborted) return stop();
      signal?.addEventListener("abort", stop, { once: true });
      if (fate === "lost") return;
      const res = this.answer(r, signal);
      if (fate === "mute") return;
      if (fate) void fate.then(() => resolve(res));
      else resolve(res);
    });
  };
  asked = (part: string, method = "POST") => this.seen.filter((r) => r.method === method && r.path.endsWith(part));
  active = (conv: string) => this.questions.find((q) => q.conv === conv && q.status === "running");
  event(run: string, type: RunEvent["type"], data: unknown = {}, seq = ++this.n) {
    this.streams.get(run)?.({ seq, runId: run, ts: NOW, type, data } as RunEvent);
  }
  finish(run: string) {
    const q = this.questions.find((x) => x.run === run)!;
    if (q.status !== "running") return;
    q.status = "completed";
    this.event(run, "message.completed", { message: { id: `a_${run}`, conversationId: q.conv, role: "assistant", content: `Answer to ${q.content}`, citations: [], status: "complete", feedback: null, createdAt: NOW } });
    this.event(run, "run.completed", { usage: null });
  }

  private answer(r: Seen, signal?: AbortSignal | null): Response {
    const [, , kind, id = "", what = ""] = r.path.split("/");
    if (kind === "sessions") return json({ token: `t_${String(r.body?.anonymousId)}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: String(r.body?.anonymousId), kind: "anonymous", name: null } });
    if (kind === "conversations" && !id) return json(this.conv(`conv_${++this.n}`));
    if (kind === "conversations" && !what) return json({ ...this.conv(id), activeRunId: this.active(id)?.run ?? null });
    if (what === "runs") {
      const key = String(r.body!.idempotencyKey);
      let q = this.questions.find((x) => x.conv === id && x.key === key);
      if (!q) {
        if (this.active(id)) return refusal(409, "conflict", { reason: "run_active" });
        this.questions.push((q = { conv: id, key, run: `run_${++this.n}`, content: String(r.body!.content), status: "running" }));
      }
      return json({ run: { id: q.run, conversationId: id, status: q.status, createdAt: NOW }, userMessage: this.message(`u_${q.run}`, id, q.content) }, 202);
    }
    if (what === "messages" && r.method === "POST") {
      const m = this.message(`p_${++this.n}`, id, String(r.body!.content));
      this.said.push({ conv: id, id: m.id, content: m.content });
      return json(m, 201);
    }
    if (what === "messages") return json({ items: this.said.filter((m) => m.conv === id).map((m) => this.message(m.id, id, m.content)), nextCursor: null });
    if (kind === "runs" && what === "cancel") {
      const q = this.questions.find((x) => x.run === id)!;
      if (q.status === "running") q.status = "cancelled";
      this.event(id, "run.cancelled");
      return json({}, 202);
    }
    if (what === "events") return this.stream(kind === "runs" ? id : null, signal);
    return json({ items: [], nextCursor: null });
  }
  private conv = (id: string): Conversation => ({ id, title: null, createdAt: NOW, updatedAt: NOW });
  private message = (id: string, conversationId: string, content: string): Message => ({ id, conversationId, role: "user", content, citations: [], status: "complete", feedback: null, createdAt: NOW });
  /** The events of a run (a conversation's: nothing but its opening). */
  private stream(run: string | null, signal?: AbortSignal | null): Response {
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        const write = (s: string) => c.enqueue(new TextEncoder().encode(s));
        signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")), { once: true });
        write(": ready\n\n");
        if (!run) return;
        this.streams.set(run, (e) => e && write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`));
        if (!this.hold) setTimeout(() => this.finish(run));
      },
    });
    return new Response(body, { status: 200 });
  }
}

let server: Server;
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const deferred = () => {
  let done!: () => void;
  const promise = new Promise<void>((r) => (done = r));
  return { promise, done };
};
const newClient = () => new Client(BASE, "wgt_1", "en");

function page() {
  const client = newClient();
  const calls: [string, unknown[]][] = [];
  const answers: Record<string, unknown> = { inChat: true, ackNeeded: false, ackGiven: false, ackVersion: null, pausedOnScreen: false };
  const view = new Proxy({}, { get: (_, k: string) => (...a: unknown[]) => (calls.push([k, a]), k in answers ? answers[k] : undefined) }) as ChatView;
  const ctx = { emit: () => {}, options: {}, tools: new Map() } as unknown as ChatDeps["ctx"];
  const chat = new ChatController({ client, ctx, env: { t: T }, ready: async () => {}, view }, {});
  return { client, chat, calls, told: (k: string) => calls.filter(([x]) => x === k).map(([, a]) => a[0]), last: () => chat.messages[chat.messages.length - 1]! };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW) });
  localStorage.clear();
  sessionStorage.clear();
  Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
  server = new Server();
  vi.stubGlobal("fetch", server.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a request without an answer", () => {
  /** How a call ended, and after how long. */
  async function ends(call: Promise<unknown>) {
    const from = Date.now();
    let end: { ms: number; err: unknown } | null = null;
    call.then(
      () => (end = { ms: Date.now() - from, err: null }),
      (err: unknown) => (end = { ms: Date.now() - from, err }),
    );
    for (let i = 0; i < 200 && !end; i++) await after(1000);
    return end as { ms: number; err: unknown } | null;
  }

  const CALLS: Record<string, (c: Client) => Promise<unknown>> = {
    config: (c) => c.config(),
    createConversation: (c) => c.createConversation(),
    listConversations: (c) => c.listConversations(),
    getConversation: (c) => c.getConversation("conv_1"),
    deleteConversation: (c) => c.deleteConversation("conv_1"),
    listMessages: (c) => c.listMessages("conv_1"),
    createRun: (c) => c.createRun("conv_1", "Q", undefined, "key_1"),
    cancelRun: (c) => c.cancelRun("run_1"),
    toolResult: (c) => c.toolResult("run_1", { callId: "c" }),
    sendMessage: (c) => c.sendMessage("conv_1", "Hello"),
    handoff: (c) => c.handoff("conv_1"),
    handoffContact: (c) => c.handoffContact("conv_1", { email: "a@example.com" }),
    cancelHandoff: (c) => c.cancelHandoff("conv_1"),
    privacyAck: (c) => c.privacyAck("conv_1", "v1"),
    search: (c) => c.search("hours"),
    helpCollections: (c) => c.helpCollections(),
    helpArticles: (c) => c.helpArticles({ q: "hours" }),
    helpArticle: (c) => c.helpArticle("doc_1"),
    feedback: (c) => c.feedback("msg_1", "up"),
    attachmentBlob: (c) => c.attachmentBlob("conv_1", "att_1"),
    deleteAttachment: (c) => c.deleteAttachment("conv_1", "att_1"),
    listMemories: (c) => c.listMemories(),
    deleteAllMemories: (c) => c.deleteAllMemories(),
  };
  for (const [name, call] of Object.entries(CALLS))
    it(`${name} ends by itself at the limit`, async () => {
      const c = newClient();
      if (name !== "config") await c.canStart();
      server.fate = () => "lost";
      const end = await ends(call(c));
      expect(end?.err).toMatchObject({ status: 0, code: "timeout" });
      expect(Math.round(end!.ms / 1000)).toBe(ANSWER_MS / 1000);
    });

  it("the session a request starts first ends too", async () => {
    server.fate = () => "lost";
    expect((await ends(newClient().createConversation()))?.err).toMatchObject({ code: "timeout" });
  });

  it("what is safe to send twice goes once more, with the same key; the rest is sent once", async () => {
    const c = newClient();
    await c.canStart();
    server.fate = () => "lost";
    await ends(c.listConversations());
    await ends(c.createRun("conv_1", "Q", undefined, "key_1"));
    await ends(c.createConversation());
    await ends(c.sendMessage("conv_1", "Hello"));
    expect(server.asked("/conversations", "GET")).toHaveLength(2);
    expect(server.asked("/runs").map((r) => r.body!.idempotencyKey)).toEqual(["key_1", "key_1"]);
    expect(server.asked("/conversations")).toHaveLength(1);
    expect(server.asked("/messages")).toHaveLength(1);
  });

  it("a request lost on its way is answered by the second one, well before the limit", async () => {
    const c = newClient();
    await c.canStart();
    server.fate = () => (server.asked("/runs").length === 1 ? "lost" : undefined);
    const end = await ends(c.createRun("conv_1", "Q", undefined, "key_1"));
    expect(end?.err).toBeNull();
    expect(end!.ms).toBeLessThan(AGAIN_MS + 2000);
  });

  it("a slow server that answers after a minute is not cut", async () => {
    const c = newClient();
    await c.canStart();
    server.fate = () => after60();
    const after60 = () => new Promise((r) => setTimeout(r, 60_000));
    expect((await ends(c.createConversation()))?.err).toBeNull();
    expect((await ends(c.sendMessage("conv_1", "Hello")))?.err).toBeNull();
  });

  it("an answer whose text never arrives ends too", async () => {
    const c = newClient();
    await c.canStart();
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      const body = new ReadableStream({ start: (s) => init.signal!.addEventListener("abort", () => s.error(new DOMException("aborted", "AbortError"))) });
      return new Response(body, { status: 200 });
    });
    expect((await ends(c.createConversation()))?.err).toMatchObject({ code: "timeout" });
  });

  it("a stream that opens and then says nothing: the visitor is told, and it ends", async () => {
    const c = newClient();
    await c.canStart();
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      const body = new ReadableStream({ start: (s) => init.signal!.addEventListener("abort", () => s.error(new DOMException("aborted", "AbortError"))) });
      return new Response(body, { status: 200 });
    });
    const lost = vi.fn();
    const streaming = c.streamRun("run_1", () => {}, new AbortController().signal, lost);
    const failed = expect(streaming).rejects.toMatchObject({ status: 0, code: "timeout" });
    await after(2 * 60_000);
    expect(lost.mock.calls).toEqual([[true]]); // and not taken back each time it opens
    await after(5 * 60_000);
    await failed;
  });

  it("the stream of a conversation that falls silent is opened again", async () => {
    const c = newClient();
    await c.canStart();
    const abort = new AbortController();
    void c.followConversation("conv_1", () => {}, abort.signal);
    await after(1000);
    expect(server.asked("/events", "GET")).toHaveLength(1);
    await after(60_000);
    expect(server.asked("/events", "GET")).toHaveLength(2);
    abort.abort();
  });

  it("shown again after a silence, the page opens the stream at once; one that just spoke stays", async () => {
    for (const [silent, asked] of [[SHOWN_SILENCE_MS + 1000, 2], [SHOWN_SILENCE_MS - 5000, 1]] as const) {
      const c = newClient();
      await c.canStart();
      const abort = new AbortController();
      void c.followConversation("conv_1", () => {}, abort.signal);
      await after(silent);
      document.dispatchEvent(new Event("visibilitychange"));
      await after(2000);
      expect(server.asked("/events", "GET"), `${silent} ms`).toHaveLength(asked);
      abort.abort();
      server.seen = [];
    }
  });

  it("offline, the stream of a conversation is given up at once, and opened as soon as the browser is back", async () => {
    let online = true;
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
    const c = newClient();
    await c.canStart();
    const abort = new AbortController();
    void c.followConversation("conv_1", () => {}, abort.signal);
    await after(1000);
    online = false;
    server.fate = () => "lost";
    window.dispatchEvent(new Event("offline"));
    await after(20_000);
    expect(server.asked("/events", "GET")).toHaveLength(1); // nothing asked for while there is no network
    online = true;
    server.fate = () => undefined;
    window.dispatchEvent(new Event("online"));
    await after(1000);
    expect(server.asked("/events", "GET")).toHaveLength(2);
    abort.abort();
    vi.restoreAllMocks();
  });
});

describe("a question without an answer", () => {
  it("after a while the visitor reads that it takes longer than usual; at the limit a plain sentence, and Try again", async () => {
    const p = page();
    server.fate = (r) => (r.path.endsWith("/runs") ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(SLOW_MS - 100);
    expect(p.last().slow).toBeFalsy();
    await after(200);
    expect(p.last()).toMatchObject({ status: "streaming", slow: true });
    expect(p.told("announce")).toContain(T.takingLonger);
    await after(ANSWER_MS);
    expect(p.last()).toMatchObject({ status: "failed", error: T.errorNoAnswer, retryText: "Q1" });
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Q1", ""]);
    expect(p.chat.answering).toBe(false);
  });

  it("Try again, when the server had it all along: stored once, answered once", async () => {
    const p = page();
    server.fate = (r) => (r.path.endsWith("/runs") ? "mute" : undefined);
    void p.chat.send("Q1");
    await after(ANSWER_MS + 1000);
    expect(p.last().status).toBe("failed");
    server.fate = () => undefined;
    p.chat.retry(p.last());
    await after(1000);
    expect(p.chat.messages.map((m) => [m.content, m.status])).toEqual([["Q1", "complete"], ["Answer to Q1", "complete"]]);
    expect(server.questions).toHaveLength(1);
    // Answered: asked again by the visitor, it is a new question.
    void p.chat.send("Q1");
    await after(1000);
    expect(server.questions).toHaveLength(2);
  });

  it("Try again after an answer the server says failed is a new question", async () => {
    const p = page();
    server.hold = true;
    void p.chat.send("Q1");
    await after(100);
    server.questions[0]!.status = "failed";
    server.event(server.questions[0]!.run, "run.failed", { code: "internal_error", message: "It failed." });
    await after(100);
    server.hold = false;
    p.chat.retry(p.last());
    await after(1000);
    expect(server.questions.map((q) => q.status)).toEqual(["failed", "completed"]);
  });
});

describe("Stop while the question is on its way", () => {
  it("works at once and the next question is answered; the first is never sent again", async () => {
    const p = page();
    server.fate = (r) => (r.body?.content === "Q1" ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    expect(p.last()).toMatchObject({ status: "cancelled", phase: null });
    expect(p.chat.answering).toBe(false);
    void p.chat.send("Q2");
    await after(1000);
    expect(p.chat.messages.map((m) => [m.content, m.status])).toEqual([["Q1", "complete"], ["", "cancelled"], ["Q2", "complete"], ["Answer to Q2", "complete"]]);
    await after(5 * 60_000);
    expect(server.asked("/runs").filter((r) => r.body!.content === "Q1")).toHaveLength(1);
    expect(server.questions.map((q) => q.content)).toEqual(["Q2"]);
  });

  it("works at once also before the conversation is there", async () => {
    const p = page();
    server.fate = (r) => (r.path.endsWith("/conversations") ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    await after(0);
    expect(p.last().status).toBe("cancelled");
    expect(p.chat.running).toBeNull();
    await after(5 * 60_000);
    expect(server.asked("/runs")).toHaveLength(0);
  });

  it("the server's answer comes late: its run is stopped there, and nothing of it shows", async () => {
    const p = page();
    server.hold = true;
    const late = deferred();
    server.fate = (r) => (r.path.endsWith("/runs") ? late.promise : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    await after(40_000); // past the time a question goes again
    late.done();
    await after(1000);
    expect(server.asked("/runs")).toHaveLength(1);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled"]);
    expect(p.chat.messages.map((m) => [m.content, m.status])).toEqual([["Q1", "complete"], ["", "cancelled"]]);
  });

  it("the server has it and its answer is lost: stopped there when the next question finds the conversation taken", async () => {
    const p = page();
    server.hold = true;
    server.fate = (r) => (r.body?.content === "Q1" && server.asked("/runs").length === 1 ? "mute" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    void p.chat.send("Q2");
    await after(2000);
    expect(server.questions.map((q) => [q.content, q.status])).toEqual([["Q1", "cancelled"], ["Q2", "running"]]);
    server.finish(server.questions[1]!.run);
    await after(1000);
    expect(p.last()).toMatchObject({ content: "Answer to Q2", status: "complete" });
  });

  it("nobody asks anything after it: its run is stopped once its request has ended", async () => {
    const p = page();
    server.hold = true;
    server.fate = (r) => (r.path.endsWith("/runs") && server.asked("/runs").length === 1 ? "mute" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    await after(ANSWER_MS + 1000);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled"]);
  });

  it("New conversation meanwhile: the late answer lands nowhere and its run is stopped", async () => {
    const p = page();
    server.hold = true;
    const late = deferred();
    server.fate = (r) => (r.body?.content === "Q1" ? late.promise : undefined);
    void p.chat.send("Q1");
    await after(1000);
    p.chat.reset();
    void p.chat.send("Q2");
    await after(1000);
    late.done();
    await after(1000);
    expect(Object.fromEntries(server.questions.map((q) => [q.content, q.status]))).toEqual({ Q1: "cancelled", Q2: "running" });
    expect(new Set(server.questions.map((q) => q.conv)).size).toBe(2);
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Q2", ""]);
    expect(p.chat.conversationId).toBe(server.questions.find((q) => q.content === "Q2")!.conv);
  });

  it("while the answer is written, and the server is silent: at once, and no word is added after it", async () => {
    const p = page();
    server.hold = true;
    void p.chat.send("Q1");
    await after(100);
    const { run } = server.questions[0]!;
    server.event(run, "message.delta", { text: "The office " });
    await after(10);
    server.fate = (r) => (r.path.endsWith("/cancel") ? "lost" : undefined);
    void p.chat.stop();
    expect(p.last()).toMatchObject({ status: "cancelled", content: "The office " });
    expect(p.chat.answering).toBe(false);
    server.event(run, "message.delta", { text: "is open" });
    server.finish(run);
    await after(10);
    expect(p.last()).toMatchObject({ status: "cancelled", content: "The office " });
    await after(5000);
    expect(p.chat.running).toBeNull();
  });
});

describe("a stopped question of a conversation left for one under another visitor id", () => {
  it("is stopped as the visitor who asked it", async () => {
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      url.includes("/config") ? Promise.resolve(json({ widgetId: "wgt_1", theme: {}, features: { storage: "session", keep: true, keepDays: 7 } })) : server.fetch(url, init),
    );
    const c = newClient();
    await c.config();
    const first = (await c.createConversation()).id;
    c.set("conversation", first);
    const late = deferred();
    server.fate = (r) => (r.path.endsWith("/runs") ? late.promise : undefined);
    const asking = c.createRun(first, "Q1", undefined, "key_1");
    await after(10);
    const asker = server.asked("/runs")[0]!.token;
    await c.createConversation();
    late.done();
    await c.cancelRun((await asking).run.id);
    expect(server.asked("/conversations")[1]!.token).not.toBe(asker);
    expect(server.asked("/cancel")[0]!.token).toBe(asker);
  });
});

describe("a message to a person without an answer", () => {
  const withPerson = async () => {
    const p = page();
    await p.chat.ensureConversation();
    p.chat.human.setMode("human", "Anna", false);
    return p;
  };

  it("the server has it, also with its personal data masked: it stays sent, once, and is not given back", async () => {
    const p = await withPerson();
    server.fate = (r) => (r.method === "POST" && r.path.endsWith("/messages") ? "mute" : undefined);
    void p.chat.send("Write to a@example.com (soon)");
    await after(1000);
    server.said[0]!.content = "Write to [email] (soon)";
    await after(ANSWER_MS);
    expect(p.chat.messages.map((m) => [m.id, m.content])).toEqual([[server.said[0]!.id, "Write to [email] (soon)"]]);
    expect(p.told("putBack")).toEqual([]);
    expect(p.told("banner")).toEqual([]);
    expect(server.asked("/messages")).toHaveLength(1);
  });

  it("the server does not have it: the text is back in the box, with the reason; nothing is sent by itself", async () => {
    const p = await withPerson();
    server.said.push({ conv: p.chat.conversationId!, id: "p_other", content: "Hello Anna, one more thing" });
    server.fate = (r) => (r.path.endsWith("/messages") ? "lost" : undefined);
    void p.chat.send("Hello Anna");
    await after(ANSWER_MS + ARRIVED_MS + 1000);
    expect(p.told("putBack")).toEqual(["Hello Anna"]);
    expect(p.told("banner")).toEqual([T.errorNoAnswer]);
    expect(p.chat.messages).toEqual([]);
    expect(server.asked("/messages")).toHaveLength(1);
  });
});

// @vitest-environment happy-dom
// A server that does not answer (1.0.58): every request of the widget ends by itself, Stop works at once whatever is on its
// way, and a question is stored once and answered once. The real client and chat, against a small server in memory whose
// answers can be held back.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Conversation, ConversationEvent, Message, RunEvent } from "@m-ai-a/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatController, SLOW_MS, type ChatDeps, type ChatView } from "../src/chat/controller.js";
import { ARRIVED_MS, sameText } from "../src/chat/human.js";
import { AGAIN_MS, ANSWER_MS, ApiError, Client, RUN_MS, SHOWN_SILENCE_MS } from "../src/client.js";
import { STRINGS } from "../src/i18n/index.js";

const T = STRINGS.en;
/** What a front gives for a server that does not answer (deploy/unavailable), whole: the page, and the JSON for a program. */
const FRONT = ["html", "json"].map((type) => [type, readFileSync(join(import.meta.dirname, `../../../deploy/unavailable/unavailable.${type}`), "utf8")] as const);
const FRONT_SAYS = [404, 502, 503, 504, 508].flatMap((status) => FRONT.map(([type, body]) => [status, type, body] as const));
const BASE = "https://a.example";
const NOW = "2026-12-23T10:00:00.000Z";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refusal = (status: number, code: string, details?: unknown) => json({ error: { code, message: code, details } }, status);

interface Seen {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  token: string | null;
  /** The position a stream goes on from (none: from now). */
  from: string | null;
  query: string;
}
/** What becomes of a request: "lost" on its way; "mute": the server handles it and its answer never comes; an answer: refused with it, not handled; a promise: answered once it settles, with what it gives if that is an answer. */
type Fate = "lost" | "mute" | Response | Promise<unknown> | undefined;

/** The server's rules that matter here: a run per key, one at a time per conversation, a question stored with its run. */
class Server {
  seen: Seen[] = [];
  fate: (r: Seen) => Fate = () => undefined;
  /** Answers stay open until `finish`. */
  hold = false;
  questions: { conv: string; key: string; run: string; content: string; status: string }[] = [];
  said: { conv: string; id: string; content: string; attachments?: { id: string }[]; role?: "assistant"; author?: { type: "human"; name: string }; createdAt?: string }[] = [];
  /** How the conversations stand besides: a person asked for, or answering. */
  state = new Map<string, Partial<Conversation>>();
  /** What the streams of the conversations say: numbered, kept, and sent on to those open. */
  private news: { id: number; conv: string; type: string; data: unknown }[] = [];
  private listeners = new Set<{ conv: string; say: (e: { id: number; type: string; data: unknown }) => void }>();
  /** Who follows each run: one per page. */
  private streams = new Map<string, Set<(e: RunEvent) => void>>();
  private events = new Map<string, RunEvent[]>();
  private n = 0;

  fetch = (url: string, init: RequestInit = {}): Promise<Response> => {
    const signal = init.signal;
    const r: Seen = {
      method: init.method ?? "GET",
      path: new URL(url).pathname,
      body: typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      token: new Headers(init.headers).get("authorization"),
      from: new Headers(init.headers).get("last-event-id"),
      query: new URL(url).search,
    };
    this.seen.push(r);
    const fate = this.fate(r);
    return new Promise((resolve, reject) => {
      const stop = () => reject(new DOMException("aborted", "AbortError"));
      if (signal?.aborted) return stop();
      signal?.addEventListener("abort", stop, { once: true });
      if (fate === "lost") return;
      if (fate instanceof Response) return resolve(fate);
      const res = this.answer(r, signal);
      if (fate === "mute") return;
      if (fate) void fate.then((own) => resolve(own instanceof Response ? own : res));
      else resolve(res);
    });
  };
  asked = (part: string, method = "POST") => this.seen.filter((r) => r.method === method && r.path.endsWith(part));
  active = (conv: string) => this.questions.find((q) => q.conv === conv && q.status === "running");
  event(run: string, type: RunEvent["type"], data: unknown = {}, seq = ++this.n) {
    const e = { seq, runId: run, ts: NOW, type, data } as RunEvent;
    this.events.set(run, [...(this.events.get(run) ?? []), e]);
    for (const say of this.streams.get(run) ?? []) say(e);
  }
  finish(run: string) {
    const q = this.questions.find((x) => x.run === run)!;
    if (q.status !== "running") return;
    q.status = "completed";
    this.event(run, "message.completed", { message: { id: `a_${run}`, conversationId: q.conv, role: "assistant", content: `Answer to ${q.content}`, citations: [], status: "complete", feedback: null, createdAt: NOW } });
    this.event(run, "run.completed", { usage: null });
  }
  private tell(conv: string, type: ConversationEvent["type"], data: unknown) {
    const e = { id: ++this.n, conv, type, data };
    this.news.push(e);
    for (const l of this.listeners) if (l.conv === conv) l.say(e);
  }
  /** How conversation `conv` stands changes, and its streams say so. */
  update(conv: string, state: Partial<Conversation>) {
    this.state.set(conv, { ...this.state.get(conv), ...state });
    this.tell(conv, "conversation.updated", { conversation: this.conv(conv) });
  }
  /** What another tab asked in conversation `conv`, or was answered there: stored, and on no stream of the conversation. */
  store(conv: string, content: string, role?: "assistant") {
    this.said.push({ conv, id: `p_${++this.n}`, content, createdAt: new Date().toISOString(), ...(role ? { role } : {}) });
  }
  /** The streams of conversations open now. */
  get following() {
    return this.listeners.size;
  }
  /** A person writes in conversation `conv`. */
  write(conv: string, content: string, name = "Anna") {
    const m = { conv, id: `p_${++this.n}`, content, role: "assistant" as const, author: { type: "human" as const, name }, createdAt: new Date().toISOString() };
    this.said.push(m);
    this.tell(conv, "message.created", { message: { ...this.message(m.id, conv, content), role: m.role, author: m.author } });
  }

  private answer(r: Seen, signal?: AbortSignal | null): Response {
    const [, , kind, id = "", what = ""] = r.path.split("/");
    if (kind === "sessions") {
      const who = String(r.body?.userToken ?? r.body?.anonymousId);
      return json({ token: `t_${who}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: who, kind: r.body?.userToken ? "user" : "anonymous", name: null } });
    }
    // A conversation is its visitor's only.
    if (kind === "conversations" && id && this.owners.has(id) && this.owners.get(id) !== r.token) return refusal(404, "not_found");
    if (kind === "conversations" && !id && r.method === "POST") {
      const conv = this.conv(`conv_${++this.n}`);
      this.owners.set(conv.id, r.token);
      return json(conv);
    }
    if (kind === "conversations" && !id) return json({ items: [...this.owners].filter(([, who]) => who === r.token).map(([conv]) => this.conv(conv)), nextCursor: null });
    if (kind === "conversations" && !what) return json({ ...this.conv(id), activeRunId: this.active(id)?.run ?? null });
    if (what === "runs") {
      const key = String(r.body!.idempotencyKey);
      let q = this.questions.find((x) => x.conv === id && x.key === key);
      if (r.path.endsWith("/cancel")) return q ? this.cancel(q.run) : refusal(404, "not_found");
      if (!q) {
        if (this.active(id)) return refusal(409, "conflict", { reason: "run_active" });
        this.questions.push((q = { conv: id, key, run: `run_${++this.n}`, content: String(r.body!.content), status: "running" }));
      }
      return json({ run: { id: q.run, conversationId: id, status: q.status, createdAt: NOW }, userMessage: this.message(`u_${q.run}`, id, q.content) }, 202);
    }
    if (what === "attachments") return json({ id: `att_${++this.n}`, mediaType: "text/plain", name: "a.txt", size: 1 }, 201);
    if (what === "messages" && r.method === "POST") {
      const m = this.message(`p_${++this.n}`, id, String(r.body!.content));
      this.said.push({ conv: id, id: m.id, content: m.content, attachments: ((r.body!.attachmentIds ?? []) as string[]).map((a) => ({ id: a })) });
      this.tell(id, "message.created", { message: m });
      return json(m, 201);
    }
    if (what === "handoff") {
      const now = new Date().toISOString();
      // An open request keeps its place and its time; asked again, it is only answered.
      if (r.path.endsWith("/cancel")) {
        if (this.state.get(id)?.handoffWaitingSince) this.update(id, { handoffWaitingSince: null, handoffEnded: "cancelled" });
        return json(this.conv(id));
      }
      if (!this.state.get(id)?.handoffWaitingSince) this.update(id, { handoffRequestedAt: now, handoffAskedAt: now, handoffWaitingSince: now, handoffExpiresAt: null, handoffEnded: null });
      return json({ message: "The team was asked.", url: null, requestedAt: this.state.get(id)!.handoffRequestedAt, expiresAt: null });
    }
    if (what === "messages") {
      const asked = this.questions.filter((q) => q.conv === id).map((q) => this.message(`u_${q.run}`, id, q.content));
      const said = this.said.filter((m) => m.conv === id).map(({ conv, ...m }) => ({ ...this.message(m.id, conv, m.content), ...m }));
      // In the order they were stored (their number).
      const at = (m: { id: string }) => Number(/\d+$/.exec(m.id)?.[0] ?? Infinity);
      return json({ items: [...asked, ...said].sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0)), nextCursor: null });
    }
    if (kind === "runs" && what === "cancel") return this.cancel(id);
    if (what === "events") return this.stream(kind === "runs" ? id : null, signal, r.from, id);
    return json({ items: [], nextCursor: null });
  }
  private cancel(run: string) {
    const q = this.questions.find((x) => x.run === run)!;
    if (q.status === "running") q.status = "cancelled";
    this.event(run, "run.cancelled");
    return json({}, 202);
  }
  private owners = new Map<string, string | null>();
  private conv = (id: string): Conversation => ({ id, title: null, createdAt: NOW, updatedAt: NOW, ...this.state.get(id) });
  private message = (id: string, conversationId: string, content: string): Message => ({ id, conversationId, role: "user", content, citations: [], status: "complete", feedback: null, createdAt: NOW });
  /** The events of a run, or of conversation `conv`: from a position, else from now, told first. */
  private stream(run: string | null, signal: AbortSignal | null | undefined, from: string | null, conv: string): Response {
    const last = Number(from);
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        const write = (s: string) => c.enqueue(new TextEncoder().encode(s));
        signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")), { once: true });
        if (!run) {
          const at = from === null ? (this.news.at(-1)?.id ?? 0) : last;
          write(`: ready\nid: ${at}\n\n`);
          const l = { conv, say: (e: { id: number; type: string; data: unknown }) => write(`id: ${e.id}\ndata: ${JSON.stringify({ id: `e${e.id}`, conversationId: conv, ts: NOW, type: e.type, data: e.data })}\n\n`) };
          for (const e of this.news) if (e.conv === conv && e.id > at) l.say(e);
          this.listeners.add(l);
          signal?.addEventListener("abort", () => this.listeners.delete(l), { once: true });
          return;
        }
        write(": ready\n\n");
        const say = (e: RunEvent) => write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
        const all = this.streams.get(run) ?? new Set();
        this.streams.set(run, all.add(say));
        signal?.addEventListener("abort", () => all.delete(say), { once: true });
        for (const e of this.events.get(run) ?? []) if (e.seq > last) say(e);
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
const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
/** Every stream followed by a test ends with it, also when it fails. */
let test: AbortController;
/** How a call ended, and after how long. */
async function ends(call: Promise<unknown>, max = 200) {
  const from = Date.now();
  let end: { ms: number; err: unknown } | null = null;
  call.then(
    () => (end = { ms: Date.now() - from, err: null }),
    (err: unknown) => (end = { ms: Date.now() - from, err }),
  );
  for (let i = 0; i < max && !end; i++) await after(1000);
  return end as { ms: number; err: unknown } | null;
}

/** The pages opened by a test: closed with it, so none goes on in the next one. */
let pages: ChatController[] = [];
function page() {
  const client = newClient();
  const calls: [string, unknown[]][] = [];
  const answers: Record<string, unknown> = { inChat: true, ackNeeded: false, ackGiven: false, ackVersion: null, pausedOnScreen: false, place: 0, atEnd: true, readPaused: Promise.resolve(null) };
  const view = new Proxy({}, { get: (_, k: string) => (...a: unknown[]) => (calls.push([k, a]), k in answers ? answers[k] : undefined) }) as ChatView;
  const ctx = { emit: () => {}, options: {}, tools: new Map() } as unknown as ChatDeps["ctx"];
  const chat = new ChatController({ client, ctx, env: { t: T }, ready: async () => {}, view }, {});
  pages.push(chat);
  return { client, chat, calls, answers, told: (k: string) => calls.filter(([x]) => x === k).map(([, a]) => a[0]), last: () => chat.messages[chat.messages.length - 1]! };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW) });
  localStorage.clear();
  sessionStorage.clear();
  Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
  server = new Server();
  test = new AbortController();
  vi.stubGlobal("fetch", server.fetch);
});
afterEach(() => {
  test.abort();
  for (const chat of pages) {
    chat.destroy();
    chat.human.unfollow();
  }
  pages = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a request without an answer", () => {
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

  for (const s of [35, 45, 65])
    it(`a server that takes ${s} s for each answer is heard in ${s} s, also where the request goes twice`, async () => {
      const slow: Record<string, (c: Client) => Promise<unknown>> = { ...CALLS, session: () => newClient().canStart() };
      // What the small server knows nothing of.
      for (const k of ["config", "cancelRun"]) delete slow[k];
      const c = newClient();
      await c.canStart();
      server.fate = () => wait(s);
      for (const [name, call] of Object.entries(slow)) {
        localStorage.removeItem("m-ai-a:wgt_1:session");
        expect(await ends(call(c)), name).toEqual({ ms: s * 1000, err: null });
        await after(100_000);
      }
    });

  it("an answer whose text comes slowly is read to its end", async () => {
    const c = newClient();
    await c.canStart();
    const text = JSON.stringify({ items: [], nextCursor: null, pad: "x".repeat(900) });
    let given = 0;
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      let i = 0;
      const body = new ReadableStream<Uint8Array>({
        start: (s) => {
          const timer = setInterval(() => {
            if (i < text.length) return s.enqueue(new TextEncoder().encode(text.slice(i, (i += 20))));
            clearInterval(timer);
            given++;
            s.close();
          }, 1000);
          init.signal!.addEventListener("abort", () => (clearInterval(timer), s.error(new DOMException("aborted", "AbortError"))));
        },
      });
      return new Response(body, { status: 200 });
    });
    const end = await ends(c.listMessages("conv_1"));
    expect(end?.err).toBeNull();
    expect(end!.ms).toBeLessThan(50_000);
    expect(given).toBe(1);
  });

  it("the second one refused for now (too many, busy) does not count while the first is still on its way; refused for good, it does", async () => {
    const c = newClient();
    await c.canStart();
    const first = deferred();
    server.fate = () => (server.asked("/runs").length === 1 ? first.promise : Promise.resolve(refusal(429, "rate_limited")));
    const asking = c.createRun("conv_1", "Q", undefined, "key_1");
    await after(AGAIN_MS + 5000);
    first.done();
    await expect(asking).resolves.toMatchObject({ run: { conversationId: "conv_1" } });

    server.seen = [];
    server.fate = () => (server.asked("/runs").length === 1 ? "mute" : Promise.resolve(refusal(403, "widget_paused")));
    const end = await ends(c.createRun("conv_2", "Q", undefined, "key_2"));
    expect(end).toMatchObject({ err: { code: "widget_paused", unsure: true } });
    expect(end!.ms).toBeLessThan(AGAIN_MS + 2000);
  });

  it("offline, nothing goes twice: the first one waits on alone", async () => {
    const c = newClient();
    await c.canStart();
    server.fate = () => "lost";
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await ends(c.listConversations());
    expect(server.asked("/conversations", "GET")).toHaveLength(1);
  });

  it("a phone that slept past the limit: the second one has its time, though both timers are due at once", async () => {
    const c = newClient();
    await c.canStart();
    let due: { run: () => void; ms: number }[] = [];
    vi.stubGlobal("setTimeout", (run: () => void, ms = 0) => (due = [...due, { run, ms }]).at(-1));
    vi.stubGlobal("clearTimeout", (t: unknown) => (due = due.filter((x) => x !== t)));
    server.fate = () => (server.asked("/conversations", "GET").length === 1 ? "lost" : undefined);
    const asking = c.listConversations();
    for (let i = 0; i < 20 && due.length < 2; i++) await Promise.resolve();
    expect(due.map((t) => t.ms)).toEqual([ANSWER_MS, AGAIN_MS]);
    for (const t of [...due].sort((a, b) => a.ms - b.ms)) if (due.includes(t)) t.run();
    await expect(asking).resolves.toBeTruthy();
  });

  it("an answer that comes past the limit is not lost: told with the error, and had at once by the same request again", async () => {
    const c = newClient();
    await c.canStart();
    server.fate = () => wait(90);
    const end = await ends(c.createConversation());
    expect(end).toMatchObject({ ms: ANSWER_MS, err: { code: "timeout" } });
    server.fate = () => "lost";
    const again = ends(c.createConversation());
    const came = await (end!.err as ApiError).late;
    expect(came).toMatchObject({ id: expect.stringMatching(/^conv_/) });
    expect(await again).toMatchObject({ err: null, ms: 20_000 });
    // Used once: the next one is another conversation.
    expect((await ends(c.createConversation()))?.err).toMatchObject({ code: "timeout" });
  });

  for (const fate of ["mute", "lost"] as const)
    it(`a conversation kept under an id of its own, ${fate === "mute" ? "made but not answered: asked for again it is that one" : "never made: asked for again it is made"}, the only one of its id`, async () => {
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
        url.includes("/config") ? Promise.resolve(json({ widgetId: "wgt_1", theme: {}, features: { storage: "session", keep: true, keepDays: 7 } })) : server.fetch(url, init),
      );
      const c = newClient();
      await c.config();
      server.fate = (r) => (r.method === "POST" && r.path.endsWith("/conversations") ? fate : undefined);
      expect((await ends(c.createConversation()))?.err).toMatchObject({ code: "timeout" });
      // Nothing answers yet: said in the time of one request, and asked for again later.
      server.fate = () => "lost";
      expect(await ends(c.createConversation())).toMatchObject({ ms: ANSWER_MS, err: { code: "timeout" } });
      server.fate = () => undefined;
      const { id } = await c.createConversation();
      expect((await c.listConversations()).items.map((x) => x.id)).toEqual([id]);
      // The next one has an id of its own.
      c.set("conversation", id);
      const next = await c.createConversation();
      expect(next.id).not.toBe(id);
      expect((await c.listConversations()).items.map((x) => x.id)).toEqual([next.id]);
    });

  for (const fate of ["mute", "lost"] as const)
    it(`asked for while the id still reaches the conversation a person answers, ${fate === "mute" ? "made but not answered" : "never made"}: Try again asks in a new one, and the person reads nothing of it`, async () => {
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
        url.includes("/config") ? Promise.resolve(json({ widgetId: "wgt_1", theme: {}, features: { storage: "session", keep: true, keepDays: 7 } })) : server.fetch(url, init),
      );
      const p = page();
      await p.client.config();
      p.chat.human.look(true);
      await p.chat.human.request();
      await after(500);
      const first = p.chat.conversationId!;
      server.update(first, { mode: "human", agentName: "Anna", handoffWaitingSince: null });
      server.write(first, "Anna here");
      await after(500);
      p.chat.reset(false);
      server.fate = (r) => (r.method === "POST" && r.path.endsWith("/conversations") ? fate : undefined);
      void p.chat.send("Another matter");
      await after(ANSWER_MS + 2000);
      expect(p.last()).toMatchObject({ status: "failed", retryText: "Another matter" });
      server.fate = () => undefined;
      p.chat.retry(p.last());
      await after(3000);
      expect(p.chat.conversationId).not.toBe(first);
      expect(server.questions.map((q) => [q.conv, q.content])).toEqual([[p.chat.conversationId, "Another matter"]]);
      expect(server.said.map((m) => m.content)).toEqual(["Anna here"]);
      expect(p.chat.messages.map((m) => m.content)).toEqual(["Another matter", "Answer to Another matter"]);
    });

  describe("a conversation opened while a new one is being made", () => {
    /** A new chat after conversation `first`; the next conversation takes 10 s, the messages of one opened `load` s. */
    const slow = async (load: number) => {
      const p = page();
      const first = await p.chat.ensureConversation();
      p.chat.reset(false);
      server.fate = (r) => (r.method === "POST" && r.path.endsWith("/conversations") ? wait(10) : r.method === "GET" && r.path.endsWith("/messages") ? wait(load) : undefined);
      return { p, first };
    };
    const stays = (p: ReturnType<typeof page>, first: string) => {
      expect(p.chat.conversationId).toBe(first);
      expect(p.client.get("conversation")).toBe(first);
    };

    for (const [when, load] of [["here before it", 0], ["still being read when it comes", 20]] as const) {
      it(`stays: the next question goes there (${when})`, async () => {
        const { p, first } = await slow(load);
        void p.chat.send("Q1");
        await after(1000);
        p.chat.stop();
        void p.chat.load(first);
        // The new one never takes its place, not even until it is read.
        for (let i = 0; i < 30; i++) {
          await after(1000);
          expect([null, first]).toContain(p.chat.conversationId);
        }
        stays(p, first);
        void p.chat.send("Q2");
        await after(30_000);
        expect(server.questions.map((q) => [q.conv, q.content])).toEqual([[first, "Q2"]]);
      });

      it(`a request for a person asks nobody, and that is said (${when})`, async () => {
        const { p, first } = await slow(load);
        const asked = ends(p.chat.human.request());
        await after(1000);
        void p.chat.load(first);
        expect((await asked)?.err).toMatchObject({ message: "left" });
        await after(30_000);
        expect(server.asked("/handoff")).toEqual([]);
        stays(p, first);
      });

      it(`a file picked before goes there with the question (${when})`, async () => {
        const { p, first } = await slow(load);
        const file = { blob: new Blob(["x"], { type: "text/plain" }), name: "a.txt", url: null, image: false } as Parameters<typeof p.chat.preupload>[0];
        p.chat.preupload(file, () => {});
        await after(1000);
        void p.chat.load(first);
        await after(30_000);
        expect([file.state, file.uploaded]).toEqual([undefined, undefined]);
        void p.chat.send("Q", false, [file]);
        await after(30_000);
        expect(server.asked("/attachments").map((r) => r.path)).toEqual([`/v1/conversations/${first}/attachments`]);
        expect(server.questions.map((q) => [q.conv, q.content])).toEqual([[first, "Q"]]);
      });
    }

    it("a new chat instead: nobody is asked, and nothing is said in it", async () => {
      const { p } = await slow(0);
      const asked = p.chat.human.request();
      await after(1000);
      p.chat.reset(false);
      await after(20_000);
      expect(await asked).toBe(false);
      expect(server.asked("/handoff")).toEqual([]);
      expect(p.chat.messages).toEqual([]);
    });
  });

  describe("the new conversation looked for is never one the visitor had", () => {
    const making = (r: Seen) => r.method === "POST" && r.path.endsWith("/conversations");
    /** A client whose conversations are kept each on its own, with a first one. */
    const withFirst = async () => {
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
        url.includes("/config") ? Promise.resolve(json({ widgetId: "wgt_1", theme: {}, features: { storage: "session", keep: true, keepDays: 7 } })) : server.fetch(url, init),
      );
      const c = newClient();
      await c.config();
      const { id } = await c.createConversation();
      c.set("conversation", id);
      return { c, first: id };
    };

    it("opened from History while the creation had no answer yet", async () => {
      const { c, first } = await withFirst();
      c.set("conversation", null);
      server.fate = (r) => (making(r) ? "lost" : undefined);
      const lost = c.createConversation().catch((err: unknown) => err);
      await after(10_000);
      expect(c.takeUp(first)).toBe(true);
      await after(ANSWER_MS);
      expect(await lost).toMatchObject({ code: "timeout" });
      server.fate = () => undefined;
      c.set("conversation", null);
      expect((await c.createConversation()).id).not.toBe(first);
    });

    it("opened from History while the session of the creation was still starting", async () => {
      const { c, first } = await withFirst();
      c.set("conversation", null);
      server.fate = (r) => (r.path.endsWith("/sessions") ? wait(20) : undefined);
      const left = c.createConversation().catch((err: unknown) => err);
      await after(10_000);
      expect(c.takeUp(first)).toBe(true);
      await after(60_000);
      expect(await left).toBeInstanceOf(ApiError);
      server.fate = () => undefined;
      // Nothing was made under its id: with two it could not be kept.
      expect((await c.listConversations()).items.map((x) => x.id)).toEqual([first]);
      c.set("conversation", null);
      expect((await c.createConversation()).id).not.toBe(first);
    });

    it("opened from History while the one asked for before is looked for", async () => {
      const { c, first } = await withFirst();
      c.set("conversation", null);
      server.fate = (r) => (making(r) ? "lost" : undefined);
      expect((await ends(c.createConversation()))?.err).toMatchObject({ code: "timeout" });
      // Its session does not start either: nothing is looked for under its id later.
      server.fate = (r) => (r.path.endsWith("/sessions") ? "lost" : r.method === "GET" && r.path.endsWith("/conversations") ? wait(10) : undefined);
      const left = c.createConversation().catch((err: unknown) => err);
      await after(5000);
      expect(c.takeUp(first)).toBe(true);
      await after(ANSWER_MS + 30_000);
      expect(await left).toBeInstanceOf(ApiError);
      server.fate = () => undefined;
      expect((await c.listConversations()).items.map((x) => x.id)).toEqual([first]);
      c.set("conversation", null);
      expect((await c.createConversation()).id).not.toBe(first);
    });

    it("made all the same, and opened from History before the next one", async () => {
      const { c } = await withFirst();
      c.set("conversation", null);
      server.fate = (r) => (making(r) ? "mute" : undefined);
      expect((await ends(c.createConversation()))?.err).toMatchObject({ code: "timeout" });
      server.fate = () => undefined;
      const made = (await c.listConversations()).items[0]!.id;
      c.set("conversation", made);
      c.set("conversation", null);
      expect((await c.createConversation()).id).not.toBe(made);
    });

    it("kept on the device while the creation had no answer, a person asked for in it before", async () => {
      const { c, first } = await withFirst();
      c.set("handoff", JSON.stringify({ c: first, t: Date.now() }));
      c.set("handoff", null);
      server.fate = (r) =>
        making(r) ? "lost" : r.path.endsWith("/close-identity") ? wait(5).then(() => json({ conversationId: first, until: new Date(Date.now() + 7 * 86_400_000).toISOString() })) : undefined;
      const kept = c.keep(first, () => true);
      c.set("conversation", null);
      expect((await ends(c.createConversation()))?.err).toMatchObject({ code: "timeout" });
      await kept;
      expect(c.holdsKept()).toBe(true);
      server.fate = () => undefined;
      expect((await c.createConversation()).id).not.toBe(first);
    });
  });

  it("an answer that comes past the limit is only for who asked: not for the next visitor of the page", async () => {
    const c = newClient();
    c.setTokenProvider(async () => "anna");
    await c.canStart();
    server.fate = () => wait(90);
    expect((await ends(c.listConversations()))?.err).toMatchObject({ code: "timeout" });
    c.setTokenProvider(async () => "bruno");
    server.fate = (r) => (r.path.endsWith("/conversations") ? "lost" : undefined);
    expect(await ends(c.listConversations())).toMatchObject({ ms: ANSWER_MS, err: { code: "timeout" } });
    expect(server.asked("/conversations", "GET").map((r) => r.token)).toEqual(["Bearer t_anna", "Bearer t_anna", "Bearer t_bruno", "Bearer t_bruno"]);
  });

  it("past the limit at most two requests stay open, and none for ever: a browser opens few connections to one server", async () => {
    const open = new Set<unknown>();
    const c = newClient();
    await c.canStart();
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      const one = { url };
      open.add(one);
      return new Promise((_, no) => init.signal!.addEventListener("abort", () => (open.delete(one), no(new DOMException("aborted", "AbortError")))));
    });
    const ended = Promise.allSettled([c.listMemories(), c.helpCollections(), c.helpArticle("doc_1")]);
    await after(ANSWER_MS - 1000);
    expect(open.size).toBe(6);
    await after(1000);
    expect((await ended).map((x) => x.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(open.size).toBe(2);
    await after(5 * 60_000);
    expect(open.size).toBe(0);
  });

  it("a read of a conversation under another visitor id goes twice too", async () => {
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      url.includes("/config") ? Promise.resolve(json({ widgetId: "wgt_1", theme: {}, features: { storage: "session", keep: true, keepDays: 7 } })) : server.fetch(url, init),
    );
    const c = newClient();
    await c.config();
    const first = (await c.createConversation()).id;
    c.set("conversation", first);
    await c.createConversation();
    expect(c.isHeld(first)).toBe(true);
    server.seen = [];
    server.fate = (r) => (r.path.endsWith("/messages") && server.asked("/messages", "GET").length === 1 ? "lost" : undefined);
    const end = await ends(c.listMessages(first));
    expect(end).toMatchObject({ err: null });
    expect(server.asked("/messages", "GET")).toHaveLength(2);
  });

  describe("files on a slow line", () => {
    const MB = 1024 * 1024;

    it("an upload has the time its bytes need, longer while they still move, and 4 minutes more for the files before it", async () => {
      const c = newClient();
      await c.canStart();
      const file = new Blob([new Uint8Array(2 * MB)]);
      server.fate = () => "lost";
      // 2 MB at 16 bytes a millisecond: 131 s.
      expect(Math.round((await ends(c.uploadAttachment("conv_1", file), 500))!.ms / 1000)).toBe(ANSWER_MS / 1000 + 131 + 240);
      expect(server.asked("/attachments")).toHaveLength(1);
      // Read by the server only once those of others are: 5 minutes after its last byte.
      server.fate = () => wait(300);
      expect(await ends(c.uploadAttachment("conv_1", new Blob(["x"])), 500)).toMatchObject({ err: null, ms: 300_000 });

      const xhr = { upload: {} as { onprogress?: (e: unknown) => void }, open() {}, setRequestHeader() {}, send() {}, abort: vi.fn(), getAllResponseHeaders: () => "", status: 201, onload: () => {}, onabort: () => {} };
      xhr.abort.mockImplementation(() => xhr.onabort());
      vi.stubGlobal("XMLHttpRequest", function () {
        return xhr;
      });
      const share = vi.fn();
      const sending = ends(c.uploadAttachment("conv_1", new Blob(["x"]), "a.txt", { onProgress: share }), 700);
      for (let i = 1; i <= 5; i++) {
        await after(60_000);
        xhr.upload.onprogress!({ lengthComputable: true, loaded: i, total: 5 });
      }
      expect(share).toHaveBeenLastCalledWith(1);
      expect(xhr.abort).not.toHaveBeenCalled(); // 5 minutes, never silent for long
      expect((await sending)!.err).toMatchObject({ code: "timeout" }); // then silent
    });

    it("an upload whose bytes stop on the way ends sooner: nothing is waited for on the server", async () => {
      const xhr = { upload: {} as { onprogress?: (e: unknown) => void; onload?: () => void }, open() {}, setRequestHeader() {}, send() {}, abort() {}, getAllResponseHeaders: () => "", status: 201 };
      vi.stubGlobal("XMLHttpRequest", function () {
        return xhr;
      });
      const c = newClient();
      await c.canStart();
      const upload = () => ends(c.uploadAttachment("conv_1", new Blob(["x"]), "a.txt", { onProgress: () => {} }), 700);
      for (const loaded of [0, 3]) {
        const sending = upload();
        await after(10_000);
        xhr.upload.onprogress!({ lengthComputable: true, loaded, total: 5 });
        const end = (await sending)!;
        expect(end.err, `${loaded} of 5`).toMatchObject({ code: "timeout" });
        expect(end.ms).toBeLessThanOrEqual(12_000 + ANSWER_MS);
      }
      // All of them gone, also where the browser tells no size: its turn on the server is waited for.
      const sending = upload();
      await after(10_000);
      xhr.upload.onload!();
      expect((await sending)!.ms).toBeGreaterThanOrEqual(ANSWER_MS + 240_000);
    });

    it("a download has the time its bytes need, once its size is known", async () => {
      const c = newClient();
      await c.canStart();
      let asked = 0;
      vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
        asked++;
        const body = new ReadableStream({
          start: (s) => {
            const timer = setTimeout(() => (s.enqueue(new Uint8Array(1)), s.close()), 150_000);
            init.signal!.addEventListener("abort", () => (clearTimeout(timer), s.error(new DOMException("aborted", "AbortError"))));
          },
        });
        return new Response(body, { status: 200, headers: { "content-length": String(2 * MB) } });
      });
      expect(await ends(c.attachmentBlob("conv_1", "att_1"), 400)).toMatchObject({ err: null });
      expect(asked).toBe(1);
    });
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
    await after(RUN_MS - 60_000);
    await failed;
  });

  it("a stream that closes at once, with nothing in it, is not asked for without end", async () => {
    const c = newClient();
    await c.canStart();
    let opened = 0;
    vi.stubGlobal("fetch", async () => (opened++, new Response(new ReadableStream({ start: (s) => s.close() }), { status: 200 })));
    expect((await ends(c.streamRun("run_1", () => {}, test.signal)))?.err).toMatchObject({ status: 0 });
    expect(opened).toBeLessThan(10);
    opened = 0;
    void c.followConversation("conv_1", () => {}, test.signal);
    await after(60_000);
    expect(opened).toBeLessThan(10);
  });

  it("a person's stream cut as soon as it opened is opened again every 2.5 s at most, and brings what they write; one that lasted, at once (1.0.59)", async () => {
    const c = newClient();
    await c.canStart();
    let opened = 0;
    let lasts = 0;
    let said = "";
    vi.stubGlobal("fetch", async () => {
      opened++;
      const text = `id: ${"p".repeat(8)}\n\n${said}`;
      said = "";
      return new Response(new ReadableStream({ start: (s) => (s.enqueue(new TextEncoder().encode(text)), lasts ? void setTimeout(() => s.close(), lasts) : s.close()) }), { status: 200 });
    });
    const heard: string[] = [];
    void c.followConversation("conv_1", (e) => heard.push(e.type), test.signal);
    await after(60_000);
    expect(opened).toBeGreaterThan(20);
    expect(opened).toBeLessThan(27);
    said = `data: ${JSON.stringify({ type: "message.created", data: {} })}\n\n`;
    await after(3000);
    expect(heard).toEqual(["message.created"]);
    // One that lasted longer than that: opened again at once, as the server ends each after a few minutes.
    lasts = 10_000;
    await after(3000);
    opened = 0;
    await after(10_000);
    expect(opened).toBe(1);
    const before = opened;
    await after(10_300);
    expect(opened).toBe(before + 1);
  });

  for (const s of [65, 90])
    it(`an answer's stream that takes ${s} s to open is read`, async () => {
      const c = newClient();
      await c.canStart();
      const { run } = await c.createRun("conv_1", "Q", undefined, "key_1");
      server.fate = () => wait(s);
      const heard: string[] = [];
      expect((await ends(c.streamRun(run.id, (e) => heard.push(e.type), test.signal), 400))?.err).toBeNull();
      expect(heard).toEqual(["message.completed", "run.completed"]);
    });

  it("a network that hands over a stream only once it ends: a long answer is read, and what a person wrote as well", async () => {
    const p = page();
    await p.chat.ensureConversation();
    const conv = p.chat.conversationId!;
    const real = server.fetch;
    // The answer takes 4 minutes; the conversation's stream ends after 5.
    const ready = Date.now() + 4 * 60_000;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (!url.endsWith("/events")) return real(url, init);
      const run = url.includes("/runs/");
      return new Promise((ok, no) => {
        init.signal!.addEventListener("abort", () => no(new DOMException("aborted", "AbortError")));
        setTimeout(() => (run ? (server.finish(server.questions[0]!.run), void real(url, init).then(ok, no)) : ok(new Response(new ReadableStream({ start: (s) => s.close() }), { status: 200 }))), run ? Math.max(0, ready - Date.now()) : 5 * 60_000);
      });
    });
    server.hold = true;
    p.chat.human.look(true);
    void p.chat.send("Q1");
    await after(ready - Date.now() + 1000);
    expect(p.last()).toMatchObject({ content: "Answer to Q1", status: "complete" });
    server.said.push({ conv, id: "p_anna", content: "Good morning", role: "assistant", author: { type: "human", name: "Anna" } });
    await after(3 * 60_000);
    expect(p.chat.messages.filter((m) => m.author).map((m) => [m.author, m.content])).toEqual([["Anna", "Good morning"]]);
    expect(p.chat.messages.filter((m) => m.role === "user")).toHaveLength(1);
    p.chat.destroy();
    p.chat.human.unfollow();
  });

  it("a server that answers nothing gets one request at a time from an open chat, a dozen in 10 minutes", async () => {
    const p = page();
    await p.chat.ensureConversation();
    server.seen = [];
    server.fate = () => "lost";
    p.chat.human.look(true);
    p.chat.human.follow(p.chat.conversationId!);
    await after(10 * 60_000);
    expect(server.seen.length).toBeGreaterThan(8);
    expect(server.seen.length).toBeLessThanOrEqual(13);
    // Back: heard within a minute, the next reading or stream being its first answer.
    server.fate = () => undefined;
    const seen = server.seen.length;
    await after(60_000);
    expect(server.seen.length).toBeGreaterThan(seen);
    p.chat.destroy();
    p.chat.human.unfollow();
  });

  it("the stream of a conversation that falls silent is opened again", async () => {
    const c = newClient();
    await c.canStart();
    void c.followConversation("conv_1", () => {}, test.signal);
    await after(1000);
    expect(server.asked("/events", "GET")).toHaveLength(1);
    await after(60_000);
    expect(server.asked("/events", "GET")).toHaveLength(2);
  });

  it("shown again after a silence, the page opens the stream at once; one that just spoke stays", async () => {
    for (const [silent, asked] of [[SHOWN_SILENCE_MS + 1000, 2], [SHOWN_SILENCE_MS - 5000, 1]] as const) {
      const c = newClient();
      await c.canStart();
      const abort = new AbortController();
      test.signal.addEventListener("abort", () => abort.abort());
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
    void c.followConversation("conv_1", () => {}, test.signal);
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
  });
});

describe("a question without an answer", () => {
  it("after a while the visitor reads that the answer is still waited for; at the limit a plain sentence, and Try again", async () => {
    const p = page();
    server.fate = (r) => (r.path.endsWith("/runs") ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(SLOW_MS - 100);
    expect(p.last().slow).toBeFalsy();
    await after(200);
    expect(p.last()).toMatchObject({ status: "streaming", slow: true });
    expect(p.told("announce")).toContain(T.stillWaiting);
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

describe("a server that takes long for every answer", () => {
  /** From the question to its answer, with nothing pressed: what the visitor reads, and when. */
  async function read(fate: Server["fate"], minutes = 20) {
    const p = page();
    server.fate = fate;
    const seen: [number, string][] = [];
    void p.chat.send("Q1");
    for (let s = 0; s < minutes * 60 && p.last()?.status !== "complete"; s++) {
      const m = p.last();
      const says = m.error ?? (m.offline ? T.reconnecting : m.slow ? T.stillWaiting : T.searching);
      if (seen[seen.length - 1]?.[1] !== says) seen.push([s, says]);
      await after(1000);
      if (p.last()?.status === "complete") seen.push([s + 1, p.last().content]);
    }
    return { p, seen };
  }

  for (const s of [35, 45, 65, 90])
    it(`${s} s: the question is answered, by itself and once`, async () => {
      const { p, seen } = await read(() => wait(s));
      expect(p.chat.messages.map((m) => [m.content, m.status])).toEqual([["Q1", "complete"], ["Answer to Q1", "complete"]]);
      expect(server.questions).toHaveLength(1);
      expect(seen.some(([, says]) => says === T.errorNoAnswer)).toBe(s > ANSWER_MS / 1000);
      expect(new Set(server.questions.map((q) => q.conv)).size).toBe(1);
      // A session, a conversation, the question and its stream, one after the other.
      if (s < ANSWER_MS / 1000) expect(seen[seen.length - 1]![0]).toBe(4 * s);
    });

  it("90 s, with each conversation under a visitor id of its own: answered too", async () => {
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      url.includes("/config") ? Promise.resolve(json({ widgetId: "wgt_1", theme: {}, features: { storage: "session", keep: true, keepDays: 7 } })) : server.fetch(url, init),
    );
    const p = page();
    await p.client.config();
    server.fate = () => wait(90);
    void p.chat.send("Q1");
    await after(20 * 60_000);
    expect(p.last()).toMatchObject({ content: "Answer to Q1", status: "complete" });
    expect(server.questions).toHaveLength(1);
  });

  it("no answer at all: the sentence and Try again, nothing more", async () => {
    const { seen } = await read(() => "lost", 10);
    expect(seen).toEqual([[0, T.searching], [SLOW_MS / 1000, T.stillWaiting], [ANSWER_MS / 1000, T.errorNoAnswer]]);
  });

  it("the question taken, then nothing: it ends within the longest time an answer takes", async () => {
    const { p, seen } = await read((r) => (r.path.endsWith("/events") ? "lost" : undefined), 10);
    expect(p.last()).toMatchObject({ status: "failed", error: T.errorNoAnswer });
    expect(seen[seen.length - 1]![0]).toBeLessThanOrEqual(RUN_MS / 1000 + 10);
  });

  it("an answer that comes past the limit does nothing once the visitor asked something else", async () => {
    const p = page();
    await p.chat.ensureConversation();
    server.fate = (r) => (r.body?.content === "Q1" ? wait(90) : undefined);
    void p.chat.send("Q1");
    await after(ANSWER_MS + 1000);
    expect(p.last().status).toBe("failed");
    server.questions[0]!.status = "completed";
    void p.chat.send("Q2");
    await after(60_000);
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Q1", "", "Q2", "Answer to Q2"]);
  });

  it("an answer that comes past the limit waits for Try again while the visitor is not in the chat", async () => {
    const p = page();
    await p.chat.ensureConversation();
    server.fate = (r) => (r.path.endsWith("/runs") ? wait(90) : undefined);
    void p.chat.send("Q1");
    await after(ANSWER_MS + 1000);
    p.answers.inChat = false;
    await after(60_000);
    expect(p.last()).toMatchObject({ content: "", status: "failed" });
    p.answers.inChat = true;
    p.chat.retry(p.last());
    await after(ANSWER_MS + 30_000);
    expect(p.last()).toMatchObject({ content: "Answer to Q1", status: "complete" });
    expect(server.questions).toHaveLength(1);
  });

  it("a stored conversation that comes past the limit is shown all the same", async () => {
    const p = page();
    await p.chat.ensureConversation();
    const conv = p.chat.conversationId!;
    server.said.push({ conv, id: "p_1", content: "Hello" });
    server.fate = (r) => (r.method === "GET" ? wait(90) : undefined);
    void p.chat.load(conv);
    await after(ANSWER_MS + 1000);
    expect(p.told("banner")).toEqual([T.errorNoAnswer]);
    await after(30_000);
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Hello"]);
    expect(p.told("showChat")).toHaveLength(1);
  });

  it("a stored conversation that comes past the limit takes nobody away from another view they opened", async () => {
    const p = page();
    await p.chat.ensureConversation();
    const conv = p.chat.conversationId!;
    server.said.push({ conv, id: "p_1", content: "Hello" });
    server.fate = (r) => (r.method === "GET" ? wait(90) : undefined);
    void p.chat.load(conv);
    await after(ANSWER_MS + 1000);
    Object.assign(p.answers, { place: 1, inChat: false });
    await after(30_000);
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Hello"]);
    expect(p.told("showChat")).toEqual([]);
  });

  it("a stored conversation that comes past the limit is dropped once another was opened", async () => {
    const p = page();
    for (const conv of ["conv_a", "conv_b"]) server.said.push({ conv, id: `p_${conv}`, content: `Said in ${conv}` });
    server.fate = (r) => (r.path.includes("/conv_a") ? wait(90) : undefined);
    void p.chat.load("conv_a");
    await after(80_000);
    void p.chat.load("conv_b");
    await after(100_000);
    expect(p.chat.conversationId).toBe("conv_b");
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Said in conv_b"]);
    p.chat.destroy();
    p.chat.human.unfollow();
  });

  it("during a step nothing is said of the wait: the step says what is done", async () => {
    const p = page();
    server.hold = true;
    void p.chat.send("Q1");
    await after(100);
    server.event(server.questions[0]!.run, "tool.started", { callId: "c1", name: "search_knowledge", title: "Search" });
    await after(SLOW_MS + 1000);
    expect(p.last().slow).toBeFalsy();
    expect(p.told("announce")).not.toContain(T.stillWaiting);
    // The step is done and no words come: said then, once.
    server.event(server.questions[0]!.run, "tool.completed", { callId: "c1", name: "search_knowledge", isError: false });
    await after(6000);
    expect(p.last().slow).toBe(true);
    await after(SLOW_MS);
    expect(p.told("announce").filter((x) => x === T.stillWaiting)).toHaveLength(1);
  });
});

describe("a question asked while the conversation loads, and the server is silent", () => {
  const loading = async () => {
    const p = page();
    await p.chat.ensureConversation();
    server.said.push({ conv: p.chat.conversationId!, id: "p_0", content: "Earlier" });
    server.fate = (r) => (r.method === "GET" ? "lost" : undefined);
    void p.chat.load(p.chat.conversationId!);
    await after(1000);
    void p.chat.send("Q1");
    await after(SLOW_MS + 1000);
    return p;
  };

  it("shows at once, can be stopped, and goes once the load has ended, one question under the history", async () => {
    const p = await loading();
    expect(p.chat.messages.map((m) => [m.content, m.status, m.slow])).toEqual([["Q1", "complete", undefined], ["", "streaming", true]]);
    expect(p.chat.stoppable).toBe(true);
    server.fate = () => undefined;
    await after(AGAIN_MS);
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Earlier", "Q1", "Answer to Q1"]);
    expect(server.questions).toHaveLength(1);
    expect(p.told("restore")).toEqual([]);
  });

  it("screen readers hear each state once, before and after the load has ended", async () => {
    const p = await loading();
    server.fate = (r) => (r.path.endsWith("/runs") ? "lost" : undefined);
    await after(AGAIN_MS);
    expect(server.asked("/runs")).toHaveLength(1);
    // Still waited for: it reads so, without starting over.
    expect(p.last().slow).toBe(true);
    await after(SLOW_MS);
    for (const said of [T.thinking, T.stillWaiting]) expect(p.told("announce").filter((x) => x === said), said).toHaveLength(1);
  });

  it("the load fails: the question goes all the same, shown once", async () => {
    const p = await loading();
    server.fate = (r) => (r.path.endsWith("/messages") ? "lost" : undefined);
    await after(ANSWER_MS);
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Q1", "Answer to Q1"]);
  });

  for (const leave of ["stop", "reset"] as const)
    it(`${leave === "stop" ? "stopped" : "left for a new conversation"}: at once, the words back in the box, nothing sent`, async () => {
      const p = await loading();
      void p.chat[leave]();
      await after(0);
      expect(p.told("restore")).toEqual(["Q1"]);
      expect(p.chat.messages).toEqual([]);
      expect([p.chat.stoppable, p.chat.sendWaiting]).toEqual([false, false]);
      await after(5 * 60_000);
      expect(server.asked("/runs")).toHaveLength(0);
    });

  it("an answer is being written there already: the words come back, not lost", async () => {
    const p = await loading();
    server.hold = true;
    server.questions.push({ conv: p.chat.conversationId!, key: "other", run: "run_9", content: "Q0", status: "running" });
    server.fate = () => undefined;
    await after(AGAIN_MS);
    expect(p.chat.messages.map((m) => [m.content, m.status])).toEqual([["Earlier", "complete"], ["Q0", "complete"], ["", "streaming"]]);
    expect(p.told("restore")).toEqual(["Q1"]);
    expect(server.questions.map((q) => q.content)).toEqual(["Q0"]);
    p.chat.disconnect();
  });
});

describe("another tab asks between two readings of this one", () => {
  for (const how of ["load", "catchUp"] as const)
    it(`${how === "load" ? "as the conversation is opened" : "as the page is shown again"}: its question shows, and the answer under it`, async () => {
      const a = page();
      await a.chat.ensureConversation();
      const conv = a.chat.conversationId!;
      server.said.push({ conv, id: "p_0", content: "Earlier" });
      const p = page();
      const loads = async () => {
        void p.chat.load(conv);
        await after(1000);
      };
      if (how === "catchUp") await loads();
      const from = server.seen.length;
      server.fate = (r) => {
        // The messages are read already; how the conversation stands is not.
        const read = server.seen.slice(from).some((x) => x.method === "GET" && x.path.endsWith("/messages"));
        if (read && r.path.endsWith(`/conversations/${conv}`) && !server.questions.length)
          server.questions.push({ conv, key: "other", run: "run_900", content: "Asked there", status: "running" });
        return undefined;
      };
      if (how === "load") await loads();
      else void p.chat.catchUp();
      await after(2000);
      expect(server.questions).toHaveLength(1);
      expect(p.chat.messages.map((m) => m.content)).toEqual(["Earlier", "Asked there", "Answer to Asked there"]);
    });
});

describe("another tab asks while an answer here still sends its follow-up questions", () => {
  /** The answer to question `i` is complete and stored; its run goes on. */
  const written = (i: number) => {
    const q = server.questions[i]!;
    const m = { id: `a_${q.run}`, conversationId: q.conv, role: "assistant" as const, content: `Answer to ${q.content}`, citations: [], status: "complete" as const, feedback: null, createdAt: NOW };
    server.event(q.run, "message.completed", { message: m });
    q.status = "completed";
    server.said.push({ conv: q.conv, id: m.id, content: m.content, role: "assistant" });
    return q;
  };
  /** The run of question `i` ends too. */
  const over = (i: number) => server.event(server.questions[i]!.run, "run.completed", { usage: null });
  const texts = (p: ReturnType<typeof page>) => p.chat.messages.map((m) => m.content || `(${m.status})`);

  it("two tabs side by side: its question and the answer show here once they are sent", async () => {
    server.hold = true;
    const a = page();
    const conv = await a.chat.ensureConversation();
    server.store(conv, "Earlier");
    const b = page();
    void b.chat.load(conv);
    await after(500);
    /** Asked in the first tab, which tells the other. */
    const asks = async (text: string) => {
      void a.chat.send(text);
      await after(200);
      void b.chat.catchUp();
      await after(500);
    };
    await asks("Q1");
    expect(texts(b)).toEqual(["Earlier", "Q1", "(streaming)"]);
    written(0);
    await after(500);
    await asks("Q2");
    expect(texts(b)).toEqual(["Earlier", "Q1", "Answer to Q1"]);
    over(0);
    await after(500);
    expect(texts(b)).toEqual(["Earlier", "Q1", "Answer to Q1", "Q2", "(streaming)"]);
    written(1);
    over(1);
    await after(500);
    expect(texts(b)).toEqual(["Earlier", "Q1", "Answer to Q1", "Q2", "Answer to Q2"]);
    // Nothing is left to read: no request more.
    const seen = server.seen.length;
    await after(10 * 60_000);
    expect(server.seen.slice(seen).filter((r) => r.path.endsWith("/messages"))).toEqual([]);
  });

  for (const fast of [false, true])
    it(`opened in that moment: each answer stands under its own question${fast ? ", also one written before the page knows of it" : ""}`, async () => {
      server.hold = true;
      const a = page();
      const conv = await a.chat.ensureConversation();
      void a.chat.send("Q1");
      await after(200);
      const q = server.questions[0]!;
      server.event(q.run, "message.completed", { message: { id: `a_${q.run}`, conversationId: conv, role: "assistant", content: "Answer to Q1", citations: [], status: "complete", feedback: null, createdAt: NOW } });
      server.said.push({ conv, id: `a_${q.run}`, content: "Answer to Q1", role: "assistant" });
      const from = server.seen.length;
      const gets = (part: string) => server.seen.slice(from).filter((r) => r.method === "GET" && r.path.endsWith(part)).length;
      server.fate = (r) => {
        // Asked there once both first readings are done.
        if (r.path.endsWith("/messages") && gets("/messages") === 2) {
          q.status = "completed";
          server.questions.push({ conv, key: "k2", run: "run_900", content: "Q2", status: "running" });
        }
        if (fast && r.path.endsWith(`/conversations/${conv}`) && gets(`/conversations/${conv}`) === 2) written(1);
        return undefined;
      };
      const b = page();
      void b.chat.load(conv);
      await after(1000);
      server.fate = () => undefined;
      expect(texts(b)).toEqual(["Q1", "Answer to Q1", "Q2", fast ? "Answer to Q2" : "(streaming)"]);
      if (!fast) written(1);
      over(1);
      await after(1000);
      expect(texts(b)).toEqual(["Q1", "Answer to Q1", "Q2", "Answer to Q2"]);
    });

  it("asked there while the conversation loads here and a question waits for it: both show, in their order", async () => {
    server.hold = true;
    const a = page();
    const conv = await a.chat.ensureConversation();
    server.store(conv, "Earlier");
    const p = page();
    server.fate = (r) => (r.method === "GET" && r.path.endsWith("/messages") ? wait(5) : undefined);
    void p.chat.load(conv);
    await after(1000);
    server.store(conv, "Asked there");
    void p.chat.send("Q1");
    void p.chat.catchUp();
    await after(10_000);
    server.fate = () => undefined;
    expect(texts(p)).toEqual(["Earlier", "Q1", "(streaming)"]);
    written(0);
    over(0);
    await after(1000);
    expect(texts(p)).toEqual(["Earlier", "Asked there", "Q1", "Answer to Q1"]);
  });

  it("messages the server stored in another order are no news: a few reads, not one after the other for ever", async () => {
    const a = page();
    const conv = await a.chat.ensureConversation();
    server.store(conv, "One");
    server.store(conv, "Two");
    const p = page();
    void p.chat.load(conv);
    await after(500);
    let reads = 0;
    const [one, two] = p.chat.messages.map((m) => ({ id: m.id!, conversationId: conv, role: "user" as const, content: m.content, citations: [], status: "complete" as const, feedback: null, createdAt: NOW }));
    server.fate = (r) => (r.method === "GET" && r.path.endsWith("/messages") ? (++reads > 20 ? "lost" : json({ items: [two, one], nextCursor: null })) : undefined);
    void p.chat.catchUp();
    await after(1000);
    expect(reads).toBeLessThan(4);
    expect(texts(p)).toEqual(["One", "Two"]);
  });

  it("an answer written between the reading of its question and of the conversation shows at once", async () => {
    const a = page();
    const conv = await a.chat.ensureConversation();
    server.store(conv, "Earlier");
    const p = page();
    void p.chat.load(conv);
    await after(500);
    server.store(conv, "Asked there");
    server.fate = (r) => {
      if (r.path.endsWith(`/conversations/${conv}`) && server.said.length < 3) server.store(conv, "Answered there", "assistant");
      return undefined;
    };
    void p.chat.catchUp();
    await after(1000);
    expect(texts(p)).toEqual(["Earlier", "Asked there", "Answered there"]);
  });
});

describe("a 404 that is a proxy's, while the service behind it restarts", () => {
  const proxys = () => new Response("404 page not found", { status: 404 });
  /** The first `n` requests that `is` names get it. */
  const restarting = (is: (r: Seen) => boolean, n: number) => (server.fate = (r) => (is(r) && n-- > 0 ? proxys() : undefined));

  it("the answer being written goes on", async () => {
    const p = page();
    restarting((r) => r.path.includes("/v1/runs/") && r.path.endsWith("/events"), 3);
    void p.chat.send("Q1");
    await after(10_000);
    expect(p.chat.messages.map((m) => [m.content, m.status])).toEqual([["Q1", "complete"], ["Answer to Q1", "complete"]]);
  });

  it("a question goes to the same conversation, not to a new one", async () => {
    const p = page();
    const conv = await p.chat.ensureConversation();
    restarting((r) => r.path.endsWith("/runs"), 1);
    void p.chat.send("Q1");
    await after(1000);
    expect(p.last()).toMatchObject({ status: "failed", retryText: "Q1" });
    p.chat.retry(p.last());
    await after(1000);
    expect(server.asked("/conversations")).toHaveLength(1);
    expect(server.questions).toMatchObject([{ conv, content: "Q1", status: "completed" }]);
  });

  it.each(FRONT_SAYS)("a front's %s in %s: the question stays in view, one line says it, and it goes again", async (status, type, body) => {
    const p = page();
    await p.chat.ensureConversation();
    let n = 1;
    server.fate = (r) => (r.path.endsWith("/runs") && n-- > 0 ? new Response(body, { status }) : undefined);
    void p.chat.send("Q1");
    await after(1000);
    expect(p.chat.messages.map((m) => [m.content, m.status, m.error])).toEqual([["Q1", "complete", null], ["", "failed", type === "json" ? T.errorBusy : T.errorGeneric]]);
    expect(p.last()).toMatchObject({ retryText: "Q1" });
    p.chat.retry(p.last());
    await after(1000);
    expect(server.questions).toMatchObject([{ content: "Q1", status: "completed" }]);
  });

  it("a conversation opened meanwhile stays on the device; one the API says is gone does not", async () => {
    const a = page();
    const conv = await a.chat.ensureConversation();
    server.said.push({ conv, id: "p_0", content: "Earlier" });
    const p = page();
    restarting((r) => r.method === "GET" && r.path.includes(conv), 2);
    void p.chat.load(conv);
    await after(1000);
    expect(p.client.get("conversation")).toBe(conv);
    expect(p.told("banner")).not.toContain(T.conversationGone);
    void p.chat.load(conv);
    await after(1000);
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Earlier"]);
    server.fate = (r) => (r.path.includes(conv) ? refusal(404, "not_found") : undefined);
    void p.chat.load(conv);
    await after(1000);
    expect(p.client.get("conversation")).toBeNull();
    expect(p.told("banner")).toContain(T.conversationGone);
  });

  it("a person's reply comes once the conversation's stream is back", async () => {
    const p = page();
    p.chat.human.look(true);
    const conv = await p.chat.ensureConversation();
    void p.chat.send("Q1");
    await after(1000);
    restarting((r) => r.path.endsWith(`${conv}/events`), 2);
    p.chat.human.unfollow();
    p.chat.human.follow(conv);
    await after(200);
    server.write(conv, "Hello");
    await after(10_000);
    expect(p.last()).toMatchObject({ content: "Hello", author: "Anna" });
  });

  it("an id given up is not taken as ended: the server is told again", async () => {
    const c = newClient() as unknown as { endIdentity(id: string, a: string): Promise<boolean> };
    restarting((r) => r.path === "/v1/sessions/end", 1);
    let ended: boolean | undefined;
    void c.endIdentity("conv_1", "anon_1").then((x) => (ended = x));
    await after(5000);
    expect(server.asked("/sessions/end")).toHaveLength(2);
    // The small server says 200 to it, which no server does: only what comes after the proxy's answer counts here.
    server.fate = () => refusal(404, "not_found");
    void c.endIdentity("conv_1", "anon_1").then((x) => (ended = x));
    await after(5000);
    expect(server.asked("/sessions/end")).toHaveLength(3);
    expect(ended).toBe(true);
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

  it("the next question's suggestions are still on their way: the stopped one, never arrived, is not asked anew", async () => {
    const p = page();
    server.hold = true;
    server.fate = (r) => (r.body?.content === "Q1" ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    server.hold = false;
    await after(ANSWER_MS - 2000);
    server.fate = (r) => (r.body?.content === "Q1" && server.asked("/runs").filter((x) => x.body!.content === "Q1").length === 1 ? "lost" : undefined);
    void p.chat.send("Q2");
    await after(5 * 60_000);
    expect(server.questions.map((q) => q.content)).toEqual(["Q2"]);
    expect(server.asked("/runs").filter((r) => r.body!.content === "Q1")).toHaveLength(1);
  });

  it("the same question again, answered: the stopped one, never arrived, is not taken for it", async () => {
    const p = page();
    const lost = () => server.asked("/runs").length === 1;
    server.fate = (r) => (r.path.endsWith("/runs") && lost() ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    void p.chat.send("Q1");
    await after(5 * 60_000);
    expect(server.questions.map((q) => q.status)).toEqual(["completed"]);
    expect(server.asked("/runs")).toHaveLength(2);
  });

  it("the same question again, its answer lost too: the stopped one, never arrived, is not asked in its place", async () => {
    for (const how of ["at the limit", "the network back"] as const) {
      server = new Server();
      vi.stubGlobal("fetch", server.fetch);
      localStorage.clear();
      const p = page();
      const all = () => server.asked("/runs");
      server.fate = (r) => (!r.path.endsWith("/runs") ? undefined : all().length === 1 ? "lost" : all().length === 2 ? "mute" : undefined);
      void p.chat.send("Q1");
      await after(1000);
      void p.chat.stop();
      if (how === "at the limit") await after(45_000);
      void p.chat.send("Q1");
      await after(1000);
      if (how === "the network back") window.dispatchEvent(new Event("online"));
      await after(5 * 60_000);
      const [first] = all();
      expect(server.questions.map((q) => q.status), how).toEqual(["completed"]);
      expect(all().filter((r) => r.body!.idempotencyKey === first!.body!.idempotencyKey), how).toHaveLength(1);
      expect(server.asked("/runs/cancel").map((r) => r.body), how).toContainEqual({ idempotencyKey: first!.body!.idempotencyKey });
      expect(p.last(), how).toMatchObject({ content: "Answer to Q1", status: "complete" });
      p.chat.destroy();
    }
  });

  it("the network comes back while a question is waited for: only the stopped one is stopped", async () => {
    const p = page();
    server.hold = true;
    server.fate = (r) => (r.body?.content === "Q1" ? "lost" : r.body?.content === "Q2" && server.asked("/runs").length === 2 ? "mute" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    void p.chat.send("Q2");
    await after(1000);
    const [q1, q2] = server.asked("/runs").map((r) => r.body!.idempotencyKey);
    window.dispatchEvent(new Event("online"));
    await after(1000);
    // (The pages of the tests before hear the network too.)
    expect(server.asked("/runs/cancel").map((r) => r.body!.idempotencyKey).filter((k) => k === q1 || k === q2)).toEqual([q1]);
    expect(server.questions.map((q) => [q.key, q.status])).toEqual([[q2, "running"]]);
    p.chat.destroy();
  });

  it("the network drops and comes back: the run is stopped then", async () => {
    const p = page();
    server.hold = true;
    let down = false;
    const lost: (() => void)[] = [];
    const real = server.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (down) return Promise.reject(new TypeError("Failed to fetch"));
      if (!url.endsWith("/runs")) return real(url, init);
      void real(url, { ...init, signal: null });
      return new Promise((_, no) => lost.push(() => no(new TypeError("Failed to fetch"))));
    });
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    down = true;
    lost.forEach((f) => f());
    await after(60_000);
    expect(server.questions.map((q) => q.status)).toEqual(["running"]);
    vi.stubGlobal("fetch", real);
    window.dispatchEvent(new Event("online"));
    await after(1000);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled"]);
    p.chat.destroy();
  });

  it("its answer comes past the limit, and the server cannot be asked: its run is stopped then", async () => {
    const p = page();
    await p.chat.ensureConversation();
    server.hold = true;
    server.fate = (r) => (r.path.endsWith("/runs") ? wait(90) : r.path.endsWith("/runs/cancel") ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    await after(ANSWER_MS);
    expect(server.questions.map((q) => q.status)).toEqual(["running"]);
    await after(20_000);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled"]);
    expect(p.last().status).toBe("cancelled");
  });

  it("the server is too busy to be asked about it: asked again later, not forgotten", async () => {
    const p = page();
    server.hold = true;
    server.fate = (r) => (r.path.endsWith("/runs") && server.asked("/runs").length === 1 ? "mute" : r.path.endsWith("/runs/cancel") ? refusal(429, "rate_limited") : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    await after(ANSWER_MS + 1000);
    expect(server.questions.map((q) => q.status)).toEqual(["running"]);
    server.fate = () => undefined;
    window.dispatchEvent(new Event("online"));
    await after(1000);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled"]);
    p.chat.destroy();
  });

  it("asked about before the question arrived there: asked again later, and stopped then", async () => {
    const p = page();
    server.hold = true;
    server.fate = (r) => (r.path.endsWith("/runs") ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(1000);
    void p.chat.stop();
    await after(ANSWER_MS + 1000);
    expect(server.asked("/runs/cancel")).toHaveLength(1);
    // The request held up on its way arrives now.
    const { path, body } = server.asked("/runs")[0]!;
    server.fate = () => undefined;
    await server.fetch(BASE + path, { method: "POST", body: JSON.stringify(body), headers: { authorization: server.asked("/runs")[0]!.token! } });
    expect(server.questions.map((q) => q.status)).toEqual(["running"]);
    window.dispatchEvent(new Event("online"));
    await after(1000);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled"]);
    p.chat.destroy();
  });

  it("the second sending is refused, the first was taken: its run is stopped", async () => {
    const p = page();
    server.hold = true;
    server.fate = (r) => (!r.path.endsWith("/runs") ? undefined : server.asked("/runs").length === 1 ? "mute" : server.asked("/runs").length === 2 ? wait(5).then(() => refusal(403, "widget_paused")) : undefined);
    void p.chat.send("Q1");
    await after(AGAIN_MS + 1000);
    void p.chat.stop();
    await after(10_000);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled"]);
  });

  it("an answer being written: the stop goes twice when nothing answers it", async () => {
    const p = page();
    server.hold = true;
    void p.chat.send("Q1");
    await after(200);
    server.fate = (r) => (r.path.endsWith("/cancel") && server.asked("/cancel").length === 1 ? "lost" : undefined);
    void p.chat.stop();
    await after(AGAIN_MS + 1000);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled"]);
  });

  it("the stop never arrived: told again when the conversation is loaded, or the next question finds it taken", async () => {
    for (const next of ["load", "ask"] as const) {
      server = new Server();
      vi.stubGlobal("fetch", server.fetch);
      localStorage.clear();
      const p = page();
      server.hold = true;
      void p.chat.send("Q1");
      await after(200);
      server.fate = (r) => (r.path.endsWith("/cancel") ? "lost" : undefined);
      void p.chat.stop();
      await after(ANSWER_MS + 1000);
      expect(server.questions.map((q) => q.status), next).toEqual(["running"]);
      server.fate = () => undefined;
      if (next === "load") void p.chat.load(p.chat.conversationId!);
      else void p.chat.send("Q2");
      await after(5000);
      expect(server.questions[0]!.status, next).toBe("cancelled");
    }
  });

  it("the visitor signs out: the run is stopped as who asked it, also when its question was never answered", async () => {
    for (const fate of ["mute", undefined] as const) {
      server = new Server();
      vi.stubGlobal("fetch", server.fetch);
      localStorage.clear();
      const p = page();
      p.client.setTokenProvider(async () => "anna");
      server.hold = true;
      server.fate = (r) => (r.path.endsWith("/runs") && server.asked("/runs").length === 1 ? fate : undefined);
      void p.chat.send("Q1");
      await after(1000);
      // As App.identify(null).
      expect(p.client.setTokenProvider(null)).toBe(true);
      void p.chat.stop();
      p.chat.forget();
      p.chat.reset(false);
      await p.client.canStart();
      await after(ANSWER_MS + 1000);
      expect(server.questions.map((q) => q.status), String(fate)).toEqual(["cancelled"]);
      expect(server.asked("/cancel").map((r) => r.token)).toEqual(["Bearer t_anna"]);
    }
  });

  it("the visitor signs out after a reload: the answer found under way is stopped as who asked it", async () => {
    const signed = () => {
      const p = page();
      p.client.setTokenProvider(async () => "anna");
      return p;
    };
    const before = signed();
    server.hold = true;
    void before.chat.send("Q1");
    await after(1000);
    const conv = before.chat.conversationId!;
    before.chat.destroy();
    const p = signed();
    void p.chat.load(conv);
    await after(1000);
    expect(p.chat.answering).toBe(true);
    // As App.identify(null).
    expect(p.client.setTokenProvider(null)).toBe(true);
    void p.chat.stop();
    p.chat.forget();
    p.chat.reset(false);
    await p.client.canStart();
    await after(1000);
    expect(server.asked("/cancel").map((r) => r.token)).toEqual(["Bearer t_anna"]);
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
  it("the same words again while the first is still open: a message of its own, not the first one's answer", async () => {
    const c = newClient();
    await c.canStart();
    server.fate = () => wait(90);
    expect((await ends(c.sendMessage("conv_1", "ok")))?.err).toMatchObject({ code: "timeout" });
    // The first one's answer comes at 90 s: it says nothing of the second, which is lost.
    server.fate = () => "lost";
    expect(await ends(c.sendMessage("conv_1", "ok"))).toMatchObject({ ms: ANSWER_MS, err: { code: "timeout" } });
    expect(server.said.map((m) => m.content)).toEqual(["ok"]);
  });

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
    expect(p.told("banner")).toEqual([T.messageNoAnswer]);
    expect(p.chat.messages).toEqual([]);
    expect(server.asked("/messages")).toHaveLength(1);
  });

  it("the server cannot be asked either: the text is back soon, not after another whole wait", async () => {
    const p = await withPerson();
    server.fate = (r) => (r.path.endsWith("/messages") ? "lost" : undefined);
    void p.chat.send("Hello Anna");
    await after(ANSWER_MS + ARRIVED_MS + 100);
    expect(p.told("putBack")).toEqual(["Hello Anna"]);
  });

  it("the same words were sent before: that message is not taken for this one", async () => {
    const p = await withPerson();
    void p.chat.send("Hello");
    await after(100);
    server.fate = (r) => (r.path.endsWith("/messages") && r.method === "POST" ? "lost" : undefined);
    void p.chat.send("Hello");
    await after(ANSWER_MS + 1000);
    expect(p.told("putBack")).toEqual(["Hello"]);
    expect(p.chat.messages).toHaveLength(1);
  });

  for (const [first, second] of [["taken", "lost"], ["lost", "taken"], ["mute", "lost"]] as const)
    it(`two messages alike on their way, one ${first} and one ${second}: the lost one comes back`, async () => {
      const p = await withPerson();
      const slow = deferred();
      const what = { taken: slow.promise, lost: "lost", mute: "mute" } as const;
      let n = 0;
      server.fate = (r) => (r.path.endsWith("/messages") && r.method === "POST" ? what[++n === 1 ? first : second] : undefined);
      void p.chat.send("ok");
      await after(300);
      void p.chat.send("ok");
      await after(300);
      slow.done();
      await after(ANSWER_MS + 1000);
      expect(server.said).toHaveLength(1);
      expect(p.told("putBack")).toEqual(["ok"]);
      expect(p.chat.messages.map((m) => m.id)).toEqual([server.said[0]!.id]);
    });

  it("two files sent without words, the first taken and the second lost: that one is back in the tray", async () => {
    for (const taken of [0, 1]) {
      server = new Server();
      vi.stubGlobal("fetch", server.fetch);
      localStorage.clear();
      const p = await withPerson();
      const file = (name: string) => ({ blob: new Blob([name], { type: "text/plain" }), name, image: false }) as never;
      const files = [[file("one.txt")], [file("two.txt")]];
      let n = 0;
      server.fate = (r) => (r.path.endsWith("/messages") && r.method === "POST" ? (n++ === taken ? "mute" : "lost") : undefined);
      void p.chat.send("", false, files[0]);
      await after(300);
      void p.chat.send("", false, files[1]);
      await after(300);
      expect(server.said).toHaveLength(1);
      await after(ANSWER_MS + 1000);
      expect(p.told("filesBack"), `${taken}`).toEqual([files[1 - taken]]);
      expect(p.chat.messages.map((m) => m.id)).toEqual([server.said[0]!.id]);
    }
  });
});

describe("what a person writes while the page has no position in the conversation's stream", () => {
  const isEvents = (r: Seen) => r.path.endsWith("/events") && r.path.includes("/conversations/");
  const isRead = (r: Seen) => r.method === "GET" && r.path.endsWith("/messages");
  const theirs = (p: ReturnType<typeof page>) => p.chat.messages.filter((m) => m.author).map((m) => m.content);
  let p: ReturnType<typeof page>;
  let conv: string;
  /** A conversation with a question and its answer, loaded in a page that looks at it. */
  const loaded = async (person = false) => {
    const q = page();
    conv = await q.chat.ensureConversation();
    void q.chat.send("Q1");
    await after(1000);
    q.chat.destroy();
    if (person) server.update(conv, { mode: "human", agentName: "Anna" });
    server.seen = [];
    p = page();
    p.chat.human.look(true);
    void p.chat.load(conv);
  };

  it("written between the reading of the messages and the opening of the stream: there, once", async () => {
    // Its request takes a while to arrive: the stream starts from then.
    const opens = deferred();
    const real = server.fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => (url.endsWith("/events") && url.includes("/conversations/") ? opens.promise.then(() => real(url, init)) : real(url, init)));
    await loaded();
    await after(1000);
    server.write(conv, "Between");
    opens.done();
    await after(1000);
    expect(theirs(p)).toEqual(["Between"]);
    server.write(conv, "After");
    await after(1000);
    expect(theirs(p)).toEqual(["Between", "After"]);
    expect(p.chat.messages.filter((m) => m.role === "user")).toHaveLength(1);
    // Read at the load and once more, then the stream brings everything.
    await after(10 * 60_000);
    expect(server.seen.filter(isRead)).toHaveLength(2);
  });

  for (const person of [false, true])
    it(`the first stream is lost, and the page shown again: there at once (${person ? "a person answers" : "the assistant answers"})`, async () => {
      server.fate = (r) => (isEvents(r) ? "lost" : undefined);
      await loaded(person);
      await after(SHOWN_SILENCE_MS + 2000);
      expect(server.seen.filter(isEvents)).toHaveLength(1);
      server.write(conv, "Meanwhile");
      server.fate = () => undefined;
      document.dispatchEvent(new Event("visibilitychange"));
      await after(2000);
      expect(theirs(p)).toEqual(["Meanwhile"]);
    });

  it("the reading after the stream has opened fails: read again soon, a few times a minute at most, and then there", async () => {
    await loaded();
    let refused = 0;
    server.fate = (r) => (isRead(r) && server.seen.some(isEvents) ? (refused++, Promise.resolve(refusal(503, "busy"))) : undefined);
    await after(500);
    server.write(conv, "Meanwhile");
    await after(60_000);
    expect(theirs(p)).toEqual([]);
    expect(refused).toBeGreaterThan(1);
    expect(refused).toBeLessThan(8);
    // The streams opened for it did not stay open.
    expect(server.following).toBeLessThanOrEqual(1);
    server.fate = () => undefined;
    await after(31_000);
    expect(theirs(p)).toEqual(["Meanwhile"]);
  });

  it("asked in another tab before a person wrote: here too once they are done, as after a reload; not while the visitor reads further up", async () => {
    await loaded();
    await after(1000);
    const texts = (x = p) => x.chat.messages.map((m) => m.content);
    server.store(conv, "Asked there");
    server.store(conv, "Answered there", "assistant");
    server.update(conv, { mode: "human", agentName: "Anna" });
    server.write(conv, "From Anna");
    p.answers.atEnd = false;
    await after(1000);
    server.update(conv, { mode: "assistant", agentName: null, handoffEnded: "resolved" });
    await after(1000);
    const joined = T.agentJoined.replace("{name}", "Anna");
    expect(texts()).toEqual(["Q1", joined, "From Anna", T.handoffClosed]);
    const [shown, said] = [p.told("showChat").length, p.told("announce").length];
    p.answers.atEnd = true;
    void p.chat.catchUp();
    await after(1000);
    expect(texts()).toEqual(["Q1", joined, "Asked there", "Answered there", "From Anna", T.handoffClosed]);
    expect(p.told("showChat")).toHaveLength(shown + 1);
    expect(p.told("announce").slice(said)).toEqual([T.newMessages.replace("{n}", "2")]);
    // Nothing more the next time.
    void p.chat.catchUp();
    await after(1000);
    expect(p.told("showChat")).toHaveLength(shown + 1);
    expect(p.told("announce")).toHaveLength(said + 1);
    const again = page();
    void again.chat.load(conv);
    await after(1000);
    expect(texts(again)).toEqual(texts());
  });

  it("missing before a person's words while the visitor reads further up: it waits, and what came after the last message here is shown all the same", async () => {
    await loaded();
    await after(1000);
    const texts = () => p.chat.messages.map((m) => m.content);
    server.store(conv, "Asked there");
    server.store(conv, "Answered there", "assistant");
    server.update(conv, { mode: "human", agentName: "Anna" });
    server.write(conv, "From Anna");
    p.answers.atEnd = false;
    await after(1000);
    server.update(conv, { mode: "assistant", agentName: null, handoffEnded: "resolved" });
    await after(1000);
    const here = ["Q1", T.agentJoined.replace("{name}", "Anna"), "From Anna", T.handoffClosed];
    expect(texts()).toEqual(here);
    server.store(conv, "Asked later");
    server.store(conv, "Answered later", "assistant");
    void p.chat.catchUp();
    await after(1000);
    expect(texts()).toEqual([...here, "Asked later", "Answered later"]);
  });

  for (const what of ["the visitor scrolls up meanwhile", "that reading fails"])
    it(`the conversation is read again for it, and ${what}: nothing moves and nothing is said; there the next time`, async () => {
      await loaded();
      await after(1000);
      p.answers.atEnd = false;
      server.store(conv, "Asked there");
      server.store(conv, "Answered there", "assistant");
      server.update(conv, { mode: "human", agentName: "Anna" });
      server.write(conv, "From Anna");
      await after(500);
      server.update(conv, { mode: "assistant", agentName: null, handoffEnded: "resolved" });
      await after(1000);
      p.answers.atEnd = true;
      const told = () => ["showChat", "announce", "banner"].map((k) => p.told(k).length);
      const [before, from] = [told(), server.seen.length];
      // The first reading finds that something is missing, the second one draws it.
      const second = (r: Seen) => isRead(r) && server.seen.slice(from).filter(isRead).length === 2;
      server.fate = (r) => (second(r) ? (what === "that reading fails" ? Promise.resolve(refusal(503, "busy")) : wait(8)) : undefined);
      void p.chat.catchUp();
      await after(2000);
      if (what !== "that reading fails") p.answers.atEnd = false;
      await after(20_000);
      expect(server.seen.slice(from).filter(isRead).length).toBeGreaterThanOrEqual(2);
      expect(told()).toEqual(before);
      expect(p.chat.messages.map((m) => m.content)).not.toContain("Asked there");
      p.answers.atEnd = true;
      server.fate = () => undefined;
      void p.chat.catchUp();
      await after(1000);
      expect(p.chat.messages.map((m) => m.content)).toContain("Asked there");
      expect(told()).toEqual([before[0]! + 1, before[1]! + 1, before[2]!]);
    });

  for (const reads of ["first", "last"])
    it(`a person joins while two tabs are open, one hears it and one reads it (${reads}): said once in each, and once after a reload`, async () => {
      await loaded();
      await after(1000);
      const a = p;
      server.fate = (r) => (isEvents(r) ? "lost" : undefined);
      const b = page();
      b.chat.human.look(true);
      void b.chat.load(conv);
      await after(SHOWN_SILENCE_MS + 1000);
      server.fate = () => undefined;
      const back = async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await after(2000);
      };
      const joins = () => server.update(conv, { mode: "human", agentName: "Anna" });
      if (reads === "last") joins();
      else {
        // The first tab's stream is slower than the other's reading.
        const slow = deferred();
        const heard = vi.spyOn(a.chat.human as unknown as { onEvent(...x: unknown[]): void }, "onEvent");
        const real = heard.getMockImplementation() ?? Object.getPrototypeOf(a.chat.human).onEvent;
        heard.mockImplementation(function (this: unknown, ...x) {
          void slow.promise.then(() => real.apply(a.chat.human, x));
        });
        joins();
        await back();
        slow.done();
      }
      await back();
      const said = T.agentJoined.replace("{name}", "Anna");
      const c = page();
      void c.chat.load(conv);
      await after(1000);
      for (const x of [a, b, c]) expect(x.chat.messages.filter((m) => m.content === said)).toHaveLength(1);
    });

  it("a server that takes 40 s for each answer: read all the same, though it takes longer than a stream may stay silent", async () => {
    server.fate = () => undefined;
    await loaded();
    server.fate = (r) => (r.method === "GET" && !isEvents(r) && server.seen.some(isEvents) ? wait(40) : undefined);
    await after(10_000);
    server.write(conv, "Meanwhile");
    await after(75_000);
    expect(theirs(p)).toEqual(["Meanwhile"]);
    expect(server.seen.filter(isEvents)).toHaveLength(1);
  });

  it("a person asked for while it is read: how the conversation stood before does not undo that", async () => {
    await loaded();
    const slow = deferred();
    server.fate = (r) => (r.method === "GET" && r.path.endsWith(conv) && server.seen.some(isEvents) ? slow.promise : undefined);
    await after(1000);
    void p.chat.human.request();
    await after(1000);
    expect(p.chat.human.pending).toBe(true);
    // Its own news waits behind the reading.
    let undone = false;
    const { chat } = p;
    const synced = vi.spyOn(chat.human, "setMode").mockImplementation(() => void (undone = true));
    server.fate = (r) => (isRead(r) ? "lost" : undefined);
    slow.done();
    await after(1000);
    synced.mockRestore();
    expect([undone, chat.human.pending]).toEqual([false, true]);
  });

  it("what the stream brings while the rest is read comes after it, each once", async () => {
    server.fate = (r) => (isEvents(r) ? "lost" : undefined);
    await loaded();
    await after(1000);
    server.write(conv, "First");
    const slow = deferred();
    server.fate = (r) => (isRead(r) ? slow.promise : undefined);
    await after(80_000);
    server.write(conv, "Second");
    await after(1000);
    slow.done();
    await after(60_000);
    expect(theirs(p)).toEqual(["First", "Second"]);
  });

  it("a conversation begun here needs no reading: its stream starts at its beginning, however late it opens", async () => {
    server.fate = (r) => (isEvents(r) ? "lost" : undefined);
    p = page();
    p.chat.human.look(true);
    await p.chat.human.request();
    conv = p.chat.conversationId!;
    await after(5000);
    server.update(conv, { mode: "human", agentName: "Anna", handoffWaitingSince: null });
    server.write(conv, "Good morning");
    server.fate = () => undefined;
    await after(SHOWN_SILENCE_MS);
    document.dispatchEvent(new Event("visibilitychange"));
    await after(2000);
    expect(theirs(p)).toEqual(["Good morning"]);
    expect(p.chat.human.mode).toBe("human");
    expect(server.seen.filter(isRead)).toEqual([]);
  });

  it("a conversation that did not load shows nothing of before under what is asked in it now", async () => {
    server.fate = (r) => (r.method === "GET" && !isEvents(r) ? Promise.resolve(refusal(500, "internal_error")) : undefined);
    await loaded();
    server.write(conv, "Yesterday");
    await after(1000);
    expect(p.chat.messages).toEqual([]);
    server.fate = (r) => (isEvents(r) ? "lost" : undefined);
    void p.chat.send("Q2");
    await after(1000);
    server.write(conv, "Today");
    server.fate = () => undefined;
    await after(SHOWN_SILENCE_MS);
    document.dispatchEvent(new Event("visibilitychange"));
    await after(2000);
    expect(p.chat.messages.map((m) => m.content)).toEqual(["Q2", "Answer to Q2", "Today"]);
  });

  describe("the visitor is back while the page waits to read what a silent stream did not bring", () => {
    /** The stream says nothing, then nothing answers: `s` seconds later the page waits for the reading, or before the next try. */
    const waiting = async (fate: Server["fate"], s: number) => {
      server.fate = () => undefined;
      await loaded();
      await after(1000);
      server.fate = fate;
      await after(s * 1000);
      server.write(conv, "Meanwhile");
      server.fate = () => undefined;
    };
    for (const event of ["visibilitychange", "online"])
      for (const [when, fate, s] of [
        ["during the reading", () => "lost", 45 + 1 + ANSWER_MS / 1000 + 5],
        ["before the next try", () => refusal(503, "busy"), 45 + 1 + 2 + 4 + 8 + 16 + 2],
      ] as const)
        it(`${when}, ${event}: their reply is there at once`, async () => {
          await waiting(fate as Server["fate"], s);
          const seen = server.seen.length;
          await after(500);
          expect(theirs(p)).toEqual([]);
          expect(server.seen).toHaveLength(seen);
          (event === "online" ? window : document).dispatchEvent(new Event(event));
          await after(1000);
          expect(theirs(p)).toEqual(["Meanwhile"]);
        });
  });
});

describe("a request for a person without an answer", () => {
  const isAsk = (r: Seen) => r.path.endsWith("/handoff");
  const notices = (p: ReturnType<typeof page>) => p.chat.messages.filter((m) => m.handoff).map((m) => m.handoff!.message);
  /** A page on a new conversation, and the person asked for in it. */
  const ask = async (fate: Server["fate"], followed = false) => {
    const p = page();
    if (followed) p.chat.human.look(true);
    await p.chat.ensureConversation();
    await after(100);
    server.fate = fate;
    return { p, conv: p.chat.conversationId!, end: ends(p.chat.human.request()) };
  };
  /** Its first request gets `fate`. */
  const first = (fate: Fate) => (r: Seen) => (isAsk(r) && server.seen.filter(isAsk).length === 1 ? fate : undefined);

  for (const fate of ["lost", "mute"] as const)
    it(`${fate === "lost" ? "lost on its way" : "taken, its answer lost"}: sent once more, and said once`, async () => {
      const { p, conv, end } = await ask(first(fate));
      expect(await end).toMatchObject({ err: null, ms: AGAIN_MS });
      expect(notices(p)).toEqual(["The team was asked."]);
      expect(p.chat.human.pending).toBe(true);
      expect(server.state.get(conv)!.handoffWaitingSince).toBeTruthy();
    });

  it("answered past the limit: shown then, though told as failed before; it moves no reader", async () => {
    // Its stream says nothing: what is shown comes from the answer.
    const { p, end } = await ask((r) => (isAsk(r) ? wait(90) : r.path.endsWith("/events") ? "mute" : undefined));
    expect((await end)!.err).toMatchObject({ code: "timeout" });
    expect(notices(p)).toEqual([]);
    const synced = p.told("syncHandoff").length;
    await after(21_000);
    expect(notices(p)).toEqual(["The team was asked."]);
    expect(p.chat.human.pending).toBe(true);
    // The view hears it: the sentence that it failed goes.
    expect(p.told("syncHandoff").length).toBeGreaterThan(synced);
    expect(p.calls.filter(([k]) => k === "added").at(-1)![1][1]).toBe(true);
    await after(60_000);
    expect(notices(p)).toHaveLength(1);
  });

  it("asked again after the limit: one request, said once", async () => {
    const { p, end } = await ask((r) => (isAsk(r) ? wait(90) : undefined));
    await end;
    await expect(ends(p.chat.human.request())).resolves.toMatchObject({ err: null });
    await after(120_000);
    expect(notices(p)).toHaveLength(1);
  });

  it("cancelled before its answer: not sent a second time, and its late answer brings nothing back", async () => {
    for (const fate of [() => "mute" as const, () => wait(90)]) {
      server = new Server();
      vi.stubGlobal("fetch", server.fetch);
      localStorage.clear();
      const { p, conv, end } = await ask((r) => (isAsk(r) ? fate() : undefined), true);
      // The conversation's stream says that the visitor waits.
      await after(1000);
      expect(p.chat.human.pending).toBe(true);
      void p.chat.human.cancel();
      await after(1000);
      expect(p.chat.human.pending).toBe(false);
      await end;
      await after(60_000);
      expect(server.seen.filter(isAsk)).toHaveLength(1);
      expect(server.state.get(conv)!.handoffWaitingSince).toBeNull();
      expect(p.chat.human.pending).toBe(false);
      expect(notices(p)).toEqual([]);
    }
  });

  it("cancelled while the server is slow to answer it: its answer brings nothing back", async () => {
    const { p, conv, end } = await ask((r) => (isAsk(r) ? wait(20) : undefined), true);
    // The conversation's stream says that the visitor waits.
    await after(1000);
    expect(p.chat.human.pending).toBe(true);
    void p.chat.human.cancel();
    expect(await end).toMatchObject({ err: null });
    await after(1000);
    expect(notices(p)).toEqual([]);
    expect(p.chat.human.pending).toBe(false);
    expect(server.state.get(conv)!.handoffWaitingSince).toBeNull();
  });

  it("cancelled and asked again before the first is answered: that one is not sent a second time, and it is said once", async () => {
    const { p, conv } = await ask((r) => (isAsk(r) && server.seen.filter(isAsk).length === 1 ? "mute" : undefined), true);
    await after(1000);
    void p.chat.human.cancel();
    await after(1000);
    void p.chat.human.request();
    await after(3 * 60_000);
    expect(server.seen.filter(isAsk)).toHaveLength(2);
    expect(notices(p)).toEqual(["The team was asked."]);
    expect(p.chat.human.pending).toBe(true);
    expect(server.state.get(conv)!.handoffWaitingSince).toBeTruthy();
  });

  it("another conversation opened meanwhile: nothing shows there", async () => {
    const { p, end } = await ask((r) => (isAsk(r) ? wait(90) : undefined));
    await end;
    p.chat.reset(false);
    await after(60_000);
    expect(p.chat.messages).toEqual([]);
    expect(p.chat.human.pending).toBe(false);
  });
});

describe("reading back in the chat while the server is slow or silent", () => {
  const item = (id: string, role: Message["role"], content: string, status: Message["status"] = "complete") => ({ id, conversationId: "conv_9", role, content, citations: [], status, feedback: null, createdAt: NOW });
  const history = Array.from({ length: 8 }, (_, i) => item(`h${i + 1}`, i % 2 ? "assistant" : "user", `Text ${i + 1}`));
  const isRead = (r: Seen) => r.method === "GET" && r.path.endsWith("/messages");
  /** conv_9 loaded: its last four messages, with four before them; `added`: what the server has after those. */
  let added: ReturnType<typeof item>[];
  const pages = (r: Seen) => json(r.query.includes("cursor=") ? { items: history.slice(0, 4), nextCursor: null } : { items: [...history.slice(4), ...added], nextCursor: "h5" });
  /** What becomes of the requests besides: reads wait for `reads` first, the rest is up to `other`. */
  let reads: () => Promise<unknown>;
  let other: Server["fate"];
  const texts = (p: ReturnType<typeof page>) => p.chat.messages.map((m) => m.content);
  const loaded = async () => {
    added = [];
    reads = () => Promise.resolve();
    other = () => undefined;
    server.fate = (r) => (isRead(r) ? reads().then(() => pages(r)) : other(r));
    const p = page();
    void p.chat.load("conv_9");
    await after(100);
    expect(texts(p)).toEqual(["Text 5", "Text 6", "Text 7", "Text 8"]);
    return p;
  };

  it("Stop, the next question and Try again while earlier messages load: each does its own, and they come above", async () => {
    const p = await loaded();
    const slow = deferred();
    reads = () => slow.promise;
    void p.chat.older();
    server.hold = true;
    void p.chat.send("Q1");
    await after(100);
    void p.chat.stop();
    await after(100);
    expect(p.last().status).toBe("cancelled");
    server.hold = false;
    let n = 0;
    other = (r) => (r.path.endsWith("/runs") && !n++ ? Promise.resolve(refusal(500, "internal_error")) : undefined);
    void p.chat.send("Q2");
    await after(100);
    expect(p.last()).toMatchObject({ status: "failed", retryText: "Q2" });
    p.chat.retry(p.last());
    await after(1000);
    slow.done();
    await after(100);
    expect(texts(p)).toEqual([...history.map((m) => m.content), "Q1", "", "Q2", "Answer to Q2"]);
    expect(p.told("earlier")).toEqual([4]);
    expect(server.questions.map((q) => q.status)).toEqual(["cancelled", "completed"]);
  });

  it("earlier messages that come past the limit show by themselves, once, without another request at every scroll", async () => {
    const p = await loaded();
    reads = () => wait(90);
    const from = server.seen.length;
    void p.chat.older();
    for (let s = 0; s < 89; s++) {
      await after(1000);
      if (s < 69 || s > 70) void p.chat.older();
    }
    // Past the limit it is asked for again after a pause: one request more, its answer the first one's.
    expect(server.seen.slice(from).filter(isRead).length).toBeLessThanOrEqual(3);
    expect(p.told("earlier")).toEqual([]);
    await after(2000);
    expect(texts(p)).toEqual(history.map((m) => m.content));
    await after(5 * 60_000);
    expect(p.told("earlier")).toEqual([4]);
  });

  it("earlier messages past the limit, and nobody scrolls again: they show all the same; not in another conversation", async () => {
    for (const leaves of [false, true]) {
      const p = await loaded();
      reads = () => wait(90);
      void p.chat.older();
      await after(80_000);
      if (leaves) p.chat.reset(false);
      await after(20_000);
      expect(texts(p)).toEqual(leaves ? [] : history.map((m) => m.content));
    }
  });

  it("what another tab added shows also when its read comes past the limit; not once something was asked here", async () => {
    for (const asks of [false, true]) {
      const p = await loaded();
      reads = () => wait(90);
      added = [item("t1", "user", "Asked there"), item("t2", "assistant", "Answered there")];
      void p.chat.catchUp();
      await after(80_000);
      if (asks) void p.chat.send("Q1");
      await after(60_000);
      expect(texts(p).slice(4)).toEqual(asks ? ["Q1", "Answer to Q1"] : ["Asked there", "Answered there"]);
      server.questions = [];
    }
  });

  it("an answer stopped before its id was known is no new message", async () => {
    const p = await loaded();
    server.hold = true;
    void p.chat.send("Q1");
    await after(100);
    void p.chat.stop();
    await after(100);
    server.hold = false;
    void p.chat.send("Q2");
    await after(1000);
    const [q1, q2] = server.questions;
    added = [item(`u_${q1!.run}`, "user", "Q1"), item("s1", "assistant", "", "cancelled"), item(`u_${q2!.run}`, "user", "Q2"), item(`a_${q2!.run}`, "assistant", "Answer to Q2")];
    const before = [...p.chat.messages];
    const said = p.told("announce").length;
    await p.chat.catchUp();
    expect(p.chat.messages).toEqual(before);
    expect(p.told("announce")).toHaveLength(said);
  });

  /** Q1 taken, its stream lost for good; `named`: its answer had begun. */
  const lost = async (named: boolean) => {
    const p = await loaded();
    server.hold = true;
    let told = 0;
    other = (r) => (r.path.includes("/v1/runs/") && r.path.endsWith("/events") && (!named || told++) ? "lost" : undefined);
    void p.chat.send("Q1");
    await after(100);
    const q = server.questions[0]!;
    if (named) server.event(q.run, "message.started", { messageId: `a_${q.run}` });
    await after(RUN_MS * 2);
    expect(p.last()).toMatchObject({ role: "assistant", status: "failed", retryText: "Q1" });
    return { p, q };
  };
  for (const named of [false, true])
    it(`an answer given up while the page was hidden (${named ? "begun" : "not begun"}) is there when it is shown again: once, not asked anew`, async () => {
      const { p, q } = await lost(named);
      const asked = server.asked("/runs").length;
      q.status = "completed";
      added = [item(`u_${q.run}`, "user", "Q1"), item(`a_${q.run}`, "assistant", "The whole answer"), item("t1", "user", "Asked there")];
      await p.chat.catchUp();
      expect(texts(p).slice(4)).toEqual(["Q1", "The whole answer", "Asked there"]);
      expect(p.chat.messages[5]).toMatchObject({ status: "complete", error: null, retryText: undefined });
      expect(p.told("announce").some((x) => String(x).includes("The whole answer"))).toBe(true);
      expect(server.asked("/runs")).toHaveLength(asked);
    });

  it("given up here, still being written there: followed to its end; failed there too: Try again stays", async () => {
    for (const end of ["complete", "failed"] as const) {
      const { p, q } = await lost(false);
      const now = (status: Message["status"], content = "") => (added = [item(`u_${q.run}`, "user", "Q1"), item(`a_${q.run}`, "assistant", content, status)]);
      now(end === "failed" ? "failed" : "streaming");
      await p.chat.catchUp();
      expect(p.last().status).toBe(end === "failed" ? "failed" : "streaming");
      now(end, end === "failed" ? "" : "The whole answer");
      await after(10_000);
      expect(p.last()).toMatchObject(end === "failed" ? { status: "failed", retryText: "Q1" } : { status: "complete", content: "The whole answer" });
      p.chat.destroy();
      server = new Server();
      vi.stubGlobal("fetch", server.fetch);
    }
  });

  it("an answer that goes on by itself stays where the failed one stood: nothing is added or taken away, and only the end is followed", async () => {
    const p = await loaded();
    other = (r) => (r.path.endsWith("/runs") ? wait(90) : undefined);
    void p.chat.send("Q1");
    await after(ANSWER_MS + 1000);
    const failed = p.last();
    expect(failed.status).toBe("failed");
    await after(30_000);
    expect(p.last()).toBe(failed);
    expect(failed).toMatchObject({ content: "Answer to Q1", status: "complete", error: null });
    expect([p.told("added").length, p.told("removed").length, p.told("follow")]).toEqual([2, 0, [false, true]]);
    // The question has its id: what another tab adds after it is found.
    added = [item(p.chat.messages[4]!.id!, "user", "Q1"), item(failed.id!, "assistant", "Answer to Q1"), item("t1", "user", "Asked there")];
    await p.chat.catchUp();
    expect(texts(p).slice(4)).toEqual(["Q1", "Answer to Q1", "Asked there"]);
  });

  it("a question whose personal data was masked shows once after Try again", async () => {
    const p = await loaded();
    const masked = (q: { run: string }) => json({ run: { id: q.run, conversationId: "conv_9", status: "running", createdAt: NOW }, userMessage: item(`u_${q.run}`, "user", "My mail is [email]") }, 202);
    other = (r) => (r.path.endsWith("/runs") ? Promise.resolve().then(() => masked(server.questions[0]!)) : server.asked("/runs").length < 2 && r.path.endsWith("/events") && r.path.includes("/runs/") ? "lost" : undefined);
    void p.chat.send("My mail is a@example.com");
    await after(RUN_MS * 2);
    expect(p.last().status).toBe("failed");
    p.chat.retry(p.last());
    await after(1000);
    expect(texts(p).slice(4)).toEqual(["My mail is [email]", "Answer to My mail is a@example.com"]);
    expect(server.questions).toHaveLength(1);
  });
});

describe("the same text, also with its personal data masked by the server", () => {
  it.each([
    ["Hello", "Hello", true],
    ["Hello", "Hello.", false],
    ["[email]", "a@example.com", true],
    ["[email]", "", false],
    ["Write to [email] (soon)", "Write to a@example.com (soon)", true],
    ["Write to [email] (soon)", "Write to a@example.com (later)", false],
    ["Write to [email] (soon)", "Write to  (soon)", false],
    ["Write to [email].", "Call a@example.com.", false],
    ["[phone], [phone] or [email]", "061, 062 or a@example.com", true],
    ["[phone], [phone] or [email]", "061 or a@example.com", false],
    ["[phone][email]", "0a", true],
    ["[phone][email]", "0", false],
    ["[card] a [card] a", "1 a 2 a 3 a", true],
    ["[iban]\n[vat]\n[tax id]", "IT60\n012\nRSSMRA", true],
    ["(.*)[email]", "xx a@example.com", false],
    ["[name] writes", "Anna writes", false],
  ])("%j is %j: %s", (stored, sent, same) => {
    expect(sameText(stored, sent)).toBe(same);
  });

  it("takes no time on a long list of addresses that is not the same", () => {
    const sent = Array.from({ length: 400 }, (_, i) => `person${i}@example.com`).join("\n");
    const stored = sent.replace(/\S+/g, "[email]");
    const from = performance.now();
    expect(sameText(stored, sent)).toBe(true);
    expect(sameText(`${stored}\n[email]`, sent)).toBe(false);
    expect(sameText(`${stored}!`, sent)).toBe(false);
    expect(performance.now() - from).toBeLessThan(1000);
  });
});

// @vitest-environment happy-dom
// The question at the first close whether to keep the conversation on this device (features.keepAsk, 1.0.55): off by
// default; asked once per conversation, at a close by the visitor or New conversation, after a question and its answer;
// Yes keeps it as the menu does, No deletes it from this device only; never while a person is asked for or answers,
// once kept, with nothing exchanged, or for a signed-in user; a tab closed asks nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/app.js";
import { TAB_ASK_MS, TAB_SAYS_MS } from "../src/chat/human.js";
import { STRINGS } from "../src/i18n/index.js";
import { languageFile } from "./language-files.js";

type Json = Record<string, unknown>;
const OLD = "2025-11-20T10:39:00.000Z";
const IT = STRINGS.it;
const KEEP = { feedback: true, sources: true, history: true, storage: "session", keep: true, keepDays: 7 };
const ASK = { ...KEEP, keepAsk: true };
const KEPT_KEY = "m-ai-a:wgt_1:kept";
const ANSWER = "L'anagrafe è aperta dal lunedì al venerdì.";

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "", headers: new Headers(), json: async () => body, blob: async () => new Blob() }) as unknown as Response;

function sse(text: string): Response {
  const events: [string, Json][] = [
    ["message.started", { messageId: "msg_a" }],
    ["message.completed", { message: { id: "msg_a", conversationId: "conv_1", role: "assistant", content: text, citations: [], status: "complete", feedback: null, createdAt: OLD } }],
    ["run.completed", { usage: null }],
  ];
  const body = events.map(([type, data], i) => `id: ${i + 1}\nevent: ${type}\ndata: ${JSON.stringify({ seq: i + 1, runId: "run_1", ts: OLD, type, data })}\n\n`).join("");
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(body));
      c.close();
    },
  });
  return { ok: true, status: 200, headers: new Headers(), body: stream } as unknown as Response;
}

/** The site's widget paused from now on (its settings say so and no question is taken). */
let pausedNow = false;
/** The conversations the server lists for the session's identity (History). */
let listedIds: string[] = ["conv_1"];
/** The anonymous ids the server closed to a conversation (close-identity), and those ended (POST /v1/sessions/end). */
let closedIds: Record<string, string> = {};
let endedIds: string[] = [];
/** close-identity answers when this resolves (a late answer), else at once. */
let closeGate: Promise<void> | null = null;
/** The next answers to close-identity, in turn (0: no network; else a status), before it closes. */
let closeFails: number[] = [];
/** More of the public config (a person on call). */
let configExtra: Json = {};
/** The next answers to ending an id (POST /v1/sessions/end), in turn (0: no network; 503: the server busy; 409: a person was asked for, the id is closed to its conversation and ends later, as while a request waits); then it ends the id. */
let revokeFails: number[] = [];
/** A request for a person is answered when this resolves, else at once; `handoffFails`: refused (a server error). */
let handoffGate: Promise<void> | null = null;
let handoffFails = false;
/** The conversation as it is now (another tab, or the team), to every page that follows it. */
let update: (conv: Json) => void = () => {};
/** The messages of conv_1, when not a question and its answer. */
let messagesNow: Json[] | null = null;

/** The server; `conv`: more of conv_1 (a person asked for or answering); `theme`: more of the widget's look; `failing`: no answer comes. */
function server(features: Json, conv: Json = {}, theme: Json = {}, failing = false) {
  const sent: { method: string; path: string; body: unknown; anon: string }[] = [];
  const messages = messagesNow ?? [
    { id: "msg_u", conversationId: "conv_1", role: "user", content: "Orari dell'anagrafe", citations: [], status: "complete", feedback: null, createdAt: OLD },
    { id: "msg_a", conversationId: "conv_1", role: "assistant", content: ANSWER, citations: [], status: "complete", feedback: null, createdAt: OLD },
  ];
  const follows: ((frame: string) => void)[] = [];
  update = (now) => {
    conv = now;
    const data = { id: follows.length + 1, conversationId: "conv_1", ts: OLD, type: "conversation.updated", data: { conversation: one("conv_1", "Orari") } };
    for (const push of follows) push(`id: ${Date.now()}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const one = (id: string, title: string) => ({ id, title, createdAt: OLD, updatedAt: OLD, ...(id === "conv_1" ? conv : {}) });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const file = languageFile(path);
      if (file) return file;
      const method = init?.method ?? "GET";
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method, path, body, anon: String((init?.headers as Record<string, string> | undefined)?.authorization ?? "").replace("Bearer tok_", "") });
      if (path.endsWith("/config"))
        return json({
          widgetId: "wgt_1",
          assistant: { name: "Assistente", greeting: "Buongiorno", suggestions: ["Orari dell'anagrafe"], placeholder: null, disclaimer: "Risposte automatiche." },
          theme: { accentColor: "#0066cc", mode: "light", position: "bottom-right", radius: 16, resumeConversation: "continue", ...theme },
          defaultLocale: "it",
          features,
          protocolVersion: "1",
          ...(pausedNow ? { paused: { mode: "notice" } } : {}),
          ...configExtra,
        });
      const anon = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "").replace("Bearer tok_", "");
      if (path === "/v1/sessions") {
        const { anonymousId, userToken } = body as { anonymousId?: string; userToken?: string };
        if (anonymousId && endedIds.includes(anonymousId)) return json({ error: { code: "conflict", message: "ended", details: { reason: "identity_ended" } } }, 409);
        const subject = userToken ? { id: "user:42", kind: "user", name: "Maria" } : { id: `anon:${anonymousId}`, kind: "anonymous", name: null };
        return json({ token: `tok_${anonymousId ?? "u"}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject, ...(userToken ? {} : { closedTo: closedIds[anonymousId!] ?? null }) });
      }
      if (path === "/v1/conversations/conv_1/close-identity") {
        if (closeGate) await closeGate;
        const fail = closeFails.shift();
        if (fail === 0) throw new TypeError("offline");
        if (fail) return json({ error: { code: fail === 429 ? "rate_limited" : "internal_error", message: "no" } }, fail);
        if (listedIds.length !== 1 || listedIds[0] !== "conv_1") return json({ error: { code: "conflict", message: "others", details: { reason: "other_conversations" } } }, 409);
        closedIds[anon] = "conv_1";
        return json({ conversationId: "conv_1", until: new Date(Date.now() + 7 * 86_400_000).toISOString() });
      }
      if (path === "/v1/conversations/conv_1/handoff" && method === "POST") {
        if (handoffGate) await handoffGate;
        if (handoffFails) return json({ error: { code: "internal_error", message: "no" } }, 500);
        return json({ message: "Richiesta inoltrata.", url: null, requestedAt: OLD, expiresAt: null });
      }
      // The conversation's own events: open, nothing comes but what `update` tells.
      if (path === "/v1/conversations/conv_1/events")
        return { ok: true, status: 200, headers: new Headers(), body: new ReadableStream<Uint8Array>({ start: (c) => void follows.push((frame) => c.enqueue(new TextEncoder().encode(frame))) }) } as unknown as Response;
      if (path === "/v1/sessions/end") {
        const fail = revokeFails.shift() ?? (conv.handoffWaitingSince || conv.mode === "human" ? 409 : undefined);
        if (fail === 0) throw new TypeError("offline");
        if (fail === 409) {
          closedIds[(body as { anonymousId: string }).anonymousId] ??= "conv_1";
          return json({ error: { code: "conflict", message: "asked", details: { reason: "request_waiting" } } }, 409);
        }
        if (fail) return json({ error: { code: fail === 404 ? "not_found" : "internal_error", message: "no" } }, fail);
        const { anonymousId, conversationId } = body as { anonymousId: string; conversationId: string };
        if (conversationId !== "conv_1") return json({ error: { code: "not_found", message: "no" } }, 404);
        if (!endedIds.includes(anonymousId)) endedIds.push(anonymousId);
        return new Response(null, { status: 204 });
      }
      if (path === "/v1/conversations" && method === "POST" && closedIds[anon]) return json({ error: { code: "conflict", message: "closed", details: { reason: "identity_closed" } } }, 409);
      if (path === "/v1/conversations" && method === "POST") return json(one("conv_1", "Orari"));
      if (path === "/v1/conversations" && method === "GET") return json({ items: listedIds.map((id) => one(id, "Orari")), nextCursor: null });
      if (path === "/v1/conversations/conv_1" && method === "GET") return json(one("conv_1", "Orari"));
      if (path === "/v1/conversations/conv_1/messages" && method === "GET") return json({ items: messages, nextCursor: null });
      if (path === "/v1/conversations/conv_1/runs" && failing) return json({ error: { code: "invalid_request", message: "no" } }, 400);
      if (path === "/v1/conversations/conv_1/runs" && pausedNow) return json({ error: { code: "widget_paused", message: "paused" } }, 403);
      if (path === "/v1/conversations/conv_1/runs") {
        const { content } = body as { content: string };
        return json({ run: { id: "run_1", conversationId: "conv_1", status: "running", createdAt: OLD }, userMessage: { ...messages[0], content } });
      }
      if (path === "/v1/runs/run_1/events") return sse(ANSWER);
      return json({ error: { code: "not_found", message: "no" } }, 404);
    }),
  );
  return sent;
}

async function until(test: () => unknown, ms = 3000) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const mounted: { destroy(): void }[] = [];
/** `own`: embed options over the defaults; `withLauncher`: a launcher button, as the loader adds one. */
function mount(identify: (() => Promise<string>) | null = null, own: Json = {}, withLauncher = false) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  const handle = window.__mAiAMount!({
    options: { widgetId: "wgt_1", apiBase: "https://api.example", locale: "it", launcher: false, open: false, pageContext: false, ...own } as never,
    root,
    host,
    launcher: withLauncher ? root.appendChild(Object.assign(document.createElement("button"), { className: "ga-launcher" })) : null,
    emit: () => {},
    initial: { context: {}, identify },
    tools: new Map(),
  });
  mounted.push(handle);
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
  const $$ = (s: string) => [...root.querySelectorAll<HTMLElement>(s)];
  return { root, handle, $, $$ };
}
type W = ReturnType<typeof mount>;

const opened = (w: W) => w.$(".ga-panel")!.classList.contains("ga-open");
const card = (w: W) => w.$(".ga-keep-ask");
const closeBtn = (w: W) => w.$<HTMLButtonElement>("[data-role=close]")!;
const yes = (w: W) => card(w)!.querySelector<HTMLButtonElement>(".ga-btn-primary")!;
const no = (w: W) => card(w)!.querySelectorAll<HTMLButtonElement>(".ga-btn")[1]!;
const menuItem = (w: W, text: string) => {
  w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
  return w.$$("[role=menuitem]").find((b) => b.textContent === text)!;
};
/** Yes in the notice that asks before deleting (the menu's Delete conversation, a History row's bin). */
const confirmDelete = (w: W) => w.$$(".ga-banner-text button")[0]!.click();
/** The menu's Delete conversation, confirmed. */
const deleteChat = (w: W) => {
  menuItem(w, IT.clearChat).click();
  confirmDelete(w);
};
const kept = () => JSON.parse(window.localStorage.getItem(KEPT_KEY) ?? "[]") as { c: string }[];
const esc = (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
/** The phone's Back: the entry the chat added is gone. */
const back = () => {
  history.replaceState(null, "");
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
};
const phone = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 640px"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
const REAL = { localStorage: Object.getOwnPropertyDescriptor(window, "localStorage"), sessionStorage: Object.getOwnPropertyDescriptor(window, "sessionStorage") };
/** Writing `…key` into this browser's `kind` fails (full or blocked); read as before. */
const failing = (kind: keyof typeof REAL, key: string) => {
  const real = window[kind];
  const fake = {
    getItem: (k: string) => real.getItem(k),
    setItem: (k: string, v: string) => {
      if (String(k).endsWith(key)) throw new DOMException("full", "QuotaExceededError");
      real.setItem(k, v);
    },
    removeItem: (k: string) => real.removeItem(k),
    key: (i: number) => real.key(i),
    clear: () => real.clear(),
    get length() {
      return real.length;
    },
  };
  Object.defineProperty(window, kind, { configurable: true, get: () => fake });
};

async function ask(w: W) {
  w.handle.open();
  await until(() => w.$(".ga-suggestion"));
  w.$<HTMLButtonElement>(".ga-suggestion")!.click();
  await until(() => w.$(".ga-msg-assistant .ga-actions"));
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  pausedNow = false;
  listedIds = ["conv_1"];
  closedIds = {};
  endedIds = [];
  closeGate = null;
  closeFails = [];
  configExtra = {};
  revokeFails = [];
  handoffGate = null;
  handoffFails = false;
  messagesNow = null;
});

afterEach(() => {
  for (const h of mounted.splice(0)) h.destroy();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  for (const [k, d] of Object.entries(REAL)) if (d) Object.defineProperty(window, k, d);
});

describe("the question at the first close whether to keep the conversation (keepAsk)", () => {
  /** The close button, and the card once the server has counted the identity's conversations. */
  const closeAsks = async (w: W) => {
    closeBtn(w).click();
    await until(() => card(w));
  };
  const closed = (w: W) => until(() => !opened(w));
  const keepItem = async (w: W) => {
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    await until(() => !w.$("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!.hidden);
    return w.$("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!;
  };
  const sessions = (sent: { path: string; body: unknown }[]) => sent.filter((r) => r.path === "/v1/sessions").map((r) => (r.body as { anonymousId?: string }).anonymousId);

  it("off by default: the close button closes, with keeping offered in the menu", async () => {
    server(KEEP);
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("on: the first close asks in the panel, on this device, with the site's line, the own-device line and the privacy notice; Yes keeps it and closes", async () => {
    server(ASK, {}, { privacyUrl: "https://example.org/privacy" });
    const w = mount();
    await ask(w);
    await closeAsks(w);
    // The panel stays, with the card above the input; the conversation is still on screen behind it.
    expect(opened(w)).toBe(true);
    const c = card(w)!;
    expect(c.getAttribute("role")).toBe("group");
    expect(c.querySelector("#ga-keep-q")!.textContent).toBe(IT.keepAsk.replace("{n}", "7"));
    expect(IT.keepAsk).toContain("su questo dispositivo");
    // The link says it opens in a new tab, to screen readers (after its name).
    expect(c.querySelector("#ga-keep-d")!.textContent!.startsWith(`${IT.keepAskWho} ${IT.keepAskOwn} ${IT.keepServer} ${IT.privacy}`)).toBe(true);
    expect(c.querySelector<HTMLAnchorElement>("a")!.href).toBe("https://example.org/privacy");
    expect(yes(w).textContent).toBe(IT.keepAskYes);
    expect(no(w).textContent).toBe(IT.keepAskNo);
    // The question first, read with its line; not an answer.
    expect(w.root.activeElement).toBe(c);
    expect(yes(w).getAttribute("aria-describedby")).toBe("ga-keep-d");
    expect(w.$(".ga-msg-assistant")).not.toBeNull();
    expect(kept()).toEqual([]);

    yes(w).click();
    await closed(w);
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
    expect(card(w)).toBeNull();
    // Kept: the next open shows it and the next close asks nothing.
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("each conversation is kept on its own: owned with another one (as the server lists them), nothing is asked nor offered in the menu", async () => {
    server(ASK);
    listedIds = ["conv_1", "conv_0"];
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    await closed(w);
    expect(card(w)).toBeNull();
    expect(kept()).toEqual([]);
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!.hidden).toBe(true);
  });

  it("Yes counts again when it writes: owned with another one meanwhile, not kept, said, and the card stays", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    await closeAsks(w);
    listedIds = ["conv_1", "conv_0"];
    yes(w).click();
    await until(() => w.$(".ga-banner"));
    expect(w.$(".ga-banner")!.textContent).toContain(IT.errorGeneric);
    expect(card(w)).not.toBeNull();
    expect(kept()).toEqual([]);
    expect(opened(w)).toBe(true);
    // Pressed again once the other one is gone: kept.
    listedIds = ["conv_1"];
    yes(w).click();
    await until(() => !opened(w));
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
  });

  it("the site's own texts, where it set them: the question with its days, the line, the buttons; the server's line always", async () => {
    server(ASK, {}, { keepAskQuestion: "Teniamo la chat per {n} giorni?", keepAskText: "Solo sul tuo telefono.", keepAskYes: "Tienila", keepAskNo: "Lascia" });
    const w = mount();
    await ask(w);
    await closeAsks(w);
    expect(w.$("#ga-keep-q")!.textContent).toBe("Teniamo la chat per 7 giorni?");
    expect(w.$("#ga-keep-d")!.textContent).toBe(`Solo sul tuo telefono. ${IT.keepServer}`);
    expect(yes(w).textContent).toBe("Tienila");
    expect(no(w).textContent).toBe("Lascia");
  });

  it("the menu's Keep counts again when it writes: owned with another one meanwhile, not kept, said", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    const item = await keepItem(w);
    listedIds = ["conv_1", "conv_0"];
    item.click();
    await until(() => w.$(".ga-banner"));
    expect(w.$(".ga-banner")!.textContent).toContain(IT.errorGeneric);
    expect(kept()).toEqual([]);
  });

  it("each conversation is kept on its own: the next one starts under a new anonymous id, and the kept one keeps its own", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    menuItem(w, IT.newChat).click();
    await until(() => card(w));
    yes(w).click();
    await until(() => !card(w));
    const [first] = kept();
    expect(first!.c).toBe("conv_1");
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    const ids = sessions(sent);
    expect(ids.at(-1)).toBeTruthy();
    expect(ids.at(-1)).not.toBe(first!.a);
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).not.toBe(first!.a);
    // The visitor's own choices stay with the new id; the kept record is unchanged.
    expect(kept()).toEqual([first]);
  });

  it("a tab that took up the kept conversation starts the next one under a new id, before its first message", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    await closeAsks(w);
    yes(w).click();
    await closed(w);
    const [k] = kept();
    w.handle.destroy();
    // A new tab: it takes up the kept conversation, with its id.
    window.sessionStorage.clear();
    sent.length = 0;
    server(ASK);
    const next = mount();
    next.handle.open();
    await until(() => next.$(".ga-msg-assistant"));
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBe(k!.a);
    menuItem(next, IT.newChat).click();
    await until(() => next.$(".ga-suggestion"));
    next.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => next.$(".ga-msg-assistant .ga-actions"));
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).not.toBe(k!.a);
  });

  it("one conversation kept at a time: keeping another says it replaces the earlier one, which goes", async () => {
    server(ASK);
    // This device keeps an earlier conversation; this tab has its own visitor already.
    const t = Date.now();
    window.localStorage.setItem(KEPT_KEY, JSON.stringify([{ c: "conv_0", a: "b".repeat(24), w: "a-earlier", t, u: t + 7 * 86_400_000, v: 2 }]));
    window.sessionStorage.setItem("m-ai-a:wgt_1:anon", "c".repeat(24));
    const w = mount();
    await ask(w);
    await closeAsks(w);
    expect(card(w)!.querySelector("#ga-keep-d")!.textContent).toContain(IT.keepAskReplaces);
    yes(w).click();
    await closed(w);
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
  });

  it("No deletes it from this device only (as Delete conversation): not kept, not in History here, a new chat, nothing deleted on the server", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    await closeAsks(w);
    window.sessionStorage.setItem("m-ai-a:wgt_1:lang", "it");
    no(w).click();
    expect(opened(w)).toBe(false);
    expect(kept()).toEqual([]);
    // At once, before any new conversation: the conversation's visitor id, its session and identity tag go; the
    // visitor's language stays.
    for (const k of ["anon", "session", "who", "conversation", "hidden"]) expect(window.sessionStorage.getItem(`m-ai-a:wgt_1:${k}`), k).toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:lang")).toBe("it");
    expect(sent.some((r) => r.method === "DELETE")).toBe(false);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-msg-assistant")).toBeNull();
  });

  for (const how of ["No", "Delete conversation"] as const)
    it(`${how}: the words not sent go too, so the next person sees none of them`, async () => {
      server(ASK);
      const w = mount();
      await ask(w);
      const input = w.$<HTMLTextAreaElement>(".ga-input")!;
      input.value = "Via Roma 1, codice fiscale RSSMRA80A01H501U";
      input.dispatchEvent(new Event("input"));
      if (how === "No") {
        await closeAsks(w);
        no(w).click();
        w.handle.open();
        await until(() => w.$(".ga-suggestion"));
      } else deleteChat(w);
      expect(w.$<HTMLTextAreaElement>(".ga-input")!.value).toBe("");
    });

  it("asked once per conversation: closing again without choosing closes, and later closes ask nothing, also after a reload", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    await closeAsks(w);
    closeBtn(w).click();
    expect(opened(w)).toBe(false);
    expect(card(w)).toBeNull();
    expect(kept()).toEqual([]);
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
    w.handle.destroy();

    // The same tab, another page: still asked.
    server(ASK);
    const again = mount();
    again.handle.open();
    await until(() => again.$(".ga-msg-assistant"));
    closeBtn(again).click();
    expect(card(again)).toBeNull();
    expect(opened(again)).toBe(false);
  });

  it("pressed again while the server counts: goes on, nothing asked", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    closeBtn(w).click();
    expect(opened(w)).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(card(w)).toBeNull();
  });

  it("Escape is a close by the visitor too; Escape on the card closes without choosing", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    esc(w.$(".ga-input")!);
    await until(() => card(w));
    expect(opened(w)).toBe(true);
    esc(yes(w));
    expect(opened(w)).toBe(false);
    expect(kept()).toEqual([]);
  });

  it("the launcher's press is a close by the visitor too; the page's own close() asks nothing", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    w.handle.toggle();
    await until(() => card(w));
    expect(opened(w)).toBe(true);
    w.handle.close();
    expect(opened(w)).toBe(false);
    expect(card(w)).toBeNull();
  });

  it("New conversation asks too; Yes keeps it and starts a new one", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    menuItem(w, IT.newChat).click();
    await until(() => card(w));
    expect(opened(w)).toBe(true);
    yes(w).click();
    await until(() => w.$(".ga-suggestion") && !card(w));
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
    expect(opened(w)).toBe(true);
    expect(w.$(".ga-msg-assistant")).toBeNull();
  });

  it("New conversation, No: deleted from this device and a new one, the panel stays open", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    menuItem(w, IT.newChat).click();
    await until(() => card(w));
    no(w).click();
    expect(opened(w)).toBe(true);
    expect(kept()).toEqual([]);
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBeNull();
    await until(() => w.$(".ga-suggestion"));
  });

  it("a question sent instead of an answer: the card goes and is not asked again", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    menuItem(w, IT.newChat).click();
    await until(() => card(w));
    // The visitor goes on in the same conversation.
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.focus();
    input.value = "E il sabato?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => card(w) === null);
    await until(() => w.$$(".ga-msg-assistant").length === 2 && w.$$(".ga-msg-assistant .ga-actions").length === 2);
    closeBtn(w).click();
    expect(opened(w)).toBe(false);
  });

  it("a question without its answer (the answer failed): not asked", async () => {
    server(ASK, {}, {}, true);
    const w = mount();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-error"), 8000);
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("nothing exchanged: not asked", async () => {
    server(ASK);
    const w = mount();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("already kept from the menu: not asked", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => kept().length === 1);
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  for (const [name, conv] of [
    ["a request for a person waits", { handoffRequestedAt: OLD, handoffWaitingSince: OLD, handoffExpiresAt: new Date(Date.now() + 600_000).toISOString(), mode: "assistant" }],
    ["a person answers", { handoffRequestedAt: OLD, handoffWaitingSince: null, mode: "human", agentName: "Laura" }],
  ] as const)
    it(`never while ${name}: the visitor must find the reply again`, async () => {
      server(ASK, conv);
      window.sessionStorage.setItem("m-ai-a:wgt_1:anon", "a".repeat(24));
      window.sessionStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
      const w = mount();
      w.handle.open();
      await until(() => w.$(".ga-msg-assistant"));
      closeBtn(w).click();
      expect(card(w)).toBeNull();
      expect(opened(w)).toBe(false);
    });

  describe("a request left while nobody could answer (1.0.56)", () => {
    const LEFT = { handoffRequestedAt: OLD, handoffWaitingSince: OLD, handoffExpiresAt: null, mode: "assistant" };
    const waits = async (conv: Json) => {
      const sent = server(ASK, conv);
      window.sessionStorage.setItem("m-ai-a:wgt_1:anon", "a".repeat(24));
      window.sessionStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
      const w = mount();
      w.handle.open();
      await until(() => w.$(".ga-msg-assistant") && !w.$(".ga-wait")!.hidden);
      expect(w.$(".ga-wait-text")!.textContent).toBe(IT.requestLeft);
      return { w, sent };
    };
    const cancelled = (sent: { method: string; path: string }[]) => sent.filter((r) => r.method === "DELETE" || /\/(end|cancel)$/.test(r.path));
    const A = "a".repeat(24);

    it("the close asks, as the reply comes into this conversation, and says that neither answer cancels the request; Yes keeps it", async () => {
      const { w, sent } = await waits(LEFT);
      await closeAsks(w);
      // Last: the sentences before them speak of the conversation by a pronoun («Chi usa questo browser potrà riaprirla»).
      expect(w.$("#ga-keep-d")!.textContent).toBe(`${IT.keepAskWho} ${IT.keepAskOwn} ${IT.keepServer} ${IT.keepAskLeft} ${IT.keepAskTab}`);
      yes(w).click();
      await closed(w);
      expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
      expect(cancelled(sent)).toEqual([]);
    });

    it("No closes and leaves the request and the conversation as they are: the reply still comes here in this tab, and the server ends the id after its days (closed to the conversation)", async () => {
      const { w, sent } = await waits(LEFT);
      await closeAsks(w);
      no(w).click();
      await closed(w);
      expect(kept()).toEqual([]);
      await until(() => closedIds[A]);
      await new Promise((r) => setTimeout(r, 50));
      expect(closedIds).toEqual({ [A]: "conv_1" });
      expect(kept()).toEqual([]);
      expect(w.$(".ga-banner")).toBeNull();
      expect(cancelled(sent)).toEqual([]);
      expect(window.sessionStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
      w.handle.open();
      await until(() => w.$(".ga-msg-assistant"));
      expect(card(w)).toBeNull();
      expect(w.$(".ga-wait")!.hidden).toBe(false);
      // Asked once.
      closeBtn(w).click();
      expect(card(w)).toBeNull();
      expect(opened(w)).toBe(false);
    });

    it("New conversation, No: a new one, and the request stays with the team", async () => {
      const { w, sent } = await waits(LEFT);
      menuItem(w, IT.newChat).click();
      await until(() => card(w));
      no(w).click();
      await until(() => !w.$(".ga-msg-assistant"));
      expect(card(w)).toBeNull();
      expect(opened(w)).toBe(true);
      await until(() => closedIds[A]);
      expect(cancelled(sent)).toEqual([]);
      // The next question under a new id: the one closed is not asked to start another.
      await ask(w);
      const next = window.sessionStorage.getItem("m-ai-a:wgt_1:anon");
      expect(next).not.toBe(A);
      expect(sent.filter((r) => r.path === "/v1/conversations" && r.method === "POST").map((r) => r.anon)).toEqual([next]);
    });

    it("New conversation, No with no network or the server busy: told again, also once the tab went on, and the next question is under a new id at once", async () => {
      const { w, sent } = await waits(LEFT);
      closeFails = [0, 503];
      menuItem(w, IT.newChat).click();
      await until(() => card(w));
      no(w).click();
      await until(() => !w.$(".ga-msg-assistant"));
      await ask(w);
      const next = window.sessionStorage.getItem("m-ai-a:wgt_1:anon");
      expect(next).not.toBe(A);
      expect(sent.filter((r) => r.path === "/v1/conversations" && r.method === "POST").map((r) => r.anon)).toEqual([next]);
      await until(() => closedIds[A], 6000);
      expect(closedIds).toEqual({ [A]: "conv_1" });
      expect(sent.filter((r) => r.path.endsWith("/close-identity")).map((r) => r.anon)).toEqual([A, A, A]);
      expect(kept()).toEqual([]);
    });

    it("No refused for good (the id has other conversations): told once", async () => {
      const { w, sent } = await waits(LEFT);
      closeFails = [409, 409];
      await closeAsks(w);
      no(w).click();
      await closed(w);
      await until(() => closeFails.length === 1);
      await new Promise((r) => setTimeout(r, 700));
      expect(sent.filter((r) => r.path.endsWith("/close-identity"))).toHaveLength(1);
      expect(w.$(".ga-banner")).toBeNull();
    });

    it("with a contact left with it, the reply goes there: nothing about where it can be read", async () => {
      const sent = server(ASK, { ...LEFT, handoffContactLeft: true });
      window.sessionStorage.setItem("m-ai-a:wgt_1:anon", "a".repeat(24));
      window.sessionStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
      const w = mount();
      w.handle.open();
      await until(() => w.$(".ga-msg-assistant"));
      await closeAsks(w);
      expect(w.$("#ga-keep-d")!.textContent).toBe(`${IT.keepAskWho} ${IT.keepAskOwn} ${IT.keepServer} ${IT.keepAskLeft}`);
      no(w).click();
      await closed(w);
      expect(cancelled(sent)).toEqual([]);
    });

    it("a request with nothing answered before it: the close asks too", async () => {
      messagesNow = [];
      server(ASK, LEFT);
      window.sessionStorage.setItem("m-ai-a:wgt_1:anon", "a".repeat(24));
      window.sessionStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
      const w = mount();
      w.handle.open();
      await until(() => !w.$(".ga-wait")!.hidden);
      expect(w.$(".ga-msg-assistant .ga-actions")).toBeNull();
      await closeAsks(w);
    });

    describe("what another tab of the conversation does while the card asks", () => {
      const ENDED = { handoffRequestedAt: OLD, handoffWaitingSince: null, handoffExpiresAt: null, handoffEndedAt: OLD, mode: "assistant" };
      const says = (w: W, sentence: string) => card(w)!.textContent!.includes(sentence);
      /** An answered conversation, its close asking, followed by this page. */
      const asking = async () => {
        const sent = server(ASK);
        const w = mount();
        await ask(w);
        await closeAsks(w);
        await until(() => sent.some((r) => r.path.endsWith("/conv_1/events")));
        expect(says(w, IT.keepAskLeft)).toBe(false);
        return { w, sent };
      };
      const ended = (sent: { path: string; body: unknown }[]) => sent.filter((r) => r.path === "/v1/sessions/end");
      const inTab = () => window.sessionStorage.getItem("m-ai-a:wgt_1:conversation");

      it("it leaves a request: the card says it stays, and No leaves the request and the conversation as they are, the id closed to it for the days", async () => {
        const { w, sent } = await asking();
        const c = card(w);
        update(LEFT);
        await until(() => says(w, IT.keepAskLeft));
        expect(card(w)).toBe(c);
        expect(says(w, IT.keepAskTab)).toBe(true);
        no(w).click();
        await closed(w);
        await until(() => Object.keys(closedIds).length);
        await new Promise((r) => setTimeout(r, 50));
        expect(ended(sent)).toEqual([]);
        expect(inTab()).toBe("conv_1");
        // Its reply comes here too.
        w.handle.open();
        await until(() => !w.$(".ga-wait")!.hidden);
      });

      it("it leaves a request and then a contact: the card says where the reply can be read, then no more", async () => {
        const { w } = await asking();
        update(LEFT);
        await until(() => says(w, IT.keepAskTab));
        update({ ...LEFT, handoffContactLeft: true });
        await until(() => !says(w, IT.keepAskTab));
        expect(says(w, IT.keepAskLeft)).toBe(true);
      });

      it("it leaves a request, then Yes here: kept", async () => {
        const { w } = await asking();
        update(LEFT);
        await until(() => says(w, IT.keepAskLeft));
        yes(w).click();
        await closed(w);
        expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
      });

      it("it leaves a request and keeps the conversation: No here takes nothing of it away", async () => {
        const { w, sent } = await asking();
        update(LEFT);
        await until(() => says(w, IT.keepAskLeft));
        const t = Date.now();
        const record = JSON.stringify([{ c: "conv_1", a: window.sessionStorage.getItem("m-ai-a:wgt_1:anon"), w: window.sessionStorage.getItem("m-ai-a:wgt_1:who"), t, u: t + 86_400_000, v: 2 }]);
        window.localStorage.setItem(KEPT_KEY, record);
        window.dispatchEvent(new StorageEvent("storage", { key: KEPT_KEY, oldValue: null, newValue: record }));
        no(w).click();
        await closed(w);
        await until(() => Object.keys(closedIds).length);
        await new Promise((r) => setTimeout(r, 50));
        expect(window.localStorage.getItem(KEPT_KEY)).toBe(record);
        expect(ended(sent)).toEqual([]);
      });

      for (const how of ["cancelled", "resolved"])
        it(`the request left is ${how} there: the card says nothing of it any more, and No deletes the conversation from this device`, async () => {
          const { w, sent } = await waits(LEFT);
          await closeAsks(w);
          expect(says(w, IT.keepAskLeft)).toBe(true);
          update({ ...ENDED, handoffEnded: how });
          await until(() => card(w) && !says(w, IT.keepAskLeft));
          expect(says(w, IT.keepAskTab)).toBe(false);
          no(w).click();
          await closed(w);
          expect(inTab()).toBeNull();
          await until(() => ended(sent).length === 1);
        });

      for (const [what, conv] of [
        ["asks for a person who is waited for", { ...LEFT, handoffExpiresAt: new Date(Date.now() + 600_000).toISOString() }],
        ["left a request a person takes up", { handoffRequestedAt: OLD, handoffWaitingSince: null, handoffExpiresAt: null, mode: "human", agentName: "Laura" }],
      ] as const)
        it(`it ${what}: the card goes`, async () => {
          const { w, sent } = await asking();
          update(conv);
          await until(() => !card(w));
          expect(opened(w)).toBe(true);
          expect(ended(sent)).toEqual([]);
        });

      describe("the tab that asks says so, before the server's word comes here", () => {
        let there: BroadcastChannel | undefined;
        /** Another tab asks for a person in conversation `id`; heard here by the time this resolves. */
        const asks = async (id: string) => {
          there ??= new BroadcastChannel("m-ai-a:wgt_1:tabs");
          there.postMessage({ p: id });
          await new Promise((r) => setTimeout(r, 50));
        };
        afterEach(() => {
          there?.close();
          there = undefined;
          vi.useRealTimers();
        });
        const asked = (sent: { method: string; path: string }[]) => sent.filter((r) => r.method === "GET" && r.path === "/v1/conversations/conv_1").length;
        const line = (w: W) => [says(w, IT.keepAskLeft), says(w, IT.keepAskTab)];
        /** The wait's timers go on with the clock, and by hand (vi.advanceTimersByTimeAsync). */
        const clock = () => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"], shouldAdvanceTime: true });
        /** The words of a tab whose request is on its way for `ms` more. */
        const goesOn = async (ms: number) => {
          for (let t = 0; t < ms; t += TAB_SAYS_MS) {
            await vi.advanceTimersByTimeAsync(TAB_SAYS_MS);
            await asks("conv_1");
          }
        };

        it("its request is longer on its way than the server is asked after: nothing is asked, the card goes on saying it stays, and No ends nothing", async () => {
          const { w, sent } = await asking();
          clock();
          await asks("conv_1");
          await goesOn(2 * TAB_ASK_MS);
          expect([asked(sent), ...line(w)]).toEqual([0, true, true]);
          no(w).click();
          await closed(w);
          await new Promise((r) => setTimeout(r, 50));
          expect(ended(sent)).toEqual([]);
          expect(inTab()).toBe("conv_1");
        });

        it("two duplicates ask and one is refused: the other's word stands until it is answered too", async () => {
          const { w, sent } = await asking();
          clock();
          // The refused one says nothing more; the other goes on.
          await asks("conv_1");
          await asks("conv_1");
          await goesOn(2 * TAB_ASK_MS);
          expect([asked(sent), ...line(w)]).toEqual([0, true, true]);
          await vi.advanceTimersByTimeAsync(TAB_ASK_MS);
          await until(() => !says(w, IT.keepAskLeft));
          expect(asked(sent)).toBe(1);
        });

        it("a third tab asks in its own conversation: the word about this one stands, and is still checked with the server", async () => {
          const { w, sent } = await asking();
          clock();
          await asks("conv_1");
          await asks("conv_2");
          expect(line(w)).toEqual([true, true]);
          await vi.advanceTimersByTimeAsync(TAB_ASK_MS);
          await until(() => !says(w, IT.keepAskLeft));
          expect(asked(sent)).toBe(1);
        });

        it("the server does not answer when asked: it is asked again, and once it says there is none, No deletes again", async () => {
          const { w, sent } = await asking();
          const real = globalThis.fetch;
          let down = 0;
          vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
            if ((init?.method ?? "GET") === "GET" && new URL(url).pathname === "/v1/conversations/conv_1" && !down++) throw new TypeError("offline");
            return real(url, init);
          });
          clock();
          await asks("conv_1");
          await vi.advanceTimersByTimeAsync(TAB_ASK_MS);
          await until(() => down);
          await new Promise((r) => setTimeout(r, 50));
          expect(line(w)).toEqual([true, true]);
          await vi.advanceTimersByTimeAsync(TAB_ASK_MS);
          await until(() => !says(w, IT.keepAskLeft));
          no(w).click();
          await closed(w);
          expect(inTab()).toBeNull();
          await until(() => ended(sent).length === 1);
        });

        it("its request fails there but reached the server: No ends nothing", async () => {
          const { w } = await asking();
          await asks("conv_1");
          const sent = server(ASK, LEFT);
          clock();
          await asks("conv_1");
          await vi.advanceTimersByTimeAsync(TAB_ASK_MS);
          await until(() => !w.$(".ga-wait")!.hidden);
          expect(line(w)).toEqual([true, true]);
          no(w).click();
          await closed(w);
          await new Promise((r) => setTimeout(r, 50));
          expect(ended(sent)).toEqual([]);
          expect(inTab()).toBe("conv_1");
        });

        it("its request fails, then is made again before the server answers here: that answer is too old, and No ends nothing", async () => {
          const { w, sent } = await asking();
          let answer!: () => void;
          const held = new Promise<void>((r) => (answer = r));
          const real = globalThis.fetch;
          let reads = 0;
          vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
            const r = await real(url, init);
            if ((init?.method ?? "GET") === "GET" && new URL(url).pathname === "/v1/conversations/conv_1") {
              reads++;
              await held;
            }
            return r;
          });
          clock();
          await asks("conv_1");
          await vi.advanceTimersByTimeAsync(TAB_ASK_MS);
          await until(() => reads === 1);
          await asks("conv_1");
          answer();
          await new Promise((r) => setTimeout(r, 50));
          expect(line(w)).toEqual([true, true]);
          no(w).click();
          await closed(w);
          await new Promise((r) => setTimeout(r, 50));
          expect(ended(sent)).toEqual([]);
          expect(inTab()).toBe("conv_1");
        });

        it("no more word of it comes (it failed, or that tab was closed): the server is asked after a while, and No deletes again", async () => {
          const { w, sent } = await asking();
          clock();
          await asks("conv_1");
          await vi.advanceTimersByTimeAsync(TAB_ASK_MS - 1000);
          expect([asked(sent), says(w, IT.keepAskLeft)]).toEqual([0, true]);
          await vi.advanceTimersByTimeAsync(1000);
          await until(() => !says(w, IT.keepAskLeft));
          expect(asked(sent)).toBe(1);
          no(w).click();
          await closed(w);
          await until(() => ended(sent).length === 1);
        });

        it("No ends nothing: the conversation and its id stay, also here; the id is closed to the conversation, so it ends with its days", async () => {
          const { w, sent } = await asking();
          await asks("conv_1");
          no(w).click();
          await closed(w);
          await until(() => Object.keys(closedIds).length);
          await new Promise((r) => setTimeout(r, 50));
          expect(closedIds).toEqual({ [window.sessionStorage.getItem("m-ai-a:wgt_1:anon")!]: "conv_1" });
          expect(ended(sent)).toEqual([]);
          expect(kept()).toEqual([]);
          expect(inTab()).toBe("conv_1");
          w.handle.open();
          update(LEFT);
          await until(() => !w.$(".ga-wait")!.hidden);
        });

        it("Yes keeps it", async () => {
          const { w } = await asking();
          await asks("conv_1");
          yes(w).click();
          await closed(w);
          expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
        });

        it("then the server says it was cancelled: No deletes the conversation from this device", async () => {
          const { w, sent } = await asking();
          await asks("conv_1");
          update({ ...ENDED, handoffEnded: "cancelled" });
          await new Promise((r) => setTimeout(r, 50));
          no(w).click();
          await closed(w);
          expect(inTab()).toBeNull();
          await until(() => ended(sent).length === 1);
        });

        it("in another conversation: No deletes this one", async () => {
          const { w, sent } = await asking();
          await asks("conv_2");
          no(w).click();
          await closed(w);
          expect(inTab()).toBeNull();
          await until(() => ended(sent).length === 1);
        });
      });

      it("a request made here is told to the other tabs, as it leaves and again while it is on its way, no more once it failed", async () => {
        configExtra = { handoff: { enabled: true, url: null, label: null } };
        server(ASK);
        const heard: unknown[] = [];
        handoffFails = true;
        const there = new BroadcastChannel("m-ai-a:wgt_1:tabs");
        // The question asked first is told too (`n`).
        there.onmessage = (e: MessageEvent<{ n?: string }>) => void (e.data.n || heard.push(e.data));
        let answer!: () => void;
        handoffGate = new Promise<void>((r) => (answer = r));
        const w = mount();
        await ask(w);
        w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
        await until(() => heard.length);
        expect(heard).toEqual([{ p: "conv_1" }]);
        // Also once the visitor started a new chat here: it is that conversation's.
        menuItem(w, IT.newChat).click();
        await until(() => inTab() === null);
        await until(() => heard.length > 1, TAB_SAYS_MS + 1000);
        expect(heard[1]).toEqual({ p: "conv_1" });
        answer();
        // Refused: silent from now on, so the others ask the server.
        await new Promise((r) => setTimeout(r, TAB_SAYS_MS + 200));
        expect(heard).toHaveLength(2);
        there.close();
      }, 12_000);
    });

    it("asked from this page while the card asks, in vain after No: nothing ends now, the conversation stays, its id closed to it for the days", async () => {
      configExtra = { handoff: { enabled: true, url: null, label: null } };
      handoffFails = true;
      let answer!: () => void;
      handoffGate = new Promise<void>((r) => (answer = r));
      const sent = server(ASK);
      const w = mount();
      await ask(w);
      await closeAsks(w);
      w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
      await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
      no(w).click();
      await closed(w);
      answer();
      await new Promise((r) => setTimeout(r, 50));
      expect(sent.filter((r) => r.path === "/v1/sessions/end")).toEqual([]);
      expect([closedIds, kept()]).toEqual([{ [window.sessionStorage.getItem("m-ai-a:wgt_1:anon")!]: "conv_1" }, []]);
      expect(window.sessionStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
    });

    it("New conversation, then a request from this page still on its way: No leaves the conversation on screen, where it comes", async () => {
      configExtra = { handoff: { enabled: true, url: null, label: null } };
      let answer!: () => void;
      handoffGate = new Promise<void>((r) => (answer = r));
      const sent = server(ASK);
      const w = mount();
      await ask(w);
      menuItem(w, IT.newChat).click();
      await until(() => card(w));
      w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
      await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
      no(w).click();
      expect(card(w)).toBeNull();
      answer();
      await until(() => !w.$(".ga-wait")!.hidden);
      expect(w.$(".ga-msg-assistant")).not.toBeNull();
      expect(window.sessionStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
      expect([Object.values(closedIds), endedIds, kept()]).toEqual([["conv_1"], [], []]);
    });

    it("left from this page while the card asks: the card stays and says so, and Yes keeps the conversation", async () => {
      configExtra = { handoff: { enabled: true, url: null, label: null } };
      const sent = server(ASK);
      const w = mount();
      await ask(w);
      await closeAsks(w);
      w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
      await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
      await until(() => card(w)?.textContent!.includes(IT.keepAskTab));
      yes(w).click();
      await closed(w);
      expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
    });
  });

  it("a signed-in user is not asked: keeping is not offered, the conversations follow the account", async () => {
    server(ASK);
    const w = mount(async () => "user-token");
    await ask(w);
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("1 day: the question in the singular", async () => {
    server({ ...ASK, keepDays: 1 });
    const w = mount();
    await ask(w);
    await closeAsks(w);
    expect(card(w)!.querySelector("#ga-keep-q")!.textContent).toBe(IT.keepAskOne);
  });

  it("a tab or browser closed asks nothing: no leave-the-page dialog (pagehide only ends the page's runs, controller.ts)", async () => {
    const add = vi.spyOn(window, "addEventListener");
    server(ASK);
    const w = mount();
    await ask(w);
    await closeAsks(w);
    expect(add.mock.calls.some(([type]) => type === "beforeunload" || type === "unload")).toBe(false);
    add.mockRestore();
  });

  it("the page left with the chat open and nothing chosen: the server is asked nothing, no question, nothing kept on the device", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    const before = sent.length;
    window.dispatchEvent(new Event("pagehide"));
    await new Promise((r) => setTimeout(r, 50));
    expect(sent.slice(before)).toEqual([]);
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(true);
    expect(kept()).toEqual([]);
  });

  for (const choice of ["yes", "no", "escape"] as const)
    it(`keyboard: ${choice} on the card closes the chat with the focus back on the launcher`, async () => {
      server(ASK);
      const w = mount(null, {}, true);
      await ask(w);
      esc(w.$(".ga-input")!);
      await until(() => card(w));
      expect(w.root.activeElement).toBe(card(w));
      if (choice === "yes") yes(w).click();
      else if (choice === "no") no(w).click();
      else esc(yes(w));
      await closed(w);
      expect(card(w)).toBeNull();
      expect(w.root.activeElement).toBe(w.$(".ga-launcher"));
    });

  it("the asked record cannot be written (storage full): asked once all the same in this page", async () => {
    server(ASK);
    failing("sessionStorage", ":asked");
    const w = mount();
    await ask(w);
    await closeAsks(w);
    closeBtn(w).click();
    expect(opened(w)).toBe(false);
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("Yes cannot keep it (storage full): said, the card stays with the focus on Yes; the chat stays open", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    await closeAsks(w);
    failing("localStorage", ":kept");
    yes(w).click();
    await until(() => w.$(".ga-banner"));
    expect(w.$(".ga-banner")!.textContent).toContain(IT.errorGeneric);
    expect(card(w)).not.toBeNull();
    expect(w.root.activeElement).toBe(yes(w));
    expect(opened(w)).toBe(true);
    expect(kept()).toEqual([]);
  });

  it("Stop keeping in the menu is a choice: the next close asks nothing", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => kept().length === 1);
    (await keepItem(w)).click();
    expect(kept()).toEqual([]);
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("with the question off, Stop keeping writes no record of it", async () => {
    server(KEEP);
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => kept().length === 1);
    (await keepItem(w)).click();
    expect(kept()).toEqual([]);
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:asked")).toBeNull();
  });

  it("the paused screen (the site paused the assistant meanwhile): not asked, nor the input brought back", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    pausedNow = true;
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "E il sabato?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$("#ga-paused-text"));
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("a widget in the page (inline) is never closed: its launcher press asks nothing", async () => {
    server(ASK);
    const w = mount(null, { inline: true });
    await ask(w);
    w.handle.toggle();
    await new Promise((r) => setTimeout(r, 50));
    expect(card(w)).toBeNull();
  });

  it("phone: Back asks in the full-screen chat; the next Back closes it", async () => {
    phone();
    server(ASK);
    const w = mount();
    await ask(w);
    back();
    await until(() => card(w));
    expect(opened(w)).toBe(true);
    back();
    expect(opened(w)).toBe(false);
    expect(card(w)).toBeNull();
    expect(kept()).toEqual([]);
  });
});

describe("the way back to the conversation an open left for a new one (theme.resumeConversation new, 1.0.55)", () => {
  const BASIC = { feedback: true, sources: true, history: true };
  const NEW = { resumeConversation: "new" };
  const PREVIOUS = "m-ai-a:wgt_1:previous";
  /** This browser has conv_1 from a visit a moment ago. */
  const visited = () => {
    window.localStorage.setItem("m-ai-a:wgt_1:anon", "a".repeat(24));
    window.localStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
  };
  const decided = (w: W) => !w.$(".ga-body")!.hasAttribute("aria-busy");

  it("stays on the start screen after a reload and on the site's next page in this tab, until it is opened", async () => {
    visited();
    server(BASIC, {}, NEW);
    const w = mount();
    w.handle.open();
    await until(() => decided(w) && w.$(".ga-previous"));
    expect(w.$(".ga-msg-assistant")).toBeNull();
    w.handle.close();
    w.handle.destroy();
    // Reloaded, or another page of the site: the tab's storage still has it; nothing asked.
    for (let page = 0; page < 2; page++) {
      server(BASIC, {}, NEW);
      const next = mount();
      next.handle.open();
      await until(() => decided(next) && next.$(".ga-welcome"));
      expect(next.$(".ga-previous"), `page ${page}`).not.toBeNull();
      expect(next.$(".ga-resume")).toBeNull();
      if (page === 0) {
        next.handle.close();
        next.handle.destroy();
        continue;
      }
      next.$<HTMLButtonElement>(".ga-previous")!.click();
      await until(() => next.$(".ga-msg-assistant"));
      expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
    }
    // Not in another tab (nor after the browser closed): this tab's only.
    expect(window.localStorage.getItem(PREVIOUS)).toBeNull();
  });

  it("gone once the visitor asks something, or chooses New conversation", async () => {
    visited();
    server(BASIC, {}, NEW);
    const w = mount();
    w.handle.open();
    await until(() => decided(w) && w.$(".ga-previous"));
    expect(window.sessionStorage.getItem(PREVIOUS)).toMatch(/ conv_1$/);
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
    w.handle.destroy();

    window.sessionStorage.clear();
    window.localStorage.clear();
    visited();
    server(BASIC, {}, NEW);
    const other = mount();
    other.handle.open();
    await until(() => decided(other) && other.$(".ga-previous"));
    menuItem(other, IT.newChat).click();
    expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
    other.handle.close();
    other.handle.destroy();
    server(BASIC, {}, NEW);
    const next = mount();
    next.handle.open();
    await until(() => decided(next) && next.$(".ga-welcome"));
    expect(next.$(".ga-previous")).toBeNull();
  });
  /** The server answers `path` with `res` from now on; the rest as before. */
  const route = (method: string, path: string, res: () => Response) => {
    const real = fetch;
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const p = new URL(url).pathname;
        calls.push(`${init?.method ?? "GET"} ${p}`);
        return (init?.method ?? "GET") === method && p === path ? res() : real(url, init);
      }),
    );
    return calls;
  };

  it("gone from this device in another tab meanwhile: the way back goes at once", async () => {
    visited();
    server(BASIC, {}, NEW);
    const w = mount();
    w.handle.open();
    await until(() => decided(w) && w.$(".ga-previous"));
    // Another tab of this browser deleted it from this device (Delete conversation).
    window.localStorage.setItem("m-ai-a:wgt_1:hidden", JSON.stringify(["conv_1"]));
    window.dispatchEvent(new StorageEvent("storage", { key: "m-ai-a:wgt_1:hidden" }));
    expect(w.$(".ga-previous")).toBeNull();
  });

  it("someone else uses the widget now (signed in from another tab): the way back goes at once", async () => {
    visited();
    window.localStorage.setItem("m-ai-a:wgt_1:who", "a0000");
    server(BASIC, {}, NEW);
    const w = mount();
    w.handle.open();
    await until(() => decided(w) && w.$(".ga-previous"));
    window.localStorage.setItem("m-ai-a:wgt_1:who", "u0000");
    window.dispatchEvent(new StorageEvent("storage", { key: "m-ai-a:wgt_1:who" }));
    expect(w.$(".ga-previous")).toBeNull();
  });

  it("checked again when pressed: gone from this device meanwhile, nothing of it is fetched", async () => {
    visited();
    server(BASIC, {}, NEW);
    const w = mount();
    w.handle.open();
    await until(() => decided(w) && w.$(".ga-previous"));
    // No word of it reached this page (e.g. the same tab's storage, written by another page of the site).
    window.localStorage.setItem("m-ai-a:wgt_1:hidden", JSON.stringify(["conv_1"]));
    const calls = route("GET", "/none", () => json({}));
    w.$<HTMLButtonElement>(".ga-previous")!.click();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.filter((c) => c.includes("/conv_1"))).toEqual([]);
    expect(w.$(".ga-previous")).toBeNull();
    expect(w.$(".ga-msg-assistant")).toBeNull();
    expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
  });

  it("deleted in History: the way back goes with it, also after a reload", async () => {
    visited();
    server(BASIC, {}, NEW);
    const w = mount();
    w.handle.open();
    await until(() => decided(w) && w.$(".ga-previous"));
    route("DELETE", "/v1/conversations/conv_1", () => json(undefined, 204));
    menuItem(w, IT.history).click();
    await until(() => w.$(".ga-history-item"));
    w.$<HTMLButtonElement>(".ga-history-item .ga-history-del")!.click();
    confirmDelete(w);
    await until(() => !w.$(".ga-history-item"));
    expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
    w.handle.close();
    w.handle.destroy();
    server(BASIC, {}, NEW);
    const next = mount();
    next.handle.open();
    await until(() => decided(next) && next.$(".ga-welcome"));
    expect(next.$(".ga-previous")).toBeNull();
  });

  it("gone on the server (past its retention): the visitor is told, and the way back goes", async () => {
    visited();
    server(BASIC, {}, NEW);
    const w = mount();
    w.handle.open();
    await until(() => decided(w) && w.$(".ga-previous"));
    route("GET", "/v1/conversations/conv_1/messages", () => json({ error: { code: "not_found", message: "no" } }, 404));
    w.$<HTMLButtonElement>(".ga-previous")!.click();
    await until(() => w.$(".ga-banner"));
    expect(w.$(".ga-banner")!.textContent).toContain(IT.conversationGone);
    expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
    expect(w.$(".ga-previous")).toBeNull();
  });
});

describe("the way back from the visitor's own New conversation to one with a person asked for (1.0.58)", () => {
  const PREVIOUS = "m-ai-a:wgt_1:previous";
  const OFF = { feedback: true, sources: true, history: false };
  const WAITS = { handoffRequestedAt: OLD, handoffWaitingSince: OLD, handoffExpiresAt: null, mode: "assistant" };
  const ANSWERS = { handoffRequestedAt: OLD, handoffWaitingSince: null, mode: "human", agentName: "Laura" };
  const settled = (w: W) => !w.$(".ga-body")!.hasAttribute("aria-busy") && w.$(".ga-welcome");
  const wayBack = (w: W) => w.$<HTMLButtonElement>(".ga-previous");
  const LOCAL = "m-ai-a:wgt_1:";
  /** conv_1 on screen; its requests to the server. */
  const talking = async (features: Json, conv: Json, theme: Json = {}) => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    for (const s of [window.localStorage, window.sessionStorage]) {
      s.setItem(`${LOCAL}anon`, "a".repeat(24));
      s.setItem(`${LOCAL}conversation`, "conv_1");
    }
    const sent = server(features, conv, theme);
    const w = mount();
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    return { w, sent };
  };
  const next = async (features: Json, conv: Json) => {
    server(features, conv);
    const w = mount();
    w.handle.open();
    await until(() => settled(w));
    return w;
  };

  for (const [what, conv] of [["waited for", WAITS], ["answering", ANSWERS]] as const)
    for (const history of [false, true])
      it(`a person ${what}, History ${history ? "on" : "off"}: leads back, also after a second New conversation and a reload, until it is open`, async () => {
        const features = { ...OFF, history };
        const { w } = await talking(features, conv);
        menuItem(w, IT.newChat).click();
        expect(w.$(".ga-msg-assistant")).toBeNull();
        expect(wayBack(w)?.textContent).toBe(IT.resumePrevious);
        menuItem(w, IT.newChat).click();
        expect(wayBack(w)).not.toBeNull();
        w.handle.close();
        w.handle.destroy();
        const again = await next(features, conv);
        wayBack(again)!.click();
        await until(() => again.$(".ga-msg-assistant"));
        expect(wayBack(again)).toBeNull();
        expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
        expect(window.localStorage.getItem(`${LOCAL}conversation`)).toBe("conv_1");
      });

  it("no person asked for, or the request ended: none, with History on and off", async () => {
    for (const history of [false, true])
      for (const conv of [{}, { handoffRequestedAt: OLD, handoffWaitingSince: null, handoffEnded: "resolved", handoffEndedAt: OLD, mode: "assistant" }]) {
        const { w } = await talking({ ...OFF, history }, conv);
        menuItem(w, IT.newChat).click();
        await until(() => settled(w));
        expect(wayBack(w)).toBeNull();
        expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
        w.handle.destroy();
      }
  });

  it("an open that starts anew by itself with History off leaves none, as before", async () => {
    window.localStorage.setItem(`${LOCAL}anon`, "a".repeat(24));
    window.localStorage.setItem(`${LOCAL}conversation`, "conv_1");
    server(OFF, {}, { resumeConversation: "new" });
    const w = mount();
    w.handle.open();
    await until(() => settled(w));
    expect(wayBack(w)).toBeNull();
  });

  it("Delete conversation leaves none", async () => {
    const { w } = await talking(OFF, WAITS);
    deleteChat(w);
    await until(() => settled(w));
    expect(wayBack(w)).toBeNull();
    expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
  });

  it("the question whether to keep it, at New conversation: No leaves none, Yes does", async () => {
    for (const [choose, leads] of [[no, false], [yes, true]] as const) {
      closedIds = {};
      const { w } = await talking({ ...ASK, history: false }, WAITS);
      menuItem(w, IT.newChat).click();
      await until(() => card(w));
      choose(w).click();
      await until(() => settled(w));
      expect(!!wayBack(w)).toBe(leads);
      expect(!!window.sessionStorage.getItem(PREVIOUS)).toBe(leads);
      w.handle.destroy();
    }
  });

  it("a request for a person still on its way: leads back to where the person will answer", async () => {
    configExtra = { handoff: { enabled: true, url: null, label: null } };
    let answer!: () => void;
    handoffGate = new Promise<void>((r) => (answer = r));
    const { w, sent } = await talking(OFF, {});
    w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
    await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
    menuItem(w, IT.newChat).click();
    expect(wayBack(w)).not.toBeNull();
    answer();
    await new Promise((r) => setTimeout(r, 50));
    expect(wayBack(w)).not.toBeNull();
    expect(w.$(".ga-msg")).toBeNull();
  });

  it("New chat at the question whether to continue leads back too", async () => {
    const { w } = await talking(OFF, WAITS);
    w.handle.close();
    w.handle.destroy();
    window.sessionStorage.removeItem(`${LOCAL}open`);
    server(OFF, WAITS, { resumeConversation: "ask" });
    const asked = mount();
    asked.handle.open();
    await until(() => asked.$(".ga-resume .ga-btn:not(.ga-btn-primary)"));
    asked.$<HTMLButtonElement>(".ga-resume .ga-btn:not(.ga-btn-primary)")!.click();
    await until(() => settled(asked));
    expect(wayBack(asked)).not.toBeNull();
  });

  it("another visitor in this browser never sees it, and it goes once something else is asked", async () => {
    const { w } = await talking(OFF, WAITS);
    menuItem(w, IT.newChat).click();
    expect(wayBack(w)).not.toBeNull();
    window.localStorage.setItem(`${LOCAL}who`, "u0000");
    window.dispatchEvent(new StorageEvent("storage", { key: `${LOCAL}who` }));
    expect(wayBack(w)).toBeNull();
    w.handle.destroy();

    const other = (await talking(OFF, WAITS)).w;
    menuItem(other, IT.newChat).click();
    other.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => window.localStorage.getItem(`${LOCAL}conversation`));
    expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
  });

  it("not read for now (no network): still there to try again; gone on the server: gone here", async () => {
    const { w } = await talking(OFF, WAITS);
    menuItem(w, IT.newChat).click();
    const real = fetch;
    let status = 500;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (/conv_1\/messages/.test(url) && status ? json({ error: { code: status === 404 ? "not_found" : "internal_error", message: "no" } }, status) : real(url, init))));
    wayBack(w)!.click();
    await until(() => w.$(".ga-banner"));
    expect(wayBack(w)).not.toBeNull();
    status = 0;
    wayBack(w)!.click();
    await until(() => w.$(".ga-msg-assistant"));
    menuItem(w, IT.newChat).click();
    status = 404;
    wayBack(w)!.click();
    await until(() => !wayBack(w));
    expect(window.sessionStorage.getItem(PREVIOUS)).toBeNull();
  });
});

describe("No when the browser does not take the record of it (storage full or blocked)", () => {
  it("History in this page lists it no more, and the visitor id that reaches it goes from the device", async () => {
    server(ASK);
    failing("sessionStorage", ":hidden");
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    await until(() => card(w));
    no(w).click();
    await until(() => !opened(w));
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:hidden")).toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:session")).toBeNull();
    w.handle.open();
    menuItem(w, IT.history).click();
    await until(() => w.$(".ga-history, .ga-empty"));
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-history-item")).toBeNull();
  });

  it("Delete conversation: a kept record the browser cannot rewrite goes whole, so no later tab takes it up", async () => {
    server(KEEP);
    failing("localStorage", ":kept");
    const w = mount();
    await ask(w);
    const now = Date.now();
    const rec = (c: string) => ({ c, a: "b".repeat(24), w: "a0", t: now, u: now + 86_400_000 });
    REAL.localStorage!.get!.call(window).setItem(KEPT_KEY, JSON.stringify([rec("conv_0"), rec("conv_1")]));
    deleteChat(w);
    expect(window.localStorage.getItem(KEPT_KEY)).toBeNull();
  });
});

describe("the choice to keep, answered late by the server (1.0.55)", () => {
  /** close-identity held until release() (a slow network). */
  const hold = () => {
    let release!: () => void;
    closeGate = new Promise<void>((r) => (release = r));
    return () => release();
  };
  const settle = () => new Promise((r) => setTimeout(r, 50));
  const closing = (sent: { path: string }[]) => sent.filter((r) => r.path.endsWith("/close-identity")).length;
  const keepItem = async (w: W) => {
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    await until(() => !w.$("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!.hidden);
    return w.$("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!;
  };
  const yesPending = async () => {
    const sent = server(ASK);
    const release = hold();
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    await until(() => card(w));
    yes(w).click();
    await until(() => closing(sent) === 1);
    return { w, sent, release };
  };

  it("Yes, then No before the answer: nothing is written, the conversation's id is gone at once", async () => {
    const { w, release } = await yesPending();
    no(w).click();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBeNull();
    release();
    await settle();
    expect(kept()).toEqual([]);
    expect(window.localStorage.getItem(KEPT_KEY)).toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("Yes, then Delete conversation before the answer: nothing is written", async () => {
    const { w, release } = await yesPending();
    deleteChat(w);
    release();
    await settle();
    expect(kept()).toEqual([]);
  });

  it("Yes, then New conversation before the answer: nothing is written, the new one asks nothing", async () => {
    const { w, release } = await yesPending();
    menuItem(w, IT.newChat).click();
    release();
    await settle();
    expect(kept()).toEqual([]);
    expect(card(w)).toBeNull();
  });

  it("Yes, then someone else uses the widget (a sign-in) before the answer: nothing is written", async () => {
    const { w, release } = await yesPending();
    w.handle.identify(async () => "user-token");
    release();
    await settle();
    expect(kept()).toEqual([]);
  });

  it("the menu's Keep, then Delete conversation before the answer: nothing is written", async () => {
    const sent = server(ASK);
    const release = hold();
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => closing(sent) === 1);
    deleteChat(w);
    release();
    await settle();
    expect(kept()).toEqual([]);
    // Nothing said either: the visitor moved on.
    expect(w.$(".ga-banner")).toBeNull();
  });

  it("the menu's Keep, then New conversation before the answer: nothing is written", async () => {
    const sent = server(ASK);
    const release = hold();
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => closing(sent) === 1);
    menuItem(w, IT.newChat).click();
    release();
    await settle();
    expect(kept()).toEqual([]);
    expect(w.$(".ga-banner")).toBeNull();
  });

  it("the menu's Keep, then a close before the answer: a choice already, nothing asked; kept when the answer comes", async () => {
    const sent = server(ASK);
    const release = hold();
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => closing(sent) === 1);
    closeBtn(w).click();
    await until(() => !opened(w));
    expect(card(w)).toBeNull();
    release();
    await until(() => kept().length === 1);
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
  });

  it("the menu's Keep, then a request for a person before the answer: nothing is written", async () => {
    configExtra = { handoff: { enabled: true, url: null, label: null } };
    const sent = server(ASK);
    const release = hold();
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => closing(sent) === 1);
    w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
    await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
    await settle();
    release();
    await settle();
    expect(kept()).toEqual([]);
  });

  /** The request for a person held until the returned function is called (a slow network). */
  const holdHandoff = () => {
    let release!: () => void;
    handoffGate = new Promise<void>((r) => (release = r));
    return () => release();
  };
  const askPerson = async (w: W, sent: { path: string }[]) => {
    w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
    await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
  };

  it("the menu's Keep, then a request for a person still on its way when Keep is answered: nothing is written", async () => {
    configExtra = { handoff: { enabled: true, url: null, label: null } };
    const sent = server(ASK);
    const release = hold();
    const handoff = holdHandoff();
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => closing(sent) === 1);
    await askPerson(w, sent);
    release();
    await settle();
    expect(kept()).toEqual([]);
    handoff();
    await settle();
    expect(kept()).toEqual([]);
  });

  it("Yes, then a request for a person still on its way when Yes is answered: nothing is written", async () => {
    configExtra = { handoff: { enabled: true, url: null, label: null } };
    const { w, sent, release } = await yesPending();
    const handoff = holdHandoff();
    await askPerson(w, sent);
    release();
    await settle();
    expect(kept()).toEqual([]);
    handoff();
    await settle();
    expect(kept()).toEqual([]);
  });

  it("the menu's Keep, then a request for a person that failed before Keep is answered: nothing is written", async () => {
    configExtra = { handoff: { enabled: true, url: null, label: null } };
    handoffFails = true;
    const sent = server(ASK);
    const release = hold();
    const w = mount();
    await ask(w);
    (await keepItem(w)).click();
    await until(() => closing(sent) === 1);
    await askPerson(w, sent);
    await settle();
    release();
    await settle();
    expect(kept()).toEqual([]);
  });

  it("Yes, then a close before the answer: nothing is written", async () => {
    const { w, release } = await yesPending();
    closeBtn(w).click();
    await until(() => !opened(w));
    release();
    await settle();
    expect(kept()).toEqual([]);
  });

  it("Yes, then a request for a person before the answer: nothing is written", async () => {
    configExtra = { handoff: { enabled: true, url: null, label: null } };
    const { w, sent, release } = await yesPending();
    w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
    await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
    await settle();
    release();
    await settle();
    expect(kept()).toEqual([]);
  });

  it("Yes, then another view before the answer (the card goes with its banners): nothing is written", async () => {
    const { w, release } = await yesPending();
    menuItem(w, IT.history).click();
    await until(() => !card(w));
    release();
    await settle();
    expect(kept()).toEqual([]);
  });

  it("answered in time: kept, with the server's end and marked as closed by the server", async () => {
    const { w, release } = await yesPending();
    release();
    await until(() => !opened(w));
    const [k] = JSON.parse(window.localStorage.getItem(KEPT_KEY)!) as { c: string; v?: number; u: number }[];
    expect(k).toMatchObject({ c: "conv_1", v: 2 });
    expect(k!.u).toBeLessThanOrEqual(Date.now() + 7 * 86_400_000);
  });
});

describe("what the device keeps holds only with the server's closure (1.0.55)", () => {
  const rec = (a: string, c = "conv_1", v?: number) => {
    const t = Date.now();
    return { c, a, w: `a${[...`anon:${a}`].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) | 0, 7).toString(36)}`, t, u: t + 7 * 86_400_000, ...(v ? { v } : {}) };
  };
  const ID = "k".repeat(24);
  const sessions = (sent: { path: string; body: unknown }[]) => sent.filter((r) => r.path === "/v1/sessions").map((r) => (r.body as { anonymousId?: string }).anonymousId);

  it("a record from before (no closure mark): the server closes its id now and it is taken up, whether or not the chat asks", async () => {
    for (const features of [KEEP, ASK]) {
      window.sessionStorage.clear();
      closedIds = {};
      window.localStorage.setItem(KEPT_KEY, JSON.stringify([rec(ID)]));
      server(features);
      const w = mount();
      w.handle.open();
      await until(() => w.$(".ga-msg-assistant"));
      expect(closedIds).toEqual({ [ID]: "conv_1" });
      expect(kept()).toMatchObject([{ c: "conv_1", a: ID, v: 2 }]);
      w.handle.destroy();
    }
  });

  it("one whose id has other conversations too: it goes, and its id is not taken up", async () => {
    for (const features of [KEEP, ASK]) {
      window.sessionStorage.clear();
      listedIds = ["conv_1", "conv_0"];
      window.localStorage.setItem(KEPT_KEY, JSON.stringify([rec(ID)]));
      const sent = server(features);
      const w = mount();
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      expect(window.localStorage.getItem(KEPT_KEY)).toBeNull();
      expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).not.toBe(ID);
      expect(sent.filter((r) => r.anon === ID).map((r) => r.path)).toEqual(["/v1/conversations/conv_1/close-identity"]);
      w.handle.destroy();
    }
  });

  it("a record whose id the server does not hold closed to it is dropped, and the visitor starts under a new id", async () => {
    window.localStorage.setItem(KEPT_KEY, JSON.stringify([rec(ID, "conv_1", 2)]));
    const sent = server(ASK);
    const w = mount();
    w.handle.open();
    await until(() => sessions(sent).length >= 2);
    expect(window.localStorage.getItem(KEPT_KEY)).toBeNull();
    expect(sessions(sent)[0]).toBe(ID);
    expect(sessions(sent).at(-1)).not.toBe(ID);
    // What reads it now does so under the new id, which the server does not let reach it.
    const reads = sent.filter((r) => r.path.startsWith("/v1/conversations/conv_1"));
    expect(sent.indexOf(reads[0]!)).toBeGreaterThan(sent.findLastIndex((r) => r.path === "/v1/sessions"));
  });

  it("held closed by the server: taken up", async () => {
    window.localStorage.setItem(KEPT_KEY, JSON.stringify([rec(ID, "conv_1", 2)]));
    closedIds[ID] = "conv_1";
    server(ASK);
    const w = mount();
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
  });

  it("past its days on the server, or deleted from another device's copy: the id gets no session, its record goes, a new id", async () => {
    window.localStorage.setItem(KEPT_KEY, JSON.stringify([rec(ID, "conv_1", 2)]));
    closedIds[ID] = "conv_1";
    endedIds = [ID];
    const sent = server(ASK);
    const w = mount();
    w.handle.open();
    await until(() => sessions(sent).length >= 2);
    expect(window.localStorage.getItem(KEPT_KEY)).toBeNull();
    expect(sessions(sent)[0]).toBe(ID);
    expect(sessions(sent).at(-1)).not.toBe(ID);
  });

  it("a new conversation under an id the server closed (keeping turned off meanwhile): started under a new id", async () => {
    window.sessionStorage.setItem("m-ai-a:wgt_1:anon", ID);
    closedIds[ID] = "conv_0";
    const sent = server({ ...KEEP, keep: false });
    const w = mount();
    await ask(w);
    const created = sent.filter((r) => r.path === "/v1/conversations" && r.method === "POST");
    expect(created).toHaveLength(2);
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).not.toBe(ID);
    expect(w.$(".ga-msg-assistant")!.textContent).toContain(ANSWER);
  });

  it("No: right after it, nothing of the conversation's id stays in this browser; the language, the acknowledgement and another kept record stay", async () => {
    const other = rec("o".repeat(24), "conv_0", 2);
    window.localStorage.setItem(KEPT_KEY, JSON.stringify([other]));
    window.sessionStorage.setItem("m-ai-a:wgt_1:anon", "t".repeat(24)); // this tab's own visitor: the other is not taken up
    server(ASK);
    const w = mount();
    await ask(w);
    window.sessionStorage.setItem("m-ai-a:wgt_1:lang", "it");
    window.sessionStorage.setItem("m-ai-a:wgt_1:privacyAck", `v1,${Date.now()}`);
    closeBtn(w).click();
    await until(() => card(w));
    no(w).click();
    for (const k of ["anon", "session", "who", "conversation", "hidden", "aside", "previous"]) expect(window.sessionStorage.getItem(`m-ai-a:wgt_1:${k}`), k).toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:lang")).toBe("it");
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:privacyAck")).toMatch(/^v1,/);
    expect(JSON.parse(window.localStorage.getItem(KEPT_KEY)!)).toEqual([other]);
  });
});

describe("deleted from this device in another tab, or while the page was in the back/forward cache (1.0.55)", () => {
  const keepFromMenu = async (w: W) => {
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    await until(() => !w.$("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!.hidden);
    w.$("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!.click();
    await until(() => kept().length === 1);
  };
  const typed = (w: W, text: string) => {
    const box = w.$<HTMLTextAreaElement>("textarea")!;
    box.value = text;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    return box;
  };
  const storageEvent = (key: string, oldValue: string | null, area: Storage) =>
    window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: area.getItem(key), storageArea: area }));

  it("the kept conversation deleted in another tab: here it goes too, with the words not sent and this tab's id", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    await keepFromMenu(w);
    const box = typed(w, "Una domanda non inviata");
    const before = window.localStorage.getItem(KEPT_KEY);
    window.localStorage.removeItem(KEPT_KEY); // what Delete conversation does there
    storageEvent(KEPT_KEY, before, window.localStorage);
    await until(() => !w.$(".ga-msg-assistant"));
    expect(box.value).toBe("");
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:session")).toBeNull();
  });

  /** The record goes in another tab: seen at once, or when the page is back from the back/forward cache; `w` goes on as it was. */
  const gone = async (w: W, how: string) => {
    const box = typed(w, "Una domanda non inviata");
    const anon = window.sessionStorage.getItem("m-ai-a:wgt_1:anon");
    const before = window.localStorage.getItem(KEPT_KEY);
    if (how === "pageshow") window.dispatchEvent(new Event("pagehide"));
    window.localStorage.removeItem(KEPT_KEY);
    if (how === "pageshow") window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    else storageEvent(KEPT_KEY, before, window.localStorage);
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-msg-assistant"), how).not.toBeNull();
    expect(box.value).toBe("Una domanda non inviata");
    expect(anon).not.toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBe(anon);
    w.handle.destroy();
  };

  it("the kept conversation deleted, or kept no more, in another tab while a person is asked for or answers here: it stays here, with the words not sent, for the reply", async () => {
    for (const how of ["storage", "pageshow", "answers"]) {
      window.localStorage.clear();
      window.sessionStorage.clear();
      closedIds = {};
      configExtra = { handoff: { enabled: true, url: null, label: null } };
      const conv: Json = {};
      const sent = server(ASK, conv);
      const w = mount();
      await ask(w);
      await keepFromMenu(w);
      if (how === "answers") {
        // A person took it over unasked: read at the next open.
        Object.assign(conv, { mode: "human", agentName: "Laura" });
        w.handle.close();
        w.handle.destroy();
        const again = mount();
        again.handle.open();
        await until(() => again.root.textContent!.includes("Laura"));
        await gone(again, "storage");
        continue;
      }
      w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
      await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
      await gone(w, how);
    }
  });

  it("another conversation kept instead in another tab: this one goes on here, kept no more", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    await keepFromMenu(w);
    const anon = window.sessionStorage.getItem("m-ai-a:wgt_1:anon");
    const before = window.localStorage.getItem(KEPT_KEY);
    const t = Date.now();
    window.localStorage.setItem(KEPT_KEY, JSON.stringify([{ c: "conv_9", a: "z".repeat(24), w: "a0", t, u: t + 86_400_000, v: 2 }]));
    storageEvent(KEPT_KEY, before, window.localStorage);
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-msg-assistant")).not.toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBe(anon);
  });

  it("another conversation's record changed in another tab: nothing here changes", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    const anon = window.sessionStorage.getItem("m-ai-a:wgt_1:anon");
    const t = Date.now();
    const other = JSON.stringify([{ c: "conv_9", a: "z".repeat(24), w: "a0", t, u: t + 86_400_000, v: 2 }]);
    storageEvent(KEPT_KEY, other, window.localStorage);
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-msg-assistant")).not.toBeNull();
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBe(anon);
  });

  it("the conversation on screen deleted from this device in another tab (the browser's storage): it goes here too", async () => {
    server({ feedback: true, sources: true, history: true });
    const w = mount();
    await ask(w);
    const box = typed(w, "Una domanda non inviata");
    window.localStorage.setItem("m-ai-a:wgt_1:hidden", JSON.stringify(["conv_1"]));
    storageEvent("m-ai-a:wgt_1:hidden", null, window.localStorage);
    await until(() => !w.$(".ga-msg-assistant"));
    expect(box.value).toBe("");
  });

  it("back from the back/forward cache after the kept conversation was deleted meanwhile: it goes", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    await keepFromMenu(w);
    window.dispatchEvent(new Event("pagehide"));
    window.localStorage.setItem(KEPT_KEY, "[]");
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await until(() => !w.$(".ga-msg-assistant"));
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBeNull();
  });

  it("«Stop keeping» in the menu: the server ends the id it was kept with, and the conversation goes on in this tab under a new one", async () => {
    for (const features of [KEEP, ASK]) {
      window.sessionStorage.clear();
      closedIds = {};
      endedIds = [];
      const sent = server(features);
      const w = mount();
      await ask(w);
      await keepFromMenu(w);
      const anon = window.sessionStorage.getItem("m-ai-a:wgt_1:anon")!;
      menuItem(w, IT.keepStop + w.$("#ga-keep-hint")!.textContent).click();
      expect(kept()).toEqual([]);
      expect(w.$(".ga-banner")!.textContent).toBe(`${IT.unkept} ${IT.keepServer}`);
      await until(() => endedIds.length);
      const next = window.sessionStorage.getItem("m-ai-a:wgt_1:anon")!;
      expect(endedIds).toEqual([anon]);
      expect(sent.find((r) => r.path === "/v1/sessions/end")!.body).toEqual({ widgetId: "wgt_1", anonymousId: anon, conversationId: "conv_1", nextAnonymousId: next });
      expect(next).not.toBe(anon);
      expect(w.$(".ga-msg-assistant")).not.toBeNull();
      expect(window.sessionStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
      w.handle.destroy();
    }
  });

  it("Delete conversation on the kept one: the server ends its id, and nothing of it stays here", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    await keepFromMenu(w);
    deleteChat(w);
    await until(() => sent.some((r) => r.path === "/v1/sessions/end"));
    expect(sent.filter((r) => r.method === "DELETE")).toEqual([]);
    expect(kept()).toEqual([]);
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBeNull();
  });

  it("back from the back/forward cache after No on another page of this tab: the idle conversation and the words not sent go, and History and the next question are under a new id", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    const anon = window.sessionStorage.getItem("m-ai-a:wgt_1:anon")!;
    const box = typed(w, "Una domanda non inviata");
    window.dispatchEvent(new Event("pagehide"));
    // The site's next page in this tab, then No there: the conversation's id, session and pointer go from the tab.
    for (const k of ["anon", "session", "who", "conversation", "aside"]) window.sessionStorage.removeItem(`m-ai-a:wgt_1:${k}`);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await until(() => !w.$(".ga-msg-assistant"));
    expect(box.value).toBe("");
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).toBeNull();
    // History, then a question: nothing more under the conversation's id.
    const before = sent.length;
    menuItem(w, IT.history).click();
    await until(() => sent.slice(before).some((r) => r.path === "/v1/conversations" && r.method === "GET"));
    menuItem(w, IT.newChat).click();
    await ask(w);
    const next = sent.slice(before).filter((r) => r.anon);
    expect(next.length).toBeGreaterThan(1);
    for (const r of next) expect(r.anon, r.path).not.toBe(anon);
  });

  it("back from the back/forward cache with nothing changed: the conversation stays", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    await keepFromMenu(w);
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-msg-assistant")).not.toBeNull();
  });

  it("a History row gone from this device meanwhile: pressed, it opens nothing and goes", async () => {
    const sent = server({ feedback: true, sources: true, history: true });
    listedIds = ["conv_1", "conv_0"];
    const w = mount();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    menuItem(w, IT.history).click();
    await until(() => w.$$(".ga-history-item").length === 2);
    window.localStorage.setItem("m-ai-a:wgt_1:hidden", JSON.stringify(["conv_1"]));
    const before = sent.length;
    w.$$(".ga-history-item")[0]!.querySelector<HTMLButtonElement>("button")!.click();
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$$(".ga-history-item")).toHaveLength(1);
    expect(sent.slice(before).filter((r) => r.path.startsWith("/v1/conversations/conv_1"))).toEqual([]);
  });
});

describe("No and Delete conversation end the conversation's id on the server (1.0.55)", () => {
  const ANON = "m-ai-a:wgt_1:anon";
  const revokes = (sent: { path: string; body: unknown }[]) => sent.filter((r) => r.path === "/v1/sessions/end").map((r) => (r.body as { anonymousId: string }).anonymousId);

  it("No on a conversation never kept: its id is ended with its own session, so a copy of the id or its session reads nothing", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    const anon = window.sessionStorage.getItem(ANON)!;
    closeBtn(w).click();
    await until(() => card(w));
    no(w).click();
    await until(() => endedIds.length === 1);
    expect(endedIds).toEqual([anon]);
    expect(revokes(sent)).toEqual([anon]);
  });

  it("Delete conversation: ended by a request a page being left still sends (plain text, kept alive, no session), for the conversation's own id", async () => {
    const sent = server(ASK);
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit | undefined][] } }).mock.calls;
    const w = mount();
    await ask(w);
    const anon = window.sessionStorage.getItem(ANON)!;
    deleteChat(w);
    await until(() => endedIds.length === 1);
    expect(endedIds).toEqual([anon]);
    const [, init] = calls.find(([url]) => new URL(url).pathname === "/v1/sessions/end")!;
    expect(init).toMatchObject({ method: "POST", keepalive: true, credentials: "omit" });
    // No header that asks the browser for a preflight first: no session, no JSON type.
    expect(init!.headers).toBeUndefined();
    expect(typeof init!.body).toBe("string");
    expect(JSON.parse(String(init!.body))).toEqual({ widgetId: "wgt_1", anonymousId: anon, conversationId: "conv_1" });
    // Never the tab's next id, and the server busy once is told again.
    expect(revokes(sent)).toEqual([anon]);
    expect(w.$(".ga-banner")).toBeNull();
  });

  it("Delete conversation with the server busy once: told again, ended, nothing said", async () => {
    server(ASK);
    revokeFails = [503];
    const w = mount();
    await ask(w);
    const anon = window.sessionStorage.getItem(ANON)!;
    deleteChat(w);
    await until(() => endedIds.length === 1, 3000);
    expect(endedIds).toEqual([anon]);
    expect(w.$(".ga-banner")).toBeNull();
  });

  it("Delete conversation when the server has nothing of the id to end (404): gone, told once, nothing said", async () => {
    const sent = server(ASK);
    revokeFails = [404];
    const w = mount();
    await ask(w);
    const anon = window.sessionStorage.getItem(ANON)!;
    deleteChat(w);
    expect(window.sessionStorage.getItem(ANON)).toBeNull();
    await until(() => revokeFails.length === 0, 3000);
    await new Promise((r) => setTimeout(r, 100));
    expect(w.$(".ga-banner")).toBeNull();
    expect(revokes(sent)).toEqual([anon]);
  });

  it("Delete conversation offline: gone from the device at once, told again, and then said that another tab may still show it", async () => {
    server(ASK);
    revokeFails = [0, 0, 0];
    const w = mount();
    await ask(w);
    deleteChat(w);
    expect(window.sessionStorage.getItem(ANON)).toBeNull();
    expect(w.$(".ga-msg-assistant")).toBeNull();
    await until(() => w.$(".ga-banner")?.textContent?.includes(IT.chatClearedHere), 6000);
    expect(endedIds).toEqual([]);
    expect(revokeFails).toEqual([]);
  });

  it("Delete conversation, or No, while a person was asked for in another tab: the server ends nothing now, told once; gone here, and said that another tab may still show it, where the chat is still open", async () => {
    for (const how of ["delete", "no"]) {
      window.sessionStorage.clear();
      closedIds = {};
      const sent = server(ASK);
      revokeFails = [409];
      const w = mount();
      await ask(w);
      if (how === "delete") deleteChat(w);
      else {
        closeBtn(w).click();
        await until(() => card(w));
        no(w).click();
      }
      expect(window.sessionStorage.getItem(ANON)).toBeNull();
      if (how === "delete") await until(() => w.$(".ga-banner")?.textContent?.includes(IT.chatClearedHere));
      else {
        // No closed the chat: nothing waits in it for the next opening.
        await until(() => Object.keys(closedIds).length);
        await new Promise((r) => setTimeout(r, 50));
        w.handle.open();
        await until(() => w.$(".ga-suggestion"));
        expect(w.$(".ga-banner")).toBeNull();
      }
      expect(revokes(sent)).toHaveLength(1);
      expect(endedIds).toEqual([]);
      w.handle.destroy();
    }
  });

  it("Delete conversation with the network back on the next try: ended, nothing more said", async () => {
    server(ASK);
    revokeFails = [0];
    const w = mount();
    await ask(w);
    const anon = window.sessionStorage.getItem(ANON)!;
    deleteChat(w);
    await until(() => endedIds.length === 1, 3000);
    expect(endedIds).toEqual([anon]);
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-banner")).toBeNull();
  });
});

describe("New conversation from History and the help center, and a kept conversation opened from History (1.0.55)", () => {
  const HELP = { ...ASK, helpCenter: true };
  const ANON = "m-ai-a:wgt_1:anon";
  const article = { id: "art_1", collectionId: "col_1", title: "Carta d'identità", content: "Si richiede allo sportello.", url: null, date: null };
  /** The server answers what `extra` gives (`anon`: the session's id); the rest as before. */
  const withRoutes = (extra: (path: string, method: string, anon: string) => Response | undefined) => {
    const real = fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (url: string, init?: RequestInit) =>
          extra(new URL(url).pathname, init?.method ?? "GET", String((init?.headers as Record<string, string> | undefined)?.authorization ?? "").replace("Bearer tok_", "")) ??
          real(url, init),
      ),
    );
  };
  const open = () => ({ ok: true, status: 200, headers: new Headers(), body: new ReadableStream<Uint8Array>({ start() {} }) }) as unknown as Response;
  /** The next question, under a new id (the kept one is closed to its conversation): conv_2, its answer written (`done`) or still being written. */
  const nextQuestion = async (w: W, done: boolean) => {
    const conv2 = { id: "conv_2", title: "Altro", createdAt: OLD, updatedAt: OLD };
    const answer = { id: "msg_b", conversationId: "conv_2", role: "assistant", content: "Altra risposta.", citations: [], status: "complete", feedback: null, createdAt: OLD };
    const events: [string, Json][] = [
      ["message.started", { messageId: "msg_b" }],
      ["message.completed", { message: answer }],
      ["run.completed", { usage: null }],
    ];
    let streaming = false;
    withRoutes((path, method, anon) => {
      if (path === "/v1/conversations" && method === "POST" && !closedIds[anon]) return json(conv2);
      if (path === "/v1/conversations" && method === "GET") return json({ items: [conv2], nextCursor: null });
      if (path === "/v1/conversations/conv_2/runs")
        return json({ run: { id: "run_2", conversationId: "conv_2", status: "running", createdAt: OLD }, userMessage: { ...answer, id: "msg_u2", role: "user", content: "Altro" } });
      if (path === "/v1/conversations/conv_2/events") return open();
      if (path === "/v1/runs/run_2/events") {
        streaming = true;
        if (!done) return open();
        const body = events.map(([type, data], i) => `id: ${i + 1}\nevent: ${type}\ndata: ${JSON.stringify({ seq: i + 1, runId: "run_2", ts: OLD, type, data })}\n\n`).join("");
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new TextEncoder().encode(body));
            c.close();
          },
        });
        return { ok: true, status: 200, headers: new Headers(), body: stream } as unknown as Response;
      }
      return undefined;
    });
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => (done ? w.$(".ga-msg-assistant .ga-actions") : streaming));
  };
  const row = (w: W, title: string) => w.$$(".ga-history-item").find((r) => r.querySelector(".ga-history-open span")!.textContent === title);
  const help = (path: string) =>
    path === "/v1/help/collections"
      ? json({ items: [{ id: "col_1", name: "Anagrafe", articleCount: 1 }] })
      : path === "/v1/help/articles"
        ? json({ items: [{ ...article, snippet: "" }], nextCursor: null })
        : path === "/v1/help/articles/art_1"
          ? json(article)
          : undefined;
  /** Kept with Yes at New conversation: the next one is under a new id; the kept record. */
  const keepAndGoOn = async (w: W) => {
    menuItem(w, IT.newChat).click();
    await until(() => card(w));
    yes(w).click();
    await until(() => !card(w) && kept().length === 1);
    return kept()[0]!;
  };

  for (const [where, press] of [
    [
      "History's Ask a question",
      async (w: W) => {
        w.$$(".ga-tab")[1]!.click();
        await until(() => w.$(".ga-history-new"));
        w.$<HTMLButtonElement>(".ga-history-new")!.click();
      },
    ],
    [
      "an article's Ask a question in the help center",
      async (w: W) => {
        w.$$(".ga-tab")[2]!.click();
        await until(() => w.$(".ga-help-row"));
        w.$<HTMLButtonElement>(".ga-help-row")!.click();
        await until(() => w.$(".ga-article-ask button"));
        w.$<HTMLButtonElement>(".ga-article-ask button")!.click();
      },
    ],
  ] as const)
    it(`${where} asks first whether to keep the conversation; Yes keeps it and starts a new one`, async () => {
      server(HELP);
      withRoutes(help);
      const w = mount();
      await ask(w);
      await press(w);
      await until(() => card(w));
      yes(w).click();
      await until(() => !card(w) && kept().length === 1);
      expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
      expect(opened(w)).toBe(true);
      expect(w.$(".ga-msg-assistant")).toBeNull();
    });

  for (const [where, show] of [
    [
      "History",
      async (w: W) => {
        w.$$(".ga-tab")[1]!.click();
        await until(() => w.$(".ga-history-item"));
      },
    ],
    [
      "an article of the help center",
      async (w: W) => {
        w.$$(".ga-tab")[2]!.click();
        await until(() => w.$(".ga-help-row"));
        w.$<HTMLButtonElement>(".ga-help-row")!.click();
        await until(() => w.$(".ga-article-ask"));
      },
    ],
  ] as const)
    it(`Close pressed with ${where} on screen asks first whether to keep the conversation; Yes keeps it and closes`, async () => {
      server(HELP);
      withRoutes(help);
      const w = mount();
      await ask(w);
      await show(w);
      closeBtn(w).click();
      await until(() => card(w));
      yes(w).click();
      await until(() => !opened(w));
      expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
      expect(card(w)).toBeNull();
    });

  it("a conversation kept under another id, opened from History, becomes this tab's: read under its own id", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    const k = await keepAndGoOn(w);
    await nextQuestion(w, true);
    expect(window.sessionStorage.getItem(ANON)).not.toBe(k.a);
    menuItem(w, IT.history).click();
    await until(() => row(w, "Orari") && row(w, "Altro"));
    const before = sent.length;
    row(w, "Orari")!.querySelector<HTMLButtonElement>(".ga-history-open")!.click();
    await until(() => w.$(".ga-msg-assistant")?.textContent?.includes(ANSWER));
    expect(window.sessionStorage.getItem(ANON)).toBe(k.a);
    const read = sent.slice(before).filter((r) => r.path === "/v1/conversations/conv_1/messages");
    expect(read.length).toBeGreaterThan(0);
    for (const r of read) expect(r.anon).toBe(k.a);
  });

  it("not while an answer is written in the conversation on screen: pressed, nothing changes", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    const k = await keepAndGoOn(w);
    await nextQuestion(w, false);
    const anon = window.sessionStorage.getItem(ANON);
    expect(anon).not.toBe(k.a);
    menuItem(w, IT.history).click();
    await until(() => row(w, "Orari"));
    const held = row(w, "Orari")!;
    const before = sent.length;
    held.querySelector<HTMLButtonElement>(".ga-history-open")!.click();
    await new Promise((r) => setTimeout(r, 100));
    expect(window.sessionStorage.getItem(ANON)).toBe(anon);
    expect(held.isConnected).toBe(true);
    expect(sent.slice(before).filter((r) => r.path.startsWith("/v1/conversations/conv_1"))).toEqual([]);
  });
});

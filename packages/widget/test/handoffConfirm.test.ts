// @vitest-environment happy-dom
// Asking before passing the visitor to a person, the wait's limit, cancelling and the office's contacts (1.0.47),
// in the chat UI as the loader mounts it, against a scripted API (no server).
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import "../src/app.js";
import { I } from "../src/dom.js";
import { languageFile } from "./language-files.js";
import { STRINGS } from "../src/i18n/index.js";
import { HANDOFF_NOTE_MAX_MS, Human } from "../src/chat/human.js";
import { ApiError, Client } from "../src/client.js";

const IT = STRINGS.it;
const OLD = "2025-11-20T10:39:00.000Z";
type Json = Record<string, unknown>;

/** The server's texts of a request for a person, in Italian (languages.it.handoff). */
/** The thanks after the leave-a-contact form, with the contact left (XC-26). */
const SENT = IT.contactFormSent.replace("{contact}", "mario.rossi@example.com");
const HO = {
  question: "Parlare con un operatore?",
  line: "La richiesta arriva al personale dell'ufficio.",
  yes: "Sì, parlare con un operatore",
  no: "No, continuare con l'assistente",
  cancel: "Annulla la richiesta",
  busy: "In questo momento gli operatori sono tutti occupati. È possibile continuare a scrivere qui all'assistente.",
};
const BACK = "Gli operatori sono disponibili da lunedì alle 9:00.";
const PAGE = "https://www.comune.example.com/contatti";

function config(handoff: Json = {}, it: Json = {}): Json {
  // As the server: while nobody can answer, when someone of the general queue is back (`returns`, 1.0.56).
  const a = handoff.availability as Json | undefined;
  const returns = a?.open === false && it.availability ? { returns: [{ teams: [null], at: a.opensAt ?? null, texts: { it: it.availability } }] } : {};
  return {
    widgetId: "wgt_1",
    assistant: { name: "Assistente del Comune", greeting: "Buongiorno", suggestions: ["Orari dell'anagrafe"], placeholder: null, disclaimer: null },
    theme: { accentColor: "#0066cc", mode: "light", position: "bottom-right", radius: 16, resumeConversation: "continue" },
    defaultLocale: "it",
    mainLocale: "it",
    languages: { it: { name: "Italiano", handoff: HO, ...it } },
    features: { feedback: true, sources: true, history: true },
    protocolVersion: "1",
    handoff: { enabled: true, url: PAGE, label: null, confirm: true, waitMinutes: 3, afterWait: "contacts", phone: "+39 06 1234 5678", email: "urp@comune.example.com", ...returns, ...handoff },
  };
}

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "", headers: new Headers(), json: async () => body, blob: async () => new Blob() }) as unknown as Response;

function sse(events: [string, Json][], runId = "run_1"): Response {
  const enc = new TextEncoder();
  const text = events.map(([type, data], i) => `id: ${i + 1}\nevent: ${type}\ndata: ${JSON.stringify({ seq: i + 1, runId, ts: OLD, type, data })}\n\n`).join("");
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode(text));
      c.close();
    },
  });
  return { ok: true, status: 200, headers: new Headers(), body } as unknown as Response;
}

/** A Storage in memory, shared by the "tabs" of a test, so a test can set what an earlier page kept. */
function memoryStorage(items: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(items));
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}

const iso = (msFromNow: number) => new Date(Date.now() + msFromNow).toISOString();
const conv = (c: Json = {}): Json => ({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: null, handoffEnded: null, mode: "assistant", agentName: null, ...c });

/** A test's own answer to a request (undefined: the default route). */
type Route = (path: string, method: string, body: unknown) => Response | Promise<Response> | undefined;

/**
 * The scripted API of one test, shared by its tabs. Each follow of the conversation's events stays open; `push` sends
 * a conversation event to every tab that follows it. `conversation`: what GET /v1/conversations/conv_1 answers.
 */
function server(o: { config?: Json; route?: Route; runs?: [string, Json][][]; conversation?: Json; messages?: Json[]; ahead?: number } = {}) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  let runs = 0;
  const follows: { signal: AbortSignal; push(frame: string): void }[] = [];
  let next = 100;
  const state = { conversation: o.conversation ?? conv() };
  // `ahead`: how far the server's clock is ahead of this device's (ms); its answers then say its time (Date header).
  const dated = (r: Response) => {
    if (o.ahead !== undefined) r.headers.set("date", new Date(Date.now() + o.ahead).toUTCString());
    return r;
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => dated(await answer(url, init))),
  );
  async function answer(url: string, init?: RequestInit): Promise<Response> {
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    const path = new URL(url).pathname;
    const method = init?.method ?? "GET";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    sent.push({ method, path, body });
    const own = o.route?.(path, method, body) ?? languageFile(path);
    if (own) return own;
    if (path.endsWith("/config")) return json(o.config ?? config());
    if (path === "/v1/sessions") return json({ token: "tok", expiresAt: iso(3600_000), subject: { id: "s", kind: "anonymous", name: null } });
    if (path === "/v1/conversations" && method === "POST") return json(conv());
    if (path === "/v1/conversations/conv_1" && method === "GET") return json(state.conversation);
    if (path === "/v1/conversations/conv_1/messages") return json({ items: o.messages ?? [], nextCursor: null });
    if (path === "/v1/conversations/conv_1/runs") {
      const { content } = JSON.parse(String(init!.body)) as { content: string };
      runs++;
      return json({
        run: { id: `run_${runs}`, conversationId: "conv_1", status: "running", createdAt: OLD },
        userMessage: { id: `msg_u${runs}`, conversationId: "conv_1", role: "user", content, citations: [], status: "complete", feedback: null, createdAt: iso(-2000) },
      });
    }
    const run = /^\/v1\/runs\/run_(\d+)\/events$/.exec(path);
    if (run) return sse(o.runs?.[Number(run[1]) - 1] ?? [], `run_${run[1]}`);
    if (path === "/v1/conversations/conv_1/handoff" && method === "POST")
      return json({ message: "Un operatore ti risponderà qui.", url: null, requestedAt: iso(-1000), expiresAt: iso(179_000) });
    if (path === "/v1/conversations/conv_1/events") {
      const enc = new TextEncoder();
      let push!: (frame: string) => void;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          push = (frame) => c.enqueue(enc.encode(frame));
          push(`: ready\nid: 7\n\n`);
          init!.signal!.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
        },
      });
      follows.push({ signal: init!.signal!, push });
      return { ok: true, status: 200, headers: new Headers(), body: stream } as unknown as Response;
    }
    return json({ error: { code: "not_found", message: "no" } }, 404);
  }
  return {
    sent,
    follows,
    state,
    /** The conversation as it is now, to every tab that follows it (`only`: to that one of them) and to the next reload. */
    update(c: Json, only?: number) {
      state.conversation = conv(c);
      const id = next++;
      const frame = `id: ${id}\ndata: ${JSON.stringify({ id, conversationId: "conv_1", ts: OLD, type: "conversation.updated", data: { conversation: state.conversation } })}\n\n`;
      for (const [i, f] of follows.entries()) if (!f.signal.aborted && (only === undefined || only === i)) f.push(frame);
    },
    handoffs: () => sent.filter((r) => r.path === "/v1/conversations/conv_1/handoff"),
  };
}

async function until(test: () => unknown, ms = 3000) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const mounted: { destroy(): void }[] = [];

/** A tab with the chat UI, its panel open; `locale`: the interface's language asked for by the page. */
function tab(locale: "it" | "en" = "it", strings?: Json) {
  const host = document.createElement("div");
  host.setAttribute("data-m-ai-a", "");
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  const handle = window.__mAiAMount!({
    options: { widgetId: "wgt_1", apiBase: "https://api.example", locale, strings, launcher: false, open: false, pageContext: false } as never,
    root,
    host,
    launcher: null,
    emit: () => {},
    initial: { context: {}, identify: null },
    tools: new Map(),
  });
  mounted.push(handle);
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
  const $$ = (s: string) => [...root.querySelectorAll<HTMLElement>(s)];
  const said: string[] = [];
  const w = {
    root,
    handle,
    $,
    $$,
    said,
    // With operator hours its name goes on with the team's availability (1.0.49).
    person: () => $<HTMLButtonElement>(`button[aria-label^="${STRINGS[locale].talkToHuman}"], button[aria-label="${STRINGS[locale].handoffRequested}"]`),
    /** Types a question and sends it. */
    type(text: string) {
      const input = $<HTMLTextAreaElement>(".ga-input")!;
      input.value = text;
      input.dispatchEvent(new Event("input"));
      $<HTMLButtonElement>(".ga-send")!.click();
    },
    card: () => $(".ga-propose"),
    button: (text: string) => $$(".ga-propose button").find((b) => b.textContent === text) as HTMLButtonElement | undefined,
    waitBar: () => $(".ga-wait")!,
    notices: () => $$(".ga-system, .ga-busy > span").map((n) => n.textContent),
    busy: () => $$(".ga-busy"),
  };
  handle.open();
  return w;
}
type Tab = ReturnType<typeof tab>;

/** What the live region reads out from now on. */
function listen(w: Tab) {
  const live = w.$(".ga-sr[aria-live=polite]")!;
  new MutationObserver(() => w.said.push(live.textContent!)).observe(live, { childList: true, characterData: true, subtree: true });
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});
afterEach(() => {
  for (const handle of mounted.splice(0)) handle.destroy();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("asking before passing the visitor to a person (1.0.47)", () => {
  it("the person button shows the card and sends nothing; the card takes the focus and is read once", async () => {
    const s = server();
    const w = tab();
    await until(() => w.$(".ga-suggestion") && w.person()?.hidden === false);
    listen(w);
    w.person()!.click();
    await until(() => w.card());
    const card = w.card()!;
    expect(card.getAttribute("role")).toBe("group");
    expect(w.root.getElementById(card.getAttribute("aria-labelledby")!)!.textContent).toBe(HO.question);
    expect(w.root.getElementById(card.getAttribute("aria-describedby")!)!.textContent).toBe(HO.line);
    expect(w.$$(".ga-propose button").map((b) => b.textContent)).toEqual([HO.yes, HO.no]);
    await until(() => w.root.activeElement === card);
    // Read out by its focus, as a group named by the question: not through the live region too.
    expect(w.said.filter((x) => x.includes(HO.question))).toEqual([]);
    expect(s.handoffs()).toEqual([]);
    expect(s.sent.some((r) => r.path === "/v1/conversations" && r.method === "POST")).toBe(false);
    // Pressed again: the same card takes the focus again, no second one.
    w.$<HTMLTextAreaElement>(".ga-input")!.focus();
    w.person()!.click();
    await until(() => w.root.activeElement === w.card());
    expect(w.$$(".ga-propose")).toHaveLength(1);
  });

  it("Yes asks for a person: the card goes, the request's notice and the wait with the minutes and the cancel button", async () => {
    const s = server();
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1 && w.$(".ga-handoff"));
    // The person button's card: no proposal id.
    expect(s.handoffs()[0]!.body).toEqual({});
    expect(w.card()).toBeNull();
    expect(w.$(".ga-handoff")!.textContent).toContain("Un operatore ti risponderà qui.");
    await until(() => !w.waitBar().hidden);
    expect(w.$(".ga-wait-text")!.textContent).toBe(IT.handoffWaiting);
    expect(w.$(".ga-wait button")!.textContent).toBe(HO.cancel);
    expect(w.person()!.getAttribute("aria-disabled")).toBe("true");
    // Every tab hears the wait from the server: the minutes waited, by the server's time.
    await until(() => s.follows.length === 1);
    s.update({ handoffRequestedAt: iso(-5 * 60_000 - 5000), handoffWaitingSince: iso(-5 * 60_000 - 5000), handoffExpiresAt: iso(60_000) });
    await until(() => w.$(".ga-wait-text")!.textContent === IT.handoffWaitingFor.replace("{n}", "5"));
  });

  it("No sends nothing, and Escape is No: the chat stays open, the start as it was, the focus back in the input", async () => {
    const s = server();
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.no));
    w.button(HO.no)!.click();
    await until(() => !w.card());
    // Nothing said yet: no line above the start (it stayed above every new start up to 1.0.54); the focus goes back to
    // the input.
    expect(w.notices()).toEqual([]);
    expect(w.$(".ga-welcome")).not.toBeNull();
    await until(() => w.root.activeElement === w.$(".ga-input"));
    w.person()!.click();
    await until(() => w.root.activeElement === w.card());
    w.card()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    await until(() => !w.card());
    expect(w.notices()).toEqual([]);
    expect(w.$(".ga-welcome")).not.toBeNull();
    expect(w.$(".ga-panel")!.hidden).toBe(false);
    await until(() => w.root.activeElement === w.$(".ga-input"));
    await tick(50);
    expect(s.handoffs()).toEqual([]);
    expect(s.sent.filter((r) => r.method === "POST" && r.path !== "/v1/sessions").map((r) => r.path)).toEqual([]);
    expect(w.waitBar().hidden).toBe(true);
    expect(w.person()!.getAttribute("aria-disabled")).toBeNull();
  });

  it("the input has the focus as soon as the card goes, not a frame later: keys typed at once after No or Escape go into it", async () => {
    server();
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.root.activeElement === w.card());
    w.button(HO.no)!.focus();
    w.button(HO.no)!.click();
    // In the same task as the click: no frame in between.
    expect([w.card(), w.root.activeElement]).toEqual([null, w.$(".ga-input")]);
    w.person()!.click();
    await until(() => w.root.activeElement === w.card());
    w.card()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    expect([w.card(), w.root.activeElement]).toEqual([null, w.$(".ga-input")]);
  });

  it("a typed request: the run's card on the assistant's message; Yes sends the proposal's id", async () => {
    const proposal = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true };
    const s = server({
      runs: [[
        ["run.started", {}],
        ["message.started", { messageId: "msg_a" }],
        ["handoff.proposed", { messageId: "msg_a", ...HO, lang: "it" }],
        ["message.completed", { message: proposal }],
        ["run.completed", { usage: null }],
      ]],
    });
    const w = tab();
    await until(() => w.$(".ga-input"));
    listen(w);
    w.type("Voglio parlare con un operatore");
    await until(() => w.$(".ga-msg-assistant .ga-propose"));
    // Not an answer: nothing to rate or copy, no AI line of its own words.
    expect(w.$(".ga-msg-assistant .ga-actions")).toBeNull();
    expect(w.$(".ga-msg-assistant .ga-content")).toBeNull();
    // What the visitor types next is not lost: the focus stays in the input; the question is read out once.
    await tick(50);
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    expect(w.said.filter((x) => x === HO.question)).toHaveLength(1);
    w.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1);
    expect(s.handoffs()[0]!.body).toEqual({ proposalId: "msg_a" });
    // Answered: the visitor's answer stays as a line, without buttons.
    await until(() => !w.$(".ga-propose"));
    expect(w.$(".ga-msg-assistant .ga-system")!.textContent).toBe(IT.offerYes);
  });

  it("the model's offer: its words, then the card; its step is not shown; its words can be copied and rated", async () => {
    const said = "Per questa pratica posso metterti in contatto con l'ufficio.";
    const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: said, citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true };
    const reply = { id: "msg_b", conversationId: "conv_1", role: "assistant", content: "Prego.", citations: [], status: "complete", feedback: null, createdAt: iso(0) };
    server({
      runs: [[
        ["message.started", { messageId: "msg_a" }],
        ["message.delta", { messageId: "msg_a", text: said }],
        ["tool.started", { callId: "c1", name: "handoff_to_human", title: "Contacting the team" }],
        ["handoff.proposed", { messageId: "msg_a", ...HO, lang: "it" }],
        ["tool.completed", { callId: "c1", name: "handoff_to_human", isError: false }],
        ["message.completed", { message }],
        ["run.completed", { usage: null }],
      ], [
        ["message.started", { messageId: "msg_b" }],
        ["message.delta", { messageId: "msg_b", text: "Prego." }],
        ["message.completed", { message: reply }],
        ["run.completed", { usage: null }],
      ]],
    });
    const w = tab();
    await until(() => w.$(".ga-suggestion"));
    listen(w);
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-propose"));
    // Read out once, the question after the answer's words (not first, nor cut off by them).
    await until(() => w.said.some((x) => x.includes(said)));
    await tick(80);
    expect(w.said.filter((x) => x.includes(HO.question))).toEqual([`${IT.answerReady}. ${said} ${HO.question}`]);
    const answer = w.$(".ga-msg-assistant")!;
    expect(answer.querySelector(".ga-content")!.textContent).toBe(said);
    expect(answer.querySelector(".ga-content")!.nextElementSibling!.className).toBe("ga-propose");
    expect(answer.textContent).not.toContain(IT.stepHandoff);
    expect(answer.querySelector(".ga-actions")).not.toBeNull();
    // The visitor writes on: the offer is past; its words and their buttons stay, nothing of the card.
    w.type("Grazie, scrivo io");
    await until(() => w.$$(".ga-msg-assistant").length === 2 && !w.$(".ga-propose"));
    expect(answer.querySelector(".ga-content")!.textContent).toBe(said);
    expect(answer.querySelector(".ga-actions")).not.toBeNull();
    expect(answer.querySelector(".ga-system")).toBeNull();
  });

  it("outside operator hours the card also says when the team is back", async () => {
    server({ config: config({ availability: { open: false, opensAt: iso(3600_000) } }, { availability: BACK }) });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.card());
    expect(w.$$(".ga-propose-line").map((p) => p.textContent)).toEqual([HO.line, BACK]);
    const described = w.card()!.getAttribute("aria-describedby")!.split(" ");
    expect(described.map((id) => w.root.getElementById(id)!.textContent)).toEqual([HO.line, BACK]);
  });

  it("confirm off, or an older server: the button asks at once, as before", async () => {
    for (const handoff of [{ confirm: false }, { confirm: undefined, waitMinutes: undefined, afterWait: undefined, phone: undefined, email: undefined }]) {
      const old = handoff.confirm === undefined;
      const s = server({ config: { ...config(handoff), ...(old ? { languages: undefined, mainLocale: undefined } : {}) } });
      const w = tab();
      await until(() => w.person()?.hidden === false);
      w.person()!.click();
      await until(() => s.handoffs().length === 1 && w.$(".ga-handoff"));
      expect(w.card()).toBeNull();
      expect(s.handoffs()[0]!.body).toEqual({});
      for (const handle of mounted.splice(0)) handle.destroy();
      document.body.innerHTML = "";
      localStorage.clear();
    }
  });
});

describe("the wait, its limit and cancelling (1.0.47)", () => {
  const STORED = { "m-ai-a:wgt_1:conversation": "conv_1" };
  const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD };
  /** A request made `ago` ms before now, still waiting, with its limit `left` ms ahead. */
  const waiting = (ago: number, left: number): Json => ({ handoffRequestedAt: iso(-ago), handoffWaitingSince: iso(-ago), handoffExpiresAt: iso(left) });

  it("cancel: the request ends, the visitor is told once, the person button is free", async () => {
    const at = iso(-60_000);
    const s = server({
      conversation: conv(waiting(60_000, 120_000)),
      messages: [question],
      route: (path, method) =>
        path === "/v1/conversations/conv_1/handoff/cancel" && method === "POST" ? json(conv({ handoffRequestedAt: at, handoffEnded: "cancelled", handoffWaitingSince: null, handoffExpiresAt: null })) : undefined,
    });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => !w.waitBar().hidden && s.follows.length === 1);
    expect(w.$(".ga-wait-text")!.textContent).toBe(IT.handoffWaitingFor.replace("{n}", "1"));
    w.$<HTMLButtonElement>(".ga-wait button")!.click();
    await until(() => w.waitBar().hidden);
    expect(s.sent.filter((r) => r.path.endsWith("/handoff/cancel"))).toHaveLength(1);
    // Every tab hears it too, this one included: still one notice.
    s.update({ handoffRequestedAt: at, handoffEnded: "cancelled", handoffWaitingSince: null, handoffExpiresAt: null });
    await tick(80);
    expect(w.notices().filter((n) => n === IT.handoffCancelled)).toHaveLength(1);
    expect(w.person()!.getAttribute("aria-disabled")).toBeNull();
    expect(w.person()!.getAttribute("aria-label")).toBe(IT.talkToHuman);
  });

  it("at the limit, two tabs on the conversation both show the busy text and the office's contacts, each once", async () => {
    const at = iso(-180_000);
    const s = server({ conversation: conv(waiting(179_000, 1000)), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const a = tab();
    const b = tab();
    await until(() => s.follows.length === 2 && !a.waitBar().hidden && !b.waitBar().hidden);
    // Two tabs in one document here: no focus in either (happy-dom's ShadowRoot.activeElement throws when it is in the
    // other one's shadow root, where a browser says null). The e2e test runs two real pages.
    for (const w of [a, b])
      try {
        (w.root.activeElement as HTMLElement | null)?.blur();
      } catch {
        /* the focus is in the other one */
      }
    // The end reaches one tab, then the other (as in two browser tabs): the second one shows it too, though the first kept it.
    const ended = { handoffRequestedAt: at, handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null };
    s.update(ended, 0);
    await until(() => a.busy().length + b.busy().length === 1);
    s.update(ended, 1);
    for (const w of [a, b]) {
      await until(() => w.busy().length === 1);
      expect(w.waitBar().hidden).toBe(true);
      expect(w.person()!.getAttribute("aria-disabled")).toBeNull();
      const box = w.busy()[0]!;
      expect(box.firstElementChild!.textContent).toBe(HO.busy);
      expect([...box.querySelectorAll("a")].map((x) => [x.getAttribute("href"), x.querySelector("b")!.textContent, x.querySelector(".ga-link-detail")!.textContent])).toEqual([
        [PAGE, IT.contactPage, "www.comune.example.com"],
        ["tel:+390612345678", IT.contactCall, "+39 06 1234 5678"],
        ["mailto:urp@comune.example.com", IT.contactMail, "urp@comune.example.com"],
      ]);
    }
    // The same end heard again (a check at the limit, a reload): no second notice.
    s.update({ handoffRequestedAt: at, handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
    await tick(80);
    expect([a.busy().length, b.busy().length]).toEqual([1, 1]);
    // Kept once in the browser for the next pages.
    const notes = JSON.parse(localStorage.getItem("m-ai-a:wgt_1:notices")!) as Record<string, { k?: string; x?: 1 }[]>;
    expect(notes.conv_1!.filter((n) => n.k === `end:${at}`)).toEqual([expect.objectContaining({ x: 1 })]);
  });

  it("only the contacts that are set are offered; none: the busy text alone", async () => {
    const s = server({ config: config({ url: null, phone: null }), conversation: conv(waiting(179_000, 1000)), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1);
    s.update({ handoffRequestedAt: iso(-180_000), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.busy().length === 1);
    expect([...w.busy()[0]!.querySelectorAll("a")].map((x) => x.getAttribute("href"))).toEqual(["mailto:urp@comune.example.com"]);
  });

  it("at the limit with the leave-a-contact form on (1.0.49): the form follows the office's contacts; off: none", async () => {
    for (const on of [true, false]) {
      const cfg = config();
      if (on) (cfg.features as Json).contactForm = true;
      const s = server({ config: cfg, conversation: conv(waiting(179_000, 1000)), messages: [question] });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => s.follows.length === 1);
      s.update({ handoffRequestedAt: iso(-180_000), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
      await until(() => w.busy().length === 1);
      const form = w.$(".ga-contact-form");
      expect(!!form).toBe(on);
      if (form) expect(form.previousElementSibling).toBe(w.busy()[0]!);
      for (const handle of mounted.splice(0)) handle.destroy();
    }
  });

  it("a reload during the wait: the minutes waited, the cancel button, no card, the person button taken", async () => {
    const offer = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-7 * 60_000 - 1000), handoffProposed: true };
    server({ conversation: conv(waiting(7 * 60_000, 60_000)), messages: [question, offer] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => !w.waitBar().hidden);
    expect(w.$(".ga-wait-text")!.textContent).toBe(IT.handoffWaitingFor.replace("{n}", "7"));
    expect(w.$(".ga-wait button")!.textContent).toBe(HO.cancel);
    expect(w.card()).toBeNull();
    expect(w.$(".ga-msg-assistant .ga-system")!.textContent).toBe(HO.question);
    expect(w.person()!.getAttribute("aria-disabled")).toBe("true");
  });

  it("a reload with an offer not answered yet: the card is open again; one the visitor said No to is not", async () => {
    const offer = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-60_000), handoffProposed: true };
    const s = server({ conversation: conv(), messages: [question, offer] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    let w = tab();
    await until(() => w.card());
    w.button(HO.no)!.click();
    await until(() => !w.card());
    for (const handle of mounted.splice(0)) handle.destroy();
    document.body.innerHTML = "";
    w = tab();
    await until(() => w.$(".ga-msg-assistant .ga-system"));
    expect(w.card()).toBeNull();
    expect(s.handoffs()).toEqual([]);
  });

  it("a wait that ended at its limit while no page showed it: the busy text and the contacts after a reload, once", async () => {
    const at = iso(-10 * 60_000);
    server({ conversation: conv({ handoffRequestedAt: at, handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null }), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    let w = tab();
    await until(() => w.busy().length === 1);
    expect(w.busy()[0]!.querySelectorAll("a")).toHaveLength(3);
    for (const handle of mounted.splice(0)) handle.destroy();
    document.body.innerHTML = "";
    w = tab();
    await until(() => w.$(".ga-msg-user"));
    await tick(80);
    expect(w.busy()).toHaveLength(1);
  });

  it("a person joining a second before the limit: no busy text, the visitor writes to them", async () => {
    const s = server({ conversation: conv(waiting(179_000, 1000)), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1 && !w.waitBar().hidden);
    s.update({ handoffRequestedAt: iso(-180_000), handoffWaitingSince: null, handoffExpiresAt: null, mode: "human", agentName: "Maria Rossi" });
    await until(() => w.notices().includes(IT.agentJoined.replace("{name}", "Maria Rossi")));
    expect(w.waitBar().hidden).toBe(true);
    await tick(1200);
    expect(w.busy()).toEqual([]);
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.placeholder).toBe(IT.messagePerson);
  });
});

describe("the server's state and clock, the focus, the lines of an answered card (1.0.47)", () => {
  const STORED = { "m-ai-a:wgt_1:conversation": "conv_1" };
  const MIN = 60_000;
  const message = (id: string, role: string, createdAt: string, more: Json = {}): Json => ({ id, conversationId: "conv_1", role, content: "", citations: [], status: "complete", feedback: null, createdAt, ...more });
  const question = message("msg_u", "user", OLD, { content: "Mi serve un certificato" });
  const offerRun = (createdAt: string): [string, Json][] => [
    ["run.started", {}],
    ["message.started", { messageId: "msg_a" }],
    ["handoff.proposed", { messageId: "msg_a", ...HO, lang: "it" }],
    ["message.completed", { message: message("msg_a", "assistant", createdAt, { handoffProposed: true }) }],
    ["run.completed", { usage: null }],
  ];
  const reload = () => {
    for (const handle of mounted.splice(0)) handle.destroy();
    document.body.innerHTML = "";
    return tab();
  };

  // ahead: how far the server's clock is ahead of the device's. The earlier request was cancelled a minute ago (server time).
  for (const ahead of [0, 3 * MIN]) {
    it(`an earlier request cancelled a minute ago: a typed request's card has its buttons (server clock ${ahead / MIN} min ahead)`, async () => {
      server({
        ahead,
        conversation: conv({ handoffRequestedAt: iso(ahead - MIN), handoffEnded: "cancelled", handoffWaitingSince: null, handoffExpiresAt: null }),
        messages: [question],
        runs: [offerRun(iso(ahead))],
      });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => w.$(".ga-msg-user"));
      w.type("Voglio parlare con un operatore");
      await until(() => w.$(".ga-msg-assistant .ga-propose, .ga-msg-assistant .ga-system"));
      await tick(50);
      expect(w.button(HO.yes)).toBeDefined();
    });
  }

  it("the device's clock 10 minutes ahead: the minutes waited are the server's, after Yes and after a reload", async () => {
    const ahead = -10 * MIN;
    const s = server({ ahead });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1 && !w.waitBar().hidden && s.follows.length === 1);
    expect(w.$(".ga-wait-text")!.textContent).toBe(IT.handoffWaiting);
    // The server says since when, by its clock.
    s.update({ handoffRequestedAt: iso(ahead - 1000), handoffWaitingSince: iso(ahead - 1000), handoffExpiresAt: iso(ahead + 179_000) });
    await tick(80);
    expect(w.$(".ga-wait-text")!.textContent).toBe(IT.handoffWaiting);
    // Two minutes later, by the server's clock: a reload says 2.
    s.state.conversation = conv({ handoffRequestedAt: iso(ahead - 2 * MIN - 5000), handoffWaitingSince: iso(ahead - 2 * MIN - 5000), handoffExpiresAt: iso(ahead + MIN) });
    const again = reload();
    await until(() => !again.waitBar().hidden);
    expect(again.$(".ga-wait-text")!.textContent).toBe(IT.handoffWaitingFor.replace("{n}", "2"));
  });

  it("handed back, asked again, the visitor asked the assistant meanwhile, then the end at the limit while no page showed it: the busy text after a reload", async () => {
    const op = message("msg_op", "assistant", iso(-8 * MIN), { content: "Buongiorno, controllo.", author: { name: "Maria" } });
    const q2 = message("msg_u2", "user", iso(-4 * MIN), { content: "Quali documenti servono?" });
    const a2 = message("msg_a2", "assistant", iso(-4 * MIN + 5000), { content: "Serve un documento d'identità." });
    // The server: the request's place in the queue is the hand-back (5 min ago); asked again 4.5 min ago; ended 1.5 min ago.
    const ended = { handoffRequestedAt: iso(-5 * MIN), handoffAskedAt: iso(-4.5 * MIN), handoffEndedAt: iso(-1.5 * MIN), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null };
    server({ conversation: conv(ended), messages: [question, op, q2, a2] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => w.$$(".ga-msg-user").length === 2);
    await tick(80);
    expect(w.busy()).toHaveLength(1);
  });

  it("asked again after a hand-back by the assistant's offer, which ended at its limit: after a reload the busy text, the offer answered", async () => {
    const op = message("msg_op", "assistant", iso(-18 * MIN), { content: "Buongiorno, controllo.", author: { name: "Maria" } });
    const again = message("msg_u2", "user", iso(-6 * MIN), { content: "Voglio parlare con un operatore" });
    const offer = message("msg_a2", "assistant", iso(-6 * MIN + 1000), { handoffProposed: true });
    const ended = { handoffRequestedAt: iso(-15 * MIN), handoffAskedAt: iso(-5.5 * MIN), handoffEndedAt: iso(-2.5 * MIN), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null };
    server({ conversation: conv(ended), messages: [question, op, again, offer] });
    // Another browser's answer, or none kept: the server alone says the offer was answered.
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => w.$$(".ga-msg-user").length === 2);
    await tick(80);
    expect({ busy: w.busy().length, card: !!w.card() }).toEqual({ busy: 1, card: false });
  });

  it("the conversation went on after the end at the limit: no busy text after a reload", async () => {
    const later = message("msg_u2", "user", iso(-MIN), { content: "Quali documenti servono?" });
    server({ conversation: conv({ handoffRequestedAt: iso(-10 * MIN), handoffAskedAt: iso(-10 * MIN), handoffEndedAt: iso(-7 * MIN), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null }), messages: [question, later] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => w.$$(".ga-msg-user").length === 2);
    await tick(80);
    expect(w.busy()).toEqual([]);
  });

  it("an offer accepted whose request then ended at its limit is not offered again after a reload (the server's times)", async () => {
    const offer = message("msg_a", "assistant", iso(-5 * MIN), { handoffProposed: true });
    server({ conversation: conv({ handoffRequestedAt: iso(-4 * MIN), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null }), messages: [question, offer] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => w.$(".ga-msg-assistant"));
    await tick(80);
    expect(w.card()).toBeNull();
  });

  it("the assistant's open offer closes when a person joins", async () => {
    const s = server({ conversation: conv(), messages: [question, message("msg_a", "assistant", iso(-MIN), { handoffProposed: true })] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => w.card() && s.follows.length === 1);
    s.update({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: null, handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.notices().includes(IT.agentJoined.replace("{name}", "Maria Rossi")));
    await tick(50);
    expect(w.card()).toBeNull();
  });

  it("the card has the focus and a person joins: the focus stays in the panel, on the input", async () => {
    const s = server({ conversation: conv(), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => w.person()?.hidden === false && s.follows.length === 1);
    w.person()!.click();
    await until(() => w.card() && w.root.activeElement === w.card());
    s.update({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-1000), handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.notices().includes(IT.agentJoined.replace("{name}", "Maria Rossi")));
    expect(w.card()).toBeNull();
    await until(() => w.root.activeElement === w.$(".ga-input"));
  });

  it("Yes pressed twice quickly sends one request", async () => {
    const s = server();
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    const yes = w.button(HO.yes)!;
    yes.click();
    yes.click();
    await until(() => s.handoffs().length >= 1 && w.$(".ga-handoff"));
    await tick(80);
    expect(s.handoffs()).toHaveLength(1);
  });

  it("Yes with the keyboard: while it is sent the buttons wait with the focus on Yes; asked, the focus is on the input", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const s = server({
      route: (path, method) =>
        path === "/v1/conversations/conv_1/handoff" && method === "POST"
          ? held.then(() => json({ message: "Un operatore ti risponderà qui.", url: null, requestedAt: iso(-1000), expiresAt: iso(179_000) }))
          : undefined,
    });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.focus();
    w.button(HO.yes)!.click();
    // Waiting, not disabled (a browser takes the focus away from a disabled button): pressed again, nothing more is sent.
    await until(() => w.button(HO.yes)?.getAttribute("aria-disabled") === "true" && s.handoffs().length === 1);
    const waiting = w.button(HO.yes)!;
    expect([waiting.disabled, w.button(HO.no)!.getAttribute("aria-disabled"), w.button(HO.no)!.disabled]).toEqual([false, "true", false]);
    await until(() => w.root.activeElement === waiting);
    waiting.click();
    w.button(HO.no)!.click();
    release();
    await until(() => w.$(".ga-handoff"));
    await tick(50);
    expect(s.handoffs()).toHaveLength(1);
    expect(w.notices()).toEqual([IT.offerYes]);
    await until(() => w.root.activeElement === w.$(".ga-input"));
  });

  it("the server answers Yes just after the waiting card is drawn (before the next frame): the focus goes on to the input", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const s = server({
      conversation: conv(),
      messages: [question, message("msg_a", "assistant", iso(-MIN), { content: "Posso passarti a un operatore.", handoffProposed: true })],
      route: (path, method) =>
        path === "/v1/conversations/conv_1/handoff" && method === "POST"
          ? held.then(() => json({ message: "Un operatore ti risponderà qui.", url: null, requestedAt: iso(-1000), expiresAt: iso(179_000) }))
          : undefined,
    });
    const w = tab();
    await until(() => w.button(HO.yes));
    // Answered as soon as the waiting card is in the page: its focus must be back on Yes already, to be handed on.
    const watcher = new MutationObserver(() => {
      if (w.button(HO.yes)?.getAttribute("aria-disabled") !== "true") return;
      watcher.disconnect();
      release();
    });
    watcher.observe(w.root, { subtree: true, childList: true, attributes: true });
    w.button(HO.yes)!.focus();
    w.button(HO.yes)!.click();
    await until(() => w.$(".ga-handoff"));
    await tick(80);
    expect(s.handoffs()).toHaveLength(1);
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
  });

  describe("Yes, and the request fails: nobody was asked", () => {
    const failed = (status: number) => json({ error: { code: status === 429 ? "rate_limited" : "internal", message: "no" } }, status);
    const answer: [string, Json][] = [
      ["run.started", {}],
      ["message.started", { messageId: "msg_b" }],
      ["message.completed", { message: message("msg_b", "assistant", OLD, { content: "Ecco la risposta." }) }],
      ["run.completed", { usage: null }],
    ];
    /** The request held until `release`, then failing with `status`. */
    function failing(status: number, messages: Json[]) {
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const store = memoryStorage(STORED);
      vi.stubGlobal("localStorage", store);
      const s = server({
        conversation: conv(),
        runs: [answer],
        messages,
        route: (path, method) => (path === "/v1/conversations/conv_1/handoff" && method === "POST" ? held.then(() => failed(status)) : undefined),
      });
      return { s, store, release };
    }

    for (const status of [500, 429]) {
      it(`the assistant's offer, a question sent while Yes is sent (${status}): no line saying the visitor asked, nothing kept, the person button asks`, async () => {
        const { s, store, release } = failing(status, [question, message("msg_a", "assistant", iso(-MIN), { content: "Posso passarti a un operatore.", handoffProposed: true })]);
        const w = tab();
        await until(() => w.button(HO.yes));
        w.button(HO.yes)!.click();
        await until(() => s.handoffs().length === 1);
        w.type("Un'altra domanda");
        await until(() => s.sent.some((r) => r.path === "/v1/conversations/conv_1/runs"));
        release();
        await until(() => w.$(".ga-banner"));
        await tick(80);
        expect(w.notices()).not.toContain(IT.offerYes);
        expect(store.getItem("m-ai-a:wgt_1:offers")).toBeNull();
        // The offer went by with the question: the person button asks again, with its card.
        expect(w.card()).toBeNull();
        expect(w.person()!.getAttribute("aria-disabled")).toBeNull();
        w.person()!.click();
        await until(() => w.button(HO.yes));
        expect(s.handoffs()).toHaveLength(1);
      });
    }

    for (const status of [429, 500]) {
      it(`Yes refused (${status}): past the limits of requests for a person, the banner says so with the site's contact page; another failure says it failed`, async () => {
        const { s, release } = failing(status, [question]);
        const w = tab();
        await until(() => w.person()?.hidden === false && s.follows.length === 1);
        w.person()!.click();
        await until(() => w.button(HO.yes));
        w.button(HO.yes)!.click();
        await until(() => s.handoffs().length === 1);
        release();
        await until(() => w.$(".ga-banner"));
        const text = w.$(".ga-banner-text")!;
        const a = text.querySelector("a");
        expect({ text: text.firstChild?.textContent, link: a && [a.textContent!.startsWith(IT.contactPage), new URL(a.getAttribute("href")!).href] }).toEqual(
          status === 429 ? { text: IT.handoffLimited, link: [true, new URL(PAGE).href] } : { text: IT.handoffFailed, link: null },
        );
      });
    }

    it("the person button's card, a question sent while Yes is sent: no line saying the visitor asked, also after a reload", async () => {
      const { s, release } = failing(500, [question]);
      let w = tab();
      await until(() => w.person()?.hidden === false && s.follows.length === 1);
      w.person()!.click();
      await until(() => w.button(HO.yes));
      w.button(HO.yes)!.click();
      await until(() => s.handoffs().length === 1);
      w.type("Un'altra domanda");
      await until(() => s.sent.some((r) => r.path === "/v1/conversations/conv_1/runs"));
      release();
      await until(() => w.$(".ga-banner"));
      await tick(80);
      expect(w.notices()).not.toContain(IT.offerYes);
      w = reload();
      await until(() => s.follows.length >= 2);
      await tick(80);
      expect(w.notices()).not.toContain(IT.offerYes);
      w.person()!.click();
      await until(() => w.button(HO.yes));
    });

    it("a control: taken instead of failing, the line says the visitor asked and is kept, also for a card a question closed", async () => {
      const store = memoryStorage(STORED);
      vi.stubGlobal("localStorage", store);
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const s = server({
        conversation: conv(),
        runs: [answer],
        messages: [question, message("msg_a", "assistant", iso(-MIN), { handoffProposed: true })],
        route: (path, method) =>
          path === "/v1/conversations/conv_1/handoff" && method === "POST"
            ? held.then(() => json({ message: "Un operatore ti risponderà qui.", url: null, requestedAt: iso(-1000), expiresAt: iso(179_000) }))
            : undefined,
      });
      const w = tab();
      await until(() => w.button(HO.yes));
      w.button(HO.yes)!.click();
      await until(() => s.handoffs().length === 1);
      w.type("Un'altra domanda");
      await until(() => s.sent.some((r) => r.path === "/v1/conversations/conv_1/runs") && !w.card());
      release();
      await until(() => w.$(".ga-handoff"));
      await tick(80);
      expect(w.$(".ga-msg-assistant .ga-system")!.textContent).toBe(IT.offerYes);
      expect(store.getItem("m-ai-a:wgt_1:offers")).toBe(JSON.stringify(["ymsg_a"]));
    });

    it("nothing else meanwhile: the card's buttons again, the focus on Yes, nothing kept", async () => {
      const { s, store, release } = failing(500, [question, message("msg_a", "assistant", iso(-MIN), { content: "Posso passarti a un operatore.", handoffProposed: true })]);
      const w = tab();
      await until(() => w.button(HO.yes));
      w.button(HO.yes)!.focus();
      w.button(HO.yes)!.click();
      await until(() => s.handoffs().length === 1 && w.button(HO.yes)?.getAttribute("aria-disabled") === "true");
      release();
      await until(() => w.$(".ga-banner"));
      await tick(80);
      expect(w.button(HO.yes)!.getAttribute("aria-disabled")).toBeNull();
      expect(w.root.activeElement).toBe(w.button(HO.yes));
      expect(store.getItem("m-ai-a:wgt_1:offers")).toBeNull();
    });
  });

  it("the person button's card answered: one line of the answer, kept after a reload, as for the assistant's offer", async () => {
    const s = server({ conversation: conv(), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    let w = tab();
    await until(() => w.person()?.hidden === false && s.follows.length === 1);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => w.$(".ga-handoff"));
    expect(w.notices()).toEqual([IT.offerYes]);
    w = reload();
    await until(() => w.$(".ga-handoff"));
    expect(w.notices()).toEqual([IT.offerYes]);
  });

  it("the assistant's offer answered No: its line after a reload, not offered again", async () => {
    server({ conversation: conv(), messages: [question, message("msg_a", "assistant", iso(-MIN), { handoffProposed: true })] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    let w = tab();
    await until(() => w.card());
    w.button(HO.no)!.click();
    await until(() => !w.card());
    expect(w.$(".ga-msg-assistant .ga-system")!.textContent).toBe(IT.offerNo);
    w = reload();
    await until(() => w.$(".ga-msg-assistant .ga-system"));
    expect(w.card()).toBeNull();
    expect(w.$(".ga-msg-assistant .ga-system")!.textContent).toBe(IT.offerNo);
  });

  it("while the strip shows the wait, the header does not say it again; the strip says the assistant can still help (not while paused)", async () => {
    server({ conversation: conv({ handoffRequestedAt: iso(-MIN), handoffWaitingSince: iso(-MIN), handoffExpiresAt: iso(2 * MIN) }), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => !w.waitBar().hidden);
    expect(w.$(".ga-wait-more")!.textContent).toBe(IT.handoffMeanwhile);
    expect(w.$(".ga-wait-more")!.hidden).toBe(false);
    expect(w.$(".ga-subtitle")!.textContent).toBe("");
  });

  it("an offer whose event came before the end of the wait it followed: open once the wait ended", async () => {
    const s = server({
      conversation: conv({ handoffRequestedAt: iso(-MIN), handoffAskedAt: iso(-MIN), handoffWaitingSince: iso(-MIN), handoffExpiresAt: iso(2 * MIN) }),
      messages: [question],
      runs: [offerRun(iso(0))],
    });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => !w.waitBar().hidden && s.follows.length === 1);
    // The visitor cancels in another tab as the answer is written: the server offers, and its event comes first.
    w.type("Voglio parlare con un operatore");
    await until(() => w.$(".ga-msg-assistant .ga-system"));
    expect(w.button(HO.yes)).toBeUndefined();
    s.update({ handoffRequestedAt: iso(-MIN), handoffAskedAt: iso(-MIN), handoffEnded: "cancelled", handoffEndedAt: iso(0), handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.button(HO.yes));
  });

  // An answer that began with nobody waiting, whose offer comes after the visitor asked for a person meanwhile (in this
  // tab or another): its events after message.started wait for `later`. Its message began 30 s ago (server time).
  const asked = { handoffRequestedAt: iso(-10_000), handoffAskedAt: iso(-10_000) };
  const slowOffer = (later: Promise<void>): Route => (path) => {
    if (path !== "/v1/runs/run_1/events") return undefined;
    const frame = ([type, data]: [string, Json], i: number) => `id: ${i + 1}\nevent: ${type}\ndata: ${JSON.stringify({ seq: i + 1, runId: "run_1", ts: OLD, type, data })}\n\n`;
    const events = offerRun(iso(-30_000));
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(events.slice(0, 2).map(frame).join("")));
        void later.then(() => {
          c.enqueue(enc.encode(events.slice(2).map((e, i) => frame(e, i + 2)).join("")));
          c.close();
        });
      },
    });
    return { ok: true, status: 200, headers: new Headers(), body } as unknown as Response;
  };

  for (const where of ["this tab", "another tab"])
    it(`an offer that comes while the visitor waits (asked in ${where} as the answer was written): no card, also once the wait ends and after a reload`, async () => {
      let go!: () => void;
      const later = new Promise<void>((r) => (go = r));
      const messages = [question];
      const s = server({ config: config({ confirm: false }), conversation: conv(), messages, route: slowOffer(later) });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => w.$(".ga-msg-user") && s.follows.length === 1);
      w.type("Mi serve un certificato");
      await until(() => w.$(".ga-msg-assistant"));
      if (where === "this tab") {
        w.person()!.click();
        await until(() => s.handoffs().length === 1);
      }
      s.update({ ...asked, handoffWaitingSince: asked.handoffAskedAt, handoffExpiresAt: iso(170_000) });
      await until(() => !w.waitBar().hidden);
      go();
      await until(() => w.$$(".ga-msg-assistant .ga-system").length === 1);
      expect(w.button(HO.yes)).toBeUndefined();
      // The wait ends at its limit: the offer came after the request, so it stays closed.
      s.update({ ...asked, handoffEnded: "expired", handoffEndedAt: iso(0), handoffWaitingSince: null, handoffExpiresAt: null });
      await until(() => w.busy().length === 1);
      await tick(50);
      expect(w.button(HO.yes)).toBeUndefined();
      messages.push(message("msg_a", "assistant", iso(-30_000), { handoffProposed: true }));
      const again = reload();
      await until(() => again.$(".ga-msg-assistant .ga-system"));
      await tick(50);
      expect(again.button(HO.yes)).toBeUndefined();
    });

  it("an open offer closes without an answer when the visitor starts waiting in another tab", async () => {
    const s = server({ conversation: conv(), messages: [question, message("msg_a", "assistant", iso(-MIN), { handoffProposed: true })] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => w.button(HO.yes) && s.follows.length === 1);
    s.update({ ...asked, handoffWaitingSince: asked.handoffAskedAt, handoffExpiresAt: iso(170_000) });
    await until(() => !w.waitBar().hidden);
    expect(w.button(HO.yes)).toBeUndefined();
    // Not answered: its question stays as a line, no answer of the visitor's.
    expect(w.notices()).toEqual([HO.question]);
  });

  it("asked and cancelled in another tab as the answer was written: its offer, which came after, is not shown", async () => {
    let go!: () => void;
    const later = new Promise<void>((r) => (go = r));
    const s = server({ conversation: conv(), messages: [question], route: slowOffer(later) });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => w.$(".ga-msg-user") && s.follows.length === 1);
    w.type("Mi serve un certificato");
    await until(() => w.$(".ga-msg-assistant"));
    s.update({ ...asked, handoffWaitingSince: asked.handoffAskedAt, handoffExpiresAt: iso(170_000) });
    await until(() => !w.waitBar().hidden);
    s.update({ ...asked, handoffEnded: "cancelled", handoffEndedAt: iso(-5000), handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.waitBar().hidden);
    go();
    await until(() => w.$$(".ga-msg-assistant .ga-system").length === 1);
    await tick(50);
    expect(w.button(HO.yes)).toBeUndefined();
  });

  it("the person button while waiting: the focus goes to the cancel button", async () => {
    server({ conversation: conv({ handoffRequestedAt: iso(-MIN), handoffWaitingSince: iso(-MIN), handoffExpiresAt: iso(2 * MIN) }), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => !w.waitBar().hidden);
    w.person()!.click();
    await until(() => w.root.activeElement === w.$(".ga-wait button"));
  });

  it("long contacts break only after . @ / and -; the handoff message's link has the contacts' name for that page", async () => {
    const page = "https://www.comune.sanmartinobuonalbergo.example.it/amministrazione-trasparente/uffici/contatti";
    const email = "ufficio.relazioni.pubblico@comune.sanmartinobuonalbergo.example.it";
    const s = server({
      config: config({ url: page, email }),
      conversation: conv({ handoffRequestedAt: iso(-179_000), handoffWaitingSince: iso(-179_000), handoffExpiresAt: iso(1000) }),
      messages: [question],
      route: (path, method) => (path === "/v1/conversations/conv_1/handoff" && method === "POST" ? json({ message: "Un operatore ti risponderà qui.", url: page, requestedAt: iso(0), expiresAt: iso(MIN) }) : undefined),
    });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1);
    s.update({ handoffRequestedAt: iso(-180_000), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.busy().length === 1);
    const details = [...w.busy()[0]!.querySelectorAll(".ga-link-detail")];
    expect(details.map((d) => d.textContent)).toEqual(["www.comune.sanmartinobuonalbergo.example.it", "+39 06 1234 5678", email]);
    // A line may break only after a dot, @, / or -.
    expect(details[2]!.innerHTML).toBe(email.replace(/[.@/-]/g, "$&<wbr>"));
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => w.$(".ga-handoff:not(.ga-busy) a"));
    // One link, one name: as at the limit, not its site's name nor its address.
    const a = w.$<HTMLAnchorElement>(".ga-handoff:not(.ga-busy) a")!;
    expect(a.getAttribute("href")).toBe(page);
    expect(a.textContent!.replace(a.querySelector(".ga-sr")?.textContent ?? "", "")).toBe(IT.contactPage);
    expect(a.textContent).not.toContain("www.");
    // Its icon stays on the line of the last word (XC-16).
    expect(a.querySelector(".ga-link-end")!.firstChild!.textContent).toBe(IT.contactPage.split(" ").pop());
  });
});

describe("the model's offer answered (1.0.47)", () => {
  it("Yes: the visitor's answer in a row after the whole message (its author line, copy and rating), also after a reload; read out with the wait", async () => {
    const said = "Per questa pratica posso metterti in contatto con l'ufficio.";
    const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: said, citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true };
    const asked = { id: "msg_u1", conversationId: "conv_1", role: "user", content: "Orari dell'anagrafe", citations: [], status: "complete", feedback: null, createdAt: iso(-2000) };
    const s = server({
      // What a reload loads.
      messages: [asked, message],
      runs: [[
        ["message.started", { messageId: "msg_a" }],
        ["message.delta", { messageId: "msg_a", text: said }],
        ["handoff.proposed", { messageId: "msg_a", ...HO, lang: "it" }],
        ["message.completed", { message }],
        ["run.completed", { usage: null }],
      ]],
    });
    let w = tab();
    await until(() => w.$(".ga-suggestion"));
    listen(w);
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1 && !w.card());
    expect(w.$(".ga-msg-assistant .ga-system")!.textContent).toBe(IT.offerYes);
    // Not between the words and the row with their author line: last, after them.
    const order = () => [...w.$(".ga-msg-assistant")!.children].map((c) => c.className).slice(-3);
    expect(order()).toEqual(["ga-content", "ga-actions ga-actions-meta", "ga-system"]);
    expect(w.$(".ga-msg-assistant .ga-actions > .ga-meta")).not.toBeNull();
    // The request's message, then that the visitor waits, in one announcement.
    await until(() => w.said.some((x) => x.includes("Un operatore ti risponderà qui.")));
    await tick(80);
    expect(w.said.filter((x) => x.includes("Un operatore ti risponderà qui."))).toEqual([`Un operatore ti risponderà qui. ${IT.handoffWaiting}. `]);
    s.state.conversation = conv({ handoffRequestedAt: iso(0), handoffWaitingSince: iso(0), handoffExpiresAt: iso(179_000) });
    for (const handle of mounted.splice(0)) handle.destroy();
    document.body.replaceChildren();
    w = tab();
    await until(() => w.$(".ga-msg-assistant .ga-system"));
    expect(w.$(".ga-msg-assistant .ga-system")!.textContent).toBe(IT.offerYes);
    expect(order()).toEqual(["ga-content", "ga-actions ga-actions-meta", "ga-system"]);
  });
});

describe("two tabs of one browser, and the pointer that answers (1.0.47)", () => {
  const STORED = { "m-ai-a:wgt_1:conversation": "conv_1" };
  const message = (id: string, role: string, createdAt: string, more: Json = {}): Json => ({ id, conversationId: "conv_1", role, content: "", citations: [], status: "complete", feedback: null, createdAt, ...more });
  const question = message("msg_u", "user", OLD, { content: "Mi serve un certificato" });
  // The card alone (a typed request's): gone by, it leaves its question as a line.
  const offer = message("msg_a", "assistant", iso(-60_000), { handoffProposed: true });
  const taken = () => json({ message: "Un operatore ti risponderà qui.", url: null, requestedAt: iso(-1000), expiresAt: iso(179_000) });
  const waitingNow = () => ({ handoffRequestedAt: iso(-1000), handoffAskedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: iso(179_000) });
  /** What the browser tells the other tabs when one keeps an answer (here every tab hears it: harmless for the one that wrote). */
  const KEY = "m-ai-a:wgt_1:offers";
  const answersKept = () => window.dispatchEvent(Object.assign(new Event("storage"), { key: KEY }));
  const line = (w: Tab) => w.$(".ga-msg-assistant .ga-system")?.textContent ?? null;
  /** Two tabs on one conversation with the assistant's offer open; each request for a person answers as `requests` says, in turn. */
  async function twoTabs(requests: (() => Promise<Response>)[]) {
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    let n = 0;
    const s = server({
      conversation: conv(),
      messages: [question, offer],
      route: (path, method) => (path === "/v1/conversations/conv_1/handoff" && method === "POST" ? requests[n++]!() : undefined),
    });
    const a = tab();
    const b = tab();
    await until(() => a.button(HO.yes) && b.button(HO.yes) && s.follows.length >= 2);
    // Two tabs in one document here: no focus in either (happy-dom's ShadowRoot.activeElement throws when it is in the
    // other one's shadow root, where a browser says null). The e2e test runs two real pages.
    for (const w of [a, b])
      try {
        (w.root.activeElement as HTMLElement | null)?.blur();
      } catch {
        /* the focus is in the other one */
      }
    return { s, a, b };
  }
  /** A request held until `release`. */
  const held = () => {
    let release!: () => void;
    const done = new Promise<void>((r) => (release = r));
    return { done, release };
  };

  it("Yes taken in tab A, whose wait reached tab B before A kept the answer: B shows A's line, without a reload", async () => {
    const h = held();
    const { s, a, b } = await twoTabs([() => h.done.then(taken)]);
    a.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1);
    s.update(waitingNow());
    await until(() => !b.card());
    // B saw the wait before the answer: the offer went by.
    expect(line(b)).toBe(HO.question);
    h.release();
    await until(() => a.$(".ga-handoff"));
    answersKept();
    await tick(80);
    expect({ a: line(a), b: line(b) }).toEqual({ a: IT.offerYes, b: IT.offerYes });
  });

  it("Yes taken in tab A before its wait reached tab B: both show the line", async () => {
    const { s, a, b } = await twoTabs([async () => taken()]);
    a.button(HO.yes)!.click();
    await until(() => a.$(".ga-handoff"));
    answersKept();
    s.update(waitingNow());
    await until(() => !b.card());
    await tick(80);
    expect({ a: line(a), b: line(b) }).toEqual({ a: IT.offerYes, b: IT.offerYes });
  });

  it("No in tab A closes the same offer in tab B with A's line", async () => {
    const { a, b } = await twoTabs([]);
    a.button(HO.no)!.click();
    await until(() => !a.card());
    answersKept();
    await until(() => !b.card());
    expect({ a: line(a), b: line(b) }).toEqual({ a: IT.offerNo, b: IT.offerNo });
  });

  it("the offer gone by because a wait started elsewhere (nothing kept for it): another answer kept leaves its question line", async () => {
    const { s, a, b } = await twoTabs([]);
    s.update(waitingNow());
    await until(() => !a.card() && !b.card());
    localStorage.setItem("m-ai-a:wgt_1:offers", JSON.stringify(["nmsg_old"]));
    answersKept();
    await tick(80);
    expect({ a: line(a), b: line(b) }).toEqual({ a: HO.question, b: HO.question });
  });

  for (const status of [500, 429]) {
    it(`Yes in tab A fails (${status}) after tab B's Yes was taken: A waits as B asked, with B's line and no failure to retry`, async () => {
      const h = held();
      const failed = json({ error: { code: status === 429 ? "rate_limited" : "internal", message: "no" } }, status);
      const { s, a, b } = await twoTabs([() => h.done.then(() => failed), async () => taken()]);
      a.button(HO.yes)!.click();
      await until(() => s.handoffs().length === 1);
      b.button(HO.yes)!.click();
      await until(() => b.$(".ga-handoff"));
      answersKept();
      s.update(waitingNow());
      await until(() => !a.waitBar().hidden);
      // Not even for a moment: an alert put in and taken out is still read out.
      let alerted = false;
      new MutationObserver((records) => (alerted ||= records.some((r) => [...r.addedNodes].some((n) => (n as Element).classList?.contains("ga-banner"))))).observe(a.root, { childList: true, subtree: true });
      h.release();
      await tick(150);
      expect({ aLine: line(a), bLine: line(b), aWaiting: !a.waitBar().hidden, alerted, aPerson: a.person()!.getAttribute("aria-label") }).toEqual({
        aLine: IT.offerYes,
        bLine: IT.offerYes,
        aWaiting: true,
        alerted: false,
        aPerson: IT.handoffRequested,
      });
    });
  }

  it("a control: Yes fails in one tab while nothing waits: the failure shows", async () => {
    const failed = json({ error: { code: "internal", message: "no" } }, 500);
    const { a } = await twoTabs([async () => failed]);
    a.button(HO.yes)!.click();
    await until(() => a.$(".ga-banner"));
    expect(a.$(".ga-banner")!.textContent).toContain(IT.handoffFailed);
  });

  it("Yes fails at once in tab A, then tab B's Yes is taken: A's failure goes once the visitor waits", async () => {
    const failed = json({ error: { code: "internal", message: "no" } }, 500);
    const { s, a, b } = await twoTabs([async () => failed, async () => taken()]);
    a.button(HO.yes)!.click();
    await until(() => a.$(".ga-banner"));
    b.button(HO.yes)!.click();
    await until(() => b.$(".ga-handoff"));
    answersKept();
    s.update(waitingNow());
    await until(() => !a.waitBar().hidden);
    await tick(80);
    expect({ aBanner: a.$(".ga-banner")?.textContent ?? null, aLine: line(a), aPerson: a.person()!.getAttribute("aria-label") }).toEqual({
      aBanner: null,
      aLine: IT.offerYes,
      aPerson: IT.handoffRequested,
    });
  });

  it("No in tab B while tab A's Yes is on its way, then A's is taken: both show Yes, as a reload would", async () => {
    const h = held();
    const { s, a, b } = await twoTabs([() => h.done.then(taken)]);
    a.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1);
    b.button(HO.no)!.click();
    await until(() => !b.card());
    answersKept();
    await until(() => !a.card());
    // Meanwhile A shows B's answer, until its own is taken.
    expect(line(a)).toBe(IT.offerNo);
    h.release();
    await until(() => a.$(".ga-handoff"));
    answersKept();
    await tick(80);
    expect({ a: line(a), b: line(b), kept: localStorage.getItem(KEY) }).toEqual({ a: IT.offerYes, b: IT.offerYes, kept: JSON.stringify(["ymsg_a"]) });
  });

  describe("one tab, and answers kept by another", () => {
    const keptElsewhere = (answers: string[]) => {
      localStorage.setItem(KEY, JSON.stringify(answers));
      answersKept();
    };
    async function one() {
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      server({ conversation: conv(), messages: [question, offer] });
      const w = tab();
      await until(() => w.button(HO.yes));
      return w;
    }

    it("the card has the focus and another tab answers it: its line, nothing read out, the focus on the input", async () => {
      const w = await one();
      listen(w);
      w.button(HO.yes)!.focus();
      keptElsewhere(["ymsg_a"]);
      await until(() => !w.card());
      await tick(150);
      expect({ line: line(w), said: w.said.filter(Boolean), focus: w.root.activeElement }).toEqual({ line: IT.offerYes, said: [], focus: w.$(".ga-input") });
    });

    it("answered here, then its answer leaves what is kept (newer answers, or none): the line stays", async () => {
      const w = await one();
      w.button(HO.no)!.click();
      await until(() => !w.card());
      keptElsewhere(Array.from({ length: 20 }, (_, i) => `ymsg_x${i}`));
      await tick(50);
      expect(line(w)).toBe(IT.offerNo);
      localStorage.removeItem(KEY);
      answersKept();
      await tick(50);
      expect(line(w)).toBe(IT.offerNo);
    });

    it("another message's answer kept elsewhere leaves the open card open", async () => {
      const w = await one();
      keptElsewhere(["nmsg_other"]);
      await tick(50);
      expect(!!w.button(HO.yes)).toBe(true);
    });

    // A «No» never replaces a «Sì» that was taken: a person was asked.
    async function waitingAfterYes() {
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const s = server({ conversation: conv(), messages: [question, offer] });
      const w = tab();
      await until(() => w.button(HO.yes) && s.follows.length === 1);
      return { s, w };
    }

    it("this tab's Yes was taken, then another tab keeps No for the same offer: the line stays Yes, and Yes is kept again", async () => {
      const { w } = await waitingAfterYes();
      w.button(HO.yes)!.click();
      await until(() => w.$(".ga-handoff") && !w.waitBar().hidden);
      keptElsewhere(["nmsg_a"]);
      await tick(80);
      expect({ waiting: !w.waitBar().hidden, line: line(w), kept: localStorage.getItem(KEY) }).toEqual({ waiting: true, line: IT.offerYes, kept: JSON.stringify(["ymsg_a"]) });
    });

    it("No pressed here just after another tab kept its taken Yes (its event not here yet): Yes stays kept and shows", async () => {
      const { s, w } = await waitingAfterYes();
      localStorage.setItem(KEY, JSON.stringify(["ymsg_a"]));
      w.button(HO.no)!.click();
      answersKept();
      s.update(waitingNow());
      await until(() => !w.waitBar().hidden);
      await tick(80);
      expect({ kept: localStorage.getItem(KEY), line: line(w) }).toEqual({ kept: JSON.stringify(["ymsg_a"]), line: IT.offerYes });
    });
  });

  // The focus once the card goes: the input after a mouse, the conversation after a finger or a pen (no keyboard opens).
  for (const [pointerType, where] of [["mouse", ".ga-input"], ["touch", ".ga-body"], ["pen", ".ga-body"]] as const) {
    it(`the person button's card answered Yes with a ${pointerType}: the focus goes to ${where === ".ga-input" ? "the input" : "the conversation"}`, async () => {
      const press = (el: Element) => {
        el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true, pointerType }));
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, composed: true, pointerType }));
        (el as HTMLElement).click();
      };
      const s = server({ conversation: conv(), messages: [question] });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => w.person()?.hidden === false && s.follows.length === 1);
      press(w.person()!);
      await until(() => w.button(HO.yes));
      press(w.button(HO.yes)!);
      await until(() => w.$(".ga-handoff"));
      await tick(80);
      expect(w.root.activeElement).toBe(w.$(where));
    });
  }
});

describe("operator hours (1.0.49)", () => {
  const NOTE = "m-ai-a:wgt_1:handoff";
  const OPEN = "Una persona del team è disponibile fino alle 17:30.";
  const CLOSED = "Al momento non c'è nessuno del team disponibile. Il team torna domani alle 9:00.";
  const RECORDED = "Ho inoltrato la richiesta al team. Al momento non c'è nessuno disponibile. Il team torna domani alle 9:00: la risposta arriverà qui.";
  const closed = (opensIn = 3600_000) => config({ availability: { open: false, opensAt: iso(opensIn) } }, { availability: BACK });
  /** POST …/handoff outside hours: not passed on (contact mode) or passed on for when the team is back (message mode). */
  const outside =
    (recorded: boolean, opensAt: string): Route =>
    (path, method) =>
      path === "/v1/conversations/conv_1/handoff" && method === "POST"
        ? json({ message: recorded ? RECORDED : CLOSED, url: PAGE, requestedAt: iso(-1000), expiresAt: null, recorded, available: false, opensAt })
        : undefined;
  /** Removes the tabs of a loop's step, so the next step starts with none. */
  const unmount = () => {
    for (const handle of mounted.splice(0)) handle.destroy();
  };

  /** The start screen's way to a person with the team's state (1.0.55): its dot, name and state, or null without one. */
  const row = (w: Tab) => {
    const r = w.$<HTMLButtonElement>(".ga-team");
    return r && !r.hidden ? { open: r.dataset.open, name: r.querySelector("b")!.textContent, state: r.querySelector(".ga-team-text > span")!.textContent } : null;
  };

  it("the start screen says whether someone answers now, and when the team is back, under the way to a person (1.0.55)", async () => {
    const cases: [Json, { open: string; name: string; state: string } | null][] = [
      [closed(), { open: "false", name: IT.talkToHuman, state: BACK }],
      [config({ availability: { open: true, closesAt: iso(3600_000) } }, { availability: OPEN }), { open: "true", name: IT.talkToHuman, state: OPEN }],
      // The button's own name, as the assistant's settings give it.
      [config({ label: "Scrivi all'URP", availability: { open: false, opensAt: iso(3600_000) } }, { availability: BACK }), { open: "false", name: "Scrivi all'URP", state: BACK }],
      // Without operator hours, as before: no state to say, no row.
      [config(), null],
      // Handoff off: the server sends neither; nothing either way.
      [config({ enabled: false, availability: { open: false, opensAt: iso(3600_000) } }, { availability: BACK }), null],
    ];
    for (const [cfg, want] of cases) {
      server({ config: cfg });
      const w = tab();
      await until(() => w.$(".ga-suggestion"));
      expect(row(w)).toEqual(want);
      // The header's person button says the same: its dot, and its name with the state.
      const p = w.$<HTMLButtonElement>(`.ga-icon-btn[aria-label^="${want?.name ?? IT.talkToHuman}"]`)!;
      expect(p.dataset.open ?? null).toBe(want?.open ?? null);
      if (want) expect(p.getAttribute("aria-label")).toBe(`${want.name}. ${want.state}`);
      // Read before the questions: under the greeting, above the suggestions; a button, named by what it shows.
      if (want) {
        const start = w.$(".ga-welcome")!;
        const team = w.$(".ga-team")!;
        expect(team.tagName).toBe("BUTTON");
        expect(team.textContent).toBe(`${want.name}${want.state}`);
        expect(start.querySelector(".ga-greet")!.compareDocumentPosition(team) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(team.compareDocumentPosition(start.querySelector(".ga-suggestions")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      unmount();
    }
  });

  it("an English visitor of a site with Italian texts only: the start screen's line is marked as Italian (1.0.56)", async () => {
    server({ config: closed() });
    const w = tab("en");
    await until(() => row(w));
    const state = w.$(".ga-team-text > span")!;
    expect([state.textContent, state.getAttribute("lang")]).toEqual([BACK, "it"]);
  });

  it("an English visitor there while the settings have that line in English too, with the same return: read in English, on the person button too (1.0.56)", async () => {
    const EN = "The team is back on Monday at 9:00.";
    const at = iso(3600_000);
    const cfg = config({ availability: { open: false, opensAt: at } }, { availability: BACK });
    (cfg.handoff as Json).returns = [
      { teams: ["Tributi"], at: iso(7200_000), texts: { it: "no", en: "no" } },
      { teams: [null], at, texts: { it: BACK, en: EN } },
    ];
    server({ config: cfg });
    const w = tab("en");
    await until(() => row(w));
    const state = w.$(".ga-team-text > span")!;
    await until(() => state.textContent === EN);
    expect(state.getAttribute("lang")).toBe("en");
    expect(w.$(`.ga-icon-btn[aria-label$="${EN}"]`)!.getAttribute("lang")).toBe("en");
    unmount();
    // Someone answers now: the settings have only the Italian line, marked as such.
    const open = config({ availability: { open: true, opensAt: null, closesAt: iso(3600_000) } }, { availability: OPEN });
    (open.handoff as Json).returns = [{ teams: ["Tributi"], at: null, texts: { it: "no", en: "no" } }];
    server({ config: open });
    const v = tab("en");
    await until(() => row(v));
    const now = v.$(".ga-team-text > span")!;
    expect([now.textContent, now.getAttribute("lang")]).toEqual([OPEN, "it"]);
  });

  it("the start screen's row asks for a person as the header's button does, and goes while the request is open", async () => {
    // Asked first: the card in the conversation.
    server({ config: closed() });
    const w = tab();
    await until(() => row(w));
    w.$<HTMLButtonElement>(".ga-team")!.click();
    await until(() => w.card());
    unmount();
    // Not asked first: the request is sent, and nothing of the start screen's row is left.
    const s = server({ config: config({ confirm: false, availability: { open: true, closesAt: iso(3600_000) } }, { availability: OPEN }) });
    const v = tab();
    await until(() => row(v));
    v.$<HTMLButtonElement>(".ga-team")!.click();
    await until(() => s.handoffs().length === 1);
    await until(() => v.person()?.getAttribute("aria-disabled") === "true");
    expect(row(v)).toBeNull();
  });

  it("the start screen's row follows the settings read again: the team's opening passed, it says someone answers now", async () => {
    let cfg = closed(300);
    server({ route: (path) => (path.endsWith("/config") ? json(cfg) : undefined) });
    const w = tab();
    await until(() => row(w)?.open === "false");
    cfg = config({ availability: { open: true, closesAt: iso(3600_000) } }, { availability: OPEN });
    await tick(350);
    // Opened again after the opening it said: the settings are read again, and the row says what they say now.
    w.handle.close();
    w.handle.open();
    await until(() => row(w)?.open === "true");
    expect(row(w)).toEqual({ open: "true", name: IT.talkToHuman, state: OPEN });
  });

  it("with the help center's tabs: the row on Home, after the way into the chat, not in the empty chat too", async () => {
    server({ config: { ...closed(), features: { feedback: true, sources: true, history: true, helpCenter: true } } });
    const w = tab();
    await until(() => w.$(".ga-ask"));
    expect(row(w)).toEqual({ open: "false", name: IT.talkToHuman, state: BACK });
    expect(w.$(".ga-ask")!.nextElementSibling).toBe(w.$(".ga-team"));
    w.$<HTMLButtonElement>(".ga-ask")!.click();
    await until(() => !w.$(".ga-ask"));
    expect(w.$(".ga-team")).toBeNull();
  });

  it("on Home, a request made in another tab: the row goes, as the header's button says it is asked", async () => {
    const tabs = { features: { feedback: true, sources: true, history: true, helpCenter: true } };
    const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD };
    const s = server({ config: { ...closed(), ...tabs }, messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const w = tab();
    await until(() => s.follows.length === 1 && w.$(".ga-ask") && row(w));
    s.update({ handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: iso(179_000) });
    await until(() => w.person()?.getAttribute("aria-disabled") === "true");
    expect(w.$(".ga-ask")).not.toBeNull();
    expect(row(w)).toBeNull();
  });

  it("on Home drawn again while a request is open: no row under the way into the chat (1.0.55)", async () => {
    const tabs = { features: { feedback: true, sources: true, history: true, helpCenter: true } };
    const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD };
    const s = server({ config: { ...closed(), ...tabs }, messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const w = tab();
    await until(() => s.follows.length === 1 && w.$(".ga-ask") && row(w));
    s.update({ handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: iso(179_000) });
    await until(() => w.person()?.getAttribute("aria-disabled") === "true");
    // To the conversation and back: Home is drawn again, with the request still open.
    w.$<HTMLButtonElement>(".ga-ask")!.click();
    await until(() => !w.$(".ga-ask"));
    w.$$(".ga-tab")[0]!.click();
    await until(() => w.$(".ga-ask"));
    expect(row(w)).toBeNull();
  });

  it("while nobody can answer, the row is named by what a tap does: a request left, or the office's contacts; the handoff's name while someone can", async () => {
    const cases: [Json, string][] = [
      [config({ label: "Scrivi all'URP", availability: { open: false, opensAt: iso(3600_000), recorded: true } }, { availability: BACK }), IT.teamLeave],
      [config({ label: "Scrivi all'URP", availability: { open: false, opensAt: iso(3600_000), recorded: false } }, { availability: BACK }), IT.teamContacts],
      [config({ label: "Scrivi all'URP", availability: { open: false, opensAt: null, closesAt: null, recorded: true } }, { availability: BACK }), IT.teamLeave],
      [config({ label: "Scrivi all'URP", availability: { open: true, closesAt: iso(3600_000), recorded: true } }, { availability: OPEN }), "Scrivi all'URP"],
    ];
    for (const [cfg, name] of cases) {
      server({ config: cfg });
      const w = tab();
      await until(() => row(w));
      expect(row(w)!.name).toBe(name);
      unmount();
    }
    expect([IT.teamLeave, IT.teamContacts]).toEqual(["Lasciare una richiesta al team", "Contatti dell'ufficio"]);
  });

  it("the row on screen reads the settings again at each whole minute while the page is visible, not while it is hidden (1.0.55)", async () => {
    // The clock moved so that the next whole minute is near: the read at it comes `ms` after (60.5 s at most).
    const real = Date.now.bind(Date);
    let shift = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
    onTestFinished(() => clock.mockRestore());
    const near = (ms: number) => {
      shift = 60500 - ms - (real() % 60e3);
    };
    let cfg = closed();
    const s = server({ route: (path) => (path.endsWith("/config") ? json(cfg) : undefined) });
    const reads = () => s.sent.filter((r) => r.path.endsWith("/config")).length;
    const w = tab();
    w.handle.open();
    await until(() => row(w)?.open === "false");
    // Hidden: the minute passes, nothing is read.
    near(700);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    const hidden = reads();
    await tick(1200);
    expect(reads()).toBe(hidden);
    // Visible again: read at once. Someone switched Available on meanwhile: the row says so, without an open or a press.
    cfg = config({ availability: { open: true, closesAt: iso(3600_000) } }, { availability: OPEN });
    near(900);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    document.dispatchEvent(new Event("visibilitychange"));
    await until(() => row(w)?.open === "true", 500);
    // At the next whole minute (midnight, the hours' opening or closing): read again.
    cfg = closed();
    await until(() => row(w)?.open === "false", 2500);
    expect(reads()).toBe(hidden + 2);
  });

  /** The clock moved so that the next whole minute, when the settings are read again, comes `ms` from now. */
  const nearMinute = (ms: number) => {
    if (vi.isMockFunction(Date.now)) vi.mocked(Date.now).mockRestore();
    const real = Date.now.bind(Date);
    const shift = 60500 - ms - (real() % 60e3);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
    onTestFinished(() => clock.mockRestore());
  };
  const helpTabs = { features: { feedback: true, sources: true, history: true, helpCenter: true } };

  it("in the chat the settings are read again at the whole minute too: the person button follows, and Home shows it on return (1.0.55)", async () => {
    nearMinute(2000);
    let cfg: Json = { ...closed(), ...helpTabs };
    server({ route: (path) => (path.endsWith("/config") ? json(cfg) : undefined) });
    const w = tab();
    w.handle.open();
    await until(() => w.$(".ga-ask") && row(w)?.open === "false");
    w.$<HTMLButtonElement>(".ga-ask")!.click();
    await until(() => !w.$(".ga-ask"));
    // Someone switches Available on while the visitor is in the chat.
    cfg = { ...config({ availability: { open: true, closesAt: iso(3600_000) } }, { availability: OPEN }), ...helpTabs };
    await until(() => w.person()?.dataset.open === "true", 4000);
    w.$$(".ga-tab")[0]!.click();
    await until(() => w.$(".ga-ask"));
    expect(row(w)).toEqual({ open: "true", name: IT.talkToHuman, state: OPEN });
  });

  it("in the chat, the closing time passes: at the whole minute the person button no longer says someone answers (1.0.55)", async () => {
    nearMinute(2000);
    let cfg: Json = { ...config({ availability: { open: true, closesAt: iso(1500) } }, { availability: OPEN }), ...helpTabs };
    server({ route: (path) => (path.endsWith("/config") ? json(cfg) : undefined) });
    const w = tab();
    w.handle.open();
    await until(() => w.$(".ga-ask") && row(w)?.open === "true");
    w.$<HTMLButtonElement>(".ga-ask")!.click();
    await until(() => !w.$(".ga-ask"));
    cfg = { ...closed(), ...helpTabs };
    await until(() => w.person()?.dataset.open === "false", 4000);
    expect(w.person()!.getAttribute("aria-label")).toBe(`${IT.talkToHuman}. ${BACK}`);
  });

  it("the minute's read redraws nothing that did not change: a focused privacy link keeps the focus, the notice block's links stay (1.0.55)", async () => {
    nearMinute(2000);
    const privacy = "https://www.comune.example.com/privacy";
    const cfg = { ...closed(), privacyAck: { version: "v1", url: privacy, texts: {}, reaskDays: null } };
    (cfg.theme as Json).privacyUrl = privacy;
    const s = server({ route: (path) => (path.endsWith("/config") ? json(cfg) : undefined) });
    const reads = () => s.sent.filter((r) => r.path.endsWith("/config")).length;
    const w = tab();
    w.handle.open();
    await until(() => row(w) && w.$(".ga-disclaimer a") && w.$(".ga-ack-text a"));
    const footer = w.$<HTMLAnchorElement>(".ga-disclaimer a")!;
    const notice = w.$<HTMLAnchorElement>(".ga-ack-text a")!;
    footer.focus();
    expect(w.root.activeElement).toBe(footer);
    const before = reads();
    await until(() => reads() > before, 4000);
    await tick(100);
    expect(w.root.activeElement).toBe(footer);
    expect(footer.isConnected && notice.isConnected).toBe(true);
    expect(w.$(".ga-ack-text a")).toBe(notice);
  });

  it("taken off the page while the minute's read is on its way: no clock is left behind (1.0.55)", async () => {
    nearMinute(1500);
    let release: (() => void) | null = null;
    let n = 0;
    const s = server({
      route: (path) => {
        if (!path.endsWith("/config")) return undefined;
        n++;
        return n === 2 ? new Promise<Response>((r) => (release = () => r(json(closed())))) : json(closed());
      },
    });
    const reads = () => s.sent.filter((r) => r.path.endsWith("/config")).length;
    const w = tab();
    w.handle.open();
    await until(() => row(w)?.open === "false");
    await until(() => release !== null, 3000);
    w.handle.destroy();
    mounted.splice(mounted.indexOf(w.handle), 1);
    // The next whole minute near again: a clock armed by the late read would read once more.
    nearMinute(800);
    release!();
    await tick(1800);
    expect(reads()).toBe(2);
  });

  it("the person button: a dot for open or closed and, in its name, the team's availability; as before without hours", async () => {
    server({ config: closed() });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    expect([w.person()!.dataset.open, w.person()!.getAttribute("aria-label"), w.person()!.title]).toEqual(["false", `${IT.talkToHuman}. ${BACK}`, `${IT.talkToHuman}. ${BACK}`]);
    unmount();
    server();
    const v = tab();
    await until(() => v.person()?.hidden === false);
    expect([v.person()!.dataset.open, v.person()!.getAttribute("aria-label")]).toEqual([undefined, IT.talkToHuman]);
  });

  it("the person button is a headset, not a lone figure (a personal area on many sites); an icon with its name read out", async () => {
    server({ config: closed() });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    const p = w.person()!;
    expect(p.querySelector("svg")!.outerHTML).toBe(new DOMParser().parseFromString(I.headset, "text/html").body.firstElementChild!.outerHTML);
    expect(p.innerHTML).not.toContain(I.person);
    // No words beside it: the header's room is the assistant's name's.
    expect(p.textContent).toBe("");
    expect(p.getAttribute("aria-label")).toBe(`${IT.talkToHuman}. ${BACK}`);
  });

  it("not passed on outside hours: the message and the office's contacts only; no wait, nothing kept, the button stays free", async () => {
    const s = server({ config: closed(), route: outside(false, iso(15 * 3600_000)) });
    const w = tab();
    listen(w);
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => w.$(".ga-busy"));
    await tick(80);
    const box = w.$(".ga-busy")!;
    expect(box.firstElementChild!.textContent).toBe(CLOSED);
    expect([...box.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([PAGE, "tel:+390612345678", "mailto:urp@comune.example.com"]);
    expect(w.waitBar().hidden).toBe(true);
    expect(w.person()!.getAttribute("aria-disabled")).toBeNull();
    expect(localStorage.getItem(NOTE)).toBeNull();
    expect(s.handoffs()).toHaveLength(1);
    expect(w.said.join(" ")).toContain(CLOSED);
    expect(w.said.join(" ")).not.toContain(IT.handoffWaiting);
  });

  describe("the leave-a-contact form (1.0.49)", () => {
    const PRIVACY = "https://www.comune.example.com/privacy";
    const withForm = (on: boolean) => {
      const cfg = closed();
      (cfg.features as Json).contactForm = on;
      (cfg.theme as Json).privacyUrl = PRIVACY;
      return cfg;
    };
    const CONTACT = "/v1/conversations/conv_1/handoff/contact";
    /** `own`: answers a contact first (undefined: the contact is taken). */
    const contactRoute =
      (opensAt: string, own?: Route): Route =>
      (path, method, body) =>
        own?.(path, method, body) ??
        (path === CONTACT && method === "POST"
          ? json({ message: RECORDED, url: PAGE, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt, body })
          : outside(false, opensAt)(path, method, body));
    const askOutside = async (on: boolean, own?: Route, theme: Json = {}) => {
      const opensAt = iso(15 * 3600_000);
      const cfg = withForm(on);
      Object.assign(cfg.theme as Json, theme);
      const s = server({ config: cfg, route: contactRoute(opensAt, own) });
      const w = tab();
      listen(w);
      await until(() => w.person()?.hidden === false);
      w.person()!.click();
      await until(() => w.button(HO.yes));
      w.button(HO.yes)!.click();
      await until(() => w.$(".ga-busy"));
      await tick(80);
      return { s, w, sent: () => s.sent.filter((r) => r.path === "/v1/conversations/conv_1/handoff/contact") };
    };

    it("off (the default): only the office's contacts, no form", async () => {
      const { w } = await askOutside(false);
      expect(w.$(".ga-contact-form")).toBeNull();
      unmount();
      server({ config: closed(), route: outside(false, iso(3600_000)) });
      const v = tab();
      await until(() => v.person()?.hidden === false);
      v.person()!.click();
      await until(() => v.button(HO.yes));
      v.button(HO.yes)!.click();
      await until(() => v.$(".ga-busy"));
      await tick(80);
      expect(v.$(".ga-contact-form")).toBeNull();
    });

    describe("what is typed in the form, while the visitor goes away and comes back (1.0.58)", () => {
      const TYPED = ["mario.rossi@example.com", "", "Vorrei sapere\nlo stato della pratica."];
      const FIELDS = ".ga-contact-form input, .ga-contact-form textarea";
      const values = (w: Tab) => w.$$(FIELDS).map((f) => (f as HTMLInputElement).value);
      const item = (w: Tab, text: string) => (w.$$("[role=menuitem]") as HTMLButtonElement[]).find((b) => b.textContent === text)!;
      /** The form filled in, with the chat set to start again (`mode`) after a close. */
      const typed = async (mode: "new" | "ask") => {
        // History's list, for the way back; the conversation has the visitor's question.
        const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD };
        const own: Route = (path, method) => {
          if (path === "/v1/conversations" && method === "GET") return json({ items: [{ ...conv(), title: "Pratica" }], nextCursor: null });
          if (path === "/v1/conversations/conv_1/messages") return json({ items: [question], nextCursor: null });
          return undefined;
        };
        const r = await askOutside(true, own, { resumeConversation: mode });
        r.w.$$(FIELDS).forEach((f, i) => {
          (f as HTMLInputElement).value = TYPED[i]!;
          f.dispatchEvent(new Event("input", { bubbles: true }));
        });
        /** Closed and opened again: nothing of the conversation shows, `back` leads to it. */
        const reopen = async (back: string) => {
          r.w.handle.close();
          await tick();
          r.w.handle.open();
          await until(() => r.w.$(back));
          expect(r.w.$(".ga-contact-form")).toBeNull();
        };
        return { ...r, reopen };
      };

      for (const [mode, back] of [["new", ".ga-previous"], ["ask", ".ga-resume .ga-btn-primary"]] as const)
        it(`closed and opened again, then continued (${mode}): the form comes back with it, and the browser keeps nothing of it`, async () => {
          const { w, sent, reopen } = await typed(mode);
          for (let i = 0; i < 2; i++) {
            await reopen(back);
            w.$<HTMLButtonElement>(back)!.click();
            await until(() => w.$(".ga-contact-form"));
            expect(values(w)).toEqual(TYPED);
          }
          for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) expect(s.getItem(s.key(i)!)).not.toContain("mario.rossi");
          // Sent, it is not offered nor filled in again.
          w.$<HTMLButtonElement>(".ga-contact-form button[type=submit]")!.click();
          await until(() => w.$(".ga-contact-sent"));
          expect(sent().map((r) => r.body)).toEqual([{ email: TYPED[0], message: TYPED[2] }]);
          w.handle.close();
          await tick();
          w.handle.open();
          // A request waits now: "new" shows its conversation as it was.
          await until(() => w.$(back) || w.$(".ga-msg-user"));
          w.$<HTMLButtonElement>(back)?.click();
          await until(() => w.$(".ga-msg-user"));
          await tick(80);
          expect(values(w).join("")).toBe("");
        });

      for (const how of ["menu", "question"] as const)
        it(`a new conversation chosen (${how}): what was typed is gone, also when History opens the old one again`, async () => {
          const { w, reopen } = await typed("ask");
          if (how === "menu") item(w, IT.newChat).click();
          else {
            await reopen(".ga-resume");
            (w.$$(".ga-resume .ga-btn") as HTMLButtonElement[]).find((b) => b.textContent === IT.newChat)!.click();
          }
          await until(() => w.$(".ga-welcome") && !w.$(".ga-contact-form") && !w.$(".ga-resume"));
          item(w, IT.history).click();
          await until(() => w.$(".ga-history-open"));
          w.$<HTMLButtonElement>(".ga-history-open")!.click();
          await until(() => w.$(".ga-contact-form"));
          expect(values(w)).toEqual(["", "", ""]);
        });
    });

    for (const changed of [false, true])
      it(`taken past the limit, after the form said that it failed: ${changed ? "what was typed since stays" : "thanked for then, and the focus stays where it is"} (1.0.59)`, async () => {
        const { w } = await askOutside(true);
        let answer!: (r: unknown) => void;
        const late = new Promise((r) => (answer = r));
        const sending = vi.spyOn(Client.prototype, "handoffContact").mockImplementation(async () => {
          throw Object.assign(new ApiError(0, "timeout", "no answer in time"), { late });
        });
        onTestFinished(() => sending.mockRestore());
        const email = w.$<HTMLInputElement>(".ga-contact-form input")!;
        email.value = "mario.rossi@example.com";
        w.$<HTMLButtonElement>(".ga-contact-form button[type=submit]")!.click();
        await until(() => w.$$(".ga-contact-error").some((e) => e.textContent === IT.contactFormFailed));
        w.$(".ga-input")!.focus();
        if (changed) email.value = "maria.rossi@example.com";
        answer({ message: RECORDED, url: PAGE, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false });
        await tick(80);
        expect(w.$(".ga-contact-sent")?.textContent).toBe(changed ? undefined : SENT);
        expect(w.$(".ga-subtitle")!.textContent === IT.handoffRequested).toBe(!changed);
        expect(w.root.activeElement).toBe(w.$(".ga-input"));
      });

    it("a contact on its way: the other tabs hear in which conversation, also when it is refused (1.0.56)", async () => {
      const { w, sent } = await askOutside(true, (path) => (path === CONTACT ? json({ error: { code: "internal_error", message: "no" } }, 500) : undefined));
      const heard: unknown[] = [];
      const there = new BroadcastChannel("m-ai-a:wgt_1:tabs");
      there.onmessage = (e: MessageEvent) => void heard.push(e.data);
      const form = w.$<HTMLFormElement>(".ga-contact-form")!;
      form.querySelector<HTMLInputElement>("input[type=email]")!.value = "maria@example.com";
      form.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
      await until(() => sent().length && heard.length);
      expect(heard).toEqual([{ p: "conv_1" }]);
      there.close();
    });

    it("on: labelled fields, the privacy line with the notice, checks announced on the field, then sent and thanked", async () => {
      const { w, sent } = await askOutside(true);
      const form = w.$<HTMLFormElement>(".ga-contact-form")!;
      expect(form).not.toBeNull();
      const email = form.querySelector<HTMLInputElement>("input[type=email]")!;
      const phone = form.querySelector<HTMLInputElement>("input[type=tel]")!;
      const message = form.querySelector<HTMLTextAreaElement>("textarea")!;
      // Every field has its label; the form is named by its title.
      for (const el of [email, phone, message]) expect(form.querySelector(`label[for="${el.id}"]`)?.textContent).toBeTruthy();
      expect(form.getAttribute("aria-labelledby")).toBe(form.querySelector("b")!.id);
      expect(form.querySelector(".ga-contact-privacy")!.textContent).toContain(IT.contactFormPrivacy);
      expect(form.querySelector<HTMLAnchorElement>(".ga-contact-privacy a")!.getAttribute("href")).toBe(PRIVACY);
      const submit = () => form.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
      // Each field's error right under it (1.0.55).
      const errorOf = (field: HTMLElement) => field.parentElement!.querySelector<HTMLElement>(".ga-contact-error")!;
      const error = errorOf(email);
      // Nothing: asks for an e-mail or a phone, on the e-mail field; nothing is sent.
      submit();
      await tick();
      expect([error.hidden, error.getAttribute("role"), error.textContent]).toEqual([false, "alert", IT.contactFormNeeded]);
      expect([email.getAttribute("aria-invalid"), email.getAttribute("aria-describedby")]).toEqual(["true", error.id]);
      expect(w.root.activeElement).toBe(email);
      // A wrong phone: said under the phone field, the e-mail's cleared.
      phone.value = "chiamatemi";
      submit();
      await tick();
      expect([errorOf(phone).textContent, phone.getAttribute("aria-invalid"), phone.getAttribute("aria-describedby"), w.root.activeElement]).toEqual([IT.contactPhoneInvalid, "true", errorOf(phone).id, phone]);
      expect([error.hidden, email.getAttribute("aria-invalid"), email.hasAttribute("aria-describedby")]).toEqual([true, "false", false]);
      // Both wrong: each under its own field, the focus on the first.
      email.value = "mario@";
      submit();
      await tick();
      expect([error.textContent, errorOf(phone).textContent, w.root.activeElement]).toEqual([IT.contactEmailInvalid, IT.contactPhoneInvalid, email]);
      email.value = "";
      expect(sent()).toHaveLength(0);
      phone.value = "";
      email.value = " mario.rossi@example.com ";
      message.value = "Vorrei sapere lo stato della mia pratica.";
      submit();
      await until(() => w.$(".ga-contact-sent"));
      expect(sent().map((r) => r.body)).toEqual([{ email: "mario.rossi@example.com", message: "Vorrei sapere lo stato della mia pratica." }]);
      const done = w.$(".ga-contact-sent")!;
      expect([done.textContent, w.root.activeElement]).toEqual([SENT, done]);
      expect(w.$(".ga-contact-form")).toBeNull();
      await until(() => w.said.join(" ").includes(SENT));
      // The request it made is left for the team (1.0.54): the thanks is the one state shown, no wait above the input, and
      // the header says the request was sent (short enough for a phone with large text).
      await tick(80);
      expect([w.waitBar().hidden, w.$(".ga-subtitle")!.textContent]).toEqual([true, IT.handoffRequested]);
      expect(w.$(".ga-contact-sent")!.textContent).toBe(SENT);
    });

    it("not taken by the server, or not sent: the form's own error, by its button, no field marked (1.0.54)", async () => {
      const { w, sent } = await askOutside(true, (path, method) =>
        path === CONTACT && method === "POST" ? json({ error: { code: "invalid_request", message: "no" } }, 400) : undefined,
      );
      const form = w.$<HTMLFormElement>(".ga-contact-form")!;
      const email = form.querySelector<HTMLInputElement>("input[type=email]")!;
      const error = [...form.querySelectorAll<HTMLElement>(".ga-contact-error")].find((e) => !e.closest(".ga-contact-field"))!;
      email.value = "mario.rossi@example.com";
      form.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
      await until(() => sent().length === 1 && !error.hidden);
      expect([error.textContent, error.previousElementSibling]).toEqual([IT.contactFormInvalid, form.querySelector(".ga-contact-privacy")]);
      for (const el of form.querySelectorAll("input")) expect([el.getAttribute("aria-invalid"), el.getAttribute("aria-describedby")]).toEqual(["false", null]);
    });

    const fill = (w: ReturnType<typeof tab>) => {
      const form = w.$<HTMLFormElement>(".ga-contact-form")!;
      form.querySelector<HTMLInputElement>("input[type=email]")!.value = "mario.rossi@example.com";
      form.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
    };
    const notice = (reaskDays: number | null) => ({ version: "v1", text: "Ho letto l'informativa", markdown: "Ho letto l'[informativa](https://www.comune.example.com/privacy)", links: [], url: PRIVACY, reaskDays });

    it("asked again for the privacy acknowledgement, given here within the days: given again, and the contact goes", async () => {
      localStorage.setItem("m-ai-a:wgt_1:privacyAck", `v1,${Date.now() - 86_400_000}`);
      let acked = false;
      const { w, s, sent } = await askOutside(true, (path, method) => {
        if (path.endsWith("/privacy-ack")) {
          acked = true;
          return json({ required: true, version: "v1", acknowledgedAt: iso(0) });
        }
        if (path === CONTACT && method === "POST" && !acked) return json({ error: { code: "privacy_ack_required", message: "ack", details: notice(30) } }, 428);
        return undefined;
      });
      fill(w);
      await until(() => w.$(".ga-contact-sent"));
      expect(w.$(".ga-contact-sent")!.textContent).toBe(SENT);
      expect(sent()).toHaveLength(2);
      expect(s.sent.map((r) => r.path).filter((p) => /privacy-ack|contact/.test(p))).toEqual([CONTACT, "/v1/conversations/conv_1/privacy-ack", CONTACT]);
    });

    it("asked for an acknowledgement not given here: its notice shows, the form keeps what was typed, nothing failed", async () => {
      const { w, sent } = await askOutside(true, (path, method) =>
        path === CONTACT && method === "POST" ? json({ error: { code: "privacy_ack_required", message: "ack", details: notice(null) } }, 428) : undefined,
      );
      expect(w.$(".ga-ack")?.hidden ?? true).toBe(true);
      fill(w);
      await until(() => w.$(".ga-ack")?.hidden === false);
      expect(sent()).toHaveLength(1);
      const form = w.$<HTMLFormElement>(".ga-contact-form")!;
      expect(form.querySelector<HTMLInputElement>("input[type=email]")!.value).toBe("mario.rossi@example.com");
      expect(form.querySelector<HTMLElement>(".ga-contact-error")!.hidden).toBe(true);
      expect(form.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(false);
    });

    it("past the limits of requests for a person (429): the form says so, not that it failed, and keeps what was typed", async () => {
      const { w, sent } = await askOutside(true, (path, method) =>
        path === CONTACT && method === "POST" ? json({ error: { code: "rate_limited", message: "slow down" } }, 429) : undefined,
      );
      fill(w);
      const shown = () => w.$$(".ga-contact-error").find((e) => !e.hidden);
      await until(() => shown());
      const form = w.$<HTMLFormElement>(".ga-contact-form")!;
      expect(sent()).toHaveLength(1);
      expect([shown()!.textContent, form.querySelector<HTMLInputElement>("input[type=email]")!.value]).toEqual([IT.handoffLimited, "mario.rossi@example.com"]);
    });

    it("a person joined meanwhile (409 handoff_taken): no thanks, the visitor is told to write to them", async () => {
      const { w } = await askOutside(true, (path, method) =>
        path === CONTACT && method === "POST" ? json({ error: { code: "conflict", message: "taken", details: { reason: "handoff_taken" } } }, 409) : undefined,
      );
      fill(w);
      await until(() => w.$(".ga-contact-sent"));
      expect([w.$(".ga-contact-sent")!.textContent, w.$(".ga-contact-form")]).toEqual([IT.contactFormTaken, null]);
      await until(() => w.said.join(" ").includes(IT.contactFormTaken));
      expect(w.said.join(" ")).not.toContain(SENT);
    });
  });

  it("passed on outside hours: the wait says when the team is back (not the minutes), and the request is kept until a day after", async () => {
    const opensAt = iso(15 * 3600_000);
    const s = server({ config: closed(15 * 3600_000), route: outside(true, opensAt) });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1 && !w.waitBar().hidden);
    // Left for the team (1.0.54): nobody is waited for now.
    expect([w.$(".ga-wait-text")!.textContent, w.$(".ga-wait-more")!.textContent]).toEqual([IT.requestLeft, BACK]);
    expect(JSON.parse(localStorage.getItem(NOTE)!)).toMatchObject({ c: "conv_1", o: Date.parse(opensAt) });
    // Hours later, still before the opening: no minutes counted.
    await until(() => s.follows.length === 1);
    s.update({ handoffRequestedAt: iso(-5 * 3600_000), handoffWaitingSince: iso(-5 * 3600_000), handoffExpiresAt: null });
    await tick(80);
    expect([w.$(".ga-wait-text")!.textContent, w.$(".ga-wait-more")!.textContent]).toEqual([IT.requestLeft, BACK]);
  });

  it("a request kept for the opening: until a day after the later of its last activity and the opening; else as before", () => {
    const day = HANDOFF_NOTE_MAX_MS;
    const now = Date.now();
    const cases: [{ t: number; o?: number }, boolean][] = [
      [{ t: now - day - 3600_000, o: now + 3600_000 }, true],
      [{ t: now - day - 3600_000, o: now - day + 60_000 }, true],
      [{ t: now - day - 3600_000, o: now - day - 60_000 }, false],
      [{ t: now - day - 3600_000 }, false],
      [{ t: now - 3600_000 }, true],
    ];
    for (const [n, kept] of cases) {
      const store = new Map([["handoff", JSON.stringify({ c: "conv_1", ...n })]]);
      const client = { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string | null) => (v === null ? store.delete(k) : store.set(k, v)) };
      const human = new Human({} as never, { client } as never);
      expect([n, human.note() !== null, store.has("handoff")]).toEqual([n, kept, kept]);
    }
  });

  it("the assistant's handoff not passed on (run event): its message with the office's contacts, no wait", async () => {
    const answer = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000) };
    server({
      config: config({ confirm: false, availability: { open: false, opensAt: iso(3600_000) } }, { availability: BACK }),
      runs: [
        [
          ["run.started", {}],
          ["message.started", { messageId: "msg_a" }],
          ["handoff.requested", { message: CLOSED, url: PAGE, recorded: false, available: false, opensAt: iso(3600_000) }],
          ["message.completed", { message: answer }],
          ["run.completed", { usage: null }],
        ],
      ],
    });
    const w = tab();
    await until(() => w.$(".ga-input"));
    w.type("Voglio parlare con un operatore");
    await until(() => w.$(".ga-msg-assistant .ga-busy"));
    await tick(80);
    expect(w.$(".ga-msg-assistant .ga-busy")!.textContent).toContain(CLOSED);
    expect(w.$$(".ga-msg-assistant .ga-busy a")).toHaveLength(3);
    expect(w.waitBar().hidden).toBe(true);
    expect(w.person()!.getAttribute("aria-disabled")).toBeNull();
    expect(localStorage.getItem(NOTE)).toBeNull();
  });

  it("the settings are read again at an open once the closing (or opening) time they say has passed", async () => {
    const cases: [Json, number][] = [
      [config({ availability: { open: true, closesAt: iso(-1000) } }, { availability: OPEN }), 2],
      [closed(-1000), 2],
      [closed(3600_000), 1],
      [config(), 1],
    ];
    for (const [cfg, reads] of cases) {
      const s = server({ config: cfg });
      const w = tab();
      await until(() => w.$(".ga-suggestion"));
      w.handle.close();
      w.handle.open();
      await tick(80);
      expect(s.sent.filter((r) => r.path.endsWith("/config")).length).toBe(reads);
      unmount();
    }
  });
});

describe("nobody from the team can answer now (1.0.54)", () => {
  const HANDOFF = "/v1/conversations/conv_1/handoff";
  const NOBODY = "Al momento non c'è nessuno del team disponibile.";
  const AWAY = {
    ...HO,
    away: "Per contattare direttamente l'ufficio:",
    leave: "Lasciare la richiesta al team",
    stay: "Continuare con l'assistente",
    none: "Nessuno del team ha potuto rispondere in tempo. È possibile continuare a scrivere qui all'assistente.",
    leaveNote: "Se la richiesta viene lasciata, il team risponderà qui quando qualcuno sarà disponibile.",
    // The office's contacts named in Italian, as the server gives them in each language (1.0.54).
    contacts: { page: IT.contactPage, call: IT.contactCall, mail: IT.contactMail, newTab: IT.newTab },
  };
  const SOON = "Ho inoltrato la richiesta al team. Al momento non c'è nessuno disponibile. Il team risponderà qui quando qualcuno sarà disponibile.";
  const CLOSED = "Al momento non c'è nessuno del team disponibile. Il team torna domani alle 9:00.";
  /** Within the hours with nobody online: a request is still taken and waits with its limit. */
  const nobody = (extra: Json = {}, page = IT.contactPage) => {
    const c = config({ availability: { open: false, opensAt: null, closesAt: null, recorded: true }, ...extra }, { availability: NOBODY, handoff: { ...AWAY, contacts: { ...AWAY.contacts, page } } });
    (c.features as Json).contactForm = true;
    return c;
  };
  /** A request left while nobody is online: no limit on the wait (1.0.54). */
  const taken: Route = (path, method) =>
    path === HANDOFF && method === "POST" ? json({ message: SOON, url: PAGE, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null }) : undefined;
  const ONLINE = "Una persona del team è disponibile ora.";
  const online = () => config({ availability: { open: true, closesAt: iso(3600_000), recorded: true } }, { availability: ONLINE, handoff: AWAY });
  const hrefs = (el: Element) => [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"));

  it("outside the hours with nothing passed on: the person button shows the office's contacts at once, no card and no Yes", async () => {
    const s = server({
      config: config({ availability: { open: false, opensAt: iso(3600_000), recorded: false } }, { availability: BACK, handoff: AWAY }),
      route: (path, method) =>
        path === HANDOFF && method === "POST" ? json({ message: CLOSED, url: PAGE, requestedAt: iso(-1000), expiresAt: null, recorded: false, available: false, opensAt: iso(3600_000) }) : undefined,
    });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.busy().length === 1);
    await tick(50);
    expect(w.card()).toBeNull();
    expect(w.$$("button").some((b) => b.textContent === HO.yes || b.textContent === AWAY.leave)).toBe(false);
    expect(w.busy()[0]!.firstElementChild!.textContent).toBe(CLOSED);
    expect(hrefs(w.busy()[0]!)).toEqual([PAGE, "tel:+390612345678", "mailto:urp@comune.example.com"]);
    expect([s.handoffs().length, w.waitBar().hidden]).toEqual([1, true]);
  });

  it("the card says nobody is there, then the office's contacts, Leave and Continue; Leave leaves the request, nobody is waited for", async () => {
    const s = server({ config: nobody(), route: taken });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    listen(w);
    w.person()!.click();
    await until(() => w.card());
    const card = w.card()!;
    // Named by what is true now, described by where the contacts are and what leaving the request leads to (the form is on,
    // and not promised: it shows itself after Leave); no question whether to talk to a person.
    expect(w.root.getElementById(card.getAttribute("aria-labelledby")!)!.textContent).toBe(NOBODY);
    const described = card.getAttribute("aria-describedby")!.split(" ").map((id) => w.root.getElementById(id)!);
    expect(described.map((el) => el.textContent)).toEqual([AWAY.away, AWAY.leaveNote]);
    // In the card's language, as the rest of it.
    expect(described[1]!.hasAttribute("lang")).toBe(false);
    // A note under Leave and Continue, the last thing in the card: the buttons come first on a small screen.
    expect(described[1]!.previousElementSibling!.classList.contains("ga-confirm-row")).toBe(true);
    expect(described[1]!.previousElementSibling!.querySelector("button")!.textContent).toBe(AWAY.leave);
    expect(described[1]!.nextElementSibling).toBeNull();
    expect(card.textContent).not.toContain(HO.question);
    expect(hrefs(card)).toEqual([PAGE, "tel:+390612345678", "mailto:urp@comune.example.com"]);
    expect(w.$$(".ga-propose button").map((b) => b.textContent)).toEqual([AWAY.leave, AWAY.stay]);
    expect(s.handoffs()).toHaveLength(0);
    w.button(AWAY.leave)!.click();
    await until(() => s.handoffs().length === 1 && !w.waitBar().hidden);
    // The card becomes what the visitor did; the request's notice says nobody is there now, the leave-a-contact form follows.
    expect(w.notices()).toContain(IT.offerLeft);
    expect(w.$(".ga-handoff")!.textContent).toContain(SOON);
    expect(w.$(".ga-contact-form")).not.toBeNull();
    // Left for the team: no wait for a person, no minutes; one line (the notice says the team answers here once someone is
    // there, at no set time), and the input invites the visitor to say what they need (1.0.54).
    expect([w.$(".ga-wait-text")!.textContent, w.$(".ga-wait-more")!.hidden]).toEqual([IT.requestLeft, true]);
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.placeholder).toBe(IT.writeNeed);
    // Its notice has the office's contacts, in the one look of the card's (1.0.54), not a link of its own.
    expect(hrefs(w.$(".ga-handoff .ga-contacts")!)).toEqual([PAGE, "tel:+390612345678", "mailto:urp@comune.example.com"]);
    expect(w.$$(".ga-handoff > a")).toHaveLength(0);
    expect(w.$$(".ga-contacts")).toHaveLength(1);
    await until(() => w.said.join(" ").includes(IT.requestLeft));
    expect(w.said.join(" ")).not.toContain(IT.handoffWaiting);
  });

  it("with the leave-a-contact form off, the card's note is the same: that the team answers here once someone is there", async () => {
    const c = nobody();
    (c.features as Json).contactForm = false;
    server({ config: c, route: taken });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(AWAY.leave));
    expect(w.$$(".ga-propose-line").map((p) => p.textContent)).toEqual([AWAY.away, AWAY.leaveNote]);
  });

  it("a request after one left while nobody was there: the assistant's, while someone is, waits for a person", async () => {
    const CANCEL = "/v1/conversations/conv_1/handoff/cancel";
    const answer = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000) };
    const s = server({
      config: nobody(),
      route: (path, method, body) =>
        path === CANCEL && method === "POST" ? json(conv({ handoffRequestedAt: iso(-1000), handoffEnded: "cancelled", handoffWaitingSince: null, handoffExpiresAt: null })) : taken(path, method, body),
      // Its event says nothing of who is there (someone is): a person is waited for, as before 1.0.54.
      runs: [
        [
          ["run.started", {}],
          ["message.started", { messageId: "msg_a" }],
          ["handoff.requested", { message: "Un operatore ti risponderà qui.", url: PAGE }],
          ["message.completed", { message: answer }],
          ["run.completed", { usage: null }],
        ],
      ],
    });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(AWAY.leave));
    w.button(AWAY.leave)!.click();
    await until(() => s.handoffs().length === 1 && !w.waitBar().hidden);
    expect(w.$(".ga-wait-text")!.textContent).toBe(IT.requestLeft);
    w.$<HTMLButtonElement>(".ga-wait button")!.click();
    await until(() => w.waitBar().hidden && w.person()!.getAttribute("aria-disabled") === null);
    w.type("Voglio parlare con un operatore");
    await until(() => w.person()!.getAttribute("aria-disabled") === "true");
    await tick(50);
    // Not «sent» as a request left while nobody was there: waiting for a person.
    expect(w.$(".ga-subtitle")!.textContent).toBe(IT.handoffWaiting);
  });

  for (const [when, early] of [
    ["drawn again before the answer to it", true],
    ["drawn again just after it", false],
  ] as const)
    it(`the server's event on a contact comes before the answer to it, ${when}: one line of thanks, with the focus`, async () => {
      const CONTACT = "/v1/conversations/conv_1/handoff/contact";
      let release!: () => void;
      const answered = new Promise<void>((r) => (release = r));
      const s = server({
        config: nobody(),
        route: (path, method, body) =>
          path === CONTACT && method === "POST"
            ? answered.then(() => json({ message: SOON, url: PAGE, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null }))
            : taken(path, method, body),
      });
      const w = tab();
      await until(() => w.person()?.hidden === false);
      w.person()!.click();
      await until(() => w.button(AWAY.leave));
      w.button(AWAY.leave)!.click();
      await until(() => w.$(".ga-contact-form") && s.follows.length === 1);
      const form = w.$<HTMLFormElement>(".ga-contact-form")!;
      form.querySelector<HTMLInputElement>("input[type=email]")!.value = "mario.rossi@example.com";
      form.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
      await until(() => s.sent.some((r) => r.path === CONTACT));
      s.update({ handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: null, handoffContactLeft: true });
      if (early) await tick(80);
      release();
      await until(() => w.$(".ga-contact-sent"));
      await tick(80);
      // The line of the tab that sent it, naming where the answer goes, once.
      expect(w.$$(".ga-contact-sent").map((p) => p.textContent)).toEqual([SENT]);
      expect(w.$(".ga-contact-form")).toBeNull();
      expect(w.root.activeElement).toBe(w.$(".ga-contact-sent"));
    });

  it("a contact left in another tab: this tab's form gives way to the line of thanks too, without a reload", async () => {
    const s = server({ config: nobody(), route: taken });
    const a = tab();
    await until(() => a.person()?.hidden === false);
    a.person()!.click();
    await until(() => a.button(AWAY.leave));
    a.button(AWAY.leave)!.click();
    await until(() => s.handoffs().length === 1 && a.$(".ga-contact-form"));
    const waiting = { handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: null };
    s.update(waiting);
    // Tab B opens on the same conversation, with the form under the request's notice.
    const b = tab();
    await until(() => b.$(".ga-handoff") && b.$(".ga-contact-form") && s.follows.length >= 2);
    // Two tabs in one document here: no focus in either (see twoTabs).
    for (const w of [a, b])
      try {
        (w.root.activeElement as HTMLElement | null)?.blur();
      } catch {
        /* the focus is in the other one */
      }
    // A contact left in tab A: the server tells every tab.
    s.update({ ...waiting, handoffContactLeft: true });
    await until(() => b.$(".ga-contact-sent"));
    expect(b.$(".ga-contact-sent")!.textContent).toBe(IT.contactFormLeft);
    expect(b.$(".ga-contact-form")).toBeNull();
  });

  it("someone online when asked, nobody by the limit: the settings read again at the limit say so, not that they are busy", async () => {
    const o = { config: online() };
    const s = server(o);
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1 && !w.waitBar().hidden);
    expect(w.$(".ga-wait-text")!.textContent).toBe(IT.handoffWaiting);
    // Everyone of the team left meanwhile, which the settings the widget read do not say.
    o.config = nobody();
    await until(() => s.follows.length === 1);
    s.update({ handoffRequestedAt: iso(-180_000), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.busy().length === 1);
    expect(w.busy()[0]!.firstElementChild!.textContent).toBe(AWAY.none);
    expect(w.notices()).not.toContain(HO.busy);
  });

  it("the person button reads again whether someone is there: online since the chat opened, the card offers a person; gone, it says so", async () => {
    const o = { config: nobody() };
    server(o);
    const w = tab();
    await until(() => w.person()?.hidden === false);
    o.config = online();
    w.person()!.click();
    await until(() => w.button(HO.yes));
    expect(w.$$(".ga-propose button").map((b) => b.textContent)).toEqual([HO.yes, HO.no]);
    w.button(HO.no)!.click();
    await until(() => !w.card());
    o.config = nobody();
    w.person()!.click();
    await until(() => w.button(AWAY.leave));
    expect(w.$(".ga-propose-q")!.textContent).toBe(NOBODY);
  });

  it("the settings say nobody is there, the server's answer that someone is: a person is waited for, with the minutes", async () => {
    const s = server({
      config: nobody(),
      route: (path, method) =>
        path === HANDOFF && method === "POST"
          ? json({ message: "Un operatore ti risponderà qui.", url: PAGE, requestedAt: iso(-1000), expiresAt: iso(179_000), recorded: true, available: true, opensAt: null })
          : undefined,
    });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(AWAY.leave));
    w.button(AWAY.leave)!.click();
    await until(() => s.handoffs().length === 1 && !w.waitBar().hidden);
    expect([w.$(".ga-wait-text")!.textContent, w.$(".ga-wait-more")!.textContent]).toEqual([IT.handoffWaiting, NOBODY]);
    expect(w.$(".ga-contact-form")).toBeNull();
  });

  it("busy only while someone was online: a wait that ends at its limit then says the operators are busy", async () => {
    const s = server({ config: config({ availability: { open: true, closesAt: iso(3600_000), recorded: true } }, { availability: "Una persona del team è disponibile ora.", handoff: AWAY }) });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    expect(w.$$(".ga-propose button").map((b) => b.textContent)).toEqual([HO.yes, HO.no]);
    w.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1 && !w.waitBar().hidden);
    expect(w.$(".ga-wait-text")!.textContent).toBe(IT.handoffWaiting);
    await until(() => s.follows.length === 1);
    s.update({ handoffRequestedAt: iso(-180_000), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.busy().length === 1);
    expect(w.busy()[0]!.firstElementChild!.textContent).toBe(HO.busy);
  });

  it("the run's card in the visitor's language: its own line on who answers, never the site's language", async () => {
    const proposal = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true };
    const EN = {
      question: "Would you like to talk to a person?",
      line: "Your request goes to the office's staff.",
      yes: "Yes, talk to a person",
      no: "No, continue with the assistant",
      lang: "en",
      availability: "Nobody from the team is available right now.",
      away: "To contact the office directly:",
      leave: "Leave my request for the team",
      stay: "Continue with the assistant",
      leaveNote: "If you leave your request, the team will answer you here when someone is available.",
      // The contact link's own text in English, as the server gives it from the assistant's English version.
      contacts: { page: "Request form", call: "Call", mail: "Send an e-mail", newTab: "(opens in a new tab)" },
    };
    server({
      // The site's own text of the link, in Italian: not in an English card.
      config: nobody({ urlLabel: "Modulo di richiesta" }, "Modulo di richiesta"),
      runs: [[
        ["run.started", {}],
        ["message.started", { messageId: "msg_a" }],
        ["handoff.proposed", { messageId: "msg_a", ...EN }],
        ["message.completed", { message: proposal }],
        ["run.completed", { usage: null }],
      ]],
    });
    const w = tab();
    await until(() => w.$(".ga-input"));
    w.type("I want to talk to a person");
    await until(() => w.$(".ga-msg-assistant .ga-propose"));
    const card = w.$(".ga-msg-assistant .ga-propose")!;
    expect(card.getAttribute("lang")).toBe("en");
    expect(card.querySelector(".ga-propose-q")!.textContent).toBe(EN.availability);
    expect(card.textContent).not.toContain(NOBODY);
    expect([...card.querySelectorAll("button")].map((b) => b.textContent)).toEqual([EN.leave, EN.stay]);
    // English throughout: the office's contacts by the run's names, and the note under the buttons, none marked otherwise.
    const names = [...card.querySelectorAll(".ga-link-card b")].map((b) => b.textContent);
    expect(names).toEqual([EN.contacts.page, EN.contacts.call, EN.contacts.mail]);
    expect(card.querySelector(".ga-propose-note")!.textContent).toBe(EN.leaveNote);
    expect(card.querySelector(".ga-link-card .ga-sr")!.textContent).toBe(` ${EN.contacts.newTab}`);
    expect(card.querySelectorAll("[lang]")).toHaveLength(0);
    expect(card.textContent).not.toContain(AWAY.leaveNote);
    expect(card.textContent).not.toContain("Modulo di richiesta");
  });

  it("an earlier run's card without the contacts' names: the widget's in the card's language (1.0.54), and no note", async () => {
    const proposal = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true };
    server({
      config: nobody(),
      runs: [[
        ["run.started", {}],
        ["message.started", { messageId: "msg_a" }],
        ["handoff.proposed", { messageId: "msg_a", ...HO, lang: "en", availability: "Nobody from the team is available right now.", away: "To contact the office directly:", leave: "Leave my request for the team", stay: "Continue with the assistant" }],
        ["message.completed", { message: proposal }],
        ["run.completed", { usage: null }],
      ]],
    });
    const w = tab();
    await until(() => w.$(".ga-input"));
    w.type("I want to talk to a person");
    await until(() => w.$(".ga-msg-assistant .ga-propose"));
    const card = w.$(".ga-msg-assistant .ga-propose")!;
    expect(card.querySelector(".ga-contacts")!.hasAttribute("lang")).toBe(false);
    expect([...card.querySelectorAll(".ga-link-card b")].map((b) => b.textContent)).toEqual([STRINGS.en.contactPage, STRINGS.en.contactCall, STRINGS.en.contactMail]);
    expect(card.querySelector(".ga-propose-note")).toBeNull();
  });

  describe("what follows the card (1.0.54)", () => {
    const EN = STRINGS.en;
    const proposal = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true };
    const RUN_EN = {
      question: "Would you like to talk to a person?",
      line: "Your request goes to the office staff.",
      yes: "Yes, talk to a person",
      no: "No, continue with the assistant",
      lang: "en",
      availability: "Nobody from the team is available right now.",
      away: "To contact the office directly:",
      leave: "Leave my request for the team",
      stay: "Continue with the assistant",
      leaveNote: "If you leave your request, the team will answer you here when someone is available.",
      contacts: { page: EN.contactPage, call: EN.contactCall, mail: EN.contactMail, newTab: EN.newTab },
    };
    const RUN_AR = {
      ...RUN_EN,
      question: "هل تريد التحدث إلى موظف؟",
      lang: "ar",
      availability: "لا يوجد أحد من الفريق متاح حاليًا.",
      away: "للتواصل مع المكتب مباشرة:",
      leave: "اترك طلبك للفريق",
      stay: "متابعة المحادثة مع المساعد",
      leaveNote: "إذا تركت طلبك، فسيرد عليك الفريق هنا عندما يكون أحد متاحًا.",
      contacts: { page: STRINGS.ar.contactPage, call: STRINGS.ar.contactCall, mail: STRINGS.ar.contactMail, newTab: STRINGS.ar.newTab },
    };
    const offerRun = (texts: Json): [string, Json][] => [
      ["run.started", {}],
      ["message.started", { messageId: "msg_a" }],
      ["handoff.proposed", { messageId: "msg_a", ...texts }],
      ["message.completed", { message: proposal }],
      ["run.completed", { usage: null }],
    ];
    const answerRun = (n: number): [string, Json][] => {
      const message = { id: `msg_b${n}`, conversationId: "conv_1", role: "assistant", content: "Ecco gli orari.", citations: [], status: "complete", feedback: null, createdAt: iso(-500) };
      return [
        ["run.started", {}],
        ["message.started", { messageId: message.id }],
        ["message.delta", { messageId: message.id, text: message.content }],
        ["message.completed", { message }],
        ["run.completed", { usage: null }],
      ];
    };
    const names = (el: Element) => [...el.querySelectorAll(".ga-link-card b")].map((b) => b.textContent);

    it("the away card's heading is what is read out, not a question it does not ask; a run's and the person button's", async () => {
      server({ config: nobody(), runs: [offerRun(RUN_EN)] });
      const w = tab();
      await until(() => w.$(".ga-input"));
      listen(w);
      w.type("I want to talk to a person");
      await until(() => w.$(".ga-msg-assistant .ga-propose"));
      await until(() => w.said.join(" ").includes(RUN_EN.availability));
      expect(w.said.join(" ")).not.toContain(RUN_EN.question);
      // The person button's card is named by its heading too (aria-labelledby), never by the question.
      const v = tab();
      await until(() => v.person()?.hidden === false);
      v.person()!.click();
      await until(() => v.card());
      expect(v.root.getElementById(v.card()!.getAttribute("aria-labelledby")!)!.textContent).toBe(NOBODY);
    });

    it("gone by (the visitor typed on), and after a reload: its heading, lead and the office's contacts stay, no buttons, no question", async () => {
      server({ config: nobody(), runs: [offerRun(RUN_EN), answerRun(1)] });
      const w = tab();
      await until(() => w.$(".ga-input"));
      w.type("I want to talk to a person");
      await until(() => w.button(RUN_EN.leave));
      w.type("Orari dell'anagrafe?");
      // The answer written to its end: the next tab changes what the server says.
      const answered = (t: Tab) => t.$$(".ga-msg-assistant").at(-1)?.querySelector(".ga-actions");
      await until(() => !w.button(RUN_EN.leave) && answered(w));
      const past = w.$(".ga-msg-assistant .ga-propose")!;
      expect(past.querySelector(".ga-propose-q")!.textContent).toBe(RUN_EN.availability);
      expect(names(past)).toEqual([EN.contactPage, EN.contactCall, EN.contactMail]);
      expect([past.querySelectorAll("button").length, past.textContent!.includes(RUN_EN.question), past.getAttribute("role")]).toEqual([0, false, null]);
      // The person button's, gone by: the same.
      server({ config: nobody(), runs: [answerRun(1)] });
      const v = tab();
      await until(() => v.person()?.hidden === false);
      v.person()!.click();
      await until(() => v.card());
      v.type("Orari dell'anagrafe?");
      await until(() => !v.button(AWAY.leave) && answered(v));
      expect(v.$(".ga-propose .ga-propose-q")!.textContent).toBe(NOBODY);
      expect(v.notices().join(" ")).not.toContain(HO.question);
      // After a reload (the stored message, the settings' texts): its heading, not the question.
      server({ config: nobody(), messages: [{ ...proposal, createdAt: iso(-1000) }, { id: "msg_u2", conversationId: "conv_1", role: "user", content: "Orari?", citations: [], status: "complete", feedback: null, createdAt: iso(-500) }] });
      localStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
      const r = tab();
      await until(() => r.$(".ga-propose, .ga-system"));
      expect(r.$$(".ga-propose-q, .ga-system").map((e) => e.textContent).join(" ")).not.toContain(HO.question);
    });

    it("Continue keeps the office's contacts in the card with the answer in place of its buttons; Leave gives them to the request's notice", async () => {
      server({ config: nobody(), route: taken });
      const w = tab();
      await until(() => w.person()?.hidden === false);
      w.person()!.click();
      await until(() => w.button(AWAY.stay));
      w.button(AWAY.stay)!.click();
      await until(() => !w.button(AWAY.stay));
      const past = w.card()!;
      expect(past.querySelector(".ga-propose-q")!.textContent).toBe(NOBODY);
      expect(hrefs(past)).toEqual([PAGE, "tel:+390612345678", "mailto:urp@comune.example.com"]);
      expect([past.querySelectorAll("button").length, past.textContent!.includes(AWAY.leaveNote)]).toEqual([0, false]);
      // The answer chosen after it, in its place of the buttons.
      expect(past.closest(".ga-msg")!.nextElementSibling!.textContent).toBe(IT.offerNo);
      // Left: the card becomes its line, and the notice has the contacts (one set, one look).
      const v = tab();
      await until(() => v.person()?.hidden === false);
      v.person()!.click();
      await until(() => v.button(AWAY.leave));
      v.button(AWAY.leave)!.click();
      await until(() => v.$(".ga-handoff"));
      expect(v.notices()).toContain(IT.offerLeft);
      expect(v.$$(".ga-contacts").map((c) => c.closest(".ga-handoff") !== null)).toEqual([true]);
    });

    it("an English card on an Italian page: what follows it is in English too, the line, the notice's contacts, the form, the strip and its thanks", async () => {
      const c = nobody();
      server({
        config: c,
        // The visitor's question after it gets an answer.
        runs: [offerRun(RUN_EN), answerRun(2)],
        route: (path, method) =>
          path === HANDOFF && method === "POST"
            ? json({ message: "I've passed your request to the team. Nobody is available right now. The team will answer you here when someone is available.", url: PAGE, lang: "en", requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null })
            : path === `${HANDOFF}/contact` && method === "POST"
              ? json({ message: "x", url: PAGE, lang: "en", requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null })
              : undefined,
      });
      const w = tab();
      await until(() => w.$(".ga-input"));
      listen(w);
      w.type("I would like to talk to a person, please");
      await until(() => w.button(RUN_EN.leave));
      w.button(RUN_EN.leave)!.click();
      await until(() => w.$(".ga-handoff .ga-contacts") && !w.waitBar().hidden);
      const line = w.$$(".ga-system").find((e) => e.textContent === EN.offerLeft)!;
      expect(line.getAttribute("lang")).toBe("en");
      const contacts = w.$(".ga-handoff .ga-contacts")!;
      expect([names(contacts), contacts.getAttribute("lang")]).toEqual([[EN.contactPage, EN.contactCall, EN.contactMail], "en"]);
      const form = w.$(".ga-contact-form")!;
      expect([form.getAttribute("lang"), form.querySelector("b")!.textContent]).toEqual(["en", EN.contactFormTitle]);
      expect([w.waitBar().getAttribute("lang"), w.$(".ga-wait-text")!.textContent, w.$(".ga-wait .ga-link-btn")!.textContent]).toEqual(["en", EN.requestLeft, EN.cancelRequest]);
      expect(w.$(`button[aria-label="${EN.handoffRequested}"]`)!.getAttribute("lang")).toBe("en");
      expect(w.$<HTMLTextAreaElement>(".ga-input")!.placeholder).toBe(EN.writeNeed);
      await until(() => w.said.join(" ").includes(`${EN.requestLeft}.`));
      // The thanks in English too.
      form.querySelector<HTMLInputElement>("input[name=email]")!.value = "ada@example.com";
      form.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
      await until(() => w.$(".ga-contact-sent"));
      expect([w.$(".ga-contact-sent")!.textContent, w.$(".ga-contact-sent")!.getAttribute("lang")]).toEqual([EN.contactFormSent.replace("{contact}", "ada@example.com"), "en"]);
      // Once the visitor writes, the input asks its usual question again.
      w.type("My passport expired.");
      await until(() => w.$<HTMLTextAreaElement>(".ga-input")!.placeholder !== EN.writeNeed);
      expect(w.$<HTMLTextAreaElement>(".ga-input")!.placeholder).toBe(IT.placeholder);
    });

    it("a card in a language whose texts come later: the form after it is drawn again in that language once they are here", async () => {
      const DE = STRINGS.de;
      let release = () => {};
      const later = new Promise<void>((resolve) => {
        release = resolve;
      });
      const RUN_DE = { ...RUN_EN, lang: "de", availability: "Derzeit ist niemand vom Team erreichbar.", leave: "Anfrage für das Team hinterlassen", stay: "Mit dem Assistenten fortfahren", contacts: { page: DE.contactPage, call: DE.contactCall, mail: DE.contactMail, newTab: DE.newTab } };
      server({
        config: nobody(),
        runs: [offerRun(RUN_DE)],
        route: (path, method) =>
          path.endsWith("/i18n/de.json")
            ? later.then(() => languageFile(path)!)
            : path === HANDOFF && method === "POST"
              ? json({ message: "Ich habe Ihre Anfrage an das Team weitergeleitet.", url: PAGE, lang: "de", requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null })
              : undefined,
      });
      const w = tab();
      await until(() => w.$(".ga-input"));
      w.type("Ich möchte mit einer Person sprechen");
      await until(() => w.button(RUN_DE.leave));
      w.button(RUN_DE.leave)!.click();
      await until(() => w.$(".ga-contact-form"));
      // Until the German texts are here, the interface's.
      expect(w.$(".ga-contact-form")!.getAttribute("lang")).toBe("it");
      release();
      await until(() => w.$(".ga-contact-form")?.getAttribute("lang") === "de");
      expect(w.$(".ga-contact-form b")!.textContent).toBe(DE.contactFormTitle);
      expect(w.$$(".ga-contact-form")).toHaveLength(1);
    });

    it("an Arabic card in an Italian panel is written right to left, and so is what follows it once the request is left", async () => {
      server({
        config: nobody(),
        runs: [offerRun(RUN_AR)],
        route: (path, method) =>
          path === HANDOFF && method === "POST"
            ? json({ message: "أحلتُ طلبك إلى الفريق.", url: PAGE, lang: "ar", requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null })
            : undefined,
      });
      const w = tab();
      await until(() => w.$(".ga-input"));
      w.type("أريد التحدث إلى موظف");
      await until(() => w.$(".ga-msg-assistant .ga-propose"));
      const card = w.$(".ga-msg-assistant .ga-propose")!;
      expect([w.$(".ga-panel")!.getAttribute("dir"), card.getAttribute("lang"), card.getAttribute("dir")]).toEqual(["ltr", "ar", "rtl"]);
      // Left: the answer chosen, the notice's contacts, the form and the strip, right to left in the same panel.
      w.button(RUN_AR.leave)!.click();
      await until(() => w.$(".ga-contact-form") && !w.waitBar().hidden);
      const said = w.$$(".ga-system").find((e) => e.textContent === STRINGS.ar.offerLeft)!;
      const dirs = [said, w.$(".ga-handoff .ga-contacts")!, w.$(".ga-contact-form")!, w.waitBar()].map((e) => e.getAttribute("dir"));
      expect([dirs, w.$(".ga-panel")!.getAttribute("dir")]).toEqual([["rtl", "rtl", "rtl", "rtl"], "ltr"]);
      // The input's invitation too, while it is empty; what the visitor types takes its own direction.
      const input = w.$<HTMLTextAreaElement>(".ga-input")!;
      expect([input.placeholder, input.dir]).toEqual([STRINGS.ar.writeNeed, "rtl"]);
      input.value = "Buongiorno";
      input.dispatchEvent(new Event("input"));
      expect(input.dir).toBe("auto");
      // An Italian card in it stays left to right.
      server({ config: nobody() });
      const v = tab();
      await until(() => v.person()?.hidden === false);
      v.person()!.click();
      await until(() => v.card());
      expect([v.card()!.getAttribute("lang"), v.card()!.getAttribute("dir")]).toEqual(["it", "ltr"]);
    });

    it("an English card on an Italian page keeps its language after a reload: its heading, the office's contacts and the answer chosen", async () => {
      server({ config: nobody(), runs: [offerRun(RUN_EN)] });
      const w = tab();
      await until(() => w.$(".ga-input"));
      w.type("I want to talk to a person");
      await until(() => w.button(RUN_EN.stay));
      w.button(RUN_EN.stay)!.click();
      await until(() => !w.button(RUN_EN.stay));
      // What a reload loads: the stored message, which has no texts of its own.
      const asked = { id: "msg_u", conversationId: "conv_1", role: "user", content: "I want to talk to a person", citations: [], status: "complete", feedback: null, createdAt: iso(-1500) };
      server({ config: nobody(), messages: [asked, proposal] });
      localStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
      const r = tab();
      await until(() => r.$(".ga-msg-assistant .ga-propose")?.textContent?.includes(EN.offerNo));
      const past = r.$(".ga-msg-assistant .ga-propose")!;
      expect([past.getAttribute("lang"), past.querySelector(".ga-propose-q")!.textContent]).toEqual(["en", RUN_EN.availability]);
      expect(names(past)).toEqual([EN.contactPage, EN.contactCall, EN.contactMail]);
      expect(past.textContent).not.toContain(NOBODY);
    });

    it("the settings' card on a page in English whose texts are only in Italian: marked Italian, its contacts named in Italian", async () => {
      const c = config(
        { availability: { open: false, opensAt: null, closesAt: null, recorded: true }, urlLabel: "Modulo di richiesta" },
        { availability: NOBODY, handoff: { ...AWAY, contacts: { page: "Modulo di richiesta", call: IT.contactCall, mail: IT.contactMail, newTab: IT.newTab } } },
      );
      server({ config: c });
      const w = tab("en");
      await until(() => w.person()?.hidden === false);
      w.person()!.click();
      await until(() => w.card());
      const card = w.card()!;
      expect([w.$(".ga-panel")!.getAttribute("lang"), card.getAttribute("lang")]).toEqual(["en", "it"]);
      expect([...card.querySelectorAll("button")].map((b) => b.textContent)).toEqual([AWAY.leave, AWAY.stay]);
      expect(names(card)).toEqual(["Modulo di richiesta", IT.contactCall, IT.contactMail]);
      expect(card.querySelectorAll("[lang]")).toHaveLength(0);
    });
  });

  it("a contact left: the thanks is the one state, with no wait above the input, also after an update of the conversation", async () => {
    const CONTACT = "/v1/conversations/conv_1/handoff/contact";
    const s = server({
      config: nobody(),
      route: (path, method, body) =>
        path === CONTACT && method === "POST"
          ? json({ message: SOON, url: PAGE, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null })
          : taken(path, method, body),
    });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(AWAY.leave));
    w.button(AWAY.leave)!.click();
    await until(() => w.$(".ga-contact-form"));
    const form = w.$<HTMLFormElement>(".ga-contact-form")!;
    form.querySelector<HTMLInputElement>("input[type=email]")!.value = "mario.rossi@example.com";
    form.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
    await until(() => w.$(".ga-contact-sent"));
    await tick(50);
    expect([w.waitBar().hidden, w.$(".ga-subtitle")!.textContent]).toEqual([true, IT.handoffRequested]);
    // The server says so with the conversation (no limit, a contact left): still one state.
    await until(() => s.follows.length === 1);
    s.update({ handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: null, handoffContactLeft: true });
    await tick(80);
    expect(w.waitBar().hidden).toBe(true);
    expect(w.person()!.getAttribute("aria-disabled")).toBe("true");
    // A reload: the request's notice with the line of thanks again, not an empty form.
    for (const handle of mounted.splice(0)) handle.destroy();
    document.body.innerHTML = "";
    const again = tab();
    await until(() => again.$(".ga-handoff") && again.$(".ga-contact-sent"));
    expect(again.$(".ga-contact-sent")!.textContent).toBe(IT.contactFormLeft);
    expect(again.$(".ga-contact-form")).toBeNull();
    expect([again.waitBar().hidden, again.$(".ga-subtitle")!.textContent]).toEqual([true, IT.handoffRequested]);
  });

  it("while a person answers, the footer says so instead of the notice on AI answers; back to the assistant, the notice again", async () => {
    const s = server({ config: config({ confirm: false }) });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    const footer = () => (w.$(".ga-disclaimer .ga-full") ?? w.$(".ga-disclaimer")!.firstChild)!.textContent;
    expect(footer()).toBe(IT.disclaimerDefault);
    w.person()!.click();
    await until(() => s.handoffs().length === 1 && s.follows.length === 1);
    s.update({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-1000), handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => footer() === IT.personFooter);
    expect(w.$(".ga-full")).toBeNull();
    s.update({ mode: "assistant", agentName: null, handoffRequestedAt: iso(-1000), handoffEnded: "resolved", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => footer() === IT.disclaimerDefault);
  });

  it("the assistant's own notice gives way to the line that a person answers while a person does, and comes back after", async () => {
    const OWN = "Servizio informativo del Comune: non sostituisce gli atti ufficiali.";
    const cfg = config({ confirm: false });
    (cfg.assistant as Json).disclaimer = OWN;
    const s = server({ config: cfg });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    const footer = () => (w.$(".ga-disclaimer .ga-full") ?? w.$(".ga-disclaimer")!.firstChild)!.textContent;
    expect(footer()).toBe(OWN);
    w.person()!.click();
    await until(() => s.handoffs().length === 1 && s.follows.length === 1);
    s.update({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-1000), handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => footer() === IT.personFooter);
    expect(w.$(".ga-disclaimer")!.textContent).not.toContain(OWN);
    expect(w.$(".ga-full")).toBeNull();
    s.update({ mode: "assistant", agentName: null, handoffRequestedAt: iso(-1000), handoffEnded: "resolved", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => footer() === OWN);
  });

  it("while a person answers, the footer says the widget's own line when it has one (theme.humanNotice, 1.0.55)", async () => {
    const LINE = "Ti risponde l'Ufficio anagrafe: invia solo i documenti richiesti.";
    const cfg = config({ confirm: false });
    (cfg.theme as Json).humanNotice = LINE;
    const s = server({ config: cfg });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    const footer = () => (w.$(".ga-disclaimer .ga-full") ?? w.$(".ga-disclaimer")!.firstChild)!.textContent;
    // Only while a person answers: the assistant keeps its AI notice.
    expect(footer()).toBe(IT.disclaimerDefault);
    w.person()!.click();
    await until(() => s.handoffs().length === 1 && s.follows.length === 1);
    s.update({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-1000), handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => footer() === LINE);
    expect(w.$(".ga-disclaimer")!.textContent).not.toContain(IT.personFooter);
    expect(w.$(".ga-full")).toBeNull();
    s.update({ mode: "assistant", agentName: null, handoffRequestedAt: iso(-1000), handoffEnded: "resolved", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => footer() === IT.disclaimerDefault);
  });

  it("the contact link by the assistant's own name, in the request's notice and with the office's contacts", async () => {
    const NAME = "Modulo di richiesta assistenza";
    server({
      // As the server gives it: in the settings, and naming the contacts in the main language.
      config: config({ confirm: false, urlLabel: NAME }, { handoff: { ...HO, contacts: { page: NAME, call: IT.contactCall, mail: IT.contactMail, newTab: IT.newTab } } }),
      route: (path, method) => (path === HANDOFF && method === "POST" ? json({ message: "Un operatore ti risponderà qui.", url: PAGE, requestedAt: iso(-1000), expiresAt: iso(179_000) }) : undefined),
    });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.$(".ga-handoff a"));
    expect(w.$(".ga-handoff a")!.textContent!.startsWith(NAME)).toBe(true);
    expect(w.$$("a").some((a) => a.textContent!.startsWith(IT.contactPage))).toBe(false);
  });
});

describe("a request that finds its group by itself (1.0.56)", () => {
  const WORDS = { pick: "A chi scrivere?", suggested: "Consigliato", unavailable: "Non disponibile ora", any: "Non so" };
  const TEAMS = [
    { id: "team_a", name: "Anagrafe", open: true },
    { id: "team_t", name: "Tributi", open: true },
  ];
  const CHANGE = "Cambiare destinatario";
  const KEEP = "Lasciare così";
  const cfg = () => config({ teams: TEAMS, auto: true }, { handoff: { ...HO, teams: WORDS } });
  const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Quanto costa la TARI?", citations: [], status: "complete", feedback: null, createdAt: OLD };
  const labels = (w: Tab) => w.$$(".ga-propose button").map((b) => b.textContent);
  /** The card to change the group, of a request now with `now`. */
  const change = (now: string) => ({ label: CHANGE, question: CHANGE, line: `Se ne occupa: ${now}.`, yes: HO.yes, no: KEEP, lang: "it", teams: TEAMS.filter((t) => t.name !== now), teamTexts: WORDS });
  const requested = (id: string, name: string, message: string) => json({ message, url: null, requestedAt: iso(-1000), expiresAt: iso(179_000), team: { id, name }, change: change(name) });
  /** The server's answers in order, one per request for a person. */
  const answers = (...list: (() => Response)[]): Route => (path, method) => (path === "/v1/conversations/conv_1/handoff" && method === "POST" ? list.shift()!() : undefined);
  const asked = (card: Json) => () => json({ error: { code: "conflict", message: "ask first", details: { reason: "handoff_ask", card: { ...HO, lang: "it", ...card } } } }, 409);
  /** A tab in the conversation with the question about the TARI. */
  const open = async (route: Route, more: Json = {}) => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const s = server({ config: cfg(), messages: [question], route, ...more });
    const w = tab();
    await until(() => w.$(".ga-msg-user") && w.person()?.hidden === false);
    return { s, w };
  };

  it("the person button asks the server: its card names the group, Yes sends the request, one tap changes the group", async () => {
    const { s, w } = await open(
      answers(
        asked({ line: `${HO.line} Se ne occupa: Tributi.`, team: { id: "team_t", name: "Tributi" } }),
        () => requested("team_t", "Tributi", "Se ne occupa: Tributi. Un operatore ti risponderà qui."),
        () => requested("team_a", "Anagrafe", "La richiesta è stata passata a: Anagrafe."),
      ),
    );
    w.person()!.click();
    await until(() => w.card());
    expect(s.handoffs().map((r) => r.body)).toEqual([{ ask: true }]);
    // No list to choose from: the group is named.
    expect(w.card()!.textContent).toContain("Se ne occupa: Tributi.");
    expect(labels(w)).toEqual([HO.yes, HO.no]);
    expect(w.$(".ga-handoff")).toBeNull();
    w.button(HO.yes)!.click();
    await until(() => w.$(".ga-handoff"));
    expect(s.handoffs()[1]!.body).toEqual({});
    expect(w.$(".ga-handoff")!.textContent).toContain("Se ne occupa: Tributi.");

    const button = w.$<HTMLButtonElement>(".ga-handoff > button")!;
    expect(button.textContent).toBe(CHANGE);
    button.click();
    await until(() => w.card());
    // The other groups, the general queue and leaving it so; the one it is with is not among them.
    expect(labels(w)).toEqual(["Anagrafe", WORDS.any, KEEP]);
    w.button("Anagrafe")!.click();
    await until(() => w.$$(".ga-handoff").length === 2);
    // Only the request that waits: never a new one.
    expect(s.handoffs()[2]!.body).toEqual({ teamId: "team_a", change: true });
    expect(w.$$(".ga-handoff")[1]!.textContent).toContain("La richiesta è stata passata a: Anagrafe.");
    expect(w.card()).toBeNull();
  });

  it("not the group they want: its card shows them all before anyone is told, and the one chosen is sent as the answer to the same card", async () => {
    const named = {
      line: `${HO.line} Se ne occupa: Tributi.`,
      team: { id: "team_t", name: "Tributi" },
      changeLabel: CHANGE,
      change: { ...HO, lang: "it", teams: TEAMS, teamTexts: WORDS },
    };
    const { s, w } = await open(
      answers(asked(named), () => json({ message: "Ho inoltrato la richiesta a: Anagrafe.", url: null, requestedAt: iso(-1000), expiresAt: iso(179_000), team: { id: "team_a", name: "Anagrafe" } })),
    );
    w.person()!.click();
    await until(() => w.card());
    expect(labels(w)).toEqual([HO.yes, HO.no, CHANGE]);
    w.button(CHANGE)!.click();
    await until(() => w.button("Anagrafe"));
    // The card of a visitor who chooses, in its place: every group, none marked; nothing was sent for it.
    expect(w.$$(".ga-propose")).toHaveLength(1);
    expect(labels(w)).toEqual(["Anagrafe", "Tributi", WORDS.any, HO.no]);
    expect(w.$$(".ga-teams .ga-btn-primary")).toEqual([]);
    expect(w.card()!.textContent).not.toContain("Se ne occupa");
    expect(s.handoffs()).toHaveLength(1);
    const lines = w.notices().length;
    w.button("Anagrafe")!.click();
    await until(() => w.$(".ga-handoff"));
    expect(s.handoffs()[1]!.body).toEqual({ teamId: "team_a" });
    // The visitor's yes stays as a line, as after any card.
    expect(w.notices().length).toBeGreaterThan(lines);
  });

  describe("nobody there now: the line above the message box", () => {
    const TIMES = { queue: "Il team torna venerd\u00ec alle 15:00.", Tributi: "Il team torna gioved\u00ec alle 9:00.", Anagrafe: "Il team torna luned\u00ec alle 8:00." };
    const closed = () => {
      const c = cfg();
      (c.handoff as Json).returns = Object.entries(TIMES).map(([name, it], i) => ({ teams: [name === "queue" ? null : name], at: iso(7_200_000 * (i + 1)), texts: { it } }));
      return c;
    };
    const left = (id: string, name: string) => ({ message: `Se ne occupa: ${name}. Al momento non c'\u00e8 nessuno.`, url: null, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: iso(7_200_000), team: { id, name }, change: change(name) });
    const strip = (w: Tab) => [w.$(".ga-wait-text")!.textContent, w.$(".ga-wait-more")!.textContent];

    it("names the group the request went to and when that one is back; after the change, the other one's", async () => {
      const { w } = await open(answers(() => json(left("team_t", "Tributi")), () => json(left("team_a", "Anagrafe"))), { config: closed() });
      w.person()!.click();
      await until(() => !w.waitBar().hidden);
      expect(strip(w)).toEqual([IT.requestLeftTo.replace("{team}", "Tributi"), TIMES.Tributi]);
      w.$<HTMLButtonElement>(".ga-handoff > button")!.click();
      await until(() => w.card());
      w.button("Anagrafe")!.click();
      await until(() => w.$$(".ga-handoff").length === 2);
      expect(strip(w)).toEqual([IT.requestLeftTo.replace("{team}", "Anagrafe"), TIMES.Anagrafe]);
    });

    it("the same where the assistant passes it on without asking: never the general queue's time first", async () => {
      const answer = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000) };
      const { s, w } = await open(answers(), {
        config: closed(),
        runs: [[["run.started", {}], ["message.started", { messageId: "msg_a" }], ["handoff.requested", left("team_t", "Tributi")], ["message.completed", { message: answer }], ["run.completed", { usage: null }]]],
      });
      const seen: string[] = [];
      const watch = new MutationObserver(() => !w.waitBar().hidden && seen.push(strip(w)[1]!));
      watch.observe(w.waitBar(), { attributes: true, childList: true, subtree: true, characterData: true });
      w.type("Voglio parlare con un operatore");
      await until(() => w.$(".ga-handoff"));
      // The line waits for the conversation's update, which says when it was asked and of whom.
      s.update({ handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: null, handoffTeam: "Tributi" });
      await until(() => !w.waitBar().hidden);
      watch.disconnect();
      expect(strip(w)).toEqual([IT.requestLeftTo.replace("{team}", "Tributi"), TIMES.Tributi]);
      expect(seen).not.toContain(TIMES.queue);
    });
  });

  it("the request cancelled: the card to change its group goes with it", async () => {
    const { s, w } = await open((path, method) =>
      path === "/v1/conversations/conv_1/handoff" && method === "POST"
        ? requested("team_t", "Tributi", "Ho inoltrato la richiesta a: Tributi.")
        : path === "/v1/conversations/conv_1/handoff/cancel"
          ? json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, mode: "assistant", handoffRequestedAt: iso(-1000), handoffAskedAt: iso(-1000), handoffWaitingSince: null, handoffExpiresAt: null, handoffEnded: "cancelled" })
          : undefined,
    );
    w.person()!.click();
    await until(() => w.$(".ga-handoff > button"));
    w.$<HTMLButtonElement>(".ga-handoff > button")!.click();
    await until(() => w.button("Anagrafe"));
    w.$<HTMLButtonElement>(".ga-wait button")!.click();
    await until(() => !w.card());
    expect(s.handoffs()).toHaveLength(1);
  });

  it("leaving the group as it is sends nothing and adds no line", async () => {
    const { s, w } = await open(answers(() => requested("team_t", "Tributi", "Se ne occupa: Tributi. Un operatore ti risponderà qui.")));
    w.person()!.click();
    await until(() => w.$(".ga-handoff > button"));
    const lines = w.notices();
    w.$<HTMLButtonElement>(".ga-handoff > button")!.click();
    await until(() => w.button(KEEP));
    w.button(KEEP)!.click();
    await until(() => !w.card());
    expect(w.notices()).toEqual(lines);
    expect(s.handoffs()).toHaveLength(1);
    // Again: the same card.
    w.$<HTMLButtonElement>(".ga-handoff > button")!.click();
    await until(() => w.button("Anagrafe"));
  });

  it("no group fits clearly: the server's card lists them, none marked, and the choice is sent", async () => {
    const { s, w } = await open(answers(asked({ teams: TEAMS, teamTexts: WORDS }), () => json({ message: "Un operatore ti risponderà qui.", url: null, requestedAt: iso(-1000), expiresAt: iso(179_000) })));
    w.person()!.click();
    await until(() => w.card());
    expect(labels(w)).toEqual(["Anagrafe", "Tributi", WORDS.any, HO.no]);
    expect(w.$$(".ga-teams .ga-btn-primary")).toEqual([]);
    w.button("Tributi")!.click();
    await until(() => w.$(".ga-handoff"));
    expect(s.handoffs().map((r) => r.body)).toEqual([{ ask: true }, { teamId: "team_t" }]);
    // The visitor's own choice: no button to change it.
    expect(w.$(".ga-handoff button")).toBeNull();
  });

  it("with nothing written yet there is nothing to go by: the card with the groups at once, no request to the server", async () => {
    const s = server({ config: cfg() });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.card());
    expect(labels(w)).toEqual(["Anagrafe", "Tributi", WORDS.any, HO.no]);
    expect(s.handoffs()).toEqual([]);
  });
});

describe("groups to write to (1.0.55)", () => {
  const WORDS = { pick: "A chi scrivere?", suggested: "Consigliato", unavailable: "Non disponibile ora", any: "Non so" };
  const TEAMS = [
    { id: "team_a", name: "Anagrafe", open: true },
    { id: "team_t", name: "Tributi", open: false },
  ];
  const withTeams = () => config({ teams: TEAMS }, { handoff: { ...HO, teams: WORDS } });
  const labels = (w: Tab) => w.$$(".ga-propose button").map((b) => b.textContent);

  it("the person button's card offers each group, one nobody of which can answer now said so, then «not sure» and No; the choice is sent", async () => {
    const s = server({ config: withTeams() });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.card());
    expect(w.$(".ga-propose-q")!.textContent).toBe(HO.question);
    expect(w.$(".ga-team-pick")!.textContent).toBe(WORDS.pick);
    expect(labels(w)).toEqual(["Anagrafe", "Tributi Non disponibile ora", WORDS.any, HO.no]);
    // Nothing chosen for the visitor: no group looks proposed.
    expect(w.$$(".ga-teams .ga-btn-primary")).toEqual([]);
    expect(w.card()!.getAttribute("aria-describedby")).toContain(w.$(".ga-team-pick")!.id);
    expect(s.handoffs()).toEqual([]);
    w.$$(".ga-propose button")[1]!.click();
    await until(() => s.handoffs().length === 1);
    expect(s.handoffs()[0]!.body).toEqual({ teamId: "team_t" });
    await until(() => !w.card());
    expect(w.notices()).toContain(IT.offerYes);
  });

  it("«not sure» sends the request to no group", async () => {
    const s = server({ config: withTeams() });
    const w = tab();
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(WORDS.any));
    w.button(WORDS.any)!.click();
    await until(() => s.handoffs().length === 1);
    expect(s.handoffs()[0]!.body).toEqual({ teamId: null });
  });

  it("a run's card proposes a group: first, marked, also as nobody of it can answer now; the visitor still picks; outside the hours in contact mode the card still asks", async () => {
    const proposal = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true };
    const s = server({
      config: config({ teams: TEAMS, availability: { open: false, opensAt: null, closesAt: null, recorded: false } }, { handoff: { ...HO, teams: WORDS } }),
      runs: [[
        ["run.started", {}],
        ["message.started", { messageId: "msg_a" }],
        ["handoff.proposed", { messageId: "msg_a", ...HO, lang: "it", teams: TEAMS, proposedTeamId: "team_t", teamTexts: WORDS }],
        ["message.completed", { message: proposal }],
        ["run.completed", { usage: null }],
      ]],
    });
    const w = tab();
    await until(() => w.$(".ga-input"));
    w.type("Devo pagare la TARI, vorrei parlare con qualcuno");
    await until(() => w.$(".ga-msg-assistant .ga-propose"));
    // Proposed and closed: both said, each a line of its own under the name, both in the button's name.
    expect(labels(w)).toEqual(["Tributi Consigliato Non disponibile ora", "Anagrafe", WORDS.any, HO.no]);
    expect(w.$$(".ga-teams .ga-btn")[0]!.querySelectorAll("small")).toHaveLength(2);
    // Closed, it looks as the others: in the primary colour it looked open, or chosen already (1.0.56).
    expect(w.$$(".ga-teams .ga-btn-primary")).toEqual([]);
    w.$$(".ga-propose button")[1]!.click();
    await until(() => s.handoffs().length === 1);
    expect(s.handoffs()[0]!.body).toEqual({ proposalId: "msg_a", teamId: "team_a" });
    // The person button asks first too, with the groups, though the general hours would take no request now.
    const v = tab();
    await until(() => v.person()?.hidden === false);
    v.person()!.click();
    await until(() => v.$(".ga-team-pick"));
  });

  it("a proposed group someone of which can answer is the primary button", async () => {
    server({
      config: withTeams(),
      runs: [[
        ["run.started", {}],
        ["message.started", { messageId: "msg_a" }],
        ["handoff.proposed", { messageId: "msg_a", ...HO, lang: "it", teams: TEAMS, proposedTeamId: "team_a", teamTexts: WORDS }],
        ["message.completed", { message: { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true } }],
        ["run.completed", { usage: null }],
      ]],
    });
    const w = tab();
    await until(() => w.$(".ga-input"));
    w.type("Mi serve un certificato");
    await until(() => w.$(".ga-msg-assistant .ga-propose"));
    expect(w.$$(".ga-teams .ga-btn-primary").map((b) => b.textContent)).toEqual(["Anagrafe Consigliato"]);
  });

  const HANDOFF = "/v1/conversations/conv_1/handoff";
  const CONTACT = "/v1/conversations/conv_1/handoff/contact";
  const TEAM_PAGE = "https://www.example.com/tributi";
  const CLOSED_TEAM = "L'ufficio Tributi riapre domani alle 9:00.";
  const STORED = { "m-ai-a:wgt_1:conversation": "conv_1" };
  const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD };
  /** Tributi chosen while closed: nothing passed on, its page and phone, no e-mail of its own (the server's answer, 1.0.55). */
  const closedTeam = (more: Json = {}): Json => ({
    message: CLOSED_TEAM,
    url: TEAM_PAGE,
    contacts: { phone: "+39 06 5555 0101", email: null },
    requestedAt: iso(-1000),
    expiresAt: null,
    recorded: false,
    available: false,
    opensAt: iso(3600_000),
    ...more,
  });
  const withForm = () => {
    const c = withTeams();
    (c.features as Json).contactForm = true;
    return c;
  };
  /** Every group with someone who can answer now. */
  const openTeams = () => config({ teams: TEAMS.map((t) => ({ ...t, open: true })) }, { handoff: { ...HO, teams: WORDS } });
  /** Tributi chosen while someone of it can answer (the server's answer, 1.0.55): a wait with its limit, its page and contacts. */
  const waitTeam = (): Json => ({
    message: "Un operatore ti risponderà al più presto.",
    url: TEAM_PAGE,
    contacts: { phone: "+39 06 5555 0101", email: null },
    requestedAt: iso(-1000),
    expiresAt: iso(179_000),
    recorded: true,
    available: true,
    opensAt: null,
  });
  const gone = { error: { code: "conflict", message: "not offered", details: { reason: "team_not_offered" } } };
  const hrefs = (el: Element | null) => [...(el?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("href"));
  /** Leaves an e-mail in the newest form. */
  const fill = (w: Tab) => {
    const form = w.$$(".ga-contact-form").at(-1)!;
    form.querySelector<HTMLInputElement>("input[type=email]")!.value = "mario.rossi@example.com";
    form.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
  };
  const reload = () => {
    for (const handle of mounted.splice(0)) handle.destroy();
    document.body.innerHTML = "";
    return tab();
  };
  const choose = async (w: Tab, name: string) => {
    await until(() => w.person()?.hidden === false);
    w.person()!.click();
    await until(() => labels(w).some((l) => l!.startsWith(name)));
    w.$$(".ga-teams .ga-btn").find((b) => b.textContent!.startsWith(name))!.click();
  };

  it("a group nobody of which can answer: its own contacts in the request's notice, each it lacks the assistant's", async () => {
    server({ config: withTeams(), route: (path, method) => (path === HANDOFF && method === "POST" ? json(closedTeam()) : undefined) });
    const w = tab();
    await choose(w, "Tributi");
    await until(() => w.$(".ga-handoff a"));
    expect(w.$(".ga-handoff > span")!.textContent).toBe(CLOSED_TEAM);
    // Its page and phone; no e-mail of its own: the assistant's.
    expect(hrefs(w.$(".ga-handoff"))).toEqual([TEAM_PAGE, "tel:+390655550101", "mailto:urp@comune.example.com"]);
  });

  it("a wait for a group that ended at its limit: the busy text with that group's contacts, sent with the request", async () => {
    const s = server({
      config: openTeams(),
      conversation: conv(),
      messages: [question],
      route: (path, method) => (path === HANDOFF && method === "POST" ? json(waitTeam()) : undefined),
    });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1);
    await choose(w, "Tributi");
    await until(() => !w.waitBar().hidden);
    // While someone of it can answer: its page alone under the notice.
    expect(hrefs(w.$(".ga-handoff"))).toEqual([TEAM_PAGE]);
    s.update({ handoffRequestedAt: iso(-180_000), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.$(".ga-busy a"));
    expect(hrefs(w.$(".ga-busy"))).toEqual([TEAM_PAGE, "tel:+390655550101", "mailto:urp@comune.example.com"]);
  });

  it("a run's reminder while a group's request waits, then its limit: the contact under the busy text names no group (the server keeps the request's)", async () => {
    const answer = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000) };
    const cfg = openTeams();
    (cfg.features as Json).contactForm = true;
    const s = server({
      config: cfg,
      conversation: conv(),
      messages: [question],
      route: (path, method) =>
        path === HANDOFF && method === "POST"
          ? json(waitTeam())
          : path === CONTACT && method === "POST"
            ? json({ ...waitTeam(), message: "Grazie", expiresAt: null, available: false })
            : undefined,
      // The reminder carries the request's state as the server's handoffEventData gives it (the group's page and
      // contacts, 1.0.55), never the group chosen on a card.
      runs: [
        [
          ["run.started", {}],
          ["message.started", { messageId: "msg_a" }],
          ["handoff.requested", { message: "Un operatore ti risponderà al più presto.", url: TEAM_PAGE, available: true, recorded: true, opensAt: null, contacts: { phone: "+39 06 5555 0101", email: null } }],
          ["message.completed", { message: answer }],
          ["run.completed", { usage: null }],
        ],
      ],
    });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const sent = () => s.sent.filter((r) => r.path === CONTACT).map((r) => r.body);
    const w = tab();
    await until(() => s.follows.length === 1);
    await choose(w, "Tributi");
    await until(() => !w.waitBar().hidden);
    w.type("Voglio parlare con un operatore");
    await until(() => w.$$(".ga-handoff").length === 2);
    s.update({ handoffRequestedAt: iso(-180_000), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.$(".ga-busy") && w.$$(".ga-contact-form").length > 0);
    expect(hrefs(w.$(".ga-busy"))).toEqual([TEAM_PAGE, "tel:+390655550101", "mailto:urp@comune.example.com"]);
    fill(w);
    await until(() => sent().length === 1);
    expect(sent()).toEqual([{ email: "mario.rossi@example.com" }]);
  });

  it("a contact left under the notice of a group chosen goes to that group, also after a reload", async () => {
    const s = server({
      config: withForm(),
      conversation: conv(),
      messages: [question],
      route: (path, method) =>
        path === HANDOFF && method === "POST"
          ? json(closedTeam())
          : path === CONTACT && method === "POST"
            ? json({ message: "Grazie", url: TEAM_PAGE, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null })
            : undefined,
    });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const sent = () => s.sent.filter((r) => r.path === CONTACT).map((r) => r.body);
    let w = tab();
    await until(() => s.follows.length === 1);
    await choose(w, "Tributi");
    await until(() => w.$(".ga-contact-form"));
    fill(w);
    await until(() => sent().length === 1);
    expect(sent()).toEqual([{ email: "mario.rossi@example.com", teamId: "team_t" }]);
    // After a reload the notice is drawn again with its form: still that group's.
    w = reload();
    await until(() => w.$(".ga-contact-form"));
    fill(w);
    await until(() => sent().length === 2);
    expect(sent()[1]).toEqual({ email: "mario.rossi@example.com", teamId: "team_t" });
    // Then «not sure» on a new card: its form sends the general queue, the older one's still that group.
    const v = reload();
    await until(() => v.$(".ga-contact-form") && v.person()?.hidden === false);
    v.person()!.click();
    await until(() => v.button(WORDS.any));
    v.button(WORDS.any)!.click();
    await until(() => v.$$(".ga-contact-form").length === 2);
    fill(v);
    await until(() => sent().length === 3);
    expect(sent()[2]).toEqual({ email: "mario.rossi@example.com", teamId: null });
  });

  it("a group no longer offered (409 team_not_offered): the settings read again, the card with the groups of now says so; nothing fails", async () => {
    let cfg = withTeams();
    const s = server({
      route: (path, method, body) => {
        if (path.endsWith("/config")) return json(cfg);
        if (path === HANDOFF && method === "POST" && (body as Json).teamId === "team_t") return json(gone, 409);
        return undefined;
      },
    });
    const w = tab();
    const reads = () => s.sent.filter((r) => r.path.endsWith("/config")).length;
    await until(() => w.person()?.hidden === false);
    const before = reads();
    // Removed meanwhile: the settings now offer one group.
    cfg = config({ teams: [TEAMS[0]] }, { handoff: { ...HO, teams: WORDS } });
    await choose(w, "Tributi");
    await until(() => w.$(".ga-propose-line")?.textContent === IT.teamGone || w.$$(".ga-propose-line").some((l) => l.textContent === IT.teamGone));
    expect(reads()).toBeGreaterThan(before);
    expect(labels(w)).toEqual(["Anagrafe", WORDS.any, HO.no]);
    const line = w.$$(".ga-propose-line").find((l) => l.textContent === IT.teamGone)!;
    expect(w.card()!.getAttribute("aria-describedby")!.split(" ")[0]).toBe(line.id);
    expect([w.$(".ga-banner"), w.$$(".ga-propose").length]).toEqual([null, 1]);
    await until(() => w.root.activeElement === w.card());
    // The visitor chooses again: asked.
    w.button("Anagrafe")!.click();
    await until(() => s.handoffs().length === 2);
    expect(s.handoffs()[1]!.body).toEqual({ teamId: "team_a" });
    await until(() => !w.card());
  });

  it("a run's card whose group is no longer offered goes by; the person button's card asks again with the groups of now", async () => {
    let cfg = withTeams();
    const proposal = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "", citations: [], status: "complete", feedback: null, createdAt: iso(-1000), handoffProposed: true };
    const s = server({
      route: (path, method) => {
        if (path.endsWith("/config")) return json(cfg);
        if (path === HANDOFF && method === "POST") return json(gone, 409);
        return undefined;
      },
      runs: [[
        ["run.started", {}],
        ["message.started", { messageId: "msg_a" }],
        ["handoff.proposed", { messageId: "msg_a", ...HO, lang: "it", teams: TEAMS, proposedTeamId: "team_t", teamTexts: WORDS }],
        ["message.completed", { message: proposal }],
        ["run.completed", { usage: null }],
      ]],
    });
    const w = tab();
    await until(() => w.$(".ga-input"));
    w.type("Devo pagare la TARI");
    await until(() => w.$(".ga-msg-assistant .ga-propose"));
    // Every group removed: the assistant offers none now.
    cfg = config();
    w.$$(".ga-msg-assistant .ga-teams .ga-btn")[0]!.click();
    await until(() => s.handoffs().length === 1 && w.$$(".ga-propose-line").some((l) => l.textContent === IT.teamGone));
    expect(w.$$(".ga-msg-assistant .ga-propose button")).toEqual([]);
    expect(labels(w)).toEqual([HO.yes, HO.no]);
    expect(w.$(".ga-banner")).toBeNull();
  });

  it("a contact for a group no longer offered (409 team_not_offered): the form goes, the card asks again with the groups of now", async () => {
    let cfg = withForm();
    const s = server({
      route: (path, method) => {
        if (path.endsWith("/config")) return json(cfg);
        if (path === HANDOFF && method === "POST") return json(closedTeam());
        if (path === CONTACT && method === "POST") return json(gone, 409);
        return undefined;
      },
    });
    const w = tab();
    await choose(w, "Tributi");
    await until(() => w.$(".ga-contact-form"));
    cfg = config({ teams: [TEAMS[0]] }, { handoff: { ...HO, teams: WORDS } });
    (cfg.features as Json).contactForm = true;
    fill(w);
    await until(() => w.$$(".ga-propose-line").some((l) => l.textContent === IT.teamGone));
    expect([w.$(".ga-contact-form"), w.$(".ga-contact-sent"), w.$(".ga-banner")]).toEqual([null, null, null]);
    expect(labels(w)).toEqual(["Anagrafe", WORDS.any, HO.no]);
    expect(s.sent.filter((r) => r.path === CONTACT)).toHaveLength(1);
  });

  it("a waiting request a person moves to another group: the visitor reads where it went, once, and no limit ends it with the first group's contacts", async () => {
    const s = server({ config: openTeams(), conversation: conv(), messages: [question], route: (path, method) => (path === HANDOFF && method === "POST" ? json(waitTeam()) : undefined) });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1);
    await choose(w, "Tributi");
    await until(() => !w.waitBar().hidden);
    // As the server says after the move: the same wait, no limit now, and where it went.
    const moved = { mode: "assistant" as const, agentName: null, handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: null, handoffTransfer: { at: iso(-500), team: "Anagrafe" } };
    s.update(moved);
    const line = IT.handoffMoved.replace("{team}", "Anagrafe");
    await until(() => w.notices().includes(line));
    // Read again (another tab's event, a check): told once.
    s.update(moved);
    await tick(60);
    expect(w.notices().filter((n) => n === line)).toHaveLength(1);
    expect(w.waitBar().hidden).toBe(false);
    expect(w.$(".ga-busy")).toBeNull();
  });

  describe("a request left to a group names it above the input (1.0.56)", () => {
    const LEFT_TO = (name: string) => IT.requestLeftTo.replace("{team}", () => name);
    /** The general hours closed, with a time of their own. */
    const generalClosed = () => config({ teams: TEAMS, availability: { open: false, opensAt: iso(3600_000), closesAt: null, recorded: true } }, { availability: BACK, handoff: { ...HO, teams: WORDS } });
    const left = (more: Json = {}): Json => ({ message: "Ho inoltrato la richiesta a: Tributi.", url: null, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: iso(7200_000), ...more });
    const waiting = (more: Json = {}): Json => ({ handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: null, ...more });
    const strip = (w: Tab) => [w.$(".ga-wait-text")!.textContent, w.$(".ga-wait-more")!.hidden];

    it("the one chosen on the card, read out so too, without the general hours, which may not be its own; also after a reload", async () => {
      const s = server({ config: generalClosed(), messages: [question], route: (path, method) => (path === HANDOFF && method === "POST" ? json(left()) : undefined) });
      const w = tab();
      listen(w);
      await choose(w, "Tributi");
      await until(() => !w.waitBar().hidden);
      expect(strip(w)).toEqual([LEFT_TO("Tributi"), true]);
      await until(() => w.said.join(" ").includes(`${LEFT_TO("Tributi")}.`));
      await until(() => s.follows.length === 1);
      s.update(waiting());
      await tick(60);
      expect(strip(w)).toEqual([LEFT_TO("Tributi"), true]);
      // After a reload the server says it.
      s.state.conversation = conv(waiting({ handoffTeam: "Tributi" }));
      const again = reload();
      await until(() => !again.waitBar().hidden);
      expect(strip(again)).toEqual([LEFT_TO("Tributi"), true]);
    });

    it("«not sure»: the team, and when it is back by the general hours, as before", async () => {
      server({ config: generalClosed(), route: (path, method) => (path === HANDOFF && method === "POST" ? json(left()) : undefined) });
      const w = tab();
      await until(() => w.person()?.hidden === false);
      w.person()!.click();
      await until(() => w.button(WORDS.any));
      w.button(WORDS.any)!.click();
      await until(() => !w.waitBar().hidden);
      expect([...strip(w), w.$(".ga-wait-more")!.textContent]).toEqual([IT.requestLeft, false, BACK]);
    });

    it("moved to another group: that one, also after an update that does not say so again and a reload; to the general queue: the team", async () => {
      const s = server({ config: generalClosed(), messages: [question], route: (path, method) => (path === HANDOFF && method === "POST" ? json(left()) : undefined) });
      const w = tab();
      await choose(w, "Tributi");
      await until(() => s.follows.length === 1 && !w.waitBar().hidden);
      s.update(waiting({ handoffTransfer: { at: iso(-500), team: "Anagrafe" } }));
      await until(() => strip(w)[0] === LEFT_TO("Anagrafe"));
      s.update(waiting());
      await tick(60);
      expect(strip(w)[0]).toBe(LEFT_TO("Anagrafe"));
      s.update(waiting({ handoffTransfer: { at: iso(-400), team: "Anagrafe" } }));
      const again = reload();
      await until(() => !again.waitBar().hidden);
      expect(strip(again)[0]).toBe(LEFT_TO("Anagrafe"));
      s.update(waiting({ handoffTransfer: { at: iso(-300), team: null } }));
      await until(() => strip(again)[0] === IT.requestLeft);
      // Closed, then a new request: the group chosen now, not where the last one went.
      s.update({ handoffRequestedAt: iso(-1000), handoffEnded: "resolved", handoffWaitingSince: null, handoffExpiresAt: null });
      await until(() => again.waitBar().hidden);
      await choose(again, "Tributi");
      await until(() => !again.waitBar().hidden);
      expect(strip(again)[0]).toBe(LEFT_TO("Tributi"));
    });

    const THURSDAY = { it: "Il team torna gioved\u00ec alle 9:00.", en: "The team is back on Thursday at 9:00." };
    const FRIDAY = { it: "Il team torna venerd\u00ec alle 15:00.", en: "The team is back on Friday at 15:00." };
    /** Closed by their hours, the general queue and Tributi each with its own return; the settings' line (BACK) is the first of all. */
    const withBack = () => {
      const cfg = generalClosed();
      (cfg.handoff as Json).returns = [
        { teams: [null], at: iso(9_000_000), texts: FRIDAY },
        { teams: ["Tributi", "Sociale"], at: iso(7_200_000), texts: THURSDAY },
      ];
      return cfg;
    };

    it("the tab closed and opened again (nothing of the request kept in it): the group the server names, back by its own hours only", async () => {
      const s = server({ config: withBack(), conversation: conv(waiting({ handoffTeam: "Tributi" })), messages: [question] });
      vi.stubGlobal("sessionStorage", memoryStorage());
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => !w.waitBar().hidden);
      expect([...strip(w), w.$(".ga-wait-more")!.textContent]).toEqual([LEFT_TO("Tributi"), false, THURSDAY.it]);
      // Another group, whose return is not known: none is said, and never the general one.
      await until(() => s.follows.length === 1);
      s.update(waiting({ handoffTeam: "Anagrafe" }));
      await until(() => strip(w)[0] === LEFT_TO("Anagrafe"));
      expect([strip(w)[1], w.$(".ga-wait-more")!.textContent]).toEqual([true, ""]);
      // The general queue, as the server says: the team, by the general hours, not by the first of all to be back.
      s.update(waiting({ handoffTeam: null }));
      await until(() => strip(w)[0] === IT.requestLeft);
      expect(w.$(".ga-wait-more")!.textContent).toBe(FRIDAY.it);
    });

    it("the general queue chosen on the card: back by its own hours at once; an older server says no time, not another's", async () => {
      const cfg = withBack();
      const older = { ...(cfg.handoff as Json) };
      delete older.returns;
      for (const [config, line] of [
        [cfg, FRIDAY.it],
        [{ ...cfg, handoff: older }, ""],
      ] as const) {
        server({ config, messages: [question], route: (path, method) => (path === HANDOFF && method === "POST" ? json(left({ message: "Ho inoltrato la richiesta al team." })) : undefined) });
        vi.stubGlobal("sessionStorage", memoryStorage());
        vi.stubGlobal("localStorage", memoryStorage());
        const w = tab();
        await choose(w, WORDS.any);
        await until(() => !w.waitBar().hidden);
        expect(strip(w)).toEqual([IT.requestLeft, !line]);
        expect(w.$(".ga-wait-more")!.textContent).toBe(line);
        for (const handle of mounted.splice(0)) handle.destroy();
      }
    });

    it("a return past by the server's clock, not yet by this device's: not said", async () => {
      server({ config: withBack(), conversation: conv(waiting({ handoffTeam: "Tributi" })), messages: [question], ahead: 7_300_000 });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => !w.waitBar().hidden);
      expect([...strip(w), w.$(".ga-wait-more")!.textContent]).toEqual([LEFT_TO("Tributi"), true, ""]);
    });

    it("the chat left open past the return the line says: it says it no more", async () => {
      const s = server({ config: withBack(), conversation: conv(waiting({ handoffTeam: "Tributi" })), messages: [question] });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      const more = w.$(".ga-wait-more")!;
      await until(() => !w.waitBar().hidden && s.follows.length === 1);
      expect(more.textContent).toBe(THURSDAY.it);
      // Tributi is back in 7200 s, the general queue in 9000.
      const now = Date.now;
      const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + 7_300_000);
      try {
        s.update(waiting({ handoffTeam: "Tributi" }));
        await until(() => more.hidden);
        expect([more.textContent, ...strip(w)]).toEqual(["", LEFT_TO("Tributi"), true]);
        s.update(waiting({ handoffTeam: null }));
        await until(() => !more.hidden);
        expect(more.textContent).toBe(FRIDAY.it);
      } finally {
        clock.mockRestore();
      }
    });

    it("an English visitor of a site with Italian texts only: the line in English, as marked; nothing in Italian passes for English", async () => {
      const s = server({ config: withBack(), conversation: conv(waiting({ handoffTeam: "Tributi" })), messages: [question] });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab("en");
      await until(() => !w.waitBar().hidden);
      const more = w.$(".ga-wait-more")!;
      await until(() => more.textContent);
      expect([more.textContent, more.closest("[lang]")!.getAttribute("lang")]).toEqual([THURSDAY.en, "en"]);
      // Before a request: the person button's name says no Italian line in English.
      s.update({ handoffRequestedAt: iso(-1000), handoffEnded: "resolved", handoffWaitingSince: null, handoffExpiresAt: null });
      await until(() => w.waitBar().hidden);
      const button = w.person()!;
      expect(button.lang).toBe("en");
      expect(button.getAttribute("aria-label")).not.toContain(BACK);
    });

    it("left in another tab: the group the event names; an older server names none, and the strip says the team as before", async () => {
      const s = server({ config: withBack(), messages: [question] });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => s.follows.length === 1);
      s.update(waiting({ handoffTeam: "Tributi" }));
      await until(() => strip(w)[0] === LEFT_TO("Tributi"));
      s.update({ handoffRequestedAt: iso(-1000), handoffEnded: "resolved", handoffWaitingSince: null, handoffExpiresAt: null });
      await until(() => w.waitBar().hidden);
      // The next one, unnamed: never the one before.
      s.update(waiting());
      await until(() => !w.waitBar().hidden);
      expect(strip(w)[0]).toBe(IT.requestLeft);
    });

    it("a new conversation after a request moved to a group: \u00abnot sure\u00bb there is the team", async () => {
      const s = server({ config: generalClosed(), messages: [question], conversation: conv(waiting({ handoffTeam: "Anagrafe" })), route: (path, method) => (path === HANDOFF && method === "POST" ? json(left()) : undefined) });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => !w.waitBar().hidden && strip(w)[0] === LEFT_TO("Anagrafe"));
      s.state.conversation = conv();
      w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
      w.$$("[role=menuitem]").find((b) => b.textContent === IT.newChat)!.click();
      await until(() => w.waitBar().hidden);
      await until(() => w.person()?.hidden === false);
      w.person()!.click();
      await until(() => w.button(WORDS.any));
      w.button(WORDS.any)!.click();
      await until(() => !w.waitBar().hidden);
      expect(strip(w)[0]).toBe(IT.requestLeft);
    });

    it("a name with signs a replacement would read is shown as written", async () => {
      const cfg = generalClosed();
      ((cfg.handoff as Json).teams as Json[])[1]!.name = "Tributi $& {team}";
      server({ config: cfg, route: (path, method) => (path === HANDOFF && method === "POST" ? json(left()) : undefined) });
      const w = tab();
      await choose(w, "Tributi");
      await until(() => !w.waitBar().hidden);
      expect(strip(w)[0]).toBe("Richiesta lasciata a: Tributi $& {team}");
    });
  });

  it("a contact left at the limit of a group's wait sends no group: the server keeps the request's own, also after a move", async () => {
    const s = server({ config: withForm(), conversation: conv(), messages: [question], route: (path, method) => (path === HANDOFF && method === "POST" ? json(waitTeam()) : path === CONTACT && method === "POST" ? json({ message: "Grazie", url: null, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: true, opensAt: null }) : undefined) });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const sent = () => s.sent.filter((r) => r.path === CONTACT).map((r) => r.body);
    const w = tab();
    await until(() => s.follows.length === 1);
    await choose(w, "Tributi");
    await until(() => !w.waitBar().hidden);
    s.update({ handoffRequestedAt: iso(-180_000), handoffEnded: "expired", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.$(".ga-busy") && w.$(".ga-contact-form"));
    fill(w);
    await until(() => sent().length === 1);
    expect(sent()).toEqual([{ email: "mario.rossi@example.com" }]);
  });

  it("a waiting request moved to a group nobody of which can answer now: where it went, that group's contacts and the form, which sends no group", async () => {
    const s = server({ config: withForm(), conversation: conv(), messages: [question], route: (path, method) => (path === HANDOFF && method === "POST" ? json(waitTeam()) : path === CONTACT && method === "POST" ? json({ message: "Grazie", url: null, requestedAt: iso(-1000), expiresAt: null, recorded: true, available: false, opensAt: null }) : undefined) });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const sent = () => s.sent.filter((r) => r.path === CONTACT).map((r) => r.body);
    const w = tab();
    await until(() => s.follows.length === 1);
    await choose(w, "Tributi");
    await until(() => !w.waitBar().hidden);
    expect(w.$(".ga-contact-form")).toBeNull();
    // The event of the move: nobody of Anagrafe can answer now, its phone and no page of its own.
    s.update({ mode: "assistant", agentName: null, handoffRequestedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: null, handoffTransfer: { at: iso(-500), team: "Anagrafe", available: false, opensAt: null, url: null, contacts: { phone: "+39 06 3333 4444", email: null } } });
    await until(() => w.$(".ga-contact-form"));
    const box = w.$$(".ga-handoff").at(-1)!;
    expect(box.textContent).toContain(IT.handoffMoved.replace("{team}", "Anagrafe"));
    expect(box.querySelector(".ga-contacts")!.textContent).toContain("+39 06 3333 4444");
    expect(box.textContent).not.toContain("5555 0101");
    fill(w);
    await until(() => sent().length === 1);
    expect(sent()).toEqual([{ email: "mario.rossi@example.com" }]);
  });

  it("moved to another group while no page showed it: told once when the conversation is opened again, not at every reload (1.0.56)", async () => {
    const moved = (at: number, team: string): Json => conv({ handoffRequestedAt: iso(-60_000), handoffWaitingSince: iso(-60_000), handoffExpiresAt: null, handoffTeam: team, handoffTransfer: { at: new Date(at).toISOString(), team } });
    const s = server({ config: withTeams(), conversation: moved(Date.now() - 30_000, "Anagrafe"), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const line = (team: string) => IT.handoffMoved.replace("{team}", team);
    const told = (w: Tab, team: string) => w.notices().filter((n) => n === line(team)).length;
    const reload = async () => {
      for (const handle of mounted.splice(0)) handle.destroy();
      const w = tab();
      await until(() => !w.waitBar().hidden);
      return w;
    };
    const first = await reload();
    expect(told(first, "Anagrafe")).toBe(1);
    // Its event read again, then reloads: still once.
    await until(() => s.follows.length);
    s.update(moved(Date.parse((s.state.conversation as { handoffTransfer: { at: string } }).handoffTransfer.at), "Anagrafe"));
    await tick(60);
    expect(told(first, "Anagrafe")).toBe(1);
    expect(told(await reload(), "Anagrafe")).toBe(1);
    // Moved again while closed: that one too, once.
    s.state.conversation = moved(Date.now() - 1000, "Tributi");
    for (let i = 0; i < 2; i++) {
      const w = await reload();
      expect([told(w, "Anagrafe"), told(w, "Tributi")]).toEqual([1, 1]);
    }
  });

  it("moved to a closed group, waiting or taken: the server's line, in its language, with when they are back, in place of the widget's (1.0.56)", async () => {
    const away = (at: number, message: string) => ({
      mode: "assistant" as const,
      agentName: null,
      handoffRequestedAt: iso(-60_000),
      handoffWaitingSince: iso(at),
      handoffExpiresAt: null,
      handoffTeam: "Anagrafe",
      handoffTransfer: { at: iso(at), team: "Anagrafe", available: false, opensAt: iso(3_600_000), url: null, contacts: { phone: "+39 06 3333 4444", email: null }, message, lang: "en" },
    });
    const line = "Your request has been passed to: Anagrafe. Nobody there is available right now: they are back tomorrow at 9:00 and will answer you here.";
    const s = server({ config: withForm(), conversation: conv({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-60_000), handoffWaitingSince: null, handoffExpiresAt: null }), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1);
    // A person had it.
    s.update(away(-1000, line));
    await until(() => w.$(".ga-contact-form"));
    const box = w.$$(".ga-handoff").at(-1)!;
    expect(box.firstElementChild!.textContent).toBe(line);
    expect(box.firstElementChild!.getAttribute("lang")).toBe("en");
    expect(box.querySelector(".ga-contacts")!.textContent).toContain("+39 06 3333 4444");
    expect(w.root.textContent).not.toContain(IT.handoffMoved.replace("{team}", "Anagrafe"));
    // The line above the input names the same group.
    expect(w.$(".ga-wait-text")!.textContent).toContain("Anagrafe");
    // Moved again while it waits.
    const next = line.replace("tomorrow", "on Monday");
    s.update(away(-500, next));
    await until(() => w.$$(".ga-handoff").at(-1)!.firstElementChild!.textContent === next);
  });

  it("a request the person moves to another group: the visitor reads where it went, then waits again", async () => {
    const STORED = { "m-ai-a:wgt_1:conversation": "conv_1" };
    const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD };
    const s = server({ config: withTeams(), conversation: conv({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-60_000), handoffWaitingSince: null, handoffExpiresAt: null }), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1);
    s.update({ mode: "assistant", agentName: null, handoffRequestedAt: iso(-60_000), handoffWaitingSince: iso(-1000), handoffExpiresAt: null, handoffTransfer: { at: iso(-1000), team: "Tributi" } });
    await until(() => w.notices().includes(IT.handoffMoved.replace("{team}", "Tributi")));
    expect(w.notices()).not.toContain(IT.backToAssistant);
    await until(() => !w.waitBar().hidden);
    // Taken again, then moved to no group: the line without a name.
    s.update({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-60_000), handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => w.notices().includes(IT.agentJoined.replace("{name}", "Maria Rossi")));
    s.update({ mode: "assistant", agentName: null, handoffRequestedAt: iso(-60_000), handoffWaitingSince: iso(-500), handoffExpiresAt: null, handoffTransfer: { at: iso(-500), team: null } });
    await until(() => w.notices().includes(IT.handoffMovedQueue));
  });

  it("a message that finds nobody any more: how that came is told as its event says, or as the conversation reads, then the message goes to the assistant", async () => {
    const STORED = { "m-ai-a:wgt_1:conversation": "conv_1" };
    const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD };
    const taken = (): Json => ({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-60_000), handoffWaitingSince: null, handoffExpiresAt: null });
    const ways: [string, Json, boolean][] = [
      [IT.handoffMoved.replace("{team}", "Tributi"), { handoffWaitingSince: iso(-1000), handoffTransfer: { at: iso(-1000), team: "Tributi" } }, true],
      [IT.handoffClosed, { handoffWaitingSince: null, handoffEnded: "resolved" }, false],
    ];
    for (const [line, now, event] of ways) {
      const gone = conv({ mode: "assistant", agentName: null, handoffRequestedAt: iso(-60_000), handoffExpiresAt: null, ...now });
      let refused = false;
      const s: ReturnType<typeof server> = server({
        config: withTeams(),
        conversation: conv(taken()),
        messages: [question],
        route: (path, method) => {
          // The settings, read again before the end is told, take their time.
          if (refused && path.endsWith("/config")) return new Promise((r) => setTimeout(() => r(json(withTeams())), 200));
          if (path !== "/v1/conversations/conv_1/messages" || method !== "POST") return undefined;
          refused = true;
          // Refused first; the event comes a moment later, or never.
          if (event) setTimeout(() => s.update(gone), 60);
          else s.state.conversation = gone;
          return json({ error: { code: "conflict", message: "assistant mode", details: { reason: "assistant_mode" } } }, 409);
        },
      });
      vi.stubGlobal("localStorage", memoryStorage(STORED));
      const w = tab();
      await until(() => s.follows.length === 1);
      const input = w.$<HTMLTextAreaElement>(".ga-input")!;
      input.value = "Ci sono novità?";
      input.dispatchEvent(new Event("input"));
      w.$<HTMLButtonElement>(".ga-send")!.click();
      await until(() => s.sent.some((r) => r.path === "/v1/conversations/conv_1/runs"));
      // Told above the message it was written with, not under the answer to it.
      await until(() => w.notices().includes(line));
      const order = w.$$(".ga-system, .ga-msg-user").map((n) => n.textContent ?? "");
      expect(order.findIndex((x) => x === line)).toBeLessThan(order.findIndex((x) => x.includes("Ci sono novità?")));
      expect(w.notices()).not.toContain(IT.backToAssistant);
      for (const handle of mounted.splice(0)) handle.destroy();
    }
  });

  it("a message that finds another person has the chat goes to them, and nobody says that the assistant is back", async () => {
    const person = (name: string) => conv({ mode: "human", agentName: name, handoffRequestedAt: iso(-60_000), handoffWaitingSince: null, handoffExpiresAt: null });
    let posts = 0;
    const s: ReturnType<typeof server> = server({
      config: withTeams(),
      conversation: person("Maria Rossi"),
      messages: [{ id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD }],
      route: (path, method, body) => {
        if (path !== "/v1/conversations/conv_1/messages" || method !== "POST") return undefined;
        if (++posts > 1) return json({ id: "msg_2", conversationId: "conv_1", role: "user", content: (body as Json).content, citations: [], status: "complete", feedback: null, createdAt: iso(0) }, 201);
        // Handed back and taken by somebody else in the same moment; neither is heard on the stream.
        s.state.conversation = person("Luigi Bianchi");
        return json({ error: { code: "conflict", message: "assistant mode", details: { reason: "assistant_mode" } } }, 409);
      },
    });
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const w = tab();
    await until(() => s.follows.length === 1);
    w.type("Ci sono novità?");
    await until(() => posts === 2);
    await tick();
    expect(w.notices()).toContain(IT.agentJoined.replace("{name}", "Luigi Bianchi"));
    expect(w.notices()).not.toContain(IT.backToAssistant);
    expect(s.sent.some((r) => r.path === "/v1/conversations/conv_1/runs")).toBe(false);
    expect(w.$$(".ga-msg-user").filter((n) => n.textContent!.includes("Ci sono novità?"))).toHaveLength(1);
  });
});

describe("what the visitor sees as one step changes in one (1.0.59)", () => {
  const STORED = { "m-ai-a:wgt_1:conversation": "conv_1" };
  const HANDOFF = "/v1/conversations/conv_1/handoff";
  const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Mi serve un certificato", citations: [], status: "complete", feedback: null, createdAt: OLD };
  const waits = (): Json => ({ handoffRequestedAt: iso(-1000), handoffAskedAt: iso(-1000), handoffWaitingSince: iso(-1000), handoffExpiresAt: iso(179_000) });
  const joins = (): Json => ({ mode: "human", agentName: "Maria Rossi", handoffRequestedAt: iso(-1000), handoffWaitingSince: null, handoffExpiresAt: null });
  const JOINED = IT.agentJoined.replace("{name}", "Maria Rossi");
  const TALKS = IT.handoffWith.replace("{name}", "Maria Rossi");
  const title = (w: Tab) => w.$(".ga-title h2")!.textContent;
  /** A message of the person's, on every open stream. */
  const says = (s: ReturnType<typeof server>, content: string) => {
    const message = { id: "msg_p", conversationId: "conv_1", role: "assistant", content, citations: [], status: "complete", feedback: null, createdAt: iso(0), author: { type: "human", name: "Maria Rossi" } };
    for (const f of s.follows) f.push(`id: 900\ndata: ${JSON.stringify({ id: 900, conversationId: "conv_1", ts: OLD, type: "message.created", data: { message } })}\n\n`);
  };

  /** A stored conversation, a person asked for with the card, the server's answer to it still to come: `answer(status)` sends it. */
  async function asking() {
    let answer!: (status?: number) => void;
    const answered = new Promise<number>((r) => (answer = (status = 200) => r(status)));
    const s = server({
      messages: [question],
      route: (path, method) =>
        path === HANDOFF && method === "POST"
          ? answered.then((status) =>
              status === 200 ? json({ message: "Un operatore ti risponderà qui.", url: null, requestedAt: iso(-1000), expiresAt: iso(179_000) }) : json({ error: { code: "internal", message: "no" } }, status),
            )
          : undefined,
    });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1 && w.person()?.hidden === false);
    w.person()!.click();
    await until(() => w.button(HO.yes));
    w.button(HO.yes)!.click();
    await until(() => s.handoffs().length === 1);
    return { s, w, answer };
  }

  it("a request whose event comes before its answer: the card, its notice and the waiting line wait for the answer", async () => {
    const { s, w, answer } = await asking();
    s.update({ ...waits(), handoffWaitingSince: iso(-305_000) });
    await tick(150);
    expect([!!w.card(), w.waitBar().hidden, w.$(".ga-handoff")]).toEqual([true, true, null]);
    answer();
    await until(() => w.$(".ga-handoff"));
    expect([w.card(), w.waitBar().hidden]).toEqual([null, false]);
    // What the event says is there with it, not at the end of the time it is held.
    expect(w.waitBar().textContent).toContain(IT.handoffWaitingFor.replace("{n}", "5"));
  });

  it("an answer that takes longer than a second does not hold the waiting line; its notice comes once", async () => {
    const { s, w, answer } = await asking();
    s.update(waits());
    await until(() => !w.waitBar().hidden, 1500);
    expect(w.$(".ga-handoff")).toBeNull();
    answer();
    await until(() => w.$(".ga-handoff"));
    await tick(50);
    expect([w.$$(".ga-handoff").length, w.card(), w.waitBar().hidden]).toEqual([1, null, false]);
  });

  it("a request that fails after its event: what the server said stands, the visitor waits", async () => {
    const { s, w, answer } = await asking();
    s.update(waits());
    await tick(50);
    answer(500);
    await until(() => !w.waitBar().hidden, 1500);
    expect(w.person()!.getAttribute("aria-disabled")).toBe("true");
  });

  it("a person who joins before the request's answer is there at once, and the wait is over for good", async () => {
    const { s, w, answer } = await asking();
    s.update(waits());
    s.update(joins());
    says(s, "Buongiorno, sono Maria.");
    await until(() => title(w) === TALKS, 250);
    answer();
    await until(() => w.$(".ga-handoff"));
    // Longer than any of them is held.
    await tick(1100);
    expect([w.waitBar().hidden, title(w), w.notices().filter((n) => n === JOINED).length]).toEqual([true, TALKS, 1]);
  });

  it("a person joins: the header, the notice and their greeting together, said once; the focus of the button that goes moves on", async () => {
    const s = server({ conversation: conv(waits()), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1 && !w.waitBar().hidden);
    listen(w);
    w.person()!.focus();
    s.update(joins());
    await tick(100);
    expect([title(w), w.waitBar().hidden, w.notices().includes(JOINED)]).toEqual(["Assistente del Comune", false, false]);
    says(s, "Buongiorno, sono Maria.");
    await until(() => w.$(".ga-msg-person"));
    expect([title(w), w.waitBar().hidden, w.notices().includes(JOINED)]).toEqual([TALKS, true, true]);
    // Seen: the name and who it is; the assistant's name and picture are back once they are done.
    expect(w.$(".ga-title .ga-subtitle")!.textContent).toBe(IT.personTeam);
    expect(w.$(".ga-avatar circle")!.getAttribute("r")).toBe("4");
    expect(w.$(".ga-panel")!.getAttribute("aria-label")).toBe("Assistente del Comune");
    expect(w.person()!.hidden).toBe(true);
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    await tick(50);
    // Heard: who joined, then their words, two sentences in one announcement.
    expect(w.said.filter(Boolean)).toEqual([`${JOINED}. Maria Rossi: Buongiorno, sono Maria.`]);
    s.update({ handoffRequestedAt: iso(-1000), handoffEnded: "resolved", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => title(w) === "Assistente del Comune");
    expect(w.$(".ga-avatar circle")?.getAttribute("r")).not.toBe("4");
    expect(w.person()!.hidden).toBe(false);
  });

  it("a person who joins without a greeting is there within a moment", async () => {
    const s = server({ conversation: conv(waits()), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1 && !w.waitBar().hidden);
    s.update(joins());
    await until(() => title(w) === TALKS && w.notices().includes(JOINED), 600);
  });

  it("the office closes the request: the header, the note under the box and the notice in one step, once the settings are read", async () => {
    let settings: (() => void) | null = null;
    let slow = false;
    const s = server({
      conversation: conv(joins()),
      messages: [question],
      route: (path) => (slow && path.endsWith("/config") ? new Promise<Response>((r) => (settings = () => r(json(config())))) : undefined),
    });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    const w = tab();
    await until(() => s.follows.length === 1 && title(w) === TALKS);
    slow = true;
    // At every change of the page: the person gone from the header and no notice yet?
    const halves: string[] = [];
    let was = "";
    const watch = setInterval(() => {
      const now = `${title(w) === TALKS} ${w.notices().includes(IT.handoffClosed)}`;
      if (now !== was) halves.push((was = now));
    });
    onTestFinished(() => clearInterval(watch));
    s.update({ handoffRequestedAt: iso(-1000), handoffEnded: "resolved", handoffWaitingSince: null, handoffExpiresAt: null });
    await until(() => settings);
    await tick(100);
    expect(halves).toEqual(["true false"]);
    settings!();
    await until(() => w.notices().includes(IT.handoffClosed));
    await tick();
    expect(halves).toEqual(["true false", "false true"]);
    expect(w.$(".ga-end-btn")).not.toBeNull();
  });

  it("a sentence without the name's place never says «undefined» in the header", async () => {
    const s = server({ conversation: conv(joins()), messages: [question] });
    vi.stubGlobal("localStorage", memoryStorage(STORED));
    // The page's own wording.
    const w = tab("it", { handoffWith: "Risponde una persona" });
    await until(() => s.follows.length === 1 && title(w)!.includes("Maria Rossi"));
    expect(title(w)).toBe("Risponde una personaMaria Rossi");
  });
});

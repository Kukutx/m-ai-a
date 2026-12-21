// @vitest-environment happy-dom
// The question at the first close whether to keep the conversation on this device (features.keepAsk, 1.0.55): off by
// default; asked once per conversation, at a close by the visitor or New conversation, after a question and its answer;
// Yes keeps it as the menu does, No deletes it from this device only; never while a person is asked for or answers,
// once kept, with nothing exchanged, or for a signed-in user; a tab closed asks nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/app.js";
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

/** The server; `conv`: more of conv_1 (a person asked for or answering); `theme`: more of the widget's look; `failing`: no answer comes. */
function server(features: Json, conv: Json = {}, theme: Json = {}, failing = false) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const messages = [
    { id: "msg_u", conversationId: "conv_1", role: "user", content: "Orari dell'anagrafe", citations: [], status: "complete", feedback: null, createdAt: OLD },
    { id: "msg_a", conversationId: "conv_1", role: "assistant", content: ANSWER, citations: [], status: "complete", feedback: null, createdAt: OLD },
  ];
  const one = (id: string, title: string) => ({ id, title, createdAt: OLD, updatedAt: OLD, ...(id === "conv_1" ? conv : {}) });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const file = languageFile(path);
      if (file) return file;
      const method = init?.method ?? "GET";
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method, path, body });
      if (path.endsWith("/config"))
        return json({
          widgetId: "wgt_1",
          assistant: { name: "Assistente", greeting: "Buongiorno", suggestions: ["Orari dell'anagrafe"], placeholder: null, disclaimer: "Risposte automatiche." },
          theme: { accentColor: "#0066cc", mode: "light", position: "bottom-right", radius: 16, resumeConversation: "continue", ...theme },
          defaultLocale: "it",
          features,
          protocolVersion: "1",
        });
      if (path === "/v1/sessions") {
        const { anonymousId, userToken } = body as { anonymousId?: string; userToken?: string };
        const subject = userToken ? { id: "user:42", kind: "user", name: "Maria" } : { id: `anon:${anonymousId}`, kind: "anonymous", name: null };
        return json({ token: `tok_${anonymousId ?? "u"}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject });
      }
      if (path === "/v1/conversations" && method === "POST") return json(one("conv_1", "Orari"));
      if (path === "/v1/conversations" && method === "GET") return json({ items: [one("conv_1", "Orari")], nextCursor: null });
      if (path === "/v1/conversations/conv_1" && method === "GET") return json(one("conv_1", "Orari"));
      if (path === "/v1/conversations/conv_1/messages" && method === "GET") return json({ items: messages, nextCursor: null });
      if (path === "/v1/conversations/conv_1/runs" && failing) return json({ error: { code: "invalid_request", message: "no" } }, 400);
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
function mount(identify: (() => Promise<string>) | null = null) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  const handle = window.__mAiAMount!({
    options: { widgetId: "wgt_1", apiBase: "https://api.example", locale: "it", launcher: false, open: false, pageContext: false } as never,
    root,
    host,
    launcher: null,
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
const kept = () => JSON.parse(window.localStorage.getItem(KEPT_KEY) ?? "[]") as { c: string }[];

async function ask(w: W) {
  w.handle.open();
  await until(() => w.$(".ga-suggestion"));
  w.$<HTMLButtonElement>(".ga-suggestion")!.click();
  await until(() => w.$(".ga-msg-assistant .ga-actions"));
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  for (const h of mounted.splice(0)) h.destroy();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("the question at the first close whether to keep the conversation (keepAsk)", () => {
  it("off by default: the close button closes, with keeping offered in the menu", async () => {
    server(KEEP);
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("on: the first close asks in the panel, on this device, with the site's line and the privacy notice; Yes keeps it and closes", async () => {
    server(ASK, {}, { privacyUrl: "https://example.org/privacy" });
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    // The panel stays, with the card above the input; the conversation is still on screen behind it.
    expect(opened(w)).toBe(true);
    const c = card(w)!;
    expect(c.getAttribute("role")).toBe("group");
    expect(c.querySelector("#ga-keep-q")!.textContent).toBe(IT.keepAsk.replace("{n}", "7"));
    expect(IT.keepAsk).toContain("su questo dispositivo");
    // The link says it opens in a new tab, to screen readers.
    expect(c.querySelector("#ga-keep-d")!.textContent).toMatch(new RegExp(`^${IT.keepAskWho} ${IT.keepServer} ${IT.privacy}`.replace(/[.?]/g, "\\$&")));
    expect(c.querySelector<HTMLAnchorElement>("a")!.href).toBe("https://example.org/privacy");
    expect(yes(w).textContent).toBe(IT.keepAskYes);
    expect(no(w).textContent).toBe(IT.keepAskNo);
    expect(w.root.activeElement).toBe(yes(w));
    expect(w.$(".ga-msg-assistant")).not.toBeNull();
    expect(kept()).toEqual([]);

    yes(w).click();
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
    // Kept: the next open shows it and the next close asks nothing.
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  it("No deletes it from this device only (as Delete conversation): not kept, not in History here, a new chat, nothing deleted on the server", async () => {
    const sent = server(ASK);
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    no(w).click();
    expect(opened(w)).toBe(false);
    expect(kept()).toEqual([]);
    expect(JSON.parse(window.sessionStorage.getItem("m-ai-a:wgt_1:hidden")!)).toEqual(["conv_1"]);
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:conversation")).toBeNull();
    expect(sent.some((r) => r.method === "DELETE")).toBe(false);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-msg-assistant")).toBeNull();
  });

  it("asked once per conversation: closing again without choosing closes, and later closes ask nothing, also after a reload", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    expect(card(w)).not.toBeNull();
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

  it("Escape is a close by the visitor too; Escape on the card closes without choosing", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    const esc = (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    esc(w.$(".ga-input")!);
    expect(opened(w)).toBe(true);
    expect(card(w)).not.toBeNull();
    esc(yes(w));
    expect(opened(w)).toBe(false);
    expect(kept()).toEqual([]);
  });

  it("the launcher's press is a close by the visitor too; the page's own close() asks nothing", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    w.handle.toggle();
    expect(opened(w)).toBe(true);
    expect(card(w)).not.toBeNull();
    w.handle.close();
    expect(opened(w)).toBe(false);
    expect(card(w)).toBeNull();
  });

  it("New conversation asks too; Yes keeps it and starts a new one", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    menuItem(w, IT.newChat).click();
    expect(card(w)).not.toBeNull();
    expect(opened(w)).toBe(true);
    yes(w).click();
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
    expect(opened(w)).toBe(true);
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-msg-assistant")).toBeNull();
  });

  it("New conversation, No: deleted from this device and a new one, the panel stays open", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    menuItem(w, IT.newChat).click();
    no(w).click();
    expect(opened(w)).toBe(true);
    expect(kept()).toEqual([]);
    expect(JSON.parse(window.sessionStorage.getItem("m-ai-a:wgt_1:hidden")!)).toEqual(["conv_1"]);
    await until(() => w.$(".ga-suggestion"));
  });

  it("a question sent instead of an answer: the card goes and is not asked again", async () => {
    server(ASK);
    const w = mount();
    await ask(w);
    menuItem(w, IT.newChat).click();
    expect(card(w)).not.toBeNull();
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
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    w.$("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!.click();
    expect(kept().map((k) => k.c)).toEqual(["conv_1"]);
    closeBtn(w).click();
    expect(card(w)).toBeNull();
    expect(opened(w)).toBe(false);
  });

  for (const [name, conv] of [
    ["a request for a person waits", { handoffRequestedAt: OLD, handoffWaitingSince: OLD, mode: "assistant" }],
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
    closeBtn(w).click();
    expect(card(w)!.querySelector("#ga-keep-q")!.textContent).toBe(IT.keepAskOne);
  });

  it("a tab or browser closed asks nothing: no leave-the-page dialog (pagehide only ends the page's runs, controller.ts)", async () => {
    const add = vi.spyOn(window, "addEventListener");
    server(ASK);
    const w = mount();
    await ask(w);
    closeBtn(w).click();
    expect(add.mock.calls.some(([type]) => type === "beforeunload" || type === "unload")).toBe(false);
    add.mockRestore();
  });
});

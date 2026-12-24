// @vitest-environment happy-dom
// Keeping the conversation on this device from the chat's menu (1.0.49), with session storage and the close question off:
// the item, what it says, the conversation back after the browser is closed, History with only what was kept, stopping,
// and that the chat asks nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/app.js";
import { STRINGS } from "../src/i18n/index.js";
import { languageFile } from "./language-files.js";

type Json = Record<string, unknown>;
const OLD = "2025-11-20T10:39:00.000Z";
const IT = STRINGS.it;
const KEEP = { feedback: true, sources: true, history: true, storage: "session", keep: true, keepDays: 7 };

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

const ANSWER = "L'anagrafe è aperta dal lunedì al venerdì.";

/** The anonymous ids the server closed to conv_1, and those ended. */
let closed: string[] = [];
let ended: string[] = [];

/** The server; the visitor's id has conv_1 only. `gone`: it is deleted (by its retention period, say). */
function server(features: Json, gone = false) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const messages = [
    { id: "msg_u", conversationId: "conv_1", role: "user", content: "Orari dell'anagrafe", citations: [], status: "complete", feedback: null, createdAt: OLD },
    { id: "msg_a", conversationId: "conv_1", role: "assistant", content: ANSWER, citations: [], status: "complete", feedback: null, createdAt: OLD },
  ];
  const conv = (id: string, title: string) => ({ id, title, createdAt: OLD, updatedAt: OLD });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const file = languageFile(path);
      if (file) return file;
      const method = init?.method ?? "GET";
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method, path, body });
      if (gone && path.startsWith("/v1/conversations/conv_1")) return json({ error: { code: "not_found", message: "no" } }, 404);
      if (path.endsWith("/config"))
        return json({
          widgetId: "wgt_1",
          assistant: { name: "Assistente", greeting: "Buongiorno", suggestions: ["Orari dell'anagrafe"], placeholder: null, disclaimer: "Risposte automatiche." },
          theme: { accentColor: "#0066cc", mode: "light", position: "bottom-right", radius: 16, resumeConversation: "continue" },
          defaultLocale: "it",
          features,
          protocolVersion: "1",
        });
      if (path === "/v1/sessions") {
        const { anonymousId } = body as { anonymousId: string };
        if (ended.includes(anonymousId)) return json({ error: { code: "conflict", message: "ended", details: { reason: "identity_ended" } } }, 409);
        const closedTo = closed.includes(anonymousId) ? "conv_1" : null;
        return json({ token: `tok_${anonymousId}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: `anon:${anonymousId}`, kind: "anonymous", name: null }, closedTo });
      }
      if (path === "/v1/conversations/conv_1/close-identity") {
        closed.push(String((init?.headers as Record<string, string>).authorization).replace("Bearer tok_", ""));
        return json({ conversationId: "conv_1", until: new Date(Date.now() + 8 * 86_400_000).toISOString() });
      }
      if (path === "/v1/sessions/end") {
        ended.push((body as { anonymousId: string }).anonymousId);
        return new Response(null, { status: 204 });
      }
      if (path === "/v1/conversations" && method === "POST") return json(conv("conv_1", "Orari"));
      if (path === "/v1/conversations" && method === "GET") return json({ items: [conv("conv_1", "Orari")], nextCursor: null });
      if (path === "/v1/conversations/conv_1" && method === "GET") return json(conv("conv_1", "Orari"));
      if (path === "/v1/conversations/conv_1/messages" && method === "GET") return json({ items: messages, nextCursor: null });
      if (path === "/v1/conversations/conv_1/runs") {
        const { content } = body as { content: string };
        return json({
          run: { id: "run_1", conversationId: "conv_1", status: "running", createdAt: OLD },
          userMessage: { ...messages[0], content },
        });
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
function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  const handle = window.__mAiAMount!({
    options: { widgetId: "wgt_1", apiBase: "https://api.example", locale: "it", launcher: false, open: false, pageContext: false } as never,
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
  return { root, handle, $, $$ };
}
type W = ReturnType<typeof mount>;

const menuBtn = (w: W) => w.$<HTMLButtonElement>("[aria-haspopup=menu]")!;
/** The keep item (whatever it says now). */
const keepItem = (w: W) => w.$<HTMLButtonElement>("#ga-keep-hint")!.closest<HTMLButtonElement>("[role=menuitem]")!;
const itemText = (b: HTMLElement) => b.querySelector(".ga-menu-text > span")!.textContent;
const hintText = (w: W) => w.$("#ga-keep-hint")!.textContent;
const KEPT_KEY = "m-ai-a:wgt_1:kept";

async function ask(w: W) {
  w.handle.open();
  await until(() => w.$(".ga-suggestion"));
  w.$<HTMLButtonElement>(".ga-suggestion")!.click();
  await until(() => w.$(".ga-msg-assistant .ga-actions"));
}

/** The menu opened, its keep item there (once the server counted the id's conversations). */
async function keepShown(w: W) {
  menuBtn(w).click();
  await until(() => !keepItem(w).hidden);
  return keepItem(w);
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  closed = [];
  ended = [];
});

afterEach(() => {
  for (const h of mounted.splice(0)) h.destroy();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("keep the conversation on this device (menu)", () => {
  it("kept from the menu, it comes back after the browser is closed; History lists only it; stopping forgets it", async () => {
    server(KEEP);
    const w = mount();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    // Nothing to keep yet.
    expect(keepItem(w).hidden).toBe(true);
    await ask(w);

    const item = await keepShown(w);
    expect(itemText(item)).toBe("Conserva per 7 giorni");
    expect(hintText(w)).toBe(IT.keepHint);
    // Named by its first line, described by the one under it (not both in its name).
    expect(w.$(`#${item.getAttribute("aria-labelledby")}`)!.textContent).toBe("Conserva per 7 giorni");
    expect(item.getAttribute("aria-describedby")).toBe("ga-keep-hint");
    item.click();
    await until(() => w.$(".ga-banner"));
    // The server closed the visitor's id to the conversation first: what the device keeps opens that one alone.
    const first = window.sessionStorage.getItem("m-ai-a:wgt_1:anon")!;
    expect(closed).toEqual([first]);

    // Kept: what that means, the server's keeping too, read out politely (a confirmation, not an error).
    const banner = w.$(".ga-banner")!;
    expect(banner.classList.contains("ga-banner-info")).toBe(true);
    expect(banner.getAttribute("role")).toBeNull();
    const [record] = JSON.parse(window.localStorage.getItem(KEPT_KEY)!) as { t: number; u: number }[];
    const end = new Date(record!.t);
    end.setDate(end.getDate() + 7);
    expect(record!.u).toBe(end.getTime());
    // In the menu: the weekday, the day, the month and the time, in the widget's language and this device's time zone.
    const until7 = end.toLocaleString("it", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
    // In the notice (XC-17): the date in figures, and the way back as a button in it.
    const short7 = end.toLocaleString("it", { day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" });
    const said = IT.kept.replace("{date}", short7);
    expect(banner.textContent).toBe(`${said} ${IT.cancel}`);
    expect(banner.querySelector(".ga-banner-text .ga-link-btn")!.textContent).toBe(IT.cancel);
    expect(IT.kept).toContain("chi lo usa potrà riaprirla");
    await until(() => w.$("div.ga-sr[aria-live=polite]")?.textContent === said);
    expect(w.root.activeElement).toBe(menuBtn(w));
    expect(JSON.parse(window.localStorage.getItem(KEPT_KEY)!)).toHaveLength(1);
    // Only that record: the rest stays in the tab.
    expect(Object.keys(window.localStorage).filter((k) => k.startsWith("m-ai-a:"))).toEqual([KEPT_KEY]);

    menuBtn(w).click();
    expect(itemText(keepItem(w))).toBe(IT.keepStop);
    expect(hintText(w)).toBe(IT.keptUntil.replace("{date}", until7));
    menuBtn(w).click(); // closes
    w.handle.destroy();

    // The browser is closed and opened again.
    window.sessionStorage.clear();
    const sent = server(KEEP);
    const again = mount();
    again.handle.open();
    await until(() => again.$(".ga-msg-assistant"));
    expect(again.$(".ga-msg-assistant")!.textContent).toContain("lunedì");
    expect(sent.some((r) => r.path === "/v1/conversations/conv_1/messages")).toBe(true);

    // History: the kept one.
    menuBtn(again).click();
    again.$$("[role=menuitem]").find((b) => b.textContent === IT.history)!.click();
    await until(() => again.$(".ga-history-open"));
    expect(again.$$(".ga-history-open span").map((s) => s.textContent)).toEqual(["Orari"]);

    // Back in the conversation, stop keeping it: the device forgets it, and the server ends the id it was kept with; this
    // tab still shows it, under a new one.
    again.$$(".ga-history-open")[0]!.click();
    await until(() => again.$(".ga-msg-assistant"));
    menuBtn(again).click();
    keepItem(again).click();
    expect(again.$(".ga-banner")!.textContent).toBe(`${IT.unkept} ${IT.keepServer}`);
    expect(window.localStorage.getItem(KEPT_KEY)).toBeNull();
    expect(again.$(".ga-msg-assistant")).not.toBeNull();
    await until(() => ended.length === 1);
    expect(ended).toEqual([first]);
    expect(window.sessionStorage.getItem("m-ai-a:wgt_1:anon")).not.toBe(first);
    expect(itemText(await keepShown(again))).toBe("Conserva per 7 giorni");
    menuBtn(again).click();
    again.handle.destroy();

    // Closed again: nothing comes back.
    window.sessionStorage.clear();
    const last = server(KEEP);
    const fresh = mount();
    fresh.handle.open();
    await until(() => fresh.$(".ga-suggestion"));
    expect(last.some((r) => r.path.startsWith("/v1/conversations/conv_1"))).toBe(false);
  });

  it("keyboard: the item is one of the menu's items, reached with the arrow keys", async () => {
    server(KEEP);
    const w = mount();
    await ask(w);
    await keepShown(w);
    menuBtn(w).click();
    menuBtn(w).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    // The last item is "Delete conversation" (1.0.50), keeping is the one before it: no languages to choose here.
    const clear = w.$$("[role=menuitem]").find((b) => b.textContent === "Cancella conversazione")!;
    expect(w.root.activeElement).toBe(clear);
    w.$(".ga-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(w.root.activeElement).toBe(keepItem(w));
    w.$(".ga-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(w.root.activeElement).not.toBe(keepItem(w));
    w.$(".ga-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(w.root.activeElement).toBe(clear);
  });

  it("not offered while the conversation stays anyway (local storage) or the setting is off", async () => {
    for (const features of [{ ...KEEP, storage: "local" }, { ...KEEP, keep: false }, { ...KEEP, storage: undefined }]) {
      server(features);
      const w = mount();
      await ask(w);
      menuBtn(w).click();
      expect(keepItem(w).hidden, JSON.stringify(features)).toBe(true);
      w.handle.destroy();
      window.localStorage.clear();
      window.sessionStorage.clear();
    }
  });

  it("a kept conversation the server no longer has: the device forgets it too", async () => {
    server(KEEP);
    const w = mount();
    await ask(w);
    (await keepShown(w)).click();
    await until(() => window.localStorage.getItem(KEPT_KEY));
    w.handle.destroy();

    window.sessionStorage.clear();
    const sent = server(KEEP, true);
    const again = mount();
    again.handle.open();
    await until(() => sent.some((r) => r.path === "/v1/conversations/conv_1/messages"));
    await until(() => window.localStorage.getItem(KEPT_KEY) === null);
    await until(() => again.$(".ga-suggestion"));
  });

  it("Cancel in the notice after keeping stops keeping at once, and says so with the server's own keeping (XC-17)", async () => {
    server(KEEP);
    const w = mount();
    await ask(w);
    (await keepShown(w)).click();
    // Kept once the client has it (asynchronous: the server is asked first).
    await until(() => w.$(".ga-banner .ga-banner-text .ga-link-btn"));
    expect(window.localStorage.getItem(KEPT_KEY)).not.toBeNull();
    const cancel = w.$<HTMLButtonElement>(".ga-banner .ga-banner-text .ga-link-btn")!;
    expect(cancel.textContent).toBe(IT.cancel);
    cancel.focus();
    cancel.click();
    expect(window.localStorage.getItem(KEPT_KEY)).toBeNull();
    expect(w.$(".ga-banner")!.textContent).toBe(`${IT.unkept} ${IT.keepServer}`);
    expect(w.$(".ga-banner .ga-link-btn")).toBeNull();
    // The button that had the focus is gone: the focus stays in the chat.
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    menuBtn(w).click();
    expect(itemText(keepItem(w))).toBe("Conserva per 7 giorni");
  });

  it("the chat asks nothing: closed, or a new conversation started, without a question; what is not kept goes with the tab", async () => {
    server(KEEP);
    const w = mount();
    await ask(w);
    w.$<HTMLButtonElement>("[data-role=close]")!.click();
    expect(w.$(".ga-panel")!.classList.contains("ga-open")).toBe(false);
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    menuBtn(w).click();
    w.$$("[role=menuitem]").find((b) => b.textContent === IT.newChat)!.click();
    expect(w.$(".ga-keep-ask")).toBeNull();
    await until(() => !w.$(".ga-msg-assistant"));
    expect(Object.keys(window.localStorage).filter((k) => k.startsWith("m-ai-a:"))).toEqual([]);
    expect(closed).toEqual([]);
  });

  it("1 day: the item says so in the singular", async () => {
    server({ ...KEEP, keepDays: 1 });
    const w = mount();
    await ask(w);
    menuBtn(w).click();
    expect(itemText(keepItem(w))).toBe(IT.keepForOne);
  });
});

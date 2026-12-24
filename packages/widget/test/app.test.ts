// @vitest-environment happy-dom
// The chat UI mounted as the loader mounts it, against a scripted API (no server).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/app.js";
import { languageFile } from "./language-files.js";
import { IDENTIFY_GRACE_MS } from "../src/client.js";
import { I } from "../src/dom.js";
import { STRINGS, type Locale } from "../src/i18n/index.js";
import { STYLES } from "../src/styles.js";
import { IDLE_MS } from "../src/views/end.js";

const PAGE = "https://www.comune.example.com/servizi/anagrafe?pratica=123&token=abc";
const OLD = "2025-11-20T10:39:00.000Z";

type Json = Record<string, unknown>;

function config(theme: Json = {}): Json {
  return {
    widgetId: "wgt_1",
    assistant: { name: "Assistente del Comune", greeting: "Buongiorno", suggestions: ["Orari dell'anagrafe"], placeholder: null, disclaimer: "Risposte automatiche." },
    theme: {
      accentColor: "#0066cc",
      mode: "light",
      position: "bottom-right",
      radius: 16,
      // The earlier tests reopen a stored conversation as before 1.0.50; the question at a reopen has its own tests.
      resumeConversation: "continue",
      links: [
        { label: "Segnala un disservizio", url: "/segnalazione_disservizio", description: null, icon: "alert" },
        { label: "Paga online", url: "https://checkout.pagopa.example/", description: null },
      ],
      ...theme,
    },
    defaultLocale: "it",
    features: { feedback: true, sources: true, history: true },
    // A municipality's widget: the built-in wording for a public administration (1.0.55), as every widget had before.
    sector: "public",
    protocolVersion: "1",
  };
}

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "", headers: new Headers(), json: async () => body, blob: async () => new Blob() }) as unknown as Response;

function sse(events: [string, Json][]): Response {
  const enc = new TextEncoder();
  const text = events.map(([type, data], i) => `id: ${i + 1}\nevent: ${type}\ndata: ${JSON.stringify({ seq: i + 1, runId: "run_1", ts: OLD, type, data })}\n\n`).join("");
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode(text));
      c.close();
    },
  });
  return { ok: true, status: 200, headers: new Headers(), body } as unknown as Response;
}

const ANSWER = "### Orari\n\nL'anagrafe è aperta dal lunedì al venerdì [1].";

/** A test's own answer to a request (undefined: the default route). */
type Route = (path: string, method: string, body?: unknown, init?: RequestInit, url?: string) => Response | Promise<Response> | undefined;

/** Routes the widget's requests; records the bodies it sent. A request already stopped is not sent (as in browsers). */
function api(theme: Json = {}, route?: Route) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    const path = new URL(url).pathname;
    const method = init?.method ?? "GET";
    // JSON, or the bytes of an upload.
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    sent.push({ method, path, body });
    const own = route?.(path, method, body, init, url) ?? languageFile(path);
    if (own) return own;
    if (path.endsWith("/config")) return json(config(theme));
    if (path === "/v1/sessions") return json({ token: "tok", expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: "s", kind: "anonymous", name: null } });
    if (path === "/v1/conversations" && method === "POST") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD });
    if (path === "/v1/conversations/conv_1/runs") {
      const { content } = JSON.parse(String(init!.body)) as { content: string };
      return json({
        run: { id: "run_1", conversationId: "conv_1", status: "running", createdAt: OLD },
        userMessage: { id: "msg_u", conversationId: "conv_1", role: "user", content, citations: [], status: "complete", feedback: null, createdAt: new Date().toISOString() },
      });
    }
    if (path === "/v1/runs/run_1/events") {
      const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: ANSWER, citations: [{ index: 1, documentId: "d1", title: "Orari", url: "https://www.comune.example.com/orari", snippet: "" }], status: "complete", feedback: null, createdAt: OLD };
      return sse([
        ["message.started", { messageId: "msg_a" }],
        ["message.delta", { messageId: "msg_a", text: ANSWER }],
        ["message.completed", { message }],
        ["run.completed", { usage: null }],
      ]);
    }
    if (path === "/v1/messages/msg_a/feedback") return json(undefined, 204);
    return json({ error: { code: "not_found", message: "no" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return sent;
}

async function until(test: () => unknown, ms = 3000) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Every widget mounted by the running test: removed after it, so none of them sends anything during the next tests. */
const mounted: { destroy(): void }[] = [];

/** `opts`: embed options over the defaults; `withLauncher`: a launcher button, as the loader adds one. */
function mount(preset: string | undefined, theme: Json = {}, route?: Route, opts: Json & { withLauncher?: boolean; prefetched?: [string, unknown] } = {}) {
  const sent = api(theme, route);
  const host = document.createElement("div");
  host.setAttribute("data-m-ai-a", "");
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  const events: [string, unknown][] = [];
  const { withLauncher, prefetched, ...own } = opts;
  const handle = window.__mAiAMount!({
    options: { widgetId: "wgt_1", apiBase: "https://api.example", locale: "it", preset, launcher: false, open: false, pageContext: true, ...own } as never,
    root,
    host,
    launcher: withLauncher ? root.appendChild(Object.assign(document.createElement("button"), { className: "ga-launcher" })) : null,
    emit: (e, d) => void events.push([e, d]),
    initial: { context: {}, identify: null },
    tools: new Map(),
    strings: prefetched,
  });
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
  const $$ = (s: string) => [...root.querySelectorAll<HTMLElement>(s)];
  mounted.push(handle);
  return { host, root, handle, events, sent, $, $$ };
}

async function ask(w: ReturnType<typeof mount>) {
  w.handle.open();
  await until(() => w.$(".ga-suggestion"));
  w.$<HTMLButtonElement>(".ga-suggestion")!.click();
  await until(() => w.$(".ga-msg-assistant .ga-actions"));
}

const clock = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("it", opts).format(new Date(iso));

beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    /* no storage in this environment: the widget keeps state in memory */
  }
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(PAGE);
});
afterEach(() => {
  for (const handle of mounted.splice(0)) handle.destroy();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("header icon", () => {
  it("shows the image from the config, and the built-in icon on the coloured tile when it cannot be loaded", async () => {
    const w = mount(undefined, { icon: "chat", iconUrl: "https://api.example/v1/widgets/wgt_1/logo?v=abc" });
    w.handle.open();
    await until(() => w.$(".ga-avatar img"));
    const avatar = w.$(".ga-avatar")!;
    expect(avatar.classList.contains("ga-avatar-img")).toBe(true);
    w.$(".ga-avatar img")!.dispatchEvent(new Event("error"));
    expect(avatar.classList.contains("ga-avatar-img")).toBe(false);
    expect(avatar.querySelector("img")).toBeNull();
    expect(avatar.querySelector("svg")!.getAttribute("width")).toBe("18");
  });
});

describe("the menu's download and delete, the rating's thanks (1.0.55)", () => {
  const menuItem = (w: ReturnType<typeof mount>, text: string) => {
    if (w.$<HTMLElement>(".ga-menu")!.hidden) w.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click();
    return w.$$("[role=menuitem]").find((b) => b.textContent === text)!;
  };
  const liveOf = (w: ReturnType<typeof mount>) => {
    const live = w.$(".ga-sr[aria-live=polite]")!;
    const said: string[] = [];
    new MutationObserver(() => said.push(live.textContent!)).observe(live, { childList: true, characterData: true, subtree: true });
    return said;
  };

  it("download: offered once there is a conversation; a text file of it is saved here, nothing is sent; said to screen readers", async () => {
    const made: Blob[] = [];
    const names: string[] = [];
    const spies = [
      vi.spyOn(URL, "createObjectURL").mockImplementation((b) => (made.push(b as Blob), "blob:transcript")),
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {}),
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        names.push(this.download);
      }),
    ];
    try {
      const w = mount(undefined);
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      expect(menuItem(w, "Scarica conversazione").hidden).toBe(true);
      w.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click(); // closes the menu
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => w.$(".ga-msg-assistant .ga-actions"));
      const said = liveOf(w);
      const requests = w.sent.length;
      const item = menuItem(w, "Scarica conversazione");
      expect(item.hidden).toBe(false);
      item.click();
      expect(names).toHaveLength(1);
      expect(names[0]).toMatch(/^conversazione-\d{4}-\d{2}-\d{2}-\d{4}\.txt$/);
      const text = await made[0]!.text();
      expect(text).toContain("Conversazione con Assistente del Comune su www.comune.example.com, scaricata il ");
      expect(text).toContain("\nOrari dell'anagrafe\n");
      expect(text).toContain("L'anagrafe è aperta dal lunedì al venerdì");
      expect(text).toContain("[1] Orari — https://www.comune.example.com/orari");
      expect(text).toContain("\nRisposte automatiche.\n"); // the widget's AI notice
      expect(w.sent.length).toBe(requests);
      await until(() => said.includes("Conversazione scaricata."));
      expect(w.$<HTMLElement>(".ga-menu")!.hidden).toBe(true);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("History: each conversation has its download, read whole from the server; said to screen readers", async () => {
    const made: Blob[] = [];
    const spies = [
      vi.spyOn(URL, "createObjectURL").mockImplementation((b) => (made.push(b as Blob), "blob:transcript")),
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {}),
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {}),
    ];
    try {
      const old = { id: "msg_t", conversationId: "conv_2", role: "user", content: "Quando si paga la Tari?", citations: [], status: "complete", feedback: null, createdAt: OLD };
      const w = mount(undefined, {}, (path, method) => {
        if (path === "/v1/conversations" && method === "GET") return json({ items: [{ id: "conv_2", title: "Tari", createdAt: OLD, updatedAt: OLD }], nextCursor: null });
        if (path === "/v1/conversations/conv_2/messages") return json({ items: [old], nextCursor: null });
        return undefined;
      });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      const live = liveOf(w);
      menuItem(w, IT.history).click();
      await until(() => w.$(".ga-history-item"));
      const save = w.$<HTMLButtonElement>(`.ga-history-item button[aria-label="${IT.download}"]`)!;
      expect(save.nextElementSibling!.getAttribute("aria-label")).toBe(IT.deleteConversation);
      save.click();
      await until(() => made.length === 1);
      expect(await made[0]!.text()).toContain("\nQuando si paga la Tari?\n");
      await until(() => live.includes("Conversazione scaricata."));
      expect(save.hasAttribute("aria-busy")).toBe(false);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("History's delete, apart from the download, asks first: Annulla keeps it, the focus back on its button; Elimina deletes it on the server", async () => {
    let deleted = 0;
    const w = mount(undefined, {}, (path, method) => {
      if (path === "/v1/conversations" && method === "GET")
        return json({ items: [{ id: "conv_2", title: "Tari", createdAt: OLD, updatedAt: OLD }, { id: "conv_3", title: "Orari", createdAt: OLD, updatedAt: OLD }], nextCursor: null });
      if (path === "/v1/conversations/conv_2" && method === "DELETE") return (deleted++, json(undefined, 204));
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    menuItem(w, IT.history).click();
    await until(() => w.$(".ga-history-item"));
    const del = w.$<HTMLButtonElement>(`.ga-history-item button[aria-label="${IT.deleteConversation}"]`)!;
    expect(del.classList.contains("ga-history-del")).toBe(true);
    del.click();
    const banner = w.$(".ga-banner")!;
    expect(banner.querySelector(".ga-banner-text")!.textContent).toBe(`${IT.deleteConfirm} ${IT.deleteConversation} ${IT.cancel}`);
    const [, no] = [...banner.querySelectorAll<HTMLButtonElement>(".ga-banner-text button")];
    expect(w.root.activeElement).toBe(no);
    no!.click();
    await tick();
    expect(w.$(".ga-banner")).toBeNull();
    expect(w.root.activeElement).toBe(del);
    expect(w.$$(".ga-history-item")).toHaveLength(2);
    expect(deleted).toBe(0);
    // The notice's close is a no too.
    del.click();
    w.$<HTMLButtonElement>(".ga-banner > .ga-icon-btn")!.click();
    expect(w.root.activeElement).toBe(del);
    expect(deleted).toBe(0);
    del.click();
    (w.$$(".ga-banner-text button")[0] as HTMLButtonElement).click();
    await until(() => w.$$(".ga-history-item").length === 1);
    expect(deleted).toBe(1);
    expect(w.root.activeElement!.closest(".ga-history-item")!.textContent).toContain("Orari");
  });

  it("History's delete confirmed: the focus stays on its button while it deletes, and after a delete the server refuses", async () => {
    let answer: (r: Response) => void = () => undefined;
    const w = mount(undefined, {}, (path, method) => {
      if (path === "/v1/conversations" && method === "GET") return json({ items: [{ id: "conv_2", title: "Tari", createdAt: OLD, updatedAt: OLD }], nextCursor: null });
      if (path === "/v1/conversations/conv_2" && method === "DELETE") return new Promise<Response>((r) => (answer = r));
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    menuItem(w, IT.history).click();
    await until(() => w.$(".ga-history-item"));
    const del = w.$<HTMLButtonElement>(`.ga-history-item button[aria-label="${IT.deleteConversation}"]`)!;
    del.click();
    (w.$$(".ga-banner-text button")[0] as HTMLButtonElement).click();
    await tick();
    expect(w.root.activeElement).toBe(del);
    answer(json({ error: { code: "forbidden", message: "no" } }, 403));
    await until(() => w.$(".ga-banner"));
    expect(w.$$(".ga-history-item")).toHaveLength(1);
    expect(w.root.activeElement).toBe(del);
  });

  it("History's delete gives the focus to the conversation after it, or the one before when the last goes", async () => {
    const ids = ["conv_2", "conv_3", "conv_4", "conv_5"];
    const w = mount(undefined, {}, (path, method) => {
      if (path === "/v1/conversations" && method === "GET") return json({ items: ids.map((id) => ({ id, title: `Titolo ${id}`, createdAt: OLD, updatedAt: OLD })), nextCursor: null });
      if (method === "DELETE" && ids.some((id) => path === `/v1/conversations/${id}`)) return json(undefined, 204);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    menuItem(w, IT.history).click();
    await until(() => w.$$(".ga-history-item").length === 4);
    const title = (row: Element | null | undefined) => row?.querySelector(".ga-history-open span")?.textContent;
    const remove = async (id: string) => {
      const row = w.$$(".ga-history-item").find((r) => title(r) === `Titolo ${id}`)!;
      row.querySelector<HTMLButtonElement>(".ga-history-del")!.click();
      (w.$$(".ga-banner-text button")[0] as HTMLButtonElement).click();
      await until(() => !row.isConnected);
    };
    const focused = () => {
      const el = w.root.activeElement as HTMLElement | null;
      return el?.classList.contains("ga-history-open") ? title(el.closest(".ga-history-item")) : el?.className;
    };
    // One in the middle: the next one.
    await remove("conv_3");
    expect(focused()).toBe("Titolo conv_4");
    // The last one: the one before it.
    await remove("conv_5");
    expect(focused()).toBe("Titolo conv_4");
  });

  it("History says so when its last conversation is deleted, with the focus on it: never a blank panel", async () => {
    const w = mount(undefined, {}, (path, method) => {
      if (path === "/v1/conversations" && method === "GET") return json({ items: [{ id: "conv_2", title: "Tari", createdAt: OLD, updatedAt: OLD }], nextCursor: null });
      if (path === "/v1/conversations/conv_2" && method === "DELETE") return json(undefined, 204);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    menuItem(w, IT.history).click();
    await until(() => w.$(".ga-history-item"));
    expect(w.$(".ga-history .ga-empty")).toBeNull();
    w.$<HTMLButtonElement>(".ga-history-del")!.click();
    (w.$$(".ga-banner-text button")[0] as HTMLButtonElement).click();
    await until(() => !w.$(".ga-history-item"));
    expect(w.$(".ga-history .ga-empty")!.textContent).toBe(IT.noConversations);
    expect(w.root.activeElement).toBe(w.$(".ga-history .ga-empty"));
  });

  it("History that could not be read keeps a way to ask again in its place", async () => {
    let fail = true;
    const w = mount(undefined, {}, (path, method) => {
      if (path !== "/v1/conversations" || method !== "GET") return undefined;
      return fail ? json({ error: { code: "busy", message: "no" } }, 503) : json({ items: [{ id: "conv_2", title: "Tari", createdAt: OLD, updatedAt: OLD }], nextCursor: null });
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    menuItem(w, IT.history).click();
    await until(() => w.$(".ga-body .ga-end button"), 8000);
    const again = w.$<HTMLButtonElement>(".ga-body .ga-end button")!;
    expect(again.textContent).toBe(IT.retry);
    expect(w.root.activeElement).toBe(again);
    expect(w.$(".ga-banner")).not.toBeNull();
    fail = false;
    again.click();
    await until(() => w.$(".ga-history-item"));
    expect(w.$(".ga-banner")).toBeNull();
  }, 15_000);

  it("Help keeps the focus in the chat: on a collection opened, Back, and the articles «Show more» brings", async () => {
    const article = (i: number) => ({ id: `art_${i}`, collectionId: "col_1", title: `Articolo ${i}`, url: null, date: null, snippet: "" });
    const w = mount(undefined, {}, (path, _m, _b, _i, url) => {
      if (path.endsWith("/config")) return json({ ...config(), features: { feedback: true, sources: true, history: true, helpCenter: true } });
      if (path === "/v1/help/collections") return json({ items: [{ id: "col_1", name: "Anagrafe", articleCount: 3 }, { id: "col_2", name: "Tributi", articleCount: 1 }] });
      if (path === "/v1/help/articles") return new URL(url!).searchParams.get("cursor") ? json({ items: [article(3)], nextCursor: null }) : json({ items: [article(1), article(2)], nextCursor: "c1" });
      return undefined;
    });
    w.handle.showHelp();
    await until(() => w.$$(".ga-help-row").length === 2);
    const row = w.$<HTMLButtonElement>(".ga-help-row")!;
    row.focus();
    row.click();
    expect(w.root.activeElement).toBe(w.$(".ga-body"));
    await until(() => w.$(".ga-more"));
    const more = w.$<HTMLButtonElement>(".ga-more")!;
    more.focus();
    more.click();
    expect(w.root.activeElement).toBe(more);
    await until(() => w.$$(".ga-help-row").length === 3);
    expect(w.root.activeElement).toBe(w.$$(".ga-help-row")[2]);
    const back = w.$<HTMLButtonElement>("[data-role=back]")!;
    back.focus();
    back.click();
    expect(back.hidden).toBe(true);
    expect(w.root.activeElement).toBe(w.$(".ga-body"));
  });

  it("History shows the older conversations a page at a time, each once, the focus on the first of them", async () => {
    const conv = (n: number) => ({ id: `conv_${n}`, title: `Titolo ${n}`, createdAt: OLD, updatedAt: OLD });
    const asked: string[] = [];
    let fail = false;
    const w = mount(undefined, {}, (path, method, _body, _init, url) => {
      if (path !== "/v1/conversations" || method !== "GET") return undefined;
      const cursor = new URL(url!).searchParams.get("cursor");
      if (cursor) asked.push(cursor);
      if (cursor && fail) return json({ error: { code: "busy", message: "no" } }, 503);
      // The second page repeats one that moved meanwhile.
      if (cursor === "c1") return json({ items: [conv(3), conv(4), conv(5)], nextCursor: "c2" });
      if (cursor === "c2") return json({ items: [conv(6)], nextCursor: null });
      return json({ items: [conv(2), conv(3)], nextCursor: "c1" });
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    menuItem(w, IT.history).click();
    await until(() => w.$(".ga-history .ga-more"));
    const titles = () => w.$$(".ga-history-open span").map((x) => x.textContent);
    const more = w.$<HTMLButtonElement>(".ga-history .ga-more")!;
    expect(more.textContent).toBe(IT.olderConversations);
    // A page that fails leaves the list and the button.
    fail = true;
    more.focus();
    more.click();
    await until(() => w.$(".ga-banner"));
    expect(titles()).toEqual(["Titolo 2", "Titolo 3"]);
    fail = false;
    more.focus();
    more.click();
    more.click();
    await until(() => titles().length === 4);
    expect(titles()).toEqual(["Titolo 2", "Titolo 3", "Titolo 4", "Titolo 5"]);
    expect(w.root.activeElement!.textContent).toContain("Titolo 4");
    await until(() => !more.getAttribute("aria-busy"));
    more.focus();
    more.click();
    await until(() => titles().length === 5);
    expect(w.root.activeElement!.textContent).toContain("Titolo 6");
    expect(w.$(".ga-history .ga-more")).toBeNull();
    // Each page was asked for once, the one that failed again.
    expect(asked.filter((c) => c === "c2")).toHaveLength(1);
  });

  it("delete asks first: Annulla has the focus and keeps the conversation; the message box has the focus after it", async () => {
    const w = mount(undefined);
    await ask(w);
    menuItem(w, "Cancella conversazione").click();
    const banner = w.$(".ga-banner")!;
    expect(banner.querySelector(".ga-banner-text")!.textContent).toBe(`${IT.clearConfirm} ${IT.clearChat} ${IT.cancel}`);
    const [, no] = [...banner.querySelectorAll<HTMLButtonElement>(".ga-banner-text button")];
    expect(w.root.activeElement).toBe(no);
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
    no!.click();
    expect(w.$(".ga-banner")).toBeNull();
    expect(w.$$(".ga-msg")).toHaveLength(2);
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    // The notice asked about a conversation left meanwhile deletes nothing.
    menuItem(w, "Cancella conversazione").click();
    const old = w.$$(".ga-banner-text button")[0]!;
    menuItem(w, "Nuova conversazione").click();
    old.click();
    expect(localStorage.getItem("m-ai-a:wgt_1:hidden")).toBeNull();
  });

  it("an answer that comes while the tab is in the background is in the tab's title until the visitor is back", async () => {
    document.title = "Anagrafe";
    let away = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => away });
    try {
      const w = mount(undefined);
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      away = true;
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => w.$(".ga-msg-assistant .ga-actions"));
      expect(document.title).toBe(`(1) ${IT.titleReply} · Anagrafe`);
      away = false;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(document.title).toBe("Anagrafe");
    } finally {
      delete (document as unknown as Record<string, unknown>).hidden; // the prototype's again
    }
  });

  it("a Help search from its box keeps the focus in the box; on a touch screen the view takes it, so the keyboard goes down", async () => {
    const articles = [1, 2].map((i) => ({ id: `art_${i}`, collectionId: "col_1", title: `Articolo ${i}`, url: null, date: null, snippet: "" }));
    const route: Route = (path) => {
      if (path.endsWith("/config")) return json({ ...config(), features: { feedback: true, sources: true, history: true, helpCenter: true } });
      if (path === "/v1/help/collections") return json({ items: [{ id: "col_1", name: "Anagrafe", articleCount: 2 }] });
      if (path === "/v1/help/articles") return json({ items: articles, nextCursor: null });
      return undefined;
    };
    for (const touch of [false, true]) {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: touch && q.includes("coarse"), media: q, addEventListener() {}, removeEventListener() {} }));
      const w = mount(undefined, {}, route);
      w.handle.showHelp();
      await until(() => w.$(".ga-help-row"));
      const said = liveOf(w);
      const box = w.$<HTMLInputElement>(".ga-search-input")!;
      box.focus();
      box.value = "carta";
      box.closest("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
      await until(() => w.$(".ga-search-input") !== box && w.$$(".ga-help-row").length === 2);
      expect(w.root.activeElement, `touch ${touch}`).toBe(touch ? w.$(".ga-body") : w.$(".ga-search-input"));
      await until(() => said.includes(IT.searchCount.replace("{n}", "2")));
      w.handle.destroy();
    }
  });

  it.each(["|---|---|", "| :-: | --- |"])("Copy puts an answer with a table on the clipboard as text with tabs and as a document's table (%s)", async (dashes) => {
    const table = `Orari:\n\n| Ufficio | Ore |\n${dashes}\n| Anagrafe | 9-12 [1] |`;
    const written: Record<string, Blob>[] = [];
    class Item {
      constructor(readonly parts: Record<string, Blob>) {}
    }
    vi.stubGlobal("ClipboardItem", Item);
    const clipboard = { writeText: vi.fn(async () => {}), write: vi.fn(async (items: Item[]) => void written.push(items[0]!.parts)) };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
    try {
      const w = mount(undefined, {}, (path) => {
        if (path !== "/v1/runs/run_1/events") return undefined;
        const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: table, citations: [], status: "complete", feedback: null, createdAt: OLD };
        return sse([
          ["message.started", { messageId: "msg_a" }],
          ["message.delta", { messageId: "msg_a", text: table }],
          ["message.completed", { message }],
          ["run.completed", { usage: null }],
        ]);
      });
      await ask(w);
      w.$<HTMLButtonElement>(".ga-msg-assistant .ga-copy")!.click();
      await until(() => written.length === 1);
      expect(await written[0]!["text/plain"]!.text()).toBe("Orari:\n\nUfficio\tOre\nAnagrafe\t9-12");
      const doc = document.createElement("div");
      doc.innerHTML = await written[0]!["text/html"]!.text();
      expect([...doc.querySelectorAll("table td, table th")].map((c) => c.textContent)).toEqual(["Ufficio", "Ore", "Anagrafe", "9-12"]);
      expect(clipboard.writeText).not.toHaveBeenCalled();
    } finally {
      delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
  });

  it("Enter sends from the box (its key says Send); on a touch screen the keyboard goes down, the focus on Send", async () => {
    for (const touch of [false, true]) {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: touch && q.includes("coarse"), media: q, addEventListener() {}, removeEventListener() {} }));
      const w = mount(undefined);
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      const input = w.$<HTMLTextAreaElement>(".ga-input")!;
      expect(input.getAttribute("enterkeyhint")).toBe("send");
      input.focus();
      input.value = "Orari dell'anagrafe";
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
      expect(w.root.activeElement, `touch ${touch}`).toBe(touch ? w.$(".ga-send") : input);
      await until(() => w.$(".ga-msg-assistant .ga-actions"));
      // Nothing to send: the focus stays.
      input.focus();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
      expect(w.root.activeElement).toBe(input);
      w.handle.destroy();
    }
  });

  it("a rating with the icons shows its thanks beside them for 3 seconds", async () => {
    const w = mount(undefined);
    await ask(w);
    const up = w.$$(".ga-actions .ga-icon-btn[aria-pressed]")[0]!;
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      up.click();
      await vi.waitFor(() => expect(w.$(".ga-actions .ga-thanks")?.textContent).toBe(IT.thanks));
      expect(w.$(".ga-thanks")!.getAttribute("aria-hidden")).toBe("true");
      vi.advanceTimersByTime(2900);
      expect(w.$(".ga-thanks")).not.toBeNull();
      vi.advanceTimersByTime(100);
      expect(w.$(".ga-thanks")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("theme before the settings arrive", () => {
  it("opened before its settings arrive, the chat keeps the site's colours the loader set: no default theme over them (no flash of the default colour)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const w = mount(undefined, { accentColor: "#305631" }, (path) => (path.endsWith("/config") ? gate.then(() => json(config({ accentColor: "#305631" }))) : undefined));
    type Named = CSSStyleSheet & { gaName?: string };
    const themeSheet = () =>
      ((w.root as ShadowRoot & { adoptedStyleSheets?: Named[] }).adoptedStyleSheets ?? []).find((s) => s.gaName === "theme") ?? w.root.querySelector("style[data-ga-theme]");
    w.handle.open();
    await new Promise((r) => setTimeout(r, 50));
    expect(themeSheet()).toBeFalsy();
    release();
    await until(() => themeSheet());
    const css = [...((themeSheet() as Named).cssRules ?? [])].map((r) => r.cssText).join("") || (themeSheet() as HTMLStyleElement).textContent || "";
    expect(css.toLowerCase()).toContain("#305631");
    expect(css.toLowerCase()).not.toContain((await import("../src/shared.js")).DEFAULT_ACCENT);
  });
});

describe("variants", () => {
  it("text feedback (feedbackStyle), updated in place; institutional: name and time under messages", async () => {
    const w = mount("institutional", { feedbackStyle: "text" });
    await ask(w);
    expect(w.host.getAttribute("data-ga-feedback")).toBe("text");
    // Feedback as text, updated in place.
    const rate = w.$(".ga-rate")!;
    expect(rate.textContent).toContain("La risposta è stata utile?");
    const yes = w.$$(".ga-rate-btn").find((b) => b.textContent === "Sì")!;
    yes.focus();
    yes.click();
    expect(yes.getAttribute("aria-pressed")).toBe("true");
    expect(rate.textContent).toContain("Grazie per la valutazione.");
    await until(() => w.events.some(([e]) => e === "feedback"));
    expect(w.events.find(([e]) => e === "feedback")![1]).toEqual({ conversationId: "conv_1", messageId: "msg_a", rating: "up" });
    expect(w.root.activeElement).toBe(yes);
    // Meta line under each message: "Tu · 11:39" today, with the date on other days.
    const [user, bot] = w.$$(".ga-meta");
    expect(user!.previousElementSibling!.className).toBe("ga-bubble");
    expect(user!.querySelector("b")!.textContent).toBe("Tu");
    expect(user!.querySelector("time")!.textContent).toBe(clock(user!.querySelector("time")!.getAttribute("datetime")!, { hour: "2-digit", minute: "2-digit" }));
    expect(bot!.querySelector("b")!.textContent).toBe("Assistente del Comune");
    // Rating as text: the answer's line at the start of the copy button's part, under the question.
    expect(bot!.parentElement!.className).toBe("ga-copy-row");
    expect(bot!.nextElementSibling!.className).toBe("ga-icon-btn ga-copy");
    expect(bot!.querySelector("time")!.getAttribute("datetime")).toBe(OLD);
    expect(bot!.querySelector("time")!.textContent).toBe(clock(OLD, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
  });

  it("institutional start screen: section headings and link rows (the questions as quick replies, named as a group; with hero, a heading)", async () => {
    const w = mount("institutional");
    w.handle.open();
    await until(() => w.$(".ga-links"));
    expect(w.$$(".ga-section-title").map((e) => e.textContent)).toEqual(["Servizi online"]);
    expect(w.$(".ga-suggestions")!.getAttribute("role")).toBe("group");
    expect(w.$(".ga-suggestions")!.getAttribute("aria-label")).toBe("Domande frequenti");
    const hero = mount("institutional", { welcomeStyle: "hero" });
    hero.handle.open();
    await until(() => hero.$(".ga-links"));
    expect(hero.$$(".ga-section-title").map((e) => e.textContent)).toEqual(["Domande frequenti", "Servizi online"]);
    expect(hero.$$(".ga-section-title").every((e) => e.tagName === "H3")).toBe(true);
  });

  it("default: icons, only the answer's line under it, speaker names read out first", async () => {
    const w = mount(undefined);
    await ask(w);
    expect(w.$$(".ga-section-title")).toHaveLength(0);
    expect(w.$(".ga-rate")).toBeNull();
    expect(w.$$(".ga-actions .ga-icon-btn[aria-pressed]")).toHaveLength(2);
    // Under each message: the visitor's time only, under the bubble; the assistant's name, tag and time after its icons.
    expect(w.$$(".ga-meta").map((e) => e.previousElementSibling!.className)).toEqual(["ga-bubble", "ga-icon-btn"]);
    expect(w.$(".ga-msg-user .ga-meta b")).toBeNull();
    expect(w.$(".ga-msg-user .ga-meta time")).not.toBeNull();
    expect(w.$$(".ga-msg > .ga-sr").map((e) => e.textContent)).toEqual(["Tu:", "Assistente del Comune:"]);
  });

  it("saved theme settings win over a preset that says otherwise", async () => {
    const w = mount("institutional", { feedbackStyle: "icons", messageMeta: "none", sections: false });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$$(".ga-section-title")).toHaveLength(0);
    await ask(w);
    expect(w.$(".ga-rate")).toBeNull();
    expect(w.$$(".ga-actions .ga-icon-btn[aria-pressed]")).toHaveLength(2);
    expect(w.$$(".ga-meta").map((e) => e.previousElementSibling!.className)).toEqual(["ga-bubble", "ga-icon-btn"]); // under each message
    expect(w.$(".ga-msg-user .ga-meta b")).toBeNull(); // the visitor's time only
  });

  it("theme settings override the preset", async () => {
    const w = mount(undefined, { feedbackStyle: "text", messageMeta: "name-time", sections: true, suggestionsTitle: "Le domande più richieste", subtitle: "Comune di Esempio" });
    await ask(w);
    expect(w.$(".ga-rate")).not.toBeNull();
    expect(w.$$(".ga-meta")).toHaveLength(2);
    expect(w.$(".ga-subtitle")!.textContent).toBe("Comune di Esempio");
    w.$$<HTMLButtonElement>("[role=menuitem]").find((b) => b.textContent === "Nuova conversazione" || b.textContent?.includes("Nuova"))!.click();
    await until(() => w.$(".ga-suggestions"));
    expect(w.$(".ga-suggestions")!.getAttribute("aria-label")).toBe("Le domande più richieste");
    expect(w.events.some(([e]) => e === "reset")).toBe(true);
  });
});

describe("answers", () => {
  it("map headings under the panel title and send the page without its query string", async () => {
    const w = mount(undefined);
    await ask(w);
    expect(w.$(".ga-header h2")!.textContent).toBe("Assistente del Comune");
    expect(w.$(".ga-msg-assistant .ga-content h3")!.textContent).toBe("Orari");
    const run = w.sent.find((r) => r.path.endsWith("/runs"))!;
    expect((run.body as { context: { url: string } }).context.url).toBe("https://www.comune.example.com/servizi/anagrafe");
  });

  it("personal data the server masked shows in the widget's language", async () => {
    const masked = "Il mio codice fiscale è [tax id], la mia email [email]";
    const w = mount(undefined, {}, (path) =>
      path === "/v1/conversations/conv_1/runs"
        ? json({
            run: { id: "run_1", conversationId: "conv_1", status: "running", createdAt: OLD },
            userMessage: { id: "msg_u", conversationId: "conv_1", role: "user", content: masked, citations: [], status: "complete", feedback: null, createdAt: OLD },
          })
        : undefined,
    );
    await ask(w);
    expect(w.$(".ga-msg-user .ga-bubble")!.textContent).toBe("Il mio codice fiscale è [dato oscurato], la mia email [dato oscurato]");
  });
});

describe("links", () => {
  it("same site in this tab with a chevron, other sites in a new tab, announced", async () => {
    const w = mount(undefined);
    w.handle.open();
    await until(() => w.$(".ga-links"));
    const [own, other] = w.$$(".ga-link-card") as HTMLAnchorElement[];
    expect(own!.getAttribute("href")).toBe("https://www.comune.example.com/segnalazione_disservizio");
    expect(own!.hasAttribute("target")).toBe(false);
    expect(own!.querySelector("svg.ga-dir")).not.toBeNull();
    expect(other!.target).toBe("_blank");
    expect(other!.rel).toBe("noopener noreferrer");
    expect(other!.querySelector(".ga-sr")!.textContent).toBe(" (si apre in una nuova scheda)");
    // A leading icon: the configured one, else the generic link icon.
    expect(own!.firstElementChild!.tagName.toLowerCase()).toBe("svg");
    expect(other!.firstElementChild!.tagName.toLowerCase()).toBe("svg");
  });
});

/** The config with the help center tabs (Home, Messages, Help). */
const helpConfig = () => json({ ...config(), features: { feedback: true, sources: true, history: true, helpCenter: true } });
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

describe("focus", () => {
  it("a desktop open focuses the input", async () => {
    const w = mount(undefined);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    await tick();
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
  });

  it("with the help center, a desktop open focuses Home's search box, not the hidden input", async () => {
    const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? helpConfig() : undefined));
    w.handle.open();
    await until(() => w.$(".ga-ask"));
    await tick();
    expect(w.root.activeElement).toBe(w.$(".ga-search-input"));
  });

  it("identify() empties the chat and leaves focus where it is", async () => {
    const w = mount(undefined);
    await ask(w);
    const close = w.$<HTMLButtonElement>("[data-role=close]")!;
    close.focus();
    w.handle.identify(() => "user-token");
    expect(w.$(".ga-msg")).toBeNull();
    expect(w.root.activeElement).toBe(close);
  });

  /** A question whose answer streams until the test ends it: `push` writes the next event. */
  function streaming(route?: Route, opts: Json = {}) {
    const s: { push?: (type: string, data: Json) => void; end?: () => void } = {};
    const w = mount(undefined, {}, (path, method, body, init) => {
      if (path !== "/v1/runs/run_1/events") return route?.(path, method, body, init);
      let seq = 0;
      const enc = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          s.push = (type, data) => c.enqueue(enc.encode(`id: ${++seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, runId: "run_1", ts: OLD, type, data })}\n\n`));
          s.end = () => c.close();
        },
      });
      return { ok: true, status: 200, headers: new Headers(), body: stream } as unknown as Response;
    }, opts);
    return { w, s };
  }

  it("Stop keeps the focus: the button, now Send with nothing to send, stays focusable until the focus moves on (W04)", async () => {
    // The server stops the run: the stream ends with run.cancelled.
    const { w, s } = streaming((path) => (path === "/v1/runs/run_1/cancel" ? (setTimeout(() => (s.push!("run.cancelled", {}), s.end!())), json({})) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    s.push!("message.delta", { messageId: "msg_a", text: "L'anagrafe " });
    const send = w.$<HTMLButtonElement>(".ga-send")!;
    await until(() => send.getAttribute("aria-label") === IT.stop);
    send.focus();
    send.click(); // Enter or Space on the button
    await until(() => w.sent.some((r) => r.path === "/v1/runs/run_1/cancel"));
    await until(() => send.getAttribute("aria-label") === IT.send);
    // A disabled button would drop the focus to the page (browsers do; happy-dom keeps it, so this checks the state).
    expect([w.root.activeElement === send, send.disabled, send.getAttribute("aria-disabled")]).toEqual([true, false, "true"]);
    const runs = w.sent.filter((r) => r.path === "/v1/conversations/conv_1/runs").length;
    send.click(); // nothing to send
    await tick();
    expect(w.sent.filter((r) => r.path === "/v1/conversations/conv_1/runs")).toHaveLength(runs);
    // Typing makes it Send again; leaving it with nothing typed disables it as before.
    w.$<HTMLTextAreaElement>(".ga-input")!.focus();
    expect([send.disabled, send.hasAttribute("aria-disabled")]).toEqual([true, false]);
  });

  it("Home shows an answer stopped half-way without the signs it was stopped in (1.0.59)", async () => {
    const { w, s } = streaming((path) => (path === "/v1/runs/run_1/cancel" ? (setTimeout(() => (s.push!("run.cancelled", {}), s.end!())), json({})) : path.endsWith("/config") ? helpConfig() : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    s.push!("message.delta", { messageId: "msg_a", text: "Costa **22 €*** con la [ricevuta](https://www.example.com/a), poi **la carta" });
    const send = w.$<HTMLButtonElement>(".ga-send")!;
    await until(() => send.getAttribute("aria-label") === IT.stop && w.$(".ga-msg-assistant strong"));
    send.click();
    await until(() => send.getAttribute("aria-label") === IT.send);
    w.$<HTMLButtonElement>("[data-role=back]")!.click();
    await until(() => w.$(".ga-ask-text span"));
    expect(w.$(".ga-ask-text span")!.textContent).toBe("Costa 22 €* con la ricevuta, poi la carta");
  });

  it("an answer with the focus in its words is not drawn again while it streams: drawn once the focus leaves or once written (1.0.55)", async () => {
    const { w, s } = streaming();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    const table = "| Ufficio | [Prenota](https://www.example.com/prenota) |\n| --- | --- |\n| Anagrafe | 9:00 |\n";
    s.push!("message.delta", { messageId: "msg_a", text: table });
    const words = () => w.$(".ga-msg-assistant .ga-content")?.textContent ?? "";
    await until(() => w.$(".ga-msg-assistant .ga-table a"));
    const link = w.$<HTMLAnchorElement>(".ga-msg-assistant .ga-table a")!;
    link.focus();
    // More of the answer: the link keeps the focus, the same control (no new one to announce on every piece).
    s.push!("message.delta", { messageId: "msg_a", text: "| Tributi | 10:00 |\n\nIl resto della risposta." });
    await tick();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect([w.$(".ga-msg-assistant .ga-table a") === link, w.root.activeElement === link, words().includes("Il resto")]).toEqual([true, true, false]);
    // The focus to another control of the same words: still held.
    const box = w.$<HTMLElement>(".ga-msg-assistant .ga-table")!;
    box.focus();
    await tick();
    expect(words().includes("Il resto")).toBe(false);
    // Out of the words (the message box): the answer drawn with what came, the focus where the visitor put it.
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.focus();
    await until(() => words().includes("Il resto"));
    expect(w.root.activeElement).toBe(input);
    // The table's box again, scrolled sideways, then the answer written: the same box, never without the focus (1.0.58),
    // its sideways scroll kept.
    const box2 = w.$<HTMLElement>(".ga-msg-assistant .ga-table")!;
    box2.focus();
    box2.scrollLeft = 40;
    const content = `${table}| Tributi | 10:00 |\n\nIl resto della risposta. Fine.`;
    const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content, citations: [], status: "complete", feedback: null, createdAt: OLD };
    s.push!("message.completed", { message });
    s.push!("run.completed", { usage: null });
    s.end!();
    await until(() => words().includes("Fine."));
    const box3 = w.$<HTMLElement>(".ga-msg-assistant .ga-table")!;
    expect(box3).toBe(box2);
    expect([w.root.activeElement === box3, box3.scrollLeft]).toEqual([true, box2.scrollLeft]);
  });

  it("the focus on a source number goes back to the same source once the answer is written, whatever moved (1.0.55)", async () => {
    const { w, s } = streaming();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    s.push!("message.delta", { messageId: "msg_a", text: "A [1]. B [2]." });
    await until(() => w.$$(".ga-msg-assistant .ga-cite").length === 2);
    const two = w.$$(".ga-msg-assistant .ga-cite")[1]!;
    expect(two.textContent).toBe("2");
    two.focus();
    // One marker per source in a paragraph: «C [1].» takes the first [1] away, so [2] comes first.
    s.push!("message.delta", { messageId: "msg_a", text: " C [1]." });
    const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "A [1]. B [2]. C [1].", citations: [], status: "complete", feedback: null, createdAt: OLD };
    s.push!("message.completed", { message });
    s.push!("run.completed", { usage: null });
    s.end!();
    await until(() => (w.$(".ga-msg-assistant .ga-content")?.textContent ?? "").includes("C"));
    const cites = w.$$(".ga-msg-assistant .ga-cite");
    expect(cites.map((c) => c.getAttribute("data-source"))).toEqual(["2", "1"]);
    expect(w.root.activeElement).toBe(cites[0]);
  });

  it("a switch to another window and back keeps Stop's fix: the button stays focusable (W04)", async () => {
    const { w, s } = streaming((path) => (path === "/v1/runs/run_1/cancel" ? (setTimeout(() => (s.push!("run.cancelled", {}), s.end!())), json({})) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    const send = w.$<HTMLButtonElement>(".ga-send")!;
    await until(() => send.getAttribute("aria-label") === IT.stop);
    send.focus();
    send.click();
    await until(() => send.getAttribute("aria-label") === IT.send);
    // What a browser does when its window loses the focus: a blur on the focused element, which stays the active one.
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    send.dispatchEvent(new FocusEvent("blur"));
    hasFocus.mockRestore();
    expect([w.root.activeElement === send, send.disabled, send.getAttribute("aria-disabled")]).toEqual([true, false, "true"]);
    // Back in the window, the focus moves on in the page: disabled as before.
    w.$<HTMLTextAreaElement>(".ga-input")!.focus();
    expect([send.disabled, send.hasAttribute("aria-disabled")]).toEqual([true, false]);
  });

  it("a focus move in the page while another window is active still turns the button off (W04)", async () => {
    const { w, s } = streaming((path) => (path === "/v1/runs/run_1/cancel" ? (setTimeout(() => (s.push!("run.cancelled", {}), s.end!())), json({})) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    const send = w.$<HTMLButtonElement>(".ga-send")!;
    await until(() => send.getAttribute("aria-label") === IT.stop);
    send.focus();
    send.click();
    await until(() => send.getAttribute("aria-label") === IT.send);
    // The page moves the focus while the window is in the background: the button no longer has it.
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    w.$<HTMLTextAreaElement>(".ga-input")!.focus();
    hasFocus.mockRestore();
    expect([send.disabled, send.hasAttribute("aria-disabled")]).toEqual([true, false]);
  });

  it("a press on the unavailable Send does nothing, not even stop a dictation (W04)", async () => {
    const stopped = vi.fn();
    class Recognition {
      lang = "";
      interimResults = false;
      continuous = false;
      onresult = null;
      onend = null;
      onerror = null;
      start() {}
      stop() {
        stopped();
      }
      abort() {}
    }
    const win = window as unknown as { SpeechRecognition?: unknown };
    win.SpeechRecognition = Recognition;
    try {
      const { w, s } = streaming((path) =>
        path.endsWith("/config")
          ? json({ ...config(), features: { feedback: true, sources: true, history: true, voice: true } })
          : path === "/v1/runs/run_1/cancel"
            ? (setTimeout(() => (s.push!("run.cancelled", {}), s.end!())), json({}))
            : undefined,
      );
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => s.push);
      s.push!("message.started", { messageId: "msg_a" });
      const send = w.$<HTMLButtonElement>(".ga-send")!;
      await until(() => send.getAttribute("aria-label") === IT.stop);
      send.focus();
      send.click();
      await until(() => send.getAttribute("aria-label") === IT.send);
      // Dictation started with a click that leaves the focus where it is (Safari does not focus a clicked button).
      const mic = w.$<HTMLButtonElement>(".ga-mic")!;
      expect(mic.hidden).toBe(false);
      mic.click();
      expect(mic.getAttribute("aria-pressed")).toBe("true");
      expect(send.getAttribute("aria-disabled")).toBe("true");
      send.click();
      expect(stopped).not.toHaveBeenCalled();
      expect(mic.getAttribute("aria-pressed")).toBe("true");
    } finally {
      delete win.SpeechRecognition;
    }
  });

  it("an answer that ends while the focus is on Stop leaves the focus there (W04)", async () => {
    const { w, s } = streaming();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    const send = w.$<HTMLButtonElement>(".ga-send")!;
    await until(() => send.getAttribute("aria-label") === IT.stop);
    send.focus();
    const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "Dalle 9.", citations: [], status: "complete", feedback: null, createdAt: OLD };
    s.push!("message.completed", { message });
    s.push!("run.completed", { usage: null });
    s.end!();
    await until(() => send.getAttribute("aria-label") === IT.send);
    expect([w.root.activeElement === send, send.disabled, send.getAttribute("aria-disabled")]).toEqual([true, false, "true"]);
  });

  /** A step that asks the visitor's approval, on screen. */
  async function approval() {
    const { w, s } = streaming((path) => (path === "/v1/runs/run_1/tool-results" ? json(undefined, 204) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    s.push!("tool.input_required", { callId: "c1", name: "send_mail", title: "Invia la richiesta", kind: "confirmation", input: { to: "a@example.org" }, timeoutMs: 60000 });
    await until(() => w.$(".ga-confirm"));
    const [allow, deny] = w.$$(".ga-confirm .ga-btn") as HTMLButtonElement[];
    return { w, allow: allow!, deny: deny! };
  }
  it("shows what the server says before the visitor decides, plain text, and reads it out with the card; nothing without it (1.0.57)", async () => {
    const note = "A request like this was already sent, and it may have been done. <b>Check</b>.";
    for (const sent of [note, undefined]) {
      const { w, s } = streaming();
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => s.push);
      s.push!("message.started", { messageId: "msg_a" });
      s.push!("tool.input_required", { callId: "c1", name: "refund", title: "Rimborso", kind: "confirmation", input: { order: "A-1" }, ...(sent ? { note: sent } : {}), timeoutMs: 60000 });
      await until(() => w.$(".ga-confirm"));
      expect([...w.$$(".ga-confirm > p")].map((p) => p.textContent)).toEqual([STRINGS.it.approvalNeeded, ...(sent ? [sent] : [])]);
      expect(w.$(".ga-confirm > p + b")!.nextElementSibling!.textContent).toBe(sent ?? "orderA-1");
      expect(!!w.$(".ga-confirm > b + p")).toBe(!!sent);
      const said = `${STRINGS.it.approvalNeeded} Rimborso${sent ? ` ${sent}` : ""}`;
      await until(() => [...w.$$("[aria-live]")].some((x) => x.textContent === said));
      w.handle.destroy();
    }
    // Read as the values are: the card's text colour and their size, not the small grey of its label.
    expect(STYLES).toContain(".ga-confirm b+p{margin-bottom:8px;font-size:var(--ga-fs-sm);color:inherit}");
  });
  const decided = (w: ReturnType<typeof mount>) => w.sent.filter((r) => r.path === "/v1/runs/run_1/tool-results").map((r) => r.body);

  /** The confirmation card's rows for these arguments, for a visitor in the widget's language or `locale`. */
  const cardRows = async (input: Json, labels: Record<string, string> | undefined, opts: Json = {}) => {
    const { w, s } = streaming(undefined, opts);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => s.push);
    s.push!("message.started", { messageId: "msg_a" });
    s.push!("tool.input_required", { callId: "c1", name: "book_slot", title: "Prenota l'appuntamento", kind: "confirmation", input, ...(labels ? { labels } : {}), timeoutMs: 60000 });
    await until(() => w.$(".ga-confirm"));
    const rows = [...w.$$(".ga-confirm dt")].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]);
    w.handle.destroy();
    return rows;
  };

  it("names each argument as the tool's schema titles it, with yes and no in the visitor's language (1.0.55)", async () => {
    const rows = await cardRows(
      { officeID: "A-3", urgent: true, reminder: false, days: ["lun", "mar"], note: "", phone: null, extra: { a: 1 }, constructor: "x", people: ["Rossi, Mario", "Bianchi, Anna"], slots: [1, null, 2] },
      { officeID: "Ufficio (ID)", urgent: "Urgente" },
    );
    // Titles as written (case kept); names without a title as they are; an empty value as a dash, so a field to be
    // emptied shows; a list's items apart by a middle dot, which a comma inside one does not blur, its empty items kept.
    expect(rows).toEqual([
      ["Ufficio (ID)", "A-3"],
      ["Urgente", "S\u00ec"],
      ["reminder", "No"],
      ["days", "lun \u00b7 mar"],
      ["note", "\u2014"],
      ["phone", "\u2014"],
      ["extra", '{"a":1}'],
      ["constructor", "x"],
      ["people", "Rossi, Mario \u00b7 Bianchi, Anna"],
      ["slots", "1 \u00b7 \u2014 \u00b7 2"],
    ]);
  });

  it("shows every argument, and the whole of a long one: what is allowed is what is sent (1.0.59)", async () => {
    const text = `${"The street lamp in front of the school has been off for a week. ".repeat(15)}\nThank you.`;
    const input = { text, ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`field${i}`, `value ${i}`])) };
    expect(await cardRows(input, undefined)).toEqual(Object.entries(input));
  });

  it("shows an empty list as a dash too, as an empty text: a list to be emptied shows", async () => {
    expect(await cardRows({ id: 12, tags: [] }, undefined)).toEqual([
      ["id", "12"],
      ["tags", "\u2014"],
    ]);
  });

  it("says yes and no as values, not as the answers to the feedback question (Chinese: shi and fou, not you and meiyou)", async () => {
    expect(await cardRows({ urgent: true, reminder: false }, undefined, { locale: "zh" })).toEqual([
      ["urgent", "\u662f"],
      ["reminder", "\u5426"],
    ]);
    expect(STRINGS.zh.yes).toBe("\u6709");
  });

  for (const [name, which, approved] of [["Allow", "allow", true], ["Don't allow", "deny", false]] as const) {
    it(`${name} from the keyboard: the card goes away and the focus moves on to the input box, the page not scrolled`, async () => {
      const a = await approval();
      const button = a[which];
      // An inline chat taller than the window would scroll the page to the box, away from the answer.
      const focus = vi.spyOn(a.w.$<HTMLTextAreaElement>(".ga-input")!, "focus");
      button.focus();
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      button.click();
      await until(() => !a.w.$(".ga-confirm"));
      expect(decided(a.w)).toEqual([{ callId: "c1", approved }]);
      expect(a.w.root.activeElement).toBe(a.w.$(".ga-input"));
      expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    });
  }

  it("Allow after a tap: the focus moves to the answer, not to the input box (no phone keyboard over it), the page not scrolled", async () => {
    const { w, allow } = await approval();
    const answer = allow.closest<HTMLElement>(".ga-msg-assistant")!;
    const focus = vi.spyOn(answer, "focus");
    allow.focus();
    allow.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    allow.click();
    await until(() => !w.$(".ga-confirm"));
    expect(decided(w)).toEqual([{ callId: "c1", approved: true }]);
    expect(w.root.activeElement).toBe(answer);
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    // Focusable only while it holds the focus.
    w.$<HTMLTextAreaElement>(".ga-input")!.focus();
    expect(answer.hasAttribute("tabindex")).toBe(false);
  });

  it("the button holds the close cross while the chat is open, its icon while closed (the loader ships no cross)", async () => {
    const { CLOSE_ICON } = await import("../src/shared.js");
    // The icon as the DOM writes it back.
    const cross = Object.assign(document.createElement("template"), { innerHTML: CLOSE_ICON }).innerHTML;
    const w = mount(undefined, {}, undefined, { withLauncher: true });
    const launcher = w.$<HTMLButtonElement>(".ga-launcher")!;
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect([launcher.innerHTML, launcher.getAttribute("aria-expanded")]).toEqual([cross, "true"]);
    w.handle.close();
    expect(launcher.getAttribute("aria-expanded")).toBe("false");
    expect(launcher.innerHTML).not.toBe(cross);
    expect(launcher.querySelector(".ga-look-icon svg")).not.toBeNull();
  });

  it("Ask a question on Home moves the focus to the input box without scrolling the page", async () => {
    const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? helpConfig() : undefined));
    w.handle.open();
    await until(() => w.$(".ga-ask"));
    const focus = vi.spyOn(w.$<HTMLTextAreaElement>(".ga-input")!, "focus");
    w.$<HTMLButtonElement>(".ga-ask")!.click();
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it("a new conversation from the menu moves the focus to the input box without scrolling the page", async () => {
    const w = mount(undefined);
    await ask(w);
    const focus = vi.spyOn(w.$<HTMLTextAreaElement>(".ga-input")!, "focus");
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    w.$$("[role=menuitem]")[0]!.click();
    await until(() => w.$(".ga-welcome"));
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    expect(focus.mock.calls.length).toBeGreaterThan(0);
    expect(focus.mock.calls.every(([o]) => (o as FocusOptions | undefined)?.preventScroll === true)).toBe(true);
  });
});

describe("views", () => {
  it("a message the person did not get comes back in the box, with the send button on", async () => {
    const w = mount(undefined, {}, (path, method) => {
      // A person took over: the question goes to them, and that fails.
      if (path === "/v1/conversations/conv_1/runs") return json({ error: { code: "conflict", message: "human mode", details: { mode: "human" } } }, 409);
      if (path === "/v1/conversations/conv_1" && method === "GET") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, mode: "human", agentName: "Maria Rossi" });
      if (path === "/v1/conversations/conv_1/messages" && method === "POST") return json({ error: { code: "internal_error", message: "x" } }, 500);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-banner"));
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.value).toBe("Orari dell'anagrafe");
    expect(w.$<HTMLButtonElement>(".ga-send")!.disabled).toBe(false);
    // No Retry beside a banner: its text says what to do next (1.0.55).
    expect(w.$(".ga-banner-text")!.textContent).toBe(IT.errorTryAgain);
  });

  it("a double click or tap on Send asks once and does not stop the answer; pressing on stops it (1.0.58)", async () => {
    const w = mount(undefined, {}, (path) => (path === "/v1/runs/run_1/events" ? new Promise<Response>(() => {}) : undefined));
    const asked = () => w.sent.filter((r) => r.path.endsWith("/runs")).map((r) => (r.body as { content: string }).content);
    const stopped = () => w.sent.filter((r) => r.path.endsWith("/cancel")).length;
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    const type = (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event("input"));
    };
    /** A press on the round button, `ms` on the browser's clock. */
    const press = async (ms: number) => {
      const click = new MouseEvent("click", { bubbles: true });
      Object.defineProperty(click, "timeStamp", { value: ms });
      w.$(".ga-send")!.dispatchEvent(click);
      await tick();
    };
    type("Prima");
    await press(10_000);
    await until(() => asked().length === 1);
    for (const ms of [10_080, 10_350]) await press(ms); // the same gesture
    expect([asked(), stopped(), w.$(".ga-send")!.getAttribute("aria-label")]).toEqual([["Prima"], 0, IT.stop]);
    await press(10_600); // pressed again and again: it stops
    await until(() => stopped() === 1);
    expect(w.$(".ga-msg-assistant")!.textContent).toContain(IT.stopped);
    // The other way round: a double tap on Stop does not send what was typed meanwhile.
    await press(20_000);
    type("Seconda");
    await press(30_000);
    await until(() => asked().length === 2);
    type("Terza");
    await press(40_000);
    await press(40_200);
    expect([asked(), input.value]).toEqual([["Prima", "Seconda"], "Terza"]);
    await press(41_000);
    await until(() => asked().length === 3);
  });

  it("an Enter key held down on the round button presses it once (1.0.58)", async () => {
    const w = mount();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const key = (o: KeyboardEventInit) => w.$(".ga-send")!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...o }));
    // The browser makes a press of a key that is not prevented.
    expect([key({ key: "Enter" }), key({ key: "Enter", repeat: true }), key({ key: "Tab", repeat: true })]).toEqual([true, false, true]);
  });

  it("signing out stops the answer being waited for, as who asked it (1.0.58)", async () => {
    const stops: (string | null)[] = [];
    const w = mount(undefined, {}, (path, method, body, init) => {
      if (path === "/v1/sessions" && (body as Json).userToken) return json({ token: "tok_user", expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: "u1", kind: "user", name: "Anna" } });
      if (path === "/v1/runs/run_1/events") return new Promise<Response>(() => {});
      if (path.endsWith("/cancel")) return stops.push(new Headers(init?.headers).get("authorization")), json({});
      return undefined;
    });
    w.handle.identify(async () => "jwt");
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.sent.some((r) => r.path === "/v1/runs/run_1/events"));
    w.handle.identify(null);
    await until(() => stops.length);
    expect(stops).toEqual(["Bearer tok_user"]);
  });

  it("asked with Enter, the first press on Stop stops it, however soon (1.0.58)", async () => {
    const w = mount(undefined, {}, (path) => (path === "/v1/runs/run_1/events" ? new Promise<Response>(() => {}) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Prima";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$(".ga-msg-assistant")?.textContent?.includes(IT.stopped));
  });

  describe("words that come back while the visitor writes on (1.0.58)", () => {
    /** The chat while a person has it: each message sent waits until the test refuses it. */
    async function withPerson(features: Json = {}) {
      vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
      const refuse: (() => void)[] = [];
      const w = mount(undefined, {}, (path, method) => {
        if (path.endsWith("/config")) return json({ ...config(), features: { ...(config().features as Json), ...features } });
        if (path === "/v1/conversations/conv_1/events") return new Promise<Response>(() => {});
        if (path === "/v1/conversations/conv_1/messages" && method === "POST") return new Promise<Response>((r) => refuse.push(() => r(json({ error: { code: "busy", message: "x" } }, 503))));
        if (path === "/v1/conversations/conv_1/messages") return json({ items: [{ id: "m1", conversationId: "conv_1", role: "user", content: "Buongiorno", citations: [], status: "complete", feedback: null, createdAt: OLD }], nextCursor: null });
        if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, mode: "human", agentName: "Maria" });
        if (path === "/v1/conversations/conv_1/attachments") return json({ id: `att_${Math.random()}`, mediaType: "text/plain", name: "a.txt", size: 1 }, 201);
        return undefined;
      });
      w.handle.open();
      await until(() => w.$(".ga-msg-user"));
      const input = w.$<HTMLTextAreaElement>(".ga-input")!;
      const type = (text: string) => {
        input.value = text;
        input.dispatchEvent(new Event("input"));
      };
      const send = async (text: string) => {
        const n = refuse.length;
        type(text);
        w.$<HTMLButtonElement>(".ga-send")!.click();
        await until(() => refuse.length > n);
      };
      return { w, input, refuse, type, send };
    }

    it("a message the person did not get goes before what is in the box; the caret stays in its word", async () => {
      const { w, input, refuse, type, send } = await withPerson();
      await send("Primo");
      type("Secondo");
      input.focus();
      input.setSelectionRange(3, 3);
      refuse[0]!();
      await until(() => w.$(".ga-banner"));
      expect(input.value).toBe("Primo\nSecondo");
      expect([input.selectionStart, input.selectionEnd]).toEqual([9, 9]);
      expect(w.$$(".ga-msg-user")).toHaveLength(1);
    });

    for (const order of [[0, 1], [1, 0]])
      it(`two messages refused, the ${order[0] ? "second" : "first"} one first: both back in the order they were sent, what is typed since after them`, async () => {
        const { input, refuse, type, send } = await withPerson();
        await send("Primo");
        await send("Secondo");
        refuse[order[0]!]!();
        await until(() => input.value);
        type(`${input.value}\nTerzo`);
        refuse[order[1]!]!();
        await until(() => input.value.includes("Primo") && input.value.includes("Secondo"));
        expect(input.value).toBe("Primo\nSecondo\nTerzo");
      });

    it("sent again after it came back, it is not taken for words still in the box", async () => {
      const { input, refuse, send } = await withPerson();
      await send("Primo");
      refuse[0]!();
      await until(() => input.value === "Primo");
      await send("Primo");
      expect(input.value).toBe("");
      refuse[1]!();
      await until(() => input.value);
      expect(input.value).toBe("Primo");
    });

    it("with files on both messages: both texts are back, and the visitor is told that not all the files fit", async () => {
      const { w, input, refuse, type } = await withPerson({ attachmentsToPerson: true });
      const pick = (...names: string[]) => {
        const files = w.$<HTMLInputElement>("input[type=file]")!;
        Object.defineProperty(files, "files", { configurable: true, value: names.map((n) => new File([n], n, { type: "text/plain" })) });
        files.dispatchEvent(new Event("change"));
      };
      const all = () => w.$(".ga-footer")!.textContent!;
      pick("uno.txt", "due.txt", "tre.txt");
      await until(() => all().includes("tre.txt"));
      type("Primo");
      await until(() => (w.$<HTMLButtonElement>(".ga-send")!.click(), refuse.length === 1));
      pick("quattro.txt", "cinque.txt");
      await until(() => all().includes("cinque.txt"));
      type("Secondo");
      refuse[0]!();
      await until(() => all().includes("uno.txt"));
      expect(input.value).toBe("Primo\nSecondo");
      for (const n of ["uno", "due", "tre", "quattro"]) expect(all()).toContain(`${n}.txt`);
      expect(all()).not.toContain("cinque.txt");
      expect(w.$(".ga-banner-text")!.textContent).toBe(IT.tooManyFiles.replace("{n}", "4"));
    });
  });

  for (const tapped of [false, true])
  it(`a ${tapped ? "suggestion tapped" : "question"} the server did not take ${tapped ? "never joins" : "goes before"} what the visitor typed since (1.0.58)`, async () => {
    let refuse: (() => void) | undefined;
    const w = mount(undefined, {}, (path, method) =>
      path === "/v1/conversations/conv_1/runs" && method === "POST"
        ? new Promise<Response>((r) => (refuse = () => r(json({ error: { code: "privacy_ack_required", message: "x", details: { version: "v1", text: "Informativa", reaskDays: null } } }, 428))))
        : undefined,
    );
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    const type = (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event("input"));
    };
    if (tapped) w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    else {
      type("Quando aprite?");
      w.$<HTMLButtonElement>(".ga-send")!.click();
    }
    await until(() => refuse);
    type("E il sabato?");
    refuse!();
    await until(() => !w.$(".ga-msg-user"));
    expect(input.value).toBe(tapped ? "E il sabato?" : "Quando aprite?\nE il sabato?");
  });

  it("an error beside Retry says what happened in one sentence; a banner with no Retry says to try again (1.0.55)", async () => {
    const w = mount(undefined, {}, (path, method) =>
      path === "/v1/conversations/conv_1/runs" && method === "POST" ? json({ error: { code: "internal_error", message: "x" } }, 500) : undefined,
    );
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-error .ga-link-btn"));
    expect([w.$(".ga-error span")!.textContent, w.$(".ga-error .ga-link-btn")!.textContent]).toEqual([IT.errorGeneric, IT.retry]);
    for (const [lang, t] of Object.entries(STRINGS)) {
      expect(t.errorTryAgain, lang).not.toBe(t.errorGeneric);
      expect(t.errorTryAgain.length, lang).toBeGreaterThan(t.errorGeneric.length);
    }
    expect(STRINGS.en.errorTryAgain).toBe("Something went wrong. Please try again.");
  });

  it("while a person answers the input says to write a message, without their name (the header has it) or a preposition", async () => {
    // "Scrivi a Anna…" was wrong Italian before a vowel (1.0.54); no language puts a name in it now.
    for (const [lang, t] of Object.entries(STRINGS)) expect(t.messagePerson, lang).not.toContain("{name}");
    expect(STRINGS.it.messagePerson).toBe("Scrivi un messaggio…");

    const w = mount(undefined, {}, (path, method) => {
      if (path === "/v1/conversations/conv_1/runs") return json({ error: { code: "conflict", message: "human mode", details: { mode: "human" } } }, 409);
      if (path === "/v1/conversations/conv_1" && method === "GET") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, mode: "human", agentName: "Ufficio Relazioni con il Pubblico" });
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    await until(() => input.placeholder === "Scrivi un messaggio…");
    expect(input.getAttribute("aria-label")).toBe("Scrivi un messaggio…");
    expect(w.$(".ga-title h2")!.textContent).toBe("Risponde Ufficio Relazioni con il Pubblico");
  });

  it("Help tab: an older load that fails late shows no error in the newer view", async () => {
    let calls = 0;
    let fail = () => {};
    const w = mount(undefined, {}, (path) => {
      if (path.endsWith("/config")) return helpConfig();
      if (path === "/v1/help/collections") {
        if (++calls === 1) return new Promise<Response>((r) => (fail = () => r(json({ error: { code: "internal_error", message: "x" } }, 500))));
        return json({ items: [{ id: "col_1", name: "Anagrafe", articleCount: 1 }] });
      }
      if (path === "/v1/help/articles") return json({ items: [{ id: "art_1", collectionId: "col_1", title: "Carta d'identità", url: null, date: null, snippet: "" }], nextCursor: null });
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-ask"));
    w.$$(".ga-tab")[2]!.click();
    await until(() => calls === 1);
    // The help center opened again from the page: a new state, a new load.
    w.handle.showHelp();
    await until(() => w.$(".ga-help-row"));
    fail();
    await tick();
    expect(w.$(".ga-banner")).toBeNull();
    expect(w.$(".ga-help-row")!.textContent).toContain("Carta d'identità");
  });

  it("the conversation list loads with the centred dots of the other views", async () => {
    const w = mount(undefined, {}, (path, method) => (path === "/v1/conversations" && method === "GET" ? new Promise<Response>(() => {}) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$$("[role=menuitem]")[1]!.click();
    await until(() => w.$(".ga-body .ga-dots"));
    expect(w.$(".ga-body > .ga-status")!.classList.contains("ga-loading")).toBe(true);
  });
});

/** A widget for signed-in users only; sessions are answered as the server answers them. */
const signedIn =
  (extra: Json = {}): Route =>
  (path, method, body) => {
    if (path.endsWith("/config")) return json({ ...config(), access: "signed-in", signInUrl: "https://www.comune.example.com/area-personale", signInMessage: null, ...extra });
    if (path === "/v1/sessions" && method === "POST") {
      if (!(body as { userToken?: string }).userToken) return json({ error: { code: "sign_in_required", message: "sign in" } }, 403);
      return json({ token: "tok", expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: "user:1", kind: "user", name: "Maria" } });
    }
    return undefined;
  };
const sessions = (w: ReturnType<typeof mount>) => w.sent.filter((r) => r.path === "/v1/sessions");

it("a widget removed stops listening to the page", () => {
  const add = vi.spyOn(globalThis, "addEventListener");
  const w = mount(undefined);
  const signal = (add.mock.calls.find(([t]) => t === "pagehide")?.[2] as AddEventListenerOptions).signal!;
  expect(signal.aborted).toBe(false);
  w.handle.destroy();
  expect(signal.aborted).toBe(true);
});

it("a widget removed leaves no listeners on the colour scheme or the screen size (started again by the React package)", () => {
  const listening = new Map<string, Set<unknown>>();
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: false,
    media: q,
    addEventListener: (_: string, fn: unknown) => (listening.get(q) ?? listening.set(q, new Set()).get(q)!).add(fn),
    removeEventListener: (_: string, fn: unknown) => listening.get(q)?.delete(fn),
    addListener() {},
    removeListener() {},
  }));
  const w = mount(undefined);
  w.handle.open();
  expect([...listening.values()].some((fns) => fns.size > 0)).toBe(true);
  w.handle.destroy();
  expect([...listening].filter(([, fns]) => fns.size > 0).map(([q]) => q)).toEqual([]);
});

describe("signed-in users only", () => {
  it("anonymous visitors see the sign-in screen, with no input and no session request", async () => {
    const w = mount(undefined, {}, signedIn());
    w.handle.open();
    await until(() => w.$(".ga-signin"));
    expect(w.$(".ga-signin-text")!.textContent).toBe("Per usare l'assistente occorre accedere al sito.");
    const button = w.$<HTMLAnchorElement>(".ga-signin-btn")!;
    expect(button.textContent).toBe("Accedi");
    expect(button.getAttribute("href")).toBe("https://www.comune.example.com/area-personale");
    expect(button.hasAttribute("target")).toBe(false);
    expect(button.getAttribute("aria-describedby")).toBe("ga-signin-text");
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(w.$("[aria-haspopup=menu]")!.hidden).toBe(true);
    expect(w.$("[data-role=back]")!.hidden).toBe(true);
    expect(w.$(".ga-header h2")!.textContent).toBe("Assistente del Comune");
    await tick();
    expect(w.root.activeElement).toBe(button);
    // A question from the page asks nothing either.
    w.handle.ask("Orari dell'anagrafe");
    await tick(100);
    expect(w.$(".ga-signin")).not.toBeNull();
    // Only the settings and the interface texts (a file next to the chat UI), nothing of the API.
    expect(w.sent.filter((r) => r.method !== "GET" || (r.path !== "/v1/widgets/wgt_1/config" && !r.path.startsWith("/widget/i18n/")))).toEqual([]);
  });

  it("without a sign-in page: only the text, in the site's own words", async () => {
    const w = mount(undefined, {}, signedIn({ signInUrl: null, signInMessage: "Il servizio è riservato a chi ha effettuato l'accesso con SPID o CIE." }));
    w.handle.open();
    await until(() => w.$(".ga-signin"));
    expect(w.$(".ga-signin-text")!.textContent).toBe("Il servizio è riservato a chi ha effettuato l'accesso con SPID o CIE.");
    expect(w.$(".ga-signin a")).toBeNull();
    expect(sessions(w)).toEqual([]);
  });

  it("identify() opens the chat; signing out brings the sign-in screen back", async () => {
    const w = mount(undefined, {}, signedIn());
    w.handle.open();
    await until(() => w.$(".ga-signin"));
    w.handle.identify(() => "user-token");
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-signin")).toBeNull();
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    expect(sessions(w)).toHaveLength(1);
    expect(sessions(w)[0]!.body).toMatchObject({ widgetId: "wgt_1", userToken: "user-token" });
    expect(sessions(w)[0]!.body).not.toHaveProperty("anonymousId");
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));

    w.handle.identify(null);
    await until(() => w.$(".ga-signin"));
    expect(w.$(".ga-msg")).toBeNull();
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(sessions(w)).toHaveLength(1);
  });

  it("a page whose user is signed out (the token function returns null) stays on the sign-in screen", async () => {
    const w = mount(undefined, {}, signedIn());
    w.handle.identify(() => null);
    w.handle.open();
    await until(() => w.$(".ga-signin"));
    expect(sessions(w)).toEqual([]);
  });

  it("a refusal from the server, after the settings changed, shows the sign-in screen and keeps the question", async () => {
    const w = mount(undefined, {}, (path) => (path === "/v1/sessions" ? json({ error: { code: "sign_in_required", message: "sign in" } }, 403) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-signin"));
    expect(w.$(".ga-msg")).toBeNull();
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.value).toBe("Orari dell'anagrafe");
    expect(sessions(w)).toHaveLength(1);
    expect(w.events.some(([e]) => e === "error")).toBe(false);
  });

  const refused = () => json({ error: { code: "sign_in_required", message: "sign in" } }, 403);

  it("an answer's stream refused after the settings changed: the sign-in screen, no error, no retry", async () => {
    const w = mount(undefined, {}, (path) => (path === "/v1/runs/run_1/events" ? refused() : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-signin"));
    await tick(100);
    expect(w.sent.filter((r) => r.path === "/v1/runs/run_1/events")).toHaveLength(1);
    expect(w.$(".ga-banner")).toBeNull();
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.value).toBe("Orari dell'anagrafe");
    expect(w.events.some(([e]) => e === "error")).toBe(false);
  });

  it("focus on the input moves to the sign-in screen that hides it, not back to the page", async () => {
    const w = mount(undefined, {}, (path) => (path === "/v1/sessions" ? refused() : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.focus();
    input.value = "Orari?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$(".ga-signin"));
    expect(w.root.activeElement).toBe(w.$(".ga-signin-text"));
  });

  it("any other view refused for the same reason shows the sign-in screen, not an error", async () => {
    const w = mount(undefined, {}, (path, method) => (path === "/v1/conversations" && method === "GET" ? refused() : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$$("[role=menuitem]")[1]!.click();
    await until(() => w.$(".ga-signin"));
    await tick(100);
    expect(w.$(".ga-signin")).not.toBeNull();
    expect(w.$(".ga-banner")).toBeNull();
  });
});

/** A Storage in memory, so a test can set what an earlier page kept. */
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

/** A conversation's event stream (a person joining, their replies). */
function conversationEvents(events: [string, Json][]): Response {
  const text = events.map(([type, data], i) => `id: ${i + 1}\ndata: ${JSON.stringify({ id: i + 1, conversationId: "conv_1", ts: OLD, type, data })}\n\n`).join("");
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      c.close();
    },
  });
  return { ok: true, status: 200, headers: new Headers(), body } as unknown as Response;
}

const IT = STRINGS.it;
/** The pointer moving onto an element (the event bubbles, as in browsers). */
const hover = (e: Element) => e.dispatchEvent(new Event("pointerover", { bubbles: true }));
const itNumber = (n: number) => new Intl.NumberFormat("it").format(n);

describe("language and direction", () => {
  afterEach(() => {
    document.documentElement.lang = "";
    document.documentElement.dir = "";
  });

  /** The widget's own labels on Home (section headings, privacy link) and the chat's description read out (AI assistant). */
  const labels = (w: ReturnType<typeof mount>) => ({
    sections: [w.$(".ga-suggestions")!.getAttribute("aria-label"), ...w.$$(".ga-section-title").map((e) => e.textContent)],
    privacy: w.$(".ga-disclaimer a")!.textContent,
    ai: w.$("#ga-ai")!.textContent,
  });
  const labelsIn = (lang: string) => {
    const t = STRINGS[lang.toLowerCase().split(/[-_]/)[0] as Locale] ?? STRINGS.en;
    return { sections: [t.faqTitle, t.servicesTitle], privacy: expect.stringContaining(t.privacy), ai: t.aiAssistant };
  };
  const PRIVACY = { privacyUrl: "https://comune.example.com/privacy" };
  const lastRun = (w: ReturnType<typeof mount>) => w.sent.filter((r) => r.path === "/v1/conversations/conv_1/runs").at(-1)!;

  it("the widget's default language comes before the page's (the console's texts are in it): labels, session, questions", async () => {
    document.documentElement.lang = "en";
    const w = mount("institutional", PRIVACY, undefined, { locale: undefined });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(labels(w)).toEqual(labelsIn("it"));
    await ask(w);
    expect(sessions(w).at(-1)!.body).toMatchObject({ locale: "it" });
    expect(lastRun(w).body).toMatchObject({ context: { locale: "it" } });
  });

  it("data-locale comes before the widget's default and the page's language", async () => {
    document.documentElement.lang = "en";
    const w = mount("institutional", PRIVACY, undefined, { locale: "de" });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(labels(w)).toEqual(labelsIn("de"));
    await ask(w);
    expect(lastRun(w).body).toMatchObject({ context: { locale: "de" } });
  });

  it("no default language on the widget: the page's language, then the browser's", async () => {
    const noDefault: Route = (path) => (path.endsWith("/config") ? json({ ...config(PRIVACY), defaultLocale: null }) : undefined);
    document.documentElement.lang = "de-DE";
    const w = mount("institutional", PRIVACY, noDefault, { locale: undefined });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(labels(w)).toEqual(labelsIn("de"));
    await ask(w);
    expect(lastRun(w).body).toMatchObject({ context: { locale: "de-DE" } });
    w.handle.destroy();
    document.documentElement.lang = "";
    const b = mount("institutional", PRIVACY, noDefault, { locale: undefined });
    b.handle.open();
    await until(() => b.$(".ga-suggestion"));
    expect(labels(b)).toEqual(labelsIn(navigator.language));
  });

  it("mirrors an Arabic interface even when the requested locale is unsupported", async () => {
    const arabic: Route = (path) => (path.endsWith("/config") ? json({ ...config(), defaultLocale: "ar" }) : undefined);
    const w = mount(undefined, {}, arabic, { locale: "nl" });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-panel")!.lang).toBe("ar");
    expect(w.$(".ga-panel")!.dir).toBe("rtl");
  });

  it("Arabic loads its own texts and mirrors only the panel", async () => {
    const w = mount(undefined, {}, undefined, { locale: "ar-EG", withLauncher: true });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-panel")!.lang).toBe("ar");
    expect(w.$("#ga-ai")!.textContent).toBe(STRINGS.ar.aiAssistant);
    expect(w.host.dir).toBe("");
    expect(w.$(".ga-launcher")!.dir).toBe("");
    expect(w.$(".ga-panel")!.dir).toBe("rtl");
    expect(sessions(w)).toEqual([]);
  });

  it("the page's own texts for a language the widget does not ship: the AI notice keeps the language of its texts", async () => {
    const w = mount(undefined, {}, undefined, { locale: "fa", strings: { newChat: "گفتگوی جدید" } });
    await ask(w);
    expect(w.$(".ga-panel")!.lang).toBe("fa");
    expect(w.$(".ga-panel")!.dir).toBe("rtl");
    // Read with the voice of the language they are written in, not as Persian.
    expect(w.$("#ga-ai")!.textContent).toBe(IT.aiAssistant);
    expect(w.$("#ga-ai")!.lang).toBe("it");
    const tag = w.$(".ga-msg-assistant .ga-meta .ga-ai")!;
    expect(tag.textContent).toBe(IT.aiTag + IT.aiAssistant);
    expect(tag.lang).toBe("it");
    // A shipped language: the same as the panel.
    const b = mount(undefined, {}, undefined, { locale: "de" });
    await ask(b);
    expect([b.$(".ga-panel")!.lang, b.$("#ga-ai")!.lang, b.$(".ga-msg-assistant .ga-ai")!.lang]).toEqual(["de", "de", "de"]);
  });

  it("with no language named anywhere, the page's own direction", async () => {
    document.documentElement.dir = "rtl";
    const w = mount(undefined, {}, undefined, { locale: undefined });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-panel")!.dir).toBe("rtl");
  });
});

describe("texts in more than one language (1.0.43)", () => {
  afterEach(() => {
    document.documentElement.lang = "";
  });
  /** Main texts in Italian, an English version of the assistant's and the widget's texts. */
  const VERSIONS = {
    mainLocale: "it",
    texts: {
      en: {
        name: "Town assistant",
        greeting: "Good morning",
        suggestions: ["Registry office hours"],
        links: [{ label: "Report a problem", url: "/report", description: null }],
      },
    },
    languages: { it: { name: "Italiano" }, en: { name: "English" } },
  };
  const versions =
    (extra: Json = {}): Route =>
    (path) =>
      path.endsWith("/config") ? json({ ...config(), ...VERSIONS, ...extra }) : undefined;
  const radios = (w: ReturnType<typeof mount>) => w.$$("[role=menuitemradio]");
  const menu = (w: ReturnType<typeof mount>) => w.$<HTMLButtonElement>("[aria-haspopup=menu]")!;
  const greeting = (w: ReturnType<typeof mount>) => w.$(".ga-welcome h2")?.textContent;
  const placeholder = (w: ReturnType<typeof mount>) => w.$<HTMLTextAreaElement>(".ga-input")!.placeholder;
  const lastRun = (w: ReturnType<typeof mount>) => w.sent.filter((r) => r.path === "/v1/conversations/conv_1/runs").at(-1)!;
  const languageFiles = (w: ReturnType<typeof mount>) => w.sent.filter((r) => r.path.startsWith("/widget/i18n/")).map((r) => r.path);

  it("no choice without versions: the menu has no languages", async () => {
    document.documentElement.lang = "en";
    // A server of 1.0.43 (the main language alone) and an older one (no language fields).
    for (const route of [versions({ texts: {}, languages: { it: { name: "Italiano" } } }), undefined]) {
      const w = mount(undefined, {}, route, { locale: undefined });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      menu(w).click();
      expect(w.$$("[role=menuitem]").length).toBeGreaterThan(0);
      expect(radios(w)).toEqual([]);
      expect(w.$(".ga-menu-group")!.hidden).toBe(true);
      // The widget's language first, as before: the main texts and the interface in it.
      expect(greeting(w)).toBe("Buongiorno");
      expect(placeholder(w)).toBe(IT.placeholder);
      w.handle.destroy();
    }
  });

  it("an English page gets the English version and interface; the menu names each language in its own words", async () => {
    document.documentElement.lang = "en";
    const w = mount(undefined, {}, versions(), { locale: undefined });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(greeting(w)).toBe("Good morning");
    expect(w.$$(".ga-suggestion").map((e) => e.textContent)).toEqual(["Registry office hours"]);
    expect(w.$$(".ga-link-card b").map((e) => e.textContent)).toEqual(["Report a problem"]);
    expect(w.$(".ga-header h2")!.textContent).toBe("Town assistant");
    expect(placeholder(w)).toBe(STRINGS.en.placeholder);
    expect(w.$(".ga-panel")!.lang).toBe("en");
    // The disclaimer has no English version: the main one.
    expect(w.$(".ga-disclaimer")!.textContent).toContain("Risposte automatiche.");
    menu(w).click();
    expect(w.$("[role=group]")!.getAttribute("aria-label")).toBe("Language");
    expect(w.$(".ga-menu-label")!.textContent).toBe("Language");
    expect(radios(w).map((b) => [b.textContent, b.lang, b.getAttribute("aria-checked")])).toEqual([
      ["Italiano", "it", "false"],
      ["English", "en", "true"],
    ]);
  });

  it("the page's own wording for its data-locale: once the visitor chooses another language, the panel names that one", async () => {
    const w = mount(undefined, {}, versions(), { locale: "en", strings: { newChat: "Start over" } });
    w.handle.open();
    await until(() => greeting(w) === "Good morning");
    expect(w.$(".ga-panel")!.lang).toBe("en");
    menu(w).click();
    radios(w)[0]!.click();
    await until(() => greeting(w) === "Buongiorno");
    expect(w.$(".ga-panel")!.lang).toBe("it");
  });

  it("choosing Italiano switches the interface and the texts, is kept for the next page, and goes with every question", async () => {
    document.documentElement.lang = "en";
    const w = mount(undefined, {}, versions(), { locale: undefined });
    w.handle.open();
    await until(() => greeting(w) === "Good morning");
    menu(w).click();
    radios(w)[0]!.click();
    await until(() => greeting(w) === "Buongiorno");
    expect(placeholder(w)).toBe(IT.placeholder);
    expect(w.$(".ga-panel")!.lang).toBe("it");
    expect(w.$$(".ga-suggestion").map((e) => e.textContent)).toEqual(["Orari dell'anagrafe"]);
    expect(menu(w).getAttribute("aria-expanded")).toBe("false");
    expect(w.root.activeElement).toBe(menu(w));
    expect(window.localStorage.getItem("m-ai-a:wgt_1:lang")).toBe("it");
    menu(w).click();
    expect(radios(w).map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    // The visitor's choice goes with the question, over the page's own language.
    w.handle.setContext({ locale: "en-GB" });
    await ask(w);
    expect(lastRun(w).body).toMatchObject({ context: { locale: "it" } });
    expect(w.sent.filter((r) => r.path === "/v1/sessions").at(-1)!.body).toMatchObject({ locale: "it" });
    // The next page.
    w.handle.destroy();
    const again = mount(undefined, {}, versions(), { locale: undefined });
    again.handle.open();
    await until(() => again.$(".ga-suggestion"));
    expect(greeting(again)).toBe("Buongiorno");
  });

  it("the next visitor gets the page's language again, not the previous visitor's choice", async () => {
    document.documentElement.lang = "en";
    const w = mount(undefined, {}, versions(), { locale: undefined });
    w.handle.identify(() => "user-token");
    w.handle.open();
    await until(() => greeting(w) === "Good morning");
    menu(w).click();
    radios(w)[0]!.click();
    await until(() => greeting(w) === "Buongiorno");
    // Signed out: someone else may use the widget now, without a reload.
    w.handle.identify(null);
    await until(() => greeting(w) === "Good morning");
    expect(placeholder(w)).toBe(STRINGS.en.placeholder);
    expect(w.$(".ga-panel")!.lang).toBe("en");
    expect(window.localStorage.getItem("m-ai-a:wgt_1:lang")).toBeNull();
  });

  it("a conversation on screen stays as it is when the language changes", async () => {
    const w = mount(undefined, {}, versions(), { locale: "it" });
    await ask(w);
    const before = w.$$(".ga-msg").map((m) => m.textContent);
    menu(w).click();
    radios(w)[1]!.click();
    await until(() => placeholder(w) === STRINGS.en.placeholder);
    expect(w.$$(".ga-msg").map((m) => m.textContent)).toEqual(before);
    expect(w.$(".ga-panel")!.lang).toBe("en");
  });

  it("a choice kept from before that is no longer offered is ignored", async () => {
    window.localStorage.setItem("m-ai-a:wgt_1:lang", "fr");
    document.documentElement.lang = "en";
    const w = mount(undefined, {}, versions(), { locale: undefined });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(greeting(w)).toBe("Good morning");
    expect(languageFiles(w)).not.toContain("/widget/i18n/fr.json");
  });

  it("the languages by keyboard, with the rest of the menu", async () => {
    const w = mount(undefined, {}, versions(), { locale: "it" });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    menu(w).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(w.root.activeElement).toBe(radios(w)[1]);
    w.$(".ga-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(w.root.activeElement).toBe(radios(w)[0]);
    w.$(".ga-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(w.root.activeElement!.getAttribute("role")).toBe("menuitem");
    w.$(".ga-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(w.root.activeElement).toBe(radios(w)[1]);
    (w.root.activeElement as HTMLButtonElement).click();
    await until(() => greeting(w) === "Good morning");
  });

  it("the texts the loader fetched beside the chat UI are used at once, and not fetched again", async () => {
    const w = mount(undefined, {}, undefined, { locale: "de", prefetched: ["de", STRINGS.de] });
    w.handle.open();
    // Before the settings arrive.
    expect(placeholder(w)).toBe(STRINGS.de.placeholder);
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-panel")!.lang).toBe("de");
    expect(languageFiles(w)).toEqual([]);
  });

  /** Versions in Chinese and English, for an assistant in the polite form: Chinese has its 您 texts (zh.formal.json). */
  const politeZh = () =>
    versions({ mainLocale: "zh", languages: { zh: { name: "中文" }, en: { name: "English" } }, assistant: { ...(config().assistant as Json), address: "formal" } });
  const ZH_POLITE = "输入您的问题…";

  it("an assistant in the polite form (1.0.47): the interface in that form, from its own file; the page's wording still wins", async () => {
    const w = mount(undefined, {}, politeZh(), { locale: "zh" });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(placeholder(w)).toBe(ZH_POLITE);
    expect(placeholder(w)).not.toBe(STRINGS.zh.placeholder);
    expect(languageFiles(w)).toEqual(["/widget/i18n/zh.formal.json"]);
    // English has one form: its texts are in the chat UI.
    menu(w).click();
    radios(w)[1]!.click();
    await until(() => placeholder(w) === STRINGS.en.placeholder);
    expect(languageFiles(w)).toEqual(["/widget/i18n/zh.formal.json"]);
    w.handle.destroy();
    const own = mount(undefined, {}, politeZh(), { locale: "zh", strings: { placeholder: "您的问题" } });
    own.handle.open();
    await until(() => own.$(".ga-suggestion"));
    expect(placeholder(own)).toBe("您的问题");
  });

  it("Italian in the polite form (1.0.55): the usual Italian texts, which address nobody, never «Lei»", async () => {
    const formal = versions({ assistant: { ...(config().assistant as Json), address: "formal" } });
    const w = mount(undefined, {}, formal, { locale: "it" });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    await until(() => languageFiles(w).length > 0);
    expect(languageFiles(w)).toEqual(["/widget/i18n/it.formal.json"]);
    expect(placeholder(w)).toBe(IT.placeholder);
    expect(placeholder(w)).not.toBe("Scriva la sua domanda…");
  });

  it("texts the loader fetched before it knew the form: the assistant's form shows once the settings say it, on screen at once", async () => {
    const w = mount(undefined, {}, politeZh(), { locale: "zh", prefetched: ["zh", STRINGS.zh] });
    w.handle.open();
    expect(placeholder(w)).toBe(STRINGS.zh.placeholder);
    await until(() => placeholder(w) === ZH_POLITE);
    expect(languageFiles(w)).toEqual(["/widget/i18n/zh.formal.json"]);
    w.handle.destroy();
    // A language without texts of its own in that form: its usual texts, from a file that is there.
    const de = mount(undefined, {}, (path) => (path.endsWith("/config") ? json({ ...config(), defaultLocale: "de", assistant: { ...(config().assistant as Json), address: "formal" } }) : undefined), { locale: "de" });
    de.handle.open();
    await until(() => de.$(".ga-suggestion"));
    expect(placeholder(de)).toBe(STRINGS.de.placeholder);
    expect(languageFiles(de)).toEqual(["/widget/i18n/de.formal.json"]);
  });

  it("the polite form's file cannot be read: the language's usual texts, not English", async () => {
    const polite = politeZh();
    const blocked = (path: string) => (path === "/widget/i18n/zh.formal.json" ? json({ error: { code: "not_found", message: "no" } }, 404) : polite(path));
    // The loader fetched the usual texts already.
    const w = mount(undefined, {}, blocked, { locale: "zh", prefetched: ["zh", STRINGS.zh] });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    await until(() => languageFiles(w).length > 0);
    expect(placeholder(w)).toBe(STRINGS.zh.placeholder);
    expect(w.$(".ga-panel")!.lang).toBe("zh");
    w.handle.destroy();
    // Nothing fetched before: the usual file is read instead.
    const fresh = mount(undefined, {}, blocked, { locale: "zh" });
    fresh.handle.open();
    await until(() => fresh.$(".ga-suggestion"));
    await until(() => languageFiles(fresh).length > 1);
    expect(languageFiles(fresh)).toEqual(["/widget/i18n/zh.formal.json", "/widget/i18n/zh.json"]);
    expect(placeholder(fresh)).toBe(STRINGS.zh.placeholder);
  });

  it("answer languages set (1.0.47): the interface stays in them, also when data-locale or the page names another", async () => {
    document.documentElement.lang = "en";
    // As the server sends it in list mode: texts only in the listed languages.
    const listed = versions({ texts: {}, languages: { it: { name: "Italiano" } }, answerLanguages: ["it"] });
    const w = mount(undefined, {}, listed, { locale: "en" });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(placeholder(w)).toBe(IT.placeholder);
    expect(w.$(".ga-panel")!.lang).toBe("it");
    menu(w).click();
    expect(radios(w)).toEqual([]);
  });

  it("a language file that cannot be read: the interface in English, the texts of the language chosen", async () => {
    const w = mount(undefined, {}, (path) => (path === "/widget/i18n/it.json" ? json({ error: { code: "not_found", message: "no" } }, 404) : undefined), {
      locale: "it",
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(placeholder(w)).toBe(STRINGS.en.placeholder);
    expect(w.$(".ga-panel")!.lang).toBe("en");
    expect(greeting(w)).toBe("Buongiorno");
    expect(languageFiles(w)).toEqual(["/widget/i18n/it.json"]);
  });

  it("the acknowledgement of the privacy notice in the language chosen; the main texts' language's where the widget does not speak the visitor's", async () => {
    const ack = { version: "v1", url: "https://www.comune.example.com/privacy", texts: { it: "Ho letto l'[informativa]" }, reaskDays: null };
    document.documentElement.lang = "en";
    // English has no text of its own here, but the widget speaks it: its built-in text.
    const w = mount(undefined, {}, versions({ privacyAck: ack }), { locale: undefined });
    w.handle.open();
    await until(() => w.$(".ga-ack-text")?.textContent);
    expect(w.$(".ga-ack-text")!.textContent).toBe(STRINGS.en.privacyAckText.replace(/[[\]]/g, ""));
    menu(w).click();
    radios(w)[0]!.click();
    await until(() => w.$(".ga-ack-text")!.textContent === "Ho letto l'informativa");
    // A widget on "auto" whose main texts are Italian (the installation's language), on a page in a language it does not ship.
    const auto: Route = (path) => (path.endsWith("/config") ? json({ ...config(), defaultLocale: null, mainLocale: "it", privacyAck: ack }) : undefined);
    const b = mount(undefined, {}, auto, { locale: "fa" });
    b.handle.open();
    await until(() => b.$(".ga-ack-text")?.textContent);
    expect(b.$(".ga-ack-text")!.textContent).toBe("Ho letto l'informativa");
  });

  it("the notice the server asked for again follows a language change, with the version and days the server asked for", async () => {
    const IT_NOTICE = "https://www.comune.example.com/privacy";
    const EN_NOTICE = "https://www.comune.example.com/en/privacy";
    const ack = { version: "v1", url: IT_NOTICE, texts: { it: "Ho letto l'[informativa]" }, reaskDays: null };
    const run = async (serverVersion: string) => {
      window.localStorage.clear();
      // Acknowledged 40 days ago; the server asks again after 30 days now (set after this page read the config).
      window.localStorage.setItem("m-ai-a:wgt_1:privacyAck", `v1,${Date.now() - 40 * 86_400_000}`);
      document.documentElement.lang = "en";
      const told: string[] = [];
      const route: Route = (path, method, body) => {
        if (path.endsWith("/config")) return json({ ...config({ privacyUrl: IT_NOTICE }), ...VERSIONS, texts: { en: { ...VERSIONS.texts.en, privacyUrl: EN_NOTICE } }, privacyAck: ack });
        if (path === "/v1/conversations/conv_1/privacy-ack") {
          told.push((body as { version: string }).version);
          if (told.length === 1 || told.at(-1) !== serverVersion) {
            const markdown = `I have read the [privacy notice](${EN_NOTICE})`;
            const details = { version: serverVersion, text: "I have read the privacy notice", markdown, links: [{ label: "privacy notice", url: EN_NOTICE }], url: EN_NOTICE, reaskDays: 30 };
            return json({ error: { code: "privacy_ack_required", message: "ack", details } }, 428);
          }
          return json({ required: true, version: serverVersion, acknowledgedAt: OLD });
        }
        return undefined;
      };
      const w = mount(undefined, {}, route, { locale: undefined });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      // The server's notice, in the language of the session (English).
      await until(() => w.$(".ga-ack-text")?.textContent === "I have read the privacy notice");
      expect(w.$<HTMLAnchorElement>(".ga-ack-text a")!.href).toBe(EN_NOTICE);
      menu(w).click();
      radios(w)[0]!.click(); // Italiano
      await until(() => placeholder(w) === IT.placeholder);
      return { w, told };
    };

    // The same version as the config's: its Italian text and address, and the server's version and days.
    const { w, told } = await run("v1");
    expect(w.$(".ga-ack-text")!.textContent).toBe("Ho letto l'informativa");
    expect(w.$<HTMLAnchorElement>(".ga-ack-text a")!.href).toBe(IT_NOTICE);
    w.$<HTMLButtonElement>(".ga-ack-btn")!.click();
    expect(window.localStorage.getItem("m-ai-a:wgt_1:privacyAck")).toMatch(/^v1,/);
    // The question, back in the box, goes with the version the server asked for.
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => told.length === 2);
    expect(told).toEqual(["v1", "v1"]);
    w.handle.destroy();

    // A newer version than the config's: only the server's notice has its texts, so it stays.
    const newer = await run("v2");
    expect(newer.w.$(".ga-ack-text")!.textContent).toBe("I have read the privacy notice");
    expect(newer.w.$<HTMLAnchorElement>(".ga-ack-text a")!.href).toBe(EN_NOTICE);
    newer.w.$<HTMLButtonElement>(".ga-ack-btn")!.click();
    expect(window.localStorage.getItem("m-ai-a:wgt_1:privacyAck")).toMatch(/^v2,/);
  });

  it("a notice the server asks for again while the visitor changes language shows in the language chosen", async () => {
    const IT_NOTICE = "https://www.comune.example.com/privacy";
    const EN_NOTICE = "https://www.comune.example.com/en/privacy";
    /** The visitor switches to Italiano while the server is asked; its notice comes in English, of the config's version. */
    const run = async (texts: Record<string, string>, itFile: boolean) => {
      for (const m of mounted.splice(0)) m.destroy();
      window.localStorage.clear();
      window.localStorage.setItem("m-ai-a:wgt_1:privacyAck", `v1,${Date.now() - 40 * 86_400_000}`);
      document.documentElement.lang = "en";
      const ack = { version: "v1", url: IT_NOTICE, texts, reaskDays: null };
      let refuse: (() => void) | undefined;
      const route: Route = (path) => {
        if (path === "/widget/i18n/it.json" && !itFile) return json({ error: { code: "not_found", message: "no" } }, 404);
        if (path.endsWith("/config")) return json({ ...config({ privacyUrl: IT_NOTICE }), ...VERSIONS, texts: { en: { ...VERSIONS.texts.en, privacyUrl: EN_NOTICE } }, privacyAck: ack });
        if (path === "/v1/conversations/conv_1/privacy-ack") {
          const details = { version: "v1", text: "I have read the privacy notice", markdown: `I have read the [privacy notice](${EN_NOTICE})`, links: [{ label: "privacy notice", url: EN_NOTICE }], url: EN_NOTICE, reaskDays: 30 };
          return new Promise<Response>((r) => (refuse = () => r(json({ error: { code: "privacy_ack_required", message: "ack", details } }, 428))));
        }
        return undefined;
      };
      const w = mount(undefined, {}, route, { locale: undefined });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => refuse);
      menu(w).click();
      radios(w)[0]!.click(); // Italiano
      await until(() => w.host.lang === "it");
      expect(placeholder(w)).toBe(itFile ? IT.placeholder : STRINGS.en.placeholder);
      refuse!();
      await until(() => w.$<HTMLElement>(".ga-ack") && !w.$<HTMLElement>(".ga-ack")!.hidden);
      return w;
    };

    // The widget's own Italian text.
    const w = await run({ it: "Ho letto l'[informativa]" }, true);
    expect(w.$(".ga-ack-text")!.textContent).toBe("Ho letto l'informativa");
    expect(w.$<HTMLAnchorElement>(".ga-ack-text a")!.href).toBe(IT_NOTICE);
    // Acknowledged: the version and days the server asked for.
    w.$<HTMLButtonElement>(".ga-ack-btn")!.click();
    expect(window.localStorage.getItem("m-ai-a:wgt_1:privacyAck")).toMatch(/^v1,/);
    // No text of its own: the built-in one, in Italian now that the widget speaks it.
    const builtIn = await run({}, true);
    expect(builtIn.$(".ga-ack-text")!.textContent).toBe(STRINGS.it.privacyAckText.replace(/[[\]]/g, ""));
    expect(builtIn.$<HTMLAnchorElement>(".ga-ack-text a")!.href).toBe(IT_NOTICE);
    // Its own Italian text, also when the Italian interface could not be read.
    const noFile = await run({ it: "Ho letto l'[informativa]" }, false);
    expect(noFile.$(".ga-ack-text")!.textContent).toBe("Ho letto l'informativa");
    expect(noFile.$<HTMLAnchorElement>(".ga-ack-text a")!.href).toBe(IT_NOTICE);
  });

  it("a notice the server asks for again keeps the server's wording where the widget cannot show the visitor's language", async () => {
    const NOTICE = "https://www.comune.example.com/privacy";
    // No text of the widget's own: the built-in one, which the widget cannot show in Italian without its file.
    const ack = { version: "v1", url: NOTICE, texts: {}, reaskDays: null };
    window.localStorage.setItem("m-ai-a:wgt_1:privacyAck", `v1,${Date.now() - 40 * 86_400_000}`);
    const route: Route = (path) => {
      if (path === "/widget/i18n/it.json") return json({ error: { code: "not_found", message: "no" } }, 404);
      if (path.endsWith("/config")) return json({ ...config({ privacyUrl: NOTICE }), privacyAck: ack });
      if (path === "/v1/conversations/conv_1/privacy-ack") {
        // The session is Italian: the server's notice of the config's version, in Italian, asked again after 30 days.
        const details = { version: "v1", text: "Ho letto l'informativa privacy", markdown: `Ho letto l'[informativa privacy](${NOTICE})`, links: [{ label: "informativa privacy", url: NOTICE }], url: NOTICE, reaskDays: 30 };
        return json({ error: { code: "privacy_ack_required", message: "ack", details } }, 428);
      }
      return undefined;
    };
    const w = mount(undefined, {}, route, { locale: "it" });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(placeholder(w)).toBe(STRINGS.en.placeholder);
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$<HTMLElement>(".ga-ack") && !w.$<HTMLElement>(".ga-ack")!.hidden);
    expect(w.$(".ga-ack-text")!.textContent).toBe("Ho letto l'informativa privacy");
    expect(w.$<HTMLAnchorElement>(".ga-ack-text a")!.href).toBe(NOTICE);
    w.$<HTMLButtonElement>(".ga-ack-btn")!.click();
    expect(window.localStorage.getItem("m-ai-a:wgt_1:privacyAck")).toMatch(/^v1,/);
  });

  it("the sign-in screen in the version's words, else the main ones", async () => {
    document.documentElement.lang = "en";
    const signIn = { access: "signed-in", signInMessage: "Accedi al portale per usare l'assistente.", signInUrl: "https://www.comune.example.com/login" };
    const en = { ...VERSIONS.texts.en, signInMessage: "Sign in to the portal to use the assistant." };
    const w = mount(undefined, {}, versions({ ...signIn, texts: { en } }), { locale: undefined });
    w.handle.open();
    await until(() => w.$(".ga-signin-text"));
    expect(w.$(".ga-signin-text")!.textContent).toBe("Sign in to the portal to use the assistant.");
    expect(w.$<HTMLAnchorElement>(".ga-signin-btn")!.href).toBe("https://www.comune.example.com/login");
    expect(w.$(".ga-signin-btn")!.textContent).toBe(STRINGS.en.signIn);
  });

  it("the sign-in screen, the conversation list, the help center and an article are drawn again in the language chosen; the focus stays", async () => {
    document.documentElement.lang = "en";
    /** Chooses a language in the menu (0: Italiano, 1: English); the focus is back on the menu button, and stays there. */
    const pick = async (w: ReturnType<typeof mount>, done: () => boolean, which = 0) => {
      menu(w).click();
      radios(w)[which]!.click();
      await until(done);
      expect(w.root.activeElement).toBe(menu(w));
    };
    // The sign-in screen: the message, the button and the sign-in page of the language chosen.
    const signIn = { access: "signed-in", signInMessage: "Accedi al portale per usare l'assistente.", signInUrl: "https://www.comune.example.com/login" };
    const en = { ...VERSIONS.texts.en, signInMessage: "Sign in to the portal to use the assistant.", signInUrl: "https://www.comune.example.com/en/login" };
    const s = mount(undefined, {}, versions({ ...signIn, texts: { en } }), { locale: undefined });
    s.handle.open();
    await until(() => s.$(".ga-signin-text")?.textContent === en.signInMessage);
    expect(s.$<HTMLAnchorElement>(".ga-signin-btn")!.href).toBe(en.signInUrl);
    await pick(s, () => s.$(".ga-signin-text")!.textContent === signIn.signInMessage);
    expect(s.$<HTMLAnchorElement>(".ga-signin-btn")!.href).toBe(signIn.signInUrl);
    expect(s.$(".ga-signin-btn")!.textContent).toBe(IT.signIn);
    s.handle.destroy();
    // The choice is kept for the next page: each part starts in English again.
    window.localStorage.clear();

    // The conversation list.
    const conversation = { id: "conv_9", title: "Orari", createdAt: OLD, updatedAt: OLD };
    const list: Route = (path, method) => (path === "/v1/conversations" && method === "GET" ? json({ items: [conversation], nextCursor: null }) : versions()(path, method));
    const h = mount(undefined, {}, list, { locale: undefined });
    h.handle.open();
    await until(() => h.$(".ga-suggestion"));
    h.$$("[role=menuitem]")[1]!.click(); // History
    const deleteLabel = () => h.$(".ga-history-item .ga-icon-btn:last-child")?.getAttribute("aria-label");
    await until(() => deleteLabel() === STRINGS.en.deleteConversation);
    await pick(h, () => deleteLabel() === IT.deleteConversation);
    await tick();
    expect(h.root.activeElement).toBe(menu(h));
    expect(h.$(".ga-header h2")!.textContent).toBe(IT.history);
    h.handle.destroy();
    window.localStorage.clear();

    // The help center: the Help tab, then an article.
    const article = { id: "art_1", collectionId: "col_1", title: "Carta d'identità", content: "Si richiede allo sportello.", url: null, date: null };
    const help: Route = (path, method) => {
      if (path.endsWith("/config")) return json({ ...config(), ...VERSIONS, features: { feedback: true, sources: true, history: true, helpCenter: true } });
      if (path === "/v1/help/collections") return json({ items: [{ id: "col_1", name: "Anagrafe", articleCount: 1 }] });
      if (path === "/v1/help/articles") return json({ items: [{ ...article, snippet: "" }], nextCursor: null });
      if (path === "/v1/help/articles/art_1") return json(article);
      return versions()(path, method);
    };
    const c = mount(undefined, {}, help, { locale: undefined });
    c.handle.open();
    await until(() => c.$(".ga-ask"));
    c.$$(".ga-tab")[2]!.click();
    await until(() => c.$(".ga-help-row"));
    expect(c.$<HTMLInputElement>(".ga-search-input")!.placeholder).toBe(STRINGS.en.searchHelp);
    await pick(c, () => c.$<HTMLInputElement>(".ga-search-input")!.placeholder === IT.searchHelp);
    await until(() => c.$(".ga-help-row"));
    c.$<HTMLButtonElement>(".ga-help-row")!.click();
    await until(() => c.$(".ga-article-ask"));
    expect(c.$(".ga-article-ask span")!.textContent).toBe(IT.stillNeedHelp);
    await pick(c, () => c.$(".ga-article-ask span")?.textContent === STRINGS.en.stillNeedHelp, 1);
    expect(c.$(".ga-article h2")!.textContent).toBe(article.title);
    await tick();
    expect(c.root.activeElement).toBe(menu(c));
  });

  it("a conversation list asked for before a language change and answered after it neither brings back a conversation deleted meanwhile nor an error", async () => {
    document.documentElement.lang = "en";
    for (const late of ["the list as it was", "an error"]) {
      const conversations = [
        { id: "conv_8", title: "Tari", createdAt: OLD, updatedAt: OLD },
        { id: "conv_9", title: "Orari", createdAt: OLD, updatedAt: OLD },
      ];
      let answer!: () => void;
      let lists = 0;
      const route: Route = (path, method) => {
        if (path === "/v1/conversations" && method === "GET") {
          const page = json({ items: [...conversations], nextCursor: null });
          // The first list comes late, with what was there when it was asked for, or fails late.
          if (++lists > 1) return page;
          return new Promise<Response>((r) => (answer = () => r(late === "an error" ? json({ error: { code: "internal_error", message: "x" } }, 500) : page)));
        }
        if (path === "/v1/conversations/conv_9" && method === "DELETE") {
          conversations.pop();
          return json(undefined, 204);
        }
        return versions()(path, method);
      };
      const w = mount(undefined, {}, route, { locale: undefined });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$$("[role=menuitem]")[1]!.click(); // History
      await until(() => lists === 1);
      // Italiano: the list is asked for again, comes first, and a conversation is deleted from it.
      menu(w).click();
      radios(w)[0]!.click();
      const titles = () => w.$$(".ga-history-open span").map((e) => e.textContent);
      await until(() => titles().length === 2);
      w.$$(".ga-history-item .ga-icon-btn:last-child")[1]!.click(); // the second row's Delete, asked first
      w.$$(".ga-banner-text button")[0]!.click();
      await until(() => titles().length === 1);
      answer();
      await tick();
      expect(titles(), late).toEqual(["Tari"]);
      expect(w.$(".ga-banner"), late).toBeNull();
      w.handle.destroy();
      window.localStorage.clear();
    }
  });
});

describe("footer notice", () => {
  it("not set in the console: the widget's own notice, in the visitor's language", async () => {
    const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? json({ ...config(), assistant: { ...(config().assistant as Json), disclaimer: null } }) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-disclaimer .ga-full")!.textContent).toBe(IT.disclaimerDefault);
  });
});

describe("the longest question", () => {
  it("a counter near the limit; a longer text is cut and the visitor told", async () => {
    const w = mount(undefined);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    expect(input.getAttribute("maxlength")).toBe("4000");
    input.value = "a".repeat(3700);
    input.dispatchEvent(new Event("input"));
    expect(w.$(".ga-count")!.hidden).toBe(false);
    expect(w.$(".ga-count")!.textContent).toBe(`${itNumber(3700)} / ${itNumber(4000)}`);
    // Text put in without typing (dictation) is held to the limit too.
    input.value = "b".repeat(5000);
    input.dispatchEvent(new Event("input"));
    expect(input.value).toHaveLength(4000);
    expect(w.$(".ga-banner-text")!.textContent).toBe(IT.textCut.replace("{n}", itNumber(4000)));
    input.value = "short";
    input.dispatchEvent(new Event("input"));
    expect(w.$(".ga-count")!.hidden).toBe(true);
  });
});

describe("answers made of passages only", () => {
  const cited = [{ index: 1, documentId: "d1", title: "Orari", url: "https://www.comune.example.com/orari", snippet: "" }];
  const answer = async (content: string, citations: unknown[]) => {
    const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content, citations, status: "complete", feedback: null, createdAt: OLD, mode: "quotes_budget" };
    const w = mount(undefined, {}, (path) =>
      path === "/v1/runs/run_1/events" ? sse([["message.started", { messageId: "msg_a" }], ["message.completed", { message }], ["run.completed", { usage: null }]]) : undefined,
    );
    await ask(w);
    return w;
  };

  it("say so under the answer", async () => {
    const w = await answer("«Testo della fonte.» [1]", cited);
    expect(w.$(".ga-msg-assistant .ga-note")!.textContent).toBe(IT.quotesOnly);
  });

  it("but the answer that found no passage to quote does not", async () => {
    const w = await answer("Non ho trovato nulla nelle fonti su questa domanda.", []);
    expect(w.$(".ga-msg-assistant .ga-content")!.textContent).toContain("Non ho trovato nulla");
    expect(w.$(".ga-msg-assistant .ga-note")).toBeNull();
  });
});

describe("a user token the server refuses (signed-in users only)", () => {
  it("the sign-in screen, and the reason in the console; also with servers before 1.0.42 (401)", async () => {
    for (const refusal of [
      json({ error: { code: "sign_in_required", message: "refused", details: { reason: "token_expired" } } }, 403),
      json({ error: { code: "unauthorized", message: "invalid user token" } }, 401),
    ]) {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const w = mount(undefined, {}, (path, method, body) =>
        path === "/v1/sessions" && (body as { userToken?: string }).userToken ? refusal : signedIn()(path, method, body),
      );
      w.handle.identify(() => "bad-token");
      w.handle.open();
      await until(() => w.$(".ga-signin"));
      expect(warn.mock.calls.some(([m]) => String(m).includes("user token was refused"))).toBe(true);
      expect(w.$(".ga-banner")).toBeNull();
      warn.mockRestore();
      document.body.innerHTML = "";
    }
  });
});

describe("stored attachments that cannot be fetched", () => {
  it("an image says it is not available; a file says it cannot be downloaded", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const question = {
      id: "msg_u",
      conversationId: "conv_1",
      role: "user",
      content: "Guarda",
      citations: [],
      status: "complete",
      feedback: null,
      createdAt: OLD,
      attachments: [
        { id: "att_img", mediaType: "image/png", name: "foto.png", size: 10 },
        { id: "att_pdf", mediaType: "application/pdf", name: "modulo.pdf", size: 2048 },
      ],
    };
    const w = mount(undefined, {}, (path) => {
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [question], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD });
      if (path.startsWith("/v1/conversations/conv_1/attachments/")) return json({ error: { code: "not_found", message: "gone" } }, 404);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-image-missing"));
    expect(w.$(".ga-image-missing")!.textContent).toBe(IT.imageUnavailable);
    w.$<HTMLButtonElement>(".ga-file")!.click();
    await until(() => w.$(".ga-banner"));
    expect(w.$(".ga-banner-text")!.textContent).toBe(IT.fileUnavailable);
  });
});

describe("a person taking over a conversation nobody asked a person for", () => {
  /** One frame of a conversation's event stream. */
  const frame = (id: number, type: string, data: Json) => `id: ${id}\ndata: ${JSON.stringify({ id, conversationId: "conv_1", ts: OLD, type, data })}\n\n`;
  const takeover = (id: number) =>
    frame(id, "conversation.updated", { conversation: { id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, handoffEnded: null, mode: "human", agentName: "Maria Rossi" } });
  const reply = { id: "msg_h", conversationId: "conv_1", role: "assistant", content: "Buongiorno, sono Maria.", citations: [], status: "complete", feedback: null, createdAt: OLD, author: { type: "human", name: "Maria Rossi" } };
  const joined = IT.handoffWith.replace("{name}", "Maria Rossi");

  /**
   * A stored conversation without a request for a person. Each follow of its events gets a stream that starts at
   * event 7 (plus what `replay` gives that follow) and stays open until the widget stops following it.
   */
  function unasked(replay: (n: number) => string = () => "") {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const follows: { from: string | undefined; signal: AbortSignal; push(frames: string): void }[] = [];
    const route: Route = (path, _method, _body, init) => {
      if (path === "/v1/conversations/conv_1/events") {
        const enc = new TextEncoder();
        let push!: (frames: string) => void;
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            push = (frames) => c.enqueue(enc.encode(frames));
            push(`: ready\nid: ${(init!.headers as Record<string, string>)["last-event-id"] ?? 7}\n\n${replay(follows.length)}`);
            // As fetch does: the body ends when the request is aborted.
            init!.signal!.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
          },
        });
        follows.push({ from: (init!.headers as Record<string, string>)["last-event-id"], signal: init!.signal!, push });
        return { ok: true, status: 200, headers: new Headers(), body } as unknown as Response;
      }
      if (path === "/v1/conversations/conv_1/messages")
        return json({ items: [{ id: "msg_u", conversationId: "conv_1", role: "user", content: "Orari?", citations: [], status: "complete", feedback: null, createdAt: OLD }], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: null, mode: "assistant", agentName: null });
      return undefined;
    };
    return { follows, route };
  }
  const tick = () => new Promise((r) => setTimeout(r, 30));

  it("shows at once while the chat is open: the header, the notice and the person's reply", async () => {
    const { follows, route } = unasked();
    const w = mount(undefined, {}, route);
    await tick();
    expect(follows).toHaveLength(0); // the chat never opened: nothing followed
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    expect(follows[0]!.from).toBeUndefined(); // new events only
    expect(w.$(".ga-subtitle")!.hidden).toBe(true);
    // The team takes it over in the inbox and writes.
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => w.$(".ga-title h2")!.textContent === joined);
    await until(() => w.$$(".ga-msg-assistant").some((m) => m.textContent!.includes("Buongiorno, sono Maria.")));
    expect(w.$$(".ga-system").map((n) => n.textContent)).toContain(IT.agentJoined.replace("{name}", "Maria Rossi"));
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.placeholder).toBe(IT.messagePerson);
  });

  it("while a person has the conversation the AI notice goes, and comes back with the assistant (1.0.54)", async () => {
    const { follows, route } = unasked();
    const w = mount(undefined, {}, route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    expect(w.$(".ga-full")).not.toBeNull();
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => w.$(".ga-title h2")!.textContent === joined);
    await until(() => w.$(".ga-full") === null);
    // Handed back to the assistant: the notice again.
    follows[0]!.push(
      frame(10, "conversation.updated", { conversation: { id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, handoffEnded: "released", mode: "assistant", agentName: null } }),
    );
    await until(() => w.$(".ga-full") !== null);
  });

  it.each(["start", "off"])("aiNotice %s (1.0.56): nothing under the input box but the line that a person answers, with the privacy link, while one does", async (aiNotice) => {
    const PRIVACY = "https://www.comune.example.com/privacy";
    const { follows, route } = unasked();
    const w = mount(undefined, { aiNotice, privacyUrl: PRIVACY }, route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    const foot = () => w.$(".ga-footer .ga-disclaimer")!;
    expect(foot().hidden).toBe(true);
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => !foot().hidden);
    expect(foot().firstChild!.textContent).toBe(IT.personFooter);
    expect(foot().querySelector("a")!.getAttribute("href")).toBe(PRIVACY);
    follows[0]!.push(
      frame(10, "conversation.updated", { conversation: { id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, handoffEnded: "released", mode: "assistant", agentName: null } }),
    );
    await until(() => foot().hidden);
  });

  it("a round button goes to the newest content while it is out of view, named in the visitor's language (1.0.54)", async () => {
    const { follows, route } = unasked();
    const w = mount(undefined, {}, route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    const body = w.$(".ga-body")!;
    const btn = w.$<HTMLButtonElement>(".ga-to-latest")!;
    let top = 0;
    let height = 300;
    Object.defineProperty(body, "scrollHeight", { get: () => 1000, configurable: true });
    Object.defineProperty(body, "clientHeight", { get: () => height, configurable: true });
    Object.defineProperty(body, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
    body.dispatchEvent(new Event("scroll"));
    await until(() => !btn.hidden);
    expect(btn.getAttribute("aria-label")).toBe(IT.toLatest);
    // A conversation lower than the button (a landscape phone with its keyboard open): not under the header (1.0.56).
    height = 53;
    body.dispatchEvent(new Event("scroll"));
    await until(() => btn.hidden);
    height = 54;
    body.dispatchEvent(new Event("scroll"));
    await until(() => !btn.hidden);
    height = 300;
    btn.click();
    expect(top).toBe(1000);
    body.dispatchEvent(new Event("scroll"));
    await until(() => btn.hidden);
    // Less than a line below: no button.
    top = 640;
    body.dispatchEvent(new Event("scroll"));
    await tick();
    expect(btn.hidden).toBe(true);
  });

  it("the round button never lies over the open menu; a shadow at the body's foot while anything is below it (1.0.55)", async () => {
    const { follows, route } = unasked();
    const w = mount(undefined, {}, route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    const body = w.$(".ga-body")!;
    const panel = w.$(".ga-panel")!;
    const btn = w.$<HTMLButtonElement>(".ga-to-latest")!;
    let top = 0;
    Object.defineProperty(body, "scrollHeight", { get: () => 1000, configurable: true });
    Object.defineProperty(body, "clientHeight", { get: () => 300, configurable: true });
    Object.defineProperty(body, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
    body.dispatchEvent(new Event("scroll"));
    await until(() => !btn.hidden);
    expect(panel.classList.contains("ga-below")).toBe(true);
    const more = w.$<HTMLButtonElement>("[aria-haspopup=menu]")!;
    more.click();
    expect(w.$(".ga-menu")!.hidden).toBe(false);
    await until(() => btn.hidden);
    more.click();
    await until(() => !btn.hidden);
    // A line below: no button, the shadow still; at the end, neither.
    top = 650;
    body.dispatchEvent(new Event("scroll"));
    await until(() => btn.hidden);
    expect(panel.classList.contains("ga-below")).toBe(true);
    top = 700;
    body.dispatchEvent(new Event("scroll"));
    await until(() => !panel.classList.contains("ga-below"));
  });

  it("History has no person button and no expand button, so its title has the room; the chat has both again (1.0.55)", async () => {
    const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? json({ ...config(), handoff: { enabled: true, url: null, label: null } }) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const person = w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!;
    const expand = w.$<HTMLButtonElement>(".ga-expand")!;
    expect([person.hidden, expand.hidden]).toEqual([false, false]);
    w.$$<HTMLButtonElement>("[role=menuitem]")[1]!.click(); // History
    await until(() => w.$(".ga-header h2")!.textContent === IT.history);
    expect([person.hidden, expand.hidden]).toEqual([true, true]);
    w.$<HTMLButtonElement>("[data-role=back]")!.click();
    await until(() => w.$(".ga-header h2")!.textContent !== IT.history);
    expect([person.hidden, expand.hidden]).toEqual([false, false]);
    // Wider already: its way back stays.
    expand.click();
    w.$$<HTMLButtonElement>("[role=menuitem]")[1]!.click();
    await until(() => w.$(".ga-header h2")!.textContent === IT.history);
    expect([person.hidden, expand.hidden]).toEqual([true, false]);
  });

  it("closing the chat stops following; opening it again picks up what came meanwhile", async () => {
    // The second follow: the take-over made while the chat was closed.
    const { follows, route } = unasked((n) => (n === 1 ? takeover(8) : ""));
    const w = mount(undefined, {}, route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    await tick();
    w.handle.close();
    expect(follows[0]!.signal.aborted).toBe(true);
    w.handle.open();
    await until(() => follows.length === 2);
    expect(follows[1]!.from).toBe("7");
    await until(() => w.$(".ga-title h2")!.textContent === joined);
    // A person answers now: followed with the chat closed too (the badge for their replies).
    w.handle.close();
    expect(follows[1]!.signal.aborted).toBe(false);
  });

  it("a hidden page stops following; shown again, it picks up where it stopped", async () => {
    const { follows, route } = unasked((n) => (n === 1 ? takeover(8) : ""));
    const w = mount(undefined, {}, route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    await tick();
    const hidden = (on: boolean) => {
      Object.defineProperty(document, "hidden", { value: on, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      hidden(true);
      expect(follows[0]!.signal.aborted).toBe(true);
      hidden(false);
      await until(() => follows.length === 2);
      expect(follows[1]!.from).toBe("7");
      await until(() => w.$(".ga-title h2")!.textContent === joined);
    } finally {
      delete (document as { hidden?: boolean }).hidden;
    }
  });

  it("a conversation started in the open chat is followed from its first question", async () => {
    let follows = 0;
    const w = mount(undefined, {}, (path) => (path === "/v1/conversations/conv_1/events" ? (follows++, new Promise<Response>(() => {})) : undefined));
    await ask(w);
    await until(() => follows === 1);
  });

  it("a conversation whose load failed is followed once the visitor asks in it", async () => {
    const { follows, route } = unasked();
    const w = mount(undefined, {}, (path, method, body, init) =>
      path === "/v1/conversations/conv_1/messages" ? json({ error: { code: "internal_error", message: "x" } }, 500) : route(path, method, body, init),
    );
    w.handle.open();
    await until(() => w.$(".ga-banner"));
    expect(follows).toHaveLength(0);
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Orari?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => follows.length === 1);
  });

  /** Whether the widget, removed while `path` was under way, follows the conversation once it is answered. */
  async function removedDuring(stored: boolean, path: string, method: string, act: (w: ReturnType<typeof mount>) => Promise<void>) {
    const { route } = unasked();
    if (!stored) vi.stubGlobal("localStorage", memoryStorage());
    let answer: (() => void) | undefined;
    const w = mount(undefined, {}, (p, m, body, init) =>
      p === path && m === method ? new Promise<Response>((r) => (answer = () => r((route(p, m, body, init) ?? json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD })) as Response))) : route(p, m, body, init),
    );
    await act(w);
    await until(() => answer);
    w.handle.destroy();
    answer!();
    await tick();
    await tick();
    return w.sent.some((r) => r.path === "/v1/conversations/conv_1/events");
  }

  it("removed while the conversation loads: never followed", async () => {
    expect(await removedDuring(true, "/v1/conversations/conv_1/messages", "GET", async (w) => w.handle.open())).toBe(false);
  });

  it("removed while the conversation is created: never followed", async () => {
    const followed = await removedDuring(false, "/v1/conversations", "POST", async (w) => {
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    });
    expect(followed).toBe(false);
  });

  /** The settings of a widget paused with the notice (1.0.45), else as `route` answers. */
  const pausedTo =
    (route: Route): Route =>
    (path, method, body, init) =>
      path.endsWith("/config") ? json({ ...config(), paused: { mode: "notice" } }) : route(path, method, body, init);

  it("paused meanwhile: the paused screen, until a person takes the conversation over (1.0.45)", async () => {
    const { follows, route } = unasked();
    const w = mount(undefined, {}, pausedTo(route));
    w.handle.open();
    await until(() => w.$("#ga-paused-text") && follows.length === 1);
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    // Focus elsewhere than in the paused view (here the header's last button) stays where it is.
    const header = w.$$(".ga-header button").at(-1)!;
    header.focus();
    // The team still answers in the Inbox while the widget is paused: their conversation goes on.
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => w.$$(".ga-msg-assistant").some((m) => m.textContent!.includes("Buongiorno, sono Maria.")));
    expect(w.$("#ga-paused-text")).toBeNull();
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    expect(w.root.activeElement).toBe(header);
  });

  it("paused, on a touch screen: a person taking over moves focus from the paused view to the conversation, not the input (1.0.46)", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: /pointer: coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    const { follows, route } = unasked();
    const w = mount(undefined, {}, pausedTo(route));
    w.handle.open();
    await until(() => w.$("#ga-paused-text") && follows.length === 1);
    w.$<HTMLElement>("#ga-paused-text")!.focus();
    follows[0]!.push(takeover(8));
    await until(() => !w.$("#ga-paused-text"));
    // No keyboard opens: the conversation has the focus.
    expect(w.root.activeElement).toBe(w.$(".ga-body"));
    // Moved there by the widget, as to the paused text: no ring around the whole conversation (the browser draws its
    // own after a key press, such as Enter on the phone's keyboard). Not a tab stop, so no keyboard user lands there.
    const none = [...STYLES.matchAll(/([^{}]+)\{outline:none\}/g)].flatMap((m) => m[1]!.trim().split(","));
    expect(none).toEqual(expect.arrayContaining([".ga-body:focus", ".ga-signin-text:focus"]));
    expect(w.$(".ga-body")!.getAttribute("tabindex")).toBe("-1");
  });

  it("paused, a person closes the request they handled: the paused view again at once, the notice invites no questions (1.0.46)", async () => {
    const { follows, route } = unasked();
    let reads = 0;
    let release = () => {};
    let runs = 0;
    const w = mount(undefined, {}, (path, method, body, init) => {
      const paused = () => json({ ...config(), paused: { mode: "notice" } });
      // The read at the close answers when released.
      if (path.endsWith("/config")) return ++reads === 2 ? new Promise<Response>((r) => (release = () => r(paused()))) : paused();
      if (path.endsWith("/runs") && method === "POST") return (runs++, json({ error: { code: "widget_paused", message: "paused" } }, 403));
      return route(path, method, body, init);
    });
    w.handle.open();
    await until(() => w.$("#ga-paused-text") && follows.length === 1);
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => !w.$("#ga-paused-text"));
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    // The focus elsewhere than in the input (from which it would move to the paused text, read as such).
    w.$$(".ga-header button").at(-1)!.focus();
    const live = w.$(".ga-sr[aria-live=polite]")!;
    const said: string[] = [];
    new MutationObserver(() => said.push(live.textContent!)).observe(live, { childList: true, characterData: true, subtree: true });
    follows[0]!.push(
      frame(10, "conversation.updated", { conversation: { id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, handoffEnded: "resolved", mode: "assistant", agentName: null } }),
    );
    // Nobody handles it any more and nothing can be asked: the paused view in the input's place, before the settings are
    // read again for the notice.
    await until(() => w.$("#ga-paused-text"));
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(reads).toBe(2);
    expect(w.$$(".ga-system").map((n) => n.textContent)).not.toContain(IT.handoffClosedPaused);
    release();
    const told = `${IT.handoffClosedPaused} ${IT.paused}`;
    await until(() => live.textContent === told);
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.paused);
    const notices = w.$$(".ga-system").map((n) => n.textContent);
    expect(notices.at(-1)).toBe(IT.handoffClosedPaused);
    expect(notices).not.toContain(IT.handoffClosed);
    expect(said.filter((s) => s.includes(IT.paused))).toEqual([told]);
    expect(runs).toBe(0);
  });

  it("paused, a message to the person finds them gone: it stays, not sent, its text in the box, nothing asked (1.0.46)", async () => {
    const { follows, route } = unasked();
    let runs = 0;
    const w = mount(
      undefined,
      {},
      pausedTo((path, method, body, init) => {
        if (path === "/v1/conversations/conv_1/messages" && method === "POST") return json({ error: { code: "conflict", message: "not in human mode" } }, 409);
        if (path.endsWith("/runs") && method === "POST") return (runs++, json({ error: { code: "widget_paused", message: "paused" } }, 403));
        return route(path, method, body, init);
      }),
    );
    w.handle.open();
    await until(() => w.$("#ga-paused-text") && follows.length === 1);
    follows[0]!.push(takeover(8));
    await until(() => !w.$("#ga-paused-text"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Ci siete ancora?";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    // The person left meanwhile and the widget is paused: the paused view, the message kept as not sent, its text in the box.
    await until(() => w.$("#ga-paused-text") && w.$$(".ga-msg-user .ga-meta").some((m) => m.textContent === IT.notSent));
    expect(w.$$(".ga-msg-user .ga-bubble").map((b) => b.textContent)).toEqual(["Orari?", "Ci siete ancora?"]);
    expect(input.value).toBe("Ci siete ancora?");
    const notices = w.$$(".ga-system").map((n) => n.textContent);
    expect(notices.at(-1)).toBe(IT.handoffLeft);
    expect(notices).not.toContain(IT.backToAssistant);
    expect(runs).toBe(0);
  });

  /** The person hands the conversation back without closing the request. */
  const handBack = (id: number) =>
    frame(id, "conversation.updated", { conversation: { id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, handoffEnded: "released", mode: "assistant", agentName: null } });
  it("aiNotice off (1.0.56): no AI tag in the header while a person answers; back when the assistant takes over again", async () => {
    const { follows, route } = unasked();
    const w = mount(undefined, {}, (path, method, body, init) => (path.endsWith("/config") ? json(config({ aiNotice: "off" })) : route(path, method, body, init)));
    w.handle.open();
    const name = () => [w.$(".ga-title h2")!.dataset.ai, w.$(".ga-title-text")!.title];
    const tagged = [IT.aiTag, IT.aiAssistant];
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    expect(name()).toEqual(tagged);
    follows[0]!.push(takeover(8));
    await until(() => w.$(".ga-title h2")!.textContent === joined);
    expect(name()).toEqual([undefined, ""]);
    follows[0]!.push(handBack(9));
    await until(() => w.$(".ga-title h2")!.dataset.ai);
    expect(name()).toEqual(tagged);
  });

  /** Settings not paused when the chat opens; paused from the `pausedFrom`-th read on, each read's cache mode recorded. */
  const pausedLater = (route: Route, pausedFrom: number) => {
    const reads: (RequestCache | undefined)[] = [];
    const routed: Route = (path, method, body, init) => {
      if (!path.endsWith("/config")) return route(path, method, body, init);
      reads.push(init?.cache);
      return json({ ...config(), paused: reads.length >= pausedFrom ? { mode: "notice" } : null });
    };
    return { reads, route: routed };
  };

  it("handed back while the widget was paused since the chat opened: the person left, the paused text says the request stays in the queue (1.0.46)", async () => {
    const { follows, route } = unasked();
    const settings = pausedLater(route, 2);
    const w = mount(undefined, {}, settings.route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => w.$$(".ga-msg-assistant").some((m) => m.textContent!.includes("Buongiorno, sono Maria.")));
    // Read out from here on: what happened, then what the paused text says, once.
    const live = w.$(".ga-sr[aria-live=polite]")!;
    const said: string[] = [];
    new MutationObserver(() => said.push(live.textContent!)).observe(live, { childList: true, characterData: true, subtree: true });
    // Paused by an administrator meanwhile; the person hands the conversation back (the focus elsewhere than in the input).
    w.$$(".ga-header button").at(-1)!.focus();
    follows[0]!.push(handBack(10));
    await until(() => w.$$(".ga-system").some((n) => n.textContent === IT.handoffLeft));
    // Read again past the browser's copy, which may predate the pause.
    expect(settings.reads).toEqual([undefined, "no-cache"]);
    const told = `${IT.handoffLeft} ${IT.handoffReleasedPaused}`;
    await until(() => live.textContent === told);
    // The request stays in the queue, but nothing can be asked of the assistant: the paused text, notice and links take
    // the input's place, under the conversation and the notice that the person left (1.0.46).
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    const under = w.$(".ga-body")!.lastElementChild!;
    expect(under.className).toBe("ga-paused-under");
    expect(under.previousElementSibling!.textContent).toBe(IT.handoffLeft);
    // Said in one place: the paused text, not the notice (which neither says the assistant answers again).
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.handoffReleasedPaused);
    expect(w.$$(".ga-system").map((n) => n.textContent)).not.toContain(IT.handoffReleasedPaused);
    expect(w.$$(".ga-system").map((n) => n.textContent)).not.toContain(IT.handoffReleased);
    await tick();
    expect(live.textContent).toBe(told);
    expect(said.filter((s) => s.includes(IT.handoffReleasedPaused))).toEqual([told]);
    expect(said.some((s) => s.includes(IT.paused))).toBe(false);
    expect(w.$(".ga-subtitle")!.textContent).toBe(IT.handoffWaiting);
    // Taken over again: the conversation with the person, and the input, come back; focus that was in the paused view
    // moves to the input (not to the page).
    w.$<HTMLElement>("#ga-paused-text")!.focus();
    follows[0]!.push(
      frame(11, "conversation.updated", { conversation: { id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, handoffEnded: null, mode: "human", agentName: "Luca" } }),
    );
    await until(() => !w.$("#ga-paused-text"));
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    await until(() => w.$$(".ga-system").some((n) => n.textContent === IT.agentJoined.replace("{name}", "Luca")));
  });

  it("a request waiting when a question is refused by a pause: the paused text says it stays in the queue, read out once (1.0.46)", async () => {
    const { follows, route } = unasked();
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", t: Date.now() }) }));
    // Settings read when the chat opens: running (the browser's copy); read again later: paused.
    let reads = 0;
    const w = mount(undefined, {}, (path, method, body, init) =>
      path.endsWith("/config")
        ? json({ ...config(), paused: ++reads > 1 ? { mode: "notice" } : null })
        : path.endsWith("/runs") && method === "POST"
          ? json({ error: { code: "widget_paused", message: "paused" } }, 403)
          : path === "/v1/conversations/conv_1"
            ? json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, mode: "assistant", agentName: null })
            : route(path, method, body, init),
    );
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    const live = w.$(".ga-sr[aria-live=polite]")!;
    const said: string[] = [];
    new MutationObserver(() => said.push(live.textContent!)).observe(live, { childList: true, characterData: true, subtree: true });
    // The settings still say running: the question is refused.
    w.handle.ask("Quanto devo aspettare?");
    await until(() => w.$("#ga-paused-text"));
    // In the input's place: the request waits and a person can still reply here (not "try again later").
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.handoffReleasedPaused);
    expect(w.$(".ga-subtitle")!.textContent).toBe(IT.handoffWaiting);
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    // Closed and opened again: the same text, not read out again.
    w.handle.close();
    w.handle.open();
    await until(() => w.$("#ga-paused-text"));
    await new Promise((r) => setTimeout(r, 150));
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.handoffReleasedPaused);
    expect(said.filter((s) => s === IT.handoffReleasedPaused)).toHaveLength(1);
    expect(said).not.toContain(IT.paused);
    // The request closed meanwhile, the panel closed: nothing waits any more, the usual paused text, and the notice does
    // not invite questions the paused widget would refuse.
    w.handle.close();
    follows[0]!.push(
      frame(10, "conversation.updated", { conversation: { id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, handoffEnded: "resolved", mode: "assistant", agentName: null } }),
    );
    await until(() => w.$$(".ga-system").some((n) => n.textContent === IT.handoffClosedPaused));
    expect(reads).toBe(2);
    w.handle.open();
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.paused);
    expect(w.$$(".ga-system").map((n) => n.textContent)).not.toContain(IT.handoffClosed);
  });

  it("a request waiting while paused, handed back once the pause is over: the chat and its input come back (1.0.46)", async () => {
    const { follows, route } = unasked();
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", t: Date.now() }) }));
    let reads = 0;
    const w = mount(undefined, {}, (path, method, body, init) =>
      path.endsWith("/config")
        ? json({ ...config(), paused: ++reads === 1 ? { mode: "notice" } : null })
        : path === "/v1/conversations/conv_1"
          ? json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, mode: "assistant", agentName: null })
          : route(path, method, body, init),
    );
    w.handle.open();
    // Paused while the request waits: the paused view in the input's place.
    await until(() => w.$("#ga-paused-text") && follows.length === 1);
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    // Resumed meanwhile; the request is handed back without anyone having taken it: the settings read again say so.
    w.$<HTMLElement>("#ga-paused-text")!.focus();
    follows[0]!.push(handBack(10));
    await until(() => w.$$(".ga-system").some((n) => n.textContent === IT.handoffReleased));
    expect(reads).toBe(2);
    await until(() => !w.$("#ga-paused-text"));
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    // Focus that was in the paused view: in the input.
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    expect(w.$$(".ga-system").map((n) => n.textContent)).not.toContain(IT.handoffReleasedPaused);
  });

  it("'When author and time show' changed meanwhile: the settings read again at a hand-back switch it on the open chat, no reload", async () => {
    const { follows, route } = unasked();
    let reads = 0;
    const w = mount(undefined, {}, (path, method, body, init) =>
      path.endsWith("/config") ? json(config(++reads === 1 ? {} : { messageMetaShow: "always" })) : route(path, method, body, init),
    );
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    expect(w.host.getAttribute("data-ga-meta-show")).toBe("hover");
    const question = w.$(".ga-msg-user");
    // A person takes the conversation over and hands it back: the settings are read again then (see readPaused).
    follows[0]!.push(takeover(8));
    await until(() => w.$(".ga-title h2")!.textContent === joined);
    follows[0]!.push(handBack(9));
    await until(() => reads === 2);
    // The line's setting lives on the host alone (what is drawn is the same in both): it follows at once.
    await until(() => w.host.getAttribute("data-ga-meta-show") === "always");
    expect(w.$(".ga-msg-user")).toBe(question);
  });

  it("handed back while paused, the input focused: the focus moves to the paused text, which is not read out again (1.0.46)", async () => {
    const { follows, route } = unasked();
    const settings = pausedLater(route, 2);
    const w = mount(undefined, {}, settings.route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => w.$$(".ga-msg-assistant").some((m) => m.textContent!.includes("Buongiorno, sono Maria.")));
    w.$<HTMLTextAreaElement>(".ga-input")!.focus();
    // What the reply made be read out is out first.
    await new Promise((r) => setTimeout(r, 80));
    const live = w.$(".ga-sr[aria-live=polite]")!;
    const said: string[] = [];
    new MutationObserver(() => said.push(live.textContent!)).observe(live, { childList: true, characterData: true, subtree: true });
    follows[0]!.push(handBack(10));
    await until(() => live.textContent === IT.handoffLeft);
    // The input gave way to the paused text, which has the focus (read as it gets it): the notice alone is announced.
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.handoffReleasedPaused);
    await tick();
    expect(said.filter(Boolean)).toEqual([IT.handoffLeft]);
  });

  it("a request nobody took, handed back while paused: no line about a person leaving; the paused text alone is read out (1.0.46)", async () => {
    const { follows, route } = unasked();
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", t: Date.now() }) }));
    const w = mount(
      undefined,
      {},
      pausedTo((path, method, body, init) =>
        path === "/v1/conversations/conv_1"
          ? json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, mode: "assistant", agentName: null })
          : route(path, method, body, init),
      ),
    );
    w.handle.open();
    await until(() => w.$("#ga-paused-text") && follows.length === 1);
    // Focus elsewhere than on the paused text (which would be read as it gets the focus).
    w.$$(".ga-header button").at(-1)!.focus();
    const notices = () => w.$$(".ga-system").map((n) => n.textContent);
    const before = notices();
    const live = w.$(".ga-sr[aria-live=polite]")!;
    const said: string[] = [];
    new MutationObserver(() => said.push(live.textContent!)).observe(live, { childList: true, characterData: true, subtree: true });
    follows[0]!.push(handBack(10));
    await until(() => said.includes(IT.handoffReleasedPaused));
    expect(notices()).toEqual(before);
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.handoffReleasedPaused);
    expect(said.filter(Boolean)).toEqual([IT.handoffReleasedPaused]);
  });

  it("handed back while the settings read again never answer: the notice after a few seconds, in order, and questions still go (1.0.46)", async () => {
    const { follows, route } = unasked();
    let reads = 0;
    const w = mount(undefined, {}, (path, method, body, init) => {
      // The first read answers; the one at the hand-back hangs.
      if (path.endsWith("/config") && ++reads > 1) return new Promise<Response>(() => {});
      if (path === "/v1/conversations/conv_1/messages" && method === "POST")
        return json({ id: "msg_p", conversationId: "conv_1", role: "user", content: "Grazie", citations: [], status: "complete", feedback: null, createdAt: OLD });
      return route(path, method, body, init);
    });
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => w.$$(".ga-msg-assistant").some((m) => m.textContent!.includes("Buongiorno, sono Maria.")));
    const handedBack = Date.now();
    follows[0]!.push(handBack(10));
    // Taken again at once: its notice waits for the hand-back's.
    follows[0]!.push(
      frame(11, "conversation.updated", { conversation: { id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, handoffEnded: null, mode: "human", agentName: "Luca" } }),
    );
    await until(() => w.$$(".ga-system").length >= 3, 15000);
    expect(Date.now() - handedBack).toBeGreaterThanOrEqual(2900);
    expect(reads).toBe(2);
    // As the settings last said (running), and in the order the events came.
    expect(w.$$(".ga-system").map((n) => n.textContent)).toEqual([IT.agentJoined.replace("{name}", "Maria Rossi"), IT.handoffReleased, IT.agentJoined.replace("{name}", "Luca")]);
    // Nothing else waits on the read that hangs: a message goes to the person at once.
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Grazie";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.sent.some((r) => r.method === "POST" && r.path === "/v1/conversations/conv_1/messages"), 10000);
    // A search the page asks for waits on no settings read either.
    await w.handle.search("orari").catch(() => {});
    expect(w.sent.some((r) => r.method === "POST" && r.path === "/v1/search")).toBe(true);
  }, 40000);

  it("handed back while the widget runs: the assistant answers again, as before", async () => {
    const { follows, route } = unasked();
    const settings = pausedLater(route, 99);
    const w = mount(undefined, {}, settings.route);
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && follows.length === 1);
    follows[0]!.push(takeover(8) + frame(9, "message.created", { message: reply }));
    await until(() => w.$$(".ga-msg-assistant").some((m) => m.textContent!.includes("Buongiorno, sono Maria.")));
    follows[0]!.push(handBack(10));
    await until(() => w.$$(".ga-system").some((n) => n.textContent === IT.handoffReleased));
    expect(settings.reads).toEqual([undefined, "no-cache"]);
    expect(w.$$(".ga-system").map((n) => n.textContent)).not.toContain(IT.handoffReleasedPaused);
  });

  it("paused, with a conversation a person already handles: the chat, not the paused screen (1.0.45)", async () => {
    const { route } = unasked();
    const w = mount(
      undefined,
      {},
      pausedTo((path, method, body, init) =>
        path === "/v1/conversations/conv_1"
          ? json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: null, mode: "human", agentName: "Maria Rossi" })
          : route(path, method, body, init),
      ),
    );
    w.handle.open();
    await until(() => w.$(".ga-msg-user"));
    await tick();
    expect(w.$("#ga-paused-text")).toBeNull();
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    expect(w.$(".ga-title h2")!.textContent).toBe(joined);
    // Opened again a day later, nothing new meanwhile (the request kept in the browser has expired): still theirs.
    w.handle.close();
    const now = Date.now.bind(Date);
    const later = vi.spyOn(Date, "now").mockImplementation(() => now() + 25 * 3600_000);
    try {
      w.handle.open();
      await tick();
      await tick();
      expect(w.$("#ga-paused-text")).toBeNull();
      expect(w.$(".ga-footer")!.hidden).toBe(false);
    } finally {
      later.mockRestore();
    }
  });
});

describe("replies from a person while the panel is closed", () => {
  it("a badge on the launcher, read out and kept for the next pages; gone once the chat opens", async () => {
    const store = memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", e: "4", t: Date.now() }) });
    vi.stubGlobal("localStorage", store);
    const reply = { id: "msg_h", conversationId: "conv_1", role: "assistant", content: "Buongiorno", citations: [], status: "complete", feedback: null, createdAt: OLD, author: { type: "human", name: "Maria" } };
    let follows = 0;
    const w = mount(
      undefined,
      {},
      (path) => {
        if (path === "/v1/conversations/conv_1/events")
          // The same reply twice (a replay): counted once. Then the stream stays open.
          return follows++ ? new Promise<Response>(() => {}) : conversationEvents([["message.created", { message: reply }], ["message.created", { message: reply }]]);
        if (path === "/v1/conversations/conv_1/messages") return json({ items: [reply], nextCursor: null });
        if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, mode: "human", agentName: "Maria" });
        return undefined;
      },
      { withLauncher: true },
    );
    await until(() => w.$(".ga-launcher .ga-badge"));
    expect(w.$(".ga-launcher .ga-badge")!.textContent).toBe("1");
    expect(w.$(".ga-launcher")!.getAttribute("aria-describedby")).toBe("ga-unread");
    await until(() => w.$("#ga-unread")!.textContent === IT.personUnread);
    expect(JSON.parse(store.getItem("m-ai-a:wgt_1:handoff")!)).toMatchObject({ c: "conv_1", e: "2", u: 1 });
    w.handle.open();
    expect(w.$(".ga-launcher .ga-badge")).toBeNull();
    expect(w.$(".ga-launcher")!.hasAttribute("aria-describedby")).toBe(false);
    expect(JSON.parse(store.getItem("m-ai-a:wgt_1:handoff")!)).not.toHaveProperty("u");
    await until(() => w.$(".ga-msg-assistant"));
  });

  it("a request for another conversation is not followed, and is forgotten", async () => {
    const store = memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_2", "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", t: Date.now() }) });
    vi.stubGlobal("localStorage", store);
    const w = mount(undefined, {}, undefined, { withLauncher: true });
    await tick(100);
    expect(store.getItem("m-ai-a:wgt_1:handoff")).toBeNull();
    expect(w.sent.some((r) => r.path.endsWith("/events"))).toBe(false);
  });
});

describe("the AI notice", () => {
  const stored = (items: Json[]) => (path: string) => {
    if (path === "/v1/conversations/conv_1/messages") return json({ items, nextCursor: null });
    if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD });
    return undefined;
  };
  const message = (m: Json) => ({ conversationId: "conv_1", citations: [], status: "complete", feedback: null, createdAt: OLD, ...m });

  it("no AI tag in the header, where a person may be answering; the chat is read out as an AI assistant", async () => {
    const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? helpConfig() : path === "/v1/help/collections" ? json({ items: [] }) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-ask"));
    expect(w.$(".ga-header .ga-ai")).toBeNull();
    expect(w.$(".ga-header [data-ai]")).toBeNull();
    expect(w.$(".ga-title-sub")!.hidden).toBe(true); // no subtitle: nothing under the name
    const desc = w.$("#ga-ai")!;
    expect(desc.className).toBe("ga-sr");
    expect(desc.closest(".ga-header")).not.toBeNull();
    expect(desc.textContent).toBe(IT.aiAssistant);
    expect(w.$(".ga-panel")!.getAttribute("aria-describedby")).toBe(desc.id);
  });

  it("a long name wraps; cut at two lines, it is shown whole on hover", async () => {
    const name = "Assistente virtuale del Comune di San Giovanni in Persiceto";
    const w = mount(undefined, {}, (path) =>
      path.endsWith("/config") ? json({ ...config({ subtitle: "Digital City" }), assistant: { ...(config().assistant as Json), name } }) : undefined,
    );
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const title = w.$(".ga-title h2")!;
    expect(title.textContent).toBe(name);
    expect([...w.$(".ga-title-sub")!.children].map((e) => e.className)).toEqual(["ga-subtitle"]);
    expect(w.$(".ga-title-sub")!.hidden).toBe(false);
    const lines = (scroll: number) => Object.defineProperties(title, { scrollHeight: { value: scroll, configurable: true }, clientHeight: { value: 40, configurable: true } });
    lines(60); // a third line cut off
    hover(title);
    expect(title.title).toBe(name);
    lines(40);
    hover(title);
    expect(title.getAttribute("title")).toBeNull();
  });

  it("a subtitle and a person's name under their reply, cut with an ellipsis, are shown whole on hover, only then; the assistant's name is never cut, so has no tooltip", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const team = "Ufficio Relazioni con il Pubblico";
    const w = mount(
      undefined,
      { subtitle: team },
      stored([
        message({ id: "msg_u", role: "user", content: "Orari?" }),
        message({ id: "msg_a", role: "assistant", content: "Dal lunedì al venerdì." }),
        message({ id: "msg_p", role: "assistant", content: "Confermo.", author: { type: "human", name: team } }),
      ]),
    );
    w.handle.open();
    await until(() => w.$(".ga-meta-person b"));
    const assistant = w.$(".ga-msg-assistant:not(.ga-msg-person) .ga-meta b")!;
    for (const e of [w.$(".ga-subtitle")!, w.$(".ga-meta-person b")!, assistant]) {
      expect(e.textContent).toBe(e === assistant ? "Assistente del Comune" : team);
      const width = (scroll: number) => Object.defineProperties(e, { scrollWidth: { value: scroll, configurable: true }, clientWidth: { value: 120, configurable: true } });
      width(120); // it fits: no tooltip
      hover(e);
      expect(e.title).toBe("");
      width(260); // the subtitle and a person's name cut with "…"; the assistant's shows whole or not at all (styles/)
      hover(e);
      expect(e.title).toBe(e === assistant ? "" : team);
    }
    // The name under a message is not read out there (it is read before the message), so neither is its tooltip.
    expect(w.$(".ga-meta-person b")!.closest("[aria-hidden=true]")).not.toBeNull();
    // A person's name stays on the line, cut where it is long, with its dot, about six letters at least (the time goes
    // onto the next line before that); only the assistant's goes as a whole.
    const css = STYLES.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).toContain(".ga-meta-person{flex-direction:row;justify-content:flex-start}");
    expect(css).toContain(".ga-meta-person>.ga-who{flex:1 1 6em;max-width:max-content;min-width:0;margin-bottom:0}");
    expect(css).toContain(".ga-meta-person b{min-width:0;overflow:hidden;text-overflow:ellipsis}");
  });

  it.each([undefined, "institutional", "minimal", "rounded"])("under every message (%s preset): the assistant's name, tag and time, its meaning read out; a person's dot, name and time, never the tag", async (preset) => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const w = mount(
      preset,
      {},
      stored([
        message({ id: "msg_u", role: "user", content: "Orari?" }),
        message({ id: "msg_a", role: "assistant", content: "Dal lunedì al venerdì." }),
        message({ id: "msg_p", role: "assistant", content: "Confermo.", author: { type: "human", name: "Marco" } }),
      ]),
    );
    w.handle.open();
    await until(() => w.$$(".ga-msg-assistant").length === 2);
    const [bot, person] = w.$$(".ga-msg-assistant");
    // "Assistente del Comune · IA · 11:39" under the answer, at the end of its copy and rating row, nothing above it but
    // the name read out.
    expect(bot!.querySelectorAll(".ga-meta")).toHaveLength(1);
    const line = bot!.querySelector(".ga-content + .ga-actions > .ga-meta")!;
    expect(line.querySelector("b")!.textContent).toBe("Assistente del Comune");
    // The name and the dot before the tag as one part, which goes as a whole where the line is short; the tag and the time
    // as another, never split (styles/messages.ts).
    expect([...line.children].map((e) => e.className || e.tagName)).toEqual(["ga-who", "ga-stamp"]);
    expect([...line.querySelector(".ga-stamp")!.children].map((e) => e.className || e.tagName)).toEqual(["ga-ai", "SPAN", "TIME"]);
    expect(line.querySelector(".ga-who")!.textContent).toBe("Assistente del Comune·");
    expect(line.querySelector(".ga-who + .ga-stamp > .ga-ai [aria-hidden=true]")!.textContent).toBe(IT.aiTag);
    expect(line.querySelector(".ga-ai .ga-sr")!.textContent).toBe(IT.aiAssistant);
    expect(line.querySelector("time")!.getAttribute("datetime")).toBe(OLD);
    expect(line.querySelector(".ga-who")!.getAttribute("aria-hidden")).toBe("true"); // already read out before the answer
    expect(bot!.firstElementChild!.className).toBe("ga-sr");
    expect(bot!.firstElementChild!.textContent).toBe("Assistente del Comune:");
    // A person on the team: "● Marco · 11:39" under the reply, never the tag; their name read out first.
    expect(person!.querySelectorAll(".ga-meta")).toHaveLength(1);
    const theirs = person!.querySelector(".ga-content + .ga-meta")!;
    expect(theirs.className).toBe("ga-meta ga-meta-keep ga-meta-person");
    expect([...theirs.children].map((e) => e.className || e.tagName)).toEqual(["ga-who", "ga-stamp"]);
    expect([...theirs.querySelector(".ga-who")!.children].map((e) => e.className || e.tagName)).toEqual(["ga-author-dot", "B"]);
    expect(theirs.querySelector(".ga-who")!.textContent).toBe("Marco·");
    expect([...theirs.querySelector(".ga-stamp")!.children].map((e) => e.tagName)).toEqual(["TIME"]);
    expect(theirs.querySelector(".ga-who")!.getAttribute("aria-hidden")).toBe("true");
    expect(person!.querySelector(".ga-ai")).toBeNull();
    expect(person!.firstElementChild!.textContent).toBe("Marco:");
    // The visitor: their line under their bubble too.
    expect(w.$(".ga-msg-user .ga-bubble + .ga-meta time")).not.toBeNull();
    // The "·" between the tag and the time is not read out (the one after a name is in its part, not read out either).
    const dots = w.$$(".ga-stamp > span:not([class])");
    expect(dots.length).toBeGreaterThan(0);
    for (const dot of dots) expect([dot.textContent, dot.getAttribute("aria-hidden")]).toEqual(["·", "true"]);
  });

  it("the line under an answer comes once, in its place with the icons: none while the answer is written, so it never moves", async () => {
    let push: ((type: string, data: Json) => void) | undefined;
    const w = mount(undefined, {}, (path) => {
      if (path !== "/v1/runs/run_1/events") return undefined;
      let seq = 0;
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start: (c) =>
          void (push = (type, data) => c.enqueue(enc.encode(`id: ${++seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, runId: "run_1", ts: OLD, type, data })}\n\n`))),
      });
      return { ok: true, status: 200, headers: new Headers(), body } as unknown as Response;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => push);
    push!("message.started", { messageId: "msg_a" });
    await until(() => w.$(".ga-msg-assistant"));
    for (const text of ["L'anagrafe ", "è aperta ", "dalle 9."]) {
      push!("message.delta", { messageId: "msg_a", text });
      await until(() => w.$(".ga-msg-assistant .ga-content")!.textContent!.includes(text.trim()));
      expect(w.$(".ga-msg-assistant .ga-meta")).toBeNull();
    }
    const content = "L'anagrafe è aperta dalle 9.";
    push!("message.completed", { message: { id: "msg_a", conversationId: "conv_1", role: "assistant", content, citations: [], status: "complete", feedback: null, createdAt: OLD } });
    push!("run.completed", { usage: null });
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(w.$$(".ga-msg-assistant .ga-meta")).toHaveLength(1);
    expect(w.$(".ga-msg-assistant .ga-actions > .ga-icon-btn + .ga-meta:last-child")!.textContent).toContain("Assistente del Comune");
  });

  it("an answer made of passages only says so after a reload too", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const cited = [{ index: 1, documentId: "d1", title: "Orari", url: null, snippet: "" }];
    const w = mount(undefined, {}, stored([message({ id: "msg_u", role: "user", content: "Orari?" }), message({ id: "msg_a", role: "assistant", content: "«Testo.» [1]", citations: cited, mode: "quotes_fallback" })]));
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant .ga-note"));
    expect(w.$(".ga-msg-assistant .ga-note")!.textContent).toBe(IT.quotesOnly);
  });

  it("a request for a person with no answer text shows its notice only: no empty box, no copy or rating", async () => {
    const empty = message({ id: "msg_a", role: "assistant", content: "" });
    const w = mount(undefined, {}, (path) => {
      if (path === "/v1/runs/run_1/events")
        return sse([
          ["message.started", { messageId: "msg_a" }],
          ["handoff.requested", { message: "Un operatore ti risponderà qui.", url: null }],
          ["message.completed", { message: empty }],
          ["run.completed", { usage: null }],
        ]);
      if (path === "/v1/conversations/conv_1/events") return conversationEvents([]);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-handoff") && !w.$(".ga-msg-assistant .ga-dots"));
    const answer = w.$(".ga-msg-assistant")!;
    expect([...answer.children].map((e) => e.className)).toEqual(["ga-handoff"]);
    expect(answer.querySelector(".ga-actions, .ga-content, .ga-rate")).toBeNull();
  });

  it("a confirmation with a line in the visitor's language before the team's message: the line small and apart, each part in its language (1.0.46)", async () => {
    const lead = "你的请求已转交给工作人员。以下是工作人员的留言（原文）：";
    const text = "Compila il modulo al link qui sotto.\nNon rispondiamo in chat.";
    const confirmation = `${lead}\n${text}`;
    const boxFor = async (data: Json) => {
      const w = mount(undefined, {}, (path) => {
        if (path === "/v1/runs/run_1/events")
          return sse([
            ["message.started", { messageId: "msg_a" }],
            ["handoff.requested", data],
            ["message.completed", { message: message({ id: "msg_a", role: "assistant", content: "" }) }],
            ["run.completed", { usage: null }],
          ]);
        if (path === "/v1/conversations/conv_1/events") return conversationEvents([]);
        return undefined;
      });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => w.$(".ga-msg-assistant .ga-handoff") && !w.$(".ga-msg-assistant .ga-dots"));
      const box = w.$(".ga-msg-assistant .ga-handoff")!;
      return { box, parts: [...box.querySelectorAll(":scope > span")].map((e) => [e.className, e.getAttribute("lang"), e.textContent]) };
    };
    const url = "https://www.comune.example.com/modulo";
    const { box, parts } = await boxFor({ message: confirmation, url, lang: "it", lead: { text: lead, lang: "zh" } });
    // The line in the visitor's language, then the team's text as written, its own line breaks kept; the link after them.
    expect(parts).toEqual([
      ["ga-handoff-lead", "zh", lead],
      ["", "it", text],
    ]);
    expect(STYLES).toContain(".ga-handoff>span{white-space:pre-line}");
    expect(STYLES).toContain(".ga-handoff>.ga-handoff-lead{color:var(--ga-muted);font-size:var(--ga-fs-xs)");
    expect(box.querySelector("a")!.getAttribute("href")).toBe(url);
    // From an older server (no parts), or parts that do not match the message: the message as one text.
    expect((await boxFor({ message: confirmation, url })).parts).toEqual([["", null, confirmation]]);
    expect((await boxFor({ message: confirmation, url, lang: "it", lead: { text: "Altro", lang: "zh" } })).parts).toEqual([["", "it", confirmation]]);
    // A text in one language only: its language on it.
    expect((await boxFor({ message: text, url, lang: "it" })).parts).toEqual([["", "it", text]]);
  });

  it("a confirmation in parts asked for with the button: read out as the box shows it, each part in its language (1.0.46)", async () => {
    const lead = "你的请求已转交给工作人员。以下是工作人员的留言（原文）：";
    const text = "Compila il modulo al link qui sotto.";
    const w = mount(undefined, {}, (path, method) => {
      if (path.endsWith("/config")) return json({ ...config(), handoff: { enabled: true, url: null, label: null } });
      if (path === "/v1/conversations/conv_1/handoff" && method === "POST")
        return json({ message: `${lead}\n${text}`, url: null, lang: "it", lead: { text: lead, lang: "zh" }, requestedAt: OLD });
      if (path === "/v1/conversations/conv_1/events") return conversationEvents([]);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
    const live = w.$(".ga-sr[aria-live=polite]")!;
    await until(() => live.querySelector("span"));
    expect([...live.querySelectorAll("span")].map((s) => [s.getAttribute("lang"), s.textContent])).toEqual([
      ["zh", `${lead} `],
      ["it", `${text} `],
      // Then that the visitor waits, as the strip says (1.0.47), in the request's language once its texts are here (1.0.54):
      // here the interface's, marked as such.
      ["it", `${IT.handoffWaiting}. `],
    ]);
  });

  it("an answer that repeats the handoff message shows it once, with nothing to rate when that is all it says", async () => {
    const said = "Ho inoltrato la tua richiesta a un operatore. Ti risponderemo il prima possibile.";
    const answerTo = async (content: string, url: string | null) => {
      const w = mount(undefined, {}, (path) => {
        if (path === "/v1/runs/run_1/events")
          return sse([
            ["message.started", { messageId: "msg_a" }],
            ["tool.started", { callId: "c1", name: "handoff_to_human", title: "Contacting the team" }],
            ["tool.completed", { callId: "c1", name: "handoff_to_human", isError: false }],
            ["handoff.requested", { message: said, url }],
            ["message.delta", { messageId: "msg_a", text: content }],
            ["message.completed", { message: message({ id: "msg_a", role: "assistant", content }) }],
            ["run.completed", { usage: null }],
          ]);
        if (path === "/v1/conversations/conv_1/events") return conversationEvents([]);
        return undefined;
      });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => w.$(".ga-msg-assistant .ga-meta") && !w.$(".ga-msg-assistant .ga-dots"));
      const answer = w.$(".ga-msg-assistant")!;
      w.handle.destroy();
      return answer;
    };
    const text = (e: Element) => e.textContent!.replace(/\s+/g, " ");
    const times = (e: Element, s: string) => text(e).split(s).length - 1;

    // Only the message, in other punctuation and case: once, in the answer; no box, no rating.
    let answer = await answerTo("ho inoltrato la tua richiesta a un operatore: ti risponderemo il prima possibile!", null);
    expect(times(answer, "inoltrato")).toBe(1);
    expect(answer.querySelector(".ga-handoff, .ga-actions")).toBeNull();
    // With a link: the box keeps the link only.
    answer = await answerTo(said, "https://example.com/contact");
    expect(times(answer, "inoltrato")).toBe(1);
    expect(answer.querySelector(".ga-handoff a")!.getAttribute("href")).toBe("https://example.com/contact");
    expect([...answer.querySelector(".ga-handoff")!.children].map((e) => e.tagName)).toEqual(["A"]);
    expect(answer.querySelector(".ga-actions")).toBeNull();
    // More than the message: shown once, and the answer can be rated.
    answer = await answerTo(`Certo. ${said} Nel frattempo puoi scrivere a info@example.com.`, null);
    expect(times(answer, "inoltrato")).toBe(1);
    expect(answer.querySelector(".ga-handoff")).toBeNull();
    expect(answer.querySelector(".ga-actions")).not.toBeNull();
    // Another text: the box shows the message, as before.
    answer = await answerTo("Va bene, ti metto in contatto con una persona.", null);
    expect(answer.querySelector(".ga-handoff")!.textContent).toBe(said);
    expect(answer.querySelector(".ga-actions")).not.toBeNull();
  });
});

describe("review fixes", () => {
  it("with the help center tabs, an answer still being written after a reload shows in the chat with its history", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Orari?", citations: [], status: "complete", feedback: null, createdAt: OLD };
    const writing = { ...question, id: "msg_a", role: "assistant", content: "", status: "streaming", runId: "run_1" };
    const w = mount(undefined, {}, (path) => {
      if (path.endsWith("/config")) return helpConfig();
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [question, writing], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, activeRunId: "run_1" });
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(w.$$(".ga-msg").map((m) => m.className)).toEqual(["ga-msg ga-msg-user", "ga-msg ga-msg-assistant"]);
    expect(w.$(".ga-msg-assistant .ga-content")!.textContent).toContain("L'anagrafe è aperta");
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    expect(w.$("[data-role=back]")!.hidden).toBe(false); // back to Home and its tabs
  });

  it("the AI tag cannot be renamed or blanked by the page's own texts; other texts can", async () => {
    const w = mount(undefined, {}, undefined, { strings: { aiTag: "Staff", aiAssistant: "​", newChat: "Ricomincia" } });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$("#ga-ai")!.textContent).toBe(IT.aiAssistant);
    expect(w.$$(".ga-menu-item span").map((s) => s.textContent)).toContain("Ricomincia");
    // The tag under an answer too.
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(w.$(".ga-msg-assistant .ga-meta .ga-ai [aria-hidden]")!.textContent).toBe(IT.aiTag);
    expect(w.$(".ga-msg-assistant .ga-meta .ga-ai .ga-sr")!.textContent).toBe(IT.aiAssistant);
  });

  it("signing out after a refused token (open widget) leaves nothing to the next visitor", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const key = (k: string) => `m-ai-a:wgt_1:${k}`;
    const w = mount(undefined, {}, (path, _m, body) =>
      path === "/v1/sessions" && (body as { userToken?: string }).userToken ? json({ error: { code: "unauthorized", message: "invalid user token" } }, 401) : undefined,
    );
    w.handle.identify(() => "bad-token");
    await ask(w);
    const anon = store.getItem(key("anon"));
    expect(store.getItem(key("conversation"))).toBe("conv_1");
    w.handle.identify(null);
    expect(store.getItem(key("conversation"))).toBeNull();
    expect(store.getItem(key("session"))).toBeNull();
    expect(store.getItem(key("anon"))).not.toBe(anon);
    expect(w.$(".ga-msg")).toBeNull();
    warn.mockRestore();
  });
});

describe("one browser, several people, and requests kept for the next pages", () => {
  const key = (k: string) => `m-ai-a:wgt_1:${k}`;
  const question = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Orari?", citations: [], status: "complete", feedback: null, createdAt: OLD };
  const session = (body: unknown) => {
    const b = body as { userToken?: string; anonymousId?: string };
    const subject = b.userToken ? { id: `user:${b.userToken}`, kind: "user", name: "Maria" } : { id: `anon:${b.anonymousId}`, kind: "anonymous", name: null };
    return json({ token: "tok", expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject });
  };
  /** A stream that stays open after `text` (the position, events). */
  const open = (text: string) =>
    ({ ok: true, status: 200, headers: new Headers(), body: new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode(text)) }) }) as unknown as Response;
  const events = (w: ReturnType<typeof mount>) => w.sent.filter((r) => r.path === "/v1/conversations/conv_1/events");
  /** Where a conversation's stream starts (no event yet), as the server sends it first. */
  const POSITION = ": ready\nid: 4\n\n";

  it("the next visitor, on a page that identifies nobody, gets nothing of a signed-in user who left without signing out; their question asked meanwhile goes", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    let created = 0;
    const people: Route = (path, method, body) => {
      if (path === "/v1/sessions" && method === "POST") return session(body);
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [question], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD });
      if (path === "/v1/conversations" && method === "POST" && created++) return json({ id: "conv_2", title: null, createdAt: OLD, updatedAt: OLD });
      if (path === "/v1/conversations/conv_2/runs")
        return json({ run: { id: "run_1", conversationId: "conv_2", status: "running", createdAt: OLD }, userMessage: { ...question, conversationId: "conv_2", content: (body as { content: string }).content } });
      return undefined;
    };
    const first = mount(undefined, {}, people);
    first.handle.identify(() => "maria");
    await ask(first);
    expect(store.getItem(key("conversation"))).toBe("conv_1");
    // Maria's page is gone (a new page load): her widget sends nothing more.
    first.handle.destroy();
    document.body.innerHTML = "";
    const next = mount(undefined, {}, people);
    next.handle.open();
    await until(() => next.$(".ga-input"));
    await tick(1000);
    expect(next.sent.some((r) => r.path === "/v1/sessions")).toBe(false); // still waiting for a late identify()
    const input = next.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Orari?";
    input.dispatchEvent(new Event("input"));
    next.$<HTMLButtonElement>(".ga-send")!.click();
    // No identify() comes: the question goes as an anonymous visitor's, into a new conversation.
    await until(() => next.$(".ga-msg-assistant .ga-actions"), IDENTIFY_GRACE_MS + 5000);
    expect(next.sent.filter((r) => r.path.startsWith("/v1/conversations/conv_1")).map((r) => r.path)).toEqual([]);
    expect(next.root.querySelectorAll(".ga-msg-user").length).toBe(1);
    expect(store.getItem(key("conversation"))).toBe("conv_2");
    const started = next.sent.filter((r) => r.path === "/v1/sessions");
    expect(started).toHaveLength(1);
    expect(started[0]!.body).toMatchObject({ anonymousId: store.getItem(key("anon")) });
  }, 15_000);

  it("a page that signs the user in a moment after it loaded shows their conversation, also when it opens at once", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    const people: Route = (path, method, body) => {
      if (path === "/v1/sessions" && method === "POST") return session(body);
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [question], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD });
      return undefined;
    };
    const first = mount(undefined, {}, people);
    first.handle.identify(() => "maria");
    await ask(first);
    first.handle.destroy(); // a new page load
    document.body.innerHTML = "";
    const next = mount(undefined, {}, people);
    next.handle.open(); // data-open, inline
    await tick(300);
    next.handle.identify(() => "maria");
    await until(() => next.$(".ga-msg-user"));
    expect(next.$(".ga-msg-user")!.textContent).toContain("Orari?");
    expect(next.sent.filter((r) => r.path === "/v1/sessions").map((r) => r.body)).toEqual([expect.objectContaining({ userToken: "maria" })]);
    expect(store.getItem(key("conversation"))).toBe("conv_1");
  });

  it("another user signs in on a page with a request kept: no badge from it, ever", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    let started = (_: Response) => {};
    const route: Route = (path, method, body) => {
      if (path === "/v1/sessions" && method === "POST" && (body as { userToken?: string }).userToken === "luca") return new Promise<Response>((r) => (started = r));
      if (path === "/v1/sessions" && method === "POST") return session(body);
      return path === "/v1/conversations/conv_1/events" ? open(POSITION) : undefined;
    };
    const first = mount(undefined, {}, route);
    first.handle.identify(() => "maria");
    await ask(first);
    first.handle.destroy(); // a new page load
    document.body.innerHTML = "";
    store.setItem(key("handoff"), JSON.stringify({ c: "conv_1", u: 2, t: Date.now() }));
    const w = mount(undefined, {}, route, { withLauncher: true });
    w.handle.identify(() => "luca");
    await until(() => w.sent.some((r) => r.path === "/v1/sessions"));
    await tick(100);
    expect(w.$(".ga-launcher .ga-badge")).toBeNull(); // the session does not say whose it is yet
    started(session({ userToken: "luca" }));
    await tick(150);
    expect(w.$(".ga-launcher .ga-badge")).toBeNull();
    expect(store.getItem(key("handoff"))).toBeNull();
    expect(events(w)).toEqual([]);
  });

  it("signed-in users only: a request kept from an earlier page waits for identify(), then its badge and following go on", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    const route = (path: string, method: string, body?: unknown) =>
      path === "/v1/sessions" && method === "POST" && (body as { userToken?: string }).userToken
        ? session(body)
        : path === "/v1/conversations/conv_1/events"
          ? open(POSITION)
          : signedIn()(path, method, body);
    // An earlier page of the same user: signed in; a request for a person, one reply not read yet.
    const earlier = mount(undefined, {}, route);
    earlier.handle.identify(() => "maria");
    earlier.handle.open();
    await until(() => earlier.$(".ga-suggestion"));
    earlier.handle.destroy(); // a new page load
    document.body.innerHTML = "";
    store.setItem(key("conversation"), "conv_1");
    store.setItem(key("handoff"), JSON.stringify({ c: "conv_1", u: 1, t: Date.now() }));
    // This page signs the user in a moment after it loaded.
    const w = mount(undefined, {}, route, { withLauncher: true });
    await tick(150);
    expect(events(w)).toEqual([]);
    expect(store.getItem(key("handoff"))).not.toBeNull();
    w.handle.identify(() => "maria");
    await until(() => events(w).length === 1);
    await until(() => w.$(".ga-launcher .ga-badge"));
    expect(JSON.parse(store.getItem(key("handoff"))!)).toMatchObject({ c: "conv_1", u: 1 });
  });

  it("a request kept from an earlier page is forgotten when the server says its conversation is gone or not this visitor's; not for a sign-in", async () => {
    const refusals: [Response, boolean][] = [
      [json({ error: { code: "not_found", message: "no" } }, 404), false],
      [json({ error: { code: "forbidden", message: "no" } }, 403), false],
      [json({ error: { code: "sign_in_required", message: "sign in" } }, 403), true],
    ];
    for (const [refusal, keptAfter] of refusals) {
      const store = memoryStorage({ [key("conversation")]: "conv_1", [key("handoff")]: JSON.stringify({ c: "conv_1", t: Date.now() }) });
      vi.stubGlobal("localStorage", store);
      const w = mount(undefined, {}, (path) => (path === "/v1/conversations/conv_1/events" ? refusal : undefined), { withLauncher: true });
      await until(() => events(w).length === 1);
      await tick(50);
      expect(store.getItem(key("handoff")) !== null, refusal.status + String(keptAfter)).toBe(keptAfter);
      document.body.innerHTML = "";
    }
  });

  it("identify() again for the same user (a new token function, e.g. a refreshed token): the chat and the request for a person stay", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    const w = mount(undefined, {}, (path, method, body) => (path === "/v1/sessions" && method === "POST" ? session(body) : undefined));
    w.handle.identify(() => "maria");
    await ask(w);
    store.setItem(key("handoff"), JSON.stringify({ c: "conv_1", t: Date.now() }));
    w.handle.identify(() => "maria");
    await until(() => sessions(w).length === 2); // checked at once: the same user
    await tick(100);
    expect(store.getItem(key("conversation"))).toBe("conv_1");
    expect(store.getItem(key("handoff"))).not.toBeNull();
    expect(w.root.querySelectorAll(".ga-msg").length).toBe(2);
  });

  it("another user identified with a new token function while an answer is written: nothing of the first one stays", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    const started = JSON.stringify({ seq: 1, runId: "run_1", ts: OLD, type: "message.started", data: { messageId: "msg_a" } });
    const w = mount(undefined, {}, (path, method, body) => {
      if (path === "/v1/sessions" && method === "POST") return session(body);
      return path === "/v1/runs/run_1/events" ? open("id: 1\nevent: message.started\ndata: " + started + "\n\n") : undefined;
    });
    w.handle.identify(() => "maria");
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.sent.some((r) => r.path === "/v1/runs/run_1/events"));
    store.setItem(key("handoff"), JSON.stringify({ c: "conv_1", t: Date.now() }));
    w.handle.identify(() => "luca");
    await until(() => !w.$(".ga-msg"));
    expect(sessions(w).at(-1)!.body).toMatchObject({ userToken: "luca" });
    expect(store.getItem(key("conversation"))).toBeNull();
    expect(store.getItem(key("handoff"))).toBeNull();
  });

  it("another user identified while the first one's question is being sent: it does not go on as theirs", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    let created = (_: Response) => {};
    const w = mount(undefined, {}, (path, method, body) => {
      if (path === "/v1/sessions" && method === "POST") return session(body);
      return path === "/v1/conversations/conv_1/runs" ? new Promise<Response>((r) => (created = r)) : undefined;
    });
    w.handle.identify(() => "maria");
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.sent.some((r) => r.path === "/v1/conversations/conv_1/runs"));
    w.handle.identify(() => "luca");
    await until(() => !w.$(".ga-msg"));
    created(json({ run: { id: "run_1", conversationId: "conv_1", status: "running", createdAt: OLD }, userMessage: { ...question, content: "Q" } }));
    await until(() => w.sent.some((r) => r.path === "/v1/runs/run_1/cancel")); // the first user's run is stopped
    expect(w.$(".ga-msg")).toBeNull();
    expect(w.sent.filter((r) => r.path === "/v1/conversations" && r.method === "POST")).toHaveLength(1);
  });

  it("page views do not keep a request alive: its day counts from the last message or change", async () => {
    const t = Date.now() - 23 * 3600_000;
    const store = memoryStorage({ [key("conversation")]: "conv_1", [key("handoff")]: JSON.stringify({ c: "conv_1", e: "3", u: 2, t }) });
    vi.stubGlobal("localStorage", store);
    const w = mount(undefined, {}, (path) => (path === "/v1/conversations/conv_1/events" ? open(POSITION) : undefined), { withLauncher: true });
    await until(() => w.$(".ga-launcher .ga-badge"));
    await until(() => JSON.parse(store.getItem(key("handoff"))!).e === "4");
    expect(JSON.parse(store.getItem(key("handoff"))!)).toEqual({ c: "conv_1", e: "4", u: 2, t });
  });

  it("a request kept from an earlier page: the badge and following go on after a network error at load", async () => {
    const store = memoryStorage({ [key("conversation")]: "conv_1", [key("handoff")]: JSON.stringify({ c: "conv_1", u: 2, t: Date.now() }) });
    vi.stubGlobal("localStorage", store);
    let tries = 0;
    const w = mount(
      undefined,
      {},
      (path, method) => {
        if (path === "/v1/sessions" && method === "POST" && !tries++) return Promise.reject(new TypeError("Failed to fetch"));
        return path === "/v1/conversations/conv_1/events" ? open(POSITION) : undefined;
      },
      { withLauncher: true },
    );
    await until(() => w.$(".ga-launcher .ga-badge")?.textContent === "2", 5000);
    expect(events(w)).toHaveLength(1);
    expect(store.getItem(key("handoff"))).not.toBeNull();
  });

  it("a request kept from an earlier page stays when the server refuses the page itself (origin), not the conversation", async () => {
    const store = memoryStorage({ [key("conversation")]: "conv_1", [key("handoff")]: JSON.stringify({ c: "conv_1", u: 1, t: Date.now() }) });
    vi.stubGlobal("localStorage", store);
    const w = mount(undefined, {}, (path, method) => (path === "/v1/sessions" && method === "POST" ? json({ error: { code: "origin_not_allowed", message: "no" } }, 403) : undefined), {
      withLauncher: true,
    });
    await until(() => w.sent.some((r) => r.path === "/v1/sessions"));
    await tick(300);
    expect(store.getItem(key("handoff"))).not.toBeNull();
  });

  it("a reply from the team while the panel is closed keeps the request for another day", async () => {
    const t = Date.now() - 23 * 3600_000;
    const store = memoryStorage({ [key("conversation")]: "conv_1", [key("handoff")]: JSON.stringify({ c: "conv_1", e: "4", u: 2, t }) });
    vi.stubGlobal("localStorage", store);
    const reply = { id: "msg_h", conversationId: "conv_1", role: "assistant", content: "Buongiorno", citations: [], status: "complete", feedback: null, createdAt: OLD, author: { type: "human", name: "Maria" } };
    const event = `id: 5
data: ${JSON.stringify({ id: 5, conversationId: "conv_1", ts: OLD, type: "message.created", data: { message: reply } })}

`;
    const w = mount(undefined, {}, (path) => (path === "/v1/conversations/conv_1/events" ? open(event) : undefined), { withLauncher: true });
    await until(() => w.$(".ga-launcher .ga-badge")?.textContent === "3");
    await until(() => JSON.parse(store.getItem(key("handoff"))!).e === "5");
    expect(JSON.parse(store.getItem(key("handoff"))!).t).toBeGreaterThan(Date.now() - 60_000);
  });
});

/**
 * The font size that wins for `selector` (same specificity: the last rule in the sheet), with the media
 * queries `active` says apply. A small cascade: the test DOM does not compute styles.
 */
function winningFontSize(css: string, selector: string, active: (media: string) => boolean): string | null {
  let size: string | null = null;
  const re = /@media([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}@]+)\{([^{}]*)\}/g;
  const apply = (sel: string, body: string) => {
    if (!sel.split(",").some((s) => s.trim() === selector)) return;
    for (const d of body.split(";")) {
      const [prop, ...rest] = d.split(":");
      const value = rest.join(":").trim();
      if (prop?.trim() === "font-size") size = value;
      else if (prop?.trim() === "font") size = value === "inherit" ? "inherit" : (/(\S+)\//.exec(value)?.[1] ?? value);
    }
  };
  for (const m of css.matchAll(re)) {
    if (m[3] !== undefined) apply(m[3], m[4]!);
    else if (active(m[1]!)) for (const r of m[2]!.matchAll(/([^{}]+)\{([^{}]*)\}/g)) apply(r[1]!, r[2]!);
  }
  return size;
}

/** The value of `prop` that wins for `selector` (exact, within a selector list), base rules and the active media in source order. */
function winningValue(css: string, selector: string, prop: string, active: (media: string) => boolean): string | null {
  let value: string | null = null;
  const re = /@media([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}@]+)\{([^{}]*)\}/g;
  const apply = (sel: string, body: string) => {
    if (!sel.split(",").some((s) => s.trim() === selector)) return;
    for (const d of body.split(";")) {
      const [p, ...rest] = d.split(":");
      if (p?.trim() === prop) value = rest.join(":").trim();
    }
  };
  for (const m of css.matchAll(re)) {
    if (m[3] !== undefined) apply(m[3], m[4]!);
    else if (active(m[1]!)) for (const r of m[2]!.matchAll(/([^{}]+)\{([^{}]*)\}/g)) apply(r[1]!, r[2]!);
  }
  return value;
}

describe("phones", () => {
  it("the dictation bar's buttons and the tray's retry are 44px targets on touch and small screens (1.0.50)", () => {
    const phone = (media: string) => /pointer:\s*coarse|max-width:\s*640px/.test(media);
    expect(winningValue(STYLES, ".ga-dictation .ga-icon-btn", "width", phone)).toBe("44px");
    expect(winningValue(STYLES, ".ga-dictation .ga-icon-btn", "height", phone)).toBe("44px");
    expect(winningValue(STYLES, ".ga-tray-retry", "min-height", phone)).toBe("44px");
    // Its own height: no negative margin lets the line squeeze the target under its neighbours.
    expect(winningValue(STYLES, ".ga-tray-retry", "margin-block", phone)).toBe("0");
    // A pointer keeps the compact bar.
    expect(winningValue(STYLES, ".ga-dictation .ga-icon-btn", "width", () => false)).toBe("40px");
  });

  it("a quick reply shows its hover only where there is a pointer that hovers: a tap leaves none behind (1.0.50)", () => {
    // Every :hover of a quick reply, and the media around it.
    const outside = [...STYLES.matchAll(/@media([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}@]+)\{[^{}]*\}/g)].flatMap((m) =>
      m[3] !== undefined ? (/\.ga-suggestion:hover/.test(m[3]) ? [m[3].trim()] : []) : /hover:\s*hover/.test(m[1]!) ? [] : [...m[2]!.matchAll(/([^{}]+)\{/g)].map((r) => r[1]!.trim()).filter((sel) => /\.ga-suggestion:hover/.test(sel)),
    );
    expect(outside).toEqual([]);
    expect(STYLES).toContain(":host .ga-start .ga-suggestion:hover{");
  });

  it("the question box and the help search are at least 16px on touch and small screens (no zoom); desktop keeps the theme size", () => {
    const phone = (media: string) => /pointer:\s*coarse|max-width:\s*640px/.test(media);
    for (const field of [".ga-input", ".ga-search-input"]) {
      expect(winningFontSize(STYLES, field, phone), field).toBe("max(16px,1em)");
      expect(winningFontSize(STYLES, field, () => false), field).toBe("inherit");
    }
    // The bug this guards against: the same rule before the one that resets the font loses.
    // The rule found by what it sets, wherever it is among the other rules for touch screens.
    const rule = STYLES.match(/@media \(pointer:coarse\)[^{]*\{[^}]*\}\}/g)!.find((r) => /\.ga-input[,{]/.test(r))!;
    expect(rule).toContain("font-size");
    expect(winningFontSize(rule + STYLES.replace(rule, ""), ".ga-input", phone)).toBe("inherit");
  });

  it("full screen and short of room, the message box keeps one line of its own text at any size: no fixed 36 px (1.0.55)", () => {
    // 1.5em of line and 12px of padding: 55.5px at 200 % text, where 36px cut the line being written.
    const floor = "calc(1.5em + 12px)";
    expect(STYLES.match(/\.ga-panel:not\(\.ga-inline\) \.ga-input\{max-height:([^;}]*)/)?.[1]).toBe(`max(${floor},min(150px,calc(var(--ga-vv-height,var(--ga-vh)) - 160px)))`);
    expect(STYLES.match(/\.ga-panel\.ga-short:not\(\.ga-inline\) \.ga-input\{max-height:([^;}]*)/)?.[1]).toBe(`max(${floor},calc(var(--ga-vv-height,var(--ga-vh)) - 180px))`);
    expect(STYLES).not.toMatch(/\.ga-input\{max-height:max\(36px/);
  });

  it("the footer's sizes are measured in the next frame, not in the observer, so the host page logs no ResizeObserver loop (1.0.55)", async () => {
    // Observers as the browser has them, called here by hand.
    const observers: { call: () => void; targets: Element[] }[] = [];
    const Real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      targets: Element[] = [];
      constructor(cb: ResizeObserverCallback) {
        observers.push({ call: () => cb([], this as never), targets: this.targets });
      }
      observe(el: Element) {
        this.targets.push(el);
      }
      unobserve() {}
      disconnect() {}
    } as never;
    try {
      const w = mount(undefined);
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      const footer = w.$(".ga-footer")!;
      const panel = w.$(".ga-panel")!;
      const watching = observers.filter((o) => o.targets.includes(footer));
      expect(watching.length).toBeGreaterThan(0);
      const before = [footer.getAttribute("style"), footer.className, panel.className];
      for (const o of watching) o.call();
      // Nothing written while the observer is delivering.
      expect([footer.getAttribute("style"), footer.className, panel.className]).toEqual(before);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      expect(footer.style.getPropertyValue("--ga-footer-min")).toMatch(/px$/);
    } finally {
      globalThis.ResizeObserver = Real;
    }
  });

  it("a conversation read to its very end stays there when the view gets shorter (the AI notice back under the box), not one scrolled up (1.0.55)", async () => {
    const observers: { call: () => void; targets: Element[] }[] = [];
    const Real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      targets: Element[] = [];
      constructor(cb: ResizeObserverCallback) {
        observers.push({ call: () => cb([], this as never), targets: this.targets });
      }
      observe(el: Element) {
        this.targets.push(el);
      }
      unobserve() {}
      disconnect() {}
    } as never;
    try {
      const w = mount(undefined);
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      const body = w.$(".ga-body")!;
      // A conversation 1,000 px long in a view 300 px high.
      let high = 300;
      let top = 700;
      Object.defineProperty(body, "scrollHeight", { value: 1000, configurable: true });
      Object.defineProperty(body, "clientHeight", { get: () => high, configurable: true });
      Object.defineProperty(body, "scrollTop", { get: () => top, set: (v: number) => (top = Math.min(v, 1000 - high)), configurable: true });
      const resized = () => observers.filter((o) => o.targets.includes(body)).forEach((o) => o.call());
      resized();
      // At its end, the view 23 px shorter: the end in view again.
      high = 277;
      resized();
      expect(top).toBe(723);
      // Scrolled up by the visitor, shorter again: where they are.
      top = 500;
      high = 254;
      resized();
      expect(top).toBe(500);
    } finally {
      globalThis.ResizeObserver = Real;
    }
  });
});

describe("a paused widget (1.0.45)", () => {
  /** The settings say paused (`mode`), or not (null), as `state.paused` says when they are read. */
  const pausedConfig =
    (state: { paused: string | null }, theme: Json = {}): Route =>
    (path) =>
      path.endsWith("/config") ? json({ ...config(theme), paused: state.paused && { mode: state.paused } }) : undefined;
  const refusedAsk = (path: string, method: string) =>
    (path === "/v1/conversations" || path.endsWith("/runs")) && method === "POST" ? json({ error: { code: "widget_paused", message: "paused" } }, 403) : undefined;
  /** Requests other than the settings and the interface texts. */
  const apiCalls = (w: ReturnType<typeof mount>) => w.sent.filter((r) => r.method !== "GET" || (r.path !== "/v1/widgets/wgt_1/config" && !r.path.startsWith("/widget/i18n/")));

  it("opens on the paused screen: the text, the widget's notice and links, nothing to ask, nothing asked", async () => {
    const w = mount(undefined, {}, pausedConfig({ paused: "notice" }, { notice: "Servizio sospeso per manutenzione fino alle 18." }));
    w.handle.open();
    await until(() => w.$(".ga-paused"));
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.paused);
    expect(w.$(".ga-paused .ga-notice-text")!.textContent).toBe("Servizio sospeso per manutenzione fino alle 18.");
    expect(w.$$(".ga-paused .ga-link-card b").map((b) => b.textContent)).toEqual(["Segnala un disservizio", "Paga online"]);
    expect(w.$(".ga-paused .ga-section-title")!.textContent).toBe(IT.servicesTitle);
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(w.$("[data-role=back]")!.hidden).toBe(true);
    expect(w.$(".ga-suggestion")).toBeNull();
    // A question from the page asks nothing either.
    w.handle.ask("Orari dell'anagrafe");
    await tick(100);
    expect(w.$(".ga-paused")).not.toBeNull();
    expect(apiCalls(w)).toEqual([]);
    expect(w.events.some(([e]) => e === "error")).toBe(false);
  });

  it("without a notice or links: only the text, in the middle; the same with the chat hidden (opened from the page)", async () => {
    const w = mount(undefined, {}, pausedConfig({ paused: "hide" }, { links: [] }));
    w.handle.open();
    await until(() => w.$("#ga-paused-text"));
    expect(w.$(".ga-paused")).toBeNull();
    expect(w.$(".ga-body > .ga-signin")).not.toBeNull();
    expect(w.$(".ga-footer")!.hidden).toBe(true);
  });

  it("a desktop open focuses the paused text, before the notice's links, also when the settings are already read", async () => {
    const w = mount(undefined, {}, pausedConfig({ paused: "notice" }));
    w.handle.open();
    await until(() => w.$(".ga-paused .ga-link-card"));
    await tick();
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
    // Opened again: the settings are there at once, so the screen is drawn before the focus moves.
    w.handle.close();
    w.handle.open();
    await tick(50);
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
    // Said at the opening by the panel itself: nothing announced on top.
    expect(w.$(".ga-sr[aria-live=polite]")!.textContent).toBe("");
  });

  it("refused while the visitor types: the focus moves from the input to the paused text, which is announced", async () => {
    const w = mount(undefined, {}, (path, method) => pausedConfig({ paused: null })(path, method) ?? refusedAsk(path, method));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.focus();
    input.value = "Orari?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$("#ga-paused-text"));
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
    await until(() => w.$(".ga-sr[aria-live=polite]")!.textContent === IT.paused);
  });

  it("a question the server refuses stays in view as not sent, the paused text under it; resumed, the next open shows the chat with it in the box", async () => {
    const state = { paused: null as string | null, refuse: true };
    const w = mount(undefined, {}, (path, method) => pausedConfig(state)(path, method) ?? (state.refuse ? refusedAsk(path, method) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    // As a browser lays it out: a hidden box has no height to read.
    const box = w.$<HTMLTextAreaElement>(".ga-input")!;
    Object.defineProperty(box, "scrollHeight", { configurable: true, get: () => (w.$(".ga-footer")!.hidden ? 0 : 48) });
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$("#ga-paused-text"));
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.paused);
    // The question stays, marked as not sent (no time: it was not sent); the paused text, notice and links under it.
    const unsent = () => w.$$(".ga-msg-user").map((m) => [m.querySelector(".ga-bubble")!.textContent, m.querySelector(".ga-meta")!.textContent]);
    expect(unsent()).toEqual([["Orari dell'anagrafe", IT.notSent]]);
    expect(w.$(".ga-msg-user time")).toBeNull();
    expect(w.$$(".ga-msg")).toHaveLength(1);
    expect(w.$(".ga-body")!.lastElementChild!.className).toBe("ga-paused-under");
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.value).toBe("Orari dell'anagrafe");
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(box.style.height).not.toBe("0px");
    expect(w.events.some(([e]) => e === "error")).toBe(false);
    // Closed and opened again within the minute the settings are cached for: still the paused screen, nothing read.
    const reads = w.sent.filter((r) => r.path.endsWith("/config")).length;
    w.handle.close();
    w.handle.open();
    await tick(100);
    expect(w.$("#ga-paused-text")).not.toBeNull();
    expect(w.sent.filter((r) => r.path.endsWith("/config")).length).toBe(reads);
    // Resumed: a minute later the settings are read again at the next open, and the chat is back with the question.
    w.handle.close();
    state.refuse = false;
    const now = Date.now.bind(Date);
    const later = vi.spyOn(Date, "now").mockImplementation(() => now() + 61_000);
    w.handle.open();
    await until(() => !w.$("#ga-paused-text"));
    later.mockRestore();
    expect(w.sent.filter((r) => r.path.endsWith("/config")).length).toBe(reads + 1);
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    expect(unsent()).toEqual([["Orari dell'anagrafe", IT.notSent]]);
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.value).toBe("Orari dell'anagrafe");
    // Sized for its text now that it shows.
    expect(box.style.height).toBe("48px");
    // Sent from the box: it takes the place of the one not sent.
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(w.$$(".ga-msg-user .ga-bubble").map((b) => b.textContent)).toEqual(["Orari dell'anagrafe"]);
    expect(w.$(".ga-msg-user time")).not.toBeNull();
    expect(w.$(".ga-msg-user .ga-meta")!.textContent).not.toContain(IT.notSent);
  });

  it("an image on a question not sent, taken off the tray: the question still shows it; one only in the tray is freed (1.0.46)", async () => {
    const revoked: string[] = [];
    let n = 0;
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: () => `blob:t/${++n}`, revokeObjectURL: (u: string) => void revoked.push(u) }));
    const state = { paused: null as string | null, refuse: true };
    const w = mount(undefined, {}, (path, method) => {
      if (path.endsWith("/config")) return json({ ...config(), features: { ...(config().features as Json), attachments: true }, paused: state.paused && { mode: state.paused } });
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return json({ id: "att_1", conversationId: "conv_1", name: "a.png", mediaType: "image/png", size: 3, createdAt: OLD }, 201);
      if (state.refuse && path === "/v1/conversations" && method === "POST") return json({ error: { code: "widget_paused", message: "paused" } }, 403);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const pick = (name: string) => {
      const files = w.$<HTMLInputElement>("input[type=file]")!;
      Object.defineProperty(files, "files", { configurable: true, get: () => [new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" })] });
      files.dispatchEvent(new Event("change"));
    };
    pick("a.png");
    await until(() => w.$(".ga-tray-item"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Che cos'è?";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$("#ga-paused-text"));
    const img = () => w.$<HTMLImageElement>(".ga-msg-user img")?.getAttribute("src");
    expect(img()).toBe("blob:t/1");
    // Resumed a minute later; the visitor takes the image off the tray: the question not sent still shows it.
    w.handle.close();
    state.refuse = false;
    const now = Date.now.bind(Date);
    const later = vi.spyOn(Date, "now").mockImplementation(() => now() + 61_000);
    w.handle.open();
    await until(() => !w.$("#ga-paused-text"));
    later.mockRestore();
    w.$<HTMLButtonElement>(".ga-tray-x")!.click();
    expect(w.$(".ga-tray-item")).toBeNull();
    expect(img()).toBe("blob:t/1");
    expect(w.$(".ga-msg-user .ga-meta")!.textContent).toBe(IT.notSent);
    expect(revoked).toEqual([]);
    // An image only in the tray is freed when taken off.
    pick("b.png");
    await until(() => w.$(".ga-tray-item"));
    w.$<HTMLButtonElement>(".ga-tray-x")!.click();
    expect(revoked).toEqual(["blob:t/2"]);
    // Another question takes the place of the one not sent: its image, shown nowhere else now, is freed.
    input.value = "Grazie";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(img()).toBeUndefined();
    expect(revoked).toEqual(["blob:t/2", "blob:t/1"]);
  });

  it("a question not sent, sent again with its image: the image stays; one left in the tray when Retry is pressed stays too (1.0.46)", async () => {
    const revoked: string[] = [];
    let n = 0;
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: () => `blob:t/${++n}`, revokeObjectURL: (u: string) => void revoked.push(u) }));
    const sent: string[] = [];
    const w = mount(undefined, {}, (path, method, body) => {
      if (path.endsWith("/config")) return json({ ...config(), features: { ...(config().features as Json), attachments: true }, paused: null });
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return json({ id: "att_1", conversationId: "conv_1", name: "a.png", mediaType: "image/png", size: 3, createdAt: OLD }, 201);
      // The second and third questions are refused by a pause; every answer fails, with a Retry.
      if (path === "/v1/conversations/conv_1/runs" && method === "POST" && [2, 3].includes(sent.push((body as { content: string }).content)))
        return json({ error: { code: "widget_paused", message: "paused" } }, 403);
      return path === "/v1/runs/run_1/events" ? sse([["message.started", { messageId: "msg_a" }], ["run.failed", { code: "model_error", message: "Nessun modello ha risposto." }]]) : undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-error .ga-link-btn"));
    const files = w.$<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(files, "files", { configurable: true, get: () => [new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" })] });
    files.dispatchEvent(new Event("change"));
    await until(() => w.$(".ga-tray-item"));
    typeAndSend(w, "Che cos'è?");
    await until(() => w.$("#ga-paused-text"));
    const img = () => w.$(".ga-msg-user img")?.getAttribute("src");
    const now = Date.now.bind(Date);
    const resume = async (after: number) => {
      w.handle.close();
      const later = vi.spyOn(Date, "now").mockImplementation(() => now() + after);
      w.handle.open();
      await until(() => !w.$("#ga-paused-text") && w.$(".ga-error .ga-link-btn"));
      later.mockRestore();
    };
    // Resumed a minute later: the question not sent shows its image, which waits in the tray too.
    await resume(61_000);
    expect(img()).toBe("blob:t/1");
    // Sent again from the box, with its image: the one not sent gives way, the image stays (refused again here).
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$("#ga-paused-text"));
    expect(sent).toEqual(["Orari dell'anagrafe", "Che cos'è?", "Che cos'è?"]);
    expect(img()).toBe("blob:t/1");
    expect(revoked).toEqual([]);
    // Retry on the failed answer: the question not sent gives way; its image, still in the tray, is not freed.
    await resume(122_000);
    w.$<HTMLButtonElement>(".ga-error .ga-link-btn")!.click();
    await until(() => !w.$(".ga-msg-user img"));
    expect(w.$(".ga-tray-item img")!.getAttribute("src")).toBe("blob:t/1");
    expect(revoked).toEqual([]);
  });

  it("refused during a conversation: the conversation stays readable, the paused text, notice and links in the input's place (1.0.46)", async () => {
    let asked = 0;
    const w = mount(undefined, { notice: "Uffici chiusi fino alle 18." }, (path, method) =>
      path === "/v1/conversations/conv_1/runs" && method === "POST" && ++asked > 1 ? json({ error: { code: "widget_paused", message: "paused" } }, 403) : undefined,
    );
    await ask(w);
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.focus();
    input.value = "Ci siete?";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$("#ga-paused-text"));
    // The exchange before the pause, the question not sent, then what the paused screen says, last: no screen instead
    // of the conversation.
    expect(w.$$(".ga-msg-user").map((m) => [m.querySelector(".ga-bubble")!.textContent, m.querySelector(".ga-meta")!.textContent!.includes(IT.notSent)])).toEqual([
      ["Orari dell'anagrafe", false],
      ["Ci siete?", true],
    ]);
    expect(w.$(".ga-msg-assistant .ga-content")!.textContent).toContain("L'anagrafe è aperta");
    expect(w.$(".ga-paused")).toBeNull();
    const under = w.$(".ga-body")!.lastElementChild!;
    expect(under.className).toBe("ga-paused-under");
    expect(under.querySelector("#ga-paused-text")!.textContent).toBe(IT.paused);
    expect(under.querySelector(".ga-notice-text")!.textContent).toBe("Uffici chiusi fino alle 18.");
    expect([...under.querySelectorAll(".ga-link-card b")].map((b) => b.textContent)).toEqual(["Segnala un disservizio", "Paga online"]);
    expect(w.$$(".ga-paused-under")).toHaveLength(1);
    // Nothing to ask: the input is gone, the question waits in it; the focus on the text, which is announced.
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(input.value).toBe("Ci siete?");
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
    await until(() => w.$(".ga-sr[aria-live=polite]")!.textContent === IT.paused);
    // Opened again within the minute: the same, the conversation read as it was.
    w.handle.close();
    w.handle.open();
    await tick(100);
    expect(w.$$(".ga-msg").length).toBe(3);
    expect(w.$(".ga-body")!.lastElementChild!.className).toBe("ga-paused-under");
  });

  /** Answers the first question with `first` (events); refuses every question after the first two, the widget being paused. */
  const pausedAfter = (first: [string, Json][], sent: string[]): Route => (path, method, body) => {
    if (path === "/v1/conversations/conv_1/runs" && method === "POST") {
      sent.push((body as { content: string }).content);
      if (sent.length > 1) return json({ error: { code: "widget_paused", message: "paused" } }, 403);
    }
    return path === "/v1/runs/run_1/events" ? sse(first) : undefined;
  };
  const typeAndSend = (w: ReturnType<typeof mount>, text: string) => {
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
  };

  it("paused after an answer with follow-up questions: they are not offered, nothing is sent (1.0.46)", async () => {
    const sent: string[] = [];
    const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: ANSWER, citations: [], status: "complete", feedback: null, createdAt: OLD };
    const w = mount(
      undefined,
      {},
      pausedAfter(
        [
          ["message.started", { messageId: "msg_a" }],
          ["message.delta", { messageId: "msg_a", text: ANSWER }],
          ["message.completed", { message }],
          ["message.suggestions", { messageId: "msg_a", suggestions: ["Serve l'appuntamento?", "Dove si trova?"] }],
          ["run.completed", { usage: null }],
        ],
        sent,
      ),
    );
    await ask(w);
    await until(() => w.$(".ga-followup"));
    typeAndSend(w, "Ci siete?");
    await until(() => w.$("#ga-paused-text"));
    // The answer is still the last message, with no follow-up questions under it.
    expect(w.$$(".ga-msg-assistant").length).toBe(1);
    expect(w.$(".ga-msg-assistant .ga-content")!.textContent).toContain("L'anagrafe è aperta");
    expect(w.$(".ga-followup")).toBeNull();
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.value).toBe("Ci siete?");
    expect(sent).toEqual(["Orari dell'anagrafe", "Ci siete?"]);
  });

  it("a failed answer with nothing to show is the error alone, without the assistant's name and AI tag, also once others follow (1.0.55)", async () => {
    const w = mount(undefined, {}, (path) =>
      path === "/v1/runs/run_1/events" ? sse([["message.started", { messageId: "msg_a" }], ["run.failed", { code: "model_error", message: "Nessun modello ha risposto." }]]) : undefined,
    );
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-error .ga-link-btn"));
    typeAndSend(w, "Ci siete?");
    await until(() => w.$$(".ga-error").length === 2);
    for (const failed of w.$$(".ga-msg-assistant")) {
      expect(failed.querySelector(".ga-error")).not.toBeNull();
      expect(failed.querySelector(".ga-meta")).toBeNull();
      expect([...failed.children].some((c) => c.classList.contains("ga-sr"))).toBe(false);
    }
    // The visitor's questions keep their line.
    expect(w.$$(".ga-msg-user .ga-meta")).toHaveLength(2);
  });

  it("paused after a failed answer: no Retry to press, nothing is sent (1.0.46)", async () => {
    const sent: string[] = [];
    const w = mount(undefined, {}, pausedAfter([["message.started", { messageId: "msg_a" }], ["run.failed", { code: "model_error", message: "Nessun modello ha risposto." }]], sent));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-error .ga-link-btn"));
    typeAndSend(w, "Ci siete?");
    await until(() => w.$("#ga-paused-text"));
    // The failure stays readable, without its Retry button.
    expect(w.$(".ga-error")!.textContent).toContain("Nessun modello ha risposto.");
    expect(w.$(".ga-error .ga-link-btn")).toBeNull();
    expect(sent).toEqual(["Orari dell'anagrafe", "Ci siete?"]);
  });

  it("resumed: a desktop open a minute later shows the chat with the focus in the input box, not left on the page", async () => {
    const state = { paused: "notice" as string | null };
    let slow = false;
    const w = mount(undefined, {}, (path, method) => {
      const own = pausedConfig(state)(path, method);
      // Read again over the network: it arrives after the panel has opened.
      return own && slow ? new Promise<Response>((r) => setTimeout(() => r(own as Response), 80)) : own;
    });
    w.handle.open();
    await until(() => w.$(".ga-paused .ga-link-card"));
    await tick();
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
    w.handle.close();
    state.paused = null;
    slow = true;
    const now = Date.now.bind(Date);
    const later = vi.spyOn(Date, "now").mockImplementation(() => now() + 61_000);
    w.handle.open();
    await tick(30);
    // Opened on the paused screen kept from before, its text focused, until the settings arrive.
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
    await until(() => !w.$("#ga-paused-text"));
    later.mockRestore();
    await tick();
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
  });

  /** The answer's events: text, a step asked for, then stopped by the pause. */
  const STOPPED_BY_PAUSE: [string, Json][] = [
    ["message.started", { messageId: "msg_a" }],
    ["message.delta", { messageId: "msg_a", text: "Controllo l'ordine." }],
    ["tool.input_required", { callId: "c1", name: "cancel_order", title: "Annullo l'ordine", kind: "confirmation", input: {}, timeoutMs: 120000 }],
    ["run.cancelled", { reason: "widget_paused", message: IT.paused }],
  ];

  it("an answer the pause stopped after it began stays, stopped, the pause's notice and links under it; the next question shows the paused screen", async () => {
    let asked = 0;
    const w = mount(undefined, { notice: "Uffici chiusi fino alle 18." }, (path) => {
      if (path === "/v1/runs/run_1/events") return sse(STOPPED_BY_PAUSE);
      // The next question is refused: the widget is paused.
      if (path === "/v1/conversations/conv_1/runs" && ++asked > 1) return json({ error: { code: "widget_paused", message: "paused" } }, 403);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-paused-under"));
    // What the paused screen says, under the answer: not an error, nothing above the input box.
    const under = w.$(".ga-msg-assistant .ga-paused-under")!;
    expect(under.querySelector(".ga-signin-text")!.textContent).toBe(IT.paused);
    expect(under.querySelector(".ga-notice-text")!.textContent).toBe("Uffici chiusi fino alle 18.");
    expect([...under.querySelectorAll(".ga-link-card b")].map((b) => b.textContent)).toEqual(["Segnala un disservizio", "Paga online"]);
    expect(w.$(".ga-banner")).toBeNull();
    expect(w.$("[role=alert]")).toBeNull();
    await until(() => w.$(".ga-sr[aria-live=polite]")!.textContent === IT.paused);
    expect(w.$("#ga-paused-text")).toBeNull();
    expect(w.$$(".ga-msg-user").map((m) => m.querySelector(".ga-bubble")!.textContent)).toEqual(["Orari dell'anagrafe"]);
    const answer = w.$(".ga-msg-assistant")!;
    expect(answer.querySelector(".ga-content")!.textContent).toBe("Controllo l'ordine.");
    expect(answer.querySelector(".ga-note")!.textContent).toBe(IT.stopped);
    // The action it asked to confirm was not done: a cross, no spinner, and nothing left to approve.
    const step = answer.querySelector(".ga-tool")!;
    expect(step.textContent).toBe("Annullo l'ordine");
    expect(step.querySelector(".ga-spin")).toBeNull();
    expect(step.querySelector("path")!.getAttribute("d")).toBe(/ d="([^"]+)"/.exec(I.x)![1]);
    expect(answer.querySelector(".ga-confirm")).toBeNull();
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.value).toBe("");
    expect(w.events.some(([e]) => e === "error")).toBe(false);
    // Asked again: refused, the question in the box; the paused text once, in the input's place under the conversation.
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Ci siete?";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$("#ga-paused-text"));
    expect(input.value).toBe("Ci siete?");
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(w.$(".ga-msg-assistant .ga-content")!.textContent).toBe("Controllo l'ordine.");
    expect(w.$(".ga-msg-assistant .ga-paused-under")).toBeNull();
    expect(w.$$(".ga-paused-under")).toHaveLength(1);
    expect(w.$(".ga-body")!.lastElementChild!.querySelector("#ga-paused-text")).not.toBeNull();
  });

  it("a stopped answer keeps the pause in mind: opened again within the minute, the paused screen, nothing asked", async () => {
    const w = mount(undefined, {}, (path) => (path === "/v1/runs/run_1/events" ? sse(STOPPED_BY_PAUSE) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-paused-under"));
    const reads = w.sent.filter((r) => r.path.endsWith("/config")).length;
    w.handle.close();
    w.handle.open();
    await until(() => w.$("#ga-paused-text"));
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(w.sent.filter((r) => r.path.endsWith("/config")).length).toBe(reads);
  });

  it("resumed: a question the server takes ends the pause the stopped answer left, its notice goes and the next open shows the chat", async () => {
    let streams = 0;
    const w = mount(undefined, {}, (path) => {
      if (path !== "/v1/runs/run_1/events") return undefined;
      // The first answer is stopped by the pause; after the resume the next one is answered.
      if (++streams === 1) return sse(STOPPED_BY_PAUSE);
      const answer = { id: "msg_b", conversationId: "conv_1", role: "assistant", content: "Sì, siamo qui.", citations: [], status: "complete", feedback: null, createdAt: OLD };
      return sse([["message.started", { messageId: "msg_b" }], ["message.delta", { messageId: "msg_b", text: "Sì, siamo qui." }], ["message.completed", { message: answer }], ["run.completed", { usage: null }]]);
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-paused-under"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Ci siete?";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$$(".ga-msg-assistant .ga-actions").length === 1);
    await tick();
    expect(w.$(".ga-paused-under")).toBeNull();
    w.handle.close();
    w.handle.open();
    await tick(100);
    expect(w.$("#ga-paused-text")).toBeNull();
    expect(w.$(".ga-footer")!.hidden).toBe(false);
    expect(w.$$(".ga-msg-assistant .ga-content").map((c) => c.textContent)).toEqual(["Controllo l'ordine.", "Sì, siamo qui."]);
  });

  /** The answer's events, sent by the test with `push` once the stream is open. */
  const liveRun = () => {
    const live: { push?: (type: string, data: Json) => void } = {};
    const route: Route = (path) => {
      if (path === "/v1/runs/run_1/tool-results") return json(undefined, 204);
      if (path !== "/v1/runs/run_1/events") return undefined;
      let seq = 0;
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start: (c) =>
          void (live.push = (type, data) => c.enqueue(enc.encode(`id: ${++seq}
event: ${type}
data: ${JSON.stringify({ seq, runId: "run_1", ts: OLD, type, data })}

`))),
      });
      return { ok: true, status: 200, headers: new Headers(), body } as unknown as Response;
    };
    return { live, route };
  };
  /** Asks; the answer asks the visitor to confirm an action, with no text: returns the Allow button. */
  const askedToConfirm = async (w: ReturnType<typeof mount>, live: { push?: (type: string, data: Json) => void }) => {
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => live.push);
    live.push!("message.started", { messageId: "msg_a" });
    live.push!("tool.input_required", { callId: "c1", name: "cancel_order", title: "Annullo l'ordine", kind: "confirmation", input: {}, timeoutMs: 120000 });
    await until(() => w.$(".ga-confirm .ga-btn-primary"));
    return w.$<HTMLButtonElement>(".ga-confirm .ga-btn-primary")!;
  };

  it("an approval card with no text yet stands alone: no empty answer box under it (1.0.46)", async () => {
    const { live, route } = liveRun();
    const w = mount("institutional", {}, route);
    await askedToConfirm(w, live);
    const answer = w.$(".ga-msg-assistant")!;
    expect(answer.querySelector(".ga-confirm")).not.toBeNull();
    expect(answer.querySelector(".ga-content")).toBeNull();
    // The step under way says it is working; the line with the name and time stays under the card.
    expect(answer.querySelector(".ga-confirm")!.nextElementSibling!.className).toBe("ga-meta");
    // Text from the model: its box, as before.
    live.push!("message.delta", { messageId: "msg_a", text: "Annullo l'ordine." });
    await until(() => answer.querySelector(".ga-content")?.textContent === "Annullo l'ordine.");
  });

  /** As Chromium does, the removal of the focused button is told as a focusout first, while it is still there. */
  function focusoutOnRemoval(w: ReturnType<typeof mount>, button: HTMLButtonElement) {
    const wrap = button.closest<HTMLElement>(".ga-msg")!;
    const replace = wrap.replaceChildren.bind(wrap);
    wrap.replaceChildren = (...nodes) => {
      if (button.isConnected && w.root.activeElement === button) button.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
      replace(...nodes);
    };
  }

  it("a decision on the approval card moves the focus to the input box; the paused screen then takes it", async () => {
    const { live, route } = liveRun();
    const w = mount(undefined, {}, route);
    const allow = await askedToConfirm(w, live);
    allow.focus();
    focusoutOnRemoval(w, allow);
    allow.click();
    await until(() => !w.$(".ga-confirm"));
    await tick();
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
    // The pause stops the answer before the action: nothing was shown, so the paused screen.
    live.push!("run.cancelled", { reason: "widget_paused", message: IT.paused });
    await until(() => w.$("#ga-paused-text"));
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
  });

  it("the pause took away the approval card that had the focus, which fell to the page: the paused screen takes it", async () => {
    const { live, route } = liveRun();
    const w = mount(undefined, {}, route);
    const allow = await askedToConfirm(w, live);
    allow.focus();
    focusoutOnRemoval(w, allow);
    live.push!("run.cancelled", { reason: "widget_paused", message: IT.paused });
    await until(() => w.$("#ga-paused-text"));
    expect(w.root.activeElement).toBe(w.$("#ga-paused-text"));
  });

  it("the paused screen leaves the focus where the visitor put it on the page", async () => {
    const { live, route } = liveRun();
    const w = mount(undefined, {}, route);
    const allow = await askedToConfirm(w, live);
    allow.focus();
    // The visitor goes on in the page; the card goes when the pause stops the answer.
    const page = document.body.appendChild(document.createElement("button"));
    page.focus();
    await tick();
    live.push!("run.cancelled", { reason: "widget_paused", message: IT.paused });
    await until(() => w.$("#ga-paused-text"));
    await tick();
    expect(document.activeElement).toBe(page);
    page.remove();
  });

  it("an answer the pause stops while the panel is closed is not read out", async () => {
    const { live, route } = liveRun();
    const w = mount(undefined, {}, route);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => live.push);
    live.push!("message.started", { messageId: "msg_a" });
    live.push!("message.delta", { messageId: "msg_a", text: "Controllo l'ordine." });
    await until(() => w.$(".ga-msg-assistant .ga-content")?.textContent === "Controllo l'ordine.");
    w.handle.close();
    live.push!("run.cancelled", { reason: "widget_paused", message: IT.paused });
    await until(() => w.$(".ga-msg-assistant .ga-paused-under"));
    await tick(100);
    expect(w.$(".ga-sr[aria-live=polite]")!.textContent).not.toBe(IT.paused);
  });

  it("a request for a person goes on: the chat, not the paused screen, and the hidden button shows again for it", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", t: Date.now() }) }));
    const reply = { id: "msg_h", conversationId: "conv_1", role: "assistant", content: "Buongiorno, sono Maria.", citations: [], status: "complete", feedback: null, createdAt: OLD, author: { type: "human", name: "Maria" } };
    const w = mount(
      undefined,
      {},
      (path, method) => {
        const own = pausedConfig({ paused: "hide" })(path, method);
        if (own) return own;
        if (path === "/v1/conversations/conv_1/events") return new Promise<Response>(() => {});
        if (path === "/v1/conversations/conv_1/messages") return json({ items: [reply], nextCursor: null });
        if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, mode: "human", agentName: "Maria" });
        return undefined;
      },
      { withLauncher: true },
    );
    // As the loader leaves it for a widget paused with the chat hidden.
    w.$(".ga-launcher")!.hidden = true;
    await until(() => !w.$(".ga-launcher")!.hidden);
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    expect(w.$("#ga-paused-text")).toBeNull();
    expect(w.$(".ga-footer")!.hidden).toBe(false);
  });

  it("settings still cached as running: the help center refused says the assistant is paused", async () => {
    const w = mount(undefined, {}, (path) =>
      path.endsWith("/config") ? helpConfig() : path === "/v1/help/collections" ? json({ error: { code: "widget_paused", message: "paused" } }, 403) : undefined,
    );
    w.handle.showHelp();
    await until(() => w.$(".ga-banner"));
    expect(w.$(".ga-banner-text")!.textContent).toBe(IT.paused);
  });

  it("settings still cached as running: asking for a person with no conversation yet shows the paused screen", async () => {
    const w = mount(undefined, {}, (path, method) =>
      path.endsWith("/config")
        ? json({ ...config(), handoff: { enabled: true, url: null, label: null } })
        : path === "/v1/conversations" && method === "POST"
          ? json({ error: { code: "widget_paused", message: "paused" } }, 403)
          : undefined,
    );
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
    await until(() => w.$("#ga-paused-text"));
    expect(w.$(".ga-banner")).toBeNull();
    expect(w.$(".ga-footer")!.hidden).toBe(true);
  });

  it("waiting for a person: the conversation stays readable, the paused text in the input's place; nothing to send (1.0.46)", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", t: Date.now() }) }));
    const mine = { id: "msg_u", conversationId: "conv_1", role: "user", content: "Orari?", citations: [], status: "complete", feedback: null, createdAt: OLD };
    const w = mount(undefined, {}, (path, method) => {
      const own = pausedConfig({ paused: "notice" })(path, method) ?? refusedAsk(path, method);
      if (own) return own;
      if (path === "/v1/conversations/conv_1/events") return new Promise<Response>(() => {});
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [mine], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: OLD, mode: "assistant", agentName: null });
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-msg-user") && w.$("#ga-paused-text"));
    // Nothing a visitor writes could reach anyone (the assistant is paused, nobody has taken the request yet): no input
    // box, a person's reply still shows (the conversation is followed).
    expect(w.$$(".ga-msg-user").map((m) => m.textContent)).toEqual([expect.stringContaining("Orari?")]);
    expect(w.$(".ga-body")!.lastElementChild!.className).toBe("ga-paused-under");
    expect(w.$(".ga-footer")!.hidden).toBe(true);
    expect(w.$(".ga-banner")).toBeNull();
    expect(w.$(".ga-subtitle")!.textContent).toBe(IT.handoffWaiting);
    // The request is still pending: the paused text says it stays in the queue and a person can still reply here.
    expect(w.$("#ga-paused-text")!.textContent).toBe(IT.handoffReleasedPaused);
    expect(w.sent.some((r) => r.path === "/v1/conversations/conv_1/events")).toBe(true);
    w.handle.ask("Ci siete?");
    await tick(100);
    expect(w.sent.some((r) => r.method === "POST" && (r.path.endsWith("/runs") || r.path.endsWith("/messages")))).toBe(false);
  });

  it("paused with a failed answer last: no Retry and no other links under it, only the paused view's (1.0.46)", async () => {
    let creates = 0;
    const w = mount(undefined, {}, (path, method) =>
      path.endsWith("/config")
        ? json({ ...config(), handoff: { enabled: true, url: null, label: null } })
        : path === "/v1/conversations" && method === "POST"
          ? ++creates === 1
            ? Promise.reject(new TypeError("Failed to fetch"))
            : json({ error: { code: "widget_paused", message: "paused" } }, 403)
          : undefined,
    );
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-error .ga-link-btn"));
    expect(w.$$(".ga-error-alt .ga-link-card b").map((b) => b.textContent)).toEqual(["Segnala un disservizio", "Paga online"]);
    // Asking for a person finds the widget paused: the failed answer is still the last message.
    w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
    await until(() => w.$("#ga-paused-text"));
    expect(w.$$(".ga-msg").at(-1)!.querySelector(".ga-error")).not.toBeNull();
    expect(w.$(".ga-error .ga-link-btn")).toBeNull();
    expect(w.$(".ga-error-alt")).toBeNull();
    // The links once, in the paused view.
    expect(w.$$(".ga-link-card b").map((b) => b.textContent)).toEqual(["Segnala un disservizio", "Paga online"]);
  });
});

describe("answers only as quotes (1.0.43)", () => {
  /** Italian main texts and an English version, each with the notice the server sends for it. */
  const LANGS = {
    mainLocale: "it",
    texts: { en: { greeting: "Good morning", suggestions: ["Registry office hours"] } },
    languages: { it: { name: "Italiano", quotesNotice: "Risposte con i passaggi delle fonti." }, en: { name: "English", quotesNotice: "Answers are passages from the sources." } },
  };
  const NOTICE_IT = LANGS.languages.it.quotesNotice;
  const SITE_NOTICE = "Uffici chiusi il 24 dicembre.";
  /** While answers are only quotes the server sends only suggestions ready for quotes, each flagged. */
  const READY = { assistant: { ...(config().assistant as Json), suggestionsQuotesReady: [true] } };
  /** The config with `extra`; answers with `mode` (`""`: none) and the event's `answerMode` (absent: an older server). */
  const withConfig =
    (extra: Json, mode?: string, answerMode?: string | null): Route =>
    (path) => {
      if (path.endsWith("/config")) return json({ ...config({ notice: SITE_NOTICE }), ...extra });
      if (path !== "/v1/runs/run_1/events" || mode === undefined) return undefined;
      const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: "Testo [1]", citations: [{ index: 1, documentId: "d1", title: "Orari", url: null, snippet: "" }], status: "complete", feedback: null, createdAt: OLD, mode: mode || null };
      return sse([["message.started", { messageId: "msg_a" }], ["message.completed", { message, ...(answerMode === undefined ? {} : { answerMode }) }], ["run.completed", { usage: null }]]);
    };
  const notes = (w: ReturnType<typeof mount>) => w.$$(".ga-welcome [role=note]").map((e) => e.textContent);
  const newChat = (w: ReturnType<typeof mount>) => {
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    w.$$("[role=menuitem]")[0]!.click();
  };

  it("says so first on the start screen, in the language shown, and not while a model answers", async () => {
    const w = mount(undefined, {}, withConfig({ ...LANGS, ...READY, answerMode: "quotes" }));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    // Before the site's own announcement.
    expect(notes(w)).toEqual([NOTICE_IT, SITE_NOTICE]);
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    w.$$("[role=menuitemradio]").find((b) => b.lang === "en")!.click();
    await until(() => w.$(".ga-welcome h2")?.textContent === "Good morning");
    expect(notes(w)[0]).toBe(LANGS.languages.en.quotesNotice);
    w.handle.destroy();
    // A model answers, or an older server (no answerMode, no notice): only the site's announcement.
    for (const extra of [LANGS, {}]) {
      const m = mount(undefined, {}, withConfig(extra));
      m.handle.open();
      await until(() => m.$(".ga-suggestion"));
      expect(notes(m)).toEqual([SITE_NOTICE]);
      m.handle.destroy();
    }
  });

  it("follows the latest answer: one given as quotes brings the notice to the next start screen, one written by a model takes it away", async () => {
    const w = mount(undefined, {}, withConfig(LANGS, "quotes_fallback"));
    await ask(w);
    newChat(w);
    await until(() => w.$(".ga-welcome"));
    expect(notes(w)).toEqual([NOTICE_IT, SITE_NOTICE]);
    w.handle.destroy();
    const m = mount(undefined, {}, withConfig({ ...LANGS, ...READY, answerMode: "quotes" }, ""));
    await ask(m);
    newChat(m);
    await until(() => m.$(".ga-welcome"));
    expect(notes(m)).toEqual([SITE_NOTICE]);
  });

  it("follows how the server says each answer was written; an answer for which no model was asked (a refusal) changes nothing", async () => {
    const QUOTES = { ...LANGS, ...READY, answerMode: "quotes" };
    const cases: [Json, string | null, (string | null)[]][] = [
      // A refusal by a guardrail while answers are quotes, then while a model answers.
      [QUOTES, null, [NOTICE_IT, SITE_NOTICE]],
      [LANGS, null, [SITE_NOTICE]],
      // A request for a person answered while only quotes answer: the message has no mode of its own.
      [LANGS, "quotes", [NOTICE_IT, SITE_NOTICE]],
      [QUOTES, "model", [SITE_NOTICE]],
    ];
    for (const [extra, answerMode, expected] of cases) {
      const w = mount(undefined, {}, withConfig(extra, "", answerMode));
      await ask(w);
      newChat(w);
      await until(() => w.$(".ga-welcome"));
      expect(notes(w), String(answerMode)).toEqual(expected);
      w.handle.destroy();
    }
  });

  it("then shows only the suggestions ready for quotes, by each language's flags; none when the server sends no flags", async () => {
    const assistant = { ...(config().assistant as Json), suggestions: ["Orari dell'anagrafe", "Costo della carta", "Cambio di residenza"], suggestionsQuotesReady: [true, false, true] };
    const texts = { en: { greeting: "Good morning", suggestions: ["Registry office hours", "Card fee"], suggestionsQuotesReady: [false, true] } };
    const shown = (x: ReturnType<typeof mount>) => x.$$(".ga-suggestion").map((b) => b.textContent);
    const w = mount(undefined, {}, withConfig({ ...LANGS, assistant, texts }, "quotes_fallback"));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    // A model answers: every one.
    expect(shown(w)).toEqual(assistant.suggestions);
    await ask(w);
    newChat(w);
    await until(() => w.$(".ga-welcome"));
    expect(shown(w)).toEqual(["Orari dell'anagrafe", "Cambio di residenza"]);
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    w.$$("[role=menuitemradio]").find((b) => b.lang === "en")!.click();
    await until(() => w.$(".ga-welcome h2")?.textContent === "Good morning");
    expect(shown(w)).toEqual(["Card fee"]);
    w.handle.destroy();
    // An older server: no flags, so after an answer given as quotes it cannot tell which ones quotes answer.
    const old = mount(undefined, {}, withConfig({}, "quotes_fallback"));
    old.handle.open();
    await until(() => old.$(".ga-suggestion"));
    expect(shown(old)).toEqual(["Orari dell'anagrafe"]);
    await ask(old);
    newChat(old);
    await until(() => old.$(".ga-welcome"));
    expect(shown(old)).toEqual([]);
  });
});

describe("a calm panel (1.0.50)", () => {
  const ANSWER = "Puoi chiedere gli assegni [1], il servizio SAD [1] e la rateizzazione [1]. Vedi anche [2].";
  const msg = (m: Json) => ({ conversationId: "conv_1", citations: [], status: "complete", feedback: null, createdAt: OLD, ...m });
  const cites = [
    { index: 1, documentId: "d1", title: "Agevolazioni", url: "https://www.comune.example.com/agevolazioni", snippet: "…" },
    { index: 2, documentId: "d2", title: "Tributi", url: "https://www.comune.example.com/tributi", snippet: "…" },
  ];
  const answered = (more: [string, Json][] = [], citations = cites): Route => (path) => {
    if (path === "/v1/runs/run_1/events")
      return sse([
        ["message.started", { messageId: "msg_a" }],
        ["tool.started", { callId: "c1", name: "search", title: "Consultazione della procedura" }],
        ["tool.completed", { callId: "c1", name: "search", isError: false }],
        ["message.delta", { messageId: "msg_a", text: ANSWER }],
        ["message.completed", { message: msg({ id: "msg_a", role: "assistant", content: ANSWER, citations }) }],
        ["message.suggestions", { messageId: "msg_a", suggestions: ["Uno?", "Due?", "Tre?", "Quattro?"] }],
        ...more,
        ["run.completed", { usage: null }],
      ]);
    if (path === "/v1/conversations/conv_1/events") return conversationEvents([]);
    return undefined;
  };
  const asked = async (w: ReturnType<typeof mount>) => {
    await ask(w);
    await until(() => w.$(".ga-followup"));
  };

  it("the line under messages shows on hover by default; 'always' keeps it in view", async () => {
    const w = mount("institutional", {}, answered());
    await asked(w);
    expect(w.host.getAttribute("data-ga-meta-show")).toBe("hover");
    // Still there for screen readers, out of the way for the eye, and no room of its own (the e2e tests measure the room,
    // the place and what shows when): one line per message.
    expect(w.$$(".ga-meta").map((e) => e.className)).toEqual(["ga-meta", "ga-meta"]);
    // Under the whole answer, in its copy and rating row: not between the words and the sources, nor under the quick
    // replies.
    const parts = [...w.$(".ga-msg-assistant")!.children].map((e) => e.className.split(" ")[0]).filter((c) => c != "ga-sr");
    expect(parts.slice(parts.indexOf("ga-content"))).toEqual(["ga-content", "ga-sources", "ga-actions", "ga-followups"]);
    expect(w.$(".ga-msg-assistant .ga-actions > .ga-icon-btn + .ga-meta:last-child")).not.toBeNull();
    // Not with :has() outside `@supports selector(:has(a))` (comments aside): the browsers the widget is built for
    // (chrome90, firefox90, safari15) do not know it, and drop a whole rule with it.
    const bare = (styles: string) => {
      const css = styles.replace(/\/\*[\s\S]*?\*\//g, "");
      let out = "";
      let i = 0;
      for (let at; (at = css.indexOf("@supports selector(:has(", i)) >= 0; ) {
        out += css.slice(i, at);
        let depth = 0;
        let j = css.indexOf("{", at);
        for (; j < css.length; j++) if (css[j] === "{") depth++;
        else if (css[j] === "}" && --depth === 0) break;
        i = j + 1;
      }
      return out + css.slice(i);
    };
    expect(STYLES).toContain(":has(");
    expect(bare(STYLES)).not.toContain(":has(");
    // The pointer shows the line and the buttons only where it can hover; on touch screens the tap alone does.
    expect(STYLES).not.toMatch(/^[^@\n]*\.ga-msg:hover/m);
    w.handle.destroy();
    // "always": the same place, in view.
    const v = mount("institutional", { messageMetaShow: "always" }, answered());
    await asked(v);
    expect(v.host.getAttribute("data-ga-meta-show")).toBe("always");
    expect(v.$(".ga-msg-assistant .ga-actions > .ga-meta")).not.toBeNull();
  });

  /** The parts of a message by class, without the speaker read out and the assistant's picture. */
  const partsOf = (m: Element) => [...m.children].map((e) => e.className).filter((c) => c !== "ga-sr" && c !== "ga-msg-icon");

  it("the line in the row with the copy button, with or without sources, in both modes", async () => {
    for (const theme of [{}, { messageMetaShow: "always" }]) {
      const w = mount("institutional", theme, answered([], []));
      await asked(w);
      const row = w.$(".ga-msg-assistant .ga-actions")!;
      expect(row.previousElementSibling!.className).toBe("ga-content");
      expect([...row.children].map((e) => e.className)).toEqual(["ga-icon-btn ga-copy", "ga-icon-btn", "ga-icon-btn", "ga-meta"]);
      expect(w.$$(".ga-msg-assistant .ga-meta")).toHaveLength(1);
      w.handle.destroy();
    }
  });

  it("rating as text: the line at the start of the copy button's part, under the question, the copy button at its end", async () => {
    for (const theme of [{ feedbackStyle: "text" }, { feedbackStyle: "text", messageMetaShow: "always" }]) {
      const w = mount("institutional", theme, answered());
      await asked(w);
      const answer = w.$(".ga-msg-assistant")!;
      const row = answer.querySelector(".ga-actions")!;
      expect([...row.children].map((e) => e.className)).toEqual(["ga-rate", "ga-copy-row"]);
      expect([...row.querySelector(".ga-copy-row")!.children].map((e) => e.className)).toEqual(["ga-meta", "ga-icon-btn ga-copy"]);
      // Not a caption of the quick replies: they come after the row, the line inside it.
      expect(partsOf(answer).slice(-2)).toEqual(["ga-actions ga-actions-meta ga-actions-text", "ga-followups"]);
      expect(answer.querySelectorAll(".ga-meta")).toHaveLength(1);
      w.handle.destroy();
    }
  });

  it("rating turned off: the row with the copy button alone still holds the line", async () => {
    for (const feedbackStyle of ["icons", "text"]) {
      const off: Route = (path, method, body, init) =>
        path.endsWith("/config") ? json({ ...config({ feedbackStyle }), features: { feedback: false, sources: true, history: true } }) : answered()(path, method, body, init);
      const w = mount("institutional", { feedbackStyle }, off);
      await asked(w);
      const row = w.$(".ga-msg-assistant .ga-actions")!;
      expect(row.querySelector("[data-rating]")).toBeNull();
      if (feedbackStyle === "icons") expect([...row.children].map((e) => e.className)).toEqual(["ga-icon-btn ga-copy", "ga-meta"]);
      else expect([...row.querySelector(".ga-copy-row")!.children].map((e) => e.className)).toEqual(["ga-meta", "ga-icon-btn ga-copy"]);
      expect(w.$$(".ga-msg-assistant .ga-meta")).toHaveLength(1);
      w.handle.destroy();
    }
  });

  it("an answer that failed or was stopped (no copy button): one line, its last part", async () => {
    for (const end of [["run.failed", { code: "model_error", message: "Nessun modello ha risposto." }], ["run.cancelled", {}]] as [string, Json][]) {
      const w = mount("institutional", {}, (path) =>
        path === "/v1/runs/run_1/events"
          ? sse([["message.started", { messageId: "msg_a" }], ["message.delta", { messageId: "msg_a", text: "L'anagrafe " }], end])
          : path === "/v1/conversations/conv_1/events"
            ? conversationEvents([])
            : undefined,
      );
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => w.$(end[0] === "run.failed" ? ".ga-msg-assistant .ga-error" : ".ga-msg-assistant .ga-note"));
      const answer = w.$(".ga-msg-assistant")!;
      expect(answer.querySelector(".ga-actions")).toBeNull();
      expect(answer.querySelectorAll(".ga-meta")).toHaveLength(1);
      expect(partsOf(answer).at(-1)).toBe("ga-meta");
      w.handle.destroy();
    }
  });

  it("a touch on a screen that also has a mouse: the hover left behind is not used until the mouse moves; a pen keeps its hover", async () => {
    const w = mount(undefined, {}, answered());
    await asked(w);
    const body = w.$(".ga-body")!;
    const answer = w.$(".ga-msg-assistant .ga-content")!;
    const pointer = (type: string, pointerType: string) => answer.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: true }));
    expect(body.classList.contains("ga-touch")).toBe(false);
    pointer("pointerdown", "touch");
    expect(body.classList.contains("ga-touch")).toBe(true);
    pointer("pointermove", "touch");
    expect(body.classList.contains("ga-touch")).toBe(true);
    pointer("pointermove", "mouse");
    expect(body.classList.contains("ga-touch")).toBe(false);
    pointer("pointerdown", "touch");
    expect(body.classList.contains("ga-touch")).toBe(true);
    // A pen hovers, and its hover shows the line: a pen moving clears it, a pen tap does not set it.
    pointer("pointermove", "pen");
    expect(body.classList.contains("ga-touch")).toBe(false);
    pointer("pointerdown", "pen");
    expect(body.classList.contains("ga-touch")).toBe(false);
    // The hover rules only where that class is not set.
    expect(STYLES.match(/\.ga-msg:hover/g)).toHaveLength(STYLES.match(/\.ga-body:not\(\.ga-touch\) \.ga-msg:hover/g)!.length);
  });

  it("what is drawn is the same on hover and always: a change of 'When author and time show' with the chat open needs no redraw", async () => {
    // The host attribute alone switches it (styles.ts); the messages are the same, so nothing on screen is left stale.
    const shape = (e: Element): string => `${e.tagName}.${e.className}[${[...e.children].map(shape).join(",")}]`;
    for (const feedbackStyle of ["icons", "text"]) {
      const drawn: string[] = [];
      for (const messageMetaShow of ["hover", "always"]) {
        const w = mount("institutional", { feedbackStyle, messageMetaShow }, answered());
        await asked(w);
        expect(w.host.getAttribute("data-ga-meta-show")).toBe(messageMetaShow);
        drawn.push(shape(w.$(".ga-body")!));
        w.handle.destroy();
      }
      expect(drawn[1]).toBe(drawn[0]);
    }
  });

  it("a mouse where the main pointer cannot hover (a tablet with a trackpad) shows the line as a tap does", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    const w = mount(undefined, {}, answered());
    await asked(w);
    const answer = w.$(".ga-msg-assistant")!;
    const click = (target: Element) => {
      target.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "mouse", bubbles: true }));
      target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    };
    click(answer.querySelector(".ga-content")!);
    expect(answer.classList.contains("ga-meta-on")).toBe(true);
    click(answer.querySelector(".ga-content")!);
    expect(answer.classList.contains("ga-meta-on")).toBe(false);
  });

  it("a tap on a message shows its line, a tap elsewhere hides it; a mouse click or a tap on a button does nothing", async () => {
    // A device whose main pointer can hover: the mouse's hover shows the line there, a click does not.
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    const w = mount(undefined, {}, answered());
    await asked(w);
    const [user, answer] = w.$$(".ga-msg");
    const tap = (target: Element, pointerType = "touch") => {
      target.dispatchEvent(new PointerEvent("pointerdown", { pointerType, bubbles: true }));
      target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    };
    tap(answer!.querySelector(".ga-content")!);
    expect(answer!.classList.contains("ga-meta-on")).toBe(true);
    tap(user!.querySelector(".ga-bubble")!);
    expect([user!.classList.contains("ga-meta-on"), answer!.classList.contains("ga-meta-on")]).toEqual([true, false]);
    tap(user!.querySelector(".ga-bubble")!);
    expect(user!.classList.contains("ga-meta-on")).toBe(false);
    tap(answer!.querySelector(".ga-copy")!);
    expect(answer!.classList.contains("ga-meta-on")).toBe(false);
    tap(answer!.querySelector(".ga-content")!, "mouse");
    expect(answer!.classList.contains("ga-meta-on")).toBe(false);
    // A pen hovers as a mouse does: its tap does not pin the line either.
    tap(answer!.querySelector(".ga-content")!, "pen");
    expect(answer!.classList.contains("ga-meta-on")).toBe(false);
  });

  it("one marker per source in a paragraph, numbered as shown; quiet steps; at most 3 related questions as a named group", async () => {
    const w = mount("institutional", {}, answered());
    await asked(w);
    const content = w.$(".ga-msg-assistant .ga-content")!;
    expect(content.textContent).toBe("Puoi chiedere gli assegni, il servizio SAD e la rateizzazione.1 Vedi anche.2");
    expect([...content.querySelectorAll(".ga-cite")].map((c) => c.textContent)).toEqual(["1", "2"]);
    expect(w.$$(".ga-source b").map((b) => b.textContent)).toEqual(["1", "2"]);
    expect(w.$(".ga-tools")!.className).toBe("ga-tools ga-tools-done");
    const group = w.$(".ga-followups")!;
    expect(w.$$(".ga-followup").map((b) => b.textContent)).toEqual(["Uno?", "Due?", "Tre?"]);
    expect(group.getAttribute("role")).toBe("group");
    expect(w.root.getElementById(group.getAttribute("aria-labelledby")!)!.className).toBe("ga-followups-label ga-sr");
  });

  it("the institutional preset rates with icons, its greeting and small headings in the text colours", async () => {
    const w = mount("institutional", {}, answered());
    await asked(w);
    expect(w.host.getAttribute("data-ga-feedback")).toBe("icons");
    expect(w.$(".ga-rate")).toBeNull();
    expect(w.$$(".ga-msg-assistant .ga-actions .ga-icon-btn[aria-pressed]")).toHaveLength(2);
  });

  it("the step of reading a whole page (read_source_page) is named in the widget's language, not with the server's English title", async () => {
    const read: Route = (path) =>
      path === "/v1/runs/run_1/events"
        ? sse([
            ["message.started", { messageId: "msg_a" }],
            ["tool.started", { callId: "c1", name: "read_source_page", title: "Reading a page" }],
            ["tool.completed", { callId: "c1", name: "read_source_page", isError: false }],
            ["message.delta", { messageId: "msg_a", text: ANSWER }],
            ["message.completed", { message: msg({ id: "msg_a", role: "assistant", content: ANSWER, citations: cites }) }],
            ["run.completed", { usage: null }],
          ])
        : answered()(path);
    const w = mount("institutional", {}, read);
    await ask(w);
    await until(() => w.$(".ga-msg-assistant .ga-tool"));
    expect(w.$$(".ga-msg-assistant .ga-tool").map((s) => s.textContent)).toEqual([IT.stepPage]);
    expect(IT.stepPage).toBe("Lettura della pagina");
  });

  it("an action that may or may not have gone through is not drawn as failed, nor as done: its step says so (1.0.56)", async () => {
    // `outcome` "unknown" on tool.completed, whatever isError says; without it a step is done or failed, as before.
    const steps: { title: string; isError: boolean; outcome?: string }[] = [
      { title: "Consulto l'orario", isError: false },
      { title: "Invio la domanda", isError: true },
      { title: "Prenoto l'appuntamento", isError: true, outcome: "unknown" },
      { title: "Annullo la prenotazione", isError: false, outcome: "unknown" },
    ];
    const acted: Route = (path) =>
      path === "/v1/runs/run_1/events"
        ? sse([
            ["message.started", { messageId: "msg_a" }],
            ...steps.flatMap(({ title, ...end }, i): [string, Json][] => [
              ["tool.started", { callId: `c${i}`, name: "azione", title }],
              ["tool.completed", { callId: `c${i}`, name: "azione", ...end }],
            ]),
            ["message.delta", { messageId: "msg_a", text: ANSWER }],
            ["message.completed", { message: msg({ id: "msg_a", role: "assistant", content: ANSWER, citations: cites }) }],
            ["run.completed", { usage: null }],
          ])
        : answered()(path);
    const w = mount("institutional", {}, acted);
    await ask(w);
    await until(() => w.$(".ga-msg-assistant .ga-sources"));
    const drawn = (svg: string) => / d="([^"]+)"/.exec(svg)![1];
    expect(w.$$(".ga-msg-assistant .ga-tool").map((s) => [s.textContent, s.classList.contains("ga-tool-error"), s.querySelector("path")!.getAttribute("d")])).toEqual([
      ["Consulto l'orario", false, drawn(I.ok)],
      ["Invio la domanda", true, drawn(I.x)],
      [`Prenoto l'appuntamento · ${IT.unsure}`, false, drawn(I.tool)],
      [`Annullo la prenotazione · ${IT.unsure}`, false, drawn(I.tool)],
    ]);
    expect(IT.unsure).toBe("Esito non confermato");
    // Still chips, not the quiet line of an answer whose steps all went well.
    expect(w.$(".ga-tools")!.classList.contains("ga-tools-done")).toBe(false);
  });
});

describe("an empty chat starts as a conversation (theme.welcomeStyle, 1.0.50)", () => {
  const INTRO = "Rispondo con le informazioni pubblicate sul sito del Comune.";
  const PIC = "https://api.example/immagini/maia.png";

  it("bubble (default): the greeting and the intro drawn as answers, no picture or heading; the questions as quick replies", async () => {
    const w = mount(undefined, { intro: INTRO, welcomeImageUrl: PIC, sections: true });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-welcome.ga-start")).not.toBeNull();
    expect(w.$$(".ga-greet > .ga-content").map((e) => e.textContent)).toEqual(["Buongiorno", INTRO]);
    expect(w.$(".ga-greet h2")!.textContent).toBe("Buongiorno"); // still a heading for screen readers
    expect(w.$(".ga-welcome-img")).toBeNull();
    expect(w.$$(".ga-section-title").map((e) => e.textContent)).toEqual(["Servizi online"]); // the links keep theirs
    expect(w.$(".ga-suggestions")!.getAttribute("aria-label")).toBe("Domande frequenti");
    expect(w.$(".ga-suggestion svg")).toBeNull();
    expect(w.$(".ga-msg")).toBeNull();
  });

  it("bubble: a quick reply sends its question; the greeting stays above the conversation, the questions go", async () => {
    const w = mount(undefined, { intro: INTRO });
    await ask(w);
    expect(w.$(".ga-welcome")).toBeNull();
    expect(w.$(".ga-suggestion")).toBeNull();
    const kept = w.$(".ga-body > .ga-start.ga-started")!;
    expect(kept.querySelector(".ga-greet h2")!.textContent).toBe("Buongiorno");
    expect(kept.nextElementSibling!.classList.contains("ga-msg-user")).toBe(true);
    expect(w.$$(".ga-msg")).toHaveLength(2);
  });

  it("hero: the start screen of 1.0.49, the picture above the greeting as a heading, the intro under it, the questions under a heading", async () => {
    const w = mount(undefined, { welcomeStyle: "hero", intro: INTRO, welcomeImageUrl: PIC, sections: true });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-start")).toBeNull();
    expect(w.$(".ga-greet")).toBeNull();
    expect(w.$(".ga-welcome > .ga-hello > img.ga-welcome-img")).not.toBeNull();
    expect(w.$(".ga-hello-text > h2")!.textContent).toBe("Buongiorno");
    expect(w.$(".ga-hello-text > p.ga-intro")!.textContent).toBe(INTRO);
    expect(w.$(".ga-section-title")!.textContent).toBe("Domande frequenti");
    expect(w.$(".ga-suggestion svg")).not.toBeNull();
    await ask(w);
    expect(w.$(".ga-start, .ga-welcome")).toBeNull();
  });
});

describe("opening the chat again with a conversation on this device (1.0.50)", () => {
  // Whether this tab had the chat open on its last page (sessionStorage): every test starts from a new tab.
  beforeEach(() => sessionStorage.clear());
  const msg = (m: Json) => ({ conversationId: "conv_1", citations: [], status: "complete", feedback: null, createdAt: OLD, ...m });
  const SECRET = "Il mio codice fiscale è nella pratica 42";
  const stored: Route = (path) => {
    if (path === "/v1/conversations/conv_1/messages") return json({ items: [msg({ id: "msg_u", role: "user", content: SECRET }), msg({ id: "msg_a", role: "assistant", content: "Ecco la pratica." })], nextCursor: null });
    if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD });
    return undefined;
  };
  const ASK = { resumeConversation: "ask" };
  type W = ReturnType<typeof mount>;
  const button = (w: W, text: string) => w.$$(".ga-resume .ga-btn").find((b) => b.textContent === text) as HTMLButtonElement;
  const shows = (w: W) => w.root.textContent!.includes(SECRET) || w.root.textContent!.includes("L'anagrafe è aperta");
  // The open has decided whether to ask (the panel is out of sight until then, also while other tabs answer).
  const decided = (w: W) => w.$(".ga-body")?.style.visibility !== "hidden";
  // A conversation kept on this device, in a new tab.
  const device = (more: Record<string, string> = {}) =>
    sessionStorage.clear() ??
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:active": `${Date.now() - 60_000}c`, ...more }));

  it("closed and opened again on the same page (a shared computer): the question, nothing of the conversation until Continue", async () => {
    const w = mount(undefined, ASK);
    await ask(w);
    expect(shows(w)).toBe(true);
    // The answer read out to screen readers is in the live region too.
    await until(() => w.root.textContent!.includes("Risposta pronta"));
    w.handle.close();
    w.handle.open();
    await until(() => w.$(".ga-resume"));
    expect(shows(w)).toBe(false);
    expect(w.$(".ga-msg")).toBeNull();
    expect(w.$(".ga-resume")!.getAttribute("role")).toBe("group");
    expect(w.$("#ga-resume-q")!.textContent).toBe("Continuare la conversazione precedente?");
    // One start at a time (1.0.54): the greeting, then the question; no list over or under it.
    expect(w.$(".ga-welcome + .ga-resume")).not.toBeNull();
    expect(w.$(".ga-greet h2")!.textContent).toBe("Buongiorno");
    expect(w.$$(".ga-suggestion, .ga-link-card, .ga-section-title")).toHaveLength(0);
    expect(button(w, "Continua")).toBeTruthy();
    expect(button(w, "Nuova conversazione")).toBeTruthy();
  });

  it("the start as a page (hero): the picture and the greeting, then the question, no empty heading; the lists after New conversation", async () => {
    device();
    const w = mount(undefined, { ...ASK, welcomeStyle: "hero", sections: true, welcomeImageUrl: "https://api.example/immagini/maia.png" }, stored);
    w.handle.open();
    await until(() => w.$(".ga-resume"));
    expect(w.$(".ga-welcome > .ga-hello > img.ga-welcome-img")).not.toBeNull();
    expect(w.$(".ga-hello-text > h2")!.textContent).toBe("Buongiorno");
    expect(w.$(".ga-welcome + .ga-resume")).not.toBeNull();
    expect(w.$$(".ga-section-title, .ga-suggestion, .ga-link-card")).toHaveLength(0);
    button(w, "Nuova conversazione").click();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-resume")).toBeNull();
    expect(w.$$(".ga-section-title").map((e) => e.textContent)).toEqual(["Domande frequenti", "Servizi online"]);
    expect(w.$$(".ga-section").every((s) => s.querySelector(".ga-suggestion, .ga-link-card"))).toBe(true);
  });

  it("a new page: asked first, nothing read from the server until Continue; Continue shows it", async () => {
    device();
    const w = mount(undefined, ASK, stored);
    w.handle.open();
    await until(() => w.$(".ga-resume"));
    await tick();
    expect(w.sent.some((r) => r.path.startsWith("/v1/conversations/conv_1"))).toBe(false);
    expect(shows(w)).toBe(false);
    button(w, "Continua").click();
    await until(() => w.root.textContent!.includes(SECRET));
    expect(w.$(".ga-resume")).toBeNull();
    expect(w.$$(".ga-msg").length).toBe(2);
  });

  it("Continue, then a question at once: Send waits for the conversation, the question kept in the box, then goes on in it", async () => {
    device();
    const w = mount(undefined, ASK, stored);
    w.handle.open();
    await until(() => w.$(".ga-resume"));
    button(w, "Continua").click();
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "E il sabato?";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    // Nothing goes while it loads (1.0.50): what was held comes back on screen first.
    expect(w.sent.some((r) => r.path.endsWith("/runs"))).toBe(false);
    await until(() => w.$$(".ga-msg-user").length === 1 && !w.$<HTMLButtonElement>(".ga-send")!.disabled);
    expect(input.value).toBe("E il sabato?");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => w.sent.some((r) => r.path === "/v1/conversations/conv_1/runs"));
    await until(() => w.$(".ga-msg-assistant .ga-actions") && w.$$(".ga-msg").length === 4);
    expect(w.sent.filter((r) => r.path === "/v1/conversations" && r.method === "POST")).toHaveLength(0);
    expect(w.$$(".ga-msg-user").map((m) => m.textContent)).toEqual([expect.stringContaining(SECRET), expect.stringContaining("E il sabato?")]);
    expect(input.value).toBe("");
  });

  it("New conversation: the old one goes from this device; a question instead of an answer starts a new one too", async () => {
    for (const how of ["button", "question"] as const) {
      device();
      const w = mount(undefined, ASK, stored);
      w.handle.open();
      await until(() => w.$(".ga-resume"));
      if (how === "button") {
        button(w, "Nuova conversazione").click();
        expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBeNull();
        expect(w.$(".ga-resume")).toBeNull();
        w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      } else {
        // The quick replies wait for the choice (1.0.54: not drawn under the question); the message box does not.
        expect(w.$(".ga-suggestion")).toBeNull();
        await until(() => !w.$<HTMLElement>(".ga-footer")!.inert);
        const input = w.$<HTMLTextAreaElement>(".ga-input")!;
        input.value = "Orari dell'anagrafe";
        input.dispatchEvent(new Event("input"));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      }
      await until(() => w.$(".ga-msg-assistant .ga-actions"));
      expect(w.$(".ga-resume"), how).toBeNull();
      expect(w.root.textContent!.includes(SECRET), how).toBe(false);
      expect(w.sent.filter((r) => r.path === "/v1/conversations" && r.method === "POST"), how).toHaveLength(1);
      expect(w.sent.some((r) => r.path === "/v1/conversations/conv_1/messages"), how).toBe(false);
      w.handle.destroy();
    }
  });

  it("left alone longer than resumeAfterMinutes: a new conversation, nothing asked; 0 never; a person handling it, never", async () => {
    const cases: [Json, Record<string, string>, boolean][] = [
      [ASK, { "m-ai-a:wgt_1:active": `${Date.now() - 31 * 60_000}c` }, true],
      [{ ...ASK, resumeAfterMinutes: 60 }, { "m-ai-a:wgt_1:active": `${Date.now() - 31 * 60_000}c` }, false],
      [{ ...ASK, resumeAfterMinutes: 0 }, { "m-ai-a:wgt_1:active": `${Date.now() - 48 * 3600_000}c` }, false],
      [ASK, { "m-ai-a:wgt_1:active": `${Date.now() - 31 * 60_000}c`, "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", t: Date.now() }) }, false],
    ];
    for (const [theme, more, fresh] of cases) {
      device(more);
      const w = mount(undefined, theme, stored);
      w.handle.open();
      await until(() => decided(w) && w.$(".ga-welcome"));
      await tick();
      const label = JSON.stringify([theme, more]);
      expect(!!w.$(".ga-resume"), label).toBe(!fresh);
      expect(localStorage.getItem("m-ai-a:wgt_1:conversation"), label).toBe(fresh ? null : "conv_1");
      w.handle.destroy();
    }
  });

  it("'continue' shows it as before; 'new' starts one; a page that opens the chat itself is asked too, without the focus", async () => {
    for (const [theme, open, want] of [
      [{ resumeConversation: "continue" }, false, "shown"],
      [{ resumeConversation: "new" }, false, "new"],
      [ASK, true, "asked"],
    ] as const) {
      device();
      const w = mount(undefined, theme, stored, { open });
      w.handle.open();
      await until(() => decided(w) && (w.$(".ga-welcome") || w.$(".ga-msg")));
      await tick();
      await tick();
      expect(!!w.$(".ga-resume"), want).toBe(want === "asked");
      expect(w.root.textContent!.includes(SECRET), want).toBe(want === "shown");
      if (open) expect(w.root.activeElement, want).toBeNull();
      w.handle.destroy();
    }
  });

  // Unset (1.0.54): a new conversation at each reopening, as in chat apps; the last one in History.
  const DEFAULT = { resumeConversation: undefined };
  const listed: Route = (path, method) =>
    path === "/v1/conversations" && method === "GET" ? json({ items: [{ id: "conv_1", title: "Anagrafe", createdAt: OLD, updatedAt: OLD }], nextCursor: null }) : stored(path, method);

  it("unset: closed and opened again, a new conversation, nothing asked or shown of the last one, which History lists", async () => {
    device();
    const w = mount(undefined, DEFAULT, listed);
    w.handle.open();
    await until(() => decided(w) && w.$(".ga-welcome"));
    await tick();
    expect(w.$(".ga-resume")).toBeNull();
    expect(shows(w)).toBe(false);
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBeNull();
    expect(w.sent.some((r) => r.path.startsWith("/v1/conversations/conv_1"))).toBe(false);
    expect(w.$(".ga-suggestion")).not.toBeNull();
    // History, in the menu: the last conversation is there, and opens.
    w.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click();
    const history = w.$$<HTMLButtonElement>("[role=menuitem]").find((b) => b.textContent === "Conversazioni")!;
    expect(history.hidden).toBe(false);
    history.click();
    await until(() => w.$(".ga-history-open"));
    expect(w.$$(".ga-history-open span").map((e) => e.textContent)).toEqual(["Anagrafe"]);
    w.$<HTMLButtonElement>(".ga-history-open")!.click();
    await until(() => w.root.textContent!.includes(SECRET));
  });

  it("unset: the new start leads back to the last conversation in one tap, quietly; not after New chat, nor with History off", async () => {
    const menuItem = (w: W, text: string) => w.$$<HTMLButtonElement>("[role=menuitem]").find((b) => b.textContent === text)!;
    for (const welcomeStyle of [undefined, "hero"]) {
      device();
      const w = mount(undefined, { ...DEFAULT, welcomeStyle }, listed);
      w.handle.open();
      await until(() => decided(w) && w.$(".ga-welcome .ga-previous"));
      const back = w.$<HTMLButtonElement>(".ga-previous")!;
      expect(back.textContent, welcomeStyle).toBe("Continua la conversazione precedente");
      // A row of its own under the greeting, before the lists (in view on a laptop).
      expect(back.previousElementSibling?.matches(welcomeStyle === "hero" ? ".ga-hello" : ".ga-greet"), welcomeStyle).toBe(true);
      expect(back.nextElementSibling?.querySelector(".ga-suggestion") ?? back.nextElementSibling?.matches(".ga-suggestions"), welcomeStyle).toBeTruthy();
      expect(w.$(".ga-suggestion")).not.toBeNull();
      expect(shows(w)).toBe(false);
      back.click();
      await until(() => w.root.textContent!.includes(SECRET));
      expect(w.$(".ga-previous")).toBeNull();
      w.handle.destroy();
    }
    // New chat from the new start: a start of its own, nothing leads back (History still lists it).
    device();
    const fresh = mount(undefined, DEFAULT, listed);
    fresh.handle.open();
    await until(() => decided(fresh) && fresh.$(".ga-previous"));
    fresh.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click();
    menuItem(fresh, "Nuova conversazione").click();
    await tick();
    expect(fresh.$(".ga-welcome")).not.toBeNull();
    expect(fresh.$(".ga-previous")).toBeNull();
    fresh.handle.destroy();
    // History off: nothing on this device leads back to it.
    device();
    const off = mount(undefined, DEFAULT, (path, method) =>
      path.endsWith("/config") ? json({ ...config(DEFAULT), features: { feedback: true, sources: true, history: false } }) : listed(path, method),
    );
    off.handle.open();
    await until(() => decided(off) && off.$(".ga-welcome"));
    await tick();
    expect(off.$(".ga-previous")).toBeNull();
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBeNull();
  });

  it("unset or 'new', with a person handling it or a request for one waiting: that conversation, never a new one", async () => {
    for (const theme of [DEFAULT, { resumeConversation: "new" }]) {
      for (const recent of [true, false]) {
        const at = Date.now() - (recent ? 60_000 : 31 * 60_000);
        device({ "m-ai-a:wgt_1:active": `${at}c`, "m-ai-a:wgt_1:handoff": JSON.stringify({ c: "conv_1", t: Date.now() }) });
        const w = mount(undefined, theme, stored);
        w.handle.open();
        const label = JSON.stringify([theme, recent]);
        await until(() => decided(w) && shows(w));
        expect(w.$(".ga-resume"), label).toBeNull();
        expect(localStorage.getItem("m-ai-a:wgt_1:conversation"), label).toBe("conv_1");
        w.handle.destroy();
      }
    }
  });

  it("unset: the next page of a tab that had the chat open shows the conversation as it was", async () => {
    device();
    sessionStorage.setItem("m-ai-a:wgt_1:open", "1");
    const w = mount(undefined, DEFAULT, stored);
    w.handle.open();
    await until(() => decided(w) && shows(w));
    expect(w.$(".ga-resume")).toBeNull();
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
  });

  it("another page in the same tab, left with the chat open: shown as it was; another tab, or a tab closed with it open: asked", async () => {
    // The page is left (hidden) with the chat open: only this tab keeps that.
    const first = mount(undefined, ASK);
    await ask(first);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete (document as { hidden?: boolean }).hidden;
    expect(sessionStorage.getItem("m-ai-a:wgt_1:open")).toBe("1");
    expect(localStorage.getItem("m-ai-a:wgt_1:active")).toMatch(/^\d+$/);
    first.handle.destroy();
    for (const [tab, asked] of [["same tab", false], ["another tab", true], ["no time kept", true]] as const) {
      device(tab === "no time kept" ? {} : {});
      if (tab === "no time kept") localStorage.removeItem("m-ai-a:wgt_1:active");
      if (tab === "same tab") sessionStorage.setItem("m-ai-a:wgt_1:open", "1");
      else sessionStorage.clear();
      const w = mount(undefined, ASK, stored);
      w.handle.open();
      await until(() => w.$(".ga-resume") || w.root.textContent!.includes(SECRET));
      expect(!!w.$(".ga-resume"), tab).toBe(asked);
      expect(w.root.textContent!.includes(SECRET), tab).toBe(!asked);
      w.handle.destroy();
    }
    sessionStorage.clear();
  });

  it("another tab has it open on screen now: not asked (it is in view there); that tab's panel closed, or another widget's tab: asked", async () => {
    device({ "m-ai-a:wgt_2:conversation": "conv_1" });
    for (const [other, asked] of [
      ["wgt_1 open", false],
      ["wgt_1 closed", true],
      ["wgt_2 open", true],
    ] as const) {
      sessionStorage.clear();
      const [widgetId, state] = other.split(" ");
      const a = mount(undefined, { resumeConversation: "continue" }, stored, { widgetId });
      a.handle.open();
      await until(() => a.root.textContent!.includes(SECRET));
      if (state === "closed") a.handle.close();
      // The other tab: its own sessionStorage.
      sessionStorage.clear();
      const b = mount(undefined, ASK, stored);
      b.handle.open();
      await until(() => b.$(".ga-resume") || b.root.textContent!.includes(SECRET));
      expect(!!b.$(".ga-resume"), other).toBe(asked);
      expect(b.root.textContent!.includes(SECRET), other).toBe(!asked);
      // The tab that was asked does not answer for the conversation it holds behind the question.
      if (asked) {
        sessionStorage.clear();
        const c = mount(undefined, ASK, stored);
        c.handle.open();
        await until(() => c.$(".ga-resume"));
        c.handle.destroy();
      }
      a.handle.destroy();
      b.handle.destroy();
    }
    sessionStorage.clear();
  });

  it("unset: another tab has it open on screen now: shown here too, not taken from it; that tab's panel closed: a new one", async () => {
    device();
    for (const [state, fresh] of [
      ["open", false],
      ["closed", true],
    ] as const) {
      sessionStorage.clear();
      localStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
      const a = mount(undefined, { resumeConversation: "continue" }, stored);
      a.handle.open();
      await until(() => a.root.textContent!.includes(SECRET));
      if (state === "closed") a.handle.close();
      // The other tab: its own sessionStorage.
      sessionStorage.clear();
      const b = mount(undefined, DEFAULT, stored);
      b.handle.open();
      await until(() => decided(b) && (b.$(".ga-welcome") || shows(b)));
      await tick();
      expect(b.$(".ga-resume"), state).toBeNull();
      expect(shows(b), state).toBe(!fresh);
      expect(localStorage.getItem("m-ai-a:wgt_1:conversation"), state).toBe(fresh ? null : "conv_1");
      a.handle.destroy();
      b.handle.destroy();
    }
    sessionStorage.clear();
  });

  it("closed before the settings were read: the next open still asks first", async () => {
    device();
    const w = mount(undefined, ASK, stored);
    w.handle.open();
    w.handle.close();
    // The settings come, and the other tabs would have answered, after the close.
    await tick(300);
    w.handle.open();
    await until(() => w.$(".ga-resume") || shows(w));
    await tick();
    expect(!!w.$(".ga-resume")).toBe(true);
    expect(shows(w)).toBe(false);
  });

  it("two tabs opening at the same moment, the conversation known only once the settings are read: both ask", async () => {
    // Session storage: the conversation is in this tab's sessionStorage, read once the settings say so.
    sessionStorage.clear();
    vi.stubGlobal("localStorage", memoryStorage({}));
    sessionStorage.setItem("m-ai-a:wgt_1:conversation", "conv_1");
    sessionStorage.setItem("m-ai-a:wgt_1:active", String(Date.now() - 60_000));
    const session: Route = (path, method) =>
      path.endsWith("/config") ? json({ ...config(ASK), features: { feedback: true, sources: true, history: true, storage: "session" } }) : stored(path, method);
    const a = mount(undefined, ASK, session);
    const b = mount(undefined, ASK, session);
    a.handle.open();
    b.handle.open();
    await until(() => (a.$(".ga-resume") || shows(a)) && (b.$(".ga-resume") || shows(b)));
    await tick();
    expect([!!a.$(".ga-resume"), !!b.$(".ga-resume")]).toEqual([true, true]);
    expect([shows(a), shows(b)]).toEqual([false, false]);
    sessionStorage.clear();
  });

  it("two tabs that showed the conversation, closed, opening again at the same moment: both ask; a tab still deciding does not answer", async () => {
    device();
    const a = mount(undefined, ASK, stored);
    const b = mount(undefined, ASK, stored);
    // Both show it (the second is not asked: the first has it on screen), then both close: its messages stay in memory.
    a.handle.open();
    await until(() => a.$(".ga-resume"));
    button(a, "Continua").click();
    await until(() => shows(a));
    b.handle.open();
    await until(() => decided(b) && (b.$(".ga-resume") || shows(b)));
    if (b.$(".ga-resume")) button(b, "Continua").click();
    await until(() => shows(b));
    // The focus on the page first: happy-dom cannot read one widget's focus while it is in the other's shadow root.
    document.body.appendChild(document.createElement("button")).focus();
    a.handle.close();
    b.handle.close();
    expect(sessionStorage.getItem("m-ai-a:wgt_1:open")).toBeNull();
    // Opened again within one probe: each asks the other, which is deciding too and has the messages in memory.
    a.handle.open();
    b.handle.open();
    await until(() => decided(a) && decided(b) && (a.$(".ga-resume") || shows(a)) && (b.$(".ga-resume") || shows(b)));
    await tick();
    expect([!!a.$(".ga-resume"), !!b.$(".ga-resume")]).toEqual([true, true]);
    expect([shows(a), shows(b)]).toEqual([false, false]);
    sessionStorage.clear();
  });

  it("the other tab on History, not on the conversation: asked", async () => {
    device();
    const routes: Route = (path, method) =>
      path === "/v1/conversations" && method === "GET"
        ? json({ items: [{ id: "conv_1", title: "Anagrafe", createdAt: OLD, updatedAt: OLD }], nextCursor: null })
        : stored(path, method);
    const a = mount(undefined, { resumeConversation: "continue" }, routes);
    a.handle.open();
    await until(() => a.root.textContent!.includes(SECRET));
    a.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click();
    a.$$("[role=menuitem]")[1]!.click(); // History
    await until(() => a.$(".ga-history-open"));
    // The other tab: its own sessionStorage.
    sessionStorage.clear();
    const b = mount(undefined, ASK, routes);
    b.handle.open();
    await until(() => b.$(".ga-resume") || b.root.textContent!.includes(SECRET));
    expect(!!b.$(".ga-resume")).toBe(true);
    expect(b.root.textContent!.includes(SECRET)).toBe(false);
    a.handle.destroy();
    b.handle.destroy();
    sessionStorage.clear();
  });

  it("a question sent while the open decides waits for it: nothing goes to the conversation asked about; it starts a new one", async () => {
    device();
    const fresh: Route = (path, method) =>
      path === "/v1/conversations" && method === "POST" ? json({ id: "conv_new", title: null, createdAt: OLD, updatedAt: OLD }) : stored(path, method);
    const w = mount(undefined, ASK, fresh);
    w.handle.open();
    // Until the open has decided: the message box out of reach, the panel busy for screen readers.
    expect(w.$(".ga-input")!.closest("[inert]")).not.toBeNull();
    expect(w.$(".ga-body")!.getAttribute("aria-busy")).toBe("true");
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Il codice fiscale di Mario";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    // Asked about the stored one: the question instead starts a new conversation.
    await until(() => w.sent.some((r) => r.path === "/v1/conversations" && r.method === "POST"));
    await tick();
    expect(w.sent.some((r) => r.path.startsWith("/v1/conversations/conv_1"))).toBe(false);
    expect(w.root.textContent!.includes(SECRET)).toBe(false);
    expect(w.$(".ga-msg-user")!.textContent).toContain("Il codice fiscale di Mario");
    expect(w.$(".ga-input")!.closest("[inert]")).toBeNull();
    expect(w.$(".ga-body")!.hasAttribute("aria-busy")).toBe(false);
  });

  it("a desktop open that shows the conversation: the focus in the message box once the chat has decided", async () => {
    device();
    // Settings that take a moment: the open's first focus finds the message box out of reach.
    const slow: Route = (path, method) =>
      path.endsWith("/config") ? new Promise((r) => setTimeout(() => r(json(config({ resumeConversation: "continue" }))), 150)) : stored(path, method);
    const w = mount(undefined, { resumeConversation: "continue" }, slow);
    w.handle.open();
    await until(() => decided(w) && shows(w));
    await tick();
    expect(w.root.activeElement).toBe(w.$(".ga-input"));
  });

  it("the question not answered: a reload, another page or a close and open asks again, and nothing of it is read", async () => {
    sessionStorage.clear();
    device();
    const before = localStorage.getItem("m-ai-a:wgt_1:active");
    const a = mount(undefined, ASK, stored);
    a.handle.open();
    await until(() => a.$(".ga-resume"));
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete (document as { hidden?: boolean }).hidden;
    a.handle.close();
    expect(localStorage.getItem("m-ai-a:wgt_1:active")).toBe(before);
    expect(sessionStorage.getItem("m-ai-a:wgt_1:open")).toBeNull();
    a.handle.open();
    await until(() => a.$(".ga-resume"));
    a.handle.destroy();
    const b = mount(undefined, ASK, stored);
    b.handle.open();
    await until(() => b.$(".ga-resume"));
    await tick();
    expect(shows(b)).toBe(false);
    expect([...a.sent, ...b.sent].some((r) => r.path.startsWith("/v1/conversations/conv_1"))).toBe(false);
  });

  it("closed and opened again: nothing of the conversation on screen while the settings are read", async () => {
    sessionStorage.clear();
    const w = mount(undefined, ASK);
    await ask(w);
    w.handle.close();
    w.handle.open();
    expect(w.$<HTMLElement>(".ga-body")!.style.visibility).toBe("hidden");
    await until(() => w.$(".ga-resume"));
    expect(w.$<HTMLElement>(".ga-body")!.style.visibility).toBe("");
  });

  it("the menu deletes the conversation from this device: History here no longer lists it; said to screen readers", async () => {
    const listed: Route = (path, method) =>
      path === "/v1/conversations" && method === "GET"
        ? json({ items: [{ id: "conv_1", title: "Anagrafe", createdAt: OLD, updatedAt: OLD }, { id: "conv_2", title: "Tari", createdAt: OLD, updatedAt: OLD }], nextCursor: null })
        : undefined;
    const w = mount(undefined, ASK, listed);
    await ask(w);
    w.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click();
    const item = w.$$("[role=menuitem]").find((b) => b.textContent === "Cancella conversazione")!;
    expect(item.hidden).toBe(false);
    item.click();
    // Asked first (1.0.55): the notice's «Cancella conversazione» deletes.
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
    w.$<HTMLButtonElement>(".ga-banner .ga-banner-text button")!.click();
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBeNull();
    expect(w.$(".ga-msg")).toBeNull();
    await until(() => w.root.textContent!.includes("Conversazione cancellata da questo dispositivo."));
    w.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click();
    w.$$("[role=menuitem]")[1]!.click(); // History
    await until(() => w.$(".ga-history-open"));
    expect(w.$$(".ga-history-open span").map((e) => e.textContent)).toEqual(["Tari"]);
  });

  it("messageAvatar 'hide': no picture beside the answers, which take the whole width", async () => {
    const w = mount(undefined, { messageIconUrl: "https://api.example/immagini/maia.png", messageAvatar: "hide" });
    await ask(w);
    expect(w.$(".ga-msg-icon")).toBeNull();
    expect(w.$(".ga-with-icon")).toBeNull();
  });
});

describe("dictation (1.0.50)", () => {
  /** A speech recognizer the test drives: what it hears, and how it ends. */
  class Recognizer {
    static all: Recognizer[] = [];
    lang = "";
    interimResults = false;
    continuous = false;
    onresult: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    calls: string[] = [];
    heard: [string, boolean][] = [];
    constructor() {
      Recognizer.all.push(this);
    }
    start() {
      this.calls.push("start");
    }
    stop() {
      this.calls.push("stop");
    }
    abort() {
      this.calls.push("abort");
    }
    /** Results so far (each final or not), as the browser sends all of them each time. */
    hear(...words: [string, boolean][]) {
      this.heard.push(...words);
      const results = this.heard.map(([text, isFinal]) => Object.assign([{ transcript: text }], { isFinal }));
      this.onresult?.({ resultIndex: 0, results });
    }
    /** The interim result becomes final with these words. */
    settle(text: string) {
      this.heard[this.heard.length - 1] = [text, true];
      this.hear();
    }
  }
  const voiceOn = (path: string) => (path.endsWith("/config") ? json({ ...config(), features: { feedback: true, sources: true, history: true, voice: true } }) : undefined);
  const start = async (route: Route = voiceOn) => {
    Recognizer.all = [];
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = Recognizer;
    const w = mount(undefined, {}, route);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    const mic = w.$<HTMLButtonElement>(".ga-mic")!;
    const bar = w.$(".ga-dictation")!;
    return { w, input, mic, bar, listen: () => (mic.click(), Recognizer.all.at(-1)!) };
  };
  afterEach(() => void delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition);

  it("listens across pauses, shows the words as heard, and keeps them with Done", async () => {
    const { w, input, mic, bar, listen } = await start();
    expect(bar.hidden).toBe(true);
    const rec = listen();
    expect([rec.continuous, rec.interimResults, rec.lang]).toEqual([true, true, "it"]);
    expect(bar.hidden).toBe(false);
    expect(w.$(".ga-dict-status")!.textContent).toBe(IT.listening);
    expect(w.$(".ga-dict-status")!.getAttribute("role")).toBe("status");
    expect(w.$(".ga-dict-time")!.textContent).toBe("0:00");
    expect(mic.getAttribute("aria-pressed")).toBe("true");
    rec.hear(["come pago", false]);
    expect(input.value).toBe("come pago");
    rec.settle("come pago la");
    rec.hear([" tari", false]);
    expect(input.value).toBe("come pago la tari");
    w.$<HTMLButtonElement>(".ga-dict-ok")!.click();
    expect(rec.calls).toEqual(["start", "stop"]);
    expect(w.$(".ga-dict-status")!.textContent).toBe(IT.voiceFinishing);
    // The last words the browser sends after stop are taken, then it ends.
    rec.settle(" tari?");
    rec.onend!();
    expect(input.value).toBe("come pago la tari?");
    expect(bar.hidden).toBe(true);
    expect(mic.getAttribute("aria-pressed")).toBe("false");
    expect(w.$(".ga-dict-ok")!.getAttribute("aria-label")).toBe(IT.voiceKeep);
    expect(w.$(".ga-dict-x")!.getAttribute("aria-label")).toBe(IT.voiceDiscard);
  });

  it("sends what is in the box: words the browser hands over after that go nowhere", async () => {
    const { w, input, listen } = await start();
    const rec = listen();
    rec.hear(["come pago la tari", false]);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(rec.calls).toEqual(["start", "abort"]);
    expect(input.value).toBe("");
    // Chrome still delivers the final words of a stopped recognition.
    rec.settle("come pago la tari");
    rec.onend!();
    expect(input.value).toBe("");
    await until(() => w.$(".ga-msg-user"));
    expect(w.$(".ga-msg-user .ga-bubble")!.textContent).toBe("come pago la tari");
  });

  it("Cancel and Esc take the dictated words away and keep what was there before", async () => {
    const { w, input, listen } = await start();
    input.value = "Buongiorno,";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    let rec = listen();
    rec.hear(["vorrei sapere", false]);
    expect(input.value).toBe("Buongiorno, vorrei sapere");
    w.$<HTMLButtonElement>(".ga-dict-x")!.click();
    expect(rec.calls).toEqual(["start", "abort"]);
    expect(input.value).toBe("Buongiorno,");
    expect(w.$(".ga-dictation")!.hidden).toBe(true);
    rec = listen();
    rec.hear(["orari", false]);
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    input.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(input.value).toBe("Buongiorno,");
    expect(w.$(".ga-panel")!.classList.contains("ga-open")).toBe(true);
  });

  it("keeps what the visitor types while it listens", async () => {
    const { input, listen } = await start();
    const rec = listen();
    rec.hear(["certificato di", false]);
    // Typed after the words: they stay as they are; what is heard next comes after the typing.
    input.value = "certificato di residenza per";
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    rec.settle("certificato di");
    expect(input.value).toBe("certificato di residenza per");
    rec.hear(["mio figlio", false]);
    expect(input.value).toBe("certificato di residenza per mio figlio");
    // Typed before the words: they move along.
    input.value = "Un certificato di residenza per mio figlio";
    input.setSelectionRange(3, 3);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    rec.settle("mio figlio minorenne");
    expect(input.value).toBe("Un certificato di residenza per mio figlio minorenne");
  });

  it("says why it stopped, briefly, and hides the button only where there is no speech service", async () => {
    const { w, mic, listen } = await start();
    const banner = () => w.$(".ga-banner")?.textContent ?? "";
    let rec = listen();
    rec.onerror!({ error: "not-allowed" });
    expect(banner()).toContain(IT.voiceDenied);
    expect(mic.hidden).toBe(false);
    rec = listen();
    rec.onerror!({ error: "audio-capture" });
    expect(banner()).toContain(IT.voiceNoMic);
    rec = listen();
    rec.onerror!({ error: "no-speech" });
    expect(banner()).toContain(IT.voiceNoSpeech);
    rec = listen();
    rec.onerror!({ error: "network" });
    expect(banner()).toContain(IT.voiceNetwork);
    rec = listen();
    rec.onerror!({ error: "service-not-allowed" });
    expect(banner()).toContain(IT.voiceUnavailable);
    expect(mic.hidden).toBe(true);
    expect(w.$(".ga-dictation")!.hidden).toBe(true);
  });

  it("words typed before where the dictated words go move them; phrases a phone repeats count once", async () => {
    const { input, listen } = await start();
    input.value = "Ciao";
    input.dispatchEvent(new Event("input"));
    input.setSelectionRange(4, 4);
    const rec = listen();
    // Typed at the start before a word is heard.
    input.value = "Buongiorno. Ciao";
    input.setSelectionRange(12, 12);
    input.dispatchEvent(new Event("input"));
    rec.hear(["come stai", true]);
    expect(input.value).toBe("Buongiorno. Ciao come stai");
    // Chrome on Android: each new result repeats the ones before.
    rec.hear(["come stai bene", true]);
    expect(input.value).toBe("Buongiorno. Ciao come stai bene");
  });

  it("stops by itself after a silence, keeping the words", async () => {
    const { input, listen } = await start();
    const rec = listen();
    rec.hear(["orari anagrafe", true]);
    const now = Date.now.bind(Date);
    const later = vi.spyOn(Date, "now").mockImplementation(() => now() + 9000);
    await until(() => rec.calls.includes("stop"), 2000);
    later.mockRestore();
    expect(input.value).toBe("orari anagrafe");
  });

  it("words dictated as the chat closes go with the conversation held behind the question: back with Continue, gone with New conversation", async () => {
    for (const choice of ["Continua", "Nuova conversazione"]) {
      // A new visitor each time: the conversation of the last one would be asked about at once.
      sessionStorage.clear();
      localStorage.clear();
      const { w, input, listen } = await start((path, method) => {
        if (path.endsWith("/config")) return json({ ...config({ resumeConversation: "ask" }), features: { feedback: true, sources: true, history: true, voice: true } });
        if (path === "/v1/conversations/conv_1/messages" && method === "GET") return json({ items: [], nextCursor: null });
        if (path === "/v1/conversations/conv_1" && method === "GET") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD });
        return undefined;
      });
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => w.$(".ga-msg-assistant .ga-actions"));
      listen().hear(["e il sabato", false]);
      w.handle.close();
      w.handle.open();
      await until(() => w.$(".ga-resume"));
      // Out of sight while the question shows (a shared computer).
      expect(input.value, choice).toBe("");
      (w.$$(".ga-resume .ga-btn").find((b) => b.textContent === choice) as HTMLButtonElement).click();
      await until(() => !w.$(".ga-resume"));
      await tick();
      expect(input.value, choice).toBe(choice === "Continua" ? "e il sabato" : "");
      w.handle.destroy();
    }
  });
});

describe("files picked (1.0.50)", () => {
  const PNG_BYTES = new Uint8Array([1, 2, 3]);
  /** The upload answers when the test says. */
  const gate = () => {
    let open!: (r: Response) => void;
    return { wait: new Promise<Response>((r) => (open = r)), open };
  };
  const filesOn = (route?: Route): Route => (path, method, body, init) =>
    route?.(path, method, body, init) ??
    (path.endsWith("/config") ? json({ ...config(), features: { ...(config().features as Json), attachments: true, files: true } }) : undefined);
  const stored = (id: string, name: string) => json({ id, conversationId: "conv_1", name, mediaType: "image/png", size: 3, createdAt: OLD }, 201);
  const pick = (w: ReturnType<typeof mount>, ...files: File[]) => {
    const input = w.$<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { configurable: true, get: () => files });
    input.dispatchEvent(new Event("change"));
  };
  const png = (name: string) => new File([PNG_BYTES], name, { type: "image/png" });

  it("uploads a file as soon as it is picked, with its progress; Send waits for it, then sends it without uploading again", async () => {
    const up = gate();
    let uploads = 0;
    const w = mount(undefined, {}, filesOn((path, method) => (path === "/v1/conversations/conv_1/attachments" && method === "POST" ? (uploads++, up.wait) : undefined)));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    pick(w, png("ricevuta.png"));
    await until(() => w.$(".ga-tray-bar"));
    expect(uploads).toBe(1);
    expect(w.$(".ga-tray-bar")!.getAttribute("aria-label")).toBe(IT.uploading.replace("{name}", "ricevuta.png"));
    const send = w.$<HTMLButtonElement>(".ga-send")!;
    expect(send.disabled).toBe(true);
    up.open(stored("att_1", "ricevuta.png"));
    await until(() => !w.$(".ga-tray-bar"));
    expect(send.disabled).toBe(false);
    // Sent alone: no words made up for the visitor.
    send.click();
    await until(() => w.sent.some((r) => r.path === "/v1/conversations/conv_1/runs"));
    expect(w.sent.find((r) => r.path === "/v1/conversations/conv_1/runs")!.body).toMatchObject({ content: "", attachmentIds: ["att_1"] });
    expect(uploads).toBe(1);
    await until(() => w.$(".ga-msg-user .ga-images"));
    expect(w.$(".ga-msg-user .ga-bubble")).toBeNull();
  });

  it("a question waits for a picture still being made smaller: it is never sent without it", async () => {
    let ready!: () => void;
    vi.stubGlobal("createImageBitmap", () => new Promise((r) => (ready = () => r({ width: 10, height: 10, close() {} }))));
    const w = mount(undefined, {}, filesOn((path, method) => (path === "/v1/conversations/conv_1/attachments" && method === "POST" ? stored("att_1", "foto.png") : undefined)));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const box = w.$<HTMLTextAreaElement>(".ga-input")!;
    box.value = "Che cos'è?";
    box.dispatchEvent(new Event("input"));
    const send = w.$<HTMLButtonElement>(".ga-send")!;
    expect(send.disabled).toBe(false);
    pick(w, png("foto.png"));
    expect(send.disabled).toBe(true);
    expect(w.$(".ga-tray")!.hidden).toBe(false);
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await tick();
    expect(w.sent.some((r) => r.path.endsWith("/runs"))).toBe(false);
    expect(box.value).toBe("Che cos'è?");
    ready();
    await until(() => !send.disabled);
    expect(w.$(".ga-tray-reading")).toBeNull();
    send.click();
    await until(() => w.sent.some((r) => r.path === "/v1/conversations/conv_1/runs"));
    expect(w.sent.find((r) => r.path === "/v1/conversations/conv_1/runs")!.body).toMatchObject({ content: "Che cos'è?", attachmentIds: ["att_1"] });
  });

  it("names each refused file, with a retry where it may help; Send says what to do meanwhile", async () => {
    let fail = true;
    const w = mount(undefined, {}, filesOn((path, method) =>
      path === "/v1/conversations/conv_1/attachments" && method === "POST" ? (fail ? json({ error: { code: "internal_error", message: "x" } }, 503) : stored("att_2", "foto.png")) : undefined,
    ));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    pick(w, png("foto.png"), new File([new Uint8Array([0, 1])], "setup.exe", { type: "application/x-msdownload" }));
    await until(() => w.$(".ga-tray-retry"));
    const errors = w.$(".ga-tray-error")!;
    expect(errors.getAttribute("role")).toBe("alert");
    // What happened, then the retry: the error's own "try again" beside it read as the word twice.
    const line = [...errors.querySelectorAll("p")].find((p) => p.textContent!.startsWith("foto.png"))!;
    expect(line.textContent).toBe(`foto.png: ${IT.uploadFailed} ${IT.retry}`);
    expect(line.textContent!.match(/riprova/gi)).toHaveLength(1);
    expect(errors.textContent).toContain(`setup.exe: ${IT.fileUnsupported}`);
    // The accepted formats show once a file was refused.
    expect(w.$(".ga-attach-hint")!.hidden).toBe(false);
    w.$<HTMLButtonElement>(".ga-send")!.click();
    expect(w.$(".ga-banner")!.textContent).toContain(IT.filesNotReady);
    expect(w.sent.some((r) => r.path.endsWith("/runs"))).toBe(false);
    fail = false;
    w.$<HTMLButtonElement>(".ga-tray-retry")!.click();
    await until(() => !w.$(".ga-tray-retry"));
    expect(w.$(".ga-tray-bad")).toBeNull();
  });

  it("says a picture the server cannot read is damaged, and that an SVG is a type not accepted (1.0.50)", async () => {
    const w = mount(undefined, {}, filesOn((path, method) =>
      path === "/v1/conversations/conv_1/attachments" && method === "POST" ? json({ error: { code: "file_unreadable", message: "the image is damaged" } }, 400) : undefined,
    ));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    pick(w, png("foto.png"), new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], "logo.svg", { type: "image/svg+xml" }));
    await until(() => w.$(".ga-tray-bad"));
    const errors = w.$(".ga-tray-error")!.textContent!;
    expect(errors).toContain(`foto.png: ${IT.imageDamaged}`);
    expect(errors).toContain(`logo.svg: ${IT.fileUnsupported}`);
    expect(w.$(".ga-tray-retry")).toBeNull();
  });

  it("a file taken off the tray stops its upload, or is removed from the server", async () => {
    const up = gate();
    let signal: AbortSignal | undefined;
    const w = mount(undefined, {}, filesOn((path, method, _b, init) => {
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return (signal = init?.signal ?? undefined), up.wait;
      if (path === "/v1/conversations/conv_1/attachments/att_3" && method === "DELETE") return json(undefined, 204);
      return undefined;
    }));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    pick(w, png("a.png"));
    await until(() => signal);
    w.$<HTMLButtonElement>(".ga-tray-x")!.click();
    expect(signal!.aborted).toBe(true);
    const up2 = gate();
    w.handle.destroy();
    const v = mount(undefined, {}, filesOn((path, method) => {
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return up2.wait;
      if (path === "/v1/conversations/conv_1/attachments/att_3" && method === "DELETE") return json(undefined, 204);
      return undefined;
    }));
    v.handle.open();
    await until(() => v.$(".ga-suggestion"));
    pick(v, png("b.png"));
    up2.open(stored("att_3", "b.png"));
    await until(() => v.sent.some((r) => r.method === "POST" && r.path.endsWith("/attachments")) && v.$(".ga-tray-item") && !v.$(".ga-tray-busy"));
    v.$<HTMLButtonElement>(".ga-tray-x")!.click();
    await until(() => v.sent.some((r) => r.method === "DELETE" && r.path.endsWith("/att_3")));
  });

  it("sends files to the person handling the chat", async () => {
    const w = mount(undefined, {}, filesOn((path, method) => {
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return stored("att_4", "documento.png");
      if (path === "/v1/conversations/conv_1/runs") return json({ error: { code: "conflict", message: "human mode", details: { mode: "human" } } }, 409);
      if (path === "/v1/conversations/conv_1" && method === "GET") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, mode: "human", agentName: "Maria Rossi" });
      if (path === "/v1/conversations/conv_1/messages" && method === "POST")
        return json({ id: "msg_p", conversationId: "conv_1", role: "user", content: "", citations: [], status: "complete", feedback: null, createdAt: OLD, attachments: [{ id: "att_4", mediaType: "image/png", name: "documento.png", size: 3 }] }, 201);
      return undefined;
    }));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    pick(w, png("documento.png"));
    await until(() => w.$(".ga-tray-item") && !w.$(".ga-tray-bar"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.sent.some((r) => r.path === "/v1/conversations/conv_1/messages" && r.method === "POST"));
    expect(w.sent.find((r) => r.path === "/v1/conversations/conv_1/messages" && r.method === "POST")!.body).toEqual({ content: "", attachmentIds: ["att_4"] });
  });

  it("to a person who took over: pictures and files, also when the assistant's model reads neither", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    let mode = "assistant";
    const w = mount(undefined, {}, (path, method) => {
      if (path.endsWith("/config")) return json({ ...config(), features: { ...(config().features as Json), attachments: false, files: false, attachmentsToPerson: true } });
      if (path === "/v1/conversations/conv_1/messages" && method === "GET") return json({ items: [], nextCursor: null });
      if (path === "/v1/conversations/conv_1" && method === "GET") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, mode, agentName: mode === "human" ? "Maria Rossi" : null });
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return json({ id: "att_6", conversationId: "conv_1", name: "modulo.pdf", mediaType: "application/pdf", size: 3, createdAt: OLD }, 201);
      if (path === "/v1/conversations/conv_1/messages" && method === "POST")
        return json({ id: "msg_q", conversationId: "conv_1", role: "user", content: "Ecco", citations: [], status: "complete", feedback: null, createdAt: OLD, attachments: [{ id: "att_6", mediaType: "application/pdf", name: "modulo.pdf", size: 3 }] }, 201);
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-input"));
    await tick();
    // With the assistant, whose model reads no files: no "+".
    expect(w.$<HTMLButtonElement>(".ga-attach")!.hidden).toBe(true);
    w.handle.destroy();
    mode = "human";
    const v = mount(undefined, {}, (path, method) => {
      if (path.endsWith("/config")) return json({ ...config(), features: { ...(config().features as Json), attachments: false, files: false, attachmentsToPerson: true } });
      if (path === "/v1/conversations/conv_1/messages" && method === "GET") return json({ items: [], nextCursor: null });
      if (path === "/v1/conversations/conv_1" && method === "GET") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, mode, agentName: "Maria Rossi" });
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return json({ id: "att_6", conversationId: "conv_1", name: "modulo.pdf", mediaType: "application/pdf", size: 3, createdAt: OLD }, 201);
      if (path === "/v1/conversations/conv_1/messages" && method === "POST")
        return json({ id: "msg_q", conversationId: "conv_1", role: "user", content: "Ecco", citations: [], status: "complete", feedback: null, createdAt: OLD, attachments: [{ id: "att_6", mediaType: "application/pdf", name: "modulo.pdf", size: 3 }] }, 201);
      return undefined;
    });
    v.handle.open();
    await until(() => v.$<HTMLButtonElement>(".ga-attach") && !v.$<HTMLButtonElement>(".ga-attach")!.hidden);
    const accept = v.$<HTMLInputElement>("input[type=file]")!.accept;
    expect(accept).toContain("image/png");
    expect(accept).toContain("application/pdf");
    pick(v, new File(["pdf"], "modulo.pdf", { type: "application/pdf" }));
    await until(() => v.$(".ga-tray-item") && !v.$(".ga-tray-busy"));
    const input = v.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Ecco";
    input.dispatchEvent(new Event("input"));
    v.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => v.sent.some((r) => r.path === "/v1/conversations/conv_1/messages" && r.method === "POST"));
    expect(v.sent.find((r) => r.path === "/v1/conversations/conv_1/messages" && r.method === "POST")!.body).toEqual({ content: "Ecco", attachmentIds: ["att_6"] });
    expect(v.sent.filter((r) => r.path === "/v1/conversations/conv_1/runs")).toEqual([]);
  });

  it("handed back as the files were sent: nothing goes to the assistant by itself; files it cannot read leave the tray, named", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    let back = false;
    const v = mount(undefined, {}, (path, method) => {
      if (path.endsWith("/config")) return json({ ...config(), features: { ...(config().features as Json), attachments: false, files: false, attachmentsToPerson: true } });
      if (path === "/v1/conversations/conv_1/messages" && method === "GET") return json({ items: [], nextCursor: null });
      if (path === "/v1/conversations/conv_1" && method === "GET") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, ...(back ? { mode: "assistant", agentName: null } : { mode: "human", agentName: "Maria Rossi" }) });
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return json({ id: "att_7", conversationId: "conv_1", name: "modulo.pdf", mediaType: "application/pdf", size: 3, createdAt: OLD }, 201);
      if (path === "/v1/conversations/conv_1/attachments/att_7" && method === "DELETE") return json(undefined, 204);
      if (path === "/v1/conversations/conv_1/messages" && method === "POST") {
        back = true;
        return json({ error: { code: "conflict", message: "assistant mode", details: { mode: "assistant" } } }, 409);
      }
      return undefined;
    });
    v.handle.open();
    await until(() => v.$<HTMLButtonElement>(".ga-attach") && !v.$<HTMLButtonElement>(".ga-attach")!.hidden);
    pick(v, new File(["pdf"], "modulo.pdf", { type: "application/pdf" }));
    await until(() => v.$(".ga-tray-item") && !v.$(".ga-tray-busy"));
    const input = v.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Ecco";
    input.dispatchEvent(new Event("input"));
    v.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => v.sent.some((r) => r.method === "DELETE" && r.path.endsWith("/att_7")));
    expect(v.sent.filter((r) => r.path === "/v1/conversations/conv_1/runs")).toEqual([]);
    expect(v.$(".ga-tray-item")).toBeNull();
    expect(v.$(".ga-tray-error")!.textContent).toContain(`modulo.pdf: ${IT.filesUnavailable}`);
    expect(input.value).toBe("Ecco");
    expect(v.$<HTMLButtonElement>(".ga-attach")!.hidden).toBe(true);
  });

  /**
   * A person handles conv_1 (this tab had it open, so the first open shows it); a picture picked for them and words in
   * the box; the chat closed and opened again: the question shows. `pictures`: the assistant's model sees pictures too.
   * `route` answers first; `upload` answers the picture's upload (default: stored as att_8); `settings` go into the
   * settings, whose answer waits for what `settingsWait` returns; `closing` runs before the close, `reopened` as the chat
   * is opened again.
   */
  const heldWithPicture = async (
    opts: { pictures?: boolean; route?: Route; upload?: () => Response; settings?: Json; settingsWait?: () => Promise<void> | null; reopened?: (w: ReturnType<typeof mount>) => Promise<void>; closing?: (w: ReturnType<typeof mount>) => void } = {},
  ) => {
    sessionStorage.clear();
    sessionStorage.setItem("m-ai-a:wgt_1:open", "1");
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const w = mount(undefined, { resumeConversation: "ask" }, (path, method, body, init) => {
      const own = opts.route?.(path, method, body, init);
      if (own) return own;
      if (path.endsWith("/config")) {
        const settings = json({ ...config({ resumeConversation: "ask" }), mainLocale: "it", texts: { en: { name: "Town office", greeting: "Good morning", suggestions: [], links: [] } }, languages: { it: { name: "Italiano" }, en: { name: "English" } }, features: { ...(config().features as Json), attachments: !!opts.pictures, files: false, attachmentsToPerson: true }, ...opts.settings });
        const wait = opts.settingsWait?.();
        return wait ? wait.then(() => settings) : settings;
      }
      if (path === "/v1/conversations/conv_1/messages" && method === "GET") return json({ items: [], nextCursor: null });
      if (path === "/v1/conversations/conv_1" && method === "GET") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, mode: "human", agentName: "Maria Rossi" });
      if (path === "/v1/conversations/conv_1/attachments" && method === "POST") return opts.upload?.() ?? stored("att_8", "foto.png");
      if (path === "/v1/conversations/conv_1/attachments/att_8" && method === "DELETE") return json(undefined, 204);
      if (path === "/v1/conversations/conv_1/messages" && method === "POST")
        return json({ id: "msg_r", conversationId: "conv_1", role: "user", content: "Ecco la foto", citations: [], status: "complete", feedback: null, createdAt: OLD, attachments: [{ id: "att_8", mediaType: "image/png", name: "foto.png", size: 3 }] }, 201);
      if (path === "/v1/conversations" && method === "POST") return json({ id: "conv_2", title: null, createdAt: OLD, updatedAt: OLD });
      return undefined;
    });
    const attach = () => w.$<HTMLButtonElement>(".ga-attach")!;
    w.handle.open();
    await until(() => attach() && !attach().hidden && w.$<HTMLTextAreaElement>(".ga-input")!.placeholder === IT.messagePerson);
    pick(w, png("foto.png"));
    await until(() => w.$(".ga-tray-item") && !w.$(".ga-tray-busy"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "Ecco la foto";
    input.dispatchEvent(new Event("input"));
    opts.closing?.(w);
    w.handle.close();
    w.handle.open();
    await opts.reopened?.(w);
    await until(() => w.$(".ga-resume"));
    await tick();
    const choose = (text: string) => (w.$$(".ga-resume .ga-btn").find((b) => b.textContent === text) as HTMLButtonElement).click();
    const toPerson = () => w.sent.filter((r) => r.path === "/v1/conversations/conv_1/messages" && r.method === "POST");
    const created = () => w.sent.filter((r) => r.path === "/v1/conversations" && r.method === "POST");
    return { w, input, attach, choose, toPerson, created };
  };
  const CHOOSE_FIRST = "Per allegare un file occorre prima scegliere «Continua» o «Nuova conversazione».";
  /** Nothing of the held draft on screen or read out: no picture, no file name, no words. */
  const draftHidden = (w: ReturnType<typeof mount>, label: string) => {
    expect(w.$$(".ga-tray-item"), label).toHaveLength(0);
    expect(w.$<HTMLElement>(".ga-tray")!.hidden, label).toBe(true);
    expect(w.$<HTMLTextAreaElement>(".ga-input")!.value, label).toBe("");
    expect(w.root.textContent, label).not.toContain("foto.png");
    expect(w.root.textContent, label).not.toContain("Ecco la foto");
    expect(w.$$("img").filter((i) => i.getAttribute("src")?.startsWith("blob:")), label).toEqual([]);
  };

  it("opened again after a close: nothing of the draft or of who answers shows or is read out while the chat decides whether to ask, also while the settings are read again", async () => {
    for (const slow of [false, true]) {
      // What of the draft a visitor sees or hears at each moment from the open to the question.
      const seen: string[][] = [];
      let reads = 0;
      let release = () => {};
      const waiting = new Promise<void>((r) => (release = r));
      const shown = (el: Element | null) => {
        for (let e = el as HTMLElement | null; e; e = e.parentElement) if (e.hidden || e.style.visibility === "hidden" || e.style.display === "none") return false;
        return !!el;
      };
      const draftShown = (w: ReturnType<typeof mount>) => {
        const input = w.$<HTMLTextAreaElement>(".ga-input")!;
        return [
          ...(shown(input) && input.value ? [`words: ${input.value}`] : []),
          ...w.$$(".ga-tray-item").filter(shown).map(() => "picture"),
          ...(/foto|Ecco/.test(w.$(".ga-sr[aria-live]")?.textContent ?? "") ? ["read out"] : []),
          // Who answers in it: the conversation's, as nothing of it shows until Continue.
          ...(w.$(".ga-title h2")!.textContent!.includes("Maria Rossi") ? ["title"] : []),
        ];
      };
      const { w } = await heldWithPicture({
        // Operator hours whose closing time has passed: the settings are read again at each open, here slowly after the close.
        settings: slow ? { handoff: { enabled: true, url: null, label: null, availability: { open: true, closesAt: OLD } } } : {},
        settingsWait: () => (slow && ++reads > 1 ? waiting : null),
        // The person's last message, read out as it came (the live region keeps it).
        closing: (v) => void (v.$(".ga-sr[aria-live]")!.textContent = "Maria Rossi: Mi mandi la foto del contatore?"),
        reopened: async (v) => {
          seen.push(draftShown(v));
          for (let i = 0; i < 30 && !v.$(".ga-resume"); i++) {
            await tick(10);
            if (!v.$(".ga-resume")) seen.push(draftShown(v));
            if (i === 10) release();
          }
          release();
        },
      });
      const label = slow ? "settings read again" : "settings as read";
      expect(seen.length, label).toBeGreaterThan(1);
      expect(seen.filter((s) => s.length), label).toEqual([]);
      if (slow) expect(reads, label).toBeGreaterThan(1);
      // Then the question, the draft put away behind it, the box in sight again.
      expect(shown(w.$(".ga-input")), label).toBe(true);
      expect(draftShown(w), label).toEqual([]);
      w.handle.destroy();
    }
  });

  it("closed with a picture picked for the person and asked whether to continue: out of sight until Continue brings it back; New conversation deletes it", async () => {
    for (const [choice, pictures] of [
      ["Continua", false],
      ["Nuova conversazione", false],
      ["Continua", true],
    ] as const) {
      const label = `${choice}, pictures ${pictures}`;
      const { w, input, attach, choose, toPerson, created } = await heldWithPicture({ pictures });
      // While the question shows: nothing of the draft (a shared computer), still uploaded; the "+" waits for the choice.
      draftHidden(w, label);
      expect(w.sent.some((r) => r.method === "DELETE"), label).toBe(false);
      expect(attach().hidden, label).toBe(true);
      // The hidden draft counts nowhere: Send with the box empty does nothing.
      expect(w.$<HTMLButtonElement>(".ga-send")!.disabled, label).toBe(true);
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await tick();
      expect(created(), label).toEqual([]);
      expect(toPerson(), label).toEqual([]);
      choose(choice);
      if (choice === "Continua") {
        // The person and the "+" back, the words and the picture with them, ready: sent, not uploaded again.
        await until(() => !attach().hidden && w.$(".ga-tray-item"));
        expect(input.value, label).toBe("Ecco la foto");
        expect(w.$(".ga-tray-error"), label).toBeNull();
        expect(toPerson(), label).toEqual([]);
        w.$<HTMLButtonElement>(".ga-send")!.click();
        await until(() => toPerson().length);
        expect(toPerson()[0]!.body, label).toEqual({ content: "Ecco la foto", attachmentIds: ["att_8"] });
        expect(w.sent.filter((r) => r.method === "POST" && r.path.endsWith("/attachments")), label).toHaveLength(1);
        expect(w.sent.some((r) => r.method === "DELETE"), label).toBe(false);
      } else {
        // The draft goes with the old conversation: its upload deleted, its words dropped.
        await until(() => w.sent.some((r) => r.method === "DELETE" && r.path === "/v1/conversations/conv_1/attachments/att_8"));
        draftHidden(w, label);
      }
      w.handle.destroy();
    }
  });

  it("words typed while the question shows: sent, they start a new conversation and the held draft goes; with Continue they follow its words", async () => {
    for (const how of ["send", "continue"] as const) {
      const { w, input, choose, toPerson, created } = await heldWithPicture();
      input.value = "Che orari avete?";
      input.dispatchEvent(new Event("input"));
      // Typing alone discards nothing.
      expect(w.sent.some((r) => r.method === "DELETE"), how).toBe(false);
      if (how === "send") {
        w.$<HTMLButtonElement>(".ga-send")!.click();
        await until(() => created().length && w.sent.some((r) => r.method === "DELETE" && r.path === "/v1/conversations/conv_1/attachments/att_8"));
        expect(toPerson(), how).toEqual([]);
        expect(w.$$(".ga-tray-item"), how).toHaveLength(0);
        expect(w.root.textContent, how).not.toContain("Ecco la foto");
      } else {
        choose("Continua");
        await until(() => w.$(".ga-tray-item") && !w.$(".ga-resume"));
        expect(input.value, how).toBe("Ecco la foto\nChe orari avete?");
        expect(toPerson(), how).toEqual([]);
        expect(created(), how).toEqual([]);
      }
      w.handle.destroy();
    }
  });

  it("while Continue loads, Send does nothing; failed, the question is back, the draft still out of sight, words typed meanwhile kept", async () => {
    let release!: () => void;
    let gate = new Promise<void>((r) => (release = r));
    let slow = false;
    let fails = true;
    const { w, input, choose, toPerson, created } = await heldWithPicture({
      route: (path, method) =>
        slow && path === "/v1/conversations/conv_1/messages" && method === "GET" ? gate.then(() => (fails ? json({ error: { code: "internal_error", message: "x" } }, 503) : json({ items: [], nextCursor: null }))) : undefined,
    });
    slow = true;
    choose("Continua");
    await tick();
    expect(w.$(".ga-resume .ga-btn-primary")!.getAttribute("aria-busy")).toBe("true");
    input.value = "Ancora";
    input.dispatchEvent(new Event("input"));
    expect(w.$<HTMLButtonElement>(".ga-send")!.disabled).toBe(true);
    w.$<HTMLButtonElement>(".ga-send")!.click();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await tick();
    release();
    await until(() => w.$(".ga-banner") && w.$(".ga-resume"));
    await tick(300);
    expect(created()).toEqual([]);
    expect(toPerson()).toEqual([]);
    expect(w.sent.some((r) => r.method === "DELETE")).toBe(false);
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
    expect(w.$$(".ga-tray-item")).toHaveLength(0);
    expect(input.value).toBe("Ancora");
    expect(w.root.textContent).not.toContain("Ecco la foto");
    // Loaded this time: the draft back with the words typed meanwhile; nothing sent by itself.
    fails = false;
    gate = new Promise<void>((r) => (release = r));
    choose("Continua");
    await tick();
    release();
    await until(() => !w.$(".ga-resume") && w.$(".ga-tray-item"));
    await tick(100);
    expect(input.value).toBe("Ecco la foto\nAncora");
    expect(toPerson()).toEqual([]);
    expect(created()).toEqual([]);
  });

  it("a picture whose upload failed comes back with Continue, its Riprova to the same conversation: none started, nothing lost", async () => {
    let fail = true;
    const { w, input, choose, toPerson, created } = await heldWithPicture({
      upload: () => (fail ? json({ error: { code: "internal_error", message: "busy" } }, 503) : stored("att_8", "foto.png")),
    });
    // Out of sight while the question shows, its retry too.
    expect(w.$(".ga-tray-retry")).toBeNull();
    choose("Continua");
    await until(() => w.$(".ga-tray-retry") && !w.$(".ga-resume"));
    fail = false;
    w.$<HTMLButtonElement>(".ga-tray-retry")!.click();
    await until(() => !w.$(".ga-tray-retry") && !w.$(".ga-tray-busy"));
    expect(created()).toEqual([]);
    expect(localStorage.getItem("m-ai-a:wgt_1:conversation")).toBe("conv_1");
    expect(input.value).toBe("Ecco la foto");
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => toPerson().length);
    expect(toPerson()[0]!.body).toEqual({ content: "Ecco la foto", attachmentIds: ["att_8"] });
    expect(w.sent.filter((r) => r.method === "POST" && r.path.endsWith("/attachments")).map((r) => r.path)).toEqual([
      "/v1/conversations/conv_1/attachments",
      "/v1/conversations/conv_1/attachments",
    ]);
  });

  it("the question stays until the visitor chooses, nothing of the draft with it: opened again, History and back, another language, a Continue that failed", async () => {
    let down = false;
    const { w, input, choose, toPerson } = await heldWithPicture({
      route: (path, method) => (down && path === "/v1/conversations/conv_1/messages" && method === "GET" ? json({ error: { code: "internal_error", message: "x" } }, 503) : undefined),
    });
    // Another person at the same computer, the same page: closed and opened again, the question, nothing of the draft.
    w.handle.close();
    w.handle.open();
    await until(() => w.$(".ga-resume"));
    await tick(200);
    expect(w.root.activeElement).toBe(w.$(".ga-resume .ga-btn-primary"));
    draftHidden(w, "opened again");
    // To History and back: the question again, not an empty chat.
    w.$$("[role=menuitem]")[1]!.click();
    await until(() => !w.$(".ga-resume") && !w.$<HTMLButtonElement>("[data-role=back]")!.hidden);
    draftHidden(w, "History");
    w.$<HTMLButtonElement>("[data-role=back]")!.click();
    await until(() => w.$(".ga-resume"));
    draftHidden(w, "back");
    // Another language: the question in it, still nothing of the draft.
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    w.$$("[role=menuitemradio]")[1]!.click();
    await until(() => w.$(".ga-panel")!.lang === "en" && w.$(".ga-resume"));
    draftHidden(w, "English");
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    w.$$("[role=menuitemradio]")[0]!.click();
    await until(() => w.$(".ga-panel")!.lang === "it" && w.$(".ga-resume"));
    // Continue, and the server fails: the reason, and the question again with the focus on Continue; the draft still hidden.
    down = true;
    choose("Continua");
    await until(() => w.$(".ga-resume") && w.$(".ga-banner"));
    await until(() => w.root.activeElement === w.$(".ga-resume .ga-btn-primary"));
    expect(w.$(".ga-banner")!.textContent).not.toBe("");
    draftHidden(w, "Continue failed");
    expect(w.sent.some((r) => r.method === "DELETE")).toBe(false);
    // The banner closed with its ×: the focus back on Continue, not in the box (a phone's keyboard).
    w.$<HTMLButtonElement>(".ga-banner button")!.click();
    expect(w.root.activeElement).toBe(w.$(".ga-resume .ga-btn-primary"));
    // Tried again: the conversation, the person, the words and the picture.
    down = false;
    choose("Continua");
    await until(() => !w.$(".ga-resume") && !w.$<HTMLButtonElement>(".ga-attach")!.hidden && w.$(".ga-tray-item"));
    expect(input.value).toBe("Ecco la foto");
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => toPerson().length);
    expect(toPerson()[0]!.body).toEqual({ content: "Ecco la foto", attachmentIds: ["att_8"] });
  });

  it("a picture pasted or dropped while the question shows: a note to choose first; a file dropped where none is taken never leaves the page", async () => {
    const { w, input } = await heldWithPicture();
    const files = [png("altra.png")];
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files, getData: () => "" } });
    input.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    // Guidance, not an error.
    expect(w.$(".ga-banner")!.textContent).toContain(CHOOSE_FIRST);
    expect(w.$(".ga-banner")!.classList.contains("ga-banner-info")).toBe(true);
    w.$<HTMLButtonElement>(".ga-banner button")?.click();
    const drag = (v: ReturnType<typeof mount>, type: string) => {
      const dataTransfer = { types: ["Files"], files, dropEffect: "copy" };
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "dataTransfer", { value: dataTransfer });
      v.$(".ga-panel")!.dispatchEvent(e);
      return { prevented: e.defaultPrevented, effect: dataTransfer.dropEffect };
    };
    // The pointer does not promise a copy.
    expect(drag(w, "dragover")).toEqual({ prevented: true, effect: "none" });
    expect(drag(w, "drop").prevented).toBe(true);
    expect(w.$(".ga-banner")!.textContent).toContain(CHOOSE_FIRST);
    expect(w.$$(".ga-tray-item")).toHaveLength(0);
    w.handle.destroy();
    // A chat that takes no files: the browser does not open the file, and the visitor reads why.
    const v = mount();
    v.handle.open();
    await until(() => v.$(".ga-suggestion"));
    expect(v.$<HTMLButtonElement>(".ga-attach")!.hidden).toBe(true);
    expect(drag(v, "dragover")).toEqual({ prevented: true, effect: "none" });
    expect(drag(v, "drop").prevented).toBe(true);
    expect(v.$(".ga-banner")!.textContent).toContain(IT.filesUnavailable);
  });

  it("opens a sent picture inside the chat, and closes it with Esc, focus back on the picture", async () => {
    const w = mount(undefined, {}, filesOn((path, method) => (path === "/v1/conversations/conv_1/attachments" && method === "POST" ? stored("att_5", "foto.png") : undefined)));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    pick(w, png("foto.png"));
    await until(() => w.$(".ga-tray-item") && !w.$(".ga-tray-bar"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$<HTMLButtonElement>(".ga-msg-user button.ga-image:not([disabled])"));
    const thumb = w.$<HTMLButtonElement>(".ga-msg-user button.ga-image")!;
    thumb.click();
    const viewer = w.$(".ga-viewer")!;
    expect(viewer.getAttribute("role")).toBe("dialog");
    expect(viewer.getAttribute("aria-modal")).toBe("true");
    expect(w.root.activeElement).toBe(w.$(".ga-viewer-x"));
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    w.$(".ga-viewer-x")!.dispatchEvent(esc);
    expect(w.$(".ga-viewer")).toBeNull();
    expect(w.root.activeElement).toBe(thumb);
    expect(w.$(".ga-panel")!.classList.contains("ga-open")).toBe(true);
  });

  it("on a phone's full-screen chat, keeps Tab and Esc inside the picture, and closes the picture with the chat", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 640px"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    const w = mount(undefined, {}, filesOn((path, method) => (path === "/v1/conversations/conv_1/attachments" && method === "POST" ? stored("att_5", "foto.png") : undefined)));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    pick(w, png("foto.png"));
    await until(() => w.$(".ga-tray-item") && !w.$(".ga-tray-bar"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$<HTMLButtonElement>(".ga-msg-user button.ga-image:not([disabled])"));
    w.$<HTMLButtonElement>(".ga-msg-user button.ga-image")!.click();
    // What the panel sees of the keys pressed in the picture (its focus trap moves the focus on Tab, Esc closes it).
    const seen: string[] = [];
    w.$(".ga-panel")!.addEventListener("keydown", (e) => seen.push((e as KeyboardEvent).key));
    const key = (k: string, shiftKey = false) => w.$(".ga-viewer-x")!.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true, composed: true }));
    key("Tab");
    key("Tab", true);
    expect(w.root.activeElement).toBe(w.$(".ga-viewer-x"));
    key("Escape");
    expect(seen).toEqual([]);
    expect(w.$(".ga-viewer")).toBeNull();
    expect(w.$(".ga-panel")!.classList.contains("ga-open")).toBe(true);
    // Closed with the picture open: reopened, the chat shows the conversation, not the picture.
    w.$<HTMLButtonElement>(".ga-msg-user button.ga-image")!.click();
    expect(w.$(".ga-viewer")).not.toBeNull();
    w.handle.close();
    expect(w.$(".ga-viewer")).toBeNull();
    w.handle.open();
    expect(w.$(".ga-viewer")).toBeNull();
  });
});

describe("the built-in wording follows whom the organization serves (1.0.55, config sector)", () => {
  /** The settings of an organization that is not a public administration (no `sector`), or of one (`public`). */
  const settings = (sector: "public" | null, extra: Json = {}, theme: Json = {}): Json => {
    const { sector: _public, ...others } = config(theme);
    return { ...others, ...(sector ? { sector } : {}), ...extra };
  };
  const verifiedAnswer = (sector: "public" | null): Route => (path) => {
    if (path.endsWith("/config")) return json(settings(sector));
    if (path !== "/v1/runs/run_1/events") return undefined;
    const citations = [{ index: 1, documentId: "d1", title: "Orari", url: "https://www.comune.example.com/orari", snippet: "", verified: true }];
    const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: ANSWER, citations, status: "complete", feedback: null, createdAt: OLD };
    return sse([["message.started", { messageId: "msg_a" }], ["message.completed", { message }], ["run.completed", { usage: null }]]);
  };

  for (const [sector, links, verified] of [
    [null, "Link utili", "Verificata dal team"],
    ["public", "Servizi online", "Verificata dalla redazione"],
  ] as const) {
    const who = sector ? "a public administration" : "any other organization";

    it(`${who}: the links' title on Home is «${links}»`, async () => {
      const w = mount("institutional", {}, (path) => (path.endsWith("/config") ? json(settings(sector)) : undefined));
      w.handle.open();
      await until(() => w.$(".ga-links"));
      expect(w.$$(".ga-section-title").map((e) => e.textContent)).toEqual([links]);
    });

    it(`${who}: the links' title on the paused screen is «${links}»`, async () => {
      const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? json(settings(sector, { paused: { mode: "notice" } })) : undefined));
      w.handle.open();
      await until(() => w.$(".ga-paused .ga-section-title"));
      expect(w.$(".ga-paused .ga-section-title")!.textContent).toBe(links);
    });

    it(`${who}: the widget's own links title comes before the built-in one`, async () => {
      const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? json(settings(sector, { paused: { mode: "notice" } }, { linksTitle: "Dove trovare aiuto" })) : undefined));
      w.handle.open();
      await until(() => w.$(".ga-paused .ga-section-title"));
      expect(w.$(".ga-paused .ga-section-title")!.textContent).toBe("Dove trovare aiuto");
    });

    it(`${who}: a verified answer among the sources reads «${verified}»`, async () => {
      const w = mount(undefined, {}, verifiedAnswer(sector));
      await ask(w);
      await until(() => w.$(".ga-source-verified"));
      expect(w.$(".ga-source-verified")!.textContent).toBe(`✓ ${verified}`);
    });
  }
});

describe("the end of a conversation, the AI notice folded, the sideways suggestions (1.0.55)", () => {
  /** The answer as the server would date it (`at`, ms since the epoch). */
  const answeredAt =
    (at: number): Route =>
    (path) => {
      if (path !== "/v1/runs/run_1/events") return undefined;
      const message = { id: "msg_a", conversationId: "conv_1", role: "assistant", content: ANSWER, citations: [], status: "complete", feedback: null, createdAt: new Date(at).toISOString() };
      return sse([
        ["message.started", { messageId: "msg_a" }],
        ["message.delta", { messageId: "msg_a", text: ANSWER }],
        ["message.completed", { message }],
        ["run.completed", { usage: null }],
      ]);
    };
  it("«Nuova conversazione» under an answer the visitor said helped, last in the conversation; it starts a new one", async () => {
    const w = mount(undefined, {}, answeredAt(Date.now()));
    await ask(w);
    expect(w.$(".ga-end")).toBeNull();
    w.$<HTMLButtonElement>(".ga-actions button[data-rating=up]")!.click();
    await until(() => w.$(".ga-end"));
    expect(w.$(".ga-body")!.lastElementChild).toBe(w.$(".ga-end"));
    expect(w.$(".ga-end-btn")!.textContent).toBe(IT.newChat);
    w.$<HTMLButtonElement>(".ga-end-btn")!.click();
    await until(() => w.$(".ga-suggestion") && !w.$(".ga-msg-assistant"));
    expect(w.$(".ga-end")).toBeNull();
  });

  it("a new question takes the row away; an answer not rated has none", async () => {
    const w = mount(undefined, {}, answeredAt(Date.now()));
    await ask(w);
    w.$<HTMLButtonElement>(".ga-actions button[data-rating=up]")!.click();
    await until(() => w.$(".ga-end"));
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "E il sabato?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$$(".ga-msg-user").length === 2);
    expect(w.$(".ga-end")).toBeNull();
    await until(() => w.$$(".ga-msg-assistant .ga-actions").length === 2);
    expect(w.$(".ga-end")).toBeNull();
  });

  it("an answer left alone: the row comes IDLE_MS after this page had it, whatever time the server's clock gave it", async () => {
    // The server dates the answer long ago (a visitor's clock ahead of it): no row yet.
    const w = mount(undefined, {}, answeredAt(Date.now() - 10 * IDLE_MS));
    await ask(w);
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-end")).toBeNull();
    // IDLE_MS later by the visitor's clock (a vote looks again): the row, last.
    const real = Date.now.bind(Date);
    const later = vi.spyOn(Date, "now").mockImplementation(() => real() + IDLE_MS + 1000);
    try {
      w.$<HTMLButtonElement>(".ga-actions button[data-rating=down]")!.click();
      await until(() => w.$(".ga-end"));
      expect(w.$(".ga-body")!.lastElementChild).toBe(w.$(".ga-end"));
    } finally {
      later.mockRestore();
    }
  });

  it("the row's label follows a language switch, the conversation staying on screen", async () => {
    const languages = { mainLocale: "it", texts: { en: { name: "Town office", greeting: "Good morning", suggestions: [], links: [] } }, languages: { it: { name: "Italiano" }, en: { name: "English" } } };
    const w = mount(undefined, {}, (path, method, body, init) => (path.endsWith("/config") ? json({ ...config(), ...languages }) : answeredAt(Date.now())(path, method, body, init)));
    await ask(w);
    w.$<HTMLButtonElement>(".ga-actions button[data-rating=up]")!.click();
    await until(() => w.$(".ga-end"));
    expect(w.$(".ga-end-btn")!.textContent).toBe(IT.newChat);
    w.$<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    w.$$<HTMLButtonElement>("[role=menuitemradio]")[1]!.click();
    await until(() => w.$(".ga-panel")!.lang === "en");
    await until(() => w.$(".ga-end-btn")?.textContent === STRINGS.en.newChat);
    expect(w.$$(".ga-msg-assistant")).toHaveLength(1);
  });

  /** The widget with the AI notice `disclaimer` set in the console (null: none, the widget's own) and a privacy page. */
  const noticed = (disclaimer: string | null) =>
    mount(undefined, { privacyUrl: "https://www.comune.example.com/privacy" }, (path, method, body, init) =>
      path.endsWith("/config") ? json({ ...config({ privacyUrl: "https://www.comune.example.com/privacy" }), assistant: { ...(config().assistant as Json), disclaimer } }) : answeredAt(Date.now())(path, method, body, init),
    );

  it("the widget's own AI notice: one short line from the start (1.0.56), which opens the whole text with the focus", async () => {
    const w = noticed(null);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const d = w.$(".ga-disclaimer")!;
    const short = d.querySelector<HTMLButtonElement>(".ga-brief")!;
    expect(short.textContent).toBe(IT.disclaimerShort);
    expect(short.getAttribute("aria-expanded")).toBe("false");
    expect(d.querySelector(".ga-full")!.textContent).toBe(IT.disclaimerDefault);
    // Nothing between the short line and the privacy link that could stand alone at a line's end.
    expect(d.textContent).not.toContain("\u00b7");
    expect([...d.children].map((el) => el.tagName)).toEqual(["BUTTON", "SPAN", "A"]);
    // The whole text is hidden while the short line stands before it.
    expect(STYLES).toContain(".ga-brief+.ga-full{display:none}");
    expect(STYLES).toMatch(/@media \(pointer:coarse\)\{\.ga-brief\{min-height:44px\}/);
    // The same after an answer.
    w.$<HTMLButtonElement>(".ga-suggestion")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    w.$<HTMLButtonElement>(".ga-brief")!.click();
    expect(w.$(".ga-brief")).toBeNull();
    expect(w.root.activeElement).toBe(w.$(".ga-full"));
  });

  it("no row while a person has the conversation, even under an answer the visitor said helped", async () => {
    const OLD_AT = new Date(Date.now() - 60_000).toISOString();
    const item = (m: Json) => ({ conversationId: "conv_1", citations: [], status: "complete", feedback: null, createdAt: OLD_AT, ...m });
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:active": `${Date.now() - 60_000}c` }));
    const w = mount(undefined, {}, (path) => {
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [item({ id: "msg_u", role: "user", content: "Orari?" }), item({ id: "msg_a", role: "assistant", content: ANSWER, feedback: "up" })], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD_AT, updatedAt: OLD_AT, mode: "human", agentName: "Maria Rossi" });
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    await until(() => w.$<HTMLTextAreaElement>(".ga-input")!.placeholder === IT.messagePerson);
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-end")).toBeNull();
  });

  it("an answer left alone: the row comes by itself IDLE_MS later", async () => {
    const w = mount(undefined, {}, answeredAt(Date.now()));
    await ask(w);
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      // Looked at again (a vote), its timer now a fake one.
      w.$<HTMLButtonElement>(".ga-actions button[data-rating=down]")!.click();
      await vi.advanceTimersByTimeAsync(10);
      expect(w.$(".ga-end")).toBeNull();
      await vi.advanceTimersByTimeAsync(IDLE_MS);
      expect(w.$(".ga-body")!.lastElementChild).toBe(w.$(".ga-end"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("no row under the question whether to continue, even for an answer the visitor said helped", async () => {
    const w = mount(undefined, { resumeConversation: "ask" }, answeredAt(Date.now()));
    await ask(w);
    w.$<HTMLButtonElement>(".ga-actions button[data-rating=up]")!.click();
    await until(() => w.$(".ga-end"));
    w.handle.close();
    w.handle.open();
    await until(() => w.$(".ga-resume"));
    await new Promise((r) => setTimeout(r, 50));
    expect(w.$(".ga-end")).toBeNull();
  });

  it("the widget's own notice saved in the console as it is (a seeded setup) folds like the default; any other text stays whole", async () => {
    const w = noticed(IT.disclaimerDefault);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$(".ga-brief")).not.toBeNull();
    const other = noticed(`${IT.disclaimerDefault} `.replace("errori.", "errori!"));
    other.handle.open();
    await until(() => other.$(".ga-suggestion"));
    expect(other.$(".ga-brief")).toBeNull();
  });

  it("an opened notice stays open, the focus on it, when a conversation event draws the notice again", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const at = new Date(Date.now() - 60_000).toISOString();
    const item = (m: Json) => ({ conversationId: "conv_1", citations: [], status: "complete", feedback: null, createdAt: at, ...m });
    let push: (frames: string) => void = () => undefined;
    const w = mount(undefined, {}, (path, method, body, init) => {
      if (path.endsWith("/config")) return json({ ...config(), assistant: { ...(config().assistant as Json), disclaimer: null } });
      if (path === "/v1/conversations/conv_1/events") {
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            push = (frames) => c.enqueue(enc.encode(frames));
            push(": ready\nid: 7\n\n");
            init!.signal!.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
          },
        });
        return { ok: true, status: 200, headers: new Headers(), body: stream } as unknown as Response;
      }
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [item({ id: "msg_u", role: "user", content: "Orari?" }), item({ id: "msg_a", role: "assistant", content: ANSWER })], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: at, updatedAt: at, handoffRequestedAt: null, mode: "assistant", agentName: null });
      return answeredAt(Date.now())(path, method, body, init);
    });
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant .ga-actions") && w.$(".ga-brief"));
    w.$<HTMLButtonElement>(".ga-brief")!.click();
    const text = w.$(".ga-full");
    expect(w.root.activeElement).toBe(text);
    const conv = { id: "conv_1", title: null, createdAt: at, updatedAt: at, handoffRequestedAt: null, mode: "assistant", agentName: null };
    push(`id: 8\ndata: ${JSON.stringify({ id: 8, conversationId: "conv_1", ts: at, type: "conversation.updated", data: { conversation: conv } })}\n\n`);
    await new Promise((r) => setTimeout(r, 100));
    expect(w.$(".ga-brief")).toBeNull();
    expect(w.$(".ga-full")).toBe(text);
    expect(w.root.activeElement).toBe(text);
  });

  it("a tab restored 20 minutes after the visitor last used it: the row at once under its last answer, by the visitor's clock", async () => {
    sessionStorage.clear();
    sessionStorage.setItem("m-ai-a:wgt_1:open", "1");
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:active": `${Date.now() - 20 * 60_000}c` }));
    const at = new Date().toISOString();
    const item = (m: Json) => ({ conversationId: "conv_1", citations: [], status: "complete", feedback: null, createdAt: at, ...m });
    const w = mount(undefined, {}, (path) => {
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [item({ id: "msg_u", role: "user", content: "Orari?" }), item({ id: "msg_a", role: "assistant", content: ANSWER })], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: at, updatedAt: at, handoffRequestedAt: null, mode: "assistant", agentName: null });
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant"));
    await until(() => w.$(".ga-end"));
    expect(w.$(".ga-body")!.lastElementChild).toBe(w.$(".ga-end"));
  });

  it("Continue on the question whether to continue: no row at once under the answer chosen (the visitor just acted)", async () => {
    sessionStorage.clear();
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1", "m-ai-a:wgt_1:active": `${Date.now() - 20 * 60_000}c` }));
    const at = new Date().toISOString();
    const item = (m: Json) => ({ conversationId: "conv_1", citations: [], status: "complete", feedback: null, createdAt: at, ...m });
    const w = mount(undefined, { resumeConversation: "ask" }, (path) => {
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [item({ id: "msg_u", role: "user", content: "Orari?" }), item({ id: "msg_a", role: "assistant", content: ANSWER })], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: at, updatedAt: at, handoffRequestedAt: null, mode: "assistant", agentName: null });
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-resume"));
    expect(w.$(".ga-end")).toBeNull();
    (w.$$(".ga-resume .ga-btn").find((b) => b.textContent === "Continua") as HTMLButtonElement).click();
    await until(() => w.$(".ga-msg-assistant"));
    await new Promise((r) => setTimeout(r, 150));
    expect(w.$(".ga-end")).toBeNull();
  });

  it("no row while a request for a person waits, even under an AI answer the visitor said helped", async () => {
    const w = mount(undefined, {}, (path, method, body, init) => {
      if (path.endsWith("/config")) return json({ ...config(), handoff: { enabled: true, url: null, label: null } });
      if (path === "/v1/conversations/conv_1/handoff" && method === "POST") return json({ message: "Un operatore risponderà qui.", url: null, requestedAt: OLD });
      if (path === "/v1/conversations/conv_1/events") return conversationEvents([]);
      return answeredAt(Date.now())(path, method, body, init);
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(`button[aria-label="${IT.talkToHuman}"]`)!.click();
    await until(() => w.sent.some((r) => r.path === "/v1/conversations/conv_1/handoff"));
    await new Promise((r) => setTimeout(r, 50));
    // The request waits; the next question still goes to the AI, whose answer the visitor rates.
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "E il sabato?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$(".ga-msg-assistant .ga-actions button[data-rating=up]"));
    w.$<HTMLButtonElement>(".ga-msg-assistant .ga-actions button[data-rating=up]")!.click();
    await new Promise((r) => setTimeout(r, 100));
    expect(w.$(".ga-msg-assistant .ga-actions button[data-rating=up]")!.getAttribute("aria-pressed")).toBe("true");
    expect(w.$(".ga-end")).toBeNull();
  });

  it("History's delete runs once however often it is pressed, and moves the focus only from its own row", async () => {
    let deletes = 0;
    let answer: (r: Response) => void = () => undefined;
    const w = mount(undefined, {}, (path, method) => {
      if (path === "/v1/conversations" && method === "GET")
        return json({ items: [{ id: "conv_2", title: "Tari", createdAt: OLD, updatedAt: OLD }, { id: "conv_3", title: "Orari", createdAt: OLD, updatedAt: OLD }], nextCursor: null });
      if (path === "/v1/conversations/conv_2" && method === "DELETE") return (deletes++, new Promise<Response>((r) => (answer = r)));
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    w.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click();
    w.$$<HTMLButtonElement>("[role=menuitem]").find((b) => b.textContent === IT.history)!.click();
    await until(() => w.$(".ga-history-item"));
    const del = w.$<HTMLButtonElement>(`.ga-history-item button[aria-label="${IT.deleteConversation}"]`)!;
    del.click();
    (w.$$(".ga-banner-text button")[0] as HTMLButtonElement).click();
    await tick();
    expect(del.getAttribute("aria-busy")).toBe("true");
    // Pressed again while it deletes: nothing asked, nothing sent.
    del.click();
    expect(w.$(".ga-banner")).toBeNull();
    // The visitor moves on to the menu meanwhile: the focus stays there after the delete.
    const other = w.$<HTMLButtonElement>(".ga-menu-wrap > button")!;
    other.focus();
    answer(json(undefined, 204));
    await until(() => w.$$(".ga-history-item").length === 1);
    expect(deletes).toBe(1);
    expect(w.$(".ga-banner")).toBeNull();
    expect(w.root.activeElement).toBe(other);
  });

  it("an AI notice the site wrote stays whole after the first answer, however long", async () => {
    const LONG = "Servizio sperimentale basato su intelligenza artificiale: le risposte non sostituiscono gli atti ufficiali del sito.";
    const w = noticed(LONG);
    await ask(w);
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(w.$(".ga-full")!.textContent).toBe(LONG);
    expect(w.$(".ga-brief")).toBeNull();
  });

  it("a notice of one line stays as the site wrote it", async () => {
    const w = mount(undefined, {}, answeredAt(Date.now()));
    await ask(w);
    expect(w.$(".ga-full")!.textContent).toBe("Risposte automatiche.");
    expect(w.$(".ga-brief")).toBeNull();
  });

  const PRIVACY = "https://www.comune.example.com/privacy";
  /** The widget with the notice shown at `aiNotice` (undefined: a widget saved before 1.0.56) and a privacy page. */
  const told = (aiNotice: string | undefined, disclaimer: string | null = null, theme: Json = {}, route?: Route) =>
    mount(undefined, {}, (path, method, body, init) =>
      path.endsWith("/config")
        ? json({ ...config({ privacyUrl: PRIVACY, ...(aiNotice ? { aiNotice } : {}), ...theme }), assistant: { ...(config().assistant as Json), disclaimer } })
        : (route?.(path, method, body, init) ?? answeredAt(Date.now())(path, method, body, init)),
    );
  const menuLink = (w: ReturnType<typeof mount>) => w.$<HTMLAnchorElement>(".ga-menu a[role=menuitem]")!;

  it.each([["bubble", ".ga-greet > .ga-told"], ["hero", ".ga-hello-text > .ga-told"]])("aiNotice start (1.0.56): once under the greeting (%s), nothing under the input box, before and after an answer", async (welcomeStyle, where) => {
    const w = told("start", null, { welcomeStyle });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const line = () => w.$$(".ga-body .ga-disclaimer");
    expect(w.$(where)).toBe(line()[0]);
    expect(line()).toHaveLength(1);
    // A window under 600 px high hides the notices but those with this class.
    expect(line()[0]!.classList.contains("ga-notes-open")).toBe(true);
    expect(line()[0]!.querySelector(".ga-brief")!.textContent).toBe(IT.disclaimerShort);
    // One quiet line: the notice alone, the privacy link is in the menu.
    expect(line()[0]!.querySelector("a")).toBeNull();
    expect(menuLink(w)).not.toBeNull();
    expect(w.$(".ga-footer .ga-disclaimer")!.hidden).toBe(true);
    expect(w.$<HTMLButtonElement>(".ga-notes-btn")!.hidden).toBe(true);
    await ask(w);
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(line()).toHaveLength(1);
    // Above the visitor's question.
    expect(line()[0]!.compareDocumentPosition(w.$(".ga-msg-user")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(w.$(".ga-footer .ga-disclaimer")!.hidden).toBe(true);
    // The tag on the answer stays, and the press opens the whole text.
    expect(w.$(".ga-msg-assistant .ga-ai")).not.toBeNull();
    line()[0]!.querySelector("button")!.click();
    expect(line()[0]!.querySelector("button")).toBeNull();
    expect(w.root.activeElement!.textContent).toBe(IT.disclaimerDefault);
  });

  it("aiNotice start: a chat that opens on a conversation has the notice as its first line, once; a new conversation has it under the greeting again", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const item = (m: Json) => ({ conversationId: "conv_1", citations: [], status: "complete", feedback: null, createdAt: OLD, ...m });
    const w = told("start", null, {}, (path) => {
      if (path === "/v1/conversations/conv_1/messages") return json({ items: [item({ id: "msg_u", role: "user", content: "Orari?" }), item({ id: "msg_a", role: "assistant", content: ANSWER })], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: null, mode: "assistant", agentName: null });
      return undefined;
    });
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(w.$$(".ga-body .ga-told")).toHaveLength(1);
    expect(w.$(".ga-body")!.firstElementChild!.classList.contains("ga-told")).toBe(true);
    // The next question adds no other.
    const input = w.$<HTMLTextAreaElement>(".ga-input")!;
    input.value = "E il sabato?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    await until(() => w.$$(".ga-msg-user").length === 2);
    expect(w.$$(".ga-body .ga-told")).toHaveLength(1);
    w.$$<HTMLButtonElement>("[role=menuitem]").find((b) => b.textContent === IT.newChat)!.click();
    await until(() => w.$(".ga-suggestion"));
    expect(w.$$(".ga-body .ga-told")).toHaveLength(1);
    expect(w.$(".ga-greet > .ga-told")).not.toBeNull();
  });

  it("aiNotice start: none on Home, where no conversation starts yet", async () => {
    vi.stubGlobal("localStorage", memoryStorage());
    const w = mount(undefined, {}, (path) =>
      path.endsWith("/config")
        ? json({ ...config({ aiNotice: "start" }), features: { feedback: true, sources: true, history: true, helpCenter: true } })
        : path === "/v1/help/collections"
          ? json({ items: [] })
          : undefined,
    );
    w.handle.open();
    await until(() => w.$(".ga-ask"));
    expect(w.$(".ga-told")).toBeNull();
    w.$<HTMLButtonElement>(".ga-ask")!.click();
    await until(() => !w.$(".ga-footer")!.hidden);
    expect(w.$$(".ga-body .ga-told")).toHaveLength(1);
  });

  it("aiNotice start: a text the site wrote stands word for word, not folded", async () => {
    const LONG = "Servizio sperimentale basato su intelligenza artificiale: le risposte non sostituiscono gli atti ufficiali del sito.";
    const w = told("start", LONG);
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const line = w.$(".ga-body .ga-told")!;
    expect(line.querySelector(".ga-full")!.textContent).toBe(LONG);
    expect(line.querySelector("button")).toBeNull();
  });

  it.each(["start", "always"])("aiNotice %s: a notice given by the page (strings.disclaimerDefault) stands word for word too, from the start", async (aiNotice) => {
    const OWN = "Le risposte sono generate da un sistema automatico.";
    const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? json({ ...config({ aiNotice, privacyUrl: PRIVACY }), assistant: { ...(config().assistant as Json), disclaimer: null } }) : undefined), { strings: { disclaimerDefault: OWN } });
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const line = w.$(aiNotice === "start" ? ".ga-body .ga-told" : ".ga-footer .ga-disclaimer")!;
    expect(line.querySelector(".ga-full")!.textContent).toBe(OWN);
    expect(line.querySelector("button")).toBeNull();
  });

  it.each([["start", ""], ["always", ""], ["start", "L'IA può sbagliare. Non inserire dati personali."], ["always", "L'IA può sbagliare. Non inserire dati personali."]])("aiNotice %s: a notice the product wrote (config stockNotices, a template's) is one short line too, «%s», its own whole text on a press", async (aiNotice, brief) => {
    const STOCK = "Risposte generate dall'intelligenza artificiale: verificarle sul sito ufficiale. Non inserire dati personali.";
    const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? json({ ...config({ aiNotice, privacyUrl: PRIVACY }), assistant: { ...(config().assistant as Json), disclaimer: STOCK }, stockNotices: { [STOCK]: brief } }) : undefined));
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const line = w.$(aiNotice === "start" ? ".ga-body .ga-told" : ".ga-footer .ga-disclaimer")!;
    // The caution of that notice goes with it, in the short line too.
    expect(line.querySelector(".ga-brief")!.textContent).toBe(brief || IT.disclaimerShort);
    line.querySelector("button")!.click();
    expect(line.querySelector("button")).toBeNull();
    expect(w.root.activeElement!.textContent).toBe(STOCK);
  });

  it("aiNotice off: no AI notice and no line anywhere, the privacy link in the menu; the tag on answers stays", async () => {
    const w = told("off", "Risposte automatiche.");
    await ask(w);
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(w.$(".ga-full,.ga-brief")).toBeNull();
    expect(w.$(".ga-panel")!.textContent).not.toContain("Risposte automatiche.");
    expect(w.$(".ga-told")).toBeNull();
    expect(w.$(".ga-footer .ga-disclaimer")!.hidden).toBe(true);
    expect(menuLink(w)).not.toBeNull();
    expect(w.$(".ga-msg-assistant .ga-ai")).not.toBeNull();
  });

  /** The AI tag at the assistant's name in the header, as styles/panel.ts draws it; null without it. */
  const headerTag = (w: ReturnType<typeof mount>) => {
    const name = w.$(".ga-header .ga-title h2")!;
    expect(name.closest("[hidden],[aria-hidden=true],button,a")).toBeNull();
    // Read out once and in full, with the tag as without it: what the panel is described by, not the name.
    expect(w.$$("#ga-ai").map((el) => [el.className, el.textContent])).toEqual([["ga-sr", IT.aiAssistant]]);
    expect(name.textContent).not.toContain(IT.aiAssistant);
    // On hover the tag's meaning, as on the answers' tag; nothing there without it.
    // The pointer on the name leaves it no title of its own: an empty one would hide the one around it.
    hover(name);
    expect(name.parentElement!.title).toBe(name.hasAttribute("data-ai") ? IT.aiAssistant : "");
    expect(name.getAttribute("title")).toBeNull();
    return name.getAttribute("data-ai");
  };
  const TAG = IT.aiTag;

  it("aiNotice off: the AI tag stands beside the assistant's name before the first answer and wherever the header has that name", async () => {
    vi.stubGlobal("localStorage", memoryStorage());
    const w = mount(undefined, {}, (path) =>
      path.endsWith("/config")
        ? json({ ...config({ aiNotice: "off" }), features: { feedback: true, sources: true, history: true, helpCenter: true } })
        : path === "/v1/help/collections"
          ? json({ items: [] })
          : undefined,
    );
    w.handle.open();
    await until(() => w.$(".ga-ask"));
    // Home, then the conversation.
    expect(w.$(".ga-title h2")!.textContent).toBe("Assistente del Comune");
    expect(w.$(".ga-title h2")!.className).toBe("");
    expect(headerTag(w)).toEqual(TAG);
    w.$<HTMLButtonElement>(".ga-ask")!.click();
    await until(() => !w.$(".ga-footer")!.hidden);
    expect(headerTag(w)).toEqual(TAG);
    // Help has its own title: no tag beside it, the chat still read out as an AI assistant.
    w.$<HTMLButtonElement>("[data-role=back]")!.click();
    await until(() => !w.$(".ga-tabs")!.hidden);
    w.$$(".ga-tab")[2]!.click();
    await until(() => w.$(".ga-title h2")!.textContent === IT.tabHelp);
    expect(headerTag(w)).toBeNull();
    w.$$(".ga-tab")[0]!.click();
    await until(() => w.$(".ga-title h2")!.textContent !== IT.tabHelp);
    expect(headerTag(w)).toEqual(TAG);
  });

  it("aiNotice off: no setting and no text of the site takes that tag away or changes its words", async () => {
    const themes: Json[] = [
      ...["default", "institutional", "minimal", "rounded", "mascot"].map((preset) => ({ preset })),
      { messageMetaShow: "hover", messageMeta: "none" },
      { messageMetaShow: "always", messageMeta: "name-time", feedbackStyle: "text" },
      { messageAvatar: "hide", subtitle: null, intro: null, welcomeStyle: "hero", sections: false },
      { subtitle: "Risponde il personale", headerIconUrl: "https://www.example.org/i.png", mode: "dark", humanNotice: "Risponde una persona." },
      { privacyUrl: null, notice: "Avviso", launcherLabel: "Staff" },
    ];
    for (const theme of themes) {
      // The page's own words, a long name, and a notice that says something else.
      const assistant = { ...(config().assistant as Json), name: "Ufficio relazioni con il pubblico ".repeat(6).trim(), disclaimer: "Risponde una persona." };
      const strings = { aiTag: "Staff", aiAssistant: "Personale", disclaimerDefault: "Risponde una persona.", disclaimerShort: "Staff" };
      const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? json({ ...config({ ...theme, aiNotice: "off" }), assistant }) : undefined), { strings });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      expect(headerTag(w), JSON.stringify(theme)).toEqual(TAG);
      expect(w.$(".ga-title h2")!.className).toBe("ga-long");
      w.handle.destroy();
    }
    // Nor does a rule of the widget's own styles. The name has a third line (not in a panel short of room) and, when long, is a step smaller, so that it stays
    // as whole as without the tag; the tag is drawn before the name, so that a long name is cut at its end only.
    const rules = [...STYLES.matchAll(/([^{}]*(?:data-ai|#ga-ai|h2::)[^{}]*)\{([^{}]*)\}/g)].map((m) => [m[1]!.replace(/^[^]*\*\//, "").trim(), m[2]!]);
    expect(rules.map(([selector]) => selector)).toEqual([".ga-panel:not(.ga-short) h2[data-ai]", "h2[data-ai].ga-long", "h2[data-ai]::before"]);
    expect(rules[0]![1]).toBe("-webkit-line-clamp:3");
    expect(rules[1]![1]).toBe("font-size:calc(var(--ga-fs-title)*.875)!important");
    expect(rules[2]![1]).toContain('content:attr(data-ai);content:attr(data-ai)/"";display:inline-block;');
    // The gap after it grows with the text.
    expect(rules[2]![1]).toContain("margin-inline-end:.5em;");
    // The box closes on the capitals, with the same room above and below them.
    expect(rules[2]![1]).toContain("padding:.25em 4px;font-size:var(--ga-fs-xs);line-height:.8;text-box:trim-both cap alphabetic;");
    for (const [, declared] of rules) expect(declared).not.toMatch(/display:none|visibility|opacity|overflow/);
  });

  it("aiNotice off: in a right-to-left chat the name is written in its own direction, and so the gap after its tag; elsewhere in the panel's", async () => {
    for (const [locale, panel, name] of [["ar", "rtl", "auto"], ["it", "ltr", ""]] as const) {
      const w = mount(undefined, {}, (path) => (path.endsWith("/config") ? json(config({ aiNotice: "off" })) : undefined), { locale });
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      expect([w.$(".ga-panel")!.dir, w.$(".ga-title h2")!.getAttribute("dir") ?? ""]).toEqual([panel, name]);
      w.handle.destroy();
    }
  });

  it("aiNotice start, always and absent: no tag in the header", async () => {
    for (const aiNotice of ["start", "always", undefined]) {
      const w = told(aiNotice);
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      expect(headerTag(w)).toBeNull();
      w.handle.destroy();
    }
  });

  it("the privacy notice is in the menu whatever aiNotice says, and never without an address", async () => {
    for (const [aiNotice, theme, hidden] of [["start", {}, false], ["off", {}, false], ["always", {}, false], ["off", { privacyUrl: "https://privacy.example.net/notice" }, false], ["start", { privacyUrl: null }, true]] as const) {
      const w = told(aiNotice, null, theme);
      w.handle.open();
      await until(() => w.$(".ga-suggestion"));
      expect([aiNotice, !menuLink(w)]).toEqual([aiNotice, hidden]);
      if (!hidden) {
        const a = menuLink(w);
        // It opens as the widget's other links do: a page of this site here, one of another site in a new tab, and says so.
        const there = "privacyUrl" in theme && theme.privacyUrl;
        expect([a.getAttribute("href"), a.target, a.rel, a.textContent]).toEqual(there ? [there, "_blank", "noopener noreferrer", `${IT.privacy} ${IT.newTab}`] : [PRIVACY, "", "", IT.privacy]);
        // In the menu's own keys: the arrows reach it.
        w.$<HTMLButtonElement>(".ga-menu-wrap > button")!.click();
        w.$(".ga-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
        const items = w.$$(".ga-menu [role^=menuitem]").filter((el) => !el.closest("[hidden]"));
        expect(w.root.activeElement).toBe(items.at(-1));
        expect(items).toContain(a);
        // Pressed, it closes the menu, as every other item does.
        expect(w.$(".ga-menu")!.hidden).toBe(false);
        a.addEventListener("click", (e) => e.preventDefault());
        a.click();
        expect(w.$(".ga-menu")!.hidden).toBe(true);
      }
      w.handle.destroy();
    }
  });

  // The public config leaves `always` out (routes/public.ts); a server put back to 1.0.55 sends it as it was saved.
  it.each(["always", undefined])("aiNotice %s, as in a widget saved before the setting: one line under the input box, nothing at the start", async (aiNotice) => {
    const w = told(aiNotice);
    await ask(w);
    await until(() => w.$(".ga-msg-assistant .ga-actions"));
    expect(w.$(".ga-told")).toBeNull();
    expect(w.$(".ga-footer .ga-disclaimer")!.hidden).toBe(false);
    expect(w.$(".ga-footer .ga-brief")!.textContent).toBe(IT.disclaimerShort);
    expect(w.$(".ga-footer .ga-disclaimer a")!.getAttribute("href")).toBe(PRIVACY);
  });

  it("on a short window the message box's button opens the whole notice at once, not its short line", async () => {
    const w = told("always");
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const button = w.$<HTMLButtonElement>(".ga-notes-btn")!;
    button.focus();
    button.click();
    expect(w.$(".ga-footer .ga-disclaimer")!.classList.contains("ga-notes-open")).toBe(true);
    expect(w.$(".ga-footer .ga-brief")).toBeNull();
    expect(w.$(".ga-footer .ga-full")!.textContent).toBe(IT.disclaimerDefault);
    expect(w.root.activeElement).toBe(button);
  });

  it("on a short touch screen the start's suggestions are one row that scrolls sideways; with room or a mouse they wrap", () => {
    expect(STYLES).toMatch(/@media \(pointer:coarse\) and \(max-height:600px\)\{\s*:host \.ga-start \.ga-suggestions\{[^}]*flex-wrap:nowrap;align-items:flex-start;overflow-x:auto/);
    expect(STYLES).toContain(":host .ga-start .ga-suggestions{flex-direction:row;flex-wrap:wrap;");
  });
});

describe("two tabs side by side (1.0.59)", () => {
  it("a question taken here is told to the others; one taken there is read here, unless the page is hidden", async () => {
    const w = mount();
    w.handle.open();
    await until(() => w.$(".ga-suggestion"));
    const heard: unknown[] = [];
    const there = new BroadcastChannel("m-ai-a:wgt_1:tabs");
    there.onmessage = (e: MessageEvent) => void heard.push(e.data);
    try {
      w.$<HTMLButtonElement>(".ga-suggestion")!.click();
      await until(() => w.$(".ga-msg-assistant .ga-actions") && heard.length);
      expect(heard).toEqual([{ n: "conv_1" }]);
      await tick();
      const reads = () => w.sent.filter((r) => r.method === "GET" && /\/conv_1\/messages/.test(r.path)).length;
      const before = reads();
      there.postMessage({ n: "conv_2" });
      await tick();
      expect(reads()).toBe(before);
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      there.postMessage({ n: "conv_1" });
      await tick();
      delete (document as { hidden?: boolean }).hidden;
      expect(reads()).toBe(before);
      there.postMessage({ n: "conv_1" });
      await until(() => reads() > before);
    } finally {
      delete (document as { hidden?: boolean }).hidden;
      there.close();
    }
  });
});

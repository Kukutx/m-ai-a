// @vitest-environment happy-dom
// Reading aids (1.0.55, access.ts): larger text chosen in the chat's menu and kept on the device, and answers read aloud
// by a voice installed on the device, with a way to stop; both only on widgets that offer them, fetched in a file of
// their own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/app.js";
import { deviceVoice, parts, spokenText, start, stopReading } from "../src/access.js";
import { fromMessage } from "../src/chat/model.js";
import { STRINGS } from "../src/i18n/index.js";
import { languageFile } from "./language-files.js";

type Json = Record<string, unknown>;
const OLD = "2025-11-20T10:39:00.000Z";
const IT = STRINGS.it;
const BOTH = { feedback: true, sources: true, history: true, largerText: true, readAloud: true };
const ANSWER = "L'anagrafe è aperta dal lunedì al venerdì.\n\n- Mattina: 9-12\n- Pomeriggio: 15-17";

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "", headers: new Headers(), json: async () => body, blob: async () => new Blob() }) as unknown as Response;

function sse(text: string, lang?: string): Response {
  const events: [string, Json][] = [
    ["message.started", { messageId: "msg_a" }],
    ["message.completed", { message: { id: "msg_a", conversationId: "conv_1", role: "assistant", content: text, citations: [], status: "complete", feedback: null, createdAt: OLD, ...(lang ? { lang } : {}) } }],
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

function server(features: Json, { theme = {}, lang }: { theme?: Json; lang?: string } = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const file = languageFile(path);
      if (file) return file;
      const method = init?.method ?? "GET";
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (path.endsWith("/config"))
        return json({
          widgetId: "wgt_1",
          assistant: { name: "Assistente", greeting: "Buongiorno", suggestions: ["Orari dell'anagrafe"], placeholder: null, disclaimer: "Risposte automatiche." },
          theme: { accentColor: "#0066cc", mode: "light", position: "bottom-right", radius: 16, ...theme },
          defaultLocale: "it",
          features,
          protocolVersion: "1",
        });
      if (path === "/v1/sessions") {
        const { anonymousId } = body as { anonymousId: string };
        return json({ token: `tok_${anonymousId}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: `anon:${anonymousId}`, kind: "anonymous", name: null } });
      }
      if (path === "/v1/conversations" && method === "POST") return json({ id: "conv_1", title: "Orari", createdAt: OLD, updatedAt: OLD });
      if (path === "/v1/conversations/conv_1/runs") {
        const { content } = body as { content: string };
        return json({
          run: { id: "run_1", conversationId: "conv_1", status: "running", createdAt: OLD },
          userMessage: { id: "msg_u", conversationId: "conv_1", role: "user", content, citations: [], status: "complete", feedback: null, createdAt: OLD },
        });
      }
      if (path === "/v1/runs/run_1/events") return sse(ANSWER, lang);
      return json({ error: { code: "not_found", message: "no" } }, 404);
    }),
  );
}

/** The browser's speech synthesis with these voices; what it was asked to say, and how often to stop. */
function speech(voices: Partial<SpeechSynthesisVoice>[]) {
  const said: { text: string; voice: unknown; lang: string; onend: (() => void) | null }[] = [];
  const heard: (() => void)[] = [];
  const s = {
    cancels: 0,
    getVoices: () => voices,
    speak: (u: (typeof said)[number]) => said.push(u),
    cancel: () => s.cancels++,
    addEventListener: (_: string, f: () => void) => heard.push(f),
  };
  vi.stubGlobal("speechSynthesis", s);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      voice: unknown = null;
      lang = "";
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    },
  );
  return {
    said,
    synth: s,
    /** The browser lists other voices (Chrome lists them after the page loads). */
    list(next: Partial<SpeechSynthesisVoice>[]) {
      voices.splice(0, voices.length, ...next);
      heard.forEach((f) => f());
    },
  };
}
const ITALIAN = { lang: "it-IT", name: "Elsa", localService: true, default: false };

async function until(test: () => unknown, ms = 3000) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const mounted: { destroy(): void }[] = [];
function mount(nonce?: string, embed: Json = {}) {
  const host = document.createElement("div");
  host.setAttribute("data-m-ai-a", "wgt_1");
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  const handle = window.__mAiAMount!({
    options: { widgetId: "wgt_1", apiBase: "https://api.example", locale: "it", launcher: false, open: false, pageContext: false, nonce, ...embed } as never,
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
  return { root, host, handle, $, $$ };
}
type W = ReturnType<typeof mount>;

/** The panel's style rules, from its constructed sheets or its <style> elements. */
const styles = (w: W) =>
  [...w.root.adoptedStyleSheets].map((s) => [...s.cssRules].map((r) => r.cssText).join("")).join("") +
  [...w.root.querySelectorAll("style")].map((s) => s.textContent).join("");
const menuBtn = (w: W) => w.$<HTMLButtonElement>("[aria-haspopup=menu]")!;
const sizeItems = (w: W) => w.$$(".ga-text-group [role=menuitemradio]");
const speakBtn = (w: W) => w.$<HTMLButtonElement>(".ga-msg-assistant .ga-speak")!;

async function ask(w: W) {
  await until(() => w.$(".ga-suggestion"));
  w.$<HTMLButtonElement>(".ga-suggestion")!.click();
  await until(() => w.$(".ga-msg-assistant .ga-actions"));
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal("__ACCESS_FILE__", "access.0123456789.js");
});

afterEach(() => {
  stopReading();
  for (const h of mounted.splice(0)) h.destroy();
  document.body.innerHTML = "";
  document.head.querySelectorAll("script").forEach((s) => s.remove());
  window.__mAiAAccess = { start, stop: stopReading };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("larger text", () => {
  it("three sizes in the menu, named in the visitor's language; the choice sizes the panel's texts and stays on the device", async () => {
    server({ ...BOTH, readAloud: false });
    const w = mount();
    w.handle.open();
    await until(() => sizeItems(w).length);
    const group = w.$(".ga-text-group")!;
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-label")).toBe(IT.textSize);
    expect(sizeItems(w).map((b) => b.textContent)).toEqual([IT.textNormal, IT.textLarge, IT.textLarger]);
    expect(sizeItems(w).map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(w.host.hasAttribute("data-ga-text")).toBe(false);

    // By keyboard: the menu's own keys reach the sizes; the last item is the largest.
    menuBtn(w).click();
    w.root.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(w.root.activeElement).toBe(sizeItems(w)[2]);
    (w.root.activeElement as HTMLElement).click();
    expect(w.host.getAttribute("data-ga-text")).toBe("larger");
    expect(sizeItems(w).map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "false", "true"]);
    // The menu stays open, so another size is one more press.
    expect(w.$("#ga-menu")!.hidden).toBe(false);
    expect(window.localStorage.getItem("m-ai-a:wgt_1:textSize")).toBe("larger");

    // Every text size of the panel takes the factor (the tokens it computes on the host), the button's do not.
    const sheet = styles(w);
    expect(sheet).toMatch(/:host\(\[data-ga-text=larger\]\)\s*\{\s*--ga-reader:[^;}]*1\.3/);
    for (const token of ["--ga-fs", "--ga-fs-sm", "--ga-fs-xs", "--ga-fs-heading"]) expect(sheet).toMatch(new RegExp(`:host\\(\\[data-ga-text\\]\\)[^}]*${token}:[^;]*var\\(--ga-reader\\)`));
    // The header's title keeps its size.
    expect(sheet).not.toMatch(/--ga-fs-title:[^;]*--ga-reader/);

    sizeItems(w)[0]!.click();
    expect(w.host.hasAttribute("data-ga-text")).toBe(false);
    expect(window.localStorage.getItem("m-ai-a:wgt_1:textSize")).toBeNull();
    sizeItems(w)[1]!.click();
    w.handle.destroy();

    // The next page: the chat opens in the size chosen.
    server({ ...BOTH, readAloud: false });
    const again = mount();
    again.handle.open();
    await until(() => sizeItems(again).length);
    expect(again.host.getAttribute("data-ga-text")).toBe("large");
    expect(sizeItems(again)[1]!.getAttribute("aria-checked")).toBe("true");
  });

  it("the sizes come before the languages, and work where the page may not store anything", async () => {
    // As a browser that blocks the site's data: reading either storage throws.
    const kinds = ["localStorage", "sessionStorage"] as const;
    const saved = kinds.map((k) => Object.getOwnPropertyDescriptor(window, k));
    for (const k of kinds)
      Object.defineProperty(window, k, {
        configurable: true,
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
      });
    try {
      server({ ...BOTH, readAloud: false });
      const w = mount();
      w.handle.open();
      await until(() => sizeItems(w).length);
      const group = w.$(".ga-text-group")!;
      const languages = w.$("#ga-menu > .ga-menu-group:not(.ga-text-group)")!;
      expect(group.compareDocumentPosition(languages) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      sizeItems(w)[2]!.click();
      expect(w.host.getAttribute("data-ga-text")).toBe("larger");
      expect(sizeItems(w).map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "false", "true"]);
    } finally {
      kinds.forEach((k, i) => (saved[i] ? Object.defineProperty(window, k, saved[i]) : delete (window as unknown as Record<string, unknown>)[k]));
    }
  });

  it("the menu fits under the header again when the window changes size while it is open", async () => {
    server({ ...BOTH, readAloud: false });
    const w = mount();
    w.handle.open();
    await until(() => sizeItems(w).length);
    const panel = w.$(".ga-panel")!;
    const menu = w.$("#ga-menu")!;
    let bottom = 600;
    vi.spyOn(panel, "getBoundingClientRect").mockImplementation(() => ({ top: 0, bottom }) as DOMRect);
    vi.spyOn(menu, "getBoundingClientRect").mockImplementation(() => ({ top: 60, bottom: 400 }) as DOMRect);
    menuBtn(w).click();
    expect(menu.hidden).toBe(false);
    expect(menu.style.maxHeight).toBe("532px");
    // Rotated or zoomed: less room.
    bottom = 300;
    window.dispatchEvent(new Event("resize"));
    expect(menu.style.maxHeight).toBe("232px");
    // Closed: no longer followed.
    menuBtn(w).click();
    expect(menu.hidden).toBe(true);
    bottom = 500;
    window.dispatchEvent(new Event("resize"));
    expect(menu.style.maxHeight).toBe("232px");
  });

  it("not saved: offered with the institutional style in use, the embed's or else the saved one", async () => {
    const cases: [Json, Json, boolean][] = [
      [{ preset: "institutional" }, {}, true],
      [{}, { preset: "institutional" }, true],
      [{ preset: "institutional" }, { preset: "default" }, false],
      [{}, {}, false],
    ];
    for (const [theme, embed, offered] of cases) {
      server({ feedback: true, sources: true, history: true }, { theme });
      const w = mount(undefined, embed);
      w.handle.open();
      await ask(w);
      await new Promise((r) => setTimeout(r, 20));
      expect(!!w.$(".ga-text-group"), JSON.stringify([theme, embed])).toBe(offered);
      expect(!!w.$(".ga-speak"), JSON.stringify([theme, embed])).toBe(offered);
      w.handle.destroy();
      document.body.innerHTML = "";
    }
  });

  it("on its own, the menu's button shows as the sizes join the menu", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = '<div class="ga-panel"><button aria-controls="ga-menu" hidden></button><div id="ga-menu" role="menu"></div></div>';
    const store = new Map<string, string>();
    start(root, { t: IT, lang: "it", cfg: null } as never, { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string | null) => void (v === null ? store.delete(k) : store.set(k, v)) } as never, {
      largerText: true,
      readAloud: false,
    });
    expect(root.querySelector<HTMLElement>("[aria-controls=ga-menu]")!.hidden).toBe(false);
    expect(root.querySelectorAll(".ga-text-group [role=menuitemradio]")).toHaveLength(3);
  });

  it("the menu offers them also where it had nothing else (the start screen with tabs)", async () => {
    server({ ...BOTH, readAloud: false, helpCenter: true });
    const w = mount();
    w.handle.open();
    await until(() => sizeItems(w).length);
    expect(menuBtn(w).hidden).toBe(false);
  });
});

describe("answers read aloud", () => {
  it("a speaker button beside the copy button reads the answer with the device's voice, and stops", async () => {
    const tts = speech([{ lang: "en-US", name: "Network", localService: false }, ITALIAN]);
    server({ ...BOTH, largerText: false });
    const w = mount();
    w.handle.open();
    await ask(w);
    await until(() => speakBtn(w));
    const b = speakBtn(w);
    expect(b.previousElementSibling!.classList.contains("ga-copy")).toBe(true);
    expect(b.hidden).toBe(false);
    expect(b.getAttribute("aria-label")).toBe(IT.readAloud);
    expect(b.title).toBe(IT.readAloud);
    expect(b.tagName).toBe("BUTTON");

    b.click();
    // A line per paragraph and item, the voice installed on the device for the panel's language.
    expect(tts.said.map((u) => u.text)).toEqual(["L'anagrafe è aperta dal lunedì al venerdì.", "Mattina: 9-12", "Pomeriggio: 15-17"]);
    expect(tts.said.every((u) => u.voice === ITALIAN && u.lang === "it-IT")).toBe(true);
    expect(speakBtn(w).getAttribute("aria-label")).toBe(IT.stopReading);
    expect(w.$(".ga-msg-assistant")!.classList.contains("ga-reading")).toBe(true);

    // Pressed again: it stops.
    speakBtn(w).click();
    expect(tts.synth.cancels).toBeGreaterThan(0);
    expect(speakBtn(w).getAttribute("aria-label")).toBe(IT.readAloud);
    expect(w.$(".ga-msg-assistant")!.classList.contains("ga-reading")).toBe(false);

    // The end of the last part puts the button back too.
    speakBtn(w).click();
    tts.said.at(-1)!.onend!();
    expect(speakBtn(w).getAttribute("aria-label")).toBe(IT.readAloud);
  });

  it("stops when the chat is closed", async () => {
    const tts = speech([ITALIAN]);
    server(BOTH);
    const w = mount();
    w.handle.open();
    await ask(w);
    await until(() => speakBtn(w));
    speakBtn(w).click();
    const before = tts.synth.cancels;
    w.handle.close();
    await until(() => tts.synth.cancels > before);
    expect(speakBtn(w).getAttribute("aria-label")).toBe(IT.readAloud);
  });

  it("in the answer's own language, as the server says it, with that language's voice", async () => {
    const ENGLISH = { lang: "en-GB", name: "Kate", localService: true, default: false };
    const tts = speech([ITALIAN, ENGLISH]);
    server(BOTH, { lang: "en" });
    const w = mount();
    w.handle.open();
    await ask(w);
    await until(() => speakBtn(w));
    expect(w.$(".ga-msg-assistant .ga-content")!.getAttribute("lang")).toBe("en");
    speakBtn(w).click();
    expect(tts.said.every((u) => u.voice === ENGLISH && u.lang === "en-GB")).toBe(true);
  });

  it("stops when the answer leaves the screen, the page is left, or dictation starts", async () => {
    const tts = speech([ITALIAN]);
    let recognizing = 0;
    vi.stubGlobal(
      "SpeechRecognition",
      class {
        start() {
          recognizing++;
        }
        stop() {}
        abort() {}
      },
    );
    server({ ...BOTH, voice: true });
    const w = mount();
    w.handle.open();
    await ask(w);
    await until(() => speakBtn(w));

    speakBtn(w).click();
    let before = tts.synth.cancels;
    w.$(".ga-msg-assistant")!.remove();
    await until(() => tts.synth.cancels > before);

    w.handle.destroy();
    server({ ...BOTH, voice: true });
    const again = mount();
    again.handle.open();
    await ask(again);
    await until(() => speakBtn(again));
    speakBtn(again).click();
    before = tts.synth.cancels;
    window.dispatchEvent(new Event("pagehide"));
    expect(tts.synth.cancels).toBeGreaterThan(before);
    expect(speakBtn(again).getAttribute("aria-label")).toBe(IT.readAloud);

    speakBtn(again).click();
    before = tts.synth.cancels;
    const mic = again.$<HTMLButtonElement>(".ga-mic")!;
    expect(mic.hidden).toBe(false);
    mic.click();
    expect(recognizing).toBe(1);
    expect(tts.synth.cancels).toBeGreaterThan(before);
    expect(speakBtn(again).getAttribute("aria-label")).toBe(IT.readAloud);
  });

  it("stops when the visitor sends another question", async () => {
    const tts = speech([ITALIAN]);
    server(BOTH);
    const w = mount();
    w.handle.open();
    await ask(w);
    await until(() => speakBtn(w));
    speakBtn(w).click();
    expect(speakBtn(w).getAttribute("aria-label")).toBe(IT.stopReading);
    const before = tts.synth.cancels;
    const input = w.$<HTMLTextAreaElement>("textarea")!;
    input.value = "E il sabato?";
    input.dispatchEvent(new Event("input"));
    w.$<HTMLButtonElement>(".ga-send")!.click();
    expect(tts.synth.cancels).toBeGreaterThan(before);
  });

  it("an answer loaded again with its conversation keeps the language it is written in", () => {
    const m = { id: "msg_b", conversationId: "conv_1", role: "assistant", content: "Opening hours", citations: [], status: "complete", feedback: null, createdAt: OLD } as const;
    expect(fromMessage({ ...m, lang: "en" }).lang).toBe("en");
    expect(fromMessage(m).lang).toBeUndefined();
  });

  it("no button while the device has no voice for the language; it shows once the browser lists one", async () => {
    const tts = speech([{ lang: "it-IT", name: "Online", localService: false }]);
    server(BOTH);
    const w = mount();
    w.handle.open();
    await ask(w);
    await until(() => speakBtn(w));
    expect(speakBtn(w).hidden).toBe(true);
    tts.list([ITALIAN]);
    expect(speakBtn(w).hidden).toBe(false);
  });
});

describe("only for the widgets that offer them, in a file of their own", () => {
  it("without them: nothing fetched, no sizes, no speaker", async () => {
    speech([ITALIAN]);
    server({ feedback: true, sources: true, history: true });
    delete window.__mAiAAccess;
    const w = mount();
    w.handle.open();
    await ask(w);
    expect(document.head.querySelector("script")).toBeNull();
    expect(w.$(".ga-text-group")).toBeNull();
    expect(w.$(".ga-speak")).toBeNull();
  });

  it("with one of them: the file beside the chat UI, with the page's nonce; started once it loads", async () => {
    server({ ...BOTH, readAloud: false });
    delete window.__mAiAAccess;
    // Held, not loaded (this test DOM loads no files): the test says when it has loaded.
    const added: Node[] = [];
    vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(n: T) => (added.push(n), n));
    const w = mount("n0nce");
    w.handle.open();
    await until(() => added.length);
    const s = added[0] as HTMLScriptElement;
    expect(s.tagName).toBe("SCRIPT");
    expect(s.getAttribute("src")).toBe("https://api.example/widget/access.0123456789.js");
    expect(s.getAttribute("nonce")).toBe("n0nce");
    expect(s.getAttribute("crossorigin")).toBe("anonymous");
    expect(w.$(".ga-text-group")).toBeNull();
    window.__mAiAAccess = { start, stop: stopReading };
    s.onload!(new Event("load"));
    await until(() => sizeItems(w).length === 3);
  });
});

describe("what is read", () => {
  it("the words as shown, without source numbers, a line per paragraph, item or table row", () => {
    const c = document.createElement("div");
    c.innerHTML =
      '<p>Serve la carta d’identità <a class="ga-cite" href="#">1</a> e il codice fiscale.</p><ul><li><a href="#">Online</a><span class="ga-sr"> (si apre in una nuova scheda)</span></li><li>Allo sportello <button class="ga-cite">2</button></li></ul>' +
      "<table><tr><th>Giorno</th><th>Orario</th></tr><tr><td>Lunedì</td><td>9-12</td></tr></table>";
    expect(parts(spokenText(c))).toEqual(["Serve la carta d’identità e il codice fiscale.", "Online", "Allo sportello", "Giorno, Orario", "Lunedì, 9-12"]);
    expect(spokenText(null)).toBe("");
  });

  it("a long line in parts cut after a sentence, else a word", () => {
    const sentence = "Questa è una frase di prova abbastanza lunga. ";
    const out = parts(sentence.repeat(10), 120);
    expect(out.every((p) => p.length <= 120 && p.endsWith("."))).toBe(true);
    expect(out.join(" ")).toBe(sentence.repeat(10).trim());
    const words = parts("parola ".repeat(40), 50);
    expect(words.every((p) => p.length <= 50 && !p.startsWith(" "))).toBe(true);
    expect(words.join(" ")).toBe("parola ".repeat(40).trim());
  });

  it("only a voice installed on the device, the language's own region first", () => {
    speech([
      { lang: "it-CH", name: "Svizzera", localService: true },
      { lang: "it-IT", name: "Online", localService: false },
      { lang: "it_IT", name: "Elsa", localService: true },
      { lang: "en-GB", name: "Kate", localService: true, default: true },
    ]);
    expect(deviceVoice("it")?.name).toBe("Elsa");
    expect(deviceVoice("it-CH")?.name).toBe("Svizzera");
    expect(deviceVoice("en")?.name).toBe("Kate");
    expect(deviceVoice("de")).toBeNull();
    vi.stubGlobal("speechSynthesis", undefined);
    expect(deviceVoice("it")).toBeNull();
  });
});

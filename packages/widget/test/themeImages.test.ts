// @vitest-environment happy-dom
// The theme's pictures (1.0.49): the header's own image, the picture beside the assistant's answers and the picture
// above the greeting. Each set and unset, an address the widget may not show, and an image that cannot be loaded.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/app.js";
import { STYLES } from "../src/styles.js";
import { languageFile } from "./language-files.js";

type Json = Record<string, unknown>;
const OLD = "2025-11-20T10:39:00.000Z";
const ANSWER = "L'anagrafe è aperta dal lunedì al venerdì.";
/** Each test its own addresses: one that failed counts as unset for the rest of the page (the test file). */
let n = 0;
const url = (name: string) => `https://cdn.example.org/${++n}/${name}`;
/** On the assistant's own server, where the widget may read an SVG to draw it in the site's colour. */
const onApi = (name: string) => `https://api.example/immagini/${++n}/${name}`;

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "", headers: new Headers(), json: async () => body, blob: async () => new Blob() }) as unknown as Response;

function sse(text: string): Response {
  const events: [string, Json][] = [
    ["message.started", { messageId: "msg_a" }],
    ["message.delta", { messageId: "msg_a", text }],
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

/** Files the image host serves, by address (the rest: not found). */
const files = new Map<string, { type: string; body: string }>();
const served = (f: { type: string; body: string }) =>
  ({ ok: true, status: 200, statusText: "", headers: new Headers({ "content-type": f.type }), text: async () => f.body }) as unknown as Response;

/** The server, with `theme` over a plain one; `stored`: the messages of a conversation an earlier page kept. */
function server(theme: Json, stored?: Json[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string, init?: RequestInit) => {
      const hosted = files.get(u);
      if (hosted) return served(hosted);
      const path = new URL(u).pathname;
      const file = languageFile(path);
      if (file) return file;
      const method = init?.method ?? "GET";
      if (path.endsWith("/config"))
        return json({
          widgetId: "wgt_1",
          assistant: { name: "Assistente", greeting: "Buongiorno, come posso aiutarti?", suggestions: ["Orari dell'anagrafe"], placeholder: null, disclaimer: null },
          theme: { accentColor: "#0e6674", mode: "light", position: "bottom-right", radius: 16, resumeConversation: "continue", welcomeStyle: "hero", ...theme },
          defaultLocale: "it",
          features: { feedback: true, sources: true, history: true },
          protocolVersion: "1",
        });
      if (path === "/v1/sessions") return json({ token: "tok", expiresAt: new Date(Date.now() + 3600_000).toISOString(), subject: { id: "s", kind: "anonymous", name: null } });
      if (path === "/v1/conversations" && method === "POST") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD });
      if (path === "/v1/conversations/conv_1/messages") return json({ items: stored ?? [], nextCursor: null });
      if (path === "/v1/conversations/conv_1") return json({ id: "conv_1", title: null, createdAt: OLD, updatedAt: OLD, handoffRequestedAt: null, mode: "assistant", agentName: null });
      if (path === "/v1/conversations/conv_1/runs") {
        const { content } = JSON.parse(String(init!.body)) as { content: string };
        return json({
          run: { id: "run_1", conversationId: "conv_1", status: "running", createdAt: OLD },
          userMessage: { id: "msg_u", conversationId: "conv_1", role: "user", content, citations: [], status: "complete", feedback: null, createdAt: OLD },
        });
      }
      if (path === "/v1/runs/run_1/events") return sse(ANSWER);
      return json({ error: { code: "not_found", message: "no" } }, 404);
    }),
  );
}

async function until(test: () => unknown, ms = 3000) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const mounted: { destroy(): void }[] = [];
function mount(theme: Json, stored?: Json[]) {
  server(theme, stored);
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

async function ask(w: ReturnType<typeof mount>) {
  w.handle.open();
  await until(() => w.$(".ga-suggestion"));
  w.$<HTMLButtonElement>(".ga-suggestion")!.click();
  await until(() => w.$(".ga-msg-assistant .ga-actions"));
}

const fail = (img: Element) => img.dispatchEvent(new Event("error"));
/** The chat open with the config read (the start screen is drawn before it too). */
async function opened(w: ReturnType<typeof mount>) {
  w.handle.open();
  await until(() => w.$(".ga-welcome h2")?.textContent === "Buongiorno, come posso aiutarti?");
}

beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    /* none here */
  }
});
afterEach(() => {
  files.clear();
  for (const h of mounted.splice(0)) h.destroy();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("the header's own image (headerIconUrl)", () => {
  it("shows it in the header instead of the button's image, whole and larger", async () => {
    const header = url("mark.svg");
    const button = url("avatar.png");
    const w = mount({ iconUrl: button, headerIconUrl: header });
    w.handle.open();
    // An SVG is shown once the widget knows whether it takes the site's colour (this one does not: kept as it is).
    await until(() => w.$(".ga-avatar img")?.getAttribute("src"));
    const avatar = w.$(".ga-avatar")!;
    expect(avatar.className).toBe("ga-avatar ga-avatar-img ga-avatar-own");
    const img = avatar.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(header);
    expect(img.getAttribute("alt")).toBe("");
    expect([img.width, img.height]).toEqual([34, 34]);
  });

  it("unset: the button's image, as before", async () => {
    const button = url("avatar.png");
    const w = mount({ iconUrl: button, headerIconUrl: null });
    w.handle.open();
    await until(() => w.$(".ga-avatar img"));
    expect(w.$(".ga-avatar")!.className).toBe("ga-avatar ga-avatar-img");
    expect(w.$(".ga-avatar img")!.getAttribute("src")).toBe(button);
    expect(w.$<HTMLImageElement>(".ga-avatar img")!.width).toBe(28);
  });

  it("one that cannot be loaded leaves the button's image, then the built-in icon", async () => {
    const header = url("mark.svg");
    const button = url("avatar.png");
    const w = mount({ iconUrl: button, headerIconUrl: header });
    w.handle.open();
    await until(() => w.$(".ga-avatar img"));
    fail(w.$(".ga-avatar img")!);
    const avatar = w.$(".ga-avatar")!;
    expect(avatar.className).toBe("ga-avatar ga-avatar-img");
    expect(avatar.querySelector("img")!.getAttribute("src")).toBe(button);
    fail(avatar.querySelector("img")!);
    expect(avatar.className).toBe("ga-avatar");
    expect(avatar.querySelector("img")).toBeNull();
    expect(avatar.querySelector("svg")!.getAttribute("width")).toBe("18");
  });

  it("without a button image, one that cannot be loaded leaves the built-in icon; an address it may not show counts as unset", async () => {
    const mark = onApi("mark.svg");
    // The file is still being read when the image fails.
    let release = () => {};
    const w = mount({ icon: "help", headerIconUrl: mark });
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (u, init) => {
      if (u === mark) await new Promise<void>((r) => (release = r));
      return real(u, init);
    });
    w.handle.open();
    await until(() => w.$(".ga-avatar img"));
    const gone = w.$(".ga-avatar img")!;
    fail(gone);
    expect(w.$(".ga-avatar")!.className).toBe("ga-avatar");
    // Failed while the widget was still finding out whether it takes a colour: not loaded again afterwards.
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect(gone.getAttribute("src")).toBeNull();
    expect(w.$(".ga-avatar svg")).not.toBeNull();
    for (const bad of ["http://cdn.example.org/mark.svg", "javascript:alert(1)"]) {
      const v = mount({ headerIconUrl: bad });
      await opened(v);
      expect(v.$(".ga-avatar img")).toBeNull();
      expect(v.$(".ga-avatar")!.className).toBe("ga-avatar");
    }
  });
});

describe("the picture beside the assistant's answers (messageIconUrl)", () => {
  it("shows beside each answer, kept while the answer is drawn again, never beside the visitor's questions", async () => {
    const icon = url("mark-64.png");
    const w = mount({ messageIconUrl: icon });
    await ask(w);
    const answer = w.$(".ga-msg-assistant")!;
    expect(answer.classList.contains("ga-with-icon")).toBe(true);
    const img = answer.querySelector<HTMLImageElement>(":scope > img.ga-msg-icon")!;
    expect(img.getAttribute("src")).toBe(icon);
    expect(img.getAttribute("alt")).toBe("");
    expect([img.width, img.height]).toEqual([28, 28]);
    // Last in the message, so the answer's text is still its first visible part.
    expect(answer.lastElementChild).toBe(img);
    expect(w.$(".ga-msg-user .ga-msg-icon")).toBeNull();
    expect(w.$(".ga-msg-user")!.classList.contains("ga-with-icon")).toBe(false);
    // Rating the answer draws it again: the same image, not loaded again.
    w.$<HTMLButtonElement>(".ga-actions button[aria-pressed]")?.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(w.$(".ga-msg-assistant > img.ga-msg-icon")).toBe(img);
  });

  it("beside the greeting of a chat that starts as a conversation (welcomeStyle bubble, 1.0.50), unless messageAvatar hides it", async () => {
    const icon = url("mark-64.png");
    for (const [avatar, shown] of [[undefined, true], ["hide", false]] as const) {
      const w = mount({ messageIconUrl: icon, welcomeStyle: "bubble", messageAvatar: avatar });
      w.handle.open();
      await until(() => w.$(".ga-greet") && w.$(".ga-suggestion"));
      const img = w.$<HTMLImageElement>(".ga-greet.ga-with-icon > img.ga-msg-icon");
      expect(!!img, String(avatar)).toBe(shown);
      if (img) expect([img.getAttribute("src"), img.width]).toEqual([icon, 28]);
      w.handle.destroy();
    }
  });

  it("unset: no picture and no room for one", async () => {
    const w = mount({ messageIconUrl: null });
    await ask(w);
    expect(w.$(".ga-msg-assistant")!.textContent).toContain("lunedì");
    expect(w.$(".ga-msg-icon")).toBeNull();
    expect(w.$$(".ga-with-icon")).toHaveLength(0);
  });

  it("one that cannot be loaded goes from every answer, and later answers come without it", async () => {
    const icon = url("mark-64.png");
    const stored = [
      { id: "msg_0", conversationId: "conv_1", role: "user", content: "Orari?", citations: [], status: "complete", feedback: null, createdAt: OLD },
      { id: "msg_1", conversationId: "conv_1", role: "assistant", content: "Dal lunedì al venerdì.", citations: [], status: "complete", feedback: null, createdAt: OLD },
    ];
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const w = mount({ messageIconUrl: icon }, stored);
    w.handle.open();
    await until(() => w.$(".ga-msg-assistant .ga-msg-icon"));
    fail(w.$(".ga-msg-icon")!);
    expect(w.$(".ga-msg-icon")).toBeNull();
    expect(w.$$(".ga-with-icon")).toHaveLength(0);
  });

  it("is not beside a person's replies", async () => {
    const icon = url("mark-64.png");
    const stored = [
      { id: "msg_0", conversationId: "conv_1", role: "user", content: "Orari?", citations: [], status: "complete", feedback: null, createdAt: OLD },
      { id: "msg_1", conversationId: "conv_1", role: "assistant", content: "Dal lunedì al venerdì.", citations: [], status: "complete", feedback: null, createdAt: OLD },
      { id: "msg_2", conversationId: "conv_1", role: "assistant", content: "Buongiorno, sono Maria.", citations: [], status: "complete", feedback: null, createdAt: OLD, author: { type: "human", name: "Maria Rossi" } },
    ];
    vi.stubGlobal("localStorage", memoryStorage({ "m-ai-a:wgt_1:conversation": "conv_1" }));
    const w = mount({ messageIconUrl: icon }, stored);
    w.handle.open();
    await until(() => w.$$(".ga-msg-assistant").length === 2);
    const [ai, person] = w.$$(".ga-msg-assistant");
    expect(ai!.querySelector(".ga-msg-icon")).not.toBeNull();
    expect(person!.textContent).toContain("Maria");
    expect(person!.querySelector(".ga-msg-icon")).toBeNull();
    expect(person!.classList.contains("ga-with-icon")).toBe(false);
  });
});

describe("the picture beside the greeting (welcomeImageUrl)", () => {
  it("shows beside the greeting (1.0.54), decorative, with its size kept while it loads", async () => {
    const picture = url("mascot-320.png");
    const w = mount({ welcomeImageUrl: picture });
    await opened(w);
    const img = w.$<HTMLImageElement>(".ga-welcome > .ga-hello > img.ga-welcome-img")!;
    expect(img.getAttribute("src")).toBe(picture);
    expect(img.getAttribute("alt")).toBe("");
    expect([img.width, img.height]).toEqual([56, 56]);
    expect(img.nextElementSibling!.matches(".ga-hello-text")).toBe(true);
    expect(img.nextElementSibling!.firstElementChild!.tagName).toBe("H2");
  });

  it("unset, or at an address it may not show: the start screen as before", async () => {
    for (const theme of [{}, { welcomeImageUrl: null }, { welcomeImageUrl: "http://cdn.example.org/mascot.png" }]) {
      const w = mount(theme);
      await opened(w);
      expect(w.$(".ga-welcome-img")).toBeNull();
      expect(w.$(".ga-welcome > .ga-hello")!.firstElementChild!.matches(".ga-hello-text")).toBe(true);
      expect(w.$(".ga-hello-text")!.firstElementChild!.tagName).toBe("H2");
    }
  });

  it("one refused at once (a site's rules, a missing file) is left out before anyone sees the screen: no empty room", async () => {
    const w = mount({ welcomeImageUrl: url("refused-320.png") });
    w.handle.open();
    await until(() => w.$(".ga-welcome-img"));
    fail(w.$(".ga-welcome-img")!);
    expect(w.$(".ga-welcome-img")).toBeNull();
    expect(w.$(".ga-welcome > .ga-hello")!.firstElementChild!.matches(".ga-hello-text")).toBe(true);
  });

  it("one that cannot be loaded keeps its room on the screen shown, so nothing moves; the start screen shown again leaves it out", async () => {
    const picture = url("mascot-320.png");
    const w = mount({ welcomeImageUrl: picture });
    w.handle.open();
    await until(() => w.$(".ga-welcome-img"));
    const img = w.$<HTMLImageElement>(".ga-welcome-img")!;
    // A second after the screen showed: the visitor may be reading it.
    const now = performance.now();
    const later = vi.spyOn(performance, "now").mockReturnValue(now + 1000);
    fail(img);
    later.mockRestore();
    // Failing once the chat is open (a missing file, a page's rules that block it): an empty room, the greeting and the
    // questions where the visitor sees them (1.0.55; taken away until then, they moved up under the pointer).
    expect(w.$(".ga-welcome-img")).toBe(img);
    expect(img.style.visibility).toBe("hidden");
    expect(w.$(".ga-welcome h2")).not.toBeNull();
    w.handle.close();
    await opened(w);
    expect(w.$(".ga-welcome-img")).toBeNull();
  });
});

describe("an SVG made to take the site's colour (its styles read --maia-colore or --ga-accent)", () => {
  const SVG = "image/svg+xml";
  const mark = (v = "--maia-colore") =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" style="display:block"><style>.r{fill:#116777;fill:var(${v},#116777)}</style><circle class="r" cx="5" cy="5" r="5"/></svg>`;
  // happy-dom does not carry custom properties into a shadow tree, as browsers do: the accent an image inherits there.
  const ACCENT = "#0e6674";
  let accentNow = ACCENT;
  /** --ga-mark-colour on the header's picture; "" elsewhere. */
  let headerMarkNow = "";
  beforeEach(() => {
    accentNow = ACCENT;
    headerMarkNow = "";
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element, pseudo?: string | null) => {
      const style = real(el, pseudo);
      if (!(el instanceof HTMLImageElement)) return style;
      const value = (n: string) =>
        n === "--ga-accent" ? ` ${accentNow}` : n === "--ga-mark-colour" ? (el.closest(".ga-avatar") && headerMarkNow ? ` ${headerMarkNow}` : "") : style.getPropertyValue(n);
      return new Proxy(style, { get: (t, k) => (k === "getPropertyValue" ? value : Reflect.get(t, k)) });
    });
  });
  afterEach(() => vi.restoreAllMocks());
  /** The SVG an image shows, read back from its data: address. */
  const shown = (img: Element) => {
    const src = img.getAttribute("src")!;
    expect(src.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    return decodeURIComponent(src.slice(src.indexOf(",") + 1));
  };

  it("stands on a round disc in the panel's colour in the header (1.0.54), so it keeps the accent on a header in the accent", () => {
    const css = STYLES.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => [sel!.trim(), body!] as const);
    for (const [sel, body] of rules.filter(([sel]) => sel.includes(".ga-in-accent"))) expect(`${sel}{${body}}`).not.toMatch(/(^|[{;])\s*(background|padding)\s*:/);
    expect(rules.find(([sel]) => sel === ":host([data-ga-header=solid]) .ga-avatar.ga-avatar-img")?.[1]).toContain("background:var(--ga-bg)");
    expect(rules.find(([sel]) => sel === ".ga-avatar.ga-avatar-img")?.[1]).toMatch(/border-radius:var\(--ga-avatar-radius\)/);
    // Only the institutional preset keeps the picture straight on its header in the header's text colour (as up to 1.0.53).
    expect(rules.filter(([, body]) => body.includes("--ga-mark-colour:var(--ga-header-fg)")).map(([sel]) => sel)).toEqual([
      ":host([data-ga-preset=institutional]) .ga-avatar-own .ga-look-img",
    ]);
    // And only it takes the header picture's disc away: every other preset keeps it (the Mascot preset of 1.0.55 too, whose
    // mark is drawn in the accent on a bar in the accent).
    const discless = rules.filter(([sel, body]) => /\.ga-avatar\b/.test(sel) && /(^|;)\s*(background|box-shadow)\s*:\s*(none|transparent)\b/.test(body)).map(([sel]) => sel);
    expect(discless.filter((sel) => !sel.startsWith(":host([data-ga-preset=institutional])"))).toEqual([]);
  });

  it("on the panel's colour (the header's disc, beside the answers, the start screen) is drawn in the accent that reaches 3:1 on it, in the dark theme too", () => {
    const css = STYLES.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => [sel!.trim(), body!] as const);
    const ui = rules.filter(([, body]) => /--ga-mark-colour:var\(--ga-accent-ui\)/.test(body)).flatMap(([sel]) => sel.split(",").map((s) => s.trim()));
    // (--ga-accent-ui per scheme: theme.test.ts. A brand colour such as #003366 is 1.4:1 on the dark panel itself.)
    expect(ui).toEqual(expect.arrayContaining([".ga-avatar-img .ga-look-img", ".ga-msg-icon", ".ga-welcome-img"]));
  });

  it("takes --ga-mark-colour set on the header's picture (a host page's own), and the accent beside answers", async () => {
    headerMarkNow = "#ffffff";
    const header = onApi("mark.svg");
    files.set(header, { type: SVG, body: mark() });
    const w = mount({ headerIconUrl: header, messageIconUrl: header });
    await opened(w);
    await until(() => w.$(".ga-avatar img")?.getAttribute("src")?.startsWith("data:"));
    expect(shown(w.$(".ga-avatar img")!)).toContain(`--maia-colore:#ffffff;--ga-accent:#ffffff`);
    await ask(w);
    await until(() => w.$(".ga-msg-icon")?.getAttribute("src"));
    expect(shown(w.$(".ga-msg-icon")!)).toContain(`--maia-colore:${ACCENT}`);
  });

  it("is shown in the widget's accent, in the header, beside answers and above the greeting, read once", async () => {
    const header = onApi("mark.svg");
    files.set(header, { type: SVG, body: mark() });
    const welcome = onApi("welcome.svg");
    files.set(welcome, { type: `${SVG}; charset=utf-8`, body: mark("--ga-accent") });
    const w = mount({ headerIconUrl: header, messageIconUrl: header, welcomeImageUrl: welcome });
    await opened(w);
    await until(() => w.$(".ga-avatar img")?.getAttribute("src") && w.$(".ga-welcome-img")?.getAttribute("src"));
    const accent = ACCENT;
    for (const img of [w.$(".ga-avatar img")!, w.$(".ga-welcome-img")!]) {
      const svg = shown(img);
      expect(svg).toContain(`style="display:block;--maia-colore:${accent};--ga-accent:${accent}"`);
      // The file's own drawing is kept as it is.
      expect(svg).toContain('<circle class="r" cx="5" cy="5" r="5"');
    }
    expect(w.$(".ga-avatar img")!.getAttribute("data-src")).toBe(header);
    // Marked, so it is drawn again when the colour changes; a picture in its own colours is not.
    expect(w.$(".ga-avatar img")!.classList.contains("ga-in-accent")).toBe(true);
    await ask(w);
    await until(() => w.$(".ga-msg-icon")?.getAttribute("src"));
    expect(shown(w.$(".ga-msg-icon")!)).toContain(`--maia-colore:${accent}`);
    const reads = vi.mocked(fetch).mock.calls.filter(([u]) => u === header);
    expect(reads).toHaveLength(1);
  });

  it("follows a new accent (read from the site, or the system's dark mode) without reading the file again", async () => {
    const header = onApi("mark.svg");
    files.set(header, { type: SVG, body: mark() });
    const w = mount({ headerIconUrl: header });
    await opened(w);
    await until(() => w.$(".ga-avatar img")?.getAttribute("src")?.startsWith("data:"));
    const img = w.$(".ga-avatar img")!;
    accentNow = "#8a1c2b";
    w.handle.close();
    w.handle.open();
    await until(() => shown(img).includes("--maia-colore:#8a1c2b"));
    expect(w.$(".ga-avatar img")).toBe(img);
    expect(vi.mocked(fetch).mock.calls.filter(([u]) => u === header)).toHaveLength(1);
  });

  it("an accent that is not a plain colour is never written into the file: the file as it is", async () => {
    const header = onApi("mark.svg");
    files.set(header, { type: SVG, body: mark() });
    accentNow = 'red;}</style><script>alert(1)</script><style>{';
    const w = mount({ headerIconUrl: header });
    await opened(w);
    await until(() => w.$(".ga-avatar img")?.getAttribute("src"));
    expect(w.$(".ga-avatar img")!.getAttribute("src")).toBe(header);
    expect(w.$(".ga-avatar img")!.classList.contains("ga-in-accent")).toBe(false);
  });

  it("one on another host is shown as it is, never read: no refused request on sites that do not allow it", async () => {
    const elsewhere = url("mark.svg");
    files.set(elsewhere, { type: SVG, body: mark() });
    const w = mount({ headerIconUrl: elsewhere });
    await opened(w);
    expect(w.$(".ga-avatar img")!.getAttribute("src")).toBe(elsewhere);
    expect(vi.mocked(fetch).mock.calls.filter(([u]) => u === elsewhere)).toHaveLength(0);
  });

  it("one not made to take a colour, or not an SVG, keeps its own colours and its address", async () => {
    const plain = onApi("plain.svg");
    // Names a variable it does not read as a colour: not one made to take it.
    files.set(plain, { type: SVG, body: '<svg xmlns="http://www.w3.org/2000/svg"><style>.r{fill:var(--ga-accent-text,#116777)}</style><circle class="r" r="5"/></svg>' });
    const html = onApi("page.svg");
    files.set(html, { type: "text/html", body: mark() });
    const w = mount({ headerIconUrl: plain, welcomeImageUrl: html });
    await opened(w);
    await until(() => w.$(".ga-avatar img")?.getAttribute("src") && w.$(".ga-welcome-img")?.getAttribute("src"));
    expect(w.$(".ga-avatar img")!.getAttribute("src")).toBe(plain);
    expect(w.$(".ga-avatar img")!.classList.contains("ga-in-accent")).toBe(false);
    expect(w.$(".ga-welcome-img")!.getAttribute("src")).toBe(html);
  });

  it("a host that does not allow reading it, or a file that is not a whole SVG: the file as it is", async () => {
    const closed = onApi("closed.svg");
    const broken = onApi("broken.svg");
    files.set(broken, { type: SVG, body: `${mark()}<g>` });
    const w = mount({ headerIconUrl: closed, welcomeImageUrl: broken });
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (u, init) => {
      if (u === closed) throw new TypeError("Failed to fetch");
      return real(u, init);
    });
    await opened(w);
    await until(() => w.$(".ga-avatar img")?.getAttribute("src") && w.$(".ga-welcome-img")?.getAttribute("src"));
    expect(w.$(".ga-avatar img")!.getAttribute("src")).toBe(closed);
    expect(w.$(".ga-welcome-img")!.getAttribute("src")).toBe(broken);
  });

  // Last: after a refused data: image the page's pictures are all shown as their files.
  it("a page whose rules refuse data: images shows the file as it is; only the file itself failing counts as broken", async () => {
    const header = onApi("mark.svg");
    files.set(header, { type: SVG, body: mark() });
    const w = mount({ icon: "help", headerIconUrl: header });
    await opened(w);
    await until(() => w.$(".ga-avatar img")?.getAttribute("src")?.startsWith("data:"));
    const img = w.$(".ga-avatar img")!;
    expect(img.classList.contains("ga-in-accent")).toBe(true);
    fail(img);
    expect(img.getAttribute("src")).toBe(header);
    expect(img.classList.contains("ga-in-accent")).toBe(false);
    expect(w.$(".ga-avatar")!.className).toBe("ga-avatar ga-avatar-img ga-avatar-own");
    fail(img);
    expect(w.$(".ga-avatar")!.className).toBe("ga-avatar");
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

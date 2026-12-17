// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHandle, MAiAApi, MountContext } from "../src/shared.js";
import { CHANGE_MS, IN_MS, LEAVE_MS, LINE_MS, MOTION_MS, OUT_MS, PAUSE_MS, READ_MS } from "../src/launcher-look.js";
import { OLD_CASES, snapshot } from "./launcher-cases.js";
import { withoutOldTokens } from "./old-tokens.js";

const g = globalThis as unknown as Record<string, unknown>;
g.__VERSION__ = "test";
g.__APP_FILE__ = "assistant.test.js";
g.__LOOK_FILE__ = "launcher.test.js";

const OLD = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "loader-1.0.46.json"), "utf8")) as Record<string, string>;
/**
 * The one change since 1.0.46 (1.0.49): the text sizes of the button (15px) and the hint (14px) are those sizes times
 * --ga-text-scale, set after the `font` shorthand: the same sizes when the scale is 1 (no saved text size, a 16px
 * browser default). The test DOM lists a declaration after a shorthand in another place, so both sides are compared
 * without those two sizes, and the scaled ones are checked on their own.
 */
const SCALED = ["font-size: calc(15px * var(--ga-text-scale,var(--ea-text-scale,1)));", "font-size: calc(14px * var(--ga-text-scale,var(--ea-text-scale,1)));"];
const withoutSizes = (s: string) => SCALED.reduce((t, x) => t.replace(`${x} `, ""), s).replace(/font-size: 1[45]px; /g, "");
/**
 * And (1.0.50) the hint's text and the button's label read in their own words' direction (dir="auto"): the same for
 * left-to-right words, so both sides are compared without it, and it is checked on its own.
 */
const withoutAuto = (s: string) => {
  for (const x of ["ga-launcher-label", "ga-teaser-text"]) if (s.includes(`class="${x}"`)) expect(s).toContain(`class="${x}" dir="auto"`);
  return s.replaceAll(' dir="auto"', "");
};
/**
 * And (1.0.54) the button's lift under the pointer only where a pointer hovers (a mouse): the same rule inside
 * `@media (hover:hover)`, so a tap leaves none behind. Both sides are compared with the rule unwrapped.
 */
const HOVER = /@media \(hover: ?hover\)\s*\{\s*(\.ga-launcher:hover\s*\{[^}]*\})\s*\}/;
const withoutHoverMedia = (s: string) => {
  expect(s).toMatch(HOVER);
  return s.replace(HOVER, "$1");
};
/** And (1.0.54) the institutional preset's shape: 16px corners (4px before), and pills round (its own 4px before). */
const withoutShape154 = (s: string) =>
  s.includes('"Titillium Web"')
    ? s
        .replace("--ga-radius: var(--ea-radius, 16px); ", "--ga-radius: var(--ea-radius, 4px); ")
        // The square button's own pill corner, last now that the preset no longer sets one.
        .replace(
          "--ga-launcher-radius: var(--ea-launcher-radius, 4px); --ga-launcher-pill-radius: var(--ea-launcher-pill-radius, 4px); ",
          "--ga-launcher-radius: var(--ea-launcher-radius, 4px); ",
        )
        .replace(
          "--ga-launcher-border: var(--ea-launcher-border, 2px solid #fff); --ga-launcher-shadow",
          "--ga-launcher-border: var(--ea-launcher-border, 2px solid #fff); --ga-launcher-pill-radius: var(--ea-launcher-pill-radius, 4px); --ga-launcher-shadow",
        )
    : s;
const sameAs146 = (now: string, old: string) => {
  for (const x of SCALED) expect(now).toContain(x);
  expect(withoutSizes(withoutAuto(withoutShape154(withoutHoverMedia(now))))).toBe(withoutSizes(old));
};
const realTimeout = globalThis.setTimeout.bind(globalThis);
/** Lets the config request, the styles' file and the promises after them run (real time, also with fake timers). */
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => realTimeout(r, 0));
};

let config: Record<string, unknown>;
const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => config }) as unknown as Response);
/** The styles' file: requests seen, and how it answers (loads, fails, or waits for `release`). */
let lookRequests: number;
let lookMode: "load" | "fail" | "hold";
let held: HTMLScriptElement | undefined;
/** The chat UI's file never arrives (the chat is still on its way). */
let holdApp: boolean;
/** The file arrives: as the browser runs it, it installs window.__mAiALook (once per page: each test is a new page). */
let lookFn: Window["__mAiALook"];
const arrive = (s: HTMLScriptElement) => {
  window.__mAiALook = lookFn;
  s.onload!(new Event("load"));
};
const release = () => arrive(held!);
let images: HTMLImageElement[];

const WIDGET = "wgt_look";
const KEY = `m-ai-a:teaser:${WIDGET}`;
/** The tab's marks: the moving image has played; the text beside the picture was closed. */
const MOVED = `m-ai-a:moved:${WIDGET}`;
const LABEL_OFF = `m-ai-a:label:${WIDGET}`;
const STILL = "https://cdn.example.org/still.png";
const MOVING = "https://cdn.example.org/moving.webp";

/** The button settings of 1.0.47: a theme with one of them is marked by the server (`launcherLook`, its rule is tested there). */
const NEW = ["launcherStyle", "launcherSize", "teaserMode", "teaserOnHover", "iconUrlAnimated"];

async function load(theme: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, attrs: Record<string, string> = {}) {
  config = {
    theme: { accentColor: "#2563eb", position: "bottom-right", ...theme },
    ...(NEW.some((k) => k in theme) ? { launcherLook: true } : {}),
    defaultLocale: null,
    features: {},
    assistant: { name: "Assistente", greeting: "", placeholder: "", disclaimer: "", suggestions: ["Orari?", "Tari?"] },
    ...extra,
  };
  const s = document.createElement("script");
  s.type = "text/plain";
  s.src = "https://assistant.example.com/widget/loader.js";
  s.setAttribute("data-widget-id", WIDGET);
  for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
  document.head.appendChild(s);
  // Each load is a new page: the button-style file is not there yet.
  delete window.__mAiALook;
  vi.resetModules();
  await import("../src/loader.js");
  await settle();
}
const api = () => window.MAiA as MAiAApi;
const host = () => document.querySelector<HTMLElement>("[data-m-ai-a]")!;
const launcher = () => host().shadowRoot!.querySelector<HTMLButtonElement>(".ga-launcher")!;
/** The hint on screen: one on its way out (its exit) counts as gone. */
const hint = () => host().shadowRoot!.querySelector<HTMLElement>(".ga-teaser:not(.ga-out)");
/** The line the hint shows (the styles' hint holds its lines, one visible; the loader's, its text). */
const hintText = () => (hint()?.querySelector(".ga-teaser-text .ga-now") ?? hint()?.querySelector(".ga-teaser-text"))?.textContent ?? null;
/** The line the hint shows at each of `times` (ms from now). */
async function sample(times: number[]) {
  const out: (string | null)[] = [];
  let now = 0;
  for (const t of times) {
    await vi.advanceTimersByTimeAsync(t - now);
    now = t;
    out.push(hintText());
  }
  return out;
}
const lookSheet = () =>
  host()
    .shadowRoot!.adoptedStyleSheets.filter((s) => (s as CSSStyleSheet & { gaName?: string }).gaName === "launcher-look")
    .flatMap((s) => [...s.cssRules].map((r) => withoutOldTokens(r.cssText)))
    .join("");
const pointer = (el: Element, type: string, pointerType = "mouse") => el.dispatchEvent(new PointerEvent(type, { pointerType }));
const escape = (el: EventTarget) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
/** The image the button shows: its address, or "icon" for a built-in icon. */
const buttonImage = () => launcher().querySelector("img")?.src ?? (launcher().querySelector(".ga-look-icon") ? "icon" : null);
/** A fake chat UI that records what the page asks; open() and ask() open it, as the real one does. */
function recordingApp() {
  const asked: string[] = [];
  let opened = 0;
  let ctx: MountContext | undefined;
  const handle = {
    open: () => (opened++, ctx?.emit("open")),
    ask: (q: string) => (asked.push(q), ctx?.emit("open")),
    close() {},
    toggle() {},
    setContext() {},
    identify() {},
    search: async () => [],
    showHelp() {},
    destroy() {},
    isOpen: () => false,
  };
  window.__mAiAMount = (c) => ((ctx = c), handle as unknown as AppHandle);
  return { asked, opened: () => opened, emit: (e: "open" | "close") => ctx!.emit(e) };
}

beforeAll(async () => {
  // The file's code; window.__mAiALook is there only once the file has come (arrive).
  await import("../src/launcher-look.js");
  lookFn = window.__mAiALook;
  delete window.__mAiALook;
});
beforeEach(() => {
  sessionStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  lookRequests = 0;
  lookMode = "load";
  held = undefined;
  holdApp = false;
  images = [];
  const append = document.head.appendChild.bind(document.head);
  vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(n: T): T => {
    if (holdApp && n instanceof HTMLScriptElement && n.src.endsWith("/widget/assistant.test.js")) return n;
    if (!(n instanceof HTMLScriptElement) || !n.src.endsWith("/widget/launcher.test.js")) return append(n);
    lookRequests++;
    if (lookMode == "hold") held = n;
    else queueMicrotask(() => (lookMode == "fail" ? n.onerror!(new Event("error")) : arrive(n)));
    return n;
  });
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, o?: ElementCreationOptions) => {
    const el = create(tag, o);
    if (el instanceof HTMLImageElement) images.push(el);
    return el;
  }) as typeof document.createElement);
});
afterEach(() => {
  try {
    window.MAiA?.destroy?.();
  } catch {
    /* already gone */
  }
  for (const k of ["MAiA", "__mAiAMount", "MAiAConfig", "__mAiALook"]) delete g[k];
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

describe("a widget that sets none of the 1.0.47 button settings", () => {
  it("has the button and hint of 1.0.46, markup and styles byte for byte, and fetches no extra file", async () => {
    for (const [name, c] of Object.entries(OLD_CASES)) {
      config = { theme: c.theme, defaultLocale: c.defaultLocale ?? null, features: {}, ...(c.texts ? { texts: c.texts, mainLocale: c.defaultLocale } : {}) };
      sessionStorage.clear();
      const s = document.createElement("script");
      s.type = "text/plain";
      s.src = "https://assistant.example.com/widget/loader.js";
      s.setAttribute("data-widget-id", "wgt_case");
      for (const [k, v] of Object.entries(c.attrs ?? {})) s.setAttribute(k, v);
      document.head.appendChild(s);
      vi.resetModules();
      await import("../src/loader.js");
      await vi.waitFor(() => expect(launcher().hidden).toBe(false));
      if (c.theme.teaser) await vi.waitFor(() => expect(hint()).not.toBeNull());
      sameAs146(snapshot("wgt_case"), OLD[name]!);
      window.MAiA!.destroy();
      document.head.innerHTML = "";
      document.body.innerHTML = "";
    }
    expect(lookRequests).toBe(0);
  });

  it("the loader reads only the server's mark: settings at the values that change nothing fetch no extra file", async () => {
    // As the server serves them: no mark (it leaves such values out; an older server has none of these settings).
    await load({ teaserMode: "once", launcherSize: 56, launcherStyle: "icon", teaserOnHover: false, iconUrlAnimated: null }, { launcherLook: undefined });
    expect(lookRequests).toBe(0);
    expect(launcher().className).toBe("ga-launcher");
    expect(launcher().hidden).toBe(false);
    api().destroy();
    // The mark alone fetches it.
    await load({}, { launcherLook: true });
    expect(lookRequests).toBe(1);
  });
});

describe("button styles (launcherStyle, launcherSize)", () => {
  it("the key listener goes with the widget (destroy, as the React package does before it starts the widget again)", async () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    try {
      await load({ launcherStyle: "pill", launcherLabel: "Chiedi a noi" });
      const keys = add.mock.calls.filter(([type, , opts]) => type == "keydown" && opts === true).map(([, fn]) => fn);
      expect(keys).toHaveLength(1);
      api().destroy();
      expect(remove.mock.calls.some(([type, fn, opts]) => type == "keydown" && fn === keys[0] && opts === true)).toBe(true);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it("each style marks the button and brings its rules; the size sets the token; the button waits for the file", async () => {
    for (const [style, cls] of [
      ["icon", "ga-l-icon"],
      ["pill", "ga-l-pill"],
      ["avatar", "ga-l-avatar"],
      ["avatar-capsule", "ga-l-capsule"],
    ] as const) {
      api()?.destroy();
      lookMode = "hold";
      await load({ launcherStyle: style, launcherSize: 64, iconUrl: STILL, launcherLabel: "Chiedi a noi" });
      expect(lookRequests, style).toBe(1);
      // Hidden until the file is there: it does not change its look on screen.
      expect(launcher().hidden, style).toBe(true);
      release();
      await settle();
      expect(launcher().hidden, style).toBe(false);
      expect(launcher().classList.contains(cls), style).toBe(true);
      expect(lookSheet(), style).toMatch(/--ga-launcher-size: ?64px/);
      expect(lookSheet(), style).toContain(`.${cls}`);
      expect(buttonImage(), style).toBe(STILL);
      // The name stays the label (WCAG label in name).
      expect(launcher().getAttribute("aria-label"), style).toBe("Chiedi a noi");
      lookRequests = 0;
    }
  });

  it("without launcherStyle: a pill with a label, round without, as before; 56 px sets no size", async () => {
    await load({ launcherSize: 56, launcherLabel: "Aiuto" });
    expect(launcher().classList.contains("ga-l-pill")).toBe(true);
    expect(lookSheet()).not.toMatch(/--ga-launcher-size:/);
    api().destroy();
    await load({ launcherSize: 72 });
    expect(launcher().classList.contains("ga-l-icon")).toBe(true);
    expect(lookSheet()).toMatch(/--ga-launcher-size: ?72px/);
  });

  it("a pill without a label shows the built-in name, a capsule too", async () => {
    await load({ launcherStyle: "pill" });
    expect(launcher().getAttribute("data-ga-name")).toBe("Virtual assistant");
    expect(lookSheet()).toMatch(/\.ga-l-pill:not\(\.ga-pill\)\[aria-expanded="?false"?\]::after[^{]*\{[^}]*content: ?attr\(data-ga-name\)/);
  });

  it("the file does not load: the button and the hint as without the styles", async () => {
    lookMode = "fail";
    await load({ launcherStyle: "pill", teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 0 });
    await settle();
    expect(launcher().hidden).toBe(false);
    expect(launcher().className).toBe("ga-launcher");
    await vi.waitFor(() => expect(hintText()).toBe("Ciao!"));
    expect(hint()!.getAttribute("role")).toBe("status");
  });

  it("a paused widget with the chat hidden keeps its button hidden", async () => {
    await load({ launcherStyle: "pill" }, { paused: { mode: "hide" } });
    expect(lookRequests).toBe(1);
    expect(launcher().hidden).toBe(true);
  });
});

describe("rotating hint (teaserMode rotate)", () => {
  const rotating = { teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 2 };
  /** What the hint shows at each time (ms after load). */
  async function timeline(times: number[]) {
    const seen: (string | null)[] = [];
    let now = 0;
    for (const t of times) {
      await vi.advanceTimersByTimeAsync(t - now);
      now = t;
      seen.push(hintText());
    }
    return seen;
  }

  it("greeting, then each question 4 s, an 8 s pause, three rounds, then nothing; never a status message", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    await load(rotating);
    expect(LINE_MS).toBe(4000);
    expect(PAUSE_MS).toBe(8000);
    // Round 1 from 2 s (the delay), each line 4 s; hidden 8 s; round 2 at 22 s, round 3 at 42 s.
    const r1 = [1999, 2000, 5999, 6000, 10000, 13999, 14000];
    expect(await timeline(r1)).toEqual([null, "Ciao!", "Ciao!", "Orari?", "Tari?", "Tari?", null]);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(7999);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(hintText()).toBe("Ciao!");
    expect(hint()!.hasAttribute("role")).toBe(false);
    expect(hint()!.querySelector(".ga-teaser-close")!.getAttribute("aria-label")).toBe("Dismiss");
    await vi.advanceTimersByTimeAsync(12000); // 34 s: round 2 over
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(8000); // 42 s: round 3
    expect(hintText()).toBe("Ciao!");
    await vi.advanceTimersByTimeAsync(12000); // 54 s: over
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(8000); // 62 s: no fourth round
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(4000);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(hint()).toBeNull();
  });

  it("rotates on the first page of the tab only: later pages keep the button still, the greeting still shows on hover", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load({ ...rotating, teaserOnHover: true, launcherStyle: "avatar", iconUrl: STILL, iconUrlAnimated: MOVING });
    expect(sessionStorage.getItem(KEY)).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    // Marked as it shows, not only when closed or followed; this page goes on with its rounds.
    expect(sessionStorage.getItem(KEY)).toBe("1");
    expect(await timeline([4000, 8000])).toEqual(["Orari?", "Tari?"]);
    api().destroy();
    images = [];
    // The next page of the tab (a reload too): nothing rotates, the moving image is not even fetched.
    await load({ ...rotating, teaserOnHover: true, launcherStyle: "avatar", iconUrl: STILL, iconUrlAnimated: MOVING });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
    expect(images.some((i) => i.src == MOVING)).toBe(false);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    expect(buttonImage()).toBe(STILL);
    api().destroy();
    // A new tab (its own session storage): it rotates again.
    sessionStorage.clear();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
  });

  it("its × ends it for the rest of the tab, on the next page too", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    await load(rotating);
    await vi.advanceTimersByTimeAsync(6000);
    expect(hintText()).toBe("Orari?");
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-close")!.click();
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(hint()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBe("1");
    api().destroy();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
  });

  it("opening the chat ends it for the rest of the tab", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const app = recordingApp();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    api().open();
    await settle();
    expect(app.opened()).toBe(1);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(hint()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBe("1");
    api().destroy();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
  });

  it("a click on a question asks it; a click on the greeting opens the chat", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    let app = recordingApp();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(6000);
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-text")!.click();
    await settle();
    expect(app.asked).toEqual(["Orari?"]);
    expect(app.opened()).toBe(0);
    expect(hint()).toBeNull();
    api().destroy();
    sessionStorage.clear();
    app = recordingApp();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(2000);
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-text")!.click();
    await settle();
    expect(app.asked).toEqual([]);
    expect(app.opened()).toBe(1);
  });

  it("Esc in the widget ends it, as its ×", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    await load(rotating);
    await vi.advanceTimersByTimeAsync(2000);
    escape(launcher());
    expect(hint()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBe("1");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
  });

  it("only the questions quotes answer, in quotes mode; no question: the loader's hint, once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    await load(rotating, { answerMode: "quotes", assistant: { name: "A", greeting: "", placeholder: "", disclaimer: "", suggestions: ["Orari?", "Tari?"], suggestionsQuotesReady: [false, true] } });
    expect(await timeline([2000, 6000, 10000])).toEqual(["Ciao!", "Tari?", null]);
    api().destroy();
    sessionStorage.clear();
    await load(rotating, { answerMode: "quotes", assistant: { name: "A", greeting: "", placeholder: "", disclaimer: "", suggestions: ["Orari?"], suggestionsQuotesReady: [false] } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    expect(hint()!.getAttribute("role")).toBe("status");
  });

  it("its line stays while the pointer is on it or the focus in it; let go, it goes a second later and the rounds are over", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    await load(rotating);
    await vi.advanceTimersByTimeAsync(6000);
    expect(hintText()).toBe("Orari?");
    pointer(hint()!, "pointerenter");
    await vi.advanceTimersByTimeAsync(LINE_MS * 5);
    expect(hintText()).toBe("Orari?");
    pointer(hint()!, "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS - 1);
    expect(hintText()).toBe("Orari?");
    await vi.advanceTimersByTimeAsync(1);
    expect(hint()).toBeNull();
    // No new line and no round 2 after the visitor was on it.
    expect(await timeline([PAUSE_MS, PAUSE_MS + LINE_MS * 10])).toEqual([null, null]);
    // The same with the focus in it.
    api().destroy();
    sessionStorage.clear();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(6000);
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-text")!.focus();
    await vi.advanceTimersByTimeAsync(LINE_MS * 2 + PAUSE_MS);
    expect(hintText()).toBe("Orari?");
    outside.focus();
    await vi.advanceTimersByTimeAsync(LEAVE_MS - 1);
    expect(hintText()).toBe("Orari?");
    await vi.advanceTimersByTimeAsync(1);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(PAUSE_MS + LINE_MS * 10);
    expect(hint()).toBeNull();
  });

  it("a press on a question hides it at once, while the chat is still on its way", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const app = recordingApp();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(6000);
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-text")!.click();
    expect(app.asked).toEqual([]);
    expect(hint()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBe("1");
    await settle();
    expect(app.asked).toEqual(["Orari?"]);
  });

  it("a paused widget shows no hint: rotating, on hover, or the loader's", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const paused = { paused: { at: "2026-12-11T10:00:00Z", by: null, mode: "notice" } };
    await load(rotating, paused);
    expect(launcher().hidden).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
    api().destroy();
    await load({ teaserOnHover: true, teaser: "Ciao!", teaserDelay: 120 }, paused);
    pointer(launcher(), "pointerenter");
    expect(hint()).toBeNull();
    api().destroy();
    lookRequests = 0;
    await load({ teaser: "Ciao!", teaserDelay: 1 }, paused);
    expect(lookRequests).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(hint()).toBeNull();
    expect(launcher().hidden).toBe(false);
  });

  it("for signed-in people only: the greeting alone, as today's hint", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    await load(rotating, { access: "signed-in" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    expect(hint()!.getAttribute("role")).toBe("status");
    await vi.advanceTimersByTimeAsync(LINE_MS * 3 + PAUSE_MS);
    expect(hintText()).toBe("Ciao!");
  });

  it("with one line nothing rotates: a question alone shows as the single hint does, once a tab", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const app = recordingApp();
    const one = { assistant: { name: "A", greeting: "", placeholder: "", disclaimer: "", suggestions: ["Orari?"] } };
    await load({ teaserMode: "rotate", teaserDelay: 2 }, one);
    await vi.advanceTimersByTimeAsync(1999);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(hintText()).toBe("Orari?");
    expect(hint()!.getAttribute("role")).toBe("status");
    expect(sessionStorage.getItem(KEY)).toBe("1");
    await vi.advanceTimersByTimeAsync(LINE_MS * 3 + PAUSE_MS);
    expect(hintText()).toBe("Orari?");
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-text")!.click();
    await settle();
    expect(app.asked).toEqual(["Orari?"]);
    api().destroy();
    await load({ teaserMode: "rotate", teaserDelay: 2 }, one);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
  });

  it("under reduced motion: one line for its time, gone at once, the button's text back; nothing cycles; no moving image", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} }));
    await load({ ...rotating, launcherStyle: "avatar", iconUrl: STILL, iconUrlAnimated: MOVING });
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    // One line, so a status message.
    expect(hint()!.getAttribute("role")).toBe("status");
    await vi.advanceTimersByTimeAsync(LINE_MS - 1);
    expect(hintText()).toBe("Ciao!");
    await vi.advanceTimersByTimeAsync(1);
    // Gone in the same step, without its exit, and no line or round comes by itself any more.
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
    await vi.advanceTimersByTimeAsync(PAUSE_MS + LINE_MS * 10);
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
    // The moving image is never fetched.
    expect(images.some((i) => i.src == MOVING)).toBe(false);
    expect(buttonImage()).toBe(STILL);
  });
});

describe("the moving image (iconUrlAnimated)", () => {
  const avatar = { launcherStyle: "avatar", iconUrl: STILL, iconUrlAnimated: MOVING };
  const loaded = () => {
    const img = images.find((i) => i.src == MOVING)!;
    img.onload!(new Event("load"));
  };

  it("moves at most 5 s after load, then the still image for good: not on hover, not on the tab's next page", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(avatar);
    expect(buttonImage()).toBe(STILL);
    expect(sessionStorage.getItem(MOVED)).toBeNull();
    loaded();
    expect(buttonImage()).toBe(MOVING);
    expect(sessionStorage.getItem(MOVED)).toBe("1");
    expect(MOTION_MS).toBe(5000);
    await vi.advanceTimersByTimeAsync(MOTION_MS - 1);
    expect(buttonImage()).toBe(MOVING);
    await vi.advanceTimersByTimeAsync(51);
    expect(buttonImage()).toBe(STILL);
    // The pointer does not play it again (a mascot that jumps again reads as a button that floats), nor does a touch.
    for (const kind of ["mouse", "pen", "touch"]) {
      pointer(launcher(), "pointerenter", kind);
      expect(buttonImage(), kind).toBe(STILL);
      pointer(launcher(), "pointerleave", kind);
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(buttonImage()).toBe(STILL);
    // The tab's next page: the still button, and the moving image is not even fetched.
    api().destroy();
    images = [];
    await load(avatar);
    expect(images.some((i) => i.src == MOVING)).toBe(false);
    expect(buttonImage()).toBe(STILL);
  });

  it("beside a rotating hint it moves the same 5 s, not again in a later round", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load({ ...avatar, teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 0 });
    loaded();
    expect(buttonImage()).toBe(MOVING);
    await vi.advanceTimersByTimeAsync(MOTION_MS + 50);
    expect(hint()).not.toBeNull();
    expect(buttonImage()).toBe(STILL);
    await vi.advanceTimersByTimeAsync(10_000 - MOTION_MS - 50);
    expect(hintText()).toBe("Tari?");
    expect(buttonImage()).toBe(STILL);
    await vi.advanceTimersByTimeAsync(2000); // 12 s: the pause
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(8000); // round 2
    expect(hint()).not.toBeNull();
    expect(buttonImage()).toBe(STILL);
  });

  it("stops at once when the chat opens", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(avatar);
    loaded();
    expect(buttonImage()).toBe(MOVING);
    api().open();
    await settle();
    expect(buttonImage()).toBe(STILL);
  });

  it("a question alone, shown as the single hint, leaves it still after 5 s, as the loader's hint does", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const one = { assistant: { name: "A", greeting: "", placeholder: "", disclaimer: "", suggestions: ["Orari?"] } };
    await load({ ...avatar, teaserMode: "rotate", teaserDelay: 2 }, one);
    loaded();
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Orari?");
    expect(buttonImage()).toBe(MOVING);
    await vi.advanceTimersByTimeAsync(MOTION_MS);
    expect(hintText()).toBe("Orari?");
    expect(buttonImage()).toBe(STILL);
  });

  it("a moving image that does not load leaves the still one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(avatar);
    images.find((i) => i.src == MOVING)!.onerror!(new Event("error"));
    pointer(launcher(), "pointerenter");
    expect(buttonImage()).toBe(STILL);
    // It has not played: the tab's next page tries again.
    expect(sessionStorage.getItem(MOVED)).toBeNull();
  });

  it("not over http, not without a still image, nor in a tab where the hint was closed", async () => {
    await load({ ...avatar, iconUrlAnimated: "http://cdn.example.org/moving.webp" });
    expect(images.some((i) => i.src.includes("moving"))).toBe(false);
    api().destroy();
    await load({ ...avatar, iconUrl: null });
    expect(buttonImage()).toBe("icon");
    expect(images.some((i) => i.src == MOVING)).toBe(false);
    api().destroy();
    sessionStorage.setItem(KEY, "1");
    await load(avatar);
    expect(images.some((i) => i.src == MOVING)).toBe(false);
  });
});

describe("the greeting on hover and keyboard focus (teaserOnHover)", () => {
  const hovering = { teaserOnHover: true, teaser: "Ciao!", teaserDelay: 120 };

  it("shows at once on hover, stays while the pointer is on it or on the hint, goes 1 s after it leaves", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(hovering);
    expect(hint()).toBeNull();
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    expect(hint()!.hasAttribute("role")).toBe(false);
    pointer(launcher(), "pointerleave");
    expect(LEAVE_MS).toBe(1000);
    await vi.advanceTimersByTimeAsync(999);
    expect(hint()).not.toBeNull();
    // Onto the hint: it stays (WCAG 1.4.13 hoverable).
    pointer(hint()!, "pointerenter");
    await vi.advanceTimersByTimeAsync(5000);
    expect(hintText()).toBe("Ciao!");
    pointer(hint()!, "pointerleave");
    await vi.advanceTimersByTimeAsync(1000);
    expect(hint()).toBeNull();
    // Not remembered: it shows again on the next hover.
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
  });

  it("a touch leaves no hint behind", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(hovering);
    pointer(launcher(), "pointerenter", "touch");
    pointer(launcher(), "pointerleave", "touch");
    expect(hint()).toBeNull();
  });

  it("shows on keyboard focus, goes 1 s after the focus leaves, and at once with Esc", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    await load(hovering);
    // happy-dom matches :focus-visible on the document's active element only (the host here); the browser test checks it.
    const l = launcher();
    const matches = l.matches.bind(l);
    l.matches = (s: string) => s == ":focus-visible" || matches(s);
    launcher().focus();
    expect(hintText()).toBe("Ciao!");
    outside.focus();
    await vi.advanceTimersByTimeAsync(1000);
    expect(hint()).toBeNull();
    // Esc anywhere on the page closes a hover hint at once (dismissible), and it comes back on the next hover.
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    escape(document.body);
    expect(hint()).toBeNull();
    // Brought by the focus before its delay ended, it counted as the tab's hint.
    expect(sessionStorage.getItem(KEY)).toBe("1");
    pointer(launcher(), "pointerleave");
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
  });

  it("not when the chat, closed from the keyboard, gives the focus back to the button", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const app = recordingApp();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    await load(hovering);
    const l = launcher();
    const matches = l.matches.bind(l);
    l.matches = (s: string) => s == ":focus-visible" || matches(s);
    api().open();
    await settle();
    // As app.ts close(): its event, then the focus back to the button.
    app.emit("close");
    launcher().focus();
    expect(hint()).toBeNull();
    // The visitor's own Tab onto the button later: the greeting.
    outside.focus();
    await settle();
    launcher().focus();
    expect(hintText()).toBe("Ciao!");
  });

  it("with the hint once: it shows after its delay as today's (a status message), once per tab", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    await load({ ...hovering, teaserDelay: 3 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(hintText()).toBe("Ciao!");
    expect(hint()!.getAttribute("role")).toBe("status");
    expect(sessionStorage.getItem(KEY)).toBe("1");
  });
});

describe("a picture button says what it is: the greeting on hover and keyboard focus by default (1.0.52)", () => {
  const picture = { launcherStyle: "avatar", iconUrl: STILL, teaser: "Ciao!", teaserDelay: 120 };
  const capsule = { launcherStyle: "avatar-capsule", launcherLabel: "Chiedi a noi", iconUrl: STILL, teaser: "Ciao!", teaserDelay: 120 };
  const keyboardFocus = () => {
    const l = launcher();
    const matches = l.matches.bind(l);
    l.matches = (s: string) => s == ":focus-visible" || matches(s);
    l.focus();
  };

  it("the picture alone, without the setting: on hover and on keyboard focus, gone 1 s after both have left", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    await load(picture);
    expect(hint()).toBeNull();
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(hint()).toBeNull();
    keyboardFocus();
    expect(hintText()).toBe("Ciao!");
    outside.focus();
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(hint()).toBeNull();
    // Brought before its delay ended, it is the tab's hint: nothing comes by itself after it.
    expect(sessionStorage.getItem(KEY)).toBe("1");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(hint()).toBeNull();
  });

  it("the picture with text after its text's ×: on hover, for the rest of the tab", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(capsule);
    // Pressed with the pointer (from the keyboard the focus goes to the button, and the greeting stays while it is there).
    host().shadowRoot!.querySelector(".ga-l-label-close")!.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true }));
    expect(launcher().classList.contains("ga-l-label-off")).toBe(true);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(hint()).toBeNull();
    // The tab's next page: the text stays closed, the greeting still comes on hover.
    api().destroy();
    await load(capsule);
    expect(launcher().classList.contains("ga-l-label-off")).toBe(true);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
  });

  it("turned off in the console (false): nothing on hover or focus, on either picture", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    for (const theme of [picture, capsule]) {
      sessionStorage.clear();
      sessionStorage.setItem(LABEL_OFF, "1");
      recordingApp();
      await load({ ...theme, teaserOnHover: false });
      pointer(launcher(), "pointerenter");
      await vi.advanceTimersByTimeAsync(300);
      expect(hint(), theme.launcherStyle).toBeNull();
      pointer(launcher(), "pointerleave");
      keyboardFocus();
      await vi.advanceTimersByTimeAsync(300);
      expect(hint(), theme.launcherStyle).toBeNull();
      api().destroy();
    }
  });

  it("not on a round icon or a pill without the setting, nor on a picture without a greeting", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    for (const theme of [
      // A size makes the server mark the round icon for the styles' file, so the file's rule is what is tested.
      { launcherStyle: "icon", launcherSize: 64, iconUrl: STILL, teaser: "Ciao!", teaserDelay: 120 },
      { launcherStyle: "pill", launcherLabel: "Chiedi a noi", teaser: "Ciao!", teaserDelay: 120 },
      { ...picture, teaser: "" },
    ]) {
      sessionStorage.clear();
      recordingApp();
      await load(theme);
      pointer(launcher(), "pointerenter");
      await vi.advanceTimersByTimeAsync(300);
      expect(hint(), JSON.stringify(theme)).toBeNull();
      pointer(launcher(), "pointerleave");
      keyboardFocus();
      await vi.advanceTimersByTimeAsync(300);
      expect(hint(), JSON.stringify(theme)).toBeNull();
      api().destroy();
    }
  });
});

describe("after the review of 1.0.47", () => {
  const rotating = { teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 2 };
  const capsule = { launcherStyle: "avatar-capsule", launcherLabel: "Chiedi a noi", iconUrl: STILL };
  /** As in a browser that shows the focus ring: happy-dom matches :focus-visible on the document's active element only. */
  const keyboardFocus = () => {
    const l = launcher();
    const matches = l.matches.bind(l);
    l.matches = (s: string) => s == ":focus-visible" || matches(s);
    l.focus();
  };

  it("on hover between rounds the hint goes on from the line after the last one, changing while the pointer rests on the button", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load({ ...rotating, teaserOnHover: true });
    // Round 1 from 2 s to 14 s (Ciao!, Orari?, Tari?), then the pause; round 2 would start at 22 s.
    await vi.advanceTimersByTimeAsync(14_000);
    expect(hint()).toBeNull();
    pointer(launcher(), "pointerenter");
    // After Tari?, the next line: never the same one back again.
    expect(hintText()).toBe("Ciao!");
    await vi.advanceTimersByTimeAsync(LINE_MS);
    expect(hintText()).toBe("Orari?");
    expect(hint()!.querySelectorAll(".ga-line")).toHaveLength(3);
    // On the hint itself its line stays; round 2 does not start, the visitor having come.
    pointer(launcher(), "pointerleave");
    pointer(hint()!, "pointerenter");
    const box = hint();
    await vi.advanceTimersByTimeAsync(LINE_MS * 5);
    expect(hint()).toBe(box);
    expect(hintText()).toBe("Orari?");
    // Let go: a second later it goes, and nothing comes back by itself.
    pointer(hint()!, "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS - 1);
    expect(hintText()).toBe("Orari?");
    await vi.advanceTimersByTimeAsync(1);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(PAUSE_MS * 3 + LINE_MS * 10);
    expect(hint()).toBeNull();
  });

  it("its × closes the greeting however it is pressed, with nothing of where the pointer is; hovering again shows it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load({ ...capsule, teaser: "Ciao!", teaserDelay: 1, teaserOnHover: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(hintText()).toBe("Ciao!");
    // A press from the keyboard or a screen reader: a click at no point.
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-close")!.click();
    expect(hint()).toBeNull();
    for (const at of [100, 600, 1500, 3000]) {
      await vi.advanceTimersByTimeAsync(at);
      expect(hint(), `${at} ms`).toBeNull();
    }
    expect(sessionStorage.getItem(KEY)).toBe("1");
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
  });

  it("the keyboard focus resting on the button: once through the lines, then the last one for good; focus gone, it goes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    await load({ ...rotating, teaserOnHover: true });
    await vi.advanceTimersByTimeAsync(1000);
    keyboardFocus();
    expect(hintText()).toBe("Ciao!");
    // The delay ends at 2 s with the hint on screen: no round starts under the focus, one pass, then the last line.
    expect(await sample([LINE_MS, LINE_MS * 2])).toEqual(["Orari?", "Tari?"]);
    const steps = Array.from({ length: 60 }, (_, i) => LINE_MS * 2 + (i + 1) * 500);
    expect(new Set(await sample(steps))).toEqual(new Set(["Tari?"]));
    // Tab into the hint: its line stays.
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-text")!.focus();
    await vi.advanceTimersByTimeAsync(LINE_MS * 3);
    expect(hintText()).toBe("Tari?");
    outside.focus();
    await vi.advanceTimersByTimeAsync(LEAVE_MS - 1);
    expect(hintText()).toBe("Tari?");
    await vi.advanceTimersByTimeAsync(1);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(PAUSE_MS * 3 + LINE_MS * 10);
    expect(hint()).toBeNull();
  });

  it("beside the picture with text, the hint takes the text's place: one prompt at a time, never a second one above", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const app = recordingApp();
    await load({ ...capsule, teaser: "Ciao!", teaserDelay: 1 });
    // The text and the hint are one pill tucked under the picture, with the site's colour as a line under the text.
    const sheet = lookSheet();
    expect(sheet).toMatch(/\.ga-l-capsule \.ga-launcher-label[^{}]*\{[^}]*margin-right: ?calc\(/);
    expect(sheet).toMatch(/\.ga-teaser\.ga-teaser-side[^{}]*\{[^}]*right: ?calc\(var\(--ga-offset-x, ?20px\) \+ var\(--ga-launcher-size, ?56px\) ?\/ ?2\)/);
    expect(sheet).toMatch(/\.ga-l-side-hint[^{}]*\.ga-launcher-label[^{}]*\{[^}]*display: ?none/);
    await vi.advanceTimersByTimeAsync(999);
    expect(hint()).toBeNull();
    expect(launcher().classList.contains("ga-l-side-hint")).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    // The hint, beside the picture in the text's place: the text is hidden while it shows.
    expect(hintText()).toBe("Ciao!");
    expect(hint()!.classList.contains("ga-teaser-side")).toBe(true);
    expect(launcher().classList.contains("ga-l-side-hint")).toBe(true);
    expect(host().shadowRoot!.querySelectorAll(".ga-teaser")).toHaveLength(1);
    expect(hint()!.getAttribute("role")).toBe("status");
    expect(sessionStorage.getItem(KEY)).toBe("1");
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-text")!.click();
    await settle();
    expect(app.opened()).toBe(1);
    expect(hint()).toBeNull();
    // The text comes back once the hint has gone its way.
    await vi.advanceTimersByTimeAsync(OUT_MS);
    expect(launcher().classList.contains("ga-l-side-hint")).toBe(false);
  });

  it("a button with its text inside it (pill) shows its hint beside it too, never above it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load({ ...capsule, launcherStyle: "pill", teaser: "Ciao!", teaserDelay: 0 });
    await vi.advanceTimersByTimeAsync(10);
    expect(hintText()).toBe("Ciao!");
    expect(hint()!.classList.contains("ga-teaser-side")).toBe(true);
    expect(launcher().classList.contains("ga-l-side-hint")).toBe(true);
  });

  it("the text beside the picture has a × of its own: pressed, the text and the hint go for the tab", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const x = () => host().shadowRoot!.querySelector<HTMLButtonElement>(".ga-l-label-close");
    // The loader's hint, still to come: the × ends it too.
    await load({ ...capsule, teaser: "Ciao!", teaserDelay: 1 });
    expect(x()!.previousElementSibling).toBe(launcher());
    expect(x()!.type).toBe("button");
    expect(x()!.getAttribute("aria-label")).toBe("Dismiss: Chiedi a noi");
    expect(launcher().classList.contains("ga-l-x")).toBe(true);
    expect(lookSheet()).toMatch(/\.ga-l-capsule\.ga-l-x \.ga-launcher-label[^{}]*\{[^}]*padding-right: ?calc\(var\(--ga-launcher-size, ?56px\) ?\/ ?2 \+ 42px\)/);
    // From the keyboard (no pointer: detail 0) the focus goes to the button; the text goes, the button stays.
    x()!.click();
    expect(x()).toBeNull();
    expect(launcher().classList.contains("ga-l-label-off")).toBe(true);
    expect(launcher().classList.contains("ga-l-x")).toBe(false);
    expect(host().shadowRoot!.activeElement).toBe(launcher());
    expect(sessionStorage.getItem(LABEL_OFF)).toBe("1");
    await vi.advanceTimersByTimeAsync(5000);
    expect(hint()).toBeNull();
    // The tab's next page: no text, no ×.
    api().destroy();
    await load(capsule);
    expect(launcher().classList.contains("ga-l-label-off")).toBe(true);
    expect(x()).toBeNull();
  });

  it("the label's × closes a hint on screen too, keeps the focus where a pointer leaves it, and is only for a text always shown", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const x = () => host().shadowRoot!.querySelector<HTMLButtonElement>(".ga-l-label-close");
    for (const placement of ["above", "beside"]) {
      sessionStorage.clear();
      await load({ ...capsule, teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 0, teaserPlacement: placement });
      await vi.advanceTimersByTimeAsync(10);
      expect(hintText(), placement).toBe("Ciao!");
      x()!.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true }));
      expect(hint(), placement).toBeNull();
      expect(host().shadowRoot!.activeElement, placement).not.toBe(launcher());
      await vi.advanceTimersByTimeAsync(30_000);
      expect(hint(), placement).toBeNull();
      api().destroy();
    }
    // Shown on hover only, or no text: nothing to close.
    sessionStorage.clear();
    await load({ ...capsule, launcherLabelMode: "hover" });
    expect(x()).toBeNull();
    api().destroy();
    await load({ ...capsule, launcherStyle: "avatar" });
    expect(x()).toBeNull();
  });

  it("the button text and each line of a hint run in the direction of their own text; the open chat's button is round", async () => {
    await load({ ...rotating, launcherStyle: "pill", launcherLabel: "Chiedi a noi" });
    const sheet = lookSheet();
    for (const sel of [".ga-launcher-label", ".ga-l-pill::after", ".ga-l-capsule::after", ".ga-teaser-text", ".ga-line"])
      expect(sheet, sel).toMatch(new RegExp(`${sel.replace(/[.:]/g, (c) => `\\${c}`)}[^{}]*\\{[^}]*unicode-bidi: ?plaintext`));
    // The pill's rule only while the chat is closed: open, the button is the chat's round close button, as before.
    expect(sheet).toMatch(/\.ga-l-pill\.ga-launcher:not\(\[aria-expanded=["']?true["']?\]\) \{[^}]*width: ?auto/);
  });

  it("a styles file that has not come after 3 s: the button and the hint as without it; coming later, it is ignored", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    lookMode = "hold";
    await load({ launcherStyle: "avatar", iconUrl: STILL, launcherLabel: "Chiedi a noi", teaser: "Ciao!", teaserDelay: 1 });
    expect(launcher().hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(2999);
    expect(launcher().hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(launcher().hidden).toBe(false);
    expect(launcher().className).toBe("ga-launcher ga-pill");
    await vi.advanceTimersByTimeAsync(1000);
    expect(hintText()).toBe("Ciao!");
    expect(hint()!.getAttribute("role")).toBe("status");
    // The file now: nothing changes on this page.
    release();
    await settle();
    expect(launcher().className).toBe("ga-launcher ga-pill");
    expect(lookSheet()).toBe("");
  });

  it("a page that opens the chat at load shows no hint while the chat comes, with the styles' file or without it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    holdApp = true;
    for (const [mode, theme] of [
      ["load", { ...rotating, teaserDelay: 0, teaserOnHover: true }],
      ["load", { ...capsule, teaser: "Ciao!", teaserDelay: 0 }],
      ["fail", { ...rotating, teaserDelay: 0 }],
      ["load", { teaser: "Ciao!", teaserDelay: 0 }],
    ] as const) {
      lookMode = mode;
      await load(theme, {}, { "data-open": "true" });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(launcher().getAttribute("aria-expanded"), mode).toBe("false");
      expect(hint(), `${mode} ${JSON.stringify(theme)}`).toBeNull();
      pointer(launcher(), "pointerenter");
      expect(hint(), mode).toBeNull();
      api().destroy();
      sessionStorage.clear();
    }
  });

  it('data-teaser="" is that page\'s opt-out: no hint there at all, the rotation and the hover included', async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const start = Date.now();
    // As MAiAConfig.teaser (happy-dom reads no empty data-* attribute; the page's attribute is the same option).
    g.MAiAConfig = { teaser: "" };
    await load({ ...rotating, teaserOnHover: true });
    for (const at of [2000, 6000, 10_000, 30_000, 60_000]) {
      await vi.advanceTimersByTimeAsync(at - Date.now() + start);
      expect(hint(), `${at} ms`).toBeNull();
    }
    pointer(launcher(), "pointerenter");
    expect(hint()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    api().destroy();
    // The same with the picture with text, whose hint is its own.
    g.MAiAConfig = { teaser: " " };
    await load({ ...capsule, teaser: "Ciao!", teaserDelay: 0 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hint()).toBeNull();
  });

  it("a hint holds all its lines, one shown; the pill eases to the size of the line shown", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    // happy-dom lays nothing out: each line's size as a browser measures it.
    const sizes: Record<string, number[]> = { "Ciao!": [40, 18], "Orari?": [52, 18], "Tari?": [44, 36] };
    const size = (el: HTMLElement, i: number) => sizes[el.textContent ?? ""]?.[i] ?? 0;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return size(this, 0);
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return size(this, 1);
    });
    await load(rotating);
    await vi.advanceTimersByTimeAsync(2000);
    const box = hint()!;
    const lines = box.querySelector<HTMLElement>(".ga-lines")!;
    expect([...box.querySelectorAll(".ga-line")].map((l) => l.textContent)).toEqual(["Ciao!", "Orari?", "Tari?"]);
    expect(box.querySelectorAll(".ga-now")).toHaveLength(1);
    expect([lines.style.width, lines.style.height]).toEqual(["40px", "18px"]);
    await vi.advanceTimersByTimeAsync(LINE_MS);
    expect(hint()).toBe(box);
    expect(hintText()).toBe("Orari?");
    expect(box.querySelectorAll(".ga-now")).toHaveLength(1);
    expect([lines.style.width, lines.style.height]).toEqual(["52px", "18px"]);
    await vi.advanceTimersByTimeAsync(LINE_MS);
    expect([lines.style.width, lines.style.height]).toEqual(["44px", "36px"]);
    // The lines share one cell and cross-fade; the box eases its size; nothing moves under reduced motion.
    const sheet = lookSheet();
    expect(sheet).toMatch(/\.ga-line \{[^}]*grid-area: ?1 ?\/ ?1;[^}]*opacity: ?0;[^}]*visibility: ?hidden/);
    expect(sheet).toMatch(/\.ga-line\.ga-now \{[^}]*opacity: ?1;[^}]*visibility: ?visible/);
    expect(sheet).toMatch(/\.ga-lines \{[^}]*transition: ?width 0?\.28s[^}]*height 0?\.28s/);
    expect(sheet).toMatch(/prefers-reduced-motion: ?reduce[^{]*\{[^}]*\.ga-teaser \*[^{]*\{[^}]*transition: ?none/);
  });

  it("a question in the hint says what a press does, in the visitor's language; the greeting does not", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    await load(rotating, {}, { "data-locale": "it" });
    await vi.advanceTimersByTimeAsync(2000);
    const text = () => hint()!.querySelector(".ga-teaser-text")!;
    expect(text().hasAttribute("aria-describedby")).toBe(false);
    await vi.advanceTimersByTimeAsync(LINE_MS);
    expect(hintText()).toBe("Orari?");
    expect(text().getAttribute("aria-describedby")).toBe("ga-ask");
    const said = host().shadowRoot!.getElementById("ga-ask")!;
    expect(said.textContent).toBe("Invia la domanda all'assistente virtuale");
    expect(said.hidden).toBe(true);
    // The visible text stays the question.
    expect(text().querySelector(".ga-now")!.textContent).toBe("Orari?");
  });

  it("a page's own button text makes it round or a pill as before, whatever the other languages hold", async () => {
    // Round saved, without a text in the visitor's language (another language has one): the page's text makes a pill.
    await load({ launcherStyle: "icon", launcherSize: 64 }, { texts: { de: { launcherLabel: "Fragen" } } }, { "data-launcher-label": "Chiedi a noi" });
    expect(launcher().classList.contains("ga-l-pill")).toBe(true);
    expect(launcher().classList.contains("ga-pill")).toBe(true);
    api().destroy();
    // A pill saved with a text, another language empty: the page that empties the text gets the round button.
    g.MAiAConfig = { launcherLabel: "" };
    await load({ launcherStyle: "pill", launcherLabel: "Chiedi a noi", launcherSize: 64 }, { texts: { de: { launcherLabel: "" } } });
    expect(launcher().classList.contains("ga-l-icon")).toBe(true);
    expect(launcher().classList.contains("ga-pill")).toBe(false);
    api().destroy();
    g.MAiAConfig = undefined;
    // Without the page's text the saved choice holds: round with a saved text names the button only.
    await load({ launcherStyle: "icon", launcherLabel: "Chiedi a noi", launcherSize: 64 });
    expect(launcher().classList.contains("ga-l-icon")).toBe(true);
  });

  it("a picture fitted in the circle keeps its corners: it is not rounded, the button draws the white circle and the ring", async () => {
    for (const style of ["avatar", "avatar-capsule"]) {
      lookMode = "hold";
      await load({ launcherStyle: style, iconUrl: STILL, launcherLabel: "Chiedi a noi" });
      const img = launcher().querySelector("img")!;
      Object.defineProperties(img, { naturalWidth: { value: 80 }, naturalHeight: { value: 96 }, complete: { value: true } });
      release();
      await settle();
      expect(img.classList.contains("ga-fit"), style).toBe(true);
      expect(launcher().classList.contains("ga-l-fit"), style).toBe(true);
      const sheet = lookSheet();
      expect(sheet, style).toMatch(/\.ga-look-img\.ga-fit \{[^}]*border-radius: ?0(px)?[;\s}]/);
      // Its square takes no pointer: the click and hover area stays the circle.
      expect(sheet, style).toMatch(/\.ga-look-img\.ga-fit \{[^}]*pointer-events: ?none/);
      expect(sheet, style).toMatch(/\.ga-l-avatar\.ga-l-fit:not\(\[aria-expanded=["']?true["']?\]\) \{[^}]*background: ?(#fff|rgb\(255, 255, 255\))/);
      expect(sheet, style).toMatch(/\.ga-l-capsule\.ga-l-fit:not\(\[aria-expanded=["']?true["']?\]\)::before \{[^}]*border-radius: ?50%/);
      api().destroy();
    }
  });

  it("the white circle and the ring follow the picture on the button, still or moving, either one not square", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const sized = (img: HTMLImageElement, [w, h]: readonly number[]) =>
      Object.defineProperties(img, { naturalWidth: { value: w }, naturalHeight: { value: h }, complete: { value: true } });
    const framed = () => launcher().classList.contains("ga-l-fit");
    const TALL = [80, 96] as const;
    const SQUARE = [96, 96] as const;
    for (const style of ["avatar", "avatar-capsule"])
      for (const [still, moving] of [
        [TALL, SQUARE],
        [SQUARE, TALL],
      ]) {
        const what = `${style}, still ${still}, moving ${moving}`;
        lookMode = "hold";
        images = [];
        sessionStorage.clear();
        await load({ launcherStyle: style, launcherLabel: "Chiedi a noi", iconUrl: STILL, iconUrlAnimated: MOVING });
        sized(launcher().querySelector("img")!, still);
        release();
        await settle();
        expect(framed(), what).toBe(still == TALL);
        const img = images.find((i) => i.src == MOVING)!;
        sized(img, moving);
        img.onload!(new Event("load"));
        await settle();
        expect(buttonImage(), what).toBe(MOVING);
        expect(framed(), `${what}: moving`).toBe(moving == TALL);
        await vi.advanceTimersByTimeAsync(MOTION_MS + 50);
        expect(buttonImage(), what).toBe(STILL);
        expect(framed(), `${what}: after the motion`).toBe(still == TALL);
        pointer(launcher(), "pointerenter");
        expect(buttonImage(), what).toBe(STILL);
        expect(framed(), `${what}: on hover`).toBe(still == TALL);
        pointer(launcher(), "pointerleave");
        api().destroy();
      }
  });

  it("a hint's × gives the focus to the button only when pressed without a pointer with the focus in the hint", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const own = host;
    const pageButton = document.body.appendChild(document.createElement("button"));
    try {
      for (const [how, from, detail, gives] of [
        ["Enter on the × (no pointer, the focus on it)", "x", 0, true],
        ["a mouse click (the press focuses the ×)", "x", 1, false],
        ["a tap (the press focuses the ×)", "x", 1, false],
        ["a virtual click with the focus on the page's own button", "page", 0, false],
      ] as const) {
        sessionStorage.clear();
        await load({ ...rotating, teaserDelay: 0, teaserOnHover: true });
        await vi.advanceTimersByTimeAsync(10);
        expect(hintText(), how).toBe("Ciao!");
        const close = hint()!.querySelector<HTMLButtonElement>(".ga-teaser-close")!;
        (from == "x" ? close : pageButton).focus();
        close.dispatchEvent(new MouseEvent("click", { detail, bubbles: true, composed: true }));
        expect(hint(), how).toBeNull();
        expect(own().shadowRoot!.activeElement === launcher(), how).toBe(gives);
        if (from == "page") expect(document.activeElement, how).toBe(pageButton);
        await vi.advanceTimersByTimeAsync(LEAVE_MS * 2);
        expect(hint(), `${how}: no greeting`).toBeNull();
        api().destroy();
      }
    } finally {
      pageButton.remove();
    }
  });

  it("Esc closes the loader's single hint of a widget with the new settings, the focus in it going to the button", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const pageButton = document.body.appendChild(document.createElement("button"));
    try {
      for (const [how, theme, from, closes, gives] of [
        ["the focus on the hint's text", { launcherStyle: "avatar-capsule", launcherSize: 64 }, "text", true, true],
        ["the focus on the button", { launcherStyle: "avatar-capsule", launcherSize: 64 }, "button", true, false],
        ["the focus on the page", { launcherStyle: "avatar-capsule", launcherSize: 64 }, "page", false, false],
        // 1.0.46 settings only: as 1.0.46, Esc does nothing to the hint.
        ["1.0.46 settings only, the focus on the hint's text", {}, "text", false, false],
      ] as const) {
        sessionStorage.clear();
        await load({ ...theme, launcherLabel: "Chiedi a noi", teaser: "Ciao!", teaserDelay: 0 });
        await vi.advanceTimersByTimeAsync(10);
        expect(hintText(), how).toBe("Ciao!");
        const at = from == "text" ? hint()!.querySelector<HTMLElement>(".ga-teaser-text")! : from == "button" ? launcher() : pageButton;
        at.focus();
        escape(at);
        expect(hint() === null, how).toBe(closes);
        expect(host().shadowRoot!.activeElement === launcher(), how).toBe(gives || from == "button");
        if (closes) expect(sessionStorage.getItem(KEY), `${how}: for the rest of the tab`).toBe("1");
        api().destroy();
      }
    } finally {
      pageButton.remove();
    }
  });

  it("a picture that is not square shows whole inside the circle; a square one fills it", async () => {
    for (const [w, h, fitted] of [
      [80, 96, "0.768"],
      [96, 96, null],
      [300, 100, "0.949"],
    ] as const) {
      lookMode = "hold";
      await load({ launcherStyle: "avatar", iconUrl: STILL });
      const img = launcher().querySelector("img")!;
      // happy-dom loads no image: its size as the browser reads it once loaded.
      Object.defineProperties(img, { naturalWidth: { value: w }, naturalHeight: { value: h }, complete: { value: true } });
      release();
      await settle();
      expect(img.classList.contains("ga-fit"), `${w}x${h}`).toBe(!!fitted);
      expect(img.style.getPropertyValue("--ga-fit") || null, `${w}x${h}`).toBe(fitted);
      api().destroy();
    }
  });
});

describe("one prompt on the button with text: what a press does (1.0.50)", () => {
  const capsule = { launcherStyle: "avatar-capsule", launcherLabel: "Chiedi a noi", iconUrl: STILL };
  const pill = { launcherStyle: "pill", launcherLabel: "Chiedi a noi" };
  /** What a press at the pointer's place reaches: the hint's text when it shows (it lies over the button's text), else the button. */
  const pressHere = () => (hint()?.querySelector<HTMLButtonElement>(".ga-teaser-text") ?? launcher()).click();

  it("hovering the text brings the hint in its place: a press asks a line legible long enough to be read, else opens the chat", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const pressAt = () => hint()!.querySelector(".ga-teaser-text")!.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true }));
    // [time after the hint came, the pointer moved on the hint at (or never), what the press asks]
    const legible = IN_MS;
    for (const [wait, move, asked] of [
      // Aimed at the button's text: pressed 0.3 s after arriving, the line not legible long enough.
      [300, null, []],
      [legible + READ_MS - 100, legible + 50, []],
      // Legible long enough: asked, whether the pointer rested (reading) or moved.
      [legible + READ_MS, null, ["Orari?"]],
      [legible + READ_MS, legible + 50, ["Orari?"]],
      // Rested on it, read it, pressed 2 s later without moving.
      [2000, null, ["Orari?"]],
    ] as const) {
      sessionStorage.clear();
      const app = recordingApp();
      // Rotating questions without a greeting, the rotation still to come.
      await load({ ...capsule, teaserMode: "rotate", teaserDelay: 20 });
      pointer(launcher(), "pointerenter");
      expect(hintText()).toBe("Orari?");
      expect(launcher().classList.contains("ga-l-side-hint")).toBe(true);
      if (move != null) {
        await vi.advanceTimersByTimeAsync(move);
        hint()!.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse" }));
      }
      await vi.advanceTimersByTimeAsync(wait - (move ?? 0));
      pressAt();
      await settle();
      expect(app.asked, `${wait} ms, moved at ${move}`).toEqual(asked);
      expect(app.opened(), `${wait} ms, moved at ${move}`).toBe(asked.length ? 0 : 1);
      api().destroy();
    }
    // From the keyboard (Enter, Space: no pointer) a press asks the line at once: it was chosen there.
    sessionStorage.clear();
    const keys = recordingApp();
    await load({ ...capsule, teaserMode: "rotate", teaserDelay: 20 });
    launcher().focus();
    pointer(launcher(), "pointerenter");
    hint()!.querySelector<HTMLButtonElement>(".ga-teaser-text")!.click();
    await settle();
    expect(keys.asked).toEqual(["Orari?"]);
    api().destroy();
    // A finger lands where it aims: a tap on a line read long enough asks it.
    sessionStorage.clear();
    const finger = recordingApp();
    await load({ ...capsule, teaserMode: "rotate", teaserDelay: 20 });
    pointer(launcher(), "pointerenter");
    await vi.advanceTimersByTimeAsync(IN_MS + READ_MS);
    hint()!.querySelector(".ga-teaser-text")!.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    pressAt();
    await settle();
    expect(finger.asked).toEqual(["Orari?"]);
    api().destroy();
    // A line that has just changed is legible after its change's fade, not when it came into the hint: pressed 0.3 s
    // after the change, or just before its reading time, the chat opens; at its reading time (about 0.8 s) it asks.
    for (const [after, asked] of [[300, []], [CHANGE_MS + READ_MS - 50, []], [CHANGE_MS + READ_MS, ["Tari?"]]] as const) {
      sessionStorage.clear();
      const change = recordingApp();
      await load({ ...capsule, teaserMode: "rotate", teaserDelay: 20 });
      pointer(launcher(), "pointerenter");
      await vi.advanceTimersByTimeAsync(LINE_MS);
      expect(hintText()).toBe("Tari?");
      await vi.advanceTimersByTimeAsync(after);
      pressAt();
      await settle();
      expect(change.asked, `${after} ms after the change`).toEqual(asked);
      api().destroy();
    }
    expect(CHANGE_MS + READ_MS).toBe(820);
    // A pill without the console's «hint on hover»: the pointer changes nothing, a press opens the chat.
    sessionStorage.clear();
    const app = recordingApp();
    await load({ ...pill, teaserMode: "rotate", teaserDelay: 20 });
    pointer(launcher(), "pointerenter");
    await vi.advanceTimersByTimeAsync(300);
    expect(hint()).toBeNull();
    pressHere();
    await settle();
    expect(app.asked).toEqual([]);
  });

  it("without the console's «hint on hover» (teaserOnHover) the pointer changes neither the text nor the shape of a pill, nor of a picture where it is off", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    // A pill without it; the picture with text with it turned off (without it, a picture shows it: 1.0.52).
    for (const style of [pill, { ...capsule, teaserOnHover: false }]) {
      sessionStorage.clear();
      recordingApp();
      await load({ ...style, teaser: "Ciao!", teaserDelay: 120 });
      pointer(launcher(), "pointerenter");
      await vi.advanceTimersByTimeAsync(300);
      expect(hint(), style.launcherStyle).toBeNull();
      expect(launcher().classList.contains("ga-l-side-hint"), style.launcherStyle).toBe(false);
      pointer(launcher(), "pointerleave");
      api().destroy();
      // With it, the greeting shows in the text's place.
      sessionStorage.clear();
      await load({ ...style, teaser: "Ciao!", teaserDelay: 120, teaserOnHover: true });
      pointer(launcher(), "pointerenter");
      expect(hintText(), style.launcherStyle).toBe("Ciao!");
      api().destroy();
    }
  });

  it("a hint that comes under the resting pointer holds its line there; the pointer gone, it goes and nothing comes back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load({ ...capsule, teaserMode: "rotate", teaserDelay: 1 });
    // The browser's hit test at the resting pointer: the hint, now in the text's place.
    const root = host().shadowRoot! as ShadowRoot & { elementFromPoint: (x: number, y: number) => Element | null };
    root.elementFromPoint = () => root.querySelector(".ga-teaser .ga-line");
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Orari?");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hintText()).toBe("Orari?");
    // The pointer leaves: a second later the hint goes; no new line, no round.
    pointer(launcher(), "pointerleave");
    pointer(hint()!, "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS - 1);
    expect(hintText()).toBe("Orari?");
    await vi.advanceTimersByTimeAsync(1);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
  });

  it("after the hint's × at the same spot, a second press there leaves the button's text; once the pointer has left, the text's × works", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const x = () => host().shadowRoot!.querySelector<HTMLButtonElement>(".ga-l-label-close");
    const press = (el: Element) => el.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true, composed: true }));
    await load({ ...capsule, teaser: "Ciao!", teaserDelay: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(hintText()).toBe("Ciao!");
    pointer(hint()!, "pointerenter");
    press(hint()!.querySelector(".ga-teaser-close")!);
    expect(hint()).toBeNull();
    // The text's × now lies under the pointer: hidden, and a press on it closes nothing more.
    expect(launcher().classList.contains("ga-l-veto")).toBe(true);
    expect(lookSheet()).toMatch(/\.ga-l-veto ?~ ?\.ga-l-label-close ?\{[^}]*opacity: ?0/);
    press(x()!);
    expect(launcher().classList.contains("ga-l-label-off")).toBe(false);
    expect(sessionStorage.getItem(LABEL_OFF)).toBeNull();
    // Moving on the × keeps it so; the pointer elsewhere ends it.
    x()!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true }));
    press(x()!);
    expect(launcher().classList.contains("ga-l-label-off")).toBe(false);
    document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true }));
    expect(launcher().classList.contains("ga-l-veto")).toBe(false);
    press(x()!);
    expect(launcher().classList.contains("ga-l-label-off")).toBe(true);
  });

  it("closed under the pointer, by its × or Esc, the hint does not come back where its place was; the pointer gone and back, it goes on", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    for (const how of ["×", "Esc"]) {
      sessionStorage.clear();
      recordingApp();
      await load({ ...capsule, teaserMode: "rotate", teaserDelay: 1 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(hintText(), how).toBe("Orari?");
      // The pointer rests on the hint, in the text's place over the button: there once the hint has gone.
      const root = host().shadowRoot! as ShadowRoot & { elementFromPoint: (x: number, y: number) => Element | null };
      root.elementFromPoint = () => launcher().querySelector(".ga-launcher-label");
      pointer(hint()!, "pointerenter");
      if (how == "×") hint()!.querySelector<HTMLButtonElement>(".ga-teaser-close")!.click();
      else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await vi.advanceTimersByTimeAsync(OUT_MS);
      expect(hint(), how).toBeNull();
      // The hint's place gone, the browser finds the button under the resting pointer: nothing comes back there.
      pointer(launcher(), "pointerenter");
      await vi.advanceTimersByTimeAsync(LINE_MS * 3);
      expect(hint(), how).toBeNull();
      pointer(launcher(), "pointerleave");
      pointer(launcher(), "pointerenter");
      expect(hintText(), how).toBe("Tari?");
      api().destroy();
    }
  });

  it("the pill's colour is a background-color of its own: a browser without color-mix() keeps the pill, without the line", async () => {
    // The test DOM drops what it cannot read (color-mix(), as Safari < 16.2): the colour must stand alone. The line's
    // place under the text is measured in a real browser (e2e).
    recordingApp();
    await load({ ...capsule, teaser: "Ciao!", teaserDelay: 120 });
    const sheet = lookSheet();
    for (const rule of [/\.ga-l-capsule \.ga-launcher-label[^{}]*\{([^}]*)\}/, /\.ga-teaser\.ga-teaser-side ?\{([^}]*)\}/]) {
      const body = sheet.match(rule)![1]!;
      expect(body).not.toMatch(/(^|;) ?background: ?/);
      expect(body).toMatch(/background-color: ?var\(--ga-bg, ?#fff\)/);
      expect(body).toMatch(/background-size: ?calc\(100% - 20px\) 2px/);
    }
    expect(sheet).toMatch(/\.ga-teaser\.ga-teaser-side ?\{[^}]*padding-block: ?8px calc\(6px \+ 5px ?\* ?var\(--ga-text-scale, ?1\)\)/);
  });

  it("in dark mode the hint in the text's place keeps the accent line, on the dark surface", async () => {
    // The loader's dark teaser rule sets the whole background and is more specific than the pill's own rule: the
    // pill's dark rule must bring the line back, then the dark colour.
    recordingApp();
    await load({ ...capsule, teaser: "Ciao!", teaserDelay: 120 });
    const body = lookSheet().match(/\[data-ga-scheme="?dark"?\]\) \.ga-teaser\.ga-teaser-side ?\{([^}]*)\}/)![1]!;
    expect(body).toMatch(/background-size: ?calc\(100% - 20px\) 2px/);
    expect(body).toMatch(/background-repeat: ?no-repeat/);
    expect(body).toMatch(/background-color: ?var\(--ga-surface, ?#25272c\)/);
  });
});

describe("one sequence of lines, coming and going softly, the × as the console says (1.0.52)", () => {
  const rotating = { teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 2, teaserOnHover: true };
  const capsule = { launcherStyle: "avatar-capsule", launcherLabel: "Chiedi a noi", iconUrl: STILL };
  const x = () => host().shadowRoot!.querySelector(".ga-teaser:not(.ga-out) .ga-teaser-close");
  const labelX = () => host().shadowRoot!.querySelector(".ga-l-label-close");
  /** The lines the hint shows at each of `times` (ms from now). */
  async function seen(times: number[]) {
    const out: (string | null)[] = [];
    let now = 0;
    for (const t of times) {
      await vi.advanceTimersByTimeAsync(t - now);
      now = t;
      out.push(hintText());
    }
    return out;
  }

  it("closed with the pointer on a hint above the button, the pointer's next way onto the button brings the next line", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    pointer(hint()!, "pointerenter");
    x()!.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true }));
    // Where the hint was, above the button: the page, once the hint has gone.
    const root = host().shadowRoot! as ShadowRoot & { elementFromPoint: (x: number, y: number) => Element | null };
    root.elementFromPoint = () => document.body;
    await vi.advanceTimersByTimeAsync(OUT_MS);
    expect(hint()).toBeNull();
    // Straight onto the button (a quick move leaves no step on the page between): a new arrival.
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Orari?");
  });

  it("after its × the timed rounds end, and a hover brings the next line, not the greeting again, once through while it rests", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(6000);
    expect(hintText()).toBe("Orari?");
    x()!.dispatchEvent(new MouseEvent("click", { detail: 0, bubbles: true }));
    expect(hint()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBe("1");
    // No round comes back by itself.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
    // The hover goes on from Orari?: Tari?, then the greeting, then Orari?, while the pointer rests on the button; then
    // Orari? stays (one pass a hover).
    pointer(launcher(), "pointerenter");
    expect(await seen([0, LINE_MS, LINE_MS * 2, LINE_MS * 20])).toEqual(["Tari?", "Ciao!", "Orari?", "Orari?"]);
    // Left: it goes a second later; the next hover goes on again.
    pointer(launcher(), "pointerleave");
    expect(await seen([LEAVE_MS - 1, LEAVE_MS])).toEqual(["Orari?", null]);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Tari?");
  });

  it("after the tab's rounds have ended, on its next page too, a hover shows the lines in turn", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(hint()).toBeNull();
    api().destroy();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
    const shown: string[] = [];
    for (let i = 0; i < 4; i++) {
      pointer(launcher(), "pointerenter");
      shown.push(hintText()!);
      // A pointer passing by: the line gets its time, then goes.
      pointer(launcher(), "pointerleave");
      await vi.advanceTimersByTimeAsync(LINE_MS);
      expect(hint()).toBeNull();
    }
    expect(shown).toEqual(["Ciao!", "Orari?", "Tari?", "Ciao!"]);
  });

  it("teaserClosable false: no × in any mode, none on the text beside the picture; Esc still hides it; it stops after its rounds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    for (const theme of [rotating, { ...rotating, ...capsule }, { teaser: "Ciao!", teaserDelay: 2, teaserOnHover: true }]) {
      sessionStorage.clear();
      await load({ ...theme, teaserClosable: false });
      await vi.advanceTimersByTimeAsync(2000);
      expect(hintText(), JSON.stringify(theme)).toBe("Ciao!");
      expect(x(), JSON.stringify(theme)).toBeNull();
      expect(labelX(), JSON.stringify(theme)).toBeNull();
      expect(hint()!.classList.contains("ga-x")).toBe(false);
      // Esc in the widget: gone for the rest of the tab.
      escape(launcher());
      expect(hint()).toBeNull();
      expect(sessionStorage.getItem(KEY)).toBe("1");
      api().destroy();
    }
    // Left alone: three rounds, then nothing.
    sessionStorage.clear();
    await load({ ...rotating, teaserClosable: false });
    await vi.advanceTimersByTimeAsync(54_000);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(hint()).toBeNull();
    // With the setting on (absent), both close buttons are there.
    api().destroy();
    sessionStorage.clear();
    await load({ ...rotating, ...capsule });
    expect(labelX()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect(x()).not.toBeNull();
  });

  it("on a screen that can be touched the hint keeps a ×: nothing else pauses, stops or closes it there", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("any-pointer: coarse"), media: q, addEventListener() {}, removeEventListener() {} }));
    recordingApp();
    await load({ ...rotating, teaserClosable: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(x()).not.toBeNull();
    api().destroy();
    // A single line that stays until it is closed or followed keeps it too: nothing else takes it away there.
    sessionStorage.clear();
    await load({ teaser: "Ciao!", teaserDelay: 2, teaserOnHover: true, teaserClosable: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    expect(x()).not.toBeNull();
  });

  it("it leaves the way it came: still there for its exit, then removed; a hover meanwhile brings the same hint back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const any = () => host().shadowRoot!.querySelector<HTMLElement>(".ga-teaser");
    await load({ ...rotating, launcherStyle: "avatar", iconUrl: STILL, teaserDelay: 120 });
    pointer(launcher(), "pointerenter");
    const box = any()!;
    expect(box.classList.contains("ga-teaser-side")).toBe(false);
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LINE_MS);
    // Going: on screen, taking no pointer, for its exit.
    expect(any()).toBe(box);
    expect(box.classList.contains("ga-out")).toBe(true);
    await vi.advanceTimersByTimeAsync(OUT_MS - 1);
    expect(any()).toBe(box);
    // Back under the pointer before it has gone: the same hint, the next line.
    pointer(launcher(), "pointerenter");
    expect(hint()).toBe(box);
    expect(hintText()).toBe("Orari?");
    await vi.advanceTimersByTimeAsync(OUT_MS);
    expect(hint()).toBe(box);
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LINE_MS + OUT_MS);
    expect(any()).toBeNull();
    // The motion: transform and opacity only, about a quarter of a second in and a bit less out.
    const sheet = lookSheet();
    expect(sheet).toMatch(/@keyframes ga-side-in \{\s*(0%|from) \{[^}]*opacity: ?0;[^}]*transform: ?translateX\(12px\) scale\(0?\.96\)/);
    expect(sheet).toMatch(/@keyframes ga-side-out \{\s*(100%|to) \{[^}]*opacity: ?0;[^}]*transform:/);
    expect(sheet).toMatch(/\.ga-teaser\.ga-teaser-side \{[^}]*animation: ?(0?\.24s [^;]*ga-side-in|ga-side-in 0?\.24s)/);
    expect(sheet).toMatch(/\.ga-teaser\.ga-teaser-side\.ga-out \{[^}]*animation: ?(0?\.18s [^;]*ga-side-out|ga-side-out 0?\.18s)/);
    expect(OUT_MS).toBe(180);
  });

  it("under reduced motion nothing cycles: each hover shows the next line, at once, which stays under the pointer; gone at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} }));
    recordingApp();
    sessionStorage.setItem(KEY, "1");
    await load(rotating);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    // One line under the resting pointer, for good.
    expect(await seen([LINE_MS, LINE_MS * 2, 30_000])).toEqual(["Ciao!", "Ciao!", "Ciao!"]);
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    // No exit: removed in the same step.
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Orari?");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(hintText()).toBe("Orari?");
  });

  it("no timer runs while the tab is hidden: the line goes on where it was when the visitor comes back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    let state = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state as DocumentVisibilityState);
    await load(rotating);
    await vi.advanceTimersByTimeAsync(2000 + LINE_MS / 2);
    expect(hintText()).toBe("Ciao!");
    state = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(hintText()).toBe("Ciao!");
    state = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(LINE_MS / 2 - 1);
    expect(hintText()).toBe("Ciao!");
    await vi.advanceTimersByTimeAsync(1);
    expect(hintText()).toBe("Orari?");
  });
});

describe("the hint after the review of 1.0.52: what is on screen, hidden tabs, later pages, settings that change", () => {
  const rotating = { teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 2, teaserOnHover: true };
  const LAST = `m-ai-a:hint-line:${WIDGET}`;
  const x = () => host().shadowRoot!.querySelector(".ga-teaser:not(.ga-out) .ga-teaser-close");
  /** A list of media queries the test turns on and off, each telling its listeners. */
  function media(on: Record<string, boolean>) {
    const listeners = new Map<string, Set<() => void>>();
    vi.stubGlobal("matchMedia", (q: string) => {
      const key = Object.keys(on).find((k) => q.includes(k)) ?? q;
      const set = listeners.get(key) ?? new Set();
      listeners.set(key, set);
      return {
        media: q,
        get matches() {
          return !!on[key];
        },
        addEventListener: (_: string, f: () => void) => set.add(f),
        removeEventListener: (_: string, f: () => void) => set.delete(f),
      };
    });
    return (key: string, value: boolean) => {
      on[key] = value;
      for (const f of listeners.get(key) ?? []) f();
    };
  }

  it("with the pointer on the button while the chat is open, nothing shows, and nothing comes once it closed under the pointer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const app = recordingApp();
    sessionStorage.setItem(KEY, "1");
    await load(rotating);
    api().open();
    launcher().setAttribute("aria-expanded", "true");
    pointer(launcher(), "pointerenter");
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(9000);
    // Closed by a press on the button (its ×), the pointer resting there.
    launcher().setAttribute("aria-expanded", "false");
    app.emit("close");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
    // Left and back: a new arrival brings the first line.
    pointer(launcher(), "pointerleave");
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
  });

  it("the keyboard on the button's × while the chat is open: Enter closes the chat, no hint comes by itself", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const app = recordingApp();
    sessionStorage.setItem(KEY, "1");
    await load(rotating);
    api().open();
    launcher().setAttribute("aria-expanded", "true");
    launcher().focus();
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(9000);
    launcher().setAttribute("aria-expanded", "false");
    app.emit("close");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
  });

  it("a page opened in a background tab runs nothing unseen: the hint comes after its delay once the tab is seen", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      await load({ teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 2 });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(sessionStorage.getItem(KEY)).toBeNull();
      expect(hint()).toBeNull();
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(1999);
      expect(hint()).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(hintText()).toBe("Ciao!");
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });

  it("a later page goes on from the line after the last one shown (its number kept for the tab)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load(rotating);
    await vi.advanceTimersByTimeAsync(2000 + LINE_MS);
    expect(hintText()).toBe("Orari?");
    expect(sessionStorage.getItem(LAST)).toBe("1");
    api().destroy();
    // The next page: nothing by itself (the tab's mark), the hover goes on from Orari?.
    await load(rotating);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Tari?");
    api().destroy();
    // Something else stored there counts as none.
    sessionStorage.setItem(LAST, "x");
    await load(rotating);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
  });

  it("motion reduced while the page is open: the moving image stops at once; one line for its time, gone at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const set = media({ "reduced-motion": false, "any-pointer: coarse": false });
    recordingApp();
    await load({ teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 2, launcherStyle: "avatar", iconUrl: STILL, iconUrlAnimated: MOVING });
    images.find((i) => i.src == MOVING)!.onload!(new Event("load"));
    expect(buttonImage()).toBe(MOVING);
    set("reduced-motion", true);
    expect(buttonImage()).toBe(STILL);
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    // One line now, so a status message.
    expect(hint()!.getAttribute("role")).toBe("status");
    await vi.advanceTimersByTimeAsync(LINE_MS);
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
    await vi.advanceTimersByTimeAsync(PAUSE_MS * 3 + LINE_MS * 10);
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
  });

  it("motion reduced in the middle of a round: the line on screen finishes and goes at once, nothing more by itself", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const set = media({ "reduced-motion": false, "any-pointer: coarse": false });
    recordingApp();
    await load({ teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 2 });
    await vi.advanceTimersByTimeAsync(2000 + LINE_MS + 1000);
    expect(hintText()).toBe("Orari?");
    set("reduced-motion", true);
    await vi.advanceTimersByTimeAsync(LINE_MS - 1001);
    expect(hintText()).toBe("Orari?");
    await vi.advanceTimersByTimeAsync(1);
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
    await vi.advanceTimersByTimeAsync(PAUSE_MS * 3 + LINE_MS * 10);
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
  });

  it("the pointer resting on the picture in a round: once through, then 30 s without a change; leaving mid-pass, the line finishes and it goes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const pic = { teaserMode: "rotate", teaser: "Ciao!", teaserDelay: 2, launcherStyle: "avatar", iconUrl: STILL };
    await load(pic);
    await vi.advanceTimersByTimeAsync(3000);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    expect(await sample([3000, 7000])).toEqual(["Orari?", "Tari?"]);
    const steps = Array.from({ length: 60 }, (_, i) => 7000 + (i + 1) * 500);
    expect(new Set(await sample(steps))).toEqual(new Set(["Tari?"]));
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS + OUT_MS);
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
    expect(await sample([PAUSE_MS * 3, PAUSE_MS * 3 + LINE_MS * 10])).toEqual([null, null]);
    // Mid-pass: Orari? came at 6 s; left at 7 s, it keeps its time to 10 s, then one fade and gone, no new line.
    api().destroy();
    sessionStorage.clear();
    await load(pic);
    await vi.advanceTimersByTimeAsync(3000);
    pointer(launcher(), "pointerenter");
    await vi.advanceTimersByTimeAsync(4000);
    expect(hintText()).toBe("Orari?");
    pointer(launcher(), "pointerleave");
    expect(await sample([2999, 3000])).toEqual(["Orari?", null]);
    await vi.advanceTimersByTimeAsync(OUT_MS);
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host().shadowRoot!.querySelector(".ga-teaser")).toBeNull();
  });

  it("a screen that can be touched (a laptop with a touch screen too) keeps the ×, also once it becomes one, with a finger-sized target", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const set = media({ "reduced-motion": false, "any-pointer: coarse": false });
    recordingApp();
    await load({ ...rotating, teaserClosable: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(hintText()).toBe("Ciao!");
    expect(x()).toBeNull();
    set("any-pointer: coarse", true);
    expect(x()).not.toBeNull();
    set("any-pointer: coarse", false);
    expect(x()).toBeNull();
    // About 44 px to touch, the glyph where it was (its box unchanged, the target around it), clear of the question.
    expect(lookSheet()).toMatch(/@media \(any-pointer: ?coarse\)[^@]*\.ga-teaser \.ga-teaser-close::before \{[^}]*inset: -10px/);
    expect(lookSheet()).toMatch(/\.ga-teaser \.ga-teaser-close \{[^}]*margin-inline-start: 4px/);
  });

  it("a hint on its way out takes no focus; brought back, it does again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    sessionStorage.setItem(KEY, "1");
    await load(rotating);
    pointer(launcher(), "pointerenter");
    const h = hint()!;
    expect(h.inert).toBe(false);
    // Left: it finishes its line, then leaves.
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LINE_MS);
    expect(h.classList.contains("ga-out")).toBe(true);
    expect(h.inert).toBe(true);
    pointer(launcher(), "pointerenter");
    expect(hint()).toBe(h);
    expect(h.inert).toBe(false);
  });

  it("the single hint brought by a hover before its delay ends counts as shown at once: a later page does not start it again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    await load({ teaser: "Ciao!", teaserDelay: 2, teaserOnHover: true, teaserClosable: false });
    await vi.advanceTimersByTimeAsync(1000);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    expect(sessionStorage.getItem(KEY)).toBe("1");
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(hint()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hint()).toBeNull();
  });

  it("the keyboard focus passing the button during the first delay ends it: nothing comes by itself after the hint it brought", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    recordingApp();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    await load({ ...rotating, teaserDelay: 8 });
    await vi.advanceTimersByTimeAsync(3000);
    const l = launcher();
    const matches = l.matches.bind(l);
    l.matches = (s: string) => s == ":focus-visible" || matches(s);
    l.focus();
    expect(hintText()).toBe("Ciao!");
    outside.focus();
    // Its line finishes (from 3 s to 7 s), then nothing when the 8 s delay would have ended, nor later.
    await vi.advanceTimersByTimeAsync(LINE_MS);
    expect(hint()).toBeNull();
    expect(await sample([1000, 60_000])).toEqual([null, null]);
  });

  it("under reduced motion a hover during the first delay brings the first line once: the delay does not bring it again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    media({ "reduced-motion": true, "any-pointer: coarse": false });
    recordingApp();
    await load({ ...rotating, teaserDelay: 8 });
    await vi.advanceTimersByTimeAsync(3000);
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Ciao!");
    pointer(launcher(), "pointerleave");
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(hint()).toBeNull();
    expect(await sample([5000, 60_000])).toEqual([null, null]);
    // The next hover: the next line.
    pointer(launcher(), "pointerenter");
    expect(hintText()).toBe("Orari?");
  });
});

/**
 * Reading aids (1.0.55), in a file of their own (access.<hash>.js) that the chat UI fetches only for a widget that offers
 * one of them, so the others carry none of it:
 *   larger text   features.largerText: three text sizes in the header menu, before the languages. The choice is kept on
 *                 the visitor's device (in memory too, where the page may not store anything),
 *                 with the widget's other data, and sizes every text of the panel (not its title, nor the button on the
 *                 page).
 *   read aloud    features.readAloud: a speaker button beside each answer's copy button reads the answer with a voice
 *                 installed on the device (the browser's speech synthesis, voices with `localService` only, so the text
 *                 is not sent anywhere), in the answer's language; pressed again, once the chat closes, the page is left
 *                 or dictation starts (composer.ts), it stops. Where the device has no voice for that language, there is
 *                 no button.
 * A widget that has not saved them offers both with the institutional style in use (app.ts readingAids, which says
 * what is offered). It works on the panel as drawn (the menu, the row of buttons under each answer), so the chat UI only
 * starts it again with each change of its settings or language. Its styles: STYLES below, by its own classes.
 */
import type { Client } from "./client.js";
import { CHECK, h, svg } from "./element.js";
import type { Env } from "./state.js";
import { setStyle } from "./theme-base.js";

declare global {
  /** This file's name, for the chat UI that fetches it (build.mjs). */
  const __ACCESS_FILE__: string;
  interface Window {
    /** `start`: the aids on a chat's panel, again after a change of its settings or language; `stop`: the reading. */
    __mAiAAccess?: { start: typeof start; stop: typeof stopReading };
  }
}

/** The text sizes a visitor can choose, as kept on the device, with the factor on every text size of the panel. */
export const TEXT_SIZES = { large: 1.15, larger: 1.3 } as const;
export type TextSize = "normal" | keyof typeof TEXT_SIZES;
/** Where the choice is kept (client.ts, with the widget's other data; a widget kept in the tab keeps it there). */
const KEY = "textSize";

const SPEAKER = svg('<path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>', 16);
const STOP = svg('<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/>', 16);

/**
 * The text sizes: --ga-reader on the host, by the visitor's choice (data-ga-text), multiplies the panel's text sizes,
 * which tokens (styles/tokens.ts) compute on :host; the header's title (already large, and on one line in a narrow
 * panel), the button and its hint use --ga-text-scale alone. Each size's name in the menu is drawn in the size it gives,
 * whichever is chosen. While an answer is read, its row of buttons stays in view.
 */
const STYLES =
  Object.entries({ normal: 1, ...TEXT_SIZES })
    .map(([k, f]) => `${k === "normal" ? "" : `:host([data-ga-text=${k}]){--ga-reader:${f}}`}.ga-text-group [data-size=${k}]>span{font-size:calc(var(--ga-font-size) * var(--ga-text-scale) * ${f})}`)
    .join("") +
  /* css */ `
:host([data-ga-text]){--ga-fs:calc(var(--ga-font-size) * var(--ga-text-scale) * var(--ga-reader));--ga-fs-sm:calc(var(--ga-font-size-sm) * var(--ga-text-scale) * var(--ga-reader));
  --ga-fs-xs:calc(var(--ga-font-size-xs) * var(--ga-text-scale) * var(--ga-reader));--ga-fs-heading:calc(var(--ga-heading-size) * var(--ga-text-scale) * var(--ga-reader))}
.ga-text-group~.ga-menu-group{margin-top:4px;padding-top:4px;border-top:1px solid var(--ga-border)}
.ga-actions .ga-speak.ga-on{color:var(--ga-accent-link);background:var(--ga-surface)}
:host([data-ga-meta-show=hover]) .ga-msg.ga-reading>.ga-actions{opacity:1;pointer-events:auto}
`;

/** What the chat UI gives: its texts and settings, and where the widget keeps the visitor's data. */
type Store = Pick<Client, "get" | "set">;
/** What the widget offers: its saved settings, else the institutional style in use (app.ts readingAids). */
export interface Offered {
  largerText: boolean;
  readAloud: boolean;
}
interface Aids {
  root: ShadowRoot;
  env: Env;
  store: Store;
  /** The size chosen on this page: kept here too, where the page may not store anything. */
  size?: TextSize | undefined;
  /** The text sizes in the menu, while the widget offers them. */
  group?: HTMLElement | undefined;
  /** Adds the speaker buttons to answers as they are drawn, while the widget offers them. */
  watch?: MutationObserver | undefined;
}
/** Each chat on the page (one per widget), by its shadow root. */
const started = new Map<ShadowRoot, Aids>();

/** Starts the aids the settings offer on a chat's panel, or again after a change (settings, language): see the top. */
export function start(root: ShadowRoot, env: Env, store: Store, on: Offered): void {
  const a = started.get(root) ?? { root, env, store };
  started.set(root, Object.assign(a, { env, store }));
  setStyle(root, "access", STYLES);
  sizes(a, on.largerText);
  speech(a, on.readAloud);
}

// ---------------------------------------------------------------- larger text

/** The size the visitor chose on this page, else on this device; "normal" when none (or one this version does not know). */
const chosenSize = (a: Aids): TextSize => {
  const v = a.size ?? a.store.get(KEY);
  return v && v in TEXT_SIZES ? (v as TextSize) : "normal";
};

function sizes(a: Aids, on: boolean) {
  const host = a.root.host;
  if (!on) {
    a.group?.remove();
    a.group = undefined;
    host.removeAttribute("data-ga-text");
    return;
  }
  const t = a.env.t;
  const menu = a.root.querySelector<HTMLElement>("#ga-menu");
  if (menu && !a.group?.isConnected) {
    // As the languages' group in the menu (app.ts syncLanguages): a heading read as the group's name, then the choices.
    a.group = h(
      "div",
      { class: "ga-menu-group ga-text-group", role: "group" },
      h("div", { class: "ga-menu-label", "aria-hidden": "true" }),
      ...(["normal", ...Object.keys(TEXT_SIZES)] as TextSize[]).map((size) => {
        const b = h("button", { class: "ga-menu-item", type: "button", role: "menuitemradio", tabindex: "-1", "data-size": size, html: svg(CHECK) }, h("span"));
        // The menu stays open: the change shows at once, and another size is one more press.
        b.addEventListener("click", () => {
          a.size = size;
          a.store.set(KEY, size === "normal" ? null : size);
          showSize(a);
        });
        return b;
      }),
    );
    // Before the languages, a list that can be long: one look finds it at the top.
    menu.insertBefore(a.group, menu.querySelector(":scope>.ga-menu-group"));
    // The menu has something to offer on every screen now (app.ts hides its button while it has nothing).
    const button = a.root.querySelector<HTMLElement>("[aria-controls=ga-menu]");
    if (button) button.hidden = false;
  }
  const group = a.group;
  if (group) {
    group.setAttribute("aria-label", t.textSize);
    group.firstElementChild!.textContent = t.textSize;
    const names: Record<TextSize, string> = { normal: t.textNormal, large: t.textLarge, larger: t.textLarger };
    for (const b of group.querySelectorAll<HTMLElement>("[data-size]")) b.lastElementChild!.textContent = names[b.dataset.size as TextSize];
  }
  showSize(a);
}

/** The chosen size on the panel and in the menu. */
function showSize(a: Aids) {
  const size = chosenSize(a);
  if (size === "normal") a.root.host.removeAttribute("data-ga-text");
  else a.root.host.setAttribute("data-ga-text", size);
  for (const b of a.group?.querySelectorAll<HTMLElement>("[data-size]") ?? []) b.setAttribute("aria-checked", String(b.dataset.size === size));
}

// ---------------------------------------------------------------- answers read aloud

/** The answer being read (one at a time on the page: the device has one voice), by its message element. */
let reading: { msg: Element } | null = null;
/** The speech synthesis whose list of voices is followed (voiceschanged). */
let heard: SpeechSynthesis | null = null;

const synth = (): SpeechSynthesis | null => (typeof speechSynthesis == "object" && typeof SpeechSynthesisUtterance == "function" ? speechSynthesis : null);

/**
 * A voice installed on the device for the language (`localService`: the text stays there): the language's own region
 * first ("it-IT" for "it"), then the device's default for it, then any. Null: none, or no speech synthesis.
 */
export function deviceVoice(lang: string): SpeechSynthesisVoice | null {
  const voices = synth()?.getVoices().filter((v) => v.localService) ?? [];
  const tag = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace("_", "-");
  const want = lang.toLowerCase().replace("_", "-");
  const base = want.split("-")[0]!;
  const ofBase = voices.filter((v) => tag(v).split("-")[0] === base);
  return ofBase.find((v) => tag(v) === want) ?? ofBase.find((v) => tag(v) === `${base}-${base}`) ?? ofBase.find((v) => v.default) ?? ofBase[0] ?? null;
}

/** What is read of an answer: its words as shown, without the source numbers; a line per paragraph, item or row. */
export function spokenText(content: Element | null): string {
  if (!content) return "";
  const c = content.cloneNode(true) as Element;
  for (const e of c.querySelectorAll(".ga-cite,.ga-sr,.ga-status,button,svg")) e.remove();
  for (const e of c.querySelectorAll("td,th")) e.append(", ");
  for (const e of c.querySelectorAll("p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,tr,div,br")) e.after("\n");
  return c.textContent ?? "";
}

/**
 * The text in parts the voice reads one after the other: a line each, a long one cut after a sentence (else a word)
 * within `max` letters, since some browsers stop a long one halfway.
 */
export function parts(text: string, max = 220): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    let s = line.replace(/\s+/g, " ").replace(/[\s,]+$/, "").trim();
    while (s.length > max) {
      let at = Math.max(...[". ", "! ", "? ", "; ", ": "].map((p) => s.lastIndexOf(p, max)));
      if (at < max / 3) at = s.lastIndexOf(" ", max);
      if (at <= 0) at = max;
      out.push(s.slice(0, at + 1).trim());
      s = s.slice(at + 1).trim();
    }
    if (s) out.push(s);
  }
  return out;
}

/** The language an answer is in: its own, as the server said it (message-view.ts), else the panel's. */
const langOf = (a: Aids, msg: Element | null) =>
  msg?.querySelector(".ga-content")?.closest<HTMLElement>("[lang]")?.lang || a.root.querySelector<HTMLElement>(".ga-panel")?.lang || a.env.lang;

function speech(a: Aids, on: boolean) {
  if (!on) {
    a.watch?.disconnect();
    a.watch = undefined;
    if (reading && a.root.contains(reading.msg)) stopReading();
    for (const b of a.root.querySelectorAll(".ga-speak")) b.remove();
    return;
  }
  const panel = a.root.querySelector<HTMLElement>(".ga-panel");
  if (panel && !a.watch) {
    a.watch = new MutationObserver((changes) => {
      // The chat closed: the reading stops with it.
      if (changes.some((m) => m.target === panel && m.type === "attributes") && panel.getAttribute("aria-hidden") === "true" && reading && panel.contains(reading.msg)) stopReading();
      decorate(a);
    });
    a.watch.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-hidden"] });
  }
  // Chrome lists the voices only after the page has loaded: the buttons show once there is one.
  const s = synth();
  if (s && heard !== s) s.addEventListener?.("voiceschanged", paintAll);
  heard = s;
  decorate(a);
}

/** A speaker button in each answer's row of buttons that has none, beside the copy button. */
function decorate(a: Aids) {
  for (const row of a.root.querySelectorAll<HTMLElement>(".ga-msg>.ga-actions")) {
    if (row.querySelector(".ga-speak") || !row.parentElement!.querySelector(":scope>.ga-content")) continue;
    const b = h("button", { class: "ga-icon-btn ga-speak", type: "button" });
    b.addEventListener("click", () => {
      const msg = b.closest(".ga-msg")!;
      if (reading?.msg === msg) stopReading();
      else read(msg, langOf(a, msg));
    });
    const copy = row.querySelector(".ga-copy");
    if (!copy) row.prepend(b);
    else if (copy.parentElement === row) copy.after(b);
    else copy.before(b); // the copy button at the end of the line (feedback as text)
  }
  paintAll();
}

/** Each speaker button as things are: reading or not, its name in the language in use, hidden without a voice. */
function paintAll() {
  // An answer gone from the screen (a new conversation, the chat taken off the page) is not read on.
  if (reading && !reading.msg.isConnected) return stopReading();
  for (const [root, a] of started) {
    if (!root.host.isConnected) {
      a.watch?.disconnect();
      started.delete(root);
      continue;
    }
    const t = a.env.t;
    for (const b of a.root.querySelectorAll<HTMLButtonElement>(".ga-speak")) {
      const msg = b.closest(".ga-msg");
      const voice = !!deviceVoice(langOf(a, msg));
      const on = !!msg && reading?.msg === msg;
      const name = on ? t.stopReading : t.readAloud;
      if (b.title !== name) {
        b.title = name;
        b.setAttribute("aria-label", name);
      }
      // Drawn again only when it changes: the panel's observer sees the drawing.
      if (b.dataset.on !== String(on)) {
        b.dataset.on = String(on);
        b.innerHTML = on ? STOP : SPEAKER;
        b.classList.toggle("ga-on", on);
        msg?.classList.toggle("ga-reading", on);
      }
      if (b.hidden !== (!on && !voice)) b.hidden = !on && !voice;
    }
  }
}

/** Reads an answer aloud, the one before stopped; nothing without a voice for the language or words to read. */
function read(msg: Element, lang: string) {
  stopReading();
  const s = synth();
  const voice = deviceVoice(lang);
  const text = s && voice ? parts(spokenText(msg.querySelector(".ga-content"))) : [];
  if (!s || !voice || !text.length) return paintAll();
  const now = { msg };
  reading = now;
  const end = () => {
    if (reading !== now) return;
    reading = null;
    paintAll();
  };
  text.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p);
    u.voice = voice;
    u.lang = voice.lang;
    u.onerror = end;
    if (i === text.length - 1) u.onend = end;
    s.speak(u);
  });
  paintAll();
}

export function stopReading() {
  if (!reading) return;
  reading = null;
  synth()?.cancel();
  paintAll();
}

// Leaving the page (or into the back-forward cache) stops the reading.
addEventListener("pagehide", () => stopReading());
window.__mAiAAccess = { start, stop: stopReading };

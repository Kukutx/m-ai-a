/** The composer: the input box and its buttons, dictation, images and files, and the footer notice. */
import { noticeText } from "./ai-notice.js";
import type { ChatController } from "./chat/controller.js";
import type { PendingFile, ViewMessage } from "./chat/model.js";
import { DOTS, I, fileLabel, h, label, link, zoomOf } from "./dom.js";
import { webUrl } from "./links.js";
import type { PrivacyAck } from "./privacy-ack.js";
import {
  ATTACHMENT_FILE_EXTENSIONS,
  ATTACHMENT_FILE_MAX_BYTES,
  ATTACHMENT_FILE_TYPES,
  ATTACHMENT_IMAGE_TYPES,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_PER_MESSAGE,
  QUESTION_MAX_CHARS,
} from "./shared.js";
import { RTL } from "./rtl.js";
import type { Env, Nav } from "./state.js";

// ------------------------------------------------------------------ speech
/** The parts of the Web Speech API's SpeechRecognition used here (not in TypeScript's DOM types everywhere). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
/** Dictation ends by itself after this long without a new word, and after this long in all (ms). */
export const SILENCE_MS = 8000;
export const MAX_MS = 120_000;

/** One dictation: where its words are in the box (`start`, `text`), and the results they are made of (from `from`). */
interface Dictation {
  rec: Recognition;
  start: number;
  text: string;
  from: number;
  /** Results the browser gave so far. */
  results: number;
  /** The box as dictation left it last, to tell what the visitor typed since. */
  value: string;
  began: number;
  heard: number;
  /** Stopped with its words kept: the last ones may still come. */
  ending: boolean;
  timer: number;
}

const speechRecognition = (): (new () => Recognition) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

// ------------------------------------------------------------------ images
/** Longest edge sent to the model: larger screenshots cost more tokens without reading better. */
const MAX_IMAGE_EDGE = 2048;

/**
 * Downscale big images in the browser (fewer bytes, fewer tokens). Small
 * images of an accepted type are sent untouched. Returns null if the file is
 * not an image the browser can read.
 */
async function prepareImage(file: Blob): Promise<Blob | null> {
  const accepted = ATTACHMENT_IMAGE_TYPES.includes(file.type);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return accepted && file.size <= ATTACHMENT_MAX_BYTES ? file : null;
  }
  const edge = Math.max(bmp.width, bmp.height);
  if (accepted && file.size <= ATTACHMENT_MAX_BYTES && edge <= MAX_IMAGE_EDGE) {
    bmp.close();
    return file;
  }
  const scale = Math.min(1, MAX_IMAGE_EDGE / edge);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#fff"; // transparent areas become white rather than black in JPEG
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const encode = (type: string, q: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, q));
  let out = await encode("image/webp", 0.9);
  if (!out || out.type !== "image/webp") out = await encode("image/jpeg", 0.88); // Safari cannot encode WebP
  if (out && out.size > ATTACHMENT_MAX_BYTES) out = await encode("image/jpeg", 0.7);
  return out && out.size <= ATTACHMENT_MAX_BYTES ? out : null;
}

/** A file the server can read as text (by type, or by extension: browsers often send no type for .md or .csv). */
const isReadableFile = (f: Blob) =>
  ATTACHMENT_FILE_TYPES.includes(f.type) || ATTACHMENT_FILE_EXTENSIONS.some((x) => ((f as File).name ?? "").toLowerCase().endsWith(x));

// ------------------------------------------------------------------ composer

export interface ComposerDeps {
  env: Env;
  nav: Nav;
  chat: ChatController;
  /** The acknowledgement of the privacy notice, shown above the input box until given. */
  ack: PrivacyAck;
  /** Language for dictation (the language asked for, see `languages`). */
  locale(): string | undefined;
  banner(text: string): void;
  clearBanner(): void;
  /** The panel's labels (dictation changes some of them). */
  labels(): void;
  /** The panel is open (or inline): dictation hands focus back to the input. */
  isOpen(): boolean;
  /** While the question whether to continue is on screen (1.0.50): the visitor is told to choose first, and true; else false. */
  chooseFirst(): boolean;
}

/** Two presses closer than this are one double click or tap (the time computers use for it). */
export const DOUBLE_PRESS_MS = 500;

export class Composer {
  readonly footer: HTMLDivElement;
  readonly input: HTMLTextAreaElement;
  /** Dictation under way. */
  recognition: Recognition | null = null;
  /** The placeholder is an invitation in a right-to-left language (1.0.54): the empty input reads right to left. */
  private rtl = false;
  /** The footer notice as last drawn (syncNotice). */
  private noticeDrawn?: string;
  private dictation: Dictation | null = null;
  /** While listening: the state, the time, discard and keep. */
  private readonly dictBar: HTMLDivElement;
  private readonly dictStatus: HTMLSpanElement;
  private readonly dictTime: HTMLSpanElement;
  private readonly dictDiscard: HTMLButtonElement;
  private readonly dictKeep: HTMLButtonElement;
  private pending: PendingFile[] = [];
  private readonly sendBtn: HTMLButtonElement;
  private readonly micBtn: HTMLButtonElement;
  private readonly notesBtn: HTMLButtonElement;
  private readonly attachBtn: HTMLButtonElement;
  private readonly attachHint: HTMLParagraphElement;
  private readonly fileInput: HTMLInputElement;
  private readonly tray: HTMLDivElement;
  private readonly disclaimer: HTMLParagraphElement;
  /** "3,650 / 4,000" near the longest question. */
  private readonly count: HTMLParagraphElement;
  /** The server takes no files in this chat (it said so): the attach button stays hidden. */
  filesOff = false;
  /** The send button has the focus. */
  private sendFocused = false;
  /** The last submit() sent something (see the Enter key). */
  private sentNow = false;

  constructor(private readonly d: ComposerDeps) {
    const { chat } = d;
    const input = (this.input = h("textarea", { class: "ga-input", rows: "1", maxlength: String(QUESTION_MAX_CHARS), dir: "auto", enterkeyhint: "send" }));
    this.count = h("p", { class: "ga-count", hidden: true });
    this.sendBtn = h("button", { class: "ga-send", type: "button", html: I.send, disabled: true });
    this.disclaimer = h("p", { class: "ga-disclaimer", id: "ga-notes", hidden: true });
    this.notesBtn = h("button", { class: "ga-icon-btn ga-notes-btn", type: "button", html: I.info, hidden: true, "aria-expanded": "false", "aria-controls": "ga-notes" });
    this.micBtn = h("button", { class: "ga-icon-btn ga-mic", type: "button", html: I.mic, hidden: true, "aria-pressed": "false" });
    this.attachBtn = h("button", { class: "ga-icon-btn ga-attach", type: "button", html: I.plus, hidden: true, "aria-describedby": "ga-attach-hint" });
    this.attachHint = h("p", { class: "ga-attach-hint", id: "ga-attach-hint", hidden: true });
    this.fileInput = h("input", { type: "file", accept: ATTACHMENT_IMAGE_TYPES.join(","), multiple: true, hidden: true, tabindex: "-1" });
    this.tray = h("div", { class: "ga-tray", hidden: true });
    this.dictStatus = h("span", { class: "ga-dict-status", role: "status" });
    this.dictTime = h("span", { class: "ga-dict-time", "aria-hidden": "true" });
    this.dictDiscard = h("button", { class: "ga-icon-btn ga-dict-x", type: "button", html: I.x });
    this.dictKeep = h("button", { class: "ga-icon-btn ga-dict-ok", type: "button", html: I.check });
    this.dictBar = h("div", { class: "ga-dictation", hidden: true }, h("span", { class: "ga-dict-dot", "aria-hidden": "true" }), this.dictStatus, this.dictTime, this.dictDiscard, this.dictKeep);
    const row = h("div", { class: "ga-composer" }, this.attachBtn, this.fileInput, input, this.micBtn, this.notesBtn, this.sendBtn);
    this.footer = h("div", { class: "ga-footer" }, this.tray, this.attachHint, d.ack.el, this.dictBar, row, this.count, this.disclaimer);
    // Full screen and short of room, the footer scrolls when it holds more than fits and the message box stays at its
    // bottom (styles/across.ts): it never gets shorter than that row, and what gets the focus scrolls above it. Sizes
    // that change are measured in the next frame, not in the observer: the footer's minimum changed there would resize
    // an observed box again, a loop the host page's error log would show. A new height of the panel is measured at once
    // (measureRow, from app.ts).
    if (typeof ResizeObserver === "function") {
      let frame = 0;
      const watch = new ResizeObserver(() => {
        if (!frame)
          frame = requestAnimationFrame(() => {
            frame = 0;
            this.measureRow();
          });
      });
      watch.observe(row);
      watch.observe(this.footer);
    }

    this.notesBtn.addEventListener("click", () => {
      const open = this.disclaimer.classList.toggle("ga-notes-open");
      this.notesBtn.setAttribute("aria-expanded", String(open));
      // The whole notice, not its short line. In a footer that scrolls: the notes come into view under the message box (the footer alone moves).
      if (open) {
        this.disclaimer.querySelector(".ga-brief")?.remove();
        const below = (this.disclaimer.getBoundingClientRect().bottom - this.footer.getBoundingClientRect().bottom) / zoomOf(this.footer);
        if (below > 0) this.footer.scrollTop += below;
      }
    });
    // The button is Send, then Stop: a second press of a double click or tap would do the other thing (cancel the question
    // just asked, or send what was typed meanwhile). Such a press does nothing, and the time counts from the one before it:
    // pressed again and again, it stops. Nor do the presses of an Enter key held down (keydown).
    let pressed = { at: -DOUBLE_PRESS_MS, stop: false };
    this.sendBtn.addEventListener("click", (ev) => {
      if (ev.timeStamp - pressed.at < DOUBLE_PRESS_MS && pressed.stop !== chat.stoppable) return;
      pressed = { at: ev.timeStamp, stop: chat.stoppable };
      // Turned off while it had the focus (syncSendButton): a press does nothing, not even stop a dictation (submit would).
      if (this.sendBtn.getAttribute("aria-disabled") === "true") return;
      if (chat.stoppable) void chat.stop();
      else this.submit();
    });
    this.sendBtn.addEventListener("focus", () => (this.sendFocused = true));
    this.sendBtn.addEventListener("blur", () => {
      // The window lost the focus (another window, another tab): the button keeps it within the page.
      if (!document.hasFocus() && (this.sendBtn.getRootNode() as ShadowRoot).activeElement === this.sendBtn) return;
      this.sendFocused = false;
      this.sendBtn.classList.remove("ga-quiet");
      this.syncSendButton();
    });
    this.sendBtn.addEventListener("keydown", (e) => {
      if (e.repeat && e.key === "Enter") e.preventDefault();
      this.sendBtn.classList.remove("ga-quiet");
    });
    this.micBtn.addEventListener("click", () => this.toggleVoice());
    this.dictDiscard.addEventListener("click", () => this.endVoice(false));
    this.dictKeep.addEventListener("click", () => this.endVoice(true));
    this.attachBtn.addEventListener("click", () => this.fileInput.click());
    this.fileInput.addEventListener("change", () => {
      void this.addFiles([...(this.fileInput.files ?? [])]);
      this.fileInput.value = "";
    });
    input.addEventListener("paste", (e) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length && this.canAttach()) {
        e.preventDefault();
        void this.addFiles(files);
        return;
      }
      // A picture pasted while the question whether to continue shows: said so, not dropped without a word.
      if (files.length && this.d.chooseFirst() && !e.clipboardData?.getData("text")) return e.preventDefault();
      // Longer than the box takes (the browser cuts it without a word): the visitor is told.
      const room = QUESTION_MAX_CHARS - input.value.length + (input.selectionEnd - input.selectionStart);
      if ((e.clipboardData?.getData("text") ?? "").length > room) this.cutNotice();
    });
    input.addEventListener("input", () => {
      this.typedWhileDictating();
      this.onInput();
    });
    // Esc while listening (in the box, on the microphone or the bar's buttons) discards the dictated words; the panel stays open.
    this.footer.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !this.dictation) return;
      e.preventDefault();
      e.stopPropagation();
      this.endVoice(false);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (chat.answering) return;
        this.sentNow = false;
        this.submit();
        if (this.sentNow) this.sent();
      }
    });
  }

  /** The message box's row and the footer's smallest height, for the footer that scrolls (styles/across.ts). */
  measureRow() {
    const row = this.input.parentElement!;
    const f = getComputedStyle(this.footer);
    const pad = parseFloat(f.paddingTop) + parseFloat(f.paddingBottom);
    const high = row.offsetHeight;
    this.footer.style.setProperty("--ga-row", `${high}px`);
    this.footer.style.setProperty("--ga-footer-min", `${high + pad}px`);
    // No room for a control above the row (about 44px).
    this.footer.classList.toggle("ga-footer-tight", this.footer.clientHeight - high < 44 + pad);
  }

  /**
   * After sending with the keyboard's Enter on a touch screen the on-screen keyboard goes down, as when Send is tapped
   * (1.0.55): the focus moves to Send (Stop while the answer comes), so the answer is not half hidden. With a mouse and
   * keyboard the box keeps the focus.
   */
  private sent() {
    if (!window.matchMedia?.("(pointer: coarse)")?.matches) return;
    // Focusable while it is still off, until the answer starts (see syncSendButton).
    this.sendFocused = true;
    this.syncSendButton();
    // Moved here by the page, not by the person: no ring of its own beside the box's, until a key is pressed on it.
    this.sendBtn.classList.add("ga-quiet");
    this.sendBtn.focus({ preventScroll: true });
  }

  /** Files dropped anywhere on the panel. */
  dropZone(panel: HTMLElement) {
    // Files dropped where none can be taken are not opened by the browser either (it would leave the page).
    panel.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      if (this.canAttach()) panel.classList.add("ga-drop");
      // The pointer does not promise a copy.
      else e.dataTransfer.dropEffect = "none";
    });
    panel.addEventListener("dragleave", (e) => {
      if (e.target === panel || !panel.contains(e.relatedTarget as Node | null)) panel.classList.remove("ga-drop");
    });
    panel.addEventListener("drop", (e) => {
      panel.classList.remove("ga-drop");
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      if (this.canAttach()) void this.addFiles([...e.dataTransfer.files]);
      // Why not: choose first while the question whether to continue shows, else this chat takes no files.
      else if (!this.d.chooseFirst() && this.d.nav.view === "chat") this.d.banner(this.d.env.t.filesUnavailable);
    });
  }

  /** The widget's settings: footer notice, dictation, attachments. */
  configure() {
    this.syncNotice();
    this.d.ack.render();
    this.micBtn.hidden = !(this.d.env.cfg?.features.voice && speechRecognition());
    this.syncAttach();
  }

  /** Names of the buttons and the input. */
  labels() {
    const t = this.d.env.t;
    label(this.micBtn, this.recognition ? t.voiceStop : t.voiceStart);
    label(this.dictDiscard, t.voiceDiscard);
    label(this.dictKeep, t.voiceKeep);
    label(this.notesBtn, t.notes);
    this.syncPlaceholder();
    this.syncSendButton();
  }

  /**
   * The footer line. While a person of the team has the conversation it says so, in the widget's own words when it has
   * them (`theme.humanNotice`, 1.0.55), never the AI notice (it speaks of AI answers, false while a person writes; the
   * assistant's own included): it comes back when the assistant does (1.0.54). Else the AI notice and the privacy link,
   * only with `theme.aiNotice` `always` (1.0.56; ai-notice.ts): otherwise nothing stands under the input box.
   */
  syncNotice() {
    const { env } = this.d;
    const { cfg, t } = env;
    if (!cfg) return;
    const { aiNotice = "always", humanNotice, privacyUrl } = cfg.theme;
    const person = this.d.chat.human.mode === "human" && (humanNotice?.trim() || t.personFooter);
    const d = this.disclaimer;
    const url = webUrl(privacyUrl);
    const line = h("p", {}, ...(person ? [person] : aiNotice === "always" ? noticeText(env) : []));
    if (line.firstChild && url) line.append(" ", link(t, url, "inline", {}, t.privacy));
    // Unchanged, nothing is drawn again: the privacy link may have the focus (the settings are read again each minute, 1.0.55),
    // and a notice the visitor opened stays open, the focus on it (each event of the conversation looks again).
    if (this.noticeDrawn === (this.noticeDrawn = line.innerHTML)) return;
    d.replaceChildren(...line.childNodes);
    d.hidden = this.notesBtn.hidden = !d.firstChild;
  }

  /**
   * The input's placeholder (and name): dictation, the person handling the chat, an invitation to say what the visitor
   * needs while their request is left for the team and they have not written since (1.0.54, in its language), or the
   * assistant.
   */
  syncPlaceholder() {
    const { cfg, t } = this.d.env;
    const { human, messages } = this.d.chat;
    const person = human.mode === "human" && human.agentName?.trim() ? t.messagePerson : null;
    let invite = human.left;
    for (let i = messages.length; invite && i-- && !messages[i]!.handoff; ) if (messages[i]!.role === "user") invite = false;
    const [need, l] = invite ? this.d.env.in(human.lang) : [];
    this.rtl = !this.recognition && !person && !!l && RTL.has(l);
    this.input.placeholder = this.recognition ? t.listening : person || need?.writeNeed || cfg?.assistant.placeholder || t.placeholder;
    this.input.setAttribute("aria-label", this.input.placeholder);
    this.onInput();
  }

  /** Grows the input with its text; an empty input stays one line whatever the placeholder. */
  private onInput() {
    const { input } = this;
    // Text set by dictation is not held to the box's limit.
    if (input.value.length > QUESTION_MAX_CHARS) {
      input.value = input.value.slice(0, QUESTION_MAX_CHARS);
      this.cutNotice();
    }
    input.dir = this.rtl && !input.value ? "rtl" : "auto";
    this.fit();
    // Near the limit: how much is left.
    const n = input.value.length;
    this.count.hidden = n < QUESTION_MAX_CHARS * 0.9;
    if (!this.count.hidden) this.count.textContent = `${this.number(n)} / ${this.number(QUESTION_MAX_CHARS)}`;
    this.syncSendButton();
  }

  /** The input's height for its text; again once shown, as a hidden input (behind the paused view) has none to read. */
  fit() {
    const { input } = this;
    input.style.height = "auto";
    input.style.height = input.value ? `${Math.min(input.scrollHeight, 150)}px` : "";
  }

  private number(n: number): string {
    try {
      return new Intl.NumberFormat(this.d.env.lang).format(n);
    } catch {
      return String(n);
    }
  }

  /** The text was longer than a question can be: only the start of it was kept. */
  private cutNotice() {
    this.d.banner(this.d.env.t.textCut.replace("{n}", this.number(QUESTION_MAX_CHARS)));
  }

  syncSendButton() {
    const t = this.d.env.t;
    const btn = this.sendBtn;
    const busy = this.d.chat.stoppable;
    btn.innerHTML = busy ? I.stop : I.send;
    // Nothing to send, a file still being read or on its way (sent once it is on the server), or Continue loading its conversation.
    const off =
      !busy && ((!this.input.value.trim() && !this.pending.length) || this.preparing > 0 || this.pending.some((p) => p.state === "uploading") || this.d.chat.continuing);
    // Turned off while it has the focus (Stop pressed, the answer ended, a question sent from it): a disabled button
    // would drop the focus to the page, so it stays focusable, marked unavailable, until the focus moves on.
    const keep = off && this.sendFocused;
    btn.disabled = off && !keep;
    if (keep) btn.setAttribute("aria-disabled", "true");
    else btn.removeAttribute("aria-disabled");
    label(btn, busy ? t.stop : t.send);
  }

  /**
   * The focus to the input box after an action elsewhere in the panel, without scrolling: in an inline chat taller than
   * the window, scrolling would move the page away from what the visitor is reading (typing brings the box into view).
   */
  focus() {
    this.input.focus({ preventScroll: true });
  }

  /** What went out from the box, in order; and the texts of it that came back and still open the box. */
  private outbox: string[] = [];
  private back: string[] = [];

  /**
   * A question or message that went nowhere: back in the box, on a line of its own before what the visitor typed since
   * (never in its place), and after those sent before it that came back too. The caret stays in the words it was in.
   */
  putBack(text: string) {
    const { input } = this;
    const v = input.value;
    const was = this.back.join("\n");
    // Sent again or changed since: then all of it is the visitor's new text.
    if (!was || (v !== was && !v.startsWith(`${was}\n`))) this.back = [];
    const head = this.back.length ? was.length : 0;
    const rest = head ? v.slice(head) : v && `\n${v}`;
    const at = (t: string) => this.outbox.lastIndexOf(t);
    this.back = [...this.back, text].sort((a, b) => at(a) - at(b));
    const first = this.back.join("\n");
    const moved = first.length + rest.length - v.length;
    const [from, to] = [input.selectionStart, input.selectionEnd].map((n) => (n >= head ? n + moved : n));
    input.value = first + rest;
    if ((input.getRootNode() as ShadowRoot).activeElement === input) input.setSelectionRange(from!, to!);
    this.typedWhileDictating();
    this.onInput();
  }

  /** A question that went nowhere: put back, but one not written in the box (a suggestion tapped) never joins what is written there. */
  restore(text: string) {
    if (!this.input.value || this.outbox.includes(text)) this.putBack(text);
  }

  /** Files back in the tray, before those picked since; more than a message takes, the last ones go and the visitor is told. */
  private filesFirst(files: PendingFile[]) {
    const all = [...files, ...this.pending];
    this.pending = all.slice(0, ATTACHMENTS_PER_MESSAGE);
    for (const p of all.slice(ATTACHMENTS_PER_MESSAGE)) this.revoke(p);
    if (all.length > ATTACHMENTS_PER_MESSAGE) this.tooMany();
  }

  private tooMany() {
    const t = this.d.env.t;
    this.d.banner((this.kinds().files ? t.tooManyFiles : t.tooManyImages).replace("{n}", String(ATTACHMENTS_PER_MESSAGE)));
  }

  /**
   * Dictation with the browser's speech recognition: the words appear in the input where the caret was as they are
   * recognized, and are sent only when the visitor sends them. It listens across pauses until the visitor stops it
   * (the mic again, or Done), sends the question, discards it, stays silent for SILENCE_MS, or reaches MAX_MS. What the
   * visitor types meanwhile stays: an edit inside the dictated words takes them as they are, and dictation goes on after.
   */
  private toggleVoice() {
    if (this.dictation) return this.endVoice(true);
    const Ctor = speechRecognition();
    if (!Ctor) return;
    this.d.clearBanner();
    const rec = new Ctor();
    rec.lang = this.d.locale() ?? navigator.language;
    rec.interimResults = true;
    rec.continuous = true;
    const { input } = this;
    // Where the caret was (kept when the box lost the focus to the mic), else at the end.
    const at = Math.min(input.selectionEnd ?? input.value.length, input.value.length);
    const dict: Dictation = { rec, start: at, text: "", from: 0, results: 0, value: input.value, began: Date.now(), heard: Date.now(), ending: false, timer: 0 };
    rec.onresult = (e) => {
      if (this.dictation !== dict) return; // sent, discarded or ended: late words go nowhere
      dict.heard = Date.now();
      dict.results = e.results.length;
      let heard = "";
      for (let i = dict.from; i < e.results.length; i++) {
        // Chrome on Android may repeat the phrases before in each new result: then the newest has them all.
        const said = e.results[i]![0]!.transcript;
        const so = heard.trim().toLowerCase();
        heard = so && said.trim().toLowerCase().startsWith(so) ? said : heard + said;
      }
      heard = heard.replace(/\s+/g, " ").trim();
      const v = input.value;
      const before = v.slice(0, dict.start);
      const after = v.slice(dict.start + dict.text.length);
      const text = heard ? (before && !/\s$/.test(before) ? " " : "") + heard + (after && !/^\s/.test(after) ? " " : "") : "";
      input.value = before + text + after;
      dict.text = text;
      dict.value = input.value;
      const caret = dict.start + text.length;
      if (this.d.isOpen() && (input.getRootNode() as ShadowRoot).activeElement === input) input.setSelectionRange(caret, caret);
      this.onInput();
    };
    rec.onend = () => this.voiceEnded(dict);
    rec.onerror = (e) => {
      if (this.dictation !== dict) return;
      const t = this.d.env.t;
      const why: Record<string, string> = {
        "no-speech": t.voiceNoSpeech,
        "audio-capture": t.voiceNoMic,
        "not-allowed": t.voiceDenied,
        "service-not-allowed": t.voiceUnavailable,
        network: t.voiceNetwork,
        "language-not-supported": t.voiceUnavailable,
        "bad-grammar": t.voiceUnavailable,
      };
      // No service in this browser for this page (or this language): the button goes, the visitor is told why.
      if (e.error === "service-not-allowed" || e.error === "language-not-supported") this.micBtn.hidden = true;
      // Words heard before the error stay; a pause with nothing heard is no failure worth more than a line.
      if (why[e.error] && !(e.error === "no-speech" && dict.text)) this.d.banner(why[e.error]!);
      this.voiceEnded(dict);
    };
    this.dictation = dict;
    this.recognition = rec;
    this.micBtn.classList.add("ga-mic-on");
    this.micBtn.setAttribute("aria-pressed", "true");
    this.dictBar.hidden = false;
    this.dictStatus.textContent = this.d.env.t.listening;
    this.tick();
    dict.timer = window.setInterval(() => this.tick(), 500);
    this.d.labels();
    // An answer read aloud stops: the microphone would hear the device's voice (access.ts).
    window.__mAiAAccess?.stop();
    try {
      rec.start();
    } catch {
      this.d.banner(this.d.env.t.voiceUnavailable);
      this.voiceEnded(dict);
    }
  }

  /** The time shown while listening; ended at SILENCE_MS without a word, or at MAX_MS. */
  private tick() {
    const dict = this.dictation;
    if (!dict) return;
    const now = Date.now();
    const s = Math.floor((now - dict.began) / 1000);
    this.dictTime.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    if (!dict.ending && (now - dict.heard >= SILENCE_MS || now - dict.began >= MAX_MS)) this.endVoice(true);
  }

  /**
   * Ends dictation. `keep`: the words stay (the last ones the browser still sends are taken); otherwise the dictated
   * words go and the box shows what it had before, with what the visitor typed meanwhile.
   */
  endVoice(keep: boolean) {
    const dict = this.dictation;
    if (!dict) return;
    if (keep) {
      if (dict.ending) return;
      dict.ending = true;
      this.dictStatus.textContent = this.d.env.t.voiceFinishing;
      try {
        dict.rec.stop();
      } catch {
        this.voiceEnded(dict);
      }
      return;
    }
    const v = this.input.value;
    if (dict.text && v.slice(dict.start, dict.start + dict.text.length) === dict.text) this.input.value = v.slice(0, dict.start) + v.slice(dict.start + dict.text.length);
    dict.text = "";
    this.voiceEnded(dict);
    try {
      dict.rec.abort();
    } catch {
      /* ended already */
    }
    this.onInput();
  }

  private voiceEnded(dict: Dictation) {
    if (this.dictation !== dict) return;
    this.dictation = null;
    this.recognition = null;
    clearInterval(dict.timer);
    this.dictBar.hidden = true;
    this.micBtn.classList.remove("ga-mic-on");
    this.micBtn.setAttribute("aria-pressed", "false");
    this.d.labels();
    if (!this.d.isOpen()) return;
    // The caret after the dictated words (a browser that gives the focus back puts it where it was before dictating).
    const at = Math.min(dict.start + dict.text.length, this.input.value.length);
    this.input.focus();
    this.input.setSelectionRange(at, at);
  }

  /**
   * The visitor typed while dictating. An edit before the dictated words moves them; after them, it stays where it is;
   * inside them, the words are taken as edited and dictation goes on after the caret with what is heard from now on.
   */
  private typedWhileDictating() {
    const dict = this.dictation;
    if (!dict) return;
    const old = dict.value;
    const v = this.input.value;
    let p = 0;
    while (p < old.length && p < v.length && old[p] === v[p]) p++;
    let q = 0;
    while (q < old.length - p && q < v.length - p && old[old.length - 1 - q] === v[v.length - 1 - q]) q++;
    // Before the dictated words (or, none heard yet, before where they will go): they move with the edit.
    if (old.length - q <= dict.start && (dict.text || p < dict.start)) dict.start += v.length - old.length;
    else if (p >= dict.start || dict.text) {
      // In or after the dictated words: they stay as they are now; what is heard from now on goes where the caret is.
      dict.start = Math.min(this.input.selectionEnd ?? v.length, v.length);
      dict.text = "";
      dict.from = dict.results;
    }
    dict.value = v;
  }

  /** Dictation ends now, its words kept (the panel closes, the widget goes). */
  stopVoice() {
    const dict = this.dictation;
    if (!dict) return;
    this.voiceEnded(dict);
    try {
      dict.rec.abort();
    } catch {
      /* ended already */
    }
  }

  /** Sends what the box holds, as the Send button does: the question that waited for the privacy notice. */
  sendDraft() {
    this.submit();
  }

  private submit() {
    const { chat, env } = this.d;
    // Nothing while Continue loads its conversation (1.0.50): its draft comes back first, to be seen before it is sent.
    if (chat.answering || chat.sendWaiting || chat.continuing) return;
    const images = this.pending;
    if (!this.input.value.trim() && !images.length) return;
    // Sent once every file is on the server (Send is off meanwhile): the tray shows their progress.
    if (this.preparing || images.some((p) => p.state === "uploading")) return;
    if (images.some((p) => p.state === "failed")) {
      // Not sent while a file was refused: the tray says which, with its retry.
      this.d.banner(env.t.filesNotReady);
      return;
    }
    // What is in the box is sent as it is: words the browser hands over after this go nowhere.
    const dict = this.dictation;
    if (dict) {
      this.voiceEnded(dict);
      try {
        dict.rec.abort();
      } catch {
        /* ended already */
      }
    }
    const text = this.input.value.trim();
    this.input.value = "";
    this.pending = [];
    this.rejected = [];
    this.renderTray();
    this.onInput();
    this.d.clearBanner();
    this.sentNow = true;
    this.outbox.push(text);
    void chat.send(text, false, images);
  }

  // ---------------------------------------------------------------- images and files
  private canAttach(): boolean {
    // To the assistant and, from 1.0.50, to the person handling the chat. Not while the question whether to continue
    // shows (1.0.50): like the quick replies, new files wait for the choice (one is uploaded when picked, which would
    // start a new conversation behind the question).
    const k = this.kinds();
    return (k.images || k.files) && !this.filesOff && this.d.nav.view === "chat" && !this.d.chat.isHeld;
  }

  /** The "+" where files can be attached now. */
  syncAttachButton() {
    this.attachBtn.hidden = !this.canAttach();
  }

  /** What this chat takes now: images when the model can see them, files when it reads text; anything to a person (1.0.50). */
  private kinds(): { images: boolean; files: boolean } {
    const f = this.d.env.cfg?.features;
    // To a person only where the server says so (a server before 1.0.50 would drop the files of a message).
    if (this.d.chat.human.mode !== "assistant") return { images: !!f?.attachmentsToPerson, files: !!f?.attachmentsToPerson };
    return { images: !!f?.attachments, files: !!f?.files };
  }

  /**
   * Files the server did not take: back in the tray, each with its reason, and the question back in the box.
   * `off`: this chat takes no files at all.
   */
  filesBack(files: PendingFile[], text: string, off: boolean) {
    const t = this.d.env.t;
    if (text) this.putBack(text);
    if (off) {
      this.filesOff = true;
      for (const p of files) this.revoke(p);
      this.d.banner(t.filesUnavailable);
    } else this.filesFirst(files);
    this.renderTray();
    this.syncAttach();
    this.syncSendButton();
  }

  syncAttach() {
    const f = this.kinds();
    const t = this.d.env.t;
    this.syncAttachButton();
    this.fileInput.accept = [...(f.images ? ATTACHMENT_IMAGE_TYPES : []), ...(f.files ? [...ATTACHMENT_FILE_TYPES, ...ATTACHMENT_FILE_EXTENSIONS] : [])].join(",");
    // Named by what this widget accepts: images only when the model can see them.
    label(this.attachBtn, f.images && f.files ? t.attachAny : f.files ? t.attachDocument : t.attachImage);
    this.attachHint.textContent = this.attachHintText();
    // Files this chat no longer takes (the person handed back to an assistant that cannot read them, or the reverse):
    // out of the tray, each named, their uploads deleted. Not while the conversation is held behind the question
    // whether to continue (1.0.50): its files stay as they were; Continue brings its mode back, New conversation
    // deletes them.
    const gone = this.d.chat.isHeld ? [] : this.pending.filter((p) => this.filesOff || !(p.image ? f.images : f.files));
    if (gone.length) {
      for (const p of gone) {
        this.d.chat.unupload(p);
        this.revoke(p);
        this.rejected.push(`${p.name}: ${t.filesUnavailable}`);
      }
      this.pending = this.pending.filter((p) => !gone.includes(p));
      this.renderTray();
      this.syncSendButton();
    }
    this.syncHint();
  }

  /** The accepted formats show only when a file was refused (nothing to read before that). */
  private syncHint() {
    this.attachHint.hidden = !this.attachHint.textContent || !(this.rejected.length || this.pending.some((p) => p.error && !p.retryable));
  }

  /** "Accepted formats: PDF, DOCX…. Maximum size per file: 10 MB." for this widget's settings. */
  private attachHintText(): string {
    const { lang, t } = this.d.env;
    const f = this.kinds();
    const types = [
      ...(f.images ? ["PNG", "JPEG", "GIF", "WebP"] : []),
      ...(f.files ? ATTACHMENT_FILE_EXTENSIONS.filter((x) => x !== ".markdown").map((x) => x.slice(1).toUpperCase()) : []),
    ];
    if (!types.length) return "";
    // Images are resized here before sending, so only files have a size limit.
    const mb = `${new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(ATTACHMENT_FILE_MAX_BYTES / 1024 / 1024)} MB`;
    const size = f.files ? ` ${t.attachLimit.replace("{size}", mb)}` : "";
    return `${t.attachTypes.replace("{types}", types.join(", "))}${size}`;
  }

  /** Picks being read and made smaller now: nothing is sent before their pictures are in the tray. */
  private preparing = 0;
  /** Counts the times the tray was emptied for good: a picture still being prepared then belongs to nobody. */
  private emptied = 0;

  /** Files of the last pick that could not be added, each with its name and why: shown under the tray until the next pick. */
  private rejected: string[] = [];

  private async addFiles(files: Blob[]) {
    this.rejected = [];
    this.d.clearBanner();
    const emptied = this.emptied;
    this.preparing++;
    this.renderTray();
    this.syncSendButton();
    const added: PendingFile[] = [];
    try {
      await this.prepare(files, added, () => emptied !== this.emptied);
    } finally {
      this.preparing--;
      this.renderTray();
      this.syncSendButton();
    }
    if (emptied !== this.emptied) return;
    if (!this.draft) this.input.focus();
    for (const p of added) this.d.chat.preupload(p, () => this.trayChanged(p));
  }

  /** Each file of a pick into the tray (or the draft put away meanwhile), or its reason among the refused ones; stops once `gone`. */
  private async prepare(files: Blob[], added: PendingFile[], gone: () => boolean) {
    const t = this.d.env.t;
    const f = this.kinds();
    for (const file of files) {
      if (this.pending.length >= ATTACHMENTS_PER_MESSAGE) {
        this.tooMany();
        break;
      }
      const name = (file as File).name || "";
      let why = f.files ? t.fileUnsupported : t.imageUnsupported;
      if (f.images && file.type.startsWith("image/")) {
        const blob = await prepareImage(file).catch(() => null);
        if (gone()) return;
        if (blob) {
          const p: PendingFile = { blob, name: name || "image", url: URL.createObjectURL(blob), image: true };
          (this.draft?.files ?? this.pending).push(p);
          added.push(p);
          continue;
        }
        // A type no image is accepted as (SVG, HEIC...) is named so, not as unreadable.
        why = ATTACHMENT_IMAGE_TYPES.includes(file.type) ? t.imageUnreadable : f.files ? t.fileUnsupported : t.imageUnsupported;
      } else if (f.files && isReadableFile(file)) {
        if (file.size > ATTACHMENT_FILE_MAX_BYTES) why = t.fileTooLarge;
        else {
          const p: PendingFile = { blob: file, name: name || "file", url: null, image: false };
          (this.draft?.files ?? this.pending).push(p);
          added.push(p);
          continue;
        }
      }
      this.rejected.push(`${name || t.attachedImage}: ${why}`);
    }
  }

  /** A picture's address freed, unless a question on screen (one not sent) still shows it. */
  private revoke(p: { url?: string | null }) {
    if (p.url && !this.d.chat.messages.some((m) => m.images?.some((i) => i.url === p.url))) URL.revokeObjectURL(p.url);
  }

  /** The pictures of a question removed unsent, freed unless `files` (sent now) or the tray still use them. */
  free(m: ViewMessage, files: PendingFile[]) {
    for (const i of m.images ?? []) if (![...files, ...this.pending].some((p) => p.url === i.url)) this.revoke(i);
  }

  /**
   * The draft of the conversation held behind the question whether to continue (1.0.50): its words and files, out of
   * sight (a shared computer: nothing of it shows until Continue), still uploaded.
   */
  private draft: { text: string; files: PendingFile[] } | null = null;

  /** The question whether to continue shows: the box and the tray put away for the conversation held (once). */
  hold() {
    if (this.draft) return;
    this.stopVoice();
    this.draft = { text: this.input.value, files: this.pending };
    this.input.value = "";
    this.pending = [];
    this.rejected = [];
    this.renderTray();
    this.onInput();
  }

  /**
   * The conversation is held no longer. `continued`: its draft back, its words first and any typed since on a new line,
   * its files before any in the tray; else (a new chat, a question sent, another visitor) gone, its uploads deleted.
   */
  unhold(continued: boolean) {
    const d = this.draft;
    if (!d) return;
    this.draft = null;
    if (!continued) {
      this.emptied++;
      for (const p of d.files) {
        this.d.chat.unupload(p);
        this.revoke(p);
      }
      return;
    }
    this.input.value = [d.text, this.input.value].filter((s) => s.trim()).join("\n");
    this.filesFirst(d.files);
    this.renderTray();
    this.onInput();
  }

  /** The conversation deleted from this device: the words in the box, dictation, the files and a draft put away go. */
  discard() {
    this.stopVoice();
    this.unhold(false);
    this.input.value = "";
    this.outbox = [];
    this.back = [];
    this.clearPending();
    this.onInput();
  }

  clearPending() {
    this.emptied++;
    for (const p of this.pending) {
      this.d.chat.unupload(p);
      this.revoke(p);
    }
    this.pending = [];
    this.rejected = [];
    this.renderTray();
    this.syncSendButton();
  }

  /** Each item of the tray as drawn, with its state then: progress alone is updated in place. */
  private drawn = new Map<PendingFile, { state: PendingFile["state"]; bar: HTMLElement | null }>();

  /** An upload moved on: its bar, or the tray when its state changed. */
  private trayChanged(p: PendingFile) {
    if (!this.pending.includes(p)) return;
    const d = this.drawn.get(p);
    if (d && d.state === p.state && d.bar) {
      const pct = Math.round((p.progress ?? 0) * 100);
      (d.bar.firstElementChild as HTMLElement).style.width = `${pct}%`;
      d.bar.setAttribute("aria-valuenow", String(pct));
      return;
    }
    this.renderTray();
    this.syncSendButton();
  }

  private renderTray() {
    const t = this.d.env.t;
    this.drawn.clear();
    this.tray.replaceChildren(
      ...this.pending.map((p) => {
        const what = p.image ? t.removeImage : t.removeFile;
        const remove = h("button", { class: "ga-tray-x", type: "button", html: I.x, "aria-label": `${what}: ${p.name}`, title: what });
        remove.addEventListener("click", () => {
          this.d.chat.unupload(p);
          this.revoke(p);
          this.pending = this.pending.filter((x) => x !== p);
          this.renderTray();
          this.syncSendButton();
          this.input.focus();
        });
        let bar: HTMLElement | null = null;
        if (p.state === "uploading") {
          const pct = Math.round((p.progress ?? 0) * 100);
          bar = h(
            "span",
            { class: "ga-tray-bar", role: "progressbar", "aria-label": t.uploading.replace("{name}", p.name), "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct) },
            h("span", { style: `width:${pct}%` }),
          );
        }
        this.drawn.set(p, { state: p.state, bar });
        const cls = `ga-tray-item${p.image ? "" : " ga-tray-file"}${p.error ? " ga-tray-bad" : ""}${p.state === "uploading" ? " ga-tray-busy" : ""}`;
        const body = p.image ? h("img", { src: p.url!, alt: p.name }) : fileLabel(p.name, p.blob.size);
        return h("div", { class: cls, title: p.error }, body, bar, remove);
      }),
    );
    // Pictures still being read: the place of the next one, so a Send that waits has its reason on screen.
    if (this.preparing) this.tray.appendChild(h("div", { class: "ga-tray-item ga-tray-reading", "aria-hidden": "true", html: DOTS }));
    // Why a file was not taken (by the server, or here), under the tray, each with its name; a retry where it may help.
    const lines = [
      ...this.pending
        .filter((p) => p.error)
        .map((p) => {
          // With a retry beside it, what happened only: the error's own "try again" would say it twice.
          const line = h("p", {}, `${p.name}: ${p.retryable ? t.uploadFailed : p.error}`);
          if (p.retryable) {
            const retry = h("button", { class: "ga-tray-retry", type: "button", text: t.retry, "aria-label": `${t.retry}: ${p.name}` });
            retry.addEventListener("click", () => {
              this.d.chat.preupload(p, () => this.trayChanged(p));
              this.input.focus();
            });
            line.append(" ", retry);
          }
          return line;
        }),
      ...this.rejected.map((r) => h("p", { text: r })),
    ];
    if (lines.length) this.tray.appendChild(h("div", { class: "ga-tray-error", role: "alert" }, ...lines));
    this.tray.hidden = !this.pending.length && !this.rejected.length && !this.preparing;
    this.syncHint();
  }
}

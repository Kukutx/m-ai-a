/**
 * The conversation on screen: the list of messages (drawn again at most once per frame while an answer
 * streams, and kept in view), and how one message is drawn: author, steps, the answer, its sources,
 * copy and feedback, follow-up questions, the approval card, attachments.
 */
import type { Citation } from "@m-ai-a/protocol";
import { startNotice } from "../ai-notice.js";
import type { Client } from "../client.js";
import { last } from "../compat.js";
import { DOTS, I, LINK_ICONS, fileLabel, h, link, markdownOptions, patch, scrollAt, themeImage, topIn } from "../dom.js";
import { clock, formatDate, maskedData } from "../format.js";
import type { Strings } from "../i18n/types.js";
import { webUrl } from "../links.js";
import { begun, breakable, citationNumbers, collapseCitations, holdsTable, plainText, renderMarkdown, safeUrl } from "../markdown.js";
import { RTL } from "../rtl.js";
import { safeImageUrl, type MountContext } from "../shared.js";
import { sectorTexts, tabsOn, type Env, type Nav } from "../state.js";
import { pausedScreen } from "../views/paused.js";
import type { ChatController } from "./controller.js";
import { contactForm } from "./contact-form.js";
import { cardTexts, saidText } from "./human.js";
import { handoffParts, langOf, type ContactNames, type Handoff, type ViewMessage } from "./model.js";
import { openImage } from "../image-viewer.js";

/** How long the thanks shows beside the rating icons (XC-24). */
export const THANKS_MS = 3000;

export interface MessageDeps {
  env: Env;
  nav: Nav;
  chat: ChatController;
  client: Client;
  ctx: Pick<MountContext, "emit">;
  announce(text: string): void;
  /** An error above the composer. */
  banner(text: string): void;
  /** A source with no web page, opened in the help reader. */
  openArticle(documentId: string): void;
  /** The start screen, shown while there are no messages. */
  start(): HTMLElement;
  /** The start-screen links, offered when an answer fails (null: none). */
  links(): HTMLElement | null;
  /** The focus to the input box, without scrolling the page. */
  focusInput(): void;
  /** The visitor's answer to an offer of a person (1.0.47): Yes asks for one, No sends nothing; `team`: the group chosen (1.0.55; null: none). */
  answer(vm: ViewMessage, yes: boolean, team?: string | null): void;
}

export class MessageView {
  /** The streaming answer is kept in view (until its question reaches the top, the visitor scrolls, or it is written). */
  following = false;
  private readonly els = new Map<ViewMessage, HTMLElement>();
  private readonly queued = new Set<ViewMessage>();
  /** Answers held while they stream (hold): each with what stops watching the focus in its words. */
  private readonly held = new Map<ViewMessage, () => void>();
  private raf = 0;
  /** Whether the visitor was at the end at the last scroll: content that grows since leaves no scroll event (1.0.54). */
  private atEnd = true;
  /** An answer stopped being followed with its end still below: the visitor reads it from its start, without scrolling (1.0.58). */
  private reading = false;
  /** Where the scroll to the end under way ends (1.0.59); 0: none. */
  goal = 0;
  /** Where the conversation was at its last scroll. */
  private lastTop = 0;
  /** Messages that came while the visitor read further up and are still below (1.0.58). */
  private news: HTMLElement[] = [];
  /** Something above the end went in this frame: what comes in its place is at the end at once (1.0.59). */
  private cut = false;
  /** How high the view was when last looked at (resized). */
  private high: number;
  /** Messages that grow after they are drawn (a card's buttons, pictures, fonts): an offer at the end stays in view. */
  private readonly grown = typeof ResizeObserver === "function" ? new ResizeObserver(() => this.atEnd && this.showCard()) : null;

  constructor(
    private readonly body: HTMLElement,
    private readonly d: MessageDeps,
  ) {
    // Scrolling up while an answer streams stops the auto-scroll.
    const stopFollowing = () => {
      this.following = false;
      this.goal = 0;
      // At the very top nothing scrolls any more: what came before, if it could not be read as the top came near.
      if (body.scrollTop < 1 && d.nav.view === "chat") void d.chat.older();
    };
    body.addEventListener("wheel", (e) => e.deltaY < 0 && stopFollowing(), { passive: true });
    body.addEventListener("touchmove", stopFollowing, { passive: true });
    body.addEventListener("keydown", (e) => ["ArrowUp", "PageUp", "Home"].includes(e.key) && stopFollowing());
    // Scrolled up by the visitor: nothing pulls them down; at the end, a card that grows comes into view. Only a scroll up
    // leaves the end: the event of our own scroll to the end can arrive after the content grew (a slow device), and
    // growth alone is not the visitor leaving.
    body.addEventListener(
      "scroll",
      () => {
        const top = body.scrollTop;
        const up = top < this.lastTop - 1;
        this.lastTop = top;
        if (up || top >= Math.min(this.goal, body.scrollHeight - body.clientHeight) - 1) this.goal = 0;
        const near = this.nearBottom();
        if (near) this.ended();
        else if (up) this.atEnd = false;
        this.seen();
        // Near the top: the messages before.
        if (up && top < body.clientHeight && d.nav.view === "chat") void d.chat.older();
      },
      { passive: true },
    );
    for (const type of ["animationend", "transitionend"]) body.addEventListener(type, () => this.atEnd && this.showCard());
    // The view made shorter under a conversation read to its very end (the AI notice back under the message box once the
    // visitor leaves it, a keyboard, a line above the box): its end stays in view. Where it was before, from its old
    // height: the content and the scroll are as they were.
    this.high = body.clientHeight;
    if (typeof ResizeObserver === "function") new ResizeObserver(() => this.resized()).observe(body);
    // Touch has no hover: with the line under messages on hover (1.0.50), a tap on a message shows its line and the buttons
    // under it, a tap elsewhere hides them. Not a tap on a link or a button in it, which does what it does. A pen hovers
    // as a mouse does; either counts as a tap where the device's main pointer cannot hover (a tablet with a trackpad):
    // the hover is not used there.
    // On a screen with both (a touch laptop), the hover a finger leaves behind is not used either: .ga-touch from a finger
    // until a mouse or a pen moves again (styles.ts).
    let touch = false;
    const hoverable = () => typeof matchMedia !== "function" || matchMedia("(hover: hover)").matches;
    body.addEventListener(
      "pointerdown",
      (e) => {
        touch = e.pointerType === "touch" || !hoverable();
        if (e.pointerType === "touch") body.classList.add("ga-touch");
      },
      { passive: true },
    );
    body.addEventListener("pointermove", (e) => e.pointerType !== "touch" && body.classList.remove("ga-touch"), { passive: true });
    body.addEventListener("click", (e) => {
      if (!touch || this.d.env.vars?.metaShow !== "hover") return;
      const target = e.target as Element;
      const msg = target.closest(".ga-msg");
      body.querySelectorAll(".ga-meta-on").forEach((m) => m !== msg && m.classList.remove("ga-meta-on"));
      if (msg && !target.closest("a,button,input,textarea,select,summary,label")) msg.classList.toggle("ga-meta-on");
    });
  }

  /**
   * The view may be shorter (see the constructor): called too by what makes it so, before anything measures how much is
   * below. Whatever its new height, a message that comes with the change is at the end at once (1.0.59): one step.
   */
  resized() {
    const { body, high } = this;
    this.high = body.clientHeight;
    if (this.high !== high) this.gone();
    if (this.high < high && body.scrollHeight - body.scrollTop - high <= 1) scrollAt(body, body.scrollHeight);
  }

  /** True when there is no conversation yet (empty or only plain notices, so the start screen still belongs below). */
  private passiveOnly(): boolean {
    return this.d.chat.messages.every((m) => m.role === "notice" && !m.proposal && !m.handoff && !m.contacts);
  }

  /** The visitor reads further up. Not measured: a scroll to the end still under way counts as there. */
  get away(): boolean {
    return !this.atEnd || this.reading;
  }

  /** The end of the conversation is in view. */
  private ended() {
    this.atEnd = true;
    this.reading = false;
  }

  /** Every message, or the start screen when there is none (also under passive notices). */
  render() {
    const { body } = this;
    body.replaceChildren();
    this.els.clear();
    this.grown?.disconnect();
    this.news = [];
    // Drawn anew, it is at its top until it goes to its end: no scroll up.
    this.lastTop = 0;
    const passive = this.passiveOnly();
    for (const vm of this.d.chat.messages) body.appendChild(this.messageEl(vm));
    if (passive) {
      // The start screen reads from the top (notice, greeting, links), not from the end like a conversation.
      body.appendChild(this.d.start());
      body.scrollTop = 0;
    } else {
      this.told();
      // At once: the smooth scrolling of one new message would run through the whole conversation.
      this.scrollToEnd(true);
    }
  }

  /** The AI notice told once (theme.aiNotice `start`, 1.0.56): the conversation's first line, unless the greeting above it has it. */
  private told() {
    const line = !this.body.querySelector(".ga-told") && startNotice(this.d.env);
    if (line) this.body.prepend(line);
  }

  /**
   * A message added at the end; drawn while the conversation is on screen (paused: above what stands in the input's
   * place). `news`: not the visitor's own doing (1.0.58): it moves nobody who reads further up in the open chat ("kept":
   * nor at the end), and the button to the newest content counts it.
   */
  add(vm: ViewMessage, news?: boolean | "kept") {
    const under = this.d.nav.view === "paused" ? this.body.querySelector(":scope > .ga-paused-under") : null;
    if (this.d.nav.view !== "chat" && !under) return;
    // An offer answered in the assistant's words closes now, not a frame after this message: one step for both.
    if ([...this.queued].some((m) => m.proposal && !m.proposal.open)) {
      cancelAnimationFrame(this.raf);
      this.draw();
      this.gone();
    }
    const { away } = this;
    const passive = !under && this.passiveOnly();
    // A question asked instead of answering "continue the previous conversation?" (1.0.50): the question goes.
    if (!passive) this.body.querySelector(":scope > .ga-resume")?.remove();
    const welcome = this.body.querySelector(".ga-welcome");
    if (!passive && welcome) {
      // Removing the focused question would send Escape and Tab to the host page.
      if (welcome.querySelector(".ga-suggestion:focus")) this.body.focus({ preventScroll: true });
      // Started as a conversation (1.0.50): the greeting stays as its first message; the rest of the start goes.
      const greet = welcome.querySelector(":scope > .ga-greet");
      if (greet) {
        for (const el of [...welcome.children]) if (el !== greet) el.remove();
        welcome.className = "ga-start ga-started";
      } else welcome.remove();
    }
    if (!passive && !under) this.told();
    const el = this.body.insertBefore(this.messageEl(vm), passive ? welcome : under);
    if (passive) {
      if (!welcome) this.body.appendChild(this.d.start());
      this.body.scrollTop = 0;
    } else if (under) {
      // Paused: from the message on, as the paused view shows what replaces the input (the browser stops at the end).
      this.body.scrollTop = this.top(el);
    } else if (news && (news === "kept" || away) && this.body.closest(".ga-open,.ga-inline")) {
      // A short one leaves the end in view: the next message comes into view.
      this.atEnd = this.nearBottom();
      this.news.push(el);
      // Its start may be in view already.
      this.seen();
    } else {
      this.scrollToEnd();
      // A notice taller than the view (the leave-a-contact form under its explanation, XC-26) reads from its start.
      const top = el.offsetTop - 12;
      if (vm.role === "notice" && top < this.body.scrollTop) this.body.scrollTop = top;
    }
  }

  /** The first `n` messages, read from the server as the visitor scrolled up to them (1.0.58): what is in view stays where it is. */
  earlier(n: number) {
    const { body } = this;
    const { messages } = this.d.chat;
    const first = this.els.get(messages[n]!);
    if (!first || first.parentNode !== body) return;
    const below = body.scrollHeight - body.scrollTop;
    for (const vm of messages.slice(0, n)) body.insertBefore(this.messageEl(vm), first);
    scrollAt(body, body.scrollHeight - below);
  }

  /** The new answer is kept in view; one that goes on by itself (`itself`) only where the visitor is at the end. */
  follow(itself?: boolean) {
    this.following = !itself || !this.away;
  }

  /** To the first of the new messages, else to the end, which an answer being written then keeps in view. */
  toNewest() {
    const [first] = this.news;
    this.following = !first;
    this.body.scrollTop = first ? this.top(first) : this.body.scrollHeight;
  }

  /** How many new messages are still below (a notice, "X joined", is none). */
  get unread(): number {
    return this.news.filter((el) => !el.matches(".ga-msg-notice")).length;
  }

  /** The new messages that start in view, and all of them at the very end, are new no more. */
  private seen() {
    const b = this.body;
    const end = b.scrollTop + b.clientHeight;
    if (b.clientHeight) this.news = this.news.filter((el) => b.scrollHeight - end > 2 && this.top(el) > end - 60);
  }

  /** Something of the conversation went, the view has another height, or a person came or left: until the next frame, its end is reached without the smooth scrolling (see `cut`). */
  gone() {
    this.cut = true;
    requestAnimationFrame(() => (this.cut = false));
  }

  remove(vm: ViewMessage) {
    const el = this.els.get(vm);
    this.gone();
    this.news = this.news.filter((x) => x !== el);
    if (el) this.grown?.unobserve(el);
    el?.remove();
    this.els.delete(vm);
    // Nothing left (or only passive notices after declining handoff): show the start screen again.
    if (this.passiveOnly() && this.d.nav.view === "chat") this.render();
  }

  /** Draws one message again, batched per animation frame (streaming deltas arrive fast). */
  update(vm: ViewMessage) {
    this.queued.add(vm);
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => this.draw());
  }

  /** Draws again what waits for it. */
  private draw() {
    this.raf = 0;
    const { running } = this.d.chat;
    const b = this.body;
    // Measured before what came is drawn.
    const left = b.scrollHeight - b.scrollTop - b.clientHeight;
    // Where the visitor was before this frame's change: at the end, a card drawn now comes fully into view.
    const atEnd = this.atEnd || left < 80;
    // An answer written in full (its icons, rating and quick replies coming) is followed while the view still follows it,
    // else only from the end of the conversation (also where the panel grew meanwhile): never from where the visitor
    // reads, so a long answer does not move when it ends.
    const last = this.written();
    const written = !!last;
    const answer = this.following || running || (last && !last.author);
    const stick = written ? this.following || left <= 1 : running ? this.following : atEnd;
    for (const m of this.queued) {
      const el = this.els.get(m);
      if (!el || this.hold(el, m)) continue;
      const root = el.getRootNode() as Document | ShadowRoot;
      const had = root.activeElement;
      fillMessage(this.d, el, m);
      // What is drawn again as it was (the leave-a-contact form, its line of thanks) keeps the focus it had.
      if (had && had !== root.activeElement && el.contains(had)) (had as HTMLElement).focus({ preventScroll: true });
    }
    this.queued.clear();
    if (stick) this.followAnswer();
    // Followed once written: from then on, from the end only.
    if (written) this.following = false;
    if (stick || atEnd) this.showCard();
    if (answer && !this.following) this.reading = !this.nearBottom();
  }

  /** The end in view, for who was there: something came under the conversation (`atOnce`: as scrollToEnd). */
  keepEnd(atOnce?: boolean) {
    if (!this.away) this.scrollToEnd(atOnce);
  }

  /**
   * An answer still streaming with the focus in its words (a link, a source number, a table's box) is not drawn again
   * (1.0.55): each new piece would put the focus on a new control, which screen readers announce again each time, and
   * the controls can change places as it grows. It is drawn once written, or as soon as the focus leaves its words.
   */
  private hold(el: HTMLElement, m: ViewMessage): boolean {
    const words = el.querySelector<HTMLElement>(":scope > .ga-content");
    const active = (el.getRootNode() as Document | ShadowRoot).activeElement;
    if (m.status !== "streaming" || !words || !active || !words.contains(active)) {
      this.held.get(m)?.();
      return false;
    }
    if (!this.held.has(m)) {
      const left = (e: FocusEvent) => {
        if (e.relatedTarget instanceof Node && words.contains(e.relatedTarget)) return;
        stop();
        this.update(m);
      };
      const stop = () => {
        words.removeEventListener("focusout", left);
        this.held.delete(m);
      };
      words.addEventListener("focusout", left);
      this.held.set(m, stop);
    }
    return true;
  }

  /** The last message, when it is an answer written in full. */
  private written(): ViewMessage | undefined {
    const m = last(this.d.chat.messages);
    return m?.role === "assistant" && m.status !== "streaming" ? m : undefined;
  }

  private messageEl(vm: ViewMessage): HTMLElement {
    const wrap = h("div", { class: `ga-msg ga-msg-${vm.role}` });
    fillMessage(this.d, wrap, vm);
    this.els.set(vm, wrap);
    this.grown?.observe(wrap);
    return wrap;
  }

  /**
   * Keeps a streaming answer in view, but only until the question reaches the top of the panel:
   * a long answer then stays where it starts, to be read from the beginning. Once it is written, what comes under it
   * (its icons, rating and quick replies) is brought into view past the question only where the whole answer then
   * shows, its end too: a long answer does not move when it ends, wherever its end is.
   */
  private followAnswer() {
    const b = this.body;
    let target = Math.min(b.scrollHeight - b.clientHeight, this.cardTop());
    const top = (m?: ViewMessage) => {
      const e = m && this.els.get(m);
      return e ? this.top(e) : target;
    };
    const written = this.written();
    // The latest question, also when the whole answer arrived before this frame.
    let question = top([...this.d.chat.messages].reverse().find((m) => m.role === "user"));
    // An answer that ends in an open card offering a person (1.0.54): its buttons stay in view, the card from its start
    // when it is taller than the panel, as the person button's.
    const { messages } = this.d.chat;
    const end = messages[messages.length - 1];
    const card = end?.proposal?.open ? this.els.get(end)?.querySelector<HTMLElement>(".ga-propose") : null;
    if (card) question = Math.max(question, Math.min(this.top(card), this.top(card) + 12 + card.offsetHeight - b.clientHeight + 12));
    if (question < target && !(written && target <= top(written))) {
      target = question;
      this.following = false;
    }
    this.go(target);
  }

  /** Down to `top` at once. */
  private go(top: number) {
    if (top <= this.body.scrollTop) return;
    this.goal = 0;
    this.body.scrollTo({ top, behavior: "instant" as ScrollBehavior });
  }

  /** Where an element in the conversation starts, as a scroll position with a little room above it. */
  private top(el: Element): number {
    return topIn(this.body, el) - 12;
  }

  /**
   * An offer of a person or an approval card at the end of the conversation (1.0.54): its buttons in view, as far as its
   * top stays in view. Following an answer stops at its question; the card's answers would be left below the fold.
   */
  private showCard() {
    const b = this.body;
    const last = this.els.get(this.d.chat.messages[this.d.chat.messages.length - 1]!);
    const card = last?.querySelector<HTMLElement>(".ga-propose,.ga-confirm");
    if (!card) return;
    // A card of its own (the person button's, nobody available) from the same start as scrollToEnd's.
    const target = Math.min(b.scrollHeight - b.clientHeight, this.top(card), this.cardTop());
    this.go(target);
  }

  private nearBottom(): boolean {
    return this.body.scrollHeight - this.body.scrollTop - this.body.clientHeight < 80;
  }

  /**
   * The end of the conversation; a card offering a person, or a notice with the office's contacts or the leave-a-contact
   * form, that is taller than the panel shows from its start. `atOnce`, or in place of something that went (`cut`): not with
   * the smooth scrolling.
   */
  private scrollToEnd(atOnce?: boolean) {
    const b = this.body;
    const top = Math.min(b.scrollHeight, this.cardTop());
    this.goal = 0;
    if (atOnce || this.cut) scrollAt(b, top);
    else {
      this.goal = Math.min(top, b.scrollHeight - b.clientHeight);
      b.scrollTop = top;
    }
    this.ended();
    this.news = [];
  }

  /** Where the latest message starts when it is such a card or notice (Infinity otherwise). */
  private cardTop(): number {
    const { messages } = this.d.chat;
    const last = messages[messages.length - 1];
    const card = last?.role === "notice" && (last.proposal?.open || last.contacts || formAfter(last.handoff)) ? this.els.get(last) : undefined;
    return card ? this.top(card) : Infinity;
  }
}

/** Who wrote a message: the visitor, the person on the team, or the assistant. */
function speaker(env: Env, vm: ViewMessage): string {
  if (vm.role === "user") return env.t.you;
  return vm.author || env.cfg?.assistant.name || env.t.poweredBy;
}

/** The fixed AI tag: the short tag shown (its meaning on hover), the meaning read out, in the language of its texts. */
const aiTag = ({ t, aiLang }: Env) =>
  h("span", { class: "ga-ai", lang: aiLang }, h("span", { "aria-hidden": "true", title: t.aiAssistant, text: t.aiTag }), h("span", { class: "ga-sr", text: t.aiAssistant }));

/** Who wrote a message, read out before it (the line under it shows the name to the eye only). */
const speakerLabel = (env: Env, vm: ViewMessage) => h("span", { class: "ga-sr", text: `${speaker(env, vm)}:` });

/**
 * The line under a message, the same in every preset: the visitor's time ("You · 11:39" when the theme shows names),
 * "● Marco · 11:39" for a person on the team, "Name · AI · 11:39" for the assistant; "You · Not sent" for a question not sent.
 */
function metaLine(env: Env, vm: ViewMessage): HTMLElement {
  const time = clock(env.lang, vm.createdAt);
  const named = vm.role !== "user" || env.vars!.meta === "name-time";
  const when = vm.unsent ? h("span", { text: env.t.notSent }) : time && h("time", { datetime: vm.createdAt, text: time });
  const ai = vm.role === "assistant" && !vm.author;
  // The assistant, not a person: the fixed AI tag (EU AI Act, art. 50), and the time with it, one item never split.
  const stamp = (ai || when) && h("span", { class: "ga-stamp" }, ai && aiTag(env), ai && when && h("span", { "aria-hidden": "true", text: "·" }), when);
  // A reply by a person on the team, and a question not sent, keep their line in view whatever messageMetaShow says.
  return h(
    "div",
    { class: `ga-meta${vm.author || vm.unsent ? " ga-meta-keep" : ""}${vm.author ? " ga-meta-person" : ""}` },
    // The name with the dot after it (a person's dot before it): one item. The assistant's goes as a whole where the line
    // is short; a person's stays, cut if long, with its dot (styles/messages.ts).
    named && h("span", { class: "ga-who", "aria-hidden": "true" }, vm.author && h("span", { class: "ga-author-dot" }), h("b", { text: speaker(env, vm) }), stamp && "·"),
    stamp,
  );
}

function fillMessage(d: MessageDeps, wrap: HTMLElement, vm: ViewMessage) {
  const { env, chat } = d;
  const t = env.t;
  const streaming = vm.status === "streaming";
  const done = vm.status === "complete";
  const stopped = vm.status === "cancelled";
  const isLast = last(chat.messages) === vm;
  // The focus in an offer's card stays where it was when the message is drawn again (its answer streams on).
  const active = (wrap.getRootNode() as Document | ShadowRoot).activeElement;
  const kept = vm.proposal && active && wrap.contains(active) ? (active as HTMLElement).dataset.k : undefined;
  // The picture beside an answer is kept while it is drawn again (an answer streams), so it does not load again.
  const icon = wrap.querySelector<HTMLImageElement>(":scope > .ga-msg-icon");
  const place = wordsPlace(wrap, active);
  // An answer's words stay in place while they are drawn again (patch, below); everything else is new.
  const words = vm.role === "assistant" ? wrap.querySelector<HTMLElement>(":scope > .ga-content") : null;
  for (const c of [...wrap.childNodes]) if (c !== words) c.remove();
  wrap.classList.remove("ga-with-icon");
  if (vm.role === "user") {
    wrap.appendChild(speakerLabel(env, vm));
    if (vm.images?.length) wrap.appendChild(imageRow(d, vm.images));
    // Files sent alone (1.0.50): no bubble of words the visitor did not write.
    if (vm.content || !vm.images?.length) wrap.appendChild(h("div", { class: "ga-bubble", dir: "auto", text: maskedData(t, vm.content) }));
    wrap.appendChild(metaLine(env, vm));
    return;
  }
  if (vm.role === "notice") {
    if (vm.proposal) wrap.appendChild(proposalCard(d, vm, kept));
    else if (vm.handoff) wrap.appendChild(handoffBox(d, vm.handoff));
    else if (vm.contacts) wrap.appendChild(busyBox(env, vm.content, requestOf(d, vm)));
    else if (vm.content) wrap.appendChild(h("div", { class: "ga-system", text: vm.content }));
    // Where only the office's contacts are offered, or nobody from the team can answer now (1.0.54), the leave-a-contact
    // form follows (1.0.49, when the widget has it on).
    if (!vm.proposal && (vm.contacts || formAfter(vm.handoff))) appendForm(d, wrap, vm);
    return;
  }
  // Nothing to read (e.g. only a request for a person, or an offer of one): its notice or card alone, else nothing at all.
  const blank = !vm.content && !streaming && !stopped && !vm.tools.length && !vm.confirm && !vm.error;
  wrap.hidden = blank && !vm.handoff && !vm.proposal;
  if (blank) {
    words?.remove();
    if (vm.proposal) wrap.appendChild(proposalCard(d, vm, kept));
    else if (vm.handoff) wrap.appendChild(handoffBox(d, vm.handoff));
    if (!vm.proposal && formAfter(vm.handoff)) appendForm(d, wrap, vm);
    return;
  }
  // A failed answer with nothing of it to show is the error alone: not dressed as an answer, no name and no AI tag.
  const failedOnly = !!vm.error && !vm.content && !vm.tools.length && !vm.confirm && !streaming;
  if (!failedOnly) wrap.appendChild(speakerLabel(env, vm));
  if (vm.tools.length) {
    // Once the answer is complete and every step went well, the steps are a quiet line (1.0.50), not chips.
    const quiet = done && vm.tools.every((x) => x.state === "done");
    const list = h("div", { class: quiet ? "ga-tools ga-tools-done" : "ga-tools" });
    for (const { state, title } of vm.tools) {
      const icon = h("span", state === "running" ? { class: "ga-spin" } : { html: state === "done" ? I.ok : state === "waiting" || state === "unknown" ? I.tool : I.x });
      const word = ({ declined: t.declined, unknown: t.unsure } as { [state: string]: string | undefined })[state];
      list.appendChild(h("span", { class: `ga-tool${state === "error" ? " ga-tool-error" : ""}` }, icon, h("span", { text: word ? `${title} · ${word}` : title })));
    }
    wrap.appendChild(list);
  }
  if (vm.confirm) wrap.appendChild(confirmCard(d, vm));
  // An offer of a person with the assistant's words (1.0.47): the card after them, before the line under the message; once
  // answered, the visitor's answer in a row of its own after the whole message (one gone by leaves the words alone).
  const offer = (vm.proposal?.open || vm.proposal?.said) && done ? proposalCard(d, vm, kept) : null;
  const answered = offer && !vm.proposal!.open ? offer : null;
  const busyTool = vm.tools.some((x) => x.state === "running" || x.state === "waiting");
  // Not written to its end, or stopped: the marks it ends in as they are meant.
  const written = done ? vm.content : begun(vm.content, !streaming);
  let content: HTMLElement = h("div", { class: `ga-content${streaming && written && !vm.phase && !vm.offline && !busyTool ? " ga-caret" : ""}`, dir: "auto", lang: vm.lang });
  const byIndex = new Map(vm.citations.map((c) => [c.index, c]));
  // One marker per source in a paragraph or list, numbered in the order they show (1.0.50).
  const md = collapseCitations(written);
  const shown = citationNumbers(md, streaming ? undefined : new Set(byIndex.keys()));
  if (written) {
    // Numbers to call only once the answer is written: a number still being written would call a part of it.
    content.appendChild(renderMarkdown(maskedData(t, md), markdownOptions(t, { phones: done, citation: (n) => citationChip(d, shown.get(n) ?? n, byIndex.get(n), wrap, n) })));
  }
  // Never an empty box while the answer is on its way.
  if (streaming && !busyTool && (vm.phase || !written)) {
    const phase = { searching: vm.slow ? t.stillWaiting : t.searching, thinking: vm.slow ? t.stillWaiting : t.thinking, elsewhere: t.stillWriting, queued: t.waitingPrevious };
    content.appendChild(h("div", { class: "ga-status" }, h("span", { class: "ga-dots", html: DOTS }), h("span", { text: vm.phase ? phase[vm.phase] : t.thinking })));
  }
  if (streaming && vm.offline) content.appendChild(h("div", { class: "ga-status ga-offline", text: t.reconnecting }));
  // Never an empty box: a failed answer with no text shows only the error, a step under way (an approval card) only itself.
  if (words && content.firstChild && words.lang === content.lang) {
    // What was drawn so far goes before the words.
    for (const c of [...wrap.childNodes]) if (c !== words) wrap.insertBefore(c, words);
    words.className = content.className;
    patch(words, content);
    content = words;
  } else {
    words?.remove();
    if (content.firstChild) wrap.appendChild(content);
  }
  if (place) backInPlace(content, place);
  if (offer && !answered) wrap.appendChild(offer);
  // Who wrote the answer and when: beside its copy and rating icons, or, without them, the message's last part (below).
  const meta = metaLine(env, vm);

  const note = (text: string) => wrap.appendChild(h("div", { class: "ga-note", text }));
  // Only under passages: the "nothing found" answer of the same mode quotes none.
  if (done && vm.quotes && vm.citations.length) note(t.quotesOnly);
  if (stopped) note(t.stopped);
  // Stopped by a pause: what the paused screen says, and where to get help meanwhile (once the input is gone, under
  // the conversation instead: see the paused view in app.ts).
  if (stopped && vm.paused && d.nav.view !== "paused") wrap.appendChild(pausedScreen(env, true));
  if (vm.error) {
    const err = h("div", { class: "ga-error", role: "alert" }, h("span", { text: vm.error }));
    // Nothing to ask while paused: no Retry (the paused text, notice and links stand in the input's place).
    if (vm.retryText && d.nav.view !== "paused") {
      const retry = h("button", { class: "ga-link-btn", type: "button", text: t.retry });
      retry.addEventListener("click", () => chat.retry(vm));
      err.appendChild(retry);
    }
    wrap.appendChild(err);
    // The start-screen links, as another way to find the answer (while paused, the paused view's own links do that).
    const alt = isLast && d.nav.view !== "paused" ? d.links() : null;
    if (alt) wrap.appendChild(h("div", { class: "ga-error-alt" }, h("p", { class: "ga-section-title", text: t.errorAlternatives }), alt));
  }

  if (!streaming && vm.citations.length && env.cfg?.features.sources !== false) wrap.appendChild(sources(d, vm, shown));
  // An answer that repeats the handoff message (models often do) shows it once; nothing to rate when that is all it says.
  const said = vm.handoff ? bare(vm.handoff.message) : "";
  const text = bare(vm.content);
  const repeats = !!said && text.includes(said);
  if (vm.handoff && (!repeats || vm.handoff.url || vm.handoff.recorded === false)) wrap.appendChild(handoffBox(d, vm.handoff, repeats));
  if (formAfter(vm.handoff) && done) appendForm(d, wrap, vm);
  // An offer of a person alone is not an answer (1.0.47): nothing to copy or rate; the assistant's words with it are.
  if (done && vm.content && !vm.author && !(said && text === said)) {
    // The line goes into the row with the copy button (actions): under the whole answer, in one place for every answer,
    // and no room of its own on hover (styles.ts).
    wrap.appendChild(actions(d, vm, meta));
  }
  if (done && vm.suggestions.length && !chat.answering && isLast && d.nav.view !== "paused") {
    // Quick replies (1.0.50), at most 3: small chips named as a group, the heading read out only.
    const box = h("div", { class: "ga-followups", role: "group", "aria-labelledby": `ga-related-${vm.key}` }, h("div", { class: "ga-followups-label ga-sr", id: `ga-related-${vm.key}`, text: t.related }));
    for (const q of vm.suggestions.slice(0, 3)) {
      const b = h("button", { class: "ga-followup", type: "button", text: q });
      b.addEventListener("click", () => void chat.send(q));
      box.appendChild(b);
    }
    wrap.appendChild(box);
  }
  if (answered) wrap.appendChild(answered);
  // Without a copy button (failed, stopped, a person's reply, no words): last, where on hover it takes no room either
  // (styles.ts), and nothing comes after it to collide with. Not while the answer is written: the line comes once,
  // with the icons and in its place, rather than moving there from under the words when they come. A step waiting for
  // the visitor's approval (its card) keeps it under the card meanwhile, however long the visitor takes.
  if (!meta.parentNode && (!streaming || vm.confirm) && !failedOnly) wrap.appendChild(meta);
  // The assistant's picture beside its answers (1.0.49), not beside a person's replies. Last, so it changes no
  // :first-child rule; placed by CSS.
  const pic = vm.author ? null : answerIcon(d, icon);
  wrap.classList.toggle("ga-with-icon", !!pic);
  // A person's reply (1.0.54): its bubble in a tint of the theme colour.
  wrap.classList.toggle("ga-msg-person", !!vm.author);
  if (pic) wrap.appendChild(pic);
}

/** What takes the keyboard in an answer's words: links, source numbers, the table and code boxes that scroll sideways. */
const WORDS_FOCUS = "a[href],button,[tabindex]";

/**
 * Where the visitor was in an answer's words before they are drawn again (1.0.55): the control with the focus, and how
 * far each box was scrolled sideways. The control is known by what it is, not by its place, which changes as the answer
 * grows (one marker per source in a paragraph: an earlier one goes when the same source comes again): a source number
 * by its source, a table's box by its table, a link by its address and words; `nth` among those that are the same.
 */
interface WordsPlace {
  key: string;
  nth: number;
  scrolled: number[];
}

function wordsKey(el: Element, regions: Element[]): string {
  if (el.classList.contains("ga-cite")) return `cite ${el.getAttribute("data-source")}`;
  if (el.getAttribute("role") === "region") return `region ${regions.indexOf(el)}`;
  return `${el.tagName} ${el.getAttribute("href")} ${el.textContent}`;
}

/** The controls of the words that are `key`. */
function sameAs(words: Element, key: string): HTMLElement[] {
  const regions = [...words.querySelectorAll("[role=region]")];
  return [...words.querySelectorAll<HTMLElement>(WORDS_FOCUS)].filter((e) => wordsKey(e, regions) === key);
}

function wordsPlace(wrap: HTMLElement, active: Element | null): WordsPlace | undefined {
  const old = wrap.querySelector<HTMLElement>(":scope > .ga-content");
  if (!old) return undefined;
  const regions = [...old.querySelectorAll<HTMLElement>("[role=region]")];
  const scrolled = regions.map((r) => r.scrollLeft);
  const key = active && old.contains(active) && active.matches(WORDS_FOCUS) ? wordsKey(active, regions) : "";
  const nth = key ? sameAs(old, key).indexOf(active as HTMLElement) : -1;
  if (nth < 0 && !scrolled.some(Boolean)) return undefined;
  return { key, nth, scrolled };
}

/** The same place in the words drawn again: each box's sideways scroll, and the focus on the same control there. */
function backInPlace(content: HTMLElement, p: WordsPlace) {
  const boxes = content.querySelectorAll<HTMLElement>("[role=region]");
  p.scrolled.forEach((x, i) => {
    if (x && boxes[i]) boxes[i].scrollLeft = x;
  });
  if (p.nth < 0) return;
  // The same one, or the last left of its kind (the earlier marker of a source gone).
  const same = sameAs(content, p.key);
  same[Math.min(p.nth, same.length - 1)]?.focus({ preventScroll: true });
}

/**
 * The picture beside the assistant's answers (theme.messageIconUrl), `kept` when it is the one already drawn. One that
 * cannot be loaded goes from every answer, which then reads as without it.
 */
function answerIcon(d: MessageDeps, kept: HTMLImageElement | null): HTMLImageElement | null {
  // Hidden in the settings (theme.messageAvatar, 1.0.50): the answers take the whole width.
  if (d.env.cfg?.theme.messageAvatar === "hide") return null;
  const url = d.env.cfg?.theme.messageIconUrl;
  if (kept && kept.dataset.src === safeImageUrl(url, d.client.base)) return kept;
  return themeImage(url, d.client.base, "ga-msg-icon", 28, (img) => {
    const root = img.getRootNode() as Document | ShadowRoot;
    root.querySelectorAll(".ga-with-icon").forEach((m) => m.classList.remove("ga-with-icon"));
    root.querySelectorAll(".ga-msg-icon").forEach((i) => i.remove());
  });
}

/** The answer's sources, numbered as cited in the text. */
function sources(d: MessageDeps, vm: ViewMessage, shown: Map<number, number>): HTMLElement {
  const { env } = d;
  const t = env.t;
  const list = h("div", { class: "ga-sources" }, h("div", { class: "ga-sources-label", text: t.sources }));
  const ordered = [...vm.citations].sort((a, b) => (shown.get(a.index) ?? 99 + a.index) - (shown.get(b.index) ?? 99 + b.index));
  for (const c of ordered) {
    const num = shown.get(c.index) ?? c.index;
    const when = c.date ? formatDate(env.lang, c.date) : null;
    const inner = [
      h("b", { text: String(num) }),
      c.verified
        ? h("div", { class: "ga-source-text" }, h("span", { text: c.title }), h("small", { class: "ga-source-verified", text: `✓ ${sectorTexts(env).verified}` }))
        : h("span", { text: c.title }),
      ...(when ? [h("time", { class: "ga-source-date", datetime: c.date!, text: when })] : []),
    ];
    const href = c.url ? safeUrl(c.url) : null;
    let item: HTMLElement;
    if (href) item = link(t, href, "card", { class: "ga-source", title: c.snippet }, ...inner);
    else if (tabsOn(env)) {
      // A source with no web page (an uploaded file, a written article) opens in the help reader.
      item = h("button", { class: "ga-source", type: "button", title: c.snippet }, ...inner);
      item.addEventListener("click", () => d.openArticle(c.documentId));
    } else item = h("div", { class: "ga-source", title: c.snippet }, ...inner);
    item.dataset.index = String(num);
    list.appendChild(item);
  }
  return list;
}

/** Letters and digits only, lower case: the same words with other spacing or punctuation compare equal. */
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * The handoff message and link; `linkOnly` when the answer already says the message. A line before a text in another
 * language than the visitor's is drawn apart, small; each part in its language, so it is read out and drawn as such.
 * Not passed on (outside operator hours): the office's contacts follow, as at the limit of a wait. Gone to a group by itself
 * (1.0.56): the button to change it, which shows on the newest one while nobody has taken the request (styles/messages.ts).
 */
function handoffBox(d: MessageDeps, ho: Handoff, linkOnly?: boolean): HTMLElement {
  const { env } = d;
  // The widget's words in the visitor's language of the request (1.0.54), as its text.
  const [t, l] = env.in(langOf(ho));
  const names = namesIn(env, t, l);
  const parts = linkOnly ? [] : handoffParts(ho);
  const box = h(
    "div",
    { class: ho.recorded === false ? "ga-handoff ga-busy" : "ga-handoff", role: "status" },
    ...parts.map((p, i) => h("span", { class: i < parts.length - 1 ? "ga-handoff-lead" : undefined, lang: p.lang, text: p.text })),
  );
  // Not passed on, or passed on while nobody could answer (1.0.54): the office's contacts follow, as on the card and at
  // the limit of a wait (one look).
  const href = ho.url ? webUrl(ho.url) : null;
  if (formAfter(ho)) {
    const cards = contactCards(env, ho.url, names, ho.contacts);
    if (cards) box.appendChild(Object.assign(cards, inLang(l)));
    // Named as the contacts at the limit name it: one link, one name.
  } else if (href) box.appendChild(link(t, href, "inline", inLang(l), names.page));
  const { change } = ho;
  if (change) {
    const b = h("button", { class: "ga-btn", type: "button", lang: change.lang, text: change.label });
    b.addEventListener("click", (e) => d.chat.human.offer(e.detail > 0, change));
    box.appendChild(b);
  }
  return box;
}

/**
 * The words of the office's contacts in language `l` (1.0.54): the server's for that language, which name the contact
 * link by the assistant's own text in it (as a run's card does); without them, the widget's texts `t` in it.
 */
const namesIn = (env: Env, t: Strings, l: string): ContactNames =>
  env.cfg?.languages?.[l]?.handoff?.contacts ?? { page: t.contactPage, call: t.contactCall, mail: t.contactMail, newTab: t.newTab };

/** A text's language, and its direction, so it is read and written as such also in a panel in another one. */
const inLang = (l?: string) => ({ lang: l, dir: l && (RTL.has(l) ? "rtl" : "ltr") });

/** A request's notice followed by the leave-a-contact form: not passed on, or passed on while nobody could answer (1.0.54). */
const formAfter = (ho: Handoff | null | undefined) => ho?.recorded === false || ho?.available === false;

/** A link's short text: its site's name (an address of mailto: by itself), breaking over lines only after . @ / and -. */
const site = (href: string) => ((u) => breakable(u.host || u.pathname))(new URL(href));

/**
 * An offer of a person (1.0.47): the question, what happens, Yes and No; Escape is No. A group named by its heading (the
 * question, or that nobody can answer now), so it is read once when it takes the focus (nothing else reads it out). A past
 * offer (answered, or the conversation went on) shows only its heading, as a line. `kept`: what had the focus in it
 * before it was drawn again.
 */
function proposalCard(d: MessageDeps, vm: ViewMessage, kept?: string): HTMLElement {
  const p = vm.proposal!;
  const x = cardTexts(d.env, p.texts);
  if (!x) return h("span");
  // In the card's language, written in its direction also in a panel in another one (an Arabic card on an Italian site),
  // and the widget's own words in it (1.0.54): the answer chosen, and what the request it leads to shows (fetched now).
  const [t, l] = d.env.in(x.lang);
  // While nobody from the team can answer (1.0.54): its heading says so, then the office's contacts (by the server's names
  // in the card's language; an older server's run, the widget's), then leaving the request for the team or going on with
  // the assistant, and under them what leaving it leads to; no question whether to talk to a person.
  const away = x.nobody;
  const cards = away ? contactCards(d.env, undefined, away.contacts ?? namesIn(d.env, t, l)) : null;
  if (cards && l !== x.lang) Object.assign(cards, inLang(l));
  const said = p.said && saidText(t, p.said);
  // Answered or gone by: what the visitor chose, else its heading, as a line. One with the office's contacts keeps them,
  // its heading and its lead, with the answer in place of the buttons (as quick replies do); unless the request was left:
  // its notice has them then.
  if (!p.open && !(cards && p.said !== "l")) return h("div", { class: "ga-system", ...inLang(said ? l : x.lang), text: said || x.question });
  const q = h("p", { class: "ga-propose-q", id: `ga-pq-${vm.key}`, text: x.question });
  // A line of the card, its id by letter `k` (aria-describedby names it).
  const para = (k: string, text: string, cls = "", more = {}) => h("p", { class: "ga-propose-line" + cls, id: `ga-p${k}-${vm.key}`, ...more, text });
  const line = away && !cards ? null : para("l", away ? away.lead : x.line);
  const icon = h("span", { class: "ga-propose-icon", "aria-hidden": "true", html: I.person });
  if (!p.open) return h("div", { class: "ga-propose", ...inLang(x.lang) }, icon, h("div", { class: "ga-propose-body" }, q, line, cards, said ? h("p", { class: "ga-propose-line ga-propose-note", ...inLang(l), text: said }) : null));
  // Nobody can answer, from an older card: that line under the question, in the card's language.
  const back = x.back && !away ? para("b", x.back) : null;
  // The group chosen before is no longer offered (1.0.55): said first, in the widget's words in the card's language.
  const gone = p.gone ? para("g", t.teamGone, "", l !== x.lang ? inLang(l) : {}) : null;
  // What leaving the request leads to, a small note under the buttons (they come first on a small screen): if it is left,
  // the team answers here once someone is there.
  const note = away?.note ? para("n", away.note, " ga-propose-note") : null;
  // While Yes is sent both wait (answerOffer ignores them), still focusable: a disabled button would drop the focus.
  const button = (text: string, k: string, primary?: boolean, marks: (string | false)[] = []) =>
    h("button", { class: primary ? "ga-btn ga-btn-primary" : "ga-btn", type: "button", "aria-disabled": p.busy && "true", "data-k": k }, h("span", { text }), ...marks.flatMap((m) => (m ? [" ", h("small", { text: m })] : [])));
  // With groups (1.0.55): one button per group, the proposed one first and marked, then «not sure» (none), then No. A
  // group nobody of which can answer now says so, the proposed one too, which is then drawn as the others (1.0.56): in the
  // primary colour it looked open, or chosen already.
  const g = x.groups;
  const pick = g ? para("p", g.words.pick, " ga-team-pick") : null;
  const choices = g
    ? [...g.list].sort((a, b) => +(b.id === g.proposed) - +(a.id === g.proposed)).map((team) => {
        const b = button(team.name, `t:${team.id}`, team.open && team.id === g.proposed, [team.id === g.proposed && g.words.suggested, !team.open && g.words.unavailable]);
        b.addEventListener("click", () => d.answer(vm, true, team.id));
        return b;
      })
    : [];
  const yes = button(g ? g.words.any : (away?.leave ?? x.yes), "yes", !g);
  const no = button(away?.stay ?? x.no, "no");
  // Another group than the one named (1.0.56): the card with every group in its place, answered as this one.
  const other = p.texts?.change && button(p.texts.changeLabel!, "o");
  other?.addEventListener("click", () => {
    p.texts = p.texts!.change;
    d.chat.human.offer(p.quiet);
  });
  const described = [gone?.id, line?.id, back?.id, pick?.id, note?.id].filter(Boolean).join(" ");
  const card = h(
    "div",
    { class: `ga-propose${p.quiet ? " ga-quiet" : ""}`, role: "group", tabindex: "-1", ...inLang(x.lang), "aria-labelledby": q.id, "aria-describedby": described || undefined, "data-k": "card" },
    icon,
    h("div", { class: "ga-propose-body" }, q, gone, line, back, cards, pick, h("div", { class: g ? "ga-confirm-row ga-teams" : "ga-confirm-row" }, ...choices, yes, no, other), note),
  );
  yes.addEventListener("click", () => d.answer(vm, true, g ? null : undefined));
  no.addEventListener("click", () => d.answer(vm, false));
  card.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || p.busy) return;
    // No, not closing the chat.
    e.preventDefault();
    e.stopPropagation();
    d.answer(vm, false);
  });
  const again = kept && (kept === "card" ? card : card.querySelector<HTMLElement>(`[data-k="${kept}"]`));
  // Back once the card is in place, before anything else runs (a frame later, a change in between saw no focus to keep).
  if (again) queueMicrotask(() => again.isConnected && again.focus({ preventScroll: true }));
  else if (p.focus)
    // The person button's card, once on screen (not before: the message may be drawn again first).
    requestAnimationFrame(() => {
      if (!card.isConnected || !p.focus) return;
      p.focus = false;
      card.focus({ preventScroll: true });
    });
  return card;
}

/** The leave-a-contact form under a notice or an answer that offers only the office's contacts (null: the widget has it off). */
function appendForm(d: MessageDeps, wrap: HTMLElement, vm: ViewMessage) {
  // A contact left for the open request (1.0.54): known to the newest notice with the form, also after a reload.
  const newest = vm === [...d.chat.messages].reverse().find((m) => m.contacts || formAfter(m.handoff));
  const given = d.chat.human.contactGiven ? newest : undefined;
  // In the request's language (1.0.54), as its notice; at the limit of a wait, the interface's, as its line.
  const [t, lang] = d.env.in(langOf(vm.handoff));
  // To the group chosen on the card that led here (1.0.55), only under a request not passed on (it makes the request):
  // under one passed on, or at its limit, none is sent and the server keeps the request's own group, also after a move.
  const team = vm.handoff?.recorded === false ? vm.handoff.team : undefined;
  const form = contactForm({ env: { ...d.env, t }, lang, client: d.client, chat: d.chat, announce: (text) => d.announce(text), ...(team !== undefined ? { team } : {}) }, vm, given, newest);
  if (form) wrap.appendChild(form);
}

/**
 * The request a notice follows: its own, else the latest before it (1.0.55: the group it was asked for, and that group's
 * contacts while nobody of it could answer).
 */
const requestOf = (d: MessageDeps, vm: ViewMessage): Handoff | null =>
  vm.handoff ?? d.chat.messages.slice(0, d.chat.messages.indexOf(vm)).reverse().find((m) => m.handoff)?.handoff ?? null;

/**
 * The text when nobody joined within the limit, and the office's contacts from the settings (1.0.47), each a button; the
 * chosen group's, when the request `ho` brought them (1.0.55).
 */
function busyBox(env: Env, text: string, ho: Handoff | null): HTMLElement {
  const box = h("div", { class: "ga-handoff ga-busy" }, h("span", { text }));
  const cards = env.cfg?.handoff?.afterWait === "contacts" ? contactCards(env, ho?.contacts && ho.url, undefined, ho?.contacts) : null;
  if (cards) box.appendChild(cards);
  return box;
}

/**
 * The office's contacts from the settings, each a button: its page (`url`, else the settings'), phone, e-mail; null without
 * any. One look wherever they show (a notice, the card while nobody can answer). `names`: in the card's language (1.0.54),
 * else in the interface's. `own`: the chosen group's phone and e-mail (1.0.55), each one it lacks the settings'.
 */
function contactCards(env: Env, url?: string | null, names = namesIn(env, env.t, env.lang), own?: Handoff["contacts"]): HTMLElement | null {
  const ho = env.cfg?.handoff;
  const items: [icon: string, label: string, detail: (Node | string)[], href: string][] = [];
  const page = webUrl(url ?? ho?.url);
  const phone = own?.phone || ho?.phone;
  const email = own?.email || ho?.email;
  // The page by its site's name: a long path would take lines.
  if (page) items.push(["link", names.page, site(page), page]);
  // Phone and e-mail as the server checked them when they were saved.
  if (phone) items.push(["phone", names.call, [phone], `tel:${phone.replace(/[^\d+]/g, "")}`]);
  if (email) items.push(["mail", names.mail, breakable(email), `mailto:${email}`]);
  if (!items.length) return null;
  const list = h("div", { class: "ga-links ga-contacts" });
  for (const [icon, label, detail, href] of items) {
    const a = link({ ...env.t, newTab: names.newTab }, href, "card", { class: "ga-link-card" }, h("span", { class: "ga-link-text" }, h("b", { text: label }), h("span", { class: "ga-link-detail", dir: "ltr" }, ...detail)));
    a.insertAdjacentHTML("afterbegin", LINK_ICONS[icon]!);
    list.appendChild(a);
  }
  return list;
}

/** A step that waits for the visitor's approval: what it will do, Allow and Deny. */
function confirmCard(d: MessageDeps, vm: ViewMessage): HTMLElement {
  const c = vm.confirm!;
  const t = d.env.t;
  const dl = h("dl");
  // Yes and No in the visitor's language; an empty value (an empty list too) as «—», so a field to be emptied shows; a
  // list of plain values as one line, its items apart by «·» (a comma may be inside one); anything else as written.
  const shown = (v: unknown): string =>
    v == null || v === "" || (Array.isArray(v) && !v.length)
      ? "—"
      : typeof v === "boolean"
        ? v ? t.valueYes : t.valueNo
        : typeof v === "string"
          ? v
          : Array.isArray(v) && v.every((x) => !x || typeof x !== "object")
            ? v.map(shown).join(" · ")
            : JSON.stringify(v);
  // Each argument by the title the tool's schema gives it, else by its name.
  const labels = c.labels ?? {};
  for (const [k, v] of Object.entries(c.input).slice(0, 10)) {
    const text = shown(v);
    dl.append(h("dt", { text: Object.prototype.hasOwnProperty.call(labels, k) ? labels[k]! : k }), h("dd", { text: text.length > 200 ? `${text.slice(0, 200)}…` : text }));
  }
  const allow = h("button", { class: "ga-btn ga-btn-primary", type: "button", text: t.allow, disabled: c.busy });
  const deny = h("button", { class: "ga-btn", type: "button", text: t.deny, disabled: c.busy });
  // The card goes away (drawn first with both buttons off), which would drop the focus to the page. It moves on without
  // scrolling the page: to the input box, or after a tap to the answer itself, so a phone opens no keyboard over it and
  // a screen reader keeps its place.
  let touch = false;
  for (const [b, approved] of [[allow, true], [deny, false]] as const) {
    b.addEventListener("pointerdown", (e) => (touch = e.pointerType === "touch" || e.pointerType === "pen"));
    b.addEventListener("keydown", () => (touch = false));
    b.addEventListener("click", () => {
      const answer = b.closest<HTMLElement>(".ga-msg");
      if (!touch) d.focusInput();
      else if (answer) {
        answer.tabIndex = -1;
        answer.addEventListener("blur", () => answer.removeAttribute("tabindex"), { once: true });
        answer.focus({ preventScroll: true });
      }
      void d.chat.decide(vm, approved);
    });
  }
  return h(
    "div",
    { class: "ga-confirm", role: "group", "aria-label": t.approvalNeeded },
    h("p", { text: t.approvalNeeded }),
    h("b", { text: c.title }),
    c.note ? h("p", { text: c.note }) : null,
    dl.childElementCount ? dl : null,
    h("div", { class: "ga-confirm-row" }, allow, deny),
  );
}

/** `source`: the number in the answer's text, which stays while the shown number `n` may change (wordsPlace). */
function citationChip(d: MessageDeps, n: number, c: Citation | undefined, wrap: HTMLElement, source: number): Node | null {
  if (d.env.cfg?.features.sources === false) return document.createTextNode("");
  const label = c ? `${n}: ${c.title}` : String(n);
  const href = c?.url ? safeUrl(c.url) : null;
  if (href) return link(d.env.t, href, "plain", { class: "ga-cite", title: label, "aria-label": label, "data-source": String(source) }, String(n));
  const b = h("button", { class: "ga-cite", type: "button", title: label, "aria-label": label, "data-source": String(source), text: String(n) });
  b.addEventListener("click", () => {
    const target = wrap.querySelector<HTMLElement>(`.ga-source[data-index="${n}"]`);
    if (!target) return;
    target.scrollIntoView({ block: "nearest" });
    target.classList.add("ga-flash");
    setTimeout(() => target.classList.remove("ga-flash"), 1200);
  });
  return b;
}

/**
 * Copy, and the feedback: thumbs (icons) or "Was this answer helpful? Yes / No" (text), with `meta` (the line with the author and the time) in the row that holds the copy button: after the
 * icons, or, with rating as text, at the start of the copy's own part, the copy button at its end.
 */
function actions(d: MessageDeps, vm: ViewMessage, meta: HTMLElement): HTMLElement {
  const { env } = d;
  const t = env.t;
  const asText = env.vars!.feedback === "text";
  const row = h("div", { class: asText ? "ga-actions ga-actions-meta ga-actions-text" : "ga-actions ga-actions-meta" });
  const copy = h("button", { class: "ga-icon-btn ga-copy", type: "button", html: I.copy, "aria-label": t.copy, title: t.copy });
  copy.addEventListener("click", async () => {
    try {
      await copyAnswer(vm.content);
      copy.innerHTML = I.check;
      copy.title = t.copied;
      d.announce(t.copied);
      setTimeout(() => {
        copy.innerHTML = I.copy;
        copy.title = t.copy;
      }, 1500);
    } catch {
      /* clipboard blocked by the host page's permissions policy */
    }
  });
  if (!asText) row.appendChild(copy);
  if (env.cfg?.features.feedback !== false && vm.id) {
    const label = asText ? h("span", { id: `ga-rate-${vm.key}` }) : null;
    const buttons: HTMLButtonElement[] = [];
    // Updated in place (not re-rendered), so keyboard focus stays on the button.
    const sync = () => {
      for (const b of buttons) b.setAttribute("aria-pressed", String(vm.feedback === b.dataset.rating));
      if (label) label.textContent = vm.feedback ? t.feedbackThanks : t.feedbackQuestion;
    };
    const vote = async (rating: "up" | "down") => {
      if (vm.feedback === rating) return;
      const prev = vm.feedback;
      vm.feedback = rating;
      sync();
      try {
        await d.client.feedback(vm.id!, rating);
        d.announce(asText ? t.feedbackThanks : t.thanks);
        // Icons only fill when pressed: a thanks beside them for a few seconds says it was taken (XC-24); read out above.
        if (!asText) {
          row.querySelector(".ga-thanks")?.remove();
          const thanks = h("span", { class: "ga-thanks", "aria-hidden": "true", text: t.thanks });
          buttons[buttons.length - 1]!.after(thanks);
          setTimeout(() => thanks.remove(), THANKS_MS);
        }
        d.ctx.emit("feedback", { conversationId: d.chat.conversationId, messageId: vm.id, rating });
      } catch {
        vm.feedback = prev;
        sync();
      }
    };
    for (const rating of ["up", "down"] as const) {
      const name = rating === "up" ? t.helpful : t.notHelpful;
      const b = asText
        ? h("button", { class: "ga-rate-btn", type: "button", html: I.check }, h("span", { text: rating === "up" ? t.yes : t.no }))
        : h("button", { class: "ga-icon-btn", type: "button", html: rating === "up" ? I.up : I.down, "aria-label": name, title: name });
      b.dataset.rating = rating;
      b.addEventListener("click", () => void vote(rating));
      buttons.push(b);
    }
    sync();
    if (label) row.appendChild(h("div", { class: "ga-rate", role: "group", "aria-labelledby": label.id }, label, ...buttons));
    else row.append(...buttons);
  }
  // Rating as text: the copy button in a part of its own, the line before it; the part goes under the rating when it
  // does not fit beside it (styles.ts).
  if (asText) row.appendChild(h("div", { class: "ga-copy-row" }, meta, copy));
  else row.appendChild(meta);
  return row;
}

/**
 * Copies an answer as text (a table's cells apart by tabs) and, when it holds a table, also as a document's table: pasted
 * into a mail or a document it stays a table (1.0.55). Built as nodes like the answer (never from markup), without its
 * source numbers.
 */
function copyAnswer(md: string): Promise<void> {
  const text = plainText(md, { urls: true });
  if (!holdsTable(md) || typeof ClipboardItem !== "function" || !navigator.clipboard.write) return navigator.clipboard.writeText(text);
  const doc = h("div");
  doc.appendChild(renderMarkdown(md.replace(/[ \t]*\[\d{1,2}\](?!\()/g, ""), { link: () => {} }));
  // The tables' scrolling boxes have names for screen readers only: the copy keeps the tables.
  doc.querySelectorAll(".ga-table").forEach((box) => box.replaceWith(...box.childNodes));
  const blob = (type: string, body: string) => new Blob([body], { type });
  return navigator.clipboard.write([new ClipboardItem({ "text/plain": blob("text/plain", text), "text/html": blob("text/html", doc.innerHTML) })]);
}

/** Thumbnails and file cards on a user message; stored ones are fetched with the session token. */
function imageRow(d: MessageDeps, images: NonNullable<ViewMessage["images"]>): HTMLElement {
  const t = d.env.t;
  const row = h("div", { class: "ga-images" });
  for (const im of images) {
    if (im.file) {
      // A file: downloaded on click (a plain link could not send the session token).
      const card = h("button", { class: "ga-file", type: "button", title: im.name ?? "" }, fileLabel(im.name, im.size ?? im.blob?.size));
      card.addEventListener("click", async () => {
        const url = im.blob ? URL.createObjectURL(im.blob) : im.attachmentId ? await d.chat.attachmentUrl(im.attachmentId) : null;
        if (!url) return d.banner(t.fileUnavailable);
        const a = h("a", { href: url, download: im.name || "file" });
        a.click();
        if (im.blob) setTimeout(() => URL.revokeObjectURL(url), 10_000);
      });
      row.appendChild(card);
      continue;
    }
    const img = h("img", { alt: im.name || t.attachedImage, loading: "lazy" });
    // Opens large inside the chat (1.0.50), not in a new tab.
    const thumb = h("button", { class: "ga-image", type: "button", disabled: true }, img);
    const missing = () => thumb.replaceWith(h("span", { class: "ga-image ga-image-missing", text: t.imageUnavailable }));
    const show = (url: string | null) => {
      if (!url) return missing();
      img.onerror = missing;
      img.src = url;
      thumb.disabled = false;
      thumb.onclick = () => openImage(thumb, url, im.name || t.attachedImage, t);
    };
    if (im.url) show(im.url);
    else if (im.attachmentId) void (d.chat.attachmentUrl(im.attachmentId) ?? Promise.resolve(null)).then(show);
    else show(null);
    row.appendChild(thumb);
  }
  return row;
}

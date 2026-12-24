/**
 * The conversation and its answers: loading it, asking a question and streaming the answer, stopping it,
 * approvals and the page's own tools. No DOM: what the visitor sees goes through ChatView.
 */
import type { ClientToolDef, Conversation, CreateRunResponse, Message, PageContext, PublicWidgetConfig, RunEvent } from "@m-ai-a/protocol";
import { ApiError, errIs, needsSignIn, pause, privacyAckVersion, refused, type Client } from "../client.js";
import { last } from "../compat.js";
import { errorText, firstSentence, maskedData, uploadCode, uploadErrorText } from "../format.js";
import type { Strings } from "../i18n/types.js";
import { plainText } from "../markdown.js";
import { QUESTION_MAX_CHARS, type MountContext, type PageContextInput } from "../shared.js";
import { cardTexts, hoursOf, Human, sameText } from "./human.js";
import { fromMessage, handoffOf, localMessage, quotesOnly, writtenBy, type Handoff, type Part, type PendingFile, type ProposalTexts, type ViewMessage } from "./model.js";

/** What the conversation asks of the UI. */
export interface ChatView {
  /** A message was added at the end of the list; `news`: not the visitor's own doing (MessageView.add). */
  added(vm: ViewMessage, news?: boolean | "kept"): void;
  /** The first `n` messages of the list are new there: read as the visitor scrolled up to them. */
  earlier(n: number): void;
  /** Whether the visitor is at the end of the conversation: nobody reads further up. */
  atEnd(): boolean;
  /** A message was taken out of the list. */
  removed(vm: ViewMessage): void;
  /** A message changed: draw it again. */
  changed(vm: ViewMessage): void;
  /** Show the conversation. */
  showChat(): void;
  /** The conversation is the view on screen. */
  inChat(): boolean;
  /** Where the visitor is now: another number once they opened another view. */
  place(): number;
  /** The conversation is gone: the list of conversations, if on screen, is loaded again. */
  refreshHistory(): void;
  /** An answer started or ended (the send button turns into stop, and back). */
  busy(): void;
  /** Keep the new answer in view while it streams; `itself`: nobody pressed for it now, so only from the end of the conversation. */
  follow(itself?: boolean): void;
  /** A question that went nowhere: back in the input box, before what was typed since (a suggestion's: only if it is empty). */
  restore(text: string): void;
  /** A message the person on the team did not get: back in the input box, likewise. */
  putBack(text: string): void;
  /** Read out by screen readers; parts each in their language. `after`: after what is about to be read out, not in its place. */
  announce(text: string | Part[], after?: boolean): void;
  /** An error above the composer. */
  banner(text: string): void;
  /** The handoff button and the header subtitle. */
  syncHandoff(): void;
  /** Assistant or person answering: placeholder, handoff button, attachments. */
  modeChanged(): void;
  /** A person is asked for here in conversation `id`: its other tabs hear it (1.0.56). */
  asks(id: string | null): void;
  /**
   * The conversation held behind the question whether to continue (putAside) is held no longer: `continued` (loaded
   * again), else left (a new chat, a question that started a new one, another visitor). A loaded conversation's mode
   * comes after this, and the files in the tray wait for it.
   */
  unheld(continued: boolean): void;
  /** The conversation was left; `focus` puts the visitor in the input box. */
  cleared(focus: boolean): void;
  /** The assistant is for signed-in users only and the page identifies nobody: the sign-in screen. */
  signIn(): void;
  /**
   * The widget is paused (the server refused the question): the paused view, or a banner while a person handles the
   * conversation; `keep`: an answer the pause stopped stays on screen, the pause's notice under it.
   */
  paused(keep?: boolean): void;
  /**
   * The settings read again from the server now (else as last known), the view following them: null when the widget is
   * not paused, else what the paused view says ("" when it is not on screen, or its text has the focus). `read`: they
   * are being read already, or just were: not again.
   */
  readPaused(read?: Promise<unknown>): Promise<string | null>;
  /** The paused view is on screen: nothing can be asked. */
  pausedOnScreen(): boolean;
  /** The server took a question: a pause the widget assumed from a refusal or a stopped answer is over. */
  taken(): void;
  /** The privacy notice must be acknowledged before the visitor writes anything (the block above the input box, drawn now). */
  ackNeeded(): boolean;
  /** The visitor acknowledged this version of the notice in this browser, recently enough (`days`: that version's, from the server). */
  ackGiven(version: string, days: number | null | undefined): boolean;
  /** The version of the notice the visitor acknowledged, while the widget asks for one; else null. */
  ackVersion(): string | null;
  /**
   * Asks for the acknowledgement; `details`: the notice the server sent with its refusal; `then`: what the visitor
   * tried to do, done once they acknowledge (the question they sent).
   */
  askAck(details?: unknown, then?: () => void): void;
  /** Sends what the box holds, as the Send button does (nothing when it is empty). */
  sendDraft(): void;
  /** A person on the team wrote, or nobody joined in time (`text`, read out): an unread badge while the panel is closed. */
  unread(text?: string): void;
  /**
   * Files the server did not take: back in the tray with the reason, and the question back in the box.
   * `off`: files cannot be attached in this chat at all.
   */
  filesBack(files: PendingFile[], text: string, off: boolean): void;
  /** The pictures of a question removed unsent, freed unless `files` (sent now) or the tray still use them. */
  free(m: ViewMessage, files: PendingFile[]): void;
}

export interface ChatDeps {
  client: Client;
  /** The host page: events, embed options, registered tools. */
  ctx: Pick<MountContext, "emit" | "options" | "tools">;
  /**
   * The texts in force (read at use time: they change when the config arrives), and how answers are written now; the
   * settings and the language in use, once known; the texts in another language (Env.in).
   */
  env: { t: Strings; answers?: "quotes" | "model"; cfg?: PublicWidgetConfig | null; lang?: string; in?(lang?: string | null): [Strings, string] };
  /** Resolves once the widget's settings are loaded; `fresh`: read again now (not waited for longer than a notice waits). */
  ready(fresh?: boolean): Promise<void>;
  /** While an open decides whether to ask first about a stored conversation (1.0.50): settles once it has decided. */
  deciding?(): Promise<void> | null;
  view: ChatView;
  /** The visitor's language, sent with each question unless the page sets one (default: the browser's). */
  locale?(): string | undefined;
  /** The language the visitor chose in the menu, sent with each question over the page's. */
  chosen?(): string | undefined;
}

/** Longest wait for the answer before a question (one at a time per conversation; a run lasts at most 6 minutes). */
const PREVIOUS_RUN_WAIT_MS = 7 * 60_000;
/** How often an answer this page cannot follow is checked. */
const POLL_MS = 3000;
/** How long earlier messages that could not be read are not asked for again, unless the server says longer. */
export const EARLIER_PAUSE_MS = 5000;
/** How many pages back the messages of another tab are looked for. */
const CATCH_UP_PAGES = 5;
/** How long an answer may show no words before screen readers hear that it is being prepared. */
export const THINKING_SAID_MS = 1500;
/** How long an answer may show no words before the visitor is told that it is still waited for. */
export const SLOW_MS = 15_000;
/** Something else is said by then (a step, an earlier answer): looked at again after this long. */
const SLOW_AGAIN_MS = 5000;
/** What still counts of a stopped answer's events: the steps that were done, and its end. */
const AFTER_STOP = /^(tool\.(started|completed)|handoff\.requested|run\.cancelled)$/;
/** Notices kept per conversation, and conversations kept. */
const NOTES_PER_CONVERSATION = 20;
const NOTES_CONVERSATIONS = 5;
/** How long the browser keeps what it handled of a run (a run lasts at most a few minutes). */
const MARK_MS = 3600_000;
/** Told to the model when the page that asked for a page tool was closed or reloaded before answering (never run twice). */
const PAGE_TOOL_INTERRUPTED = "The page that asked for this tool was closed or reloaded: whether the tool ran is unknown.";

/** Waits for `p`, at most `ms`, or until `signal` aborts. */
const settled = (p: Promise<void>, ms: number, signal: AbortSignal) => Promise.race([p, pause(ms, signal)]);

/** The answer being generated. */
interface Running {
  runId: string | null;
  abort: AbortController;
  vm: ViewMessage;
  cancelTimer?: number;
  /** Resolves when its stream has ended (a few seconds after the answer, with the follow-up questions). */
  ended: Promise<void>;
  /** False once its stream has ended. */
  open: boolean;
  /** The previous run, still open, that this question may wait for. */
  waitingFor: Running | null;
  /** Written where this page cannot follow it (only checked now and then): nothing to stop here. */
  passive?: boolean;
  /** This page holds the run's lock (it answers the page tools). */
  held?: boolean;
  /** Its page tool calls that wait for the lock. */
  calls?: (() => void)[];
}

/** Refused because a person handles the conversation now. */
const toPerson = (err: unknown) => errIs(err, 409) && (err.details as { mode?: string } | null)?.mode === "human";

/**
 * What the server may be answering without this page knowing: a question sent (with `key`) and not answered yet, or a `run`
 * whose stop did not arrive. `over`: stopped, or left behind.
 */
interface Asked {
  conv: string;
  over: () => boolean;
  run?: string;
  key?: string;
}

/** A notice the server does not store (a request for a person, someone joining), kept in the browser. */
interface Note {
  /** The message it follows (null: the start). */
  a: string | null;
  t?: string;
  h?: Handoff;
  /** The handoff belongs to message `a` itself (an assistant's handoff). */
  m?: 1;
  /** The event it comes from: kept once, also when two tabs see it. */
  k?: string;
  /** The office's contacts follow its text (a wait that ended at its limit, 1.0.47). */
  x?: 1;
  /** The texts of message `a`'s offer of a person, from its run (1.0.54): the stored message has none, so a reload keeps the card's language. */
  p?: ProposalTexts;
  /** The team closed the request (1.0.55, views/end.ts). */
  r?: 1;
}

/** An upload refused for a reason that is not the file's: a retry may pass (the network, a busy server). A full storage stays full for a while. */
const retryableUpload = (err: unknown) =>
  uploadCode(err) !== "storage_full" && (!(err instanceof ApiError) || err.status === 0 || err.status === 429 || err.status >= 500 || err.code === "rate_limited");

/** A refused upload: the files go back to the tray. */
export class UploadFailed extends Error {
  constructor(readonly reason: unknown) {
    super("upload failed");
  }
}

export class ChatController {
  conversationId: string | null;
  messages: ViewMessage[] = [];
  running: Running | null = null;
  /** A question is waiting for a conversation load: a second one is not taken meanwhile. */
  sendWaiting = false;
  /** Context from the host page (setContext), sent with each question. */
  context: PageContextInput;
  /** A person on the team: handoff, human mode. */
  readonly human: Human;
  /** Counts conversation loads, so a slower, older one cannot overwrite a newer one. */
  private loadSeq = 0;
  /** The conversation load under way, which a question waits for so it lands after that history. */
  private pendingLoad: Promise<void> | null = null;
  /** Counts resets (a new chat, another identity), so a waiting question or request knows it was left behind. */
  resets = 0;
  /** A new conversation being created, shared by everyone who needs one meanwhile. */
  private creating: { resets: number; id: Promise<string> } | null = null;
  /** Object URLs of stored attachments shown in the current conversation, by attachment id. */
  private readonly imageUrls = new Map<string, Promise<string | null>>();
  /** The page tools this page is running (each ends within its time limit, with a result sent). */
  private pageTools: Promise<unknown> = Promise.resolve();
  /** Resolves when the page is put away (back/forward cache): its run locks are released, and its waits for them end. */
  private gone!: Promise<void>;
  private away!: () => void;
  /** An answer was followed when the page was put away. */
  private following = false;
  /** Questions on their way, and those stopped (or left) meanwhile whose run may go on (see unask). */
  private readonly unsure = new Set<Asked>();
  /** A question shown while it waits for the conversation to load (send): Stop, or leaving the conversation, ends that. */
  private waiting: AbortController | null = null;
  /** The page tool calls this page is running. */
  private readonly mine = new Set<string>();
  /** Aborted when the widget is removed: its page listeners go. */
  private readonly off = new AbortController();

  constructor(
    private readonly d: ChatDeps,
    context: PageContextInput,
  ) {
    this.context = { ...context };
    this.conversationId = d.client.get("conversation");
    this.human = new Human(this, d);
    this.back();
    d.client.sweep("mark:", MARK_MS);
    // Put away in the back/forward cache (or closed: it may still get events for a moment): the other tabs may take
    // over its page tools, so it stops following an answer under way and waits for no lock (see claim). Shown again,
    // it follows that answer as after a reload. A question still being sent, or waiting for the answer before it, goes on.
    const on = { signal: this.off.signal };
    globalThis.addEventListener?.(
      "pagehide",
      () => {
        this.following = !!this.running?.runId;
        if (this.following) this.disconnect();
        this.storedAtHide = this.d.client.get("conversation");
        this.away();
      },
      on,
    );
    globalThis.addEventListener?.(
      "pageshow",
      (e) => {
        if (!(e as PageTransitionEvent).persisted) return;
        this.back();
        const id = this.conversationId;
        if (this.following && id) void this.load(id);
        // Not following: the conversation may have gone on on another page of the site meanwhile (E13). What a reload would
        // show, when this page shows one and sends nothing: the one stored for the site now (the view stays as it is), or
        // the start screen when its own, stored as the page was left, was deleted or left for a new one there.
        else if (id && this.messages.length && !this.held && !this.running && !this.sendWaiting && !this.creating) {
          const stored = this.d.client.get("conversation");
          if (stored) void this.load(stored, () => this.d.view.inChat());
          else if (this.storedAtHide === id) this.reset(false);
        }
        this.following = false;
      },
      on,
    );
    globalThis.addEventListener?.("online", () => this.unaskAll(), on);
  }

  /** The widget was removed. */
  get destroyed(): boolean {
    return this.off.signal.aborted;
  }

  /** The widget is removed: nothing more is followed or listened to. */
  destroy() {
    this.off.abort();
    this.disconnect();
  }

  private back() {
    this.gone = new Promise((r) => (this.away = r));
  }

  /** How long this page holds a run's lock: while it follows the run and a tool it started runs, unless put away. */
  private hold(run: Running) {
    return Promise.race([run.ended.then(() => this.pageTools), this.gone]);
  }

  /**
   * The visitor is waiting for an answer (and can stop it). Once its text is complete the run stays
   * open a few seconds for the follow-up questions; the visitor can already ask the next one.
   */
  get answering(): boolean {
    const r = this.running;
    return !!r && !r.passive && r.vm.status === "streaming";
  }

  /** There is something to stop: an answer, or a question that waits for the conversation to load. */
  get stoppable(): boolean {
    return this.answering || !!this.waiting;
  }

  /** The widget's storage setting applies once the config is loaded: the stored conversation is read again. */
  reread() {
    if (!this.running && !this.messages.length && !this.held) this.conversationId = this.d.client.get("conversation");
  }

  /** The conversation stored for the site when this page was last put away (pagehide): null with storage blocked. */
  private storedAtHide: string | null = null;

  /** The conversation put out of sight by putAside(), until the visitor chooses: its id. */
  private held: string | null = null;
  get isHeld(): boolean {
    return this.held !== null;
  }
  /** Its id, while held. */
  get heldId(): string | null {
    return this.held;
  }
  /** Continue was chosen and its conversation is loading: nothing is sent meanwhile. */
  get continuing(): boolean {
    return this.held !== null && this.pendingLoad !== null;
  }

  /**
   * The stored conversation out of sight until the visitor chooses (1.0.50, theme.resumeConversation "ask"): nothing of it
   * is shown or followed; the browser keeps its id, so a question now starts a new one and load() brings it back. Its id.
   */
  putAside(): string | null {
    const id = this.conversationId;
    this.loadSeq++;
    this.resets++;
    this.waiting?.abort();
    this.disconnect();
    // Held first: the assistant's mode that comes now changes nothing in the tray (see Composer.syncAttach).
    this.held = id;
    this.before = null;
    this.human.reset();
    this.conversationId = null;
    this.messages = [];
    return id;
  }

  /** Another visitor: the stored conversation is not theirs (a load of it under way is dropped). */
  forget() {
    this.loadSeq++;
    this.setConversation(null); // also releases its attachments' object URLs
  }

  /**
   * Load a conversation; `show` false keeps the current view (Home shows it as "continue"),
   * a function decides once the conversation has loaded (the visitor may have moved meanwhile). `still`: the one on screen
   * read again, unasked: asked just before it is drawn anew (false: nothing changes), and nothing is said when it fails.
   */
  load(id: string, show: boolean | (() => boolean) = true, still?: () => boolean): Promise<void> {
    if (this.answering) return Promise.resolve();
    const p = this.fetch(id, show, still);
    this.pendingLoad = p;
    void p.finally(() => {
      if (this.pendingLoad !== p) return;
      this.pendingLoad = null;
      this.free(this.running);
    });
    return p;
  }

  private async fetch(id: string, show: boolean | (() => boolean), still?: () => boolean) {
    const { client, view } = this.d;
    const seq = ++this.loadSeq;
    try {
      // The session first: it may find the conversation kept is someone else's (then it is forgotten).
      await client.canStart();
      if (seq !== this.loadSeq) return;
      let [page, conv] = await Promise.all([client.listMessages(id), client.getConversation(id)]);
      // An answer under way that is not among the messages: its question may have been asked between the two readings, and
      // the answer under way be the one before, whose follow-up questions were still being written.
      if (conv.activeRunId && last(page.items)?.status !== "streaming") {
        page = await client.listMessages(id);
        if (last(page.items)?.role === "user") {
          conv = await client.getConversation(id);
          // Answered meanwhile: read after this.
          this.due ||= !conv.activeRunId;
        }
      }
      if (seq !== this.loadSeq || this.answering || still?.() === false) return; // superseded by a newer load or a new question
      // An answer only checked now and then belongs to the list being replaced.
      if (this.running?.passive) this.disconnect();
      this.setConversation(id);
      this.before = page.nextCursor;
      this.messages = this.withNotes(id, page.items.map(fromMessage));
      this.human.resume(id, conv);
      // The latest answer still being written (e.g. the page was reloaded meanwhile): followed again.
      this.resumeLatest(conv.activeRunId ?? null, (vm) => this.messages.push(vm));
      if (typeof show === "function" ? show() : show) view.showChat();
      this.unaskAll();
    } catch (err) {
      if (seq !== this.loadSeq) return;
      // Slower than a request waits: shown all the same once it is here, if nothing else happened (only kept ready where the visitor opened another view).
      const place = view.place();
      void (err as ApiError).late?.then((came) => came && seq === this.loadSeq && this.load(id, show === true ? () => view.place() === place || view.inChat() : show, still));
      if (errIs(err, 404)) {
        // Gone (deleted, or past the server's retention): nothing on this device leads to it any more. Said when the
        // visitor opened it.
        client.gone(id);
        this.reset(false);
        view.refreshHistory();
        if (show === true) view.banner(this.d.env.t.conversationGone);
      } else if (needsSignIn(err)) view.signIn();
      else if (!still) view.banner(errorText(this.d.env.t, err));
    }
  }

  /** The latest answer still being written is followed; one the server has not begun (`active`: its run), from its first event. */
  private resumeLatest(active: string | null, add: (vm: ViewMessage) => void) {
    let latest = last(this.messages.filter((m) => m.role !== "notice"));
    if (latest?.role === "user" && active) add((latest = localMessage("assistant", "", { status: "streaming" })));
    if (latest?.role !== "assistant" || latest.status !== "streaming") return;
    latest.runId ??= active;
    this.resume(latest);
  }

  /** The message the server has more of this conversation before (null: all of it is here), and whether it is being read. */
  private before: string | null = null;
  private reading = false;
  /** When (ms) they may be asked for again after a read that failed: every scroll near the top asks. */
  private olderFrom = 0;

  /** The messages before those here (1.0.58), as the visitor scrolls up to them; after a read that fails, at a scroll a little later. */
  async older() {
    const { conversationId: id, before } = this;
    if (!id || !before || this.reading || Date.now() < this.olderFrom) return;
    this.reading = true;
    try {
      const page = await this.d.client.listMessages(id, before);
      // Another conversation meanwhile, or this one left.
      if (this.before !== before) return;
      this.before = page.nextCursor;
      const list = this.withNotes(id, page.items.map(fromMessage));
      this.messages.unshift(...list);
      this.human.offers(list);
      this.d.view.earlier(list.length);
    } catch (err) {
      this.olderFrom = Date.now() + Math.max(EARLIER_PAUSE_MS, ((err as ApiError).retryAfter ?? 0) * 1000);
      // Slower than a request waits: shown once it is here.
      void (err as ApiError).late?.then((came) => {
        if (!came || this.before !== before) return;
        this.olderFrom = 0;
        void this.older();
      });
    } finally {
      this.reading = false;
    }
  }

  /**
   * What another tab added to the conversation meanwhile (1.0.58), read when the page is shown again: at its end, moving
   * nothing. Not while something is under way here, a person answers, or the fate of the latest question here is not known.
   * What a person wrote comes with their stream, in its place between its notices; what came after it once they are done
   * (Human.updated). While an answer is followed, a question waits to go or the conversation loads: right after (free).
   */
  async catchUp(): Promise<void> {
    const id = this.conversationId;
    const { env, view } = this.d;
    const say = (n: number) => view.announce(n > 1 ? env.t.newMessages.replace("{n}", `${n}`) : env.t.newMessage);
    const talk = () => this.messages.filter((m) => m.role !== "notice");
    const busy = () => this.running || this.sendWaiting || this.pendingLoad || this.human.mode === "human" || last(talk().filter((m) => m.role === "user"))?.id === null;
    if (this.running || this.sendWaiting || this.pendingLoad) this.due = true;
    if (!id || !talk().length || busy()) return;
    const seq = this.loadSeq;
    const stale = () => seq !== this.loadSeq || id !== this.conversationId || busy();
    // A stream never read here starts from now: it brings nothing of before.
    const told = this.human.at?.c === id;
    let items: Message[] = [];
    let at = -1;
    // Back to what is here already.
    for (let n = 0, cursor: string | null | undefined; at < 0; n++) {
      if (n === CATCH_UP_PAGES || cursor === null) return;
      const page = await this.d.client.listMessages(id, cursor).catch((err: ApiError) => {
        void err.late?.then((came) => came && seq === this.loadSeq && this.catchUp());
        return null;
      });
      // That a person is done is said first.
      await this.human.waitingNotice;
      if (!page || stale()) return;
      items = [...page.items, ...items];
      cursor = page.nextCursor;
      const here = new Set(talk().map((m) => m.id));
      at = items.map((m) => here.has(m.id)).lastIndexOf(true);
    }
    // Asked in another tab before a person wrote, whose words came first, with their stream: read again as a reload does. Not
    // while the visitor reads further up, who would be moved: the next time.
    const missed = items.filter((m, i) => i < at && !talk().some((x) => x.id === m.id));
    // Said once it is there.
    if (missed.some((m) => m.role === "user") && view.atEnd())
      return this.load(id, () => view.inChat(), () => {
        if (view.atEnd()) queueMicrotask(() => say(missed.length));
        return view.atEnd();
      });
    // An answer given up here (its stream was lost, a phone asleep) that the server has: that one, in its place.
    const given = last(talk())!;
    const theirs = given.status === "failed" && items.find((m, i) => m.role === "assistant" && (given.id ? m.id === given.id : i > 0 && items[i - 1]!.id === talk().slice(-2)[0]!.id));
    if (theirs && theirs.status !== "failed") {
      Object.assign(given, { retryText: undefined, retryKey: undefined, retryFiles: undefined, tools: [] }, fromMessage(theirs), { key: given.key });
      this.human.offers([given]);
      view.changed(given);
      if (given.status === "complete") this.answered(given);
    }
    const added = items.slice(at + 1);
    if (told && added.some((m) => m.author)) return;
    // An answer to a question that has one here is that one (stopped or failed before its id was known).
    if (last(talk())?.role !== "user") while (added[0]?.role === "assistant" && !added[0].author) added.shift();
    for (const m of added) {
      const vm = fromMessage(m);
      this.append(vm, undefined, "kept");
      this.human.offers([vm]);
      if (vm.proposal?.open) view.changed(vm);
    }
    if (added.length) say(added.length);
    const latest = last(talk())!;
    let active: string | null = null;
    if (latest.role === "user") {
      // Its answer has not begun, or its run ended without one.
      active = (await this.d.client.getConversation(id).catch(() => null))?.activeRunId ?? null;
      if (stale() || last(talk()) !== latest) return;
      // Asked in another tab since the messages were read (that question is not here yet, and comes first), or answered.
      const now = await this.d.client.listMessages(id).catch(() => null);
      if (!now || stale() || last(talk()) !== latest) return;
      if (!talk().some((m) => m.id === last(now.items)?.id)) return this.catchUp();
    }
    this.resumeLatest(active, (vm) => this.append(vm, undefined, "kept"));
  }

  /** What another tab added was to be read (catchUp) while an answer was followed here, or the conversation loaded. */
  private due = false;
  /** That has ended; `next`: the answer followed now, if any. */
  private free(next: Running | null) {
    this.running = next;
    if (next || !this.due) return;
    this.due = false;
    void this.catchUp();
  }

  /**
   * What is typed in the contact form of conversation `id`, under its notice `vm` (1.0.58): in this page's memory only,
   * for the form drawn again when the conversation comes back (setConversation).
   */
  contactDraft: { id: string; vm: ViewMessage; typed: string[] } | null = null;

  setConversation(id: string | null) {
    // Another conversation, or none and no way back to it (New conversation, No, a deletion, another visitor): gone.
    if (this.contactDraft?.id !== (id ?? this.d.client.previous)) this.contactDraft = null;
    const held = this.held;
    this.held = null;
    if (id !== this.conversationId) {
      this.before = null;
      for (const u of this.imageUrls.values()) void u.then((x) => x && URL.revokeObjectURL(x));
      this.imageUrls.clear();
      // What another tab said was of the one left: the server says how this one stands.
      this.human.elsewhere = null;
    }
    this.conversationId = id;
    this.d.client.set("conversation", id);
    // Loaded or created here: followed while the visitor looks at it.
    if (id && this.human.looking) this.human.follow(id);
    if (held !== null) this.d.view.unheld(id === held);
  }

  /** The conversation just created is the one here, followed from its start: nothing is missed, however late its stream opens. */
  private begin(id: string) {
    this.human.at = { c: id, e: "0" };
    this.setConversation(id);
  }

  /**
   * The current conversation's id, created when there is none yet. A question and a handoff asked
   * at the same time get the same one; a failed creation is not kept, so the next try starts again.
   */
  async ensureConversation(): Promise<string> {
    // The session first: it may find the conversation kept is someone else's (then it is forgotten).
    await this.d.client.canStart();
    if (this.conversationId) {
      // Also one whose load failed: followed while the visitor looks at it.
      if (this.human.looking) this.human.follow(this.conversationId);
      return this.conversationId;
    }
    const resets = this.resets;
    if (this.creating?.resets !== resets) {
      const id = this.created().then((c) => {
        // Not attached to a new chat started meanwhile, nor in the place of a conversation opened, or being opened, meanwhile.
        if (this.resets === resets && !this.conversationId && !this.pendingLoad) this.begin(c.id);
        return c.id;
      });
      const done = () => {
        if (this.creating?.id === id) this.creating = null;
      };
      id.then(done, done);
      this.creating = { resets, id };
    }
    return this.creating.id;
  }

  /** A stored attachment of this conversation as an object URL (fetched with the session token; a failure is tried again next time). */
  attachmentUrl(id: string): Promise<string | null> | null {
    if (!this.conversationId) return null;
    let p = this.imageUrls.get(id);
    if (!p) {
      p = this.d.client
        .attachmentBlob(this.conversationId, id)
        .then((b) => URL.createObjectURL(b))
        .catch(() => {
          this.imageUrls.delete(id);
          return null;
        });
      this.imageUrls.set(id, p);
    }
    return p;
  }

  /** Leaves the conversation for a new, empty one. */
  reset(focus = true) {
    this.loadSeq++; // a load still under way belongs to the conversation being left
    this.resets++;
    this.waiting?.abort();
    this.disconnect();
    const had = this.conversationId !== null || this.messages.length > 0;
    this.human.reset();
    this.setConversation(null);
    this.messages = [];
    this.d.view.cleared(focus);
    if (had) this.d.ctx.emit("reset");
  }

  /** Stops listening to the runs under way (the conversation is left, or the widget removed). */
  disconnect() {
    this.running?.waitingFor?.abort.abort();
    this.running?.abort.abort();
    this.running = null;
  }

  /**
   * A message at the end (the one before it loses its follow-up questions; an offer of a person open before a question or
   * an answer closes, but for the person button's card when another tab's message comes). Notices are kept in the browser
   * (`key`: see Note.k), but for the person button's own card. `news`: see ChatView.added.
   */
  append(vm: ViewMessage, key?: string, news?: boolean | "kept") {
    const prev = last(this.messages);
    if (vm.role === "notice" && !vm.proposal) this.keepNote({ a: this.anchor(), t: vm.content || undefined, h: vm.handoff ?? undefined, k: key, x: vm.contacts ? 1 : undefined, r: vm.resolved ? 1 : undefined });
    if (vm.role !== "notice") this.human.closeOffers(news === "kept");
    this.messages.push(vm);
    if (prev?.suggestions.length) this.d.view.changed(prev);
    this.d.view.added(vm, news);
  }

  remove(vm: ViewMessage) {
    this.messages = this.messages.filter((m) => m !== vm);
    this.d.view.removed(vm);
  }

  /**
   * Asks again after a failed answer: the failed one goes away once the question goes; its question's files go again too.
   * `itself`: nobody pressed (the server was slow): the answer comes where the failed one stands, and moves no reader.
   */
  retry(vm: ViewMessage, itself = false) {
    // One question at a time.
    if (!this.answering && !this.sendWaiting) void this.send(vm.retryText!, vm, vm.retryFiles ?? [], itself);
  }

  /** Conversations told of the visitor's acknowledgement of the privacy notice by this page, with its version. */
  private readonly acked = new Map<string, string>();

  /** A new conversation, with the visitor's acknowledgement of the privacy notice when they gave one (then it holds it already). */
  private async created(): Promise<Conversation> {
    const ack = this.d.view.ackVersion();
    const c = await this.d.client.createConversation(ack);
    if (ack && c.privacyAcknowledgedAt) this.acked.set(c.id, ack);
    return c;
  }

  /**
   * Sends what the visitor wrote (a question, a request for a person, a message to them) to a conversation that holds
   * their acknowledgement of the privacy notice: the one given in this browser goes first, once per conversation from
   * this page, and again when the server asks for one this browser gave (a config read before a change).
   */
  async withAck<T>(conv: string, send: () => Promise<T>): Promise<T> {
    const { client, view } = this.d;
    const tell = async (v: string | null) => {
      if (!v || this.acked.get(conv) === v) return;
      await client.privacyAck(conv, v);
      this.acked.set(conv, v);
    };
    try {
      // Refused too when the notice changed meanwhile: then the newer one may be given already (another tab).
      await tell(view.ackVersion());
      return await send();
    } catch (err) {
      const v = privacyAckVersion(err);
      // Given here recently enough by the server's days (a config read earlier may have none, or others).
      if (!v || !view.ackGiven(v, ((err as ApiError).details as { reaskDays?: number | null }).reaskDays)) throw err;
      this.acked.delete(conv);
      await tell(v);
      return send();
    }
  }

  /** The server refused because the privacy notice is not acknowledged: its notice is shown. */
  ackRefused(err: unknown): boolean {
    const refused = privacyAckVersion(err) !== null;
    if (refused) this.d.view.askAck((err as ApiError).details);
    return refused;
  }

  /**
   * A file picked in the tray is uploaded at once, with its progress, when nothing has to come first (the privacy notice
   * acknowledged, the widget running): the visitor sees a refusal before sending and can retry it or remove the file.
   * Otherwise it is uploaded when the question is sent, as before. `changed`: the tray shows its new state.
   */
  preupload(p: PendingFile, changed: () => void): void {
    const { client, env, view } = this.d;
    if (view.ackNeeded() || view.pausedOnScreen() || p.uploading) return;
    const abort = new AbortController();
    p.abort = abort;
    p.state = "uploading";
    p.progress = 0;
    p.error = undefined;
    changed();
    const gen = this.resets;
    /** The file's state once this upload is over. */
    const upload = async (): Promise<Pick<PendingFile, "state" | "error" | "retryable">> => {
      let conv: string;
      try {
        await this.d.ready();
        // Held behind the question whether to continue (a retry there): to that conversation, which Continue brings
        // back; none is started behind the question. The session first, as for any other.
        const held = this.held;
        if (held) await client.canStart();
        conv = held && this.held === held ? held : await this.ensureConversation();
      } catch {
        // No conversation now (paused, offline, signed out): the file waits and goes with the question, which says why.
        return {};
      }
      // Another conversation opened meanwhile: the file goes there, with the question.
      if (abort.signal.aborted || this.resets !== gen || (conv !== this.conversationId && conv !== this.held)) return {};
      try {
        const att = await this.withAck(conv, () =>
          client.uploadAttachment(conv, p.blob, p.name, {
            signal: abort.signal,
            onProgress: (f) => {
              p.progress = f;
              changed();
            },
          }),
        );
        // Removed while it was on its way: the stored copy goes too (unsent uploads are purged anyway after a day).
        if (abort.signal.aborted) {
          void client.deleteAttachment(conv, att.id).catch(() => {});
          return {};
        }
        p.uploaded = { conversationId: conv, id: att.id };
        return { state: "ready" };
      } catch (err) {
        // Something to do first (sign in, the notice, a pause): the file waits and goes with the question, which shows it.
        if (abort.signal.aborted || needsSignIn(err) || privacyAckVersion(err) !== null || errIs(err, "widget_paused")) return {};
        return { state: "failed", error: uploadErrorText(env.t, err, p.image), retryable: retryableUpload(err) };
      }
    };
    p.uploading = upload().then((r) => {
      Object.assign(p, { state: undefined, error: undefined, retryable: undefined }, r);
      p.uploading = undefined;
      p.abort = undefined;
      if (!abort.signal.aborted) changed();
    });
  }

  /** A picked file removed from the tray: its upload stops, or its stored copy goes (best effort). */
  unupload(p: PendingFile): void {
    p.abort?.abort();
    if (p.uploaded) void this.d.client.deleteAttachment(p.uploaded.conversationId, p.uploaded.id).catch(() => {});
    p.uploaded = undefined;
  }

  /** Uploads the files not on the server for `conv` yet (waiting for those on their way); a refusal keeps them for the tray. */
  async uploadFiles(conv: string, files: PendingFile[]): Promise<string[]> {
    const { client, env } = this.d;
    const ids: string[] = [];
    for (const p of files) {
      if (p.uploading) await p.uploading;
      if (p.uploaded?.conversationId !== conv) {
        // Uploaded to a conversation left since (another one opened): that copy goes.
        if (p.uploaded) void client.deleteAttachment(p.uploaded.conversationId, p.uploaded.id).catch(() => {});
        p.uploaded = undefined;
        try {
          p.uploaded = { conversationId: conv, id: (await client.uploadAttachment(conv, p.blob, p.name)).id };
          p.error = undefined;
          p.state = "ready";
        } catch (err) {
          // The conversation is gone, the visitor must sign in, or acknowledge the privacy notice first (the file
          // waits in the tray meanwhile): handled like any other request.
          if (needsSignIn(err) || errIs(err, 404) || privacyAckVersion(err) !== null) throw err;
          p.error = uploadErrorText(env.t, err, p.image);
          p.state = "failed";
          p.retryable = retryableUpload(err);
          throw new UploadFailed(err);
        }
      }
      ids.push(p.uploaded.id);
    }
    return ids;
  }

  /** How a question shows the files sent with it. */
  shownFiles(files: PendingFile[]): NonNullable<ViewMessage["images"]> {
    return files.map((p) => (p.image ? { url: p.url ?? undefined, name: p.name } : { blob: p.blob, name: p.name, file: true, size: p.blob.size }));
  }

  /** Asks a question (or, while a person handles the conversation, sends them a message). `retried`: the failed answer asked again (`itself`: see retry). */
  async send(text: string, retried: ViewMessage | false = false, files: PendingFile[] = [], itself = false): Promise<void> {
    if (this.answering || this.sendWaiting || this.d.view.pausedOnScreen()) return;
    // An answer being read aloud stops: the visitor has moved on (access.ts; no window where the chat runs without a page).
    if (!itself) globalThis.window?.__mAiAAccess?.stop();
    // Asked while the open decides whether to ask first (1.0.50): it waits, so nothing goes to a conversation the
    // visitor is asked about; asked, the question starts a new one, as a question instead of an answer does.
    const deciding = this.d.deciding?.();
    if (deciding) {
      this.sendWaiting = true;
      try {
        await deciding;
      } finally {
        this.sendWaiting = false;
      }
      if (this.answering || this.d.view.pausedOnScreen()) return;
    }
    const { client, ctx, env, view } = this.d;
    let since: number | undefined;
    // A question asked while the conversation is still loading waits for it, so it shows after
    // the history it continues; anything loading after that is then out of date.
    if (this.pendingLoad) {
      // Held behind the question: Continue loads that one, the same conversation.
      const conversation = this.conversationId ?? this.held;
      const resets = this.resets;
      // Shown meanwhile, and can be stopped; under the history once that is here.
      const shown = this.held || retried ? [] : [localMessage("user", text, files.length ? { images: this.shownFiles(files) } : undefined), localMessage("assistant", "", { status: "streaming", phase: "searching" })];
      const wait = new AbortController();
      if (shown.length) {
        since = Date.now();
        this.waiting = wait;
        if (!view.inChat()) view.showChat();
        for (const m of shown) this.append(m);
        view.follow();
        view.busy();
      }
      const said = shown[1] && this.awaited(shown[1], () => this.waiting === wait);
      this.sendWaiting = true;
      try {
        await Promise.race([this.pendingLoad, new Promise((r) => wait.signal.addEventListener("abort", r, { once: true }))]);
      } finally {
        this.sendWaiting = false;
        said?.();
        if (this.waiting === wait) this.waiting = null;
        for (const m of shown) if (this.messages.includes(m)) this.remove(m);
        if (shown.length) view.busy();
      }
      if (this.answering || wait.signal.aborted || this.resets !== resets || this.held || (this.conversationId !== conversation && this.conversationId)) {
        // The visitor stopped the question or left that conversation meanwhile (a new chat, another one, another identity
        // from the page), or it is still held (Continue failed to load it), or an answer is being written in it: the
        // question goes nowhere else; it is put back, with its files, to send again. A conversation found to be someone
        // else's (see forget) is left for a new one, with the question.
        if (!retried) void (files.length ? view.filesBack(files, text, false) : view.restore(text));
        return;
      }
      view.showChat();
    }
    this.loadSeq++;
    if (!view.inChat()) view.showChat();
    const content = text.slice(0, QUESTION_MAX_CHARS);
    /** Nothing was sent: the files back in the tray, the question back in the box. */
    const back = () => (files.length ? view.filesBack(files, content, false) : view.restore(content));
    if (view.ackNeeded()) {
      // Nothing is sent before the visitor acknowledges the privacy notice, to the assistant or to a person: it waits in
      // the box, or a failed answer asked again stays, with its Retry button; acknowledged, it goes (what the box then
      // holds: the visitor may have changed it).
      if (!retried) back();
      view.askAck(undefined, retried ? () => void this.send(content, retried, files) : () => view.sendDraft());
      return;
    }
    // Failed with its outcome unknown (nothing answered), a question goes again as the same one: never answered twice.
    const key = (retried && retried.retryKey) || client.newIdempotencyKey();
    if (retried && !itself) this.remove(retried);
    // A question not sent because of a pause gives way to this one (its text was put back in the box for it): its
    // pictures are freed unless they go again now, or wait in the tray.
    for (const m of this.messages)
      if (m.unsent) {
        this.remove(m);
        view.free(m, files);
      }
    if (this.human.mode === "human" && this.conversationId) return this.human.sendToPerson(content, files);
    const user = localMessage("user", content, files.length ? { images: this.shownFiles(files) } : undefined);
    // A failed answer asked again: its question is shown already.
    const before = itself ? this.messages[this.messages.length - 2] : last(this.messages);
    const shown = retried && before?.role === "user" && sameText(before.content, content) ? before : user;
    if (shown === user) this.append(user);
    let vm = localMessage("assistant", "", { status: "streaming", phase: "searching" });
    if (retried && itself) {
      vm = Object.assign(retried, { retryText: undefined, retryKey: undefined, retryFiles: undefined, slow: false }, vm, { key: retried.key });
      view.changed(vm);
    } else this.append(vm);
    // The previous answer is complete, but its run may still be sending the follow-up questions.
    const waitingFor = this.running?.open ? this.running : null;
    const abort = new AbortController();
    let end!: () => void;
    const run: Running = { runId: null, abort, vm, ended: new Promise<void>((r) => (end = r)), open: true, waitingFor };
    this.running = run;
    // When this question ends, a previous run still open is again the one under way.
    const handBack = () => (waitingFor?.open ? waitingFor : null);
    // A reset meanwhile (new chat, another identity) leaves this question behind: it then touches nothing.
    const gen = this.resets;
    const left = () => this.resets !== gen;
    view.follow(itself);
    view.busy();
    const said = this.awaited(vm, () => !left() && this.running === run, since);

    /** Stopped, or left behind: it then touches nothing more. */
    const over = () => left() || abort.signal.aborted;
    /** Up to the server's answer to the question; "person": one handles the conversation now; null: over before it was sent. */
    const begin = async (): Promise<CreateRunResponse | "person" | null> => {
      await this.d.ready();
      if (over()) return null;
      let conversationId = await this.ensureConversation();
      if (over()) return null;
      /**
       * Asks; while another answer is being written in this conversation (one at a time on the server), waits
       * for it and asks again. Its follow-up questions do not hold the question back where the server allows.
       */
      const ask = async (conv: string, attachmentIds: string[]) => {
        const until = Date.now() + PREVIOUS_RUN_WAIT_MS;
        const q: Asked = { conv, over, key };
        for (let previous = waitingFor; ; previous = null) {
          this.unsure.add(q);
          try {
            const r = await client.createRun(conv, content, this.pageContext(), key, this.toolDefs(), attachmentIds, abort.signal);
            this.unsure.delete(q);
            return r;
          } catch (err) {
            // Stopped before the server said whether it has it: looked for there, so its answer is stopped too, also when
            // it comes after all.
            if (over() && !refused(err)) {
              void this.unask(q);
              void (err as ApiError).late?.then((r) => r && this.cancel((r as CreateRunResponse).run.id, conv));
            } else this.unsure.delete(q);
            if (over()) return null;
            if (!errIs(err, 409) || toPerson(err) || Date.now() > until) throw err;
            // It may be a question stopped before that holds the conversation.
            let ended = false;
            for (const x of this.unsure) if (x.conv === conv && x.over()) ended = (await this.unask(x)) || ended;
            if (ended && !over()) continue;
            await this.answerWritten(conv, previous, vm, abort.signal, until);
            if (over()) return null;
            vm.phase = "searching";
            view.changed(vm);
          }
        }
      };
      /** Asks in `conv`, with the visitor's acknowledgement of the privacy notice (nothing, once left or stopped). */
      const asked = (conv: string) => this.withAck(conv, async () => {
        const ids = over() ? [] : await this.uploadFiles(conv, files);
        return over() ? null : ask(conv, ids);
      });
      try {
        return await asked(conversationId);
      } catch (err) {
        if (over() || err instanceof UploadFailed) throw err;
        if (toPerson(err)) {
          // A person took over in the meantime: deliver the message to them instead.
          const conv = await client.getConversation(conversationId);
          if (over()) return null;
          this.running = handBack();
          this.remove(shown);
          this.remove(vm);
          view.busy();
          this.human.setMode("human", conv.agentName ?? null, true);
          this.human.follow(conversationId);
          return "person";
        }
        if (!errIs(err, 404)) throw err;
        // Conversation was deleted elsewhere: start a new one transparently.
        conversationId = (await this.created()).id;
        if (over()) return null;
        this.begin(conversationId);
        return asked(conversationId);
      }
    };

    try {
      // A stop ends the wait at once, whatever is on its way; that goes on by itself, and a run it brings is stopped on
      // the server too, best effort, so nothing answers later and the next question is taken.
      const starting = begin().then((r) => {
        if (!r || r === "person" || !over()) return r;
        void this.cancel(r.run.id, r.run.conversationId);
        return null;
      });
      const created = await Promise.race([starting, new Promise<null>((r) => abort.signal.addEventListener("abort", () => r(null), { once: true }))]);
      if (created === "person") return this.human.sendToPerson(content, files);
      if (!created) {
        if (!left()) this.ended(vm);
        return;
      }
      // Sent with the question: a retry uploads them again.
      for (const p of files) p.uploaded = undefined;
      if (created.userMessage.content !== shown.content) {
        // The server masked personal data: show what was actually stored.
        shown.content = created.userMessage.content;
        view.changed(shown);
      }
      shown.id = created.userMessage.id;
      run.runId = created.run.id;
      // Taken, so not paused (now): what an earlier pause left under a stopped answer goes.
      for (const m of this.messages)
        if (m.paused) {
          m.paused = false;
          view.changed(m);
        }
      view.taken();
      // This page asked: it runs the run's page tools once it holds the run's lock (at once, unless another tab took
      // over while this page was put away), and holds it while it follows the run and while a tool it started still
      // runs (also after the visitor left the conversation). Without Web Locks (or refused) it runs them at once.
      run.held = !navigator.locks;
      this.claim(run, run.runId, true);
      // Paused after the question was taken: stopped before its next model call or tool.
      let paused = false;
      await client.streamRun(
        created.run.id,
        (e) => {
          if (e.type === "run.cancelled" && e.data.reason === "widget_paused" && vm.status !== "complete") paused = true;
          this.onEvent(vm, e, false, run);
        },
        abort.signal,
        (lost) => this.connection(vm, lost),
      );
      if (paused && !left()) {
        // Something shown for it (text, a step done): the exchange stays, stopped, the pause's notice under it. Nothing: the
        // question stays (the server has it), without an answer; it (and its files) also wait in the box, behind the paused
        // view, to be asked again once the widget runs again.
        if (vm.content || vm.tools.some((x) => x.state !== "stopped")) {
          vm.paused = true;
          view.paused(true);
          return;
        }
        this.remove(vm);
        back();
        view.paused();
        return;
      }
      if (abort.signal.aborted && vm.status === "streaming") vm.status = "cancelled";
    } catch (err) {
      if (left()) return; // nothing to report for a question left behind
      // The answer arrived (a later error only costs the follow-up questions), or the visitor stopped it.
      if (vm.status !== "streaming") return;
      if (this.ackRefused(err)) {
        // Nothing was asked: the notice (new, or never acknowledged here) is shown, the question waits in the box.
        this.remove(user);
        this.remove(vm);
        back();
        return;
      }
      if (needsSignIn(err)) {
        // Nothing was asked: the question waits in the box, behind the sign-in screen.
        this.remove(user);
        this.remove(vm);
        view.restore(content);
        view.signIn();
        return;
      }
      if (errIs(err, "widget_paused")) {
        // Nothing was asked: the question stays in view (also a failed one asked again, unless the server has it), marked
        // as not sent; it (and its files) wait in the box, behind the paused view, to be sent once the widget runs again.
        this.remove(vm);
        if (this.messages.includes(shown) && !shown.id) {
          shown.unsent = true;
          view.changed(shown);
        }
        back();
        view.paused();
        return;
      }
      if (err instanceof UploadFailed) {
        // Nothing was asked: the files go back to the tray with the reason, the question back to the box.
        const code = uploadCode(err.reason);
        this.remove(user);
        this.remove(vm);
        view.filesBack(files, content, code === "files_unavailable");
        ctx.emit("error", { code: code ?? "unknown", message: files.find((p) => p.error)?.error ?? env.t.errorGeneric });
        return;
      }
      vm.status = "failed";
      vm.phase = null;
      vm.retryText = content;
      vm.retryKey = key;
      vm.error = errorText(env.t, err, !!content);
      // The server is slower than a request waits, and answers after all: the question goes on by itself, unless the
      // visitor did something else.
      void (err as ApiError).late?.then((came) => came && vm.status === "failed" && last(this.messages) === vm && view.inChat() && this.retry(vm, this.messages[this.messages.length - 2]?.role === "user"));
      if (files.length) vm.retryFiles = files;
      ctx.emit("error", {
        code: err instanceof ApiError ? err.code : "unknown",
        message: vm.error,
        ...(err instanceof ApiError && err.requestId ? { requestId: err.requestId } : {}),
      });
    } finally {
      said();
      run.open = false;
      end();
      if (run.cancelTimer) clearTimeout(run.cancelTimer);
      if (this.running === run) this.free(handBack());
      if (!left()) {
        if (vm.status === "streaming") vm.status = "failed";
        vm.offline = false;
        view.changed(vm);
        view.busy();
      }
    }
  }

  /**
   * While the words of `vm` are waited for (and `live`): screen readers hear once, after a moment, that the answer is on
   * its way (the list is not read out while it changes; the answer is, once complete), and after SLOW_MS the visitor reads
   * that it is still waited for. Not while a step is under way: it says what is done; looked at again a little later.
   * `from`: since when the question shows, each is said once in that time. Ended by the function returned.
   */
  private awaited(vm: ViewMessage, live: () => boolean, from = Date.now()): () => void {
    const { env, view } = this.d;
    const none = () => live() && vm.status === "streaming" && !vm.content;
    const waited = Date.now() - from;
    const said = setTimeout(() => {
      if (waited < THINKING_SAID_MS && none() && !vm.confirm) view.announce(vm.phase === "queued" ? env.t.waitingPrevious : env.t.thinking);
    }, THINKING_SAID_MS - waited);
    const look = () => {
      if (!none()) return;
      const step = vm.tools.some((x) => x.state === "running" || x.state === "waiting");
      if (step || (vm.phase !== "searching" && vm.phase !== "thinking")) return void (slow = setTimeout(look, SLOW_AGAIN_MS));
      vm.slow = true;
      view.changed(vm);
      if (waited < SLOW_MS) view.announce(env.t.stillWaiting);
    };
    let slow = setTimeout(look, SLOW_MS - waited);
    return () => {
      clearTimeout(said);
      clearTimeout(slow);
    };
  }

  /** The server is told to stop a run of conversation `conv` (true); one it was not told of is looked at again (unaskAll). */
  private async cancel(run: string, conv: string): Promise<boolean> {
    try {
      await this.d.client.cancelRun(run);
      return true;
    } catch (err) {
      if (!refused(err)) this.unsure.add({ conv, run, over: () => true });
      return false;
    }
  }

  /**
   * A question stopped (or left) while nothing answered it: if the server has it after all, its run is ended, and so is
   * one whose stop did not arrive. True once ended; else, unless refused, looked at again (unaskAll, or when the next
   * question finds the conversation taken): it may not be there yet.
   */
  private async unask(q: Asked): Promise<boolean> {
    const { client } = this.d;
    try {
      if (q.run) await client.cancelRun(q.run);
      else if (!(await client.stopAsked(q.key!))) return false;
      return this.unsure.delete(q);
    } catch (err) {
      if (refused(err) && (err as ApiError).status !== 429) this.unsure.delete(q);
      return false;
    }
  }

  /** The network is back, or a conversation is loaded: what was stopped without the server knowing is stopped there. */
  private unaskAll() {
    for (const q of this.unsure) if (q.over()) void this.unask(q);
  }

  /**
   * Waits until the answer being written in the conversation has ended: this page's previous run when
   * it is the one, else by checking the conversation now and then (another tab, or before a reload).
   */
  private async answerWritten(conv: string, previous: Running | null, vm: ViewMessage, signal: AbortSignal, until: number) {
    // This page's previous answer, still sending its follow-up questions: a few seconds.
    if (previous?.open && !previous.passive) return settled(previous.ended, until - Date.now(), signal);
    vm.phase = "queued";
    this.d.view.changed(vm);
    while (!signal.aborted && Date.now() < until) {
      // An answer this page only checks now and then ends on its own; else the conversation is checked.
      if (previous?.open) await settled(previous.ended, until - Date.now(), signal);
      else await pause(POLL_MS, signal);
      if (signal.aborted) return;
      try {
        if (!(await this.d.client.listMessages(conv)).items.some((m) => m.status === "streaming")) return;
      } catch (err) {
        if (needsSignIn(err) || errIs(err, 404)) throw err;
      }
    }
  }

  /**
   * Follows again an answer that was still being written when the conversation loaded (e.g. after a reload):
   * its stream when the server says which run writes it, else by checking the conversation until it ends.
   * Meanwhile a new question waits for it.
   */
  private resume(vm: ViewMessage) {
    const { client, view } = this.d;
    const abort = new AbortController();
    let end!: () => void;
    const run: Running = { runId: vm.runId ?? null, abort, vm, ended: new Promise<void>((r) => (end = r)), open: true, waitingFor: null, passive: !vm.runId };
    this.running = run;
    const conv = this.conversationId!;
    const gen = this.resets;
    const left = () => this.resets !== gen || this.conversationId !== conv;
    vm.phase = run.passive ? "elsewhere" : vm.content ? null : "searching";
    void (async () => {
      try {
        if (run.runId) {
          // The stream starts again from the first event: the text is written again from the start.
          // Events this browser already handled only rebuild the answer (no host events or read-outs).
          const seen = this.seen(run.runId);
          let first = true;
          let paused = false;
          try {
            await client.streamRun(
              run.runId,
              (e) => {
                if (first) Object.assign(vm, { content: "", tools: [] });
                first = false;
                if (e.type === "run.cancelled" && e.data.reason === "widget_paused" && vm.status !== "complete") paused = true;
                this.onEvent(vm, e, e.seq <= seen, run);
              },
              abort.signal,
              (lost) => this.connection(vm, lost),
            );
            // Stopped by a pause: the answer stays, stopped, the pause's notice under it (asked before the reload, the
            // question is not put back in the box).
            if (paused && !left()) {
              vm.paused = true;
              view.paused(true);
            }
            return;
          } catch (err) {
            // A run this session cannot follow: checked like an answer written elsewhere.
            if (!(err instanceof ApiError && err.status >= 400 && err.status < 500) || needsSignIn(err) || left()) throw err;
            run.passive = true;
            vm.phase = "elsewhere";
            view.changed(vm);
            view.busy();
          }
        }
        await this.poll(vm, conv, abort.signal);
      } catch (err) {
        if (left() || abort.signal.aborted || vm.status === "complete") return;
        if (needsSignIn(err)) return view.signIn();
        vm.status = "failed";
        vm.phase = null;
        vm.retryText = this.precedingUserText(vm);
        vm.error = errorText(this.d.env.t, err, !!vm.retryText);
      } finally {
        run.open = false;
        end();
        if (this.running === run) this.free(null);
        if (!left()) {
          if (vm.status === "streaming" && !abort.signal.aborted) vm.status = "failed";
          vm.offline = false;
          view.changed(vm);
          view.busy();
        }
      }
    })();
    view.busy();
  }

  /** Checks an answer this page cannot follow until it is written (or fails), then shows it. */
  private async poll(vm: ViewMessage, conv: string, signal: AbortSignal) {
    const until = Date.now() + PREVIOUS_RUN_WAIT_MS;
    // An answer not started yet has no id: the first answer after its question.
    const asked = this.messages[this.messages.indexOf(vm) - 1]?.id;
    while (Date.now() < until) {
      await pause(POLL_MS, signal);
      if (signal.aborted) return;
      let m;
      try {
        const items = (await this.d.client.listMessages(conv)).items;
        if (signal.aborted) return; // left meanwhile
        const after = items.findIndex((x) => x.id === asked);
        m = vm.id ? items.find((x) => x.id === vm.id) : after >= 0 ? items.slice(after + 1).find((x) => x.role === "assistant") : undefined;
      } catch (err) {
        if (needsSignIn(err) || errIs(err, 404)) throw err;
        continue; // offline for a moment: checked again later
      }
      if (!m) {
        if (vm.id) throw new ApiError(404, "not_found", "answer gone");
        continue;
      }
      if (m.status === "streaming") continue;
      vm.id = m.id;
      Object.assign(vm, { content: m.content, citations: m.citations, status: m.status, phase: null, suggestions: m.suggestions ?? [], quotes: quotesOnly(m), lang: m.lang });
      if (m.status === "complete") this.answered(vm);
      return;
    }
    throw new ApiError(0, "timeout", "the answer did not end");
  }

  /** The answer's stream is down (`lost`) or back. */
  private connection(vm: ViewMessage, lost: boolean) {
    vm.offline = lost;
    if (lost) this.d.view.announce(this.d.env.t.reconnecting);
    this.d.view.changed(vm);
  }

  /**
   * `replay`: an event this browser already handled (before a reload): it rebuilds the answer only, so host
   * events, read-outs and a new request for a person do not happen twice. `run`: the run followed (asked here or
   * by another page); its page tools are run by the page holding the run's lock.
   */
  private onEvent(vm: ViewMessage, e: RunEvent, replay: boolean, run: Running) {
    const { ctx, view } = this.d;
    if (e.type !== "message.delta") this.markSeen(e.runId, e.seq);
    if (vm.status === "cancelled" && !AFTER_STOP.test(e.type)) return;
    const emit: typeof ctx.emit = (...a) => replay || ctx.emit(...a);
    switch (e.type) {
      case "retrieval.completed":
        vm.phase = "thinking";
        break;
      case "message.started":
        vm.id = e.data.messageId;
        break;
      case "message.delta":
        vm.phase = null;
        vm.slow = false;
        vm.content += e.data.text;
        break;
      case "message.completed": {
        const m = e.data.message;
        Object.assign(vm, { id: m.id, content: m.content, citations: m.citations, status: m.status, phase: null, createdAt: m.createdAt, quotes: quotesOnly(m) });
        if (m.lang) vm.lang = m.lang;
        // An offer of a person (1.0.47), also one whose event this page did not see: open while it is the conversation's
        // latest and nobody was asked for since it began (by the server's times, known now; not while the visitor waits).
        if (m.handoffProposed) vm.proposal ??= { open: true };
        if (vm.proposal?.open) vm.proposal.open = this.human.offered(vm);
        // How answers are written now, as the server says; older servers say it only through the message (the default).
        if (vm.status === "complete") this.answered(vm, replay, e.data.answerMode);
        if (vm.handoff && vm.id) this.keepNote({ a: vm.id, h: vm.handoff, m: 1 });
        break;
      }
      case "run.completed":
        if (vm.status === "streaming") {
          vm.status = "complete";
          // Without message.completed: as the server says here; older servers say nothing (undefined: the default).
          this.answered(vm, replay, e.data.answerMode);
        }
        break;
      case "run.failed":
        if (vm.status === "complete") break; // the answer had arrived: it stays as it is
        vm.status = "failed";
        vm.phase = null;
        vm.error = e.data.message;
        vm.retryText = this.precedingUserText(vm);
        break;
      case "run.cancelled":
        if (vm.status === "complete") break;
        this.ended(vm);
        // Nor was one under way when a pause stopped it (the server ends the run before it starts). Stopped by the visitor
        // or a person taking over, a step under way may have been done.
        for (const x of vm.tools) if (x.state === "running" && e.data.reason === "widget_paused") x.state = "stopped";
        break;
      case "tool.started":
        vm.tools.push({ callId: e.data.callId, title: this.stepTitle(e.data.name, e.data.title), state: "running" });
        emit("tool", { name: e.data.name, title: e.data.title, state: "started" });
        break;
      case "tool.completed": {
        const chip = vm.tools.find((x) => x.callId === e.data.callId);
        // `outcome` "unknown" (1.0.56): the server could not tell whether the action went through, so it did not fail either.
        if (chip && chip.state !== "declined") chip.state = (e.data as { outcome?: "unknown" }).outcome ?? (e.data.isError ? "error" : "done");
        // Answered (also before a reload): nothing left to approve.
        if (vm.confirm?.callId === e.data.callId) vm.confirm = null;
        vm.phase = "thinking";
        emit("tool", { name: e.data.name, state: e.data.isError ? "failed" : "completed" });
        break;
      }
      case "tool.input_required":
        if (vm.tools.some((x) => x.callId === e.data.callId)) break; // replayed after a reconnect
        if (e.data.kind === "client") {
          vm.tools.push({ callId: e.data.callId, title: ctx.tools.get(e.data.name)?.description.split(/[.\n]/)[0]?.slice(0, 60) || e.data.title, state: "running" });
          const { runId } = e;
          const { callId, name, input } = e.data;
          // The page holding the run's lock runs its tools: the page that asked or, once it is gone, a page
          // following the run. A call that some page of this browser started is never run again: the model is
          // told "unknown", once. Without Web Locks the server answers for a page gone after its 2-minute wait.
          const answer = () => {
            const mark = this.called(runId, callId);
            // Answered already, the answer has ended, or this page runs it (shown again from the back/forward cache).
            if (vm.tools.find((x) => x.callId === callId)?.state !== "running" || mark === "a" || !run.open || this.mine.has(callId)) return;
            if (mark) void this.sendToolResult(runId, { callId, output: PAGE_TOOL_INTERRUPTED, isError: true });
            else {
              this.markCall(runId, callId, "r");
              this.pageTools = Promise.all([this.pageTools, this.runPageTool(runId, callId, name, input)]);
            }
          };
          if (run.held) answer();
          else {
            if (!run.calls) this.claim(run, runId);
            run.calls!.push(answer);
          }
        } else {
          vm.tools.push({ callId: e.data.callId, title: e.data.title, state: "waiting" });
          vm.confirm = { runId: e.runId, callId: e.data.callId, title: e.data.title, note: e.data.note, input: e.data.input, labels: e.data.labels, busy: false };
          if (!replay) view.announce([this.d.env.t.approvalNeeded, e.data.title, e.data.note].filter(Boolean).join(" "));
        }
        break;
      case "message.suggestions":
        // Late, after the next question was asked: dropped.
        if (last(this.messages) !== vm) break;
        vm.suggestions = e.data.suggestions.slice(0, 4);
        break;
      case "handoff.proposed": {
        // The assistant offers a person (1.0.47): nothing was sent to the team; the card asks the visitor. Its step is no
        // step of its own ("Contacting the team" would say what did not happen). It does not take the focus.
        const { messageId, ...texts } = e.data;
        vm.id ??= messageId;
        vm.tools = vm.tools.filter((x) => x.title !== this.d.env.t.stepHandoff);
        const open = this.human.offered(vm);
        vm.proposal = { open, texts };
        this.keepNote({ a: messageId, p: texts });
        // The focus stays where the visitor types; the card's heading (its question, or that nobody can answer now) is read
        // out once, after the answer's words while they are written (answered(): one announcement, two in a row would cut
        // each other off).
        if (open && !replay && vm.status !== "streaming") view.announce(cardTexts(this.d.env, texts)!.question);
        break;
      }
      case "handoff.requested": {
        const { human } = this;
        vm.handoff = handoffOf(e.data);
        if (vm.id) this.keepNote({ a: vm.id, h: vm.handoff, m: 1 });
        // Already asked before the reload: the loaded conversation says so (wait clock, following).
        if (replay) break;
        emit("handoff", { conversationId: this.conversationId, trigger: "assistant", message: e.data.message, url: e.data.url, ...hoursOf(e.data) });
        // Outside operator hours and not passed on (1.0.49): the message and the office's contacts only, nobody waited for.
        if (e.data.recorded === false) break;
        human.asked(e.data.available === false ? { available: false, opensAt: e.data.opensAt ?? null } : undefined);
        view.syncHandoff();
        if (this.conversationId) human.follow(this.conversationId);
        break;
      }
    }
    view.changed(vm);
  }

  /**
   * The answer's text is final: read out, the host is told, and the visitor can ask the next question. `mode`: how
   * answers are written now, which the start screen follows (by default, as far as the message tells); null (not
   * known, e.g. a refusal) keeps it as it is.
   */
  private answered(vm: ViewMessage, replay = false, mode: "quotes" | "model" | null = writtenBy(vm)) {
    if (!replay) {
      if (mode) this.d.env.answers = mode;
      // No text (e.g. only a request for a person): its notice is read out on its own. An open offer's question follows.
      // Its first sentence only (XC-21): the whole answer stays in the conversation, to be read at the visitor's pace.
      const said = vm.content ? `${this.d.env.t.answerReady}. ${firstSentence(plainText(maskedData(this.d.env.t, vm.content)))}` : "";
      const ask = vm.proposal?.open ? cardTexts(this.d.env, vm.proposal.texts)?.question : "";
      if (said || ask) this.d.view.announce([said, ask].filter(Boolean).join(" "));
      this.emitMessage({ conversationId: this.conversationId, messageId: vm.id, content: vm.content, citations: vm.citations });
    }
    this.d.view.busy();
  }

  // ---------------------------------------------------------------- runs handled before a reload
  // One record per run and per page tool call, each written whole and only forward ("<value>,<time>"), so tabs
  // writing at once never undo each other's (the last write wins). Gone after MARK_MS (see Client.sweep).

  /** The last event of a run this tab handled (also before a reload), or a tab opened meanwhile: this browser. */
  private seen(runId: string): number {
    return Math.max(...[undefined, "session" as const].map((w) => parseInt(this.d.client.get(`mark:${runId}`, w) ?? "") || 0));
  }

  /** Notes an event handled, here and for this tab (only ever higher). */
  private markSeen(runId: string, seq: number) {
    for (const w of [undefined, "session"] as const)
      if (seq > (parseInt(this.d.client.get(`mark:${runId}`, w) ?? "") || 0)) this.d.client.set(`mark:${runId}`, `${seq},${Date.now()}`, w);
  }

  /** A page tool call a page of this browser started ("r") or answered ("a"); kept in local storage whatever the setting. */
  private called(runId: string, callId: string): string | undefined {
    return this.d.client.get(`mark:${runId}:${callId}`, "local")?.[0];
  }

  private markCall(runId: string, callId: string, mark: "r" | "a") {
    this.d.client.set(`mark:${runId}:${callId}`, `${mark},${Date.now()}`, "local");
  }

  /**
   * This page takes a run's lock (at once if free, else once the page holding it is gone), then answers its calls.
   * It stops waiting once it stops following the run or is put away, so no tab waits behind a frozen page.
   * A browser that refuses the lock (e.g. site data blocked) counts as one without Web Locks: only the page that
   * `asked` runs them.
   */
  private claim(f: Running, runId: string, asked?: boolean) {
    f.calls = [];
    const wait = new AbortController();
    const stop = () => wait.abort();
    const take = () => {
      f.held = true;
      f.calls!.forEach((c) => c());
    };
    f.abort.signal.addEventListener("abort", stop);
    void this.gone.then(stop);
    void navigator.locks
      ?.request(this.runLock(runId), { signal: wait.signal }, () => {
        take();
        return this.hold(f);
      })
      .catch(() => {
        if (asked && !wait.signal.aborted) take();
      });
  }

  /** The lock of a run: its holder runs the page tools (the page that asked, while it follows the run). */
  private runLock(runId: string): string {
    return this.d.client.key(`run:${runId}`);
  }

  /** The visitor approves or declines a step that asked for it. */
  async decide(vm: ViewMessage, approved: boolean) {
    const c = vm.confirm!;
    const { client, env, view } = this.d;
    c.busy = true;
    view.changed(vm);
    try {
      await client.toolResult(c.runId, { callId: c.callId, approved });
      const chip = vm.tools.find((x) => x.callId === c.callId);
      // Unless the answer was stopped meanwhile (e.g. by a pause): the step then stays stopped; nor does one that ended
      // before this answer came run again.
      if (chip && vm.status !== "cancelled" && (!approved || chip.state === "waiting")) chip.state = approved ? "running" : "declined";
      // Only its own card goes: the next step may be asking by now, and what was read out of it is not cut off.
      if (vm.confirm === c) vm.confirm = null;
      if (!vm.confirm) view.announce(approved ? env.t.approved : env.t.declined);
    } catch (err) {
      c.busy = false;
      // No answer, but the step is past its card: the server had the decision.
      if (vm.confirm === c || refused(err)) view.banner(errorText(env.t, err));
    }
    view.changed(vm);
  }

  async stop() {
    if (this.waiting) return this.waiting.abort();
    const r = this.running;
    if (!r || !this.answering) return; // a complete answer has nothing left to stop
    // At once for the visitor, whatever the server does: nothing more is written, and the next question can go.
    this.ended(r.vm);
    this.d.view.changed(r.vm);
    this.d.view.busy();
    if (r.runId) {
      // Ask the server to stop; the stream then ends with run.cancelled. Fall back to a local abort.
      r.cancelTimer = setTimeout(() => r.abort.abort(), 4000);
      if (!(await this.cancel(r.runId, this.conversationId!))) r.abort.abort();
    } else r.abort.abort();
  }

  /** An answer stopped: a step waiting for the visitor was not done. */
  private ended(vm: ViewMessage) {
    Object.assign(vm, { status: "cancelled", phase: null, confirm: null });
    for (const x of vm.tools) if (x.state === "waiting") x.state = "stopped";
  }

  /** The "message" event: the answer's text is left out when the site asks for it (`messageContent: false`). */
  emitMessage(detail: { content: string } & Record<string, unknown>) {
    const { ctx } = this.d;
    ctx.emit("message", ctx.options.messageContent === false ? { ...detail, content: undefined } : detail);
  }

  // ---------------------------------------------------------------- notices kept in the browser
  /** The last message with an id: where a new notice goes on a reload. */
  private anchor(): string | null {
    for (let i = this.messages.length - 1; i >= 0; i--) if (this.messages[i]!.id) return this.messages[i]!.id;
    return null;
  }

  /** A notice with this key is kept for the current conversation (see Note.k). */
  noted(key: string): boolean {
    return !!this.conversationId && (this.notes()[this.conversationId] ?? []).some((n) => n.k === key);
  }

  /** Keeps the last message, a notice put there while the conversation loads, under `key`. */
  noteLast(key: string) {
    const vm = last(this.messages);
    const before = this.messages.slice(0, -1);
    const a = [...before].reverse().find((m) => m.id)?.id ?? null;
    if (vm?.role === "notice") this.keepNote({ a, t: vm.content || undefined, k: key, x: vm.contacts ? 1 : undefined, r: vm.resolved ? 1 : undefined });
  }

  private notes(): Record<string, Note[]> {
    try {
      const v: unknown = JSON.parse(this.d.client.get("notices") ?? "{}");
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Note[]>) : {};
    } catch {
      return {};
    }
  }

  /** Keeps a notice of the current conversation (the latest few conversations only). */
  private keepNote(note: Note) {
    const id = this.conversationId;
    if (!id) return;
    const { [id]: own = [], ...others } = this.notes();
    // Kept once per event (or per message, for an assistant's handoff or offer), also when another tab keeps it too.
    const key = (n: Note) => (n.m ? `m${n.a}` : n.p ? `p${n.a}` : n.k);
    // Heard from its event in one tab and read by another (Human.unheard), it is the same one.
    if (own.some((n) => (key(note) && key(n) === key(note)) || (!n.k !== !note.k && n.t && n.t === note.t && n.a === note.a))) return;
    const all = { ...others, [id]: [...own, note].slice(-NOTES_PER_CONVERSATION) };
    const ids = Object.keys(all);
    for (const k of ids.slice(0, Math.max(0, ids.length - NOTES_CONVERSATIONS))) delete all[k];
    this.d.client.set("notices", JSON.stringify(all));
  }

  /** The stored messages with the notices kept for them put back in place; those before any message, at the conversation's start. */
  private withNotes(id: string, list: ViewMessage[]): ViewMessage[] {
    const own = this.notes()[id];
    if (!Array.isArray(own)) return list;
    for (const n of own) {
      const at = n.a === null ? -1 : list.findIndex((m) => m.id === n.a);
      if (n.a === null ? this.before : at < 0) continue; // its message is not on this page of the history
      if (n.m || n.p) {
        if (at >= 0 && n.h) list[at]!.handoff = n.h;
        if (at >= 0 && n.p && list[at]!.proposal) list[at]!.proposal!.texts = n.p;
        continue;
      }
      let i = at + 1;
      while (i < list.length && list[i]!.role === "notice") i++;
      list.splice(i, 0, localMessage("notice", typeof n.t === "string" ? n.t : "", { ...(n.h ? { handoff: n.h } : {}), ...(n.x ? { contacts: true } : {}), ...(n.r ? { resolved: true } : {}) }));
    }
    return list;
  }

  private precedingUserText(vm: ViewMessage): string | undefined {
    const i = this.messages.indexOf(vm);
    for (let j = i - 1; j >= 0; j--) if (this.messages[j]!.role === "user") return this.messages[j]!.content;
    return undefined;
  }

  /**
   * Built-in steps in the widget's language: the server's titles are in the answer's language (in English before
   * 1.0.55), which a visitor who writes in another language than the widget's would see mixed with the widget's.
   */
  private stepTitle(name: string, title: string): string {
    const t = this.d.env.t;
    const builtin: Record<string, string> = {
      search_knowledge: t.stepSearch,
      handoff_to_human: t.stepHandoff,
      open_playbook: t.stepPlaybook,
      read_source_page: t.stepPage,
      search_official_sources: t.stepOfficial,
      read_law_article: t.stepLaw,
      remember: t.memoryUpdated,
      forget: t.memoryUpdated,
    };
    return builtin[name] ?? title;
  }

  private pageContext(): PageContext | undefined {
    // Without the query string: on many portals it carries ids and tokens.
    const auto: PageContextInput = this.d.ctx.options.pageContext ? { url: location.origin + location.pathname, title: document.title } : {};
    const merged: PageContextInput = { ...auto, ...this.context, locale: this.d.chosen?.() ?? this.context.locale ?? this.d.locale?.() ?? navigator.language };
    const clip = (s: string | undefined, n: number) => (s ? s.slice(0, n) : undefined);
    const ctx: PageContext = {};
    if (merged.url) ctx.url = clip(merged.url, 2048);
    if (merged.title) ctx.title = clip(merged.title, 300);
    if (merged.locale) ctx.locale = clip(merged.locale, 35);
    // Always sent (not page data): lets the assistant say what "today" is for this visitor.
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) ctx.timeZone = tz.slice(0, 64);
    } catch {
      /* very old browser: the server falls back to UTC */
    }
    if (merged.attributes) {
      ctx.attributes = Object.fromEntries(
        Object.entries(merged.attributes)
          .slice(0, 20)
          .map(([k, v]) => [k.slice(0, 64), String(v).slice(0, 500)]),
      );
    }
    return Object.keys(ctx).length ? ctx : undefined;
  }

  /** Definitions of the page's registered tools, sent with each question. */
  private toolDefs(): ClientToolDef[] | undefined {
    const defs = [...this.d.ctx.tools.values()].slice(0, 20).map((tool) => ({
      name: tool.name,
      description: String(tool.description).slice(0, 1024),
      parameters: tool.parameters ?? { type: "object", properties: {} },
    }));
    return defs.length ? defs : undefined;
  }

  private async runPageTool(runId: string, callId: string, name: string, input: Record<string, unknown>) {
    const tool = this.d.ctx.tools.get(name);
    let body: { callId: string; output: unknown; isError?: boolean };
    this.mine.add(callId);
    if (!tool) body = { callId, output: `The tool "${name}" is not available on this page.`, isError: true };
    else {
      try {
        let timer = 0;
        const output = await Promise.race([
          Promise.resolve().then(() => tool.handler(input)),
          new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), 60_000))),
        ]).finally(() => clearTimeout(timer));
        body = { callId, output: output === undefined ? null : JSON.parse(JSON.stringify(output)) };
      } catch (err) {
        body = { callId, output: err instanceof Error ? err.message : String(err), isError: true };
      }
    }
    await this.sendToolResult(runId, body);
    this.mine.delete(callId);
  }

  /** Sends a page tool's result; once sent, a reload does not send another. */
  private async sendToolResult(runId: string, body: { callId: string; output: unknown; isError?: boolean }) {
    try {
      await this.d.client.toolResult(runId, body);
      this.markCall(runId, body.callId, "a");
    } catch (err) {
      // 409: answered already, or the run no longer waits for it.
      if (!errIs(err, 409)) console.warn("[m-ai-a] could not send tool result", err);
    }
  }
}

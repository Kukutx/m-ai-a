/**
 * A person on the team: asking for one (handoff), following the conversation while they join and
 * answer, and sending them the visitor's messages. No DOM.
 */
import type { Conversation, ConversationEvent, HandoffResult, Message, PublicLanguage, PublicWidgetConfig } from "@m-ai-a/protocol";
import { ApiError, errIs, needsSignIn, notTheirs, pause, refused, teamGone } from "../client.js";
import { last } from "../compat.js";
import { errorText, uploadCode } from "../format.js";
import { plainText } from "../markdown.js";
import { UploadFailed, type ChatController, type ChatDeps } from "./controller.js";
import { fromMessage, handoffOf, handoffParts, langOf, localMessage, type ContactNames, type PendingFile, type ProposalTexts, type TeamChoice, type TeamWords, type ViewMessage } from "./model.js";

/** A notice's text, or its text and what is read out after it. */
type Notice = string | [text: string, more: string];

/** When the visitor last asked for a person, as the server says (1.0.47; older servers: the request's time, or the hand-back's). */
const askedAt = (c: Conversation) => c.handoffAskedAt ?? c.handoffRequestedAt ?? null;

/** How long a change waits for what belongs to the same step: the answer to the request sent here, the settings read. */
const HELD_MS = 1000;

/** How long a person's joining waits for their greeting, which the server sends right behind it (1.0.59). */
const JOIN_MS = 300;

/** An open request kept this long after its last activity (the request, a message, a change) is forgotten; page views do not count. */
export const HANDOFF_NOTE_MAX_MS = 24 * 3600_000;

/** How long after the server's limit on a wait the widget asks the server, when no event said the wait ended (1.0.47). */
export const EXPIRY_CHECK_MS = 6000;

/** While a request for a person is on its way, its tab says so to the others again this often (1.0.56). */
export const TAB_SAYS_MS = 3000;

/** How long after the last such word of another tab the server is asked how the conversation stands: more than two of them missed. */
export const TAB_ASK_MS = 8000;

/** How long a message to the person that got no answer is looked for on the server before it is given back to the visitor. */
export const ARRIVED_MS = 10_000;

/**
 * `stored` is what the server keeps of `sent`: the same text, or with its personal data masked, a character or more under
 * each mask. What stands between the masks is looked for in its order, each part at the first place it can have, so a long
 * list of addresses takes no time (one pattern for the whole tried every way to split the text, for minutes).
 */
export const sameText = (stored: string, sent: string) => {
  const [first = "", ...parts] = stored.split(/\[(?:email|tax id|iban|vat|card|phone)\]/);
  const last = parts.pop();
  let at = first.length;
  return (
    stored === sent ||
    (last !== undefined &&
      sent.startsWith(first) &&
      parts.every((part) => {
        const found = sent.indexOf(part, at + 1);
        at = found + part.length;
        return found >= 0;
      }) &&
      sent.endsWith(last) &&
      at < sent.length - last.length)
  );
};

/** The visitor's answers to offers of a person in this browser (1.0.47), by message id: the latest few. */
const ANSWERS_KEPT = 20;

/** The settings' language in use if they have it, else the main language: its code and its entry (texts of a request for a person, availability). */
function language(env: { cfg?: PublicWidgetConfig | null; lang?: string }): [code?: string, entry?: PublicLanguage] {
  const langs = env.cfg?.languages;
  const code = langs?.[env.lang ?? ""] ? env.lang : env.cfg?.mainLocale;
  return [code, langs?.[code ?? ""]];
}

/**
 * The card's texts (1.0.47): the run's (`own`), else the settings' in the language in use; null without either (an
 * older server). `lang`: the language they are in (the run's, else that of the settings' entry used). While nobody from
 * the team can answer, `back` says so (when they are back, outside the hours), in the card's language: the run's own
 * line, else the settings' (1.0.54); with `nobody`, what the card offers then, all in that language: the note under its
 * buttons and the office's contacts' names. `question` is the card's heading: its question, else, with `nobody`, `back`
 * (no question is asked then), as the card, its past line and what is read out say it. With groups (1.0.55), `groups`:
 * the visitor picks one (the proposed one marked, one nobody of which can answer now said so) or none; what the chosen
 * group's state and contacts mean follows the choice, so the card has no away form.
 */
export function cardTexts(
  env: { cfg?: PublicWidgetConfig | null; lang?: string },
  own?: ProposalTexts,
): (ProposalTexts & { back?: string; nobody?: { lead: string; leave: string; stay: string; note?: string; contacts?: ContactNames }; groups?: { list: TeamChoice[]; proposed: string | null; words: TeamWords } }) | null {
  const [code, l] = language(env);
  const x = own ?? l?.handoff;
  if (!x) return null;
  const list = own ? own.teams : env.cfg?.handoff?.teams;
  const words = own ? own.teamTexts : l?.handoff?.teams;
  const groups = list?.length && words ? { list, proposed: own?.proposedTeamId ?? null, words } : undefined;
  const back = groups ? undefined : own ? own.availability : env.cfg?.handoff?.availability?.open === false ? l?.availability : undefined;
  const nobody = back && x.leave && x.stay ? { lead: x.away ?? "", leave: x.leave, stay: x.stay, note: x.leaveNote, contacts: x.contacts } : undefined;
  return { question: nobody ? back! : x.question, line: x.line, yes: x.yes, no: x.no, lang: own ? own.lang : code, back, nobody, groups };
}

/** What stays of an answered card: the visitor asked for a person, left the request for the team, or said No. */
export const saidText = (t: { offerYes: string; offerNo: string; offerLeft: string }, said: "y" | "n" | "l") => (said === "n" ? t.offerNo : said === "l" ? t.offerLeft : t.offerYes);

/**
 * Where a person moved the request (1.0.55): to a group, or to another person of the team; while nobody of it can answer
 * now, its contacts and the leave-a-contact form follow, as under a request passed on then, and the server's line says when
 * it is back (1.0.56, `message`; none from an older one: the widget's own).
 */
const movedNotice = (t: { handoffMoved: string; handoffMovedQueue: string }, m: NonNullable<Conversation["handoffTransfer"]>): [string, Partial<ViewMessage>?] => {
  const text = m.message ?? (m.team ? t.handoffMoved.replace("{team}", m.team) : t.handoffMovedQueue);
  return [text, m.available === false ? { handoff: { message: text, lang: m.lang, url: m.url ?? null, available: false, contacts: m.contacts } } : undefined];
};

/** The settings' texts of a request for a person in the language in use (1.0.47): `cancel`, `busy`; absent on older servers. */
export const handoffTexts = (env: { cfg?: PublicWidgetConfig | null; lang?: string }) => language(env)[1]?.handoff;

/**
 * Whether someone from the team answers now, as the settings last read say (1.0.49), with its text in the language in
 * use (`lang`: the one it is in): when they are back, or until when they are there. A site without texts in the visitor's
 * language: when they are back in it all the same, as the server sends that line with the same return (1.0.56). Null
 * without operator hours, without handoff or without a text.
 */
export function availability(env: { cfg?: PublicWidgetConfig | null; lang?: string }): { open: boolean; text: string; lang?: string } | null {
  const a = env.cfg?.handoff?.enabled ? env.cfg.handoff.availability : undefined;
  const [lang, l] = language(env);
  const text = a && l?.availability?.trim();
  const own = a && !a.open && env.cfg!.handoff!.returns?.find((r) => r.at === a.opensAt)?.texts[env.lang!];
  return a && text ? { open: a.open, text: own || text, lang: own ? env.lang : lang } : null;
}

/**
 * An open request for a person, kept in the browser for the next pages: the loader then starts the chat
 * UI, which follows the conversation for the unread badge. `e`: the last event seen; `u`: unread replies;
 * `t`: the last activity (ms), not updated by this bookkeeping; `o`: when the team is back (ms), for a request
 * passed on outside operator hours (1.0.49): kept until a day after that too.
 */
export interface HandoffNote {
  c: string;
  e?: string;
  u?: number;
  t?: number;
  o?: number;
}

export class Human {
  /** `human` while a person on the team handles the conversation. */
  mode: "assistant" | "human" = "assistant";
  agentName: string | null = null;
  private waiting = false;
  /** How the latest request ended, as last seen (so a repeated update adds no second notice). */
  private lastEnded: Conversation["handoffEnded"] = null;
  /** The request moved to another group by the person who had it (1.0.55), as the last update says. */
  private moved: Conversation["handoffTransfer"];
  /** Since when the visitor waits, as the server says (ms, 1.0.47): the minutes waited, the same in every tab; null when it does not say. */
  waitingSince: number | null = null;
  /** When the server ends the wait (ms, 1.0.47); null: no limit, or an older server. */
  private expiresAt: number | null = null;
  /** When the visitor last asked for a person, as the server says (see askedAt): offers before it are answered. */
  private askedAt: string | null = null;
  /** The visitor left a contact with the open request (1.0.54): the team gets back to them there, nobody is waited for. */
  contactGiven = false;
  /** The server's answer to the request: nobody from the team could answer then (1.0.54), until it says the wait's times. */
  private away = false;
  /** The name of the group the open request is with (1.0.56), as the server says, until then the one chosen here; null: the general queue; undefined: not said. */
  team: string | null | undefined;
  /** The server is asked at the limit (`checking`: which limit) when no event said the wait ended. */
  private checkTimer = 0;
  private checking: number | null = null;
  /** Updates of the conversation, requests made and cancelled here, and words of other tabs: a check's answer older than one of them is left out. */
  private seen = 0;
  private following: { id: string; abort: AbortController } | null = null;
  /** Where the conversation's events were last read: following it again picks up from there. */
  at: { c: string; e: string } | null = null;
  /** The visitor looks at the chat (open, page shown). */
  looking = false;
  /** A notice still waiting for its text (a hand-back's, see setMode): the notices after it wait, so all keep their order. */
  waitingNotice: Promise<void> | null = null;

  constructor(
    private readonly chat: ChatController,
    private readonly d: ChatDeps,
  ) {}

  /** A person was asked for and nobody has joined yet (servers before 1.0.47: also after a hand back). */
  get pending(): boolean {
    return this.waiting;
  }

  /** A person was asked for and has not joined yet, or answers. */
  get open(): boolean {
    return this.waiting || this.mode === "human";
  }

  /**
   * The language a request for a person goes on in (1.0.54): that of the visitor in the newest request's notice (the
   * card's answer, the person button's, the assistant's), so what follows it is in that language too; else none.
   */
  get lang(): string | undefined {
    return langOf([...this.chat.messages].reverse().find((m) => m.handoff)?.handoff);
  }

  /**
   * The open request waits for the team while nobody is waited for (1.0.54), as the server says: it has no limit (left
   * outside the hours, while nobody of the team was online or with a contact); until it says the wait's times (a request
   * of the assistant's), its answer that nobody could answer.
   */
  get left(): boolean {
    const unlimited = this.waitingSince !== null ? !this.expiresAt : this.away;
    return this.waiting && this.mode !== "human" && (this.contactGiven || unlimited);
  }

  /** What is said of a request left (`t`: its language's texts): with its group's name when it has one (1.0.56). */
  leftText(t: { requestLeft: string; requestLeftTo: string }): string {
    const { team } = this;
    return team ? t.requestLeftTo.replace("{team}", () => team) : t.requestLeft;
  }

  /**
   * Requests for a person begun in this page, by the visitor, the contact form or the assistant (1.0.55): a choice to keep
   * the conversation made before one began holds no more, also once it failed, was cancelled or ended.
   */
  began = 0;
  /** Another tab asks for a person in this conversation (1.0.56), until the server says here how that stands: the timer that asks it (heard). */
  elsewhere: number | null = null;
  /** The conversations whose request for a person is on its way to the server: sent, not answered yet. */
  private readonly asking: string[] = [];
  /** How many of them are this conversation's. */
  get requesting(): number {
    return this.asking.filter((id) => id === this.chat.conversationId).length;
  }

  /**
   * Sends a request for a person in conversation `id` (`send`), counted from now (began, requesting). The other tabs hear
   * it until it is answered; how it ended, also in vain, they read from the server. `late`: takes the answer of one given up
   * (it rejected), when that comes after all and nothing was asked since (`newest`, given to `send` too).
   */
  async sent<T>(id: string, send: (newest: () => boolean) => Promise<T>, late?: (r: T) => void): Promise<T> {
    const say = () => this.d.view.asks(id);
    const n = ++this.began;
    const newest = () => n === this.began && id === this.chat.conversationId;
    this.asking.push(id);
    say();
    const again = setInterval(say, TAB_SAYS_MS);
    try {
      return await send(newest);
    } catch (err) {
      void (err as ApiError).late?.then((r) => r && newest() && late?.(r as T));
      throw err;
    } finally {
      clearInterval(again);
      this.asking.splice(this.asking.indexOf(id), 1);
    }
  }

  /**
   * Another tab asks for a person in conversation `id`; in another conversation, nothing changes here. Whether a request
   * is there is the server's to say: asked once no tab says so any more and no word of it came (it failed, or that tab was
   * closed), again while it does not answer.
   */
  heard(id: unknown) {
    if (id !== this.chat.conversationId) return;
    // Only the latest word's timer asks.
    const timer = setTimeout(() => {
      if (this.elsewhere === timer && !this.chat.destroyed) this.reread().catch((err) => notTheirs(err) || this.heard(id));
    }, TAB_ASK_MS);
    this.elsewhere = timer;
    // An answer of the server still on its way is older than this.
    this.seen++;
    this.d.view.syncHandoff();
  }

  /**
   * A new request for a person, by the visitor or the assistant; `r`: the server's answer, when this page asked (or the
   * run event's availability). Passed on outside operator hours: the request is kept until the team is back.
   */
  asked(r?: Pick<HandoffResult, "expiresAt" | "available" | "opensAt">) {
    this.began++;
    this.seen++;
    this.d.view.asks(this.chat.conversationId);
    if (this.mode === "human") return;
    if (!this.waiting) this.contactGiven = this.away = false;
    if (r?.available !== undefined) this.away = r.available === false;
    this.waiting = true;
    this.lastEnded = null;
    // Servers from 1.0.47 say when the wait ends (null: never). It waits from now, by the server's clock (from the
    // previous start when it waited already); the conversation's update that follows says both exactly.
    if (r?.expiresAt !== undefined) {
      this.waitingSince ??= this.d.client.now();
      this.expiresAt = Date.parse(r.expiresAt ?? "") || null;
    }
    // Asked: no offer of a person is open any more.
    this.closeOffers();
    const id = this.chat.conversationId;
    const n = this.note();
    const back = r?.available === false ? Date.parse(r.opensAt ?? "") : NaN;
    if (id) this.saveNote({ ...(n?.c === id ? n : {}), c: id, ...(back ? { o: back } : {}) });
    this.sync();
    this.release();
  }

  /**
   * A contact left with the form (1.0.49): the request it made or kept open waits for the team, with no limit, and is
   * followed as one asked with the button. Nothing when no request was recorded or a person already answers.
   */
  contactLeft(conversationId: string, r: HandoffResult) {
    if (r.recorded === false || this.mode === "human") return;
    this.asked(r);
    this.contactGiven = true;
    this.d.view.syncHandoff();
    this.follow(conversationId);
  }

  /** Listen for a person joining and their replies (after a handoff, or while the visitor looks at the chat). */
  follow(id: string) {
    // Never after the widget is removed (a load or a request still under way then): nothing could stop it.
    if (this.following?.id === id || this.chat.destroyed) return;
    this.following?.abort.abort();
    const abort = new AbortController();
    this.following = { id, abort };
    const from = this.at?.c === id ? this.at.e : null;
    this.d.client
      .followConversation(id, (e) => this.onEvent(id, e), abort.signal, from, (e) => {
        this.at = { c: id, e };
        if (this.note()?.c === id) this.keep({ e });
      }, () => this.unheard(id))
      .catch((err: unknown) => {
        if (this.following?.abort !== abort) return;
        this.following = null;
        // The server says it is gone or not this visitor's: nothing to follow on the next pages either.
        if (notTheirs(err) && this.note()?.c === id) this.clearNote();
        // The assistant is now for signed-in users only: the sign-in screen instead of retrying.
        if (needsSignIn(err)) this.d.view.signIn();
        // Opened but never readable (1.0.55): said, instead of asking for it again forever.
        else if (errIs(err, "stream_unreadable")) this.d.view.banner(errorText(this.d.env.t, err));
      });
  }

  /**
   * What the stream of conversation `id` did not bring (see followConversation) is read: a person joining, and what they
   * wrote after the first message here (a conversation that failed to load shows nothing of before), or since one was asked for.
   */
  private async unheard(id: string) {
    if (id !== this.chat.conversationId) return;
    await this.reread();
    const { items } = await this.d.client.listMessages(id);
    if (this.chat.destroyed) return;
    const first = items.findIndex((m) => this.chat.messages.some((x) => x.id === m.id));
    items.forEach((m, i) => m.author && (first < 0 ? m.createdAt >= (this.askedAt ?? "") : i > first) && this.message(id, m));
  }

  unfollow() {
    this.following?.abort.abort();
    this.following = null;
  }

  /**
   * While the visitor looks at the chat, its conversation is followed, so a person taking it over shows at once,
   * also when nobody asked for one. Otherwise it is followed only while a person is asked for or answering;
   * looking again picks up what came meanwhile.
   */
  look(on: boolean) {
    this.looking = on;
    const id = this.chat.conversationId;
    if (on && id && this.chat.messages.length) this.follow(id);
    else if (!on && !this.open) this.unfollow();
  }

  /** A change heard and not said yet: the rest of its step is on its way (onEvent). */
  private held: (() => void) | null = null;
  private hold(say: () => void, ms: number) {
    this.held = say;
    setTimeout(() => this.held === say && this.release(), ms);
  }
  /** Said now. */
  private release() {
    const { held } = this;
    this.held = null;
    held?.();
  }

  /** The settings as read for the change being said: its notice comes with it, in one step, and they are not read twice (see setMode). */
  private read?: Promise<void>;
  private async settled(say: () => void) {
    await (this.read = this.d.ready(true));
    say();
    this.read = undefined;
  }

  private onEvent(id: string, e: ConversationEvent) {
    const { chat } = this;
    if (id !== chat.conversationId) return;
    // A message or a change: the open request is active (kept for another day).
    if (this.note()?.c === id) this.keep({}, true);
    // What came before, first.
    this.release();
    if (e.type === "conversation.updated") {
      const conv = e.data.conversation;
      const say = () => {
        if (id !== chat.conversationId || chat.destroyed) return;
        this.seen++;
        // Its notice is kept once per event, also when two tabs follow the conversation.
        this.updated(conv, `e${e.id}`);
      };
      // In one step what the visitor sees as one (1.0.59), or the conversation drops and comes back. The wait begun by the
      // request this page is sending, with that request's answer (the card, its notice, the strip). While they look: a
      // person who joins, with their greeting (the next event); the end of a wait or of a person's answers, with its
      // notice, which needs the settings of now.
      const person = conv.mode === "human";
      if (this.requesting && !this.waiting && conv.handoffWaitingSince && !person) this.hold(say, HELD_MS);
      else if (this.looking && person && this.mode !== "human") this.hold(say, JOIN_MS);
      else if (this.looking && !person && (this.mode === "human" || (this.waiting && conv.handoffEnded))) {
        this.hold(say, HELD_MS);
        void this.settled(() => this.held === say && this.release());
      } else say();
      return;
    }
    this.message(id, e.data.message);
  }

  /** A message of conversation `id` the server has, once. */
  private message(id: string, m: Message) {
    const { chat } = this;
    if (id !== chat.conversationId || chat.messages.some((x) => x.id === m.id)) return;
    // Our own message, echoed before the send request returned its id.
    const pending = m.role === "user" ? [...this.sending.keys()].find((x) => x.id === null && chat.messages.includes(x) && this.same(m, x)) : undefined;
    if (pending) {
      pending.id = m.id;
      if (pending.content !== m.content) {
        pending.content = m.content;
        this.d.view.changed(pending);
      }
      return;
    }
    chat.append(fromMessage(m), undefined, true);
    if (m.role === "assistant") {
      // A person's first words come with the notice that they joined: both are heard.
      this.d.view.announce(m.author ? `${m.author.name}: ${plainText(m.content)}` : plainText(m.content), !!m.author);
      chat.emitMessage({ conversationId: id, messageId: m.id, content: m.content, citations: m.citations, ...(m.author ? { author: m.author } : {}) });
      if (m.author) this.d.view.unread();
    }
  }

  /**
   * The conversation as the server says now: from its events, the answer to a cancel, or a check at the limit of a wait.
   * How a request ended at its limit or by the visitor is told once per request (`end:` and when it was made), also when
   * another tab, a check or a reload sees it too; `key` otherwise.
   */
  private updated(conv: Conversation, key?: string) {
    this.elsewhere = null;
    const ended = conv.handoffEnded;
    const assistant = conv.mode !== "human";
    // A move (1.0.55) is told once per move, by when it was made, in every tab and after a reload.
    const transfer = assistant && !ended ? conv.handoffTransfer : undefined;
    const movedKey = transfer ? `moved:${transfer.at}` : undefined;
    const once = (ended === "expired" || ended === "cancelled") && conv.handoffRequestedAt ? `end:${askedAt(conv)}` : this.mode === "human" && movedKey ? movedKey : key;
    const was = this.waiting;
    const person = this.mode === "human";
    const movedAt = this.moved?.at;
    this.moved = conv.handoffTransfer;
    // A waiting request moved to another group: where it went, and it waits with no limit now. One a person had taken is
    // told as it comes back from them (setMode).
    if (transfer && movedKey && was && this.mode === "assistant" && transfer.at !== movedAt && !this.chat.noted(movedKey)) {
      const [text, extra] = movedNotice(this.d.env.t, transfer);
      this.notice(text, movedKey, extra);
    }
    this.setMode(conv.mode ?? "assistant", conv.agentName ?? null, true, ended, once);
    this.track(conv);
    // They are done: what another tab asked the assistant since.
    if (person && assistant) void this.chat.catchUp();
    // The card to change the request's group (1.0.56) goes with the wait. An offer made as the wait ended (the server offers
    // once nothing waits; its event may come first): open now.
    if (was && !this.waiting) {
      this.closeOffers();
      for (const m of this.chat.messages)
        if (m.proposal && !m.proposal.open && this.offered(m)) {
          m.proposal.open = true;
          this.d.view.changed(m);
        }
    }
  }

  /**
   * The wait as the server says (1.0.47): waiting or not, since when, until when; also a request made in another tab.
   * Older servers do not say: as before.
   */
  private track(conv: Conversation) {
    if (conv.handoffRequestedAt) this.askedAt = askedAt(conv);
    if (conv.handoffWaitingSince === undefined) return;
    const waiting = !!conv.handoffWaitingSince && (conv.mode ?? "assistant") === "assistant";
    const given = waiting && !!conv.handoffContactLeft;
    // A contact left in another tab: the line of thanks in place of the form here too.
    if (given !== this.contactGiven) for (const m of this.chat.messages) if (m.contacts || m.handoff) this.d.view.changed(m);
    this.contactGiven = given;
    if (waiting && !this.waiting) {
      this.lastEnded = null;
      this.closeOffers();
    }
    this.waiting = waiting;
    this.times(conv);
    this.sync();
    this.d.view.syncHandoff();
  }

  /** Since when the visitor waits and until when, as the server says (none: not waiting, or no limit). */
  private times(conv: Conversation) {
    this.waitingSince = Date.parse(conv.handoffWaitingSince ?? "") || null;
    this.expiresAt = Date.parse(conv.handoffExpiresAt ?? "") || null;
    // Servers before 1.0.56 name the group only once moved; an update that names none moves nothing.
    const to = conv.handoffTeam === undefined ? conv.handoffTransfer?.team : conv.handoffTeam;
    if (!this.waitingSince || to !== undefined) this.team = to;
  }

  /**
   * The text when nobody joined within the limit (the server's, in the language in use): that they are busy only while
   * someone from the team is online, else that nobody could answer (1.0.54).
   */
  private busyText(): string {
    const h = handoffTexts(this.d.env);
    return (availability(this.d.env)?.open === false && h?.none) || h?.busy || this.d.env.t.backToAssistant;
  }

  /**
   * Who answers now; `ended`: how the request for a person ended, if it did (closed, handed back, at its limit, cancelled).
   * `notify` adds a notice when this changes something for the visitor; `key`: the event it comes from.
   */
  setMode(mode: "assistant" | "human", agentName: string | null, notify: boolean, ended: Conversation["handoffEnded"] = null, key?: string) {
    const joined = mode === "human" && (mode !== this.mode || agentName !== this.agentName);
    // Back to the assistant: a person handed it back, or the request ended while the visitor was waiting.
    const left = mode === "assistant" && this.mode === "human";
    const back = left || (mode === "assistant" && this.waiting && !!ended && ended !== this.lastEnded);
    if (mode === "human") this.lastEnded = null;
    else if (ended) this.lastEnded = ended;
    // A person joined: no offer of one stays open.
    if (mode === "human") this.closeOffers();
    // Handed back ("released"): servers before 1.0.47 keep the request waiting (track() follows newer ones). Else no longer waiting.
    if (mode === "human" || back) this.waiting = back && ended === "released";
    this.mode = mode;
    this.agentName = agentName;
    this.sync();
    this.d.view.modeChanged();
    if ((joined || back) && notify) {
      const t = this.d.env.t;
      const moved = left && !ended ? this.moved : undefined;
      // At the limit, whether someone of the team is online is as the settings say once read again (1.0.54).
      const text = () =>
        joined
          ? t.agentJoined.replace("{name}", agentName ?? "")
          : moved
            ? movedNotice(t, moved)[0]
          : ended === "resolved"
            ? t.handoffClosed
            : ended === "released"
              ? t.handoffReleased
              : ended === "expired"
                ? this.busyText()
                : ended === "cancelled"
                  ? t.handoffCancelled
                  : t.backToAssistant;
      // Its text is news like a person's reply: a badge on the closed chat's button.
      const expired = (said: string) => {
        if (!joined && ended === "expired") this.d.view.unread(said);
        return said;
      };
      this.notice(
        joined
          ? text()
          : !key
            ? // A message that found the person gone (no event): as the view shows now (paused, by the settings last read).
              ((said) => (this.d.view.pausedOnScreen() ? t.handoffLeft : said))(expired(text()))
            : // Back to the assistant (closed, handed back): unless the widget was paused meanwhile, which its settings, read
              // when the chat opened, may not say yet. Then the paused view takes the input's place and says what can be done
              // (the request stays in the queue, or try again later); the notice says only what happened, read out with it
              // (nothing for a request nobody took, handed back: the paused text says it all).
              this.d.view.readPaused(this.read).then((said): Notice => {
                const x = expired(text());
                return said === null ? x : [ended === "resolved" ? t.handoffClosedPaused : left ? t.handoffLeft : "", said];
              }),
        key,
        // At the limit: the office's contacts after the text; after a move, as movedNotice says. Closed by the team: marked
        // so (views/end.ts), not by its words.
        !joined && ended === "expired"
          ? { contacts: true }
          : moved
            ? movedNotice(t, moved)[1]
            : !joined && ended === "resolved" && (!!key || !this.d.view.pausedOnScreen())
              ? { resolved: true }
              : undefined,
      );
    }
  }

  /**
   * A notice in the conversation (none when empty), read out with `more` after it, if given; after the one still waiting
   * for its text, if any (none once it was left).
   */
  private notice(text: Notice | Promise<Notice>, key?: string, extra?: Partial<ViewMessage>) {
    const id = this.chat.conversationId;
    const say = (notice: Notice) => {
      if (id !== this.chat.conversationId || this.chat.destroyed) return;
      const [text, more] = typeof notice === "string" ? [notice] : notice;
      if (text) this.chat.append(localMessage("notice", text, extra), key, true);
      const all = [text, more].filter(Boolean).join(" ");
      if (all) this.d.view.announce(all);
    };
    if (typeof text === "string" && !this.waitingNotice) return say(text);
    const next: Promise<void> = (this.waitingNotice ?? Promise.resolve())
      .then(() => text)
      .then(say)
      .finally(() => {
        if (this.waitingNotice === next) this.waitingNotice = null;
      });
    this.waitingNotice = next;
  }

  /** A loaded conversation: its mode, and whether a person was asked for and has not joined yet. */
  resume(id: string, conv: Conversation) {
    const ended = conv.handoffEnded;
    this.mode = conv.mode ?? "assistant";
    this.agentName = conv.agentName ?? null;
    this.lastEnded = ended ?? null;
    // From 1.0.47 the server says whether the visitor waits. Before: a request not ended, or handed back (an unknown end
    // counts as ended); servers before 1.0.42 do not say how a request ended: still waiting while nobody has written.
    this.waiting =
      conv.handoffWaitingSince !== undefined
        ? !!conv.handoffWaitingSince && this.mode !== "human"
        : !!conv.handoffRequestedAt &&
          this.mode !== "human" &&
          (ended === undefined ? !this.chat.messages.some((m) => m.author) : ended === null || ended === "released");
    this.askedAt = askedAt(conv);
    this.contactGiven = this.waiting && !!conv.handoffContactLeft;
    this.times(conv);
    this.offers(this.chat.messages);
    this.missedEnd(conv);
    // Moved to another group meanwhile: told as a move seen as it happens (updated).
    const move = this.waiting && conv.handoffTransfer;
    if (move) this.missed(`moved:${move.at}`, ...movedNotice(this.d.env.t, move));
    this.sync();
    this.d.view.modeChanged();
    this.d.view.syncHandoff();
    if (conv.handoffRequestedAt || conv.mode === "human") this.follow(id);
  }

  /**
   * A wait that ended at its limit while no page of this browser showed the conversation: its text and the contacts at the
   * end, unless the conversation went on after that end (the visitor moved on), as the server says. Once per request.
   */
  private missedEnd(conv: Conversation) {
    if (conv.handoffEnded !== "expired" || !conv.handoffRequestedAt) return;
    // Older servers do not say when it ended: as if nothing came after.
    const end = Date.parse(conv.handoffEndedAt ?? "");
    if (this.chat.messages.some((m) => m.role !== "notice" && Date.parse(m.createdAt) > end)) return;
    this.missed(`end:${askedAt(conv)}`, this.busyText(), { contacts: true });
  }

  /** What happened while no page here showed the conversation, at its end; once, by `key`. */
  private missed(key: string, text: string, extra?: Partial<ViewMessage>) {
    if (this.chat.noted(key)) return;
    this.chat.messages.push(localMessage("notice", text, extra));
    this.chat.noteLast(key);
  }

  // ---------------------------------------------------------------- offers of a person (1.0.47)
  /** The offers in messages read from the server: still open, and how the visitor answered them. */
  offers(list: ViewMessage[]) {
    for (const m of list) if (m.proposal) Object.assign(m.proposal, { open: this.offered(m), said: this.said(m) });
  }

  /**
   * Whether an offer is still open: it is the newest message, nobody was asked for after it (or is being waited for),
   * nobody handles the conversation, and the visitor did not answer it in this browser. Both times are the server's; an
   * offer still being written (its time is this device's until it is complete) is newer than any request.
   */
  offered(vm: ViewMessage): boolean {
    const newest = [...this.chat.messages].reverse().find((m) => m.role !== "notice");
    const askedSince = vm.status !== "streaming" && !!this.askedAt && Date.parse(this.askedAt) >= Date.parse(vm.createdAt);
    return newest === vm && !this.waiting && this.mode !== "human" && !askedSince && !this.said(vm);
  }

  /**
   * Whether the person button asks first (1.0.47): the settings say so and give the card's texts. Not while a request
   * would not reach the team (1.0.54, outside the hours in contact mode): it shows the office's contacts at once. Nor in a
   * conversation whose request finds its group by itself (1.0.56): the server says what to ask (request).
   */
  confirming(): boolean {
    const h = this.d.env.cfg?.handoff;
    return !!h?.confirm && !(h.auto && this.chat.conversationId) && (h.availability?.recorded !== false || !!h.teams?.length) && !!cardTexts(this.d.env);
  }

  /** The person button's card in the conversation (nothing sent; `texts`: the server's, 1.0.56), or the card already open, which takes the focus again. */
  offer(quiet = false, texts?: ProposalTexts) {
    const open = this.chat.messages.find((m) => m.proposal?.open);
    if (open) {
      open.proposal!.focus = true;
      open.proposal!.quiet = quiet;
      this.d.view.changed(open);
      return;
    }
    this.chat.append(localMessage("notice", "", { proposal: { open: true, focus: true, quiet, texts } }));
  }

  /**
   * The visitor said No to an offer (or pressed Escape): nothing is sent. A Yes another tab kept for it stays: a person
   * was asked (its event may not be here yet).
   */
  decline(vm: ViewMessage) {
    this.closeOffer(vm, this.said(vm) || "n");
  }

  /** The visitor's answers to offers kept in this browser: `y` or `n`, then the message's id. */
  private answers(): string[] {
    try {
      const v: unknown = JSON.parse(this.d.client.get("offers") ?? "[]");
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }

  /** How the visitor answered an offer in this browser: Yes (`y`, `l` while nobody could answer), No (`n`), or not. */
  private said(vm: ViewMessage): "y" | "n" | "l" | undefined {
    return this.answers().find((x) => x.slice(1) === vm.id)?.[0] as "y" | "n" | "l" | undefined;
  }

  /**
   * An offer answered (`said`: No, or Yes once a person was asked) or gone by. The visitor's answer stays as a line, kept
   * in this browser so a reload shows it and offers it no more: after the person button's card, or in the assistant's
   * card (a card gone by shows its heading), in the card's language (1.0.54). The person button's card goes, unless it
   * offered the office's contacts while nobody could answer (1.0.54): it stays with them, without its buttons, unless the
   * request was left (its notice has them then).
   * Answered No before anything was said, no line: the start screen is back as it was (a line there would stay above every
   * new start); a card kept with the office's contacts has it in place of its buttons.
   */
  closeOffer(vm: ViewMessage, said?: "y" | "n" | "l") {
    const p = vm.proposal;
    if (!p) return;
    if (said && vm.id) this.d.client.set("offers", JSON.stringify([...this.answers().filter((x) => x.slice(1) !== vm.id), said + vm.id].slice(-ANSWERS_KEPT)));
    if (vm.role === "notice") {
      const { env } = this.d;
      const ho = env.cfg?.handoff;
      const x = cardTexts(env, p.texts);
      const keep = said !== "l" && x?.nobody && (ho?.url || ho?.phone || ho?.email);
      if (keep) {
        Object.assign(p, { open: false, busy: false, focus: false });
        this.d.view.changed(vm);
      } else this.chat.remove(vm);
      const t = env.in?.(x?.lang)[0] ?? env.t;
      const latest = last(this.chat.messages);
      if (said === "n" && latest?.role === "notice" && latest.content === t.offerNo) return;
      if (said === "n" && !keep && this.chat.messages.every((m) => m.role === "notice")) return;
      // After the card that changes the group (1.0.56), no line: the notice says where the request is.
      if (said && !p.texts?.label) this.chat.append(localMessage("notice", saidText(t, said)));
      return;
    }
    Object.assign(p, { open: false, busy: false, focus: false, said: said ?? this.said(vm) });
    this.d.view.changed(vm);
  }

  /** Every open offer closes: a person was asked for or joined, or the visitor moved on (`kept`: in another tab; the person button's card opened here stays). */
  closeOffers(kept = false) {
    for (const m of [...this.chat.messages]) if (m.proposal?.open && !(kept && m.role === "notice")) this.closeOffer(m);
  }

  /**
   * Another tab kept an answer: an offer answered there shows that answer here too, open, gone by meanwhile (that tab's
   * wait may come first) or answered No (that tab's Yes, sent before, was taken). A Yes taken stays, and is kept again
   * over a No: a person was asked. An offer whose answer is not kept (none, or pushed out by newer ones) keeps what it shows.
   */
  answersKept() {
    for (const m of this.chat.messages) if (m.proposal && this.said(m) && this.said(m) !== m.proposal.said) this.closeOffer(m, m.proposal.said !== "n" ? m.proposal.said : undefined);
  }

  /** A new conversation: the assistant answers, nobody asked for. */
  reset() {
    this.unfollow();
    this.waiting = false;
    this.lastEnded = null;
    this.waitingSince = this.expiresAt = this.askedAt = this.elsewhere = null;
    this.contactGiven = this.away = false;
    this.team = undefined;
    this.setMode("assistant", null, false);
  }

  // ---------------------------------------------------------------- the open request, kept in the browser
  /** The open request kept in the browser (any conversation of this widget); one idle too long is forgotten. */
  note(): HandoffNote | null {
    let n: HandoffNote | null = null;
    try {
      n = JSON.parse(this.d.client.get("handoff") ?? "null") as HandoffNote | null;
    } catch {
      /* unreadable: forgotten below */
    }
    if (n && typeof n.c === "string" && Date.now() - Math.max(n.t ?? 0, typeof n.o === "number" ? n.o : 0) < HANDOFF_NOTE_MAX_MS) return n;
    if (this.d.client.get("handoff") !== null) this.clearNote();
    return null;
  }

  /** Updates the kept request, if any; `active`: a message or a change (not bookkeeping), so it is kept longer. */
  keep(patch: Partial<HandoffNote>, active = false) {
    const n = this.note();
    if (n) this.saveNote({ ...n, ...patch }, active);
  }

  clearNote() {
    this.saveNote(null);
  }

  private saveNote(n: HandoffNote | null, active = true) {
    this.d.client.set("handoff", n ? JSON.stringify({ ...n, t: active || !n.t ? Date.now() : n.t }) : null);
  }

  /** Keeps the request for the next pages while it is open, and plans a check at the wait's limit. */
  private sync() {
    const id = this.chat.conversationId;
    const n = this.note();
    if (id && this.open) {
      if (n?.c !== id) this.saveNote({ c: id });
    } else if (n) this.clearNote();
    const limit = this.waiting && this.mode !== "human" ? this.expiresAt : null;
    // The server ends the wait at its limit and says so; should nothing say it, the server is asked a little after (by
    // the server's clock).
    if (!limit) {
      clearTimeout(this.checkTimer);
      this.checking = null;
    } else if (limit !== this.checking) {
      clearTimeout(this.checkTimer);
      this.checking = limit;
      this.checkTimer = setTimeout(() => this.check(limit, 0), Math.max(0, limit + EXPIRY_CHECK_MS - this.d.client.now()));
    }
  }

  /** The wait's state from the server, past its limit `limit` (a few tries, while it still says the visitor waits). */
  private check(limit: number, tries: number) {
    if (!this.waiting || this.expiresAt !== limit || this.chat.destroyed) return;
    const again = () => {
      if (this.expiresAt === limit && tries < 3) this.checkTimer = setTimeout(() => this.check(limit, tries + 1), 2 * EXPIRY_CHECK_MS);
    };
    this.reread().then(again, again);
  }

  /** How the conversation stands, from the server. */
  private async reread() {
    const { seen } = this;
    const id = this.chat.conversationId!;
    const conv = await this.d.client.getConversation(id);
    // An update came meanwhile (a person joined, the end itself): it is newer than this answer.
    if (id === this.chat.conversationId && !this.chat.destroyed && seen === this.seen) this.updated(conv);
  }

  /** The visitor cancels their waiting request (1.0.47); its end shows as the server tells it. Rejects when refused. */
  async cancel() {
    const id = this.chat.conversationId;
    if (!id || !this.waiting) return;
    const conv = await this.chat.withAck(id, () => this.d.client.cancelHandoff(id));
    if (id !== this.chat.conversationId || this.chat.destroyed) return;
    this.cancels++;
    const seen = ++this.seen;
    // With its notice, in one step; unless the conversation's stream said it, or something newer, meanwhile.
    await this.settled(() => seen === this.seen && id === this.chat.conversationId && !this.chat.destroyed && this.updated(conv));
  }
  /** Requests cancelled here. */
  private cancels = 0;

  /** In human mode messages go to the person, with the files picked (1.0.50); no AI answer is generated. */
  async sendToPerson(content: string, files: PendingFile[] = []): Promise<void> {
    const { chat } = this;
    const { client, view } = this.d;
    const user = localMessage("user", content, files.length ? { images: chat.shownFiles(files) } : undefined);
    const conv = chat.conversationId!;
    // A new chat or another conversation opened meanwhile (also while the acknowledgement is sent): the message, sent
    // to the person in this one, still goes there, but nothing of its outcome shows in the chat open now.
    const left = () => chat.conversationId !== conv;
    const had = new Set(chat.messages.map((m) => m.id));
    this.sending.set(user, files);
    chat.append(user);
    try {
      const m = await chat.withAck(conv, async () => (files.length ? client.sendMessage(conv, content, await chat.uploadFiles(conv, files)) : client.sendMessage(conv, content))).catch(async (err: unknown) => {
        // No answer came, but the server has it: sent. It has no key to send it again by, so only the visitor does that.
        const m = err instanceof ApiError && !refused(err) && (await this.arrived(conv, user, had));
        if (!m) throw err;
        return m;
      });
      // Sent with the message: sending it again uploads them again.
      for (const p of files) p.uploaded = undefined;
      // The echo on the event stream may have arrived first and appended a copy.
      const echo = chat.messages.find((x) => x !== user && x.id === m.id);
      // Taken for another message alike, still on its way: that one waits for its own.
      if (echo && this.sending.has(echo)) echo.id = null;
      else if (echo) chat.remove(echo);
      user.id = m.id;
      if (m.content !== content) {
        user.content = m.content;
        view.changed(user);
      }
    } catch (err) {
      if (errIs(err, 409) && !left()) await this.personGone(conv);
      chat.remove(user);
      if (left()) return;
      if (err instanceof UploadFailed) {
        // Nothing was sent: the files back in the tray with the reason, the message back in the box.
        view.filesBack(files, content, uploadCode(err.reason) === "files_unavailable");
        return;
      }
      if (errIs(err, 409)) {
        // The person handed the conversation back in the meantime: to the assistant, unless another message went there
        // already, or the widget is paused (the paused view shows): then it stays, marked as not sent, its text in the box.
        if (view.pausedOnScreen()) {
          user.unsent = true;
          chat.append(user);
          // Files meant for the person never go to the assistant by themselves: the visitor sends them again, or not.
        } else if (!chat.answering && !chat.sendWaiting && !files.length) return chat.send(content, false, files);
      } else if (needsSignIn(err)) view.signIn();
      // Not acknowledged (a newer notice, or asked again after some days): the notice shows.
      else if (!chat.ackRefused(err)) view.banner(errIs(err, "timeout") ? this.d.env.t.messageNoAnswer : errorText(this.d.env.t, err));
      // Not sent: back in the box, to send again (or next, after the other message), the files back in the tray.
      if (files.length) view.filesBack(files, content, false);
      else view.putBack(content);
    } finally {
      this.sending.delete(user);
    }
  }

  /**
   * The server says that no person has the chat any more: how that came (closed, handed back, moved to another group) is
   * told by its event, on its way as this answer came, else read; when neither says, only that the assistant is back. Told
   * before the message goes on, so it stands above it.
   */
  private async personGone(id: string) {
    const untold = () => this.mode === "human" && id === this.chat.conversationId;
    for (let i = 0; i < 4 && untold() && !this.held; i++) await new Promise((go) => setTimeout(go, 100));
    if (untold() && this.held) this.release();
    // Read, and still a person: another one has it meanwhile.
    const read = !untold() || (await this.reread().then(() => true, () => false));
    if (!read && untold()) this.setMode("assistant", null, true);
    await this.waitingNotice;
  }

  /** The messages to the person on their way, with their files. */
  private readonly sending = new Map<ViewMessage, PendingFile[]>();

  /** `m`, as the server has it, is message `user`, on its way: the same text and the same files. */
  private same(m: Message, user: ViewMessage): boolean {
    const files = this.sending.get(user) ?? [];
    const stored = m.attachments ?? [];
    return m.role === "user" && sameText(m.content, user.content) && stored.length === files.length && files.every((p) => stored.some((a) => a.id === p.uploaded?.id));
  }

  /**
   * Message `user`, whose sending got no answer, as the server has it, if it does: a new one of the visitor's (`had`: those
   * before), none that another message on screen is.
   */
  private async arrived(conv: string, user: ViewMessage, had: Set<string | null>): Promise<Pick<Message, "id" | "content"> | undefined> {
    // Its echo on the conversation's stream came.
    if (user.id) return { id: user.id, content: user.content };
    const page = await Promise.race([this.d.client.listMessages(conv).catch(() => null), pause(ARRIVED_MS, new AbortController().signal)]);
    const m = page?.items.find((x) => !had.has(x.id) && !this.chat.messages.some((o) => o.id === x.id) && this.same(x, user));
    if (m) user.id = m.id;
    return m;
  }

  /**
   * The visitor asks for a person, once the privacy notice is acknowledged; `offer`: the card they answered Yes (1.0.47;
   * the assistant's is sent by its id). True when asked; rejects when the request fails. `quiet`: a card shown for it, as offer().
   */
  async request(offer?: ViewMessage, team?: string | null, quiet?: boolean): Promise<boolean> {
    const { chat } = this;
    const { client, ctx, view } = this.d;
    await this.d.ready();
    if (!view.inChat()) view.showChat();
    if (view.ackNeeded()) {
      view.askAck();
      return false;
    }
    const { resets } = chat;
    const conversationId = await chat.ensureConversation();
    // A new chat started meanwhile (also while the acknowledgement is sent): nobody is asked, nothing is shown in it. In
    // another conversation, opened while this one was made, the visitor reads that nobody was asked.
    const left = () => chat.conversationId !== conversationId;
    if (left()) {
      if (resets === chat.resets) throw new ApiError(0, "network", "left");
      return false;
    }
    const { seen, cancels } = this;
    // It still holds: the server said nothing since, or that the visitor waits (not cancelled, nor ended meanwhile).
    const holds = () => seen === this.seen || this.waiting;
    /** Asked: the page hears it, the card and the notice say it. `late`: the visitor was told that it failed. */
    const taken = (r: HandoffResult, late?: boolean) => {
      // The page hears it also when the visitor opened another chat meanwhile (then nothing shows there).
      // With operator hours (1.0.49) also whether it was passed on and when the team is back.
      ctx.emit("handoff", { conversationId, trigger: "visitor", message: r.message, url: r.url, ...hoursOf(r) });
      if (left()) return;
      // Asked: the card answered Yes becomes its line, also when something closed it while the request was sent (only now,
      // a request that failed asked nobody); other offers go by. Before the request's notice.
      if (offer) this.closeOffer(offer, cardTexts(this.d.env, offer.proposal?.texts)?.nobody ? "l" : "y");
      this.closeOffers();
      // With the group chosen (1.0.55), which a contact left under it goes to also after a reload (the notice is kept with it).
      const handoff = handoffOf(r, team);
      chat.append(localMessage("notice", "", { handoff }), undefined, late);
      // Outside operator hours and not passed on (1.0.49): the message and the office's contacts only; nobody is waited for.
      if (r.recorded === false) return view.announce(handoffParts(handoff));
      this.team = r.team?.name ?? this.d.env.cfg?.handoff?.teams?.find((g) => g.id === team)?.name;
      this.asked(r);
      // As the box shows it, each part in its language, then the strip's first line: the visitor waits, or the request was
      // left for the team (1.0.54), in the request's language (1.0.54).
      const [t, lang] = this.d.env.in?.(langOf(handoff)) ?? [this.d.env.t];
      view.announce(this.mode === "human" ? handoffParts(handoff) : [...handoffParts(handoff), { text: `${this.left ? this.leftText(t) : t.handoffWaiting}.`, lang }]);
      view.syncHandoff();
      this.follow(conversationId);
    };
    let r: HandoffResult | null;
    try {
      r = await chat.withAck(conversationId, async () =>
        left()
          ? null
          : this.sent(
              conversationId,
              (newest) => client.handoff(conversationId, offer?.id ?? undefined, team, offer ? undefined : this.d.env.cfg?.handoff?.auto, this.waiting || undefined, () => newest() && holds()),
              (r) => holds() && taken(r, true),
            ),
      );
    } catch (err) {
      // The visitor is asked first (1.0.56): whether they want a person, naming the group, or which group.
      const card = (err as { details?: { card?: ProposalTexts } }).details?.card;
      if (card) return left() || this.offer(quiet, card), false;
      // The group chosen is no longer offered (1.0.55): nobody was asked; the card asks again with the groups of now.
      if (!teamGone(err)) throw err;
      if (!left()) await this.regroup(offer);
      return false;
    }
    // Cancelled while it was on its way: the server's answer is of before that.
    if (!r || cancels !== this.cancels) return false;
    taken(r);
    return true;
  }

  /**
   * The group chosen is no longer offered (1.0.55: removed, or the assistant offers none now; nothing was recorded): the
   * settings are read again and the person button's card shows the groups of now, first saying the choice is gone; without
   * a card to show, that line alone. `card`: the card it was chosen on (an assistant's goes by, the person button's is
   * drawn again); none from the leave-a-contact form.
   */
  async regroup(card?: ViewMessage) {
    const id = this.chat.conversationId;
    await this.d.ready(true).catch(() => {});
    if (id !== this.chat.conversationId || this.chat.destroyed) return;
    const again = !!cardTexts(this.d.env);
    if (card?.proposal?.open && (card.role !== "notice" || !again)) this.closeOffer(card);
    if (!again) return this.chat.append(localMessage("notice", this.d.env.t.teamGone));
    this.offer(!!card?.proposal?.quiet);
    const open = this.chat.messages.find((m) => m.proposal?.open)!;
    open.proposal!.gone = true;
    this.d.view.changed(open);
  }
}

/** The operator-hours fields of a request's answer, for the page's `handoff` event: only those the server sent (1.0.49). */
export const hoursOf = (r: Pick<HandoffResult, "recorded" | "opensAt">) => ({
  ...(r.recorded !== undefined ? { recorded: r.recorded } : {}),
  ...(r.opensAt !== undefined ? { opensAt: r.opensAt } : {}),
});

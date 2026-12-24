/**
 * The channel core: knows no provider. It stores what arrives before answering the provider, turns incoming messages
 * into questions (or into messages to the person handling the chat), turns what the conversation stores into outgoing
 * texts, and sends them in order with retries. The rules are in docs/channels.md; every answer follows what the widget
 * does (pause, privacy acknowledgement, the offer of a person and its wait, operator hours, the office's contacts, the
 * sources), written as text.
 *
 * Never lose, rarely repeat: every incoming message and every outgoing text is a row before anything is done with it.
 * One worker per process takes one thread at a time under a lease (so several processes share the work), woken by a
 * signal (a webhook call, a finished answer, a conversation event) and by a sweep every minute for what a signal
 * missed. A crash between sending and writing "sent" can send one text twice; nothing is lost.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { ErrorCode, isTerminalEvent, type Attachment, type ChannelCapabilities, type Citation, type HandoffCard, type HandoffResult, type PublicTeam } from "@m-ai-a/protocol";
import { liftStatementLimit, type Sql } from "../db/pool.js";
import {
  channelSubject,
  createConversation,
  getAssistant,
  GONE_COLUMNS,
  goneRows,
  handoffEnded,
  handoffEndedAt,
  handoffOf,
  insertMessage,
  tenantOperatorHours,
  toConversation,
  toMessage,
  touchConversation,
  VISITOR_WAITING,
  visitorWaitingSince,
  waitExpiry,
  type AssistantRow,
  type ConversationRow,
  type GoneRow,
  type WidgetRow,
} from "../db/store.js";
import { cachedSector } from "../lib/sector.js";
import type { Services } from "../http/env.js";
import type { GoneConversation } from "../runs/events.js";
import { addressOf, labelWordings, LANGUAGES, messages, visitorLanguage, type Language } from "../i18n/messages.js";
import type { FailureCode, Messages } from "../i18n/languages/types.js";
import { LANGUAGE_FILES } from "../i18n/languages/index.js";
import type { ChannelMessages } from "../i18n/languages/types.js";
import { publicTextsOf, urlLabelIn } from "../i18n/versions.js";
import { eraseWords, recordAudit } from "../lib/audit.js";
import { ApiError } from "../lib/errors.js";
import { newId } from "../lib/ids.js";
import { ackAccepts, ackGiven, ackNotice, ackVersion, privacyAckOf, type PrivacyAck } from "../lib/privacyAck.js";
import { emitSubjectErased, emitWebhook } from "../webhooks/webhooks.js";
import { postVisitorMessage, recordAck, startAnswer, titleFrom } from "../runs/ask.js";
import { movedAway, requestHandoff, teamNow, type TeamNow } from "../runs/handoff.js";
import { cutAfterSteps, stepsLine, type ToolLogEntry } from "../runs/steps.js";

/** A group chosen on a card that is no longer offered (1.0.55, 409 team_not_offered): nothing was recorded. */
const teamGone = (err: unknown): boolean =>
  err instanceof ApiError && err.code === ErrorCode.Conflict && (err.details as { reason?: unknown } | undefined)?.reason === "team_not_offered";
import { publicTeams } from "../inbox/autoTeam.js";
import { contactsOfTeam, getTeam, hoursForTeam, listTeams, offeredTeams, teamSettings } from "../inbox/teams.js";
import { cancelRequest, endWait } from "../runs/handoffWaits.js";
import { anyDestination, availabilityText, hoursStatus } from "../runs/hours.js";
import type { ChannelAdapter, Choice, Connection, InboundMedia, InboundMessage, InboundRequest, SendResult, UnreadKind } from "./adapter.js";
import { adapterOf } from "./adapters/index.js";
import { erasedSince, keepErasure, lockAddress } from "./erasure.js";
import { connectionDeps, connectionForCall, noReplyAfterJoined, noteConnection, resolveConnection, settingsOf, SILENT, type ConnectionRow } from "./store.js";
import { CHANNEL_MEDIA_MAX_BYTES, storeChannelMedia } from "./media.js";
import { composeForChannel, plainForMarkup, sourceLines, toChannelText, type Markup, type Part } from "./text.js";
import { DEFAULT_TIMING, retryDelayMs, type ChannelTiming } from "./timing.js";

export { channelSubject as subjectOf, threadOfSubject } from "../db/store.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface ThreadRow {
  id: string;
  tenant_id: string;
  widget_id: string;
  address: string;
  display_name: string | null;
  locale: string | null;
  conversation_id: string | null;
  last_in_at: Date | null;
  noticed_conversation_id: string | null;
  told_kinds: string[];
  handoff_open: boolean;
  out_cursor_at: Date | null;
  out_cursor_id: string | null;
  ask_refused_since: Date | null;
  opted_out_at: Date | null;
  ack_version: string | null;
  ack_at: Date | null;
  lease_token: string | null;
  created_at: Date;
  updated_at: Date;
}

interface InboundRow {
  id: string;
  provider_message_id: string;
  kind: string;
  text: string | null;
  /** A photo or document (1.0.55): how the provider names it, until it is fetched. */
  media: InboundMedia | null;
  sent_at: Date;
  state: string;
  created_at: Date;
}

/** What an erasure reads of whatever else the person wrote, sent or pressed. */
type Said = Pick<InboundRow, "id" | "kind" | "text" | "sent_at">;
/** An erasure that was confirmed and not done. `no`: their answer is No; `told`: messages with nothing left to answer. */
type Doubt = { no: boolean; told: string[] };

/**
 * What picking an option does (design rule 16: options are opaque ids, never the person's words): ask its label (a
 * suggested question), accept the offer of a person (`proposalId`: the answer that made it) or decline it, acknowledge
 * the privacy notice (`version`), cancel the request for a person, or leave the request to the team (the
 * leave-a-contact form of the widget: the chat is the way back), or see the groups to change the one a request went to by
 * itself (1.0.56; `teamId`, that group), or, asked whether to erase their data (1.0.55), erase it
 * or keep it.
 */
export type ChoiceAction =
  | { type: "ask" }
  | { type: "handoff"; proposalId: string | null; teamId?: string | null }
  | { type: "no" }
  | { type: "ack"; version: string }
  | { type: "cancel" }
  | { type: "leave"; teamId?: string | null }
  /** Another group than the one a request went to by itself (1.0.56, `teamId`); with `proposalId`, before it is made: the card's. */
  | { type: "change"; teamId: string | null; proposalId?: string | null }
  /** `at`: when the question was asked (1.0.55): an old confirmation asks again. */
  | { type: "erase"; at?: number }
  | { type: "keep" };

/** The card's texts as a run's `handoff.proposed` stored them, with its groups (1.0.55). */
type CardData = Pick<HandoffCard, "question" | "line" | "yes" | "no" | "teams" | "proposedTeamId" | "team" | "changeLabel">;

export interface StoredChoice extends Choice {
  action: ChoiceAction;
  /**
   * Sent as numbered lines, not as buttons (1.0.55): a number answers it. Always so for a card with groups, as for
   * options the channel cannot show as buttons.
   */
  numbered?: boolean;
}

export interface OutboundRow {
  id: string;
  seq: string;
  thread_id: string;
  conversation_id: string | null;
  source: string;
  kind: string;
  text: string;
  choices: StoredChoice[] | null;
  state: "waiting" | "sent" | "failed" | "kept";
  attempts: number;
  next_attempt_at: Date;
  provider_message_id: string | null;
  error: string | null;
  created_at: Date;
  sent_at: Date | null;
}

/** The source of a reply's text number `i` (from 0), when one went in several. */
const pieceSource = (source: string, i: number): string => (i === 0 ? source : `${source}#${i + 1}`);

/** The source of the line of a request's latest move, while the person waits after it (1.0.55); null: no such line to tell. */
const movedSource = (conv: ConversationRow): string | null =>
  conv.handoff_transferred_at && visitorWaitingSince(conv) ? `moved:${conv.id}:${conv.handoff_transferred_at.getTime()}` : null;

/** Which line tells the person that a kind of message is not read; when it is said again: unreadDue(). */
const UNREAD_GROUP: Record<UnreadKind, "audio" | "image" | "file" | "other"> = {
  audio: "audio",
  image: "image",
  video: "image",
  sticker: "image",
  file: "file",
  location: "other",
  contact: "other",
  other: "other",
};

/**
 * The words of a whole message: in small letters, full-width or composed any way, without characters nobody sees, and
 * without what stands around them (the quotes, stars or slash of «write "STOP"», a full stop, an emoji, with the marks
 * that make a sign an emoji: ❤️, ⚠️). Read once from the start, so a long row of signs costs its length and no more.
 */
export function asWords(text: string | null): string {
  const s = (text ?? "").normalize("NFKC").replace(/[\p{Cf}\p{Variation_Selector}\u20e3]/gu, "").toLowerCase();
  const from = s.search(/[\p{L}\p{N}]/u);
  if (from < 0) return "";
  let to = from;
  for (const m of s.slice(from).matchAll(/[\p{L}\p{N}\p{M}]+/gu)) to = from + m.index + m[0].length;
  return s.slice(from, to).replace(/\s+/g, " ");
}

const STOP_WORDS = new Set(LANGUAGES.flatMap((l) => LANGUAGE_FILES[l].messages.channel.stopWords.map((w: string) => asWords(w))));
/** A whole message that asks to receive nothing more ("STOP", "Stop.", «STOP»). */
export const isStopWord = (text: string | null) => !!text && STOP_WORDS.has(asWords(text));

/** Whole messages asking for a copy of the person's conversations, or their erasure, in any language (1.0.55). */
const wordsOf = (pick: (m: ChannelMessages["more"]) => string[]) =>
  new Set(LANGUAGES.flatMap((l) => pick(LANGUAGE_FILES[l].messages.channel.more).map((w: string) => asWords(w))));
const EXPORT_WORDS = wordsOf((m) => m.exportWords);
const ERASE_WORDS = wordsOf((m) => m.eraseWords);
const NO_WORDS = wordsOf((m) => m.noWords);
export const isExportWord = (text: string | null) => !!text && EXPORT_WORDS.has(asWords(text));
export const isEraseWord = (text: string | null) => !!text && ERASE_WORDS.has(asWords(text));
/** A no longer than this, or with a question, says something else too. */
const NO_MAX = 24;
/** The words of a text between spaces, without accents or apostrophes: «dont delete», «nu stergeti». */
const plainWords = (text: string) =>
  ` ${text.toLowerCase().normalize("NFD").replace(/[\p{M}'\u2018\u2019]/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** The wordings that name the deletion, of every language: whole words; in Chinese and Japanese, without spaces, as they are. */
const DONT_ERASE = [...wordsOf((m) => m.dontErase)].map((w) => (/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(w) ? plainWords(w).trim() : plainWords(w)));
/**
 * Whether a message is a no to the question whether to erase, asked in `lang` (1.0.56): a language's no alone, that of
 * `lang` as the first word («No grazie»; in Chinese and Japanese also written together with what follows), or anywhere in
 * it, in any language, a wording that names the deletion («Wait, don't delete»). `more`: it says something else too,
 * which is answered as well.
 */
export function saysNo(text: string | null, lang: Language): { more: boolean } | null {
  const words = asWords((text ?? "").normalize("NFC").replace(/[\u2018\u2019]/g, "'").replace(/^[^\p{L}\p{N}]+/u, ""));
  if (!words) return null;
  if (NO_WORDS.has(words)) return { more: false };
  const rest = LANGUAGE_FILES[lang].messages.channel.more.noWords
    .filter((no) => words.startsWith(no))
    .map((no) => ({ no, rest: words.slice(no.length) }))
    .find(({ no, rest }) => !/^[\p{L}\p{N}']/u.test(rest) || /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]{2,}$/u.test(no))?.rest;
  const said = plainWords(words);
  const dont = DONT_ERASE.find((w) => said.includes(w));
  if (rest === undefined && dont === undefined) return null;
  const others = rest?.length ?? said.length - dont!.length;
  return { more: others > NO_MAX || /[?？؟]/.test(text!) };
}
/** The messages a copy carries at most: the most recent. */
const EXPORT_MAX_MESSAGES = 300;
/** How long a question to erase can be confirmed (1.0.55). */
const ERASE_CONFIRM_MS = 10 * 60_000;
/** How long the line that a kind of message is not read answers the ones after it too, with nothing else sent since (1.0.58). */
const UNREAD_AGAIN_MS = 10 * 60_000;
/** A copy covers the last EXPORT_DAYS days, at most EXPORT_MAX_BYTES of text (1.0.55). */
const EXPORT_DAYS = 30;
const EXPORT_MAX_BYTES = 16_000;

/** A whole message that is a number: it picks a numbered option. */
const NUMBER = /^\s*(\d{1,2})\s*[.)]?\s*$/;

/** Letters and digits only, lower case: a typed option compares equal with other spacing, case or punctuation. */
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The option whose words a person typed (case, spaces and punctuation aside; a label's earlier wording too), or null. */
export function optionByWords<T extends { label: string }>(options: readonly T[], text: string): T | null {
  const words = bare(text);
  return (words && options.find((c) => labelWordings(c.label).some((l) => bare(l) === words))) || null;
}

/** The longest a file the person sent is fetched for. */
const MEDIA_TIMEOUT_MS = 60_000;

/** Incoming messages a person may send in a minute; more are not stored (the provider still gets its 200). */
const INBOUND_PER_MINUTE = 30;
/** A refused call (a wrong signature or token) is logged once a minute per channel: a misconfigured provider retries all day. */
const REFUSED_LOG_MS = 60_000;

/** The replies a person waits for: kept, they are what a request to write again is for. */
const REPLIES = ["answer", "reply", "offer", "handoff"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How long after the person's last message a text still reaches them; null: always. */
const windowMsOf = (caps: Pick<ChannelCapabilities, "replyWindowHours">): number | null => (caps.replyWindowHours === null ? null : caps.replyWindowHours * 3600_000);
const choiceId = () => `c_${randomBytes(9).toString("base64url")}`;

/**
 * The language whose notice a held acknowledgement is of (1.0.50: one version per language, the main one for null);
 * undefined when the widget shows that notice in no language any more. A person on a channel acknowledges the notice in
 * the language their messages read as, which can change from message to message: an acknowledgement of a notice still
 * shown stands, so a reply in another language does not ask again.
 */
function ackLanguage(ack: PrivacyAck, version: string | null | undefined): string | null | undefined {
  return [null, ...Object.keys(ack.versions), ...(ack.earlier?.languages ?? [])].find((l) => ackAccepts(ack, l, version));
}
/** The held acknowledgement is of a notice still shown, and recent enough when the widget asks again after some days. */
function ackHeld(held: Pick<ConversationRow, "privacy_ack_at" | "privacy_ack_version">, ack: PrivacyAck): boolean {
  const l = ackLanguage(ack, held.privacy_ack_version);
  return l !== undefined && ackGiven(held, ack, l);
}

/** What one pass over a thread works with. */
interface Ctx {
  t: ThreadRow;
  widget: WidgetRow;
  assistant: AssistantRow;
  adapter: ChannelAdapter;
  conn: Connection;
  markup: Markup;
  maxText: number;
  buttons: number;
  /** The longest label of a button, and the longest text a message with buttons carries (null: any). */
  buttonLabelMax: number | null;
  /** The longest text in UTF-8 bytes, where the provider counts bytes; null: `maxText` only. */
  maxTextBytes: number | null;
  windowMs: number | null;
  perSecond: number;
  perChatPerSecond: number | null;
  /** Whether the person is shown that an answer is being written. */
  typing: boolean;
  /** Whether a reply kept after the reply window reopens the chat (a paid template), and whether files can be fetched. */
  reopen: boolean;
  media: boolean;
  /** «Waiting for a person» is `queue`: a request waits until someone answers (1.0.55). */
  queued: boolean;
  /** The person may ask for a copy or the erasure of their data by chat command. */
  dataCommands: boolean;
  exportsPerDay: number;
  /** The person's data was erased, in this pass or meanwhile elsewhere: nothing more is done with the thread. */
  erased?: "here" | "elsewhere";
  /** Messages next to a Yes to an erasure that was not done, with nothing more to answer: answered together with it. */
  answered?: Set<string>;
  /** The person was told in this pass that nothing was deleted. */
  saidKept?: boolean;
  conv: ConversationRow | null;
  /** The widget's privacy acknowledgement, null when it asks for none. */
  ack: PrivacyAck | null;
  /** The language of the server's own lines, read once per pass. */
  lang?: Language;
}

/** The chat is another pass's (this one outlived its lease), or ended: this pass writes nothing more of it, and stops. */
class ChatLost extends Error {}

/** The person of the team left as a message for them was being stored (postVisitorMessage): nothing was stored. */
const personLeft = (err: unknown): boolean =>
  err instanceof ApiError && (err.details as { reason?: string } | undefined)?.reason === "assistant_mode";

/** What ask() answers when the organization was suspended since the pass read it. */
const SUSPENDED = Symbol("suspended");

export class ChannelService {
  timing: ChannelTiming = DEFAULT_TIMING;
  private started = false;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  /** One timer per thread: the earliest time it must be looked at again. */
  private readonly scheduled = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
  /** Threads being worked on in this process, and those woken meanwhile (worked on again after). */
  private readonly busy = new Set<string>();
  private readonly dirty = new Set<string>();
  private readonly running = new Set<Promise<void>>();
  private readonly watched = new Map<string, () => void>();
  /** "typing…" repeated while each run this process started is written, by run. */
  private readonly typingTimers = new Map<string, ReturnType<typeof setInterval>>();
  private unsubscribe: (() => void) | null = null;
  /** When each connection and each chat may send next (provider limits; per process). */
  private readonly nextSend = new Map<string, number>();
  /** When a refused call was last logged, per channel widget (per process). */
  private readonly refusedLogged = new Map<string, number>();
  private abort = new AbortController();

  constructor(private readonly s: Services) {}

  private get log(): Logger {
    return this.s.log;
  }

  /** Start working: a sweep now and every `sweepMs`, and wake-ups from webhooks, answers and conversation events. */
  start(opts: { timing?: Partial<ChannelTiming> } = {}): void {
    if (this.started) return;
    this.timing = { ...DEFAULT_TIMING, ...opts.timing };
    this.started = true;
    this.abort = new AbortController();
    const offConversations = this.s.bus.onAnyConversation((conversationId) => void this.wakeConversation(conversationId).catch(() => {}));
    // Answers written, or runs ended, by another instance (or its reaper) wake the thread here too.
    const offRuns = this.s.bus.onAnswerDone((runId) => void this.wakeRun(runId).catch(() => {}));
    this.unsubscribe = () => {
      offConversations();
      offRuns();
    };
    this.sweepTimer = setInterval(() => void this.sweep().catch((err: unknown) => this.log.warn({ err }, "channel sweep failed")), this.timing.sweepMs);
    void this.sweep().catch((err: unknown) => this.log.warn({ err }, "channel sweep failed"));
  }

  /** Stop taking work; what is in progress finishes (a send in flight is aborted and tried again later). */
  async stop(graceMs = 5000): Promise<void> {
    if (!this.started) return;
    this.started = false;
    // This run's sends: a start() made meanwhile has its own.
    const abort = this.abort;
    const running = [...this.running];
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const x of this.scheduled.values()) clearTimeout(x.timer);
    this.scheduled.clear();
    this.unsubscribe?.();
    for (const u of this.watched.values()) u();
    this.watched.clear();
    for (const t of this.typingTimers.values()) clearInterval(t);
    this.typingTimers.clear();
    const deadline = Date.now() + graceMs;
    while (running.some((p) => this.running.has(p)) && Date.now() < deadline) await sleep(50);
    abort.abort();
    await Promise.allSettled(running);
  }

  get active(): boolean {
    return this.started;
  }

  /** Work on a thread now (or again after the pass in progress), in this process. */
  wake(threadId: string, afterMs = 0): void {
    if (!this.started) return;
    if (afterMs > 0) {
      const at = Date.now() + afterMs;
      const known = this.scheduled.get(threadId);
      if (known && known.at <= at) return;
      if (known) clearTimeout(known.timer);
      const timer = setTimeout(() => {
        this.scheduled.delete(threadId);
        this.wake(threadId);
      }, Math.min(afterMs, 2 ** 31 - 1));
      this.scheduled.set(threadId, { at, timer });
      return;
    }
    if (this.busy.has(threadId)) {
      this.dirty.add(threadId);
      return;
    }
    const p = this.work(threadId).finally(() => this.running.delete(p));
    this.running.add(p);
  }

  private async wakeRun(runId: string): Promise<void> {
    if (!this.started || this.watched.has(runId)) return;
    const rows = await this.s.sql<{ id: string }[]>`
      SELECT t.id FROM runs r JOIN channel_threads t ON t.conversation_id = r.conversation_id WHERE r.id = ${runId}`;
    for (const r of rows) this.wake(r.id);
  }

  private async wakeConversation(conversationId: string): Promise<void> {
    if (!this.started) return;
    const rows = await this.s.sql<{ id: string }[]>`SELECT id FROM channel_threads WHERE conversation_id = ${conversationId}`;
    for (const r of rows) this.wake(r.id);
  }

  /**
   * Every thread with something to do: messages waiting either way, a conversation with messages not yet turned into
   * texts (an answer still being written, say), a request for a person or a person's conversation (its end is told), or a
   * reply kept, for which a request to write again may be due (askToWriteAgain). A question about erasing that waits to be
   * put again counts only when a pass can do something with it (putAgain): not while the reply window is closed.
   */
  async sweep(): Promise<void> {
    await this.expireKept();
    // A suspended organization's threads wait, their messages kept, until it is reactivated.
    const rows = await this.s.sql<{ id: string }[]>`
      SELECT t.id FROM channel_threads t JOIN widgets w ON w.id = t.widget_id AND w.kind = 'channel'
        JOIN tenants tn ON tn.id = t.tenant_id AND tn.status = 'active'
      WHERE (t.handoff_open
        OR EXISTS (SELECT 1 FROM channel_inbound i WHERE i.thread_id = t.id AND i.state = 'waiting')
        OR EXISTS (SELECT 1 FROM channel_outbound o WHERE o.thread_id = t.id
                     AND ((o.state = 'waiting' AND o.kind <> 'again') OR (o.state = 'kept' AND o.kind = ANY(${REPLIES}))))
        -- The cursor's time is in milliseconds, so its own message is a little later.
        OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = t.conversation_id
                     AND (t.out_cursor_at IS NULL OR (m.created_at > t.out_cursor_at AND m.id IS DISTINCT FROM t.out_cursor_id)))
        OR EXISTS (SELECT 1 FROM conversations c WHERE c.id = t.conversation_id AND (c.mode = 'human' OR (c.handoff_at IS NOT NULL AND c.handoff_resolved_at IS NULL))))`;
    for (const r of rows) this.wake(r.id);
    const asked = await this.s.sql<(Pick<ThreadRow, "id" | "last_in_at"> & Pick<ConnectionRow, "provider" | "settings">)[]>`
      SELECT t.id, t.last_in_at, cc.provider, cc.settings FROM channel_outbound o JOIN channel_threads t ON t.id = o.thread_id
        JOIN widgets w ON w.id = t.widget_id AND w.kind = 'channel' JOIN channel_connections cc ON cc.widget_id = w.id
        JOIN tenants tn ON tn.id = t.tenant_id AND tn.status = 'active'
      WHERE o.state = 'waiting' AND o.kind = 'again'`;
    for (const t of asked) {
      const adapter = adapterOf(t.provider);
      if (!adapter) continue;
      const settings = settingsOf(adapter, t.settings ?? {});
      const chat = { t, windowMs: windowMsOf(adapter.capabilities({ settings })) };
      if (this.windowOpen(chat) || this.silentTooLong(chat) || settings.dataCommands !== true) this.wake(t.id);
    }
  }

  /**
   * Texts kept for the person's next message longer than CHANNEL_KEPT_DAYS are not sent any more: an answer or a reply
   * days late would be out of date. They count as not delivered, with the error `expired`.
   */
  async expireKept(threadId?: string): Promise<void> {
    const days = this.s.cfg.CHANNEL_KEPT_DAYS;
    if (!days) return;
    await this.s.sql`
      UPDATE channel_outbound SET state = 'failed', error = 'expired'
      WHERE state = 'kept' AND created_at < now() - make_interval(days => ${days}) ${threadId ? this.s.sql`AND thread_id = ${threadId}` : this.s.sql``}`;
  }

  /** Wait until no pass is running in this process (tests). */
  async idle(timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while ((this.running.size || this.dirty.size) && Date.now() < deadline) await sleep(20);
  }

  private async work(threadId: string): Promise<void> {
    this.busy.add(threadId);
    try {
      for (let round = 0; round < 20; round++) {
        this.dirty.delete(threadId);
        const held = await this.pass(threadId);
        // Another process holds the thread: look again shortly (it may finish before seeing what woke us).
        if (!held) {
          this.wake(threadId, 1000);
          break;
        }
        if (!this.dirty.has(threadId)) break;
      }
    } catch (err) {
      this.log.warn({ err, threadId }, "channel thread pass failed");
      this.wake(threadId, 5000);
    } finally {
      this.busy.delete(threadId);
      if (this.dirty.delete(threadId)) this.wake(threadId);
    }
  }

  // ------------------------------------------------------------------ incoming calls

  /**
   * A call from the provider to `/v1/channels/{widgetId}/webhook`: verified, then every message stored (a repeated one
   * is dropped by its id), and only then answered; the work happens afterwards. Also while the channel is off (paused):
   * the provider's first handshake works, and messages are stored so the person hears that it is off (pause_mode
   * `notice`), never answered later. 404 for an unknown widget or one not connected, 503 when its secrets cannot be read.
   */
  async receive(widgetId: string, req: InboundRequest): Promise<{ status: number; body: string; contentType: string }> {
    const text = (status: number, body: string) => ({ status, body, contentType: "text/plain; charset=utf-8" });
    const found = await connectionForCall(this.s.sql, widgetId);
    const adapter = found ? adapterOf(found.conn.provider) : null;
    if (!found || !adapter) return text(404, "not found");
    const conn = resolveConnection(adapter, found.conn, connectionDeps(this.s));
    // Secrets saved under another SECRET_KEY: nothing can be checked. The provider tries again later.
    if (!conn) return text(503, "unavailable");
    if (req.method === "GET") {
      const h = adapter.handshake?.(req, conn);
      return h ? text(h.status, h.body) : text(404, "not found");
    }
    if (!adapter.verify(req, conn)) {
      const now = Date.now();
      if (now - (this.refusedLogged.get(widgetId) ?? 0) >= REFUSED_LOG_MS) {
        if (this.refusedLogged.size >= 10_000) for (const [k, at] of this.refusedLogged) if (now - at >= REFUSED_LOG_MS) this.refusedLogged.delete(k);
        this.refusedLogged.set(widgetId, now);
        this.log.warn({ widgetId, provider: adapter.id }, "channel call refused: its signature or token does not match (logged once a minute per channel)");
      }
      return text(401, "unauthorized");
    }
    const parsed = adapter.parse(req, conn);
    const threads = await this.storeIncoming(found.widget, parsed.messages);
    if (parsed.messages.length) await noteConnection(this.s.sql, widgetId, { in: true });
    for (const id of threads) this.wake(id);
    const r = parsed.response;
    return r ? { status: r.status ?? 200, body: r.body, contentType: r.contentType } : text(200, "ok");
  }

  /** Store incoming messages, each with its thread; returns the threads that got a new message. */
  async storeIncoming(widget: Pick<WidgetRow, "id" | "tenant_id">, msgs: InboundMessage[]): Promise<string[]> {
    const touched = new Set<string>();
    for (const m of msgs) {
      // A provider's repeated call is dropped before the limit is counted: its retries are not the person's messages.
      const [known] = await this.s.sql`SELECT 1 FROM channel_inbound WHERE widget_id = ${widget.id} AND provider_message_id = ${m.id.slice(0, 300)}`;
      if (known) continue;
      const address = m.address.slice(0, 200);
      // The person moved to another number: the old one's thread ends, so whoever is given that number later starts
      // afresh and never gets the earlier person's conversations or copy (their conversations stay, in the Inbox); what
      // the old number sent, delivered again, is dropped as after an erasure (1.0.55).
      if (m.kind === "moved") {
        await this.s.sql.begin(async (tx) => {
          await lockAddress(tx, widget.id, address);
          const gone = await tx`DELETE FROM channel_threads WHERE widget_id = ${widget.id} AND address = ${address} RETURNING id`;
          if (gone.length) await keepErasure(tx, this.s.cfg, widget, address);
        });
        continue;
      }
      // A person who floods the channel: what is over the limit is not stored (nor answered).
      const limited = await this.s.limiter
        .hit(`channel:in:${widget.id}:${m.address}`, INBOUND_PER_MINUTE, 60)
        .then(() => false)
        .catch((err: unknown) => {
          if (err instanceof ApiError && err.code === ErrorCode.RateLimited) return true;
          throw err;
        });
      if (limited) continue;
      const stored = await this.s.sql.begin(async (tx) => {
        // One at a time per address with an erasure (eraseData takes the same lock): what arrives while the person is
        // erased is checked once the erasure is done, and never brings them back (1.0.55).
        await lockAddress(tx, widget.id, address);
        // A person erased: what they sent before the erasure, delivered again, is dropped.
        if (await erasedSince(tx, this.s.cfg, widget.id, address, m.sentAt)) return null;
        // A button answers a message of its thread: with no thread (never one, or erased) it starts nothing.
        if (m.kind === "choice" || m.kind === "reopen") {
          const [thread] = await tx`SELECT 1 FROM channel_threads WHERE widget_id = ${widget.id} AND address = ${address}`;
          if (!thread) return null;
        }
        const [t] = await tx<{ id: string }[]>`
          INSERT INTO channel_threads (id, tenant_id, widget_id, address, display_name, locale)
          VALUES (${newId("thr")}, ${widget.tenant_id}, ${widget.id}, ${m.address.slice(0, 200)}, ${m.name?.slice(0, 200) ?? null}, ${m.locale?.slice(0, 35) ?? null})
          ON CONFLICT (widget_id, address) DO UPDATE SET display_name = COALESCE(EXCLUDED.display_name, channel_threads.display_name),
            locale = COALESCE(EXCLUDED.locale, channel_threads.locale)
          RETURNING id`;
        const [row] = await tx<{ id: string }[]>`
          INSERT INTO channel_inbound (id, tenant_id, widget_id, thread_id, provider_message_id, kind, text, sent_at, media)
          VALUES (${newId("cin")}, ${widget.tenant_id}, ${widget.id}, ${t!.id}, ${m.id.slice(0, 300)}, ${m.kind}, ${m.text?.slice(0, 8000) ?? null}, ${m.sentAt},
                  ${m.media ? tx.json({ ref: m.media.ref.slice(0, 2000), mime: m.media.mime?.slice(0, 100) ?? null, name: m.media.name?.slice(0, 255) ?? null } as never) : null})
          ON CONFLICT (widget_id, provider_message_id) DO NOTHING RETURNING id`;
        if (!row) return null;
        await tx`UPDATE channel_threads SET last_in_at = GREATEST(last_in_at, ${m.sentAt}::timestamptz), updated_at = now() WHERE id = ${t!.id}`;
        return t!.id;
      });
      if (stored) touched.add(stored);
    }
    return [...touched];
  }

  // ------------------------------------------------------------------ one pass over a thread

  /** One pass: ask what waits, follow the conversation, send what waits. False when another process holds the thread. */
  private async pass(threadId: string): Promise<boolean> {
    const { sql } = this.s;
    const token = randomUUID();
    const [t] = await sql<ThreadRow[]>`
      UPDATE channel_threads SET lease_until = now() + make_interval(secs => ${this.timing.leaseMs / 1000}), lease_token = ${token}
      WHERE id = ${threadId} AND (lease_until IS NULL OR lease_until < now()) RETURNING *`;
    if (!t) {
      const [exists] = await sql`SELECT 1 FROM channel_threads WHERE id = ${threadId}`;
      return !exists;
    }
    try {
      const ctx = await this.context(t);
      if (!ctx) return true;
      // Suspended since context() read it: the pass ends, nothing collected or sent.
      if ((await this.ask(ctx)) === SUSPENDED) return true;
      if (ctx.erased) return true;
      await this.autoRelease(ctx);
      await this.putAgain(ctx, await this.collect(ctx));
      await this.send(ctx);
    } catch (err) {
      // What it had not done yet still waits, for the pass that has the chat now or the next one.
      if (err instanceof ChatLost) return false;
      // The message still waits, with those after it: the next pass, at once, asks the assistant.
      if (personLeft(err)) {
        this.wake(threadId);
        return true;
      }
      throw err;
    } finally {
      await sql`UPDATE channel_threads SET lease_until = NULL, lease_token = NULL WHERE id = ${threadId} AND lease_token = ${token}`;
    }
    return true;
  }

  private async context(t: ThreadRow): Promise<Ctx | null> {
    const { sql } = this.s;
    // Nothing is asked, collected or sent for a suspended organization: its thread waits for the reactivation.
    const [w] = await sql<(WidgetRow & { c: ConnectionRow })[]>`
      SELECT w.*, row_to_json(cc.*) AS c FROM widgets w JOIN channel_connections cc ON cc.widget_id = w.id
        JOIN tenants tn ON tn.id = w.tenant_id AND tn.status = 'active'
      WHERE w.id = ${t.widget_id} AND w.tenant_id = ${t.tenant_id} AND w.kind = 'channel'`;
    if (!w) return null;
    const { c, ...widget } = w;
    const adapter = adapterOf(c.provider);
    if (!adapter) return null;
    const conn = resolveConnection(adapter, { ...c, settings: c.settings ?? {} } as ConnectionRow, connectionDeps(this.s));
    if (!conn) return null;
    const assistant = await getAssistant(sql, t.tenant_id, widget.assistant_id);
    if (!assistant) return null;
    const caps = adapter.capabilities(conn);
    const conv = t.conversation_id ? await this.conversation(t.tenant_id, t.conversation_id) : null;
    return {
      t,
      widget: widget as WidgetRow,
      assistant,
      adapter,
      conn,
      markup: caps.markup,
      maxText: caps.maxText,
      buttons: caps.buttons,
      buttonLabelMax: caps.buttonLabelMax ?? null,
      maxTextBytes: caps.maxTextBytes ?? null,
      windowMs: windowMsOf(caps),
      perSecond: caps.perSecond,
      perChatPerSecond: caps.perChatPerSecond,
      typing: caps.typing && !!adapter.typing,
      reopen: caps.reopen === true && !!adapter.reopen,
      media: caps.media === true && !!adapter.fetchMedia,
      queued: conn.settings.handoffWait === "queue",
      dataCommands: conn.settings.dataCommands === true,
      exportsPerDay: typeof conn.settings.exportsPerDay === "number" && conn.settings.exportsPerDay >= 1 ? Math.floor(conn.settings.exportsPerDay) : 1,
      conv,
      ack: privacyAckOf(widget as WidgetRow),
    };
  }

  private async conversation(tenantId: string, id: string): Promise<ConversationRow | null> {
    const [c] = await this.s.sql<ConversationRow[]>`
      SELECT *, ${waitExpiry(this.s.sql)} FROM conversations WHERE tenant_id = ${tenantId} AND id = ${id} AND deleted_at IS NULL`;
    return c ?? null;
  }

  /** Writes these fields of the chat, and no other, while this pass holds it; the pass ends when it does not (ChatLost). */
  private async saveThread(
    ctx: Ctx,
    fields: Partial<Pick<ThreadRow, "conversation_id" | "noticed_conversation_id" | "told_kinds" | "handoff_open" | "out_cursor_at" | "out_cursor_id" | "ask_refused_since" | "opted_out_at" | "ack_version" | "ack_at">>,
  ): Promise<void> {
    const { sql } = this.s;
    const [saved] = await sql`UPDATE channel_threads SET ${sql(fields)} WHERE id = ${ctx.t.id} AND lease_token = ${ctx.t.lease_token} RETURNING id`;
    if (!saved) throw new ChatLost();
    Object.assign(ctx.t, fields);
  }

  /** The language of the server's own lines: the person's latest messages, else their app's language, else the widget's. */
  private async language(ctx: Ctx): Promise<Language> {
    if (ctx.lang) return ctx.lang;
    const rows = ctx.conv
      ? await this.s.sql<{ content: string }[]>`
          SELECT content FROM messages WHERE tenant_id = ${ctx.t.tenant_id} AND conversation_id = ${ctx.conv.id} AND role = 'user'
          ORDER BY created_at DESC, id DESC LIMIT 3`
      : [];
    ctx.lang = visitorLanguage(
      rows.map((r) => r.content),
      ctx.t.locale,
      ctx.widget.default_locale,
    ).language;
    return ctx.lang;
  }

  /** The server's texts in the person's language and the assistant's form of address, in the organization's wording (1.0.55). */
  private async texts(ctx: Ctx) {
    return messages(await this.language(ctx), ctx.assistant.style?.address, await cachedSector(this.s.sql, ctx.t.tenant_id));
  }

  /** The server's texts in `lang`, in the assistant's form of address (the Italian «Lei» where it is set). */
  private textsIn(ctx: Ctx, lang: string) {
    return messages(lang, ctx.assistant.style?.address);
  }

  private plain(ctx: Ctx): (x: string) => string {
    return (x) => plainForMarkup(x, ctx.markup);
  }

  // ------------------------------------------------------------------ asking

  /**
   * The conversation for new messages: the current one, or a new one after a day of silence (unless a person handles it
   * or a request waits). A new one starts with the person's acknowledgement of the privacy notice when they gave it for
   * the current version (and the widget does not ask again yet), as a browser that keeps it sends it.
   */
  private async currentConversation(ctx: Ctx): Promise<ConversationRow> {
    const { sql } = this.s;
    const conv = ctx.conv;
    if (conv) {
      if (conv.mode === "human" || conv.handoff_expires_at || (await this.waiting(conv))) return conv;
      const [last] = await sql<{ at: Date | null }[]>`SELECT max(created_at) AS at FROM messages WHERE conversation_id = ${conv.id}`;
      const lastAt = last?.at ?? conv.created_at;
      if (Date.now() - lastAt.getTime() < this.timing.conversationIdleMs) return conv;
    }
    const keptAck =
      ctx.ack && ctx.t.ack_version && ctx.t.ack_at && ackHeld({ privacy_ack_version: ctx.t.ack_version, privacy_ack_at: ctx.t.ack_at }, ctx.ack) ? ctx.t.ack_version : null;
    const created = await createConversation(
      sql,
      { tenantId: ctx.t.tenant_id, widgetId: ctx.widget.id, subjectId: channelSubject(ctx.t.id), assistantId: ctx.widget.assistant_id, subjectKind: "anonymous" },
      null,
      keptAck,
    );
    void emitWebhook(sql, created.tenant_id, "conversation.created", {
      conversation: { id: created.id, widgetId: created.widget_id, assistantId: created.assistant_id, createdAt: created.created_at.toISOString() },
      subject: { id: channelSubject(ctx.t.id), kind: "anonymous", name: null },
    }).catch((err: unknown) => this.log.warn({ err }, "webhook enqueue failed"));
    await this.saveThread(ctx, { conversation_id: created.id, noticed_conversation_id: null, told_kinds: [], handoff_open: false, out_cursor_at: null, out_cursor_id: null });
    ctx.conv = created;
    return created;
  }

  /** Whether the person waits for someone from the team (a request open, nobody joined). */
  private async waiting(conv: ConversationRow): Promise<boolean> {
    const [r] = await this.s.sql`SELECT 1 FROM conversations WHERE id = ${conv.id} AND ${this.s.sql.unsafe(VISITOR_WAITING)}`;
    return Boolean(r);
  }

  private async mark(ids: string[], state: string, extra: { run_id?: string; message_id?: string } = {}): Promise<void> {
    if (!ids.length) return;
    // Once in the conversation (or set aside), the text lives in the conversation only.
    await this.s.sql`UPDATE channel_inbound SET state = ${state}, text = NULL, media = NULL, run_id = ${extra.run_id ?? null}, message_id = ${extra.message_id ?? null}
      WHERE id = ANY(${ids}) AND state IN ('waiting', 'held')`;
  }

  /**
   * The option a person picked: by its id (a button), or, while the last text sent carried options, by its number or
   * by its words (someone typing «Sì» answers the card instead of asking the assistant). Whether to erase is answered
   * only by what was written after the question was put (1.0.57); while it is still to come again (askAgain), by a no
   * to the line that nothing was deleted: said after anything else, it answers that and goes to the assistant.
   * Put again under another card, what answers that card is for it: a number, where both are lists, erases nothing.
   * The line that a photo or a voice message is not read asks nothing: what was asked before it is still to answer (1.0.58),
   * and a typed Yes to an erasure after it is a doubt (act).
   */
  private async pick(ctx: Ctx, { kind, text, created_at }: InboundRow): Promise<StoredChoice | null> {
    if (!text) return null;
    const { sql } = this.s;
    if (kind === "choice") {
      const [row] = await sql<{ choices: StoredChoice[]; provider_message_id: string | null }[]>`
        SELECT choices, provider_message_id FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND choices @> ${sql.json([{ id: text }] as never)} ORDER BY seq DESC LIMIT 1`;
      const picked = row?.choices.find((c) => c.id === text) ?? null;
      // The buttons come off the message (where the channel can): an old option cannot be pressed again (1.0.55).
      if (picked && row?.provider_message_id && ctx.adapter.clearChoices) {
        void ctx.adapter.clearChoices(ctx.conn, ctx.t.address, row.provider_message_id, AbortSignal.any([this.abort.signal, AbortSignal.timeout(10_000)])).catch(() => {});
      }
      return picked;
    }
    const [last, above] = await sql<{ choices: StoredChoice[] | null; created_at: Date; source: string; again: Date | null }[]>`
      SELECT choices, created_at, source, (SELECT a.created_at FROM channel_outbound a WHERE a.thread_id = ${ctx.t.id} AND a.state = 'waiting' AND a.kind = 'again') AS again
      FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND kind NOT IN ('again', 'unread', ${SILENT}) ORDER BY seq DESC LIMIT 2`;
    const options = last?.choices;
    if (!options?.length) {
      const no = last?.again && created_at > last.again && last.source.startsWith("kept:") && saysNo(text, await this.language(ctx));
      return no ? { id: "", label: text, action: { type: "keep" } } : null;
    }
    if (created_at <= last!.created_at && options.some((c) => c.action.type === "erase")) return null;
    const picked = (last!.source.startsWith("again:") && above?.choices ? this.typedOption(ctx, above.choices, text) : null) ?? this.typedOption(ctx, options, text);
    if (picked) return picked;
    // Asked whether to erase: any no is the option that keeps (1.0.56).
    const keep = options.find((c) => c.action.type === "keep");
    return keep && saysNo(text, await this.language(ctx)) ? keep : null;
  }

  /** The option a typed text means: by its number, where the options went as a numbered list, or by its words. */
  private typedOption(ctx: Ctx, options: StoredChoice[], text: string): StoredChoice | null {
    const number = NUMBER.exec(text);
    if (number) return this.asButtons(ctx, options) ? null : (options[Number(number[1]) - 1] ?? null);
    return optionByWords(options, text);
  }

  /** Incoming messages that wait: asked as one question, passed to the person handling the chat, or answered with a line. */
  private async ask(ctx: Ctx): Promise<void | typeof SUSPENDED> {
    const { sql } = this.s;
    const rows = await sql<InboundRow[]>`
      SELECT id, provider_message_id, kind, text, media, sent_at, state, created_at FROM channel_inbound WHERE thread_id = ${ctx.t.id} AND state = 'waiting'
      ORDER BY sent_at, created_at, id`;
    if (!rows.length) return;
    // Some may have come after this pass read the chat: the reply window counts from the latest of them for all it sends.
    ctx.t.last_in_at = new Date(Math.max(ctx.t.last_in_at?.getTime() ?? 0, ...rows.map((r) => r.sent_at.getTime())));
    const now = Date.now();
    const late = (r: InboundRow) => ctx.windowMs !== null && now - r.sent_at.getTime() > ctx.windowMs;
    // The person wrote: replies kept since the window closed go out now, before anything else (those kept too long not).
    if (rows.some((r) => !late(r))) {
      await this.expireKept(ctx.t.id);
      await this.dropLoneJoined(ctx);
      await sql`UPDATE channel_outbound SET state = 'waiting', next_attempt_at = now() WHERE thread_id = ${ctx.t.id} AND state = 'kept'`;
    }
    // Presses that answer no option of this chat (an old message, a second tap) start nothing: not even a conversation.
    if (rows.every((r) => r.kind === "choice")) {
      const ids = rows.map((r) => r.text ?? "");
      const known = await sql<{ id: string }[]>`
        SELECT DISTINCT c->>'id' AS id FROM channel_outbound o, jsonb_array_elements(o.choices) c
        WHERE o.thread_id = ${ctx.t.id} AND jsonb_typeof(o.choices) = 'array' AND c->>'id' = ANY(${ids})`;
      if (!known.length) {
        await this.mark(rows.map((r) => r.id), "dropped");
        return;
      }
    }
    const conv = await this.currentConversation(ctx);
    const needsAck = () => !!ctx.ack && !ackHeld(ctx.conv!, ctx.ack);
    let texts: { row: InboundRow; text: string }[] = [];
    const stops = (r: InboundRow) => (r.kind === "text" || r.kind === "reopen") && isStopWord(r.text);
    /**
     * Whether words of theirs that get an answer stand next to message `i` in what waits (1.0.58): written before or after
     * it, or sent with another photo. Not a number, an option's words or a command, nor what a STOP after it drops.
     */
    const wordsNextTo = async (i: number): Promise<boolean> => {
      const stop = rows.findLastIndex(stops);
      if (stop < i && texts.some((x) => x.row.kind !== "choice" && !NUMBER.test(x.text))) return true;
      for (const x of rows.slice(Math.max(stop, i) + 1)) {
        if (late(x) || ctx.answered?.has(x.id) || x.kind === "choice" || !x.text?.trim()) continue;
        if (x.kind !== "text") {
          if (x.kind !== "start" && x.kind !== "reopen") return true;
          continue;
        }
        if (NUMBER.test(x.text) || (ctx.dataCommands && (isExportWord(x.text) || isEraseWord(x.text)))) continue;
        const action = (await this.pick(ctx, x))?.action.type;
        if (!action || action === "ask" || (action === "keep" && saysNo(x.text, await this.language(ctx))?.more)) return true;
      }
      return false;
    };
    /** Whether the answer to words of theirs asked before is being written. */
    const writing = async (): Promise<boolean> => {
      const [r] = await sql`
        SELECT 1 FROM runs r WHERE r.conversation_id = ${conv.id} AND r.status IN ('queued', 'running')
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id = r.assistant_message_id AND m.status = 'complete') LIMIT 1`;
      return Boolean(r);
    };
    /** Nothing written and nothing pressed: a photo, a voice message, a file without words. */
    const wordless = (r: InboundRow) => !["text", "choice", "start", "reopen"].includes(r.kind) && !r.text?.trim();
    /** How much longer these messages wait for more of the same burst: a moment of quiet, or until the first has waited long enough. */
    const quietLeft = (burst: InboundRow[]): number => {
      const at = burst.map((x) => x.created_at.getTime());
      const left = Math.min(this.timing.quietMs - (now - Math.max(...at)), this.timing.batchMaxMs - (now - Math.min(...at)));
      return left > 0 ? left + 20 : 0;
    };
    for (const [i, r] of rows.entries()) {
      if (ctx.answered?.has(r.id)) continue;
      if (late(r)) {
        // Arrived after its window (the provider repeated it for days): stored and shown, not answered.
        if (r.text && r.kind === "text") {
          const m = await sql.begin(async (tx) => {
            const msg = await insertMessage(tx, { tenantId: conv.tenant_id, conversationId: conv.id, role: "user", content: r.text!, status: "complete" });
            await touchConversation(tx, conv.tenant_id, conv.id, titleFrom(msg.content));
            return msg;
          });
          await this.s.bus.appendConversation(conv.id, "message.created", { message: toMessage(m) });
          await this.mark([r.id], "late", { message_id: m.id });
        } else await this.mark([r.id], "late");
        continue;
      }
      if (stops(r)) {
        // Nothing waiting is asked, and nothing more is sent until the person writes again.
        await this.mark(texts.map((x) => x.row.id), "dropped");
        texts.length = 0;
        // With a Yes to an erasure that was not done, and the line about it still to go (written now, or by a pass before:
        // one kept waits again by now): no other line goes to them any more, so this one says it.
        const t = (await this.texts(ctx)).channel;
        const [unsaid] = await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND state = 'waiting' AND source LIKE 'kept:%' LIMIT 1`;
        await this.queue(ctx, { source: `in:${r.id}`, kind: "stopped", parts: [...(unsaid ? [t.more.eraseKept] : []), t.stopped].map((text) => ({ text, convert: this.plain(ctx) })) });
        await this.saveThread(ctx, { opted_out_at: new Date() });
        // Also when they write something else right after it.
        await this.forgetAgain(ctx);
        await this.mark([r.id], "told");
        continue;
      }
      if (ctx.t.opted_out_at) await this.saveThread(ctx, { opted_out_at: null });
      // The person's copy of their conversations, or their erasure (asked first), by chat command (1.0.55).
      if (r.kind === "text" && ctx.dataCommands && (isExportWord(r.text) || isEraseWord(r.text))) {
        // Not in a group: the copy, or the question, would reach everyone in it.
        if (ctx.adapter.shared?.(ctx.t.address)) await this.queue(ctx, { source: `in:${r.id}`, kind: "note", parts: [{ text: (await this.texts(ctx)).channel.more.privateOnly, convert: this.plain(ctx) }] });
        else if (isExportWord(r.text)) await this.exportData(ctx, r.id);
        else await this.askErase(ctx, `in:${r.id}`);
        await this.mark([r.id], "told");
        continue;
      }
      if (r.kind === "reopen") {
        // The button of the message that asked the person to write again: what was kept goes out (above); nothing to ask.
        await this.mark([r.id], "told");
        continue;
      }
      if (r.kind === "start") {
        if (ctx.widget.paused_at && conv.mode !== "human") await this.pausedLine(ctx);
        else await this.greet(ctx, r.id);
        await this.mark([r.id], "told");
        continue;
      }
      if (r.kind === "text" || r.kind === "choice") {
        const picked = await this.pick(ctx, r);
        if (r.kind === "choice" && !picked) {
          await this.mark([r.id], "dropped");
          continue;
        }
        if (picked && picked.action.type !== "ask") {
          // A request for a person waits for the acknowledgement, as a question does.
          if ((picked.action.type === "handoff" || picked.action.type === "leave") && needsAck()) {
            await this.hold(ctx, [r.id]);
            continue;
          }
          // A no that says something else too: what was asked is kept, and the message is answered as any other.
          if (picked.action.type === "keep" && r.kind === "text" && saysNo(r.text, await this.language(ctx))?.more) {
            await this.keep(ctx, r.id);
            texts.push({ row: r, text: r.text!.trim() });
            continue;
          }
          await this.act(ctx, r, picked, rows.filter((x) => x !== r));
          if (ctx.erased) {
            // The thread is gone. Erased meanwhile elsewhere, what the person sent after Yes starts a new one, as writing
            // again does (1.0.55); erased here, nothing followed Yes but another one.
            const after = rows.slice(i + 1);
            if (ctx.erased === "elsewhere" && after.length) {
              const now = new Date();
              const threads = await this.storeIncoming(ctx.widget, after.map((x) => ({ id: x.provider_message_id, address: ctx.t.address, name: ctx.t.display_name, locale: ctx.t.locale, kind: x.kind as InboundMessage["kind"], text: x.text, sentAt: now, ...(x.media ? { media: x.media } : {}) })));
              for (const id of threads) this.wake(id);
            }
            return;
          }
          continue;
        }
        const words = (picked?.label ?? r.text ?? "").trim();
        if (!words) {
          await this.mark([r.id], "dropped");
          continue;
        }
        texts.push({ row: r, text: words });
        continue;
      }
      // A photo or document while a person of the team handles the chat, with files to a person on (1.0.55): to them.
      if (r.media && ctx.media && conv.mode === "human" && ctx.widget.features.attachmentsToPerson === true) {
        if (needsAck()) await this.hold(ctx, [r.id]);
        else await this.mediaToPerson(ctx, conv, r);
        continue;
      }
      // A kind that is not words: one polite line, again in a new exchange (1.0.58, unreadDue). With words of theirs, sent
      // with it (a caption, once per conversation) or next to it, the line says that those are answered: one for all the
      // kinds of a burst, and only where the assistant answers, neither while a person has the chat nor while the channel is
      // off (once per conversation too). Never no line at all for a photo next to words: a Yes to an erasure typed after it
      // would then be no doubt (act). Where the assistant answers, one that nothing followed waits for their words as long
      // as words wait for more; whatever else they send or press ends the wait, so the line keeps its place before it.
      const group = UNREAD_GROUP[r.kind as UnreadKind] ?? "other";
      const caption = r.text?.trim() ?? "";
      const off = ctx.widget.paused_at && conv.mode !== "human";
      if (caption || off ? !ctx.t.told_kinds.includes(group) : await this.unreadDue(ctx, group)) {
        const answers = conv.mode !== "human" && !off;
        const words = answers && (caption || (await wordsNextTo(i)) || (await writing()));
        if (answers && !words && !texts.length && rows.slice(i + 1).every((x) => wordless(x) || late(x))) {
          const left = quietLeft(rows.filter((x) => wordless(x) && !late(x)));
          if (left) {
            this.wake(ctx.t.id, left);
            continue;
          }
        }
        const t = (await this.texts(ctx)).channel;
        if (!words) await this.queue(ctx, { source: `in:${r.id}:${group}`, kind: "unread", parts: [{ text: t.unread[group], convert: this.plain(ctx) }] });
        else if (await this.unreadDue(ctx, "words")) await this.queue(ctx, { source: `in:${r.id}:${group}:words`, kind: "unread", parts: [{ text: t.more.captionOnly, convert: this.plain(ctx) }] });
        await this.saveThread(ctx, { told_kinds: [...new Set([...ctx.t.told_kinds, group])] });
      }
      if (caption) {
        texts.push({ row: r, text: caption });
        continue;
      }
      await this.mark([r.id], "told");
    }
    // A no that was read before the Yes, and answered together with it, is not asked as well.
    texts = texts.filter((x) => !ctx.answered?.has(x.row.id));
    if (!texts.length) return;
    const ids = texts.map((x) => x.row.id);

    // In either mode, as the widget: the privacy acknowledgement first. The messages wait for it.
    if (needsAck()) {
      await this.hold(ctx, ids);
      return;
    }
    if (conv.mode === "human") {
      // A person handles the conversation: each message goes to them, as the widget's would (also while paused).
      for (const x of texts) await this.postToPerson(ctx, conv, x.row.id, x.text);
      return;
    }
    if (ctx.widget.paused_at) {
      await this.paused(ctx, ids);
      return;
    }
    // People write in pieces: ask after a moment of quiet, or once the first piece has waited long enough.
    const left = quietLeft(texts.map((x) => x.row));
    if (left) {
      this.wake(ctx.t.id, left);
      return;
    }
    // While an answer is being written, what arrives waits and is asked as one question afterwards.
    if (await writing()) return;
    const subject = channelSubject(ctx.t.id);
    try {
      const result = await startAnswer(this.s, {
        widget: ctx.widget,
        conv,
        content: texts.map((x) => x.text).join("\n"),
        idempotencyKey: `channel:${ids[0]}`,
        subject: { id: subject, kind: "anonymous", name: null, email: null },
        access: ["public"],
        // The person's app language where the provider says it (as a browser's), else the widget's.
        locale: ctx.t.locale ?? ctx.widget.default_locale,
        // Each person is a key of the limits a browser's network has (questions per hour, answers at once).
        limits: { subject: `${ctx.widget.id}:${subject}`, address: subject },
        textOnly: true,
        inTx: async (tx, stored) => {
          await tx`UPDATE channel_inbound SET state = 'asked', text = NULL, run_id = ${stored.run.id}, message_id = ${stored.userMessage.id}
            WHERE id = ANY(${ids}) AND state = 'waiting'`;
        },
      });
      const runId = "replay" in result ? result.replay.id : result.run.id;
      if ("replay" in result) await this.mark(ids, "asked", { run_id: runId });
      this.watchRun(runId, ctx.t.id);
      if (ctx.t.ask_refused_since) await this.saveThread(ctx, { ask_refused_since: null });
      if (!("replay" in result)) this.startTyping(ctx, runId, texts.at(-1)!.row.provider_message_id);
    } catch (err) {
      if (err instanceof ChatLost) throw err;
      if (err instanceof ApiError && err.code === ErrorCode.WidgetPaused) await this.paused(ctx, ids);
      // Suspended meanwhile (startAnswer's only refusal of this kind): the messages wait for the reactivation.
      else if (err instanceof ApiError && err.code === ErrorCode.Unauthorized) return SUSPENDED;
      else await this.refused(ctx, err, ids);
    }
  }

  /**
   * Whether the person hears (again) that a kind of message is not read. Not while a line of its group (`in:<id>:<group>`)
   * is still to go, nor while the last one answers this message too: sent less than UNREAD_AGAIN_MS ago, with no other
   * text of ours since (ten photos in a row get one line). Of the whole chat: a line of the conversation before counts.
   * One that was not delivered told nobody. The line that their words are answered (`in:<id>:<group>:words`) is of the
   * group `words` too. A server before 1.0.58 wrote `in:<id>`: its group is that of the message, while its row is there.
   */
  private async unreadDue(ctx: Ctx, group: string): Promise<boolean> {
    const kinds = Object.entries(UNREAD_GROUP).flatMap(([kind, g]) => (g === group ? [kind] : []));
    const [r] = await this.s.sql<{ due: boolean }[]>`
      SELECT NOT EXISTS (
        SELECT 1 FROM channel_outbound o CROSS JOIN LATERAL string_to_array(split_part(o.source, '#', 1), ':') AS s(part)
        WHERE o.thread_id = ${ctx.t.id} AND o.kind = 'unread'
          AND (${group} = ANY(s.part[3:4]) OR (s.part[3] IS NULL AND EXISTS (SELECT 1 FROM channel_inbound i WHERE i.id = s.part[2] AND i.kind = ANY(${kinds}))))
          AND (o.state IN ('waiting', 'kept')
            OR (o.state = 'sent' AND o.sent_at > now() - make_interval(secs => ${UNREAD_AGAIN_MS / 1000})
              AND NOT EXISTS (SELECT 1 FROM channel_outbound a WHERE a.thread_id = o.thread_id AND a.state = 'sent' AND a.kind <> 'unread' AND a.sent_at > o.sent_at)))) AS due`;
    return r!.due;
  }

  /** The channel is off (paused): nothing is asked, now or later; with `notice` the person hears it once per pause. */
  private async paused(ctx: Ctx, ids: string[]): Promise<void> {
    await this.mark(ids, "paused");
    await this.pausedLine(ctx);
  }

  private async pausedLine(ctx: Ctx): Promise<void> {
    const since = ctx.widget.paused_at;
    if (!since || !ctx.conv || ctx.widget.pause_mode === "hide") return;
    await this.queue(ctx, { source: `paused:${ctx.conv.id}:${since.getTime()}`, kind: "paused", parts: [{ text: (await this.texts(ctx)).paused, convert: this.plain(ctx) }] });
  }

  /**
   * Messages that wait for the privacy acknowledgement: kept (held) and asked once it is given. The notice to
   * acknowledge goes once per conversation and version: the AI notice when the conversation has not had it, the
   * request to confirm, the notice's links as lines, and the option that acknowledges it.
   */
  private async hold(ctx: Ctx, ids: string[]): Promise<void> {
    await this.s.sql`UPDATE channel_inbound SET state = 'held' WHERE id = ANY(${ids}) AND state = 'waiting'`;
    await this.ackPrompt(ctx, `ack:${ctx.conv!.id}`);
  }

  /** The request to acknowledge the notice in the person's language; `source` names the conversation, the notice's version is added. */
  private async ackPrompt(ctx: Ctx, source: string, before: Part[] = []): Promise<void> {
    const ack = ctx.ack!;
    const lang = await this.language(ctx);
    const version = ackVersion(ack, lang);
    const t = this.textsIn(ctx, lang).channel;
    const notice = ackNotice(ack, lang, ctx.widget.default_locale);
    const links = notice.links.map((l) => `${l.label.charAt(0).toLocaleUpperCase(lang)}${l.label.slice(1)}: ${l.url}`);
    // The option says what the widget's line says ("I have read the privacy notice"), when it is short enough for a button.
    const label = notice.text.trim().length <= 60 ? notice.text.trim() : t.ackButton;
    await this.queue(ctx, {
      source: `${source}:${version}`,
      kind: "ack",
      parts: [...before, ...(await this.noticeParts(ctx, false)), { text: [t.ackRequired, ...links].join("\n"), convert: this.plain(ctx) }],
      choices: [{ id: choiceId(), label, action: { type: "ack", version } }],
      noticed: true,
    });
  }

  /** Asked whether to erase, the person said no: nothing was erased, and the question does not come again. */
  private async keep(ctx: Ctx, inboundId: string): Promise<void> {
    await this.keptLine(ctx, inboundId);
    await this.forgetAgain(ctx);
  }

  /** The line that nothing was erased, for the person's message `inboundId`; once in a pass. */
  private async keptLine(ctx: Ctx, inboundId: string): Promise<void> {
    if (ctx.saidKept) return;
    ctx.saidKept = true;
    await this.queue(ctx, { source: `kept:${inboundId}`, kind: "note", parts: [{ text: (await this.texts(ctx)).channel.more.eraseKept, convert: this.plain(ctx) }] });
  }

  /** An option the person picked that is not a question; `others`: the other messages this pass read. */
  private async act(ctx: Ctx, r: InboundRow, picked: StoredChoice, others: InboundRow[]): Promise<void> {
    const { sql } = this.s;
    const conv = ctx.conv!;
    const t = (await this.texts(ctx)).channel;
    const a = picked.action;
    if (a.type === "ask") return;
    if (a.type === "ack") {
      if (!ctx.ack) {
        await this.mark([r.id], "dropped");
        return;
      }
      const l = ackLanguage(ctx.ack, a.version);
      if (l === undefined) {
        // The notice changed since: the new one is shown.
        await this.ackPrompt(ctx, `ack:${conv.id}`);
        await this.mark([r.id], "told");
        return;
      }
      const at = await recordAck(sql, conv, ctx.ack, l);
      const [held] = await sql<{ privacy_ack_version: string }[]>`SELECT privacy_ack_version FROM conversations WHERE id = ${conv.id}`;
      const version = held?.privacy_ack_version ?? ackVersion(ctx.ack, l);
      ctx.conv = { ...conv, privacy_ack_at: at, privacy_ack_version: version };
      await this.saveThread(ctx, { ack_version: version, ack_at: at });
      await this.mark([r.id], "told");
      const released = await sql`UPDATE channel_inbound SET state = 'waiting' WHERE thread_id = ${ctx.t.id} AND state = 'held' RETURNING id`;
      if (released.length) this.wake(ctx.t.id);
      // Nothing waited: the greeting with its suggested questions, as the widget's start screen once it is acknowledged.
      else await this.greet(ctx, r.id, true);
      return;
    }
    if (a.type === "no") {
      await this.queue(ctx, { source: `in:${r.id}`, kind: "note", parts: [{ text: t.offerNo, convert: this.plain(ctx) }] });
      await this.mark([r.id], "told");
      return;
    }
    if (a.type === "keep") {
      await this.keep(ctx, r.id);
      await this.mark([r.id], "told");
      return;
    }
    if (a.type === "erase") {
      // Only while the setting is on: a confirmation pressed after it was switched off erases nothing.
      if (!ctx.dataCommands) {
        await this.mark([r.id], "dropped");
        return;
      }
      // Only a recent question that is still the chat's last one with options: an old Yes pressed by mistake (WhatsApp's
      // buttons stay) erases nothing, says so and asks again (1.0.55). Recent when it was pressed: a Yes taken up later,
      // after the process that had it stopped, still erases. `at` as the database has it, to the microsecond.
      const [latest] = await sql<{ at: string; choices: StoredChoice[]; unread: boolean }[]>`
        SELECT o.created_at::text AS at, o.choices, EXISTS (SELECT 1 FROM channel_outbound u WHERE u.thread_id = o.thread_id AND u.kind = 'unread' AND u.seq > o.seq) AS unread
        FROM channel_outbound o WHERE o.thread_id = ${ctx.t.id} AND jsonb_typeof(o.choices) = 'array' AND jsonb_array_length(o.choices) > 0
        ORDER BY o.seq DESC LIMIT 1`;
      // Gone since it was picked, with its conversation: the next pass drops the Yes.
      if (!latest) return;
      // Typed after the line that a photo or a voice message is not read, it may answer that line: asked again (1.0.58).
      const old = r.created_at.getTime() - (a.at ?? 0) > ERASE_CONFIRM_MS || !latest.choices.some((c) => c.id === picked.id) || (r.kind === "text" && latest.unread);
      const doubt = await this.eraseData(ctx, r, { ...latest, old }, others);
      if (!doubt) return;
      // A No is their answer. Anything else is a doubt: nothing was erased, and they are asked again.
      if (doubt.no) await this.keep(ctx, r.id);
      else await this.askAgain(ctx, r.id);
      ctx.answered = new Set(doubt.told);
      await this.mark([r.id, ...doubt.told], "told");
      return;
    }
    if (a.type === "cancel") {
      // An option sent before the request that waits now was made is of an earlier one (1.0.59; buttons stay in the chat):
      // it ends nothing, and they are told. By the times the database gave both, so for buttons of earlier versions too.
      const [older] = await sql`
        SELECT 1 FROM channel_outbound o JOIN conversations c ON c.id = ${conv.id}
        WHERE o.thread_id = ${ctx.t.id} AND o.choices @> ${sql.json([{ id: picked.id }] as never)} AND o.created_at < c.handoff_at`;
      if (older && (await this.waiting(conv))) {
        await this.queue(ctx, { source: `in:${r.id}`, kind: "note", parts: [{ text: t.teamGone, convert: this.plain(ctx) }] });
        await this.mark([r.id], "told");
        return;
      }
      // Ends an open request; the end is told by collect (as for the widget, from the conversation's state).
      await cancelRequest({ sql, bus: this.s.bus, log: this.log }, conv);
      await this.mark([r.id], "told");
      return;
    }
    if (a.type === "change") {
      // Before anyone is told (1.0.56): the card with every group, whose answer makes the request.
      if (a.proposalId !== undefined && conv.mode !== "human" && !(await this.waiting(conv))) {
        const card = await this.card(ctx, null, a.proposalId);
        await this.queue(ctx, { source: `in:${r.id}`, kind: "offer", parts: card.parts, choices: card.choices });
      } else await this.changeOptions(ctx, `in:${r.id}`, (await this.waiting(conv)) ? (conv.team_id ?? null) : a.teamId);
      await this.mark([r.id], "told");
      return;
    }
    if (!ctx.assistant.handoff.enabled) {
      await this.mark([r.id], "dropped");
      return;
    }
    const subject = { id: channelSubject(ctx.t.id), kind: "anonymous" as const, name: null, email: null };
    try {
      // The limits of the widget's requests for a person: per person, and for a contact per conversation too.
      await this.s.limiter.hit(`handoff:sub:${ctx.widget.id}:${subject.id}`, 10, 3600);
      if (a.type === "leave") await this.s.limiter.hit(`contact:conv:${conv.id}`, 3, 3600);
    } catch (err) {
      if (!(err instanceof ApiError && err.code === ErrorCode.RateLimited)) throw err;
      await this.queue(ctx, { source: `in:${r.id}`, kind: "busy", parts: [{ text: t.busy, convert: this.plain(ctx) }] });
      await this.mark([r.id], "told");
      return;
    }
    const deps = { sql, models: this.s.models, log: this.log, bus: this.s.bus };
    const locales = [ctx.t.locale, ctx.widget.default_locale];
    if (a.type === "leave") {
      if (conv.mode === "human") {
        // A person already joined: they read the chat.
        await this.mark([r.id], "told");
        return;
      }
      // The chat is the way back: no e-mail or phone is asked; the team replies here. To the group chosen on the card it
      // follows (1.0.55), never one guessed.
      const gone = await requestHandoff(deps, {
        tenantId: conv.tenant_id,
        conversationId: conv.id,
        assistant: ctx.assistant,
        reason: null,
        trigger: "visitor",
        subject,
        locales,
        contact: { email: null, phone: null, message: null, at: new Date().toISOString() },
        ...(a.teamId !== undefined ? { teamId: a.teamId } : {}),
      }).then(
        () => false,
        (err: unknown) => {
          if (teamGone(err)) return true;
          if (!(err instanceof ApiError && err.code === ErrorCode.Conflict)) throw err;
          return false;
        },
      );
      if (gone) {
        await this.offerAgain(ctx, `in:${r.id}`, null);
        await this.mark([r.id], "told");
        return;
      }
      // A new request: the option to cancel the one before no longer does, so this one brings its own.
      const choices: StoredChoice[] = (await this.waiting(conv)) ? [{ id: choiceId(), label: (await this.texts(ctx)).handoffCard.cancel, action: { type: "cancel" } }] : [];
      await this.queue(ctx, { source: `in:${r.id}`, kind: "handoff", parts: [{ text: t.leaveRequestSent, convert: this.plain(ctx) }], choices });
      if (!ctx.t.handoff_open) await this.saveThread(ctx, { handoff_open: true });
      await this.mark([r.id], "told");
      return;
    }
    // Yes on the card: asked as the widget asks, with the reason of the answer that offered a person.
    let reason: string | null = null;
    if (a.proposalId) {
      const [p] = await sql<{ reason: string | null }[]>`
        SELECT reason FROM handoff_proposals WHERE tenant_id = ${conv.tenant_id} AND conversation_id = ${conv.id} AND message_id = ${a.proposalId}`;
      reason = p?.reason ?? null;
    }
    let result: HandoffResult;
    try {
      result = await requestHandoff(deps, {
        tenantId: conv.tenant_id,
        conversationId: conv.id,
        assistant: ctx.assistant,
        reason,
        trigger: a.proposalId ? "assistant" : "visitor",
        subject,
        locales,
        // A group chosen among the card's numbered options (1.0.55); absent on a card without groups, or whose line names
        // the group the request goes to by itself (1.0.56).
        ...(a.teamId !== undefined ? { teamId: a.teamId } : {}),
        proposalId: a.proposalId,
      });
    } catch (err) {
      if (!teamGone(err)) throw err;
      await this.offerAgain(ctx, `in:${r.id}`, a.proposalId);
      await this.mark([r.id], "told");
      return;
    }
    ctx.conv = (await this.conversation(conv.tenant_id, conv.id)) ?? conv;
    // The leave option under it goes to the same group.
    await this.handoffText(ctx, `in:${r.id}`, result, [], "handoff", a.teamId);
    await this.mark([r.id], "told");
  }

  /**
   * What a request for a person says, as the widget's box: the line before a text in another language, the message,
   * the contact page; when it was not passed on (outside operator hours), the office's contacts and, with the
   * leave-a-contact form on, the option to leave the request to the team; while the person waits, the option to cancel.
   */
  private async handoffText(
    ctx: Ctx,
    source: string,
    r: Pick<HandoffResult, "message" | "url" | "lead" | "recorded" | "contacts" | "available" | "team" | "change">,
    before: Part[] = [],
    kind = "handoff",
    teamId?: string | null,
  ): Promise<void> {
    const t = (await this.texts(ctx)).channel;
    const parts: Part[] = [...before];
    if (r.lead?.text) parts.push({ text: r.lead.text, convert: this.plain(ctx) });
    parts.push({ text: r.message, convert: (x) => toChannelText(x, ctx.markup) });
    const choices: StoredChoice[] = [];
    // Gone to a group by itself (1.0.56): the message names it, and the person may choose another one.
    const change: StoredChoice[] = r.change ? [{ id: choiceId(), label: r.change.label, action: { type: "change", teamId: r.team?.id ?? null } }] : [];
    if (r.recorded === false) {
      const contacts = await this.contactLines(ctx, t, r);
      if (contacts.length) parts.push({ text: contacts.join("\n"), convert: this.plain(ctx) });
      // Left, the request goes to the group of the card (1.0.55), or to the one it was for by itself (1.0.56).
      const to = teamId !== undefined ? teamId : r.team?.id;
      if (ctx.widget.features.contactForm === true) choices.push({ id: choiceId(), label: t.leaveRequest, action: { type: "leave", ...(to !== undefined ? { teamId: to } : {}) } });
      choices.push(...change);
    } else {
      if (r.contacts && r.available === false) {
        // A group's request while nobody of it can answer (1.0.55): its contacts, as the widget's box.
        const contacts = await this.contactLines(ctx, t, r);
        if (contacts.length) parts.push({ text: contacts.join("\n"), convert: this.plain(ctx) });
      } else if (r.url) parts.push({ text: `${await this.pageName(ctx, t)}: ${r.url}`, convert: this.plain(ctx) });
      // Recorded, with or without a group: Cancel while the person waits, and its end is told (handoffState).
      const conv = ctx.conv;
      if (conv && conv.mode !== "human" && (await this.waiting(conv))) {
        // Waiting until someone answers (1.0.55): the answer comes in this chat, so the person may close the app.
        if (ctx.queued) parts.push({ text: t.more.queued, convert: this.plain(ctx) });
        choices.push({ id: choiceId(), label: (await this.texts(ctx)).handoffCard.cancel, action: { type: "cancel" } }, ...change);
      }
      if (!ctx.t.handoff_open) await this.saveThread(ctx, { handoff_open: true });
    }
    await this.queue(ctx, { source, kind, parts, choices: choices.length ? choices : null });
  }

  /**
   * The office's contacts as lines (the page, the phone, the e-mail of the handoff settings), as the widget's cards. With
   * a request's result (1.0.55), a group's own: its page (the result's), and its phone and e-mail, each one it lacks the
   * office's, as the widget shows them.
   */
  private async contactLines(ctx: Ctx, t: ReturnType<typeof messages>["channel"], r?: Pick<HandoffResult, "url" | "contacts">): Promise<string[]> {
    const h = handoffOf(ctx.assistant.handoff);
    const url = r?.contacts ? (r.url ?? h.url) : h.url;
    const phone = r?.contacts?.phone ?? h.phone;
    const email = r?.contacts?.email ?? h.email;
    return [url ? `${await this.pageName(ctx, t)}: ${url}` : null, phone ? `${t.phone}: ${phone}` : null, email ? `${t.email}: ${email}` : null].filter((x): x is string => !!x);
  }

  /** A group chosen that is no longer offered (1.0.55): said, and the card again with the groups of now. */
  private async offerAgain(ctx: Ctx, source: string, proposalId: string | null): Promise<void> {
    const t = (await this.texts(ctx)).channel;
    const card = await this.card(ctx, null, proposalId);
    await this.queue(ctx, { source, kind: "offer", parts: [{ text: t.teamGone, convert: this.plain(ctx) }, ...card.parts], choices: card.choices });
  }

  /**
   * The contact link's name, as the widget's card names it: the assistant's own in the person's language (1.0.54), else
   * the channel's, in that language (never the main text in another one).
   */
  private async pageName(ctx: Ctx, t: ReturnType<typeof messages>["channel"]): Promise<string> {
    return urlLabelIn(ctx.assistant, ctx.widget.default_locale, await this.language(ctx)) ?? t.contactPage;
  }

  /** A question the server did not take: it waits and is asked again; after a minute one line asks to try later. */
  private async refused(ctx: Ctx, err: unknown, ids: string[]): Promise<void> {
    if (err instanceof ApiError && err.code === ErrorCode.Conflict) {
      // Taken over by a person meanwhile, or an answer started: the next pass sees which.
      this.wake(ctx.t.id, 500);
      return;
    }
    const busy = err instanceof ApiError && (err.code === ErrorCode.Busy || err.code === ErrorCode.ModelUnavailable || err.code === ErrorCode.RateLimited);
    if (!busy) this.log.warn({ err, threadId: ctx.t.id }, "a channel question could not be asked");
    const since = ctx.t.ask_refused_since ?? new Date();
    if (!ctx.t.ask_refused_since) await this.saveThread(ctx, { ask_refused_since: since });
    if (busy && Date.now() - since.getTime() < this.timing.refusedForMs) {
      this.wake(ctx.t.id, Math.min(5000, Math.max(200, this.timing.refusedForMs / 6)));
      return;
    }
    const t = (await this.texts(ctx)).channel;
    await this.queue(ctx, { source: `busy:${ids[0]}`, kind: "busy", parts: [{ text: busy ? t.busy : t.failed, convert: this.plain(ctx) }] });
    await this.mark(ids, "dropped");
    await this.saveThread(ctx, { ask_refused_since: null });
  }

  private async postToPerson(ctx: Ctx, conv: ConversationRow, inboundId: string, text: string): Promise<void> {
    const subject = channelSubject(ctx.t.id);
    // The widget's limit of messages to a person.
    const limited = await this.s.limiter
      .hit(`msg:sub:${ctx.widget.id}:${subject}`, 30, 60)
      .then(() => false)
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === ErrorCode.RateLimited) return true;
        throw err;
      });
    if (limited) {
      await this.mark([inboundId], "dropped");
      return;
    }
    await postVisitorMessage(this.s, {
      conv,
      content: text,
      subject: { id: subject, kind: "anonymous", name: null },
      inTx: async (tx, m) => {
        await tx`UPDATE channel_inbound SET state = 'posted', text = NULL, message_id = ${m.id} WHERE id = ${inboundId} AND state = 'waiting'`;
      },
    });
    if (!ctx.t.handoff_open) await this.saveThread(ctx, { handoff_open: true });
  }

  /**
   * Show "typing…" while the answer is written, where the channel has it: now, and again every few seconds (Telegram
   * shows it for 5 seconds or until a message arrives), until the answer is complete or the run ends; two minutes at most.
   */
  private startTyping(ctx: Ctx, runId: string, replyTo: string | null): void {
    if (!ctx.typing || ctx.t.opted_out_at || this.typingTimers.has(runId)) return;
    const { adapter, conn } = ctx;
    const address = ctx.t.address;
    const until = Date.now() + 120_000;
    const tick = () => {
      if (Date.now() > until) return this.stopTyping(runId);
      void adapter.typing!(conn, address, AbortSignal.any([this.abort.signal, AbortSignal.timeout(10_000)]), replyTo).catch(() => {});
    };
    tick();
    this.typingTimers.set(runId, setInterval(tick, adapter.typingRepeatMs ?? 4500));
  }

  private stopTyping(runId: string): void {
    const t = this.typingTimers.get(runId);
    if (t) clearInterval(t);
    this.typingTimers.delete(runId);
  }

  /** Follow a run this process started: its end wakes the thread at once. */
  private watchRun(runId: string, threadId: string): void {
    if (this.watched.has(runId)) return;
    const off = this.s.bus.subscribe(runId, (a) => {
      const type = a.event?.type;
      if (type === "message.completed" || (type && isTerminalEvent(type)) || !a.event) this.wake(threadId);
      if (type === "message.completed" || (type && isTerminalEvent(type))) this.stopTyping(runId);
      if (type && isTerminalEvent(type)) {
        this.watched.get(runId)?.();
        this.watched.delete(runId);
      }
    });
    this.watched.set(runId, off);
    // Never follow forever: a lost run is ended by the reaper, and the sweep looks again.
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.watched.get(runId)?.();
      this.watched.delete(runId);
      this.stopTyping(runId);
    }, 10 * 60_000);
    this.timers.add(timer);
  }

  /** The assistant's visitor texts in the person's language (its version there, else the main ones). */
  private async assistantTexts(ctx: Ctx) {
    const pub = publicTextsOf(ctx.assistant, ctx.widget);
    const lang = await this.language(ctx);
    const own = Object.entries(pub.texts).find(([l]) => l.split("-")[0] === lang && l.split("-")[0] !== pub.mainLocale.split("-")[0])?.[1];
    return { ...pub.assistant, ...Object.fromEntries(Object.entries(own ?? {}).filter(([, v]) => v !== undefined && v !== null)) } as typeof pub.assistant;
  }

  /**
   * The greeting, for a person who opened the chat without a question (and after the acknowledgement): the AI notice,
   * the greeting and the suggested questions as options. Where the acknowledgement is asked for and not given, the
   * request to confirm takes the suggestions' place (they follow once it is given).
   */
  private async greet(ctx: Ctx, inboundId: string, afterAck = false): Promise<void> {
    const texts = await this.assistantTexts(ctx);
    const greeting: Part = { text: texts.greeting || "", convert: (x) => toChannelText(x, ctx.markup) };
    if (!afterAck && ctx.ack && ctx.conv && !ackHeld(ctx.conv, ctx.ack)) {
      await this.ackPrompt(ctx, `ack:${ctx.conv.id}`);
      return;
    }
    const suggestions = (texts.suggestions ?? []).filter((x) => x.trim()).slice(0, 6);
    const choices: StoredChoice[] = suggestions.map((label) => ({ id: choiceId(), label, action: { type: "ask" } }));
    await this.queue(ctx, { source: `in:${inboundId}:greet`, kind: "greeting", parts: [...(await this.noticeParts(ctx)), greeting], choices: choices.length ? choices : null, noticed: true });
  }

  /** The AI notice and (`privacy`) the privacy notice's address, when this conversation has not had them yet. */
  private async noticeParts(ctx: Ctx, privacy = true): Promise<Part[]> {
    if (!ctx.conv || ctx.t.noticed_conversation_id === ctx.conv.id) return [];
    const lang = await this.language(ctx);
    const notice = (await this.assistantTexts(ctx)).disclaimer?.trim() || LANGUAGE_FILES[lang].newAssistant.disclaimer;
    const url = privacy && !ctx.ack ? ctx.widget.theme.privacyUrl : null;
    const line = url ? this.textsIn(ctx, lang).channel.privacy.replace("{url}", url) : null;
    return [{ text: line ? `${notice}\n${line}` : notice, convert: this.plain(ctx) }];
  }

  /**
   * The card offering a person (1.0.47), as text with its two options. While nobody from the team can answer (1.0.54):
   * that line (when the team is back, outside the hours), the office's contacts, what leaving the request leads to, and
   * the options to leave it or go on with the assistant.
   */
  private async card(ctx: Ctx, data: CardData | null, proposalId: string | null): Promise<{ parts: Part[]; choices: StoredChoice[] }> {
    const lang = await this.language(ctx);
    // Without the run's texts: the card's in the organization's wording (1.0.55).
    const c = data ?? messages(lang, undefined, await cachedSector(this.s.sql, ctx.t.tenant_id)).handoffCard;
    const now = new Date();
    // Only people who may answer on this chat's site count (eligible.ts), as for the alerts.
    const team = await teamNow(this.s.sql, ctx.t.tenant_id, now, null, ctx.widget.id);
    // Groups (1.0.55): one option each, the proposed one first and marked, a group nobody of which can answer now said so,
    // then the general queue; the run's list (as the card showed it then), else the groups now.
    const groups = data?.teams ?? (data?.team ? [] : await this.groupsNow(ctx));
    if (groups.length) return this.groupCard(ctx, lang, c, groups, data?.proposedTeamId ?? null, proposalId, team, now);
    // The group its line names answers for itself (1.0.56), not the general queue.
    const away = team && !team.status.open && !data?.team ? messages(lang).handoffCard : null;
    const back = team && away ? availabilityText(team.status, team.hours.timeZone, lang, now, addressOf(ctx.assistant)) : null;
    const contacts = away ? await this.contactLines(ctx, messages(lang).channel) : [];
    return {
      parts: [
        { text: (away ? [back] : [c.question, c.line]).filter(Boolean).join("\n"), convert: this.plain(ctx) },
        ...(contacts.length ? [{ text: [away!.away, ...contacts].join("\n"), convert: this.plain(ctx) }] : []),
        ...(away ? [{ text: away.leaveNote, convert: this.plain(ctx) }] : []),
      ],
      choices: [
        { id: choiceId(), label: away?.leave ?? c.yes, action: { type: "handoff", proposalId } },
        { id: choiceId(), label: away?.stay ?? c.no, action: { type: "no" } },
        // The group its line names is not the one they want (1.0.56): said in the same message, before anyone is told.
        ...(data?.team && data.changeLabel ? [{ id: choiceId(), label: data.changeLabel, action: { type: "change" as const, teamId: data.team.id, proposalId } }] : []),
      ],
    };
  }

  /** The groups the assistant offers, as the card shows them, with whether someone of each can answer now (none without groups). */
  private async groupsNow(ctx: Ctx, auto = false): Promise<PublicTeam[]> {
    const { sql } = this.s;
    const rows = await offeredTeams(sql, ctx.assistant, auto);
    return rows.length ? publicTeams(sql, ctx.t.tenant_id, ctx.widget.id, rows) : [];
  }

  /**
   * The groups to choose from in place of the one a request went to by itself (1.0.56, `from`), as numbered options.
   * Nothing once a person has taken the request, or without another group.
   */
  private async changeOptions(ctx: Ctx, source: string, from: string | null): Promise<void> {
    const auto = (await teamSettings(this.s.sql, ctx.t.tenant_id)).choice === "auto";
    const groups = (await this.groupsNow(ctx, auto)).filter((g) => g.id !== from);
    if (!groups.length || ctx.conv?.mode === "human") return;
    const { teamAuto } = await this.texts(ctx);
    // No option to leave it so: who writes nothing, or something else, leaves it.
    const card = await this.groupCard(ctx, await this.language(ctx), { question: teamAuto.change, line: "", yes: "", no: "" }, groups, null, null, null, new Date());
    await this.queue(ctx, { source, kind: "offer", parts: card.parts, choices: card.choices });
  }

  /**
   * The card with groups (1.0.55), as text with numbered options: the question (or, while no group can answer, that
   * nobody can now), the line «A chi scrivere?», one option per group (the proposed one first, marked; one nobody of
   * which can answer now, said so), the general queue, and No (or going on with the assistant), when the card has one.
   */
  private async groupCard(ctx: Ctx, lang: string, c: CardData | Messages["handoffCard"], groups: PublicTeam[], proposedId: string | null, proposalId: string | null, team: TeamNow | null, now: Date): Promise<{ parts: Part[]; choices: StoredChoice[] }> {
    const m = messages(lang);
    const words = m.teamCard;
    // Someone can answer when a group can or the general queue («Not sure») can, as the widget's card and the run's text.
    const open = groups.some((g) => g.open) || !team || team.status.open;
    const back = open ? null : await this.backText(ctx, lang, groups, team!, now);
    const ordered = [...groups].sort((a, b) => Number(b.id === proposedId) - Number(a.id === proposedId));
    return {
      parts: [{ text: [...(open ? [c.question, c.line] : [back]), words.pick].filter(Boolean).join("\n"), convert: this.plain(ctx) }],
      // Numbered lines on every channel (a chat's buttons hold a few options at most): the number is the answer.
      choices: [
        ...ordered.map((g) => ({
          id: choiceId(),
          // Both marks when both hold (a proposed group nobody of which can answer now).
          label: ((marks) => (marks.length ? `${g.name} (${marks.join(", ")})` : g.name))([...(g.id === proposedId ? [words.suggested] : []), ...(g.open ? [] : [words.unavailable])]),
          action: { type: "handoff" as const, proposalId, teamId: g.id },
          numbered: true as const,
        })),
        { id: choiceId(), label: words.any, action: { type: "handoff", proposalId, teamId: null }, numbered: true },
        ...(c.no ? [{ id: choiceId(), label: open ? c.no : m.handoffCard.stay, action: { type: "no" as const }, numbered: true as const }] : []),
      ],
    };
  }

  /**
   * While neither a group of the card nor the general queue can answer: when someone is back, as the start screen says
   * it (anyDestination): a time only when every one is closed by its hours, else that nobody is there now.
   */
  private async backText(ctx: Ctx, lang: string, groups: PublicTeam[], team: TeamNow, now: Date): Promise<string> {
    const rows = (await listTeams(this.s.sql, ctx.t.tenant_id)).filter((r) => groups.some((g) => g.id === r.id));
    const closed = { open: false, opensAt: null, closesAt: null };
    const state = anyDestination(team, rows.map((r) => ({ status: closed, scheduled: hoursStatus(hoursForTeam(r, team.hours)!, now) })));
    return availabilityText(state, team.hours.timeZone, lang, now, addressOf(ctx.assistant));
  }

  // ------------------------------------------------------------------ the person's data, files to a person (1.0.55)

  /**
   * A copy of the person's conversations on this channel, sent in the chat: one line per message, oldest first, with
   * when and who wrote it (the person, the assistant, a person of the team by their name), the most recent
   * EXPORT_MAX_MESSAGES at most. An answer cut short is there with what it did, as the chat said it (1.0.59): its
   * unfinished words were never sent. The person's own chat, back to them: no other address is ever used.
   */
  private async exportData(ctx: Ctx, inboundId: string): Promise<void> {
    const { sql } = this.s;
    const lang = await this.language(ctx);
    const texts = this.textsIn(ctx, lang);
    const t = texts.channel.more;
    const plain = this.plain(ctx);
    // A copy is many messages: at most `exportsPerDay` a day for one person (1.0.55).
    const limited = await this.s.limiter
      .hit(`channel:export:${ctx.widget.id}:${ctx.t.id}`, ctx.exportsPerDay, 86_400)
      .then(() => false)
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === ErrorCode.RateLimited) return true;
        throw err;
      });
    if (limited) {
      await this.queue(ctx, { source: `in:${inboundId}`, kind: "export", parts: [{ text: t.exportLimit, convert: plain }] });
      return;
    }
    // This thread's only (this address on this channel since its thread began; a change of provider ends the old
    // threads), of the last EXPORT_DAYS days: a number that later passes to someone else does not bring back an earlier
    // holder's conversations.
    const rows = await sql<{ role: string; content: string; author_name: string | null; attachments: Attachment[] | null; created_at: Date; cut: ToolLogEntry[] | null }[]>`
      SELECT * FROM (
        SELECT m.role, m.content, m.author_name, m.attachments, m.created_at, m.id, CASE WHEN m.status <> 'complete' THEN m.tool_calls END AS cut
        FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE c.tenant_id = ${ctx.t.tenant_id} AND c.subject_id = ${channelSubject(ctx.t.id)} AND c.widget_id = ${ctx.widget.id} AND c.deleted_at IS NULL
          AND (m.status = 'complete' OR ${cutAfterSteps(sql)}) AND m.created_at >= ${ctx.t.created_at} AND m.created_at >= now() - make_interval(days => ${EXPORT_DAYS})
        ORDER BY m.created_at DESC, m.id DESC LIMIT ${EXPORT_MAX_MESSAGES + 1}) x
      ORDER BY created_at, id`;
    if (!rows.length) {
      await this.queue(ctx, { source: `in:${inboundId}`, kind: "export", parts: [{ text: t.exportNone, convert: plain }] });
      return;
    }
    const hours = await tenantOperatorHours(sql, ctx.t.tenant_id);
    const fmt = new Intl.DateTimeFormat(lang, { dateStyle: "short", timeStyle: "short", timeZone: hours?.timeZone ?? "UTC" });
    const all = rows.slice(-EXPORT_MAX_MESSAGES).map((m) => {
      const who = m.role === "user" ? t.you : m.author_name?.trim() || t.assistant;
      const files = (m.attachments ?? []).map((a) => t.file.replace("{name}", a.name ?? a.mediaType));
      const said = m.cut ? stepsLine(texts, m.cut) : m.content.trim();
      return `${fmt.format(m.created_at)} ${who}: ${[said, ...files].filter(Boolean).join(" ")}`;
    });
    // The most recent lines within EXPORT_MAX_BYTES (a few messages on any channel).
    let kept = 0;
    for (let i = all.length - 1, bytes = 0; i >= 0; i--) {
      bytes += Buffer.byteLength(all[i]!, "utf8") + 1;
      if (bytes > EXPORT_MAX_BYTES && kept > 0) break;
      kept++;
    }
    const lines = all.slice(all.length - kept);
    const cut = rows.length > lines.length;
    const head = t.exportHeader.replace("{days}", String(EXPORT_DAYS)).replace("{count}", String(lines.length)) + (hours ? "" : " (UTC)");
    const parts: Part[] = [{ text: head, convert: plain }, ...lines.map((l) => ({ text: l, convert: plain }))];
    if (cut) parts.push({ text: t.exportRecent.replace("{count}", String(lines.length)), convert: plain });
    await this.queue(ctx, { source: `in:${inboundId}`, kind: "export", parts });
  }

  /** Erasure asks first, with two options: erase, or keep. Put now, the question is not still to come again: both, or neither. */
  private async askErase(ctx: Ctx, source: string): Promise<void> {
    const t = (await this.texts(ctx)).channel.more;
    await this.queue(ctx, {
      source,
      kind: "note",
      parts: [{ text: t.eraseConfirm, convert: this.plain(ctx) }],
      choices: [
        { id: choiceId(), label: t.eraseYes, action: { type: "erase", at: Date.now() } },
        { id: choiceId(), label: t.eraseNo, action: { type: "keep" } },
      ],
      along: (tx) => this.forgetAgain(ctx, tx),
    });
  }

  /**
   * A Yes that erased nothing (1.0.57): said at once, and the question comes again as the chat's last message (putAgain),
   * after the answer to whatever else the person wrote. Until then it waits among the outgoing texts as `again`, one at a
   * time and without its options: a pass that stops in between leaves it to the next one. A row of the chat and of no
   * conversation: the Inbox shows the question once it is put. Written, as it is forgotten, only by the pass that holds
   * the chat: another one may have put the question meanwhile, or read a no to it.
   */
  private async askAgain(ctx: Ctx, inboundId: string): Promise<void> {
    await this.keptLine(ctx, inboundId);
    const text = plainForMarkup((await this.texts(ctx)).channel.more.eraseConfirm, ctx.markup);
    // A server of 1.0.56 next to this one sends it as any text, or keeps it or gives it up: that one is over.
    await this.s.sql`DELETE FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND source = 'again' AND state <> 'waiting'`;
    const [held] = await this.s.sql`
      WITH held AS (SELECT id, tenant_id, widget_id FROM channel_threads WHERE id = ${ctx.t.id} AND lease_token = ${ctx.t.lease_token}),
        written AS (
          INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, source, kind, text)
          SELECT ${newId("cout")}::text, tenant_id, widget_id, id, 'again', 'again', ${text}::text FROM held
          ON CONFLICT (thread_id, source) DO NOTHING)
      SELECT id FROM held`;
    if (!held) throw new ChatLost();
  }

  /** The question is not still to come. In a transaction (`tx`) no other pass takes the chat before its end. */
  private async forgetAgain(ctx: Ctx, tx: Tx = this.s.sql): Promise<void> {
    const [held] = await tx`
      WITH held AS (SELECT id FROM channel_threads WHERE id = ${ctx.t.id} AND lease_token = ${ctx.t.lease_token} FOR SHARE),
        gone AS (DELETE FROM channel_outbound WHERE thread_id IN (SELECT id FROM held) AND state = 'waiting' AND kind = 'again')
      SELECT id FROM held`;
    if (!held) throw new ChatLost();
  }

  /**
   * The question that waits to be put again, once nothing else is to come by itself: no message of the person waits, and
   * every answer is among the outgoing texts (`collected`), a failed or refused one as its line. While a person of the
   * team has the chat nothing comes by itself: right after the line. After it the options of an earlier message may be
   * gone (Messenger, Instagram), so a request to acknowledge the privacy notice, which goes once, is answered first.
   * No longer put after STOP, with the commands switched off, or to a person silent for too long.
   */
  private async putAgain(ctx: Ctx, collected: boolean): Promise<void> {
    const [again] = await this.s.sql<{ id: string; unread: boolean; notice: boolean }[]>`
      SELECT o.id,
        EXISTS (SELECT 1 FROM channel_inbound i WHERE i.thread_id = o.thread_id AND i.state = 'waiting') AS unread,
        EXISTS (SELECT 1 FROM channel_outbound a WHERE a.thread_id = o.thread_id AND a.kind = 'ack' AND a.seq > o.seq) AS notice
      FROM channel_outbound o WHERE o.thread_id = ${ctx.t.id} AND o.state = 'waiting' AND o.kind = 'again'`;
    if (!again) return;
    if (ctx.t.opted_out_at || !ctx.dataCommands || this.silentTooLong(ctx)) return this.forgetAgain(ctx);
    const unacknowledged = again.notice && ctx.ack && ctx.conv && !ackHeld(ctx.conv, ctx.ack);
    if (!collected || again.unread || unacknowledged || !this.windowOpen(ctx)) return;
    await this.askErase(ctx, `again:${again.id}`);
  }

  /**
   * Erase the person, as `DELETE /v1/admin/subjects/channel:<thread>` does: every conversation of theirs (answers being
   * written are stopped), what assistants remember about them, their address and the channel's rows. The last line,
   * that it is done, goes straight to the provider: nothing of theirs is kept to send it, so it also goes when the
   * organization is suspended meanwhile. In the audit log, without the address.
   *
   * `yes` is the person's confirmation, `question` the chat's last one with options (`old`: not what it answers, or put too
   * long ago), `others` the other messages this pass read. Erasing cannot be undone, so an old one or a doubt keeps the
   * data: whatever else they wrote, sent or pressed since the question, unless it confirms too or certainly came before a
   * confirmation. No words are read for that, in any language: only, once the data is kept, for whether they said no or
   * are asked again. Null without a doubt.
   */
  private async eraseData(ctx: Ctx, yes: InboundRow, question: { at: string; choices: StoredChoice[]; old: boolean }, others: InboundRow[]): Promise<Doubt | null> {
    const { sql } = this.s;
    const subject = channelSubject(ctx.t.id);
    const t = (await this.texts(ctx)).channel.more;
    const lang = await this.language(ctx);
    // The options of any question of the chat about erasing: an older one's say the same.
    const asked = await sql<{ choices: StoredChoice[] }[]>`
      SELECT choices FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND choices @> ${sql.json([{ action: { type: "keep" } }] as never)}`;
    const options = [question, ...asked].flatMap((q) => q.choices);
    const optionOf = (x: Said) => (!x.text ? undefined : x.kind === "choice" ? options.find((c) => c.id === x.text) : x.kind === "text" ? this.typedOption(ctx, question.choices, x.text) : undefined)?.action.type;
    const asksToErase = (x: Said) => x.kind === "text" && isEraseWord(x.text);
    const confirms = (x: Said) => optionOf(x) === "erase" || asksToErase(x);
    // Certain only by two different times of the provider's own: where a press has none, its time is that of its arrival.
    const timed = (x: Said) => !(x.kind === "choice" && ctx.adapter.pressesUntimed);
    const before = (x: Said, y: Said) => timed(x) && timed(y) && x.sent_at < y.sent_at;
    const read = new Map(others.map((x) => [x.id, x.text]));
    let deleted: GoneConversation[] = [];
    // In one transaction with its audit row: erased and recorded, or neither.
    const done = await sql.begin(async (tx): Promise<"here" | "elsewhere" | Doubt> => {
      // What arrives for this address meanwhile waits for the erasure (storeIncoming takes the same lock).
      await lockAddress(tx, ctx.widget.id, ctx.t.address);
      await liftStatementLimit(tx);
      // By the pass that holds the chat (the address held: two never check at once). With another pass, the person's Yes
      // still waits there, and that pass, or the next one, erases. A thread that ended meanwhile (the person moved to
      // another number) leaves no pass to do it: this one does.
      const [thread] = await tx<{ lease_token: string | null }[]>`SELECT lease_token FROM channel_threads WHERE id = ${ctx.t.id}`;
      if (thread && thread.lease_token !== ctx.t.lease_token) return "elsewhere";
      // Nothing of theirs is left (an operator erased them): what they wrote since starts afresh.
      if (!thread) {
        const left = await tx`
          SELECT 1 FROM conversations WHERE tenant_id = ${ctx.t.tenant_id} AND subject_id = ${subject}
          UNION ALL SELECT 1 FROM memories WHERE tenant_id = ${ctx.t.tenant_id} AND subject_id = ${subject} LIMIT 1`;
        if (!left.length) return "elsewhere";
      }
      // All that came since the question was put: what earlier passes have dealt with, and what arrived since this one
      // read what waits (nothing more does while the address is held). What came before it is no answer to it. A typed Yes
      // may have been written before the question and brought late: all that was sent since it was written, too.
      const late =
        yes.kind === "text"
          ? // Stored no earlier than it was sent, by clocks less than an hour apart: a short range of the index on created_at.
            tx`OR (sent_at >= ${yes.sent_at} AND created_at > ${yes.sent_at}::timestamptz - interval '1 hour')`
          : tx``;
      const since = thread
        ? await tx<Said[]>`
            SELECT id, kind, text, sent_at FROM channel_inbound
            WHERE thread_id = ${ctx.t.id} AND id <> ${yes.id} AND (created_at > ${question.at}::text::timestamptz ${late})`
        : others;
      const said = since.map((x) => ({ ...x, text: x.text ?? read.get(x.id) ?? null }));
      // The last confirmation counts: a second press of Yes says it again.
      const given = [yes, ...said.filter((x) => optionOf(x) === "erase")];
      const doubts = said.filter((x) => !confirms(x) && !given.some((y) => before(x, y)));
      if (question.old || doubts.length) {
        // Nobody is left to tell when the thread ended meanwhile.
        if (!thread) throw new ChatLost();
        const kept = (x: Said) => optionOf(x) === "keep";
        const plainNo = (x: Said) => x.kind === "text" && saysNo(x.text, lang)?.more === false;
        // Their answer is No: the option, unless they may have asked for the erasure after it; or a message that is only
        // a no, certainly after every Yes.
        const last = (x: Said, than: Said[]) => than.every((y) => before(y, x));
        const no = (x: Said) => (kept(x) ? last(x, said.filter(asksToErase)) : plainNo(x) && last(x, [yes, ...said.filter(confirms)]));
        return { no: doubts.some(no), told: said.filter((x) => confirms(x) || kept(x) || plainNo(x)).map((x) => x.id) };
      }
      const running = await tx<{ id: string }[]>`
        SELECT r.id FROM runs r JOIN conversations c ON c.id = r.conversation_id
        WHERE c.tenant_id = ${ctx.t.tenant_id} AND c.subject_id = ${subject} AND r.status IN ('queued', 'running')`;
      for (const r of running) this.s.executor.cancelLocal(r.id);
      const conversations = await tx<GoneRow[]>`DELETE FROM conversations WHERE tenant_id = ${ctx.t.tenant_id} AND subject_id = ${subject} RETURNING ${GONE_COLUMNS(tx)}`;
      deleted = goneRows(conversations);
      const memories = await tx`DELETE FROM memories WHERE tenant_id = ${ctx.t.tenant_id} AND subject_id = ${subject} RETURNING id`;
      // Its incoming and outgoing rows go with it (cascade).
      const threads = await tx`DELETE FROM channel_threads WHERE tenant_id = ${ctx.t.tenant_id} AND id = ${ctx.t.id} RETURNING id`;
      // A hash of the address and the time, no content: what the person sent before now, delivered again (a second tap,
      // a provider's repeat), is dropped on arrival and brings nothing back (storeIncoming).
      await keepErasure(tx, this.s.cfg, ctx.widget, ctx.t.address);
      await recordAudit(tx, {
        tenant_id: ctx.t.tenant_id,
        actor_type: "system",
        actor_id: null,
        actor_name: "channels",
        action: "subjects.erase",
        method: "DELETE",
        route: "/v1/admin/subjects/:subjectId",
        target_type: "subjects",
        target_id: subject,
        status: 200,
        ip: null,
        user_agent: null,
        request_id: null,
        trace_id: null,
        changes: { by: "the person, by chat command", widgetId: ctx.widget.id, deletedConversations: conversations.length },
      });
      await eraseWords(tx, ctx.t.tenant_id, conversations.map((r) => r.id as string));
      await emitSubjectErased(tx, ctx.t.tenant_id, {
        subjectId: subject,
        conversationIds: conversations.map((r) => r.id as string),
        deletedMemories: memories.length,
        deletedChannelThreads: threads.length,
        by: "person",
      });
      return "here";
    });
    if (typeof done === "object") return done;
    await this.s.bus.conversationsGone(deleted);
    ctx.erased = done;
    if (done === "elsewhere") return null;
    await this.pace(ctx);
    const r = await ctx.adapter
      .send(ctx.conn, { address: ctx.t.address, text: plainForMarkup(t.erased, ctx.markup) }, AbortSignal.any([this.abort.signal, AbortSignal.timeout(30_000)]))
      .catch((): SendResult => ({ ok: false, retry: false, error: "the send failed unexpectedly" }));
    await noteConnection(sql, ctx.widget.id, r.ok ? { out: true } : { error: r.error });
    return null;
  }

  /**
   * A photo or document for the person of the team handling the chat: fetched from the provider, taken as the website
   * chat takes a file to a person, and posted as the person's message (its caption the words). What cannot be taken
   * (too large, not a kind the chat takes, gone at the provider, the storage full, over the person's limits) gets one
   * line saying what can be sent.
   */
  private async mediaToPerson(ctx: Ctx, conv: ConversationRow, r: InboundRow): Promise<void> {
    const { sql } = this.s;
    const subject = channelSubject(ctx.t.id);
    let att: Attachment | null = null;
    try {
      // The website's limits of files per person, and of messages to a person.
      await this.s.limiter.hit(`att:sub:${ctx.widget.id}:${subject}`, 30, 3600);
      await this.s.limiter.hit(`msg:sub:${ctx.widget.id}:${subject}`, 30, 60);
      // The chat stays this pass's while the file is fetched, and only the pass that still has it passes the file on.
      if (!(await this.renew(ctx, MEDIA_TIMEOUT_MS + this.timing.leaseMs))) throw new ChatLost();
      const got = await ctx.adapter.fetchMedia!(ctx.conn, r.media!, CHANNEL_MEDIA_MAX_BYTES, AbortSignal.any([this.abort.signal, AbortSignal.timeout(MEDIA_TIMEOUT_MS)]));
      if (!(await this.renew(ctx))) throw new ChatLost();
      if (got) {
        await this.s.limiter.consume(`attbytes:sub:${ctx.widget.id}:${subject}`, got.data.byteLength, this.s.cfg.UPLOAD_BYTES_PER_DAY_SUBJECT, 86_400, "daily upload limit reached");
        const assistant = ctx.assistant;
        att = await storeChannelMedia(sql, {
          tenantId: conv.tenant_id,
          conversationId: conv.id,
          data: got.data,
          mime: got.mime ?? r.media!.mime,
          name: r.media!.name,
          redact: assistant.redact_pii === true,
          storageCap: this.s.cfg.UPLOAD_STORAGE_PER_TENANT,
        });
      }
    } catch (err) {
      // Also when the download failed: with the chat lost meanwhile, the file is for the pass that has it now.
      if (!(await this.renew(ctx))) throw new ChatLost();
      // The reason only: a provider's address or a token never goes to the log.
      this.log.info({ widgetId: ctx.widget.id, threadId: ctx.t.id, kind: r.kind, reason: err instanceof Error ? err.constructor.name : "error" }, "a file sent on a channel was not taken");
    }
    if (!att) {
      await this.queue(ctx, { source: `in:${r.id}:media`, kind: "unread", parts: [{ text: (await this.texts(ctx)).channel.more.mediaFailed, convert: this.plain(ctx) }] });
      // The words sent with it still reach the person.
      const caption = r.text?.trim();
      if (caption) await this.postToPerson(ctx, conv, r.id, caption);
      else await this.mark([r.id], "told");
      return;
    }
    await postVisitorMessage(this.s, {
      conv,
      content: r.text?.trim() ?? "",
      attachmentIds: [att.id],
      subject: { id: subject, kind: "anonymous", name: null },
      inTx: async (tx, m) => {
        await tx`UPDATE channel_inbound SET state = 'posted', text = NULL, media = NULL, message_id = ${m.id} WHERE id = ${r.id} AND state = 'waiting'`;
      },
    });
    if (!ctx.t.handoff_open) await this.saveThread(ctx, { handoff_open: true });
  }

  /** Whether a text sent now reaches the person: no reply window, or the person wrote within it. */
  private windowOpen(ctx: { t: Pick<ThreadRow, "last_in_at">; windowMs: number | null }): boolean {
    return ctx.windowMs === null || (!!ctx.t.last_in_at && Date.now() - ctx.t.last_in_at.getTime() <= ctx.windowMs);
  }

  /**
   * A reply the person waits for (an answer, a person's reply, the offer of a person or a request for one) was kept
   * after the reply window closed: where the channel can (an approved template named in the settings, billed by the
   * provider), one message asks the person to write again, once each time the window closes (by their last message),
   * never to a person who asked for no more messages. Other lines kept alone ask for nothing. Without it, the replies
   * wait for the person's next message, as before. In the conversation's outgoing texts as `reopen`.
   */
  private async askToWriteAgain(ctx: Ctx): Promise<void> {
    if (!ctx.reopen || ctx.t.opted_out_at || !ctx.t.last_in_at || this.windowOpen(ctx) || this.silentTooLong(ctx)) return;
    if (!(await this.replyKept(ctx))) return;
    const { sql } = this.s;
    const name = String(ctx.conn.settings.reopenTemplate ?? "").trim();
    await sql`
      INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text)
      VALUES (${newId("cout")}, ${ctx.t.tenant_id}, ${ctx.t.widget_id}, ${ctx.t.id}, ${ctx.conv?.id ?? null}, ${`reopen:${ctx.t.last_in_at.getTime()}`}, 'reopen', ${name || "template"})
      ON CONFLICT (thread_id, source) DO NOTHING`;
    await this.sendReopen(ctx);
  }

  /** Whether a reply the person waits for is kept for their next message: what a request to write again is for. */
  private async replyKept(ctx: Ctx): Promise<boolean> {
    const [r] = await this.s.sql`
      SELECT 1 FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND state = 'kept' AND kind = ANY(${REPLIES}) LIMIT 1`;
    return Boolean(r);
  }

  /** Silent longer than a kept text waits (CHANNEL_KEPT_DAYS; 0: no limit): not asked to write again, a paid message (1.0.55). */
  private silentTooLong(ctx: { t: Pick<ThreadRow, "last_in_at"> }): boolean {
    const days = this.s.cfg.CHANNEL_KEPT_DAYS;
    return days > 0 && !!ctx.t.last_in_at && Date.now() - ctx.t.last_in_at.getTime() > days * 86_400_000;
  }

  /**
   * The waiting request to write again: sent, tried again when it failed for now, or withdrawn once the person wrote, or
   * when by the time it can go (after a suspension, say) they have been silent too long or no reply is kept any more.
   */
  private async sendReopen(ctx: Ctx): Promise<void> {
    const { sql } = this.s;
    const rows = await sql<OutboundRow[]>`SELECT * FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND state = 'waiting' AND kind = 'reopen' ORDER BY seq`;
    // Its source goes with it: a reply kept later in the same closed window asks with a request of its own.
    const withdraw = (id: string) => sql`UPDATE channel_outbound SET state = 'cancelled', source = source || ':' || id WHERE id = ${id} AND state = 'waiting'`;
    for (const row of rows) {
      if (this.abort.signal.aborted) return;
      if (!(await this.renew(ctx))) return;
      if (this.windowOpen(ctx) || this.silentTooLong(ctx)) {
        await withdraw(row.id);
        continue;
      }
      if (ctx.t.opted_out_at || !ctx.reopen) {
        await sql`UPDATE channel_outbound SET state = 'failed', error = ${ctx.t.opted_out_at ? "opted_out" : "no template"} WHERE id = ${row.id} AND state = 'waiting'`;
        continue;
      }
      const due = row.next_attempt_at.getTime() - Date.now();
      if (due > 0) {
        this.wake(ctx.t.id, due + 20);
        continue;
      }
      await this.pace(ctx);
      if (!(await this.mayGo(ctx))) return;
      // The person may have written while it waited its turn.
      if (this.windowOpen(ctx) || !(await this.replyKept(ctx))) {
        await withdraw(row.id);
        continue;
      }
      const result: SendResult = await ctx.adapter
        .reopen!(ctx.conn, ctx.t.address, AbortSignal.any([this.abort.signal, AbortSignal.timeout(30_000)]))
        .catch((): SendResult => ({ ok: false, retry: true, unanswered: true, error: "the send failed unexpectedly" }));
      if (this.abort.signal.aborted && !result.ok) return;
      if (result.ok) {
        await sql`UPDATE channel_outbound SET state = 'sent', sent_at = now(), provider_message_id = ${result.id}, attempts = attempts + 1, error = NULL WHERE id = ${row.id}`;
        await noteConnection(sql, ctx.widget.id, { out: true });
        continue;
      }
      await noteConnection(sql, ctx.widget.id, { error: result.error });
      if (result.optedOut) await this.saveThread(ctx, { opted_out_at: new Date() });
      const attempts = row.attempts + 1;
      // Tried again only when the provider answered that it could not take it now: with no answer (a timeout) it may
      // have sent it, and each one is billed.
      if (result.retry && !result.unanswered && attempts < this.timing.maxAttempts) {
        const wait = Math.max(retryDelayMs(this.timing, attempts), result.retryAfterMs ?? 0);
        if (!(await this.tryLater(row.id, attempts, result.error, wait))) return;
        this.wake(ctx.t.id, wait + 20);
        continue;
      }
      if (!(await this.giveUp(row.id, attempts, result.error))) return;
      this.log.warn({ widgetId: ctx.widget.id, threadId: ctx.t.id }, "a channel's request to write again could not be sent");
    }
  }

  // ------------------------------------------------------------------ following the conversation

  /**
   * Turn what the conversation stored into outgoing texts, in order: answers (with the notice, the offer of a person or
   * the request for one, a declined action and the sources), a person's replies, one line for a failed answer (with what
   * it did, also when a person took the conversation over meanwhile), and how a request for a person went (a person joined, closed, handed back, at its limit, cancelled). Whether that is all of it:
   * no answer is still being written.
   */
  private async collect(ctx: Ctx): Promise<boolean> {
    const { sql } = this.s;
    const read = ctx.conv;
    if (!read) return true;
    const t = ctx.t;
    // Messages stored a moment before the last one turned into texts are looked at again (a slow transaction
    // commits a message with an earlier time); each text is queued once by its source.
    const since = t.out_cursor_at ? new Date(t.out_cursor_at.getTime() - 60_000) : null;
    const rows = await sql<
      {
        id: string;
        role: "user" | "assistant";
        content: string;
        status: string;
        citations: Citation[];
        author_name: string | null;
        run_id: string | null;
        tool_calls: ToolLogEntry[] | null;
        proposed: boolean;
        run_ended: boolean | null;
        created_at: Date;
        question_run: { id: string; status: string; assistant_message_id: string | null } | null;
      }[]
    >`
      SELECT m.id, m.role, m.content, m.status, m.citations, m.author_name, m.run_id, m.tool_calls, m.created_at,
        EXISTS (SELECT 1 FROM handoff_proposals p WHERE p.message_id = m.id) AS proposed,
        (SELECT r.finished_at < now() - interval '1 minute' FROM runs r WHERE r.id = m.run_id) AS run_ended,
        (SELECT json_build_object('id', r.id, 'status', r.status, 'assistant_message_id', r.assistant_message_id)
         FROM runs r WHERE r.user_message_id = m.id LIMIT 1) AS question_run
      FROM messages m
      WHERE m.tenant_id = ${read.tenant_id} AND m.conversation_id = ${read.id} ${since ? sql`AND m.created_at > ${since}` : sql``}
      ORDER BY m.created_at, m.id LIMIT 200`;
    // The conversation as it is now, read after its messages: a person who joined and wrote since the pass began is
    // seen as joined (their name goes before their first reply), since taking it over commits before the reply does.
    const conv = (await this.conversation(read.tenant_id, read.id)) ?? read;
    ctx.conv = conv;
    let cursor: { at: Date; id: string } | null = null;
    const seen = rows.length
      ? new Set(
          (
            await sql<{ source: string }[]>`SELECT source FROM channel_outbound WHERE thread_id = ${t.id} AND source = ANY(${rows.flatMap((r) => [`msg:${r.id}`, `run:${r.question_run?.id ?? ""}`])})`
          ).map((r) => r.source),
        )
      : new Set<string>();
    const plain = this.plain(ctx);
    // Someone from the team joined: said before what they write.
    await this.joinedLine(ctx);
    for (const m of rows) {
      if (m.role === "user") {
        const run = m.question_run;
        if (run && !run.assistant_message_id) {
          if (run.status === "queued" || run.status === "running") break;
          // Ended before its answer was written: one line (the run's own, as the widget shows it: a pause, a restart),
          // unless a person took the conversation over.
          if (!seen.has(`run:${run.id}`)) {
            await this.cutLine(ctx, `run:${run.id}`, await this.endText(ctx, run.id, run.status === "cancelled" && conv.mode === "human"));
          }
        }
        cursor = { at: m.created_at, id: m.id };
        continue;
      }
      if (seen.has(`msg:${m.id}`)) {
        cursor = { at: m.created_at, id: m.id };
        continue;
      }
      if (m.author_name) {
        // A person's reply starts with their name: the person must know who answers.
        await this.queue(ctx, { source: `msg:${m.id}`, kind: "reply", prefix: `${plain(m.author_name)}: `, parts: [{ text: m.content, convert: (x) => toChannelText(x, ctx.markup) }] });
        if (!t.handoff_open) await this.saveThread(ctx, { handoff_open: true });
        cursor = { at: m.created_at, id: m.id };
        continue;
      }
      // Its run ended a while ago without it (servers before 1.0.57 could leave it so, and end the run a moment before
      // the answer): it failed, and holds back nothing after it.
      if (m.status === "streaming" && !m.run_ended) break;
      if (m.status !== "complete") {
        await this.cutLine(ctx, `msg:${m.id}`, await this.endText(ctx, m.run_id, m.status === "cancelled" && conv.mode === "human", m.tool_calls ?? []));
        cursor = { at: m.created_at, id: m.id };
        continue;
      }
      await this.answer(ctx, m);
      cursor = { at: m.created_at, id: m.id };
    }
    if (cursor) await this.saveThread(ctx, { out_cursor_at: cursor.at, out_cursor_id: cursor.id });
    // Every reply stored is queued now: a kept «X is answering you» left without one (handed back, closed) is withdrawn.
    const all = rows.length < 200 && (!rows.length || cursor?.id === rows.at(-1)!.id);
    if (all) await this.dropLoneJoined(ctx);
    await this.handoffState(ctx);
    return all;
  }

  /**
   * The line for an answer that was not finished goes once, and so does the decision to say nothing of it (1.0.59): a later
   * pass reads the answer again, when the person who took the chat over has handed it back, or the channel is on again, and
   * would say that it failed. Kept under its source as a line that never goes (SILENT): the first pass that sees the
   * answer decides, whichever server it is on and however late the answer was stored.
   */
  private async cutLine(ctx: Ctx, source: string, text: string): Promise<void> {
    if (text) return this.queue(ctx, { source, kind: "failed", parts: [{ text, convert: this.plain(ctx) }] });
    await this.s.sql.begin(async (tx) => {
      // The conversation first, then the chat, as queue().
      if (ctx.conv) await tx`SELECT 1 FROM conversations WHERE id = ${ctx.conv.id} FOR KEY SHARE`;
      await tx`
        INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text, state)
        VALUES (${newId("cout")}, ${ctx.t.tenant_id}, ${ctx.t.widget_id}, ${ctx.t.id}, ${ctx.conv?.id ?? null}, ${source}, ${SILENT}, '', 'cancelled')
        ON CONFLICT (thread_id, source) DO NOTHING`;
    });
  }

  /**
   * The line for an answer that was not finished, with what it did or may have done (`calls`): the text the run's last
   * event gave, as the widget shows it. The run and its answer end a moment before that event is stored, which a server
   * stopped in between never does: the same is then said from what they hold. What it did alone, or nothing, where the end
   * itself is not told: a person took the conversation over (`takenOver`), or a pause that shows nothing (pause_mode `hide`).
   */
  private async endText(ctx: Ctx, runId: string | null, takenOver: boolean, calls: readonly ToolLogEntry[] = []): Promise<string> {
    const [run] = await this.s.sql<{ status: string; code: string | null; said: string | null }[]>`
      SELECT status, error_code AS code, (SELECT e.data->>'message' FROM run_events e
        WHERE e.run_id = runs.id AND e.type IN ('run.failed', 'run.cancelled') ORDER BY e.seq DESC LIMIT 1) AS said
      FROM runs WHERE id = ${runId}`;
    const t = await this.texts(ctx);
    const steps = stepsLine(t, calls);
    const paused = run?.status === "cancelled" && run.code === "widget_paused";
    if (takenOver || (paused && ctx.widget.pause_mode === "hide")) return steps;
    if (run?.said?.trim()) return run.said.trim();
    if (run?.status === "cancelled" && !paused && steps) return steps;
    const end = paused ? t.paused : run?.status === "failed" ? t.failed[run.code as FailureCode] : undefined;
    return [end ?? t.channel.failed, steps].filter(Boolean).join(" ");
  }

  /** A complete answer: the whole of it, in one message whenever it fits. */
  private async answer(
    ctx: Ctx,
    m: { id: string; content: string; citations: Citation[]; run_id: string | null; tool_calls: { name: string; declined?: boolean }[] | null; proposed: boolean },
  ): Promise<void> {
    const { sql } = this.s;
    const t = (await this.texts(ctx)).channel;
    const plain = this.plain(ctx);
    const events = m.run_id
      ? await sql<{ type: string; data: Record<string, unknown> }[]>`
          SELECT type, data FROM run_events WHERE run_id = ${m.run_id} AND type IN ('handoff.requested', 'handoff.proposed') ORDER BY seq`
      : [];
    const requested = events.find((e) => e.type === "handoff.requested")?.data as (HandoffResult & { message?: string }) | undefined;
    const proposed = events.find((e) => e.type === "handoff.proposed")?.data as CardData | undefined;
    const declined = (m.tool_calls ?? []).some((c) => c.declined);
    const parts: Part[] = [...(await this.noticeParts(ctx))];
    if (m.content.trim()) parts.push({ text: m.content, convert: (x) => toChannelText(x, ctx.markup) });
    if (declined) parts.push({ text: t.declined, convert: plain });
    if (m.content.trim() && ctx.widget.features.sources !== false && m.citations?.length) {
      const lines = sourceLines(m.citations, ctx.markup);
      if (lines.length) parts.push({ text: [plain(t.sources), ...lines].join("\n"), convert: (x) => x });
    }
    const handoffMessage = requested?.message?.trim();
    if (handoffMessage) {
      // The request the answer made (the assistant passed the person on): its box, after the answer.
      await this.handoffText(ctx, `msg:${m.id}`, { ...requested!, message: m.content.includes(handoffMessage) ? "" : handoffMessage }, parts);
      return;
    }
    let choices: StoredChoice[] | null = null;
    if (m.proposed && ctx.conv && ctx.conv.mode !== "human") {
      // The assistant offers a person (asking first, 1.0.47): the card under the answer.
      const card = await this.card(ctx, proposed ?? null, m.id);
      parts.push(...card.parts);
      choices = card.choices;
    }
    if (!parts.length || (!m.content.trim() && !choices)) {
      await this.queue(ctx, { source: `msg:${m.id}`, kind: "failed", parts: [{ text: t.failed, convert: plain }] });
      return;
    }
    await this.queue(ctx, { source: `msg:${m.id}`, kind: choices ? "offer" : "answer", parts, choices, noticed: true });
  }

  /** A person from the team took the conversation: told once each time, with their name (the team's when none). */
  private async joinedLine(ctx: Ctx): Promise<void> {
    const conv = ctx.conv;
    if (!conv || conv.mode !== "human" || !conv.assigned_at) return;
    const lang = await this.language(ctx);
    const t = this.textsIn(ctx, lang);
    const name = conv.assignee_name?.trim() || t.teamName;
    await this.queue(ctx, { source: `joined:${conv.id}:${conv.assigned_at.getTime()}`, kind: "note", parts: [{ text: t.channel.joined.replace("{name}", name), convert: this.plain(ctx) }] });
  }

  /**
   * A «X is answering you» line kept for the person's next message goes out only with a reply of X's after it: one left
   * without (the reply withdrawn or expired, the conversation handed back or closed before X wrote) is withdrawn. The
   * line of whoever holds the conversation now stays: they may still write.
   */
  private async dropLoneJoined(ctx: Ctx): Promise<void> {
    const conv = ctx.conv;
    const current = conv?.mode === "human" && conv.assigned_at ? `joined:${conv.id}:${conv.assigned_at.getTime()}` : "";
    const { sql } = this.s;
    await sql`
      UPDATE channel_outbound j SET state = 'cancelled'
      WHERE j.thread_id = ${ctx.t.id} AND j.state = 'kept' AND j.source LIKE 'joined:%' AND j.source <> ${current} AND ${noReplyAfterJoined(sql)}`;
  }

  /** How a request for a person went, told once each: closed, handed back, cancelled or at its limit. */
  private async handoffState(ctx: Ctx): Promise<void> {
    const conv = ctx.conv;
    if (!conv) return;
    const t = (await this.texts(ctx)).channel;
    const plain = this.plain(ctx);
    if (conv.mode === "human") {
      if (!ctx.t.handoff_open) await this.saveThread(ctx, { handoff_open: true });
      return;
    }
    const ended = handoffEnded(conv);
    // Moved to another group (1.0.55): told once, with the group's name; the person waits for it. While nobody of it can
    // answer (1.0.56), when someone is back and the group's contacts too, as the widget.
    const moved = movedSource(conv);
    if (moved) {
      // Each pass while they wait comes here: what the line says is read only for the first (and again as it is sent).
      if ((await this.s.sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND source = ${moved}`).length) return;
      await this.queue(ctx, { source: moved, kind: "note", parts: await this.movedParts(ctx, conv) });
      return;
    }
    if (!ctx.t.handoff_open || !ended) return;
    const at = handoffEndedAt(conv) ?? conv.updated_at;
    const source = `end:${conv.id}:${ended}:${at.getTime()}`;
    if (ended === "expired") {
      // Nobody joined within the limit: that they are busy, or that nobody could answer while nobody of the team is online
      // now (1.0.54), and the office's contacts, as the widget (and the option to leave the request to the team, with the
      // leave-a-contact form on). A group's request (1.0.55): the group's own contacts, each one it lacks the office's;
      // the request left goes to the same group (the server keeps the group of a request that ended at its limit).
      const card = messages(await this.language(ctx)).handoffCard;
      // Whether anybody can answer now: the request's group's hours and members, else the general queue's.
      const group = conv.team_id ? await getTeam(this.s.sql, conv.tenant_id, conv.team_id) : null;
      const team = await teamNow(this.s.sql, ctx.t.tenant_id, new Date(), group, conv.widget_id);
      const own = group ? contactsOfTeam(group) : null;
      const contacts = own ? { url: own.url ?? null, contacts: { phone: own.phone ?? null, email: own.email ?? null } } : { url: null };
      await this.handoffText(ctx, source, { message: team && !team.status.open ? card.none : card.busy, recorded: false, ...contacts }, [], "ended");
    } else {
      const text = ended === "resolved" ? t.closed : ended === "released" ? t.released : t.cancelled;
      await this.queue(ctx, { source, kind: "ended", parts: [{ text, convert: plain }] });
    }
    // Handed back, the request stays in the queue: its later end is told too.
    if (ended !== "released") await this.saveThread(ctx, { handoff_open: false });
  }

  /** A request's move as the person reads it now: where it went and, while nobody of it can answer, when someone is back and its contacts. */
  private async movedParts(ctx: Ctx, conv: ConversationRow): Promise<Part[]> {
    const t = (await this.texts(ctx)).channel;
    const plain = this.plain(ctx);
    const g = conv.team_id ? await getTeam(this.s.sql, conv.tenant_id, conv.team_id) : null;
    const away = await movedAway(this.s.sql, conv, g, await this.language(ctx));
    const contacts = away ? await this.contactLines(ctx, t, away) : [];
    const text = away?.message ?? (g ? t.moved.replace("{team}", () => g.name) : t.movedQueue);
    return [{ text, convert: plain }, ...(contacts.length ? [{ text: contacts.join("\n"), convert: plain }] : [])];
  }

  /**
   * The line of a move about to be sent, written again as things are now (1.0.56): it says when the group is back, and may
   * have waited for days (the reply window closed, a failed send, the organization suspended). Withdrawn once the person no
   * longer waits after that move: someone joined, the request ended or moved again, which has a line of its own.
   */
  private async refreshMoved(ctx: Ctx, row: OutboundRow): Promise<void> {
    const conv = row.conversation_id ? await this.conversation(ctx.t.tenant_id, row.conversation_id) : null;
    const pieces = conv && movedSource(conv) === row.source ? this.pieces(ctx, await this.movedParts(ctx, conv)) : [];
    const sources = pieces.map((_, i) => pieceSource(row.source, i));
    await this.s.sql.begin(async (tx) => {
      for (const [i, text] of pieces.entries()) {
        await tx`
          INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text)
          VALUES (${newId("cout")}, ${ctx.t.tenant_id}, ${ctx.t.widget_id}, ${ctx.t.id}, ${row.conversation_id}, ${sources[i]!}, ${row.kind}, ${text})
          ON CONFLICT (thread_id, source) DO UPDATE SET text = EXCLUDED.text WHERE channel_outbound.state = 'waiting'`;
      }
      const rest = tx`thread_id = ${ctx.t.id} AND state = 'waiting' AND split_part(source, '#', 1) = ${row.source} AND NOT (source = ANY(${sources}))`;
      // A shorter line needs fewer texts: those left over were never sent, and are not «withdrawn» in the Inbox.
      if (pieces.length) await tx`DELETE FROM channel_outbound WHERE ${rest}`;
      else await tx`UPDATE channel_outbound SET state = 'cancelled' WHERE ${rest}`;
    });
  }

  /** Texts as the channel takes them, split between paragraphs when longer than it allows, with room for a `prefix` ("Name: ") the first one starts with. */
  private pieces(ctx: Ctx, parts: Part[], prefix = ""): string[] {
    return composeForChannel(parts, ctx.maxText - prefix.length, ctx.maxTextBytes === null ? null : ctx.maxTextBytes - Buffer.byteLength(prefix, "utf8"));
  }

  /** Queue one outgoing text (split between paragraphs when longer than the channel takes), once per source; `along`: what is done with it, or neither. */
  private async queue(
    ctx: Ctx,
    o: { source: string; kind: string; parts: Part[]; choices?: StoredChoice[] | null; noticed?: boolean; prefix?: string; along?: (tx: Tx) => Promise<void> },
  ): Promise<void> {
    const parts = [...o.parts];
    // Options the channel cannot show as buttons (none, too many, a label too long) are listed, numbered, with how to answer.
    let choices = o.choices ?? null;
    if (choices?.length && !this.asButtons(ctx, choices)) {
      choices = choices.map((c) => ({ ...c, numbered: true }));
      parts.push({ text: choices.map((c, i) => `${i + 1}. ${c.label}`).join("\n"), convert: this.plain(ctx) }, { text: (await this.texts(ctx)).channel.chooseNumber, convert: this.plain(ctx) });
    }
    const prefix = o.prefix ?? "";
    const pieces = this.pieces(ctx, parts, prefix);
    if (!pieces.length) return;
    pieces[0] = prefix + pieces[0];
    const inserted = await this.s.sql.begin(async (tx) => {
      // The conversation first, then the chat, as a deletion takes them: the two never wait for each other.
      if (ctx.conv) await tx`SELECT 1 FROM conversations WHERE id = ${ctx.conv.id} FOR KEY SHARE`;
      await o.along?.(tx);
      let first = true;
      for (const [i, text] of pieces.entries()) {
        const source = pieceSource(o.source, i);
        const [row] = await tx<{ id: string }[]>`
          INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text, choices)
          VALUES (${newId("cout")}, ${ctx.t.tenant_id}, ${ctx.t.widget_id}, ${ctx.t.id}, ${ctx.conv?.id ?? null}, ${source}, ${o.kind}, ${text},
                  ${i === pieces.length - 1 && choices?.length ? tx.json(choices as never) : null})
          ON CONFLICT (thread_id, source) DO NOTHING RETURNING id`;
        if (first && !row) return false;
        first = false;
      }
      return true;
    });
    if (inserted && o.noticed && ctx.conv && ctx.t.noticed_conversation_id !== ctx.conv.id) await this.saveThread(ctx, { noticed_conversation_id: ctx.conv.id });
  }

  /**
   * Whether options go as the channel's buttons: there are buttons, the options are not more than them and every label
   * fits. Otherwise they are numbered lines, and a number answers them.
   */
  private asButtons(ctx: Pick<Ctx, "buttons" | "buttonLabelMax">, choices: (Choice & { numbered?: boolean })[]): boolean {
    if (!ctx.buttons || choices.length > ctx.buttons || choices.some((c) => c.numbered)) return false;
    return !ctx.buttonLabelMax || choices.every((c) => [...c.label].length <= ctx.buttonLabelMax!);
  }

  /**
   * A conversation a person took over and where nobody wrote for 72 hours (a person gone, a chat app not opened again)
   * returns to the assistant by itself, closed as the Inbox closes it, in the audit log. A request still waiting has the
   * wait limit of its handoff settings instead (1.0.47).
   */
  private async autoRelease(ctx: Ctx): Promise<void> {
    const conv = ctx.conv;
    if (!conv || conv.mode !== "human") return;
    const { sql } = this.s;
    const [last] = await sql<{ at: Date | null }[]>`SELECT max(created_at) AS at FROM messages WHERE conversation_id = ${conv.id}`;
    const lastAt = new Date(Math.max(last?.at?.getTime() ?? 0, conv.handoff_at?.getTime() ?? 0, conv.assigned_at?.getTime() ?? 0));
    if (Date.now() - lastAt.getTime() < this.timing.handoffIdleMs) {
      this.wake(ctx.t.id, Math.min(this.timing.handoffIdleMs - (Date.now() - lastAt.getTime()) + 50, 2 ** 31 - 1));
      return;
    }
    const row = await sql.begin(async (tx) => {
      const [r] = await tx<ConversationRow[]>`
        UPDATE conversations SET mode = 'assistant', assignee_id = NULL, assignee_key_id = NULL, assignee_key_at = NULL, assignee_name = NULL, assigned_at = NULL,
          handoff_resolved_at = now(), handoff_released_at = NULL,
          handoff_wait_ended_at = CASE WHEN ${tx.unsafe(VISITOR_WAITING)} THEN now() ELSE handoff_wait_ended_at END
        WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} AND mode = 'human'
        RETURNING *`;
      if (r) await endWait(tx, conv.id);
      return r;
    });
    if (!row) return;
    await recordAudit(sql, {
      tenant_id: conv.tenant_id,
      actor_type: "system",
      actor_id: null,
      actor_name: "channels",
      action: "conversations.release",
      method: "POST",
      route: "/v1/admin/conversations/:id/release",
      target_type: "conversations",
      target_id: conv.id,
      status: 200,
      ip: null,
      user_agent: null,
      request_id: null,
      trace_id: null,
      changes: { resolve: true, reason: "no message from either side for 72 hours" },
    });
    await this.s.bus.appendConversation(conv.id, "conversation.updated", { conversation: toConversation(row) });
    ctx.conv = row;
  }

  // ------------------------------------------------------------------ sending

  /**
   * After the wait for its turn, in one step: this pass still holds the chat (the wait can outlive the lease, and the
   * pass that takes the chat over sends what waits), and the organization is active: nothing goes out in the name of a
   * suspended one, what waits is sent after the reactivation. The lease then covers the send. Brings when the person last
   * wrote, as it is now: nobody who has just written is asked to write again.
   */
  private async mayGo(ctx: Ctx): Promise<boolean> {
    const [r] = await this.s.sql<{ last_in_at: Date | null }[]>`
      UPDATE channel_threads th SET lease_until = now() + make_interval(secs => ${this.timing.leaseMs / 1000})
      WHERE th.id = ${ctx.t.id} AND th.lease_token = ${ctx.t.lease_token}
        AND EXISTS (SELECT 1 FROM tenants tn WHERE tn.id = th.tenant_id AND tn.status = 'active') RETURNING th.last_in_at`;
    if (r) ctx.t.last_in_at = r.last_in_at;
    return Boolean(r);
  }

  /** The lease, for longer. False when another pass took the chat: what this one read of it is old, and it stops. */
  private async renew(ctx: Ctx, ms = this.timing.leaseMs): Promise<boolean> {
    const [r] = await this.s.sql`
      UPDATE channel_threads SET lease_until = now() + make_interval(secs => ${ms / 1000})
      WHERE id = ${ctx.t.id} AND lease_token = ${ctx.t.lease_token} RETURNING id`;
    return Boolean(r);
  }

  /** Space sends as the provider asks: per connection, and per chat. */
  private async pace(ctx: Ctx): Promise<void> {
    const now = Date.now();
    const keys: [string, number][] = [[`c:${ctx.widget.id}`, 1000 / Math.max(1, ctx.perSecond)]];
    if (ctx.perChatPerSecond) keys.push([`t:${ctx.t.id}`, 1000 / ctx.perChatPerSecond]);
    const at = Math.max(now, ...keys.map(([k]) => this.nextSend.get(k) ?? 0));
    for (const [k, gap] of keys) this.nextSend.set(k, at + gap);
    if (this.nextSend.size > 20_000) for (const [k, v] of this.nextSend) if (v < now) this.nextSend.delete(k);
    if (at > now) await sleep(at - now);
  }

  // What a try that failed writes, only on a text still waiting: a pass that outlived its lease may be answered after
  // the pass that took the chat over has sent the text, and what was sent stays sent. False when nothing changed: the
  // chat is another pass's, and this one stops.

  /** Tried again after `waitMs`. */
  private async tryLater(id: string, attempts: number, error: string, waitMs: number): Promise<boolean> {
    const rows = await this.s.sql`
      UPDATE channel_outbound SET attempts = ${attempts}, error = ${error}, next_attempt_at = now() + make_interval(secs => ${waitMs / 1000})
      WHERE id = ${id} AND state = 'waiting' RETURNING id`;
    return rows.length > 0;
  }

  /** Not tried again by itself. */
  private async giveUp(id: string, attempts: number, error: string): Promise<boolean> {
    const rows = await this.s.sql`UPDATE channel_outbound SET state = 'failed', attempts = ${attempts}, error = ${error} WHERE id = ${id} AND state = 'waiting' RETURNING id`;
    return rows.length > 0;
  }

  /** Send what waits, oldest first; a text that fails for now holds back the ones after it (order). */
  private async send(ctx: Ctx): Promise<void> {
    const { sql } = this.s;
    await this.sendReopen(ctx);
    const waiting = () => sql<OutboundRow[]>`
      SELECT * FROM channel_outbound WHERE thread_id = ${ctx.t.id} AND state IN ('waiting', 'kept') AND kind NOT IN ('reopen', 'again') ORDER BY seq`;
    let rows = await waiting();
    const moves = this.windowOpen(ctx) ? rows.filter((r) => r.state === "waiting" && r.source.startsWith("moved:") && !r.source.includes("#")) : [];
    if (moves.length) {
      for (const row of moves) await this.refreshMoved(ctx, row);
      rows = await waiting();
    }
    for (const row of rows) {
      if (this.abort.signal.aborted) return;
      if (!(await this.renew(ctx))) return;
      // A text kept for the person's next message holds back the ones after it: they go together, in order.
      if (row.state === "kept") {
        await sql`UPDATE channel_outbound SET state = 'kept' WHERE thread_id = ${ctx.t.id} AND state = 'waiting' AND kind NOT IN ('reopen', 'again') AND seq > ${row.seq}`;
        await this.askToWriteAgain(ctx);
        return;
      }
      if (ctx.t.opted_out_at && row.kind !== "stopped") {
        await sql`UPDATE channel_outbound SET state = 'failed', error = 'opted_out' WHERE id = ${row.id} AND state = 'waiting'`;
        continue;
      }
      const due = row.next_attempt_at.getTime() - Date.now();
      if (due > 0) {
        this.wake(ctx.t.id, due + 20);
        return;
      }
      // The reply window closed: kept for the person's next message (the inbox says so).
      if (!this.windowOpen(ctx)) {
        await sql`UPDATE channel_outbound SET state = 'kept' WHERE thread_id = ${ctx.t.id} AND state = 'waiting' AND kind NOT IN ('reopen', 'again')`;
        await this.askToWriteAgain(ctx);
        return;
      }
      await this.pace(ctx);
      if (!(await this.mayGo(ctx))) return;
      const choices = row.choices && this.asButtons(ctx, row.choices) ? row.choices.map((c) => ({ id: c.id, label: c.label })) : undefined;
      const menu = choices ? (await this.texts(ctx)).channel.more.menu : undefined;
      const result: SendResult = await ctx.adapter
        .send(ctx.conn, { address: ctx.t.address, text: row.text, choices, menu }, AbortSignal.any([this.abort.signal, AbortSignal.timeout(30_000)]))
        .catch((): SendResult => ({ ok: false, retry: true, error: "the send failed unexpectedly" }));
      if (this.abort.signal.aborted && !result.ok) return;
      if (result.ok) {
        await sql`UPDATE channel_outbound SET state = 'sent', sent_at = now(), provider_message_id = ${result.id}, attempts = attempts + 1, error = NULL WHERE id = ${row.id}`;
        await sql`UPDATE channel_threads SET updated_at = now() WHERE id = ${ctx.t.id}`;
        await noteConnection(sql, ctx.widget.id, { out: true });
        continue;
      }
      await noteConnection(sql, ctx.widget.id, { error: result.error });
      if (result.windowClosed) {
        // About the whole chat, not this text alone (a person who wants no more is saved by the pass that holds it).
        if (!(await this.renew(ctx))) return;
        await sql`UPDATE channel_outbound SET state = 'kept', error = ${result.error} WHERE thread_id = ${ctx.t.id} AND state = 'waiting' AND kind NOT IN ('reopen', 'again')`;
        await this.askToWriteAgain(ctx);
        return;
      }
      if (result.optedOut) {
        await this.saveThread(ctx, { opted_out_at: new Date() });
        if (!(await this.giveUp(row.id, row.attempts + 1, result.error))) return;
        continue;
      }
      const attempts = row.attempts + 1;
      if (result.retry && attempts < this.timing.maxAttempts) {
        // The provider's own wait (Telegram's retry_after, a Retry-After header) when it is longer than the backoff.
        const wait = Math.max(retryDelayMs(this.timing, attempts), result.retryAfterMs ?? 0);
        if (!(await this.tryLater(row.id, attempts, result.error, wait))) return;
        this.wake(ctx.t.id, wait + 20);
        return;
      }
      if (!(await this.giveUp(row.id, attempts, result.error))) return;
      this.log.warn({ widgetId: ctx.widget.id, threadId: ctx.t.id, kind: row.kind }, "a channel text could not be sent");
    }
  }

  // ------------------------------------------------------------------ for the admin API

  /** Send one text now, outside any conversation ("Send a test message"). */
  /** One text sent now, outside any conversation; `note`: kept with the connection (not for values not saved). */
  async test(widget: Pick<WidgetRow, "id" | "tenant_id">, adapter: ChannelAdapter, conn: Connection, to: string, text: string, note = true) {
    const r = await adapter.send(conn, { address: to, text: plainForMarkup(text, adapter.capabilities(conn).markup) }, AbortSignal.timeout(30_000));
    if (note) await noteConnection(this.s.sql, widget.id, r.ok ? { out: true, error: null } : { error: r.error });
    return r;
  }
}

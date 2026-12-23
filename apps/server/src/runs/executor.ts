import { withSpan } from "../lib/telemetry.js";
import type { Logger } from "pino";
import type { ClientToolDef, Message, OrganizationSector, PageContext } from "@m-ai-a/protocol";
import { listActions } from "../actions/actions.js";
import type { Sql } from "../db/pool.js";
import { answersSent, finishMessage, getMessage, guardrailsOf, handoffOf, insertMessage, lawSourcesOf, officialSourcesOf, recordProposal, styleOf, toMessage, VISITOR_WAITING, widgetPausedNow, type AssistantRow, type MessageRow } from "../db/store.js";
import { eventsInRange, retrieve, type SearchModels } from "../knowledge/retrieve.js";
import { indexedPage } from "../knowledge/pages.js";
import { answersCitingLeftOut, LEFT_OUT_ANSWER } from "../knowledge/leftOut.js";
import { SOURCE_PAGE_TOOL, sourcePageToolDef, pageOpener } from "./pageTools.js";
import { previousKeys } from "../lib/crypto.js";
import { readSecret } from "../lib/storedSecrets.js";
import { validateArguments } from "../lib/jsonSchema.js";
import { metrics } from "../lib/metrics.js";
import { quoteSettingsOf } from "../models/extractive.js";
import { cachedSector } from "../lib/sector.js";
import type { ModelRegistry } from "../models/registry.js";
import { ModelError, type ChatTurn, type SourcePassage, type ToolCall, type ToolResult } from "../models/types.js";
import { emitWebhook } from "../webhooks/webhooks.js";
import { auxAlias, contextualQuery, helperModels, quotesQueryOf, suggestFollowUps, turnPassages } from "./assist.js";
import { filesForModel, forModel, pageForModel, placeholdersGiven, visitorText, type ModelText } from "./visitorText.js";
import { INVALID_PERIOD, knowledgeSearch, listTotalsFor, periodOf, type SearchPeriod } from "./answer.js";
import { addListTotals, withoutListTotals } from "../knowledge/listings.js";
import { AnswerWatch, checkQuestion, TermMatcher, type GuardrailVerdict } from "./guardrails.js";
import { listMemories, memorySession, touchMemories } from "../memory/memories.js";
import { isImage, loadFileTexts, loadImages } from "../attachments/attachments.js";
import { listPlaybooks, openPlaybook, PLAYBOOK_TOOL, playbookToolDef } from "../playbooks/playbooks.js";
import { requestHandoff, teamNow } from "./handoff.js";
import { logTeamEvent, offeredTeams, teamSettings, teamsNow, type TeamRow } from "../inbox/teams.js";
import { cardAmong, cardFor } from "../inbox/autoTeam.js";
import { fitTeam } from "../inbox/teamFit.js";
import { availabilityText } from "./hours.js";
import { OFFICIAL_TOOL, officialSearch, officialSearchAlias, officialToolDef } from "./officialSearch.js";
import { LAW_TOOL, carriedLaw, earlierLawRequests, lawProviderFor, lawReading, lawToolDef, readEarlierLaw, type EarlierTurn } from "./lawArticles.js";
import { LawHold, lawChecked, lawUnitVerdict } from "./lawCheck.js";
import type { OfficialPageReader } from "../knowledge/officialSources.js";
import { asksForPerson, onlyAsksForPerson } from "./personRequest.js";
import { answerTimeZone, buildSystemPrompt, buildUserTurn, citedAnswer, filesCharBudget, streamedMarks, toCitation, trimHistory, withAnswerLanguage, withoutCitationMarks } from "./prompt.js";
import {
  actionTool,
  clientTool,
  handoffEventData,
  handoffResult,
  handoffToolFor,
  HANDOFF_TOOL,
  proposalResult,
  maskedArgumentRefusal,
  SEARCH_TOOL,
  searchToolDef,
  stringifyOutput,
  toolFacts,
  toolVersion,
  argumentLabels,
  type RunTool,
} from "./tools.js";
import { argsMac, bindingOf, closeQuestion, recordQuestion, runCallId, takeAnswer, type CallBinding } from "./inputs.js";
import { callsForOthers, HELD, NOT_REPEATED, pageDoesNotKnow, unknownOutcome, type ToolOutcome } from "./outcome.js";
import type { RunEventBus, SendRunEvent } from "./events.js";
import { listMcpServers, mcpRunTools } from "../mcp/servers.js";
import {
  addressOf,
  answerLanguage,
  handoffForeign,
  handoffMessage,
  languageOf,
  localizedDefault,
  messages,
  ownVersion,
  type FailureCode,
  type Messages,
  textLanguage,
} from "../i18n/messages.js";
import { withPageNames } from "../i18n/phrases.js";
import { chooseLanguage } from "../i18n/answerLanguages.js";
import { answerLanguagesOf } from "../db/store.js";
import { languageNoteGiven, noteLead, officialTextLines, runLanguage, withoutServerLines } from "./runLanguage.js";
import { contactNamesIn } from "../i18n/versions.js";
import { helperTotals, newTimings, timedReranker, timeInto, withRunTimings, type RunTimings } from "./timings.js";
import { maskSecrets } from "../lib/secrets.js";
import { addUsageOfDeletedRun } from "../lib/usageLedger.js";
import { onlyCourtesy, unansweredAnswer } from "../insights/unanswered.js";

export interface RunSubject {
  id: string;
  kind: "anonymous" | "user";
  name: string | null;
  email?: string | null | undefined;
}

export interface RunJob {
  runId: string;
  tenantId: string;
  widgetId: string;
  conversationId: string;
  /** The question as the model gets it. */
  userMessage: MessageRow;
  /** Files sent without words: `userMessage` holds the words the model gets instead (Messages.filesOnly), the stored one none. */
  filesOnly?: boolean | undefined;
  assistant: AssistantRow;
  access: string[];
  subject: RunSubject;
  context?: PageContext | undefined;
  clientTools?: ClientToolDef[] | undefined;
  /** The session's locale, else the widget's default: the answer language when the question does not show one. */
  locale?: string | null | undefined;
  /** Answer with the built-in extractive mode only (no language model), e.g. once the daily token budget is used up. */
  extractiveOnly?: boolean | undefined;
  /** The request that asked the question, for the log line written when the run ends. */
  requestId?: string | undefined;
  /**
   * The asker shows text only (a channel, 1.0.52): an action that asks for a confirmation, or a tool of the page, is
   * declined at once instead of waiting for an answer that cannot come; the stored answer's tool list marks it `declined`.
   */
  textOnly?: boolean | undefined;
  /** The asker's keys of the limits (ask.ts): a request for a person the assistant makes counts against them too. */
  limits?: { subject: string; address: string } | undefined;
}

export interface ExecutorOptions {
  /** Key that decrypts stored secrets (action headers, widget identity secrets). */
  secretsKey: Buffer;
  allowPrivateNetworks: boolean;
  /** Server version, sent as the MCP client version. */
  version?: string;
  /** Runs executing at once; more wait in a queue of `queueMax`. Unset = no limit. */
  maxConcurrent?: number;
  queueMax?: number;
  /** Runs (executing or waiting) per client IP. */
  perIpMax?: number;
  /** Reads a page of an official website (tests replace it); unset = readOfficialPage. */
  officialReader?: OfficialPageReader;
  /** How long the visitor has to answer a question (confirm an action, run a page tool); unset = 2 minutes. */
  inputTimeoutMs?: number;
  /**
   * Counts a request for a person the assistant makes without asking first against the limits of the person button's
   * (per visitor and per address, chat.ts): false once one is reached. Unset: not limited.
   */
  handoffAllowed?: (asker: { widgetId: string; subject: string; address: string }) => Promise<boolean>;
}

/** A place for one run, taken before the run is stored and released when it ends. */
export interface RunTicket {
  readonly ip: string;
  release(): void;
}

/** Why a run could not get a place: the queue is full, the client IP has too many, or the server is stopping. */
export type RefusedRun = "busy" | "ip" | "draining";

/** The reason runs are stopped with when the server shuts down: they end as interrupted (executor_lost). */
export class RunInterrupted extends Error {
  constructor() {
    super("server shutting down");
  }
}

/**
 * The widget was paused after the question was taken: the run ends (`widget_paused`) before its next model call or
 * tool, so nothing new starts after a pause. A model's answer already streaming finishes (and keeps what it wrote).
 */
export class WidgetPaused extends Error {
  constructor() {
    super("widget paused");
  }
}

/**
 * The run was ended elsewhere while this executor still ran it (marked lost by another instance
 * after a database stall, or deleted): it stops without writing anything more.
 */
export class RunTakenOver extends Error {
  constructor(readonly status: string) {
    super(`run ended elsewhere (${status})`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Why the built-in extractive mode answered: the token budget is used up, no language model could, or it did not. */
function extractiveReason(job: RunJob, builtin: boolean): RunTimings["extractive"] {
  if (job.extractiveOnly) return "budget";
  return builtin ? "model" : "none";
}

/** The answer's tokens plus those of the run's helper calls. */
const withHelpers = (usage: { inputTokens: number; outputTokens: number }, t: RunTimings) => {
  const h = helperTotals(t);
  return { inputTokens: usage.inputTokens + h.inputTokens, outputTokens: usage.outputTokens + h.outputTokens };
};

/**
 * Text is sent at once for the first piece, then every FLUSH_MS during the answer's first FLUSH_FAST_FOR_MS and
 * every FLUSH_LATER_MS after that, or at FLUSH_CHARS, whichever comes first. Each piece is a database write;
 * once the first lines are shown, the visitor reads while the rest arrives.
 */
const FLUSH_MS = 150;
const FLUSH_FAST_FOR_MS = 1000;
const FLUSH_LATER_MS = 250;
const FLUSH_CHARS = 400;
const HEARTBEAT_MS = 2000;
/** Default of RUN_REAPER_STALE_MS: a run without a heartbeat for this long lost its executor. */
const LOST_AFTER_MS = 12_000;
const MAX_RUN_MS = 6 * 60_000;
const MAX_TOOL_STEPS = 6;
/** Longest answer a model may write in one step to a visitor (the readiness check reads it: readiness/checks.ts). */
export const ANSWER_MAX_OUTPUT_TOKENS = 4096;
const INPUT_TIMEOUT_MS = 120_000;
const INPUT_POLL_MS = 400;
/** For the model: an action or MCP tool changed by the organization during the run is not performed. */
const CHANGED_MEANWHILE =
  "This action was changed by the organization during this conversation, so it was not performed. Tell the user, and ask how else you can help.";

/** What the texts of a run that ended without its executor read of it (see endedRunTexts). */
export interface EndedRun {
  question: string | null;
  /** The page's locale (the run's context). */
  locale: string | null | undefined;
  /** The widget's default locale, its answer languages and its assistant's form of address. */
  default_locale: string | null | undefined;
  answer_languages?: string[] | null | undefined;
  address?: string | null | undefined;
  /** What its answer did, when it was not finished: said to the visitor (stepsLine). */
  tool_calls?: ToolLogEntry[] | null | undefined;
}

/** The server's texts for such a run: in the run's language (within the widget's answer languages) and its assistant's form of address. */
function endedRunTexts(r: EndedRun) {
  const policy = answerLanguagesOf({ id: "run", answer_languages: r.answer_languages ?? null, source_language_note: false });
  return messages(chooseLanguage(policy, [r.question ?? ""], { page: r.locale, session: r.default_locale }).language, addressOf({ style: { address: r.address as never } }));
}

/**
 * The language an answer is written in (Message.lang, 1.0.55): for a model's answer the question's own language when it
 * shows one (the model is told to answer in it), else `language`, the server's; `language` for the server's own texts
 * (no model asked, or the quoting mode's "nothing found", which cites nothing); none for quotes from the sources (`cited`),
 * which stay in the sources' language.
 */
export function answerTextLanguage(
  mode: "quotes" | "model" | null,
  cited: boolean,
  question: string,
  language: string,
  ...locales: (string | null | undefined)[]
): string | null {
  if (mode === "quotes") return cited ? null : language;
  return mode === "model" ? (textLanguage(question, ...locales) ?? language) : language;
}

/** One tool call of an answer, as saved on its message (`tool_calls`). */
interface ToolLogEntry {
  name: string;
  isError: boolean;
  declined?: true;
  /** For calls that act elsewhere (an action, an MCP tool, a page tool). */
  outcome?: ToolOutcome;
  /** The step as the visitor saw it, for calls that act elsewhere and do not only read. */
  title?: string;
  /** Beside `title`: its arguments, as a keyed digest (argsMac), to know the same call in a later answer. */
  args?: string;
  /**
   * Beside `args`: a model has finished an answer that knew of this call, this one or one to the same question sent again,
   * so that answer tells the person; whether it reached them is not known. Missing in answers older versions saved: read as not told (callsBefore).
   */
  told?: true;
  /** While such a call is under way (left when the run ended first): it holds the conversation (ask.ts), and its step has no end yet. */
  callId?: string;
  /** On the last entry: the server's line on the steps (stepsLine), as it stands at the end of the answer's text. */
  line?: string;
}

/** Elsewhere: an action, an MCP tool, a page tool. */
const actsElsewhere = (tool: RunTool): boolean => tool.kind === "action" || tool.kind === "mcp" || tool.kind === "client";

/** A call as the server tells repeats apart: the tool and its exact arguments (argsMac). */
const callKey = (name: string, args: string): string => `${name}\n${args}`;

/** A question as the server tells «the same one sent again»: what was stored of it, its words and its files (fileMarks). */
export interface AskedQuestion {
  content: string;
  files?: string | undefined;
}
const sameQuestion = (a: AskedQuestion, b: AskedQuestion): boolean => a.content.trim() === b.content.trim() && (a.files ?? "") === (b.files ?? "");

/** What earlier answers did, or may have done, elsewhere, as far as it limits this one's calls. */
export interface CallsBefore {
  /** Calls (callKey) not made by themselves, with their outcome: no finished answer tells the person yet, and they send the same question again or (on a channel) had not received the answer. */
  held: Map<string, "done" | "unknown">;
  /** Calls whose outcome is still unknown, made again only once the person allows it on the card, where one can be shown. */
  asked: Set<string>;
  /** Tools the answers to this same question called: whatever the arguments they ask first, or are `held` where nobody can be asked. `unknown`: the card says that a request like it was sent. */
  tools: Map<string, { held: boolean; unknown: boolean }>;
  /** The answers whose calls no finished answer tells the person of yet: this one does, once a model finishes it. */
  untold: string[];
}

/**
 * What limits the calls of the answer to `question`. The same question sent again (the widget's «Try again» sends the same
 * words and files as a new question) is not the person's word for a second time: until a model has finished an answer
 * that knew of them, calls done or perhaps done are held. After such an answer they are made only through the card, which
 * says so: a model finished it, but nobody knows that it reached the person. In other words the person has said so: a
 * call done is made again as its tool is set, one whose outcome is still unknown only through the card.
 * On a channel it is known what reached the person: until the answer that tells of a call had gone out when they wrote,
 * the same call is held whatever their words, and the same question counts as sent before a finished answer.
 * `rows`: the conversation before the question, newest first; `sent` on a channel only, whether the row's text had gone out.
 */
export function callsBefore(
  question: AskedQuestion,
  rows: readonly (AskedQuestion & { id: string; role: string; status?: string; sent?: boolean; author_name?: string | null; tool_calls: readonly ToolLogEntry[] | null })[],
): CallsBefore {
  const before: CallsBefore = { held: new Map(), asked: new Set(), tools: new Map(), untold: [] };
  /** Still among the answers to this same question, however often it was sent. */
  let same = true;
  /** A finished answer to this same question had gone out: the assistant's, not a reply of the team. */
  let finishedSent = false;
  const seen = new Set<string>();
  let answers: typeof rows[number][] = [];
  for (const r of rows) {
    if (r.role !== "user") {
      answers.push(r);
      continue;
    }
    same &&= sameQuestion(question, r);
    for (const { id, tool_calls, status, sent, author_name } of answers) {
      if (same && sent && status === "complete" && !author_name) finishedSent = true;
      for (const c of [...(tool_calls ?? [])].reverse()) {
        if (!c.args || (c.outcome !== "done" && c.outcome !== "unknown")) continue;
        if (same && !c.told && !before.untold.includes(id)) before.untold.push(id);
        // The newest outcome of a call counts.
        const key = callKey(c.name, c.args);
        if (seen.has(key)) continue;
        seen.add(key);
        // An answer cut short is told of by a later, finished one.
        const told = !!c.told && (sent === undefined || (status === "complete" ? sent : finishedSent));
        if (sent === false || (same && !told)) before.held.set(key, c.outcome);
        else if (c.outcome === "unknown") before.asked.add(key);
        if (!same) continue;
        const tool = before.tools.get(c.name);
        before.tools.set(c.name, { held: !told || !!tool?.held, unknown: told || c.outcome === "unknown" || !!tool?.unknown });
      }
    }
    answers = [];
  }
  return before;
}

/** The files of messages, by their content (the same file sent again is a new upload), for sameQuestion. */
async function fileMarks(sql: Sql, tenantId: string, messageIds: string[]): Promise<Map<string, string>> {
  const rows = await sql<{ message_id: string; mark: string }[]>`
    SELECT message_id, string_agg(d, ' ' ORDER BY d) AS mark
    FROM (SELECT message_id, encode(sha256(data), 'hex') AS d FROM attachments WHERE tenant_id = ${tenantId} AND message_id = ANY(${messageIds})) f
    GROUP BY message_id`;
  return new Map(rows.map((r) => [r.message_id, r.mark]));
}

type Tx = Sql | import("postgres").TransactionSql<{}>;
type Fragment = import("postgres").PendingQuery<import("postgres").Row[]>;

/** A lost run as the reaper ends it (reapStale). */
interface LostRun extends EndedRun {
  status: string;
  conversation_id: string;
  widget_id: string;
  assistant_id: string;
  subject_id: string;
  subject_kind: RunSubject["kind"];
  user_message_id: string;
  source_count: number | null;
  guardrail: string | null;
  guardrail_detail: string | null;
}

/** The `message.completed` webhook. `usage` and `deploymentId` are null for an answer whose server was lost once it was stored. */
interface AnswerEvent {
  conversationId: string;
  widgetId: string;
  assistantId: string;
  runId: string;
  subject: RunSubject;
  question: { id: string; content: string };
  answer: Message;
  tools: ReturnType<typeof callsForOthers>;
  sourceCount: number;
  deploymentId: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  guardrail: { kind: string; detail: string | null } | null;
}

/** What finishMessage takes of an answer. */
type FinishedAnswer = Parameters<typeof finishMessage> extends [unknown, unknown, unknown, ...infer Rest] ? Rest : never;

/** Marks the calls of these answers as told to the person (ToolLogEntry.told). */
const markTold = (sql: Tx, tenantId: string, messageIds: string[]) => sql`
  UPDATE messages SET tool_calls = (
    SELECT jsonb_agg(CASE WHEN c ? 'args' THEN c || '{"told": true}'::jsonb ELSE c END ORDER BY n) FROM jsonb_array_elements(tool_calls) WITH ORDINALITY AS x(c, n))
  WHERE tenant_id = ${tenantId} AND id = ANY(${messageIds}) AND jsonb_array_length(tool_calls) > 0`;

const outcomesOf = (calls: readonly ToolLogEntry[]): string => {
  const names = (o: ToolOutcome) => [...new Set(calls.filter((c) => c.outcome === o).map((c) => c.name))].join(", ");
  const done = names("done");
  const unknown = names("unknown");
  return (done ? ` Already done: ${done}.` : "") + (unknown ? ` Outcome unknown, so not to be repeated by itself: ${unknown}.` : "");
};

/** For the model, in place of an answer cut short after it acted elsewhere: what it did, and what may have been done. */
export const interruptedNote = (calls: readonly ToolLogEntry[]): string => `[This answer was cut short before it was finished.${outcomesOf(calls)}]`;

/** An answer's text without the server's line on the steps at its end. */
export function withoutStepsLine(text: string, calls: readonly ToolLogEntry[]): string {
  const line = calls.at(-1)?.line;
  return line && text.endsWith(line) ? text.slice(0, -line.length).trimEnd() : text;
}

/** For the model, after an earlier complete answer: its calls that write. The text may not say them (quotes or a refusal in its place). */
export function writesNote(calls: readonly ToolLogEntry[]): string {
  const outcomes = outcomesOf(calls.filter((c) => c.title));
  return outcomes && `[Calls of this answer to other systems.${outcomes}]`;
}

/**
 * For the visitor, under an answer that no model finished after it acted elsewhere: the steps done, and those that may
 * have been. Empty when there are none.
 */
export function stepsLine(t: Pick<Messages, "stepsDone" | "stepsUnknown" | "stepsAgain">, calls: readonly ToolLogEntry[]): string {
  const line = (outcome: ToolOutcome, text: string) => {
    // A title is plain text: nothing in it is read as Markdown (a link, say).
    const titles = calls.flatMap((c) => (c.outcome === outcome && c.title ? [c.title.replace(/[[\]<>*_`\\]+/g, " ").replace(/\s+/g, " ").trim()] : []));
    return titles.length ? [text.replace("{steps}", () => [...new Set(titles)].join(", "))] : [];
  };
  const said = [...line("done", t.stepsDone), ...line("unknown", t.stepsUnknown)];
  return said.length ? [...said, t.stepsAgain].join(" ") : "";
}

/** `text`, then the line on the steps (stepsLine) when there is one. */
const withSteps = (text: string, line: string, gap = "\n\n"): string => (line && text.trim() ? `${text}${gap}${line}` : line || text);

/** What a run that ended without its executor did, or may have done, for the visitor; empty when nothing. */
export function lostRunSteps(r: EndedRun): string {
  return stepsLine(endedRunTexts(r), r.tool_calls ?? []);
}

/** The run.failed text for a run whose executor was lost, in the run's language, with its steps. */
export function lostRunMessage(r: EndedRun): string {
  return withSteps(endedRunTexts(r).failed.executor_lost, lostRunSteps(r), " ");
}

/** The run.cancelled text for a question cut off by a pause of the widget, in the run's language, with its steps. */
export function pausedRunMessage(r: EndedRun): string {
  return withSteps(endedRunTexts(r).paused, lostRunSteps(r), " ");
}

/** What a past question carried, for the history: images are not sent again; files are in <user_files>. */
function attachedNote(atts: { mediaType: string; name: string | null }[]): string {
  const images = atts.filter((a) => isImage(a.mediaType)).length;
  const files = atts.filter((a) => !isImage(a.mediaType)).map((a) => `"${(a.name ?? "file").replace(/"/g, "'")}"`);
  return (
    (images ? `\n\n[The user attached ${images} image(s) to this message; they are no longer visible.]` : "") +
    (files.length ? `\n\n[The user attached ${files.join(", ")} to this message; the text is in <user_files> while it fits.]` : "")
  );
}

/**
 * Executes runs in-process. Each run has exactly one writer (this executor),
 * so event sequence numbers are assigned locally without contention.
 */
export class RunExecutor {
  private readonly active = new Map<string, AbortController>();
  /** Tickets alive (runs waiting or executing), runs executing, and runs waiting for a slot. */
  private admitted = 0;
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly perIp = new Map<string, number>();
  private draining = false;
  /** Lost runs another connection holds, already logged (reapStale). */
  private heldRuns = new Set<string>();

  constructor(
    private readonly sql: Sql,
    private readonly bus: RunEventBus,
    private readonly models: ModelRegistry,
    private readonly log: Logger,
    private readonly opts: ExecutorOptions,
  ) {}

  /** How long a question to the visitor waits for its answer. */
  private get inputTimeoutMs(): number {
    return this.opts.inputTimeoutMs ?? INPUT_TIMEOUT_MS;
  }

  get activeCount(): number {
    return this.active.size;
  }

  /** Runs waiting for a free slot. */
  get queuedCount(): number {
    return this.waiting.length;
  }

  /** False once the server is shutting down: no new runs. */
  get accepting(): boolean {
    return !this.draining;
  }

  /** Take a place for a new run from this client IP, or say why there is none. Release it if the run is not started. */
  reserve(ip: string): RunTicket | RefusedRun {
    if (this.draining) return "draining";
    if (this.admitted >= (this.opts.maxConcurrent ?? Infinity) + (this.opts.queueMax ?? Infinity)) return "busy";
    if ((this.perIp.get(ip) ?? 0) >= (this.opts.perIpMax ?? Infinity)) return "ip";
    return this.ticket(ip);
  }

  private ticket(ip: string): RunTicket {
    this.admitted++;
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);
    let released = false;
    return {
      ip,
      release: () => {
        if (released) return;
        released = true;
        this.admitted--;
        const n = (this.perIp.get(ip) ?? 1) - 1;
        if (n > 0) this.perIp.set(ip, n);
        else this.perIp.delete(ip);
      },
    };
  }

  /** Wait for an execution slot (first come, first served). */
  private acquire(signal: AbortSignal): Promise<void> {
    if (this.running < (this.opts.maxConcurrent ?? Infinity)) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const go = () => {
        signal.removeEventListener("abort", stop);
        this.running++;
        resolve();
      };
      const stop = () => {
        const i = this.waiting.indexOf(go);
        if (i >= 0) this.waiting.splice(i, 1);
        reject(signal.reason ?? new Error("cancelled"));
      };
      signal.addEventListener("abort", stop, { once: true });
      this.waiting.push(go);
    });
  }

  private releaseSlot(): void {
    this.running--;
    this.waiting.shift()?.();
  }

  /** Fire and forget; errors are recorded on the run. Without a ticket the run takes a place regardless of limits. */
  start(job: RunJob, ticket: RunTicket = this.ticket("internal")): void {
    const controller = new AbortController();
    this.active.set(job.runId, controller);
    void withSpan(
      "invoke_agent",
      {
        attributes: {
          "gen_ai.operation.name": "invoke_agent",
          "gen_ai.agent.id": job.assistant.id,
          "gen_ai.agent.name": job.assistant.name,
          "gen_ai.conversation.id": job.conversationId,
          "m_ai_a.run_id": job.runId,
          "m_ai_a.tenant_id": job.tenantId,
        },
      },
      () => {
        const timings = newTimings();
        return withRunTimings(timings, () => this.execute(job, controller, timings));
      },
    )
      .catch((err) => this.log.error({ err, run: job.runId }, "run crashed"))
      .finally(() => {
        this.active.delete(job.runId);
        ticket.release();
      });
  }

  /** Cancel locally if running here; other instances notice via the heartbeat poll. */
  cancelLocal(runId: string): boolean {
    const c = this.active.get(runId);
    if (!c) return false;
    c.abort(new Error("cancelled"));
    return true;
  }

  /** Stop taking new runs (readiness fails and new questions get 503); runs in progress go on. */
  drain(): void {
    this.draining = true;
  }

  /**
   * Stop taking new runs, let those in progress finish for up to `graceMs`, then stop the rest:
   * they end with run.failed `executor_lost` ("the answer was interrupted") in their own language.
   */
  async shutdown(graceMs = 10_000): Promise<void> {
    this.draining = true;
    const deadline = Date.now() + graceMs;
    while (this.active.size && Date.now() < deadline) await sleep(100);
    for (const c of this.active.values()) c.abort(new RunInterrupted());
    // A moment for the stopped runs to record how they ended.
    const recorded = Date.now() + 5000;
    while (this.active.size && Date.now() < recorded) await sleep(50);
  }

  /**
   * A transaction that ends a run or its answer. Where the connection dies between two of its statements, the database
   * gives its rows free within seconds: until then nobody else could end the run.
   */
  private ending<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.sql.begin(async (tx) => {
      await tx`SET LOCAL idle_in_transaction_session_timeout = '15s'`;
      return work(tx);
    }) as Promise<T>;
  }

  /**
   * End runs whose executor died (no heartbeat for `staleMs`): one whose answer is stored completes with it; others in
   * progress are marked failed (executor_lost), those cancelled from another instance whose executor never confirmed it
   * are closed as cancelled. Safe on every instance: each run is ended by one of them only.
   */
  async reapStale(staleMs = LOST_AFTER_MS): Promise<number> {
    const lost = (db: Tx) => db`finished_at IS NULL AND status IN ('queued', 'running', 'cancelled')
      AND coalesce(heartbeat_at, created_at) < now() - make_interval(secs => ${staleMs / 1000})`;
    const rows = await this.sql<{ id: string; tenant_id: string; assistant_message_id: string | null }[]>`
      SELECT id, tenant_id, assistant_message_id FROM runs WHERE ${lost(this.sql)}`;
    let ended = 0;
    this.heldRuns = new Set(rows.flatMap((r) => (this.heldRuns.has(r.id) ? [r.id] : [])));
    // One run at a time, each on its own: a failure leaves the others unaffected. A run left without
    // its final event is still ended for the visitor by its stream (chat.ts, endedWithoutFinalEvent).
    for (const r of rows) {
      try {
        const answer = r.assistant_message_id ? await getMessage(this.sql, r.tenant_id, r.assistant_message_id) : null;
        const stored = answer?.status === "complete" ? toMessage(answer) : null;
        // Before the run ends: a run that ended is not looked at again, and its clients would never get the answer.
        if (stored) await this.bus.appendNext(r.id, "message.completed", { message: stored, answerMode: answer!.answer_mode ? "quotes" : null }, true);
        const run = await this.endLost(r, lost, stored);
        if (run === "held" && !this.heldRuns.has(r.id)) {
          this.heldRuns.add(r.id);
          this.log.warn({ run: r.id }, "a lost run cannot be ended yet: another database connection holds it or its answer (logged once)");
        }
        if (!run || run === "held") continue;
        ended++;
        if (stored) {
          await this.bus.appendNext(r.id, "run.completed", { usage: null }, true);
          continue;
        }
        const open = run.tool_calls?.find((c) => c.callId);
        // The step under way when its server was lost ends here: whether it was done is not known.
        if (open && !(await this.sql`SELECT 1 FROM run_events WHERE run_id = ${r.id} AND type = 'tool.completed' AND data->>'callId' = ${open.callId!}`).length) {
          await this.bus.appendNext(r.id, "tool.completed", { callId: open.callId!, name: open.name, isError: true, outcome: "unknown" });
        }
        const steps = lostRunSteps(run);
        if (run.status === "cancelled") await this.bus.appendNext(r.id, "run.cancelled", steps ? { message: steps } : {}, true);
        else await this.bus.appendNext(r.id, "run.failed", { code: "executor_lost", message: lostRunMessage(run) }, true);
      } catch (err) {
        this.log.error({ err, run: r.id }, "failed to record a lost run's end");
      }
    }
    return ended;
  }

  /**
   * Ends a lost run and its answer together, the answer first, as the deletion of a conversation takes them; one whose
   * answer is `stored` completes, with its webhooks. Null when that is not this pass's to do: the run was ended or goes
   * on, or its answer is not what was read. `held`: another connection holds one of them (skipped, so that one held for
   * long does not hold back the runs after it).
   */
  private endLost(r: { id: string; tenant_id: string; assistant_message_id: string | null }, lost: (db: Tx) => Fragment, stored: Message | null): Promise<LostRun | "held" | null> {
    return this.ending(async (tx) => {
      const heldOrEnded = async () => ((await tx`SELECT 1 FROM runs WHERE id = ${r.id} AND ${lost(tx)}`).length ? ("held" as const) : null);
      const [answer] = r.assistant_message_id
        ? await tx<{ status: string; tool_calls: ToolLogEntry[] }[]>`SELECT status, tool_calls FROM messages WHERE id = ${r.assistant_message_id} FOR NO KEY UPDATE SKIP LOCKED`
        : [];
      if (r.assistant_message_id && !answer) return heldOrEnded();
      if (answer && (answer.status === "complete") !== !!stored) return null;
      const [run] = await tx<LostRun[]>`
        SELECT id, status, conversation_id, widget_id, user_message_id, source_count, guardrail, guardrail_detail, context->>'locale' AS locale,
          (SELECT c.assistant_id FROM conversations c WHERE c.id = conversation_id) AS assistant_id,
          (SELECT c.subject_id FROM conversations c WHERE c.id = conversation_id) AS subject_id,
          (SELECT c.subject_kind FROM conversations c WHERE c.id = conversation_id) AS subject_kind,
          (SELECT m.content FROM messages m WHERE m.id = user_message_id) AS question,
          (SELECT w.default_locale FROM widgets w WHERE w.id = widget_id) AS default_locale,
          (SELECT w.answer_languages FROM widgets w WHERE w.id = runs.widget_id) AS answer_languages,
          (SELECT a.style->>'address' FROM widgets w JOIN assistants a ON a.id = w.assistant_id WHERE w.id = runs.widget_id) AS address
        FROM runs WHERE id = ${r.id} AND assistant_message_id IS NOT DISTINCT FROM ${r.assistant_message_id} AND ${lost(tx)} FOR NO KEY UPDATE SKIP LOCKED`;
      if (!run) return heldOrEnded();
      run.tool_calls = answer?.tool_calls ?? null;
      if (stored) {
        await tx`UPDATE runs SET status = 'completed', error_code = NULL, error_message = NULL, finished_at = now() WHERE id = ${r.id}`;
        await this.answerWebhooks(tx, r.tenant_id, {
          conversationId: run.conversation_id,
          widgetId: run.widget_id,
          assistantId: run.assistant_id,
          runId: r.id,
          subject: { id: run.subject_id, kind: run.subject_kind, name: null },
          question: { id: run.user_message_id, content: run.question ?? "" },
          answer: stored,
          tools: callsForOthers(run.tool_calls ?? []),
          sourceCount: run.source_count ?? 0,
          deploymentId: null,
          usage: null,
          guardrail: run.guardrail ? { kind: run.guardrail, detail: run.guardrail_detail } : null,
        });
        return run;
      }
      const cancelled = run.status === "cancelled";
      if (answer) {
        // What it did, or may have done, elsewhere (its journal): said to the visitor, whose text of the answer is lost.
        await tx`
          UPDATE messages SET status = ${cancelled ? "cancelled" : "failed"}, content = CASE WHEN content = '' THEN ${lostRunSteps(run)} ELSE content END
          WHERE id = ${r.assistant_message_id} AND status = 'streaming'`;
      }
      await tx`
        UPDATE runs SET status = ${cancelled ? "cancelled" : "failed"}, error_code = ${cancelled ? "cancelled" : "executor_lost"},
          error_message = ${cancelled ? tx`error_message` : "run interrupted"}, finished_at = now()
        WHERE id = ${r.id}`;
      return run;
    });
  }

  /**
   * What an answer's end tells the organization's webhooks: the answer, and the guardrail that replaced it, if one did.
   * Queued in the transaction that ends the run: once, whatever happens to the server or its connection.
   */
  private async answerWebhooks(tx: Tx, tenantId: string, e: AnswerEvent): Promise<void> {
    await emitWebhook(tx, tenantId, "message.completed", e);
    if (!e.guardrail) return;
    const { conversationId, widgetId, assistantId, runId, subject, question } = e;
    await emitWebhook(tx, tenantId, "guardrail.triggered", { conversationId, widgetId, assistantId, runId, subject, rule: e.guardrail.kind, detail: e.guardrail.detail, question });
  }

  /** Wait for the widget's answer to a tool.input_required event: the answer given for this very call, taken once. */
  private async waitForInput(runId: string, callId: string, binding: CallBinding, signal: AbortSignal): Promise<Record<string, unknown> | null> {
    const deadline = Date.now() + this.inputTimeoutMs;
    while (!signal.aborted && Date.now() < deadline) {
      const answer = await takeAnswer(this.sql, runId, callId, binding);
      if (answer) return answer;
      await new Promise((r) => setTimeout(r, INPUT_POLL_MS));
    }
    if (signal.aborted) throw signal.reason ?? new Error("cancelled");
    // No answer is accepted from now on; one that came just before still counts.
    await closeQuestion(this.sql, runId, callId);
    return takeAnswer(this.sql, runId, callId, binding);
  }

  private async buildTools(
    job: RunJob,
    models: ModelRegistry,
    onSearch: (q: string, period: SearchPeriod | null) => Promise<string>,
    /** `read_source_page` (with the search): a page of the assistant's own sources, whole. */
    onOpenPage: (input: Record<string, unknown>) => Promise<string>,
    onHandoff: (reason: string, team?: string | null) => Promise<string>,
    /** The tool offers a person (the card) instead of handing over (1.0.47). */
    confirm: boolean,
    /** The steps' titles, in the answer's language. */
    t: Pick<Messages, "searchStep" | "pageStep" | "handoffStep">,
    /** Whom the organization serves (1.0.55): the handoff tool's wording. */
    sector: OrganizationSector,
    groups: TeamRow[] = [],
  ): Promise<Map<string, RunTool>> {
    const a = job.assistant;
    const tools = new Map<string, RunTool>();
    if (!models.hasLanguageModel(a.model_alias)) return tools;
    if (a.agentic_search && a.source_ids.length) {
      tools.set(SEARCH_TOOL, {
        def: searchToolDef,
        title: t.searchStep,
        kind: "builtin",
        confirm: false,
        run: async (input) => {
          const period = periodOf(input);
          return period === "invalid" ? { content: INVALID_PERIOD, isError: true } : { content: await onSearch(String(input.query ?? ""), period), isError: false };
        },
      });
      // A whole page, when the passages found are a slice of a longer one (a listing, a long table, fees).
      tools.set(SOURCE_PAGE_TOOL, {
        def: sourcePageToolDef,
        title: t.pageStep,
        kind: "builtin",
        confirm: false,
        run: async (input) => ({ content: await onOpenPage(input), isError: false }),
      });
    }
    if (a.handoff.enabled) {
      tools.set(HANDOFF_TOOL, {
        def: handoffToolFor(confirm, groups, sector),
        title: t.handoffStep,
        kind: "builtin",
        confirm: false,
        run: async (input) => ({ content: await onHandoff(String(input.reason ?? ""), typeof input.team === "string" ? input.team : null), isError: false }),
      });
    }
    if (a.action_ids.length) {
      const actions = (await listActions(this.sql, job.tenantId, a.action_ids)).filter(
        (x) => x.enabled && (!x.require_user || job.subject.kind === "user"),
      );
      if (actions.length) {
        const w = await this.sql<{ identity_secret: string }[]>`SELECT identity_secret FROM widgets WHERE id = ${job.widgetId}`;
        const sealed = w[0]?.identity_secret;
        const signingSecret = sealed ? readSecret(this.opts.secretsKey, sealed, { kind: "widget", id: job.widgetId, tenantId: job.tenantId }, this.log) : null;
        // A secret saved under another SECRET_KEY (logged once): no action is called, as none could be signed.
        const signingUnreadable = Boolean(sealed) && signingSecret === null;
        const caller = {
          subjectId: job.subject.id.replace(/^(user|anon):/, ""),
          subjectKind: job.subject.kind,
          name: job.subject.name,
          email: job.subject.email ?? null,
          groups: job.access.filter((g) => g !== "public" && g !== "users"),
          conversationId: job.conversationId,
        };
        for (const x of actions) {
          if (tools.has(x.name)) continue;
          tools.set(x.name, actionTool(x, { key: this.opts.secretsKey, signingSecret, signingUnreadable, caller, allowPrivate: this.opts.allowPrivateNetworks, log: this.log }, { sql: this.sql, assistantId: a.id }));
        }
      }
    }
    if (a.mcp_server_ids.length) {
      const servers = await listMcpServers(this.sql, job.tenantId, a.mcp_server_ids);
      const deps = { sql: this.sql, key: this.opts.secretsKey, allowPrivate: this.opts.allowPrivateNetworks, version: this.opts.version ?? "1", log: this.log };
      for (const t of mcpRunTools(deps, servers, job.subject.kind === "user", a.id)) if (!tools.has(t.def.name)) tools.set(t.def.name, t);
    }
    if (a.client_tools) for (const t of job.clientTools ?? []) if (!tools.has(t.name)) tools.set(t.name, clientTool(t));
    return tools;
  }

  private async execute(job: RunJob, controller: AbortController, timings: RunTimings): Promise<void> {
    const { sql, bus } = this;
    const started = Date.now();
    let seq = 0;
    // One append at a time, in call order: streams rely on a run's events committing in sequence.
    // After a failed append (its number may be taken by another writer) nothing more is appended.
    let appending: Promise<unknown> = Promise.resolve();
    let appendFailed: unknown = null;
    const send: SendRunEvent = (type, data) => {
      const n = ++seq;
      const p = appending.then(() => {
        if (appendFailed) throw appendFailed;
        return bus.append(job.runId, n, type, data as never);
      });
      appending = p.catch((err: unknown) => {
        appendFailed ??= err;
      });
      return p;
    };
    const timeout = setTimeout(() => controller.abort(new Error("run timed out")), MAX_RUN_MS);
    const signal = controller.signal;

    // Heartbeat; it also notices a cancel from another instance, and a run ended elsewhere.
    type RunState = { status: string; finished: boolean };
    const endedElsewhere = (r: RunState | undefined) => {
      if (r && !r.finished && r.status === "cancelled") controller.abort(new Error("cancelled"));
      else if (!r || r.finished || (r.status !== "queued" && r.status !== "running")) controller.abort(new RunTakenOver(r?.status ?? "deleted"));
    };
    let beating = true;
    const heartbeat = setInterval(() => {
      void sql<RunState[]>`
        UPDATE runs SET heartbeat_at = now() WHERE id = ${job.runId} RETURNING status, finished_at IS NOT NULL AS finished`
        .then(([r]) => {
          if (beating) endedElsewhere(r);
        })
        .catch(() => {});
    }, HEARTBEAT_MS);
    const stopHeartbeat = () => {
      beating = false;
      clearInterval(heartbeat);
    };

    let assistantMsg: MessageRow | null = null;
    /** The answer once it is stored as complete: from then on its run ends as completed, whatever fails after it. */
    let stored: Message | null = null;
    /** What the run's end says beside the answer, known before it is stored. */
    let ending: { unanswered: boolean; noFit?: boolean; sourceCount: number; guardrail: AnswerEvent["guardrail"] } | null = null;
    /** `message.completed` is among the run's events. */
    let announced = false;
    /** The run ended as completed here. */
    let completed = false;
    let text = "";
    /** The passages the answer is given, once found (the same array as `sources` below). */
    let passages: SourcePassage[] = [];
    let deploymentId: string | null = null;
    /** The deployment that answered is the built-in extractive mode (as the router reports it: also its stand-in). */
    let builtin = false;
    /** How answers are written now, for the client: null when no model was asked (refused before), also while only quotes answer (e.g. the daily budget used up). */
    let answerMode: "quotes" | "model" | null = null;
    const usage = { inputTokens: 0, outputTokens: 0 };
    /** When the run was created (its day in the usage ledger), known once it started. */
    let createdAt: Date | null = null;
    /** The run's tokens are in the usage ledger: written onto the run (its triggers count them), or counted after its deletion. */
    let usageCounted = false;
    let firstTokenMs: number | null = null;
    const toolLog: ToolLogEntry[] = [];
    /** A call that may change something elsewhere, from its start until its end is logged. */
    const underWay: { call: (ToolLogEntry & { callId: string }) | null } = { call: null };
    /** The tool-call ids given in this run (runCallId). */
    const callIds = new Set<string>();
    /** Calls (tool and arguments) whose outcome is unknown: not sent again in this run. */
    const unknownCalls = new Set<string>();
    /**
     * The answer's journal: its tool calls, written to its message as each call that acts elsewhere starts (as unknown)
     * and ends, so an answer cut short (failed, stopped, its server lost) still says what was done or may have been.
     */
    const journal = async (starting?: Required<Pick<ToolLogEntry, "name" | "title" | "args" | "callId">>) => {
      if (!assistantMsg) return;
      if (!starting) {
        await sql`UPDATE messages SET tool_calls = ${sql.json(toolLog)} WHERE id = ${assistantMsg.id}`;
        return;
      }
      signal.throwIfAborted();
      const call = { ...starting, isError: true, outcome: "unknown" as const };
      // Stopped through another server meanwhile: the call does not start (the heartbeat would notice only later). FOR
      // SHARE: a stop waits for this, or this for the stop, so once a stop has returned the call is journaled or never made.
      const [going] = await sql`
        WITH going AS (SELECT id FROM runs WHERE id = ${job.runId} AND status = 'running' FOR SHARE)
        UPDATE messages m SET tool_calls = ${sql.json([...toolLog, call])} FROM going WHERE m.id = ${assistantMsg.id} RETURNING m.id`;
      if (!going) {
        const [run] = await sql<RunState[]>`SELECT status, finished_at IS NOT NULL AS finished FROM runs WHERE id = ${job.runId}`;
        endedElsewhere(run);
        throw signal.reason ?? new RunTakenOver(run?.status ?? "deleted");
      }
      underWay.call = call;
    };
    /** The answer as complete, unless another server that took this one for lost has ended it: what it told the visitor stands. */
    const finishAnswer = async (db: Tx, ...as: FinishedAnswer): Promise<MessageRow> => {
      const row = await finishMessage(db, job.tenantId, assistantMsg!.id, ...as);
      if (!row) throw new RunTakenOver("finished");
      return row;
    };
    /** Stores the answer as complete. An error does not say it was not stored (the connection lost after the commit): what is stored counts. */
    const store = async (write: () => Promise<MessageRow>): Promise<MessageRow> => {
      try {
        return await write();
      } catch (err) {
        if (err instanceof RunTakenOver) throw err;
        const id = assistantMsg!.id;
        // FOR SHARE: a commit still under way ends first.
        const kept = await sql<{ status: string }[]>`SELECT status FROM messages WHERE tenant_id = ${job.tenantId} AND id = ${id} FOR SHARE`
          .then(([m]) => (m?.status === "complete" ? getMessage(sql, job.tenantId, id) : null))
          .catch(() => null);
        if (!kept) throw err;
        this.log.warn({ err, run: job.runId }, "answer stored although the database call failed");
        return kept;
      }
    };
    /** The client hears of the stored answer, also after an event before it could not be sent. Before the run ends: then it offers no second try. */
    const announce = async (answer: Message) => {
      if (announced) return;
      try {
        await send("message.completed", { message: answer, answerMode });
      } catch (err) {
        this.log.warn({ err, run: job.runId }, "message.completed append failed; retrying");
        await bus.appendNext(job.runId, "message.completed", { message: answer, answerMode }, true);
      }
      announced = true;
    };
    /** Ends the run with its stored answer. Where the database refuses that too, the reaper does. */
    const complete = async (answer: Message) => {
      const { unanswered, noFit, sourceCount, guardrail } = ending!;
      await announce(answer);
      stopHeartbeat();
      this.finishTimings(job, timings, builtin, firstTokenMs, started);
      // Every model call of the run counts: the answer and its helper calls (budget, usage, cost).
      const total = withHelpers(usage, timings);
      const done = await this.ending(async (tx) => {
        const [row] = await tx`
          UPDATE runs SET status = 'completed', finished_at = now(), deployment_id = ${deploymentId},
            input_tokens = ${total.inputTokens}, output_tokens = ${total.outputTokens}, first_token_ms = ${firstTokenMs},
            timings = ${tx.json(timings as never)}, unanswered = ${unanswered}${noFit ? tx`, source_count = 0` : tx``}
          WHERE id = ${job.runId} AND tenant_id = ${job.tenantId} AND finished_at IS NULL RETURNING id`;
        if (!row) return false;
        await this.answerWebhooks(tx, job.tenantId, {
          conversationId: job.conversationId,
          widgetId: job.widgetId,
          assistantId: job.assistant.id,
          runId: job.runId,
          subject: job.subject,
          question: { id: job.userMessage.id, content: job.userMessage.content },
          answer,
          tools: callsForOthers(toolLog),
          sourceCount,
          deploymentId,
          usage: total,
          guardrail,
        });
        return true;
      });
      // Ended already: as completed with this answer, by this server (it did not hear so) or another one, with its
      // webhooks: only what follows may be missing. In any other way: what the other server told stands.
      if (!done && (await sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${job.runId}`)[0]?.status !== "completed") throw new RunTakenOver("finished");
      completed = true;
      usageCounted = true;
      await this.endCompleted(job, send, { usage: total, answerMode });
      this.logEnd(job, "completed", null, deploymentId, timings);
      metrics.runs.inc({ status: "completed", deployment: deploymentId ?? "none" });
      metrics.tokens.inc({ direction: "input", deployment: deploymentId ?? "none" }, usage.inputTokens);
      metrics.tokens.inc({ direction: "output", deployment: deploymentId ?? "none" }, usage.outputTokens);
      if (firstTokenMs !== null) metrics.ttft.observe(firstTokenMs, { deployment: deploymentId ?? "none" });
    };
    const a = job.assistant;
    // The tenant's console-connected models first, then the server's; only the extractive mode when asked.
    const tenantModels = this.models.forTenant(job.tenantId);
    const models = job.extractiveOnly ? tenantModels.extractiveOnly() : tenantModels;
    // The question's language until the widget's answer languages and the conversation are read (runLanguage, below).
    let language = answerLanguage(job.userMessage.content, job.context?.locale, job.locale);
    const address = addressOf(a);
    // Whom the organization serves (1.0.55): the wording of the built-in texts and of the model's rules.
    const sector = await cachedSector(this.sql, job.tenantId);
    let t = messages(language, address, sector);
    /** A passage as the visitor's citation, with a PDF's pages named in the answer's language. */
    const shownCitation = (s: SourcePassage) => {
      const c = toCitation(s);
      return { ...c, title: withPageNames(c.title, language) };
    };
    let slot = false;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    /** Sends the text held back for its source numbers, while it may still go (not after a blocked term). */
    let sendRest: (() => Promise<void>) | null = null;
    /** With law texts on, the answer as the law check leaves it: also what is stored of a run that ends early. */
    let lawGate: ((answer: string) => string) | null = null;
    // Knowledge search with the reranker's time counted.
    const searchModels = models.reranker ? (Object.create(models, { reranker: { value: timedReranker(models.reranker, timings) } }) as ModelRegistry) : models;

    try {
      // Waiting for a slot keeps the run queued (the heartbeat above keeps it alive).
      const queued = Date.now();
      await this.acquire(signal);
      slot = true;
      timings.queueMs = Date.now() - queued;
      // Paused while the question waited for a place: it ends here, no model is called.
      await this.endIfPaused(job);
      const [run] = await sql<{ status: string; created_at: Date }[]>`
        UPDATE runs SET status = CASE WHEN status = 'queued' THEN 'running' ELSE status END, started_at = now(), heartbeat_at = now()
        WHERE id = ${job.runId} RETURNING status, created_at`;
      createdAt = run?.created_at ?? null;
      if (run?.status === "cancelled") controller.abort(new Error("cancelled"));
      else if (run?.status !== "running") controller.abort(new RunTakenOver(run?.status ?? "deleted"));
      signal.throwIfAborted();
      await send("run.started", { modelAlias: a.model_alias });

      // National law texts (1.0.54): read when the sources do not answer, when a model of the assistant can use tools.
      const law = lawSourcesOf(a);
      const lawOn = law.enabled && models.hasLanguageModel(a.model_alias);
      // Citations only for law texts: a follow-up reads again the articles the previous answer cited.
      const historyRows = await sql<{ id: string; role: "user" | "assistant"; content: string; files?: string; sent?: boolean; author_name: string | null; attachments: { mediaType: string; name: string | null }[]; citations: EarlierTurn["citations"]; status: string; tool_calls: ToolLogEntry[] | null }[]>`
        SELECT id, role, CASE WHEN author_name IS NOT NULL THEN '[' || author_name || ', a person on the support team, wrote:] ' || content ELSE content END AS content,
          author_name, attachments, ${lawOn ? sql`CASE WHEN role = 'assistant' THEN citations END` : sql`NULL::jsonb`} AS citations,
          status, tool_calls
        FROM messages
        WHERE conversation_id = ${job.conversationId} AND id <> ${job.userMessage.id}
          AND (status = 'complete'
            -- An answer cut short after it acted elsewhere: what it did (or may have done) is kept for the model. Still
            -- 'streaming' when it was stopped through another server and a call of it has not come back yet.
            OR (role = 'assistant' AND status IN ('failed', 'cancelled', 'streaming')
              AND (tool_calls @> '[{"outcome": "done"}]'::jsonb OR tool_calls @> '[{"outcome": "unknown"}]'::jsonb)))
        ORDER BY created_at DESC, id DESC LIMIT 40`;
      const question: AskedQuestion & { id: string } = { id: job.userMessage.id, content: job.filesOnly ? "" : job.userMessage.content };
      // Files count by what is in them, read only where something depends on it: an answer before acted elsewhere.
      if (historyRows.some((r) => r.tool_calls?.some((c) => c.args))) {
        const withFiles: (typeof question)[] = historyRows.filter((r) => r.role === "user" && r.attachments?.length && r.content.trim() === question.content.trim());
        if (job.userMessage.attachments?.length) withFiles.push(question);
        const marks = withFiles.length ? await fileMarks(sql, job.tenantId, withFiles.map((r) => r.id)) : null;
        for (const r of withFiles) r.files = marks!.get(r.id) ?? r.id;
        if (job.textOnly) {
          const sent = await answersSent(sql, job);
          for (const r of historyRows) r.sent = sent.has(r.id);
        }
      }
      const before = callsBefore(question, historyRows);
      // Earlier answers that cite a page left out of the answers since: the model does not get their words back.
      const leftOut = await answersCitingLeftOut(sql, job.tenantId, a.source_ids, historyRows.filter((r) => r.role === "assistant" && !r.author_name).map((r) => r.id));
      // For texts written per language (handoff message, refusals): the language of the visitor's latest messages, as for the handoff button.
      const latest = [job.userMessage.content, ...historyRows.filter((r) => r.role === "user").slice(0, 2).map((r) => r.content)];
      // What the models see of what people wrote (the visitor, the team): masked when the assistant masks personal data.
      const visitor = visitorText(
        a,
        job.userMessage.content,
        historyRows.reverse().map((r) => ({
          role: r.role,
          // Earlier answers lose their citation markers (the numbers belonged to their own search) and the server's lines.
          content:
            r.status !== "complete"
              ? interruptedNote(r.tool_calls ?? [])
              : (r.role === "assistant" && !r.author_name
                  ? withSteps(leftOut.has(r.id) ? LEFT_OUT_ANSWER : withoutCitationMarks(withoutServerLines(withoutStepsLine(r.content, r.tool_calls ?? []))), writesNote(r.tool_calls ?? []))
                  : r.content) + attachedNote(r.attachments ?? []),
          author_name: r.author_name,
        })),
      );
      // Masked turn by turn, before an answer and a team reply that follow each other are merged.
      const history = trimHistory(visitor.history.map(({ role, content }) => ({ role, content })));
      // The answer's language, within the widget's answer languages (1.0.47); told to the model after the question and
      // after tool results: in visitor mode when the question shows one, in list mode always.
      const spokenIn = await runLanguage(sql, {
        tenantId: job.tenantId,
        widgetId: job.widgetId,
        conversationId: job.conversationId,
        newestFirst: latest,
        question: visitor.question,
        where: { page: job.context?.locale, session: job.locale },
      });
      language = spokenIn.choice.language;
      t = messages(language, address, sector);
      const spoken = { language, found: spokenIn.choice.found };
      const answerIn = spokenIn.answerIn;
      const aux = auxAlias(models, a.model_alias);
      const helpers = helperModels(models, a.model_alias, aux);
      // Paused meanwhile: no model call goes on to another deployment after one failed (the run ends instead).
      const beforeFailover = () => this.endIfPaused(job);

      // Guardrails: the term list is checked locally; the classifier runs in parallel with retrieval.
      const g = guardrailsOf(a);
      const terms = new TermMatcher(g.blockedTerms);
      const termHit = terms.find(job.userMessage.content) !== null;
      let handedOff = false;
      // Ask the visitor before passing them to a person (1.0.47): the run offers one (handoff.proposed, the card) and
      // the visitor's "yes" asks for them; nothing reaches the team before. Not while they already wait for one: asking
      // again then keeps their place and reminds the team, as without asking first (there is nothing to confirm). That
      // is read here for the prompt and the tool, and decided again on the locked conversation when the run hands over
      // or offers a person: the visitor may have asked (the person button) or stopped waiting meanwhile.
      const askFirst = a.handoff.enabled && handoffOf(a.handoff).confirm!;
      const confirm =
        askFirst && !(await sql`SELECT 1 FROM conversations WHERE tenant_id = ${job.tenantId} AND id = ${job.conversationId} AND ${sql.unsafe(VISITOR_WAITING)}`).length;
      // Nobody of the team can answer now (1.0.54, operator hours): the model offers no person and promises no reply,
      // and the card says so, with the office's contacts; "closed" when a request would not reach the team either.
      // Only people who may answer on the conversation's site count (eligible.ts), as for the alerts.
      const team = a.handoff.enabled ? await teamNow(sql, job.tenantId, new Date(), null, job.widgetId) : null;
      // Groups (1.0.55), only asking first: the card offers them, each with whether someone of it can answer now; nobody
      // is away while one of them can. When a request finds its group by itself (1.0.56), also without asking first.
      const auto = a.handoff.enabled && (await teamSettings(sql, job.tenantId)).choice === "auto";
      const groups = confirm || (auto && !askFirst) ? await offeredTeams(sql, a, auto) : [];
      const groupsNow = groups.length ? await teamsNow(sql, job.tenantId, groups, new Date(), job.widgetId) : null;
      const someGroupOpen = !!groupsNow && [...groupsNow.values()].some((g) => g.open);
      const away = someGroupOpen ? null : team && !team.status.open ? (team.recorded ? ("recorded" as const) : ("closed" as const)) : null;
      /** The group the model names with its handoff tool, one of those offered; null when it names none, absent when no model was asked. */
      const namedBy = (modelTeam?: string | null) =>
        modelTeam === undefined ? undefined : (groups.find((g) => g.name.trim().toLowerCase() === modelTeam?.trim().toLowerCase())?.id ?? null);
      /** What the visitor wrote before this question, newest first. */
      const wroteBefore = visitor.history.filter((m) => m.role === "user").map((m) => m.content).reverse();
      /** The group the visitor's words clearly show, unless the model names another one or none; without, the likelier ones first. */
      const fitFor = (modelTeam?: string | null) => (groups.length ? fitTeam(groups, { now: [visitor.question], before: wroteBefore }, namedBy(modelTeam)) : undefined);
      /** The offer of a person this answer makes, with the request's reason (one per answer). */
      const offer: { proposal: { reason: string | null } | null } = { proposal: null };
      const propose = async (reason: string | null, modelTeam?: string | null): Promise<void> => {
        if (offer.proposal || !assistantMsg) return;
        offer.proposal = { reason };
        // Stored before the client hears of it: "yes" works from the card's first moment, also if the run fails later.
        // With the group the card says the request goes to by itself (1.0.56), when one clearly fits.
        const fit = fitFor(modelTeam);
        await recordProposal(sql, { tenantId: job.tenantId, conversationId: job.conversationId, messageId: assistantMsg.id, reason, teamId: auto ? (fit?.team ?? null) : null });
        // The card's texts in the visitor's language (a language the server has texts for); while nobody of the team can
        // answer (1.0.54), that line and what the card offers instead, with the office's contacts' names in that language
        // (the contact link's own text there, else "Contact page" in it: never the main text in another language).
        const card = messages(spoken.language, address, sector).handoffCard;
        const [w] = team && away ? await sql<{ default_locale: string | null }[]>`SELECT default_locale FROM widgets WHERE id = ${job.widgetId}` : [];
        const shown = groups.map((g) => ({ id: g.id, name: g.name, open: groupsNow?.get(g.id)?.open ?? true }));
        // The group the visitor's words clearly point to (1.0.55), marked on the card or, by itself (1.0.56), named in it;
        // none when unsure. Logged, so right proposals can be counted.
        const proposed = fit?.team ? shown.find((g) => g.id === fit.team) : undefined;
        if (fit && proposed) {
          await logTeamEvent(sql, {
            tenantId: job.tenantId,
            conversationId: job.conversationId,
            kind: "proposed",
            team: { id: proposed.id, name: proposed.name },
            messageId: assistantMsg.id,
            actor: { id: null, name: fit.by ?? "topic" },
            note: fit.topic,
          });
        }
        const sentTo = auto ? proposed : undefined;
        const words = { language: spoken.language, address, sector };
        await send("handoff.proposed", {
          messageId: assistantMsg.id,
          question: card.question,
          line: card.line,
          yes: card.yes,
          no: card.no,
          lang: spoken.language,
          ...(team && away && !sentTo
            ? {
                availability: availabilityText(team.status, team.hours.timeZone, spoken.language, new Date(), addressOf(job.assistant)),
                away: card.away,
                leave: card.leave,
                stay: card.stay,
                leaveNote: card.leaveNote,
                contacts: contactNamesIn(a, w?.default_locale, spoken.language),
              }
            : {}),
          ...(sentTo ? cardFor(words, sentTo, shown) : groups.length ? cardAmong(words, shown, fit) : {}),
        });
      };
      /** Whether this answer may make a new request for a person (the person button's limits), decided once. */
      let allowed: Promise<boolean> | undefined;
      const newRequestAllowed = () =>
        (allowed ??= job.limits && this.opts.handoffAllowed ? this.opts.handoffAllowed({ widgetId: job.widgetId, ...job.limits }) : Promise.resolve(true));
      const onHandoff = async (reason: string, modelTeam?: string | null): Promise<string> => {
        const asked = { tenantId: job.tenantId, conversationId: job.conversationId, assistant: a, reason: reason || null, trigger: "assistant" as const, subject: job.subject, context: job.context ?? null, language: spoken };
        // Asking first, nothing reaches the team before «Sì»: an open request on the locked conversation (the visitor
        // waits now, also when they pressed the person button while this answer was written) is only reminded. Without
        // one (none, or it ended meanwhile: cancelled, at the limit, closed) the visitor is offered a person instead.
        // Without asking first, an open request is reminded as when asking first; only a new one counts against the
        // person button's limits, once per answer. Past them the visitor is offered a person instead, and their «Sì»
        // meets the same limits.
        const deps = { sql, models, log: this.log, bus: this.bus };
        const r =
          (await requestHandoff(deps, { ...asked, onlyOpen: true })) ??
          (!askFirst && (await newRequestAllowed()) ? await requestHandoff(deps, { ...asked, fit: fitFor(modelTeam) }) : null);
        if (!r) {
          await propose(reason || null, modelTeam);
          return proposalResult(answerIn, !!away, sector);
        }
        if (!handedOff) {
          handedOff = true;
          await send("handoff.requested", handoffEventData(r));
        }
        return handoffResult({ ...r, sector }, answerIn, handoffForeign(a, spoken, r.message));
      };

      // A message that only asks for a person is handled at once, as the handoff tool would handle it: no safety check,
      // search or model call (see onlyAsksForPerson). Asking first, the visitor is offered a person (the card; no
      // tokens) unless their request is open then (it is reminded), else handed over. Not with a blocked term (refused
      // below), with attachments (a model reads them), or when the card or the handoff message would be in another
      // language than the visitor's (the model writes in theirs). Asking first, the card may be shown, also to a visitor
      // who waited when the run started (when their request ended meanwhile).
      const foreign = (askFirst && spoken.found !== null && languageOf(spoken.found) !== spoken.language) || (!confirm && handoffForeign(a, spoken, handoffMessage(a, spoken)));
      if (!termHit && a.handoff.enabled && !job.userMessage.attachments?.length && onlyAsksForPerson(job.userMessage.content) && !foreign) {
        await this.endIfPaused(job);
        assistantMsg = await this.beginAnswer(job);
        await send("message.started", { messageId: assistantMsg.id });
        await onHandoff(visitor.question.slice(0, 500));
        // No question without an answer; an offer alone is no answer either (offer_only: Insights leave it out). No model
        // was asked (answerMode null): the client's start screen stays as it is. Only the summary written for the team, if
        // any, used tokens (none for an offer).
        ending = { unanswered: false, sourceCount: 0, guardrail: null };
        stored = toMessage(await store(() => finishAnswer(sql, "", [], "complete", null, offer.proposal && { ...offer.proposal, only: true })));
        await complete(stored);
        return;
      }
      const guard = checkQuestion(
        { models: helpers, log: this.log },
        { alias: aux, question: visitor.question, previous: [...history].reverse().find((t) => t.role === "user")?.content, guardrails: g, terms, signal, language, own: { assistant: a, visitor: spoken }, beforeFailover },
      );
      guard.catch(() => {}); // awaited below; this only avoids an unhandled rejection if the run ends first (e.g. paused)

      // Playbooks the model may open, loaded while retrieval runs.
      const playbooksLoad =
        a.playbook_ids.length && models.hasLanguageModel(a.model_alias)
          ? listPlaybooks(sql, job.tenantId, a.playbook_ids)
              .then((rows) => rows.filter((r) => r.enabled))
              .catch((err: unknown) => {
                this.log.warn({ err, runId: job.runId }, "could not load playbooks");
                return [];
              })
          : null;
      // Images attached to this question, loaded while retrieval runs.
      const attached = (job.userMessage.attachments ?? []).filter((x) => isImage(x.mediaType));
      const imagesLoad = attached.length ? loadImages(sql, job.tenantId, job.userMessage.id, attached.map((x) => x.id)) : null;
      imagesLoad?.catch(() => {}); // awaited below; this only avoids an unhandled rejection if the question is refused first
      // Text of the files shared in this conversation, so later questions can still refer to them.
      const filesLoad = loadFileTexts(sql, job.tenantId, job.conversationId, job.userMessage.id).catch((err: unknown) => {
        this.log.warn({ err, runId: job.runId }, "could not load attached files");
        return [];
      });
      // Long-term memory (signed-in users only), loaded while retrieval runs.
      const memoryRows =
        a.memory && job.subject.kind === "user" && models.hasLanguageModel(a.model_alias)
          ? Promise.all([listMemories(sql, job.tenantId, job.subject.id), touchMemories(sql, job.tenantId, job.subject.id)]).then(([rows]) => rows).catch((err: unknown) => {
              this.log.warn({ err, runId: job.runId }, "could not load memories");
              return [];
            })
          : null;
      // A follow-up of an answer that relied on law texts keeps them: those articles are read again (in force today)
      // while the question is searched, and added to its sources before the answer begins.
      const lawCarry = lawOn && !termHit
        ? readEarlierLaw(
            { provider: lawProviderFor(law.provider), log: this.log },
            { signal, who: { key: job.tenantId } },
            earlierLawRequests(lawProviderFor(law.provider), historyRows.filter((r) => !r.author_name), { links: false, question: visitor.question }),
          )
        : null;
      lawCarry?.catch(() => {}); // awaited below; this only avoids an unhandled rejection if the run ends first

      const query = a.source_ids.length && !termHit
        ? await timeInto(timings, "rewriteMs", () => contextualQuery(helpers, { alias: aux, question: visitor.question, history, useModel: a.query_rewrite, signal, beforeFailover }))
        : visitor.question;
      // Paused meanwhile (e.g. while the question was rewritten): the search (its embedding model) is not started.
      if (a.source_ids.length && !termHit) await this.endIfPaused(job);
      const retrieveWith = (m: SearchModels, q: string, exclude: string[] = []) =>
        withSpan("retrieval", { attributes: { "m_ai_a.source_count": a.source_ids.length } }, async (span) => {
          const r = await retrieve(sql, m, this.log, { tenantId: job.tenantId, sourceIds: a.source_ids, access: job.access, query: q, exclude });
          span.setAttribute("m_ai_a.passages", r.length);
          return r;
        });
      const retrieveFor = (q: string, exclude: string[] = []) => timeInto(timings, "retrievalMs", () => retrieveWith(searchModels.searchFor(a.model_alias), q, exclude));
      // A short follow-up is searched with the previous question too, by its words only (no model called).
      const turn =
        a.source_ids.length && !termHit
          ? await timeInto(timings, "retrievalMs", () =>
              turnPassages((q) => retrieveWith(searchModels.searchFor(a.model_alias), q), (q) => retrieveWith({ embeddings: null }, q), { query, question: visitor.question, history, log: this.log, forModel: models.hasLanguageModel(a.model_alias) }),
            )
          : null;
      const sources: SourcePassage[] = turn?.sources ?? [];
      /** What the search looked for, as shown with the run: both texts when the previous question was searched too. */
      const searched = turn?.also ? `${query} | ${turn.also}` : query;
      passages = sources;
      /** Passages of the earlier topic's law carried into this answer: no passages found (source_count, Insights). */
      let carriedCount = 0;
      const foundCount = () => Math.max(0, withoutListTotals(sources).length - carriedCount);
      const now = { date: new Date(), timeZone: answerTimeZone(styleOf(a).timeZone, job.context?.timeZone) };
      // «How many are there?»: the totals of the site's lists, counted now (knowledge/listings.ts).
      const totals = listTotalsFor(sql, { tenantId: job.tenantId, sourceIds: a.source_ids, access: job.access }, a, now);
      if (turn) await timeInto(timings, "retrievalMs", () => addListTotals(sources, [visitor.question, query], totals));
      const blocked: GuardrailVerdict | null = await guard;
      if (blocked) {
        sources.length = 0;
        await sql`UPDATE runs SET retrieval_query = ${searched}, source_count = 0, guardrail = ${blocked.kind}, guardrail_detail = ${blocked.detail} WHERE id = ${job.runId}`;
      } else {
        await sql`UPDATE runs SET retrieval_query = ${searched}, source_count = ${withoutListTotals(sources).length} WHERE id = ${job.runId}`;
        await send("retrieval.completed", { sources: withoutListTotals(sources).map(shownCitation) });
      }

      const period = (r: SearchPeriod) =>
        timeInto(timings, "retrievalMs", () => eventsInRange(sql, { tenantId: job.tenantId, sourceIds: a.source_ids, access: job.access }, r));
      const search = knowledgeSearch(sources, retrieveFor, { now, period, totals });
      const onSearch = async (q: string, asked: SearchPeriod | null): Promise<string> => {
        const { text: found, fresh } = await search(q, asked);
        if (fresh.length) {
          await send("retrieval.completed", { sources: withoutListTotals(sources).map(shownCitation) });
          await sql`UPDATE runs SET source_count = ${foundCount()} WHERE id = ${job.runId}`;
        }
        return withAnswerLanguage(found, answerIn);
      };
      // Pages are read from the index only, in the search's own scope (sources and access): never fetched.
      const pageScope = { tenantId: job.tenantId, sourceIds: a.source_ids, access: job.access };
      const open = pageOpener(sources, (ref, part) => timeInto(timings, "retrievalMs", () => indexedPage(sql, pageScope, ref, { part })), { now });
      const onOpenPage = async (input: Record<string, unknown>): Promise<string> => {
        const { text: page, fresh } = await open(input);
        if (fresh.length) {
          await send("retrieval.completed", { sources: withoutListTotals(sources).map(shownCitation) });
          await sql`UPDATE runs SET source_count = ${foundCount()} WHERE id = ${job.runId}`;
        }
        return withAnswerLanguage(page, answerIn);
      };
      const tools = blocked ? new Map<string, RunTool>() : await this.buildTools(job, models, onSearch, onOpenPage, onHandoff, confirm, t, sector, groups);
      const playbooks = playbooksLoad && !blocked ? await playbooksLoad : [];
      if (playbooks.length && !tools.has(PLAYBOOK_TOOL)) {
        tools.set(PLAYBOOK_TOOL, {
          def: playbookToolDef(playbooks),
          title: t.playbookStep,
          kind: "builtin",
          confirm: false,
          run: async (input) => {
            const r = openPlaybook(playbooks, String(input.name ?? ""));
            return { ...r, content: withAnswerLanguage(r.content, answerIn) };
          },
        });
      }
      // Official websites outside the site's own sources (1.0.50): when the assistant lists some and one of its models can search.
      const official = officialSourcesOf(a);
      const officialAlias = !blocked && official.enabled && official.domains.length && models.hasLanguageModel(a.model_alias) ? officialSearchAlias(helpers, a.model_alias, aux) : null;
      if (officialAlias && !tools.has(OFFICIAL_TOOL)) {
        const searchOfficial = officialSearch(
          { sql, models: helpers, log: this.log, ...(this.opts.officialReader ? { read: this.opts.officialReader } : {}) },
          {
            tenantId: job.tenantId,
            assistantId: a.id,
            conversationId: job.conversationId,
            settings: official,
            sourceIds: a.source_ids,
            alias: officialAlias,
            modelAlias: a.model_alias,
            sources,
            signal,
            answerIn,
            language,
            sector,
            now,
            visitor: job.subject,
            onFresh: async () => {
              await send("retrieval.completed", { sources: withoutListTotals(sources).map(shownCitation) });
              await sql`UPDATE runs SET source_count = ${foundCount()} WHERE id = ${job.runId}`;
            },
          },
        );
        tools.set(OFFICIAL_TOOL, {
          def: officialToolDef(official.domains),
          title: t.officialStep,
          kind: "builtin",
          confirm: false,
          run: async (input) => ({ content: await searchOfficial(String(input.query ?? "")), isError: false }),
        });
      }
      // National law texts (1.0.54): the article's text in force, read when the sources do not answer; the answer is checked.
      const lawProvider = !blocked && lawOn ? lawProviderFor(law.provider) : null;
      // What the visitor sees waits from the first sentence the check at the end could take out (set below, with `cited`).
      let lawHold: LawHold | null = null;
      if (lawProvider && !tools.has(LAW_TOOL)) {
        const readLaw = lawReading(
          { sql, provider: lawProvider, log: this.log },
          {
            tenantId: job.tenantId,
            assistantId: a.id,
            conversationId: job.conversationId,
            settings: law,
            sources,
            signal,
            answerIn,
            language,
            sector,
            now,
            onFresh: async () => {
              await send("retrieval.completed", { sources: withoutListTotals(sources).map(shownCitation) });
              await sql`UPDATE runs SET source_count = ${foundCount()} WHERE id = ${job.runId}`;
            },
          },
        );
        tools.set(LAW_TOOL, {
          def: lawToolDef(lawProvider, law.articles),
          title: t.lawStep,
          kind: "builtin",
          confirm: false,
          run: async (input) => ({ content: await readLaw(input), isError: false }),
        });
      }
      let memory: ModelText[] | undefined;
      if (memoryRows && !blocked) {
        const mem = memorySession(sql, { tenantId: job.tenantId, subjectId: job.subject.id, conversationId: job.conversationId, redact: a.redact_pii, rows: await memoryRows, title: t.memoryStep });
        memory = mem.facts;
        for (const t of mem.tools) if (!tools.has(t.def.name)) tools.set(t.def.name, t);
      }

      // Loaded meanwhile; awaited here, so the check below comes right before the answer begins.
      const filesBudget = filesCharBudget(models.contextTokens(a.model_alias));
      const files = blocked ? undefined : filesForModel(a, await filesLoad, filesBudget);
      const images = imagesLoad && !blocked ? await imagesLoad : undefined;
      /** What the model is told of the law the previous answer relied on, read again ("" for none). */
      const lawCarried = lawProvider && lawCarry ? carriedLaw(lawProvider, await lawCarry, { sources, language }) : null;
      if (lawCarried?.passages.length) {
        carriedCount = lawCarried.passages.length;
        await send("retrieval.completed", { sources: withoutListTotals(sources).map(toCitation) });
      }
      // Paused while the question was prepared (its search, the guardrail check): the model is not called, no answer begun.
      await this.endIfPaused(job);
      assistantMsg = await this.beginAnswer(job);
      await send("message.started", { messageId: assistantMsg.id });

      const page = pageForModel(a, job.context);
      // Also with masking off now, text masked earlier (stored messages, memory, files) can hold placeholders:
      // the model is told what they are and tool arguments are checked for them.
      const placeholders = placeholdersGiven(visitor.masked, { history, memory, files, page });
      const system = buildSystemPrompt({
        assistantName: a.name,
        instructions: a.instructions,
        groundedOnly: a.grounded_only,
        tools: tools.size
          ? {
              search: tools.has(SEARCH_TOOL),
              handoff: tools.has(HANDOFF_TOOL),
              actions: [...tools.values()].some((t) => t.kind !== "builtin"),
              official: tools.has(OFFICIAL_TOOL),
              law: tools.has(LAW_TOOL),
              page: tools.get(SOURCE_PAGE_TOOL)?.def === sourcePageToolDef,
            }
          : undefined,
        handoffConfirm: confirm,
        ...(away ? { handoffAway: away } : {}),
        memory: memory !== undefined,
        style: styleOf(a),
        playbooks,
        masked: placeholders,
        sector,
        languages: spokenIn.languages,
      });
      const transcript: ChatTurn[] = [
        ...history,
        {
          role: "user",
          content: buildUserTurn({
            question: visitor.question,
            sources,
            context: page,
            memory,
            images: attached.length,
            files,
            filesBudget,
            now,
            answerIn,
          }) + (lawCarried?.note ? `\n\n${lawCarried.note}` : ""),
          ...(images ? { images } : {}),
        },
      ];

      let pending = "";
      /** The «I answer only in …» note went out before the model's first words (see runLanguage). */
      let noteSent = false;
      let lastFlush = 0;
      /** When the first piece of text was sent. */
      let firstFlush = 0;
      const messageId = assistantMsg.id;
      // Sent with the source numbers it will be stored with (one per page), so the numbers shown do not change at the end.
      // Read again from each step: the answer stored is the text after the last tool call.
      let marks = streamedMarks(() => cited ?? sources);
      /** `all`: also a tail whose numbers can still change (the step or the answer ends). */
      const flush = async (all = false) => {
        if (flushTimer) clearTimeout(flushTimer);
        flushTimer = null;
        const chunk = marks.take(pending, all);
        pending = "";
        if (!chunk) return;
        lastFlush = Date.now();
        firstFlush ||= lastFlush;
        await send("message.delta", { messageId, text: chunk });
      };
      sendRest = () => flush(true);
      const push = async (t: string) => {
        firstTokenMs ??= Date.now() - started;
        text += t;
        // A sentence that names a law (or anything after a law text was read) waits for the check at the end.
        pending += lawHold ? lawHold.take(t) : t;
        // The first piece goes out at once (lastFlush = 0); text that waits is sent by a timer if no more comes.
        const waited = Date.now() - lastFlush;
        const every = firstFlush && Date.now() - firstFlush >= FLUSH_FAST_FOR_MS ? FLUSH_LATER_MS : FLUSH_MS;
        if (pending.length >= FLUSH_CHARS || waited >= every) await flush();
        else flushTimer ??= setTimeout(() => void flush().catch(() => {}), every - waited);
      };

      let refused = false;
      // The extractive mode (no language model, budget used up, or a fallback) cannot call the handoff tool:
      // a visitor who asks for a person gets one.
      const wantsPerson = !blocked && a.handoff.enabled && asksForPerson(job.userMessage.content);
      let quotedHandoff = false;
      /** The passages an answer that only quotes cites, when it says (a copy may stand in for a passage). */
      let cited: SourcePassage[] | null = null;
      if (lawProvider) {
        lawHold = new LawHold((unit) => lawUnitVerdict(unit, { sources: cited ?? sources, provider: lawProvider }));
        lawGate = (answer) => lawChecked(answer, { sources: cited ?? sources, provider: lawProvider, language }).text;
      }
      const watch = new AnswerWatch(terms);
      let answerTerm: string | null = null;
      /** Where the text after the last tool call starts: what the model wrote before calling a tool is not the answer. */
      let answerStart = 0;
      for (let step = 0; step < MAX_TOOL_STEPS && !blocked && !answerTerm; step++) {
        const lastStep = step === MAX_TOOL_STEPS - 1;
        let stepText = "";
        const calls: ToolCall[] = [];
        let raw: { provider: string; content: unknown } | undefined;
        const sep = text && !text.endsWith("\n") ? "\n\n" : "";
        let sepSent = false;
        for await (const { deploymentId: dep, builtin: quotes, chunk } of models.stream(a.model_alias, {
          system,
          messages: transcript,
          question: visitor.question,
          sources,
          ...quoteSettingsOf(styleOf(a), models),
          // The previous question's words too when they were searched with a question as written: passages about its topic fit.
          quotesQuery: quotesQueryOf(turn, query, visitor.question),
          maxOutputTokens: ANSWER_MAX_OUTPUT_TOKENS,
          signal,
          language,
          sector,
          ...(address !== "default" ? { address } : {}),
          // The last step keeps the tools defined (the transcript holds tool calls) but lets none be called: the model answers.
          ...(tools.size ? { tools: [...tools.values()].map((t) => t.def), ...(lastStep ? { toolChoice: "none" as const } : {}) } : {}),
          beforeFailover,
          // A call that ends early (stopped, deleted, cut off, failed over) still used tokens: they count.
          onPartialUsage: (u) => {
            usage.inputTokens += u.inputTokens;
            usage.outputTokens += u.outputTokens;
          },
        })) {
          deploymentId = dep;
          builtin = quotes;
          if (wantsPerson && quotes) {
            quotedHandoff = true;
            break;
          }
          if (chunk.type === "text") {
            const piece = (!sepSent && sep ? sep : "") + chunk.text;
            // Check before sending, so a blocked term in this chunk never reaches the visitor.
            if (g.checkAnswers && (answerTerm = watch.push(piece))) {
              // Nor what was held back before it.
              sendRest = null;
              break;
            }
            sepSent = true;
            stepText += chunk.text;
            // A model's answer to a question in a language the widget does not answer in opens with the note (once).
            if (spokenIn.note && !noteSent && !quotes) {
              noteSent = true;
              await send("message.delta", { messageId, text: noteLead(spokenIn.note) });
            }
            await push(piece);
          } else if (chunk.type === "usage") {
            usage.inputTokens += chunk.inputTokens;
            usage.outputTokens += chunk.outputTokens;
          } else if (chunk.type === "refusal") {
            refused = true;
          } else if (chunk.type === "tool_call") {
            calls.push(chunk.call);
          } else if (chunk.type === "raw") {
            raw = { provider: chunk.provider, content: chunk.content };
          } else if (chunk.type === "sources") {
            cited = chunk.sources;
          }
        }
        // A provider that calls a tool all the same on the last step: no tool runs, the answer is what it wrote.
        if (lastStep && calls.length) this.log.warn({ run: job.runId, deployment: deploymentId, tools: calls.map((c) => c.name) }, "tool calls on the last step not run");
        if (!calls.length || refused || answerTerm || lastStep) break;
        await flush(true);
        marks = streamedMarks(() => cited ?? sources);
        transcript.push({ role: "assistant", content: stepText, toolCalls: calls, ...(raw ? { raw } : {}) });
        const results: ToolResult[] = [];
        for (const call of calls) {
          const r = await this.runTool(job, tools, call, signal, send, placeholders, callIds, { unknownCalls, before, mayBeDone: t.stepMaybeDone, journal });
          const tool = tools.get(call.name);
          const title = tool && actsElsewhere(tool) && !tool.reads ? tool.title : undefined;
          toolLog.push({ name: call.name, isError: r.isError, ...(r.declined ? { declined: true as const } : {}), ...(r.outcome ? { outcome: r.outcome, ...(title ? { title, args: this.argsMac(job, call) } : {}) } : {}) });
          underWay.call = null;
          if (r.outcome) await journal();
          // Stopped, or out of time, while it ran: an action ends then with an outcome of its own, and the answer ends here.
          signal.throwIfAborted();
          if (r.outcome === "unknown") unknownCalls.add(callKey(call.name, this.argsMac(job, call)));
          results.push({ callId: call.id, name: call.name, content: r.content, isError: r.isError });
        }
        transcript.push({ role: "tool", results });
        answerStart = text.length;
        // Paused meanwhile (e.g. while a page tool ran): the model is not called again.
        await this.endIfPaused(job);
      }
      // "Let me look that up." before a search reads oddly in the saved answer; keep it only
      // when nothing followed the tool call (e.g. a handoff after the answer).
      const concluded = Boolean(text.slice(answerStart).trim());
      if (answerStart && !answerTerm && concluded) text = text.slice(answerStart).replace(/^\s+/, "");
      if (quotedHandoff) await onHandoff(visitor.question.slice(0, 500));
      if (blocked) await push(blocked.message);
      else if (answerTerm) {
        // Text already streamed is replaced: message.completed carries the final content.
        pending = "";
        text = ownVersion(a, "refusalMessage", spoken) ?? localizedDefault(g.refusalMessage, language, "guardrailRefusal", address);
        sources.length = 0;
        await sql`UPDATE runs SET guardrail = 'answer_term', guardrail_detail = ${answerTerm} WHERE id = ${job.runId}`;
        metrics.guardrails.inc({ result: "blocked", rule: "answer_term" });
      } else if (refused && !text.trim()) await push(t.refusal);
      // Law texts: what was held back goes out only as the check leaves it (message.completed carries the final text).
      if (lawHold && !answerTerm) pending += lawHold.rest();
      // Stopped by a blocked term: nothing more of the text goes out.
      await flush(!answerTerm);
      const guardrail = blocked ? { kind: blocked.kind, detail: blocked.detail } : answerTerm ? { kind: "answer_term" as const, detail: answerTerm } : null;
      let withheld = false;
      // An act or article the run did not read, or a number its law passages do not state, does not stay in the answer.
      // A refusal written after part of an answer is checked too: what was held back goes only as the check leaves it.
      if (lawProvider && !guardrail && !builtin && text.trim()) {
        const checked = lawChecked(text, { sources: cited ?? sources, provider: lawProvider, language });
        withheld = checked.dropped.length > 0;
        if (checked.dropped.length) this.log.info({ run: job.runId, dropped: checked.dropped.length }, "law check took parts out of the answer");
        text = checked.text;
      }

      // Refusals cite nothing, even when the model numbered sources in them. Stored, sent and shown with loose numbers
      // as markers and without markers that name no citation (message.completed replaces the streamed text).
      const cleaned = citedAnswer(text, cited ?? sources, !(refused || guardrail));
      text = cleaned.text;
      // A PDF's pages named in the answer's language («Pagina 4»).
      const citations = cleaned.citations.map((c) => ({ ...c, title: withPageNames(c.title, language) }));
      // A model's answer (not a refusal, quotes or an offer alone): the note it opened with, and under it the language
      // of cited passages in another one (sourceNote).
      if (!refused && !guardrail && !builtin && text.trim()) {
        if (noteSent && spokenIn.note) {
          text = noteLead(spokenIn.note) + text;
          await languageNoteGiven(sql, job.tenantId, job.conversationId);
        }
        text += officialTextLines(spokenIn.policy, { citations, passages: cited ?? sources, answerCode: spokenIn.choice.code, language });
      }
      // Ended by something else than a model that knew the steps (quotes, a refusal, a blocked term, no words), or with
      // part of its words withheld: the server says what was done, and what may have been.
      const told = !(builtin || refused || guardrail || withheld || !concluded);
      const steps = told ? "" : stepsLine(t, toolLog);
      if (steps) {
        text = withSteps(text, steps);
        toolLog.at(-1)!.line = steps;
      }
      if (toolLog.length) await sql`UPDATE messages SET tool_calls = ${sql.json(toolLog)} WHERE id = ${assistantMsg.id}`;
      // Stored with the answer: it only quotes the sources, and why.
      const why = quotedHandoff ? "none" : extractiveReason(job, builtin);
      const mode = why === "none" ? null : why === "budget" ? "quotes_budget" : "quotes_fallback";
      // Quotes that found no passage fitting the question: counted as unanswered, like a search that found
      // nothing (stored with the run's completion below, so a run that does not complete is not counted).
      const noFit = !!mode && !citations.length && sources.length > 0;
      if (noFit) sources.length = 0;
      // Whether Insights counts it as a question without an answer (stored with the run's completion below).
      // An offer of a person with no text is no answer: neither a question without one (offer_only, with the answer).
      const proposalOnly = !!offer.proposal && !text.trim();
      // By the tools this answer had: a tool of an integration that took a built-in's name is not that built-in.
      const used = toolFacts(toolLog.map((x) => (tools.get(x.name)?.kind === "builtin" ? x.name : `external:${x.name}`)));
      // The lists' totals are added for «how many», whatever the search found: not a passage found for the question.
      const found = withoutListTotals(sources).length;
      const unanswered = !proposalOnly && unansweredAnswer({
        passages: found,
        earlier: Math.min((turn?.earlierOnly ?? 0) + carriedCount, found),
        cited: citations.length,
        guardrail: !!guardrail,
        refused,
        grounded: a.grounded_only,
        searched: used.searched,
        otherMaterial: used.otherMaterial || !!files?.length || attached.length > 0 || !!memory?.length,
        courtesy: onlyCourtesy(visitor.question),
      });
      answerMode = !deploymentId ? null : job.extractiveOnly || builtin ? "quotes" : "model";
      // In list mode the model was told the listed language chosen for this run (runLanguage), whatever the question's.
      const lang = spokenIn.languages && answerMode === "model" ? language : answerTextLanguage(answerMode, citations.length > 0, job.userMessage.content, language, job.context?.locale, job.locale);
      const finish = (db: Tx) => finishAnswer(db, text, citations, "complete", mode, offer.proposal && { ...offer.proposal, only: proposalOnly }, lang);
      // With the answer that tells the person of them, never before it: the calls it made, and those of the answers before.
      const nowTold = told ? [...before.untold, ...(toolLog.some((c) => c.args) ? [assistantMsg.id] : [])] : [];
      ending = { unanswered, noFit, sourceCount: foundCount(), guardrail };
      // From here the conversation takes new questions (see the run_active check); this run only adds suggestions.
      stored = toMessage(
        await store(() =>
          nowTold.length
            ? this.ending(async (tx) => {
                await markTold(tx, job.tenantId, nowTold);
                return finish(tx);
              })
            : finish(sql),
        ),
      );
      await announce(stored);

      try {
        // Paused while the answer was written: it stays complete, and no model is asked for follow-up questions.
        if (a.follow_ups && !refused && !handedOff && !offer.proposal && !guardrail && !(await widgetPausedNow(sql, job.tenantId, job.widgetId))) {
          const suggestions = await suggestFollowUps(helpers, { alias: aux, question: visitor.question, answer: withoutServerLines(withoutStepsLine(text, toolLog)), sources: withoutListTotals(sources), signal, beforeFailover, language: spokenIn.languages && spokenIn.choice.name });
          if (suggestions.length) {
            await sql`UPDATE messages SET suggestions = ${sql.json(suggestions)} WHERE id = ${assistantMsg.id}`;
            await send("message.suggestions", { messageId: assistantMsg.id, suggestions });
          }
        }
      } catch (err) {
        // Paused, stopped or failed while they are asked for: none. The answer stays complete, and so does its run.
        if (!(err instanceof WidgetPaused)) this.log.warn({ err, run: job.runId }, "no follow-up questions");
      }
      await complete(stored);
    } catch (err) {
      stopHeartbeat();
      if (flushTimer) clearTimeout(flushTimer);
      this.finishTimings(job, timings, builtin, firstTokenMs, started);
      let takenOver = err instanceof RunTakenOver ? err : signal.aborted && signal.reason instanceof RunTakenOver ? signal.reason : null;
      // Cut off by a pause: an administrator's act, so stopped (cancelled, with its own code), not failed.
      const paused = !takenOver && err instanceof WidgetPaused;
      const cancelled = paused || (!takenOver && signal.aborted && String(signal.reason?.message) === "cancelled");
      const status = cancelled ? "cancelled" : "failed";
      if (!takenOver) {
        // Stable codes for clients that show their own text; the message is in the run's language.
        const interrupted = signal.aborted && signal.reason instanceof RunInterrupted;
        const failure: FailureCode = interrupted
          ? "executor_lost"
          : err instanceof ModelError
            ? "model_error"
            : signal.aborted
              ? "timeout"
              : "internal_error";
        const code = paused ? "widget_paused" : cancelled ? "cancelled" : failure;
        const open = underWay.call;
        const steps = stepsLine(t, open ? [...toolLog, open] : toolLog);
        // Without the line an answer that failed while it was stored already ends with: it is added below.
        const words = withoutStepsLine(text, toolLog);
        try {
          const total = withHelpers(usage, timings);
          // The run and its answer end together: where the database refuses one, the reaper ends both. The answer first, as
          // the deletion of a conversation takes them: in the other order each would wait for the other.
          const standing =
            stored ??
            (await this.ending(async (tx) => {
              if (assistantMsg) {
                // Stored without citations, so without their markers too.
                const content = withSteps(citedAnswer(lawGate && words.trim() ? lawGate(words) : words, passages, false).text, steps);
                const [stopped] = await tx`
                  UPDATE messages SET content = ${content}, status = ${status}
                  WHERE tenant_id = ${job.tenantId} AND id = ${assistantMsg.id} AND status = 'streaming' RETURNING id`;
                // Stored as complete, but it could not be read again after an error (store).
                const kept = stopped ? null : await getMessage(tx, job.tenantId, assistantMsg.id);
                if (kept?.status === "complete") return toMessage(kept);
              }
              const [ended] = await tx`
                UPDATE runs SET status = ${status}, finished_at = now(), error_code = ${code},
                  error_message = ${(err as Error).message?.slice(0, 1000) ?? null}, deployment_id = ${deploymentId},
                  input_tokens = ${total.inputTokens}, output_tokens = ${total.outputTokens}, first_token_ms = ${firstTokenMs},
                  timings = ${tx.json(timings as never)}
                WHERE id = ${job.runId} AND finished_at IS NULL RETURNING id`;
              // Another instance ended the run (e.g. marked it lost after a database stall): nothing of this is kept.
              if (!ended) throw new RunTakenOver("finished");
              return null;
            }));
          if (standing) {
            this.log.warn({ err, run: job.runId }, "error after the answer was stored; its run completes");
            await complete(standing);
          } else {
            usageCounted = true;
            this.logEnd(job, status, code, deploymentId, timings, cancelled ? undefined : err);
            // The step under way ends with the run: whether it was done is not known.
            if (open) await send("tool.completed", { callId: open.callId, name: open.name, isError: true, outcome: "unknown" }).catch(() => {});
            // The text held back for its numbers goes out first: the widget keeps what is stored.
            if (assistantMsg) await sendRest?.().catch(() => {});
            // A stopped answer shows no error text, so what it did follows its words; a failed one's error text says it.
            if (assistantMsg && cancelled && steps) await send("message.delta", { messageId: assistantMsg.id, text: withSteps(words, steps).slice(words.trim() ? words.length : 0) }).catch(() => {});
            // After the run's real last event, whatever failed before.
            await appending;
            if (cancelled) await bus.appendNext(job.runId, "run.cancelled", paused ? { reason: "widget_paused", message: withSteps(t.paused, steps, " ") } : steps ? { message: steps } : {}, true);
            else await bus.appendNext(job.runId, "run.failed", { code, message: withSteps(t.failed[failure], steps, " ") }, true);
          }
        } catch (inner) {
          if (inner instanceof RunTakenOver) takenOver = inner;
          else {
            this.logEnd(job, status, code, deploymentId, timings, err);
            this.log.error({ err: inner, run: job.runId }, "failed to record the run's end");
          }
        }
      }
      // Another instance ended this run and wrote its last event: nothing more is written.
      if (takenOver) this.logEnd(job, "failed", "taken_over", deploymentId, timings, err);
      // Deleted with its conversation while it ran: its tokens still count (daily budget, usage).
      if (!usageCounted && createdAt) await this.countDeletedRun(job, createdAt, withHelpers(usage, timings));
      if (!completed) metrics.runs.inc({ status, deployment: deploymentId ?? "none" });
    } finally {
      if (slot) this.releaseSlot();
      stopHeartbeat();
      if (flushTimer) clearTimeout(flushTimer);
      clearTimeout(timeout);
      metrics.duration.observe(Date.now() - started);
    }
  }

  /** The answer's message, created and linked together, only while the run is not ended: the reaper then sees the message, or none exists. */
  private beginAnswer(job: RunJob): Promise<MessageRow> {
    return this.sql.begin(async (tx) => {
      const m = await insertMessage(tx, {
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        role: "assistant",
        content: "",
        status: "streaming",
        runId: job.runId,
      });
      const [linked] = await tx`UPDATE runs SET assistant_message_id = ${m.id} WHERE id = ${job.runId} AND finished_at IS NULL RETURNING id`;
      if (!linked) throw new RunTakenOver("finished");
      return m;
    });
  }

  /** The run is stored as completed: its final event must follow, so a failed append is tried once more. */
  private async endCompleted(job: RunJob, send: SendRunEvent, data: { usage: { inputTokens: number; outputTokens: number }; answerMode: "quotes" | "model" | null }): Promise<void> {
    try {
      await send("run.completed", data);
    } catch (err) {
      this.log.warn({ err, run: job.runId }, "run.completed append failed; retrying");
      try {
        await this.bus.appendNext(job.runId, "run.completed", data, true);
      } catch (again) {
        // The run's streams still end it (they see the run ended without a final event).
        this.log.error({ err: again, run: job.runId }, "failed to record run.completed");
      }
    }
  }

  /**
   * Ends the run (WidgetPaused) when its widget is paused now, read on the database whatever caches say. Called before
   * each model call and each tool, and before a model call goes on to another deployment (beforeFailover): once a pause
   * has returned, nothing new starts.
   */
  private async endIfPaused(job: RunJob): Promise<void> {
    if (await widgetPausedNow(this.sql, job.tenantId, job.widgetId)) throw new WidgetPaused();
  }

  /** Adds a deleted run's tokens to the usage ledger (nothing when the run is still stored: then it was ended elsewhere). */
  private async countDeletedRun(job: RunJob, createdAt: Date, total: { inputTokens: number; outputTokens: number }): Promise<void> {
    try {
      await addUsageOfDeletedRun(this.sql, { runId: job.runId, tenantId: job.tenantId, widgetId: job.widgetId, createdAt, ...total });
    } catch (err) {
      this.log.error({ err, run: job.runId }, "failed to count a deleted run's tokens");
    }
  }

  /** Fill in what is known when the run ends: first token, total, and why the extractive mode answered. */
  private finishTimings(job: RunJob, timings: RunTimings, builtin: boolean, firstTokenMs: number | null, started: number): void {
    timings.firstTokenMs = firstTokenMs;
    timings.totalMs = Date.now() - started;
    timings.extractive = extractiveReason(job, builtin);
  }

  /** One line per run when it ends: how it ended, with which model, and where the time went. */
  private logEnd(job: RunJob, status: string, code: string | null, deploymentId: string | null, timings: RunTimings, err?: unknown): void {
    const error = err === undefined ? undefined : maskSecrets((err as Error)?.message ?? String(err));
    const detail = err instanceof ModelError ? err.detail : undefined;
    const line = {
      requestId: job.requestId ?? null,
      tenantId: job.tenantId,
      runId: job.runId,
      status,
      code,
      modelAlias: job.assistant.model_alias,
      model: deploymentId,
      timings,
      ...(error ? { error } : {}),
      ...(detail ? { detail } : {}),
    };
    if (status === "failed") this.log.warn(line, "run ended");
    else this.log.info(line, "run ended");
  }

  /** A call's arguments as they are kept with the answer. */
  private argsMac(job: RunJob, call: ToolCall): string {
    return argsMac(this.opts.secretsKey, job.conversationId, call.input);
  }

  /** Validate, confirm or delegate, run, and report one tool call. */
  private async runTool(
    job: RunJob,
    tools: Map<string, RunTool>,
    call: ToolCall,
    signal: AbortSignal,
    send: SendRunEvent,
    /** Text given to the model may hold placeholders (see placeholdersGiven): tool arguments are checked for them. */
    placeholders: boolean,
    /** The tool-call ids given so far in this run. */
    callIds: Set<string>,
    /**
     * Calls whose outcome is unknown so far, what the answers before did (callsBefore), the card's sentence on a request
     * that may have been done already, and the answer's journal (written as a call that acts elsewhere starts).
     */
    effects: { unknownCalls: Set<string>; before: CallsBefore; mayBeDone: string; journal: (starting?: Required<Pick<ToolLogEntry, "name" | "title" | "args" | "callId">>) => Promise<void> },
  ): Promise<{ content: string; isError: boolean; declined?: boolean; outcome?: ToolOutcome }> {
    const tool = tools.get(call.name);
    if (!tool) return { content: `Unknown tool "${call.name}".`, isError: true };
    const invalid = validateArguments(tool.def.parameters, call.input);
    if (invalid) return { content: `Invalid arguments: ${invalid}`, isError: true };
    // With masking on, a masked detail never reaches an action, MCP server or the page.
    const refusal = maskedArgumentRefusal(tool, call.input, placeholders);
    if (refusal) {
      metrics.tools.inc({ tool: tool.kind === "action" || tool.kind === "mcp" ? tool.kind : call.name, status: "error" });
      return refusal;
    }
    /** It acts elsewhere: an action, an MCP tool, a page tool. Its outcome is journaled, and an unknown one is not sent again. */
    const acts = actsElsewhere(tool);
    const args = acts ? this.argsMac(job, call) : "";
    // Kept with a former SECRET_KEY too: an answer cut short by the restart that changed it.
    const keys = acts ? [args, ...previousKeys(this.opts.secretsKey).map((k) => argsMac(k, job.conversationId, call.input))].map((x) => callKey(call.name, x)) : [];
    if (acts && effects.unknownCalls.has(keys[0]!)) {
      metrics.tools.inc({ tool: tool.kind === "client" ? call.name : tool.kind, status: "error" });
      return { content: NOT_REPEATED, isError: true, outcome: "not_done" };
    }
    // The same question again, not the person's word for it: the outcome stays the one of the answer before. What a page
    // tool did is on the person's page, and what it gave back is needed again (one that must not run twice asks in its handler).
    const outcome = keys.map((k) => effects.before.held.get(k)).find((x) => x);
    if (outcome === "unknown" || (outcome === "done" && tool.kind !== "client")) {
      metrics.tools.inc({ tool: tool.kind === "client" ? call.name : tool.kind, status: "error" });
      return { content: HELD[outcome], isError: outcome === "unknown", outcome };
    }
    // The same tool with other details may be the same thing in other words (a note the model writes anew), or another
    // thing asked for with it: the person says which, also where the tool does not ask. Not for a page tool: what it did
    // is on the person's own page, and one that loads another page never has a known outcome, so it would ask for ever.
    const writes = (tool.kind === "action" || tool.kind === "mcp") && !tool.reads;
    const used = writes ? effects.before.tools.get(call.name) : undefined;
    if (used?.held && job.textOnly) {
      metrics.tools.inc({ tool: tool.kind, status: "error" });
      return { content: HELD.other, isError: true, outcome: "not_done" };
    }
    // Asked for again, but the one before may have been done, or was, in an answer that may not have reached the person:
    // they allow it knowing that. Where no card can be shown (a channel) their words are the answer, written after it.
    const mayBeDone = writes && (keys.some((k) => effects.before.asked.has(k)) || !!used?.unknown);
    const asks = tool.confirm || (!job.textOnly && (!!used || mayBeDone));
    // Tool-call ids come from the model provider; namespaced for the public API, and unique in the run whatever it sent.
    const callId = runCallId(call.id, callIds);
    // Paused: no tool starts (a search, an action, a page tool), and nobody is asked to confirm one.
    await this.endIfPaused(job);

    if ((tool.kind === "client" || asks) && job.textOnly) {
      // Nothing on a text-only channel can confirm an action or run a tool of the page.
      await send("tool.started", { callId, name: call.name, title: tool.title });
      await send("tool.completed", { callId, name: call.name, isError: true });
      metrics.tools.inc({ tool: tool.kind === "action" || tool.kind === "mcp" ? tool.kind : call.name, status: "error" });
      return {
        content:
          "This action needs a confirmation that this chat cannot show, so it was not performed. " +
          "Tell the user that this step can be completed on the website, and ask how else you can help.",
        isError: true,
        declined: true,
        outcome: "not_done",
      };
    }
    if (tool.kind === "client" || asks) {
      const kind = tool.kind === "client" ? "client" : "confirmation";
      const metricTool = tool.kind === "action" || tool.kind === "mcp" ? tool.kind : call.name;
      // Changed, turned off or detached since the run started: not offered (and not performed: checked again below).
      if (tool.stillCurrent && !(await tool.stillCurrent())) {
        await send("tool.started", { callId, name: call.name, title: tool.title });
        await send("tool.completed", { callId, name: call.name, isError: true });
        metrics.tools.inc({ tool: metricTool, status: "error" });
        return { content: CHANGED_MEANWHILE, isError: true, outcome: "not_done" };
      }
      // Recorded before it is asked: the answer applies to this call only (this tool, these arguments, this version).
      const binding = bindingOf(call.name, call.input, toolVersion(tool));
      if (!(await recordQuestion(this.sql, job.runId, callId, binding, this.inputTimeoutMs))) {
        this.log.error({ run: job.runId, callId }, "tool call id already used in the run");
        await send("tool.started", { callId, name: call.name, title: tool.title });
        await send("tool.completed", { callId, name: call.name, isError: true });
        metrics.tools.inc({ tool: metricTool, status: "error" });
        return { content: "This step could not be put to the user, so it was not done.", isError: true, outcome: "not_done" };
      }
      // A confirmation names the arguments as the tool's schema titles them, for the visitor's card.
      const labels = kind === "confirmation" ? argumentLabels(tool.def, call.input) : undefined;
      // A page tool runs as soon as the page has the question: journaled first, as unknown until the page answers.
      if (kind === "client") await effects.journal({ callId, name: call.name, title: tool.title, args });
      await send("tool.input_required", {
        callId,
        name: call.name,
        title: tool.title,
        kind,
        input: call.input,
        ...(labels ? { labels } : {}),
        ...(kind === "confirmation" && mayBeDone ? { note: effects.mayBeDone } : {}),
        timeoutMs: this.inputTimeoutMs,
      });
      const answer = await this.waitForInput(job.runId, callId, binding, signal);
      if (!answer) {
        // The page had the request: it may have acted without answering.
        const unknown = kind === "client";
        await send("tool.completed", { callId, name: call.name, isError: true, ...(unknown ? { outcome: "unknown" as const } : {}) });
        if (unknown) return { content: unknownOutcome("the page did not respond; the visitor may have left"), isError: true, outcome: "unknown" };
        return { content: "The user did not confirm the action in time; it was not performed.", isError: true, outcome: "not_done" };
      }
      if (kind === "client") {
        const isError = answer.isError === true;
        // Closed or still running when the widget answered: the tool may have done its work.
        if (isError && pageDoesNotKnow(answer.output)) {
          await send("tool.completed", { callId, name: call.name, isError, outcome: "unknown" });
          return { content: unknownOutcome(answer.output === "timed out" ? "the tool was still running after a minute" : "the page was closed or reloaded meanwhile"), isError, outcome: "unknown" };
        }
        await send("tool.completed", { callId, name: call.name, isError });
        // The page runs in the visitor's browser: what it returns (a form they filled in, say) is masked like their messages.
        return { content: forModel(job.assistant, stringifyOutput(answer.output)) || (isError ? "error" : "(no content)"), isError, outcome: isError ? "not_done" : "done" };
      }
      if (answer.approved !== true) {
        await send("tool.completed", { callId, name: call.name, isError: false });
        return { content: "The user declined this action. It was not performed. Ask how else you can help.", isError: false, outcome: "not_done" };
      }
      // Approved after a pause: the action is not performed.
      await this.endIfPaused(job);
      // Changed, turned off, detached or removed while the visitor was asked: the confirmation was for the version shown.
      if (tool.stillCurrent && !(await tool.stillCurrent())) {
        await send("tool.completed", { callId, name: call.name, isError: true });
        metrics.tools.inc({ tool: metricTool, status: "error" });
        return { content: CHANGED_MEANWHILE, isError: true, outcome: "not_done" };
      }
    } else {
      await send("tool.started", { callId, name: call.name, title: tool.title });
    }
    // Journaled before it is sent: an answer cut short during the call keeps it, as unknown (a read did nothing).
    if (acts && !tool.reads) await effects.journal({ callId, name: call.name, title: tool.title, args });
    let out: { content: string; isError: boolean; unknown?: true };
    try {
      out = await withSpan(
        `execute_tool ${call.name}`,
        { attributes: { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": call.name, "gen_ai.tool.call.id": callId, "gen_ai.tool.type": tool.kind } },
        async (span) => {
          const r = await tool.run!(call.input, signal);
          if (r.isError) span.setAttribute("error.type", "tool_error");
          return r;
        },
      );
    } catch (err) {
      if (signal.aborted) throw err;
      out = { content: `Tool failed: ${(err as Error).message}`, isError: true };
    }
    metrics.tools.inc({ tool: tool.kind === "action" || tool.kind === "mcp" ? tool.kind : call.name, status: out.isError ? "error" : "ok" });
    await send("tool.completed", { callId, name: call.name, isError: out.isError, ...(out.unknown ? { outcome: "unknown" as const } : {}) });
    if (!acts) return { content: out.content, isError: out.isError };
    return { content: out.content, isError: out.isError, outcome: out.unknown ? "unknown" : out.isError ? "not_done" : "done" };
  }
}

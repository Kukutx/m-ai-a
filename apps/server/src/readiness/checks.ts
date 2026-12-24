/**
 * The readiness check of a widget: one list of checks, each with a stable id, a severity and, when it
 * concerns only some audiences or sectors, tags. A new check is one entry in CHECKS (and its words in the
 * console and docs/operations.md). Checks read a snapshot (ReadinessContext) and never call a model.
 *
 * Manual checks are decided by a person only: they stay open until an admin confirms them, and the
 * confirmation records who and when. Confirmable checks are computed, but an admin may accept the open
 * state as intended (for example answers with quotes only). A confirmation covers what the check read when it
 * was given (its `covers`, kept as a fingerprint): when that changes, the item opens again.
 */
import { createHash } from "node:crypto";
import { baseLanguage, marksOutput, PRIVACY_ACK_TEXTS, type AnswerLanguages, type ModelAvailability, type ReadinessConfirmation, type ReadinessItem, type ReadinessSeverity } from "@m-ai-a/protocol";
import { writes } from "../actions/actions.js";
import { FEED_KEEP_DAYS, FEED_SYNC_HOURS } from "../suggestions/feed.js";
import { saysAi } from "./aiNotice.js";

export interface ReadinessSource {
  id: string;
  name: string;
  status: string;
  lastIngestedAt: Date | null;
  /** Its last sync read it only in part (a page limit, pages or a sitemap not read), so it kept what it did not reach. */
  readInPart?: boolean;
  /** Its last sync refused a much shorter list, which waits for a person to accept it. */
  listRefused?: boolean;
}

/** A model connected in the console that may answer the assistant. */
export interface ReadinessConnection {
  id: string;
  name: string;
  model: string;
  enabled: boolean;
  availableUntil: string | null;
  availability: ModelAvailability;
  daysLeft: number | null;
}

/** A language model that may write the assistant's answers, in the order they are tried (models/registry.ts writers). */
export interface ReadinessWriter {
  id: string;
  /** The connection's name, or the model of a deployment in the server's configuration. */
  name: string;
  /** Connected in the console (fixed under AI models), otherwise in the server's configuration. */
  connected: boolean;
  /** How it marks its answers as AI-generated (OUTPUT_MARKINGS), as stated; null = not stated. */
  marking: string | null;
  /** What it calls (models/registry.ts modelKey): changes with another provider, address or model. */
  key: string;
}

/** The model that answers an assistant first (models/registry.ts firstModel), as the readiness check names it. */
export interface ReadinessFirstModel {
  key: string;
  /** The connection's name, or the model of a deployment in the server's configuration; null for quotes only. */
  name: string | null;
}

export interface ReadinessSuite {
  id: string;
  name: string;
  caseCount: number;
  /**
   * The latest run of the suite on this assistant's current configuration (not a pinned version), with the
   * model alias the assistant had at that run (null when its version is no longer known) and the model that
   * answered it first (null for a run before 1.0.43, which did not record it).
   */
  lastRun: { status: string; total: number; passed: number; createdAt: Date; modelAlias: string | null; firstModel: ReadinessFirstModel | null } | null;
}

/** Who receives visitors' data, as the data-protection review covers it (PRIVACY_REVIEW_COVERS). */
export interface ReadinessDataFlows {
  /**
   * modelKey of every model that may receive visitors' text, sorted: those that may answer (failovers included),
   * those of the helper calls (query rewrite, safety checks, follow-ups: runs/assist.ts auxAlias), those that may
   * analyse the questions for insights (insights/topics.ts) and the search models (embeddings, reranker).
   * Provider, address and model: the sub-processors (readiness.ts receivingModels), as configured: a model the
   * address guard refuses, or that failed, for now stays in.
   */
  models: string[];
  /**
   * Actions and MCP servers the assistant can call, with the address each calls; `sendsUser` on an action that
   * sends who the signed-in visitor is (requireUser: id, email, name, groups).
   */
  actions: { id: string; url: string; sendsUser?: true }[];
  mcpServers: { id: string; url: string }[];
  /** Enabled webhooks that send visitors' data (any event but VISITOR_DATA_FREE_EVENTS), with those events. */
  webhooks: { url: string; events: string[] }[];
  /** The weekly analysis of the conversations (`insights.digest`). */
  weeklyDigest: boolean;
}

/** A channel widget's connection (channels/store.ts), as the readiness check reads it. */
export interface ReadinessChannel {
  provider: string;
  /** Where its calls go: the origins of the connection's provider addresses (Meta, a partner gateway), sorted. */
  origins?: string[];
  /** On: the widget is not paused (the channel's switch). */
  enabled: boolean;
  missing: string[];
  unreadable: boolean;
  /** The address the provider calls is public https (PUBLIC_BASE_URL), or the adapter needs none (the simulator). */
  publicHttps: boolean;
  /** The provider does not hold this server's address for the connection as saved: its calls may not pass. */
  notRegistered?: boolean;
}

/** Webhook events that carry no visitors' data; every other event does (a new event counts until listed here). */
export const VISITOR_DATA_FREE_EVENTS: readonly string[] = ["source.synced", "audit.recorded"];

/** The visitor texts of one more language, as saved (readiness.ts assistantVersions, widgetVersions). */
export interface ReadinessVersion {
  /** The main texts it has none of its own for, by their name in a version (`greeting`, `links`), in the console's order. */
  missing: string[];
  /** It holds a text the chat shows, not only texts the server picks by the language visitors write in. */
  onScreen: boolean;
}

/** The languages of a widget and its assistant, and their texts in other languages (1.0.43). */
export interface ReadinessLanguages {
  /** The widget's language; null = auto. */
  widget: string | null;
  /** DEFAULT_LANGUAGE: the language of the main texts of a widget on auto. */
  installation: string;
  /** The language of the assistant's main texts; null = not named (each widget takes them as its own). */
  assistant: string | null;
  /** The languages the chat has an interface for. */
  interfaces: readonly string[];
  /** The versions by language. */
  assistantVersions: Readonly<Record<string, ReadinessVersion>>;
  widgetVersions: Readonly<Record<string, ReadinessVersion>>;
  /** The languages the widget answers in (1.0.47); absent: the visitor's, as before. */
  answer?: AnswerLanguages;
}

/** One language's suggested questions as visitors of the widget get them (suggestions/lists.ts chosenLists). */
export interface ReadinessSuggestionList {
  /** The widget's main language first, then each other language it offers. */
  language: string;
  /** The questions typed for it in the console, with what the last check against the sources found (null: not checked yet). */
  typed: { text: string; answered: boolean | null }[];
  /** The questions shown while a language model answers, and while answers are only quotes. */
  model: string[];
  quotes: string[];
  /** Its questions and items not checked yet: while answers are only quotes, none of them shows until checked. */
  unchecked: number;
}

/** The assistant's feed of suggested questions (a `suggestions` source), as its reads went. */
export interface ReadinessFeed {
  id: string;
  name: string;
  /** The last good read; null: never read. */
  lastReadAt: Date | null;
  /** Hours its reads have failed, since the first failed read after the last good one; null while they do not fail (also while it is read). */
  failingHours: number | null;
  /** Hours until its items stop showing (FEED_KEEP_DAYS after the last good read), whatever its status; 0 or less: gone; null: never read. */
  itemsLeftHours: number | null;
  /** Hours between its scheduled reads; null: read only by hand. */
  syncHours: number | null;
}

/** Suggested questions (1.0.43): the lists of each language the widget offers, and the assistant's feed. */
export interface ReadinessSuggestions {
  lists: ReadinessSuggestionList[];
  feed: ReadinessFeed | null;
}

/** What the checks read about one widget. */
export interface ReadinessContext {
  widget: {
    id: string;
    /** A website widget, or a channel on a messaging service (1.0.52; absent = website). */
    kind?: "website" | "channel";
    /** A channel widget's connection, as saved: its adapter, on or off, required fields missing, secrets unreadable. */
    channel?: ReadinessChannel | null;
    allowedOrigins: string[];
    privacyUrl: string | null;
    /** The notice's address in the other languages the widget offers, where their version has its own (lib/privacyAck.ts languagePrivacyUrls). */
    privacyUrls: Readonly<Record<string, string>>;
    /** The acknowledgement of the privacy notice before the first question (theme.privacyAck; off when absent). */
    privacyAck: { enabled: boolean; texts: Record<string, string>; reaskDays: number | null; alsoBefore?: readonly string[] };
    /** What the chat keeps and sends from the visitor's browser: conversation history and where, voice, attachments. */
    features: {
      history: boolean;
      storage: string;
      voice: boolean;
      attachments: boolean;
      /** Files to a person of the team (1.0.50); absent: off. */
      attachmentsToPerson?: boolean;
      feedback: boolean;
      /** Days a visitor may keep a conversation on their device (1.0.49); absent: off. */
      keep?: number;
    };
    /** `everyone`, or `signed-in` (the site sends who the visitor is). */
    access: string;
    /** The chat does not show the AI notice (`theme.aiNotice` off, 1.0.56); present only while it is off. */
    noticeOff?: true;
    /** Paused since `at` (ISO) by `by`, with what visitors see; null while it runs (1.0.45). */
    paused: { at: string; by: string | null; mode: string } | null;
  };
  assistant: {
    id: string;
    modelAlias: string;
    /**
     * The notice the widget shows in its main language: the assistant's, or its version in the widget's language
     * when its main texts are in another (i18n/versions.ts publicTexts); null = the widget's built-in one.
     */
    disclaimer: string | null;
    /** The notices the other languages the widget offers show instead, by language, where they differ from that one. */
    disclaimers: Readonly<Record<string, string>>;
    sourceIds: string[];
    groundedOnly: boolean;
    handoff: { enabled: boolean; url: string | null };
    moderation: boolean;
    promptInjection: boolean;
    redactPii: boolean;
    /** It remembers a visitor across conversations. */
    memory: boolean;
    /** It may call functions of the site in the visitor's browser. */
    clientTools: boolean;
    /**
     * It searches official websites (1.0.50): the provider's search engine receives the search words the model
     * writes. Present only while on, so a widget confirmed before keeps its confirmation.
     */
    officialSources?: true;
  };
  /** Where visitors' data goes besides the conversation itself (the data-protection review covers it). */
  dataFlows: ReadinessDataFlows;
  /** The assistant's actions that are on, with whether each asks the visitor first (1.0.57). */
  actions?: { id: string; title: string; method: string; url: string; confirm: boolean }[];
  /** The template the assistant was created from, if it still exists. */
  template: { id: string; moderation?: boolean; promptInjection?: boolean; redactPii?: boolean } | null;
  /** Audience and sector tags that apply (the template's). */
  tags: Set<string>;
  /** Conversations are deleted after this many days; null = kept forever. */
  retentionDays: number | null;
  /** The assistant's knowledge sources. */
  sources: ReadinessSource[];
  /** A language model answers the assistant's alias now (otherwise quotes only). */
  languageModel: boolean;
  /** The language models that may write its answers, first one first (empty with quotes only). */
  writers: ReadinessWriter[];
  /**
   * Whether its search of official websites (1.0.50) can run, while it is on: `ready` when a model of its aliases has
   * a web search, `no_search_model` when none has (AWS Bedrock, an OpenAI-compatible server: only Anthropic's API has
   * one today), `private` for data kept private (search words never reach a search engine). Absent while it is off.
   */
  officialSearch?: "ready" | "no_search_model" | "private";
  /**
   * modelKey of the language models configured to write its answers, sorted: as writers, but also those the
   * address guard refuses or that failed for now, so that a confirmation does not open again with them.
   */
  writerKeys: string[];
  /** The model that answers its alias first now (quotes only included); null when nothing answers. */
  firstModel: ReadinessFirstModel | null;
  /** The console connections among them. */
  connections: ReadinessConnection[];
  /** The longest answer a model may write to a visitor, in tokens (ANSWER_MAX_OUTPUT_TOKENS). */
  answerMaxTokens: number;
  /** Quality-test suites of the assistant. */
  suites: ReadinessSuite[];
  /** Who can take over a conversation: console users who may reply, and webhooks that get `handoff.requested`. */
  operators: number;
  handoffWebhooks: number;
  /** READINESS_EVAL_PASS_PERCENT. */
  evalPassPercent: number;
  /** Visitor texts in other languages. */
  languages: ReadinessLanguages;
  suggestions: ReadinessSuggestions;
  /**
   * The installation, the same for every widget (1.0.55): its security contact is set (security.txt and the page
   * /security name it), and PUBLIC_BASE_URL is https (only then may security.txt name itself and its policy).
   */
  installation: { securityContact: boolean; publicHttps: boolean };
}

export interface CheckResult {
  state: "ok" | "todo";
  reason?: string | null;
  params?: Record<string, unknown>;
  /** Raises or lowers the check's severity for this result (an end date already passed is blocking). */
  severity?: ReadinessSeverity;
  /** The item to open on the fix page. */
  fixId?: string | null;
}

export interface CheckDef {
  id: string;
  severity: ReadinessSeverity;
  /** The severity as the installation sets it now, when it can (READINESS_PRIVACY_REVIEW); absent: `severity`. */
  severityNow?: () => ReadinessSeverity;
  /** Applies only when one of these tags applies (an audience or a sector); absent = always. */
  tags?: string[];
  /** Decided by a person: no evaluate, open until confirmed. */
  manual?: boolean;
  /**
   * For later (ReadinessItem.later, 1.0.57), while it says so: listed apart, never counted as open, and a confirmation
   * holds whatever changes after it (`outdated` still says that something it covered has changed).
   */
  later?: () => boolean;
  /** An open result an admin may accept as intended. */
  confirmable?: boolean;
  /**
   * What a person's confirmation covers (manual and confirmable checks): the values the item judges. The
   * confirmation holds while they stay the same; when they change, the item is open again.
   */
  covers?: (ctx: ReadinessContext) => unknown;
  /**
   * The recipients of visitors' data among what it covers, and the context with others in their place
   * (privacy_review: the models): a confirmation still holds while each of them is one it covered (one dropped,
   * an alias out of the Insights report period), never once one is new.
   */
  recipients?: { of: (ctx: ReadinessContext) => string[]; as: (ctx: ReadinessContext, list: string[]) => ReadinessContext };
  /** What one confirmation covers. */
  scope?: "widget" | "tenant";
  /** Console page where it is fixed (`#/<page>`). */
  page: string;
  /** The item opened on that page by default. */
  fixId?: (ctx: ReadinessContext) => string | null;
  /** Whether the check concerns this widget at all (beyond its tags). */
  applies?: (ctx: ReadinessContext) => boolean;
  evaluate?: (ctx: ReadinessContext) => CheckResult;
}

/** The assistant's actions that may write (any method but GET), and those of them that run without asking the visitor. */
const writeActions = (ctx: ReadinessContext) => (ctx.actions ?? []).filter((x) => writes(x.method));
const unaskedActions = (ctx: ReadinessContext) => writeActions(ctx).filter((x) => !x.confirm);
/** Its actions that ask the visitor first: a channel cannot show the question, so there they are never performed. */
const askingActions = (ctx: ReadinessContext) => (ctx.actions ?? []).filter((x) => x.confirm);
const named = (actions: { id: string; title: string; method: string }[]) => ({ actions: actions.map(({ id, title, method }) => ({ id, title, method })) });

const ok = (reason: string | null = null, params: Record<string, unknown> = {}): CheckResult => ({ state: "ok", reason, params });
const todo = (reason: string, params: Record<string, unknown> = {}, extra: Partial<CheckResult> = {}): CheckResult => ({ state: "todo", reason, params, ...extra });

const widgetId = (ctx: ReadinessContext) => ctx.widget.id;
const assistantId = (ctx: ReadinessContext) => ctx.assistant.id;

/** Safeguards a template turns on, by the name the console shows. */
const SAFEGUARDS = ["moderation", "promptInjection", "redactPii"] as const;

/** The assistant's safeguards as they are now, with the template they are compared with. */
const safeguardSettings = (ctx: ReadinessContext) => ({
  // The template and what it asks for.
  template: ctx.template ? { id: ctx.template.id, moderation: ctx.template.moderation, promptInjection: ctx.template.promptInjection, redactPii: ctx.template.redactPii } : null,
  moderation: ctx.assistant.moderation,
  promptInjection: ctx.assistant.promptInjection,
  redactPii: ctx.assistant.redactPii,
});

/** The notices other languages show instead of the main one that do not name AI, by language. */
const unmarkedNotices = (ctx: ReadinessContext) =>
  Object.keys(ctx.assistant.disclaimers)
    .sort()
    .map((language) => ({ language, text: ctx.assistant.disclaimers[language]!.trim() }))
    .filter((v) => v.text && !saysAi(v.text));

/** One finding about texts in other languages; an item lists them in `params.lines`, the first gives its reason. */
interface LanguageLine {
  reason: "not_set" | "version_in_main" | "no_version_for_widget" | "missing" | "no_interface" | "auto";
  language?: string;
  /** missing: the main texts the version has none of. */
  texts?: string[];
  /** no_version_for_widget: the assistant's main texts' language, and the widget's. */
  main?: string;
  widget?: string;
}

type Versions = Readonly<Record<string, ReadinessVersion>>;

/** The language a widget shows its main texts as: its own, on auto the installation's. */
const shownAs = (l: ReadinessLanguages) => l.widget ?? l.installation;
/** Some version holds a text the chat shows. */
const onScreen = (versions: Versions) => Object.values(versions).some((v) => v.onScreen);
/** The languages of the versions but the main texts', sorted. */
const otherLanguages = (versions: Versions, main: string) => Object.keys(versions).filter((l) => l !== main).sort();

/**
 * A line for each version but the main texts' that visitors would miss: in a language the chat has no interface
 * for it is kept but not shown (texts the server picks are used in any language), otherwise the main texts it has
 * none of are read in the main language. A version with only texts the server picks is not offered as a language
 * of the chat, so it lacks nothing on screen.
 */
function versionLines(versions: Versions, main: string, interfaces: readonly string[]): LanguageLine[] {
  const lines: LanguageLine[] = [];
  for (const language of otherLanguages(versions, main)) {
    const v = versions[language]!;
    if (!interfaces.includes(language)) {
      if (v.onScreen) lines.push({ reason: "no_interface", language });
    } else if (v.onScreen && v.missing.length) lines.push({ reason: "missing", language, texts: v.missing });
  }
  return lines;
}

/** One finding about a widget's answer languages (answer_languages); an item lists them in `params.lines`. */
interface AnswerLine {
  reason: "no_interface" | "no_texts" | "note_off";
  /** no_interface, no_texts: the listed language; main: the widget's main language. */
  language?: string;
  main?: string;
  /** note_off: the listed languages but the main one. */
  languages?: string[];
}

/**
 * What visitors notice of a widget's answer languages (1.0.47, only some languages): a listed language the chat has
 * no interface for (its buttons and messages stay in another language), one with no texts of its own on screen (the
 * greeting and suggested questions stay in the main language), and the official text's language left unnamed while
 * answers come in other languages than the main one. A channel has no chat of its own: only the note counts.
 */
function answerLines(l: ReadinessLanguages, channel: boolean): AnswerLine[] {
  const a = l.answer;
  if (a?.mode !== "list") return [];
  const main = shownAs(l);
  const base = (code: string) => baseLanguage(code) ?? code;
  const others = a.list.filter((code) => base(code) !== base(main));
  const shown = (code: string) => [code, base(code)].some((c) => l.assistantVersions[c]?.onScreen || l.widgetVersions[c]?.onScreen);
  const lines: AnswerLine[] = [];
  if (!channel)
    for (const language of others) {
      if (!l.interfaces.includes(base(language))) lines.push({ reason: "no_interface", language, main });
      else if (!shown(language)) lines.push({ reason: "no_texts", language, main });
    }
  if (others.length && !a.sourceNote) lines.push({ reason: "note_off", languages: others });
  return lines;
}

/** Open with every line, or done with what is in place. */
const byLines = (lines: LanguageLine[], done: Record<string, unknown>): CheckResult => (lines.length ? todo(lines[0]!.reason, { lines }) : ok(null, done));

/**
 * What the data-protection officer's review covers (privacy_review): the settings that change how visitors'
 * personal data is processed. A change to any of them makes the confirmation outdated, and opens the item again where
 * the installation makes it blocking (READINESS_PRIVACY_REVIEW=block); anything else (texts, tone, sources, the look,
 * a save that changes nothing) does neither.
 */
export const PRIVACY_REVIEW_COVERS: Readonly<Record<string, (ctx: ReadinessContext) => unknown>> = {
  /** The assistant whose processing was reviewed. */
  assistant: (ctx) => ctx.assistant.id,
  /** The sites the chat runs on (another site is another context for the data). */
  allowedOrigins: (ctx) => [...ctx.widget.allowedOrigins].sort(),
  /**
   * The messaging provider of a channel widget and where its calls go (each a sub-processor of every message: Meta, or
   * a partner gateway at another address); absent for a website widget.
   */
  channel: (ctx) => (ctx.widget.channel ? { provider: ctx.widget.channel.provider, origins: ctx.widget.channel.origins ?? [] } : undefined),
  /** Sub-processors: the models (provider, address, model) that may receive visitors' text. */
  models: (ctx) => [...ctx.dataFlows.models].sort(),
  /** Masking of personal data before it reaches a model. */
  masking: (ctx) => ctx.assistant.redactPii,
  /** How long conversations are kept. */
  retention: (ctx) => ctx.retentionDays,
  /** Memory of a visitor across conversations. */
  memory: (ctx) => ctx.assistant.memory,
  /** Handoff to a person: on or off, the contact page offered, and whether people answer in the Inbox. */
  handoff: (ctx) => ({ enabled: ctx.assistant.handoff.enabled, url: ctx.assistant.handoff.url, inbox: ctx.operators > 0 }),
  /** Webhooks that send visitors' data, and which events. */
  webhooks: (ctx) => ctx.dataFlows.webhooks,
  /**
   * The privacy notice linked in the chat, with its address in each language that has its own, and the acknowledgement
   * asked before the first question: on or off and, when on, its texts per language (the built-in ones too, which a
   * language without its own text shows), after how many days it is asked again and what else waits for it (1.0.46;
   * only when something does, so a widget without it keeps its confirmation). Texts kept while it is off are not
   * shown, so they do not count.
   */
  privacyNotice: (ctx) => {
    const ack = ctx.widget.privacyAck;
    const sorted = (r: Readonly<Record<string, string>>) => Object.keys(r).sort().map((k) => [k, r[k]]);
    const urls = sorted(ctx.widget.privacyUrls);
    return {
      url: ctx.widget.privacyUrl,
      ack: ack.enabled
        ? { texts: sorted(ack.texts), builtIn: sorted(PRIVACY_ACK_TEXTS), reaskDays: ack.reaskDays, ...(ack.alsoBefore?.length ? { alsoBefore: [...ack.alsoBefore].sort() } : {}) }
        : null,
      // The addresses per language count only when there are some, so a widget without them keeps its confirmation.
      ...(urls.length ? { urls } : {}),
    };
  },
  /** Conversation history in the visitor's browser, and where it is kept (and for how long a visitor may keep one, 1.0.49). */
  history: (ctx) => ({ history: ctx.widget.features.history, storage: ctx.widget.features.storage, ...(ctx.widget.features.keep ? { keep: ctx.widget.features.keep } : {}) }),
  /** Feedback on answers: with it on, visitors may write a comment, kept with the message. */
  feedback: (ctx) => ctx.widget.features.feedback,
  /** The weekly analysis of the conversations. */
  weeklyDigest: (ctx) => ctx.dataFlows.weeklyDigest,
  /** Tools: actions and MCP servers (with their addresses), and functions of the site. */
  actions: (ctx) => ctx.dataFlows.actions,
  mcpServers: (ctx) => ctx.dataFlows.mcpServers,
  clientTools: (ctx) => ctx.assistant.clientTools,
  /**
   * The search of official websites (1.0.50): a recipient more, the provider's search engine. Only while it is on
   * (undefined is left out of the fingerprint), so confirmations given before 1.0.50 hold.
   */
  officialSources: (ctx) => ctx.assistant.officialSources,
  /**
   * What visitors can send besides text: files and images, voice (the browser's speech service). Files to a person of
   * the team (1.0.50) count only when on, so a widget without them keeps its confirmation.
   */
  attachments: (ctx) => (ctx.widget.features.attachmentsToPerson ? { attachments: ctx.widget.features.attachments, toPerson: true } : ctx.widget.features.attachments),
  voice: (ctx) => ctx.widget.features.voice,
  /** Signed-in visitors only: the site sends who the visitor is. */
  access: (ctx) => ctx.widget.access,
};

/**
 * AI Act art. 50(2) and the Code of Practice on marking (measure 1.1): generated text longer than this many
 * tokens needs a machine-readable mark. A legal threshold, not a setting.
 */
export const MARKING_FROM_TOKENS = 200;

/**
 * Hours a feed of suggested questions may fail before the readiness check says so: a day and an hour, so that a
 * daily feed is named only once the read after the failed one has failed too.
 */
export const FEED_FAILING_HOURS = FEED_SYNC_HOURS + 1;
/** The same for a feed read less often than daily: its interval and an hour (by hand: FEED_FAILING_HOURS). */
export const feedFailingHours = (f: Pick<ReadinessFeed, "syncHours">): number => Math.max(FEED_FAILING_HOURS, (f.syncHours ?? 0) + 1);
/** Hours before a feed's items stop showing that the readiness check says so: a day. */
export const FEED_EXPIRY_WARNING_HOURS = 24;

/** Suggested questions are checked against knowledge sources: an assistant with none (grounded or not) has nothing to check them on. */
const withSources = (ctx: ReadinessContext): boolean => ctx.sources.length > 0;

/** The checks, in the order they are shown. Add new ones here. */
export const CHECKS: CheckDef[] = [
  {
    id: "allowed_websites",
    severity: "blocking",
    page: "widgets",
    fixId: widgetId,
    // A channel runs on no website.
    applies: (ctx) => ctx.widget.kind !== "channel",
    evaluate: (ctx) => {
      const origins = ctx.widget.allowedOrigins;
      if (!origins.length) return todo("none");
      if (origins.includes("*")) return todo("any_site");
      return ok(null, { count: origins.length });
    },
  },
  // A channel widget (1.0.52): connected to its provider, with every field it needs, reachable at a public address, on.
  {
    id: "channel",
    severity: "blocking",
    page: "channels",
    fixId: widgetId,
    applies: (ctx) => ctx.widget.kind === "channel",
    evaluate: (ctx) => {
      const c = ctx.widget.channel;
      if (!c) return todo("not_connected");
      if (c.unreadable) return todo("secrets_unreadable");
      if (c.missing.length) return todo("missing_fields", { fields: c.missing });
      if (!c.publicHttps) return todo("not_https");
      if (!c.enabled) return todo("off");
      if (c.notRegistered) return todo("not_registered", { provider: c.provider });
      return ok(null, { provider: c.provider });
    },
  },
  {
    id: "model",
    severity: "blocking",
    confirmable: true,
    page: "models",
    // Quotes only, intended for this assistant on this alias.
    covers: (ctx) => ({ assistant: ctx.assistant.id, alias: ctx.assistant.modelAlias }),
    evaluate: (ctx) => (ctx.languageModel ? ok() : todo("quotes_only", { alias: ctx.assistant.modelAlias })),
  },
  {
    id: "privacy_notice",
    severity: "blocking",
    page: "widgets",
    fixId: widgetId,
    // On a channel the notice is linked in the AI notice that opens each conversation, and set under Messaging.
    evaluate: (ctx) => {
      const channel = ctx.widget.kind === "channel";
      return ctx.widget.privacyUrl ? ok(channel ? "channel" : null, { url: ctx.widget.privacyUrl }) : todo(channel ? "channel_missing" : "missing");
    },
  },
  {
    id: "ai_disclosure",
    severity: "blocking",
    confirmable: true,
    page: "assistants",
    fixId: assistantId,
    // The texts a person read: the main notice and, only when there are some, those of other languages without the words.
    covers: (ctx) => {
      const versions = unmarkedNotices(ctx);
      return { text: ctx.assistant.disclaimer?.trim() ?? null, ...(versions.length ? { versions } : {}) };
    },
    evaluate: (ctx) => {
      // Not shown (1.0.56): the widget has its AI tag beside the assistant's name instead, which no setting removes; the
      // words of a notice nobody sees do not count. A channel opens each conversation with the notice in any case.
      if (ctx.widget.noticeOff && ctx.widget.kind !== "channel") return ok("tag");
      const text = ctx.assistant.disclaimer?.trim();
      const versions = unmarkedNotices(ctx);
      if (text && !saysAi(text)) return todo("custom_text", { text, ...(versions.length ? { versions } : {}) });
      // Visitors who choose another language read its notice instead.
      if (versions.length) return todo("version_text", { versions });
      // Empty: the widget shows its own notice, which says so in the visitor's language.
      return ok(text ? "says_ai" : "builtin");
    },
  },
  {
    id: "sources",
    severity: "blocking",
    page: "knowledge",
    evaluate: (ctx) => {
      if (!ctx.sources.length) return ctx.assistant.groundedOnly ? todo("none") : ok("none_needed");
      const failed = ctx.sources.filter((x) => x.status === "failed");
      if (failed.length) return todo("failed", { sources: failed.map((x) => x.name) });
      const never = ctx.sources.filter((x) => !x.lastIngestedAt && x.status !== "succeeded");
      if (never.length) return todo("not_synced", { sources: never.map((x) => x.name) });
      // Synced, but not all of it: advice naming them (Knowledge says why and what to do).
      const partial = ctx.sources.filter((x) => x.readInPart).map((x) => x.name);
      const refused = ctx.sources.filter((x) => x.listRefused).map((x) => x.name);
      if (partial.length || refused.length) return todo(partial.length ? "partial" : "list_refused", { partial, refused }, { severity: "advice" });
      return ok(null, { count: ctx.sources.length });
    },
  },
  {
    id: "retention",
    severity: "blocking",
    page: "settings",
    evaluate: (ctx) => (ctx.retentionDays ? ok(null, { days: ctx.retentionDays }) : todo("forever")),
  },
  {
    id: "safeguards",
    severity: "blocking",
    // A deliberate deviation from the template, accepted by an admin for these settings.
    confirmable: true,
    covers: safeguardSettings,
    page: "assistants",
    fixId: assistantId,
    applies: (ctx) => !!ctx.template && SAFEGUARDS.some((k) => ctx.template![k] === true),
    evaluate: (ctx) => {
      const off = SAFEGUARDS.filter((k) => ctx.template![k] === true && !ctx.assistant[k]);
      return off.length ? todo("off", { missing: off, template: ctx.template!.id }) : ok(null, { template: ctx.template!.id });
    },
  },
  {
    id: "handoff",
    severity: "blocking",
    page: "assistants",
    fixId: assistantId,
    applies: (ctx) => ctx.assistant.handoff.enabled,
    evaluate: (ctx) => {
      if (ctx.assistant.handoff.url) return ok("contact_page");
      if (ctx.operators > 0) return ok("operators", { count: ctx.operators });
      if (ctx.handoffWebhooks > 0) return ok("webhook", { count: ctx.handoffWebhooks });
      return todo("nobody");
    },
  },
  // 1.0.57: an action that may write asks the visitor before each call by default (decision rule 9). One turned off
  // is listed, as advice; a POST that only reads may stay so, and an admin accepts the list as it is (what it calls
  // included). Not on a channel, which has the item after this one.
  {
    id: "actions_confirm",
    severity: "advice",
    page: "actions",
    confirmable: true,
    covers: (ctx) => unaskedActions(ctx).map((x) => `${x.id}:${x.method}:${x.url}`),
    fixId: (ctx) => unaskedActions(ctx)[0]?.id ?? null,
    applies: (ctx) => ctx.widget.kind !== "channel" && writeActions(ctx).length > 0,
    evaluate: (ctx) => {
      const open = unaskedActions(ctx);
      return open.length ? todo("not_asking", named(open)) : ok();
    },
  },
  // 1.0.57: a channel shows texts only, so an action that asks first is never performed there, and since a new action
  // that writes asks unless told otherwise, somebody must hear of it. Advice: the step may be meant for the website.
  {
    id: "actions_channel",
    severity: "advice",
    page: "actions",
    confirmable: true,
    covers: (ctx) => askingActions(ctx).map((x) => x.id),
    fixId: (ctx) => askingActions(ctx)[0]?.id ?? null,
    applies: (ctx) => ctx.widget.kind === "channel" && (ctx.actions?.length ?? 0) > 0,
    evaluate: (ctx) => {
      const open = askingActions(ctx);
      return open.length ? todo("cannot_ask", named(open)) : ok();
    },
  },
  // 1.0.45: a paused widget answers nobody. A warning while it lasts, gone on resume; nobody confirms it.
  {
    id: "paused",
    severity: "advice",
    page: "widgets",
    fixId: widgetId,
    // A channel's pause is its switch: the channel check says it is off.
    applies: (ctx) => ctx.widget.paused !== null && ctx.widget.kind !== "channel",
    evaluate: (ctx) => todo("paused", { since: ctx.widget.paused!.at, by: ctx.widget.paused!.by, mode: ctx.widget.paused!.mode }),
  },
  {
    id: "model_expiry",
    severity: "advice",
    page: "models",
    evaluate: (ctx) => {
      const near = ctx.connections
        .filter((c) => c.enabled && c.availability !== "ok")
        .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
        .map((c) => ({ id: c.id, name: c.name, model: c.model, availableUntil: c.availableUntil, daysLeft: c.daysLeft, availability: c.availability }));
      if (!near.length) return ok();
      const expired = near.some((c) => c.availability === "expired");
      return todo(expired ? "expired" : "expiring", { models: near }, { severity: expired ? "blocking" : "advice", fixId: near[0]!.id });
    },
  },
  {
    // AI Act art. 50(2): answers that can be longer than MARKING_FROM_TOKENS carry a machine-readable mark. Every
    // model that may write them counts (failovers too); the admin or operator states how, the server checks nothing.
    id: "output_marking",
    severity: "advice",
    page: "models",
    // Quotes only writes no text of its own.
    applies: (ctx) => ctx.languageModel && ctx.answerMaxTokens > MARKING_FROM_TOKENS,
    evaluate: (ctx) => {
      const models = ctx.writers.map((w) => ({ id: w.id, name: w.name, marking: w.marking, connected: w.connected }));
      const open = models.filter((m) => !marksOutput(m.marking));
      if (!open.length) return ok(null, { models });
      return todo(open.some((m) => m.marking !== null) ? "none" : "not_stated", { models: open }, { fixId: open.find((m) => m.connected)?.id ?? null });
    },
  },
  {
    // Without a model that can search, the tool is not offered and the answers never check official websites: said here
    // rather than left silent (a provider without a web search, such as AWS Bedrock, or an assistant kept private).
    id: "official_sources",
    severity: "advice",
    page: "assistants",
    fixId: assistantId,
    // With quotes only the model check says it already.
    applies: (ctx) => ctx.officialSearch !== undefined && ctx.languageModel,
    evaluate: (ctx) => (ctx.officialSearch === "ready" ? ok() : todo(ctx.officialSearch!, { alias: ctx.assistant.modelAlias })),
  },
  {
    id: "quality_tests",
    severity: "advice",
    page: "evals",
    fixId: (ctx) => ctx.suites.find((s) => s.caseCount > 0)?.id ?? null,
    evaluate: (ctx) => {
      const suites = ctx.suites.filter((s) => s.caseCount > 0);
      if (!suites.length) return todo("no_suite");
      const runs = suites.map((s) => ({ suite: s, run: s.lastRun }));
      // All the questions of the last run were deleted since: nothing is left that was tested.
      const never = runs.find((r) => !r.run || (r.run.status === "completed" && r.run.total === 0));
      if (never) return todo("never_run", { suite: never.suite.name }, { fixId: never.suite.id });
      const unfinished = runs.find((r) => r.run!.status !== "completed");
      if (unfinished) return todo(unfinished.run!.status === "queued" || unfinished.run!.status === "running" ? "running" : "run_failed", { suite: unfinished.suite.name }, { fixId: unfinished.suite.id });
      for (const { suite, run } of runs) {
        const percent = run!.total ? Math.floor((run!.passed * 100) / run!.total) : 0;
        if (percent < ctx.evalPassPercent) return todo("below", { suite: suite.name, passed: run!.passed, total: run!.total, percent, threshold: ctx.evalPassPercent }, { fixId: suite.id });
      }
      // The results say nothing about a model that answers now and did not then: the assistant's alias changed
      // since the run, or another model answers it first (another connection or order, one turned off or
      // removed, or the same connection calling another provider, address or model).
      const otherAlias = runs.find((r) => r.run!.modelAlias !== null && r.run!.modelAlias !== ctx.assistant.modelAlias);
      if (otherAlias) return todo("alias_changed", { suite: otherAlias.suite.name, from: otherAlias.run!.modelAlias, to: ctx.assistant.modelAlias }, { fixId: otherAlias.suite.id });
      // A run before 1.0.43 does not record which model answered it.
      const unknown = runs.find((r) => !r.run!.firstModel);
      if (unknown) return todo("model_not_recorded", { suite: unknown.suite.name }, { fixId: unknown.suite.id });
      const now = ctx.firstModel;
      const other = runs.find((r) => r.run!.firstModel!.key !== (now?.key ?? null));
      if (other) return todo("model_changed", { suite: other.suite.name, model: now?.name ?? null, from: other.run!.firstModel!.name }, { fixId: other.suite.id });
      return ok(null, { suites: suites.length });
    },
  },
  // Visitor texts in other languages (1.0.43): what visitors of this widget would read in another language than the
  // chat's, or not at all. The assistant and widget forms show the same above Save while they are edited.
  {
    id: "assistant_languages",
    severity: "advice",
    page: "assistants",
    fixId: assistantId,
    // An assistant with versions, or with main texts in another language than this widget's.
    applies: (ctx) => Object.keys(ctx.languages.assistantVersions).length > 0 || (ctx.languages.assistant !== null && ctx.languages.assistant !== shownAs(ctx.languages)),
    evaluate: (ctx) => {
      const l = ctx.languages;
      const W = shownAs(l);
      const A = l.assistant ?? W;
      const versions = l.assistantVersions;
      const lines: LanguageLine[] = [];
      // Each widget then takes the main texts as written in its own language.
      if (!l.assistant && onScreen(versions)) lines.push({ reason: "not_set" });
      if (l.assistant && Object.hasOwn(versions, A)) lines.push({ reason: "version_in_main", language: A });
      // The widget then shows the main texts under its own interface.
      if (l.assistant && A !== W && !(Object.hasOwn(versions, W) && versions[W]!.onScreen)) lines.push({ reason: "no_version_for_widget", main: A, widget: W });
      lines.push(...versionLines(versions, A, l.interfaces));
      return byLines(lines, { main: A, languages: otherLanguages(versions, A) });
    },
  },
  {
    id: "widget_languages",
    severity: "advice",
    page: "widgets",
    fixId: widgetId,
    // A widget with versions, or of an assistant with versions the chat shows.
    applies: (ctx) => Object.keys(ctx.languages.widgetVersions).length > 0 || onScreen(ctx.languages.assistantVersions),
    evaluate: (ctx) => {
      const l = ctx.languages;
      const W = shownAs(l);
      const versions = l.widgetVersions;
      const lines: LanguageLine[] = [];
      // On auto the main texts' language is unknown: the installation's stands in for it.
      if (!l.widget) lines.push({ reason: "auto" });
      if (l.widget && Object.hasOwn(versions, W)) lines.push({ reason: "version_in_main", language: W });
      lines.push(...versionLines(versions, W, l.interfaces));
      return byLines(lines, { language: W, languages: otherLanguages(versions, W) });
    },
  },
  // Answer languages (1.0.47): with only some languages, what their visitors notice.
  {
    id: "answer_languages",
    severity: "advice",
    page: "widgets",
    fixId: widgetId,
    applies: (ctx) => ctx.languages.answer?.mode === "list",
    evaluate: (ctx) => {
      const a = ctx.languages.answer!;
      const lines = answerLines(ctx.languages, ctx.widget.kind === "channel");
      return lines.length ? todo(lines[0]!.reason, { lines }) : ok(null, { languages: a.list, note: a.sourceNote });
    },
  },
  // Suggested questions (1.0.43): what the last check against the sources found for the lists visitors of this
  // widget get, in each language it offers, and whether the assistant's feed is read.
  {
    id: "suggestions_answered",
    severity: "advice",
    page: "assistants",
    fixId: assistantId,
    applies: (ctx) => withSources(ctx) && ctx.suggestions.lists.some((l) => l.typed.length > 0),
    evaluate: (ctx) => {
      const lists = ctx.suggestions.lists;
      // Shown while a model answers, hidden while answers are only quotes.
      const lines = lists.flatMap((l) => {
        const texts = l.typed.filter((t) => t.answered === false).map((t) => t.text);
        return texts.length ? [{ language: l.language, texts }] : [];
      });
      if (lines.length) return todo("no_answer", { lines });
      // Not known yet: the check runs in the background after each change.
      const unchecked = lists.reduce((n, l) => n + l.typed.filter((t) => t.answered === null).length, 0);
      if (unchecked) return todo("not_checked", { count: unchecked });
      return ok(null, { count: lists.reduce((n, l) => n + l.typed.length, 0) });
    },
  },
  {
    id: "suggestions_feed",
    severity: "advice",
    page: "knowledge",
    fixId: (ctx) => ctx.suggestions.feed?.id ?? null,
    applies: (ctx) => ctx.suggestions.feed !== null,
    evaluate: (ctx) => {
      const f = ctx.suggestions.feed!;
      const params = { source: f.name, lastReadAt: f.lastReadAt?.toISOString() ?? null };
      // Its items show FEED_KEEP_DAYS after the last good read, whatever its status (a feed synced by hand, say).
      const until = f.lastReadAt ? { until: new Date(f.lastReadAt.getTime() + FEED_KEEP_DAYS * 86_400_000).toISOString(), keepDays: FEED_KEEP_DAYS } : null;
      if (until && f.itemsLeftHours !== null && f.itemsLeftHours <= 0) return todo("expired", { ...params, ...until });
      // A shorter outage loses nothing: the last items stay.
      if (f.failingHours !== null && f.failingHours >= feedFailingHours(f)) return todo("failing", { ...params, keepDays: FEED_KEEP_DAYS });
      if (until && f.itemsLeftHours !== null && f.itemsLeftHours <= FEED_EXPIRY_WARNING_HOURS) return todo("expiring", { ...params, ...until });
      return ok(null, params);
    },
  },
  {
    id: "suggestions_quotes",
    severity: "advice",
    page: "assistants",
    fixId: assistantId,
    // A language with suggested questions while a model answers.
    applies: (ctx) => withSources(ctx) && ctx.suggestions.lists.some((l) => l.model.length > 0),
    evaluate: (ctx) => {
      const shown = ctx.suggestions.lists.filter((l) => l.model.length > 0);
      const empty = shown.filter((l) => !l.quotes.length);
      // None ready although all were checked; else not known yet (the check runs in the background after each change).
      const none = empty.filter((l) => l.unchecked === 0).map((l) => l.language);
      if (none.length) return todo("none_left", { languages: none });
      if (empty.length) return todo("not_checked", { languages: empty.map((l) => l.language) });
      return ok(null, { languages: shown.map((l) => l.language) });
    },
  },
  // 1.0.55: where people report a vulnerability in this service (RFC 9116 security.txt and the page /security), as the
  // ACN cloud regulation (RS.AN-05) and DPCM 30/04/2025 Annex 1 ask of a supplier. The installation's, on every widget.
  {
    id: "security_contact",
    severity: "advice",
    page: "settings",
    evaluate: (ctx) => (!ctx.installation.securityContact ? todo("not_set") : !ctx.installation.publicHttps ? todo("not_https") : ok()),
  },
  // D13 item 7: a note of who reviewed what this site does with visitors' data (PRIVACY_REVIEW_COVERS), for the
  // documents of the contract. For later (1.0.57): no feature waits for it, and it is asked once. An installation that
  // wants it before going live makes it blocking (1.0.55, READINESS_PRIVACY_REVIEW=block): then it opens again on a change.
  {
    id: "privacy_review",
    severity: "advice",
    severityNow: () => (privacyReviewMode === "block" ? "blocking" : "advice"),
    later: () => privacyReviewMode !== "block",
    manual: true,
    scope: "widget",
    page: "widgets",
    fixId: widgetId,
    covers: (ctx) => Object.fromEntries(Object.entries(PRIVACY_REVIEW_COVERS).map(([field, read]) => [field, read(ctx)])),
    recipients: { of: (ctx) => ctx.dataFlows.models, as: (ctx, models) => ({ ...ctx, dataFlows: { ...ctx.dataFlows, models } }) },
  },
  // Sites that minors may use: safeguards on, and the model's terms allow these users. A person decides, for these
  // safeguards and the models that may write the answers.
  {
    id: "minors_safeguards",
    severity: "advice",
    manual: true,
    tags: ["minors"],
    scope: "widget",
    page: "assistants",
    fixId: assistantId,
    covers: (ctx) => ({ ...safeguardSettings(ctx), models: ctx.writerKeys }),
  },
];

/** The check with this id, or null. */
export const checkById = (id: string): CheckDef | null => CHECKS.find((c) => c.id === id) ?? null;

/** Whether a check applies to this widget: its tags, then its own rule. */
export function applies(def: CheckDef, ctx: ReadinessContext): boolean {
  if (def.tags?.length && !def.tags.some((t) => ctx.tags.has(t))) return false;
  return def.applies ? def.applies(ctx) : true;
}

/**
 * A confirmation as stored: what the protocol shows, the fingerprint of what it covered (null before 1.0.43) and
 * the recipients it covered (CheckDef.recipients; null for a check without, or a confirmation before 1.0.43).
 */
export type StoredConfirmation = Omit<ReadinessConfirmation, "outdated"> & { fingerprint: string | null; recipients?: string[] | null };

/** READINESS_PRIVACY_REVIEW (1.0.55): `block` makes the privacy review a blocking item; `advice` (the default) leaves it for later. */
let privacyReviewMode: "block" | "advice" = "advice";

/** Sets READINESS_PRIVACY_REVIEW for this process (services start-up). */
export function setPrivacyReviewMode(mode: "block" | "advice"): void {
  privacyReviewMode = mode;
}

/** Confirmations by check id: the widget's own, else the tenant's. */
export type Confirmations = Map<string, StoredConfirmation>;

/** Each item's revision by check id (ReadinessItem.revision); absent: 0, never confirmed. */
export type Revisions = Map<string, number>;

/** What a confirmation of this open result covers now: the check, the reason it is open and its `covers`. */
export function fingerprint(def: CheckDef, ctx: ReadinessContext, reason: string | null): string {
  return createHash("sha256").update(JSON.stringify([def.id, reason, def.covers?.(ctx) ?? null])).digest("base64url");
}

/** Whether all that changed since the confirmation is fewer recipients, each one it covered: it still holds. */
function fewerRecipients(def: CheckDef, ctx: ReadinessContext, reason: string | null, stored: StoredConfirmation): boolean {
  if (!def.recipients || !stored.recipients) return false;
  const covered = new Set(stored.recipients);
  return def.recipients.of(ctx).every((x) => covered.has(x)) && fingerprint(def, def.recipients.as(ctx, stored.recipients), reason) === stored.fingerprint;
}

/**
 * One check's item for this widget, and what a confirmation given now would store: its fingerprint (null when
 * the item is not open, or no person confirms it) and recipients (CheckDef.recipients, sorted; null without).
 */
export function assess(def: CheckDef, ctx: ReadinessContext, confirmations: Confirmations, revisions: Revisions = new Map()): { item: ReadinessItem; fingerprint: string | null; recipients: string[] | null } {
  const r: CheckResult = def.manual ? { state: "todo", reason: null } : def.evaluate!(ctx);
  const byPerson = def.manual === true || def.confirmable === true;
  const current = byPerson && r.state === "todo" ? fingerprint(def, ctx, r.reason ?? null) : null;
  // A confirmation counts while the item is open for what it covered (or fewer recipients); once that changed it is outdated.
  const stored = current ? (confirmations.get(def.id) ?? null) : null;
  const same = !!stored && (stored.fingerprint === current || fewerRecipients(def, ctx, r.reason ?? null, stored));
  // An item for later is asked once: its confirmation holds, says when what it covered has changed since, and can then
  // be given again in place. One from before 1.0.43 does not say what it covered: no change is claimed for it, while an
  // ordinary item is open again once.
  const later = def.later?.() === true;
  const holds = !!stored && (same || later);
  const outdated = !!stored && !same && (!later || stored.fingerprint !== null);
  const confirmation = stored ? { by: stored.by, at: stored.at, note: stored.note, scope: stored.scope, outdated } : null;
  const item: ReadinessItem = {
    id: def.id,
    severity: r.severity ?? def.severityNow?.() ?? def.severity,
    state: holds ? "confirmed" : r.state,
    ...(later ? { later } : {}),
    manual: def.manual === true,
    confirmable: def.confirmable === true && r.state === "todo",
    tags: def.tags?.filter((t) => ctx.tags.has(t)) ?? [],
    reason: r.reason ?? null,
    params: r.params ?? {},
    // A channel widget is set up under Messaging, not Widgets.
    fix: { page: def.page === "widgets" && ctx.widget.kind === "channel" ? "channels" : def.page, id: r.fixId !== undefined ? r.fixId : (def.fixId?.(ctx) ?? null) },
    confirmation,
    fingerprint: holds && !outdated ? null : current,
    revision: revisions.get(def.id) ?? 0,
  };
  return { item, fingerprint: current, recipients: current && def.recipients ? [...def.recipients.of(ctx)].sort() : null };
}

/** The items of the checks that apply, open blocking first, then open advice, then the rest, then those for later. */
export function evaluate(ctx: ReadinessContext, confirmations: Confirmations, checks: CheckDef[] = CHECKS, revisions: Revisions = new Map()): ReadinessItem[] {
  const items = checks.filter((def) => applies(def, ctx)).map((def) => assess(def, ctx, confirmations, revisions).item);
  const rank = (i: ReadinessItem) => (i.later ? 3 : i.state !== "todo" ? 2 : i.severity === "blocking" ? 0 : 1);
  return items.map((item, n) => ({ item, n })).sort((a, b) => rank(a.item) - rank(b.item) || a.n - b.n).map((x) => x.item);
}

/**
 * Data access. Every function takes the tenant id explicitly and filters on it,
 * so a bug in a route cannot read across tenants by forgetting a WHERE clause.
 */
import type {
  AnswerLanguages,
  AnswerStyleUpdate,
  ApiSourceSettings,
  Attachment,
  AdminConversation,
  Assistant,
  AssistantConfig,
  AssistantInput,
  AssistantTextVersion,
  Citation,
  Conversation,
  HandoffConfig,
  HandoffContactLeft,
  KnowledgeDocument,
  KnowledgeSource,
  ShorterList,
  SourceSyncError,
  Message,
  LawSources as LawSourcesValue,
  OfficialSources as OfficialSourcesValue,
  OperatorHours as OperatorHoursValue,
  PauseMode,
  SuggestionFeedSettings,
  SuggestionSources,
  Widget,
  WidgetInput,
  WidgetTextVersion,
} from "@m-ai-a/protocol";
import {
  AnswerStyle,
  AssistantTextVersion as AssistantTextVersionSchema,
  baseLanguage,
  DEFAULT_ANSWER_LANGUAGES,
  DEFAULT_GUARDRAILS,
  DEFAULT_HANDOFF_WAIT_MINUTES,
  DEFAULT_STYLE,
  GuardrailConfig,
  LanguageCode,
  MAX_ANSWER_LANGUAGES,
  MAX_TEXT_LANGUAGES,
  DEFAULT_LAW_SOURCES,
  DEFAULT_OFFICIAL_SOURCES,
  LawSources as LawSourcesSchema,
  OfficialSources as OfficialSourcesSchema,
  OperatorHours,
  ROLE_PERMISSIONS,
  SuggestionSources as SuggestionSourcesSchema,
  WidgetTextVersion as WidgetTextVersionSchema,
} from "@m-ai-a/protocol";
import { storedText } from "../i18n/messages.js";
import { conflictBecause, refuseOlderRevision } from "../lib/errors.js";
import { storedName } from "../attachments/names.js";
import { iso, isoOrNull } from "../lib/time.js";
import { sha256 } from "../lib/crypto.js";
import { newId } from "../lib/ids.js";
import { eligible, nobodyInGroup } from "../inbox/eligible.js";
import { isUnreadable } from "../lib/storedSecrets.js";
import { shownAddress } from "../lib/addresses.js";
import { acceptedRemoved, refusedList, syncNotes } from "../knowledge/apiSyncState.js";
import { storedSyncError, syncErrorKey } from "../knowledge/syncErrorView.js";
import { checkedFields, forgetChecks, requestSuggestionCheck, resultFields } from "../suggestions/queue.js";
import type { GoneConversation } from "../runs/events.js";
import { liftStatementLimit, type Sql } from "./pool.js";
import type { z } from "zod";

type Tx = Sql | import("postgres").TransactionSql<{}>;

// ---------------------------------------------------------------------------
// Row types
// ---------------------------------------------------------------------------

export interface AssistantRow {
  id: string;
  tenant_id: string;
  name: string;
  instructions: string;
  model_alias: string;
  greeting: string;
  suggestions: string[];
  placeholder: string | null;
  disclaimer: string | null;
  source_ids: string[];
  grounded_only: boolean;
  action_ids: string[];
  mcp_server_ids: string[];
  handoff: HandoffConfig;
  follow_ups: boolean;
  query_rewrite: boolean;
  agentic_search: boolean;
  client_tools: boolean;
  redact_pii: boolean;
  /** Stored partially; read through guardrailsOf() to apply defaults. */
  guardrails: Partial<GuardrailConfig> | null;
  memory: boolean;
  playbook_ids: string[];
  /** Feed and verified answers as suggestion sources (1.0.43); read through suggestionSourcesOf(). */
  suggestion_sources?: Partial<SuggestionSources> | null;
  /** Stored partially; read through styleOf() to apply defaults. */
  style: Partial<AnswerStyle> | null;
  /** Visitor texts per language (1.0.43); read through assistantTextsOf(). Absent on rows built by older code. */
  texts?: Record<string, AssistantTextVersion> | null;
  /** The language of the main texts (1.0.43); null = the widget's. */
  main_language?: string | null;
  /** 037: the template it was created from, or null. */
  template_id?: string | null;
  /** 060: official websites it may search (1.0.50); read through officialSourcesOf(). Absent on rows built by older code. */
  official_sources?: Partial<OfficialSourcesValue> | null;
  /** 066: national law texts it may read (1.0.54); read through lawSourcesOf(). Absent on rows built by older code. */
  law_sources?: Partial<LawSourcesValue> | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

/** Called when a stored value cannot be read and its default is used instead: the server logs it (createServices). */
let unreadable: (what: { table: string; id: string; column: string }) => void = () => {};
export function onUnreadableValue(report: typeof unreadable): void {
  unreadable = report;
}

/**
 * Stored versions per language, each read on its own: a language whose key or version does not parse is left out
 * (logged), the others stay. Not an object at all: none.
 */
function readTexts<T>(version: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, value: unknown, where: { table: string; id: string }): Record<string, T> {
  if (value == null) return {};
  const out: Record<string, T> = {};
  let bad = typeof value !== "object" || Array.isArray(value);
  if (!bad) {
    for (const [code, v] of Object.entries(value as Record<string, unknown>)) {
      const r = version.safeParse(v);
      if (r.success && LanguageCode.safeParse(code).success && Object.keys(out).length < MAX_TEXT_LANGUAGES) out[code] = r.data;
      else bad = true;
    }
  }
  if (bad) unreadable({ ...where, column: "texts" });
  return out;
}

/** An assistant's visitor texts per language (1.0.43): `{}` without any, or when the stored value cannot be read. */
export const assistantTextsOf = (r: Pick<AssistantRow, "id" | "texts">): Record<string, AssistantTextVersion> =>
  readTexts(AssistantTextVersionSchema, r.texts, { table: "assistants", id: r.id });

/** The language of an assistant's main texts, or null (none named, or not a language code). */
export const mainLanguageOf = (r: Pick<AssistantRow, "main_language">): string | null =>
  r.main_language && LanguageCode.safeParse(r.main_language).success ? r.main_language : null;

/** An assistant's suggestion sources besides the typed questions (1.0.43); a stored value that does not parse: none. */
export function suggestionSourcesOf(r: Pick<AssistantRow, "id" | "suggestion_sources">): SuggestionSources {
  const parsed = SuggestionSourcesSchema.safeParse(r.suggestion_sources ?? {});
  if (!parsed.success) unreadable({ table: "assistants", id: r.id, column: "suggestion_sources" });
  return parsed.success ? parsed.data : { feedSourceId: null, verifiedAnswers: false };
}

/** An assistant's official websites (1.0.50) with the defaults of what it does not hold; off when it cannot be read. */
export function officialSourcesOf(r: Pick<AssistantRow, "id" | "official_sources">): OfficialSourcesValue {
  const parsed = OfficialSourcesSchema.safeParse(r.official_sources ?? {});
  if (!parsed.success) unreadable({ table: "assistants", id: r.id, column: "official_sources" });
  return parsed.success ? parsed.data : { ...DEFAULT_OFFICIAL_SOURCES, domains: [] };
}

/** An assistant's national law texts (1.0.54) with the defaults of what it does not hold; off when it cannot be read. */
export function lawSourcesOf(r: Pick<AssistantRow, "id" | "law_sources">): LawSourcesValue {
  const parsed = LawSourcesSchema.safeParse(r.law_sources ?? {});
  if (!parsed.success) unreadable({ table: "assistants", id: r.id, column: "law_sources" });
  return parsed.success ? parsed.data : { ...DEFAULT_LAW_SOURCES, articles: [] };
}

/** A `suggestions` source's settings as stored (header values left out); null for other types. */
export const feedSettingsOf = (r: Pick<SourceRow, "type" | "config">): Omit<SuggestionFeedSettings, "headersUnreadable"> | null =>
  r.type === "suggestions" && r.config ? (r.config as unknown as Omit<SuggestionFeedSettings, "headersUnreadable">) : null;

/** Sources read with stored request headers: api sources and feeds of suggested questions. */
export const readsWithHeaders = (type: SourceRow["type"]): boolean => type === "api" || type === "suggestions";

/** A widget's visitor texts per language (1.0.43), as assistantTextsOf. */
export const widgetTextsOf = (r: Pick<WidgetRow, "id" | "texts">): Record<string, WidgetTextVersion> =>
  readTexts(WidgetTextVersionSchema, r.texts, { table: "widgets", id: r.id });

/** A widget's saved language as its language alone (`pt-BR` saved before 1.0.43 reads `pt`); null = auto. */
export const widgetLocaleOf = (r: Pick<WidgetRow, "default_locale">): string | null =>
  r.default_locale ? (baseLanguage(r.default_locale) ?? r.default_locale) : null;

/** Versions without an empty one (`{}`), as saved. */
const withoutEmpty = <V extends object>(texts: Record<string, V>): Record<string, V> =>
  Object.fromEntries(Object.entries(texts).filter(([, v]) => Object.values(v).some((x) => x !== undefined)));

/** A style without the form of address when it is the default: one way to write each style (responses, versions). */
function withAddress<T extends { address?: AnswerStyle["address"] }>(style: T, address: AnswerStyle["address"]): T {
  const { address: _left, ...rest } = style;
  return (address && address !== "default" ? { ...rest, address } : rest) as T;
}

/**
 * Answer style with defaults filled in (older rows store `{}`). A time zone no longer accepted (a UTC offset saved
 * before 1.0.42) becomes null, and a form of address this version does not know `default`: the rest still applies.
 */
export function styleOf(r: Pick<AssistantRow, "style">): AnswerStyle {
  const saved = r.style ?? {};
  for (const style of [saved, { ...saved, timeZone: null }, { ...saved, address: undefined }, { ...saved, timeZone: null, address: undefined }]) {
    const parsed = AnswerStyle.safeParse(style);
    if (parsed.success) return withAddress(parsed.data, parsed.data.address);
  }
  return { ...DEFAULT_STYLE };
}

/** A style sent on update over the saved one: without quotesMinRelevance or address (older clients) the saved ones stay. */
export function updatedStyle(next: AnswerStyleUpdate, saved: AnswerStyle): AnswerStyle {
  const style = { ...next, quotesMinRelevance: next.quotesMinRelevance === undefined ? saved.quotesMinRelevance : next.quotesMinRelevance };
  return withAddress(style, next.address ?? saved.address);
}

/**
 * Guardrails with defaults filled in (older rows store `{}`). A stored value that does not parse whole (written by
 * another version, an import or by hand) is read field by field, and logged: a field that does not parse takes its
 * default and the others stay; a list keeps the entries that parse, as many as it may hold. So one bad field does not
 * turn every rule off.
 */
export function guardrailsOf(r: Pick<AssistantRow, "id" | "guardrails">): GuardrailConfig {
  const saved: unknown = r.guardrails ?? {};
  const whole = GuardrailConfig.safeParse(saved);
  if (whole.success) return whole.data;
  unreadable({ table: "assistants", id: r.id, column: "guardrails" });
  const fields = saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(GuardrailConfig.shape) as [keyof GuardrailConfig, z.ZodType][]) {
    const value = fields[key];
    const parsed = field.safeParse(value);
    if (parsed.success) {
      out[key] = parsed.data;
      continue;
    }
    if (Array.isArray(value)) {
      // Each entry checked as a list of one, then the last ones dropped while the list holds too many.
      const kept = value.flatMap((entry) => {
        const one = field.safeParse([entry]);
        return one.success ? (one.data as unknown[]) : [];
      });
      while (kept.length && !field.safeParse(kept).success) kept.pop();
      const list = field.safeParse(kept);
      if (list.success) {
        out[key] = list.data;
        continue;
      }
    }
    out[key] = DEFAULT_GUARDRAILS[key];
  }
  return out as GuardrailConfig;
}

export interface WidgetRow {
  id: string;
  tenant_id: string;
  /** 062: `website` or `channel` (1.0.52); absent on rows built by older code paths = website. */
  kind?: "website" | "channel";
  assistant_id: string;
  name: string;
  allowed_origins: string[];
  theme: Widget["theme"];
  default_locale: string | null;
  features: Omit<Widget["features"], "voice" | "attachments" | "attachmentsToPerson" | "helpCenter" | "contactForm"> & {
    voice?: boolean;
    attachments?: boolean;
    attachmentsToPerson?: boolean;
    helpCenter?: boolean;
    contactForm?: boolean;
  };
  daily_token_budget: number | null;
  identity_secret: string;
  access: Widget["access"];
  sign_in_url: string | null;
  sign_in_message: string | null;
  /** Visitor texts per language (1.0.43); read through widgetTextsOf(). */
  texts?: Record<string, WidgetTextVersion> | null;
  /** 056: the only languages it answers in, in order (null = the visitor's); read through answerLanguagesOf(). Absent on rows built by older code. */
  answer_languages?: string[] | null;
  source_language_note?: boolean | null;
  /** 046: paused since (null = it runs), by whom, and what visitors see; read through pauseOf(). Absent on rows built by older code. */
  paused_at?: Date | null;
  paused_by?: string | null;
  pause_mode?: string | null;
  /** 064: how many times it was saved (1.0.52). Absent on rows built by older code (= 0). */
  revision?: number;
  created_at: Date;
  updated_at: Date;
}

/**
 * A widget's answer languages (1.0.47): no list = the visitor's. A stored list is read code by code: codes that are not
 * language codes, or come again, are left out (logged), at most MAX_ANSWER_LANGUAGES; none left = the visitor's.
 */
export function answerLanguagesOf(r: Pick<WidgetRow, "id" | "answer_languages" | "source_language_note">): AnswerLanguages {
  const sourceNote = r.source_language_note ?? false;
  const saved = Array.isArray(r.answer_languages) ? r.answer_languages : [];
  const list = [...new Set(saved.filter((c) => LanguageCode.safeParse(c).success))].slice(0, MAX_ANSWER_LANGUAGES);
  if (list.length !== saved.length || (r.answer_languages != null && !Array.isArray(r.answer_languages))) unreadable({ table: "widgets", id: r.id, column: "answer_languages" });
  return list.length ? { mode: "list", list, sourceNote } : { mode: "visitor", list: [], sourceNote };
}

/** A widget's answer languages (see answerLanguagesOf), read by its id; null when there is no such widget. */
export async function widgetAnswerLanguages(sql: Tx, widgetId: string): Promise<AnswerLanguages | null> {
  const [w] = await sql<Pick<WidgetRow, "id" | "answer_languages" | "source_language_note">[]>`
    SELECT id, answer_languages, source_language_note FROM widgets WHERE id = ${widgetId}`;
  return w ? answerLanguagesOf(w) : null;
}

/** What the columns of a widget's answer languages hold: the list only in list mode. */
const answerLanguageColumns = (a: AnswerLanguages) => ({ list: a.mode === "list" && a.list.length ? a.list : null, note: a.sourceNote });

/** A widget's pause, or null while it runs. A mode this version does not know reads as `notice` (the chat stays, says it is paused). */
export function pauseOf(r: Pick<WidgetRow, "paused_at" | "paused_by" | "pause_mode">): { at: Date; by: string | null; mode: PauseMode } | null {
  if (!r.paused_at) return null;
  return { at: r.paused_at, by: r.paused_by ?? null, mode: r.pause_mode === "hide" ? "hide" : "notice" };
}

export interface ConversationRow {
  id: string;
  tenant_id: string;
  assistant_id: string;
  widget_id: string;
  subject_id: string;
  subject_kind: "anonymous" | "user";
  title: string | null;
  handoff_at: Date | null;
  handoff_reason?: string | null;
  /** 033: when the team was last told of the open request (set by every request since). */
  handoff_notified_at?: Date | null;
  /** 057: when the visitor's latest wait for a person started (see askedAt). */
  handoff_asked_at?: Date | null;
  handoff_resolved_at?: Date | null;
  /** 092: who closed it (a person's name in the console, or a key's); null when nobody did or it is open again. */
  handoff_resolved_by?: string | null;
  handoff_released_at?: Date | null;
  mode: "assistant" | "human";
  assignee_id: string | null;
  /** The API key that took it over (1.0.42; null for console users and older take-overs). */
  assignee_key_id?: string | null;
  /** assigned_at of the take-over that stored assignee_key_id (see inbox.ts assigneeKeyId). */
  assignee_key_at?: Date | null;
  assignee_name: string | null;
  assigned_at?: Date | null;
  /** 092: raised by every change of who handles it or of the request's state (see assignmentOf). */
  assignment_rev?: number;
  /** The visitor's acknowledgement of the privacy notice (1.0.43): when, and which version. */
  privacy_ack_at?: Date | null;
  privacy_ack_version?: string | null;
  /** 056: the open request for a person was recorded outside the operator hours (null: within them, or none). */
  handoff_outside_at?: Date | null;
  /** 059: what the visitor left with the leave-a-contact form for the latest request (null: none). */
  handoff_contact?: HandoffContactLeft | null;
  /** 056: when the visitor was told the widget answers only in its languages. */
  language_note_at?: Date | null;
  /** 057: the latest request ended at the wait limit / was cancelled by the visitor, while equal to handoff_resolved_at. */
  handoff_expired_at?: Date | null;
  handoff_cancelled_at?: Date | null;
  /** 057: when the visitor stopped waiting for the latest request (see waitedSeconds); null while waiting or unknown. */
  handoff_wait_ended_at?: Date | null;
  /** When the wait ends if nobody joins (handoff_waits, read with waitExpiry); null: no limit. Absent where not read. */
  handoff_expires_at?: Date | null;
  /** 091: the request's group (null: the general queue), and when it last moved to another while a person had it. */
  team_id?: string | null;
  handoff_transferred_at?: Date | null;
  /** The group's id and name, where read with teamColumn (channelProvider reads it); absent where not read. */
  team?: { id: string; name: string } | null;
  /** 1.0.55: whether its group's history has any line (kept when the group is deleted). */
  team_history?: boolean;
  /** Its place in the list it was read from (see pageCursor); absent where not read in pages. */
  page_at?: string;
  created_at: Date;
  updated_at: Date;
}

export interface MessageRow {
  id: string;
  tenant_id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  status: Message["status"];
  feedback: "up" | "down" | null;
  suggestions: string[];
  tool_calls: { name: string; isError: boolean }[];
  author_name: string | null;
  attachments: Attachment[];
  /** The run that writes the answer (1.0.42; null on older rows and on replies by a person). */
  run_id?: string | null;
  /** Why the answer is made of quotes only (1.0.42); null for a normal answer. */
  answer_mode?: AnswerMode | null;
  /** The message offers the visitor a person (the yes/no card; handoff_proposals, 057, read with proposalMark). */
  handoff_proposed?: boolean | null;
  /** A person's reply sent by e-mail to the address the visitor left (message_authors.via, 101; read by listMessages). */
  via?: "email" | null;
  /** With `via`: the address it went to (only the console shows it, to those who reply to visitors). */
  via_address?: string | null;
  /** With `via`: 'sending' while the mail server has it, 'uncertain' when it did not confirm it (105); null once sent. */
  via_state?: string | null;
  /** Its place in the conversation, where read in pages (see pageCursor). */
  page_at?: string;
  /** The language the answer is written in (1.0.55; message_languages, 106, read with langMark); null for quotes, replies by a person and older rows. */
  lang?: string | null;
  created_at: Date;
}

/** Why an answer is made of quotes from the sources only. */
export type AnswerMode = NonNullable<Message["mode"]>;

export interface RunRow {
  id: string;
  tenant_id: string;
  conversation_id: string;
  widget_id: string;
  user_message_id: string;
  assistant_message_id: string | null;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  model_alias: string;
  assistant_version: number;
  created_at: Date;
}

export interface SourceRow {
  id: string;
  tenant_id: string;
  name: string;
  type: "url" | "sitemap" | "website" | "manual" | "answers" | "api" | "suggestions";
  /** What the source holds, in the admin's words (its vector is in source_description_embeddings). */
  description: string | null;
  url: string | null;
  access: string[];
  max_pages: number;
  sync_interval_hours: number | null;
  /** api sources: how the API is read; suggestions sources: how the feed is read (see feedSettingsOf). Header values are in secret_headers_enc. */
  config: ApiSourceSettings | null;
  /** api and suggestions sources: request headers, encrypted (never returned). */
  secret_headers_enc: string | null;
  /** api sources: what the last syncs left for the next one, and a list a sync refused (see apiSyncState.ts). */
  sync_state?: unknown;
  status: KnowledgeSource["status"];
  last_error: string | null;
  /** 1.0.52: why the last sync failed, as a code with its figures (SourceSyncError); null when it did not fail or could not be told. */
  last_error_code?: string | null;
  last_error_params?: unknown;
  /** The hash of the last_error the code was made for (syncErrorKey): a code left beside a later error is not shown. */
  last_error_code_for?: string | null;
  last_ingested_at: Date | null;
  /** 1.0.43: the first failed read since the last good one; null while reads do not fail. */
  failing_since: Date | null;
  /** 064: how many times it was saved (1.0.52). Absent on rows built by older code (= 0). */
  revision?: number;
  /** 113 (1.0.59): folders of the site that syncs do not read. Absent on rows built by older code (= none). */
  left_out_folders?: string[];
  created_at: Date;
  document_count?: number;
  /** Its documents out of the answers (1.0.59), with the list of sources and one source. */
  left_out_count?: number;
  /** Whether an assistant uses it (1.0.59), with the list of sources and one source. */
  in_use?: boolean;
}

// ---------------------------------------------------------------------------
// Mappers (row -> wire)
// ---------------------------------------------------------------------------

export const toAssistant = (r: AssistantRow): Assistant => ({
  id: r.id,
  name: r.name,
  instructions: r.instructions,
  modelAlias: r.model_alias,
  greeting: r.greeting,
  suggestions: r.suggestions,
  placeholder: r.placeholder,
  disclaimer: r.disclaimer,
  sourceIds: r.source_ids,
  groundedOnly: r.grounded_only,
  actionIds: r.action_ids,
  mcpServerIds: r.mcp_server_ids,
  handoff: handoffOf(r.handoff),
  followUps: r.follow_ups,
  queryRewrite: r.query_rewrite,
  agenticSearch: r.agentic_search,
  clientTools: r.client_tools,
  redactPii: r.redact_pii,
  guardrails: guardrailsOf(r),
  memory: r.memory,
  playbookIds: r.playbook_ids ?? [],
  style: styleOf(r),
  texts: assistantTextsOf(r),
  mainLanguage: mainLanguageOf(r),
  suggestionSources: suggestionSourcesOf(r),
  officialSources: officialSourcesOf(r),
  lawSources: lawSourcesOf(r),
  templateId: r.template_id ?? null,
  version: r.version,
  revision: r.version,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

/** The pause as the admin API shows it (and the readiness check reads it). */
export function pausedOf(r: WidgetRow): Widget["paused"] {
  const p = pauseOf(r);
  return p && { ...p, at: iso(p.at) };
}

/**
 * The saved theme with how an empty chat starts (1.0.50): `welcomeStyle` as saved; absent (saved before 1.0.50, or
 * without it), `hero` for a widget with a welcome picture, so it keeps the start screen with its picture, else `bubble`,
 * the new default. Where the AI notice shows (1.0.56): absent (saved before it), `always`, under the input box, where that
 * widget has always shown it. The one place for both: the admin API (the console) and the public config (the widget) serve them.
 */
export function themeOf(r: Pick<WidgetRow, "theme">): Widget["theme"] {
  const t = r.theme;
  return { ...t, welcomeStyle: t.welcomeStyle ?? (t.welcomeImageUrl ? "hero" : "bubble"), aiNotice: t.aiNotice ?? "always" };
}

/** `key` reads the identity secret, to say when it cannot be read. */
export const toWidget = (r: WidgetRow, key: Buffer): Widget => ({
  id: r.id,
  kind: r.kind ?? "website",
  assistantId: r.assistant_id,
  name: r.name,
  allowedOrigins: r.allowed_origins,
  theme: themeOf(r),
  defaultLocale: widgetLocaleOf(r),
  features: {
    ...r.features,
    voice: r.features.voice ?? false,
    attachments: r.features.attachments ?? false,
    attachmentsToPerson: r.features.attachmentsToPerson === true,
    helpCenter: r.features.helpCenter ?? false,
    contactForm: r.features.contactForm === true,
  },
  dailyTokenBudget: r.daily_token_budget,
  access: r.access,
  signInUrl: r.sign_in_url,
  signInMessage: r.sign_in_message,
  texts: widgetTextsOf(r),
  answerLanguages: answerLanguagesOf(r),
  identitySecretUnreadable: isUnreadable(key, r.identity_secret),
  paused: pausedOf(r),
  revision: r.revision ?? 0,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

/** An assistant's handoff settings with the defaults of what it does not hold (saved before 1.0.47, or by older clients). */
export function handoffOf(h: HandoffConfig): Assistant["handoff"] {
  return {
    ...h,
    agentName: h.agentName ?? null,
    messages: h.messages ?? {},
    confirm: h.confirm ?? true,
    waitMinutes: h.waitMinutes ?? DEFAULT_HANDOFF_WAIT_MINUTES,
    afterWait: h.afterWait ?? "contacts",
    phone: h.phone ?? null,
    email: h.email ?? null,
    urlLabel: h.urlLabel ?? null,
    teamIds: h.teamIds ?? null,
  };
}

type EndedFields = "mode" | "handoff_at" | "handoff_resolved_at" | "handoff_released_at" | "handoff_expired_at" | "handoff_cancelled_at";
type AskedFields = "handoff_at" | "handoff_asked_at" | "handoff_notified_at";

/**
 * When the visitor's latest wait for a person started (1.0.47): the request, or asking again after a hand-back (then
 * handoff_at keeps the hand-back time, the place in the inbox). The limit counts from it. A request recorded by an older
 * version has no time of its own, or one older than the request: then its handoff_at. null when nobody asked (a person
 * joined unasked).
 */
export function askedAt(r: Pick<ConversationRow, AskedFields>): Date | null {
  if (!r.handoff_at) return null;
  if (r.handoff_asked_at && r.handoff_asked_at >= r.handoff_at) return r.handoff_asked_at;
  return r.handoff_notified_at ? r.handoff_at : null;
}

/**
 * How the latest request for a person ended, while the assistant answers: closed by the team, handed back by the
 * team, ended at the wait limit, or cancelled by the visitor (the last two close it, at the same time).
 */
export function handoffEnded(r: Pick<ConversationRow, EndedFields>): "resolved" | "released" | "expired" | "cancelled" | null {
  if (r.mode === "human" || !r.handoff_at) return null;
  if (r.handoff_resolved_at) {
    const closed = r.handoff_resolved_at.getTime();
    if (r.handoff_expired_at?.getTime() === closed) return "expired";
    if (r.handoff_cancelled_at?.getTime() === closed) return "cancelled";
    return "resolved";
  }
  // Only a hand-back after the request counts (older releases do not clear it on a new request).
  return r.handoff_released_at && r.handoff_released_at >= r.handoff_at ? "released" : null;
}

/** Since when a request for a person has waited in the inbox: the last hand-back after it, else the request; null when not waiting. */
export function waitingSince(r: Pick<ConversationRow, "mode" | "handoff_at" | "handoff_resolved_at" | "handoff_released_at">): Date | null {
  if (r.mode === "human" || !r.handoff_at || r.handoff_resolved_at) return null;
  return r.handoff_released_at && r.handoff_released_at >= r.handoff_at ? r.handoff_released_at : r.handoff_at;
}

/**
 * Since when the visitor waits for a person, as the visitor sees it (from when they asked, also after a hand-back):
 * null once the team closed or handed it back, or someone joined.
 */
export function visitorWaitingSince(r: Pick<ConversationRow, EndedFields | AskedFields>): Date | null {
  return r.mode === "human" || handoffEnded(r) !== null ? null : (askedAt(r) ?? waitingSince(r));
}

/** When the latest request ended as handoffEnded says: closed (also at the limit or cancelled), or handed back. */
export function handoffEndedAt(r: Pick<ConversationRow, EndedFields>): Date | null {
  const ended = handoffEnded(r);
  return ended === null ? null : ended === "released" ? r.handoff_released_at! : r.handoff_resolved_at!;
}

/**
 * SQL on a conversations row: in the Inbox's «Waiting» list (asked for, not closed, nobody on it), also after a hand-back
 * while the visitor talks to the assistant again. The list, its counts and the operators' alerts read it from here.
 */
export const INBOX_WAITING = "handoff_at IS NOT NULL AND handoff_resolved_at IS NULL AND mode = 'assistant'";

/** SQL on a conversations row, before an UPDATE changes it: the visitor waits for a person (as visitorWaitingSince). */
export const VISITOR_WAITING =
  "mode = 'assistant' AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL AND (handoff_released_at IS NULL OR handoff_released_at < handoff_at)";

/** Whole seconds from `from` to `to`, never below 0: how long a visitor waited (the webhooks' `waitedSeconds`). */
export const secondsBetween = (from: Date, to: Date): number => Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));

/**
 * How long the visitor waited for the latest request that ended (a person joined, it ended at the limit, was cancelled,
 * closed or handed back), from when they asked (askedAt): the `waitedSeconds` of the webhooks. null while waiting,
 * without a request, and for a request whose wait ended before 1.0.47 (not recorded then).
 */
export function waitedSeconds(r: Pick<ConversationRow, EndedFields | AskedFields | "handoff_wait_ended_at">): number | null {
  const ended = r.handoff_wait_ended_at;
  const asked = askedAt(r);
  if (!ended || !asked || ended < asked || visitorWaitingSince(r)) return null;
  return secondsBetween(asked, ended);
}

/** SQL: whether the message `table` names (an alias or the table) offers the visitor a person, as handoff_proposed. */
export const proposalMark = (sql: Tx, table = "messages") =>
  sql.unsafe(`EXISTS (SELECT 1 FROM handoff_proposals p WHERE p.message_id = ${table}.id) AS handoff_proposed`);

/** SQL: the language the message `table` names (an alias or the table) is written in, as lang (null: none stored). */
export const langMark = (sql: Tx, table = "messages") =>
  sql.unsafe(`(SELECT l.lang FROM message_languages l WHERE l.message_id = ${table}.id) AS lang`);

/**
 * SQL: the wait limit of the conversation `table` names (an alias or the table), as handoff_expires_at. Only the wait
 * of its current request counts: a row left for an earlier one (closed by a 1.0.46 server during a rolling update,
 * which knows nothing of handoff_waits) is no limit of a later request, as the expiry round sees it.
 */
export const waitExpiry = (sql: Tx, table = "conversations") =>
  sql.unsafe(
    `(SELECT w.expires_at FROM handoff_waits w WHERE w.conversation_id = ${table}.id AND w.requested_at = ${table}.handoff_at) AS handoff_expires_at`,
  );

export const toConversation = (r: ConversationRow): Conversation => ({
  id: r.id,
  title: r.title,
  handoffRequestedAt: isoOrNull(r.handoff_at),
  handoffEnded: handoffEnded(r),
  handoffWaitingSince: isoOrNull(visitorWaitingSince(r)),
  handoffExpiresAt: visitorWaitingSince(r) ? isoOrNull(r.handoff_expires_at ?? null) : null,
  handoffAskedAt: isoOrNull(askedAt(r)),
  handoffEndedAt: isoOrNull(handoffEndedAt(r)),
  // Whether the open request has a contact (1.0.54): only that, never the contact.
  ...(visitorWaitingSince(r) && r.handoff_contact ? { handoffContactLeft: true } : {}),
  // The group the visitor waits for (1.0.56), only where its name was read; and when it was moved there (1.0.55).
  ...(visitorWaitingSince(r) && r.team !== undefined ? { handoffTeam: r.team?.name ?? null } : {}),
  ...(visitorWaitingSince(r) && r.handoff_transferred_at && r.team !== undefined ? { handoffTransfer: { at: iso(r.handoff_transferred_at), team: r.team?.name ?? null } } : {}),
  mode: r.mode ?? "assistant",
  agentName: r.mode === "human" ? (r.assignee_name ?? null) : null,
  privacyAcknowledgedAt: isoOrNull(r.privacy_ack_at ?? null),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  conversationId: r.conversation_id,
  role: r.role,
  content: r.content,
  citations: r.citations,
  status: r.status,
  feedback: r.feedback,
  ...(r.role === "assistant" ? { suggestions: r.suggestions ?? [], author: r.author_name ? { type: "human" as const, name: r.author_name } : null } : {}),
  // Names as served (1.0.50), also for files stored before: no direction marks, the extension of the stored type.
  ...(r.role === "user" && r.attachments?.length ? { attachments: r.attachments.map((a) => ({ ...a, name: storedName(a.name, a.mediaType) })) } : {}),
  ...(r.role === "assistant" && r.answer_mode ? { mode: r.answer_mode } : {}),
  ...(r.role === "assistant" && r.handoff_proposed ? { handoffProposed: true as const } : {}),
  ...(r.role === "assistant" && r.run_id ? { runId: r.run_id } : {}),
  ...(r.role === "assistant" && r.via === "email" ? { via: "email" as const } : {}),
  ...(r.role === "assistant" && r.lang ? { lang: r.lang } : {}),
  createdAt: iso(r.created_at),
});

/** A refused list with the addresses as this caller may see them. */
const shownList = (list: ShorterList | null, whole: boolean): ShorterList | null => (list?.oldUrl ? { ...list, oldUrl: shownAddress(list.oldUrl, whole) } : list);

/** `key` reads an api source's stored headers, to say when they cannot be read. */
/** `whole`: whether the caller may see the whole address (see sourceAddressWhole); otherwise only its origin. */
export const toSource = (r: SourceRow, key: Buffer, whole = true): KnowledgeSource => ({
  id: r.id,
  name: r.name,
  type: r.type,
  description: r.description ?? null,
  url: r.url === null ? null : shownAddress(r.url, whole),
  access: r.access,
  status: r.status,
  lastError: r.last_error,
  syncError: r.status === "failed" && r.last_error_code_for === syncErrorKey(r.last_error) ? storedSyncError(r.last_error_code, r.last_error_params, whole) : null,
  documentCount: Number(r.document_count ?? 0),
  maxPages: r.max_pages,
  syncIntervalHours: r.sync_interval_hours,
  config: r.type === "api" && r.config ? { ...r.config, headersUnreadable: isUnreadable(key, r.secret_headers_enc) } : null,
  feed: r.type === "suggestions" && r.config ? { ...feedSettingsOf(r)!, headersUnreadable: isUnreadable(key, r.secret_headers_enc) } : null,
  shorterList: shownList(refusedList(r), whole),
  acceptedRemoved: acceptedRemoved(r),
  syncNotes: syncNotes(r),
  leftOutFolders: r.left_out_folders ?? [],
  leftOutPages: Number(r.left_out_count ?? 0),
  ...(r.in_use === undefined ? {} : { inUse: r.in_use }),
  lastIngestedAt: isoOrNull(r.last_ingested_at),
  revision: r.revision ?? 0,
  createdAt: iso(r.created_at),
});

// ---------------------------------------------------------------------------
// Tenants and admin keys
// ---------------------------------------------------------------------------

/**
 * A tenant's operator hours (1.0.47): null = always open. A stored value that does not parse reads as null (always
 * open, as before 1.0.47), logged.
 */
export function operatorHoursOf(r: { id: string; operator_hours?: unknown }): OperatorHoursValue | null {
  if (r.operator_hours == null) return null;
  const parsed = OperatorHours.safeParse(r.operator_hours);
  if (!parsed.success) unreadable({ table: "tenants", id: r.id, column: "operator_hours" });
  return parsed.success ? parsed.data : null;
}

/** A tenant's operator hours (see operatorHoursOf); null for none, or no such tenant. */
export async function tenantOperatorHours(sql: Tx, tenantId: string): Promise<OperatorHoursValue | null> {
  const [t] = await sql<{ id: string; operator_hours: unknown }[]>`SELECT id, operator_hours FROM tenants WHERE id = ${tenantId}`;
  return t ? operatorHoursOf(t) : null;
}

/**
 * How recently a console session must have been used for its user to count as online (1.0.49). The console refreshes
 * `last_seen_at` at most once a minute on any request, and the Inbox asks every few seconds while it is open; signing
 * out deletes the session at once.
 */
export const ONLINE_WITHIN = "3 minutes";

/** The roles that answer in the Inbox (`conversations:reply`). */
export const REPLY_ROLES = Object.entries(ROLE_PERMISSIONS)
  .filter(([, p]) => p.includes("conversations:reply"))
  .map(([role]) => role);

/**
 * Whether someone who can answer in the Inbox (REPLY_ROLES) has the console open now: an enabled user with a session
 * used within ONLINE_WITHIN, not away (the Inbox's «Disponibile» switch, `away_since`, 1.0.55). Only whether: never who,
 * or how many. With `widgetId` (a group's request, 1.0.55): only someone who works on that site (eligible.ts).
 */
export async function operatorOnline(sql: Tx, tenantId: string, widgetId?: string | null): Promise<boolean> {
  const [r] = await sql<{ online: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM console_sessions s JOIN console_users u ON u.id = s.user_id JOIN tenants t ON t.id = u.tenant_id
      WHERE u.tenant_id = ${tenantId} AND ${widgetId ? eligible(sql, "u", widgetId) : sql`NOT u.disabled AND u.role = ANY(${REPLY_ROLES})`} AND u.away_since IS NULL
        AND s.expires_at > now() AND s.last_seen_at > now() - ${ONLINE_WITHIN}::interval AND (s.method = 'sso' OR t.local_passwords)
    ) AS online`;
  return r?.online ?? false;
}

/** Saves a tenant's operator hours, as parsed by OperatorHours (null = always open). False when there is no such tenant. */
export async function saveOperatorHours(sql: Tx, tenantId: string, hours: OperatorHoursValue | null): Promise<boolean> {
  const rows = await sql`UPDATE tenants SET operator_hours = ${hours === null ? null : sql.json(hours as never)} WHERE id = ${tenantId} RETURNING id`;
  return rows.length > 0;
}

export async function createTenant(sql: Tx, name: string): Promise<string> {
  const id = newId("ten");
  await sql`INSERT INTO tenants (id, name) VALUES (${id}, ${name})`;
  return id;
}

export async function insertAdminKey(
  sql: Tx,
  tenantId: string,
  name: string,
  hash: Buffer,
  prefix: string,
  scopes: string[] = ["admin"],
  access: string[] = ["public"],
) {
  const id = newId("key");
  await sql`INSERT INTO admin_keys (id, tenant_id, name, key_hash, prefix, scopes, access)
            VALUES (${id}, ${tenantId}, ${name}, ${hash}, ${prefix}, ${scopes}, ${access})`;
  return id;
}

export interface KeyRow {
  id: string;
  tenant_id: string;
  name: string;
  prefix: string;
  scopes: string[];
  access: string[];
  created_at: Date;
  last_used_at: Date | null;
  /** Status of the key's tenant: a suspended tenant's keys are refused. */
  tenant_status?: "active" | "suspended";
}

export async function findAdminKey(sql: Tx, hash: Buffer): Promise<KeyRow | null> {
  // last_used_at is refreshed at most once a minute to avoid a write per request.
  const rows = await sql<KeyRow[]>`
    SELECT k.id, k.tenant_id, k.name, k.prefix, k.scopes, k.access, k.created_at, k.last_used_at, t.status AS tenant_status
    FROM admin_keys k JOIN tenants t ON t.id = k.tenant_id
    WHERE k.key_hash = ${hash} AND k.revoked_at IS NULL`;
  const row = rows[0];
  if (row && (!row.last_used_at || Date.now() - row.last_used_at.getTime() > 60_000)) {
    await sql`UPDATE admin_keys SET last_used_at = now() WHERE id = ${row.id}`;
  }
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Assistants
// ---------------------------------------------------------------------------

export async function listAssistants(sql: Tx, tenantId: string): Promise<AssistantRow[]> {
  return sql<AssistantRow[]>`SELECT * FROM assistants WHERE tenant_id = ${tenantId} ORDER BY created_at`;
}

export async function getAssistant(sql: Tx, tenantId: string, id: string): Promise<AssistantRow | null> {
  const rows = await sql<AssistantRow[]>`SELECT * FROM assistants WHERE tenant_id = ${tenantId} AND id = ${id}`;
  return rows[0] ?? null;
}

/**
 * The assistant a site or channel has now. What a visitor is offered, reads and sends goes by it, as the widget's settings
 * and the answers do; the one a conversation started with (`assistant_id`) is for the team: lists, counts, drafts.
 */
export async function assistantOfWidget(sql: Tx, tenantId: string, widgetId: string): Promise<AssistantRow | null> {
  const rows = await sql<AssistantRow[]>`
    SELECT a.* FROM widgets w JOIN assistants a ON a.id = w.assistant_id AND a.tenant_id = w.tenant_id
    WHERE w.tenant_id = ${tenantId} AND w.id = ${widgetId}`;
  return rows[0] ?? null;
}

/** Who saved a configuration, and why (kept in the version history). */
export interface ChangeMeta {
  by?: string | null | undefined;
  note?: string | null | undefined;
}

/** The configurable part of an assistant (what the version history stores). */
export function assistantConfig(r: AssistantRow): AssistantConfig {
  // The template link is not configuration: restoring a version keeps it.
  const { id: _id, version: _v, revision: _r, createdAt: _c, updatedAt: _u, templateId: _t, ...config } = toAssistant(r);
  return config;
}

async function recordVersion(sql: Tx, r: AssistantRow, meta: ChangeMeta): Promise<void> {
  await sql`
    INSERT INTO assistant_versions (assistant_id, tenant_id, version, config, created_by, note)
    VALUES (${r.id}, ${r.tenant_id}, ${r.version}, ${sql.json(assistantConfig(r) as never)}, ${meta.by ?? null}, ${meta.note ?? null})
    ON CONFLICT DO NOTHING`;
}

/** The fields of `current` that `patch` leaves out (undefined), so an update keeps them. */
const kept = <T extends object, K extends keyof T>(patch: T, current: T, keys: K[]): Partial<Pick<T, K>> =>
  Object.fromEntries(keys.filter((k) => patch[k] === undefined && current[k] !== undefined).map((k) => [k, current[k]])) as Partial<Pick<T, K>>;

/** Built-in and template texts are stored in English: each visitor gets theirs (see localizedDefault). */
const storedHandoff = <H extends { message: string; teamIds?: string[] | null | undefined }>(h: H): H => ({
  ...h,
  message: storedText(h.message, "handoff"),
  ...(h.teamIds ? { teamIds: [...new Set(h.teamIds)] } : {}),
});
const storedGuardrails = (g: GuardrailConfig): GuardrailConfig => ({
  ...g,
  refusalMessage: storedText(g.refusalMessage, "guardrailRefusal"),
  supportMessage: storedText(g.supportMessage, "guardrailSupport"),
});

/** Whether an assistant has suggested questions to check (1.0.43): typed ones, a feed, or the most used verified answers. */
const suggestsAny = (r: AssistantRow) => {
  const from = suggestionSourcesOf(r);
  return r.suggestions.length > 0 || Object.values(r.texts ?? {}).some((v) => !!v?.suggestions?.length) || !!from.feedSourceId || from.verifiedAnswers;
};

/**
 * Handoff settings to save with only the groups still there (1.0.56): one deleted since they were read is left out. Held
 * until the save commits, so that a group deleted meanwhile is taken off afterwards (detachTeam); read before the
 * assistant's row is locked, in the order a deletion takes them.
 */
async function withGroupsThere<H extends { teamIds?: string[] | null | undefined }>(sql: Tx, tenantId: string, h: H): Promise<H> {
  if (!h.teamIds?.length) return h;
  const rows = await sql<{ id: string }[]>`SELECT id FROM teams WHERE tenant_id = ${tenantId} AND id = ANY(${h.teamIds}) ORDER BY id FOR KEY SHARE`;
  const there = new Set(rows.map((r) => r.id));
  return { ...h, teamIds: h.teamIds.filter((id) => there.has(id)) };
}

export async function createAssistant(sql: Tx, tenantId: string, given: AssistantInput, meta: ChangeMeta = {}): Promise<AssistantRow> {
  // A suggested name is checked and inserted under one lock per tenant: two setups at once never get the same one.
  if (given.nameIsSuggestion) {
    if (!("savepoint" in sql)) return (sql as Sql).begin((tx) => createAssistant(tx, tenantId, given, meta));
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`assistant-name:${tenantId}`}, 0))`;
    const taken = new Set((await sql<{ name: string }[]>`SELECT name FROM assistants WHERE tenant_id = ${tenantId}`).map((r) => r.name));
    given = { ...given, name: freeName(given.name, taken) };
  }
  const input = { ...given, handoff: storedHandoff(await withGroupsThere(sql, tenantId, given.handoff)), guardrails: storedGuardrails(given.guardrails) };
  const id = newId("ast");
  const rows = await sql<AssistantRow[]>`
    INSERT INTO assistants (id, tenant_id, name, instructions, model_alias, greeting, suggestions,
                            placeholder, disclaimer, source_ids, grounded_only, action_ids, mcp_server_ids, handoff,
                            follow_ups, query_rewrite, agentic_search, client_tools, redact_pii, guardrails, memory, playbook_ids, style,
                            texts, main_language, suggestion_sources, template_id, official_sources, law_sources)
    VALUES (${id}, ${tenantId}, ${input.name}, ${input.instructions}, ${input.modelAlias}, ${input.greeting},
            ${sql.json(input.suggestions)}, ${input.placeholder}, ${input.disclaimer},
            ${input.sourceIds}, ${input.groundedOnly}, ${input.actionIds}, ${input.mcpServerIds},
            ${sql.json(input.handoff as never)}, ${input.followUps}, ${input.queryRewrite}, ${input.agenticSearch},
            ${input.clientTools}, ${input.redactPii}, ${sql.json(input.guardrails as never)}, ${input.memory},
            ${input.playbookIds}, ${sql.json(input.style as never)}, ${sql.json(withoutEmpty(input.texts ?? {}) as never)}, ${input.mainLanguage ?? null},
            ${sql.json((input.suggestionSources ?? { feedSourceId: null, verifiedAnswers: false }) as never)}, ${input.templateId ?? null},
            ${sql.json((input.officialSources ?? DEFAULT_OFFICIAL_SOURCES) as never)}, ${sql.json((input.lawSources ?? DEFAULT_LAW_SOURCES) as never)})
    RETURNING *`;
  await recordVersion(sql, rows[0]!, meta);
  if (suggestsAny(rows[0]!)) await requestSuggestionCheck(sql, tenantId, id);
  return rows[0]!;
}

/** `name`, or when another has it the first free «name (n)», n from 2, as the console suggests; within 100 characters. */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    // Never half of a character such as an emoji: a lone surrogate is stored as U+FFFD, and the name would no longer match.
    let stem = name.slice(0, 100 - suffix.length);
    if (/[\uD800-\uDBFF]$/.test(stem)) stem = stem.slice(0, -1);
    const next = `${stem.trimEnd()}${suffix}`;
    if (!taken.has(next)) return next;
  }
}

export async function updateAssistant(
  sql: Tx,
  tenantId: string,
  id: string,
  patch: Partial<Omit<AssistantInput, "style">> & { style?: AnswerStyleUpdate; revision?: number | undefined },
  meta: ChangeMeta = {},
): Promise<AssistantRow | null> {
  // Read and write under a row lock, so a concurrent update cannot write back fields it read before this one. Not
  // FOR UPDATE: the key never changes, and a new conversation, which only needs the row to stay, does not wait.
  if (!("savepoint" in sql)) return (sql as Sql).begin((tx) => updateAssistant(tx, tenantId, id, patch, meta));
  if (patch.handoff) patch = { ...patch, handoff: await withGroupsThere(sql, tenantId, patch.handoff) };
  const [current] = await sql<AssistantRow[]>`SELECT * FROM assistants WHERE tenant_id = ${tenantId} AND id = ${id} FOR NO KEY UPDATE`;
  if (!current) return null;
  // An assistant's revision is its version, which every save raises.
  refuseOlderRevision("assistant", patch.revision, current.version);
  const next = {
    name: patch.name ?? current.name,
    instructions: patch.instructions ?? current.instructions,
    modelAlias: patch.modelAlias ?? current.model_alias,
    greeting: patch.greeting ?? current.greeting,
    suggestions: patch.suggestions ?? current.suggestions,
    placeholder: patch.placeholder !== undefined ? patch.placeholder : current.placeholder,
    disclaimer: patch.disclaimer !== undefined ? patch.disclaimer : current.disclaimer,
    sourceIds: patch.sourceIds ?? current.source_ids,
    groundedOnly: patch.groundedOnly ?? current.grounded_only,
    actionIds: patch.actionIds ?? current.action_ids,
    mcpServerIds: patch.mcpServerIds ?? current.mcp_server_ids,
    // A handoff without agentName, messages or the 1.0.47 fields (older clients) keeps the current ones.
    handoff: patch.handoff
      ? storedHandoff({
          ...patch.handoff,
          agentName: patch.handoff.agentName !== undefined ? patch.handoff.agentName : (current.handoff.agentName ?? null),
          messages: patch.handoff.messages ?? current.handoff.messages ?? {},
          ...kept(patch.handoff, current.handoff, ["confirm", "waitMinutes", "afterWait", "phone", "email", "urlLabel", "teamIds"]),
        })
      : current.handoff,
    followUps: patch.followUps ?? current.follow_ups,
    queryRewrite: patch.queryRewrite ?? current.query_rewrite,
    agenticSearch: patch.agenticSearch ?? current.agentic_search,
    clientTools: patch.clientTools ?? current.client_tools,
    redactPii: patch.redactPii ?? current.redact_pii,
    // A JSON setting sent replaces the saved one; omitted, it is written back as stored, like `texts` below. So a value
    // this release does not read whole (another version's, or one that does not parse, logged where it is read) is not
    // reset to its defaults by a save of something else.
    guardrails: patch.guardrails ? storedGuardrails(patch.guardrails) : (current.guardrails ?? {}),
    memory: patch.memory ?? current.memory,
    playbookIds: patch.playbookIds ?? current.playbook_ids,
    style: patch.style ? updatedStyle(patch.style, styleOf(current)) : (current.style ?? {}),
    // Sent: replaces the saved versions as a whole. Omitted (older clients): written back as stored, so a version
    // this release cannot read (a newer one's) is not lost.
    texts: patch.texts ? withoutEmpty(patch.texts) : (current.texts ?? {}),
    mainLanguage: patch.mainLanguage !== undefined ? patch.mainLanguage : mainLanguageOf(current),
    suggestionSources: patch.suggestionSources ?? current.suggestion_sources ?? {},
    officialSources: patch.officialSources ?? current.official_sources ?? null,
    lawSources: patch.lawSources ?? current.law_sources ?? null,
    templateId: patch.templateId !== undefined ? patch.templateId : (current.template_id ?? null),
  };
  const rows = await sql<AssistantRow[]>`
    UPDATE assistants SET
      name = ${next.name}, instructions = ${next.instructions}, model_alias = ${next.modelAlias},
      greeting = ${next.greeting}, suggestions = ${sql.json(next.suggestions)},
      placeholder = ${next.placeholder}, disclaimer = ${next.disclaimer},
      source_ids = ${next.sourceIds}, grounded_only = ${next.groundedOnly},
      action_ids = ${next.actionIds}, mcp_server_ids = ${next.mcpServerIds}, handoff = ${sql.json(next.handoff as never)},
      follow_ups = ${next.followUps}, query_rewrite = ${next.queryRewrite}, agentic_search = ${next.agenticSearch},
      client_tools = ${next.clientTools}, redact_pii = ${next.redactPii}, guardrails = ${sql.json(next.guardrails as never)}, memory = ${next.memory},
      playbook_ids = ${next.playbookIds}, style = ${sql.json(next.style as never)},
      texts = ${sql.json(next.texts as never)}, main_language = ${next.mainLanguage}, template_id = ${next.templateId},
      suggestion_sources = ${sql.json(next.suggestionSources as never)},
      official_sources = ${next.officialSources === null ? null : sql.json(next.officialSources as never)},
      law_sources = ${next.lawSources === null ? null : sql.json(next.lawSources as never)},
      version = version + 1, updated_at = now()
    WHERE tenant_id = ${tenantId} AND id = ${id}
    RETURNING *`;
  if (rows[0]) await recordVersion(sql, rows[0], meta);
  // Results of the earlier sources, model, quotes floor or blocked terms no longer count.
  if (rows[0] && resultFields(rows[0]) !== resultFields(current)) await forgetChecks(sql, tenantId, id);
  // What its suggested questions' answers depend on changed: they are checked again (also to clear what it no longer suggests).
  if (rows[0] && (suggestsAny(rows[0]) || suggestsAny(current)) && checkedFields(rows[0]) !== checkedFields(current)) await requestSuggestionCheck(sql, tenantId, id);
  return rows[0] ?? null;
}

/** Run `fn` in a transaction: the caller's, or a new one. */
export const inTransaction = <T>(sql: Tx, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  "savepoint" in sql ? fn(sql) : ((sql as Sql).begin((tx) => fn(tx)) as Promise<T>);

/** Assistant fields that list sources, actions, MCP servers or playbooks. */
export type AssistantLinks = "source_ids" | "action_ids" | "mcp_server_ids" | "playbook_ids";

/**
 * Take a deleted item off the assistants that use it, each change saved as a new version (who
 * deleted it, and a note), in the caller's transaction.
 */
export async function detachFromAssistants(sql: Tx, tenantId: string, field: AssistantLinks, id: string, meta: ChangeMeta): Promise<void> {
  const rows = await sql<AssistantRow[]>`
    UPDATE assistants SET ${sql(field)} = array_remove(${sql(field)}, ${id}), version = version + 1, updated_at = now()
    WHERE tenant_id = ${tenantId} AND ${id} = ANY(${sql(field)})
    RETURNING *`;
  // In one order, as everywhere a transaction asks for checks of several assistants.
  for (const r of rows.sort((x, y) => (x.id < y.id ? -1 : 1))) {
    await recordVersion(sql, r, meta);
    if (field !== "source_ids") continue;
    await forgetChecks(sql, tenantId, r.id);
    if (suggestsAny(r)) await requestSuggestionCheck(sql, tenantId, r.id);
  }
}

/** Take a deleted feed off the assistants that show it, each a new version. */
async function detachFeed(sql: Tx, tenantId: string, sourceId: string, meta: ChangeMeta): Promise<void> {
  const rows = await sql<AssistantRow[]>`
    UPDATE assistants SET suggestion_sources = jsonb_set(suggestion_sources, '{feedSourceId}', 'null'), version = version + 1, updated_at = now()
    WHERE tenant_id = ${tenantId} AND suggestion_sources->>'feedSourceId' = ${sourceId}
    RETURNING *`;
  for (const r of rows.sort((x, y) => (x.id < y.id ? -1 : 1))) {
    await recordVersion(sql, r, meta);
    if (suggestsAny(r)) await requestSuggestionCheck(sql, tenantId, r.id);
  }
}

/**
 * Take a deleted group (1.0.56) off the assistants limited to some, each a new version. The last one gone leaves an empty
 * list (no group is offered), never null: every group would then be offered, also those the limit left out.
 */
export async function detachTeam(sql: Tx, tenantId: string, teamId: string, meta: ChangeMeta): Promise<void> {
  const rows = await sql<AssistantRow[]>`
    UPDATE assistants SET handoff = jsonb_set(handoff, '{teamIds}', (handoff->'teamIds') - ${teamId}::text), version = version + 1, updated_at = now()
    WHERE tenant_id = ${tenantId} AND jsonb_typeof(handoff->'teamIds') = 'array' AND handoff->'teamIds' ? ${teamId}::text
    RETURNING *`;
  for (const r of rows.sort((x, y) => (x.id < y.id ? -1 : 1))) await recordVersion(sql, r, meta);
}

/** Times a deletion is tried while the database stops it for others (retryDeletion). */
const DELETE_TRIES = 4;

/**
 * Runs `once`, a deletion in a transaction of its own. What is written at that moment in a conversation it takes with it
 * (an answer or a chat's text being stored, a visitor ending or keeping it) can deadlock with the cascade: Postgres stops
 * one side, and this is tried again, unless it is part of a wider transaction, which is over then.
 */
export async function retryDeletion<T>(sql: Tx, once: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await once();
    } catch (err) {
      if ((err as { code?: string }).code !== "40P01" || "savepoint" in sql || tries === DELETE_TRIES) throw err;
    }
  }
}

/** A deletion that takes conversations, or a source's pages, with it, however many, in one transaction. */
const deleteWithAll = (sql: Tx, remove: (tx: Tx) => Promise<boolean>): Promise<boolean> =>
  retryDeletion(sql, () =>
    inTransaction(sql, async (tx) => {
      await liftStatementLimit(tx);
      return remove(tx);
    }),
  );

export async function deleteAssistant(sql: Tx, tenantId: string, id: string): Promise<boolean> {
  // Its widgets go with it (foreign key): their readiness confirmations too, in the same transaction.
  return deleteWithAll(sql, async (tx) => {
    const rows = await tx`DELETE FROM assistants WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING id`;
    if (rows.length) await dropOrphanConfirmations(tx, tenantId);
    return rows.length > 0;
  });
}

/**
 * Readiness confirmations of widgets no longer there, after a delete in the same transaction: deleted after the
 * widgets, so that one confirmed meanwhile (confirmItem waits for the widget's row) goes too. `null`: of every
 * tenant, at start-up (db/startup.ts), for widgets that a version before 1.0.43 deleted after a rollback; none while
 * there is no widget at all, as in a restore that has loaded the confirmations and not yet the widgets. How many went.
 */
export async function dropOrphanConfirmations(tx: Tx, tenantId: string | null): Promise<number> {
  const scope = tenantId === null ? tx`AND EXISTS (SELECT 1 FROM widgets)` : tx`AND c.tenant_id = ${tenantId}`;
  const gone = await tx`DELETE FROM readiness_confirmations c WHERE c.widget_id <> '' ${scope}
    AND NOT EXISTS (SELECT 1 FROM widgets w WHERE w.tenant_id = c.tenant_id AND w.id = c.widget_id)`;
  return gone.count;
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

export async function listWidgets(sql: Tx, tenantId: string, kind?: "website" | "channel"): Promise<WidgetRow[]> {
  return sql<WidgetRow[]>`SELECT * FROM widgets WHERE tenant_id = ${tenantId} ${kind ? sql`AND kind = ${kind}` : sql``} ORDER BY created_at`;
}

/** Public lookup by id (widget ids are public identifiers). */
export async function getWidgetById(sql: Tx, id: string): Promise<WidgetRow | null> {
  // A suspended tenant's widgets behave as if they did not exist. A channel widget has no page: the public widget API
  // does not know it (channels/store.ts reads it for the provider's calls).
  const rows = await sql<WidgetRow[]>`
    SELECT w.* FROM widgets w JOIN tenants t ON t.id = w.tenant_id WHERE w.id = ${id} AND t.status = 'active' AND w.kind = 'website'`;
  return rows[0] ?? null;
}

export async function getWidget(sql: Tx, tenantId: string, id: string): Promise<WidgetRow | null> {
  const rows = await sql<WidgetRow[]>`SELECT * FROM widgets WHERE tenant_id = ${tenantId} AND id = ${id}`;
  return rows[0] ?? null;
}

/**
 * A channel widget (1.0.52) starts paused, by `by`: its pause is the channel's switch, and a channel is off until
 * someone switches it on (resume) once it is connected. A new widget does not show the AI notice, only its AI tag
 * (`theme.aiNotice` off, 1.0.56), unless `input` says where: written with it, as an absent one means a widget of before.
 */
export async function createWidget(
  sql: Tx,
  tenantId: string,
  input: Omit<WidgetInput, "kind"> & { kind?: WidgetInput["kind"] | undefined },
  encryptedSecret: string,
  by: string | null = null,
): Promise<WidgetRow> {
  const id = newId("wgt");
  const answer = answerLanguageColumns(input.answerLanguages ?? DEFAULT_ANSWER_LANGUAGES);
  const channel = input.kind === "channel";
  const rows = await sql<WidgetRow[]>`
    INSERT INTO widgets (id, tenant_id, kind, assistant_id, name, allowed_origins, theme, default_locale,
                         features, daily_token_budget, identity_secret, access, sign_in_url, sign_in_message, texts,
                         answer_languages, source_language_note, paused_at, paused_by, pause_mode)
    VALUES (${id}, ${tenantId}, ${channel ? "channel" : "website"}, ${input.assistantId}, ${input.name}, ${input.allowedOrigins},
            ${sql.json({ ...input.theme, aiNotice: input.theme.aiNotice ?? "off" })}, ${input.defaultLocale}, ${sql.json(input.features)},
            ${input.dailyTokenBudget}, ${encryptedSecret}, ${input.access}, ${input.signInUrl}, ${input.signInMessage},
            ${sql.json(withoutEmpty(input.texts ?? {}) as never)}, ${answer.list}, ${answer.note},
            ${channel ? sql`now()` : null}, ${channel ? by : null}, ${channel ? "notice" : null})
    RETURNING *`;
  return rows[0]!;
}

/**
 * `check` sees the saved row under the lock, before anything is written: it throws to refuse the patch (checks that
 * need the saved values, such as answer languages against the widget's language).
 */
export async function updateWidget(
  sql: Tx,
  tenantId: string,
  id: string,
  patch: Partial<WidgetInput> & { revision?: number | undefined },
  check?: (saved: WidgetRow) => void,
): Promise<WidgetRow | null> {
  // Read and write under a row lock, so a concurrent update cannot write back fields it read before this one. NO KEY
  // UPDATE (the id never changes): new conversations of the widget, which lock it FOR KEY SHARE, need not wait.
  if (!("savepoint" in sql)) return (sql as Sql).begin((tx) => updateWidget(tx, tenantId, id, patch, check));
  const [c] = await sql<WidgetRow[]>`SELECT * FROM widgets WHERE tenant_id = ${tenantId} AND id = ${id} FOR NO KEY UPDATE`;
  if (!c) return null;
  refuseOlderRevision("widget", patch.revision, c.revision ?? 0);
  check?.(c);
  const answer = patch.answerLanguages ? answerLanguageColumns(patch.answerLanguages) : { list: c.answer_languages ?? null, note: c.source_language_note ?? false };
  // A theme sent without where the AI notice shows keeps the widget's (1.0.56): the client may not know the setting, and
  // absent it means a widget of before, with the notice under the input box.
  const aiNotice = patch.theme?.aiNotice ?? c.theme.aiNotice;
  const theme = patch.theme && aiNotice ? { ...patch.theme, aiNotice } : (patch.theme ?? c.theme);
  const rows = await sql<WidgetRow[]>`
    UPDATE widgets SET
      assistant_id = ${patch.assistantId ?? c.assistant_id},
      name = ${patch.name ?? c.name},
      allowed_origins = ${patch.allowedOrigins ?? c.allowed_origins},
      theme = ${sql.json(theme)},
      default_locale = ${patch.defaultLocale !== undefined ? patch.defaultLocale : c.default_locale},
      features = ${sql.json(patch.features ?? c.features)},
      daily_token_budget = ${patch.dailyTokenBudget !== undefined ? patch.dailyTokenBudget : c.daily_token_budget},
      access = ${patch.access ?? c.access},
      sign_in_url = ${patch.signInUrl !== undefined ? patch.signInUrl : c.sign_in_url},
      sign_in_message = ${patch.signInMessage !== undefined ? patch.signInMessage : c.sign_in_message},
      texts = ${sql.json((patch.texts ? withoutEmpty(patch.texts) : (c.texts ?? {})) as never)},
      answer_languages = ${answer.list},
      source_language_note = ${answer.note},
      revision = revision + 1,
      updated_at = now()
    WHERE tenant_id = ${tenantId} AND id = ${id}
    RETURNING *`;
  return rows[0] ?? null;
}

export async function setWidgetSecret(sql: Tx, tenantId: string, id: string, encrypted: string): Promise<boolean> {
  const rows = await sql`UPDATE widgets SET identity_secret = ${encrypted}, updated_at = now()
                         WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}

/**
 * Pauses a widget, or changes what visitors see while it is paused (since when and who paused it stay). Only its own
 * columns, not updated_at: a form open meanwhile is not "saved by someone else", and its save cannot undo the pause.
 * A new question reads the row FOR SHARE (routes/chat.ts), so once this has returned no question is taken.
 */
export async function pauseWidget(sql: Tx, tenantId: string, id: string, mode: PauseMode, by: string | null, whilePaused = false): Promise<WidgetRow | null> {
  // whilePaused: only a pause that still holds changes (null when the widget runs, as when it does not exist).
  const rows = await sql<WidgetRow[]>`
    UPDATE widgets SET paused_at = coalesce(paused_at, now()), paused_by = CASE WHEN paused_at IS NULL THEN ${by} ELSE paused_by END,
      pause_mode = ${mode}
    WHERE tenant_id = ${tenantId} AND id = ${id} ${whilePaused ? sql`AND paused_at IS NOT NULL` : sql``}
    RETURNING *`;
  return rows[0] ?? null;
}

/**
 * Whether a widget is paused now, read on the database: what a server instance has cached may be a few seconds old
 * (a resume on another instance, a pause behind a run's back).
 */
export async function widgetPausedNow(sql: Tx, tenantId: string, id: string): Promise<boolean> {
  const [w] = await sql<{ paused: boolean }[]>`SELECT paused_at IS NOT NULL AS paused FROM widgets WHERE tenant_id = ${tenantId} AND id = ${id}`;
  return w?.paused === true;
}

/** Ends a pause (nothing to do when it runs); as pauseWidget, updated_at stays. */
export async function resumeWidget(sql: Tx, tenantId: string, id: string): Promise<WidgetRow | null> {
  const rows = await sql<WidgetRow[]>`
    UPDATE widgets SET paused_at = NULL, paused_by = NULL, pause_mode = NULL
    WHERE tenant_id = ${tenantId} AND id = ${id}
    RETURNING *`;
  return rows[0] ?? null;
}

export async function deleteWidget(sql: Tx, tenantId: string, id: string): Promise<boolean> {
  // With its readiness confirmations, in the same transaction.
  return deleteWithAll(sql, async (tx) => {
    const rows = await tx`DELETE FROM widgets WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING id`;
    if (rows.length) await dropOrphanConfirmations(tx, tenantId);
    return rows.length > 0;
  });
}

// ---------------------------------------------------------------------------
// Conversations and messages
// ---------------------------------------------------------------------------

export interface Owner {
  tenantId: string;
  widgetId: string;
  subjectId: string;
}

/** The lock an owner's conversations are created and its id closed under (closeIdentity), until the transaction ends. */
const lockOwner = (tx: Tx, o: Owner) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`owner:${o.tenantId}:${o.widgetId}:${o.subjectId}`}, 0))`;
/** lockOwner, only when free now: true when this transaction holds it (also when it held it already). */
const tryLockOwner = async (tx: Tx, o: Owner): Promise<boolean> =>
  (await tx<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${`owner:${o.tenantId}:${o.widgetId}:${o.subjectId}`}, 0)) AS ok`)[0]!.ok;

/** The conversation an owner's id is closed to (closeIdentity; '' for none, endLater), whatever its state; ended by the database's clock. */
const closedTo = (tx: Tx, o: Owner) =>
  tx<{ conversation_id: string; until: Date; ended: boolean }[]>`
    SELECT conversation_id, until, (revoked_at IS NOT NULL OR until <= now()) AS ended FROM closed_identities
    WHERE tenant_id = ${o.tenantId} AND widget_id = ${o.widgetId} AND subject_id = ${o.subjectId}`;

/**
 * `privacyAckVersion`: the privacy notice the visitor acknowledged, recorded with the server's time (see lib/privacyAck.ts).
 * The only place a conversation is created (a test holds it so): an id closed to another conversation starts none
 * (409 `identity_closed`, closeIdentity).
 */
export async function createConversation(
  sql: Tx,
  owner: Owner & { assistantId: string; subjectKind: "anonymous" | "user" },
  title: string | null,
  privacyAckVersion: string | null = null,
): Promise<ConversationRow> {
  return inTransaction(sql, async (tx) => {
    await lockOwner(tx, owner);
    if ((await closedTo(tx, owner)).length) throw conflictBecause("this visitor id is kept for one conversation: start a new session without it", "identity_closed");
    const id = newId("conv");
    const rows = await tx<ConversationRow[]>`
      INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title, privacy_ack_at, privacy_ack_version)
      VALUES (${id}, ${owner.tenantId}, ${owner.assistantId}, ${owner.widgetId}, ${owner.subjectId},
              ${owner.subjectKind}, ${title}, ${privacyAckVersion ? tx`now()` : null}, ${privacyAckVersion})
      RETURNING *`;
    return rows[0]!;
  });
}

/**
 * Closes an anonymous visitor id of a widget to its conversation `id` (1.0.55, migration 093), for `days` from now: the
 * id starts no other conversation (createConversation) and reads no other (getOwnedConversation, listOwnedConversations).
 * Only while the id owns exactly that conversation, every row counted whatever its state, under the lock creation takes
 * and with the row locked (an erasure running now is waited for: no closure is made after it). Never lifted. Again for
 * the same conversation: its end as set then. Null: the id owns another conversation too, or is closed to another one.
 */
export async function closeIdentity(sql: Tx, owner: Owner, id: string, days: number): Promise<Date | null> {
  return inTransaction(sql, async (tx) => {
    await lockOwner(tx, owner);
    const [closed] = await closedTo(tx, owner);
    if (closed) return closed.conversation_id === id && !closed.ended ? closed.until : null;
    const own = await tx<{ id: string }[]>`
      SELECT id FROM conversations
      WHERE tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId} AND subject_id = ${owner.subjectId}
      ORDER BY id LIMIT 2 FOR NO KEY UPDATE`;
    if (own.length !== 1 || own[0]!.id !== id) return null;
    const [row] = await tx<{ until: Date }[]>`
      INSERT INTO closed_identities (tenant_id, widget_id, subject_id, conversation_id, until)
      VALUES (${owner.tenantId}, ${owner.widgetId}, ${owner.subjectId}, ${id}, now() + make_interval(days => ${days}))
      RETURNING until`;
    return row!.until;
  });
}

/**
 * The conversation an owner's id is closed to ('' for none: endLater), or null; `until`: the end of its days; ended:
 * past them, or ended by the visitor (revokeIdentity). An ended id gets no session and its sessions are refused (sessionAuth, event streams).
 */
export async function identityClosure(sql: Tx, owner: Owner): Promise<{ conversationId: string; until: Date; ended: boolean } | null> {
  const [closed] = await closedTo(sql, owner);
  return closed ? { conversationId: closed.conversation_id, until: closed.until, ended: closed.ended } : null;
}

/**
 * A request for a person waits in the inbox, or a person answers, in conversation `id` of the owner's id, or one was asked
 * for in another of its conversations, whichever tab asked: the reply is read with that id, so it does not end at once
 * (endLater). Asked first, under the owner's lock: the rows are locked, in one order, so a request being recorded now is
 * waited for and counted, and what is read next is as an erasure or retention running now leaves it.
 */
const personAsked = async (tx: Tx, o: Owner, id: string): Promise<boolean> =>
  (
    await tx<Pick<ConversationRow, "id" | "mode" | "handoff_at" | "handoff_resolved_at" | "handoff_released_at">[]>`
      SELECT id, mode, handoff_at, handoff_resolved_at, handoff_released_at FROM conversations
      WHERE tenant_id = ${o.tenantId} AND widget_id = ${o.widgetId} AND subject_id = ${o.subjectId}
      ORDER BY id FOR NO KEY UPDATE`
  ).some((r) => r.mode === "human" || (r.id === id ? waitingSince(r) : r.handoff_at) !== null);

/**
 * The visitor gave the id up with conversation `id` while a person is asked for (personAsked): it ends in `days` days,
 * closed to the conversation until then as closeIdentity does it. With other conversations it is closed to none ('') and
 * reads them all until that end, as the reply may come to another; it starts none either way. A closure it has holds.
 */
const endLater = (tx: Tx, o: Owner, id: string, days: number) => tx`
  INSERT INTO closed_identities (tenant_id, widget_id, subject_id, conversation_id, until)
  SELECT ${o.tenantId}, ${o.widgetId}, ${o.subjectId}, CASE WHEN count(*) = 1 THEN ${id} ELSE '' END, now() + make_interval(days => ${days})
  FROM conversations WHERE tenant_id = ${o.tenantId} AND widget_id = ${o.widgetId} AND subject_id = ${o.subjectId}
  ON CONFLICT (tenant_id, widget_id, subject_id) DO NOTHING`;

/**
 * The visitor ended their anonymous id with conversation `id`: deleted it from the device, or chose not to keep it.
 * Ended from now on, closed or not: under the lock creation and closing take, a closure is marked ended, and an id
 * never closed gets an ended one. Never lifted: the id gets no session, and the sessions it has are refused. Its links
 * to and from other ids go (visitor_links), and none is made again (linkVisitor). False while a person is asked for
 * (personAsked): it ends in `days` days, the widget's, or when its closure says (endLater).
 */
export async function revokeIdentity(sql: Tx, owner: Owner, id: string, days: number): Promise<boolean> {
  return inTransaction(sql, async (tx) => {
    await lockOwner(tx, owner);
    if ((await personAsked(tx, owner, id)) && !(await closedTo(tx, owner))[0]?.ended) {
      await endLater(tx, owner, id, days);
      return false;
    }
    // Erased meanwhile: no record of the id is made again.
    await tx`
      INSERT INTO closed_identities (tenant_id, widget_id, subject_id, conversation_id, until, revoked_at)
      SELECT ${owner.tenantId}, ${owner.widgetId}, ${owner.subjectId}, ${id}, now(), now()
      WHERE EXISTS (SELECT 1 FROM conversations WHERE tenant_id = ${owner.tenantId} AND (id = ${id} OR (widget_id = ${owner.widgetId} AND subject_id = ${owner.subjectId})))
      ON CONFLICT (tenant_id, widget_id, subject_id) DO UPDATE SET revoked_at = coalesce(closed_identities.revoked_at, now())`;
    await tx`
      DELETE FROM visitor_links WHERE tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId}
        AND (subject_id = ${owner.subjectId} OR root_subject_id = ${owner.subjectId})`;
    return true;
  });
}

/**
 * Conversation `id` goes on under a new anonymous id, `next`, and the id it had ends (1.0.56): the visitor keeps it on the
 * device no more, and the tab showing it goes on. Only while the id owns exactly that conversation (as closeIdentity
 * counts), and `next` was never used. A closure is not lifted by it: the new id is closed to the conversation too, until
 * the same end. Under the owner locks of both ids. The links that count one visitor once name the new id. Not while a
 * person is asked for (personAsked: the tab that asked follows the id it had, which ends later as revokeIdentity has it).
 * Null once moved; else why not.
 */
export async function moveIdentity(sql: Tx, owner: Owner, id: string, next: string, days: number): Promise<"other_conversations" | "request_waiting" | null> {
  return inTransaction(sql, async (tx) => {
    const to = { ...owner, subjectId: next };
    for (const o of [owner, to].sort((a, b) => (a.subjectId < b.subjectId ? -1 : 1))) await lockOwner(tx, o);
    const owned = (o: Owner) =>
      tx<{ id: string }[]>`
        SELECT id FROM conversations
        WHERE tenant_id = ${o.tenantId} AND widget_id = ${o.widgetId} AND subject_id = ${o.subjectId}
        LIMIT 2`;
    const asked = await personAsked(tx, owner, id);
    const own = await owned(owner);
    if (own.length !== 1 || own[0]!.id !== id || (await closedTo(tx, owner))[0]?.ended) return "other_conversations";
    if ((await owned(to)).length || (await closedTo(tx, to)).length) return "other_conversations";
    if ((await tx`SELECT 1 FROM visitor_links WHERE tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId} AND ${next} IN (subject_id, root_subject_id)`).length) return "other_conversations";
    if (asked) {
      await endLater(tx, owner, id, days);
      return "request_waiting";
    }
    await tx`UPDATE conversations SET subject_id = ${next} WHERE id = ${id} AND tenant_id = ${owner.tenantId}`;
    // Closed to none while it had others (endLater): to this one now, so that the id still finds it (ofSubject).
    await tx`
      UPDATE closed_identities SET conversation_id = ${id}
      WHERE tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId} AND subject_id = ${owner.subjectId}`;
    await tx`
      INSERT INTO closed_identities (tenant_id, widget_id, subject_id, conversation_id, until)
      SELECT tenant_id, widget_id, ${next}, conversation_id, until FROM closed_identities
      WHERE tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId} AND subject_id = ${owner.subjectId}`;
    await tx`
      UPDATE visitor_links SET subject_id = CASE WHEN subject_id = ${owner.subjectId} THEN ${next} ELSE subject_id END,
        root_subject_id = CASE WHEN root_subject_id = ${owner.subjectId} THEN ${next} ELSE root_subject_id END
      WHERE tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId}
        AND (subject_id = ${owner.subjectId} OR root_subject_id = ${owner.subjectId})`;
    await revokeIdentity(tx, owner, id, days);
    return null;
  });
}

/**
 * Anonymous id `owner.subjectId` follows `previous`, an earlier anonymous id of the same widget the visitor's tab held
 * (1.0.55, migration 100): it is linked to the first id of that chain, for counting visitors only (answersUsed.ts). The
 * first link of an id holds; an id is never linked to itself, and no ended id (revokeIdentity, or past its days) is
 * linked, linked to or linked through. Under the owner locks of all three, which revokeIdentity takes too: an end at the
 * same time either sees the link (and deletes it) or is seen here.
 */
export async function linkVisitor(sql: Tx, owner: Owner, previous: string): Promise<void> {
  if (previous === owner.subjectId) return;
  await inTransaction(sql, async (tx) => {
    const rootOf = async () =>
      (
        await tx<{ id: string }[]>`
          SELECT coalesce((SELECT root_subject_id FROM visitor_links
                           WHERE tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId} AND subject_id = ${previous}), ${previous}) AS id`
      )[0]!.id;
    // The root read under its lock: once all three are held, no link of `previous` is made or deleted but by this
    // transaction. Waited for in one order, so that two links taken at once never wait on each other.
    let root = await rootOf();
    for (const id of [...new Set([owner.subjectId, previous, root])].sort()) await lockOwner(tx, { ...owner, subjectId: id });
    for (let tries = 0; ; tries++) {
      const now = await rootOf();
      if (now === root) break;
      // The root moved before the locks: its lock is taken only when free, as waiting for it now, out of that order,
      // could deadlock with another link. Busy, or moved again and again: nothing is linked (links only count visitors).
      if (tries === 3 || !(await tryLockOwner(tx, { ...owner, subjectId: now }))) return;
      root = now;
    }
    await tx`
      INSERT INTO visitor_links (tenant_id, widget_id, subject_id, root_subject_id)
      SELECT ${owner.tenantId}, ${owner.widgetId}, ${owner.subjectId}, ${root}
      WHERE ${root}::text <> ${owner.subjectId}
        AND NOT EXISTS (SELECT 1 FROM closed_identities ci
                        WHERE ci.tenant_id = ${owner.tenantId} AND ci.widget_id = ${owner.widgetId}
                          AND ci.subject_id IN (${owner.subjectId}, ${previous}, ${root}) AND (ci.revoked_at IS NOT NULL OR ci.until <= now()))
      ON CONFLICT (tenant_id, widget_id, subject_id) DO NOTHING`;
  });
}

/**
 * Another conversation than the one the owner's id is closed to (closeIdentity; '': none, endLater) is none of its own. `conv`: the
 * conversation's id column in the query (a run's read joins its conversation as `cv`).
 */
export const notClosedAway = (sql: Tx, owner: Owner, conv = sql`conversations.id`) => sql`
  AND NOT EXISTS (SELECT 1 FROM closed_identities ci
                  WHERE ci.tenant_id = ${owner.tenantId} AND ci.widget_id = ${owner.widgetId}
                    AND ci.subject_id = ${owner.subjectId} AND ci.conversation_id NOT IN (${conv}, ''))`;

/**
 * The conversations of a subject (a data access or erasure request names it): also one that has gone on under a new
 * anonymous id since (moveIdentity), so an id noted earlier still finds it.
 */
export const ofSubject = (sql: Tx, tenantId: string, subjectId: string) => sql`
  (subject_id = ${subjectId} OR id IN (SELECT conversation_id FROM closed_identities WHERE tenant_id = ${tenantId} AND subject_id = ${subjectId}))`;

/** Only the owning subject (same tenant + widget + subject) can see a conversation. */
export async function getOwnedConversation(sql: Tx, owner: Owner, id: string): Promise<ConversationRow | null> {
  const rows = await sql<ConversationRow[]>`
    SELECT *, ${waitExpiry(sql)}, ${sql.unsafe(teamColumn("conversations"))} FROM conversations
    WHERE id = ${id} AND tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId}
      AND subject_id = ${owner.subjectId} AND deleted_at IS NULL ${notClosedAway(sql, owner)}`;
  return rows[0] ?? null;
}

/**
 * Where a page of a list ended: the time and the id of its last row. The next page is found from the cursor alone, so it
 * comes also when that row was deleted or changed meanwhile. The time is in microseconds, as the database keeps it (a Date
 * has milliseconds).
 */
const PAGE_CURSOR = /^(\d{1,16})\.(.+)$/;

/** SQL: a row's place in a list ordered by `time`, read with it as page_at. */
const pageAt = (sql: Tx, time: string) => sql.unsafe(`(extract(epoch FROM ${time}) * 1000000)::bigint::text AS page_at`);

/** The cursor of the page that ended with `row`. */
export const pageCursor = (row: { id: string; page_at?: string }): string => `${row.page_at}.${row.id}`;

/** The same for a list ordered by a text, then by id: the cursor of the page that ended with `row`, `text` as the database orders it. */
export const textCursor = (row: { id: string; text: string }): string => pageCursor({ id: row.id, page_at: Buffer.from(row.text).toString("base64url") });

/** What a cursor of textCursor stands for; null for anything else. */
export function textPlace(cursor: string): { text: string; id: string } | null {
  const [, text, id] = /^([\w-]*)\.([\w-]+)$/.exec(cursor) ?? [];
  if (text === undefined || !id) return null;
  return { text: Buffer.from(text, "base64url").toString(), id };
}

/** SQL: the `(time, id)` a cursor stands for. One given before 1.0.59 is the row's id alone: `lookup` reads the row. */
const cursorPlace = (sql: Tx, cursor: string, lookup: () => ReturnType<typeof siteScope>) => {
  const [, time, id] = PAGE_CURSOR.exec(cursor) ?? [];
  return time && id ? sql`('epoch'::timestamptz + ${time}::bigint * interval '1 microsecond', ${id}::text)` : sql`(${lookup()})`;
};

export async function listOwnedConversations(
  sql: Tx,
  owner: Owner,
  limit: number,
  before: string | null,
): Promise<ConversationRow[]> {
  return sql<ConversationRow[]>`
    SELECT *, ${waitExpiry(sql)}, ${pageAt(sql, "updated_at")} FROM conversations
    WHERE tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId}
      AND subject_id = ${owner.subjectId} AND deleted_at IS NULL ${notClosedAway(sql, owner)}
      ${before ? sql`AND (updated_at, id) < ${cursorPlace(sql, before, () => sql`SELECT updated_at, id FROM conversations WHERE id = ${before} AND tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId} AND subject_id = ${owner.subjectId}`)}` : sql``}
    ORDER BY updated_at DESC, id DESC
    LIMIT ${limit}`;
}

/** What a deletion returns for the inbox's streams (runs/events.ts conversationsGone). */
export const GONE_COLUMNS = (sql: Tx) => sql`id, tenant_id, widget_id, handoff_at IS NOT NULL AS request`;
export interface GoneRow {
  id: string;
  tenant_id: string;
  widget_id: string;
  request: boolean;
}
export const goneRows = (rows: readonly GoneRow[]): GoneConversation[] =>
  rows.map((r) => ({ id: r.id, tenantId: r.tenant_id, widgetId: r.widget_id, request: r.request }));

/** Visitors' deletions are permanent (messages, runs and events cascade). What was deleted, or null when nothing was. */
export async function deleteOwnedConversation(sql: Tx, owner: Owner, id: string): Promise<GoneConversation | null> {
  return retryDeletion(sql, () =>
    inTransaction(sql, async (tx) => {
      await liftStatementLimit(tx);
      const rows = await tx<GoneRow[]>`
        DELETE FROM conversations
        WHERE id = ${id} AND tenant_id = ${owner.tenantId} AND widget_id = ${owner.widgetId}
          AND subject_id = ${owner.subjectId}
        RETURNING ${GONE_COLUMNS(tx)}`;
      return goneRows(rows)[0] ?? null;
    }),
  );
}

export async function listMessages(
  sql: Tx,
  tenantId: string,
  conversationId: string,
  limit: number,
  before: string | null,
): Promise<MessageRow[]> {
  // newest first for paging, returned oldest-first to the caller
  const rows = await sql<MessageRow[]>`
    SELECT *, ${proposalMark(sql)}, (SELECT a.via FROM message_authors a WHERE a.message_id = messages.id) AS via,
      (SELECT a.via_address FROM message_authors a WHERE a.message_id = messages.id) AS via_address,
      (SELECT a.via_state FROM message_authors a WHERE a.message_id = messages.id) AS via_state, ${langMark(sql)}, ${pageAt(sql, "created_at")} FROM messages
    WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId}
      ${before ? sql`AND (created_at, id) < ${cursorPlace(sql, before, () => sql`SELECT created_at, id FROM messages WHERE id = ${before} AND tenant_id = ${tenantId} AND conversation_id = ${conversationId}`)}` : sql``}
    ORDER BY created_at DESC, id DESC
    LIMIT ${limit}`;
  return rows.reverse();
}

export async function getMessage(sql: Tx, tenantId: string, id: string): Promise<MessageRow | null> {
  const rows = await sql<MessageRow[]>`SELECT *, ${proposalMark(sql)}, ${langMark(sql)} FROM messages WHERE tenant_id = ${tenantId} AND id = ${id}`;
  return rows[0] ?? null;
}

export async function insertMessage(
  sql: Tx,
  m: {
    tenantId: string;
    conversationId: string;
    role: "user" | "assistant";
    content: string;
    status: Message["status"];
    authorName?: string | null;
    /** Who wrote a person's message: the console user or API key (1.0.51, in message_authors). Never shown. */
    authorId?: string;
    runId?: string;
  },
): Promise<MessageRow> {
  const id = newId("msg");
  const rows = await sql<MessageRow[]>`
    INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, author_name, run_id)
    VALUES (${id}, ${m.tenantId}, ${m.conversationId}, ${m.role}, ${m.content}, ${m.status}, ${m.authorName ?? null}, ${m.runId ?? null})
    RETURNING *`;
  // Who wrote it, in a table of its own (061): messages keeps its row type for the servers of the previous version.
  if (m.authorId) {
    await sql`INSERT INTO message_authors (message_id, conversation_id, tenant_id, author_id) VALUES (${id}, ${m.conversationId}, ${m.tenantId}, ${m.authorId})`;
  }
  return rows[0]!;
}

/**
 * The answer `messageId` offers the visitor a person (1.0.47, the card), with the request's reason for when they accept.
 * Stored as the offer is made, before the client is told: "yes" (`proposalId`) works from then on. finishMessage
 * records whether the offer is all the answer is. `teamId` (1.0.56): the group the card says the request goes to with "yes".
 */
export async function recordProposal(sql: Tx, m: { tenantId: string; conversationId: string; messageId: string; reason: string | null; teamId?: string | null }): Promise<void> {
  await sql`
    INSERT INTO handoff_proposals (message_id, conversation_id, tenant_id, reason, offer_only, team_id)
    VALUES (${m.messageId}, ${m.conversationId}, ${m.tenantId}, ${m.reason}, false, ${m.teamId ?? null})
    ON CONFLICT (message_id) DO NOTHING`;
}

/** Null when the answer is not being written any more: another server ended it (the reaper), or its conversation was deleted. */
export async function finishMessage(
  sql: Tx,
  tenantId: string,
  id: string,
  content: string,
  citations: Citation[],
  status: Message["status"],
  mode: AnswerMode | null = null,
  /**
   * The answer offers the visitor a person (1.0.47): the request's reason, for when they accept, and whether the offer
   * is all the answer is (no text). Written to handoff_proposals with the answer, in one statement (the row itself is
   * written when the offer is made, by recordProposal).
   */
  proposal: { reason: string | null; only: boolean } | null = null,
  /** The language the answer is written in (Message.lang, in message_languages), null when it has none of its own. */
  lang: string | null = null,
): Promise<MessageRow | null> {
  const rows = await sql<MessageRow[]>`
    WITH offer AS (
      INSERT INTO handoff_proposals (message_id, conversation_id, tenant_id, reason, offer_only)
      SELECT id, conversation_id, tenant_id, ${proposal?.reason ?? null}, ${proposal?.only ?? false} FROM messages
      WHERE ${proposal !== null} AND tenant_id = ${tenantId} AND id = ${id} AND status = 'streaming'
      ON CONFLICT (message_id) DO UPDATE SET reason = EXCLUDED.reason, offer_only = EXCLUDED.offer_only
      RETURNING message_id),
    language AS (
      INSERT INTO message_languages (message_id, conversation_id, tenant_id, lang)
      SELECT id, conversation_id, tenant_id, ${lang} FROM messages
      WHERE ${lang !== null} AND tenant_id = ${tenantId} AND id = ${id} AND status = 'streaming'
      ON CONFLICT (message_id) DO UPDATE SET lang = EXCLUDED.lang
      RETURNING lang)
    UPDATE messages SET content = ${content}, citations = ${sql.json(citations as never)}, status = ${status}, answer_mode = ${mode}
    WHERE tenant_id = ${tenantId} AND id = ${id} AND status = 'streaming'
    RETURNING *, EXISTS (SELECT 1 FROM offer) OR EXISTS (SELECT 1 FROM handoff_proposals p WHERE p.message_id = messages.id) AS handoff_proposed,
      coalesce((SELECT lang FROM language), (SELECT l.lang FROM message_languages l WHERE l.message_id = messages.id)) AS lang`;
  return rows[0] ?? null;
}

export async function setFeedback(
  sql: Tx,
  tenantId: string,
  messageId: string,
  rating: "up" | "down",
  comment: string | null,
): Promise<void> {
  await sql`UPDATE messages SET feedback = ${rating}, feedback_comment = ${comment}
            WHERE tenant_id = ${tenantId} AND id = ${messageId}`;
}

export async function touchConversation(sql: Tx, tenantId: string, id: string, title?: string): Promise<void> {
  await sql`UPDATE conversations SET updated_at = now(),
              title = COALESCE(title, ${title ?? null})
            WHERE tenant_id = ${tenantId} AND id = ${id}`;
}

// ---------------------------------------------------------------------------
// Admin views
// ---------------------------------------------------------------------------

/**
 * The answers of a channel's conversation that had gone out, every part of them, when the person wrote what `runId`
 * answers: the first of its messages, when it is several sent one after the other. Written when their provider says so,
 * if that is before it came here: after a restart it is delivered later.
 */
export async function answersSent(sql: Tx, q: { runId: string; widgetId: string; conversationId: string; userMessage: Pick<MessageRow, "id"> }): Promise<Set<string>> {
  const rows = await sql<{ id: string }[]>`
    SELECT split_part(substr(source, 5), '#', 1) AS id FROM channel_outbound
    WHERE conversation_id = ${q.conversationId} AND source LIKE 'msg:%'
    GROUP BY 1
    HAVING bool_and(state = 'sent') AND max(sent_at) < coalesce(
      (SELECT min(least(created_at, sent_at)) FROM channel_inbound WHERE widget_id = ${q.widgetId} AND run_id = ${q.runId}),
      (SELECT created_at FROM messages WHERE id = ${q.userMessage.id}))`;
  return new Set(rows.map((r) => r.id));
}

/** The subject of a channel thread's conversations (1.0.52): never the person's address. */
export const channelSubject = (threadId: string) => `channel:${threadId}`;
/** The thread of a channel subject; null for a website visitor (`anon:`, `user:`). */
export const threadOfSubject = (subjectId: string) => (subjectId.startsWith("channel:") ? subjectId.slice("channel:".length) : null);

/**
 * SQL: the provider of the channel a conversation `table` names came from (null for a website widget), as
 * channel_provider, and the person there: channel_name, channel_address.
 */
/** The request's group as `team` ({ id, name }, null: the general queue), 1.0.55. Read with the channel columns. */
export const teamColumn = (table: string) =>
  `(SELECT json_build_object('id', tm.id, 'name', tm.name) FROM teams tm WHERE tm.tenant_id = ${table}.tenant_id AND tm.id = ${table}.team_id) AS team, ` +
  `EXISTS (SELECT 1 FROM team_events te WHERE te.tenant_id = ${table}.tenant_id AND te.conversation_id = ${table}.id) AS team_history`;

export const channelProvider = (sql: Tx, table = "c") =>
  sql.unsafe(
    `(SELECT cc.provider FROM channel_connections cc WHERE cc.widget_id = ${table}.widget_id) AS channel_provider, ` +
      `(SELECT json_build_object('name', t.display_name, 'address', t.address) FROM channel_threads t ` +
      `WHERE ${table}.subject_id LIKE 'channel:%' AND t.id = substr(${table}.subject_id, 9) AND t.widget_id = ${table}.widget_id) AS channel_person, ` +
      teamColumn(table),
  );

/** SQL: whether message `m` answers the visitor, the assistant or a person: complete, and not the greeting a take-over sends by itself. */
export const ANSWER = `(m.role = 'assistant' AND m.status = 'complete' AND NOT EXISTS (SELECT 1 FROM takeover_greetings g WHERE g.message_id = m.id))`;
/** The same, by a person of the team. */
export const TEAM_ANSWER = `(m.author_name IS NOT NULL AND ${ANSWER})`;

/**
 * SQL: since when the visitor of conversation `table` has waited for an answer while a person handles it; null: nothing waits.
 * The earlier of
 * - the request (`q.asked`), until the team answers it. A move and a return to the queue write handoff_asked_at anew: the
 *   wait goes on as it was then (WAIT_KEPT). One closed asks nothing any more, nor one handed back or whose wait ran out
 *   once the assistant answered the visitor afterwards: whoever joins then starts afresh. Until when, `q.closed`, is
 *   written as somebody joins (takeOver), so an answer of the assistant's that crosses it ends nothing.
 * - the visitor's oldest message after the last answer of anybody (`l`), since the request or the close.
 */
const waitsSince = (table: string) => `
  CASE WHEN ${table}.mode = 'human' THEN (
    SELECT LEAST(
      CASE WHEN q.asked IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = ${table}.id AND m.created_at >= q.asked AND ${TEAM_ANSWER})
      THEN CASE WHEN q.moved = q.asked THEN q.waited ELSE q.asked END END,
      (SELECT min(m.created_at) FROM messages m WHERE m.conversation_id = ${table}.id AND m.role = 'user' AND m.created_at > GREATEST(CASE WHEN q.asked IS NOT NULL THEN ${table}.handoff_at END, q.closed, l.at)))
    FROM (SELECT k.closed, k.moved, k.waited, CASE WHEN k.asked > k.closed THEN k.asked END AS asked
      FROM (SELECT coalesce(max(rn.closed_at), '-infinity') AS closed, max(rn.moved_at) AS moved, max(rn.waits_since) AS waited,
        CASE WHEN ${table}.handoff_asked_at >= ${table}.handoff_at THEN ${table}.handoff_asked_at WHEN ${table}.handoff_notified_at IS NOT NULL THEN ${table}.handoff_at END AS asked
        FROM request_numbers rn WHERE rn.conversation_id = ${table}.id) k) q
    LEFT JOIN LATERAL (SELECT m.created_at AS at FROM messages m WHERE m.conversation_id = ${table}.id AND ${ANSWER} ORDER BY m.created_at DESC LIMIT 1) l ON true
  ) END`;

/**
 * SQL, the SET of request_numbers beside conversation `c` as it is before a move or a return takes it from whoever has it
 * (handoff_asked_at becomes now()): the visitor goes on waiting since when they did, or waits from now.
 */
export const WAIT_KEPT = `moved_at = now(), waits_since = coalesce(${waitsSince("c")}, now())`;

/** SQL, after FROM: the event by which a colleague passed the request on conversation `table` to who has it now. */
const passedEvent = (table: string) =>
  `team_events e WHERE e.tenant_id = ${table}.tenant_id AND e.conversation_id = ${table}.id AND e.created_at = ${table}.assigned_at AND e.kind = 'passed' AND e.to_user_id = ${table}.assignee_id`;
/** SQL: whether who has the request opened it since they have it, or answered. */
const openedSince = (table: string) => `(
      EXISTS (SELECT 1 FROM operator_reads o WHERE o.user_id = ${table}.assignee_id AND o.conversation_id = ${table}.id AND o.read_at >= date_trunc('milliseconds', ${table}.assigned_at))
      OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = ${table}.id AND m.role = 'assistant' AND m.author_name IS NOT NULL AND m.created_at > ${table}.assigned_at))`;
/** SQL: the request on conversation `table` was passed to who has it by a colleague, and they have not opened it yet. */
export const notOpenedYet = (table: string) =>
  `${table}.mode = 'human' AND ${table}.assignee_id IS NOT NULL AND EXISTS (SELECT 1 FROM ${passedEvent(table)}) AND NOT ${openedSince(table)}`;

/**
 * What the team sees of a request on conversation `table`: its number (request_number), since when the visitor has waited
 * for an answer while a person handles it (unanswered_since; null: nothing waits), and, when a colleague passed it to that
 * person, who did and whether they opened it or answered since (passed); and the whole name of who handles it, only where
 * a colleague goes by the name visitors see (assignee_account): two called Marco. Never read for visitors.
 * The greeting a take-over sends by itself answers nothing.
 */
export const requestColumns = (table: string) => `
  (SELECT rn.number FROM request_numbers rn WHERE rn.conversation_id = ${table}.id) AS request_number,
  ${waitsSince(table)} AS unanswered_since,
  CASE WHEN ${table}.mode = 'human' AND ${table}.assignee_id IS NOT NULL THEN (
    SELECT json_build_object('by', e.actor_name, 'opened', ${openedSince(table)}) FROM ${passedEvent(table)} LIMIT 1
  ) END AS passed,
  CASE WHEN ${table}.mode = 'human' THEN (
    SELECT u.name FROM console_users u WHERE u.tenant_id = ${table}.tenant_id AND u.id = ${table}.assignee_id AND EXISTS (
      SELECT 1 FROM console_users o WHERE o.tenant_id = u.tenant_id AND o.id <> u.id AND NOT o.disabled
        AND strpos(' ' || lower(coalesce(nullif(btrim(o.public_name), ''), o.name)) || ' ', ' ' || lower(btrim(${table}.assignee_name)) || ' ') > 0)
  ) END AS assignee_account`;

/** A request's number in its organization (migration 109); null: no request yet. */
export async function requestNumberOf(sql: Tx, conversationId: string): Promise<number | null> {
  const [r] = await sql<{ number: number }[]>`SELECT number FROM request_numbers WHERE conversation_id = ${conversationId}`;
  return r?.number ?? null;
}

/** Whether a note names console user `me` that their console has not shown them yet, as mentioned; null: nobody. */
export const mentionedColumn = (sql: Tx, me: string | null | undefined, table = "c") =>
  me
    ? sql`EXISTS (
        SELECT 1 FROM note_mentions nm JOIN conversation_notes cn ON cn.tenant_id = nm.tenant_id AND cn.id = nm.note_id
        LEFT JOIN operator_reads o ON o.user_id = nm.user_id AND o.conversation_id = cn.conversation_id
        WHERE nm.tenant_id = ${sql.unsafe(table)}.tenant_id AND nm.user_id = ${me} AND cn.conversation_id = ${sql.unsafe(table)}.id
          AND (o.read_at IS NULL OR o.read_at < date_trunc('milliseconds', cn.created_at))) AS mentioned`
    : sql`false AS mentioned`;

/**
 * Whether the visitor of a request that console user `me` handles wrote something their console has not shown them yet,
 * as unread. Of what others have read nothing is said.
 */
export const unreadColumn = (sql: Tx, me: string | null | undefined) =>
  me
    ? sql`(c.mode = 'human' AND c.assignee_id = ${me} AND EXISTS (
        SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.role = 'user' AND date_trunc('milliseconds', m.created_at) > coalesce(
          (SELECT o.read_at FROM operator_reads o WHERE o.user_id = ${me} AND o.conversation_id = c.id), '-infinity'))) AS unread`
    : sql`false AS unread`;

/** The columns of requestColumns, mentionedColumn and unreadColumn, absent where not read. */
export type RequestColumns = {
  request_number?: number | null;
  unanswered_since?: Date | null;
  passed?: { by: string | null; opened: boolean } | null;
  assignee_account?: string | null;
  mentioned?: boolean;
  unread?: boolean;
};

type ChannelColumns = { channel_provider?: string | null; channel_person?: { name: string | null; address: string } | null };

/**
 * How the request is handled now, as an opaque token (1.0.55, AdminConversation `assignment`): who handles it (a person or
 * a key), since when, when it was last asked for, handed back or closed, and the count of such changes (assignment_rev,
 * raised under the row lock by each of them and by every take-over: two take-overs within one millisecond differ too).
 */
export const assignmentOf = (r: Pick<ConversationRow, "mode" | "assignee_id" | "assignee_key_id" | "assigned_at" | "handoff_at" | "handoff_released_at" | "handoff_resolved_at" | "assignment_rev">): string => {
  const at = (d: Date | null | undefined) => (d ? String(d.getTime()) : "");
  const parts = [r.mode, r.assignee_id ?? "", r.assignee_key_id ?? "", at(r.assigned_at), at(r.handoff_at), at(r.handoff_released_at), at(r.handoff_resolved_at), String(r.assignment_rev ?? 0)];
  return sha256(parts.join("|")).subarray(0, 12).toString("base64url");
};

/**
 * `contact`: with the person's name and address on a channel and the contact a visitor left (1.0.54), for those who may
 * reply to visitors; the others see neither.
 */
export const toAdminConversation = (r: ConversationRow & { message_count?: string | number } & ChannelColumns & RequestColumns, contact = false): AdminConversation => ({
  id: r.id,
  assistantId: r.assistant_id,
  widgetId: r.widget_id,
  subjectId: r.subject_id,
  subjectKind: r.subject_kind,
  title: r.title,
  messageCount: Number(r.message_count ?? 0),
  handoffRequestedAt: isoOrNull(r.handoff_at),
  handoffReason: r.handoff_reason ?? null,
  handoffResolvedAt: isoOrNull(r.handoff_resolved_at ?? null),
  handoffResolvedBy: r.handoff_resolved_at ? (r.handoff_resolved_by ?? null) : null,
  handoffReleasedAt: isoOrNull(r.handoff_released_at ?? null),
  waitingSince: isoOrNull(waitingSince(r)),
  ...(r.handoff_outside_at ? { handoffOutsideHours: true } : {}),
  ...(contact && r.handoff_contact ? { handoffContact: r.handoff_contact } : {}),
  handoffEnded: handoffEnded(r),
  handoffExpiresAt: visitorWaitingSince(r) ? isoOrNull(r.handoff_expires_at ?? null) : null,
  handoffWaitedSeconds: waitedSeconds(r),
  handoffAskedAt: isoOrNull(askedAt(r)),
  handoffNotifiedAt: isoOrNull(r.handoff_notified_at ?? null),
  mode: r.mode,
  assignee: r.mode === "human" ? { id: r.assignee_id, name: r.assignee_name ?? "", ...(r.assignee_account ? { fullName: r.assignee_account } : {}) } : null,
  assignment: assignmentOf(r),
  privacyAcknowledgedAt: isoOrNull(r.privacy_ack_at ?? null),
  channel:
    r.channel_provider && threadOfSubject(r.subject_id)
      ? { provider: r.channel_provider, threadId: threadOfSubject(r.subject_id)!, ...(contact ? { name: r.channel_person?.name ?? null, address: r.channel_person?.address ?? null } : {}) }
      : null,
  ...(r.team !== undefined ? { team: r.team } : {}),
  // Its group's history, also once the group (or every group) is deleted: only when there is one.
  ...(r.team_history ? { hasTeamHistory: true } : {}),
  ...(r.request_number !== undefined ? { requestNumber: r.request_number, unansweredSince: isoOrNull(r.unanswered_since ?? null) } : {}),
  ...(r.passed && r.assigned_at ? { passed: { at: iso(r.assigned_at), by: r.passed.by, opened: r.passed.opened } } : {}),
  ...(r.mentioned ? { mentioned: true as const } : {}),
  ...(r.unread ? { unread: true as const } : {}),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

/** The conversation lists' filters (1.0.51: sites, assistant, search, unanswered requests, the caller's sites). */
export interface ConversationFilter {
  handoff?: "waiting" | "active" | "resolved" | "any" | undefined;
  assigneeId?: string | undefined;
  sort?: "recent" | "waiting_oldest" | undefined;
  widgetId?: string | undefined;
  assistantId?: string | undefined;
  /** Words in the title, the reason of the request or the visitor's id. */
  q?: string | undefined;
  /** With `handoff=waiting`: only the requests waiting longer than `staleHours`, or none of them. */
  stale?: "only" | "exclude" | undefined;
  staleHours?: number | undefined;
  /** The sites the caller works on; null or absent: every site. */
  scope?: string[] | null | undefined;
  /** With the person's name and address on a channel and the contact a visitor left (toAdminConversation). */
  contact?: boolean | undefined;
  /** The console user who reads the list: marks the requests where a note names them and those of theirs with something they have not read. */
  me?: string | null | undefined;
  /**
   * Only requests of these groups (1.0.55), and with `none` those of the general queue too. With `caller` (1.0.56, the
   * groups are the caller's) also what the caller must not miss: the requests they handle, whatever the group, and those
   * of a group where nobody may answer, which alert everybody (nobodyInGroup).
   */
  teams?: { ids: string[]; none: boolean; caller?: string | undefined } | undefined;
}

/** The organization's hours after which a request nobody took is unanswered (1.0.51). */
export const DEFAULT_STALE_HOURS = 24;
export async function staleHours(sql: Tx, tenantId: string): Promise<number> {
  const [t] = await sql<{ inbox_stale_hours: number | null }[]>`SELECT inbox_stale_hours FROM tenants WHERE id = ${tenantId}`;
  return t?.inbox_stale_hours ?? DEFAULT_STALE_HOURS;
}

/** A request's number as people write it: 128, #128, n. 128, n° 128, № 128; null: something else. */
export function numberSearched(q: string): number | null {
  const m = /^(?:#|№|n[.°º]?|nr\.?|no\.?)?\s*(\d{1,9})$/i.exec(q.trim());
  return m ? Number(m[1]) : null;
}

/** `%…%` for ILIKE, the pattern characters taken literally. */
const contains = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/** Since when a request waits for the queue: the last hand-back after it, else the request (see waitingSince). */
const QUEUED_SINCE = "GREATEST(c.handoff_at, c.handoff_released_at)";

/** The caller's sites (`c.widget_id`); null or absent: every site. */
const siteScope = (sql: Tx, scope: string[] | null | undefined) =>
  scope ? sql`AND c.widget_id IN ${scope.length ? sql(scope) : sql`(NULL)`}` : sql``;

/** Handled by `by`, a console user or an API key. */
const handledBy = (sql: Tx, by: string) => sql`(c.assignee_id = ${by} OR (c.assignee_key_id = ${by} AND c.assignee_key_at = c.assigned_at))`;

/**
 * The filter by group (ConversationFilter.teams). The groups where nobody may answer are found once per query, for each
 * of the organization's sites, not once per conversation.
 */
const inTeams = (sql: Tx, tenantId: string, f: NonNullable<ConversationFilter["teams"]>) => sql`AND (
      c.team_id IN ${f.ids.length ? sql(f.ids) : sql`(NULL)`}
      ${f.none ? sql`OR c.team_id IS NULL` : sql``}
      ${
        f.caller
          ? sql`OR ${handledBy(sql, f.caller)}
            OR (c.team_id, c.widget_id) IN (
              SELECT c.team_id, c.widget_id
              FROM (SELECT t.tenant_id, t.id AS team_id, w.id AS widget_id FROM teams t JOIN widgets w ON w.tenant_id = t.tenant_id WHERE t.tenant_id = ${tenantId}) c
              WHERE ${nobodyInGroup(sql)})`
          : sql``
      })`;

/** The filters other than the inbox state, shared by the list and the counts. Every column is of `c`. */
export function conversationWhere(sql: Tx, tenantId: string, f: Omit<ConversationFilter, "handoff" | "sort" | "assigneeId" | "stale">) {
  const q = f.q?.trim();
  const number = q ? numberSearched(q) : null;
  return sql`
    ${siteScope(sql, f.scope)}
    ${f.widgetId ? sql`AND c.widget_id = ${f.widgetId}` : sql``}
    ${f.assistantId ? sql`AND c.assistant_id = ${f.assistantId}` : sql``}
    ${f.teams ? inTeams(sql, tenantId, f.teams) : sql``}
    ${q ? sql`AND (c.title ILIKE ${contains(q)} OR c.handoff_reason ILIKE ${contains(q)} OR c.subject_id ILIKE ${contains(q)} OR c.id = ${q}
      ${number === null ? sql`` : sql`OR c.id = (SELECT rn.conversation_id FROM request_numbers rn WHERE rn.tenant_id = ${tenantId} AND rn.number = ${number})`})` : sql``}`;
}

/** One page of the console's conversations, and the cursor of the next one (null on the last). */
export async function adminListConversations(
  sql: Tx,
  tenantId: string,
  limit: number,
  before: string | null,
  filter: ConversationFilter = {},
): Promise<{ items: AdminConversation[]; nextCursor: string | null }> {
  const h = filter.handoff;
  // Longest waiting first: from the last hand-back after the request, else the request (see waitingSince).
  const waitingOldest = filter.sort === "waiting_oldest";
  const time = waitingOldest ? QUEUED_SINCE : "c.updated_at";
  const key = () => sql.unsafe(`${time}, c.id`);
  // An id as cursor is a conversation of the same organization and of the caller's sites, as the rows of the list.
  const page = before
    ? sql`AND (${key()}) ${sql.unsafe(waitingOldest ? ">" : "<")} ${cursorPlace(sql, before, () => sql`SELECT ${key()} FROM conversations c WHERE c.tenant_id = ${tenantId} AND c.id = ${before} ${siteScope(sql, filter.scope)}`)}`
    : sql``;
  const hours = filter.staleHours ?? DEFAULT_STALE_HOURS;
  const stale =
    h !== "waiting" || !filter.stale
      ? sql``
      : filter.stale === "only"
        ? sql`AND ${sql.unsafe(QUEUED_SINCE)} < now() - make_interval(hours => ${hours})`
        : sql`AND ${sql.unsafe(QUEUED_SINCE)} >= now() - make_interval(hours => ${hours})`;
  const rows = await sql<(ConversationRow & { message_count: string })[]>`
    SELECT c.*, (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count, ${waitExpiry(sql, "c")}, ${channelProvider(sql, "c")},
      ${sql.unsafe(requestColumns("c"))}, ${mentionedColumn(sql, filter.me)}, ${unreadColumn(sql, filter.me)}, ${pageAt(sql, time)}
    FROM conversations c
    WHERE c.tenant_id = ${tenantId}
      ${page}
      ${h === "any" ? sql`AND c.handoff_at IS NOT NULL` : sql``}
      ${h === "waiting" ? sql`AND ${sql.unsafe(INBOX_WAITING)}` : sql``}
      ${h === "active" ? sql`AND c.mode = 'human'` : sql``}
      ${h === "resolved" ? sql`AND c.handoff_resolved_at IS NOT NULL AND c.mode = 'assistant'` : sql``}
      ${filter.assigneeId ? sql`AND ${handledBy(sql, filter.assigneeId)}` : sql``}
      ${stale}
      ${conversationWhere(sql, tenantId, filter)}
    ${waitingOldest ? sql`ORDER BY GREATEST(c.handoff_at, c.handoff_released_at), c.id` : sql`ORDER BY c.updated_at DESC, c.id DESC`}
    LIMIT ${limit + 1}`;
  const shown = rows.slice(0, limit);
  return { items: shown.map((r) => toAdminConversation(r, !!filter.contact)), nextCursor: rows.length > limit ? pageCursor(shown.at(-1)!) : null };
}

/** How many requests each inbox view holds (1.0.51), with the list's site, assistant, search and scope filters. */
export async function inboxCounts(
  sql: Tx,
  tenantId: string,
  me: string,
  filter: Omit<ConversationFilter, "handoff" | "sort" | "assigneeId" | "stale">,
): Promise<{ waiting: number; unanswered: number; active: number; mine: number; resolved: number; waitingBySite: Record<string, number>; staleHours: number }> {
  const hours = filter.staleHours ?? DEFAULT_STALE_HOURS;
  const waiting = sql.unsafe(INBOX_WAITING);
  const [[n], bySite] = await Promise.all([
    sql<{ waiting: string; unanswered: string; active: string; mine: string; resolved: string }[]>`
      SELECT
        count(*) FILTER (WHERE ${waiting}) AS waiting,
        count(*) FILTER (WHERE ${waiting} AND ${sql.unsafe(QUEUED_SINCE)} < now() - make_interval(hours => ${hours})) AS unanswered,
        count(*) FILTER (WHERE c.mode = 'human') AS active,
        count(*) FILTER (WHERE c.mode = 'human' AND ${handledBy(sql, me)}) AS mine,
        count(*) FILTER (WHERE c.handoff_resolved_at IS NOT NULL AND c.mode = 'assistant' AND c.handoff_resolved_at >= now() - interval '30 days') AS resolved
      FROM conversations c
      WHERE c.tenant_id = ${tenantId} AND (c.handoff_at IS NOT NULL OR c.mode = 'human') ${conversationWhere(sql, tenantId, filter)}`,
    sql<{ widget_id: string; n: string }[]>`
      SELECT c.widget_id, count(*) AS n FROM conversations c
      WHERE c.tenant_id = ${tenantId} AND ${waiting} ${conversationWhere(sql, tenantId, { ...filter, widgetId: undefined })}
      GROUP BY c.widget_id`,
  ]);
  return {
    waiting: Number(n?.waiting ?? 0),
    unanswered: Number(n?.unanswered ?? 0),
    active: Number(n?.active ?? 0),
    mine: Number(n?.mine ?? 0),
    resolved: Number(n?.resolved ?? 0),
    waitingBySite: Object.fromEntries(bySite.map((r) => [r.widget_id, Number(r.n)])),
    staleHours: hours,
  };
}

export async function adminGetConversation(sql: Tx, tenantId: string, id: string): Promise<ConversationRow | null> {
  const rows = await sql<ConversationRow[]>`SELECT *, ${waitExpiry(sql)}, ${channelProvider(sql, "conversations")} FROM conversations WHERE tenant_id = ${tenantId} AND id = ${id}`;
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Knowledge sources and documents
// ---------------------------------------------------------------------------

/** A source's documents; a feed's items that can show (never documents). The source is `s` in the query. */
export const documentCount = (sql: Tx) => sql`CASE WHEN s.type = 'suggestions'
  THEN (SELECT count(*) FROM suggestion_items i WHERE i.source_id = s.id AND NOT i.hidden AND i.seen_at > now() - interval '7 days')
  ELSE (SELECT count(*) FROM documents d WHERE d.source_id = s.id) END`;

/** A source's documents out of the answers (1.0.59), as documentCount. */
const leftOutCount = (sql: Tx) => sql`(SELECT count(*) FROM documents d WHERE d.source_id = s.id AND d.left_out IS NOT NULL)`;

/** Whether an assistant uses a source (1.0.59): to answer, or for a feed's suggested questions. */
const inUse = (sql: Tx) => sql`EXISTS (
  SELECT 1 FROM assistants a WHERE a.tenant_id = s.tenant_id AND (s.id = ANY(a.source_ids) OR a.suggestion_sources->>'feedSourceId' = s.id))`;

/** A `suggestions` source's settings as stored. */
export type StoredFeedSettings = Omit<SuggestionFeedSettings, "headersUnreadable">;

export async function listSources(sql: Tx, tenantId: string): Promise<SourceRow[]> {
  return sql<SourceRow[]>`
    SELECT s.*, ${documentCount(sql)} AS document_count, ${leftOutCount(sql)} AS left_out_count, ${inUse(sql)} AS in_use
    FROM knowledge_sources s WHERE s.tenant_id = ${tenantId} ORDER BY s.created_at`;
}

export async function getSource(sql: Tx, tenantId: string, id: string): Promise<SourceRow | null> {
  const rows = await sql<SourceRow[]>`
    SELECT s.*, ${documentCount(sql)} AS document_count, ${leftOutCount(sql)} AS left_out_count, ${inUse(sql)} AS in_use
    FROM knowledge_sources s WHERE s.tenant_id = ${tenantId} AND s.id = ${id}`;
  return rows[0] ?? null;
}

/** Sources filled by uploads or API pushes (or the console), never crawled. */
export const isPushedSource = (type: SourceRow["type"]): boolean => type === "manual" || type === "answers";

export async function createSource(
  sql: Tx,
  tenantId: string,
  input: {
    name: string;
    type: SourceRow["type"];
    description?: string | null;
    url: string | null;
    access: string[];
    maxPages: number;
    syncIntervalHours?: number | null;
    /** api and suggestions sources: settings to store, and the headers already encrypted. */
    config?: ApiSourceSettings | StoredFeedSettings | null;
    secretHeadersEnc?: string | null;
    /** website and sitemap sources: folders its syncs do not read, as stored (parseFolder). */
    leftOutFolders?: string[];
  },
): Promise<SourceRow> {
  const id = newId("src");
  const api = readsWithHeaders(input.type);
  const rows = await sql<SourceRow[]>`
    INSERT INTO knowledge_sources (id, tenant_id, name, type, description, url, access, max_pages, sync_interval_hours, config, secret_headers_enc, left_out_folders)
    VALUES (${id}, ${tenantId}, ${input.name}, ${input.type}, ${input.description || null}, ${input.url}, ${input.access}, ${input.maxPages},
            ${isPushedSource(input.type) ? null : (input.syncIntervalHours ?? null)},
            ${api && input.config ? sql.json(input.config as never) : null}, ${api ? (input.secretHeadersEnc ?? null) : null}, ${input.leftOutFolders ?? []}::text[])
    RETURNING *, 0 AS document_count`;
  return rows[0]!;
}

/** In the caller's transaction, or a new one. */
export async function updateSource(
  sql: Tx,
  tenantId: string,
  id: string,
  p: {
    name?: string;
    /** null or "" removes it; undefined keeps it. */
    description?: string | null;
    url?: string;
    access?: string[];
    maxPages?: number;
    syncIntervalHours?: number | null;
    /** api and suggestions sources: new settings; `secretHeadersEnc` undefined keeps the stored headers. */
    config?: ApiSourceSettings | StoredFeedSettings;
    secretHeadersEnc?: string | null;
    /** The source's revision as the client read it: 409 `changed` when it was saved since. */
    revision?: number;
  },
): Promise<SourceRow | null> {
  return inTransaction(sql, async (tx) => {
    // Lock the row first: what is read below is written back (a secret rotation may be rewriting it).
    await tx`SELECT 1 FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ${id} FOR UPDATE`;
    const c = await getSource(tx, tenantId, id);
    if (!c) return null;
    refuseOlderRevision("source", p.revision, c.revision ?? 0);
    const access = p.access ?? c.access;
    const api = readsWithHeaders(c.type);
    // Stored headers (API keys) never follow the source to another origin: a new origin needs new headers.
    const movesAway = api && p.url !== undefined && p.secretHeadersEnc === undefined && !!c.url && originOf(p.url) !== originOf(c.url);
    const kept: ApiSourceSettings | StoredFeedSettings | null = api ? (p.config ?? c.config) : null;
    const config = kept && movesAway ? { ...kept, headerNames: [] } : kept;
    const secretHeaders = api ? (p.secretHeadersEnc !== undefined ? p.secretHeadersEnc : movesAway ? null : c.secret_headers_enc) : null;
    await tx`
      UPDATE knowledge_sources SET name = ${p.name ?? c.name}, description = ${p.description !== undefined ? p.description || null : c.description},
        url = ${isPushedSource(c.type) ? null : (p.url ?? c.url)},
        access = ${access}, max_pages = ${p.maxPages ?? c.max_pages},
        sync_interval_hours = ${isPushedSource(c.type) ? null : p.syncIntervalHours !== undefined ? p.syncIntervalHours : c.sync_interval_hours},
        config = ${config ? tx.json(config as never) : null}, secret_headers_enc = ${secretHeaders},
        revision = revision + 1, updated_at = now()
      WHERE tenant_id = ${tenantId} AND id = ${id}`;
    if (p.access) {
      // All the source's passages, however many, but those of pages left out: they stay nobody's (knowledge/leftOut.ts),
      // and take the access of that day when they are put back.
      await liftStatementLimit(tx);
      await tx`
        UPDATE chunks c SET access = ${access} WHERE c.tenant_id = ${tenantId} AND c.source_id = ${id}
          AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.id = c.document_id AND d.left_out IS NOT NULL)`;
    }
    // The old description's vector goes with it (the new one is embedded after saving).
    if (p.description !== undefined && (p.description || null) !== c.description) await tx`DELETE FROM source_description_embeddings WHERE source_id = ${id}`;
    return getSource(tx, tenantId, id);
  });
}

/** scheme://host:port of a URL, or null. */
export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Crawled sources whose sync interval has elapsed and that are not already queued. */
export async function dueSources(sql: Sql, limit = 50): Promise<{ id: string; tenant_id: string }[]> {
  return sql<{ id: string; tenant_id: string }[]>`
    SELECT id, tenant_id FROM knowledge_sources
    WHERE type NOT IN ('manual', 'answers') AND sync_interval_hours IS NOT NULL AND status NOT IN ('queued', 'running')
      AND tenant_id IN (SELECT id FROM tenants WHERE status = 'active')
      -- updated_at moves with every status change, so it marks the last attempt (successful or not).
      AND updated_at < now() - make_interval(hours => sync_interval_hours)
    ORDER BY updated_at
    LIMIT ${limit}`;
}

/**
 * Deletes it, with all its pages and passages, and takes it off the assistants that use it (a new version of each, by
 * `by`). While a sync reads it, the page being written comes first: a sync's writes hold its lease, then the source
 * (knowledge/ingest.ts), and so does this. One that began after the look at the lease can still cross it: tried again.
 */
export async function deleteSource(sql: Tx, tenantId: string, id: string, by: string | null = null): Promise<boolean> {
  return deleteWithAll(sql, async (tx) => {
    await tx`
      SELECT 1 FROM source_sync_leases WHERE source_id = (SELECT id FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ${id}) FOR UPDATE`;
    const [gone] = await tx<{ name: string }[]>`DELETE FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING name`;
    if (gone) await detachFromAssistants(tx, tenantId, "source_ids", id, { by, note: `Removed with the deleted source "${gone.name}"` });
    if (gone) await detachFeed(tx, tenantId, id, { by, note: `Removed with the deleted source "${gone.name}"` });
    return !!gone;
  });
}

/**
 * Queues a sync of a crawled source: marks it queued and adds its `ingest_source` job, in one statement, unless
 * a sync of it is queued or running already (then false: two requests at once queue one sync). `exclusive`:
 * not while a job of an earlier sync of it waits either (a failed attempt waiting to be tried again).
 */
export async function queueSourceSync(sql: Tx, tenantId: string, id: string, payload: Record<string, unknown> = {}, exclusive = false): Promise<boolean> {
  const rows = await sql`
    WITH queued AS (
      UPDATE knowledge_sources SET status = 'queued', last_error = NULL, last_error_code = NULL, last_error_params = NULL, last_error_code_for = NULL, updated_at = now()
      WHERE tenant_id = ${tenantId} AND id = ${id} AND status NOT IN ('queued', 'running')
        AND NOT (${exclusive} AND EXISTS (
          SELECT 1 FROM jobs
          WHERE tenant_id = ${tenantId} AND type = 'ingest_source' AND status IN ('queued', 'running') AND payload->>'sourceId' = ${id}))
      RETURNING tenant_id)
    INSERT INTO jobs (id, tenant_id, type, payload)
    SELECT ${newId("job")}, tenant_id, 'ingest_source', ${sql.json({ ...payload, sourceId: id } as never)} FROM queued
    RETURNING id`;
  return rows.length > 0;
}

/** What a sync reads a source with. Its name, description, access and schedule are not among it: they change no page read. */
export const readSettings = (s: Pick<SourceRow, "url" | "config" | "max_pages" | "secret_headers_enc">): string =>
  JSON.stringify([s.url, s.config, s.max_pages, s.secret_headers_enc]);

/**
 * Has a crawled source read again with the settings just saved, in the transaction that saves them. One read, however
 * many saves: a failed read waiting to be tried again is brought forward instead of adding one, a queued read takes the
 * settings when it starts, and a running one queues the next at its end (knowledge/ingest.ts). Returns whether the read
 * starts now or after the one running.
 */
export async function queueReread(tx: Tx, source: Pick<SourceRow, "id" | "tenant_id" | "status">): Promise<"queued" | "after_current"> {
  if (source.status === "running") return "after_current";
  if (source.status === "queued") return "queued";
  const [waiting] = await tx`
    UPDATE jobs SET run_after = now(), updated_at = now() WHERE id = (
      SELECT id FROM jobs WHERE tenant_id = ${source.tenant_id} AND type = 'ingest_source' AND status = 'queued' AND payload->>'sourceId' = ${source.id}
      ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id`;
  if (waiting) await setSourceStatus(tx, source.tenant_id, source.id, "queued");
  else await queueSourceSync(tx, source.tenant_id, source.id);
  return "queued";
}

/** `syncError`: why a failed sync failed, as a code with its figures (kept only with `failed`; see SourceSyncError). */
export async function setSourceStatus(
  sql: Tx,
  tenantId: string,
  id: string,
  status: SourceRow["status"],
  error: string | null = null,
  syncError: SourceSyncError | null = null,
): Promise<void> {
  const failed = status === "failed" && syncError ? syncError : null;
  await sql`
    UPDATE knowledge_sources SET status = ${status}, last_error = ${error}, updated_at = now(),
      last_error_code = ${failed?.code ?? null}, last_error_params = ${failed ? sql.json(failed.params as never) : null},
      last_error_code_for = ${failed ? syncErrorKey(error) : null},
      last_ingested_at = CASE WHEN ${status} = 'succeeded' THEN now() ELSE last_ingested_at END,
      -- Kept through retries until a good read; one older than the last good read (left by an older version) restarts.
      failing_since = CASE
        WHEN ${status} = 'succeeded' THEN NULL
        WHEN ${status} = 'failed' THEN CASE WHEN failing_since > coalesce(last_ingested_at, '-infinity') THEN failing_since ELSE now() END
        ELSE failing_since END
    WHERE tenant_id = ${tenantId} AND id = ${id}`;
}

export async function listDocuments(
  sql: Tx,
  tenantId: string,
  sourceId: string,
  limit: number,
  offset: number,
  externalId?: string,
): Promise<KnowledgeDocument[]> {
  const rows = await sql<
    { id: string; source_id: string; external_id: string; title: string; url: string | null; chunk_count: string; updated_at: Date; left_out: "page" | "folder" | null }[]
  >`
    SELECT d.id, d.source_id, d.external_id, d.title, d.url, d.updated_at, d.left_out,
           (SELECT count(*) FROM chunks c WHERE c.document_id = d.id) AS chunk_count
    FROM documents d WHERE d.tenant_id = ${tenantId} AND d.source_id = ${sourceId}
      ${externalId !== undefined ? sql`AND d.external_id = ${externalId}` : sql``}
    ORDER BY d.title, d.id LIMIT ${limit} OFFSET ${offset}`;
  return rows.map((r) => ({
    id: r.id,
    sourceId: r.source_id,
    externalId: r.external_id,
    title: r.title,
    url: r.url,
    chunkCount: Number(r.chunk_count),
    updatedAt: iso(r.updated_at),
    leftOut: r.left_out,
  }));
}

export async function deleteDocument(sql: Tx, tenantId: string, sourceId: string, id: string): Promise<boolean> {
  const rows = await sql`DELETE FROM documents WHERE tenant_id = ${tenantId} AND source_id = ${sourceId} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}

export async function deleteDocumentByExternalId(sql: Tx, tenantId: string, sourceId: string, externalId: string): Promise<boolean> {
  const rows = await sql`
    DELETE FROM documents WHERE tenant_id = ${tenantId} AND source_id = ${sourceId} AND external_id = ${externalId} RETURNING id`;
  return rows.length > 0;
}

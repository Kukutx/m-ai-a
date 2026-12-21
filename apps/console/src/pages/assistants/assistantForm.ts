/**
 * The assistant form as data (views/assistants.js assistantForm): what it starts with (a new assistant, a saved one, a
 * template), the configuration it holds as the API takes it (saved on submit, tried in Prova, compared before a save),
 * the body of a save, the checks a value must pass before it is sent, and, after "someone else saved meanwhile", the
 * saved assistant with this person's own changes put back on it.
 */
import type { AdminDefaults, Assistant, AssistantTemplate, LawSources, OfficialSources } from "@m-ai-a/protocol";
import { DEFAULT_LAW_SOURCES, DEFAULT_OFFICIAL_SOURCES, PUBLIC_ADMINISTRATION_DOMAINS } from "@m-ai-a/protocol";
import { isStandardText, STANDARD_TEXTS, type BuiltInKind } from "./assistantWords";

/** A version's texts as the form holds them (the handoff message's version lives in handoff.messages). */
export interface VersionForm {
  name: string;
  greeting: string;
  /** One per line. */
  suggestions: string;
  placeholder: string;
  disclaimer: string;
  handoffLabel: string;
  teamName: string;
  refusalMessage: string;
  /** handoff.messages[code] */
  message: string;
}

export const EMPTY_VERSION: VersionForm = { name: "", greeting: "", suggestions: "", placeholder: "", disclaimer: "", handoffLabel: "", teamName: "", refusalMessage: "", message: "" };

/** Fields of a version the chat shows; the server picks the others by the language visitors write in (lib/versionRules.js). */
const SHOWN_FIELDS = ["name", "greeting", "placeholder", "disclaimer", "suggestions", "handoffLabel"] as const;

export interface AssistantForm {
  /** The template a new assistant starts from; "" for none. */
  templateId: string;
  name: string;
  instructions: string;
  modelAlias: string;
  /** "" = not set: each widget's language. */
  mainLanguage: string;
  greeting: string;
  /** One per line. */
  suggestions: string;
  placeholder: string;
  disclaimer: string;
  /** The languages with their own texts, in tab order, and their texts. */
  codes: string[];
  versions: Record<string, VersionForm>;
  feedSourceId: string;
  verifiedAnswers: boolean;
  sourceIds: string[];
  groundedOnly: boolean;
  /** style.quotesMinRelevance: "" = the server's, else a number. */
  quotesFloor: string;
  playbookIds: string[];
  officialEnabled: boolean;
  /** One per line. */
  officialDomains: string;
  officialPerConversation: string;
  officialPerDay: string;
  lawEnabled: boolean;
  lawPerConversation: string;
  lawPerDay: string;
  tone: string;
  length: string;
  address: string;
  timeZone: string;
  followUps: boolean;
  redactPii: boolean;
  memory: boolean;
  handoffEnabled: boolean;
  handoffMessage: string;
  handoffLabel: string;
  handoffAgentName: string;
  handoffConfirm: boolean;
  handoffWaitMinutes: string;
  handoffUrl: string;
  handoffPhone: string;
  handoffEmail: string;
  blockedTerms: string;
  blockedTopics: string;
  moderation: boolean;
  promptInjection: boolean;
  checkAnswers: boolean;
  refusalMessage: string;
  queryRewrite: boolean;
  agenticSearch: boolean;
  clientTools: boolean;
  actionIds: string[];
  mcpServerIds: string[];
}

/** What the form needs from the console and the installation to read and write visitor texts. */
export interface FormContext {
  /** The built-in visitor texts in the console's language. */
  shown: Record<BuiltInKind, string>;
  /** Refusal and handoff messages that reach each visitor in their language by themselves (GET /defaults). */
  selfTranslating?: AdminDefaults["selfTranslating"] | null;
}

/** The lines of a list typed one per line, without empty ones. */
export const lines = (text: string): string[] =>
  text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A stored visitor text as the form shows it: a built-in one in the console's language. */
const shownOf = (ctx: FormContext, kind: BuiltInKind, stored: string): string => (isStandardText(kind, stored) ? ctx.shown[kind] : stored);

export function versionFormOf(a: Pick<Assistant, "texts" | "handoff"> | null, code: string): VersionForm {
  const v = (a?.texts?.[code] ?? {}) as Record<string, unknown>;
  return {
    name: str(v.name),
    greeting: str(v.greeting),
    suggestions: Array.isArray(v.suggestions) ? v.suggestions.join("\n") : "",
    placeholder: str(v.placeholder),
    disclaimer: str(v.disclaimer),
    handoffLabel: str(v.handoffLabel),
    teamName: str(v.teamName),
    refusalMessage: str(v.refusalMessage),
    message: str(a?.handoff?.messages?.[code]),
  };
}

/** A saved assistant in the form. */
export function formOf(a: Assistant, ctx: FormContext): AssistantForm {
  const codes = [...new Set([...Object.keys(a.texts ?? {}), ...Object.keys(a.handoff?.messages ?? {})])];
  const official: OfficialSources = a.officialSources ?? DEFAULT_OFFICIAL_SOURCES;
  const law: LawSources = a.lawSources ?? DEFAULT_LAW_SOURCES;
  return {
    templateId: "",
    name: a.name,
    instructions: a.instructions,
    modelAlias: a.modelAlias,
    mainLanguage: a.mainLanguage ?? "",
    greeting: a.greeting,
    suggestions: a.suggestions.join("\n"),
    placeholder: a.placeholder ?? "",
    disclaimer: a.disclaimer ?? "",
    codes,
    versions: Object.fromEntries(codes.map((c) => [c, versionFormOf(a, c)])),
    feedSourceId: a.suggestionSources?.feedSourceId ?? "",
    verifiedAnswers: a.suggestionSources?.verifiedAnswers ?? false,
    sourceIds: [...a.sourceIds],
    groundedOnly: a.groundedOnly,
    quotesFloor: a.style?.quotesMinRelevance === null || a.style?.quotesMinRelevance === undefined ? "" : String(a.style.quotesMinRelevance),
    playbookIds: [...(a.playbookIds ?? [])],
    officialEnabled: official.enabled,
    officialDomains: official.domains.join("\n"),
    officialPerConversation: String(official.perConversation),
    officialPerDay: String(official.perDay),
    lawEnabled: law.enabled,
    lawPerConversation: String(law.perConversation),
    lawPerDay: String(law.perDay),
    tone: a.style?.tone ?? "neutral",
    length: a.style?.length ?? "medium",
    address: a.style?.address ?? "default",
    timeZone: a.style?.timeZone ?? "",
    followUps: a.followUps,
    redactPii: a.redactPii,
    memory: a.memory,
    handoffEnabled: a.handoff?.enabled ?? false,
    handoffMessage: shownOf(ctx, "handoff", a.handoff?.message ?? STANDARD_TEXTS.handoff),
    handoffLabel: a.handoff?.label ?? "",
    handoffAgentName: a.handoff?.agentName ?? "",
    handoffConfirm: a.handoff?.confirm ?? true,
    handoffWaitMinutes: String(a.handoff?.waitMinutes ?? 3),
    handoffUrl: a.handoff?.url ?? "",
    handoffPhone: a.handoff?.phone ?? "",
    handoffEmail: a.handoff?.email ?? "",
    blockedTerms: (a.guardrails?.blockedTerms ?? []).join("\n"),
    blockedTopics: (a.guardrails?.blockedTopics ?? []).join("\n"),
    moderation: a.guardrails?.moderation ?? false,
    promptInjection: a.guardrails?.promptInjection ?? false,
    checkAnswers: a.guardrails?.checkAnswers ?? true,
    refusalMessage: shownOf(ctx, "refusal", a.guardrails?.refusalMessage ?? STANDARD_TEXTS.refusal),
    queryRewrite: a.queryRewrite,
    agenticSearch: a.agenticSearch,
    clientTools: a.clientTools,
    actionIds: [...a.actionIds],
    mcpServerIds: [...a.mcpServerIds],
  };
}

/** What a new assistant starts with: its texts in the installation's language, the safe choices on. */
export interface NewStart {
  /** The installation's language: the main texts are in it. */
  language: string | null;
  greeting: string;
  disclaimer: string;
  modelAlias: string;
}

export function newForm(ctx: FormContext, start: NewStart): AssistantForm {
  return {
    templateId: "",
    name: "",
    instructions: "",
    modelAlias: start.modelAlias,
    mainLanguage: start.language ?? "",
    greeting: start.greeting,
    suggestions: "",
    placeholder: "",
    // New assistants say that visitors talk to an AI assistant (AI Act art. 50), in words the readiness check knows.
    disclaimer: start.disclaimer,
    codes: [],
    versions: {},
    feedSourceId: "",
    verifiedAnswers: false,
    sourceIds: [],
    groundedOnly: true,
    quotesFloor: "",
    playbookIds: [],
    officialEnabled: DEFAULT_OFFICIAL_SOURCES.enabled,
    officialDomains: "",
    officialPerConversation: String(DEFAULT_OFFICIAL_SOURCES.perConversation),
    officialPerDay: String(DEFAULT_OFFICIAL_SOURCES.perDay),
    lawEnabled: DEFAULT_LAW_SOURCES.enabled,
    lawPerConversation: String(DEFAULT_LAW_SOURCES.perConversation),
    lawPerDay: String(DEFAULT_LAW_SOURCES.perDay),
    tone: "neutral",
    length: "medium",
    address: "default",
    timeZone: "",
    followUps: true,
    redactPii: false,
    memory: false,
    handoffEnabled: false,
    handoffMessage: ctx.shown.handoff,
    handoffLabel: "",
    handoffAgentName: "",
    handoffConfirm: true,
    handoffWaitMinutes: "3",
    handoffUrl: "",
    handoffPhone: "",
    handoffEmail: "",
    blockedTerms: "",
    blockedTopics: "",
    moderation: false,
    promptInjection: false,
    checkAnswers: true,
    refusalMessage: ctx.shown.refusal,
    queryRewrite: true,
    agenticSearch: true,
    clientTools: true,
    actionIds: [],
    mcpServerIds: [],
  };
}

/** The fields a template fills; "Blank assistant" puts back what the form started with. */
export const TEMPLATE_FIELDS = [
  "mainLanguage", "instructions", "greeting", "suggestions", "placeholder", "disclaimer", "handoffEnabled", "handoffMessage",
  "handoffAgentName", "tone", "length", "address", "blockedTopics", "refusalMessage", "redactPii", "promptInjection", "moderation",
] as const;

/**
 * A new assistant's form with a template's texts and settings, in `language` (the language its texts are in). The name
 * is the template's while the person has not written one; a template without an optional setting leaves the form's.
 */
export function withTemplate(f: AssistantForm, blank: AssistantForm, tpl: AssistantTemplate, language: string, names: ReadonlySet<string>, ctx: FormContext): AssistantForm {
  const x = tpl.assistant;
  return {
    ...f,
    templateId: tpl.id,
    name: !f.name.trim() || names.has(f.name) ? tpl.name : f.name,
    mainLanguage: language,
    instructions: x.instructions,
    greeting: x.greeting,
    suggestions: x.suggestions.join("\n"),
    placeholder: x.placeholder ?? "",
    disclaimer: x.disclaimer ?? "",
    handoffEnabled: x.handoff.enabled,
    handoffMessage: shownOf(ctx, "handoff", x.handoff.message),
    handoffAgentName: x.handoff.agentName ?? blank.handoffAgentName,
    tone: x.style.tone,
    length: x.style.length,
    address: x.style.address ?? blank.address,
    blockedTopics: x.blockedTopics.join("\n"),
    refusalMessage: x.refusalMessage ? shownOf(ctx, "refusal", x.refusalMessage) : blank.refusalMessage,
    redactPii: x.redactPii ?? blank.redactPii,
    promptInjection: x.promptInjection ?? blank.promptInjection,
    moderation: x.moderation ?? blank.moderation,
  };
}

/** Back to the form as it started (Blank assistant): the template's name goes too, a name written stays. */
export function withoutTemplate(f: AssistantForm, blank: AssistantForm, names: ReadonlySet<string>): AssistantForm {
  const out: AssistantForm = { ...f, templateId: "" };
  for (const k of TEMPLATE_FIELDS) (out as unknown as Record<string, unknown>)[k] = blank[k];
  if (names.has(f.name)) out.name = blank.name;
  return out;
}

/**
 * A visitor text as the API takes it: left as the form showed it, the stored text goes back as it is (a built-in or
 * template text is stored in English, and each visitor reads it in their own language); empty, or the built-in text
 * typed in the console's language, is the built-in one.
 */
export function visitorText(ctx: FormContext, kind: BuiltInKind, typed: string, openedTyped: string | null, stored: string | null | undefined): string {
  const v = typed.trim();
  if (!v) return STANDARD_TEXTS[kind];
  if (typeof stored === "string" && openedTyped !== null && typed === openedTyped) return stored;
  return v === ctx.shown[kind] ? STANDARD_TEXTS[kind] : v;
}

/** A refusal or handoff message that reaches each visitor in their language by itself. */
const selfTranslating = (ctx: FormContext, kind: "refusal" | "handoff", text: string): boolean => (ctx.selfTranslating?.[kind] ?? []).includes(text.trim());

/** A visitor text with a built-in wording, as its main text: "" while it is a built-in or template text (each visitor reads it in their language). */
export function ownText(ctx: FormContext, kind: "refusal" | "handoff", typed: string): string {
  const v = typed.trim();
  return !v || v === ctx.shown[kind] || isStandardText(kind, v) || selfTranslating(ctx, kind, v) ? "" : v;
}

/** A version's texts as the API takes them, over what is saved (keys the form does not show stay). */
export function versionValue(saved: Record<string, unknown> | null | undefined, v: VersionForm): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(saved ?? {}) };
  const set = (key: string, value: unknown) => (value === undefined ? delete out[key] : (out[key] = value));
  for (const key of ["name", "greeting", "placeholder", "disclaimer", "handoffLabel", "teamName", "refusalMessage"] as const) set(key, v[key].trim() || undefined);
  const list = lines(v.suggestions);
  set("suggestions", list.length ? list : undefined);
  return out;
}

/** Whether a version holds a text the chat shows. */
export function onScreen(v: VersionForm): boolean {
  return SHOWN_FIELDS.some((k) => (k === "suggestions" ? lines(v.suggestions).length > 0 : v[k].trim() !== ""));
}

/** How many texts of the main version a version lacks: a field counts when its main text says something. */
export function missingTexts(f: AssistantForm, code: string, ctx: FormContext): number {
  const v = f.versions[code] ?? EMPTY_VERSION;
  const handoff = f.handoffEnabled;
  const wanted: [boolean, string][] = [
    [Boolean(f.name.trim()), v.name],
    [Boolean(f.greeting.trim()), v.greeting],
    [lines(f.suggestions).length > 0, v.suggestions],
    [Boolean(f.placeholder.trim()), v.placeholder],
    [Boolean(f.disclaimer.trim()), v.disclaimer],
    [handoff && Boolean(f.handoffLabel.trim()), v.handoffLabel],
    [handoff && Boolean(f.handoffAgentName.trim()), v.teamName],
    [Boolean(ownText(ctx, "refusal", f.refusalMessage)), v.refusalMessage],
    [handoff && Boolean(ownText(ctx, "handoff", f.handoffMessage)), v.message],
  ];
  return wanted.filter(([want, text]) => want && !text.trim()).length;
}

/** The configuration in the form, as the API takes it (AssistantConfig). */
export interface Config {
  name: string;
  instructions: string;
  modelAlias: string;
  mainLanguage: string | null;
  texts: Record<string, Record<string, unknown>>;
  greeting: string;
  suggestions: string[];
  placeholder: string | null;
  disclaimer: string | null;
  sourceIds: string[];
  suggestionSources: { feedSourceId: string | null; verifiedAnswers: boolean };
  groundedOnly: boolean;
  mcpServerIds: string[];
  actionIds: string[];
  followUps: boolean;
  queryRewrite: boolean;
  agenticSearch: boolean;
  clientTools: boolean;
  redactPii: boolean;
  memory: boolean;
  playbookIds: string[];
  style: { tone: string; length: string; timeZone: string | null; quotesMinRelevance: number | null; address: string };
  handoff: {
    enabled: boolean;
    message: string;
    url: string | null;
    label: string | null;
    agentName: string | null;
    messages: Record<string, string>;
    confirm: boolean;
    waitMinutes: number;
    afterWait: string;
    phone: string | null;
    email: string | null;
  };
  guardrails: {
    blockedTerms: string[];
    blockedTopics: string[];
    moderation: boolean;
    promptInjection: boolean;
    checkAnswers: boolean;
    refusalMessage: string;
    supportMessage?: string;
  };
  officialSources: OfficialSources;
  lawSources: LawSources;
}

/** The lists of items an assistant uses: compared as sets (the order of ticking is no change). */
export const ID_LISTS = ["sourceIds", "actionIds", "mcpServerIds", "playbookIds"] as const;

const orNull = (v: string): string | null => v.trim() || null;

/**
 * The configuration the form holds. `opened`: the form as it first showed the saved assistant (a visitor text left as
 * shown goes back as stored); `saved`: that assistant, for what the form does not show (a version's other texts, the
 * support message, the law articles chosen through the API).
 */
export function configOf(f: AssistantForm, opened: AssistantForm | null, saved: Assistant | null, ctx: FormContext): Config {
  const texts: Record<string, Record<string, unknown>> = {};
  for (const code of f.codes) {
    const v = versionValue(saved?.texts?.[code] as Record<string, unknown> | undefined, f.versions[code] ?? EMPTY_VERSION);
    if (Object.keys(v).length) texts[code] = v;
  }
  const messages: Record<string, string> = Object.fromEntries(f.codes.map((c): [string, string] => [c, (f.versions[c]?.message ?? "").trim()]).filter(([, x]) => x));
  const law = saved?.lawSources ?? DEFAULT_LAW_SOURCES;
  return {
    name: f.name.trim(),
    instructions: f.instructions,
    modelAlias: f.modelAlias,
    mainLanguage: f.mainLanguage || null,
    texts,
    greeting: f.greeting,
    suggestions: lines(f.suggestions),
    placeholder: orNull(f.placeholder),
    disclaimer: orNull(f.disclaimer),
    sourceIds: f.sourceIds,
    suggestionSources: { feedSourceId: f.feedSourceId || null, verifiedAnswers: f.verifiedAnswers },
    groundedOnly: f.groundedOnly,
    mcpServerIds: f.mcpServerIds,
    actionIds: f.actionIds,
    followUps: f.followUps,
    queryRewrite: f.queryRewrite,
    agenticSearch: f.agenticSearch,
    clientTools: f.clientTools,
    redactPii: f.redactPii,
    memory: f.memory,
    playbookIds: f.playbookIds,
    style: { tone: f.tone, length: f.length, timeZone: orNull(f.timeZone), quotesMinRelevance: f.quotesFloor === "" ? null : Number(f.quotesFloor), address: f.address },
    handoff: {
      enabled: f.handoffEnabled,
      message: visitorText(ctx, "handoff", f.handoffMessage, opened?.handoffMessage ?? null, saved?.handoff?.message),
      url: orNull(f.handoffUrl),
      label: orNull(f.handoffLabel),
      agentName: orNull(f.handoffAgentName),
      messages,
      confirm: f.handoffConfirm,
      waitMinutes: Number(f.handoffWaitMinutes),
      // One choice for now: shown as a line, not a list (1.0.47).
      afterWait: saved?.handoff?.afterWait ?? "contacts",
      phone: orNull(f.handoffPhone),
      email: orNull(f.handoffEmail),
    },
    guardrails: {
      blockedTerms: lines(f.blockedTerms),
      blockedTopics: lines(f.blockedTopics),
      moderation: f.moderation,
      promptInjection: f.promptInjection,
      checkAnswers: f.checkAnswers,
      refusalMessage: visitorText(ctx, "refusal", f.refusalMessage, opened?.refusalMessage ?? null, saved?.guardrails?.refusalMessage),
      // Not in the form: sent back as saved, so a save never resets it to the built-in one.
      ...(saved?.guardrails?.supportMessage ? { supportMessage: saved.guardrails.supportMessage } : {}),
    },
    officialSources: {
      enabled: f.officialEnabled,
      domains: lines(f.officialDomains),
      perConversation: Number(f.officialPerConversation),
      perDay: Number(f.officialPerDay),
    },
    // The articles chosen for common questions are set through the API: kept as saved.
    lawSources: { ...law, enabled: f.lawEnabled, perConversation: Number(f.lawPerConversation), perDay: Number(f.lawPerDay) },
  };
}

/** Values compared as the server does: object keys in any order are the same. */
export const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

/** Whether a setting is the same in two configurations (lists of items in any order). */
export function sameSetting(key: string, a: unknown, b: unknown): boolean {
  if ((ID_LISTS as readonly string[]).includes(key) && Array.isArray(a) && Array.isArray(b)) {
    const x = new Set(a as string[]);
    const y = new Set(b as string[]);
    return x.size === y.size && [...x].every((id) => y.has(id));
  }
  return stable(a) === stable(b);
}

/** The settings that differ between two configurations, by their key in the API. */
export function changedSettings(before: Config, after: Config): (keyof Config)[] {
  return (Object.keys(after) as (keyof Config)[]).filter((k) => !sameSetting(k, before[k], after[k]));
}

/**
 * The body of PATCH /assistants/{id}: only the settings the person changed (the others stay as saved, items someone
 * else attached meanwhile too), the handoff's other languages only when they changed, and the revision read.
 */
export function patchBody(f: AssistantForm, opened: AssistantForm, saved: Assistant, ctx: FormContext, extra: { revision?: number; changeNote?: string } = {}): Record<string, unknown> {
  const was = configOf(opened, opened, saved, ctx);
  const now = configOf(f, opened, saved, ctx);
  const body: Record<string, unknown> = {};
  for (const k of changedSettings(was, now)) body[k] = now[k];
  if (body.handoff && stable(was.handoff.messages) === stable(now.handoff.messages)) {
    const { messages: _same, ...rest } = now.handoff;
    body.handoff = rest;
  }
  const note = extra.changeNote?.trim();
  return { ...body, ...(note ? { changeNote: note } : {}), ...(extra.revision !== undefined ? { revision: extra.revision } : {}) };
}

/** The body of POST /assistants. */
export function createBody(f: AssistantForm, ctx: FormContext, changeNote = ""): Record<string, unknown> {
  const note = changeNote.trim();
  return { ...configOf(f, null, null, ctx), ...(f.templateId ? { templateId: f.templateId } : {}), ...(note ? { changeNote: note } : {}) };
}

/** What Prova sends: the saved assistant (if any) changed by everything the form holds, also unsaved. */
export function previewDraft(f: AssistantForm, opened: AssistantForm | null, saved: Assistant | null, ctx: FormContext, unnamed: string) {
  const draft = configOf(f, opened, saved, ctx);
  return { ...(saved ? { assistantId: saved.id } : {}), draft: { ...draft, name: draft.name || unnamed } };
}

const isPlain = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** `mine` over `saved` where it differs from `opened`, key by key and inside objects; a key `mine` dropped is dropped. */
function merge(opened: unknown, mine: unknown, saved: unknown): unknown {
  if (isPlain(opened) && isPlain(mine) && isPlain(saved)) {
    const out: Record<string, unknown> = { ...saved };
    for (const k of new Set([...Object.keys(opened), ...Object.keys(mine)])) {
      if (!(k in mine)) {
        delete out[k];
        continue;
      }
      if (!(k in opened)) {
        out[k] = mine[k];
        continue;
      }
      const v = merge(opened[k], mine[k], saved[k]);
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
    return out;
  }
  return stable(opened) === stable(mine) ? saved : mine;
}

/**
 * After someone else saved the assistant: the saved values, with every field this person changed since the form
 * opened put back (C15, "Reload and keep my changes"); also the fields both changed keep this person's value, which
 * they see. A language either of them added stays, one this person removed goes.
 */
export function keepMyChanges(opened: AssistantForm, mine: AssistantForm, saved: AssistantForm): AssistantForm {
  const out = merge(opened, mine, saved) as AssistantForm;
  const codes = out.codes.filter((c) => out.versions[c]);
  for (const c of Object.keys(out.versions)) if (!codes.includes(c)) codes.push(c);
  return { ...out, codes };
}

/** Whether the form holds changes not saved yet. */
export const formChanged = (a: AssistantForm, b: AssistantForm): boolean => stable(a) !== stable(b);

/** The revision of an assistant (its version): sent back with a save. */
export const revisionOf = (a: Pick<Assistant, "revision" | "version">): number => (typeof a.revision === "number" && a.revision > 0 ? a.revision : a.version);

/**
 * The official websites with the starting list of public administrations added after them: the ones written first, in
 * their order, then those of the list not there yet (a domain is matched as the server reads it: without www.).
 */
export function withPublicAdministration(text: string): string {
  const have = lines(text);
  const key = (d: string) =>
    d
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
      .replace(/[/?#].*$/, "")
      .replace(/^www\./, "");
  const known = new Set(have.map(key));
  return [...have, ...PUBLIC_ADMINISTRATION_DOMAINS.filter((d) => !known.has(d))].join("\n");
}

/** A rule of a list typed one per line (the API's limits), checked before a save. */
export interface ListRule {
  max: number;
  maxLength: number;
  minLength?: number;
}

/** The lists with limits, by their API path. */
export const LIST_RULES: Record<string, ListRule> = {
  suggestions: { max: 6, maxLength: 120 },
  "guardrails.blockedTopics": { max: 30, maxLength: 200, minLength: 3 },
  "guardrails.blockedTerms": { max: 500, maxLength: 100 },
  "officialSources.domains": { max: 40, maxLength: 253 },
};

/** What is wrong with a list: too many lines, a line too long or too short; null when nothing is. */
export function listProblem(text: string, rule: ListRule): { kind: "many"; over: number } | { kind: "long" | "short"; line: number } | null {
  const items = lines(text);
  if (items.length > rule.max) return { kind: "many", over: items.length - rule.max };
  const long = items.findIndex((x) => x.length > rule.maxLength);
  if (long >= 0) return { kind: "long", line: long + 1 };
  const short = rule.minLength ? items.findIndex((x) => x.length < rule.minLength!) : -1;
  if (short >= 0) return { kind: "short", line: short + 1 };
  return null;
}

/** A host name as the server takes it (OfficialDomain), after it reduces an address to its host. */
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** The line numbers (from 1) of official websites that are not a web address or a host name at all. */
export function badDomains(text: string): number[] {
  return lines(text).flatMap((d, i) => {
    const host = d
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
      .replace(/[/?#].*$/, "")
      .replace(/:\d+$/, "")
      .replace(/^\*\./, "")
      .replace(/\.$/, "");
    // A name in another script is checked by the server, which turns it into its ASCII form.
    return /[^\x00-\x7f]/.test(host) || HOST.test(host) ? [] : [i + 1];
  });
}

/** The language notes before a save, as data (views/assistants.js languageNotes): the page says them in words. */
export type LanguageNote =
  | { kind: "choose-main" }
  | { kind: "main-has-version"; code: string }
  | { kind: "widget-without"; widget: string; widgetLanguage: string; mainLanguage: string };

export function languageNotes(f: AssistantForm, widgets: readonly { name: string; language: string | null }[]): LanguageNote[] {
  const lang = f.mainLanguage || null;
  const out: LanguageNote[] = [];
  const shown = (code: string) => {
    const v = f.versions[code];
    return v ? onScreen(v) : false;
  };
  if (!lang && f.codes.some(shown)) out.push({ kind: "choose-main" });
  if (lang && f.codes.includes(lang)) out.push({ kind: "main-has-version", code: lang });
  // A widget in another language with no version in it shows these texts under its own interface.
  for (const w of lang ? widgets : []) if (w.language && w.language !== lang && !shown(w.language)) out.push({ kind: "widget-without", widget: w.name, widgetLanguage: w.language, mainLanguage: lang! });
  return out;
}

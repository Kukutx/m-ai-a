/**
 * An assistant's parts as the pack's sections hold them, read from the database. The forms here are "resolved": the
 * addresses the server calls are written out and request headers carry their names with empty values. An export
 * turns them into inputs (`${name}`); an import compares them with the file's.
 */
import {
  PackAction,
  PackAssistant,
  PackEvalSuite,
  PackMcpServer,
  PackPlaybook,
  PackSource,
  PackWidget,
  type PackSection,
} from "@m-ai-a/protocol";
import type { z } from "zod";
import type { ActionRow } from "../actions/actions.js";
import type { Sql } from "../db/pool.js";
import { answerLanguagesOf, feedSettingsOf, suggestionSourcesOf, themeOf, toAssistant, widgetLocaleOf, widgetTextsOf, type AssistantRow, type SourceRow, type WidgetRow } from "../db/store.js";
import type { CaseRow, SuiteRow } from "../evals/evals.js";
import { answerKey, questionLines } from "../knowledge/answerText.js";
import type { McpServerRow } from "../mcp/servers.js";
import type { PlaybookRow } from "../playbooks/playbooks.js";
import { formChecksum, suggestedAddress, type AddressKind } from "./form.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
export type Form = Record<string, unknown>;

/** The link kind of each section (pack_links.kind). */
export const KIND: Record<PackSection, LinkKind> = {
  assistant: "assistant",
  widgets: "widget",
  sources: "source",
  actions: "action",
  mcpServers: "mcp_server",
  playbooks: "playbook",
  evalSuites: "eval_suite",
};
export type LinkKind = "assistant" | "widget" | "source" | "action" | "mcp_server" | "playbook" | "eval_suite";

/** Sections whose objects are found by their machine name, which is also their slug. */
export const NAMED: ReadonlySet<PackSection> = new Set(["actions", "mcpServers", "playbooks"]);

/** A document id (`doc_` and a ULID), as a test case may name an expected source. */
export const DOCUMENT_ID = /^doc_[0-9a-hjkmnp-tv-z]{26}$/i;

export interface AnswerLite {
  question: string;
  answer: string;
  question_from_visitor: boolean;
}

export interface SuiteWithCases extends SuiteRow {
  cases: CaseRow[];
}

/** One assistant and everything it uses. */
export interface Parts {
  assistant: AssistantRow;
  widgets: WidgetRow[];
  /** The sources it searches, then its feed of suggested questions. */
  sources: SourceRow[];
  actions: ActionRow[];
  mcpServers: McpServerRow[];
  playbooks: PlaybookRow[];
  suites: SuiteWithCases[];
  /** Verified answers of its `answers` sources, by source id. */
  answers: Map<string, AnswerLite[]>;
  /** Uploaded documents of its `manual` sources, by source id. */
  documents: Map<string, number>;
}

const byCreated = <R extends { created_at: Date; id: string }>(rows: R[]) =>
  [...rows].sort((a, b) => a.created_at.getTime() - b.created_at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

export async function readSources(sql: Tx, tenantId: string, ids: string[]): Promise<SourceRow[]> {
  if (!ids.length) return [];
  return sql<SourceRow[]>`SELECT * FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id = ANY(${ids})`;
}
export async function readWidgets(sql: Tx, tenantId: string, where: { ids?: string[]; assistantId?: string }): Promise<WidgetRow[]> {
  return sql<WidgetRow[]>`SELECT * FROM widgets WHERE tenant_id = ${tenantId}
    ${where.ids ? sql`AND id = ANY(${where.ids})` : sql``} ${where.assistantId ? sql`AND assistant_id = ${where.assistantId}` : sql``}`;
}
export async function readActions(sql: Tx, tenantId: string, where: { ids?: string[]; names?: string[] }): Promise<ActionRow[]> {
  if (!where.ids?.length && !where.names?.length) return [];
  return sql<ActionRow[]>`SELECT * FROM actions WHERE tenant_id = ${tenantId} AND (id = ANY(${where.ids ?? []}) OR name = ANY(${where.names ?? []}))`;
}
export async function readMcpServers(sql: Tx, tenantId: string, where: { ids?: string[]; names?: string[] }): Promise<McpServerRow[]> {
  if (!where.ids?.length && !where.names?.length) return [];
  return sql<McpServerRow[]>`SELECT * FROM mcp_servers WHERE tenant_id = ${tenantId} AND (id = ANY(${where.ids ?? []}) OR name = ANY(${where.names ?? []}))`;
}
export async function readPlaybooks(sql: Tx, tenantId: string, where: { ids?: string[]; names?: string[] }): Promise<PlaybookRow[]> {
  if (!where.ids?.length && !where.names?.length) return [];
  return sql<PlaybookRow[]>`SELECT * FROM playbooks WHERE tenant_id = ${tenantId} AND (id = ANY(${where.ids ?? []}) OR name = ANY(${where.names ?? []}))`;
}
export async function readSuites(sql: Tx, tenantId: string, where: { ids?: string[]; assistantId?: string }): Promise<SuiteWithCases[]> {
  const suites = await sql<SuiteRow[]>`SELECT * FROM eval_suites WHERE tenant_id = ${tenantId}
    ${where.ids ? sql`AND id = ANY(${where.ids})` : sql``} ${where.assistantId ? sql`AND assistant_id = ${where.assistantId}` : sql``}`;
  if (!suites.length) return [];
  const cases = await sql<CaseRow[]>`SELECT * FROM eval_cases WHERE tenant_id = ${tenantId} AND suite_id = ANY(${suites.map((x) => x.id)}) ORDER BY created_at, id`;
  return suites.map((x) => ({ ...x, cases: cases.filter((c) => c.suite_id === x.id) }));
}
export async function readAnswers(sql: Tx, tenantId: string, sourceIds: string[]): Promise<Map<string, AnswerLite[]>> {
  const out = new Map<string, AnswerLite[]>(sourceIds.map((id) => [id, []]));
  if (!sourceIds.length) return out;
  const rows = await sql<(AnswerLite & { source_id: string })[]>`
    SELECT source_id, question, answer, question_from_visitor FROM verified_answers WHERE tenant_id = ${tenantId} AND source_id = ANY(${sourceIds})`;
  for (const r of rows) out.get(r.source_id)?.push(r);
  return out;
}

/** The assistant's parts. Ids it lists that no longer exist are left out (it cannot use them either). */
export async function readParts(sql: Tx, tenantId: string, assistant: AssistantRow): Promise<Parts> {
  const feedId = suggestionSourcesOf(assistant).feedSourceId;
  const sourceIds = [...assistant.source_ids, ...(feedId && !assistant.source_ids.includes(feedId) ? [feedId] : [])];
  const [sources, widgets, actions, mcpServers, playbooks, suites] = await Promise.all([
    readSources(sql, tenantId, sourceIds),
    readWidgets(sql, tenantId, { assistantId: assistant.id }),
    readActions(sql, tenantId, { ids: assistant.action_ids }),
    readMcpServers(sql, tenantId, { ids: assistant.mcp_server_ids }),
    readPlaybooks(sql, tenantId, { ids: assistant.playbook_ids ?? [] }),
    readSuites(sql, tenantId, { assistantId: assistant.id }),
  ]);
  const answersIds = sources.filter((x) => x.type === "answers").map((x) => x.id);
  const manualIds = sources.filter((x) => x.type === "manual").map((x) => x.id);
  const answers = await readAnswers(sql, tenantId, answersIds);
  const documents = new Map<string, number>(manualIds.map((id) => [id, 0]));
  if (manualIds.length) {
    const counts = await sql<{ source_id: string; n: string }[]>`
      SELECT source_id, count(*) AS n FROM documents WHERE tenant_id = ${tenantId} AND source_id = ANY(${manualIds}) GROUP BY source_id`;
    for (const c of counts) documents.set(c.source_id, Number(c.n));
  }
  const order = new Map(sourceIds.map((id, i) => [id, i]));
  return {
    assistant,
    widgets: byCreated(widgets),
    sources: [...sources].sort((a, b) => order.get(a.id)! - order.get(b.id)!),
    actions: byCreated(actions),
    mcpServers: byCreated(mcpServers),
    playbooks: byCreated(playbooks),
    suites: byCreated(suites),
    answers,
    documents,
  };
}

/** The value as the section's type reads it, with its defaults; as it is when it no longer passes today's rules. */
function filled(schema: z.ZodType, value: Form): Form {
  const r = schema.safeParse(value);
  return r.success ? (r.data as Form) : value;
}

const headerNames = (names: string[] | undefined) => Object.fromEntries([...(names ?? [])].sort().map((n) => [n, ""]));

/** Ids of the assistant's parts by what the pack calls them: slugs, or machine names. */
export interface Names {
  sources: Map<string, string>;
  actions: Map<string, string>;
  mcpServers: Map<string, string>;
  playbooks: Map<string, string>;
}

/**
 * The assistant as its pack section: the API's own form with its ids as slugs or machine names. Built from toAssistant,
 * so a field the API gains is in the pack with no change here; what PackAssistant does not hold (id, version, dates) is
 * dropped by its schema.
 */
export function assistantForm(r: AssistantRow, names: Names): Form {
  const { sourceIds, actionIds, mcpServerIds, playbookIds, suggestionSources, ...a } = toAssistant(r);
  const pick = (ids: string[], m: Map<string, string>) => ids.flatMap((id) => (m.has(id) ? [m.get(id)!] : []));
  return filled(PackAssistant, {
    ...a,
    templateId: a.templateId ?? null,
    sources: pick(sourceIds, names.sources),
    actions: pick(actionIds, names.actions),
    mcpServers: pick(mcpServerIds, names.mcpServers),
    playbooks: pick(playbookIds, names.playbooks),
    suggestionSources: {
      feedSource: suggestionSources.feedSourceId ? (names.sources.get(suggestionSources.feedSourceId) ?? null) : null,
      verifiedAnswers: suggestionSources.verifiedAnswers,
    },
  });
}

/** A widget as its pack section: every field of WidgetInput but those of the installation (PACK_LEFT_OUT). */
export function widgetForm(r: WidgetRow, slug: string): Form {
  return filled(PackWidget, {
    slug,
    kind: r.kind ?? "website",
    name: r.name,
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
    access: r.access,
    signInUrl: r.sign_in_url,
    signInMessage: r.sign_in_message,
    texts: widgetTextsOf(r),
    answerLanguages: answerLanguagesOf(r),
  });
}

/** A verified answer as a pack holds it, and its key (the first question line, as the product's own import matches). */
export const answerForm = (a: AnswerLite): Form => ({ question: a.question, answer: a.answer, questionFromVisitor: a.question_from_visitor });
/** A file's answer as it would be stored. */
export const storedAnswer = (a: { question: string; answer: string; questionFromVisitor?: boolean | undefined }): Form => ({
  question: questionLines(a.question).join("\n"),
  answer: a.answer.trim(),
  ...(a.questionFromVisitor !== undefined ? { questionFromVisitor: a.questionFromVisitor } : {}),
});
export const answerRowKey = (a: { question: string }) => answerKey(a.question);

export function sourceForm(r: SourceRow, slug: string, answers: AnswerLite[] | undefined): Form {
  const base: Form = {
    slug,
    name: r.name,
    type: r.type,
    description: r.description ?? null,
    url: r.url,
    access: r.access,
    maxPages: r.max_pages,
    syncIntervalHours: r.sync_interval_hours,
  };
  if (r.type === "api" && r.config) {
    const { headerNames: names, headersUnreadable: _u, ...config } = r.config as typeof r.config & { headersUnreadable?: boolean };
    base.config = { ...config, headers: headerNames(names) };
  }
  if (r.type === "suggestions") {
    const f = feedSettingsOf(r);
    if (f) base.feed = { itemsPath: f.itemsPath, fields: f.fields, ...(f.language ? { language: f.language } : {}), pagination: f.pagination, headers: headerNames(f.headerNames) };
  }
  if (r.type === "answers") {
    base.answers = (answers ?? [])
      .map(answerForm)
      .sort((a, b) => compare(answerKey(a.question as string), answerKey(b.question as string)) || compare(a.question as string, b.question as string) || compare(a.answer as string, b.answer as string));
  }
  return filled(PackSource, base);
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function actionForm(r: ActionRow): Form {
  return filled(PackAction, {
    name: r.name,
    title: r.title,
    description: r.description,
    parameters: r.parameters,
    method: r.method,
    url: r.url,
    headers: headerNames(r.header_names),
    confirm: r.confirm,
    requireUser: r.require_user,
    timeoutMs: r.timeout_ms,
  });
}

export function mcpForm(r: McpServerRow): Form {
  return filled(PackMcpServer, {
    name: r.name,
    title: r.title,
    url: r.url,
    headers: headerNames(r.header_names),
    confirm: r.confirm,
    requireUser: r.require_user,
    allowedTools: r.allowed_tools,
  });
}

export const playbookForm = (r: PlaybookRow): Form =>
  filled(PackPlaybook, { name: r.name, title: r.title, description: r.description, instructions: r.instructions, enabled: r.enabled });

/** A test case as a pack holds it; `docs` gives the address or title of a document id it names. */
export function caseForm(c: CaseRow, docs: ReadonlyMap<string, string>): Form {
  return {
    question: c.question,
    expectedAnswer: c.expected_answer,
    mustInclude: c.must_include,
    mustNotInclude: c.must_not_include,
    expectedSources: c.expected_sources.map((x) => (DOCUMENT_ID.test(x) ? (docs.get(x.toLowerCase()) ?? x) : x)),
    expectedOutcome: c.expected_outcome,
    access: c.access,
    tags: c.tags,
    history: c.history ?? [],
  };
}

/** A test case's key: its question, earlier turns and access groups together. */
export const caseKey = (c: { question: string; history?: unknown; access?: string[] }): string =>
  JSON.stringify([c.question.trim(), c.history ?? [], [...(c.access ?? [])].sort()]);

export function suiteForm(r: SuiteWithCases, slug: string, docs: ReadonlyMap<string, string>): Form {
  return filled(PackEvalSuite, { slug, name: r.name, description: r.description, cases: r.cases.map((c) => caseForm(c, docs)) });
}

/** The address or title of each document a test case names by id, by the id in lower case. */
export async function documentRefs(sql: Tx, tenantId: string, suites: SuiteWithCases[]): Promise<Map<string, string>> {
  const ids = [...new Set(suites.flatMap((x) => x.cases.flatMap((c) => c.expected_sources.filter((e) => DOCUMENT_ID.test(e)).map((e) => e.toLowerCase()))))];
  if (!ids.length) return new Map();
  const rows = await sql<{ id: string; title: string; url: string | null }[]>`
    SELECT id, title, url FROM documents WHERE tenant_id = ${tenantId} AND lower(id) = ANY(${ids})`;
  return new Map(rows.map((r) => [r.id.toLowerCase(), r.url ?? r.title]));
}

/**
 * The paths of a section object's addresses and request headers: `url`, and the header maps of an action, an MCP
 * server, an api source (`config.headers`) and a feed (`feed.headers`).
 */
export function headerMaps(section: PackSection, form: Form): { path: string[]; headers: Record<string, string> }[] {
  const at = (path: string[]) => {
    let v: unknown = form;
    for (const p of path) v = v && typeof v === "object" ? (v as Form)[p] : undefined;
    return v && typeof v === "object" && !Array.isArray(v) ? { path, headers: v as Record<string, string> } : null;
  };
  const paths: string[][] = section === "actions" || section === "mcpServers" ? [["headers"]] : section === "sources" ? [["config", "headers"], ["feed", "headers"]] : [];
  return paths.flatMap((p) => at(p) ?? []);
}

/** Sections whose objects hold an address the server calls. */
export const CALLS: ReadonlySet<PackSection> = new Set(["sources", "actions", "mcpServers"]);

/** Sources whose pages are read and cited: their address's path is public. Every other address may carry a key anywhere. */
const CRAWLED = new Set(["url", "sitemap", "website"]);

/** How much of an object's address a file may suggest (AddressKind). */
export const addressKind = (section: PackSection, form: Form): AddressKind => (section === "sources" && CRAWLED.has(String(form.type)) ? "path" : "origin");

/**
 * The form an object's link keeps the checksum of, and an import compares: the address as an export suggests it
 * (never a user name, query string or fragment, and only the origin where the path may hold a key) and header names
 * only, so no key is in it.
 */
export function comparable(section: PackSection, form: Form): Form {
  const out: Form = structuredClone(form);
  if (CALLS.has(section) && typeof out.url === "string") out.url = suggestedAddress(out.url, addressKind(section, out)).suggested;
  for (const { path } of headerMaps(section, out)) {
    let o: Form = out;
    for (const p of path.slice(0, -1)) o = o[p] as Form;
    o[path.at(-1)!] = headerNames(Object.keys(o[path.at(-1)!] as Form));
  }
  delete out.slug;
  return out;
}

export const linkChecksum = (section: PackSection, form: Form): string => formChecksum(comparable(section, form));

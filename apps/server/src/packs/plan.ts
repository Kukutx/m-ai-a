/**
 * The dry run of an import (docs/export-import.md): what a pack would create and change here, the safeguards it would
 * weaken, every outside address, the inputs still needed and what blocks it. It runs in a read-only transaction:
 * nothing is written to the configuration and nothing outside is called (no address is read, no model is asked).
 */
import {
  guardKept,
  guardWeaker,
  Pack,
  PACK_FORMAT,
  PACK_FEATURES,
  PACK_FORMAT_VERSION,
  PACK_GUARDS,
  PACK_LIMITS,
  PACK_SECTIONS,
  PackAnswer,
  PackCase,
  PackInput,
  type ImportAction,
  type ImportAttached,
  type ImportDecision,
  type ImportInputState,
  type ImportIssue,
  type ImportObject,
  type ImportPlan,
  type ImportRequest,
  type ImportRows,
  type PackSection,
} from "@m-ai-a/protocol";
import { z } from "zod";
import type { ActionRow } from "../actions/actions.js";
import { publicSuffixWildcard } from "../auth/origin.js";
import type { Sql } from "../db/pool.js";
import { getAssistant, suggestionSourcesOf, type AssistantRow, type SourceRow, type WidgetRow } from "../db/store.js";
import { issueDetail } from "../http/define.js";
import { RESERVED_TOOL_NAMES } from "../http/routes/adminAgent.js";
import { badRequest, notFound } from "../lib/errors.js";
import { isSupportedSchema } from "../lib/jsonSchema.js";
import type { McpServerRow } from "../mcp/servers.js";
import { PRIVATE_ALIAS, type ModelRegistry } from "../models/registry.js";
import type { PlaybookRow } from "../playbooks/playbooks.js";
import { FEED_MAX_SYNC_HOURS } from "../suggestions/feed.js";
import { templateById } from "../templates/assistants.js";
import { canonicalJson, compactSize, formChecksum, hostOf, originOf, packChecksum, pathOf, stringsOf, suggestedAddress } from "./form.js";
import { linksOf, type LinkRow } from "./links.js";
import {
  actionForm,
  addressKind,
  answerForm,
  answerRowKey,
  assistantForm,
  CALLS,
  caseForm,
  caseKey,
  DOCUMENT_ID,
  documentRefs,
  headerMaps,
  KIND,
  linkChecksum,
  mcpForm,
  NAMED,
  playbookForm,
  readActions,
  readAnswers,
  readMcpServers,
  readParts,
  readPlaybooks,
  readSources,
  readSuites,
  readWidgets,
  sourceForm,
  storedAnswer,
  suiteForm,
  widgetForm,
  type Form,
  type Names,
  type Parts,
  type SuiteWithCases,
} from "./objects.js";
import { answerProblem, checkPlaceholders, fill, placeholderInHost, placeKey, type Use } from "./placeholders.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface PlanDeps {
  sql: Sql;
  models: ModelRegistry;
  /** This product's version (minProductVersion is compared with it). */
  version: string;
}

/** Keys that change objects in memory: refused anywhere in a file. */
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
/** What a file never holds, for a person to set by hand afterwards. */
export const NOT_IN_FILE = ["allowed_origins", "daily_budget", "tools_on", "model_order", "tenant_settings", "webhooks", "api_keys", "single_sign_on"];
/** Sections whose objects other assistants may use too. */
const SHARED: ReadonlySet<PackSection> = new Set(["sources", "actions", "mcpServers", "playbooks"]);
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`()[\]{}]+/gi;

const issue = (code: string, path: string | null, message: string, details?: Record<string, unknown>): ImportIssue => ({ code, path, message, ...(details ? { details } : {}) });
const isObject = (v: unknown): v is Form => !!v && typeof v === "object" && !Array.isArray(v);
const join = (path: string, k: string | number) => (path ? `${path}.${k}` : String(k));

/** A zod problem of the file as a `file_invalid` blocker. */
function fileInvalid(i: z.core.$ZodIssue, prefix = ""): ImportIssue {
  const { path, message, ...details } = issueDetail(i) as { path: string; message: string } & Record<string, unknown>;
  return issue("file_invalid", join(prefix, path) || null, message, details);
}

// ---------------------------------------------------------------------------
// Checks of the raw file, before anything else
// ---------------------------------------------------------------------------

/** A JSON object, no deeper than the limit, without keys that change objects in memory. */
export function untrusted(raw: unknown): ImportIssue[] {
  if (!isObject(raw)) return [issue("file_invalid", null, "the file is not a JSON object", { reason: "not_an_object" })];
  const out: ImportIssue[] = [];
  const stack: { value: object; path: string; depth: number }[] = [{ value: raw, path: "", depth: 1 }];
  while (stack.length) {
    const { value, path, depth } = stack.pop()!;
    if (depth > PACK_LIMITS.depth) return [issue("file_invalid", path, `nested deeper than ${PACK_LIMITS.depth} levels`, { reason: "too_deep", limit: PACK_LIMITS.depth })];
    for (const [k, v] of Object.entries(value)) {
      const at = join(path, k);
      if (!Array.isArray(value) && FORBIDDEN_KEYS.has(k)) out.push(issue("file_invalid", at, `"${k}" is not allowed as a key`, { reason: "forbidden_key" }));
      if (v && typeof v === "object") stack.push({ value: v, path: at, depth: depth + 1 });
    }
  }
  return out;
}

/** True when version `a` (x.y.z) is newer than `b`. */
export function newerVersion(a: string, b: string): boolean {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** The format, its version, the product version the file needs and the features it requires. */
export function versionBlockers(raw: Form, product: string): ImportIssue[] {
  if (raw.format !== PACK_FORMAT) return [issue("format_unknown", "format", `not an ${PACK_FORMAT} file`, { format: typeof raw.format === "string" ? raw.format : null })];
  const fv = raw.formatVersion;
  if (typeof fv !== "number" || !Number.isInteger(fv) || fv < 1) return [issue("format_unknown", "formatVersion", "formatVersion must be a whole number from 1", { formatVersion: fv ?? null })];
  const out: ImportIssue[] = [];
  if (fv > PACK_FORMAT_VERSION) out.push(issue("format_newer", "formatVersion", `the file is format version ${fv}; this product reads up to ${PACK_FORMAT_VERSION}`, { formatVersion: fv, known: PACK_FORMAT_VERSION }));
  const min = raw.minProductVersion;
  if (typeof min === "string" && /^\d+\.\d+\.\d+$/.test(min) && newerVersion(min, product)) {
    out.push(issue("product_older", "minProductVersion", `the file needs version ${min} or later; this is ${product}`, { needs: min, product }));
  }
  if (Array.isArray(raw.requires)) {
    raw.requires.forEach((f, i) => {
      if (typeof f === "string" && !PACK_FEATURES.includes(f)) out.push(issue("requires_unknown", `requires.${i}`, `the file needs a feature this version does not know: ${f}`, { feature: f }));
    });
  }
  return out;
}

/** The counts of §3.1: more than a pack holds is refused, naming what is too many. */
export function countBlockers(raw: Form): ImportIssue[] {
  const out: ImportIssue[] = [];
  // The size an export refuses beyond (PACK_LIMITS.bytes): every export can be imported, and nothing bigger.
  const size = compactSize(raw);
  if (size > PACK_LIMITS.bytes) out.push(issue("too_large", null, `the file is ${size} bytes: at most ${PACK_LIMITS.bytes}`, { maximum: PACK_LIMITS.bytes, size }));
  const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  const over = (path: string, what: string, count: number, limit: number) => {
    if (count > limit) out.push(issue("too_many", path, `${count} ${what}: at most ${limit}`, { what, count, limit }));
  };
  for (const section of ["widgets", "sources", "actions", "mcpServers", "playbooks", "evalSuites", "inputs"] as const) over(section, section, len(raw[section]), PACK_LIMITS[section]);
  let answers = 0;
  (Array.isArray(raw.sources) ? raw.sources : []).forEach((s, i) => {
    const n = len(isObject(s) ? s.answers : undefined);
    answers += n;
    over(`sources.${i}.answers`, "answers", n, PACK_LIMITS.answersPerSource);
  });
  over("sources", "answers", answers, PACK_LIMITS.answers);
  (Array.isArray(raw.evalSuites) ? raw.evalSuites : []).forEach((s, i) => over(`evalSuites.${i}.cases`, "cases", len(isObject(s) ? s.cases : undefined), PACK_LIMITS.casesPerSuite));
  return out;
}

/** Paths of fields this version does not know (in the file, not in what the schema read). */
function unknownFields(raw: unknown, parsed: unknown, path: string, out: string[]): void {
  if (Array.isArray(raw) && Array.isArray(parsed)) raw.forEach((v, i) => unknownFields(v, parsed[i], join(path, i), out));
  else if (isObject(raw) && isObject(parsed)) {
    for (const [k, v] of Object.entries(raw)) {
      if (!Object.hasOwn(parsed, k)) out.push(join(path, k));
      else unknownFields(v, parsed[k], join(path, k), out);
    }
  }
}

/** Rules across the file: slugs once each, what the assistant lists is in the file, and the API's own rules. */
export function fileBlockers(pack: Pack): ImportIssue[] {
  const out: ImportIssue[] = [];
  const once = (section: string, list: string[]) => {
    const seen = new Set<string>();
    list.forEach((s, i) => {
      if (seen.has(s)) out.push(issue("slug_repeated", `${section}.${i}`, `"${s}" is in ${section} more than once`, { slug: s }));
      seen.add(s);
    });
  };
  once("widgets", pack.widgets.map((x) => x.slug));
  once("sources", pack.sources.map((x) => x.slug));
  once("evalSuites", pack.evalSuites.map((x) => x.slug));
  once("playbooks", pack.playbooks.map((x) => x.name));
  once("actions", pack.actions.map((x) => x.name));
  once("mcpServers", pack.mcpServers.map((x) => x.name));
  const sources = new Map(pack.sources.map((x) => [x.slug, x]));
  pack.assistant.sources.forEach((slug, i) => {
    const s = sources.get(slug);
    if (!s) out.push(issue("reference_unknown", `assistant.sources.${i}`, `no source "${slug}" in the file`, { slug }));
    else if (s.type === "suggestions") out.push(issue("file_invalid", `assistant.sources.${i}`, "a suggestions source is not searched: name it in suggestionSources.feedSource", { reason: "feed_as_knowledge", slug }));
  });
  const feed = pack.assistant.suggestionSources.feedSource;
  if (feed) {
    const s = sources.get(feed);
    if (!s) out.push(issue("reference_unknown", "assistant.suggestionSources.feedSource", `no source "${feed}" in the file`, { slug: feed }));
    else if (s.type !== "suggestions") out.push(issue("file_invalid", "assistant.suggestionSources.feedSource", "the feed must be a source of type suggestions", { reason: "not_a_feed", slug: feed }));
  }
  for (const section of ["actions", "mcpServers", "playbooks"] as const) {
    const names = new Set(pack[section].map((x) => x.name));
    pack.assistant[section].forEach((name, i) => {
      if (!names.has(name)) out.push(issue("reference_unknown", `assistant.${section}.${i}`, `no ${section} "${name}" in the file`, { name }));
    });
  }
  // row 51: what validateAssistantRefs checks (the template, the feed's type, the listed objects, the model order) is
  // checked here against the file itself, since nothing the dry run would create exists yet; the apply (step 4) calls
  // validateAssistantRefs(tx, …) from assistants/refs.ts in its transaction, after writing the objects.
  if (pack.assistant.templateId && !templateById(pack.assistant.templateId)) {
    out.push(issue("template_unknown", "assistant.templateId", `this version has no template "${pack.assistant.templateId}"`, { templateId: pack.assistant.templateId }));
  }
  pack.actions.forEach((a, i) => {
    if (RESERVED_TOOL_NAMES.has(a.name)) out.push(issue("file_invalid", `actions.${i}.name`, `"${a.name}" is a built-in tool name`, { reason: "reserved_name" }));
    if (!isSupportedSchema(a.parameters)) out.push(issue("file_invalid", `actions.${i}.parameters`, "parameters is not a supported JSON Schema", { reason: "parameters_unsupported" }));
  });
  // row 51: the source rules move into createSourceChecked; the apply (step 4) calls it in its transaction.
  pack.sources.forEach((s, i) => {
    if (s.type === "suggestions" && s.syncIntervalHours != null && s.syncIntervalHours > FEED_MAX_SYNC_HOURS) {
      out.push(issue("file_invalid", `sources.${i}.syncIntervalHours`, `a suggestions source is read at least every ${FEED_MAX_SYNC_HOURS} hours`, { reason: "feed_interval_too_long", maxHours: FEED_MAX_SYNC_HOURS }));
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Helpers on forms
// ---------------------------------------------------------------------------

const getAt = (form: Form, path: string): unknown => path.split(".").reduce<unknown>((v, k) => (isObject(v) ? v[k] : undefined), form);
function setAt(form: Form, path: string, value: unknown): void {
  const keys = path.split(".");
  let o: Form = form;
  for (const k of keys.slice(0, -1)) {
    if (!isObject(o[k])) o[k] = {};
    o = o[k] as Form;
  }
  o[keys.at(-1)!] = value;
}
const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** Keeps the target's value of a guard field; a parent the file lacks is the target's, whole (`theme.privacyAck`). */
function keepAt(planned: Form, target: Form, field: string, value: unknown): void {
  const parent = field.split(".").slice(0, -1).join(".");
  if (parent && !isObject(getAt(planned, parent)) && isObject(getAt(target, parent))) setAt(planned, parent, structuredClone(getAt(target, parent)));
  setAt(planned, field, value);
}

/** The fields that differ, as paths of at most two parts (`guardrails.moderation`). */
function diffPaths(a: unknown, b: unknown, path = "", depth = 0): string[] {
  if (same(a, b)) return [];
  if (depth < 2 && isObject(a) && isObject(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((k) => diffPaths(a[k], b[k], join(path, k), depth + 1));
  }
  return [path];
}
/** A form without what is not a field of the object itself: its slug and its rows. */
function fields(form: Form): Form {
  const { slug: _s, answers: _a, cases: _c, ...rest } = form;
  return rest;
}

type Row = { id: string; name: string } & Partial<Pick<SourceRow, "type">> & { assistant_id?: string; enabled?: boolean };

/** One object of the file and what the dry run plans for it. */
export interface PlannedObject {
  key: string;
  section: PackSection;
  slug: string;
  /** Its index in the file's section. */
  index: number;
  action: ImportAction;
  target: Row | null;
  matchedBy: "link" | "name" | "choice" | null;
  /** What the file says, its addresses filled in. */
  file: Form;
  /** What the object would be after the import (an update: the target with the file's changes and the rules of §5.4). */
  planned: Form;
  /** The address the server would call, when it is known. */
  url: string | null;
  out: ImportObject;
  /** The target's checksum now (for `state`). */
  targetChecksum: string | null;
}

export interface PlanDetail {
  pack: Pack;
  objects: PlannedObject[];
  uses: Use[];
}

// ---------------------------------------------------------------------------
// The dry run
// ---------------------------------------------------------------------------

/** The dry run. A replace of an assistant this tenant does not have is a 404. */
export async function planImport(deps: PlanDeps, tenantId: string, req: ImportRequest): Promise<ImportPlan> {
  return (await planDetail(deps, tenantId, req)).plan;
}

export async function planDetail(deps: PlanDeps, tenantId: string, req: ImportRequest): Promise<{ plan: ImportPlan; detail: PlanDetail | null }> {
  if (req.mode === "replace" && !req.assistantId) throw badRequest("a replace names the assistant it replaces (assistantId)", { reason: "assistant_needed" });
  // Read only, from one snapshot: a write here would fail, and every read sees the same moment.
  return deps.sql.begin("isolation level repeatable read read only", async (tx) => {
    const target = req.mode === "replace" ? await getAssistant(tx, tenantId, req.assistantId!) : null;
    if (req.mode === "replace" && !target) throw notFound("assistant");
    return plan(tx, deps, tenantId, req, target);
  }) as Promise<{ plan: ImportPlan; detail: PlanDetail | null }>;
}

async function plan(tx: Tx, deps: PlanDeps, tenantId: string, req: ImportRequest, T: AssistantRow | null): Promise<{ plan: ImportPlan; detail: PlanDetail | null }> {
  const raw = req.file;
  const doc = isObject(raw) ? raw : {};
  // The request's maps, own keys only: an input or a slug named "constructor" is not Object.prototype's.
  const given0 = new Map(Object.entries(req.inputs));
  const decisions = new Map(Object.entries(req.decisions));
  const attachedChoice = new Map(Object.entries(req.attached));
  const origins = new Map(Object.entries(req.origins));
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const head = (checksum: string): ImportPlan => ({
    pack: { id: str(doc.id) ?? "", name: str(doc.name) ?? "", version: str(doc.version), formatVersion: typeof doc.formatVersion === "number" ? doc.formatVersion : 0, checksum },
    mode: req.mode,
    assistantId: T?.id ?? null,
    lastImport: null,
    blockers: [],
    objects: [],
    attached: [],
    warnings: [],
    hosts: { server: [], links: [], texts: [] },
    inputs: [],
    modelAlias: { file: str(isObject(doc.assistant) ? doc.assistant.modelAlias : null) ?? "", use: null, needed: false },
    notInFile: NOT_IN_FILE,
    uploads: [],
    ready: false,
    state: "",
  });
  const stop = (blockers: ImportIssue[], checksum: string) => ({ plan: { ...head(checksum), blockers }, detail: null });

  // Before anything else: an object, its depth and keys, the format and versions, the counts, an assistant.
  let found = untrusted(raw);
  if (found.length) return stop(found, "");
  const checksum = packChecksum(doc);
  found = versionBlockers(doc, deps.version);
  if (!found.length) found = countBlockers(doc);
  if (!found.length && !isObject(doc.assistant)) found = [issue("no_assistant", "assistant", "a file without an assistant (parts only) cannot be imported by this version")];
  if (found.length) return stop(found, checksum);

  // Inputs and placeholders, then the whole file with its addresses filled in, by the API's rules.
  const declared = z.array(PackInput).safeParse(doc.inputs ?? []);
  if (!declared.success) return stop(declared.error.issues.map((i) => fileInvalid(i, "inputs")), checksum);
  const inputs = declared.data;
  const names = new Set<string>();
  const repeated = inputs.flatMap((i, n) => (names.has(i.name) || !names.add(i.name) ? [issue("file_invalid", `inputs.${n}.name`, `input "${i.name}" is declared twice`, { reason: "input_repeated" })] : []));
  if (repeated.length) return stop(repeated, checksum);
  const placed = checkPlaceholders(doc, inputs);
  if (placed.blockers.length) return stop(placed.blockers, checksum);
  const uses = placed.uses;

  const inputInvalid = new Map<string, string>();
  let answers = new Map(given0);
  let filled = fill(doc, inputs, uses, answers);
  let parsed = Pack.safeParse(filled.doc);
  if (!parsed.success) {
    // An answer that makes a field invalid is that input's problem (apply refuses it); the plan uses the suggestion.
    const fileIssues: ImportIssue[] = [];
    for (const i of parsed.error.issues) {
      const from = filled.from.get(placeKey(i.path as (string | number)[]));
      if (from?.by === "answer") inputInvalid.set(from.input, "input_invalid");
      else fileIssues.push(fileInvalid(i));
    }
    if (fileIssues.length) return stop(fileIssues, checksum);
    answers = new Map([...answers].filter(([k]) => !inputInvalid.has(k)));
    filled = fill(doc, inputs, uses, answers);
    parsed = Pack.safeParse(filled.doc);
    if (!parsed.success) return stop(parsed.error.issues.map((i) => fileInvalid(i)), checksum);
  }
  const pack = parsed.data;
  const result = head(checksum);
  const { blockers, warnings } = result;
  const unknown: string[] = [];
  unknownFields(filled.doc, pack, "", unknown);
  for (const p of unknown) warnings.push(issue("unknown_field", p, "this version does not know this field: it is not applied"));
  blockers.push(...fileBlockers(pack));
  for (const name of given0.keys()) {
    if (!inputs.some((i) => i.name === name)) warnings.push(issue("unknown_field", `inputs.${name}`, "the file declares no such input"));
  }

  // What the installation has: the target's parts and links, the objects the file names, the runs.
  const tParts: Parts | null = T ? await readParts(tx, tenantId, T) : null;
  const links: LinkRow[] = T ? await linksOf(tx, tenantId, T.id) : [];
  const linkBySlug = (kind: string, slug: string) => links.find((l) => l.kind === kind && l.slug === slug);
  const linkOf = (kind: string, id: string) => links.find((l) => l.kind === kind && l.object_id === id);
  const decisionOf = (key: string): ImportDecision => decisions.get(key) ?? {};

  const fileObjects: { section: Exclude<PackSection, "assistant">; slug: string; key: string; index: number; form: Form }[] = [];
  for (const section of PACK_SECTIONS) {
    if (section === "assistant") continue;
    (pack[section] as Form[]).forEach((form, index) => {
      const slug = (NAMED.has(section) ? form.name : form.slug) as string;
      fileObjects.push({ section, slug, key: `${section}/${slug}`, index, form });
    });
  }
  const wanted: Record<string, Set<string>> = Object.fromEntries(PACK_SECTIONS.map((s) => [s, new Set<string>()]));
  for (const fo of fileObjects) {
    const link = linkBySlug(KIND[fo.section], fo.slug);
    if (link) wanted[fo.section]!.add(link.object_id);
    const chosen = decisionOf(fo.key).target;
    if (chosen) wanted[fo.section]!.add(chosen);
  }
  const ids = (section: PackSection, own: { id: string }[] = []) => [...new Set([...wanted[section]!, ...own.map((r) => r.id)])];
  const [sourceRows, widgetRows, actionRows, mcpRows, playbookRows, suiteRows] = await Promise.all([
    readSources(tx, tenantId, ids("sources", tParts?.sources)),
    readWidgets(tx, tenantId, { ids: ids("widgets", tParts?.widgets) }),
    readActions(tx, tenantId, { ids: ids("actions", tParts?.actions), names: pack.actions.map((a) => a.name) }),
    readMcpServers(tx, tenantId, { ids: ids("mcpServers", tParts?.mcpServers), names: pack.mcpServers.map((a) => a.name) }),
    readPlaybooks(tx, tenantId, { ids: ids("playbooks", tParts?.playbooks), names: pack.playbooks.map((a) => a.name) }),
    readSuites(tx, tenantId, { ids: ids("evalSuites", tParts?.suites) }),
  ]);
  const rows: Record<Exclude<PackSection, "assistant">, Map<string, Row>> = {
    sources: new Map(sourceRows.map((r) => [r.id, r])),
    widgets: new Map(widgetRows.map((r) => [r.id, r])),
    actions: new Map(actionRows.map((r) => [r.id, r])),
    mcpServers: new Map(mcpRows.map((r) => [r.id, r])),
    playbooks: new Map(playbookRows.map((r) => [r.id, r as Row])),
    evalSuites: new Map(suiteRows.map((r) => [r.id, r])),
  };
  const answersBySource = await readAnswers(tx, tenantId, sourceRows.filter((r) => r.type === "answers").map((r) => r.id));
  const docs = await documentRefs(tx, tenantId, suiteRows);
  const others = await tx<(Pick<AssistantRow, "id" | "name" | "source_ids" | "action_ids" | "mcp_server_ids" | "playbook_ids" | "suggestion_sources">)[]>`
    SELECT id, name, source_ids, action_ids, mcp_server_ids, playbook_ids, suggestion_sources FROM assistants
    WHERE tenant_id = ${tenantId} ${T ? tx`AND id <> ${T.id}` : tx``} ORDER BY created_at, id`;
  const usedBy = (section: PackSection, id: string) =>
    others
      .filter((a) =>
        section === "sources"
          ? a.source_ids.includes(id) || suggestionSourcesOf(a).feedSourceId === id
          : section === "actions"
            ? a.action_ids.includes(id)
            : section === "mcpServers"
              ? a.mcp_server_ids.includes(id)
              : section === "playbooks" && (a.playbook_ids ?? []).includes(id),
      )
      .map((a) => ({ id: a.id, name: a.name }));
  const [last] = T
    ? await tx<{ id: string; created_at: Date; pack_id: string }[]>`
        SELECT id, created_at, pack_id FROM pack_runs WHERE tenant_id = ${tenantId} AND assistant_id = ${T.id} AND undone_at IS NULL
        ORDER BY created_at DESC LIMIT 1`
    : [];
  // The last imported file of this pack: what tells a row changed in the file from one changed here (§5.3).
  const [baseRun] = T
    ? await tx<{ id: string; file: Form }[]>`
        SELECT id, file FROM pack_runs WHERE tenant_id = ${tenantId} AND assistant_id = ${T.id} AND pack_id = ${pack.id}
          AND file IS NOT NULL AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1`
    : [];
  const baseObject = (section: PackSection, slug: string): Form | null => {
    const list = baseRun && Array.isArray(baseRun.file[section]) ? (baseRun.file[section] as unknown[]) : [];
    return (list.find((o) => isObject(o) && (NAMED.has(section) ? o.name : o.slug) === slug) as Form | undefined) ?? null;
  };
  if (last) result.lastImport = { runId: last.id, at: last.created_at.toISOString(), packId: last.pack_id };
  const ownPack = links.find((l) => l.kind === "assistant")?.pack_id;
  if (T && ownPack && ownPack !== pack.id) {
    warnings.push(issue("pack_differs", "id", "the assistant came from another pack: its links are written again from this one on apply", { assistantPack: ownPack, filePack: pack.id }));
  }

  const ownIds: Partial<Record<PackSection, Set<string>>> = tParts
    ? {
        sources: new Set(tParts.sources.map((r) => r.id)),
        widgets: new Set(tParts.widgets.map((r) => r.id)),
        evalSuites: new Set(tParts.suites.map((r) => r.id)),
      }
    : {};
  /** Widgets and suites belong to one assistant: only the target's can be updated. */
  const mayTarget = (section: PackSection, row: Row) => (section === "widgets" || section === "evalSuites" ? !!T && row.assistant_id === T.id : true);
  const formOf = (section: Exclude<PackSection, "assistant">, row: Row, slug: string): Form => {
    switch (section) {
      case "widgets":
        return widgetForm(row as unknown as WidgetRow, slug);
      case "sources":
        return sourceForm(row as unknown as SourceRow, slug, answersBySource.get(row.id));
      case "actions":
        return actionForm(row as unknown as ActionRow);
      case "mcpServers":
        return mcpForm(row as unknown as McpServerRow);
      case "playbooks":
        return playbookForm(row as unknown as PlaybookRow);
      case "evalSuites":
        return suiteForm(row as unknown as SuiteWithCases, slug, docs);
    }
  };
  const inputOfHeader = new Map(uses.filter((u) => u.field[0] !== "url").map((u) => [placeKey([u.section, u.index, ...u.field]), u.input]));
  const given = (name: string | undefined) => !!name && !!answers.get(name) && !answerProblem(inputs.find((i) => i.name === name)!, answers.get(name)!);

  // Each object of the file: its target, the decision, what changes.
  const objects: PlannedObject[] = [];
  for (const fo of fileObjects) {
    const { section, key } = fo;
    const decision = decisionOf(key);
    const flags: ImportIssue[] = [];
    let target: Row | null = null;
    let matchedBy: PlannedObject["matchedBy"] = null;
    if (decision.target) {
      const row = rows[section].get(decision.target);
      if (row && mayTarget(section, row)) {
        target = row;
        matchedBy = "choice";
      } else blockers.push(issue("target_not_found", `decisions.${key}.target`, "there is no such object to point to here", { key, target: decision.target }));
    } else {
      const link = linkBySlug(KIND[section], fo.slug);
      const linked = link ? rows[section].get(link.object_id) : undefined;
      if (linked && mayTarget(section, linked)) {
        target = linked;
        matchedBy = "link";
      } else if (NAMED.has(section)) {
        const byName = [...rows[section].values()].find((r) => r.name === fo.slug);
        if (byName) {
          target = byName;
          matchedBy = "name";
        }
      } else if (T) {
        const own = [...rows[section].values()].filter((r) => ownIds[section]?.has(r.id) && r.name === fo.form.name && (section !== "sources" || r.type === fo.form.type));
        if (own.length === 1) {
          target = own[0]!;
          matchedBy = "name";
        }
      }
    }
    // A machine name is unique: an object that has it cannot be created again.
    const nameHolder = NAMED.has(section) ? [...rows[section].values()].find((r) => r.name === fo.slug) : undefined;
    const shared = target && SHARED.has(section) ? usedBy(section, target.id) : [];
    let action: ImportAction = target ? (shared.length ? "keep" : "update") : "create";
    if (decision.action === "create") {
      if (nameHolder) blockers.push(issue("name_taken", `decisions.${key}.action`, `an object named "${fo.slug}" exists here: update or keep it`, { key, id: nameHolder.id }));
      else action = "create";
    } else if (decision.action) {
      if (target) action = decision.action;
      else blockers.push(issue("target_not_found", `decisions.${key}.action`, "nothing to update or keep: point to an object with target", { key }));
    }
    const found = target;
    if (action === "create") {
      target = null;
      matchedBy = null;
    }
    if (target && action === "update" && nameHolder && nameHolder.id !== target.id) {
      blockers.push(issue("name_taken", `decisions.${key}.target`, `another object here is named "${fo.slug}"`, { key, id: nameHolder.id }));
    }
    if (target && section === "sources" && target.type !== fo.form.type) {
      blockers.push(issue("target_type_differs", `${section}.${fo.index}.type`, "a source never changes type: create a new one, or point to one of the same type", { key, file: fo.form.type, target: target.type }));
    }
    const choices: ImportAction[] = found ? ["update", "keep", ...(nameHolder ? [] : (["create"] as const))] : ["create"];
    if (shared.length) flags.push(issue("shared", null, "other assistants use it too: an update changes it for them", { assistants: shared }));

    const urlPath = pathOf([section, fo.index, "url"]);
    const from = filled.from.get(placeKey([section, fo.index, "url"]));
    const tForm = target ? formOf(section, target, fo.slug) : null;
    let planned: Form = structuredClone(fo.form);
    let url: string | null = CALLS.has(section) && typeof fo.form.url === "string" && from?.by !== "stand-in" ? (fo.form.url as string) : null;
    let rowsOut: ImportRows | null = null;
    let changes: string[] = [];
    const keepHeaders = (form: Form) => {
      for (const { path, headers } of headerMaps(section, form)) {
        setAt(form, path.join("."), Object.fromEntries(Object.keys(headers).filter((h) => given(inputOfHeader.get(placeKey([section, fo.index, ...path, h])))).map((h) => [h, ""])));
      }
    };

    if (target && tForm && linkOf(KIND[section], target.id)) {
      const l = linkOf(KIND[section], target.id)!;
      if (linkChecksum(section, tForm) !== l.checksum) flags.push(issue("changed_here", null, "changed here since the last export or import"));
    }
    if (action === "update" && tForm) {
      if (CALLS.has(section) && (typeof tForm.url === "string" || typeof fo.form.url === "string")) {
        const there = (tForm.url as string | null) ?? null;
        const known = from?.by !== "stand-in";
        const kind = addressKind(section, fo.form);
        const differs = known && there !== null && (from?.by === "suggested" ? suggestedAddress(there, kind).suggested !== fo.form.url : fo.form.url !== there);
        if (differs) {
          // Hosts only: a stored address's path or query may hold a key.
          const file = originOf(fo.form.url as string);
          const here = originOf(there);
          flags.push(issue("address_differs", urlPath, "the file's address differs from this one's: this one is kept unless you take the file's", { file, target: here, part: file === here ? "path" : "host" }));
        }
        if (decision.addresses !== "file") {
          planned.url = there;
          url = there;
          // The stored headers stay with the stored address.
          for (const { path, headers } of headerMaps(section, tForm)) if (path.length === 1 || isObject(getAt(planned, path[0]!))) setAt(planned, path.join("."), { ...headers });
        } else keepHeaders(planned);
      }
      for (const g of PACK_GUARDS.filter((x) => x.section === section)) {
        const t = getAt(tForm, g.field);
        const f = getAt(planned, g.field);
        if (!guardWeaker(g.kind, t, f) || decision.guards === "file") continue;
        keepAt(planned, tForm, g.field, guardKept(g.kind, t, f));
        flags.push(issue("safeguard_kept", `${section}.${fo.index}.${g.field}`, "the file is weaker here: this installation's value is kept unless you take the file's", { field: g.field, target: t ?? null, file: f ?? null }));
      }
      changes = diffPaths(fields(tForm), fields(planned));
      if (decision.addresses === "file" && headerMaps(section, planned).some((m) => Object.keys(m.headers).length) && !changes.some((c) => c.includes("headers"))) changes.push("headers");
    } else if (action === "create") {
      keepHeaders(planned);
      changes = Object.keys(fields(planned)).sort();
      for (const g of PACK_GUARDS.filter((x) => x.section === section && x.kind === "switch")) {
        if (getAt(planned, g.field) === false) flags.push(issue("safeguard_off", `${section}.${fo.index}.${g.field}`, "off in the file", { field: g.field }));
      }
    } else planned = tForm ?? planned;

    // An action fills {placeholders} from what the model sends: never in its scheme or host.
    if (section === "actions" && typeof fo.form.url === "string" && from?.by !== "stand-in" && placeholderInHost(fo.form.url)) {
      blockers.push(issue("placeholder_in_host", urlPath, "an action's {placeholders} stand only in its path or query: in its host the model would choose where the request goes", { key }));
    }

    // Rows: verified answers and test cases are merged, never removed.
    if (section === "sources" && fo.form.type === "answers" && action !== "keep") {
      const fileRows = ((fo.form.answers as Form[] | undefined) ?? []).map((a) => storedAnswer(a as { question: string; answer: string }));
      const hereRows = action === "update" && target ? (answersBySource.get(target.id) ?? []).map(answerForm) : [];
      const baseRows = ((baseObject(section, fo.slug)?.answers as unknown[] | undefined) ?? []).flatMap((a) => {
        const r = PackAnswer.safeParse(a);
        return r.success ? [storedAnswer(r.data)] : [];
      });
      const sameAnswer = (f: Form, h: Form) => f.question === h.question && f.answer === h.answer && (f.questionFromVisitor === undefined || f.questionFromVisitor === h.questionFromVisitor);
      rowsOut = mergeRows(fileRows, hereRows, baseObject(section, fo.slug) ? baseRows : null, (r) => answerRowKey(r as { question: string }), sameAnswer, decision.rows === "file");
    }
    if (section === "evalSuites") {
      const cases = (fo.form.cases as Form[]).map((c, j) => {
        const sources = (c.expectedSources as string[]).filter((e, k) => {
          if (!DOCUMENT_ID.test(e)) return true;
          warnings.push(issue("document_id_dropped", `evalSuites.${fo.index}.cases.${j}.expectedSources.${k}`, "a document id differs on every installation: it is left out", { id: e }));
          return false;
        });
        return { ...c, expectedSources: sources };
      });
      if (action !== "keep") {
        planned.cases = cases;
        const hereRows = action === "update" && target ? (target as unknown as SuiteWithCases).cases.map((c) => caseForm(c, docs)) : [];
        const baseRows = ((baseObject(section, fo.slug)?.cases as unknown[] | undefined) ?? []).flatMap((c) => {
          const r = PackCase.safeParse(c);
          return r.success ? [r.data as Form] : [];
        });
        rowsOut = mergeRows(cases, hereRows, baseObject(section, fo.slug) ? baseRows : null, (r) => caseKey(r as { question: string }), (f, h) => formChecksum(f) === formChecksum(h), decision.rows === "file");
        if (hereRows.length + rowsOut.added > PACK_LIMITS.casesPerSuite) {
          blockers.push(issue("too_many", `evalSuites.${fo.index}.cases`, `the suite would hold ${hereRows.length + rowsOut.added} cases: at most ${PACK_LIMITS.casesPerSuite}`, { what: "cases", count: hereRows.length + rowsOut.added, limit: PACK_LIMITS.casesPerSuite }));
        }
      }
    }
    if (rowsOut?.kept) flags.push(issue("rows_kept", null, `${rowsOut.kept} rows edited here are kept unless you take the file's`, { kept: rowsOut.kept }));
    if ((section === "actions" || section === "mcpServers") && (action === "create" || (action === "update" && (changes.length > 0 || (rowsOut?.added ?? 0) > 0)))) {
      flags.push(issue("will_be_off", null, "it is off after the import: switch it on once checked", { on: target?.enabled ?? null }));
    }
    if (section === "sources" && action !== "keep") {
      const groups = ((planned.access as string[] | undefined) ?? []).filter((g) => g !== "public");
      if (groups.length) warnings.push(issue("groups", `sources.${fo.index}.access`, "the site's sign-in must send these access groups", { source: fo.slug, groups }));
    }
    objects.push({
      key,
      section,
      slug: fo.slug,
      index: fo.index,
      action,
      target,
      matchedBy,
      file: fo.form,
      planned,
      url,
      targetChecksum: target && tForm ? linkChecksum(section, tForm) : null,
      out: {
        key,
        section,
        name: String(fo.form.name ?? fo.slug),
        action,
        choices,
        target: target ? { id: target.id, name: target.name } : null,
        matchedBy,
        changes: action === "keep" ? [] : changes,
        rows: rowsOut,
        flags,
      },
    });
  }
  // Two objects of the file never share one target.
  const byTarget = new Map<string, PlannedObject[]>();
  for (const o of objects) if (o.target) byTarget.set(`${o.section}:${o.target.id}`, [...(byTarget.get(`${o.section}:${o.target.id}`) ?? []), o]);
  for (const list of byTarget.values()) {
    if (list.length > 1) for (const o of list) blockers.push(issue("target_used_twice", o.key, "two objects of the file point to the same object here", { key: o.key, target: o.target!.id }));
  }

  for (const k of decisions.keys()) {
    if (k !== "assistant" && !objects.some((o) => o.key === k)) warnings.push(issue("unknown_field", `decisions.${k}`, "the file has no such object"));
  }

  // The model order: the installation's. A replace keeps the target's unless the request names another (never off
  // private, whose answers stay on this network); a new assistant takes the file's when this installation has it.
  const models = deps.models.forTenant(tenantId);
  const fileAlias = pack.assistant.modelAlias;
  let use: string | null = null;
  if (T) {
    const chosen = req.modelAlias;
    if (!chosen || chosen === T.model_alias) use = T.model_alias;
    else if (T.model_alias === PRIVATE_ALIAS) {
      use = T.model_alias;
      blockers.push(issue("private_kept", "modelAlias", "an assistant on private stays on private: its answers stay on this network", { alias: T.model_alias, asked: chosen }));
    } else if (models.hasAlias(chosen)) use = chosen;
  } else if (models.hasAlias(fileAlias)) use = fileAlias;
  else if (req.modelAlias && models.hasAlias(req.modelAlias)) use = req.modelAlias;
  result.modelAlias = { file: fileAlias, use, needed: use === null };

  // What the target uses and the file does not have.
  const attached: ImportAttached[] = [];
  const kept = new Set<string>();
  if (T && tParts) {
    const targeted = new Set(objects.flatMap((o) => (o.target ? [o.target.id] : [])));
    const lists: [PackSection, { id: string; name: string }[]][] = [
      ["sources", tParts.sources],
      ["actions", tParts.actions],
      ["mcpServers", tParts.mcpServers],
      ["playbooks", tParts.playbooks],
    ];
    for (const [section, list] of lists) {
      for (const r of list) {
        if (targeted.has(r.id)) continue;
        const slug = linkOf(KIND[section], r.id)?.slug ?? (NAMED.has(section) ? r.name : null);
        const inLastImport = !!(slug && baseObject(section, slug));
        const action = attachedChoice.get(r.id) ?? (inLastImport ? "detach" : "keep");
        attached.push({ id: r.id, section, name: r.name, inLastImport, action });
        if (action === "keep") kept.add(r.id);
        else warnings.push(issue("detached", null, `"${r.name}" is no longer in the pack: it is taken off the assistant, not deleted`, { section, id: r.id }));
      }
    }
    for (const [section, list] of [["widgets", tParts.widgets], ["evalSuites", tParts.suites]] as const) {
      for (const r of list) if (!targeted.has(r.id)) attached.push({ id: r.id, section, name: r.name, inLastImport: false, action: "untouched" });
    }
  }
  for (const id of attachedChoice.keys()) {
    if (!attached.some((a) => a.id === id && a.action !== "untouched")) warnings.push(issue("unknown_field", `attached.${id}`, "the assistant uses no such object that the file lacks"));
  }

  // The assistant.
  const identity = (section: Exclude<PackSection, "assistant">, slug: string) => {
    const o = objects.find((x) => x.section === section && x.slug === slug);
    return o?.target ? o.target.id : `new:${slug}`;
  };
  const fa = pack.assistant as unknown as Form;
  const keptOf = (ids: string[]) => ids.filter((id) => kept.has(id));
  const tFeed = T ? suggestionSourcesOf(T).feedSourceId : null;
  const plannedAssistant: Form = {
    ...structuredClone(fa),
    name: !T && req.name ? req.name : fa.name,
    sources: [...pack.assistant.sources.map((s) => identity("sources", s)), ...keptOf(T?.source_ids ?? [])],
    actions: [...pack.assistant.actions.map((s) => identity("actions", s)), ...keptOf(T?.action_ids ?? [])],
    mcpServers: [...pack.assistant.mcpServers.map((s) => identity("mcpServers", s)), ...keptOf(T?.mcp_server_ids ?? [])],
    playbooks: [...pack.assistant.playbooks.map((s) => identity("playbooks", s)), ...keptOf(T?.playbook_ids ?? [])],
    suggestionSources: {
      feedSource: pack.assistant.suggestionSources.feedSource ? identity("sources", pack.assistant.suggestionSources.feedSource) : tFeed && kept.has(tFeed) ? tFeed : null,
      verifiedAnswers: pack.assistant.suggestionSources.verifiedAnswers,
    },
  };
  const aFlags: ImportIssue[] = [];
  let aChanges: string[];
  let aChecksum: string | null = null;
  if (T && tParts) {
    const idMap = (list: string[]) => new Map(list.map((id) => [id, id]));
    const asIds: Names = { sources: idMap([...T.source_ids, ...(tFeed ? [tFeed] : [])]), actions: idMap(T.action_ids), mcpServers: idMap(T.mcp_server_ids), playbooks: idMap(T.playbook_ids ?? []) };
    const tForm = assistantForm(T, asIds);
    const asSlugs: Names = {
      sources: new Map(tParts.sources.map((r) => [r.id, linkOf("source", r.id)?.slug ?? `#${r.id}`])),
      actions: new Map(tParts.actions.map((r) => [r.id, r.name])),
      mcpServers: new Map(tParts.mcpServers.map((r) => [r.id, r.name])),
      playbooks: new Map(tParts.playbooks.map((r) => [r.id, r.name])),
    };
    const own = links.find((l) => l.kind === "assistant");
    aChecksum = linkChecksum("assistant", assistantForm(T, asSlugs));
    if (own && aChecksum !== own.checksum) aFlags.push(issue("changed_here", null, "changed here since the last export or import"));
    plannedAssistant.modelAlias = use ?? tForm.modelAlias;
    for (const g of PACK_GUARDS.filter((x) => x.section === "assistant")) {
      const t = getAt(tForm, g.field);
      const f = getAt(plannedAssistant, g.field);
      if (!guardWeaker(g.kind, t, f) || decisionOf("assistant").guards === "file") continue;
      keepAt(plannedAssistant, tForm, g.field, guardKept(g.kind, t, f));
      aFlags.push(issue("safeguard_kept", `assistant.${g.field}`, "the file is weaker here: this installation's value is kept unless you take the file's", { field: g.field, target: t ?? null, file: f ?? null }));
    }
    aChanges = diffPaths(tForm, plannedAssistant);
  } else {
    if (use) plannedAssistant.modelAlias = use;
    aChanges = Object.keys(plannedAssistant).sort();
    for (const g of PACK_GUARDS.filter((x) => x.section === "assistant" && x.kind === "switch")) {
      if (getAt(plannedAssistant, g.field) !== false) continue;
      const off = issue("safeguard_off", `assistant.${g.field}`, "the new assistant leaves this safeguard off", { field: g.field });
      aFlags.push(off);
      warnings.push(off);
    }
  }
  const assistantObject: ImportObject = {
    key: "assistant",
    section: "assistant",
    name: String(plannedAssistant.name),
    action: T ? "update" : "create",
    choices: [],
    target: T ? { id: T.id, name: T.name } : null,
    matchedBy: T ? (links.some((l) => l.kind === "assistant") ? "link" : "choice") : null,
    changes: aChanges,
    rows: null,
    flags: aFlags,
  };

  // Inputs: needed by an object created, or one whose address is taken from the file.
  const byKey = new Map(objects.map((o) => [o.key, o]));
  const inputStates: ImportInputState[] = inputs.map((input) => {
    const its = uses.filter((u) => u.input === input.name);
    const needs = (u: Use) => {
      const o = byKey.get(u.key);
      return !!o && (o.action === "create" || (o.action === "update" && decisionOf(u.key).addresses === "file"));
    };
    const needed = its.some(needs);
    const answer = given0.get(input.name) ?? "";
    let state: ImportInputState["state"];
    let code: string | null = null;
    if (answer) {
      code = inputInvalid.get(input.name) ?? answerProblem(input, answer);
      state = code ? "invalid" : "given";
    } else if (!needed) state = "unused";
    else state = input.type === "address" && input.suggested && !input.incomplete ? "suggested" : "missing";
    // Where its answer goes: the addresses of the objects that use it (an object kept as it is keeps its own).
    const hosts = new Set<string>();
    for (const u of its.filter(needs)) {
      const url = byKey.get(u.key)?.url;
      const h = url ? hostOf(url) : null;
      if (h) hosts.add(h);
    }
    if (input.type === "secret" && hosts.size > 1) {
      blockers.push(issue("secret_many_hosts", `inputs.${inputs.indexOf(input)}`, "one secret would be sent to several hosts: the file declares one secret for each", { input: input.name, hosts: [...hosts].sort() }));
    }
    if (needed && state === "missing") {
      if (input.type === "secret") {
        for (const u of its.filter(needs)) byKey.get(u.key)!.out.flags.push(issue("header_missing", pathOf([u.section, u.index, ...u.field]), "no value given: the header is left out, to enter later", { input: input.name }));
      } else if (input.incomplete) warnings.push(issue("address_incomplete", `inputs.${inputs.indexOf(input)}`, "the suggestion is not the whole address: enter it in full", { input: input.name }));
    }
    return {
      name: input.name,
      type: input.type,
      required: input.required,
      label: input.label ?? null,
      help: input.help ?? null,
      suggested: input.suggested ?? null,
      incomplete: input.incomplete ?? false,
      usedBy: [...new Set(its.map((u) => u.key))],
      needed,
      state,
      code,
      hosts: [...hosts].sort(),
    };
  });

  // Allowed sites, for the widgets the import creates.
  const createdWidgets = new Set(objects.filter((o) => o.section === "widgets" && o.action === "create").map((o) => o.slug));
  for (const [slug, list] of origins) {
    if (!createdWidgets.has(slug)) {
      warnings.push(issue("unknown_field", `origins.${slug}`, "allowed sites are given here only for widgets the import creates"));
      continue;
    }
    list.forEach((o, i) => {
      if (publicSuffixWildcard(o)) blockers.push(issue("origin_public_suffix", `origins.${slug}.${i}`, "a wildcard on a public suffix lets in every site under it"));
    });
  }

  // Uploaded documents of new manual sources, to load again.
  for (const o of objects) {
    if (o.section !== "sources" || o.action !== "create" || o.file.type !== "manual") continue;
    const n = Object.hasOwn(pack.info.documents, o.slug) ? (pack.info.documents[o.slug] ?? 0) : 0;
    if (!n) continue;
    result.uploads.push({ source: o.slug, documents: n });
    warnings.push(issue("uploads_missing", `sources.${o.index}`, "its uploaded documents are not in the file: load them again", { source: o.slug, documents: n }));
  }

  // Every outside address, by host, in what is created or updated (test cases are neither called nor shown).
  const server = new Set<string>();
  const shown = new Set<string>();
  const inTexts = new Set<string>();
  const collect = (section: PackSection, form: Form) => {
    for (const [keys, text] of stringsOf(form)) {
      if ((CALLS.has(section) && keys.length === 1 && keys[0] === "url") || keys.includes("headers")) continue;
      const t = text.trim();
      if (/^https?:\/\/\S+$/i.test(t)) {
        const h = hostOf(t);
        if (h) shown.add(h);
        continue;
      }
      for (const m of t.matchAll(URL_IN_TEXT)) {
        const h = hostOf(m[0]);
        if (h) inTexts.add(h);
      }
    }
  };
  for (const o of objects) {
    if (o.action === "keep" || o.section === "evalSuites") continue;
    if (o.url) {
      const h = hostOf(o.url);
      if (h) server.add(h);
    }
    collect(o.section, o.planned);
  }
  collect("assistant", plannedAssistant);
  result.hosts = { server: [...server].sort(), links: [...shown].sort(), texts: [...inTexts].sort() };

  result.objects = [
    ...objects.filter((o) => PACK_SECTIONS.indexOf(o.section) < PACK_SECTIONS.indexOf("assistant")).map((o) => o.out),
    assistantObject,
    ...objects.filter((o) => PACK_SECTIONS.indexOf(o.section) > PACK_SECTIONS.indexOf("assistant")).map((o) => o.out),
  ];
  result.attached = attached;
  result.inputs = inputStates;
  result.ready =
    blockers.length === 0 &&
    !result.modelAlias.needed &&
    // An answer that cannot be used is refused even where it is not needed: it was typed for a reason.
    inputStates.every((s) => s.state !== "invalid" && !(s.needed && s.state === "missing" && (s.type === "address" || s.required)));
  result.state = formChecksum({
    checksum,
    mode: req.mode,
    assistantId: T?.id ?? null,
    assistantVersion: T?.version ?? null,
    assistant: aChecksum,
    name: req.name ?? null,
    decisions: req.decisions,
    attached: req.attached,
    answers: Object.fromEntries(inputs.map((i) => [i.name, i.type === "secret" ? !!given0.get(i.name) : (given0.get(i.name) ?? null)])),
    origins: req.origins,
    modelAlias: req.modelAlias ?? null,
    targets: objects.map((o) => [o.key, o.action, o.target?.id ?? null, o.targetChecksum, o.target?.enabled ?? null]),
    attachedIds: attached.map((a) => [a.id, a.action]),
    taken: [...rows.actions.values(), ...rows.mcpServers.values(), ...rows.playbooks.values()].map((r) => [r.id, r.name]).sort(),
    links: links.map((l) => [l.kind, l.object_id, l.slug, l.checksum]),
    lastRun: last?.id ?? null,
    baseRun: baseRun?.id ?? null,
  });
  return { plan: result, detail: { pack, objects, uses } };
}

/** The counts of §5.3 for rows of one object. `base` null: no earlier import of this pack to tell which side changed. */
function mergeRows(file: Form[], here: Form[], base: Form[] | null, keyOf: (r: Form) => string, equal: (f: Form, h: Form) => boolean, takeFile: boolean): ImportRows {
  const hereBy = new Map(here.map((r) => [keyOf(r), r]));
  const baseBy = new Map((base ?? []).map((r) => [keyOf(r), r]));
  // A later row with the same key replaces an earlier one, as the product's own import does.
  const fileBy = new Map(file.map((r) => [keyOf(r), r]));
  const out: ImportRows = { added: 0, unchanged: 0, updated: 0, kept: 0 };
  for (const [k, f] of fileBy) {
    const h = hereBy.get(k);
    if (!h) out.added++;
    else if (equal(f, h)) out.unchanged++;
    else if (takeFile) out.updated++;
    else {
      const b = baseBy.get(k);
      if (b && equal(b, h)) out.updated++;
      else out.kept++;
    }
  }
  return out;
}


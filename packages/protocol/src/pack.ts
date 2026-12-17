/**
 * Packs (1.0.55): one assistant and everything it uses as one JSON document, to move a configuration to another
 * installation, keep it in a repository, or start from a sector's pack. Each section is the admin API's own input
 * type, built here from it: database ids become slugs, and what belongs to the installation (allowed sites, a daily
 * budget, whether a tool is on) is left out. Secrets never travel: an address the server calls and each request
 * header are inputs (`${name}`) that whoever imports fills in. docs/export-import.md.
 */
import { z } from "zod";
import {
  ActionInput,
  AssistantInput,
  EvalCaseInput,
  EvalSuiteInput,
  HttpUrl,
  KnowledgeSourceInput,
  McpServerInput,
  Origin,
  PlaybookInput,
  VerifiedAnswerInput,
  WidgetInput,
} from "./admin.js";
import { OneLine } from "./text.js";

const Id = z.string().min(1).max(64);

/** The largest request body of the admin API, in bytes (the server's limit; file uploads have their own). */
export const ADMIN_BODY_MAX_BYTES = 4 * 1024 * 1024;

/** The format's name and the version this product writes and reads. */
export const PACK_FORMAT = "assistant-pack";
export const PACK_FORMAT_VERSION = 1;
/** Features of `requires` this version knows: none in format version 1 (row 9 adds `when`). */
export const PACK_FEATURES: readonly string[] = [];

/**
 * The most a pack holds; an export of a bigger assistant is refused, naming what is too many (nothing is cut).
 * Sources: the 100 an assistant searches and its feed of suggested questions.
 */
export const PACK_LIMITS = {
  /**
   * The file without indentation, in bytes: an admin request (ADMIN_BODY_MAX_BYTES) with room for the import's answers,
   * decisions and allowed sites. An export beyond it is refused (`too_large`), so every export can be imported.
   */
  bytes: ADMIN_BODY_MAX_BYTES - 1024 * 1024,
  widgets: 20,
  sources: 101,
  actions: 50,
  mcpServers: 20,
  playbooks: 50,
  evalSuites: 20,
  casesPerSuite: 500,
  answersPerSource: 1000,
  answers: 5000,
  inputs: 200,
  /** Levels of nesting of the document. */
  depth: 32,
} as const;

/**
 * A widget's, source's or suite's place in a pack: lower-case letters, digits and `-`, unique in its section, made
 * from the name at the first export and then kept. Actions, MCP servers and playbooks use their machine name.
 */
export const PackSlug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/, "lower-case letters, digits and -, such as sito-comune");
/** A pack's identity, kept from one export to the next and along laptop, staging and production. */
export const PackId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, "letters, digits, _ and -");
const ProductVersion = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, "a version such as 1.0.44");

/**
 * What whoever imports fills in. `address`: an http(s) address with no user name or password, which stands only at
 * the start of the address of a source, an action or an MCP server, followed by `/`, `?`, `#` or nothing. `secret`:
 * one line of up to 4096 characters, which stands only as the whole value of a request header; never suggested,
 * never stored outside the encrypted column, never shown back.
 */
export const PackInputType = z.enum(["address", "secret"]);
export type PackInputType = z.infer<typeof PackInputType>;
export const PackInputName = z.string().regex(/^[a-z][a-z0-9_]{0,127}$/, "lower-case letters, digits and _, starting with a letter");

/** The WHATWG URL parser, global in every runtime this package targets; typed here since the package uses neither lib. */
const WhatwgUrl = (globalThis as unknown as { URL: new (input: string) => { username: string; password: string } }).URL;

/**
 * True for an address with a user name or password before its host (`https://user:key@host/`), also where the URL
 * parser finds one a reading of the text would not (`https:///user:key@host/`).
 */
export function hasCredentials(address: string): boolean {
  try {
    const u = new WhatwgUrl(address);
    if (u.username || u.password) return true;
  } catch {
    /* not an address the parser reads: the text decides */
  }
  const authority = /^[a-z][a-z0-9+.-]*:\/*([^/?#]*)/i.exec(address)?.[1] ?? "";
  return authority.includes("@");
}

export const PackInput = z
  .object({
    name: PackInputName,
    type: PackInputType,
    required: z.boolean(),
    /** The question; without it the console words one from where the input is used. */
    label: OneLine().min(1).max(120).optional(),
    help: z.string().trim().max(500).optional(),
    /** `address` only: where the answer starts (an export writes the address without its query string or user name). */
    suggested: HttpUrl.refine((v) => !hasCredentials(v), { message: "a suggested address has no user name or password", params: { reason: "address_credentials" } }).optional(),
    /** The suggestion is not the whole address (an export left out its query string or user name): ask for it in full. */
    incomplete: z.boolean().optional(),
  })
  .refine((i) => i.type !== "secret" || i.suggested === undefined, { message: "a secret is never suggested", path: ["suggested"], params: { reason: "secret_suggested" } });
export type PackInput = z.infer<typeof PackInput>;

/** A secret's answer: one line of up to 4096 characters. */
export const PACK_SECRET_MAX = 4096;

/**
 * Fields of the API's input types that a pack leaves out, because they belong to the installation: a widget's
 * assistant (the pack's own), allowed sites and daily budget; whether an action or MCP server is on (a file never
 * switches a tool on); a change note.
 */
export const PACK_LEFT_OUT = {
  assistant: ["changeNote"],
  widgets: ["assistantId", "allowedOrigins", "dailyTokenBudget"],
  actions: ["enabled"],
  mcpServers: ["enabled"],
  answers: ["id", "fromVisitor"],
  evalSuites: ["assistantId"],
  cases: ["fromVisitor"],
} as const;

/**
 * Every id field of the API's input types and what a pack writes instead: a list of slugs, the same value (a built-in
 * template's id is the same on every installation; an api source's `fields.id` is a path into the API's items), or
 * nothing (the field is left out, PACK_LEFT_OUT). A test fails when an input type gains an id field that is not here.
 */
export const PACK_ID_FIELDS = {
  "AssistantInput.sourceIds": "assistant.sources",
  "AssistantInput.actionIds": "assistant.actions",
  "AssistantInput.mcpServerIds": "assistant.mcpServers",
  "AssistantInput.playbookIds": "assistant.playbooks",
  "AssistantInput.suggestionSources.feedSourceId": "assistant.suggestionSources.feedSource",
  "AssistantInput.templateId": "assistant.templateId",
  "WidgetInput.assistantId": null,
  "KnowledgeSourceInput.config.fields.id": "sources.config.fields.id",
  "KnowledgeSourceInput.feed.fields.id": "sources.feed.fields.id",
  "EvalSuiteInput.assistantId": null,
  "VerifiedAnswerInput.id": null,
} as const;

const ActionName = ActionInput.shape.name;
const McpName = McpServerInput.shape.name;
const PlaybookName = PlaybookInput.shape.name;

export const PackAssistant = AssistantInput.omit({ sourceIds: true, actionIds: true, mcpServerIds: true, playbookIds: true, suggestionSources: true, changeNote: true }).extend({
  /** Slugs of the sources it searches. */
  sources: z.array(PackSlug).max(100).default([]),
  /** Machine names of its actions, MCP servers and playbooks. */
  actions: z.array(ActionName).max(50).default([]),
  mcpServers: z.array(McpName).max(20).default([]),
  playbooks: z.array(PlaybookName).max(50).default([]),
  suggestionSources: z
    .object({
      /** Slug of its feed of suggested questions (a source of type `suggestions`), or null. */
      feedSource: PackSlug.nullable().default(null),
      verifiedAnswers: z.boolean().default(false),
    })
    .default({ feedSource: null, verifiedAnswers: false }),
});
export type PackAssistant = z.infer<typeof PackAssistant>;

export const PackWidget = WidgetInput.omit({ assistantId: true, allowedOrigins: true, dailyTokenBudget: true }).extend({ slug: PackSlug });
export type PackWidget = z.infer<typeof PackWidget>;

/** A verified answer of an `answers` source. */
export const PackAnswer = VerifiedAnswerInput.omit({ id: true, fromVisitor: true });
export type PackAnswer = z.infer<typeof PackAnswer>;

/** `KnowledgeSourceInput` with its rules across fields (`safeExtend` keeps them), plus a slug and the answers. */
export const PackSource = KnowledgeSourceInput.safeExtend({
  slug: PackSlug,
  /** `answers` sources only: their verified answers. */
  answers: z.array(PackAnswer).max(PACK_LIMITS.answersPerSource).optional(),
}).refine((s) => s.type === "answers" || s.answers === undefined, { message: "only answers sources carry answers", path: ["answers"], params: { reason: "answers_not_allowed" } });
export type PackSource = z.infer<typeof PackSource>;

export const PackPlaybook = PlaybookInput;
export type PackPlaybook = z.infer<typeof PackPlaybook>;
export const PackAction = ActionInput.omit({ enabled: true });
export type PackAction = z.infer<typeof PackAction>;
export const PackMcpServer = McpServerInput.omit({ enabled: true });
export type PackMcpServer = z.infer<typeof PackMcpServer>;

export const PackCase = EvalCaseInput.omit({ fromVisitor: true });
export type PackCase = z.infer<typeof PackCase>;
export const PackEvalSuite = EvalSuiteInput.omit({ assistantId: true }).extend({
  slug: PackSlug,
  cases: z.array(PackCase).max(PACK_LIMITS.casesPerSuite).default([]),
});
export type PackEvalSuite = z.infer<typeof PackEvalSuite>;

/** Not applied and not part of the checksum. */
export const PackInfo = z.object({
  /** How many uploaded documents each `manual` source had, by slug: the import reminds to load them again. */
  documents: z.record(PackSlug, z.number().int().min(0)).default({}),
});

/**
 * The document. `formatVersion` newer than the product knows, `minProductVersion` newer than the product and a
 * feature in `requires` the product does not know are refused before anything else.
 */
export const Pack = z.object({
  format: z.literal(PACK_FORMAT),
  formatVersion: z.literal(PACK_FORMAT_VERSION),
  /** The oldest product version that may import the file; an export writes its own. */
  minProductVersion: ProductVersion,
  /** Features a reader must know to read the file correctly. Version 1 knows none. */
  requires: z.array(z.string().min(1).max(64)).max(50).default([]),
  id: PackId,
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(""),
  /** A sector pack's own version; null in an export. */
  version: z.string().trim().min(1).max(64).nullable().default(null),
  inputs: z.array(PackInput).max(PACK_LIMITS.inputs).default([]),
  assistant: PackAssistant,
  widgets: z.array(PackWidget).max(PACK_LIMITS.widgets).default([]),
  sources: z.array(PackSource).max(PACK_LIMITS.sources).default([]),
  playbooks: z.array(PackPlaybook).max(PACK_LIMITS.playbooks).default([]),
  actions: z.array(PackAction).max(PACK_LIMITS.actions).default([]),
  mcpServers: z.array(PackMcpServer).max(PACK_LIMITS.mcpServers).default([]),
  evalSuites: z.array(PackEvalSuite).max(PACK_LIMITS.evalSuites).default([]),
  info: PackInfo.default({ documents: {} }),
});
export type Pack = z.infer<typeof Pack>;

/** The sections that hold objects, in the order an import writes them. */
export const PACK_SECTIONS = ["playbooks", "actions", "mcpServers", "sources", "assistant", "widgets", "evalSuites"] as const;
export type PackSection = (typeof PACK_SECTIONS)[number];

// ---------------------------------------------------------------------------
// Safeguards: fields where a file can be weaker than the installation
// ---------------------------------------------------------------------------

/**
 * How a file's value is weaker than the target's. `switch`: on here, off in the file. `list`: an entry here is
 * missing in the file. `template`: here one is named and the file names another or none. `signed-in`: here only
 * signed-in users, in the file everyone. `groups`: the file lets in a group this source does not (a source already
 * open to `public` cannot be widened). `tools`: the file allows a tool not allowed here, or all of them. `enable`: off
 * here, on in the file (a feature that collects or sends more: memory, the page's tools, voice, attachments, the
 * contact form, files to a person, keeping a conversation on the device, searching official websites). `session`:
 * here the conversation lives with the browser tab, in the file it stays on the device.
 */
export const PackGuardKind = z.enum(["switch", "list", "template", "signed-in", "groups", "tools", "enable", "session"]);
export type PackGuardKind = z.infer<typeof PackGuardKind>;

export interface PackGuard {
  section: Exclude<PackSection, "playbooks" | "evalSuites">;
  /** Dotted path in the section's object. */
  field: string;
  kind: PackGuardKind;
}

/**
 * The fields that guard something. On an update, where the file is weaker the target's value stays (for the blocked
 * lists, the file's new entries are added to it) unless a person takes the file's; on a new object a switch the file
 * leaves off is listed. A new field that guards something is added here in the change that adds the field.
 */
export const PACK_GUARDS: readonly PackGuard[] = [
  { section: "assistant", field: "guardrails.moderation", kind: "switch" },
  { section: "assistant", field: "guardrails.promptInjection", kind: "switch" },
  { section: "assistant", field: "redactPii", kind: "switch" },
  { section: "assistant", field: "groundedOnly", kind: "switch" },
  { section: "assistant", field: "guardrails.checkAnswers", kind: "switch" },
  { section: "assistant", field: "guardrails.blockedTerms", kind: "list" },
  { section: "assistant", field: "guardrails.blockedTopics", kind: "list" },
  { section: "assistant", field: "templateId", kind: "template" },
  { section: "widgets", field: "access", kind: "signed-in" },
  { section: "sources", field: "access", kind: "groups" },
  { section: "actions", field: "confirm", kind: "switch" },
  { section: "actions", field: "requireUser", kind: "switch" },
  { section: "mcpServers", field: "confirm", kind: "switch" },
  { section: "mcpServers", field: "requireUser", kind: "switch" },
  { section: "mcpServers", field: "allowedTools", kind: "tools" },
  { section: "widgets", field: "theme.privacyAck.enabled", kind: "switch" },
  { section: "assistant", field: "memory", kind: "enable" },
  { section: "assistant", field: "clientTools", kind: "enable" },
  { section: "widgets", field: "features.voice", kind: "enable" },
  { section: "widgets", field: "features.attachments", kind: "enable" },
  { section: "widgets", field: "features.contactForm", kind: "enable" },
  { section: "widgets", field: "features.attachmentsToPerson", kind: "enable" },
  { section: "widgets", field: "features.keep", kind: "enable" },
  { section: "widgets", field: "features.storage", kind: "session" },
  { section: "assistant", field: "officialSources.enabled", kind: "enable" },
];

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/** Blocked terms and topics match without regard to case or spacing. */
const listKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Whether the file's value is weaker than the target's (PackGuardKind). */
export function guardWeaker(kind: PackGuardKind, target: unknown, file: unknown): boolean {
  switch (kind) {
    case "switch":
      return target === true && file !== true;
    case "list": {
      const inFile = new Set(strings(file).map(listKey));
      return strings(target).some((x) => !inFile.has(listKey(x)));
    }
    case "template":
      return typeof target === "string" && target !== "" && target !== file;
    case "signed-in":
      return target === "signed-in" && file !== "signed-in";
    case "groups": {
      const here = new Set(strings(target));
      return !here.has("public") && strings(file).some((g) => !here.has(g));
    }
    case "enable":
      return target !== true && file === true;
    case "session":
      return target === "session" && file !== "session";
    case "tools":
      return Array.isArray(target) && (file === null || file === undefined || strings(file).some((t) => !strings(target).includes(t)));
  }
}

/** The value kept where the file is weaker: the target's, and for a blocked list the file's new entries after it. */
export function guardKept(kind: PackGuardKind, target: unknown, file: unknown): unknown {
  if (kind !== "list") return target;
  const here = strings(target);
  const seen = new Set(here.map(listKey));
  return [...here, ...strings(file).filter((x) => !seen.has(listKey(x)) && seen.add(listKey(x)))];
}

// ---------------------------------------------------------------------------
// Export and import
// ---------------------------------------------------------------------------

/** `GET /v1/admin/pack-format`: the format's JSON Schema and limits, generated from the same types. */
export const PackFormatInfo = z.object({
  format: z.literal(PACK_FORMAT),
  formatVersion: z.number().int(),
  /** This product's version, the newest `minProductVersion` it imports. */
  productVersion: z.string(),
  limits: z.record(z.string(), z.number().int()),
  /** Features this product knows in `requires`. */
  features: z.array(z.string()),
  guards: z.array(z.object({ section: z.string(), field: z.string(), kind: PackGuardKind })),
  leftOut: z.record(z.string(), z.array(z.string())),
  schema: z.record(z.string(), z.unknown()),
});
export type PackFormatInfo = z.infer<typeof PackFormatInfo>;

export const ImportMode = z.enum(["new", "replace"]);
export type ImportMode = z.infer<typeof ImportMode>;
export const ImportAction = z.enum(["create", "update", "keep"]);
export type ImportAction = z.infer<typeof ImportAction>;

/** What the admin chose for one object of the file, by its key (`sources/servizi`, `assistant`). */
export const ImportDecision = z.object({
  /** Create a new object, update the target, or keep the target as it is (still used by the assistant). */
  action: ImportAction.optional(),
  /** Another existing object of the same type as the target: an id of this organisation. */
  target: Id.optional(),
  /** Sources, actions, MCP servers: keep the target's address and headers (default), or take the file's. */
  addresses: z.enum(["keep", "file"]).optional(),
  /** Where the file is weaker: keep the target's value (default), or take the file's. */
  guards: z.enum(["keep", "file"]).optional(),
  /** Verified answers and test cases that differ: merge (default: rows edited here are kept), or take the file's. */
  rows: z.enum(["merge", "file"]).optional(),
});
export type ImportDecision = z.infer<typeof ImportDecision>;

/** POST /v1/admin/imports. Without `apply`, a dry run: nothing is written and nothing outside is called. */
export const ImportRequest = z.object({
  /** The pack. Read by the pack module, so that fields this version does not know are reported, not dropped. */
  file: z.unknown().meta({ description: "An assistant pack (its JSON Schema: GET /v1/admin/pack-format)" }),
  mode: ImportMode,
  /** `replace`: the assistant to bring to what the file says. */
  assistantId: Id.optional(),
  /** `new`: a name for the new assistant instead of the file's. */
  name: z.string().trim().min(1).max(100).optional(),
  /** Answers by input name. A secret's is never stored outside the encrypted column, never shown back. */
  inputs: z.record(z.string().max(128), z.string().max(PACK_SECRET_MAX)).default({}),
  /** Allowed sites of each widget the import creates, by slug. */
  origins: z.record(z.string().max(64), z.array(Origin).max(50)).default({}),
  /** The model order of a new assistant, when this installation has not the file's. */
  modelAlias: z.string().min(1).max(64).optional(),
  decisions: z.record(z.string().max(200), ImportDecision).default({}),
  /** For what the target assistant uses and the file does not have, by object id. */
  attached: z.record(Id, z.enum(["keep", "detach"])).default({}),
  /** Apply what the dry run that gave `state` showed. */
  apply: z.boolean().optional(),
  state: z.string().max(200).optional(),
});
export type ImportRequest = z.infer<typeof ImportRequest>;

/** A blocker, a warning or a flag: a stable code, where in the file (`sources.2.url`), and its values. */
export const ImportIssue = z.object({
  code: z.string(),
  path: z.string().nullable(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type ImportIssue = z.infer<typeof ImportIssue>;

export const ImportRows = z.object({
  /** No row with the same key here. */
  added: z.number().int(),
  /** Same key, same content. */
  unchanged: z.number().int(),
  /** Same key, differs, and the row here is as the last imported file had it: changed only in the file. */
  updated: z.number().int(),
  /** Same key, differs otherwise (edited here, or no earlier import): kept unless `rows: "file"`. */
  kept: z.number().int(),
});
export type ImportRows = z.infer<typeof ImportRows>;

export const ImportObject = z.object({
  /** `assistant`, or the section and slug: `sources/servizi`, `actions/order_status`. */
  key: z.string(),
  section: z.enum(PACK_SECTIONS),
  name: z.string(),
  action: ImportAction,
  /** What else the admin may choose. */
  choices: z.array(ImportAction),
  target: z.object({ id: Id, name: z.string() }).nullable(),
  /** How the target was found: the link of an earlier import or export, the name, or the admin's choice. */
  matchedBy: z.enum(["link", "name", "choice"]).nullable(),
  /** Fields that change on the target (dotted paths); every field for a new object. */
  changes: z.array(z.string()),
  /** Verified answers or test cases. */
  rows: ImportRows.nullable(),
  /** `changed_here`, `shared`, `will_be_off`, `address_differs`, `safeguard_kept`, `safeguard_off`, `rows_kept`, `header_missing`, `groups`. */
  flags: z.array(ImportIssue),
});
export type ImportObject = z.infer<typeof ImportObject>;

/** Something the target assistant uses that the file does not have. */
export const ImportAttached = z.object({
  id: Id,
  section: z.enum(PACK_SECTIONS),
  name: z.string(),
  /** The last imported file of this pack had it: it was removed from the pack since. */
  inLastImport: z.boolean(),
  /** `untouched` for widgets and suites. */
  action: z.enum(["keep", "detach", "untouched"]),
});
export type ImportAttached = z.infer<typeof ImportAttached>;

export const ImportInputState = z.object({
  name: z.string(),
  type: PackInputType,
  required: z.boolean(),
  label: z.string().nullable(),
  help: z.string().nullable(),
  suggested: z.string().nullable(),
  incomplete: z.boolean(),
  /** Where it stands: object keys. */
  usedBy: z.array(z.string()),
  /** Its answer is used: by an object created, or one whose address is taken from the file. */
  needed: z.boolean(),
  /** `given`; `suggested` (the suggestion is used); `missing`; `invalid` (with `code`); `unused`. Never the secret itself. */
  state: z.enum(["given", "suggested", "missing", "invalid", "unused"]),
  code: z.string().nullable(),
  /**
   * Every host that will receive it, where its answer is used: the address's own, or for a secret the hosts of the
   * addresses it is sent to. Empty when it is not needed (an object kept as it is keeps its own address and headers).
   */
  hosts: z.array(z.string()),
});
export type ImportInputState = z.infer<typeof ImportInputState>;

/** The answer of a dry run (and, with `apply`, of an apply that found the target changed: 409 `changed`). */
export const ImportPlan = z.object({
  pack: z.object({ id: z.string(), name: z.string(), version: z.string().nullable(), formatVersion: z.number().int(), checksum: z.string() }),
  mode: ImportMode,
  assistantId: Id.nullable(),
  /** The target's last import of a pack (replace). */
  lastImport: z.object({ runId: Id, at: z.string(), packId: z.string() }).nullable(),
  /** Each must be resolved (in the file, or with a decision) before apply. */
  blockers: z.array(ImportIssue),
  objects: z.array(ImportObject),
  attached: z.array(ImportAttached),
  /** Worth a person's eye: `safeguard_off`, `groups`, `pack_differs`, `unknown_field`, `uploads_missing`, `address_incomplete`, `document_id_dropped`, `detached`. */
  warnings: z.array(ImportIssue),
  /** Every outside address by host: what the server will call (with the answers given so far), links visitors are shown, and addresses inside texts. */
  hosts: z.object({ server: z.array(z.string()), links: z.array(z.string()), texts: z.array(z.string()) }),
  inputs: z.array(ImportInputState),
  /** The model order: the file's, the one a new assistant will use, and whether `modelAlias` must be sent. */
  modelAlias: z.object({ file: z.string(), use: z.string().nullable(), needed: z.boolean() }),
  /** What the file never holds and a person sets by hand afterwards. */
  notInFile: z.array(z.string()),
  /** Uploaded documents to load again, by source slug. */
  uploads: z.array(z.object({ source: z.string(), documents: z.number().int() })),
  /** No blocker, no input missing or invalid, no model order to choose. */
  ready: z.boolean(),
  /** The fingerprint an apply names: the file, the mode and target, the decisions, the answers (a secret only as given or not), the sites and the target objects as they are now. */
  state: z.string(),
});
export type ImportPlan = z.infer<typeof ImportPlan>;

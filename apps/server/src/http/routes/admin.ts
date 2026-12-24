import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  AddSuggestion,
  ANSWERS_EXPORT_HEADER_MAX,
  ANSWERS_FILE_MAX_BYTES,
  ANSWERS_FILE_ROWS_MAX,
  AnswersExportQuery,
  SuggestionFeedTestInput,
  SuggestionFeedTestResult,
  SuggestionItemPatch,
  AdminConversation,
  AssistantSuggestions,
  ErrorCode,
  KNOWLEDGE_FILE_MAX_BYTES,
  KNOWLEDGE_UPLOAD_MAX_FILES,
  type FileUploadCode,
  ApiSourceTestInput,
  ApiSourceTestResult,
  Assistant,
  AdminDefaults,
  AssistantInput,
  AssistantPatch,
  AssistantPreview,
  AssistantPreviewInput,
  AssistantTemplate,
  AssistantVersionDetail,
  AssistantVersionList,
  DocumentInput,
  KnowledgeDocument,
  KnowledgeDocumentSaved,
  KnowledgeSource,
  KnowledgeSourceInput,
  KnowledgeSourcePatch,
  KnowledgeSourceSaved,
  SourceAddressCheck,
  SourceAddressCheckInput,
  SourceSyncInput,
  FileUploadResult,
  ConversationSort,
  HandoffState,
  InboxCounts,
  StaleFilter,
  AdminMessageList,
  ModelAliasInfo,
  PauseWidgetInput,
  RestoreVersionInput,
  RunTraceList,
  TemplateQuery,
  UsageSummary,
  VERIFIED_IMPORT_ROWS_MAX,
  VerifiedAnswer,
  VerifiedAnswerFileImportResult,
  type VerifiedAnswerFileSkip,
  VerifiedAnswerImport,
  VerifiedAnswerImportResult,
  VerifiedAnswerInput,
  VerifiedAnswerSaved,
  Widget,
  WidgetInput,
  WidgetListQuery,
  WidgetPatch,
  WidgetSecret,
} from "@m-ai-a/protocol";
import { assertWidgetAssistant, refuseFeedsAsKnowledge, validateAssistantRefs } from "../../assistants/refs.js";
import { getVersion, listVersions, rowAtVersion } from "../../assistants/versions.js";
import { answerOnce, testLocale } from "../../runs/answer.js";
import { metrics } from "../../lib/metrics.js";
import { listTemplates, templateById } from "../../templates/assistants.js";
import { forgetSector, readSector, sectorFromTemplate } from "../../lib/sector.js";
import { DETECTABLE_LANGUAGES, defaultLanguage, selfTranslatingTexts } from "../../i18n/messages.js";
import { answerLanguagesProblem } from "../../i18n/answerLanguages.js";
import { addressLanguages, LANGUAGE_FILES, LANGUAGES } from "../../i18n/languages/index.js";
import { getAttachmentData, attachmentResponse } from "../../attachments/attachments.js";
import { conversationTraces } from "../../runs/trace.js";
import { DOCUMENT_TEXT } from "./sourcePages.js";
import {
  answerLanguagesOf,
  adminGetConversation,
  adminListConversations,
  inboxCounts,
  staleHours,
  createAssistant,
  createWidget,
  deleteAssistant,
  deleteSource,
  deleteWidget,
  assistantConfig,
  getAssistant,
  type AssistantRow,
  assistantTextsOf,
  mainLanguageOf,
  suggestionSourcesOf,
  type SourceRow,
  getSource,
  getWidget,
  isPushedSource,
  listAssistants,
  listDocuments,
  listMessages,
  listSources,
  listWidgets,
  pageCursor,
  readsWithHeaders,
  pauseWidget,
  resumeWidget,
  setSourceStatus,
  setWidgetSecret,
  toAssistant,
  toMessage,
  toSource,
  toWidget,
  updateAssistant,
  updatedStyle,
  updateWidget,
  originOf,
  queueSourceSync,
} from "../../db/store.js";
import { can, seesWholeAddress, WHOLE_ADDRESS_NOTE } from "../../auth/permissions.js";
import { isListSource, refusedState, shorterListId } from "../../knowledge/apiSyncState.js";
import { sourceOfTexts } from "../../knowledge/leftOut.js";
import { embedSourceDescriptions, organizationTimeZone, upsertDocument, type ShorterListAcceptance } from "../../knowledge/ingest.js";
import { answerKey, checkImportRows, deleteAnswer, deleteSourceDocument, importAnswers, listAnswers, saveAnswer } from "../../knowledge/answers.js";
import { correctedReplies, linkAnswer, replyCorrected } from "../../knowledge/answerLinks.js";
import { AnswersFileError, answersFileDisposition, NOT_TEXT_CHARS, readAnswersFile } from "../../knowledge/answersFile.js";
import { createSourceChecked, updateSourceChecked, type SourceWriter } from "../../knowledge/sources.js";
import { checkAddress, CHECK_MAX_REQUESTS, CHECK_MS } from "../../knowledge/addressCheck.js";
import { documentProblem, DocumentWithoutTextError, extractDocument } from "../../knowledge/extract.js";
import { HTML_LIMITS, HTML_LIMITS_TEXT, normalizeDate } from "../../knowledge/html.js";
import { documentEvent } from "../../knowledge/eventDates.js";
import { encrypt } from "../../lib/crypto.js";
import { csvFile } from "../../lib/csv.js";
import { ApiPageError, ApiThrottled, openHeaders, previewApi, TEST_MAX_REQUESTS, testLimits } from "../../knowledge/connectors/jsonApi.js";
import { withoutWords } from "../../lib/audit.js";
import { ApiError, badRequest, conflictBecause, notFound, refuseOlderRevision } from "../../lib/errors.js";
import { randomToken } from "../../lib/ids.js";
import { redactPii } from "../../lib/pii.js";
import { inSiteConversations, inSites } from "../../lib/siteFilter.js";
import { usageSince, utcDaysStart } from "../../lib/usageLedger.js";
import { MAX_SUGGESTIONS, suggestionKey, textHash } from "../../suggestions/choose.js";
import { FEED_MAX_SYNC_HOURS, FEED_PREVIEW_ITEMS, FEED_SYNC_HOURS, feedChanged, feedItems, readFeed } from "../../suggestions/feed.js";
import { suggestionsView } from "../../suggestions/lists.js";
import { requestSuggestionCheck, sourceChanged } from "../../suggestions/queue.js";
import { actorName, param, REVISION_CHECK, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import type { WidgetCache } from "../middleware.js";
import { publicSuffixWildcard } from "../../auth/origin.js";
import { secretOriginChanged } from "../../lib/storedSecrets.js";
import { assertChannelReady, connectionDeps, connectionsToUnregister, registerIfStale, unregisterAll } from "../../channels/store.js";
import { hostingCountry } from "../../lib/vendor.js";
import { examplesOf, withMark } from "../../examples/marks.js";
import { teamsOf } from "../../inbox/teams.js";
import { alertRecipients } from "../../inbox/alerts.js";

/** Rows left out of an imported file listed at most (all are counted). */
const SKIPPED_LISTED = 1000;

const tid = (c: Context<AppEnv>) => c.get("tenantId");

/**
 * Tests of a source's settings (test-api and test-feed together) per tenant per minute: each sends up to
 * TEST_MAX_REQUESTS requests to the site, so at most 200 a minute leave for sites from one organization's tests.
 */
export const SOURCE_TESTS_PER_MINUTE = 20;
/** Checks of an address per tenant per minute, counted apart: each sends up to CHECK_MAX_REQUESTS requests. */
const ADDRESS_CHECKS_PER_MINUTE = 5;

/** A wildcard on a public suffix (https://*.co.uk) would let anyone's site in: refused, line by line. */
function refusePublicSuffix(origins: string[] | undefined): void {
  const bad = (origins ?? []).flatMap((o, i) => (publicSuffixWildcard(o) ? [i] : []));
  if (!bad.length) return;
  throw badRequest(
    "a wildcard cannot cover a public suffix such as *.co.uk or *.github.io",
    bad.map((i) => ({ path: `allowedOrigins.${i}`, message: "a wildcard on a public suffix lets in every site under it", code: "custom", reason: "origin_public_suffix" })),
  );
}

/** Refuses answer languages that do not start with the widget's main language (`languages_default`), on the values it will have once saved. */
function refuseAnswerLanguages(widget: Parameters<typeof answerLanguagesProblem>[0]): void {
  const problem = answerLanguagesProblem(widget, defaultLanguage());
  if (problem) throw badRequest("invalid body", [problem]);
}

/** Whether the caller sees a source's whole address: an api or suggestions source's may carry a key (seesWholeAddress). */
const wholeAddress = (c: Context<AppEnv>, type: SourceRow["type"]) => !readsWithHeaders(type) || seesWholeAddress(c.get("actor"));

const AttachSource = z.object({ sourceId: z.string().min(1).max(64), changeNote: z.string().trim().max(300).optional() });
const CreatedWidget = z.object({ widget: Widget, identitySecret: z.string(), embedSnippet: z.string() });
const Snippet = z.object({ html: z.string() });
const UsageQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) });
const AdminPage = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(64).optional(),
});
const DocPage = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  /** Only the document with this externalId (at most one). */
  externalId: z.string().min(1).max(512).optional(),
});
const DocByExternalId = z.object({ externalId: z.string().min(1).max(512) });

export function adminRoutes(app: Hono<AppEnv>, s: Services, widgets: WidgetCache): void {
  const { sql } = s;
  const A = "Admin";

  /** Who saves a source, for the rules in knowledge/sources.ts. */
  const writer = (c: Context<AppEnv>): SourceWriter => ({ tenantId: tid(c), actor: c.get("actor"), secretsKey: s.secretsKey });

  const newSecret = () => `ga_whs_${randomToken(32)}`;
  const snippet = (widgetId: string) =>
    `<script src="${s.cfg.PUBLIC_BASE_URL}/widget/loader.js" data-widget-id="${widgetId}" async></script>`;

  // ------------------------------------------------------------------ defaults
  route(app, {
      method: "get", path: "/v1/admin/defaults", tag: A, summary: "What new widgets and assistants start with on this installation",
      description: "The installation's language (DEFAULT_LANGUAGE), the languages the widget has an interface for (each by its own name), the languages a question is recognised in (`detectable`, for a search glossary group), a new assistant's texts in the installation's language, the refusal and handoff messages that reach each visitor in their language by themselves, and for each form of address the languages whose built-in texts change with it.",
      auth: "admin", response: { status: 200, schema: AdminDefaults },
    },
    async (c) => {
      const language = defaultLanguage();
      const own = LANGUAGE_FILES[language].newAssistant;
      return c.json({
        language,
        languages: LANGUAGES.map((code) => ({ code, name: LANGUAGE_FILES[code].name })),
        assistant: { greeting: own.greeting, disclaimer: own.disclaimer },
        selfTranslating: { refusal: selfTranslatingTexts("guardrailRefusal"), handoff: selfTranslatingTexts("handoff") },
        address: addressLanguages(),
        detectable: [...DETECTABLE_LANGUAGES].sort(),
      } satisfies AdminDefaults);
    });

  // ---------------------------------------------------------------- assistants
  route(app, {
    method: "get", path: "/v1/admin/assistant-templates", tag: A, auth: "admin",
    summary: "List assistant templates (customer support, public services, online store, education, IT helpdesk, HR, developer docs)",
    description: "Those written for the organization's own sector come first (1.0.59).",
    query: TemplateQuery, response: { status: 200, schema: z.array(AssistantTemplate) },
  }, async (c, { query }) => c.json(listTemplates(query.locale, await readSector(sql, tid(c)))));

  route(app, { method: "get", path: "/v1/admin/assistants", tag: A, summary: "List assistants", auth: "admin", response: { status: 200, schema: z.array(Assistant) } },
    async (c) => {
      const { ids } = await examplesOf(sql, tid(c));
      return c.json((await listAssistants(sql, tid(c))).map((a) => withMark(ids, a.id, toAssistant(a))));
    });

  route(app, { method: "post", path: "/v1/admin/assistants", tag: A, summary: "Create an assistant", auth: "admin", body: AssistantInput, response: { status: 201, schema: Assistant } },
    async (c, { body }) => {
      await validateAssistantRefs(sql, s.models, tid(c), body);
      // The organization's first assistant, from a template for one sector (public-services), sets the organization's
      // wording, unless a person chose it in Settings (1.0.55). In the same transaction, so two created at once both
      // count as first (each sees only saved assistants); the cache is forgotten after the commit.
      const { row, changed } = await sql.begin(async (tx) => {
        const row = await createAssistant(tx, tid(c), body, { by: actorName(c), note: body.changeNote });
        return { row, changed: await sectorFromTemplate(tx, tid(c), row.id, row.template_id ? templateById(row.template_id)?.sector : undefined) };
      });
      if (changed) forgetSector(tid(c));
      return c.json(toAssistant(row), 201);
    });

  route(app, {
      method: "post", path: "/v1/admin/assistants/preview", tag: A, summary: "Try an assistant configuration before saving it",
      description: "Answers one question with the saved assistant changed by `draft` (or, without `assistantId`, a new assistant's defaults changed by it): the same guardrails, retrieval and prompt as the widget, but no conversation is stored and actions, MCP tools and page tools do not run. Uses model tokens; up to 60 questions a minute per tenant.",
      auth: "admin", body: AssistantPreviewInput, response: { status: 200, schema: AssistantPreview },
    },
    async (c, { body }) => {
      await s.limiter.hit(`preview:${tid(c)}`, 60, 60);
      let base: AssistantRow;
      if (body.assistantId) {
        const a = await getAssistant(sql, tid(c), body.assistantId);
        if (!a) throw notFound("assistant");
        base = a;
      } else {
        const now = new Date();
        const { changeNote: _note, ...defaults } = AssistantInput.parse({ name: body.draft.name ?? "Preview" });
        base = rowAtVersion({ id: "ast_preview", tenant_id: tid(c), version: 0, created_at: now, updated_at: now } as AssistantRow, defaults, 0);
      }
      const draft = stripUndefined(body.draft);
      await validateAssistantRefs(sql, s.models, tid(c), draft, body.assistantId);
      const saved = assistantConfig(base);
      const style = draft.style ? updatedStyle(draft.style, saved.style) : saved.style;
      const assistant = rowAtVersion(base, { ...saved, ...draft, style }, base.version);
      const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(120_000)]);
      // As in the widget, answerOnce masks the visitor's text when the assistant masks personal data.
      const r = await answerOnce({ sql, models: s.models, log: s.log, ...(s.officialReader ? { officialReader: s.officialReader } : {}) }, { tenantId: tid(c), assistant, question: body.question, history: body.history, access: body.access, signal, testRun: true, locale: await testLocale(sql, tid(c), assistant) });
      if (r.deploymentId) {
        metrics.tokens.inc({ direction: "input", deployment: r.deploymentId }, r.usage.inputTokens);
        metrics.tokens.inc({ direction: "output", deployment: r.deploymentId }, r.usage.outputTokens);
      }
      return c.json({
        answer: r.answer.trim(),
        citations: r.citations.map((x) => ({ index: x.index, documentId: x.documentId, title: x.title, url: x.url, ...(x.verified ? { verified: true } : {}), ...(x.official ? { official: x.official } : {}) })),
        guardrail: r.guardrail,
        handoff: r.handoff,
        refused: r.refused,
        usage: r.usage,
        latencyMs: r.latencyMs,
      });
    });

  route(app, { method: "get", path: "/v1/admin/assistants/{id}", tag: A, summary: "Get an assistant", auth: "admin", response: { status: 200, schema: Assistant } },
    async (c) => {
      const a = await getAssistant(sql, tid(c), param(c, "id"));
      if (!a) throw notFound("assistant");
      return c.json(withMark((await examplesOf(sql, tid(c))).ids, a.id, toAssistant(a)));
    });

  route(app, {
      method: "patch", path: "/v1/admin/assistants/{id}", tag: A, summary: "Update an assistant",
      description:
        `${REVISION_CHECK} An assistant's \`revision\` is its \`version\`: deleting a source, action, MCP server, playbook or (1.0.56) group it lists also raises it, ` +
        "and `revision` is checked before the items the lists name. A suggestions feed that does not exist is checked first and refused on its own: " +
        "a 400 with one entry in `details` (`path`: `suggestionSources.feedSourceId`; `reason`: `unknown_feed`; `missing`). Then every source, action, " +
        "MCP server, playbook or group listed that does not exist, all lists at once: a 400 with one entry per list (`path`: `sourceIds`, `actionIds`, " +
        "`mcpServerIds`, `playbookIds` or, 1.0.56, `handoff.teamIds`; `reason`: `unknown_source`, `unknown_action`, `unknown_mcp_server`, `unknown_playbook` or `unknown_team`; `missing`: the ids). " +
        "A group already in the saved list that no longer exists is left out instead. " +
        "A list left out is kept as saved and a list sent empty is cleared: send only the lists that changed.",
      auth: "admin", body: AssistantPatch, response: { status: 200, schema: Assistant },
    },
    async (c, { body }) => {
      // Saved meanwhile first: a list may name an item deleted since, which a fresh read no longer shows.
      if (body.revision !== undefined) {
        const now = await getAssistant(sql, tid(c), param(c, "id"));
        if (now) refuseOlderRevision("assistant", body.revision, now.version);
      }
      await validateAssistantRefs(sql, s.models, tid(c), body, param(c, "id"));
      const { changeNote, ...patch } = body;
      const a = await updateAssistant(sql, tid(c), param(c, "id"), stripUndefined(patch), { by: actorName(c), note: changeNote });
      if (!a) throw notFound("assistant");
      return c.json(toAssistant(a));
    });

  route(app, {
      method: "post", path: "/v1/admin/assistants/{id}/sources", tag: A, summary: "Add a knowledge source to an assistant",
      description: "Adds one source to the assistant's sources (a no-op when it is there already), without overwriting changes made meanwhile. Saves a new version.",
      auth: "admin", body: AttachSource, response: { status: 200, schema: Assistant },
    },
    async (c, { body }) => {
      if (!(await getSource(sql, tid(c), body.sourceId))) throw notFound("source");
      await refuseFeedsAsKnowledge(sql, tid(c), [body.sourceId]);
      const a = await sql.begin(async (tx) => {
        // The row lock makes concurrent edits of this assistant wait, so the list read here is current (a new
        // conversation does not).
        const [locked] = await tx<{ source_ids: string[] }[]>`
          SELECT source_ids FROM assistants WHERE tenant_id = ${tid(c)} AND id = ${param(c, "id")} FOR NO KEY UPDATE`;
        if (!locked) return null;
        if (locked.source_ids.includes(body.sourceId)) return getAssistant(tx, tid(c), param(c, "id"));
        return updateAssistant(tx, tid(c), param(c, "id"), { sourceIds: [...locked.source_ids, body.sourceId] }, { by: actorName(c), note: body.changeNote });
      });
      if (!a) throw notFound("assistant");
      return c.json(toAssistant(a));
    });

  route(app, {
      method: "get", path: "/v1/admin/assistants/{id}/suggestions", tag: A, summary: "What visitors see of an assistant's suggested questions",
      description:
        "Each list of suggested questions (the main one, then each language version's), with where each question came from and what the last check of the sources found: " +
        "`answered` (answers that only quote the sources would quote something), `quotesReady` (also with the keyword search alone), and whether it shows while a language model answers and while answers are only quotes.",
      auth: "admin", response: { status: 200, schema: AssistantSuggestions },
    },
    async (c) => {
      const a = await getAssistant(sql, tid(c), param(c, "id"));
      if (!a) throw notFound("assistant");
      return c.json(await suggestionsView(sql, a));
    });

  route(app, {
      method: "post", path: "/v1/admin/assistants/{id}/suggestions", tag: A, summary: "Add a visitor's question to the suggested questions",
      description:
        "For Insights' top questions: adds the text to the typed suggestions of the main list or of a language version, with personal data masked, and saves a new version. " +
        "With `fromVisitor` (the text as the visitor wrote it) where it came from is kept and shown while the text is unchanged. " +
        "Already in the list: nothing changes. A full list (6) is refused with 400 `suggestions_full`; a language without a version with 400 `language_no_version`.",
      auth: "admin", body: AddSuggestion, response: { status: 200, schema: AssistantSuggestions },
    },
    async (c, { body }) => {
      // Copied from what a visitor wrote: masked, as a verified answer's question copied from Insights.
      const text = redactPii(body.text).trim();
      if (text.length > 120) throw badRequest("the question is longer than 120 characters once personal data is masked", { reason: "suggestion_too_long" });
      const a = await sql.begin(async (tx) => {
        const [locked] = await tx<AssistantRow[]>`SELECT * FROM assistants WHERE tenant_id = ${tid(c)} AND id = ${param(c, "id")} FOR NO KEY UPDATE`;
        if (!locked) return null;
        const main = mainLanguageOf(locked);
        const version = body.language && body.language !== main ? body.language : null;
        const stored = (locked.texts ?? {}) as Record<string, { suggestions?: string[] }>;
        if (version && !assistantTextsOf(locked)[version]) throw badRequest(`the assistant has no version in "${version}"`, { reason: "language_no_version" });
        const list = version ? (assistantTextsOf(locked)[version]!.suggestions ?? []) : locked.suggestions;
        if (list.some((x) => suggestionKey(x) === suggestionKey(text))) return locked;
        if (list.length >= MAX_SUGGESTIONS) throw badRequest(`the list has ${MAX_SUGGESTIONS} suggested questions already: remove one first`, { reason: "suggestions_full" });
        const patch = version ? { texts: { ...stored, [version]: { ...stored[version], suggestions: [...list, text] } } } : { suggestions: [...list, text] };
        const saved = await updateAssistant(tx, tid(c), locked.id, patch as Parameters<typeof updateAssistant>[3], { by: actorName(c), note: "Added a suggested question from Insights" });
        if (body.fromVisitor) {
          await tx`
            INSERT INTO suggestion_origins (assistant_id, tenant_id, language, text_hash, origin, created_by)
            VALUES (${locked.id}, ${tid(c)}, ${version ?? main ?? ""}, ${textHash(text)}, 'top-question', ${actorName(c)})
            ON CONFLICT (assistant_id, language, text_hash) DO NOTHING`;
        }
        return saved;
      });
      if (!a) throw notFound("assistant");
      return c.json(await suggestionsView(sql, a));
    });

  route(app, {
      method: "patch", path: "/v1/admin/assistants/{id}/suggestions/{itemId}", tag: A, summary: "Hide a suggested question from a feed or the verified answers, or show it again",
      description:
        "For feed and verified-answer items (`itemId` in GET .../suggestions). A hidden item never shows, also when later reads bring it back. " +
        "A feed's item is hidden for every assistant that shows the feed.",
      auth: "admin", body: SuggestionItemPatch, response: { status: 200, schema: AssistantSuggestions },
    },
    async (c, { body }) => {
      const a = await getAssistant(sql, tid(c), param(c, "id"));
      if (!a) throw notFound("assistant");
      const feedId = suggestionSourcesOf(a).feedSourceId ?? "";
      const [item] = await sql<{ origin: "feed" | "answers"; source_id: string | null }[]>`
        UPDATE suggestion_items SET hidden = ${body.hidden}
        WHERE tenant_id = ${tid(c)} AND id = ${param(c, "itemId")} AND ((origin = 'feed' AND source_id = ${feedId}) OR (origin = 'answers' AND assistant_id = ${a.id}))
        RETURNING origin, source_id`;
      if (!item) throw notFound("suggestion item");
      // A hidden item is not checked: shown again, it is checked before it can show (for each assistant of the feed).
      if (!body.hidden) {
        if (item.origin === "feed" && item.source_id) await feedChanged(sql, tid(c), item.source_id);
        else await requestSuggestionCheck(sql, tid(c), a.id);
      }
      return c.json(await suggestionsView(sql, a));
    });

  route(app, {
      method: "get", path: "/v1/admin/assistants/{id}/versions", tag: A, summary: "Version history of an assistant (newest first)",
      description: "Every saved configuration, who saved it, the note given, and which fields changed.",
      auth: "admin", response: { status: 200, schema: AssistantVersionList },
    },
    async (c) => {
      const a = await getAssistant(sql, tid(c), param(c, "id"));
      if (!a) throw notFound("assistant");
      return c.json({ items: await listVersions(sql, tid(c), a.id) });
    });

  route(app, { method: "get", path: "/v1/admin/assistants/{id}/versions/{version}", tag: A, summary: "One saved configuration", auth: "admin", response: { status: 200, schema: AssistantVersionDetail } },
    async (c) => {
      const v = await getVersion(sql, tid(c), param(c, "id"), Number.parseInt(param(c, "version"), 10) || 0);
      if (!v) throw notFound("version");
      return c.json(v);
    });

  route(app, {
      method: "post", path: "/v1/admin/assistants/{id}/versions/{version}/restore", tag: A, summary: "Restore a saved configuration",
      description: `Saves it as a new version (history is never rewritten). Knowledge sources, actions, MCP servers, playbooks and groups deleted since are left out. ${REVISION_CHECK}`,
      auth: "admin", body: RestoreVersionInput, response: { status: 200, schema: Assistant },
    },
    async (c, { body }) => {
      const n = Number.parseInt(param(c, "version"), 10) || 0;
      const v = await getVersion(sql, tid(c), param(c, "id"), n);
      if (!v) throw notFound("version");
      const cfg = v.config;
      const models = s.models.forTenant(tid(c));
      if (!models.hasAlias(cfg.modelAlias)) {
        throw badRequest(`version ${n} uses the model alias "${cfg.modelAlias}", which is no longer configured`, { aliases: models.describe().map((m) => m.alias) });
      }
      const existing = async (table: "knowledge_sources" | "actions" | "mcp_servers" | "playbooks" | "teams", ids: string[]) =>
        ids.length ? new Set((await sql<{ id: string }[]>`SELECT id FROM ${sql(table)} WHERE tenant_id = ${tid(c)} AND id = ANY(${ids})`).map((r) => r.id)) : new Set<string>();
      const [srcs, acts, mcps, pbks, teams] = await Promise.all([
        existing("knowledge_sources", cfg.sourceIds), existing("actions", cfg.actionIds), existing("mcp_servers", cfg.mcpServerIds), existing("playbooks", cfg.playbookIds),
        existing("teams", cfg.handoff.teamIds ?? []),
      ]);
      const feedId = cfg.suggestionSources.feedSourceId;
      const feedKept = !!feedId && (await existing("knowledge_sources", [feedId])).has(feedId);
      const next = {
        ...cfg,
        suggestionSources: { ...cfg.suggestionSources, feedSourceId: feedKept ? feedId : null },
        sourceIds: cfg.sourceIds.filter((x) => srcs.has(x)),
        actionIds: cfg.actionIds.filter((x) => acts.has(x)),
        mcpServerIds: cfg.mcpServerIds.filter((x) => mcps.has(x)),
        playbookIds: cfg.playbookIds.filter((x) => pbks.has(x)),
        // Limited to some groups (1.0.56): those still there, none as an empty list (never every group).
        handoff: { ...cfg.handoff, teamIds: cfg.handoff.teamIds?.filter((x) => teams.has(x)) ?? null },
      };
      const count = (x: typeof cfg) => x.sourceIds.length + x.actionIds.length + x.mcpServerIds.length + x.playbookIds.length + (x.handoff.teamIds?.length ?? 0);
      const dropped = count(cfg) - count(next) + (feedId && !feedKept ? 1 : 0);
      const note = body.note ?? `Restored version ${n}${dropped ? ` (left out ${dropped} deleted reference${dropped > 1 ? "s" : ""})` : ""}`;
      const a = await updateAssistant(sql, tid(c), param(c, "id"), { ...next, revision: body.revision }, { by: actorName(c), note });
      if (!a) throw notFound("assistant");
      return c.json(toAssistant(a));
    });

  route(app, { method: "delete", path: "/v1/admin/assistants/{id}", tag: A, summary: "Delete an assistant (and its widgets and evaluation suites)", auth: "admin", owner: "assistants.delete", response: { status: 204 } },
    async (c) => {
      // Its channel widgets go too: their addresses come off the providers afterwards (Telegram's webhook).
      const registered = await connectionsToUnregister(sql, tid(c), { assistantId: param(c, "id") }, connectionDeps(s));
      if (!(await deleteAssistant(sql, tid(c), param(c, "id")))) throw notFound("assistant");
      void unregisterAll(registered, s.log);
      return c.body(null, 204);
    });

  // ------------------------------------------------------------------- widgets
  /** Nobody signs in to the site on a messaging service: a channel widget is for everyone (its people are anonymous). */
  const channelAccess = () =>
    badRequest("invalid body", [{ path: "access", message: "a channel widget is used by everyone: nobody signs in on a messaging service", code: "custom", reason: "channel_access" }]);
  route(app, {
      method: "get", path: "/v1/admin/widgets", tag: A, summary: "List widgets",
      description: "`?kind=website` or `?kind=channel` lists one kind (1.0.52); without it, every widget.",
      auth: "admin", query: WidgetListQuery, response: { status: 200, schema: z.array(Widget) },
    },
    async (c, { query }) => {
      // People limited to some sites (1.0.51) see only those.
      const scope = c.get("actor").widgetScope;
      const { ids } = await examplesOf(sql, tid(c));
      return c.json((await listWidgets(sql, tid(c), query.kind)).filter((w) => !scope || scope.includes(w.id)).map((w) => withMark(ids, w.id, toWidget(w, s.secretsKey))));
    });

  route(app, {
      method: "post", path: "/v1/admin/widgets", confirm: { action: "widgets.create", when: "always" }, tag: A, summary: "Create a widget",
      description:
        "Returns the identity secret ONCE. Keep it on your backend; it signs user tokens. " +
        "`kind: \"channel\"` (1.0.52) makes a widget for a messaging service, connected with PUT /v1/admin/widgets/{id}/channel: it starts " +
        "paused (the channel is off until POST …/resume), is used by everyone (`access: \"signed-in\"` is refused) and runs on no site.",
      auth: "admin", body: WidgetInput, response: { status: 201, schema: CreatedWidget },
    },
    async (c, { body }) => {
      await assertWidgetAssistant(sql, tid(c), body.assistantId);
      refusePublicSuffix(body.allowedOrigins);
      refuseAnswerLanguages(body);
      if (body.kind === "channel" && body.access === "signed-in") throw channelAccess();
      const secret = newSecret();
      const w = await createWidget(sql, tid(c), body.kind === "channel" ? { ...body, allowedOrigins: [] } : body, encrypt(s.secretsKey, secret), actorName(c));
      return c.json({ widget: toWidget(w, s.secretsKey), identitySecret: secret, embedSnippet: snippet(w.id) }, 201);
    });

  route(app, { method: "get", path: "/v1/admin/widgets/{id}", tag: A, summary: "Get a widget", auth: "admin", response: { status: 200, schema: Widget } },
    async (c) => {
      const w = await getWidget(sql, tid(c), param(c, "id"));
      if (!w) throw notFound("widget");
      return c.json(withMark((await examplesOf(sql, tid(c))).ids, w.id, toWidget(w, s.secretsKey)));
    });

  route(app, { method: "get", path: "/v1/admin/widgets/{id}/snippet", tag: A, summary: "Embed snippet for a widget", auth: "admin", response: { status: 200, schema: Snippet } },
    async (c) => {
      const w = await getWidget(sql, tid(c), param(c, "id"));
      if (!w) throw notFound("widget");
      return c.json({ html: snippet(w.id) });
    });

  route(app, {
      method: "patch", path: "/v1/admin/widgets/{id}", tag: A, summary: "Update a widget",
      description: `${REVISION_CHECK} Pausing, resuming and a new identity secret do not raise it.`,
      auth: "admin", body: WidgetPatch, response: { status: 200, schema: Widget },
    },
    async (c, { body }) => {
      if (body.assistantId) await assertWidgetAssistant(sql, tid(c), body.assistantId);
      refusePublicSuffix(body.allowedOrigins);
      if (body.access === "signed-in" && (await getWidget(sql, tid(c), param(c, "id")))?.kind === "channel") throw channelAccess();
      // Checked on the saved row merged with the patch, only when the patch changes the languages or the widget's language.
      const languages = body.answerLanguages !== undefined || body.defaultLocale !== undefined;
      const w = await updateWidget(sql, tid(c), param(c, "id"), stripUndefined(body), languages
        ? (saved) => refuseAnswerLanguages({ answerLanguages: body.answerLanguages ?? answerLanguagesOf(saved), defaultLocale: body.defaultLocale !== undefined ? body.defaultLocale : saved.default_locale })
        : undefined);
      if (!w) throw notFound("widget");
      widgets.invalidate(w.id);
      return c.json(toWidget(w, s.secretsKey));
    });

  route(app, { method: "post", path: "/v1/admin/widgets/{id}/rotate-secret", confirm: { action: "widgets.identity-secret", when: "always" }, tag: A, summary: "Rotate the identity secret", description: "Existing user tokens stop working immediately.", auth: "admin", response: { status: 200, schema: WidgetSecret } },
    async (c) => {
      const secret = newSecret();
      if (!(await setWidgetSecret(sql, tid(c), param(c, "id"), encrypt(s.secretsKey, secret)))) throw notFound("widget");
      widgets.invalidate(param(c, "id"));
      return c.json({ widgetId: param(c, "id"), identitySecret: secret });
    });

  route(app, {
      method: "post", path: "/v1/admin/widgets/{id}/pause", tag: A, summary: "Pause a widget",
      description:
        "Stops the chat at once, for an incident or until something is fixed: new conversations, questions, searches and help-center reads get " +
        "403 `widget_paused` (questions are checked on the database, so none is taken once this returned; other server instances follow within " +
        "about 5 seconds for the rest, so a search there may still run meanwhile). Once this has returned nothing new starts for the widget's " +
        "visitors: a question taken before ends with run.cancelled (reason `widget_paused`; stored as cancelled, not counted as a failure) " +
        "before its next model call, a failover to another model, or a tool (a knowledge search, an action, a page tool; an action the visitor " +
        "approves afterwards is not performed, though tool-results answers 204), each read on the database milliseconds before it, keeping as " +
        "cancelled the answer it had begun; an answer already being written finishes (complete when it calls no tool, without follow-up " +
        "questions). The team's own AI tools (inbox drafts, Insights topic reports) keep working. " +
        "`mode` says what visitors see: `hide`, no button on pages loaded from now on (within a minute: the public config is cached), and a chat " +
        "already open shows a notice at the next question; `notice`, the button stays and the chat shows a fixed notice with the widget's notice " +
        "and links. Conversations a person on the team handles go on (messages, replies), and visitors can still ask for a person (without an AI " +
        "summary). Pausing a paused widget changes only `mode`; with `whilePaused`, a widget that is not paused (resumed meanwhile) gives 409 " +
        "`not_paused` and stays as it is. Not part of PATCH, and `updatedAt` does not change: a form saved meanwhile neither undoes nor " +
        "overwrites it. Recorded in the audit log (`widgets.pause`, with the mode).",
      auth: "admin", body: PauseWidgetInput, response: { status: 200, schema: Widget },
    },
    async (c, { body }) => {
      const w = await pauseWidget(sql, tid(c), param(c, "id"), body.mode, actorName(c), body.whilePaused);
      if (!w && body.whilePaused && (await getWidget(sql, tid(c), param(c, "id")))) throw conflictBecause("the widget is not paused: someone resumed it meanwhile", "not_paused");
      if (!w) throw notFound("widget");
      widgets.invalidate(w.id);
      return c.json(toWidget(w, s.secretsKey));
    });

  route(app, {
      method: "post", path: "/v1/admin/widgets/{id}/resume", tag: A, summary: "Resume a paused widget",
      description:
        "Questions, new conversations, searches and help-center reads are taken again at once on every server instance (a pause an instance still " +
        "holds in its copy of the widget is confirmed on the database first); pages loaded from now on show the chat as before (within a minute). " +
        "Nothing to do when it runs. Recorded in the audit log (`widgets.resume`). " +
        "A channel widget (1.0.52) that is off is switched on: it needs its connection with every required field (409 `not_connected`, " +
        "`missing_fields` with `fields`, or `secret_unreadable`), and where the server sets its own address at the provider (Telegram) and the " +
        "provider does not hold the saved connection's, it is set first; when the provider refuses, the channel stays off (409 `not_registered`). " +
        "A channel that is already on is left as it is, as any widget that runs (POST …/channel/register sets the address again).",
      auth: "admin", response: { status: 200, schema: Widget },
    },
    async (c) => {
      const saved = await getWidget(sql, tid(c), param(c, "id"));
      // Only a channel that is off is switched on here; one already on is left as it is.
      if (saved?.kind === "channel" && saved.paused_at) {
        await assertChannelReady(sql, s.secretsKey, saved);
        // On through the API as through the console: the provider gets this server's address first when it lacks it.
        const r = await registerIfStale(sql, connectionDeps(s), saved, c.req.raw.signal);
        if (r && !r.ok) throw conflictBecause(`the provider did not take this server's address: ${r.detail ?? r.code ?? "refused"}`, "not_registered");
      }
      const w = await resumeWidget(sql, tid(c), param(c, "id"));
      if (!w) throw notFound("widget");
      widgets.invalidate(w.id);
      return c.json(toWidget(w, s.secretsKey));
    });

  route(app, { method: "delete", path: "/v1/admin/widgets/{id}", tag: A, summary: "Delete a widget (and its conversations)", auth: "admin", owner: "widgets.delete", response: { status: 204 } },
    async (c) => {
      // A channel widget's address comes off its provider afterwards (Telegram's webhook), best effort.
      const registered = await connectionsToUnregister(sql, tid(c), { widgetId: param(c, "id") }, connectionDeps(s));
      if (!(await deleteWidget(sql, tid(c), param(c, "id")))) throw notFound("widget");
      widgets.invalidate(param(c, "id"));
      void unregisterAll(registered, s.log);
      return c.body(null, 204);
    });

  // ------------------------------------------------------------------ knowledge
  route(app, { method: "get", path: "/v1/admin/sources", tag: A, summary: "List knowledge sources", description: WHOLE_ADDRESS_NOTE, auth: "admin", response: { status: 200, schema: z.array(KnowledgeSource) } },
    async (c) => {
      const { ids } = await examplesOf(sql, tid(c));
      return c.json((await listSources(sql, tid(c))).map((r) => withMark(ids, r.id, toSource(r, s.secretsKey, wholeAddress(c, r.type)))));
    });

  route(app, {
      method: "post", path: "/v1/admin/sources", tag: A, summary: "Create a knowledge source",
      description:
        "url and sitemap sources are crawled in the background right away (a sitemap URL ending in /llms.txt is read as an llms.txt index). " +
        "manual sources are filled with PUT .../documents or by uploading files; answers sources with PUT .../answers. " +
        "api sources read the JSON API at url with `config` (items path, field mapping, pagination); request headers are stored encrypted and never returned. " +
        `suggestions sources read a JSON list of suggested questions at url with \`feed\` (defaults: a content_feed feed), every ${FEED_SYNC_HOURS} hours unless syncIntervalHours says otherwise (at most ${FEED_MAX_SYNC_HOURS}, so that its items never expire between reads; null: only when synced by hand); they are never indexed.`,
      auth: "admin", body: KnowledgeSourceInput, response: { status: 201, schema: KnowledgeSource },
    },
    async (c, { body }) => {
      const src = await createSourceChecked(sql, writer(c), body);
      if (src.description) await embedSourceDescriptions(s.ingest, { tenantId: tid(c), sourceId: src.id });
      if (!isPushedSource(src.type) && (await queueSourceSync(sql, tid(c), src.id))) src.status = "queued";
      return c.json(toSource(src, s.secretsKey), 201);
    });

  route(app, { method: "get", path: "/v1/admin/sources/{id}", tag: A, summary: "Get a knowledge source", description: WHOLE_ADDRESS_NOTE, auth: "admin", response: { status: 200, schema: KnowledgeSource } },
    async (c) => {
      const src = await getSource(sql, tid(c), param(c, "id"));
      if (!src) throw notFound("source");
      return c.json(withMark((await examplesOf(sql, tid(c))).ids, src.id, toSource(src, s.secretsKey, wholeAddress(c, src.type))));
    });

  route(app, {
      method: "post", path: "/v1/admin/sources/{id}/sync", tag: A, summary: "Re-crawl a source now",
      description:
        "Without a body, or with one not sent as JSON, one that does not parse or one not a JSON object, an ordinary sync (nothing happens while one is queued or running). " +
        "`api`, `sitemap` and `website` (1.0.59) sources: `acceptShorterList` accepts, for this one sync, the list the last sync refused, by the `id` of the source's `shorterList` as it was read: " +
        "409 `changed` when the source refuses no list or another one by then, 409 `already_running` while a sync of the source is queued, running or waiting to be tried again.",
      auth: "admin", body: SourceSyncInput, bodyOptional: true, response: { status: 202, schema: KnowledgeSource },
    },
    async (c, { body }) => {
      const src = await getSource(sql, tid(c), param(c, "id"));
      if (!src) throw notFound("source");
      if (isPushedSource(src.type)) throw badRequest(`${src.type} sources are not crawled: update them with PUT /${src.type === "answers" ? "answers" : "documents"}`);
      const accept = body.acceptShorterList;
      const running = () => conflictBecause("a sync of this source is queued, running or waiting to be tried again: accept the shorter list when it has ended", "already_running");
      let acceptShorterList: ShorterListAcceptance | undefined;
      if (accept) {
        if (!isListSource(src.type)) {
          throw badRequest("only api, sitemap and website sources refuse a shorter list", [{ path: "acceptShorterList", message: "only api, sitemap and website sources refuse a shorter list", code: "custom" }]);
        }
        if (src.status === "queued" || src.status === "running") throw running();
        // The admin accepts the list they read (its id), and only while it is the one the last sync refused: a
        // sync since may have refused another one. What the accepted sync would remove and the settings it read
        // with come from that refusal, never from the request: it removes exactly those documents, under those
        // settings, or nothing.
        const refused = refusedState(src);
        if (!refused || shorterListId(src.id, refused) !== accept.id) {
          throw conflictBecause("the last sync of this source refused no list, or another one than this id names: there is nothing to accept (read the source again)", "changed");
        }
        const actor = c.get("actor");
        acceptShorterList = {
          items: refused.items,
          toRemove: refused.toRemove,
          digest: refused.digest,
          scope: refused.scope,
          actor: { type: actor.type, id: actor.id, name: actor.type === "user" ? (actor.email ?? actor.name) : actor.name },
          requestId: c.get("requestId") ?? null,
        };
      }
      // An acceptance is not queued while another sync job of the source waits (a failed attempt to be tried again may carry one).
      if (await queueSourceSync(sql, tid(c), src.id, acceptShorterList ? { acceptShorterList } : {}, !!acceptShorterList)) {
        src.status = "queued";
        src.last_error = null;
      } else if (accept) {
        throw running();
      }
      return c.json(toSource(src, s.secretsKey, wholeAddress(c, src.type)), 202);
    });

  route(app, {
      method: "patch", path: "/v1/admin/sources/{id}", tag: A, summary: "Update a knowledge source",
      description:
        `${REVISION_CHECK} Reads (syncs) and their results do not raise it. A new address or reading setting (\`url\`, \`maxPages\`, \`config\`, \`feed\`) has the source read again (1.0.59): ` +
        "`reread` says whether at once or after the read running now, and is null when nothing a read uses changed. Until that read ends well, the documents stay as they are. " +
        "Of a website whose new address leaves documents outside it, `outside` says how many: the read does not remove them by itself, but offers a list to accept (`shorterList`, with `outside`).",
      auth: "admin", body: KnowledgeSourcePatch, response: { status: 200, schema: KnowledgeSourceSaved },
    },
    async (c, { body }) => {
      const saved = await updateSourceChecked(sql, writer(c), param(c, "id"), body);
      if (!saved) throw notFound("source");
      const { before, source: src } = saved;
      if (src.description && src.description !== before.description) await embedSourceDescriptions(s.ingest, { tenantId: tid(c), sourceId: src.id });
      // Who may read it, or its description, can change what answers suggested questions.
      await sourceChanged(sql, tid(c), src.id);
      return c.json({ ...toSource(src, s.secretsKey), reread: saved.reread, outside: saved.outside });
    });

  route(app, {
      method: "post", path: "/v1/admin/sources/check-address", tag: A, summary: "Look at a site before adding it as a source",
      description:
        "What a sync of this website, sitemap (or llms.txt) or single page would meet: `problems`, with the codes of a failed sync (`robots_closed`, `needs_javascript`, `noindex`, " +
        "`http_status`, `site_unreachable`, `private_network` and the others), empty when it can be read; how many pages were found (`more`: there may be others) and in which `sections`, " +
        "to leave out with `leftOutFolders` when the source is created; how many robots.txt closes. For a website that leads to another site or folder, `landed` is the address to use. " +
        `It reads as a sync does, by the same rules and to the same addresses only: at most ${CHECK_MAX_REQUESTS} requests, and it answers within ${CHECK_MS.all / 1000} s with what it knows by then. Nothing is saved. ` +
        `Up to ${ADDRESS_CHECKS_PER_MINUTE} checks a minute per tenant, then 429 \`rate_limited\` with Retry-After.`,
      auth: "admin", body: SourceAddressCheckInput, response: { status: 200, schema: SourceAddressCheck },
    },
    async (c, { body }) => {
      await s.limiter.hit(`source-check:${tid(c)}`, ADDRESS_CHECKS_PER_MINUTE, 60);
      return c.json(await checkAddress(body.type, body.url, { allowPrivate: s.ingest.allowPrivate }));
    });

  route(app, {
      method: "post", path: "/v1/admin/sources/test-api", tag: A, summary: "Try the settings of an api source",
      description:
        "Reads the first page of the API with these settings and returns the first 3 documents it would store (content cut for preview). Nothing is saved. " +
        `Without config.headers, the headers stored for sourceId are used. A test sends at most ${TEST_MAX_REQUESTS} requests, redirects included, tries no request again ` +
        "(an API answering 429 or 503 fails it) and stops after SOURCE_TEST_TIMEOUT_MS (10 s by default) with `reason: timeout` and `details.seconds`. " +
        `A tenant runs up to ${SOURCE_TESTS_PER_MINUTE} tests a minute (test-api and test-feed together), then gets 429 \`rate_limited\` with Retry-After.`,
      auth: "admin", body: ApiSourceTestInput, response: { status: 200, schema: ApiSourceTestResult },
    },
    async (c, { body }) => {
      await s.limiter.hit(`source-test:${tid(c)}`, SOURCE_TESTS_PER_MINUTE, 60);
      const headers = await testHeaders(c, body.config.headers, body.sourceId, body.url, "config.headers");
      const limits = testLimits(s.cfg.SOURCE_TEST_TIMEOUT_MS);
      try {
        const timeZone = body.config.fields.eventDate ? await organizationTimeZone(sql, tid(c), body.sourceId ?? undefined) : null;
        const r = await previewApi(body.url, { ...body.config, timeZone }, { allowPrivate: s.ingest.allowPrivate, headers, ...limits });
        return c.json({
          itemCount: r.itemCount,
          documents: r.documents.map((d) => ({ externalId: d.externalId, title: d.title, url: d.url, published: d.published, modified: d.modified, eventStart: d.eventStart, eventEnd: d.eventEnd, content: d.content })),
        });
      } catch (err) {
        throw testFailed("API", err, limits.signal);
      }
    });

  /**
   * Why a test of the settings failed, with a stable `details.reason` (and `details.status` for http_error) when the
   * cause is known; past its time limit, `timeout` with the limit in `details.seconds`.
   */
  function testFailed(what: "API" | "feed", err: unknown, deadline: AbortSignal): ApiError {
    if (deadline.aborted) {
      const seconds = Math.round(s.cfg.SOURCE_TEST_TIMEOUT_MS / 1000);
      return new ApiError(ErrorCode.BadRequest, `could not read the ${what}: the test stopped after ${seconds} s, the longest a test waits (a sync waits longer)`, { reason: "timeout", seconds });
    }
    const reason = err instanceof ApiPageError ? err.reason : err instanceof ApiThrottled ? "http_error" : undefined;
    const status = err instanceof ApiPageError || err instanceof ApiThrottled ? err.status : undefined;
    return new ApiError(ErrorCode.BadRequest, `could not read the ${what}: ${(err as Error).message}`, reason ? { reason, ...(status ? { status } : {}) } : undefined);
  }

  /** The headers a test sends: those given, else those stored for `sourceId`, only to that source's own origin (`field`: where they are given). */
  async function testHeaders(c: Context<AppEnv>, given: Record<string, string> | undefined, sourceId: string | undefined, url: string, field: string): Promise<Record<string, string>> {
    if (given !== undefined || !sourceId) return given ?? {};
    const src: SourceRow | null = await getSource(sql, tid(c), sourceId);
    if (!src) throw notFound("source");
    // Stored headers (API keys) only ever go to the origin of the source they were saved for.
    const origin = src.url ? originOf(src.url) : null;
    if (src.secret_headers_enc && (!origin || originOf(url) !== origin)) throw secretOriginChanged(field, "headers", src.url);
    // Headers saved under another SECRET_KEY: a 400 with `reason: "secret_unreadable"` (app.ts).
    return openHeaders(s.secretsKey, src.secret_headers_enc, { kind: "source", id: src.id, tenantId: src.tenant_id }, s.log);
  }

  route(app, {
      method: "post", path: "/v1/admin/sources/test-feed", tag: A, summary: "Try the settings of a suggestions source",
      description:
        "Reads the feed with these settings (100 items at most) and returns how many items it has and the first 10 by rank, each with why it would be skipped " +
        "(`no_text`, `too_short`, `too_long`, `personal_data`, `duplicate`); personal data in the texts is masked. Nothing is saved. Without feed.headers, the headers stored for sourceId are used. " +
        `Limits as for test-api: a feed whose pages need more than ${TEST_MAX_REQUESTS} requests is shown with the items of the pages read, ` +
        `and up to ${SOURCE_TESTS_PER_MINUTE} tests a minute per tenant, test-api included.`,
      auth: "admin", body: SuggestionFeedTestInput, response: { status: 200, schema: SuggestionFeedTestResult },
    },
    async (c, { body }) => {
      await s.limiter.hit(`source-test:${tid(c)}`, SOURCE_TESTS_PER_MINUTE, 60);
      const headers = await testHeaders(c, body.feed.headers, body.sourceId, body.url, "feed.headers");
      const limits = testLimits(s.cfg.SOURCE_TEST_TIMEOUT_MS);
      try {
        const read = await readFeed(body.url, body.feed, { allowPrivate: s.ingest.allowPrivate, headers, ...limits });
        const items = feedItems(read.raw, body.feed).slice(0, FEED_PREVIEW_ITEMS);
        return c.json({
          itemCount: read.raw.length,
          // Masked, as everywhere in the console: also an item skipped for another reason (too long) may hold personal data.
          items: items.map((i) => ({ text: redactPii(i.text), language: i.language, rank: i.rank, url: i.targetUrl, externalId: i.externalId, skipped: i.skipped })),
        });
      } catch (err) {
        throw testFailed("feed", err, limits.signal);
      }
    });

  route(app, {
      method: "post", path: "/v1/admin/sources/{id}/files", tag: A, summary: "Upload files to a manual source",
      description:
        "multipart/form-data with one or more `file` fields (PDF, DOCX, HTML, Markdown, plain text; up to 20 MB each, 25 files and 100 MB per request). " +
        "Uploading a file with the same name replaces the earlier version; one left out of the answers stays out, and its entry says so (`leftOut`, 1.0.59): DELETE …/left-out uses it again.",
      auth: "admin", response: { status: 200, schema: FileUploadResult },
    },
    async (c) => {
      const src = await getSource(sql, tid(c), param(c, "id"));
      if (!src) throw notFound("source");
      if (src.type !== "manual") throw badRequest("files can only be added to manual sources (crawled sources would remove them on the next sync)");
      let form: Record<string, string | File | (string | File)[]>;
      try {
        form = await c.req.parseBody({ all: true });
      } catch {
        throw badRequest("expected multipart/form-data");
      }
      const files = ([] as (string | File)[]).concat(form.file ?? form["file[]"] ?? []).filter((f): f is File => typeof f !== "string");
      if (!files.length) throw badRequest("no files: send them as multipart/form-data fields named \"file\"");
      if (files.length > KNOWLEDGE_UPLOAD_MAX_FILES) throw badRequest(`at most ${KNOWLEDGE_UPLOAD_MAX_FILES} files per request`);
      const results: FileUploadResult["results"] = [];
      const failed = (name: string, code: FileUploadCode, error: string, limit?: number, pageLimits?: typeof HTML_LIMITS) =>
        results.push({ name, documentId: null, title: null, changed: false, error, code, ...(limit ? { limit } : {}), ...(pageLimits ? { pageLimits } : {}) });
      for (const f of files) {
        const name = (f.name || "upload").replace(/[\\/]+/g, "_").slice(0, 200);
        if (!f.size) {
          failed(name, "file_empty", "the file is empty");
          continue;
        }
        if (f.size > KNOWLEDGE_FILE_MAX_BYTES) {
          failed(name, "file_too_large", "file larger than 20 MB", KNOWLEDGE_FILE_MAX_BYTES);
          continue;
        }
        try {
          const doc = await extractDocument(Buffer.from(await f.arrayBuffer()), { contentType: f.type, name });
          // Knowledge stored in part would look complete (as a PDF with too many pages): the file is split instead.
          if (doc.truncated) {
            failed(name, "file_too_large", `the file is too large to read whole (${HTML_LIMITS_TEXT}): split it into smaller files`, undefined, HTML_LIMITS);
            continue;
          }
          if (!doc.text.trim()) throw new DocumentWithoutTextError("no text found");
          const r = await upsertDocument(s.ingest, src, { externalId: `file:${name}`, title: doc.title, url: null, content: doc.text, published: doc.published, modified: doc.modified });
          results.push({ name, documentId: r.id, title: doc.title, changed: r.changed, leftOut: r.leftOut, error: null, code: null });
        } catch (err) {
          const code = documentProblem(err);
          if (!code) s.log.warn({ err, file: name }, "file ingest failed");
          failed(name, code ?? "file_unreadable", code ? (err as Error).message : "could not read this file");
        }
      }
      if (results.some((x) => x.documentId)) await setSourceStatus(sql, tid(c), src.id, "succeeded");
      if (results.some((x) => x.changed)) await sourceChanged(sql, tid(c), src.id);
      return c.json({ results });
    });

  route(app, { method: "delete", path: "/v1/admin/sources/{id}", tag: A, summary: "Delete a source and all its documents", auth: "admin", response: { status: 204 } },
    async (c) => {
      if (!(await deleteSource(sql, tid(c), param(c, "id"), actorName(c)))) throw notFound("source");
      return c.body(null, 204);
    });

  route(app, { method: "get", path: "/v1/admin/sources/{id}/documents", tag: A, summary: "List documents of a source", auth: "admin", query: DocPage, response: { status: 200, schema: z.array(KnowledgeDocument) } },
    async (c, { query }) => {
      if (!(await getSource(sql, tid(c), param(c, "id")))) throw notFound("source");
      return c.json(await listDocuments(sql, tid(c), param(c, "id"), query.limit, query.offset, query.externalId));
    });

  route(app, {
      method: "put", path: "/v1/admin/sources/{id}/documents", tag: A, summary: "Upsert a document",
      description:
        "Push content from any system (CMS, ticketing, docs build) into a manual source. Same externalId replaces; unchanged content is a no-op (`changed: false`), " +
        "except the first push after an upgrade that splits documents into passages differently (1.0.46), which splits it again and answers `changed: true`. " +
        "Crawled sources are rejected (the next sync would remove the document). `leftOut` (1.0.59) says when no answer uses the document: it was left out, or it is new and another source " +
        "of the organization leaves out the page at its `url` (without `url` it is compared with none). DELETE …/left-out uses it again.",
      auth: "admin", body: DocumentInput, response: { status: 200, schema: KnowledgeDocumentSaved },
    },
    async (c, { body }) => {
      const src = await getSource(sql, tid(c), param(c, "id"));
      if (!src) throw notFound("source");
      if (src.type === "answers") throw badRequest("answers sources are updated with PUT /answers");
      if (src.type !== "manual") throw badRequest("documents can only be pushed to manual sources (crawled sources would remove them on the next sync)");
      const result = await upsertDocument(s.ingest, src, {
        externalId: body.externalId ?? body.url ?? body.title,
        title: body.title,
        url: body.url,
        content: body.content,
        published: body.publishedAt ? normalizeDate(body.publishedAt) : null,
        modified: body.modifiedAt ? normalizeDate(body.modifiedAt) : null,
        ...(body.eventStart ? documentEvent(body, await organizationTimeZone(sql, tid(c), src.id)) : {}),
      });
      await setSourceStatus(sql, tid(c), src.id, "succeeded");
      if (result.changed) await sourceChanged(sql, tid(c), src.id);
      return c.json(result);
    });

  route(app, {
      method: "delete", path: "/v1/admin/sources/{id}/documents", tag: A, summary: "Delete a document by externalId",
      description: "Lets the system that pushed a document remove it with its own id, without looking up the document id first.",
      auth: "admin", query: DocByExternalId, response: { status: 204 },
    },
    async (c, { query }) => {
      const src = await getSource(sql, tid(c), param(c, "id"));
      if (!src) throw notFound("source");
      if (!(await deleteSourceDocument(s.ingest, src, { externalId: query.externalId }))) throw notFound("document");
      await sourceChanged(sql, tid(c), param(c, "id"));
      return c.body(null, 204);
    });

  route(app, { method: "delete", path: "/v1/admin/sources/{id}/documents/{docId}", tag: A, summary: "Delete a document", auth: "admin", response: { status: 204 } },
    async (c) => {
      const src = await getSource(sql, tid(c), param(c, "id"));
      if (!src || !(await deleteSourceDocument(s.ingest, src, { id: param(c, "docId") }))) throw notFound("document");
      await sourceChanged(sql, tid(c), param(c, "id"));
      return c.body(null, 204);
    });

  // Verified answers: only in `answers` sources.
  const answersSource = async (c: Context<AppEnv>) => {
    const src = await getSource(sql, tid(c), param(c, "id"));
    if (!src) throw notFound("source");
    if (src.type !== "answers") throw badRequest("verified answers belong in an answers source");
    return src;
  };

  route(app, { method: "get", path: "/v1/admin/sources/{id}/answers", tag: A, summary: "List verified answers", auth: "admin", response: { status: 200, schema: z.array(VerifiedAnswer) } },
    async (c) => c.json(await listAnswers(s.ingest, tid(c), (await answersSource(c)).id)));

  route(app, {
      method: "put", path: "/v1/admin/sources/{id}/answers", tag: A, summary: "Add or replace a verified answer",
      description:
        "A question (first line; further lines are other ways people ask it) and the answer the team checked. " +
        "Assistants that read this source follow it over other sources when it answers the visitor's question. Send `id` to replace an answer. " +
        `With \`id\`: ${REVISION_CHECK} A save that changes nothing keeps the revision.`,
      auth: "admin", body: VerifiedAnswerInput, response: { status: 200, schema: VerifiedAnswerSaved },
    },
    async (c, { body }) => {
      const src = await answersSource(c);
      // A question copied from a visitor is masked: roles that only read configuration see answers.
      const { fromVisitor, origin, ...input } = body;
      const r = await saveAnswer(s.ingest, src, fromVisitor ? { ...input, question: redactPii(input.question), fromVisitor } : input, actorName(c));
      if (!r) throw notFound("answer");
      // Written from a conversation, or with a visitor's words as its question: the audit log keeps the lengths.
      if (fromVisitor || origin || r.answer.questionFromVisitor) c.set("auditChanges", withoutWords(body, ["question", "answer"]));
      await setSourceStatus(sql, tid(c), src.id, "succeeded");
      await sourceChanged(sql, tid(c), src.id);
      if (!origin) return c.json(r.answer);
      // What it was written for (a reply, a gap), so the console can say it is done. The answer is saved either way; a
      // link that failed is said, so the console marks nothing and a save again tries again.
      const linked = await linkAnswer(sql, tid(c), r.answer.id, origin).then(
        () => true,
        (err) => (s.log.warn({ err }, "linking a verified answer failed"), false),
      );
      // Whether the reply now counts as corrected; the answer and its link are stored already, so a failure here leaves
      // it unsaid (the console reads it again) rather than reporting a save that went through as failed.
      const corrected = !origin.messageId
        ? undefined
        : linked && (await replyCorrected(sql, tid(c), origin.messageId).catch((err: unknown) => (s.log.warn({ err }, "checking a corrected reply failed"), undefined)));
      return c.json({ ...r.answer, origin: { linked, ...(corrected !== undefined ? { corrected } : {}) } } satisfies VerifiedAnswerSaved);
    });

  route(app, {
      method: "post", path: "/v1/admin/sources/{id}/answers/import", tag: A, summary: "Import verified answers",
      description:
        `Up to ${VERIFIED_IMPORT_ROWS_MAX} question and answer pairs, e.g. from a spreadsheet, saved whole or not at all. A pair whose first question line matches an existing answer replaces it. ` +
        "Rows that cannot be saved are left out and listed in `errors` (`index` in `items`, `line` from `items[].line` or `firstLine`, and a `code`). " +
        "Text with NUL or other control characters (a binary file) refuses the request with 400 `file_binary`.",
      auth: "admin", body: VerifiedAnswerImport, response: { status: 200, schema: VerifiedAnswerImportResult }, unstorableCode: ErrorCode.FileBinary,
    },
    async (c, { body }) => {
      const src = await answersSource(c);
      const binary = body.items.findIndex((x) => NOT_TEXT_CHARS.test(x.question) || NOT_TEXT_CHARS.test(x.answer));
      if (binary >= 0) {
        const line = body.items[binary]!.line ?? (body.firstLine !== undefined ? body.firstLine + binary : null);
        throw new ApiError(ErrorCode.FileBinary, "the file is not text: save it as CSV and import it again", { index: binary, line });
      }
      const { rows, errors } = checkImportRows(body.items, body.firstLine);
      const r = rows.length ? await importAnswers(s.ingest, src, rows, actorName(c)) : { created: 0, updated: 0, unchanged: 0 };
      if (rows.length) await setSourceStatus(sql, tid(c), src.id, "succeeded");
      if (r.created || r.updated) await sourceChanged(sql, tid(c), src.id);
      return c.json({ ...r, skipped: errors.length, errors });
    });

  route(app, {
      method: "get", path: "/v1/admin/sources/{id}/answers/export", tag: A, summary: "Export verified answers as a CSV file",
      description:
        "The source's answers as a spreadsheet file, one row per answer after a first row naming the columns (`question` and `answer`, or the " +
        `query's own names, up to ${ANSWERS_EXPORT_HEADER_MAX} characters each): UTF-8 with a byte order mark, CRLF line ends, every cell quoted, and a cell that starts ` +
        "like a formula (= + - @, a tab or a carriage return) kept as text with a leading apostrophe, which an import removes. `separator=semicolon` for " +
        "spreadsheets that expect `;` (Excel in languages with a decimal comma). A question's other wordings stay on the lines of its cell. The file is " +
        "named after the source. Roles that may read the answers may export them.",
      auth: "admin", query: AnswersExportQuery,
      response: { status: 200, schema: z.string(), contentType: "text/csv", description: "The CSV file (`Content-Disposition: attachment`)." },
    },
    async (c, { query }) => {
      const src = await answersSource(c);
      const items = await listAnswers(s.ingest, tid(c), src.id);
      const csv = csvFile([[query.question || "question", query.answer || "answer"], ...items.map((a) => [a.question, a.answer])], query.separator);
      return c.body(csv, 200, {
        "content-type": "text/csv; charset=utf-8; header=present",
        "content-disposition": answersFileDisposition(src.name),
        "cache-control": "no-store",
      });
    });

  route(app, {
      method: "post", path: "/v1/admin/sources/{id}/answers/import-file", tag: A, summary: "Import verified answers from a CSV file",
      description:
        `multipart/form-data with one \`file\` field: a CSV or TSV file of two columns, question and answer (up to ${ANSWERS_FILE_MAX_BYTES / 1024 / 1024} MB), ` +
        "as spreadsheet apps save it: UTF-8 (a stray byte after its byte order mark read as Windows-1252), UTF-16 with its byte order mark, or " +
        "Windows-1252; the separator (comma, semicolon, tab or `|`) is the one that gives two cells on most of the first rows (on a tie, the one " +
        "whose first cells end with a question mark, then the one whose first cells are shorter); quoted cells may " +
        "hold separators, quotes and line breaks (a question's other wordings). A first row naming the columns (Question/Answer, " +
        "Domanda/Risposta, Q/A, or id;domanda;risposta…) is skipped and says which columns are read, and a row with a cell past them is left " +
        "out; without one the first two are, and a row with more cells is left out. The apostrophe an export put before a formula-like cell is removed. The valid rows, up to " +
        `${ANSWERS_FILE_ROWS_MAX}, are saved in batches of ${VERIFIED_IMPORT_ROWS_MAX}, each in its own transaction with its new and changed ` +
        "rows embedded together; a row whose first question " +
        "line matches an existing answer replaces it, so an import stopped midway is completed by importing the same file again; it answers " +
        "`import_incomplete` (the failure's status) with `details: { created, updated, unchanged, cause }`, what was saved. The rows left " +
        "out are listed in `skipped` (the first 1000, all counted in `skippedCount`) with their place in the file (`row` as a spreadsheet " +
        "numbers it, `line` in the file) and a `code`: `unclosed_quote`, `extra_columns` (`params.columns` with a naming first row), " +
        "`question_missing`, `answer_missing`, " +
        "`question_too_long` and `answer_too_long` (`params.length`, `params.max`), `not_text`, `duplicate_question` (a later row, " +
        "`params.row`, has the same first question line and is imported instead). A file with no valid row answers 200 with zero counts. The " +
        "file is refused whole with 400 `file_empty`, `file_spreadsheet` (an .xlsx, .ods or .xls file: save it as CSV UTF-8), `file_binary` " +
        `(not text), \`file_too_many_rows\` (more than ${ANSWERS_FILE_ROWS_MAX} valid rows, \`details: { limit, rows }\`: split it, so ` +
        "that an import ends within the minute a proxy commonly allows), and 413 `file_too_large` (`details.limit`, in bytes).",
      auth: "admin", rawBody: ["multipart/form-data"], response: { status: 200, schema: VerifiedAnswerFileImportResult },
    },
    async (c) => {
      const src = await answersSource(c);
      let form: Record<string, string | File | (string | File)[]>;
      try {
        form = await c.req.parseBody({ all: true });
      } catch {
        throw badRequest("expected multipart/form-data");
      }
      const files = ([] as (string | File)[]).concat(form.file ?? []).filter((f): f is File => typeof f !== "string");
      if (!files.length) throw badRequest('no file: send it as a multipart/form-data field named "file"');
      if (files.length > 1) throw badRequest("one file per import");
      const file = files[0]!;
      if (file.size > ANSWERS_FILE_MAX_BYTES) throw new ApiError(ErrorCode.FileTooLarge, "the file is too large", { limit: ANSWERS_FILE_MAX_BYTES });
      let read: ReturnType<typeof readAnswersFile>;
      try {
        read = readAnswersFile(new Uint8Array(await file.arrayBuffer()));
      } catch (err) {
        if (err instanceof AnswersFileError) throw new ApiError(err.code, err.message);
        throw err;
      }
      const { ok } = read;
      if (read.okCount > ANSWERS_FILE_ROWS_MAX) {
        throw new ApiError(ErrorCode.FileTooManyRows, `the file has ${read.okCount} rows to import, more than ${ANSWERS_FILE_ROWS_MAX}: split it`, { limit: ANSWERS_FILE_ROWS_MAX, rows: read.okCount });
      }
      // The server's own checks (a question of "#" marks only has no line): what they leave out is listed by its row too.
      const { rows, errors } = checkImportRows(ok.map(({ question, answer, line }) => ({ question, answer, line })));
      const more: VerifiedAnswerFileSkip[] = errors.map((e) => ({ row: ok[e.index]!.row, line: ok[e.index]!.line, code: e.code }));
      // Two rows of one file with the same first question line: the later one is imported, the earlier listed.
      const last = new Map<string, number>();
      rows.forEach((r, i) => last.set(answerKey(r.lines.join("\n")), i));
      const kept = rows.filter((r, i) => {
        const later = last.get(answerKey(r.lines.join("\n")))!;
        if (later !== i) more.push({ row: ok[r.index]!.row, line: ok[r.index]!.line, code: "duplicate_question", params: { row: ok[rows[later]!.index]!.row } });
        return later === i;
      });
      // read.skipped holds the first rows left out by the reading, so the first of all are among it and the others.
      const skipped = [...read.skipped, ...more].sort((a, b) => (a.row ?? Infinity) - (b.row ?? Infinity)).slice(0, SKIPPED_LISTED);
      // Batches, each its own transaction: a large file holds no lock for long, and one stopped midway keeps what was saved.
      const r = { created: 0, updated: 0, unchanged: 0 };
      try {
        for (let i = 0; i < kept.length; i += VERIFIED_IMPORT_ROWS_MAX) {
          let done: Awaited<ReturnType<typeof importAnswers>>;
          try {
            done = await importAnswers(s.ingest, src, kept.slice(i, i + VERIFIED_IMPORT_ROWS_MAX), actorName(c));
          } catch (err) {
            // Batches saved before this one stay: say how many, so the person knows that importing again finishes it.
            if (!i) throw err;
            const cause = err instanceof ApiError ? err : null;
            if (!cause) s.log.error({ err, requestId: c.get("requestId"), route: c.req.routePath }, "an answers import stopped midway");
            throw new ApiError(ErrorCode.ImportIncomplete, `the import stopped after ${i} rows were saved: import the same file again to finish`, { ...r, cause: cause?.code ?? ErrorCode.Internal }, undefined, cause?.status);
          }
          r.created += done.created;
          r.updated += done.updated;
          r.unchanged += done.unchanged;
        }
      } finally {
        if (r.created || r.updated || r.unchanged) await setSourceStatus(sql, tid(c), src.id, "succeeded");
        if (r.created || r.updated) await sourceChanged(sql, tid(c), src.id);
      }
      return c.json({ ...r, skipped, skippedCount: read.skippedCount + more.length } satisfies VerifiedAnswerFileImportResult);
    });

  route(app, { method: "delete", path: "/v1/admin/sources/{id}/answers/{answerId}", tag: A, summary: "Delete a verified answer", auth: "admin", response: { status: 204 } },
    async (c) => {
      const src = await answersSource(c);
      if (!(await deleteAnswer(s.ingest, tid(c), src.id, param(c, "answerId")))) throw notFound("answer");
      await sourceChanged(sql, tid(c), src.id);
      return c.body(null, 204);
    });

  // ------------------------------------------------------------- conversations
  /** The list's and the counts' filters besides the inbox state (1.0.51). */
  const SiteFilter = {
    /** One site (widget). */
    widgetId: z.string().max(64).optional(),
    assistantId: z.string().max(64).optional(),
    /** Words in the title, the reason of the request or the visitor's id; a conversation id; or a request's number. */
    q: z.string().trim().max(200).optional(),
    /**
     * 1.0.55: `mine` (the caller's groups and the general queue; 1.0.56: also what the caller handles and the requests
     * of a group where nobody may answer), `none` (the general queue) or a group's id.
     */
    team: z.string().max(64).optional(),
  };
  /** The `team` filter as the store reads it: the caller's groups and what they must not miss, the general queue, or one group. */
  const teamsFilter = async (c: Context<AppEnv>, team: string | undefined) =>
    !team ? undefined : team === "mine" ? { ids: await teamsOf(sql, tid(c), c.get("actor").id), none: true, caller: c.get("actor").id } : team === "none" ? { ids: [], none: true } : { ids: [team], none: false };
  const ConversationQuery = AdminPage.extend({
    handoff: HandoffState.optional(),
    /** `me`, or a console user id. */
    assignee: z.string().max(64).optional(),
    sort: ConversationSort.default("recent"),
    stale: StaleFilter.optional(),
    ...SiteFilter,
  }).refine((q) => q.sort !== "waiting_oldest" || q.handoff === "waiting", {
    message: "sort=waiting_oldest needs handoff=waiting",
    path: ["sort"],
    params: { reason: "sort_needs_waiting" },
  }).refine((q) => !q.stale || q.handoff === "waiting", {
    message: "stale needs handoff=waiting",
    path: ["stale"],
    params: { reason: "stale_needs_waiting" },
  });
  route(app, {
      method: "get", path: "/v1/admin/conversations", tag: A, summary: "Browse conversations",
      description:
        "Most recently active first. `handoff` filters the human inbox: `waiting` (handoff requested, nobody joined), `active` (a person is handling it), `resolved`, `any`. " +
        "With `handoff=waiting`, `sort=waiting_oldest` lists the longest waiting first (by `waitingSince`), across pages. " +
        "1.0.51: `widgetId`, `assistantId` and `q` (words in the title, the request's reason or the visitor's id) narrow any list; with `handoff=waiting`, " +
        "`stale=only` keeps the requests waiting longer than the organization's `inboxStaleHours` and `stale=exclude` leaves them out. " +
        "A person limited to some sites (`widgetScope`) gets only theirs. 1.0.55: `team` narrows it to `mine` (the caller's groups and the general queue), `none` or one group. " +
        "1.0.56: `mine` also has the requests the caller handles, whatever their group, and those of a group where nobody may answer, which alert everybody. " +
        "1.0.59: `q` also finds a request by its number (`128`, `#128`, `n. 128`). " +
        "`nextCursor` is a place in the list, not a conversation's id, so the next page comes also when the last conversation was deleted; an id is still accepted as `cursor`.",
      auth: "admin", query: ConversationQuery, response: { status: 200, schema: z.object({ items: z.array(AdminConversation), nextCursor: z.string().nullable() }) },
    },
    async (c, { query }) => {
      const actor = c.get("actor");
      const assigneeId = query.assignee === "me" ? actor.id : query.assignee;
      const hours = query.stale ? await staleHours(sql, tid(c)) : undefined;
      const { items, nextCursor } = await adminListConversations(sql, tid(c), query.limit, query.cursor ?? null, {
        handoff: query.handoff, assigneeId, sort: query.sort, stale: query.stale, staleHours: hours,
        widgetId: query.widgetId, assistantId: query.assistantId, q: query.q, scope: actor.widgetScope ?? null,
        contact: can(actor, "conversations:reply"), teams: await teamsFilter(c, query.team), me: actor.type === "user" ? actor.id : null,
      });
      // Waiting requests, for a console user (1.0.55): whether the server alerts them about each, by the push alerts' rule.
      if (query.handoff === "waiting" && actor.type === "user") {
        const decided = new Map<string, Promise<boolean>>();
        const mine = (i: (typeof items)[number]) => {
          const key = `${i.widgetId}|${i.team?.id ?? ""}`;
          if (!decided.has(key)) {
            const conv = { id: i.id, tenant_id: tid(c), widget_id: i.widgetId, mode: "assistant", assignee_id: null, team_id: i.team?.id ?? null };
            decided.set(key, alertRecipients(sql, conv).then((ids) => ids.includes(actor.id)));
          }
          return decided.get(key)!;
        };
        for (const i of items) (i as AdminConversation).alertMe = i.mode === "human" ? i.assignee?.id === actor.id : await mine(i);
      }
      return c.json({ items, nextCursor });
    });

  route(app, {
      method: "get", path: "/v1/admin/conversations/counts", tag: A, summary: "How many requests each inbox view holds",
      description:
        "1.0.51. Waiting (the unanswered ones included), unanswered (waiting longer than `staleHours`, the organization's `inboxStaleHours`), " +
        "handled by a person, handled by the caller, closed in the last 30 days, and the waiting ones per site; with the list's `widgetId`, `assistantId`, `q` and, 1.0.55, `team`. " +
        "A person limited to some sites counts only theirs.",
      auth: "admin", query: z.object(SiteFilter), response: { status: 200, schema: InboxCounts },
    },
    async (c, { query }) => {
      const actor = c.get("actor");
      const hours = await staleHours(sql, tid(c));
      const { team, ...rest } = query;
      return c.json(await inboxCounts(sql, tid(c), actor.id, { ...rest, staleHours: hours, scope: actor.widgetScope ?? null, teams: await teamsFilter(c, team) }));
    });

  route(app, { method: "get", path: "/v1/admin/conversations/{id}/messages", tag: A, summary: "Read a conversation", auth: "admin", query: AdminPage, response: { status: 200, schema: AdminMessageList } },
    async (c, { query }) => {
      const conv = await adminGetConversation(sql, tid(c), param(c, "id"));
      if (!conv) throw notFound("conversation");
      const rows = await listMessages(sql, tid(c), conv.id, query.limit + 1, query.cursor ?? null);
      const hasMore = rows.length > query.limit;
      const items = hasMore ? rows.slice(1) : rows;
      // Replies a verified answer was saved for since (1.0.55), with the question before each (the extra row read helps).
      const replies = items.flatMap((m) => {
        if (m.role !== "assistant" || m.author_name) return [];
        const at = rows.indexOf(m);
        const asked = rows.slice(0, at).reverse().find((x) => x.role === "user");
        return [{ id: m.id, question: asked?.content ?? null, createdAt: m.created_at, assistantId: conv.assistant_id }];
      });
      const corrections = await correctedReplies(sql, tid(c), replies);
      // The address a reply went to by e-mail, as the visitor's contact: only for those who reply to visitors.
      const contact = can(c.get("actor"), "conversations:reply");
      const list = items.map((r) => ({
        ...toMessage(r),
        ...(contact && r.via === "email" && r.via_address ? { viaAddress: r.via_address } : {}),
        ...(r.via === "email" && r.via_state ? { viaUncertain: true as const } : {}),
      }));
      // Only when there are some: a page with none reads as the visitor's does.
      return c.json({ items: list, nextCursor: hasMore ? pageCursor(items[0]!) : null, ...(corrections.length ? { corrections } : {}) } satisfies AdminMessageList);
    });

  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/runs", tag: A, summary: "Inspect how each answer was produced",
      description:
        "One trace per answer (the latest 100): passages given to the model (since 1.0.59 those the answer cites first, with their number in `cited`), tools called and how long they took, tokens, model deployment and, since 1.0.47, " +
        "that model in words as read now (`model`), assistant version, guardrail and errors, and a timeline of events.",
      auth: "admin", response: { status: 200, schema: RunTraceList },
    },
    async (c) => {
      const conv = await adminGetConversation(sql, tid(c), param(c, "id"));
      if (!conv) throw notFound("conversation");
      const names = { models: s.models.forTenant(tid(c)), allowPrivate: s.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS };
      const items = await conversationTraces(sql, tid(c), conv.id, names);
      const actor = c.get("actor");
      // The text of a document is read by its own route, with its own rules: here only who may open it is told where.
      if (!can(actor, "config:read") || !(actor.allows?.("GET", DOCUMENT_TEXT) ?? true)) return c.json({ items });
      const texts = await sourceOfTexts(sql, tid(c), items.flatMap((r) => r.sources.map((x) => x.documentId)), actor);
      return c.json({ items: items.map((r) => ({ ...r, sources: r.sources.map((x) => (texts.has(x.documentId) ? { ...x, sourceId: texts.get(x.documentId)! } : x)) })) });
    });

  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/attachments/{attachmentId}", tag: A, summary: "Download an image or file a visitor attached",
      auth: "admin", response: { status: 200, description: "The image (shown inline) or file (downloaded)", contentType: "*/*" },
    },
    async (c) => {
      const a = await getAttachmentData(sql, tid(c), param(c, "id"), param(c, "attachmentId"));
      if (!a) throw notFound("attachment");
      return attachmentResponse(a, "private, no-store");
    });

  // ---------------------------------------------------------- models and usage
  route(app, {
      method: "get", path: "/v1/admin/models", tag: A, summary: "Model aliases and deployments",
      description: "`region` of each model and search model: the operator's setting, else the default for its address (a model on your network is where the installation runs: the vendor's hosting country).",
      auth: "admin", response: { status: 200, schema: z.array(ModelAliasInfo) },
    },
    async (c) => c.json(s.models.forTenant(tid(c)).describe(await hostingCountry(sql))));

  route(app, { method: "get", path: "/v1/admin/usage", tag: A, summary: "Usage and quality summary", description: "For a person limited to some sites (1.0.51), those sites' figures.", auth: "admin", query: UsageQuery, response: { status: 200, schema: UsageSummary } },
    async (c, { query }) => {
      const to = new Date();
      // Whole UTC days, today the last: answers and tokens come from the usage ledger, which counts per UTC day and
      // keeps those of deleted conversations. Failures, speed and feedback are those of the answers still stored.
      const from = utcDaysStart(query.days, to);
      // A person limited to some sites (1.0.51) gets their sites' figures.
      const sites = c.get("actor").widgetScope ?? null;
      const used = await usageSince(sql, tid(c), from, sites);
      const [r] = await sql<{ failed: string; p50: number | null; p95: number | null }[]>`
        SELECT count(*) FILTER (WHERE status = 'failed') AS failed,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY first_token_ms) AS p50,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY first_token_ms) AS p95
        FROM runs WHERE tenant_id = ${tid(c)} AND created_at >= ${from}${inSites(sql, sites, sql`widget_id`)}`;
      const [f] = await sql<{ up: string; down: string }[]>`
        SELECT count(*) FILTER (WHERE feedback = 'up') AS up, count(*) FILTER (WHERE feedback = 'down') AS down
        FROM messages WHERE tenant_id = ${tid(c)} AND created_at >= ${from}${inSiteConversations(sql, tid(c), sites, sql`conversation_id`)}`;
      const body: UsageSummary = {
        from: from.toISOString(),
        to: to.toISOString(),
        runs: used.runs,
        failedRuns: Number(r?.failed ?? 0),
        inputTokens: used.inputTokens,
        outputTokens: used.outputTokens,
        feedbackUp: Number(f?.up ?? 0),
        feedbackDown: Number(f?.down ?? 0),
        p50FirstTokenMs: r?.p50 ?? null,
        p95FirstTokenMs: r?.p95 ?? null,
      };
      return c.json(body);
    });
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

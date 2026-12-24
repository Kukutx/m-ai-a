import { keepErasure, lockAddress } from "../../channels/erasure.js";
import { FORGET_TOOL, REMEMBER_TOOL } from "../../memory/memories.js";
import { PLAYBOOK_TOOL } from "../../playbooks/playbooks.js";
import { LAW_TOOL } from "../../runs/lawArticles.js";
import type { Context, Hono } from "hono";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import {
  Action,
  ActionInput,
  ActionPatch,
  ActionTestRequest,
  ActionTestResult,
  ApiKey,
  ApiKeyInput,
  ApiKeyPatch,
  CapacityReport,
  CreatedApiKey,
  CreatedWebhook,
  ErrorCode,
  Insights,
  isTimeZone,
  Overview,
  TenantSettings,
  TIME_ZONE_HINT,
  TenantSettingsPatch,
  UsageExport,
  UsageExportQuery,
  ConsoleFramePatch,
  ConsoleFrameView,
  ConsoleThemePatch,
  ConsoleThemeView,
  SignInPagePatch,
  SignInPageView,
  VendorSettingsPatch,
  VendorSettingsView,
  TopicReport,
  TopicReportRequest,
  Webhook,
  WebhookDelivery,
  WebhookInput,
  WebhookPatch,
  AuditEventList,
  VisitorDataInput,
  VisitorDataMasked,
  type GuardrailKind,
} from "@m-ai-a/protocol";
import { callAction, createAction, deleteAction, getAction, listActions, toAction, updateAction } from "../../actions/actions.js";
import { generateAdminKey } from "../../auth/adminKey.js";
import { endKeySessions } from "../../auth/cookieSession.js";
import { liftStatementLimit } from "../../db/pool.js";
import { MAX_COMPARED, VISITOR_DATA_CHECKS_PER_MINUTE, visitorDataMasker } from "../../knowledge/visitorData.js";
import { OFFICIAL_TOOL } from "../../runs/officialSearch.js";
import { DEFAULT_STALE_HOURS, getAssistant, GONE_COLUMNS, goneRows, insertAdminKey, ofSubject, proposalMark, retryDeletion, threadOfSubject, type GoneRow, type KeyRow } from "../../db/store.js";
import { readSecret, SECRET_UNREADABLE } from "../../lib/storedSecrets.js";
import { can, canReadQuotes, requireOwner, seesWholeAddress, WHOLE_ADDRESS_NOTE } from "../../auth/permissions.js";
import { platformApiOn } from "../../platform/organization.js";
import { setLocalPasswords } from "../../auth/localPasswords.js";
import { ApiError, badRequest, conflictBecause, forbidden, notFound } from "../../lib/errors.js";
import { argumentIssues, isSupportedSchema, validateArguments } from "../../lib/jsonSchema.js";
import { teamTimeZone } from "../../lib/orgTimeZone.js";
import { pulledStream } from "../../lib/pulledStream.js";
import { iso, isoOrNull } from "../../lib/time.js";
import { todayIn } from "../../models/expiry.js";
import { safeFetch } from "../../knowledge/safeFetch.js";
import { httpProblem, outboundProblem } from "../../lib/outbound.js";
import { HANDOFF_TOOL, SEARCH_TOOL } from "../../runs/tools.js";
import { SOURCE_PAGE_TOOL } from "../../runs/pageTools.js";
import { callsForOthers } from "../../runs/outcome.js";
import { createTopicReport, getTopicReport, listTopicReports, toTopicReport } from "../../insights/topics.js";
import { databaseTimeZone, overview } from "../../insights/overview.js";
import { nobodyAlerted, toldOfAlerts } from "../../inbox/alertsState.js";
import { capacity } from "../../insights/capacity.js";
import { usageCsv, usageExport } from "../../insights/usageExport.js";
import { countedRun, unansweredRun } from "../../insights/unanswered.js";
import { conversationCsvRows, conversationsCsvHead, type ExportedConversation } from "../../insights/conversationsCsv.js";
import { CSV_BOM, CSV_EOL } from "../../lib/csv.js";
import { readVendor, tenantMayChangeVendor, vendorView, writeVendor } from "../../lib/vendor.js";
import { readSignInPage, signInPageView, writeSignInPage } from "../../lib/signInPage.js";
import { mascotPictures } from "../../lib/mascotLook.js";
import { consoleThemeView, forgetConsoleTheme, readConsoleTheme, writeConsoleTheme } from "../../lib/consoleTheme.js";
import { consoleFrameView, EMPTY_FRAME, frameShownTo, readConsoleFrame, readyFrame, writeConsoleFrame } from "../../lib/consoleFrame.js";
import {
  createWebhook,
  deleteWebhook,
  emitSubjectErased,
  getWebhook,
  listWebhooks,
  newWebhookSecret,
  shownDeliveryError,
  signWebhook,
  toWebhook,
  updateWebhook,
  WEBHOOK_SECRET_UNREADABLE,
} from "../../webhooks/webhooks.js";
import { fewAtATime, REPORT_QUERY_WIDTH } from "../../insights/fewAtATime.js";
import { newId } from "../../lib/ids.js";
import { AUDIT_SEARCH_WINDOW, auditSubjectKey, listAudit, toAuditEvent } from "../../lib/audit.js";
import { forgetLogo, mergeBrand, readBrand, toBrand, writeBrand } from "../../lib/brand.js";
import { forgetSector, toSector } from "../../lib/sector.js";
import { actorName, issueDetail, param, REVISION_CHECK, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { answeredGaps, correctedReplies, GAPS_CHECKED, questionHash } from "../../knowledge/answerLinks.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

/**
 * Knowledge gaps listed in Insights: the 20 open and the 20 answered most asked, found among the GAPS_CHECKED most asked
 * after the answered ones are set apart (as the overview counts the open ones).
 */
const GAPS_SHOWN = 20;
/** The first 20 open gaps and the first 20 answered ones (1.0.55), each in the order read (most asked first). */
export function shownGaps<T extends { answer?: unknown }>(gaps: T[]): T[] {
  let open = 0;
  let answered = 0;
  return gaps.filter((g) => (g.answer ? answered++ < GAPS_SHOWN : open++ < GAPS_SHOWN));
}
const Days = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });
/** Insights of one site or assistant (1.0.51); people limited to some sites always get only theirs. */
const InsightsQuery = Days.extend({
  widgetId: z.string().max(64).optional().describe("Only conversations of this site (widget)."),
  assistantId: z.string().max(64).optional().describe("Only conversations of this assistant."),
});
const OverviewQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).default(7),
  tz: z.string().max(64).refine(isTimeZone, { message: TIME_ZONE_HINT, params: { reason: "time_zone" } }).default("UTC"),
});
/** The conversations export reads this many conversations, with their messages, at a time. */
const EXPORT_BATCH = 50;
const ExportQuery = Days.extend({
  /** One visitor or user (right of access): all their conversations, whatever their age. */
  subjectId: z.string().min(1).max(300).optional(),
  /** 1.0.52: `csv`, one row per message for a spreadsheet. */
  format: z.enum(["ndjson", "csv"]).default("ndjson"),
  /** CSV only: `semicolon` for spreadsheets that expect `;` (Italian and many other languages). */
  separator: z.enum(["comma", "semicolon"]).default("comma"),
});
const RESERVED_TOOL_NAMES = new Set([SEARCH_TOOL, SOURCE_PAGE_TOOL, HANDOFF_TOOL, PLAYBOOK_TOOL, REMEMBER_TOOL, FORGET_TOOL, OFFICIAL_TOOL, LAW_TOOL]);

const toKey = (r: KeyRow): ApiKey => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  scopes: r.scopes as ApiKey["scopes"],
  access: r.access,
  createdAt: iso(r.created_at),
  lastUsedAt: isoOrNull(r.last_used_at),
});

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === "23505";
}

export function adminAgentRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin";

  // ------------------------------------------------------------------- actions
  const checkAction = (a: { name?: string; parameters?: Record<string, unknown> }) => {
    if (a.name && RESERVED_TOOL_NAMES.has(a.name)) throw badRequest(`"${a.name}" is a built-in tool name`);
    if (a.parameters && !isSupportedSchema(a.parameters)) throw badRequest("parameters is not a supported JSON Schema");
  };

  route(app, { method: "get", path: "/v1/admin/actions", tag: A, summary: "List actions (tools)", description: WHOLE_ADDRESS_NOTE, auth: "admin", response: { status: 200, schema: z.array(Action) } },
    async (c) => c.json((await listActions(sql, tid(c))).map((a) => toAction(a, s.secretsKey, seesWholeAddress(c.get("actor"))))));

  route(app, {
      method: "post", path: "/v1/admin/actions", tag: A, summary: "Create an action",
      description:
        "An HTTP endpoint the assistant may call as a tool. Requests are signed with the widget identity secret " +
        "(`GA-Signature: t=<unix>,v1=<hex HMAC-SHA256 of \"<t>.<METHOD>.<url>.<GA-User-Id>.<body>\">`). Attach it to an assistant via actionIds. " +
        "The scheme, host and port of `url` cannot be `{placeholders}` (the model would choose where it calls): 400 with `details[].reason: \"placeholder_in_host\"` (1.0.45); the path and query may hold them. " +
        "Without `confirm`, an action that writes (POST, PUT, PATCH, DELETE) asks the visitor before each call and a GET does not (1.0.57).",
      auth: "admin", body: ActionInput, response: { status: 201, schema: Action },
    },
    async (c, { body }) => {
      checkAction(body);
      try {
        return c.json(toAction(await createAction(sql, s.secretsKey, tid(c), body), s.secretsKey), 201);
      } catch (err) {
        if (isUniqueViolation(err)) throw conflictBecause(`an action named "${body.name}" already exists`, "name_taken");
        throw err;
      }
    });

  route(app, { method: "get", path: "/v1/admin/actions/{id}", tag: A, summary: "Get an action", description: WHOLE_ADDRESS_NOTE, auth: "admin", response: { status: 200, schema: Action } },
    async (c) => {
      const a = await getAction(sql, tid(c), param(c, "id"));
      if (!a) throw notFound("action");
      return c.json(toAction(a, s.secretsKey, seesWholeAddress(c.get("actor"))));
    });

  route(app, {
      method: "patch", path: "/v1/admin/actions/{id}", tag: A, summary: "Update an action",
      description:
        "Leave out `headers` to keep the saved ones; `{}` removes them. Saved headers are sent only to the origin they were saved for: a `url` on another origin without `headers` is a 400 with `details[].reason: \"secret_origin_changed\"` at `headers` (1.0.45). " +
        "A new `url` whose scheme, host or port is a `{placeholder}` is a 400 with `placeholder_in_host` at `url`. " +
        "Without `confirm` the saved setting stays, except when `method` goes from GET to one that writes: the action then asks first (1.0.57). " +
        REVISION_CHECK,
      auth: "admin", body: ActionPatch, response: { status: 200, schema: Action },
    },
    async (c, { body }) => {
      checkAction(body);
      try {
        const a = await updateAction(sql, s.secretsKey, tid(c), param(c, "id"), Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)));
        if (!a) throw notFound("action");
        return c.json(toAction(a, s.secretsKey));
      } catch (err) {
        if (isUniqueViolation(err)) throw conflictBecause("an action with that name already exists", "name_taken");
        throw err;
      }
    });

  route(app, { method: "delete", path: "/v1/admin/actions/{id}", tag: A, summary: "Delete an action", auth: "admin", response: { status: 204 } },
    async (c) => {
      if (!(await deleteAction(sql, tid(c), param(c, "id"), actorName(c)))) throw notFound("action");
      return c.body(null, 204);
    });

  route(app, {
      method: "post", path: "/v1/admin/actions/{id}/test", tag: A, summary: "Call an action with test arguments",
      description: "Not called, with `code: \"placeholder_in_host\"` (1.0.45), when the action's address, saved before that was refused, takes its scheme, host or port from the arguments; with `code: \"secret_origin_changed\"` when the arguments would take its saved headers to another site; with `code: \"invalid_arguments\"` (1.0.55) when the arguments do not match its parameters, which an assistant's run also refuses; its `details` name each argument at fault.",
      auth: "admin", body: ActionTestRequest, response: { status: 200, schema: ActionTestResult },
    },
    async (c, { body }) => {
      const a = await getAction(sql, tid(c), param(c, "id"));
      if (!a) throw notFound("action");
      // Checked as a run checks a model's arguments, before anything is sent.
      const invalid = validateArguments(a.parameters, body.arguments);
      if (invalid) {
        // Each argument at fault, as a 400 names a field, and the names the parameters do not have: what to fill or take out.
        const details = (argumentIssues(a.parameters, body.arguments) ?? []).map((i) => ({ ...issueDetail(i), ...(i.code === "unrecognized_keys" ? { keys: i.keys } : {}) }));
        return c.json({ status: 0, isError: true, output: `Not called: the arguments do not match the action's parameters (${invalid}).`, durationMs: 0, code: "invalid_arguments" as const, details });
      }
      const r = await callAction(a, body.arguments, {
        key: s.secretsKey,
        signingSecret: null,
        caller: { subjectId: "admin-test", subjectKind: "user", name: "Admin test" },
        allowPrivate: s.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS,
        log: s.log,
      });
      // As documented (ActionTestResult): whether a run would count it as unknown is the run's own business.
      const { unknown: _unknown, ...result } = r;
      return c.json(result);
    });

  // ------------------------------------------------------------------ webhooks
  route(app, { method: "get", path: "/v1/admin/webhooks", tag: A, summary: "List webhooks", description: WHOLE_ADDRESS_NOTE, auth: "admin", response: { status: 200, schema: z.array(Webhook) } },
    async (c) => c.json((await listWebhooks(sql, tid(c))).map((w) => toWebhook(w, s.secretsKey, seesWholeAddress(c.get("actor"))))));

  route(app, {
      method: "post", path: "/v1/admin/webhooks", tag: A, summary: "Create a webhook",
      description:
        "Deliveries follow the Standard Webhooks specification (headers webhook-id, webhook-timestamp, webhook-signature). " +
        "The signing secret is returned once. Failed deliveries are retried with backoff for about 4 hours.",
      auth: "admin", body: WebhookInput, response: { status: 201, schema: CreatedWebhook },
    },
    async (c, { body }) => {
      const secret = newWebhookSecret();
      const w = await createWebhook(sql, s.secretsKey, tid(c), body, secret);
      return c.json({ webhook: toWebhook(w, s.secretsKey), secret }, 201);
    });

  route(app, { method: "patch", path: "/v1/admin/webhooks/{id}", tag: A, summary: "Update a webhook", auth: "admin", body: WebhookPatch, response: { status: 200, schema: Webhook } },
    async (c, { body }) => {
      const w = await updateWebhook(sql, s.secretsKey, tid(c), param(c, "id"), Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)));
      if (!w) throw notFound("webhook");
      return c.json(toWebhook(w, s.secretsKey));
    });

  route(app, { method: "post", path: "/v1/admin/webhooks/{id}/rotate-secret", tag: A, summary: "Rotate a webhook signing secret", auth: "admin", response: { status: 200, schema: CreatedWebhook } },
    async (c) => {
      const secret = newWebhookSecret();
      const w = await updateWebhook(sql, s.secretsKey, tid(c), param(c, "id"), { secret });
      if (!w) throw notFound("webhook");
      return c.json({ webhook: toWebhook(w, s.secretsKey), secret });
    });

  route(app, { method: "delete", path: "/v1/admin/webhooks/{id}", tag: A, summary: "Delete a webhook", auth: "admin", response: { status: 204 } },
    async (c) => {
      if (!(await deleteWebhook(sql, tid(c), param(c, "id")))) throw notFound("webhook");
      return c.body(null, 204);
    });

  const WebhookTestResult = z.object({
    ok: z.boolean(),
    /** The endpoint's HTTP status; 0 when it could not be called. */
    status: z.number().int(),
    /** A short message for people (the endpoint's own answer goes to the server logs). */
    error: z.string().nullable(),
    /** Why it failed (1.0.42); null when it worked. */
    code: z.enum(["unreachable", "timeout", "http_error", "tls", "blocked_address", "bad_response", "secret_unreadable"]).nullable(),
  });
  route(app, { method: "post", path: "/v1/admin/webhooks/{id}/test", tag: A, summary: "Send a test event now", auth: "admin", response: { status: 200, schema: WebhookTestResult } },
    async (c) => {
      const w = await getWebhook(sql, tid(c), param(c, "id"));
      if (!w) throw notFound("webhook");
      // A secret saved under another SECRET_KEY (logged once) signs nothing: the event is not sent.
      const secret = readSecret(s.secretsKey, w.secret, { kind: "webhook", id: w.id, tenantId: w.tenant_id }, s.log);
      if (secret === null) return c.json({ ok: false, status: 0, error: WEBHOOK_SECRET_UNREADABLE, code: SECRET_UNREADABLE });
      const id = newId("evt");
      const ts = Math.floor(Date.now() / 1000);
      const body = JSON.stringify({ type: "webhook.test", timestamp: new Date().toISOString(), data: { webhookId: w.id } });
      try {
        const res = await safeFetch(w.url, {
          allowPrivate: s.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS,
          method: "POST",
          body,
          timeoutMs: 10_000,
          maxBytes: 64 * 1024,
          accept: "*/*",
          userAgent: "m-ai-a-webhooks/1.0",
          headers: {
            "content-type": "application/json",
            "webhook-id": id,
            "webhook-timestamp": String(ts),
            "webhook-signature": signWebhook(secret, id, ts, body),
          },
        });
        const ok = res.status >= 200 && res.status < 300;
        if (ok) return c.json({ ok, status: res.status, error: null, code: null });
        s.log.warn({ webhook: w.id, status: res.status, body: res.body.slice(0, 300) }, "webhook test failed");
        return c.json({ ok, status: res.status, error: httpProblem(res.status).message, code: "http_error" as const });
      } catch (err) {
        const p = outboundProblem(err, s.cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS);
        s.log.warn({ webhook: w.id, code: p.code, err: (err as Error).message }, "webhook test failed");
        return c.json({ ok: false, status: 0, error: p.message, code: p.code });
      }
    });

  route(app, { method: "get", path: "/v1/admin/webhooks/{id}/deliveries", tag: A, summary: "Recent deliveries of a webhook", description: "`lastError`: the status and its standard phrase (`HTTP 500 Internal Server Error`), or why it could not be sent; never what the receiver answered (1.0.45).", auth: "admin", response: { status: 200, schema: z.array(WebhookDelivery) } },
    async (c) => {
      // Another organisation's webhook, or none: not found, as for every route naming one.
      if (!(await getWebhook(sql, tid(c), param(c, "id")))) throw notFound("webhook");
      const rows = await sql<{ id: string; payload: { event: string }; status: "queued"; attempts: number; last_error: string | null; created_at: Date; updated_at: Date }[]>`
        SELECT id, payload, status, attempts, last_error, created_at, updated_at FROM jobs
        WHERE tenant_id = ${tid(c)} AND type = 'deliver_webhook' AND payload->>'webhookId' = ${param(c, "id")}
        ORDER BY created_at DESC LIMIT 50`;
      return c.json(rows.map((r) => ({ id: r.id, event: r.payload.event, status: r.status, attempts: r.attempts, lastError: shownDeliveryError(r.last_error), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) })));
    });

  // ------------------------------------------------------------------ API keys
  route(app, { method: "get", path: "/v1/admin/keys", tag: A, summary: "List API keys", auth: "admin", response: { status: 200, schema: z.array(ApiKey) } },
    async (c) => {
      const rows = await sql<KeyRow[]>`
        SELECT id, tenant_id, name, prefix, scopes, access, created_at, last_used_at FROM admin_keys
        WHERE tenant_id = ${tid(c)} AND revoked_at IS NULL ORDER BY created_at`;
      return c.json(rows.map(toKey));
    });

  /**
   * An `admin` key holds every permission, like an owner: only those who may manage owners create,
   * rename or revoke one (the same ceiling as for console users).
   */
  const keyCeiling = (c: Context<AppEnv>, scopes: readonly string[]) => {
    if (scopes.includes("admin")) requireOwner(c.get("actor"), "keys.admin");
  };
  const keyScopes = async (c: Context<AppEnv>): Promise<string[]> => {
    const [k] = await sql<{ scopes: string[] }[]>`SELECT scopes FROM admin_keys WHERE tenant_id = ${tid(c)} AND id = ${param(c, "id")} AND revoked_at IS NULL`;
    if (!k) throw notFound("key");
    return k.scopes;
  };

  route(app, {
      method: "post", path: "/v1/admin/keys", confirm: { action: "keys.create", when: "always" }, tag: A, summary: "Create an API key",
      description: "The key is returned once. Use scope `mcp` for MCP clients (read-only knowledge access). Keys with the `admin` scope hold every permission: only owners manage them.",
      auth: "admin", body: ApiKeyInput, response: { status: 201, schema: CreatedApiKey },
    },
    async (c, { body }) => {
      keyCeiling(c, body.scopes);
      const k = generateAdminKey(body.scopes);
      const id = await insertAdminKey(sql, tid(c), body.name, k.hash, k.prefix, body.scopes, body.access);
      const rows = await sql<KeyRow[]>`SELECT id, tenant_id, name, prefix, scopes, access, created_at, last_used_at FROM admin_keys WHERE id = ${id}`;
      return c.json({ apiKey: toKey(rows[0]!), key: k.key }, 201);
    });

  route(app, { method: "patch", path: "/v1/admin/keys/{id}", tag: A, summary: "Rename an API key", description: "Only the name changes; the key itself keeps working.", auth: "admin", body: ApiKeyPatch, response: { status: 200, schema: ApiKey } },
    async (c, { body }) => {
      keyCeiling(c, await keyScopes(c));
      const rows = await sql<KeyRow[]>`
        UPDATE admin_keys SET name = ${body.name} WHERE tenant_id = ${tid(c)} AND id = ${param(c, "id")} AND revoked_at IS NULL
        RETURNING id, tenant_id, name, prefix, scopes, access, created_at, last_used_at`;
      if (!rows.length) throw notFound("key");
      return c.json(toKey(rows[0]!));
    });

  route(app, { method: "delete", path: "/v1/admin/keys/{id}", tag: A, summary: "Revoke an API key", auth: "admin", response: { status: 204 } },
    async (c) => {
      if (param(c, "id") === c.get("actor").id) throw badRequest("you cannot revoke the key you are using");
      keyCeiling(c, await keyScopes(c));
      const rows = await sql.begin(async (tx) => {
        const r = await tx<{ id: string }[]>`UPDATE admin_keys SET revoked_at = now() WHERE tenant_id = ${tid(c)} AND id = ${param(c, "id")} AND revoked_at IS NULL RETURNING id`;
        // Its sessions in a browser's cookie end with it.
        if (r.length) await endKeySessions(tx, r[0]!.id);
        return r;
      });
      if (!rows.length) throw notFound("key");
      return c.body(null, 204);
    });

  // ------------------------------------------------------------------ settings
  const readSettings = async (tenantId: string): Promise<TenantSettings> => {
    const [t] = await sql<{ retention_days: number | null; daily_token_budget: number | null; weekly_digest: boolean; console_brand: unknown; local_passwords: boolean; inbox_stale_hours: number | null; mail_reply: boolean; sector: string | null }[]>`
      SELECT retention_days, daily_token_budget, weekly_digest, console_brand, local_passwords, inbox_stale_hours, mail_reply, sector FROM tenants WHERE id = ${tenantId}`;
    return {
      retentionDays: t?.retention_days ?? null,
      dailyTokenBudget: t?.daily_token_budget ?? null,
      weeklyDigest: t?.weekly_digest ?? false,
      // What applies when a value is null; 0 in the configuration means none.
      serverDefaults: { retentionDays: s.cfg.DEFAULT_RETENTION_DAYS || null, dailyTokenBudget: s.cfg.DEFAULT_DAILY_TOKEN_BUDGET || null, mascot: mascotPictures(s.cfg), quotesMinRelevance: s.cfg.QUOTES_MIN_RELEVANCE },
      brand: toBrand(t?.console_brand),
      localPasswords: t?.local_passwords ?? true,
      inboxStaleHours: t?.inbox_stale_hours ?? DEFAULT_STALE_HOURS,
      mailReply: t?.mail_reply ?? true,
      sector: toSector(t?.sector),
    };
  };
  route(app, { method: "get", path: "/v1/admin/settings", tag: A, summary: "Tenant settings", auth: "admin", response: { status: 200, schema: TenantSettings } },
    async (c) => c.json(await readSettings(tid(c))));

  route(app, {
      method: "patch", path: "/v1/admin/settings", confirm: { action: "settings.local-passwords", when: "on-change" }, tag: A, summary: "Update tenant settings",
      description:
        "Only owners change `retentionDays` and `localPasswords`: from another role, a value other than the saved one is refused with `owner_only` (the same value is accepted). " +
        "Turning `localPasswords` off needs single sign-on enabled (`409 sso_required`) with an enabled owner who has signed in with it (`409 sso_owner_required`); " +
        "it ends sign-ins waiting for a second factor, set-password links and password sessions. Turning it on clears the passwords people had, unless `keepPasswords: true`.",
      auth: "admin", body: TenantSettingsPatch, response: { status: 200, schema: TenantSettings },
    },
    async (c, { body }) => {
      // Only the fields sent change, in one transaction: parallel saves of different fields all stay.
      const set: Record<string, unknown> = {};
      if (body.retentionDays !== undefined) set.retention_days = body.retentionDays;
      if (body.dailyTokenBudget !== undefined) set.daily_token_budget = body.dailyTokenBudget;
      if (body.weeklyDigest !== undefined) set.weekly_digest = body.weeklyDigest;
      if (body.inboxStaleHours !== undefined) set.inbox_stale_hours = body.inboxStaleHours;
      if (body.mailReply !== undefined) set.mail_reply = body.mailReply;
      // A person's choice: a template no longer changes it (sectorFromTemplate).
      if (body.sector !== undefined) Object.assign(set, { sector: body.sector, sector_chosen_at: new Date() });
      const brand = body.brand;
      await sql.begin(async (tx) => {
        if (body.retentionDays !== undefined) {
          // Compared under the row lock, so a value changed meanwhile by an owner is not written back.
          const [t] = await tx<{ retention_days: number | null }[]>`SELECT retention_days FROM tenants WHERE id = ${tid(c)} FOR NO KEY UPDATE`;
          if ((t?.retention_days ?? null) !== body.retentionDays) requireOwner(c.get("actor"), "settings.retention");
        }
        if (body.localPasswords !== undefined) {
          // The organization's row first (as every change of passwords and single sign-on takes them).
          const [t] = await tx<{ local_passwords: boolean }[]>`SELECT local_passwords FROM tenants WHERE id = ${tid(c)} FOR NO KEY UPDATE`;
          if (t && t.local_passwords !== body.localPasswords) {
            requireOwner(c.get("actor"), "settings.local-passwords");
            // Who can sign in changes: confirmed again on a session in the browser's cookie.
            await c.get("confirm")?.("settings.local-passwords", tx);
            await setLocalPasswords(tx, tid(c), body.localPasswords, body.keepPasswords === true);
          }
        }
        if (Object.keys(set).length) await tx`UPDATE tenants SET ${tx(set)} WHERE id = ${tid(c)}`;
        if (brand) {
          // The brand is merged field by field, under the row lock taken above or here.
          await tx`SELECT 1 FROM tenants WHERE id = ${tid(c)} FOR NO KEY UPDATE`;
          await writeBrand(tx, tid(c), mergeBrand(await readBrand(tx, tid(c)), brand));
        }
      });
      if (brand) forgetLogo(tid(c));
      if (body.sector !== undefined) forgetSector(tid(c));
      return c.json(await readSettings(tid(c)));
    });

  // Who supplies and runs the installation: one set for all tenants. With the platform API on, tenants are its
  // customers, so only the platform operator changes them (PATCH /v1/platform/vendor); so too once the installation
  // has a second tenant, whose admins must not change what the first one's documents say.
  const platformApi = platformApiOn(s.cfg);
  route(app, {
      method: "get", path: "/v1/admin/settings/vendor", tag: A, summary: "Vendor settings of the installation",
      description:
        "Who supplies and runs this installation, for the documents a data-protection officer or a tender asks for: legal name, address, " +
        "privacy and security contacts, support period, hosting provider and country. Empty (null) until set. The same for every tenant. " +
        "`editable` is false when the platform API is on (`PLATFORM_API`, or `PLATFORM_ADMIN_TOKEN` set) or the installation has more than one tenant: then the " +
        "operator sets them. `updatedBy` is null when a person of another tenant saved them.",
      auth: "admin", response: { status: 200, schema: VendorSettingsView },
    },
    async (c) => c.json(vendorView(await readVendor(sql), await tenantMayChangeVendor(sql, platformApi), tid(c))));

  route(app, {
      method: "patch", path: "/v1/admin/settings/vendor", tag: A, summary: "Update the vendor settings",
      description:
        "Fields left out stay as they are; `null` clears one. `hostingCountry` is an ISO 3166-1 code (EU member states make models on your network count as `eu`). " +
        "403 with `reason: \"platform_operator\"` when the platform API is on: the platform operator sets them there; " +
        "403 with `reason: \"shared_installation\"` when the installation has more than one tenant: they are every tenant's, so its operator sets them.",
      auth: "admin", body: VendorSettingsPatch, response: { status: 200, schema: VendorSettingsView },
    },
    async (c, { body }) => {
      if (platformApi) throw forbidden("the platform operator manages the vendor settings of this installation", { reason: "platform_operator" });
      // Checked in the write itself: a second organisation created meanwhile leaves the settings unchanged.
      const saved = await writeVendor(sql, body, { name: actorName(c), tenantId: tid(c) });
      if (!saved) throw forbidden("the vendor settings are shared by every organisation on this installation: its operator sets them", { reason: "shared_installation" });
      return c.json(vendorView(saved, true, tid(c)));
    });

  // The console's sign-in page: one for the installation, with the same rules as the vendor details above.
  route(app, {
      method: "get", path: "/v1/admin/settings/sign-in-page", tag: A, summary: "The console's sign-in page",
      description:
        "The texts beside the sign-in form, its images (addresses on this server) and the lines about who provides the service, for the whole " +
        "installation (1.0.51). null = not shown, or the product's own text. The texts are in `language` (null: the installation's language) and " +
        "in the languages of `texts` (1.0.52): a person whose console is in another language gets the product's own texts in theirs. `editable` is false when the platform API is on or the installation " +
        "has more than one tenant: then the operator sets it (PATCH /v1/platform/sign-in-page). `updatedBy` is null when a person of another tenant saved it.",
      auth: "admin", response: { status: 200, schema: SignInPageView },
    },
    async (c) => c.json(signInPageView(await readSignInPage(sql), await tenantMayChangeVendor(sql, platformApi), tid(c))));

  route(app, {
      method: "patch", path: "/v1/admin/settings/sign-in-page", tag: A, summary: "Update the console's sign-in page",
      description:
        "Fields left out stay as they are; `null` clears one; `texts` replaces every version in other languages. Images are addresses on this server that start with `/` (the console shows no " +
        "image from another site). 403 with `reason: \"platform_operator\"` when the platform API is on, and with `reason: \"shared_installation\"` " +
        "when the installation has more than one tenant: its operator sets the page then.",
      auth: "admin", body: SignInPagePatch, response: { status: 200, schema: SignInPageView },
    },
    async (c, { body }) => {
      if (platformApi) throw forbidden("the platform operator manages the sign-in page of this installation", { reason: "platform_operator" });
      const saved = await writeSignInPage(sql, body, { name: actorName(c), tenantId: tid(c) });
      if (!saved) throw forbidden("the sign-in page is shared by every organisation on this installation: its operator sets it", { reason: "shared_installation" });
      return c.json(signInPageView(saved, true, tid(c)));
    });

  // The look of both consoles: one of the product's themes, for the whole installation (same rules again).
  route(app, {
      method: "get", path: "/v1/admin/settings/console-theme", tag: A, summary: "The consoles' theme",
      description:
        "The theme both consoles use on this installation (1.0.51), and the themes to choose from (`themes`, the default first). An organization's " +
        "accent colour applies on top of any theme. `editable` as for the sign-in page.",
      auth: "admin", response: { status: 200, schema: ConsoleThemeView },
    },
    async (c) => c.json(consoleThemeView(await readConsoleTheme(sql), await tenantMayChangeVendor(sql, platformApi), tid(c))));

  route(app, {
      method: "patch", path: "/v1/admin/settings/console-theme", tag: A, summary: "Change the consoles' theme",
      description:
        "`name`: one of `themes` (400 with `reason: \"theme_unknown\"` otherwise); `null` goes back to the default. Pages opened afterwards use it. " +
        "403 with `reason: \"platform_operator\"` or `\"shared_installation\"` as for the sign-in page.",
      auth: "admin", body: ConsoleThemePatch, response: { status: 200, schema: ConsoleThemeView },
    },
    async (c, { body }) => {
      if (platformApi) throw forbidden("the platform operator manages the theme of this installation", { reason: "platform_operator" });
      const saved = await writeConsoleTheme(sql, body, { name: actorName(c), tenantId: tid(c) });
      if (!saved) throw forbidden("the theme is shared by every organisation on this installation: its operator sets it", { reason: "shared_installation" });
      forgetConsoleTheme(saved.name);
      return c.json(consoleThemeView(saved, true, tid(c)));
    });

  // The frame around both consoles (not the sign-in page): one for the installation (same rules again).
  route(app, {
      method: "get", path: "/v1/admin/settings/console-frame", tag: A, summary: "The consoles' frame",
      description:
        "A band on top, the content in a box on a background picture and a footer, around both consoles (1.0.55; the sign-in page never shows it); off " +
        "until `enabled`. Pictures are addresses on this server (GET /auth/frame/{slot}); `limits` gives their largest sizes. `editable` as for the sign-in page. " +
        "Another organization's frame (saved while it was the only one, or by one since deleted) is answered as the empty frame, with no author.",
      auth: "admin", response: { status: 200, schema: ConsoleFrameView },
    },
    async (c) => {
      const stored = await readConsoleFrame(sql);
      const editable = await tenantMayChangeVendor(sql, platformApi);
      if (frameShownTo(stored, tid(c))) return c.json(consoleFrameView(readyFrame(stored), editable, tid(c)));
      // Nothing of another organization's frame: not its texts, nor its pictures' addresses (which serve them while it is off).
      return c.json(consoleFrameView(readyFrame({ frame: EMPTY_FRAME, updatedAt: null, updatedBy: null, updatedByTenant: null }), editable, tid(c)));
    });

  route(app, {
      method: "patch", path: "/v1/admin/settings/console-frame", tag: A, summary: "Change the consoles' frame",
      description:
        "Fields left out stay as they are; `null` clears one. Pictures are PNG, JPEG or WebP `data:` URLs: the background ones up to 512 KB, " +
        "logos up to 100 KB once decoded (400, `reason`: `image_type`, `image_size`, `image_invalid`). `bandColor` must carry white text at 4.5:1 " +
        "(`band_contrast`); a logo needs its name (`logo_name`). 403 with `reason: \"platform_operator\"` or `\"shared_installation\"` as for the sign-in page.",
      auth: "admin", body: ConsoleFramePatch, response: { status: 200, schema: ConsoleFrameView },
    },
    async (c, { body }) => {
      if (platformApi) throw forbidden("the platform operator manages the frame of this installation", { reason: "platform_operator" });
      const saved = await writeConsoleFrame(sql, body, { name: actorName(c), tenantId: tid(c) });
      if (!saved) throw forbidden("the frame is shared by every organisation on this installation: its operator sets it", { reason: "shared_installation" });
      return c.json(consoleFrameView(readyFrame(saved), true, tid(c)));
    });

  // ----------------------------------------------------------------- audit log
  // Entries recorded under a former SECRET_KEY are found while it is in SECRET_KEY_PREVIOUS.
  const subjectKeys = [s.cfg.SECRET_KEY, ...s.cfg.SECRET_KEY_PREVIOUS].map(auditSubjectKey);
  const AuditQuery = z.object({
    limit: z.coerce.number().int().min(1).max(500).default(100),
    cursor: z.string().max(64).optional(),
    action: z.string().max(100).optional(),
    targetId: z.string().max(200).optional(),
    actorId: z.string().max(64).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    q: z.string().trim().min(1).max(200).optional(),
  });
  route(app, {
      method: "get", path: "/v1/admin/audit-log", tag: A, summary: "Audit log of admin changes",
      description:
        "Newest first. `action` matches exactly (`widgets.update`) or by resource (`widgets`). Entries cannot be changed or deleted through the API. " +
        "1.0.55: `q` finds the entries about something by its ID, or by part of its name, title or e-mail address, as it is named now " +
        "(assistants, sites, sources, playbooks, test sets, actions, MCP servers, people, API keys) or as sent with the change. " +
        `A search reads at most the ${AUDIT_SEARCH_WINDOW} newest entries the other filters leave: a page may hold fewer than \`limit\` entries, ` +
        "or none, while `nextCursor` goes on.",
      auth: "admin", query: AuditQuery, response: { status: 200, schema: AuditEventList },
    },
    async (c, { query }) => {
      const page = await listAudit(sql, tid(c), query, subjectKeys);
      return c.json({ items: page.items.map(toAuditEvent), nextCursor: page.nextCursor });
    });

  // ------------------------------------------------------- privacy and export
  route(app, { method: "delete", path: "/v1/admin/conversations/{id}", tag: A, summary: "Delete a conversation permanently", auth: "admin", response: { status: 204 } },
    async (c) => {
      const rows = await retryDeletion(sql, () =>
        sql.begin(async (tx) => {
          await liftStatementLimit(tx);
          return tx<GoneRow[]>`DELETE FROM conversations WHERE tenant_id = ${tid(c)} AND id = ${param(c, "id")} RETURNING ${GONE_COLUMNS(tx)}`;
        }),
      );
      if (!rows.length) throw notFound("conversation");
      await s.bus.conversationsGone(goneRows(rows));
      return c.body(null, 204);
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/without-visitor-data", tag: A, summary: "Show what saving from a conversation masks",
      description:
        "Before a verified answer is saved from a conversation (1.0.59): its question and answer (`texts`, at most 2) as they would be saved, with the e-mail addresses, " +
        "phone numbers, IBANs and VAT numbers the visitor gave (in messages and files, to be contacted, on the page, in what is remembered about them), or the team wrote to them, masked as `[email]`, " +
        "`[phone]`…, also with other spaces, dots or dashes, with or without +39, in look-alike or other scripts' characters, and the kinds masked (`masked`). Tax codes and card numbers are masked whoever wrote them, and with `fromVisitor` every such detail of the first text (a question in a visitor's words). The organisation's own public details stay: " +
        "the contacts of its assistants and groups, and what a source open to everyone says. Names, addresses, dates of birth and document numbers are not recognised, nor is a detail in words (\"at\"), broken by other words or over two messages, " +
        "or in national form where the other is international, with a prefix other than +39. " +
        `With more than ${MAX_COMPARED} details or other numbers of six or more digits in the texts, the organisation's own aside (dates, times and references as number/year do not count), none is compared (\`everyDetail\`): what is recognised as a detail is masked, whoever gave it, and other numbers stay. ` +
        "`partial`: the conversation was too long to compare in full; `unchecked`: the assistant also read pictures, or results of actions and MCP tools, which are not kept to compare with. " +
        `Nothing is saved. Needs \`knowledge:write\` and \`conversations:read\`; at most ${VISITOR_DATA_CHECKS_PER_MINUTE} a minute per person or API key, counted with the verified answers and test cases saved from a conversation, ` +
        "then 429 `rate_limited`.",
      auth: "admin", body: VisitorDataInput, response: { status: 200, schema: VisitorDataMasked },
    },
    async (c, { body }) => {
      const mask = await visitorDataMasker(s, c.get("actor"), { conversationId: param(c, "id") });
      if (!mask) throw notFound("conversation");
      return c.json(await mask(body.texts, body.fromVisitor));
    });

  route(app, {
      method: "delete", path: "/v1/admin/subjects/{subjectId}", tag: A, summary: "Erase all data of one visitor or user",
      description:
        "Right to erasure: deletes every conversation of the subject (e.g. `user:123` or `anon:...`) across all widgets, and what assistants remember about them. " +
        "A person on a channel (`channel:<thread id>`, found with GET /v1/admin/channels/threads, 1.0.52) loses their address and the channel's rows too; " +
        "1.0.55: they stay erased (a keyed hash of the address is kept 8 days), so what they sent before, delivered again by the provider, brings nothing back. " +
        "1.0.55: the erasure queues the `subject.erased` webhook in its own transaction (delivered only once committed) and drops the deliveries, waiting or being sent, that name the subject or one of its conversations (one being sent goes out once, never again).",
      auth: "admin", response: { status: 200, schema: z.object({ deletedConversations: z.number().int(), deletedMemories: z.number().int(), deletedChannelThreads: z.number().int().optional() }) },
    },
    async (c) => {
      const subjectId = param(c, "subjectId");
      const thread = threadOfSubject(subjectId);
      const erase = () => sql.begin(async (tx) => {
        // A person on a channel (1.0.55): their address is held while they are erased, and stays erased as after the
        // chat command (channels/erasure.ts): what the provider delivers again does not bring them back.
        const [person] = thread ? await tx<{ widget_id: string; address: string }[]>`SELECT widget_id, address FROM channel_threads WHERE tenant_id = ${tid(c)} AND id = ${thread}` : [];
        if (person) await lockAddress(tx, person.widget_id, person.address);
        await liftStatementLimit(tx);
        // Locked first, in one order (store.ts personAsked): one going on under a new id at this moment (moveIdentity) is
        // waited for, and the next statement finds it by its id.
        await tx`SELECT 1 FROM conversations WHERE tenant_id = ${tid(c)} AND ${ofSubject(tx, tid(c), subjectId)} ORDER BY id FOR UPDATE`;
        const erased = [
          await tx<(GoneRow & { subject_id: string })[]>`DELETE FROM conversations WHERE tenant_id = ${tid(c)} AND ${ofSubject(tx, tid(c), subjectId)} RETURNING ${GONE_COLUMNS(tx)}, subject_id`,
          await tx`DELETE FROM memories WHERE tenant_id = ${tid(c)} AND subject_id = ${subjectId} RETURNING id`,
          // Its incoming and outgoing rows go with it (cascade).
          thread ? await tx`DELETE FROM channel_threads WHERE tenant_id = ${tid(c)} AND id = ${thread} RETURNING id` : [],
        ] as const;
        // An anonymous id closed to a conversation or ended (1.0.55): nothing of it is left to protect. With every id the
        // conversations erased had (moveIdentity).
        await tx`DELETE FROM closed_identities WHERE tenant_id = ${tid(c)} AND (subject_id = ${subjectId} OR conversation_id = ANY(${erased[0].map((r) => r.id as string)}))`;
        // Its links to the other ids of its tab (1.0.55), either way.
        const ids = [subjectId, ...erased[0].map((r) => r.subject_id as string)];
        await tx`DELETE FROM visitor_links WHERE tenant_id = ${tid(c)} AND (subject_id = ANY(${ids}) OR root_subject_id = ANY(${ids}))`;
        if (person) await keepErasure(tx, s.cfg, { id: person.widget_id, tenant_id: tid(c) }, person.address);
        const [conversations, memories, threads] = erased;
        await emitSubjectErased(tx, tid(c), {
          subjectId,
          conversationIds: conversations.map((r) => r.id as string),
          deletedMemories: memories.length,
          ...(thread ? { deletedChannelThreads: threads.length } : {}),
          by: "admin",
        });
        return erased;
      });
      const [rows, memories, threads] = await retryDeletion(sql, erase);
      await s.bus.conversationsGone(goneRows(rows));
      return c.json({ deletedConversations: rows.length, deletedMemories: memories.length, ...(thread ? { deletedChannelThreads: threads.length } : {}) });
    });

  route(app, {
      method: "get", path: "/v1/admin/conversations/export", tag: A, summary: "Export conversations (NDJSON or CSV)",
      description:
        "One JSON object per line: the conversation with all its messages, and when and which version of the widget's privacy notice " +
        "the visitor acknowledged in it (`privacyAcknowledgedAt`, `privacyAckVersion`; null when not). Covers conversations updated in the last `days` days, " +
        "or, with `subjectId` (e.g. `user:123`), every conversation of that visitor or user, to answer a data access request. " +
        "1.0.47: an answer that offered the visitor a person (the yes/no card) has `handoffProposed: true`. " +
        "1.0.49: `handoffContact`, what the visitor left with the leave-a-contact form (e-mail, phone, message, when); null when none. " +
        "1.0.52: `format=csv` gives a spreadsheet file instead, one row per message with its conversation (UTF-8 with a byte order mark; " +
        "`separator=semicolon` for spreadsheets that expect `;`); text cells that start like a formula get a leading apostrophe. " +
        "1.0.59: read as the client takes it, so a conversation deleted meanwhile is left out; the file is named after the day in the organization's time zone.",
      auth: "admin", query: ExportQuery,
      response: { status: 200, description: "application/x-ndjson", contentType: "application/x-ndjson", also: [{ contentType: "text/csv" }] },
    },
    async (c, { query }) => {
      const tenantId = tid(c);
      // A person limited to some sites (1.0.51) exports only theirs.
      const scope = c.get("actor").widgetScope ?? null;
      const since = new Date(Date.now() - query.days * 86400_000);
      const csv = query.format === "csv";
      /** One read of the export, without the pool's statement limit. Between two, while the client reads, no connection is held. */
      const read = <T>(fn: (tx: TransactionSql<{}>) => Promise<T>) =>
        sql.begin(async (tx) => {
          await liftStatementLimit(tx);
          return fn(tx);
        });
      async function* lines(): AsyncGenerator<string, void, void> {
        if (csv) yield `${CSV_BOM}${conversationsCsvHead(query.separator)}${CSV_EOL}`;
        // Which conversations, decided once: one that changes while the file is read is neither left out nor given twice.
        const ids = await read(async (tx) =>
          (
            await tx<{ id: string }[]>`
              SELECT id FROM conversations WHERE tenant_id = ${tenantId}
                ${query.subjectId ? tx`AND ${ofSubject(tx, tenantId, query.subjectId)}` : tx`AND updated_at >= ${since}`}
                ${scope ? tx`AND widget_id IN ${scope.length ? tx(scope) : tx`(NULL)`}` : tx``}
              ORDER BY updated_at DESC, id DESC`
          ).map((r) => r.id),
        );
        for (let at = 0; at < ids.length; at += EXPORT_BATCH) {
          const some = ids.slice(at, at + EXPORT_BATCH);
          // One deleted meanwhile is left out.
          const { batch, msgs } = await read(async (tx) => ({
            batch: await tx<{ id: string; widget_id: string; assistant_id: string; subject_id: string; subject_kind: string; title: string | null; handoff_at: Date | null; handoff_contact: unknown; privacy_ack_at: Date | null; privacy_ack_version: string | null; created_at: Date; updated_at: Date }[]>`
              SELECT id, widget_id, assistant_id, subject_id, subject_kind, title, handoff_at, handoff_contact, privacy_ack_at, privacy_ack_version, created_at, updated_at
              FROM conversations WHERE tenant_id = ${tenantId} AND id = ANY(${some}) ORDER BY array_position(${some}::text[], id)`,
            msgs: await tx<{ conversation_id: string; id: string; role: string; content: string; citations: unknown; feedback: string | null; feedback_comment: string | null; tool_calls: { name: string; isError: boolean; declined?: true; outcome?: string }[]; status: string; author_name: string | null; handoff_proposed: boolean; created_at: Date }[]>`
              SELECT conversation_id, id, role, content, citations, feedback, feedback_comment, tool_calls, status, author_name, ${proposalMark(tx)}, created_at
              FROM messages WHERE tenant_id = ${tenantId} AND conversation_id = ANY(${some}) ORDER BY created_at, id`,
          }));
          const byConv = new Map<string, unknown[]>();
          for (const m of msgs) {
            const list = byConv.get(m.conversation_id) ?? [];
            // author: the person who wrote a reply from the inbox; null for the assistant's answers and the visitor's messages.
            // handoffProposed (1.0.47): the answer offered the visitor a person (the card), so an empty one reads as what it was.
            list.push({
              id: m.id, role: m.role, content: m.content, citations: m.citations, feedback: m.feedback, feedbackComment: m.feedback_comment, tools: callsForOthers(m.tool_calls), status: m.status,
              author: m.author_name ? { type: "human", name: m.author_name } : null, ...(m.handoff_proposed ? { handoffProposed: true } : {}), createdAt: iso(m.created_at),
            });
            byConv.set(m.conversation_id, list);
          }
          for (const b of batch) {
            // The acknowledgement of the widget's privacy notice: when, and which version of the notice (null: none).
            const line = {
              id: b.id, widgetId: b.widget_id, assistantId: b.assistant_id, subjectId: b.subject_id, subjectKind: b.subject_kind, title: b.title,
              // What the visitor left with the leave-a-contact form (1.0.49), as the Inbox shows it; null: none.
              handoffRequestedAt: isoOrNull(b.handoff_at), handoffContact: b.handoff_contact ?? null, privacyAcknowledgedAt: isoOrNull(b.privacy_ack_at), privacyAckVersion: b.privacy_ack_version,
              createdAt: iso(b.created_at), updatedAt: iso(b.updated_at), messages: byConv.get(b.id) ?? [],
            };
            if (!csv) yield `${JSON.stringify(line)}\n`;
            else {
              const rows = conversationCsvRows(line as ExportedConversation, query.separator);
              if (rows.length) yield `${rows.join(CSV_EOL)}${CSV_EOL}`;
            }
          }
        }
      }
      // The day in the file's name is the organization's.
      const day = todayIn(await teamTimeZone(sql, tenantId));
      const stream = pulledStream(lines(), (err) => s.log.error({ err }, "export failed"));
      return new Response(stream, {
        headers: {
          "content-type": csv ? "text/csv; charset=utf-8; header=present" : "application/x-ndjson; charset=utf-8",
          "content-disposition": `attachment; filename="conversations-${day}.${csv ? "csv" : "ndjson"}"`,
          "cache-control": "no-store",
        },
      });
    });

  // ------------------------------------------------------------------ topics
  route(app, {
      method: "post", path: "/v1/admin/insights/topics", tag: A, summary: "Group visitor questions into topics",
      description:
        "Starts a background analysis of the questions asked in the last `days` (all assistants, or one): similar questions are grouped " +
        "into topics with their outcomes, closest documents and, for topics that go badly, a suggested article to write or fix. " +
        "Uses the `fast` model alias when available (a few calls), otherwise groups by shared words. Poll GET .../topics/{id}.",
      auth: "admin", body: TopicReportRequest, response: { status: 202, schema: TopicReport },
    },
    async (c, { body }) => {
      const tenantId = tid(c);
      if (body.assistantId && !(await getAssistant(sql, tenantId, body.assistantId))) throw notFound("assistant");
      const busy = await sql`SELECT 1 FROM topic_reports WHERE tenant_id = ${tenantId} AND status IN ('queued', 'running') AND created_at > now() - interval '1 hour' LIMIT 1`;
      if (busy.length) throw conflictBecause("an analysis is already running; try again when it has finished", "already_running");
      const actor = c.get("actor");
      const r = await createTopicReport(sql, { tenantId, assistantId: body.assistantId ?? null, days: body.days, trigger: "manual", createdBy: actor?.name ?? actor?.id ?? null });
      return c.json(topicReportFor(c, r), 202);
    });

  /**
   * A report as the caller may see it: without visitors' questions for roles that cannot read conversations.
   * A name no model gave is the group's most frequent question (`namedBy: "question"`, or unknown in
   * older reports): it goes, with the suggestion written from those questions. Errors may quote them too.
   */
  const topicReportFor = (c: Context<AppEnv>, r: Parameters<typeof toTopicReport>[0]): TopicReport => {
    const report = toTopicReport(r);
    if (canReadQuotes(c.get("actor"))) return report;
    const topics = report.topics.map((t) => ({ ...t, examples: [], ...(t.namedBy === "model" ? {} : { name: "", suggestion: null }) }));
    return { ...report, topics, error: null, quotesWithheld: true };
  };

  route(app, {
      method: "get", path: "/v1/admin/insights/topics", tag: A, summary: "Recent topic analyses (newest first)",
      description:
        "Without `conversations:read`, each topic's `examples` is empty, a topic no model named (its name is a visitor's question) " +
        "has no `name` and no `suggestion`, `error` is null, and `quotesWithheld` is true.",
      auth: "admin", response: { status: 200, schema: z.object({ items: z.array(TopicReport) }) },
    },
    async (c) => c.json({ items: (await listTopicReports(sql, tid(c))).map((r) => topicReportFor(c, r)) }));

  route(app, { method: "get", path: "/v1/admin/insights/topics/{id}", tag: A, summary: "One topic analysis", auth: "admin", response: { status: 200, schema: TopicReport } },
    async (c) => {
      const r = await getTopicReport(sql, tid(c), param(c, "id"));
      if (!r) throw notFound("topic report");
      return c.json(topicReportFor(c, r));
    });

  // ------------------------------------------------------------------ overview
  /** A zone the runtime knows but the database does not (e.g. US/Pacific-New) is a 400, not a failed query. */
  const checkedTimeZone = async (tz: string): Promise<string> => {
    if (await databaseTimeZone(sql, tz)) return tz;
    throw badRequest("invalid query", [{ path: "tz", message: TIME_ZONE_HINT, code: "custom", reason: "time_zone" }]);
  };

  route(app, {
      method: "get", path: "/v1/admin/overview", tag: A, summary: "Outcomes against the previous period",
      description:
        "Conversations, resolved by the assistant, handoffs, unanswered questions and ratings for the last `days` calendar days " +
        "(today included) in time zone `tz` (an IANA name such as Europe/Rome; default UTC; 400 for a UTC offset), the same counts for the period before, " +
        "a daily series and what needs a person. " +
        "For a person limited to some sites (1.0.51), those sites' figures and paused sites; failed sources, tools and ending models are shared and stay. " +
        "`attention.nobodyAlerted` (1.0.56), for those who manage people: a request for a person made now, within the operator hours, would be, with the console closed, " +
        "heard by nobody: no device of those who answer gets alerts, no enabled webhook takes `handoff.requested`, and no e-mail goes to the office or as a reminder (or the mail server does not work).",
      auth: "admin", query: OverviewQuery, response: { status: 200, schema: Overview },
    },
    async (c, { query }) => {
      const o = await overview(sql, tid(c), query.days, await checkedTimeZone(query.tz), s.cfg.MODEL_EXPIRY_WARNING_DAYS, c.get("actor").widgetScope ?? null, s.secretsKey);
      const nobody = toldOfAlerts(c.get("actor")) ? await nobodyAlerted({ sql, cfg: s.cfg, key: s.secretsKey, log: s.log, mailer: s.mailer }, tid(c)) : null;
      return c.json(nobody === null ? o : { ...o, attention: { ...o.attention, nobodyAlerted: nobody } });
    });

  route(app, {
      method: "get", path: "/v1/admin/capacity", tag: A, summary: "Health and forecast",
      description:
        "For the last `days` calendar days in time zone `tz` and the period before: answers, failures, tokens, which models answered " +
        "(cloud, local or quotes-only) and how often one failed over, time to the first word, each widget's daily token budget with a " +
        "projection, storage, an estimated cost when connected models have prices, and alerts as stable codes with parameters. " +
        "For a person limited to some sites (1.0.51), those sites' answers, budgets and files; the knowledge base, models and settings stay whole.",
      auth: "admin", query: OverviewQuery, response: { status: 200, schema: CapacityReport },
    },
    async (c, { query }) =>
      c.json(await capacity({ sql, models: s.models, cfg: s.cfg, key: s.secretsKey }, tid(c), query.days, await checkedTimeZone(query.tz), new Date(), c.get("actor").widgetScope ?? null)));

  route(app, {
      method: "get", path: "/v1/admin/usage/export", tag: A, summary: "Usage per hour, day or month (CSV or JSON)",
      description:
        "Per `bucket` (`hour`, `day`, `month` in time zone `tz`, an IANA name as for the overview, default UTC) and per `by` (`organisation`, " +
        "`assistant`, `widget` or `connection`, the model that answered): conversations started, handed to a person and resolved by the assistant " +
        "(the overview's rule; empty per connection), questions (runs) and failed ones (a cancelled run, a widget pause included, is not a failure), " +
        "input and output tokens, and the cost estimated from the connected models' prices (null without prices; `costPartial` when an outside model " +
        "without a price answered). `from` (included) and `to` (left out, default now) are days, read as midnight in `tz`, or moments with their offset. " +
        "At most 31 days with `bucket=hour`, 366 otherwise (400 `range_too_long`); 400 `range_empty` when `to` is not after `from`. Buckets and groups " +
        "without activity are left out. `format=csv` gives a spreadsheet file (UTF-8 with a byte order mark; `separator=semicolon` for spreadsheets " +
        "that expect `;` and decimal commas); text cells that start like a formula get a leading apostrophe. " +
        "For a person limited to some sites (1.0.51), those sites' runs and conversations only, without model calls outside runs.",
      auth: "admin", query: UsageExportQuery,
      response: { status: 200, schema: UsageExport, also: [{ contentType: "text/csv" }] },
    },
    async (c, { query }) => {
      const tz = await checkedTimeZone(query.tz);
      const data = await usageExport({ sql, models: s.models, cfg: s.cfg }, tid(c), { from: query.from, to: query.to, bucket: query.bucket, by: query.by, tz, sites: c.get("actor").widgetScope ?? null });
      if (query.format === "json") return c.json(data);
      const name = `usage-${data.from.slice(0, 10)}-${data.to.slice(0, 10)}-${query.bucket}-${query.by}.csv`;
      return c.body(usageCsv(data, query.separator), 200, {
        "content-type": "text/csv; charset=utf-8; header=present",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "no-store",
      });
    });

  // ------------------------------------------------------------------ insights
  route(app, {
      method: "get", path: "/v1/admin/insights", tag: A, summary: "Answer quality and knowledge gaps",
      description:
        "What visitors ask, what the knowledge base could not answer, handoffs, satisfaction and tool usage. " +
        "Without `conversations:read`, the lists that quote visitors are empty and `quotesWithheld` is true; counts are complete. " +
        "`widgetId` and `assistantId` limit everything to one site or assistant; for people limited to some sites, to theirs.",
      auth: "admin", query: InsightsQuery, response: { status: 200, schema: Insights },
    },
    async (c, { query }) => {
      const tenantId = tid(c);
      const to = new Date();
      const from = new Date(to.getTime() - query.days * 86400_000);
      const norm = sql`lower(regexp_replace(btrim(m.content), '\\s+', ' ', 'g'))`;
      const searchNorm = sql`lower(regexp_replace(btrim(x.query), '\\s+', ' ', 'g'))`;
      // One site or assistant, and never more than the person's sites: every count and list below goes through these.
      const scope = c.get("actor").widgetScope ?? null;
      const sites = query.widgetId ? (scope && !scope.includes(query.widgetId) ? [] : [query.widgetId]) : scope;
      const assistantId = query.assistantId ?? null;
      const narrowed = sites !== null || assistantId !== null;
      const siteIn = (col: ReturnType<typeof sql>) => (sites ? sql` AND ${col} IN ${sql(sites.length ? sites : [""])}` : sql``);
      const assistantIs = (col: ReturnType<typeof sql>) => (assistantId ? sql` AND ${col} = ${assistantId}` : sql``);
      /** Rows of a conversation of the chosen site and assistant; nothing to add when the whole organization is asked. */
      const ofConv = (col: ReturnType<typeof sql>) =>
        narrowed ? sql` AND ${col} IN (SELECT id FROM conversations WHERE tenant_id = ${tenantId}${siteIn(sql`widget_id`)}${assistantIs(sql`assistant_id`)})` : sql``;
      // Visitors' own words only for roles that may read conversations: the other lists are not even read. The lists
      // are limited to the person's sites like the counts, so people limited to some sites may read them too.
      const quotes = can(c.get("actor"), "conversations:read");
      const none = async (): Promise<never[]> => [];
      // A few at a time: the console shares the connection pool with visitors.
      const [counts, top, gaps, down, tools, guards, resolution, searchCounts, searchGaps] = await fewAtATime(REPORT_QUERY_WIDTH, [
        () => sql<{ conversations: string; questions: string; unanswered: string; handoffs: string; up: string; down: string; gaps: number }[]>`
          SELECT
            (SELECT count(DISTINCT ${norm}) FROM runs r JOIN messages m ON m.id = r.user_message_id
               WHERE r.tenant_id = ${tenantId} AND r.created_at >= ${from} AND ${unansweredRun(sql)}${ofConv(sql`r.conversation_id`)})::int AS gaps,
            (SELECT count(*) FROM conversations WHERE tenant_id = ${tenantId} AND created_at >= ${from}${siteIn(sql`widget_id`)}${assistantIs(sql`assistant_id`)}) AS conversations,
            (SELECT count(*) FROM runs r WHERE r.tenant_id = ${tenantId} AND r.created_at >= ${from} AND ${countedRun(sql)}${ofConv(sql`r.conversation_id`)}) AS questions,
            (SELECT count(*) FROM runs r WHERE r.tenant_id = ${tenantId} AND r.created_at >= ${from} AND ${unansweredRun(sql)}${ofConv(sql`r.conversation_id`)}) AS unanswered,
            (SELECT count(*) FROM conversations WHERE tenant_id = ${tenantId} AND handoff_at >= ${from}${siteIn(sql`widget_id`)}${assistantIs(sql`assistant_id`)}) AS handoffs,
            (SELECT count(*) FROM messages WHERE tenant_id = ${tenantId} AND created_at >= ${from} AND feedback = 'up'${ofConv(sql`conversation_id`)}) AS up,
            (SELECT count(*) FROM messages WHERE tenant_id = ${tenantId} AND created_at >= ${from} AND feedback = 'down'${ofConv(sql`conversation_id`)}) AS down`,
        !quotes ? none : () => sql<{ question: string; count: string; last: Date }[]>`
          SELECT min(m.content) AS question, count(*) AS count, max(m.created_at) AS last
          FROM messages m WHERE m.tenant_id = ${tenantId} AND m.role = 'user' AND m.created_at >= ${from}${ofConv(sql`m.conversation_id`)}
          GROUP BY ${norm} ORDER BY count(*) DESC, max(m.created_at) DESC LIMIT 20`,
        !quotes ? none : () => sql<{ question: string; count: string; last: Date; assistants: string[] }[]>`
          SELECT min(m.content) AS question, count(*) AS count, max(m.created_at) AS last, array_agg(DISTINCT cv.assistant_id) AS assistants
          FROM runs r JOIN messages m ON m.id = r.user_message_id JOIN conversations cv ON cv.id = r.conversation_id
          WHERE r.tenant_id = ${tenantId} AND r.created_at >= ${from} AND ${unansweredRun(sql)}${ofConv(sql`r.conversation_id`)}
          GROUP BY ${norm} ORDER BY count(*) DESC, max(m.created_at) DESC LIMIT ${GAPS_CHECKED}`,
        !quotes ? none : () => sql<{ conversation_id: string; id: string; answer: string; comment: string | null; created_at: Date; question: string | null; assistant_id: string; answered: boolean; cited: boolean }[]>`
          SELECT a.conversation_id, a.id, a.content AS answer, a.feedback_comment AS comment, a.created_at,
            (SELECT cv.assistant_id FROM conversations cv WHERE cv.id = a.conversation_id) AS assistant_id,
            (SELECT q.content FROM messages q WHERE q.conversation_id = a.conversation_id AND q.role = 'user'
               AND (q.created_at, q.id) < (a.created_at, a.id) ORDER BY q.created_at DESC, q.id DESC LIMIT 1) AS question,
            -- The rule of a conversation's replies in the consoles (correction, correctButton).
            (a.status = 'complete' AND a.author_name IS NULL AND a.run_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM handoff_proposals p WHERE p.message_id = a.id)
              AND (btrim(a.content) <> '' OR NOT EXISTS (SELECT 1 FROM run_events e WHERE e.run_id = a.run_id AND e.type = 'handoff.requested'))) AS answered,
            jsonb_array_length(a.citations) > 0 AS cited
          FROM messages a WHERE a.tenant_id = ${tenantId} AND a.feedback = 'down' AND a.created_at >= ${from}${ofConv(sql`a.conversation_id`)}
          ORDER BY a.created_at DESC LIMIT 20`,
        () => sql<{ name: string; calls: string; errors: string }[]>`
          SELECT t->>'name' AS name, count(*) AS calls, count(*) FILTER (WHERE (t->>'isError')::boolean) AS errors
          FROM messages m, jsonb_array_elements(m.tool_calls) t
          WHERE m.tenant_id = ${tenantId} AND m.created_at >= ${from} AND jsonb_array_length(m.tool_calls) > 0${ofConv(sql`m.conversation_id`)}
          GROUP BY 1 ORDER BY 2 DESC LIMIT 50`,
        () => sql<{ kind: GuardrailKind; count: string }[]>`
          SELECT guardrail AS kind, count(*) AS count FROM runs
          WHERE tenant_id = ${tenantId} AND created_at >= ${from} AND guardrail IS NOT NULL${ofConv(sql`conversation_id`)}
          GROUP BY 1 ORDER BY 2 DESC`,
        () => sql<{ engaged: number; resolved: number; handed_off: number; downvoted: number; no_knowledge: number }[]>`
          WITH c AS (
            SELECT cv.handoff_at IS NOT NULL AS handed,
              EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cv.id AND m.feedback = 'down') AS down,
              coalesce((SELECT ${unansweredRun(sql)} FROM runs r
                        WHERE r.conversation_id = cv.id AND r.status = 'completed' AND ${countedRun(sql)} ORDER BY r.created_at DESC LIMIT 1), false) AS gap
            FROM conversations cv
            WHERE cv.tenant_id = ${tenantId} AND cv.created_at >= ${from}${siteIn(sql`cv.widget_id`)}${assistantIs(sql`cv.assistant_id`)}
              AND EXISTS (SELECT 1 FROM runs r WHERE r.conversation_id = cv.id AND r.status = 'completed' AND ${countedRun(sql)}))
          SELECT count(*)::int AS engaged,
            count(*) FILTER (WHERE NOT handed AND NOT down AND NOT gap)::int AS resolved,
            count(*) FILTER (WHERE handed)::int AS handed_off,
            count(*) FILTER (WHERE down)::int AS downvoted,
            count(*) FILTER (WHERE gap)::int AS no_knowledge
          FROM c`,
        () => sql<{ count: number; empty: number }[]>`
          SELECT count(*)::int AS count, count(*) FILTER (WHERE result_count = 0)::int AS empty
          FROM searches WHERE tenant_id = ${tenantId} AND created_at >= ${from}${siteIn(sql`widget_id`)}${assistantIs(sql`assistant_id`)}`,
        !quotes ? none : () => sql<{ question: string; count: string; last: Date }[]>`
          SELECT min(x.query) AS question, count(*) AS count, max(x.created_at) AS last
          FROM searches x WHERE x.tenant_id = ${tenantId} AND x.created_at >= ${from} AND x.result_count = 0${siteIn(sql`x.widget_id`)}${assistantIs(sql`x.assistant_id`)}
          GROUP BY ${searchNorm} ORDER BY count(*) DESC, max(x.created_at) DESC LIMIT 20`,
      ]);
      // Gaps and rated replies a verified answer was saved for since (1.0.55): moved out of the open list, marked corrected.
      const [gapAnswers, fixedReplies] = await Promise.all([
        answeredGaps(sql, tenantId, gaps.map((r) => ({ question: r.question, lastAskedAt: r.last, assistantIds: r.assistants }))),
        correctedReplies(sql, tenantId, down.map((r) => ({ id: r.id, question: r.question, createdAt: r.created_at, assistantId: r.assistant_id }))),
      ]);
      const k = counts[0]!;
      const rs = resolution[0]!;
      const sc = searchCounts[0]!;
      const up = Number(k.up);
      const dn = Number(k.down);
      const body: Insights = {
        from: from.toISOString(),
        to: to.toISOString(),
        conversations: Number(k.conversations),
        questions: Number(k.questions),
        unanswered: Number(k.unanswered),
        handoffs: Number(k.handoffs),
        feedbackUp: up,
        feedbackDown: dn,
        satisfaction: up + dn ? up / (up + dn) : null,
        topQuestions: top.map((r) => ({ question: r.question, count: Number(r.count), lastAskedAt: iso(r.last) })),
        knowledgeGaps: shownGaps(
          gaps.map((r, i) => ({
            question: r.question,
            count: Number(r.count),
            lastAskedAt: iso(r.last),
            ...(questionHash(r.question) ? { gapKey: questionHash(r.question)! } : {}),
            assistantIds: r.assistants,
            ...(gapAnswers[i] ? { answer: gapAnswers[i] } : {}),
          })),
        ),
        // Without the list (quotes withheld) nothing was checked: every gap counts as open.
        knowledgeGapsOpen: Math.max(0, k.gaps - gapAnswers.filter(Boolean).length),
        downvoted: down.map((r) => {
          const corrected = fixedReplies.find((x) => x.messageId === r.id);
          return {
            conversationId: r.conversation_id,
            messageId: r.id,
            ...(r.assistant_id ? { assistantId: r.assistant_id } : {}),
            question: r.question ?? "",
            answer: r.answer,
            comment: r.comment,
            createdAt: iso(r.created_at),
            answered: r.answered,
            cited: r.cited,
            ...(corrected ? { corrected: { sourceId: corrected.sourceId, answerId: corrected.answerId, at: corrected.at } } : {}),
          };
        }),
        tools: tools.map((r) => ({ name: r.name, calls: Number(r.calls), errors: Number(r.errors) })),
        guardrails: guards.map((r) => ({ kind: r.kind, count: Number(r.count) })),
        resolution: {
          engaged: rs.engaged,
          resolved: rs.resolved,
          rate: rs.engaged ? rs.resolved / rs.engaged : null,
          handedOff: rs.handed_off,
          downvoted: rs.downvoted,
          noKnowledge: rs.no_knowledge,
        },
        searches: {
          count: sc.count,
          withoutResults: sc.empty,
          gaps: searchGaps.map((r) => ({ question: r.question, count: Number(r.count), lastAskedAt: iso(r.last) })),
        },
        ...(quotes ? {} : { quotesWithheld: true as const }),
      };
      return c.json(body);
    });

}

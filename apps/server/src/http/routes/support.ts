/**
 * Support access (SUPPORT_ACCESS, off by default; protocol: support.ts). Off, it is on only for the customers the provider
 * manages (tenants.management `managed`, set here by an operator): for any other customer every route here answers 404,
 * except the customer's own page and history (GET /v1/admin/support and /support/grants answer in every mode), and
 * support sessions are refused; the provider's lists answer 404 while no customer is managed.
 *
 * - The provider's side (`/v1/platform`, permission `platform:support`, a named operator on a session in Authorization,
 *   never a key or the token): ask, withdraw, ask for more time, enter, end, and the list over every customer. Asking,
 *   more time and entering are confirmed with the operator's code. Each step is in the platform log and in the
 *   customer's audit log; the owners get an e-mail when a request waits, when the standing rule approves one, when more
 *   time is asked, when an operator enters, and when the provider makes them managed or stops managing them.
 * - The customer's side (`/v1/admin/support`, owners and admins): the page «What the provider can see and when», the
 *   history, approving and denying (owners, in person: a key never decides), revoking (owners and admins; a revoke of an
 *   entry the management approved pauses the management until an owner allows it again), the rule (owners, in
 *   person). Its two reads answer in every mode, so the history of an organization once managed is never lost. A
 *   support session reaches none of these (scopes.ts): it reads itself at GET /v1/admin/me/support-session and leaves
 *   with POST /v1/admin/logout.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  ErrorCode,
  PLATFORM_ROLE_PERMISSIONS,
  PlatformRole,
  SupportApprovalInput,
  SupportExtensionInput,
  SupportGrant,
  SupportGrantList,
  SupportGrantQuery,
  SupportOverview,
  SupportPolicyInput,
  SupportRequestInput,
  SupportSessionInfo,
  SupportEnterInput,
  SupportManagement,
  SupportSessionStarted,
  SUPPORT_SESSION_PREFIX,
  PlatformTenant,
  TenantManagementInput,
} from "@m-ai-a/protocol";
import type { Actor, PlatformActor } from "../../auth/permissions.js";
import type { Sql } from "../../db/pool.js";
import { ApiError, conflictBecause, forbidden, notFound } from "../../lib/errors.js";
import { readVendor } from "../../lib/vendor.js";
import { onOperatorEnded, registerAdminBearer, registerNamedSession } from "../../platform/hooks.js";
import { recordPlatformLog } from "../../platform/log.js";
import { platformOrganizationId } from "../../platform/organization.js";
import { getTenant, isManaged, setManagement, toPlatformTenant } from "../../platform/tenants.js";
import {
  allowManagement,
  approvedByOf,
  askExtension,
  cancel,
  decide,
  endManagedSupport,
  endOperatorSupport,
  enterable,
  finish,
  getGrant,
  listGrants,
  managedGrant,
  managementOf,
  policyOf,
  recordManagementSet,
  requestGrant,
  revoke,
  setPolicy,
  statusOf,
  supportRules,
  toGrant,
  type GrantRow,
  type Party,
} from "../../support/grants.js";
import { copyToPlatformLog, entryFor } from "../../support/log.js";
import { mailManagement, mailOwners, type SupportMailKind } from "../../support/mail.js";
import { scopeRoutes } from "../../support/scopes.js";
import { authenticateNamedSupport, authenticateSupport, openSession, sessionInfo, SUPPORT_SESSION_ID_PREFIX } from "../../support/session.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const P = "Platform: support access";
const A = "Admin: support access";

/** Off: the route does not exist. */
const gone = () => new ApiError(ErrorCode.NotFound, "route not found");

/** The scopes' routes, for the API reference. */
const SCOPES_TEXT =
  "Scopes are allow-lists of `/v1/admin` routes (anything else is `403`, `reason: \"support_scope\"`): " +
  `\`configuration\`: ${scopeRoutes("configuration").join(", ")}. ` +
  "`conversations` adds the reads of conversations, quality-test cases and runs. `write` adds changes to assistants, knowledge sources " +
  "(not `api` and `suggestions` ones), documents, verified answers, playbooks and quality tests.";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The platform roles that may ask for support access (those holding `platform:support`). */
const ASKING_ROLES = PlatformRole.options.filter((r) => PLATFORM_ROLE_PERMISSIONS[r].includes("platform:support"));


/** A grant ended with its operator (removed, disabled, role changed): both logs say so. */
const logEnded = (tx: Tx, g: GrantRow) =>
  recordPlatformLog(tx, null, {
    action: "support.end", status: 200, tenantId: g.tenant_id, target: { type: "support", id: g.id },
    changes: { operator: g.operator_name, endReason: g.end_reason }, systemName: "operator change",
  });

/** The provider's operators a customer is shown: enabled people of the platform organization who may ask. */
async function askingOperators(sql: Tx): Promise<{ name: string; role: PlatformRole }[]> {
  const platformId = await platformOrganizationId(sql);
  if (!platformId) return [];
  return sql<{ name: string; role: PlatformRole }[]>`
    SELECT coalesce(nullif(trim(name), ''), email) AS name, platform_role AS role FROM console_users
    WHERE tenant_id = ${platformId} AND NOT disabled AND platform_role IN ${sql(ASKING_ROLES)}
    ORDER BY lower(coalesce(nullif(trim(name), ''), email))`;
}

let hooked = false;
/**
 * Once per process: support sessions on /v1/admin, by their token in Authorization or named by a tab on the operator's own
 * cookie session, and the end of an operator's grants and sessions in the same transaction as the operator's removal,
 * disabling or demotion. All read only what they are given (the server's services, the caller's transaction).
 */
function hookOnce(): void {
  if (hooked) return;
  hooked = true;
  registerAdminBearer(SUPPORT_SESSION_PREFIX, (s, token) => authenticateSupport(s.sql, token, s.cfg, s.cfg.SUPPORT_ACCESS));
  registerNamedSession(SUPPORT_SESSION_ID_PREFIX, (s, id, cookie) => authenticateNamedSupport(s.sql, id, cookie, s.cfg, s.cfg.SUPPORT_ACCESS));
  onOperatorEnded(async (tx, operatorId, reason) => {
    for (const g of await endOperatorSupport(tx, operatorId, `operator_${reason}`)) await logEnded(tx, g);
  });
}

export function supportRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const rules = supportRules(cfg);
  /** A grant as both sides read it. */
  const shown = (g: GrantRow) => toGrant(g, rules);
  /** Support access for one customer: on for the whole installation (SUPPORT_ACCESS), or a customer the provider manages. */
  const openFor = async (tenantId: string) => {
    if (cfg.SUPPORT_ACCESS) return;
    if (!(await isManaged(sql, tenantId))) throw gone();
  };
  /** The customer of a grant, as openFor. */
  const openForGrant = async (grantId: string) => {
    if (cfg.SUPPORT_ACCESS) return;
    const [g] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM support_grants WHERE id = ${grantId}`;
    if (!g || !(await isManaged(sql, g.tenant_id))) throw gone();
  };
  /** The provider's lists and closing steps: SUPPORT_ACCESS, or at least one customer the provider manages. */
  const openAnywhere = async () => {
    if (cfg.SUPPORT_ACCESS) return;
    const [r] = await sql`SELECT 1 FROM tenants WHERE kind = 'customer' AND management = 'managed' LIMIT 1`;
    if (!r) throw gone();
  };
  hookOnce();

  const provider = async () => (await readVendor(sql)).vendor.legalName;
  const unprepared = (err: unknown) => s.log.warn({ err: (err as Error).message?.slice(0, 200) }, "support access: the owners' e-mail could not be prepared");
  const mail = (kind: SupportMailKind, g: GrantRow) => {
    void provider()
      .then((p) => mailOwners(s, kind, g, p))
      .catch(unprepared);
  };


  // ------------------------------------------------------------------ the provider's side

  /** The named operator calling, on their own session: keys and the shared token are refused here. */
  const operatorOf = (c: Context<AppEnv>) => {
    const op = c.get("operator");
    if (!op || op.kind !== "operator" || !op.id) throw forbidden("support access is for a named operator, never a key or the shared token", { reason: "operator_required" });
    return { id: op.id, email: op.email ?? op.name, session: op.session };
  };
  /** The name customers see for an operator: their name, else their address. */
  const operatorName = async (tx: Tx, id: string, fallback: string) => {
    const [u] = await tx<{ name: string | null }[]>`SELECT nullif(trim(name), '') AS name FROM console_users WHERE id = ${id}`;
    return u?.name ?? fallback;
  };

  const platformLog = (tx: Tx, c: Context<AppEnv>, g: GrantRow, action: string, status: number, changes: unknown = null) =>
    recordPlatformLog(tx, c, { action, status, tenantId: g.tenant_id, target: { type: "support", id: g.id }, changes });

  route(app, {
      method: "get", path: "/v1/platform/support-grants", tag: P, summary: "Support grants over every customer (newest first)",
      auth: "platform", permission: "platform:support", query: SupportGrantQuery.extend({ tenantId: z.string().max(64).optional() }),
      response: { status: 200, schema: SupportGrantList },
    },
    async (c, { query }) => {
      await openAnywhere();
      const page = await listGrants(sql, query);
      return c.json({ items: page.items.map(shown), nextCursor: page.nextCursor });
    });

  route(app, { method: "get", path: "/v1/platform/support-grants/{id}", tag: P, summary: "One support grant", auth: "platform", permission: "platform:support", response: { status: 200, schema: SupportGrant } },
    async (c) => {
      await openAnywhere();
      const g = await getGrant(sql, param(c, "id"));
      if (!g) throw notFound("support grant");
      return c.json(shown(g));
    });

  route(app, {
      method: "post", path: "/v1/platform/tenants/{id}/support-grants", confirm: { action: "platform.support", when: "always" }, tag: P,
      summary: "Ask a customer for support access",
      description:
        "A named operator asks, with a reason and (optionally) a ticket; `scope` `configuration` by default, `sites` every site by default, " +
        "`hours` SUPPORT_GRANT_HOURS by default and at most (SUPPORT_GRANT_MAX_HOURS when that is less). The customer's owners get an e-mail and decide in their console; a request " +
        "nobody answers ends after SUPPORT_REQUEST_HOURS. Under the customer's standing rule a `configuration` request is approved at once. " +
        "Refused: `403 support_off` (the customer turned support access off), `409 support_pending` (a request of yours waits there), " +
        "`409 tenant_suspended`. " + SCOPES_TEXT,
      auth: "platform", permission: "platform:support", body: SupportRequestInput, response: { status: 201, schema: SupportGrant },
    },
    async (c, { body }) => {
      await openFor(param(c, "id"));
      const op = operatorOf(c);
      const platformId = await platformOrganizationId(sql);
      const g = await sql.begin(async (tx) => {
        const name = await operatorName(tx, op.id, op.email);
        const row = await requestGrant(tx, rules, { tenantId: param(c, "id"), operator: { id: op.id, name }, input: body, platformTenantId: platformId });
        await platformLog(tx, c, row, "support.request", 201, { scope: row.scope, sites: row.sites, hours: row.hours, reason: row.reason, ticket: row.ticket });
        const by = approvedByOf(row);
        if (by) await platformLog(tx, c, row, "support.approve", 201, { approvedBy: by, scope: row.scope, sites: row.sites, hours: row.hours });
        return row;
      });
      // Approved by the management agreement: the owners hear of it when the operator enters.
      const by = approvedByOf(g);
      if (by !== "management") mail(by === "standing" ? "standing" : "requested", g);
      return c.json(shown(g), 201);
    });

  route(app, {
      method: "post", path: "/v1/platform/support-grants/{id}/cancel", tag: P, summary: "Withdraw a support request still waiting",
      auth: "platform", permission: "platform:support", response: { status: 200, schema: SupportGrant },
    },
    async (c) => {
      await openAnywhere();
      const op = operatorOf(c);
      const g = await sql.begin(async (tx) => {
        const row = await cancel(tx, { grantId: param(c, "id"), operatorId: op.id });
        await platformLog(tx, c, row, "support.cancel", 200);
        return row;
      });
      return c.json(shown(g));
    });

  route(app, {
      method: "post", path: "/v1/platform/support-grants/{id}/extension", confirm: { action: "platform.support", when: "always" }, tag: P,
      summary: "Ask the customer's owners for more time",
      description: "At most SUPPORT_GRANT_HOURS at a time and SUPPORT_GRANT_MAX_HOURS in all; an owner approves or denies it. `409 extension_pending`, `409 not_active`.",
      auth: "platform", permission: "platform:support", body: SupportExtensionInput, response: { status: 200, schema: SupportGrant },
    },
    async (c, { body }) => {
      await openForGrant(param(c, "id"));
      const op = operatorOf(c);
      const g = await sql.begin(async (tx) => {
        const row = await askExtension(tx, rules, { grantId: param(c, "id"), operatorId: op.id, hours: body.hours, reason: body.reason });
        await platformLog(tx, c, row, "support.extension-request", 200, { hours: body.hours, reason: body.reason });
        return row;
      });
      mail("extension", g);
      return c.json(shown(g));
    });

  route(app, {
      method: "post", path: "/v1/platform/support-grants/{id}/end", tag: P, summary: "End an active support grant (finished)",
      description: "Its support sessions end with it.", auth: "platform", permission: "platform:support", response: { status: 200, schema: SupportGrant },
    },
    async (c) => {
      await openAnywhere();
      const op = operatorOf(c);
      const g = await sql.begin(async (tx) => {
        const row = await finish(tx, { grantId: param(c, "id"), operatorId: op.id });
        await platformLog(tx, c, row, "support.end", 200);
        return row;
      });
      return c.json(shown(g));
    });

  /**
   * What the operator's page gets: a token only when their own session is in Authorization. On the browser's cookie the
   * page gets the session's name; the token made for the row is dropped here, so nothing that opens it leaves the server.
   */
  const started = async (op: Pick<PlatformActor, "session">, opened: { token: string; expiresAt: Date; id: string }, grantId: string): Promise<SupportSessionStarted> => ({
    ...(op.session?.kind === "cookie" ? {} : { token: opened.token }),
    session: opened.id,
    expiresAt: opened.expiresAt.toISOString(),
    grant: shown((await getGrant(sql, grantId))!),
  });

  route(app, {
      method: "post", path: "/v1/platform/support-grants/{id}/enter", confirm: { action: "platform.support", when: "always" }, tag: P,
      summary: "Enter the customer's console with an active grant",
      description:
        "Opens a support session: a bearer token (`ga_sp_…`, shown once) for the customer's `/v1/admin`, within the grant's scope, until the " +
        "grant ends or your own session does, whichever is first. Called on your session in the browser's cookie (the new console), there is no " +
        "`token`: the customer's tab names `session` in `x-m-ai-a-session` beside that cookie, and the name alone opens nothing (`401 support_ended`). " +
        "Only the grant's own operator, on their own session. Leave with " +
        "POST /v1/admin/logout inside the session (the operator's own session stays). " + SCOPES_TEXT,
      auth: "platform", permission: "platform:support", response: { status: 201, schema: SupportSessionStarted },
    },
    async (c) => {
      await openForGrant(param(c, "id"));
      const op = operatorOf(c);
      if (!op.session) throw forbidden("enter a customer's console from your own signed-in session", { reason: "operator_required" });
      const meta = { ip: c.get("clientAddress") ?? null, userAgent: c.req.header("user-agent") ?? null };
      const { grant, opened } = await sql.begin(async (tx) => {
        const g = await enterable(tx, rules, { grantId: param(c, "id"), operatorId: op.id });
        const session = await openSession(tx, rules, g, op.session!.tokenHash, meta);
        await platformLog(tx, c, g, "support.enter", 201, { session: session.id, scope: g.scope, sites: g.sites, until: session.expiresAt.toISOString() });
        return { grant: g, opened: session };
      });
      mail("started", grant);
      return c.json(await started(op, opened, grant.id), 201);
    });

  route(app, {
      method: "put", path: "/v1/platform/tenants/{id}/management", confirm: { action: "platform.support", when: "on-change" }, tag: P,
      summary: "How the provider looks after a customer",
      description:
        "`status_only` (the default): the provider sees the customer's state and health only. `managed`: the customer entrusted its " +
        "management to the provider: its operators enter the customer's console (POST /v1/platform/tenants/{id}/enter) without asking " +
        "each time, for configuration and its changes (conversations and the quality tests' cases still need an owner), even where " +
        "SUPPORT_ACCESS is off. Only a named operator makes a customer `managed`, confirmed with their code (`403 operator_required` " +
        "for a key or the shared token, which may set `status_only`). Back to `status_only`, the grants the management approved end at " +
        "once with their sessions (every open grant and request, where SUPPORT_ACCESS is off). Who set it and when is kept for the " +
        "customer's page; its owners get an e-mail either way. In the platform log and the customer's audit log.",
      auth: "platform", permission: "platform:tenants.write", body: TenantManagementInput, response: { status: 200, schema: PlatformTenant },
    },
    async (c, { body }) => {
      const op = c.get("operator");
      // Removing owner approval for a customer is a person's decision, never a key's or the shared token's.
      if (body.management === "managed" && (op.kind !== "operator" || !op.id)) {
        throw forbidden("only a named operator, confirming with their code, makes a customer managed", { reason: "operator_required" });
      }
      const changed = await sql.begin(async (tx) => {
        const r = await setManagement(tx, param(c, "id"), body.management, async () => {
          // Opening a customer to the operators is confirmed (a code on a session in Authorization); closing it never.
          if (body.management === "managed") await c.get("confirm")?.("platform.support", tx);
        });
        if (!r) throw notFound("tenant");
        if (r.before === body.management) return null;
        const name = op.kind === "operator" && op.id ? await operatorName(tx, op.id, op.email ?? op.name) : op.name;
        const by: Party = { kind: op.kind === "operator" ? "operator" : "system", id: op.id ?? null, name };
        await recordManagementSet(tx, param(c, "id"), name);
        const ended = body.management === "status_only" ? await endManagedSupport(tx, param(c, "id"), by, !cfg.SUPPORT_ACCESS) : [];
        await recordPlatformLog(tx, c, {
          action: "tenant.management", status: 200, tenantId: param(c, "id"),
          changes: { management: body.management, before: r.before, setBy: name, ended: ended.map((g) => g.id) },
        });
        return { setting: await managementOf(tx, param(c, "id")), ended: ended.length };
      });
      if (changed) {
        void provider()
          .then((p) => mailManagement(s, param(c, "id"), changed.setting, changed.ended, p))
          .catch(unprepared);
      }
      return c.json(toPlatformTenant((await getTenant(sql, param(c, "id")))!));
    });

  route(app, {
      method: "post", path: "/v1/platform/tenants/{id}/enter", confirm: { action: "platform.support", when: "always" }, tag: P,
      summary: "Enter the console of a customer the provider manages",
      description:
        "For a customer whose management is `managed`, in one step confirmed with one code: your active grant there (a `write` grant " +
        "covers reading) or a new one, approved at once by the management agreement, then a support session as with " +
        "POST /v1/platform/support-grants/{id}/enter. `409 not_managed` for any other customer; `409 management_paused` while the " +
        "customer's owners keep the management paused (one of them revoked an entry); refused as a request is (`403 support_off`, " +
        "`409 tenant_suspended`). Each step is in the platform log and the customer's audit log, and the owners get an e-mail that an " +
        "operator entered. A grant the management approved never reads the quality tests' cases and runs. " + SCOPES_TEXT,
      auth: "platform", permission: "platform:support", body: SupportEnterInput, response: { status: 201, schema: SupportSessionStarted },
    },
    async (c, { body }) => {
      const op = operatorOf(c);
      if (!op.session) throw forbidden("enter a customer's console from your own signed-in session", { reason: "operator_required" });
      const platformId = await platformOrganizationId(sql);
      const meta = { ip: c.get("clientAddress") ?? null, userAgent: c.req.header("user-agent") ?? null };
      const { grant, opened } = await sql.begin(async (tx) => {
        const name = await operatorName(tx, op.id, op.email);
        const { grant: g, made } = await managedGrant(tx, rules, { tenantId: param(c, "id"), operator: { id: op.id, name }, input: body, platformTenantId: platformId });
        if (made) {
          await platformLog(tx, c, g, "support.request", 201, { scope: g.scope, sites: g.sites, hours: g.hours, reason: g.reason, ticket: g.ticket });
          await platformLog(tx, c, g, "support.approve", 201, { approvedBy: "management", scope: g.scope, hours: g.hours });
        }
        const session = await openSession(tx, rules, g, op.session!.tokenHash, meta);
        await platformLog(tx, c, g, "support.enter", 201, { session: session.id, scope: g.scope, sites: g.sites, until: session.expiresAt.toISOString() });
        return { grant: g, opened: session };
      });
      mail("started", grant);
      return c.json(await started(op, opened, grant.id), 201);
    });

  // ------------------------------------------------------------------ the customer's side

  /** Owners and admins of the organization (security:manage); never a support session. */
  const manager = (c: Context<AppEnv>): Actor => {
    const a = c.get("actor");
    if (a.type === "support" || !a.permissions.has("security:manage")) throw forbidden("owners and admins only", { reason: "security_manage" });
    return a;
  };
  /** An owner in person: approving, denying and the rule are the controller's instruction, never a key's. */
  const ownerInPerson = (c: Context<AppEnv>): Actor => {
    const a = manager(c);
    if (a.type !== "user" || !a.owner) throw forbidden("only an owner, signed in as a person, decides on support access", { reason: "owner_in_person" });
    return a;
  };
  const who = (a: Actor) => a.email ?? a.name ?? a.id;
  /**
   * An owner's or admin's step on a grant: what the audit trail records in the customer's log (the route's body alone
   * does not say which grant or what changed), and its copy in the platform log, in the step's transaction.
   */
  const recordStep = async (tx: Tx, c: Context<AppEnv>, a: Actor, action: string, g: GrantRow, extra: Record<string, unknown>) => {
    const changes = { grant: g.id, operator: g.operator_name, status: statusOf(g), scope: g.scope, sites: g.sites, hours: g.hours, expiresAt: g.expires_at?.toISOString() ?? null, ...extra };
    c.set("auditChanges", changes);
    await copyToPlatformLog(tx, entryFor(c, a, { action, status: 200, target: { type: "support", id: g.id }, changes }));
  };

  route(app, {
      method: "get", path: "/v1/admin/support", tag: A, summary: "What the provider can see and when",
      description:
        "Owners and admins, in every mode. Whether support access reaches the organization now (`available`; false: the page shows " +
        "the history only), how the provider looks after it (managed or not, who set it and when, paused by a revoke), " +
        "the customer's rule, the requests waiting, the grants active, the provider's operators who may ask (names and roles; none while not available) and who " +
        "the provider is. The history is GET /v1/admin/support/grants. " + SCOPES_TEXT,
      auth: "admin", response: { status: 200, schema: SupportOverview },
    },
    async (c) => {
      // Answered in every mode (`available` says whether support access reaches the organization now): the record of the
      // access an organization was under stays readable after the provider stops managing it.
      const a = manager(c);
      const [management, policy, pending, active, operators, vendor] = await Promise.all([
        managementOf(sql, a.tenantId),
        policyOf(sql, a.tenantId),
        listGrants(sql, { tenantId: a.tenantId, status: "requested", limit: 100 }),
        listGrants(sql, { tenantId: a.tenantId, status: "active", limit: 100 }),
        askingOperators(sql),
        readVendor(sql),
      ]);
      const v = vendor.vendor;
      const available = cfg.SUPPORT_ACCESS || management.mode === "managed";
      return c.json({
        available,
        policy,
        management,
        rules: { grantHours: rules.SUPPORT_GRANT_HOURS, maxHours: rules.SUPPORT_GRANT_MAX_HOURS, requestHours: cfg.SUPPORT_REQUEST_HOURS, whenSuspended: cfg.SUPPORT_WHEN_SUSPENDED },
        pending: pending.items.map(shown),
        active: active.items.map(shown),
        // The provider's people are shown only while support access reaches the organization.
        operators: available ? operators : [],
        provider: { legalName: v.legalName, hostingProvider: v.hostingProvider, hostingCountry: v.hostingCountry, privacyContact: v.privacyContact, securityContact: v.securityContact },
      });
    });

  route(app, {
      method: "get", path: "/v1/admin/support/grants", tag: A, summary: "Support grants of this organization (newest first)",
      description: "Owners and admins, in every mode: every request and grant, with its reason, scope, times, people and what approved it.",
      auth: "admin", query: SupportGrantQuery, response: { status: 200, schema: SupportGrantList },
    },
    async (c, { query }) => {
      const a = manager(c);
      const page = await listGrants(sql, { ...query, tenantId: a.tenantId });
      return c.json({ items: page.items.map(shown), nextCursor: page.nextCursor });
    });

  route(app, {
      method: "post", path: "/v1/admin/support/{id}/approve", confirm: { action: "support.approve", when: "always" }, tag: A,
      summary: "Approve a support request, or more time",
      description:
        "Owners, signed in as a person (`403 owner_in_person` otherwise). Approves what waits: the request (it may narrow the scope, the " +
        "sites and the hours, never widen them; a request for `conversations` or `write` needs `scope` named, `400 scope_confirm`), or an " +
        "extension (`hours` only). The approval is kept with the grant as the organization's instruction. `409 nothing_pending`.",
      auth: "admin", body: SupportApprovalInput, bodyOptional: true, response: { status: 200, schema: SupportGrant },
    },
    async (c, { body }) => {
      await openFor(c.get("actor").tenantId);
      const a = ownerInPerson(c);
      const d = await sql.begin(async (tx) => {
        const r = await decide(tx, rules, { tenantId: a.tenantId, grantId: param(c, "id"), by: { id: a.id, name: who(a) }, decision: "approve", input: body });
        await recordStep(tx, c, a, "support.approve", r.grant, { decided: r.what });
        return r;
      });
      return c.json(shown(d.grant));
    });

  route(app, {
      method: "post", path: "/v1/admin/support/{id}/deny", tag: A, summary: "Deny a support request, or more time",
      description: "Owners, signed in as a person. `409 nothing_pending` when nothing waits.",
      auth: "admin", response: { status: 200, schema: SupportGrant },
    },
    async (c) => {
      await openFor(c.get("actor").tenantId);
      const a = ownerInPerson(c);
      const d = await sql.begin(async (tx) => {
        const r = await decide(tx, rules, { tenantId: a.tenantId, grantId: param(c, "id"), by: { id: a.id, name: who(a) }, decision: "deny", input: {} });
        await recordStep(tx, c, a, "support.deny", r.grant, { decided: r.what });
        return r;
      });
      return c.json(shown(d.grant));
    });

  route(app, {
      method: "post", path: "/v1/admin/support/{id}/revoke", tag: A, summary: "Revoke an active support grant now",
      description:
        "Owners and admins. Its support sessions end at once (their next request is refused). A grant the management approved also " +
        "pauses the management: every other grant it approved ends now with its sessions, and no entry is approved by it until an " +
        "owner allows it again (POST /v1/admin/support/management/allow); the provider setting the mode again does not lift it. " +
        "`409 not_active`.",
      auth: "admin", response: { status: 200, schema: SupportGrant },
    },
    async (c) => {
      await openFor(c.get("actor").tenantId);
      const a = manager(c);
      const g = await sql.begin(async (tx) => {
        const r = await revoke(tx, { tenantId: a.tenantId, grantId: param(c, "id"), by: { kind: "owner", id: a.id, name: who(a) } });
        await recordStep(tx, c, a, "support.revoke", r.grant, {
          ...(r.paused ? { managementPaused: true } : {}),
          ...(r.ended.length ? { ended: r.ended.map((e) => e.id) } : {}),
        });
        return r.grant;
      });
      return c.json(shown(g));
    });

  route(app, {
      method: "post", path: "/v1/admin/support/management/allow", confirm: { action: "support.policy", when: "always" }, tag: A,
      summary: "Allow the provider's management to enter again",
      description:
        "Owners, signed in as a person. After a revoke paused the management, its operators enter again without asking each time. " +
        "`409 not_paused` when nothing is paused. On a session in the cookie it is confirmed again.",
      auth: "admin", response: { status: 200, schema: SupportManagement },
    },
    async (c) => {
      await openFor(c.get("actor").tenantId);
      const a = ownerInPerson(c);
      const management = await sql.begin(async (tx) => {
        await tx`SELECT 1 FROM tenants WHERE id = ${a.tenantId} FOR NO KEY UPDATE`;
        const before = await managementOf(tx, a.tenantId);
        if (before.mode !== "managed" || !before.paused) throw conflictBecause("the provider's management is not paused", "not_paused");
        await c.get("confirm")?.("support.policy", tx);
        await allowManagement(tx, a.tenantId);
        const changes = { pausedAt: before.paused.at, pausedBy: before.paused.by };
        c.set("auditChanges", changes);
        await copyToPlatformLog(tx, entryFor(c, a, { action: "support.management-allow", status: 200, target: { type: "support", id: null }, changes }));
        return managementOf(tx, a.tenantId);
      });
      return c.json(management);
    });

  route(app, {
      method: "patch", path: "/v1/admin/support", confirm: { action: "support.policy", when: "on-change" }, tag: A,
      summary: "The organization's rule for support access",
      description:
        "Owners, signed in as a person. `owner_approves` (the default), `standing_configuration` with `standingMonths` (1 to 12: requests " +
        "for `configuration` approved at once until then), or `off` (requests refused; every open request and grant ends now). On a session " +
        "in the cookie, opening it wider (standing, or on again after off) is confirmed again.",
      auth: "admin", body: SupportPolicyInput, response: { status: 200, schema: SupportOverview.shape.policy },
    },
    async (c, { body }) => {
      await openFor(c.get("actor").tenantId);
      const a = ownerInPerson(c);
      const { policy } = await sql.begin(async (tx) => {
        const before = await policyOf(tx, a.tenantId);
        const widens = body.mode === "standing_configuration" || (before.mode === "off" && body.mode !== "off");
        if (widens) await c.get("confirm")?.("support.policy", tx);
        const r = await setPolicy(tx, a.tenantId, body, { kind: "owner", id: a.id, name: who(a) });
        const changes = { mode: r.policy.mode, standingUntil: r.policy.standingUntil, before: before.mode, ended: r.ended.map((g) => g.id) };
        c.set("auditChanges", changes);
        await copyToPlatformLog(tx, entryFor(c, a, { action: "support.update", status: 200, target: { type: "support", id: null }, changes }));
        return r;
      });
      return c.json(policy);
    });

  // ------------------------------------------------------------------ inside a support session

  route(app, {
      method: "get", path: "/v1/admin/me/support-session", tag: A, summary: "This support session (for the console's banner)",
      description: "Inside a support session only (404 otherwise).", auth: "admin", response: { status: 200, schema: SupportSessionInfo },
    },
    async (c) => {
      await openFor(c.get("actor").tenantId);
      const info = await sessionInfo(sql, c.get("actor"));
      if (!info) throw notFound("support session");
      return c.json(info);
    });
}

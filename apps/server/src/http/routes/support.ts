/**
 * Support access (SUPPORT_ACCESS, off by default; protocol: support.ts). Off, every route here answers 404 and support
 * sessions are refused.
 *
 * - The provider's side (`/v1/platform`, permission `platform:support`, a named operator on a session in Authorization,
 *   never a key or the token): ask, withdraw, ask for more time, enter, end, and the list over every customer. Asking,
 *   more time and entering are confirmed with the operator's code. Each step is in the platform log and in the
 *   customer's audit log; the owners get an e-mail when a request waits, when the standing rule approves one, when more
 *   time is asked and when an operator enters.
 * - The customer's side (`/v1/admin/support`, owners and admins): the page «What the provider can see and when», the
 *   history, approving and denying (owners, in person: a key never decides), revoking (owners and admins), the rule
 *   (owners, in person). A support session never reaches any of these but its own two routes (scopes.ts).
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  ErrorCode,
  SupportApprovalInput,
  SupportExtensionInput,
  SupportGrant,
  SupportGrantList,
  SupportGrantQuery,
  SupportOverview,
  SupportPolicyInput,
  SupportRequestInput,
  SupportSessionInfo,
  SupportSessionStarted,
  SUPPORT_SESSION_PREFIX,
} from "@m-ai-a/protocol";
import type { Actor } from "../../auth/permissions.js";
import { recordAudit } from "../../lib/audit.js";
import { ApiError, forbidden, notFound } from "../../lib/errors.js";
import { readVendor } from "../../lib/vendor.js";
import { onOperatorEnded, registerAdminBearer } from "../../platform/hooks.js";
import { recordPlatformLog } from "../../platform/log.js";
import { listOperatorsForCustomers, platformTenantId } from "../../platform/operators.js";
import {
  askExtension,
  cancel,
  decide,
  endOperatorSupport,
  enterable,
  finish,
  getGrant,
  listGrants,
  policyOf,
  requestGrant,
  revoke,
  setPolicy,
  statusOf,
  toGrant,
  type GrantRow,
  type SupportRules,
} from "../../support/grants.js";
import { mailOwners, type SupportMailKind } from "../../support/mail.js";
import { scopeRoutes } from "../../support/scopes.js";
import { authenticateSupport, closeSession, openSession, sessionInfo } from "../../support/session.js";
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

/** A grant ended with its operator (removed, disabled, no longer holding support access): the customer's log says so. */
const logEnded = (tx: Parameters<typeof recordAudit>[0], g: GrantRow) =>
  recordAudit(tx, {
    tenant_id: g.tenant_id, actor_type: "system", actor_id: null, actor_name: null, action: "support.end", method: "POST", route: "/v1/platform/operators",
    target_type: "support", target_id: g.id, status: 200, ip: null, user_agent: null, request_id: null, trace_id: null,
    changes: { operator: g.operator_name, endReason: g.end_reason },
  } as never);

let hooked = false;
/**
 * Once per process: support sessions in Authorization on /v1/admin (never the cookie), and the end of an operator's
 * grants and sessions in the same transaction as the operator's removal, disabling or demotion. Both read only what
 * they are given (the server's services, the caller's transaction).
 */
function hookOnce(): void {
  if (hooked) return;
  hooked = true;
  registerAdminBearer(SUPPORT_SESSION_PREFIX, (s, token) => authenticateSupport(s.sql, token, s.cfg, s.cfg.SUPPORT_ACCESS));
  onOperatorEnded(async (tx, operatorId) => {
    for (const g of await endOperatorSupport(tx, operatorId)) await logEnded(tx, g);
  });
}

export function supportRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const rules: SupportRules = cfg;
  const on = () => {
    if (!cfg.SUPPORT_ACCESS) throw gone();
  };
  hookOnce();

  const provider = async () => (await readVendor(sql)).vendor.legalName;
  const mail = (kind: SupportMailKind, g: GrantRow) => {
    void provider()
      .then((p) => mailOwners(s, kind, g, p))
      .catch((err: unknown) => s.log.warn({ err: (err as Error).message?.slice(0, 200) }, "support access: the owners' e-mail could not be prepared"));
  };


  // ------------------------------------------------------------------ the provider's side

  /** The named operator calling, on a session in Authorization: keys, the token and cookie sessions are refused here. */
  const operatorOf = (c: Context<AppEnv>, bearerOnly = false) => {
    const op = c.get("operator");
    if (!op || op.kind !== "operator" || !op.id) throw forbidden("support access is for a named operator, never a key or the shared token", { reason: "operator_required" });
    if (bearerOnly && op.session?.kind !== "bearer") {
      throw forbidden("enter a customer's console from a session in Authorization (the console's preview bridge)", { reason: "bearer_required" });
    }
    return { id: op.id, name: op.name ?? op.email ?? op.id, session: op.session };
  };

  const platformLog = (tx: Parameters<typeof recordPlatformLog>[0], c: Context<AppEnv>, g: GrantRow, action: string, status: number, changes: unknown = null) =>
    recordPlatformLog(tx, c, { action, status, tenantId: g.tenant_id, target: { type: "support", id: g.id }, changes });

  route(app, {
      method: "get", path: "/v1/platform/support-grants", tag: P, summary: "Support grants over every customer (newest first)",
      auth: "platform", permission: "platform:support", query: SupportGrantQuery.extend({ tenantId: z.string().max(64).optional() }),
      response: { status: 200, schema: SupportGrantList },
    },
    async (c, { query }) => {
      on();
      operatorOf(c);
      const page = await listGrants(sql, query);
      return c.json({ items: page.items.map(toGrant), nextCursor: page.nextCursor });
    });

  route(app, { method: "get", path: "/v1/platform/support-grants/{id}", tag: P, summary: "One support grant", auth: "platform", permission: "platform:support", response: { status: 200, schema: SupportGrant } },
    async (c) => {
      on();
      operatorOf(c);
      const g = await getGrant(sql, param(c, "id"));
      if (!g) throw notFound("support grant");
      return c.json(toGrant(g));
    });

  route(app, {
      method: "post", path: "/v1/platform/tenants/{id}/support-grants", confirm: { action: "platform.support", when: "always" }, tag: P,
      summary: "Ask a customer for support access",
      description:
        "A named operator asks, with a reason and (optionally) a ticket; `scope` `configuration` by default, `sites` every site by default, " +
        "`hours` SUPPORT_GRANT_HOURS by default and at most. The customer's owners get an e-mail and decide in their console; a request " +
        "nobody answers ends after SUPPORT_REQUEST_HOURS. Under the customer's standing rule a `configuration` request is approved at once. " +
        "Refused: `403 support_off` (the customer turned support access off), `409 support_pending` (a request of yours waits there), " +
        "`409 tenant_suspended`. " + SCOPES_TEXT,
      auth: "platform", permission: "platform:support", body: SupportRequestInput, response: { status: 201, schema: SupportGrant },
    },
    async (c, { body }) => {
      on();
      const op = operatorOf(c);
      const platformId = await platformTenantId(sql);
      const g = await sql.begin(async (tx) => {
        const row = await requestGrant(tx, rules, { tenantId: param(c, "id"), operator: { id: op.id, name: op.name }, input: body, platformTenantId: platformId });
        await platformLog(tx, c, row, "support.request", 201, { scope: row.scope, sites: row.sites, hours: row.hours, reason: row.reason, ticket: row.ticket });
        if (row.standing) await platformLog(tx, c, row, "support.approve", 201, { standing: true, scope: row.scope, sites: row.sites, hours: row.hours });
        return row;
      });
      mail(g.standing ? "standing" : "requested", g);
      return c.json(toGrant(g), 201);
    });

  route(app, {
      method: "post", path: "/v1/platform/support-grants/{id}/cancel", tag: P, summary: "Withdraw a support request still waiting",
      auth: "platform", permission: "platform:support", response: { status: 200, schema: SupportGrant },
    },
    async (c) => {
      on();
      const op = operatorOf(c);
      const g = await sql.begin(async (tx) => {
        const row = await cancel(tx, { grantId: param(c, "id"), operatorId: op.id });
        await platformLog(tx, c, row, "support.cancel", 200);
        return row;
      });
      return c.json(toGrant(g));
    });

  route(app, {
      method: "post", path: "/v1/platform/support-grants/{id}/extension", confirm: { action: "platform.support", when: "always" }, tag: P,
      summary: "Ask the customer's owners for more time",
      description: "At most SUPPORT_GRANT_HOURS at a time and SUPPORT_GRANT_MAX_HOURS in all; an owner approves or denies it. `409 extension_pending`, `409 not_active`.",
      auth: "platform", permission: "platform:support", body: SupportExtensionInput, response: { status: 200, schema: SupportGrant },
    },
    async (c, { body }) => {
      on();
      const op = operatorOf(c);
      const g = await sql.begin(async (tx) => {
        const row = await askExtension(tx, rules, { grantId: param(c, "id"), operatorId: op.id, hours: body.hours, reason: body.reason });
        await platformLog(tx, c, row, "support.extension-request", 200, { hours: body.hours, reason: body.reason });
        return row;
      });
      mail("extension", g);
      return c.json(toGrant(g));
    });

  route(app, {
      method: "post", path: "/v1/platform/support-grants/{id}/end", tag: P, summary: "End an active support grant (finished)",
      description: "Its support sessions end with it.", auth: "platform", permission: "platform:support", response: { status: 200, schema: SupportGrant },
    },
    async (c) => {
      on();
      const op = operatorOf(c);
      const g = await sql.begin(async (tx) => {
        const row = await finish(tx, { grantId: param(c, "id"), operatorId: op.id });
        await platformLog(tx, c, row, "support.end", 200);
        return row;
      });
      return c.json(toGrant(g));
    });

  route(app, {
      method: "post", path: "/v1/platform/support-grants/{id}/enter", confirm: { action: "platform.support", when: "always" }, tag: P,
      summary: "Enter the customer's console with an active grant",
      description:
        "Opens a support session: a bearer token (`ga_sp_…`, shown once) for the customer's `/v1/admin`, within the grant's scope, until the " +
        "grant ends or your own session does, whichever is first. Only the grant's own operator, from a session in Authorization. Leave with " +
        "POST /v1/admin/support/{id}/leave (or /v1/admin/logout) inside the session. " + SCOPES_TEXT,
      auth: "platform", permission: "platform:support", response: { status: 201, schema: SupportSessionStarted },
    },
    async (c) => {
      on();
      const op = operatorOf(c, true);
      const meta = { ip: c.get("clientAddress") ?? null, userAgent: c.req.header("user-agent") ?? null };
      const { grant, opened } = await sql.begin(async (tx) => {
        const g = await enterable(tx, rules, { grantId: param(c, "id"), operatorId: op.id });
        const session = await openSession(tx, g, op.session!.tokenHash, meta);
        await platformLog(tx, c, g, "support.enter", 201, { session: session.id, scope: g.scope, sites: g.sites, until: session.expiresAt.toISOString() });
        return { grant: g, opened: session };
      });
      mail("started", grant);
      return c.json({ token: opened.token, expiresAt: opened.expiresAt.toISOString(), grant: toGrant((await getGrant(sql, grant.id))!) }, 201);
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
  /** What the audit trail records for an owner's step (the route's body alone does not say which grant or what changed). */
  const audited = (c: Context<AppEnv>, g: GrantRow, extra: Record<string, unknown>) =>
    c.set("auditChanges", { grant: g.id, operator: g.operator_name, status: statusOf(g), scope: g.scope, sites: g.sites, hours: g.hours, expiresAt: g.expires_at?.toISOString() ?? null, ...extra });

  route(app, {
      method: "get", path: "/v1/admin/support", tag: A, summary: "What the provider can see and when",
      description:
        "Owners and admins. The customer's rule, the requests waiting, the grants active, the provider's operators who may ask (names and " +
        "roles) and who the provider is. The history is GET /v1/admin/support/grants. " + SCOPES_TEXT,
      auth: "admin", response: { status: 200, schema: SupportOverview },
    },
    async (c) => {
      on();
      const a = manager(c);
      const [policy, pending, active, operators, vendor] = await Promise.all([
        policyOf(sql, a.tenantId),
        listGrants(sql, { tenantId: a.tenantId, status: "requested", limit: 100 }),
        listGrants(sql, { tenantId: a.tenantId, status: "active", limit: 100 }),
        listOperatorsForCustomers(sql),
        readVendor(sql),
      ]);
      const v = vendor.vendor;
      return c.json({
        policy,
        rules: { grantHours: cfg.SUPPORT_GRANT_HOURS, maxHours: cfg.SUPPORT_GRANT_MAX_HOURS, requestHours: cfg.SUPPORT_REQUEST_HOURS, whenSuspended: cfg.SUPPORT_WHEN_SUSPENDED },
        pending: pending.items.map(toGrant),
        active: active.items.map(toGrant),
        operators,
        provider: { legalName: v.legalName, hostingProvider: v.hostingProvider, hostingCountry: v.hostingCountry, privacyContact: v.privacyContact, securityContact: v.securityContact },
      });
    });

  route(app, {
      method: "get", path: "/v1/admin/support/grants", tag: A, summary: "Support grants of this organization (newest first)",
      description: "Owners and admins: every request and grant, with its reason, scope, times and people.",
      auth: "admin", query: SupportGrantQuery, response: { status: 200, schema: SupportGrantList },
    },
    async (c, { query }) => {
      on();
      const a = manager(c);
      const page = await listGrants(sql, { ...query, tenantId: a.tenantId });
      return c.json({ items: page.items.map(toGrant), nextCursor: page.nextCursor });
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
      on();
      const a = ownerInPerson(c);
      const d = await sql.begin((tx) => decide(tx, rules, { tenantId: a.tenantId, grantId: param(c, "id"), by: { id: a.id, name: who(a) }, decision: "approve", input: body }));
      audited(c, d.grant, { decided: d.what });
      return c.json(toGrant(d.grant));
    });

  route(app, {
      method: "post", path: "/v1/admin/support/{id}/deny", tag: A, summary: "Deny a support request, or more time",
      description: "Owners, signed in as a person. `409 nothing_pending` when nothing waits.",
      auth: "admin", response: { status: 200, schema: SupportGrant },
    },
    async (c) => {
      on();
      const a = ownerInPerson(c);
      const d = await sql.begin((tx) => decide(tx, rules, { tenantId: a.tenantId, grantId: param(c, "id"), by: { id: a.id, name: who(a) }, decision: "deny", input: {} }));
      audited(c, d.grant, { decided: d.what });
      return c.json(toGrant(d.grant));
    });

  route(app, {
      method: "post", path: "/v1/admin/support/{id}/revoke", tag: A, summary: "Revoke an active support grant now",
      description: "Owners and admins. Its support sessions end at once (their next request is refused). `409 not_active`.",
      auth: "admin", response: { status: 200, schema: SupportGrant },
    },
    async (c) => {
      on();
      const a = manager(c);
      const g = await sql.begin((tx) => revoke(tx, { tenantId: a.tenantId, grantId: param(c, "id"), by: { kind: "owner", id: a.id, name: who(a) } }));
      audited(c, g, {});
      return c.json(toGrant(g));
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
      on();
      const a = ownerInPerson(c);
      const { policy, ended } = await sql.begin(async (tx) => {
        const before = await policyOf(tx, a.tenantId);
        const widens = body.mode === "standing_configuration" || (before.mode === "off" && body.mode !== "off");
        if (widens) await c.get("confirm")?.("support.policy", tx);
        return setPolicy(tx, a.tenantId, body, { kind: "owner", id: a.id, name: who(a) });
      });
      c.set("auditChanges", { mode: policy.mode, standingUntil: policy.standingUntil, ended: ended.map((g) => g.id) });
      return c.json(policy);
    });

  // ------------------------------------------------------------------ inside a support session

  route(app, {
      method: "get", path: "/v1/admin/support/session", tag: A, summary: "This support session (for the console's banner)",
      description: "Inside a support session only (404 otherwise).", auth: "admin", response: { status: 200, schema: SupportSessionInfo },
    },
    async (c) => {
      on();
      const info = await sessionInfo(sql, c.get("actor"));
      if (!info) throw notFound("support session");
      return c.json(info);
    });

  route(app, {
      method: "post", path: "/v1/admin/support/{id}/leave", tag: A, summary: "Leave this support session",
      description: "Inside a support session on grant `id` only (404 otherwise). The grant stays until it ends; the operator may enter again.",
      auth: "admin", response: { status: 204 },
    },
    async (c) => {
      on();
      const a = c.get("actor");
      if (a.type !== "support" || a.grantId !== param(c, "id") || !a.supportSessionId) throw notFound("support session");
      await closeSession(sql, a.supportSessionId);
      return c.body(null, 204);
    });
}

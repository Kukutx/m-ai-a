/**
 * An organization's lifecycle through the platform API (1.0.55): its deletion scheduled days ahead with the name typed
 * again, cancellable until then; the recovery of access when no owner can sign in; its daily token ceiling; and, for
 * the organization's own people, the recoveries in progress (to cancel one) and the ceiling the provider set.
 * Suspension (with its reason) is written with PATCH /v1/platform/tenants/{id} (platform.ts). The platform
 * organization is never one of these customers: it answers 404, as in platform.ts.
 */
import type { Context, Hono } from "hono";
import { PlatformTenant, RecoveryInput, RecoveryList, Recovery, TenantDeletionInput, TokenCeilingView } from "@m-ai-a/protocol";
import { inBackground } from "../../lib/background.js";
import { badRequest, conflictBecause, forbidden, notFound } from "../../lib/errors.js";
import { organizationForPeople } from "../../lib/firstRunOrganization.js";
import { trySend } from "../../lib/mail.js";
import { activeTraceIds } from "../../lib/telemetry.js";
import { recordPlatformLog, writePlatformEntry } from "../../platform/log.js";
import { lifecycleMailText, type LifecycleMail } from "../../platform/lifecycleMail.js";
import { approveRecovery, cancelRecovery, getRecovery, listRecoveries, startRecovery, toRecovery, type Acting, type RecoveryRow } from "../../platform/recovery.js";
import { cancelDeletion, getTenant, scheduleDeletion, toPlatformTenant, updateTenant } from "../../platform/tenants.js";
import { actorName, param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const T = "Platform: tenants";
const R = "Platform: recovery";

/** The enabled owners' addresses of an organization. */
export async function ownerAddresses(sql: Services["sql"], tenantId: string): Promise<string[]> {
  const rows = await sql<{ email: string }[]>`
    SELECT email FROM console_users WHERE tenant_id = ${tenantId} AND role = 'owner' AND NOT disabled ORDER BY lower(email)`;
  return rows.map((r) => r.email);
}

/** E-mails each owner, after the answer; a failure is logged and counted, never thrown. */
export function mailOwners(s: Services, tenantId: string, m: LifecycleMail): void {
  if (!s.mailer.configured) return;
  inBackground(s.log, `${m.kind} notice`, async () => {
    // What is deleted keeps its own name: the console's would read as if the whole service were.
    const own = m.kind === "deletion-scheduled" || m.kind === "deletion-cancelled";
    const text = lifecycleMailText(own ? m : { ...m, organisation: await organizationForPeople(s.sql, { id: tenantId, name: m.organisation }) });
    for (const to of await ownerAddresses(s.sql, tenantId)) await trySend(s.mailer, s.log, m.kind, { to, ...text });
  });
}

/** Who calls the platform API: a named operator, a platform key or the shared token (platformAuth). */
export function acting(c: Context<AppEnv>): Acting {
  const op = c.get("operator");
  return { kind: op.kind, id: op.id, name: op.name };
}

/** A customer organization, never the platform organization. */
async function customerTenant(sql: Services["sql"], id: string) {
  const t = await getTenant(sql, id);
  return t && t.kind !== "platform" ? t : null;
}

const consoleUrl = (s: Services) => `${s.cfg.PUBLIC_BASE_URL.replace(/\/+$/, "")}/admin/`;

const RECOVERY_REFUSALS: Record<string, () => Error> = {
  not_found: () => notFound("tenant"),
  passwords_off: () => conflictBecause("this organization does not allow passwords: it is recovered through its single sign-on", "passwords_off"),
  not_on_record: () =>
    badRequest("the address is not an owner of this organization: send it as a new address (newAddress) with the organization's written request", { reason: "not_on_record" }),
  user_disabled: () => conflictBecause("this owner is disabled: the organization's people enable them, or ask for a new address", "user_disabled"),
  address_on_record: () => conflictBecause("this address is already a person of this organization: recover it as an address on record", "address_on_record"),
  recovery_open: () => conflictBecause("a recovery of this organization is already open: cancel it first", "recovery_open"),
  operator_required: () =>
    forbidden("a recovery to a new address is started by a named operator, signed in with their authenticator app, and approved by another", { reason: "operator_required" }),
};

export function platformLifecycleRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;

  route(app, {
      method: "delete", path: "/v1/platform/tenants/{id}", confirm: { action: "platform.tenant-delete", when: "always" }, tag: T,
      summary: "Schedule a tenant's deletion",
      description:
        `Schedules the deletion of a suspended tenant and everything it owns for TENANT_DELETION_DAYS (default 7) days later; until then ` +
        "`DELETE /v1/platform/tenants/{id}/deletion` cancels it, and the tenant cannot be reactivated. `confirmName` is the tenant's name exactly as it " +
        "is (400, `reason: name_mismatch`); `reason` is kept with the schedule. 409 `tenant_active` when it is not suspended, `deletion_scheduled` when " +
        "one is already scheduled. Its owners are e-mailed; the schedule is written to the tenant's audit log and to the platform log, and the deletion " +
        "itself to the platform log, which outlives the tenant. Only a named operator schedules one, with a code of their authenticator app: the " +
        "shared token and platform keys never hold `platform:tenants.delete`. Before 1.0.55 this call deleted at once and took no body.",
      auth: "platform", permission: "platform:tenants.delete", body: TenantDeletionInput, response: { status: 202, schema: PlatformTenant },
    },
    async (c, { body }) => {
      const id = param(c, "id");
      const by = acting(c);
      const r = await scheduleDeletion(sql, id, { confirmName: body.confirmName, reason: body.reason, requestedBy: by.name, days: cfg.TENANT_DELETION_DAYS }, (tx, t) =>
        recordPlatformLog(tx, c, { action: "tenant.deletion-schedule", status: 202, tenantId: id, changes: { reason: body.reason, scheduledFor: t.deletion_scheduled_for?.toISOString() ?? null } }),
      );
      if (r === "not_found") throw notFound("tenant");
      if (r === "active") throw conflictBecause("suspend the tenant before deleting it", "tenant_active");
      if (r === "name_mismatch") throw badRequest("type the tenant's name exactly as it is", { reason: "name_mismatch" });
      if (r === "already_scheduled") throw conflictBecause("this tenant's deletion is already scheduled", "deletion_scheduled");
      s.log.warn({ tenant: id, at: r.deletion_scheduled_for }, "platform: tenant deletion scheduled");
      mailOwners(s, id, { kind: "deletion-scheduled", organisation: r.name, at: r.deletion_scheduled_for!, reason: body.reason });
      return c.json(toPlatformTenant(r), 202);
    });

  route(app, {
      method: "delete", path: "/v1/platform/tenants/{id}/deletion", tag: T, summary: "Cancel a tenant's scheduled deletion",
      description: "The tenant stays suspended. 409 `no_deletion` when none is scheduled. Its owners are e-mailed; written to both logs.",
      auth: "platform", permission: "platform:tenants.write", response: { status: 200, schema: PlatformTenant },
    },
    async (c) => {
      const id = param(c, "id");
      const r = await cancelDeletion(sql, id, (tx, _t, was) =>
        recordPlatformLog(tx, c, { action: "tenant.deletion-cancel", status: 200, tenantId: id, changes: { scheduledFor: was.toISOString(), by: acting(c).name } }),
      );
      if (r === "not_found") throw notFound("tenant");
      if (r === null) throw conflictBecause("no deletion is scheduled for this tenant", "no_deletion");
      s.log.info({ tenant: id }, "platform: tenant deletion cancelled");
      mailOwners(s, id, { kind: "deletion-cancelled", organisation: r.name });
      return c.json(toPlatformTenant(r));
    });

  route(app, {
      method: "get", path: "/v1/platform/tenants/{id}/recoveries", tag: R, summary: "A tenant's recoveries of access", auth: "platform",
      permission: "platform:recovery", response: { status: 200, schema: RecoveryList },
    },
    async (c) => {
      const t = await customerTenant(sql, param(c, "id"));
      if (!t) throw notFound("tenant");
      return c.json({ items: (await listRecoveries(sql, t.id)).map(toRecovery) });
    });

  route(app, {
      method: "post", path: "/v1/platform/tenants/{id}/recoveries", confirm: { action: "platform.recovery", when: "always" }, tag: R,
      summary: "Start a recovery of access",
      description:
        "For an organization whose owners cannot sign in. A set-password link (72 hours) is e-mailed, never returned: to `email`, an owner on record, " +
        "TENANT_RECOVERY_WAIT_HOURS (default 24) hours from now; or, with `newAddress` and the organization's written request, to an address not on " +
        "record, as a new owner, once a second operator approved it (`POST /v1/platform/recoveries/{id}/approve`) and the same wait passed; only a named " +
        "operator starts one to a new address (403 `operator_required` for a platform key or the shared token). Every owner " +
        "is e-mailed at once and may cancel it in the console until then. One open recovery per tenant (409 `recovery_open`). Needs e-mail on the " +
        "server (409 `mail_off`) and passwords allowed in the organization (409 `passwords_off`). A person's second factor is not reset here.",
      auth: "platform", permission: "platform:recovery", body: RecoveryInput, response: { status: 201, schema: Recovery },
    },
    async (c, { body }) => {
      const id = param(c, "id");
      if (!s.mailer.configured) throw conflictBecause("recovery sends its link by e-mail: set up e-mail on this server first (SMTP_URL, MAIL_FROM)", "mail_off");
      const by = acting(c);
      const r = await startRecovery(sql, id, body, by, cfg.TENANT_RECOVERY_WAIT_HOURS, (tx, row) =>
        recordPlatformLog(tx, c, { action: "tenant.recovery-start", status: 201, tenantId: id, target: { type: "recovery", id: row.id }, changes: recoveryChanges(row) }),
      );
      if (typeof r === "string") throw RECOVERY_REFUSALS[r]!();
      const t = (await getTenant(sql, id))!;
      mailOwners(s, id, {
        kind: "recovery-started", organisation: t.name, by: by.name, email: r.email, newAddress: r.new_address, sendAfter: r.send_after,
        reason: r.reason, ticket: r.ticket, consoleUrl: consoleUrl(s),
      });
      return c.json(toRecovery(r), 201);
    });

  route(app, {
      method: "post", path: "/v1/platform/recoveries/{id}/approve", confirm: { action: "platform.recovery", when: "always" }, tag: R,
      summary: "Approve a recovery to a new address (a second operator)",
      description:
        "Only a named operator other than the one who started it (403 `second_operator_required`; a platform key or the shared token never approves). " +
        "The wait starts now. 409 `not_awaiting` when it is not waiting for an approval.",
      auth: "platform", permission: "platform:recovery", response: { status: 200, schema: Recovery },
    },
    async (c) => {
      const before = await getRecovery(sql, param(c, "id"));
      if (!before) throw notFound("recovery");
      const by = acting(c);
      const r = await approveRecovery(sql, before.id, by, cfg.TENANT_RECOVERY_WAIT_HOURS, (tx, row) =>
        recordPlatformLog(tx, c, { action: "tenant.recovery-approve", status: 200, tenantId: row.tenant_id, target: { type: "recovery", id: row.id }, changes: { sendAfter: row.send_after?.toISOString() ?? null, by: by.name } }),
      );
      if (r === "not_found") throw notFound("recovery");
      if (r === "not_awaiting") throw conflictBecause("this recovery is not waiting for an approval", "not_awaiting");
      if (r === "second_operator_required") throw forbidden("a second operator, other than the one who started it, approves a recovery to a new address", { reason: "second_operator_required" });
      const t = await getTenant(sql, r.tenant_id);
      if (t) mailOwners(s, r.tenant_id, { kind: "recovery-approved", organisation: t.name, by: by.name, email: r.email, sendAfter: r.send_after! });
      return c.json(toRecovery(r));
    });

  route(app, {
      method: "post", path: "/v1/platform/recoveries/{id}/cancel", tag: R, summary: "Cancel a recovery of access",
      description: "409 `not_open` once its link was sent or it was cancelled.",
      auth: "platform", permission: "platform:recovery", response: { status: 200, schema: Recovery },
    },
    async (c) => {
      const by = acting(c);
      const r = await cancelRecovery(sql, param(c, "id"), by.name, {
        onCancelled: (tx, row) => recordPlatformLog(tx, c, { action: "tenant.recovery-cancel", status: 200, tenantId: row.tenant_id, target: { type: "recovery", id: row.id }, changes: { by: by.name } }),
      });
      if (r === "not_found") throw notFound("recovery");
      if (r === "not_open") throw conflictBecause("this recovery is no longer open", "not_open");
      const t = await getTenant(sql, r.tenant_id);
      if (t) mailOwners(s, r.tenant_id, { kind: "recovery-cancelled", organisation: t.name, by: by.name, email: r.email });
      return c.json(toRecovery(r));
    });

  route(app, {
      method: "put", path: "/v1/platform/tenants/{id}/token-ceiling", tag: T, summary: "Set a tenant's daily token ceiling",
      description:
        "Model tokens per UTC day for the whole organization, every site together, counted as a site's daily token budget counts them " +
        "(`null` removes it; off by default). A soft ceiling: each answer checks it as it starts, so answers already running may go a little " +
        "past it. The organization's people see it (GET /v1/admin/usage/ceiling). Written to both logs (`tenant.token-ceiling`).",
      auth: "platform", permission: "platform:limits.write", body: TokenCeilingView, response: { status: 200, schema: PlatformTenant },
    },
    async (c, { body }) => {
      const before = await customerTenant(sql, param(c, "id"));
      if (!before) throw notFound("tenant");
      const t = (await updateTenant(sql, before.id, { dailyTokenCeiling: body.dailyTokenCeiling }))!;
      await recordPlatformLog(sql, c, { action: "tenant.token-ceiling", status: 200, tenantId: t.id, changes: { dailyTokenCeiling: body.dailyTokenCeiling, was: before.daily_token_ceiling } });
      return c.json(toPlatformTenant(t));
    });

  // The organization's own people: the recoveries the provider started, to cancel one, and the provider's ceiling.
  const A = "Admin: settings";
  route(app, {
      method: "get", path: "/v1/admin/settings/recoveries", tag: A, summary: "Recoveries of access the provider started",
      description: "Newest first. An owner or admin cancels an open one (`waiting` or `awaiting_approval`) until its link is sent.",
      auth: "admin", response: { status: 200, schema: RecoveryList },
    },
    async (c) => c.json({ items: (await listRecoveries(sql, c.get("tenantId"))).map(toRecovery) }));

  route(app, {
      method: "post", path: "/v1/admin/settings/recoveries/{id}/cancel", tag: A, summary: "Cancel a recovery of access",
      description: "409 `not_open` once its link was sent or it was cancelled. The provider's operators are e-mailed nothing: the platform log shows it.",
      auth: "admin", response: { status: 200, schema: Recovery },
    },
    async (c) => {
      const tenantId = c.get("tenantId");
      const actor = c.get("actor");
      const who = actorName(c) ?? "an administrator";
      const ids = activeTraceIds();
      const r = await cancelRecovery(sql, param(c, "id"), who, {
        tenantId,
        // The organization's own log gets the admin API's entry (recoveries.cancel); the platform log gets this one,
        // named after the organization's person who cancelled.
        onCancelled: (tx, row) =>
          writePlatformEntry(tx, {
            aboutTenantId: tenantId,
            actor_type: actor.type,
            actor_id: actor.id,
            actor_name: actor.type === "user" ? (actor.email ?? actor.name) : actor.name,
            action: "tenant.recovery-cancel",
            method: c.req.method,
            route: "/v1/admin/settings/recoveries/{id}/cancel",
            target_type: "recovery",
            target_id: row.id,
            status: 200,
            ip: c.get("clientAddress") ?? null,
            user_agent: c.req.header("user-agent")?.slice(0, 300) ?? null,
            request_id: c.get("requestId") ?? null,
            trace_id: "trace_id" in ids ? ids.trace_id : null,
            changes: { by: who },
            support_grant_id: actor.grantId ?? null,
          }),
      });
      if (r === "not_found") throw notFound("recovery");
      if (r === "not_open") throw conflictBecause("this recovery is no longer open", "not_open");
      const t = await getTenant(sql, tenantId);
      if (t) mailOwners(s, tenantId, { kind: "recovery-cancelled", organisation: t.name, by: who, email: r.email });
      return c.json(toRecovery(r));
    });

  route(app, {
      method: "get", path: "/v1/admin/usage/ceiling", tag: "Admin: usage", summary: "The daily token ceiling the provider set",
      description: "Tokens per UTC day for the whole organization, every site together, set by the provider (`null`: none). People limited to some sites get 403 `site_scope`.",
      auth: "admin", response: { status: 200, schema: TokenCeilingView },
    },
    async (c) => {
      const [t] = await sql<{ daily_token_ceiling: number | null }[]>`SELECT daily_token_ceiling FROM tenants WHERE id = ${c.get("tenantId")}`;
      return c.json({ dailyTokenCeiling: t?.daily_token_ceiling ?? null } satisfies TokenCeilingView);
    });
}

/** What a recovery's entries record: never a link. */
const recoveryChanges = (r: RecoveryRow) => ({
  email: r.email,
  newAddress: r.new_address,
  writtenRequest: r.written_request,
  reason: r.reason,
  ticket: r.ticket,
  sendAfter: r.send_after?.toISOString() ?? null,
});

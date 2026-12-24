/**
 * Support grants: the rows, their lifecycle and the customer's rule (SUPPORT_ACCESS; protocol: support.ts).
 *
 * Every change of a grant takes its row with FOR UPDATE first, then checks its state as it is under that lock: two
 * owners deciding at once, a revocation while the operator enters, an extension while it is revoked, each goes one
 * after the other, and the later one sees what the earlier did. Opening a support session takes the same lock, so a
 * session is never opened on a grant revoked or ended meanwhile; every request of a session reads the grant again
 * (session.ts), so one opened just before is refused at its next request.
 * Times are the database's (now()), never this process's clock.
 */
import type {
  SupportApprovalInput,
  SupportApprovedBy,
  SupportEnterInput,
  SupportGrant,
  SupportGrantStatus,
  SupportManagement,
  SupportPolicy,
  SupportPolicyInput,
  SupportRequestInput,
  SupportScope,
} from "@m-ai-a/protocol";
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { badRequest, conflictBecause, forbidden, notFound } from "../lib/errors.js";
import { ulid } from "../lib/ids.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type SupportRules = Pick<Config, "SUPPORT_GRANT_HOURS" | "SUPPORT_GRANT_MAX_HOURS" | "SUPPORT_REQUEST_HOURS" | "SUPPORT_WHEN_SUSPENDED" | "SUPPORT_IDLE_MINUTES">;

/** The rules as they hold: SUPPORT_GRANT_MAX_HOURS is the longest a grant lasts in all, so its first hours are never more. */
export const supportRules = (cfg: SupportRules): SupportRules => ({
  SUPPORT_GRANT_HOURS: Math.min(cfg.SUPPORT_GRANT_HOURS, cfg.SUPPORT_GRANT_MAX_HOURS),
  SUPPORT_GRANT_MAX_HOURS: cfg.SUPPORT_GRANT_MAX_HOURS,
  SUPPORT_REQUEST_HOURS: cfg.SUPPORT_REQUEST_HOURS,
  SUPPORT_WHEN_SUSPENDED: cfg.SUPPORT_WHEN_SUSPENDED,
  SUPPORT_IDLE_MINUTES: cfg.SUPPORT_IDLE_MINUTES,
});

export interface GrantRow {
  id: string;
  tenant_id: string;
  tenant_name: string | null;
  operator_id: string;
  operator_name: string;
  scope: SupportScope;
  sites: string[] | null;
  hours: number;
  requested_scope: SupportScope;
  requested_sites: string[] | null;
  requested_hours: number;
  reason: string;
  ticket: string | null;
  status: "requested" | "approved" | "denied" | "cancelled" | "revoked" | "ended";
  requested_at: Date;
  request_expires_at: Date;
  decided_at: Date | null;
  decided_by_id: string | null;
  decided_by_name: string | null;
  /** Approved by the customer's standing rule only (never by the management). */
  standing: boolean;
  /**
   * What approved it: `{ by: "owner" | "standing" | "management", … }`, null while requested or denied. A management
   * approval also keeps who set the mode and when (`setBy`, `setAt`).
   */
  instruction: Record<string, unknown> | null;
  starts_at: Date | null;
  expires_at: Date | null;
  extension_hours: number | null;
  extension_reason: string | null;
  extension_requested_at: Date | null;
  ended_at: Date | null;
  ended_by_kind: "owner" | "operator" | "system" | null;
  ended_by_id: string | null;
  ended_by_name: string | null;
  end_reason: string | null;
  open_sessions: number;
  db_now: Date;
}

/** Who acts on a grant. */
export interface Party {
  kind: "owner" | "operator" | "system";
  id: string | null;
  name: string | null;
}

const newGrantId = () => `sgr_${ulid()}`;

/** A support session counts as open until its end, and while it has been used within its idle limit (session.ts). */
const SELECT = (tx: Tx) => tx`
  SELECT g.*, t.name AS tenant_name, now() AS db_now,
    (SELECT count(*)::int FROM support_sessions s
     WHERE s.grant_id = g.id AND s.expires_at > now() AND s.last_seen_at > now() - make_interval(mins => s.idle_minutes)) AS open_sessions
  FROM support_grants g JOIN tenants t ON t.id = g.tenant_id`;

/** The status as the API names it: `approved` is `active` until it ends; a request or a grant past its time is `expired`. */
export function statusOf(r: Pick<GrantRow, "status" | "request_expires_at" | "expires_at" | "db_now">): SupportGrantStatus {
  if (r.status === "requested") return r.request_expires_at > r.db_now ? "requested" : "expired";
  if (r.status === "approved") return r.expires_at && r.expires_at > r.db_now ? "active" : "expired";
  return r.status;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

const APPROVALS: readonly string[] = ["owner", "standing", "management"] satisfies SupportApprovedBy[];

/** What approved a grant, from its instruction; null while requested and when denied. */
export function approvedByOf(r: Pick<GrantRow, "instruction">): SupportApprovedBy | null {
  const by = (r.instruction as { by?: unknown } | null)?.by;
  return typeof by === "string" && APPROVALS.includes(by) ? (by as SupportApprovedBy) : null;
}

/** `rules`: a request made under a longer SUPPORT_GRANT_MAX_HOURS shows the hours an approval gives now (decide). */
export function toGrant(r: GrantRow, rules: Pick<SupportRules, "SUPPORT_GRANT_MAX_HOURS">): SupportGrant {
  const status = statusOf(r);
  const approvedBy = approvedByOf(r);
  const instruction = (r.instruction ?? {}) as { setBy?: unknown; setAt?: unknown };
  const expiredBy = status === "expired" ? (r.status === "requested" ? "unanswered" : "expired") : null;
  return {
    id: r.id,
    tenantId: r.tenant_id,
    tenantName: r.tenant_name,
    operator: { id: r.operator_id, name: r.operator_name },
    scope: r.scope,
    sites: r.sites,
    hours: status === "requested" ? Math.min(r.hours, rules.SUPPORT_GRANT_MAX_HOURS) : r.hours,
    reason: r.reason,
    ticket: r.ticket,
    status,
    requestedAt: r.requested_at.toISOString(),
    requestExpiresAt: r.request_expires_at.toISOString(),
    decidedAt: iso(r.decided_at),
    // Only an owner decides in person (decide()); the standing rule and the management leave no person here.
    decidedBy: r.decided_at && (r.decided_by_id || r.decided_by_name) ? { id: r.decided_by_id, name: r.decided_by_name } : null,
    approvedBy,
    standing: approvedBy === "standing",
    management:
      approvedBy === "management"
        ? { setBy: typeof instruction.setBy === "string" ? instruction.setBy : null, setAt: typeof instruction.setAt === "string" ? instruction.setAt : null }
        : null,
    startsAt: iso(r.starts_at),
    expiresAt: iso(r.expires_at),
    endedAt: iso(r.ended_at) ?? (expiredBy ? iso(r.status === "requested" ? r.request_expires_at : r.expires_at) : null),
    endedBy: r.ended_by_kind ? { kind: r.ended_by_kind, id: r.ended_by_id, name: r.ended_by_name } : null,
    endReason: r.end_reason ?? expiredBy,
    extension:
      status === "active" && r.extension_hours !== null && r.extension_requested_at
        ? { hours: r.extension_hours, reason: r.extension_reason ?? "", requestedAt: r.extension_requested_at.toISOString() }
        : null,
    requested: { scope: r.requested_scope, sites: r.requested_sites, hours: r.requested_hours },
    openSessions: status === "active" ? r.open_sessions : 0,
  };
}

// ------------------------------------------------------------------ the customer's rule

interface PolicyRow {
  mode: "owner_approves" | "standing_configuration" | "off";
  standing_until: Date | null;
  updated_at: Date;
  updated_by: string | null;
  db_now: Date;
}

/** The rule in force: a standing approval past its end is `owner_approves` again. No row: `owner_approves`. */
export async function policyOf(tx: Tx, tenantId: string): Promise<SupportPolicy> {
  const [p] = await tx<PolicyRow[]>`SELECT *, now() AS db_now FROM support_policies WHERE tenant_id = ${tenantId}`;
  if (!p) return { mode: "owner_approves", standingUntil: null, updatedAt: null, updatedBy: null };
  const lapsed = p.mode === "standing_configuration" && (!p.standing_until || p.standing_until <= p.db_now);
  return {
    mode: lapsed ? "owner_approves" : p.mode,
    standingUntil: lapsed ? null : iso(p.standing_until),
    updatedAt: p.updated_at.toISOString(),
    updatedBy: p.updated_by,
  };
}

/**
 * Sets the rule. Turning support access off ends every open grant and request of the organization at once (`ended`,
 * `policy_off`) and closes their sessions; the ended grants are returned for the audit log.
 */
export async function setPolicy(tx: Tx, tenantId: string, input: SupportPolicyInput, by: Party): Promise<{ policy: SupportPolicy; ended: GrantRow[] }> {
  await tx`SELECT 1 FROM tenants WHERE id = ${tenantId} FOR NO KEY UPDATE`;
  const until = input.mode === "standing_configuration" ? tx`now() + make_interval(months => ${input.standingMonths!})` : tx`NULL`;
  await tx`
    INSERT INTO support_policies (tenant_id, mode, standing_until, updated_at, updated_by)
    VALUES (${tenantId}, ${input.mode}, ${until}, now(), ${by.name})
    ON CONFLICT (tenant_id) DO UPDATE SET mode = EXCLUDED.mode, standing_until = EXCLUDED.standing_until, updated_at = now(), updated_by = EXCLUDED.updated_by`;
  const ended = input.mode === "off" ? await endOpen(tx, tx`g.tenant_id = ${tenantId}`, by, "policy_off") : [];
  return { policy: await policyOf(tx, tenantId), ended };
}

// ------------------------------------------------------------------ reading

export async function getGrant(tx: Tx, id: string, opts: { tenantId?: string; lock?: boolean } = {}): Promise<GrantRow | null> {
  if (opts.lock) await tx`SELECT 1 FROM support_grants WHERE id = ${id} FOR UPDATE`;
  const [r] = await tx<GrantRow[]>`${SELECT(tx)} WHERE g.id = ${id} ${opts.tenantId ? tx`AND g.tenant_id = ${opts.tenantId}` : tx``}`;
  return r ?? null;
}

const statusFilter = (tx: Tx, status: SupportGrantStatus | undefined) => {
  switch (status) {
    case undefined:
      return tx``;
    case "requested":
      return tx`AND g.status = 'requested' AND g.request_expires_at > now()`;
    case "active":
      return tx`AND g.status = 'approved' AND g.expires_at > now()`;
    case "expired":
      return tx`AND ((g.status = 'requested' AND g.request_expires_at <= now()) OR (g.status = 'approved' AND g.expires_at <= now()))`;
    default:
      return tx`AND g.status = ${status}`;
  }
};

/** Newest first; a customer's own (`tenantId`) or every customer's (the provider's list). */
export async function listGrants(
  tx: Tx,
  q: { tenantId?: string | undefined; status?: SupportGrantStatus | undefined; cursor?: string | undefined; limit: number },
): Promise<{ items: GrantRow[]; nextCursor: string | null }> {
  const rows = await tx<GrantRow[]>`
    ${SELECT(tx)}
    WHERE true
      ${q.tenantId ? tx`AND g.tenant_id = ${q.tenantId}` : tx``}
      ${q.cursor ? tx`AND g.id < ${q.cursor}` : tx``}
      ${statusFilter(tx, q.status)}
    ORDER BY g.id DESC
    LIMIT ${q.limit + 1}`;
  const more = rows.length > q.limit;
  const items = more ? rows.slice(0, q.limit) : rows;
  return { items, nextCursor: more ? items[items.length - 1]!.id : null };
}

// ------------------------------------------------------------------ asking

const SCOPE_WIDTH: Record<SupportScope, number> = { configuration: 0, conversations: 1, write: 1 };
/** `chosen` is the same as `asked` or narrower: anything narrows to `configuration`; conversations and write never cross. */
export const narrows = (asked: SupportScope, chosen: SupportScope): boolean => chosen === asked || SCOPE_WIDTH[chosen] < SCOPE_WIDTH[asked];

async function checkSites(tx: Tx, tenantId: string, sites: string[] | null | undefined): Promise<string[] | null> {
  if (!sites) return null;
  const unique = [...new Set(sites)];
  const found = await tx<{ id: string }[]>`SELECT id FROM widgets WHERE tenant_id = ${tenantId} AND id IN ${tx(unique)}`;
  if (found.length !== unique.length) throw badRequest("a site is not one of this organization's", { reason: "site_unknown" });
  return unique.sort();
}

interface Customer {
  id: string;
  name: string;
  status: string;
  /** Managed by the provider (tenants.management). */
  managed: boolean;
  /** An owner or admin revoked an entry approved by the management: no new one is approved that way for now. */
  paused: boolean;
  management_set_by: string | null;
  management_set_at: Date | null;
}

/** The customer, locked; refused when suspended (unless SUPPORT_WHEN_SUSPENDED), and for the platform organization. */
async function customer(tx: Tx, tenantId: string, rules: SupportRules, platformTenantId: string | null): Promise<Customer> {
  const [t] = await tx<Customer[]>`
    SELECT id, name, status, management = 'managed' AS managed, management_paused_at IS NOT NULL AS paused, management_set_by, management_set_at
    FROM tenants WHERE id = ${tenantId} FOR NO KEY UPDATE`;
  // The platform organization is never a customer of support access.
  if (!t || t.id === platformTenantId) throw notFound("tenant");
  if (t.status !== "active" && !rules.SUPPORT_WHEN_SUSPENDED) throw conflictBecause("support access is refused while the organization is suspended", "tenant_suspended");
  return t;
}

/**
 * A named operator asks. Refused when the customer turned support access off, while the same operator has a request
 * waiting there, and for more hours than SUPPORT_GRANT_HOURS. Approved at once: by the management agreement, for a
 * customer the provider manages (not `conversations`, and not while its owners have it paused); else by the customer's
 * standing rule, for `configuration` (`standing`). The customer's row is locked first, so two requests of one operator
 * at once go one after the other and the second sees the first.
 */
export async function requestGrant(
  tx: Tx,
  rules: SupportRules,
  p: { tenantId: string; operator: { id: string; name: string }; input: SupportRequestInput; platformTenantId: string | null },
): Promise<GrantRow> {
  const t = await customer(tx, p.tenantId, rules, p.platformTenantId);
  const policy = await policyOf(tx, t.id);
  if (policy.mode === "off") throw forbidden("this organization does not allow support access", { reason: "support_off" });
  const hours = p.input.hours ?? rules.SUPPORT_GRANT_HOURS;
  if (hours > rules.SUPPORT_GRANT_HOURS) throw badRequest(`a grant lasts at most ${rules.SUPPORT_GRANT_HOURS} hours at a time`, { reason: "hours_too_many", maximum: rules.SUPPORT_GRANT_HOURS });
  const sites = p.input.scope === "write" ? null : await checkSites(tx, t.id, p.input.sites);
  const [waiting] = await tx<{ id: string }[]>`
    SELECT id FROM support_grants
    WHERE tenant_id = ${t.id} AND operator_id = ${p.operator.id} AND status = 'requested' AND request_expires_at > now()`;
  if (waiting) throw conflictBecause("you already have a request waiting for this organization", "support_pending", { grantId: waiting.id });
  // A customer the provider manages (management agreement, tenants.management) is entered without asking each time,
  // except for its conversations, which still wait for an owner, and while its owners keep it paused (a revoke).
  const byManagement = t.managed && !t.paused && p.input.scope !== "conversations";
  const standing = !byManagement && policy.mode === "standing_configuration" && p.input.scope === "configuration";
  const approved = byManagement || standing;
  const id = newGrantId();
  const instruction = byManagement
    ? tx.json({ by: "management", setBy: t.management_set_by, setAt: iso(t.management_set_at), scope: p.input.scope, sites, hours } as never)
    : standing
      ? tx.json({ by: "standing", scope: "configuration", sites, hours, standingUntil: policy.standingUntil } as never)
      : null;
  await tx`
    INSERT INTO support_grants (id, tenant_id, operator_id, operator_name, scope, sites, hours, requested_scope, requested_sites,
      requested_hours, reason, ticket, status, request_expires_at, decided_at, standing, instruction, starts_at, expires_at)
    VALUES (${id}, ${t.id}, ${p.operator.id}, ${p.operator.name}, ${p.input.scope}, ${sites}, ${hours}, ${p.input.scope}, ${sites},
      ${hours}, ${p.input.reason}, ${p.input.ticket ?? null}, ${approved ? "approved" : "requested"},
      now() + make_interval(hours => ${rules.SUPPORT_REQUEST_HOURS}),
      ${approved ? tx`now()` : null}, ${standing}, ${instruction},
      ${approved ? tx`now()` : null}, ${approved ? tx`now() + make_interval(hours => ${hours})` : null})`;
  return (await getGrant(tx, id))!;
}

// ------------------------------------------------------------------ deciding (owners)

export type Decided = { grant: GrantRow; what: "request" | "extension"; decision: "approve" | "deny" };

/**
 * An owner decides what waits on the grant: the request, or an extension the operator asked for. Approving may narrow
 * (scope, sites, hours), never widen; a request for `conversations` or `write` is approved only when the owner names
 * that scope (`scope_confirm`): the tick the page asks for. A request made for longer than SUPPORT_GRANT_MAX_HOURS allows
 * now is approved for those hours. 409 `nothing_pending` when nothing waits (decided meanwhile,
 * expired, ended).
 */
export async function decide(
  tx: Tx,
  rules: SupportRules,
  p: { tenantId: string; grantId: string; by: { id: string; name: string | null }; decision: "approve" | "deny"; input: SupportApprovalInput },
): Promise<Decided> {
  const g = await getGrant(tx, p.grantId, { tenantId: p.tenantId, lock: true });
  if (!g) throw notFound("support grant");
  const status = statusOf(g);
  const { input } = p;
  if (status === "requested") {
    if (p.decision === "deny") {
      await tx`UPDATE support_grants SET status = 'denied', decided_at = now(), decided_by_id = ${p.by.id}, decided_by_name = ${p.by.name} WHERE id = ${g.id}`;
      return { grant: (await getGrant(tx, g.id))!, what: "request", decision: "deny" };
    }
    if (g.requested_scope !== "configuration" && input.scope === undefined) {
      throw badRequest(`this request asks for «${g.requested_scope}»: name the scope you approve`, { reason: "scope_confirm", scope: g.requested_scope });
    }
    const scope = input.scope ?? g.requested_scope;
    if (!narrows(g.requested_scope, scope)) throw badRequest("an approval can narrow the request, never widen it", { reason: "scope_wider" });
    const asked = input.hours ?? g.requested_hours;
    const hours = Math.min(asked, rules.SUPPORT_GRANT_MAX_HOURS);
    if (asked > g.requested_hours) throw badRequest("an approval can shorten the request, never lengthen it", { reason: "hours_more" });
    let sites: string[] | null = null;
    if (scope !== "write") {
      sites = input.sites === undefined ? g.requested_sites : await checkSites(tx, g.tenant_id, input.sites);
      if (g.requested_sites && (!sites || sites.some((s) => !g.requested_sites!.includes(s)))) {
        throw badRequest("an approval can name fewer sites than asked, never others", { reason: "sites_wider" });
      }
    } else if (input.sites) {
      throw badRequest("a write grant covers the whole organization: leave sites out", { reason: "write_whole_organization" });
    }
    const instruction = { by: "owner", scope, sites, hours, reason: g.reason, ticket: g.ticket, operator: g.operator_name };
    await tx`
      UPDATE support_grants SET status = 'approved', scope = ${scope}, sites = ${sites}, hours = ${hours}, decided_at = now(),
        decided_by_id = ${p.by.id}, decided_by_name = ${p.by.name}, instruction = ${tx.json(instruction as never)},
        starts_at = now(), expires_at = now() + make_interval(hours => ${hours})
      WHERE id = ${g.id}`;
    return { grant: (await getGrant(tx, g.id))!, what: "request", decision: "approve" };
  }
  if (status === "active" && g.extension_hours !== null) {
    if (input.scope !== undefined || input.sites !== undefined) throw badRequest("an extension changes only the time", { reason: "extension_time_only" });
    if (p.decision === "deny") {
      await tx`UPDATE support_grants SET extension_hours = NULL, extension_reason = NULL, extension_requested_at = NULL WHERE id = ${g.id}`;
      return { grant: (await getGrant(tx, g.id))!, what: "extension", decision: "deny" };
    }
    const add = input.hours ?? g.extension_hours;
    if (add > g.extension_hours) throw badRequest("an approval can shorten the extension, never lengthen it", { reason: "hours_more" });
    if (g.hours + add > rules.SUPPORT_GRANT_MAX_HOURS) {
      throw badRequest(`a grant lasts at most ${rules.SUPPORT_GRANT_MAX_HOURS} hours in all`, { reason: "hours_total", maximum: rules.SUPPORT_GRANT_MAX_HOURS });
    }
    await tx`
      UPDATE support_grants SET hours = hours + ${add}, expires_at = expires_at + make_interval(hours => ${add}),
        extension_hours = NULL, extension_reason = NULL, extension_requested_at = NULL
      WHERE id = ${g.id}`;
    // The sessions open on it go on as long as one opened now would (session.ts openSession).
    await tx`
      UPDATE support_sessions s SET expires_at = LEAST(g.expires_at, os.expires_at)
      FROM support_grants g, console_sessions os
      WHERE s.grant_id = ${g.id} AND s.expires_at > now() AND g.id = s.grant_id AND os.token_hash = s.operator_session`;
    return { grant: (await getGrant(tx, g.id))!, what: "extension", decision: "approve" };
  }
  throw conflictBecause("nothing waits for a decision on this grant", "nothing_pending", { status });
}

// ------------------------------------------------------------------ ending

async function closeSessions(tx: Tx, grantIds: string[]): Promise<void> {
  if (grantIds.length) await tx`DELETE FROM support_sessions WHERE grant_id IN ${tx(grantIds)}`;
}

/**
 * Ends every open grant matching `where` (requests waiting, grants active): `ended` with `reason`, their sessions
 * closed. Returns them as they are after.
 */
export async function endOpen(tx: Tx, where: ReturnType<Tx>, by: Party, reason: string): Promise<GrantRow[]> {
  const ids = await tx<{ id: string }[]>`
    SELECT g.id FROM support_grants g
    WHERE ${where} AND ((g.status = 'requested' AND g.request_expires_at > now()) OR (g.status = 'approved' AND g.expires_at > now()))
    ORDER BY g.id FOR UPDATE`;
  if (!ids.length) return [];
  const list = ids.map((r) => r.id);
  await tx`
    UPDATE support_grants SET status = 'ended', ended_at = now(), ended_by_kind = ${by.kind}, ended_by_id = ${by.id}, ended_by_name = ${by.name},
      end_reason = ${reason}, extension_hours = NULL, extension_reason = NULL, extension_requested_at = NULL
    WHERE id IN ${tx(list)}`;
  await closeSessions(tx, list);
  return tx<GrantRow[]>`${SELECT(tx)} WHERE g.id IN ${tx(list)} ORDER BY g.id`;
}

/**
 * A customer no longer managed by the provider: the grants its management approved end now, with their sessions; with
 * `all` (support access off on the installation, so nothing else could use them) every open grant and request does.
 */
export function endManagedSupport(tx: Tx, tenantId: string, by: Party, all: boolean): Promise<GrantRow[]> {
  return all
    ? endOpen(tx, tx`g.tenant_id = ${tenantId}`, by, "management_ended")
    : endOpen(tx, tx`g.tenant_id = ${tenantId} AND g.instruction->>'by' = 'management'`, by, "management_ended");
}

/**
 * An owner or an admin ends an active grant at once (`revoked`); its sessions end with it. A grant the management
 * approved also pauses the management (`paused`): no entry is approved by it until an owner allows it again
 * (allowManagement), so the operator cannot simply enter again; and every other open grant the management approved, of
 * any operator, ends with it (`ended`, `management_paused`), with its sessions.
 */
export async function revoke(tx: Tx, p: { tenantId: string; grantId: string; by: Party }): Promise<{ grant: GrantRow; paused: boolean; ended: GrantRow[] }> {
  // The customer first, then the grants, in the order an entry takes them (managedGrant): never waiting on each other.
  await tx`SELECT 1 FROM tenants WHERE id = ${p.tenantId} FOR NO KEY UPDATE`;
  // The grant and every open grant the management approved here, in one go and in id order, as an operator being
  // disabled or removed takes theirs (endOperatorSupport): neither holds a grant the other waits for. Both take the
  // grants before their support sessions.
  await tx`
    SELECT g.id FROM support_grants g
    WHERE g.tenant_id = ${p.tenantId} AND (g.id = ${p.grantId} OR (g.instruction->>'by' = 'management' AND
      ((g.status = 'requested' AND g.request_expires_at > now()) OR (g.status = 'approved' AND g.expires_at > now()))))
    ORDER BY g.id FOR UPDATE`;
  const g = await getGrant(tx, p.grantId, { tenantId: p.tenantId });
  if (!g) throw notFound("support grant");
  if (statusOf(g) !== "active") throw conflictBecause("only an active grant can be revoked (deny a request)", "not_active", { status: statusOf(g) });
  await tx`
    UPDATE support_grants SET status = 'revoked', ended_at = now(), ended_by_kind = ${p.by.kind}, ended_by_id = ${p.by.id}, ended_by_name = ${p.by.name},
      end_reason = 'revoked', extension_hours = NULL, extension_reason = NULL, extension_requested_at = NULL
    WHERE id = ${g.id}`;
  await closeSessions(tx, [g.id]);
  if (approvedByOf(g) !== "management") return { grant: (await getGrant(tx, g.id))!, paused: false, ended: [] };
  const paused =
    (await tx`
      UPDATE tenants SET management_paused_at = now(), management_paused_by = ${p.by.name}
      WHERE id = ${g.tenant_id} AND management = 'managed' AND management_paused_at IS NULL RETURNING 1`).length > 0;
  const ended = await endOpen(tx, tx`g.tenant_id = ${g.tenant_id} AND g.instruction->>'by' = 'management'`, p.by, "management_paused");
  return { grant: (await getGrant(tx, g.id))!, paused, ended };
}

// ------------------------------------------------------------------ the management, as the customer sees it

interface ManagementRow {
  management: "status_only" | "managed";
  management_set_by: string | null;
  management_set_at: Date | null;
  management_paused_at: Date | null;
  management_paused_by: string | null;
}

/** How the provider looks after the customer, who set it and when, and whether its owners paused it. */
export async function managementOf(tx: Tx, tenantId: string): Promise<SupportManagement> {
  const [t] = await tx<ManagementRow[]>`
    SELECT management, management_set_by, management_set_at, management_paused_at, management_paused_by FROM tenants WHERE id = ${tenantId}`;
  if (!t) return { mode: "status_only", setBy: null, setAt: null, paused: null };
  return {
    mode: t.management,
    setBy: t.management_set_by,
    setAt: iso(t.management_set_at),
    paused: t.management === "managed" && t.management_paused_at ? { at: t.management_paused_at.toISOString(), by: t.management_paused_by } : null,
  };
}

/**
 * The provider set the mode (the route changed tenants.management in this transaction): who and when, for the
 * customer's page, its owners' e-mail and the grants approved from now on. A pause stays: only an owner lifts it.
 */
export async function recordManagementSet(tx: Tx, tenantId: string, by: string): Promise<void> {
  await tx`UPDATE tenants SET management_set_by = ${by}, management_set_at = now() WHERE id = ${tenantId}`;
}

/** An owner allows entries by the management again after a revoke paused them; false when nothing was paused. */
export async function allowManagement(tx: Tx, tenantId: string): Promise<boolean> {
  const rows = await tx`
    UPDATE tenants SET management_paused_at = NULL, management_paused_by = NULL
    WHERE id = ${tenantId} AND management_paused_at IS NOT NULL RETURNING 1`;
  return rows.length > 0;
}

/** The operator's own grant, locked: only theirs (404 for anyone else's, as if it did not exist). */
async function ownGrant(tx: Tx, grantId: string, operatorId: string): Promise<GrantRow> {
  const g = await getGrant(tx, grantId, { lock: true });
  if (!g || g.operator_id !== operatorId) throw notFound("support grant");
  return g;
}

/** The operator withdraws a request still waiting. */
export async function cancel(tx: Tx, p: { grantId: string; operatorId: string }): Promise<GrantRow> {
  const g = await ownGrant(tx, p.grantId, p.operatorId);
  if (statusOf(g) !== "requested") throw conflictBecause("only a request still waiting can be withdrawn", "not_requested", { status: statusOf(g) });
  await tx`
    UPDATE support_grants SET status = 'cancelled', ended_at = now(), ended_by_kind = 'operator', ended_by_id = ${p.operatorId},
      ended_by_name = operator_name, end_reason = 'cancelled'
    WHERE id = ${g.id}`;
  return (await getGrant(tx, g.id))!;
}

/** The operator finished: the grant ends now, with its sessions. */
export async function finish(tx: Tx, p: { grantId: string; operatorId: string }): Promise<GrantRow> {
  const g = await ownGrant(tx, p.grantId, p.operatorId);
  if (statusOf(g) !== "active") throw conflictBecause("only an active grant can be ended", "not_active", { status: statusOf(g) });
  await tx`
    UPDATE support_grants SET status = 'ended', ended_at = now(), ended_by_kind = 'operator', ended_by_id = ${p.operatorId}, ended_by_name = operator_name,
      end_reason = 'finished', extension_hours = NULL, extension_reason = NULL, extension_requested_at = NULL
    WHERE id = ${g.id}`;
  await closeSessions(tx, [g.id]);
  return (await getGrant(tx, g.id))!;
}

/** The operator asks the owners for more time on an active grant: at most SUPPORT_GRANT_HOURS at a time, SUPPORT_GRANT_MAX_HOURS in all. */
export async function askExtension(tx: Tx, rules: SupportRules, p: { grantId: string; operatorId: string; hours: number; reason: string }): Promise<GrantRow> {
  const g = await ownGrant(tx, p.grantId, p.operatorId);
  if (statusOf(g) !== "active") throw conflictBecause("only an active grant can be extended", "not_active", { status: statusOf(g) });
  if (g.extension_hours !== null) throw conflictBecause("an extension is already waiting for the owners", "extension_pending");
  if (p.hours > rules.SUPPORT_GRANT_HOURS) throw badRequest(`an extension adds at most ${rules.SUPPORT_GRANT_HOURS} hours`, { reason: "hours_too_many", maximum: rules.SUPPORT_GRANT_HOURS });
  if (g.hours + p.hours > rules.SUPPORT_GRANT_MAX_HOURS) {
    throw badRequest(`a grant lasts at most ${rules.SUPPORT_GRANT_MAX_HOURS} hours in all`, { reason: "hours_total", maximum: rules.SUPPORT_GRANT_MAX_HOURS });
  }
  await tx`UPDATE support_grants SET extension_hours = ${p.hours}, extension_reason = ${p.reason}, extension_requested_at = now() WHERE id = ${g.id}`;
  return (await getGrant(tx, g.id))!;
}

/**
 * An operator removed, disabled or no longer holding support access: their requests and grants end at once, in the
 * caller's transaction (registered with the platform's onOperatorEnded).
 */
export function endOperatorSupport(tx: Tx, operatorId: string, reason = "operator_ended"): Promise<GrantRow[]> {
  return endOpen(tx, tx`g.operator_id = ${operatorId}`, { kind: "system", id: null, name: null }, reason);
}

/**
 * A customer the provider manages, entered in one step: the operator's active grant there that covers `scope` (a write
 * grant covers reading), else a new one, approved at once by the management agreement. Refused as a request is
 * (suspended, the customer's rule `off`), and `409 not_managed` for a customer that is not managed.
 */
export async function managedGrant(
  tx: Tx,
  rules: SupportRules,
  p: { tenantId: string; operator: { id: string; name: string }; input: SupportEnterInput; platformTenantId: string | null },
): Promise<{ grant: GrantRow; made: boolean }> {
  const t = await customer(tx, p.tenantId, rules, p.platformTenantId);
  if (!t.managed) throw conflictBecause("the provider does not manage this customer: ask its owners for support access", "not_managed");
  if ((await policyOf(tx, t.id)).mode === "off") throw forbidden("this organization does not allow support access", { reason: "support_off" });
  // An owner or admin revoked an entry: the management enters again only once an owner allows it, never by itself.
  if (t.paused) throw conflictBecause("the customer's owners stopped entries by the management: ask them for support access", "management_paused");
  const scopes = p.input.scope === "write" ? ["write"] : ["configuration", "write"];
  const [own] = await tx<{ id: string }[]>`
    SELECT id FROM support_grants
    WHERE tenant_id = ${t.id} AND operator_id = ${p.operator.id} AND status = 'approved' AND expires_at > now() AND scope IN ${tx(scopes)}
    ORDER BY expires_at DESC LIMIT 1`;
  if (own) return { grant: await enterable(tx, rules, { grantId: own.id, operatorId: p.operator.id }), made: false };
  const made = await requestGrant(tx, rules, {
    tenantId: t.id, operator: p.operator, platformTenantId: p.platformTenantId,
    input: { scope: p.input.scope, reason: p.input.reason, ticket: p.input.ticket ?? null },
  });
  return { grant: await enterable(tx, rules, { grantId: made.id, operatorId: p.operator.id }), made: true };
}

/** A grant the operator may enter now: theirs, active, on a customer that allows it; locked until the caller's transaction ends. */
export async function enterable(tx: Tx, rules: SupportRules, p: { grantId: string; operatorId: string }): Promise<GrantRow> {
  const g = await ownGrant(tx, p.grantId, p.operatorId);
  if (statusOf(g) !== "active") throw conflictBecause("this grant is not active", "not_active", { status: statusOf(g) });
  const [t] = await tx<{ status: string; paused: boolean }[]>`SELECT status, management_paused_at IS NOT NULL AS paused FROM tenants WHERE id = ${g.tenant_id}`;
  if (t?.status !== "active" && !rules.SUPPORT_WHEN_SUSPENDED) throw conflictBecause("support access is refused while the organization is suspended", "tenant_suspended");
  if ((await policyOf(tx, g.tenant_id)).mode === "off") throw forbidden("this organization does not allow support access", { reason: "support_off" });
  if (t?.paused && approvedByOf(g) === "management") {
    throw conflictBecause("the customer's owners stopped entries by the management: ask them for support access", "management_paused");
  }
  return g;
}

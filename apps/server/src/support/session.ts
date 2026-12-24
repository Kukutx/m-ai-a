/**
 * Support sessions: what an operator holds inside a customer's console while a grant is active. It belongs to the
 * operator's own console session in the platform organization (either carrier): signing out there removes it (ON DELETE
 * CASCADE). How a request shows it follows that session:
 * - in Authorization: a bearer token (`ga_sp_…`, only its hash is stored) for the customer's `/v1/admin`;
 * - in the browser's cookie: no token is given. The tab names the support session (`sps_…`, not a credential) and the
 *   operator's own cookie proves whose it is: found only by both together (findNamedSession), so the name in an address, a
 *   log or a message opens nothing, for another operator or without that very session.
 *
 * Every request reads it again with its grant, its customer and the operator's session: it is refused (401) once any of
 * them ends: the grant revoked, ended or past its time, the session left or unused for its idle limit
 * (SUPPORT_IDLE_MINUTES when it opened), the operator's session ended or the operator disabled, the customer suspended
 * (unless SUPPORT_WHEN_SUSPENDED) or its rule turned `off`, support access off for it (SUPPORT_ACCESS off and the
 * customer not managed by the provider), or, for a grant the management approved, the management paused by a revoke.
 */
import type { Permission, SupportScope, SupportSessionInfo } from "@m-ai-a/protocol";
import { ErrorCode, PLATFORM_ROLE_PERMISSIONS, PlatformRole, SUPPORT_SESSION_PREFIX } from "@m-ai-a/protocol";
import type { CookieSession } from "../auth/cookieSession.js";
import type { Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { sha256 } from "../lib/crypto.js";
import { ApiError, unauthorized } from "../lib/errors.js";
import { randomToken, ulid } from "../lib/ids.js";
import { readVendor } from "../lib/vendor.js";
import type { GrantRow, SupportRules } from "./grants.js";
import { scopeAllows } from "./scopes.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The prefix of a support session's id: how a tab on the operator's cookie names it. */
export const SUPPORT_SESSION_ID_PREFIX = "sps_";

/** The platform roles that hold support access (`platform:support`): an operator moved to another role has none. */
const SUPPORT_ROLES = PlatformRole.options.filter((r) => PLATFORM_ROLE_PERMISSIONS[r].includes("platform:support"));

/**
 * What each scope holds, for the route layer and `GET /v1/admin/me`. The allow-list (scopes.ts) is the gate:
 * `security:manage` opens only the two reads every scope lists (the people, with addresses masked, and the audit log),
 * as in the platform organization's own console; test/supportScopes.test.ts holds that no other route needing it is listed.
 * A grant limited to some sites goes without it, as people limited to some sites do: both reads cover every site.
 */
export const SCOPE_PERMISSIONS: Record<SupportScope, readonly Permission[]> = {
  configuration: ["config:read", "analytics:read", "security:manage"],
  conversations: ["config:read", "analytics:read", "security:manage", "conversations:read"],
  write: ["config:read", "analytics:read", "security:manage", "knowledge:write", "config:write"],
};

export interface SessionRow {
  id: string;
  grant_id: string;
  tenant_id: string;
  operator_id: string;
  operator_name: string;
  scope: SupportScope;
  sites: string[] | null;
  expires_at: Date;
  last_seen_at: Date;
  /** Its grant was approved by the management agreement (not by an owner). */
  by_management: boolean;
}

/**
 * The support actor of a session: no role of the customer's (`viewer` for any check still reading one), never an owner.
 * A grant the management approved reaches what its scope lists without what holds visitors' words (scopes.ts).
 */
export function supportActor(r: SessionRow): Actor {
  const scope = r.scope;
  const byManagement = r.by_management;
  return {
    type: "support",
    id: r.operator_id,
    name: r.operator_name,
    email: null,
    role: "viewer",
    tenantId: r.tenant_id,
    widgetScope: scope === "write" ? null : r.sites,
    permissions: new Set(SCOPE_PERMISSIONS[scope].filter((p) => p !== "security:manage" || !r.sites)),
    owner: false,
    grantId: r.grant_id,
    supportScope: scope,
    supportByManagement: byManagement,
    supportSessionId: r.id,
    allows: (method: string, path: string) => scopeAllows(scope, method, path, byManagement),
  };
}

/**
 * Opens a support session on `grant` (locked by `enterable`) for the operator's own session `operatorSession` (its
 * console_sessions.token_hash). It ends when the grant ends or the operator's session does, whichever is first (more
 * time approved on the grant moves it: grants.ts decide), or once unused for `rules.SUPPORT_IDLE_MINUTES`.
 */
export async function openSession(
  tx: Tx,
  rules: Pick<SupportRules, "SUPPORT_IDLE_MINUTES">,
  grant: GrantRow,
  operatorSession: Buffer,
  meta: { ip: string | null; userAgent: string | null },
): Promise<{ token: string; expiresAt: Date; id: string }> {
  const [os] = await tx<{ expires_at: Date }[]>`
    SELECT expires_at FROM console_sessions
    WHERE token_hash = ${operatorSession} AND user_id = ${grant.operator_id} AND expires_at > now()`;
  if (!os) throw unauthorized("your own session has ended: sign in again");
  const token = SUPPORT_SESSION_PREFIX + randomToken(32);
  const id = SUPPORT_SESSION_ID_PREFIX + ulid();
  const [row] = await tx<{ expires_at: Date }[]>`
    INSERT INTO support_sessions (id, token_hash, grant_id, tenant_id, operator_id, operator_session, expires_at, idle_minutes, ip, user_agent)
    VALUES (${id}, ${sha256(token)}, ${grant.id}, ${grant.tenant_id}, ${grant.operator_id}, ${operatorSession},
      LEAST(${grant.expires_at!}::timestamptz, ${os.expires_at}::timestamptz), ${rules.SUPPORT_IDLE_MINUTES}, ${meta.ip}, ${meta.userAgent?.slice(0, 300) ?? null})
    RETURNING expires_at`;
  return { token, expiresAt: row!.expires_at, id };
}

/**
 * The live session behind a token, or null: every condition in the comment above, read in one query. `everywhere`:
 * SUPPORT_ACCESS is on for the whole installation; off, only a customer the provider manages can be entered.
 */
export async function findSession(sql: Tx, token: string, rules: Pick<SupportRules, "SUPPORT_WHEN_SUSPENDED">, everywhere: boolean): Promise<SessionRow | null> {
  if (!token.startsWith(SUPPORT_SESSION_PREFIX)) return null;
  return liveSession(sql, sql`s.token_hash = ${sha256(token)}`, rules, everywhere);
}

/**
 * The live session a tab on the browser's cookie names, or null: the one of this id that was opened from this very
 * cookie session, by its person, with every condition of findSession.
 */
export async function findNamedSession(
  sql: Tx,
  id: string,
  cookie: Pick<CookieSession, "tokenHash" | "userId">,
  rules: Pick<SupportRules, "SUPPORT_WHEN_SUSPENDED">,
  everywhere: boolean,
): Promise<SessionRow | null> {
  if (!cookie.userId || !id.startsWith(SUPPORT_SESSION_ID_PREFIX)) return null;
  return liveSession(sql, sql`s.id = ${id} AND s.operator_session = ${cookie.tokenHash} AND s.operator_id = ${cookie.userId}`, rules, everywhere);
}

async function liveSession(sql: Tx, which: import("postgres").PendingQuery<any>, rules: Pick<SupportRules, "SUPPORT_WHEN_SUSPENDED">, everywhere: boolean): Promise<SessionRow | null> {
  const [r] = await sql<SessionRow[]>`
    SELECT s.id, s.grant_id, s.tenant_id, s.operator_id, g.operator_name, g.scope, g.sites, s.expires_at, s.last_seen_at,
      coalesce(g.instruction->>'by' = 'management', false) AS by_management
    FROM support_sessions s
      JOIN support_grants g ON g.id = s.grant_id
      JOIN tenants t ON t.id = s.tenant_id
      JOIN console_sessions os ON os.token_hash = s.operator_session
      JOIN console_users u ON u.id = os.user_id
    WHERE ${which}
      AND s.expires_at > now()
      AND s.last_seen_at > now() - make_interval(mins => s.idle_minutes)
      AND g.status = 'approved' AND g.expires_at > now()
      AND g.tenant_id = s.tenant_id AND g.operator_id = s.operator_id
      AND os.expires_at > now() AND u.id = s.operator_id AND NOT u.disabled AND u.platform_role IN ${sql(SUPPORT_ROLES)}
      AND (t.status = 'active' OR ${rules.SUPPORT_WHEN_SUSPENDED})
      AND (${everywhere} OR t.management = 'managed')
      AND (t.management_paused_at IS NULL OR g.instruction->>'by' IS DISTINCT FROM 'management')
      AND NOT EXISTS (SELECT 1 FROM support_policies p WHERE p.tenant_id = s.tenant_id AND p.mode = 'off')`;
  // Used now: written at most once a minute, well within the shortest idle limit (5 minutes).
  if (r && Date.now() - r.last_seen_at.getTime() > 60_000) {
    await sql`UPDATE support_sessions SET last_seen_at = now() WHERE id = ${r.id}`;
  }
  return r ?? null;
}

/**
 * The support actor behind a bearer token (registered for the `ga_sp_` prefix); 401 when it is not live. `everywhere`:
 * SUPPORT_ACCESS; off, only sessions in customers the provider manages are live.
 */
export async function authenticateSupport(sql: Tx, token: string, rules: Pick<SupportRules, "SUPPORT_WHEN_SUSPENDED">, everywhere: boolean): Promise<Actor> {
  const row = await findSession(sql, token, rules, everywhere);
  if (!row) throw unauthorized("this support session has ended");
  return supportActor(row);
}

/**
 * The support actor of the session a tab names on the operator's cookie (registered for the `sps_` prefix); 401
 * `support_ended` when it is not live or not of this cookie's session: one answer, so a name tried says nothing.
 */
export async function authenticateNamedSupport(sql: Tx, id: string, cookie: CookieSession, rules: Pick<SupportRules, "SUPPORT_WHEN_SUSPENDED">, everywhere: boolean): Promise<Actor> {
  const row = await findNamedSession(sql, id, cookie, rules, everywhere);
  if (!row) throw new ApiError(ErrorCode.Unauthorized, "this support session has ended", { reason: "support_ended" });
  return supportActor(row);
}

/** Ends one support session (leaving it). */
export async function closeSession(sql: Tx, id: string): Promise<boolean> {
  const rows = await sql`DELETE FROM support_sessions WHERE id = ${id} RETURNING 1`;
  return rows.length > 0;
}

/** What the console's banner says about the support session of `actor`. */
export async function sessionInfo(sql: Tx, actor: Actor): Promise<SupportSessionInfo | null> {
  if (actor.type !== "support" || !actor.supportSessionId) return null;
  const [r] = await sql<(SessionRow & { tenant_name: string })[]>`
    SELECT s.id, s.grant_id, s.tenant_id, s.operator_id, g.operator_name, g.scope, g.sites, s.expires_at, s.last_seen_at,
      coalesce(g.instruction->>'by' = 'management', false) AS by_management, t.name AS tenant_name
    FROM support_sessions s JOIN support_grants g ON g.id = s.grant_id JOIN tenants t ON t.id = s.tenant_id
    WHERE s.id = ${actor.supportSessionId}`;
  if (!r) return null;
  const vendor = (await readVendor(sql)).vendor;
  return {
    grantId: r.grant_id,
    scope: r.scope,
    sites: r.sites,
    operator: { id: r.operator_id, name: r.operator_name },
    provider: vendor.legalName,
    tenantName: r.tenant_name,
    expiresAt: r.expires_at.toISOString(),
  };
}

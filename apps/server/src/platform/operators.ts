/**
 * Operators (1.0.55): the people of the platform organization, each with one platform role. They are console accounts
 * like any other (passwords, authenticator codes, passkeys, recovery codes, holds, audit), changed only through
 * /v1/platform: their organization's own console never invites or changes them. Their organization role is `viewer`
 * (unused: their permissions come from the platform role). An address is an operator's or a customer's person's, never
 * both (migration 069 holds it).
 */
import type { PlatformOperator, PlatformRole } from "@m-ai-a/protocol";
import { userExtras } from "../auth/console.js";
import type { Sql } from "../db/pool.js";
import { conflictBecause } from "../lib/errors.js";
import { newId } from "../lib/ids.js";
import { iso, isoOrNull } from "../lib/time.js";
import { operatorEnded } from "./hooks.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface OperatorRow {
  id: string;
  tenant_id: string;
  email: string;
  name: string | null;
  platform_role: PlatformRole;
  disabled: boolean;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
  password_hash: string | null;
  oidc_subject: string | null;
  totp_secret_enc: string | null;
  has_passkey?: boolean;
}

export const operatorFactors = (r: Pick<OperatorRow, "totp_secret_enc" | "has_passkey">): ("totp" | "passkey")[] => [
  ...(r.totp_secret_enc ? (["totp"] as const) : []),
  ...(r.has_passkey ? (["passkey"] as const) : []),
];

export const toOperator = (r: OperatorRow): PlatformOperator => ({
  id: r.id,
  email: r.email,
  name: r.name,
  role: r.platform_role,
  disabled: r.disabled,
  lastLoginAt: isoOrNull(r.last_login_at),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
  secondFactors: operatorFactors(r),
  password: r.password_hash !== null,
  sso: r.oidc_subject !== null,
});

export async function listOperators(sql: Tx, platformId: string): Promise<OperatorRow[]> {
  return sql<OperatorRow[]>`SELECT u.*, ${userExtras(sql, "u")} FROM console_users u WHERE u.tenant_id = ${platformId} ORDER BY lower(u.email)`;
}

/** The name customers see for an operator: their name, else `fallback` (their address). */
export async function operatorName(sql: Tx, id: string, fallback: string): Promise<string> {
  const [u] = await sql<{ name: string | null }[]>`SELECT nullif(trim(name), '') AS name FROM console_users WHERE id = ${id}`;
  return u?.name ?? fallback;
}

export async function getOperator(sql: Tx, platformId: string, id: string): Promise<OperatorRow | null> {
  const [r] = await sql<OperatorRow[]>`SELECT u.*, ${userExtras(sql, "u")} FROM console_users u WHERE u.tenant_id = ${platformId} AND u.id = ${id}`;
  return r ?? null;
}

/** The enabled operators holding `platform_owner`. */
export async function enabledPlatformOwners(sql: Tx, platformId: string): Promise<number> {
  const [r] = await sql<{ n: string }[]>`
    SELECT count(*) AS n FROM console_users WHERE tenant_id = ${platformId} AND platform_role = 'platform_owner' AND NOT disabled`;
  return Number(r?.n ?? 0);
}

/** Changes to operators run one at a time (the platform organization's row), so the last owner is never lost to a race. */
export async function lockOperators(tx: Tx, platformId: string): Promise<void> {
  await tx`SELECT 1 FROM tenants WHERE id = ${platformId} FOR NO KEY UPDATE`;
}

/** The refusals migration 069's rules raise, as answers. */
export function operatorConflict(err: unknown): never {
  const e = err as { code?: string; detail?: string; constraint_name?: string };
  if (e.code === "23505") throw conflictBecause("the platform organization has this address already", "email_taken");
  if (e.code === "P0001" && e.detail === "address_in_customer")
    throw conflictBecause("a customer organization has this address: an operator holds no customer membership", "address_in_customer");
  throw err;
}

/** A new operator (no password yet: an invitation link follows). */
export async function createOperator(tx: Tx, platformId: string, p: { email: string; name: string | null; role: PlatformRole }): Promise<OperatorRow> {
  try {
    const [r] = await tx<OperatorRow[]>`
      INSERT INTO console_users (id, tenant_id, email, name, role, platform_role)
      VALUES (${newId("usr")}, ${platformId}, ${p.email}, ${p.name}, 'viewer', ${p.role})
      RETURNING *, false AS has_passkey`;
    return r!;
  } catch (err) {
    operatorConflict(err);
  }
}

/**
 * Changes an operator. Disabling or a new role ends their sessions, sign-ins waiting for a step, codes not yet
 * redeemed and (through the hooks) their support access, in this transaction.
 */
export async function updateOperator(
  tx: Tx,
  platformId: string,
  id: string,
  p: { name?: string | null | undefined; role?: PlatformRole | undefined; disabled?: boolean | undefined },
): Promise<OperatorRow | null> {
  const [r] = await tx<{ id: string }[]>`
    UPDATE console_users SET
      name = ${p.name !== undefined ? p.name : tx`name`},
      platform_role = ${p.role ?? tx`platform_role`},
      disabled = ${p.disabled ?? tx`disabled`},
      updated_at = now()
    WHERE tenant_id = ${platformId} AND id = ${id} RETURNING id`;
  if (!r) return null;
  if (p.disabled || p.role) await endOperator(tx, id, p.disabled ? "disabled" : "role");
  return getOperator(tx, platformId, id);
}

/** Removes an operator: their support access ends first, then the account and with it every session. */
export async function removeOperator(tx: Tx, platformId: string, id: string): Promise<boolean> {
  await operatorEnded(tx, id, "removed");
  return (await tx`DELETE FROM console_users WHERE tenant_id = ${platformId} AND id = ${id} RETURNING 1`).length > 0;
}

async function endOperator(tx: Tx, id: string, reason: "disabled" | "role"): Promise<void> {
  // Support access first, as removeOperator does: its grants, then their support sessions, in the order a revoke takes
  // them. Deleting the sign-ins first would take those sessions (they go with their sign-in) before the grants.
  await operatorEnded(tx, id, reason);
  await tx`DELETE FROM console_login_codes WHERE user_id = ${id}`;
  await tx`DELETE FROM console_sessions WHERE user_id = ${id}`;
  await tx`DELETE FROM console_pending_sign_ins WHERE user_id = ${id}`;
}

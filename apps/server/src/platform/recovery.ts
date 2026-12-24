/**
 * Recovery of access to an organization whose owners cannot sign in (1.0.55, design §5.3). Recovery is itself a way in,
 * so it gets the care of support access:
 * - an operator starts it with a reason and a ticket;
 * - the set-password link goes only by e-mail, never to the operator: to an owner on record, or to a new address
 *   (the owner left) that the organization asked for in writing and a second operator approved;
 * - it is sent only after a wait (TENANT_RECOVERY_WAIT_HOURS, from the start or from the approval), and every owner is
 *   e-mailed at once and may cancel it until then, as may any operator;
 * - one open recovery per organization; each step in the organization's audit log and in the platform log.
 * A person's second factor is not reset here: that stays a separate step.
 */
import type { Recovery, RecoveryInput, RecoveryStatus } from "@m-ai-a/protocol";
import { createUser } from "../auth/console.js";
import { issueLink } from "../auth/links.js";
import type { Sql } from "../db/pool.js";
import { ulid } from "../lib/ids.js";
import { iso, isoOrNull } from "../lib/time.js";

type Tx = import("postgres").TransactionSql<{}>;

export interface RecoveryRow {
  id: string;
  tenant_id: string;
  email: string;
  user_id: string | null;
  new_address: boolean;
  written_request: string | null;
  reason: string;
  ticket: string;
  requested_by_id: string | null;
  requested_by: string;
  requested_at: Date;
  approved_by_id: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  send_after: Date | null;
  sent_at: Date | null;
  cancelled_by: string | null;
  cancelled_at: Date | null;
}

export const recoveryStatus = (r: RecoveryRow): RecoveryStatus =>
  r.cancelled_at ? "cancelled" : r.sent_at ? "sent" : r.approved_at ? "waiting" : "awaiting_approval";

export const toRecovery = (r: RecoveryRow): Recovery => ({
  id: r.id,
  tenantId: r.tenant_id,
  status: recoveryStatus(r),
  email: r.email,
  newAddress: r.new_address,
  writtenRequest: r.written_request,
  reason: r.reason,
  ticket: r.ticket,
  requestedBy: r.requested_by,
  requestedAt: iso(r.requested_at),
  approvedBy: r.approved_by,
  approvedAt: isoOrNull(r.approved_at),
  sendAfter: isoOrNull(r.send_after),
  sentAt: isoOrNull(r.sent_at),
  cancelledBy: r.cancelled_by,
  cancelledAt: isoOrNull(r.cancelled_at),
});

/** Who acts: an operator (`id` their account), a platform key, or the installation's shared token (`id` null). */
export interface Acting {
  kind: string;
  id: string | null;
  name: string;
}

export type StartRefusal = "not_found" | "passwords_off" | "not_on_record" | "user_disabled" | "address_on_record" | "recovery_open" | "operator_required";

/**
 * Starts a recovery; `onStarted` runs in its transaction (the logs). One to a new address only by a named operator:
 * its approval needs another, so the two people on record are two operators' accounts (a key or the shared token names none).
 */
export async function startRecovery(
  sql: Sql,
  tenantId: string,
  input: RecoveryInput,
  by: Acting,
  waitHours: number,
  onStarted?: (tx: Tx, r: RecoveryRow) => Promise<unknown>,
): Promise<RecoveryRow | StartRefusal> {
  if (input.newAddress && (by.kind !== "operator" || !by.id)) return "operator_required";
  const r = await sql.begin(async (tx) => {
    // The organization's row first: two recoveries started at once are one after the other here.
    const [t] = await tx<{ local_passwords: boolean }[]>`SELECT local_passwords FROM tenants WHERE id = ${tenantId} AND kind = 'customer' FOR UPDATE`;
    if (!t) return "not_found" as const;
    // The link sets a password: an organization that signs in only through its own provider is recovered there.
    if (!t.local_passwords) return "passwords_off" as const;
    const [open] = await tx`SELECT 1 FROM tenant_recoveries WHERE tenant_id = ${tenantId} AND sent_at IS NULL AND cancelled_at IS NULL`;
    if (open) return "recovery_open" as const;
    const [person] = await tx<{ id: string; role: string; disabled: boolean }[]>`
      SELECT id, role, disabled FROM console_users WHERE tenant_id = ${tenantId} AND lower(email) = ${input.email}`;
    const fresh = !!input.newAddress;
    if (fresh && person) return "address_on_record" as const;
    if (!fresh) {
      if (!person || person.role !== "owner") return "not_on_record" as const;
      if (person.disabled) return "user_disabled" as const;
    }
    const by200 = by.name.slice(0, 200);
    const [row] = await tx<RecoveryRow[]>`
      INSERT INTO tenant_recoveries (id, tenant_id, email, user_id, new_address, written_request, reason, ticket,
                                     requested_by_id, requested_by, approved_by_id, approved_by, approved_at, send_after)
      VALUES (${`rcv_${ulid()}`}, ${tenantId}, ${input.email}, ${person?.id ?? null}, ${fresh}, ${input.newAddress?.writtenRequest ?? null},
              ${input.reason}, ${input.ticket}, ${by.id}, ${by200},
              ${fresh ? null : by.id}, ${fresh ? null : by200},
              CASE WHEN ${fresh} THEN NULL ELSE now() END,
              CASE WHEN ${fresh} THEN NULL ELSE now() + make_interval(hours => ${waitHours}) END)
      RETURNING *`;
    await onStarted?.(tx, row!);
    return row!;
  });
  return r as RecoveryRow | StartRefusal;
}

export type ApproveRefusal = "not_found" | "not_awaiting" | "second_operator_required";

/**
 * A second operator approves a recovery to a new address; the wait starts now. Only a named operator other than the
 * one who started it (never a platform key or the shared token: they name no person).
 */
export async function approveRecovery(
  sql: Sql,
  id: string,
  by: Acting,
  waitHours: number,
  onApproved?: (tx: Tx, r: RecoveryRow) => Promise<unknown>,
): Promise<RecoveryRow | ApproveRefusal> {
  const r = await sql.begin(async (tx) => {
    const [row] = await tx<RecoveryRow[]>`SELECT * FROM tenant_recoveries WHERE id = ${id} FOR UPDATE`;
    if (!row) return "not_found" as const;
    if (recoveryStatus(row) !== "awaiting_approval") return "not_awaiting" as const;
    // Two named operators: one started it, another approves (a recovery started without one is never approved).
    if (by.kind !== "operator" || !by.id || !row.requested_by_id || by.id === row.requested_by_id) return "second_operator_required" as const;
    const [done] = await tx<RecoveryRow[]>`
      UPDATE tenant_recoveries SET approved_by_id = ${by.id}, approved_by = ${by.name.slice(0, 200)}, approved_at = now(),
        send_after = now() + make_interval(hours => ${waitHours})
      WHERE id = ${id} RETURNING *`;
    await onApproved?.(tx, done!);
    return done!;
  });
  return r as RecoveryRow | ApproveRefusal;
}

/** Cancels an open recovery (an operator, or an owner or admin of the organization: `tenantId` then). */
export async function cancelRecovery(
  sql: Sql,
  id: string,
  by: string,
  o: { tenantId?: string; onCancelled?: (tx: Tx, r: RecoveryRow) => Promise<unknown> } = {},
): Promise<RecoveryRow | "not_found" | "not_open"> {
  const r = await sql.begin(async (tx) => {
    const [row] = await tx<RecoveryRow[]>`
      SELECT * FROM tenant_recoveries WHERE id = ${id} ${o.tenantId ? tx`AND tenant_id = ${o.tenantId}` : tx``} FOR UPDATE`;
    if (!row) return "not_found" as const;
    if (row.sent_at || row.cancelled_at) return "not_open" as const;
    const [done] = await tx<RecoveryRow[]>`
      UPDATE tenant_recoveries SET cancelled_by = ${by.slice(0, 200)}, cancelled_at = now() WHERE id = ${id} RETURNING *`;
    await o.onCancelled?.(tx, done!);
    return done!;
  });
  return r as RecoveryRow | "not_found" | "not_open";
}

/**
 * A person's address was corrected: their open recoveries, started for the older one, end in the same transaction (the
 * caller logs each). One to the right address is started again.
 */
export async function endRecoveriesOf(tx: Tx, tenantId: string, userId: string, by: string): Promise<RecoveryRow[]> {
  return tx<RecoveryRow[]>`
    UPDATE tenant_recoveries SET cancelled_by = ${by.slice(0, 200)}, cancelled_at = now()
    WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND sent_at IS NULL AND cancelled_at IS NULL RETURNING *`;
}

/** An organization's recoveries, newest first. */
export async function listRecoveries(sql: Sql | Tx, tenantId: string, limit = 20): Promise<RecoveryRow[]> {
  return sql<RecoveryRow[]>`SELECT * FROM tenant_recoveries WHERE tenant_id = ${tenantId} ORDER BY requested_at DESC, id DESC LIMIT ${limit}`;
}

export async function getRecovery(sql: Sql | Tx, id: string): Promise<RecoveryRow | null> {
  const [r] = await sql<RecoveryRow[]>`SELECT * FROM tenant_recoveries WHERE id = ${id}`;
  return r ?? null;
}

/** Recoveries whose wait has passed, of active organizations (a suspended one gets its link once reactivated). */
export async function dueRecoveries(sql: Sql, limit = 20): Promise<{ id: string }[]> {
  return sql<{ id: string }[]>`
    SELECT r.id FROM tenant_recoveries r JOIN tenants t ON t.id = r.tenant_id
    WHERE r.sent_at IS NULL AND r.cancelled_at IS NULL AND r.send_after IS NOT NULL AND r.send_after <= now() AND t.status = 'active' AND t.kind = 'customer'
    ORDER BY r.send_after, r.id LIMIT ${limit}`;
}

export type SendOutcome =
  | { sent: true; row: RecoveryRow; token: string; expiresAt: Date; organisation: string }
  | { sent: false; why: "gone" | "not_due" | "passwords_off" | "person_gone" | "user_disabled" | "address_taken" | "address_changed" };

/**
 * Makes the link of a due recovery, marked sent in the same transaction: for an owner on record, a link for that
 * account; for a new address, a new owner account with its link. The caller e-mails it after the commit (and calls
 * `unsend` when that fails, so the next round tries again). An invitation's 72 hours, whatever the account had: the
 * person was told when the link comes, and a reset link's 30 minutes would often be gone before it is read. It goes only
 * to the address the person has now: one corrected meanwhile ends the recovery (`address_changed`).
 */
export async function makeRecoveryLink(sql: Sql, id: string, onSent?: (tx: Tx, r: RecoveryRow) => Promise<unknown>): Promise<SendOutcome> {
  return sql.begin(async (tx) => {
    // The organization's row first, as where a recovery is started and an address corrected. Not FOR UPDATE: whoever
    // cancels has the recovery's row and then writes the log entries, which refer to the organization.
    const [t] = await tx<{ name: string; status: string; local_passwords: boolean }[]>`
      SELECT name, status, local_passwords FROM tenants WHERE id = (SELECT tenant_id FROM tenant_recoveries WHERE id = ${id}) FOR NO KEY UPDATE`;
    const [row] = await tx<RecoveryRow[]>`SELECT * FROM tenant_recoveries WHERE id = ${id} FOR UPDATE`;
    if (!row || row.sent_at || row.cancelled_at) return { sent: false as const, why: "gone" as const };
    if (!t || !row.send_after || row.send_after.getTime() > Date.now() || t.status !== "active") return { sent: false as const, why: "not_due" as const };
    if (!t.local_passwords) return { sent: false as const, why: "passwords_off" as const };
    let userId = row.user_id;
    // A new address gets its owner account once; a round whose e-mail failed made it already.
    if (row.new_address && !userId) {
      const made = await createUser(tx, row.tenant_id, { email: row.email, name: null, role: "owner" });
      if (!made) return { sent: false as const, why: "address_taken" as const };
      userId = made.id;
    } else {
      const [p] = await tx<{ email: string; role: string; disabled: boolean }[]>`
        SELECT email, role, disabled FROM console_users WHERE id = ${row.user_id ?? ""} AND tenant_id = ${row.tenant_id} FOR NO KEY UPDATE`;
      if (!p || p.role !== "owner") return { sent: false as const, why: "person_gone" as const };
      if (p.disabled) return { sent: false as const, why: "user_disabled" as const };
      if (p.email.toLowerCase() !== row.email.toLowerCase()) return { sent: false as const, why: "address_changed" as const };
    }
    const link = await issueLink(tx, userId!, "invite", `platform:recovery:${row.id}`);
    const [done] = await tx<RecoveryRow[]>`UPDATE tenant_recoveries SET sent_at = now(), user_id = ${userId} WHERE id = ${id} RETURNING *`;
    await onSent?.(tx, done!);
    return { sent: true as const, row: done!, token: link.token, expiresAt: link.expiresAt, organisation: t.name };
  }) as Promise<SendOutcome>;
}

/** The e-mail with the link could not be sent: open again, for the next round (a new link then ends this one). */
export async function unsend(sql: Sql, id: string): Promise<void> {
  await sql`UPDATE tenant_recoveries SET sent_at = NULL WHERE id = ${id} AND cancelled_at IS NULL`;
}

/** Ends a recovery that can no longer be sent (its person was removed or disabled, its address taken meanwhile). */
export async function endUnsendable(sql: Sql, id: string, why: string): Promise<void> {
  await sql`UPDATE tenant_recoveries SET cancelled_at = now(), cancelled_by = ${`system: ${why}`} WHERE id = ${id} AND sent_at IS NULL AND cancelled_at IS NULL`;
}

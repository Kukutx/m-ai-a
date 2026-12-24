/**
 * A new customer whose first owner is invited instead of getting an admin key (1.0.59): the organization, its owner, the
 * set-password link and the invitation's row, in the caller's transaction; and, while nobody took it up, a new link to
 * the same address or to the right one.
 *
 * Making a new link is a way in, so the invitation is open only until the organization has another (invitationOpen): once
 * any person of it has a password, a single sign-on identity or a sign-in, or an admin key exists, the operator goes
 * through the recovery of access (recovery.ts), with its wait and its second operator.
 */
import type { InvitationLanguage, OrganizationSector, OwnerInvitation, PlatformTenant, TenantManagement } from "@m-ai-a/protocol";
import { createUser } from "../auth/console.js";
import { issueLink } from "../auth/links.js";
import type { Sql } from "../db/pool.js";
import { sha256Hex } from "../lib/crypto.js";
import { iso, isoOrNull } from "../lib/time.js";
import { endRecoveriesOf, type RecoveryRow } from "./recovery.js";
import { cameIn, insertTenant, invitationOpen, type TenantRow } from "./tenants.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
type InTx = import("postgres").TransactionSql<{}>;

interface InvitationRow {
  tenant_id: string;
  user_id: string;
  language: InvitationLanguage;
  expires_at: Date;
  mail_sent_at: Date | null;
  mail_failed_at: Date | null;
  email: string;
  name: string | null;
  expired: boolean;
  /** Its e-mail is on its way: due a moment ago, and neither sent nor failed yet. */
  sending: boolean;
  /** Its e-mail failed, or was due longer ago than a sending takes and nothing says that it left. */
  not_sent: boolean;
}

/** Longer than a sending takes, its deadline included (lib/mail.ts): past this, one with no outcome did not happen. */
const SENDING_SECONDS = 120;

/** The open invitations of these organizations (invitationOpen). */
export async function openInvitations(sql: Tx, tenantIds: readonly string[]): Promise<Map<string, InvitationRow>> {
  if (!tenantIds.length) return new Map();
  const rows = await sql<InvitationRow[]>`
    SELECT i.*, u.email, u.name, i.expires_at <= now() AS expired,
      coalesce(i.mail_due_at > now() - make_interval(secs => ${SENDING_SECONDS}), false) AS sending,
      i.mail_failed_at IS NOT NULL OR coalesce(i.mail_due_at <= now() - make_interval(secs => ${SENDING_SECONDS}), false) AS not_sent
    FROM tenant_owner_invitations i JOIN console_users u ON u.tenant_id = i.tenant_id AND u.id = i.user_id
    WHERE i.tenant_id = ANY(${tenantIds as string[]}) AND ${invitationOpen(sql, "u")}`;
  return new Map(rows.map((r) => [r.tenant_id, r]));
}

/** An open invitation as the platform API answers it; the address only to a caller who may create customers. */
export const toOwnerInvitation = (r: InvitationRow, withAddress: boolean): OwnerInvitation => ({
  status: r.expired ? "expired" : "pending",
  expiresAt: iso(r.expires_at),
  sentAt: isoOrNull(r.mail_sent_at),
  sending: r.sending,
  sendFailed: r.not_sent,
  language: r.language,
  ...(withAddress ? { email: r.email, name: r.name } : {}),
});

/** An open invitation as the customers' health names it. */
export const invitationSignal = (r: InvitationRow): "pending" | "not_sent" | "expired" => (r.expired ? "expired" : r.not_sent ? "not_sent" : "pending");

/** Adds the open invitation to a customer's own page. */
export async function withInvitation(sql: Tx, t: PlatformTenant, withAddress: boolean): Promise<PlatformTenant> {
  const r = (await openInvitations(sql, [t.id])).get(t.id);
  return r ? { ...t, ownerInvitation: toOwnerInvitation(r, withAddress) } : t;
}

export interface NewCustomer {
  name: string;
  externalId: string | null;
  metadata: Record<string, string>;
  sector?: OrganizationSector | undefined;
  management: TenantManagement;
  owner: { email: string; name: string | null; language: InvitationLanguage };
}

/** What a request for a new customer asks for: the same key with something else is not the same request. */
export const requestHash = (p: NewCustomer): string =>
  sha256Hex(JSON.stringify([p.name, p.externalId, Object.entries(p.metadata).sort(), p.sector ?? null, p.management, p.owner.email, p.owner.name, p.owner.language]));

/**
 * The customer an earlier request with this key made, or null for a new key: it holds the key until the transaction
 * ends, so of two sent at once the second waits here and finds what the first made. `other`: the key was used for
 * something else.
 */
export async function madeByRequest(tx: InTx, key: string, hash: string): Promise<{ tenantId: string; email: string; expiresAt: Date; sent: boolean } | "other" | null> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`new-customer:${key}`}, 0))`;
  const [r] = await tx<{ tenant_id: string; request_hash: string; email: string; expires_at: Date; sent: boolean }[]>`
    SELECT i.tenant_id, i.request_hash, u.email, i.expires_at, i.mail_sent_at IS NOT NULL AS sent
    FROM tenant_owner_invitations i JOIN console_users u ON u.tenant_id = i.tenant_id AND u.id = i.user_id
    WHERE i.request_key = ${key}`;
  if (!r) return null;
  return r.request_hash === hash ? { tenantId: r.tenant_id, email: r.email, expiresAt: r.expires_at, sent: r.sent } : "other";
}

export interface Invited {
  tenant: TenantRow;
  user: { id: string; email: string };
  language: InvitationLanguage;
  link: { token: string; expiresAt: Date };
}

/**
 * The organization with its first owner and their link. `issuedBy` as console_password_links keeps it; `mail`: the link goes
 * by e-mail after this, which is saved as due until recordInvitationMail says how it went.
 */
export async function createWithOwner(tx: InTx, p: NewCustomer, issuedBy: string, mail: boolean, request: { key: string; hash: string } | null): Promise<Invited> {
  const tenant = await insertTenant(tx, p);
  // The organization is new: nobody has the address in it. An operator's is refused by the database (migration 069).
  const user = (await createUser(tx, tenant.id, { email: p.owner.email, name: p.owner.name, role: "owner" }))!;
  const link = await issueLink(tx, user.id, "invite", issuedBy);
  await tx`
    INSERT INTO tenant_owner_invitations (tenant_id, user_id, language, expires_at, mail_due_at, request_key, request_hash)
    VALUES (${tenant.id}, ${user.id}, ${p.owner.language}, ${link.expiresAt}, ${mail ? tx`now()` : null}, ${request?.key ?? null}, ${request?.hash ?? null})`;
  return { tenant, user: { id: user.id, email: user.email }, language: p.owner.language, link };
}

export type InviteAgainRefusal = "not_found" | "no_invitation" | "suspended" | "passwords_off" | "in_use" | "email_taken";

/** What a new link changed besides: the address before a correction, and the recoveries that ended with it. */
export interface Corrected {
  was: string | null;
  ended: RecoveryRow[];
}

/**
 * A new link for an owner who has not come in yet, at the same address or a corrected one; the older link ends with it,
 * and with a correction whatever was started for the older address (`by`: who corrected it). `mail` as in createWithOwner.
 * In its transaction: `confirm` once the call is known to be allowed, `onInvited` (the logs).
 */
export async function inviteAgain(
  sql: Sql,
  tenantId: string,
  p: { email?: string | undefined; name?: string | null | undefined; language?: InvitationLanguage | undefined },
  issuedBy: string,
  mail: boolean,
  steps: { by: string; confirm: (tx: InTx) => Promise<void>; onInvited: (tx: InTx, r: Invited & Corrected) => Promise<unknown> },
): Promise<Invited | InviteAgainRefusal> {
  const r = await sql.begin(async (tx) => {
    const [t] = await tx<(TenantRow & { local_passwords: boolean })[]>`SELECT * FROM tenants WHERE id = ${tenantId} AND kind = 'customer' FOR NO KEY UPDATE`;
    if (!t) return "not_found" as const;
    // The person's row next, as a link being used takes it: a password set at this moment is seen here.
    const [person] = await tx<{ waiting: boolean }[]>`
      SELECT NOT u.disabled AND NOT ${cameIn(tx, "u")} AS waiting FROM console_users u
      WHERE u.tenant_id = ${tenantId} AND u.id = (SELECT user_id FROM tenant_owner_invitations WHERE tenant_id = ${tenantId}) FOR NO KEY UPDATE`;
    if (!person?.waiting) return "no_invitation" as const;
    const open = (await openInvitations(tx, [tenantId])).get(tenantId);
    if (!open) return "in_use" as const;
    if (t.status !== "active") return "suspended" as const;
    if (!t.local_passwords) return "passwords_off" as const;
    const email = p.email ?? open.email;
    const corrected = email.toLowerCase() !== open.email.toLowerCase();
    if (corrected) {
      const [taken] = await tx`SELECT 1 FROM console_users WHERE tenant_id = ${tenantId} AND lower(email) = lower(${email}) AND id <> ${open.user_id}`;
      if (taken) return "email_taken" as const;
    }
    await steps.confirm(tx);
    if (corrected || p.name !== undefined) {
      await tx`UPDATE console_users SET email = ${email}, name = ${p.name !== undefined ? p.name : open.name}, updated_at = now() WHERE tenant_id = ${tenantId} AND id = ${open.user_id}`;
    }
    const ended = corrected ? await endRecoveriesOf(tx, tenantId, open.user_id, steps.by) : [];
    const language = p.language ?? open.language;
    const link = await issueLink(tx, open.user_id, "invite", issuedBy);
    await tx`
      UPDATE tenant_owner_invitations SET language = ${language}, expires_at = ${link.expiresAt}, mail_due_at = ${mail ? tx`now()` : null}, mail_sent_at = NULL, mail_failed_at = NULL
      WHERE tenant_id = ${tenantId}`;
    const done = { tenant: t, user: { id: open.user_id, email }, language, link };
    await steps.onInvited(tx, { ...done, was: corrected ? open.email : null, ended });
    return done;
  });
  return r as Invited | InviteAgainRefusal;
}

/** Whether this link's e-mail left. Nothing is kept for a link replaced meanwhile. */
export async function recordInvitationMail(sql: Tx, tenantId: string, link: { expiresAt: Date }, sent: boolean): Promise<void> {
  await sql`
    UPDATE tenant_owner_invitations SET mail_due_at = NULL, mail_sent_at = ${sent ? sql`now()` : null}, mail_failed_at = ${sent ? null : sql`now()`}
    WHERE tenant_id = ${tenantId} AND expires_at = ${link.expiresAt}`;
}

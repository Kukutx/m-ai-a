/** Tenant lifecycle for operators of a multi-tenant installation. */
import type { OrganizationSector, PlatformTenant, SuspensionReason, Tenant, TenantManagement } from "@m-ai-a/protocol";
import { generateAdminKey } from "../auth/adminKey.js";
import { liftStatementLimit, type Sql } from "../db/pool.js";
import { insertAdminKey } from "../db/store.js";
import { badRequest, conflictBecause } from "../lib/errors.js";
import { dropOrganizationFrame, forgetConsoleFrame } from "../lib/consoleFrame.js";
import { newId } from "../lib/ids.js";
import { iso, isoOrNull } from "../lib/time.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
/** A transaction the caller's work joins (the logs of a lifecycle step). */
type InTx = import("postgres").TransactionSql<{}>;

export interface TenantRow {
  id: string;
  name: string;
  external_id: string | null;
  status: "active" | "suspended";
  /** How the provider looks after it (migration 069): its state only, or managed for it. */
  management: TenantManagement;
  metadata: Record<string, string>;
  created_at: Date;
  updated_at: Date;
  suspended_at: Date | null;
  /** 1.0.55 (migration 069): a customer, or the platform organization. */
  kind?: "customer" | "platform";
  /** 1.0.55 (migration 070). */
  suspension_reason: SuspensionReason | null;
  deletion_scheduled_for: Date | null;
  deletion_requested_at: Date | null;
  deletion_requested_by: string | null;
  deletion_reason: string | null;
  daily_token_ceiling: number | null;
  conversations?: string | null;
  input_tokens?: string | null;
  output_tokens?: string | null;
}

export const toTenant = (r: TenantRow): Tenant => ({
  id: r.id,
  name: r.name,
  externalId: r.external_id,
  status: r.status,
  metadata: r.metadata ?? {},
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
  suspendedAt: isoOrNull(r.suspended_at),
  usage: { conversations: Number(r.conversations ?? 0), inputTokens: Number(r.input_tokens ?? 0), outputTokens: Number(r.output_tokens ?? 0) },
  suspensionReason: r.status === "suspended" && r.suspension_reason ? { category: r.suspension_reason.category, text: r.suspension_reason.text ?? "" } : null,
  deletion: r.deletion_scheduled_for
    ? { scheduledFor: iso(r.deletion_scheduled_for), requestedAt: iso(r.deletion_requested_at ?? r.deletion_scheduled_for), requestedBy: r.deletion_requested_by ?? "", reason: r.deletion_reason ?? "" }
    : null,
  dailyTokenCeiling: r.daily_token_ceiling ?? null,
});

/** A customer as the platform API answers it: the tenant and how the provider looks after it. */
export const toPlatformTenant = (r: TenantRow): PlatformTenant => ({ ...toTenant(r), management: r.management ?? "status_only" });

/** A person (alias `u`) who has, or had, a way into the console: an invitation nobody took up is one who has none. */
export const cameIn = (sql: Tx, u: string) => sql`(${sql(u)}.password_hash IS NOT NULL OR ${sql(u)}.oidc_subject IS NOT NULL OR ${sql(u)}.last_login_at IS NOT NULL)`;
/**
 * The first owner invited (alias `u`, joined to tenant_owner_invitations) is not disabled, and neither they nor anybody
 * else can enter yet: no person of the organization came in, and it has no admin key. From then on its owners invite.
 */
export const invitationOpen = (sql: Tx, u: string) => sql`(NOT ${sql(u)}.disabled
  AND NOT EXISTS (SELECT 1 FROM console_users p WHERE p.tenant_id = ${sql(u)}.tenant_id AND ${cameIn(sql, "p")})
  AND NOT EXISTS (SELECT 1 FROM admin_keys k WHERE k.tenant_id = ${sql(u)}.tenant_id))`;

/** Tenant columns plus 30-day usage: conversations still stored; tokens of the last 30 UTC days from the usage ledger (deleted conversations included). */
const WITH_USAGE = (sql: Sql) => sql`
  t.*,
  (SELECT count(*) FROM conversations c WHERE c.tenant_id = t.id AND c.created_at >= now() - interval '30 days') AS conversations,
  (SELECT coalesce(sum(u.input_tokens), 0) FROM usage_ledger u WHERE u.tenant_id = t.id AND u.day > (now() AT TIME ZONE 'UTC')::date - 30) AS input_tokens,
  (SELECT coalesce(sum(u.output_tokens), 0) FROM usage_ledger u WHERE u.tenant_id = t.id AND u.day > (now() AT TIME ZONE 'UTC')::date - 30) AS output_tokens`;

export async function listTenants(
  sql: Sql,
  p: {
    limit: number;
    cursor?: string | undefined;
    status?: "active" | "suspended" | undefined;
    externalId?: string | undefined;
    q?: string | undefined;
    management?: TenantManagement | undefined;
    /** `open`: only those whose first owner, invited, has not come in; `none`: only the others. */
    ownerInvitation?: "open" | "none" | undefined;
  },
): Promise<{ items: TenantRow[]; nextCursor: string | null }> {
  // Tenant ids are ULIDs: id order is creation order and a stable cursor.
  const rows = await sql<TenantRow[]>`
    SELECT ${WITH_USAGE(sql)} FROM tenants t
    WHERE t.kind = 'customer'
      ${p.cursor ? sql`AND t.id > ${p.cursor}` : sql``}
      ${p.status ? sql`AND t.status = ${p.status}` : sql``}
      ${p.management ? sql`AND t.management = ${p.management}` : sql``}
      ${p.ownerInvitation ? sql`AND ${p.ownerInvitation === "open" ? sql`` : sql`NOT`} EXISTS (
        SELECT 1 FROM tenant_owner_invitations i JOIN console_users u ON u.tenant_id = i.tenant_id AND u.id = i.user_id
        WHERE i.tenant_id = t.id AND ${invitationOpen(sql, "u")})` : sql``}
      ${p.externalId ? sql`AND t.external_id = ${p.externalId}` : sql``}
      ${p.q ? sql`AND t.name ILIKE ${`%${p.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}` : sql``}
    ORDER BY t.id LIMIT ${p.limit + 1}`;
  const more = rows.length > p.limit;
  const items = more ? rows.slice(0, p.limit) : rows;
  return { items, nextCursor: more ? items.at(-1)!.id : null };
}

export async function getTenant(sql: Sql, id: string): Promise<TenantRow | null> {
  const [row] = await sql<TenantRow[]>`SELECT ${WITH_USAGE(sql)} FROM tenants t WHERE t.id = ${id}`;
  return row ?? null;
}

/** A new customer's row. A sector given is a person's choice (`sector_chosen_at`); the management mode is set apart (setManagement). */
export async function insertTenant(
  tx: InTx,
  p: { name: string; externalId: string | null; metadata: Record<string, string>; sector?: OrganizationSector | undefined },
): Promise<TenantRow> {
  // Saved in between by another request with the same identifier: told as the check before it does.
  try {
    const [row] = await tx.savepoint(
      (sp) => sp<TenantRow[]>`
        INSERT INTO tenants (id, name, external_id, metadata ${p.sector ? sp`, sector, sector_chosen_at` : sp``})
        VALUES (${newId("ten")}, ${p.name}, ${p.externalId}, ${sp.json(p.metadata)} ${p.sector ? sp`, ${p.sector}, now()` : sp``})
        RETURNING *`,
    );
    return row!;
  } catch (err) {
    const e = err as { code?: string; constraint_name?: string };
    if (e.code === "23505" && p.externalId) throw conflictBecause(`a tenant with externalId ${p.externalId} already exists`, "external_id_taken");
    throw err;
  }
}

/** The first admin key of a new customer, shown once. */
export async function firstAdminKey(tx: InTx, tenantId: string, name: string): Promise<string> {
  const k = generateAdminKey();
  await insertAdminKey(tx, tenantId, name, k.hash, k.prefix);
  return k.key;
}

/** A new customer with its first admin key, both or neither. */
export async function createTenantWithKey(
  sql: Sql,
  { adminKeyName, ...p }: Parameters<typeof insertTenant>[1] & { adminKeyName: string },
): Promise<{ tenant: TenantRow; key: string }> {
  return sql.begin(async (tx) => {
    const tenant = await insertTenant(tx, p);
    return { tenant, key: await firstAdminKey(tx, tenant.id, adminKeyName) };
  }) as Promise<{ tenant: TenantRow; key: string }>;
}

/** Whether another customer has this name, whatever its case and the spaces around it. */
export async function nameInUse(sql: Tx, name: string, exceptId: string): Promise<boolean> {
  const [r] = await sql`SELECT 1 FROM tenants WHERE kind = 'customer' AND lower(btrim(name)) = lower(btrim(${name})) AND id <> ${exceptId} LIMIT 1`;
  return !!r;
}

export interface TenantChange {
  name?: string | undefined;
  externalId?: string | null | undefined;
  metadata?: Record<string, string> | undefined;
  status?: "active" | "suspended" | undefined;
  /** With the suspension (1.0.55); kept while suspended, cleared on reactivation. */
  suspensionReason?: SuspensionReason | undefined;
  /** `null` removes the ceiling. */
  dailyTokenCeiling?: number | null | undefined;
}

/**
 * Rename, relabel, suspend (with a reason, ending its answers and quality-test runs in progress), reactivate, or set
 * the daily token ceiling. Under the row's lock: a reactivation is refused while a deletion is scheduled (409
 * `deletion_scheduled`: cancel it first), a suspension reason is refused for an organization that stays active (400
 * `not_suspended`), and `beforeSuspend` runs when an active organization is suspended (a confirmation it needs).
 */
export async function updateTenant(sql: Sql, id: string, p: TenantChange, beforeSuspend?: (tx: InTx) => Promise<unknown>): Promise<TenantRow | null> {
  const found = await sql.begin(async (tx) => {
    const [t] = await tx<{ status: string; deletion_scheduled_for: Date | null }[]>`
      SELECT status, deletion_scheduled_for FROM tenants WHERE id = ${id} FOR UPDATE`;
    if (!t) return false;
    const status = p.status ?? t.status;
    if (status === "active" && t.deletion_scheduled_for) {
      throw conflictBecause("this organization's deletion is scheduled: cancel the deletion before reactivating it", "deletion_scheduled", {
        scheduledFor: t.deletion_scheduled_for.toISOString(),
      });
    }
    if (p.suspensionReason && status !== "suspended") {
      throw badRequest("a suspension reason goes with the suspension (status: suspended)", { reason: "not_suspended" });
    }
    if (status === "suspended" && t.status !== "suspended") await beforeSuspend?.(tx);
    const reason = p.suspensionReason ? tx.json({ category: p.suspensionReason.category, text: p.suspensionReason.text } as never) : null;
    await tx`
      UPDATE tenants SET
        name = coalesce(${p.name ?? null}, name),
        external_id = ${p.externalId === undefined ? tx`external_id` : p.externalId},
        metadata = ${p.metadata === undefined ? tx`metadata` : tx.json(p.metadata)},
        status = coalesce(${p.status ?? null}, status),
        suspended_at = CASE WHEN ${p.status ?? null}::text = 'suspended' AND status <> 'suspended' THEN now()
                            WHEN ${p.status ?? null}::text = 'active' THEN NULL ELSE suspended_at END,
        suspension_reason = ${status === "active" ? null : reason ?? tx`suspension_reason`},
        daily_token_ceiling = ${p.dailyTokenCeiling === undefined ? tx`daily_token_ceiling` : p.dailyTokenCeiling},
        updated_at = now()
      WHERE id = ${id}`;
    // Suspended, it stops answering: its answers in progress end at their executor's next heartbeat, on any instance,
    // and those queued never start; so do its quality-test runs, as an owner's Cancel ends them. Its queued jobs wait
    // (JobWorker) until it is reactivated.
    if (p.status === "suspended") {
      await tx`UPDATE runs SET status = 'cancelled' WHERE tenant_id = ${id} AND status IN ('queued', 'running')`;
      await tx`UPDATE eval_runs SET status = 'cancelled', finished_at = now() WHERE tenant_id = ${id} AND status IN ('queued', 'running')`;
    }
    return true;
  });
  return found ? getTenant(sql, id) : null;
}

/** Why a deletion cannot be scheduled. */
export type ScheduleRefusal = "not_found" | "active" | "name_mismatch" | "already_scheduled";

/**
 * Schedules the deletion of a suspended organization `days` ahead (TENANT_DELETION_DAYS), with the name typed again
 * exactly and the reason; `onScheduled` runs in the same transaction (the logs). Cancellable until then.
 */
export async function scheduleDeletion(
  sql: Sql,
  id: string,
  p: { confirmName: string; reason: string; requestedBy: string; days: number },
  onScheduled?: (tx: InTx, t: TenantRow) => Promise<unknown>,
): Promise<TenantRow | ScheduleRefusal> {
  const r = await sql.begin(async (tx) => {
    const [t] = await tx<{ name: string; status: string; deletion_scheduled_for: Date | null }[]>`
      SELECT name, status, deletion_scheduled_for FROM tenants WHERE id = ${id} AND kind = 'customer' FOR UPDATE`;
    if (!t) return "not_found" as const;
    if (t.status !== "suspended") return "active" as const;
    // Exactly the name, as mature products ask: no trimming, no case folding.
    if (p.confirmName !== t.name) return "name_mismatch" as const;
    if (t.deletion_scheduled_for) return "already_scheduled" as const;
    await tx`
      UPDATE tenants SET deletion_scheduled_for = now() + make_interval(days => ${p.days}), deletion_requested_at = now(),
        deletion_requested_by = ${p.requestedBy.slice(0, 200)}, deletion_reason = ${p.reason}, updated_at = now()
      WHERE id = ${id}`;
    const row = (await getTenant(tx as unknown as Sql, id))!;
    await onScheduled?.(tx, row);
    return row;
  });
  return r as TenantRow | ScheduleRefusal;
}

/** Cancels a scheduled deletion; the organization stays suspended. Null when there is none to cancel. */
export async function cancelDeletion(sql: Sql, id: string, onCancelled?: (tx: InTx, t: TenantRow, was: Date) => Promise<unknown>): Promise<TenantRow | "not_found" | null> {
  const r = await sql.begin(async (tx) => {
    const [t] = await tx<{ deletion_scheduled_for: Date | null }[]>`SELECT deletion_scheduled_for FROM tenants WHERE id = ${id} AND kind = 'customer' FOR UPDATE`;
    if (!t) return "not_found" as const;
    if (!t.deletion_scheduled_for) return null;
    await tx`
      UPDATE tenants SET deletion_scheduled_for = NULL, deletion_requested_at = NULL, deletion_requested_by = NULL,
        deletion_reason = NULL, updated_at = now()
      WHERE id = ${id}`;
    const row = (await getTenant(tx as unknown as Sql, id))!;
    await onCancelled?.(tx, row, t.deletion_scheduled_for);
    return row;
  });
  return r as TenantRow | "not_found" | null;
}

/** Organizations whose deletion time has passed and that are still suspended, oldest first. */
export async function dueDeletions(sql: Sql, limit = 20): Promise<{ id: string; name: string }[]> {
  return sql<{ id: string; name: string }[]>`
    SELECT id, name FROM tenants
    WHERE deletion_scheduled_for IS NOT NULL AND deletion_scheduled_for <= now() AND status = 'suspended' AND kind = 'customer'
    ORDER BY deletion_scheduled_for, id LIMIT ${limit}`;
}

/**
 * Sets how the provider looks after a customer (never the platform organization), under the customer's row lock, so
 * that the support grants it ends and a request made at that moment go one after the other. The value before, or null
 * when there is no such customer.
 */
export async function setManagement(
  tx: Tx,
  id: string,
  management: TenantManagement,
  /** Called under the lock before a change (a confirmation the change needs). */
  beforeChange?: (before: TenantManagement) => Promise<void>,
): Promise<{ before: TenantManagement } | null> {
  const [t] = await tx<{ management: TenantManagement }[]>`SELECT management FROM tenants WHERE id = ${id} AND kind = 'customer' FOR NO KEY UPDATE`;
  if (!t) return null;
  if (t.management === management) return { before: t.management };
  await beforeChange?.(t.management);
  await tx`UPDATE tenants SET management = ${management}, updated_at = now() WHERE id = ${id}`;
  return { before: t.management };
}

/** Whether the provider manages this customer for it. */
export async function isManaged(sql: Tx, id: string): Promise<boolean> {
  const [t] = await sql<{ managed: boolean }[]>`SELECT management = 'managed' AS managed FROM tenants WHERE id = ${id} AND kind = 'customer'`;
  return t?.managed ?? false;
}

/** Tables keyed by tenant without a cascading foreign key to tenants. */
const LOOSE_TABLES = ["jobs", "job_turns"] as const;

export type DeleteResult = "deleted" | "not_found" | "active" | "not_due";

/** Work in the deleting transaction: before the tenant's rows go (a log entry that outlives it), and after (a check). */
export interface DeletionHooks {
  beforeDelete?: (tx: InTx, t: { id: string; name: string }) => Promise<unknown>;
  /** After the rows went, before the commit: a throw undoes the whole deletion. */
  afterDelete?: (tx: InTx, t: { id: string; name: string }) => Promise<unknown>;
}

/**
 * Delete a customer and everything it owns, as its scheduled deletion does (lifecycleJobs.ts). It must be suspended
 * first. With `due`, only once its scheduled deletion time has passed (`not_due` otherwise: none scheduled, cancelled
 * meanwhile, or not yet). The hooks run in the same transaction.
 */
export async function deleteTenant(sql: Sql, id: string, o: { due?: boolean } & DeletionHooks = {}): Promise<DeleteResult> {
  let result: DeleteResult;
  try {
    result = await deleteTenantOnce(sql, id, o);
  } catch (err) {
    // One of its runs storing its tokens at that moment (the usage ledger's trigger) can deadlock with the cascade:
    // Postgres stops one side, and this is tried once more.
    if ((err as { code?: string }).code !== "40P01") throw err;
    result = await deleteTenantOnce(sql, id, o);
  }
  // Its part of the frame is gone: this instance's consoles and pictures read it again.
  if (result === "deleted") forgetConsoleFrame();
  return result;
}

function deleteTenantOnce(sql: Sql, id: string, o: { due?: boolean } & DeletionHooks): Promise<DeleteResult> {
  return sql.begin(async (tx) => {
    // The delete takes everything the organization holds, however much.
    await liftStatementLimit(tx);
    const [t] = await tx<{ name: string; status: string; due: boolean }[]>`
      SELECT name, status, coalesce(deletion_scheduled_for <= now(), false) AS due FROM tenants WHERE id = ${id} AND kind = 'customer' FOR UPDATE`;
    if (!t) return "not_found";
    if (t.status !== "suspended") return "active";
    if (o.due && !t.due) return "not_due";
    await o.beforeDelete?.(tx, { id, name: t.name });
    for (const table of LOOSE_TABLES) await tx`DELETE FROM ${tx(table)} WHERE tenant_id = ${id}`;
    // The installation's settings stay; what this tenant put in the frame goes, and so does the name of its person who
    // last saved them.
    await dropOrganizationFrame(tx, id);
    await tx`UPDATE instance_settings SET updated_by = NULL, updated_by_tenant = NULL WHERE updated_by_tenant = ${id}`;
    // Conversations cascade to messages, runs and events; sources to documents and chunks.
    await tx`DELETE FROM tenants WHERE id = ${id}`;
    await o.afterDelete?.(tx, { id, name: t.name });
    return "deleted";
  }) as Promise<DeleteResult>;
}

export async function issueAdminKey(sql: Sql, tenantId: string, name: string): Promise<{ id: string; key: string; prefix: string }> {
  const k = generateAdminKey();
  const id = await insertAdminKey(sql, tenantId, name, k.hash, k.prefix);
  return { id, key: k.key, prefix: k.prefix };
}

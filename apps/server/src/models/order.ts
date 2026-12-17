// Saved model orders: per tenant and alias, which deployments to try first and which to leave out.
import type { ModelOrder, ModelOrderInput } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { savedMeanwhile } from "../lib/errors.js";
import { iso } from "../lib/time.js";

interface ModelOrderRow {
  alias: string;
  deployment_ids: string[];
  unused_ids: string[];
  /** 081: see Revision. */
  revision: number;
  updated_at: Date;
}

const toModelOrder = (r: ModelOrderRow): ModelOrder => ({ alias: r.alias, order: r.deployment_ids, unused: r.unused_ids, revision: r.revision ?? 0, updatedAt: iso(r.updated_at) });

export async function listModelOrders(sql: Sql, tenantId: string): Promise<ModelOrder[]> {
  const rows = await sql<ModelOrderRow[]>`
    SELECT alias, deployment_ids, unused_ids, revision, updated_at FROM model_orders WHERE tenant_id = ${tenantId} ORDER BY alias`;
  return rows.map(toModelOrder);
}

/** The alias's saved order, or null. */
export async function getModelOrder(sql: Sql, tenantId: string, alias: string): Promise<ModelOrder | null> {
  const [row] = await sql<ModelOrderRow[]>`
    SELECT alias, deployment_ids, unused_ids, revision, updated_at FROM model_orders WHERE tenant_id = ${tenantId} AND alias = ${alias}`;
  return row ? toModelOrder(row) : null;
}

/**
 * Saves the order in one statement. `input.revision`: the order's as the caller read it (0: none saved); an order is
 * created only from 0 and replaced only from its own revision, checked on the row as the statement locks it (the insert
 * is tried for an existing order too, to reach that check), so of two saves sent from the same revision one is saved
 * and the other refused (409 `changed`). Left out: no check.
 */
export async function saveModelOrder(sql: Sql, tenantId: string, alias: string, input: ModelOrderInput): Promise<ModelOrder> {
  const order = [...new Set(input.order)];
  const unused = [...new Set(input.unused)];
  const sent = input.revision ?? null;
  const [row] = await sql<ModelOrderRow[]>`
    INSERT INTO model_orders (tenant_id, alias, deployment_ids, unused_ids, revision)
    SELECT ${tenantId}, ${alias}, ${order}, ${unused}, 1
    WHERE coalesce(${sent}::int, 0) = 0 OR EXISTS (SELECT 1 FROM model_orders WHERE tenant_id = ${tenantId} AND alias = ${alias})
    ON CONFLICT (tenant_id, alias) DO UPDATE SET deployment_ids = EXCLUDED.deployment_ids, unused_ids = EXCLUDED.unused_ids,
      revision = model_orders.revision + 1, updated_at = now()
    WHERE ${sent}::int IS NULL OR model_orders.revision = ${sent}::int
    RETURNING alias, deployment_ids, unused_ids, revision, updated_at`;
  if (row) return toModelOrder(row);
  // Nothing written: sent from another revision than the one saved (0 when the order was deleted meanwhile).
  throw savedMeanwhile("model order", (await getModelOrder(sql, tenantId, alias))?.revision ?? 0);
}

/** False when the alias had no saved order. */
export async function deleteModelOrder(sql: Sql, tenantId: string, alias: string): Promise<boolean> {
  const rows = await sql`DELETE FROM model_orders WHERE tenant_id = ${tenantId} AND alias = ${alias} RETURNING alias`;
  return rows.length > 0;
}

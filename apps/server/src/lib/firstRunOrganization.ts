/**
 * The organization the first setup makes (cli/seed.ts) and the name it gives it. Until it has another name (only the
 * platform API names organizations), the console does not show that name: «Owner · Default» says nothing to anyone.
 */
import type { Sql } from "../db/pool.js";
import { readInstanceSetting, writeInstanceSetting } from "./instanceSettings.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const FIRST_RUN_ORGANIZATION = "Default";
const KEY = "first-run-organization";

/** Remembers which organization the first setup made (no tenant saves it: the installation's setup does). */
export async function markFirstRunOrganization(sql: Tx, tenantId: string): Promise<void> {
  await writeInstanceSetting(sql, KEY, { tenantId, name: FIRST_RUN_ORGANIZATION }, { name: "setup", tenantId: null });
}

/**
 * Whether this organization still has the name the first setup gave it. An installation set up before 1.0.55 has no
 * mark: there the first setup's organization is the one alone in the installation with that name, while no platform
 * API (the only way to make or rename organizations) is on.
 */
export async function hasFirstRunName(sql: Tx, tenant: { id: string; name: string }, platformApi: boolean): Promise<boolean> {
  const mark = (await readInstanceSetting(sql, KEY)).value as { tenantId?: unknown; name?: unknown };
  if (typeof mark.tenantId === "string") return mark.tenantId === tenant.id && mark.name === tenant.name;
  if (platformApi || tenant.name !== FIRST_RUN_ORGANIZATION) return false;
  const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM (SELECT 1 FROM tenants LIMIT 2) t`;
  return r!.n === 1;
}

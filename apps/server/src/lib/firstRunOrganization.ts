/**
 * The organization the first setup makes (cli/seed.ts) and the name it gives it. Until it has another name (only the
 * platform API names organizations), the console does not show that name: «Owner · Default» says nothing to anyone.
 */
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { hasPlatformDefaultName, platformApiOn } from "../platform/organization.js";
import { readBrand } from "./brand.js";
import { readInstanceSetting, writeInstanceSetting } from "./instanceSettings.js";
import { readSignInPage, signInPageFor } from "./signInPage.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
/** What says whether the platform API is on (platformApiOn): PLATFORM_API, else the token. */
type ApiConfig = Pick<Config, "PLATFORM_API" | "PLATFORM_ADMIN_TOKEN">;

export const FIRST_RUN_ORGANIZATION = "Default";
/** The product's own name, as the console writes it (static/admin/lib/brand.js PRODUCT_NAME). */
export const PRODUCT_NAME = "M-AI-A";
const KEY = "first-run-organization";

/**
 * Remembers which organization the first setup made and the name it gave it (since 1.0.55 in the seed's language, see
 * cli/seed.ts); no tenant saves it: the installation's setup does.
 */
export async function markFirstRunOrganization(sql: Tx, tenantId: string, name: string = FIRST_RUN_ORGANIZATION): Promise<void> {
  await writeInstanceSetting(sql, KEY, { tenantId, name }, { name: "setup", tenantId: null });
}

/**
 * Whether this organization still has the name the first setup gave it, and is the installation's only one: with
 * several, even the setup's name tells them apart. An installation set up before 1.0.55 has no mark: there the first
 * setup's organization is the only one, named «Default», while no platform API (the only way to make or rename
 * organizations) is on.
 */
export async function hasFirstRunName(sql: Tx, tenant: { id: string; name: string }, cfg: ApiConfig): Promise<boolean> {
  const mark = (await readInstanceSetting(sql, KEY)).value as { tenantId?: unknown; name?: unknown };
  if (typeof mark.tenantId === "string") {
    if (mark.tenantId !== tenant.id || mark.name !== tenant.name) return false;
  } else if (platformApiOn(cfg) || tenant.name !== FIRST_RUN_ORGANIZATION) return false;
  const [r] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM (SELECT 1 FROM tenants LIMIT 2) t`;
  return r!.n === 1;
}

/**
 * The organization's name as the console's e-mails and authenticator apps give it: while it still has the first
 * setup's name, or the one the provider's own organization is made with, the name the console itself shows (its brand,
 * the sign-in page's unless another organization saved it, else the product's, as in the console's brandName); with a
 * name of its own, or a customer's beside other organizations, that name.
 */
export async function organizationForPeople(sql: Tx, tenant: { id: string; name: string }, cfg: ApiConfig): Promise<string> {
  if (!(await hasPlatformDefaultName(sql, tenant)) && !(await hasFirstRunName(sql, tenant, cfg))) return tenant.name;
  return (await readBrand(sql, tenant.id)).name?.trim() || signInPageFor(await readSignInPage(sql), tenant.id).logoName?.trim() || PRODUCT_NAME;
}

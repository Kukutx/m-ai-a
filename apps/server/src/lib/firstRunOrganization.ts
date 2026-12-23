/**
 * The organization the first setup makes (cli/seed.ts) and the name it gives it. Until it has another name (only the
 * platform API names organizations), the console does not show that name: «Owner · Default» says nothing to anyone.
 */
import type { Sql } from "../db/pool.js";
import { hasPlatformDefaultName, isCustomer } from "../platform/organization.js";
import { readBrand } from "./brand.js";
import { readInstanceSetting, writeInstanceSetting } from "./instanceSettings.js";
import { readSignInPage, signInPageFor } from "./signInPage.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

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
 * Whether this organization still has the name the first setup gave it. That name says nothing to a person, also
 * beside other organizations and with the platform API on (since 1.0.57). An installation set up before 1.0.55 has no
 * mark: there it is the oldest customer organization, while it is named «Default».
 */
export async function hasFirstRunName(sql: Tx, tenant: { id: string; name: string }): Promise<boolean> {
  const mark = (await readInstanceSetting(sql, KEY)).value as { tenantId?: unknown; name?: unknown };
  if (typeof mark.tenantId === "string") return mark.tenantId === tenant.id && mark.name === tenant.name;
  if (tenant.name !== FIRST_RUN_ORGANIZATION) return false;
  const [first] = await sql<{ id: string }[]>`SELECT id FROM tenants t WHERE ${isCustomer(sql)} ORDER BY created_at, id LIMIT 1`;
  return first?.id === tenant.id;
}

/**
 * The name the console itself shows to an organization's people: its brand, the sign-in page's unless another
 * organization saved it, else the product's (as in the console's brandName).
 */
export async function consoleNameFor(sql: Tx, tenantId: string): Promise<string> {
  return (await readBrand(sql, tenantId)).name?.trim() || signInPageFor(await readSignInPage(sql), tenantId).logoName?.trim() || PRODUCT_NAME;
}

/**
 * The organization's name as the console gives it to people (e-mails, authenticator apps, the page of an invitation):
 * while it still has the first setup's name, or the one the provider's own organization is made with, the name the
 * console itself shows; else its own.
 */
export async function organizationForPeople(sql: Tx, tenant: { id: string; name: string }): Promise<string> {
  const unnamed = (await hasPlatformDefaultName(sql, tenant)) || (await hasFirstRunName(sql, tenant));
  return unnamed ? consoleNameFor(sql, tenant.id) : tenant.name;
}

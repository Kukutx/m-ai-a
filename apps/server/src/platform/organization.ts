/**
 * The platform organization (1.0.55): the one organization of `kind = 'platform'`, whose people are the provider's
 * operators. It exists only where the platform API is on, made on first need; a self-hosted installation for one
 * customer has none and keeps its behaviour. Customers are `kind = 'customer'`: code that counts or picks
 * organizations reads only those (customerTenants).
 */
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { newId } from "../lib/ids.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** Whether the platform API answers: PLATFORM_API, or, unset, as before 1.0.55: when PLATFORM_ADMIN_TOKEN is set. */
export const platformApiOn = (cfg: Pick<Config, "PLATFORM_API" | "PLATFORM_ADMIN_TOKEN">): boolean =>
  cfg.PLATFORM_API ? cfg.PLATFORM_API === "on" : !!cfg.PLATFORM_ADMIN_TOKEN;

/** The platform organization's name until someone renames it. */
export const PLATFORM_ORGANIZATION_NAME = "Platform operators";

/** A condition on a tenants alias (`t`): a customer, never the platform organization. */
export const isCustomer = (sql: Tx, alias = "t") => sql`${sql(alias)}.kind = 'customer'`;

/** The platform organization's id, or null when there is none yet. */
export async function platformOrganizationId(sql: Tx): Promise<string | null> {
  const [r] = await sql<{ id: string }[]>`SELECT id FROM tenants WHERE kind = 'platform'`;
  return r?.id ?? null;
}

/** The platform organization, made when it does not exist yet (two at once: one is made, both get it). */
export async function ensurePlatformOrganization(sql: Tx): Promise<{ id: string; name: string }> {
  const [made] = await sql<{ id: string; name: string }[]>`
    INSERT INTO tenants (id, name, kind) VALUES (${newId("ten")}, ${PLATFORM_ORGANIZATION_NAME}, 'platform')
    ON CONFLICT (kind) WHERE kind = 'platform' DO NOTHING
    RETURNING id, name`;
  if (made) return made;
  const [r] = await sql<{ id: string; name: string }[]>`SELECT id, name FROM tenants WHERE kind = 'platform'`;
  return r!;
}

/** Whether this is the platform organization under the name it was made with: English in every language, it says nothing to a person. */
export const hasPlatformDefaultName = async (sql: Tx, tenant: { id: string; name: string }): Promise<boolean> =>
  tenant.name === PLATFORM_ORGANIZATION_NAME && (await isPlatformOrganization(sql, tenant.id));

/** Whether `tenantId` is the platform organization. */
export async function isPlatformOrganization(sql: Tx, tenantId: string): Promise<boolean> {
  const [r] = await sql<{ platform: boolean }[]>`SELECT kind = 'platform' AS platform FROM tenants WHERE id = ${tenantId}`;
  return r?.platform ?? false;
}

/** A person's platform role (only the platform organization's people have one). */
export async function platformRoleOf(sql: Tx, userId: string): Promise<import("@m-ai-a/protocol").PlatformRole | null> {
  const [r] = await sql<{ platform_role: import("@m-ai-a/protocol").PlatformRole | null }[]>`SELECT platform_role FROM console_users WHERE id = ${userId}`;
  return r?.platform_role ?? null;
}

const RULES: Record<string, string> = {
  address_is_operator: "this address is an operator's of the provider: an operator holds no customer membership",
  address_in_customer: "a customer organization has this address: an operator holds no customer membership",
  platform_organization: "the platform organization cannot be changed this way",
  platform_role_required: "the platform organization's people are added only through the platform API",
  platform_role_outside: "only the platform organization's people hold a platform role",
  platform_auto_provision: "the platform organization's single sign-on creates no accounts: leave the role for new accounts empty",
};

/** A refusal of migration 069's rules (raised by the database), as the answer's message and reason; null for any other error. */
export function platformRuleRefusal(err: unknown): { message: string; reason: string } | null {
  const e = err as { code?: unknown; detail?: unknown } | null;
  if (e?.code !== "P0001" || typeof e.detail !== "string" || !(e.detail in RULES)) return null;
  return { message: RULES[e.detail]!, reason: e.detail };
}

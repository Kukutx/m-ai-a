import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { randomToken } from "../lib/ids.js";
import { sha256 } from "../lib/crypto.js";

export const ADMIN_KEY_PREFIX = "ga_admin_";

export const MCP_KEY_PREFIX = "ga_mcp_";

/** Keys with the admin scope start with ga_admin_, MCP-only keys with ga_mcp_. */
export function generateAdminKey(scopes: string[] = ["admin"]): { key: string; hash: Buffer; prefix: string } {
  const p = scopes.includes("admin") ? ADMIN_KEY_PREFIX : MCP_KEY_PREFIX;
  const key = p + randomToken(32);
  return { key, hash: sha256(key), prefix: key.slice(0, p.length + 6) };
}

/** Whether a key or console session has this prefix (ga_admin_, ga_mcp_, ga_cs_). */
export const hasKeyPrefix = (key: string, prefix: string): boolean => key.startsWith(prefix);

export const isApiKey = (key: string): boolean => hasKeyPrefix(key, ADMIN_KEY_PREFIX) || hasKeyPrefix(key, MCP_KEY_PREFIX);

export const hashAdminKey = (key: string): Buffer => sha256(key);

/**
 * Keys made before 1.0.45 have another prefix and are refused, whoever still uses them: one warning each, at start,
 * until they are revoked. The key an installation began with may be one. Returns how many.
 */
export async function logRefusedKeys(sql: Sql, log: Pick<Logger, "warn">): Promise<number> {
  const rows = await sql<{ id: string; tenant_id: string; name: string; prefix: string; last_used_at: Date | null }[]>`
    SELECT id, tenant_id, name, prefix, last_used_at FROM admin_keys
    WHERE revoked_at IS NULL AND NOT starts_with(prefix, ${ADMIN_KEY_PREFIX}) AND NOT starts_with(prefix, ${MCP_KEY_PREFIX}) ORDER BY created_at`;
  for (const k of rows) {
    log.warn(
      { id: k.id, tenantId: k.tenant_id, name: k.name, prefix: k.prefix, lastUsedAt: k.last_used_at },
      "an API key made before 1.0.45 is no longer accepted: make a new one in the console (Settings, API keys) or with `node dist/cli/seed.js --new-admin-key`, give it to whoever used this one, then revoke this one",
    );
  }
  return rows.length;
}

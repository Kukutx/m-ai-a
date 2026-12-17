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

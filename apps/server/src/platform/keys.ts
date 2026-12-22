/**
 * Named platform keys (1.0.55): automation of the platform API with a role (never one that manages operators or
 * keys, deletes or enters a customer) and an expiry. Only the hash is kept; the key is shown once. They open
 * /v1/platform only: not /v1/admin, not /mcp.
 */
import { platformKeyPermissions, type PlatformApiKey, type PlatformKeyRole } from "@m-ai-a/protocol";
import type { PlatformActor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { sha256 } from "../lib/crypto.js";
import { newId, randomToken } from "../lib/ids.js";
import { iso, isoOrNull } from "../lib/time.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const PLATFORM_KEY_PREFIX = "ga_platform_";

interface Row {
  id: string;
  name: string;
  role: PlatformKeyRole;
  prefix: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: Date;
  expires_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

const toKey = (r: Row): PlatformApiKey => ({
  id: r.id,
  name: r.name,
  role: r.role,
  prefix: r.prefix,
  createdAt: iso(r.created_at),
  createdBy: r.created_by ? { id: r.created_by, name: r.created_by_name } : null,
  expiresAt: iso(r.expires_at),
  lastUsedAt: isoOrNull(r.last_used_at),
  revokedAt: isoOrNull(r.revoked_at),
});

const SELECT = (sql: Tx) => sql`
  SELECT k.id, k.name, k.role, k.prefix, k.created_by, coalesce(u.name, u.email) AS created_by_name, k.created_at, k.expires_at, k.last_used_at, k.revoked_at
  FROM platform_keys k LEFT JOIN console_users u ON u.id = k.created_by`;

/** Newest first, revoked and expired ones included (they say so). */
export async function listPlatformKeys(sql: Tx): Promise<PlatformApiKey[]> {
  return (await sql<Row[]>`${SELECT(sql)} ORDER BY k.id DESC`).map(toKey);
}

export async function createPlatformKey(sql: Tx, p: { name: string; role: PlatformKeyRole; days: number; createdBy: string | null }): Promise<{ apiKey: PlatformApiKey; key: string }> {
  const key = PLATFORM_KEY_PREFIX + randomToken(32);
  const id = newId("plk");
  await sql`
    INSERT INTO platform_keys (id, name, role, key_hash, prefix, created_by, expires_at)
    VALUES (${id}, ${p.name}, ${p.role}, ${sha256(key)}, ${key.slice(0, PLATFORM_KEY_PREFIX.length + 6)}, ${p.createdBy},
            now() + make_interval(days => ${p.days}))`;
  const [r] = await sql<Row[]>`${SELECT(sql)} WHERE k.id = ${id}`;
  return { apiKey: toKey(r!), key };
}

/** Revokes a key; false when there is none of that id (or it was revoked already). */
export async function revokePlatformKey(sql: Tx, id: string): Promise<boolean> {
  const rows = await sql`UPDATE platform_keys SET revoked_at = now() WHERE id = ${id} AND revoked_at IS NULL RETURNING 1`;
  return rows.length > 0;
}

/** The caller of a platform key: alive (not revoked, not expired). Last use is written at most once a minute. */
export async function platformKeyActor(sql: Tx, token: string, platformId: string | null): Promise<PlatformActor | null> {
  if (!token.startsWith(PLATFORM_KEY_PREFIX)) return null;
  const [r] = await sql<{ id: string; name: string; role: PlatformKeyRole; last_used_at: Date | null }[]>`
    SELECT id, name, role, last_used_at FROM platform_keys
    WHERE key_hash = ${sha256(token)} AND revoked_at IS NULL AND expires_at > now()`;
  if (!r) return null;
  if (!r.last_used_at || Date.now() - r.last_used_at.getTime() > 60_000) await sql`UPDATE platform_keys SET last_used_at = now() WHERE id = ${r.id}`;
  return { kind: "key", id: r.id, name: r.name, email: null, role: r.role, permissions: new Set(platformKeyPermissions(r.role)), tenantId: platformId };
}

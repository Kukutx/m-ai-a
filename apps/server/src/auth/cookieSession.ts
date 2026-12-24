/**
 * The console's session in the browser's cookie (the new console; ADR 0008): its rows, how one is found, the hand-over
 * of a bearer session, a key's session, and the proofs of confirming again. The HTTP side (the cookie, the checks on
 * every request) is in http/consoleSession.ts.
 *
 * - A cookie session's token has its own prefix (ga_cc_) and is stored as SHA-256, like a bearer session's. It is found
 *   only among rows carried by the cookie: a bearer token never works as a cookie, nor a cookie token in Authorization.
 * - It belongs to a person or to an admin key. A key's session acts as the key does (owner), ends with the key's
 *   revocation and with its organization's suspension, and lasts CONSOLE_SESSION_HOURS like any other.
 * - It ends after CONSOLE_IDLE_MINUTES without a request (the console's pages keep it alive while open), besides the
 *   conditions of a bearer session (expiry, a disabled person, a suspended organization, passwords turned off).
 */
import { createHash } from "node:crypto";
import type { Sql } from "../db/pool.js";
import { sha256 } from "../lib/crypto.js";
import { randomToken } from "../lib/ids.js";
import { ADMIN_KEY_PREFIX, hasKeyPrefix, hashAdminKey } from "./adminKey.js";
import type { SecondFactor, SignInMethod } from "./console.js";
import { scopable } from "./permissions.js";
import type { Role } from "@m-ai-a/protocol";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const COOKIE_SESSION_PREFIX = "ga_cc_";
/** A cookie session token as issued: the prefix and 32 random bytes in base64url. */
export const COOKIE_TOKEN_SHAPE = /^ga_cc_[A-Za-z0-9_-]{43}$/;
/** How long a proof of confirming again lasts. */
export const PROOF_SECONDS = 120;

export type SessionMethod = SignInMethod | "key";

/** A live session held in the cookie, as every request with the cookie needs it. */
export interface CookieSession {
  tokenHash: Buffer;
  publicId: string;
  method: SessionMethod;
  factor: SecondFactor | null;
  expiresAt: Date;
  tenantId: string;
  /** The person (null for a key's session). */
  userId: string | null;
  /** The admin key (null for a person's session). */
  keyId: string | null;
  /** Who acts: the person's e-mail and role, or the key's name (a key acts as an owner). */
  name: string | null;
  email: string | null;
  role: Role;
  /** The sites a person is limited to, as in Authorization (1.0.51); null or absent: every site (a key: always). */
  widgetScope?: string[] | null;
}

/** A new public id: random, not the token; the console names its tab's session with it. */
export const newPublicId = (): string => `ses_${randomToken(18)}`;

interface Row {
  token_hash: Buffer;
  public_id: string;
  method: SessionMethod;
  factor: SecondFactor | null;
  expires_at: Date;
  last_seen_at: Date;
  tenant_id: string;
  user_id: string | null;
  key_id: string | null;
  user_name: string | null;
  user_email: string | null;
  user_role: Role | null;
  user_scope: string[] | null;
  key_name: string | null;
}

/**
 * The live cookie session of this token, or null: carried by the cookie, not expired, used within `idleMinutes` (0: no
 * such limit), its organization active; a person enabled (a password session only while the organization allows
 * passwords); a key not revoked and with the admin scope. Last use is written at most once a minute, as for bearer sessions.
 */
export async function findCookieSession(sql: Tx, token: string, idleMinutes: number): Promise<CookieSession | null> {
  if (!COOKIE_TOKEN_SHAPE.test(token)) return null;
  const hash = sha256(token);
  const [r] = await sql<Row[]>`
    SELECT s.token_hash, s.public_id, s.method, s.factor, s.expires_at, s.last_seen_at, s.user_id, s.key_id,
      t.id AS tenant_id, u.name AS user_name, u.email AS user_email, u.role AS user_role, u.widget_scope AS user_scope, k.name AS key_name
    FROM console_sessions s
      LEFT JOIN console_users u ON u.id = s.user_id
      LEFT JOIN admin_keys k ON k.id = s.key_id
      JOIN tenants t ON t.id = coalesce(u.tenant_id, k.tenant_id)
    WHERE s.token_hash = ${hash} AND s.carrier = 'cookie' AND s.expires_at > now() AND t.status = 'active'
      ${idleMinutes > 0 ? sql`AND s.last_seen_at > now() - make_interval(mins => ${idleMinutes})` : sql``}
      AND (
        (s.user_id IS NOT NULL AND NOT u.disabled AND (s.method = 'sso' OR t.local_passwords))
        OR (s.key_id IS NOT NULL AND s.method = 'key' AND k.revoked_at IS NULL AND 'admin' = ANY(k.scopes))
      )`;
  if (!r) return null;
  if (Date.now() - r.last_seen_at.getTime() > 60_000) await touchSession(sql, r.token_hash);
  return {
    tokenHash: r.token_hash,
    publicId: r.public_id,
    method: r.method,
    factor: r.factor,
    expiresAt: r.expires_at,
    tenantId: r.tenant_id,
    userId: r.user_id,
    keyId: r.key_id,
    name: r.key_id ? r.key_name : r.user_name,
    email: r.key_id ? null : r.user_email,
    // An admin key holds every permission, like an owner (as in Authorization).
    role: r.key_id ? "owner" : r.user_role!,
    widgetScope: r.key_id ? null : scopable(r.user_role!) ? (r.user_scope ?? null) : null,
  };
}

/** Writes the session's last use now (the keep-alive, and the minute-by-minute update of every request). */
export async function touchSession(sql: Tx, tokenHash: Buffer): Promise<void> {
  await sql`UPDATE console_sessions SET last_seen_at = now() WHERE token_hash = ${tokenHash}`;
}

export interface NewCookieSession {
  token: string;
  publicId: string;
  expiresAt: Date;
}

/** A new cookie session row: the token is shown once (in Set-Cookie), only its hash is stored. */
export async function createCookieSession(
  tx: Tx,
  owner: { userId: string } | { keyId: string },
  o: { method: SessionMethod; factor: SecondFactor | null; expiresAt?: Date; hours?: number; ip: string | null; userAgent: string | null },
): Promise<NewCookieSession> {
  const token = COOKIE_SESSION_PREFIX + randomToken(32);
  const publicId = newPublicId();
  const expires = o.expiresAt ? tx`${o.expiresAt}::timestamptz` : tx`now() + make_interval(hours => ${o.hours ?? 12})`;
  const [s] = await tx<{ expires_at: Date }[]>`
    INSERT INTO console_sessions (token_hash, user_id, key_id, carrier, public_id, expires_at, ip, user_agent, method, factor)
    VALUES (${sha256(token)}, ${"userId" in owner ? owner.userId : null}, ${"keyId" in owner ? owner.keyId : null}, 'cookie', ${publicId},
      ${expires}, ${o.ip}, ${o.userAgent?.slice(0, 300) ?? null}, ${o.method}, ${o.factor})
    RETURNING expires_at`;
  return { token, publicId, expiresAt: s!.expires_at };
}

/** Ends the cookie sessions of these tokens (the cookie a new one replaces; several only when a request carried several). */
export async function endCookieSessions(tx: Tx, tokens: string[]): Promise<void> {
  const hashes = tokens.filter((t) => COOKIE_TOKEN_SHAPE.test(t)).map(sha256);
  if (hashes.length) await tx`DELETE FROM console_sessions WHERE carrier = 'cookie' AND token_hash IN ${tx(hashes)}`;
}

/**
 * A person's new cookie session, in place of those whose cookies the request carried (`replaces`): they end with this one.
 * One of the same person, still alive, leaves it the customers' consoles opened from it: whoever writes in one goes on.
 * They open with the new cookie alone from now on, and never last longer than before nor than the new session.
 */
export async function replaceCookieSession(
  tx: Tx,
  replaces: string[],
  userId: string,
  o: Parameters<typeof createCookieSession>[2] & { idleMinutes: number },
): Promise<NewCookieSession> {
  const created = await createCookieSession(tx, { userId }, o);
  for (const token of replaces) {
    const before = await findCookieSession(tx, token, o.idleMinutes);
    if (before?.userId !== userId) continue;
    // A customer's console being opened on it at this moment is waited for, and moves too.
    await tx`SELECT 1 FROM console_sessions WHERE token_hash = ${before.tokenHash} FOR UPDATE`;
    await tx`
      UPDATE support_sessions SET operator_session = ${sha256(created.token)}, expires_at = LEAST(expires_at, ${created.expiresAt}::timestamptz)
      WHERE operator_session = ${before.tokenHash} AND operator_id = ${userId}`;
  }
  await endCookieSessions(tx, replaces);
  return created;
}

/** What a bearer session hands over: the person, and the expiry, method and factor the cookie session inherits. */
export interface HandedOver {
  userId: string;
  tenantId: string;
  expiresAt: Date;
  method: SignInMethod;
  factor: SecondFactor | null;
}

/**
 * Takes a live bearer session for a hand-over: its row is deleted in the caller's transaction (a token left in tab
 * storage, or in a duplicated tab, is dead once it commits; a second hand-over of the same token at the same moment
 * waits for this one and then finds nothing). Null for a token that is not a live bearer session.
 */
export async function takeBearerSession(tx: Tx, token: string): Promise<HandedOver | null> {
  const hash = sha256(token);
  const [owner] = await tx<{ user_id: string }[]>`SELECT user_id FROM console_sessions WHERE token_hash = ${hash} AND carrier = 'bearer' AND user_id IS NOT NULL`;
  if (!owner) return null;
  // The person's row first, the order every change of an account takes (a role change, a disable, a password change, a
  // reset ends their sessions after taking it): such a change runs before this or after it, and then ends this one too.
  await tx`SELECT 1 FROM console_users WHERE id = ${owner.user_id} FOR NO KEY UPDATE`;
  const [r] = await tx<{ user_id: string; expires_at: Date; method: SignInMethod; factor: SecondFactor | null }[]>`
    DELETE FROM console_sessions WHERE token_hash = ${hash} AND carrier = 'bearer' AND user_id IS NOT NULL AND expires_at > now()
    RETURNING user_id, expires_at, method, factor`;
  if (!r) return null;
  // Alive as a bearer request finds it: the person enabled, the organization active, passwords allowed for a password session.
  const [ok] = await tx<{ tenant_id: string }[]>`
    SELECT u.tenant_id FROM console_users u JOIN tenants t ON t.id = u.tenant_id
    WHERE u.id = ${r.user_id} AND NOT u.disabled AND t.status = 'active' AND (${r.method} = 'sso' OR t.local_passwords)`;
  if (!ok) return null;
  return { userId: r.user_id, tenantId: ok.tenant_id, expiresAt: r.expires_at, method: r.method, factor: r.factor };
}

/** An admin key that may open a console session: a live key of an active organization, with the admin scope. */
export async function usableAdminKey(sql: Tx, key: string): Promise<{ id: string; tenant_id: string; name: string } | null> {
  if (!hasKeyPrefix(key, ADMIN_KEY_PREFIX)) return null;
  const [k] = await sql<{ id: string; tenant_id: string; name: string }[]>`
    SELECT k.id, k.tenant_id, k.name FROM admin_keys k JOIN tenants t ON t.id = k.tenant_id
    WHERE k.key_hash = ${hashAdminKey(key)} AND k.revoked_at IS NULL AND 'admin' = ANY(k.scopes) AND t.status = 'active'`;
  return k ?? null;
}

/** Ends the console sessions opened with a key (it was revoked). */
export async function endKeySessions(tx: Tx, keyId: string): Promise<void> {
  await tx`DELETE FROM console_sessions WHERE key_id = ${keyId}`;
}

/** Whether the person has a live session in the browser's cookie, as findCookieSession counts it (a bearer sign-in beside it is audited). */
export async function hasLiveCookieSession(tx: Tx, userId: string, idleMinutes: number): Promise<boolean> {
  const [r] = await tx<{ live: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM console_sessions WHERE user_id = ${userId} AND carrier = 'cookie' AND expires_at > now()
      ${idleMinutes > 0 ? tx`AND last_seen_at > now() - make_interval(mins => ${idleMinutes})` : tx``}) AS live`;
  return r?.live ?? false;
}

// ---------------------------------------------------------------- proofs

/** JSON with object keys sorted at every level: one text for one value, however it was spelled. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(",")}}`;
}

/** The digest a proof is bound to: SHA-256 of the body's canonical JSON (no body: `null`). */
export const bodyDigest = (body: unknown): Buffer => createHash("sha256").update(canonicalJson(body)).digest();

/** A request's method and its path with the query, as a proof names it (one spelling: WHATWG URL's). */
export function proofTarget(method: string, pathAndQuery: string): { method: string; path: string } {
  const u = new URL(pathAndQuery, "http://x");
  return { method: method.toUpperCase(), path: u.pathname + u.search };
}

/** Stores a proof for this session and exact request: two minutes, one use. */
export async function storeProof(sql: Tx, tokenHash: Buffer, method: string, path: string, digest: Buffer): Promise<void> {
  await sql`DELETE FROM console_session_proofs WHERE expires_at < now()`;
  await sql`
    INSERT INTO console_session_proofs (token_hash, method, path, body_digest, expires_at)
    VALUES (${tokenHash}, ${method}, ${path}, ${digest}, now() + make_interval(secs => ${PROOF_SECONDS}))`;
}

/**
 * Uses a proof for this session and exact request: one caller gets it (two requests racing: the other finds none).
 * Returns its expiry (to give it back if the request then fails), or null when there is none.
 */
export async function takeProof(sql: Tx, tokenHash: Buffer, method: string, path: string, digest: Buffer): Promise<Date | null> {
  const [r] = await sql<{ expires_at: Date }[]>`
    DELETE FROM console_session_proofs WHERE id = (
      SELECT id FROM console_session_proofs
      WHERE token_hash = ${tokenHash} AND method = ${method} AND path = ${path} AND body_digest = ${digest} AND expires_at > now()
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING expires_at`;
  return r?.expires_at ?? null;
}

/** Gives a proof back, with its own expiry, after the request it was taken for failed (the change was not made). */
export async function restoreProof(sql: Tx, tokenHash: Buffer, method: string, path: string, digest: Buffer, expiresAt: Date): Promise<void> {
  // The session may have ended meanwhile: nothing to give back then.
  await sql`
    INSERT INTO console_session_proofs (token_hash, method, path, body_digest, expires_at)
    SELECT ${tokenHash}, ${method}, ${path}, ${digest}, ${expiresAt}::timestamptz
    WHERE EXISTS (SELECT 1 FROM console_sessions WHERE token_hash = ${tokenHash})`;
}

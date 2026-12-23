/**
 * Hooks for the work that builds on the platform organization (support access and later): registered once by that
 * work's own route registration, so the core never imports it.
 * - registerAdminBearer: a bearer prefix of /v1/admin and the function that turns such a token into the caller
 *   (support sessions, `ga_sp_`). Never the cookie. Tried before the admin-key lookup.
 * - registerNamedSession: a prefix of the session a console tab names on the browser's cookie (CONSOLE_SESSION_HEADER)
 *   that is not the cookie's own, and the function that finds the caller from that name AND the cookie's session
 *   (support sessions, `sps_`). The name alone finds nothing.
 * - onOperatorEnded: called in the same transaction when an operator is disabled, loses a role or is removed (ends
 *   their support access and its sessions).
 */
import type { Context } from "hono";
import type { CookieSession } from "../auth/cookieSession.js";
import type { Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import type { AppEnv, Services } from "../http/env.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type BearerAuthenticator = (s: Services, token: string, c: Context<AppEnv>) => Promise<Actor>;
export type NamedSession = (s: Services, name: string, cookie: CookieSession) => Promise<Actor>;
export type OperatorEnded = (tx: Tx, operatorId: string, reason: "disabled" | "role" | "removed") => Promise<void>;

const bearers = new Map<string, BearerAuthenticator>();
const named = new Map<string, NamedSession>();
const ended: OperatorEnded[] = [];

/** A prefix of its own (e.g. `ga_sp_`); one registration per prefix. */
export function registerAdminBearer(prefix: string, authenticate: BearerAuthenticator): void {
  if (!/^[a-z]+_[a-z]+_$/.test(prefix)) throw new Error(`bearer prefix ${prefix}: letters, two underscores, like ga_sp_`);
  bearers.set(prefix, authenticate);
}

/** The authenticator for this token's prefix, if one is registered. */
export function adminBearerFor(token: string): BearerAuthenticator | null {
  for (const [prefix, fn] of bearers) if (token.startsWith(prefix)) return fn;
  return null;
}

/** A prefix of its own (e.g. `sps_`), never the cookie session's (`ses_`); one registration per prefix. */
export function registerNamedSession(prefix: string, find: NamedSession): void {
  if (!/^[a-z]+_$/.test(prefix) || prefix === "ses_") throw new Error(`session name prefix ${prefix}: letters and one underscore, like sps_`);
  named.set(prefix, find);
}

/** What finds the session a tab names, when the name has a registered prefix. */
export function namedSessionFor(name: string): NamedSession | null {
  for (const [prefix, fn] of named) if (name.startsWith(prefix)) return fn;
  return null;
}

export function onOperatorEnded(fn: OperatorEnded): void {
  if (!ended.includes(fn)) ended.push(fn);
}

/** Runs every registered hook for this operator, in the caller's transaction. */
export async function operatorEnded(tx: Tx, operatorId: string, reason: "disabled" | "role" | "removed"): Promise<void> {
  for (const fn of ended) await fn(tx, operatorId, reason);
}

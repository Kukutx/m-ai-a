/**
 * Whether an open stream still serves its caller as it was opened (1.0.55). A stream lives up to a minute; before each
 * batch it writes, it reads the caller again from the credential it was opened with, and ends when a sign-out, an
 * expired or idle session, a disabled person, a changed role or sites, a revoked key or a suspended organization changed
 * that. The console opens it again, as after the minute, and is answered with what the caller may see now.
 */
import type { Context } from "hono";
import type { Role } from "@m-ai-a/protocol";
import { ADMIN_KEY_PREFIX, hasKeyPrefix, hashAdminKey } from "../auth/adminKey.js";
import { findSessionUser } from "../auth/console.js";
import { findCookieSession } from "../auth/cookieSession.js";
import { permissionsOf, scopable } from "../auth/permissions.js";
import { findAdminKey } from "../db/store.js";
import type { AppEnv, Services } from "./env.js";
import { bearer } from "./middleware.js";

const sameSites = (a: string[] | null, b: string[] | null): boolean =>
  a === null || b === null ? a === b : a.length === b.length && a.every((w) => b.includes(w));

export function streamAccess(c: Context<AppEnv>, s: Services): () => Promise<boolean> {
  const actor = c.get("actor");
  const tenantId = c.get("tenantId");
  const cookie = c.get("cookieSession");
  const token = c.get("consoleToken") ?? bearer(c);
  const opened = actor.widgetScope ?? null;
  /** The caller's role and sites now, or null when the credential no longer opens the console for the same person or key in the same organization. */
  const read = async (): Promise<{ role: Role; sites: string[] | null } | null> => {
    if (!token) return null;
    if (cookie) {
      const now = await findCookieSession(s.sql, token, s.cfg.CONSOLE_IDLE_MINUTES);
      if (!now || now.tenantId !== tenantId || (now.keyId ?? now.userId) !== actor.id) return null;
      return { role: now.role, sites: now.widgetScope ?? null };
    }
    if (actor.type === "user") {
      const user = await findSessionUser(s.sql, token);
      if (!user || user.tenant_id !== tenantId || user.id !== actor.id) return null;
      return { role: user.role, sites: scopable(user.role) ? (user.widget_scope ?? null) : null };
    }
    const key = hasKeyPrefix(token, ADMIN_KEY_PREFIX) ? await findAdminKey(s.sql, hashAdminKey(token)) : null;
    if (!key || key.id !== actor.id || key.tenant_id !== tenantId || key.tenant_status === "suspended" || !key.scopes.includes("admin")) return null;
    return { role: "owner", sites: null };
  };
  return async () => {
    const now = await read();
    return !!now && now.role === actor.role && permissionsOf(now.role).includes("conversations:read") && sameSites(opened, now.sites);
  };
}

/** A write that waited this long (a slow connection) is followed by another read of the caller before the next one. */
const RECHECK_MS = 250;

/**
 * Before each write of a stream: whether it may still write. `true` forces a read of the caller (each new batch);
 * otherwise the caller is read again once RECHECK_MS passed since the last read, so a write held by a slow connection
 * and resumed after access was revoked is the last one. Never past `until` (the stream's lifetime).
 */
export function writeGate(stillServed: () => Promise<boolean>, until: number): (force?: boolean) => Promise<boolean> {
  let checked = 0;
  return async (force = false) => {
    if (Date.now() >= until) return false;
    if (!force && Date.now() - checked < RECHECK_MS) return true;
    if (!(await stillServed())) return false;
    checked = Date.now();
    return true;
  };
}

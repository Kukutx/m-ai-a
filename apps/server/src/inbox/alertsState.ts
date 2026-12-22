/**
 * Who of an organization gets alerts while the console is closed (1.0.56), for its administrators: each person turns them
 * on from their own computer, so nobody else could tell that a request would reach no one. Only whether: never which
 * computer, its push address or its sign-in; nor since when, as a computer registers again at each sign-in.
 */
import { can, type Actor } from "../auth/permissions.js";
import { liveDevices, pushKeys, reachOf, type AlertDeps } from "./alerts.js";
import { eligible, eligibleUsers } from "./eligible.js";

type Deps = Pick<AlertDeps, "sql" | "cfg" | "key" | "log">;

/** Whether `actor` is told of it: who manages the organization's people, never support access. */
export const toldOfAlerts = (actor: Pick<Actor, "type" | "permissions">): boolean => actor.type !== "support" && can(actor, "security:manage");

/** Those of `users` who have a computer alerts reach now; null: this server sends none. */
async function reachedNow(deps: Deps, tenantId: string, users: string[]): Promise<Set<string> | null> {
  const keys = await pushKeys(deps);
  if (!keys) return null;
  const devices = await liveDevices(deps.sql, tenantId, users, deps.cfg.CONSOLE_IDLE_MINUTES);
  return new Set(devices.filter((d) => typeof reachOf(deps.key, d.subscription, keys) === "object").map((d) => d.user_id));
}

/** Whether alerts reach a computer of theirs now, for each person of the organization who may answer requests, by id; null: this server sends none. */
export async function peopleAlerts(deps: Deps, tenantId: string): Promise<Map<string, boolean> | null> {
  const users = await eligibleUsers(deps.sql, { tenant_id: tenantId, widget_id: null });
  const reached = await reachedNow(deps, tenantId, users);
  return reached && new Map(users.map((id) => [id, reached.has(id)]));
}

/**
 * Whether visitors may ask for a person on some site or channel of the organization (a paused one takes no requests)
 * while nobody who may answer there gets alerts; null: this server sends none.
 */
export async function nobodyAlerted(deps: Deps, tenantId: string): Promise<boolean | null> {
  const { sql } = deps;
  const sites = await sql<{ id: string }[]>`
    SELECT w.id FROM widgets w JOIN assistants a ON a.id = w.assistant_id AND a.tenant_id = w.tenant_id
    WHERE w.tenant_id = ${tenantId} AND w.paused_at IS NULL AND (a.handoff->>'enabled')::boolean`;
  const users = await sql<{ id: string }[]>`
    SELECT u.id FROM console_users u
    WHERE u.tenant_id = ${tenantId} AND EXISTS (
      SELECT 1 FROM widgets w WHERE w.tenant_id = u.tenant_id AND w.id = ANY(${sites.map((w) => w.id)}) AND ${eligible(sql, "u", sql`w.id`)})`;
  const reached = await reachedNow(deps, tenantId, users.map((u) => u.id));
  return reached && sites.length > 0 && reached.size === 0;
}

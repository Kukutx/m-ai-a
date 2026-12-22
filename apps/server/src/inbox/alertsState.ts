/**
 * Who of an organization gets alerts while the console is closed (1.0.56), for its administrators: each person turns them
 * on from their own computer, so nobody else could tell that a request would reach no one. Only whether, and when the
 * last computer was registered: never which one, its push address or its sign-in.
 */
import type { ConsoleUser } from "@m-ai-a/protocol";
import { can, type Actor } from "../auth/permissions.js";
import { isoOrNull } from "../lib/time.js";
import { liveDevices, pushKeys, reachOf, type AlertDeps } from "./alerts.js";
import { eligible, eligibleUsers } from "./eligible.js";

type Deps = Pick<AlertDeps, "sql" | "cfg" | "key" | "log">;

/** Whether `actor` is told of it: who manages the organization's people, never support access. */
export const toldOfAlerts = (actor: Pick<Actor, "type" | "permissions">): boolean => actor.type !== "support" && can(actor, "security:manage");

/** When the last computer alerts reach now was registered, for those of `users` who have one; null: this server sends none. */
async function lastComputers(deps: Deps, tenantId: string, users: string[]): Promise<Map<string, Date> | null> {
  const keys = await pushKeys(deps);
  if (!keys) return null;
  const last = new Map<string, Date>();
  for (const d of await liveDevices(deps.sql, tenantId, users, deps.cfg.CONSOLE_IDLE_MINUTES)) {
    if (typeof reachOf(deps.key, d.subscription, keys) !== "object") continue;
    const before = last.get(d.user_id);
    if (!before || before < d.created_at!) last.set(d.user_id, d.created_at!);
  }
  return last;
}

/** For each person of the organization who may answer requests, by id; null: this server sends no alerts. */
export async function peopleAlerts(deps: Deps, tenantId: string): Promise<Map<string, NonNullable<ConsoleUser["alerts"]>> | null> {
  const users = await eligibleUsers(deps.sql, { tenant_id: tenantId, widget_id: null });
  const last = await lastComputers(deps, tenantId, users);
  return last && new Map(users.map((id) => [id, { on: last.has(id), lastComputerAt: isoOrNull(last.get(id) ?? null) }]));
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
  const last = await lastComputers(deps, tenantId, users.map((u) => u.id));
  return last && sites.length > 0 && last.size === 0;
}

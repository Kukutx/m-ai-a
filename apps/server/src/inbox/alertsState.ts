/**
 * Who of an organization gets alerts while the console is closed (1.0.56), for its administrators: each person turns them
 * on from their own computer, so nobody else could tell that a request would reach no one. Only whether: never which
 * computer, its push address or its sign-in; nor since when, as a computer registers again at each sign-in.
 */
import type { HandoffConfig } from "@m-ai-a/protocol";
import { can, type Actor } from "../auth/permissions.js";
import type { Config } from "../config.js";
import { tenantOperatorHours } from "../db/store.js";
import { examplesOf } from "../examples/marks.js";
import { mailWorks, type Mailer } from "../lib/mail.js";
import { isUnreadable } from "../lib/storedSecrets.js";
import { readHandoffMail } from "../runs/handoffMail.js";
import { hoursStatus } from "../runs/hours.js";
import { alertedOf, liveDevices, pushKeys, reachOf, type AlertDeps } from "./alerts.js";
import { eligibleUsers } from "./eligible.js";
import { wouldRemind } from "./reminders.js";
import { hoursForTeam, listTeams, mayOffer, teamSettings } from "./teams.js";

type Deps = Pick<AlertDeps, "sql" | "cfg" | "key" | "log">;

/** Whether `actor` is told of it: who manages the organization's people, never support access. */
export const toldOfAlerts = (actor: Pick<Actor, "type" | "permissions">): boolean => actor.type !== "support" && can(actor, "security:manage");

/** Those of `users` who have a computer alerts reach now, as far as is known; null: this server sends none. */
async function reachedNow(deps: Deps, tenantId: string, users: string[]): Promise<Set<string> | null> {
  const keys = await pushKeys(deps);
  if (!keys) return null;
  const devices = await liveDevices(deps.sql, tenantId, users, deps.cfg.CONSOLE_IDLE_MINUTES);
  return new Set(devices.filter((d) => !d.failing && typeof reachOf(deps.key, d.subscription, keys) === "object").map((d) => d.user_id));
}

/** Whether alerts reach a computer of theirs now, for each person of the organization who may answer requests, by id; null: this server sends none. */
export async function peopleAlerts(deps: Deps, tenantId: string): Promise<Map<string, boolean> | null> {
  const users = await eligibleUsers(deps.sql, { tenant_id: tenantId, widget_id: null });
  const reached = await reachedNow(deps, tenantId, users);
  return reached && new Map(users.map((id) => [id, reached.has(id)]));
}

/**
 * Where somebody should hear of a request made now: for each site or channel with requests on and not paused, the general
 * queue (`team` empty) and the groups its assistant offers or requests go to by themselves (`auto`), less those outside
 * their hours: there a message waits for the opening, or only the contacts are shown. The installation's examples are
 * no place of the organization's.
 */
async function takingNow(sql: Deps["sql"], tenantId: string): Promise<{ site: string; team: string }[]> {
  const examples = await examplesOf(sql, tenantId);
  const sites = await sql<{ id: string; handoff: HandoffConfig }[]>`
    SELECT w.id, a.handoff FROM widgets w JOIN assistants a ON a.id = w.assistant_id AND a.tenant_id = w.tenant_id
    WHERE w.tenant_id = ${tenantId} AND w.paused_at IS NULL AND (a.handoff->>'enabled')::boolean AND w.id <> ALL(${[...examples.ids]}::text[])`;
  if (!sites.length) return [];
  const [general, teams, { choice }] = await Promise.all([tenantOperatorHours(sql, tenantId), listTeams(sql, tenantId), teamSettings(sql, tenantId)]);
  const now = new Date();
  const open = [null, ...teams].filter((team) => {
    const hours = hoursForTeam(team, general);
    return !hours || hoursStatus(hours, now).open;
  });
  return sites.flatMap((w) => open.filter((team) => !team || mayOffer(w.handoff, team.id, choice === "auto")).map((team) => ({ site: w.id, team: team?.id ?? "" })));
}

/** The people an alert about a request to one of these places goes to (alertedOf, the alerts' own rule). */
async function toldAt(sql: Deps["sql"], tenantId: string, places: { site: string; team: string }[]): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT DISTINCT u.id FROM (
      SELECT ${tenantId}::text AS tenant_id, p.site AS widget_id, NULLIF(p.team, '') AS team_id
      FROM unnest(${places.map((p) => p.site)}::text[], ${places.map((p) => p.team)}::text[]) AS p(site, team)
    ) c JOIN console_users u ON u.tenant_id = c.tenant_id AND ${alertedOf(sql)}`;
  return rows.map((r) => r.id);
}

/**
 * Whether a request for a person made now would be heard by nobody while the console is closed; null: this server sends
 * no alerts. The one rule, for the general queue and the groups alike. False while requests are off or it is outside the
 * hours everywhere (takingNow), and while one is heard by a computer alerts reach, by a webhook that gets it (a helpdesk),
 * or by e-mail while the mail server works: the office's, or a person's own reminder. Who has the console open is not
 * looked at: whoever reads this has.
 */
export async function nobodyAlerted(deps: Deps & { mailer: Mailer; cfg: Pick<Config, "OPERATOR_REMINDER_MINUTES"> }, tenantId: string): Promise<boolean | null> {
  const { sql } = deps;
  const places = await takingNow(sql, tenantId);
  const users = places.length ? await toldAt(sql, tenantId, places) : [];
  const reached = await reachedNow(deps, tenantId, users);
  if (!reached) return null;
  if (!places.length || reached.size) return false;
  const hooks = await sql<{ secret: string }[]>`SELECT secret FROM webhooks WHERE tenant_id = ${tenantId} AND enabled AND 'handoff.requested' = ANY(events)`;
  // One whose signing secret cannot be read sends nothing.
  if (hooks.some((w) => !isUnreadable(deps.key, w.secret))) return false;
  const byMail = (await readHandoffMail(sql, tenantId, deps.mailer.configured)).addresses.length > 0 || (await wouldRemind(deps, tenantId, users));
  return !(byMail && mailWorks(deps.mailer));
}

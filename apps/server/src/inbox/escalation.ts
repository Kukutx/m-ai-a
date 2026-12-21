/**
 * A group's request nobody takes (1.0.55): when a request has waited in a group's queue for the reminder time («Reminder
 * if nobody takes the request», the same value as the office e-mail's reminder; «No reminder»: none) and nobody has
 * taken it, the administrators its request alert did not reach get that alert on their computers. The time counts within
 * the group's hours (its own, or the organization's): a request that comes while the group is closed is due that long
 * after it opens. One per request, group and arrival in that group: a request moved to another group starts a new one
 * there, and one queued before the request was taken, closed, handed back or moved sends nothing.
 *
 * What it says is the request alert's: «New request» and the site's name, never a visitor's words. Requests in the
 * general queue have none: their alert already reached everyone who may answer them, the administrators too.
 */
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { tenantOperatorHours, VISITOR_WAITING } from "../db/store.js";
import { enqueueJob, type JobRow } from "../knowledge/jobs.js";
import { readHandoffMail } from "../runs/handoffMail.js";
import { hoursStatus, type HoursState } from "../runs/hours.js";
import { alertPayload, alertRecipients, liveDevices, pushKeys, pushToDevices, type AlertConversation, type AlertDeps } from "./alerts.js";
import { eligibleUsers } from "./eligible.js";
import { getTeam, hoursForTeam } from "./teams.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/**
 * SQL on the conversations row: when its request came to the queue it waits in now (the request, or its latest move to
 * another group), as fixed text (UTC, to the microsecond), so every server reads the same value.
 */
const ARRIVED =
  "to_char(GREATEST(conversations.handoff_at, (SELECT max(e.created_at) FROM team_events e WHERE e.tenant_id = conversations.tenant_id " +
  "AND e.conversation_id = conversations.id AND e.kind = 'transferred')) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')";

/** Whether the group's hours (its own, or the organization's) are open now, and when they open; null: always open. */
async function groupHours(sql: Tx, tenantId: string, teamId: string): Promise<HoursState | null> {
  const hours = hoursForTeam(await getTeam(sql, tenantId, teamId), await tenantOperatorHours(sql, tenantId));
  return hours ? hoursStatus(hours, new Date()) : null;
}

/** What an escalation job carries: the request, the group it waits in and when it came there. */
export interface EscalationPayload {
  conversationId: string;
  teamId: string;
  since: string;
}

/**
 * Queues the escalation of a request that waits in a group, due after the organization's reminder time, unless one for
 * the same request, group and arrival is already queued or done (a visitor asking again, a contact left). Nothing for
 * the general queue, with «No reminder», or where nobody turned alerts on. Never throws: an escalation that cannot be
 * queued must not fail the visitor's request or the move.
 */
export async function queueEscalation(sql: Tx, conv: Pick<AlertConversation, "id" | "tenant_id">, log: Pick<Logger, "warn">): Promise<void> {
  try {
    // In the caller's transaction, a failure here undoes only this.
    const queue = (tx: import("postgres").TransactionSql<{}>) => escalate(tx, conv);
    await ("savepoint" in sql ? sql.savepoint(queue) : sql.begin(queue));
  } catch (err) {
    log.warn({ err }, "operator escalation not queued");
  }
}

async function escalate(tx: import("postgres").TransactionSql<{}>, conv: Pick<AlertConversation, "id" | "tenant_id">): Promise<void> {
  const [any] = await tx`SELECT 1 FROM operator_push_devices WHERE tenant_id = ${conv.tenant_id} LIMIT 1`;
  if (!any) return;
  const [r] = await tx<{ team_id: string | null; since: string }[]>`
    SELECT team_id, ${tx.unsafe(ARRIVED)} AS since FROM conversations
    WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} AND ${tx.unsafe(VISITOR_WAITING)}`;
  if (!r?.team_id) return;
  const minutes = (await readHandoffMail(tx, conv.tenant_id, false)).reminderMinutes;
  if (minutes === null) return;
  // While the group is closed, the time counts from its opening (none in sight: none).
  const hours = await groupHours(tx, conv.tenant_id, r.team_id);
  if (hours && !hours.open && !hours.opensAt) return;
  const closedFor = hours && !hours.open ? Math.max(0, (hours.opensAt!.getTime() - Date.now()) / 1000) : 0;
  const payload: EscalationPayload = { conversationId: conv.id, teamId: r.team_id, since: r.since };
  // Two queuing one for the same request take turns, so it is queued once.
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`operator_escalation:${conv.id}`}, 0))`;
  const [queued] = await tx`
    SELECT 1 FROM jobs WHERE tenant_id = ${conv.tenant_id} AND type = 'operator_escalation' AND payload->>'conversationId' = ${payload.conversationId}
      AND payload->>'teamId' = ${payload.teamId} AND payload->>'since' = ${payload.since}
    LIMIT 1`;
  if (!queued) await enqueueJob(tx, conv.tenant_id, "operator_escalation", { ...payload }, { afterSeconds: closedFor + minutes * 60 });
}

/**
 * The `operator_escalation` job: sends the request alert to the administrators it did not reach, only while the request
 * still waits, nobody has it, in the same group since the same arrival, within the group's hours (or the organization's;
 * none: always). Sent at most once: a failure is not tried again. Returns how many computers it reached.
 */
export async function deliverOperatorEscalation(deps: AlertDeps, job: Pick<JobRow, "tenant_id" | "payload">): Promise<number> {
  const { sql } = deps;
  const p = job.payload as Partial<EscalationPayload>;
  if (!p.conversationId || !p.teamId || !p.since) return 0;
  const keys = await pushKeys(deps);
  if (!keys) return 0;
  const [conv] = await sql<(AlertConversation & { site: string; since: string })[]>`
    SELECT c.*, w.name AS site FROM (
      SELECT id, tenant_id, widget_id, mode, assignee_id, team_id, ${sql.unsafe(ARRIVED)} AS since FROM conversations
      WHERE tenant_id = ${job.tenant_id} AND id = ${p.conversationId} AND deleted_at IS NULL AND ${sql.unsafe(VISITOR_WAITING)}
    ) c JOIN widgets w ON w.id = c.widget_id`;
  // Taken, closed, handed back (and asked again), or moved: nothing; a move queued its own.
  if (!conv || conv.assignee_id || conv.team_id !== p.teamId || conv.since !== p.since) return 0;
  // Outside the group's hours (closed again since it was queued) nobody is expected to take it.
  const hours = await groupHours(sql, conv.tenant_id, p.teamId);
  if (hours && !hours.open) return 0;
  const users = await escalationRecipients(sql, conv);
  const devices = await liveDevices(sql, conv.tenant_id, users, deps.cfg.CONSOLE_IDLE_MINUTES);
  if (!devices.length) return 0;
  return pushToDevices(deps, keys, devices, (language) => alertPayload("request", language, conv.site, conv.id));
}

/** What an administrator may do: change the settings and answer visitors. */
const ADMIN = ["config:write", "conversations:reply"] as const;

/**
 * Who an escalation of `conv` goes to: the administrators who may answer it (eligible, on its site), less those its
 * request alert goes to (the group's members, or everyone when none of them may answer it).
 */
export async function escalationRecipients(sql: Tx, conv: AlertConversation): Promise<string[]> {
  const alerted = new Set(await alertRecipients(sql, conv));
  return (await eligibleUsers(sql, conv, { permissions: ADMIN })).filter((id) => !alerted.has(id));
}

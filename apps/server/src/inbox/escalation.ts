/**
 * A group's request nobody takes (1.0.55): when a request has waited in a group's queue for the reminder time («Reminder
 * if nobody takes the request», the same value as the office e-mail's reminder; «No reminder»: none) and nobody has
 * taken it, the administrators its request alert did not reach get that alert on their computers. The time counts within
 * the group's hours (its own, or the organization's): a request that comes while the group is closed is due that long
 * after it opens. One per request, group and arrival in that group: a request moved to another group starts a new one
 * there, and one queued before the request was taken, closed, handed back or moved sends nothing.
 *
 * What it says is the request alert's: «New request» («Request still waiting» once it came more than an hour ago) and the
 * site's name, never a visitor's words. Requests in the
 * general queue have none: their alert already reached everyone who may answer them, the administrators too.
 */
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { tenantOperatorHours, VISITOR_WAITING } from "../db/store.js";
import { enqueueJob, type JobRow } from "../knowledge/jobs.js";
import { readHandoffMail } from "../runs/handoffMail.js";
import type { OperatorHours } from "@m-ai-a/protocol";
import { hoursStatus } from "../runs/hours.js";
import { alertGivenUp, alertPayload, alertRecipients, liveDevices, meantFor, pushKeys, pushToDevices, queueOperatorAlert, stillWaiting, type AlertConversation, type AlertDeps, type AlertJob, type AlertLanguage } from "./alerts.js";
import { eligibleUsers } from "./eligible.js";
import { getTeam, hoursForTeam } from "./teams.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/**
 * SQL on the conversations row: when its request came to the queue it waits in now (the request, its latest move to
 * another group, or 1.0.58 its return from somebody who may no longer answer, leavers.ts), as fixed text (UTC, to the
 * microsecond), so every server reads the same value. A move writes the same time in both places.
 */
const ARRIVED =
  "to_char(GREATEST(conversations.handoff_at, conversations.handoff_transferred_at, (SELECT max(e.created_at) FROM team_events e WHERE e.tenant_id = conversations.tenant_id " +
  "AND e.conversation_id = conversations.id AND e.kind = 'transferred')) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')";

/** The group's hours (its own, or the organization's); null: always open. */
async function groupHours(sql: Tx, tenantId: string, teamId: string): Promise<OperatorHours | null> {
  return hoursForTeam(await getTeam(sql, tenantId, teamId), await tenantOperatorHours(sql, tenantId));
}

/** How late a job due in the last moments of an opening may still send once the group has closed. */
export const LATE_GRACE_MS = 10 * 60_000;

/**
 * Whether an escalation due at `due` may send at `now`: the group is open now, or it was open just before the due time
 * and the job is less than LATE_GRACE_MS late (one due exactly at a closing, or picked up a little after it). No hours:
 * always open.
 */
export function openFor(hours: OperatorHours | null, due: Date | null, now: Date): boolean {
  if (!hours || hoursStatus(hours, now).open) return true;
  if (!due || now.getTime() - due.getTime() >= LATE_GRACE_MS) return false;
  return hoursStatus(hours, new Date(due.getTime() - 1)).open;
}

/**
 * How much of the group's open time after its due moment an escalation may still go: its own time counts so too, so one
 * due on Friday evening still goes on Monday morning. Later than that (a server stopped for a day) it no longer reminds
 * anyone in time, and the Inbox's list and the office e-mail's reminder say how long the request has waited.
 */
export const LATE_MINUTES = 60;
/** A request that came longer ago than this is «still waiting», not «new»: over a night or a weekend, or a long reminder time. */
const NEW_MS = 60 * 60_000;

/** Open spans walked at most: a reminder longer than this many openings and closings is not looked for. */
const MAX_SPANS = 400;

/**
 * When `minutes` of the hours' open time have passed since `from` (1.0.55): the time counts only while they are open,
 * and what is left at a closing carries over to the next opening (each span read with hoursStatus, so time zones and
 * daylight saving hold). Always open (no hours): `minutes` later. Null when an opening is not in sight.
 */
export function dueAt(hours: OperatorHours | null, minutes: number, from: Date): Date | null {
  let left = minutes * 60_000;
  let t = from.getTime();
  if (!hours) return new Date(t + left);
  for (let i = 0; i < MAX_SPANS; i++) {
    const s = hoursStatus(hours, new Date(t));
    if (!s.open) {
      if (!s.opensAt) return null;
      t = s.opensAt.getTime();
      continue;
    }
    // Open with no closing in sight: the rest runs out within it.
    const end = s.closesAt?.getTime() ?? Infinity;
    if (t + left <= end) return new Date(t + left);
    left -= end - t;
    t = end;
  }
  return null;
}

/** What an escalation job carries: the request, the group it waits in and when it came there. */
export interface EscalationPayload {
  conversationId: string;
  teamId: string;
  since: string;
  /** When it is due (ISO; absent in jobs queued before 1.0.55): at a closing, or a little after it, it still sends. */
  due?: string;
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
  const [r] = await tx<{ team_id: string | null; since: string; asked: Date | null }[]>`
    SELECT team_id, ${tx.unsafe(ARRIVED)} AS since, handoff_asked_at AS asked FROM conversations
    WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} AND ${tx.unsafe(VISITOR_WAITING)}`;
  if (!r?.team_id) return;
  const minutes = (await readHandoffMail(tx, conv.tenant_id, false)).reminderMinutes;
  if (minutes === null) return;
  // The reminder time counts within the group's hours, carried over its closings (none in sight: none), from the arrival
  // or the visitor's latest ask (asked again after a hand-back: the queue lists it from the hand-back, the wait is new).
  const from = new Date(Math.max(Date.parse(r.since), r.asked?.getTime() ?? 0));
  const due = dueAt(await groupHours(tx, conv.tenant_id, r.team_id), minutes, from);
  if (!due) return;
  const payload: EscalationPayload = { conversationId: conv.id, teamId: r.team_id, since: r.since, due: due.toISOString() };
  // Two queuing one for the same request take turns, so it is queued once.
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`operator_escalation:${conv.id}`}, 0))`;
  const [queued] = await tx`
    SELECT 1 FROM jobs WHERE tenant_id = ${conv.tenant_id} AND type = 'operator_escalation' AND payload->>'conversationId' = ${payload.conversationId}
      AND payload->>'teamId' = ${payload.teamId} AND payload->>'since' = ${payload.since}
    LIMIT 1`;
  if (!queued) await enqueueJob(tx, conv.tenant_id, "operator_escalation", { ...payload }, { afterSeconds: Math.max(0, (due.getTime() - Date.now()) / 1000) });
}

/**
 * Queues the alert that a request passed to a colleague is still not open (1.0.58), due after the same reminder time,
 * counted within the hours of the request's group: to whoever passed it and to those who may answer it, so that one
 * passed to somebody who is not there is not lost. Nothing with «No reminder». Never throws.
 */
export async function queueUnopened(sql: Sql, conv: Pick<AlertConversation, "id" | "tenant_id" | "team_id">, entry: string, from: string | null, log: Pick<Logger, "warn">): Promise<void> {
  try {
    const minutes = (await readHandoffMail(sql, conv.tenant_id, false)).reminderMinutes;
    if (minutes === null) return;
    const hours = conv.team_id ? await groupHours(sql, conv.tenant_id, conv.team_id) : await tenantOperatorHours(sql, conv.tenant_id);
    const due = dueAt(hours, minutes, new Date());
    if (due) await queueOperatorAlert(sql, conv, "unopened", log, { entry, ...(from ? { from } : {}) }, Math.max(0, (due.getTime() - Date.now()) / 1000));
  } catch (err) {
    log.warn({ err }, "the alert of a request not opened was not queued");
  }
}

/**
 * The `operator_escalation` job: sends the request alert to the administrators it did not reach, only while the request
 * still waits, nobody has it, in the same group since the same arrival, within the group's hours (or the organization's;
 * none: always), and the reminder is not «No reminder» now; read again before each batch of computers. One too late
 * (LATE_MINUTES) is given up, saying so. Returns how many computers it reached before its job went on (pushToDevices).
 */
export async function deliverOperatorEscalation(deps: AlertDeps, job: AlertJob): Promise<number> {
  const { sql } = deps;
  const p = job.payload as Partial<EscalationPayload>;
  if (!p.conversationId || !p.teamId || !p.since) return 0;
  /** The group is closed: nobody is expected to take the request now. */
  let closed = false;
  /** The request now, while the escalation still holds; null once it does not. */
  const holding = async () => {
    const [conv] = await sql<(AlertConversation & { site: string; since: string; request_number: number | null })[]>`
      SELECT c.*, w.name AS site FROM (
        SELECT id, tenant_id, widget_id, mode, assignee_id, team_id, ${sql.unsafe(ARRIVED)} AS since,
          (SELECT rn.number FROM request_numbers rn WHERE rn.conversation_id = conversations.id) AS request_number FROM conversations
        WHERE tenant_id = ${job.tenant_id} AND id = ${p.conversationId!} AND deleted_at IS NULL AND ${sql.unsafe(VISITOR_WAITING)}
      ) c JOIN widgets w ON w.id = c.widget_id`;
    // Taken, closed, handed back (and asked again), or moved: nothing; a move queued its own.
    if (!conv || conv.assignee_id || conv.team_id !== p.teamId || conv.since !== p.since) return null;
    // «No reminder» chosen since it was queued: none, as the office e-mail's reminder.
    if ((await readHandoffMail(sql, conv.tenant_id, false)).reminderMinutes === null) return null;
    // Outside the group's hours (closed again since it was queued) nobody is expected to take it; one due at a closing,
    // or picked up a little after it, still sends.
    closed = !openFor(await groupHours(sql, conv.tenant_id, p.teamId!), p.due ? new Date(p.due) : null, new Date());
    if (closed) return null;
    return conv;
  };
  const reachable = async (conv: AlertConversation) => meantFor(job, await liveDevices(sql, conv.tenant_id, await escalationRecipients(sql, conv), deps.cfg.CONSOLE_IDLE_MINUTES));
  const conv = await holding();
  if (!conv) {
    if (closed) alertGivenUp(deps.log, job, "its group closed before it went");
    return 0;
  }
  const devices = await reachable(conv);
  if (!devices.length) return 0;
  const over = p.due ? dueAt(await groupHours(sql, conv.tenant_id, p.teamId), LATE_MINUTES, new Date(p.due)) : null;
  if (over && over.getTime() < Date.now()) {
    alertGivenUp(deps.log, job, `due more than ${LATE_MINUTES} minutes of the group's hours ago`, { computers: devices.length });
    return 0;
  }
  // After the request: one already taken or ended closes the job quietly, also where the key pair cannot be read.
  const keys = await pushKeys(deps, { toSend: true });
  if (!keys) return 0;
  // Read again before each batch of computers, as the request alert: one taken meanwhile sends no more.
  const still = async () => {
    const now = await holding();
    return new Set(now ? (await reachable(now)).map((d) => d.id) : []);
  };
  const old = Date.now() - Date.parse(p.since) > NEW_MS;
  const payloadOf = (language: AlertLanguage) => ({
    ...alertPayload("request", language, conv.site, conv.id, `reminder:${conv.id}:${p.teamId}:${p.since}`, conv.request_number),
    ...(old ? { title: stillWaiting(language) } : {}),
  });
  return pushToDevices(deps, keys, devices, payloadOf, still, job);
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

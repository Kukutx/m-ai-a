/**
 * Requests in charge of somebody who may no longer answer them: the person was disabled or removed, their role
 * or their sites changed, or the API key of a helpdesk bridge was revoked. Such a request had nobody: the list showed it
 * as handled, the visitor read that a person was there, and the alerts of their messages went to no one.
 *
 * Every server looks for them at its start and then every LEAVERS_INTERVAL_MS, in the requests themselves and not in
 * what changed a person: whatever took the right away (the console, single sign-on, a server of an earlier version, a
 * statement by hand) is found the same way, and so are the requests left like that before this version.
 *
 * The request goes back to the queue it is in (its group's, or the general one), as if it had been moved there: it waits
 * again with no limit, the visitor reads that it was passed to the team, and those who may answer it are alerted. One
 * where nobody wrote for 72 hours goes back quietly: no line to a visitor who has long gone and no alert, only its place
 * in the list, with the time it was asked for.
 *
 * Somebody who is away, out of their hours or not connected may still answer: their requests stay theirs.
 */
import type { Logger } from "pino";
import { recordAudit } from "../lib/audit.js";
import type { Sql } from "../db/pool.js";
import { assignmentOf, teamColumn, toConversation, WAIT_KEPT, type ConversationRow } from "../db/store.js";
import { movedAway } from "../runs/handoff.js";
import { endWait, type ConversationEvents } from "../runs/handoffWaits.js";
import { queueOperatorAlert } from "./alerts.js";
import { eligible } from "./eligible.js";
import { queueEscalation } from "./escalation.js";
import { getTeam, logTeamEvent } from "./teams.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;
type Fragment = import("postgres").PendingQuery<import("postgres").Row[]>;

/** How often each server looks for them. */
export const LEAVERS_INTERVAL_MS = 30_000;
/** Requests returned in one round at most: the next rounds return the rest. */
const BATCH = 100;
/** Nobody wrote for this long: the visitor is not told and nobody is alerted (the channels' own measure of a chat left, timing.ts). */
const QUIET_HOURS = 72;

/**
 * SQL on `c`, a conversation: a person or a key has it, and may no longer answer it. A person removed leaves no id
 * (ON DELETE SET NULL), as does a key that took over before 1.0.42, when its id was not stored: such a request is left
 * alone while the organization has a key that may be the one.
 */
const nobodyLeft = (sql: Tx): Fragment =>
  sql`c.mode = 'human' AND c.handoff_at IS NOT NULL AND c.deleted_at IS NULL AND CASE
    WHEN c.assignee_id IS NOT NULL THEN NOT EXISTS (
      SELECT 1 FROM console_users u WHERE u.id = c.assignee_id AND u.tenant_id = c.tenant_id AND ${eligible(sql, "u", sql`c.widget_id` as Fragment)})
    WHEN c.assignee_key_id IS NOT NULL AND c.assignee_key_at = c.assigned_at THEN NOT EXISTS (
      SELECT 1 FROM admin_keys k WHERE k.id = c.assignee_key_id AND k.tenant_id = c.tenant_id AND k.revoked_at IS NULL)
    ELSE NOT (c.assigned_at < (SELECT applied_at FROM schema_migrations WHERE version = '029_handoff_identity.sql')
      AND EXISTS (SELECT 1 FROM admin_keys k WHERE k.tenant_id = c.tenant_id AND k.revoked_at IS NULL))
  END` as Fragment;

/** One round: returns to their queue the requests nobody has any more (at most BATCH). Returns how many. */
export async function returnLeftRequests(deps: { sql: Sql; bus: ConversationEvents; log: Logger }): Promise<number> {
  const { sql, bus, log } = deps;
  const returned = await sql.begin(async (tx) => {
    // Rows a person's take-over or another server holds are left to the next round.
    const found = await tx<{ id: string }[]>`
      SELECT c.id FROM conversations c JOIN tenants t ON t.id = c.tenant_id
      WHERE t.status = 'active' AND ${nobodyLeft(tx)}
      ORDER BY c.handoff_at LIMIT ${BATCH}
      FOR NO KEY UPDATE OF c SKIP LOCKED`;
    if (!found.length) return [];
    // Read again now that they are held: one taken over in between has somebody.
    const rows = await tx<(ConversationRow & { was: string | null; was_id: string | null; quiet: boolean })[]>`
      WITH left_ones AS (
        SELECT c.id, c.assignee_name AS was, coalesce(c.assignee_id, c.assignee_key_id) AS was_id,
          GREATEST(c.assigned_at, (SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = c.id)) < now() - make_interval(hours => ${QUIET_HOURS}) AS quiet
        FROM conversations c WHERE c.id = ANY(${found.map((f) => f.id)}) AND ${nobodyLeft(tx)}
      ), kept AS (
        UPDATE request_numbers n SET ${tx.unsafe(WAIT_KEPT)} FROM left_ones l JOIN conversations c ON c.id = l.id WHERE NOT l.quiet AND n.conversation_id = c.id
      )
      UPDATE conversations SET mode = 'assistant', assignee_id = NULL, assignee_key_id = NULL, assignee_key_at = NULL, assignee_name = NULL, assigned_at = NULL,
        handoff_resolved_at = NULL, handoff_resolved_by = NULL, handoff_released_at = NULL, handoff_wait_ended_at = NULL,
        handoff_transferred_at = CASE WHEN l.quiet THEN NULL ELSE now() END,
        handoff_asked_at = CASE WHEN l.quiet THEN handoff_asked_at ELSE now() END,
        handoff_notified_at = CASE WHEN l.quiet THEN handoff_notified_at ELSE now() END,
        updated_at = CASE WHEN l.quiet THEN updated_at ELSE now() END
      FROM left_ones l WHERE conversations.id = l.id
      RETURNING conversations.*, l.was, l.was_id, l.quiet, ${tx.unsafe(teamColumn("conversations"))}`;
    for (const r of rows) {
      await endWait(tx, r.id);
      await logTeamEvent(tx, { tenantId: r.tenant_id, conversationId: r.id, kind: "returned", team: r.team ?? null, to: { id: r.was_id, name: r.was ?? "" } });
      await recordAudit(tx, {
        tenant_id: r.tenant_id, actor_type: "system", actor_id: null, actor_name: "inbox", action: "conversations.release", method: "POST",
        route: "/v1/admin/conversations/:id/release", target_type: "conversations", target_id: r.id, status: 200, ip: null, user_agent: null,
        request_id: null, trace_id: null, changes: { resolve: false, reason: "whoever had it may no longer answer", hadBy: r.was_id },
      });
    }
    return rows;
  });
  for (const r of returned) {
    if (r.quiet) {
      await tell(bus, log, r, null);
      continue;
    }
    // A failure here leaves the request where it is, waiting in its list.
    const away = await movedAway(sql, r, r.team_id ? await getTeam(sql, r.tenant_id, r.team_id) : null).catch(() => null);
    await tell(bus, log, r, away);
    await queueOperatorAlert(sql, r, "request", log, { entry: assignmentOf(r) });
    await queueEscalation(sql, r, log);
  }
  if (returned.length) log.info({ returned: returned.length, quiet: returned.filter((r) => r.quiet).length }, "requests of people who may no longer answer went back to their queue");
  return returned.length;
}

/** Tells every open tab, and the Inbox, how the conversation is now; a failure is logged, the change is stored already. */
async function tell(bus: ConversationEvents, log: Logger, row: ConversationRow, away: object | null): Promise<void> {
  const conversation = toConversation(row);
  if (away && conversation.handoffTransfer) Object.assign(conversation.handoffTransfer, away);
  await bus
    .appendConversation(row.id, "conversation.updated", { conversation })
    .catch((err: unknown) => log.warn({ err, conversationId: row.id }, "conversation event not stored"));
}

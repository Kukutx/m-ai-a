import type { Sql } from "../db/pool.js";
import { DEDUPE_DAYS } from "../channels/timing.js";
import { eraseWordsLeft } from "./audit.js";
import { noteUse } from "../examples/marks.js";

/**
 * Permanently delete conversations past their tenant's retention period
 * (or the server default), legacy soft-deleted conversations, and finished
 * job rows older than 30 days. Bounded batches keep each pass cheap.
 */
/** Conversations one pass deletes: batches of PURGE_BATCH, at most PURGE_BATCHES of them; the rest go in the next pass. */
const PURGE_BATCH = 500;
const PURGE_BATCHES = 20;

export interface RetentionOptions {
  /** The pass stopped at its limit with conversations perhaps still past their period: `deleted` went in this pass. */
  onBacklog?: ((deleted: number) => void) | undefined;
}

export async function purgeExpired(sql: Sql, defaultDays: number, opts: RetentionOptions = {}): Promise<number> {
  let total = 0;
  await noteUse(sql);
  for (let i = 0; i < PURGE_BATCHES; i++) {
    // One in use at this moment is left to the next pass: waiting for it with others locked could wait for ever.
    const rows = await sql`
      DELETE FROM conversations WHERE id = ANY(ARRAY(
        SELECT c.id FROM conversations c JOIN tenants t ON t.id = c.tenant_id
        WHERE c.deleted_at IS NOT NULL
           OR (coalesce(t.retention_days, ${defaultDays}) > 0
               AND c.updated_at < now() - make_interval(days => coalesce(t.retention_days, ${defaultDays})))
        LIMIT ${PURGE_BATCH} FOR UPDATE OF c SKIP LOCKED))
      RETURNING id`;
    total += rows.length;
    if (rows.length < PURGE_BATCH) break;
    if (i === PURGE_BATCHES - 1) opts.onBacklog?.(total);
  }
  // Memories not used within the retention period go too.
  await sql`
    DELETE FROM memories m USING tenants t
    WHERE t.id = m.tenant_id AND coalesce(t.retention_days, ${defaultDays}) > 0
      AND greatest(m.updated_at, m.last_used_at) < now() - make_interval(days => coalesce(t.retention_days, ${defaultDays}))`;
  // An anonymous id closed to a conversation or ended (1.0.55) is kept while it owns one, while its conversation goes on
  // under another id (moveIdentity: erasing the earlier id erases it too), or while its days run (a closure whose
  // conversation the visitor deleted): then nothing of it is left to protect.
  await sql`
    DELETE FROM closed_identities ci
    WHERE (ci.revoked_at IS NOT NULL OR ci.until <= now())
      AND NOT EXISTS (SELECT 1 FROM conversations c
                      WHERE c.tenant_id = ci.tenant_id AND c.widget_id = ci.widget_id AND c.subject_id = ci.subject_id)
      AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.id = ci.conversation_id AND c.tenant_id = ci.tenant_id)`;
  // A link between anonymous ids of one tab (1.0.55) only counts visitors: it goes once its id owns no conversation (a
  // day after it was made, as the conversation may follow the session).
  await sql`
    DELETE FROM visitor_links vl
    WHERE vl.created_at < now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM conversations c
                      WHERE c.tenant_id = vl.tenant_id AND c.widget_id = vl.widget_id AND c.subject_id = vl.subject_id)`;
  // Recorded searches follow the conversation retention.
  await sql`
    DELETE FROM searches x USING tenants t
    WHERE t.id = x.tenant_id AND coalesce(t.retention_days, ${defaultDays}) > 0
      AND x.created_at < now() - make_interval(days => coalesce(t.retention_days, ${defaultDays}))`;
  // Topic reports quote questions, so they follow the same retention.
  await sql`
    DELETE FROM topic_reports x USING tenants t
    WHERE t.id = x.tenant_id AND coalesce(t.retention_days, ${defaultDays}) > 0
      AND x.created_at < now() - make_interval(days => coalesce(t.retention_days, ${defaultDays}))`;
  // The usage ledger holds only numbers, but follows the same period: its UTC days that ended before it.
  await sql`
    DELETE FROM usage_ledger x USING tenants t
    WHERE t.id = x.tenant_id AND coalesce(t.retention_days, ${defaultDays}) > 0
      AND x.day < ((now() - make_interval(days => coalesce(t.retention_days, ${defaultDays}))) AT TIME ZONE 'UTC')::date`;
  // Searches of official websites are counted only for their day's limit (1.0.50): older days go.
  await sql`DELETE FROM official_searches WHERE day < (now() AT TIME ZONE 'UTC')::date - 2`;
  // Readings of law texts likewise (1.0.54).
  await sql`DELETE FROM law_reads WHERE day < (now() AT TIME ZONE 'UTC')::date - 2`;
  // Images uploaded but never sent with a question.
  await sql`DELETE FROM attachments WHERE message_id IS NULL AND created_at < now() - interval '24 hours'`;
  await sql`DELETE FROM jobs WHERE status IN ('succeeded', 'failed') AND updated_at < now() - interval '30 days'`;
  // A delivery that ended holds no body (jobs.ts): those ended under an earlier version lose it here.
  for (let i = 0; i < PURGE_BATCHES; i++) {
    const { count } = await sql`
      UPDATE jobs SET payload = payload - 'body' WHERE id = ANY(ARRAY(
        SELECT id FROM jobs WHERE type = 'deliver_webhook' AND status IN ('succeeded', 'failed') AND payload ? 'body'
        LIMIT ${PURGE_BATCH} FOR UPDATE SKIP LOCKED))`;
    if (count < PURGE_BATCH) break;
  }
  // What earlier versions wrote of a conversation in the audit log goes with it.
  for (let i = 0; i < PURGE_BATCHES; i++) if ((await eraseWordsLeft(sql, PURGE_BATCH)) < PURGE_BATCH) break;
  // Live events are only needed while clients are connected; the messages themselves stay.
  await sql`DELETE FROM conversation_events WHERE created_at < now() - interval '7 days'`;
  // Channels: incoming rows only stop a provider's repeated call (their text is already in the conversation), and a
  // person's thread (their address) goes once their conversations have and nothing happened within the retention period.
  await sql`DELETE FROM channel_inbound WHERE created_at < now() - make_interval(days => ${DEDUPE_DAYS})`;
  // An erasure's hash is kept as long as a repeat of what came before it can arrive (channels/core.ts storeIncoming).
  await sql`DELETE FROM channel_erasures WHERE erased_at < now() - make_interval(days => ${DEDUPE_DAYS})`;
  await sql`
    DELETE FROM channel_threads x USING tenants t
    WHERE t.id = x.tenant_id AND coalesce(t.retention_days, ${defaultDays}) > 0 AND x.conversation_id IS NULL
      AND x.updated_at < now() - make_interval(days => coalesce(t.retention_days, ${defaultDays}))`;
  return total;
}

const COMPACT_BATCH = 500;

/**
 * Delete the text deltas of runs that ended more than an hour ago: they only serve streams
 * and resumes, and the message keeps the full text. Their count stays on the run (delta_count,
 * for the run inspector); the run's other events stay with the conversation. Returns how many
 * rows were deleted.
 */
export async function compactRunEvents(sql: Sql): Promise<number> {
  let total = 0;
  for (let i = 0; i < 20; i++) {
    const rows = await sql<{ n: number }[]>`
      WITH due AS (
        SELECT id FROM runs WHERE delta_count IS NULL AND finished_at < now() - interval '1 hour'
        ORDER BY finished_at LIMIT ${COMPACT_BATCH} FOR UPDATE SKIP LOCKED),
      gone AS (
        DELETE FROM run_events e USING due WHERE e.run_id = due.id AND e.type = 'message.delta' RETURNING e.run_id),
      counted AS (
        SELECT due.id, count(gone.run_id)::int AS n FROM due LEFT JOIN gone ON gone.run_id = due.id GROUP BY due.id)
      UPDATE runs r SET delta_count = counted.n FROM counted WHERE r.id = counted.id
      RETURNING counted.n`;
    total += rows.reduce((sum, r) => sum + r.n, 0);
    if (rows.length < COMPACT_BATCH) break;
  }
  return total;
}

/**
 * Empties the answers to a run's questions (runs/inputs.ts) that are no longer needed: taken by the run, or never taken
 * and the run has ended (or, whatever became of it, a day has passed). The row stays and says that there was an answer;
 * an untaken one can no longer be taken. Returns how many rows were emptied.
 */
export async function emptyUsedAnswers(sql: Sql): Promise<number> {
  let total = 0;
  for (let i = 0; i < 20; i++) {
    const rows = await sql`
      WITH due AS (
        SELECT i.run_id, i.call_id FROM run_inputs i JOIN runs r ON r.id = i.run_id
        WHERE i.data <> '{}'
          AND (i.taken_at IS NOT NULL OR r.finished_at IS NOT NULL
               OR coalesce(i.answered_at, i.created_at) < now() - interval '1 day')
        LIMIT ${COMPACT_BATCH} FOR UPDATE OF i SKIP LOCKED)
      UPDATE run_inputs i SET data = '{}', taken_at = coalesce(i.taken_at, now()) FROM due
      WHERE i.run_id = due.run_id AND i.call_id = due.call_id
      RETURNING i.call_id`;
    total += rows.length;
    if (rows.length < COMPACT_BATCH) break;
  }
  return total;
}

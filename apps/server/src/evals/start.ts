/**
 * Starting a quality-test run, by a person (POST /v1/admin/evals/{id}/runs) or by the suite's schedule (1.0.55: weekly,
 * with the knowledge check; off unless the suite sets it).
 */
import type { Sql } from "../db/pool.js";
import { getAssistant, type AssistantRow } from "../db/store.js";
import { enqueueJob } from "../knowledge/jobs.js";
import { badRequest, conflictBecause, notFound } from "../lib/errors.js";
import { createRun, type RunRow, type SuiteRow } from "./evals.js";

/** A scheduled suite runs again this many days after its last scheduled run. */
export const SCHEDULE_DAYS = 7;

export interface RunStart {
  suite: SuiteRow;
  assistant: Pick<AssistantRow, "id" | "tenant_id" | "version">;
  /** The saved version to run, or the current configuration. */
  version?: number | undefined;
  judge: boolean;
  repeat: boolean;
  knowledgeCheck: boolean;
  createdBy: string | null;
  trigger: "manual" | "schedule";
}

/**
 * One run of a suite at a time: the suite's row is held from the check to the new run's job, so a second start (another
 * tab, another admin, the schedule) waits, then finds this run. NO KEY UPDATE (the key does not change): the foreign-key
 * check of a row that references the suite, such as a case, does not wait for it. The assistant first, as the new run's
 * foreign key would take it: deleting it takes the assistant, then its suites, so the two never wait for each other.
 * A person's start that finds a run in progress is refused (409 `already_running`); the schedule's is skipped (null),
 * and so is one that finds the suite held, no longer scheduled, or run by the schedule meanwhile.
 */
export async function startRun(sql: Sql, p: RunStart): Promise<RunRow | null> {
  const scheduled = p.trigger === "schedule";
  return sql.begin(async (tx) => {
    const [kept] = await tx`SELECT 1 FROM assistants WHERE tenant_id = ${p.assistant.tenant_id} AND id = ${p.assistant.id} FOR KEY SHARE`;
    if (!kept) {
      if (scheduled) return null;
      throw badRequest(`assistant ${p.assistant.id} not found`);
    }
    const [locked] = await tx<{ schedule: string | null }[]>`
      SELECT schedule FROM eval_suites WHERE tenant_id = ${p.suite.tenant_id} AND id = ${p.suite.id}
      FOR NO KEY UPDATE ${scheduled ? tx`SKIP LOCKED` : tx``}`;
    if (!locked) {
      if (scheduled) return null;
      throw notFound("evaluation suite");
    }
    const active = await tx`SELECT 1 FROM eval_runs WHERE suite_id = ${p.suite.id} AND status IN ('queued', 'running') LIMIT 1`;
    if (active.length) {
      if (scheduled) return null;
      throw conflictBecause("a run of this suite is already in progress", "already_running");
    }
    if (scheduled) {
      if (locked.schedule !== "weekly") return null;
      const [recent] = await tx`
        SELECT 1 FROM eval_runs WHERE suite_id = ${p.suite.id} AND trigger = 'schedule'
          AND created_at > now() - make_interval(days => ${SCHEDULE_DAYS}) + interval '10 minutes' LIMIT 1`;
      if (recent) return null;
    }
    const created = await createRun(tx, {
      suite: p.suite,
      assistantId: p.assistant.id,
      assistantVersion: p.version ?? p.assistant.version,
      pinned: p.version !== undefined,
      judge: p.judge,
      createdBy: p.createdBy,
      trigger: p.trigger,
      repeat: p.repeat,
      knowledgeCheck: p.knowledgeCheck,
    });
    await enqueueJob(tx, p.suite.tenant_id, "run_eval", { runId: created.id });
    return created;
  });
}

/**
 * The schedule (every 15 minutes on one instance, main.ts): a run of each suite set to `weekly` whose last scheduled run
 * is 7 days old or more (10 minutes' leeway, so the round that started the last one counts), in an active tenant. On the
 * assistant's current configuration, with the judge and the knowledge check, each case asked once. Returns how many
 * runs it started.
 */
export async function scheduleEvalRuns(sql: Sql): Promise<number> {
  const due = await sql<SuiteRow[]>`
    SELECT s.* FROM eval_suites s
    JOIN tenants t ON t.id = s.tenant_id
    WHERE s.schedule = 'weekly' AND t.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM eval_runs r WHERE r.suite_id = s.id AND r.trigger = 'schedule'
                        AND r.created_at > now() - make_interval(days => ${SCHEDULE_DAYS}) + interval '10 minutes')
    ORDER BY s.id LIMIT 100`;
  let started = 0;
  for (const suite of due) {
    const assistant = await getAssistant(sql, suite.tenant_id, suite.assistant_id);
    if (!assistant) continue;
    const run = await startRun(sql, { suite, assistant, judge: true, repeat: false, knowledgeCheck: true, createdBy: null, trigger: "schedule" });
    if (run) started++;
  }
  return started;
}

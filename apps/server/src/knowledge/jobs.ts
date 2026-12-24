import { hostname } from "node:os";
import type { Logger } from "pino";
import { JOB_MAX_RUN_MS_DEFAULT } from "../config.js";
import type { Sql } from "../db/pool.js";
import { newId } from "../lib/ids.js";
import { withSpan } from "../lib/telemetry.js";

export type JobType = "ingest_source" | "deliver_webhook" | "run_eval" | "analyze_topics" | "check_suggestions" | "operator_alert" | "operator_escalation";
export interface JobRow {
  id: string;
  tenant_id: string;
  type: JobType;
  payload: Record<string, unknown>;
  attempts: number;
}

/**
 * Webhooks retry for about 4 hours (after 30 s, 1, 2, 4, 8, 16 and 32 minutes, then every hour); ingestion three times; an alert to the team twice more, 30 s
 * and a minute later (safe to run again: inbox/alerts.ts tells each computer once, and drops an alert too old to help).
 */
const MAX_ATTEMPTS: Record<JobType, number> = { ingest_source: 3, deliver_webhook: 11, run_eval: 2, analyze_topics: 2, check_suggestions: 2, operator_alert: 3, operator_escalation: 3 };
const STALE_AFTER = "15 minutes";
/** What a job found stale at its last attempt fails with: no attempt ended it. */
export const STOPPED_ERROR = "stopped without finishing: its worker stopped, or it ran longer than JOB_MAX_RUN_MS";
/** How often a running job's lock is renewed, well within STALE_AFTER. */
const HEARTBEAT_MS = 60_000;

/** How long a server that could not do a job (NotThisServer) takes no other of that type. */
const LEAVE_MS = 30_000;

/**
 * What a handler throws when this server cannot do a job and another may, such as one that needs a secret saved under a
 * SECRET_KEY this server does not have: the job goes back to the queue at once with its attempts as they were, and this
 * server takes no job of that type for LEAVE_MS, so another takes it first. How long it may go on so is the handler's to
 * end (an alert too old is given up).
 */
export class NotThisServer extends Error {}

/** What a handler throws when another attempt cannot help: the job fails at once, with this message. */
export class NotAgain extends Error {}

/**
 * What a handler throws when its job cannot run for a moment, such as the sync of a source that another run is about to
 * let go: the job goes back to the queue with its attempts as they were, to run again after `seconds`. How long it may
 * go on so is the handler's to end.
 */
export class NotYet extends Error {
  constructor(
    message: string,
    readonly seconds: number,
  ) {
    super(message);
  }
}

/** How many times the job went back unattempted (NotThisServer, NotYet), kept in its payload: `attempts` counts every claim, so that no two runs of a job hold it alike. */
const putBack = (job: { payload?: JobRow["payload"] }): number => (typeof job.payload?.putBack === "number" ? job.payload.putBack : 0);
type Attempt = Pick<JobRow, "type" | "attempts"> & { payload?: JobRow["payload"] };
/** Which attempt this run is, of how many (as the log says it). */
const attemptOf = (job: Attempt) => ({ attempt: job.attempts - putBack(job), of: MAX_ATTEMPTS[job.type] ?? 3 });
/** Whether this run of a job is its last attempt: a failure is not tried again. */
export const isLastAttempt = (job: Attempt): boolean => attemptOf(job).attempt >= attemptOf(job).of;

/** How often the end of a job that could not be saved is tried again: after 100 ms, then twice as long each time, up to this. */
const SAVE_EVERY_MS = 5_000;
/** For how long: a job not renewed for longer is taken for stale, and runs again by itself (STALE_AFTER). */
const SAVE_FOR_MS = 15 * 60_000;
/**
 * Whether saving the end of a job may work a little later: the database is out of reach, starting, stopping, busy or
 * read-only for now. Not when it refuses what is saved (data, constraints, SQL), nor once the pool is closed.
 */
const mayPass = (err: unknown): boolean => {
  const code = String((err as { code?: unknown } | null)?.code ?? "");
  return !/^(?:22|23|42)[0-9A-Z]{3}$/.test(code) && code !== "CONNECTION_ENDED" && code !== "CONNECTION_DESTROYED";
};

/**
 * The job, while it is still this attempt's: no later attempt has claimed it (each claim counts one more) and it has
 * not ended. A job reset as stale but not claimed again is still this attempt's to end; one claimed again, or failed
 * as stale after its last attempt, is not.
 */
export const held = (sql: Sql, job: Pick<JobRow, "id" | "attempts">) =>
  sql`id = ${job.id} AND attempts = ${job.attempts} AND status IN ('running', 'queued')`;

/**
 * SQL: what a job that ended keeps of its payload. A webhook delivery loses its body: it holds what people
 * wrote, and nothing sends it any more, while its row stays 30 days for the list of deliveries.
 */
const endedPayload = (sql: Sql) => sql`CASE WHEN type = 'deliver_webhook' THEN payload - 'body' ELSE payload END`;

/** Queues a job, to run now or `afterSeconds` from now (run_after). */
export async function enqueueJob(
  sql: Sql | import("postgres").TransactionSql<{}>,
  tenantId: string,
  type: JobType,
  payload: Record<string, unknown>,
  options: { afterSeconds?: number } = {},
): Promise<string> {
  const id = newId("job");
  const after = Math.max(0, options.afterSeconds ?? 0);
  await sql`INSERT INTO jobs (id, tenant_id, type, payload, run_after)
    VALUES (${id}, ${tenantId}, ${type}, ${sql.json(payload as never)}, now() + make_interval(secs => ${after}))`;
  return id;
}

/**
 * Lanes run independently, so slow work (a crawl, an evaluation run) never
 * delays webhook deliveries, alerts to the team, nor the checks of suggested questions.
 */
export const DEFAULT_LANES: JobType[][] = [["deliver_webhook"], ["ingest_source"], ["run_eval", "analyze_topics"], ["check_suggestions"], ["operator_alert", "operator_escalation"]];

/**
 * Postgres-backed job queue (FOR UPDATE SKIP LOCKED): safe with many workers,
 * survives restarts, no extra infrastructure.
 */
export class JobWorker {
  private stopped = false;
  private wake = () => {};
  /** Resolved when stop() is called. */
  private readonly stopping = new Promise<void>((ok) => (this.wake = () => ok()));
  private loop: Promise<unknown> | null = null;
  /** The types left to other servers for now (NotThisServer), until when. */
  private readonly left = new Map<JobType, number>();
  private readonly workerId = `${hostname()}:${process.pid}`;

  constructor(
    private readonly sql: Sql,
    private readonly log: Logger,
    /** Only job types with a handler are claimed. */
    private readonly handlers: Partial<Record<JobType, (job: JobRow) => Promise<void>>>,
    private readonly idleMs = 1000,
    private readonly lanes: JobType[][] = DEFAULT_LANES,
    /**
     * How often a running job's lock is renewed, and how long a job is waited for at most. gaveUp ends, by job type,
     * the work of a job failed as stale (a sync, an evaluation run, a report), which no handler ends.
     */
    private readonly options: {
      heartbeatMs?: number;
      maxRunMs?: number;
      gaveUp?: Partial<Record<JobType, (job: JobRow, error: string) => Promise<void>>>;
    } = {},
  ) {}

  start(): void {
    this.loop ??= Promise.all(
      this.lanes.map((types) => types.filter((t) => this.handlers[t])).filter((types) => types.length).map((types) => this.run(types)),
    );
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wake();
    await this.loop;
  }

  /** Claim and run one job (of the given types, default any); returns false when the queue is empty. */
  async tick(only?: JobType[]): Promise<boolean> {
    const types = (only ?? (Object.keys(this.handlers) as JobType[])).filter((t) => this.handlers[t] && (this.left.get(t) ?? 0) <= Date.now());
    if (!types.length) return false;
    // Stale: its worker stopped, or left it behind (JOB_MAX_RUN_MS). Set back, or failed after its last attempt.
    const last = () => this.sql`attempts - CASE WHEN jsonb_typeof(payload->'putBack') = 'number' THEN (payload->>'putBack')::int ELSE 0 END >= coalesce((${this.sql.json(MAX_ATTEMPTS)}::jsonb ->> type)::int, 3)`;
    const reset = await this.sql<(JobRow & { status: string })[]>`
      UPDATE jobs SET status = CASE WHEN ${last()} THEN 'failed' ELSE 'queued' END,
        payload = CASE WHEN ${last()} THEN ${endedPayload(this.sql)} ELSE payload END,
        last_error = CASE WHEN ${last()} THEN ${STOPPED_ERROR} ELSE last_error END, locked_at = NULL, locked_by = NULL, updated_at = now()
      WHERE status = 'running' AND locked_at < now() - ${STALE_AFTER}::interval
      RETURNING id, tenant_id, type, payload, attempts, status`;
    for (const job of reset) if (job.status === "failed") await this.gaveUp(job);
    // Tenants take turns: the ready job of the tenant whose last job of that type was claimed longest ago (or never),
    // the oldest first within a tenant, so one tenant's backlog never holds another's jobs back. Each type keeps its
    // own turns, so neither type of a shared lane waits behind the other's backlog. A suspended organisation's jobs
    // wait in the queue until it is reactivated.
    const rows = await this.sql<JobRow[]>`
      WITH next AS (
        SELECT j.id FROM jobs j
        LEFT JOIN job_turns t ON t.type = j.type AND t.tenant_id = j.tenant_id
        WHERE j.status = 'queued' AND j.run_after <= now() AND j.type = ANY(${types})
          AND NOT EXISTS (SELECT 1 FROM tenants s WHERE s.id = j.tenant_id AND s.status = 'suspended')
        ORDER BY t.claimed_at NULLS FIRST, j.created_at
        FOR UPDATE OF j SKIP LOCKED LIMIT 1
      ), claimed AS (
        UPDATE jobs SET status = 'running', locked_at = now(), locked_by = ${this.workerId},
                        attempts = attempts + 1, updated_at = now()
        WHERE id = (SELECT id FROM next)
        RETURNING id, tenant_id, type, payload, attempts
      ), turn AS (
        INSERT INTO job_turns (type, tenant_id, claimed_at) SELECT type, tenant_id, now() FROM claimed
        ON CONFLICT (type, tenant_id) DO UPDATE SET claimed_at = EXCLUDED.claimed_at
      )
      SELECT id, tenant_id, type, payload, attempts FROM claimed`;
    const job = rows[0];
    if (!job) return false;
    let failure: unknown;
    let failed = false;
    try {
      const ended = await withSpan(`job ${job.type}`, { attributes: { "m_ai_a.job_id": job.id, "m_ai_a.job_attempt": attemptOf(job).attempt } }, () =>
        this.beating(job, () => this.handlers[job.type]!(job)),
      );
      // Left behind at the longest run time: nothing is recorded, the stale reset takes the job.
      if (!ended) return true;
    } catch (err) {
      [failure, failed] = [err, true];
    }
    const at = Date.now();
    if (!failed) {
      await this.save(job, () => this.sql`UPDATE jobs SET status = 'succeeded', payload = ${endedPayload(this.sql)}, last_error = NULL, updated_at = now() WHERE ${held(this.sql, job)}`);
      return true;
    }
    // No NUL: PostgreSQL's text takes none.
    const message = ((failure as Error)?.message ?? String(failure)).replaceAll("\0", "").slice(0, 1000);
    if (failure instanceof NotThisServer || failure instanceof NotYet) {
      const seconds = failure instanceof NotYet ? failure.seconds : 0;
      if (failure instanceof NotThisServer) this.left.set(job.type, at + LEAVE_MS);
      this.log.info({ job: job.id, type: job.type, err: message }, seconds ? "job put back for a moment" : "job left to another server");
      await this.save(job, () => this.sql`
        UPDATE jobs SET status = 'queued', last_error = ${message}, locked_at = NULL, run_after = now() + make_interval(secs => ${seconds}), updated_at = now(),
          payload = jsonb_set(payload, '{putBack}', to_jsonb(${putBack(job) + 1}::int))
        WHERE ${held(this.sql, job)}`);
      return true;
    }
    const final = failure instanceof NotAgain || isLastAttempt(job);
    const { attempt, of } = attemptOf(job);
    this.log.warn({ job: job.id, type: job.type, attempt, of, err: message }, final ? "job failed, not tried again" : "job failed");
    // Its next attempt waits from the failure: one saved only once the database answers again may start at once.
    const wait = Math.min(3600, 15 * 2 ** attempt);
    await this.save(job, () => this.sql`
      UPDATE jobs SET status = ${final ? "failed" : "queued"}, payload = ${final ? endedPayload(this.sql) : this.sql`payload`}, last_error = ${message}, locked_at = NULL,
        run_after = now() + make_interval(secs => ${Math.max(0, wait - Math.round((Date.now() - at) / 1000))}), updated_at = now()
      WHERE ${held(this.sql, job)}`);
    return true;
  }

  /**
   * Saves how an attempt ended. While the database does not take it (it dropped for a moment, perhaps what the job failed
   * for) it is kept and tried again, until it answers, the server stops, or the job is stale by now; the lane waits, as
   * its next job is behind the same database. Safe to repeat: it changes the job only while this attempt holds it.
   */
  private async save(job: JobRow, write: () => PromiseLike<unknown>): Promise<void> {
    const from = Date.now();
    for (let wait = 100; ; wait = Math.min(SAVE_EVERY_MS, wait * 2)) {
      try {
        await write();
        return;
      } catch (err) {
        if (this.stopped || !mayPass(err) || Date.now() - from > SAVE_FOR_MS) {
          this.log.warn({ job: job.id, type: job.type, err }, "the end of a job could not be saved: it runs again once stale (15 minutes), or fails if that was its last attempt");
          return;
        }
        if (wait === 100) this.log.warn({ job: job.id, type: job.type, err }, "the end of a job could not be saved: tried again until the database answers");
      }
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([this.stopping, new Promise((ok) => (timer = setTimeout(ok, wait)))]);
      clearTimeout(timer);
    }
  }

  /** A job failed as stale: said, and its work ended by its type's gaveUp. */
  private async gaveUp(job: JobRow): Promise<void> {
    this.log.warn({ job: job.id, type: job.type, ...attemptOf(job), err: STOPPED_ERROR }, "job failed, not tried again");
    const end = this.options.gaveUp?.[job.type];
    if (end) await end(job, STOPPED_ERROR).catch((err: unknown) => this.log.warn({ err, job: job.id }, "the work of a failed job could not be set failed"));
  }

  /**
   * Runs the handler with the job's lock renewed meanwhile: a job still running never looks stale, to any lane or
   * worker. Up to the longest run time: a handler still running then (a database call that hangs) is left behind, so
   * its lane takes the next job, and its job goes to the stale reset; how that handler ends is never recorded.
   * Returns whether the handler ended (it throws when the handler failed).
   */
  private async beating(job: JobRow, run: () => Promise<void>): Promise<boolean> {
    const maxRunMs = this.options.maxRunMs ?? JOB_MAX_RUN_MS_DEFAULT;
    const beat = setInterval(() => {
      this.sql`UPDATE jobs SET locked_at = now() WHERE ${held(this.sql, job)} AND status = 'running'`.catch((err: unknown) =>
        this.log.warn({ err, job: job.id }, "job lock could not be renewed"),
      );
    }, this.options.heartbeatMs ?? HEARTBEAT_MS);
    beat.unref();
    let ceiling: NodeJS.Timeout | undefined;
    const overdue = new Promise<false>((r) => (ceiling = setTimeout(() => r(false), maxRunMs)).unref());
    const running = Promise.resolve().then(run);
    try {
      const ended = await Promise.race([running.then(() => true), overdue]);
      if (!ended) {
        this.log.warn({ job: job.id, type: job.type, attempt: job.attempts, maxRunMs }, "job still running after JOB_MAX_RUN_MS: left behind, it runs again once stale (15 minutes), or fails if that was its last attempt");
        running.then(
          () => this.log.info({ job: job.id, attempt: job.attempts }, "a job left behind at JOB_MAX_RUN_MS ended: not recorded"),
          (err: unknown) => this.log.info({ job: job.id, attempt: job.attempts, err: (err as Error)?.message }, "a job left behind at JOB_MAX_RUN_MS failed: not recorded"),
        );
      }
      return ended;
    } finally {
      clearInterval(beat);
      clearTimeout(ceiling);
    }
  }

  private async run(types: JobType[]): Promise<void> {
    while (!this.stopped) {
      let worked = false;
      try {
        worked = await this.tick(types);
      } catch (err) {
        this.log.error({ err }, "job worker error");
      }
      if (!worked) await new Promise((r) => setTimeout(r, this.idleMs));
    }
  }
}

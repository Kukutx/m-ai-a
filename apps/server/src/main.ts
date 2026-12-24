import { loadConfigOrExit } from "./config.js";
import { debugLevel, exitOnDatabaseProblem, prepareDatabase, startupProblem, targetOf } from "./db/startup.js";
import { createApp } from "./http/app.js";
import { serveHttp } from "./http/listen.js";
import { embedStale, ingestGaveUp, ingestJob, repairVectorIndexes, scheduleDueSyncs } from "./knowledge/ingest.js";
import { repairLeftOut } from "./knowledge/leftOut.js";
import { vectorSupport } from "./knowledge/retrieve.js";
import { JobWorker } from "./knowledge/jobs.js";
import { metrics } from "./lib/metrics.js";
import { compactRunEvents, emptyUsedAnswers, purgeExpired } from "./lib/retention.js";
import { withMaintenanceLock } from "./lib/maintenance.js";
import { refreshUpdateCheck } from "./updates/releases.js";
import { purgeAudit } from "./lib/audit.js";
import { purgeSessions } from "./auth/console.js";
import { closeDatabase, createServices, serverVersion } from "./services.js";
import type { Sql } from "./db/pool.js";
import { initTelemetry } from "./lib/telemetry.js";
import { deliverWebhook } from "./webhooks/webhooks.js";
import { deliverOperatorAlert, pushKeys } from "./inbox/alerts.js";
import { deliverOperatorEscalation } from "./inbox/escalation.js";
import { remindersAvailable, sendReminders } from "./inbox/reminders.js";
import { failEvalRun, runEvalJob } from "./evals/evals.js";
import { analyzeTopicsJob, failTopicReport, scheduleDigests } from "./insights/topics.js";
import { logUnreadableSecrets, SALT_MOVE_AFTER_MS, secretSaltMover } from "./ops/rotateSecrets.js";
import { checkSuggestionsJob } from "./suggestions/check.js";
import { scheduleSuggestionChecks } from "./suggestions/queue.js";
import { expireWaits } from "./runs/handoffWaits.js";
import { lifecycleRound } from "./platform/lifecycleJobs.js";
import { markEarlierExamples } from "./examples/earlier.js";
import { INSTALLATION_REFRESH_MS, useInstallationLanguage } from "./lib/installation.js";
import { HANDOFF_MAIL_INTERVAL_MS, mailWaiting } from "./runs/handoffMail.js";
import { LEAVERS_INTERVAL_MS, returnLeftRequests } from "./inbox/leavers.js";

// A setting that cannot work stops the server with one line per problem.
const cfg = loadConfigOrExit();
// Tracing must be registered before anything creates spans.
const telemetry = await initTelemetry(serverVersion());
const s = createServices(cfg);
const { log, sql } = s;

// A database that cannot be used stops the server with one line saying what to do (the stack with LOG_LEVEL=debug).
const exitOnDatabase = (err: unknown): never => exitOnDatabaseProblem(startupProblem(err, targetOf(sql, cfg.DATABASE_URL)), debugLevel(cfg.LOG_LEVEL));
const applied = await prepareDatabase(sql, cfg.DATABASE_URL, (warning) => log.warn(warning)).catch(exitOnDatabase);
if (applied.length) log.info({ applied }, "migrations applied");
// The installation's language chosen in the console replaces DEFAULT_LANGUAGE; read again below, for another server's choice.
const readLanguage = () => useInstallationLanguage(sql, cfg.DEFAULT_LANGUAGE).catch((err: unknown) => log.warn({ err }, "the installation's language could not be read"));
await readLanguage();
// What an installation set up by an earlier version made by itself, recognised once (the seed records its own).
await markEarlierExamples(sql, cfg.DEFAULT_RETENTION_DAYS).catch((err: unknown) => log.warn({ err }, "the installation's examples could not be recognised"));
// Check of the vector extension (warns when filtered vector search may miss results).
void vectorSupport(sql, log).catch((err: unknown) => log.warn({ err }, "could not read the pgvector version"));
// A vector index that an earlier build left invalid, or never built, is not used by search: built again, in the background.
void repairVectorIndexes(sql, { log }).catch((err: unknown) => log.warn({ err }, "the vector indexes could not be checked"));
void repairLeftOut(sql, log).catch((err: unknown) => log.warn({ err }, "the pages left out could not be checked"));
await s.bus.listen().catch(exitOnDatabase);
// AI models connected in the console; reloaded after each change and every few seconds.
await s.connections.refresh().catch((err: unknown) => log.warn({ err }, "model connections could not be loaded"));
s.connections.start();

const worker = cfg.RUN_WORKER
  ? new JobWorker(sql, log, {
      ingest_source: ingestJob(s.ingest),
      deliver_webhook: (job) =>
        deliverWebhook({ sql, key: s.secretsKey, log, allowPrivate: cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS }, job).then(
          () => metrics.webhooks.inc({ status: "ok" }),
          (err: unknown) => {
            metrics.webhooks.inc({ status: "error" });
            throw err;
          },
        ),
      run_eval: (job) => runEvalJob({ sql, models: s.models, log, limits: { concurrency: cfg.EVAL_CONCURRENCY, caseTimeoutMs: cfg.EVAL_CASE_TIMEOUT_MS } }, job),
      analyze_topics: (job) => analyzeTopicsJob({ sql, models: s.models, log, publicBaseUrl: cfg.PUBLIC_BASE_URL }, job),
      check_suggestions: (job) => checkSuggestionsJob({ sql, models: s.models, log }, job),
      operator_alert: (job) => deliverOperatorAlert({ sql, log, cfg, key: s.secretsKey }, job).then(() => {}),
      operator_escalation: (job) => deliverOperatorEscalation({ sql, log, cfg, key: s.secretsKey }, job).then(() => {}),
    }, undefined, undefined, {
      maxRunMs: cfg.JOB_MAX_RUN_MS,
      gaveUp: {
        ingest_source: ingestGaveUp(s.ingest),
        run_eval: (job, error) => failEvalRun(sql, String(job.payload.runId), error),
        analyze_topics: (job, error) => failTopicReport(sql, String(job.payload.reportId), error),
      },
    })
  : null;
worker?.start();
// Channels (messaging services): their worker asks the questions and sends answers and replies, in order, with retries.
if (cfg.RUN_WORKER) s.channels?.start();
// Secrets saved under another SECRET_KEY (a backup restored here, say): one warning each, at start.
void logUnreadableSecrets(sql, s.secretsKey, log).catch((err: unknown) => log.warn({ err }, "stored secrets could not be checked"));
// The key pair of operator alerts (1.0.55): made, or replaced when it cannot be read, here; reading the alerts' state
// never writes, so a console offers push only once it exists. When it fails here (the database busy at start), tried
// again after 30 s, then less often, up to every 5 minutes, until it is made; notifications in an open tab do not wait.
const preparePushKeys = (wait = 30_000): void => {
  void pushKeys({ sql, cfg, key: s.secretsKey, log }, { make: true }).catch((err: unknown) => {
    log.warn({ err, retryInSeconds: wait / 1000 }, "the key pair of operator alerts could not be prepared");
    setTimeout(() => preparePushKeys(Math.min(wait * 2, 300_000)), wait).unref();
  });
};
preparePushKeys();
/**
 * A periodic task that runs on one instance at a time: with several replicas, the one that
 * takes the task's advisory lock runs it and the others skip that round. `db` is the task's own
 * connection, without the statement limit (see withMaintenanceLock).
 */
const maintenance = (task: string, ms: number, fn: (db: Sql) => Promise<unknown>) =>
  setInterval(() => void withMaintenanceLock(sql, task, fn).catch((err) => log.warn({ err, task }, "maintenance task failed")), ms);

/**
 * Documents and source descriptions stored before embeddings were turned on (or with another model)
 * get vectors in the background.
 */
let backfilling = false;
const backfill = () => {
  if (!worker || backfilling) return;
  backfilling = true;
  // One instance at a time: every worker would otherwise read and embed the same chunks. On the pool: its statements
  // are batches of a few passages, and a vector index it starts is built there.
  void withMaintenanceLock(sql, "embedding-backfill", () => embedStale(s.ingest))
    .catch((err) => log.warn({ err }, "embedding backfill failed"))
    .finally(() => (backfilling = false));
};
backfill();
// Suggested questions not checked in the last day (or never, after an upgrade): at start, then every hour.
const suggestionChecks = () => withMaintenanceLock(sql, "suggestion-checks", (db) => scheduleSuggestionChecks(db));
if (worker) void suggestionChecks().catch((err) => log.warn({ err }, "suggestion checks could not be scheduled"));

// Whether a newer version is published (1.0.55): asked at most once a day per installation (the answer is kept in the
// database), at start and then every hour to see whether the day has passed; one instance at a time.
const updateCheck = () =>
  withMaintenanceLock(sql, "update-check", (db) =>
    refreshUpdateCheck(db, { url: cfg.UPDATE_CHECK_URL, notesUrl: cfg.UPDATE_NOTES_URL, version: s.version }, log),
  ).catch((err) => log.debug({ err }, "update check failed"));
if (cfg.UPDATE_CHECK) void updateCheck();

/** Waits for a person past their limit (1.0.47): one round at a time here; other instances skip what one holds. */
let expiring = false;
const expireDue = () => {
  if (expiring) return;
  expiring = true;
  void expireWaits({ sql, bus: s.bus, log })
    .catch((err) => log.warn({ err }, "handoff wait expiry failed"))
    .finally(() => (expiring = false));
};

/** E-mail to the office about requests for a person (1.0.55): one round at a time here; other instances skip what one holds. */
let mailing = false;
const mailDue = () => {
  if (mailing || !s.mailer.configured) return;
  mailing = true;
  void mailWaiting({ sql, mailer: s.mailer, log, publicBaseUrl: cfg.PUBLIC_BASE_URL })
    .catch((err) => log.warn({ err }, "handoff e-mail round failed"))
    .finally(() => (mailing = false));
};

/** Requests of people who may no longer answer: back in their queue, at start and then every 30 s; one round at a time here. */
let returning = false;
const returnLeft = () => {
  if (returning) return;
  returning = true;
  void returnLeftRequests({ sql, bus: s.bus, log })
    .catch((err) => log.warn({ err }, "requests of people who may no longer answer: the round failed"))
    .finally(() => (returning = false));
};
returnLeft();

const timers = [
  // Every instance looks for lost runs: each run is ended by one UPDATE, so they never clash.
  setInterval(() => void s.executor.reapStale(cfg.RUN_REAPER_STALE_MS).catch((err) => log.warn({ err }, "reaper failed")), cfg.RUN_REAPER_INTERVAL_MS),
  // Every instance ends waits past their limit: each under its conversation's row lock, skipped when another holds it.
  setInterval(expireDue, cfg.HANDOFF_EXPIRY_INTERVAL_MS),
  setInterval(returnLeft, LEAVERS_INTERVAL_MS),
  setInterval(() => void readLanguage(), INSTALLATION_REFRESH_MS),
  // Every instance mails the office about waiting requests: each organization under its settings row, skipped when held.
  setInterval(mailDue, HANDOFF_MAIL_INTERVAL_MS),
  maintenance("rate-limit-sweep", 3600_000, (db) => s.limiter.sweep(db)),
  // Scheduled re-crawls (sources with syncIntervalHours).
  maintenance("sync-scheduler", 5 * 60_000, (db) => scheduleDueSyncs(db)),
  setInterval(backfill, 5 * 60_000),
  maintenance("retention", 3600_000, async (db) => {
    const n = await purgeExpired(db, cfg.DEFAULT_RETENTION_DAYS, {
      // Conversations kept past their period: an operator should know, until the next passes catch up.
      onBacklog: (deleted) => log.warn({ deleted }, "retention: more conversations past their period than one pass deletes; the rest go in the next passes"),
    });
    if (n) log.info({ deleted: n }, "retention: conversations deleted");
  }),
  // Streamed text pieces of answers that ended over an hour ago (the messages keep the text).
  maintenance("run-event-compaction", 3600_000, (db) => compactRunEvents(db)),
  // What the page or the visitor answered to a run that no longer needs it.
  maintenance("used-answers", 3600_000, (db) => emptyUsedAnswers(db)),
  maintenance("audit-purge", 6 * 3600_000, (db) => purgeAudit(db, cfg.AUDIT_RETENTION_DAYS)),
  // Weekly insights digests (tenants with weeklyDigest); it takes its own lock.
  setInterval(() => void scheduleDigests(sql).catch((err) => log.warn({ err }, "digest scheduler failed")), 15 * 60_000),
  maintenance("session-purge", 3600_000, (db) => purgeSessions(db, cfg.CONSOLE_IDLE_MINUTES)),
  maintenance("suggestion-checks", 3600_000, (db) => scheduleSuggestionChecks(db)),
  ...(cfg.UPDATE_CHECK ? [setInterval(() => void updateCheck(), 3600_000)] : []),
  // Organizations whose scheduled deletion is due, and recovery links whose wait has passed (1.0.55).
  maintenance("tenant-lifecycle", 5 * 60_000, (db) => lifecycleRound({ ...s, sql: db })()),
  // Stored secrets of servers before 1.0.45 move to the new salt once none of those can be running.
  maintenance("secret-salt", SALT_MOVE_AFTER_MS, secretSaltMover(sql, s.secretsKey, log)),
  // E-mail reminders of requests nobody took and a person has not opened (1.0.55): only with mail set up.
  ...(remindersAvailable(cfg, s.mailer) ? [maintenance("operator-reminders", 30_000, (db) => sendReminders({ sql: db, mailer: s.mailer, log, cfg }))] : []),
];

if (!cfg.METRICS_TOKEN && cfg.NODE_ENV === "production") {
  log.warn("/metrics is public: set METRICS_TOKEN, or block /metrics at the proxy");
}

const app = createApp(s);
const http = serveHttp({ fetch: app.fetch, hostname: cfg.HOST, port: cfg.PORT, keepAliveMs: cfg.KEEP_ALIVE_TIMEOUT_MS }, (info) => {
  const models = s.models.describe().map((m) => `${m.alias}=${m.deployments.filter((d) => d.available).map((d) => d.id).join(">")}`);
  log.info({ port: info.port, version: s.version, models }, `m-ai-a listening on ${cfg.PUBLIC_BASE_URL}`);
});

let stopping = false;
/**
 * New questions are refused (503) and /readyz fails at once; answers in progress get
 * SHUTDOWN_GRACE_MS to finish, then end as interrupted. Keep it below the orchestrator's
 * grace period (Kubernetes terminationGracePeriodSeconds, Compose stop_grace_period).
 */
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  s.executor.drain();
  log.info({ signal, activeRuns: s.executor.activeCount, graceMs: cfg.SHUTDOWN_GRACE_MS }, "shutting down");
  timers.forEach(clearInterval);
  s.connections.stop();
  http.stop();
  await Promise.allSettled([worker?.stop(), s.executor.shutdown(cfg.SHUTDOWN_GRACE_MS), s.channels?.stop()]);
  await closeDatabase(s);
  await telemetry?.shutdown().catch(() => {});
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

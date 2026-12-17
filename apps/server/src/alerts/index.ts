/**
 * Nothing fails in silence (1.0.55): what main.ts starts on every instance.
 * - The e-mail queue: refused e-mails are tried again (every instance, every 10 s).
 * - The heartbeat (every instance, every minute): when the server answered, for availability (E8).
 * - The alert checks and their notices (one instance at a time, every 5 minutes).
 * - The weekly summaries (one instance at a time, every 15 minutes), and old given-up e-mails deleted.
 */
import type { Services } from "../http/env.js";
import { attachMailQueue, MailQueue } from "../lib/mail.js";
import { withMaintenanceLock } from "../lib/maintenance.js";
import { runChecks } from "./checks.js";
import { measureAlerts, notifyAlerts } from "./notify.js";
import { HEARTBEAT_MS, heartbeat } from "./uptime.js";
import { sendWeeklySummaries } from "./weekly.js";

export const MAIL_ROUND_MS = 10_000;
export const CHECK_ROUND_MS = 5 * 60_000;
export const WEEKLY_ROUND_MS = 15 * 60_000;

export interface Alerting {
  queue: MailQueue | null;
  timers: NodeJS.Timeout[];
  /** One round of checks and notices now (tests, and after the heartbeat found an outage). */
  checkNow(): Promise<void>;
  stop(): Promise<void>;
}

export function startAlerts(s: Pick<Services, "sql" | "log" | "cfg" | "mailer" | "models" | "secretsKey">): Alerting {
  const { sql, log, cfg } = s;
  const queue = s.mailer.configured ? attachMailQueue(new MailQueue(s.mailer, { sql, key: s.secretsKey, log })) : null;
  queue?.start(MAIL_ROUND_MS);

  const notifyDeps = { sql, queue, log, publicBaseUrl: cfg.PUBLIC_BASE_URL, installationEmails: cfg.ALERTS_EMAIL };
  let checking = false;
  const checkNow = async () => {
    if (checking) return;
    checking = true;
    try {
      await withMaintenanceLock(sql, "alert-checks", async (db) => {
        await runChecks({ sql, models: s.models, key: s.secretsKey, log, cfg }, db);
        await notifyAlerts(notifyDeps);
      });
      await measureAlerts(sql);
    } catch (err) {
      log.warn({ err }, "alert checks failed");
    } finally {
      checking = false;
    }
  };

  let stopping = false;
  const beat = () => {
    if (stopping) return;
    void heartbeat(sql)
      .then((gap) => {
        if (!gap) return;
        log.warn({ from: gap.from.toISOString(), to: gap.to.toISOString() }, "the server did not answer for a while: recorded as an outage");
        // Announced now, not at the next round.
        void withMaintenanceLock(sql, "alert-notices", () => notifyAlerts(notifyDeps)).catch((err: unknown) => log.warn({ err }, "alert notices failed"));
      })
      .catch((err: unknown) => log.warn({ err }, "uptime heartbeat failed"));
  };
  beat();

  const weekly = () =>
    void withMaintenanceLock(sql, "weekly-summary", () => sendWeeklySummaries({ sql, queue, log, publicBaseUrl: cfg.PUBLIC_BASE_URL, targetPercent: cfg.AVAILABILITY_TARGET_PERCENT })).catch((err: unknown) =>
      log.warn({ err }, "weekly summaries failed"),
    );
  const purge = () => void withMaintenanceLock(sql, "mail-purge", () => queue?.purge() ?? Promise.resolve(0)).catch((err: unknown) => log.warn({ err }, "e-mail queue purge failed"));

  const timers = [
    setInterval(beat, HEARTBEAT_MS),
    setInterval(() => void checkNow(), CHECK_ROUND_MS),
    setInterval(weekly, WEEKLY_ROUND_MS),
    setInterval(purge, 6 * 3_600_000),
  ];
  return {
    queue,
    timers,
    checkNow,
    async stop() {
      stopping = true;
      timers.forEach(clearInterval);
      await queue?.stop();
    },
  };
}

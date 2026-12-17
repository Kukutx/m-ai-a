/**
 * Telling people about alerts: one notice when an alert has held for a while (so a blip sends nothing), reminders
 * after 6 hours, 12 hours and then every 24 hours until someone marks it seen, and one notice when it is over. An
 * organization's alerts go to its owners and admins by e-mail (unless turned off) and to its webhooks (`alert.opened`,
 * `alert.resolved`); the installation's own go to ALERTS_EMAIL. Each notice is written in the same transaction as the
 * mark that it went (the e-mail into the queue, the webhook into the job queue): once, and never lost.
 */
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { operatorHoursOf } from "../db/store.js";
import type { MailQueue } from "../lib/mail.js";
import { metrics } from "../lib/metrics.js";
import { iso, isoOrNull } from "../lib/time.js";
import { emitWebhook } from "../webhooks/webhooks.js";
import { orgSettings, recipients, type AlertRow } from "./store.js";
import { alertMail } from "./texts.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

const HOUR = 3_600_000;
/** An alert is announced once it has held this long: one that goes away at the next check sends nothing. */
export const NOTIFY_AFTER_MS = 10 * 60_000;

/** When the `n`-th reminder is due, from when the alert was raised: 6 h, 12 h, then every 24 h. */
export const reminderAt = (raisedAt: Date, n: number): Date =>
  new Date(raisedAt.getTime() + (n <= 1 ? 6 * HOUR : n === 2 ? 12 * HOUR : 12 * HOUR + (n - 2) * 24 * HOUR));

export interface NotifyDeps {
  sql: Sql;
  /** The e-mail queue; null when this server cannot send e-mail. */
  queue: MailQueue | null;
  log: Pick<Logger, "warn" | "info">;
  publicBaseUrl: string;
  /** ALERTS_EMAIL: the installation's own alerts. */
  installationEmails: string[];
  notifyAfterMs?: number;
}

/** The body of `alert.opened` and `alert.resolved`: figures and names only, with a link to the console. */
export function alertPayload(a: AlertRow, publicBaseUrl: string) {
  return {
    id: a.id,
    code: a.code,
    severity: a.severity,
    params: a.params ?? {},
    target: a.target ?? null,
    raisedAt: iso(a.raised_at),
    resolvedAt: isoOrNull(a.resolved_at),
    url: consoleLink(publicBaseUrl),
  };
}

export const consoleLink = (publicBaseUrl: string) => `${publicBaseUrl.replace(/\/+$/, "")}/admin/#/overview`;

interface Org {
  name: string;
  status: string;
  timeZone: string | null;
}

async function orgOf(db: Tx, tenantId: string): Promise<Org | null> {
  const [t] = await db<{ id: string; name: string; status: string; operator_hours: unknown }[]>`SELECT id, name, status, operator_hours FROM tenants WHERE id = ${tenantId}`;
  if (!t) return null;
  return { name: t.name, status: t.status, timeZone: operatorHoursOf({ id: t.id, operator_hours: t.operator_hours })?.timeZone ?? null };
}

/** Who gets an alert's e-mail now: the organization's owners and admins (unless e-mail is off), or ALERTS_EMAIL. */
async function mailTo(db: Tx, deps: NotifyDeps, a: AlertRow): Promise<string[]> {
  if (!deps.queue) return [];
  if (!a.tenant_id) return deps.installationEmails;
  if (!(await orgSettings(db, a.tenant_id)).email) return [];
  return recipients(db, a.tenant_id, "alerts");
}

async function send(db: Tx, deps: NotifyDeps, a: AlertRow, kind: "opened" | "reminder" | "resolved" | "past", org: Org | null): Promise<number> {
  const to = await mailTo(db, deps, a);
  if (!to.length) return 0;
  const message = alertMail(a, kind, { organisation: org?.name ?? null, link: a.tenant_id ? consoleLink(deps.publicBaseUrl) : null, timeZone: org?.timeZone ?? null });
  for (const address of to) await deps.queue!.enqueue(db, "alert", { to: address, ...message }, { tenantId: a.tenant_id });
  return to.length;
}

/**
 * One round of notices; returns how many alerts were announced, reminded of, and announced over. Each alert is taken
 * under its row lock (SKIP LOCKED): two servers never send the same notice.
 */
export async function notifyAlerts(deps: NotifyDeps): Promise<{ opened: number; reminded: number; resolved: number }> {
  const after = deps.notifyAfterMs ?? NOTIFY_AFTER_MS;
  const out = { opened: 0, reminded: 0, resolved: 0 };
  let mailed = 0;

  // First notices: open alerts that held long enough, and outages already over (announced once, with both times).
  for (;;) {
    const done = await deps.sql.begin(async (tx) => {
      const [a] = await tx<AlertRow[]>`
        SELECT * FROM alerts
        WHERE notified_at IS NULL
          AND ((resolved_at IS NULL AND held_at - raised_at >= make_interval(secs => ${after / 1000})) OR (code = 'server_down' AND resolved_at IS NOT NULL))
        ORDER BY raised_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!a) return null;
      const org = a.tenant_id ? await orgOf(tx, a.tenant_id) : null;
      const past = a.code === "server_down";
      // A suspended organization is told nothing; its alert counts as announced, so it is not sent on resumption.
      if (!a.tenant_id || org?.status === "active") {
        if (a.tenant_id) await emitWebhook(tx, a.tenant_id, "alert.opened", alertPayload(a, deps.publicBaseUrl));
        mailed += await send(tx, deps, a, past ? "past" : "opened", org);
        if (past && a.tenant_id) await emitWebhook(tx, a.tenant_id, "alert.resolved", alertPayload(a, deps.publicBaseUrl));
      }
      await tx`
        UPDATE alerts SET notified_at = now(), next_reminder_at = ${past ? null : reminderAt(a.raised_at, 1)},
          resolved_notified_at = ${past ? tx`now()` : tx`NULL`}
        WHERE id = ${a.id}`;
      return a;
    });
    if (!done) break;
    out.opened++;
  }

  // Reminders: announced, not seen, not over.
  for (;;) {
    const done = await deps.sql.begin(async (tx) => {
      const [a] = await tx<AlertRow[]>`
        SELECT * FROM alerts
        WHERE notified_at IS NOT NULL AND resolved_at IS NULL AND seen_at IS NULL AND next_reminder_at <= now()
        ORDER BY next_reminder_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!a) return null;
      const org = a.tenant_id ? await orgOf(tx, a.tenant_id) : null;
      if (!a.tenant_id || org?.status === "active") mailed += await send(tx, deps, a, "reminder", org);
      // The next one from the schedule, past now: a server that was off for days sends one reminder, not each missed.
      let n = a.reminders + 1;
      let next = reminderAt(a.raised_at, n + 1);
      while (next.getTime() <= Date.now()) next = reminderAt(a.raised_at, ++n + 1);
      await tx`UPDATE alerts SET reminders = reminders + 1, next_reminder_at = ${next} WHERE id = ${a.id}`;
      return a;
    });
    if (!done) break;
    out.reminded++;
  }

  // Over: announced alerts whose condition is gone. Those never announced (a blip) send nothing.
  for (;;) {
    const done = await deps.sql.begin(async (tx) => {
      const [a] = await tx<AlertRow[]>`
        SELECT * FROM alerts
        WHERE resolved_at IS NOT NULL AND notified_at IS NOT NULL AND resolved_notified_at IS NULL
        ORDER BY resolved_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!a) return null;
      const org = a.tenant_id ? await orgOf(tx, a.tenant_id) : null;
      if (!a.tenant_id || org?.status === "active") {
        if (a.tenant_id) await emitWebhook(tx, a.tenant_id, "alert.resolved", alertPayload(a, deps.publicBaseUrl));
        mailed += await send(tx, deps, a, "resolved", org);
      }
      await tx`UPDATE alerts SET resolved_notified_at = now(), next_reminder_at = NULL WHERE id = ${a.id}`;
      return a;
    });
    if (!done) break;
    out.resolved++;
  }

  if (mailed) deps.queue?.kick();
  if (out.opened || out.reminded || out.resolved) deps.log.info({ ...out, emails: mailed }, "alert notices");
  return out;
}

/** The open-alert gauges, by severity and scope. */
export async function measureAlerts(sql: Sql): Promise<void> {
  const rows = await sql<{ severity: string; installation: boolean; n: number }[]>`
    SELECT severity, tenant_id IS NULL AS installation, count(*)::int AS n FROM alerts WHERE resolved_at IS NULL GROUP BY 1, 2`;
  metrics.alertsOpen.reset(rows.map((r) => [{ severity: r.severity, scope: r.installation ? "installation" : "organization" }, r.n]));
}

/**
 * The weekly summary by e-mail (off unless an organization turns it on): on Monday from 08:00 in the organization's
 * time zone (its operator hours', else UTC), the last 7 days in figures to its owners and admins who did not turn it
 * off for themselves. Figures only: never a question's or an answer's text. The send is marked in the same
 * transaction that queues the e-mails, so an organization gets one a week, whichever server runs the round.
 */
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { operatorHoursOf } from "../db/store.js";
import { overview } from "../insights/overview.js";
import type { MailQueue } from "../lib/mail.js";
import { consoleLink } from "./notify.js";
import { recipients } from "./store.js";
import { weeklyMail, type WeekFigures } from "./texts.js";
import { monthAvailability } from "./uptime.js";

const DAY = 86_400_000;
/** From this hour on Monday, local time. */
const SEND_HOUR = 8;

/** Whether `now` is Monday from SEND_HOUR in `timeZone`, and no summary went in the last 6 days. */
export function weeklyDue(now: Date, timeZone: string, lastSent: Date | null): boolean {
  if (lastSent && now.getTime() - lastSent.getTime() < 6 * DAY) return false;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  return weekday === "Mon" && hour >= SEND_HOUR;
}

export interface WeeklyDeps {
  sql: Sql;
  queue: MailQueue | null;
  log: Pick<Logger, "warn" | "info">;
  publicBaseUrl: string;
  targetPercent: number;
  now?: () => Date;
}

/** The figures of the 7 days up to now. */
export async function weekFigures(sql: Sql, tenantId: string, timeZone: string, now: Date, targetPercent: number): Promise<WeekFigures> {
  const o = await overview(sql, tenantId, 7, timeZone);
  const from = new Date(o.current.from);
  const [alerts] = await sql<{ opened: number; open: number }[]>`
    SELECT count(*) FILTER (WHERE raised_at >= ${from})::int AS opened, count(*) FILTER (WHERE resolved_at IS NULL)::int AS open
    FROM alerts WHERE tenant_id = ${tenantId}`;
  // Availability over the week: the measured share of each day, from the stretches (any month).
  const week = await monthAvailabilityBetween(sql, from, now, targetPercent);
  return {
    from,
    to: now,
    conversations: o.current.conversations,
    questions: o.current.questions,
    unanswered: o.current.unanswered,
    resolved: o.current.resolved,
    engaged: o.current.engaged,
    handoffs: o.current.handoffs,
    feedbackUp: o.current.feedbackUp,
    feedbackDown: o.current.feedbackDown,
    failedAnswers: o.attention.failedAnswers,
    failedSources: o.attention.failedSources.length,
    alertsOpened: alerts!.opened,
    alertsOpen: alerts!.open,
    availablePercent: week,
  };
}

/** The share of [from, to) the server answered, across month ends; null when nothing of it was measured. */
async function monthAvailabilityBetween(sql: Sql, from: Date, to: Date, targetPercent: number): Promise<number | null> {
  const months = [...new Set([from.toISOString().slice(0, 7), new Date(to.getTime() - 1).toISOString().slice(0, 7)])];
  let total = 0;
  let down = 0;
  for (const m of months) {
    const r = await monthAvailability(sql, m, { targetPercent, notBefore: from, now: to });
    if (r.availablePercent === null) continue;
    const span = Date.parse(r.to) - Date.parse(r.from);
    total += span;
    down += r.downMinutes * 60_000;
  }
  return total > 0 ? Math.round(((total - down) / total) * 10_000) / 100 : null;
}

/** One round: every organization with the summary on, active, and due. Returns how many organizations got one. */
export async function sendWeeklySummaries(deps: WeeklyDeps): Promise<number> {
  if (!deps.queue) return 0;
  const now = deps.now?.() ?? new Date();
  const candidates = await deps.sql<{ id: string; name: string; operator_hours: unknown; weekly_sent_at: Date | null }[]>`
    SELECT t.id, t.name, t.operator_hours, s.weekly_sent_at FROM alert_settings s JOIN tenants t ON t.id = s.tenant_id
    WHERE s.weekly_summary AND t.status = 'active'`;
  let sent = 0;
  for (const c of candidates) {
    const timeZone = operatorHoursOf({ id: c.id, operator_hours: c.operator_hours })?.timeZone ?? "UTC";
    if (!weeklyDue(now, timeZone, c.weekly_sent_at)) continue;
    try {
      const figures = await weekFigures(deps.sql, c.id, timeZone, now, deps.targetPercent);
      const message = weeklyMail(figures, { organisation: c.name, link: consoleLink(deps.publicBaseUrl), timeZone });
      const went = await deps.sql.begin(async (tx) => {
        // Taken again under the row: another server may have sent it meanwhile.
        const [claimed] = await tx`
          UPDATE alert_settings SET weekly_sent_at = ${now}
          WHERE tenant_id = ${c.id} AND weekly_summary AND (weekly_sent_at IS NULL OR weekly_sent_at < ${new Date(now.getTime() - 6 * DAY)})
          RETURNING tenant_id`;
        if (!claimed) return 0;
        const to = await recipients(tx, c.id, "weekly_summary");
        for (const address of to) await deps.queue!.enqueue(tx, "weekly-summary", { to: address, ...message }, { tenantId: c.id });
        return to.length;
      });
      if (went) sent++;
    } catch (err) {
      deps.log.warn({ err, tenantId: c.id }, "the weekly summary of an organization could not be made");
    }
  }
  if (sent) {
    deps.queue.kick();
    deps.log.info({ organizations: sent }, "weekly summaries queued");
  }
  return sent;
}

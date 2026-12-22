/**
 * E-mail reminders to the people who answer requests (1.0.55). Alerts (alerts.ts) reach only a computer whose browser
 * runs; a person who turned the reminder on (My account, or the Inbox's Alerts) also gets one short e-mail when a request
 * for a person has waited OPERATOR_REMINDER_MINUTES, nobody has taken it and they have not opened it, so it reaches
 * their phone. Off for everyone until each person turns it on, and only on a server with SMTP_URL.
 *
 * What it says: that requests wait, on which site (its name) and since when, and a link to the Inbox. Never what the
 * visitor wrote, their name or any other detail of theirs: an e-mail leaves the installation.
 *
 * Who gets one: the people an alert about the request goes to (alertRecipients, the one place that decides it), with the
 * reminder on since before the request began to wait, who have not opened it since (operator_reads.read_at, sent by
 * the console when the request is in front of them), and not reminded of it yet for this wait. Nobody while the
 * request is taken, closed or past a day, in an organization that is suspended, or outside its operator hours. One
 * e-mail per person per round, however many requests (repeats are merged); one reminder per request and person for
 * each time it waits (a hand-back makes it wait again).
 */
import type { Logger } from "pino";
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { INBOX_WAITING, operatorHoursOf } from "../db/store.js";
import { mailText, type MailLanguage } from "../auth/mailTexts.js";
import { trySend, type Mailer } from "../lib/mail.js";
import { hoursStatus } from "../runs/hours.js";
import { alertRecipients } from "./alerts.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type ReminderConfig = Pick<Config, "OPERATOR_REMINDER_MINUTES" | "PUBLIC_BASE_URL">;

/** Whether this installation sends reminders: mail is set up and the delay is not 0. */
export const remindersAvailable = (cfg: Pick<Config, "OPERATOR_REMINDER_MINUTES">, mailer: Pick<Mailer, "configured">): boolean =>
  mailer.configured && cfg.OPERATOR_REMINDER_MINUTES > 0;

/** A wait with a limit that ends within this many seconds is reminded of now, before the visitor is told nobody came. */
const ENDING_SOON_SECONDS = 60;
/** Requests read in one round, oldest first; more wait for the next round. */
const ROUND_LIMIT = 200;

export const reminderLanguage = (lang: string | null | undefined): MailLanguage => (lang === "it" || lang === "zh" ? lang : "en");

/** The link of a reminder: the Inbox's waiting list, with the request open when there is one. */
export const reminderLink = (publicBaseUrl: string, conversationId: string | null): string =>
  `${publicBaseUrl.replace(/\/+$/, "")}/admin/#/inbox?tab=waiting${conversationId ? `&c=${encodeURIComponent(conversationId)}` : ""}`;

export interface ReminderDeps {
  sql: Sql;
  mailer: Mailer;
  log: Pick<Logger, "warn">;
  cfg: ReminderConfig;
}

interface DueRequest {
  id: string;
  tenant_id: string;
  widget_id: string;
  mode: string;
  assignee_id: string | null;
  site: string;
  organisation: string;
  operator_hours: unknown;
  /**
   * Since when it waits, to the millisecond (as the console and the driver read times): compared again, at that
   * precision, when the reminder is claimed and against what the person read.
   */
  queued_at: Date;
}

interface Person {
  email: string;
  language: MailLanguage;
  organisation: string;
  requests: DueRequest[];
}

/**
 * One round: finds the requests due, the people to remind of each, claims each (request, person) once, and sends one
 * e-mail per person. A person's e-mail that the mail server refuses gives back its claims, so the next round tries
 * again, and ends this round (the mail server is likely down). Returns how many e-mails were sent.
 */
export async function sendReminders(deps: ReminderDeps): Promise<number> {
  const { sql, cfg } = deps;
  if (!remindersAvailable(cfg, deps.mailer)) return 0;
  const [any] = await sql`SELECT 1 FROM operator_reminders LIMIT 1`;
  if (!any) return 0;
  const due = await sql<DueRequest[]>`
    SELECT c.id, c.tenant_id, c.widget_id, c.mode, c.assignee_id, date_trunc('milliseconds', c.queued) AS queued_at,
      w.name AS site, t.name AS organisation, t.operator_hours
    FROM (
      SELECT id, tenant_id, widget_id, mode, assignee_id, GREATEST(handoff_at, handoff_released_at) AS queued FROM conversations
      WHERE ${sql.unsafe(INBOX_WAITING)}
    ) c
    JOIN tenants t ON t.id = c.tenant_id AND t.status = 'active'
    JOIN widgets w ON w.id = c.widget_id
    LEFT JOIN handoff_waits hw ON hw.conversation_id = c.id
    WHERE c.queued > now() - interval '1 day'
      AND (c.queued <= now() - make_interval(mins => ${cfg.OPERATOR_REMINDER_MINUTES})
        OR hw.expires_at <= now() + make_interval(secs => ${ENDING_SOON_SECONDS}))
      AND EXISTS (SELECT 1 FROM operator_reminders r WHERE r.tenant_id = c.tenant_id AND r.since < c.queued)
    ORDER BY c.queued, c.id
    LIMIT ${ROUND_LIMIT}`;
  if (!due.length) return 0;

  const now = new Date();
  const people = new Map<string, Person>();
  const openNow = new Map<string, boolean>();
  for (const req of due) {
    // Outside the organization's operator hours nobody is reminded (the request waits for when the team is back).
    let open = openNow.get(req.tenant_id);
    if (open === undefined) {
      const hours = operatorHoursOf({ id: req.tenant_id, operator_hours: req.operator_hours });
      open = !hours || hoursStatus(hours, now).open;
      openNow.set(req.tenant_id, open);
    }
    if (!open) continue;
    const eligible = await alertRecipients(sql, req);
    if (!eligible.length) continue;
    for (const p of await unreadBy(sql, req, eligible)) {
      const person = people.get(p.id) ?? { email: p.email, language: reminderLanguage(p.language), organisation: req.organisation, requests: [] };
      person.requests.push(req);
      people.set(p.id, person);
    }
  }

  let sent = 0;
  for (const [userId, person] of people) {
    const stamp = new Date();
    const claimed: DueRequest[] = [];
    for (const req of person.requests) if (await claim(sql, userId, req, stamp)) claimed.push(req);
    if (!claimed.length) continue;
    const text = mailText(
      {
        kind: "waiting",
        organisation: person.organisation,
        requests: claimed.map((r) => ({ site: r.site, since: r.queued_at })),
        url: reminderLink(cfg.PUBLIC_BASE_URL, claimed.length === 1 ? claimed[0]!.id : null),
      },
      person.language,
    );
    if (await trySend(deps.mailer, deps.log, "reminder", { to: person.email, ...text })) {
      sent++;
      continue;
    }
    // Not sent: claimed again by the next round.
    await sql`
      UPDATE operator_reads SET reminded_at = NULL
      WHERE user_id = ${userId} AND conversation_id = ANY(${claimed.map((r) => r.id)}) AND reminded_at = ${stamp}`;
    break;
  }
  return sent;
}

/** Of these people, the ones with the reminder on since before the request waited, who have not opened it nor been reminded of it since. */
async function unreadBy(sql: Tx, req: DueRequest, users: string[]): Promise<{ id: string; email: string; language: string }[]> {
  return sql<{ id: string; email: string; language: string }[]>`
    SELECT u.id, u.email, r.language FROM console_users u
    JOIN operator_reminders r ON r.user_id = u.id AND r.tenant_id = u.tenant_id
    LEFT JOIN operator_reads o ON o.user_id = u.id AND o.conversation_id = ${req.id}
    WHERE u.tenant_id = ${req.tenant_id} AND u.id = ANY(${users}) AND NOT u.disabled
      AND r.since < ${req.queued_at}
      AND (o.read_at IS NULL OR o.read_at < ${req.queued_at})
      AND (o.reminded_at IS NULL OR o.reminded_at < ${req.queued_at})
    ORDER BY u.id`;
}

/**
 * Takes the reminder of one request to one person, once: only while the request still waits as it did when read (not
 * taken, closed or handed back since), the person still has the reminder on, has not opened it and was not reminded of
 * this wait. True when this round sends it.
 */
async function claim(sql: Tx, userId: string, req: DueRequest, stamp: Date): Promise<boolean> {
  const rows = await sql`
    INSERT INTO operator_reads AS o (user_id, conversation_id, tenant_id, reminded_at)
    SELECT ${userId}, c.id, c.tenant_id, ${stamp} FROM conversations c
    WHERE c.id = ${req.id} AND c.tenant_id = ${req.tenant_id} AND ${sql.unsafe(INBOX_WAITING)}
      AND date_trunc('milliseconds', GREATEST(c.handoff_at, c.handoff_released_at)) = ${req.queued_at}
      AND EXISTS (SELECT 1 FROM operator_reminders r WHERE r.user_id = ${userId} AND r.tenant_id = c.tenant_id)
    ON CONFLICT (user_id, conversation_id) DO UPDATE SET reminded_at = excluded.reminded_at
      WHERE (o.reminded_at IS NULL OR o.reminded_at < ${req.queued_at})
        AND (o.read_at IS NULL OR o.read_at < ${req.queued_at})
    RETURNING o.conversation_id`;
  return rows.length > 0;
}

/**
 * Records what a person has seen of a conversation: `at`, the time of the newest thing the console showed them (never
 * later than now). Only for a conversation of their organization on a site they work on; a position only moves forward.
 * False when there is no such conversation for them.
 */
export async function markRead(sql: Tx, who: { tenantId: string; userId: string; widgetScope: string[] | null }, conversationId: string, at: Date): Promise<boolean> {
  const rows = await sql`
    INSERT INTO operator_reads AS o (user_id, conversation_id, tenant_id, read_at)
    SELECT ${who.userId}, c.id, c.tenant_id, LEAST(${at}::timestamptz, now()) FROM conversations c
    WHERE c.id = ${conversationId} AND c.tenant_id = ${who.tenantId}
      ${who.widgetScope ? sql`AND c.widget_id = ANY(${who.widgetScope})` : sql``}
    ON CONFLICT (user_id, conversation_id) DO UPDATE SET read_at = GREATEST(o.read_at, excluded.read_at)
    RETURNING o.conversation_id`;
  return rows.length > 0;
}

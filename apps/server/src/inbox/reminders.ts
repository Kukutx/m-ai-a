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
import { INBOX_WAITING, notOpenedYet, operatorHoursOf, tenantOperatorHours } from "../db/store.js";
import { mailText, type MailLanguage } from "../auth/mailTexts.js";
import { organizationForPeople } from "../lib/firstRunOrganization.js";
import { sendFailure, sendOrError, type Mailer } from "../lib/mail.js";
import { teamTimeZone } from "../lib/orgTimeZone.js";
import { hoursStatus } from "../runs/hours.js";
import { alertedOf, alertRecipients } from "./alerts.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type ReminderConfig = Pick<Config, "OPERATOR_REMINDER_MINUTES" | "PUBLIC_BASE_URL">;

/** Whether this installation sends reminders: mail is set up and the delay is not 0. */
export const remindersAvailable = (cfg: Pick<Config, "OPERATOR_REMINDER_MINUTES">, mailer: Pick<Mailer, "configured">): boolean =>
  mailer.configured && cfg.OPERATOR_REMINDER_MINUTES > 0;

/** A wait with a limit that ends within this many seconds is reminded of now, before the visitor is told nobody came. */
const ENDING_SOON_SECONDS = 60;
/**
 * Requests read in one round, oldest first; more wait for the next round. Only requests someone can still be reminded of
 * are read, so those nobody will be told of (already reminded, opened, outside the hours, nobody on that site) never
 * take the places of newer ones.
 */
const ROUND_LIMIT = 200;
/** E-mails not sent in a row after which a round stops (likely the mail server, whatever it says). */
const MAX_REFUSALS = 3;
/**
 * A person whose e-mail was not sent is left out (their requests too, unless someone else can be reminded of them) for
 * a while, so nobody's failure holds up the others: 2 minutes, doubled with each failure in a row (`refusals`), up to an
 * hour when the mail server refused their address for good (tried now and then) and up to 15 minutes for a failure that
 * may pass (a 4xx, the message refused without naming them); 2 minutes, not counted, when the mail server failed (an
 * outage delays nobody by more after it ends). A reminder sent clears it. The hold is HOLD(refusals) from `refused_at`,
 * which is set so that what is left of it is the one wanted. On operator_reminders `r`.
 */
const holdOf = (refusals: string) => `LEAST(interval '1 hour', interval '2 minutes' * power(2, GREATEST(LEAST(${refusals}, 10) - 1, 0)))`;
const HOLD = holdOf("r.refusals");
const NOT_HELD_BACK = `(r.refused_at IS NULL OR r.refused_at <= now() - ${HOLD})`;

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

/** Whether one of `users` would be reminded by e-mail of a request made now that nobody takes (1.0.56): reminders on and not held back, within the organization's hours. */
export async function wouldRemind(deps: Pick<ReminderDeps, "sql" | "mailer"> & { cfg: Pick<Config, "OPERATOR_REMINDER_MINUTES"> }, tenantId: string, users: string[]): Promise<boolean> {
  const { sql } = deps;
  if (!users.length || !remindersAvailable(deps.cfg, deps.mailer)) return false;
  const [one] = await sql`SELECT 1 FROM operator_reminders r WHERE r.tenant_id = ${tenantId} AND r.user_id = ANY(${users}) AND ${sql.unsafe(NOT_HELD_BACK)} LIMIT 1`;
  if (!one) return false;
  const hours = await tenantOperatorHours(sql, tenantId);
  return !hours || hoursStatus(hours, new Date()).open;
}

export interface DueRequest {
  id: string;
  tenant_id: string;
  widget_id: string;
  mode: string;
  assignee_id: string | null;
  team_id: string | null;
  site: string;
  organisation: string;
  /**
   * Since when it waits, to the millisecond (as the console and the driver read times): compared again, at that
   * precision, when the reminder is claimed and against what the person read.
   */
  queued_at: Date;
}

interface Person {
  email: string;
  /** Their last e-mail was not sent (now no longer held back): tried after those whose was. */
  failed: boolean;
  language: MailLanguage;
  requests: DueRequest[];
}

/**
 * One round: finds the requests due, the people to remind of each, claims each (request, person) once, and sends one
 * e-mail per person. An e-mail not sent gives back its claims and holds its person back for a while (HOLD); the round
 * goes on with the next person until MAX_REFUSALS in a row, and stops at once when the mail server failed (sendFailure
 * "server"). Organizations take turns in the round's places (each one's oldest request first), so a
 * backlog in one delays no other. Returns how many e-mails were sent.
 */
export async function sendReminders(deps: ReminderDeps): Promise<number> {
  const { sql, cfg } = deps;
  if (!remindersAvailable(cfg, deps.mailer)) return 0;
  // Organizations where someone turned it on, and open now: outside the operator hours nobody is reminded (the request
  // waits for when the team is back).
  const now = new Date();
  const tenants = await sql<{ id: string; operator_hours: unknown }[]>`
    SELECT t.id, t.operator_hours FROM tenants t
    WHERE t.status = 'active' AND EXISTS (SELECT 1 FROM operator_reminders r WHERE r.tenant_id = t.id)`;
  const open = tenants
    .filter((t) => {
      const hours = operatorHoursOf(t);
      return !hours || hoursStatus(hours, now).open;
    })
    .map((t) => t.id);
  if (!open.length) return 0;
  // Due, and someone can still be reminded of it (unreadBy's rule): with the reminder on since before it waited, not
  // held back after a refusal, may answer on that site, not opened nor reminded of it since. Organizations take turns.
  const due = await sql<DueRequest[]>`
    SELECT c.id, c.tenant_id, c.widget_id, c.mode, c.assignee_id, c.team_id, c.queued_at, w.name AS site, t.name AS organisation,
      row_number() OVER (PARTITION BY c.tenant_id ORDER BY c.queued_at, c.id) AS turn
    FROM (
      SELECT id, tenant_id, widget_id, mode, assignee_id, team_id, date_trunc('milliseconds', GREATEST(handoff_at, handoff_released_at)) AS queued_at
      FROM conversations
      WHERE ${sql.unsafe(INBOX_WAITING)} AND tenant_id = ANY(${open})
    ) c
    JOIN tenants t ON t.id = c.tenant_id AND t.status = 'active'
    JOIN widgets w ON w.id = c.widget_id
    LEFT JOIN handoff_waits hw ON hw.conversation_id = c.id
    WHERE c.queued_at > now() - interval '1 day'
      AND (c.queued_at <= now() - make_interval(mins => ${cfg.OPERATOR_REMINDER_MINUTES})
        OR hw.expires_at <= now() + make_interval(secs => ${ENDING_SOON_SECONDS}))
      AND EXISTS (
        SELECT 1 FROM operator_reminders r
        JOIN console_users u ON u.id = r.user_id AND u.tenant_id = r.tenant_id
        LEFT JOIN operator_reads o ON o.user_id = r.user_id AND o.conversation_id = c.id
        WHERE r.tenant_id = c.tenant_id AND r.since < c.queued_at AND ${sql.unsafe(NOT_HELD_BACK)}
          AND ${alertedOf(sql)}
          AND (o.read_at IS NULL OR o.read_at < c.queued_at)
          AND (o.reminded_at IS NULL OR o.reminded_at < c.queued_at))
    ORDER BY turn, c.queued_at, c.id
    LIMIT ${ROUND_LIMIT}`;
  if (!due.length) return 0;

  const people = new Map<string, Person>();
  for (const req of due) {
    const eligible = await alertRecipients(sql, req);
    if (!eligible.length) continue;
    for (const p of await unreadBy(sql, req, eligible)) {
      const person = people.get(p.id) ?? { email: p.email, failed: p.failed, language: reminderLanguage(p.language), requests: [] };
      person.requests.push(req);
      people.set(p.id, person);
    }
  }

  let sent = 0;
  let refused = 0;
  const zones = new Map<string, string>();
  const names = new Map<string, string>();
  // Those with no recent failure first, so people whose e-mail keeps failing never stop a round before them (and an
  // outage is noticed at the first of them).
  for (const [userId, person] of [...people].sort(([, a], [, b]) => Number(a.failed) - Number(b.failed))) {
    const stamp = new Date();
    const claimed: DueRequest[] = [];
    for (const req of person.requests) if (await claimReminder(sql, userId, req, stamp)) claimed.push(req);
    if (!claimed.length) continue;
    // Times in the organization's zone, as the console's other e-mails (lib/orgTimeZone.ts).
    const tenant = claimed[0]!.tenant_id;
    if (!zones.has(tenant)) zones.set(tenant, await teamTimeZone(sql, tenant));
    if (!names.has(tenant)) names.set(tenant, await organizationForPeople(sql, { id: tenant, name: claimed[0]!.organisation }));
    const text = mailText(
      {
        kind: "waiting",
        organisation: names.get(tenant)!,
        zone: zones.get(tenant)!,
        requests: claimed.map((r) => ({ site: r.site, since: r.queued_at })),
        url: reminderLink(cfg.PUBLIC_BASE_URL, claimed.length === 1 ? claimed[0]!.id : null),
      },
      person.language,
    );
    const failed = await sendOrError(deps.mailer, deps.log, "reminder", { to: person.email, ...text });
    if (failed === null) {
      sent++;
      refused = 0;
      await sql`UPDATE operator_reminders SET refused_at = NULL, refusals = 0 WHERE user_id = ${userId} AND refused_at IS NOT NULL`;
      continue;
    }
    // Not sent: claimed again by a later round.
    await sql`
      UPDATE operator_reads SET reminded_at = NULL
      WHERE user_id = ${userId} AND conversation_id = ANY(${claimed.map((r) => r.id)}) AND reminded_at = ${stamp}`;
    const why = sendFailure(failed, person.email);
    if (why === "address") await sql`UPDATE operator_reminders SET refused_at = now(), refusals = refusals + 1 WHERE user_id = ${userId}`;
    // A failure that may pass: counted, at most 15 minutes from now.
    else if (why === "other")
      await sql`
        UPDATE operator_reminders r SET refusals = r.refusals + 1,
          refused_at = now() - ${sql.unsafe(holdOf("r.refusals + 1"))} + LEAST(interval '15 minutes', ${sql.unsafe(holdOf("r.refusals + 1"))})
        WHERE r.user_id = ${userId}`;
    // The mail server failed: 2 minutes from now, whatever the count (which stays).
    else await sql`UPDATE operator_reminders r SET refused_at = now() - ${sql.unsafe(HOLD)} + interval '2 minutes' WHERE r.user_id = ${userId}`;
    if (why === "server" || ++refused >= MAX_REFUSALS) break;
  }
  return sent;
}

/** Of these people, the ones with the reminder on since before the request waited, who have not opened it nor been reminded of it since. */
async function unreadBy(sql: Tx, req: DueRequest, users: string[]): Promise<{ id: string; email: string; language: string; failed: boolean }[]> {
  return sql<{ id: string; email: string; language: string; failed: boolean }[]>`
    SELECT u.id, u.email, r.language, r.refused_at IS NOT NULL AS failed FROM console_users u
    JOIN operator_reminders r ON r.user_id = u.id AND r.tenant_id = u.tenant_id
    LEFT JOIN operator_reads o ON o.user_id = u.id AND o.conversation_id = ${req.id}
    WHERE u.tenant_id = ${req.tenant_id} AND u.id = ANY(${users}) AND NOT u.disabled
      AND r.since < ${req.queued_at} AND ${sql.unsafe(NOT_HELD_BACK)}
      AND (o.read_at IS NULL OR o.read_at < ${req.queued_at})
      AND (o.reminded_at IS NULL OR o.reminded_at < ${req.queued_at})
    ORDER BY u.id`;
}

/**
 * Takes the reminder of one request to one person, once: only while the request still waits as it did when read (not
 * taken, closed or handed back since), the person still has the reminder on, has not opened it and was not reminded of
 * this wait. True when this round sends it.
 */
export async function claimReminder(sql: Tx, userId: string, req: Pick<DueRequest, "id" | "tenant_id" | "queued_at">, stamp: Date): Promise<boolean> {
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
 * Null when there is no such conversation for them; else `opened`, the conversation's site when this is the first they see
 * of a request a colleague passed to them (as `passed.opened` says it), null for any other reading.
 */
export async function markRead(sql: Tx, who: { tenantId: string; userId: string; widgetScope: string[] | null }, conversationId: string, at: Date): Promise<{ opened: string | null } | null> {
  // What RETURNING reads is as it was before this statement: not opened yet. Two tabs at the same instant may both be the
  // first, and the lists are then told twice.
  const rows = await sql<{ opened: string | null }[]>`
    INSERT INTO operator_reads AS o (user_id, conversation_id, tenant_id, read_at)
    SELECT ${who.userId}, c.id, c.tenant_id, LEAST(${at}::timestamptz, now()) FROM conversations c
    WHERE c.id = ${conversationId} AND c.tenant_id = ${who.tenantId}
      ${who.widgetScope ? sql`AND c.widget_id = ANY(${who.widgetScope})` : sql``}
    ON CONFLICT (user_id, conversation_id) DO UPDATE SET read_at = GREATEST(o.read_at, excluded.read_at)
    RETURNING (SELECT c.widget_id FROM conversations c
      WHERE c.id = o.conversation_id AND c.assignee_id = o.user_id AND o.read_at >= date_trunc('milliseconds', c.assigned_at) AND ${sql.unsafe(notOpenedYet("c"))}) AS opened`;
  return rows[0] ?? null;
}

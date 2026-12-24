/**
 * E-mail to the office when a person waits for the team (1.0.55). An organization saves one or more addresses; every
 * few seconds each server looks at the requests for a person that are waiting now (the conversations themselves, the
 * one source of truth) and mails, at most once per request and event:
 *
 * - `waiting` (or `outside`, for a request left outside operator hours): the person has waited GATHER and nobody who
 *   answers in the Inbox has the console open (operatorOnline, the same presence the widget shows);
 * - `contact`: the person left a contact (whoever is online: the team is to answer it);
 * - `reminder`: `reminderMinutes` after the wait started, nobody has taken the request (not for requests left outside
 *   operator hours: nobody is expected before the opening).
 *
 * A request taken, closed, handed back or ended before its e-mail goes is no longer waiting, so nothing is sent. All
 * the events found for one organization go in one e-mail, and the next e-mail to it waits GAP: a burst of requests is
 * one e-mail, or a short list. Each organization's round holds its settings row (SKIP LOCKED: another server skips it)
 * and records what it mails before sending, so restarts and several servers never send the same event twice; an e-mail
 * every address refused is recorded as not sent and tried again after GAP.
 *
 * A request of a group whose contacts have an e-mail address (1.0.55) is mailed to that address instead of the office's,
 * and whether nobody is there is read among the group's members (a group with none: anyone of the team).
 *
 * The e-mail names the channel, the time and a link to the request, never what the person wrote (handoffMailTexts.ts);
 * logs carry counts only.
 */
import type { Logger } from "pino";
import { DEFAULT_HANDOFF_REMINDER_MINUTES, type HandoffMail, type HandoffMailInput, type HandoffMailTest } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { operatorOnline, operatorHoursOf, VISITOR_WAITING } from "../db/store.js";
import { presenceByTeam } from "../inbox/teams.js";
import { organizationForPeople } from "../lib/firstRunOrganization.js";
import { trySend, type Mailer } from "../lib/mail.js";
import { noticeMail, testMail, type NoticeItem, type NoticeKind } from "./handoffMailTexts.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** How long a wait or a contact is left before its e-mail: one taken at once sends nothing, a burst is one e-mail. */
export const GATHER_SECONDS = 30;
/** The least time between two e-mails to one organization. */
export const GAP_SECONDS = 120;
/** How often each server looks for requests to mail about. */
export const HANDOFF_MAIL_INTERVAL_MS = 10_000;
/** Requests whose wait started longer ago are not mailed about (the reminder is at most 240 minutes). */
const WINDOW = "1 day";

export interface HandoffMailDeps {
  sql: Sql;
  mailer: Mailer;
  log: Pick<Logger, "warn" | "info" | "debug">;
  /** The console's address (PUBLIC_BASE_URL): the links lead to its Inbox. */
  publicBaseUrl: string;
}

interface SettingsRow {
  addresses: string[];
  reminder_minutes: number | null;
}

/** An organization's addresses and reminder; none saved: off, with the default reminder. */
export async function readHandoffMail(sql: Tx, tenantId: string, mailConfigured: boolean): Promise<HandoffMail> {
  const [r] = await sql<SettingsRow[]>`SELECT addresses, reminder_minutes FROM handoff_mail_settings WHERE tenant_id = ${tenantId}`;
  return {
    addresses: r?.addresses ?? [],
    reminderMinutes: r ? r.reminder_minutes : DEFAULT_HANDOFF_REMINDER_MINUTES,
    mailConfigured,
  };
}

/**
 * Saves the addresses (the whole list) and the reminder (omitted: unchanged; the default on a first save). A list that
 * goes from empty to some addresses starts from now: requests already waiting are not mailed about.
 */
export async function saveHandoffMail(sql: Tx, tenantId: string, input: HandoffMailInput): Promise<void> {
  const reminder = input.reminderMinutes === undefined ? null : input.reminderMinutes;
  const keep = input.reminderMinutes === undefined;
  await sql`
    INSERT INTO handoff_mail_settings (tenant_id, addresses, reminder_minutes, since, updated_at)
    VALUES (${tenantId}, ${input.addresses}, ${keep ? DEFAULT_HANDOFF_REMINDER_MINUTES : reminder}, CASE WHEN ${input.addresses.length > 0} THEN now() END, now())
    ON CONFLICT (tenant_id) DO UPDATE SET
      addresses = EXCLUDED.addresses,
      reminder_minutes = CASE WHEN ${keep} THEN handoff_mail_settings.reminder_minutes ELSE EXCLUDED.reminder_minutes END,
      since = CASE WHEN cardinality(EXCLUDED.addresses) = 0 THEN NULL
                   WHEN cardinality(handoff_mail_settings.addresses) = 0 OR handoff_mail_settings.since IS NULL THEN now()
                   ELSE handoff_mail_settings.since END,
      updated_at = now()`;
}

/** The test e-mail to every saved address: how many the mail server took and refused. */
export async function sendTestMail(deps: HandoffMailDeps, tenantId: string): Promise<HandoffMailTest & { addresses: number }> {
  const [r] = await deps.sql<{ addresses: string[]; name: string }[]>`
    SELECT s.addresses, t.name FROM handoff_mail_settings s JOIN tenants t ON t.id = s.tenant_id WHERE s.tenant_id = ${tenantId}`;
  const addresses = r?.addresses ?? [];
  const organisation = r ? await organizationForPeople(deps.sql, { id: tenantId, name: r.name }) : "";
  let sent = 0;
  for (const to of addresses) if (await trySend(deps.mailer, deps.log, "handoff-test", { to, ...testMail(organisation) })) sent++;
  return { sent, failed: addresses.length - sent, addresses: addresses.length };
}

interface Candidate {
  id: string;
  widget_name: string;
  /** The request's handoff_at as text: to the microsecond, as the join on requested_at compares it. */
  requested_key: string;
  since: Date;
  outside: boolean;
  contact_at: string | null;
  first_at: Date | null;
  mailed_contact_at: string | null;
  reminded_at: Date | null;
  /** 1.0.55: the request's site, its group and the group's contact address (null: none, or no group). */
  widget_id?: string;
  team_id?: string | null;
  team_email?: string | null;
}

/** What one round mails about a waiting request, if anything (see the file's comment). */
export function eventOf(
  r: Pick<Candidate, "since" | "outside" | "contact_at" | "first_at" | "mailed_contact_at" | "reminded_at">,
  o: { now: Date; online: boolean; reminderMinutes: number | null },
): NoticeKind | null {
  const waited = o.now.getTime() - r.since.getTime();
  if (r.contact_at && r.contact_at !== r.mailed_contact_at) {
    const left = Date.parse(r.contact_at);
    return Number.isFinite(left) && o.now.getTime() - left < GATHER_SECONDS * 1000 ? null : "contact";
  }
  // The reminder also stands for a first e-mail not sent (someone was online), never as a second one at once.
  if (!r.reminded_at && o.reminderMinutes !== null && !r.outside && waited >= o.reminderMinutes * 60_000) return "reminder";
  if (!r.first_at && !o.online && waited >= GATHER_SECONDS * 1000) return r.outside ? "outside" : "waiting";
  return null;
}

/** The request in the classic console's Inbox. */
export const requestLink = (publicBaseUrl: string, conversationId: string) =>
  `${publicBaseUrl.replace(/\/+$/, "")}/admin/#/inbox?${new URLSearchParams({ tab: "waiting", c: conversationId })}`;

/**
 * One round: every organization with addresses whose last e-mail is GAP old. Returns how many e-mails were sent (one
 * per address). Nothing without mail on this server.
 */
export async function mailWaiting(deps: HandoffMailDeps): Promise<number> {
  if (!deps.mailer.configured) return 0;
  const due = await deps.sql<{ tenant_id: string }[]>`
    SELECT tenant_id FROM handoff_mail_settings
    WHERE cardinality(addresses) > 0 AND (last_sent_at IS NULL OR last_sent_at <= now() - make_interval(secs => ${GAP_SECONDS}))`;
  let sent = 0;
  for (const { tenant_id } of due) {
    sent += await mailTenant(deps, tenant_id).catch((err: unknown) => {
      deps.log.warn({ err, tenantId: tenant_id }, "handoff e-mail round failed");
      return 0;
    });
  }
  return sent;
}

interface Claimed {
  addresses: string[];
  organisation: string;
  timeZone: string | null;
  items: (NoticeItem & { id: string; requestedKey: string; to: string[]; before: { first_at: Date | null; contact_at: string | null; reminded_at: Date | null } })[];
}

async function mailTenant(deps: HandoffMailDeps, tenantId: string): Promise<number> {
  const claimed = await deps.sql.begin(async (tx): Promise<Claimed | null> => {
    // Another server holding the row mails for this organization now; the GAP is checked again under the lock.
    const [m] = await tx<(SettingsRow & { since: Date | null; name: string; id: string; operator_hours: unknown; now: Date })[]>`
      SELECT s.addresses, s.reminder_minutes, s.since, t.name, t.id, t.operator_hours, now() AS now
      FROM handoff_mail_settings s JOIN tenants t ON t.id = s.tenant_id
      WHERE s.tenant_id = ${tenantId} AND cardinality(s.addresses) > 0 AND t.status = 'active'
        AND (s.last_sent_at IS NULL OR s.last_sent_at <= now() - make_interval(secs => ${GAP_SECONDS}))
      FOR NO KEY UPDATE OF s SKIP LOCKED`;
    if (!m) return null;
    const rows = await tx<Candidate[]>`
      SELECT c.id, c.widget_id, w.name AS widget_name, c.handoff_at::text AS requested_key,
        CASE WHEN c.handoff_asked_at >= c.handoff_at THEN c.handoff_asked_at ELSE c.handoff_at END AS since,
        c.handoff_outside_at IS NOT NULL AS outside, c.handoff_contact->>'at' AS contact_at,
        s.first_at, s.contact_at AS mailed_contact_at, s.reminded_at, c.team_id,
        (SELECT lower(tm.contacts->>'email') FROM teams tm WHERE tm.tenant_id = c.tenant_id AND tm.id = c.team_id) AS team_email
      FROM conversations c JOIN widgets w ON w.id = c.widget_id
      LEFT JOIN handoff_mail_sent s ON s.conversation_id = c.id AND s.requested_at = c.handoff_at
      WHERE c.tenant_id = ${tenantId} AND c.handoff_at > now() - ${WINDOW}::interval AND c.deleted_at IS NULL
        AND ${tx.unsafe(VISITOR_WAITING.replace(/\b(mode|handoff_at|handoff_resolved_at|handoff_released_at)\b/g, "c.$1"))}
      ORDER BY c.handoff_at, c.id`;
    // Only waits that started once the addresses were there.
    const fresh = rows.filter((r) => m.since && r.since >= m.since);
    if (!fresh.length) return null;
    // Someone is there for a request when someone who may answer it on its site is online (eligible.ts, the rule of the
    // alerts): for a general request anyone who may (1.0.55); for a group's, its members who may, a group with none who
    // may: anyone who may.
    const anyone = new Map<string | null, boolean>();
    const online = async (widgetId: string | null): Promise<boolean> => {
      if (!anyone.has(widgetId)) anyone.set(widgetId, await operatorOnline(tx, tenantId, widgetId));
      return anyone.get(widgetId)!;
    };
    const sites = new Map<string, Map<string, { members: number; online: number }>>();
    const there = async (r: Candidate): Promise<boolean> => {
      if (!r.team_id || !r.widget_id) return online(r.widget_id ?? null);
      if (!sites.has(r.widget_id)) sites.set(r.widget_id, await presenceByTeam(tx, tenantId, r.widget_id));
      const p = sites.get(r.widget_id)!.get(r.team_id);
      return p?.members ? p.online > 0 : online(r.widget_id);
    };
    const items: Claimed["items"] = [];
    for (const r of fresh) {
      const kind = eventOf(r, { now: m.now, online: await there(r), reminderMinutes: m.reminder_minutes });
      if (!kind) continue;
      const at = kind === "contact" && r.contact_at && Number.isFinite(Date.parse(r.contact_at)) ? new Date(r.contact_at) : r.since;
      items.push({
        kind,
        channel: r.widget_name,
        at,
        link: requestLink(deps.publicBaseUrl, r.id),
        id: r.id,
        requestedKey: r.requested_key,
        // The group's own address, when it has one; else the office's.
        to: r.team_email ? [r.team_email] : m.addresses,
        before: { first_at: r.first_at, contact_at: r.mailed_contact_at, reminded_at: r.reminded_at },
      });
    }
    if (!items.length) return null;
    // Recorded before sending: a restart or another server never mails the same event again.
    for (const i of items) {
      const firstAt = i.before.first_at ?? m.now;
      const contactAt = i.kind === "contact" ? (fresh.find((r) => r.id === i.id)!.contact_at ?? null) : i.before.contact_at;
      const remindedAt = i.kind === "reminder" ? m.now : i.before.reminded_at;
      await tx`
        INSERT INTO handoff_mail_sent (conversation_id, tenant_id, requested_at, first_at, contact_at, reminded_at)
        VALUES (${i.id}, ${tenantId}, ${i.requestedKey}::text::timestamptz, ${firstAt}, ${contactAt}, ${remindedAt})
        ON CONFLICT (conversation_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, requested_at = EXCLUDED.requested_at,
          first_at = EXCLUDED.first_at, contact_at = EXCLUDED.contact_at, reminded_at = EXCLUDED.reminded_at`;
    }
    await tx`UPDATE handoff_mail_settings SET last_sent_at = now() WHERE tenant_id = ${tenantId}`;
    const hours = operatorHoursOf({ id: m.id, operator_hours: m.operator_hours });
    return { addresses: m.addresses, organisation: m.name, timeZone: hours?.timeZone ?? null, items };
  });
  if (!claimed) return 0;
  const organisation = await organizationForPeople(deps.sql, { id: tenantId, name: claimed.organisation });

  // One e-mail per set of addresses: the office's, and each group's own (1.0.55), each listing only its requests.
  const sets = new Map<string, Claimed["items"]>();
  for (const i of claimed.items) sets.set(i.to.join("\n"), [...(sets.get(i.to.join("\n")) ?? []), i]);
  let sent = 0;
  let addresses = 0;
  for (const [key, items] of sets) {
    const message = noticeMail({ organisation, items, timeZone: claimed.timeZone });
    const to = key.split("\n");
    addresses += to.length;
    let here = 0;
    for (const address of to) if (await trySend(deps.mailer, deps.log, "handoff", { to: address, ...message })) here++;
    sent += here;
    if (here === 0) {
      // Every address of this set refused: its events count as not mailed, and are tried again after GAP (last_sent_at stays).
      for (const i of items) {
        await deps.sql`
          UPDATE handoff_mail_sent SET first_at = ${i.before.first_at}, contact_at = ${i.before.contact_at}, reminded_at = ${i.before.reminded_at}
          WHERE conversation_id = ${i.id} AND requested_at = ${i.requestedKey}::text::timestamptz`;
      }
    }
  }
  deps.log.info({ tenantId, requests: claimed.items.length, addresses, sent }, "handoff e-mail to the office");
  return sent;
}

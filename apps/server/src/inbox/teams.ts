/**
 * Groups of people who answer requests (1.0.55): the offices of a public body, the teams of a company ("teams" in the
 * code, «Uffici» or «Gruppi» in the console). With no group nothing changes: every request is in the general queue.
 *
 * A group has a name, one sentence on what it handles, members, its hours (or the organization's) and the contacts a
 * visitor gets when nobody of it can answer. The assistant proposes a group on the card of a request for a person and the
 * visitor chooses with a tap: nothing is assigned without their tap, unless the organization lets a request go to the
 * group that clearly fits it (1.0.56, team_settings.choice; autoTeam.ts). What was proposed, chosen, assigned and moved
 * later is logged (team_events), so the share of right proposals is known.
 */
import type { HandoffConfig, OperatorHours, Team, TeamChoice, TeamContacts, TeamEvent, TeamHours, TeamLabel } from "@m-ai-a/protocol";
import { TeamContacts as TeamContactsSchema, TeamHours as TeamHoursSchema } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { handoffOf, ONLINE_WITHIN, operatorOnline, tenantOperatorHours, type AssistantRow } from "../db/store.js";
import { eligible } from "./eligible.js";
import { newId } from "../lib/ids.js";
import { iso } from "../lib/time.js";
import { hoursStatus, withPresence, type HoursState } from "../runs/hours.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface TeamRow {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  /** The topics an administrator named (108). */
  topics: string[];
  hours: unknown;
  contacts: unknown;
  position: number;
  revision: number;
  updated_at: Date;
  member_ids: string[];
}

/** A group as the console reads it, with whether someone of it can answer now. */
export const toTeam = (r: TeamRow, status: Team["status"]): Team => ({
  id: r.id,
  name: r.name,
  description: r.description,
  topics: r.topics,
  hours: hoursOfTeam(r),
  contacts: contactsOfTeam(r),
  memberIds: r.member_ids ?? [],
  position: r.position,
  revision: r.revision,
  updatedAt: iso(r.updated_at),
  status,
});

/** A group's own hours; null (the organization's) also for a stored value that no longer parses. */
export function hoursOfTeam(r: Pick<TeamRow, "hours">): TeamHours | null {
  if (r.hours == null) return null;
  const parsed = TeamHoursSchema.safeParse(r.hours);
  return parsed.success ? parsed.data : null;
}

/** A group's contacts; null (the assistant's) when it has none of the three. */
export function contactsOfTeam(r: Pick<TeamRow, "contacts">): TeamContacts | null {
  if (r.contacts == null) return null;
  const parsed = TeamContactsSchema.safeParse(r.contacts);
  return parsed.success && (parsed.data.url || parsed.data.phone || parsed.data.email) ? parsed.data : null;
}

/** The organization's groups in their order, each with its members. */
export async function listTeams(sql: Tx, tenantId: string): Promise<TeamRow[]> {
  return sql<TeamRow[]>`
    SELECT t.*, COALESCE((SELECT array_agg(m.user_id ORDER BY m.user_id) FROM team_members m WHERE m.team_id = t.id AND m.tenant_id = t.tenant_id), '{}') AS member_ids
    FROM teams t WHERE t.tenant_id = ${tenantId}
    ORDER BY t.position, lower(t.name), t.id`;
}

/** One group of the organization, or null. */
export async function getTeam(sql: Tx, tenantId: string, id: string): Promise<TeamRow | null> {
  const [r] = await sql<TeamRow[]>`
    SELECT t.*, COALESCE((SELECT array_agg(m.user_id ORDER BY m.user_id) FROM team_members m WHERE m.team_id = t.id AND m.tenant_id = t.tenant_id), '{}') AS member_ids
    FROM teams t WHERE t.tenant_id = ${tenantId} AND t.id = ${id}`;
  return r ?? null;
}

/**
 * A group read in a transaction under a key-share lock: it cannot be deleted before what names it (a request, a move)
 * is written; null when it is not there, also when deleted meanwhile.
 */
export async function heldTeam(tx: Tx, tenantId: string, id: string): Promise<TeamRow | null> {
  const [held] = await tx`SELECT 1 FROM teams WHERE tenant_id = ${tenantId} AND id = ${id} FOR KEY SHARE`;
  return held ? getTeam(tx, tenantId, id) : null;
}

/**
 * Whether an assistant with these handoff settings may offer group `id`: only while it asks first (the card shows groups
 * only then) or requests find their group by themselves (`auto`, 1.0.56), any group unless it is limited to some
 * (`teamIds`, 1.0.56).
 */
export const mayOffer = (handoff: HandoffConfig, id: string, auto = false): boolean => {
  const { confirm, teamIds } = handoffOf(handoff);
  return (auto || !!confirm) && (!teamIds || teamIds.includes(id));
};

/**
 * The groups an assistant offers, in the organization's order (1.0.56): the one list for the widget's settings, the card
 * of a run and of a channel, the model's choice and the automatic one (`auto`: also when it does not ask first);
 * requestTeam (runs/handoff.ts) accepts the same with mayOffer. None: every path is as without groups, and a request goes
 * to the general queue.
 */
export async function offeredTeams(sql: Tx, assistant: Pick<AssistantRow, "tenant_id" | "handoff">, auto = false): Promise<TeamRow[]> {
  const { confirm, teamIds } = handoffOf(assistant.handoff);
  if (!(auto || confirm) || teamIds?.length === 0) return [];
  return (await listTeams(sql, assistant.tenant_id)).filter((t) => mayOffer(assistant.handoff, t.id, auto));
}

/** The word the console uses for groups (`groups` unless the organization chose `offices`) and who chooses one (1.0.56). */
export async function teamSettings(sql: Tx, tenantId: string): Promise<{ label: TeamLabel; choice: TeamChoice }> {
  const [r] = await sql<{ label: TeamLabel; choice: TeamChoice }[]>`SELECT label, choice FROM team_settings WHERE tenant_id = ${tenantId}`;
  return r ?? { label: "groups", choice: "visitor" };
}

/**
 * The hours that hold for a group: its own week and exceptions with the organization's outside-hours mode and text, or
 * the organization's hours; null: always open (neither has hours), as without groups.
 */
export function hoursForTeam(team: Pick<TeamRow, "hours"> | null, general: OperatorHours | null): OperatorHours | null {
  const own = team ? hoursOfTeam(team) : null;
  if (!own) return general;
  // The organization's special days (holidays) hold for a group with its own week too, except on a day the group sets.
  const day = (e: { date: string; yearly?: boolean }) => (e.yearly ? `y${e.date.slice(5)}` : e.date);
  const set = new Set(own.exceptions.map(day));
  const exceptions = [...own.exceptions, ...(general?.exceptions ?? []).filter((e) => !set.has(day(e)))];
  return { ...own, exceptions, outsideHours: general?.outsideHours ?? "contact", message: general?.message ?? null, ...(general?.messages ? { messages: general.messages } : {}) };
}

/**
 * Per group, its members who may answer a request on `widgetId` (eligible.ts; null: any site) and how many of them have
 * the console open now and are not away (1.0.55; the same presence as the widget's dot).
 */
export async function presenceByTeam(sql: Tx, tenantId: string, widgetId: string | null): Promise<Map<string, { members: number; online: number }>> {
  const rows = await sql<{ team_id: string; members: number; online: number }[]>`
    SELECT m.team_id, count(*)::int AS members,
      (count(*) FILTER (WHERE u.away_since IS NULL AND EXISTS (
        SELECT 1 FROM console_sessions s JOIN tenants t ON t.id = u.tenant_id
        WHERE s.user_id = u.id AND s.expires_at > now() AND s.last_seen_at > now() - ${ONLINE_WITHIN}::interval AND (s.method = 'sso' OR t.local_passwords)
      )))::int AS online
    FROM team_members m JOIN console_users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
    WHERE m.tenant_id = ${tenantId} AND ${eligible(sql, "u", widgetId)}
    GROUP BY m.team_id`;
  return new Map(rows.map((r) => [r.team_id, { members: r.members, online: r.online }]));
}

/**
 * Whether someone of a group can answer at `now`: its hours (or the organization's), and while they are open, one of
 * its members who may answer online (a group with none who may: anyone of the team who may). `scheduled` is the hours'
 * own state.
 */
export function teamState(hours: OperatorHours | null, members: number, online: number, anyoneOnline: boolean, now: Date): { scheduled: HoursState; status: HoursState } | null {
  if (!hours) return null;
  const scheduled = hoursStatus(hours, now);
  const present = members > 0 ? online > 0 : anyoneOnline;
  return { scheduled, status: scheduled.open ? withPresence(scheduled, present) : scheduled };
}

/**
 * Each group's state now, for the console and the widget's choices (one read of hours and presence for all). `widgetId`:
 * the site the request would come from, whose people count (null, the console's list: any site).
 */
export async function teamsNow(sql: Tx, tenantId: string, rows: TeamRow[], now = new Date(), widgetId: string | null = null): Promise<Map<string, Team["status"]>> {
  const out = new Map<string, Team["status"]>();
  if (!rows.length) return out;
  const [general, presence, anyone] = await Promise.all([tenantOperatorHours(sql, tenantId), presenceByTeam(sql, tenantId, widgetId), operatorOnline(sql, tenantId, widgetId)]);
  for (const r of rows) {
    const p = presence.get(r.id) ?? { members: 0, online: 0 };
    const s = teamState(hoursForTeam(r, general), p.members, p.online, anyone, now);
    out.set(r.id, { open: s ? s.status.open : true, opensAt: s?.status.opensAt?.toISOString() ?? null, online: p.online });
  }
  return out;
}

// ---------------------------------------------------------------- the proposal

/** Words that say nothing about a subject, in the languages the server has texts for. */
const STOP = new Set(
  (
    "a ad al alla alle allo agli ai all che chi ci con da dal dalla dei del della delle dello di e ed gli i il in io la le lo mi mia mio nel nella nei " +
    "non o per più piu poi quale quali se si sono su sul sulla un una uno vorrei voglio volevo posso devo come dove quando cosa ho ha hanno essere fare " +
    "parlare persona operatore operatrice ufficio uffici servizio servizi informazioni informazione richiesta richieste grazie buongiorno salve ciao comune " +
    "the an and or of to for in on at with from by is are be can could would like want need please talk speak someone person human operator office team " +
    "about how what where when which my me i you your it this that help hello thanks " +
    "el la los las de del y o en con para por un una que quiero hablar oficina le les des du et ou en avec pour par je veux parler bureau der die das und " +
    "oder mit für ich möchte sprechen büro o os as do da e com para um uma quero falar"
  ).split(" "),
);

/** Lower case, without accents and apostrophes. */
const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/['’`]/g, " ");

/** The words of a text that may name a subject: at least three letters, not a stop word. */
function subjectWords(s: string): string[] {
  return (fold(s).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !STOP.has(w));
}

/** Two words of the same family: equal, or one starting with the other's first five letters («anagrafe», «anagrafica»). */
const sameFamily = (a: string, b: string) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));

/**
 * The group a visitor's words point to (1.0.55), or null when none clearly does: the words of each group's name count
 * twice, those of its sentence and its topics once; a group wins with at least one word and at least twice the next group's score. No
 * guess on a tie or on nothing: the visitor then chooses among the groups with none marked.
 */
export function proposeTeam(teams: (Pick<TeamRow, "id" | "name" | "description"> & { topics?: string[] })[], texts: string[]): string | null {
  const said = new Set(texts.flatMap(subjectWords));
  if (!said.size || !teams.length) return null;
  const words = [...said];
  const hits = (list: string[]) => new Set(list.filter((w) => words.some((s) => sameFamily(s, w)))).size;
  const scored = teams
    .map((t) => ({ id: t.id, score: 2 * hits(subjectWords(t.name)) + hits(subjectWords([t.description, ...(t.topics ?? [])].join(" "))) }))
    .sort((a, b) => b.score - a.score);
  const [first, second] = scored;
  if (!first || first.score === 0) return null;
  return !second || first.score >= 2 * second.score ? first.id : null;
}

// ---------------------------------------------------------------- the log

interface EventRow {
  id: string;
  kind: TeamEvent["kind"];
  team_id: string | null;
  team_name: string | null;
  from_team_id: string | null;
  from_team_name: string | null;
  proposed_team_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  note: string | null;
  created_at: Date;
}

export interface TeamEventInput {
  tenantId: string;
  conversationId: string;
  kind: TeamEvent["kind"];
  team: { id: string; name: string } | null;
  /** Where it was before a move or the visitor's change (1.0.56); `{ id: null, name: "" }`: changed from the general queue. */
  from?: { id: string | null; name: string } | null;
  proposedTeamId?: string | null;
  messageId?: string | null;
  actor?: { id: string | null; name: string } | null;
  note?: string | null;
}

export async function logTeamEvent(sql: Tx, e: TeamEventInput): Promise<void> {
  await sql`
    INSERT INTO team_events (id, tenant_id, conversation_id, kind, team_id, team_name, from_team_id, from_team_name, proposed_team_id, message_id, actor_id, actor_name, note)
    VALUES (${newId("tev")}, ${e.tenantId}, ${e.conversationId}, ${e.kind}, ${e.team?.id ?? null}, ${e.team?.name ?? null}, ${e.from?.id ?? null},
      ${e.from?.name ?? null}, ${e.proposedTeamId ?? null}, ${e.messageId ?? null}, ${e.actor?.id ?? null}, ${e.actor?.name ?? null}, ${e.note ?? null})`;
}

/** What happened to a request's group, oldest first (the latest 100). */
export async function teamEvents(sql: Tx, tenantId: string, conversationId: string): Promise<TeamEvent[]> {
  const rows = await sql<EventRow[]>`
    SELECT * FROM (
      SELECT * FROM team_events WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} ORDER BY created_at DESC, id DESC LIMIT 100
    ) e ORDER BY created_at, id`;
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    team: r.team_id ? { id: r.team_id, name: r.team_name ?? "" } : null,
    from: r.from_team_id ? { id: r.from_team_id, name: r.from_team_name ?? "" } : null,
    proposedTeamId: r.proposed_team_id,
    actor: r.actor_name !== null ? { id: r.actor_id, name: r.actor_name } : null,
    note: r.note,
    at: iso(r.created_at),
  }));
}

/** The group proposed on a card (its message), if one was: what the visitor's choice is compared with. */
export async function proposedOn(sql: Tx, tenantId: string, messageId: string): Promise<string | null> {
  const [r] = await sql<{ team_id: string | null }[]>`
    SELECT team_id FROM team_events WHERE tenant_id = ${tenantId} AND message_id = ${messageId} AND kind = 'proposed' ORDER BY created_at DESC LIMIT 1`;
  return r?.team_id ?? null;
}

/**
 * Per group, the requests first sent to it in the last `days` days (the visitor's choice or automatically) and how many
 * stayed there: until the conversation's next request, no person moved them and the visitor changed nothing (1.0.56).
 */
export async function teamRequests(sql: Tx, tenantId: string, days: number): Promise<Map<string, { sent: number; stayed: number }>> {
  const rows = await sql<{ team_id: string; sent: number; stayed: number }[]>`
    WITH sent AS (
      SELECT id, conversation_id, team_id, created_at, lead(created_at) OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS next
      FROM team_events
      WHERE tenant_id = ${tenantId} AND kind IN ('chosen', 'assigned') AND from_team_name IS NULL AND created_at > now() - ${days}::int * interval '1 day')
    SELECT s.team_id, count(*)::int AS sent,
      (count(*) FILTER (WHERE NOT EXISTS (
        SELECT 1 FROM team_events m
        WHERE m.tenant_id = ${tenantId} AND m.conversation_id = s.conversation_id AND m.created_at > s.created_at AND (s.next IS NULL OR m.created_at < s.next)
          AND (m.kind = 'transferred' OR (m.kind = 'chosen' AND m.from_team_name IS NOT NULL))
      )))::int AS stayed
    FROM sent s WHERE s.team_id IS NOT NULL GROUP BY s.team_id`;
  return new Map(rows.map((r) => [r.team_id, { sent: r.sent, stayed: r.stayed }]));
}

// ---------------------------------------------------------------- who is told

/** The groups a console user belongs to. */
export async function teamsOf(sql: Tx, tenantId: string, userId: string): Promise<string[]> {
  const rows = await sql<{ team_id: string }[]>`SELECT team_id FROM team_members WHERE tenant_id = ${tenantId} AND user_id = ${userId}`;
  return rows.map((r) => r.team_id);
}

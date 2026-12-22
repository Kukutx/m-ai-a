/**
 * Requests for a person that go to a group by themselves (1.0.56), when the organization chose so (team_settings.choice
 * `auto`): which group fits (teamFit.ts, from what the visitor wrote), and what the visitor reads: the card asked only
 * when needed, the line that names the group and the card to change it while nobody has taken the request. Only groups the
 * assistant may offer (offeredTeams): also a limited one never sends a request outside its groups.
 */
import type { AddressForm, HandoffCard, HandoffResult, OrganizationSector, PublicTeam } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import type { AssistantRow } from "../db/store.js";
import { messages } from "../i18n/messages.js";
import { ASK, fitTeam, MESSAGES_READ, type FitBy, type TeamFit } from "./teamFit.js";
import { offeredTeams, teamSettings, teamsNow, type TeamRow } from "./teams.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The words of a card: its language, the assistant's form of address and the organization's sector. */
export interface CardWords {
  language: string;
  address?: AddressForm | undefined;
  sector?: OrganizationSector | undefined;
}

/** What the visitor wrote last in a conversation, newest first. */
const latestSaid = async (sql: Tx, tenantId: string, conversationId: string): Promise<string[]> =>
  (
    await sql<{ content: string }[]>`
      SELECT content FROM messages WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND role = 'user'
      ORDER BY created_at DESC, id DESC LIMIT ${MESSAGES_READ}`
  ).map((r) => r.content);

/** The group an offer of a person said the request would go to (recordProposal), with what showed it; null when it named none. */
async function promised(sql: Tx, p: { tenantId: string; conversationId: string }, messageId: string | null): Promise<TeamFit | null> {
  const [r] = await sql<{ team_id: string; note: string | null; actor_name: string | null }[]>`
    SELECT o.team_id, e.note, e.actor_name FROM handoff_proposals o JOIN messages m ON m.id = o.message_id
    LEFT JOIN team_events e ON e.tenant_id = o.tenant_id AND e.conversation_id = o.conversation_id AND e.message_id = o.message_id AND e.kind = 'proposed'
    WHERE o.tenant_id = ${p.tenantId} AND o.conversation_id = ${p.conversationId} AND o.team_id IS NOT NULL ${messageId ? sql`AND o.message_id = ${messageId}` : sql``}
    ORDER BY m.created_at DESC, m.id DESC LIMIT 1`;
  return r ? { ...ASK, team: r.team_id, by: (r.actor_name as FitBy | null) ?? "topic", topic: r.note } : null;
}

/** How a request finds its group by itself. */
export interface AutoRoute {
  /** The groups the assistant may offer, in the organization's order. */
  groups: TeamRow[];
  /** The group the request goes to unless the visitor chose one; none: they are asked, or the general queue. */
  fit: TeamFit;
}

/**
 * How a request made now finds its group, or null: the visitor chooses (the default), or the assistant offers no group.
 * `fit`: the group a run found already; `proposalId`: the offer the visitor accepts, whose group holds as the card said it
 * (also after the setting changed), and none when the card named none; `contact`: left without a group, the latest
 * offer's when the visitor's words show none.
 */
export async function autoRoute(
  sql: Tx,
  p: { tenantId: string; conversationId: string; assistant: AssistantRow; teamId?: string | null | undefined; proposalId?: string | null | undefined; fit?: TeamFit | undefined; contact?: unknown },
): Promise<AutoRoute | null> {
  const said = p.proposalId && p.teamId === undefined ? await promised(sql, p, p.proposalId) : null;
  if (!said && (await teamSettings(sql, p.tenantId)).choice !== "auto") return null;
  const groups = await offeredTeams(sql, p.assistant, true);
  if (said) return { groups, fit: said };
  if (!groups.length) return null;
  if (p.teamId !== undefined || p.proposalId) return { groups, fit: ASK };
  const fit = p.fit ?? fitTeam(groups, { now: [], before: await latestSaid(sql, p.tenantId, p.conversationId) });
  if (fit.team || !p.contact) return { groups, fit };
  const last = await promised(sql, p, null);
  return { groups, fit: last && groups.some((g) => g.id === last.team) ? last : fit };
}

/** The groups as a card shows them, each with whether someone of it can answer now on that site. */
export async function publicTeams(sql: Tx, tenantId: string, widgetId: string, groups: TeamRow[]): Promise<PublicTeam[]> {
  const now = await teamsNow(sql, tenantId, groups, new Date(), widgetId);
  return groups.map((g) => ({ id: g.id, name: g.name, open: now.get(g.id)?.open ?? true }));
}

/** «Se ne occupa: Tributi.», and when nobody of it can answer now, that too, as the card with the groups marks it. */
export function handledBy(w: CardWords, name: string, open = true): string {
  const m = messages(w.language, w.address);
  const text = m.teamAuto.by.replace("{team}", () => name);
  return open ? text : `${text} ${m.teamCard.unavailable}.`;
}

/**
 * The part of a card about the group its "yes" sends to (`team`), named in its line, and the card with every group (`teams`)
 * for a visitor who wants another one before anyone is told.
 */
export function cardFor(w: CardWords, team: PublicTeam, teams: PublicTeam[]): Pick<HandoffCard, "line" | "team" | "change" | "changeLabel"> {
  const { question, line, yes, no } = messages(w.language, w.address, w.sector).handoffCard;
  return {
    line: `${line} ${handledBy(w, team.name, team.open)}`,
    team: { id: team.id, name: team.name },
    ...(teams.length > 1 ? { changeLabel: messages(w.language, w.address).teamAuto.change, change: { question, line, yes, no, lang: w.language, ...cardAmong(w, teams) } } : {}),
  };
}

/**
 * The part of a card that asks which group. `fit.team` is marked: only where the visitor chooses although one clearly fits.
 * `fit.likely`: the groups some word points to come first, the likeliest at the top, unmarked; then the organization's order.
 */
export const cardAmong = (w: CardWords, teams: PublicTeam[], fit: TeamFit = ASK): Pick<HandoffCard, "teams" | "proposedTeamId" | "teamTexts"> => ({
  teams: [...fit.likely.flatMap((id) => teams.filter((t) => t.id === id)), ...teams.filter((t) => !fit.likely.includes(t.id))],
  ...(fit.team ? { proposedTeamId: fit.team } : {}),
  teamTexts: messages(w.language, w.address).teamCard,
});

/** The card for the person button (`ask`): whether they want a person, naming the group, or which group. */
export function askCard(w: CardWords, teams: PublicTeam[], team: PublicTeam | null, fit: TeamFit): HandoffCard {
  const { question, line, yes, no } = messages(w.language, w.address, w.sector).handoffCard;
  return { question, line, yes, no, lang: w.language, ...(team ? cardFor(w, team, teams) : cardAmong(w, teams, fit)) };
}

/** The card to change the group of a request now with `team` (null: the general queue); none without another group to choose. */
export function changeCard(w: CardWords, teams: PublicTeam[], team: { id: string; name: string } | null): HandoffResult["change"] {
  const others = teams.filter((t) => t.id !== team?.id);
  if (!others.length) return undefined;
  const m = messages(w.language, w.address, w.sector);
  const { change, keep } = m.teamAuto;
  return { label: change, question: change, line: team ? handledBy(w, team.name) : m.handoffCard.line, yes: m.handoffCard.yes, no: keep, lang: w.language, ...cardAmong(w, others) };
}

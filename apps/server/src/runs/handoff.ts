import type { HandoffCard, HandoffContactLeft, HandoffResult, OperatorHours, PageContext } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { assignmentOf, assistantOfWidget, getAssistant, handoffOf, identityClosure, operatorOnline, tenantOperatorHours, toConversation, waitExpiry, widgetPausedNow, type AssistantRow, type ConversationRow, type Owner } from "../db/store.js";
import type { ModelRegistry } from "../models/registry.js";
import { tokensGone } from "../platform/tokenCeiling.js";
import { emitWebhook, webhookFor } from "../webhooks/webhooks.js";
import { queueOperatorAlert } from "../inbox/alerts.js";
import { queueEscalation } from "../inbox/escalation.js";
import { auxAlias, helperModels, summarizeForHandoff, summaryPoints } from "./assist.js";
import { cutAfterSteps, interruptedNote, stepsLine, type ToolLogEntry } from "./steps.js";
import { forModel, visitorTurns } from "./visitorText.js";
import { addressOf, defaultLanguage, handoffShown, inTeamName, messages as texts, ownVersion, type Language, type VisitorLanguage } from "../i18n/messages.js";
import { conversationAnswerLanguages, spokenLanguage } from "./runLanguage.js";
import { endWait, startWait, type ConversationEvents } from "./handoffWaits.js";
import { closedText, hoursStatus, movedText, recordedText, withPresence, type HoursState } from "./hours.js";
import { conflictBecause, identityEnded } from "../lib/errors.js";
import { contactsOfTeam, heldTeam, hoursForTeam, logTeamEvent, mayOffer, offeredTeams, presenceByTeam, proposedOn, teamState, type TeamRow } from "../inbox/teams.js";
import { askCard, autoRoute, changeCard, handledBy, publicTeams, type AutoRoute, type CardWords } from "../inbox/autoTeam.js";
import type { TeamFit } from "../inbox/teamFit.js";
import { cachedSector } from "../lib/sector.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface HandoffParams {
  tenantId: string;
  conversationId: string;
  /** The site's assistant now: what it offers (groups, contacts, the limit on the wait) and how it writes. */
  assistant: AssistantRow;
  reason: string | null;
  /** Who asked: the visitor (button) or the assistant (tool call). */
  trigger: "visitor" | "assistant";
  subject: { id: string; kind: "anonymous" | "user"; name: string | null; email?: string | null };
  /**
   * The visitor who asks, by their session (1.0.56); absent: the conversation's own. Once that id has ended nothing is
   * recorded, as no reply would reach it: refused for a session, else null as with `onlyOpen` (an answer still written).
   */
  asker?: Owner | undefined;
  context?: PageContext | null | undefined;
  /** The visitor's language when the caller knows it (a run); else read from the visitor's messages and these locales. */
  language?: VisitorLanguage | undefined;
  locales?: (string | null | undefined)[] | undefined;
  /**
   * Only remind the team of the open request, never start one or put one back in the queue (1.0.47: a run of an
   * assistant that asks first, which hands over only a visitor who waits). Without an open request on the locked row
   * nothing changes, and the result is null: the run offers a person instead.
   */
  onlyOpen?: boolean | undefined;
  /**
   * What the visitor left with the leave-a-contact form (1.0.49): stored with the request and sent in the webhook. The
   * request is recorded also outside operator hours in `contact` mode, without a wait (the team gets back to them), and
   * the team is always notified.
   */
  contact?: HandoffContactLeft | undefined;
  /**
   * The group the visitor chose on the card (1.0.55): an id (one of the organization's, else none), null for the general
   * queue; undefined when no card with groups was shown (the person button without groups, a run handing over, an older
   * widget). A new request (or one back in the queue) goes to it, and the choice is logged with the card's proposal.
   */
  teamId?: string | null | undefined;
  /**
   * The card the visitor answered (its message), whose proposal the choice is logged with; answered without a group
   * (1.0.56), the request goes to the one the card named.
   */
  proposalId?: string | null | undefined;
  /** With the automatic choice (1.0.56): the group a run found for the request; absent, read from what the visitor wrote. */
  fit?: TeamFit | undefined;
  /** The person button of a client that shows the card the server answers with (1.0.56, HandoffRequest.ask). */
  ask?: boolean | undefined;
  /** Counts the request against the limits, unless the card is shown first (`ask`): in its transaction, so a refusal records nothing. */
  count?: ((tx: Tx) => Promise<void>) | undefined;
  /** The visitor's choice on the card that changes a waiting request (1.0.56, HandoffRequest.change): never a new request. */
  change?: boolean | undefined;
}

type HandoffDeps = { sql: Sql; models: ModelRegistry; log: Logger; bus?: ConversationEvents | undefined };

/** A contact left when a person already joined (1.0.49): nothing is stored, the visitor writes to them in the chat. */
export const handoffTaken = () => conflictBecause("a person from the team already joined: write to them in the chat", "handoff_taken");

/** While a request is open, the team is notified again only this long after the last notification. */
const RENOTIFY_AFTER = "10 minutes";

/** The team's state now, with operator hours set (see teamNow). */
export interface TeamNow {
  hours: OperatorHours;
  /** The hours' own state. */
  scheduled: HoursState;
  /** As visitors are told: within the hours, open only while someone who answers in the Inbox is online (withPresence). */
  status: HoursState;
  /** Whether a new request is passed on to the team now: not outside the hours in `contact` mode. */
  recorded: boolean;
}

/**
 * Whether someone from the team can answer now (1.0.49) and whether a request made now reaches the team (1.0.54): the
 * same for the public config, the run (its prompt and offer) and the request. Null without operator hours. `widgetId` is
 * the request's site, for the general queue and a group alike (1.0.55): only people who may answer it there count
 * (eligible.ts); null: anyone on any site.
 */
export async function teamNow(sql: Tx, tenantId: string, now: Date, team?: TeamRow | null, widgetId: string | null = null): Promise<TeamNow | null> {
  const general = await tenantOperatorHours(sql, tenantId);
  // A group (1.0.55): its hours or the organization's, and its members online (a group with none who may: anyone who may).
  if (team) {
    const hours = hoursForTeam(team, general);
    if (!hours) return null;
    const p = (await presenceByTeam(sql, tenantId, widgetId)).get(team.id) ?? { members: 0, online: 0 };
    const s = teamState(hours, p.members, p.online, p.members ? false : await operatorOnline(sql, tenantId, widgetId), now)!;
    return { hours, scheduled: s.scheduled, status: s.status, recorded: s.scheduled.open || hours.outsideHours !== "contact" };
  }
  const hours = general;
  if (!hours) return null;
  const scheduled = hoursStatus(hours, now);
  const status = scheduled.open ? withPresence(scheduled, await operatorOnline(sql, tenantId, widgetId)) : scheduled;
  return { hours, scheduled, status, recorded: scheduled.open || hours.outsideHours !== "contact" };
}

/** What the visitor of a request moved to a group reads while nobody of it can answer (movedAway). */
export interface MovedAway {
  message: string;
  lang: string;
  available: false;
  opensAt: string | null;
  url: string | null;
  contacts?: { phone: string | null; email: string | null };
}

/**
 * A request just moved to `team` (null: the general queue) while nobody of it can answer now (1.0.55), for the widget
 * and the channels alike: the group's page and contacts (none: the assistant's), as a request made then gets them, and
 * (1.0.56) the line that says so, in `language` (else the conversation's): where the request went and, outside the hours
 * that hold for that group, when someone is back; within them only that nobody is there now. Null while someone of it can
 * answer, and without operator hours.
 */
export async function movedAway(sql: Tx, conv: Pick<ConversationRow, "tenant_id" | "id" | "widget_id">, team: TeamRow | null, language?: string): Promise<MovedAway | null> {
  const now = new Date();
  const at = await teamNow(sql, conv.tenant_id, now, team, conv.widget_id);
  if (!at || at.status.open) return null;
  const assistant = await assistantOfWidget(sql, conv.tenant_id, conv.widget_id);
  const lang = language ?? (await storedConversationLanguage(sql, conv)).language;
  const own = team ? contactsOfTeam(team) : null;
  return {
    message: movedText(at.hours, at.status, lang, now, assistant ? addressOf(assistant) : undefined, team?.name),
    lang,
    available: false,
    opensAt: at.status.opensAt?.toISOString() ?? null,
    url: own?.url ?? null,
    ...(own ? { contacts: { phone: own.phone, email: own.email } } : {}),
  };
}

/** A group the assistant does not offer (1.0.55): nothing is recorded, and the visitor is asked again. */
export const teamNotOffered = () => conflictBecause("the group chosen is not offered now: choose again", "team_not_offered");

/** The request whose group the visitor changes waits no longer (1.0.56): nothing is recorded. */
const notWaiting = () => conflictBecause("the request for a person waits no longer: ask again to make a new one", "handoff_not_waiting");

/** The visitor must be asked first (1.0.56): nothing is recorded, and the client shows the card. */
const askFirst = (card: HandoffCard) => conflictBecause("ask the visitor first: show them the card", "handoff_ask", { card });

/** The group of a request, and how it got it (1.0.56): by itself (`assigned`), or by the visitor's change (`from`, where it was). */
interface RequestTeam {
  team: TeamRow | null;
  assigned?: TeamFit;
  from?: { id: string | null; name: string };
  /** Back in the queue with another group chosen: where it was, for the history and the figures. */
  was?: { id: string | null; name: string };
  /**
   * The visitor chose a group for an open request that keeps its own (moved by a person since, already there, or the
   * setting was switched off since): it is told where it is.
   */
  stays?: boolean;
}

/**
 * The group of the request (1.0.55), read on the locked conversation. An open request: its own (a choice sent with it
 * changes nothing, unless the request went there by itself: see visitorChange). A new one, or one back in the queue: the
 * visitor's choice on the card, also with a contact left
 * after it (the card sends it with the form); only a group the assistant offers (mayOffer: one of those it is limited
 * to, 1.0.56, while it asks first): another id, or a group deleted meanwhile, is refused (teamNotOffered). An open request
 * keeps its group also once the assistant no longer offers it.
 * Without a choice: back in the queue, its group; a contact after a request that ended at its limit (the form under that
 * end), that request's group; with the automatic choice (`auto`, 1.0.56), the group that clearly fits, refused as a
 * chosen one when it is offered no longer; else the general queue. Nothing is guessed from earlier choices.
 */
async function requestTeam(
  tx: Tx,
  p: HandoffParams,
  conv: Pick<ConversationRow, "id" | "team_id"> & { fresh: boolean; released: boolean; expired: boolean },
  auto: AutoRoute | null,
): Promise<RequestTeam> {
  const place = (team: TeamRow | null) => (team ? { id: team.id, name: team.name } : { id: null, name: "" });
  const own = async () => (conv.team_id ? heldTeam(tx, p.tenantId, conv.team_id) : null);
  const offered = async (id: string) => {
    const team = mayOffer(p.assistant.handoff, id, !!auto) ? await heldTeam(tx, p.tenantId, id) : null;
    if (!team) throw teamNotOffered();
    return team;
  };
  if (!conv.fresh && !conv.released) {
    const team = await own();
    if (p.teamId === undefined || (!auto && !p.change)) return { team };
    if (!auto || (p.teamId || null) === conv.team_id || !(await mayChange(tx, conv.id))) return { team, stays: true };
    return { team: p.teamId ? await offered(p.teamId) : null, from: place(team) };
  }
  if (p.teamId !== undefined) {
    if (p.change) throw notWaiting();
    const team = p.teamId ? await offered(p.teamId) : null;
    return { team, ...(conv.released && (team?.id ?? null) !== conv.team_id ? { was: place(await own()) } : {}) };
  }
  const kept = conv.released || (conv.fresh && !!p.contact && conv.expired);
  if (kept && conv.team_id) return { team: await own() };
  if (kept || !auto?.fit.team) return { team: null };
  return { team: await offered(auto.fit.team), assigned: auto.fit };
}

/**
 * Whether the visitor may change the group of their open request (1.0.56): it went there by itself, and nobody of the
 * team has moved it since (a person's decision holds). Taken by a person: never asked here.
 */
const mayChange = async (tx: Tx, conversationId: string): Promise<boolean> =>
  (
    await tx`
      SELECT 1 FROM conversations c JOIN team_events e ON e.tenant_id = c.tenant_id AND e.conversation_id = c.id AND e.kind = 'assigned' AND e.created_at >= c.handoff_asked_at
      WHERE c.id = ${conversationId} AND c.handoff_transferred_at IS NULL LIMIT 1`
  ).length > 0;

/**
 * Mark the conversation as handed off and notify the team through the
 * `handoff.requested` webhook (with transcript and an AI summary), so any
 * helpdesk, inbox or chat tool can take over. Vendor-neutral by design.
 *
 * A new request (the first, or one after the last was resolved) waits from now and always notifies
 * the team. After a hand-back, asking again keeps the hand-back time and the first reason (the
 * visitor keeps their place in the queue) and always notifies the team. While a request is open,
 * asking again keeps its time and reason and only reminds the team, at most every RENOTIFY_AFTER.
 * Taken over by a person: nothing changes.
 *
 * A new request and one back in the queue wait `handoff.waitMinutes` (1.0.47; see handoffWaits.ts), unless recorded
 * outside the operator hours, while nobody of the team is online (1.0.54) or with a contact left; an open one keeps its
 * limit. Either starts a wait that every open tab is told of (`conversation.updated`, through `bus`).
 *
 * Operator hours (1.0.49), when the organization set them: outside them, a new request is not recorded in `contact` mode
 * (nothing is written or sent; the visitor reads when the team is back and how to reach it), and in `message` mode it is
 * recorded without a limit on the wait and marked (`handoff_outside_at`, the webhook's `outsideHours`). The result then
 * says `recorded`, `available` and `opensAt`; without hours it is as before. Within them while nobody of the team is
 * online (1.0.54), a request is recorded as in `message` mode, without a limit on the wait (it stays in the Inbox until
 * someone answers or resolves it), is not `available`, and the visitor reads that it was passed on and that the team will
 * answer there when someone is available, never a promise of a reply at a time. In `contact` mode outside the hours, an assistant
 * that asks first is told so at once (`onlyOpen`): there is nothing to offer.
 *
 * With the automatic choice of the group (1.0.56, autoTeam.ts) a request without a chosen group goes to the one that
 * clearly fits what the visitor wrote; the result names it (`team`, and in `message`) and carries the card to change it
 * (`change`), which the visitor may while nobody has taken the request. With `ask`, a client is told to show the card first
 * (409 `handoff_ask`) when the assistant asks before passing anyone on.
 */
export async function requestHandoff(deps: HandoffDeps, p: HandoffParams & { onlyOpen?: false | undefined }): Promise<HandoffResult>;
export async function requestHandoff(deps: HandoffDeps, p: HandoffParams): Promise<HandoffResult | null>;
export async function requestHandoff(deps: HandoffDeps, p: HandoffParams): Promise<HandoffResult | null> {
  const { sql } = deps;
  const language = p.language ?? (await conversationLanguage(sql, p.tenantId, p.conversationId, [p.context?.locale, ...(p.locales ?? [])]));
  const now = new Date();
  // An assistant that asks first offering groups (1.0.55): the card is offered also while the general queue is closed,
  // and the group chosen on it decides (some may be open; a closed one gives its contacts and the leave option).
  const offersGroups = !!p.onlyOpen && (await offeredTeams(sql, p.assistant)).length > 0;
  // The group the request finds by itself (1.0.56); null while the visitor chooses.
  const auto = p.onlyOpen ? null : await autoRoute(sql, p);
  // What the request's destination is like now: the general queue's, or with a group (1.0.55) its hours and its people
  // on the request's site (eligible.ts). Set on the locked row below.
  // (Fields of one object: set in the transaction's callback, read after it.)
  const d: { group: TeamRow | null; to: RequestTeam; widgetId: string; team: TeamNow | null; hours: OperatorHours | null; status: HoursState | null; outside: boolean; away: boolean } = {
    group: null,
    to: { team: null },
    widgetId: "",
    team: null,
    hours: null,
    status: null,
    outside: false,
    // Within the hours with nobody of the team online (1.0.54): nobody is waited for, as outside them.
    away: false,
  };
  // Decided on the locked row: two requests at once notify the team once.
  const state = await sql.begin(async (tx) => {
    const [conv] = await tx<(ConversationRow & { taken: boolean; fresh: boolean; released: boolean; expired: boolean; due: boolean | null })[]>`
      SELECT *, mode = 'human' AS taken,
        (handoff_at IS NULL OR handoff_resolved_at IS NOT NULL) AS fresh,
        COALESCE(handoff_released_at >= handoff_at, false) AS released,
        COALESCE(handoff_resolved_at = handoff_expired_at, false) AS expired,
        GREATEST(handoff_notified_at, handoff_at) < now() - ${RENOTIFY_AFTER}::interval AS due
      FROM conversations WHERE tenant_id = ${p.tenantId} AND id = ${p.conversationId} FOR UPDATE`;
    if (!conv) return null;
    // Read on the locked row: an id ending now locks it too (store.ts personAsked), so one of the two sees the other.
    if ((await identityClosure(tx, p.asker ?? { tenantId: p.tenantId, widgetId: conv.widget_id, subjectId: conv.subject_id }))?.ended) {
      if (p.asker) throw identityEnded();
      return "none" as const;
    }
    if (conv.taken) return { at: conv.handoff_at, expires: null, notify: null, waiting: null, taken: true };
    d.to = await requestTeam(tx, p, conv, auto);
    d.group = d.to.team;
    d.widgetId = conv.widget_id;
    d.team = await teamNow(tx, p.tenantId, now, d.group, conv.widget_id);
    d.hours = d.team?.hours ?? null;
    d.status = d.team?.scheduled ?? null;
    d.outside = !!d.status && !d.status.open;
    d.away = !!d.team && !d.outside && !d.team.status.open;
    const { outside, away, hours } = d;
    const { group } = d;
    const { from, was, assigned } = d.to;
    // The person button of an assistant that asks first: the card, naming the group or asking which.
    if (p.ask && auto?.groups.length && handoffOf(p.assistant.handoff).confirm && (conv.fresh || conv.released)) return "ask" as const;
    await p.count?.(tx);
    if (offersGroups && (conv.fresh || conv.released)) return "none" as const;
    // Outside hours, contact mode: a new request is not recorded (an open one is only reminded, as below), and an
    // assistant that asks first offers nothing.
    if (outside && hours!.outsideHours === "contact" && (conv.fresh || conv.released) && !p.contact) return "closed" as const;
    if (p.onlyOpen && (conv.fresh || conv.released)) return "none" as const;
    const contact = p.contact ? tx.json(p.contact as never) : null;
    // Read after the lock (not with it: that statement sees the wait as it was before a request it waited for).
    const [wait] = await tx<{ handoff_expires_at: Date | null }[]>`SELECT ${waitExpiry(tx)} FROM conversations WHERE id = ${conv.id}`;
    let row: ConversationRow | undefined;
    if (conv.fresh) {
      [row] = await tx<ConversationRow[]>`
        UPDATE conversations SET handoff_at = now(), handoff_reason = ${p.reason}, handoff_resolved_at = NULL, handoff_resolved_by = NULL, handoff_released_at = NULL,
          handoff_notified_at = now(), handoff_wait_ended_at = NULL, handoff_asked_at = now(), handoff_outside_at = CASE WHEN ${outside}::boolean THEN now() END,
          handoff_contact = ${contact}, team_id = ${group?.id ?? null}, handoff_transferred_at = NULL
        WHERE tenant_id = ${p.tenantId} AND id = ${p.conversationId}
        RETURNING *`;
    } else if (conv.released) {
      // Back in the queue from the hand-back time, as the inbox shows it; the visitor waits from now (handoff_asked_at).
      [row] = await tx<ConversationRow[]>`
        UPDATE conversations SET handoff_at = handoff_released_at, handoff_released_at = NULL, handoff_notified_at = now(), handoff_wait_ended_at = NULL,
          handoff_asked_at = now(), handoff_outside_at = CASE WHEN ${outside}::boolean THEN now() END, handoff_contact = COALESCE(${contact}, handoff_contact),
          team_id = ${p.teamId !== undefined ? (group?.id ?? null) : tx`COALESCE(${group?.id ?? null}, team_id)`}, handoff_transferred_at = NULL
        WHERE tenant_id = ${p.tenantId} AND id = ${p.conversationId}
        RETURNING *`;
    } else if (from) {
      // The visitor's change (1.0.56): the same request, at its place, in the other group's queue.
      [row] = await tx<ConversationRow[]>`
        UPDATE conversations SET team_id = ${group?.id ?? null}, handoff_notified_at = now(), handoff_outside_at = CASE WHEN ${outside}::boolean THEN now() END, updated_at = now()
        WHERE tenant_id = ${p.tenantId} AND id = ${p.conversationId}
        RETURNING *`;
    } else if (conv.due || p.contact) {
      // A contact left on an open request is always sent to the team.
      [row] = await tx<ConversationRow[]>`
        UPDATE conversations SET handoff_notified_at = now(), handoff_contact = COALESCE(${contact}, handoff_contact)
        WHERE tenant_id = ${p.tenantId} AND id = ${p.conversationId}
        RETURNING *`;
    }
    // The summary of the request before is not this one's; this one's is written below.
    if (conv.fresh || conv.released) await tx`DELETE FROM request_summaries WHERE conversation_id = ${conv.id}`;
    // A new wait (a new request, or back in the queue): with the limit, unless nobody of the team can answer now or a contact
    // is with the request (also one left before a hand-back, which the visitor is told of).
    let waiting: ConversationRow | null = null;
    let expires = wait?.handoff_expires_at ?? null;
    if (row && (conv.fresh || conv.released || from || p.contact)) {
      // Outside hours, nobody online, or with a contact left (the team gets back to the visitor): no limit on the wait.
      if (row.handoff_outside_at || away || row.handoff_contact) {
        expires = null;
        await endWait(tx, row.id);
      } else {
        expires = await startWait(tx, p.tenantId, row.id, handoffOf(p.assistant.handoff).waitMinutes!);
      }
      // With its group, which every open tab names (1.0.56).
      waiting = { ...row, handoff_expires_at: expires, team: group && { id: group.id, name: group.name } };
    }
    // The visitor's choice on a card with groups (1.0.55), with the group proposed on it, their change of it, or the group
    // the request went to by itself (1.0.56), with what showed it: logged for each new request.
    if (row && (from || assigned || ((conv.fresh || conv.released) && p.teamId !== undefined))) {
      await logTeamEvent(tx, {
        tenantId: p.tenantId,
        conversationId: p.conversationId,
        kind: assigned ? "assigned" : "chosen",
        team: group ? { id: group.id, name: group.name } : null,
        from: from ?? was ?? null,
        proposedTeamId: p.proposalId ? await proposedOn(tx, p.tenantId, p.proposalId) : null,
        messageId: p.proposalId ?? null,
        actor: { id: null, name: assigned?.by ?? "visitor" },
        note: assigned?.topic ?? null,
      });
    }
    // A row was written only when the team is to be notified.
    return { at: (row ?? conv).handoff_at, expires, notify: row ?? null, waiting, taken: false };
  });
  if (state === "none") return null;
  const { group, team, hours, status, outside } = d;
  const { assigned, from, stays } = d.to;
  const words = async (): Promise<CardWords> => ({ language: language.language, address: addressOf(p.assistant), sector: await cachedSector(sql, p.tenantId) });
  const offered = () => publicTeams(sql, p.tenantId, d.widgetId, auto!.groups);
  if (state === "ask") {
    const to = group && { id: group.id, name: group.name, open: team?.status.open ?? true };
    throw askFirst(askCard(await words(), await offered(), to, auto!.fit));
  }
  // A contact is never thanked for when it was not stored (a person joined meanwhile).
  if (p.contact && typeof state === "object" && state?.taken) throw handoffTaken();
  // The hours' fields, only when set (without them the result is as before 1.0.49).
  const opensAt = status?.opensAt ? status.opensAt.toISOString() : null;
  // A request to a group (1.0.55): its own page and contacts, in place of the assistant's, with every result (also while
  // someone of it can answer: shown when a wait for it ends at its limit); the visitor's side shows them when nobody can.
  const own = group ? contactsOfTeam(group) : null;
  const contacts = own ? { contacts: { phone: own.phone, email: own.email } } : {};
  const url = own?.url ?? p.assistant.handoff.url;
  // The group the request is with (1.0.56); where it went by itself, named before the text (in the line that comes before
  // one in another language, when there is one), and, there and after the visitor's change, the card to change it.
  const taken = typeof state === "object" && !!state?.taken;
  const change = (assigned || from) && !taken ? changeCard(await words(), await offered(), group) : undefined;
  const to = { ...(group && !taken ? { team: { id: group.id, name: group.name } } : {}), ...(change ? { change } : {}) };
  const named = <T extends { message: string; lead?: { text: string; lang: string } }>(shown: T): T => {
    if (!assigned || !to.team) return shown;
    const by = handledBy({ language: language.language, address: addressOf(p.assistant) }, to.team.name);
    return { ...shown, message: `${by} ${shown.message}`, ...(shown.lead ? { lead: { ...shown.lead, text: `${by} ${shown.lead.text}` } } : {}) };
  };
  if (state === "closed") {
    return {
      ...named(closedText(hours!, status!, language.language, language.found, now, addressOf(p.assistant))),
      url,
      ...contacts,
      ...to,
      requestedAt: now.toISOString(),
      expiresAt: null,
      available: false,
      recorded: false,
      opensAt,
    };
  }
  const availability = team ? { available: team.status.open || !!state?.taken, recorded: true, opensAt: state?.taken ? null : opensAt } : {};
  // Outside the hours, when replies start; within them while nobody is online, only that someone may come online. A
  // request to a group names it (1.0.56), with the group's hours.
  const address = addressOf(p.assistant);
  // Once: a group already named before the text is not named in it too.
  const inText = assigned && to.team ? undefined : group?.name;
  const soon = () => {
    const t = texts(language.language, address);
    return inText ? inTeamName(t.handoffTo.soon, inText) : t.handoffRecordedSoon;
  };
  const recorded = state?.taken
    ? null
    : from || (stays && group)
      ? // After the visitor's change (1.0.56), taken or not: where the request is now, as after a move by the team.
        team && !team.status.open
        ? movedText(hours!, team.status, language.language, now, address, group?.name)
        : ((m) => (group ? inTeamName(m.moved, group.name) : m.movedQueue))(texts(language.language, address).channel)
    : outside
      ? recordedText(hours!, status!, language.language, now, address, inText)
      : team && !team.status.open
        ? soon()
        : null;
  // Every open tab (and a reload) shows the wait and its limit.
  if (state?.waiting && deps.bus) {
    await deps.bus
      .appendConversation(state.waiting.id, "conversation.updated", { conversation: toConversation(state.waiting) })
      .catch((err: unknown) => deps.log.warn({ err }, "conversation event not stored"));
  }
  const result = (at: Date | null | undefined): HandoffResult => ({
    ...named(recorded ? { message: recorded, lang: language.language } : handoffShown(p.assistant, language, inText)),
    url,
    requestedAt: (at ?? new Date()).toISOString(),
    expiresAt: state?.expires ? state.expires.toISOString() : null,
    ...availability,
    ...contacts,
    ...to,
  });
  const open = state?.notify;
  if (!open) return result(state?.at);
  // The people who answer, on their computers (1.0.55), before the summary below is written; a group's administrators
  // too if nobody takes it in time.
  await queueOperatorAlert(sql, open, "request", deps.log, { entry: assignmentOf(open) });
  await queueEscalation(sql, open, deps.log);
  // Changed by the visitor: the request the webhook told of already.
  if (from) return result(open.handoff_at);

  // An answer cut short after it did something elsewhere (1.0.59): the team must know of it before they do it again.
  const messages = await sql<{ id: string; role: string; content: string; author_name: string | null; citations: { title: string; url: string | null }[]; created_at: Date; cut: ToolLogEntry[] | null }[]>`
    SELECT id, role, content, author_name, citations, created_at, CASE WHEN status <> 'complete' THEN tool_calls END AS cut FROM messages
    WHERE tenant_id = ${p.tenantId} AND conversation_id = ${p.conversationId} AND (status = 'complete' OR ${cutAfterSteps(sql)})
    ORDER BY created_at DESC, id DESC LIMIT 100`;
  messages.reverse();
  const transcript = messages.map((m) => ({
    id: m.id,
    role: m.role,
    // Not its unfinished words, which would read as an answer: the line that tells the visitor what it did.
    content: m.cut ? stepsLine(texts(language.language, addressOf(p.assistant)), m.cut) : m.content,
    sources: m.citations.map((c) => ({ title: c.title, url: c.url })),
    createdAt: m.created_at.toISOString(),
  }));
  // A paused widget sends nothing to a model: the team gets the request and the transcript, without a summary
  // (also when it is paused while the summary is written: no other model is tried after a failure).
  const paused = () => widgetPausedNow(sql, p.tenantId, open.widget_id);
  // Nor does a site with no model tokens left today, as for its answers; not known (the check failed): none is spent.
  const spent = async () => {
    const [w] = await sql<{ budget: number | null }[]>`SELECT daily_token_budget AS budget FROM widgets WHERE tenant_id = ${p.tenantId} AND id = ${open.widget_id}`;
    return tokensGone(sql, deps.models.dailyTokenBudget, { tenantId: p.tenantId, widgetId: open.widget_id, budget: w?.budget ?? null });
  };
  const models = deps.models.forTenant(p.tenantId);
  const aux = auxAlias(models, p.assistant.model_alias);
  // A webhook receives it in the visitor's language, as it always did; the console shows it in its own (1.0.60). One call
  // writes both; without a webhook only the console's is asked for.
  const consoleLanguage = defaultLanguage();
  const hooked = await webhookFor(sql, p.tenantId, "handoff.requested").catch(() => true);
  const written = (await paused()) || (await spent().catch(() => true)) ? null : await summarizeForHandoff(helperModels(models, p.assistant.model_alias, aux), {
    alias: aux,
    // The team's replies are masked like the visitor's messages.
    transcript: visitorTurns(p.assistant, messages.map((m) => ({ role: m.role, content: m.cut ? interruptedNote(m.cut) : m.content, author_name: m.author_name }))),
    reason: (open.handoff_reason ?? null) && forModel(p.assistant, open.handoff_reason!),
    language: hooked ? language.language : consoleLanguage,
    also: consoleLanguage,
    beforeFailover: async () => {
      if (await paused()) throw new Error("widget paused");
    },
  }).catch(() => null);
  const summary = written?.text ?? null;
  if (written?.also) await keepSummary(sql, open, summaryPoints(written.also), consoleLanguage).catch((err: unknown) => deps.log.warn({ err }, "request summary not kept"));

  await emitWebhook(sql, p.tenantId, "handoff.requested", {
    // The conversation's own, as its other webhooks and the Inbox: the site may have another assistant now.
    conversation: { id: p.conversationId, widgetId: open.widget_id, assistantId: open.assistant_id, title: open.title },
    subject: p.subject,
    trigger: p.trigger,
    // The open request's reason and time, also when the team is reminded of it.
    reason: open.handoff_reason ?? null,
    summary,
    pageContext: p.context ?? null,
    transcript,
    requestedAt: open.handoff_at!.toISOString(),
    // With operator hours (1.0.49): recorded outside them, and when the team is back.
    ...(status ? { outsideHours: !!open.handoff_outside_at, opensAt: open.handoff_outside_at ? opensAt : null } : {}),
    // The leave-a-contact form (1.0.49): how the team can reach the visitor; only when they left one.
    ...(open.handoff_contact ? { contact: open.handoff_contact } : {}),
  }).catch((err) => deps.log.warn({ err }, "handoff webhook enqueue failed"));
  return result(open.handoff_at);
}

/** Keeps the summary with the request it is about, unless the conversation was deleted or asked for a person anew meanwhile. */
async function keepSummary(sql: Sql, open: ConversationRow, points: string[], language: Language): Promise<void> {
  if (!points.length) return;
  await sql`
    INSERT INTO request_summaries (conversation_id, tenant_id, request_at, points, lang)
    SELECT id, tenant_id, handoff_at, ${points}::text[], ${language}::text FROM conversations
    WHERE tenant_id = ${open.tenant_id} AND id = ${open.id} AND date_trunc('milliseconds', handoff_at) = ${open.handoff_at!}
    ON CONFLICT (conversation_id) DO UPDATE SET request_at = excluded.request_at, points = excluded.points, lang = excluded.lang, created_at = now()`;
}

/**
 * The language of the visitor's latest messages (the newest that shows one), else of these locales (page, session,
 * widget); within the widget's answer languages when it lists them (spokenLanguage).
 */
async function conversationLanguage(sql: Tx, tenantId: string, conversationId: string, locales: (string | null | undefined)[]): Promise<VisitorLanguage> {
  const rows = await sql<{ content: string }[]>`
    SELECT content FROM messages WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND role = 'user'
    ORDER BY created_at DESC, id DESC LIMIT 3`;
  return spokenLanguage(await conversationAnswerLanguages(sql, tenantId, conversationId), rows.map((r) => r.content), locales);
}

/** A stored conversation's language: the visitor's latest messages, else the page of its latest answer, else the widget's default. */
export async function storedConversationLanguage(sql: Tx, conv: Pick<ConversationRow, "tenant_id" | "id" | "widget_id">): Promise<VisitorLanguage> {
  const [where] = await sql<{ locale: string | null; default_locale: string | null }[]>`
    SELECT (SELECT r.context->>'locale' FROM runs r WHERE r.conversation_id = ${conv.id} ORDER BY r.created_at DESC LIMIT 1) AS locale,
      (SELECT default_locale FROM widgets WHERE id = ${conv.widget_id}) AS default_locale`;
  return conversationLanguage(sql, conv.tenant_id, conv.id, [where?.locale, where?.default_locale]);
}

/** Second words of compound first names («Maria Grazia», «Anna Maria», «Juan Carlos»), lower case. */
const SECOND_NAMES = new Set([
  "maria", "grazia", "luisa", "teresa", "rosa", "pia", "rita", "paola", "elena", "chiara", "giovanna", "cristina", "vittoria",
  "luca", "paolo", "luigi", "carlo", "angelo", "antonio", "giuseppe", "francesco", "alberto", "andrea", "giorgio", "domenico", "michele",
  "carlos", "luis", "josé",
]);
/** First words that are hardly ever a name by themselves: «Gian Luca», «Pier Paolo». */
const NAME_PREFIXES = new Set(["gian", "pier"]);

/** A word in capitals, as Italian records write a surname before the first name («ROSSI», «D'ANGELO»). */
const CAPITALS = /^\p{Lu}[\p{Lu}'’-]*\p{Lu}$/u;

/**
 * A person's first name (1.0.51), never an e-mail address: the first word, or the first two of a compound name
 * («Maria Grazia Rossi», «Gian Luca Bianchi»). Two words are taken only where a surname still follows, or after «Gian» or
 * «Pier», so «Carla Rosa» stays «Carla». A surname first in capitals and the rest not («ROSSI Maria Grazia», «DE LUCA
 * Gian Marco») is passed over: the first name follows it. The person sees it before visitors do and can set their own.
 */
export function firstName(name: string | null | undefined): string | null {
  const words = name?.trim().split(/\s+/) ?? [];
  const start = words.findIndex((w) => !CAPITALS.test(w));
  const after = start > 0 && words.slice(start).every((w) => !CAPITALS.test(w)) ? givenName(words.slice(start), true) : null;
  return after ?? givenName(words, false);
}

/** The first one or two of `words` (see firstName); `surnameBefore`: the surname came before them. */
function givenName([first, second, ...rest]: string[], surnameBefore: boolean): string | null {
  if (!first || first.includes("@")) return null;
  if (!second || second.includes("@")) return first;
  const known = SECOND_NAMES.has(second.toLowerCase());
  const prefix = NAME_PREFIXES.has(first.toLowerCase());
  return ((rest.length > 0 || surnameBefore) && (known || prefix)) || (prefix && known) ? `${first} ${second}` : first;
}

/**
 * The name visitors see for a console user (1.0.51): the one they set in My account, else their first name. Never
 * their whole account name unless they chose it, never their e-mail address; null without either.
 */
export const visitorNameOf = (u: { public_name: string | null; name: string | null }): string | null => u.public_name?.trim() || firstName(u.name);

/**
 * The operator's own name for visitors: the one sent with the request, else a console user's name for visitors
 * (visitorNameOf, read now: it follows them to every device). API keys have none (their label is never shown).
 */
export async function ownName(sql: Tx, requested: string | null | undefined, actor: Pick<Actor, "type" | "id" | "tenantId">): Promise<string | null> {
  if (requested?.trim()) return requested.trim();
  if (actor.type !== "user") return null;
  const [u] = await sql<{ public_name: string | null; name: string | null }[]>`
    SELECT public_name, name FROM console_users WHERE tenant_id = ${actor.tenantId} AND id = ${actor.id}`;
  return u ? visitorNameOf(u) : null;
}

/**
 * The name visitors see for a person on the team, and whether it is their own (`own`): theirs (ownName), else the
 * assistant's team name (its version in the language the visitor writes in, else the main one), else the default in
 * the visitor's language.
 */
export async function operatorName(
  sql: Tx,
  conv: Pick<ConversationRow, "tenant_id" | "id" | "widget_id" | "assistant_id">,
  actor: Pick<Actor, "type" | "id" | "tenantId">,
  requested?: string | null,
): Promise<{ name: string; own: boolean }> {
  const own = await ownName(sql, requested, actor);
  if (own) return { name: own, own: true };
  const assistant = await getAssistant(sql, conv.tenant_id, conv.assistant_id);
  const visitor = await storedConversationLanguage(sql, conv);
  return { name: (assistant && ownVersion(assistant, "teamName", visitor)) || assistant?.handoff.agentName?.trim() || texts(visitor.language).teamName, own: false };
}

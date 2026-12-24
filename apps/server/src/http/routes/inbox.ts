/**
 * Live agent inbox: people on the team take over handed-off conversations.
 *
 * Taking over switches the conversation to `human` mode: the AI stops
 * answering, the visitor's messages are stored and forwarded (conversation
 * events and the `message.received` webhook), and replies written here reach
 * the widget in real time. Handing back returns the conversation to the AI.
 *
 * The same endpoints serve helpdesk bridges: an API key can take over and
 * reply with a display name, so a ticketing system can carry the chat.
 * Visitors never see an API key's label (see operatorName).
 */
import type { Context, Hono } from "hono";
import { AdminConversation, AgentDraft, AgentReplyRequest, AssignRequest, Colleague, DraftQuery, ErrorCode, Message, ReleaseRequest, TeamEvent, TransferInput, type Conversation, type ConversationEvent } from "@m-ai-a/protocol";
import { z } from "zod";
import { can, type Actor } from "../../auth/permissions.js";
import type { Sql } from "../../db/pool.js";
import { adminGetConversation, ANSWER, assignmentOf, channelProvider, getAssistant, handoffEnded, insertMessage, mentionedColumn, requestColumns, teamColumn, threadOfSubject, toAdminConversation, toConversation, toMessage, VISITOR_WAITING, WAIT_KEPT, waitExpiry, type ConversationRow, type RequestColumns } from "../../db/store.js";
import { endWait } from "../../runs/handoffWaits.js";
import type { StoredConversationEvent } from "../../runs/events.js";
import { draftReply, DraftUnavailable } from "../../runs/draft.js";
import { movedAway, operatorName } from "../../runs/handoff.js";
import { eventCursor, lateEvents, newestEventId } from "../../inbox/eventCursor.js";
import { greetingFor } from "../../inbox/greeting.js";
import { heldTeam, logTeamEvent, teamEvents, type TeamRow } from "../../inbox/teams.js";
import { queueOperatorAlert } from "../../inbox/alerts.js";
import { colleaguesFor } from "../../inbox/colleagues.js";
import { eligibleUsers } from "../../inbox/eligible.js";
import { queueEscalation, queueUnopened } from "../../inbox/escalation.js";
import { preferredLanguage } from "../../i18n/messages.js";
import { ApiError, badRequest, conflictBecause, notFound } from "../../lib/errors.js";
import { streamIds } from "../../lib/streamIds.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { eventStream } from "../eventStream.js";
import { streamAccess, writeGate } from "../streamAccess.js";

const COUNT = "(SELECT count(*) FROM messages m WHERE m.conversation_id = conversations.id) AS message_count, " +
  "(SELECT cc.provider FROM channel_connections cc WHERE cc.widget_id = conversations.widget_id) AS channel_provider";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/**
 * The API key handling the conversation, only when the current take-over stored it: older releases
 * take over and hand back without clearing the key id, but they change assigned_at.
 */
export function assigneeKeyId(conv: Pick<ConversationRow, "assignee_key_id" | "assignee_key_at" | "assigned_at">): string | null {
  const at = conv.assignee_key_at;
  const assigned = conv.assigned_at;
  return conv.assignee_key_id && at && assigned && at.getTime() === assigned.getTime() ? conv.assignee_key_id : null;
}

/**
 * Whether `actor`, answering as `name`, is the one handling the conversation: a console user or an API
 * key by id, whatever name it shows (one key is one handler; a helpdesk bridge may change the name).
 * Take-overs stored by older releases have no key id: there the name decides, or the key's own label stored then.
 */
export function handledBy(conv: ConversationRow, actor: Pick<Actor, "type" | "id" | "name">, name: string): boolean {
  if (actor.type === "user") return conv.assignee_id === actor.id;
  if (conv.assignee_id !== null) return false;
  const keyId = assigneeKeyId(conv);
  if (keyId) return keyId === actor.id;
  return conv.assignee_name === name || conv.assignee_name === actor.name;
}

/**
 * The name an API key handling the conversation shows (by id): kept when no new name is sent. A console user's is
 * always the one of their account (operatorName, 1.0.51), so a name they change shows from their next message.
 */
function ownStoredName(conv: ConversationRow, actor: Pick<Actor, "type" | "id">): string | null {
  if (conv.mode !== "human" || actor.type === "user") return null;
  return conv.assignee_id === null && assigneeKeyId(conv) === actor.id ? conv.assignee_name : null;
}

/**
 * Who closes a request, as the team knows them (1.0.55, «Resolved by»): a person by their name in the console (their
 * e-mail address when they have none); a key by the name it handled the request under, else its own name.
 */
async function resolverName(tx: Tx, conv: ConversationRow, actor: Actor): Promise<string | null> {
  if (actor.type === "user") {
    const [u] = await tx<{ name: string | null; email: string }[]>`SELECT name, email FROM console_users WHERE tenant_id = ${conv.tenant_id} AND id = ${actor.id}`;
    return u ? u.name?.trim() || u.email : null;
  }
  const stored = ownStoredName(conv, actor);
  if (stored) return stored;
  const [k] = await tx<{ name: string }[]>`SELECT name FROM admin_keys WHERE tenant_id = ${conv.tenant_id} AND id = ${actor.id}`;
  return k?.name?.trim() || null;
}

/**
 * An open conversation followed from the inbox (events): the stream ends after a minute and the console opens it
 * again, so a sign-out, a role or sites changed, or a deleted conversation stop it within a minute. Events are read
 * from the table when the conversation's notice is heard, and every few seconds in case one was missed.
 */
const FOLLOW_MAX_MS = 60_000;
const FOLLOW_KEEPALIVE_MS = 15_000;
const FOLLOW_CHECK_MS = 4_000;
/** How many of all conversations' latest events a new stream checks for one written earlier and seen later. */
const FOLLOW_LOOKBACK = 200;
/** Open streams per console user or API key at once (tabs left open add up); more answer 429. */
const FOLLOWS_PER_ACTOR = 24;

const busy = (conv: ConversationRow) =>
  conflictBecause(`${conv.assignee_name ?? "someone else"} is already handling this conversation`, "already_handled", { assignee: conv.assignee_name });

export function inboxRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin: inbox";

  /**
   * Run `fn` on the conversation with its row locked, so take-overs, replies and hand-backs of one
   * conversation happen one at a time, each on the state the one before left.
   */
  async function locked<T>(c: Context<AppEnv>, fn: (tx: Tx, conv: ConversationRow) => Promise<T>): Promise<T> {
    return sql.begin(async (tx) => {
      const [conv] = await tx<ConversationRow[]>`SELECT * FROM conversations WHERE tenant_id = ${c.get("tenantId")} AND id = ${param(c, "id")} FOR UPDATE`;
      if (!conv) throw notFound("conversation");
      return fn(tx, conv);
    });
  }

  /** What a route that changed the request answers: as changed, with what the team sees of it (its number is given after the change). */
  async function shown(c: Context<AppEnv>, row: ConversationRow, contact = can(c.get("actor"), "conversations:reply")): Promise<AdminConversation> {
    const actor = c.get("actor");
    const [more] = await sql<RequestColumns[]>`
      SELECT ${sql.unsafe(requestColumns("c"))}, ${sql.unsafe(teamColumn("c"))}, ${mentionedColumn(sql, actor.type === "user" ? actor.id : null)} FROM conversations c WHERE c.tenant_id = ${row.tenant_id} AND c.id = ${row.id}`;
    return toAdminConversation({ ...row, ...more }, contact);
  }

  /** Whoever had the request and no longer has it is told, unless they did it themselves. */
  async function tellWhoHadIt(before: ConversationRow, row: ConversationRow, actor: Actor): Promise<void> {
    if (before.mode !== "human" || !before.assignee_id || before.assignee_id === row.assignee_id || before.assignee_id === actor.id) return;
    await queueOperatorAlert(sql, row, "taken", s.log, { to: before.assignee_id });
  }

  /** Stop any AI answer in progress (here, or on another instance via its heartbeat). */
  async function stopRuns(conversationId: string): Promise<void> {
    const active = await sql<{ id: string }[]>`SELECT id FROM runs WHERE conversation_id = ${conversationId} AND status IN ('queued', 'running')`;
    for (const r of active) {
      if (!s.executor.cancelLocal(r.id)) await sql`UPDATE runs SET status = 'cancelled' WHERE id = ${r.id} AND status IN ('queued', 'running')`;
    }
  }

  async function announce(row: ConversationRow): Promise<void> {
    await s.bus.appendConversation(row.id, "conversation.updated", { conversation: toConversation(row) });
  }

  /**
   * Tells the visitor that their request moved to `team`, and while nobody of it can answer, what movedAway reads, which
   * takes a moment: only while the request is still as the move left it, with its row held, so that whatever changes it
   * next is told after this. Changed meanwhile, it was told already, or is about to be. The move's own moment counts too:
   * another one after it may leave who handles the request as it was.
   */
  async function announceMove(row: ConversationRow, team: TeamRow | null): Promise<void> {
    const moved = await movedAway(sql, row, team);
    const [now] = await sql<ConversationRow[]>`SELECT * FROM conversations WHERE tenant_id = ${row.tenant_id} AND id = ${row.id}`;
    const conversation = toConversation({ ...row, ...now });
    if (moved && conversation.handoffTransfer) Object.assign(conversation.handoffTransfer, moved);
    const still = sql`assignment_rev = ${row.assignment_rev!} AND date_trunc('milliseconds', handoff_transferred_at) = ${row.handoff_transferred_at!}`;
    await s.bus.appendConversation(row.id, "conversation.updated", { conversation }, still);
  }

  /** Take over the locked conversation (409 when someone else handles it, unless `force`). */
  async function takeOver(tx: Tx, actor: Actor, conv: ConversationRow, name: string, force: boolean): Promise<ConversationRow> {
    if (conv.mode === "human" && !force && !handledBy(conv, actor, name)) throw busy(conv);
    const userId = actor.type === "user" ? actor.id : null;
    const keyId = actor.type === "api_key" ? actor.id : null;
    // Ended, and nobody asked again: until when nothing is owed, for since when the visitor waits (waitsSince). Closed: until
    // then; handed back or out of time: until the last answer since, and without one the visitor waits still.
    const ended = handoffEnded(conv);
    if (ended) {
      const settled =
        ended === "resolved" || ended === "cancelled"
          ? tx`c.handoff_resolved_at`
          : tx`(SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = c.id AND m.created_at > coalesce(c.handoff_resolved_at, c.handoff_released_at)
              AND ${tx.unsafe(ANSWER)})`;
      await tx`UPDATE request_numbers n SET closed_at = GREATEST(n.closed_at, ${settled}) FROM conversations c WHERE c.id = ${conv.id} AND n.conversation_id = c.id`;
    }
    const [row] = await tx<ConversationRow[]>`
      UPDATE conversations SET mode = 'human', assignee_id = ${userId}, assignee_key_id = ${keyId}, assigned_at = now(), assignment_rev = assignment_rev + 1,
        assignee_key_at = CASE WHEN ${keyId}::text IS NULL THEN NULL ELSE now() END, assignee_name = ${name},
        handoff_at = coalesce(handoff_at, now()), handoff_resolved_at = NULL, handoff_resolved_by = NULL, handoff_released_at = NULL,
        handoff_wait_ended_at = CASE WHEN ${tx.unsafe(VISITOR_WAITING)} THEN now() ELSE handoff_wait_ended_at END
      WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} RETURNING *, ${tx.unsafe(COUNT)}`;
    // Joined before the limit: the wait ends here, so it cannot end at the limit as well.
    await endWait(tx, conv.id);
    return row!;
  }

  /** After a take-over committed: stop the AI and tell the widget when something it shows changed. */
  async function afterTakeOver(before: ConversationRow, row: ConversationRow): Promise<void> {
    await stopRuns(row.id);
    if (before.mode !== "human" || before.assignee_name !== row.assignee_name) await announce(row);
  }

  // Registered after /v1/admin/conversations/export so that path keeps working.
  route(app, { method: "get", path: "/v1/admin/conversations/{id}", tag: A, summary: "Get a conversation (handoff state, assignee)", auth: "admin", response: { status: 200, schema: AdminConversation } },
    async (c) => {
      const [row] = await sql<(ConversationRow & { message_count: string })[]>`
        SELECT c.*, (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count, ${waitExpiry(sql, "c")}, ${channelProvider(sql, "c")}
        FROM conversations c WHERE c.tenant_id = ${c.get("tenantId")} AND c.id = ${param(c, "id")}`;
      if (!row) throw notFound("conversation");
      return c.json(await shown(c, row));
    });

  const follows = new Map<string, number>();
  const ids = streamIds(s.cfg.SECRET_KEY, s.cfg.SECRET_KEY_PREVIOUS);
  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/events", tag: A, summary: "Follow a conversation (Server-Sent Events)",
      description:
        "What the widget's own stream carries, for the inbox: messages written outside an answer of the assistant (the visitor's, the team's) and " +
        "changes of the conversation (`conversation.updated`: taken over, handed back, resolved, the wait ended). Each frame has `id: <position>` " +
        "(opaque), `event: <type>` and `data: <ConversationEvent JSON>`; the first line, `: ready`, carries the position it starts from. Reconnect " +
        "with Last-Event-ID set to the last position read to go on from there; without it the stream starts with new events only. An event " +
        "written earlier but seen later comes after newer ones: keep each event once, by `data.id`. The assistant's answers are not on it " +
        "(read the messages). The server closes the stream after a minute; reconnect to continue. 429 with more than 24 open at once for one person or key.",
      auth: "admin", response: { status: 200, description: "text/event-stream of ConversationEvent", contentType: "text/event-stream" },
    },
    async (c) => {
      const conv = await adminGetConversation(sql, c.get("tenantId"), param(c, "id"));
      if (!conv) throw notFound("conversation");
      const actor = c.get("actor");
      const stillServed = streamAccess(c, s);
      const who = `${actor.type}:${actor.id}`;
      if ((follows.get(who) ?? 0) >= FOLLOWS_PER_ACTOR) throw new ApiError(ErrorCode.RateLimited, "too many open conversation streams; close another tab or try again shortly", undefined, 5);
      follows.set(who, (follows.get(who) ?? 0) + 1);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        const n = (follows.get(who) ?? 1) - 1;
        if (n > 0) follows.set(who, n);
        else follows.delete(who);
      };
      try {
        // A position this stream wrote for the organization (streamIds.ts); never past the conversation's newest event (a
        // database restored from before it would leave the stream silent).
        const after = ids.read(conv.tenant_id, c.req.header("last-event-id"));
        const newest = await s.bus.lastConversationEventId(conv.id);
        let last = after !== null ? Math.min(after, newest) : newest;
        // How far all events are visible (eventCursor.ts), of every conversation: from a little before the newest at the
        // start. This conversation's events up to there are read at once; one written earlier and seen later is waited for.
        let seen = Math.max(last, (await newestEventId(sql)) - FOLLOW_LOOKBACK);
        const settled = eventCursor(sql);
        const late = lateEvents();
        c.header("Cache-Control", "no-store");
        c.header("X-Accel-Buffering", "no");
        return eventStream(c, FOLLOW_MAX_MS, async (stream) => {
          let wake: (() => void) | null = null;
          let dirty = false;
          const unsubscribe = s.bus.onConversation(conv.id, () => {
            dirty = true;
            wake?.();
          });
          let closed = false;
          stream.onAbort(() => {
            closed = true;
            wake?.();
          });
          const started = Date.now();
          const may = writeGate(stillServed, started + FOLLOW_MAX_MS);
          let lastWrite = Date.now();
          let held = false;
          try {
            await stream.write(`: ready\nid: ${ids.position(conv.tenant_id, last)}\n\n`);
            while (!closed && Date.now() - started < FOLLOW_MAX_MS) {
              dirty = false;
              const { upTo, held: wait, more, skipped } = await settled(seen, await newestEventId(sql));
              held = wait;
              late.add(skipped);
              // Written earlier, seen after the cursor went past it: sent now, out of order (the console keeps each id once).
              const lateIds = late.ids(last);
              const shown = lateIds.length
                ? await sql<{ id: string; conversation_id: string; type: string; data: unknown; created_at: Date }[]>`
                    SELECT id, conversation_id, type, data, created_at FROM conversation_events WHERE id = ANY(${lateIds}) ORDER BY id`
                : [];
              shown.forEach((r) => late.found(Number(r.id)));
              const lateOnes = shown
                .filter((r) => r.conversation_id === conv.id)
                .map((r) => ({ id: Number(r.id), conversationId: conv.id, type: r.type, data: r.data, ts: r.created_at.toISOString() }) as StoredConversationEvent);
              const events = [...lateOnes, ...(upTo > last ? (await s.bus.conversationSince(conv.id, last)).filter((e) => e.id <= upTo) : [])];
              // Signed out, or the role or the sites changed meanwhile: nothing more, and the stream ends (streamAccess.ts),
              // also between two events of a batch when a write waited for a slow connection.
              if (events.length > 0 && !(await may(true))) break;
              let ended = false;
              for (const e of events) {
                if (!(await may())) {
                  ended = true;
                  break;
                }
                // Seen late, the position stays where the stream is.
                last = Math.max(last, e.id);
                const sent: ConversationEvent & { id: string } = { ...e, id: ids.event(conv.tenant_id, e.id) };
                await stream.writeSSE({ id: ids.position(conv.tenant_id, last), event: e.type, data: JSON.stringify(sent) });
                late.found(e.id);
                lastWrite = Date.now();
              }
              if (ended) break;
              seen = Math.max(seen, upTo);
              // A full page, or more events to check: read on at once.
              if (events.length === 200 || more) continue;
              if (Date.now() - lastWrite >= FOLLOW_KEEPALIVE_MS) {
                await stream.write(": keepalive\n\n");
                lastWrite = Date.now();
              }
              if (dirty || closed) continue;
              await new Promise<void>((resolve) => {
                const t = setTimeout(resolve, Math.min(held ? 250 : FOLLOW_CHECK_MS, Math.max(0, FOLLOW_MAX_MS - (Date.now() - started))));
                wake = () => {
                  clearTimeout(t);
                  resolve();
                };
              });
              wake = null;
            }
          } finally {
            unsubscribe();
            release();
          }
        });
      } catch (err) {
        release();
        throw err;
      }
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/assign", tag: A, summary: "Take over a conversation",
      description:
        "Switches it to `human` mode: the AI stops answering and the visitor sees that a person joined. A person who was not handling it " +
        "yet also greets the visitor by themselves (1.0.51), with the organization's take-over greeting (`/saved-replies/greeting`), unless it is off. " +
        "1.0.59: with `force`, the colleague who was handling it is alerted that it is no longer theirs. " +
        "Not on a channel (1.0.52): there the person reads «<name> joined the conversation» from the channel itself.",
      auth: "admin", body: AssignRequest, response: { status: 200, schema: AdminConversation },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      const { before, row, greeting } = await locked(c, async (tx, conv) => {
        const { name, own } = await operatorName(tx, conv, actor, body.displayName ?? ownStoredName(conv, actor));
        const fresh = !(conv.mode === "human" && handledBy(conv, actor, name));
        // Whoever already wrote to the visitor (a greeting, a reply) does not say hello again, also after handing the
        // request back and taking it once more under another name. Rows from before 1.0.51 carry only the name.
        const known = fresh && (await tx`
          SELECT 1 FROM messages m LEFT JOIN message_authors a ON a.message_id = m.id
          WHERE m.conversation_id = ${conv.id} AND m.role = 'assistant'
            AND (a.author_id = ${actor.id} OR (a.message_id IS NULL AND m.author_name = ${name})) LIMIT 1`).length > 0;
        const row = await takeOver(tx, actor, conv, name, body.force);
        // A new person on the conversation says hello as themselves (never under the team's name: "I'm Operator"
        // says nothing); taking it over again changes nothing for the visitor. A person on a channel reads the channel's
        // own line instead, which goes out only with a reply when their reply window is closed: no second hello.
        const text = fresh && own && !known && !threadOfSubject(conv.subject_id) ? await greetingFor(tx, row, name) : null;
        const greeting = text ? await insertMessage(tx, { tenantId: conv.tenant_id, conversationId: conv.id, role: "assistant", content: text, status: "complete", authorName: name, authorId: actor.id }) : null;
        // No answer yet: the visitor still waits for one (unansweredSince).
        if (greeting) await tx`INSERT INTO takeover_greetings (message_id, tenant_id, conversation_id) VALUES (${greeting.id}, ${conv.tenant_id}, ${conv.id})`;
        return { before: conv, row, greeting };
      });
      await afterTakeOver(before, row);
      await tellWhoHadIt(before, row, actor);
      if (greeting) await s.bus.appendConversation(row.id, "message.created", { message: toMessage(greeting) });
      return c.json(await shown(c, row));
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/reply", tag: A, summary: "Reply to the visitor as a person",
      description:
        "Takes the conversation over first if nobody is handling it. 409 (`details.reason: already_handled`) when someone else is: " +
        "take it over first (assign with `force: true`). On a website the reply reaches the widget immediately. On a channel it is " +
        "sent to the person's messaging app; where the provider has a reply window (WhatsApp: 24 hours after the person's last message) " +
        "and it is closed, the reply waits for the person to write again: GET /v1/admin/conversations/{id}/channel shows its state.",
      auth: "admin", body: AgentReplyRequest, response: { status: 201, schema: Message },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      // Decided and stored on the locked row: a reply never lands after a hand-back it did not see.
      const { before, row, msg } = await locked(c, async (tx, conv) => {
        // A key's own label stored as the name by older releases: taken over again under the right name.
        const bridged = conv.mode === "human" && conv.assignee_id === null && conv.assignee_name !== null;
        const label = bridged && actor.type === "api_key" && !assigneeKeyId(conv) && conv.assignee_name === actor.name;
        // Without a displayName a key handling it (by id) keeps the stored name; a person answers under the name of their account. Take-overs stored by
        // older releases have no key id: there every key, the one that took over too, must send the same
        // displayName, else 409.
        const { name } = await operatorName(tx, conv, actor, body.displayName ?? ownStoredName(conv, actor));
        let row = conv;
        if (conv.mode !== "human" || label) row = await takeOver(tx, actor, conv, name, label);
        else if (!handledBy(conv, actor, name)) throw busy(conv);
        else if (conv.assignee_name !== name) {
          // The same handler under another name: visitors see the new one from now on.
          const [renamed] = await tx<ConversationRow[]>`UPDATE conversations SET assignee_name = ${name} WHERE id = ${conv.id} RETURNING *, ${tx.unsafe(COUNT)}`;
          row = renamed!;
        }
        const msg = await insertMessage(tx, { tenantId: conv.tenant_id, conversationId: conv.id, role: "assistant", content: body.content, status: "complete", authorName: name, authorId: actor.id });
        await tx`UPDATE conversations SET updated_at = now() WHERE id = ${conv.id}`;
        return { before: conv, row, msg };
      });
      if (row !== before) await afterTakeOver(before, row);
      const message = toMessage(msg);
      await s.bus.appendConversation(row.id, "message.created", { message });
      return c.json(message, 201);
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/draft", tag: A, summary: "Draft a reply with AI",
      description:
        "Writes a reply to the visitor's latest message from the conversation and the assistant's knowledge (searched with the visitor's access), " +
        "for a person to edit and send with `/reply`. Nothing is sent or stored, and the conversation is not taken over. `toFill` lists the parts in square brackets " +
        "still to fill in. 409 without a language model, without a visitor message, or (`no_new_visitor_message`) when the team wrote last, unless `followUp=true`.",
      auth: "admin", query: DraftQuery, response: { status: 200, schema: AgentDraft },
    },
    async (c, { query }) => {
      const conv = await adminGetConversation(sql, c.get("tenantId"), param(c, "id"));
      if (!conv) throw notFound("conversation");
      const assistant = await getAssistant(sql, conv.tenant_id, conv.assistant_id);
      if (!assistant) throw notFound("assistant");
      try {
        const operatorLocale = preferredLanguage(c.req.header("accept-language"));
        return c.json(await draftReply({ sql, models: s.models, log: s.log }, { conversation: conv, assistant, signal: c.req.raw.signal, operatorLocale, followUp: query.followUp === "true" }));
      } catch (err) {
        if (err instanceof DraftUnavailable) throw err.modelFailed ? new ApiError(ErrorCode.ModelUnavailable, err.message) : conflictBecause(err.message, err.reason);
        throw err;
      }
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/release", tag: A, summary: "Hand the conversation back to the assistant",
      description:
        "With `resolve: true` (default) the handoff leaves the inbox; with false it goes back to the waiting queue. " +
        "Either way the widget stops waiting and tells the visitor (`handoffEnded` on the conversation). " +
        "1.0.55: with `ifAssignment` (the conversation's `assignment` as read) it changes only a conversation still handled as the caller saw it; " +
        "otherwise 409, `already_handled` with who handles it now when someone else does, else `request_changed`. Without it, a release with an " +
        "admin key changes the conversation as before 1.0.55; one from a console session is refused with 409 `refresh` (a console page from " +
        "before 1.0.55 left open across the upgrade: it is reloaded first).",
      auth: "admin", body: ReleaseRequest, response: { status: 200, schema: AdminConversation },
    },
    async (c, { body }) => {
      const { conv, row } = await locked(c, async (tx, conv) => {
        // A console sends what it read; a page older than 1.0.55 does not, and would close a request someone took meanwhile.
        if (body.ifAssignment === undefined && c.get("consoleToken")) throw conflictBecause("this page is out of date: reload it, then try again", "refresh");
        // Checked under the row's lock: taken over (by a colleague, a key, or forced), handed back, closed or asked for
        // again since the caller read it: left as it is, and said who handles it now when someone else does.
        if (body.ifAssignment !== undefined && assignmentOf(conv) !== body.ifAssignment) {
          const actor = c.get("actor");
          const mine = actor.type === "user" ? conv.assignee_id === actor.id : assigneeKeyId(conv) === actor.id;
          if (conv.mode === "human" && !mine) throw busy(conv);
          throw conflictBecause("this request changed meanwhile: it was left as it is", "request_changed");
        }
        const by = body.resolve ? await resolverName(tx, conv, c.get("actor")) : null;
        const [row] = await tx<ConversationRow[]>`
          UPDATE conversations SET mode = 'assistant', assignee_id = NULL, assignee_key_id = NULL, assignee_key_at = NULL, assignee_name = NULL, assigned_at = NULL,
            handoff_resolved_at = ${body.resolve ? tx`now()` : null}, handoff_resolved_by = ${by}, handoff_released_at = ${body.resolve ? null : tx`now()`},
            handoff_wait_ended_at = CASE WHEN ${tx.unsafe(VISITOR_WAITING)} THEN now() ELSE handoff_wait_ended_at END
          WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} RETURNING *, ${tx.unsafe(COUNT)}`;
        // The visitor no longer waits (closed, or handed back): no limit runs on.
        await endWait(tx, conv.id);
        return { conv, row };
      });
      // Also when nobody had joined: the visitor is no longer waiting.
      if (conv.mode === "human" || handoffEnded(conv) !== handoffEnded(row!)) await announce(row!);
      // Handed back to the Inbox's waiting list for someone else to take: those who may answer it are told, but whoever handed it back.
      if (!body.resolve && conv.mode === "human" && row!.handoff_at) {
        await queueOperatorAlert(sql, row!, "request", s.log, { entry: assignmentOf(row!), except: c.get("actor").id });
      }
      await tellWhoHadIt(conv, row!, c.get("actor"));
      return c.json(await shown(c, row!, true));
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/transfer", tag: A, summary: "Move a request to another group, or pass it to a colleague",
      description:
        "1.0.59: with `userId` in place of `teamId` the request passes to that colleague: it is theirs at once, in the group it is in, with the note in its history; " +
        "the visitor reads that they answer now, they are alerted, and so is whoever had it. Not opened within the reminder time, whoever passed it and those who may " +
        "answer it are alerted (`passed.opened`). 400 `person_cannot_answer` for somebody who may not answer on its site, `same_person` for who has it already and for the caller (`/assign`). " +
        "The note's length is recorded in the audit log, never its text. " +
        "1.0.55. The open request (waiting, or handled by a person) goes to group `teamId` (null: the general queue) with an optional note, kept in its " +
        "history (`/teams`) for the next group to read. It waits in that group's queue without a limit (a person handling it leaves it; a limit set " +
        "before no longer ends it), and the visitor reads that it moved (`handoffTransfer` on the conversation; on the move's event, while nobody of the new group can answer, " +
        "also `available` false, `opensAt`, `url`, `contacts` and, 1.0.56, the line that says so, `message`, in the conversation's language `lang`), not that it was handed back. 409 `not_open` without an open request, " +
        "400 `same_team` to the group it is in, 404 for a group that is not there; with `ifHandledBy`, 409 `already_handled` when someone else handles it now; " +
        "with `fromTeamId`, 409 `changed` (with `team`, where it is now) when someone moved it since. Both are checked under the row's lock.",
      auth: "admin", body: TransferInput, response: { status: 200, schema: AdminConversation },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      const by = { id: actor.type === "user" ? actor.id : null, name: actor.name ?? actor.email ?? actor.id };
      const note = body.note?.trim() || null;
      const { conv, row, team, passed } = await locked(c, async (tx, conv) => {
        // Checked under the row's lock, as release does: a colleague took it since the caller looked.
        if (body.ifHandledBy !== undefined && conv.mode === "human" && (conv.assignee_id ?? "") !== body.ifHandledBy) throw busy(conv);
        // Moved by a colleague since the caller looked: their move stands; the caller reads where it is now.
        if (body.fromTeamId !== undefined && (conv.team_id ?? null) !== body.fromTeamId) {
          const [now] = conv.team_id ? await tx<{ id: string; name: string }[]>`SELECT id, name FROM teams WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.team_id}` : [];
          throw conflictBecause("the request was moved since it was read: read it again", "changed", { team: now ?? null });
        }
        const taken = conv.mode === "human";
        const waiting = (await tx`SELECT 1 FROM conversations WHERE id = ${conv.id} AND ${tx.unsafe(VISITOR_WAITING)}`).length > 0;
        if (!taken && !waiting) throw conflictBecause("this conversation has no open request to move", "not_open");
        if (body.userId !== undefined) {
          return { conv, row: await passTo(tx, conv, body.userId, by, note), team: null, passed: true };
        }
        const teamId = body.teamId ?? null;
        if ((conv.team_id ?? null) === teamId) throw badRequest("the request is already in this group", { reason: "same_team" });
        // Held until the move is written: a group deleted meanwhile is not there (404), never a server error.
        const team = teamId ? await heldTeam(tx, conv.tenant_id, teamId) : null;
        if (teamId && !team) throw notFound("team");
        const [from] = conv.team_id ? await tx<{ id: string; name: string }[]>`SELECT id, name FROM teams WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.team_id}` : [];
        // Handled by a person: it leaves them and waits again, from now, in the new group's queue (its place by the request's time).
        // Either way it is no longer as a page read before the move shows it: a close from there is refused (assignmentOf).
        if (taken) await tx`UPDATE request_numbers n SET ${tx.unsafe(WAIT_KEPT)} FROM conversations c WHERE c.id = ${conv.id} AND n.conversation_id = c.id`;
        const [row] = taken
          ? await tx<ConversationRow[]>`
              UPDATE conversations SET team_id = ${team?.id ?? null}, mode = 'assistant', assignee_id = NULL, assignee_key_id = NULL, assignee_key_at = NULL,
                assignee_name = NULL, assigned_at = NULL, handoff_transferred_at = now(), handoff_asked_at = now(), handoff_notified_at = now(),
                handoff_wait_ended_at = NULL, assignment_rev = assignment_rev + 1, updated_at = now()
              WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} RETURNING *, ${tx.unsafe(COUNT)}, ${tx.unsafe(teamColumn("conversations"))}`
          : await tx<ConversationRow[]>`
              UPDATE conversations SET team_id = ${team?.id ?? null}, handoff_transferred_at = now(), handoff_notified_at = now(), assignment_rev = assignment_rev + 1, updated_at = now()
              WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} RETURNING *, ${tx.unsafe(COUNT)}, ${tx.unsafe(teamColumn("conversations"))}`;
        // No limit on the new wait, taken or not: the request stays in that group's queue until someone answers or closes
        // it, and a limit set for the first group never ends it with that group's contacts.
        await endWait(tx, conv.id);
        await logTeamEvent(tx, {
          tenantId: conv.tenant_id,
          conversationId: conv.id,
          kind: "transferred",
          team: team ? { id: team.id, name: team.name } : null,
          from: from ?? null,
          actor: by,
          note,
        });
        return { conv, row: row!, team, passed: false };
      });
      if (passed) {
        // The visitor reads who answers now, as when somebody takes the request over; and the team's lists are read again.
        await stopRuns(row.id);
        await announce(row);
        const entry = assignmentOf(row);
        await queueOperatorAlert(sql, row, "passed", s.log, { entry });
        await queueUnopened(sql, row, entry, by.id, s.log);
        await tellWhoHadIt(conv, row, actor);
        return c.json(await shown(c, row));
      }
      if (conv.mode === "human") await stopRuns(row.id);
      // The visitor reads that it was passed on, and that the wait has no limit now; while nobody of the new group can
      // answer, also that and when someone is back, with its contacts (the widget's leave-a-contact form follows them).
      await announceMove(row, team);
      // The new group's members are alerted, as for a new request (not the one who moved it); not once it is taken meanwhile.
      // Its administrators too if nobody takes it in time.
      await queueOperatorAlert(sql, row, "request", s.log, { entry: assignmentOf(row), except: actor.id });
      await queueEscalation(sql, row, s.log);
      await tellWhoHadIt(conv, row, actor);
      return c.json(await shown(c, row));
    });

  /**
   * The locked open request becomes `userId`'s, handled from now: nobody accepts it first, so that it is always
   * somebody's. In the group it is in, and as they took it over themselves, without a greeting (they have not opened it).
   */
  async function passTo(tx: Tx, conv: ConversationRow, userId: string, by: { id: string | null; name: string }, note: string | null): Promise<ConversationRow> {
    if (conv.mode === "human" && conv.assignee_id === userId) throw badRequest("this person already has the request", { reason: "same_person" });
    if (userId === by.id) throw badRequest("take the request over with /assign", { reason: "same_person" });
    const [to] = await tx<{ name: string | null; email: string }[]>`SELECT name, email FROM console_users WHERE tenant_id = ${conv.tenant_id} AND id = ${userId} FOR KEY SHARE`;
    // Read once the person is held: disabled or moved to other sites at the same time, the round of leavers.ts finds it.
    if (!to || !(await eligibleUsers(tx, conv, { user: userId })).length) throw badRequest("this person may not answer requests on this site", { reason: "person_cannot_answer" });
    const { name } = await operatorName(tx, conv, { type: "user", id: userId, tenantId: conv.tenant_id });
    const row = await takeOver(tx, { type: "user", id: userId } as Actor, conv, name, true);
    const [team] = conv.team_id ? await tx<{ id: string; name: string }[]>`SELECT id, name FROM teams WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.team_id}` : [];
    await logTeamEvent(tx, { tenantId: conv.tenant_id, conversationId: conv.id, kind: "passed", team: team ?? null, actor: by, to: { id: userId, name: to.name?.trim() || to.email }, note });
    return row;
  }

  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/colleagues", tag: A, summary: "The colleagues who may answer a request",
      description:
        "For passing it to one of them (`/transfer` with `userId`) or naming them in a note: everyone who may answer visitors on its site, the caller " +
        "too, those available first. `state`: `available` (their console is open and they are not away), `away` (they said so) or `offline`; `handling`: how many " +
        "requests they have now. As things are now: nothing about it is stored. For whoever may answer there, also one limited to that site: the number counts " +
        "a colleague's requests on every site, since it is all their work, and the e-mail address shows only for colleagues without a name or with the same one.",
      auth: "admin", response: { status: 200, schema: z.array(Colleague) },
    },
    async (c) => {
      const conv = await adminGetConversation(sql, c.get("tenantId"), param(c, "id"));
      if (!conv) throw notFound("conversation");
      return c.json(await colleaguesFor(sql, conv));
    });

  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/teams", tag: A, summary: "What happened to a request's group",
      description: "1.0.55. Oldest first: the group the assistant proposed, the one the visitor chose, and each move by a person with its note.",
      auth: "admin", response: { status: 200, schema: z.array(TeamEvent) },
    },
    async (c) => {
      const conv = await adminGetConversation(sql, c.get("tenantId"), param(c, "id"));
      if (!conv) throw notFound("conversation");
      return c.json(await teamEvents(sql, conv.tenant_id, conv.id));
    });
}

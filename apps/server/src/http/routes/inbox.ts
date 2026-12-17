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
import { AdminConversation, AgentDraft, AgentReplyRequest, AssignRequest, DraftQuery, ErrorCode, Message, ReleaseRequest } from "@m-ai-a/protocol";
import { can, type Actor } from "../../auth/permissions.js";
import { adminGetConversation, channelProvider, getAssistant, handoffEnded, insertMessage, threadOfSubject, toAdminConversation, toConversation, toMessage, VISITOR_WAITING, waitExpiry, type ConversationRow } from "../../db/store.js";
import { endWait } from "../../runs/handoffWaits.js";
import { draftReply, DraftUnavailable } from "../../runs/draft.js";
import { operatorName } from "../../runs/handoff.js";
import { greetingFor } from "../../inbox/greeting.js";
import { preferredLanguage } from "../../i18n/messages.js";
import { ApiError, conflictBecause, notFound } from "../../lib/errors.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const COUNT = "(SELECT count(*) FROM messages m WHERE m.conversation_id = conversations.id) AS message_count, " +
  "(SELECT cc.provider FROM channel_connections cc WHERE cc.widget_id = conversations.widget_id) AS channel_provider";

type TransactionSql = import("postgres").TransactionSql<{}>;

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

const busy = (conv: ConversationRow) =>
  conflictBecause(`${conv.assignee_name ?? "someone else"} is already handling this conversation`, "already_handled", { assignee: conv.assignee_name });

export function inboxRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin: inbox";

  /**
   * Run `fn` on the conversation with its row locked, so take-overs, replies and hand-backs of one
   * conversation happen one at a time, each on the state the one before left.
   */
  async function locked<T>(c: Context<AppEnv>, fn: (tx: TransactionSql, conv: ConversationRow) => Promise<T>): Promise<T> {
    return sql.begin(async (tx) => {
      const [conv] = await tx<ConversationRow[]>`SELECT * FROM conversations WHERE tenant_id = ${c.get("tenantId")} AND id = ${param(c, "id")} FOR UPDATE`;
      if (!conv) throw notFound("conversation");
      return fn(tx, conv);
    });
  }

  /** Tell every open tab, in the transaction that changed the conversation: the change and its event commit together. */
  async function announce(tx: TransactionSql, row: ConversationRow): Promise<void> {
    await s.bus.appendConversation(row.id, "conversation.updated", { conversation: toConversation(row) }, tx);
  }

  /**
   * Take over the locked conversation (409 when someone else handles it, unless `force`). The AI's answers in progress
   * are stopped in the same transaction, so none outlives the take-over, also when this server stops right after it (an
   * executor on another server sees the cancel at its heartbeat). A question asked meanwhile waited for the row lock
   * (runs/ask.ts): it is stopped here, or it reads the take-over and goes to the person. Tells the widget when
   * something it shows changed. Returns the runs stopped, for stopRuns once it committed.
   */
  async function takeOver(tx: TransactionSql, actor: Actor, conv: ConversationRow, name: string, force: boolean): Promise<{ row: ConversationRow; stopped: string[] }> {
    if (conv.mode === "human" && !force && !handledBy(conv, actor, name)) throw busy(conv);
    const userId = actor.type === "user" ? actor.id : null;
    const keyId = actor.type === "api_key" ? actor.id : null;
    const [row] = await tx<ConversationRow[]>`
      UPDATE conversations SET mode = 'human', assignee_id = ${userId}, assignee_key_id = ${keyId}, assigned_at = now(),
        assignee_key_at = CASE WHEN ${keyId}::text IS NULL THEN NULL ELSE now() END, assignee_name = ${name},
        handoff_at = coalesce(handoff_at, now()), handoff_resolved_at = NULL, handoff_released_at = NULL,
        handoff_wait_ended_at = CASE WHEN ${tx.unsafe(VISITOR_WAITING)} THEN now() ELSE handoff_wait_ended_at END
      WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} RETURNING *, ${tx.unsafe(COUNT)}`;
    // Joined before the limit: the wait ends here, so it cannot end at the limit as well.
    await endWait(tx, conv.id);
    const stopped = await tx<{ id: string }[]>`
      UPDATE runs SET status = 'cancelled' WHERE tenant_id = ${conv.tenant_id} AND conversation_id = ${conv.id} AND status IN ('queued', 'running')
      RETURNING id`;
    if (conv.mode !== "human" || conv.assignee_name !== row!.assignee_name) await announce(tx, row!);
    return { row: row!, stopped: stopped.map((r) => r.id) };
  }

  /** After a take-over committed: the answers it stopped that run here end now (elsewhere at their heartbeat). */
  function stopRuns(stopped: string[]): void {
    for (const id of stopped) s.executor.cancelLocal(id);
  }

  // Registered after /v1/admin/conversations/export so that path keeps working.
  route(app, { method: "get", path: "/v1/admin/conversations/{id}", tag: A, summary: "Get a conversation (handoff state, assignee)", auth: "admin", response: { status: 200, schema: AdminConversation } },
    async (c) => {
      const [row] = await sql<(ConversationRow & { message_count: string })[]>`
        SELECT c.*, (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count, ${waitExpiry(sql, "c")}, ${channelProvider(sql, "c")}
        FROM conversations c WHERE c.tenant_id = ${c.get("tenantId")} AND c.id = ${param(c, "id")}`;
      if (!row) throw notFound("conversation");
      return c.json(toAdminConversation(row, can(c.get("actor").role, "conversations:reply")));
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/assign", tag: A, summary: "Take over a conversation",
      description:
        "Switches it to `human` mode: the AI stops answering and the visitor sees that a person joined. A person who was not handling it " +
        "yet also greets the visitor by themselves (1.0.51), with the organization's take-over greeting (`/saved-replies/greeting`), unless it is off. " +
        "Not on a channel (1.0.52): there the person reads «<name> joined the conversation» from the channel itself.",
      auth: "admin", body: AssignRequest, response: { status: 200, schema: AdminConversation },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      const { row, stopped } = await locked(c, async (tx, conv) => {
        const { name, own } = await operatorName(tx, conv, actor, body.displayName ?? ownStoredName(conv, actor));
        const fresh = !(conv.mode === "human" && handledBy(conv, actor, name));
        // Whoever already wrote to the visitor (a greeting, a reply) does not say hello again, also after handing the
        // request back and taking it once more under another name. Rows from before 1.0.51 carry only the name.
        const known = fresh && (await tx`
          SELECT 1 FROM messages m LEFT JOIN message_authors a ON a.message_id = m.id
          WHERE m.conversation_id = ${conv.id} AND m.role = 'assistant'
            AND (a.author_id = ${actor.id} OR (a.message_id IS NULL AND m.author_name = ${name})) LIMIT 1`).length > 0;
        const { row, stopped } = await takeOver(tx, actor, conv, name, body.force);
        // A new person on the conversation says hello as themselves (never under the team's name: "I'm Support team"
        // says nothing); taking it over again changes nothing for the visitor. A person on a channel reads the channel's
        // own line instead, which goes out only with a reply when their reply window is closed: no second hello.
        const text = fresh && own && !known && !threadOfSubject(conv.subject_id) ? await greetingFor(tx, row, name) : null;
        const greeting = text ? await insertMessage(tx, { tenantId: conv.tenant_id, conversationId: conv.id, role: "assistant", content: text, status: "complete", authorName: name, authorId: actor.id }) : null;
        if (greeting) await s.bus.appendConversation(row.id, "message.created", { message: toMessage(greeting) }, tx);
        return { row, stopped };
      });
      stopRuns(stopped);
      return c.json(toAdminConversation(row, can(c.get("actor").role, "conversations:reply")));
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
      const { message, stopped } = await locked(c, async (tx, conv) => {
        // A key's own label stored as the name by older releases: taken over again under the right name.
        const bridged = conv.mode === "human" && conv.assignee_id === null && conv.assignee_name !== null;
        const label = bridged && actor.type === "api_key" && !assigneeKeyId(conv) && conv.assignee_name === actor.name;
        // Without a displayName a key handling it (by id) keeps the stored name; a person answers under the name of their account. Take-overs stored by
        // older releases have no key id: there every key, the one that took over too, must send the same
        // displayName, else 409.
        const { name } = await operatorName(tx, conv, actor, body.displayName ?? ownStoredName(conv, actor));
        let row = conv;
        let stopped: string[] = [];
        if (conv.mode !== "human" || label) ({ row, stopped } = await takeOver(tx, actor, conv, name, label));
        else if (!handledBy(conv, actor, name)) throw busy(conv);
        else if (conv.assignee_name !== name) {
          // The same handler under another name: visitors see the new one from now on.
          const [renamed] = await tx<ConversationRow[]>`UPDATE conversations SET assignee_name = ${name} WHERE id = ${conv.id} RETURNING *, ${tx.unsafe(COUNT)}`;
          row = renamed!;
          await announce(tx, row);
        }
        const msg = await insertMessage(tx, { tenantId: conv.tenant_id, conversationId: conv.id, role: "assistant", content: body.content, status: "complete", authorName: name, authorId: actor.id });
        await tx`UPDATE conversations SET updated_at = now() WHERE id = ${conv.id}`;
        const message = toMessage(msg);
        await s.bus.appendConversation(row.id, "message.created", { message }, tx);
        return { message, stopped };
      });
      stopRuns(stopped);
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
        "Either way the widget stops waiting and tells the visitor (`handoffEnded` on the conversation).",
      auth: "admin", body: ReleaseRequest, response: { status: 200, schema: AdminConversation },
    },
    async (c, { body }) => {
      const row = await locked(c, async (tx, conv) => {
        const [row] = await tx<ConversationRow[]>`
          UPDATE conversations SET mode = 'assistant', assignee_id = NULL, assignee_key_id = NULL, assignee_key_at = NULL, assignee_name = NULL, assigned_at = NULL,
            handoff_resolved_at = ${body.resolve ? tx`now()` : null}, handoff_released_at = ${body.resolve ? null : tx`now()`},
            handoff_wait_ended_at = CASE WHEN ${tx.unsafe(VISITOR_WAITING)} THEN now() ELSE handoff_wait_ended_at END
          WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} RETURNING *, ${tx.unsafe(COUNT)}`;
        // The visitor no longer waits (closed, or handed back): no limit runs on.
        await endWait(tx, conv.id);
        // Also when nobody had joined: the visitor is no longer waiting.
        if (conv.mode === "human" || handoffEnded(conv) !== handoffEnded(row!)) await announce(tx, row!);
        return row!;
      });
      return c.json(toAdminConversation(row, true));
    });
}

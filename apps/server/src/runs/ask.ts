/**
 * Asking a question, writing to the person handling a conversation and acknowledging the privacy notice, as functions
 * that the widget's routes (http/routes/chat.ts) and the channels (channels/) both call, so both follow the same rules:
 * limits, the daily budget, the pause, one answer at a time, the stored message and the run, then the executor.
 */
import { ErrorCode, type ClientToolDef, type PageContext } from "@m-ai-a/protocol";
import { claimAttachments } from "../attachments/attachments.js";
import { assistantOfWidget, getAssistant, insertMessage, toMessage, touchConversation, type AssistantRow, type ConversationRow, type MessageRow, type RunRow, type WidgetRow } from "../db/store.js";
import type { Services } from "../http/env.js";
import { ApiError, conflictBecause, notFound, unauthorized, widgetPaused } from "../lib/errors.js";
import { newId } from "../lib/ids.js";
import { metrics } from "../lib/metrics.js";
import { redactPii } from "../lib/pii.js";
import { ackGiven, ackVersion, type PrivacyAck } from "../lib/privacyAck.js";
import { budgetUsedUp as usedUp } from "../lib/rateLimit.js";
import { tokenCeilingReached } from "../platform/tokenCeiling.js";
import { messages } from "../i18n/messages.js";
import { emitWebhook } from "../webhooks/webhooks.js";
import { queueOperatorAlert } from "../inbox/alerts.js";
import type { RefusedRun, RunSubject } from "./executor.js";

type Tx = import("postgres").TransactionSql<{}>;

/**
 * Why a new run was refused: 503 while the server restarts, else 429 `busy` (the server is at
 * capacity, not the visitor's fault: they may have sent a single message).
 */
export function refusedRun(reason: RefusedRun): ApiError {
  metrics.rejected.inc({ reason: `run_${reason}` });
  if (reason === "draining") return new ApiError(ErrorCode.ModelUnavailable, "the server is restarting; try again in a moment", undefined, 2);
  if (reason === "ip") return new ApiError(ErrorCode.Busy, "too many answers in progress from this network; try again shortly", undefined, 10);
  return new ApiError(ErrorCode.Busy, "the assistant is busy; try again shortly", undefined, 10);
}

/** A conversation's title from files sent without words: their names. */
export function filesTitle(atts: { name: string | null }[] | null | undefined): string {
  return (atts ?? []).map((a) => a.name ?? "file").join(", ");
}

/** A conversation's title from its first question. */
export function titleFrom(content: string): string {
  const oneLine = content.replace(/\s+/g, " ").trim();
  return oneLine.length > 80 ? `${oneLine.slice(0, 79)}…` : oneLine;
}

/** Images are accepted when the widget allows attachments and the assistant's model can see them. */
export const imagesOn = (s: Pick<Services, "models">, widget: { tenant_id: string; features: { attachments?: boolean } }, modelAlias: string) =>
  widget.features.attachments === true && s.models.forTenant(widget.tenant_id).supportsVision(modelAlias);

export interface AskInput {
  widget: WidgetRow;
  conv: ConversationRow;
  content: string;
  attachmentIds?: string[] | undefined;
  idempotencyKey?: string | undefined;
  context?: PageContext | undefined;
  clientTools?: ClientToolDef[] | undefined;
  subject: RunSubject;
  access: string[];
  locale: string | null;
  /**
   * Limit keys: the asker's own (`<widget>:<subject>`, RATE_LIMIT_RUNS_PER_MINUTE) and their address's (the client IP,
   * or a channel's sender: RATE_LIMIT_RUNS_PER_HOUR_IP and MAX_ACTIVE_RUNS_PER_IP).
   */
  limits: { subject: string; address: string };
  requestId?: string | undefined;
  /** The asker shows text only (a channel): actions that ask for a confirmation are declined at once. */
  textOnly?: boolean | undefined;
  /** Runs in the transaction that stores the question and its run (a channel marks its incoming messages asked there). */
  inTx?: ((tx: Tx, stored: { run: RunRow; userMessage: MessageRow }) => Promise<void>) | undefined;
}

/** Who answers a conversation now. */
type Handled = Pick<ConversationRow, "mode" | "assignee_id" | "assignee_name">;

/**
 * Who answers the conversation, its row held to the end of the transaction: a take-over or a hand-back under way ends before
 * it is read, a later one waits for what is stored here. Held as touchConversation's own write holds it, and always after
 * the organization (and the widget) and before the files, the runs and a channel's rows: one order, so none waits in a ring.
 */
async function held(tx: Tx, conv: Pick<ConversationRow, "id" | "tenant_id">): Promise<Handled> {
  const [c] = await tx<Handled[]>`
    SELECT mode, assignee_id, assignee_name FROM conversations WHERE tenant_id = ${conv.tenant_id} AND id = ${conv.id} FOR NO KEY UPDATE`;
  if (!c) throw notFound("conversation");
  return c;
}

export type AskResult = { replay: RunRow } | { run: RunRow; userMessage: MessageRow; assistant: AssistantRow };

/** Widgets already reported today as answering in the extractive mode (UTC day), so the warning is logged once a day. */
const budgetWarned = new Map<string, string>();

/** Whether the widget used up its daily token budget (then the run answers in extractive mode). */
async function budgetUsedUp(s: Services, tenantId: string, widgetId: string, widgetBudget: number | null): Promise<boolean> {
  const over = await usedUp(s.sql, s.cfg.DEFAULT_DAILY_TOKEN_BUDGET, { tenantId, widgetId, budget: widgetBudget });
  if (!over) return false;
  const { used, budget } = over;
  metrics.budgetFallbacks.inc();
  const day = new Date().toISOString().slice(0, 10);
  if (budgetWarned.get(widgetId) !== day) {
    for (const [w, d] of budgetWarned) if (d !== day) budgetWarned.delete(w);
    budgetWarned.set(widgetId, day);
    s.log.warn({ tenantId, widgetId, used, budget }, "daily token budget used up; answering in extractive mode until the next UTC day");
  }
  return true;
}

/** Organizations already reported today as past their daily token ceiling (UTC day), so the warning is logged once a day. */
const ceilingWarned = new Map<string, string>();

/** Whether the organization reached the daily token ceiling its provider set (then the answer is in extractive mode: a run, the MCP `ask` tool). */
export async function ceilingReached(s: Pick<Services, "sql" | "log">, tenantId: string): Promise<boolean> {
  const over = await tokenCeilingReached(s.sql, tenantId);
  if (!over) return false;
  metrics.budgetFallbacks.inc();
  const day = new Date().toISOString().slice(0, 10);
  if (ceilingWarned.get(tenantId) !== day) {
    for (const [t, d] of ceilingWarned) if (d !== day) ceilingWarned.delete(t);
    ceilingWarned.set(tenantId, day);
    s.log.warn({ tenantId, used: over.used, ceiling: over.ceiling }, "the organization's daily token ceiling is reached; answering in extractive mode until the next UTC day");
  }
  return true;
}

/**
 * Store a question and start its answer. The caller checked the conversation's owner, its mode and the privacy
 * acknowledgement. Throws the API's errors: 503 while the server stops, 429 when a limit is reached or the server is
 * busy, 403 `widget_paused`, 409 `human_mode` or `run_active`. With an idempotency key used before, returns that run.
 */
export async function startAnswer(s: Services, p: AskInput): Promise<AskResult> {
  const { sql } = s;
  const { widget, conv } = p;
  if (!s.executor.accepting) throw refusedRun("draining");

  await s.limiter.hit(`run:sub:${p.limits.subject}`, s.cfg.RATE_LIMIT_RUNS_PER_MINUTE, 60);
  // Past the site's daily token budget, or the organization's daily token ceiling, answers come from the extractive
  // mode, which uses no tokens.
  const extractiveOnly = (await budgetUsedUp(s, widget.tenant_id, widget.id, widget.daily_token_budget)) || (await ceilingReached(s, widget.tenant_id));

  const assistant = await getAssistant(sql, widget.tenant_id, widget.assistant_id);
  if (!assistant) throw notFound("assistant");
  if (p.attachmentIds?.length && widget.features.attachments !== true) {
    throw new ApiError(ErrorCode.FilesUnavailable, "attachments are not enabled for this assistant");
  }
  const context = p.context;

  const ticket = s.executor.reserve(p.limits.address);
  if (typeof ticket === "string") throw refusedRun(ticket);
  const created = await sql
    .begin(async (tx) => {
      // Serialise run creation per conversation (one active run at a time).
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${conv.id}, 0))`;
      if (p.idempotencyKey) {
        const again = await tx<RunRow[]>`SELECT * FROM runs WHERE conversation_id = ${conv.id} AND idempotency_key = ${p.idempotencyKey}`;
        if (again[0]) return { replay: again[0] };
      }
      // Paused or suspended now, whatever the cached widget says. FOR SHARE: a pause (an UPDATE) waits for this
      // question, or this waits for the pause and reads it, so no question is taken once the pause has returned. The
      // organization's row likewise (KEY SHARE: only its suspension, which locks it FOR UPDATE, waits for a question):
      // a question taken first is cancelled by the suspension with the others in progress.
      const [now] = await tx<{ paused_at: Date | null; suspended: boolean }[]>`
        SELECT w.paused_at, t.status = 'suspended' AS suspended FROM widgets w JOIN tenants t ON t.id = w.tenant_id
        WHERE w.tenant_id = ${conv.tenant_id} AND w.id = ${widget.id} FOR SHARE OF w FOR KEY SHARE OF t`;
      if (!now) throw notFound("widget");
      if ((await held(tx, conv)).mode === "human") throw conflictBecause("a person is handling this conversation", "human_mode", { mode: "human" });
      // As the session check answers once the cached widget is gone: the visitor is not told why.
      if (now.suspended) throw unauthorized("session is no longer valid");
      if (now.paused_at) throw widgetPaused();
      // A run whose answer is complete only adds suggestions now: it does not hold the conversation. One stopped through
      // another server holds it while a call of it that writes is under way (its journal, executor.ts): what became of
      // that call is not known yet, and the next answer would make it again.
      const active = await tx`
        SELECT 1 FROM runs r WHERE r.conversation_id = ${conv.id} AND (
          (r.status IN ('queued', 'running') AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id = r.assistant_message_id AND m.status = 'complete'))
          OR (r.status = 'cancelled' AND r.finished_at IS NULL
            AND EXISTS (SELECT 1 FROM messages m WHERE m.id = r.assistant_message_id AND jsonb_path_exists(m.tool_calls, '$[*].callId')))) LIMIT 1`;
      if (active.length) {
        throw conflictBecause("an answer is already being generated in this conversation", "run_active");
      }
      const userMessage = await insertMessage(tx, {
        tenantId: conv.tenant_id,
        conversationId: conv.id,
        role: "user",
        content: assistant.redact_pii ? redactPii(p.content) : p.content,
        status: "complete",
      });
      if (p.attachmentIds?.length) {
        userMessage.attachments = await claimAttachments(tx, { tenantId: conv.tenant_id, conversationId: conv.id, messageId: userMessage.id, ids: p.attachmentIds });
        // The model may have changed since the upload: never send images it cannot see.
        if (userMessage.attachments.some((a) => a.mediaType.startsWith("image/")) && !imagesOn(s, widget, assistant.model_alias)) {
          throw new ApiError(ErrorCode.FilesUnavailable, "this assistant cannot read images");
        }
      }
      const runRows = await tx<RunRow[]>`
        INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias,
                          assistant_version, idempotency_key, context)
        VALUES (${newId("run")}, ${conv.tenant_id}, ${conv.id}, ${widget.id}, ${userMessage.id}, 'queued',
                ${assistant.model_alias}, ${assistant.version}, ${p.idempotencyKey ?? null},
                ${context ? tx.json(context as never) : null})
        RETURNING *`;
      await touchConversation(tx, conv.tenant_id, conv.id, titleFrom(userMessage.content || filesTitle(userMessage.attachments)));
      const stored = { run: runRows[0]!, userMessage };
      await p.inTx?.(tx, stored);
      // Last, in this transaction: only a question that gets its answer started counts towards the network's
      // hourly allowance (offices and mobile carriers share an IP), not one refused as busy or for another reason.
      await s.limiter.hit(`run:ip:${p.limits.address}`, s.cfg.RATE_LIMIT_RUNS_PER_HOUR_IP, 3600, tx);
      return stored;
    })
    .catch((err: unknown) => {
      ticket.release();
      throw err;
    });

  if ("replay" in created) {
    ticket.release();
    return { replay: created.replay! };
  }

  s.executor.start(
    {
      runId: created.run.id,
      tenantId: conv.tenant_id,
      widgetId: widget.id,
      conversationId: conv.id,
      // Files sent without words: the message stays empty (the visitor wrote nothing), the model is asked about them.
      ...(created.userMessage.content
        ? { userMessage: created.userMessage }
        : { userMessage: { ...created.userMessage, content: messages(p.locale ?? widget.default_locale).filesOnly }, filesOnly: true }),
      assistant,
      access: p.access,
      subject: p.subject,
      context,
      clientTools: p.clientTools,
      locale: p.locale,
      extractiveOnly,
      requestId: p.requestId,
      textOnly: p.textOnly,
      limits: p.limits,
    },
    ticket,
  );
  return { run: created.run, userMessage: created.userMessage, assistant };
}

/** A message for a person where the assistant answers: nothing is stored, and it is a question to ask (startAnswer). */
export const nobodyJoined = () => conflictBecause("nobody from the team has joined; ask with POST /v1/conversations/{id}/runs", "assistant_mode", { mode: "assistant" });

/**
 * Store a message from the visitor to the person handling the conversation (no AI answer), tell the conversation's
 * followers and the `message.received` webhook. The caller checks the mode, the acknowledgement and its own limits; the
 * mode is read again as the message is stored: 409 `assistant_mode`, with nothing stored, once the person has left.
 */
export async function postVisitorMessage(
  s: Services,
  p: {
    conv: ConversationRow;
    content: string;
    /** Files for the person (1.0.50): uploads of this conversation not sent yet, as with a question. */
    attachmentIds?: string[] | undefined;
    subject: Pick<RunSubject, "id" | "kind" | "name">;
    inTx?: ((tx: Tx, message: MessageRow) => Promise<void>) | undefined;
  },
): Promise<MessageRow> {
  const { sql } = s;
  const { conv } = p;
  const assistant = await assistantOfWidget(sql, conv.tenant_id, conv.widget_id);
  const { msg, now } = await sql.begin(async (tx) => {
    // The organization's row before the conversation's (held), as the message refers to both.
    await tx`SELECT 1 FROM tenants WHERE id = ${conv.tenant_id} FOR KEY SHARE`;
    const now = await held(tx, conv);
    if (now.mode !== "human") throw nobodyJoined();
    const m = await insertMessage(tx, {
      tenantId: conv.tenant_id,
      conversationId: conv.id,
      role: "user",
      content: assistant?.redact_pii ? redactPii(p.content) : p.content,
      status: "complete",
    });
    if (p.attachmentIds?.length) m.attachments = await claimAttachments(tx, { tenantId: conv.tenant_id, conversationId: conv.id, messageId: m.id, ids: p.attachmentIds });
    await touchConversation(tx, conv.tenant_id, conv.id, titleFrom(m.content || filesTitle(m.attachments)));
    await p.inTx?.(tx, m);
    return { msg: m, now };
  });
  const message = toMessage(msg);
  await s.bus.appendConversation(conv.id, "message.created", { message });
  // The person handling the request, on their computers (1.0.55).
  await queueOperatorAlert(sql, conv, "message", s.log, { messageAt: msg.created_at.toISOString(), messageId: msg.id });
  void emitWebhook(sql, conv.tenant_id, "message.received", {
    conversationId: conv.id,
    message,
    // Who has it as the message is stored: somebody else may have taken it over since `conv` was read.
    assignee: now.assignee_name ? { id: now.assignee_id, name: now.assignee_name } : null,
    subject: { id: p.subject.id, kind: p.subject.kind, name: p.subject.name },
  }).catch((err) => s.log.warn({ err }, "webhook enqueue failed"));
  return msg;
}

/**
 * Record the acknowledgement of the privacy notice on a conversation, with the server's time; one at a time per
 * conversation: two acknowledgements at once keep the first time. Recorded as the version of the notice a person in
 * `locale` is shown (ackVersion, 1.0.50). Returns when it was given.
 */
export async function recordAck(sql: Services["sql"], conv: Pick<ConversationRow, "id" | "tenant_id">, ack: PrivacyAck, locale: string | null | undefined): Promise<Date> {
  return sql.begin(async (tx) => {
    const [row] = await tx<Pick<ConversationRow, "privacy_ack_at" | "privacy_ack_version">[]>`
      SELECT privacy_ack_at, privacy_ack_version FROM conversations WHERE id = ${conv.id} AND tenant_id = ${conv.tenant_id} FOR UPDATE`;
    if (!row) throw notFound("conversation");
    if (ackGiven(row, ack, locale)) return row.privacy_ack_at!;
    const [set] = await tx<{ privacy_ack_at: Date }[]>`
      UPDATE conversations SET privacy_ack_at = now(), privacy_ack_version = ${ackVersion(ack, locale)}
      WHERE id = ${conv.id} AND tenant_id = ${conv.tenant_id} RETURNING privacy_ack_at`;
    return set!.privacy_ack_at;
  });
}

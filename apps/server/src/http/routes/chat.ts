import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  ATTACHMENT_FILE_MAX_BYTES,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MEDIA_TYPES,
  Attachment,
  ClosedIdentity,
  Conversation,
  ConversationList,
  CreateConversationRequest,
  CreateRunRequest,
  CreateRunResponse,
  ErrorCode,
  FeedbackRequest,
  HandoffContactRequest,
  HandoffRequest,
  HandoffResult,
  Message,
  MessageList,
  PostMessageRequest,
  PrivacyAckRequest,
  PrivacyAckResult,
  Run,
  StopRunRequest,
  ToolResultRequest,
  isTerminalEvent,
  KEEP_DAYS_DEFAULT,
  type ConversationEvent,
  type PageContext,
  type RunEvent,
} from "@m-ai-a/protocol";
import {
  closeIdentity,
  createConversation,
  getAssistant,
  getMessage,
  getOwnedConversation,
  listMessages,
  listOwnedConversations,
  pageCursor,
  notClosedAway,
  revokeIdentity,
  setFeedback,
  deleteOwnedConversation,
  toConversation,
  toMessage,
  widgetPausedNow,
  type ConversationRow,
  type MessageRow,
  type Owner,
  type RunRow,
} from "../../db/store.js";
import { ApiError, badRequest, conflictBecause, forbidden, notFound, requestWaiting, widgetPaused } from "../../lib/errors.js";
import { metrics } from "../../lib/metrics.js";
import { pageUrlOnly, redactPii } from "../../lib/pii.js";
import { ackAccepts, ackGiven, ackNotice, ackVersion, privacyAckOf, privacyAckRequired, requireAckBefore } from "../../lib/privacyAck.js";
import { lostRunMessage, lostRunSteps, pausedRunMessage, type EndedRun } from "../../runs/executor.js";
import { postVisitorMessage, recordAck, startAnswer } from "../../runs/ask.js";
import { RunEventInbox } from "../../runs/events.js";
import { answerQuestion } from "../../runs/inputs.js";
import { handoffTaken, requestHandoff } from "../../runs/handoff.js";
import { cancelRequest } from "../../runs/handoffWaits.js";
import {
  cleanName,
  storedName,
  readFileText,
  createAttachment,
  StorageFullError,
  deleteUnsentAttachment,
  getAttachmentData,
  attachmentResponse,
  sniffImage,
} from "../../attachments/attachments.js";
import { ImageRefused, MAX_IMAGE_PIXELS, withoutMetadata } from "../../attachments/metadata.js";
import { emitWebhook } from "../../webhooks/webhooks.js";
import { iso } from "../../lib/time.js";
import { streamIds, takesOldNumber } from "../../lib/streamIds.js";
import { param, route } from "../define.js";
import { eventStream } from "../eventStream.js";
import type { AppEnv, Services } from "../env.js";
import { isOriginAllowed } from "../../auth/origin.js";
import { anonymousIdEnded, type WidgetCache } from "../middleware.js";

const Page = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(64).optional(),
});

const EventsQuery = z.object({
  /** Resume after this sequence number (alternative to the Last-Event-ID header). */
  after: z.coerce.number().int().min(0).optional(),
});

const ConversationEventsQuery = z.object({
  /** Resume from this position, a frame's `id:` (alternative to the Last-Event-ID header). */
  after: z.string().max(64).optional(),
});

const UploadQuery = z.object({ name: z.string().max(500).optional() });

const SSE_KEEPALIVE_MS = 15_000;
const SSE_POLL_MS = 2_000;
const SSE_MAX_MS = 5 * 60_000;
/** How often an open stream re-checks that the visitor may still use the widget (also before sending events). */
export const SSE_ACCESS_CHECK_MS = 30_000;
/** How long an open stream trusts an anonymous id it read not ended, before events go out (accessCheck). */
export const SSE_IDENTITY_CHECK_MS = 1_000;
/** A run that ended this long ago without a final event lost its executor: the stream ends it itself. */
const RUN_ENDED_MS = 10_000;
/** Cards of the person button (1.0.56, `ask`) for each request for a person the limits allow: opening one asks nobody. */
const CARDS_PER_HANDOFF = 10;

const owner = (c: Context<AppEnv>): Owner => {
  const s = c.get("session");
  return { tenantId: s.tenantId, widgetId: s.widgetId, subjectId: s.subjectId };
};

/** The page context as stored and sent to the model: the page address without query string or fragment. */
export function cleanContext(ctx: PageContext | undefined): PageContext | undefined {
  if (!ctx?.url) return ctx;
  const { url, ...rest } = ctx;
  const clean = pageUrlOnly(url);
  return clean ? { ...rest, url: clean } : rest;
}

const toRun = (r: Pick<RunRow, "id" | "conversation_id" | "status" | "created_at">): Run => ({
  id: r.id,
  conversationId: r.conversation_id,
  status: r.status,
  createdAt: iso(r.created_at),
});

export function chatRoutes(app: Hono<AppEnv>, s: Services, widgets: WidgetCache): void {
  const { sql } = s;
  const ids = streamIds(s.cfg.SECRET_KEY, s.cfg.SECRET_KEY_PREVIOUS);

  /**
   * Where a conversation's stream goes on from: a position it sent (streamIds.ts), or the number a widget before 1.0.55
   * kept (until 1.0.58), taken only as the id of one of this conversation's own events that a server of the earlier
   * version could have given (takesOldNumber), or 0, its start; any other number is none. Null: none.
   */
  async function resumeFrom(tenantId: string, conversationId: string, given: string | undefined): Promise<number | null> {
    if (!given) return null;
    if (!/^\d{1,15}$/.test(given)) return ids.read(tenantId, given);
    const n = Number(given);
    if (n === 0) return 0;
    return (await takesOldNumber(sql, conversationId, n)) ? n : null;
  }

  /**
   * For an open event stream: whether the visitor may still use the widget, checked as sessionAuth does
   * (widget still there, origin still allowed, anonymous visitors still welcome, an anonymous id not ended) and
   * the session not past its end. Before events go out it asks the widget cache (a few seconds old at most) and,
   * for an anonymous id, the database at most every SSE_IDENTITY_CHECK_MS; otherwise every SSE_ACCESS_CHECK_MS.
   * When it says no, the stream ends: reconnecting gets the reason (401 identity_ended, 403 sign_in_required...).
   */
  function accessCheck(c: Context<AppEnv>): (events: boolean) => Promise<boolean> {
    const sess = c.get("session");
    const origin = c.req.header("origin");
    let checked = Date.now();
    // sessionAuth has just read the id.
    let identityChecked = Date.now();
    return async (events) => {
      if (sess.exp !== undefined && sess.exp * 1000 <= Date.now()) return false;
      const due = Date.now() - checked >= SSE_ACCESS_CHECK_MS;
      if (!events && !due) return true;
      checked = Date.now();
      const w = await widgets.get(sess.widgetId);
      if (!w || w.tenant_id !== sess.tenantId || !isOriginAllowed(origin, w.allowed_origins)) return false;
      if (w.access === "signed-in" && sess.subjectKind === "anonymous") return false;
      if (sess.subjectKind !== "anonymous" || (!due && Date.now() - identityChecked < SSE_IDENTITY_CHECK_MS)) return true;
      identityChecked = Date.now();
      return !(await anonymousIdEnded(sql, sess));
    };
  }

  /**
   * Open event streams per visitor and per client IP in this process (each one polls the database). Answers and
   * followed conversations are counted apart, so chats left open never take the place of an answer.
   */
  const openStreams = new Map<string, number>();
  function openStream(c: Context<AppEnv>, pool: "run" | "follow"): () => void {
    const sess = c.get("session");
    const run = pool === "run";
    const keys: [string, number][] = [
      [`${pool}:sub:${sess.widgetId}:${sess.subjectId}`, run ? s.cfg.MAX_STREAMS_PER_SUBJECT : s.cfg.MAX_FOLLOW_STREAMS_PER_SUBJECT],
      [`${pool}:ip:${c.get("clientIp")}`, run ? s.cfg.MAX_STREAMS_PER_IP : s.cfg.MAX_FOLLOW_STREAMS_PER_IP],
    ];
    if (keys.some(([k, max]) => (openStreams.get(k) ?? 0) >= max)) {
      metrics.rejected.inc({ reason: run ? "streams" : "follow_streams" });
      throw new ApiError(ErrorCode.RateLimited, "too many open event streams; close another tab or try again shortly", undefined, 5);
    }
    for (const [k] of keys) openStreams.set(k, (openStreams.get(k) ?? 0) + 1);
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      for (const [k] of keys) {
        const n = (openStreams.get(k) ?? 1) - 1;
        if (n > 0) openStreams.set(k, n);
        else openStreams.delete(k);
      }
    };
  }

  const tooLarge = (message: string, limit: number) => new ApiError(ErrorCode.FileTooLarge, message, { limit });

  function storageFull(tenantId: string): ApiError {
    metrics.rejected.inc({ reason: "upload_storage" });
    s.log.warn({ tenantId }, "attachment storage quota reached (UPLOAD_STORAGE_PER_TENANT)");
    return new ApiError(ErrorCode.StorageFull, "attachment storage for this site is full; try again later", undefined, 3600);
  }

  /**
   * The tenant's attachment storage, when capped (UPLOAD_STORAGE_PER_TENANT; 0 = no cap). An early
   * check that saves reading a file; createAttachment checks again under a lock when it stores.
   */
  async function storageQuota(tenantId: string, bytes: number): Promise<void> {
    const cap = s.cfg.UPLOAD_STORAGE_PER_TENANT;
    if (!cap) return;
    const [row] = await sql<{ used: string }[]>`SELECT coalesce(sum(size), 0)::bigint AS used FROM attachments WHERE tenant_id = ${tenantId}`;
    if (Number(row?.used ?? 0) + bytes > cap) throw storageFull(tenantId);
  }

  /** Stores an upload; the tenant's storage cap is checked again in the same transaction. */
  async function storeAttachment(input: Parameters<typeof createAttachment>[1]) {
    try {
      return await createAttachment(sql, input, s.cfg.UPLOAD_STORAGE_PER_TENANT);
    } catch (err) {
      if (err instanceof StorageFullError) throw storageFull(input.tenantId);
      throw err;
    }
  }

  /** A visitor's bytes per day, counted once the upload passed every other check. */
  async function dailyUploadBytes(c: Context<AppEnv>, bytes: number): Promise<void> {
    const sess = c.get("session");
    await s.limiter.consume(`attbytes:sub:${sess.widgetId}:${sess.subjectId}`, bytes, s.cfg.UPLOAD_BYTES_PER_DAY_SUBJECT, 86_400, "daily upload limit reached");
    // A new anonymous id starts the visitor's bytes afresh: the address's stay.
    await s.limiter.consume(`attbytes:ip:${sess.widgetId}:${c.get("clientIp")}`, bytes, s.cfg.UPLOAD_BYTES_PER_DAY_IP, 86_400, "daily upload limit reached");
  }

  async function ownedConversationOr404(c: Context<AppEnv>, id: string) {
    const conv = await getOwnedConversation(sql, owner(c), id);
    if (!conv) throw notFound("conversation");
    return conv;
  }

  /**
   * When the widget asks visitors to acknowledge its privacy notice, none of these is stored before the conversation
   * holds it: a question, a request for a person and its reason, a message to that person, an uploaded file (searches
   * and new conversations only where the widget asks for it before them too: requireAckBefore).
   * 428 `privacy_ack_required` with what to show (not a consent; see lib/privacyAck.ts).
   */
  function requireAck(c: Context<AppEnv>, conv: ConversationRow) {
    const widget = c.get("widget");
    const ack = privacyAckOf(widget);
    const locale = c.get("session").locale;
    if (ack && !ackGiven(conv, ack, locale)) throw privacyAckRequired(ackNotice(ack, locale, widget.default_locale));
  }

  /** A run is visible to whoever owns its conversation. */
  async function ownedRunOr404(c: Context<AppEnv>, runId: string): Promise<RunRow> {
    const o = owner(c);
    const rows = await sql<RunRow[]>`
      SELECT r.* FROM runs r JOIN conversations cv ON cv.id = r.conversation_id
      WHERE r.id = ${runId} AND r.tenant_id = ${o.tenantId} AND cv.widget_id = ${o.widgetId}
        AND cv.subject_id = ${o.subjectId} ${notClosedAway(sql, o, sql`cv.id`)}`;
    if (!rows[0]) throw notFound("run");
    return rows[0];
  }

  route(
    app,
    {
      method: "post",
      path: "/v1/conversations",
      tag: "Chat",
      summary: "Create a conversation",
      description:
        "`privacyAckVersion`: the version of the widget's privacy notice the visitor acknowledged, recorded on the new conversation " +
        "as POST /v1/conversations/{id}/privacy-ack records it (another version is not recorded). Where the widget asks for the " +
        "acknowledgement before a conversation starts (`theme.privacyAck.alsoBefore` holds `conversation`), a request without the " +
        "current version gets 428 `privacy_ack_required` and nothing is stored. 403 `widget_paused` while the widget is paused.",
      auth: "session",
      body: CreateConversationRequest,
      response: { status: 201, schema: Conversation },
    },
    async (c, { body }) => {
      const sess = c.get("session");
      // A paused widget starts nothing new. Its cached row may be a few seconds old: a pause there is confirmed on the
      // database (a resume on another instance counts at once); a pause made elsewhere is seen within seconds.
      const widget = c.get("widget");
      if (widget.paused_at && (await widgetPausedNow(sql, widget.tenant_id, widget.id))) throw widgetPaused();
      requireAckBefore(widget, "conversation", body.privacyAckVersion, sess.locale);
      const ack = privacyAckOf(widget);
      const conv = await createConversation(
        sql,
        { ...owner(c), assistantId: c.get("widget").assistant_id, subjectKind: sess.subjectKind },
        body.title ?? null,
        // Recorded as the version of the notice this visitor is shown (also when the browser sent 1.0.49's for it).
        ack && ackAccepts(ack, sess.locale, body.privacyAckVersion) ? ackVersion(ack, sess.locale) : null,
      );
      void emitWebhook(sql, conv.tenant_id, "conversation.created", {
        conversation: { id: conv.id, widgetId: conv.widget_id, assistantId: conv.assistant_id, createdAt: conv.created_at.toISOString() },
        subject: { id: sess.subjectId, kind: sess.subjectKind, name: sess.subjectName },
      }).catch((err) => s.log.warn({ err }, "webhook enqueue failed"));
      return c.json(toConversation(conv), 201);
    },
  );

  route(
    app,
    {
      method: "get",
      path: "/v1/conversations",
      tag: "Chat",
      summary: "List my conversations (most recent first)",
      auth: "session",
      query: Page,
      response: { status: 200, schema: ConversationList },
    },
    async (c, { query }) => {
      const rows = await listOwnedConversations(sql, owner(c), query.limit + 1, query.cursor ?? null);
      const items = rows.slice(0, query.limit);
      const body: ConversationList = {
        items: items.map(toConversation),
        nextCursor: rows.length > query.limit ? pageCursor(items.at(-1)!) : null,
      };
      return c.json(body);
    },
  );

  route(
    app,
    {
      method: "get",
      path: "/v1/conversations/{id}",
      tag: "Chat",
      summary: "Get a conversation",
      description:
        "`activeRunId` is the answer being written now, if any: after a reload, follow it with GET /v1/runs/{id}/events " +
        "(the events replay from the start, or resume after `Last-Event-ID`).",
      auth: "session",
      response: { status: 200, schema: Conversation },
    },
    async (c) => {
      const conv = await ownedConversationOr404(c, param(c, "id"));
      const [active] = await sql<{ id: string }[]>`
        SELECT id FROM runs WHERE conversation_id = ${conv.id} AND tenant_id = ${conv.tenant_id} AND status IN ('queued', 'running')
        ORDER BY created_at DESC LIMIT 1`;
      return c.json({ ...toConversation(conv), activeRunId: active?.id ?? null });
    },
  );

  route(
    app,
    {
      method: "delete",
      path: "/v1/conversations/{id}",
      tag: "Chat",
      summary: "Delete a conversation (permanently)",
      auth: "session",
      response: { status: 204, description: "Deleted" },
    },
    async (c) => {
      // Ownership first: someone else's conversation id must not even stop its answer.
      const conv = await ownedConversationOr404(c, param(c, "id"));
      const active = await sql<{ id: string }[]>`
        SELECT id FROM runs WHERE tenant_id = ${conv.tenant_id} AND conversation_id = ${conv.id} AND status IN ('queued', 'running')`;
      for (const r of active) s.executor.cancelLocal(r.id);
      const deleted = await deleteOwnedConversation(sql, owner(c), conv.id);
      if (!deleted) throw notFound("conversation");
      await s.bus.conversationsGone([deleted]);
      return c.body(null, 204);
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/close-identity",
      tag: "Chat",
      summary: "Close this anonymous visitor id to this conversation",
      description:
        "For a conversation kept on the visitor's device (1.0.55): from now on the session's anonymous visitor id starts no " +
        "other conversation (POST /v1/conversations answers 409 `conflict` with `details.reason` `identity_closed`) and " +
        "reads no other, for the widget's days kept on the device (`features.keepDays`), and is never opened again. Only " +
        "while the id owns this conversation and no other, whatever its state: otherwise 409 with `details.reason` " +
        "`other_conversations`, and nothing changes. Again for the same conversation: its end as set then. 403 for a " +
        "signed-in user, whose conversations follow their account.",
      auth: "session",
      response: { status: 200, schema: ClosedIdentity },
    },
    async (c) => {
      if (c.get("session").subjectKind !== "anonymous") throw forbidden("only an anonymous visitor's id is closed to one conversation");
      const conv = await ownedConversationOr404(c, param(c, "id"));
      const until = await closeIdentity(sql, owner(c), conv.id, c.get("widget").features.keepDays ?? KEEP_DAYS_DEFAULT);
      if (!until) throw conflictBecause("this visitor id has other conversations: start this one under a new id", "other_conversations");
      c.header("Cache-Control", "no-store");
      return c.json({ conversationId: conv.id, until: until.toISOString() } satisfies ClosedIdentity);
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/revoke-identity",
      tag: "Chat",
      summary: "End this conversation's anonymous visitor id",
      description:
        "The visitor deleted the conversation from their device, or chose not to keep it there (1.0.55): the session's " +
        "anonymous id ends, closed to the conversation or not, and is never opened again. It gets no session any more " +
        "(POST /v1/sessions answers 409 with `details.reason` `identity_ended`) and its sessions are refused on every " +
        "route (401 `unauthorized`, `details.reason` `identity_ended`; open event streams end), so a copy of it reads " +
        "nothing. The conversation stays on the server under the site's rules. 409 with `details.reason` " +
        "`request_waiting` (1.0.56) while a request for a person waits, or a person answers, in the conversation, or one was " +
        "asked for in another conversation of the id: the reply is read with that id, so it ends later, after the widget's " +
        "days kept on the device (`features.keepDays`) or when its closure says. Until then it starts no other " +
        "conversation, and an id that has this one only is closed to it, as by close-identity. 403 for a " +
        "signed-in user.",
      auth: "session",
      response: { status: 204, description: "Ended" },
    },
    async (c) => {
      if (c.get("session").subjectKind !== "anonymous") throw forbidden("only an anonymous visitor's id is ended");
      const conv = await ownedConversationOr404(c, param(c, "id"));
      if (!(await revokeIdentity(sql, owner(c), conv.id, c.get("widget").features.keepDays ?? KEEP_DAYS_DEFAULT))) throw requestWaiting();
      return c.body(null, 204);
    },
  );

  route(
    app,
    {
      method: "get",
      path: "/v1/conversations/{id}/messages",
      tag: "Chat",
      summary: "List messages (oldest first; page backwards with cursor)",
      description: "An answer still being written has `status: streaming` and its `runId`: follow it with GET /v1/runs/{runId}/events.",
      auth: "session",
      query: Page,
      response: { status: 200, schema: MessageList },
    },
    async (c, { query }) => {
      const conv = await ownedConversationOr404(c, param(c, "id"));
      const rows = await listMessages(sql, conv.tenant_id, conv.id, query.limit + 1, query.cursor ?? null);
      // rows are oldest-first; an extra row means there is an older page.
      const hasMore = rows.length > query.limit;
      const items = hasMore ? rows.slice(1) : rows;
      const body: MessageList = { items: items.map(toMessage), nextCursor: hasMore ? pageCursor(items[0]!) : null };
      return c.json(body);
    },
  );

  /** Images are accepted when the widget allows attachments and the assistant's model can see them. */
  const imagesOn = (widget: { tenant_id: string; features: { attachments?: boolean } }, modelAlias: string) =>
    widget.features.attachments === true && s.models.forTenant(widget.tenant_id).supportsVision(modelAlias);
  /** Files are read as text, so any language model can use them (not the built-in extractive mode). */
  const filesOn = (widget: { tenant_id: string; features: { attachments?: boolean } }, modelAlias: string) =>
    widget.features.attachments === true && s.models.forTenant(widget.tenant_id).hasLanguageModel(modelAlias);

  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/attachments",
      tag: "Chat",
      summary: "Upload an image or a file to send with the next question",
      description:
        "The request body is the file itself, with an optional `?name=` (the file name, also used to tell text formats apart). " +
        "Images: PNG, JPEG, GIF or WebP, at most 3.75 MiB, when the assistant's model can see images. " +
        "Files: PDF, Word (.docx), plain text, Markdown or CSV, at most 10 MiB; their text is read once on upload and " +
        "the model reads that text (also in later questions of the conversation). Types are detected from the bytes. " +
        "Send the returned id in `attachmentIds` of POST /runs. Uploads not sent within 24 hours are deleted. " +
        "Only when the widget enables attachments. Like a question, it needs the privacy acknowledgement when the widget asks " +
        "for one (428 `privacy_ack_required`, before the file is read or stored).",
      auth: "session",
      query: UploadQuery,
      rawBody: [...ATTACHMENT_MEDIA_TYPES],
      response: { status: 201, schema: Attachment },
    },
    async (c, { query }) => {
      const sess = c.get("session");
      const widget = c.get("widget");
      const conv = await ownedConversationOr404(c, param(c, "id"));
      // The site's assistant of now: the one whose model reads the files, and the one the widget's settings offer them for.
      const assistant = await getAssistant(sql, widget.tenant_id, widget.assistant_id);
      // While a person handles the conversation, with files to a person on (1.0.50), the person sees what is sent: no
      // model has to read it.
      const toPerson = conv.mode === "human" && widget.features.attachmentsToPerson === true;
      if (!assistant || (widget.features.attachments !== true && !toPerson)) throw new ApiError(ErrorCode.FilesUnavailable, "attachments are not enabled for this assistant");
      // Before the file is read or stored, or counted against the visitor's allowance.
      requireAck(c, conv);
      await s.limiter.hit(`att:sub:${sess.widgetId}:${sess.subjectId}`, 30, 3600);
      await s.limiter.hit(`att:ip:${c.get("clientIp")}`, s.cfg.UPLOADS_PER_HOUR_IP, 3600);
      const data = new Uint8Array(await c.req.arrayBuffer());
      if (!data.byteLength) throw new ApiError(ErrorCode.FileEmpty, "the file is empty");
      const name = cleanName(query.name);
      const image = sniffImage(data);
      if (image) {
        if (!toPerson && !imagesOn(widget, assistant.model_alias)) throw new ApiError(ErrorCode.FilesUnavailable, "this assistant cannot read images");
        if (data.byteLength > ATTACHMENT_MAX_BYTES) throw tooLarge("image larger than 3.75 MiB", ATTACHMENT_MAX_BYTES);
        // Stored without what the picture says about where and when it was taken, or the camera (EXIF, XMP, text
        // chunks); a damaged picture, or one too large to draw, is refused before it counts.
        let clean: Uint8Array;
        try {
          clean = withoutMetadata(data, image);
        } catch (err) {
          if (!(err instanceof ImageRefused)) throw err;
          if (err.reason === "too_large") throw new ApiError(ErrorCode.FileTooLarge, err.message, { pixels: MAX_IMAGE_PIXELS });
          throw new ApiError(ErrorCode.FileUnreadable, "the image is damaged: take or save it again");
        }
        await storageQuota(conv.tenant_id, clean.byteLength);
        await dailyUploadBytes(c, data.byteLength);
        const att = await storeAttachment({ tenantId: conv.tenant_id, conversationId: conv.id, mediaType: image, name: storedName(name, image), data: clean });
        return c.json(att, 201);
      }
      if (!toPerson && !filesOn(widget, assistant.model_alias)) throw new ApiError(ErrorCode.FilesUnavailable, "this assistant cannot read files: attach an image (PNG, JPEG, GIF or WebP)");
      if (data.byteLength > ATTACHMENT_FILE_MAX_BYTES) throw tooLarge("file larger than 10 MiB", ATTACHMENT_FILE_MAX_BYTES);
      await storageQuota(conv.tenant_id, data.byteLength);
      // A visitor who leaves (closes the page, cancels the upload) frees their place in the reading queue.
      // To a person, a scanned or password-protected document still goes (without text: they open it themselves).
      const file = await readFileText(data, { name, contentType: c.req.header("content-type") ?? "", signal: c.req.raw.signal, textOptional: toPerson });
      // Only a file that could be read counts towards the visitor's daily bytes.
      await dailyUploadBytes(c, data.byteLength);
      // With PII masking on, the model and the stored copy only ever see the masked text.
      const text = assistant.redact_pii ? redactPii(file.text) : file.text;
      const att = await storeAttachment({ tenantId: conv.tenant_id, conversationId: conv.id, mediaType: file.mediaType, name: storedName(name ?? "file", file.mediaType), data, text, truncated: file.truncated });
      return c.json(att, 201);
    },
  );

  route(
    app,
    {
      method: "get",
      path: "/v1/conversations/{id}/attachments/{attachmentId}",
      tag: "Chat",
      summary: "Download an attached image or file",
      auth: "session",
      response: { status: 200, description: "The image (shown inline) or file (downloaded)", contentType: "*/*" },
    },
    async (c) => {
      const conv = await ownedConversationOr404(c, param(c, "id"));
      const a = await getAttachmentData(sql, conv.tenant_id, conv.id, param(c, "attachmentId"));
      if (!a) throw notFound("attachment");
      // Never kept by the browser: a conversation deleted from the device must not stay in its cache (as the console's).
      return attachmentResponse(a, "private, no-store");
    },
  );

  route(
    app,
    {
      method: "delete",
      path: "/v1/conversations/{id}/attachments/{attachmentId}",
      tag: "Chat",
      summary: "Remove an attachment that was not sent yet",
      auth: "session",
      response: { status: 204, description: "Deleted" },
    },
    async (c) => {
      const conv = await ownedConversationOr404(c, param(c, "id"));
      if (!(await deleteUnsentAttachment(sql, conv.tenant_id, conv.id, param(c, "attachmentId")))) throw notFound("attachment");
      return c.body(null, 204);
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/runs",
      tag: "Chat",
      summary: "Ask a question (starts a streaming run)",
      description:
        "Stores the user message and starts generating the answer. Follow progress on GET /v1/runs/{id}/events. " +
        "Only one answer may be in progress per conversation (409 `run_active`); once its answer is complete (`message.completed`) " +
        "the next question is accepted, while that run may still add suggestions. Sending the same idempotencyKey again returns the original run. " +
        "When the widget asks visitors to acknowledge its privacy notice, a conversation without that acknowledgement gets 428 " +
        "`privacy_ack_required` (in either mode) with the text and links to show in `details`: acknowledge with POST /v1/conversations/{id}/privacy-ack, then ask again. " +
        "While the widget is paused, 403 `widget_paused` (a conversation a person handles gets 409 `human_mode` as usual).",
      auth: "session",
      body: CreateRunRequest,
      response: { status: 202, schema: CreateRunResponse },
    },
    async (c, { body }) => {
      const sess = c.get("session");
      const widget = c.get("widget");
      const conv = await ownedConversationOr404(c, param(c, "id"));

      if (body.idempotencyKey) {
        const existing = await runOfKey(conv.id, body.idempotencyKey);
        if (existing) return c.json(await runResponse(existing), 202);
      }
      // A paused widget answers nothing: no acknowledgement to ask for first. A cached pause is confirmed on the database
      // (resumed on another instance: taken at once); the question is checked on the database again below.
      if (conv.mode !== "human" && widget.paused_at && (await widgetPausedNow(sql, widget.tenant_id, widget.id))) throw widgetPaused();
      // In either mode, as /messages: the acknowledgement first.
      requireAck(c, conv);
      if (conv.mode === "human") {
        throw conflictBecause("a person is handling this conversation; send messages with POST /v1/conversations/{id}/messages", "human_mode", { mode: "human" });
      }
      const created = await startAnswer(s, {
        widget,
        conv,
        content: body.content,
        attachmentIds: body.attachmentIds,
        idempotencyKey: body.idempotencyKey,
        context: cleanContext(body.context),
        clientTools: body.clientTools,
        subject: { id: sess.subjectId, kind: sess.subjectKind, name: sess.subjectName, email: sess.subjectEmail ?? null },
        access: sess.access,
        locale: sess.locale ?? widget.default_locale,
        limits: { subject: `${sess.widgetId}:${sess.subjectId}`, address: c.get("clientIp") },
        requestId: c.get("requestId"),
      });
      if ("replay" in created) return c.json(await runResponse(created.replay), 202);
      const res: CreateRunResponse = { run: toRun(created.run), userMessage: toMessage(created.userMessage) };
      return c.json(res, 202);
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/privacy-ack",
      tag: "Chat",
      summary: "Acknowledge the privacy notice",
      description:
        "Records that the visitor read the widget's privacy notice (not a consent) on the conversation, with the server's time of this call: " +
        "a client that keeps an acknowledgement given earlier sends it before the first question of each conversation, so the time is when the " +
        "conversation started with it. A time sent by the client is never used. " +
        "`version` is the one shown (public config `privacyAck.version`, or the 428 `privacy_ack_required`); an older version " +
        "gets 428 again with the current text. A widget that asks for nothing answers `required: false` and records nothing. " +
        "Acknowledging the same version again keeps the first time, unless the widget asks again after some days and they have passed.",
      auth: "session",
      body: PrivacyAckRequest,
      response: { status: 200, schema: PrivacyAckResult },
    },
    async (c, { body }) => {
      const sess = c.get("session");
      const widget = c.get("widget");
      const conv = await ownedConversationOr404(c, param(c, "id"));
      const ack = privacyAckOf(widget);
      if (!ack) return c.json({ required: false, version: null, acknowledgedAt: null } satisfies PrivacyAckResult);
      if (!ackAccepts(ack, sess.locale, body.version)) throw privacyAckRequired(ackNotice(ack, sess.locale, widget.default_locale));
      // The version of the notice this visitor is shown, also when the browser sent the one 1.0.49 gave it.
      const version = ackVersion(ack, sess.locale);
      let at = conv.privacy_ack_at ?? null;
      if (!ackGiven(conv, ack, sess.locale)) {
        // One at a time per conversation: two tabs acknowledging at once keep the first time.
        at = await recordAck(sql, conv, ack, sess.locale);
      }
      return c.json({ required: true, version, acknowledgedAt: iso(at!) } satisfies PrivacyAckResult);
    },
  );

  /** The run a conversation has for a question's key. */
  async function runOfKey(conversationId: string, key: string): Promise<RunRow | undefined> {
    const rows = await sql<RunRow[]>`SELECT * FROM runs WHERE conversation_id = ${conversationId} AND idempotency_key = ${key}`;
    return rows[0];
  }

  /** Stops a run in progress; one that ended stays as it is. */
  async function stopRun(c: Context<AppEnv>, run: RunRow): Promise<Run> {
    if (run.status === "queued" || run.status === "running") {
      // Local executor aborts now; an executor on another instance sees the status on its next heartbeat.
      if (!s.executor.cancelLocal(run.id)) {
        await sql`UPDATE runs SET status = 'cancelled' WHERE id = ${run.id} AND status IN ('queued', 'running')`;
      }
    }
    return toRun(await ownedRunOr404(c, run.id));
  }

  async function runResponse(run: RunRow): Promise<CreateRunResponse> {
    const msg = (await getMessage(sql, run.tenant_id, run.user_message_id)) as MessageRow;
    return { run: toRun(run), userMessage: toMessage(msg) };
  }

  route(
    app,
    {
      method: "get",
      path: "/v1/runs/{id}",
      tag: "Chat",
      summary: "Get a run",
      auth: "session",
      response: { status: 200, schema: Run },
    },
    async (c) => c.json(toRun(await ownedRunOr404(c, param(c, "id")))),
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/runs/{id}/cancel",
      tag: "Chat",
      summary: "Stop generating",
      auth: "session",
      response: { status: 202, schema: Run },
    },
    async (c) => {
      const run = await ownedRunOr404(c, param(c, "id"));
      return c.json(await stopRun(c, run), 202);
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/runs/cancel",
      tag: "Chat",
      summary: "Stop generating, by the question's key",
      description:
        "As POST /v1/runs/{id}/cancel, for a question whose answer never reached the client: it names the `idempotencyKey` it was " +
        "sent with. 404 when the conversation has no question with that key; none is asked by this request.",
      auth: "session",
      body: StopRunRequest,
      response: { status: 202, schema: Run },
    },
    async (c, { body }) => {
      const conv = await ownedConversationOr404(c, param(c, "id"));
      const run = await runOfKey(conv.id, body.idempotencyKey);
      if (!run) throw notFound("run");
      return c.json(await stopRun(c, run), 202);
    },
  );

  route(
    app,
    {
      method: "get",
      path: "/v1/runs/{id}/events",
      tag: "Chat",
      summary: "Stream run events (Server-Sent Events)",
      description:
        "Each frame has `id: <seq>`, `event: <type>` and `data: <RunEvent JSON>`. Reconnect with the Last-Event-ID " +
        "header (or ?after=<seq>) to resume without gaps. The stream closes after run.completed, run.failed or run.cancelled.",
      auth: "session",
      query: EventsQuery,
      response: { status: 200, description: "text/event-stream of RunEvent", contentType: "text/event-stream" },
    },
    async (c, { query }) => {
      const run = await ownedRunOr404(c, param(c, "id"));
      const header = Number.parseInt(c.req.header("last-event-id") ?? "", 10);
      const after = Number.isFinite(header) && header >= 0 ? header : (query.after ?? 0);
      const close = openStream(c, "run");
      c.header("Cache-Control", "no-store");
      c.header("X-Accel-Buffering", "no");

      return eventStream(c, SSE_MAX_MS, async (stream) => {
        // Events arrive with their content (from this instance or in the notification); the
        // table is read to catch up at the start, after a gap or for an event too large to deliver.
        const inbox = new RunEventInbox(after);
        let wake: (() => void) | null = null;
        const unsubscribe = s.bus.subscribe(run.id, (a) => {
          inbox.add(a);
          wake?.();
        });
        let closed = false;
        stream.onAbort(() => {
          closed = true;
          wake?.();
        });
        const started = Date.now();
        let lastWrite = Date.now();
        const allowed = accessCheck(c);
        let refused = false;
        /** Write events in order; true after the final one, or when the visitor may no longer follow them. */
        const write = async (events: RunEvent[]): Promise<boolean> => {
          if (events.length && !(await allowed(true))) return (refused = true);
          for (const e of events) {
            await stream.writeSSE({ id: String(e.seq), event: e.type, data: JSON.stringify(e) });
            inbox.sent(e.seq);
            lastWrite = Date.now();
            if (isTerminalEvent(e.type)) return true;
          }
          return false;
        };
        try {
          // A new stream or a resume (Last-Event-ID) starts from the table.
          inbox.add({ runId: run.id, seq: null, event: null });
          while (!closed && Date.now() - started < SSE_MAX_MS) {
            if (await write(inbox.take())) return;
            if (inbox.needsRead) {
              if (await write(await s.bus.since(run.id, inbox.reading()))) return;
              continue;
            }
            if (!(await allowed(false))) return;
            if (Date.now() - lastWrite >= SSE_KEEPALIVE_MS) {
              await stream.write(": keepalive\n\n");
              lastWrite = Date.now();
            }
            const woke = await new Promise<boolean>((resolve) => {
              const t = setTimeout(() => resolve(false), SSE_POLL_MS);
              wake = () => {
                clearTimeout(t);
                resolve(true);
              };
            });
            wake = null;
            if (woke || closed) continue;
            // Nothing for a while: a notification may have been lost, or the run's executor stopped
            // after the run ended but before its final event, which the widget would wait for forever.
            const state = await s.bus.lastEvent(run.id, RUN_ENDED_MS);
            if (!state) return;
            if (state.seq > inbox.last) inbox.add({ runId: run.id, seq: state.seq, event: null });
            // Resumed after the final event: nothing more will come.
            else if (state.final) return;
            else if (state.abandoned) {
              await write([await endedWithoutFinalEvent(run.id, inbox.last + 1, state.status)]);
              return;
            }
          }
        } finally {
          unsubscribe();
          close();
        }
      });
    },
  );

  /** The final event of a run that ended without one (its executor stopped first); sent, not stored. */
  async function endedWithoutFinalEvent(runId: string, seq: number, status: string): Promise<RunEvent> {
    const ts = new Date().toISOString();
    // The answer was stored as complete before its final event was lost: it did complete.
    if (status === "completed") return { seq, runId, type: "run.completed", data: { usage: null }, ts } as RunEvent;
    const [r] = await sql<({ error_code: string | null } & EndedRun)[]>`
      SELECT r.error_code, (SELECT content FROM messages WHERE id = r.user_message_id) AS question, r.context->>'locale' AS locale,
        (SELECT default_locale FROM widgets WHERE id = r.widget_id) AS default_locale,
        (SELECT w.answer_languages FROM widgets w WHERE w.id = r.widget_id) AS answer_languages,
        (SELECT a.style->>'address' FROM widgets w JOIN assistants a ON a.id = w.assistant_id WHERE w.id = r.widget_id) AS address,
        (SELECT m.tool_calls FROM messages m WHERE m.id = r.assistant_message_id AND m.status <> 'complete') AS tool_calls
      FROM runs r WHERE r.id = ${runId}`;
    const steps = r ? lostRunSteps(r) : "";
    if (status === "cancelled") {
      // Cut off by a pause of the widget: said as its executor says it, so the widget shows the paused screen.
      const data = r?.error_code === "widget_paused" ? { reason: "widget_paused", message: pausedRunMessage(r) } : steps ? { message: steps } : {};
      return { seq, runId, type: "run.cancelled", data, ts } as RunEvent;
    }
    s.log.warn({ runId, status }, "run ended without a final event; the stream ends it as executor_lost");
    return { seq, runId, type: "run.failed", data: { code: "executor_lost", message: lostRunMessage(r ?? { question: null, locale: null, default_locale: null }) }, ts } as RunEvent;
  }

  route(
    app,
    {
      method: "post",
      path: "/v1/messages/{id}/feedback",
      tag: "Chat",
      summary: "Rate an answer",
      auth: "session",
      body: FeedbackRequest,
      response: { status: 204, description: "Recorded" },
    },
    async (c, { body }) => {
      if (!c.get("widget").features.feedback) throw badRequest("feedback is disabled for this widget");
      const sess = c.get("session");
      const msg = await getMessage(sql, sess.tenantId, param(c, "id"));
      // One answer for a message that is not there, is not an answer, or is in a conversation of someone else.
      const mine = msg?.role === "assistant" && (await getOwnedConversation(sql, owner(c), msg.conversation_id));
      if (!msg || !mine) throw notFound("message");
      const assistant = await getAssistant(sql, sess.tenantId, c.get("widget").assistant_id);
      const comment = body.comment ? (assistant?.redact_pii ? redactPii(body.comment) : body.comment) : null;
      await setFeedback(sql, sess.tenantId, msg.id, body.rating, comment);
      void emitWebhook(sql, sess.tenantId, "feedback.submitted", {
        conversationId: msg.conversation_id,
        messageId: msg.id,
        rating: body.rating,
        comment,
        answer: msg.content,
        subject: { id: sess.subjectId, kind: sess.subjectKind, name: sess.subjectName },
      }).catch((err) => s.log.warn({ err }, "webhook enqueue failed"));
      return c.body(null, 204);
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/runs/{id}/tool-results",
      tag: "Chat",
      summary: "Answer a tool.input_required event",
      description:
        "Send the result of a page tool (`output`, optional `isError`) or the visitor's decision on an action " +
        "(`approved`). Each call id can be answered once, while the run waits for it, and the answer applies to that call only: " +
        "a later call, even of the same tool with the same arguments, asks again. While the widget is paused it is still accepted (204): the run then ends with " +
        "run.cancelled (reason `widget_paused`) without performing the action or calling the model again.",
      auth: "session",
      body: ToolResultRequest,
      response: { status: 204, description: "Accepted" },
    },
    async (c, { body }) => {
      const run = await ownedRunOr404(c, param(c, "id"));
      if (run.status !== "running") throw conflictBecause("the run is not waiting for input", "not_waiting");
      const data = { approved: body.approved ?? null, output: body.output ?? null, isError: body.isError ?? false };
      // Only questions the run recorded are answered, once, while it waits (runs/inputs.ts).
      const outcome = await answerQuestion(sql, run.id, body.callId, data);
      if (outcome === "answered") throw conflictBecause("this tool call was already answered", "already_answered");
      if (outcome === "closed") throw conflictBecause("the run is not waiting for input", "not_waiting");
      if (outcome === "unknown") throw notFound("tool call");
      return c.body(null, 204);
    },
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/handoff",
      tag: "Chat",
      summary: "Ask for a human",
      description:
        "Marks the conversation for human follow-up and notifies the team through the `handoff.requested` webhook " +
        "(transcript and summary included). Returns the message to show the visitor. Asking again while the request is open keeps its time " +
        "(the place in the queue) and reason, and notifies the team again at most every 10 minutes. After a hand-back it keeps the " +
        "hand-back time and the first reason and notifies the team; after a resolve it is a new request. " +
        "Like a question, it needs the privacy acknowledgement when the widget asks for one (428 `privacy_ack_required`). " +
        "While the widget is paused a request is still taken (a person can help), and the webhook's `summary` is null (no model is called). " +
        "1.0.47: `proposalId` accepts the assistant's offer of a person (a message with `handoffProposed`; 400 for any other message): " +
        "the request takes its reason. A new wait (a new request, or back in the queue) ends at `expiresAt` unless a person joins, and " +
        "every open tab gets `conversation.updated`. 1.0.55: `teamId`, the group chosen on the card (null: the general queue): its hours and its " +
        "members decide whether someone can answer, and when nobody can, the result carries its `contacts`; a group the assistant does " +
        "not offer is 409 `team_not_offered` (nothing is recorded). 1.0.56, when the organization lets requests find their group by themselves " +
        "(`handoff.auto` in the settings): without `teamId` the request goes to the group that clearly fits what the visitor wrote, the result names it (`team`) and " +
        "carries the card to change it (`change`), which a `teamId` sent while nobody has taken the request does; with `ask`, the visitor is asked first where they " +
        "must be: 409 `handoff_ask` with the `card` (nothing is recorded, and it does not count as a request: the limit on cards is ten times as wide). " +
        "`change` with the `teamId` chosen on the `change` card moves only a request that waits: 409 `handoff_not_waiting` once it does not.",
      auth: "session",
      body: HandoffRequest,
      response: { status: 200, schema: HandoffResult },
    },
    async (c, { body }) => {
      const sess = c.get("session");
      const widget = c.get("widget");
      const conv = await ownedConversationOr404(c, param(c, "id"));
      // The site's assistant of now, whose card and groups the visitor sees, not the one the conversation started with.
      const assistant = await getAssistant(sql, widget.tenant_id, widget.assistant_id);
      if (!assistant?.handoff.enabled) throw badRequest("human handoff is not enabled for this assistant");
      requireAck(c, conv);
      const count = async (tx?: Parameters<typeof s.limiter.hit>[3]) => {
        await s.limiter.hit(`handoff:sub:${sess.widgetId}:${sess.subjectId}`, 10, 3600, tx);
        await s.limiter.hit(`handoff:ip:${sess.widgetId}:${c.get("clientIp")}`, s.cfg.HANDOFFS_PER_HOUR_IP, 3600, tx);
      };
      // The person button that may only open a card (1.0.56, `ask`) asks nobody: it has its own, wider limits, and counts as
      // a request when it makes one.
      if (body.ask) {
        await s.limiter.hit(`handoff:ask:${sess.widgetId}:${sess.subjectId}`, 10 * CARDS_PER_HANDOFF, 3600);
        await s.limiter.hit(`handoff:askip:${sess.widgetId}:${c.get("clientIp")}`, s.cfg.HANDOFFS_PER_HOUR_IP * CARDS_PER_HANDOFF, 3600);
      } else await count();
      // An offer of the assistant the visitor accepts: asked during an answer, as without a confirmation, with its reason.
      let proposal: { reason: string | null } | null = null;
      if (body.proposalId) {
        const [m] = await sql<{ reason: string | null }[]>`
          SELECT reason FROM handoff_proposals
          WHERE tenant_id = ${conv.tenant_id} AND conversation_id = ${conv.id} AND message_id = ${body.proposalId}`;
        if (!m) throw badRequest("proposalId is not an offer of a person in this conversation");
        proposal = m;
      }
      const result = await requestHandoff(
        { sql, models: s.models, log: s.log, bus: s.bus },
        {
          tenantId: conv.tenant_id,
          conversationId: conv.id,
          assistant,
          reason: body.reason ? (assistant.redact_pii ? redactPii(body.reason) : body.reason) : (proposal?.reason ?? null),
          trigger: proposal ? "assistant" : "visitor",
          subject: { id: sess.subjectId, kind: sess.subjectKind, name: sess.subjectName, email: sess.subjectEmail ?? null },
          asker: owner(c),
          locales: [sess.locale, widget.default_locale],
          // The group chosen on the card (1.0.55); absent: no card with groups was shown.
          teamId: body.teamId,
          proposalId: body.proposalId ?? null,
          ask: body.ask,
          count: body.ask ? count : undefined,
          change: body.change,
        },
      );
      return c.json(result);
    },
  );
  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/handoff/cancel",
      tag: "Chat",
      summary: "Cancel my request for a human",
      description:
        "1.0.47. Ends the open request for a person: the conversation's `handoffEnded` becomes `cancelled`, every open tab gets " +
        "`conversation.updated`, and the team gets the `handoff.cancelled` webhook (the inbox lists it as closed). Without an open " +
        "request (none, already ended, or a person joined) nothing changes. Returns the conversation as it is then.",
      auth: "session",
      response: { status: 200, schema: Conversation },
    },
    async (c) => {
      const conv = await ownedConversationOr404(c, param(c, "id"));
      return c.json(toConversation(await cancelRequest({ sql, bus: s.bus, log: s.log }, conv)));
    },
  );
  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/handoff/contact",
      tag: "Chat",
      summary: "Leave a contact for the team",
      description:
        "1.0.49, only with the widget's `contactForm` on (else 403 `contact_form_off`). Where the visitor would only get the " +
        "office's contacts (after the wait limit, or outside operator hours when a request is not passed on), they leave an " +
        "e-mail address or a phone number and an optional short message. It is stored with the request for a person (a new " +
        "one when none is open, also outside operator hours; no limit on the wait), shown in the console Inbox and sent in the " +
        "`handoff.requested` webhook as `contact`; it is deleted with the conversation. Needs the privacy acknowledgement " +
        "like a question (428 `privacy_ack_required`). When a person already joined, nothing is stored (409 `handoff_taken`): " +
        "the visitor writes to them in the chat. Limits (429): 3 contacts per conversation and `CONTACTS_PER_HOUR_IP` per client " +
        "IP per hour, besides the visitor's requests for a person. 1.0.55: `teamId`, the group chosen on the card the form follows " +
        "(null: the general queue): a new request goes to it, with its contacts in the result. A group the assistant does not offer " +
        "(deleted meanwhile, or not asking first) is 409 `team_not_offered`: nothing is stored, and the widget asks again.",
      auth: "session",
      body: HandoffContactRequest,
      response: { status: 200, schema: HandoffResult },
    },
    async (c, { body }) => {
      const sess = c.get("session");
      const widget = c.get("widget");
      const conv = await ownedConversationOr404(c, param(c, "id"));
      if (widget.features.contactForm !== true) throw forbidden("the leave-a-contact form is off for this widget", { reason: "contact_form_off" });
      const assistant = await getAssistant(sql, widget.tenant_id, widget.assistant_id);
      if (!assistant?.handoff.enabled) throw badRequest("human handoff is not enabled for this assistant");
      requireAck(c, conv);
      if (conv.mode === "human") throw handoffTaken();
      // Shares the limit of requests for a person (a contact is one); each one notifies the team, so also per
      // conversation and per client IP (new anonymous visitors are cheap).
      await s.limiter.hit(`handoff:sub:${sess.widgetId}:${sess.subjectId}`, 10, 3600);
      await s.limiter.hit(`handoff:ip:${sess.widgetId}:${c.get("clientIp")}`, s.cfg.HANDOFFS_PER_HOUR_IP, 3600);
      await s.limiter.hit(`contact:conv:${conv.id}`, 3, 3600);
      await s.limiter.hit(`contact:ip:${c.get("clientIp")}`, s.cfg.CONTACTS_PER_HOUR_IP, 3600);
      const result = await requestHandoff(
        { sql, models: s.models, log: s.log, bus: s.bus },
        {
          tenantId: conv.tenant_id,
          conversationId: conv.id,
          assistant,
          reason: null,
          trigger: "visitor",
          subject: { id: sess.subjectId, kind: sess.subjectKind, name: sess.subjectName, email: sess.subjectEmail ?? null },
          asker: owner(c),
          locales: [sess.locale, widget.default_locale],
          contact: {
            email: body.email ?? null,
            phone: body.phone ?? null,
            message: body.message ? (assistant.redact_pii ? redactPii(body.message) : body.message) : null,
            at: new Date().toISOString(),
          },
          // The group chosen on the card the form follows (1.0.55); absent: no card with groups.
          teamId: body.teamId,
        },
      );
      return c.json(result);
    },
  );
  route(
    app,
    {
      method: "post",
      path: "/v1/conversations/{id}/messages",
      tag: "Chat",
      summary: "Send a message to the person handling the conversation",
      description:
        "Only in `human` mode (after someone on the team joined). Stores the message without generating an AI answer; " +
        "replies arrive on GET /v1/conversations/{id}/events. In `assistant` mode use POST /runs (this returns 409). " +
        "Like a question, it needs the privacy acknowledgement when the widget asks for one (428 `privacy_ack_required`, in either mode). " +
        "It goes on while the widget is paused.",
      auth: "session",
      body: PostMessageRequest,
      response: { status: 201, schema: Message },
    },
    async (c, { body }) => {
      const sess = c.get("session");
      const conv = await ownedConversationOr404(c, param(c, "id"));
      requireAck(c, conv);
      if (conv.mode !== "human") throw conflictBecause("nobody from the team has joined; ask with POST /v1/conversations/{id}/runs", "assistant_mode", { mode: "assistant" });
      if (body.attachmentIds?.length && c.get("widget").features.attachmentsToPerson !== true) {
        throw new ApiError(ErrorCode.FilesUnavailable, "files to a person are not enabled for this widget");
      }
      await s.limiter.hit(`msg:sub:${sess.widgetId}:${sess.subjectId}`, 30, 60);
      await s.limiter.hit(`msg:ip:${sess.widgetId}:${c.get("clientIp")}`, s.cfg.MESSAGES_PER_MINUTE_IP, 60);
      const msg = await postVisitorMessage(s, {
        conv,
        content: body.content,
        attachmentIds: body.attachmentIds,
        subject: { id: sess.subjectId, kind: sess.subjectKind, name: sess.subjectName },
      });
      return c.json(toMessage(msg), 201);
    },
  );

  route(
    app,
    {
      method: "get",
      path: "/v1/conversations/{id}/events",
      tag: "Chat",
      summary: "Stream conversation events (Server-Sent Events)",
      description:
        "Messages written outside a run (a person on the team, or the visitor in another tab) and conversation changes " +
        "(`conversation.updated`, e.g. when a person joins or hands back to the assistant). Each frame has `id: <position>`, an opaque " +
        "string, also the first line (`: ready`); reconnect with Last-Event-ID (preferably; or ?after=) set to the last one read to " +
        "resume. Without either, the stream starts with new events only. `data.id` is the event's own id, the same each time it is " +
        "sent while SECRET_KEY is unchanged. " +
        "The server closes the stream after a few minutes; reconnect to continue.",
      auth: "session",
      query: ConversationEventsQuery,
      response: { status: 200, description: "text/event-stream of ConversationEvent", contentType: "text/event-stream" },
    },
    async (c, { query }) => {
      const conv = await ownedConversationOr404(c, param(c, "id"));
      const tenantId = owner(c).tenantId;
      let last =
        (await resumeFrom(tenantId, conv.id, c.req.header("last-event-id"))) ??
        (await resumeFrom(tenantId, conv.id, query.after)) ??
        (await s.bus.lastConversationEventId(conv.id));
      const close = openStream(c, "follow");
      c.header("Cache-Control", "no-store");
      c.header("X-Accel-Buffering", "no");
      return eventStream(c, SSE_MAX_MS, async (stream) => {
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
        let lastWrite = Date.now();
        try {
          // Tell the client where it starts, so a reconnect can resume from here.
          await stream.write(`: ready\nid: ${ids.position(tenantId, last)}\n\n`);
          const allowed = accessCheck(c);
          while (!closed && Date.now() - started < SSE_MAX_MS) {
            dirty = false;
            const events = await s.bus.conversationSince(conv.id, last);
            if (!(await allowed(events.length > 0))) return;
            for (const e of events) {
              const sent: ConversationEvent & { id: string } = { ...e, id: ids.event(tenantId, e.id) };
              await stream.writeSSE({ id: ids.position(tenantId, e.id), event: e.type, data: JSON.stringify(sent) });
              last = e.id;
              lastWrite = Date.now();
            }
            if (Date.now() - lastWrite >= SSE_KEEPALIVE_MS) {
              await stream.write(": keepalive\n\n");
              lastWrite = Date.now();
            }
            if (dirty || closed) continue;
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, SSE_POLL_MS * 2);
              wake = () => {
                clearTimeout(t);
                resolve();
              };
            });
            wake = null;
          }
        } finally {
          unsubscribe();
          close();
        }
      });
    },
  );
}


/**
 * Channels: the address each provider calls (one per channel widget, the widget's id in the path), and the admin API
 * a console uses to connect a channel, check it, and see what was sent. Every feature is an API; pages stay thin.
 * A person limited to some sites (1.0.51, `widgetScope`): the routes of one channel (`/widgets/{id}/channel…`) and of
 * one conversation (`/conversations/{id}/channel…`) answer 404 outside their sites through siteScope (http/siteScope.ts),
 * as every route of one site or conversation does; the lists here filter by their sites themselves.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  ChannelActionResult,
  ChannelAdapterList,
  ChannelConnection,
  ChannelConnectionInput,
  ChannelGenerated,
  ChannelList,
  ChannelSimulateRequest,
  ChannelTestRequest,
  ChannelThreadList,
  ChannelThreadQuery,
  ChannelUnsaved,
  ConversationChannel,
  ConversationChannelQuery,
  type ChannelThread,
} from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import type { Connection } from "../../channels/adapter.js";
import { adapterInfo, adapterOf, ADAPTERS } from "../../channels/adapters/index.js";
import { hmacSha256Hex } from "../../channels/adapters/http.js";
import { SIMULATOR_SIGNATURE } from "../../channels/adapters/simulator.js";
import {
  CHECK_ERROR,
  connectionDeps,
  generatedOf,
  getConnection,
  noReplyAfterJoined,
  noteConnection,
  previewConnection,
  registerConnection,
  registerIfStale,
  sameConnection,
  resolveConnection,
  saveConnection,
  saveLearned,
  SILENT,
  toChannelConnection,
  unregisterAll,
  type ConnectionRow,
} from "../../channels/store.js";
import { channelSubject, getWidget, listWidgets, toWidget, type WidgetRow } from "../../db/store.js";
import { badRequest, conflictBecause, notFound } from "../../lib/errors.js";
import { inSites } from "../../lib/siteFilter.js";
import { iso, isoOrNull } from "../../lib/time.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const A = "Admin: channels";

interface ThreadRowLite {
  id: string;
  widget_id: string;
  address: string;
  display_name: string | null;
  conversation_id: string | null;
  last_in_at: Date | null;
  opted_out_at: Date | null;
  provider: string;
  settings?: ConnectionRow["settings"] | null;
}

export function channelRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const tid = (c: Context<AppEnv>) => c.get("tenantId");
  const deps = () => connectionDeps(s);
  /** Only people who may reply to visitors see a person's address (a phone number). */
  const mayReply = (c: Context<AppEnv>) => can(c.get("actor"), "conversations:reply");
  const toThread = (r: ThreadRowLite, showAddress: boolean): ChannelThread => ({
    id: r.id,
    widgetId: r.widget_id,
    subjectId: channelSubject(r.id),
    provider: r.provider,
    address: showAddress ? r.address : null,
    displayName: showAddress ? r.display_name : null,
    conversationId: r.conversation_id,
    lastInAt: isoOrNull(r.last_in_at),
    optedOutAt: isoOrNull(r.opted_out_at),
  });

  // ------------------------------------------------------------------ the provider's calls

  const raw = async (c: Context<AppEnv>, method: "GET" | "POST") => ({
    method,
    url: new URL(c.req.url),
    headers: c.req.raw.headers,
    body: method === "POST" ? new Uint8Array(await c.req.arrayBuffer()) : new Uint8Array(),
  });
  const reply = (c: Context<AppEnv>, r: { status: number; body: string; contentType: string }) =>
    c.body(r.body, r.status as 200, { "content-type": r.contentType, "cache-control": "no-store" });

  route(
    app,
    {
      method: "get",
      path: "/v1/channels/{widgetId}/webhook",
      tag: "Channels",
      summary: "A provider's first handshake",
      description:
        "Answers the provider's verification request (WhatsApp: `hub.mode`, `hub.verify_token`, `hub.challenge`, the token compared in constant time) " +
        "with the challenge when the token matches; 403 otherwise, 404 for an unknown channel or one not connected. Also while the channel is off, so " +
        "the provider's console can be set up before it is switched on.",
      auth: "none",
      response: { status: 200, description: "The challenge, as text", contentType: "text/plain" },
    },
    async (c) => reply(c, await channelsOf(s).receive(param(c, "widgetId"), await raw(c, "GET"))),
  );

  route(
    app,
    {
      method: "post",
      path: "/v1/channels/{widgetId}/webhook",
      tag: "Channels",
      summary: "Messages from a provider",
      description:
        "The address a messaging provider calls with incoming messages. The call is checked first, in constant time, on the raw body (Telegram: " +
        "the `X-Telegram-Bot-Api-Secret-Token` header; WhatsApp: `X-Hub-Signature-256`, HMAC-SHA256 with the app secret; 401 when it does not " +
        "match), every message is stored (a repeated call is dropped by the message's id: Telegram's update_id, WhatsApp's message id), and only " +
        "then answered; the answers follow on the provider's API. While the channel is off (its widget paused) messages are stored and not " +
        "answered (the person reads the paused notice once, unless the pause hides the chat). 404 for an unknown channel or one not connected, " +
        "503 while its secrets cannot be read.",
      auth: "none",
      rawBody: ["application/json"],
      response: { status: 200, description: "Stored" },
    },
    async (c) => reply(c, await channelsOf(s).receive(param(c, "widgetId"), await raw(c, "POST"))),
  );

  // ------------------------------------------------------------------ admin

  async function channelWidget(c: Context<AppEnv>): Promise<WidgetRow> {
    const w = await getWidget(sql, tid(c), param(c, "id"));
    if (!w) throw notFound("widget");
    if ((w.kind ?? "website") !== "channel") throw conflictBecause("this widget is a website widget; channels connect to widgets of kind channel", "not_a_channel");
    return w;
  }

  async function connectionOf(c: Context<AppEnv>): Promise<{ widget: WidgetRow; row: ConnectionRow; conn: Connection; adapter: NonNullable<ReturnType<typeof adapterOf>> }> {
    const widget = await channelWidget(c);
    const row = await getConnection(sql, widget.tenant_id, widget.id);
    if (!row) throw notFound("channel connection");
    const adapter = adapterOf(row.provider);
    if (!adapter) throw conflictBecause(`this server has no adapter "${row.provider}"`, "unknown_provider");
    const conn = resolveConnection(adapter, row, deps());
    if (!conn) throw conflictBecause("the connection's secrets were saved under another SECRET_KEY: enter them again", "secret_unreadable");
    return { widget, row, conn, adapter };
  }

  /**
   * The connection to try: the values typed and not saved (`body.settings`, `body.secrets`) under the save's rules, or the
   * saved one. `saved`: what is tried is what is saved, so its result may be kept with the connection.
   */
  async function triedConnection(c: Context<AppEnv>, body: ChannelUnsaved) {
    if (!Object.keys(body.settings ?? {}).length && !Object.keys(body.secrets ?? {}).length) return { ...(await connectionOf(c)), saved: true };
    const widget = await channelWidget(c);
    const row = await getConnection(sql, widget.tenant_id, widget.id);
    if (!row) throw notFound("channel connection");
    const adapter = adapterOf(row.provider);
    if (!adapter) throw conflictBecause(`this server has no adapter "${row.provider}"`, "unknown_provider");
    const conn = await previewConnection(sql, widget, adapter, { settings: body.settings ?? {}, secrets: body.secrets ?? {} }, deps());
    const stored = resolveConnection(adapter, row, deps());
    return { widget, adapter, conn, saved: !!stored && sameConnection(stored, conn) };
  }

  route(app, { method: "get", path: "/v1/admin/channels/adapters", tag: A, summary: "Channel adapters of this server", description: "Each adapter's connection fields (to draw one form for all) and capabilities.", auth: "admin", response: { status: 200, schema: ChannelAdapterList } },
    async (c) => c.json({ items: ADAPTERS.map(adapterInfo) }));

  route(app, { method: "get", path: "/v1/admin/widgets/{id}/channel", tag: A, summary: "A channel widget's connection", auth: "admin", response: { status: 200, schema: ChannelConnection } },
    async (c) => {
      const widget = await channelWidget(c);
      const row = await getConnection(sql, widget.tenant_id, widget.id);
      if (!row) throw notFound("channel connection");
      const adapter = adapterOf(row.provider);
      if (!adapter) throw conflictBecause(`this server has no adapter "${row.provider}"`, "unknown_provider");
      return c.json(await toChannelConnection(sql, row, adapter, widget, deps()));
    });

  route(app, {
      method: "post", path: "/v1/admin/widgets/{id}/channel/reveal", confirm: { action: "channels.reveal", when: "always" }, tag: A,
      summary: "Show a channel's values to copy",
      description:
        "The values this server made that are pasted into the provider's console (`generated`, by field name: WhatsApp's verify token, the " +
        "simulator's signing secret). The connection's other answers do not carry them: a verify token alone lets a gateway's calls in " +
        "(`verification` header), and the signing secret plays incoming messages. 409 `secret_unreadable` when they were saved under another SECRET_KEY.",
      auth: "admin", response: { status: 200, schema: ChannelGenerated },
    },
    async (c) => {
      const { adapter, conn } = await connectionOf(c);
      return c.json({ generated: generatedOf(adapter, conn) });
    });

  route(app, {
      method: "put", path: "/v1/admin/widgets/{id}/channel", tag: A, summary: "Connect a channel widget",
      description:
        "Creates or changes the connection: the adapter (`provider`), settings and secrets (write-only: a value replaces, null clears, one left " +
        "out is kept; never returned, logged or written to the audit log). Generated values (a verify token, a webhook secret) are made on " +
        "creation and when the provider changes, and one that goes with a secret (`renewWith`: a webhook secret with its bot token) when that " +
        "secret changes; one shown to copy (POST …/channel/reveal) may be replaced with a value of yours. A saved secret is only " +
        "sent to the address it was saved for: changing an address field (`url`) to another origin clears each secret sent there (the field's " +
        "`sentTo` in GET /v1/admin/channels/adapters) that the same request does not send again, and a generated one is made again; `secrets` " +
        "and `missing` in the answer show what to enter. In production (NODE_ENV=production) an address must be https:// to the provider's own " +
        "host (`hosts`) on the default port, or one listed in CHANNEL_PROVIDER_HOSTS (400 `channel_host`); an address with a user name or " +
        "password is refused everywhere (400 `channel_credentials`). Changing the provider takes this server's address off the old one where " +
        "it can (Telegram's deleteWebhook, only while the bot still points here), and so does a token of another bot, with the old bot's token. " +
        "A channel that is on is registered again at once (as …/register) when the provider does not hold what is saved: a secret, a token " +
        "or an address it is called with changed, its last register failed, or PUBLIC_BASE_URL moved. `register` in the answer says how " +
        "that went (null: not needed); a failure is also the connection's last error, and the readiness check says `not_registered` until " +
        "the provider holds what is saved. Two saves of one channel follow each other; the last one wins (no `revision`). The switch is " +
        "the widget's pause: POST /v1/admin/widgets/{id}/resume switches the channel on once no required field is missing (`missing`), " +
        "and registers it as a save does; …/pause switches it off.",
      auth: "admin", body: ChannelConnectionInput, response: { status: 200, schema: ChannelConnection },
    },
    async (c, { body }) => {
      const widget = await channelWidget(c);
      const adapter = adapterOf(body.provider);
      if (!adapter) throw badRequest("invalid body", [{ path: "provider", message: `one of ${ADAPTERS.map((a) => a.id).join(", ")}`, code: "custom", reason: "channel_provider" }]);
      // Two saves of one channel follow each other: `before` is the row this one changed, read under its lock.
      const { row, before } = await sql.begin((tx) => saveConnection(tx, s.secretsKey, widget, adapter, body, deps().policy, s.log));
      // Another provider: this server's address comes off the old one afterwards (Telegram's webhook), as on delete.
      const old = before && before.provider !== body.provider ? adapterOf(before.provider) : null;
      const oldConn = old?.unregister ? resolveConnection(old, before!, deps()) : null;
      if (old && oldConn) void unregisterAll([{ adapter: old, conn: oldConn }], s.log);
      // The same provider: what its calls were made with until now.
      const was = before && before.provider === body.provider ? resolveConnection(adapter, before, deps()) : null;
      const now = resolveConnection(adapter, row, deps());
      // Another account at the same provider (another Telegram bot's token): the old one's address comes off too, with its
      // own token, only while it still points here.
      const account = was && now && adapter.unregister && adapter.account ? [adapter.account(was), adapter.account(now)] : null;
      if (was && account?.[0] && account[1] && account[0] !== account[1]) void unregisterAll([{ adapter, conn: was }], s.log);
      // A channel that is on gets this server's address again at once when the provider does not hold the saved
      // connection's (a new token renews the webhook secret; an address moved; the last register failed): otherwise the
      // provider's calls stop passing. The outcome is in the answer; a failure is also the connection's last error.
      const r = now && !widget.paused_at ? await registerIfStale(sql, deps(), widget, c.req.raw.signal) : null;
      const register = r ? { ok: r.ok, code: r.code, detail: r.detail } : null;
      const saved = register ? ((await getConnection(sql, widget.tenant_id, widget.id)) ?? row) : row;
      return c.json({ ...(await toChannelConnection(sql, saved, adapter, widget, deps())), register });
    });

  route(app, {
      method: "post", path: "/v1/admin/widgets/{id}/channel/register", tag: A, summary: "Set this server's address at the provider",
      description:
        "For adapters that can (`capabilities.register`; Telegram: getMe, then setWebhook with the generated secret token, `allowed_updates` " +
        "message and callback_query, one connection at a time). Others are set in the provider's own console with `webhookUrl`. Needs " +
        "PUBLIC_BASE_URL to be the server's public https address (`not_https`). A failure is kept as the connection's last error (1.0.52) until a register works; " +
        "a check, a test or a send that works does not clear it. Registers of one channel follow each other, each with the connection as saved when its turn comes (1.0.55); when the connection was saved again during the call, it is set again with the newer one.",
      auth: "admin", response: { status: 200, schema: ChannelActionResult },
    },
    async (c) => {
      const { widget, adapter } = await connectionOf(c);
      if (!adapter.register) return c.json({ ok: false, code: "not_supported", detail: "set the address in the provider's console" });
      // One register of a channel at a time (1.0.55): this one waits for one in progress, then sets what is saved then.
      const r = await registerConnection(sql, deps(), widget, adapter, c.req.raw.signal);
      return c.json({ ok: r.ok, code: r.code, detail: r.detail });
    });

  route(app, {
      method: "post", path: "/v1/admin/widgets/{id}/channel/check", tag: A, summary: "Check that the provider can be reached with these settings",
      description:
        "The console's «Test connection»: Telegram reads the bot (getMe) with the token; WhatsApp reads the phone number id with the token; " +
        "the simulator always answers. The result is recorded as the connection's last error when it fails. Sends no message. " +
        "With `settings` or `secrets` (1.0.52), the values typed and not saved are tried instead, under the save's rules (a saved secret " +
        "never goes to an address moved to another site), and nothing is stored unless they are the saved ones.",
      auth: "admin", body: ChannelUnsaved, bodyOptional: true, response: { status: 200, schema: ChannelActionResult },
    },
    async (c, { body }) => {
      const { widget, conn, adapter, saved } = await triedConnection(c, body);
      if (!adapter.check) return c.json({ ok: false, code: "not_supported", detail: null });
      const r = await adapter.check(conn, c.req.raw.signal);
      if (!saved) return c.json({ ok: r.ok, code: r.code, detail: r.detail });
      if (r.ok && r.settings) await saveLearned(sql, widget.id, r.settings);
      await noteConnection(sql, widget.id, { error: r.ok ? null : `${CHECK_ERROR}${r.code ?? "refused"}: ${r.detail ?? ""}`.slice(0, 300) });
      return c.json({ ok: r.ok, code: r.code, detail: r.detail });
    });

  route(app, {
      method: "post", path: "/v1/admin/widgets/{id}/channel/test", tag: A, summary: "Send a test message",
      description:
        "Sends one text to `to` now, outside any conversation. Where the provider has a reply window, the person must have written in it first (`window_closed`). The audit log keeps the text, not `to`. " +
        "With `settings` or `secrets` (1.0.52), sent with the values typed and not saved, as «Test connection» does, and nothing is stored.",
      auth: "admin", body: ChannelTestRequest, response: { status: 200, schema: ChannelActionResult },
    },
    async (c, { body }) => {
      // The audit log records the test, not the person's number or chat id.
      c.set("auditChanges", { to: "[redacted]", ...(body.text ? { text: body.text } : {}) });
      const { widget, conn, adapter, saved } = await triedConnection(c, body);
      const r = await channelsOf(s).test(widget, adapter, conn, body.to, body.text ?? "Test message from the assistant's console.", saved);
      return c.json(r.ok ? { ok: true, code: null, detail: null } : { ok: false, code: r.windowClosed ? "window_closed" : r.optedOut ? "opted_out" : r.retry ? "unreachable" : "refused", detail: r.error });
    });

  route(app, {
      method: "post", path: "/v1/admin/widgets/{id}/channel/simulate", tag: A, summary: "Play an incoming message (simulator connections)",
      description: "Stores a message as if the provider had sent it, signed with the simulator's secret: for demos and tests with no outside account.",
      auth: "admin", body: ChannelSimulateRequest, response: { status: 200, schema: z.object({ status: z.number().int() }) },
    },
    async (c, { body }) => {
      const { widget, conn, adapter } = await connectionOf(c);
      if (!adapter.capabilities(conn).simulate) throw conflictBecause("only a simulator connection plays messages", "not_simulator");
      const payload = JSON.stringify({ messages: [{ id: `sim-${crypto.randomUUID()}`, from: body.from, name: body.name, text: body.text, kind: body.kind ?? "text" }] });
      const bytes = new TextEncoder().encode(payload);
      const r = await channelsOf(s).receive(widget.id, {
        method: "POST",
        url: new URL(conn.webhookUrl),
        headers: new Headers({ [SIMULATOR_SIGNATURE]: `sha256=${hmacSha256Hex(conn.secrets.secret ?? "", bytes)}` }),
        body: bytes,
      });
      return c.json({ status: r.status });
    });

  route(app, {
      method: "get", path: "/v1/admin/channels/threads", tag: A, summary: "Find a person by their address on a channel",
      description:
        "Search by a phone number or chat id (exact, or its last digits). Needs `conversations:reply` (the addresses are shown). Erase a person with DELETE /v1/admin/subjects/{subjectId}. " +
        "A person limited to some sites (`widgetScope`) finds only the people of their channels.",
      auth: "admin", query: ChannelThreadQuery, response: { status: 200, schema: ChannelThreadList },
    },
    async (c, { query }) => {
      const q = query.address.replace(/[\s()-]/g, "");
      const rows = await sql<ThreadRowLite[]>`
        SELECT t.id, t.widget_id, t.address, t.display_name, t.conversation_id, t.last_in_at, t.opted_out_at, cc.provider
        FROM channel_threads t JOIN channel_connections cc ON cc.widget_id = t.widget_id
        WHERE t.tenant_id = ${tid(c)} AND (t.address = ${q} OR replace(t.address, '+', '') = ${q.replace(/^\+/, "")} OR t.address LIKE ${`%${q.replace(/[%_\\]/g, "")}`})
          ${inSites(sql, c.get("actor").widgetScope ?? null, sql`t.widget_id`)}
        ORDER BY t.updated_at DESC LIMIT 20`;
      return c.json({ items: rows.map((r) => toThread(r, true)) });
    });

  /** A conversation's person on a channel, with the connection's provider and settings; 404 when it is not a channel's. */
  async function channelThreadOf(c: Context<AppEnv>): Promise<ThreadRowLite> {
    const [t] = await sql<ThreadRowLite[]>`
      SELECT t.id, t.widget_id, t.address, t.display_name, t.conversation_id, t.last_in_at, t.opted_out_at, cc.provider, cc.settings
      FROM conversations cv JOIN channel_threads t ON cv.subject_id = ${channelSubject("")} || t.id AND t.tenant_id = cv.tenant_id
        JOIN channel_connections cc ON cc.widget_id = t.widget_id
      WHERE cv.tenant_id = ${tid(c)} AND cv.id = ${param(c, "id")}`;
    if (!t) throw notFound("channel conversation");
    return t;
  }

  route(app, {
      method: "get", path: "/v1/admin/conversations/{id}/channel", tag: A, summary: "A conversation's channel: the person and each outgoing text",
      description:
        "The state of each text sent to the person (`waiting`, `sent`, `failed`, `kept` until they write again, `cancelled`), oldest first, a page " +
        "at a time (`limit`, `cursor` from `nextCursor`), with the conversation's message it carries (`messageId`) and, for a kept one, when it " +
        "expires (CHANNEL_KEPT_DAYS); `waitingForContact` and the counts cover the whole conversation. `window`: the provider's reply window from " +
        "the person's last message (null on a channel without one), so a reply's fate is known before it is written. The address and display " +
        "name only for those who may reply.",
      auth: "admin", query: ConversationChannelQuery, response: { status: 200, schema: ConversationChannel },
    },
    async (c, { query }) => {
      const t = await channelThreadOf(c);
      const [counts] = await sql<{ kept: string; waiting: string; failed: string }[]>`
        SELECT count(*) FILTER (WHERE state = 'kept') AS kept, count(*) FILTER (WHERE state = 'waiting') AS waiting, count(*) FILTER (WHERE state = 'failed') AS failed
        FROM channel_outbound WHERE tenant_id = ${tid(c)} AND conversation_id = ${param(c, "id")}`;
      // The mark is a text of this conversation, as in the other lists.
      const after = query.cursor
        ? sql`AND seq > (SELECT seq FROM channel_outbound WHERE id = ${query.cursor} AND tenant_id = ${tid(c)} AND conversation_id = ${param(c, "id")})`
        : sql``;
      const out = await sql<{ id: string; kind: string; text: string; choices: { id: string; label: string }[] | null; state: "waiting" | "sent" | "failed" | "kept" | "cancelled"; attempts: number; error: string | null; message_id: string | null; created_at: Date; sent_at: Date | null }[]>`
        SELECT id, kind, text, choices, state, attempts, error, created_at, sent_at,
          CASE WHEN source LIKE 'msg:%' THEN split_part(substr(source, 5), '#', 1) END AS message_id
        FROM channel_outbound
        WHERE tenant_id = ${tid(c)} AND conversation_id = ${param(c, "id")} AND kind <> ${SILENT} ${after}
        ORDER BY seq LIMIT ${query.limit + 1}`;
      const page = out.slice(0, query.limit);
      const adapter = adapterOf(t.provider);
      const hours = adapter?.capabilities({ settings: Object.fromEntries(adapter.fields.map((f) => [f.name, t.settings?.[f.name] ?? f.default])) }).replyWindowHours ?? null;
      const closesAt = hours !== null && t.last_in_at ? new Date(t.last_in_at.getTime() + hours * 3600_000) : null;
      const keptDays = s.cfg.CHANNEL_KEPT_DAYS;
      return c.json({
        thread: toThread(t, mayReply(c)),
        window: hours === null ? null : { hours, closesAt: isoOrNull(closesAt), open: !!closesAt && closesAt.getTime() > Date.now() },
        waitingForContact: Number(counts?.kept ?? 0) > 0,
        kept: Number(counts?.kept ?? 0),
        waiting: Number(counts?.waiting ?? 0),
        failed: Number(counts?.failed ?? 0),
        items: page.map((o) => ({
          id: o.id,
          kind: o.kind,
          text: o.text,
          ...(o.choices?.length ? { choices: o.choices.map((x) => ({ id: x.id, label: x.label })) } : {}),
          state: o.state,
          attempts: o.attempts,
          error: o.error,
          messageId: o.message_id || null,
          createdAt: iso(o.created_at),
          sentAt: isoOrNull(o.sent_at),
          expiresAt: o.state === "kept" && keptDays ? iso(new Date(o.created_at.getTime() + keptDays * 86_400_000)) : null,
        })),
        nextCursor: out.length > query.limit ? page.at(-1)!.id : null,
      });
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/channel/outgoing/{outId}/cancel", tag: A, summary: "Withdraw a text kept for the person's next message",
      description:
        "A text written after the reply window closed waits for the person to write again (`kept`); this withdraws it (`cancelled`) so it is " +
        "never sent, with the rest of the same reply when it went in several texts, and the line saying who answers when no reply of " +
        "theirs is left. Needs `conversations:reply`. 409 `not_kept` for a text that is not kept (sent, failed, or being sent).",
      auth: "admin", response: { status: 200, schema: z.object({ state: z.literal("cancelled") }) },
    },
    async (c) => {
      const t = await channelThreadOf(c);
      // One statement: the reply (each of its texts), and the «X is answering you» line it leaves without a reply.
      const [row] = await sql<{ id: string }[]>`
        WITH gone AS (
          UPDATE channel_outbound o SET state = 'cancelled' FROM channel_outbound w
          WHERE w.tenant_id = ${tid(c)} AND w.conversation_id = ${param(c, "id")} AND w.thread_id = ${t.id} AND w.id = ${param(c, "outId")} AND w.state = 'kept'
            AND o.thread_id = w.thread_id AND o.state = 'kept'
            AND (o.id = w.id OR (w.source LIKE 'msg:%' AND split_part(o.source, '#', 1) = split_part(w.source, '#', 1)))
          RETURNING o.id),
        lone AS (
          UPDATE channel_outbound j SET state = 'cancelled'
          WHERE j.thread_id = ${t.id} AND j.conversation_id = ${param(c, "id")} AND j.state = 'kept' AND j.source LIKE 'joined:%'
            AND EXISTS (SELECT 1 FROM gone) AND j.id NOT IN (SELECT id FROM gone) AND ${noReplyAfterJoined(sql, sql`SELECT id FROM gone`)}
          RETURNING j.id)
        SELECT id FROM gone WHERE id = ${param(c, "outId")}`;
      if (!row) {
        const [exists] = await sql`SELECT 1 FROM channel_outbound WHERE tenant_id = ${tid(c)} AND conversation_id = ${param(c, "id")} AND id = ${param(c, "outId")}`;
        if (!exists) throw notFound("outgoing text");
        throw conflictBecause("only a text kept for the person's next message can be withdrawn", "not_kept");
      }
      return c.json({ state: "cancelled" as const });
    });

  route(app, {
      method: "post", path: "/v1/admin/conversations/{id}/channel/outgoing/{outId}/retry", tag: A, summary: "Send a text that was not delivered again",
      description:
        "A text the provider did not take (`failed`) is sent again (`waiting`), with the rest of the same reply when it went in several texts, " +
        "first among those waiting; where the reply window has closed meanwhile, it is kept for the person's next message. Needs " +
        "`conversations:reply`. 409 `not_retryable` for a text that is not `failed`, that failed because it expired unsent, or while the " +
        "person asks for no more messages (STOP, or the bot blocked: the thread's `optedOutAt`): those go again only when the person writes.",
      auth: "admin", response: { status: 200, schema: z.object({ state: z.literal("waiting") }) },
    },
    async (c) => {
      const t = await channelThreadOf(c);
      const [row] = await sql<{ id: string }[]>`
        WITH again AS (
          UPDATE channel_outbound o SET state = 'waiting', attempts = 0, error = NULL, next_attempt_at = now() FROM channel_outbound w
          WHERE w.tenant_id = ${tid(c)} AND w.conversation_id = ${param(c, "id")} AND w.thread_id = ${t.id} AND w.id = ${param(c, "outId")}
            AND w.state = 'failed' AND coalesce(w.error, '') NOT IN ('expired', 'opted_out')
            -- Not to a person who asks for no more messages: their thread says so, whatever the provider's words were.
            AND NOT EXISTS (SELECT 1 FROM channel_threads th WHERE th.id = w.thread_id AND th.opted_out_at IS NOT NULL)
            AND o.thread_id = w.thread_id AND o.state = 'failed' AND coalesce(o.error, '') NOT IN ('expired', 'opted_out')
            AND (o.id = w.id OR (w.source LIKE 'msg:%' AND split_part(o.source, '#', 1) = split_part(w.source, '#', 1)))
          RETURNING o.id)
        SELECT id FROM again WHERE id = ${param(c, "outId")}`;
      if (!row) {
        const [exists] = await sql`SELECT 1 FROM channel_outbound WHERE tenant_id = ${tid(c)} AND conversation_id = ${param(c, "id")} AND id = ${param(c, "outId")}`;
        if (!exists) throw notFound("outgoing text");
        throw conflictBecause("only a text the provider did not take can be sent again; one that expired, or to a person who asked for no more messages, goes when the person writes", "not_retryable");
      }
      channelsOf(s).wake(t.id);
      return c.json({ state: "waiting" as const });
    });

  route(app, {
      method: "get", path: "/v1/admin/channels", tag: A, summary: "Channel widgets and their connections",
      description:
        "Every channel widget of the organisation with its connection (null: not connected yet), in one answer: what a Channels page lists. " +
        "A person limited to some sites (`widgetScope`) gets only theirs.",
      auth: "admin", response: { status: 200, schema: ChannelList },
    },
    async (c) => {
      // People limited to some sites (1.0.51) see only those, as in the widget list.
      const scope = c.get("actor").widgetScope;
      const widgetRows = (await listWidgets(sql, tid(c), "channel")).filter((w) => !scope || scope.includes(w.id));
      const items = await Promise.all(
        widgetRows.map(async (w) => {
          const row = await getConnection(sql, w.tenant_id, w.id);
          const adapter = row ? adapterOf(row.provider) : null;
          return { widget: toWidget(w, s.secretsKey), connection: row && adapter ? await toChannelConnection(sql, row, adapter, w, deps()) : null };
        }),
      );
      return c.json({ items });
    });
}

function channelsOf(s: Services) {
  if (!s.channels) throw new Error("channels are not set up on this server");
  return s.channels;
}

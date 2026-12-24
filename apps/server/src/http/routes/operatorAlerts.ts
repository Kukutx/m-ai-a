/**
 * Alerts to the people who answer requests (1.0.55), the console's side: turning them on for this computer, and the
 * inbox's own stream, which tells an open console at once that a request came or changed.
 *
 * A computer is registered for the signed-in person and their current sign-in only (see inbox/alerts.ts): signing
 * out, or the sign-in ending, ends its alerts; opening the console there again registers it again.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { ErrorCode, MyAlerts, MyAlertsDevice } from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import { alertLanguage, alertPayload, liveDevices, pushEndpointAllowed, pushKeys, pushToDevices, reachOf, sealSubscription, usableKeys, type AlertDeps } from "../../inbox/alerts.js";
import { eventCursor, lateEvents, newestEventId, resumeAfter } from "../../inbox/eventCursor.js";
import type { GoneConversation, RequestOpened } from "../../runs/events.js";
import { sha256 } from "../../lib/crypto.js";
import { streamIds } from "../../lib/streamIds.js";
import { ApiError, badRequest, forbidden, unauthorized } from "../../lib/errors.js";
import { newId } from "../../lib/ids.js";
import { route } from "../define.js";
import { eventStream } from "../eventStream.js";
import { streamAccess, writeGate } from "../streamAccess.js";
import type { AppEnv, Services } from "../env.js";

/** The inbox stream ends after a minute and the console opens it again, so a sign-out or a changed role or sites stop it soon. */
const STREAM_MAX_MS = 60_000;
const STREAM_KEEPALIVE_MS = 15_000;
const STREAM_CHECK_MS = 5_000;
/** At most one read per stream in this time: events of every organization wake every stream. */
const STREAM_MIN_GAP_MS = 1_000;
/** Open inbox streams per console user or API key at once (tabs left open add up); more answer 429. */
const STREAMS_PER_ACTOR = 12;

export function operatorAlertRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const ME = "Admin: my account";
  const deps: AlertDeps = { sql, log: s.log, cfg, key: s.secretsKey };
  const ids = streamIds(cfg.SECRET_KEY, cfg.SECRET_KEY_PREVIOUS);

  /** The signed-in person who may answer, and their sign-in; alerts are not for API keys or other roles. */
  const person = (c: Context<AppEnv>) => {
    const actor = c.get("actor");
    const token = c.get("consoleToken");
    if (actor.type !== "user" || !token) throw forbidden("alerts on a device are for people signed in to the console", { reason: "console_user_only" });
    if (!can(actor, "conversations:reply")) throw forbidden("alerts are for people who answer requests", { reason: "cannot_answer" });
    return { actor, hash: sha256(token) };
  };

  const state = async (c: Context<AppEnv>): Promise<MyAlerts> => {
    const actor = c.get("actor");
    const token = c.get("consoleToken");
    const answers = actor.type === "user" && !!token && can(actor, "conversations:reply");
    const keys = answers ? await pushKeys(deps) : null;
    const [d] = answers
      ? await sql<{ subscription: string; last_sent_at: Date | null; failures: number }[]>`
          SELECT subscription, last_sent_at, failures FROM operator_push_devices WHERE session_hash = ${sha256(token!)} AND user_id = ${actor.id}`
      : [];
    // One this server cannot reach (saved under another SECRET_KEY) counts as none: the console registers it again.
    const device = !!d && (!keys || typeof reachOf(s.secretsKey, d.subscription, keys) === "object");
    return { push: !!keys, publicKey: keys?.publicKey ?? null, device, lastSentAt: d?.last_sent_at?.toISOString() ?? null, failures: d?.failures ?? 0, answers };
  };

  route(app, {
      method: "get", path: "/v1/admin/me/alerts", tag: ME, summary: "Alerts on this device",
      description:
        "1.0.55. Whether the server sends alerts while the console is closed (`push`, with its `publicKey` for the browser's PushManager), whether this " +
        "sign-in has a device registered (`device`), when its push service last accepted an alert for it (`lastSentAt`) and how many in a row it did not " +
        "(`failures`), and whether the caller answers requests (`answers`: alerts are only for console users who may).",
      auth: "admin", response: { status: 200, schema: MyAlerts },
    },
    async (c) => c.json(await state(c)));

  route(app, {
      method: "put", path: "/v1/admin/me/alerts/device", tag: ME, summary: "Turn alerts on for this device",
      description:
        "1.0.55. Registers this browser's push subscription for the caller and their current sign-in, replacing the one this sign-in had and taking the " +
        "subscription over from any other sign-in. Alerts say «New request», «Request still waiting» or «New message in a request» and the site's name, never a visitor's words. " +
        "They end when this sign-in ends (signing out included). 409 `push_off` when the server sends no alerts while the console is closed; " +
        "400 `push_service` for an address that is not a browser's push service, `push_keys` for keys no push can be encrypted with (`p256dh` is a point of " +
        "P-256, `auth` 16 bytes).",
      auth: "admin", body: MyAlertsDevice, response: { status: 200, schema: MyAlerts },
    },
    async (c, { body }) => {
      const { actor, hash } = person(c);
      await s.limiter.hit(`alerts-device:${actor.id}`, 20, 60);
      const keys = await pushKeys(deps, { make: true });
      if (!keys) throw new ApiError(ErrorCode.Conflict, "this server sends no alerts while the console is closed (WEB_PUSH)", { reason: "push_off" });
      const sub = body.subscription;
      if (!pushEndpointAllowed(sub.endpoint, cfg)) throw badRequest("the address is not one of a browser's push service", { reason: "push_service" });
      if (!usableKeys(sub.keys)) throw badRequest("no push can be encrypted with these keys", { reason: "push_keys" });
      const endpointHash = sha256(sub.endpoint);
      const stored = sealSubscription(s.secretsKey, sub, keys);
      await sql.begin(async (tx) => {
        // One registration of a sign-in at a time (tabs restored together each register), and of a computer at a time
        // (two sign-ins in one browser share its subscription): the second waits for the first, then finds its row.
        const [open] = await tx`SELECT 1 FROM console_sessions WHERE token_hash = ${hash} FOR UPDATE`;
        // Signed out since the request was let in (another tab): there is no sign-in left to register for.
        if (!open) throw unauthorized();
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`push-endpoint:${endpointHash.toString("hex")}`}, 0))`;
        // Already registered by this sign-in (another of its tabs got there first): kept as it is, in the language sent now.
        const kept = await tx`
          UPDATE operator_push_devices SET subscription = ${stored}, language = ${alertLanguage(body.language)}
          WHERE session_hash = ${hash} AND endpoint_hash = ${endpointHash} AND user_id = ${actor.id} RETURNING id`;
        if (kept.length) return;
        // One computer per sign-in, one sign-in per computer: the newest registration wins both. Taken in id order, as the
        // rotation of SECRET_KEY takes them: no deadlock with it.
        await tx`SELECT 1 FROM operator_push_devices WHERE session_hash = ${hash} OR endpoint_hash = ${endpointHash} ORDER BY id FOR UPDATE`;
        await tx`DELETE FROM operator_push_devices WHERE session_hash = ${hash} OR endpoint_hash = ${endpointHash}`;
        await tx`
          INSERT INTO operator_push_devices (id, tenant_id, user_id, session_hash, endpoint_hash, subscription, language)
          VALUES (${newId("opd")}, ${actor.tenantId}, ${actor.id}, ${hash}, ${endpointHash}, ${stored}, ${alertLanguage(body.language)})`;
      });
      return c.json(await state(c));
    });

  route(app, {
      method: "delete", path: "/v1/admin/me/alerts/device", tag: ME, summary: "Turn alerts off for this device",
      description: "1.0.55. Forgets the device registered with the caller's current sign-in. Signing out does the same.",
      auth: "admin", response: { status: 200, schema: MyAlerts },
    },
    async (c) => {
      const { actor, hash } = person(c);
      await sql`DELETE FROM operator_push_devices WHERE session_hash = ${hash} AND user_id = ${actor.id}`;
      return c.json(await state(c));
    });

  route(app, {
      method: "post", path: "/v1/admin/me/alerts/test", tag: ME, summary: "Send a test alert to this device",
      description:
        "1.0.55. A notification «Test notification» to the device registered with this sign-in. `sent` false with `reason`: `no_device` when none is " +
        "registered (or its sign-in ended), `push_failed` when its push service did not accept it (unreachable from the server, or refused).",
      auth: "admin", response: { status: 200, schema: z.object({ sent: z.boolean(), reason: z.enum(["no_device", "push_failed"]).optional() }) },
    },
    async (c) => {
      const { actor, hash } = person(c);
      await s.limiter.hit(`alerts-test:${actor.id}`, 5, 60);
      const keys = await pushKeys(deps);
      if (!keys) return c.json({ sent: false, reason: "no_device" as const });
      const [mine] = await sql<{ id: string }[]>`SELECT id FROM operator_push_devices WHERE session_hash = ${hash} AND user_id = ${actor.id}`;
      const device = (await liveDevices(sql, actor.tenantId, [actor.id], cfg.CONSOLE_IDLE_MINUTES)).find((d) => d.id === mine?.id);
      if (!device || reachOf(s.secretsKey, device.subscription, keys) === "kept") return c.json({ sent: false, reason: "no_device" as const });
      const sent = (await pushToDevices(deps, keys, [device], (language) => alertPayload("test", language, ""))) > 0;
      return c.json(sent ? { sent } : { sent, reason: "push_failed" as const });
    });

  // ------------------------------------------------------------------ the inbox's stream
  const streams = new Map<string, number>();
  route(app, {
      method: "get", path: "/v1/admin/conversations/events", tag: "Admin: inbox", summary: "Follow the inbox (Server-Sent Events)",
      description:
        "1.0.55. One `changed` event for each change of a conversation the caller may see (a request asked for, taken over, closed, a message " +
        "written to a person): `data` is `{ id, conversationId, widgetId, kind }`, where `kind` is `message` for a visitor's message in a request the caller " +
        "handles (with its `messageId` since 1.0.56 and the request's `requestNumber` since 1.0.59) and `update` otherwise, and `id` the change's own id (the same each time it is sent while SECRET_KEY is unchanged). 1.0.58: `request` false for a message only, " +
        "which leaves the requests waiting, handled and closed as they were; a conversation deleted is told of too, and the stream ends within " +
        "seconds when the caller's role or sites change; the X-Stream-Rights header is another one then. No text of the conversation. Each frame's " +
        "`id:` is an opaque position, also on the first line, `: ready`; reconnect with Last-Event-ID set to the last one read to go on from there " +
        "(from the last 5 minutes at most). A change written earlier but seen later comes after newer ones: keep each `data.id` once. The server " +
        "closes the stream after a minute; reconnect to continue. 1.0.59: the first time a person opens a request a colleague passed to them is told of " +
        "once, as an `update` with `request` false; it is not sent again to who reconnects. 429 with more than " +
        `${STREAMS_PER_ACTOR} open at once for one person or key.`,
      auth: "admin", response: { status: 200, description: "text/event-stream of changes", contentType: "text/event-stream" },
    },
    async (c) => {
      const actor = c.get("actor");
      const tenantId = c.get("tenantId");
      const scope = actor.widgetScope ?? null;
      const stillServed = streamAccess(c, s);
      const who = `${actor.type}:${actor.id}`;
      if ((streams.get(who) ?? 0) >= STREAMS_PER_ACTOR) throw new ApiError(ErrorCode.RateLimited, "too many open inbox streams; close another tab or try again shortly", undefined, 5);
      streams.set(who, (streams.get(who) ?? 0) + 1);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        const n = (streams.get(who) ?? 1) - 1;
        if (n > 0) streams.set(who, n);
        else streams.delete(who);
      };
      try {
        // Resumed from a position read before, within the last minutes (eventCursor.ts); no event number leaves the server
        // (streamIds.ts).
        let last = await resumeAfter(sql, ids.read(tenantId, c.req.header("last-event-id")), await newestEventId(sql));
        c.header("Cache-Control", "no-store");
        c.header("X-Accel-Buffering", "no");
        c.header("X-Stream-Rights", ids.rights(tenantId, actor.role, scope));
        return eventStream(c, STREAM_MAX_MS, async (stream) => {
          let wake: (() => void) | null = null;
          let dirty = false;
          const unsubscribe = s.bus.onAnyConversation(() => {
            dirty = true;
            wake?.();
          });
          // Deleted (1.0.58): there is no event of theirs left to read, nor a position.
          const gone: GoneConversation[] = [];
          const deaf = s.bus.onConversationsGone((g) => {
            if (g.tenantId !== tenantId || (scope && !scope.includes(g.widgetId)) || gone.length >= 200) return;
            gone.push(g);
            dirty = true;
            wake?.();
          });
          let closed = false;
          stream.onAbort(() => {
            closed = true;
            wake?.();
          });
          // Opened by the person it was passed to: no event of the conversation, nor a position (RunEventBus.requestOpened).
          const opened: RequestOpened[] = [];
          const unhear = s.bus.onRequestOpened((o) => {
            if (o.tenantId !== tenantId || (scope && !scope.includes(o.widgetId)) || opened.length >= 200) return;
            opened.push(o);
            dirty = true;
            wake?.();
          });
          const started = Date.now();
          const may = writeGate(stillServed, started + STREAM_MAX_MS);
          let lastWrite = Date.now();
          let lastRead = 0;
          // Never past an event written earlier but not visible yet (eventCursor.ts); one gone past is looked for again.
          const settled = eventCursor(sql);
          const late = lateEvents();
          try {
            await stream.write(`: ready\nid: ${ids.position(tenantId, last)}\n\n`);
            while (!closed && Date.now() - started < STREAM_MAX_MS) {
              dirty = false;
              const pause = lastRead + STREAM_MIN_GAP_MS - Date.now();
              if (pause > 0) await new Promise((r) => setTimeout(r, pause));
              lastRead = Date.now();
              if (gone.length && !(await may(true))) break;
              for (const g of gone.splice(0)) {
                const data = { id: `gone_${g.id}`, conversationId: g.id, widgetId: g.widgetId, request: g.request, kind: "update" };
                await stream.writeSSE({ id: ids.position(tenantId, last), event: "changed", data: JSON.stringify(data) });
                lastWrite = Date.now();
              }
              const { upTo, held, more, skipped } = await settled(last, await newestEventId(sql));
              late.add(skipped);
              const lateIds = late.ids(last);
              if (lateIds.length) {
                const shown = await sql<{ id: string; conversation_id: string; widget_id: string; tenant_id: string; request: boolean; message: boolean; message_id: string | null; number: number | null }[]>`
                  SELECT e.id, e.conversation_id, c.widget_id, c.tenant_id, e.type = 'conversation.updated' AS request,
                    (e.type = 'message.created' AND e.data->'message'->>'role' = 'user' AND c.mode = 'human'
                      AND c.assignee_id IS NOT DISTINCT FROM ${actor.type === "user" ? actor.id : null}::text) AS message,
                    e.data->'message'->>'id' AS message_id, (SELECT n.number FROM request_numbers n WHERE n.conversation_id = c.id) AS number
                  FROM conversation_events e JOIN conversations c ON c.id = e.conversation_id WHERE e.id = ANY(${lateIds}) ORDER BY e.id`;
                shown.forEach((r) => late.found(Number(r.id)));
                const mine = shown.filter((r) => r.tenant_id === tenantId && (!scope || scope.includes(r.widget_id)));
                if (mine.length > 0 && !(await may(true))) break;
                let ended = false;
                for (const r of mine) {
                  if (!(await may())) {
                    ended = true;
                    break;
                  }
                  const data = { id: ids.event(tenantId, Number(r.id)), conversationId: r.conversation_id, widgetId: r.widget_id, request: r.request, ...(r.message && actor.type === "user" ? { kind: "message", messageId: r.message_id, requestNumber: r.number } : { kind: "update" }) };
                  // Seen late: the position stays where the stream is.
                  await stream.writeSSE({ id: ids.position(tenantId, last), event: "changed", data: JSON.stringify(data) });
                  lastWrite = Date.now();
                }
                if (ended) break;
              }
              if (upTo > last) {
                const rows = await sql<{ id: string; conversation_id: string; widget_id: string; request: boolean; message: boolean; message_id: string | null; number: number | null }[]>`
                  SELECT e.id, e.conversation_id, c.widget_id, e.type = 'conversation.updated' AS request,
                    (e.type = 'message.created' AND e.data->'message'->>'role' = 'user' AND c.mode = 'human'
                      AND c.assignee_id IS NOT DISTINCT FROM ${actor.type === "user" ? actor.id : null}::text) AS message,
                    e.data->'message'->>'id' AS message_id, (SELECT n.number FROM request_numbers n WHERE n.conversation_id = c.id) AS number
                  FROM conversation_events e JOIN conversations c ON c.id = e.conversation_id
                  WHERE e.id > ${last} AND e.id <= ${upTo} AND c.tenant_id = ${tenantId}
                    ${scope ? sql`AND c.widget_id = ANY(${scope})` : sql``}
                  ORDER BY e.id LIMIT 200`;
                // Signed out, or the role or the sites changed meanwhile: nothing more, and the stream ends (streamAccess.ts),
                // also between two events of a batch when a write waited for a slow connection.
                if (rows.length > 0 && !(await may(true))) break;
                let ended = false;
                for (const r of rows) {
                  if (!(await may())) {
                    ended = true;
                    break;
                  }
                  const data = { id: ids.event(tenantId, Number(r.id)), conversationId: r.conversation_id, widgetId: r.widget_id, request: r.request, ...(r.message && actor.type === "user" ? { kind: "message", messageId: r.message_id, requestNumber: r.number } : { kind: "update" }) };
                  await stream.writeSSE({ id: ids.position(tenantId, Number(r.id)), event: "changed", data: JSON.stringify(data) });
                  late.found(Number(r.id));
                  lastWrite = Date.now();
                }
                if (ended) break;
                last = rows.length === 200 ? Number(rows.at(-1)!.id) : upTo;
                if (rows.length === 200 || more) continue;
              }
              if (opened.length > 0) {
                if (!(await may(true))) break;
                let ended = false;
                for (const o of opened.splice(0)) {
                  if (!(await may())) {
                    ended = true;
                    break;
                  }
                  const data = { id: `opened_${o.key}`, conversationId: o.id, widgetId: o.widgetId, request: false, kind: "update" };
                  await stream.writeSSE({ id: ids.position(tenantId, last), event: "changed", data: JSON.stringify(data) });
                  lastWrite = Date.now();
                }
                if (ended) break;
              }
              if (Date.now() - lastWrite >= STREAM_KEEPALIVE_MS) {
                // Nothing to tell, but what the caller may see may be something else by now.
                if (!(await may(true))) break;
                await stream.write(": keepalive\n\n");
                lastWrite = Date.now();
              }
              if (dirty || closed) continue;
              await new Promise<void>((resolve) => {
                const t = setTimeout(resolve, Math.min(held ? 250 : STREAM_CHECK_MS, Math.max(0, STREAM_MAX_MS - (Date.now() - started))));
                wake = () => {
                  clearTimeout(t);
                  resolve();
                };
              });
              wake = null;
            }
          } finally {
            unhear();
            unsubscribe();
            deaf();
            release();
          }
        });
      } catch (err) {
        release();
        throw err;
      }
    });
}

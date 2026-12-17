/**
 * Every request of a support session, before and after the route (mounted on /v1/admin/* after authentication, before
 * the site scope and the audit trail):
 *
 * - The allow-list of its scope (scopes.ts) over the requested path, against every declared admin route: a path that no
 *   listed route serves is refused (403 `support_scope`), whatever the route layer would say. The route layer checks
 *   the declared route again (`actor.allows`).
 * - `write`: a source that carries request headers (`api`, `suggestions`) is neither created nor changed (403
 *   `support_source_type`): its stored credentials would go to the address the operator sets.
 * - `POST /logout` leaves the support session (the operator's own session stays).
 * - After the route: each read is recorded in the customer's audit log (`support.read`, a conversation as
 *   `support.read-conversation`) with the grant's id; changes are recorded by the audit trail like everyone's. Each is
 *   copied to the platform log.
 * - The people list and the audit log come back with e-mail addresses masked and client addresses shortened.
 */
import type { Context, MiddlewareHandler } from "hono";
import type { Actor } from "../auth/permissions.js";
import { approximateAddress } from "../auth/mailTexts.js";
import { routeRegistry } from "../http/define.js";
import type { AppEnv, Services } from "../http/env.js";
import { recordAudit } from "../lib/audit.js";
import { forbidden } from "../lib/errors.js";
import { activeTraceIds } from "../lib/telemetry.js";
import { copyToPlatformLog } from "./log.js";
import { requestAllowed } from "./scopes.js";
import { closeSession } from "./session.js";

const HEADER_SOURCES = new Set(["api", "suggestions"]);
const ONE_SOURCE = /^\/v1\/admin\/sources\/([^/]+)$/;
const ONE_CONVERSATION = /^\/v1\/admin\/conversations\/([^/]+)(?:\/|$)/;
const CONVERSATION_LISTS = new Set(["export", "counts"]);

/** An e-mail address with all but its first character before the @ hidden: `a•••@example.org`. */
export function maskEmail(text: string): string {
  return text.replace(/([^\s@"'<>(),;:]{1,64})@([a-z0-9.-]+\.[a-z]{2,})/gi, (_m, local: string, domain: string) => `${local.slice(0, 1)}•••@${domain}`);
}

/** Every string in a JSON value with its e-mail addresses masked. */
export function maskEmails(value: unknown): unknown {
  if (typeof value === "string") return value.includes("@") ? maskEmail(value) : value;
  if (Array.isArray(value)) return value.map(maskEmails);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskEmails(v)]));
  return value;
}

/** The audit log as a support session reads it: addresses of people masked, client addresses shortened, no browser. */
export function maskAuditList(body: unknown): unknown {
  const list = body as { items?: Record<string, unknown>[] };
  if (!list || !Array.isArray(list.items)) return maskEmails(body);
  return {
    ...list,
    items: list.items.map((e) => ({ ...(maskEmails(e) as Record<string, unknown>), ip: typeof e.ip === "string" ? approximateAddress(e.ip) : null, userAgent: null })),
  };
}

const MASKED: Record<string, (body: unknown) => unknown> = {
  "/v1/admin/users": maskEmails,
  "/v1/admin/audit-log": maskAuditList,
};

async function rewriteJson(c: Context<AppEnv>, fn: (body: unknown) => unknown): Promise<void> {
  const type = c.res.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) return;
  const body = fn(await c.res.clone().json());
  const headers = new Headers(c.res.headers);
  headers.delete("content-length");
  c.res = new Response(JSON.stringify(body), { status: c.res.status, headers });
}

/** The customer's audit entry for one step of a support session. */
export function supportEntry(c: Context<AppEnv>, actor: Actor, action: string, status: number, target: { type: string; id: string | null }) {
  const ids = activeTraceIds();
  return {
    tenant_id: actor.tenantId,
    actor_type: "support",
    actor_id: actor.id,
    actor_name: actor.name,
    support_grant_id: actor.grantId ?? null,
    action,
    method: c.req.method,
    route: (c.req.routePath || c.req.path).replace(/:(\w+)/g, "{$1}"),
    target_type: target.type,
    target_id: target.id,
    status,
    ip: c.get("clientAddress") ?? null,
    user_agent: c.req.header("user-agent")?.slice(0, 300) ?? null,
    request_id: c.get("requestId") ?? null,
    trace_id: "trace_id" in ids ? ids.trace_id : null,
    changes: null,
  };
}

/** What a read was about: the conversation it opened, else the last path parameter, else the list. */
function readTarget(c: Context<AppEnv>): { action: string; target: { type: string; id: string | null } } {
  const conv = ONE_CONVERSATION.exec(c.req.path);
  if (conv && !CONVERSATION_LISTS.has(conv[1]!)) return { action: "support.read-conversation", target: { type: "conversations", id: decodeURIComponent(conv[1]!) } };
  const rel = (c.req.routePath || c.req.path).slice("/v1/admin/".length).split("/");
  const params = rel.filter((x) => x.startsWith(":"));
  const resource = rel.find((x) => x && !x.startsWith(":")) ?? "admin";
  const last = params.length ? c.req.param(params[params.length - 1]!.slice(1)) : undefined;
  return { action: "support.read", target: { type: resource, id: last ?? null } };
}

export function supportGuard(s: Services): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const actor = c.get("actor");
    if (actor?.type !== "support" || !actor.supportScope) return next();
    const scope = actor.supportScope;
    const method = c.req.method.toUpperCase();
    if (!requestAllowed(scope, method, c.req.path, routeRegistry())) {
      throw forbidden(`support access (${scope}) does not reach this`, { reason: "support_scope", scope });
    }
    if (scope === "write") {
      const one = ONE_SOURCE.exec(c.req.path);
      if (method === "POST" && c.req.path === "/v1/admin/sources") {
        const body = (await c.req.json().catch(() => null)) as { type?: unknown } | null;
        if (typeof body?.type === "string" && HEADER_SOURCES.has(body.type)) {
          throw forbidden("support access neither creates nor changes a source that carries request headers", { reason: "support_source_type" });
        }
      } else if (method === "PATCH" && one) {
        const [src] = await s.sql<{ type: string }[]>`SELECT type FROM knowledge_sources WHERE tenant_id = ${actor.tenantId} AND id = ${decodeURIComponent(one[1]!)}`;
        if (src && HEADER_SOURCES.has(src.type)) {
          throw forbidden("support access neither creates nor changes a source that carries request headers", { reason: "support_source_type" });
        }
      }
    }
    if (method === "POST" && c.req.path === "/v1/admin/logout") {
      if (actor.supportSessionId) await closeSession(s.sql, actor.supportSessionId);
      const entry = supportEntry(c, actor, "support.leave", 204, { type: "support", id: actor.grantId ?? null });
      await recordAudit(s.sql, entry as never).catch((err: unknown) => s.log.error({ err }, "audit log write failed"));
      await copyToPlatformLog(s, entry).catch((err: unknown) => s.log.error({ err }, "platform log write failed"));
      return c.body(null, 204);
    }
    await next();
    const status = c.res.status;
    if (status < 200 || status >= 300) return;
    if (method === "GET") {
      const masked = MASKED[c.req.routePath];
      if (masked) await rewriteJson(c, masked);
      const { action, target } = readTarget(c);
      const entry = supportEntry(c, actor, action, status, target);
      try {
        await recordAudit(s.sql, entry as never);
        await copyToPlatformLog(s, entry);
      } catch (err) {
        s.log.error({ err, requestId: c.get("requestId") }, "audit log write failed (support read)");
      }
      return;
    }
    // A change: the audit trail records it in the customer's log; the platform log gets a copy.
    const rel = c.req.routePath.slice("/v1/admin/".length).split("/");
    const resource = [...rel].reverse().find((x) => x && !x.startsWith(":")) ?? "admin";
    const entry = supportEntry(c, actor, `support.change`, status, { type: resource, id: null });
    await copyToPlatformLog(s, { ...entry, changes: { action: `${method} ${c.req.routePath.replace(/:(\w+)/g, "{$1}")}` } }).catch((err: unknown) =>
      s.log.error({ err }, "platform log write failed"),
    );
  };
}

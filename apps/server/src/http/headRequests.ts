import type { MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { streamedRoute } from "./define.js";
import type { AppEnv } from "./env.js";

/**
 * HEAD: a route declared with a streamed answer (define.ts) takes the methods in `Allow` only (405). Every other route
 * answers with the status and headers of its GET, without a body.
 */
export function headRequests(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method !== "HEAD") return next();
    // The first GET that matches is the one that answers: /v1/admin/conversations/events also matches /v1/admin/conversations/:id.
    const allow = streamedRoute(matchedRoutes(c).find((r) => r.method === "GET")?.path);
    if (allow) return c.body(null, 405, { allow });
    await next();
    const answer = c.res;
    if (!answer.body) return;
    await answer.body.cancel().catch(() => {});
    // Without a response in place the new one is taken as it is.
    c.res = undefined;
    c.res = new Response(null, answer);
  };
}

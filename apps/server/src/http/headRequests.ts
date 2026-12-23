import type { MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { streamedRoute } from "./define.js";
import type { AppEnv } from "./env.js";

/**
 * HEAD requests are answered without opening a stream. Hono serves them with the route's GET, whose body it does not
 * send, so:
 * - a route declared with a streamed answer (define.ts) is not run: 405, with the methods it takes in `Allow`;
 * - on every other route the body made for the GET is closed here, whatever kind it is.
 *
 * Pages, files and JSON answer with the status and the headers of their GET.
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

/**
 * The route of the handler that answered a request, for code that runs after `next()` in a middleware
 * (access log, metrics, spans, audit log) as well as in handlers.
 *
 * Hono 4 leaves `c.req.routeIndex` on the last handler it called, so after `next()` a middleware reads the route
 * and the path parameters of the handler that answered. Hono 5 puts the index back after `next()`: the same read
 * gives the middleware's own route (`/v1/admin/*`), and `routePath(c, -1)` gives the last route that matched,
 * not the one that answered (GET /v1/admin/conversations/export also matches /v1/admin/conversations/:id).
 * `trackHandler` remembers the deepest handler the request reached; `atHandler` reads as that handler saw it.
 */
import type { Context } from "hono";
import { routePath } from "hono/route";

const deepest = new WeakMap<object, () => number>();

/** Remembers the deepest handler the request reaches. Call once per request, in the first middleware, before `next()`. */
export function trackHandler(c: Context): void {
  const req = c.req;
  if (deepest.has(req)) return;
  let current = req.routeIndex;
  let max = current;
  Object.defineProperty(req, "routeIndex", {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (index: number) => {
      current = index;
      if (index > max) max = index;
    },
  });
  deepest.set(req, () => max);
}

/** Runs `read` (route path, path parameters) as the handler that answered saw them. */
export function atHandler<T>(c: Context, read: () => T): T {
  const max = deepest.get(c.req);
  if (!max) return read();
  const own = c.req.routeIndex;
  c.req.routeIndex = max();
  try {
    return read();
  } finally {
    c.req.routeIndex = own;
  }
}

/** The route pattern of the handler that answered (`/v1/admin/widgets/:id`); empty when none matched. */
export const handlerRoute = (c: Context): string => atHandler(c, () => routePath(c));

/** The route pattern a request will reach, for a middleware that refuses it before any handler (the last that matches). */
export const matchedRoute = (c: Context): string => routePath(c, -1);

/** A path parameter as the handler that answered saw it. */
export const handlerParam = (c: Context, name: string): string | undefined => atHandler(c, () => c.req.param(name));

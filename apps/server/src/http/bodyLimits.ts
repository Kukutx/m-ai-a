import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv } from "./env.js";

/** The answer to a body over its limit (413). */
export type TooLarge = (c: Context) => Response | Promise<Response>;

/**
 * A body limit for routes behind sign-in, in two steps, so that no byte of a body is read for a caller who is not
 * signed in:
 * - `beforeSignIn` reads nothing. A body that declares a length (Content-Length) over `maxSize` is refused from that
 *   header alone; any other goes on unread, also one sent without a length (chunked). The sign-in checks read headers
 *   only, so a caller they refuse never has a body read.
 * - `afterSignIn` bounds what is read, as Hono's bodyLimit does. It holds a body sent without a length in memory up to
 *   `maxSize`, which is why it runs only once the caller is known.
 */
export function signedInBodyLimit(o: { maxSize: number; onError: TooLarge }): { beforeSignIn: MiddlewareHandler<AppEnv>; afterSignIn: MiddlewareHandler<AppEnv> } {
  return {
    beforeSignIn: async (c, next) => {
      const declared = c.req.header("content-length");
      if (declared !== undefined && c.req.header("transfer-encoding") === undefined && Number.parseInt(declared, 10) > o.maxSize) return o.onError(c);
      await next();
    },
    afterSignIn: bodyLimit(o),
  };
}

/**
 * CONSOLE_PREVIEW=platform: the new console (/console/) for the provider's operators and the support sessions they open
 * only. Its calls carry the console header; from anyone else (a customer's person or admin key) they are refused with
 * `console_platform_only`, and the console sends that person to the classic one. A sign-in there ends in no session for
 * them either (auth/signIn.ts, and the key sign-in); this is what holds for a session made before their role ended, and
 * for a credential in Authorization. Signing out still answers. Calls without the header (the classic console, scripts)
 * are untouched.
 */
import { CONSOLE_HEADER } from "@m-ai-a/protocol";
import type { MiddlewareHandler } from "hono";
import { forbidden } from "../lib/errors.js";
import type { AppEnv, Services } from "../http/env.js";

export const CONSOLE_PLATFORM_ONLY = "console_platform_only";

/** The refusal, for a call or a sign-in of anyone but the provider's staff. */
export const platformOnly = () => forbidden("this console is for the provider's staff: sign in to the classic console", { reason: CONSOLE_PLATFORM_ONLY });

export function platformConsoleOnly(s: Pick<Services, "cfg">): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (s.cfg.CONSOLE_PREVIEW_PLATFORM && c.req.header(CONSOLE_HEADER) === "1" && c.req.path !== "/v1/admin/logout") {
      const actor = c.get("actor");
      if (actor.type !== "support" && !actor.platformRole) {
        throw platformOnly();
      }
    }
    await next();
  };
}

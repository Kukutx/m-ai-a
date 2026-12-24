/**
 * Who may call the platform API (1.0.55), set as `c.get("operator")`:
 * - an operator: a console session (in Authorization, or the browser's cookie of the new console) of a person of the
 *   platform organization, enabled, with an authenticator app (403 `second_factor_required` until they set one up in
 *   My account). A passkey alone is not enough here: every marked call (entering a customer's console, making a
 *   customer managed) is confirmed with a fresh code of the app, claimed once, and the console has no passkey proof for
 *   a single call. A customer's session is 403 `platform_operator`: customers never reach /v1/platform.
 * - a named platform key (`ga_platform_…`): alive, with its role.
 * - the installation's PLATFORM_ADMIN_TOKEN, while it is set (scripts).
 * Off (PLATFORM_API), every route answers 404, as if it did not exist. Each caller is limited per minute, and failed
 * credentials per address. Marked calls on an operator's session take a current authenticator code in
 * PLATFORM_CODE_HEADER, used up by that one call; on the cookie, without that header, they are confirmed again as on
 * /v1/admin.
 */
import type { Context, MiddlewareHandler } from "hono";
import { CONSOLE_SESSION_HEADER, ErrorCode, PLATFORM_CODE_HEADER, PLATFORM_TOKEN_PERMISSIONS, type PlatformRole } from "@m-ai-a/protocol";
import { hasKeyPrefix } from "../auth/adminKey.js";
import { CONSOLE_SESSION_PREFIX, findSessionUser } from "../auth/console.js";
import { findCookieSession } from "../auth/cookieSession.js";
import { platformRolePermissions, type PlatformActor } from "../auth/permissions.js";
import { newConsoleOn } from "../config.js";
import { requestMeta } from "../auth/signIn.js";
import { safeEqual, sha256 } from "../lib/crypto.js";
import { ApiError, forbidden, unauthorized } from "../lib/errors.js";
import { platformKeyActor, PLATFORM_KEY_PREFIX } from "../platform/keys.js";
import { PLATFORM_TOKEN_NAME } from "../platform/log.js";
import { platformApiOn, platformOrganizationId } from "../platform/organization.js";
import { fromConsolePage, noStore, noStoreOnResponse, publicOrigin, requireConfirmation, sessionCookie, sessionEnded, sessionInfo } from "./consoleSession.js";
import { ConfirmFirst, confirmRequired } from "./confirmFirst.js";
import type { AppEnv, Services } from "./env.js";
import { bearer } from "./middleware.js";
import { secondFactorService } from "./routes/secondFactor.js";
import { signIns } from "./routes/signIn.js";

/** Calls per minute for one caller (operator, key or the token), and failed credentials per address. */
export const PLATFORM_LIMITS = { perCaller: { limit: 600, seconds: 60 }, failures: { limit: 30, seconds: 15 * 60 } } as const;

type Tx = Parameters<NonNullable<AppEnv["Variables"]["confirm"]>>[1];

interface OperatorFacts {
  platform_role: PlatformRole | null;
  /** An authenticator app: what confirms each marked call (codeConfirmation). */
  has_app: boolean;
}

async function operatorFacts(s: Services, userId: string): Promise<OperatorFacts | null> {
  const [r] = await s.sql<OperatorFacts[]>`
    SELECT u.platform_role, u.totp_secret_enc IS NOT NULL AS has_app
    FROM console_users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = ${userId} AND t.kind = 'platform'`;
  return r ?? null;
}

const notOperator = () => forbidden("only the provider's operators use the platform API", { reason: "platform_operator" });
const noFactor = () =>
  forbidden("set up an authenticator app in My account before using the platform: its codes confirm entering a customer's console", {
    reason: "second_factor_required",
    factor: "totp",
  });

/** The operator of a person's session, or a refusal. */
async function operatorOf(s: Services, user: { id: string; email: string; tenant_id: string }, session: PlatformActor["session"]): Promise<PlatformActor> {
  const facts = await operatorFacts(s, user.id);
  if (!facts?.platform_role) throw notOperator();
  if (!facts.has_app) throw noFactor();
  return {
    kind: "operator", id: user.id, name: user.email, email: user.email, role: facts.platform_role,
    permissions: platformRolePermissions(facts.platform_role), tenantId: user.tenant_id, session,
  };
}

/**
 * A marked call takes a current code of the operator's authenticator app in the header (always in Authorization; on the
 * cookie, when it is sent). A code is used up, and a wrong one counted, whatever becomes of the call: so it is checked
 * on connections of its own, never while the call's transaction holds one (ConfirmFirst).
 */
function codeConfirmation(c: Context<AppEnv>, s: Services, operatorId: string): AppEnv["Variables"]["confirm"] {
  return async (action, tx) => {
    if (c.get("confirmed")) return null;
    const code = c.req.header(PLATFORM_CODE_HEADER)?.trim();
    if (tx) throw code ? new ConfirmFirst(action, ["totp"]) : confirmRequired(action, ["totp"]);
    const account = await signIns(s).account(operatorId);
    if (!account) throw sessionEnded();
    if (!code) throw confirmRequired(action, ["totp"]);
    await secondFactorService(s).stepUp(account, { code, proofs: ["totp"] }, `platform ${action}`, requestMeta(c));
    c.set("confirmed", true);
    return null;
  };
}

export function platformAuth(s: Services): MiddlewareHandler<AppEnv> {
  const expected = s.cfg.PLATFORM_ADMIN_TOKEN ? sha256(s.cfg.PLATFORM_ADMIN_TOKEN) : null;
  const on = platformApiOn(s.cfg);
  const failKey = (c: Context<AppEnv>) => `platform:fail:${c.get("clientIp") ?? "unknown"}`;
  const failed = async (c: Context<AppEnv>, message: string) => {
    await s.limiter.hit(failKey(c), PLATFORM_LIMITS.failures.limit, PLATFORM_LIMITS.failures.seconds);
    return unauthorized(message);
  };
  // An address that has used up its failed credentials is refused before any credential is checked, the right one included.
  const tooManyFailures = () =>
    new ApiError(ErrorCode.RateLimited, "too many failed credentials from this address, try again later", { limit: PLATFORM_LIMITS.failures.limit, windowSeconds: PLATFORM_LIMITS.failures.seconds }, 60);
  const limit = (a: PlatformActor) => s.limiter.hit(`platform:${a.kind}:${a.id ?? "token"}`, PLATFORM_LIMITS.perCaller.limit, PLATFORM_LIMITS.perCaller.seconds);

  return async (c, next) => {
    // Off: the platform API does not exist (404, not 401: nothing to probe).
    if (!on) throw new ApiError(ErrorCode.NotFound, "route not found");

    // An operator's session in the browser's cookie: read only without Authorization, with the cookie's checks.
    if (newConsoleOn(s.cfg) && c.req.header("authorization") === undefined) {
      const cookie = sessionCookie(c, s.cfg);
      if (cookie !== null) {
        noStore(c);
        fromConsolePage(c, publicOrigin(s.cfg));
        const session = await findCookieSession(s.sql, cookie, s.cfg.CONSOLE_IDLE_MINUTES);
        if (!session) throw sessionEnded();
        // A customer's session (a person's or an admin key's) is refused as such first, and told nothing about itself.
        if (!session.userId || !session.email) throw notOperator();
        const op = await operatorOf(s, { id: session.userId, email: session.email, tenant_id: session.tenantId }, { kind: "cookie", tokenHash: session.tokenHash });
        const account = (id: string, tx?: Tx) => signIns(s).account(id, tx);
        if (c.req.header(CONSOLE_SESSION_HEADER) !== session.publicId) {
          const info = sessionInfo(s.cfg, session, await account(session.userId));
          throw new ApiError(ErrorCode.Conflict, "this browser is signed in to another session now", { reason: "session_changed", session: info });
        }
        await limit(op);
        c.set("operator", op);
        c.set("cookieSession", session);
        // The code with the call itself, or a proof given for this exact call before it: never neither.
        c.set("confirm", c.req.header(PLATFORM_CODE_HEADER) !== undefined ? codeConfirmation(c, s, session.userId) : (action, tx) => requireConfirmation(c, s, action, account, tx));
        await next();
        noStoreOnResponse(c);
        return;
      }
    }

    const token = bearer(c);
    if (!token) throw await failed(c, "missing platform credentials");
    if (await s.limiter.full(failKey(c), PLATFORM_LIMITS.failures.limit, PLATFORM_LIMITS.failures.seconds)) throw tooManyFailures();
    let op: PlatformActor | null = null;
    if (hasKeyPrefix(token, CONSOLE_SESSION_PREFIX)) {
      const user = await findSessionUser(s.sql, token);
      if (!user) throw await failed(c, "your console session has expired; sign in again");
      op = await operatorOf(s, user, { kind: "bearer", tokenHash: sha256(token) });
      c.set("confirm", codeConfirmation(c, s, user.id));
    } else if (token.startsWith(PLATFORM_KEY_PREFIX)) {
      op = await platformKeyActor(s.sql, token, await platformOrganizationId(s.sql));
    } else if (expected && safeEqual(sha256(token), expected)) {
      op = {
        kind: "token", id: null, name: PLATFORM_TOKEN_NAME, email: null, role: null,
        permissions: new Set(PLATFORM_TOKEN_PERMISSIONS), tenantId: await platformOrganizationId(s.sql),
      };
    }
    if (!op) throw await failed(c, "invalid platform credentials");
    await limit(op);
    c.set("operator", op);
    await next();
  };
}

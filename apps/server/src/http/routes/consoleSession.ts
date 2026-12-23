/**
 * The console's session in the browser (ADR 0008), only where the new console is served (CONSOLE_PREVIEW `true` or
 * `platform`): off, every route here answers 404 and no cookie is set or read anywhere. The probe says who the cookie is;
 * the hand-over moves a classic console's sign-in into the cookie (with `platform`, of the provider's staff alone: for
 * anyone else it is as with the preview off); the key sign-in turns a typed admin key into a session (the browser keeps
 * nothing); the keep-alive holds a session while a console page is open (CONSOLE_IDLE_MINUTES). A password sign-in from
 * the new console sets the cookie itself (routes/signIn.ts). Sign out is POST /v1/admin/logout.
 */
import type { Context, Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import { ConfirmInput, ConsoleKeySignIn, ConsoleSessionProbe, ConsoleSessionStarted, ErrorCode, type ConfirmProof } from "@m-ai-a/protocol";
import { ADMIN_KEY_PREFIX, hasKeyPrefix } from "../../auth/adminKey.js";
import { CONSOLE_SESSION_PREFIX } from "../../auth/console.js";
import {
  bodyDigest,
  createCookieSession,
  endCookieSessions,
  findCookieSession,
  proofTarget,
  replaceCookieSession,
  storeProof,
  takeBearerSession,
  usableAdminKey,
  type CookieSession,
  type NewCookieSession,
} from "../../auth/cookieSession.js";
import { PER_IP } from "../../auth/limits.js";
import { newConsoleOn } from "../../config.js";
import { platformOnly } from "../../platform/consoleGate.js";
import { platformRoleOf } from "../../platform/organization.js";
import { requestMeta, type AccountRow, type RequestMeta } from "../../auth/signIn.js";
import { recordAudit } from "../../lib/audit.js";
import { ApiError, conflictBecause, forbidden } from "../../lib/errors.js";
import { activeTraceIds } from "../../lib/telemetry.js";
import { confirmWith, cookieValues, fromConsolePage, noStore, publicOrigin, sessionCookie, sessionCookieName, sessionEnded, sessionInfo, setSessionCookie, setsCookie } from "../consoleSession.js";
import { route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { bearer } from "../middleware.js";
import { secondFactorService } from "./secondFactor.js";
import { signIns } from "./signIn.js";
import type { Sql } from "../../db/pool.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

const TAG = "Console sign-in";
const PREVIEW = "Only with `CONSOLE_PREVIEW` on (`true` or `platform`); otherwise `404`.";
/** The same answer as an unknown route: with the preview off these routes do not exist. */
const routeNotFound = () => new ApiError(ErrorCode.NotFound, "route not found");

/** Paths of this file, closed with the preview off before anything reads them (registered before the admin API's middleware). */
export const CONSOLE_SESSION_PATHS = ["/auth/console-session/*", "/v1/admin/session/*"];

export function consoleSessionGate(s: Services): MiddlewareHandler<AppEnv> {
  return async (_c, next) => {
    if (!newConsoleOn(s.cfg)) throw routeNotFound();
    await next();
  };
}

/** A bearer credential that cannot be handed over: unknown, ended, or neither a console session nor an admin key. */
const credentialInvalid = () =>
  new ApiError(ErrorCode.Unauthorized, "this sign-in has ended or the key is not valid: sign in again", { reason: "credential_invalid" });
/** One answer for every key that cannot sign in. */
const keyInvalid = () => new ApiError(ErrorCode.InvalidKey, "this key is not valid: check it, or ask for a new one");

export function consoleSessionRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const accounts = signIns(s);
  const origin = publicOrigin(cfg);
  const account = (id: string) => accounts.account(id);
  const factors = secondFactorService(s);

  /** The cookie session just made, as the console describes it. */
  const describe = (created: NewCookieSession, who: Omit<CookieSession, "tokenHash" | "publicId" | "expiresAt">, person: AccountRow | null) =>
    sessionInfo(cfg, { ...who, tokenHash: Buffer.alloc(0), publicId: created.publicId, expiresAt: created.expiresAt }, person);

  /** Every cookie of the session's name this request carried: the call ends their sessions (a replaced cookie leaves no live row). */
  const carried = (c: Context<AppEnv>) => cookieValues(c.req.header("cookie"), sessionCookieName(cfg));

  /** An audit entry by a key's session. */
  const keyAudit = (session: CookieSession, action: string, changes: unknown, meta: RequestMeta, tx: Tx = sql) => {
    const ids = activeTraceIds();
    return recordAudit(tx, {
      tenant_id: session.tenantId, actor_type: "api_key", actor_id: session.keyId, actor_name: session.name, action, method: meta.method, route: meta.route,
      target_type: "keys", target_id: session.keyId, status: action.endsWith("-denied") ? 403 : 200, ip: meta.ip, user_agent: meta.userAgent,
      request_id: meta.requestId, trace_id: "trace_id" in ids ? ids.trace_id : null, changes,
    });
  };

  /**
   * A credential that is not handed over. With `platform` only a live session of the provider's staff is: every other
   * credential, whatever it is, gets the answer of a route that does not exist, as with the preview off.
   */
  const notHandedOver = () => (cfg.CONSOLE_PREVIEW_PLATFORM ? routeNotFound() : credentialInvalid());

  /** A key's session (the hand-over of a typed key, or the key sign-in). */
  const keySession = async (c: Context<AppEnv>, key: string, via: "handover" | "key", meta: RequestMeta) => {
    const out = await sql.begin(async (tx) => {
      const k = await usableAdminKey(tx, key);
      if (!k) return null;
      // A revocation at this moment waits for this (or ends this session after it: endKeySessions).
      await tx`SELECT 1 FROM admin_keys WHERE id = ${k.id} FOR SHARE`;
      await endCookieSessions(tx, carried(c));
      const created = await createCookieSession(tx, { keyId: k.id }, { method: "key", factor: null, hours: cfg.CONSOLE_SESSION_HOURS, ip: meta.ip, userAgent: meta.userAgent });
      const ids = activeTraceIds();
      await recordAudit(tx, {
        tenant_id: k.tenant_id, actor_type: "api_key", actor_id: k.id, actor_name: k.name, action: "auth.key-session", method: meta.method, route: meta.route,
        target_type: "keys", target_id: k.id, status: 200, ip: meta.ip, user_agent: meta.userAgent, request_id: meta.requestId,
        trace_id: "trace_id" in ids ? ids.trace_id : null, changes: { via },
      });
      return { created, k };
    });
    if (!out) return null;
    setSessionCookie(c, cfg, out.created.token);
    const who = { method: "key" as const, factor: null, tenantId: out.k.tenant_id, userId: null, keyId: out.k.id, name: out.k.name, email: null, role: "owner" as const };
    return describe(out.created, who, null);
  };

  route(app, {
      method: "get", path: "/auth/console-session", tag: TAG, summary: "Who the browser's console session is",
      description:
        "The session held in the browser's cookie, or `session: null`. Send the console header (`x-m-ai-a-console: 1`). How a new tab, a " +
        "reload or the classic console find the session; it counts as use (the idle limit). `403` (`reason` `console_header`, `fetch_site`, `origin`) for a " +
        "request that does not come from the console's pages, `400 cookie_ambiguous` for two cookies of the name, `429` past the limit per address. " + PREVIEW,
      auth: "none", response: { status: 200, schema: ConsoleSessionProbe },
    },
    async (c) => {
      noStore(c);
      fromConsolePage(c, origin);
      await s.limiter.hit(`auth:console-probe:${requestMeta(c).ipKey}`, PER_IP.probe.limit, PER_IP.probe.seconds);
      const token = sessionCookie(c, cfg);
      // A console page that opens is a console open: the probe counts as use, like any request (ADR 0008).
      const session = token ? await findCookieSession(sql, token, cfg.CONSOLE_IDLE_MINUTES) : null;
      const body: ConsoleSessionProbe = { session: session ? sessionInfo(cfg, session, session.userId ? await account(session.userId) : null) : null };
      return c.json(body);
    });

  route(app, {
      method: "post", path: "/auth/console-session/handover", tag: TAG, summary: "Move a classic console sign-in into the browser's cookie",
      description:
        "With the classic console's credential in `Authorization`: a session token (`ga_cs_…`) becomes a session in the cookie for the same " +
        "person, with the same expiry, sign-in method and second factor, and ends in the same transaction (a copy of it is dead); an admin key " +
        "becomes a key's session, as POST /auth/console-session/key. Ends the session of any cookie the request came with; the customers' consoles " +
        "opened from it go on when it was the same person's and alive (1.0.58). The token is only " +
        "in `Set-Cookie`. POST, JSON (`415 json_required`), the console header and an `Origin` equal to the server's (`403 origin`). " +
        "`401 credential_invalid` for a credential that cannot be handed over; `409 confirm_unavailable` for a sign-in that cannot confirm " +
        "actions again in this version (single sign-on, or a person whose only second factor is a passkey): it stays as it was. `403 https_required` in " +
        "production on a plain http address other than localhost: no session is made in the cookie there. With `CONSOLE_PREVIEW=platform` only a live session " +
        "of the provider's staff is moved (1.0.57): any other credential gets `404` and stays as it was. " + PREVIEW,
      auth: "none", body: z.object({}), bodyOptional: true, response: { status: 200, schema: ConsoleSessionStarted },
    },
    async (c) => {
      setsCookie(c, cfg);
      const meta = requestMeta(c);
      await s.limiter.hit(`auth:console-cookie:${meta.ipKey}`, PER_IP.cookieSignIn.limit, PER_IP.cookieSignIn.seconds);
      const credential = bearer(c);
      if (!credential) throw notHandedOver();
      if (hasKeyPrefix(credential, ADMIN_KEY_PREFIX)) {
        // An admin key is a customer's: with `platform` none is looked at.
        const info = cfg.CONSOLE_PREVIEW_PLATFORM ? null : await keySession(c, credential, "handover", meta);
        if (!info) throw notHandedOver();
        return c.json({ session: info } satisfies ConsoleSessionStarted);
      }
      if (!hasKeyPrefix(credential, CONSOLE_SESSION_PREFIX)) throw notHandedOver();
      // A refusal for a known person is recorded after the transaction, which it rolls back (the classic sign-in stays).
      let refused: { person: AccountRow; method: string } | null = null;
      const out = await sql.begin(async (tx) => {
        const taken = await takeBearerSession(tx, credential);
        if (!taken) throw notHandedOver();
        // The person's row is locked by now, so a role taken away at this moment counts. Rolled back: their session stays.
        if (cfg.CONSOLE_PREVIEW_PLATFORM && !(await platformRoleOf(tx, taken.userId))) throw notHandedOver();
        const person = (await accounts.account(taken.userId, tx))!;
        // Stage 1: only sessions that can confirm actions again here (a code, or the password without a second factor).
        if (!confirmWith({ method: taken.method }, person).length) {
          refused = { person, method: taken.method };
          throw conflictBecause("this sign-in cannot confirm changes in the new console yet: keep using the classic console", "confirm_unavailable");
        }
        const created = await replaceCookieSession(tx, carried(c), taken.userId, {
          method: taken.method, factor: taken.factor, expiresAt: taken.expiresAt, idleMinutes: cfg.CONSOLE_IDLE_MINUTES, ip: meta.ip, userAgent: meta.userAgent,
        });
        await accounts.audit(tx, person, "auth.console-handover", { method: taken.method, factor: taken.factor }, meta);
        return { created, person, taken };
      }).catch(async (err: unknown) => {
        if (refused) await accounts.audit(sql, refused.person, "auth.console-handover-denied", { reason: "confirm_unavailable", method: refused.method }, meta);
        throw err;
      });
      setSessionCookie(c, cfg, out.created.token);
      const p = out.person;
      const who = { method: out.taken.method, factor: out.taken.factor, tenantId: p.tenant_id, userId: p.id, keyId: null, name: p.name, email: p.email, role: p.role };
      return c.json({ session: describe(out.created, who, p) } satisfies ConsoleSessionStarted);
    });

  route(app, {
      method: "post", path: "/auth/console-session/key", tag: TAG, summary: "Sign in to the console with an admin key, into the browser's cookie",
      description:
        "The key is sent once and becomes a key's session in the cookie: it acts as the key (owner), lasts `CONSOLE_SESSION_HOURS` and ends " +
        "at once when the key is revoked or the organization suspended. The browser keeps no key. Ends the session of any cookie the request " +
        "came with. Every failure is `401 invalid_key`. Same rules as the hand-over (POST, JSON, console header, `Origin`, `403 https_required`); `429` past the " +
        "limit per address. With `CONSOLE_PREVIEW=platform` the new console is not for admin keys: `403 console_platform_only`, and no key is looked at. " + PREVIEW,
      auth: "none", body: ConsoleKeySignIn, response: { status: 200, schema: ConsoleSessionStarted },
    },
    async (c, { body }) => {
      setsCookie(c, cfg);
      const meta = requestMeta(c);
      await s.limiter.hit(`auth:console-cookie:${meta.ipKey}`, PER_IP.cookieSignIn.limit, PER_IP.cookieSignIn.seconds);
      // An admin key is a customer's, never the provider's staff: the same answer for every key, a right one included.
      if (cfg.CONSOLE_PREVIEW_PLATFORM) throw platformOnly();
      const info = await keySession(c, body.key, "key", meta);
      if (!info) throw keyInvalid();
      return c.json({ session: info } satisfies ConsoleSessionStarted);
    });

  route(app, {
      method: "post", path: "/v1/admin/session/confirm", tag: "Admin: my account", summary: "Confirm an action again (the browser's console session)",
      description:
        "A call marked `x-confirm` answered `403 confirm_required` (with `action` and `methods`, the proofs this session can give) on a session in " +
        "the browser's cookie. Send the exact request it is about to repeat (`method`, `path` with its query, `body` as JSON, or none) with one " +
        "proof: `code` (a person with an authenticator app), `password` (a person without a second factor) or `key` (a key's session: the " +
        "same key). The proof is kept for that session and that exact request for two minutes, once; then repeat the request. " +
        "`403 step_up` for a wrong or missing proof (with `methods`, and `cause` `code_wrong` or `code_used` for a code); `409 confirm_unavailable` when this session has no proof it can give " +
        "in this version; `409 cookie_only` in Authorization (nothing is asked there); `429` past the limit per address. " + PREVIEW,
      auth: "admin", body: ConfirmInput, response: { status: 204 },
    },
    async (c, { body }) => {
      const session = c.get("cookieSession");
      if (!session) throw conflictBecause("only a console session in the browser confirms again: in Authorization nothing is asked", "cookie_only");
      const meta = requestMeta(c);
      await s.limiter.hit(`auth:console-confirm:${meta.ipKey}`, PER_IP.confirm.limit, PER_IP.confirm.seconds);
      const target = proofTarget(body.method, body.path);
      const about = { method: target.method, path: target.path };
      let proof: ConfirmProof;
      if (session.keyId) {
        // The key typed again: this session's own key, still usable.
        const k = body.key ? await usableAdminKey(sql, body.key) : null;
        if (!k || k.id !== session.keyId) {
          await keyAudit(session, "auth.step-up-denied", { check: "key", ...about }, meta).catch((err) => s.log.error({ err }, "audit log write failed"));
          throw forbidden("type this session's admin key again", { reason: "step_up", methods: ["key"] });
        }
        proof = "key";
      } else {
        const person = await accounts.account(session.userId!);
        if (!person) throw sessionEnded();
        const proofs = confirmWith(session, person);
        await factors.stepUp(person, { current: body.password, code: body.code, proofs }, `confirm ${target.method} ${target.path}`, meta);
        proof = proofs.includes("totp") ? "totp" : "password";
      }
      await sql.begin(async (tx) => {
        await storeProof(tx, session.tokenHash, target.method, target.path, bodyDigest(body.body ?? null));
        if (session.keyId) await keyAudit(session, "auth.step-up", { proof, ...about }, meta, tx);
        else await accounts.audit(tx, (await accounts.account(session.userId!, tx))!, "auth.step-up", { proof, ...about }, meta);
      });
      return c.body(null, 204);
    });

  route(app, {
      method: "post", path: "/v1/admin/session/keep-alive", tag: "Admin: my account", summary: "Keep the browser's console session alive",
      description:
        "The console sends it every few minutes while one of its pages is open, so a session in the cookie ends `CONSOLE_IDLE_MINUTES` after " +
        "the last console page is closed, not while someone types. Nothing else changes; the overall expiry stays. " + PREVIEW,
      auth: "admin", response: { status: 204 },
    },
    // The request itself is the use: the cookie's lookup writes it (at most once a minute).
    async (c) => c.body(null, 204));
}

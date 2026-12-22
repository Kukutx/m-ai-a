/**
 * The console's session in the browser, the HTTP side (ADR 0008; only where the new console is served, newConsoleOn):
 * the cookie, the checks every request with it passes, and confirming again. The rows are in auth/cookieSession.ts, the
 * routes in routes/consoleSession.ts and, for a sign-in, routes/signIn.ts.
 *
 * - The cookie: `__Host-ga_console` on an https PUBLIC_BASE_URL (host-only, Secure, Path=/: no other host name of the
 *   domain can set it), `ga_console` over http; HttpOnly, SameSite=Strict, no Max-Age. The server reads only the name
 *   that fits its own address, and only where named here: /v1/admin and /v1/platform without Authorization, the probe,
 *   and the calls that set it (a sign-in from the new console, the hand-over, the key sign-in). Two cookies of that name
 *   in one request are refused (which one is ours cannot be told).
 * - Every request with it: from the console's own pages (the console header; Sec-Fetch-Site same-origin and Origin
 *   equal to PUBLIC_BASE_URL's when sent), alive, and naming its session's public id (else 409 session_changed, so a
 *   tab left on one account cannot write into another). Its answers are never stored by a cache.
 * - An operator's tab inside a customer's console names its support session there instead (`sps_`, a registered prefix):
 *   the caller is then that support session, found from the name and the cookie's own session together. The name is not a
 *   credential: with another person's cookie, or none, it opens nothing.
 * - Calls that set it are stricter: POST, JSON only, Origin present and equal. In production none is made on a plain
 *   http address other than this machine's (403 https_required): without Secure and the prefix, the cookie could be read
 *   on the network and set by another host of the same site.
 */
import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import { CONSOLE_HEADER, CONSOLE_SESSION_HEADER, ErrorCode, type ConfirmAction, type ConfirmProof, type ConsoleSessionInfo } from "@m-ai-a/protocol";
import { isLocalAddress, type Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { bodyDigest, findCookieSession, proofTarget, restoreProof, takeProof, type CookieSession } from "../auth/cookieSession.js";
import type { AccountRow } from "../auth/signIn.js";
import { ApiError, badRequest, forbidden } from "../lib/errors.js";
import { keyActor, personActor } from "../auth/permissions.js";
import { namedSessionFor } from "../platform/hooks.js";
import { platformRoleOf } from "../platform/organization.js";
import { isJsonType } from "./define.js";
import type { AppEnv, Services } from "./env.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The cookie's name for this server's address. */
export const sessionCookieName = (cfg: Pick<Config, "PUBLIC_BASE_URL">): string => (secureAddress(cfg) ? "__Host-ga_console" : "ga_console");
export const secureAddress = (cfg: Pick<Config, "PUBLIC_BASE_URL">): boolean => cfg.PUBLIC_BASE_URL.startsWith("https://");
export const publicOrigin = (cfg: Pick<Config, "PUBLIC_BASE_URL">): string => new URL(cfg.PUBLIC_BASE_URL).origin;
/** No session is made in the cookie: production on plain http, at an address other than this machine's (the same test as the name). */
export const cookieSessionsRefused = (cfg: Pick<Config, "PUBLIC_BASE_URL" | "NODE_ENV">): boolean =>
  cfg.NODE_ENV === "production" && !secureAddress(cfg) && !isLocalAddress(cfg.PUBLIC_BASE_URL);

/**
 * A part of a Cookie header without the white space around it: the space and the tab, as the standard writes it (RFC 6265,
 * section 5.2). Every other character is part of the name or the value, unlike for `trim()`.
 */
function unspaced(part: string): string {
  const space = (at: number) => part[at] === " " || part[at] === "\t";
  let from = 0;
  let to = part.length;
  while (from < to && space(from)) from++;
  while (to > from && space(to - 1)) to--;
  return part.slice(from, to);
}

/** Every value of the cookie `name` in a Cookie header, in order (a planted second one included). */
export function cookieValues(header: string | undefined, name: string): string[] {
  if (!header || !header.includes(name)) return [];
  const out: string[] = [];
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || unspaced(part.slice(0, eq)) !== name) continue;
    let v = unspaced(part.slice(eq + 1));
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    out.push(v);
  }
  return out;
}

/** The cookie of this request: null without one; two or more are refused (400 cookie_ambiguous). */
export function sessionCookie(c: Context<AppEnv>, cfg: Pick<Config, "PUBLIC_BASE_URL">): string | null {
  const values = cookieValues(c.req.header("cookie"), sessionCookieName(cfg));
  if (values.length > 1) {
    throw badRequest("this browser sent two console sessions; sign out, or clear this site's cookies, and sign in again", { reason: "cookie_ambiguous" });
  }
  return values[0] ?? null;
}

/** Sets the session cookie: HttpOnly, SameSite=Strict, Path=/, no Domain and no Max-Age (it lasts the browser session; the server's limits decide). */
export function setSessionCookie(c: Context<AppEnv>, cfg: Pick<Config, "PUBLIC_BASE_URL">, token: string): void {
  setCookie(c, sessionCookieName(cfg), token, { httpOnly: true, secure: secureAddress(cfg), sameSite: "Strict", path: "/" });
}

/** Clears the session cookie (sign out). */
export function clearSessionCookie(c: Context<AppEnv>, cfg: Pick<Config, "PUBLIC_BASE_URL">): void {
  setCookie(c, sessionCookieName(cfg), "", { httpOnly: true, secure: secureAddress(cfg), sameSite: "Strict", path: "/", maxAge: 0 });
}

/** Answers to a request with the cookie are never stored: on the answer being built, and on any error answer after it. */
export function noStore(c: Context<AppEnv>): void {
  c.header("Cache-Control", "no-store");
}

/** After the handler: the final answer (a raw Response too) gets no-store. */
export function noStoreOnResponse(c: Context<AppEnv>): void {
  try {
    c.res.headers.set("Cache-Control", "no-store");
  } catch {
    // Headers of a response that cannot change: copy it.
    c.res = new Response(c.res.body, c.res);
    c.res.headers.set("Cache-Control", "no-store");
  }
}

/**
 * Check 1: the request comes from the console's own pages. The console header is required (a page of another origin
 * cannot send it without a preflight, which this server never answers); Sec-Fetch-Site, when sent, is same-origin;
 * Origin, when sent, is PUBLIC_BASE_URL's exactly ("null" and look-alikes are other origins). A request with neither is
 * taken on the header alone: browsers send no Fetch Metadata to an http address that is not localhost, and no Origin
 * on a same-origin GET.
 */
export function fromConsolePage(c: Context<AppEnv>, origin: string): void {
  if (c.req.header(CONSOLE_HEADER) !== "1") throw forbidden("this request does not come from the console", { reason: "console_header" });
  const site = c.req.header("sec-fetch-site");
  if (site !== undefined && site !== "same-origin") throw forbidden("this request comes from another website", { reason: "fetch_site" });
  const from = c.req.header("origin");
  if (from !== undefined && from !== origin) throw forbidden("this request comes from another website", { reason: "origin", expected: origin });
}

/** The rule for calls that set the cookie (each registered for POST only): a server where it may be set, check 1, JSON only, and an Origin that is present and equal. */
export function setsCookie(c: Context<AppEnv>, cfg: Pick<Config, "PUBLIC_BASE_URL" | "NODE_ENV">): void {
  noStore(c);
  if (cookieSessionsRefused(cfg)) {
    throw forbidden("the new console signs in only over https on this server: keep using the classic console", { reason: "https_required" });
  }
  const origin = publicOrigin(cfg);
  fromConsolePage(c, origin);
  if (!/^application\/json\s*(;|$)/i.test(c.req.header("content-type") ?? "")) {
    throw new ApiError(ErrorCode.BadRequest, "send the request as JSON (content-type: application/json)", { reason: "json_required" }, undefined, 415);
  }
  if (c.req.header("origin") !== origin) throw forbidden("this request comes from another website", { reason: "origin", expected: origin });
}

/** The answer when the cookie's session is not alive (expired, idle, ended, its person or key no longer allowed). */
export const sessionEnded = () => new ApiError(ErrorCode.Unauthorized, "your console session has ended; sign in again", { reason: "session_ended" });

/**
 * The proofs a session can confirm with now (§2.6 of the design): a key's session, the key; a password session, a code
 * when the person has an authenticator app, the password when they have no second factor. A person with passkeys only
 * and a single sign-on session confirm in a later version (a passkey, a new round trip to the provider): none yet.
 */
export function confirmWith(session: Pick<CookieSession, "method">, account: Pick<AccountRow, "password_hash" | "totp_secret_enc" | "has_passkey"> | null): ConfirmProof[] {
  if (session.method === "key") return ["key"];
  if (session.method !== "password" || !account) return [];
  if (account.totp_secret_enc) return ["totp"];
  if (account.has_passkey) return [];
  return account.password_hash ? ["password"] : [];
}

/** How the console describes a cookie session (probe, sign-in, hand-over, key sign-in, session_changed). */
export function sessionInfo(cfg: Pick<Config, "CONSOLE_IDLE_MINUTES">, s: CookieSession, account: Pick<AccountRow, "password_hash" | "totp_secret_enc" | "has_passkey"> | null): ConsoleSessionInfo {
  return {
    id: s.publicId,
    expiresAt: s.expiresAt.toISOString(),
    idleMinutes: cfg.CONSOLE_IDLE_MINUTES,
    method: s.method,
    factor: s.factor,
    actor: { type: s.keyId ? "api_key" : "user", id: (s.keyId ?? s.userId)!, name: s.name, email: s.email, role: s.role },
    tenantId: s.tenantId,
    confirmWith: confirmWith(s, account),
  };
}

/**
 * /v1/admin with the cookie and without Authorization: the three checks, then the caller as Authorization would set
 * it (a person, or a key acting as owner). Every answer gets no-store.
 */
export async function cookieAdminAuth(c: Context<AppEnv>, s: Services, token: string, next: () => Promise<void>, account: (userId: string) => Promise<AccountRow | null>): Promise<void> {
  noStore(c);
  fromConsolePage(c, publicOrigin(s.cfg));
  const session = await findCookieSession(s.sql, token, s.cfg.CONSOLE_IDLE_MINUTES);
  if (!session) throw sessionEnded();
  const name = c.req.header(CONSOLE_SESSION_HEADER);
  const named = name ? namedSessionFor(name) : null;
  if (name && named) {
    // The caller is the support session alone: neither the operator's account nor their session (sign out, confirm).
    const actor = await named(s, name, session);
    c.set("tenantId", actor.tenantId);
    c.set("actor", actor);
    await next();
    noStoreOnResponse(c);
    return;
  }
  if (name !== session.publicId) {
    // Signed in again (another person or organization, or the same one) in another tab: this tab learns who is here now.
    const info = sessionInfo(s.cfg, session, session.userId ? await account(session.userId) : null);
    throw new ApiError(ErrorCode.Conflict, "this browser is signed in to another session now", { reason: "session_changed", session: info });
  }
  c.set("tenantId", session.tenantId);
  c.set(
    "actor",
    session.keyId
      ? keyActor({ id: session.keyId, name: session.name, tenant_id: session.tenantId })
      : personActor({
          id: session.userId!, name: session.name, email: session.email ?? "", role: session.role, tenant_id: session.tenantId,
          widget_scope: session.widgetScope ?? null, platform_role: await platformRoleOf(s.sql, session.userId!),
        }),
  );
  c.set("consoleToken", token);
  c.set("cookieSession", session);
  c.set("confirm", (action, tx) => requireConfirmation(c, s, action, account, tx));
  await next();
  noStoreOnResponse(c);
}

/** Refused until confirmed again: names the action and the proofs this session can give. */
export const confirmRequired = (action: ConfirmAction, methods: ConfirmProof[]) =>
  forbidden("confirm this action again: with a code from your authenticator app, your password, or the key", { reason: "confirm_required", action, methods });

/**
 * The digest of this request's body as a proof names it: its JSON parsed (no JSON body: null). route() refuses a marked
 * call on a cookie session whose body is in another type (415), so this is the body the route reads.
 */
export async function requestBodyDigest(c: Context<AppEnv>): Promise<Buffer> {
  let body: unknown = null;
  if (isJsonType(c.req.header("content-type"))) {
    const text = await c.req.text().catch(() => "");
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { unparsable: text };
      }
    }
  }
  return bodyDigest(body);
}

/** Gives back a proof taken by a request that then failed. */
export type GiveBack = () => Promise<void>;

/**
 * On a session in the cookie: uses the proof for this exact request (session, method, path with query, body), or
 * refuses it with `confirm_required`. Sessions in Authorization are never asked. Once per request (a route that checks
 * before and again under a lock uses one proof). `tx`: the transaction that decides, so a change rolled back keeps it;
 * without one, the caller gets a function that gives the proof back if the request fails.
 */
export async function requireConfirmation(
  c: Context<AppEnv>,
  s: Services,
  action: ConfirmAction,
  account: (userId: string) => Promise<AccountRow | null>,
  tx?: Tx,
): Promise<GiveBack | null> {
  const session = c.get("cookieSession");
  if (!session || c.get("confirmed")) return null;
  const url = new URL(c.req.url);
  const target = proofTarget(c.req.method, url.pathname + url.search);
  const digest = await requestBodyDigest(c);
  const expires = await takeProof(tx ?? s.sql, session.tokenHash, target.method, target.path, digest);
  if (!expires) throw confirmRequired(action, confirmWith(session, session.userId ? await account(session.userId) : null));
  c.set("confirmed", true);
  if (tx) return null;
  return async () => {
    c.set("confirmed", false);
    await restoreProof(s.sql, session.tokenHash, target.method, target.path, digest, expires).catch((err) => s.log.error({ err }, "could not give a proof back"));
  };
}

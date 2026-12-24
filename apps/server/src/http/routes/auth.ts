/**
 * Console sign-in with OpenID Connect, console users and roles, SSO settings.
 *
 * Browser flow: /auth/oidc/start -> identity provider -> /auth/oidc/callback,
 * which redirects to the console with a one-time code; the console exchanges
 * it at POST /auth/session for a bearer session token (`ga_cs_...`) that it
 * sends to the admin API like an API key. The admin API never uses cookies,
 * so it needs no CSRF protection; the only cookie is the short-lived, signed
 * sign-in state scoped to /auth/oidc.
 */
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { CONSOLE_KEEP_COOKIE_HEADER, ConsoleLogin, ConsoleUser, ConsoleUserInput, ConsoleUserPatch, Me, PublicNameInput, SignInBrand, SsoConfig, SsoConfigInput } from "@m-ai-a/protocol";
import {
  createLoginCode,
  createUser,
  deleteUser,
  enabledSsoTenants,
  endSession,
  getSso,
  getUser,
  listUsers,
  lockTenantUsers,
  putSso,
  redeemLoginCode,
  ssoChanges,
  resolveLogin,
  ssoClientSecret,
  ssoRedirectUri,
  toConsoleUser,
  toSsoConfig,
  updateUser,
  wouldRemoveLastOwner,
} from "../../auth/console.js";
import {
  domainsExcludeOwners,
  lastSsoOwnerRefusal,
  ownerSignedIn,
  passwordsOffRefusal,
  passwordsTurnedOff,
  ssoReady,
  wouldLeaveNoSsoOwner,
} from "../../auth/localPasswords.js";
import { authorizationUrl, checkResponseIssuer, completeLogin, discover, expectedIssuer, newAuthRequest, OidcError, SSO_SETTINGS_CHANGED, type AuthRequest, type ExpectedIssuer } from "../../auth/oidc.js";
import { can, canManageRole, permissionsOf, requireOwner, scopable, sitesOf, widensSites } from "../../auth/permissions.js";
import { isHttps, newConsoleOn } from "../../config.js";
import { recordAudit } from "../../lib/audit.js";
import { brandEtag, DEFAULT_BRAND, logoHeaders, logoImage, readBrand, signInLogoUrl, signInTenant } from "../../lib/brand.js";
import { readSignInPage, signInPageFor } from "../../lib/signInPage.js";
import { readConsoleTheme } from "../../lib/consoleTheme.js";
import { cachedConsoleFrame, consoleFrameFor, frameShownTo, slotFromPath, type ReadyFrame } from "../../lib/consoleFrame.js";
import { readVendor } from "../../lib/vendor.js";
import { hasFirstRunName } from "../../lib/firstRunOrganization.js";
import { deriveKey, oldSaltKey, sha256 } from "../../lib/crypto.js";
import { badRequest, conflictBecause, forbidden, notFound, unauthorized } from "../../lib/errors.js";
import { activeTraceIds } from "../../lib/telemetry.js";
import { defaultLanguage } from "../../i18n/messages.js";
import { mentionsAi, voiceProblems } from "../../runs/draftVoice.js";
import { visitorNameOf } from "../../runs/handoff.js";
import { peopleAlerts, toldOfAlerts } from "../../inbox/alertsState.js";
import { eligible } from "../../inbox/eligible.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { handlerRoute } from "../handlerRoute.js";
import { matchesEtag } from "../middleware.js";
import { manageable } from "./accounts.js";
import { clearSessionCookie, confirmWith, cookieSessionsRefused } from "../consoleSession.js";
import { hasLiveCookieSession, type SessionMethod } from "../../auth/cookieSession.js";
import { signIns } from "./signIn.js";

/**
 * The signed sign-in state. On an https address (1.0.52) it is `__Host-ga_oidc` on path `/`: the browser accepts it only
 * host-only and Secure, so another host name of the same domain cannot plant its own state and code and sign this
 * browser in to another account. Over http it stays `ga_oidc` on /auth/oidc, without the prefix the browser would refuse.
 */
const STATE_COOKIE = "ga_oidc";
const HOST_STATE_COOKIE = "__Host-ga_oidc";
/** A sign-in started before 1.0.45 carries the old cookie name: read and cleared too (http only), until 1.0.48. */
const OLD_STATE_COOKIE = "ea_oidc"; // alias until 1.0.48
const STATE_PATH = "/auth/oidc";

/**
 * A sign-in in flight, signed into its state cookie: the organization, the provider the browser was sent to, and the
 * single sign-on settings it started with (`revision`: their `updated_at`). The callback finishes it with those
 * settings only: saved again meanwhile, the sign-in starts over.
 */
interface PendingLogin extends AuthRequest, ExpectedIssuer {
  tenantId: string;
  revision: string;
}

export function authRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql, cfg } = s;
  const stateKeys = deriveKey(cfg.SECRET_KEY, "oidc-state");
  const stateKey = new Uint8Array(stateKeys);
  // A sign-in started on a server before 1.0.45 signed its state with the old HKDF salt: alias until 1.0.48.
  const oldStateKey = new Uint8Array(oldSaltKey(stateKeys)!);
  const redirectUri = ssoRedirectUri(cfg.PUBLIC_BASE_URL);
  const secure = isHttps(cfg.PUBLIC_BASE_URL);
  const state = secure ? { name: HOST_STATE_COOKIE, path: "/" } : { name: STATE_COOKIE, path: STATE_PATH };
  const allowPrivate = cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS;
  const consoleUrl = (fragment: Record<string, string>) => `${cfg.PUBLIC_BASE_URL.replace(/\/+$/, "")}/admin/#/login?${new URLSearchParams(fragment)}`;

  const audit = (c: Context<AppEnv>, tenantId: string, action: string, actor: { id: string | null; name: string | null }, changes: unknown = null) => {
    const ids = activeTraceIds();
    return recordAudit(sql, {
      tenant_id: tenantId,
      actor_type: "user",
      actor_id: actor.id,
      actor_name: actor.name,
      action,
      method: c.req.method,
      route: handlerRoute(c),
      target_type: "users",
      target_id: actor.id,
      status: 200,
      ip: c.get("clientAddress") ?? null,
      user_agent: c.req.header("user-agent")?.slice(0, 300) ?? null,
      request_id: c.get("requestId") ?? null,
      trace_id: "trace_id" in ids ? ids.trace_id : null,
      changes,
    }).catch((err: unknown) => s.log.error({ err }, "audit log write failed"));
  };

  /**
   * An enabled owner finished a single sign-on with the configuration saved at `revision`: recorded, and the
   * organization's passwords turned off once per set-up (in its own transaction, after the one that linked them). A
   * failure is logged: the next owner sign-in tries again.
   */
  const afterOwnerSignIn = async (c: Context<AppEnv>, tenantId: string, issuer: string, revision: Date) => {
    try {
      if (await sql.begin((tx) => ownerSignedIn(tx, tenantId, issuer, revision))) {
        await passwordsTurnedOff(s, tenantId, handlerRoute(c), {
          ip: c.get("clientAddress") ?? null,
          userAgent: c.req.header("user-agent") ?? null,
          requestId: c.get("requestId") ?? null,
        });
      }
    } catch (err) {
      s.log.error({ err }, "turning passwords off after single sign-on was set up failed");
    }
  };

  /**
   * The frame as an organization's consoles show it: null while it is off, or when it is another organization's
   * (frameShownTo); with the vendor's legal name for the footer.
   */
  const shownFrame = async (tenantId: string) => {
    const ready: ReadyFrame = await cachedConsoleFrame(sql);
    if (!ready.frame.enabled || !frameShownTo(ready.stored, tenantId)) return null;
    return { ...ready.frame, legalName: (await readVendor(sql)).vendor.legalName };
  };

  // ------------------------------------------------------------------ public sign-in endpoints
  route(app, {
      method: "get", path: "/auth/sso", tag: "Console sign-in", summary: "Whether single sign-on is available",
      description: "`tenantRequired` is true when several tenants use SSO; pass `?tenant=` to /auth/oidc/start then.",
      auth: "none", response: { status: 200, schema: z.object({ enabled: z.boolean(), tenantRequired: z.boolean() }) },
    },
    async (c) => {
      const t = await enabledSsoTenants(sql);
      return c.json({ enabled: t.length > 0, tenantRequired: t.length > 1 });
    });

  route(app, {
      method: "get", path: "/auth/brand", tag: "Console sign-in", summary: "How the sign-in page looks",
      description:
        "Name, subtitle, logo address (`logoUrl`), accent colour and support contact for the console's sign-in page: the organization's own when " +
        "the installation has exactly one active organization, otherwise the product default (all null); and the installation's language " +
        "(`language`, DEFAULT_LANGUAGE), which the console uses when neither a saved choice nor the browser gives one it has; and the installation's " +
        "sign-in page (`page`, 1.0.51: texts, image addresses on this server, who provides the service; null fields are not shown) and the consoles' " +
        "theme (`theme`, 1.0.51). Nothing else is returned. Supports If-None-Match.",
      auth: "none", response: { status: 200, schema: SignInBrand },
    },
    async (c) => {
      const brand = (await signInTenant(sql))?.brand ?? { ...DEFAULT_BRAND };
      const logo = logoImage(brand.logo);
      // `logo` (inline) stays for consoles that do not read logoUrl yet.
      const body: SignInBrand = {
        ...brand,
        logoUrl: logo ? signInLogoUrl(logo) : null,
        language: defaultLanguage(),
        page: (await readSignInPage(sql)).page,
        theme: (await readConsoleTheme(sql)).name,
      };
      const etag = brandEtag(body);
      c.header("Cache-Control", "public, max-age=60");
      c.header("ETag", etag);
      if (matchesEtag(c.req.header("if-none-match"), etag)) return c.body(null, 304);
      return c.json(body);
    });

  route(app, {
      method: "get", path: "/auth/brand/logo", tag: "Console sign-in", summary: "The sign-in page's logo",
      description: "The image `logoUrl` of GET /auth/brand points to; 404 without one. Cacheable for 5 minutes; answers If-None-Match with 304.",
      auth: "none", response: { status: 200, description: "The logo (PNG, JPEG or WebP)", contentType: "image/*" },
    },
    async (c) => {
      const logo = logoImage((await signInTenant(sql))?.brand.logo);
      if (!logo) throw notFound("logo");
      const headers = logoHeaders(logo, false);
      if (matchesEtag(c.req.header("if-none-match"), headers.etag!)) return c.body(null, 304, headers);
      return c.body(new Uint8Array(logo.bytes), 200, { ...headers, "content-length": String(logo.bytes.byteLength) });
    });

  route(app, {
      method: "get", path: "/auth/frame/{slot}", tag: "Console sign-in", summary: "A picture of the consoles' frame",
      description:
        "The pictures of the frame (1.0.55) that GET /v1/admin/me points to (`brand.frame`): `background`, `background-dark`, `band-logo`, " +
        "`band-logo-2`, `footer-logo`; 404 without one. While the frame is off, served only at the address that names the picture's version " +
        "(`?v=`, which GET /v1/admin/settings/console-frame gives, for the settings' preview), so a frame being prepared is not published. " +
        "Cacheable for 5 minutes; answers If-None-Match with 304. " +
        "`v`, the picture's version in those addresses: a picture of another version is served with `cache-control: no-store`.",
      auth: "none", response: { status: 200, description: "The picture (PNG, JPEG or WebP)", contentType: "image/*" },
    },
    async (c) => {
      const slot = slotFromPath(param(c, "slot"));
      const version = c.req.query("v") || undefined;
      const ready = slot ? await consoleFrameFor(sql, slot, version) : null;
      const img = slot && ready ? ready.images[slot] : null;
      // Off: only the address of the current version, which only those who may change the frame are given.
      if (!img || (!ready!.frame.enabled && version !== img.hash)) throw notFound("picture");
      const headers = logoHeaders(img, false);
      // Not the version its address names: never kept under that address.
      if (version && version !== img.hash) headers["cache-control"] = "no-store";
      if (matchesEtag(c.req.header("if-none-match"), headers.etag!)) return c.body(null, 304, headers);
      return c.body(new Uint8Array(img.bytes), 200, { ...headers, "content-length": String(img.bytes.byteLength) });
    });

  app.get("/auth/oidc/start", async (c) => {
    try {
      let tenantId = c.req.query("tenant")?.trim();
      if (!tenantId) {
        const t = await enabledSsoTenants(sql);
        if (t.length !== 1) throw new OidcError(t.length ? "choose your organization (tenant id)" : "single sign-on is not set up");
        tenantId = t[0]!;
      }
      const sso = await getSso(sql, tenantId);
      if (!sso?.enabled) throw new OidcError("single sign-on is not set up for this organization");
      // A client secret that cannot be read stops the sign-in here, before the identity provider is asked.
      ssoClientSecret(s.secretsKey, sso, s.log);
      const meta = await discover(sso.issuer, allowPrivate);
      const req = newAuthRequest();
      const pending: PendingLogin = { ...req, ...expectedIssuer(meta), tenantId, revision: sso.updated_at.toISOString() };
      const jwt = await new SignJWT({ ...pending }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("10m").sign(stateKey);
      setCookie(c, state.name, jwt, { path: state.path, httpOnly: true, secure, sameSite: "Lax", maxAge: 600 });
      const hint = c.req.query("login_hint");
      return c.redirect(authorizationUrl(meta, { clientId: sso.client_id, redirectUri, req, loginHint: hint && hint.length <= 320 ? hint : undefined }), 302);
    } catch (err) {
      return c.redirect(consoleUrl({ error: err instanceof OidcError ? err.message : "single sign-on is unavailable" }), 302);
    }
  });

  app.get("/auth/oidc/callback", async (c) => {
    // On https only the prefixed name: a state without the prefix may have been planted by another host name of the domain.
    const raw = secure ? getCookie(c, HOST_STATE_COOKIE) : (getCookie(c, STATE_COOKIE) ?? getCookie(c, OLD_STATE_COOKIE));
    deleteCookie(c, state.name, { path: state.path, secure });
    // Leftovers of the names before (a sign-in started before the upgrade fails once: "try again").
    for (const old of [STATE_COOKIE, OLD_STATE_COOKIE]) {
      if (old !== state.name && getCookie(c, old) !== undefined) deleteCookie(c, old, { path: STATE_PATH, secure });
    }
    const fail = (message: string) => c.redirect(consoleUrl({ error: message }), 302);
    let pending: PendingLogin;
    try {
      if (!raw) return fail("the sign-in took too long or was started in another browser; try again");
      const verify = (key: Uint8Array) => jwtVerify(raw, key, { algorithms: ["HS256"] });
      pending = (await verify(stateKey).catch(() => verify(oldStateKey))).payload as unknown as PendingLogin; // old salt: alias until 1.0.48
    } catch {
      return fail("the sign-in expired; try again");
    }
    if (c.req.query("state") !== pending.state) return fail("the sign-in could not be verified (state mismatch); try again");
    // A sign-in started before the settings it ran with were kept in its state (1.0.56) starts over once.
    if (typeof pending.issuer !== "string" || typeof pending.issParameter !== "boolean" || typeof pending.revision !== "string") return fail("the sign-in expired; try again");
    try {
      checkResponseIssuer(pending, c.req.queries("iss"));
    } catch (err) {
      return fail((err as OidcError).message);
    }
    const idpError = c.req.query("error");
    if (idpError) return fail(`your identity provider refused the sign-in: ${(c.req.query("error_description") ?? idpError).slice(0, 200)}`);
    const code = c.req.query("code");
    if (!code) return fail("no authorization code was returned");
    try {
      const sso = await getSso(sql, pending.tenantId);
      if (!sso?.enabled) return fail("single sign-on is not set up for this organization");
      // The settings the sign-in started with, or none: its code is sent only to the provider it came from.
      if (sso.updated_at.toISOString() !== pending.revision) return fail(SSO_SETTINGS_CHANGED);
      const meta = await discover(sso.issuer, allowPrivate);
      const identity = await completeLogin(meta, {
        clientId: sso.client_id,
        clientSecret: ssoClientSecret(s.secretsKey, sso, s.log),
        redirectUri,
        code,
        req: pending,
        allowPrivate,
      });
      const result = await resolveLogin(sql, sso, identity);
      if (!result.ok) {
        await audit(c, sso.tenant_id, "auth.login-denied", { id: null, name: identity.email ?? identity.subject }, { reason: result.reason });
        return fail(result.reason);
      }
      const browser = newConsoleOn(cfg) && (await hasLiveCookieSession(sql, result.user.id, cfg.CONSOLE_IDLE_MINUTES));
      await audit(c, sso.tenant_id, "auth.login", { id: result.user.id, name: result.user.email }, browser ? { browserSession: true } : null);
      if (result.user.role === "owner") await afterOwnerSignIn(c, sso.tenant_id, identity.issuer, sso.updated_at);
      return c.redirect(consoleUrl({ code: await createLoginCode(sql, result.user.id) }), 302);
    } catch (err) {
      if (!(err instanceof OidcError)) s.log.error({ err }, "single sign-on failed");
      return fail(err instanceof OidcError ? err.message : "single sign-on failed");
    }
  });

  route(app, {
      method: "post", path: "/auth/session", tag: "Console sign-in", summary: "Exchange a one-time sign-in code for a console session token",
      auth: "none", body: z.object({ code: z.string().min(10).max(200) }), response: { status: 200, schema: ConsoleLogin },
    },
    async (c, { body }) => {
      const r = await redeemLoginCode(sql, body.code, cfg.CONSOLE_SESSION_HOURS, { ip: c.get("clientAddress") ?? null, userAgent: c.req.header("user-agent") ?? null });
      if (!r) throw unauthorized("this sign-in link has expired; sign in again");
      return c.json({ token: r.token, expiresAt: r.expiresAt.toISOString(), user: toConsoleUser(r.user) });
    });

  // ------------------------------------------------------------------ who am I
  const A = "Admin: team";
  /**
   * How the provider's console opens for this caller (Me.providerConsole), null when it is not theirs or not there: with
   * the sign-in they have, when it is in the browser's cookie already or the hand-over takes it (the same test), or with
   * one of its own.
   */
  const providerConsole = async (c: Context<AppEnv>): Promise<Me["providerConsole"] | null> => {
    const a = c.get("actor");
    if (!a.platformRole || !newConsoleOn(cfg) || cookieSessionsRefused(cfg)) return null;
    if (c.get("cookieSession")) return "this-sign-in";
    const [session] = await sql<{ method: SessionMethod }[]>`SELECT method FROM console_sessions WHERE token_hash = ${sha256(c.get("consoleToken"))}`;
    return session && confirmWith(session, await signIns(s).account(a.id)).length ? "this-sign-in" : "own-sign-in";
  };
  route(app, { method: "get", path: "/v1/admin/me", tag: A, summary: "The caller: API key or console user, role, permissions and the console brand", auth: "admin", response: { status: 200, schema: Me } },
    async (c) => {
      const a = c.get("actor");
      const [orgBrand, theme, signInPage, frame, [t], [u], [g], provider] = await Promise.all([
        readBrand(sql, a.tenantId),
        readConsoleTheme(sql),
        readSignInPage(sql),
        shownFrame(a.tenantId),
        sql<{ name: string }[]>`SELECT name FROM tenants WHERE id = ${a.tenantId}`,
        a.type === "user" ? sql<{ public_name: string | null; name: string | null }[]>`SELECT public_name, name FROM console_users WHERE tenant_id = ${a.tenantId} AND id = ${a.id}` : [],
        sql<{ label: "groups" | "offices" | null; count: number; mine: number; colleagues: boolean }[]>`
          SELECT (SELECT label FROM team_settings WHERE tenant_id = ${a.tenantId}) AS label, (SELECT count(*)::int FROM teams WHERE tenant_id = ${a.tenantId}) AS count,
            (SELECT count(*)::int FROM team_members WHERE tenant_id = ${a.tenantId} AND user_id = ${a.id}) AS mine,
            ${can(a, "conversations:reply") ? sql`EXISTS (SELECT 1 FROM console_users u WHERE u.tenant_id = ${a.tenantId} AND u.id <> ${a.id} AND ${eligible(sql, "u", null)})` : sql`false`} AS colleagues`,
        providerConsole(c),
      ]);
      return c.json({
        // An operator in the platform organization's own console says so, with its platform role (its permissions: GET /v1/platform/me).
        type: a.platformRole ? "operator" : a.type, ...(a.platformRole ? { platformRole: a.platformRole } : {}), id: a.id, name: a.name, email: a.email, role: a.role, permissions: [...a.permissions], tenantId: a.tenantId,
        tenantName: t?.name ?? "", tenantNameFromSetup: t ? await hasFirstRunName(sql, { id: a.tenantId, name: t.name }) : false, widgetScope: a.widgetScope ?? null, publicName: u?.public_name ?? null, visitorName: u ? visitorNameOf(u) : null,
        brand: { ...orgBrand, theme: theme.name, page: signInPageFor(signInPage, a.tenantId), frame },
        teams: { label: g?.label ?? "groups", count: g?.count ?? 0, mine: g?.mine ?? 0 },
        colleagues: g?.colleagues ?? false,
        // Where the new console signs in: the classic one opens the provider's console there for its staff.
        ...(provider ? { providerConsole: provider } : {}),
      });
    });

  route(app, {
      method: "put", path: "/v1/admin/me/public-name", tag: A, summary: "Set the name visitors see when I answer",
      description:
        "1.0.51. Stored with the account, so it follows the person to every device. null: their first name. Visitors never see the whole " +
        "account name unless it is set here, nor the e-mail address. An admin key has no account: `400`, `reason: not_a_user`. A person answers " +
        "under it, so a name for an AI assistant or a bot is refused (`400`, `details[0].reason: speaks_as_ai`), and so is an e-mail address (`name_is_email`).",
      auth: "admin", body: PublicNameInput, response: { status: 200, schema: Me.pick({ publicName: true, visitorName: true }) },
    },
    async (c, { body }) => {
      const a = c.get("actor");
      if (a.type !== "user") throw badRequest("an admin key has no account of its own: sign in to the console as a person", { reason: "not_a_user" });
      const name = body.publicName;
      if (name !== null && (mentionsAi(name) || voiceProblems(`Sono ${name}.`, null).includes("speaks_as_ai")))
        throw badRequest("visitors are answered by a person under this name: not a name for the AI assistant", [{ code: "custom", path: "publicName", reason: "speaks_as_ai", message: "names an AI assistant" }]);
      if (name?.includes("@")) throw badRequest("visitors would see this e-mail address: use a name", [{ code: "custom", path: "publicName", reason: "name_is_email", message: "an e-mail address" }]);
      const [u] = await sql<{ public_name: string | null; name: string | null }[]>`
        UPDATE console_users SET public_name = ${body.publicName} WHERE tenant_id = ${a.tenantId} AND id = ${a.id} RETURNING public_name, name`;
      if (!u) throw notFound("user");
      return c.json({ publicName: u.public_name, visitorName: visitorNameOf(u) });
    });

  route(app, {
      method: "post", path: "/v1/admin/logout", tag: A, summary: "End the console session",
      description:
        "A session in the browser's cookie (the new console) ends in every tab and its cookie is cleared; from a tab inside a customer's console, only that " +
        "support session ends. An admin key in Authorization is not affected. With the header `x-m-ai-a-keep-cookie: 1` (1.0.59) the session ends and " +
        "the answer leaves the browser's cookie alone: for a sign-out asked again in the background, while someone else may have signed in.",
      auth: "admin", response: { status: 204 },
    },
    async (c) => {
      const token = c.get("consoleToken");
      if (token) await endSession(sql, token);
      if (c.get("cookieSession") && c.req.header(CONSOLE_KEEP_COOKIE_HEADER) !== "1") clearSessionCookie(c, cfg);
      return c.body(null, 204);
    });

  // ------------------------------------------------------------------ users
  route(app, {
      method: "get", path: "/v1/admin/users", tag: A, summary: "List console users",
      description:
        "`alertsOn` (1.0.56), for people who may answer requests and have signed in: whether alerts reach a device of theirs now with the console closed. " +
        "Left out through support access, and when the server sends no alerts.",
      auth: "admin", response: { status: 200, schema: z.array(ConsoleUser) },
    },
    async (c) => {
      const users = await listUsers(sql, c.get("tenantId"));
      const held = await signIns(s).heldUsers(users);
      const alerts = toldOfAlerts(c.get("actor")) ? await peopleAlerts({ sql, cfg, key: s.secretsKey, log: s.log }, c.get("tenantId")) : null;
      return c.json(users.map((u) => ({ ...toConsoleUser({ ...u, held: held.has(u.id) }), ...(u.last_login_at && alerts?.has(u.id) ? { alertsOn: alerts.get(u.id)! } : {}) })));
    });

  route(app, {
      method: "post", path: "/v1/admin/users", confirm: { action: "users.invite", when: "always" }, tag: A, summary: "Invite a console user",
      description:
        "The person signs in with single sign-on using this e-mail address, or, where the organization allows passwords, with a password set " +
        "through a link (POST /v1/admin/users/{id}/password-link).",
      auth: "admin", body: ConsoleUserInput, response: { status: 201, schema: ConsoleUser },
    },
    async (c, { body }) => {
      if (!canManageRole(c.get("actor"), body.role)) throw forbidden("only owners can add owners");
      if (body.widgetScope && !scopable(body.role)) throw scopeRefused(body.role);
      const widgetScope = await knownSites(c.get("tenantId"), body.widgetScope);
      const u = await createUser(sql, c.get("tenantId"), { ...body, widgetScope });
      if (!u) throw conflictBecause("a user with this e-mail already exists", "user_exists");
      return c.json(toConsoleUser(u), 201);
    });

  const LAST_OWNER = "the organization needs an enabled owner: make someone else an owner first";

  /** A person's sites (1.0.51): this organization's widgets, each once; `400 unknown_widget` for any other id. */
  const scopeRefused = (role: string) =>
    badRequest(`the ${role} role manages settings and people of every site, so it cannot be limited to some sites`, { reason: "scope_role" });

  async function knownSites(tenantId: string, ids: string[] | null | undefined): Promise<string[] | null | undefined> {
    if (!ids) return ids;
    const unique = [...new Set(ids)];
    const found = await sql<{ id: string }[]>`SELECT id FROM widgets WHERE tenant_id = ${tenantId} AND id IN ${sql(unique)}`;
    const known = new Set(found.map((r) => r.id));
    const unknown = unique.filter((id) => !known.has(id));
    if (unknown.length) throw badRequest("these sites are not in this organization", { reason: "unknown_widget", widgets: unknown.slice(0, 20) });
    return unique;
  }

  route(app, {
      method: "patch", path: "/v1/admin/users/{id}", confirm: { action: "users.grant", when: "on-change" }, tag: A, summary: "Change a user's name, role or status",
      description:
        "Changing the role or disabling ends the user's sessions. A change that would leave the organization without an enabled owner is refused (409, `reason: last_owner`). " +
        "A role that can do more, more sites for a person (every site after some, or a site not had), or enabling a person, is confirmed again " +
        "on a session in the browser's cookie.",
      auth: "admin", body: ConsoleUserPatch, response: { status: 200, schema: ConsoleUser },
    },
    async (c, { body }) => {
      const u = await manageable(c, sql);
      if (body.role && !canManageRole(c.get("actor"), body.role)) throw forbidden("only owners can grant the owner role");
      const tenantId = c.get("tenantId");
      const widgetScope = await knownSites(tenantId, body.widgetScope);
      const updated = await sql.begin(async (tx) => {
        // Two owners demoting each other at once: the second sees the first one's change.
        await lockTenantUsers(tx, tenantId);
        const now = await getUser(tx, tenantId, u.id);
        if (!now) throw notFound("user");
        // The role read before the lock may have changed meanwhile (promoted to owner).
        if (!canManageRole(c.get("actor"), now.role)) throw forbidden("only owners can manage owners");
        const next = { role: body.role ?? now.role, disabled: body.disabled ?? now.disabled };
        // A site limit only for roles that change no settings. One already stored stays, unused while the role reaches
        // every site anyway: a person made admin for a while and then agent again keeps their sites, not every site.
        if (body.widgetScope && !scopable(next.role)) throw scopeRefused(next.role);
        if (await wouldRemoveLastOwner(tx, now, next)) throw conflictBecause(LAST_OWNER, "last_owner");
        if (await wouldLeaveNoSsoOwner(tx, tenantId, now.id, next)) throw lastSsoOwnerRefusal();
        // A role that can do more, a person enabled again, or more sites (they see more conversations): confirmed again
        // on a session in the browser's cookie.
        const had = permissionsOf(now.role);
        const sites = sitesOf(next.role, widgetScope !== undefined ? widgetScope : now.widget_scope);
        const grants = (now.disabled && !next.disabled) || permissionsOf(next.role).some((p) => !had.includes(p)) || widensSites(sitesOf(now.role, now.widget_scope), sites);
        if (grants) await c.get("confirm")?.("users.grant", tx);
        return updateUser(tx, tenantId, u.id, { ...body, ...(body.role === now.role ? { role: undefined } : {}), widgetScope });
      });
      return c.json(toConsoleUser(updated!));
    });

  route(app, {
      method: "delete", path: "/v1/admin/users/{id}", tag: A, summary: "Remove a console user",
      description: "Removing the organization's last enabled owner is refused (409, `reason: last_owner`).",
      auth: "admin", response: { status: 204 },
    },
    async (c) => {
      const u = await manageable(c, sql);
      const tenantId = c.get("tenantId");
      await sql.begin(async (tx) => {
        await lockTenantUsers(tx, tenantId);
        const now = await getUser(tx, tenantId, u.id);
        if (now && !canManageRole(c.get("actor"), now.role)) throw forbidden("only owners can manage owners");
        if (now && (await wouldRemoveLastOwner(tx, now, null))) throw conflictBecause(LAST_OWNER, "last_owner");
        if (now && (await wouldLeaveNoSsoOwner(tx, tenantId, now.id, null))) throw lastSsoOwnerRefusal();
        await deleteUser(tx, tenantId, u.id);
      });
      return c.body(null, 204);
    });

  // ------------------------------------------------------------------ SSO settings
  route(app, { method: "get", path: "/v1/admin/sso", tag: A, summary: "Single sign-on settings", auth: "admin", response: { status: 200, schema: SsoConfig } },
    async (c) => {
      const row = await getSso(sql, c.get("tenantId"));
      return c.json(toSsoConfig(row, cfg.PUBLIC_BASE_URL, s.secretsKey, row ? await ssoReady(sql, row.tenant_id) : false));
    });

  route(app, {
      method: "put", path: "/v1/admin/sso", confirm: { action: "sso.change", when: "always" }, tag: A, summary: "Configure single sign-on (OpenID Connect)",
      description:
        "The issuer's discovery document is checked before saving. Register `redirectUri` with your identity provider. " +
        "Only owners change anything here; another role may send the saved values unchanged, without `clientSecret` (any secret it sends is refused, even the stored one, so the answer cannot confirm a guess). " +
        "The action refused is `sso.issuer` for setting up or changing the provider (whoever controls it can sign in as any invited person), " +
        "`sso.disable` for switching it off (people who sign in only through it would be locked out), and `sso.settings` for any other value " +
        "(a wrong client, secret or e-mail domain locks everyone out of signing in with it). " +
        "When an enabled owner first signs in with it, the organization's passwords are turned off, once per set-up " +
        "(`passwordsOffAt`; a new issuer is a new set-up). Changing the issuer, client, secret, e-mail domains or switching it on waits for an owner's " +
        "sign-in again (`ownerLinked`). While passwords are off, switching it off or changing the issuer is refused (`409 passwords_off`), and so are " +
        "e-mail domains that leave out every owner who signs in with it (`409 last_sso_owner`).",
      auth: "admin", body: SsoConfigInput, response: { status: 200, schema: SsoConfig },
    },
    async (c, { body }) => {
      const tenantId = c.get("tenantId");
      const issuer = body.issuer.replace(/\/+$/, "");
      // Checked before the provider is called, and again under the lock when saving.
      const ownerChanges = async (tx: Parameters<typeof getSso>[0]) => {
        const [action] = ssoChanges(await getSso(tx, tenantId), { ...body, issuer });
        if (action) requireOwner(c.get("actor"), action);
      };
      await ownerChanges(sql);
      try {
        await discover(body.issuer, allowPrivate, true);
      } catch (err) {
        throw badRequest(`cannot use this issuer: ${err instanceof OidcError ? err.message : (err as Error).message}`);
      }
      const row = await sql.begin(async (tx) => {
        // The tenant row serializes saves, so what an owner changed meanwhile is not undone by values that were unchanged before.
        const [t] = await tx<{ local_passwords: boolean }[]>`SELECT local_passwords FROM tenants WHERE id = ${tenantId} FOR NO KEY UPDATE`;
        await ownerChanges(tx);
        const saved = await getSso(tx, tenantId);
        if (t && !t.local_passwords && saved) {
          // With passwords off, people could then only sign in with admin keys.
          if (!body.enabled || saved.issuer !== issuer) throw passwordsOffRefusal();
          if (await domainsExcludeOwners(tx, tenantId, issuer, body.allowedDomains)) throw lastSsoOwnerRefusal();
        }
        const next = await putSso(tx, s.secretsKey, tenantId, { ...body, issuer });
        // A new provider is a new set-up: passwords are turned off again once an owner signs in with it.
        if (saved && saved.issuer !== issuer) await tx`UPDATE sso_configs SET passwords_off_at = NULL WHERE tenant_id = ${tenantId}`;
        // Who can sign in may have changed: it counts as ready again after an owner's next sign-in.
        if (ssoChanges(saved, { ...body, issuer }).length) await tx`UPDATE sso_configs SET owner_signed_in_at = NULL WHERE tenant_id = ${tenantId}`;
        return next;
      });
      const now = await getSso(sql, tenantId);
      return c.json(toSsoConfig(now ?? row, cfg.PUBLIC_BASE_URL, s.secretsKey, await ssoReady(sql, tenantId)));
    });

  route(app, {
      method: "delete", path: "/v1/admin/sso", confirm: { action: "sso.remove", when: "always" }, tag: A, summary: "Remove single sign-on",
      description:
        "People who signed in with it are signed out; passwords and API keys keep working. Refused while the organization's passwords are off " +
        "(`409 passwords_off`): turn them on first.",
      auth: "admin", owner: "sso.issuer", response: { status: 204 },
    },
    async (c) => {
      const tenantId = c.get("tenantId");
      await sql.begin(async (tx) => {
        const [t] = await tx<{ local_passwords: boolean }[]>`SELECT local_passwords FROM tenants WHERE id = ${tenantId} FOR NO KEY UPDATE`;
        if (t && !t.local_passwords) throw passwordsOffRefusal();
        await tx`DELETE FROM sso_configs WHERE tenant_id = ${tenantId}`;
        // The people's rows before their sessions, in id order (as endPasswordWork): each person's own changes take their
        // row first, so they run before or after this, never in a deadlock.
        await tx`SELECT 1 FROM console_users WHERE tenant_id = ${tenantId} ORDER BY id FOR NO KEY UPDATE`;
        // Codes not yet redeemed, then the sessions (as updateUser): one redeemed at this moment has its session ended too.
        await tx`DELETE FROM console_login_codes WHERE user_id IN (SELECT id FROM console_users WHERE tenant_id = ${tenantId})`;
        await tx`DELETE FROM console_sessions WHERE method = 'sso' AND user_id IN (SELECT id FROM console_users WHERE tenant_id = ${tenantId})`;
      });
      return c.body(null, 204);
    });
}

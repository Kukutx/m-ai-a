/**
 * Who reaches which API (1.0.55, design §5.6), over every route of the registry, against Postgres (TEST_DATABASE_URL;
 * the schema is dropped and recreated):
 * - a customer never reaches /v1/platform: its people's sessions get 403 `platform_operator`, its admin keys 401;
 * - an operator never reaches a customer's /v1/admin: their session is their own (platform) organization's, whose
 *   console answers only the routes listed here (403 `platform_route` otherwise); platform keys and the shared token
 *   get 401 on every /v1/admin route;
 * - every /v1/platform route declares its permission, and each platform role, each platform key role and the token pass
 *   a route's check exactly when they hold its permission.
 * Requests carry made-up ids and no body: a route passed its checks when it answers anything but its refusal.
 */
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { PLATFORM_KEY_ROLES, PLATFORM_ROLE_PERMISSIONS, PLATFORM_TOKEN_PERMISSIONS, PlatformRole, platformKeyPermissions, type PlatformPermission } from "@m-ai-a/protocol";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { platformOrganizationAllows } from "../src/auth/permissions.js";
import { loadConfig } from "../src/config.js";
import { registerRoutes } from "../src/http/app.js";
import { routeRegistry, type RouteSpec } from "../src/http/define.js";
import type { AppEnv, Services } from "../src/http/env.js";
import { encrypt } from "../src/lib/crypto.js";
import { createPlatformKey } from "../src/platform/keys.js";
import { createOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const TOKEN = "platform-token-0123456789abcdefghijklmnop";

type Spec = RouteSpec<z.ZodType | undefined, z.ZodType | undefined>;
const name = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${r.path}`;

/** The platform organization's own console: My account, its sessions, Team and Audit to read, Settings, single sign-on and the help. */
const PLATFORM_ORGANIZATION_ROUTES = [
  "DELETE /v1/admin/me/passkeys/{id}",
  "DELETE /v1/admin/me/sessions",
  "DELETE /v1/admin/me/totp",
  "DELETE /v1/admin/sso",
  "GET /v1/admin/audit-log",
  // The console's help: the guide shipped with the version, nothing of the organization's.
  "GET /v1/admin/help/starters",
  "GET /v1/admin/me",
  "GET /v1/admin/me/security",
  // A support session's banner: 404 outside a support session, so to an operator's own console too.
  "GET /v1/admin/me/support-session",
  // The notes of the version installed, shown once per person (1.0.55): the classic console asks on every start.
  "GET /v1/admin/me/whats-new",
  "GET /v1/admin/settings",
  "GET /v1/admin/settings/vendor",
  "GET /v1/admin/sso",
  "GET /v1/admin/users",
  "PATCH /v1/admin/me/passkeys/{id}",
  "PATCH /v1/admin/settings",
  "POST /v1/admin/help/ask",
  "POST /v1/admin/help/search",
  "POST /v1/admin/logout",
  "POST /v1/admin/me/passkeys",
  "POST /v1/admin/me/passkeys/options",
  "POST /v1/admin/me/recovery-codes",
  "POST /v1/admin/me/totp",
  "POST /v1/admin/me/totp/confirm",
  "POST /v1/admin/me/whats-new/seen",
  "POST /v1/admin/session/confirm",
  "POST /v1/admin/session/keep-alive",
  "PUT /v1/admin/me/password",
  "PUT /v1/admin/me/public-name",
  "PUT /v1/admin/sso",
];

/** The other `/me` routes, refused: for people who answer requests, and the platform organization has none. */
const NOT_FOR_OPERATORS = [
  "DELETE /v1/admin/me/alerts/device",
  "GET /v1/admin/me/alerts",
  "GET /v1/admin/me/presence",
  "GET /v1/admin/me/reminders",
  "POST /v1/admin/me/alerts/test",
  "POST /v1/admin/me/reads",
  "PUT /v1/admin/me/alerts/device",
  "PUT /v1/admin/me/presence",
  "PUT /v1/admin/me/reminders",
];

const isMe = (path: string) => /^\/v1\/admin\/me(\/|$)/.test(path);

describe("the platform routes", () => {
  it("declare a platform permission each, and the platform organization's console lists what it answers", () => {
    // Registering the routes needs no database.
    registerRoutes(new Hono<AppEnv>(), { cfg: loadConfig({ SECRET_KEY: "x".repeat(40), PLATFORM_ADMIN_TOKEN: TOKEN }) } as unknown as Services, null as never);
    const routes = routeRegistry();
    expect(routes.filter((r) => r.path.startsWith("/v1/platform/") && r.auth !== "platform").map(name)).toEqual([]);
    expect(routes.filter((r) => r.auth === "platform" && !r.permission).map(name), "declare `permission` on these").toEqual([]);
    const own = routes.filter((r) => r.auth === "admin" && platformOrganizationAllows(r.method, r.path)).map(name).sort();
    expect(own, "a route the platform organization's console reaches is checked first: operators act on customers only through /v1/platform").toEqual(
      [...PLATFORM_ORGANIZATION_ROUTES].sort(),
    );
    const refused = routes.filter((r) => r.auth === "admin" && isMe(r.path) && !platformOrganizationAllows(r.method, r.path)).map(name).sort();
    expect(refused, "decide on a new /me route: in PLATFORM_ORGANIZATION_ME (auth/permissions.ts) and the list above when operators use it, here when they do not").toEqual(
      [...NOT_FOR_OPERATORS].sort(),
    );
  });

  it("let the platform organization's console reach a /me route by its method and path, never by being under /me", () => {
    for (const [method, path] of [
      ["GET", "/v1/admin/me/added-later"],
      ["POST", "/v1/admin/me/added-later"],
      ["GET", "/v1/admin/me/security/added-later"],
      ["DELETE", "/v1/admin/me/passkeys/{id}/added-later"],
      ["DELETE", "/v1/admin/me"],
      ["PUT", "/v1/admin/me/security"],
      ["GET", "/v1/admin/me/passkeys"],
      ["POST", "/v1/admin/help/added-later"],
      ["GET", "/v1/admin/help/ask"],
    ] as const) {
      expect(platformOrganizationAllows(method, path), `${method} ${path}`).toBe(false);
    }
    // The router's own way of writing a parameter, and any case of the method.
    expect(platformOrganizationAllows("delete", "/v1/admin/me/passkeys/:id")).toBe(true);
    expect(platformOrganizationAllows("PATCH", "/me/passkeys/{id}")).toBe(true);
  });
});

describe.skipIf(!DB)("who reaches /v1/admin and /v1/platform (postgres)", () => {
  let t: ConsoleApp;
  let routes: Spec[];
  let ip = 0;
  const call = async (token: string, r: { method: string; path: string }) => {
    const res = await t.app.request(r.path.replace(/\{\w+\}/g, "zz_walker"), {
      method: r.method.toUpperCase(),
      headers: { authorization: `Bearer ${token}`, "x-forwarded-for": `198.18.${Math.floor(++ip / 250)}.${(ip % 250) + 1}` },
    });
    const text = await res.text();
    let body: { error?: { details?: { reason?: string; permission?: string } } } | null = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: res.status, reason: body?.error?.details?.reason ?? null, body };
  };
  const platformRoutes = () => routes.filter((r) => r.auth === "platform");
  const adminRoutes = () => routes.filter((r) => r.auth === "admin");

  let platformId: string;
  let n = 0;
  const operator = async (role: PlatformRole) => {
    const row = await t.sql.begin((tx) => createOperator(tx, platformId, { email: `walker-${role.replace("_", "-")}-${++n}@example.org`, name: null, role }));
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, newTotpSecret())} WHERE id = ${row.id}`;
    return (await redeemLoginCode(t.sql, await createLoginCode(t.sql, row.id), 1, { ip: null, userAgent: null }))!.token;
  };

  beforeAll(async () => {
    t = await consoleApp(DB!, { PLATFORM_ADMIN_TOKEN: TOKEN });
    routes = [...routeRegistry()];
    platformId = (await ensurePlatformOrganization(t.sql)).id;
  });

  afterAll(async () => {
    await t?.close();
  });

  it("refuses a customer's people and keys on every /v1/platform route", async () => {
    const people = [await t.user("owner"), await t.user("admin")];
    const wrong: string[] = [];
    for (const r of platformRoutes()) {
      for (const p of people) {
        const res = await call(p.token, r);
        if (res.status !== 403 || res.reason !== "platform_operator") wrong.push(`${name(r)} as a customer's person → ${res.status} ${res.reason}`);
      }
      const key = await call(t.adminKey, r);
      if (key.status !== 401) wrong.push(`${name(r)} with a customer's admin key → ${key.status}`);
    }
    expect(wrong).toEqual([]);
    expect(platformRoutes().length).toBeGreaterThan(10);
  });

  it("keeps operators in their own organization's console, and platform keys and the token out of /v1/admin", async () => {
    const owner = await operator("platform_owner");
    const key = (await createPlatformKey(t.sql, { name: "walker", role: "operations", days: 1, createdBy: null })).key;
    const wrong: string[] = [];
    for (const r of adminRoutes()) {
      // The ones it answers are listed above; calling them here would act on the operator's own account.
      if (!platformOrganizationAllows(r.method, r.path)) {
        const res = await call(owner, r);
        if (res.status !== 403 || res.reason !== "platform_route") wrong.push(`${name(r)} as a platform owner → ${res.status} ${res.reason}`);
      }
      for (const [who, token] of [["a platform key", key], ["the platform token", TOKEN]] as const) {
        const res = await call(token, r);
        // The browser session's own routes do not exist without CONSOLE_PREVIEW (404 to anyone).
        const absent = r.path.startsWith("/v1/admin/session/") && res.status === 404;
        if (res.status !== 401 && !absent) wrong.push(`${name(r)} with ${who} → ${res.status}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(adminRoutes().length).toBeGreaterThan(100);
    // MCP is a customer's too.
    for (const token of [key, TOKEN, owner]) {
      const mcp = await t.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
      expect(mcp.status).toBe(401);
    }
  });

  it("answers an operator on every /me route listed for the platform organization, whatever their platform role", async () => {
    const wrong: string[] = [];
    for (const r of adminRoutes().filter((x) => isMe(x.path) && PLATFORM_ORGANIZATION_ROUTES.includes(name(x)))) {
      for (const role of PlatformRole.options) {
        // A new operator each time: the call acts on their own account.
        const res = await call(await operator(role), r);
        if (res.reason === "platform_route" || res.status === 401 || res.status >= 500) wrong.push(`${name(r)} as ${role} → ${res.status} ${res.reason}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("lets each platform role, key role and the token past a route's check exactly when they hold its permission", async () => {
    const callers: { who: string; token: string; holds: readonly PlatformPermission[] }[] = [];
    for (const role of PlatformRole.options) callers.push({ who: `operator ${role}`, token: await operator(role), holds: PLATFORM_ROLE_PERMISSIONS[role] });
    for (const role of PLATFORM_KEY_ROLES) {
      const key = (await createPlatformKey(t.sql, { name: `walker ${role}`, role, days: 1, createdBy: null })).key;
      callers.push({ who: `key ${role}`, token: key, holds: platformKeyPermissions(role) });
    }
    callers.push({ who: "token", token: TOKEN, holds: PLATFORM_TOKEN_PERMISSIONS });
    const wrong: string[] = [];
    for (const r of platformRoutes()) {
      for (const c of callers) {
        const res = await call(c.token, r);
        const refused = res.status === 403 && res.reason === "platform_permission";
        // Inviting operators needs platform:operators.manage too, checked in the handler after the body (the token may
        // invite the first platform owner): platformOperators.test.ts.
        if (refused !== !c.holds.includes(r.permission!) || res.status === 401 || res.status >= 500) wrong.push(`${name(r)} as ${c.who} → ${res.status} ${res.reason}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

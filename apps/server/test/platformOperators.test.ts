/**
 * The platform organization and its operators (1.0.55), against Postgres (TEST_DATABASE_URL; the schema is dropped and
 * recreated): who may call /v1/platform (operators with a second factor, named platform keys, the shared token), the
 * first platform owner, operator changes and what they end, keys, the platform log and the customer's copy of it, codes
 * in a header for marked calls, the database's rules, the PLATFORM_API switch and the limit on failed credentials.
 */
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM_CODE_HEADER, PLATFORM_ROLE_PERMISSIONS, PLATFORM_TOKEN_PERMISSIONS, platformKeyPermissions, type PlatformRole } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { CODE_CHECKS_PER_ACCOUNT } from "../src/auth/limits.js";
import { createLoginCode, createUser, enabledSsoTenants, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { PLATFORM_LIMITS } from "../src/http/platformAuth.js";
import { signInTenant } from "../src/lib/brand.js";
import { encrypt } from "../src/lib/crypto.js";
import { PLATFORM_OPERATOR, tenantMayChangeInstance } from "../src/lib/instanceSettings.js";
import { writeSignInPage } from "../src/lib/signInPage.js";
import { onOperatorEnded } from "../src/platform/hooks.js";
import { createOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization, platformApiOn } from "../src/platform/organization.js";
import { consoleApp, lockWaiters, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const TOKEN = "platform-token-0123456789abcdefghijklmnop";

const codeOf = (secret: string, at = Date.now()) => new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate({ timestamp: at });

describe("the platform API switch", () => {
  it("is on with PLATFORM_API=on, off with off, and as before (with the token) when unset", () => {
    expect(platformApiOn({ PLATFORM_API: undefined, PLATFORM_ADMIN_TOKEN: undefined })).toBe(false);
    expect(platformApiOn({ PLATFORM_API: undefined, PLATFORM_ADMIN_TOKEN: TOKEN })).toBe(true);
    expect(platformApiOn({ PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: undefined })).toBe(true);
    expect(platformApiOn({ PLATFORM_API: "off", PLATFORM_ADMIN_TOKEN: TOKEN })).toBe(false);
  });

  it("gives the token what it had, never support, search, exports, deletions or the managing of operators and keys", () => {
    expect(PLATFORM_TOKEN_PERMISSIONS).toContain("platform:recovery-key");
    for (const p of ["platform:support", "platform:people.search", "platform:tenants.export", "platform:tenants.delete", "platform:operators.manage", "platform:keys.manage"]) {
      expect(PLATFORM_TOKEN_PERMISSIONS).not.toContain(p);
    }
    // No role holds the recovery key; only platform owners export.
    for (const role of Object.keys(PLATFORM_ROLE_PERMISSIONS) as PlatformRole[]) {
      expect(PLATFORM_ROLE_PERMISSIONS[role]).not.toContain("platform:recovery-key");
      expect(PLATFORM_ROLE_PERMISSIONS[role].includes("platform:tenants.export")).toBe(role === "platform_owner");
    }
    for (const role of ["operations", "billing", "viewer"] as const) {
      expect(platformKeyPermissions(role).some((p) => p === "platform:support" || p === "platform:people.search" || p.endsWith(".manage"))).toBe(false);
    }
  });
});

describe.skipIf(!DB)("platform operators (postgres)", () => {
  let t: ConsoleApp;
  let platformId: string;
  let ip = 0;
  /** A distinct address per call unless one is given: failed credentials count per address. */
  const platform = async (token: string | null, method: string, path: string, body?: unknown, o: { code?: string; ip?: string } = {}) => {
    const res = await t.app.request(`/v1/platform${path}`, {
      method,
      headers: {
        "x-forwarded-for": o.ip ?? `198.18.${Math.floor(++ip / 250)}.${(ip % 250) + 1}`,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(o.code ? { [PLATFORM_CODE_HEADER]: o.code } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  type Operator = { id: string; email: string; token: string; secret: string };
  let n = 0;
  /** An operator with an authenticator app (unless `factor: false`) and a console session in Authorization. */
  const operator = async (role: PlatformRole, o: { factor?: boolean; email?: string } = {}): Promise<Operator> => {
    const email = o.email ?? `${role.replace("_", "-")}-${++n}@example.org`;
    const row = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name: null, role }));
    const secret = newTotpSecret();
    if (o.factor !== false) await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${row.id}`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, row.id), 1, { ip: null, userAgent: null }))!.token;
    return { id: row.id, email, token, secret };
  };
  /** A code the server takes now (each time step is taken once per person: the last one is forgotten first). */
  const code = async (op: Operator) => {
    await t.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
    return codeOf(op.secret);
  };

  const ended: { id: string; reason: string }[] = [];

  beforeAll(async () => {
    t = await consoleApp(DB!, { PLATFORM_ADMIN_TOKEN: TOKEN });
    onOperatorEnded(async (_tx, id, reason) => {
      ended.push({ id, reason });
    });
  });

  afterAll(async () => {
    await t?.close();
  });

  it("lets the token invite the first platform owner, and nothing of the kind after that", async () => {
    // Before anything, the platform organization does not exist; the token still answers.
    expect((await platform(TOKEN, "GET", "/me")).body).toMatchObject({ kind: "token", id: null, role: null, organization: null });
    // Neither a role the token does not manage, nor an operator while an owner exists.
    expect((await platform(TOKEN, "POST", "/operators", { email: "ops-first@example.org", role: "operations" })).body.error.details).toMatchObject({
      reason: "platform_permission",
      permission: "platform:operators.manage",
    });
    const first = await platform(TOKEN, "POST", "/operators", { email: "Owner@Example.org", role: "platform_owner", send: false });
    expect(first.status).toBe(201);
    expect(first.body.operator).toMatchObject({ email: "owner@example.org", role: "platform_owner", disabled: false, secondFactors: [], password: false });
    expect(first.body.invitation.url).toMatch(/^https:\/\/console\.example\.com\//);
    // The link's page names the console, not the English name this organization is made with.
    const token = new URL(first.body.invitation.url.replace("#/set-password", "set-password")).searchParams.get("token");
    const link = await t.app.request("/auth/password-link/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
    expect(await link.json()).toMatchObject({ email: "owner@example.org", organisation: "M-AI-A" });
    const org = await t.sql<{ id: string; kind: string; name: string }[]>`SELECT id, kind, name FROM tenants WHERE kind = 'platform'`;
    expect(org).toHaveLength(1);
    platformId = org[0]!.id;
    const again = await platform(TOKEN, "POST", "/operators", { email: "owner-two@example.org", role: "platform_owner", send: false });
    expect(again.status).toBe(403);
    expect(again.body.error.details).toMatchObject({ reason: "platform_permission" });
    // Logged in the platform log, by the token.
    const log = await platform(TOKEN, "GET", "/log?action=operators.");
    expect(log.body.items).toHaveLength(1);
    expect(log.body.items[0]).toMatchObject({ action: "operators.invite", actor: { type: "system", name: "platform operator" }, tenant: null });
  });

  it("refuses customers, operators without a second factor, and every other credential", async () => {
    // A customer's session and admin key never reach /v1/platform.
    const customer = await t.user("owner");
    const refused = await platform(customer.token, "GET", "/tenants");
    expect(refused.status).toBe(403);
    expect(refused.body.error.details).toMatchObject({ reason: "platform_operator" });
    expect((await platform(t.adminKey, "GET", "/tenants")).status).toBe(401);
    expect((await platform("ga_platform_not-a-key", "GET", "/tenants")).status).toBe(401);
    expect((await platform(null, "GET", "/tenants")).status).toBe(401);
    // An operator without a second factor: told to set one up.
    const bare = await operator("viewer", { factor: false });
    const noFactor = await platform(bare.token, "GET", "/me");
    expect(noFactor.status).toBe(403);
    expect(noFactor.body.error.details).toMatchObject({ reason: "second_factor_required" });
    // With one: who they are and what they may do.
    const viewer = await operator("viewer");
    expect((await platform(viewer.token, "GET", "/me")).body).toMatchObject({
      kind: "operator",
      id: viewer.id,
      email: viewer.email,
      role: "viewer",
      permissions: [...PLATFORM_ROLE_PERMISSIONS.viewer].sort(),
      organization: { id: platformId },
    });
  });

  it("refuses each platform role what its permissions leave out", async () => {
    const viewer = await operator("viewer");
    const billing = await operator("billing");
    const ops = await operator("operations");
    const r = await platform(viewer.token, "POST", "/keys", { name: "ci", role: "viewer" });
    expect(r.status).toBe(403);
    expect(r.body.error.details).toEqual({ reason: "platform_permission", permission: "platform:keys.manage", role: "viewer" });
    expect((await platform(billing.token, "GET", "/log")).body.error.details).toMatchObject({ reason: "platform_permission", permission: "platform:log.read" });
    expect((await platform(ops.token, "GET", "/log")).status).toBe(200);
    expect((await platform(ops.token, "PATCH", "/vendor", { hostingProvider: "x" })).body.error.details).toMatchObject({ permission: "platform:vendor.write" });
    expect((await platform(ops.token, "POST", "/operators", { email: "x@example.org", role: "viewer" })).body.error.details).toMatchObject({ permission: "platform:operators.manage" });
  });

  it("asks an operator in Authorization for a current authenticator code on marked calls", async () => {
    const owner = await operator("platform_owner");
    const invite = { email: "ops-invited@example.org", role: "operations", send: false };
    const asked = await platform(owner.token, "POST", "/operators", invite);
    expect(asked.status).toBe(403);
    expect(asked.body.error.details).toMatchObject({ reason: "confirm_required", action: "platform.operator", methods: ["totp"] });
    const wrong = await platform(owner.token, "POST", "/operators", invite, { code: "000000" });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.details).toEqual({ reason: "step_up", cause: "code_wrong", methods: ["totp"] });
    const c = await code(owner);
    expect((await platform(owner.token, "POST", "/operators", invite, { code: c })).status).toBe(201);
    // The same code does not work twice, and the refusal says so: the next one does.
    const again = await platform(owner.token, "POST", "/keys", { name: "ci", role: "viewer" }, { code: c });
    expect([again.status, again.body.error.details]).toEqual([403, { reason: "step_up", cause: "code_used", methods: ["totp"] }]);
    // A role without the right is refused for that, whatever its code: not a word about the code.
    const viewer = await operator("viewer");
    const noRight = await platform(viewer.token, "POST", "/operators", invite, { code: "000000" });
    expect([noRight.status, noRight.body.error.details]).toEqual([403, expect.objectContaining({ reason: "platform_permission", role: "viewer" })]);
    // Nothing was made on the refused calls.
    expect(await t.sql`SELECT 1 FROM console_users WHERE email = 'ops-invited@example.org'`).toHaveLength(1);
    expect(await t.sql`SELECT 1 FROM platform_keys`).toHaveLength(0);
  });

  it("says when it is the limit of codes that refuses, right ones included, and how long to wait", async () => {
    const owner = await operator("platform_owner");
    const invite = { email: "ops-limit@example.org", role: "viewer", send: false };
    for (let i = 0; i < CODE_CHECKS_PER_ACCOUNT.limit; i++) expect((await platform(owner.token, "POST", "/operators", invite, { code: "000000" })).status).toBe(403);
    const r = await platform(owner.token, "POST", "/operators", invite, { code: await code(owner) });
    expect(r.status).toBe(429);
    expect(r.body.error).toMatchObject({ code: "rate_limited", details: { reason: "code_limit", limit: CODE_CHECKS_PER_ACCOUNT.limit, windowSeconds: CODE_CHECKS_PER_ACCOUNT.seconds } });
  });

  it("changes operators: not oneself, never the last platform owner, and a change ends their sessions and support access", async () => {
    const owner = await operator("platform_owner");
    const other = await operator("support");
    expect((await platform(owner.token, "PATCH", `/operators/${owner.id}`, { name: "Me" })).body.error.details).toMatchObject({ reason: "self" });
    expect((await platform(owner.token, "DELETE", `/operators/${owner.id}`)).body.error.details).toMatchObject({ reason: "self" });
    // A role that can do more is confirmed; a rename is not.
    expect((await platform(owner.token, "PATCH", `/operators/${other.id}`, { name: "Sam" })).status).toBe(200);
    expect(ended.filter((e) => e.id === other.id)).toEqual([]);
    expect((await platform(owner.token, "PATCH", `/operators/${other.id}`, { role: "operations" })).body.error.details).toMatchObject({ reason: "confirm_required" });
    const raised = await platform(owner.token, "PATCH", `/operators/${other.id}`, { role: "operations" }, { code: await code(owner) });
    expect(raised.body).toMatchObject({ id: other.id, role: "operations", name: "Sam" });
    expect(ended).toContainEqual({ id: other.id, reason: "role" });
    expect((await platform(other.token, "GET", "/me")).status).toBe(401);
    // Disabling: no code needed (it takes access away), and the sessions end.
    const third = await operator("viewer");
    expect((await platform(owner.token, "PATCH", `/operators/${third.id}`, { disabled: true })).body).toMatchObject({ disabled: true });
    expect(ended).toContainEqual({ id: third.id, reason: "disabled" });
    expect((await platform(third.token, "GET", "/me")).status).toBe(401);
    // Removing.
    const fourth = await operator("billing");
    expect((await platform(owner.token, "DELETE", `/operators/${fourth.id}`)).status).toBe(204);
    expect(ended).toContainEqual({ id: fourth.id, reason: "removed" });
    expect((await platform(fourth.token, "GET", "/me")).status).toBe(401);
    // Each change is in the platform log, by the operator.
    const log = await platform(owner.token, "GET", `/log?actorId=${owner.id}&action=operators.`);
    expect(log.body.items.map((e: { action: string }) => e.action)).toEqual(["operators.remove", "operators.update", "operators.update", "operators.update"]);
    expect(log.body.items[0]).toMatchObject({ actor: { type: "operator", id: owner.id, name: owner.email }, target: { type: "operator", id: fourth.id } });
  });

  it("keeps an enabled platform owner when two owners demote each other at once (the second is no owner by then)", async () => {
    // Every other owner is disabled first, so these two are the only enabled ones.
    await t.sql`UPDATE console_users SET disabled = true WHERE tenant_id = ${platformId} AND platform_role = 'platform_owner'`;
    const a = await operator("platform_owner");
    const b = await operator("platform_owner");
    const [ra, rb] = await Promise.all([
      platform(a.token, "PATCH", `/operators/${b.id}`, { role: "viewer" }),
      platform(b.token, "PATCH", `/operators/${a.id}`, { role: "viewer" }),
    ]);
    // The first demotes the second and ends their sessions; the second's call, already past its session check or not,
    // is refused (403 on the role it holds now, or 401 once its session is gone).
    const [won, lost] = ra.status === 200 ? [ra, rb] : [rb, ra];
    expect(won.status).toBe(200);
    expect([401, 403]).toContain(lost.status);
    if (lost.status === 403) expect(lost.body.error.details).toMatchObject({ reason: "platform_permission", role: "viewer" });
    const [{ n }] = await t.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM console_users WHERE tenant_id = ${platformId} AND platform_role = 'platform_owner' AND NOT disabled`;
    expect(n).toBe(1);
  });

  it("refuses an operator demoted while their call waited for the lock", async () => {
    const a = await operator("platform_owner");
    const b = await operator("platform_owner");
    const target = await operator("viewer");
    // b's call passes its checks on b's session, then waits; a demotes b meanwhile.
    const lock = await t.sql.reserve();
    try {
      await lock`BEGIN`;
      await lock`SELECT 1 FROM tenants WHERE id = ${platformId} FOR NO KEY UPDATE`;
      const waiting = platform(b.token, "DELETE", `/operators/${target.id}`);
      await lockWaiters(t.sql, 1);
      await lock`UPDATE console_users SET platform_role = 'viewer' WHERE id = ${b.id}`;
      await lock`COMMIT`;
      const res = await waiting;
      expect(res.status).toBe(403);
      expect(res.body.error.details).toMatchObject({ reason: "platform_permission", permission: "platform:operators.manage", role: "viewer" });
    } finally {
      lock.release();
    }
    expect(await t.sql`SELECT 1 FROM console_users WHERE id = ${target.id}`).toHaveLength(1);
    expect((await platform(a.token, "DELETE", `/operators/${target.id}`)).status).toBe(204);
  });

  it("issues named platform keys that open /v1/platform with their role only, until they expire or are revoked", async () => {
    const owner = await operator("platform_owner");
    expect((await platform(owner.token, "POST", "/keys", { name: "billing export", role: "platform_owner" }, { code: await code(owner) })).status).toBe(400);
    const made = await platform(owner.token, "POST", "/keys", { name: "billing export", role: "billing" }, { code: await code(owner) });
    expect(made.status).toBe(201);
    expect(made.body.key).toMatch(/^ga_platform_/);
    expect(made.body.apiKey).toMatchObject({ name: "billing export", role: "billing", createdBy: { id: owner.id }, revokedAt: null, lastUsedAt: null });
    const days = (Date.parse(made.body.apiKey.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
    const key = made.body.key as string;
    expect((await platform(key, "GET", "/me")).body).toMatchObject({ kind: "key", id: made.body.apiKey.id, role: "billing", permissions: platformKeyPermissions("billing").sort() });
    expect((await platform(key, "GET", "/log")).body.error.details).toMatchObject({ reason: "platform_permission" });
    expect((await platform(key, "GET", "/keys")).body.error.details).toMatchObject({ permission: "platform:keys.manage" });
    // Never a customer's API or MCP.
    expect((await t.call(key, "GET", "/me")).status).toBe(401);
    const mcp = await t.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: "{}" });
    expect(mcp.status).toBe(401);
    expect((await t.sql`SELECT last_used_at FROM platform_keys WHERE id = ${made.body.apiKey.id}`)[0]!.last_used_at).not.toBeNull();
    // Expired: refused.
    await t.sql`UPDATE platform_keys SET expires_at = now() - interval '1 second' WHERE id = ${made.body.apiKey.id}`;
    expect((await platform(key, "GET", "/me")).status).toBe(401);
    await t.sql`UPDATE platform_keys SET expires_at = now() + interval '1 day' WHERE id = ${made.body.apiKey.id}`;
    expect((await platform(key, "GET", "/me")).status).toBe(200);
    // Revoked: refused at once, and logged.
    expect((await platform(owner.token, "DELETE", `/keys/${made.body.apiKey.id}`)).status).toBe(204);
    expect((await platform(key, "GET", "/me")).status).toBe(401);
    const list = await platform(owner.token, "GET", "/keys");
    expect(list.body.items.find((k: { id: string }) => k.id === made.body.apiKey.id).revokedAt).not.toBeNull();
    expect(JSON.stringify(list.body)).not.toContain(key);
    const log = await platform(owner.token, "GET", "/log?action=platform-keys.");
    expect(log.body.items.map((e: { action: string }) => e.action).slice(0, 2)).toEqual(["platform-keys.revoke", "platform-keys.create"]);
  });

  it("writes an operator's action about a customer to the platform log and, as the operator's, to the customer's own audit log", async () => {
    const ops = await operator("operations");
    // An operator's session confirms a suspension with a code from the authenticator app.
    const suspended = await platform(ops.token, "PATCH", `/tenants/${t.tenantId}`, { status: "suspended" }, { code: await code(ops) });
    expect(suspended.body).toMatchObject({ status: "suspended" });
    expect((await platform(TOKEN, "PATCH", `/tenants/${t.tenantId}`, { status: "active" })).status).toBe(200);
    const log = await platform(ops.token, "GET", `/log?tenantId=${t.tenantId}&action=tenant.`);
    expect(log.body.items.map((e: { action: string; actor: { type: string } }) => [e.action, e.actor.type])).toEqual([
      ["tenant.reactivate", "system"],
      ["tenant.suspend", "operator"],
    ]);
    expect(log.body.items[1]).toMatchObject({ tenant: { id: t.tenantId, name: "Acme" }, actor: { id: ops.id, name: ops.email } });
    // The customer sees the same actions in its own log, told apart from its own people's.
    const own = await t.admin("GET", "/audit-log");
    const theirs = own.body.items.filter((e: { action: string }) => e.action.startsWith("tenant."));
    expect(theirs.map((e: { action: string; actor: { type: string; name: string } }) => [e.action, e.actor.type, e.actor.name])).toEqual([
      ["tenant.reactivate", "system", "platform operator"],
      ["tenant.suspend", "operator", ops.email],
    ]);
    // Another customer's log holds none of it.
    const other = await createTenant(t.sql, "Other");
    const k = generateAdminKey();
    await insertAdminKey(t.sql, other, "other", k.hash, k.prefix);
    expect((await t.call(k.key, "GET", "/audit-log")).body.items.filter((e: { action: string }) => e.action.startsWith("tenant."))).toEqual([]);
  });

  it("keeps the platform organization out of customers' lists and unreachable as one", async () => {
    const owner = await operator("platform_owner");
    const list = await platform(owner.token, "GET", "/tenants?limit=200");
    expect(list.body.items.map((x: { id: string }) => x.id)).not.toContain(platformId);
    for (const [method, path, body] of [
      ["GET", `/tenants/${platformId}`],
      ["PATCH", `/tenants/${platformId}`, { status: "suspended" }],
      ["POST", `/tenants/${platformId}/keys`, { name: "x" }],
    ] as const) {
      expect((await platform(TOKEN, method, path, body)).status, `${method} ${path}`).toBe(404);
    }
    // Sign-in brand, single sign-on default and shared settings count customers only.
    await t.sql`DELETE FROM tenants WHERE kind = 'customer' AND id <> ${t.tenantId}`;
    expect((await signInTenant(t.sql))?.id).toBe(t.tenantId);
    expect(await tenantMayChangeInstance(t.sql, false)).toBe(true);
    await t.sql`INSERT INTO sso_configs (tenant_id, issuer, client_id, enabled) VALUES (${platformId}, 'https://login.example.org', 'platform', true)`;
    expect(await enabledSsoTenants(t.sql)).not.toContain(platformId);
    await t.sql`DELETE FROM sso_configs WHERE tenant_id = ${platformId}`;
  });

  it("holds the rules in the database: one platform organization, never suspended or deleted, addresses never shared", async () => {
    const rule = async (q: Promise<unknown>) => {
      try {
        await q;
        return null;
      } catch (err) {
        const e = err as { code?: string; detail?: string };
        return e.code === "P0001" ? (e.detail ?? "?") : (e.code ?? "?");
      }
    };
    expect(await rule(t.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${platformId}`)).toBe("platform_organization");
    expect(await rule(t.sql`DELETE FROM tenants WHERE id = ${platformId}`)).toBe("platform_organization");
    expect(await rule(t.sql`UPDATE tenants SET kind = 'customer' WHERE id = ${platformId}`)).toBe("platform_organization");
    expect(await rule(t.sql`UPDATE tenants SET kind = 'platform' WHERE id = ${t.tenantId}`)).toBe("platform_organization");
    expect(await rule(t.sql`INSERT INTO tenants (id, name, kind) VALUES ('ten_second_platform', 'Second', 'platform')`)).toBe("23505");
    expect((await ensurePlatformOrganization(t.sql)).id).toBe(platformId);
    // People: a platform role exactly in the platform organization.
    expect(await rule(t.sql`UPDATE console_users SET platform_role = 'viewer' WHERE tenant_id = ${t.tenantId}`)).toBe("platform_role_outside");
    expect(await rule(t.sql`UPDATE console_users SET platform_role = NULL WHERE tenant_id = ${platformId}`)).toBe("platform_role_required");
    // An address is an operator's or a customer's person's, whatever its case, never both.
    const op = await operator("viewer", { email: "shared-ops@example.org" });
    expect(await rule(createUser(t.sql, t.tenantId, { email: "Shared-Ops@Example.org", name: null, role: "viewer" }))).toBe("address_is_operator");
    const viaApi = await t.admin("POST", "/users", { email: "shared-ops@example.org", role: "viewer" });
    expect(viaApi.status).toBe(409);
    expect(viaApi.body.error.details).toMatchObject({ reason: "address_is_operator" });
    const person = await t.user("viewer", "person@acme.example");
    const owner = await operator("platform_owner");
    const invite = await platform(owner.token, "POST", "/operators", { email: "PERSON@acme.example", role: "viewer", send: false }, { code: await code(owner) });
    expect(invite.status).toBe(409);
    expect(invite.body.error.details).toMatchObject({ reason: "address_in_customer" });
    expect(person.id).toBeTruthy();
    expect(op.id).toBeTruthy();
    // No admin keys and no accounts made by single sign-on in the platform organization.
    const k = generateAdminKey();
    expect(await rule(insertAdminKey(t.sql, platformId, "x", k.hash, k.prefix))).toBe("platform_organization");
    expect(await rule(t.sql`INSERT INTO sso_configs (tenant_id, issuer, client_id, enabled, auto_provision_role) VALUES (${platformId}, 'https://login.example.org', 'p', false, 'viewer')`)).toBe(
      "platform_auto_provision",
    );
  });

  it("serves the platform organization's own console only its Team, Audit, Settings and My account", async () => {
    const owner = await operator("platform_owner");
    const viewer = await operator("viewer");
    const me = await t.call(owner.token, "GET", "/me");
    expect(me.body).toMatchObject({ type: "operator", tenantId: platformId, permissions: ["security:manage"] });
    expect((await t.call(viewer.token, "GET", "/me")).body).toMatchObject({ type: "operator", permissions: [] });
    expect((await t.call(owner.token, "GET", "/users")).status).toBe(200);
    expect((await t.call(owner.token, "GET", "/audit-log")).status).toBe(200);
    expect((await t.call(viewer.token, "GET", "/audit-log")).status).toBe(403);
    expect((await t.call(owner.token, "GET", "/me/security")).status).toBe(200);
    for (const [method, path, body] of [
      ["GET", "/widgets"],
      ["GET", "/conversations"],
      ["POST", "/users", { email: "new@example.org", role: "owner" }],
      ["POST", "/keys", { name: "x", scopes: ["admin"] }],
    ] as const) {
      const r = await t.call(owner.token, method, path, body);
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.body.error.details).toMatchObject({ reason: "platform_route" });
    }
  });

  it("lists each operator's platform role in the platform organization's Team, and none for a customer's people", async () => {
    const owner = await operator("platform_owner");
    const support = await operator("support");
    const people: { id: string; role: string; platformRole?: string }[] = (await t.call(owner.token, "GET", "/users")).body;
    expect(people.find((u) => u.id === support.id)).toMatchObject({ role: "viewer", platformRole: "support" });
    expect(people.find((u) => u.id === owner.id)).toMatchObject({ role: "viewer", platformRole: "platform_owner" });
    // Each of them is told their own, for the name of their role in the account card.
    expect((await t.call(support.token, "GET", "/me")).body).toMatchObject({ type: "operator", role: "viewer", platformRole: "support" });
    expect((await t.admin("GET", "/me")).body).not.toHaveProperty("platformRole");
    // Shown there, not changed there: the role is an operator's, set through the platform API.
    const change = await t.call(owner.token, "PATCH", `/users/${support.id}`, { role: "owner" });
    expect(change.status).toBe(403);
    expect((await t.call(owner.token, "GET", "/users")).body.find((u: { id: string }) => u.id === support.id)).toMatchObject({ role: "viewer", platformRole: "support" });

    const added = await t.admin("POST", "/users", { email: "customer-person@example.org", role: "viewer" });
    expect(added.status).toBe(201);
    const theirs: object[] = (await t.admin("GET", "/users")).body;
    expect(theirs.length).toBeGreaterThan(0);
    expect(theirs.filter((u) => "platformRole" in u)).toEqual([]);
  });

  it("refuses an address that used up its failed credentials before checking the next, the right one included", async () => {
    const at = "192.0.2.77";
    for (let i = 0; i < PLATFORM_LIMITS.failures.limit; i++) expect((await platform(`wrong-${i}`, "GET", "/me", undefined, { ip: at })).status).toBe(401);
    const blocked = await platform(TOKEN, "GET", "/me", undefined, { ip: at });
    expect(blocked.status).toBe(429);
    // Another address is not held up.
    expect((await platform(TOKEN, "GET", "/me", undefined, { ip: "192.0.2.78" })).status).toBe(200);
  });
});

describe.skipIf(!DB)("the name in an operator's invitation (postgres)", () => {
  it("is the installation's, never one a customer saved for the sign-in page: in the e-mail and on the link's page", async () => {
    const t = await consoleApp(DB!, { PLATFORM_ADMIN_TOKEN: TOKEN });
    try {
      /** Invites the first operator, and reads the name in the e-mail and the one the link's page gets. */
      const invited = async (email: string) => {
        // The token invites only while there is no provider administrator.
        await t.sql`UPDATE console_users SET disabled = true WHERE platform_role = 'platform_owner'`;
        const res = await t.app.request("/v1/platform/operators", {
          method: "POST",
          headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "x-forwarded-for": "192.0.2.12" },
          body: JSON.stringify({ email, role: "platform_owner" }),
        });
        expect(res.status, await res.clone().text()).toBe(201);
        const [mail] = t.mail.to(email);
        const token = /#\/set-password\?token=(\S+)/.exec(mail!.text)![1];
        const page = await t.auth("/auth/password-link/check", { token });
        return { mail: `${mail!.subject}\n${mail!.text}`, page: page.body.organisation as string };
      };
      // Saved by the customer while it was the only organization.
      await writeSignInPage(t.sql, { logoName: "Assistente di Esempio" }, { name: "Ada Example", tenantId: t.tenantId });
      const first = await invited("first-operator@example.org");
      expect(first.page).toBe("M-AI-A");
      expect(first.mail).toContain("M-AI-A");
      expect(first.mail).not.toContain("Assistente di Esempio");
      // The provider's own name for the sign-in page does name it.
      await writeSignInPage(t.sql, { logoName: "Servizi digitali" }, { name: PLATFORM_OPERATOR, tenantId: null });
      const second = await invited("second-operator@example.org");
      expect(second.page).toBe("Servizi digitali");
      expect(second.mail).toContain("Servizi digitali");
    } finally {
      await t.close();
    }
  });
});

describe.skipIf(!DB)("platform API off (postgres)", () => {
  it("answers 404 on every platform route with PLATFORM_API=off, the token and operators included", async () => {
    const t = await consoleApp(DB!, { PLATFORM_ADMIN_TOKEN: TOKEN, PLATFORM_API: "off" });
    try {
      const res = await t.app.request("/v1/platform/me", { headers: { authorization: `Bearer ${TOKEN}`, "x-forwarded-for": "192.0.2.10" } });
      expect(res.status).toBe(404);
    } finally {
      await t.close();
    }
  });

  it("takes operators without a token when PLATFORM_API=on, and the token is gone", async () => {
    const t = await consoleApp(DB!, { PLATFORM_API: "on" });
    try {
      const platformId = (await ensurePlatformOrganization(t.sql)).id;
      const row = await t.sql.begin((tx) => createOperator(tx, platformId, { email: "solo@example.org", name: null, role: "viewer" }));
      await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, newTotpSecret())} WHERE id = ${row.id}`;
      const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, row.id), 1, { ip: null, userAgent: null }))!.token;
      const ask = (bearer: string) => t.app.request("/v1/platform/me", { headers: { authorization: `Bearer ${bearer}`, "x-forwarded-for": "192.0.2.11" } });
      expect((await ask(token)).status).toBe(200);
      expect((await ask(TOKEN)).status).toBe(401);
    } finally {
      await t.close();
    }
  });
});

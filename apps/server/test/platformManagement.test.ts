/**
 * How the provider looks after each customer (tenants.management, migration 069) on a real database
 * (TEST_DATABASE_URL; the schema is dropped and recreated), with SUPPORT_ACCESS off as on a fresh installation:
 * a customer starts with its state only; an operator makes it managed with a code; only then can operators enter its
 * console, in one step, every step in the platform log and in the customer's own audit log; back to its state only,
 * the access ends at once. And a customer's own session or key never reaches any platform route.
 */
import type { PlatformRole } from "@m-ai-a/protocol";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant } from "../src/db/store.js";
import { routeRegistry } from "../src/http/define.js";
import { encrypt } from "../src/lib/crypto.js";
import { createOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const SHARED_TOKEN = "platform-token-0123456789abcdefghijklmnop";
const REASON = "Managing the assistant for the customer";

type Answer = { status: number; body: any; headers: Headers };
interface Operator {
  id: string;
  email: string;
  token: string;
  secret: string;
}
const reasonOf = (r: Answer) => r.body?.error?.details?.reason ?? null;

describe.skipIf(!DB)("customer management (postgres)", () => {
  let t: ConsoleApp;
  let platformId: string;
  let owner: { id: string; email: string; token: string };
  let n = 0;

  const parse = async (r: Response): Promise<Answer> => {
    const text = await r.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: r.status, body, headers: r.headers };
  };

  const operator = async (role: PlatformRole): Promise<Operator> => {
    const email = `mgmt-op-${++n}@provider.example.org`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name: `Operator ${n}`, role }));
    const secret = newTotpSecret();
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${op.id}`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
    return { id: op.id, email, token, secret };
  };
  const code = async (op: Operator) => {
    await t.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
    return new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(op.secret) }).generate();
  };
  const platform = async (token: string | null, method: string, path: string, body?: unknown, confirm?: string): Promise<Answer> =>
    parse(
      await t.app.request(`/v1/platform${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          "x-forwarded-for": "198.51.100.9",
          ...(confirm ? { "x-m-ai-a-code": confirm } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    );
  const setMode = async (op: Operator, tenantId: string, management: string, withCode = true) =>
    platform(op.token, "PUT", `/tenants/${tenantId}/management`, { management }, withCode ? await code(op) : undefined);
  const enter = async (op: Operator, tenantId: string, scope = "write") =>
    platform(op.token, "POST", `/tenants/${tenantId}/enter`, { scope, reason: REASON }, await code(op));
  const auditCount = async (tenantId: string, action: string) =>
    (await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${tenantId} AND action = ${action}`)[0]!.n;
  const platformLogCount = async (tenantId: string, action: string) =>
    (await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${platformId} AND about_tenant_id = ${tenantId} AND action = ${action}`)[0]!.n;

  beforeAll(async () => {
    // SUPPORT_ACCESS stays off: what an installation that has not turned it on sees.
    t = await consoleApp(DB!, { PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: SHARED_TOKEN });
    platformId = (await ensurePlatformOrganization(t.sql)).id;
    owner = await t.user("owner");
  });
  afterAll(async () => {
    await t?.close();
  });

  it("starts every customer with its state only, and lets an operator who may change customers manage one, with a code", async () => {
    const ops = await operator("operations");
    const viewer = await operator("viewer");
    const one = await platform(ops.token, "GET", `/tenants/${t.tenantId}`);
    expect(one.status).toBe(200);
    expect(one.body.management).toBe("status_only");
    const list = await platform(ops.token, "GET", "/tenants?health=true");
    expect(list.body.items.every((c: { management: string }) => c.management === "status_only")).toBe(true);

    // Not a viewer; not without a code; never the platform organization.
    expect((await setMode(viewer, t.tenantId, "managed")).status).toBe(403);
    expect(reasonOf(await setMode(ops, t.tenantId, "managed", false))).toBe("confirm_required");
    expect((await setMode(ops, platformId, "managed")).status).toBe(404);
    expect((await platform(ops.token, "GET", `/tenants/${t.tenantId}`)).body.management).toBe("status_only");

    const made = await setMode(ops, t.tenantId, "managed");
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ id: t.tenantId, management: "managed" });
    const managed = await platform(ops.token, "GET", "/tenants?management=managed");
    expect(managed.body.items.map((c: { id: string }) => c.id)).toEqual([t.tenantId]);
    expect((await platform(ops.token, "GET", "/tenants?management=status_only")).body.items.map((c: { id: string }) => c.id)).not.toContain(t.tenantId);
    // The same value again changes nothing and logs nothing.
    expect((await setMode(ops, t.tenantId, "managed", false)).status).toBe(200);

    // In the customer's own audit log (what the provider did to it) and in the platform log, once.
    expect(await auditCount(t.tenantId, "tenant.management")).toBe(1);
    expect(await platformLogCount(t.tenantId, "tenant.management")).toBe(1);
    const seen = await t.call(owner.token, "GET", "/audit-log?limit=20");
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.body)).toContain("tenant.management");

    // The shared token (scripts) may set it too, and is never asked for a code.
    const other = await createTenant(t.sql, "Second customer");
    const byToken = await platform(SHARED_TOKEN, "PUT", `/tenants/${other}/management`, { management: "managed" });
    expect([byToken.status, byToken.body.management]).toEqual([200, "managed"]);
    expect((await platform(SHARED_TOKEN, "PUT", `/tenants/${other}/management`, { management: "status_only" })).body.management).toBe("status_only");
    expect((await platform(SHARED_TOKEN, "PUT", `/tenants/${other}/management`, { management: "everything" })).status).toBe(400);
  });

  it("lets operators enter a managed customer's console in one step, and nobody into one that shows its state only", async () => {
    const support = await operator("support");
    const customer = { id: await createTenant(t.sql, "Customer shown by its state") };
    // Its state only, SUPPORT_ACCESS off: no entering, no asking, no grant list.
    expect(reasonOf(await enter(support, customer.id))).toBe("not_managed");
    expect((await platform(support.token, "POST", `/tenants/${customer.id}/support-grants`, { reason: REASON }, await code(support))).status).toBe(404);

    const ops = await operator("operations");
    expect((await setMode(ops, customer.id, "managed")).status).toBe(200);
    // Managed: in one step, with one code.
    expect(reasonOf(await platform(support.token, "POST", `/tenants/${customer.id}/enter`, { scope: "write", reason: REASON }))).toBe("confirm_required");
    expect((await platform(support.token, "POST", `/tenants/${customer.id}/enter`, { scope: "conversations", reason: REASON }, await code(support))).status).toBe(400);
    const entered = await enter(support, customer.id);
    expect(entered.status).toBe(201);
    expect(entered.body.token).toMatch(/^ga_sp_/);
    expect(entered.body.grant).toMatchObject({ tenantId: customer.id, scope: "write", status: "active", standing: true, decidedBy: null });

    // Inside: who it is, its banner, what the scope allows and refuses.
    const me = await t.call(entered.body.token, "GET", "/me");
    expect([me.status, me.body.type, me.body.tenantId]).toEqual([200, "support", customer.id]);
    const banner = await t.call(entered.body.token, "GET", "/me/support-session");
    expect(banner.body).toMatchObject({ tenantName: "Customer shown by its state", scope: "write" });
    expect((await t.call(entered.body.token, "GET", "/sources")).status).toBe(200);
    const keys = await t.call(entered.body.token, "GET", "/keys");
    expect([keys.status, reasonOf(keys)]).toEqual([403, "support_scope"]);

    // Every step in both logs; what the operator read is in the customer's own audit log under `support`.
    for (const action of ["support.request", "support.approve", "support.enter"]) {
      expect([action, await auditCount(customer.id, action)]).toEqual([action, 1]);
      expect([action, await platformLogCount(customer.id, action)]).toEqual([action, 1]);
    }
    const reads = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${customer.id} AND actor_type = 'support'`;
    expect(reads[0]!.n).toBeGreaterThan(0);

    // Entering again uses the same grant.
    const again = await enter(support, customer.id, "configuration");
    expect(again.status).toBe(201);
    expect(again.body.grant.id).toBe(entered.body.grant.id);
    const [grants] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM support_grants WHERE tenant_id = ${customer.id}`;
    expect(grants!.n).toBe(1);
  });

  it("tells a managed customer's owners that an operator entered, and shows them the access on their own page", async () => {
    const ops = await operator("operations");
    expect((await setMode(ops, t.tenantId, "managed", false)).status).toBe(200);
    const entered = await enter(ops, t.tenantId);
    expect(entered.status).toBe(201);
    await vi.waitFor(() => expect(t.mail.to(owner.email).some((m) => m.subject.includes("entered") || m.subject.includes("entrat"))).toBe(true));
    const page = await t.call(owner.token, "GET", "/support");
    expect(page.status).toBe(200);
    expect(page.body.active.map((g: { id: string }) => g.id)).toContain(entered.body.grant.id);
    // The customer's own rule still wins: off refuses the provider, managed or not.
    expect((await t.call(owner.token, "PATCH", "/support", { mode: "off" })).status).toBe(200);
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(401);
    expect(reasonOf(await enter(ops, t.tenantId))).toBe("support_off");
    expect((await t.call(owner.token, "PATCH", "/support", { mode: "owner_approves" })).status).toBe(200);
  });

  it("ends the access at once when the customer goes back to its state only", async () => {
    const ops = await operator("operations");
    const customer = { id: await createTenant(t.sql, "Customer managed for a while") };
    expect((await setMode(ops, customer.id, "managed")).status).toBe(200);
    const entered = await enter(ops, customer.id);
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(200);

    // Closing needs no code.
    const back = await setMode(ops, customer.id, "status_only", false);
    expect([back.status, back.body.management]).toEqual([200, "status_only"]);
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(401);
    const [g] = await t.sql<{ status: string; end_reason: string }[]>`SELECT status, end_reason FROM support_grants WHERE id = ${entered.body.grant.id}`;
    expect(g).toEqual({ status: "ended", end_reason: "management_ended" });
    expect(reasonOf(await enter(ops, customer.id))).toBe("not_managed");
    // Without SUPPORT_ACCESS, the steps of a grant of a customer we no longer manage do not exist for it.
    const grantId = entered.body.grant.id as string;
    expect((await platform(ops.token, "POST", `/support-grants/${grantId}/enter`, undefined, await code(ops))).status).toBe(404);
    expect((await platform(ops.token, "POST", `/support-grants/${grantId}/extension`, { hours: 1, reason: REASON }, await code(ops))).status).toBe(404);
    const [entry] = await t.sql<{ changes: { ended: string[]; before: string } }[]>`
      SELECT changes FROM audit_log WHERE tenant_id = ${customer.id} AND action = 'tenant.management' ORDER BY id DESC LIMIT 1`;
    expect(entry!.changes).toMatchObject({ before: "managed", ended: [entered.body.grant.id] });
  });

  it("never lets a customer's own session or key reach a platform route, the new ones included", async () => {
    const ownerSession = owner.token;
    const routes = routeRegistry().filter((r) => r.path.startsWith("/v1/platform/"));
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual(expect.arrayContaining(["put /v1/platform/tenants/{id}/management", "post /v1/platform/tenants/{id}/enter"]));
    for (const r of routes) {
      // Each refused key counts as a failed credential of this address: more routes than the failure limit would be refused as 429.
      await t.sql`DELETE FROM rate_limits`;
      const path = r.path.replace("/v1/platform", "").replace(/\{[^}]+\}/g, t.tenantId);
      const body = r.method === "get" || r.method === "delete" ? undefined : {};
      const bySession = await platform(ownerSession, r.method.toUpperCase(), path, body);
      expect([`${r.method} ${r.path}`, bySession.status, reasonOf(bySession)]).toEqual([`${r.method} ${r.path}`, 403, "platform_operator"]);
      const byKey = await platform(t.adminKey, r.method.toUpperCase(), path, body);
      expect([`${r.method} ${r.path}`, byKey.status]).toEqual([`${r.method} ${r.path}`, 401]);
    }
    // Nothing changed for the customer.
    const [row] = await t.sql<{ management: string }[]>`SELECT management FROM tenants WHERE id = ${t.tenantId}`;
    expect(row!.management).toBe("managed");
  });
});

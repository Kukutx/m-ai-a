/**
 * How the provider looks after each customer (tenants.management, migration 069) on a real database
 * (TEST_DATABASE_URL; the schema is dropped and recreated), with SUPPORT_ACCESS off as on a fresh installation:
 * a customer starts with its state only; a named operator makes it managed with a code (never a key or the shared
 * token); only then can operators enter its console, in one step, every step in the platform log and in the customer's
 * own audit log; the customer's page says it is managed, by whom and since when, labels each entry as the
 * management's, and its owners get an e-mail in its language; a revoke ends every entry of the management and holds
 * until an owner allows entries again, setting the mode again included;
 * back to its state only, the access ends at once and the history stays readable. Support sessions end when left
 * unused; operators confirm with an authenticator app. And a customer's own session or key never reaches any platform
 * route.
 */
import type { PlatformRole } from "@m-ai-a/protocol";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant } from "../src/db/store.js";
import { routeRegistry } from "../src/http/define.js";
import { encrypt } from "../src/lib/crypto.js";
import { createPlatformKey } from "../src/platform/keys.js";
import { createOperator, lockOperators, updateOperator } from "../src/platform/operators.js";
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
  const platform = async (token: string | null, method: string, path: string, body?: unknown, confirm?: string, from = "198.51.100.9"): Promise<Answer> =>
    parse(
      await t.app.request(`/v1/platform${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          "x-forwarded-for": from,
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

    // Making a customer managed is a named operator's, with a code: never the shared token's or a platform key's,
    // although both may change customers. Either may set a customer back to its state only.
    const other = await createTenant(t.sql, "Second customer");
    const key = (await createPlatformKey(t.sql, { name: "operations script", role: "operations", days: 30, createdBy: null })).key;
    for (const credential of [SHARED_TOKEN, key]) {
      const refused = await platform(credential, "PUT", `/tenants/${other}/management`, { management: "managed" });
      expect([refused.status, reasonOf(refused)]).toEqual([403, "operator_required"]);
    }
    const [still] = await t.sql<{ management: string }[]>`SELECT management FROM tenants WHERE id = ${other}`;
    expect(still!.management).toBe("status_only");
    expect((await setMode(ops, other, "managed")).body.management).toBe("managed");
    const byToken = await platform(SHARED_TOKEN, "PUT", `/tenants/${other}/management`, { management: "status_only" });
    expect([byToken.status, byToken.body.management]).toEqual([200, "status_only"]);
    expect((await platform(key, "PUT", `/tenants/${other}/management`, { management: "status_only" })).status).toBe(200);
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
    // Approved by the management agreement, never shown as the customer's own standing rule.
    expect(entered.body.grant).toMatchObject({ tenantId: customer.id, scope: "write", status: "active", approvedBy: "management", standing: false, decidedBy: null });
    expect(entered.body.grant.management).toMatchObject({ setBy: expect.stringMatching(/^Operator \d+$/), setAt: expect.any(String) });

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

  it("shows the customer it is managed, by whom and since when, labels each entry, e-mails its owners in its language, and keeps a revoke", async () => {
    const ops = await operator("operations");
    const support = await operator("support");
    const asker = await operator("support");
    const customer = await createTenant(t.sql, "Customer in Spanish");
    const own = await t.user("owner", "owner-es@customer.example.org", customer);
    const adm = await t.user("admin", "admin-es@customer.example.org", customer);
    await t.sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('ast_es', ${customer}, 'A', 'Hola')`;
    await t.sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, identity_secret, features, theme, default_locale) VALUES ('wgt_es', ${customer}, 'ast_es', 'W', 'x', '{}', '{}', 'es-ES')`;
    const subjects = () => t.mail.to(own.email).map((m) => m.subject);

    // Never managed, SUPPORT_ACCESS off: its page and history answer (never a 404), with support access not available.
    const never = await t.call(own.token, "GET", "/support");
    expect([never.status, never.body.available, never.body.management]).toEqual([200, false, { mode: "status_only", setBy: null, setAt: null, paused: null }]);
    // Nor the provider's people: they are shown only while support access reaches it.
    expect(never.body.operators).toEqual([]);
    expect((await t.call(own.token, "GET", "/support/grants")).body).toEqual({ items: [], nextCursor: null });

    // Managed: the page says so, who set it and when; the owners are told, in the organization's language.
    expect((await setMode(ops, customer, "managed")).status).toBe(200);
    const page = await t.call(own.token, "GET", "/support");
    expect(page.body).toMatchObject({ available: true, management: { mode: "managed", setBy: expect.stringMatching(/^Operator \d+$/), setAt: expect.any(String), paused: null } });
    expect(page.body.operators.map((o: { name: string }) => o.name)).toContain(`Operator ${n}`);
    const setting = { setBy: page.body.management.setBy as string, setAt: page.body.management.setAt as string };
    await vi.waitFor(() => expect(subjects().some((x) => x.includes("gestiona ahora la consola de Customer in Spanish"))).toBe(true));
    const told = t.mail.to(own.email).find((m) => m.subject.includes("gestiona ahora"))!;
    expect(told.text).toContain(setting.setBy);
    expect(t.mail.to(adm.email)).toEqual([]);

    // An entry: the grant names the management agreement it was approved under, in the history too.
    const first = await enter(support, customer);
    expect(first.body.grant).toMatchObject({ approvedBy: "management", standing: false, decidedBy: null, management: setting });
    expect((await t.call(own.token, "GET", "/support/grants")).body.items[0]).toMatchObject({ id: first.body.grant.id, approvedBy: "management", management: setting });
    // Changes approved by the management read no quality-test cases or runs: they hold visitors' words.
    expect(reasonOf(await t.call(first.body.token, "GET", "/evals/ev_1/cases"))).toBe("support_scope");
    expect(reasonOf(await t.call(first.body.token, "GET", "/eval-runs/run_1"))).toBe("support_scope");

    // A revoke holds: the operator cannot simply enter again; asking goes to the owners.
    expect((await t.call(own.token, "POST", `/support/${first.body.grant.id}/revoke`)).status).toBe(200);
    expect((await t.call(first.body.token, "GET", "/me")).status).toBe(401);
    expect(reasonOf(await enter(support, customer))).toBe("management_paused");
    const asked = await platform(asker.token, "POST", `/tenants/${customer}/support-grants`, { scope: "configuration", reason: REASON }, await code(asker));
    expect(asked.body).toMatchObject({ status: "requested", approvedBy: null, management: null });
    const paused = await t.call(own.token, "GET", "/support");
    expect(paused.body.management).toMatchObject({ mode: "managed", paused: { at: expect.any(String), by: own.email } });

    // Only an owner in person allows entries again, once; it is in the customer's audit log and the platform log.
    expect(reasonOf(await t.call(adm.token, "POST", "/support/management/allow"))).toBe("owner_in_person");
    const allowed = await t.call(own.token, "POST", "/support/management/allow");
    expect([allowed.status, allowed.body.paused]).toEqual([200, null]);
    expect(reasonOf(await t.call(own.token, "POST", "/support/management/allow"))).toBe("not_paused");
    expect(await auditCount(customer, "support.management-allow")).toBe(1);
    expect(await platformLogCount(customer, "support.management-allow")).toBe(1);
    const second = await enter(support, customer);
    expect(second.status).toBe(201);

    // Revoked again (an admin may revoke): the provider setting the mode again does not lift the pause, and the
    // owners' e-mail says first that entries stay stopped; only an owner lifts it.
    expect((await t.call(adm.token, "POST", `/support/${second.body.grant.id}/revoke`)).status).toBe(200);
    expect(reasonOf(await enter(support, customer))).toBe("management_paused");
    expect((await setMode(ops, customer, "status_only", false)).status).toBe(200);
    await vi.waitFor(() => expect(subjects().some((x) => x.includes("ya no gestiona la consola de Customer in Spanish"))).toBe(true));
    expect((await setMode(ops, customer, "managed")).status).toBe(200);
    await vi.waitFor(() => expect(subjects().filter((x) => x.includes("gestiona ahora la consola")).length).toBe(2));
    const resumed = t.mail.to(own.email).filter((m) => m.subject.includes("gestiona ahora")).at(-1)!;
    expect(resumed.text).toMatch(/^Por ahora, las entradas sin pedir permiso siguen detenidas: se revocó una entrada el \d{4}-\d\d-\d\d /);
    expect(told.text).not.toContain("siguen detenidas");
    expect((await t.call(own.token, "GET", "/support")).body.management).toMatchObject({ mode: "managed", paused: { at: expect.any(String), by: adm.email } });
    expect(reasonOf(await enter(support, customer))).toBe("management_paused");
    expect((await t.call(own.token, "POST", "/support/management/allow")).status).toBe(200);
    expect((await enter(support, customer)).status).toBe(201);

    // Back to its state only: not available, and the whole history stays readable.
    expect((await setMode(ops, customer, "status_only", false)).status).toBe(200);
    const after = await t.call(own.token, "GET", "/support");
    expect([after.status, after.body.available, after.body.management.mode, after.body.active, after.body.pending, after.body.operators]).toEqual([200, false, "status_only", [], [], []]);
    const history = await t.call(own.token, "GET", "/support/grants");
    expect(history.body.items.map((g: { status: string; approvedBy: string | null }) => [g.status, g.approvedBy])).toEqual([
      ["ended", "management"],
      ["revoked", "management"],
      ["ended", null],
      ["revoked", "management"],
    ]);
  });

  it("ends every entry of the management when an owner revokes one, of every operator, not only the one revoked", async () => {
    const ops = await operator("operations");
    const one = await operator("support");
    const two = await operator("support");
    const customer = await createTenant(t.sql, "Customer with two operators inside");
    const own = await t.user("owner", "owner-two@customer.example.org", customer);
    expect((await setMode(ops, customer, "managed")).status).toBe(200);
    const first = await enter(one, customer);
    const second = await enter(two, customer);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect((await t.call(second.body.token, "GET", "/me")).status).toBe(200);

    expect((await t.call(own.token, "POST", `/support/${first.body.grant.id}/revoke`)).status).toBe(200);
    // The other operator is out too: its session, its grant, and entering by that grant or afresh.
    expect((await t.call(second.body.token, "GET", "/me")).status).toBe(401);
    const [g] = await t.sql<{ status: string; end_reason: string }[]>`SELECT status, end_reason FROM support_grants WHERE id = ${second.body.grant.id}`;
    expect(g).toEqual({ status: "ended", end_reason: "management_paused" });
    expect(reasonOf(await platform(two.token, "POST", `/support-grants/${second.body.grant.id}/enter`, undefined, await code(two)))).toBe("not_active");
    expect(reasonOf(await enter(two, customer))).toBe("management_paused");
    // Named in the customer's audit log with the revoke.
    const [entry] = await t.sql<{ changes: { ended?: string[]; managementPaused?: boolean } }[]>`
      SELECT changes FROM audit_log WHERE tenant_id = ${customer} AND action = 'support.revoke' ORDER BY id DESC LIMIT 1`;
    expect(entry!.changes).toMatchObject({ managementPaused: true, ended: [second.body.grant.id] });
  });

  it("refuses an entry of the management while it is paused, by its grant and by its session, until an owner allows it", async () => {
    const ops = await operator("operations");
    const customer = await createTenant(t.sql, "Customer paused with an entry open");
    expect((await setMode(ops, customer, "managed")).status).toBe(200);
    const entered = await enter(ops, customer);
    const grantId = entered.body.grant.id as string;
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(200);
    // A pause with the entry still open (the revoke that pauses also ends it; this holds even if one were left).
    await t.sql`UPDATE tenants SET management_paused_at = now(), management_paused_by = 'an owner' WHERE id = ${customer}`;
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(401);
    expect(reasonOf(await platform(ops.token, "POST", `/support-grants/${grantId}/enter`, undefined, await code(ops)))).toBe("management_paused");
    await t.sql`UPDATE tenants SET management_paused_at = NULL, management_paused_by = NULL WHERE id = ${customer}`;
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(200);
    expect((await platform(ops.token, "POST", `/support-grants/${grantId}/enter`, undefined, await code(ops))).status).toBe(201);
  });

  it("takes the customer before the grant when revoking, as entering does, so the two never wait on each other", async () => {
    const ops = await operator("operations");
    const customer = await createTenant(t.sql, "Customer revoked while entered");
    const own = await t.user("owner", "owner-lock@customer.example.org", customer);
    expect((await setMode(ops, customer, "managed")).status).toBe(200);
    const grantId = (await enter(ops, customer)).body.grant.id as string;
    // An entry holds the customer (as managedGrant does, before the grant): the revoke waits for it, holding nothing.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let taken!: () => void;
    const holding = new Promise<void>((r) => (taken = r));
    const entry = t.sql.begin(async (tx) => {
      await tx`SELECT 1 FROM tenants WHERE id = ${customer} FOR NO KEY UPDATE`;
      taken();
      await held;
    });
    await holding;
    const revoking = t.call(own.token, "POST", `/support/${grantId}/revoke`);
    await vi.waitFor(async () => {
      const [w] = await t.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%tenants%' AND pid <> pg_backend_pid()`;
      expect(w!.n).toBeGreaterThan(0);
    });
    const grantFree = await t.sql`SELECT 1 FROM support_grants WHERE id = ${grantId} FOR UPDATE NOWAIT`.then(
      () => true,
      () => false,
    );
    release();
    await entry;
    expect((await revoking).status).toBe(200);
    expect(grantFree).toBe(true);
  });

  it("takes a revoke's grants in id order, as disabling an operator does, so neither holds a grant the other waits for", async () => {
    const ops = await operator("operations");
    const customer = await createTenant(t.sql, "Customer revoked while its operator is disabled");
    const own = await t.user("owner", "owner-order@customer.example.org", customer);
    expect((await setMode(ops, customer, "managed")).status).toBe(200);
    // Two entries of one operator (a write entry does not reuse a reading one): the revoke ends the higher id.
    const a = (await enter(ops, customer, "configuration")).body.grant.id as string;
    const b = (await enter(ops, customer, "write")).body.grant.id as string;
    expect(a).not.toBe(b);
    const [lo, hi] = [a, b].sort();
    // Disabling the operator takes their grants in id order (endOperatorSupport): holding the lower, it would wait for
    // the higher. The revoke waits for the lower too, holding neither.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let taken!: () => void;
    const holding = new Promise<void>((r) => (taken = r));
    const disabling = t.sql.begin(async (tx) => {
      await tx`SELECT 1 FROM support_grants WHERE id = ${lo!} FOR UPDATE`;
      taken();
      await held;
    });
    await holding;
    const revoking = t.call(own.token, "POST", `/support/${hi}/revoke`);
    await vi.waitFor(async () => {
      const [w] = await t.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%support_grants%' AND pid <> pg_backend_pid()`;
      expect(w!.n).toBeGreaterThan(0);
    });
    const higherFree = await t.sql`SELECT 1 FROM support_grants WHERE id = ${hi!} FOR UPDATE NOWAIT`.then(
      () => true,
      () => false,
    );
    release();
    await disabling;
    expect((await revoking).status).toBe(200);
    expect(higherFree).toBe(true);
    const ended = await t.sql<{ id: string; status: string }[]>`SELECT id, status FROM support_grants WHERE id IN ${t.sql([lo!, hi!])} ORDER BY id`;
    expect(ended.map((g) => g.status)).toEqual(["ended", "revoked"]);
  });

  it("ends a disabled operator's grants before their support sessions, as a revoke does, so the two never deadlock", async () => {
    const ops = await operator("operations");
    const customer = await createTenant(t.sql, "Customer revoked while its operator is disabled, entered");
    expect((await setMode(ops, customer, "managed")).status).toBe(200);
    const entered = await enter(ops, customer);
    const grantId = entered.body.grant.id as string;
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(200);
    // A revoke holds the customer and the grant, then closes the grant's support sessions (closeSessions).
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let taken!: () => void;
    const holding = new Promise<void>((r) => (taken = r));
    const revoking = t.sql.begin(async (tx) => {
      await tx`SELECT 1 FROM tenants WHERE id = ${customer} FOR NO KEY UPDATE`;
      await tx`SELECT 1 FROM support_grants WHERE id = ${grantId} FOR UPDATE`;
      taken();
      await held;
      await tx`DELETE FROM support_sessions WHERE grant_id = ${grantId}`;
    });
    await holding;
    // Disabling the operator meanwhile: it waits for the grant, holding none of its support sessions.
    const disabling = t.sql.begin(async (tx) => {
      await lockOperators(tx, platformId);
      return updateOperator(tx, platformId, ops.id, { disabled: true });
    });
    await vi.waitFor(async () => {
      const [w] = await t.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%support_grants%' AND pid <> pg_backend_pid()`;
      expect(w!.n).toBeGreaterThan(0);
    });
    release();
    // Without that order the revoke's delete waits for the sessions the disable took, and one of them is aborted.
    const [r, d] = await Promise.allSettled([revoking, disabling]);
    expect([r.status, d.status]).toEqual(["fulfilled", "fulfilled"]);
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(401);
    const [g] = await t.sql<{ status: string; end_reason: string }[]>`SELECT status, end_reason FROM support_grants WHERE id = ${grantId}`;
    expect(g).toEqual({ status: "ended", end_reason: "operator_disabled" });
  });

  it("ends a support session left unused for SUPPORT_IDLE_MINUTES, and no longer counts it as open; the grant stays", async () => {
    const ops = await operator("operations");
    const customer = await createTenant(t.sql, "Customer left open");
    const own = await t.user("owner", "owner-idle@customer.example.org", customer);
    expect((await setMode(ops, customer, "managed")).status).toBe(200);
    const entered = await enter(ops, customer);
    const grantId = entered.body.grant.id as string;
    const [opened] = await t.sql<{ idle_minutes: number }[]>`SELECT idle_minutes FROM support_sessions WHERE grant_id = ${grantId}`;
    expect(opened!.idle_minutes).toBe(30);
    const openNow = async () => (await t.call(own.token, "GET", "/support")).body.active.find((g: { id: string }) => g.id === grantId)?.openSessions;
    // Used within the limit: still open, and using it keeps it open.
    await t.sql`UPDATE support_sessions SET last_seen_at = now() - interval '29 minutes' WHERE grant_id = ${grantId}`;
    expect(await openNow()).toBe(1);
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(200);
    // Unused past it: refused, and the customer's page no longer counts it.
    await t.sql`UPDATE support_sessions SET last_seen_at = now() - interval '31 minutes' WHERE grant_id = ${grantId}`;
    expect(await openNow()).toBe(0);
    expect((await t.call(entered.body.token, "GET", "/me")).status).toBe(401);
    const again = await enter(ops, customer);
    expect([again.status, again.body.grant.id]).toEqual([201, grantId]);
    expect((await t.call(again.body.token, "GET", "/me")).status).toBe(200);
  });

  it("asks an operator for an authenticator app: a passkey alone cannot confirm entering a customer", async () => {
    const email = `mgmt-op-${++n}@provider.example.org`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name: `Operator ${n}`, role: "support" }));
    await t.sql`INSERT INTO console_passkeys (id, user_id, credential_id, public_key, rp_id, name) VALUES ('psk_mgmt', ${op.id}, 'cred-mgmt', '\\x00', 'console.example.com', 'key')`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
    const refused = await platform(token, "GET", "/tenants");
    expect([refused.status, reasonOf(refused), refused.body.error.details.factor]).toEqual([403, "second_factor_required", "totp"]);
    // With the app as well, the same person may use the platform.
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, newTotpSecret())}, totp_confirmed_at = now() WHERE id = ${op.id}`;
    expect((await platform(token, "GET", "/tenants")).status).toBe(200);
  });
  it("never lets a customer's own session or key reach a platform route, the new ones included", async () => {
    const ownerSession = owner.token;
    const routes = routeRegistry().filter((r) => r.path.startsWith("/v1/platform/"));
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual(expect.arrayContaining(["put /v1/platform/tenants/{id}/management", "post /v1/platform/tenants/{id}/enter"]));
    // Each request from its own address: the sweep is refused more often than one address may be (30 in 15 minutes).
    let n = 0;
    for (const r of routes) {
      // Each refused key counts as a failed credential of this address: more routes than the failure limit would be refused as 429.
      await t.sql`DELETE FROM rate_limits`;
      const path = r.path.replace("/v1/platform", "").replace(/\{[^}]+\}/g, t.tenantId);
      const body = r.method === "get" || r.method === "delete" ? undefined : {};
      const bySession = await platform(ownerSession, r.method.toUpperCase(), path, body, undefined, `198.18.7.${++n}`);
      expect([`${r.method} ${r.path}`, bySession.status, reasonOf(bySession)]).toEqual([`${r.method} ${r.path}`, 403, "platform_operator"]);
      const byKey = await platform(t.adminKey, r.method.toUpperCase(), path, body, undefined, `198.18.7.${++n}`);
      expect([`${r.method} ${r.path}`, byKey.status]).toEqual([`${r.method} ${r.path}`, 401]);
    }
    // Nothing changed for the customer.
    const [row] = await t.sql<{ management: string }[]>`SELECT management FROM tenants WHERE id = ${t.tenantId}`;
    expect(row!.management).toBe("managed");
  });
});

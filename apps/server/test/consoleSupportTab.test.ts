/**
 * An operator inside a customer's console from the new console (1.0.57), against Postgres (TEST_DATABASE_URL; the schema
 * is dropped and recreated). The customer's tab names its support session beside the operator's cookie, so the name can
 * be known to anybody: it is in the platform log, and could reach an address or a screenshot. What these tests hold is
 * that it opens nothing by itself, to anybody else, or once the support session or the operator's own is over.
 */
import type { SupportScope } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTenant } from "../src/db/store.js";
import { sha256 } from "../src/lib/crypto.js";
import { removeOperator, updateOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";
import { COOKIE_NAME, cookieClient, type Res, type Tab } from "./fixtures/consoleCookie.js";

const DB = process.env.TEST_DATABASE_URL;
const reasonOf = (r: { body: any }) => r.body?.error?.details?.reason ?? null;
const statusOf = (r: Res) => [r.status, reasonOf(r)];

for (const preview of ["true", "platform"] as const) {
  describe.skipIf(!DB)(`the support tab of the new console, CONSOLE_PREVIEW=${preview} (postgres)`, () => {
    let t: ConsoleApp;
    let c: ReturnType<typeof cookieClient>;
    let platformId: string;
    let n = 0;

    beforeAll(async () => {
      t = await consoleApp(DB!, { CONSOLE_PREVIEW: preview, PLATFORM_API: "on", SUPPORT_ACCESS: "true" });
      c = cookieClient(t);
      platformId = (await ensurePlatformOrganization(t.sql)).id;
    });
    afterAll(async () => {
      await t?.close();
    });

    type Operator = Awaited<ReturnType<typeof c.operator>> & { tab: Tab };
    const operator = async (role: Parameters<typeof c.operator>[1] = "operations"): Promise<Operator> => {
      const op = await c.operator(platformId, role);
      return { ...op, tab: await c.signIn(op) };
    };
    const platform = async (op: Operator, method: string, path: string, body?: unknown, confirmed = true) =>
      c.page(op.tab.cookie, method, `/v1/platform${path}`, {
        id: op.tab.id, body, h: confirmed && method !== "GET" ? { "x-m-ai-a-code": await c.freshCode(op.id, op.secret) } : {},
      });
    /** A customer the provider manages, so an operator enters in one step. */
    const customer = async (op: Operator) => {
      const id = await createTenant(t.sql, `Customer ${++n}`);
      expect((await platform(op, "PUT", `/tenants/${id}/management`, { management: "managed" })).status).toBe(200);
      return id;
    };
    const enter = (op: Operator, tenant: string, scope: SupportScope = "write") =>
      platform(op, "POST", `/tenants/${tenant}/enter`, { scope, reason: "Checking the assistant for the customer" });
    /** An operator inside a customer: their own tab, and the customer's (the same cookie, the support session's name). */
    const inside = async (role: Parameters<typeof c.operator>[1] = "operations") => {
      const op = await operator(role);
      const tenant = await customer(op);
      const r = await enter(op, tenant);
      expect(r.status).toBe(201);
      return { op, tenant, name: r.body.session as string, support: { cookie: op.tab.cookie, id: r.body.session } as Tab, grant: r.body.grant.id as string, entered: r };
    };

    it("enters without a token: the page gets the session's name, and works in the customer's console with it", async () => {
      const { op, tenant, name, support, entered } = await inside();
      expect(entered.body.token).toBeUndefined();
      expect(JSON.stringify(entered.body)).not.toContain("ga_sp_");
      expect(entered.headers.get("cache-control")).toBe("no-store");
      expect(name).toMatch(/^sps_[0-9A-Z]{26}$/);

      const me = await c.admin(support, "GET", "/me");
      expect([me.status, me.body.type, me.body.tenantId]).toEqual([200, "support", tenant]);
      expect((await c.admin(support, "GET", "/me/support-session")).body).toMatchObject({ operator: { id: op.id }, scope: "write" });
      expect((await c.admin(support, "GET", "/sources")).status).toBe(200);
      // The operator's own tab stays the operator's, in the provider's organization.
      const own = await c.admin(op.tab, "GET", "/me");
      expect([own.body.type, own.body.tenantId]).toEqual(["operator", platformId]);
    });

    it("an answer with its own cache rule (a visitor's attachment) is not stored either", async () => {
      const { support, tenant, grant } = await inside();
      // Conversations are read only with an owner's approval.
      await t.sql`UPDATE support_grants SET scope = 'conversations', instruction = ${t.sql.json({ by: "owner" })} WHERE id = ${grant}`;
      const [ast, wgt, cnv, att] = ["ast", "wgt", "cnv", "att"].map((p) => `${p}_cache${n}`) as [string, string, string, string];
      await t.sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES (${ast}, ${tenant}, 'A', 'Hi')`;
      await t.sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, identity_secret, features, theme) VALUES (${wgt}, ${tenant}, ${ast}, 'W', 'x', '{}', '{}')`;
      await t.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES (${cnv}, ${tenant}, ${ast}, ${wgt}, 'anon:x', 'anonymous')`;
      await t.sql`INSERT INTO attachments (id, tenant_id, conversation_id, media_type, size, data) VALUES (${att}, ${tenant}, ${cnv}, 'image/png', 1, '\\x00')`;
      const r = await c.admin(support, "GET", `/conversations/${cnv}/attachments/${att}`);
      expect([r.status, r.headers.get("content-type"), r.headers.get("cache-control")]).toEqual([200, "image/png", "no-store"]);
    });

    it("keeps the support session within its scope, and out of the operator's own account and session", async () => {
      const { support, op } = await inside();
      for (const [method, path, body] of [
        ["GET", "/keys"], ["GET", "/users-export"], ["GET", "/me/security"], ["DELETE", "/me/sessions"], ["POST", "/me/password", { current: "x", password: "y" }],
        ["POST", "/session/keep-alive"], ["POST", "/session/confirm", { method: "POST", path: "/v1/admin/keys", body: null, totp: "123456" }],
      ] as [string, string, unknown?][]) {
        const r = await c.admin(support, method, path, body);
        expect([path, r.status >= 400, r.status !== 401]).toEqual([path, true, true]);
      }
      expect((await c.admin(op.tab, "GET", "/me")).status).toBe(200);
    });

    it("the name alone opens nothing: without the cookie, as a token, or from another website", async () => {
      const { name, support, op } = await inside();
      const none = await c.page(null, "GET", "/v1/admin/me", { id: name });
      expect(none.status).toBe(401);
      for (const [authorization, status] of [[`Bearer ${name}`, 401], [name, 401], ["Bearer ", 400]] as const) {
        // The operator's cookie beside it changes nothing: with Authorization no cookie is read.
        for (const cookie of [null, support.cookie]) {
          const r = await c.page(cookie, "GET", "/v1/admin/me", { id: name, h: { authorization } });
          expect([authorization, r.status]).toEqual([authorization, status]);
        }
      }
      // In the address (its history, a referrer) it is not even read; and the cookie's checks come before the name.
      expect((await c.page(null, "GET", `/v1/admin/me?session=${name}`)).status).toBe(401);
      const asked: [string, Record<string, string | null>, unknown[]][] = [
        ["without the console header", { "x-m-ai-a-console": null }, [403, "console_header"]],
        ["from another site", { "sec-fetch-site": "cross-site" }, [403, "fetch_site"]],
        ["from another origin", { origin: "https://evil.example" }, [403, "origin"]],
        ["from a sandboxed page", { origin: "null" }, [403, "origin"]],
      ];
      for (const [how, h, expected] of asked) expect([how, statusOf(await c.page(support.cookie, "POST", "/v1/admin/logout", { id: name, h }))]).toEqual([how, expected]);
      // Nothing was ended by them.
      expect((await c.admin(support, "GET", "/me")).status).toBe(200);
      expect((await c.admin(op.tab, "GET", "/me")).status).toBe(200);
      // The token made for the row was never sent, and its name is no token.
      const [row] = await t.sql<{ token_hash: Buffer }[]>`SELECT token_hash FROM support_sessions WHERE id = ${name}`;
      expect(row!.token_hash.equals(sha256(name))).toBe(false);
    });

    it("the name opens nothing beside another operator's cookie, a customer's own, or the same operator's other sign-in", async () => {
      const { op, name, tenant } = await inside();
      const other = await operator();
      const ended = [401, "support_ended"];
      expect(statusOf(await c.admin({ cookie: other.tab.cookie, id: name }, "GET", "/me"))).toEqual(ended);
      // Another operator inside the same customer, on a session of their own there: still only on their own name.
      const theirs = await enter(other, tenant);
      expect(theirs.status).toBe(201);
      expect(statusOf(await c.admin({ cookie: other.tab.cookie, id: name }, "GET", "/sources"))).toEqual(ended);
      expect(statusOf(await c.admin({ cookie: op.tab.cookie, id: theirs.body.session }, "GET", "/sources"))).toEqual(ended);
      // The operator signed in on another computer: that browser never opened this customer.
      const elsewhere = await c.signIn(op);
      expect(statusOf(await c.admin({ cookie: elsewhere.cookie, id: name }, "GET", "/me"))).toEqual(ended);
      if (preview === "true") {
        // A customer's own person, and an admin key's session.
        const owner = await c.person("owner");
        for (const tab of [await c.handedOver(owner.bearer), await c.keyTab()]) expect(statusOf(await c.admin({ cookie: tab.cookie, id: name }, "GET", "/me"))).toEqual(ended);
      }
      // A name nobody has, of the right and of a wrong shape: the same answer, so trying names says nothing.
      expect(statusOf(await c.admin({ cookie: other.tab.cookie, id: "sps_01ARZ3NDEKTSV4RRFFQ69G5FAV" }, "GET", "/me"))).toEqual(ended);
      expect(statusOf(await c.admin({ cookie: other.tab.cookie, id: "sps_' OR true --" }, "GET", "/me"))).toEqual(ended);
      expect((await c.admin({ cookie: op.tab.cookie, id: name }, "GET", "/me")).status).toBe(200);
    });

    it("each name opens its own customer only", async () => {
      const { op, tenant, support } = await inside();
      const second = await customer(op);
      const r = await enter(op, second);
      const there: Tab = { cookie: op.tab.cookie, id: r.body.session };
      const made = await c.admin(there, "POST", "/assistants", { name: "Second customer's assistant" });
      expect(made.status).toBe(201);
      expect((await c.admin(support, "GET", "/me")).body.tenantId).toBe(tenant);
      expect((await c.admin(there, "GET", "/me")).body.tenantId).toBe(second);
      expect((await c.admin(support, "GET", `/assistants/${made.body.id}`)).status).toBe(404);
      expect((await c.admin(support, "GET", "/assistants")).body.assistants?.map((a: { id: string }) => a.id) ?? []).not.toContain(made.body.id);
    });

    it("a support session that expired, went unused or was ended from elsewhere refuses its open tab, and nothing else", async () => {
      const ways: [string, (x: Awaited<ReturnType<typeof inside>>) => Promise<unknown>][] = [
        ["expired", (x) => t.sql`UPDATE support_sessions SET expires_at = now() - interval '1 second' WHERE id = ${x.name}`],
        ["unused", (x) => t.sql`UPDATE support_sessions SET last_seen_at = now() - interval '1 day' WHERE id = ${x.name}`],
        ["the grant over", (x) => t.sql`UPDATE support_grants SET expires_at = now() - interval '1 second' WHERE id = ${x.grant}`],
        ["ended by the operator on the customer's page", async (x) => expect((await platform(x.op, "POST", `/support-grants/${x.grant}/end`)).status).toBe(200)],
        ["the customer no longer managed", async (x) => expect((await platform(x.op, "PUT", `/tenants/${x.tenant}/management`, { management: "status_only" })).status).toBe(200)],
        ["the customer suspended", (x) => t.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${x.tenant}`],
        ["refused by the customer's rule", (x) => t.sql`INSERT INTO support_policies (tenant_id, mode) VALUES (${x.tenant}, 'off') ON CONFLICT (tenant_id) DO UPDATE SET mode = 'off'`],
      ];
      for (const [how, end] of ways) {
        const x = await inside();
        expect((await c.admin(x.support, "GET", "/me")).status, how).toBe(200);
        await end(x);
        const r = await c.admin(x.support, "GET", "/me");
        expect([how, ...statusOf(r)]).toEqual([how, 401, "support_ended"]);
        // The answer never touches the cookie: the operator's own tab goes on.
        expect(r.headers.get("set-cookie"), how).toBeNull();
        expect((await c.admin(x.op.tab, "GET", "/me")).status, how).toBe(200);
      }
    });

    it("the operator signing out, or losing their own session, ends the customer's tab at once", async () => {
      const ways: [string, (x: Awaited<ReturnType<typeof inside>>) => Promise<unknown>][] = [
        ["signed out in the other tab", async (x) => expect((await c.admin(x.op.tab, "POST", "/logout")).status).toBe(204)],
        ["another operator signed in there", async (x) => c.signIn(await c.operator(platformId), x.op.tab.cookie)],
        ["own session expired", (x) => t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${x.op.id}`],
        ["own session unused", (x) => t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '61 minutes' WHERE user_id = ${x.op.id}`],
        ["disabled", (x) => t.sql.begin((tx) => updateOperator(tx, platformId, x.op.id, { disabled: true }))],
        ["disabled in the database alone", (x) => t.sql`UPDATE console_users SET disabled = true WHERE id = ${x.op.id}`],
        ["another role, without support", (x) => t.sql.begin((tx) => updateOperator(tx, platformId, x.op.id, { role: "viewer" }))],
        ["removed", (x) => t.sql.begin((tx) => removeOperator(tx, platformId, x.op.id))],
      ];
      for (const [how, end] of ways) {
        const x = await inside();
        await end(x);
        const r = await c.admin(x.support, "GET", "/sources");
        expect([how, r.status, ["session_ended", "support_ended"].includes(reasonOf(r))]).toEqual([how, 401, true]);
        expect(r.headers.get("set-cookie"), how).toBeNull();
      }
    });

    it("the same operator signing in again in this browser: the customer's tab goes on, with the new cookie alone", async () => {
      const x = await inside();
      const elsewhere = await c.signIn(x.op);
      const again = await c.signIn(x.op, x.op.tab.cookie);
      const me = await c.admin({ cookie: again.cookie, id: x.name }, "GET", "/me");
      expect([me.status, me.body.type, me.body.tenantId]).toEqual([200, "support", x.tenant]);
      expect((await c.admin({ cookie: again.cookie, id: x.name }, "POST", "/assistants", { name: "Typed before" })).status).toBe(201);
      // The cookie of before is over, for the operator's page and for the customer's.
      expect((await c.admin(x.op.tab, "GET", "/me")).status).toBe(401);
      expect((await c.admin(x.support, "GET", "/me")).status).toBe(401);
      // Another browser of theirs still opens nothing of it, and signing out ends it as ever.
      expect(statusOf(await c.admin({ cookie: elsewhere.cookie, id: x.name }, "GET", "/me"))).toEqual([401, "support_ended"]);
      expect((await c.admin(again, "POST", "/logout")).status).toBe(204);
      expect(await t.sql`SELECT 1 FROM support_sessions WHERE id = ${x.name}`).toHaveLength(0);
    });

    it("a customer's console being opened while the operator signs in again: the sign-in waits for it, and it moves too", async () => {
      const x = await inside();
      const OPENING = "sps_01ARZ3NDEKTSV4RRFFQ69G5FAV";
      let go = () => {};
      const gate = new Promise<void>((r) => (go = r));
      let inserted = () => {};
      const isIn = new Promise<void>((r) => (inserted = r));
      const opening = t.sql.begin(async (tx) => {
        await tx`INSERT INTO support_sessions (id, token_hash, grant_id, tenant_id, operator_id, operator_session, expires_at, idle_minutes, ip, user_agent)
          SELECT ${OPENING}, decode(md5(random()::text) || md5(random()::text), 'hex'), grant_id, tenant_id, operator_id, operator_session, expires_at, idle_minutes, ip, user_agent
          FROM support_sessions WHERE id = ${x.name}`;
        inserted();
        await gate;
      });
      await isIn;
      const signingIn = c.signIn(x.op, x.op.tab.cookie);
      const first = await Promise.race([signingIn.then(() => "signed in"), new Promise((r) => setTimeout(r, 1000, "waits"))]);
      go();
      await opening;
      const again = await signingIn;
      const seen = [first];
      for (const id of [x.name, OPENING]) seen.push((await c.admin({ cookie: again.cookie, id }, "GET", "/me")).status);
      expect(seen).toEqual(["waits", 200, 200]);
    });

    it("the new sign-in keeps what is its own: its factor and its end, and the customer's tab ends no later", async () => {
      const x = await inside();
      const of = async (id: string) => (await t.sql<{ factor: string | null; method: string; expires_at: Date }[]>`SELECT factor, method, expires_at FROM console_sessions WHERE public_id = ${id}`)[0]!;
      const support = async () => (await t.sql<{ expires_at: Date }[]>`SELECT expires_at FROM support_sessions WHERE id = ${x.name}`)[0]!.expires_at;
      const until = await support();
      // The session of before claims more than the new one: longer, by another way, with another factor.
      await t.sql`UPDATE console_sessions SET expires_at = now() + interval '30 days', method = 'sso', factor = 'passkey' WHERE public_id = ${x.op.tab.id}`;
      const again = await c.signIn(x.op, x.op.tab.cookie);
      const now = await of(again.id);
      expect([now.method, now.factor]).toEqual(["password", "totp"]);
      expect(now.expires_at.getTime()).toBeLessThan(Date.now() + 25 * 3_600_000);
      expect(await support()).toEqual(until);
      // A support session that would outlast the new one ends with it.
      await t.sql`UPDATE support_sessions SET expires_at = now() + interval '30 days' WHERE id = ${x.name}`;
      const third = await c.signIn(x.op, again.cookie);
      expect(await support()).toEqual((await of(third.id)).expires_at);
    });

    it("a session that was over already, somebody else's, or a cookie never seen leaves the new one nothing", async () => {
      const ways: [string, (x: Awaited<ReturnType<typeof inside>>) => Promise<Tab>][] = [
        ["expired", async (x) => (await t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE public_id = ${x.op.tab.id}`, c.signIn(x.op, x.op.tab.cookie))],
        ["unused too long", async (x) => (await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '61 minutes' WHERE public_id = ${x.op.tab.id}`, c.signIn(x.op, x.op.tab.cookie))],
        ["another operator's", async (x) => c.signIn(await c.operator(platformId), x.op.tab.cookie)],
      ];
      for (const [how, signIn] of ways) {
        const x = await inside();
        const now = await signIn(x);
        expect([how, ...statusOf(await c.admin({ cookie: now.cookie, id: x.name }, "GET", "/me"))]).toEqual([how, 401, "support_ended"]);
        expect(await t.sql`SELECT 1 FROM support_sessions WHERE id = ${x.name}`, how).toHaveLength(0);
      }
      // Without the cookie the sign-in cannot know of the tab: it stays with the session it was opened from.
      const x = await inside();
      const other = await c.signIn(x.op, "ga_cc_nobody-has-this-one");
      expect(statusOf(await c.admin({ cookie: other.cookie, id: x.name }, "GET", "/me"))).toEqual([401, "support_ended"]);
      expect((await c.admin(x.support, "GET", "/me")).status).toBe(200);
    });

    it("leaving the customer ends the support session alone, and leaves the operator's cookie", async () => {
      const x = await inside();
      const out = await c.admin(x.support, "POST", "/logout");
      expect([out.status, out.headers.get("set-cookie")]).toEqual([204, null]);
      expect(statusOf(await c.admin(x.support, "GET", "/me"))).toEqual([401, "support_ended"]);
      expect((await c.admin(x.op.tab, "GET", "/me")).status).toBe(200);
      expect((await platform(x.op, "GET", "/tenants")).status).toBe(200);
      // A late leaving (the tab closed, its request on the way) ends nothing else.
      expect((await c.admin(x.support, "POST", "/logout")).status).toBe(401);
      expect((await c.admin(x.op.tab, "GET", "/me")).status).toBe(200);
    });

    it("a support session's name is nobody on the provider's API", async () => {
      const x = await inside();
      const r = await c.page(x.support.cookie, "GET", "/v1/platform/tenants", { id: x.name });
      expect(statusOf(r)).toEqual([409, "session_changed"]);
      const enterAgain = await c.page(x.support.cookie, "POST", `/v1/platform/tenants/${x.tenant}/enter`, {
        id: x.name, body: { scope: "write", reason: "From inside the customer" }, h: { "x-m-ai-a-code": await c.freshCode(x.op.id, x.op.secret) },
      });
      expect(statusOf(enterAgain)).toEqual([409, "session_changed"]);
    });

    it("entering takes a code of the operator's app, once, whatever the tab has", async () => {
      const op = await operator();
      const tenant = await customer(op);
      const call = (h: Record<string, string>) => c.page(op.tab.cookie, "POST", `/v1/platform/tenants/${tenant}/enter`, { id: op.tab.id, body: { scope: "write", reason: "Checking the assistant" }, h });
      expect(statusOf(await call({}))).toEqual([403, "confirm_required"]);
      const wrong = await call({ "x-m-ai-a-code": "000000" });
      expect(wrong.status).toBeGreaterThanOrEqual(400);
      expect(wrong.status).not.toBe(401);
      expect((await call({ "x-m-ai-a-code": "" })).status).toBe(403);
      const code = await c.freshCode(op.id, op.secret);
      expect((await call({ "x-m-ai-a-code": code })).status).toBe(201);
      expect((await call({ "x-m-ai-a-code": code })).status).not.toBe(201);
    });

    it("the classic way in is as before: a token in Authorization, and the session's name beside it", async () => {
      const op = await c.operator(platformId);
      const step = (await t.auth("/auth/password", { email: op.email, password: "a quiet bookshelf in the corner" }, { ip: c.ip() })).body;
      const done = (await t.auth("/auth/second-factor", { pending: step.pending, code: await c.freshCode(op.id, op.secret) }, { ip: c.ip() })).body;
      const bearer = { authorization: `Bearer ${done.token}`, "content-type": "application/json" };
      const call = async (method: string, path: string, body: unknown) =>
        t.app.request(`/v1/platform${path}`, { method, headers: { ...bearer, "x-m-ai-a-code": await c.freshCode(op.id, op.secret) }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: (await r.json()) as any }));
      const tenant = await createTenant(t.sql, `Customer ${++n}`);
      expect((await call("PUT", `/tenants/${tenant}/management`, { management: "managed" })).status).toBe(200);
      const r = await call("POST", `/tenants/${tenant}/enter`, { scope: "write", reason: "Checking the assistant" });
      expect(r.body.token).toMatch(/^ga_sp_/);
      expect(r.body.session).toMatch(/^sps_/);
      const me = await t.app.request("/v1/admin/me", { headers: { authorization: `Bearer ${r.body.token}` } });
      expect(((await me.json()) as any).type).toBe("support");
      // That session was opened from a bearer session: beside the same operator's cookie its name opens nothing.
      const tab = await c.signIn(op);
      expect(statusOf(await c.admin({ cookie: tab.cookie, id: r.body.session }, "GET", "/me"))).toEqual([401, "support_ended"]);
      // Both sent: Authorization alone counts, as on every other call.
      const both = await t.app.request("/v1/admin/me", { headers: { authorization: `Bearer ${r.body.token}`, cookie: `${COOKIE_NAME}=${tab.cookie}`, "x-m-ai-a-session": tab.id, "x-m-ai-a-console": "1" } });
      expect(((await both.json()) as any).type).toBe("support");
    });
  });
}

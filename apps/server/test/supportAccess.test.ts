/**
 * Support access on a real database (TEST_DATABASE_URL; the schema is dropped and recreated): an operator asks, an
 * owner decides, the operator enters, reads within the scope and leaves; every way a grant or its session ends; what
 * the customer's people and the operators can never reach (design §5.6); the logs and e-mails; races.
 */
import { SUPPORT_SESSION_PREFIX, type PlatformRole, type SupportScope } from "@m-ai-a/protocol";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createSource, createTenant } from "../src/db/store.js";
import { routeRegistry } from "../src/http/define.js";
import { pushKeys } from "../src/inbox/alerts.js";
import { encrypt } from "../src/lib/crypto.js";
import { createPlatformKey } from "../src/platform/keys.js";
import { createOperator, removeOperator, updateOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { requestAllowed } from "../src/support/scopes.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const SHARED_TOKEN = "platform-token-0123456789abcdefghijklmnop";

type Answer = { status: number; body: any; headers: Headers };
interface Operator {
  id: string;
  name: string;
  email: string;
  token: string;
  secret: string;
}
const reasonOf = (r: Answer) => r.body?.error?.details?.reason ?? null;

describe.skipIf(!DB)("support access (postgres)", () => {
  let t: ConsoleApp;
  let platformId: string;
  let owner: { id: string; email: string; token: string };
  let admin: { id: string; email: string; token: string };
  let viewer: { id: string; email: string; token: string };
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

  /** An operator of the provider, with an authenticator app and a session in Authorization. */
  const operator = async (role: PlatformRole = "support"): Promise<Operator> => {
    const i = ++n;
    const email = `op-${i}@provider.example.org`;
    const name = `Operator ${i}`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name, role }));
    const secret = newTotpSecret();
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${op.id}`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
    return { id: op.id, name, email, token, secret };
  };
  /** A current code of the operator's app (codes are taken once per step: the step taken last is forgotten first). */
  const code = async (op: Operator) => {
    await t.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
    return new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(op.secret) }).generate();
  };
  const platform = async (token: string, method: string, path: string, body?: unknown, confirm?: string): Promise<Answer> =>
    parse(
      await t.app.request(`/v1/platform${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          "x-forwarded-for": "198.51.100.7",
          ...(confirm ? { "x-m-ai-a-code": confirm } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    );

  const REASON = "The assistant gives last year's opening hours";
  const ask = async (op: Operator, body: Record<string, unknown> = {}, tenantId = t.tenantId) =>
    platform(op.token, "POST", `/tenants/${tenantId}/support-grants`, { reason: REASON, ticket: "T-100", ...body }, await code(op));
  const enter = async (op: Operator, grantId: string) => platform(op.token, "POST", `/support-grants/${grantId}/enter`, undefined, await code(op));
  /** A grant asked, approved by the owner and entered: the support session's token. */
  const session = async (op: Operator, scope: SupportScope = "configuration") => {
    const asked = await ask(op, { scope });
    expect(asked.status).toBe(201);
    const ok = await t.call(owner.token, "POST", `/support/${asked.body.id}/approve`, { scope });
    expect(ok.status).toBe(200);
    const entered = await enter(op, asked.body.id);
    expect(entered.status).toBe(201);
    return { grantId: asked.body.id as string, token: entered.body.token as string };
  };

  beforeAll(async () => {
    // With the cookie's routes on too, so the walk below meets every admin route behind authentication.
    t = await consoleApp(DB!, { SUPPORT_ACCESS: "true", PLATFORM_API: "on", CONSOLE_PREVIEW: "true", PLATFORM_ADMIN_TOKEN: SHARED_TOKEN });
    platformId = (await ensurePlatformOrganization(t.sql)).id;
    owner = await t.user("owner");
    admin = await t.user("admin");
    viewer = await t.user("viewer");
  });
  afterAll(async () => {
    await t?.close();
  });

  it("asks with the operator's code, mails the owners, and shows the request on the customer's page", async () => {
    const op = await operator();
    const noCode = await platform(op.token, "POST", `/tenants/${t.tenantId}/support-grants`, { reason: REASON });
    expect([noCode.status, reasonOf(noCode)]).toEqual([403, "confirm_required"]);

    const r = await ask(op);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: "requested", scope: "configuration", sites: null, hours: 24, operator: { id: op.id, name: op.name }, reason: REASON, ticket: "T-100" });
    await vi.waitFor(() => expect(t.mail.to(owner.email).some((m) => m.text.includes(op.name))).toBe(true));
    expect(t.mail.to(admin.email)).toEqual([]);

    const page = await t.call(owner.token, "GET", "/support");
    expect(page.status).toBe(200);
    expect(page.body.pending.map((g: { id: string }) => g.id)).toContain(r.body.id);
    expect(page.body.policy.mode).toBe("owner_approves");
    expect(page.body.operators).toContainEqual({ name: op.name, role: "support" });
    expect((await t.call(admin.token, "GET", "/support")).status).toBe(200);
    expect((await t.call(viewer.token, "GET", "/support")).status).toBe(403);

    // A second request of the same operator waits for the first.
    expect(reasonOf(await ask(op))).toBe("support_pending");
    // Both logs say who asked.
    const [mine] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${t.tenantId} AND action = 'support.request' AND target_id = ${r.body.id} AND actor_type = 'operator'`;
    const [copy] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${platformId} AND about_tenant_id = ${t.tenantId} AND action = 'support.request' AND target_id = ${r.body.id}`;
    expect([mine!.n, copy!.n]).toEqual([1, 1]);
  });

  it("lets only an owner in person decide, never an admin or a key", async () => {
    const op = await operator();
    const r = await ask(op);
    for (const token of [admin.token, t.adminKey]) {
      const refused = await t.call(token, "POST", `/support/${r.body.id}/approve`, {});
      expect([refused.status, reasonOf(refused)]).toEqual([403, "owner_in_person"]);
      expect(reasonOf(await t.call(token, "POST", `/support/${r.body.id}/deny`))).toBe("owner_in_person");
      expect(reasonOf(await t.call(token, "PATCH", "/support", { mode: "off" }))).toBe("owner_in_person");
    }
    const denied = await t.call(owner.token, "POST", `/support/${r.body.id}/deny`);
    expect(denied.body).toMatchObject({ status: "denied", decidedBy: { id: owner.id } });
    expect(reasonOf(await enter(op, r.body.id))).toBe("not_active");
  });

  it("approves narrower, never wider; conversations and changes need the scope named", async () => {
    const op = await operator();
    const r = await ask(op, { scope: "conversations" });
    const approve = (body: unknown) => t.call(owner.token, "POST", `/support/${r.body.id}/approve`, body);
    expect(reasonOf(await approve({}))).toBe("scope_confirm");
    expect(reasonOf(await approve({ scope: "write" }))).toBe("scope_wider");
    expect(reasonOf(await approve({ scope: "conversations", hours: 25 }))).toBe("hours_more");
    const ok = await approve({ scope: "configuration", hours: 2 });
    expect(ok.body).toMatchObject({ status: "active", scope: "configuration", hours: 2, requested: { scope: "conversations", hours: 24 }, approvedBy: "owner", standing: false, decidedBy: { id: owner.id } });
    expect(reasonOf(await approve({}))).toBe("nothing_pending");
    // A grant for changes covers the whole organization.
    expect((await ask(await operator(), { scope: "write", sites: ["wgt_x"] })).status).toBe(400);
  });

  it("enters with the operator's own grant only, reads within the scope, masks addresses and records every read", async () => {
    const op = await operator();
    const other = await operator();
    const asked = await ask(op);
    await t.call(owner.token, "POST", `/support/${asked.body.id}/approve`, {});
    expect((await enter(other, asked.body.id)).status).toBe(404);
    const entered = await enter(op, asked.body.id);
    expect(entered.status).toBe(201);
    const sp = entered.body.token as string;
    expect(sp.startsWith(SUPPORT_SESSION_PREFIX)).toBe(true);
    await vi.waitFor(() => expect(t.mail.to(owner.email).filter((m) => m.text.includes(op.name)).length).toBeGreaterThanOrEqual(2));

    expect((await t.call(sp, "GET", "/assistants")).status).toBe(200);
    const me = await t.call(sp, "GET", "/me");
    expect(me.body).toMatchObject({ type: "support", tenantId: t.tenantId });
    const info = await t.call(sp, "GET", "/me/support-session");
    expect(info.body).toMatchObject({ grantId: asked.body.id, scope: "configuration", operator: { name: op.name } });
    for (const [method, path] of [["GET", "/conversations"], ["GET", "/keys"], ["GET", "/support"], ["POST", "/assistants"], ["POST", `/support/${asked.body.id}/approve`], ["PATCH", "/support"]] as const) {
      const r = await t.call(sp, method, path, method === "GET" ? undefined : {});
      expect([`${method} ${path}`, r.status, reasonOf(r)]).toEqual([`${method} ${path}`, 403, "support_scope"]);
    }

    const people = await t.call(sp, "GET", "/users");
    expect(people.status).toBe(200);
    const text = JSON.stringify(people.body);
    for (const u of [owner, admin, viewer]) expect(text).not.toContain(u.email);
    expect(text).toContain("•••@acme.example");
    // Whether people have alerts on is for the organization's own administrators (1.0.56).
    await pushKeys({ sql: t.sql, cfg: t.s.cfg, key: t.s.secretsKey, log: t.s.log }, { make: true });
    await t.sql`UPDATE console_users SET last_login_at = now() WHERE id = ${owner.id}`;
    const told = async (token: string) => [
      (await t.call(token, "GET", "/users")).body.some((u: object) => "alertsOn" in u),
      "nobodyAlerted" in (await t.call(token, "GET", "/overview?days=7&tz=UTC")).body.attention,
    ];
    expect([await told(owner.token), await told(sp)]).toEqual([[true, true], [false, false]]);
    const log = await t.call(sp, "GET", "/audit-log");
    expect(JSON.stringify(log.body)).not.toContain(owner.email);

    const reads = await t.sql<{ action: string; support_grant_id: string }[]>`
      SELECT action, support_grant_id FROM audit_log WHERE tenant_id = ${t.tenantId} AND actor_type = 'support' AND actor_id = ${op.id} ORDER BY id`;
    expect(reads.filter((e) => e.action === "support.read").length).toBeGreaterThanOrEqual(5);
    expect(reads.every((e) => e.support_grant_id === asked.body.id)).toBe(true);
    const [copies] = await t.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
      WHERE tenant_id = ${platformId} AND about_tenant_id = ${t.tenantId} AND actor_type = 'support' AND actor_id = ${op.id} AND action = 'support.read'`;
    expect(copies!.n).toBe(reads.filter((e) => e.action === "support.read").length);

    // The support token opens nothing but the customer's /v1/admin.
    expect((await platform(sp, "GET", "/support-grants")).status).toBe(401);
    const mcp = await t.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${sp}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(mcp.status).toBe(401);

    // Leaving ends the session, not the grant, nor the operator's own session.
    expect((await t.call(sp, "POST", "/logout")).status).toBe(204);
    expect((await t.call(sp, "GET", "/assistants")).status).toBe(401);
    expect((await platform(op.token, "GET", `/support-grants/${asked.body.id}`)).body.status).toBe("active");
    const again = await enter(op, asked.body.id);
    expect(again.status).toBe(201);
    const [left] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${t.tenantId} AND action = 'support.leave' AND support_grant_id = ${asked.body.id}`;
    const [leftCopy] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${platformId} AND action = 'support.leave' AND support_grant_id = ${asked.body.id}`;
    expect([left!.n, leftCopy!.n]).toEqual([1, 1]);
  });

  it("a grant limited to some sites sees those sites only, and neither the people nor the audit log", async () => {
    const a = await t.admin("POST", "/assistants", { name: "Assistente del Comune" });
    expect([a.status, a.body?.error ?? null]).toEqual([201, null]);
    const sites: string[] = [];
    for (const name of ["Sito", "Sportello"]) {
      const w = await t.admin("POST", "/widgets", { assistantId: a.body.id, name, allowedOrigins: ["https://www.example.org"] });
      expect([w.status, w.body?.error ?? null]).toEqual([201, null]);
      sites.push(w.body.widget.id);
    }
    const op = await operator();
    const asked = await ask(op, { scope: "conversations", sites: [sites[0]] });
    expect(asked.body.sites).toEqual([sites[0]]);
    expect(reasonOf(await t.call(owner.token, "POST", `/support/${asked.body.id}/approve`, { scope: "conversations", sites }))).toBe("sites_wider");
    expect((await t.call(owner.token, "POST", `/support/${asked.body.id}/approve`, { scope: "conversations" })).status).toBe(200);
    const sp = (await enter(op, asked.body.id)).body.token as string;
    expect((await t.call(sp, "GET", `/widgets/${sites[0]}`)).status).toBe(200);
    expect((await t.call(sp, "GET", `/widgets/${sites[1]}`)).status).toBe(404);
    expect((await t.call(sp, "GET", "/users")).status).toBe(403);
    expect((await t.call(sp, "GET", "/audit-log")).status).toBe(403);
    expect((await t.call(sp, "GET", "/me")).body.widgetScope).toEqual([sites[0]]);
  });

  it("revoking ends an open session at its next request (admins may revoke)", async () => {
    const op = await operator();
    const { grantId, token } = await session(op);
    expect((await t.call(token, "GET", "/assistants")).status).toBe(200);
    const revoked = await t.call(admin.token, "POST", `/support/${grantId}/revoke`);
    expect(revoked.body).toMatchObject({ status: "revoked", endedBy: { kind: "owner", id: admin.id } });
    expect((await t.call(token, "GET", "/assistants")).status).toBe(401);
    expect(reasonOf(await enter(op, grantId))).toBe("not_active");
    const [copy] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${platformId} AND action = 'support.revoke' AND target_id = ${grantId}`;
    expect(copy!.n).toBe(1);
  });

  it("ends with the operator's own session, and when the operator ends the grant", async () => {
    const op = await operator();
    const first = await session(op);
    await t.sql`DELETE FROM console_sessions WHERE user_id = ${op.id}`;
    expect((await t.call(first.token, "GET", "/assistants")).status).toBe(401);

    const op2 = await operator();
    const second = await session(op2);
    const ended = await platform(op2.token, "POST", `/support-grants/${second.grantId}/end`);
    expect(ended.body).toMatchObject({ status: "ended", endReason: "finished" });
    expect((await t.call(second.token, "GET", "/assistants")).status).toBe(401);
  });

  it("an operator disabled, removed or moved to a role without support access loses every grant and session", async () => {
    for (const change of ["role", "disabled", "removed"] as const) {
      const op = await operator();
      const { grantId, token } = await session(op);
      await t.sql.begin(async (tx) => {
        if (change === "role") await updateOperator(tx, platformId, op.id, { role: "billing" });
        if (change === "disabled") await updateOperator(tx, platformId, op.id, { disabled: true });
        if (change === "removed") await removeOperator(tx, platformId, op.id);
      });
      expect((await t.call(token, "GET", "/assistants")).status).toBe(401);
      const [g] = await t.sql<{ status: string; end_reason: string }[]>`SELECT status, end_reason FROM support_grants WHERE id = ${grantId}`;
      expect(g).toEqual({ status: "ended", end_reason: `operator_${change}` });
      const [entry] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${t.tenantId} AND action = 'support.end' AND target_id = ${grantId} AND actor_type = 'system'`;
      expect(entry!.n).toBe(1);
    }
  });

  it("changes in the write scope reach knowledge, never a source that carries request headers or a widget", async () => {
    const op = await operator();
    const { grantId, token } = await session(op, "write");
    const api = await createSource(t.sql, t.tenantId, { name: "Opening hours API", type: "api", url: "https://api.example.org/hours", access: ["public"], maxPages: 10 });
    const created = await t.call(token, "POST", "/sources", { name: "Answers", type: "answers", access: ["public"] });
    expect(created.status).toBe(201);
    expect(reasonOf(await t.call(token, "PATCH", `/sources/${created.body.id}`, { name: "Verified answers" }))).toBeNull();
    expect(reasonOf(await t.call(token, "POST", "/sources", { name: "Feed", type: "api", url: "https://api.example.org/feed", access: ["public"] }))).toBe("support_source_type");
    expect(reasonOf(await t.call(token, "PATCH", `/sources/${api.id}`, { name: "Renamed" }))).toBe("support_source_type");
    expect(reasonOf(await t.call(token, "POST", "/widgets", { name: "Site" }))).toBe("support_scope");
    // The change is in the customer's log under the support actor with the grant, and copied to the platform log.
    const [change] = await t.sql<{ actor_type: string; support_grant_id: string }[]>`
      SELECT actor_type, support_grant_id FROM audit_log WHERE tenant_id = ${t.tenantId} AND action = 'sources.create' AND target_id = ${created.body.id}`;
    expect(change).toEqual({ actor_type: "support", support_grant_id: grantId });
    await vi.waitFor(async () => {
      const [copy] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${platformId} AND action = 'sources.create' AND support_grant_id = ${grantId}`;
      expect(copy!.n).toBe(1);
    });
  });

  it("a page of a source: reads, changes and names only the sources one may open, for support, a person of some sites and an owner", async () => {
    const at = "https://www.example.org/orari";
    const source = async (name: string, access: string[]) => {
      const src = await t.admin("POST", "/sources", { name, type: "manual", access });
      const doc = await t.admin("PUT", `/sources/${src.body.id}/documents`, { externalId: at, url: at, title: "Orari", content: `Gli orari degli uffici, come li dice ${name}.` });
      expect([src.status, doc.status]).toEqual([201, 200]);
      const answers = await t.admin("POST", "/sources", { name: `Risposte di ${name}`, type: "answers", access });
      expect((await t.admin("PUT", `/sources/${answers.body.id}/answers`, { question: `Quando apre ${name}?`, answer: `Gli orari sono [qui](${at}).` })).status).toBe(200);
      return { id: src.body.id as string, doc: doc.body.id as string };
    };
    const [open, twin, staff] = [await source("Sito", ["public"]), await source("Mappa", ["public"]), await source("Uffici", ["staff"])];
    const a = await t.admin("POST", "/assistants", { name: "Sportello", sourceIds: [open.id, staff.id] });
    const w = await t.admin("POST", "/widgets", { assistantId: a.body.id, name: "Sportello", allowedOrigins: ["https://www.example.org"] });
    const editor = await t.user("editor");
    await t.sql`UPDATE console_users SET widget_scope = ${[w.body.widget.id as string]} WHERE id = ${editor.id}`;

    const leftOut = async () => {
      const rows = await t.sql<{ id: string; left_out: string | null }[]>`SELECT id, left_out FROM documents WHERE url = ${at}`;
      return [open, twin, staff].map((x) => rows.find((r) => r.id === x.doc)!.left_out);
    };
    /** Leaves the page of the open source out, or puts it back: the other sources named, by name. */
    const change = async (token: string, method: "POST" | "DELETE") => {
      const r = await (method === "POST" ? t.call(token, method, `/sources/${open.id}/left-out`, { documentId: open.doc }) : t.call(token, method, `/sources/${open.id}/left-out?documentId=${open.doc}`));
      expect([method, r.status]).toEqual([method, 200]);
      return r.body.alsoIn.map((x: { name: string }) => x.name) as string[];
    };
    const reads = async (token: string, src: typeof open) =>
      Promise.all(["pages", "folders", `documents/${src.doc}`].map(async (p) => (await t.call(token, "GET", `/sources/${src.id}/${p}`)).status));
    const linked = async (token: string) => (await t.call(token, "GET", `/sources/${open.id}/documents/${open.doc}`)).body.verifiedAnswers;

    const op = await operator();
    const support = (await session(op, "write")).token;
    expect([await reads(support, open), await reads(support, twin), await reads(support, staff)]).toEqual([[200, 200, 200], [200, 200, 200], [404, 404, 404]]);
    expect((await t.call(support, "POST", `/sources/${staff.id}/left-out`, { documentId: staff.doc })).status).toBe(404);
    expect((await t.call(support, "DELETE", `/sources/${staff.id}/left-out?documentId=${staff.doc}`)).status).toBe(404);
    expect(await change(support, "POST")).toEqual(["Mappa"]);
    expect(await leftOut()).toEqual(["page", "page", null]);
    // The owner sees and changes them all.
    expect(await change(owner.token, "POST")).toEqual(["Mappa", "Uffici"]);
    expect(await leftOut()).toEqual(["page", "page", "page"]);
    expect(await change(support, "DELETE")).toEqual(["Mappa"]);
    expect(await leftOut()).toEqual([null, null, "page"]);
    // A person of one site: the sources of its assistant, whoever reads those.
    expect([await reads(editor.token, open), await reads(editor.token, twin), await reads(editor.token, staff)]).toEqual([[200, 200, 200], [200, 200, 200], [200, 200, 200]]);
    expect(await change(editor.token, "DELETE")).toEqual(["Uffici"]);
    expect(await change(editor.token, "POST")).toEqual(["Uffici"]);
    expect(await leftOut()).toEqual(["page", null, "page"]);
    expect(await change(owner.token, "POST")).toEqual(["Mappa", "Uffici"]);
    expect(await change(owner.token, "DELETE")).toEqual(["Mappa", "Uffici"]);
    expect(await leftOut()).toEqual([null, null, null]);
    // The verified answers that link to the page are counted in those sources too.
    expect([await linked(owner.token), await linked(support)]).toEqual([3, 2]);

    // Support for one site only: both limits hold.
    const second = await operator();
    const asked = await ask(second, { scope: "conversations", sites: [w.body.widget.id] });
    expect((await t.call(owner.token, "POST", `/support/${asked.body.id}/approve`, { scope: "conversations" })).status).toBe(200);
    const limited = (await enter(second, asked.body.id)).body.token as string;
    expect([await reads(limited, open), await reads(limited, staff)]).toEqual([[200, 200, 200], [404, 404, 404]]);
  });

  it("the rule: standing approves configuration at once, off refuses requests and ends what is open", async () => {
    const standing = await t.call(owner.token, "PATCH", "/support", { mode: "standing_configuration", standingMonths: 1 });
    expect(standing.body).toMatchObject({ mode: "standing_configuration" });
    const op = await operator();
    const quick = await ask(op);
    expect(quick.body).toMatchObject({ status: "active", standing: true, approvedBy: "standing", decidedBy: null, management: null });
    const sp = (await enter(op, quick.body.id)).body.token as string;
    const wide = await ask(await operator(), { scope: "conversations" });
    expect(wide.body.status).toBe("requested");

    const off = await t.call(owner.token, "PATCH", "/support", { mode: "off" });
    expect(off.body.mode).toBe("off");
    expect((await t.call(sp, "GET", "/assistants")).status).toBe(401);
    const [g1, g2] = await t.sql<{ status: string }[]>`SELECT status FROM support_grants WHERE id IN (${quick.body.id}, ${wide.body.id}) ORDER BY id`;
    expect([g1!.status, g2!.status]).toEqual(["ended", "ended"]);
    expect(reasonOf(await ask(await operator()))).toBe("support_off");
    expect((await t.call(owner.token, "PATCH", "/support", { mode: "owner_approves" })).body.mode).toBe("owner_approves");
  });

  it("never touches another organization's grant, the platform organization, or a suspended customer", async () => {
    const otherId = await createTenant(t.sql, "Comune di esempio");
    const op = await operator();
    const theirs = await ask(op, {}, otherId);
    expect(theirs.status).toBe(201);
    expect((await t.call(owner.token, "POST", `/support/${theirs.body.id}/approve`, {})).status).toBe(404);
    expect((await t.call(owner.token, "POST", `/support/${theirs.body.id}/revoke`)).status).toBe(404);
    expect((await t.call(owner.token, "GET", "/support/grants")).body.items.map((g: { id: string }) => g.id)).not.toContain(theirs.body.id);
    // Another operator does not withdraw it.
    expect((await platform((await operator()).token, "POST", `/support-grants/${theirs.body.id}/cancel`)).status).toBe(404);
    expect((await platform(op.token, "POST", `/support-grants/${theirs.body.id}/cancel`)).body.status).toBe("cancelled");

    expect((await ask(await operator(), {}, platformId)).status).toBe(404);
    await t.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${otherId}`;
    expect(reasonOf(await ask(await operator(), {}, otherId))).toBe("tenant_suspended");
  });

  it("a support session ends the moment any of its conditions does, even where nothing else removed it", async () => {
    // Each condition alone, set straight in the database (as if the step that also removes the session had not run).
    const conditions: [string, (op: Operator, grantId: string) => Promise<unknown>, (() => Promise<unknown>) | null][] = [
      ["the grant past its time", (_op, id) => t.sql`UPDATE support_grants SET expires_at = now() - interval '1 second' WHERE id = ${id}`, null],
      ["the grant revoked", (_op, id) => t.sql`UPDATE support_grants SET status = 'revoked', ended_at = now() WHERE id = ${id}`, null],
      ["the session unused past its idle limit", (_op, id) => t.sql`UPDATE support_sessions SET last_seen_at = now() - make_interval(mins => idle_minutes + 1) WHERE grant_id = ${id}`, null],
      ["the operator's own session ended", (op) => t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${op.id}`, null],
      ["the operator disabled", (op) => t.sql`UPDATE console_users SET disabled = true WHERE id = ${op.id}`, null],
      ["the operator in a role without support access", (op) => t.sql`UPDATE console_users SET platform_role = 'billing' WHERE id = ${op.id}`, null],
      [
        "the organization's rule off",
        () => t.sql`
          INSERT INTO support_policies (tenant_id, mode, updated_at) VALUES (${t.tenantId}, 'off', now())
          ON CONFLICT (tenant_id) DO UPDATE SET mode = 'off', standing_until = NULL`,
        () => t.sql`DELETE FROM support_policies WHERE tenant_id = ${t.tenantId}`,
      ],
      ["the organization suspended", () => t.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${t.tenantId}`, () => t.sql`UPDATE tenants SET status = 'active' WHERE id = ${t.tenantId}`],
    ];
    for (const [what, end, undo] of conditions) {
      const op = await operator();
      const { grantId, token } = await session(op);
      expect([what, (await t.call(token, "GET", "/assistants")).status]).toEqual([what, 200]);
      await end(op, grantId);
      try {
        expect([what, (await t.call(token, "GET", "/assistants")).status]).toEqual([what, 401]);
      } finally {
        await undo?.();
      }
    }
  });

  it("more time approved reaches the session that is open, never past the operator's own", async () => {
    const op = await operator();
    // The operator's own session lasts longer than the grant: the grant's end counts.
    await t.sql`UPDATE console_sessions SET expires_at = now() + interval '40 hours' WHERE user_id = ${op.id}`;
    const { grantId, token } = await session(op);
    const more = async (hours: number) => {
      expect((await platform(op.token, "POST", `/support-grants/${grantId}/extension`, { hours, reason: "The import is still running" }, await code(op))).status).toBe(200);
      const ok = await t.call(owner.token, "POST", `/support/${grantId}/approve`, {});
      expect(ok.status).toBe(200);
      return ok.body.expiresAt as string;
    };
    const until = async () => (await t.call(token, "GET", "/me/support-session")).body.expiresAt as string;
    const first = await until();
    const longer = await more(2);
    expect(await until()).toBe(longer);
    expect(Date.parse(longer) - Date.parse(first)).toBe(2 * 3_600_000);
    // Past the first end, the same session goes on.
    await t.sql`UPDATE support_grants SET expires_at = expires_at - interval '25 hours' WHERE id = ${grantId}`;
    await t.sql`UPDATE support_sessions SET expires_at = expires_at - interval '25 hours' WHERE grant_id = ${grantId}`;
    expect((await t.call(token, "GET", "/assistants")).status).toBe(200);
    // The operator's own session ends before the grant's new end: that counts.
    await t.sql`UPDATE console_sessions SET expires_at = now() + interval '3 hours' WHERE user_id = ${op.id}`;
    const end = await more(20);
    const [own] = await t.sql<{ expires_at: Date }[]>`SELECT expires_at FROM console_sessions WHERE user_id = ${op.id}`;
    expect(await until()).toBe(own!.expires_at.toISOString());
    expect(own!.expires_at.getTime()).toBeLessThan(Date.parse(end));
    // One already over does not come back.
    await t.sql`UPDATE support_sessions SET expires_at = now() - interval '1 second' WHERE grant_id = ${grantId}`;
    await more(1);
    expect((await t.call(token, "GET", "/assistants")).status).toBe(401);
  });

  it("SUPPORT_GRANT_MAX_HOURS below SUPPORT_GRANT_HOURS: no grant lasts longer, also one asked for before it was lowered", async () => {
    const early = await operator();
    const waiting = await ask(early);
    expect(waiting.body.hours).toBe(24);
    // The same installation, started again with a shorter maximum.
    const short = await consoleApp(DB!, { SUPPORT_ACCESS: "true", PLATFORM_API: "on", SUPPORT_GRANT_MAX_HOURS: "8" }, { keepSchema: true });
    const askShort = async (op: Operator, body: Record<string, unknown>) =>
      parse(
        await short.app.request(`/v1/platform/tenants/${t.tenantId}/support-grants`, {
          method: "POST", headers: { authorization: `Bearer ${op.token}`, "content-type": "application/json", "x-m-ai-a-code": await code(op) }, body: JSON.stringify({ reason: REASON, ...body }),
        }),
      );
    const lasts = (g: { startsAt: string; expiresAt: string }) => (Date.parse(g.expiresAt) - Date.parse(g.startsAt)) / 3_600_000;
    try {
      const page = await short.call(owner.token, "GET", "/support");
      expect(page.body.rules).toMatchObject({ grantHours: 8, maxHours: 8 });
      // What the owner is asked to approve is what an approval gives.
      expect(page.body.pending.find((g: { id: string }) => g.id === waiting.body.id)).toMatchObject({ hours: 8, requested: { hours: 24 } });
      const approved = await short.call(owner.token, "POST", `/support/${waiting.body.id}/approve`, {});
      expect([approved.status, approved.body.hours, lasts(approved.body)]).toEqual([200, 8, 8]);

      const op = await operator();
      const tooLong = await askShort(op, { hours: 9 });
      expect([tooLong.status, reasonOf(tooLong), tooLong.body.error.details.maximum]).toEqual([400, "hours_too_many", 8]);
      // Approved at once by the standing rule, for the hours of a request that names none.
      await t.call(owner.token, "PATCH", "/support", { mode: "standing_configuration", standingMonths: 1 });
      try {
        const standing = await askShort(op, {});
        expect([standing.status, standing.body.approvedBy, standing.body.hours, lasts(standing.body)]).toEqual([201, "standing", 8, 8]);
      } finally {
        await t.call(owner.token, "PATCH", "/support", { mode: "owner_approves" });
      }
    } finally {
      await short.close();
    }
  });

  it("support access is a named operator's: the shared token and platform keys hold none of it", async () => {
    const { key } = await createPlatformKey(t.sql, { name: "Automation", role: "operations", days: 1, createdBy: null });
    const op = await operator();
    const grant = await ask(op);
    for (const token of [SHARED_TOKEN, key]) {
      for (const [method, path] of [["POST", `/tenants/${t.tenantId}/support-grants`], ["POST", `/support-grants/${grant.body.id}/enter`], ["POST", `/support-grants/${grant.body.id}/cancel`], ["GET", "/support-grants"]] as const) {
        const r = await platform(token, method, path, method === "POST" && path.endsWith("support-grants") ? { reason: REASON } : undefined);
        expect([method, path, r.status, reasonOf(r)]).toEqual([method, path, 403, "platform_permission"]);
      }
    }
  });

  it("keeps the two sides apart: customers never reach /v1/platform, an operator's session never a customer's /v1/admin", async () => {
    for (const token of [owner.token, admin.token]) expect((await platform(token, "GET", "/support-grants")).status).toBe(403);
    expect((await platform(t.adminKey, "GET", "/support-grants")).status).toBe(401);
    const op = await operator();
    const me = await t.call(op.token, "GET", "/me");
    expect(me.body.tenantId).toBe(platformId);
    expect((await t.call(op.token, "GET", "/assistants")).status).toBe(403);
    // Billing has no support access.
    const billing = await operator("billing");
    expect((await platform(billing.token, "GET", "/support-grants")).status).toBe(403);
    expect((await ask(billing)).status).toBe(403);
  });

  it("two owners deciding at once: one decision counts; entering while revoked: no session outlives the revocation", async () => {
    const second = await t.user("owner");
    const op = await operator();
    const r = await ask(op);
    const answers = await Promise.all([owner, second].map((o) => t.call(o.token, "POST", `/support/${r.body.id}/approve`, {})));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);

    for (let i = 0; i < 5; i++) {
      const o = await operator();
      const asked = await ask(o);
      await t.call(owner.token, "POST", `/support/${asked.body.id}/approve`, {});
      const [entered] = await Promise.all([enter(o, asked.body.id), t.call(owner.token, "POST", `/support/${asked.body.id}/revoke`)]);
      if (entered.status === 201) expect((await t.call(entered.body.token, "GET", "/assistants")).status).toBe(401);
      else expect(reasonOf(entered)).toBe("not_active");
    }
  });

  it("walks every admin route in each scope: listed routes pass the guard, every other is refused (§5.6)", async () => {
    const admins = routeRegistry().filter((r) => r.auth === "admin");
    for (const scope of ["configuration", "conversations", "write"] as const) {
      const { token } = await session(await operator(), scope);
      const wrong: string[] = [];
      for (const r of admins) {
        const method = r.method.toUpperCase();
        // Leaving would end the session the walk uses (tested above).
        if (method === "POST" && r.path === "/v1/admin/logout") continue;
        const path = r.path.replace(/\{[^}]+\}/g, "zz9");
        const res = await t.call(token, method, path.slice("/v1/admin".length), method === "GET" || method === "DELETE" ? undefined : {});
        const refused = res.status === 403 && reasonOf(res) === "support_scope";
        if (res.status === 401) wrong.push(`${method} ${path}: the session ended`);
        else if (refused === requestAllowed(scope, method, path, admins)) wrong.push(`${method} ${path}: ${res.status} ${reasonOf(res) ?? ""}`);
      }
      expect(wrong, scope).toEqual([]);
    }
  });

  it("is off unless SUPPORT_ACCESS is on: the routes do not exist, but for the customer's page and history, and support tokens are refused", async () => {
    const op = await operator();
    const { token } = await session(op);
    const off = await consoleApp(DB!, { PLATFORM_API: "on" }, { keepSchema: true });
    try {
      // The customer's page and history still answer (never a 404), saying support access does not reach it now.
      const page = await off.call(owner.token, "GET", "/support");
      expect([page.status, page.body.available]).toEqual([200, false]);
      expect((await off.call(owner.token, "GET", "/support/grants")).status).toBe(200);
      expect((await off.call(owner.token, "PATCH", "/support", { mode: "off" })).status).toBe(404);
      const asked = await parse(
        await off.app.request(`/v1/platform/tenants/${t.tenantId}/support-grants`, {
          method: "POST", headers: { authorization: `Bearer ${op.token}`, "content-type": "application/json", "x-m-ai-a-code": await code(op) }, body: JSON.stringify({ reason: REASON }),
        }),
      );
      expect(asked.status).toBe(404);
      expect((await off.call(token, "GET", "/assistants")).status).toBe(401);
    } finally {
      await off.close();
    }
  });
});

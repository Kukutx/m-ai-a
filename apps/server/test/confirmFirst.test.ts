/**
 * The code of a marked platform call is checked before the rest of it begins, on a real database (TEST_DATABASE_URL;
 * the schema is dropped and recreated): a call uses one database connection at a time, so every marked platform route
 * answers on a server that has only one, with a right code, a wrong one and none; and ten calls sent together all answer.
 */
import type { PlatformRole } from "@m-ai-a/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createApp } from "../src/http/app.js";
import { routeRegistry } from "../src/http/define.js";
import { backgroundIdle } from "../src/lib/background.js";
import { encrypt } from "../src/lib/crypto.js";
import { createLogger } from "../src/lib/log.js";
import { createOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { createServices } from "../src/services.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";
import { codeOf, cookieClient, parse, type Res } from "./fixtures/consoleCookie.js";

const DB = process.env.TEST_DATABASE_URL;
const SHARED_TOKEN = "platform-token-0123456789abcdefghijklmnop";
const REASON = "Opening hours to correct";
/** Far above what an answer takes. */
const NO_ANSWER_MS = 10_000;

interface Operator {
  id: string;
  token: string;
  secret: string;
}
/** A server of its own on the same database, with a pool of this many connections. */
interface Server {
  sql: Sql;
  app: ConsoleApp["app"];
}
type Call = { path: string; body?: unknown; status: number };

describe.skipIf(!DB)("the code of a marked platform call (postgres)", () => {
  let t: ConsoleApp;
  let platformId: string;
  let boss: Operator;
  let second: Operator;
  let one: Server;
  let ten: Server;
  let n = 0;

  const server = (connections: number): Server => {
    const sql = createSql(DB!, connections);
    return { sql, app: createApp(createServices(t.s.cfg, { sql, log: createLogger("silent"), models: t.s.models, mailer: t.mail, passwords: t.passwords })) };
  };
  const operator = async (role: PlatformRole = "platform_owner"): Promise<Operator> => {
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email: `op-${++n}@provider.example.org`, name: `Operator ${n}`, role }));
    const secret = newTotpSecret();
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${op.id}`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
    return { id: op.id, token, secret };
  };
  /** A code not used yet. */
  const code = async (op: Operator) => {
    await t.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
    return codeOf(op.secret);
  };
  const answered = <T>(what: string, p: Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout;
    const none = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`no answer: ${what}`)), NO_ANSWER_MS)));
    return Promise.race([p, none]).finally(() => clearTimeout(timer));
  };
  const platform = (to: { app: ConsoleApp["app"] }, token: string, method: string, path: string, body?: unknown, digits?: string): Promise<Res> =>
    answered(
      `${method} ${path}`,
      Promise.resolve(
        to.app.request(`/v1/platform${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`, "x-forwarded-for": "198.51.100.9",
            ...(digits ? { "x-m-ai-a-code": digits } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }),
      ).then(parse),
    );
  /** What a test starts from, made on the first server. */
  const made = async (method: string, path: string, body?: unknown, by = boss): Promise<any> => {
    const r = await platform(t, by.token, method, path, body, await code(by));
    if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const customer = async (over: Record<string, unknown> = {}): Promise<{ id: string; name: string }> => {
    const name = `Customer ${++n}`;
    const id = (await made("POST", "/tenants", { name, ...over })).tenant.id as string;
    return { id, name };
  };
  const invited = () => customer({ owner: { email: `owner-${++n}@customer.example`, name: "Robin Sample" } });
  const managed = () => customer({ management: "managed" });
  const grantOf = async (): Promise<string> => (await made("POST", `/tenants/${(await managed()).id}/enter`, { scope: "configuration", reason: REASON })).grant.id;

  /** Every marked platform route, with a call that a right code lets through. */
  const CALLS: Record<string, () => Promise<Call>> = {
    "POST /v1/platform/tenants": async () => ({ path: "/tenants", body: { name: `Customer ${++n}`, owner: { email: `owner-${n}@customer.example`, name: "Robin Sample" }, requestKey: `one-${n}-0000000` }, status: 201 }),
    "PATCH /v1/platform/tenants/{id}": async () => ({ path: `/tenants/${(await customer()).id}`, body: { status: "suspended" }, status: 200 }),
    "DELETE /v1/platform/tenants/{id}": async () => {
      const c = await customer();
      await made("PATCH", `/tenants/${c.id}`, { status: "suspended" });
      return { path: `/tenants/${c.id}`, body: { confirmName: c.name, reason: "Contract ended" }, status: 202 };
    },
    "POST /v1/platform/tenants/{id}/owner-invitation": async () => ({ path: `/tenants/${(await invited()).id}/owner-invitation`, body: {}, status: 200 }),
    "POST /v1/platform/tenants/{id}/recoveries": async () => {
      const { id } = await customer();
      const owner = await t.user("owner", undefined, id);
      return { path: `/tenants/${id}/recoveries`, body: { email: owner.email, reason: REASON, ticket: "T-1" }, status: 201 };
    },
    "POST /v1/platform/recoveries/{id}/approve": async () => {
      const { id } = await customer();
      const r = await made("POST", `/tenants/${id}/recoveries`, { email: `new-${++n}@customer.example`, reason: REASON, ticket: "T-1", newAddress: { writtenRequest: "Prot. 1/2026" } }, second);
      return { path: `/recoveries/${r.id}/approve`, status: 200 };
    },
    "PUT /v1/platform/tenants/{id}/management": async () => ({ path: `/tenants/${(await customer()).id}/management`, body: { management: "managed" }, status: 200 }),
    "POST /v1/platform/tenants/{id}/enter": async () => ({ path: `/tenants/${(await managed()).id}/enter`, body: { scope: "write", reason: REASON }, status: 201 }),
    "POST /v1/platform/tenants/{id}/support-grants": async () => ({ path: `/tenants/${(await customer()).id}/support-grants`, body: { reason: REASON }, status: 201 }),
    "POST /v1/platform/support-grants/{id}/enter": async () => ({ path: `/support-grants/${await grantOf()}/enter`, status: 201 }),
    "POST /v1/platform/support-grants/{id}/extension": async () => ({ path: `/support-grants/${await grantOf()}/extension`, body: { hours: 1, reason: REASON }, status: 200 }),
    "POST /v1/platform/operators": async () => ({ path: "/operators", body: { email: `op-${++n}@provider.example.org`, name: "New operator", role: "viewer" }, status: 201 }),
    "PATCH /v1/platform/operators/{id}": async () => ({ path: `/operators/${(await operator("viewer")).id}`, body: { role: "operations" }, status: 200 }),
    "POST /v1/platform/keys": async () => ({ path: "/keys", body: { name: "Script", role: "viewer" }, status: 201 }),
  };
  /** Marked, and no operator's: only the shared token, which has no code, holds its permission. */
  const TOKEN_ONLY = ["POST /v1/platform/tenants/{id}/keys"];

  beforeAll(async () => {
    t = await consoleApp(DB!, { PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: SHARED_TOKEN, SUPPORT_ACCESS: "true", CONSOLE_PREVIEW: "true" });
    platformId = (await ensurePlatformOrganization(t.sql)).id;
    boss = await operator();
    second = await operator();
    one = server(1);
    ten = server(10);
  });
  beforeEach(async () => {
    await backgroundIdle();
    await t.sql`DELETE FROM rate_limits`;
  });
  afterAll(async () => {
    await Promise.all([one, ten].map((s) => s?.sql.end({ timeout: 1 })));
    await t?.close();
  });

  it("is asked for on the routes tested here, each one of them", () => {
    const marked = routeRegistry().filter((r) => r.confirm && r.path.startsWith("/v1/platform/")).map((r) => `${r.method.toUpperCase()} ${r.path}`);
    expect([...new Set(marked)].sort()).toEqual([...Object.keys(CALLS), ...TOKEN_ONLY].sort());
  });

  for (const [name, call] of Object.entries(CALLS)) {
    it(`${name} answers on a single connection, whatever the code`, async () => {
      const { path, body, status } = await call();
      const method = name.split(" ")[0]!;
      const none = await platform(one, boss.token, method, path, body);
      expect([none.status, none.body.error?.details], name).toMatchObject([403, { reason: "confirm_required", methods: ["totp"] }]);
      const right = await code(boss);
      const wrong = await platform(one, boss.token, method, path, body, right === "000000" ? "111111" : "000000");
      expect([wrong.status, wrong.body.error?.details?.reason], name).toEqual([403, "step_up"]);
      const ok = await platform(one, boss.token, method, path, body, right);
      expect(ok.status, JSON.stringify(ok.body)).toBe(status);
      // The code is used up: the same one opens nothing more.
      const later = await platform(one, boss.token, "POST", "/keys", { name: "Later", role: "viewer" }, right);
      expect([later.status, later.body.error?.details?.cause]).toEqual([403, "code_used"]);
    });
  }

  it("is asked for only by a change that needs one, and looked at again with the state found then", async () => {
    const c = await customer();
    expect((await platform(one, boss.token, "PATCH", `/tenants/${c.id}`, { name: `${c.name} b` })).status).toBe(200);
    expect((await platform(one, boss.token, "PUT", `/tenants/${c.id}/management`, { management: "status_only" })).status).toBe(200);
    // Refused for another reason before a code is asked for: the code is still good for the next call.
    const digits = await code(boss);
    const taken = await customer({ externalId: `ext-${++n}` });
    expect((await platform(one, boss.token, "PATCH", "/tenants/ten_missing", { status: "suspended" }, digits)).status).toBe(404);
    expect((await platform(one, boss.token, "PATCH", `/tenants/${taken.id}`, { status: "suspended" }, digits)).status).toBe(200);
  });

  it("answers ten calls sent together, and the others meanwhile", { timeout: 60_000 }, async () => {
    const operators = await Promise.all(Array.from({ length: 10 }, () => operator("operations")));
    const customers = await Promise.all(operators.map(async (op) => ({ op, digits: await code(op), body: { name: `Customer ${++n}`, owner: { email: `owner-${n}@customer.example`, name: "Robin Sample" }, requestKey: `ten-${n}-0000000` } })));
    const all = Promise.all(customers.map(({ op, digits, body }) => platform(ten, op.token, "POST", "/tenants", body, digits)));
    expect((await platform(ten, boss.token, "GET", "/tenants?limit=1")).status).toBe(200);
    const ids = (await all).map((r) => {
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.tenant.id as string;
    });
    expect(new Set(ids).size).toBe(10);
    const refused = await Promise.all(ids.map((id, i) => platform(ten, operators[i]!.token, "PATCH", `/tenants/${id}`, { status: "suspended" }, "000000")));
    expect(refused.map((r) => r.status)).toEqual(ids.map(() => 403));
    const digits = await Promise.all(operators.map(code));
    const suspended = await Promise.all(ids.map((id, i) => platform(ten, operators[i]!.token, "PATCH", `/tenants/${id}`, { status: "suspended" }, digits[i])));
    expect(suspended.map((r) => r.status)).toEqual(ids.map(() => 200));
  });

  it("makes one customer of a request that arrives ten times at once with the same code, and answers all ten", { timeout: 60_000 }, async () => {
    const body = { name: `Customer ${++n}`, owner: { email: `owner-${n}@customer.example`, name: "Robin Sample" }, requestKey: `same-${n}-000000` };
    const digits = await code(boss);
    const all = await Promise.all(Array.from({ length: 10 }, () => platform(ten, boss.token, "POST", "/tenants", body, digits)));
    expect(all.map((r) => r.status)).toEqual(all.map(() => 201));
    expect(new Set(all.map((r) => r.body.tenant.id)).size).toBe(1);
    expect(all.filter((r) => !r.body.repeated).length).toBe(1);
  });

  it("a console session in the browser is asked again on a single connection too, on the calls that ask only for some changes", async () => {
    const k = cookieClient(t);
    const owner = await k.person("owner", { totp: true });
    const tab = await k.signIn({ id: owner.id, email: owner.email, secret: owner.secret });
    const page = cookieClient({ ...t, app: one.app });
    const viewer = await t.user("viewer");
    await t.sql`UPDATE tenants SET local_passwords = false WHERE id = ${t.tenantId}`;
    const calls: [string, string, unknown, string][] = [
      ["PATCH", "/settings", { localPasswords: true }, "settings.local-passwords"],
      ["PATCH", `/users/${viewer.id}`, { role: "admin" }, "users.grant"],
      ["PATCH", "/support", { mode: "standing_configuration", standingMonths: 1 }, "support.policy"],
    ];
    const admin = routeRegistry().filter((r) => r.confirm?.when === "on-change" && r.path.startsWith("/v1/admin/"));
    expect(admin.length).toBe(calls.length);
    for (const [method, path, body, action] of calls) {
      const r = await answered(`${method} ${path}`, page.admin(tab, method, path, body));
      expect([r.status, r.body.error?.details], path).toMatchObject([403, { reason: "confirm_required", action, methods: ["totp"] }]);
      expect((await answered("confirm", page.confirm(tab, { method, path: `/v1/admin${path}`, body, code: await k.freshCode(owner.id, owner.secret!) }))).status, path).toBe(204);
      expect((await answered(`${method} ${path}`, page.admin(tab, method, path, body))).status, path).toBe(200);
    }
  });
});

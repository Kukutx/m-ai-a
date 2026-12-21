/**
 * CONSOLE_PREVIEW=platform: the new console for the provider's operators and the support sessions they open only.
 * On a real database (TEST_DATABASE_URL; the schema is dropped and recreated): a customer's own owner or admin key is
 * refused there (and the console sends them to the classic one), the classic console works as with the preview off,
 * the session in the browser's cookie does not exist, and an operator and a support session use the new console.
 */
import type { PlatformRole } from "@m-ai-a/protocol";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant } from "../src/db/store.js";
import { loadConfig } from "../src/config.js";
import { encrypt } from "../src/lib/crypto.js";
import { createOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const SHARED_TOKEN = "platform-token-0123456789abcdefghijklmnop";
const BASE = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl" };

describe("CONSOLE_PREVIEW values", () => {
  it("reads platform as the new console for the provider only, with the session in the cookie off", () => {
    const platform = loadConfig({ ...BASE, CONSOLE_PREVIEW: "platform" });
    expect([platform.CONSOLE_PREVIEW, platform.CONSOLE_PREVIEW_PLATFORM]).toEqual([false, true]);
    for (const on of ["true", "1", "yes"]) expect([loadConfig({ ...BASE, CONSOLE_PREVIEW: on }).CONSOLE_PREVIEW_PLATFORM, loadConfig({ ...BASE, CONSOLE_PREVIEW: on }).CONSOLE_PREVIEW]).toEqual([false, true]);
    for (const off of ["false", "0", "no", undefined]) {
      const cfg = loadConfig({ ...BASE, ...(off ? { CONSOLE_PREVIEW: off } : {}) });
      expect([cfg.CONSOLE_PREVIEW, cfg.CONSOLE_PREVIEW_PLATFORM]).toEqual([false, false]);
    }
    expect(() => loadConfig({ ...BASE, CONSOLE_PREVIEW: "operators" })).toThrow(/CONSOLE_PREVIEW/);
  });
});

describe.skipIf(!DB)("CONSOLE_PREVIEW=platform (postgres)", () => {
  let t: ConsoleApp;
  let platformId: string;
  let n = 0;
  const CONSOLE = { "x-m-ai-a-console": "1" };

  /** A call as the new console makes it (its header), or as the classic console does (none). */
  const call = async (token: string, method: string, path: string, headers: Record<string, string> = CONSOLE) => {
    const r = await t.app.request(path, { method, headers: { authorization: `Bearer ${token}`, ...headers } });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const reasonOf = (r: { body: any }) => r.body?.error?.details?.reason ?? null;

  const operator = async (role: PlatformRole) => {
    const email = `console-op-${++n}@provider.example.org`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name: `Operator ${n}`, role }));
    const secret = newTotpSecret();
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${op.id}`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
    const code = async () => {
      await t.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
      return new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();
    };
    return { token, code };
  };
  const platform = async (token: string, method: string, path: string, body: unknown, code: string) => {
    const r = await t.app.request(`/v1/platform${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-m-ai-a-code": code, "x-forwarded-for": "198.51.100.9" },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };

  beforeAll(async () => {
    t = await consoleApp(DB!, { CONSOLE_PREVIEW: "platform", PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: SHARED_TOKEN });
    platformId = (await ensurePlatformOrganization(t.sql)).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("keeps the classic console as with the preview off: nothing offered, no session in the browser's cookie", async () => {
    const methods = await t.auth("/auth/methods");
    expect(methods.status).toBe(200);
    expect(methods.body.consolePreview).toBeUndefined();
    const probe = await t.app.request("/auth/console-session", { headers: { ...CONSOLE, origin: new URL(t.s.cfg.PUBLIC_BASE_URL).origin } });
    expect(probe.status).toBe(404);
    const owner = await t.user("owner");
    const classic = await call(owner.token, "GET", "/v1/admin/me", {});
    expect([classic.status, classic.body.type]).toEqual([200, "user"]);
    expect((await call(t.adminKey, "GET", "/v1/admin/assistants", {})).status).toBe(200);
  });

  it("refuses the new console to a customer's own owner and admin key, and lets the sign-in made there end", async () => {
    const owner = await t.user("owner");
    const me = await call(owner.token, "GET", "/v1/admin/me");
    expect([me.status, reasonOf(me)]).toEqual([403, "console_platform_only"]);
    expect(reasonOf(await call(owner.token, "GET", "/v1/admin/assistants"))).toBe("console_platform_only");
    const key = await call(t.adminKey, "GET", "/v1/admin/me");
    expect([key.status, reasonOf(key)]).toEqual([403, "console_platform_only"]);
    // The console ends the session it made before sending the person to /admin/.
    expect((await call(owner.token, "POST", "/v1/admin/logout")).status).toBeLessThan(300);
    expect((await call(owner.token, "GET", "/v1/admin/me", {})).status).toBe(401);
  });

  it("lets an operator and the support session an operator opens use the new console", async () => {
    const ops = await operator("operations");
    const me = await call(ops.token, "GET", "/v1/admin/me");
    expect(me.status).toBe(200);
    expect(me.body.tenantId).toBe(platformId);

    const customer = await createTenant(t.sql, "Customer looked after by the provider");
    expect((await platform(ops.token, "PUT", `/tenants/${customer}/management`, { management: "managed" }, await ops.code())).status).toBe(200);
    const entered = await platform(ops.token, "POST", `/tenants/${customer}/enter`, { scope: "write", reason: "Checking the assistant for the customer" }, await ops.code());
    expect(entered.status).toBe(201);
    const inside = await call(entered.body.token, "GET", "/v1/admin/me");
    expect([inside.status, inside.body.type, inside.body.tenantId]).toEqual([200, "support", customer]);
    expect((await call(entered.body.token, "GET", "/v1/admin/sources")).status).toBe(200);
  });

  it("leaves CONSOLE_PREVIEW=true as it was: the new console for everyone", async () => {
    const open = await consoleApp(DB!, { CONSOLE_PREVIEW: "true" }, { keepSchema: true });
    try {
      const owner = await open.user("owner");
      const r = await open.app.request("/v1/admin/me", { headers: { authorization: `Bearer ${owner.token}`, ...CONSOLE } });
      expect(r.status).toBe(200);
      expect((await open.auth("/auth/methods")).body.consolePreview).toBe(true);
    } finally {
      await open.close();
    }
  });
});

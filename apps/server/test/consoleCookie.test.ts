/**
 * The console's session in the browser's cookie (ADR 0008), against Postgres (TEST_DATABASE_URL; the schema is dropped
 * and recreated): nothing exists with CONSOLE_PREVIEW off; the three checks on every cookie request, each on its own; the
 * rule for calls that set the cookie; the probe, the hand-over and the key sign-in; ending (sign out, idle, expiry, a
 * disabled person, a suspended organization, passwords off, a revoked key); the cookie read nowhere else.
 * The server's address is https (the __Host- branch); one block runs on plain http.
 */
import { once } from "node:events";
import { connect, type AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { purgeSessions } from "../src/auth/console.js";
import { createCookieSession, findCookieSession } from "../src/auth/cookieSession.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { backgroundIdle } from "../src/lib/background.js";
import { sha256 } from "../src/lib/crypto.js";
import { newId, randomToken } from "../src/lib/ids.js";
import { registerTracing } from "../src/lib/telemetry.js";
import { consoleApp, ORIGIN, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const PW = "a quiet bookshelf in the corner";
const NAME = "__Host-ga_console";
const codeOf = (secret: string, at = Date.now()) =>
  new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, "")) }).generate({ timestamp: at });

type Res = { status: number; body: any; headers: Headers };
const parse = async (r: Response): Promise<Res> => {
  const text = await r.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: r.status, body, headers: r.headers };
};

describe.skipIf(!DB)("console session in the browser's cookie (postgres)", () => {
  let t: ConsoleApp;
  let off: ConsoleApp;
  let n = 0;
  const ip = () => `10.40.${Math.floor(++n / 250)}.${(n % 250) + 1}`;

  beforeAll(async () => {
    t = await consoleApp(DB!, { CONSOLE_PREVIEW: "true" });
    // The same database, preview off (the default): its own organization.
    off = await consoleApp(DB!, {}, { keepSchema: true });
  });
  afterAll(async () => {
    await off?.close();
    await t?.close();
  });
  beforeEach(async () => {
    await backgroundIdle();
  });

  /** A request as the console's page sends it, with the cookie; `h` overrides or removes (null) headers. */
  const page = (app: ConsoleApp, cookie: string | null, method: string, path: string, o: { id?: string | null; body?: unknown; h?: Record<string, string | null>; raw?: BodyInit } = {}) => {
    const headers: Record<string, string> = { "x-forwarded-for": ip(), "x-m-ai-a-console": "1", "sec-fetch-site": "same-origin", "user-agent": "vitest" };
    if (cookie !== null) headers.cookie = `${NAME}=${cookie}`;
    if (o.id) headers["x-m-ai-a-session"] = o.id;
    if (method !== "GET") headers.origin = ORIGIN;
    if (o.body !== undefined) headers["content-type"] = "application/json";
    for (const [k, v] of Object.entries(o.h ?? {})) {
      if (v === null) delete headers[k];
      else headers[k] = v;
    }
    return app.app.request(path, { method, headers, body: o.raw ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined) }).then(parse);
  };
  const admin = (cookie: string, id: string | null, method: string, path: string, o: { body?: unknown; h?: Record<string, string | null> } = {}) =>
    page(t, cookie, method, `/v1/admin${path}`, { ...o, id });

  /** A cookie session minted in the database, as the e2e suite signs in. */
  async function minted(role: "owner" | "admin" | "editor" | "viewer" = "admin", method: "sso" | "password" = "sso") {
    const u = await t.user(role);
    const c = await createCookieSession(t.sql, { userId: u.id }, { method, factor: null, hours: 2, ip: null, userAgent: null });
    return { userId: u.id, email: u.email, cookie: c.token, sid: c.publicId };
  }
  /** A person who signs in with a password (no second factor), and their classic (bearer) session. */
  async function passwordPerson(role: "editor" | "viewer" = "editor") {
    const u = await t.user(role);
    await t.sql`UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)} WHERE id = ${u.id}`;
    const r = await t.auth("/auth/password", { email: u.email, password: PW }, { ip: ip() });
    expect(r.body.next, JSON.stringify(r.body)).toBe("done");
    return { ...u, bearer: r.body.token as string };
  }
  /** The same with an authenticator app (added in My account), signed in again with a code. */
  async function totpPerson() {
    const p = await passwordPerson();
    const setup = (await t.call(p.bearer, "POST", "/me/totp", { current: PW })).body;
    expect((await t.call(p.bearer, "POST", "/me/totp/confirm", { code: codeOf(setup.secret) })).status).toBe(200);
    // A fresh sign-in with a code; the step just used for the set-up cannot be used again, so it is moved back.
    await t.sql`UPDATE console_users SET totp_last_step = totp_last_step - 1 WHERE id = ${p.id}`;
    const step = (await t.auth("/auth/password", { email: p.email, password: PW }, { ip: ip() })).body;
    expect(step.next).toBe("second-factor");
    const done = await t.auth("/auth/second-factor", { pending: step.pending, code: codeOf(setup.secret) }, { ip: ip() });
    expect(done.body.next, JSON.stringify(done.body)).toBe("done");
    return { ...p, bearer: done.body.token as string, secret: setup.secret as string };
  }
  const handover = (credential: string | null, o: { cookie?: string | null; h?: Record<string, string | null> } = {}) =>
    page(t, o.cookie ?? null, "POST", "/auth/console-session/handover", { body: {}, h: { ...(credential ? { authorization: `Bearer ${credential}` } : {}), ...o.h } });
  const keySignIn = (key: string, o: { cookie?: string | null; h?: Record<string, string | null> } = {}) =>
    page(t, o.cookie ?? null, "POST", "/auth/console-session/key", { body: { key }, h: o.h });
  /** The session token a Set-Cookie answer carries. */
  const cookieOf = (r: Res) => /__Host-ga_console=(ga_cc_[\w-]+)/.exec(r.headers.get("set-cookie") ?? "")?.[1] ?? null;
  const rowOf = async (token: string) => (await t.sql`SELECT * FROM console_sessions WHERE token_hash = ${sha256(token)}`)[0];

  // ---------------------------------------------------------------- preview off

  describe("with the preview off (the default)", () => {
    it("has no routes: the probe, the hand-over, the key sign-in and the keep-alive answer not found, whatever is sent", async () => {
      const u = await off.user("admin");
      for (const [method, path, auth] of [
        ["GET", "/auth/console-session", null],
        ["POST", "/auth/console-session/handover", u.token],
        ["POST", "/auth/console-session/key", null],
        ["POST", "/v1/admin/session/keep-alive", u.token],
        ["POST", "/v1/admin/session/keep-alive", null],
      ] as const) {
        const r = await page(off, null, method, path, { body: method === "POST" ? { key: off.adminKey } : undefined, h: auth ? { authorization: `Bearer ${auth}` } : {} });
        expect(r.status, `${method} ${path}`).toBe(404);
        expect(r.body.error).toMatchObject({ code: "not_found", message: "route not found" });
        expect(r.headers.get("set-cookie"), path).toBeNull();
      }
    });

    it("never reads the cookie: a live cookie session opens nothing, and no answer sets one", async () => {
      const u = await off.user("admin");
      const c = await createCookieSession(off.sql, { userId: u.id }, { method: "sso", factor: null, hours: 1, ip: null, userAgent: null });
      const r = await page(off, c.token, "GET", "/v1/admin/me", { id: c.publicId });
      expect(r.status).toBe(401);
      expect(r.body.error.message).toBe("missing admin key");
      expect(r.headers.get("cache-control")).toBeNull();
      // Logout with a bearer session and the cookie beside it: the bearer ends, no cookie is touched.
      const out = await page(off, c.token, "POST", "/v1/admin/logout", { h: { authorization: `Bearer ${u.token}` } });
      expect(out.status).toBe(204);
      expect(out.headers.get("set-cookie")).toBeNull();
      expect(await rowOf(c.token)).toBeDefined();
    });

    it("says nothing about the preview in the sign-in methods", async () => {
      const r = await off.auth("/auth/methods");
      expect(r.status).toBe(200);
      expect(Object.keys(r.body).sort()).toEqual(["keyFirst", "password", "sso"]);
      expect((await t.auth("/auth/methods")).body.consolePreview).toBe(true);
    });
  });

  // ---------------------------------------------------------------- the key sign-in and the cookie

  describe("the key sign-in", () => {
    it("turns a typed key into a session in an HttpOnly, Secure, SameSite=Strict, host-only cookie; the answer carries no token", async () => {
      const r = await keySignIn(t.adminKey);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const set = r.headers.get("set-cookie")!;
      expect(set).toMatch(/^__Host-ga_console=ga_cc_[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
      expect(set).not.toMatch(/Domain|Max-Age|Expires/i);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(JSON.stringify(r.body)).not.toContain("ga_cc_");
      expect(JSON.stringify(r.body)).not.toContain(t.adminKey);
      expect(r.body.session).toMatchObject({ method: "key", factor: null, idleMinutes: 60, confirmWith: ["key"], actor: { type: "api_key", name: "bootstrap", email: null, role: "owner" }, tenantId: t.tenantId });
      expect(r.body.session.id).toMatch(/^ses_[\w-]{24}$/);
      const token = cookieOf(r)!;
      const me = await admin(token, r.body.session.id, "GET", "/me");
      expect(me.status, JSON.stringify(me.body)).toBe(200);
      expect(me.body).toMatchObject({ type: "api_key", role: "owner", tenantId: t.tenantId });
      // As the key does: 12 hours (CONSOLE_SESSION_HOURS), audited as the key.
      const row = await rowOf(token);
      expect(row).toMatchObject({ carrier: "cookie", method: "key", user_id: null });
      expect(row!.expires_at.getTime() - Date.now()).toBeGreaterThan(11.9 * 3600_000);
      const [a] = await t.sql`SELECT actor_type, action, changes FROM audit_log WHERE action = 'auth.key-session' ORDER BY at DESC LIMIT 1`;
      expect(a).toMatchObject({ actor_type: "api_key", changes: { via: "key" } });
    });

    it("gives one answer for every key that cannot sign in: wrong, revoked, an MCP key, a suspended organization", async () => {
      const revoked = generateAdminKey();
      const rid = await insertAdminKey(t.sql, t.tenantId, "old", revoked.hash, revoked.prefix);
      await t.sql`UPDATE admin_keys SET revoked_at = now() WHERE id = ${rid}`;
      const mcp = generateAdminKey(["mcp"]);
      await insertAdminKey(t.sql, t.tenantId, "mcp", mcp.hash, mcp.prefix, ["mcp"]);
      const other = await createTenant(t.sql, "Gone");
      await t.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${other}`;
      const sk = generateAdminKey();
      await insertAdminKey(t.sql, other, "s", sk.hash, sk.prefix);
      // A key of the admin kind whose scopes were narrowed to MCP.
      const narrowed = generateAdminKey();
      await insertAdminKey(t.sql, t.tenantId, "narrowed", narrowed.hash, narrowed.prefix, ["mcp"]);
      for (const key of ["ga_admin_wrong", revoked.key, mcp.key, narrowed.key, sk.key, "ga_cs_not_a_key"]) {
        const r = await keySignIn(key);
        expect(r.status, key.slice(0, 12)).toBe(401);
        expect(r.body.error.code).toBe("invalid_key");
        expect(r.headers.get("set-cookie")).toBeNull();
      }
    });

    it("takes the rule for calls that set the cookie: the console header, POST with JSON, an Origin present and equal", async () => {
      const cases: [string, Record<string, string | null>, number, string][] = [
        ["no Origin", { origin: null }, 403, "origin"],
        ["another Origin", { origin: "https://console.example.com.evil.example" }, 403, "origin"],
        ["Origin null", { origin: "null" }, 403, "origin"],
        ["no console header", { "x-m-ai-a-console": null }, 403, "console_header"],
        ["another site", { "sec-fetch-site": "cross-site" }, 403, "fetch_site"],
        ["a sibling host", { "sec-fetch-site": "same-site" }, 403, "fetch_site"],
        ["a form", { "content-type": "application/x-www-form-urlencoded" }, 415, "json_required"],
        ["text", { "content-type": "text/plain" }, 415, "json_required"],
      ];
      for (const [what, h, status, reason] of cases) {
        const r = await keySignIn(t.adminKey, { h });
        expect(r.status, what).toBe(status);
        expect(r.body.error.details.reason, what).toBe(reason);
        expect(r.headers.get("set-cookie"), what).toBeNull();
        expect(r.headers.get("cache-control"), what).toBe("no-store");
      }
      expect((await keySignIn(t.adminKey, { h: { "sec-fetch-site": null } })).status).toBe(200);
    });

    it("ends the session of the cookie it arrived with", async () => {
      const first = await keySignIn(t.adminKey);
      const old = cookieOf(first)!;
      const second = await keySignIn(t.adminKey, { cookie: old });
      expect(second.status).toBe(200);
      expect(await rowOf(old)).toBeUndefined();
      expect(await rowOf(cookieOf(second)!)).toBeDefined();
    });
  });

  // ---------------------------------------------------------------- the three checks

  describe("every request with the cookie", () => {
    it("passes with the console header, the session's id and a page of this origin, and is never cached", async () => {
      const m = await minted("viewer");
      const r = await admin(m.cookie, m.sid, "GET", "/me");
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ type: "user", id: m.userId, email: m.email, role: "viewer" });
      expect(r.headers.get("cache-control")).toBe("no-store");
      // Without Fetch Metadata and Origin (an http address that is not localhost, an older browser): the header alone.
      expect((await admin(m.cookie, m.sid, "GET", "/me", { h: { "sec-fetch-site": null } })).status).toBe(200);
      // An error answer too is never cached.
      const missing = await admin(m.cookie, m.sid, "GET", "/assistants/ast_nope");
      expect(missing.status).toBe(404);
      expect(missing.headers.get("cache-control")).toBe("no-store");
    });

    it("a download with its own cache rule (a visitor's attachment) is not stored either", async () => {
      const m = await minted("admin");
      const tenant = t.tenantId;
      await t.sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('ast_cookie', ${tenant}, 'A', 'Hi')`;
      await t.sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, identity_secret, features, theme) VALUES ('wgt_cookie', ${tenant}, 'ast_cookie', 'W', 'x', '{}', '{}')`;
      await t.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES ('cnv_cookie', ${tenant}, 'ast_cookie', 'wgt_cookie', 'anon:x', 'anonymous')`;
      await t.sql`INSERT INTO attachments (id, tenant_id, conversation_id, media_type, size, data) VALUES ('att_cookie', ${tenant}, 'cnv_cookie', 'image/png', 1, '\\x00')`;
      const r = await admin(m.cookie, m.sid, "GET", "/conversations/cnv_cookie/attachments/att_cookie");
      expect(r.status).toBe(200);
      expect(r.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
      expect(r.headers.get("cache-control")).toBe("no-store");
      // In Authorization, as before.
      const bearer = await t.app.request("/v1/admin/conversations/cnv_cookie/attachments/att_cookie", { headers: { authorization: `Bearer ${t.adminKey}` } });
      expect(bearer.headers.get("cache-control")).toBe("private, no-store");
    });

    it("check 1: refuses a request that does not come from the console's pages, reads and writes alike", async () => {
      const m = await minted("admin");
      for (const [method, path, body] of [
        ["GET", "/me", undefined],
        ["GET", "/assistants", undefined],
        ["POST", "/assistants", { name: "x" }],
        ["POST", "/logout", undefined],
      ] as const) {
        for (const [what, h, reason] of [
          ["no console header", { "x-m-ai-a-console": null }, "console_header"],
          ["a wrong console header", { "x-m-ai-a-console": "0" }, "console_header"],
          ["another site", { "sec-fetch-site": "cross-site" }, "fetch_site"],
          ["a sibling host name", { "sec-fetch-site": "same-site" }, "fetch_site"],
          ["typed address", { "sec-fetch-site": "none" }, "fetch_site"],
          ["Origin null", { origin: "null" }, "origin"],
          ["a look-alike Origin", { origin: "https://console.example.com.evil.example" }, "origin"],
          ["http Origin", { origin: "http://console.example.com" }, "origin"],
        ] as const) {
          const r = await admin(m.cookie, m.sid, method, path, { body, h });
          expect(r.status, `${what}: ${method} ${path}`).toBe(403);
          expect(r.body.error.details.reason, what).toBe(reason);
          expect(r.headers.get("cache-control"), what).toBe("no-store");
        }
      }
      expect(await rowOf(m.cookie)).toBeDefined();
    });

    it("check 1: the multipart upload route takes no form from another page", async () => {
      const m = await minted("admin");
      const form = new FormData();
      form.append("file", new Blob(["hello"], { type: "text/plain" }), "a.txt");
      const r = await t.app.request("/v1/admin/sources/src_x/files", { method: "POST", headers: { cookie: `${NAME}=${m.cookie}`, "x-m-ai-a-session": m.sid, origin: ORIGIN }, body: form }).then(parse);
      expect(r.status).toBe(403);
      expect(r.body.error.details.reason).toBe("console_header");
    });

    it("check 1: a browser extension's own page can neither keep the session alive nor confirm, and a framed page's request reads nothing", async () => {
      const signedIn = await keySignIn(t.adminKey);
      const cookie = cookieOf(signedIn)!;
      const sid = signedIn.body.session.id as string;
      await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '5 minutes' WHERE token_hash = ${sha256(cookie)}`;
      const ext = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
      const confirm = { method: "POST", path: "/v1/admin/keys", body: { name: "from an extension", scopes: ["admin"] }, key: t.adminKey };
      for (const [path, body] of [["/session/keep-alive", undefined], ["/session/confirm", confirm]] as const) {
        for (const [what, h, reason] of [
          // What Chrome and Edge send from an extension's page (measured in a frame trial, version 159 of both).
          ["an extension's page", { origin: ext, "sec-fetch-site": "none" }, "fetch_site"],
          ["an extension's Origin", { origin: ext }, "origin"],
          ["no site (Sec-Fetch-Site: none)", { "sec-fetch-site": "none" }, "fetch_site"],
        ] as const) {
          const r = await admin(cookie, sid, "POST", path, { body, h });
          expect(r.status, `${what}: ${path}`).toBe(403);
          expect(r.body.error.details.reason, `${what}: ${path}`).toBe(reason);
        }
      }
      // A page framed somewhere: its navigation may carry the cookie, never the console's header.
      const framed = await admin(cookie, null, "GET", "/me", { h: { "x-m-ai-a-console": null, "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" } });
      expect(framed.status).toBe(403);
      expect(framed.body.error.details.reason).toBe("console_header");
      // None of them counted as use, and none left a proof.
      expect((await rowOf(cookie))!.last_seen_at.getTime()).toBeLessThan(Date.now() - 4 * 60_000);
      expect(await t.sql`SELECT 1 FROM console_session_proofs WHERE token_hash = ${sha256(cookie)}`).toHaveLength(0);
      // The same calls from the console's page go through.
      expect((await admin(cookie, sid, "POST", "/session/confirm", { body: confirm })).status).toBe(204);
      expect((await admin(cookie, sid, "POST", "/session/keep-alive")).status).toBe(204);
      expect((await rowOf(cookie))!.last_seen_at.getTime()).toBeGreaterThan(Date.now() - 60_000);
    });

    it("check 2: a request naming another session, or none, is refused with the session that is there now", async () => {
      const m = await minted("editor");
      for (const id of ["ses_someoneelse0000000000000", null]) {
        for (const [method, path] of [["GET", "/me"], ["POST", "/assistants"], ["DELETE", "/assistants/ast_x"]] as const) {
          const r = await admin(m.cookie, id, method, path, { body: method === "POST" ? { name: "x" } : undefined });
          expect(r.status, `${id} ${method} ${path}`).toBe(409);
          expect(r.body.error.details).toMatchObject({ reason: "session_changed", session: { id: m.sid, actor: { type: "user", email: m.email, role: "editor" }, tenantId: t.tenantId } });
          expect(r.headers.get("cache-control")).toBe("no-store");
          expect(r.headers.get("set-cookie")).toBeNull();
        }
      }
      expect(await t.sql`SELECT 1 FROM assistants WHERE name = 'x'`).toHaveLength(0);
    });

    it("check 3: an expired, idle or ended session, a disabled person or a suspended organization is refused", async () => {
      const cases: [string, (m: Awaited<ReturnType<typeof minted>>) => Promise<unknown>][] = [
        ["expired", (m) => t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE token_hash = ${sha256(m.cookie)}`],
        ["idle past 60 minutes", (m) => t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '61 minutes' WHERE token_hash = ${sha256(m.cookie)}`],
        ["ended", (m) => t.sql`DELETE FROM console_sessions WHERE token_hash = ${sha256(m.cookie)}`],
        ["disabled", (m) => t.sql`UPDATE console_users SET disabled = true WHERE id = ${m.userId}`],
      ];
      for (const [what, change] of cases) {
        const m = await minted("editor");
        expect((await admin(m.cookie, m.sid, "GET", "/me")).status, what).toBe(200);
        await change(m);
        const r = await admin(m.cookie, m.sid, "GET", "/me");
        expect(r.status, what).toBe(401);
        expect(r.body.error.details.reason, what).toBe("session_ended");
        expect(r.headers.get("cache-control"), what).toBe("no-store");
        // The page clears what it holds and asks to sign in again; the cookie stays: a late answer to a request sent
        // with an old cookie would otherwise delete the one of a session started meanwhile in another tab.
        expect(r.headers.get("set-cookie"), what).toBeNull();
      }
    });

    it("check 3: a password session ends when passwords are turned off, a single sign-on session does not", async () => {
      const pw = await minted("editor", "password");
      const sso = await minted("editor", "sso");
      await t.sql`UPDATE tenants SET local_passwords = false WHERE id = ${t.tenantId}`;
      try {
        expect((await admin(pw.cookie, pw.sid, "GET", "/me")).status).toBe(401);
        expect((await admin(sso.cookie, sso.sid, "GET", "/me")).status).toBe(200);
      } finally {
        await t.sql`UPDATE tenants SET local_passwords = true WHERE id = ${t.tenantId}`;
      }
    });

    it("check 3: a suspended organization ends its people's and its keys' sessions", async () => {
      const m = await minted("editor");
      const key = cookieOf(await keySignIn(t.adminKey))!;
      const keyId = (await rowOf(key))!.public_id;
      await t.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${t.tenantId}`;
      try {
        expect((await admin(m.cookie, m.sid, "GET", "/me")).status).toBe(401);
        expect((await admin(key, keyId, "GET", "/me")).status).toBe(401);
      } finally {
        await t.sql`UPDATE tenants SET status = 'active' WHERE id = ${t.tenantId}`;
      }
    });

    it("check 3: a key's session ends when the key is revoked (and its rows go)", async () => {
      const k = generateAdminKey();
      const kid = await insertAdminKey(t.sql, t.tenantId, "temp", k.hash, k.prefix);
      const r = await keySignIn(k.key);
      const token = cookieOf(r)!;
      expect((await admin(token, r.body.session.id, "GET", "/me")).status).toBe(200);
      expect((await t.admin("DELETE", `/keys/${kid}`)).status).toBe(204);
      expect((await admin(token, r.body.session.id, "GET", "/me")).status).toBe(401);
      expect(await rowOf(token)).toBeUndefined();
    });

    it("check 3: a key revoked or narrowed by any other path (an older server, the database) ends its sessions too", async () => {
      for (const change of ["revoked", "mcp only"] as const) {
        const k = generateAdminKey();
        const kid = await insertAdminKey(t.sql, t.tenantId, change, k.hash, k.prefix);
        const r = await keySignIn(k.key);
        const token = cookieOf(r)!;
        expect((await admin(token, r.body.session.id, "GET", "/me")).status, change).toBe(200);
        if (change === "revoked") await t.sql`UPDATE admin_keys SET revoked_at = now() WHERE id = ${kid}`;
        else await t.sql`UPDATE admin_keys SET scopes = '{mcp}' WHERE id = ${kid}`;
        const after = await admin(token, r.body.session.id, "GET", "/me");
        expect(after.status, change).toBe(401);
        expect(after.body.error.details.reason, change).toBe("session_ended");
      }
    });

    it("the idle limit can be turned off (0); the overall expiry still applies", async () => {
      const zero = await consoleApp(DB!, { CONSOLE_PREVIEW: "true", CONSOLE_IDLE_MINUTES: "0" }, { keepSchema: true });
      try {
        const u = await zero.user("editor");
        const c = await createCookieSession(zero.sql, { userId: u.id }, { method: "sso", factor: null, hours: 1, ip: null, userAgent: null });
        await zero.sql`UPDATE console_sessions SET last_seen_at = now() - interval '10 hours' WHERE token_hash = ${sha256(c.token)}`;
        expect((await page(zero, c.token, "GET", "/v1/admin/me", { id: c.publicId })).status).toBe(200);
        await zero.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE token_hash = ${sha256(c.token)}`;
        expect((await page(zero, c.token, "GET", "/v1/admin/me", { id: c.publicId })).status).toBe(401);
      } finally {
        await zero.close();
      }
    });

    it("with Authorization, the request is handled as before and the cookie is ignored", async () => {
      const m = await minted("viewer");
      // A key in Authorization with a viewer's cookie beside it: the key acts, the cookie's checks do not apply.
      const r = await page(t, m.cookie, "GET", "/v1/admin/me", { h: { authorization: `Bearer ${t.adminKey}`, "x-m-ai-a-console": null } });
      expect(r.status).toBe(200);
      expect(r.body.type).toBe("api_key");
      expect(r.headers.get("cache-control")).toBeNull();
      // An empty Authorization is the classic answer, not the cookie.
      const empty = await page(t, m.cookie, "GET", "/v1/admin/me", { id: m.sid, h: { authorization: "Bearer" } });
      expect(empty.status).toBe(400);
    });

    it("a person limited to some sites sees only those, as in Authorization (1.0.51)", async () => {
      const assistantId = (await t.admin("POST", "/assistants", { name: "Scope" })).body.id as string;
      const site = async (name: string) => (await t.admin("POST", "/widgets", { assistantId, name })).body.widget.id as string;
      const mine = await site("Scope, own site");
      const other = await site("Scope, other site");
      const conversation = async (widgetId: string) => {
        const id = newId("conv");
        await t.sql`INSERT INTO conversations ${t.sql({ id, tenant_id: t.tenantId, assistant_id: assistantId, widget_id: widgetId, subject_id: "anon:scope", subject_kind: "anonymous", title: "Scope" })}`;
        return id;
      };
      const seen = await conversation(mine);
      const hidden = await conversation(other);
      const u = await t.user("agent");
      await t.sql`UPDATE console_users SET widget_scope = ${[mine]} WHERE id = ${u.id}`;
      const c = await createCookieSession(t.sql, { userId: u.id }, { method: "sso", factor: null, hours: 2, ip: null, userAgent: null });
      const ours = (r: Res) => (r.body.items as { id: string }[]).map((x) => x.id).filter((id) => id === seen || id === hidden);

      expect((await admin(c.token, c.publicId, "GET", "/me")).body.widgetScope).toEqual([mine]);
      const list = await admin(c.token, c.publicId, "GET", "/conversations?limit=100");
      expect(list.status).toBe(200);
      expect(ours(list)).toEqual([seen]);
      expect((await admin(c.token, c.publicId, "GET", `/conversations/${seen}`)).status).toBe(200);
      expect((await admin(c.token, c.publicId, "GET", `/conversations/${hidden}`)).status).toBe(404);
      // The same person in Authorization: the same answers.
      expect(ours(await t.call(u.token, "GET", "/conversations?limit=100"))).toEqual([seen]);
      expect((await t.call(u.token, "GET", `/conversations/${hidden}`)).status).toBe(404);
    });

    it("carries a session one way only: a cookie token in Authorization, a bearer token in the cookie, are refused", async () => {
      const m = await minted("admin");
      const asBearer = await t.call(m.cookie, "GET", "/me");
      expect(asBearer.status).toBe(401);
      const u = await t.user("admin");
      const asCookie = await admin(u.token, null, "GET", "/me");
      expect(asCookie.status).toBe(401);
      expect(asCookie.body.error.details.reason).toBe("session_ended");
      // The bearer row is still a bearer row: it works in Authorization.
      expect((await t.call(u.token, "GET", "/me")).status).toBe(200);
    });

    it("carries a session one way even when its token has the other's shape: the row says how it is carried", async () => {
      const u = await t.user("admin");
      // A bearer row whose token looks like a cookie's, and a cookie row whose token looks like a bearer's.
      const cookieShaped = `ga_cc_${randomToken(32)}`;
      const bearerShaped = `ga_cs_${randomToken(32)}`;
      await t.sql`INSERT INTO console_sessions (token_hash, user_id, public_id, expires_at, method, carrier) VALUES
        (${sha256(cookieShaped)}, ${u.id}, ${"ses_" + randomToken(18)}, now() + interval '1 hour', 'sso', 'bearer'),
        (${sha256(bearerShaped)}, ${u.id}, ${"ses_" + randomToken(18)}, now() + interval '1 hour', 'sso', 'cookie')`;
      const id = (await rowOf(cookieShaped))!.public_id;
      const asCookie = await admin(cookieShaped, id, "GET", "/me");
      expect(asCookie.status).toBe(401);
      expect(asCookie.body.error.details.reason).toBe("session_ended");
      expect((await t.call(bearerShaped, "GET", "/me")).status).toBe(401);
      expect(await findCookieSession(t.sql, cookieShaped, 0)).toBeNull();
      // A cookie row with a token of the bearer kind: the cookie's token has its own prefix, so it is not even looked up.
      const asOwnCookie = await admin(bearerShaped, (await rowOf(bearerShaped))!.public_id, "GET", "/me");
      expect(asOwnCookie.status).toBe(401);
      expect(asOwnCookie.body.error.details.reason).toBe("session_ended");
    });

    it("refuses two cookies of the session's name (which one is ours cannot be told); reads only the name of its own address", async () => {
      const a = await minted("admin");
      const b = await minted("viewer");
      const r = await page(t, null, "GET", "/v1/admin/me", { id: a.sid, h: { cookie: `${NAME}=${a.cookie}; ${NAME}=${b.cookie}` } });
      expect(r.status).toBe(400);
      expect(r.body.error.details.reason).toBe("cookie_ambiguous");
      const probe = await page(t, null, "GET", "/auth/console-session", { h: { cookie: `${NAME}=${b.cookie}; other=1; ${NAME}=${a.cookie}` } });
      expect(probe.status).toBe(400);
      // The http name on an https server: not ours, so no cookie (the classic answer).
      const http = await page(t, null, "GET", "/v1/admin/me", { id: a.sid, h: { cookie: `ga_console=${a.cookie}` } });
      expect(http.status).toBe(401);
      expect(http.body.error.message).toBe("missing admin key");
    });

    it("reads the Cookie header as the standard writes it: a space or a tab around a name or a value is not part of it, any other byte is", async () => {
      const m = await minted("viewer");
      const server = serve({ fetch: t.app.fetch, hostname: "127.0.0.1", port: 0 });
      await once(server, "listening");
      /** The answer to GET /v1/admin/me with this Cookie header, on a socket: one byte for each character. */
      const ask = async (cookie: string) => {
        const socket = connect((server.address() as AddressInfo).port, "127.0.0.1");
        socket.write(Buffer.from(`GET /v1/admin/me HTTP/1.1\r\nHost: console.example.com\r\nConnection: close\r\nX-M-AI-A-Console: 1\r\nX-M-AI-A-Session: ${m.sid}\r\nCookie: ${cookie}\r\n\r\n`, "latin1"));
        let text = "";
        for await (const part of socket) text += (part as Buffer).toString("latin1");
        const about = text.includes(m.email) ? "signed in" : text.includes("missing admin key") ? "no session cookie" : text.includes("session_ended") ? "an unknown session" : text;
        return [Number(text.slice(9, 12)), about];
      };
      const byte = "\u00a0";
      try {
        for (const cookie of [`${NAME}=${m.cookie}`, `other=1; \t ${NAME}\t =\t ${m.cookie} \t; more=2`, `${NAME}="${m.cookie}"`]) expect([cookie, ...(await ask(cookie))]).toEqual([cookie, 200, "signed in"]);
        // Another name: this server's cookie is not there, alone or beside the real one.
        for (const cookie of [`${byte}${NAME}=${m.cookie}`, `other=1;${byte}${NAME}=${m.cookie}`, `other=1; ${byte} ${NAME}=${m.cookie}`, `${NAME}${byte}=${m.cookie}`]) {
          expect([cookie, ...(await ask(cookie))]).toEqual([cookie, 401, "no session cookie"]);
          expect([cookie, ...(await ask(`${cookie}; ${NAME}=${m.cookie}`))]).toEqual([cookie, 200, "signed in"]);
        }
        // Another value: no session has it.
        for (const cookie of [`${NAME}=${byte}${m.cookie}`, `${NAME}=${m.cookie}${byte}`]) expect([cookie, ...(await ask(cookie))]).toEqual([cookie, 401, "an unknown session"]);
      } finally {
        server.close();
      }
    });
  });

  // ---------------------------------------------------------------- the probe

  describe("the probe", () => {
    it("says who the cookie is, or null, from the console's pages only; a console page opening counts as use", async () => {
      const none = await page(t, null, "GET", "/auth/console-session");
      expect(none.status).toBe(200);
      expect(none.body).toEqual({ session: null });
      expect(none.headers.get("cache-control")).toBe("no-store");
      const m = await minted("admin");
      await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '10 minutes' WHERE token_hash = ${sha256(m.cookie)}`;
      const r = await page(t, m.cookie, "GET", "/auth/console-session");
      expect(r.status).toBe(200);
      expect(r.body.session).toMatchObject({ id: m.sid, method: "sso", confirmWith: [], actor: { type: "user", email: m.email, role: "admin" } });
      expect(JSON.stringify(r.body)).not.toContain("ga_cc_");
      const [row] = await t.sql<{ recent: boolean }[]>`SELECT last_seen_at > now() - interval '1 minute' AS recent FROM console_sessions WHERE token_hash = ${sha256(m.cookie)}`;
      expect(row!.recent).toBe(true);
      for (const [h, reason] of [[{ "x-m-ai-a-console": null }, "console_header"], [{ "sec-fetch-site": "cross-site" }, "fetch_site"], [{ origin: "https://evil.example" }, "origin"]] as const) {
        const bad = await page(t, m.cookie, "GET", "/auth/console-session", { h });
        expect(bad.status).toBe(403);
        expect(bad.body.error.details.reason).toBe(reason);
      }
      await t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE token_hash = ${sha256(m.cookie)}`;
      expect((await page(t, m.cookie, "GET", "/auth/console-session")).body).toEqual({ session: null });
    });
  });

  // ---------------------------------------------------------------- the hand-over

  describe("the hand-over", () => {
    it("moves a password session into the cookie with its expiry, method and factor, and ends the bearer session in the same transaction", async () => {
      const p = await totpPerson();
      const before = (await t.sql<{ expires_at: Date; factor: string }[]>`SELECT expires_at, factor FROM console_sessions WHERE token_hash = ${sha256(p.bearer)}`)[0]!;
      expect(before.factor).toBe("totp");
      const r = await handover(p.bearer);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.session).toMatchObject({ method: "password", factor: "totp", confirmWith: ["totp"], actor: { type: "user", id: p.id, email: p.email } });
      expect(new Date(r.body.session.expiresAt).getTime()).toBe(before.expires_at.getTime());
      expect(JSON.stringify(r.body)).not.toMatch(/ga_c[sc]_/);
      const token = cookieOf(r)!;
      expect((await rowOf(token))!).toMatchObject({ method: "password", factor: "totp", carrier: "cookie", user_id: p.id });
      expect((await rowOf(token))!.expires_at.getTime()).toBe(before.expires_at.getTime());
      // The token left in tab storage is dead; the cookie works.
      expect((await t.call(p.bearer, "GET", "/me")).status).toBe(401);
      expect(await rowOf(p.bearer)).toBeUndefined();
      expect((await admin(token, r.body.session.id, "GET", "/me")).status).toBe(200);
      // Once: the same token again is refused.
      const again = await handover(p.bearer);
      expect(again.status).toBe(401);
      expect(again.body.error.details.reason).toBe("credential_invalid");
      const [a] = await t.sql`SELECT changes FROM audit_log WHERE action = 'auth.console-handover' AND actor_id = ${p.id}`;
      expect(a!.changes).toEqual({ method: "password", factor: "totp" });
    });

    it("two hand-overs of one token at once: one gets the cookie, the other nothing", async () => {
      const p = await passwordPerson();
      const [a, b] = await Promise.all([handover(p.bearer), handover(p.bearer)]);
      expect([a.status, b.status].sort()).toEqual([200, 401]);
      expect(await t.sql`SELECT 1 FROM console_sessions WHERE user_id = ${p.id} AND carrier = 'cookie'`).toHaveLength(1);
      expect(await rowOf(p.bearer)).toBeUndefined();
    });

    it("hands over a person without a second factor (the password confirms), and a key", async () => {
      const p = await passwordPerson();
      const r = await handover(p.bearer);
      expect(r.status).toBe(200);
      expect(r.body.session).toMatchObject({ method: "password", factor: null, confirmWith: ["password"] });
      const k = await handover(t.adminKey);
      expect(k.status).toBe(200);
      expect(k.body.session).toMatchObject({ method: "key", confirmWith: ["key"], actor: { type: "api_key" } });
      const [audit] = await t.sql`SELECT changes FROM audit_log WHERE action = 'auth.key-session' ORDER BY at DESC LIMIT 1`;
      expect(audit!.changes).toEqual({ via: "handover" });
    });

    it("refuses in this version a sign-in that could not confirm actions again: single sign-on, a passkey as the only factor; it stays as it was", async () => {
      const sso = await t.user("admin");
      const r = await handover(sso.token);
      expect(r.status).toBe(409);
      expect(r.body.error.details.reason).toBe("confirm_unavailable");
      expect(r.headers.get("set-cookie")).toBeNull();
      expect((await t.call(sso.token, "GET", "/me")).status).toBe(200);
      const p = await passwordPerson();
      await t.sql`INSERT INTO console_passkeys (id, user_id, credential_id, public_key, counter, rp_id, name) VALUES ('psk_x1', ${p.id}, 'cred-x1', '\\x00', 0, 'console.example.com', 'Laptop')`;
      const pk = await handover(p.bearer);
      expect(pk.status).toBe(409);
      expect((await t.call(p.bearer, "GET", "/me")).status).toBe(200);
      // Each refusal is recorded for its person, though the hand-over itself was rolled back.
      const denied = await t.sql`SELECT actor_id, changes FROM audit_log WHERE action = 'auth.console-handover-denied' AND actor_id IN (${sso.id}, ${p.id}) ORDER BY at`;
      expect(denied.map((x) => [x.actor_id, x.changes.reason])).toEqual([[sso.id, "confirm_unavailable"], [p.id, "confirm_unavailable"]]);
      expect(await t.sql`SELECT 1 FROM audit_log WHERE action = 'auth.console-handover' AND actor_id IN (${sso.id}, ${p.id})`).toHaveLength(0);
    });

    it("refuses a session that is no longer alive: ended, expired, a password session after passwords were turned off", async () => {
      const p = await passwordPerson();
      await t.sql`UPDATE tenants SET local_passwords = false WHERE id = ${t.tenantId}`;
      try {
        expect((await handover(p.bearer)).status).toBe(401);
      } finally {
        await t.sql`UPDATE tenants SET local_passwords = true WHERE id = ${t.tenantId}`;
      }
      const q = await passwordPerson();
      await t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE token_hash = ${sha256(q.bearer)}`;
      expect((await handover(q.bearer)).status).toBe(401);
      // Disabled after signing in (the classic session would be refused at its next request too).
      const d = await passwordPerson();
      await t.sql`UPDATE console_users SET disabled = true WHERE id = ${d.id}`;
      expect((await handover(d.bearer)).status).toBe(401);
      expect(await t.sql`SELECT 1 FROM console_sessions WHERE user_id = ${d.id} AND carrier = 'cookie'`).toHaveLength(0);
    });

    it("answers only to a bearer credential, under the rule for calls that set the cookie", async () => {
      const m = await minted("admin");
      // The cookie instead of a bearer credential.
      const r = await handover(null, { cookie: m.cookie });
      expect(r.status).toBe(401);
      expect(r.body.error.details.reason).toBe("credential_invalid");
      const p = await passwordPerson();
      for (const [h, status] of [[{ origin: null }, 403], [{ "x-m-ai-a-console": null }, 403], [{ "content-type": "text/plain" }, 415]] as const) {
        expect((await handover(p.bearer, { h })).status).toBe(status);
      }
      // Still alive after those refusals.
      expect((await t.call(p.bearer, "GET", "/me")).status).toBe(200);
    });

    it("ends the session of the cookie it arrived with; a role change then ends the new one", async () => {
      const m = await minted("editor");
      const p = await passwordPerson();
      const r = await handover(p.bearer, { cookie: m.cookie });
      expect(r.status).toBe(200);
      expect(await rowOf(m.cookie)).toBeUndefined();
      const token = cookieOf(r)!;
      expect((await t.admin("PATCH", `/users/${p.id}`, { role: "viewer" })).status).toBe(200);
      expect((await admin(token, r.body.session.id, "GET", "/me")).status).toBe(401);
    });
  });

  // ---------------------------------------------------------------- keep-alive and sign out

  describe("keep-alive and sign out", () => {
    it("the keep-alive writes the session's last use", async () => {
      const m = await minted("viewer");
      await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '30 minutes' WHERE token_hash = ${sha256(m.cookie)}`;
      const r = await admin(m.cookie, m.sid, "POST", "/session/keep-alive");
      expect(r.status).toBe(204);
      expect(r.headers.get("cache-control")).toBe("no-store");
      const s = await findCookieSession(t.sql, m.cookie, 1);
      expect(s?.publicId).toBe(m.sid);
    });

    it("use never renews the session: a read, a write, the probe and the keep-alive leave its expiry as it was", async () => {
      const m = await minted("admin");
      const [{ expires_at: before }] = await t.sql<{ expires_at: Date }[]>`SELECT expires_at FROM console_sessions WHERE token_hash = ${sha256(m.cookie)}`;
      for (const [what, call] of [
        ["a read", () => admin(m.cookie, m.sid, "GET", "/me")],
        ["a write", () => admin(m.cookie, m.sid, "POST", "/assistants", { body: { name: "Kept as it was" } })],
        ["the probe", () => page(t, m.cookie, "GET", "/auth/console-session")],
        ["the keep-alive", () => admin(m.cookie, m.sid, "POST", "/session/keep-alive")],
      ] as const) {
        // Last used long enough ago that this use is recorded.
        await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '5 minutes' WHERE token_hash = ${sha256(m.cookie)}`;
        expect((await call()).status, what).toBeLessThan(300);
        const [row] = await t.sql<{ expires_at: Date; recent: boolean }[]>`
          SELECT expires_at, last_seen_at > now() - interval '1 minute' AS recent FROM console_sessions WHERE token_hash = ${sha256(m.cookie)}`;
        expect(row, what).toEqual({ expires_at: before, recent: true });
      }
    });

    it("sign out ends the session and clears the cookie", async () => {
      const m = await minted("viewer");
      const r = await admin(m.cookie, m.sid, "POST", "/logout");
      expect(r.status).toBe(204);
      expect(r.headers.get("set-cookie")).toMatch(/^__Host-ga_console=; Max-Age=0; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
      expect(await rowOf(m.cookie)).toBeUndefined();
      expect((await admin(m.cookie, m.sid, "GET", "/me")).status).toBe(401);
    });

    it("a sign out asked again in the background ends the session it names and says nothing about the browser's cookie", async () => {
      const m = await minted("viewer");
      const r = await admin(m.cookie, m.sid, "POST", "/logout", { h: { "x-m-ai-a-keep-cookie": "1" } });
      expect([r.status, r.headers.get("set-cookie")]).toEqual([204, null]);
      expect(await rowOf(m.cookie)).toBeUndefined();
      expect((await admin(m.cookie, m.sid, "GET", "/me")).status).toBe(401);
      // Somebody else signed in meanwhile: their session is not the one named, and nothing of it ends.
      const next = await minted("viewer");
      const late = await admin(next.cookie, m.sid, "POST", "/logout", { h: { "x-m-ai-a-keep-cookie": "1" } });
      expect([late.status, late.headers.get("set-cookie")]).toEqual([409, null]);
      expect((await admin(next.cookie, next.sid, "GET", "/me")).status).toBe(200);
    });

    it("a key's session signs out without touching the key", async () => {
      const r = await keySignIn(t.adminKey);
      const token = cookieOf(r)!;
      expect((await admin(token, r.body.session.id, "POST", "/logout")).status).toBe(204);
      expect(await rowOf(token)).toBeUndefined();
      expect((await t.admin("GET", "/me")).status).toBe(200);
    });
  });

  // ---------------------------------------------------------------- My account and the audit log

  describe("My account and the audit log", () => {
    it("lists the session in the browser among the person's sessions, marked, and the current one as current", async () => {
      const p = await passwordPerson();
      const r = await handover(p.bearer);
      const token = cookieOf(r)!;
      // A classic session beside it, from a sign-in after the hand-over.
      const again = await t.auth("/auth/password", { email: p.email, password: PW }, { ip: ip() });
      expect(again.body.next).toBe("done");
      const mine = await admin(token, r.body.session.id, "GET", "/me/security");
      expect(mine.status).toBe(200);
      const browser = mine.body.sessions.filter((x: { browser?: boolean }) => x.browser);
      expect(browser).toEqual([expect.objectContaining({ id: r.body.session.id, current: true, method: "password", browser: true })]);
      const classic = mine.body.sessions.filter((x: { browser?: boolean }) => !x.browser);
      expect(classic.length).toBeGreaterThan(0);
      for (const x of classic) {
        expect(x.current).toBe(false);
        expect(x.id).toMatch(/^ses_/);
      }
      // Past the idle limit it is gone from the list even before the purge.
      await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '61 minutes' WHERE token_hash = ${sha256(token)}`;
      const after = await t.call(again.body.token, "GET", "/me/security");
      expect(after.body.sessions.some((x: { browser?: boolean }) => x.browser)).toBe(false);
    });

    it("marks a classic sign-in of a person who has a live session in a browser", async () => {
      const p = await passwordPerson();
      const before = await t.sql<{ changes: any }[]>`SELECT changes FROM audit_log WHERE actor_id = ${p.id} AND action = 'auth.login' ORDER BY at`;
      expect(before.map((x) => x.changes)).toEqual([{ method: "password", factor: null }]);
      expect((await handover(p.bearer)).status).toBe(200);
      expect((await t.auth("/auth/password", { email: p.email, password: PW }, { ip: ip() })).body.next).toBe("done");
      const after = await t.sql<{ changes: any }[]>`SELECT changes FROM audit_log WHERE actor_id = ${p.id} AND action = 'auth.login' ORDER BY at`;
      expect(after.map((x) => x.changes)).toEqual([{ method: "password", factor: null }, { method: "password", factor: null, browserSession: true }]);
      // Past the idle limit that session no longer counts, even before the purge removes it.
      await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '61 minutes' WHERE user_id = ${p.id} AND carrier = 'cookie'`;
      expect((await t.auth("/auth/password", { email: p.email, password: PW }, { ip: ip() })).body.next).toBe("done");
      const idle = await t.sql<{ changes: any }[]>`SELECT changes FROM audit_log WHERE actor_id = ${p.id} AND action = 'auth.login' ORDER BY at`;
      expect(idle.at(-1)!.changes).toEqual({ method: "password", factor: null });
    });
  });

  // ---------------------------------------------------------------- the purge

  describe("the hourly purge", () => {
    it("removes cookie sessions past the idle limit and used proofs' leftovers, and leaves classic sessions to their expiry", async () => {
      const idle = await minted("viewer");
      const fresh = await minted("viewer");
      const classic = await t.user("viewer");
      await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '2 hours' WHERE token_hash IN (${sha256(idle.cookie)}, ${sha256(classic.token)})`;
      await t.sql`INSERT INTO console_session_proofs (token_hash, method, path, body_digest, expires_at) VALUES
        (${sha256(fresh.cookie)}, 'POST', '/v1/admin/keys', '\\x00', now() - interval '1 second'),
        (${sha256(fresh.cookie)}, 'POST', '/v1/admin/users', '\\x00', now() + interval '1 minute')`;
      await purgeSessions(t.sql, 60);
      expect(await rowOf(idle.cookie)).toBeUndefined();
      expect(await rowOf(fresh.cookie)).toBeDefined();
      expect(await rowOf(classic.token)).toBeDefined();
      expect((await t.sql`SELECT path FROM console_session_proofs WHERE token_hash = ${sha256(fresh.cookie)}`).map((x) => x.path)).toEqual(["/v1/admin/users"]);
      // 0: no idle limit.
      const other = await minted("viewer");
      await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '2 hours' WHERE token_hash = ${sha256(other.cookie)}`;
      await purgeSessions(t.sql, 0);
      expect(await rowOf(other.cookie)).toBeDefined();
    });
  });

  // ---------------------------------------------------------------- plain http

  describe("on a plain http address", () => {
    it("names the cookie without the prefix and without Secure, and reads only that name", async () => {
      const h = await consoleApp(DB!, { CONSOLE_PREVIEW: "true", PUBLIC_BASE_URL: "http://console.internal.example" }, { keepSchema: true });
      try {
        const origin = "http://console.internal.example";
        const r = await page(h, null, "POST", "/auth/console-session/key", { body: { key: h.adminKey }, h: { origin, "sec-fetch-site": null } });
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.headers.get("set-cookie")).toMatch(/^ga_console=ga_cc_[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict$/);
        const token = /ga_console=(ga_cc_[\w-]+)/.exec(r.headers.get("set-cookie")!)![1]!;
        // A same-origin GET over http: no Fetch Metadata, no Origin; the console header is enough.
        const get = (cookie: string) =>
          h.app.request("/v1/admin/me", { headers: { cookie, "x-m-ai-a-console": "1", "x-m-ai-a-session": r.body.session.id } }).then(parse);
        expect((await get(`ga_console=${token}`)).status).toBe(200);
        expect((await get(`__Host-ga_console=${token}`)).body.error.message).toBe("missing admin key");
        // The https origin is another origin here.
        const post = await h.app.request("/v1/admin/logout", { method: "POST", headers: { cookie: `ga_console=${token}`, "x-m-ai-a-console": "1", "x-m-ai-a-session": r.body.session.id, origin: ORIGIN } }).then(parse);
        expect(post.status).toBe(403);
        const out = await h.app.request("/v1/admin/logout", { method: "POST", headers: { cookie: `ga_console=${token}`, "x-m-ai-a-console": "1", "x-m-ai-a-session": r.body.session.id, origin } });
        expect(out.status).toBe(204);
        expect(out.headers.get("set-cookie")).toBe("ga_console=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict");
      } finally {
        await h.close();
      }
    });

    it("in production makes no session in the cookie there, and does on https or on this machine's own address", async () => {
      const signIns = async (address: string) => {
        const h = await consoleApp(DB!, { CONSOLE_PREVIEW: "true", NODE_ENV: "production", PUBLIC_BASE_URL: address }, { keepSchema: true });
        try {
          const origin = new URL(address).origin;
          const h1 = { origin, "sec-fetch-site": null };
          const key = await page(h, null, "POST", "/auth/console-session/key", { body: { key: h.adminKey }, h: h1 });
          const handedOver = await page(h, null, "POST", "/auth/console-session/handover", { body: {}, h: { ...h1, authorization: `Bearer ${h.adminKey}` } });
          // The classic console, with its credential in Authorization, is not affected.
          const classic = await h.call(h.adminKey, "GET", "/me");
          return { key, handedOver, classic: classic.status };
        } finally {
          await h.close();
        }
      };
      const cookies = async () => (await t.sql`SELECT count(*)::int AS n FROM console_sessions WHERE carrier = 'cookie'`)[0]!.n;
      const before = await cookies();
      const http = await signIns("http://console.internal.example");
      for (const r of [http.key, http.handedOver]) {
        expect(r.status, JSON.stringify(r.body)).toBe(403);
        expect(r.body.error.details.reason).toBe("https_required");
        expect(r.headers.get("set-cookie")).toBeNull();
      }
      expect(http.classic).toBe(200);
      expect(await cookies()).toBe(before);
      // The scheme counts, however it is written.
      for (const address of ["https://console.internal.example", "HTTPS://Console.internal.example", "http://localhost:44209"]) {
        const r = await signIns(address);
        expect([r.key.status, r.handedOver.status, r.classic], address).toEqual([200, 200, 200]);
        const secure = /^https:/i.test(address);
        for (const a of [r.key, r.handedOver]) expect([address, /^__Host-ga_console=/.test(a.headers.get("set-cookie") ?? ""), /; Secure/.test(a.headers.get("set-cookie") ?? "")]).toEqual([address, secure, secure]);
      }
    });
  });

  // ---------------------------------------------------------------- nowhere else

  describe("the cookie is read nowhere else", () => {
    it("not on /mcp, the platform API, the public widget API or the other /auth routes", async () => {
      const k = cookieOf(await keySignIn(t.adminKey))!;
      const cookie = `${NAME}=${k}`;
      const h = { cookie, "x-m-ai-a-console": "1", origin: ORIGIN, "content-type": "application/json" };
      const mcp = await t.app.request("/mcp", { method: "POST", headers: { ...h, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
      expect(mcp.status).toBe(401);
      const platform = await t.app.request("/v1/platform/tenants", { headers: h });
      expect(platform.status).toBe(404);
      const widget = await t.app.request("/v1/conversations/conv_x", { headers: h });
      expect(widget.status).toBe(401);
      const code = await t.app.request("/auth/session", { method: "POST", headers: h, body: JSON.stringify({ code: "0123456789abcdef" }) });
      expect(code.status).toBe(401);
      for (const r of [mcp, platform, widget, code]) expect(r.headers.get("set-cookie")).toBeNull();
    });

    it("is in no trace: a sign-in and a request carry neither the cookie nor its token in any span", async () => {
      const exporter = new InMemorySpanExporter();
      const tracing = await registerTracing({ spanProcessors: [new SimpleSpanProcessor({ exporter })], env: {} });
      try {
        const r = await keySignIn(t.adminKey);
        const token = cookieOf(r)!;
        expect((await admin(token, r.body.session.id, "GET", "/me")).status).toBe(200);
        expect((await admin(token, r.body.session.id, "POST", "/logout")).status).toBe(204);
        const spans = exporter.getFinishedSpans();
        expect(spans.map((x) => x.name)).toEqual(expect.arrayContaining(["POST /auth/console-session/key", "GET /v1/admin/me", "POST /v1/admin/logout"]));
        const all = JSON.stringify(spans.map((x) => ({ name: x.name, attributes: x.attributes, events: x.events })));
        expect(all).not.toContain(token);
        expect(all).not.toContain(t.adminKey);
        expect(all).not.toMatch(/ga_console|set-cookie|"cookie"/i);
      } finally {
        await tracing.shutdown();
      }
    });

    it("the platform API with its token ignores a cookie beside it", async () => {
      const p = await consoleApp(DB!, { CONSOLE_PREVIEW: "true", PLATFORM_ADMIN_TOKEN: "platform-token-0123456789abcdefghijklmnop" }, { keepSchema: true });
      try {
        const k = cookieOf(await page(p, null, "POST", "/auth/console-session/key", { body: { key: p.adminKey } }))!;
        // 1.0.55: the cookie is read for operators only; an admin key's (or a customer's person's) is refused as not one.
        const withCookieOnly = await p.app.request("/v1/platform/tenants", { headers: { cookie: `${NAME}=${k}`, "x-m-ai-a-console": "1" } });
        expect(withCookieOnly.status).toBe(403);
        expect((await withCookieOnly.json()).error.details).toMatchObject({ reason: "platform_operator" });
        const withToken = await p.app.request("/v1/platform/tenants", {
          headers: { cookie: `${NAME}=${k}`, "x-m-ai-a-console": "1", authorization: "Bearer platform-token-0123456789abcdefghijklmnop" },
        });
        expect(withToken.status).toBe(200);
      } finally {
        await p.close();
      }
    });
  });
});

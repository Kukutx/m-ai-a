/**
 * Security notices to an organization's owners (1.0.54), against Postgres (TEST_DATABASE_URL; the schema is dropped and
 * recreated) and a mock OpenID Connect discovery document: who gets one, for which changes, what it says and never
 * says, and that a refused or unchanged request sends nothing.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearOidcCaches } from "../src/auth/oidc.js";
import { securityText } from "../src/auth/securityMail.js";
import { backgroundIdle } from "../src/lib/background.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;

describe("security notice texts (no database)", () => {
  const at = new Date("2026-03-02T10:00:00Z");
  it("names keys by prefix and providers by host, in each language", () => {
    for (const lang of ["en", "it", "zh"] as const) {
      const key = securityText({ kind: "key-created", prefix: "ak_1234", scopes: ["admin"] }, "Comune di esempio", { type: "user", email: "a@example.org" }, at, lang);
      expect(key.subject).toContain("Comune di esempio");
      expect(key.text).toContain("ak_1234");
      expect(key.text).toContain("a@example.org");
      const sso = securityText({ kind: "sso-changed", host: "idp.example.org", enabled: true }, "Comune di esempio", { type: "api_key", prefix: "ak_9" }, at, lang);
      expect(sso.text).toContain("idp.example.org");
      expect(sso.text).toContain("ak_9");
    }
  });
});

describe.skipIf(!DB)("security notices (postgres)", () => {
  let t: ConsoleApp;
  let idp: Server;
  let issuer: string;
  let second: string;

  beforeAll(async () => {
    idp = createServer((rq, rs) => {
      const url = new URL(rq.url!, issuer);
      const prefix = url.pathname.startsWith("/second/") ? "/second" : "";
      const endpoint = `${issuer}${prefix}`;
      if (url.pathname === `${prefix}/.well-known/openid-configuration`) {
        rs.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({ issuer: endpoint, authorization_endpoint: `${endpoint}/authorize`, token_endpoint: `${endpoint}/token`, jwks_uri: `${endpoint}/jwks`, token_endpoint_auth_methods_supported: ["client_secret_basic"] }),
        );
        return;
      }
      rs.writeHead(404).end();
    });
    await new Promise<void>((r) => idp.listen(0, "127.0.0.1", r));
    issuer = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
    second = `${issuer}/second`;
    t = await consoleApp(DB!, { OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true" });
    clearOidcCaches();
  });
  afterAll(async () => {
    idp?.close();
    await t?.close();
  });
  beforeEach(async () => {
    await backgroundIdle();
    await t.sql`DELETE FROM console_users`;
    await t.sql`DELETE FROM sso_configs`;
    t.mail.sent = [];
  });

  const settle = async () => {
    await backgroundIdle();
    const sent = t.mail.sent;
    t.mail.sent = [];
    return sent;
  };
  const owners = async () => {
    const a = await t.user("owner", "owner-a@example.org");
    const b = await t.user("owner", "owner-b@example.org");
    const off = await t.user("owner", "owner-off@example.org");
    await t.sql`UPDATE console_users SET disabled = true WHERE id = ${off.id}`;
    await t.user("admin", "admin@example.org");
    return { a, b, off };
  };

  it("tells every enabled owner about a new key and a revoked one, by prefix only", async () => {
    await owners();
    const made = await t.admin("POST", "/keys", { name: "Night import", scopes: ["admin"] });
    expect(made.status).toBe(201);
    const sent = await settle();
    expect(sent.map((m) => m.to).sort()).toEqual(["owner-a@example.org", "owner-b@example.org"]);
    expect(sent[0]!.subject).toMatch(/^New API key: /);
    expect(sent[0]!.text).toContain(made.body.apiKey.prefix);
    expect(sent[0]!.text).toContain("full admin access");
    // Neither the key nor the name someone typed.
    for (const m of sent) {
      expect(m.text).not.toContain(made.body.key);
      expect(m.text).not.toContain("Night import");
    }
    expect((await t.admin("DELETE", `/keys/${made.body.apiKey.id}`)).status).toBe(204);
    const revoked = await settle();
    expect(revoked).toHaveLength(2);
    expect(revoked[0]!.subject).toMatch(/^API key revoked: /);
    expect(revoked[0]!.text).toContain(made.body.apiKey.prefix);
  });

  it("sends nothing for a refused request or one that changes nothing it watches", async () => {
    const { a } = await owners();
    const admin = await t.user("admin");
    // An admin may not create a key with every permission: refused, no notice.
    expect((await t.call(admin.token, "POST", "/keys", { name: "x", scopes: ["admin"] })).status).toBe(403);
    // A key already revoked.
    const made = await t.admin("POST", "/keys", { name: "x", scopes: ["mcp"] });
    await settle();
    expect((await t.admin("DELETE", `/keys/${made.body.apiKey.id}`)).status).toBe(204);
    await settle();
    expect((await t.admin("DELETE", `/keys/${made.body.apiKey.id}`)).status).toBe(404);
    // Renaming an owner, inviting an editor, an editor made admin.
    expect((await t.admin("PATCH", `/users/${a.id}`, { name: "Anna" })).status).toBe(200);
    const ed = await t.admin("POST", "/users", { email: "editor@example.org", role: "editor" });
    expect(ed.status).toBe(201);
    expect((await t.admin("PATCH", `/users/${ed.body.id}`, { role: "admin" })).status).toBe(200);
    expect(await settle()).toEqual([]);
  });

  it("tells owners when someone becomes one, invited or promoted", async () => {
    await owners();
    expect((await t.admin("POST", "/users", { email: "New-Owner@example.org", role: "owner" })).status).toBe(201);
    let sent = await settle();
    expect(sent.map((m) => m.to).sort()).toEqual(["new-owner@example.org", "owner-a@example.org", "owner-b@example.org"]);
    expect(sent[0]!.subject).toMatch(/^New owner: /);
    expect(sent[0]!.text).toContain("new-owner@example.org is now an owner");

    const ed = await t.user("editor", "editor@example.org");
    expect((await t.admin("PATCH", `/users/${ed.id}`, { role: "owner" })).status).toBe(200);
    sent = await settle();
    expect(sent.map((m) => m.to)).toContain("editor@example.org");
    expect(sent[0]!.text).toContain("editor@example.org is now an owner");

    // A disabled owner enabled again is an owner again.
    const off = (await t.sql<{ id: string }[]>`SELECT id FROM console_users WHERE email = 'owner-off@example.org'`)[0]!;
    expect((await t.admin("PATCH", `/users/${off.id}`, { disabled: false })).status).toBe(200);
    sent = await settle();
    expect(sent[0]!.text).toContain("owner-off@example.org is now an owner");
  });

  it("tells owners, and the person, when an owner is demoted, deactivated or removed", async () => {
    const { a, b } = await owners();
    const c = await t.user("owner", "owner-c@example.org");
    expect((await t.admin("PATCH", `/users/${a.id}`, { role: "admin" })).status).toBe(200);
    let sent = await settle();
    expect(sent.map((m) => m.to).sort()).toEqual(["owner-a@example.org", "owner-b@example.org", "owner-c@example.org"]);
    expect(sent[0]!.subject).toMatch(/^An owner was removed: /);
    expect(sent[0]!.text).toContain("owner-a@example.org is no longer an owner");

    expect((await t.admin("PATCH", `/users/${b.id}`, { disabled: true })).status).toBe(200);
    sent = await settle();
    expect(sent.map((m) => m.to).sort()).toEqual(["owner-b@example.org", "owner-c@example.org"]);
    expect(sent[0]!.text).toContain("owner-b@example.org was deactivated");

    const d = await t.user("owner", "owner-d@example.org");
    expect((await t.admin("DELETE", `/users/${d.id}`)).status).toBe(204);
    sent = await settle();
    expect(sent.map((m) => m.to).sort()).toEqual(["owner-c@example.org", "owner-d@example.org"]);
    expect(sent[0]!.text).toContain("owner-d@example.org was removed");

    // The last owner cannot go: refused, nothing sent.
    expect((await t.admin("DELETE", `/users/${c.id}`)).status).toBe(409);
    expect(await settle()).toEqual([]);
    // Removing a person who is no owner: nothing.
    const ed = await t.user("editor");
    expect((await t.admin("DELETE", `/users/${ed.id}`)).status).toBe(204);
    expect(await settle()).toEqual([]);
  });

  it("tells owners when single sign-on is set up, changed or removed, and not for the same values saved again", async () => {
    await owners();
    // Without the secret, which keeps the stored one (each save of a secret stores it anew).
    const save = (extra: Record<string, unknown> = {}) => t.admin("PUT", "/sso", { issuer, clientId: "console-app", allowedDomains: ["example.org", "example.net"], ...extra });
    expect((await save({ clientSecret: "s3cret-value" })).status).toBe(200);
    let sent = await settle();
    expect(sent).toHaveLength(2);
    expect(sent[0]!.subject).toMatch(/^Single sign-on changed: /);
    expect(sent[0]!.text).toContain(`Provider: ${new URL(issuer).host}.`);
    expect(sent[0]!.text).toContain("Single sign-on is on.");
    for (const m of sent) expect(m.text).not.toContain("s3cret-value");

    // The same values, the domains in another order, no secret: nothing changed.
    expect((await save({ allowedDomains: ["example.net", "example.org"] })).status).toBe(200);
    expect(await settle()).toEqual([]);

    // Each value that decides who signs in.
    for (const change of [{ allowedDomains: ["example.org"] }, { clientId: "other-app" }, { autoProvisionRole: "agent" }, { clientSecret: "another-s3cret" }]) {
      expect((await save(change)).status).toBe(200);
      expect((await settle()).length, JSON.stringify(change)).toBe(2);
      expect((await save(change)).status).toBe(200);
      expect(await settle(), `${JSON.stringify(change)} again`).toEqual(change.clientSecret ? expect.any(Array) : []);
    }
    expect((await save({ issuer: second, clientSecret: "s3cret-value" })).status).toBe(200);
    sent = await settle();
    expect(sent[0]!.text).toContain(`Provider: ${new URL(second).host}.`);
    expect((await save({ issuer: second, enabled: false })).status).toBe(200);
    expect((await settle())[0]!.text).toContain("Single sign-on is off.");

    expect((await t.admin("DELETE", "/sso")).status).toBe(204);
    sent = await settle();
    expect(sent).toHaveLength(2);
    expect(sent[0]!.subject).toMatch(/^Single sign-on removed: /);
    // Nothing left to remove: nothing sent.
    await t.admin("DELETE", "/sso");
    expect(await settle()).toEqual([]);
  });

  it("names who made the change: the person, or the key by its prefix", async () => {
    const { a } = await owners();
    expect((await t.call(a.token, "POST", "/keys", { name: "x", scopes: ["mcp"] })).status).toBe(201);
    expect((await settle())[0]!.text).toContain("By: owner-a@example.org");
    const [k] = await t.sql<{ prefix: string }[]>`SELECT prefix FROM admin_keys WHERE tenant_id = ${t.tenantId} AND revoked_at IS NULL ORDER BY created_at LIMIT 1`;
    expect((await t.admin("POST", "/keys", { name: "y", scopes: ["mcp"] })).status).toBe(201);
    expect((await settle())[0]!.text).toContain(`By: an API key (${k!.prefix}…)`);
  });
});

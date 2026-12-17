/**
 * The support scopes' allow-lists over the whole route table, without a database: every listed route exists; no scope
 * reaches keys, single sign-on, settings, owners' actions, exports, erasure, the customer's own support decisions or
 * anything that sends data to a new address; the path check the guard makes agrees with the declared-route check the
 * route layer makes, for every declared route; and what is not declared is refused.
 */
import { SupportScope } from "@m-ai-a/protocol";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { routePermission } from "../src/auth/permissions.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import { routeRegistry, type RouteSpec } from "../src/http/define.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";
import { requestAllowed, scopeAllows, scopeRoutes } from "../src/support/scopes.js";

type Spec = RouteSpec<z.ZodType | undefined, z.ZodType | undefined>;
const SCOPES = SupportScope.options;
const rel = (r: { path: string }) => r.path.slice("/v1/admin".length);
const key = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${rel(r)}`;
/** A concrete path for a declared one: each parameter a value no route takes literally. */
const concrete = (path: string) => path.replace(/\{[^}]+\}/g, "zz9");

/** Reads of people's security outside the two reads `configuration` lists (people with masked addresses, the audit log). */
const SECURITY_READS = new Set(["GET /users", "GET /audit-log"]);
/** Routes that open a way in or send the organization's data to an address someone sets: never changed in any scope. */
const NEVER = /^(?:\w+) \/(?:keys|sso|settings|me\/|webhooks|actions|mcp-servers|model-connections|model-orders|channels|widgets|users|erasure|exports?|support\/(?!session$|\{id\}\/leave$))/;

describe("support scopes", () => {
  let admin: readonly Spec[];

  beforeAll(() => {
    const db = process.env.TEST_DATABASE_URL;
    if (!db) throw new Error("TEST_DATABASE_URL must be set (no query is made)");
    const cfg = loadConfig({ SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", DATABASE_URL: db, PUBLIC_BASE_URL: "https://console.example.com", SUPPORT_ACCESS: "true" });
    const s = createServices(cfg, { log: createLogger("silent"), models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    createApp(s);
    admin = routeRegistry().filter((r) => r.auth === "admin");
  });

  it("lists only routes that exist", () => {
    const declared = new Set(admin.map(key));
    for (const scope of SCOPES) expect(scopeRoutes(scope).filter((r) => !declared.has(r)), scope).toEqual([]);
  });

  it("keeps configuration inside every other scope, and conversations out of write", () => {
    const conf = scopeRoutes("configuration");
    for (const scope of SCOPES) expect(conf.filter((r) => !scopeRoutes(scope).includes(r)), scope).toEqual([]);
    expect(scopeRoutes("write").filter((r) => r.startsWith("GET /conversations"))).toEqual([]);
    // Configuration and conversations change nothing but leaving the session.
    for (const scope of ["configuration", "conversations"] as const) {
      expect(scopeRoutes(scope).filter((r) => !r.startsWith("GET ") && r !== "POST /logout" && r !== "POST /support/{id}/leave"), scope).toEqual([]);
    }
  });

  it("never reaches keys, settings, people's changes, owners' actions, exports, erasure, ways out or the customer's support decisions", () => {
    const byKey = new Map(admin.map((r) => [key(r), r]));
    for (const scope of SCOPES) {
      const problems: string[] = [];
      for (const entry of scopeRoutes(scope)) {
        const r = byKey.get(entry)!;
        const permission = routePermission(r.method, r.path);
        if (r.owner) problems.push(`${entry}: owners only`);
        if (permission === "security:manage" && !SECURITY_READS.has(entry)) problems.push(`${entry}: security:manage`);
        if (permission === "conversations:export" || permission === "conversations:delete") problems.push(`${entry}: ${permission}`);
        if (NEVER.test(entry) && !entry.startsWith("GET ")) problems.push(`${entry}: a way in or out`);
        if (/^GET \/(?:keys|sso|settings|me\/|webhooks\/[^/]+\/deliveries)/.test(entry)) problems.push(`${entry}: never read`);
        if (/\/(?:export|download)\b/.test(entry)) problems.push(`${entry}: an export`);
      }
      expect(problems, scope).toEqual([]);
    }
  });

  it("allows a path exactly when every declared route it matches is listed, for every declared route", () => {
    for (const scope of SCOPES) {
      const disagree: string[] = [];
      for (const r of admin) {
        const path = concrete(r.path);
        const matching = admin.filter((d) => d.method === r.method && new RegExp(`^${d.path.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(path));
        const expected = matching.every((d) => scopeAllows(scope, d.method, d.path));
        if (requestAllowed(scope, r.method, path, admin) !== expected) disagree.push(`${r.method.toUpperCase()} ${path}`);
      }
      expect(disagree, scope).toEqual([]);
    }
  });

  it("refuses what no route declares, other methods, and paths outside /v1/admin", () => {
    for (const scope of SCOPES) {
      expect(requestAllowed(scope, "GET", "/v1/admin/no-such-route", admin)).toBe(false);
      expect(requestAllowed(scope, "HEAD", "/v1/admin/assistants", admin)).toBe(false);
      expect(requestAllowed(scope, "OPTIONS", "/v1/admin/assistants", admin)).toBe(false);
      expect(requestAllowed(scope, "GET", "/v1/platform/support-grants", admin)).toBe(false);
      expect(requestAllowed(scope, "GET", "/v1/admin/assistants/../keys", admin)).toBe(false);
      expect(requestAllowed(scope, "GET", "/v1/admin/assistants", admin)).toBe(true);
    }
    // A listed route does not open a refused one that the same path also matches.
    expect(requestAllowed("conversations", "GET", "/v1/admin/conversations/export", admin)).toBe(false);
    expect(requestAllowed("configuration", "GET", "/v1/admin/conversations/cnv_1", admin)).toBe(false);
  });
});

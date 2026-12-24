/**
 * The support scopes' allow-lists over the whole route table, without a database: every listed route exists; no scope
 * reaches keys, single sign-on, settings, owners' actions, exports, erasure, the customer's own support decisions or
 * anything that sends data to a new address; the path check the guard makes agrees with the declared-route check the
 * route layer makes, for every declared route; and what is not declared is refused.
 */
import { SupportScope } from "@m-ai-a/protocol";
import { Hono } from "hono";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { routePermission } from "../src/auth/permissions.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import { routeRegistry, type RouteSpec } from "../src/http/define.js";
import type { AppEnv, Services } from "../src/http/env.js";
import type { ApiError } from "../src/lib/errors.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";
import { supportGuard } from "../src/support/guard.js";
import { requestAllowed, scopeAllows, scopeRoutes } from "../src/support/scopes.js";
import { supportActor, type SessionRow } from "../src/support/session.js";

type Spec = RouteSpec<z.ZodType | undefined, z.ZodType | undefined>;
const SCOPES = SupportScope.options;
const rel = (r: { path: string }) => r.path.slice("/v1/admin".length);
const key = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${rel(r)}`;
/** A concrete path for a declared one: each parameter a value no route takes literally. */
const concrete = (path: string) => path.replace(/\{[^}]+\}/g, "zz9");

/** A support session's row, as the lookup gives it. */
const row = (scope: SupportScope, sites: string[] | null = null, byManagement = false): SessionRow => ({
  id: "sps_1", grant_id: "sgr_1", tenant_id: "ten_1", operator_id: "usr_op", operator_name: "Operator", scope, sites, expires_at: new Date(Date.now() + 3600_000), last_seen_at: new Date(),
  by_management: byManagement,
});
/** Reads that hold visitors' words: quality-test cases and runs (copied from them). */
const VISITOR_WORDS = ["GET /evals/{id}/cases", "GET /evals/{id}/runs", "GET /eval-runs/{id}"];

/** Reads of people's security outside the two reads `configuration` lists (people with masked addresses, the audit log). */
const SECURITY_READS = new Set(["GET /users", "GET /audit-log"]);
/** Routes that open a way in or send the organization's data to an address someone sets: never changed in any scope. */
const NEVER = /^(?:\w+) \/(?:keys|sso|settings|me\/|webhooks|actions|mcp-servers|model-connections|model-orders|channels|widgets|users|erasure|exports?|support\b)/;

describe("support scopes", () => {
  let admin: readonly Spec[];
  let s: Services;

  beforeAll(() => {
    const db = process.env.TEST_DATABASE_URL;
    if (!db) throw new Error("TEST_DATABASE_URL must be set (no query is made)");
    const cfg = loadConfig({ SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", DATABASE_URL: db, PUBLIC_BASE_URL: "https://console.example.com", SUPPORT_ACCESS: "true" });
    s = createServices(cfg, { log: createLogger("silent"), models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    createApp(s);
    admin = routeRegistry().filter((r) => r.auth === "admin");
  });

  it("lists only routes that exist", () => {
    const declared = new Set(admin.map(key));
    for (const scope of SCOPES) expect(scopeRoutes(scope).filter((r) => !declared.has(r)), scope).toEqual([]);
  });

  it("lists no route that asks to confirm again: in the browser a support session has nothing of its own to confirm with", () => {
    const marked = new Set(admin.filter((r) => r.confirm).map(key));
    expect(marked.size).toBeGreaterThan(10);
    for (const scope of SCOPES) expect(scopeRoutes(scope).filter((r) => marked.has(r)), scope).toEqual([]);
  });

  it("keeps configuration inside every other scope, and conversations out of write", () => {
    const conf = scopeRoutes("configuration");
    for (const scope of SCOPES) expect(conf.filter((r) => !scopeRoutes(scope).includes(r)), scope).toEqual([]);
    expect(scopeRoutes("write").filter((r) => r.startsWith("GET /conversations"))).toEqual([]);
    // Configuration and conversations change nothing but leaving the session.
    for (const scope of ["configuration", "conversations"] as const) {
      expect(scopeRoutes(scope).filter((r) => !r.startsWith("GET ") && r !== "POST /logout"), scope).toEqual([]);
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
        if (/^GET \/(?:keys|sso|settings|support\b|me\/(?!support-session$)|webhooks\/[^/]+\/deliveries)/.test(entry)) problems.push(`${entry}: never read`);
        if (/\/(?:export|download)\b/.test(entry)) problems.push(`${entry}: an export`);
      }
      expect(problems, scope).toEqual([]);
    }
  });

  it("never reaches what colleagues write to each other, nor who they are and how many requests they have", () => {
    for (const scope of SCOPES)
      for (const byManagement of [false, true])
        for (const r of admin.filter((x) => /\/conversations\/\{id\}\/(?:notes|colleagues)/.test(x.path))) expect(scopeAllows(scope, r.method, r.path, byManagement), `${scope} ${key(r)}`).toBe(false);
    expect(admin.filter((x) => /\/(?:notes|colleagues)/.test(x.path))).toHaveLength(4);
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

  it("hands the route layer the same allow-list, and the two organization-wide reads only to whole-organization grants", () => {
    for (const scope of SCOPES) {
      const actor = supportActor(row(scope));
      expect(admin.filter((r) => actor.allows!(r.method, r.path) !== scopeAllows(scope, r.method, r.path)).map(key), scope).toEqual([]);
      expect(actor.allows!("GET", "/v1/admin/keys")).toBe(false);
      expect(actor).toMatchObject({ type: "support", owner: false, grantId: "sgr_1", supportScope: scope, supportSessionId: "sps_1" });
      expect(actor.permissions.has("security:manage")).toBe(true);
      expect(supportActor(row(scope, ["wgt_1"])).permissions.has("security:manage")).toBe(false);
    }
  });

  it("reads quality-test cases and runs only with an owner's approval, never on a grant the management approved", () => {
    // An owner's approval of conversations or write reads them; the same scopes approved by the management never do.
    for (const scope of ["conversations", "write"] as const) expect(VISITOR_WORDS.filter((r) => !scopeRoutes(scope).includes(r)), scope).toEqual([]);
    for (const scope of SCOPES) {
      expect(VISITOR_WORDS.filter((r) => scopeRoutes(scope, true).includes(r)), scope).toEqual([]);
      // Nothing else is taken away: the management's list is the owner's without those reads.
      expect(scopeRoutes(scope).filter((r) => !VISITOR_WORDS.includes(r) && !scopeRoutes(scope, true).includes(r)), scope).toEqual([]);
      const actor = supportActor(row(scope, null, true));
      expect(actor.supportByManagement).toBe(true);
      for (const entry of VISITOR_WORDS) {
        const [method, path] = entry.split(" ") as [string, string];
        expect([scope, entry, actor.allows!(method, `/v1/admin${path}`), requestAllowed(scope, method, `/v1/admin${concrete(path)}`, admin, true)]).toEqual([scope, entry, false, false]);
      }
      expect(admin.filter((r) => actor.allows!(r.method, r.path) !== scopeAllows(scope, r.method, r.path, true)).map(key), scope).toEqual([]);
    }
    const owners = supportActor(row("write"));
    expect(owners.allows!("GET", "/v1/admin/evals/{id}/cases")).toBe(true);
    expect(requestAllowed("write", "GET", "/v1/admin/evals/ev_1/cases", admin)).toBe(true);
  });

  it("refuses in the guard alone what a scope does not list, whatever the route layer would do", async () => {
    for (const [scope, byManagement] of [...SCOPES.map((x) => [x, false] as const), ["write", true] as const]) {
      const actor = { ...supportActor(row(scope, null, byManagement)), allows: undefined };
      const app = new Hono<AppEnv>();
      app.onError((err, c) => c.json({ reason: ((err as ApiError).details as { reason?: string } | undefined)?.reason ?? null }, ((err as ApiError).status ?? 500) as 403));
      app.use("*", async (c, next) => {
        c.set("actor", actor);
        await next();
      });
      app.use("/v1/admin/*", supportGuard(s));
      app.all("*", (c) => c.text("reached"));
      const refused = [["GET", "/v1/admin/keys"], ["GET", "/v1/admin/sso"], ["POST", "/v1/admin/widgets"], ["DELETE", "/v1/admin/users/usr_1"], ["GET", "/v1/admin/conversations/export"], ["GET", "/v1/admin/no-such-route"]] as [string, string][];
      if (byManagement) refused.push(["GET", "/v1/admin/evals/ev_1/cases"], ["GET", "/v1/admin/evals/ev_1/runs"], ["GET", "/v1/admin/eval-runs/run_1"]);
      for (const [method, path] of refused) {
        const r = await app.request(path, { method });
        expect([scope, method, path, r.status, ((await r.json()) as { reason: string }).reason]).toEqual([scope, method, path, 403, "support_scope"]);
      }
    }
  });
});

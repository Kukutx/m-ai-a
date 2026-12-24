import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { ATTACHMENT_MEDIA_TYPES, ConfirmAction, PasswordLinkResult } from "@m-ai-a/protocol";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { loadConfig } from "../src/config.js";
import { CONSOLE_DIR, createApp, DEMO_CSP, resolveFontsDir, resolveWidgetDir } from "../src/http/app.js";
import { route, routeRegistry, SANDBOX_CSP, type RouteSpec } from "../src/http/define.js";
import type { AppEnv } from "../src/http/env.js";
import { resolveNewConsoleDir } from "../src/http/newConsole.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices, type Services } from "../src/services.js";

/**
 * ADR 0008 over every route, without a database: a script in a page holding a console session in the cookie must not
 * leave with a lasting way in. A route that returns a credential, or changes who can sign in, carries a `confirm` mark
 * or a listed exemption with its reason; the handlers outside route() are each classified; and nothing that is not
 * JSON or one of the product's own files can run as a page on the console's origin.
 */

type Spec = RouteSpec<z.ZodType | undefined, z.ZodType | undefined>;
const name = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${r.path}`;

/**
 * Fields that hand out a way in, when they hold text. `generated`: a channel's values made by the server, by field name
 * (a verify token that alone can let a gateway's calls in, a signing secret that plays incoming messages).
 */
const CREDENTIALS = new Set(["key", "adminKey", "apiKey", "token", "secret", "identitySecret", "clientSecret", "password", "recoveryCodes", "codes", "uri", "qrSvg", "generated"]);

/** Where a call changes who can sign in, or how (the admin API and the platform API, not reading). */
const ACCESS = /^\/v1\/(?:admin\/(?:keys|users|sso|me\/(?:password|totp|passkeys|recovery-codes|sessions)|settings$|session\/|logout$)|platform\/)/;

/** Not marked, with the reason (design §2.6). */
const EXEMPT: Record<string, string> = {
  "PATCH /v1/admin/keys/{id}": "renames a key: its scopes and its secret stay as they are",
  "DELETE /v1/admin/keys/{id}": "revokes a key: takes a way in away",
  "DELETE /v1/admin/users/{id}":
    "removes a person: takes a way in away (with single sign-on that makes accounts, their next sign-in there makes them again in that role, every site: docs/access.md)",
  "POST /v1/admin/users/{id}/unlock": "restores a person's sign-in attempts and grants nothing",
  "POST /v1/admin/me/totp/confirm": "finishes POST /me/totp, which asks again: it needs a code from the secret only that call gave out",
  "POST /v1/admin/me/passkeys": "finishes POST /me/passkeys/options, which asks again: it needs the challenge that call kept on this session",
  "PATCH /v1/admin/me/passkeys/{id}": "renames a passkey",
  "DELETE /v1/admin/me/sessions": "ends the person's other sessions: takes ways in away",
  "POST /v1/admin/logout": "ends this session",
  "POST /v1/admin/session/confirm": "the confirm call itself",
  "POST /v1/admin/session/keep-alive": "keeps this tab's session in use and gives nothing new",
  "POST /v1/admin/webhooks": "a webhook's signing secret signs what we send out and opens nothing of ours",
  "POST /v1/admin/webhooks/{id}/rotate-secret": "a webhook's signing secret signs what we send out and opens nothing of ours",
  "POST /v1/platform/support-grants/{id}/cancel": "withdraws a support request still waiting: takes a way in away",
  "POST /v1/platform/support-grants/{id}/end": "ends a support grant and its sessions: takes a way in away",
  "DELETE /v1/platform/tenants/{id}/deletion": "cancels an organisation's scheduled deletion: no credential",
  "POST /v1/platform/recoveries/{id}/cancel": "cancels a recovery of access: takes a way in away",
  "PUT /v1/platform/tenants/{id}/token-ceiling": "a limit on an organisation's use: no credential",
  "PATCH /v1/platform/vendor": "the vendor's details: no credential",
  "PATCH /v1/platform/sign-in-page": "the sign-in page's texts, images and provider: no credential",
  "PATCH /v1/platform/console-theme": "the consoles' theme: no credential",
  "PATCH /v1/platform/console-frame": "the consoles' frame (band, pictures, footer): no credential",
  "DELETE /v1/platform/operators/{id}": "removes an operator: takes a way in away",
  "DELETE /v1/platform/keys/{id}": "revokes a platform key: takes a way in away",
};

/** Actions whose routes come with another part of the same release, with which; each fails here once a route uses it. */
const PENDING_ACTIONS: Record<string, string> = {};

/** The handlers registered outside route(), each with what it answers. None reads the console's cookie. */
const OUTSIDE: Record<string, "redirect" | "product file" | "page" | "json" | "mcp"> = {
  "GET /": "redirect",
  "GET /admin": "redirect",
  "GET /console": "redirect",
  // The single sign-on round trip: a redirect to the identity provider, then back to the console with a one-time code.
  "GET /auth/oidc/start": "redirect",
  "GET /auth/oidc/callback": "redirect",
  "GET /admin/*": "product file",
  "GET /admin/vendor/webauthn.js": "product file",
  "GET /admin/fonts/*": "product file",
  "GET /admin/frame.css": "product file",
  "GET /console/*": "product file",
  "GET /widget/*": "product file",
  "GET /demo": "product file",
  "GET /demo/demo.js": "product file",
  // A fixed page typed with a final slash: 308 to the address without it (notFoundPage.test.ts).
  "GET /demo/": "redirect",
  "GET /security/": "redirect",
  "GET /demo/sites.json": "json",
  "GET /openapi.json": "json",
  // How to report a vulnerability (1.0.55): a page the server writes, with no script and its own rule (frame-ancestors
  // 'none': security.test.ts), and the top-level security.txt sent to the one under /.well-known/ (RFC 9116 §3).
  "GET /security": "page",
  "GET /security.txt": "redirect",
  // A picture on another site in the widget editor's preview (1.0.55): a document with no script, sandboxed, that loads
  // only that picture, reads no cookie and is framed only by this server's pages (previewPicture.test.ts).
  "GET /admin/preview-picture": "page",
  // The consoles as an app on a phone's Home screen (1.0.60): the manifests, and the icon, which as an SVG is a document
  // that runs nothing and is never framed (consoleApp.test.ts).
  "GET /admin/app.webmanifest": "json",
  "GET /console/app.webmanifest": "json",
  "GET /admin/app-icon/:size": "page",
  // The MCP endpoint: JSON-RPC with an admin key in Authorization.
  "GET /mcp": "mcp",
  "POST /mcp": "mcp",
  "PUT /mcp": "mcp",
  "PATCH /mcp": "mcp",
  "DELETE /mcp": "mcp",
};

/**
 * Where each handler of product files serves from, and its pages' addresses besides the files' own. A page of this
 * server is never framed (docs/access.md): framed in a browser extension's panel that may reach this host, it would get
 * the console's cookie (a frame trial measured it).
 */
const SERVED: Record<string, { dir?: string; prefix?: string; urls: string[] }> = {
  "GET /admin/*": { dir: join(CONSOLE_DIR, "admin"), prefix: "/admin/", urls: ["/admin/"] },
  "GET /console/*": { dir: resolveNewConsoleDir(undefined), prefix: "/console/", urls: ["/console/", "/console/widgets/wid_1"] },
  "GET /widget/*": { dir: resolveWidgetDir(undefined), prefix: "/widget/", urls: [] },
  "GET /demo": { urls: ["/demo"] },
  "GET /demo/demo.js": { urls: ["/demo/demo.js"] },
  "GET /admin/vendor/webauthn.js": { urls: ["/admin/vendor/webauthn.js"] },
  "GET /admin/fonts/*": { dir: resolveFontsDir() ?? undefined, prefix: "/admin/fonts/", urls: [] },
  "GET /admin/frame.css": { urls: ["/admin/frame.css"] },
};

/** Pages meant to be framed, with the reason. None: such a page belongs on another host than the console's. */
const FRAMED: Record<string, string> = {};

/** Answers a browser shows as a document of their own, which a page elsewhere could frame. */
const PAGE = /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml)\b/i;

/** Every file under `dir` (none when it was not built). */
function filesUnder(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => relative(dir, join(e.parentPath, e.name)).replace(/\\/g, "/"));
  } catch {
    return [];
  }
}

/** The text fields of a JSON schema, by name, at any depth: a text, a list of texts, or texts by name (a record). */
function textFields(schema: unknown, out = new Set<string>(), seen = new Set<unknown>()): Set<string> {
  if (!schema || typeof schema !== "object" || seen.has(schema)) return out;
  seen.add(schema);
  type Node = { type?: unknown; items?: { type?: unknown }; additionalProperties?: { type?: unknown } | boolean };
  const o = schema as { properties?: Record<string, Node> };
  for (const [k, v] of Object.entries(o.properties ?? {})) {
    const record = typeof v.additionalProperties === "object" ? v.additionalProperties : null;
    if (v.type === "string" || (v.type === "array" && v.items?.type === "string") || (v.type === "object" && record?.type === "string")) out.add(k);
  }
  for (const v of Object.values(schema as object)) textFields(v, out, seen);
  return out;
}

/** The credentials a route's answer holds. */
function credentials(r: Spec): string[] {
  if (!r.response.schema) return [];
  const fields = textFields(z.toJSONSchema(r.response.schema, { io: "output", unrepresentable: "any" }));
  // A set-password link is a way in under a common name.
  return [...fields].filter((f) => CREDENTIALS.has(f) || (f === "url" && r.response.schema === PasswordLinkResult));
}

describe("every route, as a console session in the cookie", () => {
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let routes: readonly Spec[];

  beforeAll(() => {
    const db = process.env.TEST_DATABASE_URL;
    if (!db) throw new Error("TEST_DATABASE_URL must be set (no query is made)");
    const cfg = loadConfig({
      SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", DATABASE_URL: db, PUBLIC_BASE_URL: "https://console.example.com",
      SERVE_WIDGET: "true", SERVE_CONSOLE: "true", CONSOLE_PREVIEW: "true",
    });
    s = createServices(cfg, { log: createLogger("silent"), models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    app = createApp(s);
    routes = [...routeRegistry()];
  });
  afterAll(async () => {
    await s?.sql.end({ timeout: 1 });
  });

  it("asks again, or names why not, wherever a call returns a credential or changes who can sign in", () => {
    const missing: string[] = [];
    const both: string[] = [];
    const needing = new Set<string>();
    for (const r of routes) {
      if (r.auth !== "admin" && r.auth !== "platform") continue;
      const creds = credentials(r);
      if (!creds.length && (r.method === "get" || !ACCESS.test(r.path))) continue;
      needing.add(name(r));
      if (!r.confirm && !EXEMPT[name(r)]) missing.push(`${name(r)}${creds.length ? ` (returns ${creds.join(", ")})` : ""}`);
      if (r.confirm && EXEMPT[name(r)]) both.push(name(r));
    }
    expect(missing, "mark these with `confirm` (define.ts), or add an exemption with its reason").toEqual([]);
    expect(both, "marked and exempt").toEqual([]);
    // No exemption is left over from a route that is gone or no longer needs one.
    expect(Object.keys(EXEMPT).filter((k) => !needing.has(k))).toEqual([]);
  });

  it("finds the credentials it is about: the keys, secrets, codes and links each marked call gives out", () => {
    const found = Object.fromEntries(routes.filter((r) => r.auth === "admin" || r.auth === "platform").map((r) => [name(r), credentials(r)]).filter(([, c]) => c.length));
    expect(found).toMatchObject({
      "POST /v1/admin/keys": expect.arrayContaining(["key"]),
      "POST /v1/admin/widgets": ["identitySecret"],
      "POST /v1/admin/widgets/{id}/rotate-secret": ["identitySecret"],
      "POST /v1/admin/widgets/{id}/channel/reveal": ["generated"],
      "POST /v1/admin/users/{id}/password-link": ["url"],
      "POST /v1/admin/me/totp": expect.arrayContaining(["secret", "uri", "qrSvg"]),
      "POST /v1/admin/me/recovery-codes": ["codes"],
      "POST /v1/admin/me/totp/confirm": ["recoveryCodes"],
      "POST /v1/platform/tenants": ["adminKey"],
      "POST /v1/platform/tenants/{id}/keys": expect.arrayContaining(["key"]),
    });
  });

  it("puts every mark where the cookie is read, and every action on a route", () => {
    expect(routes.filter((r) => r.path.startsWith("/v1/admin/") && r.auth !== "admin").map(name)).toEqual([]);
    expect(routes.filter((r) => r.confirm && r.auth !== "admin" && r.auth !== "platform").map(name)).toEqual([]);
    const used = new Set(routes.flatMap((r) => (r.confirm ? [r.confirm.action] : [])));
    expect(ConfirmAction.options.filter((a) => !used.has(a) && !PENDING_ACTIONS[a])).toEqual([]);
    expect(Object.keys(PENDING_ACTIONS).filter((a) => used.has(a)), "on a route now: take them off PENDING_ACTIONS").toEqual([]);
  });

  it("classifies every handler outside route(), and each answers what its class says", async () => {
    const declared = new Set(routes.map((r) => `${r.method.toUpperCase()} ${r.path.replace(/\{(\w+)\}/g, ":$1")}`));
    const outside = new Set(app.routes.filter((r) => r.method !== "ALL" && !declared.has(`${r.method} ${r.path}`)).map((r) => `${r.method} ${r.path}`));
    expect([...outside].filter((k) => !(k in OUTSIDE)), "classify these in OUTSIDE").toEqual([]);
    expect(Object.keys(OUTSIDE).filter((k) => !outside.has(k)), "no longer registered").toEqual([]);

    for (const path of ["/", "/admin", "/console"]) {
      const r = await app.request(path);
      expect(r.status, path).toBe(302);
      expect(r.headers.get("location"), path).toMatch(/^\/(?:admin|console)\/$/);
    }
    const page = await app.request("/admin/");
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    expect(page.headers.get("content-security-policy")).toMatch(/^default-src 'self'; script-src 'self'(?: 'sha256-[\w+/]+=*')+; style-src/);
    // The console page's own images only from itself: no other site is told when an operator opens it (the widget
    // editor's preview frames a picture on another site in a document of its own: previewPicture.ts).
    expect(page.headers.get("content-security-policy")).toContain("img-src 'self' data: blob:;");
    const demo = await app.request("/demo");
    expect(demo.headers.get("content-security-policy")).toBe(DEMO_CSP);
    const api = await app.request("/openapi.json");
    expect(api.headers.get("content-type")).toMatch(/^application\/json/);
    const ops = (await api.json()) as { paths: Record<string, Record<string, { "x-confirm"?: unknown }>> };
    for (const r of routes) expect(ops.paths[r.path]?.[r.method]?.["x-confirm"], name(r)).toEqual(r.confirm);
  });

  it("lets no page of this server be framed: every answer shown as a document says frame-ancestors 'none'", async () => {
    const fileRoutes = Object.entries(OUTSIDE).filter(([, kind]) => kind === "product file").map(([k]) => k);
    expect(fileRoutes.filter((k) => !SERVED[k]), "say in SERVED where these serve from").toEqual([]);
    expect(Object.keys(SERVED).filter((k) => !fileRoutes.includes(k)), "no longer a handler of product files").toEqual([]);
    const urls = Object.values(SERVED).flatMap((x) => [...x.urls, ...(x.dir ? filesUnder(x.dir).map((f) => `${x.prefix}${f}`) : [])]);
    const pages: string[] = [];
    const framable: string[] = [];
    for (const url of urls) {
      const r = await app.request(url);
      if (!PAGE.test(r.headers.get("content-type") ?? "")) continue;
      pages.push(url);
      const policy = new Map((r.headers.get("content-security-policy") ?? "").split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k!, v.join(" ")]));
      if (policy.get("frame-ancestors") !== "'none'" && !FRAMED[url]) framable.push(`${url} (${r.headers.get("content-security-policy") ?? "no rule"})`);
    }
    expect(framable, "a page meant to be framed goes on another host; else add frame-ancestors 'none' to its rule").toEqual([]);
    expect(Object.keys(FRAMED).filter((u) => !pages.includes(u)), "no longer served").toEqual([]);
    // The console's pages, the demo and the icons (the new console's when it is built: any address under it).
    const built = filesUnder(SERVED["GET /console/*"]!.dir!).includes("index.html");
    const expected = ["/admin/", "/admin/index.html", "/admin/icon.svg", "/demo", ...(built ? ["/console/", "/console/widgets/wid_1", "/console/index.html"] : [])];
    expect(expected.filter((u) => !pages.includes(u))).toEqual([]);
    expect(pages.length).toBeGreaterThanOrEqual(urls.filter((u) => /\.(?:html?|svg)$/.test(u)).length);
    // The routes' own answers are never a document: none is declared as one, an attachment is never one, and one that
    // were would still run and load nothing (the sandbox rule below).
    expect(routes.filter((r) => [r.response.contentType, ...(r.response.also ?? []).map((a) => a.contentType)].some((t) => t && PAGE.test(t))).map(name)).toEqual([]);
    expect(ATTACHMENT_MEDIA_TYPES.filter((t) => PAGE.test(t))).toEqual([]);
  });

  it("gives every answer of a route that is not JSON the sandbox rule: it never runs as a page here", async () => {
    // Downloads, images, streams and text all leave route() under it; /metrics is one that needs no database.
    expect(routes.filter((r) => r.response.contentType && !/json/.test(r.response.contentType)).map(name).length).toBeGreaterThan(5);
    const r = await app.request("/metrics");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(r.headers.get("content-security-policy")).toBe(SANDBOX_CSP);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("route() with a mark", () => {
  const app = new Hono<AppEnv>();
  const asked: string[] = [];
  let gaveBack = 0;

  beforeAll(() => {
    // As a session in the cookie: the hook a session in Authorization does not have.
    app.use("*", async (c, next) => {
      c.set("confirm", async (action) => {
        asked.push(action);
        return async () => {
          gaveBack++;
        };
      });
      await next();
    });
    app.onError((_err, c) => c.text("failed", 500));
    const spec = (path: string, when?: "always" | "on-change" | "in-body") =>
      ({ method: "post", path, tag: "Unit", summary: "unit", auth: "none", response: { status: 200 }, ...(when ? { confirm: { action: "keys.create", when } } : {}) }) as const;
    route(app, spec("/unit/made", "always"), (c) => c.json({ made: true }, 201));
    route(app, spec("/unit/refused", "always"), (c) => c.json({ refused: true }, 409));
    route(app, spec("/unit/throws", "always"), () => {
      throw new Error("failed");
    });
    route(app, spec("/unit/on-change", "on-change"), (c) => c.json({}));
    route(app, spec("/unit/in-body", "in-body"), (c) => c.json({}));
    route(app, spec("/unit/page"), (c) => c.html("<script>parent.x = 1</script>"));
    // A fetched answer: its headers cannot change.
    route(app, spec("/unit/fetched"), () => fetch("data:text/html,<b>x</b>"));
  });

  it("takes the proof before an `always` call and gives it back when the call fails; the other marks are the handler's", async () => {
    const post = async (path: string) => (await app.request(path, { method: "POST" })).status;
    expect(await post("/unit/made")).toBe(201);
    expect([asked, gaveBack]).toEqual([["keys.create"], 0]);
    expect(await post("/unit/refused")).toBe(409);
    expect(gaveBack).toBe(1);
    expect(await post("/unit/throws")).toBe(500);
    expect(gaveBack).toBe(2);
    expect(asked).toHaveLength(3);
    expect([await post("/unit/on-change"), await post("/unit/in-body")]).toEqual([200, 200]);
    expect(asked).toHaveLength(3);
  });

  it("sandboxes every answer that is not JSON, one whose headers cannot change included", async () => {
    for (const path of ["/unit/page", "/unit/fetched"]) {
      const r = await app.request(path, { method: "POST" });
      expect(r.status, path).toBe(200);
      expect(r.headers.get("content-type"), path).toMatch(/^text\/html/);
      expect(r.headers.get("content-security-policy"), path).toBe(SANDBOX_CSP);
    }
    expect((await app.request("/unit/made", { method: "POST" })).headers.get("content-security-policy")).toBeNull();
  });
});

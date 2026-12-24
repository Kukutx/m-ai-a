/** The console's sign-in page and theme, for the whole installation: defaults, checks, who may change them, the pages. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { withConsoleTheme, withConsoleVersion } from "../src/http/consolePage.js";
import type { Services } from "../src/http/env.js";
import { forgetConsoleTheme, pageTheme, THEME_WAIT_MS } from "../src/lib/consoleTheme.js";
import { createLogger } from "../src/lib/log.js";
import { PLATFORM_OPERATOR } from "../src/lib/instanceSettings.js";
import { signInPageFor, type StoredSignInPage } from "../src/lib/signInPage.js";
import { ModelRegistry } from "../src/models/registry.js";
import { deleteTenant } from "../src/platform/tenants.js";
import { createServices } from "../src/services.js";

const SECRET = "test-secret-key-0123456789abcdefghijkl";
const DB = process.env.TEST_DATABASE_URL;

describe("the theme on a console's page", () => {
  const page = '<!doctype html><html lang="it"><head></head><body></body></html>';

  it("writes the theme on <html>, and nothing for the default", () => {
    expect(withConsoleTheme(page, "institutional")).toContain('<html lang="it" data-console-theme="institutional">');
    expect(withConsoleTheme(page, "m-ai-a")).toBe(page);
  });

  it("replaces a theme already there, once, and writes no name that is not a theme's", () => {
    const twice = withConsoleTheme(withConsoleTheme(page, "institutional"), "other-theme");
    expect(twice.match(/data-console-theme/g)).toHaveLength(1);
    expect(twice).toContain('data-console-theme="other-theme"');
    for (const bad of ['x" onload="alert(1)', "Institutional", "a b", ""]) expect(withConsoleTheme(page, bad)).toBe(page);
  });

  it("writes the server's version beside it, and nothing that is not a version", () => {
    expect(withConsoleTheme(withConsoleVersion(page, "1.2.3-rc.1+x"), "institutional")).toContain('<html lang="it" data-console-version="1.2.3-rc.1+x" data-console-theme="institutional">');
    for (const bad of ['1.2.3" onload="alert(1)', "1 2", "", "<b>"]) expect(withConsoleVersion(page, bad)).toBe(page);
  });
});

describe("the sign-in page's mark in a signed-in console", () => {
  const page = { title: "Accedi", logo: "/immagini/marchio.png", logoName: "Marchio" } as unknown as StoredSignInPage["page"];
  const saved = (updatedByTenant: string | null, updatedBy: string | null = "owner user"): StoredSignInPage => ({ page, updatedAt: new Date(), updatedBy, updatedByTenant });
  const kept = { logo: page.logo, logoName: "Marchio" };
  const left = { logo: null, logoName: null, title: "Accedi" };

  it("is kept when the operator or this organization saved it; another organization's is left out, also one since deleted (1.0.52, 1.0.55)", () => {
    expect(signInPageFor(saved(null, PLATFORM_OPERATOR), "t1")).toMatchObject(kept);
    expect(signInPageFor(saved("t1"), "t1")).toMatchObject(kept);
    expect(signInPageFor(saved("t2"), "t1")).toMatchObject(left);
    // An organization deleted since keeps no author on its save: not the operator's, nor this one's, also when this one is
    // the only organization left.
    expect(signInPageFor(saved(null, null), "t1")).toMatchObject(left);
    // Never saved: the page as it is (the product's, without a mark).
    expect(signInPageFor({ page, updatedAt: null, updatedBy: null, updatedByTenant: null }, "t1")).toMatchObject(kept);
  });
});

describe.skipIf(!DB)("sign-in page and console theme (postgres)", () => {
  let sql: Sql;
  const PLATFORM = "platform-token-0123456789-abcdefghijklmnop";
  const built: Services[] = [];
  let app: ReturnType<typeof createApp>;
  let platformApp: ReturnType<typeof createApp>;
  let pages: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  const tokens: Record<string, string> = {};

  const call = async (a: ReturnType<typeof createApp>, token: string | null, method: string, path: string, body?: unknown) => {
    const r = await a.request(path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, body: text && r.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text, headers: r.headers };
  };
  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await call(app, adminKey, method, `/v1/admin${path}`, body);
    expect(r.status, JSON.stringify(r.body)).toBe(status);
    return r.body;
  };
  const services = (extra: Record<string, string> = {}) => {
    const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", ...extra });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const s = createServices(cfg, { sql, log: createLogger("silent"), models });
    built.push(s);
    return createApp(s);
  };
  const EMPTY = { title: null, text: null, logo: null, logoName: null, mascot: null, background: null, serviceText: null, serviceLogo: null, poweredByName: null, poweredByLogo: null, language: null, texts: {} };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    forgetConsoleTheme();
    app = services();
    platformApp = services({ PLATFORM_ADMIN_TOKEN: PLATFORM });
    pages = services({ SERVE_CONSOLE: "true" });
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    for (const role of ["owner", "admin", "editor", "analyst", "agent", "viewer"] as Role[]) {
      const user = await createUser(sql, tenantId, { email: `${role}@comune.example`, name: `${role} user`, role });
      tokens[role] = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    }
  });

  afterAll(async () => {
    if (!sql) return;
    forgetConsoleTheme();
    for (const s of built) await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("starts with nothing set (the product's texts, no images) and keeps each field until it is changed or cleared", async () => {
    expect(await admin("GET", "/settings/sign-in-page")).toEqual({ page: EMPTY, editable: true, updatedAt: null, updatedBy: null });
    expect((await call(app, null, "GET", "/auth/brand")).body).toMatchObject({ page: EMPTY, theme: "m-ai-a" });

    const saved = await admin("PATCH", "/settings/sign-in-page", { title: "Gestisci l'assistente", logo: "/immagini/logo.png", mascot: "/immagini/m@2x.png?v=2" });
    expect(saved).toMatchObject({ page: { title: "Gestisci l'assistente", logo: "/immagini/logo.png", mascot: "/immagini/m@2x.png?v=2", text: null }, editable: true, updatedBy: "test" });
    // Another field alone: the others stay; null clears one.
    expect((await admin("PATCH", "/settings/sign-in-page", { text: "Accedi per continuare." })).page).toMatchObject({ title: "Gestisci l'assistente", text: "Accedi per continuare." });
    expect((await admin("PATCH", "/settings/sign-in-page", { mascot: null })).page).toMatchObject({ mascot: null, logo: "/immagini/logo.png" });
    // Before signing in, the page reads them (no other settings come with them).
    const brand = (await call(app, null, "GET", "/auth/brand")).body;
    expect(brand.page).toMatchObject({ title: "Gestisci l'assistente", text: "Accedi per continuare.", logo: "/immagini/logo.png", mascot: null });
  });

  it("keeps the texts' language and their versions in other languages; texts saved without one are in the installation's (1.0.52)", async () => {
    // Saved before 1.0.52: no language named, so the installation's (DEFAULT_LANGUAGE, "en" here) applies.
    expect((await admin("GET", "/settings/sign-in-page")).page).toMatchObject({ title: "Gestisci l'assistente", language: null, texts: {} });
    expect((await call(app, null, "GET", "/auth/brand")).body).toMatchObject({ language: "en", page: { language: null } });
    const versions = { en: { title: "Manage the assistant", serviceText: "A service of Example" }, zh: { text: "登录后继续。" } };
    const saved = await admin("PATCH", "/settings/sign-in-page", { language: "it", texts: versions });
    expect(saved.page).toMatchObject({ title: "Gestisci l'assistente", language: "it", texts: versions });
    // Another field alone keeps them; the versions are replaced as a whole, and null removes them.
    expect((await admin("PATCH", "/settings/sign-in-page", { logoName: "M-AI-A" })).page).toMatchObject({ language: "it", texts: versions });
    expect((await call(app, null, "GET", "/auth/brand")).body.page).toMatchObject({ language: "it", texts: versions, logoName: "M-AI-A" });
    expect((await admin("PATCH", "/settings/sign-in-page", { texts: { en: { title: "Welcome" } } })).page.texts).toEqual({ en: { title: "Welcome" } });
    for (const body of [{ language: "it-IT" }, { language: "" }, { texts: { "en-GB": { title: "Hi" } } }, { texts: { en: { title: "x".repeat(81) } } }, { texts: { en: { text: "" } } }]) {
      const r = await call(app, adminKey, "PATCH", "/v1/admin/settings/sign-in-page", body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    // Signed in, the consoles read the installation's mark from it (their menu and tab when the organization has none).
    expect((await admin("GET", "/me")).brand.page).toMatchObject({ logoName: "M-AI-A", logo: "/immagini/logo.png", language: "it" });
    expect((await admin("PATCH", "/settings/sign-in-page", { language: null, texts: null, logoName: null })).page).toMatchObject({ language: null, texts: {}, logoName: null });
  });

  it("reads a stored version that no longer passes the checks as not set, keeping the others", async () => {
    await sql`UPDATE instance_settings SET value = value || ${sql.json({ texts: { en: { title: "Welcome" }, de: { title: "x".repeat(300) }, "EN-gb": { title: "Hi" } } })} WHERE key = 'sign-in-page'`;
    expect((await admin("GET", "/settings/sign-in-page")).page.texts).toEqual({ en: { title: "Welcome" } });
    await admin("PATCH", "/settings/sign-in-page", { texts: null });
  });

  it("takes images only from this server, and texts that fit on the page", async () => {
    for (const body of [
      { logo: "//other.example/logo.png" },
      { logo: "https://other.example/logo.png" },
      { mascot: "/immagini/../segreto.png" },
      { mascot: "/immagini/%2e%2e/segreto.png" },
      { mascot: "/.%2E/x.png" },
      { logo: "/a%2fb.png" },
      { logo: "/a%5Cb.png" },
      { background: "javascript:alert(1)" },
      { background: "/a\\b.png" },
      { serviceLogo: "logo.png" },
      { title: "x".repeat(81) },
      { title: "" },
      { serviceText: "\u200b\u200b" },
      { poweredByName: "  " },
    ]) {
      const r = await call(app, adminKey, "PATCH", "/v1/admin/settings/sign-in-page", body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    const r = await call(app, adminKey, "PATCH", "/v1/admin/settings/sign-in-page", { logo: "https://other.example/logo.png" });
    expect(JSON.stringify(r.body)).toContain("image_path");
    expect((await admin("GET", "/settings/sign-in-page")).page.logo).toBe("/immagini/logo.png");
    // One line each: a line break becomes a space.
    expect((await admin("PATCH", "/settings/sign-in-page", { serviceText: " Un servizio\ndi esempio " })).page.serviceText).toBe("Un servizio di esempio");
  });

  it("changes the theme of both consoles, refuses one the product does not have, and stores the default as nothing", async () => {
    expect(await admin("GET", "/settings/console-theme")).toMatchObject({ name: "m-ai-a", themes: ["m-ai-a", "institutional"], editable: true, updatedAt: null });
    expect(await admin("PATCH", "/settings/console-theme", { name: "institutional" })).toMatchObject({ name: "institutional", updatedBy: "test" });
    expect((await call(app, adminKey, "GET", "/v1/admin/me")).body.brand.theme).toBe("institutional");
    expect((await call(app, null, "GET", "/auth/brand")).body.theme).toBe("institutional");

    const unknown = await call(app, adminKey, "PATCH", "/v1/admin/settings/console-theme", { name: "dark-purple" });
    expect(unknown.status).toBe(400);
    expect(JSON.stringify(unknown.body)).toContain("theme_unknown");
    expect((await call(app, adminKey, "PATCH", "/v1/admin/settings/console-theme", { name: "Not A Name" })).status).toBe(400);
    expect((await admin("GET", "/settings/console-theme")).name).toBe("institutional");

    // Back to the default: nothing is kept, so a later default is the default.
    expect((await admin("PATCH", "/settings/console-theme", { name: "m-ai-a" })).name).toBe("m-ai-a");
    const [row] = await sql<{ value: { name?: string | null } }[]>`SELECT value FROM instance_settings WHERE key = 'console-theme'`;
    expect(row?.value?.name ?? null).toBeNull();
    // A name stored by an older or newer version that this one does not know reads as the default.
    await sql`UPDATE instance_settings SET value = ${sql.json({ name: "retired" })} WHERE key = 'console-theme'`;
    expect((await admin("GET", "/settings/console-theme")).name).toBe("m-ai-a");
    await admin("PATCH", "/settings/console-theme", { name: null });
  });

  it("writes the theme into the console's page, with an ETag that changes with it", async () => {
    const get = (etag?: string) => pages.request("/admin/", { headers: etag ? { "if-none-match": etag } : {} });
    forgetConsoleTheme();
    const plain = await get();
    expect(plain.status).toBe(200);
    expect(plain.headers.get("content-security-policy")).toContain("img-src 'self' data: blob:");
    const html = await plain.text();
    expect(html).not.toContain("data-console-theme");
    const etag = plain.headers.get("etag")!;
    expect((await get(etag)).status).toBe(304);

    await admin("PATCH", "/settings/console-theme", { name: "institutional" });
    // Another instance shows it within its cache time; this one at once (the route forgets its copy).
    const themed = await get(etag);
    expect(themed.status).toBe(200);
    expect(await themed.text()).toContain('data-console-theme="institutional"');
    expect(themed.headers.get("etag")).not.toBe(etag);
    expect(await pageTheme(sql)).toBe("institutional");
    await admin("PATCH", "/settings/console-theme", { name: null });
    forgetConsoleTheme();
  });

  it("opens the console's page while the database does not answer, in the theme last read", async () => {
    await admin("PATCH", "/settings/console-theme", { name: "institutional" });
    expect(await pageTheme(sql)).toBe("institutional");
    forgetConsoleTheme();
    // Whoever holds the table keeps every read of the theme waiting.
    const holder = createSql(DB!, 1);
    let release = () => {};
    const free = new Promise<void>((r) => (release = r));
    let held = () => {};
    const locked = new Promise<void>((r) => (held = r));
    const lock = holder.begin(async (tx) => {
      await tx`LOCK TABLE instance_settings IN ACCESS EXCLUSIVE MODE`;
      held();
      await free;
    });
    try {
      await locked;
      const page = await Promise.race([pages.request("/admin/"), new Promise<null>((r) => setTimeout(() => r(null), THEME_WAIT_MS + 5_000))]);
      expect(page?.status).toBe(200);
      expect(await page!.text()).toContain('data-console-theme="institutional"');
    } finally {
      release();
      await lock;
      await holder.end();
    }
    await admin("PATCH", "/settings/console-theme", { name: null });
    forgetConsoleTheme();
    expect(await pageTheme(sql)).toBe("m-ai-a");
  });

  it("lets owners and admins read and change them, no other role", async () => {
    for (const role of ["owner", "admin"]) {
      expect((await call(app, tokens[role]!, "GET", "/v1/admin/settings/sign-in-page")).status).toBe(200);
      expect((await call(app, tokens[role]!, "PATCH", "/v1/admin/settings/sign-in-page", { logoName: `By ${role}` })).status).toBe(200);
      expect((await call(app, tokens[role]!, "PATCH", "/v1/admin/settings/console-theme", { name: null })).status).toBe(200);
    }
    for (const role of ["editor", "analyst", "agent", "viewer"]) {
      for (const path of ["/v1/admin/settings/sign-in-page", "/v1/admin/settings/console-theme"]) {
        const read = await call(app, tokens[role]!, "GET", path);
        expect(read.status, `${role} ${path}`).toBe(403);
        expect(read.body.error.details).toMatchObject({ permission: "security:manage" });
        expect((await call(app, tokens[role]!, "PATCH", path, {})).status, `${role} ${path}`).toBe(403);
      }
    }
    expect((await admin("GET", "/settings/sign-in-page")).page.logoName).toBe("By admin");
  });

  it("leaves them to the platform operator when the platform API is on, in every tenant's audit log", async () => {
    for (const [path, body] of [["/v1/admin/settings/sign-in-page", { title: "Tenant" }], ["/v1/admin/settings/console-theme", { name: "institutional" }]] as const) {
      const r = await call(platformApp, adminKey, "PATCH", path, body);
      expect(r.status, path).toBe(403);
      expect(r.body.error.details).toMatchObject({ reason: "platform_operator" });
      expect((await call(platformApp, adminKey, "GET", path)).body.editable).toBe(false);
    }
    const page = await call(platformApp, PLATFORM, "PATCH", "/v1/platform/sign-in-page", { poweredByName: "Operatore S.p.A.", background: "/immagini/sfondo.jpg" });
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ page: { poweredByName: "Operatore S.p.A.", background: "/immagini/sfondo.jpg", title: "Gestisci l'assistente" }, updatedBy: "platform operator" });
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/sign-in-page", { logo: "http://other.example/x.png" })).status).toBe(400);
    const theme = await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-theme", { name: "institutional" });
    expect(theme.body).toMatchObject({ name: "institutional", updatedBy: "platform operator" });
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-theme", { name: "nope" })).status).toBe(400);

    const audit = async (action: string) => (await call(platformApp, adminKey, "GET", `/v1/admin/audit-log?action=${action}`)).body.items;
    const [pageEntry] = await audit("sign-in-page.update");
    expect(pageEntry).toMatchObject({ actor: { type: "system", name: "platform operator" }, route: "/v1/platform/sign-in-page", changes: { poweredByName: "Operatore S.p.A." } });
    const [themeEntry] = await audit("console-theme.update");
    expect(themeEntry).toMatchObject({ actor: { type: "system", name: "platform operator" }, route: "/v1/platform/console-theme", changes: { name: "institutional" } });
    // A change of nothing keeps who saved it and when, and records nothing.
    const before = (await audit("console-theme.update")).length;
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-theme", { name: "institutional" })).body.updatedAt).toBe(theme.body.updatedAt);
    expect((await audit("console-theme.update")).length).toBe(before);
    expect((await call(platformApp, "wrong-token", "PATCH", "/v1/platform/console-theme", { name: null })).status).toBe(401);
    await call(platformApp, PLATFORM, "PATCH", "/v1/platform/console-theme", { name: null });
    forgetConsoleTheme();
    // Without the platform API the routes do not exist.
    expect((await call(app, PLATFORM, "GET", "/v1/platform/sign-in-page")).status).toBe(404);
    expect((await call(app, PLATFORM, "GET", "/v1/platform/console-theme")).status).toBe(404);
  });

  it("is the operator's once the installation has a second organization", async () => {
    await createTenant(sql, "Altro Comune");
    for (const [path, body] of [["/v1/admin/settings/sign-in-page", { title: "Mio" }], ["/v1/admin/settings/console-theme", { name: "institutional" }]] as const) {
      const r = await call(app, adminKey, "PATCH", path, body);
      expect(r.status, path).toBe(403);
      expect(r.body.error.details).toMatchObject({ reason: "shared_installation" });
      expect((await call(app, adminKey, "GET", path)).body.editable).toBe(false);
    }
    expect((await admin("GET", "/settings/sign-in-page")).page.title).toBe("Gestisci l'assistente");
  });

  it("names a console with the sign-in page's mark only when it is its organization's or the operator's (1.0.52)", async () => {
    const other = await createTenant(sql, "Terzo Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, other, "test", k.hash, k.prefix);
    const page = async (key: string) => (await call(app, key, "GET", "/v1/admin/me")).body.brand.page;
    const mark = { logo: "/immagini/marchio.png", logoName: "Marchio" };
    // Saved by the platform operator: every organization's console carries it.
    expect((await call(platformApp, PLATFORM, "PATCH", "/v1/platform/sign-in-page", mark)).status).toBe(200);
    expect(await page(adminKey)).toMatchObject(mark);
    expect(await page(k.key)).toMatchObject(mark);
    // Saved by one organization while it was the only one: its own console keeps it, another's does not take it.
    await sql`UPDATE instance_settings SET updated_by_tenant = ${tenantId}, updated_by = 'owner user' WHERE key = 'sign-in-page'`;
    expect(await page(adminKey)).toMatchObject(mark);
    expect(await page(k.key)).toMatchObject({ logo: null, logoName: null, title: "Gestisci l'assistente" });
    // The sign-in page itself is the installation's, before anyone signs in: it keeps the mark.
    expect((await call(app, null, "GET", "/auth/brand")).body.page).toMatchObject(mark);
    // Saved by an organization that is then deleted: the save keeps no author, and it is still not the operator's.
    const gone = await createTenant(sql, "Comune Chiuso");
    await sql`UPDATE instance_settings SET updated_by_tenant = ${gone}, updated_by = 'owner user' WHERE key = 'sign-in-page'`;
    expect((await call(platformApp, PLATFORM, "PATCH", `/v1/platform/tenants/${gone}`, { status: "suspended" })).status).toBe(200);
    // Deleted as its scheduled deletion does (1.0.55: DELETE schedules it; platformLifecycle.test.ts).
    expect(await deleteTenant(sql, gone)).toBe("deleted");
    const [row] = await sql`SELECT updated_by, updated_by_tenant FROM instance_settings WHERE key = 'sign-in-page'`;
    expect(row).toEqual({ updated_by: null, updated_by_tenant: null });
    expect(await page(adminKey)).toMatchObject({ logo: null, logoName: null });
    expect(await page(k.key)).toMatchObject({ logo: null, logoName: null });
    expect((await call(app, null, "GET", "/auth/brand")).body.page).toMatchObject(mark);
  });
});

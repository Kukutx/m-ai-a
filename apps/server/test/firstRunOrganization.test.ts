/** The name the first setup gives its organization (1.0.55): /v1/admin/me says it, so the console does not show it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { DEFAULT_BRAND, writeBrand } from "../src/lib/brand.js";
import { FIRST_RUN_ORGANIZATION, markFirstRunOrganization, organizationForPeople, PRODUCT_NAME } from "../src/lib/firstRunOrganization.js";
import { PLATFORM_OPERATOR } from "../src/lib/instanceSettings.js";
import { createLogger } from "../src/lib/log.js";
import { writeSignInPage } from "../src/lib/signInPage.js";
import { ModelRegistry } from "../src/models/registry.js";
import { ensurePlatformOrganization, PLATFORM_ORGANIZATION_NAME } from "../src/platform/organization.js";
import { createServices } from "../src/services.js";

const SECRET = "test-secret-key-0123456789abcdefghijkl";
const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("the first setup's organization name (postgres)", () => {
  let sql: Sql;
  const built: Services[] = [];
  let app: ReturnType<typeof createApp>;
  let platformApp: ReturnType<typeof createApp>;
  /** PLATFORM_API decides over the token (1.0.55): off with a token set, on with none. */
  let apiOffWithToken: ReturnType<typeof createApp>;
  let apiOnWithoutToken: ReturnType<typeof createApp>;

  const services = (extra: Record<string, string> = {}) => {
    const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", ...extra });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const s = createServices(cfg, { sql, log: createLogger("silent"), models });
    built.push(s);
    return createApp(s);
  };
  const keyFor = async (tenantId: string) => {
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    return k.key;
  };
  const me = async (key: string, on = app) => {
    const r = await on.request("/v1/admin/me", { headers: { authorization: `Bearer ${key}` } });
    expect(r.status).toBe(200);
    return (await r.json()) as { tenantName: string; tenantNameFromSetup?: boolean };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    app = services();
    platformApp = services({ PLATFORM_ADMIN_TOKEN: "platform-token-0123456789-abcdefghijklmnop" });
    apiOffWithToken = services({ PLATFORM_API: "off", PLATFORM_ADMIN_TOKEN: "platform-token-0123456789-abcdefghijklmnop" });
    apiOnWithoutToken = services({ PLATFORM_API: "on" });
  });

  afterAll(async () => {
    if (!sql) return;
    for (const s of built) await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("is said of the organization the setup made while it keeps that name, of no other, and no longer once renamed", async () => {
    const first = await createTenant(sql, FIRST_RUN_ORGANIZATION);
    await markFirstRunOrganization(sql, first);
    const key = await keyFor(first);
    expect(await me(key)).toMatchObject({ tenantName: "Default", tenantNameFromSetup: true });
    // With the platform API on too: the mark says which one it is.
    expect(await me(key, platformApp)).toMatchObject({ tenantNameFromSetup: true });
    // Another organization, even one given the same name: its name is its own; and beside it, the setup's name is
    // what tells the two apart, so it is shown there too, also with the platform API on.
    const otherTenant = await createTenant(sql, FIRST_RUN_ORGANIZATION);
    const other = await keyFor(otherTenant);
    expect(await me(other)).toMatchObject({ tenantName: "Default", tenantNameFromSetup: false });
    expect(await me(key)).toMatchObject({ tenantNameFromSetup: false });
    expect(await me(key, platformApp)).toMatchObject({ tenantNameFromSetup: false });
    // Alone again: left out again.
    await sql`DELETE FROM tenants WHERE id = ${otherTenant}`;
    expect(await me(key)).toMatchObject({ tenantNameFromSetup: true });
    // Renamed (the platform API names organizations): shown.
    await sql`UPDATE tenants SET name = 'Comune di Esempio' WHERE id = ${first}`;
    expect(await me(key)).toMatchObject({ tenantName: "Comune di Esempio", tenantNameFromSetup: false });
  });

  it("keeps the name the seed gave in its language (1.0.55): left out while unchanged, shown once the first run names it", async () => {
    await sql`DELETE FROM tenants`;
    const first = await createTenant(sql, "La mia organizzazione");
    await markFirstRunOrganization(sql, first, "La mia organizzazione");
    const key = await keyFor(first);
    expect(await me(key)).toMatchObject({ tenantName: "La mia organizzazione", tenantNameFromSetup: true });
    await sql`UPDATE tenants SET name = 'Ente di esempio' WHERE id = ${first}`;
    expect(await me(key)).toMatchObject({ tenantName: "Ente di esempio", tenantNameFromSetup: false });
  });

  it("set up before 1.0.55 (no mark): the installation's only organization with that name, unless a platform API is on", async () => {
    await sql`DELETE FROM instance_settings WHERE key = 'first-run-organization'`;
    await sql`DELETE FROM tenants`;
    const only = await createTenant(sql, FIRST_RUN_ORGANIZATION);
    const key = await keyFor(only);
    expect(await me(key)).toMatchObject({ tenantNameFromSetup: true });
    expect(await me(key, platformApp)).toMatchObject({ tenantNameFromSetup: false });
    // Whether the platform API is on is PLATFORM_API's to say, the token only when it is unset: off with a token set,
    // the name is left out as with no platform API; on with no token (operators only), it may be a name of its own.
    expect(await me(key, apiOffWithToken)).toMatchObject({ tenantNameFromSetup: true });
    expect(await me(key, apiOnWithoutToken)).toMatchObject({ tenantNameFromSetup: false });
    // A second organization: no guess.
    await createTenant(sql, "Comune");
    expect(await me(key)).toMatchObject({ tenantNameFromSetup: false });
    // Another name: shown.
    await sql`DELETE FROM tenants WHERE id <> ${only}`;
    await sql`UPDATE tenants SET name = 'Comune di Prova' WHERE id = ${only}`;
    expect(await me(key)).toMatchObject({ tenantNameFromSetup: false });
  });

  it("e-mails and authenticator apps name the console, not the setup's name: its brand, the sign-in page's name, else the product", async () => {
    await sql`DELETE FROM tenants`;
    const first = await createTenant(sql, FIRST_RUN_ORGANIZATION);
    await markFirstRunOrganization(sql, first);
    const named = () => sql<{ name: string }[]>`SELECT name FROM tenants WHERE id = ${first}`.then(([t]) => organizationForPeople(sql, { id: first, name: t!.name }, {}));
    expect(await named()).toBe(PRODUCT_NAME);
    await writeSignInPage(sql, { logoName: "Servizi digitali" }, { name: PLATFORM_OPERATOR, tenantId: null });
    expect(await named()).toBe("Servizi digitali");
    await writeBrand(sql, first, { ...DEFAULT_BRAND, name: "Sportello digitale" });
    expect(await named()).toBe("Sportello digitale");
    // Beside another organization, or once named: its own name.
    const second = await createTenant(sql, "Comune");
    expect(await named()).toBe("Default");
    await sql`DELETE FROM tenants WHERE id = ${second}`;
    await sql`UPDATE tenants SET name = 'Comune di Esempio' WHERE id = ${first}`;
    expect(await named()).toBe("Comune di Esempio");
  });

  it("the provider's own organization is named the same way until it has a name of its own; a customer of that name keeps it", async () => {
    await sql`DELETE FROM tenants`;
    await writeSignInPage(sql, { logoName: null }, { name: PLATFORM_OPERATOR, tenantId: null });
    const customer = await createTenant(sql, PLATFORM_ORGANIZATION_NAME);
    const platform = await ensurePlatformOrganization(sql);
    expect(platform.name).toBe(PLATFORM_ORGANIZATION_NAME);
    expect(await organizationForPeople(sql, platform, {})).toBe(PRODUCT_NAME);
    await writeSignInPage(sql, { logoName: "Servizi digitali" }, { name: PLATFORM_OPERATOR, tenantId: null });
    expect(await organizationForPeople(sql, platform, {})).toBe("Servizi digitali");
    expect(await organizationForPeople(sql, { id: customer, name: PLATFORM_ORGANIZATION_NAME }, {})).toBe(PLATFORM_ORGANIZATION_NAME);
    expect(await organizationForPeople(sql, { ...platform, name: "Fornitore di esempio" }, {})).toBe("Fornitore di esempio");
  });
});

/**
 * Platform API: the provider's operators manage the customer organizations of a multi-tenant installation (1.0.55:
 * operators, platform keys and the shared token, each with platform permissions; http/platformAuth.ts). Off unless
 * PLATFORM_API is on (or, unset, PLATFORM_ADMIN_TOKEN is set). Every change is written to the platform log and to the
 * affected customer's audit log (actor `operator`, or `system` for the token), so customers see what the provider did.
 * The platform organization itself is never listed, changed or deleted here.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { CreatedApiKey, CreatedTenant, PlatformKeyInput, PlatformTenant, PlatformTenantList, TenantHealthQuery, TenantInput, TenantManagement, TenantPatch, TenantStatus, ConsoleFramePatch, ConsoleFrameView, ConsoleThemePatch, ConsoleThemeView, SignInPagePatch, SignInPageView, VendorSettingsPatch, VendorSettingsView } from "@m-ai-a/protocol";
import { redactForAudit } from "../../lib/audit.js";
import { conflictBecause, notFound } from "../../lib/errors.js";
import { createTenantWithKey, deleteTenant, getTenant, issueAdminKey, listTenants, toPlatformTenant, toTenant, updateTenant, type TenantRow } from "../../platform/tenants.js";
import { healthDeps, withHealth } from "../../platform/health.js";
import { recordCustomerAudit, recordPlatformLog } from "../../platform/log.js";
import { PLATFORM_OPERATOR, readVendor, vendorView, writeVendor } from "../../lib/vendor.js";
import { readSignInPage, signInPageView, writeSignInPage } from "../../lib/signInPage.js";
import { consoleThemeView, forgetConsoleTheme, readConsoleTheme, writeConsoleTheme } from "../../lib/consoleTheme.js";
import { consoleFrameView, forgetConsoleFrame, readConsoleFrame, readyFrame, writeConsoleFrame } from "../../lib/consoleFrame.js";
import type { Sql } from "../../db/pool.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";
import { platformOperatorRoutes } from "./platformOperators.js";

export { platformAuth } from "../platformAuth.js";

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(64).optional(),
  status: TenantStatus.optional(),
  externalId: z.string().max(200).optional(),
  /** Name contains (case-insensitive). */
  q: z.string().max(200).optional(),
  /** How the provider looks after them: managed for them, or their state only. */
  management: TenantManagement.optional(),
}).extend(TenantHealthQuery.shape);

/** A customer, never the platform organization (which answers as if it did not exist). */
const customer = (t: TenantRow | null): TenantRow | null => (t && (t as TenantRow & { kind?: string }).kind !== "platform" ? t : null);

type Tx = Sql | import("postgres").TransactionSql<{}>;

export function platformRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const T = "Platform: tenants";

  /** A change about one customer: the platform log and the customer's own audit log. */
  const audit = (c: Context<AppEnv>, tenantId: string, action: string, status: number, changes: unknown = null) =>
    recordPlatformLog(sql, c, { action, status, tenantId, changes });

  /**
   * The operator's change of a setting every customer sees, with its entries, in one transaction: one in the platform
   * log, one in each customer's audit log (their webhooks are queued in the same transaction), so a failure leaves
   * nothing changed and the same request sent again writes them all. A change of nothing records nothing.
   */
  const changeForEveryTenant = <T extends { changed: boolean }>(
    c: Context<AppEnv>,
    write: (tx: Tx) => Promise<T | null>,
    { action, body, target, cleared }: { action: string; body: unknown; target: { type: string; id: string | null }; cleared?: (saved: T) => readonly string[] },
  ): Promise<T> =>
    sql.begin(async (tx) => {
      // The operator's change is never refused (no tenant check applies to it).
      const saved = (await write(tx))!;
      if (saved.changed) {
        // Fields the change removed without the request naming them are in the entries too, as null.
        const gone = cleared?.(saved) ?? [];
        const changes = gone.length ? { ...(redactForAudit(body) as object), ...Object.fromEntries(gone.map((k) => [k, null])) } : redactForAudit(body);
        await recordPlatformLog(tx, c, { action, status: 200, tenantId: null, target, changes });
        for (const t of await tx<{ id: string }[]>`SELECT id FROM tenants WHERE kind = 'customer' ORDER BY id`) {
          await recordCustomerAudit(tx, c, t.id, { action, status: 200, target, changes });
        }
      }
      return saved;
    }) as Promise<T>;

  platformOperatorRoutes(app, s);

  route(app, {
      method: "get", path: "/v1/platform/tenants", tag: T, summary: "List customers (oldest first) with 30-day usage",
      description: "With `health=true`, each item's health (figures only, for the page shown). The platform organization is never listed.",
      auth: "platform", permission: "platform:tenants.read", query: ListQuery, response: { status: 200, schema: PlatformTenantList },
    },
    async (c, { query }) => {
      const page = await listTenants(sql, query);
      const items = page.items.map(toPlatformTenant);
      return c.json({ items: query.health === "true" ? await withHealth(healthDeps(s), items) : items, nextCursor: page.nextCursor });
    });

  route(app, {
      method: "post", path: "/v1/platform/tenants", confirm: { action: "platform.key", when: "always" }, tag: T, summary: "Create a tenant",
      description: "Returns the tenant and its first admin API key. The key is shown once; use it to configure the tenant or to invite its people.",
      auth: "platform", permission: "platform:tenants.write", body: TenantInput, response: { status: 201, schema: CreatedTenant },
    },
    async (c, { body }) => {
      if (body.externalId) {
        const [dup] = await sql`SELECT id FROM tenants WHERE external_id = ${body.externalId}`;
        if (dup) throw conflictBecause(`a tenant with externalId ${body.externalId} already exists (${dup.id})`, "external_id_taken");
      }
      const { tenant, key } = await createTenantWithKey(sql, body);
      await audit(c, tenant.id, "tenant.create", 201, { name: body.name, externalId: body.externalId, adminKeyName: body.adminKeyName });
      s.log.info({ tenant: tenant.id }, "platform: tenant created");
      return c.json({ tenant: toTenant((await getTenant(sql, tenant.id))!), adminKey: key }, 201);
    });

  route(app, {
      method: "get", path: "/v1/platform/tenants/{id}", tag: T, summary: "Get a customer, with its health and each site's",
      auth: "platform", permission: "platform:tenants.read", response: { status: 200, schema: PlatformTenant },
    },
    async (c) => {
      const t = customer(await getTenant(sql, param(c, "id")));
      if (!t) throw notFound("tenant");
      const [one] = await withHealth(healthDeps(s), [toPlatformTenant(t)], { sites: true });
      return c.json(one);
    });

  route(app, {
      method: "patch", path: "/v1/platform/tenants/{id}", tag: T, summary: "Rename, relabel, suspend or reactivate a tenant",
      description: "A suspended tenant keeps its data, but its widgets, admin API, console sign-in and MCP endpoint stop working until it is reactivated.",
      auth: "platform", permission: "platform:tenants.write", body: TenantPatch, response: { status: 200, schema: PlatformTenant },
    },
    async (c, { body }) => {
      if (body.externalId) {
        const [dup] = await sql`SELECT id FROM tenants WHERE external_id = ${body.externalId} AND id <> ${param(c, "id")}`;
        if (dup) throw conflictBecause(`a tenant with externalId ${body.externalId} already exists (${dup.id})`, "external_id_taken");
      }
      const before = customer(await getTenant(sql, param(c, "id")));
      if (!before) throw notFound("tenant");
      const t = (await updateTenant(sql, before.id, body))!;
      const action = body.status && body.status !== before.status ? (body.status === "suspended" ? "tenant.suspend" : "tenant.reactivate") : "tenant.update";
      await audit(c, t.id, action, 200, body);
      if (action !== "tenant.update") s.log.warn({ tenant: t.id, status: t.status }, `platform: ${action}`);
      return c.json(toPlatformTenant(t));
    });

  route(app, {
      method: "delete", path: "/v1/platform/tenants/{id}", tag: T, summary: "Delete a tenant and all its data",
      description: "Permanent. The tenant must be suspended first (409 otherwise), so a single mistaken call cannot erase an active customer.",
      auth: "platform", permission: "platform:tenants.delete", response: { status: 204 },
    },
    async (c) => {
      if (!customer(await getTenant(sql, param(c, "id")))) throw notFound("tenant");
      const r = await deleteTenant(sql, param(c, "id"));
      if (r === "not_found") throw notFound("tenant");
      if (r === "active") throw conflictBecause("suspend the tenant before deleting it", "tenant_active");
      await recordPlatformLog(sql, c, { action: "tenant.delete", status: 204, tenantId: param(c, "id"), customerLog: false });
      s.log.warn({ tenant: param(c, "id") }, "platform: tenant deleted");
      return c.body(null, 204);
    });

  route(app, { method: "get", path: "/v1/platform/vendor", tag: "Platform: vendor", summary: "Vendor settings of the installation", auth: "platform", permission: "platform:vendor.read", response: { status: 200, schema: VendorSettingsView } },
    async (c) => c.json(vendorView(await readVendor(sql), true, null)));

  route(app, {
      method: "patch", path: "/v1/platform/vendor", tag: "Platform: vendor", summary: "Update the vendor settings",
      description:
        "Who supplies and runs the installation, shown to every tenant (`GET /v1/admin/settings/vendor`). Fields left out stay; `null` clears one. " +
        "A change is recorded in every tenant's audit log as `vendor.update`; a request that changes nothing records nothing and keeps `updatedAt`.",
      auth: "platform", permission: "platform:vendor.write", body: VendorSettingsPatch, response: { status: 200, schema: VendorSettingsView },
    },
    async (c, { body }) => {
      // Every tenant sees them, so every tenant's audit log says who changed them, as for its own change.
      const saved = await changeForEveryTenant(c, (tx) => writeVendor(tx, body, { name: PLATFORM_OPERATOR, tenantId: null }), {
        action: "vendor.update",
        body,
        target: { type: "vendor", id: null },
      });
      if (saved.changed) s.log.info({ fields: Object.keys(body) }, "platform: vendor settings changed");
      return c.json(vendorView(saved, true, null));
    });

  route(app, { method: "get", path: "/v1/platform/sign-in-page", tag: "Platform: vendor", summary: "The console's sign-in page", auth: "platform", permission: "platform:vendor.read", response: { status: 200, schema: SignInPageView } },
    async (c) => c.json(signInPageView(await readSignInPage(sql), true, null)));

  route(app, {
      method: "patch", path: "/v1/platform/sign-in-page", tag: "Platform: vendor", summary: "Update the console's sign-in page",
      description:
        "The texts, images and service lines of the console's sign-in page, shown before anyone signs in (`GET /auth/brand`, `page`). Fields left out " +
        "stay; `null` clears one. Images are addresses on this server that start with `/`. `language` names the language of `title`, `text` and " +
        "`serviceText` (`null`: the installation's, `DEFAULT_LANGUAGE`); `texts` holds their versions in other languages, by language code, and " +
        "replaces all saved versions when sent (`null` or `{}` removes them). A change is recorded in every tenant's audit log as " +
        "`sign-in-page.update`; a request that changes nothing records nothing and keeps `updatedAt`.",
      auth: "platform", permission: "platform:vendor.write", body: SignInPagePatch, response: { status: 200, schema: SignInPageView },
    },
    async (c, { body }) => {
      const saved = await changeForEveryTenant(
        c,
        (tx) => writeSignInPage(tx, body, { name: PLATFORM_OPERATOR, tenantId: null }),
        { action: "sign-in-page.update", body, target: { type: "sign-in-page", id: null } },
      );
      if (saved.changed) s.log.info({ fields: Object.keys(body) }, "platform: sign-in page changed");
      return c.json(signInPageView(saved, true, null));
    });

  route(app, { method: "get", path: "/v1/platform/console-theme", tag: "Platform: vendor", summary: "The consoles' theme", auth: "platform", permission: "platform:vendor.read", response: { status: 200, schema: ConsoleThemeView } },
    async (c) => c.json(consoleThemeView(await readConsoleTheme(sql), true, null)));

  route(app, {
      method: "patch", path: "/v1/platform/console-theme", tag: "Platform: vendor", summary: "Change the consoles' theme",
      description:
        "`name`: one of `themes` (400 with `reason: \"theme_unknown\"` otherwise); `null` goes back to the default. A change is recorded in every " +
        "tenant's audit log as `console-theme.update`; a request that changes nothing records nothing and keeps `updatedAt`.",
      auth: "platform", permission: "platform:vendor.write", body: ConsoleThemePatch, response: { status: 200, schema: ConsoleThemeView },
    },
    async (c, { body }) => {
      const saved = await changeForEveryTenant(
        c,
        (tx) => writeConsoleTheme(tx, body, { name: PLATFORM_OPERATOR, tenantId: null }),
        { action: "console-theme.update", body, target: { type: "console-theme", id: null } },
      );
      // Pages read it again once it is committed.
      forgetConsoleTheme();
      if (saved.changed) s.log.info({ theme: saved.name }, "platform: console theme changed");
      return c.json(consoleThemeView(saved, true, null));
    });

  route(app, { method: "get", path: "/v1/platform/console-frame", tag: "Platform: vendor", summary: "The consoles' frame", auth: "platform", permission: "platform:vendor.read", response: { status: 200, schema: ConsoleFrameView } },
    async (c) => c.json(consoleFrameView(readyFrame(await readConsoleFrame(sql)), true, null)));

  route(app, {
      method: "patch", path: "/v1/platform/console-frame", tag: "Platform: vendor", summary: "Change the consoles' frame",
      description:
        "The band, background picture and footer around both consoles (1.0.55), by the rules of " +
        "`PATCH /v1/admin/settings/console-frame`. A change is recorded in every tenant's audit log as `console-frame.update` (pictures by type and size only); " +
        "a request that changes nothing records nothing and keeps `updatedAt`. When the frame was an organization's (saved while it was the only one, " +
        "also one since deleted), its pictures, their names and its footer text are cleared unless sent (the audit entry lists them as `null`): they " +
        "never show in other organizations' consoles.",
      auth: "platform", permission: "platform:vendor.write", body: ConsoleFramePatch, response: { status: 200, schema: ConsoleFrameView },
    },
    async (c, { body }) => {
      const saved = await changeForEveryTenant(
        c,
        (tx) => writeConsoleFrame(tx, body, { name: PLATFORM_OPERATOR, tenantId: null }),
        { action: "console-frame.update", body, target: { type: "console-frame", id: null }, cleared: (saved) => saved.cleared },
      );
      // The consoles read it again once it is committed.
      forgetConsoleFrame();
      if (saved.changed) s.log.info({ fields: Object.keys(body) }, "platform: console frame changed");
      return c.json(consoleFrameView(readyFrame(saved), true, null));
    });

  route(app, {
      method: "post", path: "/v1/platform/tenants/{id}/keys", confirm: { action: "platform.recovery", when: "always" }, tag: T, summary: "Issue an admin API key for a tenant (recovery)",
      description:
        "For when a tenant lost access to its console: the new key holds every permission. It is recorded in the tenant's audit log. " +
        "Only the shared PLATFORM_ADMIN_TOKEN may (`platform:recovery-key`): operators recover a customer through a link to an address on record.",
      auth: "platform", permission: "platform:recovery-key", body: PlatformKeyInput, response: { status: 201, schema: CreatedApiKey },
    },
    async (c, { body }) => {
      const t = customer(await getTenant(sql, param(c, "id")));
      if (!t) throw notFound("tenant");
      const k = await issueAdminKey(sql, t.id, body.name);
      await audit(c, t.id, "keys.create", 201, { name: body.name, by: "platform" });
      return c.json(
        {
          apiKey: { id: k.id, name: body.name, prefix: k.prefix, scopes: ["admin" as const], access: ["public"], createdAt: new Date().toISOString(), lastUsedAt: null },
          key: k.key,
        },
        201,
      );
    });
}

/**
 * The installation's language and the organization's name (1.0.55): a new installation's first run asks them once
 * (GET/PUT /v1/admin/settings/installation); the language replaces DEFAULT_LANGUAGE for the whole server, and texts the
 * seed wrote in another language that nobody changed are written again in it. Migration 096 marks an installation
 * that already had an organization as set up, so its console asks nothing.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AssistantInput, DEFAULT_ANSWER_LANGUAGES, DEFAULT_HANDOFF_MESSAGE } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createAssistant, createSource, createTenant, createWidget, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { defaultLanguage, setDefaultLanguage } from "../src/i18n/messages.js";
import { followInstallationLanguage, readInstallation, useInstallationLanguage } from "../src/lib/installation.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const SECRET = "test-secret-key-0123456789abcdefghijkl";
const DB = process.env.TEST_DATABASE_URL;

it("keeps the language in use when the database cannot be read, and says so", async () => {
  const before = defaultLanguage();
  const warned: unknown[] = [];
  setDefaultLanguage("it");
  try {
    await followInstallationLanguage((() => Promise.reject(new Error("no database"))) as unknown as Sql, "en", { warn: (...args: unknown[]) => void warned.push(args[1]) } as never);
    expect(defaultLanguage()).toBe("it");
    expect(warned).toEqual(["the installation's language could not be read"]);
  } finally {
    setDefaultLanguage(before);
  }
});

describe.skipIf(!DB)("the installation's language and first run (postgres)", () => {
  let sql: Sql;
  const built: Services[] = [];
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;

  const services = (extra: Record<string, string> = {}) => {
    const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assistant.example.com", DEFAULT_LANGUAGE: "en", ...extra });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const s = createServices(cfg, { sql, log: createLogger("silent"), models });
    built.push(s);
    return createApp(s);
  };
  const call = async (method: string, body?: unknown, on = app) => {
    const r = await on.request("/v1/admin/settings/installation", {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    // A new installation: the migrations run on an empty database, then the seed (here in English) adds the first organization.
    await migrate(sql);
    app = services();
    const en = LANGUAGE_FILES.en;
    tenantId = await createTenant(sql, en.seedNames.organization);
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const source = await createSource(sql, tenantId, { name: en.seedNames.source, type: "manual", url: null, access: ["public"], maxPages: 1 });
    const assistant = (texts: { name: string; greeting: string }) =>
      createAssistant(sql, tenantId, AssistantInput.parse({
        name: texts.name,
        mainLanguage: "en",
        instructions: "",
        modelAlias: "standard",
        greeting: texts.greeting,
        suggestions: en.seed.suggestions,
        placeholder: null,
        disclaimer: en.seed.disclaimer,
        sourceIds: [source.id],
        groundedOnly: true,
        handoff: { enabled: true, message: DEFAULT_HANDOFF_MESSAGE, url: null, label: null },
      }));
    const first = await assistant({ name: en.seed.assistantName, greeting: en.seed.greeting });
    // Changed by someone after the seed: left as it is.
    await assistant({ name: en.seed.assistantName, greeting: "Welcome to the example office." });
    await createWidget(
      sql,
      tenantId,
      {
        assistantId: first.id,
        name: en.seedNames.widget,
        allowedOrigins: [],
        theme: { preset: "default", accentColor: "#2563eb", mode: "auto", position: "bottom-right", radius: 16, icon: "chat", iconUrl: null, launcherLabel: null, teaser: null, teaserDelay: 8, notice: null, noticeUrl: null, links: [] },
        defaultLocale: "en",
        features: { feedback: true, sources: true, history: true, voice: false, attachments: false, attachmentsToPerson: false, helpCenter: false, contactForm: false },
        dailyTokenBudget: null,
        access: "everyone",
        signInUrl: null,
        signInMessage: null,
        texts: {},
        answerLanguages: DEFAULT_ANSWER_LANGUAGES,
      } as never,
      "unused",
    );
  });

  afterAll(async () => {
    setDefaultLanguage("en");
    if (!sql) return;
    for (const s of built) await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("asks a new installation once, and sets the language for the whole server and the seed's untouched texts", async () => {
    const before = await call("GET");
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ firstRun: true, language: "en", organization: "My organization", editable: true });
    expect(before.body.languages).toContainEqual({ code: "it", name: LANGUAGE_FILES.it.name });

    const wrong = await call("PUT", { language: "xx", organization: "Example office" });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(wrong.body)).toMatch(/language/);
    expect(await call("PUT", { language: "it", organization: "  " })).toMatchObject({ status: 400 });
    expect((await call("GET")).body.firstRun).toBe(true);

    const set = await call("PUT", { language: "it", organization: "Ente di esempio" });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ firstRun: false, language: "it", organization: "Ente di esempio" });
    expect(defaultLanguage()).toBe("it");
    expect(await readInstallation(sql)).toEqual({ language: "it", setUp: true });

    const it_ = LANGUAGE_FILES.it;
    const assistants = await sql<{ name: string; greeting: string; suggestions: string[]; disclaimer: string | null; main_language: string | null }[]>`
      SELECT name, greeting, suggestions, disclaimer, main_language FROM assistants ORDER BY created_at, id`;
    expect(assistants[0]).toEqual({ name: it_.seed.assistantName, greeting: it_.seed.greeting, suggestions: it_.seed.suggestions, disclaimer: it_.seed.disclaimer, main_language: "it" });
    // The one changed after the seed keeps its texts and language.
    expect(assistants[1]).toMatchObject({ greeting: "Welcome to the example office.", main_language: "en" });
    // Written as a change: their revision rises, so a console form opened before is refused rather than saved over.
    expect(await sql`SELECT name, default_locale, revision FROM widgets`).toEqual([{ name: it_.seedNames.widget, default_locale: "it", revision: 1 }]);
    expect(await sql`SELECT name, revision FROM knowledge_sources`).toEqual([{ name: it_.seedNames.source, revision: 1 }]);
    expect(await sql`SELECT name FROM tenants`).toEqual([{ name: "Ente di esempio" }]);
    // Later saves (Settings) change the language and the name only: the seed's texts, now as they are, stay.
    const [widgetBefore] = await sql<{ revision: number }[]>`SELECT revision FROM widgets`;
    const later = await call("PUT", { language: "de", organization: "Ente di esempio due" });
    expect(later.body).toMatchObject({ firstRun: false, language: "de", organization: "Ente di esempio due" });
    expect(defaultLanguage()).toBe("de");
    expect(await sql`SELECT name, default_locale, revision FROM widgets`).toEqual([{ name: it_.seedNames.widget, default_locale: "it", revision: widgetBefore!.revision }]);
    expect(await sql`SELECT name FROM knowledge_sources`).toEqual([{ name: it_.seedNames.source }]);
    expect((await sql<{ greeting: string; main_language: string }[]>`SELECT greeting, main_language FROM assistants ORDER BY created_at, id LIMIT 1`)[0]).toEqual({ greeting: it_.seed.greeting, main_language: "it" });
    await call("PUT", { language: "it", organization: "Ente di esempio" });
    // Audited like every change under /v1/admin.
    expect((await sql`SELECT action FROM audit_log WHERE action LIKE '%installation%'`).length).toBeGreaterThan(0);
  });

  it("is read again at start and by every server: the language chosen wins over DEFAULT_LANGUAGE", async () => {
    setDefaultLanguage("en");
    expect(await useInstallationLanguage(sql, "en")).toBe("it");
    expect(defaultLanguage()).toBe("it");
    await sql`DELETE FROM instance_settings WHERE key = 'installation'`;
    expect(await useInstallationLanguage(sql, "de")).toBe("de");
    expect(defaultLanguage()).toBe("de");
    await call("PUT", { language: "it", organization: "Ente di esempio" });
  });

  it("follows PLATFORM_API, and the platform token only while that is unset", async () => {
    const TOKEN = { PLATFORM_ADMIN_TOKEN: "platform-token-0123456789abcdefghijklmnop" };
    const settings: [string, Record<string, string>, boolean][] = [
      ["on, no token", { PLATFORM_API: "on" }, false],
      ["off, a token", { PLATFORM_API: "off", ...TOKEN }, true],
      ["unset, a token", TOKEN, false],
      ["unset, no token", {}, true],
    ];
    for (const [what, env, may] of settings) {
      const on = services(env);
      await useInstallationLanguage(sql, "en");
      expect([what, (await call("GET", undefined, on)).body.editable]).toEqual([what, may]);
      const r = await call("PUT", { language: "it", organization: "Ente di esempio" }, on);
      expect([what, r.status, r.body.error?.details?.reason]).toEqual(may ? [what, 200, undefined] : [what, 403, "platform_operator"]);
    }
  });

  it("is refused when the platform operator runs the server, or another organization shares it", async () => {
    const platform = services({ PLATFORM_ADMIN_TOKEN: "platform-token-0123456789abcdefghijklmnop" });
    // Services start from DEFAULT_LANGUAGE; the server then reads the installation's (main.ts), as here.
    await useInstallationLanguage(sql, "en");
    const op = await call("PUT", { language: "de", organization: "Ente di esempio" }, platform);
    expect(op.status).toBe(403);
    expect(JSON.stringify(op.body)).toContain("platform_operator");
    expect((await call("GET", undefined, platform)).body.editable).toBe(false);

    await createTenant(sql, "Second office");
    const shared = await call("PUT", { language: "de", organization: "Ente di esempio" });
    expect(shared.status).toBe(403);
    expect(JSON.stringify(shared.body)).toContain("shared_installation");
    expect((await call("GET")).body).toMatchObject({ editable: false, language: "it" });
    expect(defaultLanguage()).toBe("it");
  });

  it("migration 096 marks an installation that already has an organization as set up, and leaves a new one to ask", async () => {
    const m096 = readFileSync(join(MIGRATIONS_DIR, "096_installation_setup.sql"), "utf8");
    await sql`DELETE FROM instance_settings WHERE key = 'installation'`;
    await sql.begin((tx) => tx.unsafe(m096));
    expect(await readInstallation(sql)).toEqual({ language: null, setUp: true });
    // A value already there stays as it is.
    await sql`UPDATE instance_settings SET value = '{"language": "it", "setUp": true}' WHERE key = 'installation'`;
    await sql.begin((tx) => tx.unsafe(m096));
    expect(await readInstallation(sql)).toEqual({ language: "it", setUp: true });
    // No organization yet: nothing written, so the first run asks.
    await sql`DELETE FROM instance_settings WHERE key = 'installation'`;
    await sql`DELETE FROM tenants`;
    await sql.begin((tx) => tx.unsafe(m096));
    expect(await readInstallation(sql)).toEqual({ language: null, setUp: false });
  });
});

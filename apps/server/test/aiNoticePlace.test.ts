/**
 * Where the widget shows the AI notice (theme.aiNotice, 1.0.56): a new widget at the start of the conversation; one saved
 * before the setting under the input box, as before; `off` is nobody's default. The check before publication reads the
 * greeting while the notice is off. Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReadinessItem } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";
import { listTemplates } from "../src/templates/assistants.js";

const DB = process.env.TEST_DATABASE_URL;
const SITE = "https://www.example.org";

describe("the AI notice is never switched off for anyone", () => {
  it("no template sets where it shows, and no migration touches it: a widget saved before keeps the notice it had", () => {
    for (const lang of ["en", "it", "zh"] as const) for (const t of listTemplates(lang)) expect(t.widget.theme ?? {}, t.id).not.toHaveProperty("aiNotice");
    const dir = join(import.meta.dirname, "..", "migrations");
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), "utf8"), f).not.toContain("aiNotice");
  });
});

describe.skipIf(!DB)("where the AI notice shows (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let key = "";
  let assistantId = "";

  const req = (method: string, path: string, body?: unknown, auth = true) =>
    app.request(path, {
      method,
      headers: { origin: SITE, ...(auth ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (r: Promise<Response>, status = 200) => {
    const res = await r;
    const text = await res.text();
    expect(res.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const config = async (widgetId: string) => json(req("GET", `/v1/widgets/${widgetId}/config`, undefined, false));
  const widget = async (body: Record<string, unknown> = {}) => (await json(req("POST", "/v1/admin/widgets", { assistantId, name: "Site", allowedOrigins: [SITE], ...body }), 201)).widget;
  const saved = async (id: string) => (await sql<{ theme: Record<string, unknown> }[]>`SELECT theme FROM widgets WHERE id = ${id}`)[0]!.theme;
  const patch = async (id: string, body: unknown, status = 200) => json(req("PATCH", `/v1/admin/widgets/${id}`, body), status);
  /** As a widget saved before 1.0.56. */
  const older = async (id: string) => {
    await sql`UPDATE widgets SET theme = theme - 'aiNotice' WHERE id = ${id}`;
    s.widgets.invalidate(id);
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Org");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
    assistantId = (await json(req("POST", "/v1/admin/assistants", { name: "A" }), 201)).id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("a new widget: at the start of the conversation, saved with it and served to visitors", async () => {
    for (const body of [{}, { theme: { accentColor: "#0b5cad" } }, { theme: { preset: "institutional" } }]) {
      const w = await widget(body);
      expect(w.theme.aiNotice).toBe("start");
      expect((await saved(w.id)).aiNotice).toBe("start");
      expect((await config(w.id)).theme.aiNotice).toBe("start");
    }
  });

  it("a widget saved before the setting: under the input box in the console, and the public config it had", async () => {
    const w = await widget({ theme: { accentColor: "#0b5cad" } });
    await older(w.id);
    expect((await json(req("GET", `/v1/admin/widgets/${w.id}`))).theme.aiNotice).toBe("always");
    expect((await json(req("GET", "/v1/admin/widgets"))).find((x: { id: string }) => x.id === w.id).theme.aiNotice).toBe("always");
    expect((await config(w.id)).theme).not.toHaveProperty("aiNotice");
    // A save of another field keeps it, and so does a theme sent without it by a client that does not know it.
    expect((await patch(w.id, { name: "Renamed" })).theme.aiNotice).toBe("always");
    expect(await saved(w.id)).not.toHaveProperty("aiNotice");
    expect((await patch(w.id, { theme: { accentColor: "#0b5cad" } })).theme.aiNotice).toBe("always");
    // Sent back as the API gave it: under the input box, the config still as before.
    await patch(w.id, { theme: { accentColor: "#0b5cad", aiNotice: "always" } });
    expect((await config(w.id)).theme).not.toHaveProperty("aiNotice");
  });

  it("each value is kept and served; another one is refused, naming the field", async () => {
    const w = await widget();
    for (const value of ["off", "always", "start"]) {
      expect((await patch(w.id, { theme: { aiNotice: value } })).theme.aiNotice).toBe(value);
      expect((await config(w.id)).theme.aiNotice).toBe(value === "always" ? undefined : value);
      expect((await patch(w.id, { name: `Site ${value}` })).theme.aiNotice).toBe(value);
    }
    for (const bad of ["never", "", null, true]) expect((await patch(w.id, { theme: { aiNotice: bad } }, 400)).error.details[0].path).toBe("theme.aiNotice");
    expect((await json(req("GET", `/v1/admin/widgets/${w.id}`))).theme.aiNotice).toBe("start");
  });

  it("a notice the product wrote goes out marked as such, whole; one the site wrote word for word, not marked", async () => {
    const PUBLIC = listTemplates("it").find((t) => t.id === "public-services")!.assistant.disclaimer;
    // The caution goes with the notice, in the short line too.
    const SHORT = "L'IA può sbagliare. Non inserire dati personali.";
    const OWN = "Servizio sperimentale basato su intelligenza artificiale.  Le risposte non sostituiscono gli atti ufficiali.";
    const notices = async (body: Record<string, unknown>) => {
      const a = await json(req("POST", "/v1/admin/assistants", { name: "Desk", mainLanguage: "it", ...body }), 201);
      const c = await config((await widget({ assistantId: a.id, defaultLocale: "it" })).id);
      return [c.assistant.disclaimer, c.stockNotices];
    };
    expect(await notices({ disclaimer: PUBLIC })).toEqual([PUBLIC, { [PUBLIC]: SHORT }]);
    expect(await notices({ disclaimer: LANGUAGE_FILES.it.newAssistant.disclaimer })).toEqual([LANGUAGE_FILES.it.newAssistant.disclaimer, { [LANGUAGE_FILES.it.newAssistant.disclaimer]: "" }]);
    // The template's wording of an earlier release, still saved on a site, reaches visitors in the current one (1.0.55).
    expect(await notices({ disclaimer: PUBLIC.replace("verificarle", "verificale") })).toEqual([PUBLIC, { [PUBLIC]: SHORT }]);
    expect(await notices({ disclaimer: OWN })).toEqual([OWN, undefined]);
    expect(await notices({ disclaimer: null })).toEqual([null, undefined]);
    // Another language's notice too, each for itself: the site's Italian one is not marked.
    expect(await notices({ disclaimer: OWN, texts: { en: { disclaimer: LANGUAGE_FILES.en.newAssistant.disclaimer } } })).toEqual([OWN, { [LANGUAGE_FILES.en.newAssistant.disclaimer]: "" }]);
  });

  it("the check before publication: off, the greeting must say it, in each language shown; a warning, and none with the other values", async () => {
    const a = await json(req("POST", "/v1/admin/assistants", { name: "Sportello", greeting: "Ciao! Come posso aiutarti?", mainLanguage: "it", texts: { en: { greeting: "Hi! I am an AI assistant." } } }), 201);
    const w = await widget({ assistantId: a.id, defaultLocale: "it", theme: { privacyUrl: "https://www.example.org/privacy" } });
    const check = async (): Promise<ReadinessItem> => (await json(req("GET", `/v1/admin/widgets/${w.id}/readiness`))).items.find((i: ReadinessItem) => i.id === "ai_disclosure");
    expect(await check()).toMatchObject({ state: "ok", reason: "builtin" });
    await patch(w.id, { theme: { aiNotice: "always" } });
    expect(await check()).toMatchObject({ state: "ok", reason: "builtin" });
    await patch(w.id, { theme: { aiNotice: "off" } });
    expect(await check()).toMatchObject({ state: "todo", reason: "notice_off", severity: "advice", confirmable: true, params: { greetings: [{ language: "it", text: "Ciao! Come posso aiutarti?" }] } });
    // Said in the greeting.
    await json(req("PATCH", `/v1/admin/assistants/${a.id}`, { greeting: "Ciao! Sono l'assistente IA del Comune." }));
    expect(await check()).toMatchObject({ state: "ok", reason: "greeting" });
    // Said elsewhere on the site: a person confirms, until a greeting changes.
    await json(req("PATCH", `/v1/admin/assistants/${a.id}`, { greeting: "Buongiorno!" }));
    const open = await check();
    await json(req("POST", `/v1/admin/widgets/${w.id}/readiness/confirm`, { check: "ai_disclosure", note: "Detto nella pagina", fingerprint: open.fingerprint, revision: open.revision }));
    expect((await check()).state).toBe("confirmed");
    await json(req("PATCH", `/v1/admin/assistants/${a.id}`, { greeting: "Buonasera!" }));
    expect(await check()).toMatchObject({ state: "todo", confirmation: { outdated: true } });
  });
});

/**
 * Where the widget shows the AI notice (theme.aiNotice, 1.0.56): a new widget not at all (`off`: its AI tag stands beside the
 * assistant's name); one saved before the setting under the input box, as before. The check before publication reads the
 * words of a notice only while it shows. Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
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

describe("the AI notice of a widget saved before the setting", () => {
  it("no template sets where it shows, and no migration touches it: it keeps the notice it had", () => {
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
  /** As a widget saved before 1.0.56 (its config not read yet: a server keeps what it read for a few seconds). */
  const older = (id: string) => sql`UPDATE widgets SET theme = theme - 'aiNotice' WHERE id = ${id}`;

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

  it("a new widget, whatever its style: no notice, saved with it and served to visitors", async () => {
    for (const body of [{}, { theme: { accentColor: "#0b5cad" } }, { theme: { preset: "institutional" } }]) {
      const w = await widget(body);
      expect(w.theme.aiNotice).toBe("off");
      expect((await saved(w.id)).aiNotice).toBe("off");
      expect((await config(w.id)).theme.aiNotice).toBe("off");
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

  it("a theme sent without the setting keeps the widget's: what created a widget, sent again, changes nothing", async () => {
    const body = { theme: { accentColor: "#0b5cad", preset: "institutional" } };
    const w = await widget(body);
    for (const value of ["off", "start", "always"]) {
      await patch(w.id, { theme: { ...body.theme, aiNotice: value } });
      expect((await patch(w.id, body)).theme).toMatchObject({ ...body.theme, aiNotice: value });
      expect(await saved(w.id)).toMatchObject({ ...body.theme, aiNotice: value });
    }
    // Only that: another field left out is still taken away, as before.
    expect((await patch(w.id, { theme: { preset: "institutional" } })).theme).not.toMatchObject({ accentColor: "#0b5cad" });
  });

  it("each value is kept and served; another one is refused, naming the field", async () => {
    const w = await widget();
    for (const value of ["start", "always", "off", "start"]) {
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

  it("the check before publication: the words of a notice count while it shows; off, the AI tag says it, with no warning", async () => {
    const a = await json(req("POST", "/v1/admin/assistants", { name: "Sportello", greeting: "Ciao! Come posso aiutarti?", disclaimer: "Le risposte possono contenere errori.", mainLanguage: "it" }), 201);
    const w = await widget({ assistantId: a.id, defaultLocale: "it", theme: { privacyUrl: "https://www.example.org/privacy" } });
    const check = async (): Promise<ReadinessItem> => (await json(req("GET", `/v1/admin/widgets/${w.id}/readiness`))).items.find((i: ReadinessItem) => i.id === "ai_disclosure");
    expect(await check()).toMatchObject({ state: "ok", reason: "tag" });
    for (const aiNotice of ["start", "always"]) {
      await patch(w.id, { theme: { aiNotice } });
      expect(await check()).toMatchObject({ state: "todo", reason: "custom_text", severity: "blocking" });
    }
    await json(req("PATCH", `/v1/admin/assistants/${a.id}`, { disclaimer: null }));
    expect(await check()).toMatchObject({ state: "ok", reason: "builtin" });
  });

  it("the check before publication asks for the notice's translation only while the notice shows; a channel starts with it whatever the setting", async () => {
    const a = await json(req("POST", "/v1/admin/assistants", { name: "Sportello", greeting: "Ciao!", disclaimer: "Risposte dell'intelligenza artificiale del Comune.", mainLanguage: "it", texts: { en: { name: "Desk", greeting: "Hi!" } } }), 201);
    const w = await widget({ assistantId: a.id, defaultLocale: "it" });
    const asked = async () => (await json(req("GET", `/v1/admin/widgets/${w.id}/readiness`))).items.find((i: ReadinessItem) => i.id === "assistant_languages");
    expect(await asked()).toMatchObject({ state: "ok" });
    for (const aiNotice of ["start", "always"]) {
      await patch(w.id, { theme: { aiNotice } });
      expect(await asked()).toMatchObject({ state: "todo", params: { lines: [{ reason: "missing", language: "en", texts: ["disclaimer"] }] } });
    }
    await patch(w.id, { theme: { aiNotice: "off" } });
    expect(await asked()).toMatchObject({ state: "ok" });
    await sql`UPDATE widgets SET kind = 'channel' WHERE id = ${w.id}`;
    expect(await asked()).toMatchObject({ state: "todo", params: { lines: [{ texts: ["disclaimer"] }] } });
  });
});

/**
 * Assistant templates and the demo gallery: every template exists in every console
 * language, every demo site's knowledge answers its own evaluation questions, and
 * installing the gallery twice changes nothing.
 */
import { AssistantInput, WidgetInput } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp, DEMO_CSP } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { retrieve } from "../src/knowledge/retrieve.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";
import { listTemplates, TEMPLATES } from "../src/templates/assistants.js";
import { GALLERY_SITES as DEMO_SITES } from "../src/templates/gallery.js";
import { installDemoGallery } from "../src/templates/gallery.js";

const DB = process.env.TEST_DATABASE_URL;

describe("assistant templates", () => {
  it("cover several kinds of use, each in every console language", () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(7);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    const en = listTemplates("en");
    for (const locale of ["it", "zh"] as const) {
      const local = listTemplates(locale);
      expect(local.map((t) => t.id)).toEqual(en.map((t) => t.id));
      local.forEach((t, i) => {
        // Visitor-facing texts are translated; the instructions the model reads stay the same,
        // unless a text has its own for operators who edit them in that language.
        expect(t.assistant.greeting).not.toBe(en[i]!.assistant.greeting);
        expect(t.name).not.toBe(en[i]!.name);
        if (!TEMPLATES.find((d) => d.id === t.id)!.text[locale].instructions) expect(t.assistant.instructions).toBe(en[i]!.assistant.instructions);
      });
    }
    for (const locale of ["en", "it", "zh"] as const) {
      for (const t of listTemplates(locale)) {
        // Each template is a valid assistant as it stands.
        expect(() => AssistantInput.parse({ name: t.name, ...t.assistant, guardrails: { blockedTopics: t.assistant.blockedTopics } })).not.toThrow();
        expect(t.assistant.suggestions.length).toBeGreaterThanOrEqual(2);
        expect(t.assistant.suggestions.length).toBeLessThanOrEqual(6);
        expect(t.widget.teaser?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });

  it("list what serves the public first, and what is written for the organization's own sector before the others", () => {
    const ids = (sector?: "general" | "public") => listTemplates("it", sector).map((t) => t.id);
    // Every template has its place: a new one is put in LISTED (templates/assistants.ts), not left at the end.
    expect(ids()).toEqual(["customer-support", "public-services", "online-store", "education", "it-helpdesk", "hr-policies", "developer-docs"]);
    expect(ids("general")).toEqual(ids());
    expect(ids("public")).toEqual(["public-services", "customer-support", "online-store", "education", "it-helpdesk", "hr-policies", "developer-docs"]);
  });

  it("sets up the public services template for an Italian municipality", () => {
    const pa = listTemplates("it").find((t) => t.id === "public-services")!;
    expect(pa.widget).toMatchObject({ preset: "institutional", defaultLocale: "it", helpCenter: true, attachments: false });
    expect(pa.assistant).toMatchObject({ redactPii: true, promptInjection: true });
    expect(pa.assistant.handoff.enabled).toBe(true);
    // AI Act art. 50: the disclaimer says the assistant uses AI.
    expect(pa.assistant.disclaimer).toMatch(/intelligenza artificiale/);
    expect(listTemplates("en").find((t) => t.id === "public-services")!.widget.defaultLocale).toBeUndefined();
  });

  it("a public body's template addresses visitors formally (Lei) in its setting and its instructions; the others keep each language's usual form (1.0.55)", () => {
    for (const locale of ["en", "it", "zh"] as const)
      for (const t of listTemplates(locale)) {
        if (t.id !== "public-services") {
          expect(t.assistant.style.address, t.id).toBeUndefined();
          continue;
        }
        expect(t.assistant.style.address, locale).toBe("formal");
        // A value the assistant API takes as it is.
        expect(AssistantInput.parse({ name: t.name, ...t.assistant }).style.address).toBe("formal");
      }
    const words = listTemplates("it").find((t) => t.id === "public-services")!.assistant.instructions;
    expect(words).toMatch(/dai del Lei\./);
    expect(words).not.toMatch(/dai del tu/);
  });

  it("the public services template keeps conversations in the open tab only and asks at the close whether to keep them on the device; the other templates keep the general defaults", () => {
    for (const locale of ["en", "it", "zh"] as const)
      for (const t of listTemplates(locale)) {
        if (t.id !== "public-services") {
          expect(t.widget.features, t.id).toBeUndefined();
          expect(t.widget.theme, t.id).toBeUndefined();
          continue;
        }
        // Tab storage; kept on the device only where the visitor says yes, for the default days (1.0.56); a reopened chat
        // starts a new one.
        expect(t.widget.features).toEqual({ storage: "session", keep: true, keepAsk: true });
        expect(t.widget.theme).toEqual({ resumeConversation: "new" });
        // Values the widget API takes as they are.
        expect(() => WidgetInput.parse({ assistantId: "ast_1", name: "Sito", allowedOrigins: [], theme: { ...t.widget.theme }, features: { ...t.widget.features } })).not.toThrow();
      }
  });

  it("has one demo site per template, with knowledge behind every evaluation question", () => {
    for (const lang of ["en", "it"]) expect(DEMO_SITES.filter((s) => s.lang === lang).map((s) => s.template).sort()).toEqual(TEMPLATES.map((t) => t.id).sort());
    for (const site of DEMO_SITES) {
      const text = site.docs.map((d) => d.content).join("\n").toLowerCase();
      expect(site.evals.length, site.brand).toBeGreaterThanOrEqual(3);
      for (const e of site.evals) for (const m of e.mustInclude) expect(text, `${site.brand}: ${m}`).toContain(m.toLowerCase());
    }
  });

  it("offers on each site only questions its knowledge answers, and every Italian site has its own", () => {
    for (const site of DEMO_SITES) {
      // A site's own suggestions are evaluation questions, whose answers the install test finds in its knowledge.
      for (const q of site.suggestions ?? []) expect(site.evals.map((e) => e.question), `${site.brand}: ${q}`).toContain(q);
      if (site.lang === "it") expect(site.suggestions?.length, site.brand).toBeGreaterThanOrEqual(3);
    }
    // Every brand names its own source, assistant and widget, so no two sites (in any language) share one.
    const brands = DEMO_SITES.map((s) => s.brand);
    expect(new Set(brands).size).toBe(brands.length);
  });
});

describe.skipIf(!DB)("demo gallery", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "true" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Gallery");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("lists templates in the console's language", async () => {
    const res = await app.request("/v1/admin/assistant-templates?locale=it", { headers: { authorization: `Bearer ${adminKey}` } });
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.map((t: { id: string }) => t.id)).toEqual(listTemplates("it").map((t) => t.id));
    expect(list[0].assistant.greeting).toBe(TEMPLATES.find((t) => t.id === list[0].id)!.text.it.greeting);
    // A public body finds the template written for it first, once the organization's sector says so.
    const settings = (body: unknown) => app.request("/v1/admin/settings", { method: "PATCH", headers: { authorization: `Bearer ${adminKey}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await settings({ sector: "public" })).status).toBe(200);
    try {
      const own = await (await app.request("/v1/admin/assistant-templates?locale=it", { headers: { authorization: `Bearer ${adminKey}` } })).json();
      expect(own.map((t: { id: string }) => t.id)).toEqual(listTemplates("it", "public").map((t) => t.id));
      expect(own[0].id).toBe("public-services");
    } finally {
      expect((await settings({ sector: "general" })).status).toBe(200);
    }
    expect((await app.request("/v1/admin/assistant-templates?locale=xx", { headers: { authorization: `Bearer ${adminKey}` } })).status).toBe(400);
    expect((await app.request("/v1/admin/assistant-templates")).status).toBe(401);
  });

  /** The widget of each site as /demo/sites.json gives it, from a new app (each caches the lookup for 10 s). */
  const galleryWidgets = async () => {
    const res = await createApp(s).request("/demo/sites.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const sites = (await res.json()) as { template: string; widgetId: string | null }[];
    expect(sites.map((x) => x.template)).toEqual(DEMO_SITES.map((x) => x.template));
    return sites.map((x) => x.widgetId);
  };

  it("gives the demo page no widget while the gallery is not installed", async () => {
    expect(await galleryWidgets()).toEqual(DEMO_SITES.map(() => null));
  });

  it("installs once, and finds each site's answers in its own knowledge", async () => {
    const opts = { allowedOrigins: ["http://localhost:8787"], secretKey: "test-secret-key-0123456789abcdefghijkl", dailyTokenBudget: 1000 };
    const first = await installDemoGallery({ sql, log: s.log, embeddings: null, allowPrivate: false }, tenantId, opts);
    const again = await installDemoGallery({ sql, log: s.log, embeddings: null, allowPrivate: false }, tenantId, opts);
    expect(again).toEqual(first);
    expect(first).toHaveLength(DEMO_SITES.length);
    const [counts] = await sql<{ a: string; w: string; e: string; c: string }[]>`
      SELECT (SELECT count(*) FROM assistants WHERE tenant_id = ${tenantId}) AS a,
             (SELECT count(*) FROM widgets WHERE tenant_id = ${tenantId}) AS w,
             (SELECT count(*) FROM eval_suites WHERE tenant_id = ${tenantId}) AS e,
             (SELECT count(*) FROM eval_cases WHERE tenant_id = ${tenantId}) AS c`;
    const cases = DEMO_SITES.reduce((n, x) => n + x.evals.length, 0);
    expect(counts).toEqual({ a: String(DEMO_SITES.length), w: String(DEMO_SITES.length), e: String(DEMO_SITES.length), c: String(cases) });

    const [widget] = await sql<{ theme: { accentColor: string; teaser: string }; features: { helpCenter: boolean; attachments: boolean }; daily_token_budget: number }[]>`SELECT theme, features, daily_token_budget FROM widgets WHERE id = ${first[1]!.widgetId}`;
    expect(widget!.theme.accentColor).toBe(DEMO_SITES[1]!.accent);
    expect(widget!.theme.teaser).toBe(TEMPLATES.find((t) => t.id === DEMO_SITES[1]!.template)!.text.en.teaser);
    expect(widget!.daily_token_budget).toBe(1000);
    // Each widget takes the layout its template suggests (help center tabs, attachments).
    const def = TEMPLATES.find((t) => t.id === DEMO_SITES[1]!.template)!;
    expect(widget!.features).toMatchObject(def.widget);
    expect(new Set(TEMPLATES.map((t) => t.widget.helpCenter))).toEqual(new Set([true, false]));
    // And its design preset where it has one: public services in the institutional look (1.0.55).
    const pa = DEMO_SITES.findIndex((x) => x.template === "public-services");
    const [paWidget] = await sql<{ theme: { preset?: string } }[]>`SELECT theme FROM widgets WHERE id = ${first[pa]!.widgetId}`;
    expect(paWidget!.theme.preset).toBe("institutional");
    expect((await sql<{ theme: { preset?: string } }[]>`SELECT theme FROM widgets WHERE id = ${first[1]!.widgetId}`)[0]!.theme.preset).toBe("default");
    // New widgets: the AI tag beside the name, no notice (1.0.56), whatever the template.
    expect((await sql<{ at: string }[]>`SELECT DISTINCT theme->>'aiNotice' AS at FROM widgets WHERE tenant_id = ${tenantId}`).map((r) => r.at)).toEqual(["off"]);

    // An operator's assistant with the same name and source is never taken over.
    await sql`UPDATE assistant_versions SET created_by = 'someone' WHERE assistant_id = ${first[2]!.assistantId}`;
    const third = await installDemoGallery({ sql, log: s.log, embeddings: null, allowPrivate: false }, tenantId, opts);
    expect(third[2]!.assistantId).not.toBe(first[2]!.assistantId);
    await sql`DELETE FROM widgets WHERE assistant_id = ${third[2]!.assistantId}`;
    await sql`DELETE FROM eval_suites WHERE assistant_id = ${third[2]!.assistantId}`;
    await sql`DELETE FROM assistants WHERE id = ${third[2]!.assistantId}`;
    await sql`UPDATE assistant_versions SET created_by = 'demo-gallery' WHERE assistant_id = ${first[2]!.assistantId}`;

    // A suite left empty by an interrupted install gets its cases back on the next run.
    await sql`DELETE FROM eval_cases WHERE suite_id = ${first[0]!.suiteId}`;
    expect(await installDemoGallery({ sql, log: s.log, embeddings: null, allowPrivate: false }, tenantId, opts)).toEqual(first);
    const [{ n }] = await sql<{ n: string }[]>`SELECT count(*) AS n FROM eval_cases WHERE suite_id = ${first[0]!.suiteId}`;
    expect(Number(n)).toBe(DEMO_SITES[0]!.evals.length);

    // Keyword search alone (no embeddings) puts every required fact in the top passages.
    for (const [i, site] of DEMO_SITES.entries()) {
      for (const e of site.evals) {
        const found = await retrieve(sql, { embeddings: null }, s.log, { tenantId, sourceIds: [first[i]!.sourceId], access: ["public"], query: e.question, limit: 3 });
        const text = found.map((p) => p.content).join("\n").toLowerCase();
        for (const m of e.mustInclude) expect(text, `${site.brand}: "${e.question}" → ${m}`).toContain(m.toLowerCase());
      }
    }
  });

  it("serves the gallery's site descriptions to the demo page", async () => {
    const res = await app.request("/demo/sites.json");
    expect(res.status).toBe(200);
    const sites = await res.json();
    expect(sites.map((x: { template: string }) => x.template)).toEqual(DEMO_SITES.map((x) => x.template));
    expect(sites[0]).toMatchObject({ brand: DEMO_SITES[0]!.brand, accent: DEMO_SITES[0]!.accent });
    expect(sites[0].topics).toHaveLength(DEMO_SITES[0]!.docs.length);
    // Each site offers its own questions, else its template's in the site's language: never another language's.
    for (const [i, site] of DEMO_SITES.entries()) {
      const def = TEMPLATES.find((t) => t.id === site.template)!;
      expect(sites[i], site.brand).toMatchObject({ lang: site.lang, brand: site.brand, suggestions: site.suggestions ?? def.text[site.lang].suggestions });
    }
    expect(sites[0].suggestions.length).toBeGreaterThan(0);
    expect((await app.request("/demo")).status).toBe(200);
  });

  it("gives the demo page the installed gallery's widgets: of the first organization, made by the gallery, those still there", async () => {
    const deps = { sql, log: s.log, embeddings: null, allowPrivate: false };
    const opts = { allowedOrigins: ["http://localhost:8787"], secretKey: "test-secret-key-0123456789abcdefghijkl", dailyTokenBudget: 1000 };
    const installed = await installDemoGallery(deps, tenantId, opts);
    expect(await galleryWidgets()).toEqual(installed.map((x) => x.widgetId));

    // Each page in the colour its widget is saved with, so page and chat agree. A gallery installed before 1.0.55 (or
    // recoloured in the console) keeps its widget's colour, on the widget and on the page: installing again changes neither.
    const accents = async () => ((await (await createApp(s).request("/demo/sites.json")).json()) as { accent: string }[]).map((x) => x.accent);
    expect(await accents()).toEqual(DEMO_SITES.map((x) => x.accent));
    const pa = installed.findIndex((x) => x.lang === "it" && x.template === "public-services");
    const paTheme = async () => (await sql<{ theme: { accentColor: string; preset: string } }[]>`SELECT theme FROM widgets WHERE id = ${installed[pa]!.widgetId}`)[0]!.theme;
    const saved = await paTheme();
    expect(saved).toMatchObject({ accentColor: DEMO_SITES[pa]!.accent, preset: "institutional" });
    await sql`UPDATE widgets SET theme = theme || '{"accentColor":"#15803d","preset":"default"}'::jsonb WHERE id = ${installed[pa]!.widgetId}`;
    try {
      expect(await installDemoGallery(deps, tenantId, opts)).toEqual(installed);
      expect(await paTheme()).toMatchObject({ accentColor: "#15803d", preset: "default" });
      expect(await accents()).toEqual(DEMO_SITES.map((x, i) => (i === pa ? "#15803d" : x.accent)));
      // A saved value that is not a colour never reaches the page: the site's own instead.
      await sql`UPDATE widgets SET theme = theme || '{"accentColor":"red;x"}'::jsonb WHERE id = ${installed[pa]!.widgetId}`;
      expect((await accents())[pa]).toBe(DEMO_SITES[pa]!.accent);
    } finally {
      await sql`UPDATE widgets SET theme = ${sql.json(saved as never)} WHERE id = ${installed[pa]!.widgetId}`;
    }

    // Another organization's gallery is not this server's demo.
    const other = await createTenant(sql, "Other");
    await installDemoGallery(deps, other, opts);
    expect(await galleryWidgets()).toEqual(installed.map((x) => x.widgetId));

    // A repurposed assistant must not put another source on the public demo page.
    await sql`UPDATE assistants SET source_ids = ARRAY[${installed[1]!.sourceId}]::text[] WHERE id = ${installed[0]!.assistantId}`;
    try {
      expect((await galleryWidgets())[0]).toBeNull();
    } finally {
      await sql`UPDATE assistants SET source_ids = ARRAY[${installed[0]!.sourceId}]::text[] WHERE id = ${installed[0]!.assistantId}`;
    }

    // Partly installed: a site whose widget was removed, or whose assistant an operator made, is left out.
    await sql`DELETE FROM widgets WHERE id = ${installed[1]!.widgetId}`;
    await sql`UPDATE assistant_versions SET created_by = 'someone' WHERE assistant_id = ${installed[2]!.assistantId}`;
    try {
      expect(await galleryWidgets()).toEqual(installed.map((x, i) => (i === 1 || i === 2 ? null : x.widgetId)));
    } finally {
      await sql`UPDATE assistant_versions SET created_by = 'demo-gallery' WHERE assistant_id = ${installed[2]!.assistantId}`;
    }
    // Running the gallery again brings the site back.
    const again = await installDemoGallery(deps, tenantId, opts);
    expect(await galleryWidgets()).toEqual(again.map((x) => x.widgetId));
    expect(again[1]!.widgetId).not.toBe(installed[1]!.widgetId);
  });

  it("adds the Italian sites to a server with the English ones only, without touching those (1.0.48 servers)", async () => {
    const deps = { sql, log: s.log, embeddings: null, allowPrivate: false };
    const opts = { allowedOrigins: ["http://localhost:8787"], secretKey: "test-secret-key-0123456789abcdefghijkl", dailyTokenBudget: 1000 };
    const tenant = await createTenant(sql, "English only");
    const before = await installDemoGallery(deps, tenant, opts);
    // As a server set up before the Italian sites: only the English parts exist.
    const it = before.filter((x) => x.lang === "it");
    await sql`DELETE FROM widgets WHERE id = ANY(${it.map((x) => x.widgetId)}::text[])`;
    await sql`DELETE FROM eval_suites WHERE id = ANY(${it.map((x) => x.suiteId)}::text[])`;
    await sql`DELETE FROM assistants WHERE id = ANY(${it.map((x) => x.assistantId)}::text[])`;
    await sql`DELETE FROM knowledge_sources WHERE id = ANY(${it.map((x) => x.sourceId)}::text[])`;
    const rows = () => sql`
      SELECT 'a' AS kind, id, to_jsonb(a) AS row FROM assistants a WHERE tenant_id = ${tenant}
      UNION ALL SELECT 'w', id, to_jsonb(w) FROM widgets w WHERE tenant_id = ${tenant}
      UNION ALL SELECT 's', id, to_jsonb(e) FROM eval_suites e WHERE tenant_id = ${tenant}
      ORDER BY 1, 2`;
    const english = await rows();
    expect(english).toHaveLength(3 * (before.length - it.length));

    const after = await installDemoGallery(deps, tenant, opts);
    // The English assistants, widgets and suites are the same rows, unchanged; the Italian ones are new.
    expect(after.filter((x) => x.lang === "en")).toEqual(before.filter((x) => x.lang === "en"));
    const now = await rows();
    for (const r of english) expect(now.find((n) => n.id === r.id), `${r.kind} ${r.id}`).toEqual(r);
    expect(now).toHaveLength(3 * before.length);
    // Each Italian site speaks Italian: its assistant's texts and questions, and its widget whatever the browser.
    for (const site of after.filter((x) => x.lang === "it")) {
      const data = DEMO_SITES.find((d) => d.lang === "it" && d.template === site.template)!;
      const def = TEMPLATES.find((t) => t.id === site.template)!;
      const [a] = await sql<{ greeting: string; suggestions: string[] }[]>`SELECT greeting, suggestions FROM assistants WHERE id = ${site.assistantId}`;
      expect(a, data.brand).toEqual({ greeting: def.text.it.greeting, suggestions: data.suggestions });
      const [w] = await sql<{ default_locale: string | null; theme: { teaser: string } }[]>`SELECT default_locale, theme FROM widgets WHERE id = ${site.widgetId}`;
      expect({ locale: w!.default_locale, teaser: w!.theme.teaser }, data.brand).toEqual({ locale: "it", teaser: def.text.it.teaser });
    }
  });

  it("serves the demo page with a rule of its own: scripts from this server only, never framed", async () => {
    const directives = new Map(DEMO_CSP.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name!, sources]));
    expect(directives.get("script-src")).toEqual(["'self'"]);
    // Requests go to https sites no further than images already do: a picture in the site's colour is read from its host.
    expect(directives.get("connect-src")).toEqual(["'self'", "https:"]);
    expect(directives.get("img-src")).toContain("https:");
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'none'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    // Injected markup cannot post a form anywhere (the widget's own forms are sent by script).
    expect(directives.get("form-action")).toEqual(["'none'"]);
    for (const path of ["/demo", "/demo/demo.js"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-security-policy"), path).toBe(DEMO_CSP);
      expect(res.headers.get("cache-control"), path).toBe("no-cache");
    }
    expect((await app.request("/demo/demo.js")).headers.get("content-type")).toMatch(/^text\/javascript/);
    // No inline script, which the rule would block: the page's script is its own file.
    const html = await (await app.request("/demo")).text();
    expect(html).toContain('<script src="/demo/demo.js">');
    expect(html.toLowerCase().split("<script")).toHaveLength(2);
  });

  it("serves the console with a rule that lets a form post to this server only", async () => {
    const res = await app.request("/admin/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("form-action 'self'");
  });
});

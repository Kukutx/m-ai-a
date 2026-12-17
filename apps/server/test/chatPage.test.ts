/**
 * The chat page (1.0.55): /c/{widgetId} shows a widget's chat as a page of its own, only while the widget has it on.
 * Framed only on the chat page's own host (CHAT_PAGE_URL), and there only by the widget's allowed websites; every page
 * of the console's host keeps frame-ancestors 'none' (ADR 0008). The page's origin counts as allowed for that widget.
 * The database part needs TEST_DATABASE_URL (the schema is dropped and recreated); the rest runs without it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { frameAncestors, widgetAllowsOrigin } from "../src/auth/origin.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { configWarnings, ConfigError, loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { chatPageHtml } from "../src/http/chatPage.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const SECRET = "test-secret-key-0123456789abcdefghijkl";
const BASE = "https://assistant.example.org";
const PAGE_HOST = "chat.example.org";
const PAGE = `https://${PAGE_HOST}`;
const SITE = "https://www.comune.example.com";
const INTRANET = "https://*.intranet.example.com";

/** A page's rule as directives. */
const rule = (r: Response) =>
  new Map((r.headers.get("content-security-policy") ?? "").split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k!, v.join(" ")]));

describe("the chat page's frame rule from the allowed websites", () => {
  it("lists each origin and subdomain wildcard, and nothing else", () => {
    expect(frameAncestors([SITE, INTRANET, "http://localhost:3000"])).toBe(`${SITE} ${INTRANET} http://localhost:3000`);
    // Saved before normalizing, or twice: one entry, as browsers send it.
    expect(frameAncestors(["HTTPS://WWW.Comune.Example.com:443/", SITE])).toBe(SITE);
  });

  it("never lets every site frame it: '*' gives no source, nor a wildcard on a public suffix or anything not an origin", () => {
    expect(frameAncestors(["*"])).toBe("'none'");
    expect(frameAncestors(["*", SITE])).toBe(SITE);
    expect(frameAncestors(["https://*.co.uk", "https://*.github.io", "https://*"])).toBe("'none'");
    // What a CSP would read as more than one source, or another directive, is never written into the rule.
    expect(frameAncestors(["https://a.example.com; script-src *", "https://a.example.com b.example.com", "javascript:x", "https://ex ample.com"])).toBe("'none'");
    expect(frameAncestors([])).toBe("'none'");
  });

  it("answers the page's origin for a widget with its chat page on, and only then", () => {
    const widget = (chatPage: boolean) => ({ allowed_origins: [SITE], features: { chatPage } });
    expect(widgetAllowsOrigin(PAGE, widget(true), PAGE)).toBe(true);
    expect(widgetAllowsOrigin(`${PAGE}/`, widget(true), PAGE)).toBe(true);
    expect(widgetAllowsOrigin(PAGE, widget(false), PAGE)).toBe(false);
    expect(widgetAllowsOrigin("https://other.example.net", widget(true), PAGE)).toBe(false);
    expect(widgetAllowsOrigin(SITE, widget(false), PAGE)).toBe(true);
  });

  it("escapes the assistant's name and the page's language", () => {
    const html = chatPageHtml({ lang: 'it"><x', title: "</title><script>alert(1)</script>", note: "<b>", loader: `${BASE}/widget/loader.js`, widgetId: "wgt_1", nonce: "n0" });
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&#60;/title&#62;&#60;script&#62;");
    expect(html).toContain('lang="it&#34;&#62;&#60;x"');
    expect(html).toContain("&#60;b&#62;");
  });
});

describe("CHAT_PAGE_URL", () => {
  const load = (env: Record<string, string>) => loadConfig({ SECRET_KEY: SECRET, PUBLIC_BASE_URL: BASE, ...env });
  const problems = (env: Record<string, string>) => {
    try {
      load(env);
      return [];
    } catch (err) {
      return (err as ConfigError).problems;
    }
  };

  it("is a host name of its own, never the console's", () => {
    expect(problems({ CHAT_PAGE_URL: PAGE })).toEqual([]);
    expect(problems({ CHAT_PAGE_URL: `${PAGE}/` })).toEqual([]);
    // Another port of the same host name still shares the console's cookie.
    expect(problems({ CHAT_PAGE_URL: "https://assistant.example.org:8443" })).toEqual([expect.stringMatching(/host name of its own/)]);
    expect(problems({ CHAT_PAGE_URL: BASE })).toEqual([expect.stringMatching(/host name of its own/)]);
    expect(problems({ CHAT_PAGE_URL: `${PAGE}/chat` })).toEqual([expect.stringMatching(/address alone/)]);
    expect(problems({ CHAT_PAGE_URL: "ftp://chat.example.org" })).toEqual([expect.stringMatching(/http or https/)]);
  });

  it("warns in production when it is not https", () => {
    expect(configWarnings(load({ NODE_ENV: "production", CHAT_PAGE_URL: "http://chat.example.org" }))).toContainEqual(expect.stringMatching(/CHAT_PAGE_URL uses http/));
    expect(configWarnings(load({ NODE_ENV: "production", CHAT_PAGE_URL: PAGE })).filter((w) => w.includes("CHAT_PAGE_URL"))).toEqual([]);
  });
});

describe.skipIf(!DB)("the chat page (postgres)", () => {
  let sql: Sql;
  /** One server without a chat page host, one with it, on the same database. */
  const servers: { s: Services; app: ReturnType<typeof createApp> }[] = [];
  let key = "";
  let widgetId = "";
  let theme: Record<string, unknown> = {};
  let features: Record<string, unknown> = {};
  let channelId = "";

  const onlyMain = () => servers[0]!.app;
  const withHost = () => servers[1]!.app;
  /** A request as the browser sends it to `host`. */
  const get = (app: ReturnType<typeof createApp>, host: string, path: string, headers: Record<string, string> = {}) =>
    app.request(`https://${host}${path}`, { headers: { host, ...headers } });
  /** The admin API, on the console's host of `app`. */
  const admin = async (method: string, path: string, body?: unknown, status = 200, app = onlyMain()) => {
    const r = await app.request(`${BASE}/v1/admin${path}`, {
      method,
      headers: { host: "assistant.example.org", authorization: `Bearer ${key}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  /** A change saved through both servers, so each one's widget cache (per process) forgets the widget. */
  const patch = async (body: unknown) => {
    for (const { app } of servers) await admin("PATCH", `/widgets/${widgetId}`, body, 200, app);
  };
  const setPage = (on: boolean) => patch({ theme, features: { ...features, chatPage: on } });
  const session = (app: ReturnType<typeof createApp>, origin: string) =>
    app.request(`${BASE}/v1/sessions`, {
      method: "POST",
      headers: { host: "assistant.example.org", origin, "content-type": "application/json" },
      body: JSON.stringify({ widgetId }),
    });

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    for (const extra of [{}, { CHAT_PAGE_URL: PAGE }]) {
      // The second serves the console too, so its own host is seen to keep it out.
      const serveConsole = extra.CHAT_PAGE_URL ? "true" : "false";
      const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: serveConsole, PUBLIC_BASE_URL: `${BASE}/`, DEFAULT_LANGUAGE: "it", ...extra });
      const s = createServices(cfg, { sql, log: createLogger("silent"), models });
      servers.push({ s, app: createApp(s) });
    }
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    key = k.key;
    const a = await admin("POST", "/assistants", { name: "Sportello <Comune>" }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Sito", allowedOrigins: [SITE, INTRANET], defaultLocale: "it" }, 201);
    widgetId = w.widget.id;
    theme = w.widget.theme;
    features = w.widget.features;
    const ch = await admin("POST", "/widgets", { kind: "channel", assistantId: a.id, name: "Telegram" }, 201);
    channelId = ch.widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      for (const { s } of servers) await s.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("is off for a new widget: its address answers as for no widget, and the page's origin is refused", async () => {
    expect(features.chatPage).toBe(false);
    for (const [app, host] of [
      [onlyMain(), "assistant.example.org"],
      [withHost(), PAGE_HOST],
    ] as const) {
      for (const id of [widgetId, "wgt_unknown", channelId]) {
        const r = await get(app, host, `/c/${id}`);
        expect(r.status, `${host} ${id}`).toBe(404);
        expect(r.headers.get("content-type")).toMatch(/^text\/html/);
        expect(rule(r).get("frame-ancestors")).toBe("'none'");
        expect(rule(r).get("script-src")).toBeUndefined();
        // In the installation's language.
        expect(await r.text()).toContain("Questa chat non è disponibile.");
      }
    }
    expect((await session(onlyMain(), BASE)).status).toBe(403);
    expect((await session(withHost(), PAGE)).status).toBe(403);
    expect((await admin("GET", `/widgets/${widgetId}/snippet`)).chatPage).toBeNull();
  });

  it("on the console's host, opens directly only: frame-ancestors 'none', the loader inline and already open", async () => {
    await setPage(true);
    expect((await admin("GET", `/widgets/${widgetId}`)).features.chatPage).toBe(true);
    expect((await admin("GET", `/widgets/${widgetId}/snippet`)).chatPage).toEqual({ url: `${BASE}/c/${widgetId}`, framable: false });
    const r = await get(onlyMain(), "assistant.example.org", `/c/${widgetId}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    expect(r.headers.get("cache-control")).toMatch(/no-cache/);
    const csp = rule(r);
    expect(csp.get("frame-ancestors")).toBe("'none'");
    expect(csp.get("default-src")).toBe("'none'");
    expect(csp.get("script-src")).toBe(BASE);
    expect(csp.get("connect-src")).toBe(BASE);
    expect(csp.get("base-uri")).toBe("'none'");
    expect(csp.get("form-action")).toBe("'none'");
    const nonce = /^'nonce-([A-Za-z0-9+/=]+)'$/.exec(csp.get("style-src") ?? "")?.[1];
    expect(nonce).toBeTruthy();
    const html = await r.text();
    expect(html).toContain(`<script nonce="${nonce}" src="${BASE}/widget/loader.js" data-widget-id="${widgetId}" data-target="#chat" async></script>`);
    expect(html).toContain(`<style nonce="${nonce}">`);
    expect(html).toContain('<html lang="it" dir="ltr">');
    expect(html).toContain("<title>Sportello &#60;Comune&#62;</title>");
    expect(html).toContain('<main id="chat"></main>');
    // A new nonce on every answer.
    const again = await get(onlyMain(), "assistant.example.org", `/c/${widgetId}`);
    expect(rule(again).get("style-src")).not.toBe(csp.get("style-src"));
    // HEAD: the same answer without the body.
    const head = await onlyMain().request(`${BASE}/c/${widgetId}`, { method: "HEAD", headers: { host: "assistant.example.org" } });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    // Its requests come from the console's origin, which the widget now answers.
    expect((await session(onlyMain(), BASE)).status).toBe(201);
    expect((await onlyMain().request(`${BASE}/v1/widgets/${widgetId}/config`, { headers: { host: "assistant.example.org", origin: BASE } })).status).toBe(200);
    expect((await session(onlyMain(), "https://other.example.net")).status).toBe(403);
  });

  it("on its own host, only the widget's allowed websites may frame it", async () => {
    const r = await get(withHost(), PAGE_HOST, `/c/${widgetId}`);
    expect(r.status).toBe(200);
    const csp = rule(r);
    expect(csp.get("frame-ancestors")).toBe(`${SITE} ${INTRANET}`);
    expect(csp.get("script-src")).toBe(BASE);
    expect(csp.get("connect-src")).toBe(BASE);
    expect(await r.text()).toContain(`src="${BASE}/widget/loader.js"`);
    // The page's requests come from its own host: answered, and not those of the console's host (not in the list).
    expect((await session(withHost(), PAGE)).status).toBe(201);
    expect((await withHost().request(`${BASE}/v1/widgets/${widgetId}/config`, { headers: { host: "assistant.example.org", origin: PAGE } })).status).toBe(200);
    expect((await session(withHost(), BASE)).status).toBe(403);
    await patch({ allowedOrigins: [SITE] });
    expect(rule(await get(withHost(), PAGE_HOST, `/c/${widgetId}`)).get("frame-ancestors")).toBe(SITE);
    // `*` lets every site run the widget's script, but no site frame the page unless it is named.
    await patch({ allowedOrigins: ["*", SITE] });
    expect(rule(await get(withHost(), PAGE_HOST, `/c/${widgetId}`)).get("frame-ancestors")).toBe(SITE);
    await patch({ allowedOrigins: ["*"] });
    expect(rule(await get(withHost(), PAGE_HOST, `/c/${widgetId}`)).get("frame-ancestors")).toBe("'none'");
    await patch({ allowedOrigins: [SITE, INTRANET] });
  });

  it("sends the console's host's address to its own host, and answers 'none' on any other host", async () => {
    const r = await get(withHost(), "assistant.example.org", `/c/${widgetId}?q=orari`);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(`${PAGE}/c/${widgetId}?q=orari`);
    const other = await get(withHost(), "10.0.0.5:8787", `/c/${widgetId}`);
    expect(other.status).toBe(200);
    expect(rule(other).get("frame-ancestors")).toBe("'none'");
    // A Host header with the default port is the same host.
    expect(rule(await get(withHost(), `${PAGE_HOST}:443`, `/c/${widgetId}`)).get("frame-ancestors")).toBe(`${SITE} ${INTRANET}`);
  });

  it("serves nothing else on its own host: no console, no API, no widget files", async () => {
    for (const path of ["/", "/admin/", "/console/", "/demo", "/widget/loader.js", `/v1/widgets/${widgetId}/config`, "/v1/admin/widgets", "/openapi.json", "/mcp", `/c/${widgetId}/x`]) {
      const r = await get(withHost(), PAGE_HOST, path, { authorization: `Bearer ${key}` });
      expect(r.status, path).toBe(404);
      expect(r.headers.get("content-type"), path).toMatch(/application\/json/);
    }
    const posted = await withHost().request(`${PAGE}/v1/sessions`, { method: "POST", headers: { host: PAGE_HOST, origin: PAGE, "content-type": "application/json" }, body: JSON.stringify({ widgetId }) });
    expect(posted.status).toBe(404);
    expect((await get(withHost(), PAGE_HOST, "/healthz")).status).toBe(200);
    // The console's host is as before.
    expect((await get(withHost(), "assistant.example.org", "/v1/admin/widgets", { authorization: `Bearer ${key}` })).status).toBe(200);
  });

  it("gives the address on its own host in the console, and stops at once when turned off", async () => {
    // The admin API of the server with a chat page host (a read: its answer says where the page is).
    const r = await get(withHost(), "assistant.example.org", `/v1/admin/widgets/${widgetId}/snippet`, { authorization: `Bearer ${key}` });
    expect((await r.json()).chatPage).toEqual({ url: `${PAGE}/c/${widgetId}`, framable: true });
    await setPage(false);
    expect((await get(withHost(), PAGE_HOST, `/c/${widgetId}`)).status).toBe(404);
    expect((await get(onlyMain(), "assistant.example.org", `/c/${widgetId}`)).status).toBe(404);
    expect((await session(onlyMain(), BASE)).status).toBe(403);
  });

  it("is never a channel's: a channel widget with the setting gets no page", async () => {
    // A channel neither server has read yet (their widget caches keep what they read), with the setting on.
    const { assistantId } = await admin("GET", `/widgets/${channelId}`);
    const fresh = (await admin("POST", "/widgets", { kind: "channel", assistantId, name: "WhatsApp" }, 201)).widget.id;
    await sql`UPDATE widgets SET features = features || '{"chatPage": true}'::jsonb WHERE id = ${fresh}`;
    for (const [app, host] of [
      [onlyMain(), "assistant.example.org"],
      [withHost(), PAGE_HOST],
    ] as const) {
      const r = await get(app, host, `/c/${fresh}`);
      expect(r.status, host).toBe(404);
      expect(await r.text()).toContain("Questa chat non è disponibile.");
    }
    expect((await admin("GET", `/widgets/${fresh}/snippet`)).chatPage).toBeNull();
  });
});

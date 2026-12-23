// An address that does not exist: a person's browser gets a page in their language, a program the same JSON as before;
// /demo/ and /security/ lead to the pages without the slash. No database: the one read (the theme) is answered here.
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import { forgetConsoleTheme } from "../src/lib/consoleTheme.js";
import { createLogger } from "../src/lib/log.js";
import { isPageVisit, toRoot } from "../src/lib/notFoundPage.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

let theme: string | null = null;
const sql = (async () => (theme ? [{ value: { name: theme }, updated_at: new Date(), updated_by: null }] : [])) as never;

const appWith = (env: Record<string, string> = {}) => {
  const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: "postgres://nobody@127.0.0.1:1/none", LOG_LEVEL: "silent", SERVE_WIDGET: "true", SERVE_CONSOLE: "true", DATABASE_POOL_WAIT_MS: "0", ...env });
  const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
  return createApp(createServices(cfg, { sql, log: createLogger("silent"), models }));
};

const BROWSER = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "sec-fetch-mode": "navigate" };
const json = (id: string) => `{"error":{"code":"not_found","message":"route not found","requestId":"${id}"}}`;

describe("an address that does not exist", () => {
  let app: ReturnType<typeof createApp>;
  beforeAll(() => {
    app = appWith();
  });
  const get = (path: string, headers: Record<string, string> = BROWSER, method = "GET") => app.request(path, { method, headers: { "x-request-id": "t1", ...headers } });

  it("shows a person a page, with 404, not kept, nothing run and nothing of the address in it", async () => {
    for (const path of ["/nothing", "/admin/unknown-page", "/demo/zz-typed", "/security/zz-typed", "/widget/zz-typed", "/console", "/%3Cscript%3Ezz-typed?q=zz-typed"]) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("content-type"), path).toBe("text/html; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("vary")).toBe("Accept, Accept-Language, Sec-Fetch-Mode");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const html = await res.text();
      expect(html).toContain("<h1>Page not found</h1>");
      expect(html).not.toContain("zz-typed");
      expect(html).not.toContain("<script");
      expect(html).not.toMatch(/(href|src)="(https?:)?\/\//);
      const csp = res.headers.get("content-security-policy")!;
      const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain(`'sha256-${createHash("sha256").update(style).digest("base64")}'`);
      expect(csp).not.toMatch(/unsafe|script-src/);
    }
  });

  it("writes it in Italian or English by the browser's languages, else in the installation's", async () => {
    const page = async (a: ReturnType<typeof createApp>, language?: string) => (await a.request("/x", { headers: { ...BROWSER, ...(language ? { "accept-language": language } : {}) } })).text();
    expect(await page(app, "it-IT,it;q=0.9,en;q=0.8")).toContain("<h1>Pagina non trovata</h1>");
    expect(await page(app, "de-DE,en;q=0.7,it;q=0.5")).toContain('<html lang="en">');
    expect(await page(appWith({ DEFAULT_LANGUAGE: "it" }), "de-DE")).toContain('<html lang="it">');
    expect(await page(appWith({ DEFAULT_LANGUAGE: "de" }))).toContain('<html lang="en">');
  });

  it("links the way back to the root, for any depth of the address", async () => {
    const at = async (path: string) => /<a href="([^"]*)"/.exec(await (await get(path)).text())![1]!;
    for (const path of ["/x", "/x/", "/a/b/c", "/a//b"]) expect(new URL(await at(path), `https://h.example/prefix${path}`).pathname, path).toBe("/prefix/admin/");
    expect(await (await get("/a/b")).text()).toContain('href="../admin/themes.css"');
    expect(toRoot("/x")).toBe("");
  });

  it("takes the installation's theme, and offers no link without the console", async () => {
    theme = "institutional";
    forgetConsoleTheme();
    expect(await (await get("/x")).text()).toContain('data-console-theme="institutional"');
    theme = null;
    forgetConsoleTheme();
    const bare = await (await appWith({ SERVE_CONSOLE: "false" }).request("/x", { headers: BROWSER })).text();
    expect(bare).toContain("Page not found");
    expect(bare).not.toMatch(/<a |<link /);
  });

  it("answers programs with the same JSON as before, byte for byte", async () => {
    const cases: [string, Record<string, string>, string?][] = [
      ["/nothing", {}],
      ["/nothing", { accept: "*/*" }],
      ["/nothing", { accept: "application/json, text/plain, */*" }],
      ["/nothing", { accept: "application/json, text/html" }],
      ["/nothing", { accept: "text/html;q=0" }],
      // A script's, a style's or a picture's request, and a script's call that names HTML.
      ["/admin/missing.js", { accept: "*/*", "sec-fetch-mode": "no-cors" }],
      ["/demo/missing.png", { accept: "image/avif,image/*,*/*;q=0.8" }],
      ["/admin/missing.css", { accept: "text/css,*/*;q=0.1" }],
      ["/nothing", { accept: "text/html", "sec-fetch-mode": "cors" }],
      ["/nothing", BROWSER, "POST"],
      ["/v1", BROWSER],
      ["/v1/nothing", BROWSER],
      ["/auth/nothing", BROWSER],
      ["/healthz/nothing", BROWSER],
      ["/readyz/nothing", BROWSER],
      ["/metrics/nothing", BROWSER],
      ["/openapi.json/nothing", BROWSER],
      ["/.well-known/nothing", BROWSER],
    ];
    for (const [path, headers, method] of cases) {
      const res = await get(path, headers, method);
      expect([res.status, res.headers.get("content-type")], path).toEqual([404, "application/json"]);
      expect(await res.text(), path).toBe(json("t1"));
      expect([res.headers.get("vary"), res.headers.get("content-security-policy")], path).toEqual([null, null]);
    }
  });

  it("tells a person's navigation from the rest", () => {
    expect(isPageVisit("HEAD", "/x", "text/html", undefined)).toBe(true);
    expect(isPageVisit("GET", "/x", "text/html, application/json", undefined)).toBe(true);
    expect(isPageVisit("GET", "/x", "application/json;q=0.5, text/html", undefined)).toBe(true);
    expect(isPageVisit("GET", "/x", undefined, "navigate")).toBe(true);
    for (const path of ["/v1", "/v1/x", "/auth/x", "/mcp", "/healthz", "/readyz", "/metrics", "/openapi.json", "/.well-known/x"]) expect(isPageVisit("GET", path, "text/html", "navigate"), path).toBe(false);
    expect(isPageVisit("GET", "/v1x", "text/html", undefined)).toBe(true);
  });

  it("answers HEAD with the page's headers and no body", async () => {
    const res = await get("/nothing", BROWSER, "HEAD");
    expect([res.status, res.headers.get("content-type"), await res.text()]).toEqual([404, "text/html; charset=utf-8", ""]);
  });

  it("leads /demo/ and /security/ to the page without the slash, with the query", async () => {
    for (const [path, to] of [
      ["/demo/", "/demo"],
      ["/demo/?site=online-store&lang=it", "/demo?site=online-store&lang=it"],
      ["/security/", "/security"],
      ["/security/?lang=en", "/security?lang=en"],
    ] as const) {
      const res = await get(path, {});
      expect(res.status, path).toBe(308);
      const target = new URL(res.headers.get("location")!, `https://h.example/prefix${path}`);
      expect(target.pathname + target.search, path).toBe(`/prefix${to}`);
      expect(res.headers.get("location")!.startsWith("../"), path).toBe(true);
    }
    expect((await get("/demo")).status).toBe(200);
  });
});

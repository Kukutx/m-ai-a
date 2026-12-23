// The new console's path: absent with the preview off; with it on, the page for any address, hashed files cached for
// good, a missing hashed file a 404, and the page rule on every answer.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../src/http/env.js";
import { NEW_CONSOLE_CSP, newConsoleRoutes } from "../src/http/newConsole.js";

const dir = mkdtempSync(join(tmpdir(), "console-next-"));
mkdirSync(join(dir, "assets"));
writeFileSync(join(dir, "index.html"), '<!doctype html><html lang="it"><title>console</title></html>');
writeFileSync(join(dir, "assets", "index-abc12345.js"), "export {}");
writeFileSync(join(dir, "icon.svg"), "<svg/>");

const appWith = (preview: boolean, platform = false, version = "1.2.3") => {
  const app = new Hono<AppEnv>();
  const s = { cfg: { CONSOLE_PREVIEW: preview, CONSOLE_PREVIEW_PLATFORM: platform }, log: { warn: () => {} }, version } as never;
  newConsoleRoutes(app, s, dir, async () => "m-ai-a");
  return app;
};

describe("new console at /console/", () => {
  it("does not exist while the preview is off", async () => {
    const app = appWith(false);
    for (const path of ["/console", "/console/", "/console/widgets", "/console/assets/index-abc12345.js"]) {
      expect((await app.request(path)).status, path).toBe(404);
    }
  });

  it("answers the page for any address under it, not cached, with the page rule", async () => {
    const app = appWith(true);
    for (const path of ["/console/", "/console/widgets", "/console/assistants/ast_1.2", "/console/x/../widgets"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain("<title>console</title>");
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(res.headers.get("content-security-policy")).toBe(NEW_CONSOLE_CSP);
    }
    expect((await app.request("/console")).headers.get("location")).toBe("/console/");
  });

  it("answers the same page with CONSOLE_PREVIEW=platform (who may use it is decided when its calls sign in)", async () => {
    const app = appWith(false, true);
    for (const path of ["/console/", "/console/assistenza", "/console/assets/index-abc12345.js"]) expect((await app.request(path)).status, path).toBe(200);
  });

  it("names the server's version on the page, and an upgrade changes the page's ETag", async () => {
    const [before, after] = [await appWith(true).request("/console/"), await appWith(true, false, "1.2.4").request("/console/")];
    expect(await before.text()).toContain('<html lang="it" data-console-version="1.2.3">');
    expect(await after.text()).toContain('<html lang="it" data-console-version="1.2.4">');
    const etag = before.headers.get("etag")!;
    expect((await appWith(true).request("/console/", { headers: { "if-none-match": etag } })).status).toBe(304);
    expect((await appWith(true, false, "1.2.4").request("/console/", { headers: { "if-none-match": etag } })).status).toBe(200);
  });

  it("serves hashed files for good and answers 404 for a missing one", async () => {
    const app = appWith(true);
    const js = await app.request("/console/assets/index-abc12345.js");
    expect(js.status).toBe(200);
    expect(js.headers.get("cache-control")).toContain("immutable");
    expect(js.headers.get("content-type")).toContain("javascript");
    expect((await app.request("/console/assets/index-gone0000.js")).status).toBe(404);
    expect((await app.request("/console/icon.svg")).headers.get("content-type")).toContain("svg");
  });

  it("keeps the page rule strict", () => {
    for (const part of ["script-src 'self'", "connect-src 'self'", "form-action 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'"]) {
      expect(NEW_CONSOLE_CSP).toContain(part);
    }
    expect(NEW_CONSOLE_CSP).not.toMatch(/script-src[^;]*unsafe/);
  });
});

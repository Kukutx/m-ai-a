// The widget's files: a content-hashed bundle is cached for good, every file whose name stays the same across versions
// (the loader, the manifest, the texts) is asked about on every load, so a page gets a new version as soon as the server
// has it, with a 304 while nothing changed.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../src/http/env.js";
import { serveDir, widgetCacheControl } from "../src/http/static.js";

const dir = mkdtempSync(join(tmpdir(), "widget-cache-"));
mkdirSync(join(dir, "i18n"));
for (const f of ["loader.js", "assistant.js", "markdown.js", "look.js", "assistant.0123abcd45.js", "launcher.89abcdef01.js"]) writeFileSync(join(dir, f), "void 0;");
writeFileSync(join(dir, "manifest.json"), "{}");
writeFileSync(join(dir, "i18n", "it.json"), "{}");

const app = new Hono<AppEnv>();
const serve = serveDir({ root: dir, cors: true, cacheControl: widgetCacheControl });
app.get("/widget/*", async (c) => (await serve(c, c.req.path.slice("/widget/".length))) ?? c.notFound());

describe("widget files", () => {
  it("caches hashed bundles for good and asks about the others on every load", async () => {
    for (const f of ["assistant.0123abcd45.js", "launcher.89abcdef01.js"]) expect((await app.request(`/widget/${f}`)).headers.get("cache-control"), f).toBe("public, max-age=31536000, immutable");
    for (const f of ["loader.js", "manifest.json", "i18n/it.json", "assistant.js", "markdown.js", "look.js"]) {
      const res = await app.request(`/widget/${f}`);
      expect(res.status, f).toBe(200);
      expect(res.headers.get("cache-control"), f).toBe("no-cache");
      // Asked again with its validator, it costs a 304.
      const again = await app.request(`/widget/${f}`, { headers: { "if-none-match": res.headers.get("etag")! } });
      expect(again.status, f).toBe(304);
    }
  });
});

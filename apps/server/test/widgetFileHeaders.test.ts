// The widget's files: a content-hashed bundle is cached for good, every file whose name stays the same across versions
// (the loader, the manifest, the texts) is asked about on every load, so a page gets a new version as soon as the server
// has it, with a 304 while nothing changed. A hashed name of another version gives this version's file.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../src/http/env.js";
import { serveWidgetFiles } from "../src/http/static.js";

const dir = mkdtempSync(join(tmpdir(), "widget-cache-"));
mkdirSync(join(dir, "i18n"));
for (const f of ["loader.js", "assistant.js", "markdown.js", "look.js", "assistant.0123abcd45.js", "launcher.89abcdef01.js"]) writeFileSync(join(dir, f), `"${f}";`);
const manifest = (names: object) => writeFileSync(join(dir, "manifest.json"), JSON.stringify(names));
manifest({ loader: "loader.js", app: "assistant.0123abcd45.js", launcher: "launcher.89abcdef01.js", access: "access.0011223344.js" });
writeFileSync(join(dir, "i18n", "it.json"), "{}");

const app = new Hono<AppEnv>();
const serve = serveWidgetFiles(dir);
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

  it("gives a page opened before an upgrade today's chat UI, never kept under the old name", async () => {
    for (const [old, now] of [["assistant.ffffffffff.js", "assistant.0123abcd45.js"], ["launcher.ffffffffff.js", "launcher.89abcdef01.js"]] as const) {
      const res = await app.request(`/widget/${old}`);
      expect(res.status, old).toBe(200);
      expect(await res.text(), old).toBe(`"${now}";`);
      expect(res.headers.get("cache-control"), old).toBe("no-cache");
      expect(res.headers.get("content-type"), old).toContain("text/javascript");
      expect(res.headers.get("access-control-allow-origin"), old).toBe("*");
      const again = await app.request(`/widget/${old}`, { headers: { "if-none-match": res.headers.get("etag")! } });
      expect([again.status, again.headers.get("cache-control")], old).toEqual([304, "no-cache"]);
    }
  });

  it("answers 404 for any other name, and when the manifest names no such file", async () => {
    for (const f of ["assistant.fff.js", "assistant.ffffffffff.css", "access.ffffffffff.js", "other.ffffffffff.js", "x/assistant.ffffffffff.js"]) expect((await app.request(`/widget/${f}`)).status, f).toBe(404);
    for (const names of [{}, { app: "assistant.eeeeeeeeee.js" }, { app: "../secret.js" }, { app: 7 }]) {
      manifest(names);
      expect((await app.request("/widget/assistant.ffffffffff.js")).status, JSON.stringify(names)).toBe(404);
    }
  });
});

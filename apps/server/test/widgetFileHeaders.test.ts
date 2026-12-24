// The widget's files: a content-hashed bundle is cached for good, every file whose name stays the same across versions
// (the loader, the manifest, the texts) is asked about on every load, so a page gets a new version as soon as the server
// has it, with a 304 while nothing changed.
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import type * as Files from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../src/http/env.js";
import { serveDir, widgetCacheControl } from "../src/http/static.js";

/** Runs once, right after the server has read a file's size and date and before its content. */
let between: (() => void) | null = null;
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof Files>();
  const then = <T>(st: T): T => {
    const run = between;
    between = null;
    run?.();
    return st;
  };
  return {
    ...real,
    stat: async (path: string) => then(await real.stat(path)),
    open: async (path: string) => {
      const file = await real.open(path);
      const stat = file.stat.bind(file);
      return Object.assign(file, { stat: async () => then(await stat()) });
    },
  };
});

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

  // Windows does not put a file in the place of an open one.
  it.skipIf(process.platform === "win32")("gives a file replaced while it is read the tag of the content it sends", async () => {
    const put = (text: string) => {
      writeFileSync(join(dir, "next"), text);
      renameSync(join(dir, "next"), join(dir, "replaced.js"));
    };
    put("old;");
    between = () => put("the new one;");
    const first = await app.request("/widget/replaced.js");
    expect(between).toBeNull();
    const now = await app.request("/widget/replaced.js");
    expect(await now.text()).toBe("the new one;");
    // The first answer is all of the old file: its tag must not say «unchanged» for the new one, nor the other way round.
    expect(await first.text()).toBe("old;");
    expect(first.headers.get("etag")).not.toBe(now.headers.get("etag"));
    expect((await app.request("/widget/replaced.js", { headers: { "if-none-match": first.headers.get("etag")! } })).status).toBe(200);
  });
});

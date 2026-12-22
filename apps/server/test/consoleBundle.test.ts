/**
 * The classic console as the built server gives it: scripts/bundleConsole.mjs makes one stylesheet and one script from
 * the page's own list of files, and consoleBundle.ts serves them compressed and cached for good. A read of the console
 * refused by a busy host is asked again (lib/busy.js).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { Hono } from "hono";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { serveConsoleBundle } from "../src/http/consoleBundle.js";
import { acceptedEncoding } from "../src/http/static.js";
// @ts-expect-error: a module of the console, plain JavaScript.
import { fetchRead } from "../static/admin/lib/busy.js";

const SERVER = join(import.meta.dirname, "..");
const SOURCE = join(SERVER, "static", "admin");
const dir = mkdtempSync(join(tmpdir(), "console-bundle-"));
const read = (file: string) => readFileSync(join(dir, file), "utf8");
let page = "";
let css = "";
let js = "";

beforeAll(() => {
  execFileSync(process.execPath, [join(SERVER, "scripts", "bundleConsole.mjs"), dir], { stdio: "pipe" });
  page = read("index.html");
  css = /href="\.\/(console\.[0-9a-f]{10}\.css)"/.exec(page)?.[1] ?? "";
  js = /<script type="module" src="\.\/(console\.[0-9a-f]{10}\.js)">/.exec(page)?.[1] ?? "";
}, 60_000);

describe("the console's bundle", () => {
  it("leaves the page three files to ask for, theme.js still before the first paint", () => {
    const files = [...page.matchAll(/(?:href|src)="\.\/([^"]+)"/g)].map((m) => m[1]);
    expect(files).toEqual(["icon.svg", css, expect.stringMatching(/^theme\.[0-9a-f]{10}\.js$/), js]);
    expect(page).toMatch(/<script src="\.\/theme\.[0-9a-f]{10}\.js"><\/script>\n<script type="module"/);
    // The rest of the page is the source's.
    const rest = (html: string) => html.replace(/<link rel="stylesheet"[^>]*>\n?|<script\b[^>]*><\/script>/g, "");
    expect(rest(page)).toBe(rest(readFileSync(join(SOURCE, "index.html"), "utf8")));
  });

  it("holds the rules of every stylesheet of the page, with the fonts at the server's address", () => {
    const text = read(css);
    // One selector of each file the page lists.
    for (const mark of [".nav", ".update", "data-console-theme", "@font-face"]) expect(text, mark).toContain(mark);
    expect(text).not.toContain("@import");
    const fonts = [...text.matchAll(/url\(["']?([^)"']+\.woff2)["']?\)/g)].map((m) => m[1]);
    expect(fonts.length).toBeGreaterThan(0);
    for (const url of fonts) expect(url).toMatch(/^\.\/fonts\/[\w.-]+\.woff2$/);
  });

  it("holds every module: nothing is imported but the widget's own scripts", () => {
    const imports = [...read(js).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]!).filter((x) => /^[./]/.test(x));
    for (const from of imports) expect(from).toMatch(/^\/(?:widget|admin)\//);
  });

  it("writes a brotli and a gzip form of each file, with the same content", () => {
    const files = readdirSync(dir).filter((f) => /\.(?:js|css)$/.test(f));
    expect(files).toHaveLength(3);
    for (const f of files) {
      expect(brotliDecompressSync(readFileSync(join(dir, `${f}.br`))).toString("utf8"), f).toBe(read(f));
      expect(gunzipSync(readFileSync(join(dir, `${f}.gz`))).toString("utf8"), f).toBe(read(f));
    }
  });
});

describe("serving the bundle", () => {
  const app = new Hono();
  const serve = serveConsoleBundle(dir, { "content-security-policy": "default-src 'self'" });
  app.get("/admin/*", async (c) => (await serve(c, c.req.path.slice("/admin/".length))) ?? c.text("not the bundle", 404));
  const get = (path: string, accept?: string) => app.request(`/admin/${path}`, { headers: accept ? { "accept-encoding": accept } : {} });

  it("gives a file for good, in the form the browser takes", async () => {
    for (const [accept, encoding] of [["gzip, deflate, br, zstd", "br"], ["gzip", "gzip"], ["br;q=0, gzip;q=0.5", "gzip"], ["identity", null], [undefined, null]] as const) {
      const res = await get(js, accept);
      expect(res.status, String(accept)).toBe(200);
      expect(res.headers.get("content-encoding"), String(accept)).toBe(encoding);
      expect(res.headers.get("content-type")).toContain("javascript");
      expect(res.headers.get("cache-control")).toContain("immutable");
      expect(res.headers.get("vary")).toBe("accept-encoding");
      expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
      const body = Buffer.from(await res.arrayBuffer());
      expect((encoding === "br" ? brotliDecompressSync(body) : encoding ? gunzipSync(body) : body).toString("utf8")).toBe(read(js));
    }
  });

  it("answers only names of the bundle's files: the page and everything else are left to their own routes", async () => {
    for (const path of ["index.html", "admin.js", "lib/ui.js", `${js}.br`, "console.0000000000.js", "%2e%2e%2fconsole.0000000000.js"])
      expect((await get(path)).status, path).toBe(404);
  });

  it("reads Accept-Encoding", () => {
    expect(acceptedEncoding("BR")).toBe("br");
    expect(acceptedEncoding("br;q=0.0")).toBeNull();
    expect(acceptedEncoding("")).toBeNull();
  });
});

describe("a read refused by a busy host", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const refused = (status = 508) => new Response("<html>Resource Limit Is Reached</html>", { status, headers: { "content-type": "text/html" } });
  const answers = (...list: Response[]) => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => list.shift()!);
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const settled = async <T>(p: Promise<T>) => {
    await vi.runAllTimersAsync();
    return p;
  };

  it("is asked again until it is answered", async () => {
    const fetch = answers(refused(), refused(503), Response.json({ ok: true }));
    expect(await (await settled(fetchRead("/x"))).json()).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("is given up after three more times, with the last answer", async () => {
    const fetch = answers(refused(), refused(), refused(), refused(), Response.json({}));
    expect((await settled(fetchRead("/x"))).status).toBe(508);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("is an answer when it comes from the application itself, or is any other error", async () => {
    for (const res of [Response.json({ error: "not_ready" }, { status: 503 }), new Response("no", { status: 500 })]) {
      const fetch = answers(res);
      expect(await settled(fetchRead("/x"))).toBe(res);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it("is not asked again once the page has cancelled it", async () => {
    const fetch = answers(refused(), Response.json({}));
    const stop = new AbortController();
    const p = fetchRead("/x", { signal: stop.signal });
    const failed = expect(p).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    stop.abort();
    await vi.runAllTimersAsync();
    await failed;
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it("a browser test that imports a module of the console opens the console from its sources", () => {
  const e2e = join(SERVER, "..", "..", "e2e");
  const specs = readdirSync(e2e).filter((f) => f.endsWith(".spec.js"));
  const missing = specs.filter((f) => {
    const text = readFileSync(join(e2e, f), "utf8");
    return /import\("\/admin\//.test(text) && !/await fromSources\(/.test(text);
  });
  expect(missing, "call fromSources(page) of e2e/helpers.js first").toEqual([]);
});

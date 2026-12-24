/**
 * The classic console as the built server gives it: scripts/bundleConsole.mjs makes one stylesheet, one script and the
 * translations from the console's sources, and consoleBundle.ts serves them compressed and cached for good, to a page
 * that holds what must not be refused by a busy host (its retry and theme.js, allowed by their hashes). A read of the
 * console refused by such a host is asked again (lib/busy.js); what saves never is.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { CONSOLE_CSP, createApp } from "../src/http/app.js";
import { resolveConsoleBundle, serveConsoleBundle } from "../src/http/consoleBundle.js";
import { allowInlineScripts } from "../src/http/consolePage.js";
import { acceptedEncoding } from "../src/http/static.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices, type Services } from "../src/services.js";
// @ts-expect-error: a module of the console, plain JavaScript.
import { fetchRead } from "../static/admin/lib/busy.js";
// @ts-expect-error: a module of the console, plain JavaScript.
import { requestAs } from "../static/admin/lib/session.js";

// The server of these tests finds the bundle made here, as a built one finds its own.
const built = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/http/consoleBundle.js", async (original) => {
  const real = await original<typeof import("../src/http/consoleBundle.js")>();
  return { ...real, resolveConsoleBundle: (on: boolean, log: { warn(msg: string): void }, dir = built.dir) => real.resolveConsoleBundle(on, log, dir) };
});

const SERVER = join(import.meta.dirname, "..");
const SOURCE = join(SERVER, "static", "admin");
const temp = mkdtempSync(join(tmpdir(), "console-bundle-"));
const dir = join(temp, "dist", "admin");
const bundle = (...args: string[]) => execFileSync(process.execPath, [join(SERVER, "scripts", "bundleConsole.mjs"), ...args], { stdio: "pipe" });
const read = (file: string) => readFileSync(join(dir, file), "utf8");
/** What stands between each `<script>` of a page and its end. */
/** The hash a tag or the script names a file with: a browser refuses a file with other content, one cut on its way too. */
const integrity = (content: string | Buffer) => `sha384-${createHash("sha384").update(content).digest("base64")}`;
const inlineScripts = (html: string) => html.split("<script>").slice(1).map((rest) => rest.slice(0, rest.indexOf("</script")));
let page = "";
let css = "";
let js = "";

beforeAll(() => {
  bundle(dir);
  built.dir = dir;
  page = read("index.html");
  css = /href="\.\/(console\.[0-9a-f]{10}\.css)"/.exec(page)?.[1] ?? "";
  js = /<script type="module" src="\.\/(console\.[0-9a-f]{10}\.js)"/.exec(page)?.[1] ?? "";
}, 60_000);

describe("the console's bundle", () => {
  it("leaves the page two files to ask for: its retry is written in it before them, theme.js between them", () => {
    const tags = page.split("\n").filter((line) => /^<(?:link|script)/.test(line)).map((line) => /(?:href|src)="\.\/([^"]+)"/.exec(line)?.[1] ?? line);
    expect(tags).toEqual(["icon.svg", "app.webmanifest", "app-icon/180", expect.stringContaining('addEventListener("error"'), css, expect.stringContaining("m-ai-a-admin-theme"), js]);
    // The rest of the page is the source's.
    const source = readFileSync(join(SOURCE, "index.html"), "utf8").split("\n");
    const rest = [...source.slice(0, source.indexOf("<script>")), ...source.slice(source.indexOf("</script>") + 1)].filter((line) => !/^<(?:link rel="stylesheet"|script)/.test(line));
    expect(page.split("\n").filter((line) => !/^<(?:link rel="stylesheet"|script)/.test(line))).toEqual(rest);
  });

  it("holds the translations under the names the script asks for", () => {
    const names = JSON.parse(/\{it:\["[^}]*\}/.exec(read(js))![0].replace(/(\w+):/g, '"$1":')) as Record<string, [string, string]>;
    expect(Object.keys(names).sort()).toEqual(["it", "zh"]);
    for (const [lang, [file, hash]] of Object.entries(names)) {
      expect(file).toMatch(/\.[0-9a-f]{10}\.json$/);
      expect(hash, file).toBe(integrity(read(file)));
      expect(JSON.parse(read(file))).toEqual(JSON.parse(readFileSync(join(SOURCE, "i18n", `${lang}.json`), "utf8")));
    }
  });

  it("names the stylesheet and the script with the hash of their content", () => {
    expect(page).toContain(`<link rel="stylesheet" href="./${css}" integrity="${integrity(read(css))}">`);
    expect(page).toContain(`<script type="module" src="./${js}" integrity="${integrity(read(js))}"></script>`);
  });

  it("takes a classic script whatever its name, and stops at a tag it does not understand", () => {
    const source = join(temp, "admin");
    cpSync(SOURCE, source, { recursive: true });
    const html = readFileSync(join(SOURCE, "index.html"), "utf8");
    const theme = '<script src="./theme.js"></script>';
    writeFileSync(join(source, "Early-2.js"), "window.early = 2;\n");
    writeFileSync(join(source, "index.html"), html.replace(theme, `${theme}\n<script src="./Early-2.js"></script>`));
    bundle(join(temp, "named"), source);
    expect(inlineScripts(readFileSync(join(temp, "named", "index.html"), "utf8")).at(-1)).toBe("window.early=2;");
    for (const tag of ['<script defer src="./Early-2.js"></script>', '<link href="./help.css" rel="stylesheet">']) {
      writeFileSync(join(source, "index.html"), html.replace(theme, `${theme}\n${tag}`));
      expect(() => bundle(join(temp, "stopped"), source), tag).toThrow(/are understood/);
    }
  }, 60_000);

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
    const files = readdirSync(dir).filter((f) => /\.(?:js|css|json)$/.test(f));
    expect(files).toHaveLength(4);
    for (const f of files) {
      expect(brotliDecompressSync(readFileSync(join(dir, `${f}.br`))).toString("utf8"), f).toBe(read(f));
      expect(gunzipSync(readFileSync(join(dir, `${f}.gz`))).toString("utf8"), f).toBe(read(f));
    }
  });
});

describe("serving the bundle", () => {
  const app = new Hono();
  beforeAll(() => {
    const serve = serveConsoleBundle(dir, { "content-security-policy": "default-src 'self'" });
    app.get("/admin/*", async (c) => (await serve(c, c.req.path.slice("/admin/".length))) ?? c.text("not the bundle", 404));
  });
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
      const content = encoding === "br" ? brotliDecompressSync(body) : encoding ? gunzipSync(body) : body;
      expect(content.toString("utf8")).toBe(read(js));
      // What a browser hashes, whatever the form it came in.
      expect(page).toContain(`integrity="${integrity(content)}"`);
    }
  });

  it("answers only names of the bundle's files: the page and everything else are left to their own routes", async () => {
    for (const path of ["index.html", "admin.js", "lib/ui.js", `${js}.br`, "console.0000000000.js", "%2e%2e%2fconsole.0000000000.js"])
      expect((await get(path)).status, path).toBe(404);
  });

  it("gives every file the build wrote", async () => {
    const files = readdirSync(dir).filter((f) => /\.(?:js|css|json)$/.test(f));
    for (const f of files) expect((await get(f, "br")).headers.get("content-encoding"), f).toBe("br");
  });

  it("reads Accept-Encoding", () => {
    expect(acceptedEncoding("BR")).toBe("br");
    expect(acceptedEncoding("br;q=0.0")).toBeNull();
    expect(acceptedEncoding("")).toBeNull();
  });
});

describe("the server's page", () => {
  const services: Services[] = [];
  const server = (env: Record<string, string>) => {
    const cfg = loadConfig({ SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", DATABASE_URL: "postgres://nobody@127.0.0.1:1/none", PUBLIC_BASE_URL: "https://console.example.com", ...env });
    const s = createServices(cfg, { log: createLogger("silent"), models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    services.push(s);
    return createApp(s);
  };
  afterAll(async () => {
    for (const s of services) await s.sql.end({ timeout: 1 });
  });

  it("is the bundle's, and with CONSOLE_BUNDLE=false the sources', whose files are then the only ones", async () => {
    const [on, off] = [server({}), server({ CONSOLE_BUNDLE: "false" })];
    expect(await (await on.request("/admin/")).text()).toContain(`src="./${js}"`);
    expect((await on.request(`/admin/${js}`)).status).toBe(200);
    const sources = await (await off.request("/admin/")).text();
    expect(sources).toContain('src="./admin.js"');
    expect(sources).toContain('src="./theme.js"');
    // Each names the server's version: the console's own (lib/version.js).
    const { version } = (await (await on.request("/healthz")).json()) as { version: string };
    for (const html of [await (await on.request("/admin/")).text(), sources]) expect(html).toMatch(new RegExp(`<html\\b[^>]* data-console-version="${version.replaceAll(".", "\\.")}"`));
    expect((await off.request(`/admin/${js}`)).status).toBe(404);
    // Both serve the source files: a tab opened before an upgrade may still ask for one.
    for (const app of [on, off]) for (const file of ["admin.js", "i18n/it.json"]) expect((await app.request(`/admin/${file}`)).status, file).toBe(200);
  });

  it("allows the scripts written in it by their hashes, and no other", async () => {
    for (const env of [{}, { CONSOLE_BUNDLE: "false" }]) {
      const res = await server(env as Record<string, string>).request("/admin/");
      const scripts = inlineScripts(await res.text());
      expect(scripts.length).toBe("CONSOLE_BUNDLE" in env ? 1 : 2);
      const hashes = scripts.map((code) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`);
      expect(res.headers.get("content-security-policy")).toBe(CONSOLE_CSP.replace("script-src 'self'", `script-src 'self' ${hashes.join(" ")}`));
    }
    expect(CONSOLE_CSP).toContain("script-src 'self';");
    // Hashed as browsers read it, also where the file has the line ends of another system.
    expect(allowInlineScripts(CONSOLE_CSP, "<script>a\r\nb</script>")).toBe(allowInlineScripts(CONSOLE_CSP, "<script>a\nb</script>"));
  });

  it("says once that the bundle is missing, but when it is off or the server runs from its sources", () => {
    const log = { warn: vi.fn() };
    expect(resolveConsoleBundle(true, log)).toBe(dir);
    expect(resolveConsoleBundle(false, log)).toBeNull();
    expect(resolveConsoleBundle(false, log, join(temp, "none", "admin"))).toBeNull();
    expect(resolveConsoleBundle(true, log, join(SERVER, "src", "admin"))).toBeNull();
    expect(log.warn).not.toHaveBeenCalled();
    expect(resolveConsoleBundle(true, log, join(temp, "none", "admin"))).toBeNull();
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("gives the sources when a file of the bundle is missing or damaged, and names it at start", async () => {
    const copy = join(temp, "copy", "admin");
    cpSync(dir, copy, { recursive: true });
    const translation = readdirSync(dir).find((f) => /^it\..*\.json$/.test(f))!;
    for (const file of [css, js, `${css}.br`, `${js}.br`, `${js}.gz`, translation]) {
      const log = { warn: vi.fn() };
      const path = join(copy, file);
      renameSync(path, `${path}.away`);
      expect(resolveConsoleBundle(true, log, copy), file).toBeNull();
      expect(log.warn.mock.calls, file).toEqual([[expect.stringContaining(`dist/admin/${file} `)]]);
      // Cut short, as by a copy that was stopped.
      const whole = readFileSync(`${path}.away`);
      writeFileSync(path, whole.subarray(0, whole.length >> 1));
      expect(resolveConsoleBundle(true, log, copy), file).toBeNull();
      expect(log.warn, file).toHaveBeenCalledTimes(2);
      renameSync(`${path}.away`, path);
      expect(resolveConsoleBundle(true, log, copy), file).toBe(copy);
      expect(log.warn, file).toHaveBeenCalledTimes(2);
    }
    renameSync(join(copy, js), join(copy, "away"));
    built.dir = copy;
    try {
      expect(await (await server({}).request("/admin/")).text()).toContain('src="./admin.js"');
    } finally {
      built.dir = dir;
    }
  });
});

describe("a read refused by a busy host", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const refused = (status = 508) => new Response("<html>Resource Limit Is Reached</html>", { status, headers: { "content-type": "text/html" } });
  /** The answers of a server, one after the other; an error is a request without one. */
  const answers = (...list: (Response | Error)[]) => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => {
      const next = list.shift()!;
      if (next instanceof Error) throw next;
      return next;
    });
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

  const lost = () => new TypeError("Failed to fetch");

  it("is asked again when the connection was lost, and given up with that error after three more times", async () => {
    const once = answers(lost(), refused(), lost(), Response.json({ ok: true }));
    expect(await (await settled(fetchRead("/x"))).json()).toEqual({ ok: true });
    expect(once).toHaveBeenCalledTimes(4);
    const always = answers(lost(), lost(), lost(), lost(), Response.json({}));
    const failed = expect(fetchRead("/x")).rejects.toThrow("Failed to fetch");
    await vi.runAllTimersAsync();
    await failed;
    expect(always).toHaveBeenCalledTimes(4);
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

  it("is not asked again when it was cancelled on its way, whatever the reason given", async () => {
    for (const [reason, error] of [[undefined, new DOMException("aborted", "AbortError")], [new Error("closed"), new Error("closed")]] as const) {
      const stop = new AbortController();
      const fetch = answers(error, Response.json({}));
      const failed = expect(fetchRead("/x", { signal: stop.signal })).rejects.toBe(error);
      stop.abort(reason);
      await vi.runAllTimersAsync();
      await failed;
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });
});

describe("a request of whoever is signed in, refused by a busy host", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** Sends it to a server that answers the first request with `status` (0: the connection is lost) and does the next. */
  const send = async (method: string | undefined, status: number) => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => {
      if (fetch.mock.calls.length > 1) return Response.json({ done: true });
      if (!status) throw new TypeError("Failed to fetch");
      return new Response("<html>Resource Limit Is Reached</html>", { status, headers: { "content-type": "text/html" } });
    });
    vi.stubGlobal("fetch", fetch);
    const answer = requestAs("/v1/admin/x", { ...(method ? { method } : {}), body: method && method !== "GET" ? "{}" : undefined }, (r: Response) => r.json());
    await vi.runAllTimersAsync();
    return { status: (await answer).res?.status ?? 0, sent: fetch.mock.calls.length };
  };

  it("is never sent twice when it saves or changes something", async () => {
    for (const status of [503, 508, 0]) for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(await send(method, status), `${method} ${status}`).toEqual({ status, sent: 1 });
  });

  it("is sent again when it only reads", async () => {
    for (const status of [503, 508, 0]) for (const method of ["GET", undefined]) expect(await send(method, status), `${method} ${status}`).toEqual({ status: 200, sent: 2 });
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

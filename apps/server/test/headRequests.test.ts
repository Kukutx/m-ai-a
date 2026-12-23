/**
 * HEAD requests over the server's own HTTP layer (TEST_DATABASE_URL; the schema is dropped and recreated), and the
 * event streams' helper on its own.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { routeRegistry } from "../src/http/define.js";
import type { AppEnv } from "../src/http/env.js";
import { eventStream } from "../src/http/eventStream.js";
import { headRequests } from "../src/http/headRequests.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const SITE = "https://shop.example.com";

/** Files shaped like the builds': a page, a script and a hashed file. */
function builds(): { widget: string; console: string } {
  const widget = mkdtempSync(join(tmpdir(), "head-widget-"));
  writeFileSync(join(widget, "loader.js"), "void 0;");
  const next = mkdtempSync(join(tmpdir(), "head-console-"));
  mkdirSync(join(next, "assets"));
  writeFileSync(join(next, "index.html"), "<!doctype html><title>console</title>");
  writeFileSync(join(next, "assets", "index-abc12345.js"), "export {}");
  return { widget, console: next };
}

describe.skipIf(!DB)("HEAD requests are answered without opening a stream", () => {
  let t: ConsoleApp;
  let server: Server;
  let base: string;
  let token: string;
  let conversation: string;
  let run: string;

  const call = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      redirect: "manual",
      headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const visitor = () => ({ authorization: `Bearer ${token}`, origin: SITE });
  const json = async (res: Response, status: number) => {
    const text = await res.text();
    expect(res.status, text).toBe(status);
    return JSON.parse(text);
  };

  beforeAll(async () => {
    const dirs = builds();
    t = await consoleApp(DB!, {
      SERVE_WIDGET: "true",
      WIDGET_DIST_DIR: dirs.widget,
      SERVE_CONSOLE: "true",
      CONSOLE_PREVIEW: "true",
      CONSOLE_NEXT_DIST_DIR: dirs.console,
    });
    await t.s.bus.listen();
    server = createServer(getRequestListener(t.app.fetch));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const source = (await t.admin("POST", "/sources", { name: "Help", type: "manual" })).body;
    await t.admin("PUT", `/sources/${source.id}/documents`, { title: "Shipping", content: "# Shipping\n\nOrders ship within two working days." });
    const assistant = (await t.admin("POST", "/assistants", { name: "Shop", sourceIds: [source.id], followUps: false, queryRewrite: false })).body;
    const widget = (await t.admin("POST", "/widgets", { assistantId: assistant.id, name: "Shop", allowedOrigins: [SITE] })).body.widget;
    token = (await json(await call("POST", "/v1/sessions", { origin: SITE }, { widgetId: widget.id, anonymousId: "head-visitor-abcdefghijk" }), 201)).token;
    conversation = (await json(await call("POST", "/v1/conversations", visitor(), {}), 201)).id;
    run = (await json(await call("POST", `/v1/conversations/${conversation}/runs`, visitor(), { content: "When do orders ship?" }), 202)).run.id;
    expect(await (await call("GET", `/v1/runs/${run}/events`, visitor())).text()).toContain("event: run.completed");
  });
  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise((r) => (server ? server.close(r) : r(null)));
    await t?.close();
  });

  it.each(["conversation", "run", "admin conversation", "admin inbox"] as const)("%s events: HEAD any number of times, then GET follows as ever", async (kind) => {
    const admin = kind.startsWith("admin");
    const path = {
      conversation: `/v1/conversations/${conversation}/events`,
      run: `/v1/runs/${run}/events`,
      "admin conversation": `/v1/admin/conversations/${conversation}/events`,
      "admin inbox": "/v1/admin/conversations/events",
    }[kind];
    const headers: Record<string, string> = admin ? { authorization: `Bearer ${t.adminKey}` } : visitor();
    const heads: Response[] = [];
    for (let k = 0; k < 30; k++) heads.push(await call("HEAD", path, headers));
    const open = await call("GET", path, headers);
    expect(open.status).toBe(200);
    expect(open.headers.get("content-type")).toBe("text/event-stream");
    const reader = open.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toMatch(kind === "run" ? /^event: / : /^: ready/);
    await reader.cancel();
    expect(new Set(heads.map((r) => [r.status, r.headers.get("allow"), r.headers.get("content-type")].join()))).toEqual(new Set(["405,GET,"]));
    if (!admin) expect(heads[0]!.headers.get("access-control-allow-origin")).toBe(SITE);
  });

  it("every route declared with a streamed answer takes GET only, whoever asks", async () => {
    const streamed = routeRegistry().filter((r) => /event-stream|ndjson/.test(r.response.contentType ?? ""));
    expect(streamed.map((r) => r.path)).toEqual(
      expect.arrayContaining([
        "/v1/runs/{id}/events",
        "/v1/conversations/{id}/events",
        "/v1/admin/conversations/events",
        "/v1/admin/conversations/{id}/events",
        "/v1/admin/conversations/export",
      ]),
    );
    for (const r of streamed) {
      for (const headers of [{ authorization: `Bearer ${t.adminKey}` }, {}] as Record<string, string>[]) {
        const res = await call("HEAD", r.path.replace("{id}", conversation), headers);
        expect([r.path, res.status, res.headers.get("allow")]).toEqual([r.path, 405, "GET"]);
      }
    }
  });

  it("pages, files and JSON answer HEAD with the status and the headers of GET, without a body", async () => {
    // What each answer has of its own, and its length: a HEAD may leave that out.
    const OWN = new Set(["date", "x-request-id", "content-length", "transfer-encoding", "connection", "keep-alive"]);
    const seen = async (method: string, path: string, headers: Record<string, string>) => {
      const res = await call(method, path, headers);
      const body = await res.text();
      return { body, answer: { status: res.status, headers: Object.fromEntries([...res.headers].filter(([k]) => !OWN.has(k))) } };
    };
    const admin = { authorization: `Bearer ${t.adminKey}` };
    const cases: [string, number, Record<string, string>?][] = [
      ["/", 302],
      ["/admin/", 200],
      ["/admin/admin.js", 200],
      ["/console/", 200],
      ["/console/assets/index-abc12345.js", 200],
      ["/widget/loader.js", 200],
      ["/widget/missing.js", 404],
      ["/healthz", 200],
      ["/readyz", 200],
      ["/openapi.json", 200],
      ["/demo", 200],
      ["/nothing-here", 404, { accept: "text/html" }],
      ["/mcp", 405],
      ["/v1/admin/conversations", 200, admin],
      [`/v1/admin/conversations/${conversation}`, 200, admin],
      ["/v1/admin/conversations", 401],
      [`/v1/conversations/${conversation}/messages`, 200, visitor()],
    ];
    for (const [path, status, headers = {}] of cases) {
      const get = await seen("GET", path, headers);
      const head = await seen("HEAD", path, headers);
      expect(get.answer.status, path).toBe(status);
      expect(head, path).toEqual({ body: "", answer: get.answer });
    }
  });
});

describe("a stream no route declares", () => {
  it("is closed when HEAD asked for it", async () => {
    const app = new Hono<AppEnv>();
    let ended = false;
    app.use("*", headRequests());
    app.get("/later", (c) =>
      streamSSE(c, async (stream) => {
        let gone = false;
        stream.onAbort(() => void (gone = true));
        while (!gone) await stream.write(": more\n\n");
        ended = true;
      }),
    );
    const res = await app.request("/later", { method: "HEAD" });
    expect([res.status, res.headers.get("content-type"), res.body]).toEqual([200, "text/event-stream", null]);
    await vi.waitFor(() => expect(ended).toBe(true));
  });
});

describe("event streams", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("last their time at most", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let ended = false;
    const app = new Hono().get("/events", (c) =>
      eventStream(c, 60_000, async (stream) => {
        let gone = false;
        stream.onAbort(() => void (gone = true));
        try {
          while (!gone) await stream.write(": more\n\n");
        } finally {
          ended = true;
        }
      }),
    );
    const res = await app.request("/events");
    expect(res.status).toBe(200);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ended).toBe(true);
  });

  it("are all made by the one helper", () => {
    const src = fileURLToPath(new URL("../src", import.meta.url));
    const files = readdirSync(src, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(".ts"));
    const users = files.map((f) => join(f.parentPath, f.name)).filter((f) => readFileSync(f, "utf8").includes("hono/streaming"));
    expect(users.map((f) => relative(src, f).replaceAll("\\", "/"))).toEqual(["http/eventStream.ts"]);
  });
});

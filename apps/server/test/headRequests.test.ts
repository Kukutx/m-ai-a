/**
 * HEAD requests over the server's own HTTP layer (TEST_DATABASE_URL; the schema is dropped and recreated), and the
 * event streams' helper on its own.
 */
import type { EventEmitter } from "node:events";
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

describe.skipIf(!DB)("HEAD requests and event streams", () => {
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

  const KINDS = ["conversation", "run", "admin conversation", "admin inbox"] as const;
  /** The path of an event stream and the headers of who may read it. */
  const events = (kind: (typeof KINDS)[number]): [string, Record<string, string>] => [
    {
      conversation: `/v1/conversations/${conversation}/events`,
      run: `/v1/runs/${run}/events`,
      "admin conversation": `/v1/admin/conversations/${conversation}/events`,
      "admin inbox": "/v1/admin/conversations/events",
    }[kind],
    kind.startsWith("admin") ? { authorization: `Bearer ${t.adminKey}` } : visitor(),
  ];
  /** How many streams listen to the server's events. */
  const listeners = () => {
    const bus = (t.s.bus as unknown as { local: EventEmitter }).local;
    return bus.eventNames().reduce((n, e) => n + bus.listenerCount(e), 0);
  };

  it.each(KINDS)("%s events: HEAD is 405, GET follows", async (kind) => {
    const [path, headers] = events(kind);
    const head = await call("HEAD", path, headers);
    expect([head.status, head.headers.get("allow"), head.headers.get("content-type")]).toEqual([405, "GET", null]);
    if (!kind.startsWith("admin")) expect(head.headers.get("access-control-allow-origin")).toBe(SITE);
    const open = await call("GET", path, headers);
    expect(open.status).toBe(200);
    expect(open.headers.get("content-type")).toBe("text/event-stream");
    const reader = open.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toMatch(kind === "run" ? /^event: / : /^: ready/);
    await reader.cancel();
  });

  it.each(KINDS)("%s events: opened and closed in a row", async (kind) => {
    const [path, headers] = events(kind);
    for (let k = 0; k < 26; k++) {
      const open = await vi.waitFor(async () => {
        const res = await call("GET", path, headers);
        if (res.status !== 200) await res.body?.cancel();
        expect(res.status).toBe(200);
        return res;
      }, { timeout: 5000, interval: 100 });
      const reader = open.body!.getReader();
      await reader.read();
      await reader.cancel();
    }
    await vi.waitFor(() => expect(listeners()).toBe(0), { timeout: 5000 });
  }, 60_000);

  it("conversation events: closed during a read", async () => {
    await vi.waitFor(() => expect(listeners()).toBe(0), { timeout: 5000 });
    const read = t.s.bus.conversationSince.bind(t.s.bus);
    let go = () => {};
    const held = new Promise<void>((r) => (go = r));
    const since = vi.spyOn(t.s.bus, "conversationSince").mockImplementation(async (...args) => {
      await held;
      return read(...args);
    });
    try {
      const [path, headers] = events("conversation");
      const reader = (await call("GET", path, headers)).body!.getReader();
      await reader.read();
      await vi.waitFor(() => expect(since).toHaveBeenCalledTimes(1));
      expect(listeners()).toBe(1);
      await reader.cancel();
      await new Promise((r) => setTimeout(r, 300));
      go();
      // Well within the stream's own pause between two reads.
      await vi.waitFor(() => expect(listeners()).toBe(0), { timeout: 1500 });
      expect(since).toHaveBeenCalledTimes(1);
    } finally {
      go();
      since.mockRestore();
    }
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

describe("a route without a declared type", () => {
  it("answers HEAD with the headers only", async () => {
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

describe("the event streams' helper", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends an answer at its time", async () => {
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

  it("is the only one that makes them", () => {
    const src = fileURLToPath(new URL("../src", import.meta.url));
    const files = readdirSync(src, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(".ts"));
    const users = files.map((f) => join(f.parentPath, f.name)).filter((f) => readFileSync(f, "utf8").includes("hono/streaming"));
    expect(users.map((f) => relative(src, f).replaceAll("\\", "/"))).toEqual(["http/eventStream.ts"]);
  });
});

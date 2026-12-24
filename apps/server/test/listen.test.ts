/**
 * The HTTP connections (src/http/listen.ts), on a real server and real sockets: an idle one closes after its time, by
 * default longer than the usual reverse proxies keep theirs; when the server stops, idle ones close at once and the
 * others with the answer they carry.
 */
import { connect, type AddressInfo, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { serveHttp, type HttpServer } from "../src/http/listen.js";

const keepAlive = (env: Record<string, string> = {}) => loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", ...env }).KEEP_ALIVE_TIMEOUT_MS;

describe("idle connections", () => {
  const sockets: Socket[] = [];
  let http: HttpServer | undefined;

  /** A connection, what came on it and whether it ended; `until` waits for either, at most `ms`. */
  const open = (port: number) => {
    const socket = connect(port, "127.0.0.1");
    const line = { socket, text: "", closed: false, get: (path: string) => void socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\n\r\n`) };
    socket.on("data", (d: Buffer) => (line.text += d.toString()));
    socket.on("close", () => (line.closed = true));
    socket.on("error", () => {});
    sockets.push(socket);
    return line;
  };
  const until = async (what: string, ok: () => boolean, ms = 5_000) => {
    for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() > end) throw new Error(`not ${what} within ${ms} ms`);
  };
  /** A server whose answers under /slow and /stream wait for `finish`. */
  const serve = async (keepAliveMs: number) => {
    let finish = () => {};
    const go = new Promise<void>((r) => (finish = r));
    const server = await new Promise<HttpServer>((ready) => {
      const h = serveHttp(
        {
          hostname: "127.0.0.1",
          port: 0,
          keepAliveMs,
          fetch: async (req: Request) => {
            const path = new URL(req.url).pathname;
            if (path === "/slow") await go;
            if (path !== "/stream") return new Response(`answer ${path}`);
            const body = new ReadableStream({
              async start(c) {
                c.enqueue(new TextEncoder().encode("first;"));
                await go;
                c.enqueue(new TextEncoder().encode("last;"));
                c.close();
              },
            });
            return new Response(body, { headers: { "content-type": "text/event-stream" } });
          },
        },
        () => setImmediate(() => ready(h)),
      );
    });
    http = server;
    return { server, port: (server.server.address() as AddressInfo).port, finish };
  };

  afterEach(async () => {
    for (const s of sockets.splice(0)) s.destroy();
    http?.server.close();
    http = undefined;
  });

  it("stay open by default longer than Caddy (2 minutes) and ingress-nginx (60 seconds) keep theirs; a setting raises it", () => {
    expect(keepAlive()).toBeGreaterThan(120_000);
    expect(keepAlive({ KEEP_ALIVE_TIMEOUT_MS: "620000" })).toBe(620_000);
    // 0 would keep them for ever.
    expect(() => keepAlive({ KEEP_ALIVE_TIMEOUT_MS: "0" })).toThrow(/KEEP_ALIVE_TIMEOUT_MS/);
  });

  it("close after the time set, not before", async () => {
    const { port } = await serve(1_500);
    const line = open(port);
    line.get("/a");
    await until("answered", () => line.text.includes("answer /a"));
    await new Promise((r) => setTimeout(r, 700));
    line.get("/b");
    await until("answered on the same connection", () => line.text.includes("answer /b"));
    expect(line.closed).toBe(false);
    // Sooner than Node's own 5 seconds and its 1 more: it is the time set that counts.
    await until("closed", () => line.closed, 4_500);
  });

  it("close at once when the server stops, which then has ended", async () => {
    const { server, port } = await serve(60_000);
    const line = open(port);
    line.get("/a");
    await until("answered", () => line.text.includes("answer /a"));
    let ended = false;
    server.stop(() => (ended = true));
    await until("ended", () => ended && line.closed, 2_000);
  });

  it("an answer in progress is finished when the server stops; its connection says it closes, and does", async () => {
    const { server, port, finish } = await serve(60_000);
    const slow = open(port);
    slow.get("/slow");
    const stream = open(port);
    stream.get("/stream");
    await until("begun", () => stream.text.includes("first;"));
    let ended = false;
    server.stop(() => (ended = true));
    // The stream said nothing of it when it began: a request that still comes on its connection is told.
    stream.get("/c");
    await new Promise((r) => setTimeout(r, 300));
    expect([slow.closed, stream.closed, ended]).toEqual([false, false, false]);
    finish();
    await until("finished", () => slow.closed && stream.closed && ended);
    expect(slow.text).toContain("answer /slow");
    expect(slow.text.toLowerCase()).toContain("connection: close");
    expect(stream.text).toMatch(/first;[\s\S]*last;[\s\S]*answer \/c/);
    expect(stream.text.split("last;")[1]!.toLowerCase()).toContain("connection: close");
  });

  it("a stream's connection with no other request closes soon after it", async () => {
    const { server, port, finish } = await serve(60_000);
    const stream = open(port);
    stream.get("/stream");
    await until("begun", () => stream.text.includes("first;"));
    let ended = false;
    server.stop(() => (ended = true));
    finish();
    await until("ended", () => ended && stream.closed && stream.text.includes("last;"));
  });
});

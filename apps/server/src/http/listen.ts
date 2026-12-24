/**
 * The server's HTTP connections: how long one nobody uses stays open, and how each ends when the server stops.
 *
 * A reverse proxy keeps connections to the server open and sends the next request on one of them. The side that closes
 * an idle one must be the proxy: a request it writes on a connection the server is closing is answered 502, and one that
 * changes something is not sent again. So the server waits longer than the proxies do (KEEP_ALIVE_TIMEOUT_MS; Node's own
 * default is 5 seconds). The time counts only between requests: an answer still streaming is not idle.
 */
import type { Server, ServerResponse } from "node:http";
import { serve } from "@hono/node-server";

type ServeOptions = Parameters<typeof serve>[0];

export interface HttpServer {
  server: Server;
  /**
   * Takes no new connection and closes the idle ones at once. A connection in use closes with its answer, which says so
   * (`Connection: close`), so no proxy sends another request on it. `closed`: every connection has ended.
   */
  stop(closed?: () => void): void;
}

export function serveHttp(o: { fetch: ServeOptions["fetch"]; hostname: string; port: number; keepAliveMs: number }, listening?: Parameters<typeof serve>[1]): HttpServer {
  const server = serve({ fetch: o.fetch, hostname: o.hostname, port: o.port, serverOptions: { keepAliveTimeout: o.keepAliveMs } }, listening) as Server;
  const answering = new Set<ServerResponse>();
  let stopping = false;
  // Before the listener that answers, which may write the headers at once.
  server.prependListener("request", (_req, res) => {
    if (stopping) res.shouldKeepAlive = false;
    answering.add(res);
    res.once("close", () => answering.delete(res));
  });
  return {
    server,
    stop(closed) {
      stopping = true;
      server.close(closed && (() => closed()));
      for (const res of answering) if (!res.headersSent) res.shouldKeepAlive = false;
      // An answer whose headers had gone (a stream): its connection closes about a second after its end.
      server.keepAliveTimeout = 1;
    },
  };
}

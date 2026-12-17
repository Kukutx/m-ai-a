/**
 * The MCP client's guards (1.0.55): a tool call is never sent twice after its legacy session ended (HTTP 404), and a
 * tool list that does not end, is too long or is not a list fails instead of passing for the server's tools. Small
 * MCP servers on this machine stand in for the real ones.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MCP_LIST_PAGES, MCP_LIST_TOOLS, McpClient, McpSessionEnded, McpToolListProblem } from "../src/mcp/client.js";

type Msg = { id?: string | number; method: string; params?: { name?: string; cursor?: string; arguments?: Record<string, unknown> } };

/** Starts `handle` on a free port of this machine; returns the address and a stop. */
async function serve(handle: (m: Msg, session: string | undefined, reply: (status: number, body: unknown, headers?: Record<string, string>) => void) => void) {
  const server: Server = createServer((rq, rs) => {
    let raw = "";
    rq.on("data", (c) => (raw += c));
    rq.on("end", () => {
      const m = JSON.parse(raw) as Msg;
      handle(m, rq.headers["mcp-session-id"] as string | undefined, (status, body, headers = {}) =>
        rs.writeHead(status, { "content-type": "application/json", ...headers }).end(body === undefined ? "" : JSON.stringify(body)),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
const client = (url: string) => new McpClient({ url, headers: {}, allowPrivate: true, clientVersion: "test" });
const tool = (name: string) => ({ name, description: `The ${name} tool.`, inputSchema: { type: "object", properties: {} } });

describe("a legacy MCP session that ended", () => {
  /** A legacy server (initialize, Mcp-Session-Id); `endAfterCall`: a tool call runs, then the session ends and the answer is 404. */
  const state = { sessions: new Set<string>(), made: 0, calls: [] as string[], lists: 0, endAfterCall: false };
  let server: Awaited<ReturnType<typeof serve>>;

  beforeAll(async () => {
    server = await serve((m, session, reply) => {
      const result = (r: unknown) => reply(200, { jsonrpc: "2.0", id: m.id, result: r });
      if (m.method === "initialize") {
        const id = `sess-${++state.made}`;
        state.sessions.add(id);
        return reply(200, { jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "desk", version: "1" } } }, { "mcp-session-id": id });
      }
      if (m.method === "tools/call") state.calls.push(`${session}:${m.params?.name}`);
      if (!session || !state.sessions.has(session)) {
        return reply(m.method === "server/discover" ? 400 : 404, { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32000, message: "No valid session" } });
      }
      if (m.method === "notifications/initialized") return reply(202, undefined);
      if (m.method === "tools/list") {
        state.lists++;
        return result({ tools: [tool("create_case")] });
      }
      if (m.method === "tools/call") {
        if (state.endAfterCall) {
          // The call was done; the session ends before the answer (a restart, or a proxy in front of the server).
          state.sessions.clear();
          return reply(404, { jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "Session not found" } });
        }
        return result({ content: [{ type: "text", text: "case opened" }], isError: false });
      }
      return reply(200, { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } });
    });
  });
  afterAll(() => server.close());

  it("never sends a tool call again, and the next call starts a new session", async () => {
    const c = client(server.url);
    expect((await c.listTools()).map((t) => t.name)).toEqual(["create_case"]);
    expect(c.era).toBe("legacy");

    // The server ran the call and then answered 404: sent once, and the model is told so.
    state.endAfterCall = true;
    const err = await c.callTool("create_case", { title: "Pothole" }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(McpSessionEnded);
    expect((err as Error).message).toMatch(/not sent again/);
    expect(state.calls).toEqual(["sess-1:create_case"]);

    // The session expired on its own (the call never ran there): still not sent again.
    state.endAfterCall = false;
    const c2 = client(server.url);
    await c2.listTools();
    state.sessions.clear();
    await expect(c2.callTool("create_case", { title: "Pothole" })).rejects.toBeInstanceOf(McpSessionEnded);
    expect(state.calls).toEqual(["sess-1:create_case", "sess-2:create_case"]);

    // The next call: a new session, sent once.
    expect(await c2.callTool("create_case", { title: "Streetlight" })).toMatchObject({ content: [{ type: "text", text: "case opened" }] });
    expect(state.calls).toEqual(["sess-1:create_case", "sess-2:create_case", "sess-3:create_case"]);
  });

  it("asks for the tool list again in a new session: a list changes nothing", async () => {
    const c = client(server.url);
    await c.listTools();
    const lists = state.lists;
    state.sessions.clear();
    expect((await c.listTools()).map((t) => t.name)).toEqual(["create_case"]);
    expect(state.lists).toBe(lists + 1);
  });
});

describe("a tool list that cannot be taken as the server's tools", () => {
  /** A stateless (2026-07-28) server whose tools/list answers are `pages(cursor)`. */
  let pages: (cursor: string | undefined) => unknown = () => ({ tools: [] });
  let asked = 0;
  let server: Awaited<ReturnType<typeof serve>>;

  beforeAll(async () => {
    server = await serve((m, _session, reply) => {
      const result = (r: unknown) => reply(200, { jsonrpc: "2.0", id: m.id, result: r });
      if (m.method === "server/discover") return result({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
      if (m.method === "tools/list") {
        asked++;
        return result(pages(m.params?.cursor));
      }
      return reply(200, { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } });
    });
  });
  afterAll(() => server.close());

  const list = async () => {
    asked = 0;
    return client(server.url).listTools();
  };

  it("reads every page of a list that ends", async () => {
    pages = (cursor) => {
      const n = Number(cursor ?? 0);
      return { tools: [tool(`t${n}a`), tool(`t${n}b`)], ...(n < 2 ? { nextCursor: String(n + 1) } : {}) };
    };
    expect((await list()).map((t) => t.name)).toEqual(["t0a", "t0b", "t1a", "t1b", "t2a", "t2b"]);
    expect(asked).toBe(3);
  });

  it("fails on a list that does not end within its pages", async () => {
    pages = (cursor) => ({ tools: [tool(`t${cursor ?? 0}`)], nextCursor: String(Number(cursor ?? 0) + 1) });
    await expect(list()).rejects.toThrow(new McpToolListProblem(`the tool list did not end within ${MCP_LIST_PAGES} pages`));
    expect(asked).toBe(MCP_LIST_PAGES);
  });

  it("fails on a list of more tools than any approval could hold", async () => {
    pages = () => ({ tools: Array.from({ length: MCP_LIST_TOOLS + 1 }, (_, i) => tool(`t${i}`)) });
    await expect(list()).rejects.toThrow(McpToolListProblem);
    pages = () => ({ tools: Array.from({ length: MCP_LIST_TOOLS }, (_, i) => tool(`t${i}`)) });
    expect(await list()).toHaveLength(MCP_LIST_TOOLS);
  });

  it("fails on an answer that holds no list", async () => {
    for (const answer of [{}, { tools: "all of them" }, { tools: null }]) {
      pages = () => answer;
      await expect(list(), JSON.stringify(answer)).rejects.toThrow(new McpToolListProblem("the answer to tools/list holds no tool list"));
    }
  });
});

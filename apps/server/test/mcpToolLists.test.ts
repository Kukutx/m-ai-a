/**
 * The tool list of a remote MCP server, against Postgres (TEST_DATABASE_URL): an answer that holds no list, or a list
 * without an end, is an error that keeps the tools listed before; a check that failed or found nothing is made again after
 * minutes, not hours, once for all the runs that come meanwhile; one that ends after the headers changed writes nothing.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant } from "../src/db/store.js";
import { MCP_LIST_PAGES } from "../src/mcp/client.js";
import { createMcpServer, getMcpServer, mcpRunTools, refreshMcpServer, toolsDue, updateMcpServer, type McpDeps, type McpServerRow } from "../src/mcp/servers.js";

const DB = process.env.TEST_DATABASE_URL;

const tool = (name: string, description = `The ${name} tool.`) => ({ name, description, inputSchema: { type: "object", properties: {} } });

describe.skipIf(!DB)("refreshing an MCP server's tool list (postgres)", () => {
  let sql: Sql;
  let tenantId: string;
  let deps: McpDeps & { log: { warn: (o: object, m: string) => void } };
  let server: Server;
  let url: string;
  /** What tools/list answers, by cursor; and how many tools/list requests came. */
  let pages: (cursor: string | undefined) => unknown = () => ({ tools: [tool("lookup")] });
  let lists = 0;
  let delayMs = 0;

  beforeAll(async () => {
    server = createServer((rq, rs) => {
      let raw = "";
      rq.on("data", (c) => (raw += c));
      rq.on("end", async () => {
        const m = JSON.parse(raw) as { id?: string; method: string; params?: { cursor?: string } };
        const reply = (result: unknown) => rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
        if (m.method === "server/discover") return reply({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
        if (m.method === "tools/list") {
          lists++;
          if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
          return reply(pages(m.params?.cursor));
        }
        rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenantId = await createTenant(sql, "Comune di esempio");
    deps = { sql, key: Buffer.alloc(32, 7), allowPrivate: true, version: "test", log: { warn: () => {} } };
  });

  afterAll(async () => {
    server?.close();
    await sql?.end({ timeout: 5 });
  });

  let made = 0;
  /** A server whose first check, an hour ago, listed `lookup`. */
  const connected = async (): Promise<McpServerRow> => {
    pages = () => ({ tools: [tool("lookup")] });
    const row = await createMcpServer(sql, deps.key, tenantId, { name: `desk${++made}`, title: "Help desk", url, headers: {}, confirm: true, requireUser: false, allowedTools: null, enabled: true });
    const first = await refreshMcpServer(deps, row);
    expect(first.last_error).toBeNull();
    const [r] = await sql<McpServerRow[]>`UPDATE mcp_servers SET refreshed_at = now() - interval '1 hour' WHERE id = ${row.id} RETURNING *`;
    return r!;
  };

  /** The check ends (its list is written) after `lists` was asked for. */
  const written = async (id: string, since: Date) => {
    for (let i = 0; i < 80; i++) {
      const r = (await getMcpServer(sql, tenantId, id))!;
      if (r.refreshed_at && r.refreshed_at > since) return r;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    throw new Error("the list was not written");
  };

  it("reads every page of a list that ends", async () => {
    const row = await connected();
    pages = (c) => ({ tools: [tool(`t${c ?? 0}`)], ...(Number(c ?? 0) < 29 ? { nextCursor: String(Number(c ?? 0) + 1) } : {}) });
    const after = await refreshMcpServer(deps, row);
    expect(after.last_error).toBeNull();
    expect(after.tools).toHaveLength(30);
  });

  it("stores an answer that is not the server's list as an error, and keeps the tools listed before", async () => {
    const cases: [string, (cursor: string | undefined) => unknown, RegExp][] = [
      ["nothing", () => ({}), /holds no tool list/],
      ["words", () => ({ tools: "all of them" }), /holds no tool list/],
      ["endless", (c) => ({ tools: [tool(`t${c ?? 0}`)], nextCursor: String(Number(c ?? 0) + 1) }), new RegExp(`did not end within ${MCP_LIST_PAGES} pages`)],
    ];
    for (const [name, answer, why] of cases) {
      const row = await connected();
      pages = answer;
      const after = await refreshMcpServer(deps, row);
      expect(after.last_error_code, name).toBe("bad_response");
      expect(after.last_error, name).toMatch(why);
      expect(after.tools.map((t) => t.name), name).toEqual(["lookup"]);
    }
  });

  it("takes null for an empty list, as some servers write it", async () => {
    const row = await connected();
    pages = () => ({ tools: null });
    const after = await refreshMcpServer(deps, row);
    expect(after.last_error).toBeNull();
    expect(after.tools).toEqual([]);
  });

  it("asks again minutes after a check that failed or found no tools, and hours after a good one", () => {
    const now = Date.now();
    const minutes = (m: number) => new Date(now - m * 60_000);
    const tools = [{ name: "lookup" }] as McpServerRow["tools"];
    expect(toolsDue({ refreshed_at: null, last_error: null, tools }, now)).toBe(true);
    expect(toolsDue({ refreshed_at: minutes(60), last_error: null, tools }, now)).toBe(false);
    expect(toolsDue({ refreshed_at: minutes(361), last_error: null, tools }, now)).toBe(true);
    expect(toolsDue({ refreshed_at: minutes(9), last_error: "down", tools }, now)).toBe(false);
    expect(toolsDue({ refreshed_at: minutes(11), last_error: "down", tools }, now)).toBe(true);
    expect(toolsDue({ refreshed_at: minutes(11), last_error: null, tools: [] }, now)).toBe(true);
  });

  it("finds a server that was down again within minutes, asked once for the runs that come together", async () => {
    const row = await connected();
    const [failed] = await sql<McpServerRow[]>`UPDATE mcp_servers SET last_error = 'down', last_error_code = 'unreachable', refreshed_at = now() - interval '11 minutes' WHERE id = ${row.id} RETURNING *`;
    pages = () => ({ tools: [tool("lookup"), tool("added")] });
    lists = 0;
    delayMs = 200;
    const since = new Date(Date.now() - 60_000);
    mcpRunTools(deps, [failed!], false);
    mcpRunTools(deps, [failed!], false);
    const back = await written(row.id, since);
    delayMs = 0;
    expect(lists).toBe(1);
    expect(back.last_error).toBeNull();
    expect(back.tools.map((t) => t.name)).toEqual(["lookup", "added"]);
  });

  it("writes nothing when the headers were changed while the list was read", async () => {
    const row = await connected();
    pages = () => ({ tools: [tool("lookup"), tool("seen_with_the_old_key")] });
    delayMs = 400;
    const refresh = refreshMcpServer(deps, row);
    await new Promise((r) => setTimeout(r, 100));
    const saved = await updateMcpServer(sql, deps.key, tenantId, row.id, { headers: { Authorization: "Bearer new" } });
    expect(saved!.tools.map((t) => t.name)).toEqual(["lookup"]);
    expect((await refresh).tools.map((t) => t.name)).toEqual(["lookup"]);
    delayMs = 0;
    // Asked with the headers as they are now, it writes its list.
    expect((await refreshMcpServer(deps, (await getMcpServer(sql, tenantId, row.id))!)).tools.map((t) => t.name)).toEqual(["lookup", "seen_with_the_old_key"]);
  });
});

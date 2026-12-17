/**
 * Refreshing a remote MCP server's tool list (1.0.55), against Postgres (TEST_DATABASE_URL): a list that is empty, cut
 * short or too large is stored as an error and keeps the tools listed before, a failed refresh does not move when the
 * list was read, a refresh ending after the server was changed writes nothing, and a failed refresh is not tried again
 * at every run.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant } from "../src/db/store.js";
import { MCP_LIST_PAGES } from "../src/mcp/client.js";
import { createMcpServer, getMcpServer, MCP_TOOL_LIST_BYTES, mcpRunTools, refreshMcpServer, updateMcpServer, type McpDeps, type McpServerRow } from "../src/mcp/servers.js";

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
  /** A server whose first refresh listed `lookup`; refreshed_at set back an hour, to see whether a refresh moves it. */
  const connected = async (): Promise<McpServerRow> => {
    pages = () => ({ tools: [tool("lookup")] });
    const row = await createMcpServer(sql, deps.key, tenantId, { name: `desk${++made}`, title: "Help desk", url, headers: {}, confirm: true, requireUser: false, allowedTools: null, enabled: true });
    const first = await refreshMcpServer(deps, row);
    expect(first.last_error).toBeNull();
    const [r] = await sql<McpServerRow[]>`UPDATE mcp_servers SET refreshed_at = now() - interval '1 hour' WHERE id = ${row.id} RETURNING *`;
    return r!;
  };

  it("stores a list that cannot be used as an error, keeps the tools listed before and when they were read", async () => {
    const big = "x".repeat(2000);
    const cases: [string, (cursor: string | undefined) => unknown, RegExp][] = [
      ["empty", () => ({ tools: [] }), /the server listed no tools/],
      ["no list", () => ({}), /holds no tool list/],
      ["endless", (c) => ({ tools: [tool(`t${c ?? 0}`)], nextCursor: String(Number(c ?? 0) + 1) }), new RegExp(`did not end within ${MCP_LIST_PAGES} pages`)],
      // About 600 tools at their longest description: more than a run should read from the row.
      ["too large", () => ({ tools: Array.from({ length: 600 }, (_, i) => tool(`t${i}`, big)) }), new RegExp(`larger than ${MCP_TOOL_LIST_BYTES} bytes`)],
    ];
    for (const [name, answer, why] of cases) {
      const row = await connected();
      pages = answer;
      const after = await refreshMcpServer(deps, row);
      expect(after.last_error_code, name).toBe("bad_response");
      expect(after.last_error, name).toMatch(/^The tool list could not be used: /);
      expect(after.last_error, name).toMatch(why);
      expect(after.tools.map((t) => t.name), name).toEqual(["lookup"]);
      expect(after.refreshed_at?.getTime(), name).toBe(row.refreshed_at!.getTime());
    }
  });

  it("does not move when the list was read after a refresh that failed, and clears the error at the next good one", async () => {
    const row = await connected();
    // Moved by hand to an address where nothing answers (updated_at too: connections are reused by it).
    await sql`UPDATE mcp_servers SET url = ${"http://127.0.0.1:9/mcp"}, updated_at = now() WHERE id = ${row.id}`;
    const moved = (await getMcpServer(sql, tenantId, row.id))!;
    const failed = await refreshMcpServer(deps, moved);
    expect(failed.last_error).not.toBeNull();
    expect(failed.refreshed_at?.getTime()).toBe(row.refreshed_at!.getTime());
    await sql`UPDATE mcp_servers SET url = ${url}, updated_at = now() + interval '1 second' WHERE id = ${row.id}`;
    const good = await refreshMcpServer(deps, (await getMcpServer(sql, tenantId, row.id))!);
    expect(good).toMatchObject({ last_error: null, last_error_code: null });
    expect(good.refreshed_at!.getTime()).toBeGreaterThan(row.refreshed_at!.getTime());
  });

  it("writes nothing when the server was saved again while the list was read", async () => {
    const row = await connected();
    pages = () => ({ tools: [tool("lookup"), tool("added_meanwhile")] });
    delayMs = 300;
    const refresh = refreshMcpServer(deps, row);
    await new Promise((r) => setTimeout(r, 100));
    // Headers saved meanwhile (same address): what the refresh read was asked with the old ones.
    const saved = await updateMcpServer(sql, deps.key, tenantId, row.id, { headers: { Authorization: "Bearer new" } });
    expect(saved!.revision).toBe((row.revision ?? 0) + 1);
    const after = await refresh;
    delayMs = 0;
    expect(after.tools.map((t) => t.name)).toEqual(["lookup"]);
    expect(after.refreshed_at?.getTime()).toBe(row.refreshed_at!.getTime());
    // A refresh of the row as it is now writes its list.
    expect((await refreshMcpServer(deps, (await getMcpServer(sql, tenantId, row.id))!)).tools.map((t) => t.name)).toEqual(["lookup", "added_meanwhile"]);
  });

  it("tries a list that failed again in the background only after a pause, not at every run", async () => {
    const row = await connected();
    pages = () => ({ tools: [] });
    const failed = await refreshMcpServer(deps, row);
    expect(failed.last_error_code).toBe("bad_response");
    // A list read long ago: a run would refresh it, but a refresh was just tried.
    const [stale] = await sql<McpServerRow[]>`UPDATE mcp_servers SET refreshed_at = now() - interval '7 hours' WHERE id = ${row.id} RETURNING *`;
    lists = 0;
    mcpRunTools(deps, [stale!], false);
    mcpRunTools(deps, [stale!], false);
    await new Promise((r) => setTimeout(r, 200));
    expect(lists).toBe(0);
    // Eleven minutes later, one run tries again.
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60_000);
    try {
      mcpRunTools(deps, [stale!], false);
      mcpRunTools(deps, [stale!], false);
    } finally {
      clock.mockRestore();
    }
    for (let i = 0; i < 40 && lists === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(lists).toBe(1);
  });
});

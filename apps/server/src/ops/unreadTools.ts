/**
 * The tools in use whose parameters this server cannot read: every call of them is refused until the schema is corrected
 * (lib/schemaValidator.ts). Named in the log at start, and by cli/checkTools.ts before an upgrade.
 */
import type { Sql } from "../db/pool.js";
import { inTurn, unreadSchema } from "../lib/jsonSchema.js";
import type { Logger } from "../lib/log.js";
import { approvedInUse } from "../mcp/approval.js";
import type { McpServerRow } from "../mcp/servers.js";

export interface UnreadTool {
  tenantId: string;
  /** An action, or a tool approved on an MCP server. */
  kind: "action" | "mcp";
  /** The action's, or the MCP server's. */
  id: string;
  /** As the model calls it, without what tells names of two servers apart. */
  tool: string;
  /** The place in the schema (unreadSchema). */
  unread: string;
}

export async function unreadTools(sql: Sql): Promise<UnreadTool[]> {
  const actions = await sql<{ tenant_id: string; id: string; name: string; parameters: Record<string, unknown> }[]>`
    SELECT tenant_id, id, name, parameters FROM actions WHERE enabled ORDER BY tenant_id, name`;
  const servers = await sql<McpServerRow[]>`SELECT * FROM mcp_servers WHERE enabled ORDER BY tenant_id, name`;
  const tools = [
    ...actions.map((a) => ({ tenantId: a.tenant_id, kind: "action" as const, id: a.id, tool: a.name, schema: a.parameters })),
    ...servers.flatMap((s) => approvedInUse(s).map((t) => ({ tenantId: s.tenant_id, kind: "mcp" as const, id: s.id, tool: `${s.name}__${t.name}`, schema: t.inputSchema }))),
  ];
  const out: UnreadTool[] = [];
  for (const { schema, ...tool } of tools) {
    const unread = await inTurn(() => unreadSchema(schema));
    if (unread !== null) out.push({ ...tool, unread });
  }
  return out;
}

export async function logUnreadTools(sql: Sql, log: Pick<Logger, "warn">): Promise<void> {
  for (const t of await unreadTools(sql)) log.warn(t, "a tool's parameters cannot be read: it is not called until they are corrected");
}

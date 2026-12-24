import type { McpApprovedTool, McpRemoteTool, McpServer, McpServerErrorCode, McpServerInput, Overview } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { detachFromAssistants, inTransaction } from "../db/store.js";
import { encrypt } from "../lib/crypto.js";
import { refuseOlderRevision } from "../lib/errors.js";
import { newId } from "../lib/ids.js";
import { iso } from "../lib/time.js";
import type { RunTool } from "../runs/tools.js";
import { cachedTools, McpClient, McpOutcomeUnknown, McpRpcError, McpToolListProblem, modelToolName } from "./client.js";
import { httpProblem, outboundProblem, type OutboundCode, type OutboundProblem } from "../lib/outbound.js";
import { toolResultText } from "./protocol.js";
import { maskSecrets } from "../lib/secrets.js";
import { shownAddress } from "../lib/addresses.js";
import { isUnreadable, openSecret, SECRET_UNREADABLE, secretMoves, secretOriginChanged, UnreadableSecretError } from "../lib/storedSecrets.js";
import { approvedInUse, toolsShown, type StoredApproval } from "./approval.js";
import { digestOf } from "../runs/inputs.js";
import { unknownOutcome } from "../runs/outcome.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export interface McpServerRow {
  id: string;
  tenant_id: string;
  name: string;
  title: string;
  url: string;
  headers: string | null;
  header_names: string[];
  confirm: boolean;
  require_user: boolean;
  allowed_tools: string[] | null;
  enabled: boolean;
  tools: McpRemoteTool[];
  /** What a person approved, by exact tool name (1.0.45, approval.ts). */
  approved_tools: StoredApproval[];
  protocol_version: string | null;
  server_name: string | null;
  last_error: string | null;
  /** Stable code of last_error (1.0.42); older releases leave it as it was. */
  last_error_code?: string | null;
  refreshed_at: Date | null;
  /** 064: how many times it was saved (1.0.52). Absent on rows built by older code (= 0). */
  revision?: number;
  created_at: Date;
  updated_at: Date;
}

/** A stored "cannot be read" error no longer holds once the headers can be read (SECRET_KEY_PREVIOUS, entered again). */
const lastErrorOf = (r: McpServerRow, key: Buffer) => (r.last_error_code === SECRET_UNREADABLE && !isUnreadable(key, r.headers) ? null : r.last_error);

/** `key` reads the stored headers, to say when they cannot be read; without `whole`, only the address's origin (roles without config:write). */
export const toMcpServer = (r: McpServerRow, key: Buffer, whole = true): McpServer => ({
  id: r.id,
  name: r.name,
  title: r.title,
  url: shownAddress(r.url, whole),
  headerNames: r.header_names,
  headersUnreadable: isUnreadable(key, r.headers),
  confirm: r.confirm,
  requireUser: r.require_user,
  allowedTools: r.allowed_tools,
  enabled: r.enabled,
  ...toolsShown(r),
  protocolVersion: r.protocol_version,
  serverName: r.server_name,
  lastError: lastErrorOf(r, key),
  lastErrorCode: lastErrorOf(r, key) ? ((r.last_error_code ?? null) as McpServer["lastErrorCode"]) : null,
  refreshedAt: r.refreshed_at ? iso(r.refreshed_at) : null,
  revision: r.revision ?? 0,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export async function listMcpServers(sql: Tx, tenantId: string, ids?: string[]): Promise<McpServerRow[]> {
  return sql<McpServerRow[]>`
    SELECT * FROM mcp_servers WHERE tenant_id = ${tenantId}
    ${ids ? sql`AND id = ANY(${ids})` : sql``}
    ORDER BY created_at`;
}

/**
 * The enabled servers that do not connect, for Overview (1.0.59): `code` as `GET /v1/admin/mcp-servers` gives it to the same
 * people (`lastErrorCode`, and `secret_unreadable` while the stored headers cannot be read). One whose "cannot be read" no
 * longer holds is not listed, as it shows no error there. `key` reads the stored headers; without it the code stays as stored.
 */
export async function failedMcpServers(sql: Tx, tenantId: string, key: Buffer | null): Promise<Overview["attention"]["failedMcpServers"]> {
  const rows = await sql<Pick<McpServerRow, "id" | "title" | "headers" | "last_error" | "last_error_code">[]>`
    SELECT id, title, headers, last_error, last_error_code FROM mcp_servers
    WHERE tenant_id = ${tenantId} AND enabled AND last_error IS NOT NULL ORDER BY title`;
  return rows.flatMap((r) => {
    const unreadable = key !== null && isUnreadable(key, r.headers);
    if (key !== null && !unreadable && r.last_error_code === SECRET_UNREADABLE) return [];
    return [{ id: r.id, name: r.title, error: r.last_error, code: (unreadable ? SECRET_UNREADABLE : (r.last_error_code ?? null)) as McpServerErrorCode | null }];
  });
}

export async function getMcpServer(sql: Tx, tenantId: string, id: string): Promise<McpServerRow | null> {
  const rows = await sql<McpServerRow[]>`SELECT * FROM mcp_servers WHERE tenant_id = ${tenantId} AND id = ${id}`;
  return rows[0] ?? null;
}

export async function createMcpServer(sql: Tx, key: Buffer, tenantId: string, a: McpServerInput): Promise<McpServerRow> {
  const names = Object.keys(a.headers);
  const rows = await sql<McpServerRow[]>`
    INSERT INTO mcp_servers (id, tenant_id, name, title, url, headers, header_names, confirm, require_user, allowed_tools, enabled)
    VALUES (${newId("mcp")}, ${tenantId}, ${a.name}, ${a.title}, ${a.url},
            ${names.length ? encrypt(key, JSON.stringify(a.headers)) : null}, ${names},
            ${a.confirm}, ${a.requireUser}, ${a.allowedTools ? a.allowedTools : null}, ${a.enabled})
    RETURNING *`;
  return rows[0]!;
}

export async function updateMcpServer(sql: Tx, key: Buffer, tenantId: string, id: string, p: Partial<McpServerInput> & { revision?: number }): Promise<McpServerRow | null> {
  // Read and write under a row lock, in one transaction (the caller's, or a new one): a save that began meanwhile waits,
  // then reads this one's values instead of writing back what it read before. NO KEY UPDATE, not FOR UPDATE: the id
  // never changes, and a row that refers to this one (a foreign key takes FOR KEY SHARE) need not wait.
  return inTransaction(sql, async (tx) => {
    const [c] = await tx<McpServerRow[]>`SELECT * FROM mcp_servers WHERE tenant_id = ${tenantId} AND id = ${id} FOR NO KEY UPDATE`;
    if (!c) return null;
    refuseOlderRevision("MCP server", p.revision, c.revision ?? 0);
    // Saved headers (credentials) go only to the origin they were saved for: another one needs them again.
    if (p.url !== undefined && p.headers === undefined && c.headers && secretMoves(c.url, p.url)) throw secretOriginChanged("headers", "headers", c.url);
    const headers = p.headers !== undefined ? (Object.keys(p.headers).length ? encrypt(key, JSON.stringify(p.headers)) : null) : c.headers;
    const headerNames = p.headers !== undefined ? Object.keys(p.headers) : c.header_names;
    const allowed = p.allowedTools !== undefined ? p.allowedTools : c.allowed_tools;
    const rows = await tx<McpServerRow[]>`
      UPDATE mcp_servers SET
        name = ${p.name ?? c.name}, title = ${p.title ?? c.title}, url = ${p.url ?? c.url},
        headers = ${headers}, header_names = ${headerNames},
        confirm = ${p.confirm ?? c.confirm}, require_user = ${p.requireUser ?? c.require_user},
        allowed_tools = ${allowed ? allowed : null}, enabled = ${p.enabled ?? c.enabled}, revision = revision + 1, updated_at = now(),
        -- Approvals and the tool list hold for this address: at another one the tools are listed again and wait for a person.
        approved_tools = CASE WHEN url = ${p.url ?? c.url} THEN approved_tools ELSE '[]'::jsonb END,
        tools = CASE WHEN url = ${p.url ?? c.url} THEN tools ELSE '[]'::jsonb END,
        refreshed_at = CASE WHEN url = ${p.url ?? c.url} THEN refreshed_at ELSE NULL END
      WHERE tenant_id = ${tenantId} AND id = ${id}
      RETURNING *`;
    return rows[0] ?? null;
  });
}

/** Deletes it and takes it off the assistants that use it (a new version of each, by `by`). */
export async function deleteMcpServer(sql: Tx, tenantId: string, id: string, by: string | null = null): Promise<boolean> {
  return inTransaction(sql, async (tx) => {
    const [gone] = await tx<{ name: string }[]>`DELETE FROM mcp_servers WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING name`;
    if (gone) await detachFromAssistants(tx, tenantId, "mcp_server_ids", id, { by, note: `Removed with the deleted MCP server "${gone.name}"` });
    return !!gone;
  });
}

export interface McpDeps {
  sql: Sql;
  key: Buffer;
  allowPrivate: boolean;
  version: string;
  /** For what the server answered when a refresh fails (only logged). */
  log?: { warn: (o: object, m: string) => void };
}

/**
 * Connected clients, reused across runs. Keyed by server id + updated_at so an
 * edit (new URL or headers) never reuses an old connection.
 */
const clients = new Map<string, { client: McpClient; expires: number }>();
const CLIENT_TTL_MS = 10 * 60_000;

/** The server's request headers; UnreadableSecretError when they were saved under another SECRET_KEY (logged once). */
export function mcpHeaders(d: Pick<McpDeps, "key" | "log">, row: McpServerRow): Record<string, string> {
  if (!row.headers) return {};
  const owner = { kind: "mcp_server", id: row.id, tenantId: row.tenant_id };
  return JSON.parse(openSecret(d.key, row.headers, owner, d.log, "The saved headers cannot be read (they were saved under another SECRET_KEY): enter them again.")) as Record<string, string>;
}

function clientFor(d: McpDeps, row: McpServerRow): McpClient {
  const cacheKey = `${row.id}:${row.updated_at.getTime()}`;
  const hit = clients.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.client;
  for (const [k, v] of clients) if (k.startsWith(`${row.id}:`) || v.expires <= Date.now()) clients.delete(k);
  const client = new McpClient({
    url: row.url,
    headers: mcpHeaders(d, row),
    allowPrivate: d.allowPrivate,
    clientVersion: d.version,
  });
  clients.set(cacheKey, { client, expires: Date.now() + CLIENT_TTL_MS });
  return client;
}

/**
 * Connect, list tools and cache them on the row. Never throws: the error is stored instead. What it learnt is written
 * only while the server still has the address and the headers it asked with: a refresh that ends after they changed writes
 * nothing (the refusal of the old key over the tools the new one lists).
 */
export async function refreshMcpServer(d: McpDeps, row: McpServerRow, signal?: AbortSignal): Promise<McpServerRow> {
  const current = async () => (await getMcpServer(d.sql, row.tenant_id, row.id)) ?? row;
  const asAsked = d.sql`id = ${row.id} AND url = ${row.url} AND headers IS NOT DISTINCT FROM ${row.headers}`;
  try {
    const client = clientFor(d, row);
    const tools = await cachedTools(await client.listTools(signal ?? AbortSignal.timeout(30_000)));
    const rows = await d.sql<McpServerRow[]>`
      UPDATE mcp_servers SET tools = ${d.sql.json(tools as never)}, protocol_version = ${client.protocolVersion},
        server_name = ${client.serverName}, last_error = NULL, last_error_code = NULL, refreshed_at = now()
      WHERE ${asAsked} RETURNING *`;
    return rows[0] ?? (await current());
  } catch (err) {
    clients.delete(`${row.id}:${row.updated_at.getTime()}`);
    const p = mcpProblem(err, d.allowPrivate);
    // Headers that cannot be read are logged once, not at every refresh.
    if (!(err instanceof UnreadableSecretError)) d.log?.warn({ server: row.id, code: p.code, err: maskSecrets(describeError(err)).slice(0, 500) }, "MCP refresh failed");
    const rows = await d.sql<McpServerRow[]>`
      UPDATE mcp_servers SET last_error = ${p.message.slice(0, 500)}, last_error_code = ${p.code}, refreshed_at = now()
      WHERE ${asAsked} RETURNING *`;
    return rows[0] ?? (await current());
  }
}

/** Why a call to an MCP server failed; `secret_unreadable` when its saved headers cannot be read. */
export type McpProblem = Omit<OutboundProblem, "code"> & { code: OutboundCode | typeof SECRET_UNREADABLE };

/**
 * Why a call to an MCP server failed, as a stable code and a message for people. What the server
 * answered stays out of it (it may echo credentials): callers log it.
 */
export function mcpProblem(err: unknown, allowPrivate: boolean): McpProblem {
  // An outcome a run reads as unknown: the problem is its cause (a server error, a time-out).
  if (err instanceof McpOutcomeUnknown && err.cause) return mcpProblem(err.cause, allowPrivate);
  if (err instanceof UnreadableSecretError) return { code: SECRET_UNREADABLE, message: err.message };
  if (err instanceof McpRpcError) {
    if (err.httpStatus && (err.httpStatus < 200 || err.httpStatus >= 300)) return httpProblem(err.httpStatus);
    return { code: "bad_response", message: `The server answered with an MCP error (code ${err.code}).` };
  }
  if (err instanceof Error && /unsupported protocol version/.test(err.message)) return { code: "bad_response", message: "The server wants an MCP protocol version this server does not support." };
  if (err instanceof McpToolListProblem) return { code: "bad_response", message: `The tool list could not be used: ${err.message}.` };
  return outboundProblem(err, allowPrivate);
}

/** undici reports "fetch failed" and hides the reason in `cause`. */
export function describeError(err: unknown): string {
  const e = err as Error & { cause?: { code?: string; message?: string } };
  const cause = e.cause?.code ?? e.cause?.message;
  return cause && !e.message.includes(cause) ? `${e.message} (${cause})` : e.message;
}

const STALE_MS = 6 * 3600_000;
/** The same after a check that failed or found no tools at all: a server that was down for a moment does not show its error, or no tools, for hours. */
const RETRY_MS = 10 * 60_000;
/** Servers read again in the background now (this process): the runs that come meanwhile do not ask them as well. */
const refreshing = new Set<string>();

/** Whether a server's tool list is due to be read again. */
export const toolsDue = (r: Pick<McpServerRow, "refreshed_at" | "last_error" | "tools">, now = Date.now()): boolean =>
  !r.refreshed_at || now - r.refreshed_at.getTime() > (r.last_error || !r.tools.length ? RETRY_MS : STALE_MS);

/**
 * An MCP tool offered from `row` is still in use as it was: the server on, attached to the assistant, at the same
 * revision, and the tool still approved with the same definition (a refresh that changes it turns it off until a person
 * approves it again, without a new revision).
 */
async function mcpToolStillCurrent(sql: Sql, row: McpServerRow, t: McpApprovedTool, assistantId: string): Promise<boolean> {
  const [now] = await sql<McpServerRow[]>`
    SELECT * FROM mcp_servers WHERE id = ${row.id} AND tenant_id = ${row.tenant_id} AND enabled AND revision = ${row.revision ?? 0}
      AND EXISTS (SELECT 1 FROM assistants WHERE id = ${assistantId} AND ${row.id} = ANY(mcp_server_ids))`;
  return Boolean(now && approvedInUse(now).some((x) => x.name === t.name && digestOf(x) === digestOf(t)));
}

/** Turn the cached tools of the given servers into run tools. Stale caches refresh in the background. */
export function mcpRunTools(
  d: McpDeps & { log: { warn: (o: object, m: string) => void } },
  rows: McpServerRow[],
  signedIn: boolean,
  /** With it, a confirmed call checks first that the tool was not changed meanwhile (RunTool.stillCurrent). */
  assistantId?: string,
): RunTool[] {
  const out: RunTool[] = [];
  for (const row of rows) {
    if (!row.enabled || (row.require_user && !signedIn)) continue;
    if (toolsDue(row) && !refreshing.has(row.id)) {
      refreshing.add(row.id);
      void refreshMcpServer(d, row)
        .catch((err) => d.log.warn({ err, server: row.id }, "mcp refresh failed"))
        .finally(() => refreshing.delete(row.id));
    }
    // Only tools approved as listed now: a tool the server adds or changes is off until a person approves it.
    for (const t of approvedInUse(row)) {
      // The server's read-only hint is not trusted: the approval's own setting decides.
      const confirm = row.confirm && t.confirm;
      // The hint counts only where a person, shown it, let the tool run without asking: a failed read may be made again.
      const reads = !confirm && t.annotations?.readOnlyHint === true;
      out.push({
        def: { name: modelToolName(row.name, t.name), description: `${t.description}\n(From ${row.title}.)`.trim(), parameters: t.inputSchema },
        // What visitors see on each call: the tool's title, else (none, or only spaces) the server's label and its name.
        title: t.title?.trim() ? t.title : `${row.title}: ${t.name.replace(/[_-]+/g, " ")}`,
        kind: "mcp",
        confirm,
        reads,
        source: `mcp/${row.id}@${row.revision ?? 0}`,
        ...(assistantId ? { stillCurrent: () => mcpToolStillCurrent(d.sql, row, t, assistantId) } : {}),
        run: async (input, signal) => {
          let r: Awaited<ReturnType<McpClient["callTool"]>>;
          try {
            r = await clientFor(d, row).callTool(t.name, input, signal);
          } catch (err) {
            // Stopped by the run: it ends here (the call stays unknown in the answer's journal).
            if (err instanceof McpOutcomeUnknown && !signal.aborted && !reads) return { content: unknownOutcome(err.message), isError: true, unknown: true };
            throw err;
          }
          return { content: toolResultText(r) || (r.isError ? "error" : "(no content)"), isError: Boolean(r.isError) };
        },
      });
    }
  }
  return out;
}

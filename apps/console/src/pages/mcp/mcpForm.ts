/**
 * The MCP server form as data: what it starts with, what it sends, and which of the server's tools are offered to
 * assistants: every one (each still waits for a person's approval), or only those chosen, ticked in the list of the
 * tools the server lists, plus names written for tools it does not list yet.
 */
import type { McpServer } from "@m-ai-a/protocol";

export interface McpForm {
  name: string;
  title: string;
  url: string;
  /** New headers as typed (JSON); empty keeps the saved ones. */
  headers: string;
  tools: "all" | "chosen";
  /** The names ticked. */
  chosen: string[];
  /** Other names written, comma-separated (tools the server does not list yet). */
  other: string;
  confirm: boolean;
  requireUser: boolean;
  enabled: boolean;
}

export const newMcpForm = (): McpForm => ({ name: "", title: "", url: "", headers: "", tools: "all", chosen: [], other: "", confirm: true, requireUser: false, enabled: true });

export function mcpFormOf(x: McpServer): McpForm {
  return {
    name: x.name,
    title: x.title,
    url: x.url,
    headers: "",
    tools: x.allowedTools === null ? "all" : "chosen",
    chosen: x.allowedTools ?? [],
    other: "",
    confirm: x.confirm,
    requireUser: x.requireUser,
    enabled: x.enabled,
  };
}

/** The tools a person can tick: those the server lists, then names chosen before that it no longer lists. */
export function toolChoices(x: Pick<McpServer, "tools" | "allowedTools"> | null): { name: string; title: string | null; listed: boolean }[] {
  const listed = (x?.tools ?? []).map((t) => ({ name: t.name, title: t.title, listed: true }));
  const known = new Set(listed.map((t) => t.name));
  const gone = (x?.allowedTools ?? []).filter((n) => !known.has(n)).map((name) => ({ name, title: null, listed: false }));
  return [...listed, ...gone];
}

/** The `allowedTools` the form sends: null for every tool, else the names ticked and written, each once. */
export function allowedValue(f: Pick<McpForm, "tools" | "chosen" | "other">): string[] | null {
  if (f.tools === "all") return null;
  const written = f.other
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  return [...new Set([...f.chosen, ...written])];
}

/** The body of POST /mcp-servers and of PATCH /mcp-servers/{id} (with `revision`, the one read, when the server gives one). */
export function mcpBody(f: McpForm, headers: Record<string, string> | undefined, revision?: number) {
  return {
    name: f.name.trim(),
    title: f.title.trim(),
    url: f.url.trim(),
    allowedTools: allowedValue(f),
    confirm: f.confirm,
    requireUser: f.requireUser,
    enabled: f.enabled,
    ...(headers ? { headers } : {}),
    ...(revision !== undefined ? { revision } : {}),
  };
}

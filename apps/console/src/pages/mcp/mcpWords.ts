/**
 * The MCP page's words (views/mcp.js, views/webhooks.js outboundProblem): why connecting failed, what each state of a
 * tool means, what a refresh noticed, what changed in a tool, and the title visitors see for a tool.
 */
import type { McpRemoteTool, McpServer, McpToolStatus } from "@m-ai-a/protocol";
import { msg, type I18n } from "@m-ai-a/ui/i18n";

type T = I18n["t"];

/** Why a call to another server failed, in words (the API's stable code), or null when the code is unknown. */
export function outboundProblem(t: T, code: string | null | undefined, status?: number | null): string | null {
  switch (code) {
    case "unreachable":
      return t("The address could not be reached: check it, and that the server there is running.");
    case "timeout":
      return t("The server there did not answer in time.");
    case "http_error":
      return status ? t("The server there answered with error {0}.", status) : t("The server there answered with an error.");
    case "tls":
      return t("The secure connection failed: the certificate of the server there is not valid.");
    case "blocked_address":
      return t("This address is on a private or local network, which this server may not call. Ask whoever manages the server to allow it.");
    case "bad_response":
      return t("The answer of the server there could not be read.");
    case "secret_unreadable":
      return t("Headers not readable: enter them again.");
    default:
      return null;
  }
}

/** Why connecting to a server failed, in words; the server's own text apart, for whoever runs it. */
export function connectProblem(t: T, x: Pick<McpServer, "lastError" | "lastErrorCode">): { why: string; raw: string | null } {
  const why = outboundProblem(t, x.lastErrorCode) ?? t("The server could not be reached, or it did not answer as an MCP server.");
  return { why, raw: x.lastError };
}

/** How a tool's state is shown: badge tone, short label, and what it means. */
export const TOOL_STATE: Record<McpToolStatus["state"], { tone: "success" | "warning" | "neutral"; label: string; meaning: string }> = {
  approved: { tone: "success", label: msg("Approved"), meaning: msg("The assistant can use it. The AI model reads the text that was approved.") },
  new: { tone: "warning", label: msg("New"), meaning: msg("Not approved yet: the assistant does not use it.") },
  changed: { tone: "warning", label: msg("Modified"), meaning: msg("The server changed it after it was approved: the assistant does not use it until you approve the change.") },
  removed: { tone: "neutral", label: msg("Removed"), meaning: msg("Approved, but the server no longer offers it.") },
};

/** What the refresh noticed in the server's listing (McpRemoteTool.warnings). */
export const TOOL_WARNINGS: Record<string, string> = {
  hidden_characters: msg("The server's text had invisible characters. They were removed: what you read here is what the AI model reads."),
  duplicate_name: msg("The server lists more than one tool with this name. Only the first is kept: the one shown here."),
  schema_unchecked: msg("Its input fields use features that cannot be checked: what the AI model sends reaches the server unchecked."),
};

/** What changed in a tool, by API field. */
export const TOOL_FIELDS: Record<string, string> = {
  title: msg("Title"),
  description: msg("Description"),
  inputSchema: msg("Input fields"),
  annotations: msg("Hints from the server"),
};

/** The tool has a title of its own (not empty, not only spaces). */
export const ownTitle = (def: { title?: string | null } | null | undefined): boolean => Boolean(def?.title?.trim());

/**
 * What visitors see of a tool in the chat, on every call and when asked to confirm one: its title, else the name the
 * server makes of its own label and the tool's name (mcp/servers.ts mcpRunTools).
 */
export const visitorTitle = (server: Pick<McpServer, "title">, name: string, def: { title?: string | null } | null | undefined): string =>
  ownTitle(def) ? def!.title! : `${server.title}: ${name.replace(/[_-]+/g, " ")}`;

/** A tool of the list as the server sees it now: in use, waiting for a person, or hidden by the server's own choice. */
export function toolUse(x: Pick<McpServer, "allowedTools">, t: McpRemoteTool): "hidden" | "waiting" | "inUse" | "off" {
  if (x.allowedTools && !x.allowedTools.includes(t.name)) return "hidden";
  if (t.approval === "new" || t.approval === "changed") return "waiting";
  return t.confirm === undefined ? "off" : "inUse";
}

/**
 * Role-based access control for the admin API.
 *
 * Every admin route maps to one permission, derived centrally from its method
 * and path so that new routes are covered without per-route code. Anything
 * not listed explicitly needs `config:write` (or `security:manage` for the
 * security area), so a new endpoint is closed to read-only roles by default.
 */
import { ROLE_PERMISSIONS, type OwnerAction, type Permission, type Role } from "@m-ai-a/protocol";
import { forbidden } from "../lib/errors.js";

/** Who is calling the admin API: an API key (full access) or a signed-in console user. */
export interface Actor {
  type: "api_key" | "user";
  id: string;
  name: string | null;
  email: string | null;
  role: Role;
  tenantId: string;
  /** The sites (widget ids) a console user works on (1.0.51); null or absent: every site. API keys: every site. */
  widgetScope?: string[] | null;
}

/**
 * Whether a role can be limited to some sites (1.0.51): only those who change no settings or people. Those who can
 * (owners, admins) reach every site through webhooks, users and settings, so a limit on them would only seem one.
 */
export const scopable = (role: Role): boolean => !can(role, "config:write") && !can(role, "security:manage");

/** The sites a person with this role and stored limit works on; null: every site. */
export const sitesOf = (role: Role, stored: string[] | null | undefined): string[] | null => (scopable(role) ? (stored ?? null) : null);

/** More sites than before: every site after some, or a site not had. */
export const widensSites = (before: string[] | null, after: string[] | null): boolean =>
  before !== null && (after === null || after.some((id) => !before.includes(id)));

/** Whether `actor` may see the conversations of `widgetId` (1.0.51: a person limited to some sites sees only theirs). */
export const seesSite = (actor: Pick<Actor, "widgetScope">, widgetId: string): boolean => !actor.widgetScope || actor.widgetScope.includes(widgetId);

const SECURITY = new Set(["keys", "settings", "users", "sso", "audit-log"]);
const ANALYTICS = new Set(["insights", "usage", "overview", "capacity"]);
// The console's help (the user guide and its assistant) reads nothing of the organisation: every role.
const ANY = new Set(["me", "logout", "session", "help"]);

/**
 * Permission needed for `method path` (OpenAPI `{id}` or Hono `:id` style, with
 * or without the /v1/admin prefix). null = any signed-in actor.
 */
export function routePermission(method: string, path: string): Permission | null {
  const rel = path.replace(/^\/v1\/admin/, "");
  const segs = rel.split("/").filter(Boolean);
  const first = segs[0] ?? "";
  const read = method.toUpperCase() === "GET";
  // Alerts on a computer (1.0.55) are for those who answer requests; reading their state is for everyone.
  if (first === "me" && segs[1] === "alerts" && !read) return "conversations:reply";
  // So is the e-mail reminder (1.0.55); what a person has seen of a conversation is for those who read them.
  if (first === "me" && segs[1] === "reminders" && !read) return "conversations:reply";
  if (first === "me" && segs[1] === "reads") return "conversations:read";
  if (ANY.has(first)) return null;
  if (SECURITY.has(first)) return "security:manage";
  // Starting a topic analysis spends model tokens; it finds articles to write, like knowledge work.
  if (first === "insights" && segs[1] === "topics" && !read) return "knowledge:write";
  if (ANALYTICS.has(first)) return "analytics:read";
  if (first === "conversations") {
    if (segs[1] === "export") return "conversations:export";
    if (read) return "conversations:read";
    // Moving a request to another group (1.0.55) is part of answering it.
    if (segs[2] === "reply" || segs[2] === "draft" || segs[2] === "assign" || segs[2] === "release" || segs[2] === "resolve" || segs[2] === "transfer") return "conversations:reply";
    // Withdrawing a reply kept for a person on a channel (1.0.52) is part of replying.
    if (segs[2] === "channel") return "conversations:reply";
    return "conversations:delete";
  }
  if (first === "subjects") return read ? "conversations:read" : "conversations:delete";
  // Finding a person by their address on a channel shows addresses: for those who may reply to visitors.
  if (first === "channels" && segs[1] === "threads") return "conversations:reply";
  // Quick replies (1.0.51): read by those who read conversations, written by those who answer (the team's also need
  // config:write, checked by the route).
  if (first === "saved-replies") return read ? "conversations:read" : "conversations:reply";
  if (read) return "config:read";
  // Testing api or feed settings sends request headers (credentials) to an API: like actions, config:write.
  if (first === "sources" && (segs[1] === "test-api" || segs[1] === "test-feed")) return "config:write";
  if (first === "sources") return "knowledge:write";
  // The search glossary (1.0.55) says which words mean the same in the knowledge: for those who write it.
  if (first === "search-glossary") return "knowledge:write";
  return "config:write";
}

export const can = (role: Role, p: Permission | null): boolean => p === null || ROLE_PERMISSIONS[role].includes(p);

/**
 * Whether a role sees the whole address of a webhook, action, MCP server, AI model connection, or `api` or suggestions
 * source, which may carry a credential (a Slack or Teams webhook URL is one): those who may change it (config:write).
 * Others see only where it points (its origin). Crawled sources (websites, pages, sitemaps, llms.txt) show their whole
 * address to every role: the pages they lead to are shown to visitors as citations, so hiding it would protect nothing.
 */
export const seesWholeAddress = (role: Role): boolean => can(role, "config:write");

/** The rule above, for the API reference of the routes it applies to. */
export const WHOLE_ADDRESS_NOTE =
  "The address (`url`, `baseUrl`) is whole only for roles with `config:write`; the others get its origin, as it may hold a credential (1.0.45). Crawled sources (websites, pages, sitemaps, llms.txt) are whole for every role: their pages are cited to visitors.";

export const permissionsOf = (role: Role): Permission[] => [...ROLE_PERMISSIONS[role]];

/** Roles a given role may assign or manage. Only owners manage owners. */
export const canManageRole = (actor: Role, target: Role): boolean => actor === "owner" || (actor === "admin" && target !== "owner");

const OWNER_ONLY_TEXT: Record<OwnerAction, string> = {
  "settings.retention": "only owners can change the retention period",
  "assistants.delete": "only owners can delete an assistant (it deletes its widgets and their conversations)",
  "widgets.delete": "only owners can delete a widget (it deletes its conversations)",
  "keys.admin": "only owners can manage API keys with the admin scope (they hold every permission)",
  "sso.issuer": "only owners can change or remove the single sign-on provider (it decides who signs in as whom)",
  "sso.disable": "only owners can switch single sign-on off (people who sign in only through it would be locked out)",
  "sso.settings": "only owners can change single sign-on (a wrong client, secret or e-mail domain locks everyone out of signing in with it)",
  "settings.local-passwords": "only owners can turn passwords on or off for the organization",
  "users.sign-in-reset": "only owners can send a set-password link to an owner or admin, or reset their second factor (it would let the sender take over that account)",
};

/** Refuses an owner-only action to any other role: 403 with `reason: "owner_only"` and the action. */
export function requireOwner(role: Role, action: OwnerAction): void {
  if (role !== "owner") throw forbidden(OWNER_ONLY_TEXT[action], { role, reason: "owner_only", action });
}

/**
 * The lists that quote visitors (questions, comments) need conversations:read; figures do not. A person limited to some
 * sites (1.0.51) gets no quotes either: the lists mix every site's visitors.
 */
export const canReadQuotes = (role: Role, widgetScope?: string[] | null): boolean => can(role, "conversations:read") && !widgetScope;

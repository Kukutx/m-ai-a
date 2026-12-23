/**
 * Who may do what: the admin API's permissions (per organization) and the platform API's (the provider's operators).
 *
 * Every admin route maps to one permission, derived centrally from its method and path so that new routes are covered
 * without per-route code. Anything not listed explicitly needs `config:write` (or `security:manage` for the security
 * area), so a new endpoint is closed to read-only roles by default. Every platform route declares its platform
 * permission; one without is refused to everyone.
 *
 * Checks take the caller (the actor), never a role name (1.0.55): the caller holds a set of permissions, and some
 * callers also an allow-list of routes (support access, the platform organization's own console). A role only says
 * which set a person of an organization holds.
 */
import {
  PLATFORM_ROLE_PERMISSIONS,
  ROLE_PERMISSIONS,
  type OwnerAction,
  type Permission,
  type PlatformPermission,
  type PlatformRole,
  type Role,
} from "@m-ai-a/protocol";
import { forbidden } from "../lib/errors.js";

/**
 * Who is calling the admin API.
 * - `user`: a signed-in person of the organization (the operators too, in the platform organization's own console);
 * - `api_key`: an admin key (every permission, acts as an owner);
 * - `support`: an operator inside a customer through support access (its own allow-list of routes; never an owner).
 */
export interface Actor {
  type: "api_key" | "user" | "support";
  id: string;
  name: string | null;
  email: string | null;
  /** The role the person holds in the organization, shown as such; checks read `permissions` and `owner`. */
  role: Role;
  /** What this caller may do in the organization. */
  permissions: ReadonlySet<Permission>;
  /** Owner-only actions: an owner, or an admin key. */
  owner: boolean;
  tenantId: string;
  /** The sites (widget ids) a console user works on (1.0.51); null or absent: every site. API keys: every site. */
  widgetScope?: string[] | null;
  /** A person of the platform organization: their platform role (their own console answers only an allow-list). */
  platformRole?: PlatformRole | null;
  /** The routes this caller may call at all (`/v1/admin/...` in OpenAPI form); absent: every route its permissions allow. */
  allows?: (method: string, path: string) => boolean;
  /** Support access: the grant, its scope and the support session. */
  grantId?: string;
  supportScope?: "configuration" | "conversations" | "write";
  /** Support access whose grant the management agreement approved: its scope without what holds visitors' words. */
  supportByManagement?: boolean;
  supportSessionId?: string;
}

/** A signed-in person: their role's permissions; in the platform organization, the allow-list of its own console. */
export function personActor(
  u: { id: string; name: string | null; email: string; role: Role; tenant_id: string; widget_scope?: string[] | null; platform_role?: PlatformRole | null },
): Actor {
  if (u.platform_role) {
    // An operator in the platform organization's own console: Team (read), Audit, Settings (single sign-on), My
    // account. Its people are changed only through /v1/platform.
    const owner = u.platform_role === "platform_owner";
    return {
      type: "user", id: u.id, name: u.name, email: u.email, role: u.role, tenantId: u.tenant_id, widgetScope: null,
      permissions: new Set<Permission>(owner ? ["security:manage"] : []), owner, platformRole: u.platform_role, allows: platformOrganizationAllows,
    };
  }
  return {
    type: "user", id: u.id, name: u.name, email: u.email, role: u.role, tenantId: u.tenant_id,
    permissions: new Set(ROLE_PERMISSIONS[u.role]), owner: u.role === "owner",
    widgetScope: scopable(u.role) ? (u.widget_scope ?? null) : null,
  };
}

/** An admin key: every permission, as an owner (automation and break-glass access). */
export const keyActor = (k: { id: string; name: string | null; tenant_id: string }): Actor => ({
  type: "api_key", id: k.id, name: k.name, email: null, role: "owner", tenantId: k.tenant_id, permissions: new Set(ROLE_PERMISSIONS.owner), owner: true,
});

/**
 * The `/me` routes of the platform organization's own console, `METHOD /path` below /v1/admin: who is signed in, their
 * password, second factors and sessions (My account), and what both consoles read about them. A `/me` route that is not
 * listed is refused, including every one added later (test/platformRoutes.test.ts asks to decide on each). Not listed
 * on purpose: alerts on a computer, e-mail reminders about waiting requests, read marks on conversations and the away
 * switch, for people who answer requests (the platform organization has none).
 */
const PLATFORM_ORGANIZATION_ME: ReadonlySet<string> = new Set([
  "GET /me",
  "PUT /me/public-name",
  "GET /me/security",
  "PUT /me/password",
  "POST /me/totp",
  "POST /me/totp/confirm",
  "DELETE /me/totp",
  "POST /me/recovery-codes",
  "POST /me/passkeys/options",
  "POST /me/passkeys",
  "PATCH /me/passkeys/{id}",
  "DELETE /me/passkeys/{id}",
  "DELETE /me/sessions",
  "GET /me/whats-new",
  "POST /me/whats-new/seen",
  // The new console's banner asks on every page: 404 outside a support session.
  "GET /me/support-session",
]);

/**
 * The platform organization's own console: `/v1/admin` routes its people may call. Never widgets, assistants,
 * sources, conversations, visitors, or the `/me` routes for people who answer requests (above); never invitations or role
 * changes (only through /v1/platform).
 */
export function platformOrganizationAllows(method: string, path: string): boolean {
  const rel = path.replace(/^\/v1\/admin/, "").replace(/:(\w+)/g, "{$1}");
  const m = method.toUpperCase();
  if (rel === "/me" || rel.startsWith("/me/")) return PLATFORM_ORGANIZATION_ME.has(`${m} ${rel}`);
  if (rel === "/session" || rel.startsWith("/session/") || rel === "/logout") return true;
  if (m !== "GET") return rel === "/sso" || rel.startsWith("/sso/") || rel === "/settings";
  return rel === "/users" || rel === "/audit-log" || rel === "/sso" || rel.startsWith("/sso/") || rel === "/settings" || rel === "/settings/vendor";
}

/**
 * Whether a role can be limited to some sites (1.0.51): only those who change no settings or people. Those who can
 * (owners, admins) reach every site through webhooks, users and settings, so a limit on them would only seem one.
 */
export const scopable = (role: Role): boolean => !ROLE_PERMISSIONS[role].includes("config:write") && !ROLE_PERMISSIONS[role].includes("security:manage");

/** The sites a person with this role and stored limit works on; null: every site. */
export const sitesOf = (role: Role, stored: string[] | null | undefined): string[] | null => (scopable(role) ? (stored ?? null) : null);

/** More sites than before: every site after some, or a site not had. */
export const widensSites = (before: string[] | null, after: string[] | null): boolean =>
  before !== null && (after === null || after.some((id) => !before.includes(id)));

/** Whether `actor` may see the conversations of `widgetId` (1.0.51: a person limited to some sites sees only theirs). */
export const seesSite = (actor: Pick<Actor, "widgetScope">, widgetId: string): boolean => !actor.widgetScope || actor.widgetScope.includes(widgetId);

const SECURITY = new Set(["keys", "settings", "users", "sso", "audit-log", "support"]);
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
    // Who is available and how much each one has in hand (1.0.58): only for those who may pass a request on.
    if (segs[2] === "colleagues") return "conversations:reply";
    if (read) return "conversations:read";
    // Moving a request to another group (1.0.55) is part of answering it.
    if (segs[2] === "reply" || segs[2] === "draft" || segs[2] === "assign" || segs[2] === "release" || segs[2] === "resolve" || segs[2] === "transfer") return "conversations:reply";
    // Notes among colleagues (1.0.58) are read with the conversation and written by those who answer.
    if (segs[2] === "notes") return "conversations:reply";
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

/** Whether the caller holds `p` (null: any signed-in caller). */
export const can = (actor: Pick<Actor, "permissions">, p: Permission | null): boolean => p === null || actor.permissions.has(p);

/**
 * Whether the caller sees the whole address of a webhook, action, MCP server, AI model connection, or `api` or
 * suggestions source, which may carry a credential (a Slack or Teams webhook URL is one): those who may change it
 * (config:write), never through support access. Others see only where it points (its origin). Crawled sources
 * (websites, pages, sitemaps, llms.txt) show their whole address to every role: the pages they lead to are shown to
 * visitors as citations, so hiding it would protect nothing.
 */
export const seesWholeAddress = (actor: Pick<Actor, "permissions" | "type">): boolean => actor.type !== "support" && can(actor, "config:write");

/** The rule above, for the API reference of the routes it applies to. */
export const WHOLE_ADDRESS_NOTE =
  "The address (`url`, `baseUrl`) is whole only for roles with `config:write`; the others get its origin, as it may hold a credential (1.0.45). Crawled sources (websites, pages, sitemaps, llms.txt) are whole for every role: their pages are cited to visitors.";

export const permissionsOf = (role: Role): Permission[] => [...ROLE_PERMISSIONS[role]];

/** Whether the caller may assign or manage this role. Only owners manage owners; managing people needs security:manage. */
export const canManageRole = (actor: Pick<Actor, "permissions" | "owner" | "type">, target: Role): boolean =>
  actor.type !== "support" && (actor.owner || (can(actor, "security:manage") && target !== "owner"));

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

/** Refuses an owner-only action to any caller that is not an owner: 403 with `reason: "owner_only"` and the action. */
export function requireOwner(actor: Pick<Actor, "owner" | "role">, action: OwnerAction): void {
  if (!actor.owner) throw forbidden(OWNER_ONLY_TEXT[action], { role: actor.role, reason: "owner_only", action });
}

/**
 * The lists that quote visitors (questions, comments) need conversations:read; figures do not. A person limited to some
 * sites (1.0.51) gets no quotes either: the lists mix every site's visitors.
 */
export const canReadQuotes = (actor: Pick<Actor, "permissions" | "widgetScope">): boolean => can(actor, "conversations:read") && !actor.widgetScope;

// ---------------------------------------------------------------------------
// The platform API
// ---------------------------------------------------------------------------

/**
 * Who is calling the platform API (`c.get("operator")`):
 * - `operator`: a person of the platform organization, on their console session (bearer or cookie);
 * - `key`: a named platform key;
 * - `token`: the installation's shared PLATFORM_ADMIN_TOKEN (scripts).
 */
export interface PlatformActor {
  kind: "operator" | "key" | "token";
  /** The operator's account id, the key's id; null for the token. */
  id: string | null;
  /** As the logs name it: the operator's e-mail, the key's name, "platform token". */
  name: string;
  email: string | null;
  role: PlatformRole | null;
  permissions: ReadonlySet<PlatformPermission>;
  /** The platform organization's id (null only for the token before it exists). */
  tenantId: string | null;
  /** An operator's session: its row in console_sessions (both carriers). */
  session?: { kind: "bearer" | "cookie"; tokenHash: Buffer };
}

export const platformRolePermissions = (role: PlatformRole): ReadonlySet<PlatformPermission> => new Set(PLATFORM_ROLE_PERMISSIONS[role]);

/** Whether the platform caller holds `p`. */
export const platformCan = (actor: Pick<PlatformActor, "permissions"> | undefined, p: PlatformPermission): boolean => !!actor && actor.permissions.has(p);

/** Refuses a platform call the caller's permissions do not cover: 403 `platform_permission` with the permission. */
export function requirePlatform(actor: PlatformActor | undefined, p: PlatformPermission | undefined): void {
  if (p && platformCan(actor, p)) return;
  throw forbidden(p ? `your platform role does not allow this (needs ${p})` : "this platform route is closed", {
    reason: "platform_permission",
    permission: p ?? null,
    role: actor?.role ?? null,
  });
}

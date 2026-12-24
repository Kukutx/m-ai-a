/**
 * What a support session may call: for each scope, an allow-list of the customer's `/v1/admin` routes (method and
 * OpenAPI path), never a role. A route that is not listed is refused, including every route added later: a new route
 * reaches support sessions only when it is written here (test/supportScopes.test.ts walks the whole route table).
 *
 * - `configuration`: the reads of configuration and figures (`config:read`, `analytics:read`), knowledge content
 *   included, the lists quoting visitors withheld (the actor cannot read quotes), the people list (e-mails masked) and
 *   the audit log. Left out: the assistant's search test and preview (they answer as a visitor with chosen access
 *   groups), quality-test cases and runs (copied from visitors' words), webhook deliveries, exports and downloads, keys,
 *   single sign-on and settings, a person's own security page.
 * - `conversations`: `configuration` and the reads of `conversations:read`, the quality tests' cases and runs too.
 *   Never an export.
 * - `write`: `configuration` and a listed set of changes: assistants (not deleting one: owners only), knowledge
 *   sources, documents and verified answers, playbooks, quality tests. Approved by an owner, it reads the quality
 *   tests' cases and runs; approved by the management agreement (no owner asked), it does not: they hold visitors'
 *   words, as conversations do. Never widgets (a new or rotated identity secret
 *   opens visitors' conversations), widget access rules, webhooks, actions, MCP servers, model connections, model
 *   orders, channels, quick replies, opening hours, people, keys, settings, erasure, exports, or a test that sends
 *   credentials to an address (`/sources/test-api`, `/sources/test-feed`). Sources of type `api` and `suggestions`
 *   carry request headers: they are neither created nor changed (guard.ts reads the body and the stored type).
 * - Every scope: `GET /me`, `POST /logout` (leaves the support session), and `GET /me/support-session` (the banner).
 *   Never the customer's support routes (approving, revoking, the rule): an operator never decides on its own access.
 */
import type { SupportScope } from "@m-ai-a/protocol";

type Entry = `${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /${string}`;

/** Every scope: who is calling, signing out (= leaving), and the support session itself. */
const ALWAYS: readonly Entry[] = ["GET /me", "POST /logout", "GET /me/support-session"];

const CONFIGURATION: readonly Entry[] = [
  "GET /actions",
  "GET /actions/{id}",
  "GET /assistant-templates",
  "GET /assistants",
  "GET /assistants/{id}",
  "GET /assistants/{id}/suggestions",
  "GET /assistants/{id}/versions",
  "GET /assistants/{id}/versions/{version}",
  "GET /audit-log",
  "GET /capacity",
  "GET /channels",
  "GET /channels/adapters",
  "GET /defaults",
  "GET /evals",
  "GET /evals/{id}",
  "GET /insights",
  "GET /insights/topics",
  "GET /insights/topics/{id}",
  "GET /mcp-servers",
  "GET /mcp-servers/{id}",
  "GET /mcp-servers/{id}/tools",
  "GET /model-connections",
  "GET /model-connections/location",
  "GET /model-connections/output-markings",
  "GET /model-orders",
  "GET /models",
  "GET /operator-hours",
  "GET /overview",
  "GET /playbooks",
  "GET /playbooks/{id}",
  "GET /readiness",
  "GET /setup",
  "GET /sources",
  "GET /sources/{id}",
  "GET /sources/{id}/answers",
  "GET /sources/{id}/documents",
  // The text of a page only of sources every visitor may read (http/routes/sourcePages.ts).
  "GET /sources/{id}/documents/{docId}",
  "GET /sources/{id}/folders",
  "GET /sources/{id}/pages",
  "GET /usage",
  "GET /users",
  "GET /webhooks",
  "GET /widgets",
  "GET /widgets/{id}",
  "GET /widgets/{id}/channel",
  "GET /widgets/{id}/readiness",
  "GET /widgets/{id}/snippet",
];

const CONVERSATIONS: readonly Entry[] = [
  "GET /conversations",
  "GET /conversations/counts",
  "GET /conversations/{id}",
  "GET /conversations/{id}/attachments/{attachmentId}",
  "GET /conversations/{id}/channel",
  "GET /conversations/{id}/messages",
  "GET /conversations/{id}/runs",
  "GET /evals/{id}/cases",
  "GET /evals/{id}/runs",
  "GET /eval-runs/{id}",
  "GET /saved-replies",
  "GET /saved-replies/greeting",
  "GET /subjects/{subjectId}/memories",
];

/** Reads that hold visitors' words (quality-test cases are copied from them): never without an owner's approval. */
const VISITOR_WORDS: readonly Entry[] = ["GET /evals/{id}/cases", "GET /evals/{id}/runs", "GET /eval-runs/{id}"];

const WRITE: readonly Entry[] = [
  "POST /assistants",
  "PATCH /assistants/{id}",
  "POST /assistants/{id}/sources",
  "POST /assistants/{id}/suggestions",
  "PATCH /assistants/{id}/suggestions/{itemId}",
  "POST /assistants/{id}/versions/{version}/restore",
  "POST /sources",
  "POST /sources/check-address",
  "PATCH /sources/{id}",
  "DELETE /sources/{id}",
  "POST /sources/{id}/sync",
  "PUT /sources/{id}/answers",
  "POST /sources/{id}/answers/import",
  "POST /sources/{id}/answers/import-file",
  "DELETE /sources/{id}/answers/{answerId}",
  "PUT /sources/{id}/documents",
  "DELETE /sources/{id}/documents",
  "DELETE /sources/{id}/documents/{docId}",
  "POST /sources/{id}/files",
  "POST /sources/{id}/left-out",
  "DELETE /sources/{id}/left-out",
  "POST /playbooks",
  "PATCH /playbooks/{id}",
  "DELETE /playbooks/{id}",
  "POST /evals",
  "PATCH /evals/{id}",
  "DELETE /evals/{id}",
  "POST /evals/{id}/cases",
  "PATCH /evals/{id}/cases/{caseId}",
  "DELETE /evals/{id}/cases/{caseId}",
  "POST /evals/{id}/runs",
  "POST /eval-runs/{id}/cancel",
];

const LISTS: Record<SupportScope, ReadonlySet<string>> = {
  configuration: new Set([...ALWAYS, ...CONFIGURATION]),
  conversations: new Set([...ALWAYS, ...CONFIGURATION, ...CONVERSATIONS]),
  // Writing needs reading what is written: an owner's approval of `write` reads the quality tests' cases and runs too.
  // Conversations are not.
  write: new Set([...ALWAYS, ...CONFIGURATION, ...WRITE, ...VISITOR_WORDS]),
};

/** The same scopes approved by the management agreement: nothing that holds visitors' words. */
const withoutVisitorWords = (list: ReadonlySet<string>): ReadonlySet<string> => new Set([...list].filter((e) => !(VISITOR_WORDS as readonly string[]).includes(e)));
const BY_MANAGEMENT: Record<SupportScope, ReadonlySet<string>> = {
  configuration: withoutVisitorWords(LISTS.configuration),
  conversations: withoutVisitorWords(LISTS.conversations),
  write: withoutVisitorWords(LISTS.write),
};

const listOf = (scope: SupportScope, byManagement: boolean) => (byManagement ? BY_MANAGEMENT : LISTS)[scope];

/** The routes of a scope, as `METHOD /path` below /v1/admin (for the tests and the API reference). */
export const scopeRoutes = (scope: SupportScope, byManagement = false): readonly string[] => [...listOf(scope, byManagement)].sort();

/** `/v1/admin/widgets/:id` or `/v1/admin/widgets/{id}` → `/widgets/{id}`; null outside /v1/admin. */
function relative(path: string): string | null {
  if (!path.startsWith("/v1/admin/")) return null;
  return path.slice("/v1/admin".length).replace(/:(\w+)/g, "{$1}");
}

/**
 * Whether `scope` allows `method path`, the route's declared path (OpenAPI `{id}` or Hono `:id` style); `byManagement`:
 * the grant was approved by the management agreement.
 */
export function scopeAllows(scope: SupportScope, method: string, path: string, byManagement = false): boolean {
  const rel = relative(path);
  return rel !== null && listOf(scope, byManagement).has(`${method.toUpperCase()} ${rel}`);
}

const templates = new Map<string, RegExp>();
/** A route template as a pattern over a requested path (each `{param}` one path segment). */
function templatePattern(rel: string): RegExp {
  let re = templates.get(rel);
  if (!re) {
    re = new RegExp(`^${rel.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "[^/]+")}/?$`);
    templates.set(rel, re);
  }
  return re;
}

/**
 * Whether a requested path may be served to `scope`, from the paths of every declared admin route: at least one
 * declared route matches, and every declared route that matches (whichever the router picks) is allowed. A path no
 * declared route matches is refused. This runs before the route's own check, so a support session reaches no route that
 * is not on its list, declared through route() or not.
 */
export function requestAllowed(
  scope: SupportScope,
  method: string,
  requestPath: string,
  declared: readonly { method: string; path: string }[],
  byManagement = false,
): boolean {
  const list = listOf(scope, byManagement);
  const rel = relative(requestPath.replace(/\/+$/, "") || requestPath);
  if (rel === null) return false;
  const m = method.toUpperCase();
  let matched = false;
  for (const r of declared) {
    if (r.method.toUpperCase() !== m) continue;
    const t = relative(r.path);
    if (t === null || !templatePattern(t).test(rel)) continue;
    matched = true;
    if (!list.has(`${m} ${t}`)) return false;
  }
  return matched;
}

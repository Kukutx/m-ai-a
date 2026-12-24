import type { Context, Hono } from "hono";
import { z } from "zod";
import { ErrorCode, isStorableText, PROTOCOL_VERSION, STORABLE_TEXT_HINT, type ConfirmAction, type OwnerAction, type PlatformPermission } from "@m-ai-a/protocol";
import { can, requireOwner, requirePlatform, routePermission } from "../auth/permissions.js";
import { ApiError, badRequest, forbidden, unauthorized } from "../lib/errors.js";
import { confirmedFirst } from "./confirmFirst.js";
import type { AppEnv } from "./env.js";

/**
 * A thin route layer: each route is declared once with its zod schemas, which
 * are used both to validate requests and to generate the OpenAPI document.
 * No codegen and no framework lock-in beyond a plain Hono handler.
 */
export type Auth = "none" | "session" | "admin" | "platform";

/**
 * A call that gives or widens a way in (ADR 0008): on a console session in the browser's cookie it is refused until the
 * person confirms again (POST /v1/admin/session/confirm). Requests in Authorization are never asked, except an operator's
 * session on /v1/platform, which sends a current authenticator code in PLATFORM_CODE_HEADER.
 * - `always`: every call; route() takes the proof for this exact request before the handler, and gives it back if the
 *   call fails.
 * - `on-change`: only when the request gives or widens access (a raised role, passwords turned on or off); the handler
 *   decides under its lock and takes the proof in its transaction (`c.get("confirm")?.(action, tx)`). An operator's code
 *   is checked outside it: the handler then runs twice (confirmedFirst), so before it asks it writes only in that
 *   transaction.
 * - `in-body`: the route's own step-up (a code or the password in the body), stricter on a cookie session.
 */
export interface ConfirmMark {
  action: ConfirmAction;
  when: "always" | "on-change" | "in-body";
}

export interface RouteSpec<B extends z.ZodType | undefined, Q extends z.ZodType | undefined> {
  method: "get" | "post" | "put" | "patch" | "delete";
  /** OpenAPI-style path, e.g. `/v1/conversations/{id}`. */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  auth: Auth;
  body?: B;
  /**
   * The body may be left out, for a route that took no body before and keeps its callers: only a body sent as
   * JSON is read, and anything but a JSON object is `{}` (no body, a blank one, `null`, `[]` as PHP's
   * json_encode([]) sends, a form or text whatever it holds). A body sent as JSON that does not parse is a 400.
   */
  bodyOptional?: boolean;
  /** Media types of a non-JSON request body (read by the handler itself), for the OpenAPI document. */
  rawBody?: string[];
  query?: Q;
  response: { status: number; schema?: z.ZodType; description?: string; contentType?: string; also?: { contentType: string }[] };
  /** Error code for text no database can store in the body (default bad_request; e.g. file_binary for an imported file). */
  unstorableCode?: ErrorCode;
  /** An owner-only action: other roles get 403 `owner_only`, even with the route's permission. */
  owner?: OwnerAction;
  /**
   * Confirming again on a console session in the browser's cookie (see ConfirmMark); on a platform route, also an
   * operator's session in Authorization, with a code in PLATFORM_CODE_HEADER (http/platformAuth.ts).
   */
  confirm?: ConfirmMark;
  /** A platform route (`auth: "platform"`): the platform permission it needs. One without it is refused to everyone. */
  permission?: PlatformPermission;
}

type Infer<T> = T extends z.ZodType ? z.infer<T> : undefined;

export interface Input<B, Q> {
  body: Infer<B>;
  query: Infer<Q>;
}

const registry: RouteSpec<z.ZodType | undefined, z.ZodType | undefined>[] = [];

/** A JSON media type (`application/json`, or a `+json` one), with or without parameters. */
export const isJsonType = (type: string | null | undefined): boolean => /^application\/(?:[\w.-]+\+)?json\s*(?:;|$)/i.test(type ?? "");

/** Media types an answer is written in piece by piece, as long as it lasts. */
const STREAMED = new Set(["text/event-stream", "application/x-ndjson"]);

/**
 * For the pattern of a GET route as Hono knows it (`/v1/runs/:id/events`): the methods its path takes (`GET`, as an `Allow`
 * header lists them) when the route declares a streamed answer, else null.
 */
export function streamedRoute(pattern: string | undefined): string | null {
  const spec = registry.find((r) => r.method === "get" && honoPath(r.path) === pattern);
  if (!spec || !STREAMED.has(spec.response.contentType ?? "")) return null;
  return registry.filter((r) => r.path === spec.path).map((r) => r.method.toUpperCase()).join(", ");
}

/** A declared path in Hono's own notation: `{id}` is `:id`. */
const honoPath = (path: string): string => path.replace(/\{(\w+)\}/g, ":$1");

/** Every route declared with route(), for the tests that walk them. */
export const routeRegistry = (): readonly RouteSpec<z.ZodType | undefined, z.ZodType | undefined>[] => registry;

export function route<B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined>(
  app: Hono<AppEnv>,
  spec: RouteSpec<B, Q>,
  handler: (c: Context<AppEnv>, input: Input<B, Q>) => Promise<Response> | Response,
): void {
  if (!registry.some((r) => r.method === spec.method && r.path === spec.path)) registry.push(spec);
  const permission = spec.auth === "admin" ? routePermission(spec.method, spec.path) : null;
  app.on(spec.method.toUpperCase(), honoPath(spec.path), async (c) => {
    if (spec.auth === "admin") {
      const actor = c.get("actor");
      // A caller with an allow-list (support access, the platform organization's own console) reaches nothing else.
      if (actor?.allows && !actor.allows(spec.method, spec.path)) {
        throw actor.type === "support"
          ? forbidden("support access does not reach this", { reason: "support_scope" })
          : forbidden("the platform organization's console does not reach this: use the platform API", { reason: "platform_route" });
      }
      if (!actor || !can(actor, permission)) {
        throw forbidden(`your role (${actor?.role ?? "none"}) does not allow this (needs ${permission})`, { permission, role: actor?.role ?? null });
      }
      if (spec.owner) requireOwner(actor, spec.owner);
    }
    if (spec.auth === "platform") requirePlatform(c.get("operator"), spec.permission);
    // Fail closed if a session route was mounted without the session middleware.
    if (spec.auth === "session" && !c.get("session")) throw unauthorized();
    // A marked call on a session in the cookie: its proof binds the request's JSON body (http/consoleSession.ts), so the
    // body is JSON or nothing. One in another type would be parsed below all the same, without its proof binding it.
    if (spec.confirm && c.get("cookieSession") && !isJsonType(c.req.header("content-type")) && (await c.req.text()) !== "") {
      throw new ApiError(ErrorCode.BadRequest, "send the request as JSON (content-type: application/json)", { reason: "json_required" }, undefined, 415);
    }
    let body: unknown = undefined;
    let query: unknown = undefined;
    // Text no database can store (NUL, unpaired surrogates) is refused wherever it comes from.
    for (const [name, value] of Object.entries(c.req.param() as Record<string, string>)) unstorable(value, name, "path");
    if (spec.body) {
      if (spec.bodyOptional) {
        // Only what the route reads is checked: the fields it does not know are dropped first.
        body = parseOr400(spec.body, await optionalBody(c), "body");
        unstorable(body, "", "body", 0, spec.unstorableCode);
      } else {
        let raw: unknown;
        try {
          raw = await c.req.json();
        } catch {
          throw badRequest("request body must be valid JSON");
        }
        unstorable(raw, "", "body", 0, spec.unstorableCode);
        body = parseOr400(spec.body, raw, "body");
      }
    }
    if (spec.query) {
      const q = c.req.query();
      unstorable(q, "", "query");
      query = parseOr400(spec.query, q, "query");
    }
    const input = { body, query } as Input<B, Q>;
    // A call marked `always`, on a session in the cookie: this request's proof, given back if the call fails.
    const giveBack = spec.confirm?.when === "always" ? await c.get("confirm")?.(spec.confirm.action) : null;
    if (!giveBack) return sandboxed(await (spec.confirm?.when === "on-change" ? confirmedFirst(c, async () => handler(c, input)) : handler(c, input)));
    let res: Response;
    try {
      res = await handler(c, input);
    } catch (err) {
      await giveBack();
      throw err;
    }
    if (res.status >= 400) await giveBack();
    return sandboxed(res);
  });
}

/** The page rule of an answer that is not JSON. */
export const SANDBOX_CSP = "default-src 'none'; sandbox";

/**
 * An answer that is not JSON (a download, an image, a stream, text) carries bytes somebody else may have chosen: it
 * never runs as a page or a script on the console's origin (ADR 0008). With `nosniff`, set for every answer.
 */
function sandboxed(res: Response): Response {
  const type = res.headers.get("content-type");
  if (!type || isJsonType(type)) return res;
  try {
    res.headers.set("content-security-policy", SANDBOX_CSP);
    return res;
  } catch {
    // Headers that cannot change (a fetched or redirect answer): the same answer with the rule.
    const copy = new Response(res.body, res);
    copy.headers.set("content-security-policy", SANDBOX_CSP);
    return copy;
  }
}

/**
 * The body of a `bodyOptional` route: read only when it is sent as JSON (`application/json` or a `+json` type),
 * and then a JSON object; anything else is `{}`, whatever it holds (a form, text, JSON that does not parse), as
 * these routes took any body before they read one.
 */
async function optionalBody(c: Context<AppEnv>): Promise<unknown> {
  if (!isJsonType(c.req.header("content-type"))) return {};
  let value: unknown;
  try {
    value = JSON.parse(await c.req.text());
  } catch {
    return {};
  }
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function parseOr400(schema: z.ZodType, value: unknown, where: string): unknown {
  const r = schema.safeParse(value);
  if (!r.success) throw badRequest(`invalid ${where}`, r.error.issues.map(issueDetail));
  return r.data;
}

/**
 * One validation problem for clients: `path` and `message` (for people), the zod issue `code`,
 * its limits and kind when they apply, and a stable `reason` for refinements that have one.
 */
export function issueDetail(i: z.core.$ZodIssue): Record<string, unknown> {
  const x = i as unknown as Record<string, unknown> & { params?: { reason?: unknown }; issues?: { message?: string; params?: { reason?: unknown } }[] };
  const out: Record<string, unknown> = { path: i.path.join("."), message: i.message, code: i.code };
  // A refused key of a map (a language code): the key's own message and reason.
  if (i.code === "invalid_key" && x.issues?.length) {
    const own = x.issues.find((n) => typeof n.params?.reason === "string") ?? x.issues[0]!;
    if (own.message) out.message = own.message;
    if (typeof own.params?.reason === "string") out.reason = own.params.reason;
  }
  for (const k of ["maximum", "minimum", "inclusive", "origin", "format"]) {
    if (x[k] !== undefined) out[k] = typeof x[k] === "bigint" ? Number(x[k]) : x[k];
  }
  if (typeof x.params?.reason === "string") out.reason = x.params.reason;
  return out;
}

/** Throws 400 when any string in `value` (keys included) cannot be stored as text. */
function unstorable(value: unknown, path: string, where: string, depth = 0, code: ErrorCode = ErrorCode.BadRequest): void {
  const refuse = (at: string) => new ApiError(code, `invalid ${where}`, [{ path: at, message: STORABLE_TEXT_HINT, code: "custom", reason: "text_unstorable" }]);
  if (typeof value === "string") {
    if (!isStorableText(value)) throw refuse(path);
    return;
  }
  if (!value || typeof value !== "object" || depth > 64) return;
  for (const [k, v] of Object.entries(value)) {
    const at = path ? `${path}.${k}` : k;
    if (!isStorableText(k)) throw refuse(at);
    unstorable(v, at, where, depth + 1, code);
  }
}

/** Who is calling, as version history and audit notes name them. */
export function actorName(c: Context<AppEnv>): string | null {
  const a = c.get("actor");
  return a ? (a.name ?? a.email ?? a.id) : null;
}

/** Path parameter helper that never returns undefined. */
export const param = (c: Context<AppEnv>, name: string): string => c.req.param(name) ?? "";

/** The revision check of an edit route, for its description (1.0.52). */
export const REVISION_CHECK =
  "Send `revision` as it was read: when someone saved meanwhile, 409 `conflict` with `details.reason: changed` and the current `details.revision`, " +
  "checked under the lock the save holds, and nothing is saved. Without `revision` the save goes ahead as before. The answer carries the new `revision` " +
  "(docs/api.md, Concurrent edits).";

export function openApiDocument(baseUrl: string, version: string): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  const toSchema = (s: z.ZodType, io: "input" | "output") =>
    z.toJSONSchema(s, { io, unrepresentable: "any", target: "openapi-3.0" }) as Record<string, unknown>;

  for (const r of registry) {
    const params = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => ({
      name: m[1],
      in: "path",
      required: true,
      schema: { type: "string" },
    }));
    if (r.query) {
      const qs = toSchema(r.query, "input") as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, schema] of Object.entries(qs.properties ?? {})) {
        params.push({ name, in: "query", required: qs.required?.includes(name) ?? false, schema } as never);
      }
    }
    const op: Record<string, unknown> = {
      tags: [r.tag],
      summary: r.summary,
      ...(r.description || r.auth === "admin" || r.auth === "platform"
        ? { description: [r.description, r.auth === "admin" ? requiredPermissionText(r.method, r.path, r.owner) : null, r.auth === "platform" ? platformPermissionText(r.permission) : null, r.confirm ? confirmText(r.confirm, r.auth) : null].filter(Boolean).join("\n\n") }
        : {}),
      ...(r.auth === "admin" ? { "x-permission": routePermission(r.method, r.path) } : r.auth === "platform" ? { "x-platform-permission": r.permission ?? null } : {}),
      ...(r.owner ? { "x-owner-only": true } : {}),
      ...(r.confirm ? { "x-confirm": r.confirm } : {}),
      operationId: `${r.method}${r.path.replace(/\/v1/, "").replace(/[{}]/g, "").replace(/[/-](\w)/g, (_, ch: string) => ch.toUpperCase())}`,
      parameters: params,
      security: r.auth === "none" ? [] : [{ [{ admin: "adminKey", platform: "platformToken", session: "sessionToken" }[r.auth]]: [] }],
      responses: {
        [String(r.response.status)]: {
          description: r.response.description ?? "OK",
          ...(r.response.schema
            ? {
                content: {
                  [r.response.contentType ?? "application/json"]: { schema: toSchema(r.response.schema, "output") },
                  // Other formats of the same answer (a CSV of a JSON report), as text.
                  ...Object.fromEntries((r.response.also ?? []).map((a) => [a.contentType, { schema: { type: "string" } }])),
                },
              }
            : r.response.contentType?.startsWith("image/")
              ? { content: { [r.response.contentType]: { schema: { type: "string", format: "binary" } } } }
              : {}),
        },
        default: {
          description: "Error",
          content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
        },
      },
    };
    if (r.body) op.requestBody = { required: !r.bodyOptional, content: { "application/json": { schema: toSchema(r.body, "input") } } };
    else if (r.rawBody) op.requestBody = { required: true, content: Object.fromEntries(r.rawBody.map((t) => [t, { schema: { type: "string", format: "binary" } }])) };
    (paths[r.path] ??= {})[r.method] = op;
  }

  return {
    openapi: "3.0.3",
    info: {
      title: "m-ai-a API",
      version,
      description:
        `Protocol version ${PROTOCOL_VERSION}. Public chat endpoints authenticate with a short-lived session token ` +
        "from POST /v1/sessions. Admin endpoints use a tenant admin key. Run events stream as Server-Sent Events.",
      license: { name: "Apache-2.0" },
    },
    servers: [{ url: baseUrl }],
    paths,
    components: {
      securitySchemes: {
        sessionToken: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        adminKey: { type: "http", scheme: "bearer", description: "Tenant admin key (ga_admin_..., every permission) or console session token (ga_cs_..., the user's role decides)" },
        platformToken: {
          type: "http",
          scheme: "bearer",
          description:
            "An operator's console session (ga_cs_..., a person of the platform organization with a second factor), a platform key (ga_platform_...) " +
            "or the installation's PLATFORM_ADMIN_TOKEN (scripts). The platform API exists only when it is on (PLATFORM_API).",
        },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                requestId: { type: "string" },
                details: {},
              },
            },
          },
        },
      },
    },
  };
}

function confirmText(m: ConfirmMark, auth: Auth): string {
  const when = m.when === "always" ? "" : m.when === "on-change" ? " when it gives or widens access" : " with the proof in the body (a code when the person has an authenticator app)";
  const cookie = `On a console session in the browser's cookie, confirm again first${when}: \`403 confirm_required\` (action \`${m.action}\`), then POST /v1/admin/session/confirm.`;
  return auth === "platform" ? `${cookie} An operator's session in Authorization sends a current code of their authenticator app in \`x-m-ai-a-code\`.` : cookie;
}

function platformPermissionText(p: PlatformPermission | undefined): string {
  return p ? `Requires the \`${p}\` platform permission.` : "Closed: no platform permission opens it.";
}

function requiredPermissionText(method: string, path: string, owner?: OwnerAction): string {
  const p = routePermission(method, path);
  if (owner) return `Owners only: requires the \`${p}\` permission and the owner role (others get \`owner_only\`).`;
  return p ? `Requires the \`${p}\` permission.` : "Any signed-in caller.";
}

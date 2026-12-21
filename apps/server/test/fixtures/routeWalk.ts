/**
 * Every route of the server, read from the app's own registry (`routeRegistry()` in http/define.ts) and from the
 * handlers Hono holds outside it, so a test that walks them never misses one added later. Shared by the tests that
 * go over every route (tenant isolation, the platform routes, …): call createApp() first, which declares them.
 *
 * For each route: its path parameters with the collection they name (`/sources/{id}/documents/{docId}`: `id` of
 * `sources`, `docId` of `documents`), the id-like fields of its query and body (by name, with where they sit), and a
 * small valid body or query generated from its zod schema.
 */
import type { Hono } from "hono";
import { z } from "zod";
import { routeRegistry, type RouteSpec } from "../../src/http/define.js";
import type { AppEnv } from "../../src/http/env.js";

export type Spec = RouteSpec<z.ZodType | undefined, z.ZodType | undefined>;

export interface PathParam {
  name: string;
  /** The path segment just before it: the collection the id belongs to (`sources`, `documents`, `channels`). */
  of: string;
}

/** An id-like field (`id`, `…Id`, `…Ids`) of a query or a body, and where it sits (`["items", "*", "id"]`). */
export interface IdField {
  name: string;
  at: string[];
  /** A list of ids (`sourceIds`) rather than one. */
  many: boolean;
}

export interface WalkedRoute {
  method: Spec["method"];
  path: string;
  auth: Spec["auth"];
  /** `GET /v1/admin/sources/{id}`. */
  key: string;
  params: PathParam[];
  queryIds: IdField[];
  bodyIds: IdField[];
  spec: Spec;
}

/** Names that hold the id of something: `id`, `widgetId`, `sourceIds`. */
export const ID_NAME = /^(?:id|ids|[a-z][A-Za-z0-9]*(?:Id|Ids))$/;

export const routeKey = (r: { method: string; path: string }): string => `${r.method.toUpperCase()} ${r.path}`;

/** The routes declared with route(), with their ids; `filter` keeps some (by default all). */
export function walkRoutes(filter: (r: Spec) => boolean = () => true): WalkedRoute[] {
  return routeRegistry()
    .filter(filter)
    .map((spec) => ({
      method: spec.method,
      path: spec.path,
      auth: spec.auth,
      key: routeKey(spec),
      params: pathParams(spec.path),
      queryIds: spec.query ? idFields(inputSchema(spec.query)) : [],
      bodyIds: spec.body ? idFields(inputSchema(spec.body)) : [],
      spec,
    }));
}

/** The handlers Hono holds that were not declared with route() (redirects, files, /mcp), as `GET /admin/*`. */
export function outsideRoutes(app: Hono<AppEnv>): string[] {
  const declared = new Set(routeRegistry().map((r) => `${r.method.toUpperCase()} ${r.path.replace(/\{(\w+)\}/g, ":$1")}`));
  return [...new Set(app.routes.filter((r) => r.method !== "ALL" && !declared.has(`${r.method} ${r.path}`)).map((r) => `${r.method} ${r.path}`))];
}

/** The path parameters of an OpenAPI-style path, each with the segment before it. */
export function pathParams(path: string): PathParam[] {
  const parts = path.split("/");
  const out: PathParam[] = [];
  parts.forEach((p, i) => {
    const m = /^\{(\w+)\}$/.exec(p);
    if (m) out.push({ name: m[1]!, of: parts[i - 1] ?? "" });
  });
  return out;
}

/** The path with its parameters filled in (each value encoded). */
export function fillPath(path: string, values: Record<string, string>): string {
  return path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = values[name];
    if (v === undefined) throw new Error(`no value for {${name}} in ${path}`);
    return encodeURIComponent(v);
  });
}

type Json = Record<string, unknown>;

export const inputSchema = (schema: z.ZodType): Json => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Json;

/** The id-like fields of a JSON schema, with their place (array items as `*`), at any depth. */
export function idFields(schema: Json): IdField[] {
  const out: IdField[] = [];
  const seen = new Set<string>();
  const defs = (schema.$defs ?? schema.definitions ?? {}) as Record<string, Json>;
  const walk = (node: unknown, at: string[], depth: number) => {
    if (!node || typeof node !== "object" || depth > 8) return;
    const n = resolve(node as Json, defs);
    for (const alt of [...((n.anyOf as Json[]) ?? []), ...((n.oneOf as Json[]) ?? []), ...((n.allOf as Json[]) ?? [])]) walk(alt, at, depth + 1);
    if (n.items && typeof n.items === "object") walk(n.items, [...at, "*"], depth + 1);
    for (const [k, v] of Object.entries((n.properties as Record<string, Json>) ?? {})) {
      if (ID_NAME.test(k)) {
        const place = [...at, k].join(".");
        if (!seen.has(place)) {
          seen.add(place);
          const r = resolve(v, defs);
          const many = r.type === "array" || [...((r.anyOf as Json[]) ?? [])].some((x) => resolve(x, defs).type === "array");
          out.push({ name: k, at: [...at, k], many });
        }
      }
      walk(v, [...at, k], depth + 1);
    }
  };
  walk(schema, [], 0);
  return out;
}

function resolve(node: Json, defs: Record<string, Json>): Json {
  const ref = node.$ref;
  if (typeof ref === "string") {
    const name = ref.split("/").pop()!;
    return defs[name] ?? node;
  }
  return node;
}

/**
 * A small value the schema accepts: each required field with its first allowed value, the shortest text, the lowest
 * number. Null when none is found this way (the caller gives one by hand).
 */
export function sampleFor(schema: z.ZodType): unknown {
  const json = inputSchema(schema);
  const defs = (json.$defs ?? {}) as Record<string, Json>;
  const value = sample(json, defs, 0);
  return schema.safeParse(value).success ? value : null;
}

function sample(node: Json, defs: Record<string, Json>, depth: number): unknown {
  const n = resolve(node, defs);
  if (depth > 10) return null;
  if ("const" in n) return n.const;
  if (Array.isArray(n.enum)) return n.enum[0];
  if ("default" in n && n.default !== undefined) return n.default;
  const alts = (n.anyOf ?? n.oneOf) as Json[] | undefined;
  if (alts?.length) return sample(alts.find((a) => resolve(a, defs).type !== "null") ?? alts[0]!, defs, depth + 1);
  if (Array.isArray(n.allOf) && n.allOf.length) return Object.assign({}, ...n.allOf.map((x) => sample(x as Json, defs, depth + 1) as object));
  const type = Array.isArray(n.type) ? (n.type as string[]).find((t) => t !== "null") : (n.type as string | undefined);
  switch (type) {
    case "string": {
      if (n.format === "email") return "someone@example.com";
      if (n.format === "uri" || n.format === "url") return "https://example.com/";
      if (n.format === "date-time") return "2026-01-01T00:00:00.000Z";
      if (n.format === "date") return "2026-01-01";
      const min = typeof n.minLength === "number" ? n.minLength : 1;
      return "x".repeat(Math.max(1, min));
    }
    case "integer":
    case "number": {
      if (typeof n.minimum === "number") return n.minimum;
      if (typeof n.exclusiveMinimum === "number") return n.exclusiveMinimum + 1;
      return 1;
    }
    case "boolean":
      return false;
    case "array": {
      const min = typeof n.minItems === "number" ? n.minItems : 0;
      return Array.from({ length: min }, () => sample((n.items as Json) ?? {}, defs, depth + 1));
    }
    case "object": {
      const out: Record<string, unknown> = {};
      const props = (n.properties as Record<string, Json>) ?? {};
      for (const k of (n.required as string[]) ?? []) out[k] = sample(props[k] ?? {}, defs, depth + 1);
      return out;
    }
    default:
      return null;
  }
}

/** `value` with `field` set to `ids` (one id or a list), making the objects and one-item lists on the way. */
export function withIds(value: unknown, field: IdField, ids: string[]): unknown {
  const put = (node: unknown, at: string[]): unknown => {
    if (!at.length) return field.many ? ids : ids[0];
    const [head, ...rest] = at;
    if (head === "*") {
      const list = Array.isArray(node) && node.length ? node : [{}];
      return list.map((x) => put(x, rest));
    }
    const obj = node && typeof node === "object" && !Array.isArray(node) ? { ...(node as Record<string, unknown>) } : {};
    obj[head!] = put(obj[head!], rest);
    return obj;
  };
  return put(value, field.at);
}

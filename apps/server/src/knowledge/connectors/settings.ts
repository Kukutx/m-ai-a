/**
 * A kind's settings (`config`) as the server handles them whatever the kind: checked against its schema, with the
 * 400 naming each field under `config`; their JSON Schema for the consoles; and their write-only parts (credentials,
 * `.meta({ writeOnly: true })` in the schema), which are never kept in the audit log and need not be sent again on a
 * change.
 */
import { z } from "zod";
import { issueDetail } from "../../http/define.js";
import { badRequest } from "../../lib/errors.js";
import type { SourceConnector } from "./connector.js";

type JsonSchema = Record<string, unknown>;
const schemas = new WeakMap<SourceConnector, JsonSchema>();

/** The JSON Schema of a kind's settings, as clients send them (null when it has none). */
export function settingsJsonSchema(kind: SourceConnector): JsonSchema | null {
  if (!kind.config) return null;
  let s = schemas.get(kind);
  if (!s) schemas.set(kind, (s = z.toJSONSchema(kind.config.schema, { io: "input", unrepresentable: "any" }) as JsonSchema));
  return s;
}

/**
 * Where a JSON Schema has write-only values: each a path of property names, `*` for every item of a list or value of
 * a map. A write-only value is opaque as a whole: nothing under it is looked into.
 */
export function writeOnlyPaths(schema: unknown, at: string[] = []): string[][] {
  if (!schema || typeof schema !== "object") return [];
  const s = schema as JsonSchema;
  if (s.writeOnly === true) return [at];
  const out: string[][] = [];
  for (const [k, v] of Object.entries((s.properties as JsonSchema | undefined) ?? {})) out.push(...writeOnlyPaths(v, [...at, k]));
  if (s.items) out.push(...writeOnlyPaths(s.items, [...at, "*"]));
  if (s.additionalProperties && typeof s.additionalProperties === "object") out.push(...writeOnlyPaths(s.additionalProperties, [...at, "*"]));
  for (const key of ["anyOf", "oneOf", "allOf"]) for (const v of (s[key] as unknown[] | undefined) ?? []) out.push(...writeOnlyPaths(v, at));
  return out;
}

const REDACTED = "[redacted]";

/** A write-only value hidden: every value in it replaced, the names of a map's entries (a header's) kept. */
const redacted = (value: unknown, depth = 0): unknown => {
  if (value === null || value === undefined || value === "") return value;
  if (typeof value !== "object" || depth >= 4) return REDACTED;
  if (Array.isArray(value)) return value.map((v) => redacted(v, depth + 1));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, redacted(v, depth + 1)]));
};

/** A copy of settings sent for a kind, its write-only values hidden (what the audit log keeps of them). */
export function hideWriteOnly(kind: SourceConnector, config: unknown): unknown {
  const paths = writeOnlyPaths(settingsJsonSchema(kind));
  if (!paths.length || !config || typeof config !== "object") return config;
  const hide = (value: unknown, path: string[]): unknown => {
    if (value === null || value === undefined || value === "") return value;
    if (!path.length) return redacted(value);
    if (typeof value !== "object") return value;
    const [head, ...rest] = path;
    if (Array.isArray(value)) return head === "*" ? value.map((v) => hide(v, rest)) : value;
    const o = value as Record<string, unknown>;
    if (head === "*") return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, hide(v, rest)]));
    return Object.hasOwn(o, head!) ? { ...o, [head!]: hide(o[head!], rest) } : o;
  };
  return paths.reduce<unknown>((v, p) => hide(v, p), config);
}

/** The schema's own metadata (`.meta()`), on it or on what an optional, default or nullable wraps. */
const isWriteOnly = (s: z.ZodType): boolean => {
  for (let t: unknown = s; t; t = (t as { unwrap?: () => unknown }).unwrap?.()) {
    if (z.globalRegistry.get(t as z.ZodType)?.writeOnly === true) return true;
    if (!(t instanceof z.ZodOptional || t instanceof z.ZodDefault || t instanceof z.ZodNullable)) break;
  }
  return false;
};

/**
 * The schema of a change of settings: write-only fields may be left out (the stored ones stay, as the kind's `store`
 * decides), also inside groups; everything else is checked as on creation, refinements included.
 */
export function changeSchema(schema: z.ZodType): z.ZodType {
  if (!(schema instanceof z.ZodObject)) return schema;
  const shape: Record<string, z.ZodType> = {};
  for (const [k, f] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
    if (isWriteOnly(f)) {
      shape[k] = f.optional();
      continue;
    }
    // A group, optional or not: its own write-only fields.
    const group = f instanceof z.ZodOptional ? f.unwrap() : f;
    if (!(group instanceof z.ZodObject)) continue;
    const changed = changeSchema(group);
    if (changed !== group) shape[k] = f instanceof z.ZodOptional ? changed.optional() : changed;
  }
  return Object.keys(shape).length ? schema.safeExtend(shape) : schema;
}

/**
 * The settings sent for a kind, checked against its schema (on a change, without its write-only fields required):
 * a 400 names each field under `config`, as the protocol named them.
 */
export function checkSettings(kind: SourceConnector, config: Record<string, unknown>, change = false): unknown {
  const schema = change ? changeSchema(kind.config!.schema) : kind.config!.schema;
  const r = schema.safeParse(config);
  if (!r.success) throw badRequest("invalid body", r.error.issues.map((i) => issueDetail({ ...i, path: ["config", ...i.path] })));
  return r.data;
}

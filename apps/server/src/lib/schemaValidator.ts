/**
 * A tool's JSON Schema read whole, and values checked against it: the only file that knows the validator. What the server
 * reads is `READABLE` below (docs/tools.md, "JSON Schema"); a schema with anything else that limits is not read, so that
 * no limit is passed over. No code is made from a schema and nothing is fetched. The contract is the official test suite
 * (test/schemaSuite.test.ts). How long all this may take: lib/jsonSchema.ts.
 */
import { dereference, format as FORMATS, validate, type OutputUnit, type Schema } from "@cfworker/json-schema";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** A problem of an argument, with the codes and limits of zod's, which the API documents. */
export interface ArgumentIssue {
  code: string;
  path: string[];
  message: string;
  origin?: string;
  minimum?: number;
  maximum?: number;
  inclusive?: boolean;
  format?: string;
  expected?: unknown;
  keys?: string[];
}

// ------------------------------------------------------------------------------------------------------------- formats

/** Checked by zod: the standard leaves some of these wider (then both must pass, see `plain`), and does not know the others. */
const ZOD_FORMATS =
  "email uri uuid guid date-time date time duration hostname ipv4 ipv6 mac cidr cidr-v6 base64 base64url e164 credit_card iban jwt emoji nanoid cuid cuid2 ulid xid ksuid";
const NARROW = "narrow ";
for (const name of ZOD_FORMATS.split(" ")) {
  const known = z.fromJSONSchema({ type: "string", format: name });
  const passes = (s: string) => known.safeParse(s).success;
  FORMATS[FORMATS[name] ? NARROW + name : name] = passes;
}
// The validator's own `url` refuses addresses inside a company's network.
FORMATS.url = FORMATS.uri!;
FORMATS[`${NARROW}url`] = FORMATS[`${NARROW}uri`]!;
FORMATS[`${NARROW}uri-reference`] = (s) => !/^[^/?#]*:/.test(s) || FORMATS[`${NARROW}uri`]!(s);

// ------------------------------------------------------------------------------------------------------------ keywords

const any = { $ref: "#" };
const names = { type: "array", items: { type: "string" } };
const byName = { type: "object", additionalProperties: any };
const each = (keywords: string, schema: unknown): Json => Object.fromEntries(keywords.split(" ").map((k) => [k, schema]));
/**
 * The JSON Schema this server reads, as a schema of schemas: 2020-12, and from the drafts before it `definitions`,
 * `dependencies` and `items` as a list. The validator itself passes over a limit of another shape.
 */
const READABLE = {
  type: ["object", "boolean"],
  $defs: { type: { enum: ["string", "number", "integer", "boolean", "object", "array", "null"] } },
  properties: {
    type: { anyOf: [{ $ref: "#/$defs/type" }, { type: "array", items: { $ref: "#/$defs/type" } }] },
    enum: { type: "array" },
    required: names,
    pattern: { type: "string", format: "regex" },
    patternProperties: { ...byName, propertyNames: { format: "regex" } },
    uniqueItems: { type: "boolean" },
    multipleOf: { type: "number", exclusiveMinimum: 0 },
    items: { anyOf: [any, { type: "array", items: any }] },
    dependentRequired: { type: "object", additionalProperties: names },
    dependencies: { type: "object", additionalProperties: { anyOf: [any, names] } },
    $id: { type: "string", pattern: "^[^#]*(#([A-Za-z_][A-Za-z0-9._-]*)?)?$" },
    $anchor: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9._-]*$" },
    ...each("$ref format", { type: "string" }),
    ...each("minimum maximum exclusiveMinimum exclusiveMaximum", { type: "number" }),
    ...each("minLength maxLength minItems maxItems minContains maxContains minProperties maxProperties", { type: "integer", minimum: 0 }),
    ...each("allOf anyOf oneOf prefixItems", { type: "array", items: any }),
    ...each("$defs definitions properties dependentSchemas", byName),
    ...each("additionalItems additionalProperties contains else if not propertyNames then unevaluatedItems unevaluatedProperties", any),
    // Known to one of the drafts, not to the validator.
    ...each("$dynamicRef $recursiveRef disallow divisibleBy extends", false),
  },
} as unknown as Schema;
const READABLE_PLACES = dereference(READABLE);

// ------------------------------------------------------------------------------------------------------------- reading

/** What stands in brackets, one sign or two with a dash between them. */
const SIGN = String.raw`\\(?:x[\dA-Fa-f]{2}|u[\dA-Fa-f]{4}|c[A-Za-z]|[^])|[^]`;
const PAIR = new RegExp(`(${SIGN})(?:-(${SIGN}))?`, "g");
/** Meant otherwise with the `u` flag than without it. */
const OTHER_WITH_U = /(?<!\\)(?:\\\\)*\\(?:[pP]|u\{)/;
/**
 * A pattern for the `u` flag, which the validator reads all patterns with. One that is good only without it (`\-`,
 * `[\w-.]`, a bare brace) is written so that it matches the same; as it is when that cannot be done, and then not read.
 */
export function unicodePattern(p: string): string {
  if (FORMATS.regex!(p) || OTHER_WITH_U.test(p)) return p;
  // An escape of a sign that needs none.
  const bare = (s: string, needed: RegExp) => (/^\\[^A-Za-z0-9\ud800-\udfff]$/.test(s) && !needed.test(s[1]!) ? s[1]! : s);
  // In brackets: two signs with a dash between them are a range, and with a kind (`\w`) on either side three signs.
  const atom = (s: string) => (s === "-" ? "\\-" : bare(s, /[\^$\\.*+?()[\]{}|/-]/));
  const kind = (s: string) => /^\\[dDsSwW]$/.test(s);
  const inSet = (s: string) => s.replace(PAIR, (_, from: string, to?: string) => atom(from) + (to === undefined ? "" : `${kind(from) || kind(to) ? "\\" : ""}-${atom(to)}`));
  return p.replace(/\[(\^?)((?:\\[^]|[^\]\\])*)\]|\{\d+(?:,\d*)?\}|\\[^]|[{}\]]/g, (m, not: string, set?: string) =>
    set !== undefined ? `[${not}${inSet(set)}]` : m[0] === "\\" ? bare(m, /[\^$\\.*+?()[\]{}|/]/) : m.length === 1 ? `\\${m}` : m,
  );
}

/**
 * One schema in the form the validator reads, changed in place. `narrow`: where this server asks more than the standard,
 * that instead. A value must pass both readings: under a `not` the narrower limit is the wider one.
 */
function plain(s: Json, narrow: boolean): void {
  // `id` is no keyword since draft-06, but the validator takes it for `$id`; the other is a note of its own.
  if (typeof s.id === "string") delete s.id;
  Reflect.deleteProperty(s, "__absolute_ref__");
  // The validator would find the names every object has among its formats.
  if (typeof s.format === "string" && !Object.hasOwn(FORMATS, s.format)) delete s.format;
  if (narrow && Object.hasOwn(FORMATS, `${NARROW}${s.format}`)) s.format = `${NARROW}${s.format}`;
  // In draft-04 these say that the limit itself is out.
  for (const [out, limit] of [["exclusiveMinimum", "minimum"], ["exclusiveMaximum", "maximum"]] as const) {
    if (typeof s[out] !== "boolean") continue;
    const is = s[out] && s[limit] !== undefined;
    if (is) [s[out], s[limit]] = [s[limit], undefined];
    else delete s[out];
  }
  // Beyond these a number is no longer the one that was written.
  const types = [s.type].flat();
  if (narrow && types.includes("integer") && !types.includes("number")) {
    if (typeof (s.minimum ?? 0) === "number") s.minimum = Math.max(Number(s.minimum ?? -Infinity), Number.MIN_SAFE_INTEGER);
    if (typeof (s.maximum ?? 0) === "number") s.maximum = Math.min(Number(s.maximum ?? Infinity), Number.MAX_SAFE_INTEGER);
  }
  if (typeof s.pattern === "string") s.pattern = unicodePattern(s.pattern);
  if (isObject(s.patternProperties)) {
    // Two may be written the same now: the limits of both count.
    const all = new Map<string, unknown[]>();
    for (const [p, x] of Object.entries(s.patternProperties)) all.set(unicodePattern(p), [...(all.get(unicodePattern(p)) ?? []), x]);
    s.patternProperties = Object.fromEntries([...all].map(([p, xs]) => [p, xs.length > 1 ? { allOf: xs } : xs[0]]));
  }
}

/** The schema's first keyword that is not read, as a place in the schema (`properties.code.pattern`). */
export interface Unread {
  unread: string;
}
/** The first problems of a value (`most` of them), or null when it is valid. Throws when the check has no end. */
export type Check = (value: unknown, most: number) => ArgumentIssue[] | null;

/** Reads a schema once. */
export function readSchema(schema: Json): Check | Unread {
  try {
    const r = readWhole(schema);
    return typeof r === "function" ? r : { unread: r.unread.slice(0, 200) };
  } catch (err) {
    // Too deep to go through; or an address that is none, or stands for two places.
    return { unread: err instanceof RangeError ? "depth" : "$id, $ref" };
  }
}
/** Where a schema is not in the shape of READABLE: the deepest of the places at fault, below `at`. */
function misshapen(s: unknown, at: string[] = []): Unread | null {
  const { valid, errors } = validate(s, READABLE, "2020-12", READABLE_PLACES, false);
  return valid ? null : { unread: [...at, ...errors.map((e) => steps(e.instanceLocation)).reduce((a, b) => (b.length > a.length ? b : a))].join(".") };
}
function readWhole(schema: Json): Check | Unread {
  const [root, narrow] = [false, true].map((n) => {
    const copy = clone(schema);
    for (const s of Object.values(dereference(copy, undefined, undefined, "", false))) if (isObject(s)) plain(s, n);
    return clone(copy) as Schema;
  }) as [Schema, Schema];
  const wrong = misshapen(root);
  if (wrong) return wrong;
  const places = dereference(root);
  const targets = new Map<unknown, string[]>();
  const named = new Set(Object.entries(places).flatMap(([uri, s]) => (/#[^/]/.test(uri) ? [s] : [])));
  for (const [uri, s] of Object.entries(places)) {
    if (!isObject(s)) continue;
    const at = steps(uri.split("#")[1] ?? "");
    // Of two with the same name only the last has it.
    if ((s.$anchor !== undefined || /#./.test(String(s.$id))) && !named.has(s as Schema)) return { unread: [...at, "$anchor"].join(".") };
    if (s.$ref === undefined) continue;
    const target = places[s.__absolute_ref__ as string];
    // An `$id` beside it moves what a reference means in some drafts and not in others.
    if (target === undefined || (s.$id !== undefined && s !== root)) return { unread: [...at, "$ref"].join(".") };
    targets.set(target, at);
  }
  // A reference may lead to where the standard knows no schema, which was not looked at yet.
  for (const [target, at] of targets) {
    const there = misshapen(target, [...at, "$ref"]);
    if (there) return there;
  }
  const readings = [[root, places] as const, ...(isDeepStrictEqual(root, narrow) ? [] : [[narrow, dereference(narrow)] as const])];
  return (value, most) => {
    // What both find is told once.
    const found = new Map<string, ArgumentIssue>();
    for (const [s, at] of readings) {
      const r = validate(value, s, "2020-12", at, false);
      if (!r.valid) for (const i of issues(r.errors, value, s, at, most)) found.set(JSON.stringify([i.path, i.message]), i);
    }
    return found.size ? [...found.values()].slice(0, most) : null;
  };
}

// ------------------------------------------------------------------------------------------------------------ problems

const steps = (pointer: string): string[] => pointer.split("/").slice(1).map((s) => decodeURIComponent(s).replaceAll("~1", "/").replaceAll("~0", "~"));

/** What only says that something inside is wrong: the problems inside follow it. */
const AROUND = new Set("$ref properties patternProperties additionalProperties unevaluatedProperties items prefixItems additionalItems unevaluatedItems allOf if dependentSchemas".split(" "));
/** What is told alone, without the problems of each way it could have been right. */
const ALONE: Record<string, string> = {
  anyOf: "matches none of the ways allowed (anyOf)",
  oneOf: "does not match exactly one of the ways allowed (oneOf)",
  not: "is excluded (not)",
  propertyNames: "has a name that is not allowed (propertyNames)",
};
const CODES: Record<string, string> = {
  type: "invalid_type",
  required: "invalid_type",
  pattern: "invalid_format",
  format: "invalid_format",
  enum: "invalid_value",
  const: "invalid_value",
  anyOf: "invalid_union",
  oneOf: "invalid_union",
  multipleOf: "not_multiple_of",
  propertyNames: "invalid_key",
};
/** The longest limit put into a message: a list of choices may have thousands. */
const LIMIT_CHARS = 400;

function issues(units: OutputUnit[], value: unknown, root: Schema, places: Record<string, Schema | boolean>, most: number): ArgumentIssue[] {
  const out: ArgumentIssue[] = [];
  let alone: string | null = null;
  let before: OutputUnit | undefined;
  for (const u of units) {
    // `false` says nothing of where in the schema it stands: it belongs to the one before it.
    if (alone !== null && (u.keyword === "false" || u.keywordLocation.startsWith(alone))) continue;
    alone = Object.hasOwn(ALONE, u.keyword) ? `${u.keywordLocation}/` : null;
    if (!AROUND.has(u.keyword)) out.push(issue(u, before, value, root, places));
    before = u;
    if (out.length >= most) break;
  }
  return out.length ? out : [{ code: "custom", path: [], message: "is not allowed" }];
}

function issue(u: OutputUnit, before: OutputUnit | undefined, value: unknown, root: Schema, places: Record<string, Schema | boolean>): ArgumentIssue {
  const { keyword } = u;
  const path = steps(u.instanceLocation);
  if (keyword === "false") {
    if (before && /^(?:additional|unevaluated)Properties$/.test(before.keyword)) return { code: "unrecognized_keys", path: path.slice(0, -1), keys: path.slice(-1), message: `unknown parameter ${JSON.stringify(path.at(-1))}` };
    return { code: "custom", path, message: "is not allowed" };
  }
  // The name stands at the end of the sentence, in quotes.
  if (keyword === "required") return { code: "invalid_type", path: [...path, u.error.slice(u.error.indexOf('"') + 1, -2)], message: "is required" };
  const limit = steps(u.keywordLocation).reduce<unknown>((s, k) => (k === "$ref" && typeof (s as Schema).$ref === "string" ? places[(s as Schema).__absolute_ref__ as string] : (s as Json | undefined)?.[k]), root);
  const said = (JSON.stringify(limit) ?? "").replace(NARROW, "");
  const out: ArgumentIssue = { code: CODES[keyword] ?? "custom", path, message: ALONE[keyword] ?? `does not match ${keyword}${!said ? "" : ` ${said.length > LIMIT_CHARS ? `${said.slice(0, LIMIT_CHARS)}…` : said}`}` };
  if (keyword === "type") out.expected = limit;
  if (out.code === "invalid_format") out.format = keyword === "format" ? String(limit).replace(NARROW, "") : "regex";
  const bound = /^(exclusiveM|m)(in|ax)(?:imum|Length|Items|Properties)$/i.exec(keyword);
  if (bound) {
    const low = bound[2] === "in";
    const at = path.reduce<unknown>((v, k) => (v as Json)[k], value);
    Object.assign(out, { code: low ? "too_small" : "too_big", origin: Array.isArray(at) ? "array" : typeof at, [low ? "minimum" : "maximum"]: limit, inclusive: !keyword.startsWith("ex") });
  }
  return out;
}

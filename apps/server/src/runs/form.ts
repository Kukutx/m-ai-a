/**
 * A tool's JSON Schema as a list of fields a person reads and corrects, and the fields as the arguments that are sent.
 * What no field shows is not sent. What the form can hold: docs/api.md, "Forms".
 *
 * Schemas and values come from anywhere (an action, an MCP server, a model that read a page), so a schema is read within
 * the time limit of lib/jsonSchema.ts, and nothing here follows a name it did not find as the object's own.
 */
import { FORM_LIMITS, FORM_VERSION, isVisibleLine, toStorableText, type Field, type FieldValue, type Form } from "@m-ai-a/protocol";
import { argumentIssues, checkInTime, inTurn, isSupportedSchema, type TimeLeft } from "../lib/jsonSchema.js";
import { PII_PLACEHOLDERS, redactPii } from "../lib/pii.js";
import { withoutHidden } from "../mcp/approval.js";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o: unknown, name: string): unknown => ((isObject(o) || Array.isArray(o)) && Object.hasOwn(o, name) ? (o as Json)[name] : undefined);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Why a schema, or a call's arguments, cannot be put to a person at all: refused when saved and when they arrive. */
export type FormRefusal =
  /** `__proto__`, `prototype` or `constructor`, or a name with characters nobody sees. */
  | "forbidden_name"
  | "hidden_name"
  /** It asks for, or holds, a password or key, or a payment card. */
  | "asks_key"
  | "asks_card"
  /** A sensitive value where it would be shown or could not be written: in a condition, a list, a deeper object. */
  | "sensitive_place"
  /** A place marked as sensitive that the schema does not have. */
  | "sensitive_unknown"
  /** `x-minor` on a sensitive field, an address, a link, a number with a unit. */
  | "minor_not_allowed"
  | "too_many_fields"
  | "too_many_options"
  | "label_too_long"
  | "too_deep"
  | "too_large"
  /** Reading the schema did not end in time. */
  | "slow";
export interface Refused {
  kind: "refused";
  reason: FormRefusal;
  /** The place in the arguments, as a JSON pointer. */
  path: string;
}

/** A field as the tool defines it, before a call. */
interface FieldShape {
  at: string[];
  field: Omit<Field, "value" | "state" | "source" | "note" | "previous" | "replaces" | "kept" | "alternatives" | "readOnly">;
  /** The JSON values its options stand for. */
  sent?: Map<string, unknown>;
  nullable: boolean;
  /** Named by its object's `required`: needed as soon as the object is sent. */
  needed: boolean;
  /** Shown whole, read only: a structure no field can hold. */
  whole: boolean;
  /** Fixed in the definition. */
  fixed?: { value: unknown };
  initial?: unknown;
  /** Where the present value stands in the answer of the tool's reading call. */
  previousAt?: string;
}
export interface FormShape {
  kind: "form";
  schema: Json;
  fields: FieldShape[];
  /** The objects whose fields are shown one by one ("" is the arguments themselves), and whether they let other names in. */
  objects: { at: string[]; group?: string; required: boolean; open: boolean }[];
  zone?: string;
  /** The tool whose answer holds the present values. */
  read?: string;
}
/** `none`: the question is put as a confirmation without fields. */
export type ShapeResult = FormShape | { kind: "none"; reason: string } | Refused;

const FORBIDDEN: ReadonlySet<string> = new Set(["__proto__", "prototype", "constructor"]);
/** Deeper than this, or with more parts, a schema or a value is not read. */
const DEPTH_MAX = 32;
const NODES_MAX = 5_000;

// ------------------------------------------------------------------------------------------------------------- strings

/** Control characters but tabs and line feeds: not seen, and not always stored. */
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
const cleanText = (s: string): string => toStorableText(withoutHidden(s.replace(/\r\n?/g, "\n")).replace(CONTROLS, ""));
const cleanLine = (s: string): string => cleanText(s).replace(/\s+/g, " ").trim();
/** The value without characters nobody sees, in every text and name: what is shown is what is sent. */
function clean(v: unknown): unknown {
  if (typeof v === "string") return cleanText(v);
  if (Object.is(v, -0)) return 0;
  if (Array.isArray(v)) return v.map(clean);
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [cleanText(k), clean(x)]));
  return v;
}
/** Line ends written the other way are not a doubt to tell a person. */
const plainEnds = (v: unknown): unknown => JSON.parse(JSON.stringify(v).replaceAll("\\r\\n", "\\n"));

// ------------------------------------------------------------------------------------------------------ keys and cards

const words = (s: string): string =>
  ` ${s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
const KEY_WORDS = / (?:password|passwd|pwd|passphrase|passcode|parola d ordine|pin code|codice pin|otp|codice otp|one time (?:code|password)|(?:client )?secret|credentials?|credenziali|(?:api|access|secret|private|signing|encryption) ?key|(?:access|auth|bearer|refresh|session|id|api) ?token|chiave (?:api|privata|segreta|di accesso)) /;
const CARD_WORDS = / (?:(?:credit|debit|payment|bank) ?card|carta (?:di (?:credito|debito|pagamento)|bancomat|prepagata)|cvv2?|cvc2?) /;
const CARD_ONLY = /^ (?:card ?(?:number|no)|(?:numero|n) (?:di |della )?carta) $/;
/** What a field's name or title asks for that no form may ask. */
const forbiddenAsk = (...names: string[]): FormRefusal | null => {
  const all = names.map(words);
  if (all.some((w) => KEY_WORDS.test(w) || w === " pin ")) return "asks_key";
  return all.some((w) => CARD_WORDS.test(w) || CARD_ONLY.test(w)) ? "asks_card" : null;
};
/** Keys known by their shape (the well-known ones of lib/secrets.ts), and private keys. */
const KEY =
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----|(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|\b(?:sk-(?:ant-|proj-)?[\w-]{12,}|AIza[\w-]{30,}|ya29\.[\w.-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|ABSK[A-Za-z0-9+/]{20,}|(?:ga|ea)_(?:admin|mcp)_[\w-]{8,})/; // ea_: alias until 1.0.48
/** Digits as a card's issuer begins them: a case number that starts with its year is none. */
const CARD_START = /(?<!\d)(?:4|5[0-8]|2[2-7]|3[04-9]|6)(?:[ .-]?\d){12,18}(?!\d)/;
/** What a value holds that no form may send: a key, or a payment card (its check digit right). */
function forbiddenText(text: string): FormRefusal | null {
  if (KEY.test(text)) return "asks_key";
  return CARD_START.test(text) && redactPii(text.replaceAll(PII_PLACEHOLDERS.card, "")).includes(PII_PLACEHOLDERS.card) ? "asks_card" : null;
}

/** Every value inside `value`, with its place; null when it is deeper or larger than what is read. */
function parts(value: unknown): { at: string[]; v: unknown }[] | null {
  const out = [{ at: [] as string[], v: value }];
  for (let i = 0; i < out.length; i++) {
    const { at, v } = out[i]!;
    if (!v || typeof v !== "object") continue;
    if (at.length >= DEPTH_MAX) return null;
    for (const [k, x] of Object.entries(v)) out.push({ at: [...at, k], v: x });
    if (out.length > NODES_MAX) return null;
  }
  return out;
}
/** A name no object of ours may take, at any depth, or more depth than is read. */
function refusedNames(value: unknown, at: string[] = []): Refused | null {
  const all = parts(value);
  if (!all) return refused("too_deep", at);
  const bad = all.find((x) => x.at.length && FORBIDDEN.has(x.at.at(-1)!));
  return bad ? refused("forbidden_name", [...at, ...bad.at]) : null;
}
/** A key or a payment card, at any depth. */
function refusedValues(value: unknown, at: string[]): Refused | null {
  for (const x of parts(value) ?? []) {
    if (typeof x.v !== "string" && typeof x.v !== "number") continue;
    const reason = forbiddenText(String(x.v));
    if (reason) return refused(reason, [...at, ...x.at]);
  }
  return null;
}

// ----------------------------------------------------------------------------------------------------------- pointers

const pointer = (at: readonly string[]): string => at.map((s) => `/${s.replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");
const steps = (p: string): string[] => p.split("/").slice(1).map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"));
const valueAt = (v: unknown, at: readonly string[]): unknown => at.reduce((x: unknown, name) => own(x, name), v);
/** Puts a value in the arguments; the names were refused before when they are not a field's. */
function put(args: Json, at: readonly string[], value: unknown): void {
  let o = args;
  for (const name of at.slice(0, -1)) o = (isObject(own(o, name)) ? o[name] : (o[name] = {})) as Json;
  o[at.at(-1)!] = value;
}
const refused = (reason: FormRefusal, at: readonly string[]): Refused => ({ kind: "refused", reason, path: pointer(at) });

// ----------------------------------------------------------------------------------------------------- schema → fields

/** Keywords that decide by the values which others count, or that the check does not know: no list of fields says the same. */
const CONDITIONS = ["if", "then", "else", "not", "dependentSchemas", "dependentRequired", "dependencies", "unevaluatedProperties", "unevaluatedItems", "$dynamicRef", "$recursiveRef"];
/** On the arguments themselves, these may name fields the list would not show. */
const ELSEWHERE = ["$ref", "allOf", "anyOf", "oneOf", "patternProperties", "propertyNames"];
const ONE_SCHEMA = ["items", "additionalItems", "additionalProperties", "contains", "propertyNames", "contentSchema", ...CONDITIONS];
const SCHEMA_LIST = ["prefixItems", "items", "allOf", "anyOf", "oneOf"];
const SCHEMA_MAP = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"];
const KEY_FORMATS: Record<string, FormRefusal> = { password: "asks_key", jwt: "asks_key", credit_card: "asks_card", "credit-card": "asks_card" };

class Stop extends Error {
  constructor(readonly result: Refused | { kind: "none"; reason: string }) {
    super(result.reason);
  }
}
const stop = (reason: FormRefusal, at: readonly string[]): never => {
  throw new Stop(refused(reason, at));
};
/** Within its limit, or the schema is refused. */
const within = (n: number, max: number, reason: FormRefusal, at: readonly string[]): void => void (n > max && stop(reason, at));

/** Reads every part of a schema once: refuses what no form may ask, and tells whether it has conditions or sensitive parts. */
function survey(root: Json): { condition?: string; sensitive: boolean } {
  let condition: string | undefined;
  let sensitive = false;
  let nodes = 0;
  const open: { s: unknown; at: string[]; depth: number }[] = [{ s: root, at: [], depth: 0 }];
  for (let next = open.pop(); next; next = open.pop()) {
    const { s, at, depth } = next;
    if (!isObject(s)) continue;
    if (++nodes > NODES_MAX) stop("too_large", at);
    within(depth, DEPTH_MAX, "too_deep", at);
    const title = typeof s.title === "string" ? s.title : "";
    // The tool's own title asks nothing, nor does a yes or no, a choice or one of its options.
    const written = s !== root && s.type !== "boolean" && s.const === undefined && !Array.isArray(s.enum) && !isObject(s.properties);
    const asks = KEY_FORMATS[String(s.format)] ?? (written ? forbiddenAsk(title, at.at(-1) ?? "") : null);
    if (asks) stop(asks, at);
    if (s.writeOnly === true) sensitive = true;
    condition ??= CONDITIONS.find((k) => s[k] !== undefined);
    if (s.$ref !== undefined && (typeof s.$ref !== "string" || !LOCAL_REF.test(s.$ref))) condition ??= "$ref";
    for (const k of ONE_SCHEMA) open.push({ s: s[k], at, depth: depth + 1 });
    for (const k of SCHEMA_LIST) if (Array.isArray(s[k])) for (const x of s[k]) open.push({ s: x, at, depth: depth + 1 });
    for (const name of Array.isArray(s.required) ? s.required : []) checkName(String(name), at);
    for (const k of SCHEMA_MAP) {
      if (!isObject(s[k])) continue;
      for (const [name, x] of Object.entries(s[k])) {
        checkName(name, at);
        // A name among the definitions is nobody's to read: only a property's says what is asked.
        open.push({ s: x, at: k === "properties" ? [...at, name] : at, depth: depth + 1 });
      }
    }
  }
  return { condition, sensitive };
}
function checkName(name: string, at: readonly string[]): void {
  if (FORBIDDEN.has(name)) stop("forbidden_name", [...at, name]);
  if (cleanText(name) !== name || !isVisibleLine(name)) stop("hidden_name", [...at, cleanText(name)]);
}

/** The only references the check follows: a definition of the same schema. */
const LOCAL_REF = /^#\/(?:\$defs|definitions)\/[^/]+$/;
/** The schema behind its references; what stands beside a reference tells, it does not limit. */
function behind(raw: unknown, root: Json): { s: Json; sensitive: boolean } {
  let s: unknown = raw;
  const beside: Json = {};
  let sensitive = false;
  const seen = new Set<unknown>();
  while (isObject(s)) {
    if (s.writeOnly === true) sensitive = true;
    if (typeof s.$ref !== "string") return { s: { ...s, ...beside }, sensitive };
    if (seen.has(s)) throw new Stop({ kind: "none", reason: "$ref" });
    seen.add(s);
    for (const [k, v] of Object.entries(s)) if ((k === "title" || k === "description" || k === "default" || k.startsWith("x-")) && !(k in beside)) beside[k] = v;
    const [map, name] = steps(s.$ref.slice(1));
    s = own(own(root, map!), name!);
  }
  return { s: beside, sensitive };
}

/** One type and its schema, with whether null is one more value it takes: `["string","null"]`, `anyOf` with null. */
function typed(s: Json, root: Json): { s: Json; nullable: boolean; sensitive: boolean } {
  if (Array.isArray(s.type)) {
    const types = s.type.filter((t) => t !== "null");
    return { s: { ...s, type: types.length === 1 ? types[0] : undefined }, nullable: types.length < s.type.length, sensitive: false };
  }
  const either = Array.isArray(s.anyOf) ? "anyOf" : Array.isArray(s.oneOf) ? "oneOf" : null;
  if (either) {
    const list = s[either] as unknown[];
    const rest = list.filter((x) => !(isObject(x) && x.type === "null"));
    if (rest.length === 1 && list.length > 1) {
      const one = behind(rest[0], root);
      const { [either]: _, ...beside } = s;
      return { s: { ...one.s, ...beside }, nullable: true, sensitive: one.sensitive };
    }
  }
  return { s, nullable: false, sensitive: false };
}

/** The options of a choice, or null when its values cannot be told apart in words. */
function optionsOf(s: Json, at: string[]): { options: NonNullable<Field["options"]>; sent: Map<string, unknown>; nullable: boolean } | null {
  const either = (Array.isArray(s.oneOf) && s.oneOf) || (Array.isArray(s.anyOf) && s.anyOf) || null;
  const raw = Array.isArray(s.enum)
    ? s.enum.map((v) => ({ v, label: String(v) }))
    : either && either.length && either.every((x) => isObject(x) && x.const !== undefined)
      ? either.map((x) => ({ v: (x as Json).const, label: typeof (x as Json).title === "string" ? cleanLine((x as Json).title as string) : String((x as Json).const) }))
      : null;
  if (!raw) return null;
  const real = raw.filter((o) => o.v !== null);
  within(real.length, FORM_LIMITS.options, "too_many_options", at);
  const sent = new Map(real.map((o) => [String(o.v), o.v]));
  if (!real.length || sent.size < real.length || real.some((o) => typeof o.v === "object" || !o.label.trim())) return null;
  for (const o of real) {
    if (cleanText(String(o.v)) !== String(o.v)) stop("hidden_name", at);
    within(o.label.length, FORM_LIMITS.label, "label_too_long", at);
    const asks = forbiddenText(String(o.v));
    if (asks) stop(asks, at);
  }
  const shown = new Map<string, number>();
  for (const o of real) shown.set(o.label, (shown.get(o.label) ?? 0) + 1);
  return { options: real.map((o) => ({ value: String(o.v), label: shown.get(o.label)! > 1 ? `${o.label} (${String(o.v)})` : o.label })), sent, nullable: real.length < raw.length };
}

const FORMATS: Record<string, Field["type"]> = { date: "date", "date-time": "datetime", email: "email", uri: "url", phone: "phone" };
/** Never folded away: whom it goes to, an address, a link. */
const ADDRESSES: ReadonlySet<Field["type"]> = new Set(["email", "phone", "url"]);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const some = <T extends object>(o: T): T | undefined => {
  const kept = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  return Object.keys(kept).length ? (kept as T) : undefined;
};

/** What kind of field a schema makes, or null when it is only shown. */
function kindOf(s: Json, at: string[]): Pick<FieldShape["field"], "type" | "options" | "check" | "decimals"> & { sent?: Map<string, unknown>; nullable?: boolean } | null {
  const choice = optionsOf(s, at);
  if (choice) return { type: "choice", ...choice };
  if (Array.isArray(s.enum) || s.anyOf || s.oneOf || s.allOf) return null;
  if (s.type === "string") {
    const length = { minLength: num(s.minLength), maxLength: num(s.maxLength) };
    const type = FORMATS[String(s.format)] ?? (s["x-long"] === true || (length.maxLength ?? 0) > 200 ? "long" : "text");
    return { type, check: some(length) };
  }
  if (s.type === "number" || s.type === "integer") {
    const step = num(s.multipleOf);
    const decimals = s.type === "integer" ? 0 : step !== undefined && step < 1 ? (/\.(\d+)$/.exec(String(step))?.[1]!.length ?? undefined) : step !== undefined && Number.isInteger(step) ? 0 : undefined;
    return { type: "number", decimals, check: some({ min: num(s.minimum), max: num(s.maximum) }) };
  }
  if (s.type === "boolean") return { type: "yesno" };
  if (s.type === "array" && isObject(s.items) && !s.prefixItems) {
    const items = optionsOf(s.items, at);
    if (items && !items.nullable) return { type: "choices", options: items.options, sent: items.sent, check: some({ minItems: num(s.minItems), maxItems: num(s.maxItems) }) };
  }
  return null;
}

/** Whether a part of a schema that is only shown would show something sensitive. */
function sensitiveInside(raw: unknown, root: Json, at: string[], marks: ReadonlySet<string>): boolean {
  if ([...marks].some((m) => m.startsWith(`${pointer(at)}/`))) return true;
  const seen = new Set<unknown>();
  const open = [raw];
  while (open.length) {
    const s = open.pop();
    if (!s || typeof s !== "object" || seen.has(s)) continue;
    seen.add(s);
    if (isObject(s) && s.writeOnly === true) return true;
    if (isObject(s) && typeof s.$ref === "string") {
      const [map, name] = steps(s.$ref.slice(1));
      open.push(own(own(root, map!), name!));
    }
    open.push(...Object.values(s));
  }
  return false;
}

function readShape(root: Json, marks: ReadonlySet<string>, zone?: string): FormShape {
  const seen = survey(root);
  const elsewhere = seen.condition ?? (root.type !== "object" ? "type" : ELSEWHERE.find((k) => root[k] !== undefined));
  if (elsewhere) {
    if (seen.sensitive || marks.size) stop("sensitive_place", []);
    throw new Stop({ kind: "none", reason: elsewhere });
  }
  const shape: FormShape = { kind: "form", schema: root, fields: [], objects: [], ...(zone ? { zone } : {}), ...(typeof root["x-read"] === "string" ? { read: root["x-read"] } : {}) };
  const line = (v: unknown, at: string[]): string | undefined => {
    const s = typeof v === "string" ? cleanLine(v) : "";
    within(s.length, FORM_LIMITS.label, "label_too_long", at);
    return s || undefined;
  };
  const fieldsOf = (o: Json, at: string[], required: boolean, sensitive: boolean, group?: string): void => {
    const others = o.additionalProperties;
    if (others !== undefined && others !== false && (sensitive || sensitiveInside(others, root, [...at, "*"], new Set()))) stop("sensitive_place", at);
    shape.objects.push({ at, required, open: others === true || isObject(others), ...(group ? { group } : {}) });
    const needed = new Set(Array.isArray(o.required) ? o.required.map(String) : []);
    const properties = isObject(o.properties) ? o.properties : {};
    for (const name of new Set([...Object.keys(properties), ...needed])) {
      const here = [...at, name];
      const place = pointer(here);
      const raw = own(properties, name);
      const found = behind(raw, root);
      const t = typed(found.s, root);
      const s = t.s;
      const hidden = sensitive || found.sensitive || t.sensitive || s.writeOnly === true || marks.has(place);
      const inGroup = line(s["x-group"], here) ?? group;
      // One level: an object inside gives its own fields. A deeper one, or one whose fields are not all named here, is shown whole.
      if (!at.length && s.type === "object" && isObject(s.properties) && Object.keys(s.properties).length && !ELSEWHERE.some((k) => s[k] !== undefined) && !t.nullable) {
        fieldsOf(s, here, needed.has(name), hidden, line(s["x-group"], here) ?? line(s.title, here) ?? line(name, here));
        continue;
      }
      const fixed = s.const !== undefined ? { value: s.const } : undefined;
      const kind = fixed ? kindOfValue(fixed.value) : kindOf(s, here);
      if (!kind && (hidden || sensitiveInside(raw, root, here, marks))) stop("sensitive_place", here);
      if (fixed && hidden) stop("sensitive_place", here);
      if (fixed && !same(clean(fixed.value), fixed.value)) stop("hidden_name", here);
      const bad = refusedNames([s.const, s.default], here) ?? refusedValues([s.const, hidden ? undefined : s.default], here);
      if (bad) stop(bad.reason, here);
      const title = line(s.title, here) ?? line(name, here);
      if (!title) stop("hidden_name", here);
      // Left out when too long for a person to read there (many are written for the model), never cut: half a sentence
      // can say the opposite.
      const help = typeof s.description === "string" ? cleanLine(s.description) : "";
      const type = kind?.type ?? "long";
      const unit = type === "number" ? line(s["x-unit"], here) : undefined;
      if (s["x-minor"] === true && (hidden || unit || ADDRESSES.has(type))) stop("minor_not_allowed", here);
      shape.fields.push({
        at: here,
        field: {
          name: place,
          type,
          label: title!,
          ...(help && help.length <= FORM_LIMITS.help ? { help } : {}),
          ...(inGroup ? { group: inGroup } : {}),
          ...(unit ? { unit } : {}),
          ...(kind?.decimals !== undefined ? { decimals: kind.decimals } : {}),
          ...(type === "datetime" && zone ? { zone } : {}),
          required: required && needed.has(name),
          ...(s["x-minor"] === true ? { minor: true as const } : {}),
          ...(kind?.options ? { options: kind.options } : {}),
          ...(kind?.check ? { check: kind.check } : {}),
          ...(hidden ? { sensitive: true as const } : {}),
        },
        ...(kind?.sent ? { sent: kind.sent } : {}),
        nullable: t.nullable || !!kind?.nullable,
        needed: needed.has(name),
        whole: !kind,
        ...(fixed ? { fixed } : {}),
        ...(!isEmpty(s.default) && !hidden ? { initial: s.default } : {}),
        ...(typeof s["x-previous"] === "string" && s["x-previous"].startsWith("/") ? { previousAt: s["x-previous"] } : {}),
      });
    }
  };
  fieldsOf(root, [], true, false);
  within(shape.fields.length, FORM_LIMITS.fields, "too_many_fields", []);
  const known = new Set(shape.fields.flatMap((f) => [f.field.name, pointer(f.at.slice(0, -1))].filter(Boolean)));
  for (const m of marks) if (!known.has(m)) stop("sensitive_unknown", steps(m));
  // Two fields with one label are told apart by their names.
  const shown = new Map<string, number>();
  const labelled = (f: FieldShape) => `${f.field.group ?? ""}\n${f.field.label}`;
  for (const f of shape.fields) shown.set(labelled(f), (shown.get(labelled(f)) ?? 0) + 1);
  for (const f of shape.fields.filter((x) => shown.get(labelled(x))! > 1)) {
    f.field.label = `${f.field.label} (${f.at.join(" ")})`;
    within(f.field.label.length, FORM_LIMITS.label, "label_too_long", f.at);
  }
  return shape;
}

/** The kind of field that shows a value whose schema says nothing of it. */
function kindOfValue(v: unknown): Pick<Field, "type" | "check" | "decimals" | "options"> & { sent?: undefined; nullable?: undefined } | null {
  if (typeof v === "string") return { type: v.length > 200 || v.includes("\n") ? "long" : "text" };
  if (typeof v === "number") return { type: "number" };
  return typeof v === "boolean" ? { type: "yesno" } : null;
}

/**
 * The fields of a tool's schema, read when it is saved and when it arrives. `sensitive`: the places an administrator marked,
 * as JSON pointers, beside those the schema marks itself (`writeOnly`). `zone`: the organisation's, for hours.
 */
export const formShape = (schema: Json, opts: ShapeOptions = {}, signal?: AbortSignal): Promise<ShapeResult> => inTurn(() => shapeNow(schema, opts), signal);
interface ShapeOptions {
  sensitive?: readonly string[];
  zone?: string;
  left?: TimeLeft;
}
function shapeNow(schema: Json, opts: ShapeOptions): ShapeResult {
  const marks = new Set(opts.sensitive);
  const read = checkInTime(
    schema,
    (): ShapeResult => {
      try {
        return readShape(schema, marks, opts.zone);
      } catch (err) {
        if (err instanceof Stop) return err.result;
        throw err;
      }
    },
    opts.left,
  );
  if (!read) return refused("slow", []);
  if (read.kind !== "form" || isSupportedSchema(schema, opts.left)) return read;
  return read.fields.some((f) => f.field.sensitive) ? refused("sensitive_place", []) : { kind: "none", reason: "unsupported" };
}

// ------------------------------------------------------------------------------------------------------ dates and hours

const DAY = /^\d{4}-\d\d-\d\d$/;
const HOUR = /^(\d{4}-\d\d-\d\d)[Tt ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d(?:\.\d{1,9})?))?([Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/;
const isDay = (s: string): boolean => {
  const day = DAY.test(s) ? new Date(`${s}T00:00:00Z`) : null;
  return !!day && !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === s;
};

/** How far a zone's clocks are from UTC at an instant, in ms. */
function offsetAt(ms: number, zone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(ms)
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}
/**
 * An hour with its distance from UTC: as written, or that of `zone` on that day (the first of the two when the clocks go
 * back); null when it is no hour, or the zone's clocks skip it.
 */
export function hourOf(text: string, zone?: string): string | null {
  const m = HOUR.exec(text.trim());
  if (!m || !isDay(m[1]!)) return null;
  const local = `${m[1]}T${m[2]}:${m[3]}:${m[4] ?? "00"}`;
  if (m[5]) return `${local}${m[5].toUpperCase()}`;
  if (!zone) return null;
  const wall = Date.parse(`${local}Z`);
  for (const near of [wall - 86_400_000, wall + 86_400_000]) {
    const offset = offsetAt(near, zone);
    if (offsetAt(wall - offset, zone) !== offset) continue;
    const minutes = Math.abs(offset) / 60_000;
    const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
    return `${local}${offset < 0 ? "-" : "+"}${two(minutes / 60)}:${two(minutes % 60)}`;
  }
  return null;
}

// -------------------------------------------------------------------------------------------------------------- values

/** Why a value for a field is not taken: a stable code for the client, which has the words. */
export type FieldProblem =
  | "required"
  | "unknown_field"
  | "read_only"
  | "forbidden_name"
  | "asks_key"
  | "asks_card"
  | "number"
  | "date"
  | "option"
  | "too_long"
  | "too_short"
  | "too_low"
  | "too_high"
  | "too_many"
  | "too_few"
  | "too_large"
  | "not_valid"
  | "slow";
export interface FieldIssue {
  path: string;
  reason: FieldProblem;
}

/** Nothing to show: no value, or an empty text, list or object. */
function isEmpty(v: unknown): boolean {
  return isBlank(v) || (typeof v === "object" && !Object.keys(v!).length);
}
const isBlank = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && !v.trim());

/** A field's value as the tool takes it (`sent`) and as the form shows it (`shown`), or why it is not one. */
function valueFor(f: FieldShape, v: unknown, zone?: string): { sent: unknown; shown: FieldValue } | { problem: FieldProblem } {
  const { type, options } = f.field;
  if (v === null) return f.nullable ? { sent: null, shown: null } : { problem: "required" };
  if (options) {
    if (type === "choices") {
      if (!Array.isArray(v)) return { problem: "option" };
      const all = v.map(String);
      return all.every((x) => f.sent!.has(x)) && new Set(all).size === all.length ? { sent: all.map((x) => f.sent!.get(x)), shown: all } : { problem: "option" };
    }
    return typeof v !== "object" && f.sent!.has(String(v)) ? { sent: f.sent!.get(String(v)), shown: String(v) } : { problem: "option" };
  }
  if (type === "number") return typeof v === "number" && Number.isFinite(v) ? { sent: v, shown: v } : { problem: "number" };
  if (type === "yesno") return typeof v === "boolean" ? { sent: v, shown: v } : { problem: "option" };
  if (typeof v !== "string") return { problem: "not_valid" };
  if (type === "date" && v) return isDay(v) ? { sent: v, shown: v } : { problem: "date" };
  if (type === "datetime" && v) {
    const at = hourOf(v, zone);
    return at ? { sent: at, shown: at } : { problem: "date" };
  }
  // A text of one line has none: a control that shows one would drop the others.
  if (type !== "long" && v.includes("\n")) return { problem: "not_valid" };
  return v.length > Math.min(f.field.check?.maxLength ?? Infinity, type === "long" ? FORM_LIMITS.long : FORM_LIMITS.text) ? { problem: "too_long" } : { sent: v, shown: v };
}

/** A structure as a person reads it whole: a list of texts, or its JSON, where no text can pass for another field. */
const wholeText = (v: unknown): FieldValue => (Array.isArray(v) && v.length && v.every((x) => typeof x === "string" && x.trim() && !x.includes("\n")) ? (v as string[]) : (JSON.stringify(v, null, 2) ?? null));

const REASONS: Record<string, [text: FieldProblem, number: FieldProblem, list: FieldProblem]> = { too_small: ["too_short", "too_low", "too_few"], too_big: ["too_long", "too_high", "too_many"] };
/** The problems the schema's own check finds, each at the field it belongs to; `null` where it belongs to none. */
function schemaIssues(shape: FormShape, fields: readonly { name: string; at: string[]; type: Field["type"] }[], args: Json, left?: TimeLeft): { field: string | null; reason: FieldProblem; path: string }[] {
  let slow = false;
  const issues = argumentIssues(shape.schema, args, () => (slow = true), left, 100) ?? [];
  if (slow) return [{ field: null, reason: "slow", path: "" }];
  return issues.map((i) => {
    const at = i.path.map(String);
    const f = fields.find((x) => x.at.every((s, k) => s === at[k]));
    const limit = REASONS[i.code ?? ""];
    const absent = f && valueAt(args, f.at) === undefined;
    return {
      field: f?.name ?? null,
      reason: absent ? "required" : limit ? limit[f?.type === "number" ? 1 : f?.type === "choices" ? 2 : 0] : "not_valid",
      path: pointer(at),
    };
  });
}

// ------------------------------------------------------------------------------------------------------ call → form

/** The words of the form that are ours, in the chat's language. */
export interface FormWords {
  /** Who proposed the values: «the assistant». */
  assistant: string;
  /** Said of a value that held characters nobody sees, now taken out. */
  cleaned: string;
}
export type FormHead = Omit<Form, "v" | "fields">;
/** A form put to a person, with the arguments behind it. */
export interface BuiltForm {
  kind: "form";
  form: Form;
  shape: FormShape;
  /** What is sent as it stands: the proposed values, cleaned, with the definition's own. */
  args: Json;
}
/** `invalid`: the arguments do not fit and nothing on the form could mend them: the model is told, as without a form. */
export type FormResult = BuiltForm | Refused | { kind: "invalid"; issues: FieldIssue[] };

/**
 * The form of one call. An argument the schema does not declare is dropped (`args` never has it). Each proposed value is
 * `read`, from the assistant: nothing here can tell that it is the person's own. One the definition fixes is `checked`; one
 * that is needed and absent, or does not pass, is `missing`. An optional field without a value is on a form to fill in and
 * not on a confirmation. `answer`: what the tool's reading call gave, for the present values.
 */
export const buildForm = (shape: FormShape, head: FormHead, input: unknown, words: FormWords, opts: BuildOptions = {}, signal?: AbortSignal): Promise<FormResult> =>
  inTurn(() => buildNow(shape, head, input, words, opts), signal);
interface BuildOptions {
  answer?: unknown;
  left?: TimeLeft;
}
function buildNow(shape: FormShape, head: FormHead, input: unknown, words: FormWords, opts: BuildOptions): FormResult {
  if (!isObject(input)) return { kind: "invalid", issues: [{ path: "", reason: "not_valid" }] };
  const bad = refusedNames(input);
  if (bad) return bad;
  // A form to fill in shows every field; one to confirm or approve, what is sent.
  const every = head.purpose === "fill" || head.purpose === "request";
  const given = clean(input) as Json;
  const args: Json = {};
  const fields: Field[] = [];
  const places: { name: string; at: string[]; type: Field["type"]; whole: boolean }[] = [];
  const issues: FieldIssue[] = [];
  const failed = new Set<string>();

  for (const o of shape.objects) if (o.at.length && (o.required || isObject(valueAt(given, o.at)))) put(args, o.at, {});
  const listed: { f: FieldShape; let_in: boolean }[] = shape.fields.map((f) => ({ f, let_in: false }));
  for (const o of shape.objects.filter((x) => x.open)) {
    const inside = o.at.length ? valueAt(given, o.at) : given;
    if (!isObject(inside)) continue;
    const declared = new Set([...shape.fields.map((f) => pointer(f.at)), ...shape.objects.map((x) => pointer(x.at))]);
    for (const [name, v] of Object.entries(inside)) {
      const at = [...o.at, name];
      if (declared.has(pointer(at)) || v === undefined) continue;
      if (!isVisibleLine(name) || !name) return refused("hidden_name", at);
      // Named as a field of the tool: told apart by its place.
      const label = shape.fields.some((f) => f.field.label.toLowerCase() === name.toLowerCase()) ? `${name} (${pointer(at)})` : name;
      if (label.length > FORM_LIMITS.label) return refused("label_too_long", at);
      const asks = forbiddenAsk(name);
      if (asks) return refused(asks, at);
      const kind = kindOfValue(v);
      const group = o.group ? { group: o.group } : {};
      listed.push({ let_in: true, f: { at, nullable: true, needed: false, whole: !kind, field: { name: pointer(at), type: kind?.type ?? "long", label, ...group, required: false } } });
    }
  }

  for (const { f, let_in } of listed) {
    const name = f.field.name;
    const inside = f.at.slice(0, -1);
    const sentObject = isObject(valueAt(given, inside));
    const required = f.field.required || (f.needed && sentObject);
    // An optional object that needs something nobody can write here is not offered: begun, it could not be completed.
    if (inside.length && !sentObject && !required && shape.fields.some((x) => x.needed && !x.field.required && (x.fixed || x.whole) && same(x.at.slice(0, -1), inside))) continue;
    const proposed = valueAt(given, f.at);
    const held = shape.read !== undefined && f.previousAt !== undefined ? clean(valueAt(opts.answer, steps(f.previousAt))) : undefined;
    const previous = held === undefined || (held !== null && typeof held === "object") ? undefined : (held as FieldValue);
    if (f.field.sensitive) {
      // Never looked at: neither what the model wrote nor what the system holds goes any further than here.
      fields.push({ ...f.field, required, ...(required ? { state: "missing" as const } : {}), ...(isBlank(previous) ? {} : { replaces: true as const }) });
      places.push({ name, at: f.at, type: f.field.type, whole: false });
      continue;
    }
    const nothing = proposed === undefined || (proposed === null && !f.nullable) || (required && isBlank(proposed) && !(proposed === null && f.nullable));
    const value = f.fixed && (required || !nothing) ? f.fixed.value : nothing ? clean(f.initial) : proposed;
    const field: Field = { ...f.field, required, ...(let_in || f.whole || f.fixed ? { readOnly: true as const } : {}) };
    if (previous !== undefined && previous !== null) field.previous = shownPrevious(f, previous);
    if (value === undefined) {
      if (required && field.readOnly) issues.push({ path: name, reason: "required" });
      if (required) field.state = "missing";
      else if (!every || field.readOnly) continue;
    } else {
      const long = f.field.type === "text" && f.field.check?.maxLength === undefined && typeof value === "string" && (value.length > 200 || value.includes("\n"));
      if (long) field.type = "long";
      if (typeof value === "string" && value.length > FORM_LIMITS.long) return refused("too_large", f.at);
      const v = f.whole ? { sent: value, shown: wholeText(value) } : valueFor(long ? { ...f, field: { ...f.field, type: "long" } } : f, value, shape.zone);
      if ("problem" in v) {
        if (field.readOnly) issues.push({ path: name, reason: v.problem });
        failed.add(name);
      } else {
        if (f.whole) {
          field.type = Array.isArray(v.shown) ? "choices" : "long";
          if ([v.shown].flat().join("\n").length > FORM_LIMITS.long) return refused("too_large", f.at);
        }
        const no = refusedValues(v.sent, f.at);
        if (no) return no;
        put(args, f.at, v.sent);
        field.value = v.shown;
        field.state = f.fixed ? "checked" : "read";
        if (!f.fixed) field.source = nothing ? { kind: "system", label: cleanLine(head.party.name) } : { kind: "conversation", label: words.assistant };
        if (!nothing && !f.fixed && !same(plainEnds(valueAt(input, f.at) ?? null), plainEnds(proposed))) field.note = words.cleaned;
      }
    }
    fields.push(field);
    places.push({ name, at: f.at, type: field.type, whole: !!field.readOnly });
  }
  for (const i of schemaIssues(shape, places, args, opts.left)) {
    const place = places.find((p) => p.name === i.field);
    if (place && !place.whole && valueAt(args, place.at) === undefined) continue;
    if (place && !place.whole) failed.add(place.name);
    else if (!issues.some((x) => x.path === i.path)) issues.push({ path: i.path, reason: i.reason });
  }
  if (issues.length) return { kind: "invalid", issues };
  for (const f of fields.filter((x) => failed.has(x.name))) {
    drop(args, steps(f.name));
    delete f.value;
    delete f.source;
    delete f.note;
    f.state = "missing";
  }
  dropEmpty(shape, args);
  if (fields.length > FORM_LIMITS.fields) return refused("too_many_fields", []);
  const form: Form = { ...(cleanHead(head) as FormHead), v: FORM_VERSION, fields };
  if (Buffer.byteLength(JSON.stringify(form)) > FORM_LIMITS.questionBytes) return refused("too_large", []);
  return { kind: "form", form, shape, args };
}
/** An object left empty is not sent, unless the tool needs it: no field shows it. */
function dropEmpty(shape: FormShape, args: Json): void {
  for (const o of shape.objects) if (o.at.length && !o.required && isEmpty(valueAt(args, o.at))) drop(args, o.at);
}
function drop(args: Json, at: readonly string[]): void {
  const o = valueAt(args, at.slice(0, -1));
  if (isObject(o)) delete o[at.at(-1)!];
}
const shownPrevious = (f: FieldShape, v: FieldValue): FieldValue => {
  const s = valueFor(f, v);
  return "shown" in s ? s.shown : v;
};
/** The words of the head on one line each, without what nobody sees; the times, which are ours, go through unchanged. */
const cleanHead = (v: unknown): unknown => (typeof v === "string" ? cleanLine(v) : isObject(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, cleanHead(x)])) : v);

// ------------------------------------------------------------------------------------------------------ form → arguments

/**
 * The arguments that are sent: the form's fields and nothing else, each as shown or, where the person opened it, as they
 * wrote it (`values`, by the field's name). The question stays open when it is not `ok`.
 */
export const argumentsOf = (built: BuiltForm, values: unknown = {}, left?: TimeLeft, signal?: AbortSignal): Promise<ArgumentsResult> => inTurn(() => argumentsNow(built, values, left), signal);
export type ArgumentsResult = { ok: true; args: Json } | { ok: false; details: FieldIssue[] };
function argumentsNow(built: BuiltForm, values: unknown, left?: TimeLeft): ArgumentsResult {
  const no = (details: FieldIssue[]): { ok: false; details: FieldIssue[] } => ({ ok: false, details });
  if (!isObject(values)) return no([{ path: "", reason: "not_valid" }]);
  if (!parts(values) || Buffer.byteLength(JSON.stringify(values)) > FORM_LIMITS.answerBytes) return no([{ path: "", reason: "too_large" }]);
  const { form, shape } = built;
  const details: FieldIssue[] = [];
  for (const path of Object.keys(values)) {
    const f = form.fields.find((x) => x.name === path);
    if (steps(path).some((s) => FORBIDDEN.has(s)) || FORBIDDEN.has(path)) details.push({ path, reason: "forbidden_name" });
    else if (!f) details.push({ path, reason: "unknown_field" });
    else if (f.readOnly || form.purpose === "approve") details.push({ path, reason: "read_only" });
  }
  if (details.length) return no(details);

  const args: Json = {};
  const places: { name: string; at: string[]; type: Field["type"] }[] = [];
  for (const o of shape.objects) if (o.at.length && (o.required || valueAt(built.args, o.at) !== undefined)) put(args, o.at, {});
  for (const field of form.fields) {
    const at = steps(field.name);
    places.push({ name: field.name, at, type: field.type });
    let value: unknown;
    if (Object.hasOwn(values, field.name)) {
      const written = clean(values[field.name]);
      const f = shape.fields.find((x) => x.field.name === field.name)!;
      if (!(isBlank(written) && !(written === null && f.nullable && field.required))) {
        const v = valueFor({ ...f, field }, written, shape.zone);
        if ("problem" in v) {
          details.push({ path: field.name, reason: v.problem });
          continue;
        }
        const bad = refusedValues(v.sent, at);
        if (bad) {
          details.push({ path: field.name, reason: bad.reason === "asks_card" ? "asks_card" : "asks_key" });
          continue;
        }
        value = v.sent;
      } else if (written === null && f.nullable && field.required) value = null;
    } else value = valueAt(built.args, at);
    if (value !== undefined) put(args, at, value);
    else if (field.required) details.push({ path: field.name, reason: "required" });
  }
  dropEmpty(shape, args);
  for (const i of schemaIssues(shape, places, args, left)) if (!details.some((d) => d.path === (i.field ?? i.path))) details.push({ path: i.field ?? i.path, reason: i.reason });
  return details.length ? no(details) : { ok: true, args };
}

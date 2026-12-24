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
/** A keyword's value where the schema has a text there; anything else says nothing. */
const text = (v: unknown): string => (typeof v === "string" ? v : "");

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
  /** `x-minor` on a fixed value, a sensitive field, an address, a link, a number with a unit. */
  | "minor_not_allowed"
  | "too_many_fields"
  | "too_many_options"
  | "label_too_long"
  /** Two fields that would read the same. */
  | "same_label"
  | "too_deep"
  | "too_large"
  /** The caller did not say whose words the definition holds. */
  | "unknown_author"
  /** Reading the schema did not end in time. */
  | "slow";
export interface Refused {
  kind: "refused";
  reason: FormRefusal;
  /** The place in the arguments, as a JSON pointer. */
  path: string;
}

/**
 * Whose words a tool's definition holds: written in the console, an MCP server's as an administrator approved it, or a
 * page tool's, which nobody approved. What an outside party writes cannot fold a datum away, nor look like our words.
 */
export type Author = "console" | "approved" | "page";
/** Whose fixed values a person need not verify. Any other word, from a later release or a mistake, is not one of them. */
const TRUSTED: ReadonlySet<string> = new Set<Author>(["console", "approved"]);

/** A field as the tool defines it, before a call. */
interface FieldShape {
  at: string[];
  field: Omit<Field, "value" | "state" | "source" | "note" | "previous" | "replaces" | "kept" | "alternatives" | "readOnly">;
  /** The JSON values its options stand for, by the option's value: pairs, so that a form can be stored as JSON. */
  sent?: [value: string, sent: unknown][];
  nullable: boolean;
  /** Named by its object's `required`: needed as soon as the object is sent. */
  needed: boolean;
  /** Shown whole, read only: a structure no field can hold. */
  whole: boolean;
  /** Fixed in the definition. */
  fixed?: { value: unknown };
  /** The schema's own value. Never lost from sight: the tool would put it back where the field is left out. */
  initial?: unknown;
  /** It has one that is not shown, being sensitive. */
  hasDefault?: true;
  /** Where the present value stands in the answer of the tool's reading call. */
  previousAt?: string;
}
export interface FormShape {
  kind: "form";
  author: Author;
  schema: Json;
  fields: FieldShape[];
  /**
   * The objects whose fields are shown one by one ("" is the arguments themselves), whether they let other names in, and
   * whether the schema has a value of its own for the whole.
   */
  objects: { at: string[]; group?: string; required: boolean; open: boolean; hasDefault?: true }[];
  /** An approved server's: a text of it speaks of a password, a key or a payment card. The card warns not to write one. */
  warned?: true;
  /** Helps too long to be shown, by their field: left out, for the console to say. */
  longHelp: string[];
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

/** Control characters but tabs and line feeds, and the braille blank: not seen, and not always stored. */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2800]/g;
const cleanText = (s: string): string => toStorableText(withoutHidden(s.replace(/\r\n?/g, "\n")).replace(UNSEEN, ""));
const cleanLine = (s: string): string => cleanText(s).replace(/\s+/g, " ").trim();
/** A text the person did not write: a long run of spaces before something hides it, so it is one space. */
const cleanProposed = (s: string): string => cleanText(s).replace(/(?<![^\S\n])[^\S\n]{4,}(?=\S)/g, " ");
/** The value without characters nobody sees, in every text and name: what is shown is what is sent. */
function clean(v: unknown, texts: (s: string) => string = cleanText): unknown {
  if (typeof v === "string") return texts(v);
  if (Object.is(v, -0)) return 0;
  if (Array.isArray(v)) return v.map((x) => clean(x, texts));
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [texts(k), clean(x, texts)]));
  return v;
}
/** Pictographs, check marks and dots of state: in words that are not ours they could pass for our signs. */
const SIGNS = /(?![\u00a9\u00ae\u2122])[\p{Extended_Pictographic}\u221a\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff\u{1f000}-\u{1faff}]/gu;
/** The definition's words on one line, as its author may write them. */
const wordsOf = (author: Author) => (v: unknown): string => cleanLine(author === "console" ? text(v) : text(v).replace(SIGNS, ""));
/** A label as a person sees it, to tell whether two are the same. */
const seen = (s: string): string => s.normalize("NFKC").replace(/\s+/g, " ").replace(/ ?([()]) ?/g, "$1").trim();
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
const KEY_WORDS =
  / (?:passwords?|passwd|pwd|passphrases?|passcodes?|passwort|passworter|kennwort|kennworter|contrasenas?|senhas?|palavra passe|mots? de passe|geslo|fjalekalimi?|parola (?:d ordine|d accesso|di accesso|de acces)|\u043f\u0430\u0440\u043e\u043b\u044c|\u0643\u0644\u0645\u0629 (?:\u0627\u0644\u0633\u0631|\u0627\u0644\u0645\u0631\u0648\u0631)|pin codes?|(?:codice|numero) pin|pin (?:della|del|di|da|numbers?)|otps?|codice otp|one time (?:codes?|passwords?)|(?:client )?secrets?|credentials?|credenziali|(?:api|access|secret|private|signing|encryption) ?keys?|(?:access|auth|bearer|refresh|session|id|api) ?tokens?|chiav[ei] (?:api|privat[ae]|segret[ae]|di accesso)) /;
/** The same in writings that put no space between words (Japanese without its marks, as `words` leaves it). */
const KEY_WORDS_JOINED = /\u5bc6\u7801|\u53e3\u4ee4|\u30cf\u30b9\u30ef\u30fc\u30c8|\u6697\u8a3c\u756a\u53f7/;
const CARD_WORDS = / (?:(?:credit|debit|payment|bank) ?cards?|cart[ae] (?:di (?:credito|debito|pagamento)|bancomat|prepagat[ae])|(?:security|card verification) codes?|codic[ei] di sicurezza|cvv2?|cvc2?) /;
const CARD_ONLY = /^ (?:card ?(?:number|no)|(?:numero|n) (?:di |della )?carta) $/;
/** What a field's name or title asks for that no form may ask. */
const forbiddenAsk = (...names: string[]): FormRefusal | null => {
  const all = names.map(words);
  if (all.some((w) => KEY_WORDS.test(w) || KEY_WORDS_JOINED.test(w) || w === " pin ")) return "asks_key";
  return all.some((w) => CARD_WORDS.test(w) || CARD_ONLY.test(w)) ? "asks_card" : null;
};
/** Keys known by their shape (the well-known ones of lib/secrets.ts), and private keys. */
const KEY =
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----|(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|\b(?:sk-(?:ant-|proj-)?[\w-]{12,}|[sr]k_(?:live|test)_[A-Za-z0-9]{10,}|AIza[\w-]{30,}|ya29\.[\w.-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|ABSK[A-Za-z0-9+/]{20,}|(?:ga|ea)_(?:admin|mcp)_[\w-]{8,})/; // ea_: alias until 1.0.48
/** Digits as a card's issuer begins them: a case number that starts with its year is none. */
const CARD_START = /(?<!\d)(?:4|5[0-8]|2[2-7]|3[04-9]|6)(?:[ .-]?\d){12,18}(?!\d)/;
/** Digits in groups as a card has them, whatever is between them: a date or a list of numbers has other groups. */
const CARD_GROUPS = /(?<!\d)\d{4}(?:(?:[\s./-]{1,4}\d{4}){3}(?:[\s./-]{1,4}\d{3})?|[\s./-]{1,4}\d{6}[\s./-]{1,4}\d{4,5})(?!\d)/g;
/** The text with one sign for each kind of digit, space and dash, and a card's groups one space apart: not numbers that stand each on its line. */
const plainly = (s: string): string =>
  s
    .normalize("NFKC")
    .replace(/[\p{Pd}\u2212]/gu, "-")
    .replace(/[^\S\n]/g, " ")
    .replace(CARD_GROUPS, (m) => (m.match(/\D+/g)!.every((x) => x.includes("\n")) ? m : m.replace(/\D+/g, " ")));
/** What a value holds that no form may send: a key, or a payment card (its check digit right). */
function forbiddenText(value: string): FormRefusal | null {
  const s = plainly(value);
  if (KEY.test(s)) return "asks_key";
  return CARD_START.test(s) && redactPii(s.replaceAll(PII_PLACEHOLDERS.card, "")).includes(PII_PLACEHOLDERS.card) ? "asks_card" : null;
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
/** A key or a payment card, at any depth, as a value or as a name. */
function refusedValues(value: unknown, at: string[]): Refused | null {
  for (const x of parts(value) ?? []) {
    const reason = (x.at.length ? forbiddenText(x.at.at(-1)!) : null) ?? (typeof x.v === "string" || typeof x.v === "number" ? forbiddenText(String(x.v)) : null);
    if (reason) return refused(reason, [...at, ...x.at]);
  }
  return null;
}
/** Too large to be read at all, told from the lengths alone: before any text of it is looked at. */
function refusedSize(value: unknown): Refused | null {
  const all = parts(value);
  if (!all) return refused("too_deep", []);
  let size = 0;
  for (const { at, v } of all) size += (at.at(-1)?.length ?? 0) + (typeof v === "string" ? v.length : 1);
  return size > FORM_LIMITS.questionBytes ? refused("too_large", []) : null;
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
/** Limits that the check does not apply where no `type` stands beside them. */
const NEED_TYPE = ["properties", "required", "additionalProperties", "patternProperties", "minProperties", "maxProperties", "items", "prefixItems", "minItems", "maxItems", "uniqueItems", "contains", "minLength", "maxLength", "pattern", "format", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"];
/** Within its limit, or the schema is refused. */
const within = (n: number, max: number, reason: FormRefusal, at: readonly string[]): void => void (n > max && stop(reason, at));

/**
 * Reads every part of a schema once: refuses what no form may ask, and tells whether it has conditions, limits that the
 * check would pass over (`loose`), sensitive parts, or texts that speak of a password in an approved server's (`warned`).
 */
function survey(root: Json, author: Author): { condition?: string; loose?: string; sensitive: boolean; warned: boolean } {
  let condition: string | undefined;
  let loose: string | undefined;
  let sensitive = false;
  let warned = false;
  let nodes = 0;
  const open: { s: unknown; at: string[]; depth: number; name?: boolean }[] = [{ s: root, at: [], depth: 0 }];
  for (let next = open.pop(); next; next = open.pop()) {
    const { s, at, depth } = next;
    if (!isObject(s)) continue;
    if (++nodes > NODES_MAX) stop("too_large", at);
    within(depth, DEPTH_MAX, "too_deep", at);
    // The name of what is written asks for it; that of the tool, a yes or no, a choice or an option does not.
    const written = s !== root && s.type !== "boolean" && s.const === undefined && !Array.isArray(s.enum);
    const format = text(s.format);
    const asks = (Object.hasOwn(KEY_FORMATS, format) ? KEY_FORMATS[format]! : null) ?? (written ? forbiddenAsk(text(s.title), text(s["x-group"]), at.at(-1) ?? "") : null);
    if (asks) stop(asks, at);
    // Any other text may ask too, for what the next field takes. The console's are ours. A page's tool is refused; an
    // approved one works today, and its words may be as honest as «do not write your password here»: the card warns.
    const says = author !== "console" && s !== root ? forbiddenAsk(...textsOf(s, at)) : null;
    if (says && author === "page") stop(says, at);
    if (says) warned = true;
    if (s.writeOnly === true) sensitive = true;
    condition ??= CONDITIONS.find((k) => s[k] !== undefined);
    if (s.$ref !== undefined && (typeof s.$ref !== "string" || !LOCAL_REF.test(s.$ref))) condition ??= "$ref";
    if (Array.isArray(s.anyOf) && Array.isArray(s.oneOf)) loose ??= "oneOf";
    // A name's schema is one of texts without saying so.
    if (!next.name && s.$ref === undefined && s.type === undefined && s.enum === undefined && s.const === undefined && NEED_TYPE.some((k) => s[k] !== undefined)) loose ??= "type";
    for (const k of ONE_SCHEMA) open.push({ s: s[k], at, depth: depth + 1, name: k === "propertyNames" });
    for (const k of SCHEMA_LIST) if (Array.isArray(s[k])) for (const x of s[k]) open.push({ s: x, at, depth: depth + 1 });
    for (const name of Array.isArray(s.required) ? s.required : []) if (typeof name === "string") checkName(name, at);
    for (const k of SCHEMA_MAP) {
      if (!isObject(s[k])) continue;
      for (const [name, x] of Object.entries(s[k])) {
        checkName(name, at);
        // A name among the definitions is nobody's to read: only a property's says what is asked.
        open.push({ s: x, at: k === "properties" ? [...at, name] : at, depth: depth + 1 });
      }
    }
  }
  return { condition, loose, sensitive, warned };
}
/** Every text of a part of a schema that a card may show: its words, and the values it holds. */
const textsOf = (s: Json, at: readonly string[]): string[] => [
  at.at(-1) ?? "",
  ...["title", "description", "x-group", "x-unit"].map((k) => text(s[k])),
  ...(parts([s.const, s.default, s.enum]) ?? stop("too_large", at)).flatMap((x) => [x.at.at(-1) ?? "", text(x.v)]),
];
function checkName(name: string, at: readonly string[]): void {
  if (FORBIDDEN.has(name)) stop("forbidden_name", [...at, name]);
  if (cleanText(name) !== name || !isVisibleLine(name)) stop("hidden_name", [...at, cleanText(name)]);
}

/** The only references the check follows: a definition of the same schema. */
const LOCAL_REF = /^#\/(?:\$defs|definitions)\/[^/]+$/;
/** Limits that hold beside a reference together with those of the definition it names: no field says both. */
const BESIDE_REF = ["enum", "const", "allOf", "anyOf", "oneOf", "propertyNames", ...NEED_TYPE];
/** The schema behind its references, with what is told beside them; where more limits stand there, only as something to show whole. */
function behind(raw: unknown, root: Json): { s: Json; sensitive: boolean } {
  let s: unknown = raw;
  const beside: Json = {};
  let sensitive = false;
  const seen = new Set<unknown>();
  while (isObject(s)) {
    if (s.writeOnly === true) sensitive = true;
    if (typeof s.$ref !== "string") return { s: { ...s, ...beside }, sensitive };
    if (BESIDE_REF.some((k) => (s as Json)[k] !== undefined)) return { s: { title: s.title, description: s.description, default: s.default, ...beside, allOf: [s] }, sensitive };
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

/** How a schema's words are shown: `say` cleans them, `help` leaves out one too long to be read there. */
interface Wording {
  say(v: unknown): string;
  help(v: unknown): string | undefined;
}
/** The options of a choice, or null when its values cannot be told apart in words. */
function optionsOf(s: Json, at: string[], w: Wording): { options: NonNullable<Field["options"]>; sent: [string, unknown][]; nullable: boolean } | null {
  const either = (Array.isArray(s.oneOf) && s.oneOf) || (Array.isArray(s.anyOf) && s.anyOf) || null;
  const raw: { v: unknown; title?: unknown; help?: unknown }[] | null = Array.isArray(s.enum)
    ? s.enum.map((v) => ({ v }))
    : either && either.length && either.every((x) => isObject(x) && x.const !== undefined)
      ? (either as Json[]).map((x) => ({ v: x.const, title: x.title, help: x.description }))
      : null;
  if (!raw) return null;
  const real = raw.filter((o) => o.v !== null);
  within(real.length, FORM_LIMITS.options, "too_many_options", at);
  if (!real.length || real.some((o) => typeof o.v === "object")) return null;
  const options = real.map((o) => {
    const value = String(o.v);
    if (cleanText(value) !== value) stop("hidden_name", at);
    const asks = forbiddenText(value);
    if (asks) stop(asks, at);
    const label = typeof o.title === "string" ? w.say(o.title) : value;
    within(label.length, FORM_LIMITS.label, "label_too_long", at);
    const help = w.help(o.help);
    return { value, label, plain: w.say(value) === value, titled: typeof o.title === "string", ...(help ? { help } : {}) };
  });
  // A value that reads otherwise than it is, or one option named as another's value: in words nobody could tell.
  if (new Set(options.map((o) => seen(o.value))).size < options.length || options.some((o) => !o.label || (!o.titled && !o.plain))) return null;
  if (options.some((o) => options.some((x) => x !== o && seen(x.value) === seen(o.label)))) return null;
  const times = new Map<string, number>();
  for (const o of options) times.set(seen(o.label), (times.get(seen(o.label)) ?? 0) + 1);
  const named = options.map(({ value, label, plain, titled: _, ...help }) => {
    const twin = times.get(seen(label))! > 1;
    return { value, label: twin ? `${label} (${value})` : label, ...help, told: !twin || plain };
  });
  if (named.some((o) => !o.told || o.label.length > FORM_LIMITS.label) || new Set(named.map((o) => seen(o.label))).size < named.length) return null;
  return { options: named.map(({ told: _, ...o }) => o), sent: real.map((o) => [String(o.v), o.v]), nullable: real.length < raw.length };
}

const FORMATS: Record<string, Field["type"]> = { date: "date", "date-time": "datetime", email: "email", uri: "url", phone: "phone" };
const formatOf = (s: Json): Field["type"] | undefined => (Object.hasOwn(FORMATS, text(s.format)) ? FORMATS[text(s.format)] : undefined);
/** Never folded away: whom it goes to, an address, a link. */
const ADDRESSES: ReadonlySet<Field["type"]> = new Set(["email", "phone", "url"]);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const some = <T extends object>(o: T): T | undefined => {
  const kept = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  return Object.keys(kept).length ? (kept as T) : undefined;
};

/** What kind of field a schema makes, or null when it is only shown. */
function kindOf(s: Json, at: string[], w: Wording): Pick<FieldShape["field"], "type" | "options" | "check" | "decimals"> & { sent?: [string, unknown][]; nullable?: boolean } | null {
  const choice = optionsOf(s, at, w);
  if (choice) return { type: "choice", ...choice };
  if (Array.isArray(s.enum) || s.anyOf || s.oneOf || s.allOf) return null;
  if (s.type === "string") {
    const length = { minLength: num(s.minLength), maxLength: num(s.maxLength) };
    const type = formatOf(s) ?? (s["x-long"] === true || (length.maxLength ?? 0) > 200 ? "long" : "text");
    return { type, check: some(length) };
  }
  if (s.type === "number" || s.type === "integer") {
    const step = num(s.multipleOf);
    const decimals = s.type === "integer" ? 0 : step !== undefined && step < 1 ? (/\.(\d+)$/.exec(String(step))?.[1]!.length ?? undefined) : step !== undefined && Number.isInteger(step) ? 0 : undefined;
    return { type: "number", decimals, check: some({ min: num(s.minimum), max: num(s.maximum) }) };
  }
  if (s.type === "boolean") return { type: "yesno" };
  if (s.type === "array" && isObject(s.items) && !s.prefixItems) {
    const items = optionsOf(s.items, at, w);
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

function readShape(schema: Json, marks: ReadonlySet<string>, author: Author, zone?: string): FormShape {
  const root = schema;
  const found = survey(root, author);
  const elsewhere = found.condition ?? (schema.type !== "object" ? "type" : ELSEWHERE.find((k) => schema[k] !== undefined)) ?? found.loose;
  if (elsewhere) {
    if (found.sensitive || marks.size) stop("sensitive_place", []);
    throw new Stop({ kind: "none", reason: elsewhere });
  }
  const shape: FormShape = { kind: "form", author, schema, fields: [], objects: [], longHelp: [], ...(found.warned ? { warned: true as const } : {}), ...(zone ? { zone } : {}), ...(typeof root["x-read"] === "string" ? { read: root["x-read"] } : {}) };
  const say = wordsOf(author);
  const line = (v: unknown, at: string[]): string | undefined => {
    const s = say(v);
    within(s.length, FORM_LIMITS.label, "label_too_long", at);
    return s || undefined;
  };
  const fieldsOf = (o: Json, at: string[], required: boolean, sensitive: boolean, group?: string): void => {
    const others = o.additionalProperties;
    if (others !== undefined && others !== false && (sensitive || sensitiveInside(others, root, [...at, "*"], new Set()))) stop("sensitive_place", at);
    shape.objects.push({ at, required, open: others === true || isObject(others), ...(group ? { group } : {}), ...(at.length && !isEmpty(o.default) ? { hasDefault: true as const } : {}) });
    const needed = new Set(Array.isArray(o.required) ? o.required.filter((x) => typeof x === "string") : []);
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
      const w: Wording = {
        say,
        // Left out when too long for a person to read there (many are written for the model), never cut: half a sentence
        // can say the opposite.
        help: (v) => {
          const help = say(v);
          if (help.length > FORM_LIMITS.help && !shape.longHelp.includes(place)) shape.longHelp.push(place);
          return help && help.length <= FORM_LIMITS.help ? help : undefined;
        },
      };
      const kind = fixed ? kindOfFixed(s, fixed.value) : kindOf(s, here, w);
      // Marked further in than the field itself (an option, an item, a part): it would be shown.
      if (hidden ? !kind || fixed : sensitiveInside(raw, root, here, marks)) stop("sensitive_place", here);
      if (fixed && !same(clean(fixed.value, cleanProposed), fixed.value)) stop("hidden_name", here);
      const initial = clean(s.default, cleanProposed);
      const bad = refusedNames([s.const, s.default], here) ?? refusedNames([initial], here) ?? refusedValues([s.const, hidden ? undefined : initial], here);
      if (bad) stop(bad.reason, here);
      const title = line(s.title, here) ?? line(name, here);
      if (!title) stop("hidden_name", here);
      const help = w.help(s.description);
      const type = kind?.type ?? "long";
      const unit = type === "number" ? line(s["x-unit"], here) : undefined;
      // Only the console may say that a datum can be folded away.
      const minor = author === "console" && s["x-minor"] === true;
      if (minor && (fixed || hidden || unit || ADDRESSES.has(type))) stop("minor_not_allowed", here);
      shape.fields.push({
        at: here,
        field: {
          name: place,
          type,
          label: title!,
          ...(help ? { help } : {}),
          ...(inGroup ? { group: inGroup } : {}),
          ...(unit ? { unit } : {}),
          ...(kind?.decimals !== undefined ? { decimals: kind.decimals } : {}),
          ...(type === "datetime" && zone ? { zone } : {}),
          required: required && needed.has(name),
          ...(minor ? { minor: true as const } : {}),
          ...(kind?.options ? { options: kind.options } : {}),
          ...(kind?.check ? { check: kind.check } : {}),
          ...(hidden ? { sensitive: true as const } : {}),
        },
        ...(kind?.sent ? { sent: kind.sent } : {}),
        nullable: t.nullable || !!kind?.nullable,
        needed: needed.has(name),
        whole: !kind,
        ...(fixed ? { fixed } : {}),
        ...(isEmpty(initial) ? {} : hidden ? { hasDefault: true as const } : { initial }),
        ...(typeof s["x-previous"] === "string" && s["x-previous"].startsWith("/") ? { previousAt: s["x-previous"] } : {}),
      });
    }
  };
  fieldsOf(root, [], true, root.writeOnly === true);
  within(shape.fields.length, FORM_LIMITS.fields, "too_many_fields", []);
  const known = new Set(shape.fields.flatMap((f) => [f.field.name, pointer(f.at.slice(0, -1))].filter(Boolean)));
  for (const m of marks) if (!known.has(m)) stop("sensitive_unknown", steps(m));
  // Two fields with one label are told apart by their names.
  const shown = new Map<string, number>();
  const labelled = (f: FieldShape) => seen(`${f.field.group ?? ""}: ${f.field.label}`);
  for (const f of shape.fields) shown.set(labelled(f), (shown.get(labelled(f)) ?? 0) + 1);
  for (const f of shape.fields.filter((x) => shown.get(labelled(x))! > 1)) {
    f.field.label = say(`${f.field.label} (${f.at.join(" ")})`);
    within(f.field.label.length, FORM_LIMITS.label, "label_too_long", f.at);
  }
  // With the names too: «Desk», «Desk» and «Desk (a)».
  const told = new Set<string>();
  for (const f of shape.fields) {
    if (told.has(labelled(f))) stop("same_label", f.at);
    told.add(labelled(f));
  }
  return shape;
}

/** The kind of field that shows a fixed value: an address stays one. */
function kindOfFixed(s: Json, v: unknown): ReturnType<typeof kindOfValue> {
  const type = formatOf(s);
  const is = typeof v === "string" && type && (ADDRESSES.has(type) || (type === "date" ? isDay(v) : hourOf(v) === v));
  return is ? { type } : kindOfValue(v);
}
/** The kind of field that shows a value whose schema says nothing of it. */
function kindOfValue(v: unknown): Pick<Field, "type" | "check" | "decimals" | "options"> & { sent?: undefined; nullable?: undefined } | null {
  if (typeof v === "string") return { type: v.length > 200 || v.includes("\n") ? "long" : "text" };
  if (typeof v === "number") return { type: "number" };
  return typeof v === "boolean" ? { type: "yesno" } : null;
}

/**
 * The fields of a tool's schema, read when it is saved and when it arrives. `author`: whose words it holds. `sensitive`:
 * the places an administrator marked, as JSON pointers, beside those the schema marks itself (`writeOnly`). `zone`: the
 * organisation's, for hours.
 */
export const formShape = (schema: Json, opts: ShapeOptions, signal?: AbortSignal): Promise<ShapeResult> => inTurn(() => shapeNow(schema, opts), signal);
interface ShapeOptions {
  author: Author;
  sensitive?: readonly string[];
  zone?: string;
  left?: TimeLeft;
}
function shapeNow(schema: Json, opts: ShapeOptions): ShapeResult {
  if (opts.author !== "page" && !TRUSTED.has(opts.author)) return refused("unknown_author", []);
  const marks = new Set(opts.sensitive);
  const read = checkInTime(
    schema,
    (): ShapeResult => {
      try {
        return readShape(schema, marks, opts.author, opts.zone);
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
  /** The form was made by a release that kept it otherwise: the question is to be put again. */
  | "changed"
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
    const sent = new Map(f.sent);
    if (type === "choices") {
      if (!Array.isArray(v) || v.some((x) => x === null || typeof x === "object")) return { problem: "option" };
      const all = v.map(String);
      return all.every((x) => sent.has(x)) && new Set(all).size === all.length ? { sent: all.map((x) => sent.get(x)), shown: all } : { problem: "option" };
    }
    return typeof v !== "object" && sent.has(String(v)) ? { sent: sent.get(String(v)), shown: String(v) } : { problem: "option" };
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
    const code = i.code ?? "";
    const limit = Object.hasOwn(REASONS, code) ? REASONS[code] : undefined;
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
  /** Said where the schema has a value the card does not show: what is left out may get one of the system's own. */
  ownValue: string;
  /** The card's warning where a text of an outside party speaks of a password or a payment card: not to write one here. */
  noKeys: string;
  /** Above the arguments the schema lets in without naming them: «not declared by the tool». */
  undeclared: string;
}
export type FormHead = Omit<Form, "v" | "fields">;
/** The shape of `BuiltForm` as it is stored between the question and its answer: raised when it changes. */
const BUILT_VERSION = 1;
/** A form put to a person, with the arguments behind it. Plain data: it may be stored as JSON while the question waits. */
export interface BuiltForm {
  kind: "form";
  version: number;
  form: Form;
  shape: FormShape;
  /** What is sent as it stands: the proposed values, cleaned, with the definition's own. */
  args: Json;
  /** Arguments the schema does not declare, as JSON pointers: not sent, for the model to be told. Only names fit to show. */
  dropped: string[];
  /** How many more there were: a name is anybody's text, and may be long, hidden, or a card number. */
  droppedMore: number;
}
/** `invalid`: the arguments do not fit and nothing on the form could mend them: the model is told, as without a form. */
export type FormResult = BuiltForm | Refused | { kind: "invalid"; issues: FieldIssue[] };

/** A part of the schema by its place among the arguments, one object deep, as fields are. */
function schemaAt(root: Json, at: readonly string[]): unknown {
  let s: unknown = root;
  for (const name of at) {
    const o = typed(behind(s, root).s, root).s;
    s = own(o.properties, name) ?? o.additionalProperties;
  }
  return s;
}
/** The value a schema has of its own, also behind its references. */
function defaultOf(raw: unknown, root: Json): unknown {
  let s = raw;
  for (let i = 0; i < DEPTH_MAX && isObject(s); i++) {
    if (s.default !== undefined || typeof s.$ref !== "string") return s.default;
    const [map, name] = steps(s.$ref.slice(1));
    s = own(own(root, map!), name!);
  }
  return undefined;
}
/** Whether a structure leaves out something for which its schema has a value: the tool may put that in. */
function leavesOut(raw: unknown, value: unknown, root: Json): boolean {
  const open = [{ s: raw, v: value, deep: 0 }];
  for (let n = 0; open.length; n++) {
    const { s, v, deep } = open.pop()!;
    if (n > NODES_MAX || deep > DEPTH_MAX) return true;
    if (!isObject(s) || !v || typeof v !== "object") continue;
    if (typeof s.$ref === "string") {
      const [map, name] = steps(s.$ref.slice(1));
      open.push({ s: own(own(root, map!), name!), v, deep: deep + 1 });
    }
    for (const k of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(s[k])) for (const x of s[k]) open.push({ s: x, v, deep: deep + 1 });
    if (Array.isArray(v)) for (const x of v) open.push({ s: s.items, v: x, deep: deep + 1 });
    else
      for (const [name, x] of Object.entries(isObject(s.properties) ? s.properties : {})) {
        const inside = own(v, name);
        if (inside === undefined && !isEmpty(defaultOf(x, root))) return true;
        open.push({ s: x, v: inside, deep: deep + 1 });
      }
  }
  return false;
}

/**
 * The form of one call. An argument the schema does not declare is dropped (`args` never has it, `dropped` names it or `droppedMore` counts it). Each
 * proposed value is `read`, from the assistant: nothing here can tell that it is the person's own. One fixed in a definition
 * of ours, or an approved one, is `checked`; one that is needed and absent, or does not pass, is `missing`. An optional
 * field without a value is on a form to fill in and not on a confirmation. A field whose schema has a value of its own is
 * needed once shown, unless it takes null: left out, the tool would put that value back unseen. `answer`: what the tool's
 * reading call gave, for the present values.
 */
export const buildForm = (shape: FormShape, head: FormHead, input: unknown, words: FormWords, opts: BuildOptions = {}, signal?: AbortSignal): Promise<FormResult> =>
  inTurn(() => buildNow(shape, head, input, words, opts), signal);
interface BuildOptions {
  answer?: unknown;
  left?: TimeLeft;
}
function buildNow(shape: FormShape, head: FormHead, input: unknown, words: FormWords, opts: BuildOptions): FormResult {
  const notValid = (at: readonly string[]): FormResult => ({ kind: "invalid", issues: [{ path: pointer(at), reason: "not_valid" }] });
  // A model's arguments that were no JSON come under this name (models/openaiCompatible.ts).
  if (!isObject(input) || Object.hasOwn(input, "__invalid_json")) return notValid([]);
  const large = refusedSize(input);
  if (large) return large;
  // A form to fill in shows every field; one to confirm or approve, what is sent.
  const every = head.purpose === "fill" || head.purpose === "request";
  const given = clean(input, cleanProposed) as Json;
  // Once cleaned: taking a character out may make such a name, never unmake one.
  const bad = refusedNames(given);
  if (bad) return bad;
  const args: Json = {};
  const fields: Field[] = [];
  const places: { name: string; at: string[]; type: Field["type"]; whole: boolean }[] = [];
  const issues: FieldIssue[] = [];
  const failed = new Set<string>();
  /** The fields that show the schema's own value, and whether the tool needs them. */
  const schemas = new Map<string, boolean>();
  const dropped: string[] = [];
  let droppedMore = 0;
  const say = wordsOf(shape.author);

  /** The objects that are sent: proposed, or needed. */
  const begun = new Set<string>();
  for (const o of shape.objects) {
    const v = o.at.length ? valueAt(given, o.at) : given;
    if (v !== undefined && v !== null && !isObject(v)) return notValid(o.at);
    if (!o.required && !isObject(v)) continue;
    begun.add(pointer(o.at));
    if (o.at.length) put(args, o.at, {});
  }
  const listed: { f: FieldShape; let_in: boolean }[] = shape.fields.map((f) => ({ f, let_in: false }));
  const declared = new Set([...shape.fields, ...shape.objects].map((x) => pointer(x.at)));
  const told = new Set(shape.fields.map((f) => seen(f.field.label).toLowerCase()));
  for (const o of shape.objects) {
    const inside = o.at.length ? valueAt(given, o.at) : given;
    if (!isObject(inside)) continue;
    for (const [name, v] of Object.entries(inside)) {
      const at = [...o.at, name];
      if (declared.has(pointer(at)) || v === undefined) continue;
      if (!o.open) {
        if (isVisibleLine(name) && name.length <= FORM_LIMITS.label && !forbiddenText(name)) dropped.push(pointer(at));
        else droppedMore++;
        continue;
      }
      const bare = cleanLine(name.replace(SIGNS, ""));
      if (!isVisibleLine(name) || !bare) return refused("hidden_name", at);
      // By its place too where the name alone could pass for another field, or is not all it says.
      const label = o.at.length || bare !== name || told.has(seen(bare).toLowerCase()) ? `${bare} (${pointer(at).replace(SIGNS, "")})` : bare;
      if (label.length > FORM_LIMITS.label) return refused("label_too_long", at);
      if (told.has(seen(label).toLowerCase())) return refused("same_label", at);
      told.add(seen(label).toLowerCase());
      const asks = forbiddenAsk(name);
      if (asks) return refused(asks, at);
      const kind = kindOfValue(v);
      listed.push({ let_in: true, f: { at, nullable: true, needed: false, whole: !kind, field: { name: pointer(at), type: kind?.type ?? "long", label, group: words.undeclared, required: false } } });
    }
  }

  // An optional object nobody proposed is offered with all its fields or not at all: on a form to fill in, or to ask for
  // what the assistant may not propose; not when it needs something nobody can write here, or it could not be completed.
  const offered = new Set<string>();
  for (const o of shape.objects) {
    const its = shape.fields.filter((f) => same(f.at.slice(0, -1), o.at));
    if (begun.has(pointer(o.at)) || head.purpose === "approve" || !(every || its.some((f) => f.field.sensitive))) continue;
    if (!its.some((f) => f.needed && (f.fixed || f.whole))) offered.add(pointer(o.at));
  }
  // And one the tool has a value for is named, above its fields.
  const unsaid = new Map(shape.objects.filter((o) => o.hasDefault && !begun.has(pointer(o.at))).map((o) => [pointer(o.at), o.group!]));
  for (const { f, let_in } of listed) {
    const inside = pointer(f.at.slice(0, -1));
    if (unsaid.has(inside)) fields.push({ name: inside, type: "long", label: unsaid.get(inside)!, required: false, readOnly: true, note: words.ownValue });
    unsaid.delete(inside);
    if (begun.has(inside)) {
      const no = ask(f, let_in);
      if (no) return no;
    } else if (offered.has(inside) && !f.fixed && !f.whole) offer(f);
  }
  /** A field of an object nobody proposed: open and empty, for the person to begin it. */
  function offer(f: FieldShape): void {
    const field: Field = { ...f.field, required: false };
    if (!f.field.sensitive && f.initial !== undefined && !f.nullable) field.note = words.ownValue;
    fields.push(field);
    places.push({ name: field.name, at: f.at, type: field.type, whole: false });
  }
  function ask(f: FieldShape, let_in: boolean): Refused | null {
    const name = f.field.name;
    const needed = f.field.required || f.needed;
    const required = needed || ((f.initial !== undefined || !!f.hasDefault) && !f.nullable && !f.fixed && !f.whole);
    const proposed = valueAt(given, f.at);
    const held = shape.read !== undefined && f.previousAt !== undefined ? valueAt(opts.answer, steps(f.previousAt)) : undefined;
    if (typeof held === "string" && held.length > FORM_LIMITS.long) return refused("too_large", f.at);
    // A structure has no field that would show it (and is not gone through: it may be of any depth).
    const previous = held === undefined || (held !== null && typeof held === "object") ? undefined : (clean(held, cleanProposed) as FieldValue);
    if (f.field.sensitive) {
      // Never looked at: neither what the model wrote nor what the system holds goes any further than here.
      fields.push({ ...f.field, required, ...(required ? { state: "missing" as const } : {}), ...(isBlank(previous) ? {} : { replaces: true as const }) });
      places.push({ name, at: f.at, type: f.field.type, whole: false });
      return null;
    }
    const was = refusedValues(previous, f.at);
    if (was) return was;
    const nothing = proposed === undefined || (proposed === null && !f.nullable) || (needed && isBlank(proposed) && !(proposed === null && f.nullable));
    const fromFixed = f.fixed && (needed || !nothing);
    const value = fromFixed ? f.fixed!.value : nothing ? f.initial : proposed;
    const field: Field = { ...f.field, required, ...(let_in || f.whole || f.fixed ? { readOnly: true as const } : {}) };
    if (previous !== undefined && previous !== null) field.previous = shownPrevious(f, previous);
    if (value === undefined) {
      if (required && field.readOnly) issues.push({ path: name, reason: "required" });
      if (required) field.state = "missing";
      else if (!every || field.readOnly) return null;
    } else {
      if (nothing && !fromFixed) schemas.set(name, needed);
      const long = f.field.type === "text" && f.field.check?.maxLength === undefined && typeof value === "string" && (value.length > 200 || value.includes("\n"));
      if (long) field.type = "long";
      if (typeof value === "string" && value.length > FORM_LIMITS.long) return refused("too_large", f.at);
      const v = f.whole ? { sent: value, shown: wholeText(value) } : valueFor(long ? { ...f, field: { ...f.field, type: "long" } } : f, value, shape.zone);
      if ("problem" in v) {
        if (field.readOnly && !schemas.has(name)) issues.push({ path: name, reason: v.problem });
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
        // Fixed in a definition nobody approved, it is one more value to verify.
        field.state = f.fixed && TRUSTED.has(shape.author) ? "checked" : "read";
        if (field.state === "read") field.source = nothing || f.fixed ? { kind: "system", label: cleanLine(head.party.name) } : { kind: "conversation", label: words.assistant };
        const notes = [
          ...(!nothing && !f.fixed && !same(plainEnds(valueAt(input, f.at) ?? null), plainEnds(proposed)) ? [words.cleaned] : []),
          ...(f.whole && leavesOut(schemaAt(shape.schema, f.at), value, shape.schema) ? [words.ownValue] : []),
        ];
        if (notes.length) field.note = notes.join(" ");
      }
    }
    fields.push(field);
    places.push({ name, at: f.at, type: field.type, whole: !!field.readOnly });
    return null;
  }
  const check = (): void => {
    for (const i of schemaIssues(shape, places, args, opts.left)) {
      const place = places.find((p) => p.name === i.field);
      const mine = place && (!place.whole || schemas.has(place.name));
      if (mine && valueAt(args, place.at) === undefined) continue;
      if (mine) failed.add(place.name);
      else if (!issues.some((x) => x.path === i.path)) issues.push({ path: i.path, reason: i.reason });
    }
  };
  check();
  if (issues.length) return { kind: "invalid", issues };
  for (const field of fields.filter((x) => failed.has(x.name))) {
    drop(args, steps(field.name));
    delete field.value;
    delete field.source;
    delete field.note;
    delete field.state;
    // The schema's own value does not pass its own rules: it cannot be shown, and the tool may still put it in.
    if (schemas.has(field.name)) {
      field.required = schemas.get(field.name)!;
      if (field.required && field.readOnly) return { kind: "invalid", issues: [{ path: field.name, reason: "required" }] };
      if (!field.required) {
        field.note = words.ownValue;
        continue;
      }
    }
    field.state = "missing";
  }
  dropEmpty(shape, args);
  if (fields.length > FORM_LIMITS.fields) return refused("too_many_fields", []);
  const ours = cleanHead(head) as FormHead;
  // The definition's texts above the fields. A tool may well be called «Reset the password»: its title only warns.
  const asked = shape.author === "console" ? null : forbiddenAsk(text(head.message), text(head.submit));
  if (asked && shape.author !== "approved") return refused(asked, []);
  if (shape.warned || asked || (shape.author !== "console" && forbiddenAsk(text(head.title)))) ours.warning = [ours.warning, words.noKeys].filter(Boolean).join(" ");
  // The definition's words among them, as its fields' are.
  for (const k of ["title", "message", "submit"] as const) if (ours[k] !== undefined) ours[k] = say(ours[k]);
  const form: Form = { ...ours, v: FORM_VERSION, fields };
  if (Buffer.byteLength(JSON.stringify(form)) > FORM_LIMITS.questionBytes) return refused("too_large", []);
  return { kind: "form", version: BUILT_VERSION, form, shape, args, dropped, droppedMore };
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
  if (built.version !== BUILT_VERSION) return no([{ path: "", reason: "changed" }]);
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
  /** Left out, where the schema has a value of its own. */
  const empty: { at: string[]; f: FieldShape }[] = [];
  for (const field of form.fields) {
    // Only says that the tool has a value for the whole object: its fields follow.
    if (shape.objects.some((o) => pointer(o.at) === field.name)) continue;
    const at = steps(field.name);
    places.push({ name: field.name, at, type: field.type });
    const f = shape.fields.find((x) => x.field.name === field.name);
    let value: unknown;
    if (Object.hasOwn(values, field.name)) {
      const written = clean(values[field.name]);
      if (!(isBlank(written) && !(written === null && f!.nullable && field.required))) {
        const v = valueFor({ ...f!, field }, written, shape.zone);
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
      } else if (written === null && f!.nullable && field.required) value = null;
    } else value = valueAt(built.args, at);
    if (value !== undefined) put(args, at, value);
    else if (field.required) details.push({ path: field.name, reason: "required" });
    else if (f && (f.initial !== undefined || f.hasDefault)) empty.push({ at, f });
  }
  // Said to be empty, where the schema takes null; a sensitive one has no note that tells of the tool's own value, so it
  // is needed. Not in an object that is not sent.
  const goes = (at: string[]): boolean => !isEmpty(valueAt(args, at)) || shape.objects.some((o) => o.required && same(o.at, at));
  for (const { at, f } of empty.filter((x) => goes(x.at.slice(0, -1)))) {
    if (f.nullable) put(args, at, null);
    else if (f.field.sensitive) details.push({ path: f.field.name, reason: "required" });
  }
  dropEmpty(shape, args);
  for (const i of schemaIssues(shape, places, args, left)) if (!details.some((d) => d.path === (i.field ?? i.path))) details.push({ path: i.field ?? i.path, reason: i.reason });
  return details.length ? no(details) : { ok: true, args };
}

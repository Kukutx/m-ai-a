import vm from "node:vm";
import { z } from "zod";

/**
 * How long the checks of tools' schemas and arguments may take, in ms. A schema can come from anywhere (an action, an
 * MCP server, the visitor's page), and it decides how long reading it and checking a value against it takes. The checks
 * run on the server's one thread. A good check of a schema already read takes well under a millisecond, reading an
 * ordinary schema a few, one of the largest a page may send (16,000 characters) about 10 to 25.
 */
export const CHECK_LIMITS = {
  /** One schema read, or one call's arguments checked: far above a good one, so that a loaded machine refuses none. */
  one: 500,
  /** The same, once a check against that schema ran out of its own time. */
  again: 100,
  /**
   * All checks of one run's calls to tools that came with the question, which anyone may have written. A question holds
   * 64 KB: reading that much in ordinary schemas and checking 80 calls against them takes about 100, and up to 270 in
   * the first answer after a start.
   */
  pageTools: 300,
  /** All checks of one run's calls to actions and MCP tools, which an administrator chose. */
  otherTools: 1000,
  /** The schemas of one list of tools from an MCP server, read when the list is. */
  toolList: 1000,
  /** Checks that together took longer than this let the thread do other work before the next. */
  held: 50,
} as const;

/** What is left, in ms, of a time several checks share. */
export interface TimeLeft {
  ms: number;
}

/** The thread's own time where Node tells it (from 23.9): what a loaded machine makes a check wait is not counted. */
const spentMs: () => number =
  typeof process.threadCpuUsage === "function"
    ? () => {
        const t = process.threadCpuUsage();
        return (t.user + t.system) / 1000;
      }
    : () => performance.now();

/** What limits a value. */
const LIMITS = [
  "type", "enum", "const", "anyOf", "oneOf", "allOf", "properties", "required", "additionalProperties", "patternProperties", "propertyNames", "minProperties", "maxProperties",
  "items", "prefixItems", "minItems", "maxItems", "uniqueItems", "contains", "minContains", "maxContains", "minLength", "maxLength", "pattern", "format",
  "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
];
/** Where a schema holds others: one, a list of them, or some by name. */
const INSIDE = ["items", "prefixItems", "additionalItems", "additionalProperties", "contains", "propertyNames", "contentSchema", "allOf", "anyOf", "oneOf"];
const INSIDE_BY_NAME = ["properties", "patternProperties", "$defs", "definitions"];

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
/** Every schema inside `root` that has a reference and limits beside it, each once. */
function limitedRefs(root: Json): Json[] {
  const found: Json[] = [];
  const seen = new Set<unknown>([root]);
  for (const s of seen) {
    if (!isObject(s)) continue;
    if (typeof s.$ref === "string" && LIMITS.some((k) => s[k] !== undefined)) found.push(s);
    for (const k of INSIDE) for (const x of [s[k]].flat()) seen.add(x);
    for (const k of INSIDE_BY_NAME) if (isObject(s[k])) for (const x of Object.values(s[k])) seen.add(x);
  }
  return found;
}
/**
 * The schema with what stands beside a `$ref` as a limit of its own (`allOf`), as JSON Schema has it since 2019-09: zod
 * reads the reference and passes over the rest. The same schema when there is none, or by the drafts where a reference
 * stands alone.
 */
export function limitsBesideRefs(root: Json): Json {
  if (/draft-0[3-7]\//.test(typeof root.$schema === "string" ? root.$schema : "") || !limitedRefs(root).length) return root;
  const typeOf = (s: unknown): unknown => {
    for (let i = 0; i < 32 && isObject(s); i++) {
      if (s.type !== undefined || typeof s.$ref !== "string") return s.type;
      const [, map, name] = s.$ref.split("/").map((x) => x.replaceAll("~1", "/").replaceAll("~0", "~"));
      const names = map && Object.hasOwn(root, map) ? root[map] : undefined;
      s = isObject(names) && name && Object.hasOwn(names, name) ? names[name] : undefined;
    }
    return undefined;
  };
  const copy = JSON.parse(JSON.stringify(root)) as Json;
  for (const s of limitedRefs(copy)) {
    const type = typeOf({ $ref: s.$ref });
    const beside = LIMITS.filter((k) => s[k] !== undefined);
    // The reference's own type, said again.
    if (beside.length === 1 && s.type !== undefined && JSON.stringify(s.type) === JSON.stringify(type)) continue;
    // Limits are read by their type: without one here, it is the reference's.
    const limits: Json = type !== undefined && s.type === undefined ? { type } : {};
    for (const k of beside) {
      limits[k] = s[k];
      delete s[k];
    }
    s.allOf = [{ $ref: s.$ref }, limits];
    delete s.$ref;
  }
  return copy;
}

const cache = new WeakMap<object, z.ZodType[] | null>();

/**
 * Compile a JSON Schema into validators, all of which a value must pass; null when the schema uses unsupported features.
 * One, of the schema as it came; with limits beside a reference, also one of the schema as `limitsBesideRefs` writes it:
 * that reading alone may let in what the first refuses (a definition's `additionalProperties: false`, say).
 */
function compileSchema(schema: Record<string, unknown>): z.ZodType[] | null {
  if (cache.has(schema)) return cache.get(schema)!;
  // A registry of its own: zod's global one keeps every schema with an `id` for as long as the server runs.
  const read = (s: Record<string, unknown>): z.ZodType[] => [z.fromJSONSchema(s as never, { registry: z.registry() })];
  let v: z.ZodType[] | null = null;
  try {
    v = read(schema);
    const limited = limitsBesideRefs(schema);
    if (limited !== schema) v = [...v, ...read(limited)];
  } catch {
    // Unsupported; or only what stands beside a reference is, and the first reading holds alone.
  }
  cache.set(schema, v);
  return v;
}

/** Schemas a check against which ran out of its own time. */
const outOfTime = new WeakSet<object>();

/** One context for every check, made once: making one takes longer than a check. */
const context = vm.createContext(Object.create(null) as { check?: (() => unknown) | undefined });
const runCheck = new vm.Script("check()");

/** What `check` returns, or null when it did not end in time: the limit also stops a regular expression half way. */
function inTime<T extends object>(check: () => T, limitMs: number): T | null {
  context.check = check;
  try {
    return runCheck.runInContext(context, { timeout: limitMs }) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return null;
    throw err;
  } finally {
    context.check = undefined;
  }
}

/**
 * `check` of a schema within the limit of one and what is `left`; null when it did not end in time. Whatever reads a
 * tool's schema goes through here (runs/form.ts too).
 */
export function checkInTime<T extends object>(schema: object, check: () => T, left?: TimeLeft): T | null {
  const own = outOfTime.has(schema) ? CHECK_LIMITS.again : CHECK_LIMITS.one;
  const limit = Math.min(own, left?.ms ?? Infinity);
  if (limit <= 0) return null;
  const before = spentMs();
  const r = inTime(check, Math.ceil(limit));
  if (left) left.ms -= spentMs() - before;
  if (!r) {
    // Not when it was the little that was left of the shared time: that says nothing about this schema.
    if (limit === own) outOfTime.add(schema);
    // Stopped half way, so not used again: the next check compiles a new one.
    cache.delete(schema);
  }
  return r;
}

/** Validate tool arguments. Returns an error message for the model, or null when valid. `onSlow`: the check ran out of time. */
export function validateArguments(schema: Record<string, unknown>, input: unknown, onSlow?: () => void, left?: TimeLeft): string | null {
  if (input && typeof input === "object" && "__invalid_json" in input) return "arguments were not valid JSON";
  const issues = argumentIssues(schema, input, onSlow, left);
  return issues && issuesText(issues);
}

/** Problems of tool arguments as one line. */
export function issuesText(issues: z.core.$ZodIssue[]): string {
  return issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

/**
 * The first problems of tool arguments (five, or `most`), or null when they are valid or the schema cannot be checked. A
 * check that runs out of time, or has no end (a schema that refers to itself), is a problem of its own: the call is refused.
 */
export function argumentIssues(schema: Record<string, unknown>, input: unknown, onSlow?: () => void, left?: TimeLeft, most = 5): z.core.$ZodIssue[] | null {
  const refused = (why: string): z.core.$ZodIssue[] => [{ code: "custom", path: [], input, message: `the arguments ${why} the tool's parameters; the tool was not called` }];
  const r = checkInTime(
    schema,
    () => {
      try {
        // The list of problems is made when it is first read: here, within the limit. Each once, whoever finds it.
        const issues = new Map((compileSchema(schema) ?? []).flatMap((c) => c.safeParse(input).error?.issues ?? []).map((i) => [JSON.stringify([i.path, i.message]), i]));
        return { issues: issues.size ? [...issues.values()].slice(0, most) : null };
      } catch {
        // Out of stack, when the schema leads back to itself without reading any more of the value; two parts of it that
        // hold together and put different values where one is left out; a value of it that cannot be named in a message.
        // Anyone may have written the schema: none ends the run.
        return { issues: refused("cannot be checked against") };
      }
    },
    left,
  );
  if (r) return r.issues;
  onSlow?.();
  return refused("take too long to check against");
}

/** True when the schema can be compiled, in time (used to reject bad action definitions early, and to mark MCP tools). */
export function isSupportedSchema(schema: Record<string, unknown>, left?: TimeLeft): boolean {
  return checkInTime(schema, () => ({ ok: compileSchema(schema) !== null }), left)?.ok ?? false;
}

/** What checks held the thread, those of all runs together, since other work last had its turn. */
let heldMs = 0;
/** While other work has its turn: the checks that come meanwhile wait for it. */
let othersTurn: Promise<void> | null = null;

/**
 * Runs `check` (a check above) when the thread is free for it. All runs share one thread: once checks have held it for
 * CHECK_LIMITS.held, other work gets its turn before the next check, whichever run that is of. Rejects, with the check
 * not made, when `signal` was aborted meanwhile.
 */
export async function inTurn<T>(check: () => T, signal?: AbortSignal): Promise<T> {
  // More than one may have waited: the first to go on may have held the thread again.
  while (othersTurn) await othersTurn;
  signal?.throwIfAborted();
  const started = performance.now();
  try {
    return check();
  } finally {
    heldMs += performance.now() - started;
    if (heldMs > CHECK_LIMITS.held) {
      heldMs = 0;
      // Twice: the first may come before the timers and the network had their turn.
      othersTurn = new Promise((done) =>
        setImmediate(() =>
          setImmediate(() => {
            othersTurn = null;
            done();
          }),
        ),
      );
    }
  }
}

/** The checks of the arguments of one run's tool calls: the time they share, and one warning for all of them. */
export class RunChecks {
  private readonly page: TimeLeft = { ms: CHECK_LIMITS.pageTools };
  private readonly other: TimeLeft = { ms: CHECK_LIMITS.otherTools };
  private warned = false;

  /** `onSlow`: called once, with the first tool a call to which could not be checked in time. */
  constructor(private readonly onSlow: (tool: string) => void) {}

  /** As validateArguments, in turn with the checks of other runs; `signal`: the run's. */
  validate(tool: { name: string; parameters: Record<string, unknown>; kind: "builtin" | "action" | "client" | "mcp" }, input: unknown, signal?: AbortSignal): Promise<string | null> {
    const slow = () => {
      if (!this.warned) this.onSlow(tool.name);
      this.warned = true;
    };
    // The schemas of built-in tools are ours: they take no time from the others, and are not refused for them.
    const left = tool.kind === "builtin" ? undefined : tool.kind === "client" ? this.page : this.other;
    return inTurn(() => validateArguments(tool.parameters, input, slow, left), signal);
  }
}

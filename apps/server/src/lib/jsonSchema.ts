import vm from "node:vm";
import { z } from "zod";

const cache = new WeakMap<object, z.ZodType | null>();

/** Compile a JSON Schema into a validator; null when the schema uses unsupported features. */
export function compileSchema(schema: Record<string, unknown>): z.ZodType | null {
  if (cache.has(schema)) return cache.get(schema)!;
  let v: z.ZodType | null = null;
  try {
    v = z.fromJSONSchema(schema as never);
  } catch {
    v = null;
  }
  cache.set(schema, v);
  return v;
}

/**
 * The time the check of one call's arguments may take. A tool's schema can bring its own regular expressions (`pattern`,
 * `patternProperties`), and how long one runs depends on the text. A good call needs well under a millisecond: the limit
 * is far above it, so that a loaded machine does not refuse one.
 */
const CHECK_LIMIT_MS = 500;
/** The limit once a check of the same schema ran out of time (the schema of an action is read anew for each run). */
const CHECK_LIMIT_AFTER_MS = 100;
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

/** Validate tool arguments. Returns an error message for the model, or null when valid. `onSlow`: the check ran out of time. */
export function validateArguments(schema: Record<string, unknown>, input: unknown, onSlow?: () => void): string | null {
  if (input && typeof input === "object" && "__invalid_json" in input) return "arguments were not valid JSON";
  const issues = argumentIssues(schema, input, onSlow);
  return issues && issuesText(issues);
}

/** Problems of tool arguments as one line. */
export function issuesText(issues: z.core.$ZodIssue[]): string {
  return issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

/**
 * The first five problems of tool arguments, or null when they are valid or the schema cannot be checked. A check that
 * runs out of time is a problem of its own: the call is refused.
 */
export function argumentIssues(schema: Record<string, unknown>, input: unknown, onSlow?: () => void): z.core.$ZodIssue[] | null {
  const r = inTime(() => compileSchema(schema)?.safeParse(input) ?? { success: true as const }, outOfTime.has(schema) ? CHECK_LIMIT_AFTER_MS : CHECK_LIMIT_MS);
  if (!r) {
    outOfTime.add(schema);
    // Stopped half way, so not used again: the next check compiles a new one.
    cache.delete(schema);
    onSlow?.();
    return [{ code: "custom", path: [], input, message: "a value takes too long to check against the tool's parameters; the tool was not called" }];
  }
  return r.success ? null : r.error.issues.slice(0, 5);
}

/** True when the schema can be compiled (used to reject bad action definitions early). */
export function isSupportedSchema(schema: Record<string, unknown>): boolean {
  return compileSchema(schema) !== null;
}

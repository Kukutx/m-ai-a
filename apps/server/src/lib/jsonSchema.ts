import vm from "node:vm";
import { readSchema, type ArgumentIssue, type Check, type Unread } from "./schemaValidator.js";

/**
 * How long the checks of tools' schemas and arguments may take, in ms. A schema can come from anywhere (an action, an
 * MCP server, the visitor's page), and it decides how long reading it and checking a value against it takes. The checks
 * run on the server's one thread. A good check of a schema already read takes well under a millisecond, and so does
 * reading an ordinary schema; reading one of the largest a page may send (16,000 characters) about 5.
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

const cache = new WeakMap<object, Check | Unread>();

function read(schema: Record<string, unknown>): Check | Unread {
  const r = cache.get(schema) ?? readSchema(schema);
  cache.set(schema, r);
  return r;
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
export function issuesText(issues: ArgumentIssue[]): string {
  return issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

/**
 * The first problems of tool arguments (five, or `most`), or null when they are valid. A schema that cannot be read, and a
 * check that runs out of time or has no end (a schema that refers to itself), are problems of their own: the call is refused.
 */
export function argumentIssues(schema: Record<string, unknown>, input: unknown, onSlow?: () => void, left?: TimeLeft, most = 5): ArgumentIssue[] | null {
  const refused = (why: string): ArgumentIssue[] => [{ code: "custom", path: [], message: `${why}; the tool was not called` }];
  const r = checkInTime(
    schema,
    () => {
      try {
        const check = read(schema);
        return { issues: typeof check === "function" ? check(input, most) : refused(`the server cannot read the tool's parameters (${check.unread}), so no arguments are right: go on without this tool`) };
      } catch {
        // Out of stack, when the schema leads back to itself without reading any more of the value. Anyone may have written
        // it: that does not end the run.
        return { issues: refused("the arguments cannot be checked against the tool's parameters") };
      }
    },
    left,
  );
  if (r) return r.issues;
  onSlow?.();
  return refused("the arguments take too long to check against the tool's parameters");
}

/**
 * Where a tool's schema cannot be read, so that every call is refused: the place of the keyword in it, or `time` when
 * reading does not end in time; null when it can be read. For whoever wrote or chose the tool.
 */
export function unreadSchema(schema: Record<string, unknown>, left?: TimeLeft): string | null {
  const r = checkInTime(schema, () => ({ is: read(schema) }), left);
  return !r ? "time" : typeof r.is === "function" ? null : r.is.unread;
}

/** True when the schema can be read, in time (used to reject bad action definitions early, and to mark MCP tools). */
export const isSupportedSchema = (schema: Record<string, unknown>, left?: TimeLeft): boolean => unreadSchema(schema, left) === null;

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

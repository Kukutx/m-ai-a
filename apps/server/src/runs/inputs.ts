import { createHash, createHmac } from "node:crypto";
import type { Sql } from "../db/pool.js";
import { newId } from "../lib/ids.js";

/**
 * Questions a run puts to the widget (tool.input_required: confirm an action, or run a page tool) and their answers.
 * An answer applies to the call it was given for: the call's id in the run, the tool, the exact arguments shown and
 * the tool's version. It is accepted once, until the question expires, and the run takes it once. What it said is kept
 * only until then: the row stays with empty data (`{}`), which says that there was an answer.
 */

/** What an answer is bound to, besides the call's id. */
export interface CallBinding {
  name: string;
  /** sha256 of the arguments as canonical JSON. */
  argsDigest: string;
  /** The tool's version when it was asked (RunTool.version). */
  version: string;
}

/** JSON with object keys sorted at every level: the same arguments give the same text, whatever the order of their keys. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonicalJson(x))).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** sha256 of a value as canonical JSON, hex. */
export function digestOf(v: unknown): string {
  return createHash("sha256").update(canonicalJson(v)).digest("hex");
}

/**
 * A call's arguments as an answer keeps them, to know the same call again: not in the clear, and keyed with the
 * installation's secret and the conversation, so that a short value (a phone number, a tax code) cannot be found by
 * trying them all, nor the same one be seen in two conversations.
 */
export function argsMac(key: Buffer, conversationId: string, input: unknown): string {
  return createHmac("sha256", key).update(`call-arguments\n${conversationId}\n${canonicalJson(input)}`).digest("hex");
}

export function bindingOf(name: string, input: Record<string, unknown>, version: string): CallBinding {
  return { name, argsDigest: digestOf(input), version };
}

/**
 * The id a tool call has in the run's events and answers: the provider's id when it gives a usable one, made unique in
 * the run whatever the provider sent (none, the same id twice, an id of an earlier step, two ids that meet once trimmed).
 * `used` holds the ids given so far in the run.
 */
export function runCallId(providerId: string, used: Set<string>): string {
  const own = providerId.replace(/[^A-Za-z0-9_-]/g, "").slice(-40);
  let id = own ? `call_${own}` : newId("call");
  while (used.has(id)) id = newId("call");
  used.add(id);
  return id;
}

/** Records a question before it is asked. False when the run already has a call with this id (nothing is asked then). */
export async function recordQuestion(sql: Sql, runId: string, callId: string, b: CallBinding, timeoutMs: number): Promise<boolean> {
  const rows = await sql`
    INSERT INTO run_inputs (run_id, call_id, data, tool_name, args_digest, tool_version, expires_at)
    VALUES (${runId}, ${callId}, NULL, ${b.name}, ${b.argsDigest}, ${b.version}, now() + make_interval(secs => ${timeoutMs / 1000}))
    ON CONFLICT DO NOTHING RETURNING call_id`;
  return rows.length > 0;
}

/**
 * Stores the widget's answer to a recorded question. `accepted`; `answered` (it already has one); `closed` (it expired or
 * the run stopped waiting for it); `unknown` (the run recorded no such question).
 */
export async function answerQuestion(sql: Sql, runId: string, callId: string, data: Record<string, unknown>): Promise<"accepted" | "answered" | "closed" | "unknown"> {
  const rows = await sql`
    UPDATE run_inputs SET data = ${sql.json(data as never)}, answered_at = now()
    WHERE run_id = ${runId} AND call_id = ${callId} AND tool_name IS NOT NULL
      AND data IS NULL AND taken_at IS NULL AND expires_at > now()
    RETURNING call_id`;
  if (rows.length) return "accepted";
  const [r] = await sql<{ answered: boolean }[]>`
    SELECT data IS NOT NULL AS answered FROM run_inputs WHERE run_id = ${runId} AND call_id = ${callId}`;
  if (!r) return "unknown";
  return r.answered ? "answered" : "closed";
}

/** Takes the answer to a question, once, if it was given for this very call; null otherwise. The row keeps none of it. */
export async function takeAnswer(sql: Sql, runId: string, callId: string, b: CallBinding): Promise<Record<string, unknown> | null> {
  const rows = await sql<{ data: Record<string, unknown> }[]>`
    WITH answer AS (
      SELECT run_id, call_id, data FROM run_inputs
      WHERE run_id = ${runId} AND call_id = ${callId} AND data IS NOT NULL AND taken_at IS NULL
        AND tool_name = ${b.name} AND args_digest = ${b.argsDigest} AND tool_version = ${b.version}
      FOR UPDATE)
    UPDATE run_inputs i SET taken_at = now(), data = '{}' FROM answer a
    WHERE i.run_id = a.run_id AND i.call_id = a.call_id
    RETURNING a.data`;
  return rows[0]?.data ?? null;
}

/**
 * The run stops waiting: no answer is accepted from now on (one stored before can still be taken). -infinity, not now():
 * an answer that started before and waited for the row sees the closed question when it gets it.
 */
export async function closeQuestion(sql: Sql, runId: string, callId: string): Promise<void> {
  await sql`UPDATE run_inputs SET expires_at = '-infinity' WHERE run_id = ${runId} AND call_id = ${callId} AND data IS NULL`;
}

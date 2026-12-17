import { createHash } from "node:crypto";
import type { Sql } from "../db/pool.js";
import { newId } from "../lib/ids.js";
import type { ToolOutcome } from "./outcome.js";

/**
 * Questions a run puts to the widget (tool.input_required: confirm an action, or run a page tool) and their answers.
 * An answer applies to the call it was given for: the call's id in the run, the tool, the exact arguments shown and
 * the tool's version. It is accepted once, until the question expires, and the run takes it once.
 *
 * Since 1.0.55 (migration 074) the same table is the journal of every call that acts elsewhere (an action, an MCP tool, a
 * page tool), asked or not: a row before it is asked or sent, `started_at` once as it leaves, and its outcome.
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
export async function recordQuestion(sql: Sql, runId: string, callId: string, b: CallBinding, timeoutMs: number, kind: CallKind | null = null): Promise<boolean> {
  const rows = await sql`
    INSERT INTO run_inputs (run_id, call_id, data, tool_name, args_digest, tool_version, expires_at, kind)
    VALUES (${runId}, ${callId}, NULL, ${b.name}, ${b.argsDigest}, ${b.version}, now() + make_interval(secs => ${timeoutMs / 1000}), ${kind})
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
  const [r] = await sql<{ answered: boolean; legacy: boolean }[]>`
    SELECT data IS NOT NULL AS answered, tool_name IS NULL AS legacy FROM run_inputs WHERE run_id = ${runId} AND call_id = ${callId}`;
  if (!r) return "unknown";
  return r.answered || r.legacy ? "answered" : "closed";
}

/** Takes the answer to a question, once, if it was given for this very call; null otherwise. */
export async function takeAnswer(sql: Sql, runId: string, callId: string, b: CallBinding): Promise<Record<string, unknown> | null> {
  const rows = await sql<{ data: Record<string, unknown> }[]>`
    UPDATE run_inputs SET taken_at = now()
    WHERE run_id = ${runId} AND call_id = ${callId} AND data IS NOT NULL AND taken_at IS NULL
      AND tool_name = ${b.name} AND args_digest = ${b.argsDigest} AND tool_version = ${b.version}
    RETURNING data`;
  return rows[0]?.data ?? null;
}

/**
 * The run stops waiting: no answer is accepted from now on (one stored before can still be taken). -infinity, not now():
 * an answer that started before and waited for the row sees the closed question when it gets it.
 */
export async function closeQuestion(sql: Sql, runId: string, callId: string): Promise<void> {
  await sql`UPDATE run_inputs SET expires_at = '-infinity' WHERE run_id = ${runId} AND call_id = ${callId} AND data IS NULL`;
}

/** What a journaled call is: an action, an MCP tool or a page tool. */
export type CallKind = "action" | "mcp" | "client";

/**
 * Journals a call that is not put to the visitor (migration 074): the same row a question has, closed to answers from the
 * start. False when the run already has a row for this call id (the call is then not made).
 */
export async function recordCall(sql: Sql, runId: string, callId: string, b: CallBinding, kind: CallKind): Promise<boolean> {
  const rows = await sql`
    INSERT INTO run_inputs (run_id, call_id, data, tool_name, args_digest, tool_version, expires_at, kind)
    VALUES (${runId}, ${callId}, NULL, ${b.name}, ${b.argsDigest}, ${b.version}, '-infinity', ${kind})
    ON CONFLICT DO NOTHING RETURNING call_id`;
  return rows.length > 0;
}

/**
 * Marks the call as leaving, once, while its run still goes on: false when it was started or ended before, or the run was
 * stopped or ended meanwhile (the call is then not sent).
 */
export async function startCall(sql: Sql, runId: string, callId: string): Promise<boolean> {
  const rows = await sql`
    UPDATE run_inputs SET started_at = now()
    WHERE run_id = ${runId} AND call_id = ${callId} AND started_at IS NULL AND finished_at IS NULL
      AND EXISTS (SELECT 1 FROM runs WHERE id = ${runId} AND status = 'running' AND finished_at IS NULL)
    RETURNING call_id`;
  return rows.length > 0;
}

/**
 * Records how the call ended, and closes it to answers. Once; a real outcome replaces the unknown that the end of its run
 * or the reaper wrote meanwhile (its server stalled, then went on).
 */
export async function finishCall(sql: Sql, runId: string, callId: string, outcome: ToolOutcome): Promise<void> {
  await sql`
    UPDATE run_inputs SET outcome = ${outcome}, finished_at = now(),
      expires_at = CASE WHEN data IS NULL THEN '-infinity'::timestamptz ELSE expires_at END
    WHERE run_id = ${runId} AND call_id = ${callId} AND kind IS NOT NULL AND (finished_at IS NULL OR outcome = 'unknown')`;
}

/**
 * Closes the calls these runs left open (the run ended, or its server stopped, during a call): one that left is unknown,
 * as it may have been done; one that never left (a question not answered yet) is not done. None is sent again.
 */
export async function closeCalls(sql: Sql, runIds: string[]): Promise<number> {
  if (!runIds.length) return 0;
  const rows = await sql`
    UPDATE run_inputs SET outcome = CASE WHEN started_at IS NULL THEN 'not_done' ELSE 'unknown' END, finished_at = now(),
      expires_at = CASE WHEN data IS NULL THEN '-infinity'::timestamptz ELSE expires_at END
    WHERE run_id = ANY(${runIds}) AND kind IS NOT NULL AND finished_at IS NULL
    RETURNING call_id`;
  return rows.length;
}

/**
 * What a site may use to recognise one call (`Idempotency-Key`): the run's id and the call's id in it, as a quoted string
 * (the IETF draft's form). Never sent twice by the server; it ties the site's records to the run's journal.
 */
export const idempotencyKey = (runId: string, callId: string): string => `"${runId}.${callId}"`;

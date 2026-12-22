import type { ClientToolDef, PageContext } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { getAssistant, type MessageRow } from "../db/store.js";
import { messages } from "../i18n/messages.js";
import type { ChatTurn, ImageInput, SourcePassage, ToolCall, ToolResult } from "../models/types.js";
import type { RunJob, RunSubject } from "./executor.js";
import { closeQuestion, takeAnswer, type CallBinding } from "./inputs.js";
import type { RunTimings } from "./timings.js";

/**
 * A question to the visitor (confirm an action, or run a tool of the page) parks its run: the run stores what it needs
 * to go on, frees its place and ends its turn, so a question that waits holds nothing and a restart keeps it. The
 * answer, the question's expiry or a stop continues it, on whichever instance claims it first, with the same run id
 * and event sequence (RunExecutor.start with `resume`).
 *
 * Kept in a row of `run_parks` (migration 077): the question it waits for (`call_id`, whose journal row in run_inputs
 * holds the binding) and what is stored nowhere else (ParkedState). Written at the park into the columns the run fills
 * at its end anyway: its tokens (the usage ledger counts them then), timings, first token and deployment; the answer's
 * text so far and its tools. Read back: the journal row, the run's events (next number, call ids, a handoff requested),
 * the offer of a person, and the rest from the database as at the start.
 *
 * The state holds the model's conversation, personal data like messages.content: the row is deleted when the run is
 * claimed to go on (answer, expiry, stop) and when the run ends in any way (trigger of 077), it goes with the run,
 * so with the conversation and the organization (cascade), and it is never logged.
 */

/** What a parked run needs to go on that is stored nowhere else. */
export interface ParkedState {
  /** The model's conversation so far: history, the question's turn (without images: read again) and the steps, the last with the results it has. */
  transcript: ChatTurn[];
  /** The passages given (citations, and what a later search leaves out). */
  sources: SourcePassage[];
  /** The handoff tool asked first when the run started (the conversation's state may have changed since). */
  confirm: boolean;
  /** What the quotes mode searches with, if a model call fails over to it. */
  quotesQuery: string;
  /** Passages found only by the previous question (for unanswered). */
  earlierOnly: number;
  /** The asker, as the run started: the session is not stored with the run. */
  access: string[];
  subject: RunSubject;
  clientTools: ClientToolDef[] | null;
  locale: string | null;
  extractiveOnly: boolean;
}

/** The keys of ParkedState, in order: tests hold the stored state to them. */
export const PARKED_KEYS = ["transcript", "sources", "confirm", "quotesQuery", "earlierOnly", "access", "subject", "clientTools", "locale", "extractiveOnly"] as const;

export type ToolLogEntry = { name: string; isError: boolean; declined?: true };

/** A parked run as read back, for RunExecutor.execute to go on from. */
export interface Resumed {
  parked: ParkedState;
  /** The run's last event number. */
  seq: number;
  /** The question it parked at, with the binding its journal row recorded. */
  waiting: { callId: string; binding: CallBinding };
  /** The answer begun, with its text and tools so far. */
  message: MessageRow;
  text: string;
  toolLog: ToolLogEntry[];
  /** The run's tokens so far, with its helper calls (as stored on the run). */
  total: { inputTokens: number; outputTokens: number };
  timings: Partial<RunTimings>;
  firstTokenMs: number | null;
  deploymentId: string | null;
  createdAt: Date;
  /** When the run started (before its wait for a place), in ms. */
  started: number;
  proposal: { reason: string | null } | null;
  handedOff: boolean;
  callIds: string[];
}

/** Thrown by the executor's tool call once the question is asked: the run parks. */
export class RunParked extends Error {
  constructor(readonly callId: string) {
    super("run parked at a question");
  }
}

/** For the reaper, on `runs`: a parked run has no heartbeat and is not lost; one stopped while parked is ended. */
export const NOT_PARKED = "(status = 'cancelled' OR NOT EXISTS (SELECT 1 FROM run_parks p WHERE p.run_id = runs.id))";

/** On `run_parks p` joined with `runs r`: the run can go on (its question answered or expired, or the run stopped). */
const READY = `r.finished_at IS NULL AND (r.status = 'cancelled' OR EXISTS (
    SELECT 1 FROM run_inputs i WHERE i.run_id = p.run_id AND i.call_id = p.call_id AND i.tool_name IS NOT NULL
      AND i.taken_at IS NULL AND (i.data IS NOT NULL OR i.expires_at <= now())))`;

/** Most parked runs continued by one sweep. */
const DUE_BATCH = 100;

/** What a parked run stores when it parks. */
export interface ParkInput {
  runId: string;
  tenantId: string;
  /** The answer begun. */
  messageId: string;
  /** The question it waits for. */
  callId: string;
  state: ParkedState;
  /** The run's tokens so far, with its helper calls. */
  total: { inputTokens: number; outputTokens: number };
  timings: RunTimings;
  firstTokenMs: number | null;
  deploymentId: string | null;
  text: string;
  toolLog: ToolLogEntry[];
}

/** Where parked runs go on: the run executor (`accepting` is false while it stops). */
export interface RunStarter {
  start(job: RunJob & { resume: Resumed }): void;
  readonly accepting: boolean;
}

interface ClaimedRow {
  id: string;
  tenant_id: string;
  conversation_id: string;
  widget_id: string;
  user_message_id: string;
  assistant_message_id: string | null;
  state: ParkedState;
  call_id: string;
  input_tokens: number | null;
  output_tokens: number | null;
  first_token_ms: number | null;
  deployment_id: string | null;
  timings: Partial<RunTimings> | null;
  created_at: Date;
  started_at: Date | null;
  context: PageContext | null;
}

export class RunParking {
  /** Runs parked and continued through this object (tests read them). */
  readonly counts = { parked: 0, resumed: 0 };

  constructor(
    private readonly sql: Sql,
    private readonly log: Logger,
    private readonly runs: RunStarter,
  ) {}

  /**
   * Park a run at the question it asked (its tool.input_required event and journal row are stored). False when the
   * run ended meanwhile (another instance ended it, or it was deleted). An answer or a stop that came before the park
   * was stored continues it at once (the answer's own attempt found it not parked yet).
   */
  async park(p: ParkInput): Promise<boolean> {
    let parked: boolean;
    try {
      parked = await this.sql.begin(async (tx) => {
        const [r] = await tx`
          UPDATE runs SET input_tokens = ${p.total.inputTokens}, output_tokens = ${p.total.outputTokens},
            first_token_ms = ${p.firstTokenMs}, deployment_id = ${p.deploymentId}, timings = ${tx.json(p.timings as never)}
          WHERE id = ${p.runId} AND tenant_id = ${p.tenantId} AND finished_at IS NULL RETURNING id`;
        if (!r) return false;
        await tx`
          INSERT INTO run_parks (run_id, tenant_id, call_id, state) VALUES (${p.runId}, ${p.tenantId}, ${p.callId}, ${tx.json(p.state as never)})
          ON CONFLICT (run_id) DO UPDATE SET call_id = EXCLUDED.call_id, state = EXCLUDED.state, parked_at = now()`;
        await tx`UPDATE messages SET content = ${p.text}, tool_calls = ${tx.json(p.toolLog as never)} WHERE tenant_id = ${p.tenantId} AND id = ${p.messageId}`;
        return true;
      });
    } catch (err) {
      // The statement's values hold the conversation: only the error's code goes on (to the run's log line).
      throw new Error(`could not park the run (${(err as { code?: string }).code ?? "error"})`);
    }
    if (!parked) return false;
    this.counts.parked++;
    // Started (not awaited to its end) when it can go on already.
    await this.resume(p.runId).catch((err: unknown) => this.log.error({ err, run: p.runId }, "could not continue a parked run"));
    return true;
  }

  /**
   * Continue a parked run here once it can go on (answered, expired, stopped). One instance claims it, and the claim
   * clears what was parked. False when it is not parked, cannot go on yet, was claimed elsewhere, or this server stops
   * (another instance, or this one after its restart, continues it). A run claimed but not readable is left to the
   * reaper, which ends it as interrupted.
   */
  async resume(runId: string): Promise<boolean> {
    if (!this.runs.accepting) return false;
    // The row is taken (deleted) by one claimer; the run's heartbeat starts again so the reaper leaves it alone.
    const [r] = await this.sql<ClaimedRow[]>`
      WITH c AS (
        SELECT p.run_id FROM run_parks p JOIN runs r ON r.id = p.run_id
        WHERE p.run_id = ${runId} AND ${this.sql.unsafe(READY)} FOR UPDATE OF p SKIP LOCKED),
      d AS (DELETE FROM run_parks p USING c WHERE p.run_id = c.run_id RETURNING p.run_id, p.call_id, p.state),
      u AS (UPDATE runs SET heartbeat_at = now() FROM d WHERE runs.id = d.run_id
        RETURNING runs.id, runs.tenant_id, runs.conversation_id, runs.widget_id, runs.user_message_id, runs.assistant_message_id,
          runs.input_tokens, runs.output_tokens, runs.first_token_ms, runs.deployment_id, runs.timings, runs.created_at, runs.started_at, runs.context)
      SELECT u.*, d.state, d.call_id FROM u JOIN d ON d.run_id = u.id`;
    if (!r) return false;
    try {
      this.runs.start(await this.jobOf(r));
      this.counts.resumed++;
      return true;
    } catch (err) {
      this.log.error({ err, run: runId }, "could not continue a parked run; the reaper ends it");
      return false;
    }
  }

  /** Continue the parked runs that can go on: answers that came while no instance could, questions past their expiry. */
  async resumeDue(): Promise<number> {
    if (!this.runs.accepting) return 0;
    const rows = await this.sql<{ id: string }[]>`
      SELECT p.run_id AS id FROM run_parks p JOIN runs r ON r.id = p.run_id WHERE ${this.sql.unsafe(READY)} ORDER BY p.parked_at LIMIT ${DUE_BATCH}`;
    let n = 0;
    for (const r of rows) if (await this.resume(r.id)) n++;
    return n;
  }

  /** The answer to the question a parked run asked, taken once; null once it expired (it is closed then). */
  async answer(runId: string, waiting: Resumed["waiting"]): Promise<Record<string, unknown> | null> {
    const answer = await takeAnswer(this.sql, runId, waiting.callId, waiting.binding);
    if (answer) return answer;
    // No answer is accepted from now on; one that came just before still counts.
    await closeQuestion(this.sql, runId, waiting.callId);
    return takeAnswer(this.sql, runId, waiting.callId, waiting.binding);
  }

  /** The run's job as it started, and what it goes on from. */
  private async jobOf(r: ClaimedRow): Promise<RunJob & { resume: Resumed }> {
    const p = r.state;
    const [q] = await this.sql<MessageRow[]>`SELECT * FROM messages WHERE tenant_id = ${r.tenant_id} AND id = ${r.user_message_id}`;
    const [m] = await this.sql<MessageRow[]>`SELECT * FROM messages WHERE tenant_id = ${r.tenant_id} AND id = ${r.assistant_message_id}`;
    const [conv] = await this.sql<{ assistant_id: string; default_locale: string | null }[]>`
      SELECT c.assistant_id, w.default_locale FROM conversations c JOIN widgets w ON w.tenant_id = c.tenant_id AND w.id = ${r.widget_id}
      WHERE c.tenant_id = ${r.tenant_id} AND c.id = ${r.conversation_id}`;
    const assistant = conv ? await getAssistant(this.sql, r.tenant_id, conv.assistant_id) : null;
    const [w] = await this.sql<{ tool_name: string; args_digest: string; tool_version: string }[]>`
      SELECT tool_name, args_digest, tool_version FROM run_inputs WHERE run_id = ${r.id} AND call_id = ${r.call_id} AND tool_name IS NOT NULL`;
    const [ev] = await this.sql<{ seq: number | null; calls: string[] | null; handed: boolean | null }[]>`
      SELECT max(seq) AS seq, array_agg(DISTINCT data->>'callId') FILTER (WHERE type LIKE 'tool.%') AS calls, bool_or(type = 'handoff.requested') AS handed
      FROM run_events WHERE run_id = ${r.id}`;
    const [offer] = await this.sql<{ reason: string | null }[]>`SELECT reason FROM handoff_proposals WHERE message_id = ${r.assistant_message_id}`;
    if (!q || !m || !conv || !assistant || !w) throw new Error("the parked run's question, answer, assistant or journal row is gone");
    const timings = r.timings ?? {};
    return {
      runId: r.id,
      tenantId: r.tenant_id,
      widgetId: r.widget_id,
      conversationId: r.conversation_id,
      // Files sent without words: as when the run started (ask.ts).
      userMessage: q.content ? q : { ...q, content: messages(p.locale ?? conv.default_locale).filesOnly },
      assistant,
      access: p.access,
      subject: p.subject,
      context: r.context ?? undefined,
      clientTools: p.clientTools ?? undefined,
      locale: p.locale,
      extractiveOnly: p.extractiveOnly,
      resume: {
        parked: p,
        seq: ev?.seq ?? 0,
        waiting: { callId: r.call_id, binding: { name: w.tool_name, argsDigest: w.args_digest, version: w.tool_version } },
        message: m,
        text: m.content,
        toolLog: (m.tool_calls as ToolLogEntry[] | null) ?? [],
        total: { inputTokens: r.input_tokens ?? 0, outputTokens: r.output_tokens ?? 0 },
        timings,
        firstTokenMs: r.first_token_ms,
        deploymentId: r.deployment_id,
        createdAt: r.created_at,
        started: (r.started_at?.getTime() ?? Date.now()) - (timings.queueMs ?? 0),
        proposal: offer ? { reason: offer.reason } : null,
        handedOff: ev?.handed ?? false,
        callIds: (ev?.calls ?? []).filter((x): x is string => !!x),
      },
    };
  }
}

/** The model's conversation as a parked run stores it: images are read again from the question when it goes on. */
export function withoutImages(transcript: ChatTurn[]): ChatTurn[] {
  return transcript.map((t) => (t.role === "user" && t.images ? { role: "user", content: t.content } : t));
}

/** The stored conversation with the question's images back on its last question turn. */
export function withImages(transcript: ChatTurn[], images: ImageInput[] | undefined): ChatTurn[] {
  const out = [...transcript];
  if (!images?.length) return out;
  for (let i = out.length - 1; i >= 0; i--) {
    const t = out[i]!;
    if (t.role === "user") {
      out[i] = { ...t, images };
      break;
    }
  }
  return out;
}

/**
 * The step a parked run parked in, taken off its stored conversation (which it changes): the step's number, its calls
 * (the last assistant turn) and the results it has (the last tool turn, removed: the step adds it back complete).
 */
export function stepOf(transcript: ChatTurn[]): { step: number; calls: ToolCall[]; results: ToolResult[] } {
  const last = transcript.at(-1);
  const asked = transcript.at(-2);
  if (last?.role !== "tool" || asked?.role !== "assistant" || !asked.toolCalls?.length) throw new Error("a parked run without the step it parked in");
  transcript.pop();
  const step = transcript.filter((t) => t.role === "assistant" && t.toolCalls?.length).length - 1;
  return { step, calls: asked.toolCalls, results: [...last.results] };
}

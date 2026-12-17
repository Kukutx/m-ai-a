import { AsyncLocalStorage } from "node:async_hooks";
import type { Reranker } from "../models/rerank.js";
import { ModelError } from "../models/types.js";

/** Where one run's time went (milliseconds), stored in runs.timings and logged when the run ends. */
export interface RunTimings {
  /** Waiting for a free place (MAX_CONCURRENT_RUNS). */
  queueMs: number | null;
  /** Rewriting a follow-up question for the search. */
  rewriteMs: number | null;
  /** Knowledge searches, the reranker included. */
  retrievalMs: number | null;
  rerankMs: number | null;
  /** From the start of the run, queue included (like first_token_ms). */
  firstTokenMs: number | null;
  totalMs: number | null;
  /**
   * Deployments that failed before their first token, and why; the next one took over. `helper`: a
   * helper call (query rewrite, safety check, suggestions, handoff summary); entries without a phase
   * (before 1.0.42) were answers.
   */
  failovers: { deployment: string; error: string; phase?: FailoverPhase }[];
  /**
   * Deployments that rejected the request (HTTP 400, 413, 422) when no other language model accepted it: the request
   * was at fault, so they are not failovers and count against nobody, but the answer came from the next one (often the
   * quotes-only mode) or not at all. Absent when there were none (and on runs before 1.0.55).
   */
  rejections?: ModelCallNote[];
  /** Tokens of the helper calls, per deployment; the run's token counts include them. */
  helpers: HelperUsage[];
  /** Why the built-in extractive mode answered: the daily token budget was used up, or no language model could. */
  extractive: "budget" | "model" | "none";
}

export type FailoverPhase = "answer" | "helper";

/** One deployment's failed call: which one, a short safe reason (failoverReason) and whether it was the answer or a helper. */
export interface ModelCallNote {
  deployment: string;
  error: string;
  phase: FailoverPhase;
}

/** The failovers and rejections of the model calls made inside recordModelCalls() (a console preview, say). */
export interface ModelCallRecord {
  failovers: ModelCallNote[];
  rejections: ModelCallNote[];
}

export interface HelperUsage {
  deployment: string;
  inputTokens: number;
  outputTokens: number;
}

export const newTimings = (): RunTimings => ({
  queueMs: null,
  rewriteMs: null,
  retrievalMs: null,
  rerankMs: null,
  firstTokenMs: null,
  totalMs: null,
  failovers: [],
  helpers: [],
  extractive: "none",
});

const current = new AsyncLocalStorage<RunTimings>();

/** True inside a run (withRunTimings): its tokens are stored with the run. */
export const inRun = (): boolean => current.getStore() !== undefined;

/** Run `fn` as the current run, so model failovers inside it are recorded in `t`. */
export const withRunTimings = <T>(t: RunTimings, fn: () => Promise<T>): Promise<T> => current.run(t, fn);

/** Most entries kept per list: a run that fails over more often than this says nothing more with the rest. */
const MOST_NOTES = 10;

/** Failovers and rejections of the calls made inside recordModelCalls(), apart from any run (inRun() stays as it is). */
const recorded = new AsyncLocalStorage<ModelCallRecord>();

/**
 * Run `fn` and return, with its value, the failovers and rejections of the model calls it made: for a call outside a run
 * that shows them (the console's preview). The tokens of those calls are counted as outside a run, as before.
 */
export async function recordModelCalls<T>(fn: () => Promise<T>): Promise<{ value: T; calls: ModelCallRecord }> {
  const calls: ModelCallRecord = { failovers: [], rejections: [] };
  return { value: await recorded.run(calls, fn), calls };
}

const keep = (list: ModelCallNote[], note: ModelCallNote) => {
  if (list.length < MOST_NOTES) list.push(note);
};

/** Record a model failover on the run in progress, if any, and in recordModelCalls() (called from ModelRegistry's onFailover). */
export function noteFailover(deployment: string, err: Error, phase: FailoverPhase = "answer"): void {
  const note = { deployment, error: failoverReason(err), phase };
  const t = current.getStore();
  if (t) keep(t.failovers, note);
  const r = recorded.getStore();
  if (r) keep(r.failovers, note);
}

/**
 * Record a rejected request (ModelRegistry's onRejected: no other language model accepted it) on the run in progress,
 * if any, and in recordModelCalls(). Kept apart from the failovers: it says nothing about the deployment's health.
 */
export function noteRejection(deployment: string, err: Error, phase: FailoverPhase = "answer"): void {
  const note = { deployment, error: failoverReason(err), phase };
  const t = current.getStore();
  if (t) keep((t.rejections ??= []), note);
  const r = recorded.getStore();
  if (r) keep(r.rejections, note);
}

/** Add a helper call's tokens to the run in progress, if any (called from ModelRegistry's onHelperUsage). */
export function noteHelperUsage(deployment: string, inputTokens: number, outputTokens: number): void {
  const t = current.getStore();
  if (!t || inputTokens + outputTokens <= 0) return;
  const entry = t.helpers.find((h) => h.deployment === deployment);
  if (entry) {
    entry.inputTokens += inputTokens;
    entry.outputTokens += outputTokens;
  } else if (t.helpers.length < 10) t.helpers.push({ deployment, inputTokens, outputTokens });
}

/** The tokens of all helper calls of a run. */
export function helperTotals(t: RunTimings): { inputTokens: number; outputTokens: number } {
  return t.helpers.reduce((a, h) => ({ inputTokens: a.inputTokens + h.inputTokens, outputTokens: a.outputTokens + h.outputTokens }), { inputTokens: 0, outputTokens: 0 });
}

/** A short, safe reason: provider error text may echo secrets, so it is not stored. */
export function failoverReason(err: Error): string {
  if (err instanceof ModelError && err.status) return `HTTP ${err.status}`;
  if (/\bwithin \d+ ms\b/.test(err.message)) return "timeout";
  return "error";
}

/** Add the time `fn` takes to a field. */
export async function timeInto<T>(t: RunTimings, field: "rewriteMs" | "retrievalMs" | "rerankMs", fn: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await fn();
  } finally {
    t[field] = (t[field] ?? 0) + Math.round(performance.now() - start);
  }
}

/** The reranker, timing each call into `t`. */
export function timedReranker(r: Reranker, t: RunTimings): Reranker {
  return {
    id: r.id,
    model: r.model,
    baseUrl: r.baseUrl,
    privateOverride: r.privateOverride,
    rerank: (query, documents, topN, signal) => timeInto(t, "rerankMs", () => r.rerank(query, documents, topN, signal)),
  };
}

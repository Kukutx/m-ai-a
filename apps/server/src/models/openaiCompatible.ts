import { randomBytes } from "node:crypto";
import type { Region } from "@m-ai-a/protocol";
import type { ChatChunk, ChatModel, ChatRequest, ChatTurn, EmbeddingModel } from "./types.js";
import { EmptyAnswer, ModelError, PromptFiltered, failsOver, isRetryableStatus } from "./types.js";
import { readSseData } from "./sse.js";
import { errorText, readText, ResponseTooLarge, responseLimits } from "./limits.js";
import { callDeadline, DEFAULT_FIRST_TOKEN_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, streamError, type CallDeadline } from "./deadline.js";
import { injectTraceHeaders } from "../lib/telemetry.js";
import { estimateInputTokens, estimateTokens } from "./usageEstimate.js";

export interface OpenAICompatibleOptions {
  id: string;
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
  /** Some servers (e.g. Ollama) need no key; mark them always available. */
  requiresKey: boolean;
  /** The model accepts images (`image_url` content parts). */
  vision?: boolean;
  contextTokens?: number | undefined;
  /** Longest time one streamed answer may take (ms). */
  timeoutMs?: number;
  /** Longest wait for the first token (ms). */
  firstTokenTimeoutMs?: number | undefined;
  /** Longest pause between two tokens once the answer started (ms). */
  stallTimeoutMs?: number | undefined;
  /** Replaces the global fetch (address checks for servers an admin entered in the console). */
  fetch?: typeof fetch;
  /** true = may get a private assistant's data, false = counts as outside (models/location.ts). */
  privateOverride?: boolean | undefined;
  /** Counts as outside whatever its address (models/location.ts). */
  outside?: boolean | undefined;
  /** The address guard refuses its address (ChatModel.refusedAddress). */
  refusedAddress?: "outbound" | "address" | undefined;
  /** Where it processes the data as the operator set it (ChatModel.region). */
  region?: Region | undefined;
}

/**
 * Chat Completions protocol: covers OpenAI and every compatible server
 * (Ollama, vLLM, LM Studio, Mistral, DeepSeek, gateways such as LiteLLM).
 */
export class OpenAICompatibleChat implements ChatModel {
  readonly provider = "openai-compatible";
  readonly id: string;
  readonly model: string;
  readonly vision: boolean;
  readonly contextTokens: number | undefined;
  readonly baseUrl: string;
  readonly privateOverride: boolean | undefined;
  readonly outside: boolean | undefined;
  readonly refusedAddress: "outbound" | "address" | undefined;
  readonly region: Region | undefined;
  constructor(private readonly o: OpenAICompatibleOptions) {
    this.id = o.id;
    this.model = o.model;
    this.vision = o.vision ?? false;
    this.contextTokens = o.contextTokens;
    this.baseUrl = o.baseUrl;
    this.privateOverride = o.privateOverride;
    this.outside = o.outside;
    this.refusedAddress = o.refusedAddress;
    this.region = o.region;
  }

  available(): boolean {
    return !this.o.requiresKey || Boolean(this.o.apiKey);
  }

  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const deadline = callDeadline(req.signal, this.o.timeoutMs ?? DEFAULT_TIMEOUT_MS, this.o.firstTokenTimeoutMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS, this.o.stallTimeoutMs);
    try {
      yield* this.read(req, deadline);
    } finally {
      deadline.done();
    }
  }

  private async *read(req: ChatRequest, deadline: CallDeadline): AsyncIterable<ChatChunk> {
    let res: Response;
    try {
      res = await (this.o.fetch ?? fetch)(`${this.o.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        signal: deadline.signal,
        headers: {
          "content-type": "application/json",
          ...injectTraceHeaders({}),
          ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.o.model,
          stream: true,
          stream_options: { include_usage: true },
          max_tokens: req.maxOutputTokens,
          messages: [{ role: "system", content: req.system }, ...toOpenAIMessages(req.messages)],
          // A step that may call no tool goes without them, as before 1.0.52: servers that ignore tool_choice would call one.
          ...(req.tools?.length && req.toolChoice !== "none"
            ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) }
            : {}),
        }),
      });
    } catch (err) {
      if (req.signal.aborted) throw err;
      const expired = deadline.expired(false);
      if (expired) throw expired;
      // "fetch failed" alone says nothing: add the cause (refused, DNS, blocked address…).
      const cause = (err as Error).cause instanceof Error ? `: ${((err as Error).cause as Error).message}` : "";
      throw Object.assign(new ModelError(`connection failed: ${(err as Error).message}${cause}`, true), { cause: err });
    }
    if (!res.ok || !res.body) {
      const text = await errorText(res);
      if (promptFiltered(res.status, text)) throw new PromptFiltered(res.status, text.slice(0, 300));
      throw new ModelError(`upstream ${res.status}`, failsOver(res.status, text), res.status, text.slice(0, 300));
    }
    const calls = new ToolCallPieces();
    let emitted = false;
    let refused = false;
    let reason: string | null = null;
    // A stream that stops without [DONE] or a finish reason was cut off (e.g. the model server crashed).
    let finished = false;
    /** Characters the model wrote (text, reasoning, tool arguments), to estimate output an early end leaves unreported. */
    let wrote = 0;
    /** The usage so far: some servers send it with every piece, each time the total up to there, so the last one counts. */
    const usage = { reported: false, inputTokens: 0, outputTokens: 0 };
    let reported = false;
    let complete = false;
    // The server took the call: from here its prompt is billed, also when the answer ends early.
    try {
      try {
        for await (const data of readSseData(res.body)) {
          if (data === "[DONE]") {
            finished = true;
            break;
          }
          let parsed: {
            choices?: {
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
                refusal?: string | null;
                tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
              };
              finish_reason?: string | null;
            }[];
            usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
            error?: { message?: string } | string;
          };
          try {
            parsed = JSON.parse(data);
          } catch {
            continue;
          }
          if (parsed.error) {
            const message = typeof parsed.error === "string" ? parsed.error : parsed.error.message;
            throw new ModelError("stream error", !emitted, undefined, String(message ?? "unknown").slice(0, 300));
          }
          const choice = parsed.choices?.[0];
          if (choice?.finish_reason) {
            finished = true;
            reason = choice.finish_reason;
          }
          const d = choice?.delta;
          // Reasoning and tool calls count as the model answering, not only text.
          if (d?.content || d?.reasoning_content || d?.reasoning || d?.refusal || d?.tool_calls?.length) deadline.started();
          wrote += (d?.content?.length ?? 0) + (d?.reasoning_content?.length ?? 0) + (d?.reasoning?.length ?? 0);
          for (const tc of d?.tool_calls ?? []) wrote += tc.function?.arguments?.length ?? 0;
          const delta = d?.content;
          if (delta) {
            emitted = true;
            yield { type: "text", text: delta };
          }
          for (const tc of d?.tool_calls ?? []) {
            const cur = calls.add(tc);
            // Arguments sent in many small pieces: as long as a line at most (MODEL_STREAM_LINE_MAX_BYTES).
            if (cur.name.length + cur.args.length > responseLimits().lineBytes) throw new ResponseTooLarge("tool", responseLimits().lineBytes);
          }
          // A filter stopped the answer, or the model declined in OpenAI's field of its own (its words are not the answer's).
          if ((choice?.finish_reason === "content_filter" || d?.refusal) && !refused) {
            refused = true;
            yield { type: "refusal" };
          }
          if (parsed.usage) {
            usage.reported = true;
            usage.inputTokens = Math.max(usage.inputTokens, parsed.usage.prompt_tokens ?? 0);
            usage.outputTokens = Math.max(usage.outputTokens, parsed.usage.completion_tokens ?? 0);
          }
        }
        if (!finished) throw new ModelError("stream ended before the answer was finished", !emitted);
        // Nothing to show (reasoning used up the limit, or no words): another deployment answers instead of a blank.
        if (!emitted && !refused && !req.mayBeEmpty && !calls.list().length) throw new EmptyAnswer(reason ?? "stop");
        // Read in full: no stall while the caller handles the tool calls below.
        deadline.done();
      } catch (err) {
        if (req.signal.aborted) throw err;
        throw streamError(err, emitted, deadline);
      }
      if (usage.reported) {
        reported = true;
        yield { type: "usage", inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
      }
      for (const c of calls.list()) {
        let input: Record<string, unknown> = {};
        try {
          const v = c.args.trim() ? (JSON.parse(c.args) as unknown) : {};
          if (v && typeof v === "object" && !Array.isArray(v)) input = v as Record<string, unknown>;
        } catch {
          input = { __invalid_json: c.args.slice(0, 2000) };
        }
        // A provider that gives no id: one of our own, unique in the run (an index would repeat in the next step).
        yield { type: "tool_call", call: { id: c.id || `call_${randomBytes(8).toString("hex")}`, name: c.name, input } };
      }
      complete = true;
    } finally {
      // Ended early (stopped, failed, cut off, or the caller stopped reading): what the server said so far, else an estimate.
      if (!reported && !complete) {
        req.onPartialUsage?.({
          inputTokens: usage.inputTokens || estimateInputTokens(req),
          outputTokens: Math.max(usage.outputTokens, estimateTokens(wrote)),
        });
      }
    }
  }
}

/** A piece of a tool call as a stream sends it. */
interface ToolCallPiece {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

/**
 * The tool calls of one streamed answer, put together from their pieces. OpenAI numbers each call (`index`) and sends
 * its id and name once. Some compatible servers send whole calls without an index, or all of them with index 0: read by
 * index alone, two searches became one call named "searchsearch" with arguments that are no JSON. So a piece that brings
 * a name starts a new call when the call under its index has another id, or, without index and id, arguments already whole.
 */
class ToolCallPieces {
  private readonly calls: { index: number; id: string; name: string; args: string }[] = [];

  /** Adds a piece to its call, and returns the call. */
  add(piece: ToolCallPiece): { name: string; args: string } {
    const index = piece.index ?? this.calls.at(-1)?.index ?? 0;
    let cur = this.calls.findLast((c) => c.index === index);
    if (cur?.name && piece.function?.name) {
      const another = piece.id && cur.id ? piece.id !== cur.id : piece.index === undefined && isJson(cur.args);
      if (another) cur = undefined;
    }
    if (!cur) this.calls.push((cur = { index, id: "", name: "", args: "" }));
    if (piece.id) cur.id = piece.id;
    cur.name += piece.function?.name ?? "";
    cur.args += piece.function?.arguments ?? "";
    return cur;
  }

  /** The calls with a name, by index, those of one index as they came. */
  list(): { id: string; name: string; args: string }[] {
    return this.calls.filter((c) => c.name).sort((a, b) => a.index - b.index);
  }
}

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/** Provider-neutral transcript -> Chat Completions messages. */
export function toOpenAIMessages(turns: ChatTurn[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const t of turns) {
    if (t.role === "user") {
      out.push({
        role: "user",
        content: t.images?.length
          ? [{ type: "text", text: t.content }, ...t.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.data}` } }))]
          : t.content,
      });
    } else if (t.role === "assistant") {
      out.push({
        role: "assistant",
        content: t.content || (t.toolCalls?.length ? null : ""),
        ...(t.toolCalls?.length
          ? { tool_calls: t.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input) } })) }
          : {}),
      });
    } else {
      for (const r of t.results) out.push({ role: "tool", tool_call_id: r.callId, content: r.isError ? `Error: ${r.content}` : r.content || "(empty)" });
    }
  }
  return out;
}

/**
 * `error.code` of a 400 with which a content filter refuses the prompt: Azure OpenAI and Foundry Models (`content_filter`,
 * "Content filtering", scenario "Inappropriate input prompt"), OpenAI (the policy codes of its ResponseError, which its
 * Chat Completions errors carry too: `invalid_prompt` is the usage-policy flag).
 */
const FILTERED_PROMPT_CODES = new Set(["content_filter", "invalid_prompt", "bio_policy", "misalignment_policy_violation", "image_content_policy_violation"]);

/** OpenRouter's `error.metadata.error_type` of a 403 that a content filter or the model's refusal caused. */
const FILTERED_PROMPT_TYPES = new Set(["content_policy_violation", "refusal"]);

/**
 * Whether an error answer is a content filter refusing the prompt, as the provider documents it (Anthropic and Gemini
 * refuse inside the answer instead): a 400 with one of FILTERED_PROMPT_CODES, or from LiteLLM's proxy its
 * `ContentPolicyViolationError` or a guardrail's "Violated guardrail policy"; a 403 from OpenRouter with one of
 * FILTERED_PROMPT_TYPES, or the input its moderation flagged (`flagged_input`). OpenRouter's guardrails answer
 * `permission_denied`, as does an account without access: that 403 still fails over.
 */
export function promptFiltered(status: number, body: string): boolean {
  if (status !== 400 && status !== 403) return false;
  let error: { code?: unknown; message?: unknown; metadata?: { error_type?: unknown; flagged_input?: unknown } } | null;
  try {
    error = (JSON.parse(body) as { error?: typeof error } | null)?.error ?? null;
  } catch {
    return false;
  }
  if (!error || typeof error !== "object") return false;
  if (status === 403) return FILTERED_PROMPT_TYPES.has(String(error.metadata?.error_type)) || typeof error.metadata?.flagged_input === "string";
  if (typeof error.code === "string" && FILTERED_PROMPT_CODES.has(error.code)) return true;
  const message = error.message;
  if (typeof message === "string") return message.startsWith("litellm.ContentPolicyViolationError");
  return (message as { error?: unknown } | null)?.error === "Violated guardrail policy";
}

/**
 * Bytes an embeddings answer may take per text of the batch: a vector of 8,192 dimensions with every number written
 * in full (`-0.0012345678901234567,`, about 25 bytes) takes about 200 KiB, one of 4,096 in indented JSON about 130 KiB.
 */
export const EMBEDDING_BYTES_PER_TEXT = 256 * 1024;

/** The most any embeddings answer is read, whatever the batch (MODEL_RESPONSE_MAX_BYTES goes no higher either). */
export const EMBEDDINGS_ANSWER_MAX_BYTES = 256 * 1024 * 1024;

/**
 * The most an embeddings answer for `texts` texts is read: room for each vector, never less than MODEL_RESPONSE_MAX_BYTES
 * and never more than EMBEDDINGS_ANSWER_MAX_BYTES.
 */
export const embeddingsAnswerBytes = (texts: number): number =>
  Math.min(EMBEDDINGS_ANSWER_MAX_BYTES, Math.max(responseLimits().bodyBytes, texts * EMBEDDING_BYTES_PER_TEXT));

/** A start-up warning when batches of `batch` texts may need more than EMBEDDINGS_ANSWER_MAX_BYTES; null when they fit. */
export function embeddingsBatchWarning(batch: number | undefined, setting: string): string | null {
  if (!batch || batch * EMBEDDING_BYTES_PER_TEXT <= EMBEDDINGS_ANSWER_MAX_BYTES) return null;
  const most = EMBEDDINGS_ANSWER_MAX_BYTES / EMBEDDING_BYTES_PER_TEXT;
  return `${setting} is ${batch}: an embeddings answer is read up to 256 MiB, room for ${most} large vectors; with more texts per request, an answer of long vectors fails as too large. Set ${most} or less if it does`;
}

/**
 * The vectors of one embeddings answer, each at the place its `index` names (by position when the server gives none).
 * An answer with another count than the texts sent, or with an index missing, repeated or out of range, is refused as
 * the request failing: matched by position, its vectors would go to other texts.
 */
export function vectorsByIndex(data: { index?: number; embedding?: unknown }[] | undefined, count: number): number[][] {
  const items = Array.isArray(data) ? data : [];
  const out: number[][] = new Array(count);
  let placed = 0;
  items.forEach((d, i) => {
    const at = d.index ?? i;
    if (Number.isInteger(at) && at >= 0 && at < count && !out[at] && Array.isArray(d.embedding)) {
      out[at] = d.embedding as number[];
      placed++;
    }
  });
  if (items.length !== count || placed !== count) throw new ModelError(`embeddings answered ${placed} usable vectors of ${items.length} for ${count} texts`, false);
  return out;
}

export class OpenAICompatibleEmbeddings implements EmbeddingModel {
  readonly id: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly privateOverride: boolean | undefined;
  readonly region: Region | undefined;
  readonly batchSize: number;
  constructor(private readonly o: Omit<OpenAICompatibleOptions, "requiresKey" | "vision"> & { batchSize?: number | undefined }) {
    this.batchSize = o.batchSize ?? 64;
    this.id = o.id;
    this.model = o.model;
    this.baseUrl = o.baseUrl;
    this.privateOverride = o.privateOverride;
    this.region = o.region;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];
    const out: number[][] = [];
    const size = this.batchSize;
    for (let i = 0; i < texts.length; i += size) {
      const batch = texts.slice(i, i + size);
      const res = await fetch(`${this.o.baseUrl.replace(/\/$/, "")}/embeddings`, {
        method: "POST",
        signal: signal ?? AbortSignal.timeout(this.o.timeoutMs ?? 60_000),
        headers: {
          "content-type": "application/json",
          ...injectTraceHeaders({}),
          ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}),
        },
        body: JSON.stringify({ model: this.o.model, input: batch }),
      });
      if (!res.ok) {
        const text = await errorText(res);
        throw new ModelError(`embeddings ${res.status}: ${text.slice(0, 300)}`, isRetryableStatus(res.status), res.status);
      }
      const json = JSON.parse(await readText(res, embeddingsAnswerBytes(batch.length))) as { data?: { index?: number; embedding?: unknown }[] };
      out.push(...vectorsByIndex(json.data, batch.length));
    }
    return out;
  }
}

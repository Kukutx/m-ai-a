import Anthropic from "@anthropic-ai/sdk";
import type { Region } from "@m-ai-a/protocol";
import type { ChatChunk, ChatModel, ChatRequest, ChatTurn, WebResult, WebSearchRequest } from "./types.js";
import { ModelError, WebSearchFailed, failsOver } from "./types.js";
import { injectTraceHeaders } from "../lib/telemetry.js";
import { callDeadline, DEFAULT_FIRST_TOKEN_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, type CallDeadline } from "./deadline.js";
import { estimateTokens } from "./usageEstimate.js";
import { AWS_BEDROCK } from "./endpointRegions.js";
import { serviceName } from "./region.js";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface AnthropicOptions {
  id: string;
  model: string;
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  effort?: Effort;
  /** Server-side refusal fallback (supported on the current Opus/Sonnet/Fable models). */
  serverFallback?: boolean;
  /** Longest time one streamed answer may take (ms). */
  timeoutMs?: number | undefined;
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

/** Models that accept the server-side `fallbacks: "default"` parameter. */
const FALLBACK_MODELS = /^claude-(opus-5-5|opus-5|sonnet-5-5|fable-5-1|fable-5-2)$/;

/**
 * Claude via the official Anthropic SDK (Messages API, streaming): Anthropic's API, or another address that serves the
 * same API, such as AWS Bedrock's (`https://bedrock-runtime.<region>.amazonaws.com/anthropic`, with a Bedrock API key).
 */
export class AnthropicChat implements ChatModel {
  readonly provider = "anthropic";
  readonly vision = true;
  readonly id: string;
  readonly model: string;
  readonly baseUrl: string | undefined;
  readonly privateOverride: boolean | undefined;
  readonly outside: boolean | undefined;
  readonly refusedAddress: "outbound" | "address" | undefined;
  readonly region: Region | undefined;
  /** Claude's web search (1.0.50); none on AWS Bedrock, which has no web search tool for Claude. */
  readonly webSearch: ((req: WebSearchRequest, onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void) => Promise<WebResult[]>) | undefined;
  private client: Anthropic | null = null;

  constructor(private readonly o: AnthropicOptions) {
    this.id = o.id;
    this.model = o.model;
    this.baseUrl = o.baseUrl;
    this.privateOverride = o.privateOverride;
    this.outside = o.outside;
    this.refusedAddress = o.refusedAddress;
    this.region = o.region;
    this.webSearch = serviceName({ provider: "anthropic", baseUrl: o.baseUrl }) === AWS_BEDROCK ? undefined : (req, onUsage) => this.searchWeb(req, onUsage);
  }

  available(): boolean {
    return Boolean(this.o.apiKey);
  }

  private getClient(): Anthropic {
    // maxRetries 0: the router owns retries and failover across deployments.
    this.client ??= new Anthropic({
      apiKey: this.o.apiKey,
      baseURL: this.o.baseUrl ?? null,
      maxRetries: 0,
      timeout: this.o.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
    });
    return this.client;
  }

  /**
   * Claude's web search, limited to `req.domains` (1.0.50): one search, the pages it found (addresses and titles;
   * their text is encrypted for the model, so this server reads the pages itself). Not streamed: the call is short.
   */
  private async searchWeb(req: WebSearchRequest, onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void): Promise<WebResult[]> {
    let res;
    try {
      res = await this.getClient().messages.create(
        {
          model: this.o.model,
          // Room for the search call and a word after it, with thinking kept short as in answers.
          max_tokens: 1024,
          output_config: { effort: this.o.effort ?? "low" },
          tools: [
            {
              type: WEB_SEARCH_TOOL,
              name: "web_search",
              max_uses: 1,
              allowed_domains: req.domains,
              ...(req.country ? { user_location: { type: "approximate", country: req.country } } : {}),
            } as never,
          ],
          messages: [{ role: "user", content: searchPrompt(req.query) }],
        },
        { signal: AbortSignal.any([req.signal, AbortSignal.timeout(this.o.timeoutMs ?? DEFAULT_TIMEOUT_MS)]), headers: injectTraceHeaders({}) },
      );
    } catch (err) {
      if (req.signal.aborted) throw err;
      // Every failure of the call is the search's: a refusal of the API (web search turned off for the organization:
      // 400 or 403, its rate limit, an outage), no connection, its time limit. It never counts against the deployment's
      // answers, never pauses chat for visitors, and the answer says that official websites could not be checked.
      const why =
        err instanceof Anthropic.APIError && err.status
          ? `${err.status}: ${err.message.slice(0, 300)}`
          : // The run's own signal is not aborted: an abort is this call's time limit.
            err instanceof Anthropic.APIUserAbortError || err instanceof Anthropic.APIConnectionTimeoutError || (err as Error)?.name === "TimeoutError"
            ? "timed out"
            : err instanceof Anthropic.APIConnectionError
              ? `no connection: ${err.message}`
              : String((err as Error)?.message ?? err);
      throw Object.assign(new WebSearchFailed(`anthropic web search ${why}`), { cause: err });
    }
    const u = res.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
    onUsage?.({ inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), outputTokens: u.output_tokens ?? 0 });
    const found: WebResult[] = [];
    let searched = false;
    for (const block of res.content as { type: string; content?: unknown }[]) {
      if (block.type !== "web_search_tool_result") continue;
      const r = webResultsOf(block.content);
      // The search itself failed (too many requests, unavailable, a query too long): not the deployment's answers.
      if (!Array.isArray(r)) throw new WebSearchFailed(`anthropic web search: ${r.error}`);
      searched = true;
      found.push(...r);
    }
    // Stopped before it searched (its output limit): no search was made, so "nothing found" would be wrong.
    if (!searched) throw new WebSearchFailed(`anthropic web search: not made (${String((res as { stop_reason?: unknown }).stop_reason ?? "unknown")})`);
    return found.slice(0, req.maxResults);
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
    const useFallback = (this.o.serverFallback ?? true) && FALLBACK_MODELS.test(this.o.model);
    let stream;
    try {
      stream = this.getClient().beta.messages.stream(
        {
          model: this.o.model,
          max_tokens: req.maxOutputTokens,
          // Stable instructions first and marked cacheable; sources travel in the user turn.
          system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
          messages: withCacheMarkers(toAnthropicMessages(req.messages, this.id)),
          ...(req.tools?.length
            ? {
                tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as never })),
                ...(req.toolChoice === "none" ? { tool_choice: { type: "none" as const } } : {}),
              }
            : {}),
          output_config: { effort: this.o.effort ?? "low" },
          ...(useFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        },
        // traceparent lets a gateway or proxy in front of the API join the trace.
        { signal: deadline.signal, headers: injectTraceHeaders({}) },
      );
    } catch (err) {
      throw toModelError(err, false, deadline);
    }

    let inputTokens = 0;
    let outputTokens = 0;
    let stopReason: string | null = null;
    /** The message's own end came (message_stop). */
    let whole = false;
    let emitted = false;
    /** The API took the call (message_start): its input is billed from here. */
    let billed = false;
    /** Characters the model wrote (text, thinking, tool input), to estimate output an early end leaves unreported. */
    let wrote = 0;
    let reported = false;
    try {
      try {
        for await (const event of stream) {
          switch (event.type) {
            case "message_start":
              billed = true;
              inputTokens =
                (event.message.usage.input_tokens ?? 0) +
                (event.message.usage.cache_read_input_tokens ?? 0) +
                (event.message.usage.cache_creation_input_tokens ?? 0);
              outputTokens = event.message.usage.output_tokens ?? 0;
              break;
            case "content_block_delta":
              // Thinking and tool input count as the model answering, not only text.
              deadline.started();
              if (event.delta.type === "text_delta") wrote += event.delta.text.length;
              else if (event.delta.type === "thinking_delta") wrote += event.delta.thinking.length;
              else if (event.delta.type === "input_json_delta") wrote += event.delta.partial_json.length;
              if (event.delta.type === "text_delta") {
                emitted = true;
                yield { type: "text", text: event.delta.text };
              }
              break;
            case "message_delta":
              outputTokens = event.usage.output_tokens ?? outputTokens;
              stopReason = event.delta.stop_reason ?? stopReason;
              if (event.delta.stop_reason === "refusal") yield { type: "refusal" };
              break;
            case "message_stop":
              whole = true;
              break;
          }
        }
        // No stop reason and no end of the message: the SDK ends quietly when the connection closes in the middle of the answer, and when the call is
        // stopped while the caller is busy. Only the caller's own stop is an end: a cut answer never passes for a whole one.
        if (stopReason === null && !whole && !req.signal.aborted) throw deadline.expired(emitted) ?? new ModelError("stream ended before the answer was finished", !emitted);
        // Read in full: no stall while the caller handles the tool calls below.
        deadline.done();
        if (stopReason === "tool_use") {
          // Tool calls come from the assembled message, so inputs are complete JSON.
          const final = await stream.finalMessage();
          yield { type: "raw", provider: this.provider, content: final.content };
          for (const block of final.content) {
            if (block.type === "tool_use") {
              const input = block.input && typeof block.input === "object" ? (block.input as Record<string, unknown>) : {};
              yield { type: "tool_call", call: { id: block.id, name: block.name, input } };
            }
          }
        }
      } catch (err) {
        if (req.signal.aborted) throw err;
        throw toModelError(err, emitted, deadline);
      }
      reported = true;
      // Stopped by the caller while it was busy (see above): the final count never came.
      if (billed && stopReason === null) outputTokens = Math.max(outputTokens, estimateTokens(wrote));
      yield { type: "usage", inputTokens, outputTokens };
    } finally {
      // Ended early (stopped, failed, or the caller stopped reading): what was billed still counts.
      if (billed && !reported) req.onPartialUsage?.({ inputTokens, outputTokens: Math.max(outputTokens, estimateTokens(wrote)) });
    }
  }
}

/**
 * The web search tool version: the basic one, which every current model takes and which returns the addresses found
 * without writing code to filter them (what the official-sites search needs: this server reads the pages itself).
 */
export const WEB_SEARCH_TOOL = "web_search_20250305";

/** Its instruction: one search, then nothing to write (what the search found is read from its result block). */
const searchPrompt = (query: string) =>
  `Search the web once for: ${query}\nAfter the search, reply with the single word: done.`;

/** Results of a web_search_tool_result block's content: its pages, or the error the search reported. */
export function webResultsOf(content: unknown): WebResult[] | { error: string } {
  if (!Array.isArray(content)) {
    const code = (content as { error_code?: unknown } | null)?.error_code;
    return { error: typeof code === "string" ? code : "unknown" };
  }
  const out: WebResult[] = [];
  for (const r of content as { type?: unknown; url?: unknown; title?: unknown; page_age?: unknown }[]) {
    if (r?.type !== "web_search_result" || typeof r.url !== "string" || !r.url) continue;
    out.push({ url: r.url, title: typeof r.title === "string" ? r.title : "", age: typeof r.page_age === "string" ? r.page_age : null });
  }
  return out;
}

/**
 * Provider-neutral transcript -> Messages API. Tool results travel in user turns. `deployment`: the one that reads it; the
 * content another one wrote (its signed thinking) is not sent to it as it was, and an account may refuse another's.
 */
export function toAnthropicMessages(turns: ChatTurn[], deployment?: string): { role: "user" | "assistant"; content: never }[] {
  const out: { role: "user" | "assistant"; content: unknown }[] = [];
  for (const t of turns) {
    if (t.role === "user") {
      out.push({
        role: "user",
        content: t.images?.length
          ? [...t.images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } })), { type: "text", text: t.content }]
          : t.content,
      });
    } else if (t.role === "assistant") {
      if (t.raw?.provider === "anthropic" && t.raw.deployment === deployment) out.push({ role: "assistant", content: t.raw.content });
      else if (t.toolCalls?.length) {
        out.push({
          role: "assistant",
          content: [
            ...(t.content ? [{ type: "text", text: t.content }] : []),
            ...t.toolCalls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.input })),
          ],
        });
      } else out.push({ role: "assistant", content: t.content });
    } else {
      out.push({
        role: "user",
        content: t.results.map((r) => ({ type: "tool_result", tool_use_id: r.callId, content: r.content || "(empty)", ...(r.isError ? { is_error: true } : {}) })),
      });
    }
  }
  return out as { role: "user" | "assistant"; content: never }[];
}

/** Failures before the first token may fail over (except requests the API rejects); later ones may not. */
function toModelError(err: unknown, emitted: boolean, deadline: CallDeadline): ModelError {
  if (err instanceof ModelError) return err;
  const expired = deadline.expired(emitted);
  if (expired) return expired;
  if (err instanceof Anthropic.APIConnectionError) return Object.assign(new ModelError(`anthropic connection: ${err.message}`, !emitted), { cause: err });
  if (err instanceof Anthropic.APIError && err.status) {
    return new ModelError(`anthropic ${err.status}`, !emitted && failsOver(err.status, err.message), err.status, err.message.slice(0, 300));
  }
  return Object.assign(new ModelError(`anthropic: ${(err as Error)?.message ?? String(err)}`, !emitted), { cause: err });
}

const CACHEABLE = new Set(["text", "image", "tool_use", "tool_result"]);

/**
 * Prompt-cache breakpoints on the conversation (the system prompt has its own):
 * - in a tool loop (the request ends in tool results), on the last block, so the
 *   next step re-reads the whole prefix, sources included, from the cache;
 * - otherwise on the turn before the new question, so the conversation so far is
 *   read from the cache and the question with its fresh sources is the only new input.
 * Never more than two markers here (the API allows four per request). The input is not modified.
 */
export function withCacheMarkers<T extends { role: "user" | "assistant"; content: unknown }>(messages: T[]): T[] {
  if (!messages.length) return messages;
  const last = messages[messages.length - 1]!;
  const isToolResults = Array.isArray(last.content) && last.content.length > 0 && last.content.every((b: { type?: string }) => b?.type === "tool_result");
  const at = isToolResults ? messages.length - 1 : messages.length - 2;
  if (at < 0) return messages;
  const marked = mark(messages[at]!.content);
  if (!marked) return messages;
  const out = [...messages];
  out[at] = { ...messages[at]!, content: marked };
  return out;
}

function mark(content: unknown): unknown[] | null {
  const blocks: unknown[] =
    typeof content === "string" ? (content ? [{ type: "text", text: content }] : []) : Array.isArray(content) ? [...content] : [];
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i] as { type?: string; text?: string };
    if (!b || !CACHEABLE.has(b.type ?? "") || (b.type === "text" && !b.text)) continue;
    blocks[i] = { ...b, cache_control: { type: "ephemeral" } };
    return blocks;
  }
  return null;
}

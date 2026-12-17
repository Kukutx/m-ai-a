import { randomBytes } from "node:crypto";
import type { Region } from "@m-ai-a/protocol";
import type { ChatChunk, ChatModel, ChatRequest, ChatTurn, ImageInput } from "./types.js";
import { ModelError, failsOver, sendableTemperature } from "./types.js";
import { notJson, readSseData } from "./sse.js";
import { errorText } from "./limits.js";
import { callDeadline, DEFAULT_FIRST_TOKEN_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, streamError, type CallDeadline } from "./deadline.js";
import { metrics } from "../lib/metrics.js";
import { injectTraceHeaders } from "../lib/telemetry.js";
import { estimateInputTokens, estimateTokens } from "./usageEstimate.js";
import type { GoogleCredentials } from "./googleAuth.js";

/**
 * Tokens added to a call's limit for the model's thinking when no `thinkingBudget` sets them: the most the 2.5 models
 * think when they choose themselves (https://docs.cloud.google.com/vertex-ai/generative-ai/docs/thinking). Gemini 3 and
 * later document no number for their levels.
 */
export const THINKING_ROOM = 8192;

/** The room for thinking on top of the answer's own limit: the budget when one is set (0 = none), else THINKING_ROOM. */
export const thinkingRoom = (budget: number | undefined): number => (budget !== undefined && budget >= 0 ? budget : THINKING_ROOM);

/**
 * Google refuses some accounts with a 400 rather than a 401 or 403: a Gemini API key it does not accept
 * (`API_KEY_INVALID`) and an account it will not serve (`FAILED_PRECONDITION`: billing off, a country it does not
 * serve). Another deployment may answer, as after a refused key elsewhere.
 */
const ACCOUNT_REFUSED = /API_KEY_INVALID|FAILED_PRECONDITION/;

/** How much a Gemini 3 or later model thinks before it answers (`thinkingLevel`). */
export const THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** Where the calls go and how they are authorized: Vertex AI in a project and location, or the Gemini API with a key. */
export type GeminiBackend =
  | { kind: "vertex"; project: string; location: string; credentials: GoogleCredentials }
  | { kind: "gemini"; apiKey?: string | undefined };

export interface GeminiOptions {
  id: string;
  model: string;
  backend: GeminiBackend;
  /** The model accepts images (every Gemini model does; default true). */
  vision?: boolean;
  /** Gemini 3 and later: how much the model thinks. Gemini 2.5 refuses it (use thinkingBudget). */
  thinkingLevel?: ThinkingLevel | undefined;
  /** Gemini 2.5: tokens the model may think (0 off where the model allows it, -1 its own choice). */
  thinkingBudget?: number | undefined;
  /** Longest time one streamed answer may take (ms). */
  timeoutMs?: number | undefined;
  /** Longest wait for the first token (ms). */
  firstTokenTimeoutMs?: number | undefined;
  /** Longest pause between two tokens once the answer started (ms). */
  stallTimeoutMs?: number | undefined;
  /** Replaces the global fetch for the model calls (the answer's size limits; tests). */
  fetch?: typeof fetch;
  /** true = may get a private assistant's data, false = counts as outside (models/location.ts). */
  privateOverride?: boolean | undefined;
  /** Where it processes the data as the operator set it (ChatModel.region); unset: by its address (the location). */
  region?: Region | undefined;
  /** How its output is marked as AI-generated (ChatModel.outputMarking). */
  outputMarking?: string | undefined;
}

/** The Gemini API's address (Google AI Studio keys). */
export const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta";

/** Vertex AI locations served by a multi-region endpoint (aiplatform.<location>.rep.googleapis.com). */
const MULTI_REGIONS = new Set(["eu", "us"]);

/**
 * Vertex AI's address for a project and location: the global endpoint, a multi-region (`eu`, `us`) or a region
 * (`europe-west8`). The host names the location, so models/region.ts reads where the data is processed from it.
 */
export function vertexBaseUrl(project: string, location: string): string {
  const host =
    location === "global" ? "aiplatform.googleapis.com" : MULTI_REGIONS.has(location) ? `aiplatform.${location}.rep.googleapis.com` : `${location}-aiplatform.googleapis.com`;
  return `https://${host}/v1/projects/${project}/locations/${location}`;
}

/** Image formats Gemini reads; the router replaces the others (GIF) with a note (ChatModel.imageTypes). */
const IMAGE_TYPES = new Set<ImageInput["mediaType"]>(["image/png", "image/jpeg", "image/webp"]);

/** Finish reasons that mean a filter of the provider stopped the answer: a refusal. */
const REFUSED = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "MODEL_ARMOR", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION"]);

/** Finish reasons that mean the answer broke: another model may answer while nothing was sent. */
const BROKEN = new Set(["MALFORMED_FUNCTION_CALL", "UNEXPECTED_TOOL_CALL", "MALFORMED_RESPONSE", "TOO_MANY_TOOL_CALLS"]);

/**
 * Google's value for a function call that the model did not make in this conversation (another model's, or a rebuilt
 * one): Gemini 3 and later refuse a function call of the current turn without its thought signature (400).
 */
export const SKIP_SIGNATURE = "skip_thought_signature_validator";

/** One part of a Gemini message, as the API sends it (fields this server does not read are kept for replay). */
interface Part {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name?: string; args?: unknown };
  [key: string]: unknown;
}

interface Usage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  toolUsePromptTokenCount?: number;
}

/** What a step that called tools replays to the same deployment: the model's own parts, thought signatures included. */
interface RawParts {
  deployment: string;
  parts: Part[];
}

const isRawParts = (v: unknown): v is RawParts =>
  !!v && typeof v === "object" && typeof (v as RawParts).deployment === "string" && Array.isArray((v as RawParts).parts);

/**
 * Gemini models through Google's own API (generateContent, streamed as Server-Sent Events): on Vertex AI, authorized
 * with Google credentials, or on the Gemini API with a key. One protocol, two addresses.
 */
export class GeminiChat implements ChatModel {
  readonly provider: "vertex" | "gemini";
  readonly id: string;
  readonly model: string;
  readonly vision: boolean;
  readonly imageTypes = IMAGE_TYPES;
  readonly baseUrl: string;
  readonly privateOverride: boolean | undefined;
  readonly region: Region | undefined;
  readonly outputMarking: string | undefined;

  constructor(private readonly o: GeminiOptions) {
    this.provider = o.backend.kind;
    this.id = o.id;
    this.model = o.model;
    this.vision = o.vision ?? true;
    this.baseUrl = o.backend.kind === "vertex" ? vertexBaseUrl(o.backend.project, o.backend.location) : GEMINI_API_URL;
    this.privateOverride = o.privateOverride;
    this.region = o.region;
    this.outputMarking = o.outputMarking;
  }

  /** A Gemini API deployment needs its key; Vertex AI's credentials are read at the first call (a failure there fails over). */
  available(): boolean {
    return this.o.backend.kind === "vertex" || Boolean(this.o.backend.apiKey);
  }

  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const deadline = callDeadline(req.signal, this.o.timeoutMs ?? DEFAULT_TIMEOUT_MS, this.o.firstTokenTimeoutMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS, this.o.stallTimeoutMs);
    try {
      yield* this.read(req, deadline);
    } finally {
      deadline.done();
    }
  }

  private get url(): string {
    const models = this.o.backend.kind === "vertex" ? "publishers/google/models" : "models";
    return `${this.baseUrl}/${models}/${encodeURIComponent(this.o.model)}:streamGenerateContent?alt=sse`;
  }

  /**
   * The headers that authorize a call: Vertex AI's access token (fetched or renewed when needed, within the call's
   * deadlines: a token endpoint that does not answer is a slow first token), or the API key.
   */
  private async auth(signal: AbortSignal): Promise<Record<string, string>> {
    const b = this.o.backend;
    if (b.kind === "gemini") return b.apiKey ? { "x-goog-api-key": b.apiKey } : {};
    try {
      return await abortable(b.credentials.headers(), signal);
    } catch (err) {
      if (signal.aborted) throw err;
      // The library's own words for the logs only (masked in ModelError); no cause attached, which may hold the request.
      throw new ModelError("could not get Google credentials", true, undefined, String((err as Error)?.message ?? err).slice(0, 300));
    }
  }

  private body(req: ChatRequest): Record<string, unknown> {
    const thinking =
      this.o.thinkingLevel !== undefined
        ? { thinkingConfig: { thinkingLevel: this.o.thinkingLevel.toUpperCase() } }
        : this.o.thinkingBudget !== undefined
          ? { thinkingConfig: { thinkingBudget: this.o.thinkingBudget } }
          : {};
    const temperature = sendableTemperature(req.temperature);
    return {
      contents: toGeminiContents(req.messages, { provider: this.provider, deployment: this.id }),
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      // Google's limit covers thinking and the answer together: room for the thinking keeps short answers from coming back empty.
      generationConfig: { maxOutputTokens: req.maxOutputTokens + thinkingRoom(this.o.thinkingBudget), ...(temperature === undefined ? {} : { temperature }), ...thinking },
      // JSON Schema as the tools write it (parametersJsonSchema), not the OpenAPI subset of `parameters`.
      // A step that may call no tool goes without them, as before 1.0.52.
      ...(req.tools?.length && req.toolChoice !== "none"
        ? { tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] }
        : {}),
    };
  }

  private async *read(req: ChatRequest, deadline: CallDeadline): AsyncIterable<ChatChunk> {
    let res: Response;
    try {
      const auth = await this.auth(deadline.signal);
      res = await (this.o.fetch ?? fetch)(this.url, {
        method: "POST",
        signal: deadline.signal,
        headers: { "content-type": "application/json", ...injectTraceHeaders({}), ...auth },
        body: JSON.stringify(this.body(req)),
      });
    } catch (err) {
      if (req.signal.aborted) throw err;
      const expired = deadline.expired(false);
      if (expired) throw expired;
      if (err instanceof ModelError) throw err;
      const cause = (err as Error).cause instanceof Error ? `: ${((err as Error).cause as Error).message}` : "";
      throw Object.assign(new ModelError(`connection failed: ${(err as Error).message}${cause}`, true), { cause: err });
    }
    if (!res.ok || !res.body) {
      const text = await errorText(res);
      // A token Google no longer accepts (revoked, or the account changed): the next call gets a new one.
      if (res.status === 401 && this.o.backend.kind === "vertex") this.o.backend.credentials.reset();
      throw new ModelError(`upstream ${res.status}`, failsOver(res.status, text) || (res.status === 400 && ACCOUNT_REFUSED.test(text)), res.status, text.slice(0, 300));
    }
    const calls: { id: string; name: string; input: Record<string, unknown> }[] = [];
    /** The model's parts in order, for the next step of a tool loop (consecutive plain text joined). */
    const parts: Part[] = [];
    let emitted = false;
    /** The finish reason, once Google gave one. */
    let finished: string | null = null;
    let refused = false;
    let usage: Usage | null = null;
    /** Characters the model wrote (text, thoughts, tool arguments), to estimate output an early end leaves unreported. */
    let wrote = 0;
    let reported = false;
    // Google took the call: from here its prompt is billed, also when the answer ends early.
    try {
      try {
        for await (const data of readSseData(res.body)) {
          let parsed: {
            candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
            promptFeedback?: { blockReason?: string };
            usageMetadata?: Usage;
            error?: { message?: string } | string;
          };
          try {
            parsed = JSON.parse(data);
          } catch {
            // As for the OpenAI-compatible stream: an empty event carries nothing, any other not in JSON breaks the stream.
            if (!data.trim()) continue;
            throw notJson(data, emitted);
          }
          if (parsed.error) {
            const message = typeof parsed.error === "string" ? parsed.error : parsed.error.message;
            throw new ModelError("stream error", !emitted, undefined, String(message ?? "unknown").slice(0, 300));
          }
          if (parsed.usageMetadata) usage = parsed.usageMetadata;
          const candidate = parsed.candidates?.[0];
          for (const part of candidate?.content?.parts ?? []) {
            // Thoughts, signatures and tool calls count as the model answering, not only text.
            if (part.text || part.thoughtSignature || part.functionCall) deadline.started();
            wrote += part.text?.length ?? 0;
            if (part.text && !part.thought) {
              emitted = true;
              yield { type: "text", text: part.text };
            }
            if (part.functionCall?.name) {
              const args = part.functionCall.args;
              const input = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
              wrote += JSON.stringify(input).length;
              calls.push({ id: part.functionCall.id || `call_${randomBytes(8).toString("hex")}`, name: part.functionCall.name, input });
            }
            keep(parts, part);
          }
          // A question the provider's filters refused has no candidate, only the reason.
          const reason = candidate?.finishReason ?? (parsed.promptFeedback?.blockReason ? "SAFETY" : undefined);
          if (!reason) continue;
          finished = reason;
          if (BROKEN.has(reason)) throw new ModelError(`the answer ended with ${reason}`, !emitted);
          if (REFUSED.has(reason) && !refused) {
            refused = true;
            yield { type: "refusal" };
          }
        }
        if (!finished) throw new ModelError("stream ended before the answer was finished", !emitted);
        // Nothing to show (thinking used up the limit, or an empty answer): another deployment answers instead of a blank.
        if (!emitted && !calls.length && !refused) throw new ModelError(`the answer ended with ${finished} before any text`, true);
        // Cut short after it began: what was shown cannot be taken back, so it stays, and is counted.
        if (finished !== "STOP" && !REFUSED.has(finished)) metrics.geminiAnswersCut.inc({ deployment: this.id, reason: finished });
        // Read in full: no stall while the caller handles the tool calls below.
        deadline.done();
      } catch (err) {
        if (req.signal.aborted) throw err;
        throw streamError(err, emitted, deadline);
      }
      if (calls.length) {
        const raw: RawParts = { deployment: this.id, parts };
        yield { type: "raw", provider: this.provider, content: raw };
        for (const call of calls) yield { type: "tool_call", call };
      }
      reported = true;
      // Thinking is billed as output; a usage report missing from the stream is estimated.
      yield usage
        ? { type: "usage", inputTokens: (usage.promptTokenCount ?? 0) + (usage.toolUsePromptTokenCount ?? 0), outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) }
        : { type: "usage", inputTokens: estimateInputTokens(req), outputTokens: estimateTokens(wrote) };
    } finally {
      // Ended early (stopped, failed, cut off, or the caller stopped reading): what was billed still counts.
      if (!reported) {
        req.onPartialUsage?.({
          inputTokens: usage?.promptTokenCount ?? estimateInputTokens(req),
          outputTokens: Math.max((usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0), estimateTokens(wrote)),
        });
      }
    }
  }
}

/** A promise that also ends, with the signal's reason, when the signal aborts (what it waits for goes on unheeded). */
function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason as Error);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason as Error);
    signal.addEventListener("abort", stop, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", stop);
        resolve(v);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(err as Error);
      },
    );
  });
}

/** Adds a streamed part to the parts kept for replay: plain text joins the plain text before it. */
function keep(parts: Part[], part: Part): void {
  const last = parts[parts.length - 1];
  const plain = (p: Part | undefined) => !!p && typeof p.text === "string" && Object.keys(p).length === 1;
  if (plain(part) && plain(last)) last!.text += part.text!;
  else parts.push({ ...part });
}

/**
 * Provider-neutral transcript -> Gemini contents. A step that called tools is replayed as the model wrote it when it
 * comes from this deployment (its thought signatures are valid only there); any other is rebuilt, with Google's value
 * for a function call without a signature. A tool result names its call's id only when the model gave the call one.
 */
export function toGeminiContents(turns: ChatTurn[], self: { provider: string; deployment: string }): { role: "user" | "model"; parts: Part[] }[] {
  const out: { role: "user" | "model"; parts: Part[] }[] = [];
  /** Ids of the function calls the last model turn sent with an id of the model's own. */
  let ids = new Set<string>();
  for (const t of turns) {
    if (t.role === "user") {
      // Images before the text, as Google advises (the router left only those of IMAGE_TYPES).
      const parts: Part[] = (t.images ?? []).map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.data } }));
      if (t.content || !parts.length) parts.push({ text: t.content });
      out.push({ role: "user", parts });
    } else if (t.role === "assistant") {
      ids = new Set();
      const raw = t.raw?.provider === self.provider && isRawParts(t.raw.content) && t.raw.content.deployment === self.deployment ? t.raw.content : null;
      if (raw) {
        for (const p of raw.parts) if (p.functionCall?.id) ids.add(p.functionCall.id);
        out.push({ role: "model", parts: raw.parts });
        continue;
      }
      // An earlier answer goes back as plain text, without the signature its last part may have had: Google checks
      // signatures only on function calls. Checked live on 2026-12-15 (gemini-3.5-flash, location eu, thinkingLevel
      // minimal): a second turn carrying the first answer this way was accepted.
      const parts: Part[] = t.content ? [{ text: t.content }] : [];
      (t.toolCalls ?? []).forEach((c, i) => parts.push({ functionCall: { name: c.name, args: c.input }, ...(i === 0 ? { thoughtSignature: SKIP_SIGNATURE } : {}) }));
      if (parts.length) out.push({ role: "model", parts });
    } else {
      out.push({
        role: "user",
        parts: t.results.map((r) => ({
          functionResponse: { ...(ids.has(r.callId) ? { id: r.callId } : {}), name: r.name, response: r.isError ? { error: r.content || "(empty)" } : { output: r.content || "(empty)" } },
        })),
      });
    }
  }
  return out;
}

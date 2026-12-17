import type { AddressForm, Region } from "@m-ai-a/protocol";
import { maskSecrets } from "../lib/secrets.js";

/** Plain text turn (stored conversation history). */
export interface TextTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResult {
  callId: string;
  name: string;
  content: string;
  isError?: boolean;
}

/** A tool the model may call (JSON Schema input). */
export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** An image the user attached (only on the current question). */
export interface ImageInput {
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  /** Base64, no data: prefix. */
  data: string;
}

/**
 * One turn of the provider-neutral transcript. Assistant turns produced in this
 * run may carry the provider's raw content (`raw`), which the same provider
 * replays verbatim (e.g. reasoning blocks that must accompany tool calls).
 */
export type ChatTurn =
  | { role: "user"; content: string; images?: ImageInput[] }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[]; raw?: { provider: string; content: unknown } }
  | { role: "tool"; results: ToolResult[] };

/** A retrieved passage, numbered as the model should cite it ([1], [2], ...). */
export interface SourcePassage {
  index: number;
  /** The chunk it comes from, when it comes from the index (a follow-up search leaves it out). */
  chunkId?: string | undefined;
  documentId: string;
  /**
   * The knowledge source its document is in, when known (retrieval sets it): documents of one source with different
   * titles that share an address are different items linking to one page, not one page (PageNumbers in runs/prompt.ts).
   */
  sourceId?: string | undefined;
  title: string;
  url: string | null;
  heading: string | null;
  content: string;
  /** Dates the document declares about itself (ISO 8601), when known. */
  published?: string | null | undefined;
  modified?: string | null | undefined;
  /** When the document is an event: its first and last day (YYYY-MM-DD); end null for one day. */
  eventStart?: string | null | undefined;
  eventEnd?: string | null | undefined;
  /** A verified answer the team wrote (from an `answers` source). */
  verified?: boolean | undefined;
  /**
   * From an official website outside the organisation's own sources (1.0.50, the official-sites search): its host.
   * Not in the index: read when the question was asked.
   */
  official?: string | undefined;
  /**
   * An article of a national law read from the country's database of laws (1.0.54, read_law_article): which act and
   * article, and which commi the passage holds (`whole`: all of them). The answer check compares the answer with it.
   */
  law?: { provider: string; actKey: string; article: string; commi: string[]; whole: boolean } | undefined;
  /** Cosine similarity (0-1) to the question, when the vector search found the passage. */
  similarity?: number | undefined;
  /**
   * Passages of other pages with (almost) the same text that retrieval left out for this one, best
   * first: an answer that only quotes passages quotes one in its place, under its number, when that
   * one fits the question and this one does not.
   */
  copies?: SourcePassage[] | undefined;
}

/** One page a web search found (1.0.50, the official-sites search): its address and title as the search gave them. */
export interface WebResult {
  url: string;
  title: string;
  /** How old the search says the page is, as it wrote it ("2 weeks ago", a date), when it says. */
  age?: string | null;
}

/** A web search limited to some sites (1.0.50). */
export interface WebSearchRequest {
  /** What to search for, as a person would type it. */
  query: string;
  /** Host names; a domain covers its subdomains. Never empty. */
  domains: string[];
  /** At most this many results are wanted. */
  maxResults: number;
  signal: AbortSignal;
  /** ISO 3166-1 country the results should favour ("IT"), when known. */
  country?: string | undefined;
}

export interface ChatRequest {
  /** Stable instructions (cacheable). */
  system: string;
  /** Conversation so far, ending with the user's question (sources already inlined by the prompt builder). */
  messages: ChatTurn[];
  /** The raw question and sources, for providers that do not call an LLM (extractive). */
  question: string;
  sources: SourcePassage[];
  maxOutputTokens: number;
  /**
   * Sampling temperature, 0 to 1 (0: the most likely words, the same answer to the same question as far as the model
   * allows); unset: the model's default. Sent only where it is safe (see SAMPLING_MARKED and each provider): never to
   * Claude (current models refuse it with a 400), nor to OpenAI's reasoning models (only their default), nor to a
   * deployment whose output is watermarked by sampling. A value outside 0 to 1 is not sent.
   */
  temperature?: number;
  signal: AbortSignal;
  /** Tools the model may call. Providers without tool support ignore them. */
  tools?: ToolDef[];
  /**
   * `none`: the model must answer in text, no tool may be called (the last step of a tool loop). Anthropic gets the
   * tools with tool_choice none: its API refuses a transcript with tool calls whose tools are not defined (400). Other
   * providers get no tools, as before 1.0.52.
   */
  toolChoice?: "none";
  /** Language of the answer (en, it, zh...), for text a provider writes itself (extractive). */
  language?: string;
  /** The assistant's form of address (1.0.47), for that text; absent = `default`. */
  address?: AddressForm;
  /** Answers that only quote passages (extractive) quote none whose fit is below this (0 to 1; 0 = off). */
  quotesFloor?: number;
  /** ...except passages the vector search found at least this similar to the question (0 = none on that alone). */
  quotesMinSimilarity?: number;
  /** The text the keyword search used for `sources` (`question` when unset): what quotes are judged against. */
  quotesQuery?: string;
  /**
   * Awaited before the call goes on to another deployment after one failed (a failover). What it throws ends the call
   * instead, so a caller can stop there (e.g. a run whose widget was paused meanwhile starts no other model).
   */
  beforeFailover?: () => Promise<void>;
  /**
   * Called once when a call the provider took ends without its usage chunk (stopped, failed, cut off, or the caller
   * stopped reading): the tokens used so far, estimated where the provider did not say. Never with a usage chunk too.
   * The router adds the deployment.
   */
  onPartialUsage?: (usage: { inputTokens: number; outputTokens: number }, deploymentId?: string) => void;
}

export type ChatChunk =
  | { type: "text"; text: string }
  | { type: "usage"; inputTokens: number; outputTokens: number }
  | { type: "refusal" }
  | { type: "tool_call"; call: ToolCall }
  /** Provider-specific assistant content to replay on the next step of a tool loop. */
  | { type: "raw"; provider: string; content: unknown }
  /** The passages the answer cites, under the numbers it gives them (answers that only quote passages may quote a copy in a passage's place). */
  | { type: "sources"; sources: SourcePassage[] };

export interface ChatModel {
  /** Deployment id, unique in the registry. */
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  /** Accepts images in user turns. The router strips them (with a note) for models that do not. */
  readonly vision?: boolean;
  /** With vision, the image formats it reads, when not all: the router strips the others (with a note). */
  readonly imageTypes?: ReadonlySet<ImageInput["mediaType"]>;
  /** Context window in tokens, when known to be small; long inputs (files) are cut to fit it. */
  readonly contextTokens?: number | undefined;
  /** API address, when not the provider's default (reports tell local servers from cloud ones). */
  readonly baseUrl?: string | undefined;
  /** The operator's say on data privacy: true = may get a private assistant's data, false = counts as outside (models/location.ts). */
  readonly privateOverride?: boolean | undefined;
  /** Counts as outside whatever its address (models/location.ts). */
  readonly outside?: boolean | undefined;
  /**
   * The address guard refuses its address, so no call reaches it: `outbound` while private addresses
   * may not be called, `address` always (a cloud metadata service).
   */
  readonly refusedAddress?: "outbound" | "address" | undefined;
  /** Where it processes the data as the operator set it (models/region.ts); unset: the default for its address. */
  readonly region?: Region | undefined;
  /** How its output is marked as AI-generated, as the operator states it (OUTPUT_MARKINGS); unset: not stated. */
  readonly outputMarking?: string | undefined;
  /** False when credentials are missing; the router skips it. */
  available(): boolean;
  stream(req: ChatRequest): AsyncIterable<ChatChunk>;
  /**
   * The provider's own web search, limited to some sites (1.0.50): only providers that have one. Reports the call's
   * tokens through `onUsage` (results the provider loads count as input); throws ModelError like stream().
   */
  webSearch?(req: WebSearchRequest, onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void): Promise<WebResult[]>;
}

export interface EmbeddingModel {
  readonly id: string;
  readonly model: string;
  /** API address (where the texts go). */
  readonly baseUrl?: string | undefined;
  /** The operator's say on data privacy: true = may get a private assistant's data, false = counts as outside (models/location.ts). */
  readonly privateOverride?: boolean | undefined;
  /** Where it processes the texts as the operator set it (models/region.ts); unset: the default for its address. */
  readonly region?: Region | undefined;
  /** Texts sent in one request (EMBEDDINGS_BATCH_SIZE); unset: 64. Many texts embedded this many at a time keep what each request made when another fails. */
  readonly batchSize?: number | undefined;
  /** One vector per text, in their order; throws when a request fails or answers another count. */
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

/** Provider failure. `retryable` errors may fail over to the next deployment if no text was emitted yet. */
export class ModelError extends Error {
  /** What the model server answered (shortened, key-like strings hidden): for server logs only, never sent or stored. */
  readonly detail?: string;

  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
    detail?: string,
  ) {
    super(message);
    this.name = "ModelError";
    if (detail !== undefined) this.detail = maskSecrets(detail);
  }
}

/**
 * The web search itself failed (its engine busy or unavailable, a query it refused, or the model stopped before
 * searching), not the model's API (1.0.50): it does not count against the deployment's answers.
 */
export class WebSearchFailed extends ModelError {
  constructor(message: string) {
    super(message, false);
    this.name = "WebSearchFailed";
  }
}

/**
 * Output markings that work by sampling (vLLM's Gumbel watermark, plan row 42): it marks nothing at a low temperature, so a
 * deployment marked this way gets no temperature and samples at the model's default.
 */
export const SAMPLING_MARKED = new Set(["vllm-gumbel"]);

/** The temperature to send: a number from 0 to 1, else none (undefined). */
export const sendableTemperature = (t: number | undefined): number | undefined => (typeof t === "number" && Number.isFinite(t) && t >= 0 && t <= 1 ? t : undefined);

/** Temporary failures: a timeout, a conflict, a rate limit, a server error, or 424 (AWS Bedrock: the model failed while it answered; "retry your request"). */
export const isRetryableStatus = (status: number): boolean => status === 408 || status === 409 || status === 424 || status === 429 || status >= 500;

/**
 * Whether another deployment may answer after this error: temporary failures, and problems of this
 * deployment's account or server (bad or revoked key, no credit, model not loaded, an AWS Bedrock model id that needs
 * an inference profile) rather than of the request.
 */
export function failsOver(status: number, message = ""): boolean {
  if (isRetryableStatus(status) || [401, 402, 403, 404].includes(status)) return true;
  return status === 400 && (/credit balance|billing|quota|insufficient (funds|credit)|no models? (is |are )?loaded|model .{0,80}not (found|loaded)|model_not_found/i.test(message) || ON_DEMAND_UNSUPPORTED.test(message));
}

/** AWS Bedrock's 400 for a base model id where only an inference profile serves the model ("…with on-demand throughput isn't supported"). */
export const ON_DEMAND_UNSUPPORTED = /with on-demand throughput isn.t supported/i;

/**
 * A provider's content filter refused the prompt with an error rather than with a refusal in the answer (see
 * promptFiltered in openaiCompatible.ts): the request is at fault, and another deployment must not get round a filter
 * the operator chose, so the router ends the call with it (no failover, nothing counted against the deployment).
 */
export class PromptFiltered extends ModelError {
  constructor(status: number, detail: string) {
    super(`upstream ${status}`, false, status, detail);
    this.name = "PromptFiltered";
  }
}

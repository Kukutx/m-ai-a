import type { AddressForm, OrganizationSector, Region } from "@m-ai-a/protocol";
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
   * Given to a model as context only (the earlier service's page for a follow-up that only says who it is for,
   * runs/assist.ts): an answer that only quotes never quotes it.
   */
  context?: boolean | undefined;
  /**
   * A short page given whole by the search (retrieve.ts WHOLE_PAGE_MAX), its content the whole page, or the two passages
   * matched in it when the whole did not fit: the passage the search matched in it, which an answer that only quotes
   * quotes and the card previews. One passage of its document.
   */
  matched?: { heading: string | null; content: string } | undefined;
  /**
   * Of such a page: the next passage the search matched in it, when it matched more than one. An answer that only quotes
   * quotes both, as it did when the page's two best passages were given apart.
   */
  alsoMatched?: { heading: string | null; content: string } | undefined;
  /**
   * Of such a page: what a later search in this answer leaves out for it, its chunk and either its document (given whole)
   * or the other passage given with it.
   */
  given?: string[] | undefined;
  /**
   * From an official website outside the organisation's own sources (1.0.50, the official-sites search): its host.
   * Not in the index: read when the question was asked.
   */
  official?: string | undefined;
  /** Found only through the organization's search glossary (1.0.55), added to the question's own passages. */
  glossary?: boolean | undefined;
  /** One of the question's own passages that the search glossary placed above one its own search ranked higher (1.0.55). */
  glossaryRaised?: boolean | undefined;
  /**
   * The search glossary's terms the passage holds (1.0.55), each with the question's words it stands for: an answer
   * that only quotes passages counts those words as held where the term is (title or heading, or text).
   */
  equivalents?: { words: string[]; stands: string[] }[] | undefined;
  /**
   * An article of a national law read from the country's database of laws (1.0.54, read_law_article): which act and
   * article, and which commi the passage holds (`whole`: all of them). The answer check compares the answer with it.
   * `asked`: the commi asked, when only some were (1.0.55): kept with the citation, so a follow-up reads them again.
   */
  law?: { provider: string; actKey: string; article: string; commi: string[]; whole: boolean; asked?: string[] | undefined } | undefined;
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
  signal: AbortSignal;
  /** Tools the model may call. Providers without tool support ignore them. */
  tools?: ToolDef[];
  /**
   * `none`: the model must answer in text, no tool may be called (the last step of a tool loop). Anthropic gets the
   * tools with tool_choice none: its API refuses a transcript with tool calls whose tools are not defined (400). Other
   * providers get no tools, as before 1.0.52.
   */
  toolChoice?: "none";
  /**
   * An answer without a word, a tool call or a refusal is a complete one: after a handoff the model is told to write
   * nothing more, and a connection test only asks whether the model answers. Otherwise it is a failure, and the next
   * deployment answers instead of a blank.
   */
  mayBeEmpty?: boolean;
  /** Language of the answer (en, it, zh...), for text a provider writes itself (extractive). */
  language?: string;
  /** The assistant's form of address (1.0.47), for that text; absent = `default`. */
  address?: AddressForm;
  /** Whom the organization serves (1.0.55), for that text's wording; absent = `general`. */
  sector?: OrganizationSector;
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
 * The model ended its answer with nothing to show (its limit used up by reasoning, or no words at all): the next
 * deployment may answer. It answered, though: that does not count against its health, which a helper call with a small
 * limit would otherwise use up for the answers too.
 */
export class EmptyAnswer extends ModelError {
  constructor(finish: string) {
    super(`the answer ended with ${finish} before any text`, true);
    this.name = "EmptyAnswer";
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

/** Temporary failures: a timeout, a conflict, a rate limit, a server error, or 424 (AWS Bedrock: the model failed while it answered; "retry your request"). */
export const isRetryableStatus = (status: number): boolean => status === 408 || status === 409 || status === 424 || status === 429 || status >= 500;

/**
 * Whether another deployment may answer after this error: temporary failures, and problems of this
 * deployment's account or server (bad or revoked key, no credit, model not loaded, an AWS Bedrock model id that needs
 * an inference profile or that AWS does not know) rather than of the request.
 */
export function failsOver(status: number, message = ""): boolean {
  if (isRetryableStatus(status) || [401, 402, 403, 404].includes(status)) return true;
  return status === 400 && (/credit balance|billing|quota|insufficient (funds|credit)|no models? (is |are )?loaded|model .{0,80}not (found|loaded)|model_not_found/i.test(message) || ON_DEMAND_UNSUPPORTED.test(message) || MODEL_ID_INVALID.test(message));
}

/** AWS Bedrock's 400 for a base model id where only an inference profile serves the model ("…with on-demand throughput isn't supported"). */
export const ON_DEMAND_UNSUPPORTED = /with on-demand throughput isn.t supported/i;

/** AWS Bedrock's 400 for a model id it does not know, or not in that Region ("The provided model identifier is invalid."). */
export const MODEL_ID_INVALID = /provided model identifier is invalid/i;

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

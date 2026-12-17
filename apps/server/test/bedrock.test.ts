/**
 * Claude on AWS Bedrock's Messages API (1.0.54), offline: the requests and answers replayed in the shapes AWS and Anthropic
 * document (https://docs.aws.amazon.com/bedrock/latest/userguide/inference-messages-api.html), errors in AWS's and in
 * Anthropic's body shape (AWS does not document the body on this route). Nothing here calls AWS.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnthropicChat } from "../src/models/anthropic.js";
import { listProviderModels, targetProblem, testConnection } from "../src/models/connections.js";
import { AWS_BEDROCK } from "../src/models/endpointRegions.js";
import { modelProblem } from "../src/models/problems.js";
import { serviceName } from "../src/models/region.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatRequest } from "../src/models/types.js";
import { ModelError } from "../src/models/types.js";
import { officialSearchState } from "../src/readiness/readiness.js";

const BASE = "https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic";
const MODEL = "eu.anthropic.claude-haiku-5-5";
// A placeholder, never a real key (AWS does not document the shape of its keys).
const KEY = "test-bedrock-key-0123456789abcdefghijklmnop";

// The connection test calls through guardedFetch: a stand-in here, so that nothing leaves this machine.
const net = vi.hoisted(() => ({
  answer: (async () => {
    throw new Error("no network in this test");
  }) as (url: string, init: RequestInit) => Promise<Response>,
  calls: [] as { url: string; headers: Headers; body: Record<string, unknown> | null }[],
}));
vi.mock("../src/knowledge/safeFetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/knowledge/safeFetch.js")>()),
  guardedFetch: () => fake,
}));

async function fake(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  net.calls.push({ url, headers: new Headers(init.headers), body: typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null });
  return net.answer(url, init);
}

afterEach(() => {
  net.calls.length = 0;
  net.answer = async () => {
    throw new Error("no network in this test");
  };
});

/** A Messages API stream (server-sent events). */
const sse = (...events: Record<string, unknown>[]) =>
  new Response(events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
const start = (usage: Record<string, number> = { input_tokens: 25, cache_creation_input_tokens: 0, cache_read_input_tokens: 1200, output_tokens: 1 }) => ({
  type: "message_start",
  message: { id: "msg_bdrk_01", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage },
});
const text = (index: number, ...parts: string[]) => [
  { type: "content_block_start", index, content_block: { type: "text", text: "" } },
  ...parts.map((t) => ({ type: "content_block_delta", index, delta: { type: "text_delta", text: t } })),
  { type: "content_block_stop", index },
];
const end = (stop_reason: string, output_tokens: number) => [
  { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens } },
  { type: "message_stop" },
];

const chat = (over: Partial<ConstructorParameters<typeof AnthropicChat>[0]> = {}) => new AnthropicChat({ id: "bedrock", model: MODEL, apiKey: KEY, baseUrl: BASE, fetch: fake as typeof fetch, ...over });
const request = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  system: "Answer from the sources.",
  messages: [{ role: "user", content: "Quando apre l'anagrafe?" }],
  question: "Quando apre l'anagrafe?",
  sources: [],
  maxOutputTokens: 512,
  signal: new AbortController().signal,
  ...over,
});
async function collect(stream: AsyncIterable<ChatChunk>): Promise<ChatChunk[]> {
  const out: ChatChunk[] = [];
  for await (const c of stream) out.push(c);
  return out;
}
/** The error a call ends with. */
async function failure(model: AnthropicChat): Promise<ModelError> {
  try {
    await collect(model.stream(request()));
  } catch (err) {
    return err as ModelError;
  }
  throw new Error("the call did not fail");
}

describe("Claude on AWS Bedrock's Messages API", () => {
  it("calls the address's /v1/messages with the Bedrock API key as a bearer token, the inference profile and no Anthropic-only parameters", async () => {
    net.answer = async () => sse(start(), ...text(0, "Buon", "giorno"), ...end("end_turn", 6));
    const chunks = await collect(chat().stream(request()));
    expect(net.calls).toHaveLength(1);
    const [call] = net.calls;
    expect(call!.url).toBe(`${BASE}/v1/messages`);
    // The SDK sends the key as a bearer token, as AWS documents for Bedrock API keys (api-keys-use.html).
    expect(call!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(call!.headers.get("anthropic-version")).toBeTruthy();
    // No beta header, and no server-side fallbacks (Bedrock has none: the router fails over instead).
    expect(call!.headers.get("anthropic-beta")).toBeNull();
    expect(call!.body).toMatchObject({ model: MODEL, stream: true, max_tokens: 512 });
    expect(call!.body).not.toHaveProperty("fallbacks");
    expect(call!.body).not.toHaveProperty("betas");
    // Prompt caching through explicit breakpoints (Bedrock has no automatic top-level cache_control).
    expect(call!.body!.system).toEqual([{ type: "text", text: "Answer from the sources.", cache_control: { type: "ephemeral" } }]);
    expect(call!.body).not.toHaveProperty("cache_control");
    // Streamed text, then the usage with the cached input counted.
    expect(chunks.filter((c) => c.type === "text").map((c) => (c as { text: string }).text)).toEqual(["Buon", "giorno"]);
    expect(chunks.at(-1)).toEqual({ type: "usage", inputTokens: 1225, outputTokens: 6 });
  });

  it("returns a tool call with its whole input", async () => {
    net.answer = async () =>
      sse(
        start({ input_tokens: 300, output_tokens: 1 }),
        ...text(0, "Cerco."),
        { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_bdrk_01", name: "search_knowledge", input: {} } },
        { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"query":"orari ' } },
        { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: 'anagrafe"}' } },
        { type: "content_block_stop", index: 1 },
        ...end("tool_use", 40),
      );
    const tools = [{ name: "search_knowledge", description: "Search the knowledge", parameters: { type: "object", properties: { query: { type: "string" } } } }];
    const chunks = await collect(chat().stream(request({ tools })));
    expect(net.calls[0]!.body!.tools).toEqual([{ name: "search_knowledge", description: "Search the knowledge", input_schema: tools[0]!.parameters }]);
    expect(chunks.find((c) => c.type === "tool_call")).toEqual({ type: "tool_call", call: { id: "toolu_bdrk_01", name: "search_knowledge", input: { query: "orari anagrafe" } } });
    expect(chunks.at(-1)).toEqual({ type: "usage", inputTokens: 300, outputTokens: 40 });
  });

  it("passes a refusal on, with the usage of the call", async () => {
    net.answer = async () => sse(start({ input_tokens: 50, output_tokens: 1 }), ...end("refusal", 3));
    const chunks = await collect(chat().stream(request()));
    expect(chunks).toEqual([{ type: "refusal" }, { type: "usage", inputTokens: 50, outputTokens: 3 }]);
  });

  // Status, body (AWS's shape, then Anthropic's), whether another model takes over, and what the connection test says.
  const ERRORS: [string, number, string[], boolean, string, RegExp | null][] = [
    ["throttling", 429, ['{"message":"Too many requests, please wait before trying again."}', '{"type":"error","error":{"type":"rate_limit_error","message":"Rate limited"}}'], true, "rate_limited", null],
    ["model not ready", 429, ['{"message":"Model is not ready for inference. Retry your request."}'], true, "rate_limited", null],
    ["service unavailable", 503, ['{"message":"Service unavailable."}'], true, "upstream_error", null],
    ["overloaded", 529, ['{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'], true, "upstream_error", null],
    ["model error", 424, ['{"message":"The model returned an error. Retry your request."}'], true, "upstream_error", null],
    ["internal error", 500, ['{"message":"Internal server error"}'], true, "upstream_error", null],
    ["access denied", 403, ['{"message":"You don\'t have access to the model with the specified model ID."}', '{"type":"error","error":{"type":"permission_error","message":"denied"}}'], true, "auth_failed", /IAM policy/],
    ["agreement being created", 403, ['{"message":"MPAgreementBeingCreated"}'], true, "auth_failed", /access to the model is enabled/],
    ["key not valid", 401, ['{"message":"Invalid API Key format: Must start with pre-defined prefix"}'], true, "auth_failed", /Bedrock API key/],
    ["use case form not sent", 404, ['{"message":"Model use case details have not been submitted for this account. Fill out the Anthropic use case details form before using the model."}'], true, "model_not_found", /use case form/],
    ["no on-demand use", 400, ['{"message":"Invocation of model ID anthropic.claude-haiku-5-5 with on-demand throughput isn\\u2019t supported. Retry your request with the ID or ARN of an inference profile that contains this model."}'], true, "model_not_found", /inference profile/],
    ["validation", 400, ['{"message":"messages: text content blocks must be non-empty"}'], false, "upstream_error", null],
  ];
  for (const [what, status, bodies, failsOver, code, says] of ERRORS) {
    it(`${what} (${status}): ${failsOver ? "another model takes over" : "no other model is tried"}, and the test says what to fix`, async () => {
      for (const body of bodies) {
        net.answer = async () => new Response(body, { status, headers: { "content-type": "application/json", "x-amzn-errortype": "Exception" } });
        const err = await failure(chat());
        expect(err, body).toBeInstanceOf(ModelError);
        expect([err.status, err.retryable], body).toEqual([status, failsOver]);
        const problem = modelProblem(err, false, AWS_BEDROCK);
        expect(problem.code, body).toBe(code);
        if (says) expect(problem.message, body).toMatch(says);
        // The advice for AWS only where the address is AWS's.
        if (says) expect(modelProblem(err, false, null).message).not.toMatch(says);
      }
    });
  }

  it("has no web search on Bedrock, so the official-websites search is not offered there and readiness says so", async () => {
    expect(serviceName({ provider: "anthropic", baseUrl: BASE })).toBe(AWS_BEDROCK);
    expect(chat().webSearch).toBeUndefined();
    expect(chat({ baseUrl: "https://vpce-0a1b2c3d4e5f67890-abcdefgh.bedrock-runtime.eu-central-1.vpce.amazonaws.com/anthropic" }).webSearch).toBeUndefined();
    // Anthropic's own API, or another address in front of it, keeps it.
    expect(typeof chat({ baseUrl: undefined }).webSearch).toBe("function");
    expect(typeof chat({ baseUrl: "https://llm-gateway.example.com" }).webSearch).toBe("function");

    const registry = (model: AnthropicChat) => {
      const r = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
      r.register(model, ["standard"]);
      return r;
    };
    const bedrock = registry(chat());
    expect(bedrock.canWebSearch("standard")).toBe(false);
    const search = { query: "carta d'identità costo", domains: ["interno.gov.it"], maxResults: 3, signal: new AbortController().signal };
    expect(await bedrock.webSearch("standard", search)).toBeNull();
    expect(net.calls).toHaveLength(0);
    expect(officialSearchState(bedrock.asConfigured(), "standard")).toBe("no_search_model");
    expect(officialSearchState(registry(chat({ id: "claude", baseUrl: undefined })).asConfigured(), "standard")).toBe("ready");
  });

  it("lists no models on Bedrock and asks for the inference profile id, without calling AWS", async () => {
    await expect(listProviderModels({ provider: "anthropic", baseUrl: BASE, apiKey: KEY }, false)).rejects.toMatchObject({ details: { reason: "no_model_list" } });
    expect(net.calls).toHaveLength(0);
  });

  it("asks for the key and for the /anthropic address in words that fit Bedrock", () => {
    expect(targetProblem({ provider: "anthropic", baseUrl: BASE, apiKey: null })).toMatch(/Bedrock API key/);
    expect(targetProblem({ provider: "anthropic", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com", apiKey: KEY })).toBe(
      "Claude on AWS Bedrock answers at the address ending in /anthropic, for example https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic",
    );
    expect(targetProblem({ provider: "anthropic", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com/openai/v1", apiKey: KEY })).toMatch(/ending in \/anthropic/);
    expect(targetProblem({ provider: "anthropic", baseUrl: `${BASE}/`, apiKey: KEY })).toBeNull();
    expect(targetProblem({ provider: "anthropic", baseUrl: BASE, apiKey: KEY })).toBeNull();
    // Other addresses and Bedrock's OpenAI-compatible route keep their rules.
    expect(targetProblem({ provider: "anthropic", baseUrl: "https://llm-gateway.example.com", apiKey: KEY })).toBeNull();
    expect(targetProblem({ provider: "openai-compatible", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com/openai/v1", apiKey: KEY })).toBeNull();
  });

  it("tests a connection without the key in its answer or its log, also when AWS's answer repeats it", async () => {
    const logged: unknown[] = [];
    const log = { warn: (o: unknown) => void logged.push(o) };
    const target = { id: "t", provider: "anthropic", baseUrl: BASE, model: MODEL, apiKey: KEY };
    net.answer = async () => sse(start({ input_tokens: 12, output_tokens: 1 }), ...text(0, "OK"), ...end("end_turn", 2));
    const ok = await testConnection(target, false, log as never);
    expect(ok).toMatchObject({ ok: true, reply: "OK", error: null });
    expect(net.calls[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    for (const echo of [`{"message":"The security token included in the request is invalid: x-api-key: ${KEY}"}`, `{"message":"Authorization: Bearer ${KEY} is not valid"}`]) {
      net.answer = async () => new Response(echo, { status: 403, headers: { "content-type": "application/json" } });
      const r = await testConnection(target, false, log as never);
      expect(r).toMatchObject({ ok: false, code: "auth_failed", status: 403 });
      expect(JSON.stringify(r)).not.toContain(KEY);
    }
    expect(logged).toHaveLength(2);
    // The log keeps what AWS said, with the key hidden.
    expect(JSON.stringify(logged)).toContain("in the request is invalid");
    expect(JSON.stringify(logged)).not.toContain(KEY);
    expect(JSON.stringify(logged)).not.toContain(KEY.slice(4, 40));
  });
});

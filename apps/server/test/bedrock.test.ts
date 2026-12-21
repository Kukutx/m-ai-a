/**
 * Claude on AWS Bedrock's Messages API (1.0.55), offline: the requests and answers replayed in the shapes AWS and Anthropic
 * document, errors in AWS's and in Anthropic's body shape (AWS does not document the body on this route). Nothing here
 * calls AWS. The request, as documented (read 2026-12-21):
 * - https://docs.aws.amazon.com/bedrock/latest/userguide/inference-messages-api.html: POST
 *   https://bedrock-runtime.{region}.amazonaws.com/anthropic/v1/messages, the model (an inference profile id) in the body,
 *   Anthropic's Messages API body and its server-sent events; `anthropic_version` in the body is InvokeModel's only.
 * - https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys-use.html: a Bedrock API key as `Authorization: Bearer`.
 * - https://platform.claude.com/docs/en/build-with-claude/claude-on-amazon-bedrock-legacy.md: the SDK's default
 *   `anthropic-version` (2026-10-21) works on bedrock-runtime for Claude 4.7 and later.
 * - https://docs.aws.amazon.com/bedrock/latest/userguide/claude-messages-adaptive-thinking.html: `output_config.effort`
 *   on Claude Opus, Sonnet and Haiku 5.5.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnthropicChat } from "../src/models/anthropic.js";
import { maskSecrets } from "../src/lib/secrets.js";
import { keyFormatError, listProviderModels, targetProblem, testConnection } from "../src/models/connections.js";
import { AWS_BEDROCK } from "../src/models/endpointRegions.js";
import { modelProblem } from "../src/models/problems.js";
import { defaultRegion, serviceName } from "../src/models/region.js";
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
    expect(call!.headers.get("content-type")).toBe("application/json");
    // The SDK sends the key as a bearer token, as AWS documents for Bedrock API keys (api-keys-use.html), and no x-api-key.
    expect(call!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(call!.headers.get("x-api-key")).toBeNull();
    // The SDK's version, which Bedrock takes for Claude 4.7 and later (another one is a change to check against AWS first).
    expect(call!.headers.get("anthropic-version")).toBe("2026-10-21");
    // No beta header, and no server-side fallbacks (Bedrock has none: the router fails over instead).
    expect(call!.headers.get("anthropic-beta")).toBeNull();
    expect(call!.body).toMatchObject({ model: MODEL, stream: true, max_tokens: 512, output_config: { effort: "low" } });
    // InvokeModel's body field, not this route's (the version is the header).
    expect(call!.body).not.toHaveProperty("anthropic_version");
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
    ["access denied", 403, ['{"message":"You don\'t have access to the model with the specified model ID."}', '{"type":"error","error":{"type":"permission_error","message":"denied"}}'], true, "auth_failed", /permissions/],
    ["agreement being created", 403, ['{"message":"MPAgreementBeingCreated"}'], true, "auth_failed", /enabled for the account/],
    ["key not valid", 401, ['{"message":"Invalid API Key format: Must start with pre-defined prefix"}'], true, "auth_failed", /Bedrock API key/],
    ["use case details not sent (models before Claude Opus 4.7)", 404, ['{"message":"Model use case details have not been submitted for this account. Fill out the Anthropic use case details form before using the model."}'], true, "model_not_found", /use case/],
    ["no on-demand use", 400, ['{"message":"Invocation of model ID anthropic.claude-haiku-5-5 with on-demand throughput isn\\u2019t supported. Retry your request with the ID or ARN of an inference profile that contains this model."}'], true, "model_not_found", /inference profile/],
    ["model id not known", 400, ['{"message":"The provided model identifier is invalid."}'], true, "model_not_found", /inference profile id/],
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
    const search = { query: "carta d'identità costo", domains: ["example.org"], maxResults: 3, signal: new AbortController().signal };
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
    expect(targetProblem({ provider: "anthropic", baseUrl: BASE, apiKey: null })).toMatchObject({ code: "auth_failed", message: expect.stringMatching(/Bedrock API key/) });
    const bare = targetProblem({ provider: "anthropic", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com", apiKey: KEY });
    expect(bare).toEqual({
      code: "unreachable",
      reason: "bedrock_address_path",
      message: "Claude on AWS Bedrock answers at the address ending in /anthropic, for example https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic",
    });
    // /anthropic ends the path: the SDK adds /v1/messages itself.
    for (const path of ["/openai/v1", "/anthropic/v1", "/anthropic/v1/messages", "/v1/anthropic/x"]) {
      expect(targetProblem({ provider: "anthropic", baseUrl: `https://bedrock-runtime.eu-south-1.amazonaws.com${path}`, apiKey: KEY }), path).toMatchObject({ reason: "bedrock_address_path" });
    }
    expect(targetProblem({ provider: "anthropic", baseUrl: `${BASE}/`, apiKey: KEY })).toBeNull();
    expect(targetProblem({ provider: "anthropic", baseUrl: BASE, apiKey: KEY })).toBeNull();
    // Other addresses and Bedrock's OpenAI-compatible route keep their rules.
    expect(targetProblem({ provider: "anthropic", baseUrl: "https://llm-gateway.example.com", apiKey: KEY })).toBeNull();
    expect(targetProblem({ provider: "openai-compatible", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com/openai/v1", apiKey: KEY })).toBeNull();
  });

  it("never sends a Bedrock model id or key to Anthropic's API: without an address it asks for AWS's", async () => {
    for (const model of [MODEL, "global.anthropic.claude-haiku-5-5", "anthropic.claude-haiku-5-5", "us-gov.anthropic.claude-haiku-5-5", "apac.anthropic.claude-haiku-5-5"]) {
      expect(targetProblem({ provider: "anthropic", baseUrl: null, apiKey: KEY, model }), model).toMatchObject({ code: "unreachable", reason: "bedrock_address_required" });
    }
    // A Bedrock API key (its two documented prefixes) with any model name.
    for (const apiKey of ["ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw", "bedrock-api-key-dGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5"]) {
      expect(targetProblem({ provider: "anthropic", baseUrl: null, apiKey, model: "claude-haiku-5-5" })).toMatchObject({ reason: "bedrock_address_required" });
    }
    // Anthropic's own model names and keys, and the same id behind an address, are fine.
    expect(targetProblem({ provider: "anthropic", baseUrl: null, apiKey: "sk-ant-test-000000000000", model: "claude-haiku-5-5" })).toBeNull();
    expect(targetProblem({ provider: "anthropic", baseUrl: BASE, apiKey: KEY, model: MODEL })).toBeNull();
    expect(targetProblem({ provider: "openai-compatible", baseUrl: "https://llm.example.com/v1", apiKey: KEY, model: "eu.anthropic.claude-haiku-5-5" })).toBeNull();
    // The connection test and the model list refuse it before any call, as saving does: 400 with the reason at baseUrl.
    const at = (reason: string) => ({ code: "bad_request", details: [{ path: "baseUrl", reason }] });
    const r = testConnection({ id: "t", provider: "anthropic", baseUrl: null, model: MODEL, apiKey: KEY }, false);
    await expect(r).rejects.toMatchObject(at("bedrock_address_required"));
    await expect(r).rejects.toMatchObject({ message: expect.stringContaining("for example https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic,") });
    const path = testConnection({ id: "t", provider: "anthropic", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com", model: MODEL, apiKey: KEY }, false);
    await expect(path).rejects.toMatchObject(at("bedrock_address_path"));
    const absk = "ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw";
    await expect(listProviderModels({ provider: "anthropic", baseUrl: null, apiKey: absk }, false)).rejects.toMatchObject(at("bedrock_address_required"));
    await expect(listProviderModels({ provider: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: absk }, false)).rejects.toMatchObject(at("bedrock_address_required"));
    // The rules without a reason keep the connection test's answer, and say their code to the model list.
    expect(await testConnection({ id: "t", provider: "anthropic", baseUrl: BASE, model: MODEL, apiKey: null }, false)).toMatchObject({ ok: false, code: "auth_failed", status: null });
    await expect(listProviderModels({ provider: "anthropic", baseUrl: null, apiKey: null }, false)).rejects.toMatchObject({ details: { reason: "auth_failed" } });
    expect(net.calls).toHaveLength(0);
  });

  it("sends a Bedrock API key only to AWS Bedrock's own address, over https, whatever the kind", () => {
    const keys = ["ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw", "bedrock-api-key-dGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5"];
    // Pasted with spaces or a line break around it, as an API client may send it.
    // Pasted with more than the key: spaces or a line break, `Bearer `, AWS's variable, quotes, a character trim() keeps.
    const padded = [
      " ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw",
      "\tbedrock-api-key-dGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5\n",
      "Bearer ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw",
      "AWS_BEARER_TOKEN_BEDROCK=ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw",
      '"ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw"',
      "\u0085ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw",
    ];
    const elsewhere = [
      "https://api.anthropic.com",
      "https://llm-gateway.example.com/anthropic",
      // Look-alikes: AWS's host as the start of another one, as a user name before another host, a typo.
      "https://bedrock-runtime.eu-south-1.amazonaws.com.attacker.example/anthropic",
      "https://bedrock-runtime.eu-south-1.amazonaws.com@attacker.example/anthropic",
      "https://bedrock-runtime.eu-south-1.amazonaws.co/anthropic",
      "https://bedrock-runtime-eu-south-1.amazonaws.com/anthropic",
    ];
    for (const apiKey of [...keys, ...padded]) {
      for (const baseUrl of elsewhere) {
        for (const provider of ["anthropic", "openai-compatible"] as const) {
          expect(targetProblem({ provider, baseUrl, apiKey, model: MODEL }), `${provider} ${baseUrl} ${JSON.stringify(apiKey)}`).toMatchObject({ code: "unreachable", reason: "bedrock_address_required" });
        }
      }
      expect(targetProblem({ provider: "anthropic", baseUrl: null, apiKey, model: "claude-haiku-5-5" }), JSON.stringify(apiKey)).toMatchObject({ reason: "bedrock_address_required" });
      // AWS's own addresses take it: a Region, a VPC endpoint, a fully qualified host, Bedrock's OpenAI-compatible route.
      expect(targetProblem({ provider: "anthropic", baseUrl: BASE, apiKey })).toBeNull();
      expect(targetProblem({ provider: "anthropic", baseUrl: "https://vpce-0a1b2c3d4e5f67890-abcdefgh.bedrock-runtime.eu-central-1.vpce.amazonaws.com/anthropic", apiKey })).toBeNull();
      expect(targetProblem({ provider: "anthropic", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com./anthropic", apiKey })).toBeNull();
      expect(targetProblem({ provider: "openai-compatible", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com/openai/v1", apiKey })).toBeNull();
    }
    // Other keys keep their rules: an address in front of Claude, a key that only has the same letters inside.
    expect(targetProblem({ provider: "anthropic", baseUrl: "https://llm-gateway.example.com", apiKey: "sk-ant-test-ABSK0000" })).toBeNull();
    expect(targetProblem({ provider: "anthropic", baseUrl: "https://llm-gateway.example.com", apiKey: KEY })).toBeNull();

    // In clear text the bearer key could be read on the way: AWS Bedrock's address is https only, for any key.
    for (const provider of ["anthropic", "openai-compatible"] as const) {
      for (const apiKey of [keys[0]!, KEY]) {
        const path = provider === "anthropic" ? "/anthropic" : "/openai/v1";
        expect(targetProblem({ provider, baseUrl: `http://bedrock-runtime.eu-south-1.amazonaws.com${path}`, apiKey }), provider).toMatchObject({ code: "unreachable", reason: "bedrock_address_https" });
        expect(targetProblem({ provider, baseUrl: `http://vpce-0a1b2c3d4e5f67890-abcdefgh.bedrock-runtime.eu-central-1.vpce.amazonaws.com${path}`, apiKey })).toMatchObject({ reason: "bedrock_address_https" });
      }
    }
    // Another address over http keeps its rules (a server on this network).
    expect(targetProblem({ provider: "openai-compatible", baseUrl: "http://localhost:11434/v1", apiKey: null })).toBeNull();
  });

  it("takes the key alone: a value with more than the key is refused, at apiKey", () => {
    const refused = [
      "Bearer ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw",
      "AWS_BEARER_TOKEN_BEDROCK=ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw",
      '"ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw"',
      "\u0085ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw",
      " ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw",
      "sk-ant-test-000000000000\n",
      "'sk-test-000000000000'",
      "sk-test-0000\u200b0000",
    ];
    for (const apiKey of refused) {
      expect(keyFormatError(apiKey), JSON.stringify(apiKey)).toMatchObject({ code: "bad_request", details: [{ path: "apiKey", reason: "key_format" }] });
    }
    // Keys alone, base64 padding at the end included; no key at all.
    for (const apiKey of ["ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw", "bedrock-api-key-dGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5JTI2WC1BbXo9MA==", "sk-ant-api03-abc_DEF-123", "sk-proj-a/b+c=", null, undefined]) {
      expect(keyFormatError(apiKey), String(apiKey)).toBeNull();
    }
  });

  it("knows Bedrock's address with a trailing dot in its host", () => {
    const dotted = "https://bedrock-runtime.eu-south-1.amazonaws.com./anthropic";
    expect(serviceName({ provider: "anthropic", baseUrl: dotted })).toBe(AWS_BEDROCK);
    expect(defaultRegion({ provider: "anthropic", baseUrl: dotted, model: MODEL }, null)).toBe("eu");
    expect(defaultRegion({ provider: "anthropic", baseUrl: "https://api.anthropic.com./" }, null)).toBe("non_eu");
    expect(chat({ baseUrl: dotted }).webSearch).toBeUndefined();
    expect(targetProblem({ provider: "anthropic", baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com./v1", apiKey: KEY })).toMatchObject({ reason: "bedrock_address_path" });
  });

  it("hides Bedrock API keys in what is logged", () => {
    // Placeholders in the documented shapes, shorter than real keys.
    const long = "ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw";
    const short = "bedrock-api-key-dGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5JTI2WC1BbXo9MA==";
    expect(maskSecrets(`invalid key ${long} given`)).toBe("invalid key [hidden] given");
    expect(maskSecrets(`invalid key ${short}, retry`)).toBe("invalid key [hidden], retry");
    expect(maskSecrets(`{"message":"${long}"}`)).toBe('{"message":"[hidden]"}');
    // Words that only start the same way stay.
    expect(maskSecrets("ABSKY is a name; bedrock-api-key-missing")).toBe("ABSKY is a name; bedrock-api-key-missing");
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

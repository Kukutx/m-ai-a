/**
 * The sampling temperature (ChatRequest.temperature, 1.0.55): what each provider's request carries, and the deployments
 * that get none. No call leaves the test: the transport is a stand-in.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnthropicChat } from "../src/models/anthropic.js";
import { buildChatModel } from "../src/models/connections.js";
import { GeminiChat } from "../src/models/gemini.js";
import { chatTemperature, OpenAICompatibleChat } from "../src/models/openaiCompatible.js";
import { forDeployment, ModelRegistry } from "../src/models/registry.js";
import { ModelError, sendableTemperature, type ChatChunk, type ChatModel, type ChatRequest } from "../src/models/types.js";

const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({
  system: "Answer from the sources.",
  messages: [{ role: "user", content: "Where is the office?" }],
  question: "Where is the office?",
  sources: [],
  maxOutputTokens: 200,
  signal: new AbortController().signal,
  ...o,
});

/** A fetch that records the body of each request and answers with `reply()`. */
function recorder(reply: () => Response) {
  const bodies: Record<string, unknown>[] = [];
  const f = (async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return reply();
  }) as unknown as typeof fetch;
  return { f, bodies };
}

const events = (lines: unknown[]) =>
  new Response(lines.map((l) => `data: ${typeof l === "string" ? l : JSON.stringify(l)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
const openaiAnswer = () => events([{ choices: [{ delta: { content: "Hi" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1 } }, "[DONE]"]);
const geminiAnswer = () => events([{ candidates: [{ content: { role: "model", parts: [{ text: "Hi" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1 } }]);
const anthropicAnswer = () =>
  new Response(
    [
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hi" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: "message_stop" },
    ]
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  );

async function drain(stream: AsyncIterable<ChatChunk>): Promise<ChatChunk[]> {
  const out: ChatChunk[] = [];
  for await (const c of stream) out.push(c);
  return out;
}

/** A deployment that records the requests it gets, and fails before any text when `fails`. */
class Taker implements ChatModel {
  readonly provider = "test";
  readonly model = "test";
  readonly seen: ChatRequest[] = [];
  constructor(
    readonly id: string,
    readonly outputMarking?: string,
    private readonly fails = false,
  ) {}
  available() {
    return true;
  }
  async *stream(r: ChatRequest): AsyncIterable<ChatChunk> {
    this.seen.push(r);
    if (this.fails) throw new ModelError("upstream 503", true, 503);
    yield { type: "text", text: `from ${this.id}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

const registry = () => new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });

describe("the temperature a request may carry", () => {
  it("is a number from 0 to 1; anything else is not sent", () => {
    expect([0, 0.2, 1].map(sendableTemperature)).toEqual([0, 0.2, 1]);
    expect([undefined, -0.1, 1.01, Number.NaN, Number.POSITIVE_INFINITY].map(sendableTemperature)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("the temperature in a Chat Completions request", () => {
  const sent = async (baseUrl: string, model: string, temperature?: number) => {
    const r = recorder(openaiAnswer);
    await drain(new OpenAICompatibleChat({ id: "o", baseUrl, model, requiresKey: false, fetch: r.f }).stream(req(temperature === undefined ? {} : { temperature })));
    return r.bodies[0]!;
  };

  it("goes to a compatible server, 0 included, and only when the request has one", async () => {
    expect((await sent("http://127.0.0.1:1234/v1", "qwen/qwen3.5-9b", 0.2)).temperature).toBe(0.2);
    expect((await sent("https://llm.example.org/v1", "any-model", 0)).temperature).toBe(0);
    expect(await sent("https://llm.example.org/v1", "any-model")).not.toHaveProperty("temperature");
    for (const t of [-0.1, 1.5, Number.NaN]) expect(await sent("https://llm.example.org/v1", "any-model", t), String(t)).not.toHaveProperty("temperature");
  });

  it("is left out for OpenAI's reasoning models, which take only their own (any other is a 400)", async () => {
    for (const [base, model] of [
      ["https://api.openai.com/v1", "gpt-5-mini"],
      ["https://api.openai.com/v1", "gpt-5"],
      ["https://eu.api.openai.com/v1", "gpt-5.1"],
      ["https://api.openai.com/v1", "o4-mini"],
      ["https://API.OpenAI.com./v1", "O3"],
    ] as const) {
      expect(await sent(base, model, 0.2), `${base} ${model}`).not.toHaveProperty("temperature");
      expect(chatTemperature({ baseUrl: base, model }, 0.2)).toBeUndefined();
    }
    // OpenAI's other models take it, and so does a model of that name served elsewhere.
    expect((await sent("https://api.openai.com/v1", "gpt-4.1-mini", 0.2)).temperature).toBe(0.2);
    expect((await sent("https://gateway.example.org/v1", "gpt-5-mini", 0.2)).temperature).toBe(0.2);
    expect(chatTemperature({ baseUrl: "not an address", model: "gpt-5" }, 0.3)).toBe(0.3);
  });
});

describe("the temperature in a Gemini request", () => {
  it("goes in generationConfig, 0 included", async () => {
    for (const [t, want] of [[0, 0], [0.7, 0.7], [undefined, undefined], [2, undefined]] as const) {
      const r = recorder(geminiAnswer);
      const m = new GeminiChat({ id: "g", model: "gemini-2.5-flash", backend: { kind: "gemini", apiKey: "test-key-not-a-real-one-000000000000" }, fetch: r.f });
      await drain(m.stream(req(t === undefined ? {} : { temperature: t })));
      const config = r.bodies[0]!.generationConfig as Record<string, unknown>;
      if (want === undefined) expect(config, String(t)).not.toHaveProperty("temperature");
      else expect(config.temperature, String(t)).toBe(want);
    }
  });
});

describe("the temperature in a Claude request", () => {
  it("is never sent: the current Claude models refuse it", async () => {
    const r = recorder(anthropicAnswer);
    const m = new AnthropicChat({ id: "a", model: "claude-haiku-5-5", apiKey: "test-key-not-a-real-one", baseUrl: "https://llm.example.org/anthropic", fetch: r.f });
    const chunks = await drain(m.stream(req({ temperature: 0.2 })));
    expect(chunks).toContainEqual({ type: "text", text: "Hi" });
    expect(r.bodies).toHaveLength(1);
    expect(r.bodies[0]).not.toHaveProperty("temperature");
  });
});

describe("deployments whose output is marked by sampling", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("get no temperature (vllm-gumbel); the others get it as asked", () => {
    expect(forDeployment(req({ temperature: 0.2 }), { outputMarking: "vllm-gumbel" })).not.toHaveProperty("temperature");
    expect(forDeployment(req({ temperature: 0.2 }), { outputMarking: "upstream" }).temperature).toBe(0.2);
    expect(forDeployment(req({ temperature: 0.2 }), {}).temperature).toBe(0.2);
    // Without a temperature the request is the one withoutImages() makes.
    expect(forDeployment(req(), { outputMarking: "vllm-gumbel" })).not.toHaveProperty("temperature");
  });

  it("each get their own request when one fails over to the other, in either order", async () => {
    for (const markedFirst of [true, false]) {
      const models = registry();
      const marked = new Taker("marked", "vllm-gumbel", markedFirst);
      const plain = new Taker("plain", undefined, !markedFirst);
      // register() puts a deployment first: the one registered last is tried first.
      for (const d of markedFirst ? [plain, marked] : [marked, plain]) models.register(d, ["standard"]);
      const text: string[] = [];
      for await (const { chunk } of models.stream("standard", req({ temperature: 0.2 }))) if (chunk.type === "text") text.push(chunk.text);
      expect(text, String(markedFirst)).toEqual([`from ${markedFirst ? "plain" : "marked"}`]);
      expect(marked.seen.map((r) => r.temperature), String(markedFirst)).toEqual([undefined]);
      expect(marked.seen[0]).not.toHaveProperty("temperature");
      expect(plain.seen.map((r) => r.temperature), String(markedFirst)).toEqual([0.2]);
    }
  });

  it("as the server's configuration states it, and as a console connection states it", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return openaiAnswer();
    });
    const models = new ModelRegistry({
      deployments: [
        { id: "vllm", provider: "openai-compatible", model: "local", baseUrl: "https://llm.example.org/v1", requiresKey: false, vision: false, outputMarking: "vllm-gumbel" },
        { id: "extractive", provider: "builtin-extractive" },
      ],
      aliases: { standard: ["vllm", "extractive"] },
    });
    expect(models.serverDeployment("vllm")?.outputMarking).toBe("vllm-gumbel");
    await drain(models.stream("standard", req({ temperature: 0.2 })));
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty("temperature");

    const target = { id: "mdl_1", provider: "openai-compatible" as const, baseUrl: "https://llm.example.org/v1", model: "local", apiKey: null };
    expect(buildChatModel({ ...target, outputMarking: "vllm-gumbel" }, false).outputMarking).toBe("vllm-gumbel");
    expect(buildChatModel({ ...target, provider: "anthropic", apiKey: "test-key-not-a-real-one", outputMarking: "upstream" }, false).outputMarking).toBe("upstream");
    expect(buildChatModel(target, false).outputMarking).toBeUndefined();
  });

  it("helper calls carry the temperature they ask for", async () => {
    const models = registry();
    const helper = new Taker("helper");
    models.register(helper, ["standard"]);
    expect(await models.complete("standard", { system: "Classify.", prompt: "Is this a question?", temperature: 0 })).toBe("from helper");
    expect(await models.complete("standard", { system: "Classify.", prompt: "Is this a question?" })).toBe("from helper");
    expect(helper.seen.map((r) => r.temperature)).toEqual([0, undefined]);
  });
});

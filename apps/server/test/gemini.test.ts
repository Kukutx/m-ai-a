/**
 * Gemini on Vertex AI and on the Gemini API (models/gemini.ts, models/googleAuth.ts): the request, the streamed answer,
 * tool calls and their thought signatures, errors, deadlines and Google access tokens. No call leaves the test: the
 * transport and the token endpoint are mocked.
 */
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoogleAuth } from "google-auth-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GeminiChat, SKIP_SIGNATURE, THINKING_ROOM, toGeminiContents, vertexBaseUrl, type GeminiOptions } from "../src/models/gemini.js";
import { googleCredentials, type GoogleCredentials } from "../src/models/googleAuth.js";
import { ModelRegistry, readModelsFile, withTimeoutDefaults, withoutImages } from "../src/models/registry.js";
import { defaultRegion, serviceName } from "../src/models/region.js";
import { ModelError, type ChatChunk, type ChatModel, type ChatRequest, type ChatTurn } from "../src/models/types.js";
import { maskSecrets } from "../src/lib/secrets.js";
import { metrics } from "../src/lib/metrics.js";

/** A deployment that always answers with the given text. */
class FakeAnswer implements ChatModel {
  readonly provider = "fake";
  readonly model = "fake";
  constructor(
    readonly id: string,
    private readonly reply: string,
  ) {}
  available() {
    return true;
  }
  async *stream(): AsyncIterable<ChatChunk> {
    yield { type: "text", text: this.reply };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

const sse = (frames: unknown[]) => frames.map((f) => `data: ${JSON.stringify(f)}\r\n\r\n`).join("");
const answer = (frames: unknown[]) => new Response(sse(frames), { headers: { "content-type": "text/event-stream" } });
const text = (t: string, extra: Record<string, unknown> = {}) => ({ candidates: [{ content: { role: "model", parts: [{ text: t }] }, ...extra }] });
const done = (usage = { promptTokenCount: 12, candidatesTokenCount: 5, thoughtsTokenCount: 7, toolUsePromptTokenCount: 2, totalTokenCount: 26 }) => ({
  candidates: [{ content: { role: "model", parts: [{ text: "" }] }, finishReason: "STOP" }],
  usageMetadata: usage,
});

const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({
  system: "Answer from the sources.",
  messages: [{ role: "user", content: "Where is the office?" }],
  question: "Where is the office?",
  sources: [],
  maxOutputTokens: 300,
  signal: new AbortController().signal,
  ...o,
});

/** Credentials that hand out the given tokens, one per call to headers(); `resets` counts reset(). */
function fakeCredentials(tokens = ["ya29.token-one-aaaaaaaaaaaaaaaa"]): GoogleCredentials & { resets: number; calls: number } {
  const c = {
    resets: 0,
    calls: 0,
    async headers() {
      const token = tokens[Math.min(c.calls, tokens.length - 1)];
      c.calls++;
      return { authorization: `Bearer ${token}` };
    },
    reset() {
      c.resets++;
    },
  };
  return c;
}

/** A fetch that records each call and answers from `replies` in turn (the last one again when they run out). */
function recorder(...replies: (() => Response | Promise<Response>)[]) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return replies[Math.min(calls.length - 1, replies.length - 1)]!();
  }) as unknown as typeof fetch;
  return { f, calls };
}

const vertex = (o: Partial<GeminiOptions> & { fetch: typeof fetch; credentials?: GoogleCredentials }) =>
  new GeminiChat({
    id: "gemini-eu",
    model: "gemini-2.5-flash",
    backend: { kind: "vertex", project: "my-project", location: "europe-west8", credentials: o.credentials ?? fakeCredentials() },
    ...o,
  });

async function drain(stream: AsyncIterable<ChatChunk>): Promise<{ chunks: ChatChunk[]; err: unknown }> {
  const chunks: ChatChunk[] = [];
  try {
    for await (const c of stream) chunks.push(c);
  } catch (err) {
    return { chunks, err };
  }
  return { chunks, err: null };
}

describe("Gemini requests", () => {
  it("calls Vertex AI in the deployment's project and location, authorized with the credentials' token", async () => {
    // A thought summary is the model's reasoning, not the answer.
    const thought = { candidates: [{ content: { role: "model", parts: [{ text: "The office is…", thought: true }] } }] };
    const r = recorder(() => answer([thought, text("At "), text("the harbour."), done()]));
    const m = vertex({ fetch: r.f });
    // Every Gemini model reads images, unless the deployment says otherwise.
    expect(m.vision).toBe(true);
    expect(vertex({ fetch: r.f, vision: false }).vision).toBe(false);
    const { chunks, err } = await drain(m.stream(req()));
    expect(err).toBeNull();
    expect(r.calls[0]!.url).toBe(
      "https://europe-west8-aiplatform.googleapis.com/v1/projects/my-project/locations/europe-west8/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    );
    expect(r.calls[0]!.headers.authorization).toBe("Bearer ya29.token-one-aaaaaaaaaaaaaaaa");
    expect(r.calls[0]!.body).toEqual({
      contents: [{ role: "user", parts: [{ text: "Where is the office?" }] }],
      systemInstruction: { parts: [{ text: "Answer from the sources." }] },
      // The model's own thinking gets room on top of the answer's 300 tokens: Google counts both against the limit.
      generationConfig: { maxOutputTokens: 300 + THINKING_ROOM },
    });
    expect(chunks.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("")).toBe("At the harbour.");
    // Thinking is billed as output; tool-use prompt tokens as input.
    expect(chunks.at(-1)).toEqual({ type: "usage", inputTokens: 14, outputTokens: 12 });
  });

  it("names the endpoint by location: a region, a multi-region or the global endpoint", () => {
    expect(vertexBaseUrl("p-123456", "europe-west1")).toBe("https://europe-west1-aiplatform.googleapis.com/v1/projects/p-123456/locations/europe-west1");
    expect(vertexBaseUrl("p-123456", "eu")).toBe("https://aiplatform.eu.rep.googleapis.com/v1/projects/p-123456/locations/eu");
    expect(vertexBaseUrl("p-123456", "global")).toBe("https://aiplatform.googleapis.com/v1/projects/p-123456/locations/global");
  });

  it("calls the Gemini API with its key in a header, never in the address", async () => {
    const r = recorder(() => answer([text("Hi"), done()]));
    const m = new GeminiChat({ id: "g", model: "gemini-2.5-flash", backend: { kind: "gemini", apiKey: "AIzaSyTestKey000000000000000000000000000" }, fetch: r.f });
    await drain(m.stream(req()));
    expect(r.calls[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse");
    expect(r.calls[0]!.headers["x-goog-api-key"]).toBe("AIzaSyTestKey000000000000000000000000000");
    expect(r.calls[0]!.headers.authorization).toBeUndefined();
    expect(m.available()).toBe(true);
    expect(new GeminiChat({ id: "g", model: "gemini-2.5-flash", backend: { kind: "gemini", apiKey: undefined } }).available()).toBe(false);
  });

  it("declares tools with their JSON Schema and passes the thinking setting", async () => {
    const r = recorder(() => answer([text("ok"), done()]));
    const parameters = { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false };
    await drain(vertex({ fetch: r.f, thinkingLevel: "low" }).stream(req({ tools: [{ name: "get_order", description: "An order", parameters }] })));
    expect(r.calls[0]!.body.tools).toEqual([{ functionDeclarations: [{ name: "get_order", description: "An order", parametersJsonSchema: parameters }] }]);
    expect(r.calls[0]!.body.generationConfig).toEqual({ maxOutputTokens: 300 + THINKING_ROOM, thinkingConfig: { thinkingLevel: "LOW" } });
    // A budget is the room for thinking: none when thinking is off, the model's own ceiling when it chooses (-1).
    for (const [thinkingBudget, limit] of [[0, 300], [1024, 1324], [-1, 300 + THINKING_ROOM]] as const) {
      const budget = recorder(() => answer([text("ok"), done()]));
      await drain(vertex({ fetch: budget.f, thinkingBudget }).stream(req()));
      expect(budget.calls[0]!.body.generationConfig, String(thinkingBudget)).toEqual({ maxOutputTokens: limit, thinkingConfig: { thinkingBudget } });
    }
  });

  it("leaves a short helper answer its room while the model thinks", async () => {
    // A safety check asks for 20 tokens; the model thinks first. The whole limit is what Google enforces.
    const r = recorder(() => answer([text("allowed"), done()]));
    const { chunks } = await drain(vertex({ fetch: r.f }).stream(req({ maxOutputTokens: 20 })));
    expect((r.calls[0]!.body.generationConfig as { maxOutputTokens: number }).maxOutputTokens).toBe(20 + THINKING_ROOM);
    expect(chunks.find((c) => c.type === "text")).toEqual({ type: "text", text: "allowed" });
  });

  it("sends images before the question; the router leaves out a GIF, which Gemini cannot read, and says so", () => {
    const png = { mediaType: "image/png" as const, data: "iVBORw0KGgo=" };
    const gif = { mediaType: "image/gif" as const, data: "R0lGODlh" };
    const [turn] = toGeminiContents([{ role: "user", content: "What is this?", images: [png] }], { provider: "vertex", deployment: "d" });
    expect(turn!.parts).toEqual([{ inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } }, { text: "What is this?" }]);
    const sent = withoutImages(req({ messages: [{ role: "user", content: "What is this?", images: [png, gif] }] }), vertex({ fetch: recorder().f }));
    expect(sent.messages[0]).toEqual({ role: "user", content: expect.stringMatching(/^What is this\?\n\n\[The user attached an image in a format you cannot see \(GIF\)/), images: [png] });
  });
});

describe("Gemini after a deployment that rejected the request", () => {
  /** Sees every image format, and rejects the request (an image it cannot process, say). */
  class Rejecting implements ChatModel {
    readonly provider = "fake";
    readonly model = "fake";
    readonly vision = true;
    calls = 0;
    constructor(readonly id: string) {}
    available() {
      return true;
    }
    async *stream(): AsyncIterable<ChatChunk> {
      this.calls++;
      throw new ModelError("upstream 400", false, 400);
    }
  }
  const setup = () => {
    const told: string[] = [];
    const models = new ModelRegistry(
      { deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } },
      { circuit: { failures: 1, cooldownMs: 60_000 }, onFailover: (from) => told.push(`failover ${from}`), onRejected: (from) => told.push(`rejected ${from}`) },
    );
    const r = recorder(() => answer([text("A picture."), done()]));
    models.register(vertex({ fetch: r.f }), ["standard"]);
    const a = new Rejecting("a");
    models.register(a, ["standard"]);
    return { models, r, a, told };
  };
  const ask = async (models: ModelRegistry, images: ChatRequest["messages"]) => {
    const out: string[] = [];
    for await (const { deploymentId, chunk } of models.stream("standard", req({ messages: images }))) if (chunk.type === "text") out.push(`${deploymentId}:${chunk.text}`);
    return out;
  };

  it("does not count it when Gemini got the question without the GIF it cannot read", async () => {
    const { models, r, a, told } = setup();
    const question = [{ role: "user" as const, content: "What is this?", images: [{ mediaType: "image/gif" as const, data: "R0lGODlhAQABAAAAACw=" }] }];
    for (let i = 0; i < 3; i++) expect(await ask(models, question)).toEqual(["gemini-eu:A picture."]);
    expect(JSON.stringify(r.calls[0]!.body.contents)).not.toContain("inlineData");
    expect(JSON.stringify(r.calls[0]!.body.contents)).toContain("in a format you cannot see (GIF)");
    expect(a.calls).toBe(3);
    expect(told).toEqual(["rejected a", "rejected a", "rejected a"]);
  });

  it("counts it when Gemini got the same picture", async () => {
    const { models, r, a, told } = setup();
    const question = [{ role: "user" as const, content: "What is this?", images: [{ mediaType: "image/png" as const, data: "iVBORw0KGgo=" }] }];
    expect(await ask(models, question)).toEqual(["gemini-eu:A picture."]);
    expect(JSON.stringify(r.calls[0]!.body.contents)).toContain("inlineData");
    // a is paused: the next question goes straight to Gemini.
    expect(await ask(models, question)).toEqual(["gemini-eu:A picture."]);
    expect(a.calls).toBe(1);
    expect(told).toEqual(["failover a"]);
  });
});

describe("Gemini tool calls", () => {
  // A call may come without an id (Google documents ids for v1beta1 only; older models give none) or with one
  // (gemini-3.5-flash on Vertex AI's v1 gave one live on 2026-12-15; the Gemini API test below).
  const signed = { functionCall: { name: "get_order", args: { id: "A-1" } }, thoughtSignature: "c2lnbmF0dXJl" };
  const frames = (first: object) => [
    { candidates: [{ content: { role: "model", parts: [{ text: "Check" }] } }] },
    { candidates: [{ content: { role: "model", parts: [{ text: "ing." }] } }] },
    { candidates: [{ content: { role: "model", parts: [first, { functionCall: { name: "noop", args: {} } }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4 } },
  ];
  const toolFrames = frames(signed);
  type Call = { id: string; name: string; input: Record<string, unknown> };
  const callsOf = (chunks: ChatChunk[]) => chunks.filter((c) => c.type === "tool_call").map((c) => (c as { call: Call }).call);

  it("hands the calls on, and the model's own parts (signatures included) for the next step", async () => {
    const r = recorder(() => answer(toolFrames));
    const { chunks } = await drain(vertex({ fetch: r.f }).stream(req({ tools: [{ name: "get_order", description: "d", parameters: { type: "object" } }] })));
    const calls = callsOf(chunks);
    // A call without an id of the model's own gets one, unique in the conversation.
    expect(calls[0]).toMatchObject({ name: "get_order", input: { id: "A-1" } });
    expect(calls[1]).toMatchObject({ name: "noop", input: {} });
    expect(calls.map((c) => c.id)).toEqual([expect.stringMatching(/^call_[0-9a-f]{16}$/), expect.stringMatching(/^call_[0-9a-f]{16}$/)]);
    expect(calls[0]!.id).not.toBe(calls[1]!.id);
    const raw = chunks.find((c) => c.type === "raw") as { provider: string; content: { deployment: string; parts: unknown[] } };
    expect(raw.provider).toBe("vertex");
    expect(raw.content).toEqual({ deployment: "gemini-eu", parts: [{ text: "Checking." }, signed, { functionCall: { name: "noop", args: {} } }] });
    expect(chunks.at(-1)).toEqual({ type: "usage", inputTokens: 9, outputTokens: 4 });
  });

  it("replays a step to the deployment that made it", async () => {
    const r = recorder(() => answer(toolFrames));
    const { chunks } = await drain(vertex({ fetch: r.f }).stream(req()));
    const raw = chunks.find((c) => c.type === "raw") as { provider: string; content: unknown };
    const calls = callsOf(chunks);
    const turns: ChatTurn[] = [
      { role: "user", content: "status of A-1?" },
      { role: "assistant", content: "Checking.", toolCalls: calls, raw },
      { role: "tool", results: calls.map((c) => ({ callId: c.id, name: c.name, content: c.name === "noop" ? "" : '{"status":"shipped"}' })) },
    ];
    const contents = toGeminiContents(turns, { provider: "vertex", deployment: "gemini-eu" });
    expect(contents[1]).toEqual({ role: "model", parts: [{ text: "Checking." }, signed, { functionCall: { name: "noop", args: {} } }] });
    // No id of the model's own: none is invented for it.
    expect(contents[2]).toEqual({
      role: "user",
      parts: [
        { functionResponse: { name: "get_order", response: { output: '{"status":"shipped"}' } } },
        { functionResponse: { name: "noop", response: { output: "(empty)" } } },
      ],
    });
    // Another deployment (its signatures are not valid there) or another provider: rebuilt, with Google's value for a call it did not make.
    for (const other of [{ provider: "vertex", deployment: "gemini-us" }, { provider: "gemini", deployment: "gemini-eu" }]) {
      const rebuilt = toGeminiContents(turns, other);
      expect(rebuilt[1]).toEqual({
        role: "model",
        parts: [
          { text: "Checking." },
          { functionCall: { name: "get_order", args: { id: "A-1" } }, thoughtSignature: SKIP_SIGNATURE },
          { functionCall: { name: "noop", args: {} } },
        ],
      });
      expect(rebuilt[2]!.parts.every((p) => !("id" in (p.functionResponse as object)))).toBe(true);
    }
  });

  it("on the Gemini API, sends the ids the model gave back with the results", async () => {
    const withId = { functionCall: { id: "fc-1", name: "get_order", args: { id: "A-1" } }, thoughtSignature: "c2lnbmF0dXJl" };
    const m = new GeminiChat({ id: "g", model: "gemini-3.5-flash", backend: { kind: "gemini", apiKey: "AIzaSyTestKey000000000000000000000000000" }, fetch: recorder(() => answer(frames(withId))).f });
    const { chunks } = await drain(m.stream(req()));
    const raw = chunks.find((c) => c.type === "raw") as { provider: string; content: unknown };
    const calls = callsOf(chunks);
    expect(calls[0]).toEqual({ id: "fc-1", name: "get_order", input: { id: "A-1" } });
    const turns: ChatTurn[] = [
      { role: "user", content: "status of A-1?" },
      { role: "assistant", content: "Checking.", toolCalls: calls, raw },
      { role: "tool", results: calls.map((c) => ({ callId: c.id, name: c.name, content: "ok" })) },
    ];
    expect(toGeminiContents(turns, { provider: "gemini", deployment: "g" })[2]).toEqual({
      role: "user",
      parts: [{ functionResponse: { id: "fc-1", name: "get_order", response: { output: "ok" } } }, { functionResponse: { name: "noop", response: { output: "ok" } } }],
    });
  });

  it("rebuilds another provider's tool calls, and reports a failed tool as an error", () => {
    const turns: ChatTurn[] = [
      { role: "user", content: "q" },
      { role: "assistant", content: "", toolCalls: [{ id: "toolu_1", name: "search", input: { q: "x" } }], raw: { provider: "anthropic", content: [] } },
      { role: "tool", results: [{ callId: "toolu_1", name: "search", content: "timed out", isError: true }] },
    ];
    expect(toGeminiContents(turns, { provider: "vertex", deployment: "d" }).slice(1)).toEqual([
      { role: "model", parts: [{ functionCall: { name: "search", args: { q: "x" } }, thoughtSignature: SKIP_SIGNATURE }] },
      { role: "user", parts: [{ functionResponse: { name: "search", response: { error: "timed out" } } }] },
    ]);
  });
});

describe("Gemini answers that end otherwise", () => {
  it("passes a refusal on: a filter stopped the answer, or refused the question", async () => {
    for (const frames of [[text("Par"), { candidates: [{ finishReason: "SAFETY" }] }], [{ promptFeedback: { blockReason: "PROHIBITED_CONTENT" }, usageMetadata: { promptTokenCount: 3 } }]]) {
      const { chunks, err } = await drain(vertex({ fetch: recorder(() => answer(frames)).f }).stream(req()));
      expect(err).toBeNull();
      expect(chunks.filter((c) => c.type === "refusal")).toHaveLength(1);
    }
  });

  it("fails over when the answer broke before any text, and fails once text was sent", async () => {
    const before = await drain(vertex({ fetch: recorder(() => answer([{ candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] }])).f }).stream(req()));
    expect(before.err).toMatchObject({ name: "ModelError", retryable: true });
    expect((before.err as Error).message).toMatch(/MALFORMED_FUNCTION_CALL/);
    const after = await drain(vertex({ fetch: recorder(() => answer([text("Hel"), { candidates: [{ finishReason: "MALFORMED_RESPONSE" }] }])).f }).stream(req()));
    expect(after.err).toMatchObject({ name: "ModelError", retryable: false });
  });

  it("fails over when the answer ends with nothing to show: no text, no tool call, no refusal", async () => {
    // Thinking used up the limit (MAX_TOKENS with empty parts), or an answer of thoughts only.
    const thought = { candidates: [{ content: { role: "model", parts: [{ text: "Considering", thought: true }] } }] };
    for (const frames of [[{ candidates: [{ content: { role: "model", parts: [] }, finishReason: "MAX_TOKENS" }] }], [thought, done()]]) {
      const { chunks, err } = await drain(vertex({ fetch: recorder(() => answer(frames)).f }).stream(req()));
      expect(err).toMatchObject({ name: "ModelError", retryable: true });
      expect((err as Error).message).toMatch(/^the answer ended with (MAX_TOKENS|STOP) before any text$/);
      expect(chunks.filter((c) => c.type === "text")).toEqual([]);
    }
    // Through the router, the next deployment answers.
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(new FakeAnswer("b", "from b"), ["standard"]);
    models.register(vertex({ fetch: recorder(() => answer([{ candidates: [{ finishReason: "MAX_TOKENS" }] }])).f }), ["standard"]);
    const out: string[] = [];
    for await (const { deploymentId, chunk } of models.stream("standard", req())) if (chunk.type === "text") out.push(`${deploymentId}:${chunk.text}`);
    expect(out).toEqual(["b:from b"]);
  });

  it("keeps an answer cut short after its text began, and counts it", async () => {
    const count = (reason: string) =>
      Number(new RegExp(`^ga_gemini_answers_cut_total\\{deployment="gemini-eu",reason="${reason}"\\} (\\d+)$`, "m").exec(metrics.geminiAnswersCut.render())?.[1] ?? 0);
    const cut = () => count("MAX_TOKENS");
    const before = cut();
    const { chunks, err } = await drain(vertex({ fetch: recorder(() => answer([text("The office is"), { candidates: [{ finishReason: "MAX_TOKENS" }] }])).f }).stream(req()));
    expect(err).toBeNull();
    expect(chunks.filter((c) => c.type === "text")).toEqual([{ type: "text", text: "The office is" }]);
    expect(cut()).toBe(before + 1);
    // A whole answer is not counted, nor one a filter stopped (a refusal).
    await drain(vertex({ fetch: recorder(() => answer([text("Done."), done()])).f }).stream(req()));
    const refused = await drain(vertex({ fetch: recorder(() => answer([text("Par"), { candidates: [{ finishReason: "SAFETY" }] }])).f }).stream(req()));
    expect(refused.chunks.some((c) => c.type === "refusal")).toBe(true);
    expect([count("STOP"), count("SAFETY"), cut()]).toEqual([0, 0, before + 1]);
  });

  it("takes an answer of tool calls alone, as Gemini often sends them", async () => {
    // As seen live: the call and its signature, then an empty text part, and no text before.
    const frames = [{ candidates: [{ content: { role: "model", parts: [{ functionCall: { id: "call_1", name: "get_order", args: { id: "A-1" } }, thoughtSignature: "c2ln" }, { text: "" }] }, finishReason: "STOP" }] }];
    const { chunks, err } = await drain(vertex({ fetch: recorder(() => answer(frames)).f }).stream(req()));
    expect(err).toBeNull();
    expect(chunks.filter((c) => c.type === "tool_call")).toHaveLength(1);
  });

  it("treats a stream cut off before a finish reason as an error, and counts what was used", async () => {
    const partial: { inputTokens: number; outputTokens: number }[] = [];
    const cut = await drain(vertex({ fetch: recorder(() => answer([{ usageMetadata: { promptTokenCount: 40 } }])).f }).stream(req({ onPartialUsage: (u) => partial.push(u) })));
    expect(cut.err).toMatchObject({ name: "ModelError", retryable: true, message: "stream ended before the answer was finished" });
    expect(partial).toEqual([{ inputTokens: 40, outputTokens: 0 }]);
  });

  it("passes on an error sent inside the stream", async () => {
    const { err } = await drain(vertex({ fetch: recorder(() => answer([{ error: { code: 500, message: "Internal error" } }])).f }).stream(req()));
    expect(err).toMatchObject({ name: "ModelError", retryable: true, message: "stream error", detail: "Internal error" });
  });
});

describe("Gemini errors", () => {
  const status = (code: number, body: string) => () => new Response(body, { status: code, headers: { "content-type": "application/json" } });

  it("maps 401, 403, 429 and 5xx like the other providers, and a plain bad request as final", async () => {
    for (const [code, retryable] of [[401, true], [403, true], [404, true], [429, true], [500, true], [503, true], [400, false]] as const) {
      const { err } = await drain(vertex({ fetch: recorder(status(code, `{"error":{"code":${code},"message":"m","status":"X"}}`)).f }).stream(req()));
      expect(err, String(code)).toBeInstanceOf(ModelError);
      expect(err, String(code)).toMatchObject({ status: code, retryable });
    }
  });

  it("fails over on a Gemini API key Google does not accept (a 400 there)", async () => {
    const body = '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}';
    const m = new GeminiChat({ id: "g", model: "gemini-2.5-flash", backend: { kind: "gemini", apiKey: "AIzaSyTestKey000000000000000000000000000" }, fetch: recorder(status(400, body)).f });
    expect((await drain(m.stream(req()))).err).toMatchObject({ status: 400, retryable: true });
  });

  it("fails over on an account Google will not serve (a 400 FAILED_PRECONDITION)", async () => {
    const body = '{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}';
    const m = new GeminiChat({ id: "g", model: "gemini-2.5-flash", backend: { kind: "gemini", apiKey: "AIzaSyTestKey000000000000000000000000000" }, fetch: recorder(status(400, body)).f });
    expect((await drain(m.stream(req()))).err).toMatchObject({ status: 400, retryable: true });
    // Only a 400 says so: the same words in another status keep that status's meaning.
    const other = '{"error":{"code":422,"message":"m","status":"FAILED_PRECONDITION"}}';
    expect((await drain(vertex({ fetch: recorder(status(422, other)).f }).stream(req()))).err).toMatchObject({ status: 422, retryable: false });
  });

  it("gets a new token after Vertex AI refused one, and keeps the token out of the error", async () => {
    const credentials = fakeCredentials();
    const echo = status(401, '{"error":{"code":401,"message":"Request had invalid authentication credentials: Bearer ya29.token-one-aaaaaaaaaaaaaaaa"}}');
    const { err } = await drain(vertex({ fetch: recorder(echo).f, credentials }).stream(req()));
    expect(err).toMatchObject({ status: 401, retryable: true });
    expect(credentials.resets).toBe(1);
    expect(JSON.stringify({ message: (err as Error).message, detail: (err as ModelError).detail })).not.toContain("token-one");
    // Any other refusal keeps the token.
    const other = fakeCredentials();
    await drain(vertex({ fetch: recorder(status(429, "{}")).f, credentials: other }).stream(req()));
    expect(other.resets).toBe(0);
  });

  it("fails over when the credentials cannot be read, naming the cause only for the logs", async () => {
    const credentials: GoogleCredentials = {
      headers: () => Promise.reject(new Error("Could not load the default credentials. refresh_token=1//0gSecretSecret")),
      reset: () => {},
    };
    const r = recorder(() => answer([text("never"), done()]));
    const { err } = await drain(vertex({ fetch: r.f, credentials }).stream(req()));
    expect(err).toMatchObject({ name: "ModelError", retryable: true, message: "could not get Google credentials" });
    expect((err as ModelError).detail).toMatch(/^Could not load the default credentials/);
    expect((err as ModelError).detail).not.toContain("SecretSecret");
    expect(r.calls).toHaveLength(0);
  });

  it("hides Google access tokens in text from other servers", () => {
    expect(maskSecrets("echo: ya29.a0AfB_byC1234567890abcdefghijklmnop done")).toBe("echo: [hidden] done");
  });
});

describe("Gemini deadlines", () => {
  /** An answer that sends its headers (and maybe some frames), then nothing until the call is aborted. */
  const stalling = (frames: unknown[] = []) =>
    (async (_url: string, init: RequestInit) => {
      const signal = init.signal!;
      const body = new ReadableStream<Uint8Array>({
        start(ctrl) {
          if (frames.length) ctrl.enqueue(new TextEncoder().encode(sse(frames)));
          signal.addEventListener("abort", () => ctrl.error(signal.reason));
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;

  it("gives up on a first token that does not come, and fails over", async () => {
    const { err } = await drain(vertex({ fetch: stalling(), firstTokenTimeoutMs: 100, timeoutMs: 5000 }).stream(req()));
    expect(err).toMatchObject({ name: "ModelError", retryable: true });
    expect((err as Error).message).toMatch(/no first token within 100 ms/);
  });

  it("also while the access token is being fetched", async () => {
    const credentials: GoogleCredentials = { headers: () => new Promise(() => {}), reset: () => {} };
    const started = Date.now();
    const { err } = await drain(vertex({ fetch: stalling(), credentials, firstTokenTimeoutMs: 100, timeoutMs: 5000 }).stream(req()));
    expect((err as Error).message).toMatch(/no first token within 100 ms/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("counts a thought signature as the model answering, and ends a stream that stalls after its first words", async () => {
    const thinking = await drain(vertex({ fetch: stalling([{ candidates: [{ content: { parts: [{ text: "", thoughtSignature: "c2ln" }] } }] }]), firstTokenTimeoutMs: 100, stallTimeoutMs: 5000, timeoutMs: 400 }).stream(req()));
    expect((thinking.err as Error).message).toMatch(/no complete answer within 400 ms/);
    const stalled = await drain(vertex({ fetch: stalling([text("Hello")]), firstTokenTimeoutMs: 2000, stallTimeoutMs: 100, timeoutMs: 5000 }).stream(req()));
    expect(stalled.chunks).toEqual([{ type: "text", text: "Hello" }]);
    expect(stalled.err).toMatchObject({ name: "ModelError", retryable: false });
    expect((stalled.err as Error).message).toMatch(/no new token within 100 ms/);
  });
});

describe("Google access tokens", () => {
  afterEach(() => vi.useRealTimers());

  /** A service account key made for the test, whose tokens come from a mocked token endpoint. */
  function serviceAccount() {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    const key = {
      type: "service_account",
      project_id: "my-project",
      private_key_id: "k1",
      private_key: privateKey,
      client_email: "m-ai-a@my-project.iam.gserviceaccount.com",
      client_id: "1",
      token_uri: "https://oauth2.example.com/token",
    };
    const requests: string[] = [];
    let n = 0;
    const fetchImplementation = (async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push(String(init?.body));
      n++;
      return new Response(JSON.stringify({ access_token: `ya29.token-${n}-aaaaaaaaaaaaaaaaaaaa`, expires_in: 3600, token_type: "Bearer" }), { headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return { key, requests, fetchImplementation };
  }

  it("fetches a token with the service account's key, reuses it, and fetches a new one before it expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
    const sa = serviceAccount();
    const credentials = googleCredentials({ options: { credentials: sa.key, clientOptions: { transporterOptions: { fetchImplementation: sa.fetchImplementation } } } });
    const r = recorder(() => answer([text("ok"), done()]));
    const m = vertex({ fetch: r.f, credentials });
    await drain(m.stream(req()));
    await drain(m.stream(req()));
    expect(r.calls.map((c) => c.headers.authorization)).toEqual(["Bearer ya29.token-1-aaaaaaaaaaaaaaaaaaaa", "Bearer ya29.token-1-aaaaaaaaaaaaaaaaaaaa"]);
    expect(sa.requests).toHaveLength(1);
    expect(sa.requests[0]).toMatch(/grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=/);
    // An hour later the token is about to expire: the next call gets a new one.
    vi.setSystemTime(new Date("2026-12-14T10:58:00Z"));
    await drain(m.stream(req()));
    expect(r.calls[2]!.headers.authorization).toBe("Bearer ya29.token-2-aaaaaaaaaaaaaaaaaaaa");
    expect(sa.requests).toHaveLength(2);
  });

  it("reads the key file a deployment names", async () => {
    const sa = serviceAccount();
    const dir = mkdtempSync(join(tmpdir(), "m-ai-a-vertex-"));
    try {
      const file = join(dir, "key.json");
      writeFileSync(file, JSON.stringify(sa.key));
      const credentials = googleCredentials({ credentialsFile: file, options: { clientOptions: { transporterOptions: { fetchImplementation: sa.fetchImplementation } } } });
      expect((await credentials.headers()).authorization).toBe("Bearer ya29.token-1-aaaaaaaaaaaaaaaaaaaa");
      credentials.reset();
      expect((await credentials.headers()).authorization).toBe("Bearer ya29.token-2-aaaaaaaaaaaaaaaaaaaa");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Gemini in models.json", () => {
  const write = (body: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), "m-ai-a-models-"));
    const file = join(dir, "models.json");
    writeFileSync(file, JSON.stringify(body));
    return { file, done: () => rmSync(dir, { recursive: true, force: true }) };
  };

  it("reads Vertex AI and Gemini API deployments, and skips a Gemini API one without its key", () => {
    const f = write({
      deployments: [
        { id: "gemini-eu", provider: "vertex", model: "gemini-2.5-flash", project: "${GCP_PROJECT}", location: "europe-west8", thinkingBudget: 0, maxConcurrent: 4 },
        { id: "gemini-key", provider: "gemini", model: "gemini-2.5-flash", apiKey: "${GEMINI_API_KEY}" },
        { id: "gemini-us", provider: "vertex", model: "gemini-2.5-flash", project: "my-project", location: "us-central1", private: true, region: "unknown" },
        { id: "extractive", provider: "builtin-extractive" },
      ],
      aliases: { standard: ["gemini-eu", "gemini-key", "gemini-us", "extractive"] },
    });
    try {
      const { file, warnings } = readModelsFile(f.file, { GCP_PROJECT: "my-project" });
      expect(file.deployments[0]).toMatchObject({ provider: "vertex", project: "my-project", location: "europe-west8", vision: true, thinkingBudget: 0, maxConcurrent: 4 });
      expect(warnings.join("\n")).toMatch(/deployments\[1\]\.apiKey uses \$\{GEMINI_API_KEY\}, which is not set/);
      const models = new ModelRegistry(withTimeoutDefaults(file, { MODEL_FIRST_TOKEN_TIMEOUT_MS: undefined, ANTHROPIC_TIMEOUT_MS: 120_000 }));
      expect(models.deployment("gemini-eu")!.available()).toBe(true);
      expect(models.deployment("gemini-key")!.available()).toBe(false);
      // Where it processes the data: read from the location in its address.
      const info = models.describe(null).find((a) => a.alias === "standard")!;
      expect(info.deployments.find((d) => d.id === "gemini-eu")).toMatchObject({ provider: "vertex", region: "eu", location: "external", vision: true });
      // The operator's say: trusted with private data, and the region from the contract.
      expect(info.deployments.find((d) => d.id === "gemini-us")).toMatchObject({ region: "unknown", trustedPrivate: true });
    } finally {
      f.done();
    }
  });

  it("reads the key file and the time limits a deployment names", async () => {
    // Application Default Credentials would be read from here: a file that is not there either.
    vi.stubEnv("GOOGLE_APPLICATION_CREDENTIALS", join(tmpdir(), "m-ai-a-no-adc.json"));
    vi.stubGlobal("fetch", async () => answer([text("never"), done()]));
    try {
      const errors: ModelError[] = [];
      const models = new ModelRegistry(
        {
          deployments: [
            { id: "v", provider: "vertex", model: "gemini-2.5-flash", project: "my-project", location: "eu", vision: true, credentialsFile: join(tmpdir(), "m-ai-a-vertex-key-missing.json") },
            { id: "s", provider: "gemini", model: "gemini-2.5-flash", apiKey: "AIzaSyTestKey000000000000000000000000000", vision: true, firstTokenTimeoutMs: 1000 },
            { id: "extractive", provider: "builtin-extractive" },
          ],
          aliases: { standard: ["v", "extractive"], slow: ["s", "extractive"] },
        },
        { onFailover: (_from, err) => errors.push(err) },
      );
      for await (const _ of models.stream("standard", req())) void _;
      expect(errors[0]).toMatchObject({ message: "could not get Google credentials" });
      expect(errors[0]!.detail).toMatch(/m-ai-a-vertex-key-missing\.json/);
      // A first token that does not come within the deployment's own limit.
      vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))));
      for await (const _ of models.stream("slow", req())) void _;
      expect(errors[1]!.message).toBe("no first token within 1000 ms");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("tells Google's library the project, so it does not go looking for one", async () => {
    // Looking would run gcloud and ask the metadata server: seconds outside Google Cloud, inside the first call's limit.
    const look = vi.spyOn(GoogleAuth.prototype as unknown as { findAndCacheProjectId(): Promise<string> }, "findAndCacheProjectId").mockRejectedValue(new Error("looked for a project"));
    const projects: unknown[] = [];
    const headers = vi.spyOn(GoogleAuth.prototype, "getRequestHeaders").mockImplementation(async function (this: GoogleAuth) {
      projects.push(await this.getProjectId().catch((err: Error) => err.message));
      return new Headers({ authorization: "Bearer ya29.test-token-aaaaaaaaaaaaaaaaaaaa" });
    });
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent.push((init.headers as Record<string, string>).authorization ?? "");
      return answer([text("ok"), done()]);
    });
    try {
      const models = new ModelRegistry({
        deployments: [{ id: "v", provider: "vertex", model: "gemini-2.5-flash", project: "my-project", location: "europe-west8", vision: true }],
        aliases: { standard: ["v"] },
      });
      for await (const _ of models.stream("standard", req())) void _;
      expect(projects).toEqual(["my-project"]);
      expect(look).not.toHaveBeenCalled();
      expect(sent).toEqual(["Bearer ya29.test-token-aaaaaaaaaaaaaaaaaaaa"]);
    } finally {
      look.mockRestore();
      headers.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("names every field at fault", () => {
    const f = write({
      deployments: [
        { id: "a", provider: "vertex", model: "gemini-2.5-flash", project: "My Project", location: "europe west8" },
        { id: "b", provider: "vertex", model: "models/gemini-2.5-flash", project: "my-project", location: "eu" },
        { id: "c", provider: "gemini", model: "gemini-3-flash", apiKey: "AIzaSyTestKey000000000000000000000000000", thinkingLevel: "low", thinkingBudget: 512 },
      ],
      aliases: { standard: ["a"] },
    });
    try {
      const err = (() => {
        try {
          readModelsFile(f.file, {});
        } catch (e) {
          return e as Error;
        }
        return null;
      })();
      expect(err?.message).toMatch(/deployments\[0\]\.project: a Google Cloud project id/);
      expect(err?.message).toMatch(/deployments\[0\]\.location: a Vertex AI location/);
      expect(err?.message).toMatch(/deployments\[1\]\.model: a Gemini model id/);
      // Checked once the fields themselves are valid.
      const both = write({ deployments: [{ id: "c", provider: "gemini", model: "gemini-3-flash", thinkingLevel: "low", thinkingBudget: 512 }], aliases: { standard: ["c"] } });
      try {
        expect(() => readModelsFile(both.file, {})).toThrow(/deployments\[0\]: set thinkingLevel \(Gemini 3 and later\) or thinkingBudget \(Gemini 2\.5\), not both/);
      } finally {
        both.done();
      }
    } finally {
      f.done();
    }
  });

  const registry = (failovers: string[]) =>
    new ModelRegistry(
      {
        deployments: [
          { id: "g", provider: "gemini", model: "gemini-2.5-flash", apiKey: "AIzaSyTestKey000000000000000000000000000", vision: true, maxConcurrent: 1 },
          { id: "extractive", provider: "builtin-extractive" },
        ],
        aliases: { standard: ["g", "extractive"] },
      },
      { onFailover: (from) => failovers.push(from) },
    );

  it("fails over from a Gemini deployment that is rate-limited", async () => {
    vi.stubGlobal("fetch", async () => new Response('{"error":{"code":429}}', { status: 429 }));
    try {
      const failovers: string[] = [];
      const ids = new Set<string>();
      for await (const { deploymentId } of registry(failovers).stream("standard", req())) ids.add(deploymentId);
      expect(failovers).toEqual(["g"]);
      expect(ids).toEqual(new Set(["extractive"]));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends calls past its maxConcurrent to the next deployment", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    vi.stubGlobal("fetch", async () => {
      await held;
      return answer([text("from gemini"), done()]);
    });
    try {
      const failovers: string[] = [];
      const models = registry(failovers);
      const first = (async () => {
        const ids = new Set<string>();
        for await (const { deploymentId } of models.stream("standard", req())) ids.add(deploymentId);
        return ids;
      })();
      // The first call is in progress on g: the second one goes on without it.
      await new Promise((r) => setTimeout(r, 20));
      const second = new Set<string>();
      for await (const { deploymentId } of models.stream("standard", req())) second.add(deploymentId);
      release();
      expect(second).toEqual(new Set(["extractive"]));
      expect(await first).toEqual(new Set(["g"]));
      expect(failovers).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("where Google's endpoints process the data", () => {
  const at = (baseUrl: string) => defaultRegion({ provider: "vertex", baseUrl }, null);
  it("reads the EU multi-region as the EU, the US one as outside it, and does not guess for the Gemini API", () => {
    expect(at(vertexBaseUrl("p-123456", "eu"))).toBe("eu");
    expect(at(vertexBaseUrl("p-123456", "us"))).toBe("non_eu");
    expect(at(vertexBaseUrl("p-123456", "europe-west8"))).toBe("eu");
    expect(at(vertexBaseUrl("p-123456", "europe-west2"))).toBe("non_eu");
    expect(at(vertexBaseUrl("p-123456", "global"))).toBe("non_eu");
    expect(at("https://generativelanguage.googleapis.com/v1beta")).toBe("unknown");
    expect(serviceName({ baseUrl: "https://generativelanguage.googleapis.com/v1beta" })).toBe("Google Gemini API");
  });
});

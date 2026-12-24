import { afterEach, describe, expect, it, vi } from "vitest";
import { toAnthropicMessages, withCacheMarkers } from "../src/models/anthropic.js";
import { OpenAICompatibleChat, toOpenAIMessages } from "../src/models/openaiCompatible.js";
import { ModelError, PromptFiltered, failsOver, type ChatChunk, type ChatTurn } from "../src/models/types.js";
import { redactPii } from "../src/lib/pii.js";
import { validateArguments } from "../src/lib/jsonSchema.js";
import { buildActionRequest } from "../src/actions/actions.js";
import { signWebhook } from "../src/webhooks/webhooks.js";

const transcript: ChatTurn[] = [
  { role: "user", content: "status of A-1?" },
  { role: "assistant", content: "Checking.", toolCalls: [{ id: "c1", name: "get_order", input: { id: "A-1" } }] },
  { role: "tool", results: [{ callId: "c1", name: "get_order", content: '{"status":"shipped"}' }] },
];

describe("provider transcripts", () => {
  it("maps tool turns to the Messages API", () => {
    expect(toAnthropicMessages(transcript)).toEqual([
      { role: "user", content: "status of A-1?" },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Checking." },
          { type: "tool_use", id: "c1", name: "get_order", input: { id: "A-1" } },
        ],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: '{"status":"shipped"}' }] },
    ]);
    // Raw provider content (e.g. reasoning blocks) is replayed verbatim to the deployment that wrote it.
    const raw = [{ type: "thinking", thinking: "", signature: "sig" }, { type: "tool_use", id: "c1", name: "get_order", input: {} }];
    const withRaw: ChatTurn[] = [{ role: "assistant", content: "", toolCalls: [], raw: { provider: "anthropic", content: raw } }];
    expect(toAnthropicMessages(withRaw)[0]!.content).toBe(raw);
    // Another deployment, maybe of another account, gets the words and the calls without the signed blocks.
    const written: ChatTurn[] = [{ role: "assistant", content: "Checking.", toolCalls: [{ id: "c1", name: "get_order", input: { id: "A-1" } }], raw: { provider: "anthropic", deployment: "first", content: raw } }];
    expect(toAnthropicMessages(written, "first")[0]!.content).toBe(raw);
    expect(toAnthropicMessages(written, "second")[0]!.content).toEqual([
      { type: "text", text: "Checking." },
      { type: "tool_use", id: "c1", name: "get_order", input: { id: "A-1" } },
    ]);
  });

  it("maps tool turns to Chat Completions", () => {
    expect(toOpenAIMessages(transcript)).toEqual([
      { role: "user", content: "status of A-1?" },
      { role: "assistant", content: "Checking.", tool_calls: [{ id: "c1", type: "function", function: { name: "get_order", arguments: '{"id":"A-1"}' } }] },
      { role: "tool", tool_call_id: "c1", content: '{"status":"shipped"}' },
    ]);
  });
});

describe("OpenAI-compatible streaming tool calls", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("assembles tool calls split across deltas", async () => {
    const frames = [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_9", function: { name: "get_", arguments: '{"id"' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "order", arguments: ':"A-1"}' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, id: "call_10", function: { name: "noop", arguments: "" } }] } }] },
      { choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 7, completion_tokens: 3 } },
    ];
    const body = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") + "data: [DONE]\n\n";
    let sent: Record<string, unknown> = {};
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      sent = JSON.parse(init.body);
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    });
    const m = new OpenAICompatibleChat({ id: "o", baseUrl: "https://api.example/v1", model: "m", requiresKey: false });
    const chunks: ChatChunk[] = [];
    for await (const c of m.stream({
      system: "s",
      messages: [{ role: "user", content: "q" }],
      question: "q",
      sources: [],
      maxOutputTokens: 100,
      signal: new AbortController().signal,
      tools: [{ name: "get_order", description: "d", parameters: { type: "object" } }],
    })) chunks.push(c);
    expect(sent.tools).toEqual([{ type: "function", function: { name: "get_order", description: "d", parameters: { type: "object" } } }]);
    expect(chunks.filter((c) => c.type === "tool_call")).toEqual([
      { type: "tool_call", call: { id: "call_9", name: "get_order", input: { id: "A-1" } } },
      { type: "tool_call", call: { id: "call_10", name: "noop", input: {} } },
    ]);
    expect(chunks).toContainEqual({ type: "usage", inputTokens: 7, outputTokens: 3 });
  });

  it("gives calls without an id ids of their own, unique across steps", async () => {
    const frames = [
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "get_order", arguments: '{"id":"A-1"}' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, function: { name: "get_order", arguments: '{"id":"A-2"}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
    ];
    const body = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") + "data: [DONE]\n\n";
    vi.stubGlobal("fetch", async () => new Response(body, { headers: { "content-type": "text/event-stream" } }));
    const m = new OpenAICompatibleChat({ id: "o", baseUrl: "https://api.example/v1", model: "m", requiresKey: false });
    const ids: string[] = [];
    for (let step = 0; step < 2; step++) {
      for await (const c of m.stream({
        system: "s",
        messages: [{ role: "user", content: "q" }],
        question: "q",
        sources: [],
        maxOutputTokens: 100,
        signal: new AbortController().signal,
        tools: [{ name: "get_order", description: "d", parameters: { type: "object" } }],
      }))
        if (c.type === "tool_call") ids.push(c.call.id);
    }
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^call_[0-9a-f]{16}$/);
  });
});

describe("OpenAI-compatible streams that break", () => {
  afterEach(() => vi.unstubAllGlobals());
  const sse = (frames: unknown[], done: boolean) => frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : "");
  async function read(body: string) {
    vi.stubGlobal("fetch", async () => new Response(body, { headers: { "content-type": "text/event-stream" } }));
    const m = new OpenAICompatibleChat({ id: "o", baseUrl: "https://api.example/v1", model: "m", requiresKey: false });
    const chunks: ChatChunk[] = [];
    try {
      for await (const c of m.stream({ system: "s", messages: [{ role: "user", content: "q" }], question: "q", sources: [], maxOutputTokens: 100, signal: new AbortController().signal })) chunks.push(c);
    } catch (err) {
      return { chunks, err: err as ModelError };
    }
    return { chunks, err: null };
  }

  it("a stream cut off before its end is an error, retryable while nothing was written", async () => {
    const empty = await read("");
    expect(empty.err).toBeInstanceOf(ModelError);
    expect(empty.err?.retryable).toBe(true);
    const partial = await read(sse([{ choices: [{ delta: { content: "Buon" } }] }], false));
    expect(partial.chunks).toEqual([{ type: "text", text: "Buon" }]);
    expect(partial.err?.retryable).toBe(false);
  });

  it("an error sent inside the stream is an error", async () => {
    const r = await read(sse([{ error: { message: "model crashed" } }], false));
    // The server's own text stays in the detail (for logs), not in the message.
    expect(r.err?.message).toBe("stream error");
    expect((r.err as ModelError | undefined)?.detail).toContain("model crashed");
    expect(r.err?.retryable).toBe(true);
  });

  it("a model the server has not loaded can fail over; an ordinary bad request cannot", async () => {
    const reply = async (status: number, message: string) => {
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message } }), { status }));
      const m = new OpenAICompatibleChat({ id: "o", baseUrl: "https://api.example/v1", model: "m", requiresKey: false });
      try {
        for await (const _ of m.stream({ system: "s", messages: [{ role: "user", content: "q" }], question: "q", sources: [], maxOutputTokens: 100, signal: new AbortController().signal })) void _;
      } catch (err) {
        return (err as ModelError).retryable;
      }
      return null;
    };
    expect(await reply(400, "No models loaded. Please load a model in the developer page or use the 'lms load' command.")).toBe(true);
    expect(await reply(404, "model 'gemma' not found")).toBe(true);
    expect(await reply(400, "max_tokens must be positive")).toBe(false);
  });

  it("fails over on account and server problems, not on a bad request", () => {
    expect(failsOver(401, "invalid x-api-key")).toBe(true);
    expect(failsOver(403, "permission denied")).toBe(true);
    expect(failsOver(400, "Your credit balance is too low to access the Anthropic API.")).toBe(true);
    expect(failsOver(429)).toBe(true);
    expect(failsOver(529, "overloaded")).toBe(true);
    expect(failsOver(400, "messages: at least one message is required")).toBe(false);
    expect(failsOver(422, "invalid schema")).toBe(false);
  });

  it("a content filter refusing the prompt ends as PromptFiltered, where its provider documents one", async () => {
    const reply = async (status: number, body: object | string) => {
      vi.stubGlobal("fetch", async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
      const m = new OpenAICompatibleChat({ id: "o", baseUrl: "https://api.example/v1", model: "m", requiresKey: false });
      try {
        for await (const _ of m.stream({ system: "s", messages: [{ role: "user", content: "q" }], question: "q", sources: [], maxOutputTokens: 100, signal: new AbortController().signal })) void _;
      } catch (err) {
        return err as ModelError;
      }
      return null;
    };
    // Azure OpenAI and Foundry Models; the code comes after a message longer than what is kept for the logs.
    const message =
      "The response was filtered due to the prompt triggering Azure OpenAI's content management policy. Please modify your prompt and retry. " +
      "To learn more about our content filtering policies please read our documentation: https://go.microsoft.com/fwlink/?linkid=2198766";
    const azure = await reply(400, { error: { message, type: null, param: "prompt", code: "content_filter", status: 400, innererror: { code: "ResponsibleAIPolicyViolation" } } });
    expect(azure).toBeInstanceOf(PromptFiltered);
    expect([azure?.retryable, azure?.status, azure?.message]).toEqual([false, 400, "upstream 400"]);
    // OpenAI.
    for (const code of ["invalid_prompt", "bio_policy", "misalignment_policy_violation", "image_content_policy_violation"]) {
      expect(await reply(400, { error: { message: "Invalid prompt", type: "invalid_request_error", param: null, code } }), code).toBeInstanceOf(PromptFiltered);
    }
    // LiteLLM's proxy: a provider's refusal, a guardrail's.
    expect(await reply(400, { error: { message: "litellm.ContentPolicyViolationError: AzureException - filtered", type: null, param: null, code: "400" } })).toBeInstanceOf(PromptFiltered);
    expect(await reply(400, { error: { message: { error: "Violated guardrail policy" }, type: "None", param: "None", code: "400" } })).toBeInstanceOf(PromptFiltered);
    // OpenRouter: a content filter, a refusal reported as an error, its moderation.
    for (const errorType of ["content_policy_violation", "refusal"]) {
      expect(await reply(403, { error: { code: 403, message: "blocked", metadata: { error_type: errorType } } }), errorType).toBeInstanceOf(PromptFiltered);
    }
    expect(await reply(403, { error: { code: 403, message: "flagged", metadata: { reasons: ["harassment"], flagged_input: "you..." } } })).toBeInstanceOf(PromptFiltered);
    // Not a filter: a bad request, a key without access (OpenRouter's guardrails answer alike), the code with another status.
    const others: [number, object | string][] = [
      [400, { error: { message: "max_tokens must be positive", code: "invalid_value" } }],
      [403, { error: { code: 403, message: "forbidden", metadata: { error_type: "permission_denied" } } }],
      [500, { error: { code: "content_filter" } }],
      [400, "content_filter"],
    ];
    for (const [status, body] of others) {
      const err = await reply(status, body);
      expect(err, JSON.stringify(body)).toBeInstanceOf(ModelError);
      expect(err, JSON.stringify(body)).not.toBeInstanceOf(PromptFiltered);
    }
  });

  it("a finish reason without [DONE] is a complete answer", async () => {
    const r = await read(sse([{ choices: [{ delta: { content: "Sì." } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }], false));
    expect(r.err).toBeNull();
    expect(r.chunks).toEqual([{ type: "text", text: "Sì." }]);
  });
});

describe("helpers", () => {
  it("redacts personal data but keeps ordinary numbers", () => {
    expect(redactPii("write to a.b+c@mail.example.org")).toBe("write to [email]");
    expect(redactPii("card 4111-1111-1111-1111 ok")).toBe("card [card] ok");
    expect(redactPii("not a card 1234 5678 9012 3456")).toBe("not a card 1234 5678 9012 3456");
    expect(redactPii("IBAN DE89 3704 0044 0532 0130 00")).toBe("IBAN [iban]");
    expect(redactPii("call +1 (415) 555-0100 now")).toBe("call [phone] now");
    expect(redactPii("order 12345 on 2026-11-19, version 1.2.3")).toBe("order 12345 on 2026-11-19, version 1.2.3");
  });

  it("validates tool arguments with JSON Schema", () => {
    const schema = { type: "object", properties: { n: { type: "integer", minimum: 1 } }, required: ["n"] };
    expect(validateArguments(schema, { n: 2 })).toBeNull();
    expect(validateArguments(schema, { n: 0 })).toMatch(/^n:/);
    expect(validateArguments(schema, { __invalid_json: "{" })).toBe("arguments were not valid JSON");
  });

  it("builds action requests from URL templates", () => {
    expect(buildActionRequest("GET", "https://api.example/orders/{id}", { id: "a/b c", expand: ["items", "x"], n: 1 })).toEqual({
      url: "https://api.example/orders/a%2Fb%20c?expand=items&expand=x&n=1",
      body: undefined,
    });
    expect(buildActionRequest("POST", "https://api.example/orders/{id}/notes", { id: "7", text: "hi" })).toEqual({
      url: "https://api.example/orders/7/notes",
      body: '{"text":"hi"}',
    });
  });

  it("signs webhooks per the Standard Webhooks test vector", () => {
    // From the Standard Webhooks reference implementations.
    const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
    const payload = '{"test": 2432232314}';
    expect(signWebhook(secret, "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330, payload)).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });
});

describe("prompt cache markers", () => {
  const cc = { type: "ephemeral" };
  it("marks the turn before the new question", () => {
    const m = withCacheMarkers([
      { role: "user" as const, content: "first" },
      { role: "assistant" as const, content: "answer" },
      { role: "user" as const, content: "<sources>...</sources> second" },
    ]);
    expect(m[1]!.content).toEqual([{ type: "text", text: "answer", cache_control: cc }]);
    expect(m[2]!.content).toBe("<sources>...</sources> second");
  });
  it("marks the last tool result in a tool loop, and leaves a first question alone", () => {
    const toolTurn = { role: "user" as const, content: [{ type: "tool_result", tool_use_id: "t1", content: "x" }] };
    const m = withCacheMarkers([{ role: "user" as const, content: "q" }, { role: "assistant" as const, content: [{ type: "tool_use", id: "t1", name: "s", input: {} }] }, toolTurn]);
    expect(m[2]!.content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "x", cache_control: cc }]);
    expect(toolTurn.content[0]).not.toHaveProperty("cache_control");
    const single = [{ role: "user" as const, content: "q" }];
    expect(withCacheMarkers(single)).toBe(single);
  });
  it("skips blocks that cannot carry a marker", () => {
    const m = withCacheMarkers([
      { role: "assistant" as const, content: [{ type: "text", text: "a" }, { type: "thinking", thinking: "..." }] },
      { role: "user" as const, content: "q" },
    ]);
    expect(m[0]!.content).toEqual([{ type: "text", text: "a", cache_control: cc }, { type: "thinking", thinking: "..." }]);
  });
});

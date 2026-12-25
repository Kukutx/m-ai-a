/**
 * How the model adapters read a stream that does not go as the provider's own does: tool calls without an index, usage
 * sent with every piece, a last line without its end, an answer with nothing to show, a connection closed half way.
 */
import { describe, expect, it } from "vitest";
import { AnthropicChat } from "../src/models/anthropic.js";
import { GeminiChat } from "../src/models/gemini.js";
import { OpenAICompatibleChat } from "../src/models/openaiCompatible.js";
import { ModelRegistry } from "../src/models/registry.js";
import { readSseData } from "../src/models/sse.js";
import { EmptyAnswer, type ChatChunk, type ChatModel, type ChatRequest } from "../src/models/types.js";

const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({
  system: "s",
  messages: [{ role: "user", content: "q" }],
  question: "q",
  sources: [],
  maxOutputTokens: 100,
  signal: new AbortController().signal,
  ...o,
});
const stream = (body: string) => new Response(body, { headers: { "content-type": "text/event-stream" } });
const frames = (list: unknown[]) => list.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("");
const answering = (body: string) => (async () => stream(body)) as unknown as typeof fetch;
const openai = (list: unknown[], id = "o") =>
  new OpenAICompatibleChat({ id, baseUrl: "https://api.example.com/v1", model: "m", requiresKey: false, fetch: answering(`${frames(list)}data: [DONE]\n\n`) });

async function drain(it: AsyncIterable<ChatChunk>): Promise<{ chunks: ChatChunk[]; err: unknown }> {
  const chunks: ChatChunk[] = [];
  try {
    for await (const c of it) chunks.push(c);
  } catch (err) {
    return { chunks, err };
  }
  return { chunks, err: null };
}
const callsOf = (chunks: ChatChunk[]) => chunks.flatMap((c) => (c.type === "tool_call" ? [c.call] : []));
const delta = (d: object, finish: string | null = null) => ({ choices: [{ delta: d, finish_reason: finish }] });
const piece = (o: { index?: number; id?: string; name?: string; args?: string }) => ({
  ...(o.index === undefined ? {} : { index: o.index }),
  ...(o.id ? { id: o.id } : {}),
  function: { ...(o.name ? { name: o.name } : {}), ...(o.args === undefined ? {} : { arguments: o.args }) },
});

describe("tool calls of OpenAI-compatible servers", () => {
  const two = [
    { name: "search", input: { query: "orari" } },
    { name: "search", input: { query: "costi" } },
  ];
  const read = async (list: unknown[]) => callsOf((await drain(openai(list).stream(req()))).chunks);

  it("keeps whole calls apart that come without an index, or all with index 0", async () => {
    for (const index of [undefined, 0]) {
      const a = piece({ index, id: "a", name: "search", args: '{"query":"orari"}' });
      const b = piece({ index, id: "b", name: "search", args: '{"query":"costi"}' });
      const expected = [{ id: "a", ...two[0] }, { id: "b", ...two[1] }];
      expect(await read([delta({ tool_calls: [a, b] }, "tool_calls")]), `index ${index}, one piece`).toEqual(expected);
      expect(await read([delta({ tool_calls: [a] }), delta({ tool_calls: [b] }, "tool_calls")]), `index ${index}, two pieces`).toEqual(expected);
    }
  });

  it("keeps whole calls apart without an index and without an id", async () => {
    const calls = await read([delta({ tool_calls: [piece({ name: "search", args: '{"query":"orari"}' }), piece({ name: "search", args: '{"query":"costi"}' })] }, "tool_calls")]);
    expect(calls.map(({ name, input }) => ({ name, input }))).toEqual(two);
  });

  it("puts together a call in pieces, also when each piece repeats its id or the later ones have no index", async () => {
    const whole = [{ id: "a", ...two[0] }];
    expect(await read([delta({ tool_calls: [piece({ index: 0, id: "a", name: "sea", args: "" })] }), delta({ tool_calls: [piece({ index: 0, id: "a", name: "rch", args: '{"query":' })] }), delta({ tool_calls: [piece({ index: 0, id: "a", args: '"orari"}' })] }, "tool_calls")])).toEqual(whole);
    expect(await read([delta({ tool_calls: [piece({ id: "a", name: "search", args: '{"query":' })] }), delta({ tool_calls: [piece({ args: '"orari"}' })] }, "tool_calls")])).toEqual(whole);
  });
});

describe("usage of OpenAI-compatible servers", () => {
  it("counts the running total once when it comes with every piece", async () => {
    const list = [1, 2, 3].map((n) => ({ ...delta({ content: "a" }, n === 3 ? "stop" : null), usage: { prompt_tokens: 50, completion_tokens: n } }));
    const { chunks } = await drain(openai(list).stream(req()));
    expect(chunks.filter((c) => c.type === "usage")).toEqual([{ type: "usage", inputTokens: 50, outputTokens: 3 }]);
  });

  it("reports the total so far when the caller stops reading", async () => {
    const partial: object[] = [];
    const list = [1, 2, 3].map((n) => ({ ...delta({ content: "a" }), usage: { prompt_tokens: 50, completion_tokens: n } }));
    let read = 0;
    for await (const c of openai(list).stream(req({ onPartialUsage: (u) => partial.push(u) }))) if (c.type === "text" && ++read === 3) break;
    // The third piece's own total was not read yet.
    expect(partial).toEqual([{ inputTokens: 50, outputTokens: 2 }]);
  });
});

describe("answers with nothing to show", () => {
  const thinkingOnly = [delta({ reasoning_content: "Considering…" }), delta({}, "length")];

  it("an answer of reasoning alone is an error that fails over, unless it may be empty", async () => {
    const { err } = await drain(openai(thinkingOnly).stream(req()));
    expect(err).toBeInstanceOf(EmptyAnswer);
    expect(err).toMatchObject({ retryable: true, message: "the answer ended with length before any text" });
    expect(await drain(openai(thinkingOnly).stream(req({ mayBeEmpty: true })))).toEqual({ chunks: [], err: null });
  });

  it("the next deployment answers, and the first one is not paused for it", async () => {
    const failed: string[] = [];
    const models = new ModelRegistry(
      { deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } },
      { circuit: { failures: 1, cooldownMs: 60_000 }, onFailover: (id) => failed.push(id) },
    );
    models.register(openai([delta({ content: "from b" }, "stop")], "b"), ["standard"]);
    models.register(openai(thinkingOnly, "a"), ["standard"]);
    for (let i = 0; i < 2; i++) {
      const text: string[] = [];
      for await (const { deploymentId, chunk } of models.stream("standard", req())) if (chunk.type === "text") text.push(`${deploymentId}:${chunk.text}`);
      expect(text).toEqual(["b:from b"]);
    }
    // Tried again the second time: its circuit stayed closed.
    expect(failed).toEqual(["a", "a"]);
  });

  it("a refusal in OpenAI's field of its own is a refusal, not an empty answer another model would get round", async () => {
    const { chunks, err } = await drain(openai([delta({ refusal: "I can't " }), delta({ refusal: "help with that." }), delta({}, "stop")]).stream(req()));
    expect(err).toBeNull();
    expect(chunks).toEqual([{ type: "refusal" }]);
  });

  it("Gemini may end without a word after a handoff, not with its limit used up", async () => {
    const gemini = (finishReason: string): ChatModel =>
      new GeminiChat({ id: "g", model: "gemini-2.5-flash", backend: { kind: "gemini", apiKey: "k" }, fetch: answering(frames([{ candidates: [{ finishReason }] }])) });
    expect((await drain(gemini("STOP").stream(req({ mayBeEmpty: true })))).err).toBeNull();
    expect((await drain(gemini("STOP").stream(req()))).err).toMatchObject({ retryable: true });
    expect((await drain(gemini("MAX_TOKENS").stream(req({ mayBeEmpty: true })))).err).toMatchObject({ retryable: true });
  });
});

describe("a Claude stream closed before its end", () => {
  const event = (type: string, o: object = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`;
  const START =
    event("message_start", { message: { id: "msg_1", type: "message", role: "assistant", content: [], model: "claude-t", stop_reason: null, stop_sequence: null, usage: { input_tokens: 40, output_tokens: 1 } } }) +
    event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  const TEXT = event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Lo sportello apre" } });
  const read = async (body: string) => {
    const partial: object[] = [];
    const model = new AnthropicChat({ id: "a", model: "claude-t", apiKey: "sk-test", serverFallback: false, fetch: answering(body) });
    return { ...(await drain(model.stream(req({ onPartialUsage: (u) => partial.push(u) })))), partial };
  };

  it("is an error: before any text the next deployment answers, after it the answer ends as failed", async () => {
    const before = await read(START);
    expect(before.err).toMatchObject({ name: "ModelError", retryable: true, message: "stream ended before the answer was finished" });
    const after = await read(START + TEXT);
    expect(after.chunks).toEqual([{ type: "text", text: "Lo sportello apre" }]);
    expect(after.err).toMatchObject({ name: "ModelError", retryable: false });
    // What was billed still counts, once.
    expect(after.partial).toHaveLength(1);
    expect(after.partial[0]).toMatchObject({ inputTokens: 40 });
  });

  it("a whole answer stays one", async () => {
    const end = event("content_block_stop", { index: 0 }) + event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } }) + event("message_stop");
    const { chunks, err } = await read(START + TEXT + end);
    expect(err).toBeNull();
    expect(chunks.at(-1)).toEqual({ type: "usage", inputTokens: 40, outputTokens: 5 });
  });
});

describe("the SSE reader", () => {
  const read = async (pieces: (string | Uint8Array)[]) => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of pieces) c.enqueue(typeof p === "string" ? encoder.encode(p) : p);
        c.close();
      },
    });
    const out: string[] = [];
    for await (const d of readSseData(body)) out.push(d);
    return out;
  };

  it("reads a last event whose line has no end", async () => {
    expect(await read(["data: one\n\n", "data: two"])).toEqual(["one", "two"]);
    expect(await read(["data: one\r\n\r\ndata: a\r\ndata: b\r"])).toEqual(["one", "a\nb"]);
    expect(await read([""])).toEqual([]);
  });

  it("reads lines and characters cut anywhere", async () => {
    const bytes = new TextEncoder().encode("data: Città è 市政府\n\ndata: fine\n\n");
    for (const size of [1, 2, 3, 7]) {
      const pieces = Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.slice(i * size, (i + 1) * size));
      expect(await read(pieces), `${size} bytes at a time`).toEqual(["Città è 市政府", "fine"]);
    }
  });
});

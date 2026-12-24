/**
 * Answer streams that end otherwise than they should: a Claude stream cut before its stop reason, and a broken
 * piece in a Chat Completions or Gemini stream, are failures, never answers taken as complete. The caller's
 * own stop still ends a call quietly. No call leaves the test: the transport is a stand-in.
 */
import { describe, expect, it } from "vitest";
import { AnthropicChat } from "../src/models/anthropic.js";
import { GeminiChat } from "../src/models/gemini.js";
import { OpenAICompatibleChat } from "../src/models/openaiCompatible.js";
import { ModelRegistry } from "../src/models/registry.js";
import { ModelError, type ChatChunk, type ChatModel, type ChatRequest } from "../src/models/types.js";

const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({
  system: "Answer from the sources.",
  messages: [{ role: "user", content: "Where is the office?" }],
  question: "Where is the office?",
  sources: [],
  maxOutputTokens: 200,
  signal: new AbortController().signal,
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
const texts = (chunks: ChatChunk[]) => chunks.flatMap((c) => (c.type === "text" ? [c.text] : []));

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

// --- Claude (Messages API) ---------------------------------------------------------------------------------------------

const start = { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 40, output_tokens: 1 } } };
const blockStart = { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } };
const delta = (text: string) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
const blockStop = { type: "content_block_stop", index: 0 };
const stop = (reason = "end_turn") => [{ type: "message_delta", delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 6 } }, { type: "message_stop" }];
const frame = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;

/** A Messages API stream of these events, which then ends (or, with `hold`, waits until the call is stopped). */
function claude(list: { type: string }[], o: { hold?: boolean } = {}) {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const signal = init?.signal ?? undefined;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const e of list) c.enqueue(new TextEncoder().encode(frame(e)));
        if (!o.hold) return c.close();
        signal?.addEventListener("abort", () => c.error(new DOMException("This operation was aborted", "AbortError")), { once: true });
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  }) as unknown as typeof fetch;
}
const anthropic = (fetch: typeof fetch) => new AnthropicChat({ id: "claude", model: "claude-haiku-5-5", apiKey: "test-key-not-a-real-one", baseUrl: "https://llm.example.org/anthropic", fetch });

describe("a Claude answer stream that ends before its stop reason", () => {
  it("takes a whole answer as it is", async () => {
    const { chunks, err } = await drain(anthropic(claude([start, blockStart, delta("The office "), delta("is open."), blockStop, ...stop()])).stream(req()));
    expect(err).toBeNull();
    expect(texts(chunks)).toEqual(["The office ", "is open."]);
    expect(chunks.at(-1)).toEqual({ type: "usage", inputTokens: 40, outputTokens: 6 });
  });

  it("fails when it was cut after the text began, and counts what was used", async () => {
    const partial: { inputTokens: number; outputTokens: number }[] = [];
    const { chunks, err } = await drain(anthropic(claude([start, blockStart, delta("The office is")])).stream(req({ onPartialUsage: (u) => partial.push(u) })));
    expect(texts(chunks)).toEqual(["The office is"]);
    expect(err).toBeInstanceOf(ModelError);
    expect(err).toMatchObject({ retryable: false, message: "stream ended before the answer was finished" });
    expect(chunks.some((c) => c.type === "usage")).toBe(false);
    expect(partial).toHaveLength(1);
    expect(partial[0]!.inputTokens).toBe(40);
  });

  it("fails over when it was cut before any text", async () => {
    const { err } = await drain(anthropic(claude([start])).stream(req()));
    expect(err).toMatchObject({ retryable: true, message: "stream ended before the answer was finished" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(new FakeAnswer("next", "from next"), ["standard"]);
    models.register(anthropic(claude([start, blockStart])), ["standard"]);
    const out: string[] = [];
    for await (const { deploymentId, chunk } of models.stream("standard", req())) if (chunk.type === "text") out.push(`${deploymentId}:${chunk.text}`);
    expect(out).toEqual(["next:from next"]);
  });

  it("takes a message that says it ended as whole, whatever its stop reason", async () => {
    const { chunks, err } = await drain(anthropic(claude([start, blockStart, delta("Open."), blockStop, { type: "message_stop" }])).stream(req()));
    expect(err).toBeNull();
    expect(texts(chunks)).toEqual(["Open."]);
  });

  it("ends quietly when the caller stops it while it is busy with a piece", async () => {
    const stopper = new AbortController();
    const m = anthropic(claude([start, blockStart, delta("The office is")], { hold: true }));
    const chunks: ChatChunk[] = [];
    let err: unknown = null;
    try {
      for await (const c of m.stream(req({ signal: stopper.signal }))) {
        chunks.push(c);
        if (c.type !== "text") continue;
        stopper.abort();
        // The stream ends meanwhile, with nobody waiting for its next piece.
        await new Promise((r) => setTimeout(r, 50));
      }
    } catch (e) {
      err = e;
    }
    expect(texts(chunks)).toEqual(["The office is"]);
    expect(err instanceof ModelError).toBe(false);
  });

  it("ends quietly when the caller stops it", async () => {
    const stopper = new AbortController();
    const m = anthropic(claude([start, blockStart, delta("The office is")], { hold: true }));
    const chunks: ChatChunk[] = [];
    let err: unknown = null;
    try {
      for await (const c of m.stream(req({ signal: stopper.signal }))) {
        chunks.push(c);
        if (c.type === "text") stopper.abort();
      }
    } catch (e) {
      err = e;
    }
    expect(texts(chunks)).toEqual(["The office is"]);
    // Whatever the SDK does with the stop, it is never reported as a cut answer.
    expect(err instanceof ModelError).toBe(false);
  });
});

// --- Chat Completions and Gemini ---------------------------------------------------------------------------------------

/** A stream of `data:` events, each line as given (an object is sent as JSON). */
const events = (lines: unknown[]) =>
  (async () =>
    new Response(lines.map((l) => `data: ${typeof l === "string" ? l : JSON.stringify(l)}\n\n`).join(""), {
      headers: { "content-type": "text/event-stream" },
    })) as unknown as typeof fetch;
const openai = (fetch: typeof fetch) => new OpenAICompatibleChat({ id: "o", baseUrl: "https://llm.example.org/v1", model: "m", requiresKey: false, fetch });
const piece = (text: string) => ({ choices: [{ delta: { content: text } }] });
const finish = { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 2 } };

describe("a Chat Completions stream with an event that cannot be read", () => {
  it("fails over when the event comes before any text, and fails once text was sent", async () => {
    const before = await drain(openai(events(['{"choices":[{"delta":{"content":"The off', finish, "[DONE]"])).stream(req()));
    expect(before.err).toMatchObject({ name: "ModelError", retryable: true, message: "the answer stream sent an event that cannot be read" });
    expect((before.err as ModelError).detail).toBe('{"choices":[{"delta":{"content":"The off');
    const after = await drain(openai(events([piece("The office "), '{"choices":[{"delta":', piece("is open."), finish, "[DONE]"])).stream(req()));
    expect(texts(after.chunks)).toEqual(["The office "]);
    expect(after.err).toMatchObject({ name: "ModelError", retryable: false });
  });

  it("keeps a whole answer when what cannot be read comes after its end", async () => {
    const { chunks, err } = await drain(openai(events([piece("Open."), finish, "bye", "[DONE]"])).stream(req()));
    expect(err).toBeNull();
    expect(texts(chunks)).toEqual(["Open."]);
  });

  it("skips an empty event and reads [DONE] with spaces around it", async () => {
    const { chunks, err } = await drain(openai(events([piece("Open."), "", " ", "[DONE] "])).stream(req()));
    expect(err).toBeNull();
    expect(texts(chunks)).toEqual(["Open."]);
  });

  it("passes over a gateway's sign of life; a page in place of the rest is no end", async () => {
    const alive = await drain(openai(events(["ping", piece("The office "), ": keep-alive", piece("is open."), finish, "[DONE]"])).stream(req()));
    expect(alive.err).toBeNull();
    expect(texts(alive.chunks)).toEqual(["The office ", "is open."]);
    const page = await drain(openai(events([piece("The office "), "<html>Bad gateway</html>"])).stream(req()));
    expect(page.err).toMatchObject({ name: "ModelError", retryable: false });
  });
});

describe("a Gemini stream with an event that cannot be read", () => {
  const gemini = (fetch: typeof fetch) => new GeminiChat({ id: "g", model: "gemini-2.5-flash", backend: { kind: "gemini", apiKey: "test-key-not-a-real-one-000000000000" }, fetch });
  const part = (text: string, finishReason?: string) => ({ candidates: [{ content: { role: "model", parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) }] });

  it("fails instead of dropping what the event held", async () => {
    const before = await drain(gemini(events(['{"candidates":[{"content":', part("Open.", "STOP")])).stream(req()));
    expect(before.err).toMatchObject({ name: "ModelError", retryable: true, message: "the answer stream sent an event that cannot be read" });
    const after = await drain(gemini(events([part("The office "), '{"candidates":', part("is open.", "STOP")])).stream(req()));
    expect(texts(after.chunks)).toEqual(["The office "]);
    expect(after.err).toMatchObject({ name: "ModelError", retryable: false });
    const blank = await drain(gemini(events(["ping", part("Open."), "", part("", "STOP")])).stream(req()));
    expect(blank.err).toBeNull();
    expect(texts(blank.chunks)).toEqual(["Open."]);
  });
});

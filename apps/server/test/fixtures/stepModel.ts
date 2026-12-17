/** Stub models for the tests of parked runs (parkedRuns, parkedRestart): no cloud model is ever called. */
import type { ChatChunk, ChatModel, ChatRequest } from "../../src/models/types.js";

const INPUTS: Record<string, Record<string, unknown>> = {
  cancel_order: { orderId: "A-42", reason: "changed mind" },
  get_order_status: { orderId: "A-42" },
  get_cart: {},
  handoff_to_human: { reason: "wants a person" },
  desk__lookup: { id: "42" },
};

/**
 * Follows the plan written in the question: «steps: a | b,c» calls `a` in its first step, then `b` and `c` together,
 * then answers with what the tools returned. Each step first writes a short line.
 */
export class StepModel implements ChatModel {
  readonly id = "steps";
  readonly provider = "test";
  readonly model = "steps";
  calls = 0;
  /** What each call was given (the tests read what the model saw). */
  readonly seen: ChatRequest[] = [];
  /** Set by a test: each call waits for it before answering. */
  gate: Promise<void> | null = null;
  /** Calls waiting at the gate. */
  atGate = 0;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls++;
    this.seen.push(req);
    // Held at the gate, the call says its tokens first: the run knows them whatever stops it after.
    const held = !!this.gate;
    if (held) {
      this.atGate++;
      await this.gate;
      this.atGate--;
      yield { type: "usage", inputTokens: 10, outputTokens: 5 };
    }
    const plan = (/steps: (.*)$/.exec(req.question)?.[1] ?? "").split("|").map((s) => s.trim()).filter(Boolean);
    const lastUser = req.messages.map((m) => m.role).lastIndexOf("user");
    const step = req.messages.slice(lastUser).filter((m) => m.role === "assistant" && m.toolCalls?.length).length;
    const names = plan[step]?.split(",").map((s) => s.trim()) ?? [];
    if (names.length && names.every((n) => req.tools?.some((t) => t.name === n))) {
      yield { type: "text", text: `Step ${step + 1}.` };
      for (const n of names) yield { type: "tool_call", call: { id: `tu_${n}_${step}`, name: n, input: INPUTS[n] ?? {} } };
    } else {
      const last = req.messages.at(-1)!;
      const got = last.role === "tool" ? last.results.map((r) => `${r.isError ? "ERR " : ""}${r.content}`).join(" | ") : "nothing";
      yield { type: "text", text: `Done: ${got} [1]` };
    }
    if (!held) yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

/** Helper calls: the question's rewrite, follow-ups, summaries. */
export class FastModel implements ChatModel {
  readonly id = "fast-test";
  readonly provider = "test";
  readonly model = "fast";
  calls = 0;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls++;
    const sys = req.system;
    if (/standalone search query/.test(sys)) yield { type: "text", text: "cancel an order" };
    else if (/follow-up questions/.test(sys)) yield { type: "text", text: "1. How do I request a refund?\n- What about exchanges?\n" };
    else if (/Summarize a support conversation/.test(sys)) yield { type: "text", text: "- Visitor wants a person" };
    else yield { type: "text", text: "?" };
    yield { type: "usage", inputTokens: 2, outputTokens: 1 };
  }
}

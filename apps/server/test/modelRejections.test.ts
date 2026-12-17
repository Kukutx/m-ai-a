/**
 * A model that rejected the request (HTTP 400, 413, 422) when no other language model accepted it (1.0.55): the run
 * records it apart from the failovers, so its trace says why the answer came from the next model, and the failover
 * count and alerts stay about the models' health. recordModelCalls() gives the same to a call outside a run (the
 * console's preview). No database and no model leave the test.
 */
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/lib/log.js";
import { metrics } from "../src/lib/metrics.js";
import { ModelError, type ChatChunk, type ChatModel, type ChatRequest } from "../src/models/types.js";
import { inRun, newTimings, noteFailover, noteRejection, recordModelCalls, withRunTimings } from "../src/runs/timings.js";
import { createServices } from "../src/services.js";

const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({
  system: "Answer from the sources.",
  messages: [{ role: "user", content: "Where is the office?" }],
  question: "Where is the office?",
  sources: [],
  maxOutputTokens: 200,
  signal: new AbortController().signal,
  ...o,
});

/** A deployment that rejects every request with this status, before any text. */
class Rejecting implements ChatModel {
  readonly provider = "test";
  readonly model = "test";
  constructor(
    readonly id: string,
    private readonly status = 400,
  ) {}
  available() {
    return true;
  }
  // eslint-disable-next-line require-yield
  async *stream(): AsyncIterable<ChatChunk> {
    throw new ModelError(`upstream ${this.status}`, false, this.status, "messages: too many images");
  }
}

const failoversOf = (from: string) => Number(new RegExp(`^ga_model_failovers_total\\{from="${from}"\\} (\\d+)$`, "m").exec(metrics.failovers.render())?.[1] ?? 0);

describe("rejected requests in a run's timings", () => {
  it("are kept apart from the failovers, at most ten, with their phase", async () => {
    const t = newTimings();
    await withRunTimings(t, async () => {
      noteRejection("a", new ModelError("upstream 413", false, 413));
      noteRejection("b", new ModelError("upstream 422", false, 422), "helper");
      noteFailover("c", new ModelError("upstream 503", true, 503));
      for (let i = 0; i < 12; i++) noteRejection(`more${i}`, new ModelError("upstream 400", false, 400));
    });
    expect(t.failovers).toEqual([{ deployment: "c", error: "HTTP 503", phase: "answer" }]);
    expect(t.rejections).toHaveLength(10);
    expect(t.rejections!.slice(0, 2)).toEqual([
      { deployment: "a", error: "HTTP 413", phase: "answer" },
      { deployment: "b", error: "HTTP 422", phase: "helper" },
    ]);
    // A run without any has none at all (its stored timings stay as before).
    expect(newTimings()).not.toHaveProperty("rejections");
    // Outside a run and outside recordModelCalls(): noted nowhere, and no error.
    expect(() => noteRejection("a", new ModelError("upstream 400", false, 400))).not.toThrow();
  });

  it("are recorded for a call outside a run, which stays outside a run", async () => {
    const { value, calls } = await recordModelCalls(async () => {
      noteFailover("x", new ModelError("upstream 500", true, 500));
      noteRejection("y", new ModelError("upstream 400", false, 400));
      return inRun();
    });
    expect(value).toBe(false);
    expect(calls).toEqual({ failovers: [{ deployment: "x", error: "HTTP 500", phase: "answer" }], rejections: [{ deployment: "y", error: "HTTP 400", phase: "answer" }] });
  });

  it("are noted by the server's model router for the run, and never counted as failovers", async () => {
    const cfg = loadConfig({ SECRET_KEY: "x".repeat(32), LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const s = createServices(cfg, { log: createLogger("silent") });
    try {
      s.models.register(new Rejecting("strict-model"), ["standard"]);
      const before = failoversOf("strict-model");
      const t = newTimings();
      const answered: string[] = [];
      await withRunTimings(t, async () => {
        for await (const { deploymentId, chunk } of s.models.stream("standard", req())) if (chunk.type === "text") answered.push(deploymentId);
      });
      // The quotes-only mode answered: no language model accepted the request, so the rejection was the request's.
      expect(answered.length).toBeGreaterThan(0);
      expect(answered.every((id) => id !== "strict-model")).toBe(true);
      expect(t.rejections).toEqual([{ deployment: "strict-model", error: "HTTP 400", phase: "answer" }]);
      expect(t.failovers).toEqual([]);
      expect(failoversOf("strict-model")).toBe(before);

      // A helper call outside a run (the console's preview, say).
      const { value, calls } = await recordModelCalls(() => s.models.complete("standard", { system: "Summarise.", prompt: "Where is the office?" }));
      expect(value).toBeNull();
      expect(calls.rejections).toEqual([{ deployment: "strict-model", error: "HTTP 400", phase: "helper" }]);
      expect(calls.failovers).toEqual([]);
    } finally {
      await s.sql.end({ timeout: 1 });
    }
  });
});

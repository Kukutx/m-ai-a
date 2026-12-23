import type { Context } from "hono";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";

/** How long after `maxMs` the answer is ended from here. */
const END_GRACE_MS = 10_000;

/**
 * An answer of Server-Sent Events that lasts `maxMs` at most: `run` ends by itself at that time, and shortly after it the
 * answer is ended from here (`onAbort` is called).
 */
export function eventStream(c: Context, maxMs: number, run: (stream: SSEStreamingApi) => Promise<void>): Response {
  return streamSSE(c, async (stream) => {
    const end = setTimeout(() => stream.abort(), maxMs + END_GRACE_MS);
    end.unref();
    try {
      await run(stream);
    } finally {
      clearTimeout(end);
    }
  });
}

import type { Context } from "hono";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";

/** How long after its time a stream has to end by itself, with its last write and its last read done. */
const END_GRACE_MS = 10_000;

/**
 * An answer of Server-Sent Events that lasts `maxMs`. `run` watches that time between two writes; a write waits as long
 * as the reader takes to read it, so past the time the stream is ended from here: its writes return, `onAbort` is
 * called and `run` ends as when the reader goes away.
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

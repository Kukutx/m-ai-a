import { ResponseTooLarge, responseLimits } from "./limits.js";
import { ModelError } from "./types.js";

/**
 * What an event of a streamed answer that cannot be read as JSON means: one that begins as JSON is a broken piece of the
 * answer, so the call fails instead of losing the words it held (before any text the next model answers). Anything else (a
 * gateway's «ping», a proxy's page) carries no words: null, it is passed over, and a stream that ends with it has no end of
 * its own, which is a failure already.
 */
export const brokenEvent = (data: string, emitted: boolean): ModelError | null =>
  /^\s*[[{]/.test(data) ? new ModelError("the answer stream sent an event that cannot be read", !emitted, undefined, data.slice(0, 300)) : null;

/**
 * Minimal Server-Sent Events reader for upstream provider streams. Yields `data:` payloads. A line, or an event's data
 * lines together, longer than `maxLine` (MODEL_STREAM_LINE_MAX_BYTES) stop it with ResponseTooLarge.
 */
export async function* readSseData(body: ReadableStream<Uint8Array>, maxLine = responseLimits().lineBytes): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        let line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line === "") {
          if (data.length) yield data.join("\n");
          data = [];
          size = 0;
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /, ""));
          size += line.length;
          if (size > maxLine) throw new ResponseTooLarge("line", maxLine);
        }
      }
      if (buffer.length > maxLine) throw new ResponseTooLarge("line", maxLine);
    }
    if (data.length) yield data.join("\n");
  } finally {
    // What is left unread is not wanted: stop the download.
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

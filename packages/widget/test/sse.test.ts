import { describe, expect, it } from "vitest";
import { parseSse } from "../src/client.js";
import * as protocol from "@m-ai-a/protocol";
import { ATTACHMENT_FILE_MAX_BYTES, ATTACHMENT_FILE_TYPES, ATTACHMENT_IMAGE_TYPES, ATTACHMENT_MAX_BYTES, ATTACHMENTS_PER_MESSAGE } from "../src/shared.js";

describe("attachment limits", () => {
  it("match the server's", () => {
    expect(ATTACHMENT_IMAGE_TYPES).toEqual([...protocol.ATTACHMENT_IMAGE_TYPES]);
    expect(ATTACHMENT_FILE_TYPES).toEqual([...protocol.ATTACHMENT_FILE_TYPES]);
    expect(ATTACHMENT_MAX_BYTES).toBe(protocol.ATTACHMENT_MAX_BYTES);
    expect(ATTACHMENT_FILE_MAX_BYTES).toBe(protocol.ATTACHMENT_FILE_MAX_BYTES);
    expect(ATTACHMENTS_PER_MESSAGE).toBe(protocol.ATTACHMENTS_PER_MESSAGE);
  });
});

function streamOf(...parts: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(enc.encode(p));
      c.close();
    },
  });
}

describe("parseSse", () => {
  it("parses frames split across chunks, ignoring comments", async () => {
    const out = [];
    for await (const e of parseSse(streamOf(": keepalive\n\n", "event: message.delta\nda", "ta: {\"a\":1}\nid: 4\n\r\n", "data: x\ndata: y\n\n"))) out.push(e);
    expect(out).toEqual([
      { event: "message.delta", data: '{"a":1}', id: "4" },
      { event: "message", data: "x\ny", id: "4" },
    ]);
  });

  it("works without TextDecoderStream (Firefox before 105), a character split across chunks kept whole (1.0.55)", async () => {
    const bytes = new TextEncoder().encode('data: {"t":"città 你好"}\n\n');
    const at = bytes.indexOf(0xc3) + 1; // inside «à»
    const own = Object.getOwnPropertyDescriptor(globalThis, "TextDecoderStream");
    Reflect.deleteProperty(globalThis, "TextDecoderStream");
    try {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes.slice(0, at));
          c.enqueue(bytes.slice(at, at + 9));
          c.enqueue(bytes.slice(at + 9));
          c.close();
        },
      });
      const out = [];
      for await (const e of parseSse(body)) out.push(e);
      expect(out).toEqual([{ event: "message", data: '{"t":"città 你好"}', id: null }]);
    } finally {
      if (own) Object.defineProperty(globalThis, "TextDecoderStream", own);
    }
  });
});

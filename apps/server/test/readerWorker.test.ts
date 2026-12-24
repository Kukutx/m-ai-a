/** Texts are read in a worker, with a time limit. */
import { readFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { beforeAll, describe, expect, it } from "vitest";
import { DocumentReadError, extractDocument, readLlmsTxt } from "../src/knowledge/extract.js";
import { KNOWLEDGE_LIMITS, type ParseLimits, readInWorker } from "../src/knowledge/parse.js";
import { withMuteReaders, withoutThreads } from "./faultyReaders.js";

const visitor: ParseLimits = { ...KNOWLEDGE_LIMITS, timeoutMs: 20_000, partial: true, lane: "visitor" };
/** A register of 24,000 entries, in one table. */
const ENTRIES = 24_000;
const rows = Array.from({ length: ENTRIES }, (_, i) => `<tr><td><a href="/atti/${i}">Atto ${i}</a></td><td>Oggetto dell'atto, con il suo ufficio</td></tr>`);
const large = Buffer.from(`<!doctype html><html lang="it"><head><title>Registro degli atti</title></head><body><main><h1>Registro degli atti</h1><table>${rows.join("")}</table></main></body></html>`);
const readPage = (limits: ParseLimits, signal?: AbortSignal) => extractDocument(large, { contentType: "text/html", name: "registro.html", limits, signal });
const readText = (text: string, limits = visitor) => extractDocument(Buffer.from(text), { contentType: "text/plain", name: "nota.txt", limits });

/** The error of a reading; "read" when there is none (not the text: a failed test would print it all). */
const refusal = (reading: Promise<unknown>) => reading.then(() => "read", (err: unknown) => err);

/** The result of `run`, and the longest delay of the event loop meanwhile. */
async function held<T>(run: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const delay = monitorEventLoopDelay({ resolution: 5 });
  delay.enable();
  // The loop turns before and after, so that the first and the last wait count too.
  const turn = () => new Promise((ok) => setTimeout(ok, 30));
  await turn();
  const result = await run();
  await turn();
  delay.disable();
  return { result, ms: delay.max / 1e6 };
}

describe("the reader's worker", () => {
  // Started here, so that no test measures it.
  beforeAll(async () => {
    await readText("pronto");
  });

  it("reads a large page apart from the event loop", async () => {
    const { result, ms } = await held(() => readPage(visitor));
    expect(result.title).toBe("Registro degli atti");
    expect(result.links).toHaveLength(ENTRIES);
    expect(ms).toBeLessThan(600);
  });

  it("has a time limit, and reads the next text after it", async () => {
    const slow = refusal(readPage({ ...visitor, timeoutMs: 100 }));
    const next = readText("dopo");
    const err = await slow;
    expect(err).toBeInstanceOf(DocumentReadError);
    expect(err).toMatchObject({ message: "the file took too long to read", retryable: false });
    expect((await next).text).toBe("dopo");
  });

  it("stops when the reading is cancelled, and reads the next text", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    // One is being read, the other waits.
    const both = await Promise.all([1, 2].map(() => refusal(readPage(visitor, stop.signal))));
    for (const err of [...both, await refusal(readPage(visitor, stop.signal))]) expect(String(err)).toContain("cancelled");
    expect((await readText("dopo")).text).toBe("dopo");
  });

  it("reads visitors' files apart from the pages of a website", async () => {
    const order: string[] = [];
    await Promise.all([readPage(KNOWLEDGE_LIMITS).then(() => order.push("page")), readText("nota").then(() => order.push("note"))]);
    expect(order).toEqual(["note", "page"]);
  });

  it("has places for 32 visitors' texts waiting, and says when they are taken", async () => {
    const stop = new AbortController();
    const reading = refusal(readPage(visitor, stop.signal));
    const waiting = Array.from({ length: 32 }, () => refusal(extractDocument(Buffer.from("nota"), { contentType: "text/plain", name: "nota.txt", limits: visitor, signal: stop.signal })));
    expect(await refusal(readText("un'altra"))).toMatchObject({ message: expect.stringContaining("busy"), retryable: true });
    expect((await readText("sito", KNOWLEDGE_LIMITS)).text).toBe("sito");
    stop.abort();
    for (const err of await Promise.all([reading, ...waiting])) expect(String(err)).toContain("cancelled");
    expect((await readText("dopo")).text).toBe("dopo");
  });

  it("says the server is busy when no thread starts, and reads the next text", async () => {
    // No reader is running any more: a new one must start.
    expect(await refusal(readPage({ ...visitor, timeoutMs: 1 }))).toBeInstanceOf(DocumentReadError);
    const pdf = () => extractDocument(readFileSync(new URL("./fixtures/returns.pdf", import.meta.url)), { contentType: "application/pdf", name: "resi.pdf", limits: visitor });
    await withoutThreads(async () => {
      for (const read of [() => readText("nota"), pdf]) expect(await refusal(read())).toMatchObject({ message: expect.stringContaining("busy"), retryable: true });
    });
    expect((await readText("dopo")).text).toBe("dopo");
    expect((await pdf()).text).not.toBe("");
  });

  it("does not say busy of a file whose reader ends with no answer: it would each time", async () => {
    const pdf = () => extractDocument(readFileSync(new URL("./fixtures/returns.pdf", import.meta.url)), { contentType: "application/pdf", name: "resi.pdf", limits: visitor });
    await withMuteReaders(async () => expect(await refusal(pdf())).toMatchObject({ message: "the reader stopped (exit 0)", retryable: false }));
    expect((await pdf()).text).not.toBe("");
  });

  it("gives back what the readers give, and leaves the caller's bytes as they were", async () => {
    const bytes = Buffer.from("\uFEFF# Orari\u0000\n\nAperto.");
    const doc = await extractDocument(bytes, { contentType: "text/markdown", name: "orari.md" });
    expect(doc).toMatchObject({ title: "Orari", text: "# Orari\n\nAperto." });
    expect(bytes.toString()).toBe("\uFEFF# Orari\u0000\n\nAperto.");
    expect(await readLlmsTxt("- [Guida](/guida.md)", "https://example.org/llms.txt")).toEqual(["https://example.org/guida.md"]);
    // An error of a reader is this text's own.
    await expect(readInWorker({ kind: "links", text: null as unknown as string, baseUrl: "" }, KNOWLEDGE_LIMITS)).rejects.toMatchObject({ badFile: true });
    expect((await readText("dopo", KNOWLEDGE_LIMITS)).text).toBe("dopo");
  });
});

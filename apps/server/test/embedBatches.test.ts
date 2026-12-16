/**
 * Many texts embedded together (prepareDocuments, 1.0.52): each vector goes to the text it was made from, a request
 * refused for a while is tried again, and one that still fails costs only its own texts' vectors.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { prepareDocuments } from "../src/knowledge/ingest.js";
import { createLogger } from "../src/lib/log.js";
import { OpenAICompatibleEmbeddings, vectorsByIndex } from "../src/models/openaiCompatible.js";

const log = createLogger("silent");
/** A vector that names its text, so a vector given to another text shows. */
const own = (t: string) => {
  let h = 7;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) % 1_000_003;
  return [h, t.length];
};
const answers = (n: number) => Array.from({ length: n }, (_, i) => ({ externalId: "answer", title: `Question ${i}?`, url: null, content: `Answer ${i}.` }));
/** What each chunk's vector was made from, and whether it is that text's vector. */
const wrongVectors = (docs: ReturnType<typeof answers>, out: Awaited<ReturnType<typeof prepareDocuments>>) =>
  out.flatMap((d, i) => d.chunks.filter((c, k) => d.vectors?.[k] && JSON.stringify(d.vectors[k]) !== JSON.stringify(own(`${c.heading ?? docs[i]!.title}\n${c.content}`))));

let server: Server | null = null;
afterEach(() => void server?.close());

/** An OpenAI-compatible embeddings server on localhost; `answer` gets each request's texts and its number (from 1). */
async function embeddingsServer(answer: (input: string[], n: number) => { status: number; data?: { index?: number; embedding: number[] }[] }) {
  let n = 0;
  server = createServer((rq, rs) => {
    let body = "";
    rq.on("data", (d) => (body += d));
    rq.on("end", () => {
      const r = answer((JSON.parse(body) as { input: string[] }).input, ++n);
      rs.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.data ? { data: r.data } : {}));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return {
    model: new OpenAICompatibleEmbeddings({ id: "e", model: "m", baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }),
    requests: () => n,
  };
}

describe("an embeddings answer", () => {
  it("puts each vector at the place its index names, and refuses another count or a bad index", () => {
    expect(vectorsByIndex([{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }], 2)).toEqual([[1], [2]]);
    // A server that gives no index: by position.
    expect(vectorsByIndex([{ embedding: [1] }, { embedding: [2] }], 2)).toEqual([[1], [2]]);
    expect(() => vectorsByIndex([{ index: 0, embedding: [1] }], 2)).toThrow(/1 usable vectors of 1 for 2 texts/);
    expect(() => vectorsByIndex([{ index: 0, embedding: [1] }, { index: 0, embedding: [2] }], 2)).toThrow(/for 2 texts/);
    expect(() => vectorsByIndex([{ index: 0, embedding: [1] }, { index: 2, embedding: [2] }], 2)).toThrow(/for 2 texts/);
    expect(() => vectorsByIndex(undefined, 1)).toThrow(/for 1 texts/);
  });
});

describe("an OpenAI-compatible embeddings model", () => {
  it("places each vector by its index, and fails a request answered with fewer vectors than texts", async () => {
    // Request 1 answered in reverse order; request 2 with one vector left out.
    const srv = await embeddingsServer((input, n) => {
      const data = input.map((t, index) => ({ index, embedding: own(t) }));
      return { status: 200, data: n === 1 ? data.reverse() : data.slice(1) };
    });
    expect(await srv.model.embed(["a", "b", "c"])).toEqual([own("a"), own("b"), own("c")]);
    await expect(srv.model.embed(["a", "b", "c"])).rejects.toThrow(/2 usable vectors of 2 for 3 texts/);
  });
});

describe("many documents embedded together", () => {
  it("gives each chunk the vector of its own text, in requests of the model's batch size", async () => {
    const sizes: number[] = [];
    const docs = answers(150);
    const out = await prepareDocuments({ log, embeddings: { id: "f", model: "m", batchSize: 64, embed: async (t: string[]) => (sizes.push(t.length), t.map(own)) } }, docs);
    expect(sizes).toEqual([64, 64, 22]);
    expect(out.every((d) => d.vectors?.length === d.chunks.length && d.vectors.every(Boolean))).toBe(true);
    expect(wrongVectors(docs, out)).toEqual([]);
  });

  it("leaves the texts of an answer that dropped one without vectors, and never gives one another text's vector", async () => {
    // A server that leaves out one text of its first request and numbers the rest from 0.
    const srv = await embeddingsServer((input, n) => ({ status: 200, data: (n === 1 ? input.filter((_, i) => i !== 10) : input).map((t, index) => ({ index, embedding: own(t) })) }));
    const docs = answers(90);
    const out = await prepareDocuments({ log, embeddings: srv.model, embedRetryMs: [] }, docs);
    expect(wrongVectors(docs, out)).toEqual([]);
    expect(out.map((d) => Boolean(d.vectors?.[0]))).toEqual([...Array(64).fill(false), ...Array(26).fill(true)]);
  });

  it("tries a request refused for a while again, and keeps the other requests' vectors when it keeps failing", async () => {
    // The 3rd request is refused (429) once, then answers.
    const once = await embeddingsServer((input, n) => (n === 3 ? { status: 429 } : { status: 200, data: input.map((t, index) => ({ index, embedding: own(t) })) }));
    const docs = answers(200);
    const out = await prepareDocuments({ log, embeddings: once.model, embedRetryMs: [1, 1, 1] }, docs);
    expect(once.requests()).toBe(5);
    expect(out.every((d) => d.vectors?.[0])).toBe(true);
    expect(wrongVectors(docs, out)).toEqual([]);
    server!.close();

    // The 3rd group of 64 texts is always refused: tried 4 times, then only its rows are without vectors.
    const always = await embeddingsServer((input) => (input[0]!.startsWith("Question 128?") ? { status: 503 } : { status: 200, data: input.map((t, index) => ({ index, embedding: own(t) })) }));
    const again = await prepareDocuments({ log, embeddings: always.model, embedRetryMs: [1, 1, 1] }, docs);
    expect(always.requests()).toBe(3 + 4);
    expect(again.map((d) => Boolean(d.vectors?.[0]))).toEqual([...Array(128).fill(true), ...Array(64).fill(false), ...Array(8).fill(true)]);
    expect(wrongVectors(docs, again)).toEqual([]);
  });

  it("does not try a request refused for good again", async () => {
    const srv = await embeddingsServer(() => ({ status: 400 }));
    const out = await prepareDocuments({ log, embeddings: srv.model, embedRetryMs: [1, 1, 1] }, answers(3));
    expect(srv.requests()).toBe(1);
    expect(out.map((d) => d.vectors)).toEqual([[undefined], [undefined], [undefined]]);
  });
});

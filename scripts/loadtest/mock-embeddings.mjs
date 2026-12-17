// Stand-in embeddings model for load and upgrade tests (see docs/operations.md, "Capacity"): an OpenAI-compatible
// /v1/embeddings with no network and no cost. Each word is hashed into one of DIM dimensions, so texts that share
// words are close and the same text always gets the same vector.
//   PORT=9913 DIM=64 node scripts/loadtest/mock-embeddings.mjs
// Then EMBEDDINGS_BASE_URL=http://127.0.0.1:9913/v1 EMBEDDINGS_MODEL=mock EMBEDDINGS_PRIVATE=true for the server.
import { createHash } from "node:crypto";
import http from "node:http";

const PORT = +(process.env.PORT ?? 9913);
const DIM = +(process.env.DIM ?? 64);

function embed(text) {
  const v = new Array(DIM).fill(0);
  // A constant part, so a text without words is not a zero vector (its cosine distance would be undefined).
  v[0] = 0.05;
  const words = String(text).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9]+/g) ?? [];
  for (const w of words) {
    const h = createHash("sha1").update(w).digest();
    v[h.readUInt16BE(0) % DIM] += h[2] & 1 ? 1 : -1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method !== "POST" || !req.url?.endsWith("/embeddings")) {
        res.writeHead(404, { "content-type": "application/json" });
        return res.end('{"error":{"message":"not found"}}');
      }
      let parsed;
      try {
        parsed = JSON.parse(body || "{}");
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        return res.end('{"error":{"message":"invalid JSON"}}');
      }
      const inputs = Array.isArray(parsed.input) ? parsed.input : [parsed.input ?? ""];
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          object: "list",
          model: parsed.model ?? "mock",
          data: inputs.map((t, index) => ({ object: "embedding", index, embedding: embed(t) })),
          usage: { prompt_tokens: 0, total_tokens: 0 },
        }),
      );
    });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`mock embeddings on 127.0.0.1:${PORT}, ${DIM} dimensions`));

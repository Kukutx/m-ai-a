/**
 * Request bodies of routes behind sign-in (the admin API, a visitor's attachments): nothing of a body is read before
 * the caller is signed in, and a signed-in upload of a large file still passes, with or without Content-Length.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { ATTACHMENT_FILE_MAX_BYTES, ATTACHMENT_MAX_BYTES, KNOWLEDGE_FILE_MAX_BYTES, KNOWLEDGE_UPLOAD_MAX_BYTES } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const MB = 1024 * 1024;
const ORIGIN = "https://www.comune.example.org";

/**
 * A body sent without a length (as chunked), made in 64 KiB parts only as they are read: `taken()` is how many bytes
 * the server has read of it.
 */
function countedBody(total: number, fill = 97) {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(ctrl) {
        if (sent >= total) return ctrl.close();
        const n = Math.min(64 * 1024, total - sent);
        sent += n;
        ctrl.enqueue(new Uint8Array(n).fill(fill));
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, taken: () => sent };
}

/** The bytes of `bytes`, sent without a length, in 64 KiB parts. */
function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (at >= bytes.length) return ctrl.close();
      ctrl.enqueue(bytes.slice(at, at + 64 * 1024));
      at += 64 * 1024;
    },
  });
}

describe.skipIf(!DB)("request bodies before and after sign-in (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let sourceId: string;
  let assistantId: string;
  let visitor: string;
  let conversationId: string;

  /** A request with a streamed body (no Content-Length unless given in `headers`). */
  const send = (method: string, path: string, body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
    app.request(path, { method, headers, body, duplex: "half" } as RequestInit);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune di esempio");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const auth = { authorization: `Bearer ${adminKey}`, "content-type": "application/json" };
    const src = await app.request("/v1/admin/sources", { method: "POST", headers: auth, body: JSON.stringify({ name: "Documenti", type: "manual" }) });
    expect(src.status).toBe(201);
    sourceId = ((await src.json()) as { id: string }).id;
    const a = await app.request("/v1/admin/assistants", { method: "POST", headers: auth, body: JSON.stringify({ name: "Sportello" }) });
    expect(a.status).toBe(201);
    assistantId = ((await a.json()) as { id: string }).id;
    const w = await app.request("/v1/admin/widgets", { method: "POST", headers: auth, body: JSON.stringify({ assistantId, name: "Portale", allowedOrigins: [ORIGIN], features: { attachments: true } }) });
    expect(w.status).toBe(201);
    const widgetId = ((await w.json()) as { widget: { id: string } }).widget.id;
    const visit = { origin: ORIGIN, "content-type": "application/json" };
    const ses = await app.request("/v1/sessions", { method: "POST", headers: visit, body: JSON.stringify({ widgetId, anonymousId: "body-limits-visitor-abcdefghij" }) });
    expect(ses.status).toBe(201);
    visitor = ((await ses.json()) as { token: string }).token;
    const conv = await app.request("/v1/conversations", { method: "POST", headers: { ...visit, authorization: `Bearer ${visitor}` }, body: "{}" });
    expect(conv.status).toBe(201);
    conversationId = ((await conv.json()) as { id: string }).id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it.each([
    ["a file upload without a key", "POST", "/v1/admin/sources/any/files", {}, 50 * MB],
    ["a file of verified answers without a key", "POST", "/v1/admin/sources/any/answers/import-file", {}, 4 * MB],
    ["an admin change with a key that is not valid", "PATCH", "/v1/admin/assistants/any", { authorization: "Bearer not-a-valid-key" }, 3 * MB],
    ["a visitor's attachment without a session", "POST", "/v1/conversations/any/attachments", {}, 8 * MB],
  ] as const)("refuses %s without reading its body sent without a length", async (_what, method, path, headers, size) => {
    const body = countedBody(size);
    const res = await send(method, path, body.stream, { ...headers });
    expect(res.status).toBe(401);
    // Less than a megabyte of it read (in fact none): before, the whole body was held in memory first.
    expect(body.taken()).toBeLessThan(MB);
    await body.stream.cancel().catch(() => {});
  });

  it("refuses from its header alone a body that declares more than its route takes, before sign-in", async () => {
    const body = countedBody(MB);
    const res = await send("POST", "/v1/admin/sources/any/files", body.stream, { "content-length": String(101 * MB) });
    expect(res.status).toBe(413);
    expect(body.taken()).toBe(0);
    await body.stream.cancel().catch(() => {});
  });

  it("takes the form around the 100 MB of files the consoles let choose", async () => {
    const body = countedBody(MB);
    const res = await send("POST", "/v1/admin/sources/any/files", body.stream, { "content-length": String(KNOWLEDGE_UPLOAD_MAX_BYTES + 10 * 1024) });
    // Not 413: only the key is missing.
    expect(res.status).toBe(401);
    await body.stream.cancel().catch(() => {});
  });

  it("still takes a signed-in upload of a large file, with or without Content-Length", async () => {
    // Larger than the admin API's 4 MB and than one file may be (20 MB): the body passes, and the file gets its own answer.
    const form = new FormData();
    form.append("file", new File([new Uint8Array(KNOWLEDGE_FILE_MAX_BYTES + MB).fill(120)], "grande.md", { type: "text/markdown" }));
    const encoded = new Response(form);
    const type = encoded.headers.get("content-type")!;
    const bytes = new Uint8Array(await encoded.arrayBuffer());
    const path = `/v1/admin/sources/${sourceId}/files`;
    const withLength = await send("POST", path, streamOf(bytes), { authorization: `Bearer ${adminKey}`, "content-type": type, "content-length": String(bytes.length) });
    const chunked = await send("POST", path, streamOf(bytes), { authorization: `Bearer ${adminKey}`, "content-type": type });
    for (const res of [withLength, chunked]) {
      expect(res.status).toBe(200);
      expect(((await res.json()) as { results: unknown[] }).results).toMatchObject([{ name: "grande.md", documentId: null, code: "file_too_large" }]);
    }
  });

  it("still bounds a signed-in visitor's attachment sent without a length, reading no more than its limit", async () => {
    const limit = Math.max(ATTACHMENT_MAX_BYTES, ATTACHMENT_FILE_MAX_BYTES);
    const body = countedBody(30 * MB, 120);
    const res = await send("POST", `/v1/conversations/${conversationId}/attachments?name=note.txt`, body.stream, { origin: ORIGIN, authorization: `Bearer ${visitor}`, "content-type": "text/plain" });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("file_too_large");
    expect(body.taken()).toBeLessThan(limit + MB);
    await body.stream.cancel().catch(() => {});
  });

  it("still bounds what a signed-in caller sends without a length, after sign-in", async () => {
    const body = countedBody(5 * MB, 32);
    const res = await send("PATCH", `/v1/admin/assistants/${assistantId}`, body.stream, { authorization: `Bearer ${adminKey}`, "content-type": "application/json" });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("request body too large");
    await body.stream.cancel().catch(() => {});
  });
});

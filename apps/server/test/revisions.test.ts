/**
 * Concurrent edits (1.0.52): every editable admin resource carries a `revision`, raised by each save. An edit that
 * sends the revision it read is refused with 409 `changed` when someone saved since, checked under the lock the save
 * holds, and nothing of it is saved; without one it saves as before. Needs TEST_DATABASE_URL (the schema is dropped and
 * recreated); skipped otherwise.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ActionInput, McpServerInput, PlaybookInput } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAction } from "../src/actions/actions.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ingestSource } from "../src/knowledge/ingest.js";
import { createLogger } from "../src/lib/log.js";
import { createMcpServer } from "../src/mcp/servers.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createPlaybook } from "../src/playbooks/playbooks.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
type Tx = import("postgres").TransactionSql<{}>;
type Body = Record<string, unknown> & { revision?: number };

class EchoModel implements ChatModel {
  readonly id = "echo";
  readonly provider = "test";
  readonly model = "echo";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    yield { type: "text", text: req.question };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** A local site for the syncs and MCP refreshes below, so nothing leaves the machine: one page and a stateless MCP server. */
function localSite() {
  return createServer((rq, rs) => {
    if (rq.method === "GET") {
      if (rq.url !== "/page") return rs.writeHead(404).end();
      return rs.writeHead(200, { "content-type": "text/html" }).end("<html><head><title>Opening hours</title></head><body><main><p>The office is open from 9 to 12.</p></main></body></html>");
    }
    let raw = "";
    rq.on("data", (c) => (raw += c));
    rq.on("end", () => {
      const m = JSON.parse(raw) as { id?: string; method: string };
      const reply = (result: unknown) => rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
      if (m.method === "server/discover") return reply({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "desk", version: "1" } } });
      if (m.method === "tools/list") return reply({ tools: [{ name: "lookup", description: "Find a case by its number.", inputSchema: { type: "object", properties: { id: { type: "string" } } } }] });
      rs.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id ?? null, error: { code: -32601, message: "Method not found" } }));
    });
  });
}

/**
 * One kind of editable resource: how to read it, save one field of it, and what a save by someone else does in the
 * database meanwhile (that field and the revision, as a save of this version does).
 */
interface Kind {
  name: string;
  /** Creates one and returns its id. */
  create(): Promise<string>;
  read(id: string): Promise<Record<string, unknown> & { revision: number }>;
  save(id: string, value: string, revision: number | undefined, as: string): Promise<Response>;
  /** The saved field's value in what read() returns. */
  field(r: Record<string, unknown>): unknown;
  /** Takes the lock the save waits for, in `tx`. */
  lock(tx: Tx, id: string): Promise<unknown>;
  /** The statement of the save that waits for that lock, as a LIKE pattern of its text. */
  waits: string;
  /** Someone else's save, in `tx` (which holds the lock): `value` and one revision more. */
  savedMeanwhile(tx: Tx, id: string, value: string): Promise<unknown>;
}

describe.skipIf(!DB)("revision check (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  /** Two people of the team, each with their own session. */
  const people: Record<string, string> = {};
  let assistantId: string;
  let answersSourceId: string;
  /** Names that must be unique get a number each. */
  let kindCount = 0;
  const site = localSite();
  let siteUrl: string;

  const request = (method: string, path: string, token: string, body?: unknown) =>
    app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200) => json(request(method, path, adminKey, body), status);
  const withRevision = (b: Body, revision: number | undefined): Body => (revision === undefined ? b : { ...b, revision });

  /** Runs `lock` in a transaction kept open until `finish(fn)`, which runs `fn` in it and commits. */
  function holding(lock: (tx: Tx) => Promise<unknown>) {
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let ready!: () => void;
    const locked = new Promise<void>((r) => (ready = r));
    let then: ((tx: Tx) => Promise<unknown>) | null = null;
    const done = sql.begin(async (tx) => {
      await lock(tx);
      ready();
      await released;
      if (then) await then(tx);
    });
    return {
      locked: Promise.race([locked, done]),
      done,
      finish: async (fn: (tx: Tx) => Promise<unknown>) => {
        then = fn;
        release();
        await done;
      },
    };
  }

  /** Until the save waits for a lock in the statement `waits` matches (the lock its write takes), not any other wait. */
  async function someoneWaits(waits: string, ms = 5000): Promise<void> {
    for (const until = Date.now() + ms; Date.now() < until; ) {
      const [r] = await sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND query LIKE ${waits}`;
      if (r!.n > 0) return;
      await new Promise((ok) => setTimeout(ok, 10));
    }
    throw new Error("the save never waited for the lock");
  }

  const rowLock = (table: string, mode: "FOR UPDATE" | "FOR NO KEY UPDATE") => (tx: Tx, id: string) =>
    tx`SELECT 1 FROM ${tx(table)} WHERE tenant_id = ${tenantId} AND id = ${id} ${tx.unsafe(mode)}`;
  /** The save's own locked read of the row. */
  const lockedRead = (table: string, mode: "FOR UPDATE" | "FOR NO KEY UPDATE") => `%FROM ${table} WHERE%${mode}%`;
  const savedBy = (table: string, column: string, counter = "revision") => (tx: Tx, id: string, value: string) =>
    tx`UPDATE ${tx(table)} SET ${tx(column)} = ${value}, ${tx(counter)} = ${tx(counter)} + 1 WHERE tenant_id = ${tenantId} AND id = ${id}`;

  const kinds: Kind[] = [
    {
      name: "widget",
      create: async () => (await admin("POST", "/widgets", { assistantId, name: "Shop", allowedOrigins: ["https://shop.example"] }, 201)).widget.id,
      read: (id) => admin("GET", `/widgets/${id}`),
      save: (id, v, rev, as) => request("PATCH", `/widgets/${id}`, as, withRevision({ name: v }, rev)),
      field: (r) => r.name,
      lock: rowLock("widgets", "FOR NO KEY UPDATE"),
      waits: lockedRead("widgets", "FOR NO KEY UPDATE"),
      savedMeanwhile: savedBy("widgets", "name"),
    },
    {
      name: "assistant",
      create: async () => (await admin("POST", "/assistants", { name: "Help", followUps: false, queryRewrite: false }, 201)).id,
      read: (id) => admin("GET", `/assistants/${id}`),
      save: (id, v, rev, as) => request("PATCH", `/assistants/${id}`, as, withRevision({ greeting: v }, rev)),
      field: (r) => r.greeting,
      lock: rowLock("assistants", "FOR NO KEY UPDATE"),
      waits: lockedRead("assistants", "FOR NO KEY UPDATE"),
      savedMeanwhile: savedBy("assistants", "greeting", "version"),
    },
    {
      name: "knowledge source",
      create: async () => (await admin("POST", "/sources", { name: "Pages", type: "manual" }, 201)).id,
      read: (id) => admin("GET", `/sources/${id}`),
      save: (id, v, rev, as) => request("PATCH", `/sources/${id}`, as, withRevision({ name: v }, rev)),
      field: (r) => r.name,
      lock: rowLock("knowledge_sources", "FOR UPDATE"),
      waits: lockedRead("knowledge_sources", "FOR UPDATE"),
      savedMeanwhile: savedBy("knowledge_sources", "name"),
    },
    {
      name: "verified answer",
      create: async () => (await admin("PUT", `/sources/${answersSourceId}/answers`, { question: "Opening hours?", answer: "From 9 to 12." })).id,
      read: async (id) => ((await admin("GET", `/sources/${answersSourceId}/answers`)) as { id: string; revision: number }[]).find((a) => a.id === id)!,
      save: (id, v, rev, as) => request("PUT", `/sources/${answersSourceId}/answers`, as, withRevision({ id, question: "Opening hours?", answer: v }, rev)),
      field: (r) => r.answer,
      // The answer's own lock, which saves and deletes of one answer take.
      lock: (tx, id) => tx`SELECT pg_advisory_xact_lock(hashtext(${`answer:${id}`}))`,
      waits: "%pg_advisory_xact_lock(hashtext(%",
      savedMeanwhile: savedBy("verified_answers", "answer"),
    },
    {
      name: "MCP server",
      create: async () => (await createMcpServer(sql, s.secretsKey, tenantId, McpServerInput.parse({ name: `tickets_${kindCount++}`, title: "Tickets", url: "https://mcp.example.com/mcp" }))).id,
      read: (id) => admin("GET", `/mcp-servers/${id}`),
      save: (id, v, rev, as) => request("PATCH", `/mcp-servers/${id}`, as, withRevision({ title: v }, rev)),
      field: (r) => r.title,
      lock: rowLock("mcp_servers", "FOR NO KEY UPDATE"),
      waits: lockedRead("mcp_servers", "FOR NO KEY UPDATE"),
      savedMeanwhile: savedBy("mcp_servers", "title"),
    },
    {
      name: "action",
      create: async () =>
        (await createAction(sql, s.secretsKey, tenantId, ActionInput.parse({ name: `order_status_${kindCount++}`, title: "Order status", description: "Looks up an order.", url: "https://shop.example.com/orders" }))).id,
      read: (id) => admin("GET", `/actions/${id}`),
      save: (id, v, rev, as) => request("PATCH", `/actions/${id}`, as, withRevision({ title: v }, rev)),
      field: (r) => r.title,
      lock: rowLock("actions", "FOR NO KEY UPDATE"),
      waits: lockedRead("actions", "FOR NO KEY UPDATE"),
      savedMeanwhile: savedBy("actions", "title"),
    },
    {
      name: "playbook",
      create: async () =>
        (await createPlaybook(sql, tenantId, PlaybookInput.parse({ name: `refunds-${kindCount++}`, title: "Refunds", description: "How to handle a refund request.", instructions: "Ask for the order." }))).id,
      read: (id) => admin("GET", `/playbooks/${id}`),
      save: (id, v, rev, as) => request("PATCH", `/playbooks/${id}`, as, withRevision({ title: v }, rev)),
      field: (r) => r.title,
      lock: rowLock("playbooks", "FOR NO KEY UPDATE"),
      waits: lockedRead("playbooks", "FOR NO KEY UPDATE"),
      savedMeanwhile: savedBy("playbooks", "title"),
    },
    {
      name: "quick reply",
      create: async () => (await admin("POST", "/saved-replies", { title: "Checking", body: "One moment, I am checking.", personal: false }, 201)).id,
      read: async (id) => ((await admin("GET", "/saved-replies")) as { id: string; revision: number }[]).find((r) => r.id === id)!,
      save: (id, v, rev, as) => request("PATCH", `/saved-replies/${id}`, as, withRevision({ body: v }, rev)),
      field: (r) => r.body,
      lock: rowLock("saved_replies", "FOR UPDATE"),
      waits: lockedRead("saved_replies", "FOR UPDATE"),
      savedMeanwhile: savedBy("saved_replies", "body"),
    },
  ];

  beforeAll(async () => {
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
      DATABASE_URL: DB,
      LOG_LEVEL: "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      // The local site only.
      INGEST_ALLOW_PRIVATE_NETWORKS: "true",
      OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true",
    });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new EchoModel(), ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Revisions");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ops-key", k.hash, k.prefix);
    adminKey = k.key;
    for (const name of ["ada", "bea"]) {
      const user = await createUser(sql, tenantId, { email: `${name}@revisions.example`, name, role: "admin" });
      people[name] = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    }
    assistantId = (await admin("POST", "/assistants", { name: "Main", followUps: false, queryRewrite: false }, 201)).id;
    answersSourceId = (await admin("POST", "/sources", { name: "Answers", type: "answers" }, 201)).id;
  });

  afterAll(async () => {
    site.close();
    if (!sql) return;
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  describe.each(kinds.map((k) => [k.name, k] as const))("%s", (_name, kind) => {
    it("two people read it and both save: the second is refused with the current revision, and the first's change stays", async () => {
      const id = await kind.create();
      const [seenByAda, seenByBea] = await Promise.all([kind.read(id), kind.read(id)]);
      expect(seenByBea.revision).toBe(seenByAda.revision);
      const r = seenByAda.revision;
      const saved = await json(kind.save(id, "Ada's text", r, people.ada!), 200);
      expect(saved.revision).toBe(r + 1);
      expect(kind.field(saved)).toBe("Ada's text");
      const refused = await json(kind.save(id, "Bea's text", seenByBea.revision, people.bea!), 409);
      expect(refused.error).toMatchObject({ code: "conflict", details: { reason: "changed", revision: r + 1 } });
      const now = await kind.read(id);
      expect(kind.field(now)).toBe("Ada's text");
      expect(now.revision).toBe(r + 1);
      // Read again, the second saves.
      expect(kind.field(await json(kind.save(id, "Bea's text", now.revision, people.bea!), 200))).toBe("Bea's text");
    });

    it("is checked under the lock the save takes: a save that lands while it waits is not written over", async () => {
      const id = await kind.create();
      const r = (await kind.read(id)).revision;
      const other = holding((tx) => kind.lock(tx, id));
      await other.locked;
      let save: Promise<Response> | undefined;
      try {
        save = kind.save(id, "Late text", r, people.ada!);
        await someoneWaits(kind.waits);
        await other.finish((tx) => kind.savedMeanwhile(tx, id, "Saved meanwhile"));
      } finally {
        await other.finish(async () => {}).catch(() => {});
      }
      const refused = await json(save!, 409);
      expect(refused.error.details).toEqual({ reason: "changed", revision: r + 1 });
      const now = await kind.read(id);
      expect(kind.field(now)).toBe("Saved meanwhile");
      expect(now.revision).toBe(r + 1);
    });

    it("saves as before without a revision, and answers with the new one", async () => {
      const id = await kind.create();
      const r = (await kind.read(id)).revision;
      const first = await json(kind.save(id, "Without a revision", undefined, adminKey), 200);
      expect(first.revision).toBe(r + 1);
      // Also over a save it did not see: no revision, no check.
      const second = await json(kind.save(id, "Again without", undefined, people.bea!), 200);
      expect(second.revision).toBe(r + 2);
      expect(kind.field(await kind.read(id))).toBe("Again without");
    });
  });

  describe("widget", () => {
    it("pausing, resuming and a new identity secret do not raise it", async () => {
      const id = await kinds[0]!.create();
      const r = (await kinds[0]!.read(id)).revision;
      await admin("POST", `/widgets/${id}/pause`, { mode: "hide" });
      await admin("POST", `/widgets/${id}/resume`);
      await admin("POST", `/widgets/${id}/rotate-secret`);
      expect((await kinds[0]!.read(id)).revision).toBe(r);
      await json(kinds[0]!.save(id, "Saved after the pause", r, people.ada!), 200);
    });
  });

  describe("verified answer", () => {
    it("a save that changes nothing keeps the revision, as it keeps the date", async () => {
      const a = await admin("PUT", `/sources/${answersSourceId}/answers`, { question: "Parking?", answer: "Behind the town hall." });
      const same = await admin("PUT", `/sources/${answersSourceId}/answers`, { id: a.id, question: "Parking?", answer: "Behind the town hall.", revision: a.revision });
      expect(same.revision).toBe(a.revision);
      expect(same.updatedAt).toBe(a.updatedAt);
      const changed = await admin("PUT", `/sources/${answersSourceId}/answers`, { id: a.id, question: "Parking?", answer: "In the square.", revision: a.revision });
      expect(changed.revision).toBe(a.revision + 1);
    });

    it("an import that replaces an answer raises it, so a form open meanwhile is refused", async () => {
      const a = await admin("PUT", `/sources/${answersSourceId}/answers`, { question: "Library hours?", answer: "From 9." });
      await admin("POST", `/sources/${answersSourceId}/answers/import`, { items: [{ question: "Library hours?", answer: "From 10." }] });
      const refused = await admin("PUT", `/sources/${answersSourceId}/answers`, { id: a.id, question: "Library hours?", answer: "From 8.", revision: a.revision }, 409);
      expect(refused.error.details).toEqual({ reason: "changed", revision: a.revision + 1 });
    });

    it("a revision sent with a new answer is not read", async () => {
      const a = await admin("PUT", `/sources/${answersSourceId}/answers`, { question: "Taxes?", answer: "At the desk.", revision: 7 });
      expect(a.revision).toBe(0);
    });

    it("a change of the visitor's-words mark alone raises it, and keeps the date", async () => {
      const a = await admin("PUT", `/sources/${answersSourceId}/answers`, { question: "Waste collection?", answer: "On Mondays." });
      expect(a.questionFromVisitor).toBe(false);
      const marked = await admin("PUT", `/sources/${answersSourceId}/answers`, { id: a.id, question: "Waste collection?", answer: "On Mondays.", questionFromVisitor: true, revision: a.revision });
      expect(marked).toMatchObject({ questionFromVisitor: true, revision: a.revision + 1, updatedAt: a.updatedAt });
      // A form opened before the mark is refused.
      await admin("PUT", `/sources/${answersSourceId}/answers`, { id: a.id, question: "Waste collection?", answer: "On Tuesdays.", revision: a.revision }, 409);
    });
  });

  describe("knowledge source", () => {
    it("a sync and its result do not raise it", async () => {
      const id = (await admin("POST", "/sources", { name: "Office page", type: "url", url: `${siteUrl}/page` }, 201)).id as string;
      const r = (await kinds[2]!.read(id)).revision;
      await ingestSource(s.ingest, tenantId, id);
      expect((await kinds[2]!.read(id)).status).toBe("succeeded");
      await admin("POST", `/sources/${id}/sync`, undefined, 202);
      await ingestSource(s.ingest, tenantId, id);
      expect((await kinds[2]!.read(id)).revision).toBe(r);
      await json(kinds[2]!.save(id, "Saved after the syncs", r, people.ada!), 200);
    });
  });

  describe("MCP server", () => {
    it("refreshing its tools and approving them do not raise it", async () => {
      const id = (await admin("POST", "/mcp-servers", { name: `desk_${kindCount++}`, title: "Desk", url: `${siteUrl}/mcp`, confirm: true }, 201)).id as string;
      const r = (await kinds[4]!.read(id)).revision;
      await admin("POST", `/mcp-servers/${id}/refresh`);
      const lookup = (await admin("GET", `/mcp-servers/${id}/tools`)).tools.find((t: { name: string }) => t.name === "lookup");
      await json(request("POST", `/mcp-servers/${id}/approve`, people.ada!, { tools: [{ name: "lookup", digest: lookup.current.digest }] }), 200);
      const now = await kinds[4]!.read(id);
      expect(now.pendingTools).toBe(0);
      expect(now.revision).toBe(r);
      await json(kinds[4]!.save(id, "Saved after the approval", r, people.ada!), 200);
    });
  });

  describe("quick reply", () => {
    it("putting quick replies in order does not raise theirs", async () => {
      const [a, b] = [await kinds[7]!.create(), await kinds[7]!.create()];
      const before = { a: (await kinds[7]!.read(a)).revision, b: (await kinds[7]!.read(b)).revision };
      const listed = ((await admin("PUT", "/saved-replies/order", { ids: [b, a] })) as { id: string }[]).map((x) => x.id);
      expect(listed.slice(0, 2)).toEqual([b, a]);
      expect({ a: (await kinds[7]!.read(a)).revision, b: (await kinds[7]!.read(b)).revision }).toEqual(before);
    });
  });

  describe("assistant", () => {
    const linked = async () => {
      const source = (await admin("POST", "/sources", { name: "Linked", type: "manual" }, 201)).id as string;
      const action = (await createAction(sql, s.secretsKey, tenantId, ActionInput.parse({ name: `linked_${kindCount++}`, title: "Linked", description: "A linked action.", url: "https://shop.example.com/x" }))).id;
      return { source, action };
    };

    it("its revision is its version", async () => {
      const a = await admin("GET", `/assistants/${assistantId}`);
      expect(a.revision).toBe(a.version);
      const saved = await admin("PATCH", `/assistants/${assistantId}`, { name: "Main", revision: a.revision });
      expect(saved.version).toBe(a.version + 1);
      expect(saved.revision).toBe(saved.version);
      // Not kept as configuration in the version history (read from the table: the API's schema would drop it anyway).
      const [v] = await sql<{ config: Record<string, unknown> }[]>`SELECT config FROM assistant_versions WHERE assistant_id = ${assistantId} AND version = ${saved.version}`;
      expect(v!.config).toHaveProperty("name", "Main");
      expect(v!.config).not.toHaveProperty("revision");
    });

    it("an item deleted while the form was open: 409 with the revision, before the missing item", async () => {
      const { source } = await linked();
      const a = await admin("PATCH", `/assistants/${assistantId}`, { sourceIds: [source] });
      await admin("DELETE", `/sources/${source}`, undefined, 204);
      // Deleting it took it off the assistant, a new version: the form open before is refused as saved meanwhile.
      const refused = await admin("PATCH", `/assistants/${assistantId}`, { name: "Renamed", sourceIds: [source], revision: a.revision }, 409);
      expect(refused.error.details).toEqual({ reason: "changed", revision: a.revision + 1 });
      expect((await admin("GET", `/assistants/${assistantId}`)).name).toBe(a.name);
    });

    it("items that no longer exist are named on their lists' fields, with a reason", async () => {
      const { source, action } = await linked();
      await admin("DELETE", `/sources/${source}`, undefined, 204);
      await admin("DELETE", `/actions/${action}`, undefined, 204);
      const refused = await admin("PATCH", `/assistants/${assistantId}`, { sourceIds: [source], actionIds: [action], mcpServerIds: ["mcp_gone"], playbookIds: ["pbk_gone"] }, 400);
      expect(refused.error.details).toEqual([
        { path: "sourceIds", message: "no such knowledge source", code: "custom", reason: "unknown_source", missing: [source] },
        { path: "actionIds", message: "no such action", code: "custom", reason: "unknown_action", missing: [action] },
        { path: "mcpServerIds", message: "no such MCP server", code: "custom", reason: "unknown_mcp_server", missing: ["mcp_gone"] },
        { path: "playbookIds", message: "no such playbook", code: "custom", reason: "unknown_playbook", missing: ["pbk_gone"] },
      ]);
    });

    it("a list left out is kept as saved: an item someone attached meanwhile stays", async () => {
      const { source } = await linked();
      const a = await admin("GET", `/assistants/${assistantId}`);
      await json(request("POST", `/assistants/${assistantId}/sources`, people.bea!, { sourceId: source }), 200);
      const saved = await json(request("PATCH", `/assistants/${assistantId}`, people.ada!, { name: "Main again" }), 200);
      expect(saved.sourceIds).toContain(source);
      // With the revision read before, the same save is refused instead.
      await json(request("PATCH", `/assistants/${assistantId}`, people.ada!, { name: "Main", revision: a.revision }), 409);
    });

    it("a list sent empty clears it: sent and empty is not left out", async () => {
      const { source, action } = await linked();
      const mcp = (await createMcpServer(sql, s.secretsKey, tenantId, McpServerInput.parse({ name: `cleared_${kindCount++}`, title: "Cleared", url: "https://mcp.example.com/mcp" }))).id;
      const playbook = (await createPlaybook(sql, tenantId, PlaybookInput.parse({ name: `cleared-${kindCount++}`, title: "Cleared", description: "A playbook to clear.", instructions: "Say so." }))).id;
      const id = (await admin("POST", "/assistants", { name: "Cleared", followUps: false, queryRewrite: false }, 201)).id;
      const lists = { sourceIds: [source], actionIds: [action], mcpServerIds: [mcp], playbookIds: [playbook] };
      const full = await admin("PATCH", `/assistants/${id}`, lists);
      expect(full).toMatchObject(lists);
      const empty = { sourceIds: [], actionIds: [], mcpServerIds: [], playbookIds: [] };
      expect(await admin("PATCH", `/assistants/${id}`, { ...empty, revision: full.revision })).toMatchObject(empty);
      expect(await admin("GET", `/assistants/${id}`)).toMatchObject(empty);
    });

    it("restoring a version checks the revision too", async () => {
      const a = await admin("PATCH", `/assistants/${assistantId}`, { greeting: "Hello" });
      await admin("PATCH", `/assistants/${assistantId}`, { greeting: "Good morning" });
      const refused = await admin("POST", `/assistants/${assistantId}/versions/${a.version}/restore`, { revision: a.revision }, 409);
      expect(refused.error.details).toEqual({ reason: "changed", revision: a.revision + 1 });
      const restored = await admin("POST", `/assistants/${assistantId}/versions/${a.version}/restore`, { revision: a.revision + 1 });
      expect(restored).toMatchObject({ greeting: "Hello", revision: a.revision + 2 });
    });
  });

  it("refuses a revision that is not a whole number from 0, and one ahead of the stored one", async () => {
    const id = await kinds[0]!.create();
    for (const revision of [-1, 1.5, "3", 2_147_483_648]) {
      const res = await json(request("PATCH", `/widgets/${id}`, adminKey, { name: "x", revision }), 400);
      expect(res.error.code).toBe("bad_request");
    }
    // Any revision but the stored one is refused, also a newer one: it was never read from this server.
    const r = (await kinds[0]!.read(id)).revision;
    const ahead = await json(kinds[0]!.save(id, "From nowhere", r + 1, people.ada!), 409);
    expect(ahead.error.details).toEqual({ reason: "changed", revision: r });
    expect((await kinds[0]!.read(id)).revision).toBe(r);
  });
});

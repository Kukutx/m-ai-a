/**
 * The conversations export (1.0.59) is made as the client reads it: for a slow client the server holds the ids and one
 * batch of conversations, not the whole file; one that leaves ends it, and no database connection waits for either. Its
 * file is named after the organization's day.
 * Set TEST_DATABASE_URL (the schema is dropped and recreated) for the route. Skipped otherwise.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { createLogger } from "../src/lib/log.js";
import { pulledStream } from "../src/lib/pulledStream.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const later = (ms = 50) => new Promise((ok) => setTimeout(ok, ms));

describe("a body made as it is read", () => {
  /** Pieces 1 to 5, what was made of them, and whether the work ended. */
  const source = (failAt = 0) => {
    const seen = { made: 0, ended: false };
    async function* pieces(): AsyncGenerator<string, void, void> {
      try {
        for (let n = 1; n <= 5; n++) {
          if (n === failAt) throw new Error("the database went away");
          seen.made = n;
          yield `${n}`;
        }
      } finally {
        seen.ended = true;
      }
    }
    return { seen, pieces: pieces() };
  };
  const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

  it("makes the next piece only once the one before was taken", async () => {
    const { seen, pieces } = source();
    const reader = pulledStream(pieces, () => {}).getReader();
    await later();
    expect(seen.made).toBe(1);
    expect(text((await reader.read()).value)).toBe("1");
    await later();
    expect(seen.made).toBe(2);
    let rest = "";
    for (let r = await reader.read(); !r.done; r = await reader.read()) rest += text(r.value);
    expect(rest).toBe("2345");
    expect(seen.ended).toBe(true);
  });

  it("ends the work when the client leaves, which is no failure", async () => {
    const { seen, pieces } = source();
    const failed = vi.fn();
    const reader = pulledStream(pieces, failed).getReader();
    await reader.read();
    await reader.cancel();
    await later();
    expect(seen).toEqual({ made: expect.any(Number), ended: true });
    expect(seen.made).toBeLessThanOrEqual(2);
    expect(failed).not.toHaveBeenCalled();
  });

  it("breaks the body off on an error, and tells it", async () => {
    const failed = vi.fn();
    const reader = pulledStream(source(2).pieces, failed).getReader();
    // The piece before it may go with the error: what counts is that the body does not end as if it were whole.
    await expect((async () => { while (!(await reader.read()).done); })()).rejects.toThrow("the database went away");
    expect(failed).toHaveBeenCalledTimes(1);
  });
});

const DB = process.env.TEST_DATABASE_URL;
const COUNT = 160;

describe.skipIf(!DB)("the conversations export (postgres)", () => {
  let sql: Sql;
  let app: ReturnType<typeof createApp>;
  let server: ServerType;
  let tenantId: string;
  let adminKey: string;
  let place: { tenant_id: string; assistant_id: string; widget_id: string };
  const log = createLogger("silent");
  const errors = vi.spyOn(log, "error");

  const id = (n: number) => `conv_${String(n).padStart(3, "0")}`;
  const fill = async (size: number) => {
    await sql`DELETE FROM conversations`;
    // conv_001 is the latest; one long message each.
    await sql`
      INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, updated_at)
      SELECT 'conv_' || lpad(n::text, 3, '0'), ${tenantId}, ${place.assistant_id}, ${place.widget_id}, 'anon:' || n, 'anonymous', now() - n * interval '1 minute' FROM generate_series(1, ${COUNT}::int) n`;
    await sql`
      INSERT INTO messages (id, tenant_id, conversation_id, role, content, status)
      SELECT 'msg_' || lpad(n::text, 3, '0'), ${tenantId}, 'conv_' || lpad(n::text, 3, '0'), 'user', repeat('x', ${size}::int), 'complete' FROM generate_series(1, ${COUNT}::int) n`;
  };
  const exported = (query = "") => app.request(`/v1/admin/conversations/export?days=30${query}`, { headers: { authorization: `Bearer ${adminKey}` } });
  const idsOf = (ndjson: string) => ndjson.trim().split("\n").map((l) => (JSON.parse(l) as { id: string }).id);
  const all = Array.from({ length: COUNT }, (_, i) => id(i + 1));

  beforeAll(async () => {
    sql = createSql(DB!, 4);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    app = createApp(createServices(cfg, { sql, log, models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) }));
    tenantId = await createTenant(sql, "Organization");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "setup", k.hash, k.prefix);
    adminKey = k.key;
    const post = async (path: string, body: unknown) => (await app.request(`/v1/admin${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${adminKey}` }, body: JSON.stringify(body) })).json();
    const assistant = (await post("/assistants", { name: "Help" })) as { id: string };
    const site = (await post("/widgets", { assistantId: assistant.id, name: "Site", allowedOrigins: ["https://site.example"] })) as { widget: { id: string } };
    place = { tenant_id: tenantId, assistant_id: assistant.id, widget_id: site.widget.id };
    server = await new Promise<ServerType>((ok) => {
      const up = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => ok(up));
    });
  });
  beforeEach(() => errors.mockClear());
  afterEach(async () => {
    await sql`UPDATE tenants SET operator_hours = NULL WHERE id = ${tenantId}`;
  });
  afterAll(async () => {
    (server as http.Server | undefined)?.closeAllConnections();
    await new Promise((ok) => (server ? server.close(ok) : ok(null)));
    await sql?.end({ timeout: 5 });
  });

  it("gives every conversation once, latest first, with its messages, in both formats", async () => {
    await fill(10);
    const lines = (await (await exported()).text()).trim().split("\n").map((l) => JSON.parse(l) as { id: string; messages: { id: string }[] });
    expect(lines.map((l) => l.id)).toEqual(all);
    expect(lines.map((l) => l.messages.map((m) => m.id))).toEqual(all.map((x) => [x.replace("conv", "msg")]));
    const csv = (await (await exported("&format=csv")).text()).trim().split("\r\n");
    expect(csv).toHaveLength(COUNT + 1);
    expect(errors).not.toHaveBeenCalled();
  });

  it("reads on as the client does: one erased meanwhile does not go out, one that changed is there once", async () => {
    await fill(10);
    const reader = (await exported()).body!.getReader();
    let text = new TextDecoder().decode((await reader.read()).value);
    await later(300);
    // Nothing waits in a transaction for the client to read on.
    const [{ held }] = await sql<[{ held: number }]>`SELECT count(*)::int AS held FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'`;
    expect(held).toBe(0);
    await sql`DELETE FROM conversations WHERE id = ${id(COUNT)}`;
    await sql`UPDATE conversations SET updated_at = now() WHERE id = ${id(COUNT - 1)}`;
    for (let r = await reader.read(); !r.done; r = await reader.read()) text += new TextDecoder().decode(r.value);
    expect(idsOf(text)).toEqual(all.slice(0, -1));
  });

  /** The export over HTTP: its response once the first bytes came, then not read any more. */
  const slow = () =>
    new Promise<{ res: http.IncomingMessage; first: Buffer }>((ok, no) => {
      http
        .get({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, path: "/v1/admin/conversations/export?days=30", headers: { authorization: `Bearer ${adminKey}` } }, (res) => {
          res.once("data", (first: Buffer) => {
            res.pause();
            ok({ res, first });
          });
        })
        .on("error", no);
    });

  it("waits for a client that reads slowly", async () => {
    // Far more than the sockets hold.
    await fill(400_000);
    const { res, first } = await slow();
    await later(1000);
    await sql`DELETE FROM conversations WHERE id = ${id(COUNT)}`;
    const parts = [first];
    res.on("data", (b: Buffer) => parts.push(b));
    res.resume();
    await new Promise((ok, no) => res.on("end", ok).on("error", no));
    expect(idsOf(Buffer.concat(parts).toString("utf8"))).toEqual(all.slice(0, -1));
  }, 60_000);

  it("stops for a client that leaves, with no error, and goes on serving", async () => {
    await fill(400_000);
    const { res } = await slow();
    res.on("error", () => {});
    res.destroy();
    await later(500);
    expect(errors).not.toHaveBeenCalled();
    expect((await exported("&subjectId=anon:1")).status).toBe(200);
  }, 60_000);

  it("names the file after the day where the organization is", async () => {
    await fill(1);
    // Two zones 25 hours apart: at any moment the day of at least one is not the UTC day.
    for (const [zone, hours] of [["Pacific/Kiritimati", 14], ["Pacific/Pago_Pago", -11]] as const) {
      await sql`UPDATE tenants SET operator_hours = ${sql.json({ timeZone: zone })} WHERE id = ${tenantId}`;
      const res = await exported("&format=csv");
      await res.body!.cancel();
      expect(res.headers.get("content-disposition")).toBe(`attachment; filename="conversations-${new Date(Date.now() + hours * 3_600_000).toISOString().slice(0, 10)}.csv"`);
    }
  });
});

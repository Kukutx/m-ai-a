/**
 * «Load more» goes on from where the page ended (1.0.59) also when its last row was deleted or changed meanwhile: the
 * console's conversations in both orders, a visitor's own, a conversation's messages. An id alone, the cursor given
 * before, still pages. Set TEST_DATABASE_URL (the schema is dropped and recreated). Skipped otherwise.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://site.example";
type Page = { items: { id: string }[]; nextCursor: string | null };

describe.skipIf(!DB)("the next page after its last row is gone (postgres)", () => {
  let sql: Sql;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  let visitor: string;
  let place: { tenant_id: string; assistant_id: string; widget_id: string; subject_id: string; subject_kind: string };

  const get = async (path: string, token: string): Promise<Page> => {
    const r = await app.request(path, { headers: { origin: ORIGIN, authorization: `Bearer ${token}` } });
    const text = await r.text();
    expect(r.status, text).toBe(200);
    return JSON.parse(text) as Page;
  };
  const admin = (path: string) => get(`/v1/admin${path}`, adminKey);
  const mine = (path: string) => get(`/v1${path}`, visitor);
  const ids = (p: Page) => p.items.map((i) => i.id);
  const after = (path: string, cursor: string) => `${path}${path.includes("?") ? "&" : "?"}cursor=${cursor}`;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    app = createApp(createServices(cfg, { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) }));
    tenantId = await createTenant(sql, "Organization");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "setup", k.hash, k.prefix);
    adminKey = k.key;
    const post = async (path: string, body: unknown, token?: string) => {
      const r = await app.request(path, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
      const text = await r.text();
      expect(r.status, text).toBe(201);
      return JSON.parse(text);
    };
    const assistant = (await post("/v1/admin/assistants", { name: "Help" }, adminKey)).id;
    const widget = (await post("/v1/admin/widgets", { assistantId: assistant, name: "Site", allowedOrigins: [ORIGIN] }, adminKey)).widget.id;
    visitor = (await post("/v1/sessions", { widgetId: widget, anonymousId: "page-after-delete-abcdefghijkl" })).token;
    const own = (await post("/v1/conversations", {}, visitor)).id;
    [place] = (await sql`SELECT tenant_id, assistant_id, widget_id, subject_id, subject_kind FROM conversations WHERE id = ${own}`) as unknown as [typeof place];
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  /** Five conversations of the visitor: c5 the latest, all within one millisecond (told apart by microseconds only), waiting from c5 (longest) to c1. */
  const at = (n: number) => `2026-12-20 10:00:00.00010${n}+00`;
  beforeEach(async () => {
    await sql`DELETE FROM conversations`;
    for (let n = 1; n <= 5; n++) {
      // The ids go the other way, so an order by id alone, or by milliseconds, would show.
      await sql`INSERT INTO conversations ${sql({ id: `conv_${9 - n}`, ...place })}`;
      await sql`UPDATE conversations SET updated_at = ${at(n)}::text::timestamptz, handoff_at = ${at(9 - n)}::text::timestamptz WHERE id = ${`conv_${9 - n}`}`;
    }
  });
  const c = (n: number) => `conv_${9 - n}`;

  const lists = [
    { name: "the console's conversations", path: "/conversations?limit=2", read: admin, order: [5, 4, 3, 2, 1] },
    { name: "the longest waiting", path: "/conversations?handoff=waiting&sort=waiting_oldest&limit=2", read: admin, order: [5, 4, 3, 2, 1] },
    { name: "a visitor's own", path: "/conversations?limit=2", read: mine, order: [5, 4, 3, 2, 1] },
  ];
  for (const { name, path, read, order } of lists) {
    it(`${name}: every page, with the last row of each deleted before the next is asked for`, async () => {
      const want = order.map(c);
      const first = await read(path);
      expect(ids(first)).toEqual(want.slice(0, 2));
      await sql`DELETE FROM conversations WHERE id = ${want[1]!}`;
      const second = await read(after(path, first.nextCursor!));
      expect(ids(second)).toEqual(want.slice(2, 4));
      await sql`DELETE FROM conversations WHERE id = ${want[3]!}`;
      const third = await read(after(path, second.nextCursor!));
      expect(ids(third)).toEqual(want.slice(4));
      expect(third.nextCursor).toBeNull();
    });

    it(`${name}: an id as cursor, as given before 1.0.59, still pages`, async () => {
      expect(ids(await read(after(path, c(order[1]!))))).toEqual([c(order[2]!), c(order[3]!)]);
    });
  }

  it("does not start over when the last row of the page had something new meanwhile", async () => {
    const first = await admin("/conversations?limit=2");
    await sql`UPDATE conversations SET updated_at = now() WHERE id = ${c(4)}`;
    expect(ids(await admin(`/conversations?limit=2&cursor=${first.nextCursor}`))).toEqual([c(3), c(2)]);
  });

  it("a cursor of another organization's list shows only the caller's own rows", async () => {
    // The cursor names a time and an id, nothing of whose they are: the rows it leads to are the caller's.
    const elsewhere = `${Date.parse("2026-12-21T00:00:00Z") * 1000}.conv_of_someone_else`;
    expect(ids(await mine(`/conversations?limit=10&cursor=${elsewhere}`))).toEqual([5, 4, 3, 2, 1].map(c));
  });

  it("a source's documents of one title come once each, also when some were read again from the source meanwhile", async () => {
    const source = "src_same_title";
    await sql`INSERT INTO knowledge_sources (id, tenant_id, name, type) VALUES (${source}, ${tenantId}, 'Same title', 'manual')`;
    // Written in another order than their ids', with the table's statistics as a server at work has them.
    for (let n = 9; n >= 1; n--) {
      await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, content_hash) VALUES (${`doc_${n}`}, ${tenantId}, ${source}, ${`${9 - n}`}, 'Notice', 'x')`;
    }
    await sql`ANALYZE documents`;
    const read = async (offset: number) => {
      const r = await app.request(`/v1/admin/sources/${source}/documents?limit=3&offset=${offset}`, { headers: { authorization: `Bearer ${adminKey}` } });
      return ((await r.json()) as { id: string }[]).map((d) => d.id);
    };
    const first = await read(0);
    await sql`UPDATE documents SET updated_at = now() WHERE id IN ${sql(first)}`;
    const all = [...first, ...(await read(3)), ...(await read(6))];
    expect([...new Set(all)]).toHaveLength(9);
    expect(all).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `doc_${n}`));
  });

  it("a conversation's messages, for the visitor and in the console", async () => {
    for (const read of [mine, admin]) {
      await sql`DELETE FROM messages`;
      for (let n = 1; n <= 5; n++) {
        await sql`INSERT INTO messages ${sql({ id: `msg_${9 - n}`, tenant_id: tenantId, conversation_id: c(1), role: "user", content: `${n}`, status: "complete" })}`;
        await sql`UPDATE messages SET created_at = ${at(n)}::text::timestamptz WHERE id = ${`msg_${9 - n}`}`;
      }
      const path = `/conversations/${c(1)}/messages?limit=2`;
      const last = await read(path);
      expect(ids(last)).toEqual(["msg_5", "msg_4"]);
      await sql`DELETE FROM messages WHERE id = 'msg_5'`;
      const older = await read(`${path}&cursor=${last.nextCursor}`);
      expect(ids(older)).toEqual(["msg_7", "msg_6"]);
      expect(ids(await read(`${path}&cursor=${older.nextCursor}`))).toEqual(["msg_8"]);
      expect(ids(await read(`${path}&cursor=msg_6`))).toEqual(["msg_8", "msg_7"]);
    }
  });
});

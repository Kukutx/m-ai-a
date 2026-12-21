/**
 * What the conversation event streams send as ids (1.0.55, lib/streamIds.ts): the visitor's stream, a request's stream
 * in the console and the inbox's stream send positions and event ids of the organization, never the installation's
 * event numbers; they resume from a position they wrote (also before SECRET_KEY changed), refuse one of another
 * organization, and the visitor's stream still resumes from the number a widget before 1.0.55 kept, but only as one of
 * the conversation's own events written before this version first started.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { streamIds } from "../src/lib/streamIds.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";
const SECRET_KEY = "test-secret-key-0123456789abcdefghijkl";

describe("stream ids", () => {
  const ids = streamIds(SECRET_KEY);

  it("a position reads back only for its organization, and two of the same place look unrelated", () => {
    const a = ids.position("ten_a", 123456);
    expect(a).toMatch(/^p1[\w-]{48}$/);
    expect(ids.read("ten_a", a)).toBe(123456);
    expect(ids.read("ten_a", ids.position("ten_a", 0))).toBe(0);
    // Written anew each time: nothing tells whether the stream moved between two.
    expect(ids.position("ten_a", 123456)).not.toBe(a);
    expect(ids.read("ten_b", a)).toBeNull();
    expect(streamIds("another-secret-key-0123456789abcdefghij").read("ten_a", a)).toBeNull();
    // Changed anywhere, or not one at all.
    for (let i = 0; i < a.length; i += 7) {
      const changed = a.slice(0, i) + (a[i] === "A" ? "B" : "A") + a.slice(i + 1);
      expect(ids.read("ten_a", changed), changed).toBeNull();
    }
    for (const no of [undefined, null, "", "123456", "-1", a.slice(1), a.slice(2), `${a}A`, `p1${"x".repeat(48)}`, `p2${a.slice(2)}`]) expect(ids.read("ten_a", no)).toBeNull();
  });

  it("no position reads as a number on a server before 1.0.55, which takes Last-Event-ID as one", () => {
    for (let i = 0; i < 2000; i++) {
      const p = ids.position("ten_a", i);
      expect(Number.parseInt(p, 10), p).toBeNaN();
    }
  });

  it("reads positions written with a previous SECRET_KEY, and writes with the current one", () => {
    const before = streamIds("the-key-before-the-rotation-0123456789ab");
    const old = before.position("ten_a", 77);
    const rotated = streamIds(SECRET_KEY, ["the-key-before-the-rotation-0123456789ab"]);
    expect(rotated.read("ten_a", old)).toBe(77);
    expect(rotated.read("ten_b", old)).toBeNull();
    expect(ids.read("ten_a", old)).toBeNull();
    const fresh = rotated.position("ten_a", 78);
    expect(ids.read("ten_a", fresh)).toBe(78);
    expect(before.read("ten_a", fresh)).toBeNull();
    // Event ids stay on the current key: the same as without previous keys.
    expect(rotated.event("ten_a", 5)).toBe(ids.event("ten_a", 5));
  });

  it("an event's id is the same each time, of its organization only, and no number", () => {
    const one = ids.event("ten_a", 41);
    expect(one).toMatch(/^[\w-]{22}$/);
    expect(ids.event("ten_a", 41)).toBe(one);
    expect(ids.event("ten_a", 42)).not.toBe(one);
    expect(ids.event("ten_b", 41)).not.toBe(one);
    expect(ids.read("ten_a", one)).toBeNull();
  });
});

class QuietModel implements ChatModel {
  readonly id = "quiet";
  readonly provider = "test";
  readonly model = "quiet";
  available() {
    return true;
  }
  async *stream(): AsyncIterable<ChatChunk> {
    yield { type: "text", text: "ok" };
  }
}

type Frame = { id: string | null; event: string; data: Record<string, unknown> | null };

/** Frames of a stream until `until` holds or the time runs out (the ready line is a frame without an event). */
async function frames(res: Response, until: (f: Frame[]) => boolean, ms: number): Promise<Frame[]> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  const got: Frame[] = [];
  let buf = "";
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline && !until(got)) {
      const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(() => ok(null), Math.max(0, deadline - Date.now())))]);
      if (!r || r.done) break;
      buf += r.value;
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const get = (f: string) => block.split("\n").find((l) => l.startsWith(`${f}:`))?.slice(f.length + 1).trim() ?? null;
        if (get("id") === null && get("data") === null) continue;
        const data = get("data");
        got.push({ id: get("id"), event: get("event") ?? "", data: data ? JSON.parse(data) : null });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return got;
}

describe.skipIf(!DB)("stream ids on the streams (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  const ids = streamIds(SECRET_KEY);
  /** This organization, its key and widget; another organization with its own. */
  const here = { tenant: "", key: "", widget: "" };
  const there = { tenant: "", key: "", widget: "" };

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const organization = async (name: string, into: typeof here) => {
    into.tenant = await createTenant(sql, name);
    const k = generateAdminKey();
    await insertAdminKey(sql, into.tenant, "bridge", k.hash, k.prefix);
    into.key = k.key;
    const admin = (path: string, body: unknown) => json(req("POST", `/v1/admin${path}`, { token: into.key, body }), 201);
    const a = await admin("/assistants", { name: "Help", handoff: { enabled: true, message: "A person will join.", url: null, label: null }, followUps: false, queryRewrite: false });
    into.widget = (await admin("/widgets", { assistantId: a.id, name: "Site", allowedOrigins: [ORIGIN] })).widget.id;
  };
  /** A visitor's conversation of `org`. */
  const visitor = async (org: typeof here) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: org.widget, anonymousId: `ids-${Math.random().toString(36).slice(2)}-abcdefghij` } }), 201)).token as string;
    const id = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    return { token, id };
  };
  const event = (conversationId: string) => s.bus.appendConversation(conversationId, "conversation.updated", {} as never);
  /** The three streams of a conversation of this organization, from `from` (a Last-Event-ID) when given. */
  const open = (c: { token: string; id: string }, from?: string) => {
    const headers: Record<string, string> = from !== undefined ? { "last-event-id": from } : {};
    return {
      visitor: req("GET", `/v1/conversations/${c.id}/events`, { token: c.token, headers }),
      request: req("GET", `/v1/admin/conversations/${c.id}/events`, { token: here.key, headers }),
      inbox: req("GET", "/v1/admin/conversations/events", { token: here.key, headers }),
    };
  };
  /** What each stream sent within `ms`, read one after the other. */
  const sent = async <K extends string>(streams: Record<K, Promise<Response>>, until: (f: Frame[]) => boolean, ms: number) => {
    const out = {} as Record<K, Frame[]>;
    for (const name of Object.keys(streams) as K[]) {
      const r = await streams[name];
      expect(r.status, name).toBe(200);
      out[name] = await frames(r, until, ms);
    }
    return out;
  };
  const eventIds = (f: Frame[]) => f.filter((x) => x.event).map((x) => x.data!.id);

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new QuietModel(), ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    await organization("Here", here);
    await organization("There", there);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("sends opaque ids only, with other organizations' events in between: no number in a frame or its data", async () => {
    const c = await visitor(here);
    const elsewhere = await visitor(there);
    const streams = open(c);
    for (const res of Object.values(streams)) expect((await res).status).toBe(200);
    const first = await event(c.id);
    await sql`INSERT INTO conversation_events (conversation_id, type, data) SELECT ${elsewhere.id}, 'conversation.updated', '{}' FROM generate_series(1, 300)`;
    const second = await event(c.id);
    const got = await sent(streams, (f) => f.filter((x) => x.event).length >= 2, 6000);
    for (const [name, f] of Object.entries(got)) {
      // The ready line and both events.
      expect(f.length, name).toBeGreaterThanOrEqual(3);
      for (const x of f) {
        expect(x.id, name).toMatch(/^p1[\w-]{48}$/);
        if (!x.event) continue;
        expect(typeof x.data!.id, name).toBe("string");
        expect(x.data!.id, name).not.toMatch(/^\d+$/);
        expect(Object.values(x.data!).filter((v) => typeof v === "number"), name).toEqual([]);
      }
      expect(eventIds(f), name).toEqual([ids.event(here.tenant, first), ids.event(here.tenant, second)]);
      // A position written for this organization, for where the stream was.
      expect(ids.read(here.tenant, f.at(-1)!.id), name).toBe(second);
    }
  });

  it("goes on from a position it sent, on each stream", async () => {
    const c = await visitor(here);
    const streams = open(c);
    for (const res of Object.values(streams)) expect((await res).status).toBe(200);
    const first = await event(c.id);
    const got = await sent(streams, (f) => f.some((x) => x.event), 5000);
    const second = await event(c.id);
    const again = await sent(
      {
        visitor: req("GET", `/v1/conversations/${c.id}/events`, { token: c.token, headers: { "last-event-id": got.visitor.find((x) => x.event)!.id! } }),
        request: req("GET", `/v1/admin/conversations/${c.id}/events`, { token: here.key, headers: { "last-event-id": got.request.find((x) => x.event)!.id! } }),
        inbox: req("GET", "/v1/admin/conversations/events", { token: here.key, headers: { "last-event-id": got.inbox.find((x) => x.event)!.id! } }),
      },
      (f) => f.some((x) => x.event),
      5000,
    );
    for (const [name, f] of Object.entries(got)) expect(eventIds(f), name).toEqual([ids.event(here.tenant, first)]);
    for (const [name, f] of Object.entries(again)) expect(eventIds(f), name).toEqual([ids.event(here.tenant, second)]);
    // The visitor's stream also with ?after=.
    const after = await req("GET", `/v1/conversations/${c.id}/events?after=${encodeURIComponent(got.visitor[0]!.id!)}`, { token: c.token });
    expect(eventIds(await frames(after, (f) => f.filter((x) => x.event).length >= 2, 5000))).toEqual([ids.event(here.tenant, first), ids.event(here.tenant, second)]);
  });

  it("goes on from the number a widget before 1.0.55 kept, only as one of the conversation's own events from before the upgrade", async () => {
    const c = await visitor(here);
    const elsewhere = await visitor(there);
    const sibling = await visitor(here);
    const first = await event(c.id);
    const theirs = await event(elsewhere.id);
    const neighbour = await event(sibling.id);
    const second = await event(c.id);
    // This version first started here: the numbers so far are the only ones an older server could have given.
    await sql`INSERT INTO instance_settings (key, value) VALUES ('stream-numbers-until', jsonb_build_object('id', ${second}::bigint))
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    const third = await event(c.id);
    const fourth = await event(c.id);
    const E = (n: number) => ids.event(here.tenant, n);
    const visitorFrom = async (from: string, ms: number, events = 1) =>
      eventIds(await frames(await req("GET", `/v1/conversations/${c.id}/events`, { token: c.token, headers: { "last-event-id": from } }), (f) => f.filter((x) => x.event).length >= events, ms));
    expect(await visitorFrom(String(first), 5000, 3)).toEqual([E(second), E(third), E(fourth)]);
    expect(await visitorFrom(String(second), 5000, 2)).toEqual([E(third), E(fourth)]);
    // Its start, as a widget kept it for a conversation without events.
    expect(await visitorFrom("0", 5000, 4)).toEqual([E(first), E(second), E(third), E(fourth)]);
    // Any other number is no position, new events only: another organization's event, one of another conversation of
    // the same organization, none, and the conversation's own written after the upgrade (no older server gave it).
    for (const n of [theirs, neighbour, first - 1, first + 1, third, fourth + 1000]) expect(await visitorFrom(String(n), 1200), String(n)).toEqual([]);
    // The console's streams came with 1.0.55: no number at all.
    const got = await sent(
      {
        request: req("GET", `/v1/admin/conversations/${c.id}/events`, { token: here.key, headers: { "last-event-id": String(first) } }),
        inbox: req("GET", "/v1/admin/conversations/events", { token: here.key, headers: { "last-event-id": String(first) } }),
      },
      (f) => f.some((x) => x.event),
      1500,
    );
    for (const [name, f] of Object.entries(got)) expect(eventIds(f), name).toEqual([]);
  });

  it("refuses a position of another organization: the stream starts with new events only", async () => {
    const c = await visitor(here);
    // A position the other organization's inbox was given before this conversation had any event.
    const res = await req("GET", "/v1/admin/conversations/events", { token: there.key });
    const theirs = (await frames(res, (f) => f.length > 0, 3000))[0]!.id!;
    expect(ids.read(there.tenant, theirs)).not.toBeNull();
    await event(c.id);
    await event(c.id);
    for (const from of [theirs, ids.position(there.tenant, 0)]) {
      const got = await sent(open(c, from), (f) => f.some((x) => x.event), 1500);
      for (const [name, f] of Object.entries(got)) expect(eventIds(f), name).toEqual([]);
    }
    // The same place written for this organization is taken (the test would pass on a stream that never resumes).
    const own = await sent(open(c, ids.position(here.tenant, 0)), (f) => f.some((x) => x.event), 5000);
    for (const [name, f] of Object.entries(own)) expect(eventIds(f).length, name).toBeGreaterThan(0);
  });

  it("goes on from a position written before SECRET_KEY changed, as SECRET_KEY_PREVIOUS lists it", async () => {
    const c = await visitor(here);
    const res = await req("GET", `/v1/conversations/${c.id}/events`, { token: c.token });
    expect(res.status).toBe(200);
    const first = await event(c.id);
    const before = (await frames(res, (f) => f.some((x) => x.event), 5000)).find((x) => x.event)!.id!;
    const second = await event(c.id);
    // The same database, served after the rotation: a new key, the old one listed as previous.
    const rotated = (previous: string) =>
      createServices(
        loadConfig({ SECRET_KEY: "the-new-secret-key-of-the-rotation-0123", SECRET_KEY_PREVIOUS: previous, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" }),
        { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) },
      );
    const resumed = async (services: Services) => {
      try {
        const r = await createApp(services).request(`/v1/conversations/${c.id}/events`, { headers: { origin: ORIGIN, authorization: `Bearer ${c.token}`, "last-event-id": before } });
        expect(r.status).toBe(200);
        return eventIds(await frames(r, (f) => f.some((x) => x.event), 2500));
      } finally {
        await services.executor.shutdown(1000);
      }
    };
    // Only what came after it (the visitor's session also comes through the rotation); without the previous key the
    // position reads as none (the unit test above).
    expect(await resumed(rotated(SECRET_KEY))).toEqual([streamIds("the-new-secret-key-of-the-rotation-0123").event(here.tenant, second)]);
    expect(first).toBeLessThan(second);
  });
});

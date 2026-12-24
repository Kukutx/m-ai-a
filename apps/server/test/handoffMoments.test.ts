/**
 * The moments between the visitor, the assistant and a person, on a real database: a question or a message being stored
 * while a person takes the chat over or hands it back, and a move to another group told after somebody joined. Each order
 * is made certain by a connection that holds the conversation's row until those who want it wait in line for it.
 */
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { simulatorLog } from "../src/channels/adapters/simulator.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

/** What runs before a move's note for the visitor is read (who answers in the new group). */
const gate = vi.hoisted(() => ({ beforeMovedAway: null as (() => Promise<unknown>) | null }));
vi.mock("../src/runs/handoff.js", async (original) => {
  const real = await original<typeof import("../src/runs/handoff.js")>();
  return {
    ...real,
    movedAway: async (...args: Parameters<typeof real.movedAway>) => {
      await gate.beforeMovedAway?.();
      return real.movedAway(...args);
    },
  };
});

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Answers «Answer to: <question>» and records every request; `first` runs before it answers. */
class EchoModel implements ChatModel {
  readonly id = "echo";
  readonly provider = "test";
  readonly model = "echo";
  requests: ChatRequest[] = [];
  first: (() => Promise<unknown>) | null = null;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    await this.first?.();
    if (req.signal.aborted) throw req.signal.reason;
    yield { type: "text", text: `Answer to: ${req.question}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("between the visitor, the assistant and a person (postgres)", () => {
  let sql: Sql;
  /** The one that holds rows: a connection of its own. */
  let holder: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let assistantId: string;
  let widgetId: string;
  const model = new EchoModel();
  const log = createLogger("silent");
  const warned = vi.spyOn(log, "warn");
  let seq = 0;
  /** Lets go of the row held, if one still is. */
  let letGo: () => Promise<void> = async () => {};

  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const r = await app.request(path, {
      method,
      headers: { origin: ORIGIN, authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await call(method, `/v1/admin${path}`, adminKey, body);
    expect(r.status, JSON.stringify(r.body)).toBe(status);
    return r.body;
  };
  const waitFor = async <T>(fn: () => Promise<T | false | undefined>, what: string, ms = 15_000): Promise<T> => {
    for (const end = Date.now() + ms; ; await sleep(20)) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    }
  };

  /** A new visitor's conversation; `person`: somebody of the team has it. */
  const conversation = async (person = false) => {
    const session = await app.request("/v1/sessions", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ widgetId, anonymousId: `moments-${++seq}-abcdefghijklmnop` }) });
    const { token } = (await session.json()) as { token: string };
    const id = (await call("POST", "/v1/conversations", token, {})).body.id as string;
    const visitor = (method: string, path: string, body?: unknown) => call(method, `/v1/conversations/${id}${path}`, token, body);
    if (person) await admin("POST", `/conversations/${id}/assign`, {});
    return { id, token, visitor };
  };
  /** The conversation's row held by another connection, until letGo. */
  const hold = async (id: string) => {
    let open!: () => void;
    const released = new Promise<void>((ok) => (open = ok));
    let done!: Promise<unknown>;
    await new Promise<void>((held, failed) => {
      done = holder
        .begin(async (tx) => {
          await tx`SELECT 1 FROM conversations WHERE id = ${id} FOR UPDATE`;
          held();
          await released;
        })
        .catch(failed);
    });
    letGo = async () => {
      open();
      await done;
    };
  };
  /** How many wait for a lock now, whatever for. */
  const inLine = async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0]!.n;
  /** How many wait for a lock now to change who handles a chat or to store what was written there (not a channel's own lines). */
  const waitingInLine = async () =>
    (await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ~ '(\\*|mode, assignee_id, assignee_name) FROM conversations|INTO (messages|attachments)'`)[0]!.n;
  /** With the row held, `first` and then `second` wait for it, in that order; then it is let go. */
  const inOrder = async <A, B>(id: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> => {
    await hold(id);
    const a = first();
    await waitFor(async () => (await waitingInLine()) >= 1, "the first in line");
    const b = second();
    await waitFor(async () => (await waitingInLine()) >= 2, "the second in line");
    await letGo();
    return Promise.all([a, b]);
  };
  const stored = async (id: string) => (await sql<{ content: string }[]>`SELECT content FROM messages WHERE conversation_id = ${id} AND role = 'user' ORDER BY created_at, id`).map((m) => m.content);
  const runEnded = (runId: string) => waitFor(async () => (await sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${runId} AND status NOT IN ('queued', 'running')`)[0]?.status, "the run's end");

  beforeAll(async () => {
    sql = createSql(DB!, 10);
    holder = createSql(DB!, 1);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true", PUBLIC_BASE_URL: "https://assistant.example.com" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log, models });
    await s.bus.listen();
    app = createApp(s);
    s.channels!.start({ timing: { quietMs: 100, batchMaxMs: 500 } });
    const k = generateAdminKey();
    await insertAdminKey(sql, await createTenant(sql, "Office"), "desk", k.hash, k.prefix);
    adminKey = k.key;
    assistantId = (await admin("POST", "/assistants", { name: "Help", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null }, followUps: false, queryRewrite: false }, 201)).id;
    widgetId = (await admin("POST", "/widgets", { assistantId, name: "Shop", allowedOrigins: [ORIGIN] }, 201)).widget.id;
    // Only the messages people write are counted here.
    await admin("PUT", "/saved-replies/greeting", { enabled: false });
  });
  beforeEach(() => {
    model.requests = [];
    warned.mockClear();
  });
  afterEach(async () => {
    gate.beforeMovedAway = null;
    model.first = null;
    await letGo();
  });
  afterAll(async () => {
    if (!sql) return;
    await s?.channels?.stop(1000);
    await s?.executor.shutdown(1000);
    await holder.end({ timeout: 5 });
    await sql.end({ timeout: 5 });
  });

  describe("on a website", () => {
    it("a question stored as somebody takes the chat over is refused as in a person's chat, and reaches them once", async () => {
      const { id, visitor } = await conversation();
      const [taken, asked] = await inOrder(id, () => admin("POST", `/conversations/${id}/assign`, {}), () => visitor("POST", "/runs", { content: "Where is my parcel?" }));
      expect(taken.mode).toBe("human");
      expect(asked.status, JSON.stringify(asked.body)).toBe(409);
      expect(asked.body.error.details).toEqual({ reason: "human_mode", mode: "human" });
      // Nothing is left of it, and the assistant was not asked.
      expect(await stored(id)).toEqual([]);
      expect(await sql`SELECT 1 FROM runs WHERE conversation_id = ${id}`).toHaveLength(0);
      expect(model.requests).toHaveLength(0);
      // What the widget does then: the same words to the person.
      expect((await visitor("POST", "/messages", { content: "Where is my parcel?" })).status).toBe(201);
      expect(await stored(id)).toEqual(["Where is my parcel?"]);
    });

    it("a question stored just before the take-over is the person's: its answer is stopped", async () => {
      const { id, visitor } = await conversation();
      // Still being written when the run hears that it was stopped (at the latest by its heartbeat, every 2 seconds).
      model.first = () => sleep(4000);
      const [asked, taken] = await inOrder(id, () => visitor("POST", "/runs", { content: "Where is my parcel?" }), () => admin("POST", `/conversations/${id}/assign`, {}));
      expect(asked.status, JSON.stringify(asked.body)).toBe(202);
      expect(taken.mode).toBe("human");
      expect(await runEnded(asked.body.run.id)).toBe("cancelled");
      expect(await stored(id)).toEqual(["Where is my parcel?"]);
    });

    it("a message stored as the person hands the chat back is refused, and the assistant answers it once", async () => {
      const { id, visitor } = await conversation(true);
      const [released, sent] = await inOrder(id, () => admin("POST", `/conversations/${id}/release`, {}), () => visitor("POST", "/messages", { content: "One more thing" }));
      expect(released.mode).toBe("assistant");
      expect(sent.status, JSON.stringify(sent.body)).toBe(409);
      expect(sent.body.error.details).toEqual({ reason: "assistant_mode", mode: "assistant" });
      expect(await stored(id)).toEqual([]);
      // What the widget does then: it asks the assistant.
      const asked = await visitor("POST", "/runs", { content: "One more thing" });
      expect(asked.status, JSON.stringify(asked.body)).toBe(202);
      expect(await runEnded(asked.body.run.id)).toBe("completed");
      expect(await stored(id)).toEqual(["One more thing"]);
      expect(model.requests).toHaveLength(1);
    });
  });

  describe("on a channel", () => {
    const EN = messages("en");
    let w: { id: string; secret: string };
    const play = async (from: string, msg: Record<string, unknown>) => {
      const raw = JSON.stringify({ messages: [{ id: `m${++seq}`, from, text: null, ...msg }] });
      const r = await app.request(`/v1/channels/${w.id}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-simulator-signature": `sha256=${createHmac("sha256", w.secret).update(raw).digest("hex")}` }, body: raw });
      expect(r.status).toBe(200);
    };
    const sentTo = (address: string) => simulatorLog.sent(w.id).filter((x) => x.address === address);
    const texts = (address: string, start: string) => sentTo(address).map((x) => x.text).filter((t) => t.includes(start));
    const thread = async (address: string) => (await sql<{ id: string; conversation_id: string }[]>`SELECT id, conversation_id FROM channel_threads WHERE widget_id = ${w.id} AND address = ${address}`)[0]!;
    const inbound = async (threadId: string) => (await sql<{ state: string }[]>`SELECT state FROM channel_inbound WHERE thread_id = ${threadId} ORDER BY created_at DESC, id DESC LIMIT 1`)[0]!.state;
    /** Somebody writes for the first time and is answered. */
    const begin = async (address: string) => {
      await play(address, { text: "Hello" });
      await waitFor(async () => texts(address, "Answer to: Hello").length === 1, "the first answer");
      await settled();
      model.requests = [];
      return thread(address);
    };
    /** Nothing of a chat is under way, nor about to be (its events arrive a moment after they are written). */
    const settled = async () => {
      for (let i = 0; i < 3; i++) {
        await sleep(100);
        await s.channels!.idle();
      }
    };
    /**
     * As `write` is about to be stored (its limit, `key`, is counted last before that), `first` takes its place in line for
     * the chat's row, and what was written waits after it. Held from there only: the provider's call needs the row too.
     */
    const joinedIn = async (id: string, key: string, first: () => Promise<unknown>, write: () => Promise<void>) => {
      const hit = s.limiter.hit.bind(s.limiter);
      let begun = false;
      let done: Promise<unknown> | undefined;
      const spy = vi.spyOn(s.limiter, "hit").mockImplementation(async (...args) => {
        if (!begun && args[0].startsWith(key)) {
          begun = true;
          await hold(id);
          done = first();
          await waitFor(async () => (await waitingInLine()) >= 1, "the first in line");
        }
        return hit(...args);
      });
      try {
        await write();
        await waitFor(async () => !!done && (await waitingInLine()) >= 2, "the second in line");
        await letGo();
        await done;
      } finally {
        spy.mockRestore();
      }
    };
    const failedPasses = () => warned.mock.calls.filter((c) => (c as unknown[]).includes("channel thread pass failed"));

    beforeAll(async () => {
      const made = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Desk", defaultLocale: "en", theme: { privacyUrl: "https://example.com/privacy" }, features: { feedback: true, sources: true, history: true, attachmentsToPerson: true } }, 201);
      const id = made.widget.id as string;
      await admin("PUT", `/widgets/${id}/channel`, { provider: "simulator", settings: { markup: "stars" } });
      await admin("POST", `/widgets/${id}/resume`);
      w = { id, secret: (await admin("POST", `/widgets/${id}/channel/reveal`)).generated.secret };
    });

    it("what is written as the person hands the chat back is answered by the assistant, once, also with a photo", async () => {
      simulatorLog.putMedia("photo", PNG, "image/png");
      for (const [address, extra] of [["+391001", {}], ["+391002", { kind: "image", media: { ref: "photo", mime: "image/png" } }]] as const) {
        const t = await begin(address);
        await admin("POST", `/conversations/${t.conversation_id}/reply`, { content: "Good morning" }, 201);
        await waitFor(async () => texts(address, "Good morning").length === 1, "the person's reply");
        await settled();
        await joinedIn(t.conversation_id, "msg:sub:", () => admin("POST", `/conversations/${t.conversation_id}/release`, {}), () => play(address, { text: "One more thing", ...extra }));
        await waitFor(async () => texts(address, "Answer to: One more thing").length > 0, `the answer to ${address}`);
        await s.channels!.idle();
        expect(texts(address, "Answer to: One more thing"), address).toHaveLength(1);
        expect(await stored(t.conversation_id), address).toEqual(["Hello", "One more thing"]);
        expect(await inbound(t.id), address).toBe("asked");
        expect(model.requests, address).toHaveLength(1);
        // Known, not a failure: tried again at once, not after the time a failed pass waits.
        expect(failedPasses(), address).toEqual([]);
      }
    });

    it("what is written as somebody takes the chat over reaches them, once, and the assistant stays out", async () => {
      const address = "+391003";
      const t = await begin(address);
      await joinedIn(t.conversation_id, "run:sub:", () => admin("POST", `/conversations/${t.conversation_id}/assign`, {}), () => play(address, { text: "Is anyone there?" }));
      await waitFor(async () => (await inbound(t.id)) === "posted", "the message posted");
      await s.channels!.idle();
      expect(await stored(t.conversation_id)).toEqual(["Hello", "Is anyone there?"]);
      expect(model.requests).toHaveLength(0);
      expect(texts(address, "Answer to: Is anyone")).toEqual([]);
      expect(texts(address, EN.channel.busy)).toEqual([]);
      expect(failedPasses()).toEqual([]);
    });
  });

  describe("a request moved to another group", () => {
    type Told = { mode: string; handoffTransfer?: { team?: string | null } | null };
    let teamId: string;
    const told = async (id: string, after: number) =>
      (await sql<{ data: { conversation: Told } }[]>`SELECT data FROM conversation_events WHERE conversation_id = ${id} AND type = 'conversation.updated' AND id > ${after} ORDER BY id`).map((e) => e.data.conversation);
    const last = async (id: string) => Number((await sql<{ id: string }[]>`SELECT coalesce(max(id), 0) AS id FROM conversation_events WHERE conversation_id = ${id}`)[0]!.id);
    const waiting = async () => {
      const { id, visitor } = await conversation();
      expect((await visitor("POST", "/handoff", { reason: "late parcel" })).status).toBe(200);
      return { id, from: await last(id) };
    };
    const move = (id: string) => admin("POST", `/conversations/${id}/transfer`, { teamId });
    const take = (id: string) => admin("POST", `/conversations/${id}/assign`, {});

    beforeAll(async () => {
      teamId = (await admin("POST", "/teams", { name: "Deliveries", description: "", hours: null, contacts: null, memberIds: [] }, 201)).id;
    });

    it("is not told once somebody of that group has joined", async () => {
      const { id, from } = await waiting();
      // They join while the note of the move is read.
      gate.beforeMovedAway = () => take(id);
      await move(id);
      expect((await told(id, from)).map((c) => c.mode)).toEqual(["human"]);
    });

    it("is not told once it was moved again", async () => {
      const { id, from } = await waiting();
      const second = (await admin("POST", "/teams", { name: "Returns", description: "", hours: null, contacts: null, memberIds: [] }, 201)).id;
      gate.beforeMovedAway = async () => {
        gate.beforeMovedAway = null;
        await admin("POST", `/conversations/${id}/transfer`, { teamId: second });
      };
      await move(id);
      expect((await told(id, from)).map((c) => c.handoffTransfer?.team)).toEqual(["Returns"]);
    });

    it("is not told after the person who joins as it is about to be stored", async () => {
      const { id, from } = await waiting();
      let joined: Promise<unknown> | undefined;
      gate.beforeMovedAway = async () => {
        gate.beforeMovedAway = null;
        await hold(id);
        joined = take(id);
        await waitFor(async () => (await inLine()) >= 1, "the one who joins");
      };
      const moved = move(id);
      await waitFor(async () => (await inLine()) >= 2, "the move's note in line");
      await letGo();
      await Promise.all([moved, joined]);
      expect((await told(id, from)).map((c) => c.mode)).toEqual(["human"]);
    });

    it("is told before the person who joins as it is being told", async () => {
      const { id, from } = await waiting();
      gate.beforeMovedAway = async () => {
        gate.beforeMovedAway = null;
        await hold(id);
      };
      const moved = move(id);
      await waitFor(async () => (await inLine()) >= 1, "the move's note in line");
      const joined = take(id);
      await waitFor(async () => (await inLine()) >= 2, "the one who joins");
      await letGo();
      await Promise.all([moved, joined]);
      const events = await told(id, from);
      expect(events.map((c) => c.mode)).toEqual(["assistant", "human"]);
      expect(events[0]!.handoffTransfer?.team).toBe("Deliveries");
    });
  });

  describe("what changed elsewhere as it was written", () => {
    it("the webhook of a message names the person who has the chat as it is stored", async () => {
      const { id, visitor } = await conversation(true);
      await admin("POST", "/webhooks", { url: "https://helpdesk.example/hook", events: ["message.received"] }, 201);
      const [taken, sent] = await inOrder(
        id,
        () => admin("POST", `/conversations/${id}/assign`, { displayName: "Maria", force: true }),
        () => visitor("POST", "/messages", { content: "Any news?" }),
      );
      expect(taken.assignee.name).toBe("Maria");
      expect(sent.status, JSON.stringify(sent.body)).toBe(201);
      const job = await waitFor(
        async () => (await sql<{ payload: { body: string } }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook' AND payload->>'event' = 'message.received' AND payload->>'body' LIKE ${`%${id}%`}`)[0],
        "the webhook",
      );
      expect(JSON.parse(job.payload.body).data).toMatchObject({ message: { content: "Any news?" }, assignee: { name: "Maria" } });
    });

    it("a reply, or a visitor's message, whose conversation is deleted once it is stored is no server error", async () => {
      const append = s.bus.appendConversation.bind(s.bus) as (...args: unknown[]) => Promise<number>;
      const written = [
        (c: Awaited<ReturnType<typeof conversation>>) => call("POST", `/v1/admin/conversations/${c.id}/reply`, adminKey, { content: "Good morning" }),
        (c: Awaited<ReturnType<typeof conversation>>) => c.visitor("POST", "/messages", { content: "One more thing" }),
      ];
      for (const write of written) {
        const c = await conversation(true);
        const spy = vi.spyOn(s.bus, "appendConversation").mockImplementation((async (...args: unknown[]) => {
          await sql`DELETE FROM conversations WHERE id = ${c.id}`;
          return append(...args);
        }) as never);
        try {
          const r = await write(c);
          expect(r.status, JSON.stringify(r.body)).toBe(201);
        } finally {
          spy.mockRestore();
        }
      }
    });

    it("a group is deleted while a visitor of it asks for a person again: both are done", async () => {
      const teamId = (await admin("POST", "/teams", { name: "Refunds", description: "", hours: null, contacts: null, memberIds: [] }, 201)).id;
      const { id, visitor } = await conversation();
      expect((await visitor("POST", "/handoff", { reason: "late parcel" })).status).toBe(200);
      await admin("POST", `/conversations/${id}/transfer`, { teamId });
      await hold(id);
      const asked = visitor("POST", "/handoff", { reason: "still late" });
      await waitFor(async () => (await inLine()) >= 1, "the request in line");
      const gone = call("DELETE", `/v1/admin/teams/${teamId}`, adminKey);
      await waitFor(async () => (await inLine()) >= 2, "the deletion in line");
      await letGo();
      expect([(await asked).status, (await gone).status]).toEqual([200, 204]);
      const [row] = await sql<{ team_id: string | null; open: boolean }[]>`SELECT team_id, handoff_at IS NOT NULL AS open FROM conversations WHERE id = ${id}`;
      expect(row).toEqual({ team_id: null, open: true });
    });
  });
});

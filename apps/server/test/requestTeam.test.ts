/**
 * A team that answers people: the request's number, a request passed to a colleague, notes among colleagues,
 * and what the list says of a request in charge (the visitor waits, something not read, not opened). Needs
 * TEST_DATABASE_URL (the schema is dropped and recreated).
 */
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, numberSearched } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { deliverOperatorAlert, type AlertDeps } from "../src/inbox/alerts.js";
import { returnLeftRequests } from "../src/inbox/leavers.js";
import { JobWorker } from "../src/knowledge/jobs.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { RunEventBus } from "../src/runs/events.js";
import { expireWaits } from "../src/runs/handoffWaits.js";
import { createServices } from "../src/services.js";
import { browser } from "./fixtures/browserPush.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";
/** What only colleagues may read: looked for in everything that leaves the team. */
const SECRET = "ZAFFERANO";

/** Goes on answering until somebody stops it. */
class EndlessModel implements ChatModel {
  readonly id = "endless";
  readonly provider = "test";
  readonly model = "endless";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    for (let i = 0; i < 400; i++) {
      if (req.signal.aborted) throw req.signal.reason;
      yield { type: "text", text: `parte${i} ` };
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}

describe("a request's number as people write it", () => {
  it("is found with and without a sign before it, and nothing else is one", () => {
    for (const q of ["128", "#128", "# 128", "n. 128", "N.128", "n° 128", "nº128", "№ 128", "no. 128", "nr. 128"]) expect(numberSearched(q), q).toBe(128);
    for (const q of ["", "n.", "12a", "1.28", "+39 02 128", "conv_128", "128 128", "1234567890"]) expect(numberSearched(q), q).toBeNull();
  });
});

describe.skipIf(!DB)("a team that answers people (postgres)", { timeout: 60_000 }, () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let deps: AlertDeps;
  let pushService: Server;
  let pushUrl: string;
  const received: { path: string; body: Buffer }[] = [];
  const browsers = new Map<string, ReturnType<typeof browser>>();
  const log = createLogger("silent");
  const sites: Record<string, string> = {};
  interface Org { id: string; key: string; widgetId: string; assistantId: string }
  let org: Org;
  type Person = { id: string; token: string; name: string };

  const req = (method: string, path: string, token?: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(token && [org?.key].includes(token) ? {} : { origin: ORIGIN }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status: number) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200, token = org.key) => json(req(method, `/v1/admin${path}`, token, body), status);

  const organization = async (name: string): Promise<Org> => {
    const id = await createTenant(sql, name);
    const k = generateAdminKey();
    await insertAdminKey(sql, id, "bridge", k.hash, k.prefix);
    const a = await admin("POST", "/assistants", { name: "Assistente", mainLanguage: "it", modelAlias: "standard", handoff: { enabled: true, message: "Un operatore ti risponderà.", url: null, label: null, confirm: false } }, 201, k.key);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Sito main", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201, k.key);
    return { id, key: k.key, widgetId: w.widget.id, assistantId: a.id };
  };
  const person = async (name: string, role = "agent", o: { org?: Org; sites?: string[] | null } = {}): Promise<Person> => {
    const u = await createUser(sql, (o.org ?? org).id, { email: `${name.toLowerCase().replace(/\s+/g, "-")}-${Math.random().toString(36).slice(2, 8)}@example.org`, name, role: role as "agent", widgetScope: o.sites ?? null });
    return { id: u!.id, name, token: (await redeemLoginCode(sql, await createLoginCode(sql, u!.id), 1, { ip: null, userAgent: null }))!.token };
  };
  /** Alerts on at this person's computer: their pushes reach the test's push service. */
  const computer = async (p: Person) => {
    browsers.set(p.name, browser(`${pushUrl}/${p.name}`));
    await json(req("PUT", "/v1/admin/me/alerts/device", p.token, { subscription: browsers.get(p.name)!.subscription, language: "it" }), 200);
  };
  const conversation = async (widget = org.widgetId) => {
    const token = (await json(req("POST", "/v1/sessions", undefined, { widgetId: widget, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` }), 201)).token as string;
    return { token, conv: (await json(req("POST", "/v1/conversations", token, {}), 201)).id as string };
  };
  const ask = (v: { token: string; conv: string }) => json(req("POST", `/v1/conversations/${v.conv}/handoff`, v.token, {}), 200);
  const request = async (widget = org.widgetId) => {
    const v = await conversation(widget);
    await ask(v);
    return v;
  };
  const inCharge = async (who: Person, widget = org.widgetId) => {
    const v = await request(widget);
    await admin("POST", `/conversations/${v.conv}/assign`, {}, 200, who.token);
    return v;
  };
  const says = (v: { token: string; conv: string }, content: string) => json(req("POST", `/v1/conversations/${v.conv}/messages`, v.token, { content }), 201);
  const seen = async (who: Person, conv: string) => {
    const [r] = await sql<{ at: Date }[]>`SELECT greatest(max(m.created_at), max(c.handoff_at), max(c.assigned_at), (SELECT max(created_at) FROM conversation_notes WHERE conversation_id = ${conv})) AS at FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id WHERE c.id = ${conv}`;
    await json(req("POST", "/v1/admin/me/reads", who.token, { conversationId: conv, at: r!.at.toISOString() }), 200);
  };
  const shown = async (conv: string, token = org.key) => admin("GET", `/conversations/${conv}`, undefined, 200, token);
  /** Closed by a person, from the page as it is now. */
  const closes = async (who: Person, conv: string) => admin("POST", `/conversations/${conv}/release`, { resolve: true, ifAssignment: (await shown(conv)).assignment }, 200, who.token);
  const listed = async (conv: string, token: string, handoff = "any") =>
    ((await admin("GET", `/conversations?handoff=${handoff}&limit=100`, undefined, 200, token)).items as Record<string, unknown>[]).find((i) => i.id === conv);
  /** The alerts queued so far, delivered: who was told, of what. `due`: also those due later. */
  const told = async (due = false) => {
    received.length = 0;
    await sql`UPDATE jobs SET run_after = now() ${due ? sql`, payload = payload || ${sql.json({ at: new Date().toISOString() })}` : sql``}
      WHERE type = 'operator_alert' AND status = 'queued' ${due ? sql`` : sql`AND run_after <= now() + interval '1 second'`}`;
    const worker = new JobWorker(sql, log, { operator_alert: (job) => deliverOperatorAlert(deps, job).then(() => {}) });
    while (await worker.tick());
    await sql`DELETE FROM jobs WHERE type = 'operator_alert' AND status <> 'queued'`;
    return received
      .map((r) => {
        const who = r.path.slice(1);
        const p = browsers.get(who)!.open(r.body);
        return { who, kind: p.kind as string, title: p.title as string, body: p.body as string, conversationId: p.conversationId as string, view: p.view as string };
      })
      .sort((a, b) => `${a.kind}${a.who}`.localeCompare(`${b.kind}${b.who}`));
  };
  const audit = async (conv: string) => sql<{ action: string; changes: unknown }[]>`SELECT action, changes FROM audit_log WHERE target_id = ${conv} ORDER BY at, id`;

  beforeAll(async () => {
    pushService = createServer((r, res) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => {
        received.push({ path: r.url ?? "", body: Buffer.concat(chunks) });
        res.writeHead(201).end();
      });
    });
    await new Promise<void>((ok) => pushService.listen(0, "127.0.0.1", ok));
    pushUrl = `http://127.0.0.1:${(pushService.address() as AddressInfo).port}`;
    sql = createSql(DB!, 12);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assist.example.org", DEFAULT_LANGUAGE: "it", HANDOFFS_PER_HOUR_IP: "10000", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(new EndlessModel(), ["endless"]);
    s = createServices(cfg, { sql, log, models });
    await s.bus.listen();
    app = createApp(s);
    deps = { sql, log, cfg, key: s.secretsKey };
    org = await organization("Ente di prova");
    sites.main = org.widgetId;
    sites.second = (await admin("POST", "/widgets", { assistantId: org.assistantId, name: "Sito second", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id;
  });

  beforeEach(async () => {
    await sql`UPDATE conversations SET mode = 'assistant', assignee_id = NULL, handoff_resolved_at = now() WHERE handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
    await sql`DELETE FROM console_users`;
    await sql`DELETE FROM jobs WHERE type IN ('operator_alert', 'operator_escalation', 'deliver_webhook')`;
    browsers.clear();
  });

  afterAll(async () => {
    pushService?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  describe("the number", () => {
    const numberOf = async (conv: string) => (await sql<{ number: number }[]>`SELECT number FROM request_numbers WHERE conversation_id = ${conv}`)[0]?.number ?? null;

    it("is given when a person is asked for or joins, one count per organization, and stays with the conversation", async () => {
      const mine = await organization("Ente nuovo");
      const quiet = await conversation(mine.widgetId);
      expect((await admin("GET", `/conversations/${quiet.conv}`, undefined, 200, mine.key)).requestNumber).toBeNull();
      const [a, b] = [await request(mine.widgetId), await request(mine.widgetId)];
      // A person who joins unasked starts one too, and is told its number in the answer.
      expect((await admin("POST", `/conversations/${quiet.conv}/assign`, {}, 200, mine.key)).requestNumber).toBe(3);
      expect([await numberOf(a.conv), await numberOf(b.conv)]).toEqual([1, 2]);
      // Closed and asked for again: the same.
      await admin("POST", `/conversations/${a.conv}/release`, { resolve: true }, 200, mine.key);
      await ask(a);
      expect((await admin("GET", `/conversations/${a.conv}`, undefined, 200, mine.key)).requestNumber).toBe(1);
      // Deleted, also the last one: its number is not given again.
      await admin("DELETE", `/conversations/${quiet.conv}`, undefined, 204, mine.key);
      expect(await numberOf(quiet.conv)).toBeNull();
      expect(await numberOf((await request(mine.widgetId)).conv)).toBe(4);
      // Another organization counts on its own.
      const other = await organization("Altro ente");
      expect(await numberOf((await request(other.widgetId)).conv)).toBe(1);
    });

    it("requests at the same moment get one each; one rolled back takes none; organizations do not wait for each other", async () => {
      const mine = await organization("Ente affollato");
      const all = await Promise.all(Array.from({ length: 12 }, () => conversation(mine.widgetId)));
      await Promise.all(all.map(ask));
      expect((await Promise.all(all.map((v) => numberOf(v.conv)))).sort((x, y) => x! - y!)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));

      const [undone, next, elsewhere] = [await conversation(mine.widgetId), await conversation(mine.widgetId), await conversation()];
      const start = (conv: string) => sql.unsafe(`UPDATE conversations SET handoff_at = now() WHERE id = '${conv}'`);
      let release!: () => void;
      const held = new Promise<void>((ok) => (release = ok));
      let begun!: () => void;
      const started = new Promise<void>((ok) => (begun = ok));
      const first = sql.begin(async (tx) => {
        await tx`UPDATE conversations SET handoff_at = now() WHERE id = ${undone.conv}`;
        expect((await tx`SELECT number FROM request_numbers WHERE conversation_id = ${undone.conv}`)[0]!.number).toBe(13);
        begun();
        await held;
        throw new Error("undone");
      });
      const undoes = expect(first).rejects.toThrow("undone");
      await started;
      let done = false;
      const second = start(next.conv).then(() => (done = true));
      try {
        // Another organization's goes through while the first still holds its own count.
        const through = await Promise.race([start(elsewhere.conv).then(() => true), new Promise<boolean>((ok) => setTimeout(() => ok(false), 15_000))]);
        expect(through, "another organization's does not wait").toBe(true);
        expect(await numberOf(elsewhere.conv)).not.toBeNull();
        await new Promise((ok) => setTimeout(ok, 200));
        expect(done, "the same organization's waits for the first").toBe(false);
      } finally {
        release();
      }
      await undoes;
      await second;
      expect(await numberOf(undone.conv)).toBeNull();
      expect(await numberOf(next.conv)).toBe(13);
    });

    it("the migration numbers the requests there are, oldest first, also those started or deleted while it runs", async () => {
      const mine = await organization("Ente di prima");
      const [young, old, gone, late, next] = await Promise.all(Array.from({ length: 5 }, () => conversation(mine.widgetId)));
      // As the previous version left them: no table, no trigger.
      await sql.unsafe("DROP TRIGGER conversations_request_number ON conversations; DROP TABLE request_numbers, request_counters");
      const asked = (conv: string, days: number) => sql`UPDATE conversations SET handoff_at = now() - make_interval(days => ${days}) WHERE id = ${conv}`;
      await asked(gone!.conv, 20);
      await asked(old!.conv, 9);
      await asked(young!.conv, 1);
      const file = readFileSync(new URL("../migrations/109_request_number_notes.sql", import.meta.url), "utf8");
      const lock = file.indexOf("LOCK TABLE console_users");
      expect(lock).toBeGreaterThan(0);
      await sql.begin(async (tx) => {
        await tx.unsafe(file.slice(0, lock)).simple();
        // Meanwhile a server of the previous version goes on: one more request, the oldest of all, and one deleted.
        await asked(late!.conv, 30);
        await sql`DELETE FROM conversations WHERE id = ${gone!.conv}`;
        await tx.unsafe(file.slice(lock)).simple();
      });
      expect([await numberOf(old!.conv), await numberOf(young!.conv), await numberOf(late!.conv), await numberOf(next!.conv)]).toEqual([2, 3, 4, null]);
      expect(await numberOf(gone!.conv)).toBeNull();
      // The previous version writes only the time of the request.
      await asked(next!.conv, 0);
      expect(await numberOf(next!.conv)).toBe(5);
      // Run again, it keeps the numbers there are, adds what lacks one, and the count goes on from there.
      const [unseen, later] = await Promise.all([conversation(mine.widgetId), conversation(mine.widgetId)]);
      await sql.unsafe("DROP TRIGGER conversations_request_number ON conversations");
      await asked(unseen.conv, 40);
      await sql.begin((tx) => tx.unsafe(file).simple());
      await asked(later.conv, 0);
      expect(await Promise.all([old!, young!, late!, next!, unseen, later].map((v) => numberOf(v.conv)))).toEqual([2, 3, 4, 5, 6, 7]);
    });

    it("finds the request by its number, in the caller's organization only", async () => {
      const v = await request();
      const n = await numberOf(v.conv);
      const find = async (q: string, key = org.key) => ((await admin("GET", `/conversations?q=${encodeURIComponent(q)}`, undefined, 200, key)).items as { id: string }[]).map((i) => i.id);
      for (const q of [`${n}`, `#${n}`, `n. ${n}`]) expect(await find(q), q).toContain(v.conv);
      expect(await find(`#${n! + 1000}`)).toEqual([]);
      const other = await organization("Ente lontano");
      expect(await find(`#${n}`, other.key)).toEqual([]);
      const counts = await admin("GET", `/conversations/counts?q=${encodeURIComponent(`#${n}`)}`);
      expect(counts).toMatchObject({ waiting: 1 });
    });

    it("goes to the team's webhooks and exports, never to the visitor", async () => {
      await admin("POST", "/webhooks", { url: "https://hooks.example.org/x", events: ["handoff.requested", "handoff.expired", "handoff.cancelled"] }, 201);
      const v = await request();
      const n = await numberOf(v.conv);
      await json(req("POST", `/v1/conversations/${v.conv}/handoff/cancel`, v.token, {}), 200);
      const w = await request();
      await sql`UPDATE handoff_waits SET expires_at = now() - interval '1 second' WHERE conversation_id = ${w.conv}`;
      const expired = (await sql`SELECT 1 FROM handoff_waits WHERE conversation_id = ${w.conv}`).length;
      await expireWaits({ sql, bus: s.bus, log });
      const sent = (await sql<{ payload: { event: string; body: string } }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook' AND tenant_id = ${org.id}`).map((j) => JSON.parse(j.payload.body));
      const about = (type: string, conv: string) => sent.find((e) => e.type === type && e.data.conversation.id === conv)?.data;
      expect(about("handoff.requested", v.conv)).toMatchObject({ requestNumber: n });
      expect(about("handoff.cancelled", v.conv)).toMatchObject({ requestNumber: n });
      if (expired) expect(about("handoff.expired", w.conv)).toMatchObject({ requestNumber: n! + 1 });
      // What the visitor's page reads.
      const page = [await json(req("GET", `/v1/conversations/${v.conv}`, v.token), 200), await json(req("GET", "/v1/conversations", v.token), 200), await sql`SELECT data FROM conversation_events WHERE conversation_id = ${v.conv}`];
      expect(JSON.stringify(page)).not.toMatch(/requestNumber|request_number/);
      const [line] = (await (await req("GET", `/v1/admin/conversations/export?subjectId=${encodeURIComponent((await shown(v.conv)).subjectId)}`, org.key)).text()).trim().split("\n");
      expect(JSON.parse(line!)).toMatchObject({ id: v.conv, requestNumber: n });
    });
  });

  describe("passing a request to a colleague", () => {
    it("with no group at all: it is theirs at once, with the note; the visitor reads who answers", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const v = await inCharge(anna);
      const before = await shown(v.conv);
      const after = await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id, note: `Chiede del bollo ${SECRET}`, ifHandledBy: anna.id }, 200, anna.token);
      expect(after).toMatchObject({ mode: "human", assignee: { id: bruno.id }, requestNumber: before.requestNumber, team: null, passed: { by: "Anna", opened: false } });
      expect(after.assignment).not.toBe(before.assignment);
      expect(await listed(v.conv, bruno.token, "active")).toMatchObject({ passed: { by: "Anna", opened: false } });
      expect((await admin("GET", `/conversations/${v.conv}/teams`)).at(-1)).toMatchObject({ kind: "passed", actor: { id: anna.id, name: "Anna" }, to: { id: bruno.id, name: "Bruno" }, note: `Chiede del bollo ${SECRET}` });
      const visitor = await json(req("GET", `/v1/conversations/${v.conv}`, v.token), 200);
      expect(visitor).toMatchObject({ mode: "human", agentName: "Bruno" });
      // Told at once: a page that is open reads it from its stream, without asking.
      const [told] = await sql`SELECT data FROM conversation_events WHERE conversation_id = ${v.conv} AND type = 'conversation.updated' ORDER BY id DESC LIMIT 1`;
      expect(told!.data.conversation).toMatchObject({ mode: "human", agentName: "Bruno" });
      expect(JSON.stringify([visitor, await json(req("GET", `/v1/conversations/${v.conv}/messages`, v.token), 200), await sql`SELECT data FROM conversation_events WHERE conversation_id = ${v.conv}`])).not.toContain(SECRET);
      // The page Anna read before no longer closes it.
      await json(req("POST", `/v1/admin/conversations/${v.conv}/release`, anna.token, { resolve: true, ifAssignment: before.assignment }), 409);
      // The audit log says who and where, and how long the note was.
      const entry = (await audit(v.conv)).find((e) => e.action.includes("transfer"))!;
      expect(entry.changes).toMatchObject({ userId: bruno.id, noteCharacters: `Chiede del bollo ${SECRET}`.length });
      expect(JSON.stringify(await audit(v.conv))).not.toContain(SECRET);
      // Opened: whoever passed it reads so.
      await seen(bruno, v.conv);
      expect(await listed(v.conv, anna.token)).toMatchObject({ passed: { by: "Anna", opened: true } });
    });

    it("one still waiting passes too, in its group, and nobody else can lose it", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const team = await admin("POST", "/teams", { name: "Tributi", description: "", hours: null, contacts: null, memberIds: [anna.id] }, 201);
      try {
        const v = await request();
        await sql`UPDATE conversations SET team_id = ${team.id} WHERE id = ${v.conv}`;
        expect(await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id }, 200, anna.token)).toMatchObject({ mode: "human", assignee: { id: bruno.id }, team: { id: team.id } });
        expect((await sql`SELECT 1 FROM handoff_waits WHERE conversation_id = ${v.conv}`).length).toBe(0);
        // Answering counts as opening it.
        await admin("POST", `/conversations/${v.conv}/reply`, { content: "Eccomi" }, 201, bruno.token);
        expect((await shown(v.conv)).passed).toMatchObject({ opened: true });
        // Taken over again by themselves: no longer «passed».
        await admin("POST", `/conversations/${v.conv}/assign`, { force: true }, 200, anna.token);
        expect((await shown(v.conv)).passed).toBeUndefined();
      } finally {
        await admin("DELETE", `/teams/${team.id}`, undefined, 204);
      }
    });

    it("only to somebody who may answer it, and only while it is open and as the caller saw it", async () => {
      const [anna, bruno, viewer, elsewhere, gone] = [await person("Anna"), await person("Bruno"), await person("Vera", "viewer"), await person("Elio", "agent", { sites: [sites.second!] }), await person("Gina")];
      await admin("PATCH", `/users/${gone.id}`, { disabled: true });
      const other = await organization("Ente estraneo");
      const stranger = await person("Sara", "agent", { org: other });
      const v = await inCharge(anna);
      const before = await shown(v.conv);
      const pass = async (body: Record<string, unknown>, status: number, token = anna.token) => (await admin("POST", `/conversations/${v.conv}/transfer`, body, status, token)).error;
      for (const who of [viewer.id, elsewhere.id, gone.id, stranger.id, "usr_nobody"]) expect((await pass({ userId: who }, 400)).details, who).toMatchObject({ reason: "person_cannot_answer" });
      expect((await pass({ userId: anna.id }, 400)).details).toMatchObject({ reason: "same_person" });
      expect((await pass({ userId: bruno.id }, 400, bruno.token)).details).toMatchObject({ reason: "same_person" });
      await pass({ userId: bruno.id, teamId: null }, 400);
      await pass({ note: "a chi?" }, 400);
      expect((await pass({ userId: bruno.id, ifHandledBy: bruno.id }, 409)).details).toMatchObject({ reason: "already_handled" });
      await pass({ userId: bruno.id }, 403, viewer.token);
      expect(await shown(v.conv)).toMatchObject({ assignment: before.assignment, assignee: { id: anna.id } });
      await closes(anna, v.conv);
      expect((await pass({ userId: bruno.id }, 409)).details).toMatchObject({ reason: "not_open" });
      expect((await sql`SELECT 1 FROM team_events WHERE conversation_id = ${v.conv} AND kind = 'passed'`).length).toBe(0);
    });

    it("tells who gets it, who had it, and, not opened in time, whoever passed it and the others", async () => {
      const [anna, bruno, carla] = [await person("Anna"), await person("Bruno"), await person("Carla")];
      for (const p of [anna, bruno, carla]) await computer(p);
      const v = await inCharge(anna);
      const n = (await shown(v.conv)).requestNumber;
      await told();
      await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id, note: SECRET }, 200, anna.token);
      expect(await told()).toEqual([{ who: "Bruno", kind: "passed", title: "Un collega ti ha passato una richiesta", body: `n. ${n} · Sito main`, conversationId: v.conv, view: "mine" }]);
      // Not opened: those who may answer it, Anna among them; not Bruno.
      const later = await told(true);
      expect(later.map((a) => [a.who, a.kind])).toEqual([["Anna", "unopened"], ["Carla", "unopened"]]);
      expect(JSON.stringify(later)).not.toContain(SECRET);
      // Opened in time: nobody.
      await admin("POST", `/conversations/${v.conv}/transfer`, { userId: carla.id }, 200, bruno.token);
      expect((await told()).map((a) => [a.who, a.kind])).toEqual([["Carla", "passed"]]);
      await seen(carla, v.conv);
      expect(await told(true)).toEqual([]);
      // Passed on by a third person, and taken over: who had it is told.
      await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id }, 200, anna.token);
      expect((await told()).map((a) => [a.who, a.kind])).toEqual([["Bruno", "passed"], ["Carla", "taken"]]);
      await admin("POST", `/conversations/${v.conv}/assign`, { force: true }, 200, carla.token);
      expect((await told()).map((a) => [a.who, a.kind])).toEqual([["Bruno", "taken"]]);
      // Closed by a colleague: told as well; by oneself: not.
      await closes(anna, v.conv);
      expect((await told()).map((a) => [a.who, a.kind])).toEqual([["Carla", "taken"]]);
      const w = await inCharge(anna);
      await told();
      await closes(anna, w.conv);
      expect(await told()).toEqual([]);
      // Moved to a group by a colleague: told as well.
      const team = await admin("POST", "/teams", { name: "Anagrafe", description: "", hours: null, contacts: null, memberIds: [carla.id] }, 201);
      const y = await inCharge(anna);
      await told();
      await admin("POST", `/conversations/${y.conv}/transfer`, { teamId: team.id }, 200, bruno.token);
      expect((await told()).filter((a) => a.kind === "taken").map((a) => [a.who, a.conversationId])).toEqual([["Anna", y.conv]]);
      await admin("DELETE", `/teams/${team.id}`, undefined, 204);
      // Taken back before the alert went: it does not say that it is theirs.
      const x = await inCharge(anna);
      await told();
      await admin("POST", `/conversations/${x.conv}/transfer`, { userId: bruno.id }, 200, anna.token);
      await admin("POST", `/conversations/${x.conv}/assign`, { force: true }, 200, anna.token);
      expect((await told(true)).map((a) => [a.who, a.kind])).toEqual([["Bruno", "taken"]]);
    });

    it("to somebody removed at that moment: refused, and the request stays with who has it", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const v = await inCharge(anna);
      let commit!: () => void;
      const held = new Promise<void>((ok) => (commit = ok));
      let removed!: () => void;
      const started = new Promise<void>((ok) => (removed = ok));
      const removal = sql.begin(async (tx) => {
        await tx`DELETE FROM console_users WHERE id = ${bruno.id}`;
        removed();
        await held;
      });
      await started;
      const passing = json(req("POST", `/v1/admin/conversations/${v.conv}/transfer`, anna.token, { userId: bruno.id }), 400);
      await new Promise((ok) => setTimeout(ok, 300));
      commit();
      await removal;
      expect((await passing).error.details).toMatchObject({ reason: "person_cannot_answer" });
      expect(await shown(v.conv)).toMatchObject({ mode: "human", assignee: { id: anna.id } });
    });

    it("while the assistant is answering: that answer stops", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const v = await request();
      await admin("PATCH", `/assistants/${org.assistantId}`, { modelAlias: "endless" });
      try {
        const { run } = await json(req("POST", `/v1/conversations/${v.conv}/runs`, v.token, { content: "Che orari avete?" }), 202);
        const status = async () => (await sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${run.id}`)[0]!.status;
        await expect.poll(status).toBe("running");
        await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id }, 200, anna.token);
        await expect.poll(status, { timeout: 5000 }).toBe("cancelled");
      } finally {
        await admin("PATCH", `/assistants/${org.assistantId}`, { modelAlias: "standard" });
      }
    });

    it("the row says it was passed only while it is that person's by that pass", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const v = await inCharge(anna);
      await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id }, 200, anna.token);
      expect((await shown(v.conv)).passed).toMatchObject({ by: "Anna" });
      // Handed back, and taken by the same person: theirs by themselves.
      await admin("POST", `/conversations/${v.conv}/release`, { resolve: false, ifAssignment: (await shown(v.conv)).assignment }, 200, bruno.token);
      expect((await admin("POST", `/conversations/${v.conv}/assign`, {}, 200, bruno.token)).passed).toBeUndefined();
      expect((await listed(v.conv, bruno.token))!.passed).toBeUndefined();
    });

    it("«No reminder»: nobody is told that it is not open; the row still says so", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      for (const p of [anna, bruno]) await computer(p);
      const saved = await admin("GET", "/handoff-mail");
      await admin("PUT", "/handoff-mail", { addresses: saved.addresses, reminderMinutes: null });
      try {
        const v = await inCharge(anna);
        await told();
        await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id }, 200, anna.token);
        expect((await told(true)).map((a) => [a.who, a.kind])).toEqual([["Bruno", "passed"]]);
        expect((await shown(v.conv)).passed).toMatchObject({ opened: false });
      } finally {
        await admin("PUT", "/handoff-mail", { addresses: saved.addresses, reminderMinutes: saved.reminderMinutes });
      }
    });

    it("disabled or removed right after: it goes back to its queue, and its history says so", async () => {
      const [anna, bruno, carla] = [await person("Anna"), await person("Bruno"), await person("Carla")];
      for (const [who, leave] of [[bruno, (id: string) => admin("PATCH", `/users/${id}`, { disabled: true })], [carla, (id: string) => admin("DELETE", `/users/${id}`, undefined, 204)]] as const) {
        const v = await inCharge(anna);
        await admin("POST", `/conversations/${v.conv}/transfer`, { userId: who.id }, 200, anna.token);
        await leave(who.id);
        expect(await returnLeftRequests({ sql, bus: s.bus, log })).toBe(1);
        expect(await shown(v.conv)).toMatchObject({ mode: "assistant", assignee: null });
        expect((await admin("GET", `/conversations/${v.conv}/teams`)).map((e: { kind: string; to?: { id: string | null; name: string } }) => [e.kind, e.to?.name, e.to?.id])).toEqual([
          ["passed", who.name, who.id],
          // By id too, as two people may have one name; a removed person has none.
          ["returned", who.name, who === bruno ? bruno.id : null],
        ]);
        expect((await audit(v.conv)).find((e) => e.action === "conversations.release")!.changes).toMatchObject({ resolve: false, hadBy: who === bruno ? bruno.id : null });
      }
    });

    it("lists the colleagues who may answer: who is there, and how many requests each one has", async () => {
      const [anna, bruno, carla] = [await person("Anna"), await person("Bruno"), await person("Carla")];
      await person("Vera", "viewer");
      await person("Elio", "agent", { sites: [sites.second!] });
      await sql`UPDATE console_users SET away_since = now() WHERE id = ${bruno.id}`;
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '3 hours' WHERE user_id = ${anna.id}`;
      const v = await inCharge(bruno);
      await inCharge(bruno);
      // Not one that earlier versions closed without taking it from who had it.
      await sql`UPDATE conversations SET mode = 'assistant', handoff_resolved_at = now() WHERE id = ${(await inCharge(bruno)).conv}`;
      expect(await admin("GET", `/conversations/${v.conv}/colleagues`)).toEqual([
        { id: carla.id, name: "Carla", state: "available", handling: 0 },
        { id: bruno.id, name: "Bruno", state: "away", handling: 2 },
        { id: anna.id, name: "Anna", state: "offline", handling: 0 },
      ]);
      // Two of the same name are told apart.
      const second = await person("Carla");
      const carlas = ((await admin("GET", `/conversations/${v.conv}/colleagues`)) as { id: string; name: string }[]).filter((p) => p.name.startsWith("Carla"));
      expect(carlas.map((p) => p.id).sort()).toEqual([carla.id, second.id].sort());
      for (const p of carlas) expect(p.name).toMatch(/^Carla \(carla-\w+@example\.org\)$/);
    });

    it("the console offers it only where somebody else answers", async () => {
      const small = await organization("Ente piccolo");
      const alone = await person("Anna", "agent", { org: small });
      const colleagues = async (who: Person) => (await admin("GET", "/me", undefined, 200, who.token)).colleagues;
      const viewer = await person("Vera", "viewer", { org: small });
      expect(await colleagues(alone)).toBe(false);
      const bruno = await person("Bruno", "agent", { org: small });
      expect([await colleagues(alone), await colleagues(viewer)]).toEqual([true, false]);
      await admin("PATCH", `/users/${bruno.id}`, { disabled: true }, 200, small.key);
      expect(await colleagues(alone)).toBe(false);
    });
  });

  describe("notes among colleagues", () => {
    it("are written at any time and read by the team, and never leave it", async () => {
      await admin("POST", "/webhooks", { url: "https://hooks.example.org/y", events: ["handoff.requested", "message.received", "conversation.resolved"] }, 201).catch(() => null);
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const v = await conversation();
      const write = (who: Person, content: string, more: object = {}) => admin("POST", `/conversations/${v.conv}/notes`, { content, ...more }, 201, who.token);
      await write(anna, `${SECRET} prima di ogni richiesta`);
      await ask(v);
      await admin("POST", `/conversations/${v.conv}/assign`, {}, 200, anna.token);
      await write(bruno, `${SECRET} mentre risponde Anna`);
      await says(v, "Grazie");
      await closes(anna, v.conv);
      const last = await write(anna, `${SECRET} dopo la chiusura`);
      expect(last).toMatchObject({ author: { id: anna.id, name: "Anna" }, content: `${SECRET} dopo la chiusura`, mentions: [], deletable: true });
      const notes = await admin("GET", `/conversations/${v.conv}/notes`, undefined, 200, bruno.token);
      expect(notes.map((n: { content: string; deletable: boolean }) => [n.content, n.deletable])).toEqual([[`${SECRET} prima di ogni richiesta`, false], [`${SECRET} mentre risponde Anna`, true], [`${SECRET} dopo la chiusura`, false]]);
      // Nothing about the request changed.
      expect(await shown(v.conv)).toMatchObject({ mode: "assistant", handoffRequestedAt: expect.any(String) });
      // Asked again: the request's webhook, with its transcript and summary, is written now.
      await ask(v);
      const subject = (await shown(v.conv)).subjectId as string;
      const file = async (q: string) => (await req("GET", `/v1/admin/conversations/export?${q}`, org.key)).text();
      const out = {
        visitor: [await json(req("GET", `/v1/conversations/${v.conv}`, v.token), 200), await json(req("GET", `/v1/conversations/${v.conv}/messages`, v.token), 200)],
        events: await sql`SELECT * FROM conversation_events WHERE conversation_id = ${v.conv}`,
        messages: [await admin("GET", `/conversations/${v.conv}/messages`), await sql`SELECT * FROM messages WHERE conversation_id = ${v.conv}`],
        jobs: await sql`SELECT * FROM jobs`,
        exports: [await file("days=30"), await file("days=30&format=csv"), await file(`subjectId=${encodeURIComponent(subject)}`)],
        audit: await sql`SELECT * FROM audit_log`,
      };
      for (const [where, what] of Object.entries(out)) expect(JSON.stringify(what), where).not.toContain(SECRET);
      expect(out.exports[2]).toContain(v.conv);
      expect((await audit(v.conv)).filter((e) => e.action.includes("notes")).map((e) => e.changes)).toContainEqual({ characters: `${SECRET} dopo la chiusura`.length });
      // Gone with the conversation.
      await admin("DELETE", `/conversations/${v.conv}`, undefined, 204);
      expect((await sql`SELECT 1 FROM conversation_notes WHERE conversation_id = ${v.conv}`).length).toBe(0);
    });

    it("a data access export says how many there are about that visitor", async () => {
      const anna = await person("Anna");
      const [v, w] = [await request(), await request()];
      for (const conv of [v.conv, v.conv, w.conv]) await admin("POST", `/conversations/${conv}/notes`, { content: "Sentito al telefono" }, 201, anna.token);
      const notes = async (conv: string, format = "ndjson") =>
        (await req("GET", `/v1/admin/conversations/export?format=${format}&subjectId=${encodeURIComponent((await shown(conv)).subjectId)}`, org.key)).headers.get("internal-notes");
      expect([await notes(v.conv), await notes(v.conv, "csv"), await notes(w.conv), await notes((await request()).conv)]).toEqual(["2", "2", "1", "0"]);
      // Those on the sites the caller works on.
      const second = await request(sites.second);
      await admin("POST", `/conversations/${second.conv}/notes`, { content: "Sentito al telefono" }, 201, anna.token);
      await sql`UPDATE conversations SET subject_id = (SELECT subject_id FROM conversations WHERE id = ${v.conv}) WHERE id = ${second.conv}`;
      const limited = await person("Lina", "analyst", { sites: [org.widgetId] });
      const about = async (token: string) =>
        (await req("GET", `/v1/admin/conversations/export?format=ndjson&subjectId=${encodeURIComponent((await shown(v.conv)).subjectId)}`, token)).headers.get("internal-notes");
      expect([await about(org.key), await about(limited.token)]).toEqual(["3", "2"]);
      // Only for one visitor's data.
      expect((await req("GET", "/v1/admin/conversations/export?days=30", org.key)).headers.get("internal-notes")).toBeNull();
    });

    it("name colleagues who may answer: they are told without the text, and their list says so until they have read it", async () => {
      const [anna, bruno, carla, viewer] = [await person("Anna"), await person("Bruno"), await person("Carla"), await person("Vera", "viewer")];
      for (const p of [anna, bruno, carla]) await computer(p);
      const v = await inCharge(anna);
      await seen(bruno, v.conv);
      await told();
      const refused = await admin("POST", `/conversations/${v.conv}/notes`, { content: "Vedi tu?", mentionIds: [viewer.id] }, 400, anna.token);
      expect(refused.error.details).toMatchObject({ reason: "person_cannot_answer" });
      const note = await admin("POST", `/conversations/${v.conv}/notes`, { content: `Vedi tu? ${SECRET}`, mentionIds: [bruno.id, anna.id, bruno.id] }, 201, anna.token);
      expect(note.mentions).toEqual([{ id: anna.id, name: "Anna" }, { id: bruno.id, name: "Bruno" }]);
      const n = (await shown(v.conv)).requestNumber;
      expect(await told()).toEqual([{ who: "Bruno", kind: "mention", title: "Un collega ti ha menzionato in una nota", body: `n. ${n} · Sito main`, conversationId: v.conv, view: "active" }]);
      expect(await listed(v.conv, bruno.token)).toMatchObject({ mentioned: true });
      expect((await listed(v.conv, carla.token))!.mentioned).toBeUndefined();
      expect((await listed(v.conv, org.key))!.mentioned).toBeUndefined();
      await seen(bruno, v.conv);
      expect((await listed(v.conv, bruno.token))!.mentioned).toBeUndefined();
      // Deleted before the alert goes: nobody is told.
      const second = await admin("POST", `/conversations/${v.conv}/notes`, { content: "Anche tu", mentionIds: [carla.id] }, 201, anna.token);
      await admin("DELETE", `/conversations/${v.conv}/notes/${second.id}`, undefined, 204, anna.token);
      expect(await told()).toEqual([]);
      expect((await listed(v.conv, carla.token))!.mentioned).toBeUndefined();
      // Somebody who may no longer answer when the alert goes is not told.
      await admin("POST", `/conversations/${v.conv}/notes`, { content: "E voi?", mentionIds: [bruno.id, carla.id] }, 201, anna.token);
      // Their browser still signed in, as in the moment before the change signs it out.
      await sql`UPDATE console_users SET widget_scope = ${[sites.second!]} WHERE id = ${carla.id}`;
      expect((await told()).map((a) => [a.who, a.kind])).toEqual([["Bruno", "mention"]]);
    });

    it("beside a conversation being deleted: not there any more, never a server error", async () => {
      const v = await request();
      let commit!: () => void;
      const held = new Promise<void>((ok) => (commit = ok));
      let deleted!: () => void;
      const started = new Promise<void>((ok) => (deleted = ok));
      const deletion = sql.begin(async (tx) => {
        await tx`DELETE FROM conversations WHERE id = ${v.conv}`;
        deleted();
        await held;
      });
      await started;
      const writing = json(req("POST", `/v1/admin/conversations/${v.conv}/notes`, org.key, { content: "una" }), 404);
      await new Promise((ok) => setTimeout(ok, 300));
      commit();
      await deletion;
      expect((await writing).error.code).toBe("not_found");
    });

    it("as many as work needs: 120 in ten minutes for each person, then the time to wait", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const v = await request();
      const path = `/v1/admin/conversations/${v.conv}/notes`;
      for (let i = 0; i < 120; i++) await s.limiter.hit(`note:by:${anna.id}`, 120, 600);
      const refused = await req("POST", path, anna.token, { content: "ancora" });
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
      // A colleague writes all the same.
      await json(req("POST", path, bruno.token, { content: "una" }), 201);
      expect(await admin("GET", `/conversations/${v.conv}/notes`)).toHaveLength(1);
    });

    it("mask personal data when the assistant does, and hold at most 2000 characters", async () => {
      const anna = await person("Anna");
      const v = await request();
      const write = (content: string, status = 201) => admin("POST", `/conversations/${v.conv}/notes`, { content }, status, anna.token);
      expect((await write("Scrivere a mario.rossi@example.org")).content).toContain("mario.rossi@example.org");
      await admin("PATCH", `/assistants/${org.assistantId}`, { redactPii: true });
      try {
        expect((await write("Scrivere a mario.rossi@example.org")).content).toBe("Scrivere a [email]");
      } finally {
        await admin("PATCH", `/assistants/${org.assistantId}`, { redactPii: false });
      }
      await write("x".repeat(2000));
      await write("x".repeat(2001), 400);
      await write("   ", 400);
    });

    it("are read by who reads conversations, written by who answers, deleted by their author or an administrator, on one's own sites", async () => {
      const [anna, bruno, reader, viewer, boss, elsewhere] = [await person("Anna"), await person("Bruno"), await person("Lina", "editor"), await person("Vera", "viewer"), await person("Olga", "admin"), await person("Elio", "agent", { sites: [sites.second!] })];
      const v = await request();
      const path = `/conversations/${v.conv}/notes`;
      const [one, two] = [await admin("POST", path, { content: "una" }, 201, anna.token), await admin("POST", path, { content: "due" }, 201, anna.token)];
      expect(await admin("GET", path, undefined, 200, reader.token)).toHaveLength(2);
      await admin("GET", path, undefined, 403, viewer.token);
      await admin("POST", path, { content: "tre" }, 403, reader.token);
      await admin("DELETE", `${path}/${one.id}`, undefined, 403, reader.token);
      await admin("GET", `/conversations/${v.conv}/colleagues`, undefined, 403, reader.token);
      await admin("DELETE", `${path}/${one.id}`, undefined, 404, bruno.token);
      for (const [method, body] of [["GET", undefined], ["POST", { content: "tre" }]] as const) await admin(method, path, body, 404, elsewhere.token);
      await admin("DELETE", `${path}/${one.id}`, undefined, 404, elsewhere.token);
      const other = await organization("Ente vicino");
      await admin("GET", path, undefined, 404, other.key);
      await admin("DELETE", `${path}/${one.id}`, undefined, 404, other.key);
      // A note of one conversation is not reached through another's.
      await admin("DELETE", `/conversations/${(await request()).conv}/notes/${one.id}`, undefined, 404, anna.token);
      await admin("DELETE", `${path}/${one.id}`, undefined, 204, anna.token);
      await admin("DELETE", `${path}/${two.id}`, undefined, 204, boss.token);
      expect(await admin("GET", path)).toEqual([]);
      // The log says of which conversation each was, and whose.
      expect((await sql`SELECT target_id, actor_id, changes FROM audit_log WHERE action = 'notes.delete' AND target_id IN ${sql([one.id, two.id])} ORDER BY at, id`).map((r) => ({ ...r }))).toEqual([
        { target_id: one.id, actor_id: anna.id, changes: { conversationId: v.conv, author: anna.id } },
        { target_id: two.id, actor_id: boss.id, changes: { conversationId: v.conv, author: anna.id } },
      ]);
      // A removed person's notes stay, under their name.
      await admin("POST", path, { content: "quattro", mentionIds: [bruno.id] }, 201, anna.token);
      await admin("DELETE", `/users/${anna.id}`, undefined, 204);
      await admin("DELETE", `/users/${bruno.id}`, undefined, 204);
      expect(await admin("GET", path)).toMatchObject([{ author: { id: anna.id, name: "Anna" }, content: "quattro", mentions: [] }]);
    });
  });

  describe("a request in charge", () => {
    it("says since when the visitor waits for an answer; the greeting sent by itself is none", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const v = await request();
      expect((await shown(v.conv)).unansweredSince).toBeNull();
      const taken = await admin("POST", `/conversations/${v.conv}/assign`, {}, 200, anna.token);
      expect((await sql`SELECT 1 FROM messages WHERE conversation_id = ${v.conv} AND author_name = 'Anna'`).length, "she said hello").toBe(1);
      expect(taken.unansweredSince).toBe(taken.handoffRequestedAt);
      await admin("POST", `/conversations/${v.conv}/reply`, { content: "Eccomi" }, 201, anna.token);
      expect((await shown(v.conv)).unansweredSince).toBeNull();
      const first = await says(v, "Ho un'altra domanda");
      await says(v, "C'è qualcuno?");
      const since = (await shown(v.conv)).unansweredSince;
      const [m] = await sql<{ created_at: Date }[]>`SELECT created_at FROM messages WHERE id = ${first.id ?? first.message?.id}`;
      expect(since).toBe(m!.created_at.toISOString());
      // Passed on, the visitor has waited just as long.
      await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id }, 200, anna.token);
      expect((await shown(v.conv)).unansweredSince).toBe(since);
      await closes(bruno, v.conv);
      expect((await shown(v.conv)).unansweredSince).toBeNull();
    });

    describe("since when the visitor waits, whatever happened to the request", () => {
      type V = { token: string; conv: string };
      let anna: Person;
      let bruno: Person;
      let teamId: string;
      beforeEach(async () => {
        [anna, bruno] = [await person("Anna"), await person("Bruno")];
        teamId = (await admin("POST", "/teams", { name: `Ufficio ${Math.random()}`, description: "", hours: null, contacts: null, memberIds: [anna.id, bruno.id] }, 201)).id;
        return async () => void (await admin("DELETE", `/teams/${teamId}`, undefined, 204));
      });
      /** `hours` go by: everything about the conversation is that much older. */
      const later = async (conv: string, hours: number) => {
        const back = (table: string, key: string, ...columns: string[]) =>
          sql.unsafe(`UPDATE ${table} SET ${columns.map((c) => `${c} = ${c} - interval '${hours} hours'`).join(", ")} WHERE ${key} = $1`, [conv]);
        await back("messages", "conversation_id", "created_at");
        await back("request_numbers", "conversation_id", "closed_at", "moved_at", "waits_since");
        await back("team_events", "conversation_id", "created_at");
        await back("handoff_waits", "conversation_id", "requested_at", "expires_at");
        await back("conversations", "id", "handoff_at", "handoff_asked_at", "handoff_notified_at", "handoff_transferred_at", "handoff_released_at", "handoff_resolved_at",
          "handoff_expired_at", "handoff_cancelled_at", "handoff_wait_ended_at", "assigned_at");
      };
      const assistantAnswers = async (v: V) => {
        const { run } = await json(req("POST", `/v1/conversations/${v.conv}/runs`, v.token, { content: "Che orari avete?" }), 202);
        await expect.poll(async () => (await sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${run.id}`)[0]!.status, { timeout: 10_000 }).toBe("completed");
      };
      const release = async (v: V, resolve: boolean) => void (await admin("POST", `/conversations/${v.conv}/release`, { resolve }));
      let holder: Person;
      const takes = (v: V, who: Person) => admin("POST", `/conversations/${v.conv}/assign`, {}, 200, (holder = who).token);
      /** A message as it stands in the table: now, or so many milliseconds after the take-over. */
      const written = async (v: V, role: "user" | "assistant", status: string, after?: number) => {
        const id = `msg_${role}_${Math.random().toString(36).slice(2)}`;
        await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, created_at)
          SELECT ${id}, tenant_id, id, ${role}, 'Che orari avete?', ${status}, ${after === undefined ? sql`clock_timestamp()` : sql`assigned_at + ${`${after} milliseconds`}::interval`} FROM conversations WHERE id = ${v.conv}`;
        return id;
      };
      /** What can happen; a number: that many hours go by. */
      const steps: Record<string, (v: V) => Promise<unknown>> = {
        asks: ask,
        "Anna takes it": (v) => takes(v, anna),
        "Bruno takes it": (v) => takes(v, bruno),
        "Bruno takes it from Anna": (v) => admin("POST", `/conversations/${v.conv}/assign`, { force: true }, 200, (holder = bruno).token),
        "the team answers": (v) => admin("POST", `/conversations/${v.conv}/reply`, { content: "Ecco" }, 201, holder.token),
        "the visitor writes": (v) => says(v, "E il modulo?"),
        "the assistant answers": assistantAnswers,
        // Asked just before the take-over, answered while it was being written: the answer is later than it.
        "an answer of the assistant crossed it": async (v) => {
          for (const [i, role] of (["user", "assistant"] as const).entries()) await written(v, role, "complete", i + 5);
        },
        "Bruno takes it while the assistant writes": async (v) => {
          await written(v, "user", "complete");
          const half = await written(v, "assistant", "streaming");
          await takes(v, bruno);
          await sql`UPDATE messages SET status = 'cancelled' WHERE id = ${half}`;
        },
        "passed to Bruno": (v) => admin("POST", `/conversations/${v.conv}/transfer`, { userId: (holder = bruno).id }),
        "moved to a group": (v) => admin("POST", `/conversations/${v.conv}/transfer`, { teamId }),
        "moved to the general queue": (v) => admin("POST", `/conversations/${v.conv}/transfer`, { teamId: null }),
        "Anna may no longer answer": async () => {
          await admin("PATCH", `/users/${anna.id}`, { disabled: true });
          expect(await returnLeftRequests({ sql, bus: s.bus, log })).toBe(1);
        },
        "handed back": (v) => release(v, false),
        closed: (v) => release(v, true),
        "the visitor gives up": (v) => json(req("POST", `/v1/conversations/${v.conv}/handoff/cancel`, v.token, {}), 200),
        "nobody comes in time": async (v) => {
          await sql`UPDATE handoff_waits SET expires_at = now() - interval '1 second' WHERE conversation_id = ${v.conv}`;
          await expireWaits({ sql, bus: s.bus, log });
          expect((await shown(v.conv)).handoffEnded).toBe("expired");
        },
      };
      const answered = ["asks", "Anna takes it", "the team answers"];
      const writtenAgain = [...answered, "the visitor writes", 3];
      it.each<[string, (string | number)[], number | null]>([
        ["from the request, whatever the assistant says meanwhile", ["asks", 1, "the assistant answers", 1, "Anna takes it"], 2],
        ["after the team's answer, from the visitor's oldest message", [...writtenAgain, "the visitor writes", 1], 4],
        ["taken by a colleague, who says hello: still from that message", [...writtenAgain, "Bruno takes it from Anna", 1], 4],
        ["moved to a group: still from that message", [...writtenAgain, "moved to a group", 1, "Bruno takes it"], 4],
        ["back in its queue by itself: still from that message", [...writtenAgain, "Anna may no longer answer", 1, "Bruno takes it"], 4],
        ["moved before anybody answered: still from the request", ["asks", 2, "Anna takes it", 1, "moved to a group", 1, "Bruno takes it"], 4],
        ["moved again while it waits: still from the request", ["asks", 2, "Anna takes it", 1, "moved to a group", 1, "moved to the general queue", 1, "Bruno takes it"], 5],
        ["back in its queue by itself before anybody answered: still from the request", ["asks", 2, "Anna takes it", 1, "Anna may no longer answer", 1, "Bruno takes it"], 4],
        ["back in its queue by itself after days without a word: still from the request", ["asks", 1, "Bruno takes it", 1, "moved to a group", 1, "Anna takes it", 80, "Anna may no longer answer", 1, "Bruno takes it"], 84],
        ["moved twice before anybody answered: still from the request", ["asks", 1, "Anna takes it", "moved to a group", 1, "Bruno takes it", "moved to the general queue", 1, "Anna takes it"], 3],
        ["answered, then moved twice: from the first move", [...answered, 1, "moved to a group", 2, "Bruno takes it", 1, "moved to the general queue", 1, "Anna takes it"], 4],
        ["asked again after a hand-back, then moved: from the new request", [...answered, "handed back", 5, "asks", 1, "Bruno takes it", 1, "moved to a group", 1, "Anna takes it"], 3],
        ["handed back and answered by the assistant, joined and moved: from the move", ["asks", 1, "Anna takes it", "handed back", "the assistant answers", 5, "Bruno takes it", 1, "moved to a group", 1, "Anna takes it"], 1],
        ["moved, closed and asked for again: from the new request", ["asks", 1, "Anna takes it", "moved to a group", 1, "Bruno takes it", "closed", 5, "asks", 1, "Anna takes it"], 1],
        ["asked again after a hand-back, moved while it waits: from the new request", [...answered, "handed back", 5, "asks", 1, "moved to a group", 1, "Bruno takes it"], 2],
        ["answered, then moved: from the move", ["asks", 2, "Anna takes it", "the team answers", 1, "moved to a group", 1, "Bruno takes it"], 1],
        ["handed back and answered by the assistant: nobody waits", [...answered, "handed back", 1, "the assistant answers", 5, "Bruno takes it"], null],
        ["handed back without a word, then answered by the assistant: nobody waits", ["asks", 1, "Anna takes it", "handed back", 1, "the assistant answers", 5, "Bruno takes it"], null],
        ["handed back without a word: from the request", ["asks", 1, "Anna takes it", "handed back", 1, "Bruno takes it"], 2],
        ["closed, the assistant answered since: nobody waits", [...answered, "closed", 48, "the assistant answers", 240, "Bruno takes it"], null],
        ["closed after a thank you: nobody waits", [...answered, "the visitor writes", "closed", 48, "Bruno takes it"], null],
        ["closed without an answer: nobody waits", ["asks", "Anna takes it", "closed", 48, "Bruno takes it"], null],
        ["closed, joined again, the visitor writes: from that message", ["asks", "Anna takes it", "closed", 48, "Bruno takes it", "the visitor writes", 1], 1],
        ["closed, joined again and moved: from the move", ["asks", "Anna takes it", "closed", 48, "Bruno takes it", 2, "moved to a group", 1, "Anna takes it"], 1],
        ["closed after a thank you and asked for again: from the new request", [...answered, "the visitor writes", "closed", 30, "asks", 1, "Bruno takes it"], 1],
        ["given up: nobody waits", ["asks", 1, "the visitor gives up", 1, "Bruno takes it"], null],
        ["nobody came in time: from the request", ["asks", 1, "nobody comes in time", 1, "Bruno takes it"], 2],
        ["nobody came in time, the assistant answered: nobody waits", ["asks", 1, "nobody comes in time", 1, "the assistant answers", 1, "Bruno takes it"], null],
        ["nobody came in time, the assistant answered, the visitor writes: from that message", ["asks", 1, "nobody comes in time", 1, "the assistant answers", 1, "Bruno takes it", "the visitor writes", 1], 1],
        ["answered by the assistant after a hand-back, handed back again: nobody waits", ["asks", 1, "Anna takes it", "handed back", 1, "the assistant answers", 1, "Bruno takes it", 1, "handed back", 1, "Anna takes it"], null],
        ["answered by the assistant as it is taken: from the request", ["asks", 1, "Anna takes it", "an answer of the assistant crossed it", 1], 2],
        ["answered by the assistant as it is taken, then passed on: from the request", ["asks", 1, "Anna takes it", "an answer of the assistant crossed it", 1, "passed to Bruno", 1], 3],
        ["answered by the assistant as it is taken, then taken by a colleague: from the request", ["asks", 1, "Anna takes it", "an answer of the assistant crossed it", 1, "Bruno takes it from Anna", 1], 3],
        ["answered by the assistant as it is taken, then handed back: from the request", ["asks", 1, "Anna takes it", "an answer of the assistant crossed it", 1, "handed back", 1, "Bruno takes it"], 3],
        ["answered by the assistant as it is taken, then moved: from the request", ["asks", 1, "Anna takes it", "an answer of the assistant crossed it", 1, "moved to a group", 1, "Bruno takes it"], 3],
        ["handed back, taken while the assistant writes: from what the visitor asked it", [...answered, "handed back", 2, "Bruno takes it while the assistant writes", 1], 1],
        ["joined unasked: nobody waits", ["the assistant answers", 2, "Anna takes it"], null],
        ["joined unasked, the visitor writes: from that message", ["the assistant answers", 2, "Anna takes it", "the visitor writes", 1], 1],
        ["joined unasked, then moved: from the move", ["Anna takes it", 3, "moved to a group", 4, "Bruno takes it", 1], 5],
        ["joined unasked, moved twice: from the first move", ["Anna takes it", 3, "moved to a group", 2, "Bruno takes it", 1, "moved to the general queue", 1, "Anna takes it"], 4],
        ["joined unasked, back in its queue by itself: from the return", ["Anna takes it", 3, "Anna may no longer answer", 2, "Bruno takes it"], 2],
        ["joined unasked, the visitor writes, then moved: from that message", ["Anna takes it", 2, "the visitor writes", 2, "moved to a group", 1, "Bruno takes it", 1], 4],
      ])("%s", async (_, what, hours) => {
        const v = await conversation();
        for (const w of what) await (typeof w === "number" ? later(v.conv, w) : steps[w]!(v));
        const { mode, unansweredSince } = await shown(v.conv);
        expect(mode).toBe("human");
        expect(unansweredSince && Math.round((Date.now() - Date.parse(unansweredSince)) / 36e5)).toBe(hours);
        expect((await listed(v.conv, org.key))!.unansweredSince).toBe(unansweredSince);
      });

      it.each([["from a colleague", ["asks", "Anna takes it"], true], ["from the queue", ["asks"], false]] as const)(
        "a greeting written while a hand-back waited for its turn answers nobody: taken %s", async (_, before, force) => {
          const v = await conversation();
          for (const w of before) await steps[w]!(v);
          // Both are begun while somebody else holds the request, so that Bruno's comes first and the hand-back began before his greeting.
          const inLine = async () => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0]!.n;
          const hold = await sql.reserve();
          const calls: Promise<unknown>[] = [];
          try {
            await hold`BEGIN`;
            await hold`SELECT 1 FROM conversations WHERE id = ${v.conv} FOR UPDATE`;
            for (const call of [() => admin("POST", `/conversations/${v.conv}/assign`, { force }, 200, bruno.token), () => release(v, false)]) {
              calls.push(call());
              await expect.poll(inLine).toBe(calls.length);
            }
          } finally {
            await hold`COMMIT`;
            hold.release();
          }
          await Promise.all(calls);
          const [greeted] = await sql`SELECT m.created_at > c.handoff_released_at AS later FROM conversations c JOIN messages m ON m.conversation_id = c.id AND m.author_name = 'Bruno' WHERE c.id = ${v.conv}`;
          expect(greeted!.later).toBe(true);
          await takes(v, await person("Carla"));
          const now = await shown(v.conv);
          expect(now.unansweredSince).toBe(now.handoffRequestedAt);
        });

      it("a return, a move and a take-over write the wait of their own request alone", async () => {
        const play = async (v: V, what: (string | number)[]) => {
          for (const w of what) await (typeof w === "number" ? later(v.conv, w) : steps[w]!(v));
        };
        const [theirs, v] = [await conversation(), await conversation()];
        await play(theirs, ["asks", 2, "Bruno takes it", "moved to a group", 1, "Bruno takes it"]);
        const kept = async () => [(await shown(theirs.conv)).unansweredSince, ...(await sql`SELECT closed_at, moved_at, waits_since FROM request_numbers WHERE conversation_id = ${theirs.conv}`)];
        const before = await kept();
        await play(v, ["asks", 1, "Anna takes it", "Anna may no longer answer", 1, "Bruno takes it", "moved to a group", 1, "Bruno takes it", "closed", 1, "Bruno takes it"]);
        expect(await kept()).toEqual(before);
      });
    });

    it("waits since the request also when the assistant answers at the moment somebody takes it", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const all = await Promise.all(Array.from({ length: 24 }, () => request()));
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      // The question first or the take-over first, from 0 to 11 ms apart.
      await Promise.all(all.map(async (v, i) => {
        const ms = Math.floor(i / 2);
        await Promise.all([
          wait(i % 2 ? ms : 0).then(async () => expect([202, 409]).toContain((await req("POST", `/v1/conversations/${v.conv}/runs`, v.token, { content: "Che orari avete?" })).status)),
          wait(i % 2 ? 0 : ms).then(() => admin("POST", `/conversations/${v.conv}/assign`, {}, 200, anna.token)),
        ]);
      }));
      const ids = all.map((v) => v.conv);
      await expect.poll(async () => (await sql`SELECT 1 FROM runs WHERE conversation_id IN ${sql(ids)} AND status IN ('queued', 'running')`).length, { timeout: 20_000 }).toBe(0);
      const since = async () => Promise.all(ids.map(async (id) => ((c) => c.unansweredSince === c.handoffRequestedAt)(await shown(id))));
      expect(await since()).toEqual(ids.map(() => true));
      for (const id of ids) await admin("POST", `/conversations/${id}/transfer`, { userId: bruno.id }, 200, anna.token);
      expect(await since()).toEqual(ids.map(() => true));
    });

    it("says the whole name of who has it only where a colleague goes by the same one, in the same organization", async () => {
      const [first, second, anna] = [await person("Marco Rossi"), await person("Marco Bianchi"), await person("Anna Verdi")];
      const [hers, his] = [await inCharge(anna), await inCharge(first)];
      for (const read of [(conv: string) => shown(conv), (conv: string) => listed(conv, anna.token)]) {
        expect((await read(his.conv))!.assignee).toEqual({ id: first.id, name: "Marco", fullName: "Marco Rossi" });
        expect((await read(hers.conv))!.assignee).toEqual({ id: anna.id, name: "Anna" });
      }
      // The name set for visitors counts, not the account's; a colleague who may no longer sign in does not, nor another organization's.
      await sql`UPDATE console_users SET public_name = 'Sportello' WHERE id = ${second.id}`;
      expect((await shown(his.conv)).assignee).toEqual({ id: first.id, name: "Marco" });
      await sql`UPDATE console_users SET public_name = NULL, disabled = true WHERE id = ${second.id}`;
      expect((await shown(his.conv)).assignee).toEqual({ id: first.id, name: "Marco" });
      await person("Marco Neri", "agent", { org: await organization("Ente vicino") });
      expect((await shown(his.conv)).assignee).toEqual({ id: first.id, name: "Marco" });
    });

    it("tells only the person who has it that there is something they have not read", async () => {
      const [anna, bruno] = [await person("Anna"), await person("Bruno")];
      const v = await inCharge(anna);
      const unread = async (token: string) => (await listed(v.conv, token))!.unread;
      expect(await unread(anna.token)).toBeUndefined();
      await says(v, "Buongiorno");
      expect(await unread(anna.token)).toBe(true);
      // A colleague and a key read nothing about it, and nothing about what Anna has read.
      expect(await unread(bruno.token)).toBeUndefined();
      expect(await unread(org.key)).toBeUndefined();
      await seen(anna, v.conv);
      expect(await unread(anna.token)).toBeUndefined();
      // Read, not answered: the visitor still waits.
      expect((await listed(v.conv, anna.token))!.unansweredSince).not.toBeNull();
      await says(v, "C'è qualcuno?");
      expect(await unread(anna.token)).toBe(true);
      // Bruno's now, who has read nothing of it.
      await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id }, 200, anna.token);
      expect([await unread(anna.token), await unread(bruno.token)]).toEqual([undefined, true]);
      expect(await listed(v.conv, bruno.token)).toMatchObject({ requestNumber: expect.any(Number) });
    });

    describe("opened for the first time by the colleague it was passed to: the open lists hear it", () => {
      type Heard = { id: string; conversationId: string; request?: boolean };
      const open: (() => Promise<unknown>)[] = [];
      beforeEach(() => async () => void (await Promise.all(open.splice(0).map((close) => close()))));
      /** The Inbox open at somebody's: what its stream says from here on, but for the changes of `quiet`, made to wait for. */
      const inbox = async (token: string, site = org) => {
        const res = await req("GET", "/v1/admin/conversations/events", token);
        expect(res.status).toBe(200);
        const all: Heard[] = [];
        const quiet = new Set<string>();
        const state = { ready: false, ended: false };
        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        open.push(() => reader.cancel().catch(() => {}));
        let text = "";
        void (async () => {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return void (state.ended = true);
            text += decoder.decode(value, { stream: true });
            state.ready ||= text.includes(": ready");
            for (const frame of text.split("\n\n").slice(0, -1)) {
              const data = /^data: (.*)$/m.exec(frame)?.[1];
              if (data) all.push(JSON.parse(data) as Heard);
            }
            text = text.slice(text.lastIndexOf("\n\n") + 2);
          }
        })().catch(() => {});
        await expect.poll(() => state.ready).toBe(true);
        return {
          state,
          all,
          /** All it has heard once what came before has surely come: two other requests, one after the other. */
          heard: async (widget = site.widgetId) => {
            for (let i = 0; i < 2; i++) {
              const { conv } = await request(widget);
              quiet.add(conv);
              await expect.poll(() => all.some((e) => e.conversationId === conv), { timeout: 10_000 }).toBe(true);
            }
            return all.filter((e) => !quiet.has(e.conversationId));
          },
        };
      };
      const passed = async (from: Person, to: Person, widget = org.widgetId) => {
        const v = await inCharge(from, widget);
        await admin("POST", `/conversations/${v.conv}/transfer`, { userId: to.id }, 200, from.token);
        return v;
      };
      const events = async (conv: string) => (await sql`SELECT 1 FROM conversation_events WHERE conversation_id = ${conv}`).length;

      it("once, with nothing else of it, and nobody but the lists", async () => {
        const [anna, bruno] = [await person("Anna"), await person("Bruno")];
        const v = await passed(anna, bruno);
        const hers = await inbox(anna.token);
        const before = await events(v.conv);
        expect((await listed(v.conv, anna.token))!.passed).toMatchObject({ opened: false });
        await seen(bruno, v.conv);
        const [first, ...more] = await hers.heard();
        expect(first).toEqual({ id: expect.stringMatching(/^opened_/), conversationId: v.conv, widgetId: org.widgetId, request: false, kind: "update" });
        expect(more).toEqual([]);
        expect((await listed(v.conv, anna.token))!.passed).toMatchObject({ opened: true });
        // Neither the visitor's page nor a channel follows it: no event of the conversation.
        expect(await events(v.conv)).toBe(before);
      });

      it("not again at the next readings, but again when it is passed again", async () => {
        const [anna, bruno] = [await person("Anna"), await person("Bruno")];
        const v = await passed(anna, bruno);
        await seen(bruno, v.conv);
        const hers = await inbox(anna.token);
        await seen(bruno, v.conv);
        await json(req("POST", "/v1/admin/me/reads", bruno.token, { conversationId: v.conv, at: new Date().toISOString() }), 200);
        expect(await hers.heard()).toEqual([]);
        await admin("POST", `/conversations/${v.conv}/transfer`, { userId: anna.id }, 200, bruno.token);
        await admin("POST", `/conversations/${v.conv}/transfer`, { userId: bruno.id }, 200, anna.token);
        await seen(bruno, v.conv);
        expect((await hers.heard()).filter((e) => e.id.startsWith("opened_"))).toHaveLength(1);
      });

      it("not for a request nobody passed, nor for somebody else who reads it, nor for what was seen before", async () => {
        const [anna, bruno] = [await person("Anna"), await person("Bruno")];
        const [own, waiting, v, answered] = [await inCharge(bruno), await request(), await passed(anna, bruno), await passed(anna, bruno)];
        // Taken without a greeting, which would count as an answer: only that nobody passed it keeps it quiet.
        await sql`DELETE FROM messages WHERE conversation_id = ${own.conv}`;
        await admin("POST", `/conversations/${answered.conv}/reply`, { content: "Eccomi" }, 201, bruno.token);
        const hers = await inbox(anna.token);
        await seen(bruno, own.conv);
        await seen(bruno, waiting.conv);
        await seen(anna, v.conv);
        await seen(bruno, answered.conv);
        // A page of Bruno's drawn before the request was passed to him.
        await json(req("POST", "/v1/admin/me/reads", bruno.token, { conversationId: v.conv, at: new Date(Date.now() - 3_600_000).toISOString() }), 200);
        expect(await hers.heard()).toEqual([]);
        expect((await listed(v.conv, anna.token))!.passed).toMatchObject({ opened: false });
      });

      it("only on the sites one works on, in one's own organization, while one still does", async () => {
        const other = await organization("Ente vicino");
        const [anna, bruno, second, neighbour, moved] = [
          await person("Anna"), await person("Bruno"), await person("Lina", "agent", { sites: [sites.second!] }), await person("Elio", "agent", { org: other }), await person("Olga"),
        ];
        const v = await passed(anna, bruno);
        const [hers, elsewhere, outside, left] = [await inbox(anna.token), await inbox(second.token), await inbox(neighbour.token, other), await inbox(moved.token)];
        await sql`UPDATE console_users SET widget_scope = ${[sites.second!]} WHERE id = ${moved.id}`;
        await seen(bruno, v.conv);
        // Whose sites changed meanwhile: the stream ends without a word.
        await expect.poll(() => left.state.ended, { timeout: 10_000 }).toBe(true);
        expect(left.all).toEqual([]);
        expect(await hers.heard()).toHaveLength(1);
        expect(await elsewhere.heard(sites.second)).toEqual([]);
        expect(await outside.heard()).toEqual([]);
      });

      it("nothing more of a batch once access changed while one of its writes waited for a slow connection", async () => {
        const anna = await person("Anna");
        const res = await req("GET", "/v1/admin/conversations/events", anna.token);
        const reader = res.body!.getReader();
        open.push(() => reader.cancel().catch(() => {}));
        const decoder = new TextDecoder();
        let text = "";
        const read = async () => {
          const { done, value } = await reader.read();
          if (value) text += decoder.decode(value, { stream: true });
          return !done;
        };
        while (!text.includes(": ready")) await read();
        await Promise.all(Array.from({ length: 30 }, (_, i) => s.bus.requestOpened({ id: `conv_slow${i}`, tenantId: org.id, widgetId: org.widgetId })));
        // The first has come; the page takes nothing more, and the next ones wait.
        while (!text.includes("opened_")) await read();
        await sql`UPDATE console_users SET disabled = true WHERE id = ${anna.id}`;
        await new Promise((r) => setTimeout(r, 600));
        const told = () => text.split("opened_").length - 1;
        while (told() < 10 && (await read()));
        expect(told()).toBeLessThan(10);
      });

      it("also at a list open on another server", async () => {
        const [anna, bruno] = [await person("Anna"), await person("Bruno")];
        const v = await passed(anna, bruno);
        const elsewhere = new RunEventBus(sql);
        await elsewhere.listen();
        const heard: unknown[] = [];
        elsewhere.onRequestOpened((o) => heard.push(o));
        await seen(bruno, v.conv);
        await expect.poll(() => heard, { timeout: 10_000 }).toEqual([{ key: expect.any(String), id: v.conv, tenantId: org.id, widgetId: org.widgetId }]);
      });
    });
  });
});

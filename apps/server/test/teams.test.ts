/**
 * Groups of people who answer requests (1.0.55): the groups through the API (checks, who may change them, the word for
 * them), the card's proposal and the visitor's choice, the request's group in the inbox and its filter, each group's
 * hours and contacts, a request moved to another group (waiting, or taken by a person) with its note, and the walls
 * between organizations; an assistant limited to some groups, the line of a request moved to a closed one, requests that
 * find their group by themselves and what the Inbox of one's own groups holds (1.0.56). Without groups everything is as
 * before. Needs TEST_DATABASE_URL (the schema is dropped and recreated) for all but the first ones; skipped otherwise.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AssistantInput } from "@m-ai-a/protocol";
import { changedFields } from "../src/assistants/versions.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, getAssistant, handoffOf, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { alertRecipients } from "../src/inbox/alerts.js";
import { hoursForTeam, mayOffer, offeredTeams } from "../src/inbox/teams.js";
import { LANGUAGES, messages } from "../src/i18n/messages.js";
import { whenText } from "../src/i18n/phrases.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { redactPii } from "../src/lib/pii.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { HANDOFF_TOOL, handoffToolFor, NO_TEAM } from "../src/runs/tools.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";
const HANDOFF = { enabled: true, message: "Un operatore ti risponderà al più presto.", url: "https://www.example.org/contatti", label: null };
const NO_CONTACTS = { url: null, phone: null, email: null };

/** A model that only keeps what it was asked. */
class Capture implements ChatModel {
  readonly id = "capture";
  readonly provider = "test";
  readonly model = "capture";
  requests: ChatRequest[] = [];
  /** The team it passes the next question on with (its handoff tool); empty: it names none; undefined: it answers. */
  team: string | undefined;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    // Only a turn that may pass on uses it: a title written in the meantime is asked without the tool.
    const team = req.tools?.some((t) => t.name === HANDOFF_TOOL) ? this.team : undefined;
    if (team !== undefined) this.team = undefined;
    if (team !== undefined) yield { type: "tool_call", call: { id: "call-1", name: HANDOFF_TOOL, input: { reason: "wants a person", ...(team && { team }) } } };
    else yield { type: "text", text: "Risposta." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe("the groups an assistant may offer (no database, 1.0.56)", () => {
  it("every group unless limited to some, none with an empty list, none while it does not ask first", () => {
    const h = { ...HANDOFF, confirm: true };
    expect([h, { ...h, teamIds: null }, { ...h, teamIds: ["team_a"] }, { ...h, teamIds: ["team_b"] }, { ...h, teamIds: [] }].map((x) => mayOffer(x, "team_a"))).toEqual([true, true, true, false, false]);
    // Settings saved before 1.0.47 hold neither field: they ask first, and offer every group.
    expect(mayOffer(HANDOFF, "team_a")).toBe(true);
    expect(mayOffer({ ...h, confirm: false }, "team_a")).toBe(false);
    expect(mayOffer({ ...h, confirm: false, teamIds: ["team_a"] }, "team_a")).toBe(false);
  });

  it("a version saved before the setting reads as every group: no change in the history until it is limited", () => {
    const { changeNote: _note, ...config } = AssistantInput.parse({ name: "A", handoff: HANDOFF });
    const saved = { ...config, handoff: HANDOFF };
    const now = (teamIds: string[] | null) => ({ ...config, handoff: { ...handoffOf(HANDOFF), teamIds } });
    expect(changedFields(saved, now(null))).toEqual([]);
    expect(changedFields(saved, now([]))).toEqual(["handoff"]);
  });
});

describe("a group's hours (no database)", () => {
  it("a group's own week keeps the organization's special days, except a day it sets itself", () => {
    const week = { mon: [{ from: "09:00", to: "12:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
    const general = { timeZone: "Europe/Rome", weekly: week, exceptions: [{ date: "2026-12-25", yearly: true, ranges: [], note: null }, { date: "2026-08-14", yearly: false, ranges: [], note: null }], outsideHours: "message" as const, message: "Torniamo presto" };
    const own = { timeZone: "Europe/Rome", weekly: week, exceptions: [{ date: "2026-08-14", yearly: false, ranges: [{ from: "09:00", to: "10:00" }], note: null }] };
    const h = hoursForTeam({ hours: own }, general as never)!;
    expect(h.exceptions.map((e) => [e.date, e.ranges.length])).toEqual([["2026-08-14", 1], ["2026-12-25", 0]]);
    expect([h.outsideHours, h.message]).toEqual(["message", "Torniamo presto"]);
    expect(hoursForTeam({ hours: null }, general as never)).toBe(general);
  });
});

type Ev = { type: string; data: Record<string, any> };

describe.skipIf(!DB)("groups of people who answer requests (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let otherTenant: string;
  let otherKey: string;
  let otherUserId: string;
  const people: Record<"tributi" | "anagrafe" | "viewer", { id: string; token: string }> = {} as never;
  const sites: Record<string, string> = {};
  const log = createLogger("silent");
  const capture = new Capture();

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; origin?: string | null } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(opts.origin === null ? {} : { origin: ORIGIN }),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number, token = adminKey) => json(req(method, `/v1/admin${path}`, { token, body, origin: null }), status);
  const session = async (site: string) =>
    (await json(req("POST", "/v1/sessions", { body: { widgetId: sites[site]!, anonymousId: `visitor-${Math.random().toString(36).slice(2)}-abcdefghijkl` } }), 201)).token as string;
  const conversation = async (token: string) => (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
  const ask = async (token: string, conv: string, content: string) => {
    const run = (await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202)).run.id as string;
    const text = await (await req("GET", `/v1/runs/${run}/events`, { token })).text();
    const events = text
      .split("\n\n")
      .map((f) => f.split("\n").find((l) => l.startsWith("data: ")))
      .filter((l): l is string => !!l)
      .map((l) => JSON.parse(l.slice(6)) as Ev);
    return { events, of: (type: string) => events.find((e) => e.type === type) };
  };
  const handoff = (token: string, conv: string, body: Record<string, unknown> = {}, status = 200) => json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body }), status);
  const contact = (token: string, conv: string, body: Record<string, unknown>, status = 200) => json(req("POST", `/v1/conversations/${conv}/handoff/contact`, { token, body }), status);
  const contactForm = (site: string, on: boolean) => admin("PATCH", `/widgets/${sites[site]!}`, { features: { feedback: true, sources: true, history: true, contactForm: on } }, 200);
  const ALL_DAY = [{ from: "00:00", to: "24:00" }];
  const openAllWeek = () =>
    admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }, outsideHours: "contact" } }, 200);
  /** A group closed all this week (one range in three days' time). */
  const closedHours = () => ({ timeZone: "UTC", weekly: {}, exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }] });
  const row = async (conv: string) =>
    (await sql<{ id: string; tenant_id: string; widget_id: string; mode: string; assignee_id: string | null; team_id: string | null }[]>`
      SELECT id, tenant_id, widget_id, mode, assignee_id, team_id FROM conversations WHERE id = ${conv}`)[0]!;
  const visitorConv = (token: string, conv: string) => json(req("GET", `/v1/conversations/${conv}`, { token }), 200);
  /** The conversation's newest stored event, and the conversations of its `conversation.updated` events after one (what open tabs get). */
  const lastEvent = async (conv: string) => Number((await sql<{ id: string }[]>`SELECT coalesce(max(id), 0) AS id FROM conversation_events WHERE conversation_id = ${conv}`)[0]!.id);
  const updatesSince = async (conv: string, id: number) =>
    (await sql<{ data: { conversation: Record<string, unknown> } }[]>`SELECT data FROM conversation_events WHERE conversation_id = ${conv} AND type = 'conversation.updated' AND id > ${id} ORDER BY id`).map((e) => e.data.conversation);
  const config = (site: string) => json(req("GET", `/v1/widgets/${sites[site]!}/config`), 200);
  const team = (name: string, extra: Record<string, unknown> = {}) => admin("POST", "/teams", { name, description: "", hours: null, contacts: null, memberIds: [], ...extra }, 201);
  const removeTeams = async () => {
    for (const t of (await admin("GET", "/teams", undefined, 200)).teams) await admin("DELETE", `/teams/${t.id}`, undefined, 204);
  };
  const ids = (list: { items: { id: string }[] }) => list.items.map((i) => i.id);
  const online = (userId: string, on: boolean) => sql`UPDATE console_sessions SET last_seen_at = ${on ? sql`now()` : sql`now() - interval '1 hour'`} WHERE user_id = ${userId}`;
  const person = async (tenant: string, name: string, role: string) => {
    const u = await createUser(sql, tenant, { email: `${name}-${Math.random().toString(36).slice(2, 8)}@example.org`, name, role: role as "agent" });
    const token = (await redeemLoginCode(sql, await createLoginCode(sql, u!.id), 1, { ip: null, userAgent: null }))!.token;
    await online(u!.id, false);
    return { id: u!.id, token };
  };
  /** A visitor of `site` whose request for a person waits, in group `teamId` (undefined: no card with groups). */
  const waiting = async (site = "main", teamId?: string | null) => {
    const token = await session(site);
    const conv = await conversation(token);
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: "Buongiorno", status: "complete" })}`;
    const result = await handoff(token, conv, teamId === undefined ? {} : { teamId });
    return { token, conv, result };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    // Many requests for a person from one address: the per-address limit (1.0.55) is not what these tests check.
    const c = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_DAILY_TOKEN_BUDGET: "0", DEFAULT_LANGUAGE: "it", HANDOFFS_PER_HOUR_IP: "10000" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], quotes: ["extractive"] } });
    models.register(capture, ["capture"]);
    s = createServices(c, { sql, log, models });
    await s.bus.listen();
    app = createApp(s);
    tenantId = await createTenant(sql, "Ente di prova");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    people.tributi = await person(tenantId, "Tina", "agent");
    people.anagrafe = await person(tenantId, "Aldo", "agent");
    people.viewer = await person(tenantId, "Vera", "viewer");
    const src = await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201);
    for (const [site, extra] of Object.entries({ main: {}, direct: { confirm: false } })) {
      const a = await admin("POST", "/assistants", { name: `Assistente ${site}`, sourceIds: [src.id], mainLanguage: "it", modelAlias: "standard", handoff: { ...HANDOFF, ...extra } }, 201);
      const w = await admin("POST", "/widgets", { assistantId: a.id, name: `Sito ${site}`, allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201);
      sites[site] = w.widget.id;
    }
    otherTenant = await createTenant(sql, "Altro ente");
    const k2 = generateAdminKey();
    await insertAdminKey(sql, otherTenant, "test", k2.hash, k2.prefix);
    otherKey = k2.key;
    otherUserId = (await person(otherTenant, "Olga", "agent")).id;
  });

  beforeEach(async () => {
    await sql`UPDATE conversations SET mode = 'assistant', handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("without groups everything is as before: no choice in the config or on the card, requests in the one queue", async () => {
    expect(await admin("GET", "/teams", undefined, 200)).toMatchObject({ label: "groups", teams: [] });
    // The console learns from /me whether to show groups at all.
    expect((await admin("GET", "/me", undefined, 200)).teams).toEqual({ label: "groups", count: 0, mine: 0 });
    const cfg = await config("main");
    expect(cfg.handoff).not.toHaveProperty("teams");
    expect(cfg.languages.it.handoff).not.toHaveProperty("teams");
    const token = await session("main");
    const conv = await conversation(token);
    const r = await ask(token, conv, "Vorrei parlare con una persona dei tributi");
    expect(Object.keys(r.of("handoff.proposed")!.data).sort()).toEqual(["lang", "line", "messageId", "no", "question", "yes"]);
    const result = await handoff(token, conv, { proposalId: r.of("handoff.proposed")!.data.messageId });
    expect(result).not.toHaveProperty("contacts");
    const row = await admin("GET", `/conversations/${conv}`, undefined, 200);
    expect(row.team ?? null).toBeNull();
    expect(await admin("GET", `/conversations/${conv}/teams`, undefined, 200)).toEqual([]);
    expect(await visitorConv(token, conv)).not.toHaveProperty("handoffTransfer");
  });

  it("groups through the API: checked, in order, changed only by those who change settings, the word for them", async () => {
    try {
      const t = await team("Tributi", { description: "  TARI e IMU  ", memberIds: [people.tributi.id, people.tributi.id], contacts: { url: null, phone: "+39 06 1234 5678", email: "Tributi@Example.org" } });
      expect(t).toMatchObject({ name: "Tributi", description: "TARI e IMU", memberIds: [people.tributi.id], contacts: { url: null, phone: "+39 06 1234 5678", email: "tributi@example.org" }, revision: 0 });
      // All three contacts empty: none (the assistant's).
      const a = await team("Anagrafe", { contacts: NO_CONTACTS });
      expect(a.contacts).toBeNull();
      // The same name in another letter case; a member who cannot reply, or of another organization.
      expect(JSON.stringify(await admin("POST", "/teams", { name: "tributi" }, 409))).toContain("team_name");
      expect(JSON.stringify(await admin("POST", "/teams", { name: "Sociale", memberIds: [people.viewer.id] }, 400))).toContain("team_member");
      expect(JSON.stringify(await admin("POST", "/teams", { name: "Sociale", memberIds: [otherUserId] }, 400))).toContain("team_member");
      expect(JSON.stringify(await admin("POST", "/teams", { name: "Sociale", hours: { timeZone: "UTC", weekly: {} } }, 400))).toContain("hours_never_open");
      // A change on an older revision is refused; the new one counts up.
      const changed = await admin("PUT", `/teams/${t.id}`, { name: "Ufficio tributi", description: "TARI e IMU", memberIds: [people.tributi.id], revision: 0 }, 200);
      expect(changed).toMatchObject({ name: "Ufficio tributi", revision: 1, contacts: null });
      await admin("PUT", `/teams/${t.id}`, { name: "Tributi", revision: 0 }, 409);
      await admin("PUT", `/teams/${t.id}`, { name: "Anagrafe", revision: 1 }, 409);
      // Order, and the word.
      await admin("PUT", "/team-order", { ids: [a.id, t.id] }, 200);
      expect((await admin("GET", "/teams", undefined, 200)).teams.map((x: { name: string }) => x.name)).toEqual(["Anagrafe", "Ufficio tributi"]);
      await admin("PUT", "/team-settings", { label: "offices" }, 200);
      expect((await admin("GET", "/teams", undefined, 200)).label).toBe("offices");
      // Each person reads how many of them are theirs (1.0.56): the Inbox opens on those. A key belongs to none.
      expect((await admin("GET", "/me", undefined, 200, people.tributi.token)).teams).toEqual({ label: "offices", count: 2, mine: 1 });
      expect((await admin("GET", "/me", undefined, 200, people.anagrafe.token)).teams).toEqual({ label: "offices", count: 2, mine: 0 });
      expect((await admin("GET", "/me", undefined, 200)).teams).toEqual({ label: "offices", count: 2, mine: 0 });
      expect((await admin("GET", "/me", undefined, 200, otherKey)).teams).toMatchObject({ count: 0, mine: 0 });
      // Who may be a member (those who may reply, by name), for those who change groups only.
      expect((await admin("GET", "/teams", undefined, 200)).people.map((p: { name: string }) => p.name)).toEqual(["Aldo", "Tina"]);
      expect(await admin("GET", "/teams", undefined, 200, people.tributi.token)).not.toHaveProperty("people");
      // The public-services template names them offices (Quick setup sets it while there are none); the others do not.
      const templates = await admin("GET", "/assistant-templates", undefined, 200);
      expect(templates.filter((x: { teams?: unknown }) => x.teams).map((x: { id: string; teams: unknown }) => [x.id, x.teams])).toEqual([["public-services", { label: "offices" }]]);
      await admin("PUT", "/team-settings", { label: "groups" }, 200);
      // Everyone reads them; only those who change settings change them.
      expect((await admin("GET", "/teams", undefined, 200, people.tributi.token)).teams).toHaveLength(2);
      await admin("POST", "/teams", { name: "Sociale" }, 403, people.tributi.token);
      await admin("DELETE", `/teams/${t.id}`, undefined, 403, people.viewer.token);
      // Another organization neither sees nor changes them.
      expect((await admin("GET", "/teams", undefined, 200, otherKey)).teams).toEqual([]);
      await admin("PUT", `/teams/${t.id}`, { name: "Preso", revision: 1 }, 404, otherKey);
      await admin("DELETE", `/teams/${t.id}`, undefined, 404, otherKey);
    } finally {
      await removeTeams();
    }
  });

  it("the card proposes the group that fits and lists the others; the choice reaches the group, logged with the proposal", async () => {
    const tributi = await team("Tributi", { description: "Tasse locali", topics: ["TARI", "IMU"], memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { description: "Certificati e residenza", memberIds: [people.anagrafe.id] });
    try {
      const cfg = await config("main");
      expect(cfg.handoff.teams).toEqual([
        { id: tributi.id, name: "Tributi", open: true },
        { id: anagrafe.id, name: "Anagrafe", open: true },
      ]);
      expect(cfg.languages.it.handoff.teams).toEqual({ pick: "A chi scrivere?", suggested: "Consigliato", unavailable: "Non disponibile ora", any: "Non so" });
      // A site that does not ask first sends every request to the one queue: no choice there.
      expect((await config("direct")).handoff).not.toHaveProperty("teams");

      const token = await session("main");
      const conv = await conversation(token);
      const r = await ask(token, conv, "Vorrei parlare con qualcuno per la TARI");
      const card = r.of("handoff.proposed")!.data;
      expect(card).toMatchObject({ proposedTeamId: tributi.id, teams: [{ id: tributi.id, name: "Tributi", open: true }, { id: anagrafe.id, name: "Anagrafe", open: true }] });
      expect(card.teamTexts).toMatchObject({ pick: "A chi scrivere?" });
      // One word of a sentence is a hint: that group is listed first, and nothing is marked or logged as proposed.
      const hint = await conversation(token);
      const unsure = (await ask(token, hint, "Vorrei parlare con qualcuno per un certificato")).of("handoff.proposed")!.data;
      expect(unsure.teams.map((t: { name: string }) => t.name)).toEqual(["Anagrafe", "Tributi"]);
      expect(unsure).not.toHaveProperty("proposedTeamId");
      expect(await admin("GET", `/conversations/${hint}/teams`, undefined, 200)).toEqual([]);
      // Nothing reaches anyone before the visitor chooses.
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).handoff).toBeFalsy();
      // The visitor picks the other group.
      await handoff(token, conv, { teamId: anagrafe.id, proposalId: card.messageId });
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).team).toEqual({ id: anagrafe.id, name: "Anagrafe" });
      const events = await admin("GET", `/conversations/${conv}/teams`, undefined, 200);
      expect(events.map((e: { kind: string }) => e.kind)).toEqual(["proposed", "chosen"]);
      expect(events[0]).toMatchObject({ team: { id: tributi.id, name: "Tributi" }, actor: { id: null } });
      expect(events[1]).toMatchObject({ team: { id: anagrafe.id, name: "Anagrafe" }, proposedTeamId: tributi.id, actor: { id: null } });

      // «Not sure»: the general queue, logged.
      const plain = await waiting("main", null);
      expect((await admin("GET", `/conversations/${plain.conv}`, undefined, 200)).team).toBeNull();
      expect((await admin("GET", `/conversations/${plain.conv}/teams`, undefined, 200)).map((e: { kind: string; team: unknown }) => [e.kind, e.team])).toEqual([["chosen", null]]);

      // The inbox's filter: one group, the general queue, or mine (my groups and the general queue). Everyone sees all.
      const list = (q: string, token = adminKey) => admin("GET", `/conversations?handoff=waiting&${q}`, undefined, 200, token);
      expect(ids(await list(`team=${anagrafe.id}`))).toEqual([conv]);
      expect(ids(await list("team=none"))).toEqual([plain.conv]);
      expect(ids(await list("team=mine", people.tributi.token))).toEqual([plain.conv]);
      expect(ids(await list("team=mine", people.anagrafe.token)).sort()).toEqual([conv, plain.conv].sort());
      expect(ids(await list("", people.tributi.token)).sort()).toEqual([conv, plain.conv].sort());
      const counts = await admin("GET", "/conversations/counts?team=mine", undefined, 200, people.tributi.token);
      expect(counts.waiting).toBe(1);
      await admin("POST", `/conversations/${plain.conv}/close`, {}, 200).catch(() => undefined);
    } finally {
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  describe("the Inbox of one's own groups (team=mine, 1.0.56)", () => {
    const mine = async (query: string, token: string) => ids(await admin("GET", `/conversations?${query}&team=mine`, undefined, 200, token)).sort();
    const counted = (token: string) => admin("GET", "/conversations/counts?team=mine", undefined, 200, token);
    /** In `teamId`'s queue on a site that does not ask which group (`direct`): as one moved there by a person. */
    const waitingOn = async (site: string, teamId: string) => {
      const { conv } = await waiting(site);
      await sql`UPDATE conversations SET team_id = ${teamId} WHERE id = ${conv}`;
      return conv;
    };

    // People of one test only: anyone who may answer and is online counts in the tests that follow.
    const added: string[] = [];
    const colleague = async (name: string) => {
      const p = await person(tenantId, name, "agent");
      added.push(p.id);
      return p;
    };

    afterEach(async () => {
      await removeTeams();
      await sql`DELETE FROM console_users WHERE id = ANY(${added.splice(0)})`;
    });

    it("holds what one handles, whatever its group, in the list and in the counts", async () => {
      const [tina, aldo] = [people.tributi, people.anagrafe];
      const sport = await team("Sport", { memberIds: [tina.id] });
      const culture = await team("Cultura", { memberIds: [aldo.id] });
      const [own, other, theirs, bridged] = [await waiting("main", sport.id), await waiting("main", culture.id), await waiting("main", culture.id), await waiting("main", culture.id)].map((w) => w.conv);
      // Waiting, another group's is that group's.
      expect(await mine("handoff=waiting", tina.token)).toEqual([own]);
      for (const conv of [own, other]) await admin("POST", `/conversations/${conv}/assign`, {}, 200, tina.token);
      await admin("POST", `/conversations/${theirs}/assign`, {}, 200, aldo.token);
      const hers = [own, other].sort();
      expect(await mine("handoff=active&assignee=me", tina.token)).toEqual(hers);
      expect(await mine("handoff=active", tina.token)).toEqual(hers);
      expect(await counted(tina.token)).toMatchObject({ waiting: 0, mine: 2, active: 2 });
      // An API key belongs to no group: the requests it handles, as a person's.
      await admin("POST", `/conversations/${bridged}/assign`, { displayName: "Helpdesk" }, 200);
      expect(await mine("handoff=active", adminKey)).toEqual([bridged]);
      expect(await counted(adminKey)).toMatchObject({ mine: 1, active: 1 });
    });

    it("holds the requests of a group where nobody may answer, the same ones that alert everybody", async () => {
      const [tina, aldo] = [people.tributi, people.anagrafe];
      const left = await colleague("Ivo");
      const elsewhere = await colleague("Sara");
      const groups = {
        sport: await team("Sport", { memberIds: [tina.id] }),
        culture: await team("Cultura", { memberIds: [aldo.id] }),
        empty: await team("Biblioteca"),
        disabled: await team("Protocollo", { memberIds: [left.id] }),
        limited: await team("Turismo", { memberIds: [elsewhere.id] }),
      };
      await sql`UPDATE console_users SET disabled = true WHERE id = ${left.id}`;
      await admin("PATCH", `/users/${elsewhere.id}`, { widgetScope: [sites.direct] }, 200);
      const conv = {
        own: (await waiting("main", groups.sport.id)).conv,
        general: (await waiting("main", null)).conv,
        others: (await waiting("main", groups.culture.id)).conv,
        empty: (await waiting("main", groups.empty.id)).conv,
        disabled: (await waiting("main", groups.disabled.id)).conv,
        // Its only member works on the other site: nobody there for this one, somebody for that.
        notHere: (await waiting("main", groups.limited.id)).conv,
        there: await waitingOn("direct", groups.limited.id),
      };
      await sql`UPDATE conversations SET handoff_at = now() - interval '50 hours' WHERE id = ${conv.empty}`;
      const hers = [conv.own, conv.general, conv.empty, conv.disabled, conv.notHere].sort();
      expect(await mine("handoff=waiting", tina.token)).toEqual(hers);
      expect(await mine("handoff=waiting&stale=only", tina.token)).toEqual([conv.empty]);
      expect(await counted(tina.token)).toMatchObject({ waiting: 5, unanswered: 1, waitingBySite: { [sites.main!]: 5 } });
      // The alerts' rule, request by request: who is alerted about one finds it in the list.
      const alerted: string[] = [];
      for (const id of Object.values(conv)) if ((await alertRecipients(sql, await row(id))).includes(tina.id)) alerted.push(id);
      expect(alerted.sort()).toEqual(hers);
      // Taken by a colleague of another group, it stays among those of a group with nobody.
      await admin("POST", `/conversations/${conv.empty}/assign`, {}, 200, aldo.token);
      expect(await mine("handoff=active", tina.token)).toEqual([conv.empty]);
      // One group alone is that group alone, as before.
      expect(ids(await admin("GET", `/conversations?handoff=waiting&team=${groups.sport.id}`, undefined, 200, tina.token))).toEqual([conv.own]);
      expect(ids(await admin("GET", "/conversations?handoff=waiting&team=none", undefined, 200, tina.token))).toEqual([conv.general]);
    });

    it("holds nothing of a site the person does not work on: neither what they handle there nor a group with nobody", async () => {
      const limited = await colleague("Lia");
      const sport = await team("Sport", { memberIds: [limited.id] });
      const empty = await team("Biblioteca");
      const here = (await waiting("main", empty.id)).conv;
      const there = { taken: await waitingOn("direct", empty.id), nobody: await waitingOn("direct", empty.id), own: await waitingOn("direct", sport.id), general: (await waiting("direct")).conv };
      // Taken while she worked on every site; now only on the first one.
      await admin("POST", `/conversations/${there.taken}/assign`, {}, 200, limited.token);
      expect(await mine("handoff=active&assignee=me", limited.token)).toEqual([there.taken]);
      expect(await mine("handoff=waiting", limited.token)).toEqual([here, there.nobody, there.own, there.general].sort());
      await admin("PATCH", `/users/${limited.id}`, { widgetScope: [sites.main] }, 200);
      expect(await mine("handoff=waiting", limited.token)).toEqual([here]);
      expect(await mine("handoff=active&assignee=me", limited.token)).toEqual([]);
      expect(await mine("handoff=active", limited.token)).toEqual([]);
      expect(await mine("handoff=waiting&widgetId=" + sites.direct, limited.token)).toEqual([]);
      expect(await counted(limited.token)).toMatchObject({ waiting: 1, unanswered: 0, mine: 0, active: 0, waitingBySite: { [sites.main!]: 1 } });
      // Every list, whatever the state of the request.
      const all = await admin("GET", "/conversations?limit=200&team=mine", undefined, 200, limited.token);
      expect(all.items.filter((i: { widgetId: string }) => i.widgetId !== sites.main)).toEqual([]);
    });
  });

  it("each group's hours and members: a closed or absent group says so with its own contacts", async () => {
    const closed = { timeZone: "UTC", weekly: {}, exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }] };
    const own = { url: "https://www.example.org/tributi", phone: "+39 06 1111 2222", email: "tributi@example.org" };
    const shut = await team("Tributi", { hours: closed, contacts: own });
    const away = await team("Anagrafe", { memberIds: [people.anagrafe.id], contacts: { url: null, phone: "+39 06 3333 4444", email: null } });
    const open = await team("Sociale", { memberIds: [people.tributi.id] });
    try {
      // The general hours are open all day, someone is online: only the groups' own state counts.
      const ALL_DAY = [{ from: "00:00", to: "24:00" }];
      await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }, outsideHours: "contact" } }, 200);
      // Every request by a person keeps them online: the earlier tests' are not.
      await online(people.anagrafe.id, false);
      await online(people.tributi.id, true);
      const cfg = await config("main");
      expect(cfg.handoff.teams.map((t: { name: string; open: boolean }) => [t.name, t.open])).toEqual([["Tributi", false], ["Anagrafe", false], ["Sociale", true]]);
      const listed = (await admin("GET", "/teams", undefined, 200)).teams;
      expect(listed.map((t: { status: { open: boolean; online: number } }) => [t.status.open, t.status.online])).toEqual([[false, 0], [false, 0], [true, 1]]);
      expect(listed[0].status.opensAt).not.toBeNull();

      // Closed group: nothing recorded, its contacts in place of the assistant's.
      const a = await waiting("main", shut.id);
      expect(a.result).toMatchObject({ available: false, url: own.url, contacts: { phone: own.phone, email: own.email } });
      expect((await admin("GET", `/conversations/${a.conv}`, undefined, 200)).handoff).toBeFalsy();
      // Open, nobody of the group online: the request is left, with the group's contacts.
      const b = await waiting("main", away.id);
      expect(b.result).toMatchObject({ contacts: { phone: "+39 06 3333 4444", email: null }, url: HANDOFF.url });
      expect((await admin("GET", `/conversations/${b.conv}`, undefined, 200)).team).toEqual({ id: away.id, name: "Anagrafe" });
      // Open with a member online: as before, no contacts.
      const c = await waiting("main", open.id);
      expect(c.result).not.toHaveProperty("contacts");
      expect(c.result.available).not.toBe(false);
    } finally {
      await online(people.tributi.id, false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("the confirmation names the group chosen, by its own hours, in the visitor's language; the admin's own text stays (1.0.56)", async () => {
    // Closed now, by its own hours: back in three days; the general hours are open all day.
    const shut = await team("Ufficio Tributi", { hours: closedHours() });
    const away = await team("Anagrafe", { memberIds: [people.anagrafe.id] });
    const open = await team("Sociale", { memberIds: [people.tributi.id] });
    const { assistantId } = await admin("GET", `/widgets/${sites.main!}`, undefined, 200);
    const say = (message: string) => admin("PATCH", `/assistants/${assistantId}`, { handoff: { ...HANDOFF, message } }, 200);
    /** A request to `teamId` from a visitor who wrote `content`. */
    const answer = async (teamId: string | null, content = "Buongiorno, vorrei parlare con un operatore") => {
      const token = await session("main");
      const conv = await conversation(token);
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content, status: "complete" })}`;
      const { message, lang } = await handoff(token, conv, { teamId });
      return { message, lang, teamId: (await row(conv)).team_id };
    };
    try {
      await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }, outsideHours: "message" } }, 200);
      await online(people.anagrafe.id, false);
      await online(people.tributi.id, true);
      await say(messages("en").handoff);
      const closed = await answer(shut.id);
      expect(closed).toMatchObject({ lang: "it", teamId: shut.id });
      expect(closed.message).toMatch(/^Ho inoltrato la richiesta a: Ufficio Tributi\. Al momento non c'è nessuno disponibile\. Il servizio riprende .+ alle 9:00: la risposta arriverà qui\.$/);
      expect(await answer(away.id)).toEqual({ message: messages("it").handoffTo.soon.replace("{team}", "Anagrafe"), lang: "it", teamId: away.id });
      expect(await answer(open.id)).toEqual({ message: messages("it").handoffTo.sent.replace("{team}", "Sociale"), lang: "it", teamId: open.id });
      const english = await answer(shut.id, "Hello, I would like to talk to a person about my taxes, please");
      expect(english.lang).toBe("en");
      expect(english.message).toMatch(/^I've passed your request to: Ufficio Tributi\. Nobody there is available right now: they are back .+ and will answer you here\.$/);
      // «Not sure»: the general queue, which has no name.
      expect((await answer(null)).message).toBe(messages("it").handoff);
      // A text the admin wrote, while someone can answer: as written.
      await say(HANDOFF.message);
      expect((await answer(open.id)).message).toBe(HANDOFF.message);
    } finally {
      await say(HANDOFF.message);
      await online(people.tributi.id, false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("the visitor's conversation and its events name the group the open request is with; the settings say when each closed one is back (1.0.56)", async () => {
    const shut = await team("Ufficio Tributi", { hours: closedHours() });
    const away = await team("Anagrafe");
    try {
      // The general queue is closed too, and back a day before the group (in its week: its special days hold for groups too).
      const day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(Date.now() + 2 * 86_400_000).getUTCDay()]!;
      const general = { timeZone: "UTC", weekly: { [day]: [{ from: "13:00", to: "14:00" }] }, exceptions: [], outsideHours: "message" };
      await admin("PUT", "/operator-hours", { hours: general }, 200);
      const { handoff, languages } = await config("main");
      const back = (name: string | null) => handoff.returns.find((r: { teams: (string | null)[] }) => r.teams.includes(name));
      // One entry for those with the same hours, its lines in every language, also those the site has no texts in.
      expect(handoff.returns.map((r: { teams: unknown }) => r.teams)).toEqual([[null, "Anagrafe"], ["Ufficio Tributi"]]);
      expect(Object.keys(languages)).not.toContain("de");
      expect(Object.keys(back(null).texts).sort()).toEqual([...LANGUAGES].sort());
      expect(back(null).texts.it).toMatch(/^Il team torna .*13:00\.$/);
      expect(back(null).texts.de).toMatch(/^Das Team ist .*13:00.* wieder da\.$/);
      expect(back("Ufficio Tributi").texts.it).toMatch(/9:00/);
      expect(Date.parse(back(null).at)).toBeLessThan(Date.parse(back("Ufficio Tributi").at));

      const a = await waiting("main", shut.id);
      expect(await visitorConv(a.token, a.conv)).toMatchObject({ handoffTeam: "Ufficio Tributi" });
      expect(await visitorConv(a.token, a.conv)).not.toHaveProperty("handoffTransfer");
      // The other tabs learn it with the request.
      expect((await updatesSince(a.conv, 0)).at(-1)).toMatchObject({ handoffTeam: "Ufficio Tributi", handoffExpiresAt: null });
      const before = await lastEvent(a.conv);
      await admin("POST", `/conversations/${a.conv}/transfer`, { teamId: away.id }, 200);
      expect((await updatesSince(a.conv, before)).at(-1)).toMatchObject({ handoffTeam: "Anagrafe", handoffTransfer: { team: "Anagrafe" } });
      // A group deleted: the general queue. No request waits any more: nothing is said.
      await admin("DELETE", `/teams/${away.id}`, undefined, 204);
      expect((await visitorConv(a.token, a.conv)).handoffTeam).toBeNull();
      await json(req("POST", `/v1/conversations/${a.conv}/handoff/cancel`, { token: a.token }), 200);
      expect(await visitorConv(a.token, a.conv)).not.toHaveProperty("handoffTeam");
      // \u00abNot sure\u00bb: the general queue.
      const b = await waiting("main", null);
      expect((await visitorConv(b.token, b.conv)).handoffTeam).toBeNull();
      expect((await updatesSince(b.conv, 0)).at(-1)!.handoffTeam).toBeNull();
      // Open again: no return to say.
      await openAllWeek();
      await admin("PUT", `/teams/${shut.id}`, { name: "Ufficio Tributi", description: "", hours: null, contacts: null, memberIds: [] }, 200);
      expect((await config("main")).handoff.returns.map((r: { at: unknown }) => r.at)).toEqual([null]);
    } finally {
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("moves a waiting request to another group with a note the next group reads", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { memberIds: [people.anagrafe.id] });
    try {
      const { token, conv } = await waiting("main", anagrafe.id);
      const moved = await admin("POST", `/conversations/${conv}/transfer`, { teamId: tributi.id, note: "  Chiede della TARI, non di anagrafe  " }, 200, people.anagrafe.token);
      expect(moved).toMatchObject({ team: { id: tributi.id, name: "Tributi" }, mode: "assistant" });
      const events = await admin("GET", `/conversations/${conv}/teams`, undefined, 200, people.tributi.token);
      expect(events.at(-1)).toMatchObject({
        kind: "transferred",
        team: { id: tributi.id, name: "Tributi" },
        from: { id: anagrafe.id, name: "Anagrafe" },
        actor: { id: people.anagrafe.id, name: "Aldo" },
        note: "Chiede della TARI, non di anagrafe",
      });
      // Still waiting, now in that group's queue; the visitor reads where it went (never the note).
      expect(ids(await admin("GET", `/conversations?handoff=waiting&team=${tributi.id}`, undefined, 200))).toEqual([conv]);
      expect(await visitorConv(token, conv)).toMatchObject({ handoffTransfer: { team: "Tributi" }, handoffExpiresAt: null });
      expect(JSON.stringify(await visitorConv(token, conv))).not.toContain("TARI");
      // To the group it is in; to a group that is not there; by someone who cannot reply.
      expect(JSON.stringify(await admin("POST", `/conversations/${conv}/transfer`, { teamId: tributi.id }, 400))).toContain("same_team");
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: "team_nothere" }, 404);
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: null }, 403, people.viewer.token);
      // To the general queue.
      expect((await admin("POST", `/conversations/${conv}/transfer`, { teamId: null }, 200)).team).toBeNull();
      // A conversation with no open request.
      const idle = await conversation(await session("main"));
      expect(JSON.stringify(await admin("POST", `/conversations/${idle}/transfer`, { teamId: tributi.id }, 409))).toContain("not_open");
    } finally {
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("moves a request a person has taken: it leaves them, waits in the new group's queue without a limit, the visitor reads it moved", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { memberIds: [people.anagrafe.id] });
    try {
      const { token, conv } = await waiting("main", anagrafe.id);
      await admin("POST", `/conversations/${conv}/assign`, {}, 200, people.anagrafe.token);
      await admin("POST", `/conversations/${conv}/reply`, { content: "Buongiorno, la ascolto." }, 200, people.anagrafe.token).catch(() => undefined);
      const moved = await admin("POST", `/conversations/${conv}/transfer`, { teamId: tributi.id, note: "Per la TARI" }, 200, people.anagrafe.token);
      expect(moved).toMatchObject({ mode: "assistant", team: { id: tributi.id, name: "Tributi" } });
      expect(moved.assignee ?? null).toBeNull();
      // In the new group's waiting queue, from now, with no limit on the wait.
      expect(ids(await admin("GET", `/conversations?handoff=waiting&team=${tributi.id}`, undefined, 200, people.tributi.token))).toEqual([conv]);
      expect(await sql`SELECT 1 FROM handoff_waits WHERE conversation_id = ${conv}`).toHaveLength(0);
      // The visitor reads that it moved and to whom (not that it was handed back).
      const v = await visitorConv(token, conv);
      expect(v.handoffTransfer).toMatchObject({ team: "Tributi" });
      expect(v.mode).toBe("assistant");
      // The next group's member reads the note; taking it ends the moved state for the visitor.
      expect((await admin("GET", `/conversations/${conv}/teams`, undefined, 200, people.tributi.token)).at(-1)).toMatchObject({ kind: "transferred", note: "Per la TARI" });
      const seenWaiting = (await admin("GET", `/conversations/${conv}`, undefined, 200, people.anagrafe.token)).assignment;
      await admin("POST", `/conversations/${conv}/assign`, {}, 200, people.tributi.token);
      expect(await visitorConv(token, conv)).not.toHaveProperty("handoffTransfer");
      // Moved or closed only as the caller saw it handled: a colleague's request is theirs (409, nothing changes).
      expect(JSON.stringify(await admin("POST", `/conversations/${conv}/transfer`, { teamId: anagrafe.id, ifHandledBy: people.anagrafe.id }, 409, people.anagrafe.token))).toContain("already_handled");
      expect(JSON.stringify(await admin("POST", `/conversations/${conv}/transfer`, { teamId: anagrafe.id, ifHandledBy: null }, 409, people.anagrafe.token))).toContain("already_handled");
      expect(JSON.stringify(await admin("POST", `/conversations/${conv}/release`, { resolve: true, ifAssignment: seenWaiting }, 409, people.anagrafe.token))).toContain("already_handled");
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).team).toEqual({ id: tributi.id, name: "Tributi" });
      // As seen by the one handling it: moved back, then closed as seen (waiting, nobody handles it).
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: anagrafe.id, ifHandledBy: people.tributi.id, note: "Era per l'anagrafe" }, 200, people.tributi.token);
      const seen = (await admin("GET", `/conversations/${conv}`, undefined, 200, people.anagrafe.token)).assignment;
      expect((await admin("POST", `/conversations/${conv}/release`, { resolve: true, ifAssignment: seen }, 200, people.anagrafe.token)).mode).toBe("assistant");
    } finally {
      await sql`UPDATE conversations SET mode = 'assistant', handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("the waiting list says whom the server alerts (alertMe), by the push alerts' rule; an admin key gets no such field", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    try {
      const inGroup = await waiting("main", tributi.id);
      const general = await waiting("main", null);
      const marks = async (token: string) =>
        Object.fromEntries(
          (await admin("GET", "/conversations?handoff=waiting", undefined, 200, token)).items
            .filter((i: { id: string }) => [inGroup.conv, general.conv].includes(i.id))
            .map((i: { id: string; alertMe?: boolean }) => [i.id === inGroup.conv ? "group" : "general", i.alertMe]),
        );
      expect(await marks(people.tributi.token)).toEqual({ group: true, general: true });
      expect(await marks(people.anagrafe.token)).toEqual({ group: false, general: true });
      expect(await marks(adminKey)).toEqual({ group: undefined, general: undefined });
    } finally {
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("two moves from the same view: the first stands, the stale one is 409 changed with where the request is now", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { memberIds: [people.anagrafe.id] });
    const sociale = await team("Sociale");
    try {
      const { conv } = await waiting("main", tributi.id);
      // Both saw it waiting in Tributi.
      const seen = { fromTeamId: tributi.id, ifHandledBy: null };
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: anagrafe.id, note: "Certificato", ...seen }, 200, people.tributi.token);
      const stale = await admin("POST", `/conversations/${conv}/transfer`, { teamId: sociale.id, ...seen }, 409, people.anagrafe.token);
      expect(stale.error.details).toMatchObject({ reason: "changed", team: { id: anagrafe.id, name: "Anagrafe" } });
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).team).toEqual({ id: anagrafe.id, name: "Anagrafe" });
      const moves = (await admin("GET", `/conversations/${conv}/teams`, undefined, 200)).filter((e: { kind: string }) => e.kind === "transferred");
      expect(moves.map((e: { team: { id: string } }) => e.team.id)).toEqual([anagrafe.id]);
      // From where it is now: moved.
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: sociale.id, fromTeamId: anagrafe.id }, 200, people.anagrafe.token);
    } finally {
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("a page read before a move neither closes nor hands back the request, waiting or taken; read again, it does (1.0.58)", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { memberIds: [people.anagrafe.id] });
    try {
      for (const taken of [false, true]) {
        const { conv } = await waiting("main", tributi.id);
        if (taken) await admin("POST", `/conversations/${conv}/assign`, {}, 200, people.tributi.token);
        const seen = (await admin("GET", `/conversations/${conv}`, undefined, 200, people.tributi.token)).assignment;
        // A colleague moves it meanwhile, with a note for the other group.
        const moved = await admin("POST", `/conversations/${conv}/transfer`, { teamId: anagrafe.id, note: "Certificato" }, 200);
        expect(moved.assignment, `taken: ${taken}`).not.toBe(seen);
        for (const resolve of [true, false]) {
          const stale = await admin("POST", `/conversations/${conv}/release`, { resolve, ifAssignment: seen }, 409, people.tributi.token);
          expect(stale.error.details, `taken: ${taken}, resolve: ${resolve}`).toMatchObject({ reason: "request_changed" });
        }
        // Still waiting, in the group it was moved to.
        expect(ids(await admin("GET", `/conversations?handoff=waiting&team=${anagrafe.id}`, undefined, 200)), `taken: ${taken}`).toEqual([conv]);
        const now = (await admin("GET", `/conversations/${conv}`, undefined, 200, people.anagrafe.token)).assignment;
        expect(now).toBe(moved.assignment);
        expect((await admin("POST", `/conversations/${conv}/release`, { resolve: true, ifAssignment: now }, 200, people.anagrafe.token)).handoffResolvedAt).toBeTruthy();
      }
    } finally {
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("alerts a group's request to its members (to everyone when none of them may answer it), and the new group's on a move", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    const empty = await team("Anagrafe");
    try {
      const { conv } = await waiting("main", tributi.id);
      const [row] = await sql<{ id: string; tenant_id: string; widget_id: string; mode: string; assignee_id: string | null; team_id: string | null }[]>`
        SELECT id, tenant_id, widget_id, mode, assignee_id, team_id FROM conversations WHERE id = ${conv}`;
      expect(await alertRecipients(sql, row!)).toEqual([people.tributi.id]);
      const everyone = [people.tributi.id, people.anagrafe.id].sort();
      expect(await alertRecipients(sql, { ...row!, team_id: empty.id })).toEqual(everyone);
      expect(await alertRecipients(sql, { ...row!, team_id: null })).toEqual(everyone);
      // Its only member disabled: everyone who may answer.
      await sql`UPDATE console_users SET disabled = true WHERE id = ${people.tributi.id}`;
      try {
        expect(await alertRecipients(sql, row!)).toEqual([people.anagrafe.id]);
      } finally {
        await sql`UPDATE console_users SET disabled = false WHERE id = ${people.tributi.id}`;
      }
      // Handled by a person: that person alone, whatever the group.
      expect(await alertRecipients(sql, { ...row!, mode: "human", assignee_id: people.anagrafe.id })).toEqual([people.anagrafe.id]);
      // A move queues the alert for the new group, as a new request does (with a computer where alerts are on).
      const [session] = await sql<{ token_hash: Buffer }[]>`SELECT token_hash FROM console_sessions WHERE user_id = ${people.tributi.id} LIMIT 1`;
      await sql`INSERT INTO operator_push_devices (id, tenant_id, user_id, session_hash, endpoint_hash, subscription)
        VALUES (${newId("opd")}, ${tenantId}, ${people.tributi.id}, ${session!.token_hash}, ${Buffer.from(newId("opd"))}, 'x')`;
      try {
        await admin("POST", `/conversations/${conv}/transfer`, { teamId: empty.id }, 200);
        const jobs = await sql<{ payload: { kind: string; conversationId: string } }[]>`SELECT payload FROM jobs WHERE type = 'operator_alert' AND payload->>'conversationId' = ${conv}`;
        expect(jobs.map((j) => j.payload.kind)).toContain("request");
      } finally {
        await sql`DELETE FROM operator_push_devices WHERE tenant_id = ${tenantId}`;
      }
    } finally {
      await removeTeams();
    }
  });

  it("a contact left after a closed group's card goes to that group, reaches its people and shows its contacts; nothing is guessed", async () => {
    const own = { url: "https://www.example.org/tributi", phone: "+39 06 1111 2222", email: "tributi@example.org" };
    const shut = await team("Tributi", { hours: closedHours(), contacts: own, memberIds: [people.tributi.id] });
    const other = await team("Anagrafe", { memberIds: [people.anagrafe.id] });
    await openAllWeek();
    await contactForm("main", true);
    try {
      const token = await session("main");
      const conv = await conversation(token);
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: "Buongiorno", status: "complete" })}`;
      // An earlier request in another group, done: its choice is in the log, minutes ago.
      await handoff(token, conv, { teamId: other.id });
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${conv}`;
      // The closed group chosen: nothing recorded, its contacts.
      const closed = await handoff(token, conv, { teamId: shut.id });
      expect(closed).toMatchObject({ recorded: false, available: false, url: own.url, contacts: { phone: own.phone, email: own.email } });
      // The contact under its card names it: the request is in that group, for its people, with its contacts.
      const left = await contact(token, conv, { email: "visitatore@example.org", teamId: shut.id });
      expect(left).toMatchObject({ recorded: true, url: own.url, contacts: { phone: own.phone, email: own.email } });
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).team).toEqual({ id: shut.id, name: "Tributi" });
      expect(await alertRecipients(sql, await row(conv))).toEqual([people.tributi.id]);
      const events = await sql<{ kind: string; team_id: string | null }[]>`SELECT kind, team_id FROM team_events WHERE conversation_id = ${conv} ORDER BY created_at, id`;
      expect(events.at(-1)).toEqual({ kind: "chosen", team_id: shut.id });

      // A contact with no group named (an older page, the general card): the general queue, never the last choice.
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${conv}`;
      await contact(token, conv, { email: "visitatore@example.org" });
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).team).toBeNull();
    } finally {
      await contactForm("main", false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("with the general queue closed, an open group is still offered: the card asks, the start screen says someone can answer", async () => {
    const ALL_WEEK = { timeZone: "UTC", weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }, exceptions: [] };
    const urgent = await team("Pronto intervento", { hours: ALL_WEEK, memberIds: [people.tributi.id] });
    // The general hours: closed all this week, nothing passed on outside them.
    await admin("PUT", "/operator-hours", { hours: { ...closedHours(), outsideHours: "contact" } }, 200);
    await online(people.tributi.id, true);
    try {
      const cfg = await config("main");
      expect(cfg.handoff.availability).toMatchObject({ open: true, recorded: true });
      expect(cfg.handoff.teams).toEqual([{ id: urgent.id, name: "Pronto intervento", open: true }]);
      const token = await session("main");
      const conv = await conversation(token);
      const r = await ask(token, conv, "Vorrei parlare con una persona");
      expect(r.of("handoff.requested")).toBeUndefined();
      expect(r.of("handoff.proposed")!.data).toMatchObject({ teams: [{ id: urgent.id, open: true }] });
      // Chosen: the group's hours decide; the request is passed on.
      const chosen = await handoff(token, conv, { teamId: urgent.id, proposalId: r.of("handoff.proposed")!.data.messageId });
      expect(chosen.recorded).not.toBe(false);
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).team).toEqual({ id: urgent.id, name: "Pronto intervento" });
      // The general queue chosen instead: closed, nothing recorded.
      const other = await session("main");
      const c2 = await conversation(other);
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: c2, role: "user", content: "Buongiorno", status: "complete" })}`;
      expect(await handoff(other, c2, { teamId: null })).toMatchObject({ recorded: false });
    } finally {
      await online(people.tributi.id, false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("takes only a group the assistant offers: another, or one gone, is 409 team_not_offered and records nothing", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    await contactForm("direct", true);
    try {
      // An assistant that does not ask first offers no groups: an id sent anyway is refused, by both routes.
      const token = await session("direct");
      const conv = await conversation(token);
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: "Buongiorno", status: "complete" })}`;
      expect(JSON.stringify(await handoff(token, conv, { teamId: tributi.id }, 409))).toContain("team_not_offered");
      await contact(token, conv, { email: "visitatore@example.org", teamId: tributi.id }, 409);
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).handoff).toBeFalsy();
      // A group deleted after the card showed it: refused, and the card can ask again.
      const main = await waiting("main");
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${main.conv}`;
      await handoff(main.token, main.conv, { teamId: newId("team") }, 409);
      expect(await sql`SELECT 1 FROM team_events WHERE conversation_id = ${main.conv}`).toHaveLength(0);
    } finally {
      await contactForm("direct", false);
      await removeTeams();
    }
  });

  it("a request keeps its group: answered as it while open, its contacts with a timed wait, a contact after its limit goes to it", async () => {
    const own = { url: "https://www.example.org/tributi", phone: "+39 06 1111 2222", email: "tributi@example.org" };
    const tributi = await team("Tributi", { contacts: own, memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { memberIds: [people.anagrafe.id] });
    await openAllWeek();
    await contactForm("main", true);
    await online(people.tributi.id, true);
    try {
      // Someone of the group can answer: a wait with a limit, and the group's page and contacts for when it ends there.
      const { token, conv, result } = await waiting("main", tributi.id);
      expect(result).toMatchObject({ available: true, url: own.url, contacts: { phone: own.phone, email: own.email } });
      expect(result.expiresAt).not.toBeNull();
      // A run's reminder of it carries the same page and contacts: the end of the wait after it shows the group's.
      const reminded = await ask(token, conv, "Vorrei parlare con una persona");
      expect(reminded.of("handoff.requested")?.data).toMatchObject({ url: own.url, contacts: { phone: own.phone, email: own.email } });
      // Nobody of the group online, someone of another: a reminder, or another choice sent with the open request, answers
      // as the request's group, which stays.
      await online(people.tributi.id, false);
      await online(people.anagrafe.id, true);
      expect(await handoff(token, conv, {})).toMatchObject({ available: false, url: own.url, contacts: { phone: own.phone } });
      expect(await handoff(token, conv, { teamId: anagrafe.id })).toMatchObject({ available: false, url: own.url });
      expect((await row(conv)).team_id).toBe(tributi.id);
      // The wait ends at its limit; the form under that end sends no group: the contact goes to that request's group.
      await sql`UPDATE conversations SET handoff_resolved_at = now(), handoff_expired_at = now(), handoff_wait_ended_at = now() WHERE id = ${conv}`;
      expect(await contact(token, conv, { email: "visitatore@example.org" })).toMatchObject({ url: own.url, contacts: { email: own.email } });
      expect((await row(conv)).team_id).toBe(tributi.id);
      expect(await alertRecipients(sql, await row(conv))).toEqual([people.tributi.id]);

      // An open request whose group was deleted: a contact sent under its notice with that group is still attached.
      const gone = await team("Temporaneo", { memberIds: [people.tributi.id] });
      const w = await waiting("main", gone.id);
      await admin("DELETE", `/teams/${gone.id}`, undefined, 204);
      await contact(w.token, w.conv, { email: "visitatore@example.org", teamId: gone.id });
      const [kept] = await sql<{ handoff_contact: unknown; team_id: string | null }[]>`SELECT handoff_contact, team_id FROM conversations WHERE id = ${w.conv}`;
      expect(kept).toMatchObject({ team_id: null, handoff_contact: { email: "visitatore@example.org" } });
    } finally {
      await online(people.tributi.id, false);
      await online(people.anagrafe.id, false);
      await contactForm("main", false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("a waiting request moved to another group waits there with no limit: its first group's limit never ends it, and a contact goes to the new group", async () => {
    const tributi = await team("Tributi", { contacts: { url: null, phone: "+39 06 1111 2222", email: null }, memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { contacts: { url: null, phone: "+39 06 3333 4444", email: null }, memberIds: [people.anagrafe.id] });
    await openAllWeek();
    await contactForm("main", true);
    await online(people.tributi.id, true);
    try {
      // The visitor picks Tributi, someone of which can answer: a wait with a limit.
      const { token, conv, result } = await waiting("main", tributi.id);
      expect(result.expiresAt).not.toBeNull();
      // A person of Tributi moves it to Anagrafe without taking it.
      const before = await lastEvent(conv);
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: anagrafe.id }, 200, people.tributi.token);
      expect((await sql`SELECT 1 FROM handoff_waits WHERE conversation_id = ${conv}`).length).toBe(0);
      expect(await visitorConv(token, conv)).toMatchObject({ handoffTransfer: { team: "Anagrafe" }, handoffExpiresAt: null, handoffEnded: null });
      // Every open tab learns of it at once, by the conversation's event: no limit, and as nobody of Anagrafe is online,
      // that, with its phone (no page of its own), for the visitor's contacts and form.
      expect(await updatesSince(conv, before)).toEqual([
        expect.objectContaining({
          handoffTransfer: {
            at: expect.any(String),
            team: "Anagrafe",
            available: false,
            opensAt: null,
            url: null,
            contacts: { phone: "+39 06 3333 4444", email: null },
            // Within its hours nobody can say when someone is back (1.0.56).
            message: "La richiesta è stata passata a: Anagrafe. Al momento non c'è nessuno disponibile. La risposta arriverà qui quando qualcuno sarà disponibile.",
            lang: "it",
          },
          handoffExpiresAt: null,
        }),
      ]);
      // A contact left with no group (the widget sends none under a request passed on): Anagrafe's request, its people.
      expect(await contact(token, conv, { email: "visitatore@example.org" })).toMatchObject({ contacts: { phone: "+39 06 3333 4444" } });
      expect((await row(conv)).team_id).toBe(anagrafe.id);
      expect(await alertRecipients(sql, await row(conv))).toEqual([people.anagrafe.id]);
    } finally {
      await online(people.tributi.id, false);
      await contactForm("main", false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("a waiting request moved to a group someone of which can answer now: the open tabs learn where it went, and nothing more", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { contacts: { url: null, phone: "+39 06 3333 4444", email: null }, memberIds: [people.anagrafe.id] });
    await openAllWeek();
    await online(people.tributi.id, true);
    await online(people.anagrafe.id, true);
    try {
      const { conv } = await waiting("main", tributi.id);
      const before = await lastEvent(conv);
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: anagrafe.id }, 200, people.tributi.token);
      expect(await updatesSince(conv, before)).toEqual([expect.objectContaining({ handoffTransfer: { at: expect.any(String), team: "Anagrafe" }, handoffExpiresAt: null })]);
    } finally {
      await online(people.tributi.id, false);
      await online(people.anagrafe.id, false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("a move to a closed group says when it is back, by its own hours, in the conversation's language, also for a request already taken (1.0.56)", async () => {
    const phone = "+39 06 3333 4444";
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    const anagrafe = await team("Anagrafe", { hours: closedHours(), contacts: { url: null, phone, email: null }, memberIds: [people.anagrafe.id] });
    // The general hours are open and people of both groups are online: only Anagrafe's own hours are closed.
    await openAllWeek();
    await online(people.tributi.id, true);
    await online(people.anagrafe.id, true);
    try {
      const opensAt = `${closedHours().exceptions[0]!.date}T09:00:00.000Z`;
      const back = (lang: string) => whenText(lang, new Date(opensAt), new Date(), "UTC");
      const it = `La richiesta è stata passata a: Anagrafe. Al momento non c'è nessuno disponibile. Il servizio riprende ${back("it")}: la risposta arriverà qui.`;
      const moved = (message: string, lang: string) => ({ at: expect.any(String), team: "Anagrafe", available: false, opensAt, url: null, contacts: { phone, email: null }, message, lang });
      // Waiting.
      const waits = await waiting("main", tributi.id);
      const first = await lastEvent(waits.conv);
      await admin("POST", `/conversations/${waits.conv}/transfer`, { teamId: anagrafe.id }, 200, people.tributi.token);
      expect((await updatesSince(waits.conv, first)).map((c) => c.handoffTransfer)).toEqual([moved(it, "it")]);
      // Taken by a person, who then moves it: the same line.
      const taken = await waiting("main", tributi.id);
      await admin("POST", `/conversations/${taken.conv}/assign`, {}, 200, people.tributi.token);
      const second = await lastEvent(taken.conv);
      await admin("POST", `/conversations/${taken.conv}/transfer`, { teamId: anagrafe.id }, 200, people.tributi.token);
      expect(await updatesSince(taken.conv, second)).toEqual([expect.objectContaining({ mode: "assistant", handoffTransfer: moved(it, "it") })]);
      // A visitor who writes in English, on the same Italian site.
      const english = await waiting("main", tributi.id);
      await sql`UPDATE messages SET content = 'Good morning, I would like to change my address please' WHERE conversation_id = ${english.conv}`;
      const third = await lastEvent(english.conv);
      await admin("POST", `/conversations/${english.conv}/transfer`, { teamId: anagrafe.id }, 200, people.tributi.token);
      expect((await updatesSince(english.conv, third)).map((c) => c.handoffTransfer)).toEqual([
        moved(`Your request has been passed to: Anagrafe. Nobody there is available right now: they are back ${back("en")} and will answer you here.`, "en"),
      ]);
      // A reload reads where it went, as before: the line is told once, with the move.
      expect((await visitorConv(waits.token, waits.conv)).handoffTransfer).toEqual({ at: expect.any(String), team: "Anagrafe" });

      // To the general queue, closed until then: the team is back, by the general hours.
      await admin("PUT", "/operator-hours", { hours: { ...closedHours(), outsideHours: "contact" } }, 200);
      const fourth = await lastEvent(waits.conv);
      await admin("POST", `/conversations/${waits.conv}/transfer`, { teamId: null }, 200);
      expect((await updatesSince(waits.conv, fourth)).map((c) => c.handoffTransfer)).toEqual([
        { at: expect.any(String), team: null, available: false, opensAt, url: null, message: `La richiesta è stata passata al team. Al momento non c'è nessuno disponibile. Il team torna ${back("it")}: la risposta arriverà qui.`, lang: "it" },
      ]);
    } finally {
      await online(people.tributi.id, false);
      await online(people.anagrafe.id, false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET mode = 'assistant', handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  describe("an assistant limited to some groups (1.0.56)", () => {
    let limited: string;
    const limit = (teamIds: string[] | null, status = 200) => admin("PATCH", `/assistants/${limited}`, { handoff: { ...HANDOFF, teamIds } }, status);
    const assistant = () => admin("GET", `/assistants/${limited}`, undefined, 200);
    const offered = async (site: string) => ((await config(site)).handoff.teams ?? []).map((t: { name: string }) => t.name);
    const groups = async () => ({
      turismo: await team("Turismo", { description: "Visite guidate, eventi, alloggi", memberIds: [people.anagrafe.id] }),
      tributi: await team("Tributi", { description: "TARI, IMU", memberIds: [people.tributi.id] }),
      musei: await team("Musei", { description: "Mostre e biglietti", memberIds: [people.anagrafe.id] }),
    });

    beforeAll(async () => {
      const a = await admin("POST", "/assistants", { name: "Assistente del turismo", mainLanguage: "it", modelAlias: "standard", handoff: HANDOFF }, 201);
      limited = a.id;
      sites.turismo = (await admin("POST", "/widgets", { assistantId: a.id, name: "Sito del turismo", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id;
    });

    afterEach(async () => {
      await sql`UPDATE conversations SET mode = 'assistant', handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await limit(null);
      await removeTeams();
    });

    it("offers every group by default, new ones too; limited, only its own in the start settings, on the card and in what is suggested", async () => {
      const { turismo, musei } = await groups();
      expect((await assistant()).handoff.teamIds).toBeNull();
      expect(await offered("turismo")).toEqual(["Turismo", "Tributi", "Musei"]);

      // The organization's order, whatever the list's; twice the same is once.
      expect((await limit([musei.id, turismo.id, musei.id])).handoff.teamIds).toEqual([musei.id, turismo.id]);
      expect(await offered("turismo")).toEqual(["Turismo", "Musei"]);
      const token = await session("turismo");
      const card = await ask(token, await conversation(token), "Vorrei parlare con una persona per la TARI");
      const proposed = card.of("handoff.proposed")!.data;
      expect(proposed.teams.map((t: { name: string }) => t.name)).toEqual(["Turismo", "Musei"]);
      // The words name a group it does not offer: none is suggested in its place.
      expect(proposed).not.toHaveProperty("proposedTeamId");
      const again = await ask(token, await conversation(token), "Vorrei parlare con una persona dei musei");
      expect(again.of("handoff.proposed")!.data.proposedTeamId).toBe(musei.id);

      // A group added later: offered where every group is, not here. The other assistants are as before.
      await team("Biblioteca");
      expect(await offered("turismo")).toEqual(["Turismo", "Musei"]);
      expect(await offered("main")).toEqual(["Turismo", "Tributi", "Musei", "Biblioteca"]);

      // An older console page sends the settings without the field: kept. Null: every group again.
      await admin("PATCH", `/assistants/${limited}`, { handoff: { ...HANDOFF, message: "Ti risponderemo presto." } }, 200);
      expect((await assistant()).handoff.teamIds).toEqual([musei.id, turismo.id]);
      await limit(null);
      expect(await offered("turismo")).toEqual(["Turismo", "Tributi", "Musei", "Biblioteca"]);
    });

    it("the model may name only a group it offers", async () => {
      const { turismo, musei } = await groups();
      await limit([turismo.id, musei.id]);
      const row = (await getAssistant(sql, tenantId, limited))!;
      const names = (await offeredTeams(sql, row)).map((t) => t.name);
      expect(names).toEqual(["Turismo", "Musei"]);
      const tool = JSON.stringify(handoffToolFor(true, await offeredTeams(sql, row), "general"));
      expect(tool).toContain("Musei");
      expect(tool).not.toContain("Tributi");
    });

    it("refuses a group it does not offer sent by hand, on both routes, and records nothing; its own is taken", async () => {
      const { turismo, tributi } = await groups();
      await limit([turismo.id]);
      await contactForm("turismo", true);
      const token = await session("turismo");
      const conv = await conversation(token);
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: "Buongiorno", status: "complete" })}`;
      expect((await handoff(token, conv, { teamId: tributi.id }, 409)).error.details.reason).toBe("team_not_offered");
      expect((await contact(token, conv, { email: "visitatore@example.org", teamId: tributi.id }, 409)).error.details.reason).toBe("team_not_offered");
      expect((await sql`SELECT handoff_at, handoff_contact, team_id FROM conversations WHERE id = ${conv}`)[0]).toEqual({ handoff_at: null, handoff_contact: null, team_id: null });
      expect(await sql`SELECT 1 FROM team_events WHERE conversation_id = ${conv}`).toHaveLength(0);
      await handoff(token, conv, { teamId: turismo.id });
      expect((await row(conv)).team_id).toBe(turismo.id);
    });

    it("an open request stays in its group once it is no longer offered, with its contacts; an operator moves one to any group", async () => {
      const { turismo, tributi } = await groups();
      const own = { url: null, phone: "+39 06 1111 2222", email: null };
      const eventi = await team("Eventi", { contacts: own, memberIds: [people.anagrafe.id] });
      const { token, conv } = await waiting("turismo", eventi.id);
      await limit([turismo.id]);
      // Asked again, reminded or with a contact left: still that group's.
      expect(await handoff(token, conv, {})).toMatchObject({ contacts: { phone: own.phone } });
      expect((await row(conv)).team_id).toBe(eventi.id);
      expect(ids(await admin("GET", `/conversations?handoff=waiting&team=${eventi.id}`, undefined, 200))).toEqual([conv]);
      // Handed back and asked for again without a choice: its place in that group's queue. A choice is one it offers.
      await admin("POST", `/conversations/${conv}/assign`, {}, 200, people.anagrafe.token);
      await admin("POST", `/conversations/${conv}/release`, { resolve: false, ifAssignment: (await admin("GET", `/conversations/${conv}`, undefined, 200)).assignment }, 200, people.anagrafe.token);
      expect((await handoff(token, conv, { teamId: eventi.id }, 409)).error.details.reason).toBe("team_not_offered");
      await handoff(token, conv, {});
      expect((await row(conv)).team_id).toBe(eventi.id);
      // To a group this assistant never offers.
      expect((await admin("POST", `/conversations/${conv}/transfer`, { teamId: tributi.id }, 200, people.anagrafe.token)).team).toEqual({ id: tributi.id, name: "Tributi" });
      await handoff(token, conv, {});
      expect((await row(conv)).team_id).toBe(tributi.id);
    });

    it("a chosen group deleted leaves the list, in a new version; with none left no group is offered, never every one", async () => {
      const { turismo, tributi, musei } = await groups();
      await limit([turismo.id, musei.id]);
      const before = (await assistant()).version;
      // One it does not list, or an assistant without a limit: no new version.
      await admin("DELETE", `/teams/${(await team("Altro")).id}`, undefined, 204);
      expect((await assistant()).version).toBe(before);
      await admin("DELETE", `/teams/${musei.id}`, undefined, 204);
      expect(await assistant()).toMatchObject({ version: before + 1, handoff: { teamIds: [turismo.id] } });
      const [last] = (await admin("GET", `/assistants/${limited}/versions`, undefined, 200)).items;
      expect(last).toMatchObject({ version: before + 1, note: 'Removed with the deleted group "Musei"', changes: ["handoff"] });

      await admin("DELETE", `/teams/${turismo.id}`, undefined, 204);
      expect((await assistant()).handoff.teamIds).toEqual([]);
      expect((await config("turismo")).handoff).not.toHaveProperty("teams");
      const token = await session("turismo");
      const conv = await conversation(token);
      const card = (await ask(token, conv, "Vorrei parlare con una persona")).of("handoff.proposed")!.data;
      expect(card).not.toHaveProperty("teams");
      expect((await handoff(token, conv, { teamId: tributi.id }, 409)).error.details.reason).toBe("team_not_offered");
      await handoff(token, conv, { proposalId: card.messageId });
      expect((await row(conv)).team_id).toBeNull();
      expect(ids(await admin("GET", "/conversations?handoff=waiting&team=none", undefined, 200))).toEqual([conv]);

      // The version that listed both, restored: neither is there, so still none; with one still there, that one.
      await admin("POST", `/assistants/${limited}/versions/${before}/restore`, {}, 200);
      expect((await assistant()).handoff.teamIds).toEqual([]);
      await limit([tributi.id]);
      const kept = (await assistant()).version;
      await limit(null);
      await admin("POST", `/assistants/${limited}/versions/${kept}/restore`, {}, 200);
      expect((await assistant()).handoff.teamIds).toEqual([tributi.id]);
    });

    describe("a site given another assistant", () => {
      let first: string;
      /** The site's assistant from now on, and its public settings read again. */
      const give = async (assistantId: string) => {
        await admin("PATCH", `/widgets/${sites.turismo!}`, { assistantId }, 200);
        return config("turismo");
      };
      const started = async () => {
        const token = await session("turismo");
        const conv = await conversation(token);
        await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: "Buongiorno", status: "complete" })}`;
        return { token, conv };
      };
      const another = async (extra: Record<string, unknown>) =>
        (await admin("POST", "/assistants", { name: `Altro assistente ${Math.random().toString(36).slice(2, 8)}`, mainLanguage: "it", modelAlias: "standard", handoff: HANDOFF, ...extra }, 201)).id as string;

      beforeAll(() => {
        first = limited;
      });

      afterEach(() => give(first));

      it("a conversation started before takes the groups the site offers now, on both routes, and refuses those it offered then", async () => {
        const { turismo, tributi } = await groups();
        await limit([turismo.id]);
        await contactForm("turismo", true);
        const every = await another({});
        // Started with the one limited to Turismo; the site's assistant now offers every group.
        const [asked, left] = [await started(), await started()];
        expect((await give(every)).handoff.teams.map((t: { name: string }) => t.name)).toEqual(["Turismo", "Tributi", "Musei"]);
        await handoff(asked.token, asked.conv, { teamId: tributi.id });
        expect((await row(asked.conv)).team_id).toBe(tributi.id);
        await contact(left.token, left.conv, { email: "visitatore@example.org", teamId: tributi.id });
        expect((await row(left.conv)).team_id).toBe(tributi.id);
        // The other way round: started while every group was offered, the site is limited to Turismo now.
        const { token, conv } = await started();
        expect((await give(first)).handoff.teams.map((t: { name: string }) => t.name)).toEqual(["Turismo"]);
        expect((await handoff(token, conv, { teamId: tributi.id }, 409)).error.details.reason).toBe("team_not_offered");
        expect((await contact(token, conv, { email: "visitatore@example.org", teamId: tributi.id }, 409)).error.details.reason).toBe("team_not_offered");
        expect((await sql`SELECT handoff_at, handoff_contact, team_id FROM conversations WHERE id = ${conv}`)[0]).toEqual({ handoff_at: null, handoff_contact: null, team_id: null });
        await handoff(token, conv, { teamId: turismo.id });
        expect((await row(conv)).team_id).toBe(turismo.id);
      });

      it("whether a person can be asked for, the contacts, the limit and the other settings are the present assistant's; the webhook names the conversation's", async () => {
        await admin("PATCH", `/widgets/${sites.turismo!}`, { features: { feedback: true, sources: true, history: true, contactForm: true, attachmentsToPerson: true } }, 200);
        const hook = await admin("POST", "/webhooks", { url: "https://hooks.example.com/m-ai-a", events: ["handoff.requested"] }, 201);
        const off = await another({ handoff: { ...HANDOFF, enabled: false } });
        const now = await another({ handoff: { ...HANDOFF, url: "https://www.example.org/nuovi-contatti", waitMinutes: 7 }, redactPii: true });
        const said = "Scrivetemi a mario.rossi@example.com, grazie";
        const masked = redactPii(said);
        expect(masked).not.toContain("mario.rossi");
        // Started while the site offered no person at all.
        await give(off);
        const [asked, left] = [await started(), await started()];
        await handoff(asked.token, asked.conv, {}, 400);
        await give(now);
        const result = await handoff(asked.token, asked.conv, { reason: said });
        expect(result.url).toBe("https://www.example.org/nuovi-contatti");
        expect(Math.round((Date.parse(result.expiresAt) - Date.parse(result.requestedAt)) / 60_000)).toBe(7);
        await contact(left.token, left.conv, { email: "visitatore@example.org", message: said });
        const [a] = await sql`SELECT handoff_reason FROM conversations WHERE id = ${asked.conv}`;
        const [b] = await sql`SELECT handoff_contact->>'message' AS message FROM conversations WHERE id = ${left.conv}`;
        expect([a!.handoff_reason, b!.message]).toEqual([masked, masked]);
        const sent = (await sql<{ body: string }[]>`SELECT payload->>'body' AS body FROM jobs WHERE type = 'deliver_webhook'`).map((j) => JSON.parse(j.body).data.conversation);
        await admin("DELETE", `/webhooks/${hook.webhook.id}`, undefined, 204);
        expect(sent.filter((x) => x.id === asked.conv).map((x) => x.assistantId)).toEqual([off]);
        // What is written and sent to the person who joined, too.
        await admin("POST", `/conversations/${asked.conv}/assign`, {}, 200, people.anagrafe.token);
        await json(req("POST", `/v1/conversations/${asked.conv}/messages`, { token: asked.token, body: { content: said } }), 201);
        const [m] = await sql`SELECT content FROM messages WHERE conversation_id = ${asked.conv} AND role = 'user' ORDER BY created_at DESC, id DESC LIMIT 1`;
        expect(m!.content).toBe(masked);
        const file = await app.request(`/v1/conversations/${asked.conv}/attachments?name=nota.txt`, {
          method: "POST",
          headers: { origin: ORIGIN, authorization: `Bearer ${asked.token}`, "content-type": "text/plain" },
          body: said,
        });
        expect(file.status, await file.clone().text()).toBe(201);
        const [f] = await sql`SELECT text FROM attachments WHERE conversation_id = ${asked.conv}`;
        expect(f!.text).toContain(masked);
      });
    });

    it("a saved group that is gone is left out when the settings are saved back; one newly added is still refused", async () => {
      const { turismo } = await groups();
      await limit([turismo.id]);
      // As a server before 1.0.56 leaves it, or a deletion during a save that adds the group.
      const stale = (ids: string[]) => sql`UPDATE assistants SET handoff = jsonb_set(handoff, '{teamIds}', ${sql.json(ids)}) WHERE id = ${limited}`;
      await stale([turismo.id, "team_gone"]);
      const saved = await assistant();
      expect(saved.handoff.teamIds).toEqual([turismo.id, "team_gone"]);
      expect((await limit([turismo.id, "team_gone", "team_new"], 400)).error.details).toEqual([{ path: "handoff.teamIds", message: "no such group", code: "custom", reason: "unknown_team", missing: ["team_new"] }]);
      await admin("POST", "/assistants/preview", { assistantId: limited, draft: { handoff: saved.handoff }, question: "Quando apre il museo?" }, 200);
      const back = await admin("PATCH", `/assistants/${limited}`, { handoff: saved.handoff, revision: saved.revision }, 200);
      expect(back.handoff.teamIds).toEqual([turismo.id]);
      // Taken off, it is no longer saved: sent again, it is a group that is not there.
      await limit([turismo.id, "team_gone"], 400);
      // The only one, gone: none is offered, never every group.
      await stale(["team_gone"]);
      expect((await limit(["team_gone"])).handoff.teamIds).toEqual([]);
    });

    it("a group deleted while a save adds it does not stay in the list, on update and create", async () => {
      const { turismo } = await groups();
      const doomed = await team("Temporaneo");
      // The deletion is under way (not committed) when the saves arrive, and commits while they are checked.
      const deleting = await sql.reserve();
      let created: string | null = null;
      try {
        await deleting`BEGIN`;
        await deleting`DELETE FROM teams WHERE tenant_id = ${tenantId} AND id = ${doomed.id}`;
        const teamIds = [doomed.id, turismo.id];
        const saves = [limit(teamIds), admin("POST", "/assistants", { name: "Nato durante", modelAlias: "standard", handoff: { ...HANDOFF, teamIds } }, 201)];
        await new Promise((r) => setTimeout(r, 300));
        await deleting`COMMIT`;
        const [updated, made] = await Promise.all(saves);
        created = made.id;
        expect([updated.handoff.teamIds, made.handoff.teamIds]).toEqual([[turismo.id], [turismo.id]]);
      } finally {
        deleting.release();
        if (created) await admin("DELETE", `/assistants/${created}`, undefined, 204);
      }
    });

    it("refuses an id that is not a group of the organization, naming the field, on create and update", async () => {
      const mine = await team("Turismo");
      const theirs = await admin("POST", "/teams", { name: "Di un altro ente", description: "", hours: null, contacts: null, memberIds: [] }, 201, otherKey);
      const wrong = [{ path: "handoff.teamIds", message: "no such group", code: "custom", reason: "unknown_team", missing: [theirs.id, "team_nothere"] }];
      try {
        expect((await limit([mine.id, theirs.id, "team_nothere"], 400)).error.details).toEqual(wrong);
        expect((await admin("POST", "/assistants", { name: "Nuovo", modelAlias: "standard", handoff: { ...HANDOFF, teamIds: [theirs.id, "team_nothere"] } }, 400)).error.details).toEqual(wrong);
        expect((await assistant()).handoff.teamIds).toBeNull();
      } finally {
        await admin("DELETE", `/teams/${theirs.id}`, undefined, 204, otherKey);
      }
    });
  });

  describe("requests that find their group by themselves, by topic (1.0.56)", () => {
    let tributi: { id: string };
    let anagrafe: { id: string };
    let choiceSet: string;
    const choose = (choice: "visitor" | "auto") => admin("PUT", "/team-settings", { choice }, 200);
    /** A visitor who wrote these messages (oldest first), and nothing asked yet. */
    const visitor = async (site: string, ...said: string[]) => {
      const token = await session(site);
      const conv = await conversation(token);
      for (const [i, content] of said.entries())
        await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content, status: "complete", created_at: new Date(Date.now() - (said.length - i) * 1000) })}`;
      return { token, conv };
    };
    const history = async (conv: string) =>
      (await admin("GET", `/conversations/${conv}/teams`, undefined, 200)).map((e: { kind: string; team: { name: string } | null; from: { name: string } | null; note: string | null }) => [e.kind, e.team?.name ?? null, e.from?.name ?? null, e.note]);
    const teamOf = async (conv: string) => (await row(conv)).team_id;
    const requestsOf = async (id: string, query = "") => (await admin("GET", `/teams${query}`, undefined, 200)).teams.find((t: { id: string }) => t.id === id).requests;

    beforeAll(async () => {
      choiceSet = (await admin("GET", "/teams", undefined, 200)).choice;
      const a = await admin("POST", "/assistants", { name: "Assistente degli eventi", mainLanguage: "it", modelAlias: "standard", handoff: HANDOFF }, 201);
      sites.eventi = (await admin("POST", "/widgets", { assistantId: a.id, name: "Sito degli eventi", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id;
      sites.eventiAssistant = a.id;
    });

    beforeEach(async () => {
      tributi = await team("Tributi", { description: "Tasse comunali", topics: ["TARI", "IMU"], memberIds: [people.tributi.id] });
      anagrafe = await team("Anagrafe", { description: "Certificati", topics: ["carta d'identità", "residenza"], memberIds: [people.anagrafe.id] });
      await choose("auto");
    });

    afterEach(async () => {
      await sql`UPDATE conversations SET mode = 'assistant', handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await choose("visitor");
      await removeTeams();
    });

    it("the visitor chooses unless the organization says otherwise; topics and the setting through the API", async () => {
      // As every organization before 1.0.56, and any other one now.
      expect(choiceSet).toBe("visitor");
      expect((await admin("GET", "/teams", undefined, 200, otherKey)).choice).toBe("visitor");
      expect(await admin("GET", "/teams", undefined, 200)).toMatchObject({ choice: "auto", days: 30, teams: [{ topics: ["TARI", "IMU"], requests: { sent: 0, stayed: 0 } }, { topics: ["carta d'identità", "residenza"] }] });
      // The word and the choice are set one without the other.
      expect(await admin("PUT", "/team-settings", { label: "offices" }, 200)).toMatchObject({ label: "offices", choice: "auto" });
      expect(await admin("PUT", "/team-settings", { choice: "auto", label: "groups" }, 200)).toMatchObject({ label: "groups", choice: "auto" });
      await admin("PUT", "/team-settings", {}, 400);
      await admin("PUT", "/team-settings", { choice: "model" }, 400);
      await admin("PUT", "/team-settings", { choice: "visitor" }, 403, people.tributi.token);
      // An older page saves a group without topics: they stay. An empty list takes them away.
      expect((await admin("PUT", `/teams/${tributi.id}`, { name: "Tributi", revision: 0 }, 200)).topics).toEqual(["TARI", "IMU"]);
      expect((await admin("PUT", `/teams/${tributi.id}`, { name: "Tributi", topics: [], revision: 1 }, 200)).topics).toEqual([]);
      const wrong = await admin("POST", "/teams", { name: "Sportello", topics: ["informazioni", "PAS", "sport"] }, 400);
      expect(wrong.error.details).toMatchObject({ reason: "team_topic", topics: ["informazioni"] });
      await admin("GET", "/teams?days=8", undefined, 400);
      expect((await config("main")).handoff.auto).toBe(true);
      await choose("visitor");
      expect((await config("main")).handoff).not.toHaveProperty("auto");
    });

    it("the card names the group instead of asking which; with yes the request is there, named, logged with the topic", async () => {
      const token = await session("main");
      const conv = await conversation(token);
      const card = (await ask(token, conv, "Vorrei parlare con qualcuno per la TARI")).of("handoff.proposed")!.data;
      expect(card.team).toEqual({ id: tributi.id, name: "Tributi" });
      expect(card.line).toMatch(/Se ne occupa: Tributi\.$/);
      expect(card).not.toHaveProperty("teams");
      // Another one than the group named: the card with every group, none marked, behind a button.
      expect(card).toMatchObject({ changeLabel: "Cambiare destinatario", change: { question: card.question, yes: card.yes, no: card.no, teams: [{ id: tributi.id }, { id: anagrafe.id }], teamTexts: { pick: "A chi scrivere?" } } });
      expect(card.change).not.toHaveProperty("proposedTeamId");
      expect(card.change.line).not.toContain("Tributi");
      // Nothing reaches anyone before the visitor's yes.
      expect(await teamOf(conv)).toBeNull();
      const result = await handoff(token, conv, { proposalId: card.messageId });
      expect(result).toMatchObject({ team: { id: tributi.id, name: "Tributi" }, message: `Se ne occupa: Tributi. ${HANDOFF.message}`, change: { label: "Cambiare destinatario", teams: [{ id: anagrafe.id, name: "Anagrafe" }] } });
      expect(await teamOf(conv)).toBe(tributi.id);
      expect(await alertRecipients(sql, await row(conv))).toEqual([people.tributi.id]);
      expect(await history(conv)).toEqual([["proposed", "Tributi", null, "TARI"], ["assigned", "Tributi", null, "TARI"]]);
      expect(await requestsOf(tributi.id)).toEqual({ sent: 1, stayed: 1 });
    });

    it("another group chosen on that card, before anyone is told: only its people hear of the request, and it is the visitor's own choice", async () => {
      const token = await session("main");
      const conv = await conversation(token);
      const card = (await ask(token, conv, "Vorrei parlare con qualcuno per la TARI")).of("handoff.proposed")!.data;
      const result = await handoff(token, conv, { proposalId: card.messageId, teamId: anagrafe.id });
      expect(result).toMatchObject({ team: { id: anagrafe.id, name: "Anagrafe" } });
      expect(result).not.toHaveProperty("change");
      expect(await alertRecipients(sql, await row(conv))).toEqual([people.anagrafe.id]);
      expect(await history(conv)).toEqual([["proposed", "Tributi", null, "TARI"], ["chosen", "Anagrafe", null, null]]);
      expect(await requestsOf(tributi.id)).toEqual({ sent: 0, stayed: 0 });
      // The person button's card has it too; with one group only there is no other to choose.
      const button = await visitor("main", "Quanto costa la TARI?");
      expect((await handoff(button.token, button.conv, { ask: true }, 409)).error.details.card.change.teams.map((t: { name: string }) => t.name)).toEqual(["Tributi", "Anagrafe"]);
      await admin("DELETE", `/teams/${anagrafe.id}`, undefined, 204);
      expect((await handoff(button.token, button.conv, { ask: true }, 409)).error.details.card).not.toHaveProperty("change");
    });

    it("the assistant's own answer: another group than the words show, or none of them, is a question; the same one is told", async () => {
      const a = await admin("POST", "/assistants", { name: "Assistente con modello", mainLanguage: "it", modelAlias: "capture", followUps: false, queryRewrite: false, handoff: HANDOFF }, 201);
      sites.chiede = (await admin("POST", "/widgets", { assistantId: a.id, name: "Sito che chiede", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id;
      const card = async (named: string) => {
        const token = await session("chiede");
        capture.team = named;
        return (await ask(token, await conversation(token), "La TARI di mia nonna è sbagliata, che cosa devo fare adesso?")).of("handoff.proposed")!.data;
      };
      expect((await card("Tributi")).team).toEqual({ id: tributi.id, name: "Tributi" });
      for (const named of [NO_TEAM, "", "Anagrafe"]) {
        const asked = await card(named);
        expect(asked, named).not.toHaveProperty("team");
        expect(asked.teams.map((t: { name: string }) => t.name).slice(0, 2), named).toEqual(named === "Anagrafe" ? ["Anagrafe", "Tributi"] : ["Tributi", "Anagrafe"]);
      }
    });

    it("where the visitor chooses, the one that fits is only marked: yes without a group stays in the general queue", async () => {
      await choose("visitor");
      const token = await session("main");
      const conv = await conversation(token);
      const card = (await ask(token, conv, "Vorrei parlare con qualcuno per la TARI")).of("handoff.proposed")!.data;
      expect(card).toMatchObject({ proposedTeamId: tributi.id, teams: [{ id: tributi.id }, { id: anagrafe.id }] });
      expect(card).not.toHaveProperty("change");
      expect(await handoff(token, conv, { proposalId: card.messageId })).not.toHaveProperty("team");
      expect(await teamOf(conv)).toBeNull();
      expect((await history(conv)).map(([kind]: string[]) => kind)).toEqual(["proposed"]);
    });

    it("a change after yes calls no webhook again, and moves only a request that waits: cancelled, it is not made anew", async () => {
      const hook = await admin("POST", "/webhooks", { url: "https://hooks.example.org/richieste", events: ["handoff.requested"] }, 201);
      const called = async (conv: string) => Number((await sql`SELECT count(*) AS n FROM jobs WHERE tenant_id = ${tenantId} AND payload->>'webhookId' = ${hook.webhook.id} AND payload->>'body' LIKE ${`%"id":"${conv}"%`}`)[0]!.n);
      try {
        const { token, conv } = await visitor("main", "Quanto costa la TARI?");
        await handoff(token, conv, {});
        expect(await called(conv)).toBe(1);
        expect((await handoff(token, conv, { teamId: anagrafe.id, change: true })).team).toEqual({ id: anagrafe.id, name: "Anagrafe" });
        expect(await called(conv)).toBe(1);
        await json(req("POST", `/v1/conversations/${conv}/handoff/cancel`, { token }), 200);
        const late = await handoff(token, conv, { teamId: tributi.id, change: true }, 409);
        expect(late.error.details.reason).toBe("handoff_not_waiting");
        expect((await sql`SELECT handoff_resolved_at IS NOT NULL AS ended, team_id FROM conversations WHERE id = ${conv}`)[0]).toEqual({ ended: true, team_id: anagrafe.id });
        expect(await called(conv)).toBe(1);
        // A choice on a new card makes a new request.
        await handoff(token, conv, { teamId: tributi.id });
        expect(await called(conv)).toBe(2);
      } finally {
        await admin("DELETE", `/webhooks/${hook.webhook.id}`, undefined, 204);
      }
    });

    it("opening the card asks nobody and uses up no request; it has a limit of its own", async () => {
      const { token, conv } = await visitor("main", "Quanto costa la TARI?");
      // One more than the requests a visitor may make in an hour.
      for (let i = 0; i < 11; i++) await handoff(token, conv, { ask: true }, 409);
      expect((await handoff(token, conv, {})).team).toEqual({ id: tributi.id, name: "Tributi" });
      const other = await visitor("main", "Quanto costa la TARI?");
      const subject = (await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${other.conv}`)[0]!.subject_id;
      for (let i = 0; i < 100; i++) await s.limiter.hit(`handoff:ask:${sites.main!}:${subject}`, 100, 3600);
      expect((await handoff(other.token, other.conv, { ask: true }, 429)).error.code).toBe("rate_limited");
      // Without a card to show, the person button makes a request, and counts as one.
      const direct = await visitor("direct", "Buongiorno");
      for (let i = 0; i < 10; i++) await handoff(direct.token, direct.conv, { ask: true });
      await handoff(direct.token, direct.conv, { ask: true }, 429);
    });

    it("pressed while a request waits, the button shows no card: the request keeps its place and its group", async () => {
      const { token, conv } = await visitor("main", "Quanto costa la TARI?");
      await handoff(token, conv, {});
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: "E la carta d'identità?", status: "complete" })}`;
      expect((await handoff(token, conv, { ask: true })).team).toEqual({ id: tributi.id, name: "Tributi" });
      expect(await teamOf(conv)).toBe(tributi.id);
      expect(await history(conv)).toHaveLength(1);
    });

    it("the group of an earlier request that went there by itself gives no change to the next one, which the visitor sent", async () => {
      const { token, conv } = await visitor("main", "Quanto costa la TARI?");
      await handoff(token, conv, {});
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${conv}`;
      await handoff(token, conv, { teamId: tributi.id });
      await handoff(token, conv, { teamId: anagrafe.id, change: true });
      expect(await teamOf(conv)).toBe(tributi.id);
    });

    it("the setting switched off while the card to change is open: the answer says where the request is", async () => {
      const { token, conv } = await visitor("main", "Quanto costa la TARI?");
      await handoff(token, conv, {});
      await choose("visitor");
      const late = await handoff(token, conv, { teamId: anagrafe.id, change: true });
      expect(late).toMatchObject({ team: { id: tributi.id, name: "Tributi" }, message: "La richiesta è stata passata a: Tributi. La risposta arriverà qui appena possibile." });
      expect(late).not.toHaveProperty("change");
      expect(await teamOf(conv)).toBe(tributi.id);
    });

    it("handed back and asked for again with another group: the history says from where, and the first group has not kept it", async () => {
      const { token, conv } = await visitor("main", "Quanto costa la TARI?");
      await handoff(token, conv, {});
      await admin("POST", `/conversations/${conv}/assign`, {}, 200, people.tributi.token);
      await admin("POST", `/conversations/${conv}/release`, { resolve: false, ifAssignment: (await admin("GET", `/conversations/${conv}`, undefined, 200)).assignment }, 200, people.tributi.token);
      expect(await requestsOf(tributi.id)).toEqual({ sent: 1, stayed: 1 });
      await handoff(token, conv, { teamId: anagrafe.id });
      expect(await history(conv)).toEqual([["assigned", "Tributi", null, "TARI"], ["chosen", "Anagrafe", "Tributi", null]]);
      expect([await requestsOf(tributi.id), await requestsOf(anagrafe.id)]).toEqual([{ sent: 1, stayed: 0 }, { sent: 0, stayed: 0 }]);
    });

    it("no group that fits, or two that fit alike: the card with the groups, none marked; the likelier one is only listed first", async () => {
      await team("Servizi sociali", { description: "Aiuto a famiglie e anziani" });
      for (const [text, listed] of [
        ["Vorrei parlare con una persona", ["Tributi", "Anagrafe", "Servizi sociali"]],
        ["Vorrei parlare con qualcuno per la TARI e la carta d'identità", ["Tributi", "Anagrafe", "Servizi sociali"]],
        ["Vorrei parlare con qualcuno per un certificato", ["Anagrafe", "Tributi", "Servizi sociali"]],
        ["C'è posto in una residenza per anziani? Vorrei parlare con qualcuno", ["Anagrafe", "Servizi sociali", "Tributi"]],
        ["Posso pagare a rate? Vorrei parlare con qualcuno", ["Tributi", "Anagrafe", "Servizi sociali"]],
      ] as const) {
        const token = await session("main");
        const conv = await conversation(token);
        const card = (await ask(token, conv, text)).of("handoff.proposed")!.data;
        expect(card.teams.map((t: { name: string }) => t.name), text).toEqual(listed);
        expect(card, text).not.toHaveProperty("team");
        expect(card, text).not.toHaveProperty("proposedTeamId");
        // Yes to the card without a choice: the general queue, never a guess.
        const result = await handoff(token, conv, { proposalId: card.messageId });
        expect(result, text).not.toHaveProperty("team");
        expect(await teamOf(conv), text).toBeNull();
      }
    }, 60_000);

    it("the visitor changes the group while nobody has taken the request; its people are told, and the numbers count it", async () => {
      const { token, conv } = await visitor("main", "Quanto costa la TARI?");
      expect((await handoff(token, conv, {})).team).toEqual({ id: tributi.id, name: "Tributi" });
      const asked = (await sql<{ handoff_at: Date }[]>`SELECT handoff_at FROM conversations WHERE id = ${conv}`)[0]!.handoff_at;
      const seen = (await admin("GET", `/conversations/${conv}`, undefined, 200, people.tributi.token)).assignment;
      const moved = await handoff(token, conv, { teamId: anagrafe.id });
      // Closed from a page of the first group, read before: refused, as after a move by a person (1.0.58).
      expect((await admin("POST", `/conversations/${conv}/release`, { resolve: true, ifAssignment: seen }, 409, people.tributi.token)).error.details).toMatchObject({ reason: "request_changed" });
      expect(moved).toMatchObject({ team: { id: anagrafe.id, name: "Anagrafe" }, message: "La richiesta è stata passata a: Anagrafe. La risposta arriverà qui appena possibile.", change: { teams: [{ id: tributi.id, name: "Tributi" }] } });
      expect(await teamOf(conv)).toBe(anagrafe.id);
      expect(await alertRecipients(sql, await row(conv))).toEqual([people.anagrafe.id]);
      // The same request, at its place.
      expect((await sql<{ handoff_at: Date }[]>`SELECT handoff_at FROM conversations WHERE id = ${conv}`)[0]!.handoff_at).toEqual(asked);
      expect(await history(conv)).toEqual([["assigned", "Tributi", null, "TARI"], ["chosen", "Anagrafe", "Tributi", null]]);
      // To the general queue, and from it to a group again.
      expect(await handoff(token, conv, { teamId: null })).not.toHaveProperty("team");
      expect(await teamOf(conv)).toBeNull();
      await handoff(token, conv, { teamId: tributi.id });
      expect(await teamOf(conv)).toBe(tributi.id);
      expect(await requestsOf(tributi.id, "?days=7")).toEqual({ sent: 1, stayed: 0 });
      expect(await requestsOf(anagrafe.id)).toEqual({ sent: 0, stayed: 0 });
      // The team hears of the request once, not of each change.
      expect(Number((await sql`SELECT count(*) AS n FROM team_events WHERE conversation_id = ${conv} AND kind = 'assigned'`)[0]!.n)).toBe(1);
    });

    it("not once a person has taken the request or moved it: it stays where the team has it, and the visitor reads where", async () => {
      const taken = await visitor("main", "Quanto costa la TARI?");
      await handoff(taken.token, taken.conv, {});
      await admin("POST", `/conversations/${taken.conv}/assign`, {}, 200, people.tributi.token);
      const late = await handoff(taken.token, taken.conv, { teamId: anagrafe.id });
      expect(late).not.toHaveProperty("change");
      expect(await row(taken.conv)).toMatchObject({ team_id: tributi.id, mode: "human", assignee_id: people.tributi.id });
      expect(await history(taken.conv)).toHaveLength(1);

      const moved = await visitor("main", "Quanto costa la TARI?");
      await handoff(moved.token, moved.conv, {});
      const sociale = await team("Sociale", { topics: ["bonus"] });
      await admin("POST", `/conversations/${moved.conv}/transfer`, { teamId: sociale.id }, 200, people.tributi.token);
      const refused = await handoff(moved.token, moved.conv, { teamId: anagrafe.id });
      expect(refused.message).toBe("La richiesta è stata passata a: Sociale. La risposta arriverà qui appena possibile.");
      expect(refused).not.toHaveProperty("change");
      expect(await teamOf(moved.conv)).toBe(sociale.id);
      expect(await requestsOf(tributi.id)).toEqual({ sent: 2, stayed: 1 });
    });

    it("a request the visitor sent to a group themselves is not changed by a later choice, also with the setting on", async () => {
      const { token, conv } = await visitor("main", "Buongiorno");
      await handoff(token, conv, { teamId: tributi.id });
      await handoff(token, conv, { teamId: anagrafe.id });
      expect(await teamOf(conv)).toBe(tributi.id);
    });

    it("the person button (ask): the card that names the group, or the one with the groups; nothing is recorded by asking", async () => {
      const clear = await visitor("main", "Quanto costa la TARI?");
      const named = (await handoff(clear.token, clear.conv, { ask: true }, 409)).error.details;
      expect(named).toMatchObject({ reason: "handoff_ask", card: { team: { id: tributi.id, name: "Tributi" }, yes: expect.any(String), lang: "it" } });
      expect(named.card).not.toHaveProperty("teams");
      const unclear = await visitor("main", "Buongiorno");
      const among = (await handoff(unclear.token, unclear.conv, { ask: true }, 409)).error.details.card;
      expect(among.teams.map((t: { name: string }) => t.name)).toEqual(["Tributi", "Anagrafe"]);
      expect(among).not.toHaveProperty("team");
      for (const { conv } of [clear, unclear]) {
        expect((await sql`SELECT handoff_at, team_id FROM conversations WHERE id = ${conv}`)[0]).toEqual({ handoff_at: null, team_id: null });
        expect(await history(conv)).toEqual([]);
      }
      // With the setting off, `ask` changes nothing: the request is recorded as before.
      await choose("visitor");
      expect(await handoff(unclear.token, unclear.conv, { ask: true })).not.toHaveProperty("team");
      expect(await teamOf(unclear.conv)).toBeNull();
    });

    it("an assistant that does not ask first sends a clear request at once, and an unclear one to the general queue", async () => {
      const clear = await visitor("direct", "Devo rifare la carta d'identità");
      expect((await handoff(clear.token, clear.conv, { ask: true })).team).toEqual({ id: anagrafe.id, name: "Anagrafe" });
      expect(await teamOf(clear.conv)).toBe(anagrafe.id);
      const unclear = await visitor("direct", "Buongiorno");
      expect(await handoff(unclear.token, unclear.conv, { ask: true })).not.toHaveProperty("team");
      expect(await teamOf(unclear.conv)).toBeNull();
      // Off: every request of that site is in the one queue, as before.
      await choose("visitor");
      const before = await visitor("direct", "Devo rifare la carta d'identità");
      await handoff(before.token, before.conv, {});
      expect(await teamOf(before.conv)).toBeNull();
    });

    it("the model reads the groups of an assistant that does not ask first only with the setting on: else its tool is as without groups", async () => {
      const a = await admin("POST", "/assistants", { name: "Assistente diretto", mainLanguage: "it", modelAlias: "capture", followUps: false, queryRewrite: false, handoff: { ...HANDOFF, confirm: false } }, 201);
      sites.modello = (await admin("POST", "/widgets", { assistantId: a.id, name: "Sito diretto", allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id;
      const tool = async () => {
        const token = await session("modello");
        capture.requests = [];
        await ask(token, await conversation(token), "Quali documenti servono per il passaporto?");
        return capture.requests.flatMap((r) => r.tools ?? []).find((t) => t.name === HANDOFF_TOOL)!;
      };
      const auto = await tool();
      expect((auto.parameters as any).properties.team.enum).toEqual(["Tributi", "Anagrafe", NO_TEAM]);
      expect((auto.parameters as any).properties.team.description).toContain("Tributi: Tasse comunali (TARI, IMU); Anagrafe: Certificati (carta d'identità, residenza).");
      await choose("visitor");
      const chosen = await tool();
      await removeTeams();
      const without = await tool();
      expect(without.name).toBe(HANDOFF_TOOL);
      expect(chosen).toEqual(without);
      expect(without.parameters).not.toHaveProperty("properties.team");
    });

    it("never a group outside the assistant's limit, by its words, by a later choice or by hand; none left: the general queue", async () => {
      const eventi = await team("Eventi", { topics: ["concerti"] });
      const limit = (teamIds: string[] | null) => admin("PATCH", `/assistants/${sites.eventiAssistant}`, { handoff: { ...HANDOFF, teamIds } }, 200);
      await limit([eventi.id]);
      try {
        const other = await visitor("eventi", "Quanto costa la TARI?");
        const card = (await handoff(other.token, other.conv, { ask: true }, 409)).error.details.card;
        expect(card.teams.map((t: { name: string }) => t.name)).toEqual(["Eventi"]);
        expect(await handoff(other.token, other.conv, {})).not.toHaveProperty("team");
        expect(await teamOf(other.conv)).toBeNull();
        // Its own fits; another one, sent by hand for the change, is refused and the request stays.
        const own = await visitor("eventi", "Dove sono i concerti?");
        expect((await handoff(own.token, own.conv, {})).team).toEqual({ id: eventi.id, name: "Eventi" });
        expect((await handoff(own.token, own.conv, { teamId: tributi.id }, 409)).error.details.reason).toBe("team_not_offered");
        expect(await teamOf(own.conv)).toBe(eventi.id);
        // The group the card named is no longer offered when the visitor says yes: asked again, not sent there.
        const late = await conversation(own.token);
        const offer = (await ask(own.token, late, "Vorrei parlare con qualcuno per i concerti")).of("handoff.proposed")!.data;
        expect(offer.team.id).toBe(eventi.id);
        await limit([tributi.id]);
        expect((await handoff(own.token, late, { proposalId: offer.messageId }, 409)).error.details.reason).toBe("team_not_offered");
        expect(await teamOf(late)).toBeNull();
        await limit([]);
        const none = await visitor("eventi", "Dove sono i concerti?");
        expect(await handoff(none.token, none.conv, { ask: true })).not.toHaveProperty("team");
        expect(await teamOf(none.conv)).toBeNull();
      } finally {
        await limit(null);
      }
    });

    it("never a group of another organization, by its topics or by hand; an offer of another conversation gives nothing", async () => {
      const theirs = await admin("POST", "/teams", { name: "Ufficio passaporti", topics: ["passaporto"], memberIds: [otherUserId] }, 201, otherKey);
      try {
        const { token, conv } = await visitor("main", "Devo rifare il passaporto");
        expect(await handoff(token, conv, {})).not.toHaveProperty("team");
        expect(await teamOf(conv)).toBeNull();
        await handoff(token, conv, { teamId: theirs.id });
        expect(await teamOf(conv)).toBeNull();
        const mine = await visitor("main", "Quanto costa la TARI?");
        await handoff(mine.token, mine.conv, {});
        expect((await handoff(mine.token, mine.conv, { teamId: theirs.id }, 409)).error.details.reason).toBe("team_not_offered");
        expect(await teamOf(mine.conv)).toBe(tributi.id);

        // The offer another visitor got («Tributi») does not route this visitor's request.
        const theirToken = await session("main");
        const offer = (await ask(theirToken, await conversation(theirToken), "Vorrei parlare con qualcuno per la TARI")).of("handoff.proposed")!.data;
        const crafted = await visitor("main", "Buongiorno");
        await req("POST", `/v1/conversations/${crafted.conv}/handoff`, { token: crafted.token, body: { proposalId: offer.messageId } });
        expect(await teamOf(crafted.conv)).toBeNull();
        // Nor a contact this visitor leaves without a group, which goes by the latest offer of their own conversation.
        await contactForm("main", true);
        const left = await visitor("main", "Buongiorno");
        await contact(left.token, left.conv, { email: "visitatore@example.org" });
        expect(await teamOf(left.conv)).toBeNull();
      } finally {
        await contactForm("main", false);
        await admin("DELETE", `/teams/${theirs.id}`, undefined, 204, otherKey);
      }
    });

    it("yes sends the request to the group the card named, also when the topics or the setting changed since", async () => {
      const token = await session("main");
      const conv = await conversation(token);
      const card = (await ask(token, conv, "Vorrei parlare con qualcuno per la TARI")).of("handoff.proposed")!.data;
      await admin("PUT", `/teams/${tributi.id}`, { name: "Tributi", topics: [], revision: 0 }, 200);
      await choose("visitor");
      expect((await handoff(token, conv, { proposalId: card.messageId })).team).toEqual({ id: tributi.id, name: "Tributi" });
      expect(await teamOf(conv)).toBe(tributi.id);
    });

    it("a closed group does what a chosen one does, and says who it is: its contacts, nothing recorded, another group with one tap", async () => {
      const contacts = { url: "https://www.example.org/tributi", phone: "+39 06 1111 2222", email: "tributi@example.org" };
      await admin("PUT", `/teams/${tributi.id}`, { name: "Tributi", topics: ["TARI"], hours: closedHours(), contacts, memberIds: [people.tributi.id], revision: 0 }, 200);
      await openAllWeek();
      await contactForm("main", true);
      try {
        const { token, conv } = await visitor("main", "Quanto costa la TARI?");
        const card = (await handoff(token, conv, { ask: true }, 409)).error.details.card;
        expect(card.line).toMatch(/Se ne occupa: Tributi\. Non disponibile ora\.$/);
        const closed = await handoff(token, conv, {});
        expect(closed).toMatchObject({ recorded: false, available: false, url: contacts.url, contacts: { phone: contacts.phone, email: contacts.email }, team: { id: tributi.id }, change: { teams: [{ id: anagrafe.id }] } });
        expect(closed.message).toMatch(/^Se ne occupa: Tributi\. /);
        expect((await sql`SELECT handoff_at, team_id FROM conversations WHERE id = ${conv}`)[0]).toEqual({ handoff_at: null, team_id: null });
        // The contact left under it goes there; the other group, chosen instead, takes the request.
        await contact(token, conv, { email: "visitatore@example.org" });
        expect(await teamOf(conv)).toBe(tributi.id);
        const other = await visitor("main", "Quanto costa la TARI?");
        await handoff(other.token, other.conv, {});
        await handoff(other.token, other.conv, { teamId: anagrafe.id });
        expect(await teamOf(other.conv)).toBe(anagrafe.id);
      } finally {
        await contactForm("main", false);
      }
    });

    it("the notice names the group once: gone there by itself, chosen or moved; with the standard text and the administrator's own, open, nobody there and closed", async () => {
      const { assistantId } = await admin("GET", `/widgets/${sites.main!}`, undefined, 200);
      const say = (message: string) => admin("PATCH", `/assistants/${assistantId}`, { handoff: { ...HANDOFF, message } }, 200);
      const times = (r: { message: string }, name: string) => r.message.split(name).length - 1;
      try {
        for (const state of ["open", "nobody", "closed"] as const) {
          if (state !== "open") await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }, outsideHours: "message" } }, 200);
          await online(people.tributi.id, false);
          if (state === "closed") for (const t of [tributi, anagrafe]) await admin("PUT", `/teams/${t.id}`, { name: t.name, hours: closedHours(), revision: 0 }, 200);
          for (const text of [messages("en").handoff, HANDOFF.message]) {
            await say(text);
            const own = text === HANDOFF.message && state === "open";
            const by = await visitor("main", "Quanto costa la TARI?");
            const first = await handoff(by.token, by.conv, {});
            expect(first.message, `${state}: ${text}`).toMatch(/^Se ne occupa: Tributi\. /);
            expect(times(first, "Tributi"), first.message).toBe(1);
            const moved = await handoff(by.token, by.conv, { teamId: anagrafe.id, change: true });
            expect([times(moved, "Anagrafe"), times(moved, "Tributi")], moved.message).toEqual([1, 0]);
            const picked = await visitor("main", "Buongiorno");
            const chosen = await handoff(picked.token, picked.conv, { teamId: tributi.id });
            // The administrator's own text stays as written: the card, and the line above the message box, name the group.
            expect(times(chosen, "Tributi"), chosen.message).toBe(own ? 0 : 1);
            expect(chosen.team).toEqual({ id: tributi.id, name: "Tributi" });
          }
        }
      } finally {
        await say(HANDOFF.message);
      }
    }, 60_000);

    it("nobody there now: the widget is told when the group the request went to is back, also where the assistant does not ask first", async () => {
      // The general queue is back in two days at 13:00, Tributi in three at 9:00.
      const day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(Date.now() + 2 * 86_400_000).getUTCDay()]!;
      await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { [day]: [{ from: "13:00", to: "14:00" }] }, exceptions: [], outsideHours: "message" } }, 200);
      await admin("PUT", `/teams/${tributi.id}`, { name: "Tributi", hours: closedHours(), revision: 0 }, 200);
      for (const site of ["main", "direct"]) {
        const { token, conv } = await visitor(site, "Quanto costa la TARI?");
        const back = async () => {
          const { handoffTeam } = await visitorConv(token, conv);
          const own = (await config(site)).handoff.returns.find((r: { teams: (string | null)[] }) => r.teams.includes(handoffTeam));
          return [handoffTeam, own?.texts.it];
        };
        const first = await handoff(token, conv, {});
        expect(first, site).toMatchObject({ team: { id: tributi.id }, available: false, recorded: true });
        expect(await back(), site).toEqual(["Tributi", expect.stringMatching(/alle 9:00\.$/)]);
        expect(first.message, site).toContain("alle 9:00");
        await handoff(token, conv, { teamId: anagrafe.id, change: true });
        expect(await back(), site).toEqual(["Anagrafe", expect.stringMatching(/alle 13:00\.$/)]);
      }
      // The card, and so the groups to choose from, only where the assistant asks first.
      expect((await config("direct")).handoff).not.toHaveProperty("teams");
    });

    it("a request asked for again keeps its group; the next one is told by its own words", async () => {
      const { token, conv } = await visitor("main", "Quanto costa la TARI?");
      await handoff(token, conv, {});
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: "E la carta d'identità?", status: "complete" })}`;
      const reminded = await handoff(token, conv, {});
      expect(reminded.team).toEqual({ id: tributi.id, name: "Tributi" });
      expect(reminded).not.toHaveProperty("change");
      expect(await teamOf(conv)).toBe(tributi.id);
      expect(await history(conv)).toHaveLength(1);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${conv}`;
      const again = (await ask(token, conv, "Vorrei parlare con qualcuno per la carta d'identità")).of("handoff.proposed")!.data;
      expect(again.team.id).toBe(anagrafe.id);
      await handoff(token, conv, { proposalId: again.messageId });
      expect(await teamOf(conv)).toBe(anagrafe.id);
      expect([await requestsOf(tributi.id), await requestsOf(anagrafe.id)]).toEqual([{ sent: 1, stayed: 1 }, { sent: 1, stayed: 1 }]);
    });
  });

  it("a group deleted while it is chosen is 409 team_not_offered, never a server error", async () => {
    const doomed = await team("Temporaneo", { memberIds: [people.tributi.id] });
    const token = await session("main");
    const conv = await conversation(token);
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: "Buongiorno", status: "complete" })}`;
    // The group's deletion is under way (not committed) when the visitor's choice arrives, and commits while it is read.
    const deleting = await sql.reserve();
    try {
      await deleting`BEGIN`;
      await deleting`DELETE FROM teams WHERE tenant_id = ${tenantId} AND id = ${doomed.id}`;
      const chosen = req("POST", `/v1/conversations/${conv}/handoff`, { token, body: { teamId: doomed.id } });
      await new Promise((r) => setTimeout(r, 300));
      await deleting`COMMIT`;
      const res = await chosen;
      expect(res.status, await res.clone().text()).toBe(409);
      expect(await res.text()).toContain("team_not_offered");
      expect((await row(conv)).team_id).toBeNull();
      expect(await sql`SELECT 1 FROM team_events WHERE conversation_id = ${conv}`).toHaveLength(0);
    } finally {
      deleting.release();
      await removeTeams();
    }
  });

  it("a move to a group deleted at that moment is 404, never a server error, and the request stays where it was", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    const doomed = await team("Temporaneo", { memberIds: [people.anagrafe.id] });
    const { conv } = await waiting("main", tributi.id);
    // The group's deletion is under way (not committed) when the move arrives, and commits while it is read.
    const deleting = await sql.reserve();
    try {
      await deleting`BEGIN`;
      await deleting`DELETE FROM teams WHERE tenant_id = ${tenantId} AND id = ${doomed.id}`;
      const moving = req("POST", `/v1/admin/conversations/${conv}/transfer`, { token: people.tributi.token, body: { teamId: doomed.id }, origin: null });
      await new Promise((r) => setTimeout(r, 300));
      await deleting`COMMIT`;
      const res = await moving;
      expect(res.status, await res.clone().text()).toBe(404);
      expect((await row(conv)).team_id).toBe(tributi.id);
    } finally {
      deleting.release();
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("counts only people who may answer on the request's site: presence, alerts and the office e-mail share the rule", async () => {
    const tributi = await team("Tributi", { memberIds: [people.tributi.id] });
    await openAllWeek();
    // Tina may answer only on the other site, and is online; Aldo, who may answer here, is not.
    await sql`UPDATE console_users SET widget_scope = ${[sites.direct!]} WHERE id = ${people.tributi.id}`;
    await online(people.tributi.id, true);
    await online(people.anagrafe.id, false);
    try {
      const cfg = await config("main");
      expect(cfg.handoff.teams.map((t: { name: string; open: boolean }) => [t.name, t.open])).toEqual([["Tributi", false]]);
      // Her request on this site: nobody of the group may answer it, so it is everyone's who may (Aldo), with the
      // group's contacts as nobody can answer now.
      const { conv, result } = await waiting("main", tributi.id);
      expect(result.available).toBe(false);
      expect(await alertRecipients(sql, await row(conv))).toEqual([people.anagrafe.id]);
      // In the console's list (no site), she counts.
      const listed = (await admin("GET", "/teams", undefined, 200)).teams;
      expect(listed.map((t: { status: { open: boolean; online: number } }) => [t.status.open, t.status.online])).toEqual([[true, 1]]);
      // Disabled, she counts nowhere.
      await sql`UPDATE console_users SET widget_scope = NULL, disabled = true WHERE id = ${people.tributi.id}`;
      expect((await admin("GET", "/teams", undefined, 200)).teams[0].status.online).toBe(0);
    } finally {
      await sql`UPDATE console_users SET widget_scope = NULL, disabled = false WHERE id = ${people.tributi.id}`;
      await online(people.tributi.id, false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
    }
  });

  it("a return is told in the time of its own hours, and none for a destination where someone answers now (1.0.56)", async () => {
    const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const day = (timeZone: string, from: string, to: string) => ({ timeZone, weekly: {}, exceptions: [{ date, ranges: [{ from, to }] }] });
    // The same moment by two clocks: midnight in UTC is nine in the morning in Tokyo.
    await team("Tokyo", { hours: day("Asia/Tokyo", "09:00", "10:00") });
    await team("Londra", { hours: day("UTC", "00:00", "01:00") });
    try {
      await openAllWeek();
      const returns = async () => (await config("main")).handoff.returns as { teams: (string | null)[]; at: string | null; texts: Record<string, string> }[];
      const all = await returns();
      const of = (name: string | null) => all.find((r) => r.teams.includes(name))!;
      expect([of("Tokyo").at, of("Londra").at, of(null).at]).toEqual([`${date}T00:00:00.000Z`, `${date}T00:00:00.000Z`, null]);
      expect(of("Tokyo").texts.it).toMatch(/\D9:00\.$/);
      expect(of("Londra").texts.it).toMatch(/\D0?0:00\.$/);
      // Someone of the general queue is there: nothing to say of it.
      await online(people.tributi.id, true);
      expect((await config("main")).handoff.availability).toMatchObject({ open: true });
      expect((await returns()).map((r) => r.teams).sort()).toEqual([["Londra"], ["Tokyo"]]);
    } finally {
      await online(people.tributi.id, false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await removeTeams();
    }
  });

  it("the start screen gives a return time only when the general queue and every group are closed by their hours", async () => {
    const ALL_WEEK = { timeZone: "UTC", weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }, exceptions: [] };
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const opensTomorrow = { timeZone: "UTC", weekly: {}, exceptions: [{ date: tomorrow, ranges: [{ from: "09:00", to: "10:00" }] }] };
    const availability = async () => (await config("main")).handoff.availability as { open: boolean; opensAt: string | null };
    // Nobody is online.
    await openAllWeek();
    await team("Tributi", { hours: opensTomorrow });
    try {
      // Within the general hours with nobody online: nobody now (a request is recorded), not the group's later time.
      expect(await availability()).toMatchObject({ open: false, opensAt: null });
      // The general queue closed by its hours, a group within its own with nobody online: nobody now, not the general time.
      await admin("PUT", "/operator-hours", { hours: { ...closedHours(), outsideHours: "contact" } }, 200);
      const within = await team("Anagrafe", { hours: ALL_WEEK });
      expect(await availability()).toMatchObject({ open: false, opensAt: null });
      // Every one closed by its hours: the earliest reopening, the group's tomorrow before the general queue's.
      await admin("DELETE", `/teams/${within.id}`, undefined, 204);
      expect(await availability()).toMatchObject({ open: false, opensAt: `${tomorrow}T09:00:00.000Z` });
    } finally {
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await removeTeams();
    }
  });

  it("the start screen and a request count only people who may answer on their site, without groups too (the alerts' rule)", async () => {
    await openAllWeek();
    // Tina may answer only on the other site, and is online; nobody else is.
    await sql`UPDATE console_users SET widget_scope = ${[sites.direct!]} WHERE id = ${people.tributi.id}`;
    await online(people.tributi.id, true);
    try {
      expect((await config("main")).handoff.availability).toMatchObject({ open: false });
      expect((await config("direct")).handoff.availability).toMatchObject({ open: true });
      // The assistant's card here says nobody is there.
      const token = await session("main");
      const r = await ask(token, await conversation(token), "Vorrei parlare con una persona");
      expect(r.of("handoff.proposed")!.data.away).toBeTruthy();
      // A request here: nobody who may answer it is there.
      const { result } = await waiting("main");
      expect(result.available).toBe(false);
    } finally {
      await sql`UPDATE console_users SET widget_scope = NULL WHERE id = ${people.tributi.id}`;
      await online(people.tributi.id, false);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
    }
  });

  it("keeps organizations apart: another organization's group or person is never reached", async () => {
    const mine = await team("Tributi");
    const theirs = await admin("POST", "/teams", { name: "Tributi", memberIds: [otherUserId] }, 201, otherKey);
    try {
      // A visitor naming another organization's group: not offered here (409), and nothing is recorded.
      const t = await session("main");
      const c = await conversation(t);
      await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: c, role: "user", content: "Buongiorno", status: "complete" })}`;
      expect(JSON.stringify(await handoff(t, c, { teamId: theirs.id }, 409))).toContain("team_not_offered");
      const { conv } = await waiting("main", null);
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).team).toBeNull();
      // Moving to it: not there.
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: theirs.id }, 404);
      // Their filter and history do not reach this conversation.
      await admin("GET", `/conversations/${conv}/teams`, undefined, 404, otherKey);
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: theirs.id }, 404, otherKey);
      // The keys hold in the database too: a member, a request's group and a log line across organizations are refused.
      await expect(sql`INSERT INTO team_members (tenant_id, team_id, user_id) VALUES (${tenantId}, ${mine.id}, ${otherUserId})`).rejects.toThrow(/foreign key/);
      await expect(sql`INSERT INTO team_members (tenant_id, team_id, user_id) VALUES (${otherTenant}, ${mine.id}, ${otherUserId})`).rejects.toThrow(/foreign key/);
      await expect(sql`UPDATE conversations SET team_id = ${theirs.id} WHERE id = ${conv}`).rejects.toThrow(/foreign key/);
      await expect(sql`INSERT INTO team_events (id, tenant_id, conversation_id, kind) VALUES (${newId("tev")}, ${otherTenant}, ${conv}, 'chosen')`).rejects.toThrow(/foreign key/);
      // A group deleted: its requests go back to the general queue, their history stays.
      await sql`UPDATE conversations SET team_id = ${mine.id} WHERE id = ${conv}`;
      await admin("DELETE", `/teams/${mine.id}`, undefined, 204);
      expect((await admin("GET", `/conversations/${conv}`, undefined, 200)).team).toBeNull();
      expect((await admin("GET", `/conversations/${conv}/teams`, undefined, 200)).length).toBeGreaterThan(0);
    } finally {
      await sql`UPDATE conversations SET handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
      await removeTeams();
      await admin("DELETE", `/teams/${theirs.id}`, undefined, 204, otherKey);
    }
  });
});

/**
 * A delayed alert about a visitor's message (1.0.55, CX15 M3): a person whose console already showed them that message
 * (their read position, POST /v1/admin/me/reads) by the time the alert goes is not told; an unread message still is,
 * and so is one only a colleague read, or a newer one than the person read. A request's alert («New request») goes as
 * before, whatever was read. The push service is a stand-in that takes everything.
 */
import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deliverOperatorAlert, forgetPushKeys, pushKeys, type AlertDeps } from "../src/inbox/alerts.js";
import { createLogger } from "../src/lib/log.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";

describe.skipIf(!DB)("alerts about a message already read (postgres)", () => {
  let t: ConsoleApp;
  let deps: AlertDeps;
  let widgetId: string;
  /** The push addresses alerts went to. */
  let pushed: string[] = [];

  const visitorCall = async (method: string, path: string, token: string | null, body: unknown) => {
    const r = await t.app.request(path, {
      method,
      headers: { origin: ORIGIN, "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    expect(r.status, text).toBeLessThan(300);
    return text ? JSON.parse(text) : null;
  };
  /** A visitor asks for a person; Anna takes it over. */
  const takenBy = async (token: string) => {
    const v = (await visitorCall("POST", "/v1/sessions", null, { widgetId, anonymousId: `read-${Math.random().toString(36).slice(2)}-abcdefghij` })).token as string;
    const id = (await visitorCall("POST", "/v1/conversations", v, {})).id as string;
    await visitorCall("POST", `/v1/conversations/${id}/handoff`, v, { reason: "Vorrei parlare con qualcuno" });
    expect((await t.call(token, "POST", `/conversations/${id}/assign`, {})).status).toBe(200);
    await t.sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    return { id, v };
  };
  /** The visitor writes; the time of the message, as the console reads it. */
  const writes = async (c: { id: string; v: string }, content: string) => {
    await visitorCall("POST", `/v1/conversations/${c.id}/messages`, c.v, { content });
    const [m] = await t.sql<{ created_at: Date }[]>`SELECT created_at FROM messages WHERE conversation_id = ${c.id} AND role = 'user' ORDER BY created_at DESC LIMIT 1`;
    return m!.created_at.toISOString();
  };
  const reads = async (token: string, conversationId: string, at: string) =>
    expect((await t.call(token, "POST", "/me/reads", { conversationId, at })).body).toEqual({ read: true });
  /** Runs the alert jobs queued so far, as the worker would. */
  const runAlerts = async () => {
    const jobs = await t.sql<{ id: string; tenant_id: string; payload: Record<string, unknown> }[]>`
      DELETE FROM jobs WHERE type = 'operator_alert' RETURNING id, tenant_id, payload`;
    for (const j of jobs.sort((a, b) => a.id.localeCompare(b.id))) await deliverOperatorAlert(deps, j);
  };
  const subscription = (name: string) => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return { endpoint: `https://push.example.org/send/${name}`, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
  };
  let anna: { id: string; token: string };
  let bruno: { id: string; token: string };

  beforeAll(async () => {
    t = await consoleApp(DB!);
    deps = { sql: t.sql, log: createLogger("silent"), cfg: t.s.cfg, key: t.s.secretsKey, send: async (sub) => (pushed.push(sub.endpoint.split("/").at(-1)!), 201) };
    forgetPushKeys();
    await pushKeys(deps, { make: true });
    const a = (await t.admin("POST", "/assistants", { name: "Help", handoff: { enabled: true, message: "A person will join.", url: null, label: null }, followUps: false, queryRewrite: false })).body;
    widgetId = (await t.admin("POST", "/widgets", { assistantId: a.id, name: "Shop", allowedOrigins: [ORIGIN] })).body.widget.id;
    await t.admin("PUT", "/saved-replies/greeting", { enabled: false });
    anna = await t.user("agent", "anna@shop.example");
    bruno = await t.user("agent", "bruno@shop.example");
    for (const [who, name] of [[anna, "anna"], [bruno, "bruno"]] as const)
      expect((await t.call(who.token, "PUT", "/me/alerts/device", { subscription: subscription(name), language: "en" })).status).toBe(200);
  });
  afterAll(async () => {
    forgetPushKeys();
    await t?.close();
  });
  beforeEach(() => {
    pushed = [];
  });

  it("does not tell a person of a message their console already showed them", async () => {
    const c = await takenBy(anna.token);
    const at = await writes(c, "Sono ancora qui");
    await reads(anna.token, c.id, at);
    await runAlerts();
    expect(pushed).toEqual([]);
  });

  it("still tells of an unread message, of one only a colleague read, and of one newer than what was read", async () => {
    const unread = await takenBy(anna.token);
    await writes(unread, "Pronto?");
    await runAlerts();
    expect(pushed).toEqual(["anna"]);

    pushed = [];
    const colleague = await takenBy(anna.token);
    const at = await writes(colleague, "C'è qualcuno?");
    await reads(bruno.token, colleague.id, at);
    await runAlerts();
    expect(pushed).toEqual(["anna"]);

    pushed = [];
    const newer = await takenBy(anna.token);
    const first = await writes(newer, "Primo messaggio");
    await reads(anna.token, newer.id, first);
    await new Promise((r) => setTimeout(r, 15));
    await writes(newer, "Secondo messaggio");
    await runAlerts();
    // The first is read: no alert for it; the second is not: one alert.
    expect(pushed).toEqual(["anna"]);
  });

  it("sends a request's alert as before, whatever was read", async () => {
    const v = (await visitorCall("POST", "/v1/sessions", null, { widgetId, anonymousId: `read-req-${Math.random().toString(36).slice(2)}-abcdefghij` })).token as string;
    const id = (await visitorCall("POST", "/v1/conversations", v, {})).id as string;
    await visitorCall("POST", `/v1/conversations/${id}/handoff`, v, { reason: "Una persona, per favore" });
    await reads(anna.token, id, new Date().toISOString());
    await runAlerts();
    expect(pushed.sort()).toEqual(["anna", "bruno"]);
  });
});

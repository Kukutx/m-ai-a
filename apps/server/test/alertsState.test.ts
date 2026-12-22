/**
 * What administrators see of the alerts with the console closed (1.0.56), on a real database (TEST_DATABASE_URL; the
 * schema is dropped and recreated): who of those who answer requests gets them, and whether nobody does while visitors
 * may ask for a person. Each organization by itself, and nobody else is told.
 */
import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { pushKeys } from "../src/inbox/alerts.js";
import { deriveKey, encrypt, sha256 } from "../src/lib/crypto.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("the state of the alerts, for administrators (postgres)", () => {
  let t: ConsoleApp;
  let site: string;
  let otherSite: string;
  let assistant: string;
  let n = 0;

  /** A browser's push subscription, as the console sends it. */
  const subscription = () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return { endpoint: `https://fcm.googleapis.com/fcm/send/${++n}`, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
  };
  const turnOn = async (token: string) => expect((await t.call(token, "PUT", "/me/alerts/device", { subscription: subscription(), language: "it" })).status).toBe(200);
  const alertsOf = async (token: string) => {
    const r = await t.call(token, "GET", "/users");
    expect(r.status).toBe(200);
    return new Map((r.body as { id: string; alerts?: { on: boolean; lastComputerAt: string | null } }[]).map((u) => [u.id, u.alerts]));
  };
  /** `attention.nobodyAlerted`, or "absent". */
  const nobody = async (token: string) => {
    const r = await t.call(token, "GET", "/overview?days=7&tz=UTC");
    expect(r.status).toBe(200);
    return "nobodyAlerted" in r.body.attention ? r.body.attention.nobodyAlerted : "absent";
  };
  const requests = async (enabled: boolean, tenantId = t.tenantId) => t.sql`UPDATE assistants SET handoff = jsonb_set(handoff, '{enabled}', ${t.sql.json(enabled)}) WHERE tenant_id = ${tenantId}`;
  const makeSite = async (key: string, name: string, assistantId?: string) => {
    const a = assistantId ?? (await t.call(key, "POST", "/assistants", { name: "Help", handoff: { enabled: true, message: "A person will join.", url: null, label: null }, followUps: false, queryRewrite: false })).body.id;
    const w = await t.call(key, "POST", "/widgets", { assistantId: a, name, allowedOrigins: ["https://shop.example"] });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    return { assistant: a as string, site: w.body.widget.id as string };
  };

  beforeAll(async () => {
    t = await consoleApp(DB!);
    // As the server does at start-up (main.ts).
    await pushKeys({ sql: t.sql, cfg: t.s.cfg, key: t.s.secretsKey, log: t.s.log }, { make: true });
    ({ assistant, site } = await makeSite(t.adminKey, "Shop"));
    ({ site: otherSite } = await makeSite(t.adminKey, "Other site", assistant));
  });
  beforeEach(async () => {
    await t.sql`DELETE FROM console_users`;
    await t.sql`UPDATE widgets SET paused_at = NULL`;
    await requests(true);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("says of each person who may answer whether their alerts are on, and when their last computer was registered", async () => {
    const owner = await t.user("owner");
    const [anna, bruno, editor, gone] = [await t.user("agent"), await t.user("agent"), await t.user("editor"), await t.user("agent")];
    await t.sql`UPDATE console_users SET disabled = true WHERE id = ${gone.id}`;
    await turnOn(anna.token);
    const [first] = await t.sql<{ created_at: Date }[]>`UPDATE operator_push_devices SET created_at = now() - interval '3 days' RETURNING created_at`;
    const off = { on: false, lastComputerAt: null };
    const seen = await alertsOf(owner.token);
    expect(seen.get(anna.id)).toEqual({ on: true, lastComputerAt: first!.created_at.toISOString() });
    expect(seen.get(bruno.id)).toEqual(off);
    expect(seen.get(owner.id)).toEqual(off);
    // Not for who cannot answer: another role, a disabled account.
    expect([seen.get(editor.id), seen.get(gone.id)]).toEqual([undefined, undefined]);

    // A second computer (another sign-in of hers): the later of the two, whichever is read first.
    const [session] = await t.sql<{ token_hash: Buffer }[]>`
      INSERT INTO console_sessions (token_hash, user_id, expires_at) VALUES (${sha256("second-sign-in")}, ${anna.id}, now() + interval '1 hour') RETURNING token_hash`;
    for (const [id, days] of [["opd_0", 1], ["opd_zzz", 2]] as const) {
      await t.sql`
        INSERT INTO operator_push_devices (id, tenant_id, user_id, session_hash, endpoint_hash, subscription, language, created_at)
        SELECT ${id}, tenant_id, user_id, ${session!.token_hash}, ${sha256(id)}, subscription, language, now() - make_interval(days => ${days}) FROM operator_push_devices`;
      const [d] = await t.sql<{ created_at: Date }[]>`SELECT created_at FROM operator_push_devices WHERE id = ${id}`;
      expect((await alertsOf(owner.token)).get(anna.id), id).toEqual({ on: true, lastComputerAt: d!.created_at.toISOString() });
      await t.sql`DELETE FROM operator_push_devices WHERE id = ${id}`;
    }
    // Nothing of the computer itself.
    expect(Object.keys(seen.get(anna.id)!).sort()).toEqual(["lastComputerAt", "on"]);
    // The administrator's key sees it too: it manages the same organization's people.
    expect((await alertsOf(t.adminKey)).get(anna.id)?.on).toBe(true);
  });

  it("counts only the computers alerts reach now", async () => {
    const owner = await t.user("owner");
    const anna = await t.user("agent");
    await turnOn(anna.token);
    expect([(await alertsOf(owner.token)).get(anna.id)?.on, await nobody(owner.token)]).toEqual([true, false]);
    // Her sign-in there ended by itself.
    await t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${anna.id}`;
    expect([(await alertsOf(owner.token)).get(anna.id), await nobody(owner.token)]).toEqual([{ on: false, lastComputerAt: null }, true]);
    await t.sql`UPDATE console_sessions SET expires_at = now() + interval '1 hour' WHERE user_id = ${anna.id}`;
    expect(await nobody(owner.token)).toBe(false);
    // Her computer saved under a SECRET_KEY this server does not have.
    await t.sql`UPDATE operator_push_devices SET subscription = ${encrypt(deriveKey("another-secret-key-0123456789abcdefgh", "x"), "{}")}`;
    expect([(await alertsOf(owner.token)).get(anna.id), await nobody(owner.token)]).toEqual([{ on: false, lastComputerAt: null }, true]);
  });

  it("says that nobody has alerts on only while visitors may ask for a person", async () => {
    const owner = await t.user("owner");
    const agent = await t.user("agent");
    expect(await nobody(owner.token)).toBe(true);
    await requests(false);
    expect(await nobody(owner.token)).toBe(false);
    await requests(true);
    // Paused, a site takes no requests.
    await t.sql`UPDATE widgets SET paused_at = now()`;
    expect(await nobody(owner.token)).toBe(false);
    await t.sql`UPDATE widgets SET paused_at = NULL`;
    expect(await nobody(owner.token)).toBe(true);
    await turnOn(agent.token);
    expect(await nobody(owner.token)).toBe(false);
    // Limited to a site that takes no requests: hers reach nobody's request.
    await t.sql`UPDATE console_users SET widget_scope = ${[otherSite]} WHERE id = ${agent.id}`;
    expect(await nobody(owner.token)).toBe(false);
    await t.sql`UPDATE widgets SET paused_at = now() WHERE id = ${otherSite}`;
    expect(await nobody(owner.token)).toBe(true);
    await t.sql`UPDATE console_users SET widget_scope = ${[site]} WHERE id = ${agent.id}`;
    expect(await nobody(owner.token)).toBe(false);
  });

  it("keeps each organization to itself", async () => {
    const owner = await t.user("owner");
    const agent = await t.user("agent");
    const elsewhere = await createTenant(t.sql, "Elsewhere");
    const k = generateAdminKey();
    await insertAdminKey(t.sql, elsewhere, "bootstrap", k.hash, k.prefix);
    await makeSite(k.key, "Elsewhere's shop");
    const theirOwner = await t.user("owner", "owner@elsewhere.example", elsewhere);
    const theirAgent = await t.user("agent", "agent@elsewhere.example", elsewhere);
    // Theirs on: nothing changes here, and nobody of theirs is listed here.
    await turnOn(theirAgent.token);
    const here = await alertsOf(owner.token);
    expect([...here.keys()].sort()).toEqual([owner.id, agent.id].sort());
    expect([...here.values()].map((a) => a?.on)).toEqual([false, false]);
    expect([await nobody(owner.token), await nobody(theirOwner.token)]).toEqual([true, false]);
    expect((await alertsOf(theirOwner.token)).get(theirAgent.id)?.on).toBe(true);
    // Requests on elsewhere only: nothing to say here.
    await requests(false);
    await t.sql`DELETE FROM operator_push_devices`;
    expect([await nobody(owner.token), await nobody(theirOwner.token)]).toEqual([false, true]);
  });

  it("tells only those who manage people, and nothing when the server sends no alerts", async () => {
    const owner = await t.user("owner");
    const [admin, agent, editor, analyst] = [await t.user("admin"), await t.user("agent"), await t.user("editor"), await t.user("analyst")];
    expect(await nobody(admin.token)).toBe(true);
    for (const p of [editor, analyst]) expect(await nobody(p.token)).toBe("absent");
    for (const p of [agent, editor, analyst]) expect((await t.call(p.token, "GET", "/users")).status).toBe(403);
    await turnOn(agent.token);
    const quiet = createApp({ ...t.s, cfg: { ...t.s.cfg, WEB_PUSH: false } });
    const get = async (path: string) => (await quiet.request(`/v1/admin${path}`, { headers: { authorization: `Bearer ${owner.token}` } })).json() as Promise<any>;
    expect((await get("/users")).filter((u: object) => "alerts" in u)).toEqual([]);
    expect("nobodyAlerted" in (await get("/overview?days=7&tz=UTC")).attention).toBe(false);
  });
});

/**
 * An organization's lifecycle through the platform API (1.0.55): suspension with a reason, which stops its queued jobs
 * and its answers in progress; the deletion scheduled days ahead with the name typed again, cancellable until then and
 * carried out by the job; the recovery of access by e-mail after a wait; the daily token ceiling; and the platform
 * organization, which none of these reaches.
 */
import { createHmac } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { JobWorker, enqueueJob, type JobRow } from "../src/knowledge/jobs.js";
import { encrypt } from "../src/lib/crypto.js";
import { createLogger } from "../src/lib/log.js";
import { runDueDeletions, sendDueRecoveries } from "../src/platform/lifecycleJobs.js";
import { createOperator } from "../src/platform/operators.js";
import { writePlatformEntry } from "../src/platform/log.js";
import { copyToPlatformLog } from "../src/support/log.js";
import { simulatorLog } from "../src/channels/adapters/simulator.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { approveRecovery, startRecovery } from "../src/platform/recovery.js";
import { tokenCeilingReached } from "../src/platform/tokenCeiling.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { deleteTenant, type DeletionHooks } from "../src/platform/tenants.js";
import { installDemoGallery } from "../src/templates/gallery.js";
import { consoleApp, ORIGIN, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const PLATFORM = "platform-token-0123456789abcdefghijklmnop";

describe.skipIf(!DB)("tenant lifecycle (postgres)", () => {
  let t: ConsoleApp;
  const platform = async (method: string, path: string, body?: unknown) => {
    const r = await t.app.request(`/v1/platform${path}`, {
      method,
      headers: { authorization: `Bearer ${PLATFORM}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  /** A tenant of its own, with an owner on record, so each test starts from an active organization. */
  const organisation = async (name: string) => {
    const id = await createTenant(t.sql, name);
    const owner = await t.user("owner", `owner@${name.toLowerCase().replace(/\W+/g, "-")}.example`, id);
    return { id, owner };
  };
  const actions = async (tenantId: string) =>
    (await t.sql<{ action: string }[]>`SELECT action FROM audit_log WHERE tenant_id = ${tenantId} ORDER BY at, id`).map((r) => r.action);
  /** The platform log's entries about a customer (they outlive it), as `action by actor`. */
  const platformLog = async (tenantId: string) =>
    (await t.sql<{ action: string; actor_type: string; actor_name: string }[]>`
      SELECT action, actor_type, actor_name FROM audit_log WHERE about_tenant_id = ${tenantId} ORDER BY at, id`).map((r) => `${r.action} by ${r.actor_type}:${r.actor_name}`);
  /** Lets the background e-mails go out. */
  const settle = () => new Promise((r) => setTimeout(r, 50));
  /** Tokens a site used on a UTC day (0 today, 2 two days ago), as the usage ledger keeps them. */
  const use = (tenantId: string, widgetId: string, tokens: { input?: number; output?: number }, daysAgo = 0) => t.sql`
    INSERT INTO usage_ledger (tenant_id, widget_id, day, input_tokens, output_tokens)
    VALUES (${tenantId}, ${widgetId}, (now() AT TIME ZONE 'UTC')::date - ${daysAgo}::int, ${tokens.input ?? 0}, ${tokens.output ?? 0})
    ON CONFLICT (tenant_id, widget_id, day) DO UPDATE
      SET input_tokens = usage_ledger.input_tokens + EXCLUDED.input_tokens, output_tokens = usage_ledger.output_tokens + EXCLUDED.output_tokens`;

  let opNo = 0;
  /** A platform owner signed in with an authenticator app, as the provider console calls the API. */
  const operator = async (name = "Operator") => {
    const platformId = (await ensurePlatformOrganization(t.sql)).id;
    const email = `lifecycle-op-${++opNo}-${Date.now()}@provider.example.org`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name, role: "platform_owner" }));
    const secret = newTotpSecret();
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${op.id}`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
    const code = async () => {
      await t.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
      return new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();
    };
    const call = async (method: string, path: string, body?: unknown, withCode?: string) => {
      const r = await t.app.request(`/v1/platform${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(withCode ? { "x-m-ai-a-code": withCode } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null };
    };
    return { call, code, email };
  };
  /** The operator who schedules deletions: only a named operator does, with a code (the shared token may not). */
  let deleter: Awaited<ReturnType<typeof operator>>;
  const schedule = async (id: string, body?: unknown) => deleter.call("DELETE", `/tenants/${id}`, body, await deleter.code());

  beforeAll(async () => {
    t = await consoleApp(DB!, { PLATFORM_ADMIN_TOKEN: PLATFORM });
    deleter = await operator("Deleting operator");
  });
  afterAll(async () => {
    await t?.close();
  });
  // Every call comes from one address: the platform API's count of refused calls per address (30 in 15 minutes)
  // starts again for each test, whose refusals are on purpose.
  beforeEach(async () => {
    await t.sql`DELETE FROM rate_limits`;
  });

  describe("suspension", () => {
    it("keeps a reason while suspended and drops it on reactivation; a reason alone is refused", async () => {
      const { id } = await organisation("Comune di esempio A");
      expect((await platform("PATCH", `/tenants/${id}`, { suspensionReason: { category: "non_payment", text: "x" } })).body.error.details).toMatchObject({ reason: "not_suspended" });
      const s = await platform("PATCH", `/tenants/${id}`, { status: "suspended", suspensionReason: { category: "contract_ended", text: "Contract 12/2026 ended" } });
      expect(s.status).toBe(200);
      expect(s.body).toMatchObject({ status: "suspended", suspensionReason: { category: "contract_ended", text: "Contract 12/2026 ended" }, deletion: null });
      // Renaming keeps it; reactivating drops it.
      expect((await platform("PATCH", `/tenants/${id}`, { name: "Comune di esempio A2" })).body.suspensionReason).toMatchObject({ category: "contract_ended" });
      expect((await platform("PATCH", `/tenants/${id}`, { status: "active" })).body).toMatchObject({ status: "active", suspensionReason: null });
      expect((await platform("PATCH", `/tenants/${id}`, { suspensionReason: { category: "other" } })).status).toBe(400);
      // The reason is in the organization's audit log with the suspension.
      const [row] = await t.sql<{ changes: { suspensionReason: unknown } }[]>`SELECT changes FROM audit_log WHERE tenant_id = ${id} AND action = 'tenant.suspend'`;
      expect(row!.changes.suspensionReason).toEqual({ category: "contract_ended", text: "Contract 12/2026 ended" });
    });

    it("stops the organization's answers and quality-test runs in progress and holds its queued jobs until it is reactivated", async () => {
      const { id, owner } = await organisation("Comune di esempio B");
      const other = await organisation("Comune di esempio C");
      /** A conversation with a run in this state, on the organization's own widget. */
      const runsOf = async (who: { id: string; owner: { token: string } }, states: string[]) => {
        const a = (await t.call(who.owner.token, "POST", "/assistants", { name: "Help" })).body;
        const w = (await t.call(who.owner.token, "POST", "/widgets", { assistantId: a.id, name: "Site", allowedOrigins: ["https://www.example.org"] })).body.widget;
        const ids: string[] = [];
        for (const status of states) {
          const conv = `conv_${status}_${who.id}`;
          await t.sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES (${conv}, ${who.id}, ${a.id}, ${w.id}, 'anon_1', 'anonymous')`;
          await t.sql`
            INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version)
            VALUES (${`run_${status}_${who.id}`}, ${who.id}, ${conv}, ${w.id}, 'msg_1', ${status}, 'standard', 1)`;
          ids.push(`run_${status}_${who.id}`);
        }
        return ids;
      };
      const [running, queued, done] = await runsOf({ id, owner }, ["running", "queued", "completed"]);
      const [elsewhere] = await runsOf(other, ["running"]);
      /** A quality-test run in progress, on an assistant of the organization. */
      const testRun = async (who: { id: string; owner: { token: string } }) => {
        const a = (await t.call(who.owner.token, "POST", "/assistants", { name: "Tests" })).body;
        await t.sql`INSERT INTO eval_suites (id, tenant_id, assistant_id, name) VALUES (${`evs_${who.id}`}, ${who.id}, ${a.id}, 'Questions')`;
        await t.sql`
          INSERT INTO eval_runs (id, tenant_id, suite_id, assistant_id, assistant_version, status)
          VALUES (${`evr_${who.id}`}, ${who.id}, ${`evs_${who.id}`}, ${a.id}, 1, 'running')`;
        return `evr_${who.id}`;
      };
      const testing = await testRun({ id, owner });
      const testingElsewhere = await testRun(other);

      const seen: string[] = [];
      const handler = async (job: JobRow) => void seen.push(job.id);
      const worker = new JobWorker(t.sql, createLogger("silent"), { check_suggestions: handler, deliver_webhook: handler });
      const drain = async () => {
        while (await worker.tick());
      };
      await drain();
      const held = await enqueueJob(t.sql, id, "check_suggestions", {});
      // An outgoing webhook's delivery is a job too: nothing of a suspended organization is sent out.
      const hook = await enqueueJob(t.sql, id, "deliver_webhook", { webhookId: "whk_suspended", event: "handoff.requested" });

      expect((await platform("PATCH", `/tenants/${id}`, { status: "suspended", suspensionReason: { category: "security" } })).status).toBe(200);
      const status = async (runId: string) => (await t.sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${runId}`)[0]!.status;
      // Each executor sees the status at its next heartbeat and ends the answer, as a visitor's Stop does.
      expect([await status(running!), await status(queued!), await status(done!), await status(elsewhere!)]).toEqual(["cancelled", "cancelled", "completed", "running"]);
      // Its quality-test runs stop at their next case, as an owner's Cancel stops them.
      const testStatus = async (runId: string) => (await t.sql<{ status: string }[]>`SELECT status FROM eval_runs WHERE id = ${runId}`)[0]!.status;
      expect([await testStatus(testing), await testStatus(testingElsewhere)]).toEqual(["cancelled", "running"]);
      // Its queued job waits while it is suspended; another organization's job is not held back by it.
      const passes = await enqueueJob(t.sql, other.id, "check_suggestions", {});
      await drain();
      expect(seen).toContain(passes);
      expect(seen).not.toContain(held);
      expect(seen).not.toContain(hook);
      expect((await t.sql<{ status: string }[]>`SELECT status FROM jobs WHERE id IN ${t.sql([held, hook])}`).map((j) => j.status)).toEqual(["queued", "queued"]);
      // Reactivated, each held job runs once.
      await platform("PATCH", `/tenants/${id}`, { status: "active" });
      await drain();
      await drain();
      expect(seen.filter((j) => j === held || j === hook).sort()).toEqual([held, hook].sort());
    });

    it("ends an answer a visitor is reading when its organization is suspended, and refuses the next question", async () => {
      // A model that writes one word every 20 ms for 12 seconds or more, so the answer is still streaming when the suspension comes.
      class SlowModel implements ChatModel {
        readonly id = "lifecycle-slow";
        readonly provider = "test";
        readonly model = "slow";
        available() {
          return true;
        }
        async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
          for (let i = 0; i < 600; i++) {
            if (req.signal.aborted) throw req.signal.reason;
            yield { type: "text", text: `parola${i} ` };
            await new Promise((r) => setTimeout(r, 20));
          }
          yield { type: "usage", inputTokens: 10, outputTokens: 600 };
        }
      }
      t.s.models.register(new SlowModel(), ["lifecycle-slow"]);
      const { id, owner } = await organisation("Comune di esempio R");
      const src = (await t.call(owner.token, "POST", "/sources", { name: "Servizi", type: "manual" })).body;
      await t.call(owner.token, "PUT", `/sources/${src.id}/documents`, { title: "Carta d'identità", content: "# Carta d'identità\n\nLa carta d'identità si richiede all'ufficio anagrafe." });
      const a = (await t.call(owner.token, "POST", "/assistants", { name: "Help", sourceIds: [src.id], followUps: false, queryRewrite: false, modelAlias: "lifecycle-slow" })).body;
      const w = (await t.call(owner.token, "POST", "/widgets", { assistantId: a.id, name: "Site", allowedOrigins: [ORIGIN] })).body.widget;
      const visitor = async (method: string, path: string, token: string | null, body?: unknown) => {
        const r = await t.app.request(path, {
          method,
          headers: { origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        return { status: r.status, text: await r.text() };
      };
      const session = await visitor("POST", "/v1/sessions", null, { widgetId: w.id, anonymousId: "lifecycle-visitor-abcdefgh" });
      expect(session.status, session.text).toBe(201);
      const token = JSON.parse(session.text).token as string;
      const conv = JSON.parse((await visitor("POST", "/v1/conversations", token, {})).text).id as string;
      const asked = await visitor("POST", `/v1/conversations/${conv}/runs`, token, { content: "Come richiedo la carta d'identità?" });
      expect(asked.status, asked.text).toBe(202);
      const runId = JSON.parse(asked.text).run.id as string;
      const reading = visitor("GET", `/v1/runs/${runId}/events`, token);
      await new Promise((r) => setTimeout(r, 400));
      const at = Date.now();
      expect((await platform("PATCH", `/tenants/${id}`, { status: "suspended" })).status).toBe(200);
      // The executor sees the cancelled run at its next heartbeat (every 2 seconds) and ends the stream, as a visitor's Stop does.
      const events = (await reading).text
        .split("\n\n")
        .map((f) => f.split("\n").find((l) => l.startsWith("data: ")))
        .filter((l): l is string => !!l)
        .map((l) => JSON.parse(l.slice(6)) as { type: string });
      expect(Date.now() - at).toBeLessThan(4000);
      expect(events.some((e) => e.type === "message.delta")).toBe(true);
      expect(events.at(-1)?.type).toBe("run.cancelled");
      expect((await t.sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${runId}`)[0]!.status).toBe("cancelled");
      // The next question is refused at once, also while the widget is still cached (5 seconds).
      expect((await visitor("POST", `/v1/conversations/${conv}/runs`, token, { content: "E il passaporto?" })).status).toBe(401);
      // While the widget is cached a conversation still opens but takes no question; after that none opens.
      const fresh = await visitor("POST", "/v1/conversations", token, {});
      if (fresh.status === 201) expect((await visitor("POST", `/v1/conversations/${JSON.parse(fresh.text).id}/runs`, token, { content: "E il passaporto?" })).status).toBe(401);
      else expect(fresh.status).toBe(401);
      expect((await t.sql`SELECT 1 FROM runs WHERE tenant_id = ${id}`).length).toBe(1);
      await platform("PATCH", `/tenants/${id}`, { status: "active" });
    });

    it("refuses a suspended organization's MCP calls and its channel's messages, and answers none of them", async () => {
      const { id, owner } = await organisation("Comune di esempio S");
      const k = generateAdminKey();
      await insertAdminKey(t.sql, id, "assistant", k.hash, k.prefix, ["mcp"]);
      const mcp = async () => {
        const r = await t.app.request("/mcp", {
          method: "POST",
          headers: { authorization: `Bearer ${k.key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
        });
        return { status: r.status, text: await r.text() };
      };
      // A channel on the simulator, connected and on.
      const a = (await t.call(owner.token, "POST", "/assistants", { name: "Help" })).body;
      const cw = (await t.call(owner.token, "POST", "/widgets", { kind: "channel", assistantId: a.id, name: "Channel", defaultLocale: "en", theme: { privacyUrl: "https://example.com/privacy" } })).body.widget;
      expect((await t.call(owner.token, "PUT", `/widgets/${cw.id}/channel`, { provider: "simulator", settings: { markup: "stars" } })).status).toBe(200);
      await t.call(owner.token, "POST", `/widgets/${cw.id}/resume`);
      const secret: string = (await t.call(owner.token, "POST", `/widgets/${cw.id}/channel/reveal`)).body.generated.secret;
      const message = async (n: number) => {
        const raw = JSON.stringify({ messages: [{ id: `msg-${n}`, from: "+390000000001", text: "Hello" }] });
        const sig = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
        return (await t.app.request(`/v1/channels/${cw.id}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-simulator-signature": sig }, body: raw })).status;
      };
      const stored = async () => (await t.sql`SELECT 1 FROM channel_threads WHERE widget_id = ${cw.id}`).length;
      const sent = async () => (await t.sql`SELECT 1 FROM channel_outbound o JOIN channel_threads th ON th.id = o.thread_id WHERE th.widget_id = ${cw.id}`).length;
      // Active: both answer.
      expect((await mcp()).status).toBe(200);
      expect(await message(1)).toBe(200);
      expect(await stored()).toBe(1);
      const sentBefore = await sent();

      expect((await platform("PATCH", `/tenants/${id}`, { status: "suspended" })).status).toBe(200);
      const refused = await mcp();
      expect(refused.status).toBe(403);
      expect(refused.text).toMatch(/suspended/);
      // The provider's call is not taken: nothing stored, so nothing is answered on the channel.
      expect(await message(2)).toBe(404);
      expect(await stored()).toBe(1);
      expect((await t.sql<{ id: string }[]>`SELECT provider_message_id AS id FROM channel_inbound WHERE widget_id = ${cw.id}`).map((m) => m.id)).toEqual(["msg-1"]);
      expect(await sent()).toBe(sentBefore);
    });

    it("leaves a channel message stored before the suspension unasked and sends nothing until the organization is reactivated", async () => {
      const { id, owner } = await organisation("Comune di esempio Q");
      const a = (await t.call(owner.token, "POST", "/assistants", { name: "Help" })).body;
      const cw = (await t.call(owner.token, "POST", "/widgets", { kind: "channel", assistantId: a.id, name: "Channel", defaultLocale: "en", theme: { privacyUrl: "https://example.com/privacy" } })).body.widget;
      expect((await t.call(owner.token, "PUT", `/widgets/${cw.id}/channel`, { provider: "simulator", settings: { markup: "stars" } })).status).toBe(200);
      await t.call(owner.token, "POST", `/widgets/${cw.id}/resume`);
      const secret: string = (await t.call(owner.token, "POST", `/widgets/${cw.id}/channel/reveal`)).body.generated.secret;
      const raw = JSON.stringify({ messages: [{ id: "msg-q1", from: "+390000000002", text: "Hello" }] });
      const sig = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
      const runs = async () => (await t.sql`SELECT 1 FROM runs WHERE tenant_id = ${id}`).length;
      const out = async () => (await t.sql`SELECT 1 FROM channel_outbound o JOIN channel_threads th ON th.id = o.thread_id WHERE th.widget_id = ${cw.id}`).length;
      const inbound = async () => (await t.sql<{ state: string }[]>`SELECT state FROM channel_inbound WHERE widget_id = ${cw.id}`).map((r) => r.state);
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      // The worker asks after 1.5 seconds of quiet: the message is stored and waits, then the organization is suspended.
      t.s.channels!.start({ timing: { quietMs: 1500, batchMaxMs: 6000, refusedForMs: 800, retryBaseMs: 50, retryMaxMs: 200 } });
      try {
        expect((await t.app.request(`/v1/channels/${cw.id}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-simulator-signature": sig }, body: raw })).status).toBe(200);
        expect(await inbound()).toEqual(["waiting"]);
        expect((await platform("PATCH", `/tenants/${id}`, { status: "suspended" })).status).toBe(200);
        // Past the quiet time, and after a sweep: nothing asked (no run, so no model call), nothing queued or sent.
        await wait(2000);
        await t.s.channels!.sweep();
        await wait(500);
        await t.s.channels!.idle();
        expect([await runs(), await out(), await inbound()]).toEqual([0, 0, ["waiting"]]);
        // Reactivated, the next sweep asks it: nothing was lost.
        await platform("PATCH", `/tenants/${id}`, { status: "active" });
        await t.s.channels!.sweep();
        for (let n = 0; n < 100 && (await runs()) === 0; n++) await wait(50);
        expect(await runs()).toBe(1);
        expect(await inbound()).toEqual(["asked"]);
      } finally {
        await t.s.channels!.stop(1000);
      }
    });
    it("refuses a question that reaches the organization while its suspension is not yet committed, and leaves no run", async () => {
      const { id, owner } = await organisation("Comune di esempio P");
      const a = (await t.call(owner.token, "POST", "/assistants", { name: "Help" })).body;
      const w = (await t.call(owner.token, "POST", "/widgets", { assistantId: a.id, name: "Site", allowedOrigins: [ORIGIN] })).body.widget;
      const visitor = async (method: string, path: string, token: string | null, body?: unknown) => {
        const r = await t.app.request(path, {
          method,
          headers: { origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        return { status: r.status, text: await r.text() };
      };
      const session = await visitor("POST", "/v1/sessions", null, { widgetId: w.id, anonymousId: "lock-visitor-abcdefghijk" });
      expect(session.status, session.text).toBe(201);
      const token = JSON.parse(session.text).token as string;
      const conv = JSON.parse((await visitor("POST", "/v1/conversations", token, {})).text).id as string;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let ready!: () => void;
      const uncommitted = new Promise<void>((r) => (ready = r));
      // The suspension as updateTenant runs it (the row FOR UPDATE, the status, the cancel), held before its commit.
      const suspension = t.sql.begin(async (tx) => {
        await tx`SELECT status FROM tenants WHERE id = ${id} FOR UPDATE`;
        await tx`UPDATE tenants SET status = 'suspended', suspended_at = now() WHERE id = ${id}`;
        await tx`UPDATE runs SET status = 'cancelled' WHERE tenant_id = ${id} AND status IN ('queued', 'running')`;
        ready();
        await gate;
      });
      await uncommitted;
      // The question reads the organization's row with a share lock: it waits for the suspension and then reads it.
      const asking = visitor("POST", `/v1/conversations/${conv}/runs`, token, { content: "Come richiedo la carta d'identità?" });
      await new Promise((r) => setTimeout(r, 700));
      release();
      await suspension;
      expect((await asking).status).toBe(401);
      expect((await t.sql<{ status: string }[]>`SELECT status FROM runs WHERE tenant_id = ${id} AND status <> 'cancelled'`).length).toBe(0);
      await platform("PATCH", `/tenants/${id}`, { status: "active" });
    });

    it("stops a channel pass that read the organization before its suspension: nothing asked, refused, collected or sent, and the sweep leaves it", async () => {
      const { id, owner } = await organisation("Comune di esempio T");
      const a = (await t.call(owner.token, "POST", "/assistants", { name: "Help" })).body;
      const cw = (await t.call(owner.token, "POST", "/widgets", { kind: "channel", assistantId: a.id, name: "Channel", defaultLocale: "en", theme: { privacyUrl: "https://example.com/privacy" } })).body.widget;
      expect((await t.call(owner.token, "PUT", `/widgets/${cw.id}/channel`, { provider: "simulator", settings: { markup: "stars" } })).status).toBe(200);
      await t.call(owner.token, "POST", `/widgets/${cw.id}/resume`);
      const secret: string = (await t.call(owner.token, "POST", `/widgets/${cw.id}/channel/reveal`)).body.generated.secret;
      // The worker is not running: each step of a pass is called here, in order, as pass() calls them.
      const raw = JSON.stringify({ messages: [{ id: "msg-t1", from: "+390000000003", text: "Hello" }] });
      const sig = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
      expect((await t.app.request(`/v1/channels/${cw.id}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-simulator-signature": sig }, body: raw })).status).toBe(200);
      const [thread] = await t.sql<{ id: string }[]>`
        UPDATE channel_threads SET lease_until = now() + interval '60 seconds', lease_token = 'lease-t2' WHERE widget_id = ${cw.id} RETURNING id`;
      // Past the moment of quiet the worker waits for: the question would be asked now.
      await t.sql`UPDATE channel_inbound SET created_at = now() - interval '5 minutes', sent_at = now() - interval '5 minutes' WHERE thread_id = ${thread!.id}`;
      const [row] = await t.sql`SELECT * FROM channel_threads WHERE id = ${thread!.id}`;
      // A text that was waiting to go out (a team's reply, a part of an answer).
      await t.sql`INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, source, kind, text) VALUES ('out_t2', ${id}, ${cw.id}, ${thread!.id}, 'test:t2', 'reply', 'Sent after the reactivation')`;
      const core = t.s.channels as unknown as {
        context: (t: unknown) => Promise<unknown>;
        ask: (ctx: unknown) => Promise<unknown>;
        send: (ctx: unknown) => Promise<void>;
        sweep: () => Promise<void>;
        wake: (id: string, afterMs?: number) => void;
        abort: AbortController;
      };
      // A worker stopped by an earlier test keeps its aborted signal (start() makes a new one): sends need a live one.
      core.abort = new AbortController();
      const woken: string[] = [];
      const wake = core.wake;
      core.wake = (threadId: string) => void woken.push(threadId);
      try {
        await core.sweep();
        expect(woken).toContain(thread!.id);
        const ctx = await core.context(row);
        expect(ctx).not.toBeNull();

        expect((await platform("PATCH", `/tenants/${id}`, { status: "suspended" })).status).toBe(200);
        // The sweep leaves its thread, and a new pass stops at once.
        woken.length = 0;
        await core.sweep();
        expect(woken).not.toContain(thread!.id);
        expect(await core.context(row)).toBeNull();
        // The pass that read it before: its question is not asked, nor refused to the person (no "try later" text).
        await core.ask(ctx);
        expect((await t.sql<{ state: string }[]>`SELECT state FROM channel_inbound WHERE thread_id = ${thread!.id}`).map((r) => r.state)).toEqual(["waiting"]);
        expect((await t.sql<{ id: string }[]>`SELECT id FROM channel_outbound WHERE thread_id = ${thread!.id}`).map((r) => r.id)).toEqual(["out_t2"]);
        // Nor is what waited sent in its name.
        await core.send(ctx);
        expect(simulatorLog.sent(cw.id)).toEqual([]);
        expect((await t.sql<{ state: string }[]>`SELECT state FROM channel_outbound WHERE id = 'out_t2'`)[0]!.state).toBe("waiting");

        // Reactivated, the same pass sends it: the check above refused for the suspension, not for the setup.
        await platform("PATCH", `/tenants/${id}`, { status: "active" });
        await core.send(ctx);
        expect(simulatorLog.sent(cw.id).map((m) => m.text)).toEqual(["Sent after the reactivation"]);
      } finally {
        core.wake = wake;
        await t.sql`UPDATE channel_threads SET lease_until = NULL, lease_token = NULL WHERE id = ${thread!.id}`;
      }
    });
  });

  describe("an operator's session", () => {
    it("is asked for its code to suspend and to schedule a deletion, never to rename, reactivate or cancel a deletion", async () => {
      const { id } = await organisation("Example org K");
      const op = await operator();
      const reasonOf = (r: { body: any }) => r.body?.error?.details?.reason ?? null;
      const state = async () => (await t.sql<{ status: string }[]>`SELECT status FROM tenants WHERE id = ${id}`)[0]!.status;

      expect((await op.call("PATCH", `/tenants/${id}`, { name: "Example org L" })).status).toBe(200);
      const suspendAsked = await op.call("PATCH", `/tenants/${id}`, { status: "suspended" });
      expect([suspendAsked.status, reasonOf(suspendAsked), suspendAsked.body.error.details.action]).toEqual([403, "confirm_required", "platform.tenant-suspend"]);
      expect(await state()).toBe("active");
      expect((await op.call("PATCH", `/tenants/${id}`, { status: "suspended" }, await op.code())).status).toBe(200);
      expect(await state()).toBe("suspended");

      const deletion = { confirmName: "Example org L", reason: "Contract ended" };
      const deleteAsked = await op.call("DELETE", `/tenants/${id}`, deletion);
      expect([deleteAsked.status, reasonOf(deleteAsked), deleteAsked.body.error.details.action]).toEqual([403, "confirm_required", "platform.tenant-delete"]);
      expect((await t.sql`SELECT 1 FROM tenants WHERE id = ${id} AND deletion_scheduled_for IS NOT NULL`).length).toBe(0);
      expect((await op.call("DELETE", `/tenants/${id}`, deletion, await op.code())).status).toBe(202);
      expect((await op.call("DELETE", `/tenants/${id}/deletion`)).status).toBe(200);
      expect((await op.call("PATCH", `/tenants/${id}`, { status: "active" })).status).toBe(200);
      expect(await state()).toBe("active");
    });
  });

  describe("deletion", () => {
    it("is scheduled days ahead with the name typed again, refuses reactivation until cancelled, and e-mails the owners", async () => {
      const { id, owner } = await organisation("Comune di esempio D");
      const del = (body?: unknown) => schedule(id, body);
      expect((await del({ confirmName: "Comune di esempio D", reason: "Contract ended" })).body.error.details).toMatchObject({ reason: "tenant_active" });
      await platform("PATCH", `/tenants/${id}`, { status: "suspended" });
      // The shared token never schedules one (it holds no platform:tenants.delete): a named operator does, with a code.
      const byToken = await platform("DELETE", `/tenants/${id}`, { confirmName: "Comune di esempio D", reason: "Contract ended" });
      expect([byToken.status, byToken.body.error.details.reason]).toEqual([403, "platform_permission"]);
      expect((await del({ confirmName: "comune di esempio d", reason: "Contract ended" })).body.error.details).toMatchObject({ reason: "name_mismatch" });
      expect((await del({ confirmName: "Comune di esempio D " , reason: "Contract ended" })).status).toBe(400);
      expect((await del({ confirmName: "Comune di esempio D" })).status).toBe(400);
      expect((await del()).status).toBe(400);
      expect((await t.sql`SELECT 1 FROM tenants WHERE id = ${id} AND deletion_scheduled_for IS NOT NULL`).length).toBe(0);

      const before = Date.now();
      const scheduled = await del({ confirmName: "Comune di esempio D", reason: "Contract ended" });
      expect(scheduled.status).toBe(202);
      expect(scheduled.body.deletion).toMatchObject({ reason: "Contract ended", requestedBy: deleter.email });
      const days = (Date.parse(scheduled.body.deletion.scheduledFor) - before) / 86_400_000;
      expect(days).toBeGreaterThan(6.99);
      expect(days).toBeLessThan(7.01);
      expect((await del({ confirmName: "Comune di esempio D", reason: "again" })).body.error.details).toMatchObject({ reason: "deletion_scheduled" });
      expect((await platform("PATCH", `/tenants/${id}`, { status: "active" })).body.error.details).toMatchObject({ reason: "deletion_scheduled" });
      await settle();
      expect(t.mail.to(owner.email).map((m) => m.subject)).toEqual([expect.stringMatching(/will be deleted on/)]);

      // Not due yet: the job leaves it.
      expect(await runDueDeletions(t.s)).toBe(0);
      const cancelled = await platform("DELETE", `/tenants/${id}/deletion`);
      expect(cancelled.body).toMatchObject({ status: "suspended", deletion: null });
      expect((await platform("DELETE", `/tenants/${id}/deletion`)).body.error.details).toMatchObject({ reason: "no_deletion" });
      expect((await platform("PATCH", `/tenants/${id}`, { status: "active" })).status).toBe(200);
      expect(await actions(id)).toEqual(expect.arrayContaining(["tenant.deletion-schedule", "tenant.deletion-cancel", "tenant.reactivate"]));
      await settle();
      expect(t.mail.to(owner.email).map((m) => m.subject)).toEqual([expect.stringMatching(/will be deleted on/), expect.stringMatching(/was cancelled/)]);
    });

    it("is carried out by the job once its day has come, and only while still suspended and scheduled", async () => {
      const { id } = await organisation("Comune di esempio E");
      const kept = await organisation("Comune di esempio F");
      for (const x of [id, kept.id]) {
        await platform("PATCH", `/tenants/${x}`, { status: "suspended" });
        const name = x === id ? "Comune di esempio E" : "Comune di esempio F";
        expect((await schedule(x, { confirmName: name, reason: "Contract ended" })).status).toBe(202);
      }
      await t.sql`UPDATE tenants SET deletion_scheduled_for = now() - interval '1 second' WHERE id IN ${t.sql([id, kept.id])}`;
      // Cancelled before the job's round: it is not listed (the re-check under the row's lock is the next test's).
      await platform("DELETE", `/tenants/${kept.id}/deletion`);
      expect(await runDueDeletions(t.s)).toBe(1);
      expect((await platform("GET", `/tenants/${id}`)).status).toBe(404);
      expect((await platform("GET", `/tenants/${kept.id}`)).body).toMatchObject({ status: "suspended", deletion: null });
      expect(await actions(id)).toEqual([]);
      // The platform log keeps the schedule and the deletion, which the job carried out.
      expect(await platformLog(id)).toEqual(expect.arrayContaining([`tenant.deletion-schedule by operator:${deleter.email}`, "tenant.delete by system:scheduled job"]));
      // Without what its entries held of the customer's people: the reason, a recovery's address and written request.
      const details = async (tenantId: string) =>
        (await t.sql<{ action: string; changes: unknown }[]>`SELECT action, changes FROM audit_log WHERE about_tenant_id = ${tenantId} ORDER BY at, id`).map((r) => [r.action, r.changes]);
      expect(await details(id)).toEqual([
        ["tenant.suspend", null],
        ["tenant.deletion-schedule", null],
        ["tenant.delete", { name: "Comune di esempio E" }],
      ]);
      // The customer that stays keeps its entries whole.
      expect((await details(kept.id)).find(([a]) => a === "tenant.deletion-schedule")![1]).toMatchObject({ reason: "Contract ended" });
    });

    it("keeps nothing of the deleted customer's people in the platform log: no details, and not who acted, from where or with what", async () => {
      const { id, owner } = await organisation("Comune di esempio U");
      // An entry by the customer's own person (its owner cancelling a recovery), and #283's copy of an owner's decision.
      const person = { actor_type: "user", actor_id: owner.id, actor_name: owner.email, method: "POST", status: 200, ip: "203.0.113.7", user_agent: "Mozilla/5.0 test", request_id: null, trace_id: null };
      await t.sql.begin((tx) =>
        writePlatformEntry(tx, { ...person, aboutTenantId: id, action: "tenant.recovery-cancel", route: "/v1/admin/settings/recoveries/{id}/cancel", target_type: "recovery", target_id: "rcv_u", changes: { by: owner.email } } as never),
      );
      await t.sql.begin((tx) =>
        copyToPlatformLog(tx, { ...person, tenant_id: id, action: "support.approve", route: "/v1/admin/support/requests/{id}/approve", target_type: "support-grant", target_id: "sgr_u", changes: { note: "Ticket 7" } } as never),
      );
      // One of its admin keys (named by the customer, used by a person from their own computer), and an entry without details.
      const key = { ...person, actor_type: "api_key", actor_id: "key_u", actor_name: "Chiave di un responsabile" };
      await t.sql.begin((tx) =>
        writePlatformEntry(tx, { ...key, aboutTenantId: id, action: "tenant.recovery-cancel", route: "/v1/admin/settings/recoveries/{id}/cancel", target_type: "recovery", target_id: "rcv_k", changes: { by: "Chiave di un responsabile" } } as never),
      );
      await t.sql.begin((tx) =>
        writePlatformEntry(tx, { ...person, aboutTenantId: id, action: "support.decline", route: "/v1/admin/support/requests/{id}/decline", target_type: "support-grant", target_id: "sgr_n", changes: null } as never),
      );
      await platform("PATCH", `/tenants/${id}`, { status: "suspended" });
      expect((await schedule(id, { confirmName: "Comune di esempio U", reason: "Contract ended" })).status).toBe(202);
      await t.sql`UPDATE tenants SET deletion_scheduled_for = now() - interval '1 second' WHERE id = ${id}`;
      expect(await runDueDeletions(t.s)).toBe(1);
      const rows = await t.sql<{ action: string; actor_type: string; actor_id: string | null; actor_name: string | null; ip: string | null; user_agent: string | null; changes: unknown }[]>`
        SELECT action, actor_type, actor_id, actor_name, ip, user_agent, changes FROM audit_log WHERE about_tenant_id = ${id} ORDER BY at, id`;
      const of = (action: string) => rows.find((r) => r.action === action)!;
      for (const r of rows.filter((x) => x.actor_type === "user" || x.actor_type === "api_key")) {
        expect(r, r.action).toMatchObject({ actor_id: null, actor_name: null, ip: null, user_agent: null, changes: null });
      }
      expect(rows.filter((x) => x.actor_type === "user" || x.actor_type === "api_key").map((x) => `${x.action} by ${x.actor_type}`).sort()).toEqual([
        "support.approve by user",
        "support.decline by user",
        "tenant.recovery-cancel by api_key",
        "tenant.recovery-cancel by user",
      ]);
      // The deletion's own entry keeps the organization's name.
      expect(of("tenant.delete")).toMatchObject({ actor_type: "system", changes: { name: "Comune di esempio U" } });
      // The operator who scheduled it stays named, without the reason.
      expect(of("tenant.deletion-schedule")).toMatchObject({ actor_type: "operator", actor_name: deleter.email, changes: null });
      expect(JSON.stringify(rows)).not.toMatch(/owner@|203\.0\.113\.7|Mozilla|Ticket 7|Contract ended|Chiave di/);
    });

    it("also clears an owner's step that commits while the deletion runs", async () => {
      const { id, owner } = await organisation("Comune di esempio V");
      const started = await startRecovery(t.sql, id, { email: owner.email, reason: "Owner locked out", ticket: "T-9" }, { kind: "token", id: null, name: "token" } as never, 24);
      expect(typeof started).toBe("object");
      const recoveryId = (started as { id: string }).id;
      await platform("PATCH", `/tenants/${id}`, { status: "suspended" });
      expect((await schedule(id, { confirmName: "Comune di esempio V", reason: "Contract ended" })).status).toBe(202);
      await t.sql`UPDATE tenants SET deletion_scheduled_for = now() - interval '1 second' WHERE id = ${id}`;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let ready!: () => void;
      const written = new Promise<void>((r) => (ready = r));
      // The owner's cancel as cancelRecovery runs it (the recovery's row locked, cancelled, its platform entry written),
      // held before its commit while the deletion starts.
      const cancel = t.sql.begin(async (tx) => {
        await tx`SELECT 1 FROM tenant_recoveries WHERE id = ${recoveryId} FOR UPDATE`;
        await tx`UPDATE tenant_recoveries SET cancelled_by = ${owner.email}, cancelled_at = now() WHERE id = ${recoveryId}`;
        await writePlatformEntry(tx, {
          aboutTenantId: id, actor_type: "user", actor_id: owner.id, actor_name: owner.email, action: "tenant.recovery-cancel", method: "POST",
          route: "/v1/admin/settings/recoveries/{id}/cancel", target_type: "recovery", target_id: recoveryId, status: 200,
          ip: "203.0.113.9", user_agent: "Mozilla/5.0 race", request_id: null, trace_id: null, changes: { by: owner.email },
        } as never);
        ready();
        await gate;
      });
      await written;
      const deleting = runDueDeletions(t.s);
      await new Promise((r) => setTimeout(r, 700));
      release();
      await cancel;
      expect(await deleting).toBe(1);
      const [left] = await t.sql<{ actor_id: string | null; actor_name: string | null; ip: string | null; user_agent: string | null; changes: unknown }[]>`
        SELECT actor_id, actor_name, ip, user_agent, changes FROM audit_log WHERE about_tenant_id = ${id} AND action = 'tenant.recovery-cancel'`;
      expect(left).toEqual({ actor_id: null, actor_name: null, ip: null, user_agent: null, changes: null });
    });

    it("is carried out only when due, decided again under the row's lock, and never for the platform organization", async () => {
      const { id } = await organisation("Comune di esempio N");
      const people = async () => (await t.sql`SELECT 1 FROM console_users WHERE tenant_id = ${id}`).length;
      await platform("PATCH", `/tenants/${id}`, { status: "suspended" });
      // The job's own call, as if it had listed the organization a moment before: none scheduled, not yet, cancelled.
      expect(await deleteTenant(t.sql, id, { due: true })).toBe("not_due");
      expect((await schedule(id, { confirmName: "Comune di esempio N", reason: "Contract ended" })).status).toBe(202);
      expect(await deleteTenant(t.sql, id, { due: true })).toBe("not_due");
      await t.sql`UPDATE tenants SET deletion_scheduled_for = now() - interval '1 second' WHERE id = ${id}`;
      expect((await platform("DELETE", `/tenants/${id}/deletion`)).status).toBe(200);
      expect(await deleteTenant(t.sql, id, { due: true })).toBe("not_due");
      expect(await people()).toBe(1);
      expect((await platform("GET", `/tenants/${id}`)).body).toMatchObject({ status: "suspended", deletion: null });
      // The platform organization (never suspended: the database refuses it), even with a deletion past its day, is no
      // customer: not found, before its state is read.
      const own = await ensurePlatformOrganization(t.sql);
      await t.sql`UPDATE tenants SET deletion_scheduled_for = now() - interval '1 second' WHERE id = ${own.id}`;
      try {
        expect(await deleteTenant(t.sql, own.id, { due: true })).toBe("not_found");
        expect(await deleteTenant(t.sql, own.id)).toBe("not_found");
      } finally {
        await t.sql`UPDATE tenants SET deletion_scheduled_for = NULL WHERE id = ${own.id}`;
      }
      expect((await t.sql`SELECT 1 FROM tenants WHERE id = ${own.id}`).length).toBe(1);
    });

    it("runs the given hooks in the deleting transaction: a failure after the rows went keeps the organization for the next round", async () => {
      const { id } = await organisation("Comune di esempio M");
      await platform("PATCH", `/tenants/${id}`, { status: "suspended" });
      expect((await schedule(id, { confirmName: "Comune di esempio M", reason: "Contract ended" })).status).toBe(202);
      await t.sql`UPDATE tenants SET deletion_scheduled_for = now() - interval '1 second' WHERE id = ${id}`;
      const seen: string[] = [];
      const refuse = async () => {
        throw new Error("certificate refused");
      };
      expect(await runDueDeletions(t.s, { beforeDelete: async (_tx, row) => void seen.push(`before ${row.name}`), afterDelete: refuse })).toBe(0);
      expect((await platform("GET", `/tenants/${id}`)).body).toMatchObject({ status: "suspended", deletion: { reason: "Contract ended" } });
      expect(await platformLog(id)).not.toContain("tenant.delete by system:scheduled job");
      // After the rows went, in the same transaction: nothing of the organization is left to see.
      const afterDelete: DeletionHooks["afterDelete"] = async (tx, row) => {
        const n = await tx`SELECT 1 FROM tenants WHERE id = ${row.id} UNION ALL SELECT 1 FROM console_users WHERE tenant_id = ${row.id}`;
        seen.push(`after ${n.length}`);
      };
      expect(await runDueDeletions(t.s, { afterDelete })).toBe(1);
      expect(seen).toEqual(["before Comune di esempio M", "after 0"]);
      expect(await platformLog(id)).toContain("tenant.delete by system:scheduled job");
    });
  });

  describe("the platform organization", () => {
    it("is never suspended, deleted, recovered or limited through these routes", async () => {
      const own = await ensurePlatformOrganization(t.sql);
      expect((await schedule(own.id, { confirmName: own.name, reason: "r" })).status).toBe(404);
      expect((await platform("DELETE", `/tenants/${own.id}/deletion`)).status).toBe(404);
      expect((await platform("GET", `/tenants/${own.id}/recoveries`)).status).toBe(404);
      expect((await platform("POST", `/tenants/${own.id}/recoveries`, { email: "x@example.org", reason: "r", ticket: "t" })).status).toBe(404);
      expect((await platform("PUT", `/tenants/${own.id}/token-ceiling`, { dailyTokenCeiling: 10 })).status).toBe(404);
      expect((await t.sql`SELECT daily_token_ceiling, deletion_scheduled_for FROM tenants WHERE id = ${own.id}`)[0]).toEqual({ daily_token_ceiling: null, deletion_scheduled_for: null });
    });
  });

  describe("daily token ceiling", () => {
    it("is set by the platform, shown to the organization, and recorded", async () => {
      const { id, owner } = await organisation("Comune di esempio G");
      const ceiling = (body: unknown) => platform("PUT", `/tenants/${id}/token-ceiling`, body);
      expect((await platform("GET", `/tenants/${id}`)).body.dailyTokenCeiling).toBeNull();
      expect((await ceiling({ dailyTokenCeiling: 0 })).status).toBe(400);
      expect((await ceiling({ dailyTokenCeiling: 1.5 })).status).toBe(400);
      expect((await ceiling({})).status).toBe(400);
      expect((await ceiling({ dailyTokenCeiling: 500_000 })).body.dailyTokenCeiling).toBe(500_000);
      expect((await t.call(owner.token, "GET", "/usage/ceiling")).body).toEqual({ dailyTokenCeiling: 500_000 });
      // Only its own route (platform:limits.write) sets it: the tenant's PATCH and the organization's own API do not.
      await platform("PATCH", `/tenants/${id}`, { dailyTokenCeiling: 7 });
      await t.call(owner.token, "PATCH", "/settings", { dailyTokenCeiling: 9_000_000 });
      expect((await platform("GET", `/tenants/${id}`)).body.dailyTokenCeiling).toBe(500_000);
      expect((await ceiling({ dailyTokenCeiling: null })).body.dailyTokenCeiling).toBeNull();
      const rows = await t.sql<{ changes: unknown }[]>`SELECT changes FROM audit_log WHERE tenant_id = ${id} AND action = 'tenant.token-ceiling' ORDER BY at, id`;
      expect(rows.map((r) => r.changes)).toEqual([{ dailyTokenCeiling: 500_000, was: null }, { dailyTokenCeiling: null, was: 500_000 }]);
      expect(await platformLog(id)).toEqual(expect.arrayContaining(["tenant.token-ceiling by system:platform operator"]));
    });

    it("is reached by the model tokens of the UTC day, every site together, as the sites' daily budgets count them", async () => {
      const { id } = await organisation("Comune di esempio K");
      const other = await organisation("Comune di esempio L");
      await use(id, "wgt_k1", { input: 400 });
      expect(await tokenCeilingReached(t.sql, id)).toBeNull();
      await platform("PUT", `/tenants/${id}/token-ceiling`, { dailyTokenCeiling: 1000 });
      await use(id, "wgt_k1", { output: 300 });
      // An earlier day's use (yesterday's too) and another organization's do not count.
      await use(id, "wgt_k1", { input: 5000 }, 2);
      await use(id, "wgt_k1", { input: 5000 }, 1);
      await use(other.id, "wgt_l1", { input: 5000 });
      expect(await tokenCeilingReached(t.sql, id)).toBeNull();
      // A second site of the same organization: every site together.
      await use(id, "wgt_k2", { input: 300 });
      expect(await tokenCeilingReached(t.sql, id)).toEqual({ ceiling: 1000, used: 1000 });
      // The day is UTC's whatever the connection's time zone: Rome's date differs from UTC's an hour a day, and at any
      // hour one of the two Pacific zones is on another date than UTC.
      for (const zone of ["Europe/Rome", "Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
        const conn = await t.sql.reserve();
        try {
          await conn.unsafe(`SET TIME ZONE '${zone}'`);
          expect(await tokenCeilingReached(conn as never, id), zone).toEqual({ ceiling: 1000, used: 1000 });
        } finally {
          conn.release();
        }
      }
      expect((await platform("GET", `/tenants/${id}`)).body.usage).toMatchObject({ inputTokens: 400 + 5000 + 5000 + 300, outputTokens: 300 });
    });

    it("turns the organization's answers into quotes once reached, whichever site used the tokens", async () => {
      const sites = await installDemoGallery({ sql: t.sql, log: t.s.log, embeddings: null, allowPrivate: false }, t.tenantId, {
        allowedOrigins: [ORIGIN],
        secretKey: "test-secret-key-0123456789abcdefghijkl",
      });
      const post = async (path: string, body: unknown, bearer?: string) =>
        (await (
          await t.app.request(path, {
            method: "POST",
            headers: { origin: ORIGIN, "content-type": "application/json", ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
            body: JSON.stringify(body),
          })
        ).json()) as any;
      /** A visitor's question on the first site; how its answer was made ("budget": quotes because of a limit). */
      const ask = async (visitor: string) => {
        const { token } = await post("/v1/sessions", { widgetId: sites[0]!.widgetId, anonymousId: visitor });
        const conv = await post("/v1/conversations", {}, token);
        const { run } = await post(`/v1/conversations/${conv.id}/runs`, { content: "How do I return an order?" }, token);
        for (let i = 0; i < 200; i++) {
          const [r] = await t.sql<{ finished: boolean; extractive: string | null }[]>`
            SELECT finished_at IS NOT NULL AS finished, timings->>'extractive' AS extractive FROM runs WHERE id = ${run.id}`;
          if (r?.finished) return r.extractive;
          await new Promise((ok) => setTimeout(ok, 25));
        }
        throw new Error("the run did not end");
      };
      await platform("PUT", `/tenants/${t.tenantId}/token-ceiling`, { dailyTokenCeiling: 1000 });
      expect(await ask("ceiling-visitor-before-0001")).not.toBe("budget");
      // Another site of the same organization used the day's tokens.
      await use(t.tenantId, sites[1]!.widgetId, { input: 1000 });
      expect(await ask("ceiling-visitor-after-00001")).toBe("budget");
      // Removed, the organization's answers come from the model again.
      await platform("PUT", `/tenants/${t.tenantId}/token-ceiling`, { dailyTokenCeiling: null });
      expect(await ask("ceiling-visitor-removed-001")).not.toBe("budget");
      // Installing the demo sites reads their pages: slower than the default limit on a busy machine.
    }, 90_000);
  });

  describe("recovery of access", () => {
    it("sends a link only to an owner on record, after the wait, and lets the organization cancel it", async () => {
      const { id, owner } = await organisation("Comune di esempio H");
      const editor = await t.user("editor", "editor@h.example", id);
      const start = (body: unknown) => platform("POST", `/tenants/${id}/recoveries`, body);
      const base = { reason: "Owner lost access", ticket: "T-1" };
      expect((await start({ ...base, email: editor.email })).body.error.details).toMatchObject({ reason: "not_on_record" });
      expect((await start({ ...base, email: "someone@elsewhere.example" })).body.error.details).toMatchObject({ reason: "not_on_record" });
      const op = await operator();
      const asNew = await op.call("POST", `/tenants/${id}/recoveries`, { ...base, email: owner.email, newAddress: { writtenRequest: "Prot. 1/2026" } }, await op.code());
      expect(asNew.body.error.details).toMatchObject({ reason: "address_on_record" });

      const before = Date.now();
      const r = await start({ ...base, email: owner.email.toUpperCase() });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ status: "waiting", email: owner.email, newAddress: false, requestedBy: "platform operator", approvedBy: "platform operator" });
      expect(JSON.stringify(r.body)).not.toMatch(/token=|set-password/);
      const hours = (Date.parse(r.body.sendAfter) - before) / 3_600_000;
      expect(hours).toBeGreaterThan(23.99);
      expect(hours).toBeLessThan(24.01);
      expect((await start({ ...base, email: owner.email })).body.error.details).toMatchObject({ reason: "recovery_open" });
      await settle();
      expect(t.mail.to(owner.email).map((m) => m.subject)).toEqual([expect.stringMatching(/Recovery of access started/)]);

      // Not due: nothing goes out.
      expect(await sendDueRecoveries(t.s)).toBe(0);
      // The organization sees it and an owner or admin cancels it.
      const list = await t.call(owner.token, "GET", "/settings/recoveries");
      expect(list.body.items.map((x: { id: string }) => x.id)).toEqual([r.body.id]);
      expect((await t.call(editor.token, "POST", `/settings/recoveries/${r.body.id}/cancel`)).status).toBe(403);
      // Another organization's owner does not reach it: 404, and it stays open.
      const elsewhere = await organisation("Comune di esempio H2");
      expect((await t.call(elsewhere.owner.token, "POST", `/settings/recoveries/${r.body.id}/cancel`)).status).toBe(404);
      expect((await t.call(elsewhere.owner.token, "GET", "/settings/recoveries")).body.items).toEqual([]);
      expect((await platform("GET", `/tenants/${id}/recoveries`)).body.items[0]).toMatchObject({ id: r.body.id, status: "waiting" });
      const cancelled = await t.call(owner.token, "POST", `/settings/recoveries/${r.body.id}/cancel`);
      expect(cancelled.body).toMatchObject({ status: "cancelled", cancelledBy: expect.any(String) });
      expect((await t.call(owner.token, "POST", `/settings/recoveries/${r.body.id}/cancel`)).body.error.details).toMatchObject({ reason: "not_open" });
      await t.sql`UPDATE tenant_recoveries SET send_after = now() - interval '1 second' WHERE id = ${r.body.id}`;
      expect(await sendDueRecoveries(t.s)).toBe(0);

      // Started again and due: the owner gets a link that works, the operator never sees it.
      const again = await start({ ...base, email: owner.email, ticket: "T-2" });
      await t.sql`UPDATE tenant_recoveries SET send_after = now() - interval '1 second' WHERE id = ${again.body.id}`;
      const sentBefore = t.mail.to(owner.email).length;
      expect(await sendDueRecoveries(t.s)).toBe(1);
      const mail = t.mail.to(owner.email).slice(sentBefore).find((m) => /Set your password/.test(m.subject))!;
      const token = /token=([\w-]+)/.exec(mail.text)![1]!;
      expect((await t.auth("/auth/password-link/check", { token })).body).toMatchObject({ email: owner.email, purpose: "invite" });
      expect((await platform("GET", `/tenants/${id}/recoveries`)).body.items[0]).toMatchObject({ id: again.body.id, status: "sent" });
      expect(await actions(id)).toEqual(expect.arrayContaining(["tenant.recovery-start", "recoveries.cancel", "tenant.recovery-link"]));
      // The platform log names who did each: the operator, the organization's owner, the job.
      expect(await platformLog(id)).toEqual(
        expect.arrayContaining([
          "tenant.recovery-start by system:platform operator",
          `tenant.recovery-cancel by user:${owner.email}`,
          "tenant.recovery-link by system:scheduled job",
        ]),
      );
    });

    it("needs a named operator to start one to a new address and another to approve it, then makes a new owner", async () => {
      const { id, owner } = await organisation("Comune di esempio I");
      const body = { email: "new-owner@i.example", reason: "Owner left", ticket: "T-3", newAddress: { writtenRequest: "Prot. 7/2026" } };
      // The shared token and a key name no person: they never start one, so one person cannot be both operators.
      const byToken = await platform("POST", `/tenants/${id}/recoveries`, body);
      expect([byToken.status, byToken.body.error.details.reason]).toEqual([403, "operator_required"]);
      expect(await startRecovery(t.sql, id, body, { kind: "key", id: "pky_1", name: "Script" }, 24)).toBe("operator_required");
      expect((await t.sql`SELECT 1 FROM tenant_recoveries WHERE tenant_id = ${id}`).length).toBe(0);
      const first = await operator("First operator");
      const second = await operator("Second operator");
      const r = await first.call("POST", `/tenants/${id}/recoveries`, body, await first.code());
      expect(r.body).toMatchObject({ status: "awaiting_approval", sendAfter: null, approvedBy: null, requestedBy: first.email, writtenRequest: "Prot. 7/2026" });
      // Neither the token, a key, nor the operator who started it approves it.
      const approve = (op: typeof first) => async () => op.call("POST", `/recoveries/${r.body.id}/approve`, undefined, await op.code());
      expect((await platform("POST", `/recoveries/${r.body.id}/approve`)).body.error.details).toMatchObject({ reason: "second_operator_required" });
      expect(await approveRecovery(t.sql, r.body.id, { kind: "key", id: "pky_1", name: "Script" }, 24)).toBe("second_operator_required");
      expect((await approve(first)()).body.error.details).toMatchObject({ reason: "second_operator_required" });
      // One on record without the operator who started it (from before this rule) is never approved.
      const [{ requested_by_id: starter }] = await t.sql<{ requested_by_id: string }[]>`SELECT requested_by_id FROM tenant_recoveries WHERE id = ${r.body.id}`;
      await t.sql`UPDATE tenant_recoveries SET requested_by_id = NULL WHERE id = ${r.body.id}`;
      expect((await approve(second)()).body.error.details).toMatchObject({ reason: "second_operator_required" });
      await t.sql`UPDATE tenant_recoveries SET requested_by_id = ${starter} WHERE id = ${r.body.id}`;
      const approved = await approve(second)();
      expect(approved.body).toMatchObject({ status: "waiting", approvedBy: second.email });
      expect(await sendDueRecoveries(t.s)).toBe(0);
      await t.sql`UPDATE tenant_recoveries SET send_after = now() - interval '1 second' WHERE id = ${r.body.id}`;
      expect(await sendDueRecoveries(t.s)).toBe(1);
      const [made] = await t.sql<{ role: string }[]>`SELECT role FROM console_users WHERE tenant_id = ${id} AND email = 'new-owner@i.example'`;
      expect(made).toEqual({ role: "owner" });
      expect(t.mail.to("new-owner@i.example").map((m) => m.subject)).toEqual([expect.stringMatching(/Set your password/)]);
      await settle();
      expect(t.mail.to(owner.email).map((m) => m.subject)).toEqual([expect.stringMatching(/Recovery of access started/), expect.stringMatching(/Recovery of access approved/)]);
    });

    it("is refused without e-mail or without passwords, and never reached with an organization's key", async () => {
      const { id, owner } = await organisation("Comune di esempio J");
      const start = () => platform("POST", `/tenants/${id}/recoveries`, { email: owner.email, reason: "r", ticket: "t" });
      // The link goes by e-mail only: without mail there is no recovery.
      Object.defineProperty(t.mail, "configured", { value: false, configurable: true });
      try {
        expect((await start()).body.error.details).toMatchObject({ reason: "mail_off" });
      } finally {
        Object.defineProperty(t.mail, "configured", { value: true, configurable: true });
      }
      await t.sql`UPDATE tenants SET local_passwords = false WHERE id = ${id}`;
      expect((await start()).body.error.details).toMatchObject({ reason: "passwords_off" });
      // The customer's own credentials never open the platform API: only the provider's operators use it.
      const r = await t.app.request(`/v1/platform/tenants/${id}/recoveries`, { headers: { authorization: `Bearer ${owner.token}` } });
      expect(r.status).toBe(403);
      expect(((await r.json()) as { error: { details: unknown } }).error.details).toMatchObject({ reason: "platform_operator" });
    });
  });
});

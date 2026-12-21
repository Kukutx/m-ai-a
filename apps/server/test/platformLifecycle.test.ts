/**
 * An organization's lifecycle through the platform API (1.0.55): suspension with a reason, which stops its queued jobs
 * and its answers in progress; the deletion scheduled days ahead with the name typed again, cancellable until then and
 * carried out by the job; the recovery of access by e-mail after a wait; the daily token ceiling; and the platform
 * organization, which none of these reaches.
 */
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant } from "../src/db/store.js";
import { JobWorker, enqueueJob, type JobRow } from "../src/knowledge/jobs.js";
import { encrypt } from "../src/lib/crypto.js";
import { createLogger } from "../src/lib/log.js";
import { runDueDeletions, sendDueRecoveries } from "../src/platform/lifecycleJobs.js";
import { createOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { approveRecovery } from "../src/platform/recovery.js";
import { tokenCeilingReached } from "../src/platform/tokenCeiling.js";
import type { DeletionHooks } from "../src/platform/tenants.js";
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

  /** A platform owner signed in with an authenticator app, as the provider console calls the API. */
  const operator = async () => {
    const platformId = (await ensurePlatformOrganization(t.sql)).id;
    const email = `lifecycle-op-${Date.now()}@provider.example.org`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name: "Operator", role: "platform_owner" }));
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
    return { call, code };
  };

  beforeAll(async () => {
    t = await consoleApp(DB!, { PLATFORM_ADMIN_TOKEN: PLATFORM });
  });
  afterAll(async () => {
    await t?.close();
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
      const worker = new JobWorker(t.sql, createLogger("silent"), { check_suggestions: async (job: JobRow) => void seen.push(job.id) });
      const drain = async () => {
        while (await worker.tick());
      };
      await drain();
      const held = await enqueueJob(t.sql, id, "check_suggestions", {});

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
      expect((await t.sql<{ status: string }[]>`SELECT status FROM jobs WHERE id = ${held}`)[0]!.status).toBe("queued");
      // Reactivated, its job runs.
      await platform("PATCH", `/tenants/${id}`, { status: "active" });
      await drain();
      expect(seen).toContain(held);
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
      const del = (body: unknown) => platform("DELETE", `/tenants/${id}`, body);
      expect((await del({ confirmName: "Comune di esempio D", reason: "Contract ended" })).body.error.details).toMatchObject({ reason: "tenant_active" });
      await platform("PATCH", `/tenants/${id}`, { status: "suspended" });
      expect((await del({ confirmName: "comune di esempio d", reason: "Contract ended" })).body.error.details).toMatchObject({ reason: "name_mismatch" });
      expect((await del({ confirmName: "Comune di esempio D " , reason: "Contract ended" })).status).toBe(400);
      expect((await del({ confirmName: "Comune di esempio D" })).status).toBe(400);
      expect((await platform("DELETE", `/tenants/${id}`)).status).toBe(400);

      const before = Date.now();
      const scheduled = await del({ confirmName: "Comune di esempio D", reason: "Contract ended" });
      expect(scheduled.status).toBe(202);
      expect(scheduled.body.deletion).toMatchObject({ reason: "Contract ended", requestedBy: "platform operator" });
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
        expect((await platform("DELETE", `/tenants/${x}`, { confirmName: name, reason: "Contract ended" })).status).toBe(202);
      }
      await t.sql`UPDATE tenants SET deletion_scheduled_for = now() - interval '1 second' WHERE id IN ${t.sql([id, kept.id])}`;
      // Cancelled at the last moment: the job sees it under the row's lock.
      await platform("DELETE", `/tenants/${kept.id}/deletion`);
      expect(await runDueDeletions(t.s)).toBe(1);
      expect((await platform("GET", `/tenants/${id}`)).status).toBe(404);
      expect((await platform("GET", `/tenants/${kept.id}`)).body).toMatchObject({ status: "suspended", deletion: null });
      expect(await actions(id)).toEqual([]);
      // The platform log keeps the schedule and the deletion, which the job carried out.
      expect(await platformLog(id)).toEqual(expect.arrayContaining(["tenant.deletion-schedule by system:platform operator", "tenant.delete by system:scheduled job"]));
    });

    it("runs the given hooks in the deleting transaction: a failure after the rows went keeps the organization for the next round", async () => {
      const { id } = await organisation("Comune di esempio M");
      await platform("PATCH", `/tenants/${id}`, { status: "suspended" });
      await platform("DELETE", `/tenants/${id}`, { confirmName: "Comune di esempio M", reason: "Contract ended" });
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
      expect((await platform("DELETE", `/tenants/${own.id}`, { confirmName: own.name, reason: "r" })).status).toBe(404);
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
      // An earlier day's use and another organization's do not count.
      await use(id, "wgt_k1", { input: 5000 }, 2);
      await use(other.id, "wgt_l1", { input: 5000 });
      expect(await tokenCeilingReached(t.sql, id)).toBeNull();
      // A second site of the same organization: every site together.
      await use(id, "wgt_k2", { input: 300 });
      expect(await tokenCeilingReached(t.sql, id)).toEqual({ ceiling: 1000, used: 1000 });
      expect((await platform("GET", `/tenants/${id}`)).body.usage).toMatchObject({ inputTokens: 400 + 5000 + 300, outputTokens: 300 });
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
      expect((await start({ ...base, email: owner.email, newAddress: { writtenRequest: "Prot. 1/2026" } })).body.error.details).toMatchObject({ reason: "address_on_record" });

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

    it("needs a second named operator for a new address, then makes a new owner", async () => {
      const { id, owner } = await organisation("Comune di esempio I");
      const r = await platform("POST", `/tenants/${id}/recoveries`, { email: "new-owner@i.example", reason: "Owner left", ticket: "T-3", newAddress: { writtenRequest: "Prot. 7/2026" } });
      expect(r.body).toMatchObject({ status: "awaiting_approval", sendAfter: null, approvedBy: null, writtenRequest: "Prot. 7/2026" });
      // The shared token names no person: it never approves.
      expect((await platform("POST", `/recoveries/${r.body.id}/approve`)).body.error.details).toMatchObject({ reason: "second_operator_required" });
      await t.sql`UPDATE tenant_recoveries SET requested_by_id = 'usr_first' WHERE id = ${r.body.id}`;
      expect(await approveRecovery(t.sql, r.body.id, { kind: "operator", id: "usr_first", name: "First" }, 24)).toBe("second_operator_required");
      expect(await approveRecovery(t.sql, r.body.id, { kind: "key", id: "pky_1", name: "Script" }, 24)).toBe("second_operator_required");
      const approved = await approveRecovery(t.sql, r.body.id, { kind: "operator", id: "usr_second", name: "Second" }, 24);
      expect(approved).toMatchObject({ approved_by: "Second" });
      expect(await sendDueRecoveries(t.s)).toBe(0);
      await t.sql`UPDATE tenant_recoveries SET send_after = now() - interval '1 second' WHERE id = ${r.body.id}`;
      expect(await sendDueRecoveries(t.s)).toBe(1);
      const [made] = await t.sql<{ role: string }[]>`SELECT role FROM console_users WHERE tenant_id = ${id} AND email = 'new-owner@i.example'`;
      expect(made).toEqual({ role: "owner" });
      expect(t.mail.to("new-owner@i.example").map((m) => m.subject)).toEqual([expect.stringMatching(/Set your password/)]);
      await settle();
      expect(t.mail.to(owner.email).map((m) => m.subject)).toEqual([expect.stringMatching(/Recovery of access started/)]);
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

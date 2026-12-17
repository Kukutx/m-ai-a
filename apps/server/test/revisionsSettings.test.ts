/**
 * Concurrent edits, the other forms (1.0.55): the organization's settings, the installation's vendor details, sign-in
 * page and console theme, operator hours, the take-over greeting, webhooks, model connections and orders, and console
 * users carry a `revision`. An edit that sends the one it read is refused with 409 `changed`, the current revision and
 * what is saved now (`details.current`, as GET returns it) when someone saved since, checked under the lock the save
 * holds, and nothing of it is saved; without one it saves as before. Needs TEST_DATABASE_URL (the schema is dropped and
 * recreated); skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { encrypt } from "../src/lib/crypto.js";
import { createLogger } from "../src/lib/log.js";
import { PLATFORM_OPERATOR, readVendor, writeVendor } from "../src/lib/vendor.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
/** Where the console is served: set-password links point there, and the sign-in routes take requests from it. */
const SITE = "https://assistant.example.org";
type Tx = import("postgres").TransactionSql<{}>;
type Body = Record<string, unknown> & { revision?: number };
type Read = Record<string, unknown> & { revision: number };

class EchoModel implements ChatModel {
  readonly id = "echo";
  readonly provider = "test";
  readonly model = "echo";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    yield { type: "text", text: req.question };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** The texts the shared tests save; a kind whose field is not free text maps each to a value of its own. */
const LABELS = ["Ada's text", "Bea's text", "Late text", "Saved meanwhile", "Without a revision", "Again without"] as const;
const nth = (label: string) => LABELS.indexOf(label as (typeof LABELS)[number]);
const ZONES = ["Europe/Rome", "Europe/Paris", "Europe/Berlin", "Europe/Madrid", "Europe/Vienna", "Europe/Lisbon"];
const hoursIn = (timeZone: string) => ({ timeZone, weekly: { mon: [{ from: "09:00", to: "12:00" }] } });

/**
 * One kind of form: how to read it, save one field of it, and what a save by someone else does in the database
 * meanwhile (that field and the revision, as a save of this version does).
 */
interface Kind {
  name: string;
  /** Makes one (or the singleton's first save) and returns its id. */
  create(): Promise<string>;
  read(id: string): Promise<Read>;
  save(id: string, label: string, revision: number | undefined, as: string): Promise<Response>;
  /** The saved field's value in what read() returns. */
  field(r: Record<string, unknown>): unknown;
  /** What field() gives after saving `label` (the label itself by default). */
  value?(label: string): unknown;
  /** Takes the lock the save waits for, in `tx`. */
  lock(tx: Tx, id: string): Promise<unknown>;
  /** The statement of the save that waits for that lock, as a LIKE pattern of its text. */
  waits: string;
  /** Someone else's save, in `tx` (which holds the lock): `label` and one revision more. */
  savedMeanwhile(tx: Tx, id: string, label: string): Promise<unknown>;
}

describe.skipIf(!DB)("revision check of settings, webhooks, model connections and users (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  /** Two people of the team, each with their own session. */
  const people: Record<string, string> = {};
  /** Names that must be unique get a number each. */
  let count = 0;

  const request = (method: string, path: string, token: string, body?: unknown) =>
    app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200) => json(request(method, path, adminKey, body), status);
  const withRevision = (b: Body, revision: number | undefined): Body => (revision === undefined ? b : { ...b, revision });
  const listed = async (path: string, id: string, key = "id") => ((await admin("GET", path)) as Read[]).find((x) => x[key] === id)!;

  /** Runs `lock` in a transaction kept open until `finish(fn)`, which runs `fn` in it and commits. */
  function holding(lock: (tx: Tx) => Promise<unknown>) {
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let ready!: () => void;
    const locked = new Promise<void>((r) => (ready = r));
    let then: ((tx: Tx) => Promise<unknown>) | null = null;
    const done = sql.begin(async (tx) => {
      await lock(tx);
      ready();
      await released;
      if (then) await then(tx);
    });
    return {
      locked: Promise.race([locked, done]),
      done,
      finish: async (fn: (tx: Tx) => Promise<unknown>) => {
        then = fn;
        release();
        await done;
      },
    };
  }

  /** Until the save waits for a lock in the statement `waits` matches (the lock its write takes), not any other wait. */
  async function someoneWaits(waits: string, ms = 5000): Promise<void> {
    for (const until = Date.now() + ms; Date.now() < until; ) {
      const [r] = await sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND query LIKE ${waits}`;
      if (r!.n > 0) return;
      await new Promise((ok) => setTimeout(ok, 10));
    }
    throw new Error("the save never waited for the lock");
  }

  const tenantRow = (tx: Tx) => tx`SELECT 1 FROM tenants WHERE id = ${tenantId} FOR NO KEY UPDATE`;
  const rowLock = (table: string) => (tx: Tx, id: string) => tx`SELECT 1 FROM ${tx(table)} WHERE tenant_id = ${tenantId} AND id = ${id} FOR NO KEY UPDATE`;
  /** The save's own locked read of the row. */
  const lockedRead = (table: string) => `%FROM ${table} WHERE%FOR NO KEY UPDATE%`;
  const savedBy = (table: string, column: string) => (tx: Tx, id: string, label: string) =>
    tx`UPDATE ${tx(table)} SET ${tx(column)} = ${label}, revision = revision + 1 WHERE tenant_id = ${tenantId} AND id = ${id}`;
  const instanceKind = (name: string, key: string, path: string, field: string, read: (r: Record<string, unknown>) => Record<string, unknown>): Kind => ({
    name,
    create: async () => {
      await admin("PATCH", path, { [field]: `First ${name}` });
      return key;
    },
    read: () => admin("GET", path),
    save: (_id, v, rev, as) => request("PATCH", path, as, withRevision({ [field]: v }, rev)),
    field: (r) => read(r)[field],
    lock: (tx) => tx`SELECT 1 FROM instance_settings WHERE key = ${key} FOR UPDATE`,
    waits: "%INSERT INTO instance_settings%",
    savedMeanwhile: (tx, _id, v) =>
      tx`UPDATE instance_settings SET value = value || jsonb_build_object(${field}::text, ${v}::text), revision = revision + 1 WHERE key = ${key}`,
  });

  const kinds: Kind[] = [
    {
      name: "settings",
      create: async () => tenantId,
      read: () => admin("GET", "/settings"),
      save: (_id, v, rev, as) => request("PATCH", "/settings", as, withRevision({ dailyTokenBudget: 1000 + nth(v) }, rev)),
      field: (r) => r.dailyTokenBudget,
      value: (v) => 1000 + nth(v),
      lock: tenantRow,
      waits: "%SELECT settings_revision FROM tenants%",
      savedMeanwhile: (tx, _id, v) => tx`UPDATE tenants SET daily_token_budget = ${1000 + nth(v)}, settings_revision = settings_revision + 1 WHERE id = ${tenantId}`,
    },
    instanceKind("vendor", "vendor", "/settings/vendor", "legalName", (r) => r.vendor as Record<string, unknown>),
    instanceKind("sign-in page", "sign-in-page", "/settings/sign-in-page", "title", (r) => r.page as Record<string, unknown>),
    {
      name: "operator hours",
      create: async () => tenantId,
      read: () => admin("GET", "/operator-hours"),
      save: (_id, v, rev, as) => request("PUT", "/operator-hours", as, withRevision({ hours: hoursIn(ZONES[nth(v)]!) }, rev)),
      field: (r) => (r.hours as { timeZone: string } | null)?.timeZone,
      value: (v) => ZONES[nth(v)],
      lock: tenantRow,
      waits: "%UPDATE tenants SET operator_hours%",
      savedMeanwhile: (tx, _id, v) =>
        tx`UPDATE tenants SET operator_hours = ${tx.json(hoursIn(ZONES[nth(v)]!))}, operator_hours_revision = operator_hours_revision + 1 WHERE id = ${tenantId}`,
    },
    {
      name: "take-over greeting",
      create: async () => tenantId,
      read: () => admin("GET", "/saved-replies/greeting"),
      save: (_id, v, rev, as) => request("PUT", "/saved-replies/greeting", as, withRevision({ enabled: true, texts: { it: v } }, rev)),
      field: (r) => (r.texts as Record<string, string>).it,
      lock: tenantRow,
      waits: "%UPDATE tenants SET takeover_greeting%",
      savedMeanwhile: (tx, _id, v) =>
        tx`UPDATE tenants SET takeover_greeting = ${tx.json({ enabled: true, texts: { it: v } })}, greeting_revision = greeting_revision + 1 WHERE id = ${tenantId}`,
    },
    {
      name: "webhook",
      create: async () => (await admin("POST", "/webhooks", { url: "https://hooks.example.org/m-ai-a", events: ["insights.digest"] }, 201)).webhook.id,
      read: (id) => listed("/webhooks", id),
      save: (id, v, rev, as) => request("PATCH", `/webhooks/${id}`, as, withRevision({ description: v }, rev)),
      field: (r) => r.description,
      lock: rowLock("webhooks"),
      waits: lockedRead("webhooks"),
      savedMeanwhile: savedBy("webhooks", "description"),
    },
    {
      name: "model connection",
      create: async () =>
        (await admin("POST", "/model-connections", { name: `Local ${count++}`, provider: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", model: "local-model" }, 201)).id,
      read: (id) => listed("/model-connections", id),
      save: (id, v, rev, as) => request("PATCH", `/model-connections/${id}`, as, withRevision({ name: v }, rev)),
      field: (r) => r.name,
      lock: rowLock("model_connections"),
      waits: lockedRead("model_connections"),
      savedMeanwhile: savedBy("model_connections", "name"),
    },
    {
      name: "model order",
      create: async () => {
        await admin("PUT", "/model-orders/standard", { order: ["echo"], unused: [] });
        return "standard";
      },
      read: (alias) => listed("/model-orders", alias, "alias"),
      save: (alias, v, rev, as) => request("PUT", `/model-orders/${alias}`, as, withRevision({ order: [v], unused: [] }, rev)),
      field: (r) => (r.order as string[])[0],
      lock: (tx, alias) => tx`SELECT 1 FROM model_orders WHERE tenant_id = ${tenantId} AND alias = ${alias} FOR UPDATE`,
      waits: "%INSERT INTO model_orders%",
      savedMeanwhile: (tx, alias, v) => tx`UPDATE model_orders SET deployment_ids = ${[v]}, revision = revision + 1 WHERE tenant_id = ${tenantId} AND alias = ${alias}`,
    },
    {
      name: "person",
      create: async () => (await createUser(sql, tenantId, { email: `person${count++}@revisions.example`, name: "Person", role: "agent" }))!.id,
      read: (id) => listed("/users", id),
      save: (id, v, rev, as) => request("PATCH", `/users/${id}`, as, withRevision({ name: v }, rev)),
      field: (r) => r.name,
      // The organization's row, which every change of a person takes first.
      lock: tenantRow,
      waits: "%SELECT 1 FROM tenants WHERE id%FOR NO KEY UPDATE%",
      savedMeanwhile: savedBy("console_users", "name"),
    },
  ];
  const kind = (name: string) => kinds.find((k) => k.name === name)!;

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
      DATABASE_URL: DB,
      LOG_LEVEL: "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      // The model connections point at this machine; nothing is called.
      OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true",
      PUBLIC_BASE_URL: SITE,
      TRUST_PROXY: "true",
    });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new EchoModel(), ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    // The installation's only organization: it may change the vendor details, the sign-in page and the theme.
    tenantId = await createTenant(sql, "Comune di esempio");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ops-key", k.hash, k.prefix);
    adminKey = k.key;
    for (const name of ["ada", "bea"]) {
      const user = await createUser(sql, tenantId, { email: `${name}@revisions.example`, name, role: "admin" });
      people[name] = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    }
  });

  afterAll(async () => {
    if (!sql) return;
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  describe.each(kinds.map((k) => [k.name, k] as const))("%s", (_name, k) => {
    const value = (label: string) => (k.value ? k.value(label) : label);

    it("two people read it and both save: the second is refused with what is saved now, and the first's change stays", async () => {
      const id = await k.create();
      const [seenByAda, seenByBea] = await Promise.all([k.read(id), k.read(id)]);
      expect(seenByBea.revision).toBe(seenByAda.revision);
      const r = seenByAda.revision;
      const saved = await json(k.save(id, "Ada's text", r, people.ada!), 200);
      expect(saved.revision).toBe(r + 1);
      expect(k.field(saved)).toEqual(value("Ada's text"));
      const refused = await json(k.save(id, "Bea's text", seenByBea.revision, people.bea!), 409);
      expect(refused.error).toMatchObject({ code: "conflict", details: { reason: "changed", revision: r + 1 } });
      const now = await k.read(id);
      // What the refusal carries is what a GET gives.
      expect(refused.error.details.current).toEqual(now);
      expect(k.field(now)).toEqual(value("Ada's text"));
      expect(now.revision).toBe(r + 1);
      // Read again, the second saves.
      expect(k.field(await json(k.save(id, "Bea's text", now.revision, people.bea!), 200))).toEqual(value("Bea's text"));
    });

    it("is checked under the lock the save takes: a save that lands while it waits is not written over", async () => {
      const id = await k.create();
      const r = (await k.read(id)).revision;
      const other = holding((tx) => k.lock(tx, id));
      await other.locked;
      let save: Promise<Response> | undefined;
      try {
        save = k.save(id, "Late text", r, people.ada!);
        await someoneWaits(k.waits);
        await other.finish((tx) => k.savedMeanwhile(tx, id, "Saved meanwhile"));
      } finally {
        await other.finish(async () => {}).catch(() => {});
      }
      const refused = await json(save!, 409);
      expect(refused.error.details).toMatchObject({ reason: "changed", revision: r + 1 });
      expect(k.field(refused.error.details.current)).toEqual(value("Saved meanwhile"));
      const now = await k.read(id);
      expect(k.field(now)).toEqual(value("Saved meanwhile"));
      expect(now.revision).toBe(r + 1);
    });

    it("saves as before without a revision, and answers with the new one", async () => {
      const id = await k.create();
      const r = (await k.read(id)).revision;
      const first = await json(k.save(id, "Without a revision", undefined, adminKey), 200);
      expect(first.revision).toBe(r + 1);
      // Also over a save it did not see: no revision, no check.
      const second = await json(k.save(id, "Again without", undefined, people.bea!), 200);
      expect(second.revision).toBe(r + 2);
      expect(k.field(await k.read(id))).toEqual(value("Again without"));
    });
  });

  describe("settings", () => {
    it("the organization's forms count apart: saving the hours or the greeting does not refuse the settings form", async () => {
      const [settings, hours, greeting] = await Promise.all([admin("GET", "/settings"), admin("GET", "/operator-hours"), admin("GET", "/saved-replies/greeting")]);
      await admin("PUT", "/operator-hours", { hours: hoursIn("Europe/Rome"), revision: hours.revision });
      await admin("PUT", "/saved-replies/greeting", { enabled: false, texts: {}, revision: greeting.revision });
      const saved = await admin("PATCH", "/settings", { weeklyDigest: true, revision: settings.revision });
      expect(saved.revision).toBe(settings.revision + 1);
      // And the other way round.
      await admin("PUT", "/operator-hours", { hours: null, revision: hours.revision + 1 });
    });

    it("a request that changes no setting keeps the revision", async () => {
      const r = (await admin("GET", "/settings")).revision;
      expect((await admin("PATCH", "/settings", { revision: r })).revision).toBe(r);
      // An older one is still refused.
      await admin("PATCH", "/settings", { revision: r + 1 }, 409);
    });
  });

  describe("vendor details", () => {
    it("a save that changes nothing keeps the revision; the platform operator's save raises it and is checked too", async () => {
      const before = await admin("GET", "/settings/vendor");
      const same = await admin("PATCH", "/settings/vendor", { legalName: before.vendor.legalName, revision: before.revision });
      expect(same.revision).toBe(before.revision);
      expect(same.updatedAt).toBe(before.updatedAt);
      // The operator (PATCH /v1/platform/vendor) saves through the same write.
      const byOperator = await writeVendor(sql, { address: "Via di esempio 1", revision: before.revision }, { name: PLATFORM_OPERATOR, tenantId: null });
      expect(byOperator).toMatchObject({ changed: true, revision: before.revision + 1 });
      await expect(writeVendor(sql, { address: "Via di esempio 2", revision: before.revision }, { name: PLATFORM_OPERATOR, tenantId: null })).rejects.toMatchObject({
        status: 409,
        details: { reason: "changed", revision: before.revision + 1 },
      });
      expect((await readVendor(sql)).vendor.address).toBe("Via di esempio 1");
      const refused = await admin("PATCH", "/settings/vendor", { legalName: "Too late", revision: before.revision }, 409);
      expect(refused.error.details.current.vendor.address).toBe("Via di esempio 1");
    });
  });

  describe("console theme", () => {
    it("two people choose a theme from the same reading: the second is refused with the first's choice", async () => {
      const seen = await admin("GET", "/settings/console-theme");
      const other = seen.name === "institutional" ? "m-ai-a" : "institutional";
      await json(request("PATCH", "/settings/console-theme", people.ada!, { name: other, revision: seen.revision }), 200);
      const refused = await json(request("PATCH", "/settings/console-theme", people.bea!, { name: seen.name, revision: seen.revision }), 409);
      expect(refused.error.details).toMatchObject({ reason: "changed", revision: seen.revision + 1, current: { name: other, revision: seen.revision + 1 } });
      expect((await admin("GET", "/settings/console-theme")).name).toBe(other);
    });
  });

  describe("webhook", () => {
    it("a new signing secret does not raise it, and a save after it keeps the new secret", async () => {
      const k = kind("webhook");
      const id = await k.create();
      const r = (await k.read(id)).revision;
      const [before] = await sql<{ secret: string }[]>`SELECT secret FROM webhooks WHERE id = ${id}`;
      await admin("POST", `/webhooks/${id}/rotate-secret`);
      const [rotated] = await sql<{ secret: string }[]>`SELECT secret FROM webhooks WHERE id = ${id}`;
      expect(rotated!.secret).not.toBe(before!.secret);
      expect((await k.read(id)).revision).toBe(r);
      await json(k.save(id, "Saved after the rotation", r, people.ada!), 200);
      const [after] = await sql<{ secret: string }[]>`SELECT secret FROM webhooks WHERE id = ${id}`;
      expect(after!.secret).toBe(rotated!.secret);
    });

    it("a new secret that lands while a save waits is kept, not written back over with the one read before", async () => {
      const k = kind("webhook");
      const id = await k.create();
      const rotated = encrypt(s.secretsKey, `whsec_${"A".repeat(43)}=`);
      const other = holding((tx) => k.lock(tx, id));
      await other.locked;
      let save: Promise<Response> | undefined;
      try {
        // Without a revision: the secret is kept by the lock alone.
        save = k.save(id, "Saved while rotating", undefined, people.ada!);
        await someoneWaits("%webhooks%");
        await other.finish((tx) => tx`UPDATE webhooks SET secret = ${rotated} WHERE id = ${id}`);
      } finally {
        await other.finish(async () => {}).catch(() => {});
      }
      expect(k.field(await json(save!, 200))).toBe("Saved while rotating");
      const [after] = await sql<{ secret: string }[]>`SELECT secret FROM webhooks WHERE id = ${id}`;
      expect(after!.secret).toBe(rotated);
    });
  });

  describe("model order", () => {
    it("GET /models gives each alias its order's revision, 0 without one; of two first orders from 0 one is saved", async () => {
      await admin("DELETE", "/model-orders/standard", undefined, 204);
      const alias = ((await admin("GET", "/models")) as { alias: string; revision: number }[]).find((a) => a.alias === "standard")!;
      expect(alias.revision).toBe(0);
      const first = await json(request("PUT", "/model-orders/standard", people.ada!, { order: ["echo"], unused: [], revision: 0 }), 200);
      expect(first.revision).toBe(1);
      const refused = await json(request("PUT", "/model-orders/standard", people.bea!, { order: [], unused: [], revision: 0 }), 409);
      expect(refused.error.details).toMatchObject({ reason: "changed", revision: 1, current: { alias: "standard", order: ["echo"], revision: 1 } });
      expect(((await admin("GET", "/models")) as { alias: string; revision: number }[]).find((a) => a.alias === "standard")!.revision).toBe(1);
    });

    it("an order deleted while the form was open: refused with no current order", async () => {
      const seen = await admin("PUT", "/model-orders/standard", { order: ["echo"], unused: [] });
      await admin("DELETE", "/model-orders/standard", undefined, 204);
      const refused = await admin("PUT", "/model-orders/standard", { order: [], unused: [], revision: seen.revision }, 409);
      expect(refused.error.details).toEqual(expect.objectContaining({ reason: "changed", revision: 0, current: null }));
      expect(await admin("GET", "/model-orders")).toEqual([]);
    });
  });

  describe("person", () => {
    it("a password set through a link, and the sign-in it gives, do not raise it", async () => {
      const k = kind("person");
      const id = await k.create();
      const r = (await k.read(id)).revision;
      const link = await admin("POST", `/users/${id}/password-link`, { purpose: "invite", send: false });
      const token = decodeURIComponent(/token=([^&]+)/.exec(link.url as string)![1]!);
      const used = await app.request("/auth/password-link", {
        method: "POST",
        headers: { "content-type": "application/json", origin: SITE, "x-forwarded-for": "203.0.113.10", "user-agent": "vitest" },
        body: JSON.stringify({ token, password: "a long passphrase about the town library" }),
      });
      expect(used.status, await used.clone().text()).toBe(200);
      expect((await used.json()).next).toBe("done");
      const now = await k.read(id);
      expect(now).toMatchObject({ password: true, revision: r });
      expect(now.lastLoginAt).not.toBeNull();
      await json(k.save(id, "Saved after the sign-in", r, people.ada!), 200);
    });
  });
});

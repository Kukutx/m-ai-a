/**
 * The organization's sector through the API (1.0.55): PATCH /settings by role, audited, per organization; the public
 * widget config; the public-services template on an organization's first assistant only, never over a person's choice.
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
import { messages } from "../src/i18n/messages.js";
import { HANDOFF_TOOL, handoffToolFor } from "../src/runs/tools.js";
import { cachedSector } from "../src/lib/sector.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/** A model that only keeps what it was asked. */
class Capture implements ChatModel {
  readonly id = "capture";
  readonly provider = "test";
  readonly model = "capture";
  requests: ChatRequest[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    yield { type: "text", text: "Answer." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}
const ORIGIN = "https://www.example.com";

describe.skipIf(!DB)("the organization's sector through the API (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  const capture = new Capture();

  const req = (method: string, path: string, token: string | null, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), origin: ORIGIN, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status = 200) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const organization = async (name: string) => {
    const id = await createTenant(sql, name);
    const k = generateAdminKey();
    await insertAdminKey(sql, id, "setup", k.hash, k.prefix);
    return { id, key: k.key };
  };
  const sectorOf = async (id: string) => (await sql<{ sector: string }[]>`SELECT sector FROM tenants WHERE id = ${id}`)[0]!.sector;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(capture, ["capture"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("PATCH /settings saves it for its own organization only, audited; an editor cannot", async () => {
    const a = await organization("Org A");
    const b = await organization("Org B");
    expect((await json(req("GET", "/v1/admin/settings", a.key))).sector).toBe("general");
    expect((await json(req("PATCH", "/v1/admin/settings", a.key, { sector: "public" }))).sector).toBe("public");
    expect((await json(req("GET", "/v1/admin/settings", a.key))).sector).toBe("public");
    expect(await sectorOf(a.id)).toBe("public");
    expect(await sectorOf(b.id)).toBe("general");
    expect((await json(req("GET", "/v1/admin/settings", b.key))).sector).toBe("general");
    const audited = await sql<{ changes: { sector?: string } | null }[]>`SELECT changes FROM audit_log WHERE tenant_id = ${a.id} AND action = 'settings.update'`;
    expect(audited.map((r) => r.changes?.sector)).toContain("public");
    // Anything but the two values is refused.
    await json(req("PATCH", "/v1/admin/settings", a.key, { sector: "other" }), 400);
    // An editor does not manage the organization's settings.
    const editor = (await createUser(sql, a.id, { email: "editor@example.com", name: "Editor", role: "editor" })).id;
    const token = (await redeemLoginCode(sql, await createLoginCode(sql, editor), 1, { ip: null, userAgent: "test" })).token;
    expect((await req("PATCH", "/v1/admin/settings", token, { sector: "general" })).status).toBe(403);
    expect(await sectorOf(a.id)).toBe("public");
  });

  it("the widget config says sector only for a public administration", async () => {
    const o = await organization("Org C");
    const assistant = await json(req("POST", "/v1/admin/assistants", o.key, { name: "Help" }), 201);
    const { widget } = await json(req("POST", "/v1/admin/widgets", o.key, { assistantId: assistant.id, name: "Site", allowedOrigins: [ORIGIN] }), 201);
    const general = await json(req("GET", `/v1/widgets/${widget.id}/config`, null));
    expect("sector" in general).toBe(false);
    await json(req("PATCH", "/v1/admin/settings", o.key, { sector: "public" }));
    expect((await json(req("GET", `/v1/widgets/${widget.id}/config`, null))).sector).toBe("public");
  });

  it("the widget config's handoff card line follows the sector", async () => {
    const o = await organization("Org C2");
    const handoff = { enabled: true, message: "Una persona risponderà qui.", url: null, label: null, phone: null, email: null };
    const assistant = await json(req("POST", "/v1/admin/assistants", o.key, { name: "Help", mainLanguage: "it", handoff }), 201);
    const { widget } = await json(req("POST", "/v1/admin/widgets", o.key, { assistantId: assistant.id, name: "Site", allowedOrigins: [ORIGIN], defaultLocale: "it" }), 201);
    const line = async () => (await json(req("GET", `/v1/widgets/${widget.id}/config`, null))).languages.it.handoff.line;
    expect(await line()).toBe("La richiesta arriva a una persona del team.");
    await json(req("PATCH", "/v1/admin/settings", o.key, { sector: "public" }));
    expect(await line()).toBe("La richiesta arriva al personale dell'ufficio.");
  });

  it("the public-services template sets it on an organization's first assistant, never on a later one or over a person's choice", async () => {
    const first = await organization("Org D");
    expect(await cachedSector(sql, first.id)).toBe("general");
    await json(req("POST", "/v1/admin/assistants", first.key, { name: "Desk", templateId: "public-services" }), 201);
    expect(await sectorOf(first.id)).toBe("public");
    // This server uses it at once (its cached sector is forgotten).
    expect(await cachedSector(sql, first.id)).toBe("public");

    const later = await organization("Org E");
    await json(req("POST", "/v1/admin/assistants", later.key, { name: "Shop" }), 201);
    await json(req("POST", "/v1/admin/assistants", later.key, { name: "Desk", templateId: "public-services" }), 201);
    expect(await sectorOf(later.id)).toBe("general");

    const chosen = await organization("Org F");
    await json(req("PATCH", "/v1/admin/settings", chosen.key, { sector: "general" }));
    await json(req("POST", "/v1/admin/assistants", chosen.key, { name: "Desk", templateId: "public-services" }), 201);
    expect(await sectorOf(chosen.id)).toBe("general");

    // Another template leaves it as it is.
    const other = await organization("Org G");
    await json(req("POST", "/v1/admin/assistants", other.key, { name: "Support", templateId: "customer-support" }), 201);
    expect(await sectorOf(other.id)).toBe("general");
  });

  it("of two first assistants created at once from the public-services template, one sets it", async () => {
    // Made deterministic: a third transaction holds the organization's row, both requests wait on it (their assistant's
    // insert), then it lets go and both go on together. The rule runs in each creation's transaction and sees only saved
    // assistants, so the first to run sets it; a rule run after the commit would see both and set nothing.
    const side = createSql(DB!, 2);
    try {
      for (let i = 0; i < 3; i++) {
        const both = await organization(`Org together ${i}`);
        let letGo!: () => void;
        let locked!: () => void;
        const held = new Promise<void>((ok) => (letGo = ok));
        const isLocked = new Promise<void>((ok) => (locked = ok));
        const holder = side.begin(async (tx) => {
          await tx`SELECT 1 FROM tenants WHERE id = ${both.id} FOR UPDATE`;
          locked();
          await held;
        });
        await isLocked;
        const created = Promise.all([1, 2].map((n) => json(req("POST", "/v1/admin/assistants", both.key, { name: `Desk ${n}`, templateId: "public-services" }), 201)));
        try {
          for (let w = 0; ; w++) {
            const [{ n }] = await side<{ n: number }[]>`
              SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%INSERT INTO assistants%'`;
            if (n >= 2) break;
            if (w > 500) throw new Error("the two creations never waited on the organization's row");
            await new Promise((ok) => setTimeout(ok, 10));
          }
        } finally {
          letGo();
          await holder;
        }
        await created;
        expect(await sectorOf(both.id)).toBe("public");
        expect((await sql`SELECT 1 FROM assistants WHERE tenant_id = ${both.id}`).length).toBe(2);
      }
    } finally {
      await side.end({ timeout: 5 });
    }
  });

  it("the console's preview answers in the organization's wording: the model's rules and the quotes-only text", async () => {
    for (const sector of ["general", "public"] as const) {
      const o = await organization(`Org preview ${sector}`);
      await json(req("PATCH", "/v1/admin/settings", o.key, { sector }));
      // A model: its rules in the organization's words.
      const handoff = { enabled: true, message: "Una persona risponderà qui.", url: null, label: null, phone: null, email: null };
      const withModel = await json(req("POST", "/v1/admin/assistants", o.key, { name: "Model", modelAlias: "capture", mainLanguage: "it", handoff }), 201);
      await json(req("POST", "/v1/admin/assistants/preview", o.key, { assistantId: withModel.id, question: "Quali sono gli orari?" }));
      const asked = capture.requests.at(-1)!;
      expect(asked.sector).toBe(sector);
      expect(asked.system).toContain(sector === "general" ? "Names of products, services, offices and documents" : "Names of services, offices and documents");
      // The handoff tool as a widget run of the same organization has it.
      expect(asked.tools?.find((t) => t.name === HANDOFF_TOOL)).toEqual(handoffToolFor(false, [], sector));
      expect(handoffToolFor(false, [], "general")).not.toEqual(handoffToolFor(false, [], "public"));
      // Quotes only (no language model): «nothing found» as the organization's wording has it.
      const quotes = await json(req("POST", "/v1/admin/assistants", o.key, { name: "Quotes", mainLanguage: "it" }), 201);
      const r = await json(req("POST", "/v1/admin/assistants/preview", o.key, { assistantId: quotes.id, question: "Quali sono gli orari dello sportello?" }));
      expect(r.answer).toBe(messages("it", undefined, sector).extractiveNothing);
    }
  });
});

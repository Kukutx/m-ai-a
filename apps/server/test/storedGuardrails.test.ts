/**
 * Stored settings this release cannot read whole (written by another version, an import or by hand): guardrails are
 * read field by field and logged, so one bad field does not turn every rule off, and a save that leaves a JSON setting
 * out writes it back as stored instead of resetting it. The API part needs TEST_DATABASE_URL (the schema is dropped
 * and recreated); it is skipped otherwise.
 */
import { DEFAULT_GUARDRAILS, type GuardrailConfig } from "@m-ai-a/protocol";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, guardrailsOf, insertAdminKey, onUnreadableValue } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

/** Stored values that could not be read, as the server would log them. */
const unreadable: { table: string; id: string; column: string }[] = [];
afterEach(() => {
  unreadable.length = 0;
});
const asStored = (guardrails: unknown) => ({ id: "a1", guardrails: guardrails as Partial<GuardrailConfig> });

describe("stored guardrails", () => {
  beforeAll(() => onUnreadableValue((w) => unreadable.push(w)));

  it("are read as stored when they parse, without a log", () => {
    expect(guardrailsOf(asStored({ blockedTerms: ["truffa"], moderation: true }))).toEqual({ ...DEFAULT_GUARDRAILS, blockedTerms: ["truffa"], moderation: true });
    expect(guardrailsOf(asStored(null))).toEqual(DEFAULT_GUARDRAILS);
    expect(unreadable).toEqual([]);
  });

  it("keep every field that parses when one does not, and log it", () => {
    const g = guardrailsOf(asStored({ blockedTerms: ["truffa", "Concorrente X"], blockedTopics: "not a list", moderation: "sì", promptInjection: true, refusalMessage: "Posso aiutarti solo con i servizi del Comune." }));
    expect(g).toEqual({ ...DEFAULT_GUARDRAILS, blockedTerms: ["truffa", "Concorrente X"], promptInjection: true, refusalMessage: "Posso aiutarti solo con i servizi del Comune." });
    expect(unreadable).toEqual([{ table: "assistants", id: "a1", column: "guardrails" }]);
  });

  it("keep the entries of a list that parse, as many as it may hold", () => {
    expect(guardrailsOf(asStored({ blockedTerms: ["truffa", "x".repeat(101), 7, "  scam  "] })).blockedTerms).toEqual(["truffa", "scam"]);
    const many = Array.from({ length: 502 }, (_, i) => `parola${i}`);
    expect(guardrailsOf(asStored({ blockedTerms: many, checkAnswers: false })).blockedTerms).toEqual(many.slice(0, 500));
    expect(guardrailsOf(asStored({ blockedTerms: many, checkAnswers: false })).checkAnswers).toBe(false);
    expect(unreadable).toHaveLength(3);
  });

  it("take the defaults when the stored value is not an object, and log it", () => {
    expect(guardrailsOf(asStored("all off"))).toEqual(DEFAULT_GUARDRAILS);
    expect(guardrailsOf(asStored(["truffa"]))).toEqual(DEFAULT_GUARDRAILS);
    expect(unreadable).toHaveLength(2);
  });
});

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.comune.example.org";

describe.skipIf(!DB)("stored settings and a save of something else (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let assistantId: string;
  let token: string;

  const req = (method: string, path: string, opts: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  const ask = async (content: string) => {
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id;
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    for (let i = 0; i < 200; i++) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    const [run] = await sql<{ guardrail: string | null }[]>`SELECT guardrail FROM runs WHERE id = ${r.run.id}`;
    return run!.guardrail;
  };
  const stored = async () =>
    (
      await sql<{ guardrails: string; style: string; suggestion_sources: string; official_sources: string | null; law_sources: string | null }[]>`
        SELECT guardrails::text, style::text, suggestion_sources::text, official_sources::text, law_sources::text FROM assistants WHERE id = ${assistantId}`
    )[0]!;

  beforeAll(async () => {
    onUnreadableValue((w) => unreadable.push(w));
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], fast: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    // createServices points the log of unreadable values at its logger: this file records them instead.
    onUnreadableValue((w) => unreadable.push(w));
    const tenantId = await createTenant(sql, "Comune di esempio");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    assistantId = (await admin("POST", "/assistants", { name: "Sportello", followUps: false, queryRewrite: false, guardrails: { blockedTerms: ["Concorrente X"] } }, 201)).id;
    const w = await admin("POST", "/widgets", { assistantId, name: "Portale", allowedOrigins: [ORIGIN] }, 201);
    token = (await json(req("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: "stored-guardrails-abcdefghijk" } }), 201)).token;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("keeps guardrails with a field it cannot read: the other rules still apply, and renaming the assistant writes them back as they were", async () => {
    // A field of another version or a hand edit; the blocked term is still valid.
    await sql`UPDATE assistants SET guardrails = guardrails || ${sql.json({ moderation: "sì", blockedTopics: "salute" })} WHERE id = ${assistantId}`;
    const before = await stored();
    expect(await ask("Il Concorrente X è meglio?")).toBe("term");
    expect(unreadable).toContainEqual({ table: "assistants", id: assistantId, column: "guardrails" });
    const shown = await admin("GET", `/assistants/${assistantId}`, undefined, 200);
    expect(shown.guardrails).toMatchObject({ blockedTerms: ["Concorrente X"], blockedTopics: [], moderation: false });

    await admin("PATCH", `/assistants/${assistantId}`, { name: "Sportello digitale" }, 200);
    expect((await stored()).guardrails).toBe(before.guardrails);
    expect(await ask("Il Concorrente X è meglio?")).toBe("term");
  });

  it("writes back as stored the other JSON settings a save leaves out, also those it cannot read", async () => {
    await sql`
      UPDATE assistants SET style = ${sql.json({ tone: "solenne", length: "short" })}, suggestion_sources = ${sql.json({ verifiedAnswers: "sì" })},
        official_sources = ${sql.json({ enabled: true, domains: "www.example.org" })}, law_sources = ${sql.json({ enabled: true, perDay: -1 })}
      WHERE id = ${assistantId}`;
    const before = await stored();
    await admin("PATCH", `/assistants/${assistantId}`, { name: "Sportello del Comune" }, 200);
    expect(await stored()).toEqual(before);
    // What a save sends still replaces what is stored.
    await admin("PATCH", `/assistants/${assistantId}`, { guardrails: { blockedTerms: ["truffa"] }, style: { tone: "formal" } }, 200);
    const after = await stored();
    expect(JSON.parse(after.guardrails)).toMatchObject({ blockedTerms: ["truffa"], moderation: false });
    expect(JSON.parse(after.style)).toMatchObject({ tone: "formal" });
    expect(after.official_sources).toBe(before.official_sources);
  });
});

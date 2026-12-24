import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode, resolveLogin } from "../src/auth/console.js";
import { ROLE_PERMISSIONS, type Role } from "@m-ai-a/protocol";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";
import { loadGuide } from "../src/help/guide.js";
import { mayRead } from "../src/help/pages.js";
const DB = process.env.TEST_DATABASE_URL;
class Writer implements ChatModel { readonly provider = "test"; readonly model = "writer"; calls: ChatRequest[] = []; constructor(readonly id: string, private readonly text: string) {} available() { return true; }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> { this.calls.push(req); yield { type: "text", text: this.text }; yield { type: "usage", inputTokens: 10, outputTokens: 5 }; } }
describe.skipIf(!DB)("review", () => {
  let sql: Sql; let app: ReturnType<typeof createApp>; let s: ReturnType<typeof createServices>; let tenantId: string; let key: string; const tokens: Record<string, string> = {}; const lines: string[] = [];
  const call = async (token: string, method: string, path: string, body?: unknown) => { const r = await app.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null }; };
  const say = (...x: unknown[]) => console.log("REV", ...x.map((v) => (typeof v === "string" ? v : JSON.stringify(v))));
  beforeAll(async () => {
    sql = createSql(DB!, 5); await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"); await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "trace", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", HELP_ANSWERS_PER_DAY_TENANT: "2" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("trace", { write: (l: string) => void lines.push(l) } as never), models }); app = createApp(s);
    tenantId = await createTenant(sql, "Organizzazione"); const k = generateAdminKey(); await insertAdminKey(sql, tenantId, "t", k.hash, k.prefix); key = k.key;
    for (const role of ["owner", "admin", "editor", "analyst", "agent", "viewer"] as Role[]) { const u = await createUser(sql, tenantId, { email: `${role}@example.com`, name: role, role }); tokens[role] = (await redeemLoginCode(sql, await createLoginCode(sql, u!.id), 1, { ip: null, userAgent: null }))!.token; }
    const scoped = await createUser(sql, tenantId, { email: "scoped@example.com", name: "s", role: "agent", widgetScope: ["wgt_none"] }); tokens.scoped = (await redeemLoginCode(sql, await createLoginCode(sql, scoped!.id), 1, { ip: null, userAgent: null }))!.token;
  });
  afterAll(async () => { await sql?.end(); });
  it("roles by the API", async () => {
    const guide = loadGuide(new URL("../../../docs/guide", import.meta.url).pathname); const parts = new Map([...guide.sections.it, ...guide.sections.en].map((x) => [x.id, x])); let leaks = 0, n = 0;
    for (const [who, token] of [...Object.entries(tokens), ["key", key]] as const) {
      const role = (who === "key" ? "owner" : who === "scoped" ? "agent" : who) as Role; const can = (p: never) => ROLE_PERMISSIONS[role].includes(p);
      const topics = (await call(token, "GET", "/help/starters?lang=it&page=settings")).body; say(who, "topics", topics.topics.flatMap((g: { topics: string[] }) => g.topics).length, "starters on settings", topics.questions);
      const qs = ["Registro delle attività", "Impostazioni", "Chiavi API", "come cancello i dati di una persona", "modelli per il garante violazione", "Operatori del fornitore", "come invito", "le conversazioni di ieri", "single sign on"];
      for (const q of qs) { const r = await call(token, "POST", "/help/search", { q, lang: "it", pageId: "settings" }); n++; if (r.status !== 200) { say(who, q, r.status); continue; } for (const p of r.body.parts) if (!mayRead("it", parts.get(p.id)!, { can: can as never })) { leaks++; say("LEAK", who, q, p.id); } }
      await sql`DELETE FROM rate_limits`.catch(() => {});
    }
    say("searches", n, "leaks", leaks); expect(leaks).toBe(0);
  });
  it("limits hold with history; the size of what the caller sends; nothing in the logs", async () => {
    const own = new Writer("mdl_own", "Apri **Widget**.\nPARTS: 1"); s.models.setTenantDeployments(tenantId, [{ model: own, aliases: ["standard"] }]);
    const history = [1, 2, 3].map((i) => ({ question: `zqxstoria ${i} ` + "x".repeat(900), answer: "zqxrisposta " + "y".repeat(7900) })); const st: string[] = [];
    for (let i = 0; i < 23; i++) { const r = await call(tokens.admin!, "POST", "/help/ask", { question: "zqxdomanda vorrei i colori della chat", lang: "it", history }); st.push(`${r.status}${r.body.reason ? `:${r.body.reason}` : ""}`); }
    say("23 with history", st.join(" "), "model calls", own.calls.length, "largest prompt", Math.max(...own.calls.map((c) => c.messages[0]!.content.length + (c.system?.length ?? 0))));
    say("4 turns", (await call(tokens.viewer!, "POST", "/help/ask", { question: "a b", history: [...history, history[0]] })).status, "answer 8001", (await call(tokens.viewer!, "POST", "/help/ask", { question: "a b", history: [{ question: "a", answer: "y".repeat(8001) }] })).status, "bad", (await call(tokens.viewer!, "POST", "/help/ask", { question: "a b", history: [{ question: "", answer: "" }] })).status);
    say("log lines", lines.length, "with the question", lines.filter((l) => /zqx/.test(l)).length); const tables = await sql<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`; const hold: string[] = []; for (const { t } of tables) { const [r] = await sql`SELECT count(*)::int AS n FROM ${sql(t)} x WHERE x::text LIKE '%zqx%'`; if (r!.n) hold.push(t); } say("tables that hold the question", hold);
    expect(lines.filter((l) => /zqx/.test(l))).toEqual([]); expect(hold).toEqual([]);
  });
  it("the notice: accounts of before", async () => {
    const v = s.version; const mk = async (email: string, seen: string | null, last: boolean) => { const u = await createUser(sql, tenantId, { email, name: null, role: "editor" }); await sql`UPDATE console_users SET notes_seen_version = ${seen}, last_login_at = ${last ? sql`now()` : null} WHERE id = ${u!.id}`; return u!.id; };
    for (const [n, seen, last] of [["used it on 1.0.57", "1.0.57", true], ["used it, never closed a notice", null, true], ["invited on 1.0.57, never signed in", null, false]] as const) { const id = await mk(`${n.replace(/\W/g, "")}@example.com`, seen, last); const t = (await redeemLoginCode(sql, await createLoginCode(sql, id), 1, { ip: null, userAgent: null }))!.token; const r = await call(t, "GET", "/me/whats-new"); say(n, "→ version", v, "unseen", r.body.unseen.map((x: { version: string }) => x.version), "current", r.body.current?.version ?? null); }
    void resolveLogin;
  });
});

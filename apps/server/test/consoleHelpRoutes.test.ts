/**
 * The console's help routes (1.0.55) on a database: every role may ask and search the user guide; the written answer
 * comes only from the organisation's own model connection, within the organisation's written answers per day; the
 * question is never stored (the audit log and its webhook keep who asked and when); the notes of the version installed
 * show once per person (or admin key) and version, on any device. Needs TEST_DATABASE_URL.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, notesAtSignIn, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

class Writer implements ChatModel {
  readonly provider = "test";
  readonly model = "writer";
  calls: ChatRequest[] = [];
  constructor(
    readonly id: string,
    private readonly text: string,
  ) {}
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls.push(req);
    yield { type: "text", text: this.text };
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

describe.skipIf(!DB)("console help (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  const tokens: Record<string, string> = {};
  const server = new Writer("server", "the server's answer [1]");
  let version: string;

  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const dir = mkdtempSync(join(tmpdir(), "guide-"));
    mkdirSync(join(dir, "it"));
    mkdirSync(join(dir, "en"));
    writeFileSync(join(dir, "it", "guida.md"), "# Guida\n\n## Base di conoscenza\n\n### Aggiungere un sito web\n\nPremi **Aggiungi fonte** e scegli **Sito web**.\n\n### Ruoli\n\nUn sito web lo aggiunge chi ha il ruolo Redattore.\n");
    writeFileSync(join(dir, "en", "guide.md"), "# Guide\n\n## Knowledge\n\n### Add a website\n\nPress **Add source** and pick **Website**.\n");
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", GUIDE_DIR: dir, HELP_ANSWERS_PER_DAY_TENANT: "2" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(server, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    version = s.version;
    // The running version's notes and an older one's, as the release writes them.
    writeFileSync(
      join(dir, "it", "novita.md"),
      `# Novità per i clienti\n\n## ${version}\n\n### Prima di aggiornare\n\n- **Backup.** Prima.\n\n### Novità\n\n- **Aiuto nella console.** Domande sulla console.\n\n## 0.9.1\n\n### Correzioni\n\n- **Vecchia.** Corretta.\n`,
    );
    app = createApp(s);
    tenantId = await createTenant(sql, "Organizzazione");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    for (const role of ["agent", "viewer", "admin"] as const) {
      const user = await createUser(sql, tenantId, { email: `${role}@example.com`, name: role, role });
      tokens[role] = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    }
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("lets every role search the guide, in the console's language", async () => {
    const it1 = await call(tokens.agent!, "POST", "/help/search", { q: "aggiungere sito web", lang: "it" });
    expect(it1.status).toBe(200);
    expect(it1.body.parts[0]).toMatchObject({ id: "it/guida#aggiungere-un-sito-web", guide: "Guida", path: ["Base di conoscenza", "Aggiungere un sito web"] });
    // The other part only has the words in it: a model gets it, nobody is offered it.
    expect(it1.body.parts).toHaveLength(1);
    const zh = await call(tokens.viewer!, "POST", "/help/search", { q: "add website", lang: "zh" });
    expect(zh.body.parts[0].id).toBe("en/guide#add-a-website");
    // Words in common are not an answer: what the search is not sure of is not given.
    expect((await call(tokens.agent!, "POST", "/help/search", { q: "Chi ha cancellato la fonte del sito?", lang: "it" })).body.parts).toEqual([]);
    expect((await call(tokens.viewer!, "POST", "/help/search", { q: "" })).status).toBe(400);
    // The question goes only in the body: no address holds it.
    expect((await call(tokens.viewer!, "GET", "/help/search?q=aggiungere")).status).toBe(404);
  });

  it("offers questions for the page open to every role, in the console's language", async () => {
    const r = await call(tokens.agent!, "GET", "/help/starters?lang=it&page=inbox");
    expect(r.status).toBe(200);
    expect(r.body.questions).toHaveLength(3);
    expect(r.body.questions[0]).toBe("Come rispondo a una richiesta?");
    expect((await call(tokens.viewer!, "GET", "/help/starters?lang=it&page=inbox")).body.questions[0]).toBe("Perché non posso rispondere?");
    expect((await call(tokens.viewer!, "GET", "/help/starters")).body.questions).toEqual(["What can I ask you?"]);
  });

  it("answers from the guide only with the organisation's own connection, never the server's", async () => {
    const before = await call(tokens.viewer!, "POST", "/help/ask", { question: "Come aggiungo un sito web?", lang: "it", page: "Base di conoscenza" });
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ answer: null, reason: "no_model", found: "near", sources: [], starters: [], other: null });
    expect(before.body.more[0].id).toBe("it/guida#aggiungere-un-sito-web");
    expect(server.calls).toHaveLength(0);

    const own = new Writer("mdl_own", "Premi **Aggiungi fonte** [1].");
    s.models.setTenantDeployments(tenantId, [{ model: own, aliases: ["standard"] }]);
    const r = await call(tokens.agent!, "POST", "/help/ask", { question: "Come aggiungo un sito web?", lang: "it" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ answer: "Premi **Aggiungi fonte**.", reason: null, found: "answer", pages: [] });
    expect(r.body.more.map((p: { id: string }) => p.id)).toEqual(["it/guida#ruoli"]);
    expect(r.body.sources.map((p: { id: string }) => p.id)).toEqual(["it/guida#aggiungere-un-sito-web"]);
    expect(own.calls).toHaveLength(1);
    expect(server.calls).toHaveLength(0);
    // Nothing in the guide fits: no call at all.
    expect((await call(adminKey, "POST", "/help/ask", { question: "zzzz qqqq", lang: "it" })).body).toEqual({ answer: null, reason: "no_match", found: "nothing", sources: [], more: [], pages: [], other: null, starters: ["Che cosa posso chiederti?"] });
    expect(own.calls).toHaveLength(1);
    s.models.setTenantDeployments(tenantId, []);
  });

  it("never stores the question: the audit log and its webhook keep only who asked and when", async () => {
    expect((await call(adminKey, "POST", "/webhooks", { url: "https://hooks.example.com/audit", events: ["audit.recorded"] })).status).toBe(201);
    // Staff may type a citizen's details into a question (a sample name and tax code).
    const question = "Come aggiungo un sito web? Il cittadino Mario Rossi, CF RSSMRA80A01H501U, chiede";
    expect((await call(tokens.viewer!, "POST", "/help/search", { q: question, lang: "it", page: "Base di conoscenza" })).status).toBe(200);
    expect((await call(tokens.viewer!, "POST", "/help/ask", { question, lang: "it", page: "Base di conoscenza" })).status).toBe(200);
    expect((await call(tokens.viewer!, "POST", "/me/whats-new/seen", { version })).status).toBe(204);
    const rows = await sql<{ action: string; actor_type: string; changes: unknown; target_type: string }[]>`
      SELECT action, actor_type, changes, target_type FROM audit_log WHERE tenant_id = ${tenantId} ORDER BY at, id`;
    // Every question asked so far, this one last: who and when, never what.
    const asked = rows.filter((r) => r.action === "help.asked");
    expect(asked.length).toBeGreaterThan(1);
    for (const r of asked) expect(r).toEqual({ action: "help.asked", actor_type: expect.any(String), changes: null, target_type: "help" });
    expect(asked.at(-1)!.actor_type).toBe("user");
    // Marking the notice as seen changes only the console's display: no entry.
    // Marking the notice as seen and searching the guide are not recorded either.
    expect(rows.map((r) => r.action).filter((a) => a.startsWith("seen") || a.startsWith("whats-new") || a.startsWith("search"))).toEqual([]);
    const jobs = await sql<{ payload: { event: string; body: string } }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook' ORDER BY created_at`;
    expect(jobs.map((j) => JSON.parse(j.payload.body).data.action)).toContain("help.asked");
    const stored = JSON.stringify(await sql`SELECT * FROM audit_log`) + JSON.stringify(jobs);
    for (const piece of ["Mario Rossi", "RSSMRA80A01H501U", "chiede"]) expect(stored).not.toContain(piece);
  });

  it("caps the organisation's written answers per day; questions the guide has nothing on do not count", async () => {
    // HELP_ANSWERS_PER_DAY_TENANT is 2 here.
    const org = async (name: string, modelId: string) => {
      const id = await createTenant(sql, name);
      const k = generateAdminKey();
      await insertAdminKey(sql, id, "test", k.hash, k.prefix);
      const own = new Writer(modelId, "Premi **Aggiungi fonte** [1].");
      s.models.setTenantDeployments(id, [{ model: own, aliases: ["standard"] }]);
      const ask = (question = "Come aggiungo un sito web?") => call(k.key, "POST", "/help/ask", { question, lang: "it" });
      return { id, own, ask };
    };
    const a = await org("Organizzazione A", "mdl_cap_a");
    const b = await org("Organizzazione B", "mdl_cap_b");
    expect((await a.ask("zzzz qqqq")).body.reason).toBe("no_match");
    expect((await a.ask()).body.answer).toBe("Premi **Aggiungi fonte**.");
    expect((await a.ask()).body.answer).toBe("Premi **Aggiungi fonte**.");
    const past = await a.ask();
    expect(past.status).toBe(200);
    expect(past.body).toMatchObject({ answer: null, reason: "limit", sources: [] });
    expect(past.body.more[0].id).toBe("it/guida#aggiungere-un-sito-web");
    expect(a.own.calls).toHaveLength(2);
    // Another organisation keeps its own.
    expect((await b.ask()).body.answer).toBe("Premi **Aggiungi fonte**.");
    expect(b.own.calls).toHaveLength(1);
    s.models.setTenantDeployments(a.id, []);
    s.models.setTenantDeployments(b.id, []);
  });

  it("takes no more than twenty questions a minute from one person, and no more than three turns before one", async () => {
    const turn = { question: "Come aggiungo un sito web?", answer: "Premi **Aggiungi fonte**." };
    const user = await createUser(sql, tenantId, { email: "many@example.com", name: "many", role: "viewer" });
    const token = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    const ask = (turns: number) => call(token, "POST", "/help/ask", { question: "e poi?", lang: "it", history: Array(turns).fill(turn) });
    expect((await ask(4)).status).toBe(400);
    for (let i = 0; i < 20; i++) expect((await ask(3)).status).toBe(200);
    expect((await ask(0)).status).toBe(429);
    // Everybody else goes on.
    expect((await call(tokens.viewer!, "POST", "/help/ask", { question: "e poi?", lang: "it" })).status).toBe(200);
  });

  it("has no news for a new account: what changed is told to who was there before", async () => {
    for (const token of [tokens.admin!, tokens.agent!, adminKey]) {
      const r = await call(token, "GET", "/me/whats-new");
      expect(r.body.unseen).toEqual([]);
      // The notes are there to open.
      expect(r.body.current.version).toBe(version);
    }
    // Invited on an older version and signing in for the first time on this one; then again, on a later one.
    const invited = (await createUser(sql, tenantId, { email: "new@example.com", name: null, role: "editor" }))!;
    const signIn = async () => (await sql<{ v: string }[]>`UPDATE console_users SET last_login_at = now(), notes_seen_version = ${notesAtSignIn(sql)} WHERE id = ${invited.id} RETURNING notes_seen_version AS v`)[0]!.v;
    await sql`UPDATE console_users SET notes_seen_version = '0.9.0' WHERE id = ${invited.id}`;
    expect(await signIn()).toBe(version);
    await sql`UPDATE console_users SET notes_seen_version = '0.9.0' WHERE id = ${invited.id}`;
    expect(await signIn()).toBe("0.9.0");
  });

  it("shows the notes of the version installed once per person, on any device", async () => {
    // Accounts and keys from before the notes were kept.
    await sql`UPDATE console_users SET notes_seen_version = NULL`;
    await sql`UPDATE admin_keys SET notes_seen_version = NULL`;
    const first = await call(tokens.admin!, "GET", "/me/whats-new");
    expect(first.status).toBe(200);
    expect(first.body.version).toBe(version);
    // What to do before upgrading is left out: it is installed already.
    expect(first.body.current).toEqual({ version, sections: [{ heading: "Novità", items: ["**Aiuto nella console.** Domande sulla console."] }] });
    expect(first.body.unseen).toEqual([first.body.current]);
    // Only the running version can be marked.
    const wrong = await call(tokens.admin!, "POST", "/me/whats-new/seen", { version: "0.9.1" });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(wrong.body)).toContain("not_running");
    expect((await call(tokens.admin!, "POST", "/me/whats-new/seen", { version })).status).toBe(204);
    expect((await call(tokens.admin!, "GET", "/me/whats-new")).body).toMatchObject({ unseen: [], current: { version } });
    // Another person still has it; an admin key has its own.
    expect((await call(tokens.agent!, "GET", "/me/whats-new")).body.unseen).toHaveLength(1);
    expect((await call(adminKey, "GET", "/me/whats-new")).body.unseen).toHaveLength(1);
    expect((await call(adminKey, "POST", "/me/whats-new/seen", { version })).status).toBe(204);
    expect((await call(adminKey, "GET", "/me/whats-new")).body.unseen).toEqual([]);
    // Seen since an older version: the versions in between come too.
    await sql`UPDATE console_users SET notes_seen_version = '0.9.0' WHERE tenant_id = ${tenantId} AND email = 'agent@example.com'`;
    expect((await call(tokens.agent!, "GET", "/me/whats-new")).body.unseen.map((v: { version: string }) => v.version)).toEqual([version, "0.9.1"]);
    // A newer version stored by a newer server (two versions side by side during an upgrade) is kept.
    await sql`UPDATE console_users SET notes_seen_version = '99.0.0' WHERE tenant_id = ${tenantId} AND email = 'agent@example.com'`;
    expect((await call(tokens.agent!, "POST", "/me/whats-new/seen", { version })).status).toBe(204);
    expect((await sql<{ v: string }[]>`SELECT notes_seen_version AS v FROM console_users WHERE tenant_id = ${tenantId} AND email = 'agent@example.com'`)[0]!.v).toBe("99.0.0");
    expect((await call(tokens.agent!, "GET", "/me/whats-new")).body.unseen).toEqual([]);
  });
});

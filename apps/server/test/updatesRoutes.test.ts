/**
 * Updates of the installation (1.0.55) on a database: the check is stored once a day for the whole installation;
 * owners and admins see a newer version with its notes and the installation's command; other roles do not, nor the
 * organisations of a shared installation, nor anyone when the check is off. Needs TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { createLogger } from "../src/lib/log.js";
import { createServices } from "../src/services.js";
import { readUpdateCheck, refreshUpdateCheck } from "../src/updates/releases.js";

const DB = process.env.TEST_DATABASE_URL;
const BASE = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" };

describe.skipIf(!DB)("updates of the installation (postgres)", () => {
  let sql: Sql;
  let version: string;
  let next: string;
  const tokens: Record<string, string> = {};
  const appWith = (env: Record<string, string>) => createApp(createServices(loadConfig({ ...BASE, ...env }), { sql, log: createLogger("silent") }));
  const get = async (app: ReturnType<typeof createApp>, token: string) => {
    const r = await app.request("/v1/admin/settings/updates", { headers: { authorization: `Bearer ${token}` } });
    return { status: r.status, body: await r.json() };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    version = createServices(loadConfig(BASE), { sql, log: createLogger("silent") }).version;
    const [a, b, c] = version.split(".").map(Number);
    next = `${a}.${b}.${c! + 1}`;
    const tenantId = await createTenant(sql, "Organizzazione");
    for (const role of ["owner", "admin", "editor", "agent", "viewer"] as const) {
      const user = await createUser(sql, tenantId, { email: `${role}@example.com`, name: role, role });
      tokens[role] = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    }
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("asks once a day for the whole installation, and again after an upgrade", async () => {
    let asked = 0;
    const f = (async (url: string | URL | Request) => {
      asked++;
      return String(url).endsWith("/latest")
        ? Response.json({ tag_name: `v${next}` })
        : new Response(`## ${next}\n\n### Prima di aggiornare\n\n- **Copia.** Prima.\n\n### Novità\n\n- **Nuova.** Cosa.\n\n## ${version}\n\n### Novità\n\n- **Questa.** Già.\n`);
    }) as typeof fetch;
    const o = { url: "https://releases.example.com/latest", notesUrl: "https://files.example.com/{tag}/novita.md", version, fetch: f, now: new Date("2026-12-22T03:00:00Z") };
    const first = await refreshUpdateCheck(sql, o);
    expect(first.latest).toBe(next);
    expect(asked).toBe(2);
    // The same day, from any instance: the stored answer.
    expect(await refreshUpdateCheck(sql, { ...o, now: new Date("2026-12-22T20:00:00Z") })).toEqual(first);
    expect(asked).toBe(2);
    expect(await readUpdateCheck(sql)).toEqual(first);
    // Another version (after an upgrade) asks again; and so does the next day.
    await refreshUpdateCheck(sql, { ...o, version: next });
    expect(asked).toBe(3);
    await refreshUpdateCheck(sql, o);
    expect(asked).toBe(5);
  });

  it("shows owners and admins the newer version, its notes and this installation's command", async () => {
    const app = appWith({ UPDATE_COMMAND: "'sudo /opt/m-ai-a/upgrade.sh {version}'" });
    for (const role of ["owner", "admin"]) {
      const r = await get(app, tokens[role]!);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ version, checking: true, shared: false, available: { version: next, command: `sudo /opt/m-ai-a/upgrade.sh ${next}` } });
      expect(r.body.available.notes).toEqual([{ version: next, sections: [{ heading: "Prima di aggiornare", items: ["**Copia.** Prima."] }, { heading: "Novità", items: ["**Nuova.** Cosa."] }] }]);
    }
    for (const role of ["editor", "agent", "viewer"]) expect((await get(app, tokens[role]!)).status).toBe(403);
    // No command set: none is guessed.
    expect((await get(appWith({}), tokens.owner!)).body.available.command).toBeNull();
  });

  it("tells nobody when the check is off", async () => {
    const r = await get(appWith({ UPDATE_CHECK: "false" }), tokens.owner!);
    expect(r.body).toMatchObject({ checking: false, checkedAt: null, available: null });
  });

  it("does not tell the organisations of a shared installation: its operator updates it", async () => {
    await createTenant(sql, "Seconda organizzazione");
    const r = await get(appWith({}), tokens.admin!);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ shared: true, available: null });
  });
});

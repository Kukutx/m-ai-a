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
import { availableUpdate, readUpdateCheck, refreshUpdateCheck } from "../src/updates/releases.js";

const DB = process.env.TEST_DATABASE_URL;
const BASE = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" };

describe.skipIf(!DB)("updates of the installation (postgres)", () => {
  let sql: Sql;
  let version: string;
  let next: string;
  const tokens: Record<string, string> = {};
  // The check is off unless the server turns it on (UPDATE_CHECK): on here, as an installation that wants it.
  const appWith = (env: Record<string, string>) => createApp(createServices(loadConfig({ ...BASE, UPDATE_CHECK: "true", ...env }), { sql, log: createLogger("silent") }));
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

  it("keeps the last answer when a check fails, and asks again within the hour for notes it could not read", async () => {
    const t0 = Date.parse("2027-01-10T03:00:00Z");
    const at = (minutes: number) => new Date(t0 + minutes * 60_000);
    let notesUp = false;
    let asked: string[] = [];
    const f = (async (url: string | URL | Request) => {
      asked.push(String(url));
      if (String(url).endsWith("/latest")) return Response.json({ tag_name: `v${next}`, html_url: "https://releases.example.com/v" });
      return notesUp ? new Response(`## ${next}\n\n### Novità\n\n- **Ora.** Lette.\n`) : new Response("", { status: 503 });
    }) as typeof fetch;
    const o = { url: "https://releases.example.com/latest", notesUrl: "https://files.example.com/{tag}/novita.md", version, fetch: f };
    const first = await refreshUpdateCheck(sql, { ...o, now: at(0) });
    expect(first).toMatchObject({ latest: next, notes: [], notesFailed: true, releaseUrl: "https://releases.example.com/v" });
    expect(availableUpdate(first, version)).toMatchObject({ notesMissing: true, releaseUrl: "https://releases.example.com/v" });
    asked = [];
    await refreshUpdateCheck(sql, { ...o, now: at(30) });
    expect(asked).toEqual([]);
    notesUp = true;
    const later = await refreshUpdateCheck(sql, { ...o, now: at(61) });
    expect(asked).toEqual([`https://files.example.com/v${next}/novita.md`]);
    expect(later).toMatchObject({ notesFailed: false, notes: [{ version: next, sections: [{ heading: "Novità", items: ["**Ora.** Lette."] }] }] });
    // The next day the release host does not answer: the notice stays, and why is said once.
    const infos: string[] = [];
    const down = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    const kept = await refreshUpdateCheck(sql, { ...o, fetch: down, now: at(25 * 60) }, { debug() {}, info: (m: string) => void infos.push(m) } as never);
    expect(kept).toMatchObject({ latest: next, notes: later.notes, failedAt: at(25 * 60).toISOString(), checkedAt: at(25 * 60).toISOString() });
    expect(infos).toHaveLength(1);
    expect(availableUpdate(await readUpdateCheck(sql), version)?.version).toBe(next);
    expect((await get(appWith({}), tokens.owner!)).body.available.version).toBe(next);
  });

  it("tells nobody when the check is off, as it is by default", async () => {
    const r = await get(appWith({ UPDATE_CHECK: "false" }), tokens.owner!);
    expect(r.body).toMatchObject({ checking: false, checkedAt: null, available: null });
    const byDefault = createApp(createServices(loadConfig(BASE), { sql, log: createLogger("silent") }));
    expect((await get(byDefault, tokens.owner!)).body).toMatchObject({ checking: false, available: null });
  });

  it("follows PLATFORM_API, and the platform token only while that is unset", async () => {
    const TOKEN = { PLATFORM_ADMIN_TOKEN: "platform-token-0123456789abcdefghijklmnop" };
    const settings: [string, Record<string, string>, boolean][] = [
      ["on, no token", { PLATFORM_API: "on" }, false],
      ["off, a token", { PLATFORM_API: "off", ...TOKEN }, true],
      ["unset, a token", TOKEN, false],
      ["unset, no token", {}, true],
    ];
    for (const [what, env, may] of settings) {
      const app = appWith(env);
      const { body } = await get(app, tokens.owner!);
      expect([what, body.shared, body.night.editable]).toEqual([what, !may, may]);
      const r = await app.request("/v1/admin/settings/updates", { method: "PATCH", headers: { authorization: `Bearer ${tokens.owner!}`, "content-type": "application/json" }, body: JSON.stringify({ from: "02:15" }) });
      expect([what, r.status, (await r.json()).error?.details?.reason]).toEqual(may ? [what, 200, undefined] : [what, 403, "platform_operator"]);
    }
  });

  it("does not tell the organisations of a shared installation: its operator updates it", async () => {
    await createTenant(sql, "Seconda organizzazione");
    const r = await get(appWith({}), tokens.admin!);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ shared: true, available: null });
  });
});

/**
 * «Aggiorna automaticamente di notte» (1.0.55): off by default; the window read on its time zone's clock (also across
 * midnight); the host is told to update only to a newer version found by the check, once per version, never on a
 * shared installation; the outcome reaches owners and admins by e-mail, with versions and nothing of a log. The
 * database part (routes, the host's commands) needs TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { createLogger } from "../src/lib/log.js";
import type { Mailer, MailMessage } from "../src/lib/mail.js";
import { createServices } from "../src/services.js";
import { claimNightRun, inWindow, nightCommand, nightDue, nightMail, nightSetting, type NightSetting } from "../src/updates/night.js";
import type { UpdateCheck } from "../src/updates/releases.js";

const at = (iso: string) => new Date(iso);
const ON: NightSetting = { enabled: true, from: "02:00", to: "05:00", timeZone: "Europe/Rome" };
const check = (latest: string | null, from = "1.0.55"): UpdateCheck => ({ checkedAt: "2026-12-22T00:00:00.000Z", latest, notes: [], from });
const due = (over: Partial<Parameters<typeof nightDue>[0]> = {}) =>
  nightDue({ setting: ON, shared: false, checking: true, check: check("1.0.56"), version: "1.0.55", lastRun: null, now: at("2026-12-22T02:30:00Z"), ...over });

describe("the nightly update's window and decision", () => {
  it("is off until someone turns it on, whatever is stored", () => {
    expect(nightSetting(undefined)).toEqual({ enabled: false, from: "02:00", to: "05:00", timeZone: null });
    expect(nightSetting({ enabled: "yes", from: "25:00", to: "x", timeZone: "Mars/Olympus" })).toEqual({ enabled: false, from: "02:00", to: "05:00", timeZone: null });
    expect(due({ setting: { ...ON, enabled: false } })).toEqual({ due: false, reason: "off" });
  });

  it("reads the window on its time zone's clock, start included and end not, also across midnight", () => {
    // 02:30 UTC is 03:30 in Rome in winter.
    expect(inWindow(at("2026-12-22T02:30:00Z"), ON)).toBe(true);
    expect(inWindow(at("2026-12-22T00:59:00Z"), ON)).toBe(false);
    expect(inWindow(at("2026-12-22T01:00:00Z"), ON)).toBe(true);
    expect(inWindow(at("2026-12-22T04:00:00Z"), ON)).toBe(false);
    // Summer time: 02:00 in Rome is 00:00 UTC.
    expect(inWindow(at("2026-07-01T00:00:00Z"), ON)).toBe(true);
    expect(inWindow(at("2026-07-01T03:00:00Z"), ON)).toBe(false);
    const late = { from: "23:00", to: "01:00", timeZone: "UTC" };
    expect(inWindow(at("2026-12-22T23:30:00Z"), late)).toBe(true);
    expect(inWindow(at("2026-12-22T00:30:00Z"), late)).toBe(true);
    expect(inWindow(at("2026-12-22T01:00:00Z"), late)).toBe(false);
    expect(inWindow(at("2026-12-22T12:00:00Z"), late)).toBe(false);
  });

  it("updates only to a newer version found by this version's check, once, and never on a shared installation", () => {
    expect(due()).toEqual({ due: true, version: "1.0.56" });
    expect(due({ now: at("2026-12-22T12:00:00Z") })).toEqual({ due: false, reason: "outside_window" });
    expect(due({ shared: true })).toEqual({ due: false, reason: "shared" });
    expect(due({ checking: false })).toEqual({ due: false, reason: "check_off" });
    expect(due({ check: check("1.0.55") })).toEqual({ due: false, reason: "no_update" });
    expect(due({ check: check("1.0.54") })).toEqual({ due: false, reason: "no_update" });
    // A check made by another version (before the last update) says nothing about this one.
    expect(due({ check: check("1.0.56", "1.0.54") })).toEqual({ due: false, reason: "no_update" });
    expect(due({ check: null })).toEqual({ due: false, reason: "no_update" });
    const tried = { version: "1.0.56", from: "1.0.55", startedAt: "2026-12-22T01:00:00.000Z", finishedAt: "2026-12-22T01:05:00.000Z", outcome: "failed" as const, step: "update" as const };
    expect(due({ lastRun: tried })).toEqual({ due: false, reason: "already_tried" });
    // An older run says nothing about a newer version.
    expect(due({ lastRun: { ...tried, version: "1.0.55", from: "1.0.54" } })).toEqual({ due: true, version: "1.0.56" });
  });

  it("e-mails versions and the step that failed, in the installation's language", () => {
    const run = { version: "1.0.56", from: "1.0.55", startedAt: "2026-12-22T01:00:00.000Z", finishedAt: "2026-12-22T01:05:00.000Z", outcome: "ok" as const, step: null };
    const ok = nightMail({ organisation: "Ente", run, running: "1.0.56" }, "it");
    expect(ok.subject).toBe("Ente: assistente aggiornato alla versione 1.0.56");
    expect(ok.text).toContain("dalla versione 1.0.55 alla 1.0.56");
    const backup = nightMail({ organisation: "Ente", run: { ...run, outcome: "failed", step: "backup" }, running: "1.0.55" }, "en");
    expect(backup.text).toContain("the database backup failed, so the update did not start");
    expect(backup.text).toContain("now runs version 1.0.55");
    const update = nightMail({ organisation: "Ente", run: { ...run, outcome: "failed", step: "update" }, running: "1.0.55" }, "zh");
    expect(update.subject).toBe("Ente：夜间自动更新未成功");
    expect(update.text).toContain("upgrade.sh");
  });
});

const DB = process.env.TEST_DATABASE_URL;
const BASE = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" };

describe.skipIf(!DB)("the nightly update (postgres)", () => {
  let sql: Sql;
  let version: string;
  let next: string;
  let app: ReturnType<typeof createApp>;
  const tokens: Record<string, string> = {};
  const call = async (method: string, token: string, body?: unknown) => {
    const r = await app.request("/v1/admin/settings/updates", {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };
  const sent: MailMessage[] = [];
  const mailer: Mailer = { configured: true, send: async (m) => void sent.push(m) };
  const printed: string[] = [];
  const host = (args: string[], o: { now?: string; running?: string; shared?: boolean } = {}) =>
    nightCommand(args, {
      sql,
      version: o.running ?? version,
      checking: true,
      platformApi: o.shared ?? false,
      mailer,
      log: createLogger("silent"),
      print: (l) => printed.push(l),
      now: o.now ? at(o.now) : undefined,
    });
  const storeCheck = (latest: string) =>
    sql`INSERT INTO instance_settings (key, value) VALUES ('update-check', ${sql.json({ checkedAt: new Date().toISOString(), latest, notes: [], from: version } as never)})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const s = createServices(loadConfig(BASE), { sql, log: createLogger("silent") });
    version = s.version;
    const [a, b, c] = version.split(".").map(Number);
    next = `${a}.${b}.${c! + 1}`;
    app = createApp(s);
    const tenantId = await createTenant(sql, "Organizzazione");
    for (const role of ["owner", "admin", "editor", "viewer"] as const) {
      const user = await createUser(sql, tenantId, { email: `${role}@example.com`, name: role, role });
      tokens[role] = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
    }
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("is off until an owner or admin turns it on with a window and a time zone", async () => {
    const first = await call("GET", tokens.owner!);
    expect(first.body.night).toEqual({ enabled: false, from: "02:00", to: "05:00", timeZone: null, editable: true, lastRun: null, hostAskedAt: null });
    const refused = async (body: unknown, reason: string) => {
      const r = await call("PATCH", tokens.owner!, body);
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).toContain(reason);
    };
    await refused({ enabled: true }, "time_zone_missing");
    await refused({ timeZone: "Mars/Olympus" }, "time_zone_unknown");
    await refused({ from: "03:00", to: "03:00" }, "window_empty");
    expect((await call("PATCH", tokens.owner!, { from: "3:00" })).status).toBe(400);
    for (const role of ["editor", "viewer"]) expect((await call("PATCH", tokens[role]!, { enabled: false })).status).toBe(403);
    const saved = await call("PATCH", tokens.admin!, { enabled: true, from: "01:30", to: "04:00", timeZone: "Europe/Rome" });
    expect(saved.status).toBe(200);
    expect(saved.body.night).toMatchObject({ enabled: true, from: "01:30", to: "04:00", timeZone: "Europe/Rome", editable: true });
    // Fields left out stay.
    expect((await call("PATCH", tokens.owner!, { to: "05:00" })).body.night).toMatchObject({ enabled: true, from: "01:30", to: "05:00" });
  });

  it("tells the host to update in the window to the version found, once, and records when it asks", async () => {
    // 01:00 UTC is 02:00 in Rome in winter: in the window.
    const night = "2026-12-22T01:00:00Z";
    expect(await host(["due", "--now", night])).toBe(3);
    expect(printed.at(-1)).toBe("not due: no_update");
    expect((await call("GET", tokens.owner!)).body.night.hostAskedAt).not.toBeNull();
    await storeCheck(next);
    expect(await host(["due", "--now", "2026-12-22T12:00:00Z"])).toBe(3);
    expect(printed.at(-1)).toBe("not due: outside_window");
    // A dry run asks without claiming: asked again, it is still due.
    expect(await host(["due", "--now", night])).toBe(0);
    expect(printed.at(-1)).toBe(`version=${next}`);
    expect(await host(["due", "--claim", "--now", night])).toBe(0);
    expect(printed.at(-1)).toBe(`version=${next}`);
    // A second run, or a second host, does not start it again.
    expect(await host(["due", "--claim", "--now", night])).toBe(3);
    expect(printed.at(-1)).toBe("not due: already_tried");
    expect((await call("GET", tokens.owner!)).body.night.lastRun).toMatchObject({ version: next, from: version, outcome: "running", finishedAt: null });
  });

  it("records the outcome and e-mails it to owners and admins only, without anything of a log", async () => {
    // «ok» from a server that still runs the old version is a failed update.
    expect(await host(["report", "--outcome", "ok"])).toBe(0);
    const run = (await call("GET", tokens.owner!)).body.night.lastRun;
    expect(run).toMatchObject({ version: next, outcome: "failed", step: "update" });
    expect(sent.map((m) => m.to).sort()).toEqual(["admin@example.com", "owner@example.com"]);
    expect(sent[0]!.text).toContain(next);
    // Reported once: nothing waits for an outcome any more.
    expect(await host(["report", "--outcome", "ok"])).toBe(1);
    // The failed version is not tried again by itself.
    expect(await host(["due", "--claim", "--now", "2026-12-23T01:00:00Z"])).toBe(3);
    expect(printed.at(-1)).toBe("not due: already_tried");
  });

  it("lets one of two runs asking at once start", async () => {
    const both = await Promise.all([claimNightRun(sql, "9.9.9", version, at("2026-12-23T01:00:00Z")), claimNightRun(sql, "9.9.9", version, at("2026-12-23T01:00:00Z"))]);
    expect(both.sort()).toEqual([false, true]);
    expect(await claimNightRun(sql, "9.9.9", version, at("2026-12-23T01:15:00Z"))).toBe(false);
    await sql`DELETE FROM instance_settings WHERE key = 'night-update-run' AND value->>'version' = '9.9.9'`;
    await sql`INSERT INTO instance_settings (key, value) VALUES ('night-update-run', ${sql.json({ version: next, from: version, startedAt: "2026-12-22T01:00:00.000Z", finishedAt: "2026-12-22T01:05:00.000Z", outcome: "failed", step: "update" } as never)})`;
  });

  it("reports a success from the new version", async () => {
    sent.length = 0;
    const newer = next.replace(/\d+$/, (n) => String(Number(n) + 1));
    await storeCheck(newer);
    expect(await host(["due", "--claim", "--now", "2026-12-23T01:00:00Z"])).toBe(0);
    expect(await host(["report", "--outcome", "ok"], { running: newer })).toBe(0);
    expect((await call("GET", tokens.owner!)).body.night.lastRun).toMatchObject({ version: newer, from: version, outcome: "ok", step: null });
    expect(sent).toHaveLength(2);
    expect(await host(["report", "--outcome", "maybe"])).toBe(2);
    expect(await host(["due", "--when", "now"])).toBe(2);
  });

  it("is the operator's on a shared installation", async () => {
    await createTenant(sql, "Seconda organizzazione");
    expect(await host(["due", "--now", "2026-12-24T01:00:00Z"])).toBe(3);
    expect(printed.at(-1)).toBe("not due: shared");
    const r = await call("PATCH", tokens.owner!, { enabled: false });
    expect(r.status).toBe(403);
    expect(r.body.error.details).toMatchObject({ reason: "shared_installation" });
    expect((await call("GET", tokens.owner!)).body.night.editable).toBe(false);
  });
});

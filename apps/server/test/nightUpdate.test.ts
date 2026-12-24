/**
 * «Aggiorna automaticamente di notte» (1.0.55): off by default, and only when the host allows it (NIGHT_UPDATE); the
 * window read on its time zone's clock (also across midnight; an empty one never); the host is told to update only to a
 * newer version found by the check, published some days ago, whose notes ask nothing of a person, once per version
 * (again after an interrupted run), never on a shared installation; the outcome reaches owners and admins by e-mail,
 * with versions and nothing of a log. The database part (routes, the host's commands) needs TEST_DATABASE_URL.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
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
import { claimNightRun, closeNightRunInterrupted, inWindow, readNightRun, nightCommand, nightDue, nightMail, nightSetting, nightWaiting, type NightSetting } from "../src/updates/night.js";
import type { UpdateCheck } from "../src/updates/releases.js";

const at = (iso: string) => new Date(iso);
const ON: NightSetting = { enabled: true, from: "02:00", to: "05:00", timeZone: "Europe/Rome" };
const NEWS = (version: string) => ({ version, sections: [{ heading: "Novità", items: ["Una novità."] }] });
const check = (latest: string | null, from = "1.0.55", over: Partial<UpdateCheck> = {}): UpdateCheck => ({
  checkedAt: "2026-12-22T00:00:00.000Z",
  latest,
  notes: latest ? [NEWS(latest)] : [],
  from,
  publishedAt: "2026-12-15T10:00:00.000Z",
  ...over,
});
const due = (over: Partial<Parameters<typeof nightDue>[0]> = {}) =>
  nightDue({ allowed: true, minAgeDays: 2, setting: ON, shared: false, checking: true, check: check("1.0.56"), version: "1.0.55", lastRun: null, now: at("2026-12-22T02:30:00Z"), ...over });

describe("the nightly update's window and decision", () => {
  it("is off until someone turns it on, whatever is stored", () => {
    expect(nightSetting(undefined)).toEqual({ enabled: false, from: "02:00", to: "05:00", timeZone: null });
    expect(nightSetting({ enabled: "yes", from: "25:00", to: "x", timeZone: "Mars/Olympus" })).toEqual({ enabled: false, from: "02:00", to: "05:00", timeZone: null });
    expect(due({ setting: { ...ON, enabled: false } })).toEqual({ due: false, reason: "off" });
  });

  it("never runs unless whoever runs the server allows it, whatever an organisation's admin turned on", () => {
    expect(due({ allowed: false })).toEqual({ due: false, reason: "host_off" });
    expect(due({ allowed: false, setting: { ...ON, enabled: false } })).toEqual({ due: false, reason: "host_off" });
  });

  it("waits until a release is some days old, and leaves to a person a version whose notes ask for steps or could not be read", () => {
    // Published 14 hours before: too new for 2 days; at once with 0.
    expect(due({ check: check("1.0.56", "1.0.55", { publishedAt: "2026-12-21T12:30:00.000Z" }) })).toEqual({ due: false, reason: "too_new" });
    expect(due({ minAgeDays: 0, check: check("1.0.56", "1.0.55", { publishedAt: "2026-12-21T12:30:00.000Z" }) })).toEqual({ due: true, version: "1.0.56" });
    // Exactly 2 days.
    expect(due({ check: check("1.0.56", "1.0.55", { publishedAt: "2026-12-20T02:30:00.000Z" }) })).toEqual({ due: true, version: "1.0.56" });
    // Of unknown age: it waits.
    expect(due({ check: check("1.0.56", "1.0.55", { publishedAt: null }) })).toEqual({ due: false, reason: "too_new" });
    expect(due({ check: check("1.0.56", "1.0.55", { publishedAt: "not a time" }) })).toEqual({ due: false, reason: "too_new" });
    const before = { version: "1.0.56", sections: [{ heading: "Prima di aggiornare", items: ["Copiare la chiave."] }] };
    expect(due({ check: check("1.0.57", "1.0.55", { notes: [NEWS("1.0.57"), before] }) })).toEqual({ due: false, reason: "needs_person" });
    expect(due({ check: check("1.0.56", "1.0.55", { notes: [{ ...before, sections: [{ heading: "Prima di aggiornare", items: [] }] }] }) })).toEqual({ due: true, version: "1.0.56" });
    expect(due({ check: check("1.0.56", "1.0.55", { notes: [], notesFailed: true }) })).toEqual({ due: false, reason: "needs_person" });
    expect(due({ check: check("1.0.56", "1.0.55", { notes: [] }) })).toEqual({ due: false, reason: "needs_person" });
  });

  it("says which version waits for its age and until when, and nothing when something else holds it back", () => {
    const young = { publishedAt: "2026-12-21T12:30:00.000Z" };
    const waits = (over: Partial<Parameters<typeof nightDue>[0]> = {}) =>
      nightWaiting({ allowed: true, minAgeDays: 2, setting: ON, shared: false, checking: true, check: check("1.0.56", "1.0.55", young), version: "1.0.55", lastRun: null, now: at("2026-12-22T12:00:00Z"), ...over });
    // Whatever the hour, in the window or not.
    for (const now of ["2026-12-22T12:00:00Z", "2026-12-22T02:30:00Z"]) expect(waits({ now: at(now) })).toEqual({ version: "1.0.56", until: "2026-12-23T12:30:00.000Z" });
    // A newer one takes its place, and its own days count.
    expect(waits({ check: check("1.0.57", "1.0.55", { publishedAt: "2026-12-22T08:00:00.000Z" }) })).toEqual({ version: "1.0.57", until: "2026-12-24T08:00:00.000Z" });
    expect(waits({ check: check("1.0.56", "1.0.55", { publishedAt: null }) })).toEqual({ version: "1.0.56", until: null });
    // Old enough, or not to be installed at night on any day.
    expect(waits({ check: check("1.0.56") })).toBeNull();
    expect(waits({ minAgeDays: 0 })).toBeNull();
    expect(waits({ check: check("1.0.55", "1.0.55", young) })).toBeNull();
    expect(waits({ check: check("1.0.56", "1.0.55", { ...young, notes: [{ version: "1.0.56", sections: [{ heading: "Prima di aggiornare", items: ["Copiare la chiave."] }] }] }) })).toBeNull();
    expect(waits({ check: check("1.0.56", "1.0.55", { ...young, notesFailed: true }) })).toBeNull();
    for (const off of [{ allowed: false }, { setting: { ...ON, enabled: false } }, { shared: true }, { checking: false }, { check: null }]) expect(waits(off)).toBeNull();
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
    // A start equal to its end (a stored value the console refuses) is no window at all, not the whole day.
    const none = { from: "03:00", to: "03:00", timeZone: "UTC" };
    for (const t of ["03:00", "02:59", "12:00", "23:59"]) expect(inWindow(at(`2026-12-22T${t}:00Z`), none)).toBe(false);
    expect(due({ setting: { ...ON, from: "03:30", to: "03:30" } })).toEqual({ due: false, reason: "outside_window" });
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
    // An interrupted run says nothing about the version: it is tried again.
    expect(due({ lastRun: { ...tried, step: "interrupted" } })).toEqual({ due: true, version: "1.0.56" });
    // So is a run still «running» after two hours; one started within them is not.
    const running = { ...tried, finishedAt: null, outcome: "running" as const, step: null };
    expect(due({ lastRun: { ...running, startedAt: "2026-12-22T00:30:00.000Z" } })).toEqual({ due: true, version: "1.0.56" });
    expect(due({ lastRun: { ...running, startedAt: "2026-12-22T01:00:00.000Z" } })).toEqual({ due: false, reason: "already_tried" });
  });

  it("e-mails versions and the step that failed, in the installation's language", () => {
    const run = { version: "1.0.56", from: "1.0.55", startedAt: "2026-12-22T01:00:00.000Z", finishedAt: "2026-12-22T01:05:00.000Z", outcome: "ok" as const, step: null };
    const ok = nightMail({ organisation: "Ente", run, running: "1.0.56" }, "it");
    expect(ok.subject).toBe("Ente: assistente aggiornato alla versione 1.0.56");
    expect(ok.text).toContain("dalla versione 1.0.55 alla 1.0.56");
    const backup = nightMail({ organisation: "Ente", run: { ...run, outcome: "failed", step: "backup" }, running: "1.0.55" }, "en");
    expect(backup.text).toContain("did not start: the database backup failed");
    expect(backup.text).toContain("runs version 1.0.55");
    const update = nightMail({ organisation: "Ente", run: { ...run, outcome: "failed", step: "update" }, running: "1.0.55" }, "zh");
    expect(update.subject).toBe("Ente：夜间自动更新未成功");
    expect(update.text).toContain("upgrade.sh");
    // What the e-mail says follows what the server runs after the update.
    const failedUpdate = { ...run, outcome: "failed" as const, step: "update" as const };
    expect(nightMail({ organisation: "Ente", run: failedUpdate, running: "1.0.55" }, "it").text).toContain("ha di nuovo la versione precedente, la 1.0.55");
    const updated = nightMail({ organisation: "Ente", run: failedUpdate, running: "1.0.56" }, "it");
    expect(updated.subject).toBe("Ente: assistente aggiornato alla versione 1.0.56, un passo non è riuscito");
    expect(updated.text).not.toContain("precedente");
    const other = nightMail({ organisation: "Ente", run: failedUpdate, running: "1.0.54" }, "en");
    expect(other.text).toContain("now runs version 1.0.54");
    expect(other.text).not.toContain("previous");
    const cut = nightMail({ organisation: "Ente", run: { ...run, outcome: "failed", step: "interrupted" }, running: "1.0.55" }, "it");
    expect(cut.subject).toBe("Ente: aggiornamento notturno interrotto");
    expect(cut.text).toContain("riprova questa versione");
  });
});

const DB = process.env.TEST_DATABASE_URL;
const BASE = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" };
// The host allows the nightly update here; the test of a host that does not builds its own app.
const ALLOWED = { ...BASE, NIGHT_UPDATE: "true" };

describe.skipIf(!DB)("the nightly update (postgres)", () => {
  let sql: Sql;
  let version: string;
  let next: string;
  let app: ReturnType<typeof createApp>;
  let appNotAllowed: ReturnType<typeof createApp>;
  const tokens: Record<string, string> = {};
  const call = async (method: string, token: string, body?: unknown, on = app) => {
    const r = await on.request("/v1/admin/settings/updates", {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };
  const sent: MailMessage[] = [];
  const mailer: Mailer = { configured: true, send: async (m) => void sent.push(m) };
  const printed: string[] = [];
  const host = (args: string[], o: { now?: string; running?: string; shared?: boolean; allowed?: boolean } = {}) =>
    nightCommand(args, {
      sql,
      version: o.running ?? version,
      checking: true,
      allowed: o.allowed ?? true,
      minAgeDays: 2,
      platformApi: o.shared ?? false,
      language: "en",
      mailer,
      log: createLogger("silent"),
      print: (l) => printed.push(l),
      now: o.now ? at(o.now) : undefined,
    });
  const storeCheck = (latest: string) =>
    sql`INSERT INTO instance_settings (key, value) VALUES ('update-check', ${sql.json({ checkedAt: new Date().toISOString(), latest, notes: [NEWS(latest)], from: version, publishedAt: "2026-12-01T10:00:00.000Z" } as never)})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const s = createServices(loadConfig(ALLOWED), { sql, log: createLogger("silent") });
    appNotAllowed = createApp(createServices(loadConfig(BASE), { sql, log: createLogger("silent") }));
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
    expect(first.body.night).toEqual({ enabled: false, from: "02:00", to: "05:00", timeZone: null, editable: true, allowed: true, lastRun: null, hostAskedAt: null, waiting: null });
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
    expect(await host(["due", "--claim"], { now: night })).toBe(0);
    expect(printed.at(-1)).toBe(`version=${next}`);
    // A second run, or a second host, does not start it again.
    expect(await host(["due", "--claim"], { now: night })).toBe(3);
    expect(printed.at(-1)).toBe("not due: already_tried");
    expect((await call("GET", tokens.owner!)).body.night.lastRun).toMatchObject({ version: next, from: version, outcome: "running", finishedAt: null });
  });

  it("records the outcome and e-mails it to owners and admins only, without anything of a log", async () => {
    // «ok» from a server that still runs the old version is a failed update.
    expect(await host(["report", "--outcome", "ok"])).toBe(0);
    const run = (await call("GET", tokens.owner!)).body.night.lastRun;
    // With the version the server ran then: Settings' line does not change after a later update by hand.
    expect(run).toMatchObject({ version: next, outcome: "failed", step: "update", running: version });
    expect(sent.map((m) => m.to).sort()).toEqual(["admin@example.com", "owner@example.com"]);
    expect(sent[0]!.text).toContain(next);
    // Reported once: nothing waits for an outcome any more.
    expect(await host(["report", "--outcome", "ok"])).toBe(1);
    // The failed version is not tried again by itself.
    expect(await host(["due", "--claim"], { now: "2026-12-23T01:00:00Z" })).toBe(3);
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
    expect(await host(["due", "--claim"], { now: "2026-12-23T01:00:00Z" })).toBe(0);
    expect(await host(["report", "--outcome", "ok"], { running: newer })).toBe(0);
    expect((await call("GET", tokens.owner!)).body.night.lastRun).toMatchObject({ version: newer, from: version, outcome: "ok", step: null });
    expect(sent).toHaveLength(2);
    expect(await host(["report", "--outcome", "maybe"])).toBe(2);
    expect(await host(["due", "--when", "now"])).toBe(2);
    // A run goes by the clock: another time is only for a dry run.
    expect(await host(["due", "--claim", "--now", "2026-12-23T01:00:00Z"])).toBe(2);
  });

  it("cannot be turned on, nor run, unless whoever runs the server allows it", async () => {
    const off = await call("GET", tokens.owner!, undefined, appNotAllowed);
    expect(off.body.night.allowed).toBe(false);
    // On, and the host withdrew its consent: the window still changes (the console sends the box as it is), and it
    // turns off.
    expect((await call("GET", tokens.owner!, undefined, appNotAllowed)).body.night.enabled).toBe(true);
    expect((await call("PATCH", tokens.admin!, { enabled: true, to: "04:45" }, appNotAllowed)).status).toBe(200);
    expect((await call("PATCH", tokens.admin!, { enabled: false }, appNotAllowed)).status).toBe(200);
    // Off: it does not turn on.
    const r = await call("PATCH", tokens.owner!, { enabled: true, to: "05:00" }, appNotAllowed);
    expect(r.status).toBe(403);
    expect(r.body.error.details).toMatchObject({ reason: "host_not_allowed" });
    expect((await call("GET", tokens.owner!)).body.night).toMatchObject({ enabled: false, to: "04:45" });
    expect((await call("PATCH", tokens.owner!, { enabled: true, to: "05:00" })).status).toBe(200);
    expect(await host(["due", "--claim"], { now: "2026-12-24T01:00:00Z", allowed: false })).toBe(3);
    expect(printed.at(-1)).toBe("not due: host_off");
  });

  it("gives the console the version that waits for its age", async () => {
    const checks = createApp(createServices(loadConfig({ ...ALLOWED, UPDATE_CHECK: "true", NIGHT_UPDATE_MIN_AGE_DAYS: "3" }), { sql, log: createLogger("silent") }));
    const publishedAt = new Date(Date.now() - 86_400_000).toISOString();
    await storeCheck(next);
    expect((await call("GET", tokens.owner!, undefined, checks)).body.night.waiting).toBeNull();
    const later = next.replace(/\d+$/, (n) => String(Number(n) + 3));
    await storeCheck(later);
    await sql`UPDATE instance_settings SET value = value || ${sql.json({ publishedAt })} WHERE key = 'update-check'`;
    const waiting = { version: later, until: new Date(Date.parse(publishedAt) + 3 * 86_400_000).toISOString() };
    expect((await call("GET", tokens.owner!, undefined, checks)).body.night.waiting).toEqual(waiting);
    // Told as soon as it is turned on.
    expect((await call("PATCH", tokens.owner!, { enabled: false }, checks)).body.night.waiting).toBeNull();
    expect((await call("PATCH", tokens.owner!, { enabled: true }, checks)).body.night.waiting).toEqual(waiting);
  });

  it("e-mails in the language chosen in the console, and in the configured one until then", async () => {
    const outcome = async () => {
      sent.length = 0;
      await sql`UPDATE instance_settings SET value = ${sql.json({ version: next, from: version, startedAt: "2026-12-24T01:00:00.000Z", finishedAt: null, outcome: "running", step: null } as never)} WHERE key = 'night-update-run'`;
      expect(await host(["report", "--outcome", "failed", "--step", "backup"])).toBe(0);
      return sent[0]!.subject;
    };
    try {
      expect(await outcome()).toContain("the nightly update did not succeed");
      await sql`INSERT INTO instance_settings (key, value) VALUES ('installation', '{"language": "it"}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
      expect(await outcome()).toContain("aggiornamento notturno non riuscito");
    } finally {
      await sql`DELETE FROM instance_settings WHERE key = 'installation'`;
    }
    expect(await outcome()).toContain("the nightly update did not succeed");
  });

  it("counts a run that told no outcome within two hours as interrupted, e-mails it and tries the version again", async () => {
    sent.length = 0;
    const later = next.replace(/\d+$/, (n) => String(Number(n) + 5));
    await storeCheck(later);
    await sql`UPDATE instance_settings SET value = ${sql.json({ version: later, from: version, startedAt: "2026-12-25T00:00:00.000Z", finishedAt: null, outcome: "running", step: null } as never)} WHERE key = 'night-update-run'`;
    // One hour on: still running.
    expect(await host(["due", "--claim"], { now: "2026-12-25T01:00:00Z" })).toBe(3);
    expect(printed.at(-1)).toBe("not due: already_tried");
    expect(sent).toHaveLength(0);
    // As the host's script asks two and a half hours on: first without a claim, which says it is due (the run will
    // tell nothing) but changes nothing and e-mails nobody, then with the claim.
    expect(await host(["due"], { now: "2026-12-25T02:30:00Z" })).toBe(0);
    expect(printed.at(-1)).toBe(`version=${later}`);
    expect(sent).toHaveLength(0);
    expect((await call("GET", tokens.owner!)).body.night.lastRun).toMatchObject({ version: later, outcome: "running" });
    // Two and a half hours on (03:30 in Rome, in the window): interrupted, e-mailed once, and claimed again.
    expect(await host(["due", "--claim"], { now: "2026-12-25T02:30:00Z" })).toBe(0);
    expect(printed.at(-1)).toBe(`version=${later}`);
    expect(sent.map((m) => m.to).sort()).toEqual(["admin@example.com", "owner@example.com"]);
    expect(sent[0]!.text).toContain(later);
    expect((await call("GET", tokens.owner!)).body.night.lastRun).toMatchObject({ version: later, outcome: "running", startedAt: "2026-12-25T02:30:00.000Z" });
    expect(await host(["due", "--claim"], { now: "2026-12-25T02:45:00Z" })).toBe(3);
    expect(sent).toHaveLength(2);
  });

  it("lets one of two callers close a run that never told its outcome", async () => {
    await sql`UPDATE instance_settings SET value = ${sql.json({ version: "9.9.8", from: version, startedAt: "2026-12-26T00:00:00.000Z", finishedAt: null, outcome: "running", step: null } as never)} WHERE key = 'night-update-run'`;
    // Both read the run before either closes it.
    const run = (await readNightRun(sql))!;
    const both = await Promise.all([closeNightRunInterrupted(sql, run, at("2026-12-26T03:00:00Z")), closeNightRunInterrupted(sql, run, at("2026-12-26T03:00:00Z"))]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(both.find(Boolean)).toMatchObject({ outcome: "failed", step: "interrupted" });
  });

  it("is the operator's where the platform API is on, as the host's script is told: PLATFORM_API, and the platform token only while that is unset", async () => {
    await sql`UPDATE instance_settings SET value = value || '{"enabled": true}' WHERE key = 'night-update'`;
    const asked = (env: Record<string, string>) =>
      spawnSync(process.execPath, [createRequire(import.meta.url).resolve("tsx/cli"), "src/cli/updates.ts", "due"], {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        encoding: "utf8",
        env: { ...process.env, ...ALLOWED, DATABASE_URL: DB!, PLATFORM_API: "", PLATFORM_ADMIN_TOKEN: "", ...env },
      }).stdout.trim();
    expect(asked({ PLATFORM_API: "on" })).toBe("not due: shared");
    expect(asked({ PLATFORM_API: "off", PLATFORM_ADMIN_TOKEN: "platform-token-0123456789abcdefghijklmnop" })).toMatch(/^not due: (?!shared)/);
  }, 60_000);

  it("is the operator's on a shared installation", async () => {
    await createTenant(sql, "Seconda organizzazione");
    expect(await host(["due", "--now", "2026-12-24T01:00:00Z"])).toBe(3);
    expect(printed.at(-1)).toBe("not due: shared");
    const r = await call("PATCH", tokens.owner!, { enabled: false });
    expect(r.status).toBe(403);
    expect(r.body.error.details).toMatchObject({ reason: "shared_installation" });
    expect((await call("GET", tokens.owner!)).body.night.editable).toBe(false);
    // Runs from before it was shared reach none of its organisations' owners and admins.
    sent.length = 0;
    await sql`UPDATE instance_settings SET value = ${sql.json({ version: "9.9.9", from: version, startedAt: "2026-12-27T00:00:00.000Z", finishedAt: null, outcome: "running", step: null } as never)} WHERE key = 'night-update-run'`;
    expect(await host(["due", "--claim"], { now: "2026-12-27T03:00:00Z" })).toBe(3);
    expect((await call("GET", tokens.owner!)).body.night.lastRun).toMatchObject({ outcome: "failed", step: "interrupted" });
    await sql`UPDATE instance_settings SET value = ${sql.json({ version: "9.9.9", from: version, startedAt: "2026-12-27T03:00:00.000Z", finishedAt: null, outcome: "running", step: null } as never)} WHERE key = 'night-update-run'`;
    expect(await host(["report", "--outcome", "failed", "--step", "update"])).toBe(0);
    expect(sent).toHaveLength(0);
  });
});

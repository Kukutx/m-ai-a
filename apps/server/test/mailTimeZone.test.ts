/**
 * The console's security e-mails say when something happened in the organization's time zone, named (1.0.55), not in
 * UTC: the zone of its operator hours, else the one most of its assistants answer in, else the installation's. The
 * second part needs TEST_DATABASE_URL (the schema is dropped and recreated); it is skipped otherwise.
 */
import { Secret, TOTP } from "otpauth";
import { AssistantInput } from "@m-ai-a/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mailText, type MailKind } from "../src/auth/mailTexts.js";
import { createAssistant, createTenant } from "../src/db/store.js";
import { backgroundIdle } from "../src/lib/background.js";
import { installationTimeZone, teamTimeZone, zonedTime } from "../src/lib/orgTimeZone.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
/** 21 December 2026, 21:05 UTC: 22:05 in Rome (winter time). */
const WINTER = new Date("2026-12-21T21:05:00Z");
/** 1 July 2026, 06:30 UTC: 08:30 in Rome (summer time). */
const SUMMER = new Date("2026-07-01T06:30:00Z");

describe("times in the organization's time zone", () => {
  it("writes the time in the zone, with the zone and its offset named", () => {
    expect(zonedTime(WINTER, "Europe/Rome")).toBe("2026-12-21 22:05 Europe/Rome (UTC+01:00)");
    expect(zonedTime(SUMMER, "Europe/Rome")).toBe("2026-07-01 08:30 Europe/Rome (UTC+02:00)");
    // The day changes with the zone.
    expect(zonedTime(WINTER, "Asia/Shanghai")).toBe("2026-12-22 05:05 Asia/Shanghai (UTC+08:00)");
    expect(zonedTime(WINTER, "America/New_York")).toBe("2026-12-21 16:05 America/New_York (UTC-05:00)");
    expect(zonedTime(WINTER, "Europe/London")).toBe("2026-12-21 21:05 Europe/London (UTC+00:00)");
    expect(zonedTime(WINTER, "Asia/Kolkata")).toBe("2026-12-22 02:35 Asia/Kolkata (UTC+05:30)");
    expect(zonedTime(WINTER, "UTC")).toBe("2026-12-21 21:05 UTC");
    // Midnight is 00, not 24.
    expect(zonedTime(new Date("2026-12-21T23:00:00Z"), "Europe/Rome")).toBe("2026-12-22 00:00 Europe/Rome (UTC+01:00)");
  });

  it("every e-mail with a time says it in the organization's zone, in every language", () => {
    const at = { at: WINTER, zone: "Europe/Rome" };
    const kinds: MailKind[] = [
      { kind: "held", organisation: "Org", email: "a@example.com", address: "203.0.113.*", browser: "", ...at },
      { kind: "codes", organisation: "Org", email: "a@example.com", address: "203.0.113.*", browser: "", ...at },
      { kind: "password-changed", organisation: "Org", email: "a@example.com", ...at },
      { kind: "factor-added", organisation: "Org", email: "a@example.com", factor: "totp", ...at },
      { kind: "factor-removed", organisation: "Org", email: "a@example.com", factor: "passkey", ...at },
      { kind: "recovery-used", organisation: "Org", email: "a@example.com", left: 3, ...at },
      { kind: "factor-reset", organisation: "Org", email: "a@example.com", by: "Admin", ...at },
      { kind: "passwords-off", organisation: "Org", ...at },
      { kind: "waiting", organisation: "Org", requests: [{ site: "Site", since: WINTER }], url: "https://console.example/", zone: at.zone },
    ];
    for (const lang of ["en", "it", "zh"] as const)
      for (const m of kinds) {
        const { text } = mailText(m, lang);
        expect(text, `${lang} ${m.kind}`).toContain("2026-12-21 22:05 Europe/Rome (UTC+01:00)");
        expect(text, `${lang} ${m.kind}`).not.toContain("21:05");
      }
  });
});

const codeOf = (secret: string) => new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, "")) }).generate();

describe.skipIf(!DB)("the organization's time zone (postgres)", () => {
  let t: ConsoleApp;
  const PW = "a quiet bookshelf in the corner";

  beforeAll(async () => {
    t = await consoleApp(DB!);
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await backgroundIdle();
    await t.sql`UPDATE tenants SET operator_hours = NULL`;
    await t.sql`DELETE FROM assistants`;
    await t.sql`DELETE FROM console_users`;
    t.mail.sent = [];
  });

  const assistant = async (timeZone: string | null) => {
    const r = await t.admin("POST", "/assistants", { name: `A ${timeZone}` });
    expect(r.status).toBe(201);
    await t.sql`UPDATE assistants SET style = style || ${t.sql.json({ timeZone })} WHERE id = ${r.body.id}`;
  };

  it("the operator hours' zone, else the one most assistants answer in, else the installation's", async () => {
    expect(await teamTimeZone(t.sql, t.tenantId)).toBe(installationTimeZone());
    await assistant(null);
    expect(await teamTimeZone(t.sql, t.tenantId)).toBe(installationTimeZone());
    await assistant("America/New_York");
    await assistant("Europe/Rome");
    await assistant("Europe/Rome");
    expect(await teamTimeZone(t.sql, t.tenantId)).toBe("Europe/Rome");
    await t.sql`UPDATE tenants SET operator_hours = ${t.sql.json({ timeZone: "Europe/Lisbon", weekly: { mon: [{ from: "09:00", to: "13:00" }] } })} WHERE id = ${t.tenantId}`;
    expect(await teamTimeZone(t.sql, t.tenantId)).toBe("Europe/Lisbon");
    // A zone no longer known is passed over.
    await t.sql`UPDATE tenants SET operator_hours = ${t.sql.json({ timeZone: "Mars/Olympus" })} WHERE id = ${t.tenantId}`;
    expect(await teamTimeZone(t.sql, t.tenantId)).toBe("Europe/Rome");
    // Another organization's settings count for nothing: its three assistants in Tokyo outnumber these two in Rome.
    const other = await createTenant(t.sql, "Another office");
    try {
      for (let i = 0; i < 3; i++) {
        const a = await createAssistant(t.sql, other, AssistantInput.parse({ name: `Tokyo ${i}` }));
        await t.sql`UPDATE assistants SET style = style || ${t.sql.json({ timeZone: "Asia/Tokyo" })} WHERE id = ${a.id}`;
      }
      expect(await teamTimeZone(t.sql, other)).toBe("Asia/Tokyo");
      expect(await teamTimeZone(t.sql, t.tenantId)).toBe("Europe/Rome");
    } finally {
      await t.sql`DELETE FROM tenants WHERE id = ${other}`;
    }
    expect(await teamTimeZone(t.sql, "ten_none")).toBe(installationTimeZone());
  });

  it("a database that cannot be read gives the installation's zone, so the e-mail still goes", async () => {
    const down = (() => Promise.reject(new Error("connection lost"))) as unknown as typeof t.sql;
    expect(await teamTimeZone(down, t.tenantId)).toBe(installationTimeZone());
  });

  it("an authenticator added in My account: the e-mail says the time in the organization's zone", async () => {
    await assistant("Asia/Shanghai");
    const u = await t.user("editor");
    await t.sql`UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)} WHERE id = ${u.id}`;
    const s = (await t.call(u.token, "POST", "/me/totp", { current: PW })).body;
    expect((await t.call(u.token, "POST", "/me/totp/confirm", { code: codeOf(s.secret) })).status).toBe(200);
    await backgroundIdle();
    const [mail] = t.mail.to(u.email);
    expect(mail?.subject).toMatch(/Second factor added/);
    expect(mail?.text).toMatch(/ on \d{4}-\d\d-\d\d \d\d:\d\d Asia\/Shanghai \(UTC\+08:00\)\./);
    expect(mail?.text).not.toMatch(/\d\d:\d\d UTC/);
  });
});

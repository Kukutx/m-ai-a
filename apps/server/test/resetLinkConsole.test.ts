/**
 * Which console a "Forgot password?" link opens (1.0.55): the one it was asked from, the new one only while its
 * preview (CONSOLE_PREVIEW) is on; the classic one otherwise, and for every request that does not say.
 * Against Postgres (TEST_DATABASE_URL; the schema is dropped and recreated).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { linkUrl } from "../src/auth/links.js";
import { backgroundIdle } from "../src/lib/background.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const PW = "a quiet bookshelf in the corner";

describe("the address of a set-password link", () => {
  it("opens the classic console unless the new one is named", () => {
    expect(linkUrl("https://console.example.org/", "a b")).toBe("https://console.example.org/admin/#/set-password?token=a%20b");
    expect(linkUrl("https://console.example.org", "t", "classic")).toBe("https://console.example.org/admin/#/set-password?token=t");
    expect(linkUrl("https://console.example.org", "t", "new")).toBe("https://console.example.org/console/#/set-password?token=t");
  });
});

for (const preview of [true, false]) {
  describe.skipIf(!DB)(`forgot password with the new console's preview ${preview ? "on" : "off"} (postgres)`, () => {
    let t: ConsoleApp;
    let n = 0;
    const ip = () => `10.40.${preview ? 1 : 2}.${++n}`;

    beforeAll(async () => {
      t = await consoleApp(DB!, preview ? { CONSOLE_PREVIEW: "true" } : {});
    });
    afterAll(async () => {
      await t?.close();
    });
    beforeEach(async () => {
      await backgroundIdle();
      t.mail.sent = [];
    });

    /** The link the e-mail carries after "Forgot password?" with this body (the person's own address added). */
    const linkFor = async (extra: Record<string, unknown>) => {
      const u = await t.user("editor");
      await t.sql`UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)} WHERE id = ${u.id}`;
      const r = await t.auth("/auth/forgot-password", { email: u.email, ...extra }, { ip: ip() });
      expect(r.status).toBe(202);
      await backgroundIdle();
      const [mail] = t.mail.to(u.email);
      return /https?:\/\/\S+\/#\/set-password\?token=[\w%-]+/.exec(mail?.text ?? "")?.[0] ?? null;
    };

    it(`opens ${preview ? "the new console when asked from it" : "the classic console, also when asked from the new one"}`, async () => {
      expect(await linkFor({ console: "new" })).toMatch(preview ? /\/console\/#\/set-password\?token=/ : /\/admin\/#\/set-password\?token=/);
    });

    it("opens the classic console when asked from it, or without saying", async () => {
      expect(await linkFor({ console: "classic" })).toMatch(/\/admin\/#\/set-password\?token=/);
      expect(await linkFor({})).toMatch(/\/admin\/#\/set-password\?token=/);
    });

    it("refuses a console it does not know, sending nothing", async () => {
      const u = await t.user("editor");
      const r = await t.auth("/auth/forgot-password", { email: u.email, console: "other" }, { ip: ip() });
      expect(r.status).toBe(400);
      await backgroundIdle();
      expect(t.mail.to(u.email)).toHaveLength(0);
    });
  });
}

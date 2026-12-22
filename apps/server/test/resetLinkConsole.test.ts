/**
 * Which console a set-password link opens (auth/links.ts linkConsole), at each place that makes one and under each
 * CONSOLE_PREVIEW. An operator of the provider works in the new console, so their links open it wherever it is served to
 * them; everyone else's open the classic one. A "Forgot password?" link opens the console it was asked from, if that one
 * is served to the person (1.0.55; to operators alone since 1.0.56).
 * Against Postgres (TEST_DATABASE_URL; the schema is dropped and recreated).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { linkConsole, linkUrl, type LinkConsole } from "../src/auth/links.js";
import { backgroundIdle } from "../src/lib/background.js";
import { consoleAccess } from "../src/ops/consoleAccess.js";
import { sendDueRecoveries } from "../src/platform/lifecycleJobs.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const PW = "a quiet bookshelf in the corner";
const TOKEN = "platform-token-0123456789abcdefghijklmnop";

/** CONSOLE_PREVIEW, and the console each kind of person's links open; `asked`: asked for on the new console's sign-in. */
const SETTINGS: { preview: "false" | "platform" | "true"; operator: LinkConsole; person: LinkConsole; personAsked: LinkConsole }[] = [
  { preview: "false", operator: "classic", person: "classic", personAsked: "classic" },
  { preview: "platform", operator: "new", person: "classic", personAsked: "classic" },
  { preview: "true", operator: "new", person: "classic", personAsked: "new" },
];

describe("the address of a set-password link", () => {
  it("is in the console named", () => {
    expect(linkUrl("https://console.example.org/", "a b", "classic")).toBe("https://console.example.org/admin/#/set-password?token=a%20b");
    expect(linkUrl("https://console.example.org", "t", "new")).toBe("https://console.example.org/console/#/set-password?token=t");
  });

  it.each(SETTINGS)("CONSOLE_PREVIEW=$preview: an operator's opens the $operator console, anyone else's the $person one", ({ preview, operator, person, personAsked }) => {
    const cfg = { CONSOLE_PREVIEW: preview === "true", CONSOLE_PREVIEW_PLATFORM: preview === "platform" };
    expect([linkConsole(cfg, true), linkConsole(cfg, true, "new"), linkConsole(cfg, true, "classic")]).toEqual([operator, operator, "classic"]);
    expect([linkConsole(cfg, false), linkConsole(cfg, false, "new"), linkConsole(cfg, false, "classic")]).toEqual([person, personAsked, "classic"]);
  });
});

for (const { preview, operator, person, personAsked } of SETTINGS) {
  describe.skipIf(!DB)(`links with CONSOLE_PREVIEW=${preview} (postgres)`, () => {
    let t: ConsoleApp;
    let platformId: string;
    let n = 0;
    const ip = () => `10.40.${SETTINGS.findIndex((s) => s.preview === preview)}.${++n}`;

    beforeAll(async () => {
      t = await consoleApp(DB!, { CONSOLE_PREVIEW: preview, PLATFORM_ADMIN_TOKEN: TOKEN });
    });
    afterAll(async () => {
      await t?.close();
    });
    beforeEach(async () => {
      await backgroundIdle();
      t.mail.sent = [];
    });

    const platform = async (path: string, body: unknown) => {
      const res = await t.app.request(`/v1/platform${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "x-forwarded-for": ip() },
        body: JSON.stringify(body),
      });
      expect(res.status, path).toBeLessThan(300);
      return res.json() as Promise<any>;
    };
    /** The console a link opens, by its address; its token is one the sign-in takes. */
    const opens = async (url: string | undefined): Promise<LinkConsole> => {
      const at = /^https:\/\/console\.example\.com\/(admin|console)\/#\/set-password\?token=([\w%-]+)$/.exec(url ?? "");
      expect(at, `a link: ${url?.replace(/token=.*/, "token=…")}`).not.toBeNull();
      expect((await t.auth("/auth/password-link/check", { token: decodeURIComponent(at![2]!) }, { ip: ip() })).status).toBe(200);
      return at![1] === "console" ? "new" : "classic";
    };
    const mailed = (email: string) => /https?:\/\/\S+\/#\/set-password\?token=[\w%-]+/.exec(t.mail.to(email)[0]?.text ?? "")?.[0];
    /** Invites a provider administrator with the shared token, which invites only the first: the ones before are set aside. */
    const invited = async (send: boolean) => {
      await t.sql`UPDATE console_users SET disabled = true WHERE platform_role = 'platform_owner'`;
      const email = `ops-${++n}@example.org`;
      const { operator: made, invitation } = await platform("/operators", { email, role: "platform_owner", send });
      platformId = (await t.sql<{ id: string }[]>`SELECT id FROM tenants WHERE kind = 'platform'`)[0]!.id;
      return { id: made.id as string, email, url: invitation.url as string | undefined };
    };
    const withPassword = async <P extends { id: string }>(p: P): Promise<P> => {
      await t.sql`UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)} WHERE id = ${p.id}`;
      return p;
    };
    const session = async (id: string) => (await redeemLoginCode(t.sql, await createLoginCode(t.sql, id), 1, { ip: null, userAgent: null }))!.token;
    /** The link of the e-mail after "Forgot password?" with this body (the person's own address added). */
    const forgotten = async (email: string, extra: Record<string, unknown>) => {
      t.mail.sent = [];
      expect((await t.auth("/auth/forgot-password", { email, ...extra }, { ip: ip() })).status).toBe(202);
      await backgroundIdle();
      return opens(mailed(email));
    };
    const printed = async (tenant: string, email: string) => {
      const out: string[] = [];
      expect(await consoleAccess(["password-link", "--tenant", tenant, "--email", email], { interactive: true, who: "ops@server-1", ask: async () => email, print: (l) => out.push(l) }, t.s)).toBe(0);
      return opens(out.find((l) => l.startsWith("https://")));
    };

    it(`an operator's invitation opens the ${operator} console, shown or e-mailed`, async () => {
      expect(await opens((await invited(false)).url)).toBe(operator);
      const second = await invited(true);
      expect(second.url).toBeUndefined();
      expect(await opens(mailed(second.email))).toBe(operator);
    });

    it(`a link an administrator sends an operator opens the ${operator} console, a new invitation or a reset`, async () => {
      const colleague = await invited(false);
      const administrator = await session((await invited(false)).id);
      await t.sql`UPDATE console_users SET disabled = false WHERE id = ${colleague.id}`;
      const link = async (purpose: string) => {
        const r = await t.call(administrator, "POST", `/users/${colleague.id}/password-link`, { purpose, send: false });
        expect(r.status, purpose).toBe(200);
        return opens(r.body.url);
      };
      expect(await link("invite")).toBe(operator);
      await withPassword(colleague);
      expect(await link("reset")).toBe(operator);
    });

    it(`the command line's link for an operator opens the ${operator} console`, async () => {
      const { email } = await invited(false);
      expect(await printed(platformId, email)).toBe(operator);
    });

    it(`an operator's forgotten password opens the console it was asked from${operator === "new" ? "" : ", or the classic one: the new one is not served"}`, async () => {
      const { email } = await withPassword(await invited(false));
      expect(await forgotten(email, { console: "new" })).toBe(operator);
      expect(await forgotten(email, { console: "classic" })).toBe("classic");
      expect(await forgotten(email, {})).toBe("classic");
    });

    it("a customer's person: every link opens the classic console, except one asked for on a new console served to them", async () => {
      const u = await t.user("owner");
      const link = async (purpose: string) => opens((await t.admin("POST", `/users/${u.id}/password-link`, { purpose, send: false })).body.url);
      expect(await link("invite")).toBe(person);
      await withPassword(u);
      expect(await link("reset")).toBe(person);
      expect(await printed(t.tenantId, u.email)).toBe(person);
      expect(await forgotten(u.email, { console: "new" })).toBe(personAsked);
      expect(await forgotten(u.email, { console: "classic" })).toBe("classic");

      // The link a recovery of access sends them.
      const { id } = await platform(`/tenants/${t.tenantId}/recoveries`, { email: u.email, reason: "Owner lost access", ticket: "T-1" });
      await t.sql`UPDATE tenant_recoveries SET send_after = now() - interval '1 second' WHERE id = ${id}`;
      await backgroundIdle();
      t.mail.sent = [];
      expect(await sendDueRecoveries(t.s)).toBe(1);
      expect(await opens(mailed(u.email))).toBe(person);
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

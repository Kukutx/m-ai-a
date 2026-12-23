// A new operator of the provider, from the invitation's e-mail to a customer's page, in the new console all the way: the
// password, the authenticator app, the recovery codes, the customers, a customer. Against servers of its own, with the
// real platform API and each value of CONSOLE_PREVIEW that serves the new console to operators (`platform`, `true`), on
// a laptop's screen and on a phone with the text at 125 %. With INVITE_SHOTS set to a folder, each step is photographed
// there.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allowConsoleError, clearSignInLimits, expect, test, withTestDatabase } from "./helpers.js";
import { platform } from "./preview.js";

const PW = "a quiet bookshelf in the corner";
const server = join(import.meta.dirname, "..", "apps", "server");
const otp = await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("otpauth")).href);
const { Secret, TOTP } = otp.TOTP ? otp : otp.default;
const SHOTS = process.env.INVITE_SHOTS;
const origin = `http://localhost:${platform.port}`;

const DEVICES = [
  { name: "a laptop", id: "1526", viewport: { width: 1526, height: 790 }, text: 1 },
  { name: "a phone with the text at 125 %", id: "390-125", viewport: { width: 390, height: 844 }, text: 1.25, touch: true },
];

for (const mode of ["platform", "true"]) {
  test.describe(`CONSOLE_PREVIEW=${mode}`, () => {
    let child;
    test.beforeAll(async ({ playwright }) => {
      test.setTimeout(120_000);
      child = spawn(process.execPath, [join(import.meta.dirname, "start-server.mjs")], {
        env: {
          ...process.env, E2E_PORT: String(platform.port), E2E_DATABASE_URL: platform.database, E2E_STATE: platform.state,
          CONSOLE_PREVIEW: mode, PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: platform.token,
          // A mail port of its own: the preview's server, still running, holds the one a runner set for it.
          E2E_PREVIEW_MAIL_PORT: process.env.E2E_PLATFORM_MAIL_PORT ?? "0",
        },
        stdio: ["ignore", "ignore", "inherit"],
      });
      const api = await playwright.request.newContext();
      await expect.poll(() => api.get(`${origin}/healthz`).then((r) => r.ok(), () => false), { timeout: 90_000 }).toBe(true);
      for (const name of ["Biblioteca di Esempio", "Comune di Esempio", "Museo di Esempio"]) await byToken(api, "/tenants", { name });
      await api.dispose();
    });
    test.afterAll(async () => {
      const gone = new Promise((r) => child.once("exit", r));
      child.kill("SIGTERM");
      await gone;
    });
    test.beforeEach(() => clearSignInLimits(platform.database));

    const byToken = async (request, path, data) => {
      const res = await request.post(`${origin}/v1/platform${path}`, { headers: { authorization: `Bearer ${platform.token}` }, data });
      expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
      return res.json();
    };
    /** The link of the invitation e-mailed to this address (e2e/start-server.mjs runs a mail sink). */
    const mailedLink = (address) =>
      readFileSync(join(import.meta.dirname, `.mail-${platform.state}.jsonl`), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
        .filter((m) => m.to.includes(address))
        .map((m) => /https?:\/\/\S+#\/set-password\?token=\S+/.exec(m.text)?.[0])
        .find(Boolean);

    for (const device of DEVICES) {
      test.describe(device.name, () => {
        test.use({ viewport: device.viewport, hasTouch: !!device.touch, isMobile: !!device.touch, locale: "it-IT", colorScheme: "light" });

        test("a new operator goes from the invitation to a customer's page without leaving the new console", async ({ page, request }) => {
          if (device.text !== 1) {
            const cdp = await page.context().newCDPSession(page);
            await cdp.send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * device.text), fixed: Math.round(13 * device.text) } });
          }
          let n = 0;
          const step = async (name) => {
            // Whole on this screen: no step is wider than it.
            expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), name).toBeLessThanOrEqual(0);
            if (!SHOTS) return;
            mkdirSync(SHOTS, { recursive: true });
            await page.screenshot({ path: join(SHOTS, `${mode}-${device.id}-${++n}-${name}.png`) });
          };
          const visited = [];
          page.on("framenavigated", (f) => f === page.mainFrame() && visited.push(new URL(f.url()).pathname));

          const email = `olga.neri.${Date.now()}@example.com`;
          // The shared token invites the first provider administrator only: the ones before are set aside.
          await withTestDatabase((sql) => sql`UPDATE console_users SET disabled = true WHERE platform_role = 'platform_owner'`, platform.database);
          const { invitation } = await byToken(request, "/operators", { email, name: "Olga Neri", role: "platform_owner" });
          expect(invitation).toMatchObject({ sent: true });
          await expect.poll(() => mailedLink(email)).toBeTruthy();

          // As the person does: the link of the e-mail, as it is.
          await page.goto(mailedLink(email));
          await expect(page.getByRole("heading", { name: "Attiva il tuo account", level: 1 })).toBeVisible();
          expect(new URL(page.url()).hash).toBe("");
          const lines = await page.locator("strong", { hasText: "M-AI-A" }).evaluate((el) => {
            const words = document.createRange();
            words.selectNodeContents(el);
            return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size;
          });
          expect(lines, "the console's name on one line").toBe(1);
          await step("invito");
          await page.getByLabel("Password", { exact: true }).fill(PW);
          await page.getByLabel("Ripeti la password").fill(PW);
          // The platform API refuses an operator without the app: the console asks for it first.
          allowConsoleError(page, /status of 403 .*\/v1\/platform\/me/);
          await page.getByRole("button", { name: "Attiva l'account" }).click();

          await expect(page.getByRole("heading", { name: "Attiva la verifica in due passaggi", level: 1 })).toBeVisible();
          await step("verifica");
          await page.getByLabel("Password", { exact: true }).fill(PW);
          await page.getByRole("button", { name: "Continua" }).click();
          const secret = ((await page.locator("code").first().textContent()) ?? "").replace(/\s/g, "");
          await step("app");
          await page.getByLabel("Inserisci il codice di 6 cifre mostrato dall'app").fill(new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate());
          await page.getByRole("button", { name: "Conferma", exact: true }).click();

          const saved = page.getByText("Li ho salvati");
          await expect(saved).toBeVisible();
          await step("codici");
          await saved.click();
          await page.getByRole("button", { name: "Continua" }).click();

          await expect(page.getByRole("heading", { name: "Clienti", level: 1 })).toBeVisible();
          const customer = page.getByRole("link", { name: "Comune di Esempio" });
          await expect(customer).toBeVisible();
          await step("clienti");
          await customer.click();
          await expect(page.getByRole("heading", { name: "Comune di Esempio", level: 1 })).toBeVisible();
          await step("cliente");
          expect(visited.filter((p) => !p.startsWith("/console/"))).toEqual([]);
        });
      });
    }
  });
}

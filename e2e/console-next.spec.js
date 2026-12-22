// The new console (React, preview at /console/), against the server with CONSOLE_PREVIEW on (e2e/preview.js): a person signs in with a
// password, sets up the authenticator app (QR and key), keeps the recovery codes, sees Widgets, signs out and back in
// with a recovery code. On a phone (390x844, browser text at 130 %, Italian) and a laptop (1366x768, English), light.
// Each screen: no sideways scrolling, no serious axe finding (WCAG 2.2 AA), no credential in the browser's storage.
import AxeBuilder from "@axe-core/playwright";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { clearSignInLimits, consolePages, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

const PW = "a quiet bookshelf in the corner";
const server = join(import.meta.dirname, "..", "apps", "server");
const otp = await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("otpauth")).href);
const { Secret, TOTP } = otp.TOTP ? otp : otp.default;
const codeOf = (key) => new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(key.replace(/\s/g, "")) }).generate();

test.beforeEach(() => clearSignInLimits(preview.database));

const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed(preview.state).adminKey}` }, data });

/** A new Admin with a password and no second factor yet: their first sign-in asks to set one up. */
async function newAdmin(request, baseURL) {
  const email = `anna.rossi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const res = await admin(request, "POST", "/users", { email, name: "Anna Rossi", role: "admin" });
  expect(res.status(), await res.text()).toBe(201);
  const link = await (await admin(request, "POST", `/users/${(await res.json()).id}/password-link`, { purpose: "invite", send: false })).json();
  const token = new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token");
  const set = await request.post("/auth/password-link", { headers: { origin: baseURL }, data: { token, password: PW } });
  expect(set.status(), await set.text()).toBe(200);
  return email;
}

async function expectScreenOk(page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const serious = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
  expect(serious, "accessibility violations").toEqual([]);
  const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  expect(sideways, "the page scrolls sideways").toBeLessThanOrEqual(0);
  // The session is in a cookie no script can read: nothing of it in the browser's storage, nor in document.cookie.
  const stored = await page.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage), document.cookie].join(" "));
  expect(stored).not.toMatch(/[A-Za-z0-9_-]{32,}/);
}

const TEXTS = {
  it: {
    signIn: "Accedi", setUp: "App di autenticazione",
    code: "Codice di verifica", appCode: "Inserisci il codice di 6 cifre mostrato dall'app", confirm: "Conferma", saved: "Li ho salvati", codes: "Codici di recupero",
    next: "Continua", useRecovery: "Usa un codice di recupero", recovery: "Codice di recupero", verify: "Verifica e accedi",
    usedOne: "Hai usato un codice di recupero", widgets: "Widget", openMenu: "Apri il menu", signOut: "Esci",
    opensClassic: "Si apre nella console classica", pages: "Pagine", showPassword: "Mostra password",
  },
  en: {
    signIn: "Sign in", setUp: "Authenticator app",
    code: "Verification code", appCode: "Enter the 6-digit code it shows", confirm: "Confirm", saved: "I have saved them", codes: "Recovery codes",
    next: "Continue", useRecovery: "Use a recovery code", recovery: "Recovery code", verify: "Verify and sign in",
    usedOne: "You used a recovery code", widgets: "Widgets", openMenu: "Open the menu", signOut: "Sign out",
    opensClassic: "Opens in the classic console", pages: "Pages", showPassword: "Show password",
  },
};

const SIZES = [
  { name: "phone", lang: "it", text: 1.3, use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "it-IT" } },
  { name: "laptop", lang: "en", text: 1, use: { viewport: { width: 1366, height: 768 }, locale: "en-US" } },
];

for (const size of SIZES) {
  test.describe(`new console, ${size.name}`, () => {
    test.use({ ...size.use, colorScheme: "light" });

    test("password, authenticator set-up, recovery codes, Widgets; then a recovery code", async ({ page, request, baseURL }) => {
      test.setTimeout(90_000);
      const T = TEXTS[size.lang];
      if (size.text !== 1) {
        // The browser's own text size (Chrome: Settings, Appearance, Font size), as a person sets it.
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * size.text), fixed: Math.round(13 * size.text) } });
      }
      const email = await newAdmin(request, baseURL);
      const widgets = await (await admin(request, "GET", "/widgets")).json();
      expect(widgets.length, "the seeded widget").toBeGreaterThan(0);

      await page.goto("/console/widgets");
      await expect(page.getByLabel("E-mail")).toBeVisible();
      // The page opens with the e-mail field ready for typing.
      await expect(page.getByLabel("E-mail")).toBeFocused();
      await expectScreenOk(page);
      if (size.name === "laptop") {
        // The browser's Back from "Forgot password?" returns to the sign-in, not off the console.
        await page.getByRole("button", { name: "Forgot password?" }).click();
        await expect(page.getByRole("heading", { name: "Forgot password?", level: 1 })).toBeVisible();
        await page.goBack();
        await expect(page.getByRole("heading", { name: "Sign in", level: 1 })).toBeVisible();
        await expect(page).toHaveURL(/\/console\/widgets$/);
      }
      await page.getByLabel("E-mail").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(PW);
      // Keyboard focus on a main button is a solid line in the ring colour, not only shadcn's faint ring.
      // The password can be shown, as in the classic console.
      const show = page.getByRole("button", { name: T.showPassword });
      await show.click();
      await expect(show).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
      const submit = page.getByRole("button", { name: T.signIn, exact: true });
      await show.press("Tab");
      if (!(await submit.evaluate((el) => el === document.activeElement))) await page.keyboard.press("Tab"); // past "Forgot password?"
      await expect(submit).toBeFocused();
      // The width eases in from the browser's default (transition-all), so it is read once settled.
      await expect.poll(() => submit.evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineWidth])).toEqual(["solid", "2px"]);
      await submit.click();

      // A second factor is due: set up the authenticator app.
      await page.getByRole("button", { name: T.setUp }).click();
      await expect(page.getByRole("img", { name: /QR/ })).toBeVisible();
      await expectScreenOk(page);
      const key = (await page.locator("code").first().textContent()) ?? "";
      expect(key.replace(/\s/g, "")).toMatch(/^[A-Z2-7]{16,}$/);
      await page.getByLabel(T.appCode).fill(codeOf(key));
      // Sent with the button, as in the classic console: nothing goes by itself at the sixth digit.
      await page.getByRole("button", { name: T.confirm }).click();

      // The recovery codes are shown once: going on waits for "saved".
      const list = page.getByRole("list", { name: T.codes });
      await expect(list.locator("li").first()).toBeVisible();
      const codes = await list.locator("li").allTextContents();
      expect(codes.length).toBeGreaterThanOrEqual(8);
      await expectScreenOk(page);
      await expect(page.getByRole("button", { name: T.next })).toBeDisabled();
      await page.getByText(T.saved).click();
      await page.getByRole("button", { name: T.next }).click();

      // Widgets, read from /v1.
      await expect(page.getByRole("heading", { name: T.widgets, level: 1 })).toBeVisible();
      await expect(page).toHaveURL(/\/console\/widgets$/);
      // Cards on a phone, a table on a laptop: the one shown.
      await expect(page.getByText(widgets[0].name, { exact: true }).filter({ visible: true })).toHaveCount(1);
      await expectScreenOk(page);

      // A page not built yet (while one is left) opens in the classic console, in this tab and signed in: both consoles
      // read the browser's cookie. Back returns. On a phone the menu is a drawer that closes on a choice.
      const pages = consolePages();
      expect(pages.map((p) => p.id)).toContain("widgets");
      const classic = pages.find((p) => !p.built && p.id !== "account");
      if (size.name === "phone") await page.getByRole("button", { name: T.openMenu }).click();
      else await expect(page.getByRole("navigation", { name: T.pages }).getByRole("link", { name: T.widgets })).toHaveAttribute("aria-current", "page");
      if (size.name === "phone") await expectScreenOk(page);
      if (classic) {
        const entry = page.getByRole("navigation", { name: T.pages }).locator(`a[href="/admin/#/${classic.id}"]`);
        await expect(entry).toHaveAttribute("title", T.opensClassic);
        await entry.click();
        await expect(page).toHaveURL(new RegExp(`/admin/#/${classic.id}$`));
        await expect(page.locator(`.nav [data-view="${classic.id}"]`)).toHaveAttribute("aria-current", "page");
        await expect(page.locator(".login")).toHaveCount(0);
        await page.goBack();
        await expect(page).toHaveURL(/\/console\/widgets$/);
        await expect(page.getByRole("heading", { name: T.widgets, level: 1 })).toBeVisible();
        await expect(page.getByRole("dialog")).toBeHidden();
      }

      // A new page load is still signed in. Signed out, from the account menu (in the drawer on a phone), it no longer is.
      await page.goto("/console/widgets");
      await expect(page.getByRole("heading", { name: T.widgets, level: 1 })).toBeVisible();
      const signOut = async () => {
        if (size.name === "phone") await page.getByRole("button", { name: T.openMenu }).click();
        await page.getByRole("button", { name: /Anna Rossi/ }).click();
        await page.getByRole("menuitem", { name: T.signOut }).click();
        await expect(page.getByLabel("E-mail")).toBeVisible();
      };
      await signOut();
      await page.reload();
      await expect(page.getByLabel("E-mail")).toBeVisible();

      // Second sign-in, with a recovery code.
      await page.getByLabel("E-mail").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(PW);
      await page.getByRole("button", { name: T.signIn, exact: true }).click();
      await page.getByRole("button", { name: T.useRecovery }).click();
      await expectScreenOk(page);
      await page.getByLabel(T.recovery).fill(codes[0]);
      await page.getByRole("button", { name: T.verify }).click();
      await expect(page.getByRole("heading", { name: T.usedOne })).toBeVisible();
      await expectScreenOk(page);
      await page.getByRole("button", { name: T.next }).click();
      await expect(page.getByRole("heading", { name: T.widgets, level: 1 })).toBeVisible();

      await signOut();
    });
  });
}

test("the console's page rule and caching", async ({ request }) => {
  const page = await request.get("/console/widgets");
  expect(page.status()).toBe(200);
  expect(page.headers()["content-security-policy"]).toContain("script-src 'self';");
  expect(page.headers()["cache-control"]).toContain("no-cache");
  const missing = await request.get("/console/assets/missing-0000.js");
  expect(missing.status()).toBe(404);
});

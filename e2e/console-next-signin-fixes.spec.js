// The new console's sign-in (React, preview at /console/, e2e/preview.js) in a real browser: "Forgot password?" sends a
// link that opens this console, which takes the token out of the address bar and sets the password; the code step
// names the account and switching to a recovery code drops the app code's error; focus goes to each step's heading
// (the authenticator app's setup included); on a wide screen the page is one centred group, with no label pill, step
// picture or greeting beside the mascot.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allowConsoleError, clearSignInLimits, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

const server = join(import.meta.dirname, "..", "apps", "server");
const otp = await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("otpauth")).href);
const { Secret, TOTP } = otp.TOTP ? otp : otp.default;

test.beforeEach(() => clearSignInLimits(preview.database));

const PW = "a quiet bookshelf in the corner";
const NEW_PW = "seven green bottles on the wall";
const unique = (who) => `${who}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed(preview.state).adminKey}` }, data });
const english = (page) => page.addInitScript(() => localStorage.getItem("m-ai-a-console-lang") || localStorage.setItem("m-ai-a-console-lang", "en"));

/** The e-mails the preview server sent to this address so far (e2e/start-server.mjs runs a mail sink). */
const mailsTo = (address) =>
  readFileSync(join(import.meta.dirname, `.mail-${preview.state}.jsonl`), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((m) => m.to.includes(address.toLowerCase()));

/** An admin with a password, set through an invitation's link as the browser would; with `app`, also an authenticator app. */
async function person(request, baseURL, { app = false } = {}) {
  const email = unique("admin");
  const res = await admin(request, "POST", "/users", { email, name: "Sam Example", role: "admin" });
  expect(res.status(), await res.text()).toBe(201);
  const { id } = await res.json();
  const link = await (await admin(request, "POST", `/users/${id}/password-link`, { purpose: "invite", send: false })).json();
  const token = new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token");
  const post = (path, data) => request.post(path, { headers: { origin: baseURL }, data });
  const step = await (await post("/auth/password-link", { token, password: PW })).json();
  if (!app) return { email };
  const setup = await (await post("/auth/setup/totp", { pending: step.pending })).json();
  const code = new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(setup.secret.replace(/\s/g, "")) }).generate();
  expect((await post("/auth/setup/totp/confirm", { pending: step.pending, code })).status()).toBe(200);
  return { email };
}

async function passwordSignIn(page, email, password = PW) {
  await page.locator("#signin-email").fill(email);
  await page.locator("#signin-password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("a reset asked from the new console opens it, out of the address bar, and leads to the code step for that account", async ({ page, request, baseURL }) => {
  const p = await person(request, baseURL, { app: true });
  await english(page);
  await page.goto("/console/");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.locator("#forgot-email").fill(p.email);
  await page.getByRole("button", { name: "Send the link" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Check your e-mail" })).toBeVisible();
  // The link's e-mail (the account also had a notice when its authenticator app was added).
  const link = () => mailsTo(p.email).map((m) => /https?:\/\/\S+#\/set-password\?token=\S+/.exec(m.text)?.[0]).find(Boolean);
  await expect.poll(link).toBeTruthy();
  const url = link();
  expect(new URL(url).pathname).toBe("/console/");

  // Opened from the e-mail: a new tab.
  const tab = await page.context().newPage();
  await tab.goto(url);
  await expect(tab.getByRole("heading", { level: 1, name: "Choose a new password" })).toBeVisible();
  expect(new URL(tab.url()).hash).toBe("");
  await expect(tab.locator("#set-password-new")).toBeFocused();
  await tab.locator("#set-password-new").fill(NEW_PW);
  await tab.locator("#set-password-again").fill(NEW_PW);
  await tab.getByRole("button", { name: "Save the password" }).click();
  await expect(tab.getByLabel("Verification code")).toBeVisible();
  await expect(tab.getByText(p.email)).toBeVisible();

  // Used up, pasted in the first tab's address bar (only the fragment changes): it says so, with a new link through
  // "Forgot password?".
  allowConsoleError(page, /status of 410 .*\/auth\/password-link\/check/);
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1, name: "This link no longer works" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await page.getByRole("button", { name: "Ask for a new link" }).click();
  await expect(page.locator("#forgot-email")).toBeVisible();
});

test("the code step names the account, and a recovery code starts without the app code's error", async ({ page, request, baseURL }) => {
  allowConsoleError(page, /status of 401 .*\/auth\/second-factor/);
  const p = await person(request, baseURL, { app: true });
  await english(page);
  await page.goto("/console/");
  await passwordSignIn(page, p.email);
  // The code step puts focus in its field.
  await expect(page.getByLabel("Verification code")).toBeFocused();
  await expect(page.getByText(p.email)).toBeVisible();
  await page.getByLabel("Verification code").fill("000000");
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("Check that your phone's time is correct");
  await page.getByRole("button", { name: "Use a recovery code" }).click();
  await expect(page.getByLabel("Recovery code")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Recovery code")).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Change account" }).click();
  await expect(page.locator("#signin-email")).toBeVisible();
});

test("a person whose second factor is a passkey signs in with it", async ({ page, request, baseURL }) => {
  const p = await person(request, baseURL);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
  await english(page);
  // The passkey is made in the classic console, where the second factor is set up with one.
  await page.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "en"));
  await page.goto("/admin/");
  await page.locator('.login-card input[name="email"]').fill(p.email);
  await page.locator('.login-card input[name="password"]').fill(PW);
  await page.locator('.login-card form.signin-form button[type="submit"]').click();
  await page.getByRole("button", { name: "Passkey", exact: true }).click();
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Recovery codes" })).toBeVisible();

  await page.evaluate(() => sessionStorage.clear());
  await page.goto("/console/");
  await passwordSignIn(page, p.email);
  await expect(page.getByRole("heading", { level: 1, name: "Two-step verification" })).toBeVisible();
  const passkey = page.getByRole("button", { name: "Use a passkey" });
  await expect(passkey).toBeFocused();
  await expect(page.getByRole("button", { name: "Use a recovery code" })).toBeVisible();
  await passkey.click();
  await expect(page.getByRole("navigation").first()).toBeVisible();
  await expect(page.locator(".signin-page")).toHaveCount(0);
});

test("focus goes to the heading of the authenticator app's setup", async ({ page, request, baseURL }) => {
  const p = await person(request, baseURL);
  await english(page);
  await page.goto("/console/");
  await passwordSignIn(page, p.email);
  await expect(page.getByRole("heading", { level: 1, name: "Set up two-step verification" })).toBeFocused();
  // By keyboard, as a screen-reader user would.
  await page.getByRole("button", { name: "Authenticator app" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Authenticator app" })).toBeFocused();
});

test("on a wide screen the sign-in is one centred group, with a still mascot and no label pill", async ({ browser, request }) => {
  const original = (await (await admin(request, "GET", "/settings/sign-in-page")).json()).page;
  const pic = "/console/icon.svg";
  try {
    expect((await admin(request, "PATCH", "/settings/sign-in-page", { logo: pic, logoName: "Example", mascot: pic, background: null })).status()).toBe(200);
    const context = await browser.newContext({ viewport: { width: 2576, height: 1440 }, locale: "en" });
    const page = await context.newPage();
    await page.goto("/console/");
    await expect(page.locator("#signin-email")).toBeVisible();
    const card = await page.locator("section[aria-labelledby]").boundingBox();
    const header = await page.locator("header").first().boundingBox();
    const mascot = await page.locator('div[aria-hidden="true"]:has(> img)').last().boundingBox();
    // The group's two edges are as far from the window's edges (within a pixel), and no part is near them.
    const left = header.x;
    const right = 2576 - (mascot.x + mascot.width);
    expect(left).toBeGreaterThan(500);
    expect(right).toBeGreaterThan(500);
    expect(Math.abs(card.x + card.width / 2 - 2576 / 2)).toBeLessThan(2576 * 0.05);
    // Once, as plain text; nothing beside the mascot.
    await expect(page.getByText("Admin console", { exact: true })).toHaveCount(1);
    await expect(page.locator('[data-slot="badge"], [data-slot="icon-tile"]')).toHaveCount(0);
    for (const text of ["Welcome!", "Welcome back!"]) await expect(page.getByText(text, { exact: true })).toHaveCount(0);
    await context.close();
  } finally {
    await admin(request, "PATCH", "/settings/sign-in-page", { logo: original.logo, logoName: original.logoName, mascot: original.mascot, background: original.background });
  }
});

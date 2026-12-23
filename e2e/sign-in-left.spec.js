// A sign-in the person leaves while one of its answers is on its way (Back to sign-in, Change account, another step, the
// dialog closed): the answer goes nowhere. Nothing of it is shown or kept in the tab, and a session it opened ends on the
// server. Every request of the sign-in page and of "Sign in again" is met here once.
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { adminKeyForm, allowConsoleError, clearSignInLimits, expect, fromSources, seed, test, title, withTestDatabase } from "./helpers.js";

const PW = "a quiet bookshelf in the corner";
const KEY = "m-ai-a-admin-key";
// The waiting count the console reads by itself: answered here while a test ends a session, so it cannot meet that first.
const WAITING = /\/v1\/admin\/conversations\?handoff=waiting/;
const server = join(import.meta.dirname, "..", "apps", "server");
const otp = await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("otpauth")).href);
const { Secret, TOTP } = otp.TOTP ? otp : otp.default;

test.beforeEach(() => clearSignInLimits());

const code = (secret) => new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, "")) }).generate();
/** A code of theirs not used yet (each counts once: the step used last is forgotten first). */
const freshCode = async (who) => {
  await withTestDatabase((sql) => sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${who.id}`);
  return code(who.secret);
};
const as = (credential) => ({ headers: { authorization: `Bearer ${credential}` } });
const linkFor = async (request, id, purpose = "invite") => {
  const link = await (await request.post(`/v1/admin/users/${id}/password-link`, { ...as(seed().adminKey), data: { purpose, send: false } })).json();
  return new URL(link.url).hash;
};
let made = 0;
/** A person with a password (`password: false`: only invited); `app`: with the authenticator app too, else an owner still has to set a second factor up. */
async function person(request, baseURL, { role = "editor", app = false, password = true } = {}) {
  const email = `left-${Date.now()}-${++made}@example.com`;
  const name = `Person ${made}`;
  const post = async (path, data, headers = { origin: baseURL }) => {
    const res = await request.post(path, { headers, data });
    expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
    return res.json();
  };
  const { id } = await post("/v1/admin/users", { email, role, name }, as(seed().adminKey).headers);
  const who = { id, email, name };
  if (!password) return who;
  const token = new URLSearchParams((await linkFor(request, id)).split("?")[1]).get("token");
  const { pending } = await post("/auth/password-link", { token, password: PW });
  if (!app) return who;
  const { secret } = await post("/auth/setup/totp", { pending });
  await post("/auth/setup/totp/confirm", { pending, code: code(secret) });
  return { ...who, secret };
}

const emailField = (page) => page.locator(".login form.signin-form input[type=email]");
const send = (page) => page.locator(".login form.signin-form button[type=submit]").click();
const type = async (page, who) => {
  await emailField(page).fill(who.email);
  await page.locator('.login input[autocomplete="current-password"]').fill(PW);
};
const open = async (page) => {
  await page.addInitScript(() => localStorage.getItem("m-ai-a-admin-lang") || localStorage.setItem("m-ai-a-admin-lang", "en"));
  await page.goto("/admin/");
};
const signIn = async (page, who) => {
  await type(page, who);
  await send(page);
};
const press = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" }).click();
const kept = (page) => page.evaluate((k) => sessionStorage.getItem(k), KEY);
const named = (page) => page.locator("details.account summary .name");

/** The server has answered `path` (`answered`: with what); the page gets that answer only with `arrive()`. */
async function answerOnItsWay(page, path) {
  let arrive;
  const gate = new Promise((r) => (arrive = r));
  let over;
  const done = new Promise((r) => (over = r));
  let come;
  const answered = new Promise((r) => (come = r));
  let asked = false;
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      // Once, by hand: with `times` the end of one such answer would let go of another one still held.
      if (asked) return route.fallback();
      asked = true;
      const response = await route.fetch();
      come({ json: await response.json().catch(() => null), sentWith: route.request().headers().authorization?.replace("Bearer ", "") });
      await gate;
      await route.fulfill({ response }).catch(() => {});
      over();
    },
  );
  return {
    answered,
    /** And the page has had the time to do something with it. */
    arrive: async () => {
      arrive();
      await done;
      await page.waitForTimeout(400);
    },
  };
}
/** The session a late answer opened: over on the server. */
const isOver = (request, token) => expect.poll(async () => (await request.get("/v1/admin/me", as(token))).status(), "the session it opened").toBe(401);
/** The sign-in page as it was left, and nobody signed in in the tab, also after a reload. */
async function nobody(page) {
  await expect(emailField(page)).toBeVisible();
  await expect(page.locator(".recovery-codes, .totp-setup")).toHaveCount(0);
  expect(await kept(page)).toBeNull();
  await page.reload();
  await expect(emailField(page)).toBeVisible();
}

test("Change account while a code is checked: nobody is signed in, or whoever signed in meanwhile stays", async ({ page, request, baseURL }) => {
  const first = await person(request, baseURL, { role: "owner", app: true });
  const next = await person(request, baseURL);
  await open(page);
  for (const meanwhile of [false, true]) {
    await signIn(page, first);
    await page.locator('input[name="code"]').fill(await freshCode(first));
    const answer = await answerOnItsWay(page, "/auth/second-factor");
    await press(page, "Verify and sign in");
    const { token } = (await answer.answered).json;
    await press(page, "Change account");
    if (meanwhile) {
      await signIn(page, next);
      await expect(named(page)).toHaveText(next.name);
    } else await emailField(page).fill("someone.else@example.com");
    await answer.arrive();
    await isOver(request, token);
    if (meanwhile) {
      await expect(named(page)).toHaveText(next.name);
      await page.reload();
      await expect(named(page)).toHaveText(next.name);
    } else {
      await expect(emailField(page)).toHaveValue("someone.else@example.com");
      await nobody(page);
    }
  }
});

test("Change account while the page asks whose the new session is: nobody is signed in", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL, { role: "owner", app: true });
  await open(page);
  await signIn(page, who);
  await page.locator('input[name="code"]').fill(await freshCode(who));
  const answer = await answerOnItsWay(page, "/v1/admin/me");
  await press(page, "Verify and sign in");
  const { sentWith } = await answer.answered;
  await press(page, "Change account");
  await answer.arrive();
  await isOver(request, sentWith);
  await nobody(page);
});

test("Back to sign-in while the app's key, its first code or «Later» is answered: no key, no recovery codes, nobody signed in", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL, { role: "owner" });
  const promoted = await person(request, baseURL);
  expect((await request.patch(`/v1/admin/users/${promoted.id}`, { ...as(seed().adminKey), data: { role: "admin" } })).status()).toBe(200);
  await open(page);

  await signIn(page, promoted);
  const later = await answerOnItsWay(page, "/auth/setup/postpone");
  await press(page, /^Later/);
  const { token } = (await later.answered).json;
  await press(page, "Back to sign-in");
  await later.arrive();
  await isOver(request, token);
  await nobody(page);

  await signIn(page, who);
  const key = await answerOnItsWay(page, "/auth/setup/totp");
  await press(page, "Authenticator app");
  await key.answered;
  await press(page, "Back to sign-in");
  await key.arrive();
  await nobody(page);

  await signIn(page, who);
  await press(page, "Authenticator app");
  const secret = await page.locator(".totp-setup code.key").innerText();
  await page.locator('input[name="code"]').fill(code(secret));
  const confirmed = await answerOnItsWay(page, "/auth/setup/totp/confirm");
  await press(page, "Confirm");
  const done = (await confirmed.answered).json;
  expect(done.recoveryCodes.length).toBeGreaterThan(0);
  await press(page, "Back to sign-in");
  await confirmed.arrive();
  await isOver(request, done.token);
  await nobody(page);

  // The server had set the app up: they sign in with its code.
  await signIn(page, who);
  await page.locator('input[name="code"]').fill(await freshCode({ ...who, secret }));
  await press(page, "Verify and sign in");
  await expect(named(page)).toHaveText(who.name);
});

test("Back to sign-in while a passkey is made or used: its window does not open, and nobody is signed in", async ({ page, request, baseURL }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
  const asked = [];
  page.on("request", (r) => /^\/auth\/(setup\/)?passkey/.test(new URL(r.url()).pathname) && asked.push(new URL(r.url()).pathname));
  const who = await person(request, baseURL, { role: "owner" });
  await open(page);
  const leftWhile = async (path, start) => {
    await signIn(page, who);
    const answer = await answerOnItsWay(page, path);
    await start();
    const { json } = await answer.answered;
    await press(page, "Back to sign-in");
    await answer.arrive();
    if (json.token) await isOver(request, json.token);
    await nobody(page);
  };
  const make = async () => (await press(page, "Passkey"), await press(page, "Create passkey"));
  await leftWhile("/auth/setup/passkey/options", make);
  // Nothing was asked of the browser, so nothing more was sent.
  expect(asked.splice(0)).toEqual(["/auth/setup/passkey/options"]);
  await leftWhile("/auth/setup/passkey", make);
  asked.splice(0);
  // The server had set it up.
  await leftWhile("/auth/passkey/options", () => press(page, "Use a passkey"));
  expect(asked.splice(0)).toEqual(["/auth/passkey/options"]);
  await leftWhile("/auth/passkey", () => press(page, "Use a passkey"));
  asked.splice(0);

  // Left while the browser's own window is open: what comes out of it is not sent.
  await signIn(page, who);
  await page.evaluate(() => {
    const { credentials } = navigator;
    const get = credentials.get.bind(credentials);
    credentials.get = (options) => new Promise((r) => (window.__touched = r)).then(() => get(options)).finally(() => (window.__closed = true));
  });
  await press(page, "Use a passkey");
  await page.waitForFunction(() => window.__touched);
  await press(page, "Back to sign-in");
  await page.evaluate(() => window.__touched());
  await page.waitForFunction(() => window.__closed);
  await page.waitForTimeout(400);
  expect(asked.splice(0)).toEqual(["/auth/passkey/options"]);
  await nobody(page);

  await signIn(page, who);
  await press(page, "Use a passkey");
  await expect(named(page)).toHaveText(who.name);
});

test("«Forgot password?» while the password, an admin key or the address is answered: the page stays where the person went", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL);
  await open(page);
  const forgot = page.getByRole("heading", { name: "Forgot password?" });

  await type(page, who);
  const password = await answerOnItsWay(page, "/auth/password");
  await send(page);
  const { token } = (await password.answered).json;
  await press(page, "Forgot password?");
  await password.arrive();
  await expect(forgot).toBeVisible();
  await isOver(request, token);
  expect(await kept(page)).toBeNull();
  await press(page, "Back to sign-in");
  await nobody(page);

  const form = await adminKeyForm(page);
  await form.locator("input").fill(seed().adminKey);
  const key = await answerOnItsWay(page, "/v1/admin/me");
  await form.locator('button[type="submit"]').click();
  await key.answered;
  await press(page, "Forgot password?");
  await key.arrive();
  await expect(forgot).toBeVisible();
  expect(await kept(page)).toBeNull();
  // The key itself works as before.
  expect((await request.get("/v1/admin/me", as(seed().adminKey))).status()).toBe(200);

  await page.locator(".login input[type=email]").fill(who.email);
  const sent = await answerOnItsWay(page, "/auth/forgot-password");
  await press(page, "Send the link");
  await sent.answered;
  await press(page, "Back to sign-in");
  await expect(emailField(page)).toBeVisible();
  await sent.arrive();
  await expect(page.getByRole("heading", { name: "Check your e-mail" })).toHaveCount(0);
  await nobody(page);
});

test("a set-password link that is left, or another one opened, before its answer: nobody is signed in, and the second link's page stays", async ({ page, request, baseURL }) => {
  const [first, second] = [await person(request, baseURL, { password: false }), await person(request, baseURL, { password: false })];
  await open(page);
  await expect(emailField(page)).toBeVisible();
  const go = (hash) => page.evaluate((h) => void (location.hash = h), hash);

  const check = await answerOnItsWay(page, "/auth/password-link/check");
  await go(await linkFor(request, first.id));
  await check.answered;
  await go(await linkFor(request, second.id));
  const whose = page.locator('.login input[name="email"]');
  await expect(whose).toHaveValue(second.email);
  await check.arrive();
  await expect(whose).toHaveValue(second.email);

  await page.locator('input[name="password"]').fill(PW);
  await page.locator('input[name="again"]').fill(PW);
  const saved = await answerOnItsWay(page, "/auth/password-link");
  await press(page, "Activate the account");
  const { token } = (await saved.answered).json;
  await press(page, "Back to sign-in");
  await saved.arrive();
  await isOver(request, token);
  await nobody(page);
  // The password was saved.
  await signIn(page, second);
  await expect(named(page)).toHaveText(second.name);
});

test("an admin key sent while the password is answered: the tab is the key's", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL);
  await open(page);
  await type(page, who);
  const password = await answerOnItsWay(page, "/auth/password");
  await send(page);
  const { token } = (await password.answered).json;
  const form = await adminKeyForm(page);
  await form.locator("input").fill(seed().adminKey);
  const key = await answerOnItsWay(page, "/v1/admin/me");
  await form.locator('button[type="submit"]').click();
  await key.answered;
  await password.arrive();
  await isOver(request, token);
  await expect(emailField(page)).toBeVisible();
  await expect(page.locator(".login .notice")).toHaveCount(0);
  await key.arrive();
  await expect(named(page)).toHaveText("seed");
  expect(await kept(page)).toBe(seed().adminKey);
});

test("«Sign in again» closed, or Back in it, while a code is checked: the tab still asks, and what was typed is kept", async ({ page, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of 401/);
  const who = await person(request, baseURL, { role: "owner", app: true });
  await open(page);
  await signIn(page, who);
  await page.locator('input[name="code"]').fill(await freshCode(who));
  await press(page, "Verify and sign in");
  await expect(title(page)).toBeVisible();
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toBeVisible();
  await page.route(WAITING, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${who.id}`);
  const asks = () => page.evaluate(() => import("/admin/lib/auth.js").then(({ askToSignInAgain }) => askToSignInAgain()));
  await page.evaluate(() => import("/admin/lib/ui.js").then(({ api }) => api("GET", "/me")).catch(() => {}));
  const dlg = page.getByRole("dialog", { name: "Sign in again" });
  if (!(await dlg.isVisible())) await asks();

  for (const leave of ["Back", "Close"]) {
    await dlg.locator('input[autocomplete="current-password"]').fill(PW);
    await dlg.locator("form.signin-form button[type=submit]").click();
    await dlg.locator('input[name="code"]').fill(await freshCode(who));
    const answer = await answerOnItsWay(page, "/auth/second-factor");
    await dlg.getByRole("button", { name: "Verify and sign in" }).click();
    const { token } = (await answer.answered).json;
    await dlg.getByRole("button", { name: leave, exact: true }).click();
    await answer.arrive();
    await isOver(request, token);
    expect(await kept(page), leave).toBeNull();
    if (leave === "Back") await expect(dlg.locator('input[autocomplete="current-password"]')).toBeVisible();
    else await expect(dlg).toHaveCount(0);
  }
  await asks();
  await dlg.locator('input[autocomplete="current-password"]').fill(PW);
  await dlg.locator("form.signin-form button[type=submit]").click();
  await dlg.locator('input[name="code"]').fill(await freshCode(who));
  await dlg.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(dlg).toHaveCount(0);
  await expect(named(page)).toHaveText(who.name);
  expect(await kept(page)).toMatch(/^ga_cs_/);
});

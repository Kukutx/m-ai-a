// A sign-in the person leaves while one of its answers is on its way (Back to sign-in, Change account, another step, the
// dialog closed): the answer goes nowhere. Nothing of it is shown or kept in the tab, and a session it opened ends on the
// server. Every request of the sign-in page and of "Sign in again" is met here once. And whoever stays gets in: with a
// second way pressed while the first is answered, and with a server too busy to say whose the new session is. So does
// whoever opens the console while signed in: only a refusal ends their sign-in, never a server that does not answer.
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
/**
 * Keeps in the page what it asked for (`__sent`: paths, and "window" for the browser's passkey window) and which answers
 * it has read (`__read`: a turn later, when the page has done what it does with them): a test waits for that, not for some
 * time, before it says that nothing happened.
 */
const watched = (page) =>
  page.addInitScript(() => {
    const real = window.fetch;
    window.__sent = [];
    window.__read = [];
    window.fetch = async (...args) => {
      const path = new URL(args[0]?.url ?? args[0], location.href).pathname;
      window.__sent.push(path);
      const res = await real(...args);
      const read = () => void setTimeout(() => window.__read.push(path));
      if (res.status === 202 || res.status === 204) read();
      else {
        const json = res.json.bind(res);
        res.json = () => json().finally(read);
      }
      return res;
    };
    const { credentials } = navigator;
    for (const ask of ["create", "get"]) {
      const real = credentials[ask].bind(credentials);
      credentials[ask] = (options) => (window.__sent.push("window"), real(options));
    }
  });
/** What the page asked for since it was loaded, of these. */
const sent = (page, which) => page.evaluate((source) => window.__sent.filter((path) => new RegExp(source).test(path)), which.source);
const open = async (page) => {
  await watched(page);
  await page.addInitScript(() => localStorage.getItem("m-ai-a-admin-lang") || localStorage.setItem("m-ai-a-admin-lang", "en"));
  await page.goto("/admin/");
};
const signIn = async (page, who) => {
  await type(page, who);
  await send(page);
};
/** The sign-in page again, with nobody signed in: from a page that asks for nothing, so no request of the console's comes back refused. */
const afresh = async (page) => {
  await page.goto("/healthz");
  await page.evaluate(() => sessionStorage.clear());
  await page.goto("/admin/");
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
    /** And the page has done with it what it does. */
    arrive: async () => {
      const before = await page.evaluate((p) => window.__read.filter((x) => x === p).length, path);
      arrive();
      await done;
      await page.waitForFunction(([p, n]) => window.__read.filter((x) => x === p).length > n, [path, before]);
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

/** A device that has passkeys and confirms by itself. */
async function passkeyDevice(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
}
const PASSKEY = /^window$|\/passkey/;

test("Back to sign-in while a passkey is made or used: its window does not open, and nobody is signed in", async ({ page, request, baseURL }) => {
  await passkeyDevice(page);
  const who = await person(request, baseURL, { role: "owner" });
  await open(page);
  const leftWhile = async (path, start) => {
    await signIn(page, who);
    const answer = await answerOnItsWay(page, path);
    await start();
    const { json } = await answer.answered;
    await press(page, "Back to sign-in");
    await answer.arrive();
    const asked = await sent(page, PASSKEY);
    if (json.token) await isOver(request, json.token);
    await nobody(page);
    return asked;
  };
  const make = async () => (await press(page, "Passkey"), await press(page, "Create passkey"));
  // Nothing is asked of the browser.
  expect(await leftWhile("/auth/setup/passkey/options", make)).toEqual(["/auth/setup/passkey/options"]);
  await leftWhile("/auth/setup/passkey", make);
  // The server had set it up.
  expect(await leftWhile("/auth/passkey/options", () => press(page, "Use a passkey"))).toEqual(["/auth/passkey/options"]);
  await leftWhile("/auth/passkey", () => press(page, "Use a passkey"));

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
  // It would be sent in the same turn.
  expect(await sent(page, PASSKEY)).toEqual(["/auth/passkey/options", "window"]);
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

/** Someone in the console whose session ended: at "Sign in again" (`dlg`); `asks()` opens it once more. */
async function atSignInAgain(page, request, baseURL) {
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
  return { who, dlg, asks };
}

test("«Sign in again» closed, or Back in it, while a code is checked: the tab still asks, and what was typed is kept", async ({ page, request, baseURL }) => {
  const { who, dlg, asks } = await atSignInAgain(page, request, baseURL);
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
  // With a busy server it waits in the dialog.
  const server = await busyServer(page);
  await dlg.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(waiting(dlg)).toBeVisible();
  expect(await kept(page)).toBeNull();
  server.answers();
  await expect(dlg).toHaveCount(0);
  await expect(named(page)).toHaveText(who.name);
  expect(await kept(page)).toMatch(/^ga_cs_/);
});

test("«Sign in again» closed: an answer that comes before the dialog has left the page goes nowhere either", async ({ page, request, baseURL }) => {
  const { who, dlg } = await atSignInAgain(page, request, baseURL);
  await dlg.locator('input[autocomplete="current-password"]').fill(PW);
  await dlg.locator("form.signin-form button[type=submit]").click();
  await dlg.locator('input[name="code"]').fill(await freshCode(who));
  const answer = await answerOnItsWay(page, "/auth/second-factor");
  await dlg.getByRole("button", { name: "Verify and sign in" }).click();
  const { token } = (await answer.answered).json;
  // The browser says a frame later that a dialog closed: here it does not come at all.
  await page.evaluate(() => document.querySelector("dialog.sign-in-again").addEventListener("close", (e) => e.stopImmediatePropagation(), true));
  await dlg.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("dialog.sign-in-again:not([open])")).toHaveCount(1);
  await answer.arrive();
  await isOver(request, token);
  expect(await kept(page)).toBeNull();
});

test("a second way pressed while a code, a passkey or «Later» is answered is not sent: the right answer signs in", async ({ page, request, baseURL }) => {
  await passkeyDevice(page);
  // The code, then the passkey.
  const both = await person(request, baseURL, { role: "owner", app: true });
  await open(page);
  await withTestDatabase((sql) => sql`INSERT INTO console_passkeys (id, user_id, credential_id, public_key, rp_id, name) VALUES (${"pk_" + both.id}, ${both.id}, ${Buffer.from(both.id).toString("base64url")}, ${Buffer.from("00", "hex")}, 'localhost', 'Laptop')`);
  await signIn(page, both);
  await page.locator('input[name="code"]').fill(await freshCode(both));
  const checked = await answerOnItsWay(page, "/auth/second-factor");
  await press(page, "Verify and sign in");
  await checked.answered;
  await press(page, "Use a passkey");
  expect(await sent(page, PASSKEY)).toEqual([]);
  await checked.arrive();
  await expect(named(page)).toHaveText(both.name);

  // The code while the passkey's window is open: what comes out of the window changes nothing.
  await afresh(page);
  await signIn(page, both);
  await page.evaluate(() => {
    const bytes = new ArrayBuffer(8);
    const credential = { id: "AA", rawId: bytes, type: "public-key", response: { authenticatorData: bytes, clientDataJSON: bytes, signature: bytes, userHandle: null }, getClientExtensionResults: () => ({}) };
    navigator.credentials.get = () => new Promise((r) => (window.__touched = () => r(credential))).finally(() => (window.__closed = true));
  });
  await press(page, "Use a passkey");
  await page.waitForFunction(() => window.__touched);
  await page.locator('input[name="code"]').fill(await freshCode(both));
  const meanwhile = await answerOnItsWay(page, "/auth/second-factor");
  await press(page, "Verify and sign in");
  await meanwhile.answered;
  await page.evaluate(() => window.__touched());
  await page.waitForFunction(() => window.__closed);
  await press(page, "Use a passkey");
  expect(await sent(page, PASSKEY)).toEqual(["/auth/passkey/options"]);
  await meanwhile.arrive();
  await expect(named(page)).toHaveText(both.name);

  // A wrong code leaves the passkey free again.
  await afresh(page);
  await signIn(page, both);
  await page.locator('input[name="code"]').fill("000000");
  allowConsoleError(page, /status of 401 .*\/auth\/second-factor/);
  await press(page, "Verify and sign in");
  await expect(page.locator(".login .notice")).toBeVisible();
  await press(page, "Use a passkey");
  await expect.poll(() => sent(page, PASSKEY)).toContain("/auth/passkey/options");

  // The passkey, then a recovery code: the code is not used up.
  const key = await person(request, baseURL, { role: "owner" });
  await afresh(page);
  await signIn(page, key);
  await press(page, "Passkey");
  await press(page, "Create passkey");
  const recovery = await page.locator(".recovery-codes li").first().innerText();
  await page.getByLabel("I have saved them").check();
  await press(page, "Continue");
  await expect(named(page)).toHaveText(key.name);
  await afresh(page);
  await signIn(page, key);
  const touched = await answerOnItsWay(page, "/auth/passkey");
  await press(page, "Use a passkey");
  await touched.answered;
  await press(page, "Use a recovery code");
  await page.locator('input[name="recovery"]').fill(recovery);
  await press(page, "Verify and sign in");
  expect(await sent(page, /second-factor/)).toEqual([]);
  await touched.arrive();
  await expect(named(page)).toHaveText(key.name);

  // «Later», then the app or a passkey.
  const promoted = await person(request, baseURL);
  expect((await request.patch(`/v1/admin/users/${promoted.id}`, { ...as(seed().adminKey), data: { role: "admin" } })).status()).toBe(200);
  await afresh(page);
  await signIn(page, promoted);
  const later = await answerOnItsWay(page, "/auth/setup/postpone");
  await press(page, /^Later/);
  await later.answered;
  await press(page, "Authenticator app");
  await press(page, "Passkey");
  expect(await sent(page, /\/auth\/setup\//)).toEqual(["/auth/setup/postpone"]);
  await later.arrive();
  await expect(named(page)).toHaveText(promoted.name);
});

/** The server does not say who is signed in: with these answers one after the other, the last one until `answers()`. */
async function busyServer(page, how = [503]) {
  let busy = true;
  let asked = 0;
  allowConsoleError(page, /status of (429|500|503) .*\/v1\/admin\/me|net::ERR_FAILED/);
  await page.route(
    (url) => url.pathname === "/v1/admin/me",
    (route) => {
      const status = how[Math.min(asked, how.length - 1)];
      if (!busy || status === null) return route.fallback();
      asked++;
      return status === 0 ? route.abort() : route.fulfill({ status, json: { error: { code: status === 503 ? "busy" : "internal_error", message: "not now" } } });
    },
  );
  return { answers: () => (busy = false), asked: () => asked };
}
const WAITS = /^The server is not answering yet\. Your sign-in goes on by itself/;
/** The page says that it waits (the same words are read out from a line nobody sees). */
const waiting = (scope) => scope.locator(".loading").filter({ hasText: WAITS });
const readOut = (page) => page.locator('[role="status"][aria-live]').filter({ hasText: WAITS });

test("a right sign-in while the server is busy: it goes on by itself or once the page is loaded again, and ends with Back", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL);
  await open(page);
  /** Signs in with a server that is busy until it is told to answer; the session it opened. */
  const waits = async () => {
    const server = await busyServer(page);
    const opened = page.waitForResponse((r) => new URL(r.url()).pathname === "/auth/password");
    await signIn(page, who);
    const { token } = await (await opened).json();
    await expect(waiting(page)).toBeVisible();
    // The tab takes it only once it knows whose it is.
    expect(await kept(page)).toBeNull();
    return { ...server, token };
  };
  const signedIn = async (token) => {
    await expect(named(page)).toHaveText(who.name);
    expect(await kept(page)).toBe(token);
  };

  // A moment of it, of each kind: the page does not even say so.
  for (const how of [[429, 0, null], [500, null]]) {
    const moment = await busyServer(page, how);
    await signIn(page, who);
    await expect(named(page)).toHaveText(who.name);
    expect(moment.asked()).toBe(how.length - 1);
    await afresh(page);
  }

  const first = await waits();
  first.answers();
  await signedIn(first.token);
  await afresh(page);

  const left = await waits();
  // A page the browser keeps as it is and shows again still waits.
  const goes = (type) => page.evaluate((t) => void window.dispatchEvent(new PageTransitionEvent(t, { persisted: true })), type);
  await goes("pagehide");
  expect(await kept(page)).toBe(left.token);
  await goes("pageshow");
  expect(await kept(page)).toBeNull();
  await press(page, "Back to sign-in");
  await expect(emailField(page)).toHaveValue(who.email);
  left.answers();
  await isOver(request, left.token);
  await nobody(page);

  const again = await waits();
  again.answers();
  await page.reload();
  await signedIn(again.token);
});

test("a password chosen from an invitation while the server is busy: the page loaded again goes on, and says nothing of the used link", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL, { password: false });
  await open(page);
  // Also with nobody who has a password yet, when the page offers the admin key first.
  await expect(page.locator(".login")).toBeVisible();
  const server = await busyServer(page);
  await page.evaluate((h) => void (location.hash = h), await linkFor(request, who.id));
  await page.locator('input[name="password"]').fill(PW);
  await page.locator('input[name="again"]').fill(PW);
  await press(page, "Activate the account");
  await expect(waiting(page)).toBeVisible();
  server.answers();
  await page.reload();
  await expect(named(page)).toHaveText(who.name);
  await expect(page.getByText("This link no longer works")).toHaveCount(0);
});

test("a right sign-in with a server that never answers whose it is ends after two minutes; one that is refused, at once", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL);
  await page.clock.install();
  await open(page);
  const server = await busyServer(page);
  const signsIn = async () => {
    const opened = page.waitForResponse((r) => new URL(r.url()).pathname === "/auth/password");
    await signIn(page, who);
    return (await (await opened).json()).token;
  };
  const token = await signsIn();
  await expect(waiting(page)).toBeVisible();
  await expect(readOut(page)).toHaveCount(1);
  // Until then it keeps asking.
  for (const when of ["after 50 seconds", "after 100"]) {
    const asked = server.asked();
    await page.clock.fastForward(50_000);
    await expect.poll(server.asked, when).toBeGreaterThan(asked);
  }
  await expect(waiting(page)).toBeVisible();
  await page.clock.fastForward(25_000);
  await expect(page.locator(".login .notice.error")).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
  await isOver(request, token);
  server.answers();
  // Only the way back is left.
  await press(page, "Back to sign-in");
  await nobody(page);

  allowConsoleError(page, /status of 403 .*\/v1\/admin\/me/);
  let refused = 0;
  await page.route((url) => url.pathname === "/v1/admin/me", (route) => (refused++ ? route.fallback() : route.fulfill({ status: 403, json: { error: { code: "forbidden", message: "no" } } })));
  const second = await signsIn();
  // All they typed was right: what ended is this sign-in.
  await expect(page.locator(".login .notice.error")).toHaveText(/This sign-in has expired\. Start again\./);
  await isOver(request, second);
  expect(refused).toBe(1);
  await nobody(page);
});

/** The server never answers who is signed in, until `answers()`: what was asked before stays without an answer. */
async function silentServer(page) {
  let silent = true;
  let asked = 0;
  await page.route(
    (url) => url.pathname === "/v1/admin/me",
    (route) => {
      if (!silent) return route.fallback();
      asked++;
    },
  );
  return { answers: () => (silent = false), asked: () => asked };
}

for (const [how, answers] of [["503", [503]], ["429", [429]], ["no connection", [0]]])
  test(`the console opened while the server is busy (${how}) stays signed in: it says so, and goes on by itself where the person was`, async ({ page, request, baseURL }) => {
    const who = await person(request, baseURL);
    await open(page);
    await signIn(page, who);
    await expect(named(page)).toHaveText(who.name);
    const token = await kept(page);
    await page.goto("/admin/#/account");
    await expect(title(page)).toHaveText("My account");
    const server = await busyServer(page, answers);
    await page.reload();
    await expect(waiting(page)).toBeVisible({ timeout: 10_000 });
    await expect(readOut(page)).toHaveCount(1);
    expect(await kept(page)).toBe(token);
    server.answers();
    await expect(title(page)).toHaveText("My account", { timeout: 15_000 });
    await expect(named(page)).toHaveText(who.name);
    expect(await kept(page)).toBe(token);
  });

test("the console opened while the server is busy: a moment of it is not even said, a sign-in that ended meanwhile ends there, and Back to sign-in is a sign-out", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL);
  await open(page);
  await signIn(page, who);
  await expect(named(page)).toHaveText(who.name);
  const moment = await busyServer(page, [503, 500, null]);
  await page.reload();
  await expect(named(page)).toHaveText(who.name);
  expect(moment.asked()).toBe(2);

  const token = await kept(page);
  const left = await busyServer(page);
  // Whose alerts this browser shows.
  const alertsOf = () => page.evaluate(() => localStorage.getItem("m-ai-a-admin-alerts-owner"));
  await page.evaluate(() => localStorage.setItem("m-ai-a-admin-alerts-owner", "ten_a:usr_a"));
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 10_000 });
  expect(await alertsOf()).toBe("ten_a:usr_a");
  await press(page, "Back to sign-in");
  await expect(emailField(page)).toBeVisible();
  await expect.poll(alertsOf).toBeNull();
  expect(await kept(page)).toBeNull();
  await isOver(request, token);
  left.answers();
  await nobody(page);

  allowConsoleError(page, /status of 401 .*\/v1\/admin\/me/);
  await signIn(page, who);
  await expect(named(page)).toHaveText(who.name);
  const ends = await busyServer(page);
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 10_000 });
  await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${who.id}`);
  ends.answers();
  await expect(emailField(page)).toBeVisible({ timeout: 15_000 });
  await nobody(page);
});

test("a sign-in that ended, while the ways to sign in cannot be read: the sign-in page says so, with the admin key at hand, and promises nothing", async ({ page }) => {
  allowConsoleError(page, /status of (401|503) /);
  await open(page);
  await page.evaluate((k) => sessionStorage.setItem(k, "ga_cs_over"), KEY);
  await page.route("**/auth/methods", (route) => route.fulfill({ status: 503, contentType: "text/html", body: "<h1>busy</h1>" }));
  await page.reload();
  await expect(page.locator(".login .notice.warn")).toContainText("Your session ended", { timeout: 15_000 });
  await expect(page.locator(".login").getByText("The ways to sign in could not be loaded.")).toBeVisible({ timeout: 15_000 });
  await page.locator(".login details.other-ways summary").click();
  await expect(page.locator('.login input[name="adminKey"]')).toBeVisible();
  // Longer than the page waits before it would say so.
  await page.waitForTimeout(4000);
  await expect(page.getByText(/goes on by itself|may still be signed in/)).toHaveCount(0);
  await expect(page.locator('.login input[name="adminKey"]')).toBeVisible();
});

test("without the new console, a tab that may have been on the browser's session says so and names no page that is not there", async ({ page }) => {
  await open(page);
  // As a tab kept it while the new console was on.
  await page.evaluate(() => sessionStorage.setItem("m-ai-a-admin-cookie", "1"));
  allowConsoleError(page, /status of (404|503) /);
  await page.route("**/auth/methods", (route) => route.fulfill({ status: 503, contentType: "text/html", body: "<h1>busy</h1>" }));
  await page.reload();
  await page.getByRole("button", { name: "Back to sign-in" }).click({ timeout: 20_000 });
  const notice = page.locator(".login .notice.warn");
  await expect(notice).toHaveText("This browser may still be signed in. Before you leave this computer, open the console again and, if it opens, sign out.");
  await expect(notice.getByRole("link")).toHaveCount(0);
  expect((await page.request.get("/console/")).status()).toBe(404);
});

for (const status of [401, 403])
  test(`a page with ${status} in the place of whose a right sign-in is: it waits as for a busy server, and goes on`, async ({ page, request, baseURL }) => {
    const who = await person(request, baseURL);
    await open(page);
    allowConsoleError(page, new RegExp(`status of ${status} `));
    let inFront = true;
    await page.route("**/v1/admin/me", (route) => (inFront ? route.fulfill({ status, contentType: "text/html", body: "<h1>Not here</h1>" }) : route.fallback()));
    await signIn(page, who);
    await expect(waiting(page)).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".login .notice.error")).toHaveCount(0);
    inFront = false;
    await expect(named(page)).toHaveText(who.name, { timeout: 15_000 });
  });

test("a page with 403 in the place of who is signed in ends no sign-in: the console opened waits, and goes on", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL);
  await open(page);
  await signIn(page, who);
  await expect(named(page)).toHaveText(who.name);
  allowConsoleError(page, /status of 403 /);
  let inFront = true;
  await page.route("**/v1/admin/me", (route) => (inFront ? route.fulfill({ status: 403, contentType: "text/html", body: "<h1>Not here</h1>" }) : route.fallback()));
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 10_000 });
  inFront = false;
  await expect(named(page)).toHaveText(who.name, { timeout: 15_000 });
});

test("a server that takes the question and never answers it counts as busy, at a sign-in and when the console is opened", async ({ page, request, baseURL }) => {
  const who = await person(request, baseURL);
  await page.clock.install();
  await open(page);
  const first = await silentServer(page);
  await signIn(page, who);
  await expect.poll(first.asked).toBe(1);
  await expect(waiting(page)).toHaveCount(0);
  await page.clock.fastForward(5_500);
  await expect(waiting(page)).toBeVisible();
  first.answers();
  await page.clock.fastForward(16_000);
  await page.clock.fastForward(1_000);
  await expect(named(page)).toHaveText(who.name);

  const token = await kept(page);
  const again = await silentServer(page);
  await page.reload();
  await expect.poll(again.asked).toBe(1);
  await page.clock.fastForward(3_500);
  await expect(waiting(page)).toBeVisible();
  expect(await kept(page)).toBe(token);
  again.answers();
  await page.clock.fastForward(16_000);
  await page.clock.fastForward(1_000);
  await expect(named(page)).toHaveText(who.name);
  expect(await kept(page)).toBe(token);
});

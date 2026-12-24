// The new console's session is the browser's (ADR 0008), in every mode that serves it: a reload and a new tab are still
// signed in, signing out in one tab ends the others, and no page can read the session. First with an admin key against
// the preview (e2e/preview.js); then the provider's console (CONSOLE_PREVIEW=platform: a server of its own started here,
// with the real platform API): an operator's first sign-in from their invitation, a customer entered with a code in a
// tab of its own that survives a reload, goes on when the same operator signs in again and ends with the operator's
// session, text typed in a tab while another one signs out, an operator who signs in to the classic console and is at the
// customers with that one sign-in (or, when it cannot move, opens them in another tab), an operator's own account in the
// classic console, and a customer's person, who gets no session there and goes on in the classic console.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allowConsoleError, clearSignInLimits, expect, nextKeyField, printed, seed, test, title, withTestDatabase } from "./helpers.js";
import { platform, preview } from "./preview.js";

const PW = "a quiet bookshelf in the corner";
const server = join(import.meta.dirname, "..", "apps", "server");
const otp = await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("otpauth")).href);
const { Secret, TOTP } = otp.TOTP ? otp : otp.default;

const COOKIE = "ga_console";
const consoleCookie = async (context) => (await context.cookies()).find((c) => c.name === COOKIE);
/** Everything the page's own scripts can read of the browser's storage. */
const readable = (page) => page.evaluate(() => [...Object.entries(localStorage), ...Object.entries(sessionStorage), ["cookie", document.cookie]].map((e) => e.join("=")).join(" "));
const signInField = (page) => page.getByLabel("E-mail");
/** Whether the server finds a session in this browser: a cookie whose session is over opens nothing. */
const isSignedIn = async (context) => (await (await context.request.get("/auth/console-session", { headers: { "x-m-ai-a-console": "1" } })).json()).session !== null;
/** The server has answered `path`; the browser gets that answer, with its cookie, only with `arrive()`. */
async function answerOnItsWay(page, path) {
  const context = page.context();
  let arrive = () => {};
  const gate = new Promise((r) => (arrive = r));
  let over = () => {};
  const done = new Promise((r) => (over = r));
  let come = () => {};
  const answered = new Promise((r) => (come = r));
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      // Asking from here puts the answer's cookie in the browser at once: its cookies are as before until it arrives.
      const before = await context.cookies();
      const response = await route.fetch();
      await context.clearCookies();
      await context.addCookies(before);
      come();
      await gate;
      // A request the page has stopped takes no answer.
      await route.fulfill({ response }).catch(() => {});
      over();
    },
    { times: 1 },
  );
  return { answered, arrive: () => (arrive(), done) };
}

test.describe("a session of the browser, with an admin key", () => {
  test.beforeEach(() => clearSignInLimits(preview.database));

  test("a reload and a new tab are still signed in; signing out in one ends both", async ({ page, context }) => {
    await page.goto("/console/widgets");
    const field = await nextKeyField(page);
    await field.fill(seed(preview.state).adminKey);
    await field.press("Enter");
    const widgets = (p) => p.getByRole("heading", { name: "Widgets", level: 1 });
    await expect(widgets(page)).toBeVisible();

    const cookie = await consoleCookie(context);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/", expires: -1 });
    expect(await readable(page)).not.toMatch(/ga_admin_|ga_c[cs]_|[A-Za-z0-9_-]{32,}/);

    await page.reload();
    await expect(widgets(page)).toBeVisible();
    const second = await context.newPage();
    await second.goto("/console/widgets");
    await expect(widgets(second)).toBeVisible();

    await second.getByRole("button", { name: /Key ·/ }).click();
    await second.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(second.locator("#signin-key")).toBeAttached();
    // The other tab, not touched: its pages are gone too.
    await expect(page.locator("#signin-key")).toBeAttached();
    await expect(widgets(page)).toHaveCount(0);
    expect(await consoleCookie(context)).toBeUndefined();
    await page.reload();
    await expect(page.locator("#signin-key")).toBeAttached();
  });
});

test.describe("a sign-in the person leaves while its last answer is on its way", () => {
  test.beforeEach(() => clearSignInLimits(preview.database));

  const code = (secret) => new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();
  /** A code of theirs not used yet (each counts once: the step used last is forgotten first). */
  const freshCode = async (who) => {
    await withTestDatabase((sql) => sql`UPDATE console_users SET totp_last_step = NULL WHERE email = ${who.email}`, preview.database);
    return code(who.secret);
  };
  let made = 0;
  /** A person of this console with a password; `app`: with the authenticator app too, else an owner still has to set it up; `invited`: only their link. */
  const person = async (request, baseURL, { name, role, app = false, invited = false }) => {
    const email = `left-${Date.now()}-${++made}@example.com`;
    const post = async (path, data, headers = { origin: baseURL }) => {
      const res = await request.post(path, { headers, data });
      expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
      return res.json();
    };
    const admin = { authorization: `Bearer ${seed(preview.state).adminKey}` };
    const { id } = await post("/v1/admin/users", { email, role, name }, admin);
    const link = await post(`/v1/admin/users/${id}/password-link`, { purpose: "invite", send: false }, admin);
    if (invited) return { email, name, link: new URL(link.url).hash };
    const { pending } = await post("/auth/password-link", { token: new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token"), password: PW });
    if (!app) return { email, name };
    const { secret } = await post("/auth/setup/totp", { pending });
    const who = { email, name, secret: secret.replace(/\s/g, "") };
    await post("/auth/setup/totp/confirm", { pending, code: code(who.secret) });
    return who;
  };
  const signIn = async (page, who) => {
    await signInField(page).fill(who.email);
    await page.getByLabel("Password", { exact: true }).fill(PW);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  const theirs = (page, who) => page.getByRole("button", { name: new RegExp(who.name) }).first();
  /** The page asks the server whose session the browser has, as when it is looked at again. */
  const lookedAt = async (page) => {
    const told = page.waitForResponse("**/v1/admin/session/keep-alive");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect((await told).status()).toBeLessThan(300);
  };

  test("Back to sign-in while the app's first code is checked: no recovery codes and nobody signed in; the app counts from then on", async ({ page, context, request, baseURL }) => {
    const who = await person(request, baseURL, { name: "Ada Neri", role: "owner" });
    await page.goto("/console/");
    await signIn(page, who);
    await page.getByRole("button", { name: "Authenticator app" }).click();
    who.secret = ((await page.locator("code").first().textContent()) ?? "").replace(/\s/g, "");
    await page.getByLabel("Enter the 6-digit code it shows").fill(code(who.secret));
    const answer = await answerOnItsWay(page, "/auth/setup/totp/confirm");
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await answer.answered;
    // The form is on screen some milliseconds before the browser has stopped the request: the answer comes after that.
    const stopped = page.waitForEvent("requestfailed", (r) => new URL(r.url()).pathname === "/auth/setup/totp/confirm");
    await page.getByRole("button", { name: "Back to sign-in" }).click();
    await expect(signInField(page)).toBeVisible();
    await stopped;
    await answer.arrive();
    await page.waitForTimeout(500);
    await expect(page.getByRole("list", { name: "Recovery codes" })).toHaveCount(0);
    await expect(signInField(page)).toBeVisible();
    await expect.poll(() => consoleCookie(context)).toBeUndefined(); // the page ends that session with a request of its own
    await page.reload();
    await expect(signInField(page)).toBeVisible();

    // The server had set the app up: they sign in with its code.
    await signIn(page, who);
    await page.getByLabel("Verification code").fill(await freshCode(who));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(theirs(page, who)).toBeVisible();
  });

  test("Change account when the page could not ask who signed in, or a link opened over the recovery codes: their session ends, also for a reload", async ({ page, context, request, baseURL }) => {
    const first = await person(request, baseURL, { name: "Ada Neri", role: "owner", app: true });
    const next = await person(request, baseURL, { name: "Bea Costa", role: "owner" });
    const invited = await person(request, baseURL, { name: "Carla Riva", role: "editor", invited: true });
    allowConsoleError(page, /status of 500 .*\/v1\/admin\/me/);
    await page.goto("/console/");
    await page.route("**/v1/admin/me", (route) => route.fulfill({ status: 500, json: {} }));
    await signIn(page, first);
    await page.getByLabel("Verification code").fill(await freshCode(first));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await consoleCookie(context)).toBeDefined();
    await page.unroute("**/v1/admin/me");
    await page.getByRole("button", { name: "Change account" }).click();
    await expect.poll(() => isSignedIn(context)).toBe(false);
    await page.reload();
    await expect(signInField(page)).toBeVisible();

    await signIn(page, next);
    await page.getByRole("button", { name: "Authenticator app" }).click();
    await page.getByLabel("Enter the 6-digit code it shows").fill(code(((await page.locator("code").first().textContent()) ?? "").replace(/\s/g, "")));
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(page.getByRole("list", { name: "Recovery codes" })).toBeVisible();
    expect(await consoleCookie(context)).toBeDefined();
    await page.evaluate((hash) => void (location.hash = hash), invited.link);
    await expect(page.getByRole("heading", { name: "Activate your account" })).toBeVisible();
    await expect.poll(() => isSignedIn(context)).toBe(false);
    await page.getByRole("button", { name: "Back to sign-in" }).click();
    await page.reload();
    await expect(signInField(page)).toBeVisible();
  });

  test("a page with 401 in the place of whose the session is, once the recovery codes are saved: they stay, and Continue goes on once the server answers", async ({ page, context, request, baseURL }) => {
    const who = await person(request, baseURL, { name: "Ada Neri", role: "owner" });
    await page.goto("/console/");
    await signIn(page, who);
    await page.getByRole("button", { name: "Authenticator app" }).click();
    await page.getByLabel("Enter the 6-digit code it shows").fill(code(((await page.locator("code").first().textContent()) ?? "").replace(/\s/g, "")));
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    const codes = page.getByRole("list", { name: "Recovery codes" });
    await page.getByText("I have saved them").click();
    allowConsoleError(page, /status of 401 |^pageerror: /);
    await page.route("**/v1/admin/me", (route) => route.fulfill({ status: 401, contentType: "text/html", body: "<h1>Not here</h1>" }));
    const goOn = page.getByRole("button", { name: "Continue" });
    const refused = page.waitForResponse("**/v1/admin/me");
    await goOn.click();
    await refused;
    await page.waitForTimeout(1000);
    await expect(codes).toBeVisible();
    await expect(signInField(page)).toHaveCount(0);
    expect(await isSignedIn(context)).toBe(true);
    await page.unroute("**/v1/admin/me");
    await goOn.click();
    await expect(theirs(page, who)).toBeVisible();
  });

  for (const where of ["this tab", "another tab"])
    test(`Change account while a code is checked, and someone else signs in in ${where}: they stay signed in`, async ({ page, context, request, baseURL }) => {
      const first = await person(request, baseURL, { name: "Ada Neri", role: "owner", app: true });
      const next = await person(request, baseURL, { name: "Bea Costa", role: "editor" });
      await page.goto("/console/");
      await signIn(page, first);
      await page.getByLabel("Verification code").fill(await freshCode(first));
      const answer = await answerOnItsWay(page, "/auth/second-factor");
      await page.getByRole("button", { name: "Verify and sign in" }).click();
      await answer.answered;
      await page.getByRole("button", { name: "Change account" }).click();
      const tab = where === "this tab" ? page : await context.newPage();
      if (tab !== page) await tab.goto("/console/");
      await signIn(tab, next);
      for (const p of new Set([tab, page])) await expect(theirs(p, next)).toBeVisible();
      await answer.arrive();
      for (const p of new Set([tab, page])) {
        await lookedAt(p);
        await expect(theirs(p, next)).toBeVisible();
      }
      await page.reload();
      await expect(theirs(page, next)).toBeVisible();
    });

  test("someone signs in in another tab: a password being typed is not cut short, and its tab goes on once it is emptied and looked at; an address alone holds nothing", async ({ page, context, request, baseURL }) => {
    const who = await person(request, baseURL, { name: "Ada Neri", role: "editor" });
    const [address, tab] = [await context.newPage(), await context.newPage()];
    for (const p of [page, address, tab]) await p.goto("/console/");
    await signInField(address).click();
    await address.keyboard.type("bea.costa@example.com");
    const password = page.getByLabel("Password", { exact: true });
    await page.bringToFront();
    await password.click();
    await page.keyboard.type("a quiet book");
    await signIn(tab, who);
    for (const p of [tab, address]) await expect(theirs(p, who)).toBeVisible();
    const looked = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await looked();
    await page.waitForTimeout(500);
    await expect(password).toHaveValue("a quiet book");
    await password.press("ControlOrMeta+a");
    await password.press("Delete");
    await looked();
    await expect(theirs(page, who)).toBeVisible();
  });
});

test.describe("the provider's console (CONSOLE_PREVIEW=platform)", () => {
  const origin = `http://localhost:${platform.port}`;
  let child;
  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(120_000);
    child = spawn(process.execPath, [join(import.meta.dirname, "start-server.mjs")], {
      env: {
        ...process.env, E2E_PORT: String(platform.port), E2E_DATABASE_URL: platform.database, E2E_STATE: platform.state,
        CONSOLE_PREVIEW: "platform", PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: platform.token,
        // A mail port of its own: the preview's server, still running, holds the one a runner set for it.
        E2E_PREVIEW_MAIL_PORT: process.env.E2E_PLATFORM_MAIL_PORT ?? "0",
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    const api = await playwright.request.newContext();
    await expect.poll(() => api.get(`${origin}/healthz`).then((r) => r.ok(), () => false), { timeout: 90_000 }).toBe(true);
    await api.dispose();
  });
  test.afterAll(async () => {
    const gone = new Promise((r) => child.once("exit", r));
    child.kill("SIGTERM");
    await gone;
  });
  test.beforeEach(() => clearSignInLimits(platform.database));
  test.use({ baseURL: origin });

  const byToken = async (request, method, path, data) => {
    const res = await request.fetch(`${origin}/v1/platform${path}`, { method, headers: { authorization: `Bearer ${platform.token}` }, data });
    expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
    return res.json();
  };
  /** A code of the operator's app not used yet (each code counts once: the step used last is forgotten first). */
  const freshCode = async (op) => {
    await withTestDatabase((sql) => sql`UPDATE console_users SET totp_last_step = NULL WHERE email = ${op.email}`, platform.database);
    return new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(op.secret) }).generate();
  };
  let made = 0;
  /** A provider administrator invited with the shared token (it invites the first one only, so the ones before are set aside), who signs in from the invitation. */
  const operator = async (page, request, name = "Olga Neri") => {
    const email = `operator-${Date.now()}-${++made}@provider.example.com`;
    await withTestDatabase((sql) => sql`UPDATE console_users SET disabled = true WHERE platform_role = 'platform_owner'`, platform.database);
    const { invitation } = await byToken(request, "POST", "/operators", { email, name, role: "platform_owner", send: false });
    // The invitation opens in the new console: their first sign-in ends in the browser's session, and the provider's
    // console asks for the authenticator app first (the server refuses the platform API until it is there).
    allowConsoleError(page, /status of 403 .*\/v1\/platform\/me/);
    await page.goto(invitation.url.replace(/^.*#/, "/console/#"));
    await page.getByLabel("Password", { exact: true }).fill(PW);
    await page.getByLabel("Repeat the password").fill(PW);
    await page.getByRole("button", { name: "Activate the account" }).click();
    await expect(page.getByRole("heading", { name: "Set up two-step verification", level: 1 })).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill(PW);
    await page.getByRole("button", { name: "Continue" }).click();
    const secret = ((await page.locator("code").first().textContent()) ?? "").replace(/\s/g, "");
    await page.getByLabel("Enter the 6-digit code it shows").fill(new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate());
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await page.getByText("I have saved them").click();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("button", { name: new RegExp(name) }).first()).toBeVisible();
    return { email, secret };
  };
  const signOut = async (page) => {
    await page.getByRole("button", { name: /Olga Neri/ }).first().click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
  };
  /** From the customer's page: entered with a code, in a tab of its own. */
  const enter = async (page, op, customer) => {
    await page.goto(`/console/platform/customers/${customer.id}/overview`);
    await page.getByRole("button", { name: "Enter its console" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Code from your authenticator app").fill(await freshCode(op));
    const opened = page.waitForEvent("popup");
    await dialog.getByRole("button", { name: "Enter", exact: true }).click();
    const tab = await opened;
    await expect(banner(tab)).toContainText(`Support access to ${customer.name}`);
    return tab;
  };
  const banner = (tab) => tab.getByRole("region", { name: "Support access" });
  const managed = async (request, name) => {
    const { tenant } = await byToken(request, "POST", "/tenants", { name });
    await withTestDatabase((sql) => sql`UPDATE tenants SET management = 'managed' WHERE id = ${tenant.id}`, platform.database);
    return { id: tenant.id, name };
  };

  test("an operator signs in from their invitation, and stays signed in after a reload and in a new tab, until they sign out in one", async ({ page, context, request }) => {
    const op = await operator(page, request);
    expect(await consoleCookie(context)).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/", expires: -1 });
    expect(await readable(page)).not.toMatch(/ga_c[cs]_|ga_sp_|[A-Za-z0-9_-]{32,}/);
    const person = (p) => p.getByRole("button", { name: /Olga Neri/ }).first();
    await page.reload();
    await expect(person(page)).toBeVisible();
    const second = await context.newPage();
    await second.goto("/console/platform");
    await expect(second.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();
    await signOut(second);
    for (const p of [second, page]) await expect(signInField(p)).toBeVisible();
    expect(await consoleCookie(context)).toBeUndefined();

    // Signed in again in one tab, with the app: the other goes on by itself.
    await page.bringToFront();
    await signInField(page).fill(op.email);
    await page.getByLabel("Password", { exact: true }).fill(PW);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByLabel("Verification code").fill(await freshCode(op));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    for (const p of [page, second]) await expect(person(p)).toBeVisible();
  });

  test("a customer's console entered in a tab of its own: it survives a reload, and leaving it leaves the operator signed in", async ({ page, context, request }) => {
    const op = await operator(page, request);
    const customer = await managed(request, "Riverside Library");
    const tab = await enter(page, op, customer);
    const requests = [];
    tab.on("request", (r) => r.url().includes("/v1/") && requests.push(r.headers()["x-m-ai-a-session"] ?? "none"));

    // The name of the support session is in this tab's storage only: not in its address, history or title.
    const name = await tab.evaluate(() => sessionStorage.getItem("m-ai-a-support-session"));
    expect(name).toMatch(/^sps_/);
    expect([tab.url(), await tab.title(), await tab.evaluate(() => [document.referrer, JSON.stringify(history.state)].join(" "))].join(" ")).not.toContain("sps_");
    expect(await tab.evaluate(() => window.opener)).toBeNull();
    expect(await readable(tab)).not.toMatch(/ga_c[cs]_|ga_sp_/);

    await tab.reload();
    await expect(banner(tab)).toContainText("Support access to Riverside Library");
    await tab.goto("/console/knowledge");
    await expect(banner(tab)).toContainText("Support access to Riverside Library");
    // Every call of that tab is on the support session, none on the operator's own.
    expect(new Set(requests)).toEqual(new Set([name]));
    // The operator's page beside it is still the operator's.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Riverside Library", level: 1 })).toBeVisible();
    await expect(banner(page)).toHaveCount(0);

    const closed = tab.waitForEvent("close");
    await banner(tab).getByRole("button", { name: "Leave" }).click();
    await closed;
    await page.reload();
    await expect(page.getByRole("heading", { name: "Riverside Library", level: 1 })).toBeVisible();
    // The name again, in a tab of this very browser: that session is over, and it opens nothing.
    const again = await context.newPage();
    allowConsoleError(again, /status of 401/);
    await again.goto("/console/assistenza");
    await again.evaluate((n) => sessionStorage.setItem("m-ai-a-support-session", n), name);
    await again.goto("/console/");
    await expect(again.getByRole("dialog", { name: "The support session has ended" })).toBeVisible();
  });

  test("signing out ends the customer's tab too, at once, and nobody is asked to sign in there", async ({ page, request }) => {
    const op = await operator(page, request);
    const tab = await enter(page, op, await managed(request, "Harbour Museum"));
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    const over = tab.getByRole("dialog", { name: "The support session has ended" });
    await expect(over).toBeVisible();
    await expect(signInField(tab)).toHaveCount(0);
    // Whoever sits down next reads nothing of the customer's: not on the page, not in the tab's title.
    await expect(tab).toHaveTitle("The support session has ended");
    expect(await tab.content()).not.toContain("Harbour Museum");
    expect(await over.boundingBox()).toEqual({ x: 0, y: 0, ...tab.viewportSize() });
    await tab.reload();
    await expect(banner(tab)).toHaveCount(0);
  });

  test("another tab opened from the customer's console is the customer's too, or the operator's own: never a mix", async ({ page, context, request }) => {
    const op = await operator(page, request);
    const tab = await enter(page, op, await managed(request, "Hillside School"));
    const link = tab.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Knowledge" });
    const opened = context.waitForEvent("page");
    await link.click({ modifiers: ["ControlOrMeta"] });
    const next = await opened;
    await expect(next.getByRole("heading", { level: 1 })).toBeVisible();
    const inside = await next.evaluate(() => sessionStorage.getItem("m-ai-a-support-session"));
    test.info().annotations.push({ type: "ctrl+click", description: inside ? "the support session" : "the operator's own console" });
    await expect(banner(next)).toHaveCount(inside ? 1 : 0);
  });

  test("the operator's own session ends elsewhere: the customer's page is covered, says until when, and is gone then", async ({ page, request }) => {
    const op = await operator(page, request);
    const tab = await enter(page, op, await managed(request, "Harbour Museum"));
    for (const p of [page, tab]) allowConsoleError(p, /status of 401 /);
    await tab.clock.install();
    await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = (SELECT id FROM console_users WHERE email = ${op.email})`, platform.database);
    await tab.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Knowledge" }).click();
    const over = tab.getByRole("dialog", { name: "The support session has ended" });
    await expect(over).toContainText("Otherwise it is cleared at");
    await expect(tab).toHaveTitle("The support session has ended");
    // As long as every covered page (CONSOLE_IDLE_MINUTES: an hour).
    await tab.clock.fastForward("50:00");
    await expect(over).toContainText("Otherwise it is cleared at");
    expect(await tab.content()).toContain("Harbour Museum");
    await tab.clock.fastForward("11:00");
    await expect(over).toContainText("It ended with the sign-in it was opened from, which is over in this browser.");
    expect(await tab.content()).not.toContain("Harbour Museum");
    expect(await tab.evaluate(() => sessionStorage.getItem("m-ai-a-support-session"))).toBeNull();
  });

  for (const status of [401, 403])
    test(`a page with ${status} in the place of an answer does not end the customer's page: asked something or loaded again, it goes on once the server answers`, async ({ page, request }) => {
      const op = await operator(page, request);
      const tab = await enter(page, op, await managed(request, "Harbour Museum"));
      allowConsoleError(tab, new RegExp(`status of ${status} `));
      const front = (url) => url.pathname.startsWith("/v1/");
      const over = tab.getByRole("dialog", { name: "The support session has ended" });
      const inFront = () => tab.route(front, (route) => route.fulfill({ status, contentType: "text/html", body: "<h1>Not here</h1>" }));
      await inFront();
      const refused = tab.waitForResponse((r) => front(new URL(r.url())) && r.status() === status);
      await tab.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Knowledge" }).click();
      await refused;
      await tab.waitForTimeout(1500);
      await expect(over).toHaveCount(0);
      await expect(banner(tab)).toContainText("Support access to Harbour Museum");
      await tab.reload();
      await expect(tab.getByText("The console could not be opened")).toBeVisible();
      await expect(over).toHaveCount(0);
      await tab.unroute(front);
      await tab.getByRole("button", { name: "Try again" }).click();
      await expect(banner(tab)).toContainText("Support access to Harbour Museum");
    });

  /** Signs in to the classic console, at `address`, with the password and a code of the app. */
  const classicSignIn = async (page, op, address = "/admin/") => {
    await page.goto(address);
    await page.getByLabel(/e-?mail/i).first().fill(op.email);
    await page.locator('input[type="password"]').first().fill(PW);
    await page.getByRole("button", { name: "Sign in", exact: true }).first().click();
    await page.locator('input[name="code"]').fill(await freshCode(op));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
  };
  const customers = (p) => p.getByRole("heading", { name: "Customers", level: 1 });
  const inClassicMenu = (p) => p.locator("nav.nav").getByRole("button", { name: "Customers" });

  test("an operator who signs in to the classic console is at the customers, with that one sign-in", async ({ page, context, request }) => {
    const op = await operator(page, request);
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    await classicSignIn(page, op);
    await expect(customers(page)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/console/platform");
    expect(await consoleCookie(context)).toMatchObject({ httpOnly: true, sameSite: "Strict" });
    expect(await readable(page)).not.toMatch(/ga_c[cs]_|[A-Za-z0-9_-]{32,}/);
    await page.reload();
    await expect(customers(page)).toBeVisible();
    // One session, not two: the classic console's went with the move.
    expect(await withTestDatabase((sql) => sql`SELECT carrier FROM console_sessions s JOIN console_users u ON u.id = s.user_id WHERE u.email = ${op.email}`, platform.database)).toEqual([{ carrier: "cookie" }]);
  });

  test("back in the classic console while the server is busy, Back to sign-in signs the operator out of the provider's console too", async ({ page, context, request }) => {
    const op = await operator(page, request);
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    await page.evaluate(() => localStorage.setItem("m-ai-a-admin-lang", "en"));
    await classicSignIn(page, op);
    await expect(customers(page)).toBeVisible();
    allowConsoleError(page, /status of 503 /);
    await page.route("**/auth/methods", (route) => route.fulfill({ status: 503, contentType: "text/html", body: "<h1>busy</h1>" }));
    await page.goBack();
    // Whether this console goes on with that sign-in is not known yet: it does not say so.
    const waits = page.locator(".login .loading").filter({ hasText: /^The server is not answering yet\. This page goes on by itself/ });
    await expect(waits).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Back to sign-in" }).click();
    await expect(waits).toHaveCount(0);
    await expect(page.locator(".login")).toBeVisible();
    const next = await context.newPage();
    await next.goto("/console/platform");
    await expect(signInField(next)).toBeVisible();
    await expect(customers(next)).toHaveCount(0);
  });

  test("the classic console that may leave the browser signed in names the page where it is: from there they sign out", async ({ page, context, request }) => {
    test.setTimeout(90_000);
    const op = await operator(page, request);
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    await page.evaluate(() => localStorage.setItem("m-ai-a-admin-lang", "en"));
    await classicSignIn(page, op);
    await expect(customers(page)).toBeVisible();
    // Signed in again there since: a session this console's tab does not know.
    await signOut(page);
    await signInField(page).fill(op.email);
    await page.getByLabel("Password", { exact: true }).fill(PW);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByLabel("Verification code").fill(await freshCode(op));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(customers(page)).toBeVisible();
    allowConsoleError(page, /status of (409|503) /);
    let busy = true;
    await page.route("**/auth/methods", (route) => (busy ? route.fulfill({ status: 503, contentType: "text/html", body: "<h1>busy</h1>" }) : route.fallback()));
    await page.goto("/admin/");
    await page.getByRole("button", { name: "Back to sign-in" }).click({ timeout: 20_000 });
    const notice = page.locator(".login .notice.warn");
    await expect(notice).toHaveText("This browser may still be signed in. Before you leave this computer, open /console/ and, if the console opens there, sign out.");
    expect(await isSignedIn(context)).toBe(true);
    // This console, opened again, shows the sign-in page: it does not look for that session.
    const next = await context.newPage();
    await next.goto("/admin/");
    await expect(next.locator(".login form.signin-form")).toBeVisible();
    await next.close();
    busy = false;
    await notice.getByRole("link", { name: "/console/" }).click();
    await expect(customers(page)).toBeVisible();
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    expect(await isSignedIn(context)).toBe(false);
  });

  test("with a page of the classic console in the address the operator stays there, and its menu leads to the customers", async ({ page, request }) => {
    const op = await operator(page, request);
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    await classicSignIn(page, op, "/admin/#/account");
    await expect(title(page)).toHaveText("My account");
    await page.reload();
    await expect(title(page)).toHaveText("My account");
    await inClassicMenu(page).click();
    await expect(customers(page)).toBeVisible();
  });

  test("Sign out while the move to the customers is on its way: the tab stays signed out", async ({ page, context, request }) => {
    const op = await operator(page, request);
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    await classicSignIn(page, op, "/admin/#/account");
    await expect(title(page)).toHaveText("My account");
    // The sign-in has moved on the server by then: ending it there by its old name is refused.
    allowConsoleError(page, /status of 401 .*\/v1\/admin\/logout/);
    const answer = await answerOnItsWay(page, "/auth/console-session/handover");
    await inClassicMenu(page).click();
    await answer.answered;
    await page.locator("details.account > summary").click();
    await page.getByRole("button", { name: "Sign out" }).click();
    const card = page.locator(".login form.signin-form");
    await expect(card).toBeVisible();
    await answer.arrive();
    await page.waitForTimeout(500);
    await expect(card).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/admin/");
    await expect.poll(() => consoleCookie(context)).toBeUndefined(); // the page ends that session with a request of its own
    await page.reload();
    await expect(card).toBeVisible();
  });

  /** As if they had come through the identity provider: a sign-in the hand-over does not take. */
  const throughSso = (op) =>
    withTestDatabase((sql) => sql`UPDATE console_sessions SET method = 'sso' WHERE carrier = 'bearer' AND user_id = (SELECT id FROM console_users WHERE email = ${op.email})`, platform.database);
  /** The entry when that console is another tab's, with a sign-in of its own. */
  const linkInClassicMenu = (p) => p.locator("nav.nav").getByRole("link", { name: "Customers" });
  /** Opens the customers from that entry: a tab of its own, which holds nothing of this one's sign-in and cannot reach it. */
  const customersApart = async (page, context) => {
    await expect(linkInClassicMenu(page)).toHaveAccessibleDescription("Opens in another tab, with a sign-in of its own.");
    const opened = context.waitForEvent("page");
    await linkInClassicMenu(page).click();
    const apart = await opened;
    await expect(signInField(apart)).toBeVisible();
    expect(new URL(apart.url()).pathname).toBe("/console/platform");
    expect(await readable(page)).toContain("m-ai-a-admin-key=ga_cs_");
    expect(await readable(apart)).not.toMatch(/m-ai-a-admin-key|ga_c[cs]_/);
    expect(await apart.evaluate(() => window.opener)).toBeNull();
    // The classic tab stays as it was.
    expect(new URL(page.url()).pathname).toBe("/admin/");
    await expect(title(page)).toHaveText("My account");
    return apart;
  };

  test("an operator whose sign-in cannot move stays signed in to the classic console, and opens the customers in another tab", async ({ page, context, request }) => {
    const op = await operator(page, request);
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    await classicSignIn(page, op, "/admin/#/account");
    await expect(title(page)).toHaveText("My account");
    await throughSso(op);
    // The first page an operator has there, Team, asks for the widgets too, which are not theirs.
    allowConsoleError(page, /status of 403 .*\/v1\/admin\/widgets/);
    await page.goto("/admin/#/");
    await page.reload();
    await expect(title(page)).toBeVisible();
    await expect(linkInClassicMenu(page)).toBeVisible();
    await expect(inClassicMenu(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/admin/");
    await page.locator("details.account > summary").click();
    await page.locator(".account-menu").getByRole("button", { name: "My account" }).click();
    await expect(title(page)).toHaveText("My account");
    const apart = await customersApart(page, context);
    // Each has a sign-in of its own: signed in and out there, this one goes on.
    await apart.close();
    await page.reload();
    await expect(title(page)).toHaveText("My account");
  });

  test("a sign-in that turns out not to move leaves the classic console as it is, says so, and the customers open in another tab", async ({ page, context, request }) => {
    const op = await operator(page, request);
    await signOut(page);
    await expect(signInField(page)).toBeVisible();
    await classicSignIn(page, op, "/admin/#/account");
    await expect(title(page)).toHaveText("My account");
    await expect(inClassicMenu(page)).toBeVisible();
    const pages = [];
    page.on("framenavigated", (f) => pages.push(new URL(f.url()).pathname));
    // Since the menu was drawn: what it knew of this sign-in no longer holds.
    await throughSso(op);
    allowConsoleError(page, /status of 409 .*\/auth\/console-session\/handover/);
    await inClassicMenu(page).click();
    const said = page.locator("dialog.shown-error");
    await expect(said).toContainText("This sign-in cannot move to the provider's console.");
    await said.getByRole("button", { name: "Close" }).last().click();
    await expect(inClassicMenu(page)).toHaveCount(0);
    await customersApart(page, context);
    expect(pages.filter((p) => p.startsWith("/console"))).toEqual([]);
  });

  /** The form where text is typed in a tab of the new console, and its two fields. */
  const addKnowledge = async (p) => {
    await p.goto("/console/knowledge");
    await p.getByRole("button", { name: "Add knowledge" }).first().click();
    const dialog = p.getByRole("dialog", { name: "Add knowledge" });
    return { dialog, name: dialog.getByLabel("Name"), url: dialog.getByLabel("URL", { exact: true }) };
  };

  test("the same operator signs in to the classic console in another tab: the customer's tab goes on, and what was typed there is saved", async ({ page, context, request }) => {
    const op = await operator(page, request);
    const customer = await managed(request, "Lakeside Theatre");
    const tab = await enter(page, op, customer);
    const { dialog, name, url } = await addKnowledge(tab);
    const draft = `Typed before the other sign-in ${Date.now()}`;
    await url.fill("https://www.example.invalid/typed/");
    await name.fill(draft);
    const again = await context.newPage();
    // The operator's own tab hears of it, and goes on with the new session.
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/session\/keep-alive/);
    await classicSignIn(again, op);
    await expect(customers(again)).toBeVisible();
    await expect(tab.getByRole("dialog", { name: "The support session has ended" })).toHaveCount(0);
    await expect(name).toHaveValue(draft);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    const saved = () => withTestDatabase((sql) => sql`SELECT tenant_id FROM knowledge_sources WHERE name = ${draft}`, platform.database);
    await expect.poll(saved).toEqual([{ tenant_id: customer.id }]);
    await expect(banner(tab)).toContainText("Support access to Lakeside Theatre");
    await tab.reload();
    await expect(banner(tab)).toContainText("Support access to Lakeside Theatre");
    // Signing out, in whichever tab, still ends it.
    await signOut(again);
    await expect(tab.getByRole("dialog", { name: "The support session has ended" })).toBeVisible();
  });

  test("a customer's tab says why it ended when someone else signed in in this browser", async ({ page, context, request }) => {
    const op = await operator(page, request);
    const tab = await enter(page, op, await managed(request, "Lakeside Theatre"));
    const again = await context.newPage();
    // Another operator, from their invitation.
    await operator(again, request, "Rosa Bruni");
    // At once: nobody touches the tab.
    allowConsoleError(tab, /status of 401/);
    // The operator's own tab hears of it too, and goes on with the new session.
    allowConsoleError(page, /status of (401|409) /);
    const over = tab.getByRole("dialog", { name: "The support session has ended" });
    await expect(over).toContainText("Someone signed in again in this browser");
    await expect(over).not.toContainText("It ended after a while without use");
    await expect(tab).toHaveTitle("The support session has ended");
    expect(await tab.content()).not.toContain("Lakeside Theatre");
    // The first one's own tab is the other's now. It opened before they had set the app up, and asks for it: looked at
    // again, it knows that they have.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("button", { name: /Rosa Bruni/ }).first()).toBeVisible();
  });

  test("signing out in another tab while something is typed: it waits, covered, for whoever typed it, and nobody else sees it", async ({ page, context, request }) => {
    const op = await operator(page, request);
    allowConsoleError(page, /status of 404 .*\/v1\/platform\/sign-in-policy\/floor/);
    await page.goto("/console/platform/settings");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const before = await page.title();
    const accent = () => page.evaluate(() => [document.documentElement.getAttribute("style"), document.documentElement.getAttribute("data-theme")]);
    const look = await accent();
    await page.getByRole("button", { name: "Edit", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "Edit the vendor details" });
    const typed = `Example Provider, typed ${Date.now()}`;
    await dialog.getByLabel("Legal name").fill(typed);
    // More than one sheet of it.
    await page.evaluate(() => {
      for (let i = 1; i < 90; i++) document.querySelector("main").append(Object.assign(document.createElement("p"), { textContent: `Row ${i} of a long page` }));
    });
    expect(await printed(page)).toContain("Row 80 of a long page");
    const second = await context.newPage();
    await second.goto("/console/platform");
    await expect(customers(second)).toBeVisible();
    await signOut(second);
    await expect(signInField(second)).toBeVisible();

    const over = page.getByRole("dialog", { name: "Sign in again" });
    await expect(over).toBeVisible();
    expect(await page.title()).toMatch(/^Sign in/);
    // Nothing of the page is there for whoever sits down next: not on screen, not for a screen reader, not with the keyboard.
    const box = await over.boundingBox();
    // Beside the page's width there is only the room kept for a scroll bar.
    const room = await page.evaluate(() => ({ right: document.body.getBoundingClientRect().right, bottom: innerHeight }));
    expect([box.x, box.y, box.x + box.width >= room.right, box.y + box.height >= room.bottom]).toEqual([0, 0, true, true]);
    // Once it has faded in.
    await expect.poll(() => over.evaluate((el) => { const c = getComputedStyle(el); return [c.opacity, /rgba?\([^)]*, 0(\.\d+)?\)|transparent/.test(c.backgroundColor)]; })).toEqual(["1", false]);
    await expect(dialog).toHaveCount(0);
    // Nor on paper, nor in a PDF: the sign-in alone.
    const sheet = await printed(page);
    expect(sheet).toContain("Sign in");
    for (const theirs of [typed, "Row 1 of", "Row 80 of", "Edit the vendor details"]) expect(sheet).not.toContain(theirs);
    await expect(over.getByText(/Sign in again by .+ to go on: what you typed is kept until then\./).last()).toBeVisible();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => { const at = document.activeElement; return at === document.body || !!at.closest('[role="dialog"]')?.querySelector("#signin-email"); })).toBe(true);
    }

    // The same person signs in again there: the form is as they left it, and the tab has its own title and colours again.
    await over.getByLabel("E-mail").fill(op.email);
    await over.getByLabel("Password", { exact: true }).fill(PW);
    await over.getByRole("button", { name: "Sign in", exact: true }).click();
    await over.getByLabel("Verification code").fill(await freshCode(op));
    await over.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(over).toHaveCount(0);
    await expect(dialog.getByLabel("Legal name")).toHaveValue(typed);
    expect(await page.title()).toBe(before);
    expect(await accent()).toEqual(look);

    expect(await printed(page)).toContain("Row 80 of a long page");

    // Again, and this time someone else signs in over it: they start afresh, with nothing of it.
    allowConsoleError(page, /status of (401|409) /);
    await signOut(second);
    await expect(over).toBeVisible();
    const other = await operator(second, request, "Rosa Bruni");
    await expect(over).toBeVisible();
    await over.getByLabel("E-mail").fill(other.email);
    await over.getByLabel("Password", { exact: true }).fill(PW);
    await over.getByRole("button", { name: "Sign in", exact: true }).click();
    await over.getByLabel("Verification code").fill(await freshCode(other));
    await over.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page.getByRole("button", { name: /Rosa Bruni/ }).first()).toBeVisible();
    expect(await page.content()).not.toContain(typed);
    expect(await page.locator("input").evaluateAll((all) => all.map((i) => i.value))).not.toContain(typed);
  });

  test("what a sign-out in another tab covered goes after a while: nothing of it is left in the tab", async ({ page, context, request }) => {
    await operator(page, request);
    allowConsoleError(page, /status of 404 .*\/v1\/platform\/sign-in-policy\/floor/);
    await page.clock.install();
    await page.goto("/console/platform/settings");
    await page.getByRole("button", { name: "Edit", exact: true }).first().click();
    const typed = `Example Provider, typed ${Date.now()}`;
    await page.getByRole("dialog", { name: "Edit the vendor details" }).getByLabel("Legal name").fill(typed);
    const second = await context.newPage();
    await second.goto("/console/platform");
    await expect(customers(second)).toBeVisible();
    await signOut(second);
    const over = page.getByRole("dialog", { name: "Sign in again" });
    await expect(over).toBeVisible();
    const there = () => page.locator("input").evaluateAll((all, text) => all.some((i) => i.value === text), typed);
    // As long as a session waits for its person (CONSOLE_IDLE_MINUTES: an hour).
    await page.clock.fastForward("50:00");
    await expect(over).toBeVisible();
    expect(await there()).toBe(true);
    await page.clock.fastForward("11:00");
    await expect(over).toHaveCount(0);
    await expect(signInField(page)).toBeVisible();
    expect(await there()).toBe(false);
    expect(await page.content()).not.toContain("Edit the vendor details");
  });

  test("the same operator signs in again in another tab, and the customer's tab asks something before that sign-in is the browser's: it waits, and goes on with what was typed", async ({ page, context, request }) => {
    const op = await operator(page, request);
    const customer = await managed(request, "Meadow Clinic");
    const tab = await enter(page, op, customer);
    const { dialog, name, url } = await addKnowledge(tab);
    const draft = `Typed between two sign-ins ${Date.now()}`;
    await url.fill("https://www.example.invalid/typed/");
    await name.fill(draft);
    const again = await context.newPage();
    for (const p of [page, tab]) allowConsoleError(p, /status of (401|409) /);
    const answer = await answerOnItsWay(again, "/auth/console-session/handover");
    await classicSignIn(again, op);
    await answer.answered;
    // The server is on the new sign-in, the browser still has the cookie of the one before.
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    const over = tab.getByRole("dialog", { name: "The support session has ended" });
    await expect(over).toBeVisible();
    // Covered in full meanwhile, name and title included: nobody knows yet who is signing in.
    expect(await over.boundingBox()).toEqual({ x: 0, y: 0, ...tab.viewportSize() });
    await expect(tab).toHaveTitle("The support session has ended");
    await answer.arrive();
    await expect(customers(again)).toBeVisible();
    await expect(over).toHaveCount(0);
    await expect(name).toHaveValue(draft);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    const saved = () => withTestDatabase((sql) => sql`SELECT tenant_id FROM knowledge_sources WHERE name = ${draft}`, platform.database);
    await expect.poll(saved).toEqual([{ tenant_id: customer.id }]);
    await expect(banner(tab)).toContainText("Support access to Meadow Clinic");
  });

  const ACCOUNT = "/admin/#/account";
  /** A card of the classic console's page on screen, by its heading. */
  const card = (p, name) => p.locator("section.page:not(.pending) .card").filter({ has: p.getByRole("heading", { name, exact: true }) });
  const accountInMenu = async (p) => {
    await p.locator("details.account > summary").click();
    await expect(p.locator(".account-menu").getByRole("button", { name: "Sign out" })).toBeVisible();
    return p.locator(".account-menu").getByRole("button", { name: "My account" });
  };
  const codeFor = (secret) => new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, "")) }).generate();

  test("an operator changes their password, recovery codes and authenticator app in My account, ends their other sessions, and signs in again there", async ({ page, context, request }) => {
    test.slow();
    const op = await operator(page, request);
    await page.getByRole("button", { name: /Olga Neri/ }).first().click();
    const opened = context.waitForEvent("page");
    await page.getByRole("menuitem", { name: "My account" }).click();
    const account = await opened;
    await classicSignIn(account, op, ACCOUNT);
    await expect(title(account)).toHaveText("My account");
    await expect(account.getByText("You are signed in with an admin key")).toHaveCount(0);
    // They answer no visitor; and the provider's console asks for a second factor, so the only one has no Remove.
    await expect(card(account, "Your name in replies")).toHaveCount(0);
    await expect(card(account, "Two-step verification").getByRole("button", { name: "Replace" })).toBeVisible();
    await expect(card(account, "Two-step verification").getByRole("button", { name: "Remove" })).toHaveCount(0);
    await expect(await accountInMenu(account)).toBeVisible();
    await account.reload();

    // The other session is the new console's, in the browser's cookie.
    await card(account, "Sessions").getByRole("button", { name: "Sign out other sessions" }).click();
    await expect(card(account, "Sessions").getByRole("button", { name: "Sign out other sessions" })).toHaveCount(0);
    await page.reload();
    await expect(signInField(page)).toBeVisible();

    const next = `${PW}, and a lamp`;
    const password = card(account, "Password");
    await password.locator('input[name="current"]').fill(PW);
    await password.locator('input[name="password"]').fill(next);
    await password.locator('input[name="again"]').fill(next);
    await password.getByRole("button", { name: "Change password" }).click();
    await expect(password.getByText("Password changed. Your other sessions were signed out.")).toBeVisible();

    const dialog = account.locator("dialog[open]");
    const stepUp = async (button) => {
      await card(account, "Two-step verification").getByRole("button", { name: button }).click();
      await dialog.locator('input[name="current"]').fill(next);
      await dialog.getByRole("button", { name: "Continue" }).click();
    };
    await stepUp("Make new recovery codes");
    await expect(dialog.locator("ol.codes li")).toHaveCount(10);
    await dialog.getByLabel("I have saved them").check();
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog).toHaveCount(0);

    await stepUp("Replace");
    const secret = ((await dialog.locator("code.key").textContent()) ?? "").replace(/\s/g, "");
    expect(secret).not.toBe(op.secret);
    const used = codeFor(secret);
    await dialog.locator('input[name="code"]').fill(used);
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog).toHaveCount(0);
    // Straight on with the code still on the phone: it was used, which is not the same as wrong.
    await card(account, "Two-step verification").getByRole("button", { name: "Make new recovery codes" }).click();
    await dialog.locator('input[name="code"]').fill(used);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.locator(".notice.error")).toHaveText("This code was already used. Wait for the next code (at most 30 seconds).");
    await dialog.locator('input[name="current"]').fill(next);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.locator("ol.codes li")).toHaveCount(10);
    await dialog.getByLabel("I have saved them").check();
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog).toHaveCount(0);

    // Their session ends from elsewhere: "Sign in again" asks for the password and a code, not for an admin key.
    await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = (SELECT id FROM console_users WHERE email = ${op.email})`, platform.database);
    await account.locator('.nav [data-view="settings"]').click();
    const again = account.getByRole("dialog", { name: "Sign in again" });
    await again.locator('input[autocomplete="current-password"]').fill(next);
    await again.locator('input[autocomplete="current-password"]').press("Enter");
    await again.locator('input[name="code"]').fill(await freshCode({ email: op.email, secret }));
    await again.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(again).toHaveCount(0);
    await account.goto(ACCOUNT);
    await expect(card(account, "Sessions")).toBeVisible();
  });

  test("My account of the others is as before: an admin key has none, a customer's owner has all of it", async ({ page, request }) => {
    const { adminKey } = await byToken(request, "POST", "/tenants", { name: "Hilltop Town" });
    /** The classic console on a credential it already has, as after a reload of its tab. */
    const classicWith = async (credential) => {
      await page.goto("/admin/");
      await page.evaluate((k) => sessionStorage.setItem("m-ai-a-admin-key", k), credential);
      await page.goto(ACCOUNT);
      await page.reload();
      await expect(title(page)).toHaveText("My account");
    };
    await classicWith(adminKey);
    await expect(page.getByText("You are signed in with an admin key: it has no account of its own.")).toBeVisible();
    await expect(card(page, "Sessions")).toHaveCount(0);
    await expect(await accountInMenu(page)).toHaveCount(0);

    const email = `owner-${Date.now()}@example.com`;
    const headers = { authorization: `Bearer ${adminKey}` };
    const { id } = await (await request.post("/v1/admin/users", { headers, data: { email, name: "Pia Verdi", role: "owner" } })).json();
    const { url } = await (await request.post(`/v1/admin/users/${id}/password-link`, { headers, data: { purpose: "invite", send: false } })).json();
    const step = async (path, data) => {
      const res = await request.post(path, { headers: { origin }, data });
      expect(res.status(), await res.text()).toBe(200);
      return res.json();
    };
    const link = await step("/auth/password-link", { token: new URL(url.replace("#/set-password", "set-password")).searchParams.get("token"), password: PW });
    const { secret } = await step("/auth/setup/totp", { pending: link.pending });
    const { token } = await step("/auth/setup/totp/confirm", { pending: link.pending, code: codeFor(secret) });
    await classicWith(token);
    for (const name of ["Your name in replies", "Password", "Two-step verification", "Sessions"]) await expect(card(page, name)).toBeVisible();
    await expect(await accountInMenu(page)).toBeVisible();
    await expect(inClassicMenu(page)).toHaveCount(0);
  });

  const HERE = "Sign in here: this is your organization's console.";
  /** The classic sign-in page a refused sign-in ends on: it says where one is, the field with the focus reads it out, the address holds a fixed word only. */
  const sentHere = async (page) => {
    await page.waitForURL(`${origin}/admin/#/sign-in-here`);
    await expect(page.locator("#login-here")).toHaveText(HERE);
    await expect(page.locator(".login input:focus")).toHaveAccessibleDescription(new RegExp(`^${HERE.replace(".", "\\.")}`));
    // Nothing typed on the way is on the page.
    expect(await page.locator(".login input").evaluateAll((all) => all.map((i) => i.value).join(""))).toBe("");
  };

  test("a wrong key and a right one, typed at the provider's console, end on the same words: sign in here, this is your organization's console", async ({ page, request }) => {
    const { adminKey } = await byToken(request, "POST", "/tenants", { name: "Harbour Town" });
    allowConsoleError(page, /status of 403 .*\/auth\/console-session\/key/);
    for (const key of ["ga_sk_not_a_key_of_anyone", adminKey]) {
      await page.goto("/console/");
      const [ways, field] = [page.getByText("Other ways to sign in"), page.getByLabel("Admin key", { exact: true })];
      await expect(ways.first()).toBeVisible();
      if (!(await field.isVisible())) await ways.click();
      await field.fill(key);
      await page.getByRole("button", { name: "Sign in with key" }).click();
      await sentHere(page);
    }
    // Said again after a reload and in another language, until somebody signs in.
    await page.reload();
    await sentHere(page);
    await page.locator(".login-lang select").selectOption("it");
    await expect(page.locator("#login-here")).toHaveText("Accedi qui: è la console della tua organizzazione.");
    const key = page.locator('.login input[name="adminKey"]');
    if (!(await key.isVisible())) await page.locator(".other-ways > summary").click();
    await key.fill(adminKey);
    await key.press("Enter");
    await expect(page.locator(".login")).toHaveCount(0);
    await expect(title(page)).toBeVisible();
    expect(new URL(page.url()).hash).not.toContain("sign-in-here");
  });

  test("whoever opens the classic console by themselves reads no such line", async ({ page }) => {
    await page.goto("/admin/");
    await expect(page.locator(".login input:focus")).toBeVisible();
    await expect(page.locator("#login-here")).toHaveCount(0);
  });

  test("a customer's person gets no session there, and goes on in the classic console with the same password", async ({ page, context, request }) => {
    const { adminKey } = await byToken(request, "POST", "/tenants", { name: "Seaside Town" });
    const admin = async (path, data) => (await request.post(`/v1/admin${path}`, { headers: { authorization: `Bearer ${adminKey}` }, data })).json();
    const email = `person-${Date.now()}@example.com`;
    const { id } = await admin("/users", { email, name: "Pia Verdi", role: "editor" });
    const { url } = await admin(`/users/${id}/password-link`, { purpose: "invite", send: false });
    const token = new URL(url.replace("#/set-password", "set-password")).searchParams.get("token");
    expect((await request.post("/auth/password-link", { headers: { origin }, data: { token, password: PW } })).status()).toBe(200);
    await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${id}`, platform.database);
    allowConsoleError(page, /status of 403 .*\/auth\/password/);
    await page.goto("/console/");
    await signInField(page).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PW);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await sentHere(page);
    expect(await consoleCookie(context)).toBeUndefined();
    expect(await withTestDatabase((sql) => sql`SELECT 1 FROM console_sessions s JOIN console_users u ON u.id = s.user_id WHERE u.email = ${email}`, platform.database)).toHaveLength(0);
    await page.getByLabel(/e-?mail/i).first().fill(email);
    await page.locator('input[type="password"]').first().fill(PW);
    await page.getByRole("button", { name: /^(Sign in|Accedi)$/ }).first().click();
    await expect(page.locator(".login")).toHaveCount(0);
    // They stay there, and nothing in its menu speaks of the provider's customers.
    await expect(title(page)).toBeVisible();
    await expect(inClassicMenu(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/admin/");
    expect(await consoleCookie(context)).toBeUndefined();
  });
});

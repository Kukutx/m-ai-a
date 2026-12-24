// The console session in the browser's cookie (ADR 0008), against the server with CONSOLE_PREVIEW on (e2e/preview.js):
// the classic console hands its sign-in over ("Try the new console"), runs on the cookie (a read, a write, a call that
// asks to confirm again), a copy of a tab whose sign-in moved goes on with the cookie, the remembered choice forwards a
// new sign-in, and signing out clears the cookie. The page never holds the cookie's token.
//
// When someone else's session is in the cookie, or it ended, a tab learns it when looked at again, or once its own
// sign-in ended, and keeps nothing of the one before; with something typed the browser asks first (also the same person
// whose sites changed). Whoever stays saves nothing on the other's session, is told so in the form and saves once signed
// in again; no page loads again and again. A tab never goes on by itself over a password being typed or sent in "Sign in
// again", and none of it ends up in the page. Signed out on purpose, a tab stays so until someone signs in again; one with a
// sign-in of its own is left alone. In the new console what is typed stays under a sign-in. A late refusal of a request
// sent before the tab found that session ends nothing. "Sign in again" closed with Esc after the session ended asks again
// at the next refused request, and what was typed stays.
import { randomUUID } from "node:crypto";
import { adminKeyForm, allowConsoleError, clearSignInLimits, expect, fromSources, printed, seed, test, title, withTestDatabase } from "./helpers.js";
import { preview } from "./preview.js";

/** The waiting count the console reads in the background. */
const WAITING = /\/v1\/admin\/conversations\?handoff=waiting/;

/** What the dialog that asks to confirm says, for every action that uses it. */
const CONFIRM_TEXT = "This action gives access to the console or to restricted content: confirm it is you to go on.";

const PW = "a quiet bookshelf in the corner";
const KEY = "m-ai-a-admin-key";
const key = () => seed(preview.state).adminKey;
const english = (page) => page.addInitScript(() => localStorage.getItem("m-ai-a-admin-lang") || localStorage.setItem("m-ai-a-admin-lang", "en"));
const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${key()}` }, data });
/** The cookie as the browser keeps it (http here: `ga_console`; `__Host-ga_console` on https). */
const consoleCookie = async (context) => (await context.cookies()).find((c) => c.name === "ga_console");
/** The classic console's own api(), in the page: the same module the console uses, so the same session. */
const pageApi = (page, method, path, body) => page.evaluate(([m, p, b]) => import("/admin/lib/ui.js").then((ui) => ui.api(m, p, b)), [method, path, body]);

test.beforeEach(() => clearSignInLimits(preview.database));

async function keySignIn(page, typed = key()) {
  await english(page);
  await page.goto("/admin/");
  // The sign-in page comes after the console asked the server for a session in the cookie.
  await expect(page.locator(".login")).toBeVisible();
  const form = await adminKeyForm(page);
  await form.locator("input").fill(typed);
  await form.locator('button[type="submit"]').click();
  await expect(title(page)).toBeVisible();
}

async function tryNewConsole(page) {
  await page.locator("details.account summary").click();
  const entry = page.getByRole("button", { name: "Try the new console" });
  await expect(entry).toBeVisible();
  await entry.click();
  await page.waitForURL(/\/console\//);
}

/**
 * A person with a password and no second factor (an editor: not asked to set one up), with no name: the console's menu
 * names them by their address, which tells two of them apart.
 */
async function editorWithPassword(request, baseURL) {
  const email = `cookie-${randomUUID()}@example.com`;
  const res = await admin(request, "POST", "/users", { email, role: "editor" });
  expect(res.status(), await res.text()).toBe(201);
  const link = await (await admin(request, "POST", `/users/${(await res.json()).id}/password-link`, { purpose: "invite", send: false })).json();
  const token = new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token");
  const set = await request.post("/auth/password-link", { headers: { origin: baseURL }, data: { token, password: PW } });
  expect(set.status(), await set.text()).toBe(200);
  return email;
}

/** An admin key of the organization made for one test (it may be revoked), as { apiKey, key }. */
async function freshKey(request) {
  const res = await admin(request, "POST", "/keys", { name: `Cookie test ${Date.now()}` });
  expect(res.status(), await res.text()).toBe(201);
  return res.json();
}

/**
 * Elsewhere in the browser (another tab, the new console) this person signs in with their password and the sign-in moves
 * into the cookie: the browser's session is theirs now. The browser's own requests, so the cookie lands in its jar.
 */
async function cookieOf(context, baseURL, email) {
  const signedIn = await context.request.post("/auth/password", { headers: { origin: baseURL }, data: { email, password: PW } });
  expect(signedIn.status(), await signedIn.text()).toBe(200);
  const { token } = await signedIn.json();
  const moved = await context.request.post("/auth/console-session/handover", {
    headers: { authorization: `Bearer ${token}`, origin: baseURL, "x-m-ai-a-console": "1", "content-type": "application/json" },
    data: {},
  });
  expect(moved.status(), await moved.text()).toBe(200);
}

/** Who the classic console's menu names. */
const named = (page) => page.locator("details.account summary .name");
/**
 * The waiting count, which the console reads on its own, answers as before whatever happens to the session: read in the
 * moment between a session ended elsewhere and the next sign-in there, it would find the ended one first and ask to
 * sign in again over the page (as it does for a session that just ended), not what these tests look at.
 */
const steadyCount = (page) => page.route(WAITING, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
/** The tab is looked at again. */
const lookAgain = (page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

async function passwordSignIn(page, email) {
  await english(page);
  await page.goto("/admin/");
  await page.locator(".login input[type=email]").first().fill(email);
  await page.locator('.login input[autocomplete="current-password"]').fill(PW);
  await page.locator(".login form.signin-form button[type=submit]").click();
  await expect(title(page)).toBeVisible();
}

test("an admin key moves into the cookie; the classic console runs on it, and a new key asks for the key again", async ({ page, context }) => {
  await fromSources(page);
  // What the page still waits for when the key is handed over is cancelled before: it would come back refused.
  // The order is the page's own (fetch as the page calls it), held over the move to the new console.
  const order = [];
  await page.exposeFunction("__step", (step) => order.push(step));
  await page.addInitScript(() => {
    const fetchNow = window.fetch;
    window.fetch = (url, init) => {
      const path = String(url);
      if (path.endsWith("/auth/console-session/handover")) window.__step("handover");
      if (/handoff=waiting/.test(path) && init?.headers?.authorization) init.signal?.addEventListener("abort", () => window.__step("cancelled"));
      return fetchNow(url, init);
    };
  });
  const held = [];
  await page.route(/\/v1\/admin\/conversations\?handoff=waiting/, (route) => (route.request().headers().authorization ? held.push(route) : route.continue()));
  await keySignIn(page);
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await tryNewConsole(page);
  expect(order.slice(0, 2)).toEqual(["cancelled", "handover"]);
  await page.unroute(/\/v1\/admin\/conversations\?handoff=waiting/);
  const cookie = await consoleCookie(context);
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/", secure: false });
  expect(cookie.value).toMatch(/^ga_cc_/);
  expect(await page.evaluate((k) => [sessionStorage.getItem(k), localStorage.getItem("m-ai-a-console")], KEY)).toEqual([null, "new"]);

  // The classic console again, with nothing in the tab: it finds the session in the cookie (no forward: no sign-in here).
  await page.goto("/admin/#/assistants");
  await expect(title(page)).toHaveText(/Assistants/);
  await expect(page.locator(".login")).toHaveCount(0);
  expect(await page.evaluate((k) => sessionStorage.getItem(k), KEY)).toBeNull();
  // The way back to the new console is in the menu, beside Help, and no longer an offer in the account's menu.
  const back = page.locator(".side").getByRole("button", { name: "New console" });
  await expect(back).toHaveAttribute("title", "Back to the new console");
  await page.locator("details.account summary").click();
  await expect(page.getByRole("button", { name: "Try the new console" })).toBeHidden();
  await page.locator("details.account summary").click();
  await back.click();
  await page.waitForURL(/\/console\//);
  await page.goBack();
  await expect(title(page)).toHaveText(/Assistants/);
  // A write that gives no way in.
  const made = await pageApi(page, "POST", "/assistants", { name: "Cookie assistant" });
  expect(made.name).toBe("Cookie assistant");

  // A write that does: the console asks for the key, a wrong one is refused, then the same request goes through.
  allowConsoleError(page, /status of 403 .*\/v1\/admin\/(keys|session\/confirm)/);
  // Not awaited here: it answers once the dialog below is done.
  await page.evaluate(() => {
    window.__made = import("/admin/lib/ui.js").then((ui) => ui.api("POST", "/keys", { name: "from the cookie" }));
  });
  const dialog = page.locator("dialog.confirm-again");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(CONFIRM_TEXT);
  await expect(dialog.locator('input[name="adminKey"]')).toBeFocused();
  await dialog.locator('input[name="adminKey"]').fill("ga_admin_wrong");
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(dialog.locator('input[aria-invalid="true"]')).toBeVisible();
  // The refusal names what was asked: the key.
  await expect(dialog.locator(".notice.error")).toHaveText("The admin key is wrong.");
  await dialog.locator('input[name="adminKey"]').fill(key());
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(dialog).toBeHidden();
  const created = await page.evaluate(() => window.__made);
  expect(created.key).toMatch(/^ga_admin_/);

  // Sign out: the server ends the session and clears the cookie; the page is signed out after a reload too.
  await page.locator("details.account summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator(".login")).toBeVisible();
  expect(await consoleCookie(context)).toBeUndefined();
  await page.reload();
  await expect(page.locator(".login")).toBeVisible();
});

test("a password sign-in moves into the cookie; a copy of its tab goes on there; the choice forwards the next sign-in", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  const email = await editorWithPassword(request, baseURL);
  await passwordSignIn(page, email);
  const token = await page.evaluate((k) => sessionStorage.getItem(k), KEY);
  expect(token).toMatch(/^ga_cs_/);
  await tryNewConsole(page);
  expect((await consoleCookie(context))?.value).toMatch(/^ga_cc_/);
  // The token it had is dead now: a copy of the old tab finds the session in the cookie and goes on.
  const stale = await context.newPage();
  allowConsoleError(stale, /status of 401 .*\/v1\/admin\/me/);
  await english(stale);
  await stale.addInitScript(([k, t]) => sessionStorage.getItem(k) || sessionStorage.setItem(k, t), [KEY, token]);
  await stale.goto("/admin/#/overview");
  await expect(title(stale)).toBeVisible();
  await expect(stale.locator(".login")).toHaveCount(0);
  expect((await stale.request.get("/v1/admin/me", { headers: { authorization: `Bearer ${token}` } })).status()).toBe(401);
  await stale.close();

  // On this person's session the dialog asks for the password, and a wrong one is named as such. The request is answered
  // here as a marked one (an editor makes no marked call); the proof goes to the server as it is.
  await page.goto("/admin/#/overview");
  await expect(title(page)).toBeVisible();
  allowConsoleError(page, /status of 403 .*\/v1\/admin\/(assistants|session\/confirm)/);
  const marked = { error: { code: "forbidden", message: "confirm it is you", details: { reason: "confirm_required", action: "users.invite", methods: ["password"] } } };
  await page.route(/\/v1\/admin\/assistants$/, (route) => (route.request().method() === "POST" ? route.fulfill({ status: 403, json: marked }) : route.continue()));
  await page.evaluate(() => {
    window.__marked = import("/admin/lib/ui.js").then((ui) => ui.api("POST", "/assistants", { name: "Not made" })).then(() => "made", () => "refused");
  });
  const dialog = page.locator("dialog.confirm-again");
  await expect(dialog).toContainText(CONFIRM_TEXT);
  await dialog.locator('input[name="current"]').fill("not the password");
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(dialog.locator(".notice.error")).toHaveText("The current password is wrong.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.__marked)).toBe("refused");

  // A person with an authenticator app confirms with a code. Refused, it says why (the server's answers, given here).
  allowConsoleError(page, /status of 429 .*\/v1\/admin\/session\/confirm/);
  marked.error.details.methods = ["totp"];
  const refusals = [
    [403, { reason: "step_up", cause: "code_used", methods: ["totp"] }, "This code was already used. Wait for the next code (at most 30 seconds)."],
    [403, { reason: "step_up", cause: "code_wrong", methods: ["totp"] }, "The code is wrong. Check that your phone's time is correct."],
    [429, { reason: "code_limit", limit: 10, windowSeconds: 900 }, "Too many codes or passwords in a short time. Wait a few minutes and try again."],
  ];
  let answer = null;
  await page.route(/\/v1\/admin\/session\/confirm$/, (route) => route.fulfill({ status: answer[0], json: { error: { code: answer[0] === 429 ? "rate_limited" : "forbidden", message: "refused", details: answer[1] } } }));
  await page.evaluate(() => {
    window.__marked = import("/admin/lib/ui.js").then((ui) => ui.api("POST", "/assistants", { name: "Not made" })).then(() => "made", () => "refused");
  });
  for (const refusal of refusals) {
    answer = refusal;
    await dialog.locator('input[name="code"]').fill("123456");
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog.locator(".notice.error")).toHaveText(refusal[2]);
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await page.unroute(/\/v1\/admin\/session\/confirm$/);
  await page.unroute(/\/v1\/admin\/assistants$/);

  // Signed out, then in again with the password: the browser chose the new console, so the sign-in goes there.
  await page.goto("/admin/");
  await page.locator("details.account summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator(".login")).toBeVisible();
  await page.locator(".login input[type=email]").first().fill(email);
  await page.locator('.login input[autocomplete="current-password"]').fill(PW);
  await page.locator(".login form.signin-form button[type=submit]").click();
  await page.waitForURL(/\/console\//);
  expect((await consoleCookie(context))?.value).toMatch(/^ga_cc_/);
  expect(await page.evaluate((k) => sessionStorage.getItem(k), KEY)).toBeNull();
});

test("while a sign-in moves to the new console, the page it came from takes no click; one that cannot move goes on there", async ({ page, request, baseURL }) => {
  await fromSources(page);
  const email = await editorWithPassword(request, baseURL);
  await english(page);
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console", "new"));
  const signIn = async () => {
    await page.goto("/admin/");
    await page.locator(".login input[type=email]").first().fill(email);
    await page.locator('.login input[autocomplete="current-password"]').fill(PW);
    await page.locator(".login form.signin-form button[type=submit]").click();
  };
  const forgot = page.getByRole("button", { name: "Forgot password?" });
  const still = page.locator("#app > [inert]");
  const handover = "**/auth/console-session/handover";

  allowConsoleError(page, /status of 409 .*\/auth\/console-session\/handover/);
  await page.route(handover, (route) => route.fulfill({ status: 409, json: { error: { code: "conflict", message: "refused" } } }), { times: 1 });
  await signIn();
  await expect(title(page)).toBeVisible();
  await expect(still).toHaveCount(0);
  await page.evaluate(() => sessionStorage.clear());

  let go;
  const gate = new Promise((r) => (go = r));
  const asked = page.waitForRequest(handover);
  await page.route(handover, async (route) => (await gate, route.continue()), { times: 1 });
  await signIn();
  await asked;
  await expect(still).toHaveClass(/login/);
  await expect(forgot.click({ timeout: 1000 })).rejects.toThrow();
  go();
  await page.waitForURL(/\/console\//);
});

test("a sign-in that moves to the new console: no answer opens this one, and a page that does not load leaves this one usable", async ({ page, request, baseURL }) => {
  await fromSources(page);
  // Read a moment after its stream opens, so also between the cookies cleared here and the next page: refused then.
  await steadyCount(page);
  const email = await editorWithPassword(request, baseURL);
  await english(page);
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console", "new"));
  await page.clock.install();
  const signIn = async () => {
    await page.goto("/admin/");
    await page.locator(".login input[type=email]").first().fill(email);
    await page.locator('.login input[autocomplete="current-password"]').fill(PW);
    await page.locator(".login form.signin-form button[type=submit]").click();
  };
  const still = page.locator("#app > [inert]");
  const handover = "**/auth/console-session/handover";

  let first;
  const held = new Promise((r) => (first = r));
  await page.route(handover, (route) => (first ? (first(route), (first = null)) : route.fallback()));
  await signIn();
  const move = await held;
  await expect(still).toHaveClass(/login/);
  await page.clock.fastForward(16_000);
  await expect(title(page)).toBeVisible();
  await expect(still).toHaveCount(0);
  // Answered after all: this console goes on, on the session that moved.
  const kept = () => page.evaluate(() => sessionStorage.getItem("m-ai-a-admin-key"));
  expect(await kept()).toMatch(/^ga_cs_/);
  await move.continue();
  await expect.poll(kept).toBeNull();
  const before = await title(page).innerText();
  await page.evaluate(() => void (location.hash = "#/knowledge"));
  await expect(title(page)).not.toHaveText(before);
  await expect(page.locator("dialog[open], section.page .notice.error")).toHaveCount(0);
  await page.context().clearCookies();

  // Nor is the question whether this sign-in can move answered in time: it stays here, also when the answer comes after all.
  const security = await hold(page, /\/v1\/admin\/me\/security$/);
  let moves = 0;
  page.on("request", (r) => new URL(r.url()).pathname === "/auth/console-session/handover" && moves++);
  await signIn();
  await expect.poll(security.asked).toBe(1);
  await expect(still).toHaveClass(/login/);
  await page.clock.fastForward(16_000);
  await expect(title(page)).toBeVisible();
  await expect(still).toHaveCount(0);
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === "/v1/admin/me/security");
  security.open();
  await (await answered).finished();
  await page.evaluate(() => void (location.hash = "#/conversations"));
  await expect(title(page)).toHaveText(/Conversations/);
  expect(await kept()).toMatch(/^ga_cs_/);
  expect(moves).toBe(0);
  await page.evaluate(() => sessionStorage.clear());

  // The browser stays where it is, as when the load is stopped.
  const loads = page.waitForRequest((r) => r.isNavigationRequest() && new URL(r.url()).pathname.startsWith("/console/"));
  await page.route("**/console/**", (route) => (route.request().isNavigationRequest() ? route.fulfill({ status: 204 }) : route.fallback()));
  await signIn();
  await loads;
  await expect(still).toHaveClass(/login/);
  await page.clock.fastForward(6_000);
  await expect(still).toHaveCount(0);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Forgot password?" })).toBeVisible();
});

test("a tab on the cookie checks when looked at again: someone else's session reloads it for them, an ended one asks to sign in again", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  const mine = await freshKey(request);
  await keySignIn(page, mine.key);
  await tryNewConsole(page);
  await page.goto("/admin/#/overview");
  await expect(title(page)).toBeVisible();
  await expect(named(page)).toHaveText(mine.apiKey.name);

  // Someone else signs in elsewhere in the browser: this tab, looked at again, is drawn afresh for them.
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(named(page)).toHaveText(email);

  // Their session ends (expired, say): looked at again, the tab asks to sign in again, with their password (they signed
  // in with it, though this tab itself signed in with a key).
  await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE carrier = 'cookie' AND user_id = (SELECT id FROM console_users WHERE email = ${email})`, preview.database);
  await lookAgain(page);
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible();
  await expect(again.locator('input[autocomplete="current-password"]')).toBeVisible();
});

test("the same person signed in again after their role or sites were lowered: an open tab is drawn afresh for them", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  const id = (await (await admin(request, "GET", "/users")).json()).find((u) => u.email === email).id;
  const assistantId = (await (await admin(request, "POST", "/assistants", { name: "Lowered sites" })).json()).id;
  const site = (await (await admin(request, "POST", "/widgets", { assistantId, name: "One site" })).json()).widget.id;
  const menu = (view) => page.locator(`.nav [data-view="${view}"]`);
  const seen = () => page.evaluate(() => import("/admin/lib/auth.js").then(({ me }) => ({ role: me?.role, widgetScope: me?.widgetScope ?? null })));
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/overview");
  await expect(title(page)).toHaveText(/Overview/);
  await expect(named(page)).toHaveText(email);

  // Elsewhere an editor is made an agent (their sessions end) and signs in again in this browser: the tab looked at
  // again shows what an agent may open, not the editor's pages.
  expect((await admin(request, "PATCH", `/users/${id}`, { role: "agent" })).status()).toBe(200);
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  // The agent's menu itself: the page is loaded again for the new role, and while it is empty it has no Overview either.
  await expect(page.locator('.nav:has([data-view="inbox"]):not(:has([data-view="overview"]))')).toHaveCount(1);
  await expect.poll(seen).toEqual({ role: "agent", widgetScope: null });

  // Their sites are narrowed and they sign in again: the same role, yet the page is drawn afresh for one site (nothing
  // typed: drawn again in place, not reloaded).
  await page.evaluate(() => {
    document.querySelector(".nav").setAttribute("data-drawn-before", "");
    window.__samePage = true;
  });
  expect((await admin(request, "PATCH", `/users/${id}`, { widgetScope: [site] })).status()).toBe(200);
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(page.locator(".nav[data-drawn-before]")).toHaveCount(0);
  await expect(menu("inbox")).toHaveCount(1);
  await expect.poll(seen).toEqual({ role: "agent", widgetScope: [site] });
  expect(await page.evaluate(() => window.__samePage === true)).toBe(true);
});

/** The page says that it waits for a busy server. */
const waiting = (scope) => scope.locator(".loading").filter({ hasText: /^The server is not answering yet/ });

/** What a tab at "Sign in again" asks when it is looked at again: who the browser's session is; and then who that is now. */
const SESSION = /\/auth\/console-session$/;
const ME = /\/v1\/admin\/me$/;
/** Holds what the page asks at `url` until `open()`; `asked()`: how many times it asked. */
async function hold(page, url) {
  let open = () => {};
  const opened = new Promise((r) => (open = r));
  let n = 0;
  await page.route(url, async (route) => {
    n++;
    await opened;
    await route.continue().catch(() => {});
  });
  return { open, asked: () => n };
}

/**
 * A tab on the cookie with a new knowledge source's name typed (`draft`, in the field `name`), at "Sign in again"
 * (`again`): its session ended, and it was refused before anyone signed in again (`end()` does the same another time).
 * Not `typed`: on Conversations, with nothing typed.
 */
async function refusedInTheGap({ page, context, request, baseURL }, typed = true) {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409|429|503) .*\/v1\/admin\//);
  // Someone else's session in the cookie loads the page again for them: the browser asks first, and the person stays.
  const asked = browserAsks(page);
  await english(page);
  await steadyCount(page);
  // How many times the page asked who the browser's session is, and how many answers it has done with.
  await page.addInitScript(() => {
    window.__asked = window.__heard = 0;
    const fetchNow = window.fetch;
    window.fetch = async (url, init) => {
      if (!String(url).endsWith("/auth/console-session")) return fetchNow(url, init);
      window.__asked++;
      const res = await fetchNow(url, init);
      const read = res.json.bind(res);
      res.json = async () => {
        const data = await read();
        setTimeout(() => window.__heard++);
        return data;
      };
      return res;
    };
  });
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  await page.goto(typed ? "/admin/#/knowledge" : "/admin/#/conversations");
  await expect(title(page)).toHaveText(typed ? /Knowledge/ : /Conversations/);
  const draft = `Kept over the gap ${Date.now()}`;
  const form = typed ? await typedSource(page, draft) : null;
  const again = page.getByRole("dialog", { name: "Sign in again" });
  const end = async () => {
    // Asked again only once the dialog of the time before has left the page, with the next frame after it closed.
    await expect(page.locator("dialog.sign-in-again")).toHaveCount(0);
    await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE carrier = 'cookie' AND user_id = (SELECT id FROM console_users WHERE email = ${email})`, preview.database);
    await pageApi(page, "GET", "/me").catch(() => {});
    await expect(again).toBeVisible();
    // The page asked whose session the browser has before it asked the person: it has done with that answer too.
    await expect.poll(() => page.evaluate(() => window.__asked - window.__heard)).toBe(0);
  };
  await end();
  const heard = () => page.evaluate(() => window.__heard);
  return {
    asked,
    email,
    draft,
    form,
    name: form?.locator('input[name="name"]'),
    again,
    password: again.locator('input[autocomplete="current-password"]'),
    end,
    heard,
    /** The tab is looked at again, and has done with the answer. */
    async lookedAt() {
      const before = await heard();
      await lookAgain(page);
      await expect.poll(heard).toBeGreaterThan(before);
    },
    /** Whose session of the browser this tab runs on, if any. */
    runsOn: () => page.evaluate(() => import("/admin/lib/session.js").then((s) => s.cookieSession()?.actor.email ?? null)),
    ownKey: () => page.evaluate((k) => !!sessionStorage.getItem(k), KEY),
  };
}

test("a tab refused between the end of its session and a new sign-in elsewhere goes on by itself for the same person only", async ({ page, context, request, baseURL }) => {
  const { asked, email, draft, form, name, again, heard, lookedAt, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  const keepsAsking = async () => {
    await expect(again).toBeVisible();
    expect(await runsOn()).toBeNull();
    await expect(named(page)).toHaveText(email);
  };
  // Nobody is signed in: looked at again, it keeps asking the person, and the server once however often it is told.
  await lookedAt();
  await keepsAsking();
  const before = await heard();
  const times = await page.evaluate(async () => {
    const before = window.__asked;
    for (let i = 0; i < 20; i++) {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    }
    // The question goes out once the page has read, from what it keeps, that the new console is served to everyone.
    await new Promise((r) => setTimeout(r));
    return window.__asked - before;
  });
  expect(times).toBe(1);
  await expect.poll(heard).toBe(before + 1);

  // Someone else signs in in this browser: the tab never runs on their session, and keeps asking with the draft behind.
  await cookieOf(context, baseURL, await editorWithPassword(request, baseURL));
  await lookedAt();
  await expect.poll(() => asked.prompts).toEqual(["beforeunload"]);
  await keepsAsking();
  await expect(name).toHaveValue(draft);

  // The same address in another organization, or invited anew in this one, is not the person of this page either.
  await cookieOf(context, baseURL, email);
  for (const change of [(s) => (s.tenantId = "ten_other"), (s) => (s.actor.id = "usr_other")]) {
    await page.route(SESSION, async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      change(json.session);
      await route.fulfill({ response, json });
    });
    await lookedAt();
    await keepsAsking();
    await page.unroute(SESSION);
  }

  // The same person signed in again in another tab: looked at again, this one goes on where it was, and Add works.
  await lookAgain(page);
  await expect(again).toHaveCount(0);
  expect(await runsOn()).toBe(email);
  await expect(name).toHaveValue(draft);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => sourcesNamed(draft)).toBe(1);
  await expect(named(page)).toHaveText(email);
});

test("the browser's session is told late to a tab whose person signed in there meanwhile: the tab stays on that sign-in", async ({ page, context, request, baseURL }) => {
  const { email, draft, name, again, password, heard, runsOn, ownKey } = await refusedInTheGap({ page, context, request, baseURL });
  await cookieOf(context, baseURL, email);
  const session = await hold(page, SESSION);
  const before = await heard();
  await lookAgain(page);
  await expect.poll(session.asked).toBe(1);
  await password.fill(PW);
  await password.press("Enter");
  await expect(again).toHaveCount(0);
  session.open();
  await expect.poll(heard).toBe(before + 1);
  expect([await runsOn(), await ownKey()]).toEqual([null, true]);
  await expect(name).toHaveValue(draft);
});

test("the browser's session is told late to a tab that went to the sign-in page meanwhile: it stays there", async ({ page, context, request, baseURL }) => {
  const { email, again, heard, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  await cookieOf(context, baseURL, email);
  const session = await hold(page, SESSION);
  const before = await heard();
  await lookAgain(page);
  await expect.poll(session.asked).toBe(1);
  await again.getByRole("button", { name: "Go to the sign-in page" }).click();
  await expect(page.locator(".login")).toBeVisible();
  session.open();
  await expect.poll(heard).toBe(before + 1);
  expect(await runsOn()).toBeNull();
  await expect(page.locator(".login")).toBeVisible();
});

test("a password being typed in \"Sign in again\" is not cut short: the tab goes on by itself only once nothing is typed there", async ({ page, context, request, baseURL }) => {
  const { email, draft, name, again, password, heard, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  await cookieOf(context, baseURL, email);
  // The click into the field is what the tab is looked at again for: the answer comes while the person types.
  const session = await hold(page, SESSION);
  const before = await heard();
  await lookAgain(page);
  await expect.poll(session.asked).toBe(1);
  await password.click();
  await page.keyboard.type("a quiet ");
  session.open();
  await expect.poll(heard).toBe(before + 1);
  await page.keyboard.type("bookshelf");
  await expect(password).toHaveValue("a quiet bookshelf");
  await expect(name).toHaveValue(draft);
  expect(await runsOn()).toBeNull();

  await password.press("ControlOrMeta+a");
  await password.press("Delete");
  await lookAgain(page);
  await expect(again).toHaveCount(0);
  await expect(name).toHaveValue(draft);
});

test("a password filled in by itself in \"Sign in again\" does not keep the tab from going on; one being sent does", async ({ page, context, request, baseURL }) => {
  const { email, draft, name, again, password, end, heard, runsOn, ownKey } = await refusedInTheGap({ page, context, request, baseURL });
  /** As a password manager's extension does: from a script, not from the person's keyboard. */
  const filledIn = () =>
    password.evaluate((el, value) => {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, PW);
  await filledIn();
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(again).toHaveCount(0);

  // The browser's own: its events are as the person's, and it marks the field.
  await end();
  await password.click();
  await page.keyboard.type(PW);
  await password.evaluate((el) => {
    el.matches = (what) => what === ":autofill" || HTMLInputElement.prototype.matches.call(el, what);
  });
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(again).toHaveCount(0);
  await expect(name).toHaveValue(draft);

  // Sent while the tab asks: its answer is waited for, and signs this tab in on its own.
  await end();
  await cookieOf(context, baseURL, email);
  const [session, sent] = [await hold(page, SESSION), await hold(page, /\/auth\/password$/)];
  const before = await heard();
  await lookAgain(page);
  await expect.poll(session.asked).toBe(1);
  await filledIn();
  await again.getByRole("button", { name: "Sign in", exact: true }).first().click();
  await expect.poll(sent.asked).toBe(1);
  session.open();
  await expect.poll(heard).toBe(before + 1);
  await expect(again).toBeVisible();
  expect(await runsOn()).toBeNull();
  sent.open();
  await expect(again).toHaveCount(0);
  expect([await runsOn(), await ownKey()]).toEqual([null, true]);
  await expect(name).toHaveValue(draft);
});

test("\"Sign in again\" that waits for a busy server is a sign-in under way: someone else's session does not load the page again", async ({ page, context, request, baseURL }) => {
  const { asked, draft, name, again, password, ownKey } = await refusedInTheGap({ page, context, request, baseURL });
  let busy = true;
  await page.route(ME, (route) => (busy ? route.fulfill({ status: 503, json: { error: { code: "busy", message: "not now" } } }) : route.fallback()));
  await password.fill(PW);
  await again.getByRole("button", { name: "Sign in", exact: true }).first().click();
  await expect(waiting(again)).toBeVisible();
  await cookieOf(context, baseURL, await editorWithPassword(request, baseURL));
  // Looked at again, the tab does not even ask whose session the browser has.
  const asks = await page.evaluate(async () => {
    const before = window.__asked;
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r));
    return window.__asked - before;
  });
  expect(asks).toBe(0);
  await expect(waiting(again)).toBeVisible();
  busy = false;
  await expect(again).toHaveCount(0);
  await expect(name).toHaveValue(draft);
  expect(await ownKey()).toBe(true);
  // The browser was never asked to leave the page.
  expect(asked.prompts).toEqual([]);
});

test("a tab that goes on by itself while its person starts typing the password writes none of it into the page", async ({ page, context, request, baseURL }) => {
  const { email, draft, name, again, password } = await refusedInTheGap({ page, context, request, baseURL });
  await cookieOf(context, baseURL, email);
  const who = await hold(page, ME);
  await password.click();
  await lookAgain(page);
  await expect.poll(who.asked).toBe(1);
  // Nothing is typed or sent there any more: the tab is going on.
  await page.keyboard.type("a quiet ");
  await expect(password).toHaveValue("");
  who.open();
  await expect(again).toHaveCount(0);
  await expect(page.locator("dialog[open] .top h2")).toBeFocused();
  await page.keyboard.type("bookshelf");
  await expect(name).toHaveValue(draft);
});

test("\"Sign in again\" closed by the person while the tab goes on: they go on writing where they were", async ({ page, context, request, baseURL }) => {
  const { email, draft, name, again, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  await cookieOf(context, baseURL, email);
  const who = await hold(page, ME);
  await lookAgain(page);
  await expect.poll(who.asked).toBe(1);
  await page.keyboard.press("Escape");
  await expect(again).toHaveCount(0);
  await name.click();
  await page.keyboard.press("End");
  const told = page.locator("[aria-live]").filter({ hasText: "Signed in again. You can save now." });
  who.open();
  await expect(told).not.toHaveCount(0);
  await page.keyboard.type(", and more");
  await expect(name).toHaveValue(`${draft}, and more`);
  expect(await runsOn()).toBe(email);
});

test("a tab that cannot be told who the person is now asks again when next looked at", async ({ page, context, request, baseURL }) => {
  const { email, draft, name, again, password, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  await cookieOf(context, baseURL, email);
  await password.click();
  // Too many requests, then a server that says it is busy.
  for (const [status, code] of [[429, "rate_limited"], [503, "unavailable"]]) {
    let failed = 0;
    await page.route(ME, (route) => (failed++, route.fulfill({ status, json: { error: { code, message: "Not now" } } })));
    await lookAgain(page);
    await expect.poll(() => failed).toBe(1);
    await expect.poll(runsOn).toBeNull();
    // The person can sign in there as before.
    await expect(again).toBeVisible();
    await expect(password).toBeFocused();
    await expect(again.locator(".dlg-body")).toHaveJSProperty("inert", false);
    await page.unroute(ME);
  }
  await lookAgain(page);
  await expect(again).toHaveCount(0);
  expect(await runsOn()).toBe(email);
  await expect(name).toHaveValue(draft);
});

test("someone else signs in while a tab goes on by itself: after Stay it asks as before, and goes on once its person is back", async ({ page, context, request, baseURL }) => {
  const { asked, email, draft, name, again, lookedAt, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  const other = await editorWithPassword(request, baseURL);
  // The tab is told of its person's session; who they are now is asked when someone else's is there.
  await cookieOf(context, baseURL, email);
  await page.route(
    SESSION,
    async (route) => {
      const response = await route.fetch();
      await cookieOf(context, baseURL, other);
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await lookAgain(page);
  await expect.poll(() => asked.prompts).toEqual(["beforeunload"]);
  await expect(again.locator(".dlg-body")).toHaveJSProperty("inert", false);
  expect(await runsOn()).toBeNull();
  // Looked at again: it keeps asking, and the browser does not.
  await lookedAt();
  await expect(again).toBeVisible();
  expect(await runsOn()).toBeNull();
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(again).toHaveCount(0);
  expect(await runsOn()).toBe(email);
  await expect(name).toHaveValue(draft);
  expect(asked.prompts).toEqual(["beforeunload"]);
});

test("a tab that goes on by itself for other sites, with nothing typed: a password being typed goes nowhere while the page is drawn afresh", async ({ page, context, request, baseURL }) => {
  const { email, again, password, end, runsOn } = await refusedInTheGap({ page, context, request, baseURL }, false);
  const id = (await (await admin(request, "GET", "/users")).json()).find((u) => u.email === email).id;
  const assistantId = (await (await admin(request, "POST", "/assistants", { name: "Other sites" })).json()).id;
  const site = (await (await admin(request, "POST", "/widgets", { assistantId, name: "One site" })).json()).widget.id;
  // The focus is in the page's search when its session ends.
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(again).toHaveCount(0);
  const search = page.getByPlaceholder("Search titles and people");
  await search.click();
  await end();

  expect((await admin(request, "PATCH", `/users/${id}`, { widgetScope: [site] })).status()).toBe(200);
  await cookieOf(context, baseURL, email);
  let open = () => {};
  const opened = new Promise((r) => (open = r));
  let asked = 0;
  await page.route(ME, async (route) => {
    if (++asked === 2) await opened;
    await route.continue().catch(() => {});
  });
  await password.click();
  await lookAgain(page);
  // Who they are is asked anew for the page to be drawn; the old one is still there.
  await expect.poll(() => asked).toBe(2);
  await expect(again).toHaveCount(0);
  await expect(title(page)).toBeFocused();
  await page.keyboard.type("a quiet bookshelf");
  await expect(search).toHaveValue("");
  open();
  await expect.poll(() => page.evaluate(() => import("/admin/lib/auth.js").then(({ me }) => me?.widgetScope ?? null))).toEqual([site]);
  expect(await runsOn()).toBe(email);
});

/**
 * An editor with `scope` (null: every site) types a new knowledge source's name in a tab on the cookie; elsewhere their
 * sites become `next` and they sign in again; the tab is looked at again. Returns the browser's prompts and the field.
 */
async function sitesChangedWhileTyping({ page, context, request, baseURL }, scope, next, leave) {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  const id = (await (await admin(request, "GET", "/users")).json()).find((u) => u.email === email).id;
  const assistantId = (await (await admin(request, "POST", "/assistants", { name: "Changed sites" })).json()).id;
  const site = (await (await admin(request, "POST", "/widgets", { assistantId, name: "One site" })).json()).widget.id;
  const sites = (v) => (v === "one" ? [site] : null);
  if (scope) expect((await admin(request, "PATCH", `/users/${id}`, { widgetScope: sites(scope) })).status()).toBe(200);
  const prompts = [];
  page.on("dialog", (d) => {
    prompts.push(d.type());
    return leave ? d.accept() : d.dismiss();
  });
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toHaveText(/Knowledge/);
  await page.getByRole("button", { name: "Add knowledge" }).click();
  const field = page.locator('dialog[open] input[name="name"]');
  await field.fill("A draft not saved yet");
  expect(await page.evaluate(() => import("/admin/lib/ui.js").then((ui) => ui.hasUnsaved()))).toBe(true);

  expect((await admin(request, "PATCH", `/users/${id}`, { widgetScope: sites(next) })).status()).toBe(200);
  await cookieOf(context, baseURL, email);
  const loaded = leave ? page.waitForEvent("load") : null;
  await lookAgain(page);
  await expect.poll(() => prompts).toEqual(["beforeunload"]);
  await loaded;
  // Whose sites the page is drawn for: "every", or their ids ("none" while it signs in).
  const seen = () => page.evaluate(() => import("/admin/lib/auth.js").then(({ me }) => (me ? (me.widgetScope ?? "every") : "none")));
  return { prompts, field, seen, site };
}

test("the same person signed in again after their sites were narrowed, with something typed: the browser asks first, and Stay keeps it", async ({ page, context, request, baseURL }) => {
  const { prompts, field, seen } = await sitesChangedWhileTyping({ page, context, request, baseURL }, null, "one", false);
  await expect(field).toHaveValue("A draft not saved yet");
  // Not drawn afresh: still the page drawn before.
  expect(await seen()).toBe("every");
  // Asked once: the tab runs on the new session, so it does not ask again by itself.
  await page.waitForTimeout(1000);
  await lookAgain(page);
  await page.waitForTimeout(1000);
  expect(prompts).toEqual(["beforeunload"]);
  await expect(field).toHaveValue("A draft not saved yet");
});

test("the same person signed in again after their sites were widened, with something typed: the browser asks first, and Leave draws the page for every site", async ({ page, context, request, baseURL }) => {
  const { field, seen } = await sitesChangedWhileTyping({ page, context, request, baseURL }, "one", null, true);
  await expect(title(page)).toHaveText(/Knowledge/);
  await expect.poll(seen).toBe("every");
  await expect(field).toHaveCount(0);
});

/** The knowledge form opened from Knowledge, with a manual source's name typed. */
async function typedSource(page, name) {
  await page.getByRole("button", { name: "Add knowledge" }).click();
  const form = page.locator("dialog[open] form").filter({ has: page.locator('input[name="name"]') });
  await form.locator('select[name="type"]').selectOption("manual");
  await form.locator('input[name="name"]').fill(name);
  return form;
}
const sourcesNamed = async (name) => (await withTestDatabase((sql) => sql`SELECT count(*)::int AS n FROM knowledge_sources WHERE name = ${name}`, preview.database))[0].n;

const signInAgain = (page) => page.getByRole("dialog", { name: "Sign in again" });
/** This person's session in the cookie ends (expired, say). */
const endSession = (email) => withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE carrier = 'cookie' AND user_id = (SELECT id FROM console_users WHERE email = ${email})`, preview.database);
/** The waiting count is read in the background, and finds the session ended before the tab is looked at. */
const readInBackground = (page) => page.evaluate(() => import("/admin/lib/waiting.js").then((w) => w.checkWaitingNow()));
/** The session this tab runs on (its public id), or null. */
const runsOn = (page) => page.evaluate(() => import("/admin/lib/session.js").then((s) => s.cookieSession()?.id ?? null));
/** The tab is looked at again, and its question who the browser's session is was answered. */
async function lookedAt(page) {
  const answered = page.waitForResponse((r) => r.url().endsWith("/auth/console-session"));
  await lookAgain(page);
  await (await answered).finished();
  await page.waitForTimeout(300);
}
/** A moment the test waits for (done), and lets come (open). */
function gate() {
  let open = () => {};
  const done = new Promise((r) => (open = r));
  return { done, open };
}
/** What the browser asked; `leave`: whether the person leaves the page. */
function browserAsks(page) {
  const asked = { prompts: [], leave: false };
  page.on("dialog", (d) => {
    asked.prompts.push(d.type());
    return asked.leave ? d.accept() : d.dismiss();
  });
  return asked;
}

test("a background read finds the session ended first: once the same person signed in again elsewhere, the tab goes on where it was", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toHaveText(/Knowledge/);
  const draft = `Kept over the gap ${Date.now()}`;
  const form = await typedSource(page, draft);

  await endSession(email);
  await readInBackground(page);
  await expect(signInAgain(page)).toBeVisible();
  // Nobody signed in meanwhile: it keeps asking.
  await lookedAt(page);
  await expect(signInAgain(page)).toBeVisible();

  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(signInAgain(page)).toHaveCount(0);
  await expect(form.locator('input[name="name"]')).toHaveValue(draft);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => sourcesNamed(draft)).toBe(1);
  await expect(named(page)).toHaveText(email);
});

test("the session ends while someone writes, and they sign in again in another tab before they pause: this one goes on without asking", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toHaveText(/Knowledge/);
  const draft = `Written over the gap ${Date.now()}`;
  const form = await typedSource(page, draft);
  await page.evaluate(() => {
    window.__asked = 0;
    new MutationObserver(() => document.querySelector("dialog.sign-in-again") && window.__asked++).observe(document.body, { childList: true, subtree: true });
  });
  const mine = await runsOn(page);
  await endSession(email);
  await form.locator('input[name="name"]').pressSequentially(" once more");
  await readInBackground(page);
  await expect.poll(() => runsOn(page)).toBeNull();
  await cookieOf(context, baseURL, email);

  // Nobody looks at the tab again: at the pause it finds the new session by itself.
  await expect.poll(() => runsOn(page), { timeout: 10_000 }).toMatch(/^ses_/);
  expect(await runsOn(page)).not.toBe(mine);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => sourcesNamed(`${draft} once more`)).toBe(1);
  expect(await page.evaluate(() => window.__asked)).toBe(0);
});

test("a background read finds the session ended first, then someone else signs in: whoever stays on the page saves nothing as them", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  const other = await editorWithPassword(request, baseURL);
  const asked = browserAsks(page);
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toHaveText(/Knowledge/);
  const draft = `Typed by the one before ${Date.now()}`;
  const form = await typedSource(page, draft);
  await endSession(email);
  await readInBackground(page);
  await expect(signInAgain(page)).toBeVisible();

  // Stay: the page never runs on the other's session, and is not loaded again for that one.
  await cookieOf(context, baseURL, other);
  await lookedAt(page);
  await expect.poll(() => asked.prompts).toEqual(["beforeunload"]);
  await lookedAt(page);
  // Long after the question too.
  await page.waitForTimeout(1500);
  await lookedAt(page);
  expect(await runsOn(page)).toBe(null);
  await expect(signInAgain(page)).toBeVisible();
  // With the window closed, Add is refused and asks again.
  await page.keyboard.press("Escape");
  await expect(signInAgain(page)).toHaveCount(0);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(signInAgain(page)).toBeVisible();
  expect([await sourcesNamed(draft), await runsOn(page)]).toEqual([0, null]);
  await expect(named(page)).toHaveText(email);
  expect(asked.prompts).toEqual(["beforeunload"]);

  // The first person signs in again elsewhere: the page is theirs, and saves what they typed.
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(signInAgain(page)).toHaveCount(0);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => sourcesNamed(draft)).toBe(1);
  // A source of uploaded documents opens its upload by itself.
  await page.getByRole("dialog", { name: `Upload to ${draft}` }).locator(".dlg-close").click();

  // Someone else once more, and the person leaves: nothing of the one before is on the page.
  await typedSource(page, "Left behind");
  await endSession(email);
  await readInBackground(page);
  await expect(signInAgain(page)).toBeVisible();
  asked.leave = true;
  await cookieOf(context, baseURL, other);
  await lookAgain(page);
  await expect(named(page)).toHaveText(other);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  expect(asked.prompts).toEqual(["beforeunload", "beforeunload"]);
});

test("someone else signs in while a form is open: whoever stays is told that nothing was saved, and saves once signed in again", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  const other = await editorWithPassword(request, baseURL);
  const asked = browserAsks(page);
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toHaveText(/Knowledge/);
  const mine = await runsOn(page);
  const draft = `Typed by the one before ${Date.now()}`;
  const form = await typedSource(page, draft);

  // The cookie is the other's now, this tab still names its own session: Add is the first to meet it.
  await steadyCount(page);
  await cookieOf(context, baseURL, other);
  const saved = () => page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/v1/admin/sources"));
  const refused = async (answered) => {
    const answer = await answered;
    expect([answer.status(), answer.request().headers()["x-m-ai-a-session"]]).toEqual([409, mine]);
  };
  const answered = saved();
  const add = form.getByRole("button", { name: "Add", exact: true });
  await add.click();
  await refused(answered);
  await expect.poll(() => asked.prompts).toEqual(["beforeunload"]);
  // Stay: the page asks to sign in, and the form says why nothing was saved. What was typed is there, and Add is free.
  await expect(signInAgain(page)).toBeVisible();
  const why = form.locator(".notice.error");
  await expect(why).toHaveText("Nothing was saved: someone else is signed in to this browser now. Sign in again, then try again.");
  await expect(form).not.toHaveAttribute("aria-busy");
  await expect(form.locator('button[type="submit"]')).toBeEnabled();
  await expect(form.locator('button[type="submit"]')).toHaveText("Add");
  await expect(form.locator('input[name="name"]')).toHaveValue(draft);
  await expect(form.locator('input[name="name"]')).toBeEditable();
  expect([await sourcesNamed(draft), await runsOn(page)]).toEqual([0, null]);
  // What the page still sends is refused too.
  expect(await pageApi(page, "POST", "/sources", { name: draft, type: "manual", config: {} }).then(() => "saved", String)).not.toBe("saved");

  // The right person signs in again over the page: the form's message goes, and the same Add saves it, as them.
  await signInAgain(page).locator('input[autocomplete="current-password"]').fill(PW);
  await signInAgain(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(signInAgain(page)).toHaveCount(0);
  await expect(why).toHaveCount(0);
  await expect(form.locator('input[name="name"]')).toHaveValue(draft);
  await add.click();
  await expect.poll(() => sourcesNamed(draft)).toBe(1);
  await expect(named(page)).toHaveText(email);
  expect(asked.prompts).toEqual(["beforeunload"]);
});

const CODES = Array.from({ length: 10 }, (_, i) => `${String(i).repeat(4)}-abcd-wxyz`);
/** My account of a person on the cookie who has just set the authenticator app up: the window with their recovery codes. */
async function atRecoveryCodes(page) {
  // The answer to the app's right code, without an app: what the page does with the codes is looked at here.
  await page.route("**/v1/admin/me/totp/confirm", (route) => route.fulfill({ json: { recoveryCodes: CODES } }));
  await page.goto("/admin/#/account");
  await page.locator("section.page:not(.pending)").getByRole("button", { name: /^(Set up|Configura)$/ }).click();
  const dialog = page.locator("dialog[open]");
  await dialog.locator('input[autocomplete="current-password"]').fill(PW);
  await dialog.locator('button[type="submit"]').click();
  await dialog.locator('input[name="code"]').fill("123456");
  await dialog.locator('button[type="submit"]').click();
  const list = dialog.locator("ol.codes li");
  await expect(list).toHaveText(CODES);
  return { dialog: dialog.filter({ has: page.locator("ol.codes") }), list };
}

for (const { lang, width, question, stay, leave } of [
  { lang: "en", width: 1366, question: "Close without saving the recovery codes?", stay: "Cancel", leave: "Close anyway" },
  { lang: "it", width: 390, question: "Chiudere senza salvare i codici di recupero?", stay: "Annulla", leave: "Chiudi comunque" },
])
  test(`closing the recovery codes before they are saved asks first (${width} wide, ${lang})`, async ({ page, context, request, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((l) => localStorage.setItem("m-ai-a-admin-lang", l), lang);
    await cookieOf(context, baseURL, await editorWithPassword(request, baseURL));
    const { dialog, list } = await atRecoveryCodes(page);
    const sure = page.getByRole("dialog", { name: question });
    await dialog.locator(".dlg-close").click();
    await expect(sure).toBeVisible();
    // The question is whole on the screen, and nothing in it is wider than its window.
    const box = await sure.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, wide: [el, ...el.querySelectorAll("*")].some((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== "inline") };
    });
    expect(box).toEqual({ in: true, wide: false });
    await sure.getByRole("button", { name: stay }).click();
    await expect(sure).toHaveCount(0);
    await expect(list).toHaveText(CODES);
    await page.keyboard.press("Escape");
    await sure.getByRole("button", { name: leave }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });

for (const change of ["someone else signs in", "the same person signs in again after their sites were narrowed"]) {
  test(`recovery codes are on the page and ${change}: the browser asks first, and they stay until they are saved`, async ({ page, context, request, baseURL }) => {
    allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
    await english(page);
    const email = await editorWithPassword(request, baseURL);
    const asked = browserAsks(page);
    await cookieOf(context, baseURL, email);
    const { dialog, list } = await atRecoveryCodes(page);
    await steadyCount(page);
    if (change.startsWith("someone")) await cookieOf(context, baseURL, await editorWithPassword(request, baseURL));
    else {
      const id = (await (await admin(request, "GET", "/users")).json()).find((u) => u.email === email).id;
      const site = (await (await admin(request, "GET", "/widgets")).json())[0].id;
      expect((await admin(request, "PATCH", `/users/${id}`, { widgetScope: [site] })).status()).toBe(200);
      await cookieOf(context, baseURL, email);
    }
    await lookAgain(page);
    await expect.poll(() => asked.prompts).toEqual(["beforeunload"]);
    if (change.startsWith("someone")) {
      await signInAgain(page).locator('input[autocomplete="current-password"]').fill(PW);
      await signInAgain(page).getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(signInAgain(page)).toHaveCount(0);
    }
    await expect(list).toHaveText(CODES);

    await dialog.getByLabel("I have saved them").check();
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(named(page)).toHaveText(email);
    expect(asked.prompts).toEqual(["beforeunload"]);
  });
}

test("someone else signs in while something is typed in the new console: it stays under a sign-in, and is saved as whoever typed it", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  const email = await editorWithPassword(request, baseURL);
  const other = await editorWithPassword(request, baseURL);
  const asked = browserAsks(page);
  await cookieOf(context, baseURL, email);
  await page.goto("/console/knowledge");
  await page.getByRole("button", { name: "Add knowledge" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add knowledge" });
  const draft = `Typed in the new console ${Date.now()}`;
  await dialog.getByLabel("URL", { exact: true }).fill("https://www.example.invalid/typed/");
  await dialog.getByLabel("Name").fill(draft);
  // Two windows side by side: this one gets the focus back, and what it still sends names the session it had.
  await cookieOf(context, baseURL, other);
  await lookAgain(page);
  const again = signInAgain(page);
  await expect(again).toBeVisible();
  // Someone else uses this browser: until when it waits is said.
  await expect(again.getByText(/^Your session ended\. Sign in again by .+ to go on: what you typed is kept until then\.$/).last()).toBeVisible();
  await expect(page.getByText(other)).toHaveCount(0);

  await again.getByLabel("E-mail").fill(email);
  await again.getByLabel("Password", { exact: true }).fill(PW);
  await again.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(again).toBeHidden();
  await expect(dialog.getByLabel("Name")).toHaveValue(draft);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => sourcesNamed(draft)).toBe(1);
  expect(asked.prompts).toEqual([]);
});

test("an open tab of the new console is signed in too when a sign-in moves over from the classic one, without being looked at", async ({ page, context }) => {
  const open = await context.newPage();
  await open.goto("/console/widgets");
  await expect(open.locator("#signin-key")).toBeAttached();
  await keySignIn(page);
  await expect(open.locator("#signin-key")).toBeAttached();
  await tryNewConsole(page);
  await expect(open.getByRole("heading", { name: "Widgets", level: 1 })).toBeVisible();
  await expect(open.locator("#signin-key")).toHaveCount(0);
});

test("a page that never gets on with the session in the cookie is loaded again once, then asks to sign in", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  let asks = 0;
  const other = { id: "ses_someone_else", tenantId: "ten_other", actor: { type: "user", id: "usr_other", name: null, email: null, role: "editor" } };
  await page.route("**/v1/admin/me", (route) => {
    asks++;
    return route.fulfill({ status: 409, json: { error: { code: "conflict", message: "another session", details: { reason: "session_changed", session: other } } } });
  });
  await page.goto("/admin/");
  await expect(page.locator(".login .notice.warn")).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.locator(".login form.signin-form")).toBeVisible();
  // The first load and the one more.
  expect(asks).toBe(2);
});

test("a tab with a sign-in of its own is left alone when a person signs in elsewhere, also after it ran on the cookie", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const mine = await freshKey(request);
  await cookieOf(context, baseURL, await editorWithPassword(request, baseURL));
  await page.goto("/admin/#/overview");
  await expect(title(page)).toBeVisible();
  expect(await runsOn(page)).toMatch(/^ses_/);
  await page.locator("details.account summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator(".login")).toBeVisible();
  const form = await adminKeyForm(page);
  await form.locator("input").fill(mine.key);
  await form.locator('button[type="submit"]').click();
  await expect(named(page)).toHaveText(mine.apiKey.name);

  await page.evaluate(() => (window.__samePage = true));
  const asked = [];
  page.on("request", (r) => /console-session|keep-alive/.test(r.url()) && asked.push(r.url()));
  await cookieOf(context, baseURL, await editorWithPassword(request, baseURL));
  await lookAgain(page);
  await readInBackground(page);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__samePage === true)).toBe(true);
  await expect(named(page)).toHaveText(mine.apiKey.name);
  expect([asked, (await pageApi(page, "GET", "/me")).type]).toEqual([[], "api_key"]);
});

test("a refused read that comes back while the tab checks its session does not lose the new one", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toHaveText(/Knowledge/);
  await expect(named(page)).toHaveText(email);

  // The order a slow network can give: a read is refused, the person signs in again elsewhere, the tab is looked at and
  // its check meets the new session; the refusal arrives first, then the check's answer.
  const [refused, refusalGo, checked, checkGo] = [gate(), gate(), gate(), gate()];
  const held = (sent, go) => async (route) => {
    const response = await route.fetch();
    sent.open();
    await go.done;
    await route.fulfill({ response });
  };
  // What else the page reads by itself meanwhile waits: it would find the new session first.
  let wait = true;
  await page.route("**/v1/admin/**", (route) => (wait ? undefined : route.continue()));
  await page.route("**/v1/admin/me", held(refused, refusalGo));
  await page.route("**/v1/admin/session/keep-alive", held(checked, checkGo));
  await endSession(email);
  await page.evaluate(() => {
    window.__read = import("/admin/lib/ui.js").then((ui) => ui.api("GET", "/me")).catch((err) => err.code);
  });
  await refused.done;
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await checked.done;
  refusalGo.open();
  await expect(signInAgain(page)).toBeVisible();
  wait = false;
  checkGo.open();
  await expect(signInAgain(page)).toHaveCount(0);
  await expect(named(page)).toHaveText(email);
  expect(await page.evaluate(() => window.__read)).toBe("session_ended");
});

test("a tab signed out on purpose stays so until someone signs in again, and one never on the cookie asks nothing", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /ERR_FAILED/);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  const asked = [];
  page.on("request", (r) => r.url().endsWith("/auth/console-session") && asked.push(r.url()));
  await page.goto("/admin/");
  await expect(page.locator(".login form.signin-form")).toBeVisible();
  expect(asked).toHaveLength(1);
  await lookAgain(page);
  await page.waitForTimeout(500);
  expect(asked).toHaveLength(1);

  // The sign-out does not reach the server, so this browser is still signed in: the page says so instead of looking signed out.
  await cookieOf(context, baseURL, email);
  await page.reload();
  await expect(named(page)).toHaveText(email);
  await page.route("**/v1/admin/logout", (route) => route.abort());
  await page.locator("details.account summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  const said = page.locator("dialog.shown-error");
  await expect(said).toContainText("The sign-out did not reach the server.");
  expect(await consoleCookie(context)).toBeTruthy();
  await said.getByRole("button", { name: "Close" }).last().click();
  await expect(named(page)).toHaveText(email);
  await page.unroute("**/v1/admin/logout");
  await page.locator("details.account summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator(".login form.signin-form")).toBeVisible();
  expect(await consoleCookie(context)).toBeUndefined();
  await lookedAt(page);
  await expect(page.locator(".login form.signin-form")).toBeVisible();

  // Someone signs in in another tab: a password being typed here is not cut short, and none of it goes elsewhere.
  const password = page.locator('.login input[autocomplete="current-password"]');
  await password.click();
  await page.keyboard.type("a quiet book");
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await page.waitForTimeout(500);
  await expect(password).toHaveValue("a quiet book");
  await password.press("ControlOrMeta+a");
  await password.press("Delete");
  await lookAgain(page);
  await expect(named(page)).toHaveText(email);
});

const CARD = ".login form.signin-form";
/** The server is busy at these addresses until `answers()`; `how`: what comes in the place of its answer. */
const busyAt = async (page, paths, how = unavailable) => {
  let busy = true;
  allowConsoleError(page, /status of (403|404|503) /);
  await page.route((url) => [paths].flat().includes(url.pathname), (route) => (busy ? how(route) : route.fallback()));
  return { answers: () => (busy = false) };
};
/** Whose session the server finds in this browser: their e-mail, null for nobody's. A cookie whose session is over opens nothing. */
const inBrowser = async (context) =>
  (await (await context.request.get("/auth/console-session", { headers: { "x-m-ai-a-console": "1" } })).json()).session?.actor.email ?? null;
/** What a tab asks while somebody leaves it: who is in the browser, and the sign-out. */
const LEAVES = ["/auth/console-session", "/v1/admin/logout"];

for (const path of ["/auth/methods", "/auth/console-session", "/v1/admin/me"])
  test(`a tab on the browser's session loaded while the server is busy (${path}) says so, stays signed in and goes on by itself`, async ({ page, context, request, baseURL }) => {
    await english(page);
    const email = await editorWithPassword(request, baseURL);
    await cookieOf(context, baseURL, email);
    await page.goto("/admin/#/account");
    await expect(title(page)).toHaveText("My account");
    const server = await busyAt(page, path);
    await page.reload();
    await expect(waiting(page)).toBeVisible({ timeout: 10_000 });
    expect(await consoleCookie(context)).toBeTruthy();
    server.answers();
    await expect(title(page)).toHaveText("My account", { timeout: 15_000 });
    await expect(named(page)).toHaveText(email);
  });

test("while a busy server does not say whose the browser's session is: Back to sign-in signs out; a tab never on it shows the sign-in page, and goes on unless something is typed there", async ({ page, context, request, baseURL }) => {
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  // A tab opened now has nothing to say: the page to sign in is there at once.
  const server = await busyAt(page, "/auth/console-session");
  await page.goto("/admin/");
  await expect(page.locator(CARD)).toBeVisible();
  await page.locator('.login input[autocomplete="current-password"]').click();
  await page.keyboard.type("a quiet book");
  server.answers();
  // Longer than the wait before it asks again.
  await page.waitForTimeout(6000);
  await expect(page.locator('.login input[autocomplete="current-password"]')).toHaveValue("a quiet book");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await lookAgain(page);
  await expect(named(page)).toHaveText(email);

  const whose = await busyAt(page, "/v1/admin/me");
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(page.locator(CARD)).toBeVisible();
  await expect.poll(() => inBrowser(context)).toBeNull();
  whose.answers();
  await page.reload();
  await expect(page.locator(CARD)).toBeVisible();
});

/** The page of whoever asked to be out while the server has not confirmed it. */
const leavingCard = (page) => page.locator(".loading").filter({ hasText: /^The server has not confirmed the sign-out yet/ });
/** A tab of the classic console on this person's session in the cookie, on My account. */
async function onTheCookie({ page, context, request, baseURL }) {
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/account");
  await expect(title(page)).toHaveText("My account");
  return email;
}

test("Back to sign-in while the server does not say who the browser's session is: this browser is signed out as soon as it can be, says so until then, and opens for nobody meanwhile", async ({ page, context, request, baseURL }) => {
  await onTheCookie({ page, context, request, baseURL });
  const server = await busyAt(page, LEAVES);
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(leavingCard(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Signing out" })).toBeVisible();
  expect(await consoleCookie(context)).toBeTruthy();
  // Neither a look nor the page loaded again changes that.
  await lookAgain(page);
  await page.reload();
  await expect(leavingCard(page)).toBeVisible({ timeout: 10_000 });
  server.answers();
  await expect(page.locator(CARD)).toBeVisible({ timeout: 20_000 });
  expect(await inBrowser(context)).toBeNull();
  await expect(stillIn(page)).toHaveCount(0);
  await lookAgain(page);
  await page.waitForTimeout(1500);
  await expect(page.locator(CARD)).toBeVisible();
});

/** The sign-in page says that the browser may be signed in all the same. */
const stillIn = (page) => page.locator(".login .notice.warn").filter({ hasText: /^This browser may still be signed in/ });
const pageInFront = (status) => (route) => route.fulfill({ status, contentType: "text/html", body: "<h1>Not here</h1>" });

for (const status of [200, 403, 404])
  test(`Back to sign-in while a page with ${status} comes in the place of every answer: this browser is not taken for signed out`, async ({ page, context, request, baseURL }) => {
    test.setTimeout(60_000);
    const email = await onTheCookie({ page, context, request, baseURL });
    const inFront = await busyAt(page, [...LEAVES, "/auth/methods", "/v1/admin/me"], (route) => route.fulfill({ status, contentType: "text/html", body: "<h1>Not here</h1>" }));
    await page.reload();
    await expect(waiting(page)).toBeVisible({ timeout: 15_000 });
    // Nor by itself.
    await page.waitForTimeout(4000);
    await expect(waiting(page)).toBeVisible();
    await page.getByRole("button", { name: "Back to sign-in" }).click();
    // Longer than several questions take.
    await page.waitForTimeout(6000);
    await expect(leavingCard(page)).toBeVisible();
    expect(await inBrowser(context)).toBe(email);
    inFront.answers();
    await expect(page.locator(CARD)).toBeVisible({ timeout: 20_000 });
    expect(await inBrowser(context)).toBeNull();
  });

test("Sign out answered by a page in the place of the server's answer: this browser is still signed in, and the page says so", async ({ page, context, request, baseURL }) => {
  const email = await onTheCookie({ page, context, request, baseURL });
  const inFront = await busyAt(page, "/v1/admin/logout", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Welcome</h1>" }));
  const signOut = async () => {
    await page.locator("details.account summary").click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
  };
  await signOut();
  const said = page.locator("dialog.shown-error");
  await expect(said).toContainText("The sign-out did not reach the server.");
  expect(await inBrowser(context)).toBe(email);
  await said.getByRole("button", { name: "Close" }).last().click();
  inFront.answers();
  await signOut();
  await expect(page.locator(CARD)).toBeVisible();
  expect(await consoleCookie(context)).toBeUndefined();
});

test("a tab closed while it signs out and opened again by the browser ends the session it was on, not the one the same person signed in to since", async ({ page, context, request, baseURL }) => {
  const email = await onTheCookie({ page, context, request, baseURL });
  await busyAt(page, LEAVES);
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(leavingCard(page)).toBeVisible();
  const kept = await page.evaluate(() => Object.entries(sessionStorage));
  await page.close();
  await cookieOf(context, baseURL, email);
  const restored = await context.newPage();
  allowConsoleError(restored, /status of 409 /);
  // As the browser does: the tab's own storage is there before its page.
  await restored.addInitScript((all) => {
    if (sessionStorage.getItem("restored")) return;
    for (const [k, v] of [...all, ["restored", "1"]]) sessionStorage.setItem(k, v);
  }, kept);
  const asked = restored.waitForResponse("**/v1/admin/logout");
  await restored.goto("/admin/");
  expect((await asked).status()).toBe(409);
  await expect(restored.locator(CARD)).toBeVisible();
  await expect(stillIn(restored)).toBeVisible();
  expect(await inBrowser(context)).toBe(email);
});

test("the answer to the sign-out of a tab that waits comes once somebody else has signed in: their sign-in stays, in the cookie too", async ({ page, context, request, baseURL }) => {
  await onTheCookie({ page, context, request, baseURL });
  const other = await editorWithPassword(request, baseURL);
  await busyAt(page, "/v1/admin/me");
  const [asked, go] = [gate(), gate()];
  await page.route("**/v1/admin/logout", async (route) => {
    // The server ends the session at once; its answer, with what it does to the cookie, reaches the browser later.
    const before = await context.cookies();
    const response = await route.fetch();
    await context.clearCookies();
    await context.addCookies(before);
    asked.open();
    await go.done;
    await route.fulfill({ response }).catch(() => {});
  }, { times: 1 });
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await asked.done;
  await cookieOf(context, baseURL, other);
  go.open();
  await expect(page.locator(CARD)).toBeVisible();
  expect(await consoleCookie(context)).toBeTruthy();
  expect(await inBrowser(context)).toBe(other);
});

test("a sign-out whose answer was lost: once the tab learns that it is over, the new console's tabs leave at once", async ({ page, context, request, baseURL }) => {
  await onTheCookie({ page, context, request, baseURL });
  const open = await context.newPage();
  allowConsoleError(open, /status of 401 /);
  await open.goto("/console/widgets");
  const widgets = open.getByRole("heading", { name: "Widgets", level: 1 });
  await expect(widgets).toBeVisible();
  await busyAt(page, "/v1/admin/me");
  allowConsoleError(page, /ERR_FAILED|status of 401 .*\/v1\/admin\/logout/);
  let lost = 0;
  await page.route("**/v1/admin/logout", async (route) => {
    if (lost++) return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(page.locator(CARD)).toBeVisible({ timeout: 15_000 });
  expect(lost).toBeGreaterThan(1);
  await expect(widgets).toHaveCount(0);
  await expect(open.getByLabel("E-mail")).toBeVisible();
});

test("a sign-out that waits long says whom to tell and what to do before leaving the computer, and goes on trying", async ({ page, context, request, baseURL }) => {
  await onTheCookie({ page, context, request, baseURL });
  const server = await busyAt(page, LEAVES);
  await page.clock.install();
  await page.reload();
  await page.clock.fastForward(4000);
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(leavingCard(page)).toBeVisible();
  const longer = page.locator(".login").getByText("tell whoever runs the server");
  await page.clock.fastForward(170_000);
  await expect(longer).toHaveCount(0);
  await page.clock.fastForward(15_000);
  await expect(longer).toContainText("closing the windows does not end the sign-in");
  server.answers();
  await page.clock.fastForward(20_000);
  await expect(page.locator(CARD)).toBeVisible();
  expect(await inBrowser(context)).toBeNull();
});

test("a tab that does not know which session it ran on: Back to sign-in shows the sign-in page, says that the browser may be signed in, and signs nobody out", async ({ page, context, request, baseURL }) => {
  const email = await onTheCookie({ page, context, request, baseURL });
  // As a tab of 1.0.58 kept it.
  await page.evaluate(() => sessionStorage.setItem("m-ai-a-admin-cookie", "1"));
  await busyAt(page, "/auth/console-session");
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(page.locator(CARD)).toBeVisible();
  await expect(stillIn(page)).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await inBrowser(context)).toBe(email);
  // The page it names is the one where whoever is signed in is, with a way out.
  const opened = context.waitForEvent("page");
  await stillIn(page).getByRole("link", { name: "/console/" }).click({ modifiers: ["ControlOrMeta"] });
  const there = await opened;
  await there.getByRole("button", { name: email }).first().click();
  await there.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(there.getByLabel("E-mail")).toBeVisible();
  expect(await inBrowser(context)).toBeNull();
});

test("a page with 401 in the place of an answer, in a tab at work: nobody is asked to sign in again, and the tab goes on; the server's own 401 asks", async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000);
  allowConsoleError(page, /status of 401 /);
  const email = await onTheCookie({ page, context, request, baseURL });
  const front = (url) => url.pathname.startsWith("/v1/admin/");
  const asked = page.getByRole("dialog", { name: "Sign in again" });
  await page.route(front, pageInFront(401));
  const told = page.waitForResponse("**/v1/admin/session/keep-alive");
  await lookAgain(page);
  expect((await told).status()).toBe(401);
  await expect(asked).toHaveCount(0);
  // The page read again keeps what it showed, and says that it could not be updated.
  await page.evaluate(() => void window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: location.href, newURL: location.href })));
  await expect(page.locator("[data-refresh-error]")).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(asked).toHaveCount(0);
  await expect(title(page)).toHaveText("My account");
  await page.unroute(front);
  await page.reload();
  await expect(named(page)).toHaveText(email);

  // The new console, on the same session.
  await page.goto("/console/widgets");
  const widgets = page.getByRole("heading", { name: "Widgets", level: 1 });
  await expect(widgets).toBeVisible();
  await page.route(front, pageInFront(401));
  const again = page.waitForResponse("**/v1/admin/session/keep-alive");
  await lookAgain(page);
  expect((await again).status()).toBe(401);
  await page.waitForTimeout(1000);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(widgets).toBeVisible();
  await page.unroute(front);
  await endSession(email);
  await lookAgain(page);
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a tab whose own sign-in ended, while the server does not say who the browser's session is: the sign-in page, and whoever is signed in stays so", async ({ page, context, request, baseURL }) => {
  await english(page);
  allowConsoleError(page, /status of 401 .*\/v1\/admin\/me/);
  const other = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, other);
  await page.goto("/admin/#/login?error=x");
  await page.evaluate((k) => sessionStorage.setItem(k, "ga_cs_over"), KEY);
  const server = await busyAt(page, LEAVES);
  await page.goto("/admin/");
  await expect(page.locator(".login .notice.warn")).toContainText("Your session ended", { timeout: 15_000 });
  await expect(page.locator(CARD)).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to sign-in" })).toHaveCount(0);
  expect(await inBrowser(context)).toBe(other);
  // Nothing typed: it goes on with whoever is there, as any tab on the sign-in page.
  server.answers();
  await expect(named(page)).toHaveText(other, { timeout: 20_000 });
});

test("Back to sign-in while the server does not answer, and somebody else signs in in another tab meanwhile: their session is left alone", async ({ page, context, request, baseURL }) => {
  await onTheCookie({ page, context, request, baseURL });
  allowConsoleError(page, /status of 409 /);
  const server = await busyAt(page, LEAVES);
  await page.reload();
  await expect(waiting(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(leavingCard(page)).toBeVisible();
  const other = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, other);
  server.answers();
  await expect(page.locator(CARD)).toBeVisible({ timeout: 20_000 });
  await expect(stillIn(page)).toBeVisible();
  expect(await inBrowser(context)).toBe(other);
  const second = await context.newPage();
  await second.goto("/admin/");
  await expect(named(second)).toHaveText(other);
});

test("Back to sign-in while the server answers nothing at all: the page says at once that this browser may still be signed in, and signs it out later", async ({ page, context, request, baseURL }) => {
  await onTheCookie({ page, context, request, baseURL });
  let silent = true;
  await page.route((url) => ["/v1/admin/me", "/v1/admin/logout"].includes(url.pathname), (route) => (silent ? undefined : route.fallback()));
  await page.clock.install();
  await page.reload();
  await page.clock.fastForward(4000);
  await expect(waiting(page)).toBeVisible();
  await page.getByRole("button", { name: "Back to sign-in" }).click();
  await expect(leavingCard(page)).toBeVisible({ timeout: 2000 });
  silent = false;
  await page.clock.fastForward(16_000);
  await page.waitForTimeout(500);
  await page.clock.fastForward(2000);
  await expect(page.locator(CARD)).toBeVisible();
  expect(await inBrowser(context)).toBeNull();
});

test("signed in by hand while the tab still asks who the browser's session is: nothing covers the console that opened", async ({ page, context, request, baseURL }) => {
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  const server = await busyAt(page, "/auth/console-session");
  let open;
  const held = new Promise((r) => (open = r));
  await page.route("**/v1/admin/me", async (route) => {
    // Only what is asked on the cookie waits.
    if (!route.request().headers().authorization) await held;
    await route.fallback().catch(() => {});
  });
  const asked = page.waitForRequest((r) => r.url().endsWith("/v1/admin/me") && !r.headers().authorization, { timeout: 40_000 });
  await page.goto("/admin/");
  await expect(page.locator(CARD)).toBeVisible();
  // Filled in by a password manager: nothing is typed, so the tab goes on by itself.
  await page.evaluate(([e, p]) => {
    for (const [field, value] of [["input[type=email]", e], ['input[autocomplete="current-password"]', p]]) document.querySelector(`.login ${field}`).value = value;
  }, [email, PW]);
  server.answers();
  await asked;
  await page.locator(".login form.signin-form button[type=submit]").click();
  await expect(title(page)).toBeVisible();
  // Longer than the page waits before it says so.
  await page.waitForTimeout(4000);
  open();
  await page.waitForTimeout(500);
  await expect(waiting(page)).toHaveCount(0);
  await expect(title(page)).toBeVisible();
  await expect(named(page)).toHaveText(email);
});

test("a password begun on the sign-in page while the tab learns who the browser's session is: it stays, and the tab goes on once nothing is typed there", async ({ page, context, request, baseURL }) => {
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  const server = await busyAt(page, "/auth/console-session");
  await page.goto("/admin/");
  await expect(page.locator(CARD)).toBeVisible();
  const me = await hold(page, ME);
  server.answers();
  await expect.poll(me.asked, { timeout: 20_000 }).toBe(1);
  await page.locator('.login input[autocomplete="current-password"]').click();
  await page.keyboard.type("a quiet book");
  me.open();
  await page.waitForTimeout(1000);
  await expect(page.locator('.login input[autocomplete="current-password"]')).toHaveValue("a quiet book");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await lookAgain(page);
  await expect(named(page)).toHaveText(email);
});

test("Sign out pressed again because nothing happened: once signed out, the answer that never came for the first changes nothing", async ({ page, context, request, baseURL }) => {
  await onTheCookie({ page, context, request, baseURL });
  let outs = 0;
  await page.route("**/v1/admin/logout", (route) => (outs++ ? route.fallback() : undefined));
  await page.clock.install();
  const out = page.getByRole("button", { name: "Sign out", exact: true });
  await page.locator("details.account summary").click();
  await out.click();
  await expect.poll(() => outs).toBe(1);
  if (!(await out.isVisible())) await page.locator("details.account summary").click();
  await out.click();
  await expect(page.locator(CARD)).toBeVisible();
  await page.clock.fastForward(16_000);
  await page.waitForTimeout(500);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator(CARD)).toBeVisible();
  expect(await consoleCookie(context)).toBeUndefined();
});

test("a sign-in that never learns whether it moved to the new console changes nothing for whoever signed in after it in the tab", async ({ page, request, baseURL }) => {
  const [first, second] = [await editorWithPassword(request, baseURL), await editorWithPassword(request, baseURL)];
  await english(page);
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console", "new"));
  allowConsoleError(page, /status of 409 .*\/auth\/console-session\/handover/);
  await page.clock.install();
  let moves = 0;
  await page.route("**/auth/console-session/handover", (route) => (moves++ ? route.fulfill({ status: 409, json: { error: { code: "conflict", message: "refused" } } }) : undefined));
  await page.goto("/admin/");
  await page.locator(".login input[type=email]").first().fill(first);
  await page.locator('.login input[autocomplete="current-password"]').fill(PW);
  await page.locator(".login form.signin-form button[type=submit]").click();
  await expect.poll(() => moves).toBe(1);
  // Somebody opens their set-password link in this tab.
  const users = await (await admin(request, "GET", "/users")).json();
  const { id } = users.find((u) => u.email === second);
  const link = await (await admin(request, "POST", `/users/${id}/password-link`, { purpose: "reset", send: false })).json();
  await page.evaluate((hash) => void (location.hash = hash), new URL(link.url).hash);
  await page.locator('input[name="password"]').fill(`${PW}, again`);
  await page.locator('input[name="again"]').fill(`${PW}, again`);
  await page.locator('.login form button[type="submit"]').click();
  await expect(named(page)).toHaveText(second);
  await page.evaluate(() => void (document.querySelector(".layout").dataset.theirs = "yes"));
  await page.clock.fastForward(16_000);
  await page.waitForTimeout(500);
  await expect(page.locator('.layout[data-theirs="yes"]')).toHaveCount(1);
  await expect(named(page)).toHaveText(second);
});

test("a page that waits longer than any restart takes says whom to tell", async ({ page, context, request, baseURL }) => {
  await onTheCookie({ page, context, request, baseURL });
  allowConsoleError(page, /status of 404 /);
  await page.route("**/v1/admin/me", (route) => route.fulfill({ status: 404, contentType: "text/html", body: "<h1>Not here</h1>" }));
  await page.clock.install();
  await page.reload();
  await page.clock.fastForward(4000);
  await expect(waiting(page)).toBeVisible();
  const longer = page.locator(".login").getByText("This is taking longer than usual.");
  await expect(longer).toHaveCount(0);
  await page.clock.fastForward(180_000);
  await expect(longer).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to sign-in" })).toBeVisible();
});

test("under \"Sign in again\" the page is not printed: a PDF has the sign-in alone", async ({ page, context, request, baseURL }) => {
  const { draft, form, again } = await refusedInTheGap({ page, context, request, baseURL });
  const sheet = await printed(page);
  expect(sheet).toContain("Sign in again");
  expect(sheet).not.toContain(draft);
  expect(sheet).not.toContain("Add knowledge");
  // Closed, it is the person's page as before.
  await page.keyboard.press("Escape");
  await expect(again).toHaveCount(0);
  await expect(form).toBeVisible();
  expect(await printed(page)).toContain("Add knowledge");
});

test("signing out of the classic console reaches the new console's tabs at once; what is typed in one waits under a sign-in", async ({ page, context, request, baseURL }) => {
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);
  const [open, typing] = [await context.newPage(), await context.newPage()];
  await open.goto("/console/widgets");
  await expect(open.getByRole("heading", { name: "Widgets", level: 1 })).toBeVisible();
  await typing.goto("/console/knowledge");
  await typing.getByRole("button", { name: "Add knowledge" }).first().click();
  await typing.getByRole("dialog", { name: "Add knowledge" }).getByLabel("Name").fill("Typed before");
  await page.goto("/admin/");
  await expect(named(page)).toHaveText(email);
  await page.locator("details.account summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator(".login form.signin-form")).toBeVisible();
  // Nobody touches them.
  await expect(open.getByRole("heading", { name: "Widgets", level: 1 })).toHaveCount(0);
  await expect(open.getByLabel("E-mail")).toBeVisible();
  await expect(signInAgain(typing)).toBeVisible();
  // Out of reach under it, and there.
  await expect(typing.getByRole("dialog", { name: "Add knowledge" })).toHaveCount(0);
  expect(await typing.locator("input").evaluateAll((all) => all.map((i) => i.value))).toContain("Typed before");
});

/**
 * p1 signs in in this tab, on their own sign-in (not the cookie), and types a draft. The waiting count read in the
 * background answers as before, so what follows comes from Add, not from a read that found p1's sign-in ended first (which
 * the console meets the same way). `end`: their own sign-in ends, one in the cookie goes on.
 */
async function ownSignInTyping({ page, request, baseURL }) {
  allowConsoleError(page, /status of (401|409|503) .*\/v1\/admin\//);
  const p1 = await editorWithPassword(request, baseURL);
  await passwordSignIn(page, p1);
  expect(await page.evaluate((k) => !!sessionStorage.getItem(k), KEY)).toBe(true);
  await page.evaluate(() => (location.hash = "#/knowledge"));
  await expect(title(page)).toHaveText(/Knowledge/);
  const draft = `Typed by the one before ${Date.now()}`;
  const form = await typedSource(page, draft);
  await steadyCount(page);
  const add = form.getByRole("button", { name: "Add", exact: true });
  const end = () => withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE carrier = 'bearer' AND user_id = (SELECT id FROM console_users WHERE email = ${p1})`, preview.database);
  return { p1, draft, form, add, end };
}
/** Who this tab is on the browser's session is answered so (`answer`), as long as it is given. */
const whoOnCookie = (page, answer) =>
  page.route("**/v1/admin/me", (route) => (route.request().headers().authorization ? route.continue() : answer(route)));
const unavailable = (route) => route.fulfill({ status: 503, json: { error: { code: "internal_error", message: "unavailable" } } });
const late = async (route) => {
  await new Promise((r) => setTimeout(r, 4000));
  await route.continue().catch(() => {});
};

for (const [how, answer] of [["not answered", unavailable], ["answered 4 seconds late", late]])
  test(`a tab's own sign-in ends while someone else is in the cookie, who they are ${how}: whoever stays saves nothing as them`, async ({ page, context, request, baseURL }) => {
    await fromSources(page);
    const { p1, draft, form, add, end } = await ownSignInTyping({ page, request, baseURL });
    const p2 = await editorWithPassword(request, baseURL);
    const asked = browserAsks(page);
    const onCookie = [];
    page.on("request", (r) => r.headers()["x-m-ai-a-session"] && onCookie.push(r.url()));
    await cookieOf(context, baseURL, p2);
    await end();
    await whoOnCookie(page, answer);
    await add.click();
    // Sent again while the page still asks whose session is there: refused too.
    expect(await pageApi(page, "POST", "/sources", { name: draft, type: "manual", config: {} }).then(() => "saved", String)).not.toBe("saved");
    // The browser asks before what is typed goes. Stay: this tab never runs on the other's session.
    await expect.poll(() => asked.prompts).toEqual(["beforeunload"]);
    await expect(signInAgain(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await add.click();
    await expect(signInAgain(page)).toBeVisible();
    expect([await runsOn(page), onCookie, await sourcesNamed(draft)]).toEqual([null, [], 0]);
    await expect(named(page)).toHaveText(p1);
    await expect(form.locator('input[name="name"]')).toHaveValue(draft);
    expect(asked.prompts).toEqual(["beforeunload"]);
  });

test("a tab's own sign-in ends while someone else is in the cookie: whoever leaves loses what was typed after the browser asked, and the console is theirs", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  const { draft, add, end } = await ownSignInTyping({ page, request, baseURL });
  const p2 = await editorWithPassword(request, baseURL);
  const asked = browserAsks(page);
  asked.leave = true;
  await cookieOf(context, baseURL, p2);
  await end();
  await add.click();
  await expect(named(page)).toHaveText(p2);
  expect((await pageApi(page, "GET", "/me")).email).toBe(p2);
  await expect(page.locator('dialog[open] input[name="name"]')).toHaveCount(0);
  expect(asked.prompts).toEqual(["beforeunload"]);
  expect(await sourcesNamed(draft)).toBe(0);
});

test("a tab's own sign-in ends while the cookie holds a session of another organization: it is not theirs, whatever its person's id", async ({ page, request, baseURL }) => {
  await fromSources(page);
  const { p1, draft, add, end } = await ownSignInTyping({ page, request, baseURL });
  const id = (await (await admin(request, "GET", "/users")).json()).find((u) => u.email === p1).id;
  const asked = browserAsks(page);
  const onCookie = [];
  page.on("request", (r) => r.headers()["x-m-ai-a-session"] && onCookie.push(r.url()));
  const session = { id: "ses_elsewhere", tenantId: "ten_elsewhere", method: "password", actor: { type: "user", id, name: null, email: p1, role: "editor" } };
  await page.route("**/auth/console-session", (route) => route.fulfill({ json: { session } }));
  await end();
  await add.click();
  await expect.poll(() => asked.prompts).toEqual(["beforeunload"]);
  await expect(signInAgain(page)).toBeVisible();
  expect([await runsOn(page), onCookie, await sourcesNamed(draft)]).toEqual([null, [], 0]);
});

test("a tab's own sign-in ends while the same person is in the cookie: it goes on there once the server says who they are, and gives the session back until then", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  const { p1, draft, form, add, end } = await ownSignInTyping({ page, request, baseURL });
  const asked = browserAsks(page);
  await cookieOf(context, baseURL, p1);
  await end();
  await whoOnCookie(page, unavailable);
  await add.click();
  await expect(signInAgain(page)).toBeVisible();
  expect(await runsOn(page)).toBe(null);
  // The server answers again: the tab goes on when it is looked at.
  await page.unroute("**/v1/admin/me");
  await lookAgain(page);
  await expect(signInAgain(page)).toHaveCount(0);
  await expect.poll(() => runsOn(page)).toMatch(/^ses_/);
  await expect(form.locator('input[name="name"]')).toHaveValue(draft);
  await add.click();
  await expect.poll(() => sourcesNamed(draft)).toBe(1);
  await expect(named(page)).toHaveText(p1);
  expect(asked.prompts).toEqual([]);
});

test("signed in here while the tab asks who the browser's session is: the answer changes nothing", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  // A tab that ran on the browser's session: only such a one looks for it when it is looked at.
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const p1 = await editorWithPassword(request, baseURL);
  const p2 = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, p1);
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toHaveText(/Knowledge/);
  const draft = `Typed by the one before ${Date.now()}`;
  const form = await typedSource(page, draft);
  const add = form.getByRole("button", { name: "Add", exact: true });
  const asked = browserAsks(page);
  await endSession(p1);
  await add.click();
  await expect(signInAgain(page)).toBeVisible();
  const [sent, go] = [gate(), gate()];
  await page.route("**/auth/console-session", async (route) => {
    sent.open();
    await go.done;
    await route.continue();
  });
  const answered = page.waitForResponse("**/auth/console-session");
  await lookAgain(page);
  await sent.done;
  await signInAgain(page).locator('input[autocomplete="current-password"]').fill(PW);
  await signInAgain(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(signInAgain(page)).toHaveCount(0);
  await cookieOf(context, baseURL, p2);
  go.open();
  expect((await (await answered).json()).session.actor.email).toBe(p2);
  await page.waitForTimeout(500);
  expect([asked.prompts, await runsOn(page), await page.evaluate((k) => !!sessionStorage.getItem(k), KEY)]).toEqual([[], null, true]);
  await expect(named(page)).toHaveText(p1);
  await expect(form.locator('input[name="name"]')).toHaveValue(draft);
  await add.click();
  await expect.poll(() => sourcesNamed(draft)).toBe(1);
});

test("the same person's save sent on their new session while the page asks who they are now still answers after Stay", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  await english(page);
  const email = await editorWithPassword(request, baseURL);
  const id = (await (await admin(request, "GET", "/users")).json()).find((u) => u.email === email).id;
  const assistantId = (await (await admin(request, "POST", "/assistants", { name: "Save on the way" })).json()).id;
  const site = (await (await admin(request, "POST", "/widgets", { assistantId, name: "One site" })).json()).widget.id;
  const prompts = [];
  page.on("dialog", (d) => {
    prompts.push(d.type());
    return d.dismiss();
  });
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/knowledge");
  await expect(title(page)).toHaveText(/Knowledge/);
  const draft = `Saved while the page asked ${Date.now()}`;
  const form = await typedSource(page, draft);
  // Something a module kept for the page drawn before (readiness notes shown after a save).
  const SHOWN = "m-ai-a-admin-readiness-shown";
  await page.evaluate((k) => sessionStorage.setItem(k, JSON.stringify({ wgt_drawn_before: 1 })), SHOWN);

  // Their sites are narrowed and they sign in again elsewhere. The page's question who they are now is held; Add is
  // clicked meanwhile and reaches the server on the new session; its answer is held until after the browser's prompt.
  expect((await admin(request, "PATCH", `/users/${id}`, { widgetScope: [site] })).status()).toBe(200);
  await cookieOf(context, baseURL, email);
  const [meHeld, meGo, saveSent, saveGo] = [gate(), gate(), gate(), gate()];
  let holdMe = true;
  await page.route("**/v1/admin/me", async (route) => {
    if (!holdMe) return route.continue();
    holdMe = false;
    meHeld.open();
    await meGo.done;
    await route.continue().catch(() => {});
  });
  await page.route("**/v1/admin/sources", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const res = await route.fetch();
    saveSent.open();
    await saveGo.done;
    await route.fulfill({ response: res }).catch(() => {});
  });
  await lookAgain(page);
  await meHeld.done;
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await saveSent.done;
  meGo.open();
  await expect.poll(() => prompts).toEqual(["beforeunload"]);
  saveGo.open();

  // Stay: the save answers, and the page says so (the form closes, nothing is left unsaved). Read once: a dialog that
  // closed counts no more, also in the moment before it leaves the page at its close event.
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => import("/admin/lib/ui.js").then((ui) => ui.hasUnsaved()))).toBe(false);
  expect(await sourcesNamed(draft)).toBe(1);
  // What was kept for the page drawn before is forgotten.
  expect(await page.evaluate((k) => sessionStorage.getItem(k), SHOWN)).toBeNull();
  expect(prompts).toEqual(["beforeunload"]);
});

test("a tab whose key ended and that finds someone else of the organization in the cookie starts afresh for them", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /status of 401 .*\/v1\/admin\//);
  const mine = await freshKey(request);
  await keySignIn(page, mine.key);
  await expect(named(page)).toHaveText(mine.apiKey.name);
  const email = await editorWithPassword(request, baseURL);
  await cookieOf(context, baseURL, email);

  // The key is revoked: the next page finds the editor's session in the cookie. Nothing drawn for the key stays.
  expect((await admin(request, "DELETE", `/keys/${mine.apiKey.id}`)).status()).toBe(204);
  await page.locator(".nav [data-view]").nth(1).click();
  await expect(named(page)).toHaveText(email);
  await expect(page.getByRole("dialog", { name: "Sign in again" })).toHaveCount(0);
  expect(await page.evaluate((k) => sessionStorage.getItem(k), KEY)).toBeNull();
});

test("a request sent between the tab's own sign-in that ended and the session found in the cookie, refused late, ends nothing", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of 401 .*\/v1\/admin\//);
  const email = await editorWithPassword(request, baseURL);
  await passwordSignIn(page, email);
  await expect(named(page)).toHaveText(email);
  await cookieOf(context, baseURL, email);

  // The order a slow page can meet: the tab asks who is in the cookie only once a request with no credential is on its
  // way, and that request's refusal comes back after the tab already went on with the session it found.
  const signal = () => {
    let done;
    const promise = new Promise((resolve) => (done = resolve));
    return { promise, done };
  };
  const strayed = signal();
  const meAsked = signal();
  const strayAnswered = signal();
  await page.route("**/auth/console-session", async (route) => {
    await strayed.promise;
    await route.continue();
  });
  await page.route("**/v1/admin/**", async (route) => {
    const auth = route.request().headers().authorization;
    if (auth === "Bearer null") {
      strayed.done();
      const response = await route.fetch();
      await meAsked.promise;
      await route.fulfill({ response });
      strayAnswered.done();
      return;
    }
    if (!auth && new URL(route.request().url()).pathname === "/v1/admin/me") {
      meAsked.done();
      await strayAnswered.promise;
    }
    await route.continue();
  });

  await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE carrier = 'bearer' AND user_id = (SELECT id FROM console_users WHERE email = ${email})`, preview.database);
  await page.locator(".nav [data-view]").nth(1).click();
  await expect.poll(() => page.evaluate((k) => sessionStorage.getItem(k), KEY)).toBeNull();
  await page.evaluate(() => {
    window.__stray = import("/admin/lib/ui.js").then((ui) => ui.api("GET", "/widgets")).catch((err) => err.status);
  });
  // The tab says that it goes on a moment after the turn in which it would have asked: only then is no question a proof.
  await expect(page.getByText("Signed in again.", { exact: true })).toHaveCount(1);
  await expect(named(page)).toHaveText(email);
  await expect(page.getByRole("dialog", { name: "Sign in again" })).toHaveCount(0);
  await expect(page.locator(".login")).toHaveCount(0);
});

test("on the cookie, Sign in again closed with Esc comes back at the next Create, and what was typed stays until it is saved", async ({ page, request }) => {
  await fromSources(page);
  allowConsoleError(page, /status of 401 .*\/v1\/admin\//);
  const mine = await freshKey(request);
  await keySignIn(page, mine.key);
  await tryNewConsole(page);
  await page.goto("/admin/#/assistants");
  await expect(title(page)).toHaveText(/Assistants/);
  await expect(named(page)).toHaveText(mine.apiKey.name);
  await page.getByRole("button", { name: "New assistant" }).click();
  const form = page.getByRole("dialog", { name: "New assistant" });
  const typed = "Typed before the session expired";
  await form.getByRole("textbox", { name: /^Name\b/ }).first().fill(typed);

  // The session in the cookie expires while the form is open: each Create asks to sign in again, also after the dialog
  // was closed.
  // Until the first «Sign in again», the waiting count read in the background (the console reads it again once the
  // inbox's stream opens, and at each change) answers as before: the first one comes from Create, not from a read that
  // found the ended session first, which the console meets the same way.
  await steadyCount(page);
  await withTestDatabase((sql) => sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE carrier = 'cookie' AND key_id = ${mine.apiKey.id}`, preview.database);
  const again = page.getByRole("dialog", { name: "Sign in again" });
  for (let i = 0; i < 2; i++) {
    await form.getByRole("button", { name: "Create" }).click();
    await expect(again, `Sign in again at Create ${i + 1}`).toBeVisible();
    if (i === 0) await page.unroute(WAITING);
    await page.keyboard.press("Escape");
    await expect(again).toHaveCount(0);
    // A check in the background meanwhile (the waiting count) does not ask again: only the next step does.
    await page.evaluate(() => import("/admin/lib/waiting.js").then((w) => w.checkWaitingNow()));
    await expect(again).toHaveCount(0);
    await expect(form.getByRole("textbox", { name: /^Name\b/ }).first()).toHaveValue(typed);
  }

  // Signed in again with the key, the same form saves what was typed.
  await form.getByRole("button", { name: "Create" }).click();
  await again.locator('input[name="adminKey"]').fill(mine.key);
  await again.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(again).toHaveCount(0);
  await form.getByRole("button", { name: "Create" }).click();
  await expect(form).toHaveCount(0);
  const saved = (await (await admin(request, "GET", "/assistants")).json()).find((x) => x.name === typed);
  expect(saved).toBeTruthy();
  expect((await admin(request, "DELETE", `/assistants/${saved.id}`)).ok()).toBe(true);
});

// The console session in the browser's cookie (ADR 0008), against the server with CONSOLE_PREVIEW on (e2e/preview.js):
// the classic console hands its sign-in over ("Try the new console"), runs on the cookie (a read, a write, a call that
// asks to confirm again), a copy of a tab whose sign-in moved goes on with the cookie, the remembered choice forwards a
// new sign-in, and signing out clears the cookie. The page never holds the cookie's token. When someone else's session
// is in the cookie, or it ended, a tab learns it when looked at again and keeps nothing of the one before (the same
// person whose sites changed, with something typed, is asked by the browser first), and goes on by itself, with what was
// typed, when it was refused before the same person signed in again elsewhere, but not over a password being typed or sent
// there, and none of it ends up in the page; a late refusal of a request sent before the tab found that session ends
// nothing. "Sign in again" closed with Esc after the session ended asks again at the next refused request, and what was
// typed stays.
import { randomUUID } from "node:crypto";
import { adminKeyForm, allowConsoleError, clearSignInLimits, expect, fromSources, seed, test, title, withTestDatabase } from "./helpers.js";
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
  await steadyCount(page);
  await cookieOf(context, baseURL, email);
  await page.goto("/admin/#/overview");
  await expect(title(page)).toHaveText(/Overview/);
  await expect(named(page)).toHaveText(email);

  // Elsewhere an editor is made an agent (their sessions end) and signs in again in this browser: the tab looked at
  // again shows what an agent may open, not the editor's pages.
  expect((await admin(request, "PATCH", `/users/${id}`, { role: "agent" })).status()).toBe(200);
  await cookieOf(context, baseURL, email);
  await lookAgain(page);
  await expect(menu("inbox")).toHaveCount(1);
  await expect(menu("overview")).toHaveCount(0);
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
  };
  await end();
  const heard = () => page.evaluate(() => window.__heard);
  return {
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
  const { email, draft, form, name, again, heard, lookedAt, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  const keepsAsking = async () => {
    await expect(again).toBeVisible();
    expect(await runsOn()).toBeNull();
    await expect(named(page)).toHaveText(email);
  };
  // Nobody is signed in: looked at again, it keeps asking the person, and the server once however often it is told.
  await lookedAt();
  await keepsAsking();
  const before = await heard();
  const asked = await page.evaluate(() => {
    const before = window.__asked;
    for (let i = 0; i < 20; i++) {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    }
    return window.__asked - before;
  });
  expect(asked).toBe(1);
  await expect.poll(heard).toBe(before + 1);

  // Someone else signs in in this browser: the tab never runs on their session, and keeps asking with the draft behind.
  await cookieOf(context, baseURL, await editorWithPassword(request, baseURL));
  await lookedAt();
  await keepsAsking();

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
  await lookAgain(page);
  await expect.poll(session.asked).toBe(1);
  await password.fill(PW);
  await password.press("Enter");
  await expect(again).toHaveCount(0);
  session.open();
  await expect.poll(heard).toBe(1);
  expect([await runsOn(), await ownKey()]).toEqual([null, true]);
  await expect(name).toHaveValue(draft);
});

test("the browser's session is told late to a tab that went to the sign-in page meanwhile: it stays there", async ({ page, context, request, baseURL }) => {
  const { email, again, heard, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  await cookieOf(context, baseURL, email);
  const session = await hold(page, SESSION);
  await lookAgain(page);
  await expect.poll(session.asked).toBe(1);
  await again.getByRole("button", { name: "Go to the sign-in page" }).click();
  await expect(page.locator(".login")).toBeVisible();
  session.open();
  await expect.poll(heard).toBe(1);
  expect(await runsOn()).toBeNull();
  await expect(page.locator(".login")).toBeVisible();
});

test("a password being typed in \"Sign in again\" is not cut short: the tab goes on by itself only once nothing is typed there", async ({ page, context, request, baseURL }) => {
  const { email, draft, name, again, password, heard, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  await cookieOf(context, baseURL, email);
  // The click into the field is what the tab is looked at again for: the answer comes while the person types.
  const session = await hold(page, SESSION);
  await lookAgain(page);
  await expect.poll(session.asked).toBe(1);
  await password.click();
  await page.keyboard.type("a quiet ");
  session.open();
  await expect.poll(heard).toBe(1);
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
  const { email, draft, name, again, lookedAt, runsOn } = await refusedInTheGap({ page, context, request, baseURL });
  const other = await editorWithPassword(request, baseURL);
  const prompts = [];
  page.on("dialog", (d) => {
    prompts.push(d.type());
    return d.dismiss();
  });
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
  await expect.poll(() => prompts).toEqual(["beforeunload"]);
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
  expect(prompts).toEqual(["beforeunload"]);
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
  await steadyCount(page);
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

test("a tab's own sign-in ends while someone else of the organization is in the cookie: what was typed there is not kept for them", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of (401|409) .*\/v1\/admin\//);
  const p1 = await editorWithPassword(request, baseURL);
  const p2 = await editorWithPassword(request, baseURL);
  const prompts = [];
  page.on("dialog", (d) => {
    prompts.push(d.type());
    return d.dismiss();
  });
  // p1 signs in in this tab, on their own sign-in (not the cookie), and types a draft.
  await passwordSignIn(page, p1);
  expect(await page.evaluate((k) => !!sessionStorage.getItem(k), KEY)).toBe(true);
  await page.evaluate(() => (location.hash = "#/knowledge"));
  await expect(title(page)).toHaveText(/Knowledge/);
  const draft = `Typed by the one before ${Date.now()}`;
  const form = await typedSource(page, draft);

  // p2 signs in in this browser (the cookie); p1's own sign-in ends; p1 clicks Add. The waiting count read in the
  // background answers as before, so the change of person comes from Add, not from a read that found p1's sign-in
  // ended first (which the console meets the same way).
  await steadyCount(page);
  await cookieOf(context, baseURL, p2);
  await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = (SELECT id FROM console_users WHERE email = ${p1})`, preview.database);
  await form.getByRole("button", { name: "Add", exact: true }).click();

  // The console is drawn for p2 without asking, and p1's draft is gone: nothing of it can be saved as p2.
  await expect(named(page)).toHaveText(p2);
  expect((await pageApi(page, "GET", "/me")).email).toBe(p2);
  await expect(page.locator('dialog[open] input[name="name"]')).toHaveCount(0);
  expect(prompts).toEqual([]);
  expect(await sourcesNamed(draft)).toBe(0);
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
  await steadyCount(page);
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
  const gate = () => {
    let open = () => {};
    const done = new Promise((r) => (open = r));
    return { done, open };
  };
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

test("a request sent between the ended key and the session found in the cookie, refused late, ends nothing", async ({ page, context, request, baseURL }) => {
  await fromSources(page);
  allowConsoleError(page, /status of 401 .*\/v1\/admin\//);
  const mine = await freshKey(request);
  await keySignIn(page, mine.key);
  await expect(named(page)).toHaveText(mine.apiKey.name);
  const email = await editorWithPassword(request, baseURL);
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

  expect((await admin(request, "DELETE", `/keys/${mine.apiKey.id}`)).status()).toBe(204);
  await page.locator(".nav [data-view]").nth(1).click();
  await expect.poll(() => page.evaluate((k) => sessionStorage.getItem(k), KEY)).toBeNull();
  await page.evaluate(() => {
    window.__stray = import("/admin/lib/ui.js").then((ui) => ui.api("GET", "/widgets")).catch((err) => err.status);
  });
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

// Notifications to operators (1.0.55). Turned on per computer with a click (the browser asks only then). With the
// console in a tab in the background, the page shows «New request», or «New message in a request» for one the person
// handles, with the channel's name and nothing the person wrote: also where push is registered, so an alert never
// depends on the push service alone, and with the tag the worker's push uses, so the two make one notification. The
// worker shows a push unless its person's own console tab is in front: that tab says it, once, in a short message with a
// button, on any page but the Inbox, whose lists show what is new. A test says whether it reached the computer. A
// click goes to the open tab of the person the alert is for, and leaves a reply being written to that very request
// alone. When the sign-in ends, «Sign in again» never cuts into what is being written, closed with Esc it stays closed
// until the person asks for something, and signing in again opens what they asked for and resumes the live updates and
// this computer's alerts without a reload.
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allowConsoleError, clearSignInLimits, expect, fromSources, seed, signInAs, test, title, withTestDatabase } from "./helpers.js";

// The full Chromium in its new headless mode: the headless shell reports notifications as blocked.
test.use({ channel: "chromium" });

const SECRET = "Testo riservato 4711";
const SCOPE = "/admin/alerts/";
const made = [];

test.afterAll(async () => {
  await withTestDatabase(async (sql) => {
    if (made.length) await sql`DELETE FROM conversations WHERE id IN ${sql(made)}`;
    await sql`DELETE FROM operator_push_devices`;
  });
});

/**
 * Lets the test put the tab in the background, and records the notifications the page shows itself. `push`: "none"
 * (a browser without push), or "fake" (the browser subscribes at once to a push address of its own, as a real one
 * would; the test decides what the server answers).
 */
async function prepare(page, { push = "none" } = {}) {
  await page.addInitScript((push) => {
    const Real = window.Notification;
    window.__shown = [];
    window.Notification = class extends Real {
      constructor(title, options = {}) {
        super(title, options);
        window.__shown.push({ title, body: options.body ?? "", tag: options.tag ?? "" });
      }
    };
    if (push === "none") delete window.PushManager;
    if (push === "fake" && window.PushManager) {
      let sub = null;
      const make = (key, endpoint = "https://push.invalid/e2e-alerts") => ({
        endpoint,
        options: { applicationServerKey: key.buffer },
        toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: "BGsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKWT-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU", auth: "A".repeat(22) } }),
        unsubscribe: async () => ((sub = null), true),
      });
      PushManager.prototype.getSubscription = async () => sub;
      PushManager.prototype.subscribe = async ({ applicationServerKey }) => (sub = make(new Uint8Array(applicationServerKey)));
      // The browser replaces the subscription with one at another address (Safari and Firefox do).
      window.__replacePush = (endpoint) => sub && (sub = make(new Uint8Array(sub.options.applicationServerKey), endpoint));
    }
    let hidden = false;
    window.__background = (v) => {
      hidden = v;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    Object.defineProperty(Document.prototype, "hidden", { configurable: true, get: () => hidden });
    const hasFocus = Document.prototype.hasFocus;
    Document.prototype.hasFocus = function () {
      return !hidden && hasFocus.call(this);
    };
  }, push);
}

/** Every notification on screen for this site: those of the worker and those the page showed itself. */
const notifications = (page) =>
  page.evaluate(async (scope) => {
    const reg = await navigator.serviceWorker.getRegistration(scope);
    const persistent = reg ? (await reg.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag })) : [];
    return [...persistent, ...window.__shown];
  }, SCOPE);
const clearNotifications = (page) =>
  page.evaluate(async (scope) => {
    const reg = await navigator.serviceWorker.getRegistration(scope);
    for (const n of (await reg?.getNotifications()) ?? []) n.close();
    window.__shown.length = 0;
  }, SCOPE);

/** A person on the test site: their chat's id and token. */
async function visitor(page) {
  const v = await page.evaluate(
    async ({ widgetId }) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-alerts-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` });
      const conv = await post("/v1/conversations", {}, token);
      return { id: conv.id, token };
    },
    { widgetId: seed().widgetId },
  );
  made.push(v.id);
  return v;
}

/** The person asks for someone from the office, with words of their own in the reason. */
const asksForPerson = (page, v) =>
  page.evaluate(
    async ({ id, token, reason }) =>
      (await fetch(`/v1/conversations/${id}/handoff`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ reason }) })).status,
    { ...v, reason: SECRET },
  );

const writes = (page, v, content) =>
  page.evaluate(
    async ({ id, token, content }) =>
      (await fetch(`/v1/conversations/${id}/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ content }) })).status,
    { ...v, content },
  );

/** An alert's text of a request on `site`: its number, then the name. */
const numbered = (site, before = "") => expect.stringMatching(new RegExp(`^${before}#\\d+ · ${site}$`));

async function siteName(page) {
  const res = await page.request.get(`/v1/admin/widgets/${seed().widgetId}`, { headers: { authorization: `Bearer ${seed().adminKey}` } });
  expect(res.status()).toBe(200);
  return (await res.json()).name;
}

/** Turns notifications on from the Inbox's bell, as a person would; leaves the dialog open. */
async function turnOn(page) {
  await page.goto("/admin/#/inbox?tab=waiting");
  const bell = page.locator("section.page:not(.pending) .ib-bell");
  await expect(bell).toHaveAttribute("aria-label", "Alerts: off for this device");
  await bell.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Turn on notifications", exact: true }).click();
  await expect(dialog.getByText("Notifications are on for this device.")).toBeVisible();
  await expect(bell).toHaveAttribute("aria-label", "Alerts: on for this device");
  return dialog;
}

test("off until turned on with a click; then a new request, in a tab in the background, shows «New request» and the channel's name only", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page);
  await signInAs(page, "agent");
  const site = await siteName(page);
  await page.goto("/admin/#/inbox?tab=waiting");
  await expect(page.locator("section.page:not(.pending) .ib-alerts-offer")).toBeVisible();

  // Off: a request in the background tells nothing.
  await page.evaluate(() => window.__background(true));
  expect(await asksForPerson(page, await visitor(page))).toBe(200);
  await page.waitForTimeout(2500);
  expect(await notifications(page)).toEqual([]);
  await page.evaluate(() => window.__background(false));

  const dialog = await turnOn(page);
  await expect(dialog.getByText("They come while the console is open in a tab.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await expect(page.locator("section.page:not(.pending) .ib-alerts-offer")).toHaveCount(0);
  await page.waitForTimeout(1500);

  await page.evaluate(() => window.__background(true));
  const v = await visitor(page);
  const from = Date.now();
  expect(await asksForPerson(page, v)).toBe(200);
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([{ title: "New request", body: numbered(site), tag: `m-ai-a-${v.id}` }]);
  console.log(`notification after ${Date.now() - from} ms`);
  expect(JSON.stringify(await notifications(page))).not.toContain(SECRET);
});

test("with push registered but not arriving, the tab in the background still shows the request, once", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page, { push: "fake" });
  // The server takes the registration in the browser's eyes, but has no computer to push to: no push comes.
  await page.route("**/v1/admin/me/alerts/device", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ json: { push: true, publicKey: null, device: true, lastSentAt: null, failures: 0, answers: true } }) : route.fallback(),
  );
  await signInAs(page, "agent");
  const site = await siteName(page);
  const dialog = await turnOn(page);
  await expect(dialog.getByText("They come also with the console closed, while you stay signed in here.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await page.waitForTimeout(1500);

  await page.evaluate(() => window.__background(true));
  const v = await visitor(page);
  expect(await asksForPerson(page, v)).toBe(200);
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([{ title: "New request", body: numbered(site), tag: `m-ai-a-${v.id}` }]);
  await page.waitForTimeout(2000);
  expect(await notifications(page)).toHaveLength(1);
});

test("a push and the tab's own notification of the same request make one", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page, { push: "fake" });
  await page.route("**/v1/admin/me/alerts/device", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ json: { push: true, publicKey: null, device: true, lastSentAt: null, failures: 0, answers: true } }) : route.fallback(),
  );
  await signInAs(page, "agent");
  const site = await siteName(page);
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  await page.waitForTimeout(1500);

  const cdp = await context.newCDPSession(page);
  const registrations = [];
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => registrations.push(...e.registrations));
  await cdp.send("ServiceWorker.enable");
  await expect.poll(() => registrations.find((r) => r.scopeURL.endsWith(SCOPE) && !r.isDeleted)?.registrationId ?? null).not.toBeNull();
  const registrationId = registrations.find((r) => r.scopeURL.endsWith(SCOPE) && !r.isDeleted).registrationId;

  await page.evaluate(() => window.__background(true));
  const v = await visitor(page);
  expect(await asksForPerson(page, v)).toBe(200);
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([{ title: "New request", body: numbered(site), tag: `m-ai-a-${v.id}` }]);
  const [{ body }] = await notifications(page);
  // The same alert by push, as the server sends it.
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin: new URL(baseURL).origin,
    registrationId,
    data: JSON.stringify({ v: 1, kind: "request", title: "New request", body, conversationId: v.id, view: "waiting" }),
  });
  await page.waitForTimeout(1500);
  expect(await notifications(page)).toEqual([{ title: "New request", body, tag: `m-ai-a-${v.id}` }]);
});

test("1.0.54's «Browser notification» does not turn alerts on for whoever signs in: each person turns them on, the sound kept", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page);
  // The Inbox's settings as 1.0.54 left them in this browser, before the first page of this version.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e-old-settings")) {
      sessionStorage.setItem("e2e-old-settings", "1");
      localStorage.setItem("m-ai-a-admin-inbox-alerts", JSON.stringify({ sound: true, notify: true }));
    }
  });
  await signInAs(page, "agent");
  await page.goto("/admin/#/inbox?tab=waiting");
  await expect(page.locator("section.page:not(.pending) .ib-bell")).toHaveAttribute("aria-label", "Alerts: off for this device");
  await expect(page.locator("section.page:not(.pending) .ib-alerts-offer")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("m-ai-a-admin-inbox-alerts")))).toEqual({ sound: true });
  // On with the person's own click; the browser's permission, given before, is not asked again.
  await turnOn(page);
  await page.reload();
  await expect(page.locator("section.page:not(.pending) .ib-bell")).toHaveAttribute("aria-label", "Alerts: on for this device");
});

/** A console user of another role and their sign-in, without opening a page (as signInAs makes them). */
async function anotherPerson(page, role) {
  const res = await page.request.post("/v1/admin/users", {
    headers: { authorization: `Bearer ${seed().adminKey}` },
    data: { email: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`, name: "Second Person", role },
  });
  expect(res.status()).toBe(201);
  const { id } = await res.json();
  const server = join(import.meta.dirname, "..", "apps", "server");
  const postgres = (await import(pathToFileURL(createRequire(join(server, "package.json")).resolve("postgres")).href)).default;
  const { createLoginCode, redeemLoginCode } = await import(pathToFileURL(join(server, "dist", "auth", "console.js")).href);
  const sql = postgres(process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/m_ai_a_e2e", { max: 1, onnotice: () => {} });
  try {
    return { id, token: (await redeemLoginCode(sql, await createLoginCode(sql, id), 1, { ip: null, userAgent: "e2e" })).token };
  } finally {
    await sql.end();
  }
}

test("someone else signed in while the browser asked for permission: nothing is turned on for them", async ({ page }) => {
  await fromSources(page);
  await prepare(page, { push: "fake" });
  // The browser's question stays open until the test answers it.
  await page.addInitScript(() => {
    let permission = "default";
    let answer = null;
    Object.defineProperty(window.Notification, "permission", { configurable: true, get: () => permission });
    window.Notification.requestPermission = () => new Promise((ok) => (answer = ok));
    window.__allow = () => ((permission = "granted"), answer?.("granted"));
  });
  await signInAs(page, "agent");
  await page.goto("/admin/#/inbox?tab=waiting");
  await page.locator("section.page:not(.pending) .ib-bell").click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn on notifications", exact: true }).click();
  // Meanwhile another person signs in in this page.
  const other = await anotherPerson(page, "agent");
  await page.evaluate(async (token) => {
    sessionStorage.setItem("m-ai-a-admin-key", token);
    await (await import("/admin/lib/auth.js")).signedIn();
  }, other.token);
  const registered = [];
  page.on("request", (r) => r.method() === "PUT" && r.url().includes("/me/alerts/device") && registered.push(r.url()));
  await page.evaluate(() => window.__allow());
  await page.waitForTimeout(2000);
  expect(registered).toEqual([]);
  const on = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("m-ai-a-admin-alerts:") && localStorage.getItem(k) === "1"));
  expect(on).toEqual([]);
});

test("a subscription the browser replaced is registered again at once, though the server still has the old one", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page, { push: "fake" });
  await signInAs(page, "agent");
  const dialog = await turnOn(page);
  await expect(dialog.getByText("They come also with the console closed, while you stay signed in here.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).first().click();
  const renewed = "https://push.invalid/e2e-alerts-renewed";
  const sent = [];
  page.on("request", (r) => r.method() === "PUT" && r.url().includes("/me/alerts/device") && sent.push(r.postDataJSON()?.subscription?.endpoint));
  // The browser replaces it, and the alerts' worker tells the console's open tabs (its «pushsubscriptionchange»).
  await page.evaluate((endpoint) => {
    window.__replacePush(endpoint);
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "m-ai-a-push-changed" } }));
  }, renewed);
  await expect.poll(() => sent, { timeout: 10_000 }).toContain(renewed);
  expect((await (await page.request.get("/v1/admin/me/alerts", { headers: { authorization: `Bearer ${await page.evaluate(() => sessionStorage.getItem("m-ai-a-admin-key"))}` } })).json()).device).toBe(true);
});

/** `id` signs in again in this browser, as on another day: back from single sign-on, with a sign-in of its own. */
async function newSignIn(page, id) {
  const { createLoginCode } = await import(pathToFileURL(join(import.meta.dirname, "..", "apps", "server", "dist", "auth", "console.js")).href);
  const code = await withTestDatabase((sql) => createLoginCode(sql, id));
  await page.evaluate((code) => history.replaceState(null, "", `/admin/#/login?code=${code}`), code);
  await page.reload();
}

/**
 * An administrator with alerts on here, and the server as when nobody else gets any: until this sign-in registers the
 * computer (`hold.register`, for the test to let through or refuse), a request reaches nobody.
 */
async function onlyOneAlerted(page, context, baseURL) {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page, { push: "fake" });
  const id = await signInAs(page, "admin");
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  const hold = { registered: false, register: null, reads: 0 };
  // Tried again when the server just closed the connection kept from the request before.
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const [response, nobodyAlerted] = [await route.fetch({ maxRetries: 2 }), !hold.registered];
    const o = await response.json();
    await route.fulfill({ response, json: { ...o, attention: { ...o.attention, nobodyAlerted } } });
    hold.reads++;
  });
  await page.route(/\/v1\/admin\/users$/, async (route) => {
    const [response, alertsOn] = [await route.fetch({ maxRetries: 2 }), hold.registered];
    await route.fulfill({ response, json: (await response.json()).map((u) => (u.id === id ? { ...u, alertsOn } : u)) });
  });
  await page.route("**/v1/admin/me/alerts/device", (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    hold.register = async (works) => {
      hold.register = null;
      if (!works) return route.fulfill({ status: 503, json: { error: { code: "busy", message: "busy" } } });
      const response = await route.fetch({ maxRetries: 2 });
      hold.registered = response.ok();
      return route.fulfill({ response });
    };
  });
  const shown = page.locator("section.page:not(.pending)");
  return {
    id,
    hold,
    needs: shown.getByRole("heading", { name: "Needs attention" }),
    line: shown.locator("ul.attention li", { hasText: "With the console closed, nobody gets alerts of new requests" }),
    mine: shown.locator(`tr[data-user="${id}"] td[data-label="Status"]`),
  };
}

for (const works of [true, false]) {
  test(`signing in with alerts on: the Overview and Team wait for this computer's registration, which ${works ? "works" : "fails"}, to say who gets alerts`, async ({ page, context, baseURL }) => {
    if (!works) allowConsoleError(page, /status of 503/);
    const { id, hold, needs, line, mine } = await onlyOneAlerted(page, context, baseURL);
    // The page is there while the registration is held back; only that line is not.
    await newSignIn(page, id);
    await expect(needs).toBeVisible();
    await expect.poll(() => !!hold.register).toBe(true);
    await expect.poll(() => hold.reads).toBeGreaterThan(0);
    await expect(line).toHaveCount(0);
    const reads = hold.reads;
    await hold.register(works);
    await expect.poll(() => hold.reads, { message: "read again" }).toBeGreaterThan(reads);
    await expect(line).toHaveCount(works ? 0 : 1);

    hold.registered = false;
    await newSignIn(page, id);
    await expect(needs).toBeVisible();
    await expect.poll(() => !!hold.register).toBe(true);
    await page.evaluate(() => (location.hash = "#/team"));
    await expect(mine).toBeVisible();
    await expect(mine).not.toContainText("Alerts with the console closed");
    await hold.register(works);
    await expect(mine).toContainText(`Alerts with the console closed: ${works ? "on" : "off"}`);
  });
}

test("signing in with alerts on: a registration that does not end is not waited for longer than half a minute", async ({ page, context, baseURL }) => {
  test.setTimeout(90_000);
  const { id, hold, needs, line } = await onlyOneAlerted(page, context, baseURL);
  await newSignIn(page, id);
  await expect(needs).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(line).toHaveCount(1, { timeout: 45_000 });
  // It ends well after all: the line goes.
  await hold.register(true);
  await expect(line).toHaveCount(0);
});

test("a test that does not reach the computer says so, and shows nothing in its place", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page, { push: "fake" });
  await page.route("**/v1/admin/me/alerts/device", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ json: { push: true, publicKey: null, device: true, lastSentAt: null, failures: 0, answers: true } }) : route.fallback(),
  );
  await page.route("**/v1/admin/me/alerts/test", (route) => route.fulfill({ json: { sent: false, reason: "push_failed" } }));
  await signInAs(page, "agent");
  const dialog = await turnOn(page);
  await dialog.getByRole("button", { name: "Send a test" }).click();
  await expect(dialog.getByRole("status")).toHaveText(/^The test did not reach this device: the server could not hand it to the browser's notification service/);
  expect(await notifications(page)).toEqual([]);
});

test("a message in a request the person handles shows «New message in a request», never its words", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page);
  await signInAs(page, "owner");
  const site = await siteName(page);
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  const v = await visitor(page);
  expect(await asksForPerson(page, v)).toBe(200);
  // Taken over by this person.
  const hash = `#/inbox?tab=waiting&c=${v.id}`;
  await page.goto(`/admin/${hash}`);
  const open = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await open.locator(".ib-actions").getByRole("button", { name: "Take over" }).click();
  await expect(open.locator(".ib-head-top .ib-main")).toHaveText("Resolve");
  await page.goto("/admin/#/inbox?tab=mine");
  await page.waitForTimeout(1500);
  await clearNotifications(page);

  await page.evaluate(() => window.__background(true));
  expect(await writes(page, v, SECRET)).toBe(201);
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([{ title: "New message in a request", body: numbered(site), tag: `m-ai-a-${v.id}` }]);
  expect(JSON.stringify(await notifications(page))).not.toContain(SECRET);

  // In front, the Inbox itself says it: no notification.
  await clearNotifications(page);
  await page.evaluate(() => window.__background(false));
  const said = await messages(page);
  expect(await writes(page, v, "Ancora una domanda")).toBe(201);
  await page.waitForTimeout(2500);
  expect(await notifications(page)).toEqual([]);
  expect(await said()).toEqual([]);

  // On another page, a short message says it, once for several in a row; its button opens the request.
  await page.goto("/admin/#/overview");
  await expect(title(page)).toHaveText("Overview");
  expect(await writes(page, v, SECRET)).toBe(201);
  await expect.poll(said, { timeout: 10_000 }).toEqual([numbered(site, "New message in a request: ")]);
  expect(await writes(page, v, "E un'altra cosa")).toBe(201);
  await page.waitForTimeout(2500);
  expect(await said()).toEqual([numbered(site, "New message in a request: ")]);
  expect(await notifications(page)).toEqual([]);
  await page.locator(".toast-action").click();
  await expect(page).toHaveURL(new RegExp(`#/inbox\\?tab=mine&c=${v.id}$`));
});

test("a tab in the background shows no notification of a message the person reads in another tab", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page);
  await signInAs(page, "owner");
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  const v = await visitor(page);
  expect(await asksForPerson(page, v)).toBe(200);
  const hash = `#/inbox?tab=waiting&c=${v.id}`;
  await page.goto(`/admin/${hash}`);
  const open = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await open.locator(".ib-actions").getByRole("button", { name: "Take over" }).click();
  await expect(open.locator(".ib-head-top .ib-main")).toHaveText("Resolve");
  // This tab follows the inbox's stream for the person, and goes to the background.
  await page.goto("/admin/#/inbox?tab=mine");
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__background(true));
  // A second tab of the same person (opened from this one: the same sign-in), in front, shows the request.
  const signedIn = await page.evaluate(() => sessionStorage.getItem("m-ai-a-admin-key"));
  const other = await context.newPage();
  await prepare(other);
  await other.addInitScript((t) => sessionStorage.setItem("m-ai-a-admin-key", t), signedIn);
  const mine = `#/inbox?tab=mine&c=${v.id}`;
  await other.goto(`/admin/${mine}`);
  await expect(other.locator(`section.page:not(.pending)[data-route="${mine}"] .ib-thread`)).toBeVisible();
  await other.bringToFront();
  await clearNotifications(page);
  expect(await writes(page, v, "Mi legge in un'altra scheda?")).toBe(201);
  await expect(other.locator(".ib-thread")).toContainText("Mi legge in un'altra scheda?", { timeout: 10_000 });
  await page.waitForTimeout(2000);
  expect(await notifications(page)).toEqual([]);
  expect(await other.evaluate(() => window.__shown)).toEqual([]);
  // The second tab closed: the one in the background says the next message again.
  await other.close();
  expect(await writes(page, v, "Ci sei?")).toBe(201);
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([expect.objectContaining({ title: "New message in a request", tag: `m-ai-a-${v.id}` })]);
});

test("the browser's worker shows a push with no console tab open, controls no page and caches nothing", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  allowConsoleError(page, /favicon/);
  await page.goto("/healthz");
  const cdp = await context.newCDPSession(page);
  const registrations = [];
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => registrations.push(...e.registrations));
  await cdp.send("ServiceWorker.enable");
  await page.evaluate(async (scope) => {
    const reg = await navigator.serviceWorker.register("/admin/alerts/sw.js", { scope });
    const w = reg.installing ?? reg.waiting ?? reg.active;
    if (w.state !== "activated") await new Promise((ok) => w.addEventListener("statechange", () => w.state === "activated" && ok()));
  }, SCOPE);
  await expect.poll(() => registrations.find((r) => r.scopeURL.endsWith(SCOPE) && !r.isDeleted)?.registrationId ?? null).not.toBeNull();
  const registrationId = registrations.find((r) => r.scopeURL.endsWith(SCOPE) && !r.isDeleted).registrationId;
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin: new URL(baseURL).origin,
    registrationId,
    data: JSON.stringify({ v: 1, kind: "request", title: "Nuova richiesta", body: "Sito di prova", conversationId: "cnv_e2ealerts1", view: "waiting" }),
  });
  const shown = () =>
    page.evaluate(async (scope) => {
      const reg = await navigator.serviceWorker.getRegistration(scope);
      return (await reg.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, view: n.data?.view, conversationId: n.data?.conversationId }));
    }, SCOPE);
  await expect.poll(shown, { timeout: 10_000 }).toEqual([{ title: "Nuova richiesta", body: "Sito di prova", tag: "m-ai-a-cnv_e2ealerts1", view: "waiting", conversationId: "cnv_e2ealerts1" }]);
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0);
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
});

/** Lets the test deliver pushes to the console's worker, as the push service would: `push(data)`. */
async function pushes(page, context, baseURL) {
  const cdp = await context.newCDPSession(page);
  const registrations = [];
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => registrations.push(...e.registrations));
  await cdp.send("ServiceWorker.enable");
  const registration = () => registrations.find((r) => r.scopeURL.endsWith(SCOPE) && !r.isDeleted)?.registrationId ?? null;
  return async (data) => {
    await expect.poll(registration).not.toBeNull();
    await cdp.send("ServiceWorker.deliverPushMessage", {
      origin: new URL(baseURL).origin,
      registrationId: registration(),
      data: JSON.stringify({ v: 1, kind: "request", title: "New request", body: "Test site", view: "waiting", ...data }),
    });
  };
}
/** What is on screen from the worker, with whether it sounded. */
const onScreen = (page) =>
  page.evaluate(async (scope) => {
    const reg = await navigator.serviceWorker.getRegistration(scope);
    return (await reg.getNotifications()).map((n) => ({ tag: n.tag, silent: n.silent === true, renotify: n.renotify, event: n.data?.event, who: n.data?.who }));
  }, SCOPE);
/** The request as the server's push names it, and the person as it does (operatorAlerts.test.ts). */
async function named(request, id, userId) {
  const get = async (path) => (await request.get(`/v1/admin${path}`, { headers: { authorization: `Bearer ${seed().adminKey}` } })).json();
  const { assignment, team, handoffNotifiedAt } = await get(`/conversations/${id}`);
  return { conversationId: id, event: `request:${id}:${team?.id ?? ""}:${assignment}:${handoffNotifiedAt}`, who: `${(await get("/me")).tenantId}:${userId}` };
}

test("a push of the alert the console's tab shows makes no second sound, however late it comes; closed by the person, or another alert, it sounds", async ({ page, context, request, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  allowConsoleError(page, /favicon/);
  const push = await pushes(page, context, baseURL);
  await prepare(page);
  const anna = await signInAs(page, "agent");
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  const v = await visitor(page);
  await page.evaluate(() => window.__background(true));
  expect(await asksForPerson(page, v)).toBe(200);
  // The tab in the background shows it, naming the request and the person as the server's push does.
  const { conversationId, event, who } = await named(request, v.id, anna);
  const tag = `m-ai-a-${v.id}`;
  await expect.poll(() => onScreen(page), { timeout: 10_000 }).toEqual([{ tag, silent: false, renotify: true, event, who }]);

  // The push of the same request, tried again a minute and a half later, with no console page open.
  await page.goto("/healthz");
  const worker = context.serviceWorkers().find((w) => w.url().endsWith("/admin/alerts/sw.js"));
  await worker.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 90_000;
  });
  await push({ conversationId, event, who });
  await expect.poll(() => onScreen(page), { timeout: 10_000 }).toEqual([{ tag, silent: true, renotify: false, event, who }]);
  // Asked again, it is another alert. Closed by the person, the same one is told again rather than lost.
  await push({ conversationId, event: `${event}+`, who });
  await expect.poll(() => onScreen(page), { timeout: 10_000 }).toEqual([{ tag, silent: false, renotify: true, event: `${event}+`, who }]);
  await page.evaluate(async (scope) => {
    for (const n of await (await navigator.serviceWorker.getRegistration(scope)).getNotifications()) n.close();
  }, SCOPE);
  await push({ conversationId, event, who });
  await expect.poll(() => onScreen(page), { timeout: 10_000 }).toEqual([{ tag, silent: false, renotify: true, event, who }]);
});

test("a push sounds while someone else's console tab is in front, though that one said the request to its own person; while the person's own is in front, the tab alone says it", async ({ page, context, request, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  allowConsoleError(page, /favicon/);
  const push = await pushes(page, context, baseURL);
  await prepare(page);
  const anna = await signInAs(page, "agent");
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  await page.goto("/healthz");
  const other = await context.newPage();
  await signInAs(other, "agent");
  const v = await visitor(other);
  await expect(other.locator('.nav [data-view="inbox"]')).toBeVisible();
  expect(await asksForPerson(other, v)).toBe(200);
  await expect.poll(() => other.evaluate((id) => Object.entries(localStorage).some(([k, x]) => k.startsWith("m-ai-a-admin-alerted:") && x.includes(id)), v.id), { timeout: 15_000 }).toBe(true);
  const first = await named(request, v.id, anna);
  await push(first);
  const tag = `m-ai-a-${v.id}`;
  await expect.poll(() => onScreen(page), { timeout: 10_000 }).toEqual([{ tag, silent: false, renotify: true, event: first.event, who: first.who }]);
  await other.close();
  await clearNotifications(page);

  await page.goto("/admin/#/overview");
  await expect(title(page)).toBeVisible();
  const second = await visitor(page);
  expect(await asksForPerson(page, second)).toBe(200);
  await push(await named(request, second.id, anna));
  await page.waitForTimeout(1500);
  expect(await notifications(page)).toEqual([]);
});

/** What the console's short messages say from now on, in order: `said()`. */
async function messages(page) {
  await page.evaluate(() => {
    window.__said = [];
    window.__saying ??= new MutationObserver((changes) => {
      for (const c of changes) for (const n of c.addedNodes) if (n.nodeType === 1 && n.classList.contains("toast")) window.__said.push(n.querySelector(".toast-text").textContent);
    }).observe(document.documentElement, { subtree: true, childList: true }) ?? true;
  });
  return () => page.evaluate(() => window.__said);
}
/** The console's sound turned on, with a count of the times it plays: `chimes()`. */
async function countChimes(page) {
  await page.evaluate(() => {
    localStorage.setItem("m-ai-a-admin-inbox-alerts", JSON.stringify({ sound: true }));
    window.__notes = 0;
    const make = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      window.__notes++;
      return make.call(this);
    };
  });
  return () => page.evaluate(() => window.__notes / 2);
}
const waitingCount = (page) => page.locator('.nav [data-view="inbox"] .nav-count span').first();

test("with the console in front on another page, new requests are said in one short message with their number; not in the Inbox, nor with the alerts off", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page);
  await signInAs(page, "agent");
  await page.goto("/admin/#/account");
  await expect(title(page)).toHaveText("My account");
  const said = await messages(page);
  const count = async () => Number((await waitingCount(page).textContent({ timeout: 500 }).catch(() => "0")).replace(/\D/g, ""));
  const asks = async () => {
    const v = await visitor(page);
    expect(await asksForPerson(page, v)).toBe(200);
    return v;
  };
  // Alerts off, as they are until turned on: the number in the menu alone.
  await page.waitForTimeout(1500);
  let n = await count();
  await asks();
  await expect.poll(count, { timeout: 15_000 }).toBe(n + 1);
  await page.waitForTimeout(1000);
  expect(await said()).toEqual([]);

  // On, and in the Inbox: its list shows it.
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  n = await count();
  await asks();
  await expect.poll(count, { timeout: 15_000 }).toBe(n + 1);
  await page.waitForTimeout(1000);
  expect(await said()).toEqual([]);

  // On another page, writing in a field: said, with the focus left where it is.
  const site = await siteName(page);
  await page.goto("/admin/#/account");
  await expect(title(page)).toHaveText("My account");
  await page.evaluate(() => {
    document.body.append(Object.assign(document.createElement("input"), { id: "writing" }));
    document.getElementById("writing").focus();
  });
  const one = await asks();
  await expect.poll(said, { timeout: 15_000 }).toEqual([numbered(site, "New request: ")]);
  expect(await page.evaluate(() => document.activeElement.id)).toBe("writing");
  expect(await notifications(page)).toEqual([]);
  // Two more at once: one message for the three, which opens the list.
  await Promise.all([asks(), asks()]);
  await expect(page.locator(".toast-text")).toHaveText("3 new requests", { timeout: 8000 });
  await page.locator(".toast-action").click();
  await expect(page).toHaveURL(/#\/inbox\?tab=waiting$/);
  await expect(page.locator(".toast-host")).toBeHidden();
  // One alone opens its request.
  await page.goto("/admin/#/account");
  await expect(title(page)).toHaveText("My account");
  const last = await asks();
  expect(last.id).not.toBe(one.id);
  await expect(page.locator(".toast-text")).toHaveText(new RegExp(`^New request: #\\d+ · ${site}$`), { timeout: 15_000 });
  await page.locator(".toast-action").click();
  await expect(page).toHaveURL(new RegExp(`#/inbox\\?tab=waiting&c=${last.id}$`));
});

test("an alert about a request already in the list, with the person's own tab in front, is said there once, in the push's words and with the sound; what the tab said itself is not said again", async ({ page, context, request, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  allowConsoleError(page, /favicon/);
  const push = await pushes(page, context, baseURL);
  await prepare(page);
  const anna = await signInAs(page, "agent");
  const site = await siteName(page);
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  await page.goto("/admin/#/account");
  await expect(title(page)).toHaveText("My account");
  await page.waitForTimeout(1500);
  const said = await messages(page);
  const chimes = await countChimes(page);
  const v = await visitor(page);
  expect(await asksForPerson(page, v)).toBe(200);
  const alert = await named(request, v.id, anna);
  await push(alert);
  await page.waitForTimeout(4000);
  expect([await said(), await chimes()]).toEqual([[numbered(site, "New request: ")], 1]);
  // The same, tried again by the server six minutes later.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 6 * 60_000;
  });
  await push(alert);
  await page.waitForTimeout(3000);
  expect([await said(), await chimes()]).toEqual([[numbered(site, "New request: ")], 1]);

  // The reminder to the administrators, or the request asked again: the tab's list does not change for it.
  const reminder = { ...alert, event: `reminder:${v.id}:team_1:x`, title: "Request still waiting" };
  await push(reminder);
  await expect.poll(said, { timeout: 8000 }).toEqual([numbered(site, "New request: "), "Request still waiting: Test site"]);
  expect(await chimes()).toBe(2);
  await push(reminder);
  await page.waitForTimeout(3000);
  expect([(await said()).length, await chimes(), await notifications(page)]).toEqual([2, 2, []]);
  await page.locator(".toast-action").click();
  await expect(page).toHaveURL(new RegExp(`#/inbox\\?tab=waiting&c=${v.id}$`));

  // The tab goes to the background before it says it: a notification, as from there.
  await page.goto("/admin/#/account");
  await expect(title(page)).toHaveText("My account");
  await push({ ...alert, event: `${alert.event}+`, title: "New request" });
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.getRegistration("/admin/alerts/").then((reg) => !!reg.active))).toBe(true);
  await page.waitForTimeout(700);
  await page.evaluate(() => window.__background(true));
  await expect.poll(() => onScreen(page), { timeout: 8000 }).toEqual([{ tag: `m-ai-a-${v.id}`, silent: false, renotify: true, event: `${alert.event}+`, who: alert.who }]);
});

/** Someone who answers requests, with the alerts on and pushes delivered to this browser, on My account. */
async function ready(page, context, baseURL) {
  await fromSources(page);
  await context.grantPermissions(["notifications"], { origin: baseURL });
  allowConsoleError(page, /favicon|status of 401/);
  const push = await pushes(page, context, baseURL);
  await prepare(page);
  const id = await signInAs(page, "agent");
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  await page.goto("/admin/#/account");
  await expect(title(page)).toHaveText("My account");
  await page.waitForTimeout(1500);
  /** The push of the request `v` asked again, for `who`: an alert the tab's own list does not change for. */
  let n = 0;
  const askedAgain = async (v, who = id) => {
    const alert = await named(page.request, v.id, who);
    await push({ ...alert, event: `${alert.event}+${++n}` });
  };
  return { push, id, askedAgain };
}
/** Requests that wait already, which no event told the tab of. */
async function waits(page, count) {
  const all = [];
  for (let i = 0; i < count; i++) all.push(await visitor(page));
  await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_at = now(), handoff_notified_at = now(), handoff_asked_at = now() WHERE id IN ${sql(all.map((v) => v.id))}`);
  return all;
}
/** The tab's own list stays as it is: it reads it again by itself meanwhile, and would say the requests that `waits` made. */
const listStays = (page) => page.route(/\/v1\/admin\/conversations\?handoff=waiting/, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
/** Another person signs in in this page, with the alerts on here. */
const signsIn = (page, { id, token }) =>
  page.evaluate(
    async ({ id, token }) => {
      for (const k of Object.keys(localStorage)) if (k.startsWith("m-ai-a-admin-alerts:")) localStorage.setItem(k.replace(/:[^:]+$/, `:${id}`), "1");
      sessionStorage.setItem("m-ai-a-admin-key", token);
      await (await import("/admin/lib/auth.js")).signedIn();
    },
    { id, token },
  );

test("signed out with an alert's message on screen, it goes at once, also with the pointer on it, and does not come back for the next person", async ({ page, context, baseURL }) => {
  const { askedAgain } = await ready(page, context, baseURL);
  await listStays(page);
  const next = await anotherPerson(page, "agent");
  const [v] = await waits(page, 1);
  const toast = page.locator(".toast-host");
  await askedAgain(v);
  await expect(toast).toBeVisible({ timeout: 8000 });
  await toast.hover();
  await page.evaluate(() => import("/admin/lib/auth.js").then((a) => a.signOut()));
  await expect(page.locator(".login")).toBeVisible();
  await expect(toast).toBeHidden({ timeout: 1000 });
  await signsIn(page, next);
  await expect(title(page)).toBeVisible();
  await expect(toast).toBeHidden({ timeout: 1000 });
});

test("an alert is its person's: one said to them is not counted for the next, and one handed over when they had just left is neither said nor remembered", async ({ page, context, baseURL }) => {
  const { askedAgain } = await ready(page, context, baseURL);
  await listStays(page);
  const [second, third] = [await anotherPerson(page, "agent"), await anotherPerson(page, "agent")];
  const [a, b, c] = await waits(page, 3);
  const said = await messages(page);
  await askedAgain(a);
  await expect.poll(said, { timeout: 8000 }).toHaveLength(1);
  const one = (await said())[0];
  await signsIn(page, second);
  await askedAgain(b, second.id);
  await expect.poll(said, { timeout: 8000 }).toEqual([one, one]);
  // Handed to the tab for the second person; within the two seconds it waits, the third signs in.
  await askedAgain(c, second.id);
  await page.waitForTimeout(500);
  await signsIn(page, third);
  await page.waitForTimeout(4000);
  expect(await said()).toEqual([one, one]);
  expect(await page.evaluate((id) => Object.keys(localStorage).filter((k) => k.startsWith("m-ai-a-admin-alerted:") && k.endsWith(id)), third.id)).toEqual([]);
});

test("the focus on an alert's button stays in the message when another alert comes, and goes back to the field the person was in once it is closed", async ({ page, context, baseURL }) => {
  const { askedAgain } = await ready(page, context, baseURL);
  await listStays(page);
  const [a, b] = await waits(page, 2);
  const toast = page.locator(".toast-host");
  const field = page.locator('section.page:not(.pending) input[name="publicName"]');
  await field.focus();
  await askedAgain(a);
  await expect(toast).toBeVisible({ timeout: 8000 });
  await expect(field).toBeFocused();
  await toast.getByRole("button", { name: "Open" }).focus();
  await askedAgain(b);
  await expect(toast.locator(".toast-text")).toHaveText("2 requests to look at", { timeout: 8000 });
  await expect(toast.getByRole("button", { name: "Open" })).toBeFocused();
  // It stays while the focus is in it, past its nine seconds.
  await page.waitForTimeout(10_000);
  await expect(toast).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(toast.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toast).toBeHidden();
  await expect(field).toBeFocused();
});

test("a save's message takes an alert's place only for a while: the alert is shown again after it, until the person closes it", async ({ page, context, baseURL }) => {
  const { askedAgain } = await ready(page, context, baseURL);
  await listStays(page);
  const [v] = await waits(page, 1);
  const said = await messages(page);
  const toast = page.locator(".toast-host");
  const form = page.locator("section.page:not(.pending) form", { has: page.locator('input[name="publicName"]') });
  const save = async (name) => {
    await form.locator('input[name="publicName"]').fill(name);
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(toast.locator(".toast-text")).toHaveText(/^Saved/);
  };
  await askedAgain(v);
  await expect(toast).toBeVisible({ timeout: 8000 });
  const alert = (await said())[0];
  await save("Anna R.");
  await expect(toast.locator(".toast-text")).toHaveText(alert, { timeout: 8000 });
  await toast.getByRole("button", { name: "Close" }).click();
  await expect(toast).toBeHidden();
  await save("Anna Rossi");
  await expect(toast).toBeHidden({ timeout: 8000 });
  expect((await said()).filter((x) => x === alert)).toHaveLength(2);
});

test("an alert that comes while a save's message is shown waits until it is gone, and is read out then; only the newest waits", async ({ page, context, baseURL }) => {
  const { askedAgain } = await ready(page, context, baseURL);
  await listStays(page);
  const chimes = await countChimes(page);
  const [a, b] = await waits(page, 2);
  const toast = page.locator(".toast-host");
  const text = toast.locator(".toast-text");
  const form = page.locator("section.page:not(.pending) form", { has: page.locator('input[name="publicName"]') });
  /** Saved, with the pointer on the message, which stays until it leaves. */
  const saved = async (name) => {
    await form.locator('input[name="publicName"]').fill(name);
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(text).toHaveText(/^Saved/);
    await toast.hover();
  };
  await saved("Anna R.");
  const said = await messages(page);
  await askedAgain(a);
  await expect.poll(chimes, { timeout: 8000 }).toBe(1);
  await expect(text).toHaveText(/^Saved/);
  expect(await said()).toEqual([]);
  await page.mouse.move(0, 0);
  await expect(text).toHaveText("New request: Test site", { timeout: 8000 });
  await expect(page.locator('[role="status"][aria-live]').filter({ hasText: "New request: Test site Open." })).toHaveCount(1);

  // Another comes while a save's message stands over the first: one message for the two, and nothing after it.
  await saved("Anna Rossi");
  await askedAgain(b);
  await expect.poll(chimes, { timeout: 8000 }).toBe(2);
  await expect(text).toHaveText(/^Saved/);
  await page.mouse.move(0, 0);
  await expect(text).toHaveText("2 requests to look at", { timeout: 8000 });
  await toast.getByRole("button", { name: "Close" }).click();
  await expect(toast).toBeHidden();
  await saved("Anna");
  await page.mouse.move(0, 0);
  await expect(toast).toBeHidden({ timeout: 8000 });
});

test("a new request is said without its site's name when the list of sites does not answer", async ({ page, context, baseURL }) => {
  await ready(page, context, baseURL);
  const said = await messages(page);
  await page.route(/\/v1\/admin\/widgets$/, () => {});
  const asks = async () => expect(await asksForPerson(page, await visitor(page))).toBe(200);
  await asks();
  const alone = expect.stringMatching(/^New request: #\d+$/);
  await expect.poll(said, { timeout: 15_000 }).toEqual([alone]);
  await asks();
  await expect.poll(said, { timeout: 15_000 }).toEqual([alone, "2 new requests"]);
});

test("many requests at once: one message with their number, which only grows while it is there, three sounds, and three notifications from a tab in the background", async ({ page, context, baseURL }) => {
  test.setTimeout(90_000);
  await ready(page, context, baseURL);
  const chimes = await countChimes(page);
  const text = page.locator(".toast-text");
  const asks = async () => expect(await asksForPerson(page, await visitor(page))).toBe(200);
  // Twenty no event told of, found with the one that comes now.
  await waits(page, 20);
  await asks();
  await expect(text).toHaveText("21 new requests", { timeout: 15_000 });
  expect(await chimes()).toBe(3);
  // Others come one by one, past ten seconds after the first.
  for (const n of [22, 23]) {
    await page.waitForTimeout(5500);
    await asks();
    await expect(text).toHaveText(`${n} new requests`, { timeout: 3000 });
  }
  expect(await chimes()).toBe(5);

  await clearNotifications(page);
  await waits(page, 5);
  await page.evaluate(() => window.__background(true));
  await asks();
  await expect.poll(async () => (await notifications(page)).length, { timeout: 15_000 }).toBe(3);
  await page.waitForTimeout(1500);
  expect([(await notifications(page)).length, await chimes()]).toEqual([3, 8]);
});

test("in the Inbox, an alert handed to the tab is said for a request elsewhere, not for the one open; two are «2 requests to look at», which open the list", async ({ page, context, baseURL }) => {
  const { askedAgain } = await ready(page, context, baseURL);
  const [open, a, b] = await waits(page, 3);
  await page.goto(`/admin/#/inbox?tab=waiting&c=${open.id}`);
  await expect(page.locator("section.page:not(.pending) .ib-thread")).toBeVisible();
  await page.waitForTimeout(1500);
  const said = await messages(page);
  await askedAgain(open);
  await page.waitForTimeout(3500);
  expect(await said()).toEqual([]);
  await askedAgain(a);
  await expect.poll(said, { timeout: 8000 }).toEqual(["New request: Test site"]);
  await askedAgain(b);
  await expect.poll(said, { timeout: 8000 }).toEqual(["New request: Test site", "2 requests to look at"]);
  await page.locator(".toast-action").click();
  await expect(page).toHaveURL(/#\/inbox\?tab=waiting$/);
});

test("a request the worker showed while no console tab was open is not said again by the console opened after it", async ({ page, context, baseURL }) => {
  const { push, id } = await ready(page, context, baseURL);
  await page.goto("/healthz");
  const v = await visitor(page);
  expect(await asksForPerson(page, v)).toBe(200);
  await push(await named(page.request, v.id, id));
  await expect.poll(async () => (await onScreen(page)).length, { timeout: 10_000 }).toBe(1);
  await page.addInitScript(() => {
    window.__said = [];
    new MutationObserver((changes) => {
      for (const c of changes) for (const n of c.addedNodes) if (n.nodeType === 1 && n.classList.contains("toast")) window.__said.push(n.querySelector(".toast-text").textContent);
    }).observe(document, { subtree: true, childList: true });
  });
  await page.goto("/admin/#/account");
  await expect(title(page)).toHaveText("My account");
  await expect(waitingCount(page)).toBeVisible();
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => window.__said)).toEqual([]);
  expect(await onScreen(page)).toHaveLength(1);
  // One that comes now is said.
  expect(await asksForPerson(page, await visitor(page))).toBe(200);
  await expect.poll(() => page.evaluate(() => window.__said), { timeout: 15_000 }).toHaveLength(1);
});

test("a tab in the background shows a message to its person, though one to someone else is on screen for the same request since a few seconds", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page);
  await signInAs(page, "agent");
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  const show = (event) => page.evaluate((event) => import("/admin/lib/alerts.js").then((a) => a.showAlert("New message in a request", { conversationId: "cnv_shared", view: "mine", kind: "message", event })), event);
  const events = async () => (await onScreen(page)).map((n) => n.event);
  await show("message:msg_1");
  await show("message:msg_2");
  expect(await events()).toEqual(["message:msg_1"]);
  await page.evaluate(async (scope) => {
    const reg = await navigator.serviceWorker.getRegistration(scope);
    await reg.showNotification("New message in a request", { tag: "m-ai-a-cnv_shared", data: { conversationId: "cnv_shared", kind: "message", at: Date.now(), event: "message:msg_3", who: "ten_1:someone_else" } });
  }, SCOPE);
  await expect.poll(events).toEqual(["message:msg_3"]);
  await show("message:msg_4");
  await expect.poll(events).toEqual(["message:msg_4"]);
});

test("a click on a notification goes to the tab of the person it is for, not to the one in front where someone else is", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page);
  await signInAs(page, "agent");
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  await page.goto("/admin/#/overview");
  await expect(title(page)).toBeVisible();
  const other = await context.newPage();
  await signInAs(other, "agent");
  const v = await visitor(page);
  await page.evaluate(() => window.__background(true));
  expect(await asksForPerson(page, v)).toBe(200);
  await expect.poll(async () => (await notifications(page)).length, { timeout: 10_000 }).toBe(1);
  await other.bringToFront();
  const before = other.url();

  const worker = context.serviceWorkers().find((w) => w.url().endsWith("/admin/alerts/sw.js"));
  // A click made by a test brings no tab forward (the browser lets only a person's): the worker then tries a new tab,
  // refused as well, and still tells the tab it chose where to go.
  const tabs = context.pages().length;
  await worker.evaluate(async () => {
    const [notification] = await self.registration.getNotifications();
    self.dispatchEvent(new self.NotificationEvent("notificationclick", { notification }));
  });
  await expect(page).toHaveURL(new RegExp(`#/inbox\\?tab=waiting&c=${v.id}$`));
  await expect(page.locator(`section.page:not(.pending)[data-route$="c=${v.id}"]`)).toBeVisible();
  expect(other.url()).toBe(before);
  expect(context.pages()).toHaveLength(tabs);
  expect(await notifications(page)).toEqual([]);
  await other.close();
});

const PW = "a quiet bookshelf in the corner";
/** A person with a password and an authenticator app, as the sign-in pages set them up; `code()`: a code not used yet. */
async function withPassword(request, baseURL) {
  const { Secret, TOTP } = await import(pathToFileURL(createRequire(join(import.meta.dirname, "..", "apps", "server", "package.json")).resolve("otpauth")).href).then((m) => (m.TOTP ? m : m.default));
  const post = async (path, data, headers = { origin: baseURL }) => {
    const res = await request.post(path, { headers, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  };
  const key = { authorization: `Bearer ${seed().adminKey}` };
  const email = `alerts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const { id } = await post("/v1/admin/users", { email, name: "Sam Example", role: "admin" }, key);
  const { url } = await post(`/v1/admin/users/${id}/password-link`, { purpose: "invite", send: false }, key);
  const { pending } = await post("/auth/password-link", { token: new URL(url.replace("#/set-password", "set-password")).searchParams.get("token"), password: PW });
  const { secret } = await post("/auth/setup/totp", { pending });
  const totp = new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, "")) });
  let last = 0;
  /**
   * A code works once, one step (30 s) before or after its time: the next one, waited for when it is too early. Not the
   * step before when this one is about to end: its code would arrive too late.
   */
  const code = async () => {
    const step = () => Math.floor(Date.now() / 30_000);
    last = Math.max(last + 1, Math.floor((Date.now() + 10_000) / 30_000) - 1);
    while (last > step() + 1) await new Promise((r) => setTimeout(r, 500));
    return totp.generate({ timestamp: last * 30_000 + 1000 });
  };
  await post("/auth/setup/totp/confirm", { pending, code: await code() });
  return { id, email, code };
}

/** Signs in with the password and a code, on the sign-in page or in «Sign in again». */
async function passwordAndCode(form, p) {
  const password = form.locator('input[autocomplete="current-password"]');
  await password.fill(PW);
  await form.locator("form.signin-form button[type=submit]").click();
  await form.locator('input[autocomplete="one-time-code"]').fill(await p.code());
  await form.locator("form button[type=submit]:visible").click();
}
/** Signed in on the sign-in page, with the notifications of this computer on. */
async function start(page, p) {
  await page.goto("/admin/");
  await page.locator(".login input[type=email]").first().fill(p.email);
  await passwordAndCode(page.locator(".login"), p);
  await expect(title(page)).toBeVisible();
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
}
/** A visitor's request in the waiting list, opened by the person who takes it over. */
async function takenOver(page) {
  const v = await visitor(page);
  await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_at = now(), handoff_notified_at = now() WHERE id = ${v.id}`);
  const hash = `#/inbox?tab=waiting&c=${v.id}`;
  await page.goto(`/admin/${hash}`);
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await shown.locator(".ib-actions").getByRole("button", { name: "Take over" }).click();
  await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Resolve");
  return { v, hash, shown, reply: shown.locator(".ib-input") };
}

/** Where the console's short message stands: whether it covers the reply box, the newest message or the head of the request open. */
const covers = (page) =>
  page.evaluate(() => {
    const t = document.querySelector(".toast-host").getBoundingClientRect();
    const open = document.querySelector("main > section.page:not(.pending)");
    const over = (el) => {
      const r = el.getBoundingClientRect();
      return r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
    };
    return { reply: over(open.querySelector(".ib-composer")), newest: over([...open.querySelectorAll(".ib-thread .ib-msg")].at(-1)), head: over(open.querySelector(".ib-head-top")) };
  });

test("in the Inbox, an alert handed to the tab stands clear of the reply box, so Send is pressed where it is, and of the newest message", async ({ page, context, request, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  allowConsoleError(page, /favicon/);
  test.setTimeout(90_000);
  const push = await pushes(page, context, baseURL);
  await prepare(page);
  const anna = await signInAs(page, "agent");
  await (await turnOn(page)).getByRole("button", { name: "Close" }).first().click();
  const { v: mine, shown, reply } = await takenOver(page);
  for (let i = 1; i <= 6; i++) expect(await writes(page, mine, `Una domanda abbastanza lunga da riempire la finestra con le altre, numero ${i}.`)).toBe(201);
  await expect(shown.locator(".ib-thread .ib-msg.visitor")).toHaveCount(6, { timeout: 10_000 });
  const other = await visitor(page);
  await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_at = now(), handoff_notified_at = now() WHERE id = ${other.id}`);
  const alert = await named(request, other.id, anna);
  const toast = page.locator(".toast-host");
  for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const text = `Risposta scritta a ${width}`;
    await reply.fill(text);
    await push({ ...alert, event: `${alert.event}+${width}` });
    await expect(toast).toBeVisible({ timeout: 8000 });
    expect(await covers(page), `${width}x${height}`).toEqual({ reply: false, newest: false, head: false });
    // Pressed where it stands, as a hand does.
    const send = await shown.locator(".ib-composer").getByRole("button", { name: "Send", exact: true }).boundingBox();
    await page.mouse.click(send.x + send.width / 2, send.y + send.height / 2);
    await expect(shown.locator(".ib-thread .ib-msg.person", { hasText: text })).toHaveCount(1);
    await expect(reply).toHaveValue("");
    await expect(toast).toBeVisible();
    await toast.getByRole("button", { name: "Close" }).click();
    await expect(toast).toBeHidden();
  }
});

test("the sign-in ending while a reply is being written does not cut into it: «Sign in again» waits for a pause, and takes none of it", async ({ page }) => {
  await fromSources(page);
  test.setTimeout(150_000);
  allowConsoleError(page, /status of 401/);
  await prepare(page);
  const id = await signInAs(page, "agent");
  const { v, reply } = await takenOver(page);
  const again = page.getByRole("dialog", { name: "Sign in again" });
  const gone = () => expect(page.locator("dialog.sign-in-again")).toHaveCount(0);
  let refused = 0;
  page.on("response", (r) => r.status() === 401 && r.url().includes(`/v1/admin/conversations/${v.id}`) && refused++);
  let text = "";
  const types = async (more) => {
    text += more;
    await reply.pressSequentially(more, { delay: 130 });
  };
  await types("Buongiorno, ");
  // The sign-in ends and the visitor writes, while they go on: the page reads the request again and is refused.
  const [, wrote] = await Promise.all([
    types("la carta d'identità si rinnova allo sportello anagrafe, ogni mattina dalle nove a mezzogiorno. "),
    withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${id}`).then(() => writes(page, v, "C'è qualcuno?")),
  ]);
  expect(wrote).toBe(201);
  for (let i = 0; refused < 2 && i < 20; i++) await types("Porti un documento. ");
  expect(refused).toBeGreaterThan(1);
  await expect(reply).toHaveValue(text);
  await expect(again).toHaveCount(0);
  // A pause: it asks now, and what is typed on goes nowhere, least of all into the key.
  await expect(again).toBeVisible({ timeout: 20_000 });
  await page.keyboard.type("Porti una foto");
  await expect(again.locator("input").first()).toHaveValue("");
  // Closed, the person goes on writing where they were.
  await page.keyboard.press("Escape");
  await gone();
  await expect(reply).toBeFocused();
  await page.keyboard.type("Porti una foto.");
  await expect(reply).toHaveValue(`${text}Porti una foto.`);
  // What the page sends by itself does not ask, nor what it looks up as they type.
  const sends = (method, path) => page.evaluate(([method, path]) => import("/admin/lib/ui.js").then(({ api }) => api(method, path, {}).then(() => null, (err) => err.status)), [method, path]);
  await page.waitForTimeout(1600);
  expect(await sends("POST", "/me/reads")).toBe(401);
  const lookedUp = page.waitForResponse((r) => r.url().endsWith("/v1/admin/model-connections/models") && r.status() === 401);
  await page.evaluate(async () => {
    const { api } = await import("/admin/lib/ui.js");
    const look = () => setTimeout(() => api("POST", "/model-connections/models", {}).catch(() => {}), 250);
    document.activeElement.addEventListener("input", look, { once: true });
  });
  await page.keyboard.type("!");
  await lookedUp;
  await page.waitForTimeout(500);
  await gone();
  // A question to the help, sent with Enter, does: that is what they want now. So does a save that comes after a question.
  await page.locator(".side .help-open").click();
  await page.locator("#help-q").pressSequentially("How do I pause the chat?");
  await gone();
  await page.keyboard.press("Enter");
  await expect(again).toBeVisible();
  await page.keyboard.press("Escape");
  await gone();
  await page.waitForTimeout(1600);
  expect(await sends("PATCH", "/settings")).toBe(401);
  await expect(again).toBeVisible();
});

test("a sign-in that ends while a form is filled in is said at the first pause, though nothing on the page asks the server again", async ({ page }) => {
  test.setTimeout(120_000);
  allowConsoleError(page, /status of 401/);
  await prepare(page);
  const id = await signInAs(page, "admin");
  await page.goto("/admin/#/settings");
  const budget = page.locator('section.page:not(.pending) input[name="dailyTokenBudget"]');
  await budget.fill("");
  const again = page.getByRole("dialog", { name: "Sign in again" });
  let refused = 0;
  page.on("response", (r) => r.status() === 401 && refused++);
  let text = "";
  const types = async (more) => {
    text += more;
    await budget.pressSequentially(more, { delay: 130 });
  };
  await types("12");
  // The waiting list is looked at every minute or so, and when the tab is looked at: refused while they type.
  await Promise.all([
    types("3456"),
    withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${id}`).then(() => page.evaluate(() => window.dispatchEvent(new Event("focus")))),
  ]);
  for (let i = 0; !refused && i < 40; i++) await types("7");
  expect(refused).toBeGreaterThan(0);
  await types("89012345");
  await expect(again).toHaveCount(0);
  await expect(budget).toHaveValue(text);
  await expect(again).toBeVisible({ timeout: 10_000 });
  await expect(budget).toHaveValue(text);
  // Closed, it stays closed.
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.sign-in-again")).toHaveCount(0);
  await page.waitForTimeout(4000);
  await expect(again).toHaveCount(0);
});

test("an export asked for once the sign-in has ended asks to sign in again", async ({ page }) => {
  allowConsoleError(page, /status of 401/);
  await prepare(page);
  const id = await signInAs(page, "admin");
  await page.goto("/admin/#/conversations");
  const exporter = page.getByRole("button", { name: "Export", exact: true });
  await expect(exporter).toBeVisible();
  await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${id}`);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const again = page.getByRole("dialog", { name: "Sign in again" });
  for (const format of ["CSV", "NDJSON"]) {
    await expect(again).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.sign-in-again")).toHaveCount(0);
    await exporter.click();
    await page.getByRole("menuitem", { name: new RegExp(`^${format}`) }).click();
  }
  await expect(again).toBeVisible();
  // Said once: no «Something went wrong» beside it.
  await expect(page.getByRole("dialog")).toHaveCount(1);
});

for (const [what, place, format] of [
  ["conversations as CSV", "conversations", /^CSV/],
  ["conversations as NDJSON", "conversations", /^NDJSON/],
  ["the usage figures", "overview", null],
]) {
  test(`the first request refused once the sign-in has ended is an export (${what}): one dialog, and it can be used`, async ({ page }) => {
    allowConsoleError(page, /status of 401/);
    await prepare(page);
    // The waiting count, which the console reads on its own, is not the first one refused.
    await page.route(/\/v1\/admin\/conversations\?handoff=waiting/, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
    const id = await signInAs(page, "admin");
    // Opened anew: signInAs stands on Overview, whose own «Export» stays on screen while the page asked for still reads, and
    // that read would be the first one refused. A page shows once what it reads is there.
    await page.goto("about:blank");
    await page.goto(`/admin/#/${place}`);
    const exporter = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/${place}"]`).getByRole("button", { name: "Export", exact: true }).first();
    await expect(exporter).toBeVisible();
    await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${id}`);
    await exporter.click();
    if (format) await page.getByRole("menuitem", { name: format }).click();
    const again = page.getByRole("dialog", { name: "Sign in again" });
    await expect(again).toBeVisible();
    // Nothing lies over it: its buttons take a click.
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    await again.getByRole("button", { name: "Go to the sign-in page" }).click({ timeout: 5000 });
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  });
}

test("an export still on its way when «Sign in again» opens: its refusal is not said a second time over it, another failure is, and signed in again the export is there to press", async ({ page, request, baseURL }) => {
  test.setTimeout(240_000);
  allowConsoleError(page, /status of (401|500)/);
  await clearSignInLimits();
  await prepare(page);
  await page.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "en"));
  const p = await withPassword(request, baseURL);
  await page.goto("/admin/");
  await page.locator(".login input[type=email]").first().fill(p.email);
  await passwordAndCode(page.locator(".login"), p);
  await expect(title(page)).toBeVisible();
  await page.goto("about:blank");
  await page.goto("/admin/#/conversations");
  const exporter = page.locator('section.page:not(.pending):not([aria-busy])[data-route="#/conversations"]').getByRole("button", { name: "Export", exact: true }).first();
  await expect(exporter).toBeVisible();
  const again = page.getByRole("dialog", { name: "Sign in again" });
  // Three answers held until the page has asked to sign in again, for a read of its own: the server's refusal, a failure
  // that is not one, and the file.
  let go = null;
  let answer = (route) => route.continue();
  await page.route(/\/conversations\/export/, async (route) => {
    if (go) await go.held;
    await answer(route);
  });
  const hold = () => {
    let release;
    go = { held: new Promise((r) => (release = r)), release: () => release() };
  };
  for (const [what, status] of [["refused", 401], ["failed", 500]]) {
    hold();
    if (status === 500) answer = (route) => route.fulfill({ status: 500, json: { error: { code: "internal_error", message: "no" } } });
    await exporter.click();
    await page.getByRole("menuitem", { name: /^CSV/ }).click();
    await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${p.id}`);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(again, what).toBeVisible({ timeout: 15_000 });
    await again.locator('input[autocomplete="current-password"]').fill("half");
    const said = page.waitForResponse((r) => r.url().includes("/conversations/export"));
    go.release();
    expect((await said).status(), what).toBe(status);
    if (status === 500) {
      const failed = page.getByRole("dialog", { name: "Something went wrong" });
      await expect(failed).toBeVisible();
      await failed.getByRole("button", { name: "Close" }).last().click();
      await expect(failed).toHaveCount(0);
    } else {
      // Long enough for a window to open after the answer.
      await page.waitForTimeout(500);
      await expect(page.locator("dialog[open]")).toHaveCount(1);
    }
    // What was typed there, and the place in it, are as they were.
    await expect(again.locator('input[autocomplete="current-password"]')).toHaveValue("half");
    await expect(again.locator('input[autocomplete="current-password"]')).toBeFocused();
    await passwordAndCode(again, p);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(exporter).toBeEnabled();
  }
  // Nothing was lost silently: the page is as it was, and the export is made when it is asked for again.
  go = null;
  answer = (route) => route.continue();
  expect(new URL(page.url()).hash).toBe("#/conversations");
  const file = page.waitForEvent("download");
  await exporter.click();
  await page.getByRole("menuitem", { name: /^CSV/ }).click();
  expect((await file).suggestedFilename()).toMatch(/^conversations-.*\.csv$/);
});

test("a click on a notification leaves a reply to that very request alone; with the sign-in ended, it opens its request once signed in again", async ({ page, context, request, baseURL }) => {
  test.setTimeout(150_000);
  allowConsoleError(page, /status of 401/);
  await clearSignInLimits();
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page, { push: "fake" });
  await page.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "en"));
  const p = await withPassword(request, baseURL);
  await start(page, p);
  const other = await visitor(page);
  await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_at = now(), handoff_notified_at = now() WHERE id = ${other.id}`);
  const { v, hash, shown, reply } = await takenOver(page);
  const worker = context.serviceWorkers().find((w) => w.url().endsWith("/admin/alerts/sw.js"));
  /** What the browser's worker tells the tab it chose, after a click on the notification of `conversation`. */
  const clicked = (conversation, view) =>
    worker.evaluate(async (hash) => {
      for (const tab of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) tab.postMessage({ type: "m-ai-a-open", hash });
    }, `#/inbox?tab=${view}&c=${conversation}`);

  // Opened from another list than the notification's: the reply stays, nothing is asked.
  const text = "Sto controllando";
  await reply.fill(text);
  await clicked(v.id, "mine");
  await page.waitForTimeout(1500);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe(hash);
  await expect(reply).toHaveValue(text);
  // Another request: opened, as from the list; the reply waits in its own request and is there on the way back.
  await clicked(other.id, "waiting");
  await expect(page.locator(`section.page:not(.pending):not([aria-busy])[data-route$="c=${other.id}"] .ib-thread`)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goBack();
  await expect(reply).toHaveValue(text);

  // The sign-in ends, the dialog is closed with Esc; a click on the other request's notification asks again, and opens it
  // once signed in.
  await reply.fill("");
  await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${p.id}`);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  // Out of the page, not only hidden: its close is over then.
  await expect(page.locator("dialog.sign-in-again")).toHaveCount(0);
  await clicked(other.id, "waiting");
  await expect(again).toBeVisible();
  expect(new URL(page.url()).hash).toBe(hash);
  // Another click while it asks: the dialog stays, for the request asked last.
  await clicked(v.id, "waiting");
  await clicked(other.id, "waiting");
  await expect(again).toBeVisible();
  await passwordAndCode(again, p);
  await expect(again).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`c=${other.id}$`));
  await expect(page.locator(`section.page:not(.pending)[data-route$="c=${other.id}"] .ib-thread`)).toBeVisible();
  await expect(shown).toHaveCount(0);
});

test("Sign in again closed with Esc stays closed while the person writes and the Inbox refreshes, and comes back when they send; signed in again, the reply goes once and the open request goes on live, without a reload, and so do this computer's alerts", async ({ page, context, request, baseURL }) => {
  test.setTimeout(240_000);
  allowConsoleError(page, /status of 401/);
  await clearSignInLimits();
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await prepare(page, { push: "fake" });
  await page.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "en"));
  const p = await withPassword(request, baseURL);
  await start(page, p);
  /** This person's computers, each with the sign-in it is registered with. */
  const devices = () => withTestDatabase((sql) => sql`SELECT encode(session_hash, 'hex') AS session FROM operator_push_devices WHERE user_id = ${p.id}`);
  const before = await devices();
  expect(before).toHaveLength(1);

  // A request they handle, open in the Inbox, with a reply being written.
  const { v, shown, reply } = await takenOver(page);
  const stream = (r) => r.url().endsWith(`/v1/admin/conversations/${v.id}/events`) && r.status() === 200;
  const draft = "Sto controllando, un attimo";
  await reply.fill(draft);
  await page.evaluate(() => {
    window.__sameLoad = true;
    window.__asked = 0;
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n.matches?.("dialog.sign-in-again")) window.__asked++;
    }).observe(document.body, { childList: true, subtree: true });
  });

  // The sign-in ends: the first request refused as the person comes back to the window asks to sign in again, once. After Esc
  // it does not come back by itself, through what the open request reads (every 2.5 s without its stream), whatever the
  // person clicks and types meanwhile.
  await withTestDatabase((sql) => sql`DELETE FROM console_sessions WHERE user_id = ${p.id}`);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(again).toHaveCount(0);
  // The server ends the open request's stream at its next event, as the sign-in it was opened with is over; opened again,
  // it is refused.
  const refused = page.waitForResponse((r) => r.url().endsWith(`/v1/admin/conversations/${v.id}/events`) && r.status() === 401, { timeout: 15_000 });
  expect(await writes(page, v, "C'è qualcuno?")).toBe(201);
  await refused;
  let reads = 0;
  page.on("response", (r) => r.status() === 401 && r.request().method() === "GET" && r.url().includes(`/v1/admin/conversations/${v.id}`) && reads++);
  await shown.locator(".ib-thread").click();
  await reply.click();
  await page.keyboard.press("End");
  const more = ", le rispondo subito: lo sportello è aperto domani mattina dalle nove. Porti con sé la carta d'identità, una foto e il codice fiscale; se manca qualcosa, passi comunque, la aiutiamo noi. ".repeat(2).trimEnd();
  const typing = Date.now();
  await reply.pressSequentially(more, { delay: Math.ceil(60_000 / more.length) });
  expect(Date.now() - typing).toBeGreaterThan(55_000);
  expect(reads).toBeGreaterThan(10);
  await expect(reply).toHaveValue(draft + more);
  // They stop writing, with the focus still there and then out of it: nothing asks either.
  for (const rest of [reply, shown.locator(".ib-thread")]) {
    await rest.click();
    const soFar = reads;
    await expect.poll(() => reads, { timeout: 20_000 }).toBeGreaterThan(soFar + 2);
  }
  expect(await page.evaluate(() => window.__asked)).toBe(1);
  await expect(reply).toHaveValue(draft + more);

  // They send: it asks again, ready for the password. Signed in, the page is not drawn anew, for the reply in it, and the
  // request open goes on live, with what was written meanwhile.
  await shown.locator(".ib-composer").getByRole("button", { name: "Send", exact: true }).click();
  await expect(again).toBeVisible();
  await expect(again.locator('input[autocomplete="current-password"]')).toBeFocused();
  const resumed = page.waitForResponse(stream, { timeout: 60_000 });
  await passwordAndCode(again, p);
  await expect(again).toHaveCount(0);
  await resumed;
  await expect(shown.locator(".ib-thread .ib-msg.visitor", { hasText: "C'è qualcuno?" })).toBeVisible({ timeout: 2000 });
  // The reply is still there, sent with one more click, once.
  await expect(reply).toHaveValue(draft + more);
  await shown.locator(".ib-composer").getByRole("button", { name: "Send", exact: true }).click();
  await expect(reply).toHaveValue("");
  await expect(shown.locator(".ib-thread .ib-msg", { hasText: draft })).toHaveCount(1);
  expect(await withTestDatabase((sql) => sql`SELECT content FROM messages WHERE conversation_id = ${v.id} AND content LIKE ${`${draft}%`}`)).toHaveLength(1);
  // Handed to a key first (a helpdesk's: it has no computer, so no alert leaves this test's server).
  expect((await request.post(`/v1/admin/conversations/${v.id}/assign`, { headers: { authorization: `Bearer ${seed().adminKey}` }, data: { displayName: "Giulia", force: true } })).status()).toBe(200);
  expect(await writes(page, v, "Sono ancora qui")).toBe(201);
  await expect(page.locator("main > section.page:not(.pending) .ib-thread .ib-msg.visitor", { hasText: "Sono ancora qui" })).toBeVisible({ timeout: 2000 });
  expect(await page.evaluate(() => window.__sameLoad)).toBe(true);
  // This computer's alerts went with the sign-in before, and are registered with the new one.
  await expect.poll(async () => (await devices()).length, { timeout: 10_000 }).toBe(1);
  expect((await devices())[0].session).not.toBe(before[0].session);
});

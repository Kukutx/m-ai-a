// Notifications to operators (1.0.55). Turned on per computer with a click (the browser asks only then). With the
// console in a tab in the background, the page shows «New request», or «New message in a request» for one the person
// handles, with the channel's name and nothing the person wrote: also where push is registered, so an alert never
// depends on the push service alone, and with the tag the worker's push uses, so the two make one notification. The
// worker shows a push when no console tab is in front. A test says whether it reached the computer.
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allowConsoleError, expect, fromSources, seed, signInAs, test, withTestDatabase } from "./helpers.js";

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
      const make = (key, endpoint = "https://fcm.googleapis.com/fcm/send/e2e-alerts") => ({
        endpoint,
        options: { applicationServerKey: key.buffer },
        toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: `B${"A".repeat(86)}`, auth: "A".repeat(22) } }),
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

async function siteName(page) {
  const res = await page.request.get(`/v1/admin/widgets/${seed().widgetId}`, { headers: { authorization: `Bearer ${seed().adminKey}` } });
  expect(res.status()).toBe(200);
  return (await res.json()).name;
}

/** Turns notifications on from the Inbox's bell, as a person would; leaves the dialog open. */
async function turnOn(page) {
  await page.goto("/admin/#/inbox?tab=waiting");
  const bell = page.locator("section.page:not(.pending) .ib-bell");
  await expect(bell).toHaveAttribute("aria-label", "Alerts: off for this computer");
  await bell.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Turn on notifications on this computer" }).click();
  await expect(dialog.getByText("Notifications are on for this computer.")).toBeVisible();
  await expect(bell).toHaveAttribute("aria-label", "Alerts: on for this computer");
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
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([{ title: "New request", body: site, tag: `m-ai-a-${v.id}` }]);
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
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([{ title: "New request", body: site, tag: `m-ai-a-${v.id}` }]);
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
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([{ title: "New request", body: site, tag: `m-ai-a-${v.id}` }]);
  // The same alert by push, as the server sends it.
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin: new URL(baseURL).origin,
    registrationId,
    data: JSON.stringify({ v: 1, kind: "request", title: "New request", body: site, conversationId: v.id, view: "waiting" }),
  });
  await page.waitForTimeout(1500);
  expect(await notifications(page)).toEqual([{ title: "New request", body: site, tag: `m-ai-a-${v.id}` }]);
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
  await expect(page.locator("section.page:not(.pending) .ib-bell")).toHaveAttribute("aria-label", "Alerts: off for this computer");
  await expect(page.locator("section.page:not(.pending) .ib-alerts-offer")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("m-ai-a-admin-inbox-alerts")))).toEqual({ sound: true });
  // On with the person's own click; the browser's permission, given before, is not asked again.
  await turnOn(page);
  await page.reload();
  await expect(page.locator("section.page:not(.pending) .ib-bell")).toHaveAttribute("aria-label", "Alerts: on for this computer");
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
  await page.getByRole("dialog").getByRole("button", { name: "Turn on notifications on this computer" }).click();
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
  const renewed = "https://fcm.googleapis.com/fcm/send/e2e-alerts-renewed";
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
  await expect(dialog.getByRole("status")).toHaveText(/^The test did not reach this computer: the server could not hand it to the browser's notification service/);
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
  await expect.poll(() => notifications(page), { timeout: 10_000 }).toEqual([{ title: "New message in a request", body: site, tag: `m-ai-a-${v.id}` }]);
  expect(JSON.stringify(await notifications(page))).not.toContain(SECRET);

  // In front, the Inbox itself says it: no notification.
  await clearNotifications(page);
  await page.evaluate(() => window.__background(false));
  expect(await writes(page, v, "Ancora una domanda")).toBe(201);
  await page.waitForTimeout(2500);
  expect(await notifications(page)).toEqual([]);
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

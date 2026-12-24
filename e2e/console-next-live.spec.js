// The new console keeps up by itself (React, preview at /console/, e2e/preview.js): a conversation, a message in the one
// being read, a request and its state, an answer that is finished show without a reload, and nobody loses their place, the
// focus, a filter or an open window for it. The tabs of a person share one stream, a classic one's too; a tab nobody sees
// asks for nothing, and what was a person's ends with them.
import { randomUUID } from "node:crypto";
import { allowConsoleError, clearSignInLimits, expect, seed, test, title, withTestDatabase } from "./helpers.js";
import { preview } from "./preview.js";

test.use({ viewport: { width: 1440, height: 800 } });

const PW = "a quiet bookshelf in the corner";
/** A change told by the stream: it waits up to 3 s for an event whose number is missing (inbox/eventCursor.ts), then the page's own moment. */
const SOON = 7_000;
/** What the stream does not tell, while somebody writes: the check of an open conversation, or of a list. */
const CHECKED = 34_000;

const made = [];
test.beforeEach(async () => {
  test.setTimeout(120_000);
  await clearSignInLimits(preview.database);
});
test.afterEach(async ({ context }) => {
  // Away first: a page still open would read a conversation that is gone by then.
  for (const p of context.pages()) await p.close();
  await db(async (sql) => {
    if (made.length) await sql`DELETE FROM conversations WHERE id IN ${sql(made)}`;
    made.length = 0;
    await sql`DELETE FROM rate_limits`;
  });
});

const db = (fn) => withTestDatabase(fn, preview.database);
const admin = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed(preview.state).adminKey}` }, ...(data ? { data } : {}) });
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

/**
 * Signed in in the browser (its cookie), so that every tab opened next is theirs: a new person of the team with this role,
 * whose id it returns; "owner" with the seed's admin key, as an owner with a password needs a second factor.
 */
async function signedIn(context, request, baseURL, role = "agent") {
  const enter = async () => {
    if (role === "owner") return [null, seed(preview.state).adminKey];
    const email = `live-${randomUUID()}@example.com`;
    const { id } = await admin(request, "POST", "/users", { email, name: "Ada Example", role });
    const link = await admin(request, "POST", `/users/${id}/password-link`, { purpose: "invite", send: false });
    const token = new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token");
    expect((await request.post("/auth/password-link", { headers: { origin: baseURL }, data: { token, password: PW } })).status()).toBe(200);
    const entered = await context.request.post("/auth/password", { headers: { origin: baseURL }, data: { email, password: PW } });
    expect(entered.status(), await entered.text()).toBe(200);
    return [id, (await entered.json()).token];
  };
  const [id, credential] = await enter();
  const moved = await context.request.post("/auth/console-session/handover", {
    headers: { authorization: `Bearer ${credential}`, origin: baseURL, "x-m-ai-a-console": "1", "content-type": "application/json" },
    data: {},
  });
  expect(moved.status(), await moved.text()).toBe(200);
  await context.addInitScript(() => {
    if (window.origin === "null") return;
    localStorage.setItem("m-ai-a-console-lang", "en");
    localStorage.setItem("m-ai-a-admin-lang", "en");
    // Lets a test put the tab in the background: Playwright keeps every tab in view.
    let hidden = false;
    window.__hide = (v) => ((hidden = v), document.dispatchEvent(new Event("visibilitychange")));
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    Object.defineProperty(Document.prototype, "hidden", { configurable: true, get: () => hidden });
  });
  return id;
}

/** A visitor of the test site with a conversation: `asks()` for a person, `writes(text)` to the person who answers. */
async function visitor(request, baseURL, name) {
  const post = async (path, data, token) => {
    const res = await request.post(path, { data, headers: { origin: baseURL, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  const { token } = await post("/v1/sessions", { widgetId: seed(preview.state).widgetId, anonymousId: `e2e-next-live-${randomUUID()}` });
  const { id } = await post("/v1/conversations", {}, token);
  made.push(id);
  await db((sql) => sql`UPDATE conversations SET title = ${name} WHERE id = ${id}`);
  return { id, asks: () => post(`/v1/conversations/${id}/handoff`, { reason: "I would like to talk to a person" }, token), writes: (content) => post(`/v1/conversations/${id}/messages`, { content }, token) };
}
/** Conversations already there, one a minute (`apart`, in seconds), the last one `ago` minutes ago; written to the database, which tells no one. */
async function already(n, { name = "Listed", ago = 1, apart = 60, messages = 0 } = {}) {
  const ids = [];
  await db(async (sql) => {
    const [w] = await sql`SELECT id, tenant_id, assistant_id FROM widgets WHERE id = ${seed(preview.state).widgetId}`;
    for (let i = 0; i < n; i++) {
      const id = `conv_${randomUUID().replaceAll("-", "").slice(0, 26).toUpperCase()}`;
      const at = new Date(Date.now() - ago * 60_000 - (n - 1 - i) * apart * 1_000);
      await sql`INSERT INTO conversations ${sql({ id, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: w.id, subject_id: `anon:${id}`, subject_kind: "anonymous", title: `${name} ${i + 1}`, created_at: at, updated_at: at })}`;
      made.push(id);
      ids.push(id);
      for (let k = 0; k < messages; k++) await says(sql, id, k % 2 ? "assistant" : "user", `Message ${k + 1} of the conversation, with a few words to read.`, new Date(at.getTime() - (messages - k) * 1000));
    }
  });
  return ids;
}
async function says(sql, conversation, role, content, at = new Date(), more = {}) {
  const id = `msg_${randomUUID().replaceAll("-", "").slice(0, 26).toUpperCase()}`;
  const [c] = await sql`SELECT tenant_id FROM conversations WHERE id = ${conversation}`;
  await sql`INSERT INTO messages ${sql({ id, tenant_id: c.tenant_id, conversation_id: conversation, role, content, status: "complete", created_at: at, ...more })}`;
  return id;
}

/** What this tab asks the server for, by kind. */
function requests(page) {
  const seen = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith("/v1/") || pathname === "/readyz") seen.push({ at: Date.now(), path: pathname.replace("/v1/admin/", "").replace(/conv_\w+/, "{id}") });
  });
  const since = (at) => seen.filter((x) => x.at >= at).map((x) => x.path);
  return { since, count: (path, at = 0) => since(at).filter((x) => x === path).length };
}

const rows = (page) => page.locator("#main tbody tr");
const row = (page, text) => rows(page).filter({ hasText: text });
/** The button that says how many new ones wait. */
const news = (page) => page.getByRole("button", { name: /^\d+\+? new conversations?$/ });

/** What `match` asks for gets this in the place of its answer (a proxy's word, a server that starts), until what it returns is called. */
async function inFront(page, match, answer) {
  allowConsoleError(page, /status of (403|503) .*\/v1\/admin\//);
  let there = true;
  await page.route(match, (route) => (there ? route.fulfill(answer) : route.fallback()));
  return () => void (there = false);
}
const BUSY = { status: 503, contentType: "text/html", body: "<h1>One moment</h1>" };
const lookedAt = (page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

/** Conversations open, its stream followed and what it showed read again since; the mouse away from the list. */
async function open(page, path = "conversations", { followed = true } = {}) {
  const stream = followed && page.waitForResponse((r) => r.url().endsWith("/conversations/events") && r.status() === 200);
  await page.goto(`/console/${path}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (path.startsWith("conversations")) await expect(rows(page).first()).toBeVisible();
  await stream;
  await page.mouse.move(2, 2);
  await page.waitForTimeout(2_500);
}

test("a new request comes in at the top, and its state changes in its row, without a reload", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(8);
  await open(page);
  await page.evaluate(() => (window.__same = true));
  const v = await visitor(request, baseURL, "Opening hours of the library");
  await v.asks();
  await expect(rows(page).first()).toContainText("Opening hours of the library", { timeout: SOON });
  await expect(rows(page).first()).toContainText("Handoff requested");
  await admin(request, "POST", `/conversations/${v.id}/assign`, { displayName: "Maria" });
  await expect(rows(page).first()).toContainText("Handled by Maria", { timeout: SOON });
  await expect(news(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__same)).toBe(true);
});

test("a conversation with the assistant alone, which no event tells of, is there within half a minute, and at once when the tab is looked at", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(8);
  await open(page);
  await already(1, { name: "Alone with the assistant", ago: 0 });
  await expect(rows(page).first()).toContainText("Alone with the assistant", { timeout: CHECKED });
  await page.waitForTimeout(2_200);
  await already(1, { name: "Looked at", ago: 0 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(rows(page).first()).toContainText("Looked at", { timeout: 3_000 });
});

test("the list scrolled down: the row being read does not move, a button says what came and brings it in", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  // Close together: what other tests of this run left in the last half hour stays under them, not between them.
  const ids = await already(40, { apart: 1 });
  await open(page);
  await row(page, /Listed 15(?!\d)/).scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 60));
  await page.waitForTimeout(300);
  const place = () =>
    page.evaluate(() => [Math.round(scrollY), ...[...document.querySelectorAll("#main tbody tr")].filter((r) => { const b = r.getBoundingClientRect(); return b.top > 0 && b.bottom < innerHeight; }).map((r) => `${r.querySelector("button").textContent} ${Math.round(r.getBoundingClientRect().top)}`)]);
  const before = await place();
  expect(before.length).toBeGreaterThan(5);
  // One above the line gets a second line in its row, and one is new.
  await db((sql) => sql`UPDATE conversations SET title = ${"Listed 39, whose title is much longer now, and goes on for as long as it takes to need more than a line of the list even on a wide screen, as a visitor's first question does"} WHERE id = ${ids[38]}`);
  const v = await visitor(request, baseURL, "Came while I read");
  await v.asks();
  await expect(news(page)).toHaveText("1 new conversation", { timeout: SOON });
  await expect(news(page)).toBeInViewport({ ratio: 1 });
  await expect(row(page, "whose title is much longer now")).toHaveCount(1);
  await page.waitForTimeout(500);
  const after = await place();
  expect(after.slice(1)).toEqual(before.slice(1));
  await news(page).click();
  await expect(rows(page).first()).toContainText("Came while I read");
  await expect(rows(page).first()).toBeInViewport();
  await expect(rows(page).first().getByRole("button").first()).toBeFocused();
  await expect(news(page)).toHaveCount(0);
});

test("rows stay under a resting pointer and around the focus, with what changed in them; then they take their places", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(8);
  const v = await visitor(request, baseURL, "The one that asks");
  await db((sql) => sql`UPDATE conversations SET updated_at = now() - interval '5 minutes' WHERE id = ${v.id}`);
  await open(page);
  const titles = async () => (await rows(page).locator("td:first-child button").allTextContents()).slice(0, 8);
  const before = await titles();
  const mine = row(page, "The one that asks").getByRole("button", { name: "The one that asks" }).first();
  await mine.focus();
  await db((sql) => sql`UPDATE conversations SET updated_at = now() WHERE id = ${v.id}`);
  await v.asks();
  await expect(row(page, "The one that asks")).toContainText("Handoff requested", { timeout: SOON });
  await expect(mine).toBeFocused();
  await page.waitForTimeout(1_500);
  expect(await titles()).toEqual(before);
  await page.evaluate(() => document.activeElement.blur());
  await expect(rows(page).first()).toContainText("The one that asks", { timeout: 3_000 });
  // The pointer.
  const second = await rows(page).nth(3).boundingBox();
  await page.mouse.move(second.x + 200, second.y + second.height / 2);
  const under = await rows(page).nth(3).textContent();
  const other = await visitor(request, baseURL, "Another one");
  await other.asks();
  await expect(news(page)).toBeVisible({ timeout: SOON });
  await page.waitForTimeout(1_000);
  expect(await rows(page).nth(3).textContent()).toBe(under);
  await page.mouse.move(2, 2);
  await expect(rows(page).first()).toContainText("Another one", { timeout: 3_000 });
});

test("a search stays: what it leaves out does not come in, what it finds does; the words and the focus are left alone", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  const word = `tag${randomUUID().slice(0, 8)}`;
  await already(3, { name: word });
  const asked = requests(page);
  await open(page, `conversations?q=${word}`);
  const search = page.getByRole("searchbox");
  await search.focus();
  await expect(rows(page)).toHaveCount(3);
  const at = Date.now();
  await (await visitor(request, baseURL, "Something else")).asks();
  await expect.poll(() => asked.count("conversations", at), { timeout: SOON }).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(rows(page)).toHaveCount(3);
  await (await visitor(request, baseURL, `${word} asked now`)).asks();
  await expect(rows(page).first()).toContainText("asked now", { timeout: SOON });
  await expect(rows(page)).toHaveCount(4);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue(word);
});

test("rows loaded with «Load more» stay, none is missing and none is twice", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  const word = `long${randomUUID().slice(0, 8)}`;
  await already(110, { name: word });
  await open(page, `conversations?q=${word}`);
  const more = page.getByRole("button", { name: "Load more" });
  await more.click();
  await expect(rows(page)).toHaveCount(100);
  await page.evaluate(() => (scrollTo(0, 0), document.activeElement.blur()));
  await page.mouse.move(2, 2);
  await (await visitor(request, baseURL, `${word} came in`)).asks();
  await expect(rows(page).first()).toContainText("came in", { timeout: SOON });
  await expect(rows(page)).toHaveCount(101);
  await more.click();
  await expect(rows(page)).toHaveCount(111);
  await expect(more).toHaveCount(0);
  const all = await rows(page).locator("td:first-child button").allTextContents();
  expect(new Set(all).size).toBe(111);
});

test("the conversation being read: a message, the request's state and a finished answer come in; the line read and the focus stay", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(3);
  const v = await visitor(request, baseURL, "A long conversation");
  await db(async (sql) => {
    for (let k = 0; k < 30; k++) await says(sql, v.id, k % 2 ? "assistant" : "user", `Message ${k + 1}, with a few words to read.`, new Date(Date.now() - (40 - k) * 60_000));
  });
  await v.asks();
  await admin(request, "POST", `/conversations/${v.id}/assign`, { displayName: "Maria" });
  const asked = requests(page);
  await open(page);
  await row(page, "A long conversation").getByRole("button").first().click();
  const window_ = page.getByRole("dialog");
  await expect(window_.getByText("Message 30,")).toBeVisible();
  const opened = Date.now();
  const close = window_.getByRole("button", { name: "Close" });
  await close.focus();
  // Scrolled up: the line being read stays.
  await window_.evaluate((d) => (d.scrollTop = 600));
  await page.waitForTimeout(800);
  const lines = () => window_.evaluate((d) => [...d.querySelectorAll("ol > li")].filter((l) => { const b = l.getBoundingClientRect(); return b.top > 150 && b.bottom < innerHeight - 40; }).map((l) => `${/Message \d+/.exec(l.textContent)} ${Math.round(l.getBoundingClientRect().top)}`));
  const before = await lines();
  expect(before.length).toBeGreaterThan(2);
  await v.writes("Are you still there?");
  await expect(window_.getByText("Are you still there?")).toBeAttached({ timeout: SOON });
  await page.waitForTimeout(400);
  expect(await lines()).toEqual(before);
  await expect(close).toBeFocused();
  // Its request, closed by a colleague, in the header.
  await expect(window_).toContainText("handled by Maria");
  await admin(request, "POST", `/conversations/${v.id}/release`, { resolve: true });
  await expect(window_).toContainText("Resolved", { timeout: SOON });
  expect(await lines()).toEqual(before);
  // An answer the stream does not tell of: written, then finished.
  const id = await db((sql) => says(sql, v.id, "assistant", "We open at", new Date(), { status: "streaming" }));
  await expect(window_.locator("li").last()).toContainText("in progress", { timeout: 9_000 });
  await db((sql) => sql`UPDATE messages SET content = 'We open at nine.', status = 'complete' WHERE id = ${id}`);
  await expect(window_.locator("li").last()).toContainText("We open at nine.", { timeout: 9_000 });
  await expect(window_.locator("li").last()).not.toContainText("in progress");
  expect(await lines()).toEqual(before);
  // At the end, one is taken along to what comes.
  await window_.evaluate((d) => (d.scrollTop = d.scrollHeight));
  await db((sql) => says(sql, v.id, "user", "Thank you, see you tomorrow."));
  await expect(window_.getByText("Thank you, see you tomorrow.")).toBeInViewport({ ratio: 1, timeout: 9_000 });
  // So with a colleague's note, which the stream does not tell of either.
  await admin(request, "POST", `/conversations/${v.id}/notes`, { content: "They call back on Monday.", mentionIds: [] });
  await expect(window_.getByText("They call back on Monday.")).toBeInViewport({ ratio: 1, timeout: 9_000 });
  // The list under it is not read meanwhile, however long the window is open; it is, once, when it closes.
  expect(Date.now() - opened).toBeGreaterThan(8_000);
  expect(asked.count("conversations", opened)).toBe(0);
  const at = Date.now();
  await close.click();
  await expect.poll(() => asked.count("conversations", at), { timeout: 3_000 }).toBe(1);
});

test("a short conversation grows at its foot: what is in it stays where it is", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(1, { name: "A short one", ago: 0, messages: 2 });
  await open(page);
  await row(page, "A short one").getByRole("button").first().click();
  const window_ = page.getByRole("dialog");
  await expect(window_.getByText("Message 2 of")).toBeVisible();
  await page.waitForTimeout(600);
  const top = async () => (await window_.getByText("Message 1 of").boundingBox()).y;
  const before = await top();
  await db((sql) => says(sql, made.at(-1), "user", "One more thing."));
  await expect(window_.getByText("One more thing.")).toBeVisible({ timeout: 9_000 });
  await page.waitForTimeout(300);
  // The middle of the screen may be at half a pixel.
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(0.5);
});

test("a window that asks before a conversation is deleted is left alone, and the list under it", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL, "owner");
  await already(6);
  await open(page);
  await row(page, "Listed 3").getByRole("button", { name: /^More actions/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const window_ = page.getByRole("dialog");
  await window_.evaluate((d) => (d.__same = true));
  const first = await rows(page).first().textContent();
  await (await visitor(request, baseURL, "Came meanwhile")).asks();
  await page.waitForTimeout(SOON);
  expect(await window_.evaluate((d) => d.__same)).toBe(true);
  expect(await rows(page).first().textContent()).toBe(first);
  await window_.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => document.activeElement.blur());
  await page.mouse.move(2, 2);
  await expect(rows(page).first()).toContainText("Came meanwhile", { timeout: 3_000 });
});

test("two tabs, one stream: both follow at once; the one that holds it closes, and the other goes on", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(6);
  const asked = requests(page);
  await open(page);
  const other = await context.newPage();
  const askedThere = requests(other);
  await open(other, "conversations", { followed: false });
  await (await visitor(request, baseURL, "Seen in both")).asks();
  for (const p of [page, other]) await expect(rows(p).first()).toContainText("Seen in both", { timeout: SOON });
  expect([asked.count("conversations/events"), askedThere.count("conversations/events")]).toEqual([1, 0]);
  await page.close();
  await expect.poll(() => askedThere.count("conversations/events")).toBe(1);
  await other.waitForTimeout(2_500);
  await (await visitor(request, baseURL, "After the other closed")).asks();
  await expect(rows(other).first()).toContainText("After the other closed", { timeout: SOON });
});

test("a tab of the classic console and one of this share the stream, whichever holds it", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(6);
  const classic = await context.newPage();
  const askedThere = requests(classic);
  await classic.goto("/admin/#/inbox?tab=waiting");
  await expect(title(classic)).toBeVisible();
  await expect.poll(() => askedThere.count("conversations/events")).toBe(1);
  const asked = requests(page);
  await open(page, "conversations", { followed: false });
  const first = await visitor(request, baseURL, "Told by the classic one");
  await first.asks();
  await expect(rows(page).first()).toContainText("Told by the classic one", { timeout: SOON });
  await expect(classic.locator(`.ib-item[data-id="${first.id}"]`)).toBeVisible({ timeout: SOON });
  expect(asked.count("conversations/events")).toBe(0);
  // This one takes it over, and the classic one, opened again, hears of it here.
  await classic.goto("about:blank");
  await expect.poll(() => asked.count("conversations/events")).toBe(1);
  const before = askedThere.count("conversations/events");
  await classic.goto("/admin/#/inbox?tab=waiting");
  await expect(title(classic)).toBeVisible();
  await classic.waitForTimeout(2_500);
  const second = await visitor(request, baseURL, "Told by the new one");
  await second.asks();
  await expect(classic.locator(`.ib-item[data-id="${second.id}"]`)).toBeVisible({ timeout: SOON });
  await expect(rows(page).first()).toContainText("Told by the new one", { timeout: SOON });
  expect(askedThere.count("conversations/events")).toBe(before);
});

test("a tab nobody sees asks for nothing and lets the stream go; seen again, it reads once", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(6);
  const asked = requests(page);
  await open(page);
  await page.evaluate(() => window.__hide(true));
  await page.waitForTimeout(500);
  let at = Date.now();
  await (await visitor(request, baseURL, "Came while hidden")).asks();
  await page.waitForTimeout(40_000);
  expect(asked.since(at)).toEqual([]);
  await expect(row(page, "Came while hidden")).toHaveCount(0);
  at = Date.now();
  await page.evaluate(() => window.__hide(false));
  await expect(rows(page).first()).toContainText("Came while hidden", { timeout: SOON });
  await page.waitForTimeout(4_000);
  expect(asked.count("conversations", at)).toBe(1);
  expect(asked.count("conversations/events", at)).toBe(1);
});

test("signed out in another tab: the stream ends, nothing more is asked and nothing arrives", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(6);
  const asked = requests(page);
  await open(page);
  let over = false;
  page.on("requestfailed", (r) => (over ||= r.url().endsWith("/conversations/events")));
  const other = await context.newPage();
  await other.goto("/console/overview");
  await other.getByRole("button", { name: /Ada Example/ }).click();
  await other.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: /Sign in/ })).toBeVisible({ timeout: 10_000 });
  // At once, not only when no page has listened for a while.
  await page.waitForTimeout(500);
  expect(over).toBe(true);
  const at = Date.now();
  await (await visitor(request, baseURL, "After they left")).asks();
  await page.waitForTimeout(SOON);
  expect(asked.since(at).filter((p) => p.startsWith("conversations"))).toEqual([]);
  await expect(page.getByText("After they left")).toHaveCount(0);
});

test("another role ends the sign-in: the page asks for it by itself, and nothing more comes", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /status of 401 .*\/v1\/admin\//);
  const id = await signedIn(context, request, baseURL);
  await already(6);
  const asked = requests(page);
  await open(page);
  await admin(request, "PATCH", `/users/${id}`, { role: "viewer" });
  // The stream looks at who follows it at its next word, within 15 s.
  await expect(page.getByRole("dialog", { name: "Sign in again" })).toBeVisible({ timeout: 30_000 });
  const at = Date.now();
  await (await visitor(request, baseURL, "After their role changed")).asks();
  await page.waitForTimeout(SOON);
  expect(asked.since(at).filter((p) => p.startsWith("conversations"))).toEqual([]);
  await expect(page.locator("#main").getByText("After their role changed")).toHaveCount(0);
});

test("other sites: what the person may no longer see goes from the page by itself", async ({ page, context, request, baseURL }) => {
  const id = await signedIn(context, request, baseURL, "analyst");
  const { assistantId } = (await admin(request, "GET", "/widgets")).find((w) => w.id === seed(preview.state).widgetId);
  const site = (await admin(request, "POST", "/widgets", { assistantId, name: "The other site" })).widget.id;
  try {
    const [there] = await already(1, { name: "On the other site" });
    await db((sql) => sql`UPDATE conversations SET widget_id = ${site} WHERE id = ${there}`);
    await already(6, { ago: 5 });
    await open(page);
    await expect(row(page, "Listed 6")).toHaveCount(1);
    await admin(request, "PATCH", `/users/${id}`, { widgetScope: [site] });
    await expect(row(page, "Listed 6")).toHaveCount(0, { timeout: 30_000 });
    await expect(row(page, "On the other site")).toHaveCount(1);
    // So do the other pages know, without a reload.
    await page.getByRole("navigation").getByRole("link", { name: "Insights" }).click();
    await expect(page.getByText("The topics of the questions cover every site")).toBeVisible();
  } finally {
    await db((sql) => sql`DELETE FROM conversations WHERE widget_id = ${site}`);
    await admin(request, "DELETE", `/widgets/${site}`);
  }
});

test("Overview says at once that somebody waits, and what is read further down stays", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL, "editor");
  await open(page, "overview");
  const waits = page.getByText(/(1 visitor is|\d+ visitors are) waiting for a person\./).first();
  const before = await waits.textContent({ timeout: 500 }).catch(() => "nobody");
  await page.evaluate(() => scrollTo(0, 400));
  await page.waitForTimeout(8_000);
  const place = () => page.evaluate(() => { const c = [...document.querySelectorAll('#main [data-slot="card"]')].find((x) => x.getBoundingClientRect().bottom > 100); return [c.textContent.slice(0, 20), Math.round(c.getBoundingClientRect().top)]; });
  const at = await place();
  await (await visitor(request, baseURL, "Somebody waits")).asks();
  await expect.poll(() => waits.textContent({ timeout: 500 }).catch(() => "nobody"), { timeout: 15_000 }).not.toBe(before);
  await page.waitForTimeout(300);
  expect(await place()).toEqual(at);
});

test("at rest, five tabs ask for no more than the classic page does", async ({ page, context, request, baseURL }) => {
  test.setTimeout(200_000);
  await signedIn(context, request, baseURL);
  await already(6);
  await open(page);
  const tabs = [page];
  // One is seen, as in a browser's window; the others are behind it.
  for (let i = 0; i < 4; i++) {
    const p = await context.newPage();
    await open(p, "conversations", { followed: false });
    await p.evaluate(() => window.__hide(true));
    tabs.push(p);
  }
  const asked = tabs.map(requests);
  const at = Date.now();
  await page.waitForTimeout(95_000);
  const all = asked.flatMap((a) => a.since(at));
  console.log(`requests in 95 s, five tabs: ${all.length} ${JSON.stringify(all)}`);
  expect(all.length).toBeLessThanOrEqual(8);
});

test("the network is back before the server: the list, whose reading failed, goes on by itself", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /ERR_INTERNET_DISCONNECTED/);
  await signedIn(context, request, baseURL);
  await already(6);
  await open(page);
  const back = await inFront(page, /\/v1\/admin\/conversations\?/, BUSY);
  await context.setOffline(true);
  await page.waitForTimeout(1_500);
  await context.setOffline(false);
  // Longer than the query's own tries.
  await page.waitForTimeout(6_000);
  back();
  await (await visitor(request, baseURL, "Came after the network")).asks();
  await expect(rows(page).first()).toContainText("Came after the network", { timeout: 40_000 });
});

test("«Load more» refused: the list goes on by itself, and the page more is there when asked again", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  const word = `fail${randomUUID().slice(0, 8)}`;
  await already(70, { name: word });
  await open(page, `conversations?q=${word}`);
  const back = await inFront(page, (url) => url.pathname === "/v1/admin/conversations" && url.searchParams.has("cursor"), BUSY);
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.locator("#main").getByRole("alert")).toBeVisible({ timeout: 15_000 });
  back();
  await page.evaluate(() => (scrollTo(0, 0), document.activeElement.blur()));
  await page.mouse.move(2, 2);
  await (await visitor(request, baseURL, `${word} came in`)).asks();
  await expect(rows(page).first()).toContainText("came in", { timeout: 30_000 });
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(rows(page)).toHaveCount(71);
});

test("the network is back before the server: the words being written in «Save as verified answer» are still there", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /ERR_INTERNET_DISCONNECTED/);
  await signedIn(context, request, baseURL, "editor");
  const [id] = await already(1, { name: "To correct" });
  // A reply with the answer it came from: «Correct this answer» stands on it.
  await db(async (sql) => {
    await says(sql, id, "user", "When is the desk open?", new Date(Date.now() - 2_000));
    await says(sql, id, "assistant", "From nine.", new Date(Date.now() - 1_000), { run_id: `run_${randomUUID()}` });
  });
  await open(page);
  await rows(page).filter({ hasText: "To correct" }).getByRole("button").first().click();
  await page.getByRole("button", { name: /^Correct this answer/ }).click();
  const writing = page.getByRole("dialog", { name: "Save as verified answer" });
  const words = "From nine to one, Monday to Friday.";
  await writing.getByRole("textbox", { name: "Answer" }).fill(words);
  await inFront(page, (url) => url.pathname === "/v1/admin/sources", BUSY);
  const asked = requests(page);
  const at = Date.now();
  await context.setOffline(true);
  await page.waitForTimeout(1_500);
  await context.setOffline(false);
  // The query's own tries, all refused.
  await expect.poll(() => asked.count("sources", at), { timeout: 20_000 }).toBe(3);
  await page.waitForTimeout(1_000);
  await expect(writing.getByText("The knowledge sources could not be loaded")).toHaveCount(0);
  await expect(writing.getByRole("textbox", { name: "Answer" })).toHaveValue(words);
  await expect(writing.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

test("a reading the server itself refuses takes away what was on the screen, and a later failure does not bring it back", async ({ page, context, request, baseURL }) => {
  allowConsoleError(page, /ERR_INTERNET_DISCONNECTED/);
  await signedIn(context, request, baseURL, "editor");
  await page.goto("/console/widgets");
  const shown = page.locator("#main").getByText("Signed-in visitors only").or(page.locator("#main").getByText("Every visitor")).filter({ visible: true }).first();
  await expect(shown).toBeVisible({ timeout: 15_000 });
  const again = async () => {
    await context.setOffline(true);
    await page.waitForTimeout(1_500);
    await context.setOffline(false);
  };
  const refused = await inFront(page, (url) => url.pathname === "/v1/admin/widgets", { status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "forbidden", message: "not yours" } }) });
  await again();
  await expect(page.getByText("The widgets could not be loaded")).toBeVisible({ timeout: 20_000 });
  refused();
  await inFront(page, (url) => url.pathname === "/v1/admin/widgets", BUSY);
  const asked = requests(page);
  const at = Date.now();
  await again();
  await expect.poll(() => asked.count("widgets", at), { timeout: 20_000 }).toBe(3);
  await page.waitForTimeout(1_000);
  await expect(shown).toHaveCount(0);
});

test("a list and a conversation that could not be read as they opened, a firewall's page in their place, are there by themselves", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  await already(3, { name: "Behind the firewall", messages: 2 });
  const refusal = { status: 403, contentType: "text/html", body: "<h1>Blocked</h1>" };
  const back = await inFront(page, /\/v1\/admin\/conversations\?/, refusal);
  await page.goto("/console/conversations");
  await expect(page.getByText("The conversations could not be loaded")).toBeVisible({ timeout: 15_000 });
  back();
  await expect(rows(page).first()).toContainText("Behind the firewall", { timeout: 30_000 });
  const then = await inFront(page, /\/conversations\/conv_\w+\/messages/, refusal);
  await rows(page).first().getByRole("button").first().click();
  const window_ = page.getByRole("dialog");
  await expect(window_.getByText("The conversation could not be loaded")).toBeVisible({ timeout: 15_000 });
  then();
  await expect(window_.getByText("Message 2 of")).toBeVisible({ timeout: 40_000 });
});

test("Overview and its health report, refused as the page opens, are there by themselves; a page in the place of a reading changes nothing", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL, "editor");
  const back = await inFront(page, /\/v1\/admin\/(overview|capacity)\?/, BUSY);
  await page.goto("/console/overview");
  await expect(page.getByText("The overview could not be loaded")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("The health report could not be loaded.")).toBeVisible({ timeout: 15_000 });
  back();
  await expect(page.getByText("Conversations per day").first()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("The health report could not be loaded.")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "Health and forecast" })).toBeVisible();
  const cards = await page.locator('#main [data-slot="card"]').count();
  const asked = requests(page);
  const gone = await inFront(page, /\/v1\/admin\/overview\?/, { status: 200, contentType: "text/html", body: "<h1>One moment</h1>" });
  await page.waitForTimeout(2_100);
  await lookedAt(page);
  await expect.poll(() => asked.count("overview"), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  await expect(page.locator('#main [data-slot="card"]')).toHaveCount(cards);
  gone();
  const at = Date.now();
  await expect.poll(() => asked.count("overview", at), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(page.locator('#main [data-slot="card"]')).toHaveCount(cards);
});

test("Overview draws nothing while something is pressed: the click opens what it was meant for", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL, "editor");
  let later = false;
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const slow = later;
    json.attention.waitingHandoffs = slow ? 3 : 0;
    if (slow) await new Promise((go) => setTimeout(go, 600));
    await route.fulfill({ response: res, json });
  });
  await page.goto("/console/overview");
  await expect(page.getByText("Conversations per day").first()).toBeVisible();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(3_500);
  const link = page.locator('#main [data-slot="card"] a').first();
  later = true;
  const sent = page.waitForRequest(/\/v1\/admin\/overview\?/);
  await lookedAt(page);
  await sent;
  const before = await link.boundingBox();
  await page.mouse.move(before.x + 5, before.y + 5);
  await page.mouse.down();
  await page.waitForTimeout(900);
  expect((await link.boundingBox()).y).toBe(before.y);
  // The hand goes away without a click: now it is drawn.
  await page.mouse.move(2, 2);
  await page.mouse.up();
  await expect(page.getByText("3 visitors are waiting for a person.").first()).toBeVisible({ timeout: 4_000 });
  expect((await link.boundingBox()).y).toBeGreaterThan(before.y);
});

test("«1 new conversation» pressed while more are loading brings it in once they are there", async ({ page, context, request, baseURL }) => {
  await signedIn(context, request, baseURL);
  const word = `wish${randomUUID().slice(0, 8)}`;
  await already(110, { name: word });
  await open(page, `conversations?q=${word}`);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await (await visitor(request, baseURL, `${word} came in`)).asks();
  await expect(news(page)).toBeVisible({ timeout: SOON });
  await page.route((url) => url.searchParams.has("cursor"), async (route) => (await new Promise((go) => setTimeout(go, 2_000)), route.continue()));
  await page.getByRole("button", { name: "Load more" }).click();
  await news(page).click();
  await expect(rows(page).first()).toBeInViewport({ timeout: 6_000 });
  await expect(rows(page).first()).toContainText("came in");
  await expect(rows(page).first().getByRole("button").first()).toBeFocused();
  await expect(rows(page)).toHaveCount(101);
  await expect(news(page)).toHaveCount(0);
});

test("other sites, in every tab: the rows of «Load more», another search's and an open conversation go; what is still theirs does not blink", async ({ page, context, request, baseURL }) => {
  const id = await signedIn(context, request, baseURL, "analyst");
  const { assistantId } = (await admin(request, "GET", "/widgets")).find((w) => w.id === seed(preview.state).widgetId);
  const site = (await admin(request, "POST", "/widgets", { assistantId, name: "The site they keep" })).widget.id;
  try {
    const word = `w${randomUUID().slice(0, 8)}`;
    const kept = await already(60, { name: `${word} kept` });
    await db((sql) => sql`UPDATE conversations SET widget_id = ${site} WHERE id IN ${sql(kept)}`);
    await already(60, { name: `${word} lost`, ago: 100, messages: 1 });
    // The first tab follows for all: a search of before, then a longer list.
    await open(page, `conversations?q=${word}%20lost`);
    const search = page.getByRole("searchbox");
    await search.fill(word);
    await expect(row(page, `${word} kept`)).toHaveCount(50);
    const more = async (p) => {
      await p.getByRole("button", { name: "Load more" }).click();
      await expect(rows(p)).toHaveCount(100);
      await p.evaluate(() => (scrollTo(0, 0), document.activeElement.blur()));
      await p.mouse.move(2, 2);
    };
    await more(page);
    // One reads a conversation of the site they lose, one is behind the others.
    const reader = await context.newPage();
    await open(reader, `conversations?q=${word}%20lost`, { followed: false });
    await rows(reader).first().getByRole("button").first().click();
    const window_ = reader.getByRole("dialog");
    await expect(window_.getByText("Message 1 of")).toBeVisible();
    const behind = await context.newPage();
    await open(behind, `conversations?q=${word}`, { followed: false });
    await more(behind);
    await behind.evaluate(() => window.__hide(true));
    await page.evaluate(() => {
      window.__least = Infinity;
      const look = () => ((window.__least = Math.min(window.__least, [...document.querySelectorAll("#main tbody tr")].filter((r) => / kept \d/.test(r.textContent)).length)), requestAnimationFrame(look));
      look();
    });
    await admin(request, "PATCH", `/users/${id}`, { widgetScope: [site] });
    await expect(row(page, `${word} lost`)).toHaveCount(0, { timeout: 30_000 });
    await expect(row(page, `${word} kept`)).toHaveCount(60);
    expect(await page.evaluate(() => window.__least)).toBe(60);
    await expect(window_).toContainText("This conversation is no longer here", { timeout: 5_000 });
    await expect(window_).not.toContainText(word);
    await expect(window_.getByText("Message 1 of")).toHaveCount(0);
    await window_.getByRole("button", { name: "Close" }).click();
    await expect(reader.locator("#main").getByText(`${word} lost`)).toHaveCount(0);
    // Seen again, it shows the same.
    await behind.evaluate(() => window.__hide(false));
    await expect(row(behind, `${word} lost`)).toHaveCount(0, { timeout: 5_000 });
    // The search of before is not shown as it was while it is read.
    await page.route(/\/v1\/admin\/conversations\?.*lost/, async (route) => (await new Promise((go) => setTimeout(go, 1_500)), route.continue()));
    const sent = page.waitForRequest(/\/v1\/admin\/conversations\?.*lost/);
    await search.fill(`${word} lost`);
    await sent;
    await page.waitForTimeout(300);
    // Counted now: an assertion that tries again would wait for the answer.
    expect(await row(page, `${word} lost`).count()).toBe(0);
    await expect(page.getByText("No conversation matches.")).toBeVisible();
  } finally {
    await db((sql) => sql`DELETE FROM conversations WHERE widget_id = ${site}`);
    await admin(request, "DELETE", `/widgets/${site}`);
  }
});

test("a tab whose stream finds somebody else signed in lets the first person's go: their next tab follows it", async ({ page, context, request, baseURL }) => {
  test.setTimeout(180_000);
  allowConsoleError(page, /status of 409 .*\/v1\/admin\//);
  await signedIn(context, request, baseURL);
  const person = async (name) => {
    const email = `live-${randomUUID()}@example.com`;
    const { id } = await admin(request, "POST", "/users", { email, name, role: "agent" });
    const link = await admin(request, "POST", `/users/${id}/password-link`, { purpose: "invite", send: false });
    const token = new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token");
    expect((await request.post("/auth/password-link", { headers: { origin: baseURL }, data: { token, password: PW } })).status()).toBe(200);
    return email;
  };
  // In the browser's cookie, with no word to its tabs.
  const enter = async (email) => {
    const entered = await context.request.post("/auth/password", { headers: { origin: baseURL }, data: { email, password: PW } });
    const moved = await context.request.post("/auth/console-session/handover", {
      headers: { authorization: `Bearer ${(await entered.json()).token}`, origin: baseURL, "x-m-ai-a-console": "1", "content-type": "application/json" },
      data: {},
    });
    expect(moved.status()).toBe(200);
  };
  const [first, second] = [await person("Ada First"), await person("Bob Second")];
  await already(6);
  await enter(first);
  await open(page);
  const locks = () => page.evaluate(async () => (await navigator.locks.query()).held.map((l) => l.name).filter((n) => n.startsWith("m-ai-a-admin-inbox:")));
  const [theirs] = await locks();
  expect(theirs).toBeTruthy();
  // The stream is the first to ask: the list is held.
  await page.route(/\/v1\/admin\/conversations\?/, () => {});
  await enter(second);
  await expect(page.getByRole("button", { name: /Bob Second/ })).toBeVisible({ timeout: 90_000 });
  await page.waitForTimeout(1_000);
  expect(await locks()).not.toContain(theirs);
});

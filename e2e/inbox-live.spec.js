// The console keeps up by itself (1.0.58): what the inbox's stream says is on the page within a second or so, in every tab,
// and nobody reloads it. The Inbox's list, its numbers, the menu's and the title's change together, in one round of
// requests; a tab shown again, a connection that is back and a dialog that closes read at once; Overview and Conversations
// follow in place. Nothing moves under what one reads, types, points at or has the focus on; signed out, nothing is asked,
// and a server that refuses is asked less and less.
import { allowConsoleError, expect, openPage, seed, signInAs, test, withTestDatabase } from "./helpers.js";

test.use({ viewport: { width: 1526, height: 790 } });

// Most tests wait for what must not happen.
test.beforeEach(() => test.setTimeout(90_000));
const made = [];
test.afterEach(async ({ page }) => {
  // Away first: a page still open would read a conversation that is gone by then.
  await page.close();
  await withTestDatabase(async (sql) => {
    if (made.length) await sql`DELETE FROM conversations WHERE id IN ${sql(made)}`;
    made.length = 0;
    await sql`DELETE FROM rate_limits`;
  });
});

/** People on the test site, each with a conversation: `asks()` asks for a person, `writes(text)` writes a message. */
async function visitor(request, title) {
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const post = async (path, data, token) => {
    const res = await request.post(path, { data, headers: { origin, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  const { token } = await post("/v1/sessions", { widgetId: seed().widgetId, anonymousId: `e2e-live-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` });
  const { id } = await post("/v1/conversations", {}, token);
  made.push(id);
  if (title) await withTestDatabase((sql) => sql`UPDATE conversations SET title = ${title} WHERE id = ${id}`);
  return { id, asks: () => post(`/v1/conversations/${id}/handoff`, { reason: "Vorrei parlare con una persona" }, token), writes: (content) => post(`/v1/conversations/${id}/messages`, { content }, token) };
}
/** Requests waiting already, `minutes` ago, so that a list is long; written to the database, which tells no one. */
async function waitingAlready(n, { handoff = true, minutes = 600, now = false } = {}) {
  const ids = [];
  await withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT w.id, w.tenant_id, w.assistant_id FROM widgets w WHERE w.id = ${seed().widgetId}`;
    for (let i = 0; i < n; i++) {
      const id = `conv_E2ELIVE${Date.now().toString(36)}${i}`.toUpperCase().replace("CONV", "conv");
      const at = new Date(Date.now() - (now ? 0 : (minutes - i) * 60_000));
      await sql`INSERT INTO conversations ${sql({ id, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: w.id, subject_id: `anon:${id}`, subject_kind: "anonymous", title: `Richiesta in lista ${i + 1}`, created_at: at, updated_at: at, ...(handoff ? { handoff_at: at, handoff_notified_at: at, handoff_reason: "Chiede una persona" } : {}) })}`;
      made.push(id);
      ids.push(id);
    }
  });
  return ids;
}
/** What a colleague does, over the API. */
const colleague = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data ? { data } : {}) });
const takenBy = async (request, id) => expect((await colleague(request, "POST", `/conversations/${id}/assign`, { displayName: "Maria Rossi" })).status()).toBe(200);
/** The row at a place of the screen, whatever it is by now. */
const under = (page, [x, y]) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".ib-item, tr")?.querySelector(".ib-title, .cv-title .clamp")?.textContent, [x, y]);
const middle = async (locator) => {
  const b = await locator.boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
};
const LIST = /\/v1\/admin\/conversations\?(?!.*limit=200)/;
const COUNTS = "**/v1/admin/conversations/counts*";

/**
 * How long a change may take to show here: the stream waits up to 3 s for an event whose number is missing (eventCursor.ts),
 * as after the conversations of the test before were deleted. Far less than the slow check (60 s).
 */
const SOON = 6000;
/** And with no number missing: a moment of its own, longer on a machine that answers slowly (lib/pause.js), and the round. */
const FAST = 4000;

const shownIn = (page) => page.locator("section.page:not(.pending)");
const row = (page, id) => shownIn(page).locator(`.ib-item[data-id="${id}"]`);
/** What this tab asks the server for: `since(at)` by kind. */
function requests(page) {
  const seen = [];
  const kind = (u) =>
    u.pathname.endsWith("/conversations/events") ? "stream" : u.pathname.endsWith("/conversations/counts") ? "counts" : !u.pathname.endsWith("/conversations") ? null : u.searchParams.get("limit") === "200" ? "number" : "list";
  page.on("request", (r) => {
    const k = r.url().includes("/v1/admin/") && kind(new URL(r.url()));
    if (k) seen.push({ at: Date.now(), k });
  });
  return { since: (at) => seen.filter((x) => x.at >= at && x.k !== "stream").reduce((o, x) => ({ ...o, [x.k]: (o[x.k] ?? 0) + 1 }), {}) };
}
const streams = (r) => r.url().endsWith("/v1/admin/conversations/events") && r.status() === 200;

/** The Inbox open and followed, with what the page showed when it opened read a while ago. */
async function inboxOpen(page, hash = "#/inbox?tab=waiting") {
  await page.goto(`/admin/${hash}`);
  await expect(shownIn(page).locator(".ib-list")).toBeVisible();
  await page.waitForTimeout(2200);
}
/** The Inbox open, and a request seen to come in: the next event waits for no missing number (SOON). */
async function inboxFollowed(page, request, hash) {
  await inboxOpen(page, hash);
  const v = await visitor(request);
  await v.asks();
  await expect(row(page, v.id)).toBeVisible({ timeout: SOON });
  await page.waitForTimeout(2200);
}
/** Another tab of the same person. */
async function anotherTab(page, hash) {
  const key = await page.evaluate(() => sessionStorage.getItem("m-ai-a-admin-key"));
  const other = await page.context().newPage();
  await other.addInitScript((k) => window.origin !== "null" && sessionStorage.setItem("m-ai-a-admin-key", k), key);
  await other.setViewportSize({ width: 1526, height: 790 });
  await inboxOpen(other, hash);
  return other;
}
/** Notes, in the page, when each number (the menu's, the view's, the list's, the title's) and each row of the list changes. */
const noteChanges = (page) =>
  page.evaluate(() => {
    const read = () => {
      const p = document.querySelector("section.page:not(.pending)");
      return {
        menu: document.querySelector('.nav [data-view="inbox"] .nav-count > [aria-hidden]')?.textContent ?? "",
        title: /^\((\d+)\)/.exec(document.title)?.[1] ?? "",
        view: p?.querySelector('.ib-view[data-view="waiting"] .ib-count')?.textContent ?? "",
        list: p?.querySelector(".ib-listtitle > .muted")?.textContent ?? "",
        rows: String(p?.querySelectorAll(".ib-item").length),
      };
    };
    let last = read();
    window.__changes = {};
    // After each frame's work, as a person sees it.
    const look = () => {
      const now = read();
      for (const k of Object.keys(now)) if (now[k] !== last[k]) (window.__changes[k] ??= []).push(Math.round(performance.now()));
      last = now;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
/** Lets a test put the tab in the background (Playwright keeps every tab awake and in view). */
const canHide = (page) =>
  page.addInitScript(() => {
    let hidden = false;
    window.__hide = (v) => ((hidden = v), document.dispatchEvent(new Event("visibilitychange")));
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    Object.defineProperty(Document.prototype, "hidden", { configurable: true, get: () => hidden });
  });

test("a request is in the Inbox within a second or so, and every number with it, at once, in one round of requests", async ({ page, request }) => {
  await signInAs(page, "agent");
  const asked = requests(page);
  await inboxFollowed(page, request);
  const v = await visitor(request);
  await noteChanges(page);
  const at = Date.now();
  await v.asks();
  await expect(row(page, v.id)).toBeVisible({ timeout: FAST });
  await expect.poll(() => page.evaluate(() => Object.keys(window.__changes).sort())).toEqual(["list", "menu", "rows", "title", "view"]);
  const changes = await page.evaluate(() => window.__changes);
  // Each once, and all within a frame or two.
  const times = Object.values(changes).flat();
  expect(times, JSON.stringify(changes)).toHaveLength(5);
  expect(Math.max(...times) - Math.min(...times), JSON.stringify(changes)).toBeLessThanOrEqual(50);
  expect(asked.since(at)).toEqual({ list: 1, counts: 1 });
});

test("a burst is one or two rounds, not one each, and the last request of it is there", async ({ page, request }) => {
  await signInAs(page, "agent");
  const asked = requests(page);
  await inboxFollowed(page, request);
  const people = [];
  for (let i = 0; i < 10; i++) people.push(await visitor(request));
  const at = Date.now();
  await Promise.all(people.map((v) => v.asks()));
  for (const v of people) await expect(row(page, v.id)).toBeVisible({ timeout: SOON });
  await page.waitForTimeout(1500);
  const n = asked.since(at);
  expect(n.list, JSON.stringify(n)).toBeLessThanOrEqual(4);
  expect(n.counts).toBe(n.list);
  expect(n.number ?? 0).toBe(0);
});

test("someone who reads conversations and does not answer them sees it at once too", async ({ page, request }) => {
  await signInAs(page, "analyst");
  await inboxOpen(page);
  const v = await visitor(request);
  await v.asks();
  await expect(row(page, v.id)).toBeVisible({ timeout: SOON });
});

test("a message alone brings its request to the top of those in progress, and asks for nothing where only requests that wait show", async ({ page, request }) => {
  await signInAs(page, "agent");
  await inboxFollowed(page, request);
  const people = [await visitor(request, "Chi scrive"), await visitor(request, "Chi non scrive")];
  for (const v of people) {
    await v.asks();
    expect((await page.request.post(`/v1/admin/conversations/${v.id}/assign`, { headers: { authorization: `Bearer ${await page.evaluate(() => sessionStorage.getItem("m-ai-a-admin-key"))}` }, data: {} })).status()).toBe(200);
    await page.waitForTimeout(50);
  }
  const asked = requests(page);
  await inboxOpen(page, "#/inbox?tab=mine");
  const titles = shownIn(page).locator(".ib-list .ib-title");
  await expect(titles).toHaveText(["Chi non scrive", "Chi scrive"]);
  let at = Date.now();
  await people[0].writes("Buongiorno, sono ancora qui");
  await expect(titles).toHaveText(["Chi scrive", "Chi non scrive"], { timeout: SOON });
  // Its number did not change: only the list was read.
  expect(asked.since(at)).toEqual({ list: 1 });
  await inboxOpen(page);
  at = Date.now();
  await people[1].writes("Anche io");
  await page.waitForTimeout(2500);
  expect(asked.since(at)).toEqual({});
});

test("in «Mine», a request somebody else asks for changes the numbers only; one that becomes theirs is there at once", async ({ page, request }) => {
  await signInAs(page, "agent");
  await inboxFollowed(page, request);
  const asked = requests(page);
  await inboxOpen(page, "#/inbox?tab=mine");
  const at = Date.now();
  const v = await visitor(request);
  await v.asks();
  await expect(shownIn(page).locator('.ib-view[data-view="waiting"] .ib-count')).toHaveText("2", { timeout: SOON });
  await page.waitForTimeout(1500);
  expect(asked.since(at)).toEqual({ counts: 1, number: 1 });
  const token = await page.evaluate(() => sessionStorage.getItem("m-ai-a-admin-key"));
  expect((await page.request.post(`/v1/admin/conversations/${v.id}/assign`, { headers: { authorization: `Bearer ${token}` }, data: {} })).status()).toBe(200);
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
});

test("a request made before writing anything gets its title from what the person writes next, which no event tells of", async ({ page, request }) => {
  await signInAs(page, "agent");
  await inboxOpen(page);
  const v = await visitor(request);
  await v.asks();
  const title = row(page, v.id).locator(".ib-title");
  await expect(title).toBeVisible({ timeout: SOON });
  await expect(title).not.toHaveText("Vorrei la carta d'identità");
  await withTestDatabase((sql) => sql`UPDATE conversations SET title = ${"Vorrei la carta d'identità"} WHERE id = ${v.id}`);
  await expect(title).toHaveText("Vorrei la carta d'identità", { timeout: 12_000 });
});

test("the events of an older server, which do not say what changed, are read as a change of the request", async ({ page }) => {
  // The stream closes at once; opened again from where it was, it tells of a change as such a server does. Nothing else
  // makes the page read: it goes on.
  let opened = 0;
  let go;
  const coming = new Promise((r) => (go = r));
  await page.route("**/v1/admin/conversations/events", async (route) => {
    let body = `: ready\nid: p${++opened}\n\n`;
    if (opened === 2) {
      await coming;
      await waitingAlready(1, { minutes: 1 });
      body = `id: p2\nevent: changed\ndata: ${JSON.stringify({ id: "ev-old", conversationId: made[0], widgetId: seed().widgetId, kind: "update" })}\n\n`;
    }
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-store" }, body }).catch(() => {});
  });
  await signInAs(page, "agent");
  await inboxOpen(page);
  await expect.poll(() => opened, { timeout: 10_000 }).toBe(2);
  go();
  await expect.poll(() => made.length).toBe(1);
  await expect(row(page, made[0])).toBeVisible({ timeout: 2500 });
});

test("two tabs: one stream, both follow it at once, and together they ask no more than each its own list", async ({ page, request }) => {
  await signInAs(page, "agent");
  const first = requests(page);
  await inboxOpen(page);
  let followed = 0;
  page.context().on("response", (r) => streams(r) && r.frame().page() !== page && followed++);
  const other = await anotherTab(page, "#/inbox?tab=waiting");
  const second = requests(other);
  const v = await visitor(request);
  await noteChanges(other);
  const at = Date.now();
  await v.asks();
  await Promise.all([expect(row(page, v.id)).toBeVisible({ timeout: SOON }), expect(row(other, v.id)).toBeVisible({ timeout: SOON })]);
  await page.waitForTimeout(1500);
  expect(await other.evaluate(() => Object.keys(window.__changes).sort())).toEqual(["list", "menu", "rows", "title", "view"]);
  expect(first.since(at)).toEqual({ list: 1, counts: 1 });
  expect(second.since(at)).toEqual({ list: 1, counts: 1 });
  expect(followed).toBe(0);
});

test("two tabs on views that do not hold every request waiting ask for the menu's number once between them", async ({ page, request }) => {
  await signInAs(page, "agent");
  const first = requests(page);
  await inboxOpen(page, "#/inbox?tab=resolved");
  const other = await anotherTab(page, "#/inbox?tab=resolved");
  const second = requests(other);
  const menu = (p) => p.locator('.nav [data-view="inbox"] .nav-count > [aria-hidden]');
  const before = Number((await menu(page).count()) ? await menu(page).textContent() : 0);
  const v = await visitor(request);
  const at = Date.now();
  await v.asks();
  for (const p of [page, other]) await expect(menu(p)).toHaveText(String(before + 1), { timeout: SOON });
  await page.waitForTimeout(1500);
  expect((first.since(at).number ?? 0) + (second.since(at).number ?? 0)).toBe(1);
});

test("in a browser without tabs that talk to each other, each follows the stream by itself", async ({ page, request }) => {
  await page.context().addInitScript(() => {
    delete window.BroadcastChannel;
    Object.defineProperty(Navigator.prototype, "locks", { configurable: true, value: undefined });
  });
  await signInAs(page, "agent");
  await inboxOpen(page);
  const other = await anotherTab(page, "#/inbox?tab=waiting");
  const v = await visitor(request);
  await v.asks();
  await Promise.all([expect(row(page, v.id)).toBeVisible({ timeout: SOON }), expect(row(other, v.id)).toBeVisible({ timeout: SOON })]);
});

test("a tab shown again reads at once what came while nobody looked, also without a stream", async ({ page, request }) => {
  await page.route("**/v1/admin/conversations/events", (route) => route.abort());
  allowConsoleError(page, /ERR_FAILED/);
  await canHide(page);
  await signInAs(page, "agent");
  const asked = requests(page);
  await inboxOpen(page);
  await page.evaluate(() => window.__hide(true));
  const hidden = Date.now();
  const v = await visitor(request);
  await v.asks();
  await page.waitForTimeout(9500);
  // Nobody looks at it, and nothing says that something changed: nothing is asked.
  expect(asked.since(hidden)).toEqual({});
  await expect(row(page, v.id)).toHaveCount(0);
  await page.evaluate(() => window.__hide(false));
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
  // The row that came meanwhile lights up now that someone looks.
  await expect(row(page, v.id)).toHaveClass(/ib-new/);
});

test("without the stream the list is read every 8 s; once it opens, at once", async ({ page, request }) => {
  allowConsoleError(page, /ERR_FAILED/);
  let tries = 0;
  let opened = null;
  await signInAs(page, "agent");
  const v = await visitor(request);
  await page.route("**/v1/admin/conversations/events", async (route) => {
    // Refused twice (opened again after about 1 s and 2 s); a request comes just before the third, which no event tells of.
    if (++tries < 3) return route.abort();
    if (tries === 3) {
      await v.asks();
      opened = Date.now();
    }
    return route.continue();
  });
  await page.reload();
  await inboxOpen(page);
  await expect.poll(() => opened, { timeout: 7000 }).not.toBeNull();
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });

  // Refused for good: the slow check, every 8 s.
  await page.unroute("**/v1/admin/conversations/events");
  await page.route("**/v1/admin/conversations/events", (route) => route.abort());
  await page.reload();
  await inboxOpen(page);
  const late = await visitor(request);
  await late.asks();
  await expect(row(page, late.id)).toBeVisible({ timeout: 10_000 });
});

test("a connection that drops: what came meanwhile is there as soon as it is back", async ({ page, request }) => {
  allowConsoleError(page, /ERR_INTERNET_DISCONNECTED|ERR_NETWORK/);
  await signInAs(page, "agent");
  await inboxFollowed(page, request);
  const v = await visitor(request);
  await page.context().setOffline(true);
  await v.asks();
  await page.waitForTimeout(3000);
  await expect(row(page, v.id)).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
  const next = await visitor(request);
  await next.asks();
  await expect(row(page, next.id)).toBeVisible({ timeout: SOON });
});

test("with a dialog open nothing changes under it, nor is asked; closed, the list is read at once", async ({ page, request }) => {
  await signInAs(page, "agent");
  const asked = requests(page);
  await inboxFollowed(page, request);
  await shownIn(page).locator(".ib-bell").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const v = await visitor(request);
  const at = Date.now();
  await v.asks();
  await page.waitForTimeout(4000);
  expect(asked.since(at).list ?? 0).toBe(0);
  await expect(row(page, v.id)).toHaveCount(0);
  await dialog.locator(".dlg-close").click();
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
});

for (const focus of ["in the page", "in the menu"]) {
  test(`asked whether to leave what one is writing, nothing changes by itself; staying, with the focus ${focus}, the page has what came once, and the reply stays with its request`, async ({ page, request }) => {
    await signInAs(page, "agent");
    const asked = requests(page);
    const a = await visitor(request, "Quella a cui rispondo");
    await a.asks();
    const b = await visitor(request, "Quella che si apre");
    await b.asks();
    // Closed: what is written in an open one waits there, and leaving it asks nothing (inbox-drafts.spec.js).
    const headers = { authorization: `Bearer ${seed().adminKey}` };
    const { assignment } = await (await page.request.get(`/v1/admin/conversations/${a.id}`, { headers })).json();
    expect((await page.request.post(`/v1/admin/conversations/${a.id}/release`, { headers, data: { resolve: true, ifAssignment: assignment } })).ok()).toBe(true);
    await inboxOpen(page, `#/inbox?tab=waiting&c=${a.id}`);
    const reply = shownIn(page).locator(".ib-input");
    await reply.fill("Buongiorno, la sua pratica");
    const at = page.url();
    // How many times a page takes the place of another.
    await page.evaluate(() => {
      window.__drawn = 0;
      new MutationObserver((all) => (window.__drawn += all.flatMap((m) => [...m.addedNodes]).filter((n) => n.matches?.("section.page")).length)).observe(document.querySelector("main"), { childList: true });
    });
    // Another request, or another page in the menu, is chosen: the address names it already, and the question opens.
    if (focus === "in the menu") await page.locator('.nav [data-view="conversations"]').click();
    else await row(page, b.id).locator(".ib-open").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    expect(page.url()).toContain(focus === "in the menu" ? "#/conversations" : b.id);
    // Meanwhile a colleague takes the one being answered, and someone else asks for a person: the stream tells of both.
    const since = Date.now();
    const res = await page.request.post(`/v1/admin/conversations/${a.id}/assign`, { headers, data: { displayName: "Maria Rossi", force: true } });
    expect(res.ok(), await res.text()).toBe(true);
    const c = await visitor(request, "Arrivata nel frattempo");
    await c.asks();
    await page.waitForTimeout(3500);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("online"));
    });
    await page.waitForTimeout(1500);
    await expect(dialog).toBeVisible();
    expect(asked.since(since).list ?? 0).toBe(0);
    expect(await page.evaluate(() => window.__drawn)).toBe(0);
    const open = shownIn(page).locator(".ib-head h2");
    await expect(open).toHaveText("Quella a cui rispondo");
    // They stay: what came meanwhile is there at once, and what they wrote is still for the same person. Someone at the page
    // reads what changed in it above it, and nothing moves; for anyone else it is drawn again, once.
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(row(page, c.id)).toBeVisible({ timeout: 2500 });
    if (focus === "in the menu") await expect(shownIn(page).locator(".ib-head")).toContainText("Maria Rossi", { timeout: 2500 });
    else await expect(shownIn(page).locator(".ib-stale")).toBeVisible({ timeout: 2500 });
    await page.waitForTimeout(3000);
    expect(await page.evaluate(() => window.__drawn)).toBe(focus === "in the menu" ? 1 : 0);
    expect(page.url()).toBe(at);
    await expect(open).toHaveText("Quella a cui rispondo");
    await expect(reply).toHaveValue("Buongiorno, la sua pratica");
    await expect(row(page, c.id)).toBeVisible();
    await reply.fill("");
  });
}

test("two answers in reversed order: the older one is never drawn over the newer, nor in another view", async ({ page, request }) => {
  await signInAs(page, "agent");
  await inboxOpen(page);
  const first = await visitor(request);
  const second = await visitor(request);
  // The list as the server gives it after the first request, held back on its way.
  const held = [];
  await page.route(LIST, async (route) => {
    if (held.length) return route.continue();
    held.push(route);
    held.push(await route.fetch());
  });
  await first.asks();
  await expect.poll(() => held.length, { timeout: SOON }).toBe(2);
  const old = (await held[1].json()).items.map((c) => c.id);
  expect(old).toContain(first.id);
  expect(old).not.toContain(second.id);
  await second.asks();
  // The page waits 15 s for that answer, gives it up, and reads again after a pause: both are there.
  await expect(row(page, second.id)).toBeVisible({ timeout: 30_000 });
  await expect(row(page, first.id)).toBeVisible();
  const numbers = () => page.evaluate(() => [document.title, document.querySelector('.nav [data-view="inbox"] .nav-count > [aria-hidden]')?.textContent, document.querySelectorAll("section.page:not(.pending) .ib-item").length]);
  const before = await numbers();
  // Now the older answer comes, for who may still wait for it.
  await held[0].fulfill({ response: held[1] }).catch(() => {});
  await page.waitForTimeout(1500);
  await expect(row(page, second.id)).toBeVisible();
  expect(await numbers()).toEqual(before);

  // Another view chosen while an answer is on its way: it stays out of it.
  held.length = 0;
  const third = await visitor(request);
  await third.asks();
  await expect.poll(() => held.length, { timeout: SOON }).toBe(2);
  await shownIn(page).locator('.ib-view[data-view="resolved"]').click();
  const resolved = page.locator('section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=resolved"]');
  await expect(resolved.locator(".ib-list")).toBeVisible();
  const rows = await resolved.locator(".ib-item").count();
  await held[0].fulfill({ response: held[1] });
  await page.waitForTimeout(1000);
  await expect(resolved.locator(".ib-item")).toHaveCount(rows);
  await expect(row(page, third.id)).toHaveCount(0);
});

test("while one writes a reply, further down in the list, a request that comes in moves nothing and loses nothing", async ({ page, request }) => {
  await waitingAlready(30);
  await signInAs(page, "agent");
  const mine = await visitor(request, "La richiesta che sto seguendo");
  await mine.asks();
  await inboxOpen(page, `#/inbox?tab=waiting&c=${mine.id}`);
  await shownIn(page).locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Take over" }).click();
  const reply = shownIn(page).locator(".ib-input");
  await expect(reply).toBeFocused();
  await page.waitForTimeout(2200);
  await reply.pressSequentially("Buongiorno, le rispondo subito");
  await page.keyboard.press("ArrowLeft");
  const list = shownIn(page).locator(".ib-list");
  await list.evaluate((el) => (el.scrollTop = 300));
  const state = () =>
    page.evaluate(() => {
      const p = document.querySelector("section.page:not(.pending)");
      const list = p.querySelector(".ib-list");
      const input = p.querySelector(".ib-input");
      const top = list.getBoundingClientRect().top;
      return {
        scroll: list.scrollTop,
        page: scrollY,
        rows: [...list.querySelectorAll(".ib-item")].filter((r) => r.getBoundingClientRect().bottom > top).slice(0, 5).map((r) => `${r.dataset.id} ${Math.round(r.getBoundingClientRect().top)}`),
        reply: [input.value, input.selectionStart, Math.round(input.getBoundingClientRect().top), document.activeElement === input],
        thread: Math.round(p.querySelector(".ib-thread").getBoundingClientRect().top),
      };
    });
  const before = await state();
  expect(before.reply.slice(0, 2)).toEqual(["Buongiorno, le rispondo subito", "Buongiorno, le rispondo subito".length - 1]);
  const v = await visitor(request);
  await v.asks();
  await expect(row(page, v.id)).toHaveCount(1, { timeout: SOON });
  expect(await state()).toEqual(before);
  // Typing goes on where it was.
  await page.keyboard.type("!");
  await expect(reply).toHaveValue("Buongiorno, le rispondo subit!o");
  // With the focus on a row of the list, the row keeps it.
  const third = list.locator(".ib-item").nth(3).locator(".ib-open");
  await third.focus();
  const next = await visitor(request);
  await next.asks();
  await expect(row(page, next.id)).toHaveCount(1, { timeout: SOON });
  await expect(third).toBeFocused();
  await reply.fill("");
});

test("ticked requests: what comes in leaves the bar as it is, and the focus on its button", async ({ page, request }) => {
  await waitingAlready(3);
  await signInAs(page, "agent");
  await inboxOpen(page);
  const ticks = shownIn(page).locator(".ib-item .ib-check");
  await ticks.nth(0).check();
  await ticks.nth(1).check();
  const resolve = shownIn(page).locator(".ib-bulk").getByRole("button", { name: "Resolve" });
  await resolve.focus();
  const button = await resolve.elementHandle();
  const v = await visitor(request);
  await v.asks();
  await expect(row(page, v.id)).toBeVisible({ timeout: SOON });
  await expect(resolve).toBeFocused();
  // The very same button, not another one in its place.
  expect(await resolve.evaluate((b, was) => b === was, button)).toBe(true);
  await expect(shownIn(page).locator(".ib-bulk-n")).toHaveText("Selected: 2");
});

test("rows stay where they are under a resting pointer: one that is gone stays, pale, and a press opens the one it is on", async ({ page, request }) => {
  const ids = await waitingAlready(6);
  await signInAs(page, "agent");
  await inboxOpen(page);
  const at = await middle(row(page, ids[2]));
  await page.mouse.move(...at);
  await takenBy(request, ids[0]);
  await expect(row(page, ids[0])).toHaveClass(/is-gone/, { timeout: SOON });
  await expect(shownIn(page).locator('.ib-view[data-view="waiting"] .ib-count')).toHaveText("5");
  // A new one comes after the last, where nobody is.
  const v = await visitor(request, "Arrivata mentre guardo");
  await v.asks();
  await expect(row(page, v.id)).toBeVisible({ timeout: SOON });
  await page.waitForTimeout(4000);
  expect(await under(page, at)).toBe("Richiesta in lista 3");
  await expect(row(page, ids[0])).toBeVisible();
  await page.mouse.down();
  await page.mouse.up();
  await expect(shownIn(page).locator(".ib-head h2")).toHaveText("Richiesta in lista 3");
  // The hand gone, so is the row.
  await page.mouse.move(2, 2);
  await expect(row(page, ids[0])).toHaveCount(0, { timeout: 2500 });

  // The same with the focus on a row, and nothing under the pointer.
  await row(page, ids[4]).locator(".ib-open").focus();
  await takenBy(request, ids[1]);
  await expect(row(page, ids[1])).toHaveClass(/is-gone/, { timeout: SOON });
  await expect(row(page, ids[4]).locator(".ib-open")).toBeFocused();
  await page.evaluate(() => document.activeElement.blur());
  await expect(row(page, ids[1])).toHaveCount(0, { timeout: 2500 });
});

test("the rows wait also while the question about the ticked ones is open, though the pointer has left them for it", async ({ page, request }) => {
  const ids = await waitingAlready(5);
  await signInAs(page, "agent");
  await inboxOpen(page);
  await row(page, ids[2]).locator(".ib-check").check();
  await row(page, ids[3]).locator(".ib-check").check();
  await page.mouse.move(...(await middle(row(page, ids[2]))));
  await takenBy(request, ids[0]);
  await expect(row(page, ids[0])).toHaveClass(/is-gone/, { timeout: SOON });
  await shownIn(page).locator(".ib-bulk").getByRole("button", { name: "Resolve" }).click();
  const question = page.getByRole("dialog");
  await expect(question).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(row(page, ids[0])).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await page.mouse.move(2, 2);
  await page.evaluate(() => document.activeElement.blur());
  await expect(row(page, ids[0])).toHaveCount(0, { timeout: FAST });
});

/** Presses `link` while the answer to `url` comes in, which changes its number: the button is let go after it was read. */
async function pressedMeanwhile(page, link, url, happens) {
  await page.mouse.move(...(await middle(link)));
  let down;
  const pressed = new Promise((done) => (down = done));
  await page.route(url, async (route) => (await page.mouse.down(), down(), route.continue()), { times: 1 });
  await happens();
  await pressed;
  await page.waitForTimeout(700);
  await page.mouse.up();
}

test("a press on a view counts also when its number changes before the button is let go", async ({ page, request }) => {
  const [id] = await waitingAlready(3);
  await signInAs(page, "agent");
  await inboxOpen(page);
  await pressedMeanwhile(page, shownIn(page).locator('.ib-view[data-view="active"]'), COUNTS, () => takenBy(request, id));
  await expect(page).toHaveURL(/tab=active/);
  await expect(row(page, id)).toBeVisible();
});

for (const [what, asks, left] of [["changes", true, "2"], ["goes, nobody waiting any more", false, ""]])
  test(`a press on the menu's number counts also when it ${what} before the button is let go`, async ({ page, request }) => {
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE handoff_at IS NOT NULL`);
    const [id] = await waitingAlready(1);
    await signInAs(page, "agent");
    await page.goto("/admin/#/conversations");
    const number = page.locator('.nav [data-view="inbox"] .nav-count > [aria-hidden]');
    await expect(number).toHaveText("1");
    await page.waitForTimeout(2200);
    await pressedMeanwhile(page, number, /\/v1\/admin\/conversations\?.*limit=200/, async () => (asks ? (await visitor(request)).asks() : takenBy(request, id)));
    await expect(page).toHaveURL(/#\/inbox/);
    await expect(number).toHaveText(left);
  });

test("a press on a figure of Overview counts also when it changes before the button is let go", async ({ page, request }) => {
  await waitingAlready(1, { minutes: 90 });
  await signInAs(page, "analyst");
  await page.goto("/admin/#/overview");
  const handed = shownIn(page).locator('.figures a.kpi[href="#/inbox"]');
  await expect(handed).toBeVisible();
  await page.waitForTimeout(2200);
  await pressedMeanwhile(page, handed, "**/v1/admin/overview?*", async () => (await visitor(request)).asks());
  await expect(page).toHaveURL(/#\/inbox/);
});

test("where new ones come in at the top, a button says how many while the pointer is on the rows, and brings them in", async ({ page, request }) => {
  const ids = await waitingAlready(5);
  for (const id of ids) await takenBy(request, id);
  await signInAs(page, "agent");
  await inboxOpen(page, "#/inbox?tab=active");
  const rows = shownIn(page).locator(".ib-item");
  await expect(rows).toHaveCount(5);
  const at = await middle(rows.nth(1));
  const before = await under(page, at);
  await page.mouse.move(...at);
  const people = [await visitor(request, "Presa da Maria"), await visitor(request, "Presa anche questa")];
  for (const v of people) {
    await v.asks();
    await takenBy(request, v.id);
  }
  const pill = shownIn(page).locator(".ib-newpill");
  await expect(pill).toHaveText("2 new requests ↑", { timeout: SOON + 3000 });
  await page.waitForTimeout(2000);
  expect(await under(page, at)).toBe(before);
  await expect(rows).toHaveCount(5);
  await pill.click();
  await expect(rows).toHaveCount(7);
  await expect(row(page, people[1].id)).toBeInViewport();
  await expect(pill).toBeHidden();
});

test("a conversation somebody deletes leaves the list at once", async ({ page, request }) => {
  const ids = await waitingAlready(3);
  await signInAs(page, "agent");
  await inboxFollowed(page, request);
  expect((await colleague(request, "DELETE", `/conversations/${ids[1]}`)).status()).toBe(204);
  await expect(row(page, ids[1])).toHaveCount(0, { timeout: FAST });
  await expect(shownIn(page).locator('.ib-view[data-view="waiting"] .ib-count')).toHaveText("3");
});

test("someone who may no longer see a channel does not keep its requests on the page", async ({ page }) => {
  await waitingAlready(3);
  const id = await signInAs(page, "agent");
  await inboxOpen(page);
  await expect(shownIn(page).locator(".ib-item")).toHaveCount(3);
  await withTestDatabase((sql) => sql`UPDATE console_users SET widget_scope = ${["wgt_another"]} WHERE id = ${id}`);
  // Nothing happens there: the stream finds out by itself within 15 s, and opens again.
  await expect(shownIn(page).locator(".ib-item")).toHaveCount(0, { timeout: 25_000 });
});

test("a host that refuses is asked less and less, whatever happens; back, the page has it all", async ({ page, request }) => {
  allowConsoleError(page, /status of 508/);
  await signInAs(page, "agent");
  await inboxFollowed(page, request);
  const asked = requests(page);
  let refuses = true;
  await page.route(/\/v1\/admin\/conversations(\/counts)?(\?|$)/, (route) => (refuses ? route.fulfill({ status: 508, contentType: "text/html", body: "<h1>508</h1>" }) : route.continue()));
  const at = Date.now();
  const people = [];
  while (Date.now() - at < 27_000) {
    people.push(await visitor(request));
    await people.at(-1).asks();
    await page.waitForTimeout(2500);
  }
  const n = asked.since(at);
  // Three rounds: at once, after about 8 s and after about 12 s more.
  expect(n.list, JSON.stringify(n)).toBeLessThanOrEqual(3);
  // One thing at a time: with the list refused, the numbers beside the views are not asked for.
  expect(n.counts ?? 0, JSON.stringify(n)).toBe(0);
  expect(n.number ?? 0).toBeLessThanOrEqual(3);
  refuses = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(row(page, people.at(-1).id)).toBeVisible({ timeout: 7500 });
  await expect(shownIn(page).locator('.ib-view[data-view="waiting"] .ib-count')).toHaveText(String(people.length + 1));
});

test("the numbers that had no answer are asked again in seconds, and no number changes before the others", async ({ page, request }) => {
  allowConsoleError(page, /status of 500/);
  await signInAs(page, "agent");
  await inboxFollowed(page, request);
  let fails = 1;
  await page.route(COUNTS, async (route) => {
    if (fails-- > 0) return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":{"code":"internal","message":"x"}}' });
    return route.continue();
  });
  const v = await visitor(request);
  await v.asks();
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
  await expect(shownIn(page).locator('.ib-view[data-view="waiting"] .ib-count')).toHaveText("2", { timeout: 12_000 });

  // An answer that takes its time holds the others back: the menu's and the title's too.
  await page.unroute(COUNTS);
  await page.waitForTimeout(1500);
  await page.route(COUNTS, async (route) => {
    await new Promise((r) => setTimeout(r, 700));
    await route.continue();
  });
  await noteChanges(page);
  const next = await visitor(request);
  await next.asks();
  await expect(row(page, next.id)).toBeVisible({ timeout: 4000 });
  await expect.poll(() => page.evaluate(() => Object.keys(window.__changes).sort())).toEqual(["list", "menu", "rows", "title", "view"]);
  const times = Object.values(await page.evaluate(() => window.__changes)).flat();
  expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(50);
});

test("while one's own action is on its way, what the stream says of it waits for its answer", async ({ page, request }) => {
  await signInAs(page, "agent");
  const v = await visitor(request, "La prendo io");
  await v.asks();
  await inboxOpen(page, `#/inbox?tab=waiting&c=${v.id}`);
  const asked = requests(page);
  let answer;
  await page.route("**/assign", async (route) => {
    const response = await route.fetch();
    await new Promise((r) => (answer = r));
    await route.fulfill({ response });
  });
  await shownIn(page).locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Take over" }).click();
  await expect.poll(() => !!answer).toBe(true);
  const at = Date.now();
  // The server has done it and the stream has said so: nothing changes under the button.
  await page.waitForTimeout(4500);
  expect(asked.since(at).list ?? 0).toBe(0);
  await expect(row(page, v.id)).toBeVisible();
  answer();
  await expect(shownIn(page).locator(".ib-input")).toBeFocused();
});

test("«Load more» while the list is read again: the answer asked before it does not take the rows away", async ({ page, request }) => {
  await waitingAlready(120);
  await signInAs(page, "agent");
  await inboxOpen(page);
  const rows = shownIn(page).locator(".ib-item");
  await expect(rows).toHaveCount(100);
  const held = [];
  await page.route(LIST, async (route) => {
    if (held.length || route.request().url().includes("cursor=")) return route.continue();
    held.push(route, await route.fetch());
  });
  await takenBy(request, made[0]);
  await expect.poll(() => held.length, { timeout: SOON }).toBe(2);
  await shownIn(page).getByRole("button", { name: "Load more" }).click();
  await expect(rows).toHaveCount(120);
  await held[0].fulfill({ response: held[1] }).catch(() => {});
  await page.waitForTimeout(300);
  expect(await rows.count()).toBeGreaterThanOrEqual(119);
  await page.mouse.move(2, 2);
  await expect(rows).toHaveCount(119, { timeout: 4000 });
  await expect(row(page, made[0])).toHaveCount(0);
});

test("a tab nobody looks at asks only for the number in its title; looked at, the list is there at once", async ({ page, request }) => {
  await canHide(page);
  await signInAs(page, "agent");
  const asked = requests(page);
  await inboxFollowed(page, request);
  await page.evaluate(() => window.__hide(true));
  await page.waitForTimeout(300);
  const at = Date.now();
  const v = await visitor(request);
  await v.asks();
  await expect(page).toHaveTitle(/^\(2\)/, { timeout: 4000 });
  await page.waitForTimeout(3000);
  expect(asked.since(at)).toEqual({ number: 1 });
  await expect(row(page, v.id)).toHaveCount(0);
  await page.evaluate(() => window.__hide(false));
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
  await expect(row(page, v.id)).toHaveClass(/ib-new/);
});

test("signed out, a tab asks nothing more", async ({ page, request }) => {
  await signInAs(page, "agent");
  const asked = requests(page);
  await inboxOpen(page);
  await page.locator("details.account summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator(".login")).toBeVisible();
  const at = Date.now();
  const v = await visitor(request);
  await v.asks();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
  await page.waitForTimeout(9500);
  expect(asked.since(at)).toEqual({});
});

test("Overview's figures and «Needs attention» follow, in place: nothing else is drawn again, and the focus stays", async ({ page, request }) => {
  // Its figures are read at most every 10 s.
  const FIGURES = 10_000 + SOON;
  // The first conversation of the period brings the chart, which has a place of its own.
  await waitingAlready(1, { minutes: 90 });
  await signInAs(page, "analyst");
  await page.goto("/admin/#/overview");
  const waiting = shownIn(page).locator(".attention li").filter({ hasText: /waiting for a person/ });
  await expect(shownIn(page).locator(".figures").first().locator(".kpi")).toHaveCount(5);
  const said = async () => Number((await waiting.count()) ? await waiting.locator(".badge").textContent() : 0);
  const before = await said();
  const handed = shownIn(page).locator('.figures a.kpi[href="#/inbox"]');
  const n = Number(await handed.locator(".v").textContent());
  await handed.focus();
  // Reading further down, where the figures of the system are: a line that comes in above moves nothing there either.
  await page.evaluate(() => {
    const p = document.querySelector("section.page:not(.pending)");
    p.__same = true;
    for (const t of p.querySelectorAll(".figures .kpi")) t.__same = true;
    const [first, last] = [p.querySelector(".figures"), [...p.querySelectorAll(".figures")].at(-1)];
    last.scrollIntoView({ block: "center" });
    // The first ones in the page, the last ones on the screen.
    window.__places = () => ({
      first: [...first.querySelectorAll(".kpi")].map((t) => [t.offsetWidth, t.offsetHeight, Math.round(t.getBoundingClientRect().y - p.getBoundingClientRect().y)]),
      last: [...last.querySelectorAll(".kpi")].map((t) => [t.offsetWidth, t.offsetHeight, Math.round(t.getBoundingClientRect().y)]),
    });
  });
  const places = await page.evaluate(() => window.__places());
  expect(await page.evaluate(() => document.scrollingElement.scrollTop)).toBeGreaterThan(0);
  await page.waitForTimeout(2200);
  const v = await visitor(request);
  await v.asks();
  await expect.poll(said, { timeout: FIGURES }).toBe(before + 1);
  await expect(handed.locator(".v")).toHaveText(String(n + 1));
  await expect(handed).toBeFocused();
  expect(await page.evaluate(() => [document.querySelector("section.page:not(.pending)").__same, ...[...document.querySelectorAll("section.page:not(.pending) .figures .kpi")].map((t) => t.__same)])).not.toContain(undefined);
  expect(await page.evaluate(() => window.__places())).toEqual(places);
  // The focus on the line itself: its number changes, and the focus is on the same link.
  await waiting.getByRole("link").focus();
  const next = await visitor(request);
  await next.asks();
  await expect.poll(said, { timeout: FIGURES }).toBe(before + 2);
  await expect(waiting.getByRole("link")).toBeFocused();
});

test("Overview is drawn again whole every ten minutes while the focus rests on the menu's button it was opened with, not while it is on the page", async ({ page }) => {
  await page.clock.install();
  await signInAs(page, "analyst");
  await openPage(page, "conversations");
  await openPage(page, "overview");
  await expect(page.locator(".nav [data-view=overview]")).toBeFocused();
  let whole = 0;
  page.on("request", (r) => /\/v1\/admin\/usage\b/.test(r.url()) && whole++);
  // In steps shorter than a minute: at every minute the figures alone are read, and the page looks at the rest in between.
  const minutes = async (n) => {
    for (let i = 0; i < 3 * n; i++) {
      await page.clock.fastForward(20_000);
      await page.waitForTimeout(300);
    }
  };
  await minutes(12);
  expect(whole).toBeGreaterThan(0);
  await expect(page.locator(".nav [data-view=overview]")).toBeFocused();
  await shownIn(page).locator(".figures a.kpi").first().focus();
  whole = 0;
  await minutes(12);
  expect(whole).toBe(0);
});

test.describe("Conversations", () => {
  const rows = (page) => shownIn(page).locator(".cv-list tbody tr:not([hidden])");
  const open = async (page, hash = "#/conversations") => {
    await page.goto(`/admin/${hash}`);
    await expect(rows(page).nth(5)).toBeVisible();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(2200);
  };

  for (const width of [1526, 390]) {
    test(`at ${width} px, a new one comes in at the top; further down a button says it, and nothing moves until it is pressed`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 790 });
      await waitingAlready(40, { handoff: false });
      await signInAs(page, "agent");
      await open(page);
      const v = await visitor(request, "La prima arrivata adesso");
      await v.asks();
      await expect(rows(page).first()).toContainText("La prima arrivata adesso", { timeout: SOON });
      const pill = shownIn(page).locator(".cv-new");
      await expect(pill).toBeHidden();
      // Further down.
      await rows(page).nth(20).scrollIntoViewIfNeeded();
      await page.waitForTimeout(3500);
      const place = () => page.evaluate(() => [scrollY, ...[...document.querySelectorAll("section.page:not(.pending) .cv-list tbody tr")].slice(15, 25).map((r) => `${r.textContent.slice(0, 40)} ${Math.round(r.getBoundingClientRect().top)}`)]);
      const before = await place();
      const next = await visitor(request, "Quella dopo");
      await next.asks();
      await expect(pill).toHaveText("1 new conversation ↑", { timeout: SOON + 4000 });
      await expect(pill).toBeInViewport({ ratio: 1 });
      // Nothing over it: neither the page's heading nor the phone's bar.
      expect(await pill.evaluate((b) => [0.1, 0.5, 0.9].every((y) => b.contains(document.elementFromPoint(b.getBoundingClientRect().x + b.offsetWidth / 2, b.getBoundingClientRect().y + b.offsetHeight * y))))).toBe(true);
      expect(await place()).toEqual(before);
      await pill.click();
      await expect(rows(page).first()).toContainText("Quella dopo");
      await expect(rows(page).first()).toBeInViewport();
      await expect(rows(page).first().locator(".cell-btn")).toBeFocused();
      await expect(pill).toBeHidden();
      expect(await rows(page).allTextContents().then((all) => all.filter((t) => t.includes("Quella dopo")).length)).toBe(1);
    });
  }

  test("rows stay under a resting pointer, however long; the button says what came, and a press opens the one it is on", async ({ page, request }) => {
    const ids = await waitingAlready(12, { handoff: false, minutes: 20 });
    await signInAs(page, "agent");
    await open(page);
    const at = await middle(rows(page).nth(3).locator(".cell-btn"));
    await page.mouse.move(...at);
    const before = await under(page, at);
    await page.waitForTimeout(4000);
    const v = await visitor(request, "Arrivata mentre guardo");
    await v.asks();
    await expect(shownIn(page).locator(".cv-new")).toHaveText("1 new conversation ↑", { timeout: SOON });
    // One above it is deleted: it stays, pale, until the hand has gone.
    const first = rows(page).filter({ hasText: `Richiesta in lista ${ids.length}` });
    expect((await colleague(request, "DELETE", `/conversations/${ids.at(-1)}`)).status()).toBe(204);
    await expect(first).toHaveClass(/is-gone/, { timeout: SOON + 4000 });
    await page.waitForTimeout(2000);
    expect(await under(page, at)).toBe(before);
    await page.mouse.down();
    await page.mouse.up();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(before);
    await dialog.locator(".dlg-close").click();
    await page.mouse.move(2, 2);
    await page.evaluate(() => document.activeElement.blur());
    await expect(first).toHaveCount(0, { timeout: 4000 });
    await expect(rows(page).first()).toContainText("Arrivata mentre guardo");
  });

  test("a conversation with the assistant alone, which no event tells of, is there when the tab is looked at again", async ({ page, request }) => {
    await waitingAlready(8, { handoff: false });
    await signInAs(page, "agent");
    await open(page);
    await visitor(request, "Solo con l'assistente");
    await page.waitForTimeout(1000);
    await expect(rows(page).filter({ hasText: "Solo con l'assistente" })).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(rows(page).first()).toContainText("Solo con l'assistente", { timeout: 2500 });
  });

  test("a row changes in its place and keeps the focus; the filter stays, and what it leaves out does not come in", async ({ page, request }) => {
    await waitingAlready(8, { handoff: false });
    const v = await visitor(request, "Residenza, da cambiare");
    await signInAs(page, "agent");
    await open(page);
    const mine = rows(page).filter({ hasText: "Residenza, da cambiare" });
    await mine.locator(".cell-btn").focus();
    await expect(mine.locator(".badge")).toHaveCount(0);
    await v.asks();
    await expect(mine.locator(".cv-title .badge")).toHaveText("Handoff requested", { timeout: SOON });
    await expect(mine.locator(".cell-btn")).toBeFocused();
    // A search: only what it finds.
    const search = shownIn(page).getByRole("searchbox");
    await search.fill("Residenza");
    await expect(rows(page)).toHaveCount(1);
    await page.waitForTimeout(2200);
    const other = await visitor(request, "Altro argomento");
    const read = page.waitForResponse((r) => /\/conversations\?limit=50/.test(r.url()), { timeout: SOON });
    await other.asks();
    await read;
    await page.waitForTimeout(300);
    await expect(rows(page)).toHaveCount(1);
    await expect(shownIn(page).locator(".cv-new")).toBeHidden();
    await expect(search).toHaveValue("Residenza");
  });

  test("more than a page came while nobody looked: none between them and the list is missing", async ({ page }) => {
    await waitingAlready(60, { handoff: false, minutes: 3000 });
    await signInAs(page, "agent");
    await open(page);
    // Read again once its stream is open; and what was read less than two seconds ago is not read again when looked at.
    await page.waitForTimeout(2200);
    // Newer than any other there, as in use: a conversation of an earlier test file may be newer than an hour.
    await waitingAlready(120, { handoff: false, now: true });
    const more = shownIn(page).getByRole("button", { name: "Load more" });
    const listed = async () => (await rows(page).locator(".cv-title").allTextContents()).filter((t) => t.startsWith("Richiesta in lista")).length;
    // Looked at until it has read: on a slow machine the reading before may have ended less than two seconds ago.
    const looked = async () => {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      return listed();
    };
    await expect.poll(looked, { timeout: SOON + 6000, intervals: [2200] }).toBeGreaterThan(120);
    while (await more.isVisible()) {
      const n = await rows(page).count();
      await more.click();
      await expect.poll(async () => (await rows(page).count()) > n || !(await more.isVisible())).toBe(true);
    }
    expect(await listed()).toBe(180);
  });

  test("«Load more» goes on after the last row while new ones come in: none is missing and none is twice", async ({ page, request }) => {
    await waitingAlready(70, { handoff: false });
    await signInAs(page, "agent");
    await open(page);
    for (let i = 0; i < 3; i++) {
      const v = await visitor(request, `Arrivata ora ${i + 1}`);
      await v.asks();
      await expect(rows(page).first()).toContainText(`Arrivata ora ${i + 1}`, { timeout: SOON + 4000 });
    }
    await shownIn(page).getByRole("button", { name: "Load more" }).click();
    await expect.poll(() => rows(page).count()).toBeGreaterThan(70);
    const all = await rows(page).locator(".cv-title").allTextContents();
    const listed = all.filter((t) => t.startsWith("Richiesta in lista"));
    expect(new Set(listed).size).toBe(70);
    expect(listed).toHaveLength(70);
  });

  test("«Load more» goes on when somebody else deleted the last row, after the list kept up by itself", async ({ page, request }) => {
    const ids = await waitingAlready(70, { handoff: false });
    await signInAs(page, "agent");
    await open(page);
    const v = await visitor(request, "Arrivata prima di altre");
    await v.asks();
    await expect(rows(page).first()).toContainText("Arrivata prima di altre", { timeout: SOON + 4000 });
    const number = (text) => Number(/^Richiesta in lista (\d+)/.exec(text)?.[1]);
    const last = number(await rows(page).last().locator(".cv-title").textContent());
    expect(last).toBeGreaterThan(1);
    // In the database, so that no event tells of it.
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${ids[last - 1]}`);
    await shownIn(page).getByRole("button", { name: "Load more" }).click();
    const missing = async () => {
      const here = new Set((await rows(page).locator(".cv-title").allTextContents()).map(number));
      return ids.map((_, i) => i + 1).filter((n) => n !== last && !here.has(n));
    };
    await expect.poll(missing).toEqual([]);
  });
});

// The console keeps up by itself (1.0.57): what the inbox's stream says is on the page within a second or so, in every tab,
// and nobody reloads it. The Inbox's list, its numbers, the menu's and the title's change together, in one round of
// requests; a tab shown again, a connection that is back and a dialog that closes read at once; Overview and Conversations
// follow in place. Nothing moves under what one reads, types or has the focus on; signed out, nothing is asked.
import { allowConsoleError, expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

test.use({ viewport: { width: 1526, height: 790 } });

const made = [];
test.afterEach(async () => {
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
async function waitingAlready(n, { handoff = true, minutes = 600 } = {}) {
  await withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT w.id, w.tenant_id, w.assistant_id FROM widgets w WHERE w.id = ${seed().widgetId}`;
    for (let i = 0; i < n; i++) {
      const id = `conv_E2ELIVE${Date.now().toString(36)}${i}`.toUpperCase().replace("CONV", "conv");
      const at = new Date(Date.now() - (minutes - i) * 60_000);
      await sql`INSERT INTO conversations ${sql({ id, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: w.id, subject_id: `anon:${id}`, subject_kind: "anonymous", title: `Richiesta in lista ${i + 1}`, created_at: at, updated_at: at, ...(handoff ? { handoff_at: at, handoff_notified_at: at, handoff_reason: "Chiede una persona" } : {}) })}`;
      made.push(id);
    }
  });
}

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
  await inboxOpen(page);
  const v = await visitor(request);
  await noteChanges(page);
  const at = Date.now();
  await v.asks();
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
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
  await inboxOpen(page);
  const people = [];
  for (let i = 0; i < 10; i++) people.push(await visitor(request));
  const at = Date.now();
  await Promise.all(people.map((v) => v.asks()));
  for (const v of people) await expect(row(page, v.id)).toBeVisible({ timeout: 4000 });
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
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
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
  await Promise.all([expect(row(page, v.id)).toBeVisible({ timeout: 2500 }), expect(row(other, v.id)).toBeVisible({ timeout: 2500 })]);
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
  for (const p of [page, other]) await expect(menu(p)).toHaveText(String(before + 1), { timeout: 3000 });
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
  await Promise.all([expect(row(page, v.id)).toBeVisible({ timeout: 2500 }), expect(row(other, v.id)).toBeVisible({ timeout: 2500 })]);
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
  await expect(row(page, v.id)).toBeVisible({ timeout: 1000 });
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
  await expect(row(page, v.id)).toBeVisible({ timeout: 1500 });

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
  const streaming = page.waitForResponse(streams);
  await inboxOpen(page);
  await streaming;
  const v = await visitor(request);
  await page.context().setOffline(true);
  await v.asks();
  await page.waitForTimeout(5000);
  await expect(row(page, v.id)).toHaveCount(0);
  const again = page.waitForResponse(streams, { timeout: 3000 });
  await page.context().setOffline(false);
  await expect(row(page, v.id)).toBeVisible({ timeout: 1500 });
  // The stream too is opened again at once, without its wait, and goes on.
  await again;
  const next = await visitor(request);
  await next.asks();
  await expect(row(page, next.id)).toBeVisible({ timeout: 2500 });
});

test("with a dialog open nothing changes under it, nor is asked; closed, the list is read at once", async ({ page, request }) => {
  await signInAs(page, "agent");
  const asked = requests(page);
  await inboxOpen(page);
  await shownIn(page).locator(".ib-bell").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const v = await visitor(request);
  const at = Date.now();
  await v.asks();
  // The menu's number, outside the dialog, says it already.
  await page.waitForTimeout(4000);
  expect(asked.since(at).list ?? 0).toBe(0);
  await expect(row(page, v.id)).toHaveCount(0);
  await dialog.locator(".dlg-close").click();
  await expect(row(page, v.id)).toBeVisible({ timeout: 1000 });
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
  await expect(row(page, v.id)).toHaveCount(1, { timeout: 2500 });
  expect(await state()).toEqual(before);
  // Typing goes on where it was.
  await page.keyboard.type("!");
  await expect(reply).toHaveValue("Buongiorno, le rispondo subit!o");
  // With the focus on a row of the list, the row keeps it.
  const third = list.locator(".ib-item").nth(3).locator(".ib-open");
  await third.focus();
  const next = await visitor(request);
  await next.asks();
  await expect(row(page, next.id)).toHaveCount(1, { timeout: 2500 });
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
  const v = await visitor(request);
  await v.asks();
  await expect(row(page, v.id)).toBeVisible({ timeout: 2500 });
  await expect(resolve).toBeFocused();
  await expect(shownIn(page).locator(".ib-bulk-n")).toHaveText("Selected: 2");
});

test("signed out, a tab asks nothing more", async ({ page, request }) => {
  await signInAs(page, "agent");
  const asked = requests(page);
  await inboxOpen(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator("main.login")).toBeVisible();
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
  await signInAs(page, "agent");
  await page.goto("/admin/#/overview");
  const waiting = shownIn(page).locator(".attention li").filter({ hasText: /waiting for a person/ });
  await expect(shownIn(page).locator(".figures .kpi")).toHaveCount(5);
  const said = async () => Number((await waiting.count()) ? await waiting.locator(".badge").textContent() : 0);
  const before = await said();
  const handed = shownIn(page).locator('.figures a.kpi[href="#/inbox"]');
  const n = Number(await handed.locator(".v").textContent());
  await handed.focus();
  await page.evaluate(() => {
    const p = document.querySelector("section.page:not(.pending)");
    p.__same = true;
    for (const t of p.querySelectorAll(".figures .kpi")) t.__same = true;
    window.__place = JSON.stringify([...p.querySelectorAll(".figures .kpi")].map((t) => t.getBoundingClientRect().toJSON()));
  });
  await page.waitForTimeout(2200);
  const v = await visitor(request);
  await v.asks();
  await expect.poll(said, { timeout: 2500 }).toBe(before + 1);
  await expect(handed.locator(".v")).toHaveText(String(n + 1));
  await expect(handed).toBeFocused();
  expect(
    await page.evaluate(() => {
      const p = document.querySelector("section.page:not(.pending)");
      const tiles = [...p.querySelectorAll(".figures .kpi")];
      return p.__same && tiles.every((t) => t.__same) && JSON.stringify(tiles.map((t) => t.getBoundingClientRect().toJSON())) === window.__place;
    }),
  ).toBe(true);
  // The focus on the line itself: its number changes, and the focus is on the same link.
  await waiting.getByRole("link").focus();
  await page.waitForTimeout(8000);
  const next = await visitor(request);
  await next.asks();
  await expect.poll(said, { timeout: 4000 }).toBe(before + 2);
  await expect(waiting.getByRole("link")).toBeFocused();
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
      await expect(rows(page).first()).toContainText("La prima arrivata adesso", { timeout: 2500 });
      const pill = shownIn(page).locator(".cv-new");
      await expect(pill).toBeHidden();
      // Further down.
      await rows(page).nth(20).scrollIntoViewIfNeeded();
      await page.waitForTimeout(3500);
      const place = () => page.evaluate(() => [scrollY, ...[...document.querySelectorAll("section.page:not(.pending) .cv-list tbody tr")].slice(15, 25).map((r) => `${r.textContent.slice(0, 40)} ${Math.round(r.getBoundingClientRect().top)}`)]);
      const before = await place();
      const next = await visitor(request, "Quella dopo");
      await next.asks();
      await expect(pill).toHaveText("1 new conversation ↑", { timeout: 6000 });
      await expect(pill).toBeInViewport({ ratio: 1 });
      expect(await place()).toEqual(before);
      await pill.click();
      await expect(rows(page).first()).toContainText("Quella dopo");
      await expect(rows(page).first()).toBeInViewport();
      await expect(rows(page).first().locator(".cell-btn")).toBeFocused();
      await expect(pill).toBeHidden();
      expect(await rows(page).allTextContents().then((all) => all.filter((t) => t.includes("Quella dopo")).length)).toBe(1);
    });
  }

  test("a row changes in its place and keeps the focus; the filter stays, and what it leaves out does not come in", async ({ page, request }) => {
    await waitingAlready(8, { handoff: false });
    const v = await visitor(request, "Residenza, da cambiare");
    await signInAs(page, "agent");
    await open(page);
    const mine = rows(page).filter({ hasText: "Residenza, da cambiare" });
    await mine.locator(".cell-btn").focus();
    await expect(mine.locator(".badge")).toHaveCount(0);
    await v.asks();
    await expect(mine.locator(".cv-title .badge")).toHaveText(/waiting/i, { timeout: 2500 });
    await expect(mine.locator(".cell-btn")).toBeFocused();
    // A search: only what it finds.
    const search = shownIn(page).getByRole("searchbox");
    await search.fill("Residenza");
    await expect(rows(page)).toHaveCount(1);
    await page.waitForTimeout(2200);
    const other = await visitor(request, "Altro argomento");
    const read = page.waitForResponse((r) => /\/conversations\?limit=50/.test(r.url()), { timeout: 4000 });
    await other.asks();
    await read;
    await page.waitForTimeout(300);
    await expect(rows(page)).toHaveCount(1);
    await expect(shownIn(page).locator(".cv-new")).toBeHidden();
    await expect(search).toHaveValue("Residenza");
  });

  test("«Load more» goes on after the last row while new ones come in: none is missing and none is twice", async ({ page, request }) => {
    await waitingAlready(70, { handoff: false });
    await signInAs(page, "agent");
    await open(page);
    for (let i = 0; i < 3; i++) {
      const v = await visitor(request, `Arrivata ora ${i + 1}`);
      await v.asks();
      await expect(rows(page).first()).toContainText(`Arrivata ora ${i + 1}`, { timeout: 7000 });
    }
    await shownIn(page).getByRole("button", { name: "Load more" }).click();
    await expect.poll(() => rows(page).count()).toBeGreaterThan(70);
    const all = await rows(page).locator(".cv-title").allTextContents();
    const listed = all.filter((t) => t.startsWith("Richiesta in lista"));
    expect(new Set(listed).size).toBe(70);
    expect(listed).toHaveLength(70);
  });
});

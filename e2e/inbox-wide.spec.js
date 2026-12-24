// The Inbox on a laptop and on wide external screens (1.0.54): the list column holds its rows without a sideways scroll
// and grows a little with the screen, the conversation reads in a column of bounded width, and the column of views lists
// the channels with requests waiting and the one chosen in sight, all of them in the list that «Channels» opens.
// Then, after the review of the screens: a row's channel is one unit on a line of its own; every number on screen
// refreshes together and no channel moves; the channel chosen stays named on narrow screens; the header keeps who asks and
// why to a line each, with the rest on demand, and leaves the messages their room on a laptop; the focus follows the work;
// the dialogs end in Cancel and Save. The window, the panel of views and holding still: inbox-window.spec.js.
import { randomBytes } from "node:crypto";
import { adminKeyForm, expect, readAgain, seed, signIn, signInAs, test, title, withTestDatabase, withTriggersOff } from "./helpers.js";
import { expectPageStays } from "./menu-place.js";
import { pressAction } from "./request-actions.js";

const MIN = 60_000;
const SCREENS = [
  [1366, 768],
  [1920, 1080],
  [2560, 1440],
];
// Wider than this the conversation does not grow (inbox.css: 52rem at the console's 16 px).
const COLUMN = 52 * 16;

/** What stays in sight of an open request while the page scrolls: «Take over» and the reply box. */
const STAYS = { inSight: [".ib-actions .btn", ".ib-input", '.ib-tools [type="submit"]'], list: ".ib-list" };

const id = (prefix) => `${prefix}_E2EB2${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widgets: [], open: null, resolved: null, newest: null, longReason: null, toSend: null, tenantId: null };

test.describe.configure({ mode: "serial" });

/** The page of the test that runs: closed before its requests are deleted (see drop). */
let open = null;
test.beforeEach(async ({ page }) => {
  open = page;
});

test.beforeAll(async ({ request }) => {
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it" });
  // Eleven channels besides those the server has: «Zz … 01» to «Zz … 11», so the last ones sort after every other; the
  // last with a long name, as real offices give them.
  for (let i = 1; i <= 11; i++) {
    const name = `Zz canale e2e ${String(i).padStart(2, "0")}${i === 11 ? " – Servizi demografici: Anagrafe, Stato civile ed Elettorale del Comune" : ""}`;
    const { widget } = await admin("POST", "/widgets", { name, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" });
    made.widgets.push(widget);
  }
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`;
    made.tenantId = tenantId;
    const now = Date.now();
    const conversation = async (widgetId, age, title, extra = {}) => {
      const cid = id("conv");
      const at = new Date(now - age);
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: widgetId, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, ...extra })}`;
      return { id: cid, at };
    };
    // Requests waiting on two channels that sort last by name: 25 on «10», 15 on «09». They come first, in that order.
    for (let i = 0; i < 25; i++) {
      const c = await conversation(made.widgets[9].id, (i + 1) * MIN, `Richiesta in attesa ${i + 1}`);
      if (i === 0) made.newest = c;
    }
    // On «01»: one whose reason takes more than three lines of the header, and one to answer.
    const reason = Array.from({ length: 14 }, (_, i) => `motivo dettagliato numero ${i + 1} della richiesta allo sportello`).join(", ");
    made.longReason = await conversation(made.widgets[0].id, 40 * MIN, "Richiesta con un motivo lungo", { handoff_reason: reason });
    made.toSend = await conversation(made.widgets[0].id, 35 * MIN, "Richiesta a cui rispondere");
    for (let i = 0; i < 15; i++) await conversation(made.widgets[8].id, (i + 1) * MIN, `Altra richiesta ${i + 1}`);
    // One to open: a long title and a reason, a question and the assistant's answer.
    const long = "Vorrei sapere quali documenti servono per il rinnovo della carta d'identità elettronica di un minore residente all'estero";
    made.open = await conversation(made.widgets[9].id, 30 * MIN, long, { handoff_reason: `${long}, con appuntamento allo sportello` });
    for (const [role, content, after] of [
      ["user", long, 0],
      ["assistant", "Ho passato la richiesta a una persona dell'ufficio.", 1000],
    ]) {
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenantId, conversation_id: made.open.id, role, content, status: "complete", created_at: new Date(made.open.at.getTime() + after) })}`;
    }
    // Resolved: ended at the wait limit after five minutes, its reason only repeating the title.
    const asked = new Date(now - 90 * MIN);
    const ended = new Date(asked.getTime() + 5 * MIN);
    made.resolved = await conversation(made.widgets[9].id, 90 * MIN, "Nessuno mi ha risposto per il certificato di residenza storico", {
      handoff_reason: "nessuno mi ha risposto per il certificato di residenza storico ",
      handoff_resolved_at: ended,
      handoff_expired_at: ended,
      handoff_wait_ended_at: ended,
    });
  });
});

test.afterAll(async ({ request }) => {
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
  for (const w of made.widgets) await request.delete(`/v1/admin/widgets/${w.id}`, { headers: headers() });
  if (made.assistant) await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers: headers() });
});

/**
 * Goes to an address of the Inbox and gives its page once drawn whole and on screen: not the page it replaces, which
 * stays until then (measured too early, it is the old one).
 */
async function inboxAt(page, hash) {
  await page.goto(`/admin/${hash}`);
  // Drawn whole: a page that loads slowly shows early, its «Loading…» above the Inbox until it is done.
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await expect(shown.locator(".ib")).toBeVisible();
  return shown;
}

/** How far the list column and each of its rows run past their width, in pixels (0: nothing hidden sideways). */
const overflow = (shown) =>
  shown.locator(".ib-list").evaluate((list) => ({
    list: list.scrollWidth - list.clientWidth,
    rows: Math.max(0, ...[...list.querySelectorAll(".ib-open, .ib-line3")].map((el) => el.scrollWidth - el.clientWidth)),
    width: list.getBoundingClientRect().width,
  }));

test("the list fits its column and the conversation keeps a readable width, on a laptop and on wide screens", async ({ page }) => {
  await signIn(page);
  const widths = [];
  for (const [width, height] of SCREENS) {
    await page.setViewportSize({ width, height });
    let shown;
    for (const tab of ["waiting", "resolved"]) {
      shown = await inboxAt(page, `#/inbox?tab=${tab}`);
      await expect(shown.locator(".ib-item").first()).toBeVisible();
      const o = await overflow(shown);
      expect(o.list, `${width}: the ${tab} list scrolls sideways`).toBeLessThanOrEqual(0);
      expect(o.rows, `${width}: a ${tab} row runs past the column`).toBeLessThanOrEqual(0);
      if (tab === "waiting") widths.push(o.width);
    }
    // The empty conversation pane says what to do, in its middle.
    await expect(shown.locator(".ib-none")).toContainText("Choose a request on the left.");

    const open = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
    const thread = open.locator(".ib-thread");
    await expect(thread.locator(".ib-msg")).toHaveCount(2);
    const box = await thread.evaluate((el) => {
      const s = getComputedStyle(el);
      const msgs = [...el.querySelectorAll(".ib-msg")].map((m) => m.getBoundingClientRect());
      const input = el.closest(".ib-pane").querySelector(".ib-input").getBoundingClientRect();
      return {
        content: el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight),
        span: Math.max(...msgs.map((r) => r.right)) - Math.min(...msgs.map((r) => r.left)),
        input: input.width,
        pane: el.getBoundingClientRect().width,
      };
    });
    // The question at the left and the answer at the right stay within one readable column; the reply box too.
    expect(box.content, `${width}: the transcript's width`).toBeLessThanOrEqual(COLUMN + 1);
    expect(box.span, `${width}: from the question to the answer`).toBeLessThanOrEqual(COLUMN + 1);
    expect(box.input, `${width}: the reply box`).toBeLessThanOrEqual(COLUMN + 1);
    // Nor narrower than the pane allows: on a wide screen the column is used.
    expect(box.content).toBeGreaterThanOrEqual(Math.min(COLUMN, box.pane - 2 * 18) - 20);
    // The row's title is cut with «…» and whole in its tip.
    const row = open.locator(`.ib-open[href*="${made.open.id}"]`);
    await expect(row.locator(".ib-title")).toHaveAttribute("title", /residente all'estero$/);
  }
  // The list column grows with the screen, within bounds.
  expect(widths[0]).toBeGreaterThanOrEqual(300);
  expect(widths[1]).toBeGreaterThan(widths[0]);
  expect(widths[2]).toBeGreaterThanOrEqual(widths[1]);
  expect(widths[2]).toBeGreaterThan(400);
  expect(widths[2]).toBeLessThanOrEqual(441);
});

test("a reason that only repeats the title gives way to who asked; the channel is one unit on its line, the rest wraps below, in Italian on a laptop", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  const shown = await inboxAt(page, "#/inbox?tab=resolved");
  const row = shown.locator(`.ib-open[href*="${made.resolved.id}"]`);
  // After the request's number.
  await expect(row.locator(".ib-line2")).toHaveText(/^n\. \d+ Persona anonima$/);
  await expect(row.locator(".ib-line3")).toContainText("Nessuno ha risposto in tempo");
  await expect(row.locator(".ib-waited")).toContainText("ha atteso 5");
  // The channel's mark and name are one unit, side by side; the assistant is only in its tip.
  const from = row.locator(".ib-from");
  await expect(from.locator(".ib-dot")).toHaveCount(1);
  await expect(from).toHaveText(made.widgets[9].name);
  await expect(from).toHaveAttribute("title", `${made.widgets[9].name} · ${made.assistant.name}`);
  await expect(row).not.toContainText(made.assistant.name);
  const dot = await from.locator(".ib-dot").boundingBox();
  const name = await from.locator(".ib-from-site").boundingBox();
  expect(Math.abs(dot.y + dot.height / 2 - (name.y + name.height / 2))).toBeLessThan(6);
  // The line is the channel's, even when its name is short: nothing else beside it.
  const line = await row.locator(".ib-line3").boundingBox();
  expect((await from.boundingBox()).width).toBeGreaterThanOrEqual(line.width - 1);
  // How it ended and the wait go below the channel's line; nothing is cut and nothing runs past the column (1.0.51
  // scrolled sideways here).
  const badge = await row.locator(".ib-line3 .badge").first().boundingBox();
  expect(badge.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
  const cut = await row.locator(".ib-line3 > :not(.ib-from)").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
  expect(cut).toEqual([]);
  expect((await overflow(shown)).list).toBeLessThanOrEqual(0);
  expect((await overflow(shown)).rows).toBeLessThanOrEqual(0);
});

test("of many channels only those with requests waiting are in sight; «Channels» says how many there are and lists them all, those first", async ({ page, request }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const all = await (await request.get("/v1/admin/widgets", { headers: headers() })).json();
  expect(all.length).toBeGreaterThan(8);
  const shown = await inboxAt(page, "#/inbox");
  const group = shown.locator(".ib-sites");
  const inSight = group.locator(":scope > .ib-views > .ib-site");
  await expect(inSight.nth(0)).toContainText("Zz canale e2e 10");
  // Each with its number: one with nothing waiting is not in sight.
  expect(await inSight.evaluateAll((els) => els.filter((el) => !el.querySelector(".ib-count")).map((el) => el.textContent))).toEqual([]);
  // A channel's number is of the requests waiting there: said in its tip and to screen readers.
  await expect(inSight.nth(0).locator(".ib-count")).toHaveText("26");
  await expect(inSight.nth(0).locator(".ib-count")).toHaveAttribute("title", "26 waiting");
  await expect(inSight.nth(0).locator(".ib-count")).toHaveAttribute("aria-label", "26 waiting");
  // Its kind, by an icon.
  await expect(inSight.nth(0).locator(".ib-kind")).toHaveAttribute("title", "Website");
  await expect(inSight.nth(0).locator(".ib-kind svg")).toHaveCount(1);
  await expect(inSight.nth(1)).toContainText("Zz canale e2e 09");
  const more = group.locator("details.ib-more");
  // The group's name is one, and says it once.
  await expect(group.locator(".ib-rail-label")).toBeHidden();
  await expect(more.locator("summary")).toHaveText(`Channels (${all.length})`);
  await expect(more).not.toHaveAttribute("open", /.*/);
  await more.locator("summary").click();
  // Every channel once, those with requests waiting first, as in the column.
  const names = await more.locator(".ib-site .ib-view-name").allTextContents();
  expect(names).toHaveLength(all.length);
  expect(new Set(names)).toEqual(new Set(all.map((w) => w.name)));
  const waiting = await inSight.locator(".ib-view-name").allTextContents();
  expect(names.slice(0, waiting.length)).toEqual(waiting);
  await expect(more.locator(".ib-site .ib-count")).toHaveCount(waiting.length);
});

test("a channel chosen in the list of all of them joins the column, marked, after those with requests waiting", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await signIn(page);
  // «Zz … 11» sorts last and has nothing waiting: only in the list.
  const last = made.widgets[10];
  const shown = await inboxAt(page, "#/inbox");
  const more = shown.locator(".ib-sites details.ib-more");
  await more.locator("summary").click();
  await more.locator(".ib-site", { hasText: last.name }).click();
  await expect(page).toHaveURL(new RegExp(`site=${last.id}`));
  const current = page.locator("section.page:not(.pending) .ib-sites > .ib-views > .ib-site.current");
  await expect(current).toHaveText(last.name);
  await expect(current).toBeInViewport({ ratio: 1 });
  await expect(page.locator("section.page:not(.pending) .ib-sites details.ib-more")).not.toHaveAttribute("open", /.*/);
  // Straight from an address too, and in a low window.
  for (const height of [1080, 660]) {
    await page.setViewportSize({ width: 1366, height });
    const direct = await inboxAt(page, `#/inbox?tab=resolved&site=${last.id}`);
    await expect(direct.locator(".ib-sites > .ib-views > .ib-site.current")).toHaveText(last.name);
    await expect(direct.locator(".ib-sites > .ib-views > .ib-site.current")).toBeInViewport({ ratio: 1 });
    expect(await direct.locator(".ib-rail").evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  }
  // With a channel chosen its name leaves the rows: every row would repeat it.
  const other = await inboxAt(page, `#/inbox?site=${made.widgets[9].id}`);
  await expect(other.locator(".ib-item").first()).toBeVisible();
  await expect(other.locator(".ib-item .ib-from-site")).toHaveCount(0);
});

test("requests that start waiting on an idle channel: every number refreshes together, nothing moves, and the channel comes in sight", async ({ page, request }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  const sites = (on) => on.locator(".ib-sites > .ib-views > .ib-site .ib-view-name").allTextContents();
  const before = await sites(shown);
  const idle = made.widgets[10];
  expect(before).not.toContain(idle.name);
  const viewCount = shown.locator('.ib-view[data-view="waiting"] .ib-count');
  const listCount = shown.locator(".ib-listtitle > .muted");
  const menuCount = page.locator('.nav [data-view="inbox"] .nav-count > [aria-hidden="true"]');
  // The organization's number waiting, as the server counts it now. Tests of other files add and close requests of
  // this organization meanwhile, so the page's numbers are held against it, not against a number read before.
  const waitingNow = async () => (await (await request.get("/v1/admin/conversations/counts", { headers: headers() })).json()).waiting;
  const numbers = async () => [await viewCount.textContent(), await listCount.textContent(), await menuCount.textContent(), String(await waitingNow())];
  const agree = async () => new Set(await numbers()).size === 1;
  await expect.poll(agree, { timeout: 30_000 }).toBe(true);
  const ids = [];
  await withTestDatabase(async (sql) => {
    for (let i = 0; i < 3; i++) {
      const cid = id("conv");
      const at = new Date(Date.now() - (i + 1) * 1000);
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: idle.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: `Nuova richiesta ${i + 1}`, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at })}`;
      ids.push(cid);
    }
  });
  try {
    await readAgain(page);
    // Read again: the list shows them, «Channels» counts them, and the view, the list's own number and the
    // menu all say the organization's number now.
    await expect(shown.locator(`.ib-item .ib-open[href*="${ids[0]}"]`)).toHaveCount(1, { timeout: 20_000 });
    await expect(shown.locator(".ib-more > summary .ib-count")).toHaveAttribute("aria-label", "3 waiting");
    await expect.poll(agree, { timeout: 30_000 }).toBe(true);
    // Nothing in the column moved under the pointer.
    expect(await sites(shown)).toEqual(before);
    // The next page drawn (a click, the console still open) brings that channel in sight, after the others, which
    // keep their places.
    await shown.locator('.ib-view[data-view="resolved"]').click();
    const next = page.locator('section.page:not(.pending)[data-route="#/inbox?tab=resolved"]');
    await expect(next.locator(".ib")).toBeVisible();
    expect(await sites(next)).toEqual([...before, idle.name]);
  } finally {
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(ids)}`);
  }
});

test("a filter chosen moves nothing: its panel stays where it was, «Filters (1)» counts it, and the panel names it and takes it away", async ({ page }) => {
  const last = made.widgets[10];
  await signIn(page);
  for (const [width, height] of [[1024, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await inboxAt(page, "#/inbox?tab=waiting");
    // Whichever page is on screen: a choice draws another.
    const shown = page.locator("section.page:not(.pending):not([aria-busy])");
    await shown.getByRole("button", { name: "Filters", exact: true }).click();
    const panel = shown.locator(".ib-filters");
    const channel = panel.getByRole("combobox", { name: "Channel" });
    const before = [await panel.boundingBox(), await channel.boundingBox()];
    await channel.selectOption(last.id);
    await expect(page).toHaveURL(new RegExp(`site=${last.id}`));
    await expect(shown.getByRole("button", { name: "Filters (1)", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(channel).toHaveValue(last.id);
    const after = [await panel.boundingBox(), await channel.boundingBox()];
    // The panel grows downwards by its actions; its top and the field chosen are where they were.
    expect([after[0].x, after[0].y, after[1]], `${width}`).toEqual([before[0].x, before[0].y, before[1]]);
    await panel.getByRole("button", { name: "Clear filters" }).click();
    await expect(page).toHaveURL(/#\/inbox\?tab=waiting$/);
    await expect(shown.getByRole("button", { name: "Filters", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  // Wide, the column of views marks it.
  await page.setViewportSize({ width: 1920, height: 1080 });
  const wide = await inboxAt(page, `#/inbox?tab=waiting&site=${last.id}`);
  await expect(wide.locator(".ib-sites .ib-site.current")).toBeVisible();
});

test("a link to a channel shows «Filters (1)» and lets it go also where there is nothing to choose from", async ({ page }) => {
  await page.route(/\/v1\/admin\/(widgets|assistants)(\?.*)?$/, (r) => r.fulfill({ json: [] }));
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await inboxAt(page, `#/inbox?tab=waiting&site=${made.widgets[10].id}`);
  const shown = page.locator("section.page:not(.pending):not([aria-busy])");
  await shown.getByRole("button", { name: "Filters (1)", exact: true }).click();
  await shown.locator(".ib-filters").getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/#\/inbox\?tab=waiting$/);
  await expect(shown.locator(".ib-filters-btn")).toHaveCount(0);
});

for (const width of [1526, 1280, 1024, 390]) {
  test(`at ${width} px each filter has its name over it and is as wide as the panel`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signIn(page);
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    await shown.getByRole("button", { name: "Filters", exact: true }).click();
    const panel = shown.locator(".ib-filters");
    const room = await panel.boundingBox();
    let under = room.y - 1;
    for (const name of ["Channel", "Assistant"]) {
      const [label, field] = [await panel.locator(".filter-name", { hasText: name }).boundingBox(), await panel.getByRole("combobox", { name }).boundingBox()];
      expect([Math.round(field.x), Math.round(field.width)], name).toEqual([Math.round(room.x), Math.round(room.width)]);
      expect(label.y, name).toBeGreaterThan(under);
      expect(label.y + label.height, name).toBeLessThanOrEqual(field.y);
      under = field.y + field.height;
    }
  });
}

test("the conversation's header: who asks whole, the wait first, a line each with the rest on demand; buttons never over the title, in Italian", async ({ page }) => {
  // At 1920 the details are in the header (wider, they have a column of their own: the next test).
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page, { lang: "it" });
  const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.longReason.id}`);
  const head = shown.locator(".ib-head");
  const person = head.locator(".ib-head-person");
  await expect(person).toHaveText("Persona anonima");
  // The person whole; where from on the same line.
  expect(await person.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const oneLine = (loc) => loc.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
  // The channel's mark goes with its name, as in the rows; the «·» after the person ends their part.
  await expect(head.locator(".ib-head-from")).toHaveText(new RegExp(`^${made.widgets[0].name} · `));
  await expect(head.locator(".ib-head-from .ib-dot")).toHaveCount(1);
  expect(await person.evaluate((el) => getComputedStyle(el, "::after").content)).toBe('"\u00a0·"');
  // The wait first, then the reason: one line, cut, «Mostra tutto» beside it opens it whole.
  const why = head.locator(".ib-head-why");
  await expect(why).toHaveText(/^in attesa da /);
  expect(await oneLine(why)).toBe(1);
  const all = head.getByRole("button", { name: "Mostra tutto" });
  await expect(all).toBeVisible();
  const [w, a] = [await why.boundingBox(), await all.boundingBox()];
  expect(a.x).toBeGreaterThanOrEqual(w.x + w.width - 1);
  expect(Math.abs(a.y + a.height - (w.y + w.height))).toBeLessThan(4);
  await all.click();
  expect(await oneLine(why)).toBeGreaterThan(3);
  await expect(head.getByRole("button", { name: "Mostra meno" })).toHaveAttribute("aria-expanded", "true");
  // A short reason: no «Show all».
  const short = await inboxAt(page, `#/inbox?tab=waiting&c=${made.toSend.id}`);
  await expect(short.locator(".ib-head-all")).toBeHidden();
  // As at 200 % zoom on a 1920 screen: the buttons go under a long title, never over it nor out of their box.
  await page.setViewportSize({ width: 960, height: 540 });
  const zoomed = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
  const layout = await zoomed.locator(".ib-head-top").evaluate((top) => {
    const t = top.querySelector("h2").getBoundingClientRect();
    const a = top.querySelector(".ib-actions").getBoundingClientRect();
    // Those in sight: the third and later are behind «Mostra tutto».
    const buttons = [...top.querySelectorAll(".ib-actions .btn")].filter((b) => b.checkVisibility()).map((b) => b.getBoundingClientRect());
    return {
      overTitle: buttons.some((b) => b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top),
      outOfBox: buttons.some((b) => b.right > a.right + 1 || b.left < a.left - 1),
    };
  });
  expect(layout).toEqual({ overTitle: false, outOfBox: false });
});

test("the header leaves the messages their room: on a 1366 × 768 laptop, at 16 and 20 px text, a line each for the title, the buttons and who asks with why; on a wide screen title and buttons on one row, the name under the buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  // The console's text at 20 px, as with a larger default font size in the browser, in the second pass.
  await page.addInitScript(() => {
    const px = sessionStorage.getItem("e2e-root-px");
    if (px) document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = `${px}px`));
  });
  await signInAs(page, "owner", { lang: "it" });
  for (const [px, width, height] of [
    [16, 1366, 768],
    [20, 1366, 768],
    [16, 1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((v) => sessionStorage.setItem("e2e-root-px", String(v)), px);
    await page.reload();
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${px}px`);
    const m = await shown.locator(".ib-pane").evaluate((pane) => {
      const r = (sel) => pane.querySelector(sel).getBoundingClientRect();
      const t = r(".ib-head-top h2");
      const acts = r(".ib-actions");
      const buttons = [...pane.querySelectorAll(".ib-actions .btn")].map((b) => b.getBoundingClientRect());
      const as = r(".ib-actions .ib-as");
      const line = (sel) => {
        const el = pane.querySelector(sel);
        return Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || "0") || 0);
      };
      return {
        besideTitle: acts.left >= t.right - 1 && acts.top < t.bottom,
        buttonRows: new Set(buttons.map((b) => Math.round(b.top))).size,
        nameUnderButtons: as.top >= Math.max(...buttons.map((b) => b.bottom)) - 1 && as.left >= t.right - 1,
        metaLines: Math.round(r(".ib-head-meta").height / r(".ib-head-person").height),
        whyLines: line(".ib-head-why"),
        head: Math.round(r(".ib-head").height),
        row: Math.round(r(".ib-head-top").height),
        rowSpare: Math.round(r(".ib-head-top").bottom - Math.max(t.bottom, acts.bottom)),
        info: Math.round(r(".ib-head-info").height),
        thread: Math.round(r(".ib-thread").height),
        send: r('.ib-tools [type="submit"]').bottom <= innerHeight,
        // The wait and the reason on one line, the «·» between them.
        dot: getComputedStyle(pane.querySelector(".ib-head-wait"), "::after").visibility,
      };
    });
    // The Inbox fills the window and stays where it is: the page scrolls only for a menu taller than the window.
    await expectPageStays(page, shown, { ...STAYS, label: `${width}, ${px} px` });
    // On a laptop the conversation is narrow for its text (inbox.css, under 44rem): the title on one line, the buttons in
    // a row under it, the rest behind «Mostra tutto» at the title's end.
    if (width === 1366) {
      expect(m, `${px} px`).toMatchObject({ besideTitle: false, whyLines: 1, send: true });
      await expect(shown.locator(".ib-as")).toBeHidden();
      if (px === 16) expect(m.buttonRows, "the buttons in one row").toBe(1);
      expect(m.head, `${px} px`).toBeLessThanOrEqual(px === 16 ? 124 : 190);
      expect(m.thread, `${px} px`).toBeGreaterThanOrEqual(px === 16 ? 330 : 200);
      continue;
    }
    // Wider: the title's row, then a line for who and one for why, nothing more.
    expect(m, `${width}`).toMatchObject({ besideTitle: true, nameUnderButtons: true, metaLines: 1, whyLines: 1, send: true, dot: "visible" });
    expect(m.rowSpare, `${px} px: the title's row ends with the title or the buttons`).toBeLessThanOrEqual(2);
    expect(m.head, `${px} px: nothing but the row and the two lines`).toBeLessThanOrEqual(m.row + m.info + 32);
    expect(m.thread, `${px} px`).toBeGreaterThanOrEqual(240);
  }
  // The buttons get their room before the title grows: side by side as soon as the title keeps 12em beside them (in a
  // window where the title alone could take the rest).
  await page.setViewportSize({ width: 1680, height: 900 });
  const wider = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
  const row = await wider.locator(".ib-pane").evaluate((pane) => {
    const fs = parseFloat(getComputedStyle(pane.querySelector(".ib-head-top h2")).fontSize);
    const room = pane.querySelector(".ib-head-top").getBoundingClientRect().width - 12 * fs - 12;
    const buttons = [...pane.querySelectorAll(".ib-actions .btn")].map((b) => b.getBoundingClientRect());
    return { need: Math.ceil(buttons.reduce((sum, b) => sum + b.width, 0) + 6 * (buttons.length - 1)), room: Math.floor(room), inRow: buttons.every((b) => Math.abs(b.top - buttons[0].top) < 2) };
  });
  expect(row.need, "room for the buttons beside 12em of title").toBeLessThanOrEqual(row.room);
  expect(row.inRow, "the buttons side by side").toBe(true);
});

for (const frame of [false, true]) {
  test(`the Inbox stays where it is while the page scrolls for the menu, with the frame ${frame ? "on" : "off"}, short and long organization name`, async ({ page, request }) => {
    test.slow();
    const setFrame = async (enabled) => expect((await request.patch("/v1/admin/settings/console-frame", { headers: headers(), data: { enabled } })).status()).toBe(200);
    let tenantName = "Comune di Esempio";
    await page.route("**/v1/admin/me", async (route) => {
      const res = await route.fetch();
      return route.fulfill({ response: res, json: { ...(await res.json()), tenantName, tenantNameFromSetup: false } });
    });
    await setFrame(frame);
    try {
      await signInAs(page, "owner", { lang: "it" });
      for (tenantName of ["Comune di Esempio", "Comune di Esempio della Val Lunga e delle Colline di Levante"]) {
        await page.reload();
        const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
        await expect(page.locator(".side .who .place")).toHaveText(tenantName);
        for (const [width, height] of [[1366, 768], [1526, 790], [1093, 614], [2576, 1300]]) {
          await page.setViewportSize({ width, height });
          await expectPageStays(page, shown, { ...STAYS, label: `${width}x${height}, «${tenantName}»` });
        }
      }
    } finally {
      await setFrame(false);
    }
  });
}

test("on a 2560 screen the request's details have a column beside the conversation, said once; narrower they are in the header", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await signIn(page, { lang: "it" });
  const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.longReason.id}`);
  const details = shown.locator(".ib-details");
  await expect(details).toBeVisible();
  await expect(details.locator("h3")).toHaveText("Dettagli");
  await expect(details.locator("dt")).toHaveText(["Richiesta", "Chi chiede", "Canale", "Assistente", "Stato", "Motivo"]);
  const dd = details.locator("dd");
  await expect(dd.nth(0)).toHaveText(/^n\. \d+$/);
  await expect(dd.nth(1)).toHaveText("Persona anonima");
  await expect(dd.nth(2)).toHaveText(made.widgets[0].name);
  await expect(dd.nth(3)).toHaveText(made.assistant.name);
  await expect(dd.nth(4)).toHaveText(/^in attesa da /);
  // The reason whole, nothing cut.
  await expect(dd.nth(5)).toContainText("numero 14 della richiesta");
  expect(await dd.nth(5).evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  // Said once: the header keeps the title, the buttons and the name.
  await expect(shown.locator(".ib-head-info")).toBeHidden();
  // The conversation keeps its column of readable width, beside the details.
  const thread = await shown.locator(".ib-thread").boundingBox();
  const side = await details.boundingBox();
  expect(thread.x + thread.width).toBeLessThanOrEqual(side.x + 1);
  expect((await shown.locator(".ib-input").boundingBox()).width).toBeLessThanOrEqual(COLUMN + 1);
  // At 1920 the pane holds the conversation only: the details go back to the header, the reason cut with «Show all».
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(details).toBeHidden();
  await expect(shown.locator(".ib-head-info")).toBeVisible();
  await expect(shown.locator(".ib-head-all")).toBeVisible();
});

test("with nothing open in Waiting, the request waiting longest is a click away, and its heading takes the focus", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  // The list is oldest first: its first row.
  const first = await shown.locator(".ib-open").first().getAttribute("href");
  const offer = shown.locator(".ib-none").getByRole("link", { name: "Open the one waiting longest" });
  await expect(offer).toHaveAttribute("href", first);
  await offer.click();
  await expect(page.locator(`section.page:not(.pending)[data-route="${first}"] .ib-head h2`)).toBeFocused();
  // Not in a view of requests no longer waiting (Resolved holds this file's resolved one).
  const resolved = await inboxAt(page, "#/inbox?tab=resolved");
  await expect(resolved.locator(".ib-item").first()).toBeVisible();
  await expect(resolved.locator(".ib-none")).toBeVisible();
  await expect(resolved.locator(".ib-none .btn")).toBeHidden();
});

test("the focus follows the work: the heading of a request opened with Enter, «Change» after saving the name, the reply box after sending", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInAs(page, "owner");
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  await shown.locator(`.ib-open[href*="${made.toSend.id}"]`).focus();
  await page.keyboard.press("Enter");
  const open = page.locator(`section.page:not(.pending)[data-route="#/inbox?tab=waiting&c=${made.toSend.id}"]`);
  await expect(open.locator(".ib-head h2")).toBeFocused();
  // The name line, under the buttons: «· Change» on the name's line.
  const as = open.locator(".ib-as");
  await expect(as).toContainText("The person sees");
  // One line at 1920: not held to the buttons' width, where «· Change» went alone onto a second line.
  const oneLine = await as.evaluate((line) => line.getBoundingClientRect().height < 1.8 * line.querySelector(".ib-link").getBoundingClientRect().height);
  expect(oneLine).toBe(true);
  // In its dialog: Cancel and Save at its foot; typed and not saved, Escape asks first.
  await as.locator(".ib-link").click();
  const dlg = page.locator("dialog[open]", { hasText: "Your name in replies" });
  await expect(dlg.locator(".row.end .btn")).toHaveText(["Cancel", "Save"]);
  await expect(dlg.locator(".row.end .btn.primary")).toHaveText("Save");
  await dlg.locator('input[name="publicName"]').fill("Anna");
  await page.keyboard.press("Escape");
  const ask = page.locator("dialog[open]", { hasText: "Save your changes before leaving?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(dlg).toBeVisible();
  // Saved with Enter: the line is drawn again with the name and «Change» keeps the focus.
  await dlg.locator('input[name="publicName"]').press("Enter");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(open.locator(".ib-as")).toContainText("The person sees you as Anna");
  await expect(open.locator(".ib-as .ib-link")).toBeFocused();
  const together = await open.locator(".ib-as").evaluate((line) => {
    const text = line.firstChild;
    const r = document.createRange();
    r.setStart(text, text.length - 1);
    r.setEnd(text, text.length);
    return Math.abs(r.getBoundingClientRect().top - line.querySelector(".ib-link").getBoundingClientRect().top) < 4;
  });
  expect(together).toBe(true);
  // Sent with Ctrl+Enter: taken over and still open, in the same list; the reply box keeps the focus.
  const input = open.locator(".ib-input");
  await input.fill("Buongiorno, me ne occupo io.");
  await input.press("Control+Enter");
  await expect(page).toHaveURL(new RegExp(`#/inbox\\?tab=waiting&c=${made.toSend.id}$`));
  await expect(page.locator(`section.page:not(.pending)[data-route="#/inbox?tab=waiting&c=${made.toSend.id}"] .ib-input`)).toBeFocused();
});

test("«Unanswered after» in its dialog: Cancel and Save at its foot; a number typed and not saved asks first, Cancel drops it", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  const opener = shown.locator(".ib-rail-foot button", { hasText: "Unanswered after" });
  await opener.click();
  const dlg = page.locator("dialog[open]", { hasText: "goes to Unanswered" });
  await expect(dlg.locator(".row.end .btn")).toHaveText(["Cancel", "Save"]);
  await expect(dlg.locator(".row.end .btn.primary")).toHaveText("Save");
  const hours = dlg.getByRole("spinbutton", { name: "Hours" });
  const before = await hours.inputValue();
  await hours.fill(String(Number(before) + 1));
  await page.keyboard.press("Escape");
  const ask = page.locator("dialog[open]", { hasText: "Save your changes before leaving?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(dlg).toBeVisible();
  // Cancel is the choice to drop it: closed, nothing saved.
  await dlg.locator(".row.end .btn", { hasText: "Cancel" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await opener.click();
  await expect(page.locator("dialog[open]", { hasText: "goes to Unanswered" }).getByRole("spinbutton", { name: "Hours" })).toHaveValue(before);
  await page.keyboard.press("Escape");
});

test("a link to a request brings its row into sight in the list", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  // The newest request waiting: at the end of a list sorted by the longest wait.
  const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.newest.id}`);
  await expect
    .poll(() =>
      shown.locator(".ib-list").evaluate((list) => {
        const l = list.getBoundingClientRect();
        const r = list.querySelector(".ib-item.current").getBoundingClientRect();
        return { scrolls: list.scrollHeight > list.clientHeight, inSight: r.top >= l.top - 1 && r.bottom <= l.bottom + 1 };
      }),
    )
    .toEqual({ scrolls: true, inSight: true });
});

/** A request inserted for one test (waiting unless `extra` says otherwise), deleted by `drop`. */
async function oneRequest(widget, age, title, extra = {}) {
  const cid = id("conv");
  const at = new Date(Date.now() - age);
  await withTestDatabase((sql) => sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, ...extra })}`);
  return cid;
}
/**
 * Deletes a test's requests, at its end. The console open on them keeps reading them (the request's stream, its
 * messages, the channel's state while a text is on its way): it is closed first, so none of its reads lands after they
 * are gone, as a 404 in its console.
 */
const drop = async (ids) => {
  await open?.close();
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(ids)}`);
};

test("the link to the request waiting longest keeps the focus across refreshes, its address following the oldest", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  const offer = shown.locator(".ib-none").getByRole("link", { name: "Open the one waiting longest" });
  await offer.focus();
  // An older one starts waiting: once the list is read again the link leads to it, and the focus has not moved.
  const older = await oneRequest(made.widgets[9], 30 * 24 * 60 * MIN, "La richiesta più vecchia");
  try {
    await readAgain(page);
    await expect(offer).toHaveAttribute("href", new RegExp(`c=${older}`), { timeout: 20_000 });
    await expect(offer).toBeFocused();
    // And through the next one.
    await readAgain(page);
    await page.waitForTimeout(300);
    await expect(offer).toBeFocused();
  } finally {
    await drop([older]);
  }
});

test("Take over keeps the request open, in its list, with the focus in the reply box", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInAs(page, "owner");
  const cid = await oneRequest(made.widgets[9], 2 * MIN, "Richiesta da prendere in carico");
  try {
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
    await shown.locator(".ib-actions").getByRole("button", { name: "Take over" }).click();
    await expect(page).toHaveURL(new RegExp(`#/inbox\\?tab=waiting&c=${cid}$`));
    await expect(page.locator(`section.page:not(.pending)[data-route="#/inbox?tab=waiting&c=${cid}"] .ib-input`)).toBeFocused();
  } finally {
    await drop([cid]);
  }
});

test("a request asked with the chat's button before writing anything: said in its row and its heading, and its pane says the person has not written yet; on a laptop and on a phone at 20 px", async ({ page }) => {
  // No title (it comes from the first message) and no message: the person pressed «Parla con un operatore» at once.
  // On a channel of their own in the list, so the rows are among the few there.
  const ids = [await oneRequest(made.widgets[3], 3 * MIN, null), await oneRequest(made.widgets[3], 4 * MIN, null)];
  const site = made.widgets[3].id;
  const asked = "Una persona chiede di parlare con un operatore";
  try {
    await phoneAt(page, 20);
    for (const [size, cid] of [
      [{ width: 390, height: 844 }, ids[0]],
      [{ width: 1366, height: 768 }, ids[1]],
    ]) {
      const what = `${size.width} × ${size.height}`;
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      // The row, in the list (a phone shows the list alone).
      const list = await inboxAt(page, `#/inbox?tab=waiting&site=${site}`);
      await expect(list.locator(`.ib-open[href$="c=${cid}"] .ib-title`), what).toHaveText(asked);
      const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${site}&c=${cid}`);
      await expect(shown.locator(".ib-head h2"), what).toHaveText(asked);
      await expect(shown.locator(".ib-thread .ib-empty"), what).toHaveText("La persona non ha ancora scritto nulla.");
      await expect(shown.locator(".ib-thread .ib-empty"), what).toBeInViewport();
      await expect(shown.locator(".ib-input"), what).toBeVisible();
    }
  } finally {
    await drop(ids);
  }
});

test("the channels' order comes from every request waiting, not from those a search found", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  // First opened with a search that finds only «01»'s request: the order is not set from it.
  const searched = await inboxAt(page, `#/inbox?tab=waiting&q=${encodeURIComponent("Richiesta con un motivo lungo")}`);
  await expect(searched.locator(".ib-item")).toHaveCount(1);
  const all = await inboxAt(page, "#/inbox?tab=waiting");
  await expect(all.locator(".ib-sites > .ib-views > .ib-site .ib-view-name").first()).toHaveText(made.widgets[9].name);
  await expect(all.locator(".ib-sites > .ib-views > .ib-site .ib-view-name").nth(1)).toHaveText(made.widgets[8].name);
});

test("whoever signs in next in the same tab gets the channels in the order of the requests waiting now, not the one kept for whoever signed out", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const names = (on) => on.locator(".ib-sites > .ib-views > .ib-site .ib-view-name").allTextContents();
  const before = await names(await inboxAt(page, "#/inbox?tab=waiting"));
  const idle = made.widgets[10];
  expect(before).not.toContain(idle.name);
  const ids = [await oneRequest(idle, 1000, "Nuova richiesta 1"), await oneRequest(idle, 2000, "Nuova richiesta 2"), await oneRequest(idle, 3000, "Nuova richiesta 3")];
  try {
    await page.locator("details.account summary").click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator(".login")).toBeVisible();
    const form = await adminKeyForm(page);
    await form.locator("input").fill(seed().adminKey);
    await form.locator('button[type="submit"]').click();
    await expect(title(page)).toBeVisible();
    // In the same page (no reload): the order is set afresh, the three requests putting the channel third.
    await page.evaluate(() => (location.hash = "#/inbox?tab=waiting"));
    const shown = page.locator('section.page:not(.pending)[data-route="#/inbox?tab=waiting"]');
    await expect(shown.locator(".ib")).toBeVisible();
    expect((await names(shown)).slice(0, 3)).toEqual([made.widgets[9].name, made.widgets[8].name, idle.name]);
  } finally {
    await drop(ids);
  }
});

test("across 1280 px and back: the column of views, a panel behind the list's title, and the column again", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widgets[9].id}`);
  const rail = shown.locator(".ib-rail");
  await expect(rail).toBeVisible();
  await expect(shown.locator(".ib-views-btn")).toHaveCount(0);
  // Half the screen: the views are behind the title, whose button opens them; a wider window takes them back.
  await page.setViewportSize({ width: 960, height: 1080 });
  await expect(rail).toBeHidden();
  await shown.locator(".ib-views-btn").click();
  await expect(rail).toBeVisible();
  await expect(rail.locator(".ib-sites .ib-site.current")).toContainText(made.widgets[9].name);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(shown.locator(".ib-views-btn")).toHaveCount(0);
  await expect(shown.locator(".ib-listtitle h2")).toHaveText("Waiting");
  await expect(rail).toBeVisible();
  const place = await shown.locator(".ib").evaluate((ib) => {
    const [box, r, l] = [ib, ib.querySelector(".ib-rail"), ib.querySelector(".ib-listpane")].map((el) => el.getBoundingClientRect());
    return { first: Math.abs(r.left - box.left) <= 2, beside: Math.abs(l.left - r.right) <= 1, tall: Math.abs(r.height - box.height) <= 3 };
  });
  expect(place).toEqual({ first: true, beside: true, tall: true });
});

test("the header's reason in its own direction, its first words in sight; «Show all» as soon as anything on the two lines is cut", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  const reason = "يريد الشخص تجديد بطاقة الهوية لابنه المقيم في الخارج ويسأل عن الموعد في المكتب وعن الوثائق المطلوبة والرسوم وأوقات العمل";
  const rtl = await oneRequest(made.widgets[0], 20 * MIN, "أريد تجديد بطاقة الهوية", { handoff_reason: reason });
  // A short title and no reason, on the channel with the long name: only where from is cut.
  const longFrom = await oneRequest(made.widgets[10], 21 * MIN, "Orari");
  try {
    let shown = await inboxAt(page, `#/inbox?tab=waiting&c=${rtl}`);
    const r = await shown.locator(".ib-head-reason").evaluate((el) => {
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      range.setStart(el.firstChild, 0);
      range.setEnd(el.firstChild, el.firstChild.data.indexOf(" "));
      const word = range.getBoundingClientRect();
      return { dir: getComputedStyle(el).direction, cut: el.scrollWidth > el.clientWidth + 1, firstInSight: word.width > 0 && word.left >= box.left - 1 && word.right <= box.right + 1 };
    });
    expect(r).toEqual({ dir: "rtl", cut: true, firstInSight: true });
    await expect(shown.locator(".ib-head-all")).toBeVisible();
    // In a laptop's short header where from is behind «Mostra tutto», which is there though nothing in sight is cut.
    shown = await inboxAt(page, `#/inbox?tab=waiting&c=${longFrom}`);
    await expect(shown.locator(".ib-head-from")).toBeHidden();
    await expect(shown.locator(".ib-head-all")).toBeVisible();
    await page.setViewportSize({ width: 1680, height: 900 });
    await expect(shown.locator(".ib-head-from")).toBeVisible();
    const cut = await shown.locator(".ib-head-lines").evaluate((lines) => {
      const over = (el) => el.scrollWidth > el.clientWidth + 1;
      return { from: over(lines.querySelector(".ib-head-from")), why: [...lines.querySelectorAll(".ib-head-why > span")].some(over) };
    });
    expect(cut).toEqual({ from: true, why: false });
    await expect(shown.locator(".ib-head-all")).toBeVisible();
  } finally {
    await drop([rtl, longFrom]);
  }
});

/** A phone of 390 × 844 with the console's text at 20 px, as with a larger default font size. */
async function phoneAt20(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = "20px")));
  await signIn(page, { lang: "it" });
}

test("on a phone at 20 px the reason takes its own line under the wait, most of the header's width, its first words in sight, in Arabic and in Italian", async ({ page }) => {
  await phoneAt20(page);
  const reasons = [
    "يريد الشخص تجديد بطاقة الهوية لابنه المقيم في الخارج ويسأل عن الموعد في المكتب وعن الوثائق المطلوبة",
    "La persona vuole rinnovare la carta d'identità del figlio residente all'estero e chiede quali documenti servono",
  ];
  const ids = [];
  for (const [i, reason] of reasons.entries()) ids.push(await oneRequest(made.widgets[0], (208 + i) * MIN, "Carta d'identità", { handoff_reason: reason }));
  try {
    for (const [i, cid] of ids.entries()) {
      const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("20px");
      const r = await shown.locator(".ib-head").evaluate((head) => {
        const el = head.querySelector(".ib-head-reason");
        const wait = head.querySelector(".ib-head-wait").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const range = document.createRange();
        range.setStart(el.firstChild, 0);
        range.setEnd(el.firstChild, el.firstChild.data.indexOf(" "));
        const word = range.getBoundingClientRect();
        const s = getComputedStyle(head.querySelector(".ib-head-info"));
        return {
          dir: getComputedStyle(el).direction,
          cut: el.scrollWidth > el.clientWidth + 1,
          under: box.top >= wait.bottom - 1,
          // No «·» left at the end of the wait's line.
          dot: getComputedStyle(head.querySelector(".ib-head-wait"), "::after").visibility,
          firstInSight: word.width > 0 && word.left >= box.left - 1 && word.right <= box.right + 1,
          // Of the header's width for text (inside its padding).
          share: box.width / (head.querySelector(".ib-head-info").clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)),
        };
      });
      expect(r, reasons[i]).toMatchObject({ dir: i ? "ltr" : "rtl", cut: true, under: true, firstInSight: true, dot: "hidden" });
      expect(r.share, reasons[i]).toBeGreaterThanOrEqual(0.6);
      await expect(shown.locator(".ib-head-all")).toBeVisible();
    }
  } finally {
    await drop(ids);
  }
});

/** Two to fourteen messages, ending in a short answer, a long question, a very long answer: the page a little or much taller than the screen. */
const Q = "Una domanda sulla carta d'identità di mio figlio che vive all'estero, con i documenti da portare";
const A = "Ho passato la richiesta a una persona dell'ufficio: ti risponderà qui appena possibile.";
async function withMessages(cid, texts) {
  await withTestDatabase(async (sql) => {
    for (const [i, content] of texts.entries()) {
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: i % 2 ? "assistant" : "user", content, status: "complete", created_at: new Date(Date.now() - 200 * MIN + i * 1000) })}`;
    }
  });
  return cid;
}

/**
 * A phone of 390 × 844 with the console's text at `px`, as with a larger default font size (set again at each reload);
 * signed in as an Owner (a person, with a name the people who write see), or with the admin key.
 */
async function phoneAt(page, px, { key = false } = {}) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const px = sessionStorage.getItem("e2e-root-px");
    if (px) document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = `${px}px`));
  });
  await (key ? signIn(page, { lang: "it" }) : signInAs(page, "owner", { lang: "it" }));
  await textAt(page, px);
}
async function textAt(page, px) {
  await page.evaluate((v) => sessionStorage.setItem("e2e-root-px", String(v)), px);
  await page.reload();
  await expect(page.locator("section.page:not(.pending)")).toBeAttached();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${px}px`);
}

/**
 * An open request on a phone: the row under the bar (whole, the way back, the title on two lines at most and the main
 * action in it, under the title), the newest message (its start between the row and the reply box; whole, or starting just under the row when it is
 * taller than the room) and where the focus is. In a short window (held sideways) the row scrolls away and the room
 * starts under the bar.
 */
const phoneView = (section) => {
  const bar = document.querySelector(".mobilebar").getBoundingClientRect().bottom;
  const row = section.querySelector(".ib-head-top");
  const r = row.getBoundingClientRect();
  const sticks = getComputedStyle(row).position === "sticky";
  const top = sticks ? r.bottom : bar;
  const h2 = row.querySelector("h2");
  const inRow = (el) => {
    const b = el?.getBoundingClientRect();
    return !!b && b.width > 0 && b.top >= r.top - 0.5 && b.bottom <= r.bottom + 0.5 && b.left >= r.left - 0.5 && b.right <= r.right + 0.5;
  };
  const last = [...section.querySelectorAll(".ib-thread .ib-msg")].at(-1).getBoundingClientRect();
  const form = section.querySelector(".ib-composer").getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(section.querySelector(".ib-thread")).rowGap);
  const room = form.top - top - gap;
  return {
    rowSticks: sticks,
    rowWhole: r.top >= bar - 0.5 && r.bottom < form.top,
    rowParts: inRow(row.querySelector(".ib-back")) && inRow(h2) && inRow(row.querySelector(".ib-main")),
    twoLinesAtMost: Math.round(h2.getBoundingClientRect().height / parseFloat(getComputedStyle(h2).lineHeight)) <= 2,
    mainUnder: row.querySelector(".ib-main").getBoundingClientRect().top >= h2.getBoundingClientRect().bottom - 0.5,
    newestStarts: last.top >= top - 0.5 && last.top <= form.top - 2 * gap,
    newestWhole: last.top >= top - 0.5 && last.bottom <= form.top + 0.5,
    justUnder: Math.abs(last.top - (top + gap)) <= 1.5,
    taller: last.height > room,
    y: Math.round(scrollY),
    titleFocused: document.activeElement === h2,
  };
};
/**
 * The newest message in sight as the open rule places it: whole, or from its start just under the row when taller (under
 * the bar in a short window, where the row scrolls away).
 */
const expectNewest = (v, what) => {
  expect(v, what).toMatchObject(v.rowSticks ? { rowWhole: true, rowParts: true, twoLinesAtMost: true, mainUnder: true, newestStarts: true } : { newestStarts: true });
  if (v.taller) expect(v.justUnder, `${what}: taller than the room, starts just under the row`).toBe(true);
  else expect(v.newestWhole, `${what}: whole`).toBe(true);
};

test("on a phone a request opens at its newest message under a row that stays in sight, at 16 and 20 px: whole, or from its start when taller than the room; the title has the focus and Tab reaches the action in place", async ({ page }) => {
  test.setTimeout(180_000);
  const threads = {
    two: [Q, A],
    three: [Q, A, Q],
    fourteen: Array.from({ length: 14 }, (_, i) => (i % 2 ? A : Q)),
    "a very long answer": [Q, Array(30).fill(A).join(" ")],
    "a long question, a short answer": [[Q, Q, Q, Q].join(" "), "Sì, certo."],
    "a question of six lines": [Q, A, Q, A, [Q, Q].join(" ")],
  };
  const ids = {};
  let n = 0;
  for (const [k, texts] of Object.entries(threads)) ids[k] = await withMessages(await oneRequest(made.widgets[0], (208 + n++) * MIN, `Carta d'identità di un minore residente all'estero (${k})`, { handoff_reason: "Rinnovo della carta d'identità di un minore" }), texts);
  try {
    await phoneAt(page, 20);
    for (const px of [20, 16]) {
      if (px !== 20) await textAt(page, px);
      for (const [k, cid] of Object.entries(ids)) {
        const list = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widgets[0].id}`);
        await list.locator(`.ib-open[href*="c=${cid}"]`).click();
        const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route*="c=${cid}"]`);
        await expect(shown.locator(".ib-head-top h2")).toBeFocused();
        const v = await shown.evaluate(phoneView);
        expectNewest(v, `${px} px, ${k}`);
        if (k === "a very long answer" || k === "a question of six lines") expect(v.taller || v.newestWhole, `${px} px, ${k}`).toBe(true);
        if (k === "a very long answer") expect(v.taller, `${px} px: the very long answer is taller than the room`).toBe(true);
        if (k === "fourteen") {
          // Tab from the title goes to the main action, under it: the page does not move.
          await page.keyboard.press("Tab");
          await expect(shown.locator(".ib-head-top .ib-main")).toBeFocused();
          await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Prendi in carico");
          expect(await page.evaluate(() => Math.round(scrollY)), `${px} px: Tab moved the page`).toBe(v.y);
        }
      }
    }
    // The other buttons in the row too, as far as it has room; the name under it, scrolling with who asks and why.
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${ids.two}`);
    await expect(shown.locator(".ib-head-top .ib-buttons > .btn").filter({ visible: true })).toHaveText(["Prendi in carico", "Trasferisci a…"]);
    await expect(shown.locator(".ib-head-top .row-more")).toBeVisible();
    await expect(shown.locator(".ib-head-rest .ib-as")).toBeVisible();
  } finally {
    await drop(Object.values(ids));
  }
});

test("on a phone, opened from another page while the request loads slowly, it opens at its newest message too; on a laptop at 20 px «Invia» is in sight", async ({ page }) => {
  const cid = await withMessages(await oneRequest(made.widgets[0], 230 * MIN, "Carta d'identità lenta", { handoff_reason: "Rinnovo della carta d'identità di un minore" }), [Q, A, Q, A, [Q, Q].join(" ")]);
  try {
    await phoneAt(page, 20);
    const slowly = async () => {
      await page.goto("/admin/#/overview");
      await expect(page.locator("section.page:not(.pending):not([aria-busy])[data-route='#/overview']")).toBeAttached();
      // The request's own reads take 700 ms: the page shows early, with «Loading…» above it, and moves when done.
      // Its event streams are not reads and go on at once.
      await page.route(/\/v1\/admin\/conversations\//, async (route) => {
        if (!/\/events(\?|$)/.test(route.request().url())) await new Promise((r) => setTimeout(r, 700));
        await route.continue();
      });
      await page.goto(`/admin/#/inbox?tab=waiting&c=${cid}`);
      await expect(page.locator(".loading")).toBeVisible();
      const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&c=${cid}"]`);
      await expect(shown.locator(".ib-thread .ib-msg").last()).toBeAttached({ timeout: 15_000 });
      // A read still held (a refresh after the first) finishes before the route goes.
      await page.unroute(/\/v1\/admin\/conversations\//, { behavior: "wait" });
      return shown;
    };
    expectNewest(await (await slowly()).evaluate(phoneView), "slowly from the Overview");
    // A reload of the request: the same.
    await page.reload();
    const again = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&c=${cid}"]`);
    await expect(again.locator(".ib-thread .ib-msg").last()).toBeAttached();
    expectNewest(await again.evaluate(phoneView), "reloaded");
    // A laptop at 20 px: the reply box and «Invia» in sight, the page not scrolled, once the slow load is done.
    await page.setViewportSize({ width: 1366, height: 768 });
    const shown = await slowly();
    const m = await shown.evaluate((section) => ({
      send: section.querySelector('.ib-tools [type="submit"]').getBoundingClientRect().bottom <= innerHeight,
      scrolled: scrollY,
    }));
    expect(m).toEqual({ send: true, scrolled: 0 });
  } finally {
    await drop([cid]);
  }
});

test("a phone turned, or a window made wider or narrower across 900 px, keeps what the reader was at: the newest message, or the message they were reading", async ({ page }) => {
  const cid = await withMessages(await oneRequest(made.widgets[0], 240 * MIN, "Carta d'identità da girare", { handoff_reason: "Rinnovo della carta d'identità di un minore" }), Array.from({ length: 14 }, (_, i) => (i % 2 ? A : Q)));
  try {
    await phoneAt(page, 20);
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
    expectNewest(await shown.evaluate(phoneView), "opened");
    for (const [w, h] of [[844, 390], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      await expect.poll(() => shown.evaluate((s) => [...s.querySelectorAll(".ib-thread .ib-msg")].at(-1).getBoundingClientRect().bottom <= s.querySelector(".ib-composer").getBoundingClientRect().top + 0.5), `${w} × ${h}`).toBe(true);
      expectNewest(await shown.evaluate(phoneView), `turned to ${w} × ${h}`);
    }
    // The fourth message just under the row, as a reader leaves it.
    const fourth = shown.locator(".ib-thread .ib-msg").nth(3);
    const under = () =>
      fourth.evaluate((m) => {
        const pane = m.closest(".ib-pane");
        const thread = m.closest(".ib-thread");
        const own = getComputedStyle(thread).overflowY !== "visible";
        const row = pane.querySelector(".ib-head-top");
        const sticks = getComputedStyle(row).position === "sticky";
        const top = own ? thread.getBoundingClientRect().top : sticks ? row.getBoundingClientRect().bottom : document.querySelector(".mobilebar").getBoundingClientRect().bottom;
        return Math.round(m.getBoundingClientRect().top - top);
      });
    // Scrolled as a reader does, and seen by the page (its scroll event comes with the next frame) before it turns: a
    // turn in the same frame would find what the reader was at noted before the scroll.
    await fourth.evaluate(async (m) => {
      const row = m.closest(".ib-pane").querySelector(".ib-head-top");
      scrollBy(0, m.getBoundingClientRect().top - row.getBoundingClientRect().bottom - 30);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    const at = await under();
    expect(Math.abs(at - 30)).toBeLessThanOrEqual(1);
    for (const [w, h] of [[844, 390], [1024, 768], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      await expect.poll(under, `${w} × ${h}: the message read stays where it was`).toBeGreaterThanOrEqual(at - 2);
      expect(await under(), `${w} × ${h}`).toBeLessThanOrEqual(at + 2);
    }
    // Back on a phone: the main action first and what the row has no room for behind «⋯»; wider, the buttons are together
    // beside the title.
    await expect(shown.locator(".ib-head-top .ib-buttons > .btn").filter({ visible: true })).toHaveText(["Prendi in carico", "Trasferisci a…"]);
    await expect(shown.locator(".ib-head-top .row-more")).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(shown.locator(".ib-head-top .row-more")).toHaveCount(0);
    await expect(shown.locator(".ib-head-top .ib-buttons .btn")).toHaveText(["Prendi in carico", "Trasferisci a…", "Segna come risolta"]);
    await expect(shown.locator(".ib-head-rest")).toBeEmpty();
  } finally {
    await drop([cid]);
  }
});

test("on a phone a channel conversation's refresh does not move the page after it opened at its newest reply's start, a few pixels short of the end", async ({ page, request }) => {
  test.setTimeout(150_000);
  const api = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), data });
    expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
    return res.json();
  };
  const until = async (what, read) => {
    for (let i = 0; i < 100; i++) {
      const v = await read();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`still no ${what}`);
  };
  const widgetId = (await api("POST", "/widgets", { kind: "channel", assistantId: made.assistant.id, name: `Zz canale phone ${Date.now().toString(36)}`, defaultLocale: "it", theme: { privacyUrl: "https://www.example.com/privacy" } })).widget.id;
  try {
    await api("PUT", `/widgets/${widgetId}/channel`, { provider: "simulator", settings: {} });
    await api("POST", `/widgets/${widgetId}/resume`);
    const from = "+390000000914";
    await api("POST", `/widgets/${widgetId}/channel/simulate`, { from, text: "Vorrei parlare con una persona" });
    const cid = await until("conversation", async () => (await api("GET", `/channels/threads?address=${encodeURIComponent(from)}`)).items.find((t) => t.widgetId === widgetId)?.conversationId);
    const reply = async (lines) => {
      const content = Array.from({ length: lines }, (_, i) => `Riga ${i + 1} della risposta`).join("\n");
      await api("POST", `/conversations/${cid}/reply`, { content });
      await until("the reply sent", async () => (await api("GET", `/conversations/${cid}/channel?limit=200`)).items.some((o) => o.text?.includes(`Riga ${lines} della`) && o.state === "sent"));
    };
    await reply(40);
    // The person's message first, the team's reply the newest.
    await until("the person's message", async () => (await api("GET", `/conversations/${cid}/messages?limit=200`)).items.some((m) => m.role === "user"));
    await withTestDatabase((sql) => sql`UPDATE messages SET created_at = (SELECT min(created_at) FROM messages WHERE conversation_id = ${cid}) - interval '1 minute' WHERE conversation_id = ${cid} AND role = 'user'`);
    // The channel state is read at each refresh while a text is kept: one kept, so every refresh draws the channel.
    await withTriggersOff((sql) => sql`UPDATE channel_outbound SET state = 'kept' WHERE conversation_id = ${cid} AND source LIKE 'joined:%'`);
    expect((await api("GET", `/conversations/${cid}/channel?limit=200`)).items.map((o) => o.state), "one text kept").toContain("kept");
    let reads = 0;
    page.on("request", (r) => r.url().includes(`/v1/admin/conversations/${cid}/channel`) && reads++);
    await phoneAt(page, 20, { key: true });
    const shown = await inboxAt(page, `#/inbox?tab=mine&c=${cid}`);
    await expect(shown.locator(".ib-thread .ib-msg").last().locator(".delivery")).toBeAttached();
    // Measured: a newest reply that ends 10 to 30 px past the room, where a refresh used to take the page to the end
    // (within 40 px of it). Another reply, of as many lines as that takes, becomes the newest.
    const msgs = shown.locator(".ib-thread .ib-msg");
    const past = (lines) =>
      shown.evaluate((s, n) => {
        const body = [...s.querySelectorAll(".ib-thread .ib-msg")].at(-1).querySelector(".body");
        return { end: document.scrollingElement.scrollHeight - innerHeight - Math.round(scrollY), line: body.getBoundingClientRect().height / n };
      }, lines);
    let lines = 40;
    let p = await past(lines);
    for (let i = 0; i < 3 && !(p.end >= 10 && p.end <= 30); i++) {
      const count = await msgs.count();
      lines = Math.max(2, lines + Math.round((20 - p.end) / p.line));
      await reply(lines);
      await expect(msgs).toHaveCount(count + 1);
      // Measured once the reply's line says what became of it: the reply shows at once from the stream, «Invio in corso…»
      // under it, and the channel's state, read again within seconds, then takes its place (here «In attesa…» with
      // «Ritira la risposta», a line taller): measured before that, the length chosen next missed the room by that much.
      await expect(msgs.last().locator(".delivery")).toBeAttached();
      await expect(msgs.last().locator(".delivery")).not.toHaveText("Invio in corso…", { timeout: 10_000 });
      await page.waitForTimeout(300);
      p = await past(lines);
    }
    expect(p.end, "the newest reply ends a little past the room").toBeGreaterThanOrEqual(10);
    expect(p.end).toBeLessThanOrEqual(30);
    const v = await shown.evaluate(phoneView);
    expectNewest(v, "a channel conversation");
    // At the newest reply's start, just under the row: the end would put its first lines under the row.
    expect(v.justUnder, "opened at the newest reply's start").toBe(true);
    const from0 = reads;
    await expect.poll(() => reads - from0, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => Math.round(scrollY)), "the refresh moved the page").toBe(v.y);
  } finally {
    // Closed first, as drop does.
    await page.close();
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${widgetId}`);
    await request.delete(`/v1/admin/widgets/${widgetId}`, { headers: headers() });
  }
});

test("«Prendi in carico» with the conversation read from its start: the greeting it writes comes before the page is drawn again, and the place read stays", async ({ page }) => {
  const cid = await withMessages(await oneRequest(made.widgets[0], 249 * MIN, "Carta d'identità da prendere in carico, letta dall'inizio"), Array.from({ length: 14 }, (_, i) => (i % 2 ? A : Q)));
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signInAs(page, "owner", { lang: "it" });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
    await shown.locator(".ib-thread").evaluate((t) => (t.scrollTop = 0));
    await page.waitForTimeout(200);
    // A slow connection: the page drawn again starts with this read, while the one on screen hears of the greeting at once.
    await page.route("**/v1/admin/conversations/counts*", async (route) => {
      await new Promise((r) => setTimeout(r, 5000));
      await route.continue().catch(() => {});
    });
    await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
    const mine = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&c=${cid}"]`);
    await expect(mine.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta", { timeout: 15_000 });
    expect(await mine.locator(".ib-thread").evaluate((t) => Math.round(t.scrollTop))).toBeLessThanOrEqual(1);
  } finally {
    await page.goto("about:blank");
    await drop([cid]);
  }
});

test("what is news with the conversation read from its start: a message of the person during one's own «Prendi in carico», and the reply one sends, on a slow connection too", async ({ page }) => {
  test.setTimeout(120_000);
  const ids = [];
  const open = async (title) => {
    const cid = await withMessages(await oneRequest(made.widgets[0], 248 * MIN, title), Array.from({ length: 14 }, (_, i) => (i % 2 ? A : Q)));
    ids.push(cid);
    await page.goto("about:blank");
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(14);
    await shown.locator(".ib-thread").evaluate((t) => (t.scrollTop = 0));
    await page.waitForTimeout(200);
    return { cid, shown, after: page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&c=${cid}"]`) };
  };
  const later = (ms) => new Promise((go) => setTimeout(go, ms));
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signInAs(page, "owner", { lang: "it" });
    // The person writes while the take-over is on its way: read together with its greeting.
    const one = await open("Carta d'identità, scrive ancora durante la presa in carico");
    await page.route("**/v1/admin/conversations/counts*", async (route) => (await later(4000), route.continue().catch(() => {})));
    await page.route(`**/v1/admin/conversations/${one.cid}/assign`, async (route) => {
      await withTestDatabase(async (sql) => {
        const [c] = await sql`SELECT tenant_id FROM conversations WHERE id = ${one.cid}`;
        await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: c.tenant_id, conversation_id: one.cid, role: "user", content: "Aggiungo che mio figlio torna sabato.", status: "complete", created_at: new Date() })}`;
      });
      await route.continue();
    });
    await one.shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
    await expect(one.after.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta", { timeout: 15_000 });
    // Read from further up, it is told and not shown at once: the place stays, and the button leads to it.
    const news = one.after.locator(".ib-newmsg");
    await expect(news).toHaveText("1 nuovo messaggio ↓");
    expect(await one.after.locator(".ib-thread").evaluate((t) => Math.round(t.scrollTop))).toBeLessThanOrEqual(1);
    await news.click();
    await expect(one.after.locator(".ib-msg", { hasText: "torna sabato" })).toBeInViewport({ ratio: 1 });
    await expect(news).toBeHidden();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // A reply to a request nobody has taken: heard on the page on screen before the next one is drawn, or only by the next.
    for (const slow of ["the page", "the messages"]) {
      const { cid, shown, after } = await open(`Carta d'identità, risposta con ${slow === "the page" ? "la pagina" : "i messaggi"} in ritardo`);
      let held = false;
      if (slow === "the page") await page.route("**/v1/admin/conversations/counts*", async (route) => (await later(4000), route.continue().catch(() => {})));
      await page.route(`**/v1/admin/conversations/${cid}/reply`, async (route) => {
        if (slow === "the messages")
          await page.route(`**/v1/admin/conversations/${cid}/messages*`, async (r) => {
            if (!held) await ((held = true), later(4000));
            await r.continue().catch(() => {});
          });
        await route.continue();
      });
      await shown.locator(".ib-input").fill("Basta la fototessera.");
      await shown.locator(".ib-thread").evaluate((t) => (t.scrollTop = 0));
      await page.waitForTimeout(100);
      await shown.getByRole("button", { name: "Invia" }).click();
      await expect(after.locator(".ib-head-top .ib-main"), slow).toHaveText("Segna come risolta", { timeout: 15_000 });
      await expect(after.locator(".ib-msg", { hasText: "Basta la fototessera." }), slow).toBeInViewport({ ratio: 1 });
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.goto("about:blank");
    await drop(ids);
  }
});

test("typing while «Prendi in carico» takes a moment: the text, the cursor and the place read stay, nothing asks about leaving, and leaving the request still asks; on a phone at 20 px and on a laptop", async ({ page }) => {
  test.setTimeout(120_000);
  const ids = [];
  for (const n of [0, 1]) ids.push(await withMessages(await oneRequest(made.widgets[0], (250 + n) * MIN, `Carta d'identità da prendere in carico ${n + 1}`, { handoff_reason: "Rinnovo della carta d'identità di un minore" }), Array.from({ length: 14 }, (_, i) => (i % 2 ? A : Q))));
  // How far the conversation is scrolled from its start, on a phone (the page) and on a laptop (the thread).
  const fromStart = (s) => {
    const t = s.querySelector(".ib-thread");
    return Math.round(getComputedStyle(t).overflowY !== "visible" ? t.scrollTop : scrollY);
  };
  try {
    await phoneAt(page, 20);
    for (const [size, cid] of [
      [{ width: 390, height: 844 }, ids[0]],
      [{ width: 1366, height: 768 }, ids[1]],
    ]) {
      const what = `${size.width} × ${size.height}`;
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
      // Read from its start: the first question, not the newest message where it opened.
      await shown.evaluate((s) => {
        const t = s.querySelector(".ib-thread");
        if (getComputedStyle(t).overflowY !== "visible") t.scrollTop = 0;
        else scrollTo(0, 0);
      });
      await page.waitForTimeout(200);
      expect(await shown.evaluate(fromStart), what).toBe(0);
      // The server takes 2.5 s to say it is taken over.
      const assign = `**/v1/admin/conversations/${cid}/assign`;
      await page.route(assign, async (route) => {
        await new Promise((r) => setTimeout(r, 2500));
        await route.continue();
      });
      await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
      await shown.locator(".ib-input").click();
      await page.keyboard.type("Buongiorno, la aiuto subito");
      for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowLeft");
      // Still before the answer: the cursor was moved in the box being replaced.
      await expect(page, what).toHaveURL(new RegExp(`tab=waiting&c=${cid}$`));
      const mine = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&c=${cid}"]`);
      await expect(mine.locator(".ib-head-top .ib-main"), what).toHaveText("Segna come risolta", { timeout: 15_000 });
      await page.unroute(assign);
      // Right after, before anything more is typed: the text, the cursor where it was, the focus, no question, the address
      // in the same list, the place read.
      await expect(mine.locator(".ib-input"), what).toHaveValue("Buongiorno, la aiuto subito");
      await expect(mine.locator(".ib-input"), what).toBeFocused();
      expect(await mine.locator(".ib-input").evaluate((t) => [t.selectionStart, t.selectionEnd]), `${what}: the cursor 7 from the end`).toEqual([20, 20]);
      await expect(page.locator("dialog[open]"), what).toHaveCount(0);
      await expect(page, what).toHaveURL(new RegExp(`tab=waiting&c=${cid}$`));
      expect(await mine.evaluate(fromStart), `${what}: the conversation stays where it was read`).toBeLessThanOrEqual(1);
      // It waits there: back to the list (a phone) or to another view (a laptop) and in it again, with the cursor.
      await (size.width > 900 ? mine.locator('.ib-view[data-view="mine"]') : mine.locator(".ib-back")).click();
      await expect(page, what).not.toHaveURL(/c=/);
      await expect(page.locator("dialog[open]"), what).toHaveCount(0);
      await page.evaluate((hash) => (location.hash = hash), `#/inbox?tab=waiting&c=${cid}`);
      await expect(mine.locator(".ib-input"), what).toHaveValue("Buongiorno, la aiuto subito");
      // Emptied, so the next round leaves without a question.
      await mine.locator(".ib-input").fill("");
    }
  } finally {
    await drop(ids);
  }
});

test("leaving a request while «Prendi in carico» takes a moment: the person stays where they went, and the request opens again with what was written; what is given up in a closed one does not come back; on a phone at 20 px and on a laptop", async ({ page }) => {
  test.setTimeout(120_000);
  const ids = [];
  for (const n of [0, 1]) ids.push(await withMessages(await oneRequest(made.widgets[0], (270 + n) * MIN, `Carta d'identità lasciata ${n + 1}`), [Q, A]));
  try {
    await phoneAt(page, 20);
    for (const [size, cid] of [
      [{ width: 390, height: 844 }, ids[0]],
      [{ width: 1366, height: 768 }, ids[1]],
    ]) {
      const what = `${size.width} × ${size.height}`;
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
      // The server takes 2.5 s to say it is taken over.
      const assign = `**/v1/admin/conversations/${cid}/assign`;
      let answered;
      const done = new Promise((r) => (answered = r));
      await page.route(assign, async (route) => {
        await new Promise((r) => setTimeout(r, 2500));
        await route.continue();
        answered();
      });
      await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
      await shown.locator(".ib-input").click();
      await page.keyboard.type("Testo lasciato a metà");
      // Meanwhile to the list (a phone) or another view (a laptop): nothing asks, what was written waits there.
      const left = Date.now();
      await (size.width > 900 ? shown.locator('.ib-view[data-view="resolved"]') : shown.locator(".ib-back")).click();
      const leave = page.locator("dialog[open]");
      const there = size.width > 900 ? /#\/inbox\?tab=resolved$/ : /#\/inbox\?tab=waiting$/;
      await expect(page, what).toHaveURL(there);
      await done;
      await page.unroute(assign);
      // Taken over: the person is not brought back to the request they left.
      await page.waitForTimeout(1000);
      await expect(page, what).toHaveURL(there);
      await expect(page.locator(`section.page:not(.pending) .ib-pane .ib-input`), what).toHaveCount(0);
      await expect(leave, what).toHaveCount(0);
      // Back to it within seconds, as from its row in Mine.
      await page.evaluate((hash) => (location.hash = hash), `#/inbox?tab=mine&c=${cid}`);
      const mine = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=mine&c=${cid}"]`);
      await expect(mine.locator(".ib-head-top .ib-main"), what).toHaveText("Segna come risolta");
      expect(Date.now() - left, `${what}: back within 10 s`).toBeLessThan(10_000);
      await expect(mine.locator(".ib-input"), what).toHaveValue("Testo lasciato a metà");
      await expect(page.locator("dialog[open]"), what).toHaveCount(0);
      // Written, then resolved there: the text stays through its own action, is given up on leaving, and opened again
      // within seconds the box is empty (what an action carries is for the drawing right after it only).
      await mine.locator(".ib-input").fill("Testo da non riportare");
      await mine.locator(".ib-head-top .ib-main").click();
      const resolved = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=resolved&c=${cid}"]`);
      await expect(resolved.locator(".ib-head-top .ib-main"), what).toHaveText("Riapri");
      await expect(resolved.locator(".ib-input"), what).toHaveValue("Testo da non riportare");
      await (size.width > 900 ? resolved.locator('.ib-view[data-view="waiting"]') : resolved.locator(".ib-back")).click();
      await expect(leave, what).toContainText("Uscire senza salvare le modifiche?");
      const left2 = Date.now();
      await leave.getByRole("button", { name: "Esci senza salvare" }).click();
      await expect(page, what).not.toHaveURL(/c=/);
      await page.evaluate((hash) => (location.hash = hash), `#/inbox?tab=resolved&c=${cid}`);
      await expect(resolved.locator(".ib-head-top .ib-main"), what).toHaveText("Riapri");
      expect(Date.now() - left2, `${what}: back within 10 s`).toBeLessThan(10_000);
      await expect(resolved.locator(".ib-input"), what).toHaveValue("");
    }
  } finally {
    await drop(ids);
  }
});

test("a reply that is only «/word» is not sent at the first Send: no quick reply matches, the list says so and the text stays; on a phone at 20 px and on a laptop", async ({ page }) => {
  const ids = [await withMessages(await oneRequest(made.widgets[0], 280 * MIN, "Barra senza risposta rapida 1"), [Q, A]), await withMessages(await oneRequest(made.widgets[0], 281 * MIN, "Barra senza risposta rapida 2"), [Q, A])];
  const sent = [];
  page.on("request", (r) => r.method() === "POST" && /\/conversations\/[^/]+\/(reply|assign)$/.test(r.url()) && sent.push(r.url()));
  try {
    await phoneAt(page, 20);
    for (const [size, cid] of [
      [{ width: 390, height: 844 }, ids[0]],
      [{ width: 1366, height: 768 }, ids[1]],
    ]) {
      const what = `${size.width} × ${size.height}`;
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
      const box = shown.locator(".ib-input");
      await box.click();
      await page.keyboard.type("/zzqnessuna");
      await expect(shown.locator(".qr-pop .qr-empty"), what).toBeVisible();
      // Ctrl+Enter on the phone, «Invia» on the laptop (its click closes the list first): held (a second one sends it).
      if (size.width > 900) await shown.getByRole("button", { name: "Invia" }).click();
      else await page.keyboard.press("Control+Enter");
      await expect(shown.locator(".qr-pop .qr-empty"), what).toBeVisible();
      await expect(shown.locator(".qr-pop .qr-empty"), what).toContainText(/Nessuna risposta rapida corrisponde\.|Ancora nessuna risposta rapida\./);
      await page.waitForTimeout(800);
      expect(sent, `${what}: nothing sent, nothing taken over`).toEqual([]);
      await expect(box, what).toHaveValue("/zzqnessuna");
      await expect(box, what).toBeFocused();
      await expect(page, what).toHaveURL(new RegExp(`tab=waiting&c=${cid}$`));
      await box.fill("");
    }
  } finally {
    await drop(ids);
  }
});

test("the quick reply's dialog ends in «Annulla» beside «Aggiungi»: «Annulla» and Esc close it and give the focus back to the button that opened it, asking first about what was typed", async ({ page }) => {
  await phoneAt(page, 20);
  for (const size of [
    { width: 390, height: 844 },
    { width: 1366, height: 768 },
  ]) {
    const what = `${size.width} × ${size.height}`;
    if (size.width > 900) await textAt(page, 16);
    await page.setViewportSize(size);
    await page.goto("/admin/#/replies");
    const opener = page.locator('section.page:not(.pending)[data-route="#/replies"]').getByRole("button", { name: "Nuova risposta rapida" });
    const dialog = page.locator("dialog[open]", { has: page.getByRole("heading", { name: "Nuova risposta rapida" }) });
    const foot = dialog.locator(".form-actions");
    // «Annulla» first, the main button last, on one row at the foot.
    await opener.click();
    await expect(foot.getByRole("button"), what).toHaveText(["Annulla", "Aggiungi"]);
    await foot.getByRole("button", { name: "Annulla" }).click();
    await expect(dialog, what).toHaveCount(0);
    await expect(opener, what).toBeFocused();
    // Esc, nothing typed.
    await opener.click();
    await expect(dialog, what).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog, what).toHaveCount(0);
    await expect(opener, what).toBeFocused();
    // Something typed: «Annulla» asks first; «Continua a modificare» keeps it, leaving closes.
    await opener.click();
    await dialog.getByLabel("Titolo").fill("Saluto e2e");
    await foot.getByRole("button", { name: "Annulla" }).click();
    const ask = page.locator("dialog[open]", { hasText: "Uscire senza salvare le modifiche?" });
    await expect(ask, what).toBeVisible();
    await ask.getByRole("button", { name: "Continua a modificare" }).click();
    await expect(dialog.getByLabel("Titolo"), what).toHaveValue("Saluto e2e");
    await page.keyboard.press("Escape");
    await expect(ask, what).toBeVisible();
    await ask.getByRole("button", { name: "Esci senza salvare" }).click();
    await expect(dialog, what).toHaveCount(0);
    await expect(opener, what).toBeFocused();
  }
});

test("taking a request over and going to another meanwhile: when the answer comes the person stays on the other one, with what they write there; on a phone at 20 px and on a laptop", async ({ page }) => {
  test.setTimeout(120_000);
  const w = made.widgets[4];
  const pairs = [];
  for (const n of [0, 1]) pairs.push([await withMessages(await oneRequest(w, (290 + 2 * n) * MIN, `Presa e lasciata ${n + 1}`), [Q, A]), await withMessages(await oneRequest(w, (291 + 2 * n) * MIN, `L'altra richiesta ${n + 1}`), [Q, A])]);
  try {
    await phoneAt(page, 20);
    for (const [size, [a, b]] of [
      [{ width: 390, height: 844 }, pairs[0]],
      [{ width: 1366, height: 768 }, pairs[1]],
    ]) {
      const what = `${size.width} × ${size.height}`;
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${a}`);
      const assign = `**/v1/admin/conversations/${a}/assign`;
      let answered;
      const done = new Promise((r) => (answered = r));
      await page.route(assign, async (route) => {
        await new Promise((r) => setTimeout(r, 2500));
        await route.continue();
        answered();
      });
      await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
      // To the other request, nothing written in this one: nothing asks.
      if (size.width <= 900) await shown.locator(".ib-back").click();
      await page.locator(`section.page:not(.pending):not([aria-busy]) .ib-open[href$="c=${b}"]`).click();
      const other = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&site=${w.id}&c=${b}"]`);
      await other.locator(".ib-input").click();
      await page.keyboard.type("Testo per l'altra richiesta");
      await done;
      await page.unroute(assign);
      await page.waitForTimeout(1000);
      await expect(page, what).toHaveURL(new RegExp(`c=${b}$`));
      await expect(other.locator(".ib-input"), what).toHaveValue("Testo per l'altra richiesta");
      await expect(other.locator(".ib-input"), what).toBeFocused();
      await expect(page.locator("dialog[open]"), what).toHaveCount(0);
      await other.locator(".ib-input").fill("");
    }
  } finally {
    await drop(pairs.flat());
  }
});

test("an AI draft's parts in square brackets are still asked about after «Prendi in carico»: «Invia» asks before sending them unfilled; on a phone at 20 px and on a laptop", async ({ page }) => {
  const w = made.widgets[4];
  const ids = [await withMessages(await oneRequest(w, 300 * MIN, "Bozza da completare 1"), [Q, A]), await withMessages(await oneRequest(w, 301 * MIN, "Bozza da completare 2"), [Q, A])];
  const draft = "Gentile [nome], per il rinnovo serve la vecchia carta e una foto. [verificare: quale ufficio]";
  const sent = [];
  page.on("request", (r) => r.method() === "POST" && /\/conversations\/[^/]+\/reply$/.test(r.url()) && sent.push(r.url()));
  try {
    await phoneAt(page, 20);
    for (const [size, cid] of [
      [{ width: 390, height: 844 }, ids[0]],
      [{ width: 1366, height: 768 }, ids[1]],
    ]) {
      const what = `${size.width} × ${size.height}`;
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
      // The model's draft, as the server gives it: two parts to fill in.
      const drafting = `**/v1/admin/conversations/${cid}/draft*`;
      await page.route(drafting, (route) => route.fulfill({ json: { draft, toFill: ["[nome]", "[verificare: quale ufficio]"], removed: 0, sources: [] } }));
      await shown.getByRole("button", { name: "Bozza con l'IA" }).click();
      await expect(shown.locator(".ib-input"), what).toHaveValue(draft);
      await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
      const mine = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&site=${w.id}&c=${cid}"]`);
      await expect(mine.locator(".ib-head-top .ib-main"), what).toHaveText("Segna come risolta");
      await expect(mine.locator(".ib-input"), what).toHaveValue(draft);
      await mine.getByRole("button", { name: "Invia", exact: true }).click();
      const ask = page.locator("dialog[open]");
      await expect(ask, what).toContainText("ancora da completare");
      await ask.getByRole("button", { name: "Annulla" }).click();
      await page.waitForTimeout(500);
      expect(sent, `${what}: nothing sent`).toEqual([]);
      // The first part to fill in is selected, ready to type over.
      expect(await mine.locator(".ib-input").evaluate((t) => t.value.slice(t.selectionStart, t.selectionEnd)), what).toBe("[nome]");
      await page.unroute(drafting);
      await mine.locator(".ib-input").fill("");
    }
  } finally {
    await drop(ids);
  }
});

test("a dialog opened while «Prendi in carico» takes a moment is finished first: the request changes once it closes, not under it", async ({ page }) => {
  const w = made.widgets[4];
  const cid = await withMessages(await oneRequest(w, 305 * MIN, "Nome cambiato durante la presa in carico"), [Q, A]);
  try {
    await phoneAt(page, 16);
    await page.setViewportSize({ width: 1366, height: 768 });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
    const assign = `**/v1/admin/conversations/${cid}/assign`;
    let answered;
    const done = new Promise((r) => (answered = r));
    await page.route(assign, async (route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
      answered();
    });
    // The name, with its «Cambia», is behind «Mostra tutto» on a laptop.
    await shown.getByRole("button", { name: "Mostra tutto" }).click();
    await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
    await shown.locator(".ib-as .ib-link").click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toContainText("Il tuo nome nelle risposte");
    await done;
    await page.unroute(assign);
    await page.waitForTimeout(1000);
    // Taken over meanwhile: nothing changed under the dialog.
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`tab=waiting&site=[^&]+&c=${cid}$`));
    await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Prendi in carico");
    // Closed: the request shows what the action changed.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const mine = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&site=${w.id}&c=${cid}"]`);
    await expect(mine.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
  } finally {
    await drop([cid]);
  }
});

test("on a phone a title cut past its two lines is read whole under the row with «Mostra tutto» or a tap on it, the row keeping its two lines", async ({ page }) => {
  const long = "Vorrei sapere quali documenti servono per il rinnovo della carta d'identità elettronica di un minore residente all'estero, iscritto all'AIRE, e se la richiesta si può fare per posta o solo allo sportello";
  const w = made.widgets[4];
  const cid = await withMessages(await oneRequest(w, 310 * MIN, long), [Q, A]);
  try {
    await phoneAt(page, 20);
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
    const title = shown.locator(".ib-head-top h2");
    const whole = shown.locator(".ib-head-whole");
    const row = () => title.evaluate((t) => ({ cut: t.scrollHeight > t.clientHeight + 1, lines: Math.round(t.clientHeight / parseFloat(getComputedStyle(t).lineHeight)), height: Math.round(t.getBoundingClientRect().height) }));
    const before = await row();
    expect(before.cut, "cut past its two lines").toBe(true);
    expect(before.lines, "two lines").toBe(2);
    await expect(whole).toBeHidden();
    const all = shown.locator(".ib-head-all");
    await expect(all).toBeVisible();
    await all.click();
    await expect(all).toHaveText("Mostra meno");
    await expect(whole).toBeVisible();
    await expect(whole).toHaveText(long);
    expect(await row(), "the row keeps its two lines").toEqual(before);
    const box = await whole.boundingBox();
    expect(box.x + box.width, "within the screen").toBeLessThanOrEqual(390);
    // A tap on the title: hidden again, and shown again.
    await title.click();
    await expect(all).toHaveText("Mostra tutto");
    await expect(whole).toBeHidden();
    await title.click();
    await expect(all).toHaveText("Mostra meno");
    await expect(whole).toBeVisible();
  } finally {
    await drop([cid]);
  }
});

test("text typed at once after «Prendi in carico» lands whole in the reply box: a click then typing at 25 ms a key, and Enter on the button then typing; on a phone at 20 px and on a laptop", async ({ page }) => {
  test.setTimeout(150_000);
  const w = made.widgets[5];
  const ids = [];
  for (let n = 0; n < 4; n++) ids.push(await withMessages(await oneRequest(w, (320 + n) * MIN, `Presa e scritta subito ${n + 1}`), [Q, A]));
  try {
    await phoneAt(page, 20);
    let n = 0;
    for (const size of [
      { width: 390, height: 844 },
      { width: 1366, height: 768 },
    ]) {
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      for (const how of ["click", "Enter"]) {
        const cid = ids[n++];
        const what = `${size.width} × ${size.height}, ${how}`;
        const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
        const assign = `**/v1/admin/conversations/${cid}/assign`;
        await page.route(assign, async (route) => {
          await new Promise((r) => setTimeout(r, 2500));
          await route.continue();
        });
        const take = shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" });
        if (how === "click") await take.click();
        else {
          await take.focus();
          await page.keyboard.press("Enter");
        }
        // At once, before the server answers.
        await page.keyboard.type("Buongiorno, sono Anna.", { delay: 25 });
        const mine = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&site=${w.id}&c=${cid}"]`);
        await expect(mine.locator(".ib-head-top .ib-main"), what).toHaveText("Segna come risolta", { timeout: 15_000 });
        await page.unroute(assign);
        await expect(mine.locator(".ib-input"), what).toHaveValue("Buongiorno, sono Anna.");
        await expect(mine.locator(".ib-input"), what).toBeFocused();
        // Typing on goes on at its end.
        await page.keyboard.type(" Come posso aiutarla?", { delay: 25 });
        await expect(mine.locator(".ib-input"), what).toHaveValue("Buongiorno, sono Anna. Come posso aiutarla?");
        await mine.locator(".ib-input").fill("");
      }
    }
  } finally {
    await drop(ids);
  }
});

test("«Segna come risolta» with nothing being written goes back to the list, which says «Richiesta risolta» with a link to it; with text being written the request stays open in Risolte; a resolved request's «Riapri» (1.0.55: it takes the request over and opens it again) is not the main green button; on a phone at 20 px and on a laptop", async ({ page }) => {
  const w = made.widgets[6];
  const ids = [];
  for (let n = 0; n < 4; n++) ids.push(await withMessages(await oneRequest(w, (330 + n) * MIN, `Da risolvere ${n + 1}`), [Q, A]));
  try {
    await phoneAt(page, 20);
    let n = 0;
    for (const size of [
      { width: 390, height: 844 },
      { width: 1366, height: 768 },
    ]) {
      const what = `${size.width} × ${size.height}`;
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      // Nothing written: back to the list.
      const cid = ids[n++];
      const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
      await pressAction(shown, "Segna come risolta");
      await expect(page, what).toHaveURL(new RegExp(`#/inbox\\?tab=waiting&site=${w.id}$`));
      const note = page.locator("section.page:not(.pending):not([aria-busy]) .ib-resolved");
      await expect(note, what).toHaveText(`Richiesta risolta: Da risolvere ${n}. Apri`);
      await note.getByRole("link", { name: "Apri" }).click();
      const opened = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=resolved&c=${cid}"]`);
      await expect(opened.locator(".ib-head-top .ib-main"), what).toHaveText("Riapri");
      await expect(opened.locator(".ib-head-top .ib-main"), what).not.toHaveClass(/\bprimary\b/);
      // Something written: the request stays open, in Risolte, with it.
      const other = ids[n++];
      const second = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${other}`);
      await second.locator(".ib-input").fill("Testo da tenere");
      await pressAction(second, "Segna come risolta");
      const kept = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=resolved&site=${w.id}&c=${other}"]`);
      await expect(kept.locator(".ib-input"), what).toHaveValue("Testo da tenere");
      await kept.locator(".ib-input").fill("");
    }
  } finally {
    await drop(ids);
  }
});

test("written, taken over, left and opened again before the answer: the text is there, and what is written meanwhile stays with it", async ({ page }) => {
  const w = made.widgets[6];
  const cid = await withMessages(await oneRequest(w, 340 * MIN, "Bozza lasciata e riaperta"), [Q, A]);
  try {
    await phoneAt(page, 16);
    await page.setViewportSize({ width: 1366, height: 768 });
    const hash = `#/inbox?tab=waiting&site=${w.id}&c=${cid}`;
    const shown = await inboxAt(page, hash);
    const assign = `**/v1/admin/conversations/${cid}/assign`;
    let answered;
    const done = new Promise((r) => (answered = r));
    await page.route(assign, async (route) => {
      await new Promise((r) => setTimeout(r, 3500));
      await route.continue();
      answered();
    });
    await shown.locator(".ib-input").fill("Bozza vecchia");
    await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
    await shown.locator('.ib-view[data-view="resolved"]').click();
    await expect(page).toHaveURL(/tab=resolved&site=[^&]+$/);
    // Left: the resolved list on screen, the request's page gone (it has the address of the one opened again).
    await expect(page.locator('section.page:not(.pending):not([aria-busy])[data-route*="tab=resolved"]')).toHaveCount(1);
    await expect(page.locator(`section.page[data-route="${hash}"]`)).toHaveCount(0);
    await page.evaluate((h) => (location.hash = h), hash);
    const again = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
    await expect(again.locator(".ib-input")).toHaveValue("Bozza vecchia");
    await again.locator(".ib-input").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(", nuovo testo");
    await done;
    await page.unroute(assign);
    const mine = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&site=${w.id}&c=${cid}"]`);
    await expect(mine.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
    await expect(mine.locator(".ib-input")).toHaveValue("Bozza vecchia, nuovo testo");
    await expect(mine.locator(".ib-input")).toBeFocused();
    await mine.locator(".ib-input").fill("");
  } finally {
    await drop([cid]);
  }
});

test("after «Invia» on a request taken over, the focus is back in the reply box for the next reply; on a phone at 20 px and on a laptop", async ({ page }) => {
  const w = made.widgets[7];
  const ids = [await withMessages(await oneRequest(w, 350 * MIN, "Risposta e poi un'altra 1"), [Q, A]), await withMessages(await oneRequest(w, 351 * MIN, "Risposta e poi un'altra 2"), [Q, A])];
  try {
    await phoneAt(page, 20);
    for (const [size, cid] of [
      [{ width: 390, height: 844 }, ids[0]],
      [{ width: 1366, height: 768 }, ids[1]],
    ]) {
      const what = `${size.width} × ${size.height}`;
      if (size.width > 900) await textAt(page, 16);
      await page.setViewportSize(size);
      const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
      await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
      const mine = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&site=${w.id}&c=${cid}"]`);
      await expect(mine.locator(".ib-head-top .ib-main"), what).toHaveText("Segna come risolta");
      await mine.locator(".ib-input").fill("Le servono la foto e il documento scaduto.");
      await mine.getByRole("button", { name: "Invia", exact: true }).click();
      await expect(mine.locator(".ib-thread .ib-msg.person").last(), what).toContainText("Le servono la foto e il documento scaduto.");
      await expect(mine.locator(".ib-input"), what).toBeFocused();
      await expect(mine.locator(".ib-input"), what).toHaveValue("");
    }
  } finally {
    await drop(ids);
  }
});

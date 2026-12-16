// The Inbox on a laptop and on wide external screens (1.0.52): the list column holds its rows without a sideways scroll
// and grows a little with the screen, the conversation reads in a column of bounded width, and the column of views lists
// the channels with requests waiting first, eight in sight and the others behind «More channels», open from the start
// when the channel chosen is among them.
import { randomBytes } from "node:crypto";
import { expect, seed, signIn, test, withTestDatabase } from "./helpers.js";

const MIN = 60_000;
const SCREENS = [
  [1366, 768],
  [1920, 1080],
  [2560, 1440],
];
// Wider than this the conversation does not grow (inbox.css: 52rem at the console's 16 px).
const COLUMN = 52 * 16;

const id = (prefix) => `${prefix}_E2EB2${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widgets: [], open: null, resolved: null };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it" });
  // Eleven channels besides those the server has: «Zz … 01» to «Zz … 11», so the last ones sort after every other.
  for (let i = 1; i <= 11; i++) {
    const { widget } = await admin("POST", "/widgets", { name: `Zz canale e2e ${String(i).padStart(2, "0")}`, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" });
    made.widgets.push(widget);
  }
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`;
    const now = Date.now();
    const conversation = async (widgetId, age, title, extra = {}) => {
      const cid = id("conv");
      const at = new Date(now - age);
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: widgetId, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, ...extra })}`;
      return { id: cid, at };
    };
    // Requests waiting on two channels that sort last by name: 25 on «10», 15 on «09». They come first, in that order.
    for (let i = 0; i < 25; i++) await conversation(made.widgets[9].id, (i + 1) * MIN, `Richiesta in attesa ${i + 1}`);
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

/** How far the list column and each of its rows run past their width, in pixels (0: nothing hidden sideways). */
const overflow = (page) =>
  page.locator("section.page:not(.pending) .ib-list").evaluate((list) => ({
    list: list.scrollWidth - list.clientWidth,
    rows: Math.max(0, ...[...list.querySelectorAll(".ib-open, .ib-line3")].map((el) => el.scrollWidth - el.clientWidth)),
    width: list.getBoundingClientRect().width,
  }));

test("the list fits its column and the conversation keeps a readable width, on a laptop and on wide screens", async ({ page }) => {
  await signIn(page);
  const widths = [];
  for (const [width, height] of SCREENS) {
    await page.setViewportSize({ width, height });
    for (const tab of ["waiting", "resolved"]) {
      await page.goto(`/admin/#/inbox?tab=${tab}`);
      await expect(page.locator("section.page:not(.pending) .ib-item").first()).toBeVisible();
      const o = await overflow(page);
      expect(o.list, `${width}: the ${tab} list scrolls sideways`).toBeLessThanOrEqual(0);
      expect(o.rows, `${width}: a ${tab} row runs past the column`).toBeLessThanOrEqual(0);
      if (tab === "waiting") widths.push(o.width);
    }
    // The empty conversation pane says what to do, in its middle.
    await expect(page.locator(".ib-none")).toContainText("Choose a request on the left.");

    await page.goto(`/admin/#/inbox?tab=waiting&c=${made.open.id}`);
    const thread = page.locator("section.page:not(.pending) .ib-thread");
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
    const row = page.locator(`.ib-open[href*="${made.open.id}"]`);
    await expect(row.locator(".ib-title")).toHaveAttribute("title", /residente all'estero$/);
  }
  // The list column grows with the screen, within bounds.
  expect(widths[0]).toBeGreaterThanOrEqual(300);
  expect(widths[1]).toBeGreaterThan(widths[0]);
  expect(widths[2]).toBeGreaterThanOrEqual(widths[1]);
  expect(widths[2]).toBeGreaterThan(400);
  expect(widths[2]).toBeLessThanOrEqual(441);
});

test("a reason that only repeats the title gives way to who asked; a long wait line wraps, in Italian on a laptop", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  await page.goto("/admin/#/inbox?tab=resolved");
  const list = page.locator("section.page:not(.pending) .ib-list");
  const row = list.locator(`.ib-open[href*="${made.resolved.id}"]`);
  await expect(row.locator(".ib-line2")).toHaveText("Persona anonima");
  await expect(row.locator(".ib-line3")).toContainText("Nessuno ha risposto in tempo");
  await expect(row.locator(".ib-waited")).toContainText("ha atteso 5");
  // Channel, assistant, outcome and wait do not fit one line of the laptop's list: the line wraps, nothing is cut
  // and nothing runs past the column (1.0.51 scrolled sideways here).
  const cut = await row.locator(".ib-line3 > :not(.ib-dot)").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
  expect(cut).toEqual([]);
  expect((await overflow(page)).list).toBeLessThanOrEqual(0);
  expect((await overflow(page)).rows).toBeLessThanOrEqual(0);
});

test("channels with requests waiting come first; «More channels» counts and lists only the others", async ({ page, request }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const all = await (await request.get("/v1/admin/widgets", { headers: headers() })).json();
  expect(all.length).toBeGreaterThan(8);
  await page.goto("/admin/#/inbox");
  const group = page.locator("section.page:not(.pending) .ib-sites");
  await expect(group.locator(".ib-rail-label")).toHaveText("Channels");
  const inSight = group.locator(":scope > .ib-views > .ib-site");
  await expect(inSight).toHaveCount(8);
  await expect(inSight.nth(0)).toContainText("Zz canale e2e 10");
  await expect(inSight.nth(0).locator(".ib-count")).toHaveText("26");
  await expect(inSight.nth(1)).toContainText("Zz canale e2e 09");
  const more = group.locator("details.ib-more");
  await expect(more.locator("summary")).toHaveText(`More channels (${all.length - 8})`);
  await expect(more).not.toHaveAttribute("open", /.*/);
  await expect(more.locator(".ib-site")).toHaveCount(all.length - 8);
  // Every channel once: none in sight is repeated behind the expander.
  const names = [...(await inSight.allTextContents()), ...(await more.locator(".ib-site").allTextContents())];
  expect(new Set(names).size).toBe(all.length);
});

test("choosing a channel behind «More channels» keeps it open, marks the channel and scrolls it into sight", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await signIn(page);
  // «Zz … 11» sorts last and has nothing waiting: behind the expander.
  const last = made.widgets[10];
  await page.goto("/admin/#/inbox");
  const more = page.locator("section.page:not(.pending) .ib-sites details.ib-more");
  await more.locator("summary").click();
  await more.locator(".ib-site", { hasText: last.name }).click();
  await expect(page).toHaveURL(new RegExp(`site=${last.id}`));
  const now = page.locator("section.page:not(.pending) .ib-sites details.ib-more");
  await expect(now).toHaveAttribute("open", "");
  await expect(now.locator(".ib-site.current")).toHaveText(last.name);
  await expect(now.locator(".ib-site.current")).toBeVisible();
  // Straight from an address too.
  await page.goto(`/admin/#/inbox?tab=resolved&site=${last.id}`);
  await expect(page.locator("section.page:not(.pending) .ib-sites details.ib-more")).toHaveAttribute("open", "");
  // On a short screen the column scrolls to the channel chosen, which would otherwise sit below its fold.
  await page.setViewportSize({ width: 1366, height: 600 });
  await page.goto(`/admin/#/inbox?site=${last.id}`);
  const rail = page.locator("section.page:not(.pending) .ib-rail");
  await expect(rail.locator(".ib-site.current")).toHaveText(last.name);
  await expect
    .poll(() =>
      rail.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const a = el.querySelector(".ib-site.current").getBoundingClientRect();
        return { scrolls: el.scrollHeight > el.clientHeight, inSight: a.top >= r.top && a.bottom <= r.bottom };
      }),
    )
    .toEqual({ scrolls: true, inSight: true });
  // A channel in sight leaves it closed.
  await page.goto(`/admin/#/inbox?site=${made.widgets[9].id}`);
  await expect(page.locator("section.page:not(.pending) .ib-sites details.ib-more")).not.toHaveAttribute("open", /.*/);
  // With a channel chosen its name leaves the rows: every row would repeat it.
  await expect(page.locator("section.page:not(.pending) .ib-item .ib-from-site")).toHaveCount(0);
});

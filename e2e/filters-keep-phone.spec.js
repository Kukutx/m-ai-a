// What a phone's filters and the lists around them keep (1.0.59): a panel left with the keyboard closes, «Clear filters»
// is in every panel, a filter chosen leaves the others on; and nothing hides what one is about to press or tell apart.
import { randomUUID } from "node:crypto";
import { expect, fromSources, seed, signIn, test, withTestDatabase } from "./helpers.js";
import { goTo, openRow } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");
const textSize = async (page, standard) => {
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard, fixed: Math.round(standard * 0.8) } });
  await expect.poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(standard);
};
const phone = (page) => page.setViewportSize({ width: 360, height: 800 });
const open = async (page, view) => {
  await goTo(page, view);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
};

/** A second channel and a second assistant in the lists, so each has a filter to choose. */
async function twoOfEach(page) {
  for (const list of ["widgets", "assistants"])
    await page.route(`**/v1/admin/${list}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      const items = await response.json();
      await route.fulfill({ response, json: [...items, { ...items[0], id: "00000000-0000-4000-8000-0000000000a1", name: "Second desk" }] });
    });
}

/** A request that waits, so the Inbox and Conversations have a list with filters over it. */
async function oneRequest() {
  const id = `conv_${randomUUID().replace(/-/g, "")}`;
  await withTestDatabase((sql) => sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title, handoff_at, handoff_notified_at)
    SELECT ${id}, tenant_id, assistant_id, id, ${`anon:${id}`}, 'anonymous', 'A request that waits', now(), now() FROM widgets WHERE id = ${seed().widgetId}`);
  return { remove: () => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${id}`) };
}

const panelOf = (page) => shown(page).locator(".filter-panel, .ib-filters").first();
const filtersButton = (page) => shown(page).getByRole("button", { name: /^Filters/ });

test("Tab past the last filter closes the panel over the list; a move inside it, to its button or a choice does not", async ({ page }) => {
  await phone(page);
  await twoOfEach(page);
  const waiting = await oneRequest();
  try {
    await signIn(page);
    for (const view of ["inbox", "conversations", "insights", "audit"]) {
      await open(page, view);
      const panel = panelOf(page);
      await filtersButton(page).click();
      await expect(panel).toBeVisible();
      const fields = panel.locator("select,input");
      await fields.first().focus();
      await page.keyboard.press("Tab");
      await expect(panel, `${view}: the next filter`).toBeVisible();
      await fields.last().focus();
      // Out of the panel, past its button where that comes next (a date field takes several Tabs).
      for (let i = 0; i < 8; i++) {
        const where = await page.evaluate(() => (document.activeElement.closest(".filter-panel,.ib-filters") ? "panel" : document.activeElement.matches(".filters-btn,.ib-filters-btn") ? "button" : "out"));
        if (where === "out") break;
        await expect(panel, `${view}: focus on the ${where}`).toBeVisible();
        await page.keyboard.press("Tab");
      }
      await expect(panel, `${view}: the focus has left`).toBeHidden();
      await expect(filtersButton(page)).toHaveAttribute("aria-expanded", "false");
    }
    // A tap after a Tab is still a tap outside: it closes the panel and opens nothing under the finger.
    await open(page, "conversations");
    const stack = await Promise.all([oneRequest(), oneRequest(), oneRequest(), oneRequest()]);
    try {
      await page.reload();
      await expect(shown(page).locator(".cv-list .cell-btn").nth(4)).toBeVisible();
      await filtersButton(page).click();
      await panelOf(page).locator("select").first().focus();
      await page.keyboard.press("Tab");
      const below = (await panelOf(page).boundingBox()).y + (await panelOf(page).boundingBox()).height + 20;
      const titles = shown(page).locator(".cv-list .cell-btn");
      let tapped = false;
      for (const title of await titles.all()) {
        const box = await title.boundingBox();
        if (box.y < below || box.y + box.height > 800) continue;
        await page.mouse.click(box.x + 10, box.y + box.height / 2);
        tapped = true;
        break;
      }
      expect(tapped, "a row in sight under the panel").toBe(true);
      await expect(panelOf(page)).toBeHidden();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    } finally {
      for (const one of stack) await one.remove();
    }

    // A choice that draws the page again leaves the panel open.
    await open(page, "insights");
    await filtersButton(page).click();
    await panelOf(page).locator("select").first().focus();
    await panelOf(page).locator("select").first().selectOption({ index: 1 });
    await expect(shown(page)).toHaveAttribute("data-route", /site=/);
    await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
    await expect(panelOf(page)).toBeVisible();
  } finally {
    await waiting.remove();
  }
});

test("«Clear filters» in the panels of Insights and of the activity log, while something is on", async ({ page }) => {
  await phone(page);
  await twoOfEach(page);
  await signIn(page);
  const clear = () => panelOf(page).getByRole("button", { name: "Clear filters" });

  await open(page, "insights");
  await filtersButton(page).click();
  await expect(clear()).toHaveCount(0);
  await panelOf(page).locator("select").first().selectOption({ index: 1 });
  await expect(shown(page)).toHaveAttribute("data-route", /site=/);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
  await clear().click();
  await expect(shown(page)).not.toHaveAttribute("data-route", /site=/);
  await expect(filtersButton(page)).toHaveText("Filters");

  await open(page, "audit");
  await filtersButton(page).click();
  await expect(clear()).toBeHidden();
  const kind = panelOf(page).locator("select");
  const from = panelOf(page).getByLabel("From", { exact: true });
  await kind.selectOption({ index: 1 });
  await from.fill("2026-01-01");
  await shown(page).getByRole("searchbox").fill("example");
  await expect(filtersButton(page)).toHaveText("Filters (2)");
  await clear().click();
  await expect(kind).toHaveValue("");
  await expect(from).toHaveValue("");
  await expect(shown(page).getByRole("searchbox")).toHaveValue("");
  await expect(filtersButton(page)).toHaveText("Filters");
  await expect(panelOf(page)).toBeVisible();
  await expect(kind).toBeFocused();
  await expect(clear()).toBeHidden();
});

test("Conversations: a channel chosen keeps the period, also after a reload; «Clear filters» takes both off", async ({ page }) => {
  await phone(page);
  await twoOfEach(page);
  const waiting = await oneRequest();
  try {
    await signIn(page);
    await open(page, "conversations");
    const period = () => shown(page).getByLabel("Last activity");
    const clear = () => panelOf(page).getByRole("button", { name: "Clear filters" });
    await filtersButton(page).click();
    await expect(clear()).toBeHidden();
    await period().selectOption("7");
    await expect(clear()).toBeVisible();
    await panelOf(page).getByLabel("Channel").selectOption(seed().widgetId);
    await expect(shown(page)).toHaveAttribute("data-route", /site=/);
    await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
    await expect(period()).toHaveValue("7");
    await expect(filtersButton(page)).toHaveText("Filters (2)");
    // Another choice of the period stays through the next filter too.
    await period().selectOption("30");
    await panelOf(page).getByLabel("Assistant").selectOption({ index: 1 });
    await expect(shown(page)).toHaveAttribute("data-route", /assistant=/);
    await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
    await expect(period()).toHaveValue("30");
    await page.reload();
    await expect(period()).toHaveValue("30");
    await filtersButton(page).click();
    await clear().click();
    await expect(shown(page)).not.toHaveAttribute("data-route", /site=|days=/);
    await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
    await expect(period()).toHaveValue("");
    // A period chosen opens no panel on a later visit: it changed the list where it was.
    await filtersButton(page).click();
    await period().selectOption("1");
    await expect(shown(page)).toHaveAttribute("data-route", "#/conversations");
    await page.evaluate(() => (location.hash = "#/conversations"));
    await expect(period()).toHaveValue("");
    await expect(panelOf(page)).toBeHidden();
  } finally {
    await waiting.remove();
  }
});

test("operator hours: with larger text «+» stands at the end of the day's name, never alone on a line", async ({ page }) => {
  await phone(page);
  const before = await (await page.request.get("/v1/admin/operator-hours", { headers: headers() })).json();
  const day = [{ from: "09:00", to: "13:00" }];
  const res = await page.request.put("/v1/admin/operator-hours", { headers: headers(), data: { hours: { timeZone: "Europe/Rome", weekly: { mon: day, tue: [...day, { from: "14:00", to: "17:00" }], wed: day, thu: day, fri: day, sat: [], sun: [] }, exceptions: [], outsideHours: "contact", message: null } } });
  expect(res.status(), await res.text()).toBe(200);
  try {
    await signIn(page, { lang: "it" });
    await open(page, "hours");
    /** Each day: whether «+» shares its line with the day's name, and whether with the last time. */
    const days = () =>
      shown(page)
        .locator(".hours-day")
        .evaluateAll((all) =>
          all.map((d) => {
            const mid = (el) => (el ? el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 : null);
            const add = d.querySelector(".hours-ranges>.row-act");
            const near = (a, b) => b !== null && Math.abs(a - b) < 12;
            const last = [...d.querySelectorAll("select,.hours-ranges>.muted")].at(-1);
            return near(mid(add), mid(d.querySelector("strong"))) ? "name" : near(mid(add), mid(last)) ? "times" : "alone";
          }),
        );
    await expect.poll(days).toEqual(Array(7).fill("times"));
    await textSize(page, 20);
    await expect.poll(days).toEqual(Array(7).fill("name"));
    await shown(page).getByRole("button", { name: /Lunedì/ }).last().click();
    await expect(shown(page).locator(".hours-day").first().locator(".hours-range")).toHaveCount(2);
  } finally {
    await page.request.put("/v1/admin/operator-hours", { headers: headers(), data: { hours: before.hours } });
  }
});

test("MCP servers whose long names begin alike are told apart in the list", async ({ page }) => {
  await phone(page);
  const made = [];
  for (const end of ["produzione", "collaudo"]) {
    const res = await page.request.post("/v1/admin/mcp-servers", { headers: headers(), data: { name: `alike${end.slice(0, 3)}${Date.now().toString(36).slice(-5)}`, title: `Sistema di gestione delle segnalazioni dei cittadini - ${end}`, url: "http://127.0.0.1:9/mcp" } });
    expect(res.ok(), await res.text()).toBe(true);
    made.push((await res.json()).id);
  }
  try {
    await signIn(page);
    await textSize(page, 20);
    await open(page, "mcp");
    for (const id of made) {
      const name = shown(page).locator(`tr[data-id="${id}"] .row-head-name`);
      await expect(name).toBeVisible();
      expect(await name.evaluate((el) => el.scrollHeight - el.clientHeight), "cut off").toBeLessThanOrEqual(1);
    }
  } finally {
    for (const id of made) await page.request.delete(`/v1/admin/mcp-servers/${id}`, { headers: headers() });
  }
});

test("an alert that comes by itself leaves the buttons of an open window free", async ({ page }) => {
  await phone(page);
  // Reads one of the console's modules below.
  await fromSources(page);
  await signIn(page);
  await open(page, "widgets");
  const row = await openRow(shown(page).locator("tr[data-widget]").first());
  await row.locator('[data-focus-key="pause"]').click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toBeVisible();
  for (const size of [16, 20]) {
    await textSize(page, size);
    await page.evaluate(async () => (await import("/admin/lib/saving.js")).toast("New request: One-stop desk of the example website", { tone: "info", onGone: () => {}, action: { label: "Open", run: () => {} } }));
    const covered = () =>
      page.evaluate(() => {
        const t = document.querySelector(".toast").getBoundingClientRect();
        return [...document.querySelectorAll("dialog[open] .row.end button")].filter((b) => {
          const r = b.getBoundingClientRect();
          return t.left < r.right && t.right > r.left && t.top < r.bottom && t.bottom > r.top;
        }).map((b) => b.textContent);
      });
    await expect.poll(covered, `text at ${size} px`).toEqual([]);
    const box = await page.locator(".toast").boundingBox();
    expect(box.y + box.height, "on screen").toBeLessThanOrEqual(800);
  }
});

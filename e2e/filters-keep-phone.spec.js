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
  return { id, remove: () => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${id}`) };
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
  await expect(panelOf(page), "still open").toBeVisible();
  await expect(panelOf(page).locator("select").first()).toBeFocused();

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
    await expect(panelOf(page), "still open").toBeVisible();
    await expect(panelOf(page).getByLabel("Channel")).toBeFocused();
    // With only a period on; on a wide screen too, where the filters are on the page's row.
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.reload();
      await expect(period()).toBeAttached();
      if (width < 600) await filtersButton(page).click();
      await period().selectOption("7");
      await expect(page).toHaveURL(/days=7/);
      await clear().click();
      await expect(period()).toHaveValue("");
      await expect(panelOf(page).getByLabel("Channel"), `${width} px`).toBeFocused();
    }
    await phone(page);
    await page.reload();
    await expect(period()).toBeAttached();
    // A period chosen opens no panel on a later visit: it changed the list where it was.
    await filtersButton(page).click();
    await period().selectOption("1");
    await expect(page).toHaveURL(/days=1/);
    await page.evaluate(() => (location.hash = "#/conversations"));
    await expect(period()).toHaveValue("");
    await expect(panelOf(page)).toBeHidden();
  } finally {
    await waiting.remove();
  }
});

/** The answers of `url` wait until `release`; `asked(text)`: once one whose address holds `text` was asked for. */
async function held(page, url) {
  const seen = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const wait = async (route) => {
    seen.push(route.request().url());
    await gate;
    await route.fallback();
  };
  await page.route(url, wait);
  return {
    asked: (text) => expect.poll(() => seen.some((u) => u.includes(text)), `asked for ${text}`).toBe(true),
    release: async () => (release(), await page.unroute(url, wait)),
  };
}

test("who goes on typing in the search of Conversations does so in the list drawn with the first words", async ({ page }) => {
  await phone(page);
  const waiting = await oneRequest();
  const search = () => shown(page).getByRole("searchbox");
  const asked = () => page.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("q") ?? "");
  const drawnWith = (q) => expect(shown(page)).toHaveAttribute("data-route", `#/conversations${q ? `?${new URLSearchParams({ q })}` : ""}`);
  try {
    await signIn(page);
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await open(page, "overview");
      await open(page, "conversations");
      await search().click();
      await page.keyboard.type("request");
      await drawnWith("request");
      await expect(search(), `${width} px`).toBeFocused();
      // While the next list is read, and at the cursor, wherever that is.
      const list = await held(page, "**/v1/admin/conversations?*");
      await page.keyboard.type(" that");
      await list.asked("request+that");
      await page.keyboard.type(" waits");
      for (let i = 0; i < "request that waits".length; i++) await page.keyboard.press("ArrowLeft");
      await list.release();
      await drawnWith("request that waits");
      await expect(search()).toHaveValue("request that waits");
      await page.keyboard.type("A ");
      await drawnWith("A request that waits");
      await expect(search()).toBeFocused();
      await expect(shown(page).locator(".cv-list .cell-btn")).toHaveCount(1);
      // Back shows the words of the list it goes back to.
      await page.goBack();
      await drawnWith("request that waits");
      await expect(search()).toHaveValue("request that waits");
      // Enter looks at once, once: the wait of what was typed ends with it.
      await page.keyboard.press("End");
      await page.keyboard.type(" long");
      await page.keyboard.press("Enter");
      expect(await asked(), "before the wait of what is typed is over").toBe("request that waits long");
      await drawnWith("request that waits long");
      await page.waitForTimeout(700);
      expect(await asked()).toBe("request that waits long");
      await expect(search()).toBeFocused();
    }
  } finally {
    await waiting.remove();
  }
});

test("Overview: another number of days keeps the focus on it, and the usage part open with its choices", async ({ page }) => {
  await signIn(page);
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "conversations");
    await open(page, "overview");
    const usage = shown(page).locator("details", { hasText: "Usage and performance" });
    await expect(usage, "closed at first").not.toHaveAttribute("open");
    await usage.locator("summary").click();
    await usage.getByLabel("One row per").selectOption("hour");
    await usage.getByLabel("Split by").selectOption("widget");
    const days = shown(page).getByRole("button", { name: "30 days", exact: true });
    await days.focus();
    await page.keyboard.press("Enter");
    await expect(shown(page)).toHaveAttribute("data-route", "#/overview?days=30");
    await expect(days).toHaveAttribute("aria-pressed", "true");
    await expect(days, `${width} px`).toBeFocused();
    await expect(usage.getByLabel("One row per")).toBeVisible();
    await expect(usage.getByLabel("One row per")).toHaveValue("hour");
    await expect(usage.getByLabel("Split by")).toHaveValue("widget");
  }
  // Insights has the same control.
  await open(page, "insights");
  await shown(page).getByRole("button", { name: "90 days", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(shown(page)).toHaveAttribute("data-route", /days=90/);
  await expect(shown(page).getByRole("button", { name: "90 days", exact: true })).toBeFocused();
});

test("Back while the list of the words searched is still being read takes them back too, for good", async ({ page }) => {
  await phone(page);
  const waiting = await oneRequest();
  const asked = () => page.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("q") ?? "");
  try {
    await signIn(page);
    for (const view of ["conversations", "inbox"]) {
      await open(page, "overview");
      await open(page, view);
      const search = shown(page).getByRole("searchbox");
      await search.click();
      const list = await held(page, "**/v1/admin/conversations?*");
      await page.keyboard.type("nobody");
      await list.asked("q=nobody");
      await page.goBack();
      await expect.poll(asked, view).toBe("");
      await list.release();
      // Longer than the wait after the last key.
      await page.waitForTimeout(900);
      await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
      expect(await asked(), view).toBe("");
      await expect(search, view).toHaveValue("");
      // The list drawn, and a space after the words.
      await search.click();
      await page.keyboard.type("nobody ");
      await expect(shown(page)).toHaveAttribute("data-route", /[?&]q=nobody$/);
      await expect(search, view).toHaveValue("nobody ");
      await expect(search, view).toBeFocused();
      await page.goBack();
      await expect.poll(asked, view).toBe("");
      await page.waitForTimeout(900);
      expect(await asked(), view).toBe("");
      await expect(search, view).toHaveValue("");
      // Back twice, to the list before the one on screen.
      await search.click();
      await page.keyboard.type("no");
      await expect(shown(page)).toHaveAttribute("data-route", /[?&]q=no$/);
      await expect(search, view).toBeFocused();
      const longer = await held(page, "**/v1/admin/conversations?*");
      await page.keyboard.type("body");
      await longer.asked("q=nobody");
      await page.goBack();
      await expect.poll(asked, view).toBe("no");
      await page.goBack();
      await expect.poll(asked, view).toBe("");
      await longer.release();
      await page.waitForTimeout(900);
      await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
      expect(await asked(), view).toBe("");
      await expect(search, view).toHaveValue("");
    }
  } finally {
    await waiting.remove();
  }
});

test("words of a search given up for a reply not sent yet stay in the Inbox's search once the reply is sent", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  // One closed already: there leaving asks, while in one still open the reply waits.
  const closed = await oneRequest();
  await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_wait_ended_at = now(), handoff_resolved_at = now() WHERE id = ${closed.id}`);
  try {
    await signIn(page);
    await page.goto(`/admin/#/inbox?tab=resolved&c=${closed.id}`);
    const reply = shown(page).locator(".ib-input");
    const search = shown(page).getByRole("searchbox");
    await reply.fill("One moment");
    await search.click();
    await page.keyboard.type("nobody");
    await page.locator("dialog[open]").getByRole("button", { name: "Keep editing" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`c=${closed.id}$`));
    await shown(page).evaluate((el) => (el.id = "before-the-reply"));
    await reply.press("Control+Enter");
    // The page is drawn anew with the reply in it.
    await expect(page.locator("#before-the-reply")).toHaveCount(0);
    await expect(reply).toHaveValue("");
    await expect(search).toHaveValue("nobody");
  } finally {
    await closed.remove();
  }
});

test.describe("what an input method writes in a search", () => {
  const asked = (page) => page.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("q") ?? "");
  const box = (page) => shown(page).getByRole("searchbox");
  /** The search of `view` open with «A» typed (after `ready`), and what puts characters together in it. */
  const start = async (page, view, ready) => {
    const keys = await page.context().newCDPSession(page);
    await open(page, "overview");
    await open(page, view);
    await box(page).click();
    await ready?.();
    await page.keyboard.type("A");
    return {
      together: (text) => keys.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }),
      again: (text) => keys.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length, replacementStart: 0, replacementEnd: text.length }),
      there: (text) => keys.send("Input.insertText", { text }),
    };
  };
  const drawnWith = async (page, view, q) => {
    await expect.poll(() => asked(page), view).toBe(q);
    await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
    await expect(shown(page)).toHaveAttribute("data-route", new RegExp(`q=${encodeURIComponent(q)}`));
    await expect(box(page), view).toHaveValue(q);
    await expect(box(page), view).toBeFocused();
  };

  // On Android the keyboard writes every word of every language like this: nobody would find anything before a space.
  test("on an Android phone a word is searched while the keyboard still holds it", async ({ page }) => {
    await phone(page);
    const waiting = await oneRequest();
    try {
      await signIn(page);
      for (const view of ["conversations", "inbox"]) {
        const input = await start(page, view);
        await input.together("nna");
        await drawnWith(page, view, "Anna");
        // The keyboard takes the word up again, as it does wherever the cursor stands in one; Back leaves it for good.
        await input.again("Anna");
        await page.waitForTimeout(700);
        await page.goBack();
        await expect.poll(() => asked(page), view).toBe("");
        await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
        await page.waitForTimeout(900);
        expect(await asked(page), `${view}: Back stays`).toBe("");
        await expect(box(page)).toHaveValue("");
      }
    } finally {
      await waiting.remove();
    }
  });

  test.describe("on a computer", () => {
    test.use({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

    test("characters still being put together are not searched before they are there", async ({ page }) => {
      const waiting = await oneRequest();
      try {
        await signIn(page);
        for (const view of ["conversations", "inbox"]) {
          const input = await start(page, view);
          await input.together("bei");
          await expect(box(page)).toHaveValue("Abei");
          // Longer than the wait after the last key.
          await page.waitForTimeout(900);
          expect(await asked(page), `${view}: still being put together`).toBe("");
          await input.there("北");
          await drawnWith(page, view, "A北");
        }
      } finally {
        await waiting.remove();
      }
    });

    test("a list read meanwhile is drawn once they are there", async ({ page }) => {
      const waiting = await oneRequest();
      try {
        await signIn(page);
        for (const view of ["conversations", "inbox"]) {
          let list;
          const input = await start(page, view, async () => (list = await held(page, "**/v1/admin/conversations?*")));
          await list.asked("q=A");
          const first = await box(page).elementHandle();
          await input.together("bei");
          await list.release();
          await page.waitForTimeout(900);
          expect(await first.evaluate((el) => el === document.activeElement && el.value), `${view}: the same box`).toBe("Abei");
          await input.there("北");
          await drawnWith(page, view, "A北");
        }
      } finally {
        await waiting.remove();
      }
    });
  });
});

test("filters chosen one after the other while the list is still being read are all kept, in the page and in its address", async ({ page }) => {
  await phone(page);
  await twoOfEach(page);
  const waiting = await oneRequest();
  const site = seed().widgetId;
  const drawn = () => expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
  const params = () => page.evaluate(() => Object.fromEntries(new URLSearchParams(location.hash.split("?")[1] ?? "")));
  const period = () => shown(page).getByLabel("Last activity");
  const channel = () => panelOf(page).getByLabel("Channel");
  const assistant = () => panelOf(page).getByLabel("Assistant", { exact: true });
  const LIST = "**/v1/admin/conversations?*";
  /** The page, new and without filters, with its panel open. */
  const fresh = async (view) => {
    await open(page, "overview");
    await open(page, view);
    await filtersButton(page).click();
    await expect(panelOf(page)).toBeVisible();
  };
  try {
    await signIn(page);
    await test.step("a channel, then a period", async () => {
      await fresh("conversations");
      const list = await held(page, LIST);
      await channel().selectOption(site);
      await list.asked(site);
      await period().selectOption("7");
      await list.release();
      await expect.poll(params).toEqual({ site, days: "7" });
      await drawn();
      await expect(period()).toHaveValue("7");
      await expect(channel()).toHaveValue(site);
      await expect(filtersButton(page)).toHaveText("Filters (2)");
      await expect(panelOf(page), "still open").toBeVisible();
      await page.reload();
      await expect(channel()).toHaveValue(site);
      await expect(period()).toHaveValue("7");
    });
    await test.step("words, then a period before they are searched", async () => {
      await fresh("conversations");
      await shown(page).getByRole("searchbox").fill("nothing like this");
      await period().selectOption("7");
      await expect.poll(params).toEqual({ q: "nothing like this", days: "7" });
      await expect(shown(page).locator(".cv-list")).toContainText("No conversation matches.");
      await drawn();
      await expect(shown(page).locator(".cv-list .cell-btn")).toHaveCount(0);
      await expect(shown(page).getByRole("searchbox")).toHaveValue("nothing like this");
      await expect(period()).toHaveValue("7");
    });
    await test.step("a period, a channel, then an assistant", async () => {
      await fresh("conversations");
      await period().selectOption("30");
      const list = await held(page, LIST);
      await channel().selectOption(site);
      await list.asked(site);
      await assistant().selectOption({ index: 1 });
      const one = await assistant().inputValue();
      await list.release();
      await expect.poll(params).toEqual({ site, assistant: one, days: "30" });
      await drawn();
      await expect(channel()).toHaveValue(site);
      await expect(assistant()).toHaveValue(one);
      await expect(period()).toHaveValue("30");
    });
    await test.step("words, then «Clear filters» before they are searched", async () => {
      await fresh("conversations");
      await period().selectOption("7");
      await shown(page).getByRole("searchbox").fill("nothing like this");
      const list = await held(page, LIST);
      await panelOf(page).getByRole("button", { name: "Clear filters" }).click();
      await list.asked("limit=50");
      await channel().selectOption(site);
      await list.release();
      await expect.poll(params).toEqual({ site });
      await drawn();
      await expect(shown(page).getByRole("searchbox")).toHaveValue("");
      await expect(channel()).toHaveValue(site);
      await expect(period()).toHaveValue("");
    });
    for (const [view, url] of [["insights", "**/v1/admin/insights?*"], ["inbox", LIST]])
      await test.step(`${view}: a channel, then an assistant`, async () => {
        await fresh(view);
        const list = await held(page, url);
        await channel().selectOption(site);
        await list.asked(site);
        await assistant().selectOption({ index: 1 });
        const one = await assistant().inputValue();
        await list.release();
        await expect.poll(params).toMatchObject({ site, assistant: one });
        await drawn();
        await expect(channel()).toHaveValue(site);
        await expect(assistant()).toHaveValue(one);
        await expect(filtersButton(page)).toHaveText("Filters (2)");
      });
  } finally {
    await waiting.remove();
  }
});

test("operator hours: with larger text «+» stands at the end of the day's name, never alone on a line, and covers nothing", async ({ page }) => {
  await phone(page);
  const before = await (await page.request.get("/v1/admin/operator-hours", { headers: headers() })).json();
  const day = [{ from: "09:00", to: "13:00" }];
  const res = await page.request.put("/v1/admin/operator-hours", { headers: headers(), data: { hours: { timeZone: "Europe/Rome", weekly: { mon: day, tue: [...day, { from: "14:00", to: "17:00" }], wed: day, thu: day, fri: day, sat: [], sun: [] }, exceptions: [{ date: "2030-12-24", yearly: true, ranges: day, note: "" }], outsideHours: "contact", message: null } } });
  expect(res.status(), await res.text()).toBe(200);
  try {
    await signIn(page, { lang: "it" });
    await open(page, "hours");
    /** Each day: whether «+» shares its line with the day's name, and whether with the last time. */
    const days = () =>
      shown(page)
        .locator(".hours-day:not(.hours-special)")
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
    /** The controls and the days' names that a «+» stands on, and the special days whose «+» is over their times. */
    const wrong = () =>
      shown(page).locator(".hours-schedule").evaluate((schedule) => {
        const words = [...schedule.querySelectorAll(".hours-day>strong")].map((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return { name: el.textContent, box: range.getBoundingClientRect() };
        });
        const controls = [...schedule.querySelectorAll("button,select,input,label")].filter((el) => el.checkVisibility()).map((el) => ({ el, name: el.getAttribute("aria-label") ?? el.textContent, box: el.getBoundingClientRect() }));
        return [...schedule.querySelectorAll(".hours-ranges>.row-act")].flatMap((add) => {
          const a = add.getBoundingClientRect();
          const on = [...controls, ...words].filter(({ el, box: b }) => el !== add && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1);
          const early = add.closest(".hours-special") && a.top < add.parentElement.getBoundingClientRect().top - 1;
          return [...on.map(({ name }) => `${add.getAttribute("aria-label")} on ${name}`), ...(early ? [`${add.getAttribute("aria-label")} over its times`] : [])];
        });
      });
    for (const [width, size] of [[360, 16], [360, 20], [360, 28], [360, 32], [390, 20], [390, 32], [412, 32]]) {
      await page.setViewportSize({ width, height: 800 });
      await textSize(page, size);
      await expect.poll(wrong, `${width} px, text at ${size} px`).toEqual([]);
    }
    await phone(page);
    await textSize(page, 20);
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

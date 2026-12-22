// Settings on a phone (1.0.56, static/admin/lib/foldCards.js), 390 px wide with the text at 125 %: each card is its title
// and one line on how it stands, and a tap on the title opens it. A card with changes not saved or an error is open, the
// save bar and the browser's search work as before, and a wider screen shows every card whole.
import { allowConsoleError, expect, expectAccessible, seed, signIn, test } from "./helpers.js";
import { goTo } from "./dialog-actions.js";

const shown = (page) => page.locator("section.page:not(.pending)");
const card = (page, name) => shown(page).locator(`.${name}`);
const head = (page, name) => card(page, name).locator("h2>.card-head");
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await signIn(page);
  await goTo(page, "settings");
  await expect(head(page, "set-erase")).toBeVisible();
});

test("every card is its title and one line, tall enough for a finger, and the page a few screens long", async ({ page }) => {
  const cards = await shown(page).locator(".card").evaluateAll((els) =>
    els.filter((el) => el.offsetHeight).map((el) => {
      const button = el.querySelector("h2>.card-head");
      const parts = [...el.children].filter((x) => !x.matches("h2,.card-state")).map((x) => Math.round(x.getBoundingClientRect().height));
      const middle = el.getBoundingClientRect();
      return { name: button?.textContent, open: button?.getAttribute("aria-expanded"), height: Math.round(middle.height), room: Math.max(0, ...parts), wide: el.scrollWidth - el.clientWidth };
    }),
  );
  expect(cards.length).toBeGreaterThan(8);
  expect(cards.filter((c) => !c.name || c.open !== "false" || c.height < 44 || c.height > 130 || c.room || c.wide > 0)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(844 * 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // What they say: the values as they are.
  await expect(card(page, "set-sector").locator(".card-state")).toHaveText(/^(Company or other organization|Public administration)$/);
  await expect(card(page, "set-frame").locator(".card-state")).toHaveText(/^Show the frame: (On|Off)/);
  await expectAccessible(page, { include: "section.page:not(.pending)" });
});

test("a tap anywhere on a card, Enter and Space open it; several stay open; nothing moves but what is under it", async ({ page }) => {
  const sector = head(page, "set-sector");
  await expect(sector).toHaveAccessibleDescription(/organization|administration/i);
  const box = await card(page, "set-sector").boundingBox();
  const title = await sector.boundingBox();
  await page.touchscreen.tap(box.x + box.width - 8, box.y + box.height - 6);
  await expect(sector).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, "set-sector").getByRole("combobox")).toBeVisible();
  // The title stays where it was, from the first frame, and what it opened is still after that.
  expect((await sector.boundingBox()).y).toBeCloseTo(title.y, 0);
  const layouts = await page.evaluate(() => new Promise((done) => {
    const seen = new Set();
    let n = 0;
    const frame = () => {
      seen.add([...document.querySelectorAll("section.page .card, section.page .card-head")].map((e) => { const r = e.getBoundingClientRect(); return `${r.top.toFixed(1)} ${r.height.toFixed(1)}`; }).join());
      if (++n < 60) requestAnimationFrame(frame);
      else done(seen.size);
    };
    document.querySelector(".set-vendor .card-head").click();
    requestAnimationFrame(frame);
  }));
  expect(layouts).toBe(1);
  await expect(card(page, "set-vendor").locator("form")).toBeVisible();
  await expect(sector).toHaveAttribute("aria-expanded", "true");
  await sector.focus();
  await page.keyboard.press("Enter");
  await expect(card(page, "set-sector").getByRole("combobox")).toBeHidden();
  await page.keyboard.press("Space");
  await expect(card(page, "set-sector").getByRole("combobox")).toBeVisible();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement.closest(".set-sector form") !== null)).toBe(true);
  // What is closed is no stop of the keyboard.
  await head(page, "set-data").focus();
  await page.keyboard.press("Tab");
  await expect(sector).toBeFocused();
});

test("a card with changes not saved stays open with its save bar in view, and says what was saved once closed", async ({ page }) => {
  // The save is answered here: how long conversations are kept does not change on the server.
  let kept = 180;
  await page.route(/\/v1\/admin\/settings$/, async (route) => {
    const patch = route.request().method() === "PATCH" ? route.request().postDataJSON() : null;
    if (patch) kept = patch.retentionDays;
    const response = await page.request.get("/v1/admin/settings", { headers: headers() });
    await route.fulfill({ json: { ...(await response.json()), retentionDays: kept } });
  });
  const state = card(page, "set-data").locator(".card-state");
  // Until a period is set, the line says so in a few words; what to do about it is in the card.
  await expect(state).toHaveText("Conversations are kept forever");
  await goTo(page, "team");
  await goTo(page, "settings");
  await expect(state).toHaveText("Delete conversations after (days): 180");
  const data = head(page, "set-data");
  await data.click();
  const days = card(page, "set-data").locator('input[name="retentionDays"]');
  const save = card(page, "set-data").locator('.save-bar button[type="submit"]');
  await days.fill("120");
  await expect(data).toHaveAttribute("aria-disabled", "true");
  await data.click({ force: true });
  await expect(days).toBeVisible();
  await expect(save).toBeInViewport({ ratio: 1 });
  expect((await save.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await save.click();
  await expect(card(page, "set-data").getByRole("status").filter({ hasText: /^Saved at / })).toBeVisible();
  await expect(days).toBeVisible();
  await data.click();
  await expect(days).toBeHidden();
  await expect(state).toHaveText("Delete conversations after (days): 120");
});

test("Save keeps its place whether or not something changed, and each tick box's hint stands right under it", async ({ page }) => {
  const end = async (el) => { const b = await el.boundingBox(); return Math.round(b.x + b.width); };
  // The look has a second button, which takes a line of its own.
  for (const [name, change] of [["set-brand", (form) => form.getByRole("textbox").first().fill("Example desk")], ["set-data", (form) => form.locator('input[name="dailyTokenBudget"]').fill("50000")]]) {
    await head(page, name).click();
    const form = card(page, name).locator("form");
    const save = form.locator('.save-bar button[type="submit"]');
    const edge = await end(form);
    expect(Math.abs((await end(save)) - edge), name).toBeLessThanOrEqual(1);
    await change(form);
    await expect(form.locator('.save-status[data-state="unsaved"]')).toBeVisible();
    expect(Math.abs((await end(save)) - edge), `${name}, changed`).toBeLessThanOrEqual(1);
  }
  const form = card(page, "set-data").locator("form");
  const gaps = await form.locator(".fm-check:has(> .check-hint)").evaluateAll((els) =>
    els.map((el) => Math.round(el.querySelector(":scope > .check-hint").getBoundingClientRect().top - el.querySelector(".fm-check-text").getBoundingClientRect().bottom)),
  );
  expect(gaps.length).toBeGreaterThan(1);
  expect(Math.max(...gaps), "under a text of one line as of two").toBeLessThanOrEqual(5);
  // A finger still has 44 px: the space above the text and under it is the box's too.
  const text = form.locator(".fm-check:has(> .check-hint) .fm-check-text").last();
  await text.scrollIntoViewIfNeeded();
  const reached = await text.evaluate((el) => {
    const { left, top, bottom } = el.getBoundingClientRect();
    return [-21, 21].map((far) => el.closest("label").contains(document.elementFromPoint(left + 20, (top + bottom) / 2 + far)));
  });
  expect(reached).toEqual([true, true]);
});

test("a card that could not be read opens with its error; the browser's search opens the card that has the words", async ({ page }) => {
  allowConsoleError(page, /status of 500 .*\/settings\/recoveries/);
  await page.route("**/v1/admin/settings/recoveries", (route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "Not read." } } }));
  await goTo(page, "team");
  await goTo(page, "settings");
  await expect(shown(page).locator("#recovery-access .notice.error")).toBeVisible();
  await expect(shown(page).locator('.card-head[aria-expanded="true"]')).toHaveCount(1);
  // Chromium reads the closed parts too and tells the page before it scrolls to what it found.
  const closed = card(page, "set-erase").locator("form");
  await expect(closed).toHaveAttribute("hidden", "until-found");
  await closed.evaluate((el) => el.querySelector("input").dispatchEvent(new Event("beforematch", { bubbles: true })));
  await expect(card(page, "set-erase").getByRole("textbox")).toBeVisible();
});

test("on a wider screen every card is whole, without a button in its title", async ({ page }) => {
  await head(page, "set-sector").click();
  await page.setViewportSize({ width: 761, height: 900 });
  await expect(shown(page).locator(".card-head, .card-state, [hidden=until-found]")).toHaveCount(0);
  await expect(card(page, "set-erase").getByRole("textbox")).toBeVisible();
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(head(page, "set-sector")).toHaveAttribute("aria-expanded", "true");
  await expect(head(page, "set-erase")).toHaveAttribute("aria-expanded", "false");
});

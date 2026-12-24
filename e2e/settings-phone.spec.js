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

test("the cards of Insights and Knowledge, which stand in columns on a wide screen too, are whole on a phone", async ({ page }) => {
  for (const view of ["insights", "knowledge"]) {
    await goTo(page, view);
    await expect(shown(page).locator(".card:visible").nth(1), view).toBeVisible();
    await expect(shown(page).locator(".card h2:visible").first(), view).toBeVisible();
    // As long as a card of Settings takes to be folded: with the page.
    await page.waitForTimeout(300);
    await expect(shown(page).locator(".card-fold,.card-head"), view).toHaveCount(0);
  }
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

test("Save comes with the first change and keeps its place when it is taken back, and each tick box's hint stands right under it", async ({ page }) => {
  const end = async (el) => { const b = await el.boundingBox(); return Math.round(b.x + b.width); };
  // The look has a second button, which takes a line of its own and is always there.
  for (const [name, field, value] of [["set-brand", (form) => form.getByRole("textbox").first(), "Example desk"], ["set-data", (form) => form.locator('input[name="dailyTokenBudget"]'), "50000"]]) {
    await head(page, name).click();
    const form = card(page, name).locator("form");
    const save = form.locator('.save-bar button[type="submit"]');
    const edge = await end(form);
    await expect(save, name).toBeHidden();
    const before = await field(form).inputValue();
    await field(form).fill(value);
    await expect(form.locator('.save-status[data-state="unsaved"]')).toBeVisible();
    expect(Math.abs((await end(save)) - edge), `${name}, changed`).toBeLessThanOrEqual(1);
    await field(form).fill(before);
    await expect(save, name).toHaveText("No changes");
    expect(Math.abs((await end(save)) - edge), `${name}, as before`).toBeLessThanOrEqual(1);
    await field(form).fill(value);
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

/** A recovery of access that waits, and one that is over. */
const recoveries = (page) =>
  page.route("**/v1/admin/settings/recoveries", (route) =>
    route.fulfill({ json: { items: [
      { id: "rec_1", email: "new@example.org", newAddress: true, writtenRequest: "Letter of the mayor", status: "waiting", requestedBy: "Anna Example", requestedAt: "2026-12-20T10:00:00Z", reason: "Nobody can sign in", ticket: "T-1", sendAfter: "2026-12-23T10:57:00Z" },
      { id: "rec_2", email: "old@example.org", newAddress: false, writtenRequest: null, status: "sent", requestedBy: "Anna Example", requestedAt: "2026-09-20T10:00:00Z", reason: "Nobody can sign in", ticket: "T-0", sentAt: "2026-09-24T10:57:00Z" },
    ] } }));

test("what an owner must act on is open and in view when the console opens at Settings; closed, its line says what happens and when", async ({ page }) => {
  await recoveries(page);
  await page.reload();
  const title = shown(page).locator("#recovery-access .card-head");
  await expect(title).toHaveAttribute("aria-expanded", "true");
  await expect(title).toBeInViewport({ ratio: 1 });
  // Not under the bar at the top of the page, and the row that waits is open too: what to do is in sight.
  expect(await title.evaluate((el) => { const { left, top, height } = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(left + 4, top + height / 2)); })).toBe(true);
  await expect(shown(page).getByRole("button", { name: "Cancel the recovery" })).toBeInViewport({ ratio: 1 });
  await title.click();
  const line = shown(page).locator("#recovery-access .card-state");
  await expect(line).toHaveClass(/\bwarn\b/);
  await expect(line).toHaveText(/^The link goes on .*2026/);
  // Drawn again, it stays closed; opened from the menu, it opens again but nothing scrolls.
  await goTo(page, "team");
  await goTo(page, "settings");
  await expect(title).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("a closed card's line is one line, two for a warning, its second value whole; its fields are no stops of the keyboard", async ({ page }) => {
  const lines = () =>
    shown(page).locator(".card-fold:not(.open) .card-state:not([hidden])").evaluateAll((els) =>
      els.map((el) => {
        const one = parseFloat(getComputedStyle(el).lineHeight);
        const second = el.matches(".bad,.warn,.named") ? null : el.children[1];
        const inSight = second && second.getBoundingClientRect().top < el.getBoundingClientRect().bottom - 2;
        const whole = second && second.scrollWidth <= second.clientWidth + 1 && second.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1;
        return { says: el.textContent, rows: Math.round(el.getBoundingClientRect().height / one), most: el.matches(".bad,.warn,.named") ? 2 : 1, second: inSight ? (whole ? "whole" : "cut") : "out of sight" };
      }),
    );
  // At every width of a phone: a value that stops fitting leaves the line, it is never cut.
  const seconds = new Set();
  for (let width = 430; width >= 320; width -= 10) {
    await page.setViewportSize({ width, height: 844 });
    const now = await lines();
    expect(now.length).toBeGreaterThan(4);
    expect(now.filter((l) => l.rows > l.most || l.second === "cut"), `${width} px`).toEqual([]);
    for (const l of now) seconds.add(l.second);
  }
  expect([...seconds].sort()).toEqual(["out of sight", "whole"]);
  await page.setViewportSize({ width: 390, height: 844 });
  // From the first card's title, Tab goes from title to title.
  await head(page, "set-data").focus();
  const stops = [];
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => document.activeElement.className));
  }
  expect(stops).toEqual(Array(5).fill("card-head"));
});

test("the phone turned: the card one was reading, or writing in, is open and in view", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(shown(page).locator(".card-head")).toHaveCount(0);
  const id = card(page, "set-erase").getByRole("textbox");
  await id.click();
  await page.keyboard.type("anon:12");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(head(page, "set-erase")).toHaveAttribute("aria-expanded", "true");
  await expect(id).toBeFocused();
  await expect(id).toBeInViewport({ ratio: 1 });
  await page.keyboard.type("3");
  await expect(id).toHaveValue("anon:123");
  // Nothing focused: the card before the person.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => document.activeElement.blur());
  await card(page, "set-vendor").evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(head(page, "set-vendor")).toHaveAttribute("aria-expanded", "true");
  await expect(head(page, "set-vendor")).toBeInViewport({ ratio: 1 });
});

test("the save bar keeps its height while the form is saved", async ({ page }) => {
  await page.route(/\/v1\/admin\/settings$/, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const response = await page.request.get("/v1/admin/settings", { headers: headers() });
    await route.fulfill({ json: { ...(await response.json()), ...route.request().postDataJSON() } });
  });
  await head(page, "set-data").click();
  const form = card(page, "set-data").locator("form");
  await form.locator('input[name="dailyTokenBudget"]').fill("50000");
  await expect(form.locator('.save-status[data-state="unsaved"]')).toBeVisible();
  await page.evaluate(() => {
    window.heights = new Set();
    const bar = document.querySelector(".set-data .save-row");
    const read = () => {
      window.heights.add(Math.round(bar.getBoundingClientRect().height));
      requestAnimationFrame(read);
    };
    read();
  });
  await form.locator('.save-bar button[type="submit"]').click();
  await expect(form.getByRole("status").filter({ hasText: /^Saved at / })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => [...window.heights])).toHaveLength(1);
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

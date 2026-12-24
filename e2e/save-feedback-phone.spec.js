// On a phone 390 px wide with the text at 125 % (1.0.55): a Team row says who, the state and the role, and opens the
// rest; every control there is big enough for a finger; nothing is wider than the screen; a long page form keeps Save at
// the bottom of the screen, in one row with its state, and an error there takes a third of the screen at most. The rows of
// every list: rows-phone.spec.js.
import { allowConsoleError, expect, openCategory, seed, signIn, test } from "./helpers.js";
import { goTo, openCards, openRow } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
});

/** How far the page is wider than the screen. */
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
/** The visible buttons of `row` lower than a finger needs (44 px), by name. */
const small = (row) =>
  row.locator("button:visible").evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.getAttribute("aria-label") ?? el.textContent));

test("a Team row on a phone: the name opens it, and every control is big enough for a finger", async ({ page }) => {
  const email = `phone-row-${Date.now()}@example.com`;
  const user = await (await page.request.post("/v1/admin/users", { headers: headers(), data: { email, name: "Phone row e2e", role: "viewer" } })).json();
  try {
    await signIn(page);
    await goTo(page, "team");
    const person = shown(page).getByRole("row").filter({ hasText: email });
    // Closed: who, the state and the role; the actions and the other values under them once it is open.
    const head = person.getByRole("button", { name: /^Phone row e2e/ });
    const signInCell = person.locator('td[data-label="Last sign-in"]');
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(head).toContainText("invited");
    await expect(head).toContainText("Viewer");
    await expect(signInCell).toBeHidden();
    await expect(person.getByRole("button", { name: "More actions for Phone row e2e" })).toBeHidden();
    expect(await small(person)).toEqual([]);
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(signInCell).toBeVisible();
    await expect(person.getByRole("button", { name: /^(Send set-password link|Copy link)$/ })).toBeVisible();
    await expect(person.getByRole("button", { name: "More actions for Phone row e2e" })).toBeVisible();
    expect(await small(person)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await head.click();
    await expect(signInCell).toBeHidden();
  } finally {
    await page.request.delete(`/v1/admin/users/${user.id}`, { headers: headers() });
  }
});

test("a long page form on a phone keeps Save at the bottom of the screen once it has a change", async ({ page }) => {
  await signIn(page);
  await goTo(page, "settings");
  await openCards(page);
  const forms = shown(page).locator("form:has(.save-bar.sticky)");
  const heights = await forms.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  const longest = forms.nth(heights.indexOf(Math.max(...heights)));
  expect(Math.max(...heights)).toBeGreaterThan(844);
  await longest.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const save = longest.locator('.save-bar.sticky button[type="submit"]');
  await expect(save).not.toBeInViewport();
  const field = longest.locator("input:not([type=file], [type=color], [type=checkbox], [type=radio], [type=number]):not(:disabled):not([readonly])").first();
  await field.fill("Example");
  await longest.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(save).toBeInViewport({ ratio: 1 });
  expect((await save.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test("a widget's window on a phone: its title, its parts and its fields start together, and a choice's circle keeps its size", async ({ page }) => {
  await signIn(page);
  await goTo(page, "widgets");
  await (await openRow(shown(page).locator("tbody tr").first())).getByRole("button", { name: /^Edit/ }).click();
  const dlg = page.locator("dialog[open]");
  await openCategory(page, "Texts for visitors");
  const choices = dlg.locator("label.choice:visible");
  await expect(choices.first()).toBeVisible();
  const at = await choices.evaluateAll((all) => all.map((el) => ({ width: el.querySelector("input").getBoundingClientRect().width, words: el.querySelector("span").getBoundingClientRect().left })));
  expect(at.length).toBeGreaterThan(1);
  // One of them has a long explanation: it squeezed its circle, and its words started before the other's.
  for (const x of at) expect(x.width, JSON.stringify(at)).toBe(20);
  expect(new Set(at.map((x) => Math.round(x.words))).size, JSON.stringify(at)).toBe(1);
  const left = (selector) => dlg.locator(selector).first().evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().left; });
  expect(Math.abs((await left(":scope > .top h2")) - (await left(".sf-panel:not([hidden]) h3, .sf-panel:not([hidden]) h2")))).toBeLessThan(1.1);
});

test("what unfolds on a phone is big enough for a finger, and a second line starts under the first", async ({ page }) => {
  await signIn(page);
  await goTo(page, "mcp");
  const summary = shown(page).locator("details.fold>summary").first();
  await expect(summary).toBeVisible();
  const lines = await summary.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = el.getBoundingClientRect();
    return { height: box.height, starts: [...new Set([...range.getClientRects()].filter((r) => r.width > 20).map((r) => Math.round(r.left)))] };
  });
  // The words take two lines here («Use this knowledge from other AI tools» with large text).
  expect(lines.starts, JSON.stringify(lines)).toHaveLength(1);
  expect(lines.height).toBeGreaterThanOrEqual(44);
  await goTo(page, "settings");
  await openCards(page);
  const advanced = shown(page).locator(".fm-more:not(.fm-more-inline)>summary:visible");
  await expect(advanced.first()).toBeVisible();
  expect(Math.min(...(await advanced.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height))))).toBeGreaterThanOrEqual(44);
});

test("a conversation's title and its «⋯» stand on one line on a phone", async ({ page }) => {
  await page.route(/\/v1\/admin\/conversations(\?|$)/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const at = new Date().toISOString();
    const row = { id: "conv_e2e_line", title: "Good morning", messageCount: 2, createdAt: at, updatedAt: at, lastMessageAt: at, subjectId: "anon:e2e-line", subjectKind: "anonymous" };
    const other = { ...row, id: "conv_e2e_line_2", title: "Good evening" };
    await route.fulfill({ response, json: { ...json, items: [row, other].map((x) => ({ ...(json.items?.[0] ?? {}), ...x })) } });
  });
  await signIn(page);
  await goTo(page, "conversations");
  const middle = (el) => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; };
  // The first row has no room of its own above, the others do.
  for (const title of ["Good morning", "Good evening"]) {
    const row = shown(page).locator("tbody tr").filter({ hasText: title });
    await expect(row).toHaveCount(1);
    expect(Math.abs((await row.locator(".cell-btn").evaluate(middle)) - (await row.locator("td.row .btn").last().evaluate(middle))), title).toBeLessThan(1.1);
  }
});

test("the bar at the bottom of a phone's screen is one row, the state and Save; what else a form offers is at its end, and an error takes a third of the screen at most", async ({ page }) => {
  await signIn(page);
  await goTo(page, "settings");
  await openCards(page);
  const form = shown(page).locator('form:has(input[name="brand.name"])');
  const bar = form.locator(".save-bar");
  const restore = form.getByRole("button", { name: "Restore the default look" });
  const save = bar.locator('button[type="submit"]');
  await form.locator('input[name="brand.name"]').fill("Example");
  await expect(bar.locator(".save-status")).toHaveText("Unsaved changes");
  const middle = (el) => el.evaluate((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
  /** The bar at the bottom of the screen: one row as tall as the button, the state at its start and the button at its end. */
  const oneRow = async () => {
    await expect(bar).toHaveCSS("position", "sticky");
    expect(Math.abs((await middle(bar.locator(".save-status"))) - (await middle(save)))).toBeLessThanOrEqual(1);
    const [row, state, button] = [await bar.locator(".save-row").boundingBox(), await bar.locator(".save-status").boundingBox(), await save.boundingBox()];
    expect(row.height).toBeLessThan(button.height + 1);
    expect(Math.abs(state.x - row.x)).toBeLessThan(1);
    expect(Math.abs(button.x + button.width - row.x - row.width)).toBeLessThan(1);
  };
  await oneRow();
  await expect(restore).not.toBeInViewport();
  // At the form's end, over the bar.
  await restore.scrollIntoViewIfNeeded();
  const [above, below] = [await restore.boundingBox(), await bar.boundingBox()];
  expect(above.y + above.height).toBeLessThanOrEqual(below.y);

  // Refused, with a long reason: a third of the screen, from its first line, each time.
  allowConsoleError(page, /status of 503 .*\/v1\/admin\/settings$/);
  await page.route("**/v1/admin/settings", (route) => (route.request().method() === "PATCH" ? route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "not now ".repeat(80), requestId: "01EXAMPLE" } } }) : route.fallback()));
  const answer = bar.locator(".form-answer");
  for (let i = 0; i < 2; i++) {
    await save.click();
    const said = answer.getByRole("alert");
    await expect(said).toBeVisible();
    await expect.poll(() => answer.evaluate((el) => el.scrollTop)).toBe(0);
    await said.locator("details").evaluate((el) => (el.open = true));
    await expect.poll(() => answer.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(20);
    expect((await answer.boundingBox()).height).toBeLessThanOrEqual(844 / 3);
    expect((await bar.boundingBox()).height).toBeLessThan(844 * 0.45);
    await expect(save).toBeInViewport({ ratio: 1 });
    await oneRow();
    await answer.evaluate((el) => el.scrollTo(0, 1e6));
  }
  // Another reason in the first one's place at once, as a check made in the page gives it: from its first line too.
  await answer.evaluate((el) => el.replaceChildren(el.firstElementChild.cloneNode(true)));
  await expect.poll(() => answer.evaluate((el) => [el.scrollTop, el.scrollHeight > el.clientHeight + 20])).toEqual([0, true]);

  // Saved: the time beside «No changes», still one row.
  await page.unroute("**/v1/admin/settings");
  await page.route("**/v1/admin/settings", (route) => (route.request().method() === "PATCH" ? route.fulfill({ json: { brand: { name: "Example" } } }) : route.fallback()));
  await save.click();
  await expect(bar.locator(".save-status")).toHaveText(/^Saved at /);
  await expect(save).toHaveText("No changes");
  await oneRow();

  // The same form on a wider screen: beside Save, as before.
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(bar.getByRole("button", { name: "Restore the default look" })).toBeVisible();
  expect(Math.abs((await middle(restore)) - (await middle(save)))).toBeLessThanOrEqual(1);
});

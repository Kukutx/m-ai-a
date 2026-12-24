// On a phone, what the inbox's stream says leaves what one is choosing as it is (1.0.58): the boxes «Select» asked for, the
// rows ticked and the bar stay when the list is read again, but for a row that is gone; the search and the filters of an
// empty view come back with its first request, in the same draw, and go with the last one.
import { expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

/** The stream waits up to 3 s for an event whose number is missing, as after a test's conversations were deleted. */
const SOON = 6000;
const made = [];
test.beforeEach(() => test.setTimeout(90_000));
test.afterEach(async ({ page }) => {
  await page.close();
  await withTestDatabase(async (sql) => {
    if (made.length) await sql`DELETE FROM conversations WHERE id IN ${sql(made)}`;
    made.length = 0;
    await sql`DELETE FROM rate_limits`;
  });
});

/** Someone on the test site asks for a person: their conversation. */
async function asks(request, title) {
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const post = async (path, data, token) => {
    const res = await request.post(path, { data, headers: { origin, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  const { token } = await post("/v1/sessions", { widgetId: seed().widgetId, anonymousId: `e2e-live-phone-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` });
  const { id } = await post("/v1/conversations", {}, token);
  made.push(id);
  await withTestDatabase((sql) => sql`UPDATE conversations SET title = ${title} WHERE id = ${id}`);
  await post(`/v1/conversations/${id}/handoff`, { reason: "Vorrei parlare con una persona" }, token);
  return id;
}
/** A colleague closes it. */
async function closes(request, id) {
  const res = await request.post(`/v1/admin/conversations/${id}/release`, { headers: { authorization: `Bearer ${seed().adminKey}` }, data: { resolve: true } });
  expect(res.ok(), await res.text()).toBe(true);
}

test("a request that comes in or goes leaves the boxes, the ticks and the bar; an empty view gets its search back with the first one", async ({ page, request }) => {
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE handoff_at IS NOT NULL`);
  await signInAs(page, "agent");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/#/inbox?tab=waiting");
  const shown = page.locator("section.page:not(.pending):not([aria-busy])");
  const pane = shown.locator(".ib-listpane");
  const row = (id) => shown.locator(`.ib-item[data-id="${id}"]`);
  const search = shown.getByRole("searchbox");
  await expect(pane).toHaveClass(/ib-bare/);
  await expect(search).toBeHidden();
  // Whether the page ever shows a request without the search, or the search over nothing.
  await page.evaluate(() => {
    window.__apart = 0;
    const look = () => {
      const p = document.querySelector("section.page:not(.pending) .ib-listpane");
      if (p && p.classList.contains("ib-bare") === !!p.querySelector(".ib-item")) window.__apart++;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });

  const first = await asks(request, "Certificato di residenza");
  await expect(row(first)).toBeVisible({ timeout: SOON });
  await expect(search).toBeVisible();
  const second = await asks(request, "Carta d'identità");
  await expect(row(second)).toBeVisible({ timeout: SOON });

  const select = shown.getByRole("button", { name: "Select", exact: true });
  const bar = shown.locator(".ib-bulk");
  const boxes = shown.locator(".ib-check").filter({ visible: true });
  await select.tap();
  await row(first).tap({ position: { x: 60, y: 20 } });
  await row(second).tap({ position: { x: 60, y: 20 } });
  await expect(bar).toContainText("Selected: 2");
  await bar.evaluate((b) => (b.firstElementChild.__same = true));

  // One comes in: the boxes stay, on it too, and nothing is unticked nor drawn again.
  const third = await asks(request, "Avviso TARI");
  await expect(row(third)).toBeVisible({ timeout: SOON });
  await expect(select).toHaveAttribute("aria-pressed", "true");
  await expect(boxes).toHaveCount(3);
  for (const [id, on] of [[first, true], [second, true], [third, false]]) await expect(row(id).locator(".ib-check")).toBeChecked({ checked: on });
  await expect(bar).toContainText("Selected: 2");
  expect(await bar.evaluate((b) => b.firstElementChild.__same)).toBe(true);

  // One ticked goes: only its tick goes with it.
  await closes(request, first);
  await expect(row(first)).toHaveCount(0, { timeout: SOON });
  await expect(bar).toContainText("Selected: 1");
  await expect(row(second).locator(".ib-check")).toBeChecked();
  await expect(boxes).toHaveCount(2);

  // The last ones go: no boxes, no bar, no search over nothing.
  await closes(request, second);
  await closes(request, third);
  await expect(shown.locator(".ib-item")).toHaveCount(0, { timeout: SOON });
  await expect(bar).toBeHidden();
  await expect(select).toBeHidden();
  await expect(pane).toHaveClass(/ib-bare/);
  await expect(search).toBeHidden();
  expect(await page.evaluate(() => window.__apart)).toBe(0);
});

test("Conversations opened empty has its search, filters and export with the first one that comes in by itself", async ({ page, request }) => {
  await signInAs(page, "admin");
  await page.setViewportSize({ width: 390, height: 844 });
  // Empty until the first one is there: the other tests' conversations stay in the database.
  let empty = true;
  await page.route(/\/v1\/admin\/conversations\?(?!.*limit=200)/, (route) => (empty ? route.fulfill({ json: { items: [], nextCursor: null } }) : route.continue()));
  await page.goto("/admin/#/conversations");
  const shown = page.locator("section.page:not(.pending):not([aria-busy])");
  const tools = [shown.getByRole("searchbox"), shown.getByRole("button", { name: "Filters" }), shown.getByRole("button", { name: "Export" })];
  await expect(shown.getByText("No conversations yet.")).toBeVisible();
  for (const tool of tools) await expect(tool).toBeHidden();
  await page.waitForTimeout(2200);
  empty = false;
  await asks(request, "Certificato di residenza");
  await expect(shown.locator(".cv-list tbody tr").filter({ hasText: "Certificato di residenza" })).toBeVisible({ timeout: SOON });
  for (const tool of tools) await expect(tool).toBeVisible();
  // They work: the search leaves the one it is for.
  await tools[0].fill("residenza");
  await expect(page).toHaveURL(/[?&]q=residenza/);
  await expect(shown.locator(".cv-list tbody tr:not([hidden])").first()).toContainText("Certificato di residenza");
});

import { expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";
import { readAgain } from "./helpers.js";
test.use({ viewport: { width: 1526, height: 790 } });
test.beforeEach(() => test.setTimeout(90_000));
const made = [];
test.afterEach(async ({ page }) => {
  await page.close();
  await withTestDatabase(async (sql) => { if (made.length) await sql`DELETE FROM conversations WHERE id IN ${sql(made)}`; made.length = 0; await sql`DELETE FROM rate_limits`; });
});
/** The number as another tab of the same person gives it: the same show(), at once. */
const setN = (page, n) =>
  page.evaluate((n) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("m-ai-a-admin-waiting:"));
    const ids = Array.from({ length: n }, (_, i) => `conv_${i}`);
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), ids, keys: ids, more: false }));
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }, n);
const entry = (page) => page.locator('.nav [data-view="inbox"]');
const badge = (page) => page.locator('.nav [data-view="inbox"] .nav-count');
const shows = (page) => page.evaluate(() => { const b = document.querySelector('.nav [data-view="inbox"] .nav-count'); return b?.checkVisibility() ? b.firstElementChild.textContent : ""; });
async function ready(page) {
  await signInAs(page, "agent");
  await page.goto("/admin/#/conversations");
  await expect(page.locator("section.page:not(.pending) .cv-list")).toBeVisible();
  await page.waitForTimeout(1500);
}
const nameOf = async (page) => {
  const s = await page.context().newCDPSession(page);
  const { nodes } = await s.send("Accessibility.getFullAXTree");
  return nodes.filter((n) => !n.ignored && ["button", "link"].includes(n.role?.value) && /^Inbox/.test(n.name.value)).map((n) => n.name.value);
};
for (const rail of [false, true])
  for (const [a, b] of [[3, 4], [0, 1], [9, 10], [1, 0], [99, 100], [100, 0]])
    test(`mouse, ${rail ? "folded" : "open"}: ${a} to ${b}`, async ({ page }) => {
      await ready(page);
      if (rail) { await page.locator(".side .side-fold").click(); await page.waitForTimeout(500); }
      // Where the number is, whether there is one or not.
      await setN(page, 5);
      await expect(badge(page)).toBeVisible();
      const r = await badge(page).boundingBox();
      await setN(page, a);
      expect(await shows(page)).toBe(a > 99 ? "99+" : a ? String(a) : "");
      const before = await nameOf(page);
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      await page.mouse.down();
      await setN(page, b);
      const then = await shows(page);
      await page.mouse.up();
      await expect(page).toHaveURL(/#\/inbox/, { timeout: 3000 });
      expect(then).toBe(b > 99 ? "99+" : b ? String(b) : "");
      await page.goto("/admin/#/conversations");
      await setN(page, b);
      console.log(`NAMES ${rail ? "rail" : "open"} ${a}->${b}: ${JSON.stringify(before)} -> ${JSON.stringify(await nameOf(page))}`);
    });
test("keyboard keeps the entry in focus, a click made by a program on the number opens the Inbox", async ({ page }) => {
  await ready(page);
  await setN(page, 2);
  await entry(page).focus();
  await page.keyboard.down("Space");
  await setN(page, 0);
  await page.keyboard.up("Space");
  if (!/inbox/.test(page.url())) await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/inbox/);
  await page.goto("/admin/#/conversations");
  await setN(page, 2);
  const held = await badge(page).locator("[aria-hidden]").elementHandle();
  await setN(page, 12);
  await held.evaluate((el) => el.click());
  await expect(page).toHaveURL(/#\/inbox/);
});
async function readAgainOld(page) {
  let done = false;
  const read = page.waitForResponse((r) => r.url().includes("/v1/admin/conversations/counts"), { timeout: 20_000 }).then(() => (done = true));
  while (!done) {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await Promise.race([read, page.waitForTimeout(500)]);
  }
}
for (const [name, again] of [["new", readAgain], ["old", readAgainOld]])
  test(`readAgain ${name}: a reading already on its way does not count`, async ({ page }) => {
    await signInAs(page, "agent");
    await page.goto("/admin/#/inbox?tab=waiting");
    await expect(page.locator("section.page:not(.pending) .ib-list")).toBeVisible();
    await page.waitForTimeout(2500);
    let got; const list = new Promise((ok) => (got = ok));
    await page.route(/\/v1\/admin\/conversations\?(?!.*limit=200)/, async (route) => { const response = await route.fetch(); got(); await new Promise((r) => setTimeout(r, 1000)); await route.fulfill({ response }); }, { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await list;
    const id = `conv_RVPROBE${Date.now().toString(36).toUpperCase()}`;
    await withTestDatabase(async (sql) => {
      const [w] = await sql`SELECT id, tenant_id, assistant_id FROM widgets WHERE id = ${seed().widgetId}`;
      const at = new Date(Date.now() - 60_000);
      await sql`INSERT INTO conversations ${sql({ id, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: w.id, subject_id: `anon:${id}`, subject_kind: "anonymous", title: "Prova", created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "x" })}`;
    });
    made.push(id);
    await again(page);
    await page.waitForTimeout(400);
    const there = await page.locator(`section.page:not(.pending) .ib-item[data-id="${id}"]`).count();
    console.log(`READAGAIN ${name}: ${there}`);
    expect(there).toBe(1);
  });

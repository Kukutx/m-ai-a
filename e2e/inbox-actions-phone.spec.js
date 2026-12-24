// A request open on a phone or a tablet, at its newest message: every action is in reach, in the row that stays in sight or
// behind «⋯» in it (1.0.59). The row has as many as fit, never a line more; taking the request over moves none; the menu
// stays open while a message comes in, and a second press on what it held does nothing.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const id = (prefix) => `${prefix}_E2EAP${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { requests: [], colleague: null };
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const says = (sql, tenant, cid, content, at = new Date(), role = "user") => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenant, conversation_id: cid, role, content, status: "complete", created_at: at })}`;

/** A request with more messages than a screen holds: its id. */
async function add(title, row = {}) {
  const cid = id("conv");
  const at = new Date(Date.now() - 30 * 60_000);
  await withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT tenant_id, assistant_id FROM widgets WHERE id = ${seed().widgetId}`;
    made.tenant = w.tenant_id;
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: seed().widgetId, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_asked_at: at, handoff_notified_at: at, handoff_reason: "Vorrei parlare con una persona", ...row })}`;
    for (let k = 0; k < 14; k++) await says(sql, w.tenant_id, cid, `Messaggio ${k + 1} allo sportello.`, new Date(at.getTime() + k * 1000), k % 2 ? "assistant" : "user");
  });
  made.requests.push(cid);
  return cid;
}
const state = async (cid) => (await withTestDatabase((sql) => sql`SELECT mode, handoff_resolved_at FROM conversations WHERE id = ${cid}`))[0];

test.beforeAll(async ({ request }) => {
  const res = await request.post("/v1/admin/users", { headers: headers(), data: { email: `collega-${Date.now()}@example.com`, name: "Collega Example", role: "agent" } });
  expect(res.ok(), await res.text()).toBe(true);
  made.colleague = (await res.json()).id;
});
// The page first: it goes on reading its request.
test.afterEach(async ({ page }) => {
  await page.goto("about:blank");
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(made.requests)}`);
});
test.afterAll(async () => {
  await withTestDatabase((sql) => sql`DELETE FROM console_users WHERE id = ${made.colleague}`);
});

const shownAt = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
async function open(page, cid) {
  await page.goto("about:blank");
  await page.goto(`/admin/#/inbox?tab=waiting&c=${cid}`);
  const shown = shownAt(page);
  await expect(shown.locator(".ib-msg").last()).toBeInViewport();
  await page.evaluate(() => document.fonts.ready);
  return shown;
}
const textAt = async (page, px) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8125) } });
/** The row in sight: its buttons by name with their boxes, whether each is whole in it, and how much taller they make it than the main action alone. */
const rowOf = (shown) =>
  shown.locator(".ib-head-top").evaluate((row) => {
    const box = (el) => el.getBoundingClientRect();
    const r = box(row);
    const all = [...row.querySelectorAll(".ib-buttons>.btn,.row-more")].filter((b) => b.checkVisibility());
    const boxes = all.map((b) => ({ name: b.classList.contains("row-more") ? "⋯" : (b.getAttribute("aria-label") ?? b.textContent), x: Math.round(box(b).x), w: Math.round(box(b).width), h: Math.round(box(b).height) }));
    const whole = all.every((b) => box(b).left >= r.left && box(b).right <= Math.min(r.right, innerWidth) - 7 && box(b).top >= r.top && box(b).bottom <= r.bottom && b.scrollWidth <= b.clientWidth + 1);
    const apart = all.every((a, i) => all.every((b, j) => i === j || box(a).right <= box(b).left || box(b).right <= box(a).left || box(a).bottom <= box(b).top || box(b).bottom <= box(a).top));
    const rest = all.filter((b) => !b.classList.contains("ib-main"));
    const height = r.height;
    for (const b of rest) b.style.display = "none";
    const alone = box(row).height;
    for (const b of rest) b.style.display = "";
    return { boxes, whole, apart, sight: r.top >= 0 && r.bottom <= innerHeight, grows: Math.round(height - alone), wide: document.documentElement.scrollWidth - innerWidth };
  });

for (const [width, px, waiting, taken] of [
  [390, 16, ["Prendi in carico", "Trasferisci a…"], ["Segna come risolta", "Trasferisci a…"]],
  [360, 16, ["Prendi in carico", "Trasferisci a…"], ["Segna come risolta", "Trasferisci a…"]],
  [360, 20, ["Prendi in carico"], ["Segna come risolta"]],
  [768, 16, ["Prendi in carico", "Trasferisci a…"], ["Segna come risolta", "Trasferisci a…"]],
  [900, 16, ["Prendi in carico", "Trasferisci a…", "Segna come risolta"], ["Segna come risolta", "Trasferisci a…", "Restituisci all'assistente"]],
]) {
  test(`at ${width} px with ${px} px text every action of an open request is in reach at its newest message, in one row, and taking it over moves none`, async ({ page }) => {
    await signInAs(page, "agent", { lang: "it" });
    if (px !== 16) await textAt(page, px);
    await page.setViewportSize({ width, height: 800 });
    const shown = await open(page, await add("Permesso di sosta per residenti"));
    const more = shown.locator(".ib-head-top .row-more");
    const items = shown.locator(".ib-head-top [role=menuitem]");
    let before;
    for (const [names, all] of [
      [waiting, ["Prendi in carico", "Trasferisci a…", "Segna come risolta"]],
      [taken, ["Segna come risolta", "Trasferisci a…", "Restituisci all'assistente"]],
    ]) {
      await expect(shown.locator(".ib-main")).toHaveText(names[0]);
      const row = await rowOf(shown);
      expect({ ...row, boxes: row.boxes.map((b) => b.name).sort() }, JSON.stringify(row)).toEqual({ boxes: [...names, ...(names.length < all.length ? ["⋯"] : [])].sort(), whole: true, apart: true, sight: true, grows: 0, wide: 0 });
      for (const b of row.boxes) expect(b.h, b.name).toBeGreaterThanOrEqual(43.5);
      if (names.length < all.length) {
        // The rest behind «⋯», with their whole names.
        await more.tap();
        await expect(items).toHaveText(all.slice(names.length));
        await expect(items.first()).toBeInViewport({ ratio: 1 });
        await expectAccessible(page, { include: ".ib-head-top" });
        await page.keyboard.press("Escape");
        await expect(items.first()).toBeHidden();
        await expect(more).toBeFocused();
      } else await expect(more).toHaveCount(0);
      const places = row.boxes.map((b) => ({ ...b, name: { [names[0]]: "main", [names[2]]: "last" }[b.name] ?? b.name })).sort((a, b) => a.x - b.x);
      if (before) expect(places, "after taking it over").toEqual(before);
      else await shown.locator(".ib-main").tap();
      before = places;
    }
  });
}

test("a phone turned, or a window made narrower, puts the actions that no longer fit behind «⋯» and takes them back; the focus stays on them", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 900, height: 800 });
  const shown = await open(page, await add("Permesso di sosta per residenti"));
  const visible = shown.locator(".ib-head-top .ib-buttons > .btn").filter({ visible: true });
  await expect(visible).toHaveText(["Prendi in carico", "Trasferisci a…", "Segna come risolta"]);
  await expect(shown.locator(".row-more")).toHaveCount(0);
  await visible.last().focus();
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(visible).toHaveText(["Prendi in carico", "Trasferisci a…"]);
  await expect(shown.locator(".ib-head-top .row-more")).toBeFocused();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(visible).toHaveCount(3);
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(visible).toHaveText(["Prendi in carico", "Trasferisci a…", "Segna come risolta"]);
});

test("the menu of the actions stays open while a message comes in under it", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 390, height: 800 });
  const cid = await add("Permesso di sosta per residenti");
  const shown = await open(page, cid);
  await shown.locator(".ib-head-top .row-more").tap();
  const item = shown.getByRole("menuitem", { name: "Segna come risolta" });
  await expect(item).toBeVisible();
  const at = await item.boundingBox();
  const from = await page.evaluate(() => scrollY);
  await withTestDatabase((sql) => says(sql, made.tenant, cid, "Ho dimenticato di dire che la targa è cambiata."));
  await expect(shown.locator(".ib-msg", { hasText: "la targa è cambiata" })).toBeInViewport({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(from);
  await page.waitForTimeout(200);
  expect(await item.boundingBox()).toEqual(at);
  // And it does what it says.
  await item.tap();
  await expect.poll(async () => (await state(cid)).handoff_resolved_at).not.toBeNull();
});

test("a second press on an action of the menu counts once: what lies under it does not hear it", async ({ page }) => {
  const me = await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 390, height: 800 });
  const cid = await add("Permesso di sosta per residenti", { mode: "human", assignee_id: me, assignee_name: "Agent", assigned_at: new Date() });
  const shown = await open(page, cid);
  await shown.locator(".ib-head-top .row-more").tap();
  const item = await shown.getByRole("menuitem", { name: "Restituisci all'assistente" }).boundingBox();
  const [x, y] = [item.x + item.width / 2, item.y + item.height / 2];
  await page.evaluate(() => {
    window.__heard = 0;
    document.querySelector("main").addEventListener("click", (e) => e.isTrusted && !e.target.closest("[popover]") && window.__heard++);
  });
  await page.mouse.click(x, y);
  await page.waitForTimeout(150);
  await page.mouse.click(x, y);
  expect(await page.evaluate(() => window.__heard), "the second press").toBe(0);
  await expect.poll(async () => (await state(cid)).mode).toBe("assistant");
  await expect(shown.locator(".ib-main")).toHaveText("Prendi in carico");
});

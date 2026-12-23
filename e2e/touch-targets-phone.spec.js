// What a finger presses on a phone (1.0.56): a «?» keeps its small circle in a target of 44 × 44 px that takes no tap
// from the field, button or link beside it; the «Disponibile» switch of the Inbox answers on a row of 44 px, as the
// views beside it, which open by the list's title.
import { everyTarget, open } from "./hint-targets.js";
import { expect, signIn, signInAs, test } from "./helpers.js";

test.use({ viewport: { width: 390, height: 844 } });

/** The text at `px` instead of 16, as a phone's larger text setting gives it to the browser. */
async function text(page, px) {
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round((13 * px) / 16) } });
}

test("with the text at 125 % every «?» answers on 44 × 44 px and takes no tap from what is beside it", async ({ page }) => {
  test.setTimeout(120_000);
  await text(page, 20);
  await signIn(page, { lang: "it" });
  const all = await everyTarget(page);
  expect(all.length).toBeGreaterThan(30);
  expect(all.filter((t) => t.width < 44 || t.height < 44 || t.taken.length)).toEqual([]);
  // The circle itself is as small as before.
  expect(new Set(all.map((t) => t.circle))).toEqual(new Set([18]));
});

test("with the text at 100 % the «?» between two fields gives way to them", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, { lang: "it" });
  const all = await everyTarget(page);
  expect(all.length).toBeGreaterThan(30);
  expect(all.filter((t) => t.width < 44 || t.height < 40 || t.taken.length)).toEqual([]);
});

test("a tap near a field's «?» opens its text, a tap on the field's edge goes to the field", async ({ page }) => {
  test.setTimeout(60_000);
  await text(page, 20);
  await signIn(page, { lang: "it" });
  const shown = await open(page, "actions");
  await shown.getByRole("button", { name: "Nuova azione" }).first().click();
  const label = page.locator("dialog[open] label", { has: page.locator(".label-line", { hasText: /^URL/ }) });
  const more = label.locator(".hint-more");
  const field = label.locator("input");
  await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [q, f] = [await more.boundingBox(), await field.boundingBox()];
  const x = q.x + q.width / 2;
  // On the first 4 to 6 px Chrome itself gives a finger's tap to the smaller target beside, as it did with the target of before.
  await page.touchscreen.tap(x, f.y + 8);
  await expect(field).toBeFocused();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  // 26 px above the circle's middle: past the circle and the target of before, inside the one of 44 px.
  await page.touchscreen.tap(x, q.y + q.height / 2 - 26);
  await expect(more).toHaveAttribute("aria-expanded", "true");
});

test("the «Disponibile» switch answers on the whole of its 44 px row", async ({ page }) => {
  test.setTimeout(60_000);
  await signInAs(page, "agent", { lang: "it" });
  const shown = await open(page, "inbox");
  await shown.locator(".ib-views-btn").click();
  const available = shown.getByRole("switch", { name: "Disponibile" });
  await expect(available).toBeVisible();
  await available.evaluate((el) => el.scrollIntoView({ block: "center" }));
  // The square of 44 px around the switch belongs to it, corners included.
  const corners = await available.evaluate((el) => {
    const label = el.closest("label");
    const [r, l] = [el.getBoundingClientRect(), label.getBoundingClientRect()];
    const y = r.top + r.height / 2;
    const [from, to] = [Math.max(l.left, r.right - 44) + 1, Math.max(l.left, r.right - 44) + 43];
    return [[from, y - 21], [to, y - 21], [from, y + 21], [to, y + 21]].map(([x, at]) => label.contains(document.elementFromPoint(x, at)));
  });
  expect(corners).toEqual([true, true, true, true]);
});

test("the views, a press away from the list's title: each a row of 44 px, whole on screen, its panel by the title", async ({ page }) => {
  await text(page, 20);
  await signIn(page, { lang: "it" });
  const shown = await open(page, "inbox?tab=resolved");
  const button = shown.locator(".ib-views-btn");
  await expect(button).toHaveText(/^Risolte/);
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await button.click();
  const rows = shown.locator(".ib-rail .ib-view, .ib-rail .ib-foot-link");
  await expect(shown.locator('.ib-rail [aria-current="page"]')).toHaveText(/^Risolte/);
  const bad = await rows.evaluateAll((els) =>
    els
      .filter((el) => el.getClientRects().length)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.height < 44 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth;
      })
      .map((el) => el.textContent),
  );
  expect(bad).toEqual([]);
  // A touch elsewhere closes it.
  await page.touchscreen.tap(195, 20);
  await expect(shown.locator(".ib-rail")).toBeHidden();
});

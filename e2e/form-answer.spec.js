// What Save answers in a dialog (1.0.56, lib/ui.js formActions with `msg`): it stands in the dialog's foot above Cancel
// and Save, in sight wherever the form is scrolled, and is read out. A long one scrolls in a third of the dialog, by
// keyboard too, so the field it refuses stays in sight above it, on a phone held sideways too.
import { allowConsoleError, expect, signIn, test } from "./helpers.js";

const shown = (page) => page.locator("section.page:not(.pending)");
const SIZES = [
  { width: 1366, height: 768 },
  { width: 390, height: 844, text: 20 },
  { width: 844, height: 390, text: 20 },
];
const LONG = "The values sent do not have the form this server reads, and a proxy between the browser and the server changed them. ";

/** The dialog of a new webhook, scrolled to its top; what the server answers to Create is `answer`. */
async function newWebhook(page, size, answer) {
  await page.setViewportSize(size);
  if (size.text) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: size.text, fixed: 16 } });
  allowConsoleError(page, /400|ERR_FAILED/);
  await page.route(/\/v1\/admin\/webhooks$/, (route) => (route.request().method() === "POST" ? answer(route) : route.continue()));
  await signIn(page);
  // The menu is behind its button on a phone: by the address.
  await page.evaluate(() => (location.hash = "#/webhooks"));
  await shown(page).getByRole("button", { name: "New webhook" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New webhook" });
  await dialog.getByLabel("Endpoint URL").fill("https://hooks.example.com/answer");
  await dialog.locator(".dlg-body").evaluate((body) => body.scrollTo(0, 0));
  return dialog;
}

/** Where the dialog's body, its foot, the answer and `control` are; what the answer needs and has. */
const places = (dialog, control) =>
  dialog.evaluate((dlg, name) => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom, height: r.height }; };
    const answer = dlg.querySelector(".form-actions>.form-answer");
    const field = dlg.querySelector(`[name="${name}"]`);
    return { dialog: box(dlg), body: box(dlg.querySelector(".dlg-body")), foot: box(dlg.querySelector(".form-actions")), answer: box(answer), save: box(dlg.querySelector('[type="submit"]')), field: box(field), focus: document.activeElement === field, wide: answer.scrollWidth - answer.clientWidth, more: answer.scrollHeight - answer.clientHeight };
  }, control);

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}${size.text ? ", 125 % text" : ""}`, () => {
    test("an answer that names no field shows above Save, where it was pressed, and takes no room before", async ({ page }) => {
      const dialog = await newWebhook(page, size, (route) => route.abort());
      const before = await places(dialog, "url");
      const alone = await dialog.locator(".form-actions").evaluate((foot) => { const msg = foot.querySelector(".form-answer"); const at = msg.nextSibling; msg.remove(); const height = foot.getBoundingClientRect().height; at.before(msg); return height; });
      expect(before.foot.height).toBeCloseTo(alone, 0);
      // Pressed where it is seen: a click of the test's own would scroll the form to its end first.
      await page.mouse.click(before.save.left + 10, (before.save.top + before.save.bottom) / 2);
      await expect(dialog.locator(".form-actions").getByRole("alert")).toBeVisible();
      expect(await dialog.locator(".dlg-body").evaluate((body) => body.scrollTop), "the form stays where it was").toBe(0);
      const at = await places(dialog, "url");
      expect(at.answer.height).toBeGreaterThan(10);
      expect(at.answer.top).toBeGreaterThanOrEqual(at.body.top - 1);
      expect(at.answer.bottom).toBeLessThanOrEqual(at.save.top + 1);
      expect(at.save.bottom).toBeLessThanOrEqual(at.body.bottom + 1);
      expect(at.wide).toBeLessThanOrEqual(0);
    });

    for (const control of ["url", "enabled"])
      test(`a long refusal leaves its field («${control}») in sight, and is read to its end with the keyboard`, async ({ page }) => {
        const details = [control, "one", "two", "three", "four", "five", "six"].map((path) => ({ path, message: LONG.repeat(2) }));
        const dialog = await newWebhook(page, size, (route) => route.fulfill({ status: 400, json: { error: { code: "bad_request", message: "Invalid", details } } }));
        await dialog.getByRole("button", { name: "Create", exact: true }).click();
        const said = dialog.locator(".form-actions").getByRole("alert");
        await expect(said).toBeVisible();
        const inSight = async () => {
          const at = await places(dialog, control);
          expect(at.focus).toBe(true);
          expect(at.field.top).toBeGreaterThanOrEqual(at.body.top - 1);
          expect(at.field.bottom).toBeLessThanOrEqual(at.foot.top + 1);
          expect(at.answer.height).toBeLessThanOrEqual(at.dialog.height * 0.36);
        };
        await expect(inSight).toPass({ timeout: 5000 });
        await said.locator("details").evaluate((d) => (d.open = true));
        await expect(inSight).toPass({ timeout: 5000 });
        const answer = dialog.locator(".form-answer");
        const at = await places(dialog, control);
        expect(at.more, "longer than its room").toBeGreaterThan(20);
        await expect(answer).toHaveAttribute("tabindex", "0");
        await answer.focus();
        await page.keyboard.press("End");
        await expect.poll(() => answer.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
        await page.keyboard.press("Home");
        await expect.poll(() => answer.evaluate((el) => el.scrollTop)).toBe(0);
      });
  });
}

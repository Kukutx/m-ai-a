// The new console's Help (1.0.59): the steps it gives, in the dialog they go on in.
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { painted } from "./menu-place.js";
import { preview } from "./preview.js";

const origin = `http://localhost:${preview.port}`;
const headers = () => ({ authorization: `Bearer ${seed(preview.state).adminKey}`, origin });

test.beforeEach(() => clearSignInLimits(preview.database));

test("folding and opening the steps leaves the dialog's top where it is, under the pointer", async ({ page, request }) => {
  test.slow();
  const made = await request.post(`${origin}/v1/admin/sources`, { headers: headers(), data: { name: "E2E steps", type: "manual" } });
  expect(made.ok(), await made.text()).toBe(true);
  const source = await made.json();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${origin}/console/knowledge`);
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const panel = page.locator("#help-panel");
  const upload = async () => {
    const more = page.getByRole("button", { name: "More actions for E2E steps" });
    // On a phone the row has it once its name is pressed.
    if (!(await more.isVisible())) await page.getByRole("button", { name: "E2E steps", exact: true }).click();
    await more.click();
    await page.getByRole("menuitem", { name: "Upload files" }).click();
  };
  const add = () => page.locator("main").getByRole("button", { name: "Add knowledge" }).first().click();
  for (const [width, height] of [[1526, 790], [1366, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const [question, open] of [["how do I add a website to the sources", add], ["how do I upload a file", upload]]) {
      const label = `${question}, ${width}x${height}`;
      await page.getByRole("button", { name: "Help", exact: true }).locator("visible=true").first().click();
      await panel.getByRole("textbox").fill(question);
      await panel.getByRole("textbox").press("Enter");
      await expect(panel.locator("[data-turn]").last().locator("ol").first()).toBeVisible();
      const beside = width > 1024;
      if (!beside) await panel.getByRole("button", { name: "Close", exact: true }).click();
      await open();
      const dialog = page.getByRole("dialog");
      const steps = dialog.locator("details").first();
      await expect(steps.locator("summary"), label).toContainText("Help: ");
      // Once it stands still.
      await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      const from = await dialog.boundingBox();
      const at = await steps.locator("summary").boundingBox();
      const list = steps.locator("ol").first();
      const shown = await list.isVisible();
      expect(shown, label).toBe(beside);
      for (const now of [!shown, shown, !shown]) {
        await page.mouse.click(at.x + 40, at.y + at.height / 2);
        await expect(list, label).toBeVisible({ visible: now });
        await painted(page);
        const box = await dialog.boundingBox();
        expect(Math.abs(box.y - from.y), `${label}: its top`).toBeLessThanOrEqual(1);
        expect(box.y + box.height, `${label}: its foot`).toBeLessThanOrEqual(height);
      }
      await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
      await expect(dialog).toHaveCount(0);
      if (beside) await panel.getByRole("button", { name: "Close", exact: true }).click();
    }
  }
  await request.delete(`${origin}/v1/admin/sources/${source.id}`, { headers: headers() });
});

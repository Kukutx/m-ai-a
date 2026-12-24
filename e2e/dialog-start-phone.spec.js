// The classic console's dialogs on a phone: they open to be read, and the keyboard comes with a tap on a field.
import { goTo } from "./dialog-actions.js";
import { expect, signIn, test } from "./helpers.js";

test("a form opens on its title, not in a field that would raise the keyboard; a tap goes into the field", async ({ page }) => {
  await signIn(page);
  await goTo(page, "actions");
  await page.getByRole("button", { name: "New action" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading").first()).toBeFocused();
  const field = dialog.locator("input:visible, textarea:visible").first();
  await field.tap();
  await expect(field).toBeFocused();
});

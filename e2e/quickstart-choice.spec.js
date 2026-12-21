// Quick setup (1.0.55): no template is chosen for the person, the dialog has «Cancel» as every other one, and after
// «Create» the focus is on what the dialog says now, not lost on the page behind it.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("Quick setup chooses no template, can be cancelled, and keeps the focus after Create", async ({ page }) => {
  const name = `Quick choice e2e ${Date.now().toString(36)}`;
  await signIn(page);
  await openPage(page, "assistants");
  await page.getByRole("button", { name: "Quick setup" }).click();
  const dialog = page.getByRole("dialog", { name: "Quick setup" });
  const choices = dialog.getByRole("radio");
  await expect(choices.first()).toBeFocused();
  // Nothing chosen: every choice unticked, and the group must be answered.
  expect(await choices.evaluateAll((rs) => rs.filter((r) => r.checked).length)).toBe(0);
  await expect(choices.first()).toHaveAttribute("required", "");
  // Create without a choice creates nothing: the browser asks for one.
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).not.toContainText("Your assistant is ready.");
  expect(await choices.first().evaluate((r) => r.validity.valueMissing)).toBe(true);
  // Cancel closes it, as in every other dialog.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  try {
    await page.getByRole("button", { name: "Quick setup" }).click();
    await dialog.getByRole("radio", { name: /^Something else/ }).check();
    await dialog.getByLabel(/^Name/).fill(name);
    await dialog.getByRole("button", { name: "Create" }).click();
    const ready = dialog.getByText("Your assistant is ready.");
    await expect(ready).toBeVisible();
    await expect(ready).toBeFocused();
  } finally {
    // What it made goes again.
    const headers = auth();
    const widgets = await (await page.request.get("/v1/admin/widgets", { headers })).json();
    for (const w of widgets.filter((x) => x.name?.includes(name))) await page.request.delete(`/v1/admin/widgets/${w.id}`, { headers });
    const assistants = await (await page.request.get("/v1/admin/assistants", { headers })).json();
    for (const a of assistants.filter((x) => x.name === name)) await page.request.delete(`/v1/admin/assistants/${a.id}`, { headers });
  }
});

// Add knowledge (1.0.55): the fields of a type not chosen are off. A malformed address typed for a website, then the
// type changed to one without an address, no longer blocks the save; the address is kept for when the type comes back.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("a malformed address of another type does not block Add, and comes back with its type", async ({ page }) => {
  const name = `Type switch e2e ${Date.now()}`;
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    await page.getByRole("button", { name: "Add knowledge" }).click();
    const add = page.getByRole("dialog", { name: "Add knowledge" });
    const type = add.getByLabel("Type");
    await type.selectOption("website");
    const url = add.getByRole("textbox", { name: "URL", exact: true });
    await url.fill("not an address");
    expect(await url.evaluate((i) => i.validity.valid)).toBe(false);
    // Verified answers have no address: the field is hidden and off, so the browser does not check it.
    await type.selectOption("answers");
    await expect(url).toBeHidden();
    expect(await add.locator('input[name="url"]').evaluate((i) => ({ off: i.disabled, checked: i.willValidate }))).toEqual({ off: true, checked: false });
    // Back to a website: the address is there again, as typed, and checked again.
    await type.selectOption("website");
    await expect(url).toHaveValue("not an address");
    expect(await url.evaluate((i) => i.validity.valid)).toBe(false);
    // Verified answers again: Add saves the source.
    await type.selectOption("answers");
    await add.getByLabel(/^Name/).fill(name);
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("dialog", { name: `${name} · verified answers` })).toBeVisible();
  } finally {
    const sources = await (await page.request.get("/v1/admin/sources", { headers: headers() })).json();
    for (const s of sources.filter((x) => x.name === name)) await page.request.delete(`/v1/admin/sources/${s.id}`, { headers: headers() });
  }
});

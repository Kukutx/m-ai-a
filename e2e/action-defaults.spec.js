// New action (1.0.55): it starts without arguments. The example schema is the placeholder, never a value that an
// unedited save would keep (the assistant would then ask every visitor for an order number).
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("a new action saved without touching its parameters has none", async ({ page }) => {
  const name = `no_args_${Date.now().toString(36)}`;
  await signIn(page);
  await openPage(page, "actions");
  await page.getByRole("button", { name: "New action" }).click();
  const dialog = page.getByRole("dialog", { name: "New action" });
  const parameters = dialog.getByRole("textbox", { name: "Parameters (optional)" });
  await expect(parameters).toHaveValue("");
  await expect(parameters).toHaveAttribute("placeholder", /^e\.g\. \{/);
  await expect(parameters).toHaveAccessibleDescription(/Empty: none\./);
  await dialog.getByRole("textbox", { name: "Tool name" }).fill(name);
  await dialog.getByRole("textbox", { name: "Label" }).fill("Status of a request");
  await dialog.getByRole("textbox", { name: "Description" }).fill("Reads the status of a request by its number.");
  await dialog.getByRole("textbox", { name: "URL", exact: true }).fill("https://api.example.com/requests");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const list = await (await page.request.get("/v1/admin/actions", { headers: auth() })).json();
  const made = (list.items ?? list).find((a) => a.name === name);
  try {
    expect(made.parameters).toEqual({ type: "object", properties: {} });
  } finally {
    if (made) await page.request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});

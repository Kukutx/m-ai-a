// Trying an action (1.0.55): arguments that do not match its parameters are not sent, and the dialog says which ones are
// wrong, a parameter left out or a name the action does not have, so the person knows what to fill in or take out.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("the test of an action names the arguments it refused", async ({ page }) => {
  const name = `order_status_${Date.now().toString(36)}`;
  const res = await page.request.post("/v1/admin/actions", {
    headers: auth(),
    data: {
      name,
      title: "Order status",
      description: "Reads the status of an order by its number.",
      method: "GET",
      url: "https://api.example.com/orders",
      parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"], additionalProperties: false },
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const made = await res.json();
  try {
    await signIn(page);
    await openPage(page, "actions");
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Test" }).click();
    const dialog = page.getByRole("dialog", { name: "Test Order status" });
    const args = dialog.getByRole("textbox", { name: "Arguments (JSON)" });
    // As the dialog opens: no arguments, so the required one is missing.
    await expect(args).toHaveValue("{}");
    await dialog.getByRole("button", { name: "Call" }).click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toContainText("Not called: the arguments do not match the action's parameters.");
    await expect(alert.getByRole("listitem")).toHaveText(["orderId: missing or not valid."]);
    // A name the action does not have is named too.
    await args.fill('{"orderId": "A1", "orderNumber": "A1"}');
    await dialog.getByRole("button", { name: "Call" }).click();
    await expect(alert.getByRole("listitem")).toHaveText(["orderNumber: the action has no parameter with this name."]);
  } finally {
    await page.request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});

// The new console's Webhooks page (apps/console/src/pages/webhooks). A new webhook follows the form pattern (an example
// address, only the description optional, at least one event), its signing secret is shown once and closing before a
// copy asks first; it is edited, its deliveries are listed, and it is deleted. It is created off, so nothing is sent.
// On a phone with the text at 125 % neither the list nor the webhook's window scrolls sideways.
import AxeBuilder from "@axe-core/playwright";
import { clearSignInLimits, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "en"));
  await page.goto("/console/webhooks");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Sign in with the admin key" });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Webhooks" })).toBeVisible();
}

async function expectNoSerious(page, include) {
  const { violations } = await new AxeBuilder({ page }).include(include).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}

test("a webhook is created on the form pattern, its secret shown once, edited, and deleted", async ({ page }) => {
  const address = `https://hooks.example.org/next-${Date.now().toString(36)}`;
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);

  await page.getByRole("button", { name: "New webhook" }).first().click();
  const create = page.getByRole("dialog", { name: "New webhook" });
  const url = create.getByRole("textbox", { name: "Endpoint URL" });
  await expect(url).toHaveAttribute("placeholder", "e.g. https://hooks.example.org/assistant");
  await expect(url).toHaveAttribute("required", "");
  await expect(create.getByRole("textbox", { name: "Description (optional)" })).toBeVisible();
  await expect(create).not.toContainText("*");
  await url.fill(address);
  // No event: refused before anything is sent.
  await create.getByRole("checkbox", { name: "A visitor asks for a person" }).click();
  await create.getByRole("button", { name: "Create" }).click();
  await expect(create).toContainText("Choose at least one event.");
  await create.getByRole("checkbox", { name: "A conversation starts" }).click();
  await create.getByRole("checkbox", { name: "Webhook enabled" }).click();
  await expectNoSerious(page, '[role="dialog"]');
  await create.getByRole("button", { name: "Create" }).click();

  // The signing secret, once: Copy has the focus, and Done before a copy asks first.
  const secret = page.getByRole("dialog", { name: "Webhook created" });
  await expect(secret.getByRole("button", { name: /^Copy/ })).toBeFocused();
  await secret.getByRole("button", { name: "Done" }).click();
  await expect(secret).toContainText("Close without copying the signing secret? It is not shown again.");
  await expectNoSerious(page, '[role="dialog"]');
  await secret.getByRole("button", { name: "Close without copying" }).click();
  await expect(secret).toBeHidden();

  const table = page.getByRole("table", { name: "Webhooks" });
  const row = table.getByRole("row").filter({ hasText: address });
  await expect(row).toContainText("A conversation starts");
  await expect(row).toContainText("disabled");
  await expectNoSerious(page, "#main");

  await row.getByRole("button", { name: /^Edit/ }).click();
  const edit = page.getByRole("dialog", { name: "Edit webhook" });
  await edit.getByRole("textbox", { name: "Description (optional)" }).fill("Help desk");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText("Help desk");

  await row.getByRole("button", { name: `More actions for ${address}` }).click();
  await page.getByRole("menuitem", { name: "Deliveries" }).click();
  const deliveries = page.getByRole("dialog", { name: "Recent deliveries" });
  await expect(deliveries).toContainText("No deliveries yet.");
  await deliveries.getByRole("button", { name: "Close" }).last().click();

  await row.getByRole("button", { name: `More actions for ${address}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete webhook" }).getByRole("button", { name: "Delete" }).click();
  await expect(table.getByRole("row").filter({ hasText: address })).toHaveCount(0);
});

test("on a phone with the text at 125 % the list and the new webhook's window fit the screen", async ({ page, request, baseURL }) => {
  // A webhook with a long address and description, off, so the list has a row to fit.
  const headers = { authorization: `Bearer ${seed(preview.state).adminKey}`, origin: baseURL };
  const made = await request.post("/v1/admin/webhooks", {
    headers,
    data: { url: `https://hooks.example.org/a-rather-long-path/for-the-help-desk/${Date.now().toString(36)}`, description: "Requests for a person, to the help desk of the front office", events: ["handoff.requested", "conversation.created"], enabled: false },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { webhook } = await made.json();
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await signIn(page);
  const sideways = () => page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  await expect(page.getByText(webhook.url, { exact: true }).filter({ visible: true })).toHaveCount(1);
  expect(await sideways()).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "New webhook" }).first().click();
  const create = page.getByRole("dialog", { name: "New webhook" });
  await expect(create).toBeVisible();
  expect(await create.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  const outside = await create.evaluate((el) =>
    [...el.querySelectorAll("input, button")]
      .filter((c) => c.getClientRects().length && (c.getBoundingClientRect().right > innerWidth + 1 || c.getBoundingClientRect().left < -1))
      .map((c) => c.id || c.textContent?.trim()),
  );
  expect(outside).toEqual([]);
  await request.delete(`/v1/admin/webhooks/${webhook.id}`, { headers });
});

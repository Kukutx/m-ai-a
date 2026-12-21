// The new console's Channels page (apps/console/src/pages/channels), with the simulator: no outside account. A new
// channel asks for the channel first, its name's example follows it, it starts off, its connection follows the form
// pattern (no «*», only optional fields marked), it is switched on from its window and the list says it is connected.
// On a phone with the text at 125 % neither the list nor the new channel's window scrolls sideways.
import AxeBuilder from "@axe-core/playwright";
import { clearSignInLimits, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

const unique = (name) => `${name} ${Date.now().toString(36)}`;

async function signIn(page) {
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "en"));
  await page.goto("/console/channels");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Sign in with the admin key" });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Channels" })).toBeVisible();
}

async function expectNoSerious(page, include) {
  const { violations } = await new AxeBuilder({ page }).include(include).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}

test("a simulator channel is created, set up on the form pattern and switched on", async ({ page }) => {
  const name = unique("Simulator next");
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);

  await page.getByRole("button", { name: "New channel" }).first().click();
  const create = page.getByRole("dialog", { name: "New channel" });
  const channel = create.getByRole("combobox", { name: "Channel" });
  // The channel first, with what it is under it; the name's example follows it.
  await expect(create.getByRole("combobox").first()).toHaveAttribute("id", await channel.getAttribute("id"));
  await channel.selectOption("telegram");
  await expect(create.getByRole("textbox", { name: "Name" })).toHaveAttribute("placeholder", "e.g. Telegram help desk");
  await expect(create).toContainText("A Telegram bot, through the Bot API.");
  await channel.selectOption("simulator");
  await expect(create.getByRole("textbox", { name: "Name" })).toHaveAttribute("placeholder", "");
  await expectNoSerious(page, '[role="dialog"]');
  await create.getByRole("textbox", { name: "Name" }).fill(name);
  await create.getByRole("button", { name: "Create" }).click();

  // Its own window opens, off; no field is marked with «*», an optional one says so.
  const form = page.getByRole("dialog", { name: `Edit ${name}` });
  await expect(form).toBeVisible();
  await expect(form.getByText("Off", { exact: true }).first()).toBeVisible();
  await expect(form).not.toContainText("Fields marked *");
  await form.getByRole("textbox", { name: "Privacy notice (optional)" }).fill("https://www.example.com/privacy");
  await form.getByRole("button", { name: "Switch on" }).click();
  await expect(form.getByText("Connected", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(form).toContainText("Connected: waiting for the first message. Write to it with Try it.");
  await expectNoSerious(page, '[role="dialog"]');
  await form.getByRole("button", { name: /^(Close|Cancel)$/ }).last().click();
  await expect(form).toBeHidden();

  // The list says so too.
  const table = page.getByRole("table", { name: "Channels" });
  const row = table.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Connected");
  await expect(row).toContainText("Simulator");
  await expectNoSerious(page, "#main");
});

test("on a phone with the text at 125 % the list and the new channel's window fit the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await signIn(page);
  const sideways = () => page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  expect(await sideways()).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "New channel" }).first().click();
  const create = page.getByRole("dialog", { name: "New channel" });
  await expect(create).toBeVisible();
  expect(await create.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // Every control of the window is inside the screen's width.
  const outside = await create.evaluate((el) =>
    [...el.querySelectorAll("input, select, button")]
      .filter((c) => c.getClientRects().length && (c.getBoundingClientRect().right > innerWidth + 1 || c.getBoundingClientRect().left < -1))
      .map((c) => c.id || c.textContent?.trim()),
  );
  expect(outside).toEqual([]);
});

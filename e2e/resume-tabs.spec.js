import { expect, seed, test } from "./helpers.js";

// Opening the chat in another tab while one tab has the conversation (1.0.50, theme.resumeConversation "ask"): the
// question whether to continue protects nothing while the conversation is on screen in a tab of the same browser, so a
// new tab shows it; a tab that shows something else (History) does not count, so a new tab asks. New tabs, not reloads:
// a reload of a tab that had the chat open is never asked (its sessionStorage says so).

const QUESTION = "Vuoi continuare la conversazione precedente?";

async function openChat(page) {
  await page.goto(`/demo?widget=${seed().widgetId}&locale=it`);
  await page.getByRole("button", { name: "Assistente virtuale" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  return panel;
}

test("a new tab shows the conversation another tab has on screen; with that tab on History, it asks", async ({ page }) => {
  const a = await openChat(page);
  const input = a.getByRole("textbox");
  await input.fill("How do I add the assistant to my website?");
  await input.press("Enter");
  await expect(a.locator(".ga-msg-assistant").last()).toContainText(/script/i, { timeout: 15_000 });
  await expect(a.getByRole("button", { name: "Interrompi la risposta" })).toHaveCount(0, { timeout: 20_000 });

  // Tab A shows the conversation: a new tab shows it too, with no question.
  const second = await page.context().newPage();
  const b = await openChat(second);
  await expect(b.locator(".ga-msg-user").filter({ hasText: "add the assistant" })).toBeVisible();
  await expect(b.getByRole("group", { name: QUESTION })).toHaveCount(0);
  await second.close();

  // Tab A goes to History: the conversation is not on screen there, so a new tab asks first.
  await a.locator("[aria-haspopup=menu]").click();
  await a.getByRole("menuitem", { name: "Conversazioni" }).click();
  await expect(a.locator(".ga-history-open").first()).toBeVisible();
  const third = await page.context().newPage();
  const c = await openChat(third);
  await expect(c.getByRole("group", { name: QUESTION })).toBeVisible();
  await expect(c.locator(".ga-msg-user")).toHaveCount(0);
  await third.close();
});

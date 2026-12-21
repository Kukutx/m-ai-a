// Configuration words (1.0.55): the template that fills common settings is «Assistente generico», not «da zero», and
// "General assistant" in English, not "Blank"; the webhook list's address column is «Indirizzo», not the English
// «Endpoint»; a webhook's events are a group with its name over the choices, as the other forms' groups, not a framed
// box.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

for (const [lang, button, label, first] of [
  ["it", "Nuovo assistente", "Modello di partenza", "Assistente generico"],
  ["en", "New assistant", "Start from", "General assistant"],
]) {
  test(`a new assistant's first template choice is «${first}» (${lang})`, async ({ page }) => {
    await signIn(page, { lang });
    await openPage(page, "assistants");
    await page.locator("main").getByRole("button", { name: button, exact: true }).click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog.getByLabel(label).locator("option").first()).toHaveText(first);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });
}

test("the webhook list names its address column «Indirizzo»", async ({ page }) => {
  const res = await page.request.post("/v1/admin/webhooks", { headers: auth(), data: { url: `https://hooks.example.com/words-${Date.now()}`, events: ["conversation.created"] } });
  expect(res.ok(), await res.text()).toBe(true);
  const { webhook: hook } = await res.json();
  try {
    await signIn(page, { lang: "it" });
    await openPage(page, "webhooks");
    await expect(page.locator("main table").first().locator("th").first()).toHaveText("Indirizzo");
  } finally {
    await page.request.delete(`/v1/admin/webhooks/${hook.id}`, { headers: auth() });
  }
});

test("a new webhook's events are a group named «Eventi» over its choices, without a frame", async ({ page }) => {
  await signIn(page, { lang: "it" });
  await openPage(page, "webhooks");
  await page.locator("main").getByRole("button", { name: "Nuovo webhook", exact: true }).click();
  const events = page.locator('dialog[open] fieldset[name="events"]');
  await expect(events.locator(":scope > legend")).toHaveText("Eventi");
  await expect(events).toHaveClass(/\bfm-group\b/);
  expect(await events.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("none");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

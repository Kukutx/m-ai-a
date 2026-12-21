// Configuration words in Italian (1.0.55): the template that fills common settings is «Assistente generico», not «da
// zero»; the webhook list's address column is «Indirizzo», not the English «Endpoint».
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("a new assistant's first template choice is «Assistente generico»", async ({ page }) => {
  await signIn(page, { lang: "it" });
  await openPage(page, "assistants");
  await page.locator("main").getByRole("button", { name: "Nuovo assistente", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByLabel("Modello di partenza").locator("option").first()).toHaveText("Assistente generico");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

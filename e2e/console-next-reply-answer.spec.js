// «Use as verified answer» on a colleague's reply in the new console's Conversations, as in the classic one
// (reply-as-answer.spec.js).
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";
import { answeredByColleague, savedAnswers } from "./team-reply.js";

test.beforeEach(() => clearSignInLimits(preview.database));

test("a colleague's reply opens as a verified answer to check, and says so once saved", async ({ page, request }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1526, height: 780 });
  const tag = `n${Date.now().toString(36)}`;
  const talk = await answeredByColleague(seed(preview.state).widgetId, tag, preview.database);
  try {
    await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
    await page.goto(`/console/conversations?q=${tag}`);
    const field = await nextKeyField(page);
    await field.fill(seed(preview.state).adminKey);
    await field.press("Enter");
    await expect(field).toBeHidden();
    await page.getByRole("button", { name: talk.title }).first().click();
    const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messaggi" }) });
    await transcript.getByRole("button", { name: /^Usa come risposta verificata/ }).click();
    const dialog = page.getByRole("dialog", { name: "Salva come risposta verificata" });
    const answer = dialog.getByRole("textbox", { name: "Risposta" });
    await expect(answer).toHaveValue(/sportello 4\. La richiamo al \[/);
    await expect(answer).not.toHaveValue(/333/);
    await expect(dialog.getByRole("textbox", { name: "Domanda" })).toHaveValue(new RegExp(`^Dove si ritira il tesserino ${tag}\\?`));
    await expect(dialog.getByText("Un collega l'ha scritta a una persona sola")).toBeVisible();
    await dialog.getByRole("button", { name: "Salva", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("Nella risposta c'è ancora");
    await answer.fill("Il tesserino si ritira allo sportello 4.");
    await dialog.getByRole("button", { name: "Salva", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(transcript.getByText(/^Risposta scritta il/)).toBeVisible();
    await expect(transcript.getByRole("button", { name: /^Usa come risposta verificata/ })).toHaveCount(0);
  } finally {
    await savedAnswers(request, seed(preview.state).adminKey, tag, { erase: true });
    await talk.erase();
  }
});

// «Correct this answer» in the new console, from a conversation whose visitor gave their contacts: as
// corrections.spec.js has it in the classic one.
import { allowConsoleError, expect, expectAccessible, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";
import { question, unique, visitorConversation } from "./corrections-data.js";

const key = () => seed(preview.state).adminKey;
const admin = async (page, method, path, data) => {
  const res = await page.request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${key()}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

async function correct(page, word) {
  await page.goto(`/console/conversations?q=e2e-${word}`);
  const field = await nextKeyField(page);
  await field.fill(key());
  await field.press("Enter");
  await page.getByRole("table", { name: "Conversations" }).getByRole("row").nth(1).getByRole("button").first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Correct this answer/ }).click();
  return page.getByRole("dialog", { name: "Save as verified answer" });
}

for (const [name, size] of [["a laptop", { width: 1366, height: 900 }], ["a phone", { width: 390, height: 844 }]])
  test(`${name}: a corrected answer and its test case are saved without the visitor's contacts, shown hidden first`, async ({ page }) => {
    const word = unique();
    const conv = await visitorConversation(word, seed(preview.state).widgetId, preview.database);
    const source = await admin(page, "POST", "/sources", { name: `Corrected ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
    const suite = await admin(page, "POST", "/evals", { name: `Cases ${word}`, assistantId: conv.assistantId });
    try {
      await page.setViewportSize({ width: 1366, height: 900 });
      const dialog = await correct(page, word);
      await page.setViewportSize(size);
      const answer = dialog.getByRole("textbox", { name: "Answer" });
      await expect(dialog.getByRole("textbox", { name: "Question" })).toHaveValue(question(word).replace("luca.verdi@example.com", "[e-mail hidden]"));
      await expect(answer).toHaveValue("Scriveremo a [e-mail hidden]. L'anagrafe risponde al +39 000 111 2222, dalle 9 alle 12.");
      await expect(dialog.getByText("Personal data: e-mail hidden. It stays hidden when saved.")).toBeVisible();
      await expect(dialog.getByText("Read the texts before saving: names, addresses and ID numbers are not hidden.")).toBeVisible();
      await expect(dialog.getByText(/^Not checked/)).toHaveCount(0);
      await expectAccessible(page, { include: "[role=dialog]" });
      expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth), "the window scrolls sideways").toBeLessThanOrEqual(0);

      await dialog.getByRole("combobox", { name: "Save in" }).selectOption(source.id);
      await dialog.getByRole("combobox", { name: "Also add to a test set" }).selectOption(suite.id);
      await answer.fill("Ufficio: +39 000 111 2222. Scritto a LUCA.VERDI@example.com.");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      const stopped = dialog.getByRole("status").filter({ hasText: "Personal data: e-mail hidden. It stays hidden when saved. Not saved yet: check the texts, then save." });
      await expect(stopped).toBeFocused();
      await expect(stopped).toBeInViewport();
      await expect(answer).toHaveValue("Ufficio: +39 000 111 2222. Scritto a [e-mail hidden].");
      expect(await admin(page, "GET", `/sources/${source.id}/answers`)).toEqual([]);

      let refused = false;
      allowConsoleError(page, /status of 503/);
      await page.route("**/v1/admin/evals/*/cases", (route) => (refused ? route.fallback() : ((refused = true), route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "unavailable" } } }))));
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByText(`The answer is saved, but it is not yet added to the test set ${suite.name}. Save again to finish.`)).toBeInViewport();
      // Saved: nothing to cancel, until something is changed again.
      const cancel = dialog.getByRole("button", { name: "Cancel" });
      await expect(cancel).toHaveCount(0);
      const kept = await answer.inputValue();
      await answer.fill("Dalle 9 alle 12.");
      await expect(cancel).toBeVisible();
      await answer.fill(kept);
      await expect(cancel).toHaveCount(0);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).toBeHidden();

      const saved = await admin(page, "GET", `/sources/${source.id}/answers`);
      expect(saved.map((a) => a.answer)).toEqual(["Ufficio: +39 000 111 2222. Scritto a [email]."]);
      const { items } = await admin(page, "GET", `/evals/${suite.id}/cases`);
      expect(items).toHaveLength(1);
      expect(JSON.stringify([saved, items])).not.toMatch(/luca\.verdi/i);
    } finally {
      await admin(page, "DELETE", `/evals/${suite.id}`);
      await admin(page, "DELETE", `/sources/${source.id}`);
      await conv.remove();
    }
  });

test("the line on what is hidden follows the texts, and names what only the save hid", async ({ page }) => {
  const word = unique();
  const conv = await visitorConversation(word, seed(preview.state).widgetId, preview.database);
  const source = await admin(page, "POST", "/sources", { name: `Corrected ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    const dialog = await correct(page, word);
    const answer = dialog.getByRole("textbox", { name: "Answer" });
    await dialog.getByRole("combobox", { name: "Save in" }).selectOption(source.id);
    await dialog.getByRole("textbox", { name: "Question" }).fill(`Quando apre l'anagrafe ${word}?`);
    await expect(dialog.getByText("Personal data: e-mail hidden. It stays hidden when saved.")).toBeVisible();
    await answer.fill("Dalle 9 alle 12.");
    await expect(dialog.getByText(/^Personal data:/)).toHaveCount(0);
    // As if the visitor gave it between the check and the save.
    await page.route("**/without-visitor-data", (route) =>
      route.fulfill({ json: { texts: route.request().postDataJSON().texts, masked: [], partial: false, unchecked: [], everyDetail: false } }),
    );
    await answer.fill("Codice fiscale RSSMRA80A00H501U.");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByText(/with more personal data hidden: these are the texts as saved\.$/)).toBeVisible();
    await expect(answer).toHaveValue("Codice fiscale [tax ID hidden].");
    await expect(dialog.getByText("Personal data: tax ID hidden. It stays hidden when saved.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  } finally {
    await admin(page, "DELETE", `/sources/${source.id}`);
    await conv.remove();
  }
});

test("a conversation too long, with a picture and an action's result, says what was not checked", async ({ page }) => {
  const word = unique();
  const conv = await visitorConversation(word, seed(preview.state).widgetId, preview.database, { long: true });
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    const dialog = await correct(page, word);
    await expect(
      dialog.getByText("Not checked: part of the conversation, which is too long, the pictures sent, and the results of the assistant's actions. Check e-mails and numbers too."),
    ).toBeVisible();
  } finally {
    await conv.remove();
  }
});

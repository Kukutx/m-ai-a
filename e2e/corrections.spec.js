// «Correct this answer» in the classic console, from a conversation whose visitor gave their contacts (1.0.59): the
// dialog opens with them hidden and says so, a save whose text holds more of them stops once to show it, the answer and
// the test case are stored without them, the office's own number stays. A save that fails halfway says what is left, and
// what could not be checked is said. The new console's is console-next-corrections.spec.js.
import { allowConsoleError, expect, expectAccessible, openPage, seed, signIn, test } from "./helpers.js";
import { question, unique, visitorConversation } from "./corrections-data.js";

const admin = async (page, method, path, data) => {
  const res = await page.request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

async function correct(page, title) {
  await signIn(page);
  await openPage(page, "conversations");
  await page.getByRole("button", { name: title }).first().click();
  await page.locator("dialog[open]").last().locator(".msg").nth(1).getByRole("button", { name: "Correct this answer" }).click();
  return page.getByRole("dialog", { name: "Save as verified answer" });
}

test("a corrected answer and its test case are saved without the visitor's contacts, shown hidden first", async ({ page }) => {
  const word = unique();
  const conv = await visitorConversation(word, seed().widgetId);
  const source = await admin(page, "POST", "/sources", { name: `Corrected ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  const suite = await admin(page, "POST", "/evals", { name: `Cases ${word}`, assistantId: conv.assistantId });
  try {
    const dialog = await correct(page, conv.title);
    const answer = dialog.locator('textarea[name="answer"]');
    await expect(dialog.locator('textarea[name="question"]')).toHaveValue(question(word).replace("luca.verdi@example.com", "[e-mail hidden]"));
    await expect(answer).toHaveValue("Scriveremo a [e-mail hidden]. L'anagrafe risponde al +39 000 111 2222, dalle 9 alle 12.");
    const hidden = dialog.locator(".hidden-data");
    await expect(hidden).toHaveText("Personal data: e-mail hidden. It stays hidden when saved.");
    await expect(dialog).toContainText("Check names, addresses and ID numbers: they are not hidden.");
    await expect(dialog.locator(".personal-data .notice")).toBeHidden();
    await expectAccessible(page, { include: "dialog[open]" });

    // Typed again: the save stops, and shows it hidden.
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    await dialog.getByLabel("Also add to a test set").selectOption({ label: suite.name });
    await answer.fill("Ufficio: +39 000 111 2222. Scritto a LUCA.VERDI@example.com.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(hidden).toHaveText("Personal data: e-mail hidden. It stays hidden when saved. Not saved yet: check the texts, then save.");
    await expect(hidden).toBeFocused();
    await expect(answer).toHaveValue("Ufficio: +39 000 111 2222. Scritto a [e-mail hidden].");
    expect(await admin(page, "GET", `/sources/${source.id}/answers`)).toEqual([]);

    // The test set refuses once: the answer is saved, and what is left is said; saving again finishes it.
    let refused = false;
    allowConsoleError(page, /status of 503/);
    await page.route("**/v1/admin/evals/*/cases", (route) => (refused ? route.fallback() : ((refused = true), route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "unavailable" } } }))));
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.locator(".form-answer .notice.warn")).toHaveText(`The answer is saved, but it is not yet added to the test set ${suite.name}. Save again to finish.`);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);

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

test("a conversation too long, with a picture and an action's result, says what was not checked", async ({ page }) => {
  const word = unique();
  const conv = await visitorConversation(word, seed().widgetId, undefined, { long: true });
  try {
    const dialog = await correct(page, conv.title);
    await expect(dialog.locator(".personal-data .notice")).toHaveText(
      "Not checked: part of the conversation, which is too long, the pictures sent, and the results of the assistant's actions. Check e-mails and numbers too.",
    );
  } finally {
    await conv.remove();
  }
});

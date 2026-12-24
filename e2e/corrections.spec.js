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
    await expect(dialog).toContainText("Read the texts before saving: names, addresses and ID numbers are not hidden.");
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
    const left = dialog.locator(".form-answer .notice.warn");
    const cancel = dialog.locator(".form-actions .btn:not([type=submit])");
    await expect(left).toHaveText(`The answer is saved, but it is not yet added to the test set ${suite.name}. Save again to finish.`);
    // Saved: closing asks nothing, until something is changed again.
    await expect(cancel).toHaveText("Close");
    const kept = await answer.inputValue();
    await answer.fill("Dalle 9 alle 12.");
    await expect(cancel).toHaveText("Cancel");
    await answer.fill(kept);
    await expect(cancel).toHaveText("Close");
    // A try that fails earlier goes on saying it.
    let down = false;
    await page.route("**/v1/admin/sources/*/answers", (route) =>
      down || route.request().method() !== "PUT" ? route.fallback() : ((down = true), route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "unavailable" } } })),
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => down).toBe(true);
    await expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled();
    await expect(cancel).toHaveText("Close");
    await expect(left).toHaveText(`The answer is saved, but it is not yet added to the test set ${suite.name}. Save again to finish.`);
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

test("the lines an answer has already are checked with those typed, and more hidden while saving is shown", async ({ page }) => {
  const word = unique();
  const conv = await visitorConversation(word, seed().widgetId);
  const source = await admin(page, "POST", "/sources", { name: `Corrected ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  const suite = await admin(page, "POST", "/evals", { name: `Cases ${word}`, assistantId: conv.assistantId });
  const asked = question(word).replace("luca.verdi@example.com", "[email]");
  try {
    await admin(page, "PUT", `/sources/${source.id}/answers`, { question: `${asked}\nScrivete a luca.verdi@example.com?`, answer: "Dalle 9 alle 12." });
    const dialog = await correct(page, conv.title);
    const [asks, answer, hidden] = [dialog.locator('textarea[name="question"]'), dialog.locator('textarea[name="answer"]'), dialog.locator(".hidden-data")];
    await expect(answer).toHaveValue("Dalle 9 alle 12.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(hidden).toContainText("Not saved yet: check the texts, then save.");
    await expect(asks).toHaveValue(`${asked}\nScrivete a [email]?`.replaceAll("[email]", "[e-mail hidden]"));
    // Too many to compare, a number among them: said as long as it is so of the texts.
    const checked = (over) => (route) => {
      const { texts } = route.request().postDataJSON();
      return route.fulfill({ json: { texts, masked: [], partial: false, unchecked: [], everyDetail: false, ...over(texts) } });
    };
    await page.route("**/without-visitor-data", checked(([q]) => ({ texts: [q, "Numero: [phone]."], masked: ["phone"], everyDetail: true })));
    await answer.fill("Numero: +39 000 333 4444.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(hidden).toHaveText("Personal data: e-mail hidden and phone number hidden. It stays hidden when saved. Too many to compare: check what is hidden and the numbers left. Not saved yet: check the texts, then save.");

    // The first line rewritten after the stop: the test case asks it as rewritten.
    await dialog.getByLabel("Also add to a test set").selectOption({ label: suite.name });
    await asks.fill(`Quando apre l'anagrafe ${word}?\nScrivete a [e-mail hidden]?`);

    // As if the visitor gave it between the check and the save: the window stays, with the texts as saved.
    await page.route("**/without-visitor-data", checked(() => ({})));
    await answer.fill("Scritto a luca.verdi@example.com, codice fiscale RSSMRA80A00H501U.");
    await dialog.getByRole("button", { name: "Save" }).click();
    const more = dialog.locator(".form-answer .notice.warn");
    await expect(more).toHaveText(/^Verified answer saved at .+ with more personal data hidden: these are the texts as saved\.$/);
    await expect(more).toBeInViewport({ ratio: 0.99 });
    // The tax code was in no check: named all the same.
    await expect(hidden).toHaveText("Personal data: e-mail hidden and tax ID hidden. It stays hidden when saved.");
    await expect(answer).toHaveValue("Scritto a [e-mail hidden], codice fiscale [tax ID hidden].");
    // Nothing left to cancel, until something is changed again.
    const cancel = dialog.locator(".form-actions .btn:not([type=submit])");
    await expect(cancel).toHaveText("Close");
    await answer.fill("Dalle 9 alle 12.");
    await expect(cancel).toHaveText("Cancel");
    await answer.fill("Scritto a [e-mail hidden], codice fiscale [tax ID hidden].");
    await expect(cancel).toHaveText("Close");
    const saved = await admin(page, "GET", `/sources/${source.id}/answers`);
    expect(saved.map((a) => [a.question, a.answer])).toEqual([[`Quando apre l'anagrafe ${word}?\nScrivete a [email]?`, "Scritto a [email], codice fiscale [tax id]."]]);
    expect((await admin(page, "GET", `/evals/${suite.id}/cases`)).items.map((k) => k.question)).toEqual([`Quando apre l'anagrafe ${word}?`]);
  } finally {
    await admin(page, "DELETE", `/evals/${suite.id}`);
    await admin(page, "DELETE", `/sources/${source.id}`);
    await conv.remove();
  }
});

test("the line on what is hidden follows the texts: another source's answer, and what is typed", async ({ page }) => {
  const word = unique();
  const conv = await visitorConversation(word, seed().widgetId);
  const source = await admin(page, "POST", "/sources", { name: `Corrected ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  const suite = await admin(page, "POST", "/evals", { name: `Cases ${word}`, assistantId: conv.assistantId });
  const asked = question(word).replace("luca.verdi@example.com", "[email]");
  try {
    await admin(page, "PUT", `/sources/${source.id}/answers`, { question: asked, answer: "Dalle 9 alle 12." });
    // The reply also holds the visitor's number.
    await page.route("**/without-visitor-data", (route) =>
      route.fulfill({ json: { texts: [asked, "Chiamiamo [phone]."], masked: ["email", "phone"], partial: false, unchecked: [], everyDetail: false } }),
    );
    const dialog = await correct(page, conv.title);
    const [asks, answer, hidden] = [dialog.locator('textarea[name="question"]'), dialog.locator('textarea[name="answer"]'), dialog.locator(".hidden-data")];
    await expect(answer).toHaveValue("Dalle 9 alle 12.");
    await expect(hidden).toHaveText("Personal data: e-mail hidden. It stays hidden when saved.");
    await dialog.getByLabel("Save in").selectOption("");
    await expect(answer).toHaveValue("Chiamiamo [phone number hidden].");
    await expect(hidden).toHaveText("Personal data: e-mail hidden and phone number hidden. It stays hidden when saved.");
    // The same line is not written again, or it would be read out at every letter.
    await hidden.evaluate((el) => {
      window.written = 0;
      new MutationObserver((changes) => (window.written += changes.length)).observe(el, { childList: true, characterData: true, subtree: true });
    });
    await answer.fill("Chiamiamo presto [phone number hidden].");
    await answer.pressSequentially(" ok");
    expect(await page.evaluate(() => window.written)).toBe(0);
    await asks.fill("Quando apre?");
    await expect(hidden).toHaveText("Personal data: phone number hidden. It stays hidden when saved.");
    await answer.fill("Dalle 9.");
    await expect(hidden).toBeHidden();

    // Hidden only by the save, and the test set refuses: the texts are shown as saved all the same.
    await page.route("**/without-visitor-data", (route) =>
      route.fulfill({ json: { texts: route.request().postDataJSON().texts, masked: [], partial: false, unchecked: [], everyDetail: false } }),
    );
    allowConsoleError(page, /status of 503/);
    await page.route("**/v1/admin/evals/*/cases", (route) => route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "unavailable" } } }));
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    await dialog.getByLabel("Also add to a test set").selectOption({ label: suite.name });
    await answer.fill("Codice fiscale RSSMRA80A00H501U.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.locator(".form-answer .notice.warn")).toHaveText(`The answer is saved, but it is not yet added to the test set ${suite.name}. Save again to finish.`);
    await expect(answer).toHaveValue("Codice fiscale [tax ID hidden].");
    await expect(hidden).toHaveText("Personal data: tax ID hidden. It stays hidden when saved.");
    await expect(dialog.locator(".form-actions .btn:not([type=submit])")).toHaveText("Close");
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
    const notChecked = dialog.locator(".personal-data .notice");
    await expect(notChecked).toHaveText(
      "Not checked: part of the conversation, which is too long, the pictures sent, and the results of the assistant's actions. Check e-mails and numbers too.",
    );
    await expect(notChecked).toBeVisible();
  } finally {
    await conv.remove();
  }
});

// A colleague's reply becomes a verified answer: from the Inbox, filled in with what can be recognized hidden, checked and
// saved by a person, and marked in the conversation. Nothing is saved while something hidden is still in it.
import { expect, expectAccessible, seed, signInAs, test } from "./helpers.js";
import { answeredByColleague, savedAnswers } from "./team-reply.js";

const shownAt = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
const open = async (page, cid) => {
  await page.goto(`/admin/#/inbox?tab=waiting&c=${cid}`);
  await expect(shownAt(page).locator(".ib-msg")).toHaveCount(4);
};
const USE = "Usa come risposta verificata";

for (const [width, height] of [[1526, 780], [390, 844]])
  test(`a colleague's reply is checked, saved and marked, at ${width}`, async ({ page, request }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    const tag = `t${Date.now().toString(36)}`;
    const talk = await answeredByColleague(seed().widgetId, tag);
    try {
      await signInAs(page, "admin", { lang: "it" });
      await open(page, talk.cid);
      const reply = shownAt(page).locator(".ib-msg.person");
      await expect(shownAt(page).getByRole("button", { name: USE })).toHaveCount(1);
      await reply.getByRole("button", { name: USE }).click();
      const dialog = page.getByRole("dialog", { name: "Salva come risposta verificata" });
      // The question it answers, not «I would like to talk to someone»; numbers hidden in both.
      await expect(dialog.locator('textarea[name="question"]')).toHaveValue(`${talk.masked} [numero di telefono oscurato]`);
      const answer = dialog.locator('textarea[name="answer"]');
      await expect(answer).toHaveValue("Buongiorno signora Verdi, il tesserino si ritira allo sportello 4. La richiamo al [numero di telefono oscurato].");
      await expect(dialog.getByRole("note")).toContainText("Un collega l'ha scritta a una persona sola");
      await expect(dialog.getByRole("note")).toContainText("riscrivi solo quelli dell'ufficio");
      await expectAccessible(page);
      expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);

      await dialog.getByRole("button", { name: "Salva", exact: true }).click();
      await expect(dialog.getByRole("alert")).toContainText("Nella risposta c'è ancora «[numero di telefono oscurato]»");
      expect(await savedAnswers(request, seed().adminKey, tag)).toEqual([]);

      await answer.fill("Il tesserino si ritira allo sportello 4.");
      await dialog.getByRole("button", { name: "Salva", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(reply).toContainText("Risposta scritta il");
      const saved = await savedAnswers(request, seed().adminKey, tag);
      expect(saved.map((a) => [a.question, a.answer])).toEqual([[`${talk.masked} [numero di telefono oscurato]`, "Il tesserino si ritira allo sportello 4."]]);

      // For everyone who opens it later.
      await page.reload();
      await expect(shownAt(page).locator(".ib-msg.person")).toContainText("Risposta scritta il");
      await expect(shownAt(page).getByRole("button", { name: USE })).toHaveCount(0);
    } finally {
      await savedAnswers(request, seed().adminKey, tag, { erase: true });
      await talk.erase();
    }
  });

test("a question already answered shows that answer first, the colleague's one press away", async ({ page, request }) => {
  const tag = `u${Date.now().toString(36)}`;
  const talk = await answeredByColleague(seed().widgetId, tag);
  const call = (method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
  const source = await (await call("POST", "/sources", { name: `Risposte ${tag}`, type: "answers" })).json();
  try {
    await call("PUT", `/sources/${source.id}/answers`, { question: `${talk.masked} [phone]`, answer: "Allo sportello 2." });
    await signInAs(page, "admin", { lang: "it" });
    await open(page, talk.cid);
    await shownAt(page).getByRole("button", { name: USE }).click();
    const dialog = page.getByRole("dialog", { name: "Salva come risposta verificata" });
    const answer = dialog.locator('textarea[name="answer"]');
    await expect(answer).toHaveValue("Allo sportello 2.");
    await dialog.getByRole("button", { name: "Usa la risposta del collega" }).click();
    await expect(answer).toHaveValue(/sportello 4/);
    await expect(answer).toBeFocused();
  } finally {
    await call("DELETE", `/sources/${source.id}`);
    await talk.erase();
  }
});

test("who may not change the knowledge has no such button", async ({ page }) => {
  const talk = await answeredByColleague(seed().widgetId, `v${Date.now().toString(36)}`);
  try {
    await signInAs(page, "agent", { lang: "it" });
    await open(page, talk.cid);
    await expect(shownAt(page).getByRole("button", { name: USE })).toHaveCount(0);
  } finally {
    await talk.erase();
  }
});

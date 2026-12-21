// A short question on a new topic, in an assistant's preview with no model (answers that only quote): its own words
// decide what it gets, never the previous question's. The identity card's price, a verified answer, is no answer about
// paying the waste tax, and the waste tax is no answer to a recipe.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

test("a short question on a new topic gets its own answer in the preview, never the previous one, verified or not", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const stamp = Date.now();
  const send = async (method, path, data) => {
    const r = await request.fetch(`/v1/admin${path}`, { method, headers, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const pages = await send("POST", "/sources", { name: `Servizi ${stamp}`, type: "manual" });
  const answers = await send("POST", "/sources", { name: `Risposte ${stamp}`, type: "answers" });
  let assistant = null;
  try {
    await send("PUT", `/sources/${pages.id}/documents`, {
      externalId: "cie",
      title: "Carta d'identità elettronica",
      content: "La carta d'identità elettronica si chiede all'Ufficio Anagrafe su appuntamento, con una fototessera. Il pagamento si fa allo sportello.",
    });
    await send("PUT", `/sources/${pages.id}/documents`, {
      externalId: "tari",
      title: "TARI - Tassa sui rifiuti",
      content: "La TARI si paga in due rate con l'avviso PagoPA inviato a casa: si può pagare online, in banca, alle poste o dal tabaccaio.",
    });
    await send("PUT", `/sources/${answers.id}/answers`, { question: "Quanto costa la carta d'identità elettronica?", answer: "La carta d'identità elettronica costa 22,21 euro." });
    assistant = await send("POST", "/assistants", { name: `Seguito ${stamp}`, mainLanguage: "it", sourceIds: [pages.id, answers.id] });

    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("main tr", { hasText: assistant.name }).getByRole("button", { name: "Edit" }).click();
    const dialog = page.locator("dialog[open]");
    const ask = async (question) => {
      await dialog.getByPlaceholder("Ask a question…").fill(question);
      await dialog.getByRole("button", { name: "Ask", exact: true }).click();
      const answer = dialog.locator(".pv-log .bubble.ai").last();
      await expect(answer).not.toContainText("Thinking…");
      return answer;
    };

    const card = await ask("Quanto costa la carta d'identità elettronica?");
    await expect(card.locator(".body")).toContainText("22,21 euro");
    await expect(card.locator(".pv-cites .badge")).toHaveText(["verified"]);

    const tax = await ask("Posso pagare la TARI con PagoPA?");
    await expect(tax.locator(".body")).toContainText("avviso PagoPA");
    await expect(tax.locator(".body")).not.toContainText("22,21");
    await expect(tax.locator(".pv-cites .badge")).toHaveCount(0);

    const recipe = await ask("Qual è la ricetta della carbonara?");
    await expect(recipe.locator(".body")).toContainText("Non ho trovato nulla su questo argomento");
    await expect(recipe.locator(".body")).not.toContainText("TARI");
    await expect(recipe.locator(".pv-cites")).toHaveCount(0);
  } finally {
    if (assistant) await request.delete(`/v1/admin/assistants/${assistant.id}`, { headers });
    await request.delete(`/v1/admin/sources/${pages.id}`, { headers });
    await request.delete(`/v1/admin/sources/${answers.id}`, { headers });
  }
});

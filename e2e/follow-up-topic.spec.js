// Short questions after another, in an assistant's preview with no model (answers that only quote): a verified answer
// comes only when the question asks its subject. The identity card's price, whose answer also names the payment, is no
// answer about paying the waste tax, even when its question says "tariffa"; and nothing about the waste tax is an answer
// to a recipe.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

// The quotes-only «nothing found» text of an organization that is not a public administration (1.0.55, the default).
const NOTHING =
  "Non ho trovato nulla su questo argomento nelle fonti che posso consultare. È possibile riformulare la domanda oppure contattare direttamente l'organizzazione.";
const TAX = "TARI - Tassa sui rifiuti";

// An assistant over two service pages and the given verified answers, its preview open; returns ask(question).
// What it creates goes into cleanup, the assistant first.
const previewWith = async (page, request, verified, cleanup) => {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const send = async (method, path, data) => {
    const r = await request.fetch(`/v1/admin${path}`, { method, headers, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const pages = await send("POST", "/sources", { name: `Servizi ${stamp}`, type: "manual" });
  cleanup.push(() => request.delete(`/v1/admin/sources/${pages.id}`, { headers }));
  const answers = await send("POST", "/sources", { name: `Risposte ${stamp}`, type: "answers" });
  cleanup.push(() => request.delete(`/v1/admin/sources/${answers.id}`, { headers }));
  await send("PUT", `/sources/${pages.id}/documents`, {
    externalId: "cie",
    title: "Carta d'identità elettronica",
    content: "La carta d'identità elettronica si chiede all'Ufficio Anagrafe su appuntamento, con una fototessera. Il pagamento si fa allo sportello.",
  });
  await send("PUT", `/sources/${pages.id}/documents`, {
    externalId: "tari",
    title: TAX,
    content: "La TARI si paga in due rate con l'avviso PagoPA inviato a casa: si può pagare online, in banca, alle poste o dal tabaccaio.",
  });
  for (const [question, answer] of verified) await send("PUT", `/sources/${answers.id}/answers`, { question, answer });
  const assistant = await send("POST", "/assistants", { name: `Seguito ${stamp}`, mainLanguage: "it", sourceIds: [pages.id, answers.id] });
  cleanup.unshift(() => request.delete(`/v1/admin/assistants/${assistant.id}`, { headers }));

  await signIn(page);
  await openPage(page, "assistants");
  await page.locator("main tr", { hasText: assistant.name }).getByRole("button", { name: "Edit" }).click();
  const dialog = page.locator("dialog[open]");
  return async (question) => {
    await dialog.getByPlaceholder("Ask a question…").fill(question);
    await dialog.getByRole("button", { name: "Ask", exact: true }).click();
    const answer = dialog.locator(".pv-log .bubble.ai").last();
    await expect(answer).not.toContainText("Thinking…");
    return answer;
  };
};

const undo = async (cleanup) => {
  for (const step of cleanup) await step();
};

test("a short question after another gets a verified answer in the preview only when it asks its subject", async ({ page, request }) => {
  const cleanup = [];
  try {
    const ask = await previewWith(page, request, [
      ["Quanto costa la carta d'identità elettronica?", "La carta d'identità elettronica costa 22,21 euro. Si può pagare con PagoPA."],
      ["Come pago la TARI?\nCome si paga la tassa sui rifiuti?", "La TARI si paga con l'avviso PagoPA inviato a casa, entro il 16 giugno e il 16 dicembre."],
    ], cleanup);

    const card = await ask("Quanto costa la carta d'identità elettronica?");
    await expect(card.locator(".body")).toContainText("22,21 euro");
    await expect(card.locator(".pv-cites li")).toHaveText(["Quanto costa la carta d'identità elettronica?verified"]);

    // The waste tax's own verified answer, not the identity card's price.
    const tax = await ask("Posso pagare la TARI con PagoPA?");
    await expect(tax.locator(".body")).toContainText("16 giugno");
    await expect(tax.locator(".body")).not.toContainText("22,21");
    await expect(tax.locator(".pv-cites li", { has: page.locator(".badge") })).toHaveText(["Come pago la TARI?verified"]);

    // A subject no source has: nothing said before is quoted for it, verified or not.
    const recipe = await ask("Qual è la ricetta della carbonara?");
    await expect(recipe.locator(".body")).toHaveText(NOTHING);
    await expect(recipe.locator(".pv-cites")).toHaveCount(0);
  } finally {
    await undo(cleanup);
  }
});

test("a verified answer whose question says «tariffa» is no answer about the TARI", async ({ page, request }) => {
  const cleanup = [];
  try {
    const ask = await previewWith(page, request, [
      ["Qual è la tariffa della carta d'identità elettronica?", "Costa 22 euro. Si può pagare con PagoPA."],
    ], cleanup);

    const card = await ask("Quanto costa la carta d'identità elettronica?");
    await expect(card.locator(".body")).toContainText("22 euro");
    await expect(card.locator(".pv-cites .badge")).toHaveText(["verified"]);

    // The waste tax's page, not the identity card's tariff.
    const tax = await ask("Posso pagare la TARI con PagoPA?");
    await expect(tax.locator(".body")).toContainText("La TARI si paga in due rate");
    await expect(tax.locator(".body")).not.toContainText("22 euro");
    await expect(tax.locator(".pv-cites li")).toHaveText([TAX]);

    // Its price asked, the same kind of thing as «tariffa»: still not the identity card's.
    const cost = await ask("E quanto costa la TARI?");
    await expect(cost.locator(".body")).not.toContainText("22 euro");
    await expect(cost.locator(".pv-cites .badge")).toHaveCount(0);

    const recipe = await ask("Qual è la ricetta della carbonara?");
    await expect(recipe.locator(".body")).toHaveText(NOTHING);
    await expect(recipe.locator(".pv-cites")).toHaveCount(0);
  } finally {
    await undo(cleanup);
  }
});

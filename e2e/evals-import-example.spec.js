// Quality tests, Import questions (1.0.55): the example in the field is in the console's language. The field names
// and the expected outcome are the format's own, so they stay as the import reads them.
import { expect, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("the import example of a test set is in the console's language, with the format's own field names", async ({ page }) => {
  const [assistant] = await (await page.request.get("/v1/admin/assistants", { headers: auth() })).json();
  const suite = await (await page.request.post("/v1/admin/evals", { headers: auth(), data: { name: `Import example ${Date.now()}`, assistantId: assistant.id } })).json();
  try {
    await signIn(page, { lang: "it" });
    await page.goto(`/admin/#/evals/${suite.id}`);
    await page.locator("main").getByRole("button", { name: "Importa", exact: true }).click();
    const example = await page.getByRole("dialog", { name: "Importa le domande" }).locator('textarea[name="cases"]').getAttribute("placeholder");
    expect(example).toBe('ad es. \nQuali sono gli orari di apertura?\n{"question": "Posso prenotare un appuntamento online?", "mustInclude": ["appuntamento"], "expectedOutcome": "answer"}');
    // The second line is an item as the import reads it.
    expect(JSON.parse(example.split("\n")[2])).toEqual({ question: "Posso prenotare un appuntamento online?", mustInclude: ["appuntamento"], expectedOutcome: "answer" });
  } finally {
    await page.request.delete(`/v1/admin/evals/${suite.id}`, { headers: auth() });
  }
});

// A row's actions on a phone (1.0.56, lib/ui.js rowAction): icons a finger can press, with their word as the name, and
// what deletes with its word in view.
import { expect, seed, signIn, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";

const PAGE = "section.page:not(.pending)";

async function go(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(page.locator(PAGE)).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
}

for (const text of [16, 20]) {
  test(`a row's actions are icons of at least 44 px with their word as the name, at ${text} px text`, async ({ page }) => {
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
    await signIn(page, { lang: "it" });
    for (const [view, names] of Object.entries({ assistants: ["Modifica", "Cronologia"], widgets: ["Incorpora", "Modifica", "Sospendi"] })) {
      await go(page, view);
      const row = await openRow(page.locator(`${PAGE} tbody>tr`).first());
      for (const name of names) {
        const button = row.getByRole("button", { name, exact: true });
        const box = await button.boundingBox();
        expect(box.width, name).toBeGreaterThanOrEqual(44);
        expect(box.height, name).toBeGreaterThanOrEqual(44);
        await expect(button.locator(".icon")).toBeVisible();
        await expect(button.locator(".row-act-name")).toHaveCSS("opacity", "0");
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
    await go(page, "assistants");
    const first = await openRow(page.locator(`${PAGE} tbody>tr`).first());
    await expect(first.getByRole("button", { name: "Elimina", exact: true })).toContainText("Elimina");
  });
}

test("Analisi: a question's only action sits beside it, not on a line under it", async ({ page, request }) => {
  const insights = await (await request.get("/v1/admin/insights?days=7", { headers: { authorization: `Bearer ${seed().adminKey}` } })).json();
  await page.route("**/v1/admin/insights?*", (route) => route.fulfill({ json: { ...insights, topQuestions: [{ question: "Quali sono gli orari di apertura dello sportello anagrafe il sabato mattina?", count: 9 }] } }));
  await signIn(page, { lang: "it" });
  await go(page, "insights");
  const row = page.locator(`${PAGE} tr`, { hasText: "sportello anagrafe" });
  const add = await row.getByRole("button", { name: "Aggiungi alle domande suggerite" }).boundingBox();
  const question = await row.locator("td").first().boundingBox();
  expect(add.x).toBeGreaterThanOrEqual(question.x + question.width);
  expect(add.y).toBeLessThan(question.y + question.height);
});

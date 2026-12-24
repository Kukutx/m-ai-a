// A dialog's main button in view (1.0.55): the action row of a dialog sticks to the bottom of its body, so the person
// sees «Create» or «Save» without scrolling, on a 1366×768 laptop and on a phone with large text. Shared by
// dialog-actions.spec.js (laptop) and dialog-actions-phone.spec.js (phone).
import { expect, openPage, seed, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");

/**
 * The dialogs a person fills in, by the page and the button that opens them. `row` opens it from a knowledge source's
 * row (its button, or its «⋯» on a phone); `below` marks a form under a list: its Save is in view once the form is.
 */
export const DIALOGS = [
  { view: "assistants", open: "Quick setup", name: "Quick setup" },
  { view: "actions", open: "New action", name: "New action" },
  { view: "webhooks", open: "New webhook", name: "New webhook" },
  { view: "knowledge", open: "Add knowledge", name: "Add knowledge" },
  { view: "models", open: "Connect a model", name: "Connect a model" },
  { view: "mcp", open: "Connect MCP server", name: "Connect MCP server" },
  { view: "playbooks", open: "New playbook", name: "New playbook" },
  { view: "knowledge", row: "answers", open: "Answers", name: /verified answers/i, below: true },
  { view: "knowledge", row: "manual", open: "Documents", name: /documents/i, below: true },
];

/** A source of each kind for the row dialogs; `remove()` deletes them. */
export async function rowSources(request) {
  const made = {};
  for (const type of ["answers", "manual"]) {
    const res = await request.post("/v1/admin/sources", { headers: headers(), data: { name: `Dialog e2e ${type} ${Date.now().toString(36)}`, type, url: null, access: ["public"], maxPages: 1 } });
    expect(res.ok(), `source ${type}: ${res.status()}`).toBe(true);
    made[type] = await res.json();
  }
  await request.put(`/v1/admin/sources/${made.answers.id}/answers`, { headers: headers(), data: { question: "How do I renew a permit?", answer: "Online, with the form of the office." } });
  return { ...made, remove: () => Promise.all(Object.values(made).map((s) => request.delete(`/v1/admin/sources/${s.id}`, { headers: headers() }))) };
}

/** Opens a page from the menu, from its drawer on a phone. */
export async function goTo(page, view) {
  // By its place: its name is in the console's language.
  const menu = page.locator(".mobilebar > button").first();
  if (await menu.isVisible()) await menu.click();
  await openPage(page, view);
}

/** On a phone a list's row shows its head only: opens it, for its values and its actions (a wider screen shows them all). */
export async function openRow(row) {
  if (!(await row.page().evaluate(() => matchMedia("(max-width:760px)").matches))) return row;
  await row.locator(".row-head").first().waitFor();
  const head = row.locator('button.row-head[aria-expanded="false"]');
  if (await head.count()) await head.click();
  return row;
}

/** On a phone a card of Settings shows its title and one line: opens them all (a wider screen shows them whole). */
export async function openCards(page) {
  if (!(await page.evaluate(() => matchMedia("(max-width:760px)").matches))) return;
  await shown(page).locator(".card-head").first().waitFor();
  await shown(page).locator('.card-head[aria-expanded="false"]').evaluateAll((heads) => heads.forEach((head) => head.click()));
}

/** Presses one of a row's actions: its button, or its entry in the row's «More actions» where it is there. */
export async function pressInRow(row, name, action) {
  const button = row.getByRole("button", { name: action, exact: true });
  const more = row.getByRole("button", { name: `More actions for ${name}` });
  await button.or(more).filter({ visible: true }).first().waitFor();
  if (await button.isVisible()) return button.click();
  await more.filter({ visible: true }).click();
  await row.page().getByRole("menuitem", { name: action, exact: true }).click();
}

/** Presses one of a row's actions that are under its «⋯» on every screen, in the console's language of the moment. */
export async function pressInMenu(row, action) {
  await row.getByRole("button", { name: /^(More actions for|Altre azioni per) / }).click();
  await row.page().getByRole("menuitem", { name: action, exact: true }).click();
}

/** Opens `d` and returns the dialog; `sources` from rowSources. */
async function openDialog(page, d, sources) {
  await goTo(page, d.view);
  if (d.row) {
    const row = await openRow(shown(page).locator("tr", { hasText: sources[d.row].name }).first());
    await pressInRow(row, sources[d.row].name, d.open);
  } else await shown(page).getByRole("button", { name: d.open, exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: d.name });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Every dialog of DIALOGS shows its main button whole, inside the window, as it opens (or once its form is in view). */
export async function mainButtonsInView(page, request) {
  const sources = await rowSources(request);
  try {
    for (const d of DIALOGS) {
      await test.step(String(d.name), async () => {
        const dialog = await openDialog(page, d, sources);
        const main = dialog.locator('button[type="submit"]').last();
        await expect(main).toBeAttached();
        if (d.below) await main.evaluate((b) => b.form.scrollIntoView({ block: "start" }));
        await expect(main, `${d.name}: the main button in view`).toBeInViewport({ ratio: 1 });
        const box = await main.evaluate((b) => {
          const r = b.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, inner: innerHeight };
        });
        expect(box.bottom).toBeLessThanOrEqual(box.inner);
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      });
    }
  } finally {
    await sources.remove();
  }
}

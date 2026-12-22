// The audit log after the 1.0.55 look sweep: found by a name (as it is now, or as it was sent with the change), and
// read on a phone with larger text without sideways scrolling.
import { expect, openPage, seed, signIn, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const tag = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A playbook made with one title and renamed to another, as two entries of the log. */
async function renamedPlaybook(page, t) {
  const made = await page.request.post("/v1/admin/playbooks", {
    headers: auth(),
    data: { name: `iscrizione-${t}`, title: `Iscrizione mensa ${t}`, description: "When someone asks how to enrol a child in the school canteen.", instructions: "1. Give the link to enrol." },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const playbook = await made.json();
  const renamed = await page.request.patch(`/v1/admin/playbooks/${playbook.id}`, { headers: auth(), data: { title: `Mensa scolastica ${t}`, revision: playbook.revision } });
  expect(renamed.ok(), await renamed.text()).toBe(true);
  return playbook;
}

test("the audit log finds what was changed by its name, as it is now or as it was sent with the change", async ({ page }) => {
  const t = tag();
  const playbook = await renamedPlaybook(page, t);
  try {
    await signIn(page);
    await openPage(page, "audit");
    const shown = page.locator("section.page:not(.pending)");
    const filter = shown.getByRole("searchbox", { name: "Name or ID of what was changed" });
    const rows = shown.locator("tbody tr");
    // As it is named now: both of its entries, under that name.
    await filter.fill(`mensa SCOLASTICA ${t}`);
    await expect(rows).toHaveCount(2);
    for (const row of await rows.all()) await expect(row).toContainText(`Mensa scolastica ${t}`);
    await expect(rows.nth(0)).toContainText("Playbook: update");
    await expect(rows.nth(1)).toContainText("Playbook: create");
    // By the title it was made with: the entry that sent it.
    await filter.fill(`Iscrizione mensa ${t}`);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Playbook: create");
    // By its ID, as before.
    await filter.fill(playbook.id);
    await expect(rows).toHaveCount(2);
    // Nothing of that name.
    await filter.fill(`No such name ${t}`);
    await expect(rows).toHaveText(["No entries."]);
  } finally {
    await page.request.delete(`/v1/admin/playbooks/${playbook.id}`, { headers: auth() });
  }
});

test("the audit log on a phone with larger text: each entry stacked with its labels, nothing wider than the screen", async ({ page }) => {
  const t = tag();
  const playbook = await renamedPlaybook(page, t);
  try {
    await signIn(page);
    await openPage(page, "audit");
    // A phone with its text at 125 % (Chrome on Android zooms the page by the text scale): 390 px are 312 CSS px.
    await page.setViewportSize({ width: 312, height: 675 });
    const shown = page.locator("section.page:not(.pending)");
    await shown.getByRole("searchbox", { name: "Name or ID of what was changed" }).fill(`Mensa scolastica ${t}`);
    const row = shown.locator("tbody tr").first();
    await expect(row).toContainText(`Mensa scolastica ${t}`);
    // Its head says what was done, to what and when; open, each other value under it, named.
    await expect(row.locator(".row-head")).toContainText(`Mensa scolastica ${t}`);
    await openRow(row);
    const cells = await row.locator("td").evaluateAll((tds) => tds.filter((td) => td.checkVisibility()).map((td) => ({ display: getComputedStyle(td).display, label: td.dataset.label ?? null })));
    expect(cells.every((c) => c.display === "block")).toBe(true);
    expect(cells.map((c) => c.label).filter(Boolean)).toEqual(["Action", "What", "By"]);
    // No sideways scrolling, and nothing in the list past its card.
    const fit = await shown.locator(".card:has(table)").evaluate((card) => {
      const right = card.getBoundingClientRect().right;
      return {
        page: document.scrollingElement.scrollWidth <= innerWidth + 1,
        card: card.scrollWidth <= card.clientWidth + 1,
        past: [...card.querySelectorAll("td *")].filter((el) => el.getBoundingClientRect().right > right + 1).map((el) => el.textContent.trim().slice(0, 40)),
      };
    });
    expect(fit).toEqual({ page: true, card: true, past: [] });
    // The filters fit too.
    const toolbar = await shown.getByRole("searchbox", { name: "Name or ID of what was changed" }).evaluate((el) => el.getBoundingClientRect().right <= innerWidth + 1);
    expect(toolbar).toBe(true);
  } finally {
    await page.request.delete(`/v1/admin/playbooks/${playbook.id}`, { headers: auth() });
  }
});

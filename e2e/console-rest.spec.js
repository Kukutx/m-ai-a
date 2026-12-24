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

test("the audit log on a phone with larger text: closed, an entry says what was done, to what and when; open, the rest with its labels; nothing wider than the screen", async ({ page }) => {
  const t = tag();
  const playbook = await renamedPlaybook(page, t);
  try {
    await signIn(page);
    await openPage(page, "audit");
    await page.setViewportSize({ width: 390, height: 844 });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    const shown = page.locator("section.page:not(.pending)");
    // The whole list has the same entry first: what follows must act on the search's own.
    const found = page.waitForResponse((r) => new URL(r.url()).searchParams.get("q") === `Mensa scolastica ${t}`);
    await shown.getByRole("searchbox", { name: "Name or ID of what was changed" }).fill(`Mensa scolastica ${t}`);
    await found;
    await expect(shown.locator(".card[aria-busy]")).toHaveCount(0);
    const row = shown.locator("tbody tr").first();
    await expect(row).toContainText(`Mensa scolastica ${t}`);
    // Closed, its title says what was done to what kind of thing, and the line under it which one and when (of today: the
    // time); a screen reader hears both as the name of the button that opens it.
    const when = await row.locator('td[data-label="When"]').textContent();
    const time = when.split(/,\s/)[1].replace(/\s/g, " ");
    const title = row.locator(".row-head-name");
    const line = row.locator(".row-head-line");
    const says = async () => {
      await expect(title).toHaveText("Playbook: update");
      await expect(line).toHaveText(`Mensa scolastica ${t} · Today, ${time}`);
      await expect(row.getByRole("button", { name: new RegExp(`^Playbook: update Mensa scolastica ${t} · Today, ${time.replace(" ", "\\s")}$`) })).toBeVisible();
    };
    await says();
    const values = () =>
      row.locator("td:not(.row-name)").evaluateAll((tds) => tds.filter((td) => td.checkVisibility()).map((td) => ({ label: getComputedStyle(td, "::before").content === "none" ? "" : td.dataset.label, says: td.textContent.trim().slice(0, 40) })));
    expect(await values()).toEqual([]);
    // Open, that stays as it was, the name whole, and each other value is under it with its label: the head's words are
    // not said twice.
    await openRow(row);
    await says();
    expect(await line.locator(".row-head-word").evaluate((el) => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).display === "inline")).toBe(true);
    const open = await values();
    expect(open.slice(0, 2)).toEqual([{ label: "When", says: when }, { label: "By", says: expect.stringMatching(/./) }]);
    expect(open.slice(2).map((c) => c.says)).toEqual(["Details"]);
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
  } finally {
    await page.request.delete(`/v1/admin/playbooks/${playbook.id}`, { headers: auth() });
  }
});

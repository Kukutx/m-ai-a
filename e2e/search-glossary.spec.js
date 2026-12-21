// The search glossary in Knowledge (1.0.55): one group per box, one term per line, saved with the revision it was read
// at. A removed group counts as unsaved; the controls wait while a save runs; a save after someone else's asks first
// and keeps what was typed; the page's own refresh while a source syncs never draws the saved glossary over a draft.
import { allowConsoleError, expect, openPage, seed, signIn, test } from "./helpers.js";

const shown = (page) => page.locator("section.page:not(.pending)");
const card = (page) => shown(page).locator(".card", { has: page.getByRole("heading", { name: "Search glossary" }) });
const group = (page, n) => card(page).getByLabel(`Group ${n}: words or phrases that mean the same, one per line`);
const api = (request, method, body) =>
  request.fetch("/v1/admin/search-glossary", { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(body ? { data: body } : {}) });
const saved = async (request) => (await api(request, "GET")).json();

test.beforeEach(async ({ request }) => {
  const now = await saved(request);
  expect((await api(request, "PUT", { groups: [], revision: now.revision })).status()).toBe(200);
});

test("groups are saved one term per line, a removed group asks before leaving, and the controls wait while saving", async ({ page, request }) => {
  await signIn(page);
  await openPage(page, "knowledge");
  await group(page, 1).fill("waste collection\nrefuse collection");
  await card(page).getByRole("button", { name: "Add group" }).click();
  await expect(group(page, 2)).toBeFocused();
  // A term with a comma stays one term.
  await group(page, 2).fill("bin day\nbirth, marriage and death");
  let release;
  await page.route("**/v1/admin/search-glossary", async (route) => {
    if (route.request().method() === "PUT") await new Promise((r) => (release = r));
    await route.continue();
  });
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(group(page, 1)).toBeDisabled();
  release();
  await expect(card(page).getByText("Saved. The next question uses it.")).toBeVisible();
  await expect(group(page, 1)).toBeEnabled();
  expect((await saved(request)).groups).toEqual([
    { terms: ["waste collection", "refuse collection"], language: null },
    { terms: ["bin day", "birth, marriage and death"], language: null },
  ]);

  // Removing a group is a change: the focus goes to the group left, and leaving asks.
  await card(page).getByRole("button", { name: "Remove group 2" }).click();
  await expect(group(page, 1)).toBeFocused();
  await expect(group(page, 2)).toHaveCount(0);
  await page.locator('.nav [data-view="overview"]').click();
  await expect(page.locator("dialog[open]", { hasText: "Leave without saving your changes?" })).toBeVisible();
});

test("a save after someone else's asks first and keeps what was typed", async ({ page, request }) => {
  // The refusal the console asks about.
  allowConsoleError(page, /status of 409 .*\/v1\/admin\/search-glossary$/);
  await signIn(page);
  await openPage(page, "knowledge");
  await group(page, 1).fill("old town\ncittà vecchia");
  // Someone else saves meanwhile.
  const now = await saved(request);
  expect((await api(request, "PUT", { groups: [{ terms: ["library", "reading room"] }], revision: now.revision })).status()).toBe(200);
  await card(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.locator("dialog[open]", { hasText: "Someone saved the search glossary since this page showed it." });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(card(page).getByText("Not saved: your rows are still here.")).toBeVisible();
  await expect(group(page, 1)).toHaveValue("old town\ncittà vecchia");
  expect((await saved(request)).groups).toEqual([{ terms: ["library", "reading room"], language: null }]);
  // Saving anyway replaces theirs.
  await card(page).getByRole("button", { name: "Save" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Save anyway" }).click();
  await expect(card(page).getByText("Saved. The next question uses it.")).toBeVisible();
  expect((await saved(request)).groups).toEqual([{ terms: ["old town", "città vecchia"], language: null }]);
});

test("the page's refresh while a source syncs keeps a glossary with unsaved changes as typed", async ({ page, request }) => {
  // A saved group, so a redraw would put its terms in place of the draft (a draft goes back only into an empty box).
  const now = await saved(request);
  expect((await api(request, "PUT", { groups: [{ terms: ["saved one", "saved two"] }], revision: now.revision })).status()).toBe(200);
  // Every source shows as syncing, so the page refreshes itself every 3 seconds.
  await page.route("**/v1/admin/sources", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const list = await res.json();
    await route.fulfill({ response: res, json: list.map((s) => ({ ...s, status: "running" })) });
  });
  await signIn(page);
  await openPage(page, "knowledge");
  await group(page, 1).fill("draft one\ndraft two");
  // Long enough for two refreshes.
  await page.waitForTimeout(7000);
  await expect(group(page, 1)).toHaveValue("draft one\ndraft two");
});

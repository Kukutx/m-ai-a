// The search glossary in Knowledge (1.0.55): one group per box, one term per line, saved with the revision it was read
// at. A removed group counts as unsaved; the controls wait while a save runs; a save after someone else's asks first
// and keeps what was typed; the page's own refresh while a source syncs never draws the saved glossary over a draft.
import { audit } from "./form-audit.js";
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
  // The console's form pattern: an example says it is one, nothing sticks out.
  expect.soft(await audit(card(page).locator("form"))).toEqual([]);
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

/** Marks the page on screen, to see when a redraw has replaced it. */
const markShown = (page) => shown(page).evaluate((el) => (el.dataset.before = "1"));
const replaced = (page) => expect(page.locator("section.page[data-before]")).toHaveCount(0);

test("a refresh that began before the first change keeps the changes when it lands", async ({ page, request }) => {
  const now = await saved(request);
  const groups = [{ terms: ["saved one", "saved two"] }, { terms: ["other one", "other two"] }];
  expect((await api(request, "PUT", { groups, revision: now.revision })).status()).toBe(200);
  // Sources show as syncing, so the page refreshes itself; the refresh's list waits until the changes are made.
  let hold = false;
  let started;
  const refreshing = new Promise((r) => (started = r));
  let release;
  await page.route("**/v1/admin/sources", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const list = await res.json();
    if (hold) {
      hold = false;
      started();
      await new Promise((r) => (release = r));
    }
    await route.fulfill({ response: res, json: list.map((s) => ({ ...s, status: "running" })) });
  });
  await signIn(page);
  await openPage(page, "knowledge");
  await expect(group(page, 2)).toHaveValue("other one\nother two");
  hold = true;
  await refreshing;
  await markShown(page);
  await group(page, 1).fill("draft one\ndraft two");
  await card(page).getByRole("button", { name: "Remove group 2" }).click();
  release();
  await replaced(page);
  await expect(group(page, 1)).toHaveValue("draft one\ndraft two");
  await expect(group(page, 2)).toHaveCount(0);
});

test("Sync on a source while the glossary has unsaved changes keeps them", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const made = await request.post("/v1/admin/sources", { headers, data: { name: "Glossary sync e2e", type: "website", url: "https://glossary-sync.invalid/" } });
  expect(made.status(), await made.text()).toBe(201);
  const source = await made.json();
  try {
    const now = await saved(request);
    expect((await api(request, "PUT", { groups: [{ terms: ["saved one", "saved two"] }], revision: now.revision })).status()).toBe(200);
    // The sync is answered here: nothing is fetched.
    await page.route(`**/v1/admin/sources/${source.id}/sync`, (route) => route.fulfill({ status: 202, json: { ok: true } }));
    await signIn(page);
    await openPage(page, "knowledge");
    await group(page, 1).fill("draft one\ndraft two");
    await markShown(page);
    await page.getByRole("row").filter({ hasText: "Glossary sync e2e" }).getByRole("button", { name: "Sync", exact: true }).click();
    await replaced(page);
    await expect(group(page, 1)).toHaveValue("draft one\ndraft two");
  } finally {
    await request.delete(`/v1/admin/sources/${source.id}`, { headers });
  }
});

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
  await expect(page.locator("dialog[open]", { hasText: "Save your changes before leaving?" })).toBeVisible();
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

/**
 * A source of this test's own, named for this run (a retry finds none of an earlier attempt's), removed after. Its Sync
 * is answered here, nothing fetched, and the page shows it idle: the sync the server starts by itself when a source is
 * added may still be running, and a running source's Sync is disabled.
 */
async function withSource(page, request, name, body) {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const unique = `${name} ${Math.random().toString(36).slice(2, 8)}`;
  const made = await request.post("/v1/admin/sources", { headers, data: { name: unique, type: "website", url: "https://glossary-sync.invalid/" } });
  expect(made.status(), await made.text()).toBe(201);
  const source = await made.json();
  await page.route("**/v1/admin/sources", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: (await res.json()).map((s) => (s.id === source.id ? { ...s, status: "idle" } : s)) });
  });
  await page.route(`**/v1/admin/sources/${source.id}/sync`, (route) => route.fulfill({ status: 202, json: { ok: true } }));
  const sync = () => page.getByRole("row").filter({ hasText: unique }).getByRole("button", { name: "Sync", exact: true }).click();
  try {
    await body(sync);
  } finally {
    await request.delete(`/v1/admin/sources/${source.id}`, { headers });
  }
}

test("Sync on a source while the glossary has unsaved changes keeps them", async ({ page, request }) => {
  const now = await saved(request);
  expect((await api(request, "PUT", { groups: [{ terms: ["saved one", "saved two"] }], revision: now.revision })).status()).toBe(200);
  await withSource(page, request, "Glossary sync e2e", async (sync) => {
    await signIn(page);
    await openPage(page, "knowledge");
    await group(page, 1).fill("draft one\ndraft two");
    await markShown(page);
    await sync();
    await replaced(page);
    await expect(group(page, 1)).toHaveValue("draft one\ndraft two");
  });
});

test("a redraw that fails keeps the page and the glossary's unsaved changes, and says so", async ({ page, request }) => {
  allowConsoleError(page, /status of 503/);
  await withSource(page, request, "Glossary failed redraw e2e", async (sync) => {
    await signIn(page);
    await openPage(page, "knowledge");
    await group(page, 1).fill("draft one\ndraft two");
    // The glossary's read fails during the redraw after Sync, then the list of sources does.
    for (const path of ["**/v1/admin/search-glossary", "**/v1/admin/sources"]) {
      const failing = (route) => (route.request().method() === "GET" ? route.fulfill({ status: 503, json: { error: { code: "busy", message: "busy" } } }) : route.fallback());
      await page.route(path, failing);
      await markShown(page);
      // The line of a failure before is marked, so only this one's counts.
      await shown(page).locator("[data-refresh-error]").evaluateAll((els) => els.forEach((el) => (el.dataset.seen = "1")));
      await sync();
      await expect(shown(page).locator("[data-refresh-error]:not([data-seen])").filter({ hasText: "This page could not be updated; it still shows what it showed before." })).toBeVisible();
      await expect(shown(page).locator("[data-refresh-error]")).toHaveCount(1);
      await expect(page.locator("section.page[data-before]")).toHaveCount(1);
      await expect(group(page, 1)).toHaveValue("draft one\ndraft two");
      await page.unroute(path, failing);
    }
    // The next redraw that works shows the page anew, without the line, the changes still there.
    await sync();
    await replaced(page);
    await expect(shown(page).getByText("This page could not be updated")).toHaveCount(0);
    await expect(group(page, 1)).toHaveValue("draft one\ndraft two");
  });
});

test("the glossary's unsaved changes stay when the last source is removed", async ({ page, request }) => {
  await withSource(page, request, "Glossary last source e2e", async (sync) => {
    await signIn(page);
    await openPage(page, "knowledge");
    await group(page, 1).fill("draft one\ndraft two");
    // Meanwhile every source was removed: the redraw after Sync finds none.
    await page.route("**/v1/admin/sources", (route) => (route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.fallback()));
    await markShown(page);
    await sync();
    await replaced(page);
    await expect(shown(page).getByText("No knowledge yet.")).toBeVisible();
    await expect(group(page, 1)).toHaveValue("draft one\ndraft two");
  });
});

test("a refresh that read the glossary before a save does not put the older one back", async ({ page, request }) => {
  const now = await saved(request);
  expect((await api(request, "PUT", { groups: [{ terms: ["saved one", "saved two"] }], revision: now.revision })).status()).toBe(200);
  // Sources show as syncing, so the page refreshes itself; the refresh's glossary waits until the save is done.
  await page.route("**/v1/admin/sources", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: (await res.json()).map((s) => ({ ...s, status: "running" })) });
  });
  let hold = false;
  let started;
  const refreshing = new Promise((r) => (started = r));
  let release;
  await page.route("**/v1/admin/search-glossary", async (route) => {
    if (route.request().method() !== "GET" || !hold) return route.continue();
    hold = false;
    const res = await route.fetch();
    started();
    await new Promise((r) => (release = r));
    await route.fulfill({ response: res });
  });
  await signIn(page);
  await openPage(page, "knowledge");
  await expect(group(page, 1)).toHaveValue("saved one\nsaved two");
  hold = true;
  await refreshing;
  await markShown(page);
  await group(page, 1).fill("new one\nnew two");
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(card(page).getByText("Saved. The next question uses it.")).toBeVisible();
  const after = String((await saved(request)).revision);
  await expect(card(page)).toHaveAttribute("data-revision", after);
  release();
  await replaced(page);
  // At once: the next refresh, 3 seconds later, reads the saved one anyway.
  expect(await card(page).getAttribute("data-revision")).toBe(after);
  expect(await group(page, 1).inputValue()).toBe("new one\nnew two");
  expect((await saved(request)).groups).toEqual([{ terms: ["new one", "new two"], language: null }]);
});

for (const [width, height, wide] of [
  [1920, 1080, true],
  [1366, 768, false],
  [390, 844, false],
]) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("«Remove» stands in its group's row, by the group's language, never on a line of its own above «Add group»", async ({ page, request }) => {
      const now = await saved(request);
      await api(request, "PUT", { groups: [{ terms: ["waste collection", "bins"] }, { terms: ["registry office", "births and deaths"] }], revision: now.revision });
      await signIn(page, { lang: "it" });
      // The menu is behind its button on a phone: by the address.
      await page.evaluate(() => (location.hash = "#/knowledge"));
      const rows = shown(page).locator(".glossary-row");
      await expect(rows).toHaveCount(2);
      const at = await rows.evaluateAll((all) =>
        all.map((r) => {
          const box = (el) => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
          return { row: box(r), words: box(r.querySelector("textarea")), language: box(r.querySelector("select")), remove: box(r.querySelector("button")) };
        }));
      const add = await shown(page).getByRole("button", { name: "Aggiungi gruppo" }).boundingBox();
      for (const { row, words, language, remove } of at) {
        // Beside the language, on its line, at the row's end.
        expect(remove.left).toBeGreaterThanOrEqual(language.right);
        expect(remove.top).toBeLessThan(language.bottom);
        expect(remove.bottom).toBeGreaterThan(language.top);
        expect(remove.right).toBe(row.right);
        // On a wide card all on one line; else the words take the whole width, the two under them.
        if (wide) expect(language.left).toBeGreaterThanOrEqual(words.right);
        else {
          expect(words.right - words.left).toBe(row.right - row.left);
          expect(language.top).toBeGreaterThanOrEqual(words.bottom);
        }
      }
      // Nearer to its own group than to the next one's words or to «Aggiungi gruppo».
      const own = Math.max(0, at[0].remove.top - at[0].words.bottom);
      expect(at[1].words.top - at[0].remove.bottom).toBeGreaterThan(own);
      expect(add.y - at[1].remove.bottom).toBeGreaterThan(own);
    });
  });
}

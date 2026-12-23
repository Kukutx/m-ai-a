// Insights' topics follow the period chosen: the analysis of that period, or the latest one with a line saying which period it covers.
import { expect, seed, signIn, test, withTestDatabase } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

/** Runs a topic analysis of `days` through the API and waits for it to finish (no model here: grouped by shared words). */
async function analysis(request, days) {
  let res;
  // Another analysis may still be running: one at a time per account.
  await expect(async () => {
    res = await request.post("/v1/admin/insights/topics", { headers: headers(), data: { days } });
    expect(res.status(), await res.text()).toBe(202);
  }).toPass({ timeout: 30_000 });
  const { id } = await res.json();
  await expect(async () => {
    const r = await request.get(`/v1/admin/insights/topics/${id}`, { headers: headers() });
    expect((await r.json()).status).toBe("completed");
  }).toPass({ timeout: 30_000 });
}

/**
 * Two periods no analysis the card reads has yet, so that the test does not depend on earlier runs on the same database
 * (a retry, --repeat-each). The page takes any number of days in its address; analyses go up to 90.
 */
async function unusedPeriods(request) {
  const res = await request.get("/v1/admin/insights/topics", { headers: headers() });
  expect(res.status()).toBe(200);
  const used = new Set((await res.json()).items.map((r) => r.days));
  const free = [];
  for (let d = 89; d > 30 && free.length < 2; d--) if (!used.has(d)) free.push(d);
  expect(free).toHaveLength(2);
  return free;
}

test("the topics show the analysis of the period chosen, or say which period they cover", async ({ page }) => {
  const [first, second] = await unusedPeriods(page.request);
  try {
    await periods(page, first, second);
  } finally {
    // Its analyses quote visitors' questions on every period's Insights page: other specs on this database find them
    // there (a row with a question they asked), so they go, whatever happened.
    await withTestDatabase((sql) => sql`DELETE FROM topic_reports WHERE days IN ${sql([first, second])}`);
  }
});

async function periods(page, first, second) {
  await analysis(page.request, first);
  await signIn(page);
  const card = page.locator("section.page:not(.pending) .card", { has: page.getByRole("heading", { name: "Topics", exact: true }) });
  const other = card.getByText(/^This analysis covers \d+ days?, not the period chosen\.$/);
  // The analysis' dates and counts, as the line under the heading gives them.
  const range = card.getByText(/ distinct questions · grouped /);
  const choose = async (days) => {
    await page.goto(`/admin/#/insights?days=${days}`);
    await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/insights\\?days=${days}(?:&|$)`));
    await expect(card.getByRole("button", { name: `Analyze the last ${days} days` })).toBeVisible();
  };

  // The period of the analysis just made: that analysis, nothing to say.
  await choose(first);
  await expect(range).toBeVisible();
  await expect(other).toHaveCount(0);
  const firstRange = await range.innerText();

  // A period with no analysis: the latest one, said to cover its own number of days.
  await choose(second);
  await expect(other).toHaveText(`This analysis covers ${first} days, not the period chosen.`);
  await expect(range).toHaveText(firstRange);

  // On a phone the line stays in view, inside the screen's width.
  await page.setViewportSize({ width: 390, height: 844 });
  await other.scrollIntoViewIfNeeded();
  await expect(other).toBeInViewport();
  const box = await other.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1366, height: 768 });

  // Analysing the period chosen replaces it with that period's analysis, and the line goes.
  await card.getByRole("button", { name: `Analyze the last ${second} days` }).click();
  await expect(other).toHaveCount(0, { timeout: 30_000 });
  await expect(card.getByRole("button", { name: `Analyze the last ${second} days` })).toBeEnabled({ timeout: 30_000 });
  await expect(range).not.toHaveText(firstRange);

  // Back on the first period: its own analysis again, though the other one is newer.
  await choose(first);
  await expect(other).toHaveCount(0);
  await expect(range).toHaveText(firstRange);
}

// A report made up here: its texts are as long as real ones, and nothing is written to the database.
const report = (more) => ({
  id: "made-up", assistantId: null, days: 30, from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z", status: "completed", trigger: "manual", method: "model", questionCount: 1273,
  topics: [
    { name: "Renewing the identity card and the documents for people under age", namedBy: "model", questions: 48, problemRate: 0.63, unanswered: 30, downvoted: 3, handoffs: 5, examples: ["Which documents do I need?", "How much does it cost?"], relatedDocuments: [{ id: "d1", title: "Electronic identity card" }], suggestion: { action: "update", title: "Electronic identity card", outline: ["Documentation for grown-ups and underage people", "Responsibilities and administrative authorisations"] } },
  ],
  summary: null, error: null, createdAt: "2026-12-01T00:00:00.000Z", completedAt: "2026-12-01T00:01:00.000Z", ...more,
});

test("the topics' table gives the article to write its room and breaks no word; a failed analysis is said first", async ({ page }) => {
  await page.route("**/v1/admin/insights/topics", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: { items: [report({ id: "newest", status: "failed", topics: [], error: "timeout" }), report()] } }) : route.continue(),
  );
  // Two assistants, so the filter to choose one is there.
  await page.route("**/v1/admin/assistants", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const [first, ...others] = await response.json();
    await route.fulfill({ response, json: [first, { ...first, id: "ast_second", name: "Second assistant" }, ...others] });
  });
  await page.setViewportSize({ width: 1024, height: 768 });
  await signIn(page);
  await page.goto("/admin/#/insights");
  const card = page.locator("section.page:not(.pending) .card", { has: page.getByRole("heading", { name: "Topics", exact: true }) });
  const failed = card.getByText("The last analysis failed.");
  await expect(failed).toBeVisible();
  const top = async (locator) => (await locator.boundingBox()).y;
  expect(await top(failed)).toBeLessThan(await top(card.getByText(/ distinct questions · grouped /)));

  // The title and the button beside it share one middle.
  const middle = async (locator) => { const box = await locator.boundingBox(); return box.y + box.height / 2; };
  expect(Math.abs((await middle(card.getByRole("heading", { name: "Topics", exact: true }))) - (await middle(card.getByRole("button", { name: /^Analyze the last/ }))))).toBeLessThan(1.6);

  // Each word of the outline is on one line, with larger text too: a word broken in two has two boxes.
  const broken = () => card.locator("table li").evaluateAll((items) =>
    items.flatMap((li) => {
      const text = li.firstChild;
      return [...text.data.matchAll(/[\p{L}]+/gu)].filter((word) => {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        return range.getClientRects().length > 1;
      }).map((word) => word[0]);
    }),
  );
  expect(await broken()).toEqual([]);
  const width = (locator) => locator.evaluate((el) => el.getBoundingClientRect().width);
  expect((await width(card.locator("thead th").nth(3))) / (await width(card.locator("table")))).toBeGreaterThan(0.27);
  const larger = await page.addStyleTag({ content: "html{font-size:150%!important}" });
  expect(await broken()).toEqual([]);
  await larger.evaluate((style) => style.remove());

  // On a phone the filters behind «Filters» are one as wide as the other.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("section.page:not(.pending)").getByRole("button", { name: /^Filters/ }).click();
  const widths = await page.locator("section.page:not(.pending) .source-filters select").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().width)));
  expect(widths.length).toBeGreaterThan(0);
  for (const w of widths) expect(w).toBeGreaterThan(330);
});

// Insights' topics follow the period chosen: the analysis of that period, or the latest one with a line saying which period it covers.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

/** Runs a topic analysis of `days` through the API and waits for it to finish (no model here: grouped by shared words). */
async function analysis(request, days) {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  let res;
  // Another analysis may still be running: one at a time per account.
  await expect(async () => {
    res = await request.post("/v1/admin/insights/topics", { headers, data: { days } });
    expect(res.status(), await res.text()).toBe(202);
  }).toPass({ timeout: 30_000 });
  const { id } = await res.json();
  await expect(async () => {
    const r = await request.get(`/v1/admin/insights/topics/${id}`, { headers });
    expect((await r.json()).status).toBe("completed");
  }).toPass({ timeout: 30_000 });
}

test("the topics show the analysis of the period chosen, or say which period they cover", async ({ page }) => {
  await analysis(page.request, 30);
  await signIn(page);
  await openPage(page, "insights");
  const card = page.locator(".card", { has: page.getByRole("heading", { name: "Topics", exact: true }) });
  const other = card.getByText(/^This analysis covers \d+ days?, not the period chosen\.$/);
  // The analysis' dates and counts, as the line under the heading gives them.
  const range = card.getByText(/ distinct questions · grouped /);

  // 30 days: the 30-day analysis, nothing to say.
  await expect(card.getByRole("button", { name: "Analyze the last 30 days" })).toBeVisible();
  await expect(other).toHaveCount(0);
  const thirty = await range.innerText();

  // 90 days and no analysis of 90: the latest one, said to cover 30 days.
  await page.getByRole("button", { name: "90 days", exact: true }).click();
  await expect(card.getByRole("button", { name: "Analyze the last 90 days" })).toBeVisible();
  await expect(other).toHaveText("This analysis covers 30 days, not the period chosen.");

  // On a phone the line stays in view, inside the screen's width.
  await page.setViewportSize({ width: 390, height: 844 });
  await other.scrollIntoViewIfNeeded();
  await expect(other).toBeInViewport();
  const box = await other.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1366, height: 768 });

  // Analysing the period chosen replaces it with that period's analysis, and the line goes.
  await card.getByRole("button", { name: "Analyze the last 90 days" }).click();
  await expect(other).toHaveCount(0, { timeout: 30_000 });
  await expect(card.getByRole("button", { name: "Analyze the last 90 days" })).toBeEnabled({ timeout: 30_000 });
  await expect(range).not.toHaveText(thirty);

  // Back on 30 days: the 30-day analysis again, though the 90-day one is newer.
  await page.getByRole("button", { name: "30 days", exact: true }).click();
  await expect(card.getByRole("button", { name: "Analyze the last 30 days" })).toBeVisible();
  await expect(other).toHaveCount(0);
  await expect(range).toHaveText(thirty);
});

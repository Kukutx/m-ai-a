// Quality tests: a test set is opened by its id.
import { allowConsoleError, expect, signIn, test } from "./helpers.js";

test("a test set is opened by its id", async ({ page }) => {
  await signIn(page);
  allowConsoleError(page, /status of 404/);
  const asked = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await page.evaluate(() => (location.hash = "#/evals/prova#1"));
  const own = () => asked.filter((p) => p.startsWith("/v1/admin/evals/"));
  await expect.poll(() => own().length).toBeGreaterThanOrEqual(3);
  const path = `/v1/admin/evals/${encodeURIComponent("prova#1")}`;
  expect(own().filter((p) => p !== path && !p.startsWith(`${path}/`))).toEqual([]);
});

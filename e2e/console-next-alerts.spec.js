// The new console's Overview says, as the classic one does (e2e/alerts-state.spec.js), that nobody who answers requests
// has alerts on with the console closed (1.0.56), and opens the people. The server's answer is given.
import { clearSignInLimits, expect, expectAccessible, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

test("Needs attention has a line while nobody who answers requests has alerts on", async ({ page }) => {
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const response = await route.fetch();
    const o = await response.json();
    return route.fulfill({ response, json: { ...o, attention: { ...o.attention, nobodyAlerted: true } } });
  });
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  const line = page.locator('main li[data-kind="alerts"]');
  await expect(line).toContainText(/Nobody who answers requests has alerts on now|Ora nessuno di chi risponde alle richieste ha gli avvisi attivi/);
  await expectAccessible(page, { include: 'main li[data-kind="alerts"]' });
  // The people's page is still the classic console's: it opens there, in a new tab.
  await expect(line.getByRole("link")).toHaveAttribute("href", "/admin/#/team");
});

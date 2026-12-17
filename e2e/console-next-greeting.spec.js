// The new console's Overview on a wide screen: from 1600 px the greeting and the getting-started steps sit side by side,
// as tall as each other, instead of two screen-wide cards of short lines; below it, one above the other.
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function openFromMenu(page, id) {
  const drawer = await page.getByRole("button", { name: OPENER }).isVisible();
  if (drawer) await page.getByRole("button", { name: OPENER }).click();
  const link = page.getByRole("navigation", { name: PAGES }).locator(`a[href="/console/${id}"]`);
  await settled(page, async () => {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/console/${id}$`));
    if (drawer) await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
  await expect(page.locator("main [role=status][aria-label]")).toHaveCount(0);
}

/** The greeting's and the getting-started card's boxes. */
const boxes = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const r = el?.getBoundingClientRect();
      return r ? { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) } : null;
    };
    const greeting = document.querySelector("main [data-slot=card]:has(h2)");
    const steps = [...document.querySelectorAll("main [data-slot=card-title][role=heading]")].find((h) => /Getting started|Primi passi/.test(h.textContent))?.closest("[data-slot=card]");
    return { greeting: box(greeting), steps: box(steps) };
  });

for (const [width, height, side] of [
  [2576, 1354, true],
  [1920, 1080, true],
  [1366, 768, false],
]) {
  test(`${width} px: the greeting and the getting-started steps ${side ? "side by side" : "one above the other"}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await signIn(page);
    await openFromMenu(page, "overview");
    await expect(page.getByRole("heading", { name: /Getting started|Primi passi/ })).toBeVisible();
    const { greeting, steps } = await boxes(page);
    expect(greeting).not.toBeNull();
    expect(steps).not.toBeNull();
    if (side) {
      expect(steps.top, "level with the greeting").toBe(greeting.top);
      expect(steps.left, "beside the greeting").toBeGreaterThan(greeting.left + greeting.width);
      expect(Math.abs(steps.height - greeting.height), "as tall as the greeting").toBeLessThanOrEqual(1);
    } else {
      expect(steps.top, "under the greeting").toBeGreaterThanOrEqual(greeting.top + greeting.height);
      expect(steps.width).toBe(greeting.width);
    }
  });
}

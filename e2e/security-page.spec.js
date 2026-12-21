// Where to report a vulnerability: security.txt and the public page /security, with and without a security contact.
import AxeBuilder from "@axe-core/playwright";
import { expect, expectAccessible, seed, test } from "./helpers.js";

const vendor = (request, securityContact) =>
  request.patch("/v1/admin/settings/vendor", { headers: { authorization: `Bearer ${seed().adminKey}` }, data: { securityContact } });

/** WCAG 2.1 A and AA through the shared helper, and the WCAG 2.2 rules on top. */
async function accessible(page) {
  await expectAccessible(page);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag22a", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

test("without a security contact: security.txt is not found, the page says so, in Italian and English, light and dark", async ({ page, request }) => {
  expect((await request.get("/.well-known/security.txt")).status()).toBe(404);
  const moved = await request.get("/security.txt", { maxRedirects: 0 });
  expect(moved.status()).toBe(301);
  expect(moved.headers().location).toBe("/.well-known/security.txt");

  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const [lang, title, none] of [
      ["it", "Segnalare una vulnerabilità", "non ha ancora indicato un contatto"],
      ["en", "Report a vulnerability", "has not named a security contact yet"],
    ]) {
      await page.goto(`/security?lang=${lang}`);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(page.getByRole("main")).toContainText(none);
      await accessible(page);
    }
  }
});

test("with a security contact: security.txt names it and the page links it; the page reflows at 320 pixels", async ({ page, request }) => {
  expect((await vendor(request, "security@example.org")).status()).toBe(200);
  try {
    const txt = await request.get("/.well-known/security.txt");
    expect(txt.status()).toBe(200);
    expect(txt.headers()["content-type"]).toBe("text/plain; charset=utf-8");
    const body = await txt.text();
    expect(body).toMatch(/^Contact: mailto:security@example\.org\nExpires: \d{4}-\d{2}-\d{2}T00:00:00Z\nPreferred-Languages: [a-z]{2}(, [a-z]{2})?\n$/);

    await page.goto("/security");
    const contact = page.getByRole("link", { name: "security@example.org" });
    await expect(contact).toHaveAttribute("href", "mailto:security@example.org");
    await accessible(page);

    // Reflow (WCAG 1.4.10): nothing scrolls sideways at 320 CSS pixels; the language links still work from there.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/security?lang=en");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.getByRole("link", { name: "Italiano" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "it");
    await expect(page.getByRole("link", { name: "Italiano" })).toHaveAttribute("aria-current", "page");
    await expect(contact).toBeVisible();
  } finally {
    expect((await vendor(request, null)).status()).toBe(200);
  }
});

// Team (1.0.56): in the platform organization an operator's platform role is said, not offered as a menu the server would
// refuse; and single sign-on's redirect address, long as it may be, is read whole on a phone with larger text.
import { expect, openPage, signIn, test } from "./helpers.js";

const shown = (page) => page.locator("section.page:not(.pending)");
/** The platform organization's people, as GET /v1/admin/users lists them. */
const OPERATORS = [
  ["platform_owner", "Amministratore del fornitore"],
  ["operations", "Operazioni"],
  ["support", "Assistenza"],
  ["billing", "Fatturazione"],
  ["viewer", "Visualizzatore"],
];

test("an operator's platform role is read, not chosen; a customer's person keeps the menu", async ({ page }) => {
  await page.route(/\/v1\/admin\/users$/, async (route) => {
    const person = (id, more) => ({ id, email: `person-${id}@example.org`, name: `Person ${id}`, role: "viewer", disabled: false, sso: false, password: true, lastLoginAt: "2026-12-20T08:00:00Z", createdAt: "2026-12-01T08:00:00Z", secondFactors: [], widgetScope: null, ...more });
    await route.fulfill({ json: [...OPERATORS.map(([platformRole], i) => person(`00000000-0000-4000-8000-00000000000${i}`, { platformRole })), person("00000000-0000-4000-8000-000000000009", {})] });
  });
  await signIn(page, { lang: "it" });
  await openPage(page, "team");
  const rows = shown(page).locator("tr[data-user]");
  await expect(rows).toHaveCount(OPERATORS.length + 1);
  for (const [i, [, name]] of OPERATORS.entries()) {
    const cell = rows.nth(i).locator('td[data-label="Ruolo"]');
    await expect(cell).toHaveText(name);
    await expect(cell.locator("select")).toHaveCount(0);
  }
  await expect(rows.last().locator('td[data-label="Ruolo"] select')).toHaveValue("viewer");
});

test.describe("on a phone with larger text", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the redirect address is whole, inside its card, and its copy button beside it", async ({ page }) => {
    const address = "https://assistant.organization-with-a-long-name.example.org/v1/admin/auth/sso/callback";
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await page.route(/\/v1\/admin\/sso$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), redirectUri: address } });
    });
    await signIn(page, { lang: "it" });
    // The menu is behind its button on a phone: by the address.
    await page.evaluate(() => (location.hash = "#/team"));
    const value = shown(page).locator("code.mono", { hasText: address });
    await value.scrollIntoViewIfNeeded();
    const seen = await value.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const card = el.closest(".card").getBoundingClientRect();
      const copy = el.parentElement.querySelector("button").getBoundingClientRect();
      const lines = [...range.getClientRects()];
      return { cut: el.scrollWidth - el.clientWidth, inside: lines.every((r) => r.left >= card.left && r.right <= card.right), clear: lines.every((r) => r.right <= copy.left + 0.5 || r.bottom <= copy.top + 0.5 || r.top >= copy.bottom - 0.5), copy: copy.right <= card.right, overflow: getComputedStyle(el).textOverflow };
    });
    expect(seen).toEqual({ cut: 0, inside: true, clear: true, copy: true, overflow: "clip" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});

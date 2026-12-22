// Team (1.0.56): in the platform organization an operator's platform role is said, not offered as a menu the server would
// refuse, nor with a limit to some sites, which the server never applies to an operator; their account card says it too.
// Their account page says where their own sign-in is. A choice of sites not saved is not lost by closing its dialog.
// Single sign-on's example of an issuer address is read whole on a phone with larger text.
import { expect, openPage, signIn, test } from "./helpers.js";

const shown = (page) => page.locator("section.page:not(.pending)");
/** Someone in GET /v1/admin/users. */
const person = (id, more) => ({ id, email: `person-${id}@example.org`, name: `Person ${id}`, role: "viewer", disabled: false, sso: false, password: true, lastLoginAt: "2026-12-20T08:00:00Z", createdAt: "2026-12-01T08:00:00Z", secondFactors: [], widgetScope: null, ...more });
/** The platform organization's people, as GET /v1/admin/users lists them. */
const OPERATORS = [
  ["platform_owner", "Amministratore del fornitore"],
  ["operations", "Operazioni"],
  ["support", "Assistenza"],
  ["billing", "Fatturazione"],
  ["viewer", "Visualizzatore"],
];

test("an operator's platform role is read, not chosen, and has no sites; a customer's person keeps both", async ({ page }) => {
  await page.route(/\/v1\/admin\/users$/, async (route) => {
    // One of them with a limit stored before: it is not applied either.
    await route.fulfill({ json: [...OPERATORS.map(([platformRole], i) => person(`00000000-0000-4000-8000-00000000000${i}`, { platformRole, ...(i ? {} : { widgetScope: ["00000000-0000-4000-8000-0000000000a1"] }) })), person("00000000-0000-4000-8000-000000000009", {})] });
  });
  // More than one site: with one only, nobody is offered a limit.
  await page.route(/\/v1\/admin\/widgets$/, async (route) => {
    const res = await route.fetch();
    const [first, ...more] = await res.json();
    await route.fulfill({ response: res, json: [first, { ...first, id: "00000000-0000-4000-8000-0000000000a1", name: "Second site" }, ...more] });
  });
  await signIn(page, { lang: "it" });
  await openPage(page, "team");
  const rows = shown(page).locator("tr[data-user]");
  await expect(rows).toHaveCount(OPERATORS.length + 1);
  for (const [i, [, name]] of OPERATORS.entries()) {
    const cell = rows.nth(i).locator('td[data-label="Ruolo"]');
    await expect(cell).toHaveText(name);
    await expect(cell.locator("select, button")).toHaveCount(0);
  }
  await expect(rows.last().locator('td[data-label="Ruolo"] select')).toHaveValue("viewer");
  await expect(rows.last().locator('td[data-label="Ruolo"] button')).toHaveText("Tutti i siti");
});

test("an operator's account card says their platform role alone", async ({ page }) => {
  let organization;
  await page.route(/\/v1\/admin\/me$/, async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    organization = me.tenantName;
    await route.fulfill({ response: res, json: { ...me, type: "operator", name: "Olga Neri", email: "olga@example.org", role: "viewer", platformRole: "platform_owner", tenantNameFromSetup: false } });
  });
  await signIn(page, { lang: "it" });
  const card = page.locator(".account>summary");
  await expect(card.locator(".role")).toHaveText("Amministratore del fornitore");
  expect(organization).toBeTruthy();
  await expect(card).not.toContainText(organization);
  await expect(card).not.toHaveAttribute("title", new RegExp(organization));
  // Their own sign-in is not here, and they did not come with an admin key.
  await page.evaluate(() => (location.hash = "#/account"));
  await expect(shown(page).locator(".card .notice")).toHaveText("Lavori qui per conto del fornitore: la tua password e la verifica in due passaggi si gestiscono nella console del fornitore.");
});

test("an admin key's account page says it has no account of its own", async ({ page }) => {
  await signIn(page, { lang: "it" });
  await page.evaluate(() => (location.hash = "#/account"));
  await expect(shown(page).locator(".card .notice")).toHaveText("Hai effettuato l'accesso con una chiave di amministrazione: non ha un account proprio.");
});

test("closing a person's sites with a choice not saved asks first", async ({ page }) => {
  await page.route(/\/v1\/admin\/users$/, (route) => route.fulfill({ json: [person("00000000-0000-4000-8000-000000000009", {})] }));
  await page.route(/\/v1\/admin\/widgets$/, async (route) => {
    const res = await route.fetch();
    const [first, ...more] = await res.json();
    await route.fulfill({ response: res, json: [first, { ...first, id: "00000000-0000-4000-8000-0000000000a1", name: "Second site" }, ...more] });
  });
  await signIn(page);
  await openPage(page, "team");
  await shown(page).getByRole("button", { name: "All sites" }).click();
  const dialog = page.getByRole("dialog", { name: /^Sites of / });
  // Nothing chosen: it just closes.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await shown(page).getByRole("button", { name: "All sites" }).click();
  await dialog.getByRole("radio", { name: "Only these sites" }).check();
  await dialog.getByRole("checkbox", { name: "Second site" }).check();
  await expect(dialog.locator(".form-actions .save-status")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const ask = page.getByRole("dialog").filter({ hasNot: page.locator(".tm-scope-form") });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByRole("checkbox", { name: "Second site" })).toBeChecked();
  // Saved: it closes without asking.
  await page.route("**/v1/admin/users/*", (route) => (route.request().method() === "PATCH" ? route.fulfill({ json: {} }) : route.fallback()));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test.describe("on a phone with larger text", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test("the example of an issuer address is read whole under its box, the part to replace too", async ({ page }) => {
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await signIn(page, { lang: "it" });
    // The menu is behind its button on a phone: by the address.
    await page.evaluate(() => (location.hash = "#/team"));
    const issuer = shown(page).getByLabel("URL dell'emittente", { exact: true });
    await expect(issuer).not.toHaveAttribute("placeholder", /.+/);
    const example = shown(page).getByText("https://login.microsoftonline.com/<tenant-id>/v2.0");
    await example.scrollIntoViewIfNeeded();
    const seen = await example.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const card = el.closest(".card").getBoundingClientRect();
      return { cut: el.scrollWidth - el.clientWidth, inside: [...range.getClientRects()].every((r) => r.left >= card.left && r.right <= card.right) };
    });
    expect(seen).toEqual({ cut: 0, inside: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});

// The single sign-on switch for a provider that never says whether an e-mail address is verified, in Team and sign-in:
// its words in each language, its hint, the saved value, what Save sends, and who may change it.
import { expect, expectAccessible, openPage, signIn, signInAs, test, withTestDatabase } from "./helpers.js";

const LABEL = {
  en: "The provider never marks e-mail addresses as verified",
  it: "Il provider non indica mai se gli indirizzi e-mail sono verificati",
  zh: "身份提供方从不标明邮箱地址是否已验证",
};
const HINT = "Tick only if so: invitations are then linked by the address alone.";

const ssoForm = (page) => page.locator("section.page:not(.pending) form", { has: page.locator('input[name="issuer"]') });
const flag = (page, lang = "en") => ssoForm(page).getByRole("checkbox", { name: LABEL[lang] });
const saveSettings = (on) =>
  withTestDatabase((sql) => sql`
    INSERT INTO sso_configs (tenant_id, enabled, issuer, client_id, allowed_domains, omits_email_verified_issuer)
    SELECT id, true, 'https://login.example.com', 'console', '{example.com}', ${on ? "https://login.example.com" : null} FROM tenants`);

test.afterEach(() => withTestDatabase((sql) => sql`DELETE FROM sso_configs`));

test("an owner sees the switch off, with its hint, and Save sends what is ticked", async ({ page }) => {
  await saveSettings(false);
  // The server would ask the provider for its metadata: its answer is stood in for (test/sso.test.ts saves for real).
  const sent = [];
  await page.route("**/v1/admin/sso", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await signIn(page);
  await openPage(page, "team");
  await expect(flag(page)).not.toBeChecked();
  await expect(flag(page)).toBeEnabled();
  await expect(flag(page)).toHaveAccessibleDescription(HINT);
  // «?» opens how it works.
  const more = ssoForm(page).locator(".fm-check", { hasText: LABEL.en }).getByRole("button", { name: "Read more" });
  await more.click();
  await expect(ssoForm(page).getByText(/Some never say it: tick this for them/)).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expectAccessible(page);
  // In line with the tick box under it.
  const left = async (box) => (await box.boundingBox()).x;
  expect(await left(flag(page))).toBe(await left(ssoForm(page).getByRole("checkbox", { name: "Single sign-on enabled" })));

  await flag(page).check();
  await ssoForm(page).getByRole("button", { name: "Save" }).click();
  await expect(ssoForm(page).getByText(/^Saved\./)).toBeVisible();
  await flag(page).uncheck();
  await ssoForm(page).getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(2);
  const rest = { enabled: true, issuer: "https://login.example.com", clientId: "console", allowedDomains: ["example.com"], autoProvisionRole: null };
  expect(sent).toEqual([{ ...rest, providerOmitsEmailVerified: true }, { ...rest, providerOmitsEmailVerified: false }]);
});

test("the switch shows the saved value, in Italian and Chinese, and only an owner may change it", async ({ browser }) => {
  await saveSettings(true);
  for (const lang of ["it", "zh"]) {
    const page = await browser.newPage();
    await signIn(page, { lang });
    await openPage(page, "team");
    await expect(flag(page, lang)).toBeChecked();
    await page.close();
  }
  const page = await browser.newPage();
  await signInAs(page, "admin");
  await openPage(page, "team");
  await expect(flag(page)).toBeChecked();
  await expect(flag(page)).toBeDisabled();
  await page.close();
});

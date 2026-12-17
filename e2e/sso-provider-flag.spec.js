// The single sign-on switch for a provider that never says whether an e-mail address is verified
// (views/ssoProviderFlag.js), put in the single sign-on form where ssoCard puts it: its words in each language, the
// saved value, its hint, and the value it adds to what the form saves.
import { expect, expectAccessible, openPage, signIn, test, withTestDatabase } from "./helpers.js";

const LABEL = {
  en: "The provider never marks e-mail addresses as verified",
  it: "Il provider non indica mai se gli indirizzi e-mail sono verificati",
  zh: "身份提供方从不标明邮箱地址是否已验证",
};
const HINT = "Tick only if so: invitations are then linked by the address alone.";

const ssoForm = (page) => page.locator("section.page:not(.pending) form", { has: page.locator('input[name="issuer"]') });

/** Opens Team and sign-in and puts the switch after «Create accounts on first sign-in», with the saved settings. */
async function openWithSwitch(page) {
  await openPage(page, "team");
  await expect(ssoForm(page)).toBeVisible();
  await page.evaluate(async () => {
    const [{ providerFlagField }, { api }] = await Promise.all([import("/admin/views/ssoProviderFlag.js"), import("/admin/lib/ui.js")]);
    const form = document.querySelector('section.page:not(.pending) form:has(input[name="issuer"])');
    form.querySelector('select[name="autoProvisionRole"]').closest("label").after(providerFlagField(await api("GET", "/sso")));
  });
}

/** What the form's save sends with the switch as it is: the body ssoCard builds, through withProviderFlag. */
const saved = (page, selector = 'section.page:not(.pending) form:has(input[name="issuer"])') =>
  page.evaluate(async (sel) => {
    const { withProviderFlag } = await import("/admin/views/ssoProviderFlag.js");
    const form = sel ? document.querySelector(sel) : document.createElement("form");
    return withProviderFlag({ enabled: true, issuer: "https://login.example.com", clientId: "console" }, form);
  }, selector);

test("an owner sees the switch off, with its hint, and saving sends what is ticked", async ({ page }) => {
  await signIn(page);
  await openWithSwitch(page);
  const box = ssoForm(page).getByRole("checkbox", { name: LABEL.en });
  await expect(box).not.toBeChecked();
  await expect(box).toBeEnabled();
  await expect(box).toHaveAccessibleDescription(HINT);
  // «?» opens how it works.
  const more = ssoForm(page).locator(".help-block", { has: page.locator("#sso-email-verified-hint") }).getByRole("button", { name: "Read more" });
  await more.click();
  await expect(ssoForm(page).getByText(/Some never say it: tick this for them/)).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "true");

  expect(await saved(page)).toEqual({ enabled: true, issuer: "https://login.example.com", clientId: "console", providerOmitsEmailVerified: false });
  await box.check();
  expect((await saved(page)).providerOmitsEmailVerified).toBe(true);
  // A form without the switch sends nothing for it: the saved value stays.
  expect(await saved(page, null)).toEqual({ enabled: true, issuer: "https://login.example.com", clientId: "console" });
  await expectAccessible(page);
});

test("the switch shows the saved value, in Italian and Chinese", async ({ browser }) => {
  await withTestDatabase((sql) => sql`
    INSERT INTO sso_configs (tenant_id, enabled, issuer, client_id, allowed_domains, provider_omits_email_verified)
    SELECT id, true, 'https://login.example.com', 'console', '{example.com}', true FROM tenants`);
  try {
    for (const lang of ["it", "zh"]) {
      const page = await browser.newPage();
      await signIn(page, { lang });
      await openWithSwitch(page);
      await expect(ssoForm(page).getByRole("checkbox", { name: LABEL[lang] })).toBeChecked();
      expect((await saved(page)).providerOmitsEmailVerified).toBe(true);
      await page.close();
    }
  } finally {
    await withTestDatabase((sql) => sql`DELETE FROM sso_configs`);
  }
});

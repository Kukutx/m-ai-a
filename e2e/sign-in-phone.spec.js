// The classic console's sign-in on a phone (1.0.59): the steps that show an e-mail address or an organization's name with no
// space in it break it where it does not fit, at 390 and 320 px and with the text at 125 % and 200 %: the page never gets
// wider than the screen, nothing leaves its card, and a field keeps room for what is typed.
import { allowConsoleError, expect, test } from "./helpers.js";

const EMAIL = "office.for.relations.with.the.public.and.communication@long-name-of-an-example-organisation.example.org";
const ORG = "Example_Consortium_of_the_Associated_Municipalities_of_the_Upper_Valley";
const SIZES = [[390, 100], [390, 125], [390, 200], [320, 100], [320, 200]];

/** At every size: nothing wider than the screen, and the address or the name inside the card, whole. */
async function fits(page, words, where = ".login-sub") {
  for (const word of words) await expect(page.locator(where).first()).toContainText(word);
  const wrong = [];
  for (const [width, text] of SIZES) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}%`), text);
    const seen = await page.evaluate(() => {
      const card = document.querySelector(".login-card").getBoundingClientRect();
      const out = [...document.querySelectorAll(".login-card *")].filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > card.right + 1).map((el) => `${el.tagName}.${el.className}`);
      // A field keeps room for what is typed in it, beside its icon and «Show».
      for (const el of document.querySelectorAll(".login-card input:not([type=radio],[type=checkbox])")) {
        if (!el.getClientRects().length) continue;
        const s = getComputedStyle(el);
        const room = el.getBoundingClientRect().width - Number.parseFloat(s.paddingLeft) - Number.parseFloat(s.paddingRight);
        if (room < 5 * Number.parseFloat(s.fontSize)) out.push(`${el.name}: ${Math.round(room)} px to type in`);
      }
      return { wider: document.documentElement.scrollWidth - document.documentElement.clientWidth, out };
    });
    if (seen.wider || seen.out.length) wrong.push({ at: `${width} px, text at ${text} %`, ...seen });
  }
  await page.evaluate(() => (document.documentElement.style.fontSize = ""));
  expect(wrong).toEqual([]);
}

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "it")));

test("«Check your e-mail» with a long address", async ({ page }) => {
  // The server of these tests sends no mail and may have no password yet: only its two answers are written here.
  await page.route("**/auth/methods", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, keyFirst: false, password: { ...body.password, forgotPassword: true } } });
  });
  await page.route("**/auth/forgot-password", (route) => route.fulfill({ status: 202, json: { ok: true } }));
  await page.goto("/admin/");
  await page.getByRole("button", { name: "Password dimenticata?" }).click();
  await page.locator(".login input[name=email]").fill(EMAIL);
  await page.getByRole("button", { name: "Invia il link" }).click();
  await expect(page.getByRole("heading", { name: "Controlla la tua e-mail" })).toBeVisible();
  await fits(page, [EMAIL]);
});

for (const [purpose, heading, words] of [
  ["invite", "Attiva il tuo account", [ORG]],
  ["reset", "Scegli una nuova password", [EMAIL, ORG]],
])
  test(`the page of a set-password link (${purpose}) with a long address and a long name`, async ({ page }) => {
    await page.route("**/auth/password-link/check", (route) => route.fulfill({ json: { purpose, email: EMAIL, organisation: ORG, sharedInstallation: true } }));
    await page.goto("/admin/#/set-password?token=e2e");
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await fits(page, words);
  });

test("choosing the organization, with long names", async ({ page }) => {
  await page.route("**/auth/methods", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), keyFirst: false } });
  });
  const organizations = [{ id: "ten_1", name: ORG }, { id: "ten_2", name: "Example Town" }];
  await page.route("**/auth/password", (route) => route.fulfill({ status: 409, json: { error: { code: "conflict", message: "choose", details: { reason: "tenant_required", organizations } } } }));
  allowConsoleError(page, /status of 409/);
  await page.goto("/admin/");
  await page.locator(".login input[name=email]").fill(EMAIL);
  await page.locator(".login input[name=password]").fill("example words to try");
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Example Town" })).toBeVisible();
  await fits(page, [ORG], ".login .org-choice");
});

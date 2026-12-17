// The organization's sign-in policy in a real browser (1.0.54): an Owner chooses Strict on Team and sign-in, every
// Owner is told by e-mail, and a person without two-step verification is offered the set-up at sign-in, may postpone
// it, and is not locked out. The policy goes back to the server's rules afterwards, for the specs that follow.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clearSignInLimits, expect, expectAccessible, openPage, seed, signIn, signInAs, test, title, withTestDatabase } from "./helpers.js";

const PW = "a quiet bookshelf in the corner";
const unique = (who) => `${who}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
const mailsTo = (address) =>
  readFileSync(join(import.meta.dirname, ".mail.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((m) => m.to.includes(address.toLowerCase()));

test.beforeEach(() => clearSignInLimits());
test.afterAll(async ({ request }) => {
  // Back to owners and admins (which clears the others' dates), then to no policy at all.
  await admin(request, "PUT", "/settings/sign-in-policy", { preset: "standard" });
  await withTestDatabase((sql) => sql`UPDATE tenants SET sign_in_policy = NULL`);
});

test("an Owner chooses Strict; a person without two-step verification sets it up at sign-in, or postpones it", async ({ page, request, baseURL }) => {
  // An Owner to be told, and an editor with a password and no second factor.
  const owner = unique("owner");
  expect((await admin(request, "POST", "/users", { email: owner, name: "Olga Example", role: "owner" })).status()).toBe(201);
  const editor = unique("editor");
  const created = await admin(request, "POST", "/users", { email: editor, name: "Edo Example", role: "editor" });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const link = await (await admin(request, "POST", `/users/${id}/password-link`, { purpose: "invite", send: false })).json();
  const token = new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token");
  expect((await request.post("/auth/password-link", { headers: { origin: baseURL }, data: { token, password: PW } })).status()).toBe(200);

  await signIn(page);
  await openPage(page, "team");
  const card = page.locator("#sign-in-policy");
  await expect(card.getByRole("heading", { name: "Sign-in policy" })).toBeVisible();
  await expect(card.getByText("No policy chosen yet: the server's rules apply.")).toBeVisible();
  await expect(card.getByRole("radio", { name: /Standard/ })).toBeChecked();
  await expectAccessible(page, { include: "#sign-in-policy" });

  // Custom shows its fields, each within the server's limits.
  await card.getByRole("radio", { name: /Custom/ }).check();
  await expect(card.locator('input[name="sessionHours"]')).toHaveAttribute("max", "12");
  await card.getByRole("radio", { name: /Strict/ }).check();
  await expect(card.locator('input[name="sessionHours"]')).toBeHidden();
  await expect(card.getByText(/(person|people) (has|have) no two-step verification yet/)).toBeVisible();

  await card.getByRole("button", { name: "Save" }).click();
  // Stricter rules: asked once more.
  await page.getByRole("dialog").getByRole("button", { name: "Apply" }).click();
  await expect(page.locator("#sign-in-policy").getByRole("radio", { name: /Strict/ })).toBeChecked();
  await expect(page.locator("#sign-in-policy").getByText("No policy chosen yet: the server's rules apply.")).toHaveCount(0);
  await expect.poll(() => mailsTo(owner).map((m) => m.subject)).toContainEqual(expect.stringMatching(/^Sign-in policy changed: /));

  // The editor signs in with the password: asked for two-step verification, with Later until the date the policy gives.
  const other = await page.context().browser().newContext();
  const p = await other.newPage();
  await p.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "en"));
  await p.goto("/admin/");
  await p.locator(".login input[type=email]").first().fill(editor);
  await p.locator('.login input[autocomplete="current-password"]').fill(PW);
  await p.locator(".login form").first().locator('button[type="submit"]').click();
  await expect(p.getByText("Your organization asks for two-step verification when you sign in with a password.")).toBeVisible();
  const later = p.getByRole("button", { name: /^Later/ });
  await expect(later).toBeVisible();
  await later.click();
  await expect(title(p)).toBeVisible();

  // Past the date: the set-up cannot be postponed, and it is still offered.
  await withTestDatabase((sql) => sql`UPDATE console_users SET second_factor_due_at = now() - interval '1 minute' WHERE id = ${id}`);
  await p.evaluate(() => sessionStorage.clear());
  await p.goto("/admin/");
  await p.locator(".login input[type=email]").first().fill(editor);
  await p.locator('.login input[autocomplete="current-password"]').fill(PW);
  await p.locator(".login form").first().locator('button[type="submit"]').click();
  await expect(p.getByRole("button", { name: "Authenticator app" })).toBeVisible();
  await expect(p.getByRole("button", { name: /^Later/ })).toHaveCount(0);
  await other.close();
});

test("someone who is not an Owner reads the policy and cannot change it", async ({ page }) => {
  await signInAs(page, "admin");
  await openPage(page, "team");
  const card = page.locator("#sign-in-policy");
  await expect(card.getByText("Only an Owner can change the sign-in policy.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Save" })).toHaveCount(0);
});

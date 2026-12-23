// The console asks before leaving a form only when something in it changed (1.0.52). Opening a page and leaving it asks
// nothing, also when the browser sends input and change events that change no value (a password manager's autofill of
// nothing new, a redraw); a value typed and put back asks nothing either; a real edit still asks. A form saved in a
// dialog asks nothing once the dialog closed. A service's secret is no sign-in: password managers are told not to fill
// the person's login there.
import { expect, fromSources, menuViews, openPage, seed, signIn, test } from "./helpers.js";

const shown = (page) => page.locator("section.page:not(.pending)");
/** The question before leaving: with Save when one form has the changes and can be saved from here (1.0.55), else without. */
const asked = (page) => page.locator("dialog[open]").filter({ has: page.getByRole("button", { name: "Leave without saving" }) });
/** Fields a password manager fills: text boxes, password boxes and text areas. */
const TYPED = "input:not([type]), input[type=text], input[type=email], input[type=password], input[type=url], input[type=search], input[type=tel], input[type=number], textarea";

/** Sends input and change from every typed field of the forms under `root`, values unchanged: what an autofill of nothing new sends. */
const touchAll = (root) =>
  root.locator("form").evaluateAll((forms, typed) => {
    let n = 0;
    for (const f of forms)
      for (const el of f.querySelectorAll(typed)) {
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        n++;
      }
    return n;
  }, TYPED);

/** The password boxes under `root` that a password manager could fill with the sign-in: none may be left. */
const fillable = (root) =>
  root.locator("input[type=password]").evaluateAll((els) => els.filter((el) => el.getAttribute("autocomplete") !== "new-password").map((el) => el.name));

test("every page of the menu is left without a question when nothing was changed, also after events that change no value", async ({ page }) => {
  await signIn(page);
  const views = await menuViews(page);
  expect(views).toContain("team");
  let touched = 0;
  for (const view of [...views, views[0]]) {
    // The menu leaves the page before: it asked nothing, or the new page would not be drawn.
    await openPage(page, view);
    await expect(asked(page)).toHaveCount(0);
    touched += await touchAll(shown(page));
    expect(await fillable(shown(page)), view).toEqual([]);
  }
  // The pages did have fields to send events from.
  expect(touched).toBeGreaterThan(10);
});

test("Users and access: the single sign-on secret is no sign-in field; typed and put back asks nothing, a real edit asks", async ({ page }) => {
  await signIn(page);
  await openPage(page, "team");
  const sso = shown(page).locator("form", { has: page.locator('input[name="clientSecret"]') });
  const secret = sso.locator('input[name="clientSecret"]');
  const clientId = sso.locator('input[name="clientId"]');
  await expect(secret).toHaveAttribute("type", "password");
  await expect(secret).toHaveAttribute("autocomplete", "new-password");
  await expect(secret).toHaveAttribute("data-1p-ignore", "");
  await expect(secret).toHaveAttribute("data-lpignore", "true");
  // The text box before the secret is where a password manager puts the user name.
  await expect(clientId).toHaveAttribute("autocomplete", "off");
  await expect(clientId).toHaveAttribute("data-lpignore", "true");

  // Typed and put back: the form is as it was drawn.
  const was = await clientId.inputValue();
  await clientId.pressSequentially("x");
  await clientId.press("Backspace");
  await expect(clientId).toHaveValue(was);
  await openPage(page, "overview");
  await expect(asked(page)).toHaveCount(0);

  // A real edit asks; staying keeps it, leaving drops it.
  await openPage(page, "team");
  await clientId.fill(`${was}x`);
  await page.locator('.nav [data-view="overview"]').click();
  await expect(asked(page)).toBeVisible();
  await asked(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(page).toHaveURL(/#\/team$/);
  await expect(clientId).toHaveValue(`${was}x`);
  await page.locator('.nav [data-view="overview"]').click();
  await asked(page).getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/#\/overview$/);
});

test("a logo chosen asks before leaving, though its file field is emptied once read", async ({ page }) => {
  await signIn(page);
  await openPage(page, "settings");
  // The Console look's form (the frame's card has image buttons too).
  const form = shown(page).locator('form:has(input[name="brand.name"])');
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  await form.locator("input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await expect(form.getByRole("button", { name: "Remove logo" })).toBeVisible();
  await page.locator('.nav [data-view="overview"]').click();
  await expect(asked(page)).toBeVisible();
  await asked(page).getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/#\/overview$/);
});

test("Users and access: after a new single sign-on secret is saved, its empty box typed in and put back asks nothing", async ({ page }) => {
  // The save itself is not the point here (it would check the issuer): the server's answer is stood in for.
  await page.route("**/v1/admin/sso", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 200, contentType: "application/json", body: "{}" }) : route.fallback()));
  await signIn(page);
  await openPage(page, "team");
  const sso = shown(page).locator("form", { has: page.locator('input[name="clientSecret"]') });
  await sso.locator('input[name="issuer"]').fill("https://login.example.com/v2.0");
  await sso.locator('input[name="clientId"]').fill("client-e2e");
  const secret = sso.locator('input[name="clientSecret"]');
  await secret.fill("secret-e2e");
  await sso.getByRole("button", { name: "Save" }).click();
  await expect(sso.getByText(/^Saved\./)).toBeVisible();
  await expect(secret).toHaveValue("");
  await secret.pressSequentially("x");
  await secret.press("Backspace");
  await openPage(page, "overview");
  await expect(asked(page)).toHaveCount(0);
});

test("a form in a dialog (a model to connect) closes without a question when nothing changed; its API key is no sign-in field", async ({ page }) => {
  await signIn(page);
  await openPage(page, "models");
  await shown(page).getByRole("button", { name: "Connect a model" }).click();
  const dialog = page.getByRole("dialog", { name: "Connect a model" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[name="apiKey"]')).toHaveAttribute("autocomplete", "new-password");
  expect(await fillable(dialog)).toEqual([]);
  expect(await touchAll(dialog)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(asked(page)).toHaveCount(0);

  // A real edit asks before the dialog closes.
  await shown(page).getByRole("button", { name: "Connect a model" }).click();
  await dialog.getByText("Advanced settings", { exact: true }).click();
  await dialog.locator('input[name="name"]').fill("Changed");
  await page.keyboard.press("Escape");
  await expect(asked(page)).toBeVisible();
  await asked(page).getByRole("button", { name: "Leave without saving" }).click();
  await expect(dialog).toHaveCount(0);
});

test("a form in a dialog saved, then another page at once: nothing asks, though the closed dialog is still in the page", async ({ page }) => {
  await fromSources(page);
  // The dialog leaves the page at its close event, which the browser fires a moment after it closes. Here that event is
  // held until the test lets it go, so the next page is opened in that moment.
  await page.addInitScript(() => {
    const held = [];
    window.addEventListener(
      "close",
      (e) => {
        if (!(e.target instanceof HTMLDialogElement) || e.late) return;
        e.stopImmediatePropagation();
        held.push(e.target);
      },
      true,
    );
    window.__letClose = () => held.splice(0).forEach((d) => d.dispatchEvent(Object.assign(new Event("close"), { late: true })));
  });
  const unsaved = () => page.evaluate(() => import("/admin/lib/ui.js").then((ui) => ui.hasUnsaved()));
  await signIn(page);
  await openPage(page, "knowledge");
  await shown(page).getByRole("button", { name: "Add knowledge" }).click();
  const dialog = page.locator("dialog[open]");
  // A feed: nothing opens by itself after it is added, as the upload of files does.
  const name = `Saved, then left ${Date.now()}`;
  await dialog.getByLabel("Type").selectOption("suggestions");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("textbox", { name: "URL", exact: true }).fill("https://feed.example.invalid/most-searched");
  expect(await unsaved()).toBe(true);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();

  // Saved: the dialog closed, and it is still in the page with the form as typed.
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator("dialog:not([open])")).toHaveCount(1);
  expect(await unsaved()).toBe(false);
  await openPage(page, "overview");
  await expect(asked(page)).toHaveCount(0);
  await page.evaluate(() => window.__letClose());
  await expect(page.locator("dialog")).toHaveCount(0);
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  for (const s of (await (await page.request.get("/v1/admin/sources", { headers })).json()).filter((x) => x.name === name)) await page.request.delete(`/v1/admin/sources/${s.id}`, { headers });
});

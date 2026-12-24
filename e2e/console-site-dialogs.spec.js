// The Sites page's dialogs (1.0.55): the title says what the dialog does, the line under it names the site, so a long
// site name no longer runs the title to three lines or more on a phone (lib/ui.js, modal's subtitle).
import { expect, openPage, seed, signIn, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("Embed, Edit and Pause name the site under their title, on a phone too", async ({ page }) => {
  const t = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // At most 100 characters, as the API allows.
  const name = `Portale dei servizi online ${t}: uffici, orari e notizie per cittadini e imprese`;
  const [assistant] = await (await page.request.get("/v1/admin/assistants", { headers: auth() })).json();
  const res = await page.request.post("/v1/admin/widgets", { headers: auth(), data: { name, assistantId: assistant.id, allowedOrigins: ["https://www.example.com"] } });
  expect(res.ok(), await res.text()).toBe(true);
  const { widget } = await res.json();
  try {
    await signIn(page);
    await openPage(page, "widgets");
    const row = page.locator("section.page:not(.pending) tr", { hasText: `Portale dei servizi online ${t}` });
    await expect(row).toBeVisible();
    for (const [button, title] of [
      ["Embed", "Embed"],
      ["Edit", "Edit widget"],
      ["Pause", "Pause the widget"],
    ]) {
      await row.getByRole("button", { name: button, exact: true }).click();
      const dlg = page.getByRole("dialog", { name: `${title}: ${name}` });
      await expect(dlg).toBeVisible();
      await expect(dlg.locator(".top h2")).toHaveText(title);
      await expect(dlg.locator(".top .dlg-sub")).toHaveText(name);
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    }
    // On a phone the title stays on one line, the name under it at most two.
    await page.setViewportSize({ width: 390, height: 844 });
    await openRow(row);
    await row.getByRole("button", { name: "Edit", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: `Edit widget: ${name}` });
    await expect(dlg).toBeVisible();
    const lines = (sel) => dlg.locator(sel).evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
    expect(await lines(".top h2")).toBe(1);
    expect(await lines(".top .dlg-sub")).toBeLessThanOrEqual(2);
    await page.keyboard.press("Escape");
  } finally {
    await page.request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
});

// The readiness check sends a person to where an item is fixed (1.0.55): the text names the widget editor's category by
// the editor's own label, and «Open Widgets» opens the editor on that category, with the field in view.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });

/** A widget of the first assistant, with a site allowed and no privacy notice; deleted by the returned function. */
async function widgetWithoutPrivacy(request, name) {
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const res = await request.post("/v1/admin/widgets", { headers: auth(), data: { name, assistantId: assistant.id, defaultLocale: "en", allowedOrigins: ["https://www.example.com"] } });
  expect(res.ok(), await res.text()).toBe(true);
  // The API answers with the widget and its embed code.
  const { widget } = await res.json();
  return { widget, assistant, done: () => request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() }) };
}

test("the privacy notice item names «Texts for visitors» and opens the widget editor there", async ({ page }) => {
  const name = `Places e2e ${Date.now().toString(36)}`;
  const { widget, done } = await widgetWithoutPrivacy(page.request, name);
  try {
    await signIn(page);
    await page.goto(`/admin/#/widgets?readiness=${widget.id}`);
    const panel = page.locator("dialog[open] section.readiness");
    const item = panel.locator('[data-check="privacy_notice"]');
    await expect(item).toContainText("The chat links no privacy notice. Enter its address in the widget, under “Texts for visitors”.");
    await item.getByRole("link", { name: "Open Widgets" }).click();
    const editor = page.locator("dialog[open]");
    await expect(editor.locator("h2")).toContainText(`Edit ${name}`);
    await expect(editor.getByRole("tablist", { name: "Settings categories" }).getByRole("tab", { name: /^Texts for visitors/ })).toHaveAttribute("aria-selected", "true");
    await expect(editor.getByRole("textbox", { name: /^Privacy notice/ }).first()).toBeVisible();
  } finally {
    await done();
  }
});

test("after an assistant's save, the readiness dialog says which widget is not ready, and why it is shown", async ({ page }) => {
  const name = `Places assistant e2e ${Date.now().toString(36)}`;
  const assistant = await (await page.request.post("/v1/admin/assistants", { headers: auth(), data: { name } })).json();
  const res = await page.request.post("/v1/admin/widgets", { headers: auth(), data: { name: `${name} widget`, assistantId: assistant.id, defaultLocale: "en", allowedOrigins: ["https://www.example.com"] } });
  expect(res.ok(), await res.text()).toBe(true);
  const { widget } = await res.json();
  try {
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("main tr", { hasText: name }).getByRole("button", { name: "Edit" }).click();
    const checked = page.waitForResponse((r) => r.url().includes(`/v1/admin/readiness?assistantId=${assistant.id}`));
    await page.locator("dialog[open]").getByRole("button", { name: "Save" }).click();
    await checked;
    const shown = page.getByRole("dialog", { name: `Readiness of ${name} widget` });
    await expect(shown.locator("p").first()).toHaveText(`Saved. The widget “${name} widget”, which uses this assistant, is not ready for visitors yet. Complete these items; you can come back to this list from Widgets → Embed.`);
  } finally {
    await page.request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
    await page.request.delete(`/v1/admin/assistants/${assistant.id}`, { headers: auth() });
  }
});

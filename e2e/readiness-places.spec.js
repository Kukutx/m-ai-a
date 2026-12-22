// The readiness check sends a person to where an item is fixed (1.0.55): the text names the widget editor's category by
// the editor's own label, and «Open Widgets» opens the editor on that category, with the field in view and focused.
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
    await expect(editor.locator(".top h2")).toHaveText("Edit widget");
    await expect(editor.locator(".top .dlg-sub")).toHaveText(name);
    await expect(editor.getByRole("tablist", { name: "Settings categories" }).getByRole("tab", { name: /^Texts for visitors/ })).toHaveAttribute("aria-selected", "true");
    // The field itself in view, with the focus: not only its category.
    const privacy = editor.getByRole("textbox", { name: /^Privacy notice/ }).first();
    await expect(privacy).toBeFocused();
    await expect(privacy).toBeInViewport();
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
    // A change to save: with none, Save says «No changes» and sends nothing (lib/saving.js).
    await page.locator("dialog[open]").getByRole("textbox", { name: "Name", exact: true }).fill(`${name} v2`);
    await page.locator("dialog[open]").getByRole("button", { name: "Save" }).click();
    await checked;
    const shown = page.getByRole("dialog", { name: `Readiness check: ${name} widget` });
    await expect(shown.locator("p.muted").first()).toHaveText(`Saved. The widget “${name} widget”, which uses this assistant, is not ready for visitors yet. Complete these items; you can come back to this list from Widgets → Embed.`);
  } finally {
    await page.request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
    await page.request.delete(`/v1/admin/assistants/${assistant.id}`, { headers: auth() });
  }
});

test("confirming an item as intended asks what is confirmed, and can be cancelled", async ({ page }) => {
  const name = `Confirm title e2e ${Date.now().toString(36)}`;
  // A notice of its own without AI words, shown in the chat: open until a person confirms it says the answers come from AI.
  const assistant = await (await page.request.post("/v1/admin/assistants", { headers: auth(), data: { name, disclaimer: "Service provided by the office." } })).json();
  const res = await page.request.post("/v1/admin/widgets", { headers: auth(), data: { name, assistantId: assistant.id, defaultLocale: "en", allowedOrigins: ["https://www.example.com"], theme: { aiNotice: "always" } } });
  expect(res.ok(), await res.text()).toBe(true);
  const { widget } = await res.json();
  try {
    await signIn(page);
    await page.goto(`/admin/#/widgets?readiness=${widget.id}`);
    const panel = page.locator("dialog[open] section.readiness");
    await panel.locator('[data-check="ai_disclosure"]').getByRole("button", { name: "Confirm as intended…" }).click();
    const asked = page.getByRole("dialog", { name: "Confirm your notice about AI?" });
    await expect(asked).toBeVisible();
    await expect(asked.getByRole("button", { name: "Confirm", exact: true })).toBeVisible();
    await asked.getByRole("button", { name: "Cancel" }).click();
    await expect(asked).toHaveCount(0);
    await expect(panel.locator('[data-check="ai_disclosure"]')).toContainText("To do");
    // An item only a person decides keeps its title after «Confirm:».
    await panel.locator('[data-check="privacy_review"]').getByRole("button", { name: "Confirm…" }).click();
    const review = page.getByRole("dialog", { name: "Confirm: Review by the data protection officer" });
    await expect(review).toBeVisible();
    await review.getByRole("button", { name: "Cancel" }).click();
    await expect(review).toHaveCount(0);
  } finally {
    await page.request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
    await page.request.delete(`/v1/admin/assistants/${assistant.id}`, { headers: auth() });
  }
});

test("a link naming another field, or none the editor has, opens the editor and nothing else", async ({ page }) => {
  const name = `Field link e2e ${Date.now().toString(36)}`;
  const { widget, done } = await widgetWithoutPrivacy(page.request, name);
  try {
    await signIn(page);
    // A control of another category that no readiness link names, parts of the editor that are no single control (the
    // links, the privacy question), and names it does not have.
    for (const field of ["notice", "links", "privacyAck", "constructor", "nothing"]) {
      await page.goto(`/admin/#/widgets?open=${widget.id}&section=general&field=${field}`);
      const editor = page.locator("dialog[open]");
      await expect(editor.locator(".top h2")).toHaveText("Edit widget");
      await expect(editor.locator(".top .dlg-sub")).toHaveText(name);
      // The editor alone: no «Something went wrong» over it.
      await expect(editor, field).toHaveCount(1);
      // The category the link names stays open: the field name moves nothing.
      await expect(editor.getByRole("tablist", { name: "Settings categories" }).getByRole("tab", { name: /^General/ }), field).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
    // A script error on the way fails the test (helpers.js).
  } finally {
    await done();
  }
});

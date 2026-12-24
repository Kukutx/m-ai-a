// «Ask when the chat is closed» (features.keepAsk, 1.0.55) in the classic console's widget form: shown only with keeping
// on (itself only with "Only in the open tab"), saved, and with «Ask whether to continue» on reopening a line says the
// visitor who closed without choosing is asked again.
import { expect, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

test("the question at close: under keeping, saved, and the line about asking twice", async ({ page, request }) => {
  const seeded = await (await request.get(`/v1/admin/widgets/${seed().widgetId}`, { headers: headers() })).json();
  const made = await request.post("/v1/admin/widgets", {
    headers: headers(),
    data: { name: "Keep ask form", assistantId: seeded.assistantId, allowedOrigins: ["https://example.org"], defaultLocale: "it", features: { storage: "session" } },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { widget } = await made.json();
  try {
    await signIn(page);
    await page.goto(`/admin/#/widgets?open=${widget.id}&section=privacy`);
    const dialog = page.getByRole("dialog", { name: "Edit widget: Keep ask form" });
    const keep = dialog.getByRole("checkbox", { name: "Visitors can keep a conversation on their device" });
    const ask = dialog.getByRole("checkbox", { name: "Ask when the chat is closed" });
    const twice = dialog.getByText("a visitor who closed without choosing is asked again at the next open", { exact: false });
    await expect(keep).toBeVisible();
    await expect(ask).toBeHidden();
    await keep.check();
    await expect(ask).toBeVisible();
    // Where computers are shared, the question at the close is the advice, not keeping off; a kiosk is the exception.
    // The question's details say what No does there and when it is asked, as the widget does.
    await expect(dialog.getByText('Where computers are shared, turn on "Ask when the chat is closed" too: each person decides.', { exact: false })).toBeVisible();
    await expect(dialog.getByText("Leave it off on public computers", { exact: false })).toHaveCount(0);
    await expect(dialog.getByText("On a kiosk, where every visitor uses the same browser, leave it off.", { exact: false })).toHaveCount(1);
    const more = dialog.getByText(/^On a shared computer, No deletes the conversation from this device, as Delete conversation does;/);
    await expect(more).toHaveCount(1);
    await expect(more).toContainText("With a request left for the team it is asked also before an answer, and No then deletes nothing");
    await expect(more).toContainText("History shows the tab's last 6 conversations and the one kept");
    await expect(dialog.getByText("For visitors on their own devices", { exact: false })).toHaveCount(0);
    await expect(ask).not.toBeChecked();
    await ask.check();
    await expect(twice).toBeHidden();
    await dialog.getByRole("combobox", { name: "When the chat is opened again", exact: true }).selectOption("ask");
    await expect(twice).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("keep-ask-setting.png") });
    await dialog.getByRole("combobox", { name: "When the chat is opened again", exact: true }).selectOption("");
    await expect(twice).toBeHidden();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    const after = await (await request.get(`/v1/admin/widgets/${widget.id}`, { headers: headers() })).json();
    expect(after.features).toMatchObject({ storage: "session", keep: true, keepAsk: true });
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: headers() });
  }
});

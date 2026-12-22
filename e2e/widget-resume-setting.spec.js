// The widget's «When the chat is opened again» (theme.resumeConversation) in the classic console's widget form: the
// form shows the value the widget has, and a save of another change keeps it: unset stays unset (the default, a new conversation),
// "new", "ask" and "continue" stay as they are.
import { expect, openCategory, seed, signIn, test } from "./helpers.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

for (const mode of [undefined, "new", "ask", "continue"]) {
  test(`resume ${mode ?? "unset"}: the form shows it and a save keeps it`, async ({ page, request }) => {
    const seeded = await (await request.get(`/v1/admin/widgets/${seed().widgetId}`, { headers: headers() })).json();
    const made = await request.post("/v1/admin/widgets", {
      headers: headers(),
      data: { name: `Resume ${mode ?? "unset"}`, assistantId: seeded.assistantId, allowedOrigins: ["https://example.org"], defaultLocale: "it", theme: mode ? { resumeConversation: mode } : {} },
    });
    expect(made.status(), await made.text()).toBe(201);
    const { widget } = await made.json();
    try {
      await signIn(page);
      await page.goto(`/admin/#/widgets?open=${widget.id}&section=privacy`);
      const dialog = page.getByRole("dialog", { name: `Edit widget: Resume ${mode ?? "unset"}` });
      const select = dialog.getByRole("combobox", { name: "When the chat is opened again", exact: true });
      await expect(select).toHaveValue(mode ?? "");
      // One name for one behaviour: the default and a widget's own «new» are both «New conversation», one of them offered.
      await expect(select.locator(`option[value="${mode === "new" ? "new" : ""}"]`)).toHaveText("New conversation");
      await expect(select.locator(`option[value="${mode === "new" ? "" : "new"}"]`)).toHaveCount(0);
      // A save needs a change (lib/saving.js): the name, which leaves this setting as it is.
      await openCategory(page, "General");
      const name = dialog.getByRole("textbox", { name: /^Name\b/ });
      await name.fill(`${await name.inputValue()} ·`);
      await dialog.getByRole("button", { name: "Save" }).click();
      // Saved: the form closes (the widget's readiness may open next, as after any save of a widget not yet ready).
      await expect(dialog).toHaveCount(0);
      const after = await (await request.get(`/v1/admin/widgets/${widget.id}`, { headers: headers() })).json();
      expect(after.theme?.resumeConversation).toBe(mode);
    } finally {
      await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: headers() });
    }
  });
}

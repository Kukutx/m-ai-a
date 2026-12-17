import { expect, seed, test } from "./helpers.js";

// Opening the chat in another tab while one tab has the conversation (1.0.50; theme.resumeConversation unset, a new
// conversation, since 1.0.54, or "ask"): while the conversation is on screen in a tab of the same browser, a new tab
// shows it (the question would protect nothing, and a new conversation would take it from that tab); a tab that shows
// something else (History) does not count, so a new tab starts a new one, or asks. New tabs, not reloads: a reload of a
// tab that had the chat open shows it as it was (its sessionStorage says so).

const QUESTION = "Vuoi continuare la conversazione precedente?";

async function openChat(page, widgetId) {
  await page.goto(`/demo?widget=${widgetId}&locale=it`);
  await page.getByRole("button", { name: "Assistente virtuale" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  return panel;
}

/** A widget of the seeded assistant with `resumeConversation` set as given (absent: unset); `remove()` deletes it. */
async function widgetWith(request, resumeConversation) {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const seeded = await (await request.get(`/v1/admin/widgets/${seed().widgetId}`, { headers })).json();
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const theme = resumeConversation ? { resumeConversation } : {};
  const made = await request.post("/v1/admin/widgets", { headers, data: { name: "Resume test", assistantId: seeded.assistantId, allowedOrigins: [origin], defaultLocale: "it", theme } });
  expect(made.status(), await made.text()).toBe(201);
  const { widget } = await made.json();
  return { id: widget.id, remove: () => request.delete(`/v1/admin/widgets/${widget.id}`, { headers }) };
}

for (const mode of [undefined, "ask"]) {
  const last = mode ? "it asks" : "a new conversation";
  test(`${mode ?? "unset"}: a new tab shows the conversation another tab has on screen; with that tab on History, ${last}`, async ({ page, request }) => {
    const w = await widgetWith(request, mode);
    try {
      const a = await openChat(page, w.id);
      const input = a.getByRole("textbox");
      await input.fill("How do I add the assistant to my website?");
      await input.press("Enter");
      await expect(a.locator(".ga-msg-assistant").last()).toContainText(/script/i, { timeout: 15_000 });
      await expect(a.getByRole("button", { name: "Interrompi la risposta" })).toHaveCount(0, { timeout: 20_000 });

      // Tab A shows the conversation: a new tab shows it too, with no question.
      const second = await page.context().newPage();
      const b = await openChat(second, w.id);
      await expect(b.locator(".ga-msg-user").filter({ hasText: "add the assistant" })).toBeVisible();
      await expect(b.getByRole("group", { name: QUESTION })).toHaveCount(0);
      await second.close();

      // Tab A goes to History: the conversation is not on screen there, so a new tab asks first, or starts a new one.
      await a.locator("[aria-haspopup=menu]").click();
      await a.getByRole("menuitem", { name: "Conversazioni" }).click();
      await expect(a.locator(".ga-history-open").first()).toBeVisible();
      const third = await page.context().newPage();
      const c = await openChat(third, w.id);
      if (mode === "ask") await expect(c.getByRole("group", { name: QUESTION })).toBeVisible();
      else {
        await expect(c.locator(".ga-suggestion, .ga-welcome").first()).toBeVisible();
        await expect(c.getByRole("group", { name: QUESTION })).toHaveCount(0);
      }
      await expect(c.locator(".ga-msg-user")).toHaveCount(0);
      await third.close();
    } finally {
      await w.remove();
    }
  });
}

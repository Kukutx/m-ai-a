// A page opened before the server was upgraded: its loader asks for the chat by the name that version had, which the server
// no longer has. The chat opens all the same, with today's file. A real browser, server and database.
import { expect, test } from "./helpers.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

let w;
test.afterEach(async () => {
  await w?.remove();
  w = undefined;
});

test("the chat opens and answers on a page opened before an upgrade", async ({ page, request }) => {
  w = await handoffWidget(request);
  // The loader as the page got it then, with the file's name of that version.
  await page.route("**/widget/loader.js*", async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/assistant\.[0-9a-f]{10}\.js/g, "assistant.0000000000.js");
    await route.fulfill({ response: res, body });
  });
  const asked = page.waitForResponse((r) => r.url().endsWith("/widget/assistant.0000000000.js"));
  const { panel } = await openChat(page, w.widget.id);
  const res = await asked;
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-cache");
  await panel.getByRole("textbox").fill("Quali sono gli orari dell'ufficio?");
  await panel.getByRole("textbox").press("Enter");
  await expect(panel.locator(".ga-msg-assistant .ga-meta time")).toBeAttached({ timeout: 15_000 });
});

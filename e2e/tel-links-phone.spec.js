import { expect, seed, test } from "./helpers.js";
import { endAnswer, heldAnswer, streamedAnswer } from "./answer-parts.js";

// The number is invented.
const ANSWER = "For the certificate, call the registry office. Telefono: 035 000000, Monday to Friday.";

test("a phone number in an answer: text while the answer is written, a tap calls it once written", async ({ page }) => {
  await streamedAnswer(page, ANSWER);
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  await heldAnswer(page, "How do I get a certificate?", ANSWER);
  const content = page.locator(".ga-msg-assistant").last().locator(".ga-content");
  await expect(content).toContainText("035 000000");
  // Still being written: a number cut by the next words would call a part of it.
  await expect(content.locator('a[href^="tel:"]')).toHaveCount(0);
  await endAnswer(page);
  const call = content.getByRole("link", { name: "035 000000" });
  await expect(call).toHaveAttribute("href", "tel:035000000");
  // Calling opens no page.
  await expect(call).not.toHaveAttribute("target", /./);
  // The copy of the answer keeps the number as written.
  expect(await content.innerText()).toContain("Telefono: 035 000000, Monday to Friday.");
});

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

test("an e-mail address in an answer: a tap writes to it, and it breaks over lines only after . @ and - (1.0.56)", async ({ page }) => {
  // Invented; longer than a line of this phone.
  const mail = "protocollo.generale-ufficio@posta-certificata.comune.example.it";
  const text = `Write to ${mail} or to the registry office.`;
  await streamedAnswer(page, text);
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  await heldAnswer(page, "Where do I write?", text);
  await endAnswer(page);
  const link = page.locator(".ga-msg-assistant").last().locator(".ga-content").getByRole("link", { name: mail });
  await expect(link).toHaveAttribute("href", `mailto:${mail}`);
  await expect(link).not.toHaveAttribute("target", /./);
  // Its parts between . @ and -: each on one line, and more lines than one in all.
  const parts = await link.evaluate((a) =>
    [...a.childNodes].filter((n) => n.nodeType === 3).map((n) => {
      const r = document.createRange();
      r.selectNodeContents(n);
      return [...r.getClientRects()].map((b) => Math.round(b.top));
    }),
  );
  expect(parts.length).toBe(8);
  for (const tops of parts) expect(new Set(tops).size).toBe(1);
  expect(new Set(parts.flat()).size).toBeGreaterThan(1);
});

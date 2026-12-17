// The chat page (1.0.55) on a phone with its text at 125 % (390 px are 312 CSS px in Chrome on Android): opened from a
// link or a QR code it fills the screen, nothing scrolls sideways, a tap on a question asks it and the answer and the
// text box stay in view. The page's own host is 127.0.0.1 (CHAT_PAGE_URL in start-server.mjs).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { answeringAssistant, expect, test } from "./helpers.js";

const PAGE = `http://127.0.0.1:${process.env.E2E_PORT ?? 8788}`;
const Q = "How do I renew my identity card?";

test.use({ viewport: { width: 312, height: 675 } });

async function shot(page, name) {
  if (!process.env.E2E_SHOTS) return;
  mkdirSync(process.env.E2E_SHOTS, { recursive: true });
  await page.screenshot({ path: join(process.env.E2E_SHOTS, `${name}.png`) });
}

let town;
test.beforeAll(async ({ request }) => {
  town = await answeringAssistant(request);
});
test.afterAll(async ({ request }) => {
  await town?.remove(request);
});

for (const preset of ["default", "institutional"]) {
  test(`fills the screen and answers a tap on a question (${preset})`, async ({ page, request }) => {
    const w = await town.widget(request, { preset }, { allowedOrigins: [], features: { chatPage: true } });
    await page.goto(`${PAGE}/c/${w.id}`);
    const panel = page.locator(".ga-panel.ga-inline");
    await expect(panel).toBeVisible();
    expect(await panel.boundingBox()).toMatchObject({ x: 0, y: 0, width: 312, height: 675 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator(".ga-launcher")).toHaveCount(0);
    await shot(page, `phone-312-${preset}-start`);
    await page.getByRole("button", { name: Q }).tap();
    await expect(page.locator(".ga-msg").last()).toContainText("book an appointment", { timeout: 20_000 });
    const field = page.getByRole("textbox").last();
    await expect(field).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await shot(page, `phone-312-${preset}-answer`);
    await field.tap();
    await field.fill("When is the registry office open?");
    await field.press("Enter");
    await expect(page.locator(".ga-msg").last()).toContainText("Monday to Friday", { timeout: 20_000 });
  });
}

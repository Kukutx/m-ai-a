// On a phone 390 px wide with the text at 125 % (1.0.55): every dialog a person fills in shows its main button without
// scrolling (dialog-actions.js).
import { signIn, test } from "./helpers.js";
import { mainButtonsInView } from "./dialog-actions.js";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
});

test("every dialog shows its main button without scrolling on a phone with large text", async ({ page, request }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await mainButtonsInView(page, request);
});

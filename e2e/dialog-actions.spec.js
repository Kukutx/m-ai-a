// On a 1366×768 laptop, the most common office screen (1.0.55): every dialog a person fills in shows its main button
// without scrolling (dialog-actions.js).
import { signIn, test } from "./helpers.js";
import { mainButtonsInView } from "./dialog-actions.js";

test.use({ viewport: { width: 1366, height: 768 } });

test("every dialog shows its main button without scrolling on a 1366×768 laptop", async ({ page, request }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await mainButtonsInView(page, request);
});

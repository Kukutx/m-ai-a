import { expect, test } from "./helpers.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

// The assistant's offer of a person (1.0.47) in view with its answers (1.0.54): following the answer stops at its question,
// and the card drawn once the answer ends was left below the fold, its Yes and No out of sight. On a laptop and on a
// phone at 125 % text, in the `institutional` preset; the file runs in the phone project (its name) for both sizes.

const CARD = "Vuoi parlare con un operatore?";
const YES = "Sì, parla con un operatore";
const NO = "No, continua con l'assistente";

/** Both answers of the card fully inside the conversation's visible area. */
async function answersInView(panel) {
  const body = await panel.locator(".ga-body").boundingBox();
  const card = panel.locator(".ga-msg-assistant").getByRole("group", { name: CARD });
  for (const name of [YES, NO]) {
    const box = await card.getByRole("button", { name }).boundingBox();
    expect(box, name).not.toBeNull();
    expect(box.y, `${name}: top`).toBeGreaterThanOrEqual(body.y - 0.5);
    expect(box.y + box.height, `${name}: bottom`).toBeLessThanOrEqual(body.y + body.height + 0.5);
  }
}

async function askForAPerson(page, request, textSize) {
  const w = await handoffWidget(request, {}, { preset: "institutional" });
  try {
    if (textSize) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: textSize, fixed: 13 } });
    const { panel } = await openChat(page, w.widget.id);
    const input = panel.getByRole("textbox");
    await input.fill("Vorrei parlare con un operatore");
    await input.press("Enter");
    await expect(panel.locator(".ga-msg-assistant").getByRole("group", { name: CARD })).toBeVisible();
    const shown = Date.now();
    for (const at of [600, 2000]) {
      await page.waitForTimeout(Math.max(0, shown + at - Date.now()));
      await answersInView(panel);
    }
  } finally {
    await w.remove();
  }
}

test.describe("on a 1366×768 laptop", () => {
  test.use({ viewport: { width: 1366, height: 768 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  test("the offer of a person shows its Yes and No without scrolling, 0.6 s and 2 s after it appears", async ({ page, request }) => {
    await askForAPerson(page, request);
  });
});

test.describe("on a phone at 125 % text", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the offer of a person shows its Yes and No without scrolling, 0.6 s and 2 s after it appears", async ({ page, request }) => {
    await askForAPerson(page, request, 20);
  });
});
